import crypto from 'node:crypto';
import { readEnv, updateEnv } from '../config.mjs';
import {
  getCachedAnalyticsReportWithMeta,
  setCachedAnalyticsReport,
  listSerpApiAccounts,
  getSerpApiAccountById,
  upsertSerpApiAccount,
  recordSerpApiAccountUsage,
  markSerpApiAccountQuotaExhausted,
  markSerpApiAccountInvalid,
} from '../db.mjs';

const HOT_ADS_TR_LRU = new Map();
const HOT_ADS_TR_MAX = 80;
const HOT_ADS_TR_TTL_MS = 60 * 60 * 1000; // 1 hour RAM hot cache
const ADS_TR_SEARCH_SQLITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days SQLite Brotli cache
const ADS_TR_DETAIL_SQLITE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days SQLite Brotli cache

function getHotCache(key) {
  const hit = HOT_ADS_TR_LRU.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > HOT_ADS_TR_TTL_MS) {
    HOT_ADS_TR_LRU.delete(key);
    return null;
  }
  HOT_ADS_TR_LRU.delete(key);
  HOT_ADS_TR_LRU.set(key, hit);
  return hit;
}

function setHotCache(key, payload, cachedAt = Date.now()) {
  if (!key || !payload) return;
  if (HOT_ADS_TR_LRU.has(key)) HOT_ADS_TR_LRU.delete(key);
  HOT_ADS_TR_LRU.set(key, { payload, cachedAt });
  while (HOT_ADS_TR_LRU.size > HOT_ADS_TR_MAX) {
    const oldest = HOT_ADS_TR_LRU.keys().next().value;
    if (!oldest) break;
    HOT_ADS_TR_LRU.delete(oldest);
  }
}

// ============================================================================
// 1. Multi-Key Rotating SerpApi Pool (250 Free Searches/Month per Account)
// ============================================================================

function ensureSerpApiPoolMigrated() {
  const existing = listSerpApiAccounts({ includeKeys: true });
  if (existing.length > 0) return existing;
  const envKey = String(readEnv().SERPAPI_API_KEY || '').trim();
  if (!envKey) return [];
  upsertSerpApiAccount({
    label: 'SerpApi #1 (.env)',
    apiKey: envKey,
    planName: 'Free Plan',
    monthlyLimit: 250,
    thisMonthUsage: 0,
    remainingSearches: 250,
    status: 'active',
    isPrimary: true,
    lastCheckedAt: Date.now(),
  });
  return listSerpApiAccounts({ includeKeys: true });
}

export function syncPrimarySerpApiKeyToEnv() {
  const accs = listSerpApiAccounts({ includeKeys: true });
  const chosen =
    accs.find((a) => a.isPrimary && a.status === 'active' && a.remainingSearches > 0) ||
    accs.find((a) => a.status === 'active' && a.remainingSearches > 0) ||
    accs.find((a) => a.isPrimary) ||
    accs[0] ||
    null;
  updateEnv({ SERPAPI_API_KEY: chosen?.apiKey || '' });
}

export function getSerpApiPoolOverview() {
  ensureSerpApiPoolMigrated();
  const accounts = listSerpApiAccounts({ includeKeys: false });

  let activeCount = 0;
  let totalMonthlyLimit = 0;
  let totalMonthUsage = 0;
  let totalRemaining = 0;
  let totalLifetimeSearches = 0;

  for (const a of accounts) {
    totalLifetimeSearches += Number(a.totalSearches || 0);
    if (a.status !== 'paused' && a.status !== 'invalid') {
      totalMonthlyLimit += Number(a.monthlyLimit || 250);
      totalMonthUsage += Number(a.thisMonthUsage || 0);
      totalRemaining += Number(a.remainingSearches || 0);
    }
    if (a.status === 'active' && Number(a.remainingSearches || 0) > 0) {
      activeCount++;
    }
  }

  const primaryAccount =
    accounts.find((a) => a.isPrimary && a.status === 'active' && a.remainingSearches > 0) ||
    accounts.find((a) => a.status === 'active' && a.remainingSearches > 0) ||
    accounts.find((a) => a.isPrimary) ||
    accounts[0] ||
    null;

  return {
    accounts,
    totalAccounts: accounts.length,
    activeCount,
    totalMonthlyLimit,
    totalMonthUsage,
    totalRemaining,
    usedPct: totalMonthlyLimit > 0 ? Math.min(100, Math.round((totalMonthUsage / totalMonthlyLimit) * 1000) / 10) : 0,
    totalLifetimeSearches,
    primaryAccount,
  };
}

export function getSerpApiStatus() {
  const pool = getSerpApiPoolOverview();
  const pri = pool.primaryAccount;
  return {
    configured: pool.totalAccounts > 0,
    maskedKey: pri?.apiKeyMasked || '',
    activeCount: pool.activeCount,
    totalAccounts: pool.totalAccounts,
    totalMonthlyLimit: pool.totalMonthlyLimit,
    totalMonthUsage: pool.totalMonthUsage,
    totalRemaining: pool.totalRemaining,
    primaryLabel: pri?.label || '',
    planName: pri?.planName || 'Free Plan',
  };
}

/**
 * Probes SerpApi Account API (/account.json) — 100% FREE, consumes 0 search credits!
 */
async function probeSerpApiAccountRaw(apiKey = '') {
  const key = String(apiKey || '').trim();
  if (!key) {
    return { ok: false, error: 'Thiếu mã SERPAPI_API_KEY.', isInvalid: true, isQuota: false };
  }
  const url = `https://serpapi.com/account.json?api_key=${encodeURIComponent(key)}`;
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.error) {
      const msg = String(data?.error || `HTTP ${resp.status}`);
      const isInvalid = resp.status === 401 || resp.status === 403 || /invalid api key|not found/i.test(msg);
      return { ok: false, error: msg, isInvalid, isQuota: false };
    }

    const monthlyLimit = Math.max(1, Number(data.searches_per_month || 250));
    const thisMonthUsage = Math.max(0, Number(data.this_month_usage || 0));
    const leftRaw =
      data.total_searches_left !== undefined
        ? Number(data.total_searches_left)
        : data.plan_searches_left !== undefined
          ? Number(data.plan_searches_left)
          : Math.max(0, monthlyLimit - thisMonthUsage);
    const remainingSearches = Math.max(0, Number.isFinite(leftRaw) ? leftRaw : 0);
    const planName = String(data.plan_name || 'Free Plan').trim();
    const email = String(data.account_email || '').trim();

    return {
      ok: remainingSearches > 0,
      isQuota: remainingSearches <= 0,
      isInvalid: false,
      error: remainingSearches <= 0 ? `Tài khoản đã hết lượt tháng này (${thisMonthUsage}/${monthlyLimit}).` : '',
      email,
      planName,
      monthlyLimit,
      thisMonthUsage,
      remainingSearches,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Lỗi kết nối tới máy chủ SerpApi.',
      isInvalid: false,
      isQuota: false,
    };
  }
}

export async function verifyAndSyncSerpApiKey({
  id = '',
  label = '',
  apiKey = '',
  setAsPrimary,
} = {}) {
  ensureSerpApiPoolMigrated();
  const existing = id ? getSerpApiAccountById(id, true) : null;
  const keyToTest = String(apiKey || existing?.apiKey || '').trim();
  if (!keyToTest) throw new Error('Vui lòng dán mã SERPAPI_API_KEY từ trang Dashboard SerpApi.');

  const probe = await probeSerpApiAccountRaw(keyToTest);
  const nextStatus = probe.ok ? 'active' : probe.isQuota ? 'quota_exhausted' : 'invalid';
  const resolvedLabel = String(label || existing?.label || probe.email || '').trim();

  const saved = upsertSerpApiAccount({
    id: existing?.id || '',
    label: resolvedLabel,
    apiKey: keyToTest,
    planName: probe.planName || existing?.planName || 'Free Plan',
    monthlyLimit: probe.monthlyLimit ?? existing?.monthlyLimit ?? 250,
    thisMonthUsage: probe.thisMonthUsage ?? existing?.thisMonthUsage ?? 0,
    remainingSearches: probe.remainingSearches ?? existing?.remainingSearches ?? 0,
    status: nextStatus,
    isPrimary: setAsPrimary !== undefined ? Boolean(setAsPrimary) : undefined,
    lastCheckedAt: Date.now(),
    lastError: probe.ok ? '' : probe.error,
  });

  syncPrimarySerpApiKeyToEnv();

  return {
    ok: probe.ok,
    error: probe.error,
    account: getSerpApiAccountById(saved.id, false),
  };
}

export async function scanAllSerpApiAccounts() {
  ensureSerpApiPoolMigrated();
  const all = listSerpApiAccounts({ includeKeys: true });
  let okCount = 0;
  let scannedCount = 0;
  for (const acc of all) {
    if (acc.status === 'paused') continue;
    scannedCount++;
    const res = await verifyAndSyncSerpApiKey({ id: acc.id });
    if (res.ok) okCount++;
  }
  return { scannedCount, okCount };
}

function getCandidateSerpApiAccounts() {
  ensureSerpApiPoolMigrated();
  const all = listSerpApiAccounts({ includeKeys: true });
  return all.filter((a) => a.apiKey && a.status === 'active' && Number(a.remainingSearches || 0) > 0);
}

async function serpApiFetchWithRotation(paramsObj = {}, { label = 'SerpApi Ads Transparency' } = {}) {
  const candidates = getCandidateSerpApiAccounts();
  if (candidates.length === 0) {
    const allCount = listSerpApiAccounts({ includeKeys: false }).length;
    if (allCount === 0) {
      throw new Error(
        'SERPAPI_KEY_REQUIRED: Chưa nạp API Key SerpApi (gói Free tặng 250 lượt/tháng miễn phí). Mở ⚙ Cài đặt API → Tab Soi Ads để dán khóa từ serpapi.com/dashboard.'
      );
    }
    throw new Error(
      'Toàn bộ khóa SerpApi trong quỹ đã hết lượt tháng này hoặc đang tạm tắt. Hãy bấm 🔄 Đồng bộ hoặc thêm khóa SerpApi khác trong ⚙ Cài đặt API → Tab Soi Ads.'
    );
  }

  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const acc = candidates[i];
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(paramsObj)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        qs.set(k, String(v).trim());
      }
    }
    qs.set('api_key', acc.apiKey);

    const url = `https://serpapi.com/search.json?${qs.toString()}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const data = await resp.json().catch(() => ({}));

    const errMsg = String(data?.error || '');
    const isNoResults = /hasn't returned any results|no results|didn't match any/i.test(errMsg);

    if (resp.ok && (!errMsg || isNoResults)) {
      // SerpApi does not charge for cached responses on their side, but decrement locally if not marked cached
      const remoteCached = Boolean(data?.search_metadata?.cached);
      if (!remoteCached) {
        recordSerpApiAccountUsage(acc.id, 1);
      }
      return {
        data,
        isNoResults,
        accountLabel: acc.label,
        rotated: i > 0,
        remoteCached,
      };
    }

    const isQuota =
      resp.status === 429 ||
      /run out of searches|out of searches|monthly searches|exceeded|quota|rate limit/i.test(errMsg);
    const isInvalid =
      !isQuota &&
      (resp.status === 401 || resp.status === 403 || /invalid api key|account is not active/i.test(errMsg));

    if (isQuota) {
      markSerpApiAccountQuotaExhausted(acc.id, errMsg || `HTTP ${resp.status}`);
      lastErr = new Error(`Khóa "${acc.label}" đã hết lượt SerpApi: ${errMsg || resp.status}`);
      continue;
    }
    if (isInvalid) {
      markSerpApiAccountInvalid(acc.id, errMsg || `HTTP ${resp.status}`);
      lastErr = new Error(`Khóa "${acc.label}" không hợp lệ: ${errMsg || resp.status}`);
      continue;
    }

    throw new Error(`${label} lỗi: ${errMsg || `HTTP ${resp.status}`}`);
  }

  throw lastErr || new Error('Tất cả khóa SerpApi trong quỹ đều đã chạm hạn mức hoặc lỗi.');
}

// ============================================================================
// 2. Normalization & YouTube Video URL Extraction Helpers
// ============================================================================

function normalizeAdsQueryText(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return '';
  // If user pasted a full URL (e.g. https://www.cellphones.com.vn/laptop), extract clean root domain
  if (/^https?:\/\//i.test(s) || /^www\.[a-z0-9-]+\.[a-z]{2,}/i.test(s)) {
    try {
      const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      if (host && host.includes('.')) return host;
    } catch {
      // keep raw string
    }
  }
  return s;
}

function parseTimestampMs(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.round(raw) : Math.round(raw * 1000);
  }
  const num = Number(raw);
  if (Number.isFinite(num) && num > 1e8) {
    return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
  }
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIsoDate(ms = 0) {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

function normalizeCreativeFormat(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('video')) return 'video';
  if (s.includes('image') || s.includes('display')) return 'image';
  if (s.includes('text') || s.includes('search')) return 'text';
  return s || 'unknown';
}

const YT_ID_REGEXES = [
  /(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(?:watch\?[^"'\\\s<>]*v=|embed\/|v\/|shorts\/)([a-zA-Z0-9_-]{11})/gi,
  /(?:https?:\/\/)?youtu\.be\/([a-zA-Z0-9_-]{11})/gi,
  /(?:https?:\/\/)?i\d*\.ytimg\.com\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//gi,
  /["'](?:video_id|videoId|youtube_video_id|youtubeVideoId)["']\s*[:=]\s*["']([a-zA-Z0-9_-]{11})["']/gi,
  /\\x22(?:video_id|videoId)\\x22\s*:\s*\\x22([a-zA-Z0-9_-]{11})\\x22/gi,
];

function extractYouTubeIdsFromText(text = '', outSet = new Set()) {
  if (!text || typeof text !== 'string') return outSet;
  // Decode common JS unicode escapes (e.g. \u0026, \x3d, \/) before regex scanning
  const decoded = text
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\x26/gi, '&')
    .replace(/\\x3d/gi, '=');
  for (const re of YT_ID_REGEXES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(decoded)) !== null) {
      const vid = String(m[1] || '').trim();
      if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        outSet.add(vid);
      }
    }
  }
  return outSet;
}

async function extractYouTubeVideosFromAssetUrls(urls = []) {
  const foundIds = new Set();
  const cleanUrls = Array.from(
    new Set(
      (urls || [])
        .map((u) => String(u || '').trim())
        .filter((u) => /^https:\/\/displayads-formats\.googleusercontent\.com\//i.test(u))
    )
  ).slice(0, 4);

  await Promise.all(
    cleanUrls.map(async (assetUrl) => {
      try {
        const resp = await fetch(assetUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
          signal: AbortSignal.timeout(6500),
        });
        if (!resp.ok) return;
        const bodyTxt = await resp.text();
        extractYouTubeIdsFromText(bodyTxt, foundIds);
      } catch {
        // ignore network hiccup on wrapper JS asset
      }
    })
  );

  return foundIds;
}

// ============================================================================
// 3. Search Google Ads Transparency Center (via SerpApi)
// ============================================================================

export async function searchAdsTransparency({
  text = '',
  advertiserId = '',
  region = '2704',
  platform = '',
  creativeFormat = '',
  num = 40,
  nextPageToken = '',
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanAdvId = String(advertiserId || '').trim();
  const cleanText = cleanAdvId ? '' : normalizeAdsQueryText(text);

  if (!cleanAdvId && !cleanText) {
    throw new Error('Vui lòng nhập Tên miền (VD: cellphones.com.vn), Tên thương hiệu/Nhà quảng cáo hoặc mã Advertiser ID (AR...).');
  }

  const cleanRegion = ['anywhere', 'all', 'global'].includes(String(region || '').trim().toLowerCase())
    ? ''
    : String(region || '2704').trim();
  const validPlatforms = new Set(['YOUTUBE', 'SEARCH', 'SHOPPING', 'MAPS', 'PLAY']);
  const cleanPlatform = validPlatforms.has(String(platform || '').trim().toUpperCase())
    ? String(platform).trim().toUpperCase()
    : '';
  const validFormats = new Set(['video', 'image', 'text']);
  const cleanFormat = validFormats.has(String(creativeFormat || '').trim().toLowerCase())
    ? String(creativeFormat).trim().toLowerCase()
    : '';
  const cleanNum = Math.min(100, Math.max(10, Number(num) || 40));
  const cleanToken = String(nextPageToken || '').trim();

  const keyHash = crypto
    .createHash('sha1')
    .update(
      `${cleanAdvId.toLowerCase()}|${cleanText.toLowerCase()}|${cleanRegion}|${cleanPlatform}|${cleanFormat}|${cleanNum}|${cleanToken}`
    )
    .digest('hex')
    .slice(0, 18);
  const cacheKey = `ads_tr_v1|${keyHash}`;

  if (!bypassCache) {
    const hot = getHotCache(cacheKey);
    if (hot?.payload) {
      return { ...hot.payload, fromCache: true, cacheTier: 'ram', elapsedMs: Date.now() - tStart };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, ADS_TR_SEARCH_SQLITE_TTL_MS);
    if (sqlHit?.payload) {
      setHotCache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true, cacheTier: 'sqlite', elapsedMs: Date.now() - tStart };
    }
  }

  const params = {
    engine: 'google_ads_transparency_center',
    num: String(cleanNum),
  };
  if (cleanAdvId) params.advertiser_id = cleanAdvId;
  else params.text = cleanText;
  if (cleanRegion) params.region = cleanRegion;
  if (cleanPlatform) params.platform = cleanPlatform;
  if (cleanFormat) params.creative_format = cleanFormat;
  if (cleanToken) params.next_page_token = cleanToken;

  const { data, isNoResults, accountLabel, rotated } = await serpApiFetchWithRotation(params, {
    label: 'SerpApi Google Ads Transparency',
  });

  const rawList = isNoResults ? [] : Array.isArray(data?.ad_creatives) ? data.ad_creatives : Array.isArray(data?.ads) ? data.ads : [];

  const advMap = new Map();
  let videoCount = 0;
  let imageCount = 0;
  let textCount = 0;
  let longestRunningDays = 0;

  const items = rawList.map((c, idx) => {
    const creativeId = String(c.ad_creative_id || c.creative_id || '').trim();
    const advId = String(c.advertiser_id || cleanAdvId || '').trim();
    const advertiser = String(c.advertiser || c.advertiser_name || '').trim() || advId || 'Nhà quảng cáo';
    const format = normalizeCreativeFormat(c.format || c.creative_format || cleanFormat);
    const firstShownTs = parseTimestampMs(c.first_shown);
    const lastShownTs = parseTimestampMs(c.last_shown);
    const computedDays =
      firstShownTs > 0 && lastShownTs >= firstShownTs
        ? Math.max(1, Math.round((lastShownTs - firstShownTs) / 86_400_000) + 1)
        : 1;
    const totalDaysShown = Math.max(1, Number(c.total_days_shown || 0) || computedDays);

    if (format === 'video') videoCount++;
    else if (format === 'image') imageCount++;
    else if (format === 'text') textCount++;
    if (totalDaysShown > longestRunningDays) longestRunningDays = totalDaysShown;

    const targetDomain = String(c.target_domain || '').trim();
    const image = String(c.image || c.image_url || '').trim();
    const detailsLink = String(c.details_link || '').trim();

    if (advId || advertiser) {
      const aKey = advId || advertiser.toLowerCase();
      const prev = advMap.get(aKey) || {
        advertiserId: advId,
        advertiser,
        count: 0,
        videoCount: 0,
        imageCount: 0,
        textCount: 0,
        domains: new Set(),
      };
      prev.count++;
      if (format === 'video') prev.videoCount++;
      else if (format === 'image') prev.imageCount++;
      else if (format === 'text') prev.textCount++;
      if (targetDomain) prev.domains.add(targetDomain);
      advMap.set(aKey, prev);
    }

    return {
      index: idx + 1,
      creativeId,
      advertiserId: advId,
      advertiser,
      format,
      image,
      width: Number(c.width || 0),
      height: Number(c.height || 0),
      targetDomain,
      firstShownTs,
      lastShownTs,
      firstShownDate: toIsoDate(firstShownTs),
      lastShownDate: toIsoDate(lastShownTs),
      totalDaysShown,
      detailsLink,
      hasDetailsEndpoint: Boolean(creativeId && advId),
    };
  });

  const advertisers = Array.from(advMap.values())
    .map((a) => ({
      advertiserId: a.advertiserId,
      advertiser: a.advertiser,
      count: a.count,
      videoCount: a.videoCount,
      imageCount: a.imageCount,
      textCount: a.textCount,
      domains: Array.from(a.domains),
    }))
    .sort((a, b) => b.count - a.count);

  const totalResultsRaw = Number(data?.search_information?.total_results);
  const totalResults = Number.isFinite(totalResultsRaw) && totalResultsRaw >= items.length ? totalResultsRaw : items.length;

  const payload = {
    query: {
      text: cleanText,
      advertiserId: cleanAdvId,
      region: cleanRegion || 'anywhere',
      platform: cleanPlatform || 'ALL',
      creativeFormat: cleanFormat || 'all',
      num: cleanNum,
    },
    checkedAt: Date.now(),
    accountLabel,
    rotated,
    googleSourceUrl: String(data?.search_metadata?.google_ads_transparency_center_url || '').trim(),
    nextPageToken: String(data?.serpapi_pagination?.next_page_token || '').trim(),
    summary: {
      totalResults,
      returnedCount: items.length,
      videoCount,
      imageCount,
      textCount,
      advertiserCount: advertisers.length,
      longestRunningDays,
    },
    advertisers,
    items,
  };

  setCachedAnalyticsReport(cacheKey, 'ads_transparency', payload);
  setHotCache(cacheKey, payload, payload.checkedAt);
  return { ...payload, fromCache: false, cacheTier: 'live', elapsedMs: Date.now() - tStart };
}

// ============================================================================
// 4. Fetch Ad Creative Details + Extract Real YouTube Video Links
// ============================================================================

export async function fetchAdCreativeDetails({
  advertiserId = '',
  creativeId = '',
  region = '2704',
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanAdvId = String(advertiserId || '').trim();
  const cleanCrId = String(creativeId || '').trim();
  if (!cleanAdvId || !cleanCrId) {
    throw new Error('Thiếu mã advertiserId (AR...) hoặc creativeId (CR...) để xem chi tiết mẫu quảng cáo.');
  }

  const cleanRegion = ['anywhere', 'all', 'global'].includes(String(region || '').trim().toLowerCase())
    ? ''
    : String(region || '2704').trim();

  const cacheKey = `ads_tr_det_v1|${cleanAdvId}|${cleanCrId}|${cleanRegion || 'any'}`;
  if (!bypassCache) {
    const hot = getHotCache(cacheKey);
    if (hot?.payload) {
      return { ...hot.payload, fromCache: true, cacheTier: 'ram', elapsedMs: Date.now() - tStart };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, ADS_TR_DETAIL_SQLITE_TTL_MS);
    if (sqlHit?.payload) {
      setHotCache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true, cacheTier: 'sqlite', elapsedMs: Date.now() - tStart };
    }
  }

  const params = {
    engine: 'google_ads_transparency_center_ad_details',
    advertiser_id: cleanAdvId,
    creative_id: cleanCrId,
  };
  if (cleanRegion) params.region = cleanRegion;

  const { data, accountLabel, rotated } = await serpApiFetchWithRotation(params, {
    label: 'SerpApi Ad Creative Details',
  });

  const rawVariations = Array.isArray(data?.ad_creatives) ? data.ad_creatives : [];
  const assetUrlsToInspect = [];
  const ytIdSet = new Set();

  // Scan the entire returned JSON text first for any direct YouTube video URLs/IDs
  try {
    extractYouTubeIdsFromText(JSON.stringify(data || {}), ytIdSet);
  } catch {}

  const variations = rawVariations.map((v, idx) => {
    const videoLink = String(v.video_link || v.youtube_link || '').trim();
    const link = String(v.link || v.destination_url || '').trim();
    const image = String(v.image || v.image_url || '').trim();
    const previewUrl = String(v.preview_url || '').trim();

    for (const candidateUrl of [videoLink, link, previewUrl, image]) {
      if (candidateUrl) {
        extractYouTubeIdsFromText(candidateUrl, ytIdSet);
        if (/^https:\/\/displayads-formats\.googleusercontent\.com\//i.test(candidateUrl)) {
          assetUrlsToInspect.push(candidateUrl);
        }
      }
    }

    return {
      index: idx + 1,
      headline: String(v.headline || v.title || '').trim(),
      longHeadline: String(v.long_headline || '').trim(),
      snippet: String(v.snippet || v.description || '').trim(),
      callToAction: String(v.call_to_action || '').trim(),
      link,
      image,
      videoLink,
      previewUrl,
      width: Number(v.width || 0),
      height: Number(v.height || 0),
    };
  });

  // Also fetch Google's public displayads-formats JS wrapper(s) to extract embedded YouTube video IDs (0 extra SerpApi credits!)
  if (assetUrlsToInspect.length > 0) {
    const extractedFromAssets = await extractYouTubeVideosFromAssetUrls(assetUrlsToInspect);
    for (const vid of extractedFromAssets) ytIdSet.add(vid);
  }

  const youtubeVideos = Array.from(ytIdSet).map((videoId) => ({
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
  }));

  const payload = {
    advertiserId: cleanAdvId,
    creativeId: cleanCrId,
    advertiser: String(data?.advertiser || data?.ad_information?.advertiser || '').trim(),
    format: normalizeCreativeFormat(data?.format || data?.ad_information?.format || ''),
    region: cleanRegion || 'anywhere',
    checkedAt: Date.now(),
    accountLabel,
    rotated,
    detailsLink: String(data?.search_metadata?.google_ads_transparency_center_url || '').trim(),
    variations,
    youtubeVideos,
  };

  setCachedAnalyticsReport(cacheKey, 'ads_transparency_detail', payload);
  setHotCache(cacheKey, payload, payload.checkedAt);
  return { ...payload, fromCache: false, cacheTier: 'live', elapsedMs: Date.now() - tStart };
}

import crypto from 'node:crypto';
import { readEnv, updateEnv } from '../config.mjs';
import {
  getCachedAnalyticsReportWithMeta,
  setCachedAnalyticsReport,
  getFreshOrArchivedMetricsBatch,
  getYouTubePtDateKey,
  listYouTubeAccounts,
  getYouTubeAccountById,
  upsertYouTubeAccount,
  deleteYouTubeAccount,
  recordYouTubeAccountUsage,
  markYouTubeAccountQuotaExhausted,
  markYouTubeAccountInvalid,
} from '../db.mjs';
import { getGoogleAdsStatus, fetchHistoricalMetrics } from './google-ads.mjs';
import { analyzeSingleKeyword } from '../analyzer/seo-analyzer.mjs';

const YT_VIDEO_MODIFIERS_SUFFIX = [
  '',
  'review',
  'đánh giá',
  'trên tay',
  'mở hộp',
  'so sánh',
  'hướng dẫn',
  'cách',
  'test',
  'có nên mua',
  'nên mua',
  'tốt nhất',
  'lỗi',
  'giá',
  '2026',
];

const YT_VIDEO_MODIFIERS_PREFIX = [
  'review',
  'đánh giá',
  'so sánh',
  'mở hộp',
  'cách chọn',
  'hướng dẫn',
];

const YT_ALPHABET_VI = [
  'a', 'b', 'c', 'd', 'đ', 'e', 'g', 'h', 'i', 'k', 'l', 'm',
  'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'x',
  '1', '2', '3', '5',
];

const HOT_YT_SERP_LRU = new Map();
const HOT_YT_SERP_MAX = 80;
const HOT_YT_SERP_TTL_MS = 60 * 60 * 1000;
const YT_SERP_SQLITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getHotYtSerp(key) {
  const hit = HOT_YT_SERP_LRU.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > HOT_YT_SERP_TTL_MS) {
    HOT_YT_SERP_LRU.delete(key);
    return null;
  }
  HOT_YT_SERP_LRU.delete(key);
  HOT_YT_SERP_LRU.set(key, hit);
  return hit;
}

function setHotYtSerp(key, payload, cachedAt = Date.now()) {
  if (!key || !payload) return;
  if (HOT_YT_SERP_LRU.has(key)) HOT_YT_SERP_LRU.delete(key);
  HOT_YT_SERP_LRU.set(key, { payload, cachedAt });
  while (HOT_YT_SERP_LRU.size > HOT_YT_SERP_MAX) {
    const oldest = HOT_YT_SERP_LRU.keys().next().value;
    if (!oldest) break;
    HOT_YT_SERP_LRU.delete(oldest);
  }
}

function ytSerpCacheKey(keyword = '') {
  const clean = String(keyword || '').trim().toLowerCase();
  const h = crypto.createHash('sha1').update(clean).digest('hex').slice(0, 16);
  return `yt_serp_v1|vn|${h}`;
}

function stripAccentsYt(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function maskYtKey(val = '') {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 5)}••••••••${s.slice(-4)}`;
}

function ensureYouTubePoolMigrated() {
  const existing = listYouTubeAccounts({ includeKeys: true });
  if (existing.length > 0) return existing;
  const envKey = String(readEnv().YOUTUBE_API_KEY || '').trim();
  if (!envKey) return [];
  upsertYouTubeAccount({
    label: 'YouTube Project #1 (.env)',
    apiKey: envKey,
    dailyLimit: 10000,
    status: 'active',
    isPrimary: true,
    lastCheckedAt: Date.now(),
  });
  return listYouTubeAccounts({ includeKeys: true });
}

export function syncPrimaryYouTubeKeyToEnv() {
  const accs = listYouTubeAccounts({ includeKeys: true });
  const chosen =
    accs.find((a) => a.isPrimary && a.status === 'active') ||
    accs.find((a) => a.status === 'active') ||
    accs.find((a) => a.isPrimary) ||
    accs[0] ||
    null;
  updateEnv({ YOUTUBE_API_KEY: chosen?.apiKey || '' });
}

export function getYouTubePoolOverview() {
  ensureYouTubePoolMigrated();
  const accounts = listYouTubeAccounts({ includeKeys: false });
  const todayDatePt = getYouTubePtDateKey();

  let activeCount = 0;
  let totalDailyLimit = 0;
  let todayUnitsUsed = 0;
  let todayUnitsRemaining = 0;
  let totalLifetimeUnits = 0;

  for (const a of accounts) {
    totalLifetimeUnits += Number(a.totalUnits || 0);
    if (a.status !== 'paused' && a.status !== 'invalid') {
      totalDailyLimit += Number(a.dailyLimit || 10000);
      todayUnitsUsed += Number(a.todayUnits || 0);
      todayUnitsRemaining += Number(a.remainingUnits || 0);
    }
    if (a.status === 'active' && Number(a.remainingUnits || 0) > 0) {
      activeCount++;
    }
  }

  const primaryAccount =
    accounts.find((a) => a.isPrimary && a.status === 'active' && a.remainingUnits > 0) ||
    accounts.find((a) => a.status === 'active' && a.remainingUnits > 0) ||
    accounts.find((a) => a.isPrimary) ||
    accounts[0] ||
    null;

  return {
    accounts,
    totalAccounts: accounts.length,
    activeCount,
    totalDailyLimit,
    todayUnitsUsed,
    todayUnitsRemaining,
    usedPct: totalDailyLimit > 0 ? Math.min(100, Math.round((todayUnitsUsed / totalDailyLimit) * 1000) / 10) : 0,
    estRemainingTop10: Math.floor(todayUnitsRemaining / 102),
    estRemainingChannelScans: Math.floor(todayUnitsRemaining / 3),
    totalLifetimeUnits,
    todayDatePt,
    primaryAccount,
  };
}

export function getYouTubeApiStatus() {
  const pool = getYouTubePoolOverview();
  const pri = pool.primaryAccount;
  return {
    configured: pool.totalAccounts > 0,
    maskedKey: pri?.apiKeyMasked || '',
    activeCount: pool.activeCount,
    totalAccounts: pool.totalAccounts,
    totalDailyLimit: pool.totalDailyLimit,
    todayUnitsUsed: pool.todayUnitsUsed,
    todayUnitsRemaining: pool.todayUnitsRemaining,
    estRemainingTop10: pool.estRemainingTop10,
    estRemainingChannelScans: pool.estRemainingChannelScans,
    primaryLabel: pri?.label || '',
    todayDatePt: pool.todayDatePt,
  };
}

async function probeYouTubeApiKeyRaw(apiKey = '') {
  const key = String(apiKey || '').trim();
  if (!key) return { ok: false, error: 'Thiếu mã API Key.', isInvalid: true, isQuota: false };
  const probeUrl = `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(key)}`;
  try {
    const resp = await fetch(probeUrl);
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      return { ok: true, error: '', isInvalid: false, isQuota: false };
    }
    const msg = data?.error?.message || `HTTP ${resp.status}`;
    const reasons = (data?.error?.errors || []).map((e) => e?.reason).filter(Boolean);
    const isQuota = resp.status === 403 && (reasons.includes('quotaExceeded') || reasons.includes('dailyLimitExceeded') || /quota/i.test(msg));
    const isDisabled = /accessNotConfigured|has not been used in project|disabled/i.test(msg);
    const isInvalid = !isQuota && (resp.status === 400 || resp.status === 401 || resp.status === 403 || isDisabled);
    const friendly = isDisabled
      ? `Google Cloud Project chưa bật "YouTube Data API v3" (${msg})`
      : isQuota
        ? `Khóa đã chạm hạn mức 10.000 units hôm nay (tự làm mới 14h–15h VN): ${msg}`
        : msg;
    return { ok: false, error: friendly, isInvalid, isQuota };
  } catch (err) {
    return { ok: false, error: err?.message || 'Lỗi mạng khi kiểm tra YouTube API Key.', isInvalid: false, isQuota: false };
  }
}

export async function verifyAndSyncYouTubeKey({
  id = '',
  label = '',
  apiKey = '',
  dailyLimit,
  setAsPrimary,
} = {}) {
  ensureYouTubePoolMigrated();
  const existing = id ? getYouTubeAccountById(id, true) : null;
  const keyToTest = String(apiKey || existing?.apiKey || '').trim();
  if (!keyToTest) throw new Error('Vui lòng nhập mã YOUTUBE_API_KEY (AIzaSy...).');

  const probe = await probeYouTubeApiKeyRaw(keyToTest);
  const nextStatus = probe.ok ? 'active' : probe.isQuota ? 'quota_exhausted' : 'invalid';

  const saved = upsertYouTubeAccount({
    id: existing?.id || '',
    label: label || existing?.label || '',
    apiKey: keyToTest,
    dailyLimit: dailyLimit !== undefined ? Number(dailyLimit) : existing?.dailyLimit,
    status: nextStatus,
    isPrimary: setAsPrimary !== undefined ? Boolean(setAsPrimary) : undefined,
    lastCheckedAt: Date.now(),
    lastError: probe.ok ? '' : probe.error,
  });

  if (probe.ok) {
    recordYouTubeAccountUsage(saved.id, 1);
  } else if (probe.isQuota) {
    markYouTubeAccountQuotaExhausted(saved.id, probe.error);
  }
  syncPrimaryYouTubeKeyToEnv();

  return {
    ok: probe.ok,
    error: probe.error,
    account: getYouTubeAccountById(saved.id, false),
  };
}

export async function scanAllYouTubeAccounts() {
  ensureYouTubePoolMigrated();
  const all = listYouTubeAccounts({ includeKeys: true });
  let okCount = 0;
  for (const acc of all) {
    if (acc.status === 'paused') continue;
    const res = await verifyAndSyncYouTubeKey({ id: acc.id });
    if (res.ok) okCount++;
  }
  return { scannedCount: all.filter((a) => a.status !== 'paused').length, okCount };
}

export async function testAndSaveYouTubeApiKey(rawKey = '', { save = true, label = '' } = {}) {
  const key = String(rawKey || '').trim();
  if (!key) {
    if (save) {
      const accs = listYouTubeAccounts();
      const pri = accs.find((a) => a.isPrimary) || accs[0];
      if (pri) deleteYouTubeAccount(pri.id);
      syncPrimaryYouTubeKeyToEnv();
      return { ok: true, cleared: true, youtube: getYouTubeApiStatus(), youtubePool: getYouTubePoolOverview() };
    }
    throw new Error('Vui lòng nhập YouTube Data API v3 Key (bắt đầu bằng AIza...).');
  }

  const res = await verifyAndSyncYouTubeKey({ label: label || 'YouTube API Key', apiKey: key, setAsPrimary: true });
  if (!res.ok) {
    throw new Error(`YouTube Data API v3 từ chối khóa này: ${res.error}`);
  }
  return {
    ok: true,
    youtube: getYouTubeApiStatus(),
    youtubePool: getYouTubePoolOverview(),
  };
}

/**
 * Executes a YouTube Data API v3 GET request with automatic multi-key rotation
 * and exact unit cost accounting (search.list=100, videos.list=1, channels.list=1, playlistItems.list=1).
 */
async function youtubeApiFetchWithRotation(baseUrl, paramsObj = {}, { unitCost = 1, label = 'YouTube Data API v3' } = {}) {
  const allKeys = ensureYouTubePoolMigrated();
  if (allKeys.length === 0) {
    const err = new Error(
      'Chưa cấu hình khóa miễn phí YouTube Data API v3 (YOUTUBE_API_KEY). Hãy vào ⚙ Cài đặt API → Tab YouTube để thêm 1 hoặc nhiều khóa miễn phí (10.000 units/ngày mỗi khóa)!'
    );
    err.code = 'MISSING_YOUTUBE_API_KEY';
    throw err;
  }

  // Order candidate keys: primary active with enough remaining units first, then other active keys by remaining units desc
  const candidates = allKeys
    .filter((a) => a.status === 'active' && a.apiKey)
    .sort((a, b) => {
      const aFit = a.remainingUnits >= unitCost ? 1 : 0;
      const bFit = b.remainingUnits >= unitCost ? 1 : 0;
      if (aFit !== bFit) return bFit - aFit;
      if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
      return b.remainingUnits - a.remainingUnits;
    });

  if (candidates.length === 0) {
    throw new Error(
      'Toàn bộ khóa YouTube Data API v3 trong quỹ đã hết hạn mức hôm nay (hoặc đang tạm tắt/lỗi). Hạn mức tự làm mới lúc 14h–15h VN (00:00 PT), hoặc bạn có thể thêm khóa Project mới trong ⚙ Cài đặt API → Tab YouTube!'
    );
  }

  let lastErrMsg = '';
  for (let i = 0; i < candidates.length; i++) {
    const acc = candidates[i];
    const url = new URL(baseUrl);
    for (const [k, v] of Object.entries(paramsObj || {})) {
      if (v !== undefined && v !== null && String(v) !== '') {
        url.searchParams.set(k, String(v));
      }
    }
    url.searchParams.set('key', acc.apiKey);

    const resp = await fetch(url.toString());
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      recordYouTubeAccountUsage(acc.id, unitCost);
      return {
        data,
        usedKeyId: acc.id,
        usedKeyLabel: acc.label,
        rotated: i > 0,
      };
    }

    const msg = data?.error?.message || `HTTP ${resp.status}`;
    const reasons = (data?.error?.errors || []).map((e) => e?.reason).filter(Boolean);
    const isQuota =
      resp.status === 403 &&
      (reasons.includes('quotaExceeded') || reasons.includes('dailyLimitExceeded') || /quota/i.test(msg));
    const isInvalidKey =
      reasons.includes('keyInvalid') ||
      reasons.includes('accessNotConfigured') ||
      /API key not valid|has not been used in project|disabled/i.test(msg);

    lastErrMsg = msg;
    if (isQuota) {
      markYouTubeAccountQuotaExhausted(acc.id, msg);
      continue;
    }
    if (isInvalidKey) {
      markYouTubeAccountInvalid(acc.id, msg);
      continue;
    }
    throw new Error(`${label} lỗi: ${msg}`);
  }

  throw new Error(
    `Đã xoay qua toàn bộ ${candidates.length} khóa YouTube API nhưng đều hết hạn mức hoặc lỗi (tự mở lại 14h–15h VN): ${lastErrMsg}`
  );
}

// ============================================================================
// 1. Official YouTube Vietnam Autocomplete (ds=yt, hl=vi, gl=vn — Free 0đ)
// ============================================================================

async function querySingleYouTubeSuggest(query, hl = 'vi', gl = 'vn') {
  const url = new URL('https://suggestqueries.google.com/complete/search');
  url.searchParams.set('client', 'firefox');
  url.searchParams.set('ds', 'yt');
  url.searchParams.set('hl', hl);
  url.searchParams.set('gl', gl);
  url.searchParams.set('q', query);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const json = await resp.json();
    if (Array.isArray(json) && Array.isArray(json[1])) {
      return json[1].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
    }
    return [];
  } catch {
    clearTimeout(timer);
    return [];
  }
}

export async function harvestYouTubeAutocomplete({ seeds = [], depth = 'standard' } = {}) {
  const cleanSeeds = Array.from(
    new Set(
      (Array.isArray(seeds) ? seeds : [seeds])
        .map((s) => String(s || '').trim().toLowerCase())
        .filter(Boolean)
    )
  ).slice(0, 5);

  if (cleanSeeds.length === 0) {
    throw new Error('Vui lòng nhập ít nhất 1 từ khóa gốc để mở rộng trên YouTube Việt Nam.');
  }

  // Track rich discovery metadata per keyword
  const kwMetaMap = new Map();
  const upsertKwMeta = (kw, patch) => {
    const clean = String(kw || '').trim().toLowerCase();
    if (!clean || clean.length > 95) return;
    const prev = kwMetaMap.get(clean);
    if (!prev) {
      kwMetaMap.set(clean, {
        keyword: clean,
        isSeed: Boolean(patch.isSeed),
        ytSuggestRank: patch.ytSuggestRank ?? null,
        ytSuggestSource: patch.ytSuggestSource || 'video_modifier',
        discoveredBy: patch.discoveredBy || '',
        appearCount: 1,
      });
      return;
    }
    prev.appearCount += 1;
    if (patch.isSeed) prev.isSeed = true;
    if (patch.ytSuggestRank != null && (prev.ytSuggestRank == null || patch.ytSuggestRank < prev.ytSuggestRank)) {
      prev.ytSuggestRank = patch.ytSuggestRank;
      prev.ytSuggestSource = 'direct_top';
    } else if (prev.ytSuggestSource === 'alphabet' && patch.ytSuggestSource === 'video_modifier') {
      prev.ytSuggestSource = 'video_modifier';
    }
  };

  for (const seed of cleanSeeds) {
    upsertKwMeta(seed, { isSeed: true, ytSuggestSource: 'seed', discoveredBy: seed });
  }

  const taskList = [];
  const seenQuery = new Set();
  const pushTask = (q, kind) => {
    const cleanQ = String(q || '').trim().toLowerCase();
    if (!cleanQ || seenQuery.has(cleanQ)) return;
    seenQuery.add(cleanQ);
    taskList.push({ q: cleanQ, kind });
  };

  for (const seed of cleanSeeds) {
    pushTask(seed, 'direct_top');
    for (const suf of YT_VIDEO_MODIFIERS_SUFFIX) {
      if (suf) pushTask(`${seed} ${suf}`, 'video_modifier');
    }
    for (const pre of YT_VIDEO_MODIFIERS_PREFIX) {
      pushTask(`${pre} ${seed}`, 'video_modifier');
    }
    if (depth === 'deep') {
      for (const ch of YT_ALPHABET_VI) {
        pushTask(`${seed} ${ch}`, 'alphabet');
      }
    }
  }

  const CONCURRENCY = 6;
  for (let i = 0; i < taskList.length; i += CONCURRENCY) {
    const batch = taskList.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((t) => querySingleYouTubeSuggest(t.q)));
    batch.forEach((task, bIdx) => {
      const suggestions = results[bIdx] || [];
      suggestions.forEach((sKw, rankIdx) => {
        upsertKwMeta(sKw, {
          ytSuggestRank: task.kind === 'direct_top' ? rankIdx + 1 : null,
          ytSuggestSource: task.kind,
          discoveredBy: task.q,
        });
      });
    });
  }

  return {
    queriesRun: taskList.length,
    entries: Array.from(kwMetaMap.values()),
  };
}

// ============================================================================
// 2. Transparent [TỰ SUY] Hybrid YouTube Volume & Demand Estimator
//    (Inspired by Ahrefs Google→YT Correlation × vidIQ/KeywordTool Suggest Rank)
// ============================================================================

const VIDEO_INTENT_RULES = [
  {
    key: 'video_review',
    label: 'Review & Test',
    kIntent: 0.65,
    intentPts: 20,
    regex: /\b(review|danh gia|tren tay|mo hop|unbox|unboxing|trai nghiem|cam nhan|test|fps|benchmark|hieu nang|thuc te|chi tiet|kham pha|teaser|trailer|gameplay)\b/i,
  },
  {
    key: 'video_tutorial',
    label: 'Hướng dẫn / Cách làm',
    kIntent: 0.60,
    intentPts: 19,
    regex: /\b(huong dan|cach|tu lam|sua|khac phuc|loi|cai dat|setup|build|lap rap|lap dat|thiet lap|meo|thu thuat|tips|toi uu|nang cap|ve sinh|thay|ket noi|su dung|dung|hoc|lam sao)\b/i,
  },
  {
    key: 'video_compare',
    label: 'So sánh & Tư vấn',
    kIntent: 0.45,
    intentPts: 16,
    regex: /\b(so sanh|vs|hay|nen mua|co nen mua|tot nhat|top \d|dang mua|lua chon|chon mua|nao tot|khac nhau|khac gi|duoi \d|tam gia)\b/i,
  },
  {
    key: 'transactional_web',
    label: 'Mua hàng (Thiên Web)',
    kIntent: 0.12,
    intentPts: 6,
    regex: /\b(gia bao nhieu|gia re|mua o dau|tra gop|khuyen mai|giam gia|chinh hang|cu|thanh ly|bao hanh|cua hang|shop|ha noi|tphcm|hcm|tp hcm|sai gon|da nang|shopee|lazada|tiki)\b/i,
  },
];

export function classifyYouTubeVideoIntent(keyword = '') {
  const noAcc = stripAccentsYt(keyword);
  for (const rule of VIDEO_INTENT_RULES) {
    if (rule.regex.test(noAcc)) {
      return {
        videoIntent: rule.key,
        videoIntentLabel: rule.label,
        kIntent: rule.kIntent,
        intentPts: rule.intentPts,
      };
    }
  }
  return {
    videoIntent: 'product_model',
    videoIntentLabel: 'Sản phẩm / Chủ đề',
    kIntent: 0.28,
    intentPts: 11,
  };
}

function roundFriendlySearchVolume(raw = 0) {
  const n = Math.max(0, Math.round(Number(raw || 0)));
  if (n === 0) return 0;
  if (n < 50) return Math.max(10, Math.round(n / 5) * 5);
  if (n < 1000) return Math.round(n / 10) * 10;
  if (n < 10000) return Math.round(n / 50) * 50;
  return Math.round(n / 100) * 100;
}

export function computeYouTubeEstimatedMetrics({
  keyword = '',
  googleAdsVol = null,
  ytSuggestRank = null,
  ytSuggestSource = 'none',
  isSeed = false,
  ytSerp = null,
} = {}) {
  const intentInfo = classifyYouTubeVideoIntent(keyword);

  let kSuggest = 0.35;
  let suggestPts = 4;
  let suggestReason = 'Không thấy trong gợi ý YT';

  if (ytSuggestRank != null && ytSuggestRank <= 3) {
    kSuggest = 1.25;
    suggestPts = 35;
    suggestReason = `Top #${ytSuggestRank} gợi ý trực tiếp YouTube`;
  } else if (ytSuggestRank != null && ytSuggestRank <= 10) {
    kSuggest = 1.05;
    suggestPts = 27;
    suggestReason = `Top #${ytSuggestRank} gợi ý trực tiếp YouTube`;
  } else if (ytSuggestSource === 'seed' || isSeed) {
    kSuggest = 1.15;
    suggestPts = 26;
    suggestReason = 'Từ khóa hạt giống gốc';
  } else if (ytSuggestSource === 'video_modifier') {
    kSuggest = 0.95;
    suggestPts = 20;
    suggestReason = 'Gợi ý YouTube theo cụm Video';
  } else if (ytSuggestSource === 'alphabet') {
    kSuggest = 0.75;
    suggestPts = 14;
    suggestReason = 'Gợi ý YouTube mở rộng A–Z';
  }

  const hasAdsVol = googleAdsVol !== null && googleAdsVol !== undefined && Number.isFinite(Number(googleAdsVol));
  const adsNum = hasAdsVol ? Number(googleAdsVol) : 0;

  let estYtMonthlySearches = null;
  let formulaBreakdown = '';

  if (hasAdsVol && adsNum > 0) {
    estYtMonthlySearches = roundFriendlySearchVolume(adsNum * intentInfo.kIntent * kSuggest);
    formulaBreakdown = `[TỰ SUY] ${adsNum.toLocaleString('vi-VN')} (Google Ads) × ${intentInfo.kIntent} (${intentInfo.videoIntentLabel}) × ${kSuggest} (${suggestReason}) ≈ ${estYtMonthlySearches.toLocaleString('vi-VN')}/tháng`;
  } else if (ytSuggestRank != null || ytSuggestSource === 'video_modifier' || ytSuggestSource === 'alphabet') {
    estYtMonthlySearches = null;
    formulaBreakdown = `[TỰ SUY] Google Ads = ${hasAdsVol ? '0' : 'Chưa đo'}, nhưng có mặt trên thanh gợi ý YouTube VN (${suggestReason}) — Nhu cầu đặc thù YouTube (không tự bịa số tuyệt đối).`;
  } else {
    estYtMonthlySearches = hasAdsVol ? 0 : null;
    formulaBreakdown = `[TỰ SUY] Chưa có tín hiệu tìm kiếm đáng kể trên cả Google Ads và gợi ý YouTube VN.`;
  }

  const isYtNativeOnly =
    (ytSuggestRank != null || ytSuggestSource === 'video_modifier' || ytSuggestSource === 'alphabet') &&
    (!hasAdsVol || adsNum === 0);

  // Demand Score (0 - 100) [TỰ SUY]
  const volPts =
    estYtMonthlySearches != null && estYtMonthlySearches > 0
      ? Math.min(45, Math.round(Math.log10(estYtMonthlySearches + 1) * 10.5))
      : isYtNativeOnly
        ? 16
        : 0;

  let velocityBoost = 0;
  if (ytSerp?.summary?.medianViewsPerDay > 0) {
    velocityBoost = Math.min(18, Math.round(Math.log10(ytSerp.summary.medianViewsPerDay + 1) * 5));
  }

  const ytDemandScore = Math.max(0, Math.min(100, Math.round(suggestPts + volPts + intentInfo.intentPts + velocityBoost * 0.5)));

  // If live YouTube SERP audit exists, recompute Opportunity Score combining Demand + Competition + Outliers
  let ytOpportunityScore = null;
  if (ytSerp?.summary) {
    const comp = Number(ytSerp.summary.competitionScore ?? 50);
    const outlierBonus = ytSerp.summary.outlierVideoCount >= 2 ? 12 : ytSerp.summary.outlierVideoCount === 1 ? 6 : 0;
    ytOpportunityScore = Math.max(
      0,
      Math.min(100, Math.round(ytDemandScore * 0.52 + (100 - comp) * 0.48 + outlierBonus))
    );
  }

  return {
    videoIntent: intentInfo.videoIntent,
    videoIntentLabel: intentInfo.videoIntentLabel,
    kIntent: intentInfo.kIntent,
    kSuggest,
    estYtMonthlySearches,
    isYtNativeOnly,
    ytDemandScore,
    ytOpportunityScore,
    formulaBreakdown,
  };
}

// ============================================================================
// 3. Combined YouTube Keyword Discovery / Bulk Check Pipeline
// ============================================================================

export async function discoverYouTubeKeywords({
  seeds = [],
  mode = 'expand', // 'expand' | 'bulk_list'
  depth = 'standard', // 'standard' | 'deep'
  includeAdsMetrics = true,
  historyMonths = 12,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanMode = mode === 'bulk_list' ? 'bulk_list' : 'expand';

  let entries = [];
  let queriesRun = 0;

  if (cleanMode === 'bulk_list') {
    const uniqueList = Array.from(
      new Set(
        (Array.isArray(seeds) ? seeds : String(seeds || '').split(/[\n,;]+/))
          .map((s) => String(s || '').trim().toLowerCase())
          .filter(Boolean)
      )
    ).slice(0, 500);

    if (uniqueList.length === 0) {
      throw new Error('Vui lòng dán ít nhất 1 từ khóa để kiểm tra trên YouTube.');
    }

    // Verify top 60 keywords live on YouTube VN Autocomplete (fast < 2s)
    const verifyTargets = uniqueList.slice(0, 60);
    const verifiedMap = new Map();
    const CONCURRENCY = 6;
    for (let i = 0; i < verifyTargets.length; i += CONCURRENCY) {
      const batch = verifyTargets.slice(i, i + CONCURRENCY);
      const resBatch = await Promise.all(batch.map((q) => querySingleYouTubeSuggest(q)));
      queriesRun += batch.length;
      batch.forEach((kw, idx) => {
        const suggs = resBatch[idx] || [];
        const exactIdx = suggs.findIndex((s) => s === kw || stripAccentsYt(s) === stripAccentsYt(kw));
        if (exactIdx >= 0) {
          verifiedMap.set(kw, { ytSuggestRank: exactIdx + 1, ytSuggestSource: 'direct_top' });
        } else if (suggs.some((s) => s.includes(kw))) {
          verifiedMap.set(kw, { ytSuggestRank: null, ytSuggestSource: 'video_modifier' });
        }
      });
    }

    entries = uniqueList.map((kw, idx) => {
      const hit = verifiedMap.get(kw);
      return {
        keyword: kw,
        listIndex: idx,
        isSeed: false,
        ytSuggestRank: hit?.ytSuggestRank ?? null,
        ytSuggestSource: hit?.ytSuggestSource || 'none',
        discoveredBy: '',
        appearCount: hit ? 1 : 0,
      };
    });
  } else {
    const harvested = await harvestYouTubeAutocomplete({ seeds, depth });
    queriesRun = harvested.queriesRun;
    entries = harvested.entries.map((e, idx) => ({ ...e, listIndex: idx }));
  }

  // Enrich with Google Ads Historical Metrics (real GỐC API data or 0ms 365-day local archive)
  const keywordsList = entries.map((e) => e.keyword);
  const adsMap = new Map();
  let adsSourceLabel = 'Kho cục bộ (0 tốn API)';

  if (includeAdsMetrics && getGoogleAdsStatus().ready && keywordsList.length > 0) {
    try {
      const hist = await fetchHistoricalMetrics({
        keywords: keywordsList,
        historyMonths: Number(historyMonths) || 12,
        sourceLabel: 'youtube_research',
        bypassCache: Boolean(bypassCache),
      });
      for (const it of hist.items || []) {
        const k = String(it.keyword || '').trim().toLowerCase();
        if (k) adsMap.set(k, { ...it, metricsFromArchive: false, metricsArchivedAt: null });
      }
      adsSourceLabel = `Google Ads API (${hist.fromApi || 0} mới • ${hist.fromCache || 0} đệm)`;
    } catch {
      const fb = getFreshOrArchivedMetricsBatch(keywordsList, '2704', '1040', Number(historyMonths) || 12);
      for (const [k, v] of fb.hits.entries()) adsMap.set(k, v);
      adsSourceLabel = 'Kho cục bộ dự phòng (Ads tạm lỗi)';
    }
  } else if (keywordsList.length > 0) {
    const reused = getFreshOrArchivedMetricsBatch(keywordsList, '2704', '1040', Number(historyMonths) || 12);
    for (const [k, v] of reused.hits.entries()) adsMap.set(k, v);
  }

  // Merge into unified analyzed records + attach any 0ms cached YouTube Top-10 SERP audits
  const items = entries.map((entry) => {
    const rawAds = adsMap.get(entry.keyword);
    const analyzedAds = analyzeSingleKeyword(
      rawAds || {
        keyword: entry.keyword,
        source: 'youtube_suggest',
        avgMonthlySearches: null,
        competition: 'UNSPECIFIED',
        competitionIndex: null,
        lowBid: null,
        highBid: null,
        monthly: [],
      }
    );

    const serpKey = ytSerpCacheKey(entry.keyword);
    const cachedSerp =
      getHotYtSerp(serpKey)?.payload ||
      getCachedAnalyticsReportWithMeta(serpKey, YT_SERP_SQLITE_TTL_MS)?.payload ||
      null;
    if (cachedSerp) setHotYtSerp(serpKey, cachedSerp);

    const est = computeYouTubeEstimatedMetrics({
      keyword: entry.keyword,
      googleAdsVol: analyzedAds.avgMonthlySearches,
      ytSuggestRank: entry.ytSuggestRank,
      ytSuggestSource: entry.ytSuggestSource,
      isSeed: entry.isSeed,
      ytSerp: cachedSerp,
    });

    return {
      listIndex: entry.listIndex,
      keyword: entry.keyword,
      isSeed: Boolean(entry.isSeed),
      ytSuggestRank: entry.ytSuggestRank,
      ytSuggestSource: entry.ytSuggestSource,
      appearCount: entry.appearCount || 1,
      avgMonthlySearches: analyzedAds.avgMonthlySearches,
      metricsFromArchive: Boolean(analyzedAds.metricsFromArchive),
      metricsArchivedAt: analyzedAds.metricsArchivedAt || null,
      threeMonthChangePct: analyzedAds.threeMonthChangePct ?? null,
      threeMonthChangeInf: Boolean(analyzedAds.threeMonthChangeInf),
      yoyChangePct: analyzedAds.yoyChangePct ?? null,
      yoyChangeInf: Boolean(analyzedAds.yoyChangeInf),
      competition: analyzedAds.competition || 'UNSPECIFIED',
      competitionIndex: analyzedAds.competitionIndex ?? null,
      avgCpc: analyzedAds.avgCpc ?? null,
      peakMonth: analyzedAds.peakMonth || '',
      monthly: analyzedAds.monthly || [],
      ...est,
      ytSerp: cachedSerp
        ? {
            summary: cachedSerp.summary,
            topTags: (cachedSerp.topTags || []).slice(0, 8),
            checkedAt: cachedSerp.checkedAt,
          }
        : null,
    };
  });

  // Sort for 'expand' mode: Seed first, then highest Demand Score & Est. YT Vol; preserve exact order for 'bulk_list'
  if (cleanMode === 'expand') {
    items.sort((a, b) => {
      if (a.isSeed !== b.isSeed) return a.isSeed ? -1 : 1;
      if (b.ytDemandScore !== a.ytDemandScore) return b.ytDemandScore - a.ytDemandScore;
      return Number(b.estYtMonthlySearches ?? b.avgMonthlySearches ?? -1) - Number(a.estYtMonthlySearches ?? a.avgMonthlySearches ?? -1);
    });
  }

  let totalGoogleVol = 0;
  let totalEstYtVol = 0;
  let highVideoIntentCount = 0;
  let ytNativeCount = 0;
  let directSuggestCount = 0;

  for (const it of items) {
    if (it.avgMonthlySearches > 0) totalGoogleVol += Number(it.avgMonthlySearches);
    if (it.estYtMonthlySearches > 0) totalEstYtVol += Number(it.estYtMonthlySearches);
    if (['video_review', 'video_tutorial', 'video_compare'].includes(it.videoIntent)) highVideoIntentCount++;
    if (it.isYtNativeOnly) ytNativeCount++;
    if (it.ytSuggestRank != null) directSuggestCount++;
  }

  return {
    mode: cleanMode,
    depth,
    queriesRun,
    adsSourceLabel,
    elapsedMs: Date.now() - tStart,
    youtubeApi: getYouTubeApiStatus(),
    summary: {
      totalKeywords: items.length,
      directSuggestCount,
      ytNativeCount,
      highVideoIntentCount,
      totalGoogleVol,
      totalEstYtVol,
    },
    items,
  };
}

// ============================================================================
// 4. Official YouTube Data API v3 Top-10 Competitor Video & Tags Audit
//    (102 units/keyword: search.list=100 + videos.list=1 + channels.list=1, 7d SQLite cache)
// ============================================================================

function parseIsoDurationSec(iso = '') {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(iso || ''));
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function medianOf(arr = []) {
  const nums = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

export async function analyzeYouTubeKeywordSerp({
  keyword = '',
  googleAdsVol = null,
  ytSuggestRank = null,
  ytSuggestSource = 'none',
  bypassCache = false,
} = {}) {
  const cleanKw = String(keyword || '').trim().toLowerCase();
  if (!cleanKw) {
    throw new Error('Thiếu từ khóa cần soi Top 10 video YouTube.');
  }

  const cKey = ytSerpCacheKey(cleanKw);
  if (!bypassCache) {
    const hot = getHotYtSerp(cKey);
    if (hot?.payload) {
      return { ...hot.payload, fromCache: true, cacheTier: 'ram' };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cKey, YT_SERP_SQLITE_TTL_MS);
    if (sqlHit?.payload) {
      setHotYtSerp(cKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true, cacheTier: 'sqlite' };
    }
  }

  // 1. search.list (100 units — auto key rotation & exact unit ledger)
  const { data: sData, usedKeyLabel } = await youtubeApiFetchWithRotation(
    'https://www.googleapis.com/youtube/v3/search',
    {
      part: 'snippet',
      type: 'video',
      regionCode: 'VN',
      relevanceLanguage: 'vi',
      maxResults: '10',
      q: cleanKw,
    },
    { unitCost: 100, label: 'YouTube search.list' }
  );

  const searchItems = (sData.items || []).filter((it) => it?.id?.videoId);
  const videoIds = searchItems.map((it) => it.id.videoId);
  if (videoIds.length === 0) {
    return {
      keyword: cleanKw,
      fromCache: false,
      usedKeyLabel,
      unitsUsed: 100,
      checkedAt: Date.now(),
      summary: {
        videoCount: 0,
        avgViews: 0,
        medianViews: 0,
        avgViewsPerDay: 0,
        medianViewsPerDay: 0,
        avgChannelSubs: 0,
        medianChannelSubs: 0,
        maxOutlierRatio: 0,
        outlierVideoCount: 0,
        exactTitleMatchPct: 0,
        freshVideoCount: 0,
        competitionScore: 20,
        opportunityScore: 60,
        verdictLabel: 'Rất ít video cạnh tranh',
      },
      topTags: [],
      topVideos: [],
    };
  }

  // 2. videos.list (1 unit for all 10 videos)
  const { data: vData } = await youtubeApiFetchWithRotation(
    'https://www.googleapis.com/youtube/v3/videos',
    {
      part: 'snippet,statistics,contentDetails',
      id: videoIds.join(','),
    },
    { unitCost: 1, label: 'YouTube videos.list' }
  );

  const videoById = new Map();
  const channelIds = new Set();
  for (const v of vData.items || []) {
    videoById.set(v.id, v);
    if (v?.snippet?.channelId) channelIds.add(v.snippet.channelId);
  }

  // 3. channels.list (1 unit for all unique channels)
  const channelById = new Map();
  if (channelIds.size > 0) {
    try {
      const { data: cData } = await youtubeApiFetchWithRotation(
        'https://www.googleapis.com/youtube/v3/channels',
        {
          part: 'statistics,snippet',
          id: Array.from(channelIds).join(','),
        },
        { unitCost: 1, label: 'YouTube channels.list' }
      );
      for (const ch of cData.items || []) {
        channelById.set(ch.id, ch);
      }
    } catch {
      // keep video stats if channel lookup fails
    }
  }

  const nowMs = Date.now();
  const kwNoAcc = stripAccentsYt(cleanKw);
  const tagFreq = new Map();

  const topVideos = videoIds
    .map((vid, idx) => {
      const v = videoById.get(vid);
      if (!v) return null;
      const sn = v.snippet || {};
      const st = v.statistics || {};
      const ch = channelById.get(sn.channelId);
      const chSubs = Number(ch?.statistics?.subscriberCount || 0);
      const views = Number(st.viewCount || 0);
      const likes = Number(st.likeCount || 0);
      const comments = Number(st.commentCount || 0);
      const pubMs = sn.publishedAt ? Date.parse(sn.publishedAt) : nowMs;
      const ageDays = Math.max(1, Math.round((nowMs - pubMs) / 86_400_000));
      const viewsPerDay = Math.round(views / ageDays);
      const outlierRatio = chSubs > 0 ? Math.round((views / chSubs) * 10) / 10 : null;
      const durationSec = parseIsoDurationSec(v.contentDetails?.duration || '');
      const title = String(sn.title || '').trim();
      const titleNoAcc = stripAccentsYt(title);
      const exactTitleMatch = Boolean(kwNoAcc && titleNoAcc.includes(kwNoAcc));
      const tags = Array.isArray(sn.tags) ? sn.tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
      const hasShortMarker = /#shorts?\b/i.test(title) || tags.some((t) => /^#?shorts?$/i.test(t));
      const isShort = Boolean((durationSec > 0 && durationSec <= 60) || (hasShortMarker && durationSec > 0 && durationSec <= 65));
      const likeRatePct = views > 0 ? Math.round((likes / views) * 10000) / 100 : 0;
      const commentRatePct = views > 0 ? Math.round((comments / views) * 10000) / 100 : 0;
      for (const t of tags) {
        const tk = t.toLowerCase();
        tagFreq.set(tk, { tag: t, count: (tagFreq.get(tk)?.count || 0) + 1 });
      }

      return {
        rank: idx + 1,
        videoId: vid,
        url: isShort ? `https://www.youtube.com/shorts/${vid}` : `https://www.youtube.com/watch?v=${vid}`,
        thumbnail: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url || '',
        title,
        channelId: sn.channelId || '',
        channelTitle: sn.channelTitle || '',
        channelSubs: chSubs,
        views,
        likes,
        comments,
        likeRatePct,
        commentRatePct,
        isShort,
        publishedAt: sn.publishedAt || '',
        ageDays,
        viewsPerDay,
        outlierRatio,
        durationSec,
        exactTitleMatch,
        tags: tags.slice(0, 15),
      };
    })
    .filter(Boolean);

  const viewsArr = topVideos.map((v) => v.views);
  const vpdArr = topVideos.map((v) => v.viewsPerDay);
  const subsArr = topVideos.map((v) => v.channelSubs).filter((s) => s > 0);
  const outliers = topVideos.map((v) => v.outlierRatio).filter((x) => x != null);

  const n = Math.max(1, topVideos.length);
  const avgViews = Math.round(viewsArr.reduce((a, b) => a + b, 0) / n);
  const medianViews = Math.round(medianOf(viewsArr));
  const avgViewsPerDay = Math.round(vpdArr.reduce((a, b) => a + b, 0) / n);
  const medianViewsPerDay = Math.round(medianOf(vpdArr));
  const avgChannelSubs = subsArr.length > 0 ? Math.round(subsArr.reduce((a, b) => a + b, 0) / subsArr.length) : 0;
  const medianChannelSubs = Math.round(medianOf(subsArr));
  const maxOutlierRatio = outliers.length > 0 ? Math.max(...outliers) : 0;
  const outlierVideoCount = topVideos.filter((v) => v.outlierRatio != null && v.outlierRatio >= 3 && v.views >= 3000).length;
  const exactTitleMatchPct = Math.round((topVideos.filter((v) => v.exactTitleMatch).length / n) * 100);
  const freshVideoCount = topVideos.filter((v) => v.ageDays <= 90).length;
  const shortsCount = topVideos.filter((v) => v.isShort).length;
  const longFormCount = topVideos.length - shortsCount;
  const avgLikeRatePct = Math.round((topVideos.reduce((s, v) => s + Number(v.likeRatePct || 0), 0) / n) * 100) / 100;
  const avgCommentRatePct = Math.round((topVideos.reduce((s, v) => s + Number(v.commentRatePct || 0), 0) / n) * 100) / 100;
  const bigChannelRatio = subsArr.length > 0 ? subsArr.filter((s) => s >= 100000).length / subsArr.length : 0;

  // Competition Score (0 - 100, higher = harder) [TỰ SUY]
  const subPts = medianChannelSubs > 0 ? Math.min(50, Math.round(Math.log10(medianChannelSubs + 1) * 9.5)) : 20;
  const titlePts = Math.round(exactTitleMatchPct * 0.25);
  const bigChPts = Math.round(bigChannelRatio * 20);
  const freshPts = Math.min(10, freshVideoCount * 2);
  const competitionScore = Math.max(5, Math.min(100, subPts + titlePts + bigChPts + freshPts));

  const tempPayload = {
    summary: {
      videoCount: topVideos.length,
      shortsCount,
      longFormCount,
      avgLikeRatePct,
      avgCommentRatePct,
      avgViews,
      medianViews,
      avgViewsPerDay,
      medianViewsPerDay,
      avgChannelSubs,
      medianChannelSubs,
      maxOutlierRatio,
      outlierVideoCount,
      exactTitleMatchPct,
      freshVideoCount,
      competitionScore,
    },
  };

  const est = computeYouTubeEstimatedMetrics({
    keyword: cleanKw,
    googleAdsVol,
    ytSuggestRank,
    ytSuggestSource,
    ytSerp: tempPayload,
  });

  const opportunityScore = est.ytOpportunityScore ?? Math.max(0, 100 - competitionScore);
  const verdictLabel =
    opportunityScore >= 72
      ? '🔥 Cơ hội Vàng (Dễ lên Top)'
      : opportunityScore >= 55
        ? '✅ Cơ hội Tốt'
        : opportunityScore >= 38
          ? '⚖️ Cạnh tranh Trung bình'
          : '🛡️ Cạnh tranh Cao';

  const topTags = Array.from(tagFreq.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 24);

  const payload = {
    keyword: cleanKw,
    checkedAt: Date.now(),
    summary: {
      ...tempPayload.summary,
      opportunityScore,
      verdictLabel,
    },
    topTags,
    topVideos,
  };

  setCachedAnalyticsReport(cKey, 'yt_serp', payload);
  setHotYtSerp(cKey, payload, payload.checkedAt);
  return { ...payload, fromCache: false, cacheTier: 'live' };
}

// ============================================================================
// 5. Competitor Channel Outlier Video Hunter (ONLY ~3 units per 50 videos!)
//    channels.list (1) + playlistItems.list (1) + videos.list (1)
// ============================================================================

const YT_CHANNEL_SQLITE_TTL_MS = 12 * 60 * 60 * 1000;

function parseYouTubeChannelInput(rawInput = '') {
  const s = String(rawInput || '').trim();
  if (!s) return null;

  // Direct Channel ID (UC...)
  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(s)) {
    return { type: 'channelId', value: s };
  }

  // Direct @handle
  if (/^@[a-zA-Z0-9._-]{2,}$/.test(s)) {
    return { type: 'handle', value: s.slice(1) };
  }

  // URL forms
  try {
    const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    const u = new URL(withProto);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      const pathStr = decodeURIComponent(u.pathname || '');
      if (host.includes('youtu.be')) {
        const vid = pathStr.replace(/^\/+/, '').split('/')[0];
        if (vid) return { type: 'videoId', value: vid };
      }
      const vParam = u.searchParams.get('v');
      if (vParam) return { type: 'videoId', value: vParam };

      const shortsM = pathStr.match(/^\/shorts\/([a-zA-Z0-9_-]{8,})/);
      if (shortsM) return { type: 'videoId', value: shortsM[1] };

      const handleM = pathStr.match(/^\/@([^/]+)/);
      if (handleM) return { type: 'handle', value: handleM[1] };

      const chM = pathStr.match(/^\/channel\/(UC[a-zA-Z0-9_-]{20,})/);
      if (chM) return { type: 'channelId', value: chM[1] };

      const userM = pathStr.match(/^\/(?:user|c)\/([^/]+)/);
      if (userM) return { type: 'handleOrUser', value: userM[1] };
    }
  } catch {
    // fallback below
  }

  // Plain handle/name without @
  if (/^[a-zA-Z0-9._-]{2,60}$/.test(s)) {
    return { type: 'handleOrUser', value: s };
  }

  return { type: 'query', value: s };
}

async function fetchYtJsonOrThrow(urlStr, label = 'YouTube Data API v3') {
  const resp = await fetch(urlStr);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data?.error?.message || `HTTP ${resp.status}`;
    if (resp.status === 403 && /quota/i.test(msg)) {
      throw new Error(`YouTube Data API v3 đã chạm hạn mức 10.000 units hôm nay (tự mở lại 14h–15h VN): ${msg}`);
    }
    throw new Error(`${label} lỗi: ${msg}`);
  }
  return data;
}

export async function analyzeYouTubeChannelOutliers({
  channelInput = '',
  maxVideos = 50,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const parsed = parseYouTubeChannelInput(channelInput);
  if (!parsed) {
    throw new Error('Vui lòng nhập @handle kênh (VD: @TenKenh), link kênh YouTube, Channel ID (UC...) hoặc link 1 video bất kỳ của kênh đối thủ.');
  }

  const capVideos = Math.min(100, Math.max(20, Number(maxVideos) || 50));
  const normInputKey = crypto
    .createHash('sha1')
    .update(`${parsed.type}|${parsed.value.toLowerCase()}|${capVideos}`)
    .digest('hex')
    .slice(0, 16);
  const cacheKey = `yt_channel_v1|${normInputKey}`;

  if (!bypassCache) {
    const hot = getHotYtSerp(cacheKey);
    if (hot?.payload) {
      return { ...hot.payload, fromCache: true, cacheTier: 'ram', elapsedMs: Date.now() - tStart };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, YT_CHANNEL_SQLITE_TTL_MS);
    if (sqlHit?.payload) {
      setHotYtSerp(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true, cacheTier: 'sqlite', elapsedMs: Date.now() - tStart };
    }
  }

  let unitsUsed = 0;
  let channelObj = null;

  const fetchChannelByParam = async (paramName, paramVal) => {
    unitsUsed += 1;
    const { data: d } = await youtubeApiFetchWithRotation(
      'https://www.googleapis.com/youtube/v3/channels',
      { part: 'snippet,statistics,contentDetails', [paramName]: paramVal },
      { unitCost: 1, label: 'YouTube channels.list' }
    );
    return (d.items || [])[0] || null;
  };

  if (parsed.type === 'channelId') {
    channelObj = await fetchChannelByParam('id', parsed.value);
  } else if (parsed.type === 'handle') {
    channelObj = await fetchChannelByParam('forHandle', parsed.value);
  } else if (parsed.type === 'videoId') {
    unitsUsed += 1;
    const { data: vd } = await youtubeApiFetchWithRotation(
      'https://www.googleapis.com/youtube/v3/videos',
      { part: 'snippet', id: parsed.value },
      { unitCost: 1, label: 'YouTube videos.list' }
    );
    const cid = vd?.items?.[0]?.snippet?.channelId || '';
    if (cid) {
      channelObj = await fetchChannelByParam('id', cid);
    }
  } else if (parsed.type === 'handleOrUser') {
    channelObj = await fetchChannelByParam('forHandle', parsed.value);
    if (!channelObj) {
      channelObj = await fetchChannelByParam('forUsername', parsed.value);
    }
  }

  if (!channelObj && (parsed.type === 'query' || parsed.type === 'handleOrUser')) {
    unitsUsed += 100;
    const { data: sd } = await youtubeApiFetchWithRotation(
      'https://www.googleapis.com/youtube/v3/search',
      { part: 'snippet', type: 'channel', maxResults: '1', q: parsed.value },
      { unitCost: 100, label: 'YouTube search.list' }
    );
    const foundId = sd?.items?.[0]?.id?.channelId || '';
    if (foundId) {
      channelObj = await fetchChannelByParam('id', foundId);
    }
  }

  if (!channelObj) {
    throw new Error(
      `Không tìm thấy kênh YouTube khớp với "${channelInput}". Hãy dán chính xác @handle (VD: @TenKenh), link kênh hoặc link 1 video của kênh đó.`
    );
  }

  const uploadsPlaylistId = channelObj.contentDetails?.relatedPlaylists?.uploads || '';
  if (!uploadsPlaylistId) {
    throw new Error('Kênh này chưa có danh sách video công khai.');
  }

  // Fetch up to capVideos (50 = 1 unit, 100 = 2 units!)
  const videoIds = [];
  let nextPageToken = '';
  while (videoIds.length < capVideos) {
    const pageLimit = Math.min(50, capVideos - videoIds.length);
    unitsUsed += 1;
    const { data: pd } = await youtubeApiFetchWithRotation(
      'https://www.googleapis.com/youtube/v3/playlistItems',
      {
        part: 'contentDetails',
        playlistId: uploadsPlaylistId,
        maxResults: String(pageLimit),
        ...(nextPageToken ? { pageToken: nextPageToken } : {}),
      },
      { unitCost: 1, label: 'YouTube playlistItems.list' }
    );
    for (const item of pd.items || []) {
      const vid = item?.contentDetails?.videoId;
      if (vid && !videoIds.includes(vid)) videoIds.push(vid);
    }
    nextPageToken = pd.nextPageToken || '';
    if (!nextPageToken) break;
  }

  // Hydrate full stats, duration, tags in batches of 50 (1 unit per 50 videos!)
  const rawVideos = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const chunk = videoIds.slice(i, i + 50);
    unitsUsed += 1;
    const { data: vd } = await youtubeApiFetchWithRotation(
      'https://www.googleapis.com/youtube/v3/videos',
      { part: 'snippet,statistics,contentDetails', id: chunk.join(',') },
      { unitCost: 1, label: 'YouTube videos.list' }
    );
    rawVideos.push(...(vd.items || []));
  }

  const chStats = channelObj.statistics || {};
  const chSnip = channelObj.snippet || {};
  const chSubs = Number(chStats.subscriberCount || 0);
  const nowMs = Date.now();
  const tagFreq = new Map();

  const preliminary = rawVideos.map((v, idx) => {
    const sn = v.snippet || {};
    const st = v.statistics || {};
    const views = Number(st.viewCount || 0);
    const likes = Number(st.likeCount || 0);
    const comments = Number(st.commentCount || 0);
    const durationSec = parseIsoDurationSec(v.contentDetails?.duration || '');
    const title = String(sn.title || '').trim();
    const tags = Array.isArray(sn.tags) ? sn.tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
    const hasShortMarker = /#shorts?\b/i.test(title) || tags.some((t) => /^#?shorts?$/i.test(t));
    const isShort = Boolean((durationSec > 0 && durationSec <= 60) || (hasShortMarker && durationSec > 0 && durationSec <= 65));
    const pubMs = sn.publishedAt ? Date.parse(sn.publishedAt) : nowMs;
    const ageDays = Math.max(1, Math.round((nowMs - pubMs) / 86_400_000));
    const viewsPerDay = Math.round(views / ageDays);
    const viewsPerSub = chSubs > 0 ? Math.round((views / chSubs) * 100) / 100 : null;
    const likeRatePct = views > 0 ? Math.round((likes / views) * 10000) / 100 : 0;
    const commentRatePct = views > 0 ? Math.round((comments / views) * 10000) / 100 : 0;

    return {
      recentIndex: idx + 1,
      videoId: v.id,
      url: isShort ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`,
      thumbnail: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url || '',
      title,
      publishedAt: sn.publishedAt || '',
      ageDays,
      durationSec,
      isShort,
      views,
      likes,
      comments,
      viewsPerDay,
      viewsPerSub,
      likeRatePct,
      commentRatePct,
      tags: tags.slice(0, 15),
    };
  });

  // Compute separate medians for Long-form vs Shorts so outlier multiplier is apples-to-apples!
  const longViews = preliminary.filter((v) => !v.isShort).map((v) => v.views);
  const shortViews = preliminary.filter((v) => v.isShort).map((v) => v.views);
  const allViews = preliminary.map((v) => v.views);

  const overallMedianViews = Math.max(1, Math.round(medianOf(allViews)));
  const longMedianViews = longViews.length >= 3 ? Math.max(1, Math.round(medianOf(longViews))) : overallMedianViews;
  const shortMedianViews = shortViews.length >= 3 ? Math.max(1, Math.round(medianOf(shortViews))) : overallMedianViews;
  const longAvgViews = longViews.length > 0 ? Math.round(longViews.reduce((a, b) => a + b, 0) / longViews.length) : 0;
  const shortAvgViews = shortViews.length > 0 ? Math.round(shortViews.reduce((a, b) => a + b, 0) / shortViews.length) : 0;

  let outlier2xCount = 0;
  let outlier5xCount = 0;

  const videos = preliminary
    .map((v) => {
      const baseline = v.isShort ? shortMedianViews : longMedianViews;
      const outlierMultiplier = baseline > 0 ? Math.round((v.views / baseline) * 10) / 10 : 0;
      if (outlierMultiplier >= 2 && v.views >= 1000) outlier2xCount++;
      if (outlierMultiplier >= 5 && v.views >= 3000) outlier5xCount++;

      // Weight tag frequency slightly higher on winning videos (>= 1.5x)
      const weight = outlierMultiplier >= 2 ? 2 : 1;
      for (const t of v.tags) {
        const tk = t.toLowerCase();
        const prev = tagFreq.get(tk) || { tag: t, count: 0, score: 0 };
        prev.count += 1;
        prev.score += weight;
        tagFreq.set(tk, prev);
      }

      return {
        ...v,
        baselineMedianViews: baseline,
        outlierMultiplier,
      };
    })
    .sort((a, b) => {
      if (b.outlierMultiplier !== a.outlierMultiplier) return b.outlierMultiplier - a.outlierMultiplier;
      return b.views - a.views;
    });

  const topTags = Array.from(tagFreq.values())
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.count - a.count))
    .slice(0, 28)
    .map(({ tag, count }) => ({ tag, count }));

  // Extract official competitor website domains mentioned in channel description & recent video descriptions
  const SOCIAL_IGNORE_HOSTS = new Set([
    'youtube.com', 'youtu.be', 'facebook.com', 'fb.com', 'fb.me', 'tiktok.com', 'instagram.com',
    'twitter.com', 'x.com', 'zalo.me', 'bit.ly', 'tinyurl.com', 'goo.gl', 'linktr.ee', 't.me',
    'discord.gg', 'discord.com', 'shopee.vn', 'shope.ee', 's.shopee.vn', 'lazada.vn', 'tiki.vn',
    'sendo.vn', 'google.com', 'docs.google.com', 'forms.gle', 'drive.google.com', 'gmail.com',
    'threads.net', 'linkedin.com', 'apple.com', 'play.google.com', 'open.spotify.com',
  ]);
  const domainFreq = new Map();
  const harvestDomainsFromText = (txt = '', weight = 1) => {
    const matches = String(txt || '').match(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi) || [];
    for (const raw of matches) {
      const host = raw
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./i, '')
        .toLowerCase();
      if (!host || host.length < 4 || host.length > 60) continue;
      if (/\.(png|jpg|jpeg|gif|webp|mp4|pdf|zip|exe)$/i.test(host)) continue;
      if (SOCIAL_IGNORE_HOSTS.has(host)) continue;
      const parts = host.split('.');
      const root2 = parts.slice(-2).join('.');
      if (SOCIAL_IGNORE_HOSTS.has(root2)) continue;
      domainFreq.set(host, (domainFreq.get(host) || 0) + weight);
    }
  };
  harvestDomainsFromText(chSnip.description || '', 5);
  for (const rv of rawVideos.slice(0, 15)) {
    harvestDomainsFromText(rv?.snippet?.description || '', 1);
  }
  const suggestedDomains = Array.from(domainFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([d]) => d);

  const payload = {
    channel: {
      id: channelObj.id,
      title: chSnip.title || '',
      customUrl: chSnip.customUrl || '',
      thumbnail: chSnip.thumbnails?.default?.url || chSnip.thumbnails?.medium?.url || '',
      subscribers: chSubs,
      totalViews: Number(chStats.viewCount || 0),
      totalVideos: Number(chStats.videoCount || 0),
      suggestedDomains,
      url: chSnip.customUrl ? `https://www.youtube.com/${chSnip.customUrl}` : `https://www.youtube.com/channel/${channelObj.id}`,
    },
    unitsUsed,
    checkedAt: Date.now(),
    summary: {
      analyzedCount: videos.length,
      longFormCount: longViews.length,
      shortsCount: shortViews.length,
      overallMedianViews,
      longMedianViews,
      longAvgViews,
      shortMedianViews,
      shortAvgViews,
      outlier2xCount,
      outlier5xCount,
      maxOutlierMultiplier: videos[0]?.outlierMultiplier || 0,
    },
    topTags,
    videos,
  };

  setCachedAnalyticsReport(cacheKey, 'yt_channel', payload);
  setHotYtSerp(cacheKey, payload, payload.checkedAt);
  return { ...payload, fromCache: false, cacheTier: 'live', elapsedMs: Date.now() - tStart };
}

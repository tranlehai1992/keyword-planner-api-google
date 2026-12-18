import { readEnv, resolveOAuthClientCredentials } from '../config.mjs';
import {
  listGoogleOAuthAccounts,
  getGoogleOAuthAccountById,
  upsertGoogleOAuthAccount,
  getCachedAnalyticsReport,
  getCachedAnalyticsReportWithMeta,
  findLatestCachedAnalyticsReport,
  setCachedAnalyticsReport,
  listAnalyticsSnapshots,
  getAnalyticsSnapshot,
  getFreshOrArchivedMetricsBatch,
} from '../db.mjs';
import { cleanSerpTrackingUrl } from './serper.mjs';

// Ultra-fast in-memory Hot LRU Cache (< 1ms) + In-Flight Coalescing for GSC Reports & Single-URL Queries
const HOT_GSC_LRU = new Map();
const HOT_GSC_MAX_ENTRIES = 32;
const HOT_GSC_TTL_MS = 30 * 60 * 1000;
const IN_FLIGHT_GSC_OPS = new Map();

function getHotGscCache(key, maxAgeMs = HOT_GSC_TTL_MS) {
  const hit = HOT_GSC_LRU.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > maxAgeMs) {
    HOT_GSC_LRU.delete(key);
    return null;
  }
  HOT_GSC_LRU.delete(key);
  HOT_GSC_LRU.set(key, hit);
  return hit;
}

function setHotGscCache(key, payload, cachedAt = Date.now()) {
  if (!key || !payload) return;
  if (String(key).startsWith('gsc_site_')) {
    QUICK_GSC_ORGANIC_INDEX_CACHE.clear();
  }
  if (HOT_GSC_LRU.has(key)) HOT_GSC_LRU.delete(key);
  HOT_GSC_LRU.set(key, { payload, cachedAt });
  while (HOT_GSC_LRU.size > HOT_GSC_MAX_ENTRIES) {
    const oldestKey = HOT_GSC_LRU.keys().next().value;
    if (!oldestKey) break;
    HOT_GSC_LRU.delete(oldestKey);
  }
}

function coalesceInFlightGscOp(opKey, asyncFn) {
  const existing = IN_FLIGHT_GSC_OPS.get(opKey);
  if (existing) return existing;
  const p = Promise.resolve()
    .then(asyncFn)
    .finally(() => {
      if (IN_FLIGHT_GSC_OPS.get(opKey) === p) {
        IN_FLIGHT_GSC_OPS.delete(opKey);
      }
    });
  IN_FLIGHT_GSC_OPS.set(opKey, p);
  return p;
}

/**
 * Strips tracking parameters AND HTML section-anchor fragments (#...) from GSC URLs
 * so Google Search "Jump to section" links aggregate cleanly into their canonical article URL.
 */
export function cleanGscCanonicalUrl(rawUrl = '') {
  const cleaned = cleanSerpTrackingUrl(String(rawUrl || '').trim());
  if (!cleaned) return '';
  const hashIdx = cleaned.indexOf('#');
  return hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned;
}

export const GSC_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

export function extractEmailFromIdToken(idToken = '') {
  try {
    const parts = String(idToken || '').split('.');
    if (parts.length < 2) return '';
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return String(payload?.email || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

export async function fetchGoogleAccountEmail(accessToken, idToken = '') {
  const fromJwt = extractEmailFromIdToken(idToken);
  if (fromJwt) return fromJwt;
  try {
    const resp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data?.email) return String(data.email).trim().toLowerCase();
    }
  } catch {
    // ignore userinfo fallback error
  }
  return 'google-user@gmail.com';
}

export async function getValidOAuthServiceToken(service, accountId = '') {
  const creds = resolveOAuthClientCredentials(service);
  if (!creds.ready) {
    throw new Error(
      creds.isSeparated
        ? 'Bạn đã nhập Client ID riêng cho GSC & GA4 nhưng thiếu Client Secret (hoặc ngược lại). Hãy kiểm tra Mục 1B trong ⚙ Cài đặt API.'
        : 'Thiếu Client ID hoặc Client Secret trong ⚙ Cài đặt API.'
    );
  }

  let acc = accountId ? getGoogleOAuthAccountById(accountId, { includeTokens: true }) : null;
  if (!acc || acc.service !== service) {
    const all = listGoogleOAuthAccounts(service, { includeTokens: true });
    acc = all.find((a) => a.isPrimary) || all[0] || null;
  }

  if (!acc || !acc.refreshToken) {
    const svcName = service === 'ga4' ? 'Google Analytics 4 (GA4)' : 'Google Search Console (GSC)';
    throw new Error(`Chưa kết nối tài khoản Gmail cho ${svcName}. Vui lòng bấm nút "Kết nối Gmail" ở thanh trên.`);
  }

  const now = Date.now();
  if (acc.accessToken && acc.expiryDate && acc.expiryDate - now > 60_000) {
    return { accessToken: acc.accessToken, account: acc };
  }

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: acc.refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const errDesc = data.error_description || data.error || `HTTP ${resp.status}`;
    upsertGoogleOAuthAccount({
      ...acc,
      lastError: `Token hết hạn hoặc bị thu hồi (${errDesc})`,
    });
    throw new Error(
      `Không thể làm mới phiên OAuth cho ${acc.email} (${errDesc}). Hãy bấm "Kết nối Gmail" để cấp quyền lại.`
    );
  }

  const expiryDate = now + Number(data.expires_in || 3500) * 1000;
  upsertGoogleOAuthAccount({
    ...acc,
    accessToken: data.access_token,
    expiryDate,
    lastError: '',
  });

  return {
    accessToken: data.access_token,
    account: { ...acc, accessToken: data.access_token, expiryDate },
  };
}

function formatFriendlyGoogleApiError(rawErrorObj, status, apiDisplayName, consoleApiSlug) {
  const msg = rawErrorObj?.error?.message || rawErrorObj?.message || `HTTP ${status}`;
  const statusStr = rawErrorObj?.error?.status || '';
  const reasons = (rawErrorObj?.error?.details || [])
    .flatMap((d) => [d?.reason, ...(d?.violations || []).map((v) => v?.type)])
    .filter(Boolean);

  const isDisabled =
    status === 403 &&
    (reasons.includes('SERVICE_DISABLED') ||
      /has not been used in project|it is disabled|accessNotConfigured/i.test(msg));

  if (isDisabled) {
    const projMatch = msg.match(/project\s+(\d+)/i);
    const projParam = projMatch ? `?project=${projMatch[1]}` : '';
    const enableUrl = `https://console.developers.google.com/apis/api/${consoleApiSlug}/overview${projParam}`;
    return new Error(
      `Chưa bật "${apiDisplayName}" trên Google Cloud Project. Hãy mở link sau và bấm nút ENABLE (chờ ~30 giây rồi thử lại): ${enableUrl}`
    );
  }

  const isInsufficientScope =
    status === 403 &&
    (reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
      /insufficient authentication scopes/i.test(msg));

  if (isInsufficientScope) {
    return new Error(
      `Bạn chưa tích chọn ô vuông ☑ "Xem dữ liệu Search Console..." ở màn hình đăng nhập Google! Hãy bấm nút "🔑 + Kết nối Gmail GSC" lại và nhớ tích dấu ☑ vào ô cấp quyền trước khi bấm Tiếp tục.`
    );
  }

  if (status === 403) {
    return new Error(`Tài khoản Gmail hiện tại không có quyền truy cập tài sản này trên ${apiDisplayName} (${msg}).`);
  }

  return new Error(`${apiDisplayName} phản hồi lỗi (${statusStr || status}): ${msg}`);
}

function parseCleanDomainFromGscSite(siteUrl = '') {
  const s = String(siteUrl || '').trim();
  if (s.toLowerCase().startsWith('sc-domain:')) {
    return s.slice(10).replace(/^www\./i, '').replace(/\/.*$/, '').toLowerCase();
  }
  return s
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
}

export function getGscStatus() {
  const creds = resolveOAuthClientCredentials('gsc');
  const accounts = listGoogleOAuthAccounts('gsc', { includeTokens: false });
  const totalSites = accounts.reduce((sum, a) => sum + (a.resources?.length || 0), 0);
  const primary = accounts.find((a) => a.isPrimary) || accounts[0] || null;
  return {
    hasClientCredentials: creds.ready,
    isSeparatedOAuth: creds.isSeparated,
    oauthProjectNumber: creds.projectNumber,
    configured: accounts.length > 0,
    accountCount: accounts.length,
    totalSites,
    primaryEmail: primary?.email || '',
    accounts,
  };
}

export async function syncGscAccountSites(accountId = '') {
  const { accessToken, account } = await getValidOAuthServiceToken('gsc', accountId);
  const resp = await fetch('https://www.googleapis.com/webmasters/v3/sites', {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const friendlyErr = formatFriendlyGoogleApiError(
      data,
      resp.status,
      'Google Search Console API',
      'searchconsole.googleapis.com'
    );
    upsertGoogleOAuthAccount({
      ...account,
      lastError: friendlyErr.message,
      lastSyncedAt: Date.now(),
    });
    throw friendlyErr;
  }

  const entries = (data.siteEntry || [])
    .filter((s) => s?.siteUrl && s.permissionLevel !== 'siteUnverifiedUser')
    .map((s) => {
      const siteUrl = String(s.siteUrl).trim();
      const isDomainProperty = siteUrl.toLowerCase().startsWith('sc-domain:');
      const cleanDomain = parseCleanDomainFromGscSite(siteUrl);
      return {
        siteUrl,
        cleanDomain,
        isDomainProperty,
        permissionLevel: s.permissionLevel || 'siteFullUser',
        displayName: isDomainProperty ? `${cleanDomain} (Toàn bộ Domain)` : siteUrl,
      };
    })
    .sort((a, b) => {
      if (a.isDomainProperty !== b.isDomainProperty) return a.isDomainProperty ? -1 : 1;
      return a.cleanDomain.localeCompare(b.cleanDomain, 'vi');
    });

  const updated = upsertGoogleOAuthAccount({
    ...account,
    resources: entries,
    lastSyncedAt: Date.now(),
    lastError: '',
  });

  return {
    account: updated,
    sites: entries,
  };
}

function fmtIsoDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveGscDateRanges({ days = 28, startDate = '', endDate = '' } = {}) {
  let startObj;
  let endObj;

  if (startDate && endDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    startObj = new Date(`${startDate}T00:00:00`);
    endObj = new Date(`${endDate}T00:00:00`);
  } else {
    const span = Math.min(480, Math.max(1, Number(days) || 28));
    // GSC standard data settles with a 2-day lag; anchoring default end date at today-2 avoids a partial-day cliff on charts
    const now = new Date();
    endObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
    startObj = new Date(endObj.getFullYear(), endObj.getMonth(), endObj.getDate() - (span - 1));
  }

  if (startObj > endObj) {
    const tmp = startObj;
    startObj = endObj;
    endObj = tmp;
  }

  const durationDays = Math.max(1, Math.round((endObj - startObj) / 86_400_000) + 1);
  const prevEndObj = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate() - 1);
  const prevStartObj = new Date(prevEndObj.getFullYear(), prevEndObj.getMonth(), prevEndObj.getDate() - (durationDays - 1));

  return {
    startDate: fmtIsoDate(startObj),
    endDate: fmtIsoDate(endObj),
    prevStartDate: fmtIsoDate(prevStartObj),
    prevEndDate: fmtIsoDate(prevEndObj),
    durationDays,
  };
}

async function queryGscSearchAnalytics(accessToken, siteUrl, requestBody) {
  const encodedSite = encodeURIComponent(siteUrl);
  const resp = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    }
  );

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw formatFriendlyGoogleApiError(
      data,
      resp.status,
      'Google Search Console API',
      'searchconsole.googleapis.com'
    );
  }
  return data.rows || [];
}

function buildDimensionFilterGroups({ country = '', device = '', queryContains = '', pageContains = '' } = {}) {
  const filters = [];
  if (country && country !== 'ALL') {
    filters.push({ dimension: 'country', operator: 'equals', expression: String(country).toLowerCase() });
  }
  if (device && device !== 'ALL') {
    filters.push({ dimension: 'device', operator: 'equals', expression: String(device).toUpperCase() });
  }
  if (queryContains) {
    filters.push({ dimension: 'query', operator: 'contains', expression: String(queryContains).trim() });
  }
  if (pageContains) {
    filters.push({ dimension: 'page', operator: 'contains', expression: String(pageContains).trim() });
  }
  return filters.length > 0 ? [{ groupType: 'and', filters }] : undefined;
}

function round1(n) {
  return Math.round(Number(n || 0) * 10) / 10;
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

export async function analyzeGscSitePerformance({
  accountId = '',
  siteUrl = '',
  days = 28,
  startDate = '',
  endDate = '',
  comparePrevious = true,
  searchType = 'web',
  country = '',
  device = '',
  rowLimit = 2500,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanSiteUrl = String(siteUrl || '').trim();
  if (!cleanSiteUrl) {
    throw new Error('Vui lòng chọn Website / Domain Property từ danh sách Google Search Console.');
  }

  const { accessToken, account } = await getValidOAuthServiceToken('gsc', accountId);
  const isExplicitCustomDates = Boolean(
    startDate && endDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)
  );
  const ranges = resolveGscDateRanges({ days, startDate, endDate });
  const cleanSearchType = ['web', 'image', 'video', 'news'].includes(searchType) ? searchType : 'web';
  const capLimit = Math.min(10000, Math.max(200, Number(rowLimit) || 2500));

  const tailSig = [
    comparePrevious ? 'cmp1' : 'cmp0',
    cleanSearchType,
    country || 'all',
    device || 'all',
    capLimit,
  ].join('|');

  const cacheKey = [
    'gsc_v2',
    account.id,
    cleanSiteUrl,
    ranges.startDate,
    ranges.endDate,
    tailSig,
  ].join('|');

  if (!bypassCache) {
    // Tier 1: < 1ms In-Memory Hot LRU
    const hot = getHotGscCache(cacheKey);
    if (hot?.payload) {
      return enrichGscPayloadWithLocalAdsMetrics({
        ...hot.payload,
        fromCache: true,
        cacheTier: 'ram',
        elapsedMs: Date.now() - tStart,
      });
    }

    // Tier 2: < 6ms SQLite Brotli Report Cache (Exact key)
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, 4 * 60 * 60 * 1000);
    if (sqlHit?.payload) {
      setHotGscCache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return enrichGscPayloadWithLocalAdsMetrics({
        ...sqlHit.payload,
        fromCache: true,
        cacheTier: 'sqlite',
        elapsedMs: Date.now() - tStart,
      });
    }

    // Tier 3: Cross-Tab Reuse (e.g. Full-Funnel GSC × GA4 just fetched 28-day GSC with endDate=yesterday vs GSC tab endDate=today-2!)
    if (!isExplicitCustomDates) {
      const sitePrefix = `gsc_v2|${account.id}|${cleanSiteUrl}|`;
      for (const [k, v] of HOT_GSC_LRU.entries()) {
        if (
          k.startsWith(sitePrefix) &&
          k.endsWith(`|${tailSig}`) &&
          Date.now() - v.cachedAt <= HOT_GSC_TTL_MS &&
          v.payload?.ranges?.durationDays === ranges.durationDays
        ) {
          return enrichGscPayloadWithLocalAdsMetrics({
            ...v.payload,
            fromCache: true,
            cacheTier: 'ram_shared',
            elapsedMs: Date.now() - tStart,
          });
        }
      }
      const sharedSql = findLatestCachedAnalyticsReport({
        service: 'gsc',
        keyContains: `|${account.id}|${cleanSiteUrl}|`,
        maxAgeMs: 4 * 60 * 60 * 1000,
      });
      if (
        sharedSql?.payload &&
        String(sharedSql.cacheKey || '').startsWith('gsc_v2|') &&
        String(sharedSql.cacheKey || '').endsWith(`|${tailSig}`) &&
        sharedSql.payload?.ranges?.durationDays === ranges.durationDays
      ) {
        setHotGscCache(cacheKey, sharedSql.payload, sharedSql.cachedAt);
        return enrichGscPayloadWithLocalAdsMetrics({
          ...sharedSql.payload,
          fromCache: true,
          cacheTier: 'sqlite_shared',
          elapsedMs: Date.now() - tStart,
        });
      }
    }
  }

  return coalesceInFlightGscOp(`gsc_site:${cacheKey}`, async () => {
    const dimensionFilterGroups = buildDimensionFilterGroups({ country, device });
    const baseReq = {
      startDate: ranges.startDate,
      endDate: ranges.endDate,
      type: cleanSearchType,
      dataState: 'all',
      ...(dimensionFilterGroups ? { dimensionFilterGroups } : {}),
    };

    const prevReq = {
      startDate: ranges.prevStartDate,
      endDate: ranges.prevEndDate,
      type: cleanSearchType,
      dataState: 'all',
      ...(dimensionFilterGroups ? { dimensionFilterGroups } : {}),
    };

    // Keep query × page under Google Search Console's 2,500-row fast path (~1.7s vs 7.1s–13.5s at 5,000–10,000 rows!);
    // clicking any URL's "Xem từ khóa" calls analyzeGscSinglePageQueries to pull 100% of that URL's queries on demand!
    const queryPageLimit = capLimit >= 10000 ? 3500 : Math.min(2500, capLimit);

    const tasks = [
      // 0. Daily totals & timeline
      queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...baseReq, dimensions: ['date'], rowLimit: 1000 }),
      // 1. Device breakdown
      queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...baseReq, dimensions: ['device'], rowLimit: 10 }),
      // 2. Queries current period
      queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...baseReq, dimensions: ['query'], rowLimit: capLimit }),
      // 3. Query x Page mapping (for Top Landing Page + Cannibalization audit)
      queryGscSearchAnalytics(accessToken, cleanSiteUrl, {
        ...baseReq,
        dimensions: ['query', 'page'],
        rowLimit: queryPageLimit,
      }),
      // 4. Pages current period
      queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...baseReq, dimensions: ['page'], rowLimit: 2000 }),
    ];

    if (comparePrevious) {
      tasks.push(
        // 5. Previous daily totals
        queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...prevReq, dimensions: ['date'], rowLimit: 1000 }),
        // 6. Previous queries
        queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...prevReq, dimensions: ['query'], rowLimit: capLimit }),
        // 7. Previous pages
        queryGscSearchAnalytics(accessToken, cleanSiteUrl, { ...prevReq, dimensions: ['page'], rowLimit: 2000 })
      );
    }

    const [
      dailyRows,
      deviceRows,
      queryRows,
      queryPageRows,
      pageRows,
      prevDailyRows = [],
      prevQueryRows = [],
      prevPageRows = [],
    ] = await Promise.all(tasks);

  // 1. Site-wide Exact Totals & Chronological Daily Timeline
  const sumSiteTotals = (rows) => {
    let clicks = 0;
    let impressions = 0;
    let weightedPos = 0;
    for (const r of rows) {
      const c = Number(r.clicks || 0);
      const imp = Number(r.impressions || 0);
      const pos = Number(r.position || 0);
      clicks += c;
      impressions += imp;
      weightedPos += pos * imp;
    }
    const ctr = impressions > 0 ? round2((clicks / impressions) * 100) : 0;
    const avgPosition = impressions > 0 ? round1(weightedPos / impressions) : 0;
    return { clicks, impressions, ctr, avgPosition };
  };

  const currentTotals = sumSiteTotals(dailyRows);
  const prevTotals = comparePrevious ? sumSiteTotals(prevDailyRows) : null;

  const dailyTimeline = [...dailyRows]
    .map((r) => ({
      date: r.keys?.[0] || '',
      clicks: Number(r.clicks || 0),
      impressions: Number(r.impressions || 0),
      ctr: round2(Number(r.ctr || 0) * 100),
      position: round1(r.position || 0),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // 2. Device Breakdown
  const devices = {
    mobile: { clicks: 0, impressions: 0, ctr: 0, position: 0, clicksPct: 0 },
    desktop: { clicks: 0, impressions: 0, ctr: 0, position: 0, clicksPct: 0 },
    tablet: { clicks: 0, impressions: 0, ctr: 0, position: 0, clicksPct: 0 },
  };
  for (const r of deviceRows) {
    const devKey = String(r.keys?.[0] || '').toLowerCase();
    if (devices[devKey]) {
      const c = Number(r.clicks || 0);
      const imp = Number(r.impressions || 0);
      devices[devKey] = {
        clicks: c,
        impressions: imp,
        ctr: round2(Number(r.ctr || 0) * 100),
        position: round1(r.position || 0),
        clicksPct: currentTotals.clicks > 0 ? round1((c / currentTotals.clicks) * 100) : 0,
      };
    }
  }

  // 3. Query x Page Grouping -> Primary URL per Query, Competing URLs (Cannibalization), and Top Queries per Page
  const pagesByQuery = new Map();
  const queriesByPage = new Map();

  for (const r of queryPageRows) {
    const kw = String(r.keys?.[0] || '').trim().toLowerCase();
    const rawPage = String(r.keys?.[1] || '').trim();
    if (!kw || !rawPage) continue;
    const cleanPage = cleanGscCanonicalUrl(rawPage);
    const clicks = Number(r.clicks || 0);
    const impressions = Number(r.impressions || 0);
    const position = Number(r.position || 0);

    // Aggregate per query -> page (in case ?srsltid variants collapsed to the same cleanPage!)
    if (!pagesByQuery.has(kw)) pagesByQuery.set(kw, new Map());
    const qPageMap = pagesByQuery.get(kw);
    const prevEntry = qPageMap.get(cleanPage);
    if (prevEntry) {
      const nextImp = prevEntry.impressions + impressions;
      prevEntry.position =
        nextImp > 0 ? (prevEntry.position * prevEntry.impressions + position * impressions) / nextImp : position;
      prevEntry.clicks += clicks;
      prevEntry.impressions = nextImp;
    } else {
      qPageMap.set(cleanPage, {
        url: cleanPage,
        clicks,
        impressions,
        position,
      });
    }

    // Aggregate per page -> top queries
    if (!queriesByPage.has(cleanPage)) queriesByPage.set(cleanPage, []);
    queriesByPage.get(cleanPage).push({
      keyword: kw,
      clicks,
      impressions,
      position: round1(position),
    });
  }

  // 4. Previous Period Maps
  const prevQueryMap = new Map();
  for (const r of prevQueryRows) {
    const kw = String(r.keys?.[0] || '').trim().toLowerCase();
    if (!kw) continue;
    prevQueryMap.set(kw, {
      clicks: Number(r.clicks || 0),
      impressions: Number(r.impressions || 0),
      ctr: round2(Number(r.ctr || 0) * 100),
      position: round1(r.position || 0),
    });
  }

  const prevPageMap = new Map();
  for (const r of prevPageRows) {
    const cleanUrl = cleanGscCanonicalUrl(String(r.keys?.[0] || '').trim());
    if (!cleanUrl) continue;
    const existing = prevPageMap.get(cleanUrl);
    const c = Number(r.clicks || 0);
    const imp = Number(r.impressions || 0);
    const pos = Number(r.position || 0);
    if (existing) {
      const totImp = existing.impressions + imp;
      existing.position = totImp > 0 ? round1((existing.position * existing.impressions + pos * imp) / totImp) : pos;
      existing.clicks += c;
      existing.impressions = totImp;
      existing.ctr = totImp > 0 ? round2((existing.clicks / totImp) * 100) : 0;
    } else {
      prevPageMap.set(cleanUrl, {
        clicks: c,
        impressions: imp,
        ctr: imp > 0 ? round2((c / imp) * 100) : 0,
        position: round1(pos),
      });
    }
  }

  // 5. Build Queries List & Cannibalization Audit List
  const cannibalization = [];
  const queries = queryRows.map((r) => {
    const keyword = String(r.keys?.[0] || '').trim().toLowerCase();
    const clicks = Number(r.clicks || 0);
    const impressions = Number(r.impressions || 0);
    const ctr = round2(Number(r.ctr || 0) * 100);
    const position = round1(r.position || 0);

    const prev = prevQueryMap.get(keyword);
    const prevClicks = prev ? prev.clicks : null;
    const prevImpressions = prev ? prev.impressions : null;
    const prevPosition = prev ? prev.position : null;
    const clicksDelta = prev ? clicks - prev.clicks : null;
    const clicksDeltaPct =
      prev && prev.clicks > 0
        ? Math.round(((clicks - prev.clicks) / prev.clicks) * 100)
        : prev && clicks > 0
          ? 100
          : 0;
    const impressionsDelta = prev ? impressions - prev.impressions : null;
    // Positive positionDelta = rank improved (e.g. #14.2 -> #6.1 = +8.1)
    const positionDelta = prev && prev.position > 0 ? round1(prev.position - position) : null;

    const qPages = Array.from((pagesByQuery.get(keyword) || new Map()).values())
      .map((p) => ({
        url: p.url,
        clicks: p.clicks,
        impressions: p.impressions,
        ctr: p.impressions > 0 ? round2((p.clicks / p.impressions) * 100) : 0,
        position: round1(p.position),
        sharePct: impressions > 0 ? Math.min(100, Math.round((p.impressions / impressions) * 100)) : 0,
      }))
      .sort((a, b) => {
        if (b.clicks !== a.clicks) return b.clicks - a.clicks;
        return b.impressions - a.impressions;
      });

    const primaryPage = qPages[0]?.url || '';
    // Meaningful cannibalization: >= 15 total impressions and at least 2 distinct URLs where secondary URL gets >= 12% impressions (and >= 4 impressions)
    const meaningfulPages = qPages.filter((p, idx) => idx === 0 || (p.impressions >= 4 && p.sharePct >= 12));
    const isCannibalized = impressions >= 15 && meaningfulPages.length >= 2;

    if (isCannibalized) {
      cannibalization.push({
        keyword,
        totalClicks: clicks,
        totalImpressions: impressions,
        avgPosition: position,
        urlCount: meaningfulPages.length,
        primaryPage: meaningfulPages[0],
        secondaryPages: meaningfulPages.slice(1),
      });
    }

    return {
      keyword,
      clicks,
      impressions,
      ctr,
      position,
      prevClicks,
      prevImpressions,
      prevPosition,
      clicksDelta,
      clicksDeltaPct,
      impressionsDelta,
      positionDelta,
      topPage: primaryPage,
      competingUrlCount: isCannibalized ? meaningfulPages.length : (qPages.length > 0 ? 1 : 0),
      competingPages: isCannibalized ? meaningfulPages.slice(0, 4) : [],
    };
  });

  cannibalization.sort((a, b) => {
    if (b.totalClicks !== a.totalClicks) return b.totalClicks - a.totalClicks;
    return b.totalImpressions - a.totalImpressions;
  });

  // 6. Build Consolidated Landing Pages List (collapsing ?srsltid and #anchor duplicates cleanly)
  const mergedPagesMap = new Map();
  for (const r of pageRows) {
    const cleanUrl = cleanGscCanonicalUrl(String(r.keys?.[0] || '').trim());
    if (!cleanUrl) continue;
    const c = Number(r.clicks || 0);
    const imp = Number(r.impressions || 0);
    const pos = Number(r.position || 0);
    const ex = mergedPagesMap.get(cleanUrl);
    if (ex) {
      const totImp = ex.impressions + imp;
      ex.position = totImp > 0 ? (ex.position * ex.impressions + pos * imp) / totImp : pos;
      ex.clicks += c;
      ex.impressions = totImp;
    } else {
      mergedPagesMap.set(cleanUrl, { url: cleanUrl, clicks: c, impressions: imp, position: pos });
    }
  }

  const pages = Array.from(mergedPagesMap.values())
    .map((p) => {
      const ctr = p.impressions > 0 ? round2((p.clicks / p.impressions) * 100) : 0;
      const position = round1(p.position);
      const prev = prevPageMap.get(p.url);
      const clicksDelta = prev ? p.clicks - prev.clicks : null;
      const clicksDeltaPct =
        prev && prev.clicks > 0
          ? Math.round(((p.clicks - prev.clicks) / prev.clicks) * 100)
          : prev && p.clicks > 0
            ? 100
            : 0;
      const positionDelta = prev && prev.position > 0 ? round1(prev.position - position) : null;

      const kwList = (queriesByPage.get(p.url) || []).sort((a, b) => {
        if (b.clicks !== a.clicks) return b.clicks - a.clicks;
        return b.impressions - a.impressions;
      });

      return {
        url: p.url,
        clicks: p.clicks,
        impressions: p.impressions,
        ctr,
        position,
        prevClicks: prev ? prev.clicks : null,
        clicksDelta,
        clicksDeltaPct,
        positionDelta,
        keywordCount: kwList.length,
        topKeywords: kwList.slice(0, 6),
      };
    })
    .sort((a, b) => {
      if (b.clicks !== a.clicks) return b.clicks - a.clicks;
      return b.impressions - a.impressions;
    });

  const basePayload = {
    accountId: account.id,
    accountEmail: account.email,
    siteUrl: cleanSiteUrl,
    cleanDomain: parseCleanDomainFromGscSite(cleanSiteUrl),
    ranges,
    comparePrevious,
    searchType: cleanSearchType,
    totals: {
      current: currentTotals,
      previous: prevTotals,
      clicksDelta: prevTotals ? currentTotals.clicks - prevTotals.clicks : null,
      clicksDeltaPct:
        prevTotals && prevTotals.clicks > 0
          ? Math.round(((currentTotals.clicks - prevTotals.clicks) / prevTotals.clicks) * 100)
          : 0,
      impressionsDelta: prevTotals ? currentTotals.impressions - prevTotals.impressions : null,
      impressionsDeltaPct:
        prevTotals && prevTotals.impressions > 0
          ? Math.round(((currentTotals.impressions - prevTotals.impressions) / prevTotals.impressions) * 100)
          : 0,
      ctrDelta: prevTotals ? round2(currentTotals.ctr - prevTotals.ctr) : null,
      positionDelta:
        prevTotals && prevTotals.avgPosition > 0 && currentTotals.avgPosition > 0
          ? round1(prevTotals.avgPosition - currentTotals.avgPosition)
          : null,
    },
    devices,
    dailyTimeline,
    queries,
    pages,
    cannibalization,
    checkedAt: Date.now(),
  };

    setCachedAnalyticsReport(cacheKey, 'gsc', basePayload);
    setHotGscCache(cacheKey, basePayload, basePayload.checkedAt);
    return enrichGscPayloadWithLocalAdsMetrics({
      ...basePayload,
      fromCache: false,
      cacheTier: 'live',
      elapsedMs: Date.now() - tStart,
    });
  });
}

/**
 * Dedicated fast (< 1.2s live / < 1ms RAM cached) Per-URL Keyword Drilldown:
 * Pulls 100% of ALL GSC queries ranking for a single canonical URL (often 100–500+ long-tail keywords
 * instead of only the top few inside the site-wide 2,500 sample) and enriches with 365d Google Ads Volume.
 */
export async function analyzeGscSinglePageQueries({
  accountId = '',
  siteUrl = '',
  pageUrl = '',
  days = 28,
  startDate = '',
  endDate = '',
  comparePrevious = true,
  searchType = 'web',
  country = '',
  device = '',
  rowLimit = 1000,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanSiteUrl = String(siteUrl || '').trim();
  const cleanPageUrl = cleanGscCanonicalUrl(pageUrl);
  if (!cleanSiteUrl || !cleanPageUrl) {
    throw new Error('Thiếu thông tin Website hoặc URL cần tra cứu từ khóa GSC.');
  }

  const { accessToken, account } = await getValidOAuthServiceToken('gsc', accountId);
  const ranges = resolveGscDateRanges({ days, startDate, endDate });
  const cleanSearchType = ['web', 'image', 'video', 'news'].includes(searchType) ? searchType : 'web';
  const capLimit = Math.min(2500, Math.max(100, Number(rowLimit) || 1000));

  let fullTargetUrl = cleanPageUrl;
  if (!/^https?:\/\//i.test(fullTargetUrl)) {
    const cleanDom = parseCleanDomainFromGscSite(cleanSiteUrl);
    const baseOrigin = /^https?:\/\//i.test(cleanSiteUrl)
      ? cleanSiteUrl.replace(/\/$/, '')
      : `https://www.${cleanDom}`;
    fullTargetUrl = `${baseOrigin}${fullTargetUrl.startsWith('/') ? '' : '/'}${fullTargetUrl}`;
  }

  let isRootHomepage = false;
  try {
    const u = new URL(fullTargetUrl);
    isRootHomepage = !u.pathname || u.pathname === '/';
  } catch {
    isRootHomepage = fullTargetUrl.endsWith('.vn/') || fullTargetUrl.endsWith('.com/');
  }

  const cacheKey = [
    'gsc_page_v1',
    account.id,
    cleanSiteUrl,
    fullTargetUrl,
    ranges.startDate,
    ranges.endDate,
    comparePrevious ? 'cmp1' : 'cmp0',
    device || 'all',
    capLimit,
  ].join('|');

  if (!bypassCache) {
    const hot = getHotGscCache(cacheKey);
    if (hot?.payload) {
      const enriched = enrichGscPayloadWithLocalAdsMetrics(hot.payload);
      return {
        ...enriched,
        fromCache: true,
        cacheTier: 'ram',
        elapsedMs: Date.now() - tStart,
      };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, 4 * 60 * 60 * 1000);
    if (sqlHit?.payload) {
      setHotGscCache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      const enriched = enrichGscPayloadWithLocalAdsMetrics(sqlHit.payload);
      return {
        ...enriched,
        fromCache: true,
        cacheTier: 'sqlite',
        elapsedMs: Date.now() - tStart,
      };
    }
  }

  return coalesceInFlightGscOp(`gsc_page:${cacheKey}`, async () => {
    const pageFilter = {
      dimension: 'page',
      operator: isRootHomepage ? 'equals' : 'contains',
      expression: fullTargetUrl,
    };
    const extraFilters = [];
    if (country && country !== 'ALL') {
      extraFilters.push({ dimension: 'country', operator: 'equals', expression: String(country).toLowerCase() });
    }
    if (device && device !== 'ALL') {
      extraFilters.push({ dimension: 'device', operator: 'equals', expression: String(device).toUpperCase() });
    }
    const dimensionFilterGroups = [{ groupType: 'and', filters: [pageFilter, ...extraFilters] }];

    const curTask = queryGscSearchAnalytics(accessToken, cleanSiteUrl, {
      startDate: ranges.startDate,
      endDate: ranges.endDate,
      type: cleanSearchType,
      dataState: 'all',
      dimensions: ['query'],
      rowLimit: capLimit,
      dimensionFilterGroups,
    });

    const prevTask = comparePrevious
      ? queryGscSearchAnalytics(accessToken, cleanSiteUrl, {
          startDate: ranges.prevStartDate,
          endDate: ranges.prevEndDate,
          type: cleanSearchType,
          dataState: 'all',
          dimensions: ['query'],
          rowLimit: capLimit,
          dimensionFilterGroups,
        })
      : Promise.resolve([]);

    const [curRows, prevRows] = await Promise.all([curTask, prevTask]);

    const prevMap = new Map();
    for (const r of prevRows || []) {
      const kw = String(r.keys?.[0] || '').trim().toLowerCase();
      if (!kw) continue;
      prevMap.set(kw, {
        clicks: Number(r.clicks || 0),
        impressions: Number(r.impressions || 0),
        position: round1(r.position || 0),
      });
    }

    const queries = (curRows || []).map((r) => {
      const keyword = String(r.keys?.[0] || '').trim().toLowerCase();
      const clicks = Number(r.clicks || 0);
      const impressions = Number(r.impressions || 0);
      const ctr = round2(Number(r.ctr || 0) * 100);
      const position = round1(r.position || 0);
      const prev = prevMap.get(keyword);
      const clicksDelta = prev ? clicks - prev.clicks : null;
      const clicksDeltaPct =
        prev && prev.clicks > 0
          ? Math.round(((clicks - prev.clicks) / prev.clicks) * 100)
          : prev && clicks > 0
            ? 100
            : 0;
      const positionDelta = prev && prev.position > 0 ? round1(prev.position - position) : null;

      return {
        keyword,
        clicks,
        impressions,
        ctr,
        position,
        prevClicks: prev ? prev.clicks : null,
        prevImpressions: prev ? prev.impressions : null,
        prevPosition: prev ? prev.position : null,
        clicksDelta,
        clicksDeltaPct,
        impressionsDelta: prev ? impressions - prev.impressions : null,
        positionDelta,
        topPage: fullTargetUrl,
        competingUrlCount: 1,
        competingPages: [],
      };
    });

    const basePayload = {
      siteUrl: cleanSiteUrl,
      pageUrl: fullTargetUrl,
      ranges,
      comparePrevious,
      queries,
      checkedAt: Date.now(),
    };

    setCachedAnalyticsReport(cacheKey, 'gsc_page', basePayload);
    setHotGscCache(cacheKey, basePayload, basePayload.checkedAt);
    const enriched = enrichGscPayloadWithLocalAdsMetrics(basePayload);
    return {
      ...enriched,
      fromCache: false,
      cacheTier: 'live',
      elapsedMs: Date.now() - tStart,
    };
  });
}

/**
 * Official Google Keyword Planner "Organic impression share" formula:
 * Website's GSC Organic Impressions ÷ Estimated Market Searches in the same period (%), capped at 100%.
 */
export function computeOrganicImpressionShare(impressions, avgMonthlySearches, periodDays = 28) {
  if (impressions === null || impressions === undefined) return null;
  const imp = Number(impressions);
  if (!Number.isFinite(imp) || imp < 0) return null;
  if (avgMonthlySearches === null || avgMonthlySearches === undefined) return null;
  const vol = Number(avgMonthlySearches);
  if (!Number.isFinite(vol) || vol <= 0) return null;
  if (imp === 0) return 0;
  const days = Math.max(1, Number(periodDays) || 28);
  const estMarketSearches = vol * (days / 30.4375);
  if (estMarketSearches <= 0) return null;
  const rawPct = (imp / estMarketSearches) * 100;
  if (rawPct >= 100) return 100;
  if (rawPct > 0 && rawPct < 0.1) return 0.1;
  return Math.round(rawPct * 10) / 10;
}

const QUICK_GSC_ORGANIC_INDEX_CACHE = new Map();
const QUICK_GSC_INDEX_TTL_MS = 15 * 1000;

function getQuickGscOrganicIndex(preferredDomain = '') {
  const cleanHint = String(preferredDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '');
  const cacheKey = cleanHint || '__primary__';
  const mem = QUICK_GSC_ORGANIC_INDEX_CACHE.get(cacheKey);
  if (mem && Date.now() - mem.builtAt < QUICK_GSC_INDEX_TTL_MS) {
    return mem;
  }

  let gscPayload = null;
  let source = '';
  const maxAgeMs = 30 * 24 * 60 * 60 * 1000;

  if (cleanHint) {
    const cHit = findLatestCachedAnalyticsReport({
      service: 'gsc',
      keyContains: cleanHint,
      maxAgeMs,
    });
    if (cHit?.payload?.queries?.length) {
      gscPayload = cHit.payload;
      source = 'cache';
    }
  }
  if (!gscPayload) {
    const cHit = findLatestCachedAnalyticsReport({
      service: 'gsc',
      keyContains: cleanHint || '',
      maxAgeMs,
    });
    if (cHit?.payload?.queries?.length) {
      if (!cleanHint || String(cHit.payload.cleanDomain || cHit.payload.siteUrl || '').toLowerCase().includes(cleanHint)) {
        gscPayload = cHit.payload;
        source = 'cache';
      }
    }
  }
  if (!gscPayload) {
    try {
      const snaps = listAnalyticsSnapshots('gsc') || [];
      const picked = cleanHint
        ? snaps.find((s) => String(s.targetLabel || s.targetKey || '').toLowerCase().includes(cleanHint))
        : snaps[0];
      if (picked?.id) {
        const fullSnap = getAnalyticsSnapshot(picked.id);
        if (fullSnap?.payload?.queries?.length) {
          gscPayload = fullSnap.payload;
          source = 'snapshot';
        }
      }
    } catch {
      // ignore snapshot lookup errors
    }
  }

  const queryMap = new Map();
  let domain = '';
  let days = 28;
  if (gscPayload?.queries?.length) {
    domain = gscPayload.cleanDomain || parseCleanDomainFromGscSite(gscPayload.siteUrl || '');
    days = Math.max(1, Number(gscPayload.ranges?.durationDays || gscPayload.ranges?.days || 28));
    for (const q of gscPayload.queries) {
      const kw = String(q?.keyword || '').trim().toLowerCase();
      if (!kw || queryMap.has(kw)) continue;
      queryMap.set(kw, {
        clicks: Number(q.clicks || 0),
        impressions: Number(q.impressions || 0),
        ctr: Number(q.ctr || 0),
        position: Number(q.position || 0),
        topPage: q.topPage || '',
      });
    }
  }

  const built = {
    builtAt: Date.now(),
    hasData: queryMap.size > 0,
    domain,
    days,
    source,
    queryMap,
  };
  QUICK_GSC_ORGANIC_INDEX_CACHE.set(cacheKey, built);
  return built;
}

/**
 * Zero-API (< 0.2ms RAM-indexed) enrichment attaching Google Keyword Planner Columns K & L
 * (`organicImprShare` & `organicAvgPosition`) from connected Google Search Console data onto keyword records.
 */
export function attachCachedGscOrganicMetrics(records = [], preferredDomain = '') {
  if (!Array.isArray(records) || records.length === 0) return records;
  const idx = getQuickGscOrganicIndex(preferredDomain);
  if (!idx.hasData) return records;

  return records.map((rec) => {
    const kw = String(rec?.keyword || '').trim().toLowerCase();
    const hit = kw ? idx.queryMap.get(kw) : null;
    if (!hit) {
      return rec;
    }
    const organicImprShare = computeOrganicImpressionShare(
      hit.impressions,
      rec.avgMonthlySearches,
      idx.days
    );
    return {
      ...rec,
      organicAvgPosition: hit.position,
      organicImprShare,
      gscOrganicMeta: {
        domain: idx.domain,
        days: idx.days,
        source: idx.source,
        clicks: hit.clicks,
        impressions: hit.impressions,
        ctr: hit.ctr,
        topPage: hit.topPage,
      },
    };
  });
}

export function enrichGscPayloadWithLocalAdsMetrics(gscPayload) {
  const queries = Array.isArray(gscPayload?.queries) ? gscPayload.queries : [];
  if (queries.length === 0) {
    return {
      ...gscPayload,
      opportunityCounts: { quickWins: 0, lowCtr: 0, declining: 0, growing: 0, cannibalized: 0, volumeGap: 0 },
    };
  }

  const periodDays = Math.max(1, Number(gscPayload?.ranges?.durationDays || gscPayload?.ranges?.days || 28));
  const kwStrings = queries.map((q) => q.keyword);
  const { hits } = getFreshOrArchivedMetricsBatch(kwStrings, '2704', '1040', 12);

  let quickWins = 0;
  let lowCtr = 0;
  let declining = 0;
  let growing = 0;
  let cannibalized = 0;
  let volumeGap = 0;

  const enrichedQueries = queries.map((q) => {
    const m = hits.get(q.keyword);
    const adsVol = m && m.avgMonthlySearches != null ? Number(m.avgMonthlySearches) : null;
    const isQuickWin =
      q.position >= 3.5 &&
      q.position <= 20.5 &&
      (q.impressions >= 15 || (adsVol != null && adsVol >= 30));
    const isLowCtr =
      (q.position <= 3.5 && q.impressions >= 35 && q.ctr < 7.0) ||
      (q.position > 3.5 && q.position <= 10.5 && q.impressions >= 45 && q.ctr < 2.2);
    const isDeclining =
      (q.prevClicks != null && q.prevClicks >= 3 && q.clicksDelta < 0 && q.clicksDeltaPct <= -20) ||
      (q.prevImpressions != null && q.prevImpressions >= 30 && q.positionDelta != null && q.positionDelta <= -2.0);
    const isGrowing =
      (q.clicksDelta != null && q.clicksDelta >= 3 && q.clicksDeltaPct >= 20) ||
      (q.impressions >= 25 && q.positionDelta != null && q.positionDelta >= 2.0);
    const isCannibalized = q.competingUrlCount >= 2;
    const isVolumeGap = adsVol != null && adsVol >= 90 && q.impressions < adsVol * 0.4;

    if (isQuickWin) quickWins++;
    if (isLowCtr) lowCtr++;
    if (isDeclining) declining++;
    if (isGrowing) growing++;
    if (isCannibalized) cannibalized++;
    if (isVolumeGap) volumeGap++;

    const organicSharePct = computeOrganicImpressionShare(q.impressions, adsVol, periodDays);

    return {
      ...q,
      avgMonthlySearches: adsVol,
      organicSharePct,
      metricsFromArchive: m ? Boolean(m.metricsFromArchive) : false,
      metricsArchivedAt: m?.metricsArchivedAt || null,
      metricsArchiveSource: m?.metricsArchiveSource || null,
      monthly: m?.monthly || [],
      competition: m?.competition || 'UNSPECIFIED',
      competitionIndex: m?.competitionIndex ?? null,
      lowBid: m?.lowBid ?? null,
      highBid: m?.highBid ?? null,
      flags: {
        isQuickWin,
        isLowCtr,
        isDeclining,
        isGrowing,
        isCannibalized,
        isVolumeGap,
      },
    };
  });

  return {
    ...gscPayload,
    queries: enrichedQueries,
    opportunityCounts: {
      quickWins,
      lowCtr,
      declining,
      growing,
      cannibalized,
      volumeGap,
    },
  };
}

/**
 * Lightweight cross-service GSC position & search summary for GA4 KPI Views.
 * Auto-matches a verified GSC property by domain hint (even across different Gmail accounts)
 * or uses an explicit `gscSiteCombo` ("gscAccId||siteUrl"). Fails gracefully (returns null) if unavailable.
 */
export async function fetchGscCrossSummaryForRange({
  gscSiteCombo = '',
  propertyHint = '',
  startDate = '',
  endDate = '',
  prevStartDate = '',
  prevEndDate = '',
  comparePrevious = true,
} = {}) {
  try {
    if (!startDate || !endDate) return null;
    const gscAccounts = listGoogleOAuthAccounts('gsc', { includeTokens: false });
    if (!gscAccounts.length) return null;

    let targetAccId = '';
    let targetSiteUrl = '';

    if (gscSiteCombo && gscSiteCombo.includes('||')) {
      const [aid, surl] = gscSiteCombo.split('||');
      targetAccId = aid;
      targetSiteUrl = surl;
    } else {
      const candidates = [];
      for (const acc of gscAccounts) {
        for (const res of acc.resources || []) {
          if (res?.siteUrl) {
            candidates.push({
              accountId: acc.id,
              email: acc.email,
              siteUrl: res.siteUrl,
              cleanDomain: res.cleanDomain || parseCleanDomainFromGscSite(res.siteUrl),
              isDomainProp: String(res.siteUrl).startsWith('sc-domain:'),
            });
          }
        }
      }
      if (candidates.length === 0) return null;

      // Extract domain hint from GA4 property displayName (e.g. "https://www.example.com/ – GA4" -> "example.com")
      const hintLower = String(propertyHint || '').toLowerCase();
      const domMatch = hintLower.match(/([a-z0-9-]+\.(?:com\.vn|vn|com|net|org|edu\.vn|gov\.vn|io|co|shop|store))/i);
      const hintDomain = domMatch ? domMatch[1].replace(/^www\./i, '') : '';

      let matched = null;
      if (hintDomain) {
        const exacts = candidates.filter(
          (c) => c.cleanDomain === hintDomain || c.cleanDomain.endsWith(`.${hintDomain}`) || hintDomain.endsWith(`.${c.cleanDomain}`)
        );
        matched = exacts.find((c) => c.isDomainProp) || exacts[0] || null;
      }
      if (!matched && candidates.length === 1) {
        matched = candidates[0];
      }
      if (!matched) {
        // Fallback if hint contains cleanDomain token
        matched = candidates.find((c) => c.cleanDomain && hintLower.includes(c.cleanDomain)) || candidates[0];
      }
      targetAccId = matched.accountId;
      targetSiteUrl = matched.siteUrl;
    }

    if (!targetAccId || !targetSiteUrl) return null;
    const { accessToken, account } = await getValidOAuthServiceToken('gsc', targetAccId);

    const tasks = [
      queryGscSearchAnalytics(accessToken, targetSiteUrl, {
        startDate,
        endDate,
        type: 'web',
        dataState: 'all',
        rowLimit: 5,
      }),
      queryGscSearchAnalytics(accessToken, targetSiteUrl, {
        startDate,
        endDate,
        type: 'web',
        dataState: 'all',
        dimensions: ['date'],
        rowLimit: 1000,
      }),
    ];

    if (comparePrevious && prevStartDate && prevEndDate) {
      tasks.push(
        queryGscSearchAnalytics(accessToken, targetSiteUrl, {
          startDate: prevStartDate,
          endDate: prevEndDate,
          type: 'web',
          dataState: 'all',
          rowLimit: 5,
        })
      );
    }

    const [aggRows, dailyRows, prevAggRows = []] = await Promise.all(tasks);

    const sumDailyWeighted = (rows) => {
      let clicks = 0;
      let impressions = 0;
      let weightedPos = 0;
      for (const r of rows || []) {
        const c = Number(r.clicks || 0);
        const imp = Number(r.impressions || 0);
        const pos = Number(r.position || 0);
        clicks += c;
        impressions += imp;
        weightedPos += pos * imp;
      }
      return {
        clicks,
        impressions,
        ctr: impressions > 0 ? round2((clicks / impressions) * 100) : 0,
        avgPosition: impressions > 0 ? round1(weightedPos / impressions) : 0,
      };
    };

    const parseAggRow = (rows, fallbackRows = []) => {
      if (rows && rows[0]) {
        const r = rows[0];
        return {
          clicks: Number(r.clicks || 0),
          impressions: Number(r.impressions || 0),
          ctr: round2(Number(r.ctr || 0) * 100),
          avgPosition: round1(Number(r.position || 0)),
        };
      }
      return sumDailyWeighted(fallbackRows);
    };

    const current = parseAggRow(aggRows, dailyRows);
    const previous = comparePrevious && prevAggRows?.length ? parseAggRow(prevAggRows, []) : null;

    const byDate = {};
    const monthAcc = new Map();
    for (const r of dailyRows || []) {
      const dt = String(r.keys?.[0] || '');
      if (!dt) continue;
      const c = Number(r.clicks || 0);
      const imp = Number(r.impressions || 0);
      const pos = round1(Number(r.position || 0));
      const ctr = round2(Number(r.ctr || 0) * 100);
      byDate[dt] = { clicks: c, impressions: imp, ctr, position: pos };

      const ym = dt.slice(0, 7).replace('-', ''); // 'YYYYMM' to match GA4 yearMonth
      if (!monthAcc.has(ym)) {
        monthAcc.set(ym, { clicks: 0, impressions: 0, weightedPos: 0 });
      }
      const ma = monthAcc.get(ym);
      ma.clicks += c;
      ma.impressions += imp;
      ma.weightedPos += Number(r.position || 0) * imp;
    }

    const byMonth = {};
    for (const [ym, ma] of monthAcc.entries()) {
      byMonth[ym] = {
        clicks: ma.clicks,
        impressions: ma.impressions,
        ctr: ma.impressions > 0 ? round2((ma.clicks / ma.impressions) * 100) : 0,
        avgPosition: ma.impressions > 0 ? round1(ma.weightedPos / ma.impressions) : 0,
      };
    }

    return {
      accountId: account.id,
      accountEmail: account.email,
      siteUrl: targetSiteUrl,
      cleanDomain: parseCleanDomainFromGscSite(targetSiteUrl),
      current,
      previous,
      // Positive positionDelta means rank improved (e.g. from #12.4 to #10.1 => +2.3)
      positionDelta:
        previous && previous.avgPosition > 0 && current.avgPosition > 0
          ? round1(previous.avgPosition - current.avgPosition)
          : null,
      clicksDelta: previous ? current.clicks - previous.clicks : null,
      clicksDeltaPct:
        previous && previous.clicks > 0
          ? Math.round(((current.clicks - previous.clicks) / previous.clicks) * 100)
          : null,
      impressionsDelta: previous ? current.impressions - previous.impressions : null,
      impressionsDeltaPct:
        previous && previous.impressions > 0
          ? Math.round(((current.impressions - previous.impressions) / previous.impressions) * 100)
          : null,
      byDate,
      byMonth,
    };
  } catch {
    return null;
  }
}

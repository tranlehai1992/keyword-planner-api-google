import crypto from 'node:crypto';
import { resolveOAuthClientCredentials } from '../config.mjs';
import {
  listGoogleOAuthAccounts,
  upsertGoogleOAuthAccount,
  getCachedAnalyticsReport,
  getCachedAnalyticsReportWithMeta,
  setCachedAnalyticsReport,
  findLatestCachedAnalyticsReport,
  findLatestSnapshotForDomain,
  getFreshOrArchivedMetricsBatch,
} from '../db.mjs';
import {
  getValidOAuthServiceToken,
  resolveOAuthAccountById,
  saveUpdatedOAuthAccount,
  listAllOAuthAccountsCombined,
  fetchGscCrossSummaryForRange,
  analyzeGscSitePerformance,
  cleanGscCanonicalUrl,
  parseAndNormalizeBulkUrlInputs,
  lookupGscUrlList,
} from './google-gsc.mjs';
import { cleanSerpTrackingUrl } from './serper.mjs';
import { DEFAULT_GEMINI_MODEL, sendGeminiChatTurn } from '../analyzer/gemini-ai.mjs';

export const GA4_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

function formatFriendlyGa4Error(rawErrorObj, status, defaultApiSlug = 'analyticsdata.googleapis.com') {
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
    const isAdminApi = /analyticsadmin/i.test(msg) || defaultApiSlug.includes('admin');
    const apiSlug = isAdminApi ? 'analyticsadmin.googleapis.com' : 'analyticsdata.googleapis.com';
    const apiName = isAdminApi ? 'Google Analytics Admin API' : 'Google Analytics Data API';
    const projMatch = msg.match(/project\s+(\d+)/i);
    const projParam = projMatch ? `?project=${projMatch[1]}` : '';
    const enableUrl = `https://console.developers.google.com/apis/api/${apiSlug}/overview${projParam}`;
    return new Error(
      `Chưa bật "${apiName}" trên Google Cloud Project. Hãy mở link sau và bấm ENABLE (chờ ~30 giây rồi thử lại): ${enableUrl}`
    );
  }

  const isInsufficientScope =
    status === 403 &&
    (reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
      /insufficient authentication scopes/i.test(msg));

  if (isInsufficientScope) {
    return new Error(
      `Bạn chưa tích chọn ô vuông ☑ "Xem và tải dữ liệu Google Analytics..." ở màn hình đăng nhập Google! Hãy bấm nút "🔑 + Kết nối Gmail GA4" lại và nhớ tích dấu ☑ vào ô cấp quyền trước khi bấm Tiếp tục.`
    );
  }

  if (status === 403) {
    return new Error(
      `Tài khoản Gmail hiện tại không có quyền xem GA4 Property này (${msg}). Hãy kiểm tra quyền Viewer trên Google Analytics.`
    );
  }

  if (status === 400 && /incompatible|please remove/i.test(msg)) {
    return new Error(
      `Tổ hợp Chiều phân tích (Dimension) & Chỉ số (Metric) đang chọn khác phạm vi (Scope) trong GA4: ${msg}`
    );
  }

  return new Error(`Google Analytics 4 API lỗi (${statusStr || status}): ${msg}`);
}

export function getGa4Status() {
  const creds = resolveOAuthClientCredentials('ga4');
  const accounts = listAllOAuthAccountsCombined('ga4', { includeTokens: false });
  const totalProperties = accounts.reduce((sum, a) => sum + (a.resources?.length || 0), 0);
  const primary = accounts.find((a) => !a.isTeamOwned && a.isPrimary) || accounts[0] || null;
  return {
    hasClientCredentials: creds.ready,
    isSeparatedOAuth: creds.isSeparated,
    sharesGscGateway: Boolean(creds.sharesGscGateway),
    oauthProjectNumber: creds.projectNumber,
    configured: accounts.length > 0,
    accountCount: accounts.length,
    totalProperties,
    primaryEmail: primary?.email || '',
    accounts,
  };
}

export async function syncGa4AccountProperties(accountId = '') {
  const { accessToken, account } = await getValidOAuthServiceToken('ga4', accountId);
  const properties = [];
  let pageToken = '';

  for (let page = 0; page < 5; page++) {
    const url = new URL('https://analyticsadmin.googleapis.com/v1beta/accountSummaries');
    url.searchParams.set('pageSize', '200');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const friendlyErr = formatFriendlyGa4Error(data, resp.status, 'analyticsadmin.googleapis.com');
      saveUpdatedOAuthAccount({
        ...account,
        lastError: friendlyErr.message,
        lastSyncedAt: Date.now(),
      });
      throw friendlyErr;
    }

    for (const accSum of data.accountSummaries || []) {
      const accountName = accSum.displayName || accSum.account || 'GA4 Account';
      for (const prop of accSum.propertySummaries || []) {
        const resourceName = String(prop.property || '').trim();
        const propertyId = resourceName.replace(/^properties\//i, '').trim();
        if (!propertyId) continue;
        properties.push({
          propertyId,
          resourceName: `properties/${propertyId}`,
          displayName: prop.displayName || `GA4 Property ${propertyId}`,
          accountName,
          fullLabel: `${prop.displayName || propertyId} (${accountName} • ID: ${propertyId})`,
        });
      }
    }

    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }

  // Preserve any manually added property IDs that weren't in accountSummaries
  const seenIds = new Set(properties.map((p) => p.propertyId));
  for (const prev of account.resources || []) {
    if (prev?.propertyId && prev.isManual && !seenIds.has(prev.propertyId)) {
      properties.push(prev);
    }
  }

  properties.sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi'));

  const updated = saveUpdatedOAuthAccount({
    ...account,
    resources: properties,
    lastSyncedAt: Date.now(),
    lastError: '',
  });

  return {
    account: updated,
    properties,
  };
}

export function addManualGa4Property({ accountId = '', propertyId = '', displayName = '' } = {}) {
  const cleanId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanId) {
    throw new Error('Mã GA4 Property ID phải là dãy chữ số (VD: 384920156).');
  }
  const all = listAllOAuthAccountsCombined('ga4', { includeTokens: true });
  const acc =
    (accountId ? resolveOAuthAccountById(accountId, 'ga4', { includeTokens: true }) : null) ||
    all.find((a) => !a.isTeamOwned && a.isPrimary) ||
    all[0];
  if (!acc) {
    throw new Error('Vui lòng kết nối Gmail cho GA4 trước khi thêm Property ID.');
  }

  const list = Array.isArray(acc.resources) ? [...acc.resources] : [];
  const label = String(displayName || '').trim() || `Website GA4 (${cleanId})`;
  const existingIdx = list.findIndex((p) => p.propertyId === cleanId);
  const item = {
    propertyId: cleanId,
    resourceName: `properties/${cleanId}`,
    displayName: label,
    accountName: 'Nhập thủ công',
    fullLabel: `${label} (ID: ${cleanId})`,
    isManual: true,
  };
  if (existingIdx >= 0) list[existingIdx] = item;
  else list.unshift(item);

  const updated = saveUpdatedOAuthAccount({
    ...acc,
    resources: list,
  });
  return { account: updated, properties: updated.resources };
}

function fmtIsoDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveGa4DateRanges({ days = 28, preset = '', startDate = '', endDate = '' } = {}) {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  let startObj;
  let endObj;
  const p = String(preset || days || '28').trim().toLowerCase();

  if (startDate && endDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    startObj = new Date(`${startDate}T00:00:00`);
    endObj = new Date(`${endDate}T00:00:00`);
  } else if (p === 'last_month') {
    // Exact full previous calendar month (e.g. 01/11 -> 30/11), compared against the full calendar month before it (01/10 -> 31/10)
    const firstPrevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0);
    const firstTwoMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const lastTwoMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 1, 0);
    const durationDays = Math.max(1, Math.round((lastPrevMonth - firstPrevMonth) / 86_400_000) + 1);
    return {
      preset: 'last_month',
      startDate: fmtIsoDate(firstPrevMonth),
      endDate: fmtIsoDate(lastPrevMonth),
      prevStartDate: fmtIsoDate(firstTwoMonthsAgo),
      prevEndDate: fmtIsoDate(lastTwoMonthsAgo),
      durationDays,
    };
  } else if (p === 'this_month') {
    const firstThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    endObj = yesterday >= firstThisMonth ? yesterday : new Date(now.getFullYear(), now.getMonth(), now.getDate());
    startObj = firstThisMonth;
  } else if (p === 'months_3' || p === 'months_6' || p === 'months_12') {
    const mCount = p === 'months_12' ? 12 : p === 'months_6' ? 6 : 3;
    // Full completed months + current month up to yesterday (or exact mCount calendar months ending yesterday)
    startObj = new Date(yesterday.getFullYear(), yesterday.getMonth() - (mCount - 1), 1);
    endObj = yesterday;
  } else {
    const span = Math.min(420, Math.max(1, Number(days) || 28));
    endObj = yesterday;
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
    preset: p,
    startDate: fmtIsoDate(startObj),
    endDate: fmtIsoDate(endObj),
    prevStartDate: fmtIsoDate(prevStartObj),
    prevEndDate: fmtIsoDate(prevEndObj),
    durationDays,
  };
}

// ============================================================================
// Per-Property GA4 Concurrency Semaphore (Cap = 7 < Google's Hard 10 Limit),
// Automatic 429 Concurrent-Quota Retry & In-Flight Request Coalescing
// ============================================================================
const MAX_CONCURRENT_GA4_SLOTS = 7;
const GA4_PROP_SEMAPHORES = new Map();
const IN_FLIGHT_GA4_OPS = new Map();

function getGa4PropSemaphore(propertyId) {
  const key = String(propertyId || 'default');
  let sem = GA4_PROP_SEMAPHORES.get(key);
  if (!sem) {
    sem = { activeSlots: 0, queue: [] };
    GA4_PROP_SEMAPHORES.set(key, sem);
  }
  return sem;
}

function drainGa4PropQueue(sem) {
  while (sem.queue.length > 0) {
    const next = sem.queue[0];
    if (sem.activeSlots + next.weight <= MAX_CONCURRENT_GA4_SLOTS || sem.activeSlots === 0) {
      sem.queue.shift();
      sem.activeSlots += next.weight;
      next.resolve();
    } else {
      break;
    }
  }
}

function acquireGa4PropSlots(propertyId, rawWeight = 1) {
  const sem = getGa4PropSemaphore(propertyId);
  const weight = Math.max(1, Math.min(MAX_CONCURRENT_GA4_SLOTS, Number(rawWeight) || 1));
  if (sem.queue.length === 0 && (sem.activeSlots + weight <= MAX_CONCURRENT_GA4_SLOTS || sem.activeSlots === 0)) {
    sem.activeSlots += weight;
    return Promise.resolve(() => {
      sem.activeSlots = Math.max(0, sem.activeSlots - weight);
      drainGa4PropQueue(sem);
    });
  }
  return new Promise((resolve) => {
    sem.queue.push({
      weight,
      resolve: () => {
        resolve(() => {
          sem.activeSlots = Math.max(0, sem.activeSlots - weight);
          drainGa4PropQueue(sem);
        });
      },
    });
  });
}

function isGa4ConcurrentQuotaError(status, data) {
  if (status !== 429 && status !== 503) return false;
  const rawMsg = String(data?.error?.message || JSON.stringify(data || '')).toLowerCase();
  return (
    status === 503 ||
    rawMsg.includes('concurrent') ||
    rawMsg.includes('too many requests') ||
    rawMsg.includes('rate limit')
  );
}

async function executeGa4DataFetchGuarded(propertyId, slotWeight, doFetchFn) {
  const backoffDelays = [550, 1200, 2300];
  let attempt = 0;

  while (true) {
    const release = await acquireGa4PropSlots(propertyId, slotWeight);
    let resp;
    let data;
    try {
      resp = await doFetchFn();
      data = await resp.json().catch(() => ({}));
    } finally {
      release();
    }

    if (!resp.ok && attempt < backoffDelays.length && isGa4ConcurrentQuotaError(resp.status, data)) {
      const waitMs = backoffDelays[attempt] + Math.floor(Math.random() * 180);
      attempt++;
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    return { resp, data };
  }
}

function coalesceInFlightGa4Op(opKey, workFn) {
  if (IN_FLIGHT_GA4_OPS.has(opKey)) {
    return IN_FLIGHT_GA4_OPS.get(opKey);
  }
  const p = Promise.resolve()
    .then(() => workFn())
    .finally(() => {
      if (IN_FLIGHT_GA4_OPS.get(opKey) === p) {
        IN_FLIGHT_GA4_OPS.delete(opKey);
      }
    });
  IN_FLIGHT_GA4_OPS.set(opKey, p);
  return p;
}

async function runGa4BatchReports(accessToken, propertyId, requests) {
  if (!Array.isArray(requests) || requests.length === 0) return [];
  const { resp, data } = await executeGa4DataFetchGuarded(propertyId, requests.length, () =>
    fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    })
  );

  if (!resp.ok) {
    throw formatFriendlyGa4Error(data, resp.status, 'analyticsdata.googleapis.com');
  }
  return data.reports || [];
}

async function runGa4BatchReportsSafe(accessToken, propertyId, requests) {
  if (!Array.isArray(requests) || requests.length === 0) return [];
  try {
    return await runGa4BatchReports(accessToken, propertyId, requests);
  } catch {
    return [];
  }
}

async function runGa4SingleReport(accessToken, propertyId, requestBody) {
  const { resp, data } = await executeGa4DataFetchGuarded(propertyId, 1, () =>
    fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    })
  );
  if (!resp.ok) {
    throw formatFriendlyGa4Error(data, resp.status, 'analyticsdata.googleapis.com');
  }
  return data;
}

async function runGa4SingleReportSafe(accessToken, propertyId, requestBody) {
  try {
    return await runGa4SingleReport(accessToken, propertyId, requestBody);
  } catch {
    return null;
  }
}

function buildOrganicFilter(channelScope = 'organic') {
  if (channelScope !== 'organic') return undefined;
  return {
    filter: {
      fieldName: 'sessionDefaultChannelGroup',
      stringFilter: {
        matchType: 'EXACT',
        value: 'Organic Search',
        caseSensitive: false,
      },
    },
  };
}

function round1(n) {
  return Math.round(Number(n || 0) * 10) / 10;
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function fmtGa4DateStr(yyyymmdd = '') {
  const s = String(yyyymmdd || '');
  if (s.length === 8) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

export async function analyzeGa4PropertyPerformance({
  accountId = '',
  propertyId = '',
  days = 28,
  preset = '',
  startDate = '',
  endDate = '',
  comparePrevious = true,
  channelScope = 'organic', // 'organic' | 'all'
  gscSiteCombo = '',
  rowLimit = 2000,
  bypassCache = false,
} = {}) {
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Vui lòng chọn GA4 Property (hoặc nhập mã Property ID) trước khi phân tích.');
  }

  const { accessToken, account } = await getValidOAuthServiceToken('ga4', accountId);
  const propMeta = (account.resources || []).find((p) => p.propertyId === cleanPropId);
  const propertyName = propMeta?.displayName || `GA4 Property ${cleanPropId}`;
  const ranges = resolveGa4DateRanges({ days, preset, startDate, endDate });
  const scope = channelScope === 'all' ? 'all' : 'organic';
  const capLimit = Math.min(10000, Math.max(100, Number(rowLimit) || 2000));

  const cacheKey = [
    'ga4_v2',
    account.id,
    cleanPropId,
    ranges.startDate,
    ranges.endDate,
    comparePrevious ? 'cmp1' : 'cmp0',
    scope,
    gscSiteCombo || 'auto',
    capLimit,
  ].join('|');

  if (!bypassCache) {
    const hotHit = getHotGa4Cache(cacheKey, 30 * 60 * 1000);
    if (hotHit) {
      return enrichGa4SiteSearchWithLocalAds({ ...hotHit.payload, fromCache: true, cacheTier: 'ram', cachedAt: hotHit.cachedAt });
    }
    const cached = getCachedAnalyticsReport(cacheKey, 4 * 60 * 60 * 1000);
    if (cached) {
      setHotGa4Cache(cacheKey, cached);
      return enrichGa4SiteSearchWithLocalAds({ ...cached, fromCache: true, cacheTier: 'sqlite' });
    }
  }

  return coalesceInFlightGa4Op(`std:${cacheKey}`, async () => {
  const channelFilter = buildOrganicFilter(scope);

  // 9 session-compatible metrics (compatible across date, yearMonth, landingPage, channelGroup, sourceMedium, device)
  const sessionMetrics = [
    { name: 'sessions' },
    { name: 'engagedSessions' },
    { name: 'totalUsers' },
    { name: 'activeUsers' },
    { name: 'newUsers' },
    { name: 'engagementRate' },
    { name: 'userEngagementDuration' },
    { name: 'conversions' },
    { name: 'totalRevenue' },
  ];

  // 10 metrics including screenPageViews (compatible with date, yearMonth, pagePath + pageTitle)
  const pageAndTimeMetrics = [...sessionMetrics, { name: 'screenPageViews' }];

  const curRange = [{ startDate: ranges.startDate, endDate: ranges.endDate }];
  const prevRange = [{ startDate: ranges.prevStartDate, endDate: ranges.prevEndDate }];

  // Batch A (up to 5 requests): Sitewide All-Channel KPIs, Channels (Cur+Prev), Source/Medium & Referral, Monthly Deduplicated Totals
  const batchARequests = [
    // A0: Sitewide All-Channels Daily + Exact Deduplicated TOTAL (for Monthly KPI Sheet: Total Users, Avg Engagement Time, Engagement Rate)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'date' }],
      metrics: pageAndTimeMetrics,
      metricAggregations: ['TOTAL'],
      limit: 500,
    },
    // A1: Channel Acquisition Share (All Channels)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: sessionMetrics,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 30,
    },
    // A2: Detailed Source / Medium + Channel Group (Google Organic vs CocCoc/Bing, Direct, and exact Referral Websites)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'sessionSourceMedium' }, { name: 'sessionDefaultChannelGroup' }],
      metrics: sessionMetrics,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 500,
    },
    // A3: Monthly Sitewide Deduplicated Breakdown (yearMonth across all channels)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'yearMonth' }],
      metrics: pageAndTimeMetrics,
      orderBys: [{ dimension: { dimensionName: 'yearMonth' }, desc: false }],
      limit: 36,
    },
  ];

  if (comparePrevious) {
    // A4: Previous Period Channel Breakdown + Sitewide Deduplicated TOTAL! (Gets both prevSitewideTotals AND prevChannelMap in 1 single request!)
    batchARequests.push({
      dateRanges: prevRange,
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: sessionMetrics,
      metricAggregations: ['TOTAL'],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 30,
    });
  }

  // Batch B (up to 5 requests): Monthly Channel/Source Split, Scoped Daily, Landing Pages (Cur+Prev), Pages & Screens (All Viewed Pages)
  const batchBRequests = [
    // B0: Monthly x Source/Medium + Channel (for monthly Organic Search, google/organic, Direct, Referral columns!)
    {
      dateRanges: curRange,
      dimensions: [
        { name: 'yearMonth' },
        { name: 'sessionDefaultChannelGroup' },
        { name: 'sessionSourceMedium' },
      ],
      metrics: [{ name: 'sessions' }, { name: 'totalUsers' }],
      limit: 3000,
    },
    // B1: Scoped Landing Pages (current period)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'landingPage' }],
      metrics: sessionMetrics,
      ...(channelFilter ? { dimensionFilter: channelFilter } : {}),
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: capLimit,
    },
    // B2: All Pages & Screens (pagePath + pageTitle, with screenPageViews!)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
      metrics: pageAndTimeMetrics,
      ...(channelFilter ? { dimensionFilter: channelFilter } : {}),
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: Math.min(2500, capLimit),
    },
    // B3: Device Category Breakdown (filtered by scope)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'deviceCategory' }],
      metrics: sessionMetrics,
      ...(channelFilter ? { dimensionFilter: channelFilter } : {}),
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 10,
    },
  ];

  if (comparePrevious) {
    // B4: Previous Scoped Landing Pages + Scoped TOTAL
    batchBRequests.push({
      dateRanges: prevRange,
      dimensions: [{ name: 'landingPage' }],
      metrics: sessionMetrics,
      ...(channelFilter ? { dimensionFilter: channelFilter } : {}),
      metricAggregations: ['TOTAL'],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: capLimit,
    });
  }

  // Batch C (1–3 requests): Scoped Daily (if scope === 'organic'), Prev Source/Medium, and Site Search — consolidated into 1 single batchRunReports wave!
  const batchCRequests = [];
  let idxScopedDaily = -1;
  let idxPrevSource = -1;
  let idxSiteSearch = -1;

  if (scope === 'organic') {
    idxScopedDaily = batchCRequests.length;
    batchCRequests.push({
      dateRanges: curRange,
      dimensions: [{ name: 'date' }],
      metrics: pageAndTimeMetrics,
      dimensionFilter: channelFilter,
      metricAggregations: ['TOTAL'],
      limit: 500,
    });
  }
  if (comparePrevious) {
    idxPrevSource = batchCRequests.length;
    batchCRequests.push({
      dateRanges: prevRange,
      dimensions: [{ name: 'sessionSourceMedium' }],
      metrics: [{ name: 'sessions' }],
      limit: 300,
    });
  }
  idxSiteSearch = batchCRequests.length;
  batchCRequests.push({
    dateRanges: curRange,
    dimensions: [{ name: 'searchTerm' }],
    metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
    orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
    limit: 500,
  });

  const gscCrossPromise = fetchGscCrossSummaryForRange({
    gscSiteCombo,
    propertyHint: `${propertyName} ${propMeta?.accountName || ''}`,
    startDate: ranges.startDate,
    endDate: ranges.endDate,
    prevStartDate: ranges.prevStartDate,
    prevEndDate: ranges.prevEndDate,
    comparePrevious,
  });

  // Automatically pipelined by per-property semaphore (MAX_CONCURRENT_GA4_SLOTS = 7 < 10) so concurrent quota is never exceeded!
  const [batchAReports, batchBReports, batchCReports, gscSummary] = await Promise.all([
    runGa4BatchReports(accessToken, cleanPropId, batchARequests),
    runGa4BatchReports(accessToken, cleanPropId, batchBRequests),
    runGa4BatchReportsSafe(accessToken, cleanPropId, batchCRequests),
    gscCrossPromise,
  ]);

  const scopedDailyOverrideRep = idxScopedDaily >= 0 ? batchCReports[idxScopedDaily] || null : null;
  const prevSourceRep = idxPrevSource >= 0 ? batchCReports[idxPrevSource] || null : null;
  const siteSearchReport = idxSiteSearch >= 0 ? batchCReports[idxSiteSearch] || null : null;

  const [sitewideDailyRep, channelRep, sourceMediumRep, monthlySitewideRep, prevChannelAndSitewideRep] =
    batchAReports;
  const [monthlySplitRep, landingRep, pagesScreensRep, deviceRep, prevLandingRep] = batchBReports;
  const effectiveScopedDailyRep = scope === 'organic' && scopedDailyOverrideRep ? scopedDailyOverrideRep : sitewideDailyRep;

  const parseMetricsRow = (metricValues = [], hasViews = false) => {
    const sessions = Number(metricValues[0]?.value || 0);
    const engagedSessions = Number(metricValues[1]?.value || 0);
    const totalUsers = Number(metricValues[2]?.value || 0);
    const activeUsers = Number(metricValues[3]?.value || 0);
    const newUsers = Number(metricValues[4]?.value || 0);
    const engagementRate = round1(Number(metricValues[5]?.value || 0) * 100);
    const bounceRate = round1(Math.max(0, 100 - engagementRate));
    const totalEngDuration = Number(metricValues[6]?.value || 0);
    const avgEngagementSec = sessions > 0 ? Math.round(totalEngDuration / sessions) : 0;
    const avgEngagementPerUserSec = activeUsers > 0 ? Math.round(totalEngDuration / activeUsers) : 0;
    const conversions = round1(Number(metricValues[7]?.value || 0));
    const revenue = round2(Number(metricValues[8]?.value || 0));
    const views = hasViews ? Number(metricValues[9]?.value || 0) : 0;
    const viewsPerSession = hasViews && sessions > 0 ? round2(views / sessions) : 0;
    const convRate = sessions > 0 ? round2((conversions / sessions) * 100) : 0;
    return {
      sessions,
      engagedSessions,
      totalUsers,
      activeUsers,
      newUsers,
      engagementRate,
      bounceRate,
      avgEngagementSec,
      avgEngagementPerUserSec,
      conversions,
      convRate,
      revenue,
      ...(hasViews ? { views, viewsPerSession } : {}),
    };
  };

  const calcPctDelta = (curVal, prevVal) => {
    if (prevVal == null) return null;
    if (prevVal > 0) return round1(((curVal - prevVal) / prevVal) * 100);
    return curVal > 0 ? 100 : 0;
  };

  // 1. Sitewide All-Channel Totals (True website-wide KPIs regardless of dropdown scope)
  const emptyTotals = {
    sessions: 0,
    engagedSessions: 0,
    totalUsers: 0,
    activeUsers: 0,
    newUsers: 0,
    engagementRate: 0,
    bounceRate: 0,
    avgEngagementSec: 0,
    avgEngagementPerUserSec: 0,
    conversions: 0,
    convRate: 0,
    revenue: 0,
    views: 0,
    viewsPerSession: 0,
  };

  const sitewideTotals = sitewideDailyRep?.totals?.[0]?.metricValues
    ? parseMetricsRow(sitewideDailyRep.totals[0].metricValues, true)
    : { ...emptyTotals };

  const prevSitewideTotals =
    comparePrevious && prevChannelAndSitewideRep?.totals?.[0]?.metricValues
      ? parseMetricsRow(prevChannelAndSitewideRep.totals[0].metricValues, false)
      : null;

  // 2. Scoped Totals & Daily Timeline (merges daily GSC position & clicks too!)
  let currentTotals = effectiveScopedDailyRep?.totals?.[0]?.metricValues
    ? parseMetricsRow(effectiveScopedDailyRep.totals[0].metricValues, true)
    : { ...sitewideTotals };

  const prevTotals =
    comparePrevious && prevLandingRep?.totals?.[0]?.metricValues
      ? parseMetricsRow(prevLandingRep.totals[0].metricValues, false)
      : null;

  const sitewideDailyMap = new Map();
  for (const r of sitewideDailyRep?.rows || []) {
    const dt = fmtGa4DateStr(r.dimensionValues?.[0]?.value || '');
    if (dt) sitewideDailyMap.set(dt, parseMetricsRow(r.metricValues, true));
  }

  const dailyTimeline = (effectiveScopedDailyRep?.rows || [])
    .map((r) => {
      const date = fmtGa4DateStr(r.dimensionValues?.[0]?.value || '');
      const m = parseMetricsRow(r.metricValues, true);
      const gscDay = gscSummary?.byDate?.[date] || null;
      const allDay = sitewideDailyMap.get(date) || m;
      return {
        date,
        ...m,
        sitewideUsers: allDay.totalUsers,
        sitewideSessions: allDay.sessions,
        gscPosition: gscDay?.position ?? null,
        gscClicks: gscDay?.clicks ?? null,
        gscImpressions: gscDay?.impressions ?? null,
        gscCtr: gscDay?.ctr ?? null,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  // 3. Channels Breakdown (with Previous Period comparison)
  const prevChannelMap = new Map();
  for (const r of prevChannelAndSitewideRep?.rows || []) {
    const chName = String(r.dimensionValues?.[0]?.value || 'Unassigned').trim();
    prevChannelMap.set(chName.toLowerCase(), parseMetricsRow(r.metricValues, false));
  }

  const allChannelsTotalSessions =
    (channelRep?.rows || []).reduce((sum, r) => sum + Number(r.metricValues?.[0]?.value || 0), 0) ||
    sitewideTotals.sessions;

  let hasAnyRevenue = sitewideTotals.revenue > 0;
  const channels = (channelRep?.rows || []).map((r) => {
    const channel = String(r.dimensionValues?.[0]?.value || 'Unassigned').trim();
    const m = parseMetricsRow(r.metricValues, false);
    if (m.revenue > 0) hasAnyRevenue = true;
    const prev = prevChannelMap.get(channel.toLowerCase()) || null;
    return {
      channel,
      ...m,
      prevSessions: prev ? prev.sessions : null,
      sessionsDelta: prev ? m.sessions - prev.sessions : null,
      sessionsDeltaPct: prev ? calcPctDelta(m.sessions, prev.sessions) : null,
      sharePct: allChannelsTotalSessions > 0 ? round1((m.sessions / allChannelsTotalSessions) * 100) : 0,
    };
  });

  // 4. Source / Medium & Referral Websites Breakdown
  const prevSourceMap = new Map();
  for (const r of prevSourceRep?.rows || []) {
    const sm = String(r.dimensionValues?.[0]?.value || '').trim().toLowerCase();
    prevSourceMap.set(sm, Number(r.metricValues?.[0]?.value || 0));
  }

  let googleOrganicSessions = 0;
  let prevGoogleOrganicSessions = comparePrevious ? 0 : null;
  for (const [smKey, prevSess] of prevSourceMap.entries()) {
    if (smKey === 'google / organic') {
      prevGoogleOrganicSessions = (prevGoogleOrganicSessions || 0) + prevSess;
    }
  }

  const sourceMediums = (sourceMediumRep?.rows || []).map((r) => {
    const sourceMedium = String(r.dimensionValues?.[0]?.value || '(not set)').trim();
    const channelGroup = String(r.dimensionValues?.[1]?.value || 'Unassigned').trim();
    const m = parseMetricsRow(r.metricValues, false);
    if (m.revenue > 0) hasAnyRevenue = true;
    const smLower = sourceMedium.toLowerCase();
    if (smLower === 'google / organic') {
      googleOrganicSessions += m.sessions;
    }
    const prevSess = comparePrevious ? (prevSourceMap.get(smLower) ?? 0) : null;
    const isReferral = /referral/i.test(channelGroup) || /\/\s*referral$/i.test(smLower);
    const isOrganic = /organic search/i.test(channelGroup) || /\/\s*organic$/i.test(smLower);
    const isDirect = /^direct$/i.test(channelGroup) || smLower.startsWith('(direct)');

    return {
      sourceMedium,
      channelGroup,
      isReferral,
      isOrganic,
      isDirect,
      ...m,
      prevSessions: prevSess,
      sessionsDelta: prevSess != null ? m.sessions - prevSess : null,
      sessionsDeltaPct: prevSess != null ? calcPctDelta(m.sessions, prevSess) : null,
      sharePct: allChannelsTotalSessions > 0 ? round1((m.sessions / allChannelsTotalSessions) * 100) : 0,
    };
  });

  // 5. Pages & Screens (All Viewed Pages: pagePath + pageTitle + screenPageViews)
  const pageViewsLookup = new Map();
  const pagesAndScreens = (pagesScreensRep?.rows || []).map((r) => {
    const pagePath = String(r.dimensionValues?.[0]?.value || '/').trim() || '/';
    const pageTitle = String(r.dimensionValues?.[1]?.value || '').trim();
    const m = parseMetricsRow(r.metricValues, true);
    if (m.revenue > 0) hasAnyRevenue = true;
    pageViewsLookup.set(pagePath, (pageViewsLookup.get(pagePath) || 0) + (m.views || 0));
    return {
      pagePath,
      pageTitle,
      ...m,
    };
  });

  // 6. Landing Pages List & SEO Health Flags (cross-enriched with Views when path matches!)
  const prevPageMap = new Map();
  for (const r of prevLandingRep?.rows || []) {
    const lp = String(r.dimensionValues?.[0]?.value || '').trim() || '/';
    prevPageMap.set(lp, parseMetricsRow(r.metricValues, false));
  }

  const landingPages = (landingRep?.rows || []).map((r) => {
    const rawPath = String(r.dimensionValues?.[0]?.value || '').trim();
    const landingPage = !rawPath || rawPath === '(not set)' ? rawPath || '/' : rawPath;
    const m = parseMetricsRow(r.metricValues, false);
    if (m.revenue > 0) hasAnyRevenue = true;
    const cleanPathOnly = landingPage.split('?')[0] || '/';
    const matchedViews = pageViewsLookup.get(landingPage) ?? pageViewsLookup.get(cleanPathOnly) ?? null;

    const prev = prevPageMap.get(landingPage);
    const prevSessions = prev ? prev.sessions : null;
    const sessionsDelta = prev ? m.sessions - prev.sessions : null;
    const sessionsDeltaPct =
      prev && prev.sessions > 0
        ? Math.round(((m.sessions - prev.sessions) / prev.sessions) * 100)
        : prev && m.sessions > 0
          ? 100
          : 0;
    const usersDeltaPct = prev ? calcPctDelta(m.totalUsers, prev.totalUsers) : null;
    const conversionsDelta = prev ? round1(m.conversions - prev.conversions) : null;

    const isConverting = m.conversions > 0 || m.revenue > 0;
    const isLowEngagement = m.sessions >= 15 && m.engagementRate < 45;
    const isContentDecay = prevSessions != null && prevSessions >= 15 && sessionsDelta < 0 && sessionsDeltaPct <= -20;
    const isGrowing = sessionsDelta != null && sessionsDelta >= 10 && sessionsDeltaPct >= 20;

    return {
      landingPage,
      ...m,
      views: matchedViews,
      viewsPerSession: matchedViews != null && m.sessions > 0 ? round2(matchedViews / m.sessions) : null,
      prevSessions,
      sessionsDelta,
      sessionsDeltaPct,
      usersDeltaPct,
      conversionsDelta,
      flags: {
        isConverting,
        isLowEngagement,
        isContentDecay,
        isGrowing,
      },
    };
  });

  // 7. Monthly Breakdown (yearMonth + channel splits + GSC monthly Average Position!)
  const monthlyChannelBucket = new Map();
  for (const r of monthlySplitRep?.rows || []) {
    const ym = String(r.dimensionValues?.[0]?.value || '').trim();
    const ch = String(r.dimensionValues?.[1]?.value || '').trim().toLowerCase();
    const sm = String(r.dimensionValues?.[2]?.value || '').trim().toLowerCase();
    const sess = Number(r.metricValues?.[0]?.value || 0);
    if (!ym) continue;
    if (!monthlyChannelBucket.has(ym)) {
      monthlyChannelBucket.set(ym, {
        organicSessions: 0,
        googleOrganicSessions: 0,
        directSessions: 0,
        referralSessions: 0,
        otherSessions: 0,
      });
    }
    const b = monthlyChannelBucket.get(ym);
    if (sm === 'google / organic') b.googleOrganicSessions += sess;
    if (ch === 'organic search') b.organicSessions += sess;
    else if (ch === 'direct') b.directSessions += sess;
    else if (ch === 'referral') b.referralSessions += sess;
    else b.otherSessions += sess;
  }

  const monthlyBreakdown = (monthlySitewideRep?.rows || []).map((r) => {
    const ym = String(r.dimensionValues?.[0]?.value || '').trim(); // e.g. '202611'
    const yearStr = ym.slice(0, 4);
    const monthStr = ym.slice(4, 6);
    const m = parseMetricsRow(r.metricValues, true);
    const split = monthlyChannelBucket.get(ym) || {
      organicSessions: 0,
      googleOrganicSessions: 0,
      directSessions: 0,
      referralSessions: 0,
      otherSessions: 0,
    };
    const gscMonth = gscSummary?.byMonth?.[ym] || null;
    return {
      yearMonth: ym,
      monthLabel: ym.length === 6 ? `Tháng ${Number(monthStr)}/${yearStr}` : ym,
      isoMonth: ym.length === 6 ? `${yearStr}-${monthStr}` : ym,
      ...m,
      organicSessions: split.organicSessions,
      googleOrganicSessions: split.googleOrganicSessions,
      directSessions: split.directSessions,
      referralSessions: split.referralSessions,
      otherSessions: split.otherSessions,
      gscAvgPosition: gscMonth?.avgPosition ?? null,
      gscClicks: gscMonth?.clicks ?? null,
      gscImpressions: gscMonth?.impressions ?? null,
      gscCtr: gscMonth?.ctr ?? null,
    };
  });

  // 8. Device Category Breakdown
  const devices = (deviceRep?.rows || []).map((r) => {
    const device = String(r.dimensionValues?.[0]?.value || 'other').toLowerCase();
    const m = parseMetricsRow(r.metricValues, false);
    return {
      device,
      ...m,
      sharePct: currentTotals.sessions > 0 ? round1((m.sessions / currentTotals.sessions) * 100) : 0,
    };
  });

  // 9. Internal Site Search Terms
  const siteSearchTerms = (siteSearchReport?.rows || [])
    .map((r) => {
      const term = String(r.dimensionValues?.[0]?.value || '').trim().toLowerCase();
      const searches = Number(r.metricValues?.[0]?.value || 0);
      const users = Number(r.metricValues?.[1]?.value || 0);
      return { keyword: term, searches, users };
    })
    .filter((it) => it.keyword && it.keyword !== '(not set)' && it.keyword.length <= 120);

  // 10. Unified Website KPI Executive Summary (Directly maps the 7 core KPIs + optional extended KPIs!)
  const findCh = (nameRegex) => channels.find((c) => nameRegex.test(c.channel));
  const orgChObj = findCh(/^organic search$/i);
  const dirChObj = findCh(/^direct$/i);
  const refChObj = findCh(/^referral$/i);

  const prevOrgCh = prevChannelMap.get('organic search') || null;
  const prevDirCh = prevChannelMap.get('direct') || null;
  const prevRefCh = prevChannelMap.get('referral') || null;

  const websiteKpiSummary = {
    totalUsers: {
      current: sitewideTotals.totalUsers,
      previous: prevSitewideTotals ? prevSitewideTotals.totalUsers : null,
      delta: prevSitewideTotals ? sitewideTotals.totalUsers - prevSitewideTotals.totalUsers : null,
      deltaPct: prevSitewideTotals ? calcPctDelta(sitewideTotals.totalUsers, prevSitewideTotals.totalUsers) : null,
    },
    activeUsers: {
      current: sitewideTotals.activeUsers,
      previous: prevSitewideTotals ? prevSitewideTotals.activeUsers : null,
      delta: prevSitewideTotals ? sitewideTotals.activeUsers - prevSitewideTotals.activeUsers : null,
      deltaPct: prevSitewideTotals ? calcPctDelta(sitewideTotals.activeUsers, prevSitewideTotals.activeUsers) : null,
    },
    newUsers: {
      current: sitewideTotals.newUsers,
      previous: prevSitewideTotals ? prevSitewideTotals.newUsers : null,
      delta: prevSitewideTotals ? sitewideTotals.newUsers - prevSitewideTotals.newUsers : null,
      deltaPct: prevSitewideTotals ? calcPctDelta(sitewideTotals.newUsers, prevSitewideTotals.newUsers) : null,
    },
    totalSessions: {
      current: sitewideTotals.sessions,
      previous: prevSitewideTotals ? prevSitewideTotals.sessions : null,
      delta: prevSitewideTotals ? sitewideTotals.sessions - prevSitewideTotals.sessions : null,
      deltaPct: prevSitewideTotals ? calcPctDelta(sitewideTotals.sessions, prevSitewideTotals.sessions) : null,
    },
    avgEngagementSec: {
      current: sitewideTotals.avgEngagementSec,
      previous: prevSitewideTotals ? prevSitewideTotals.avgEngagementSec : null,
      delta: prevSitewideTotals ? sitewideTotals.avgEngagementSec - prevSitewideTotals.avgEngagementSec : null,
      deltaPct: prevSitewideTotals
        ? calcPctDelta(sitewideTotals.avgEngagementSec, prevSitewideTotals.avgEngagementSec)
        : null,
    },
    engagementRate: {
      current: sitewideTotals.engagementRate,
      previous: prevSitewideTotals ? prevSitewideTotals.engagementRate : null,
      delta: prevSitewideTotals ? round1(sitewideTotals.engagementRate - prevSitewideTotals.engagementRate) : null,
      deltaPct: null,
    },
    bounceRate: {
      current: sitewideTotals.bounceRate,
      previous: prevSitewideTotals ? prevSitewideTotals.bounceRate : null,
      delta: prevSitewideTotals ? round1(sitewideTotals.bounceRate - prevSitewideTotals.bounceRate) : null,
      deltaPct: null,
    },
    organicSearchSessions: {
      current: orgChObj?.sessions || 0,
      previous: prevOrgCh ? prevOrgCh.sessions : comparePrevious ? 0 : null,
      delta: comparePrevious ? (orgChObj?.sessions || 0) - (prevOrgCh?.sessions || 0) : null,
      deltaPct: comparePrevious ? calcPctDelta(orgChObj?.sessions || 0, prevOrgCh?.sessions || 0) : null,
      sharePct: orgChObj?.sharePct || 0,
    },
    googleOrganicSessions: {
      current: googleOrganicSessions,
      previous: prevGoogleOrganicSessions,
      delta: prevGoogleOrganicSessions != null ? googleOrganicSessions - prevGoogleOrganicSessions : null,
      deltaPct:
        prevGoogleOrganicSessions != null ? calcPctDelta(googleOrganicSessions, prevGoogleOrganicSessions) : null,
      sharePct:
        allChannelsTotalSessions > 0 ? round1((googleOrganicSessions / allChannelsTotalSessions) * 100) : 0,
    },
    directSessions: {
      current: dirChObj?.sessions || 0,
      previous: prevDirCh ? prevDirCh.sessions : comparePrevious ? 0 : null,
      delta: comparePrevious ? (dirChObj?.sessions || 0) - (prevDirCh?.sessions || 0) : null,
      deltaPct: comparePrevious ? calcPctDelta(dirChObj?.sessions || 0, prevDirCh?.sessions || 0) : null,
      sharePct: dirChObj?.sharePct || 0,
    },
    referralSessions: {
      current: refChObj?.sessions || 0,
      previous: prevRefCh ? prevRefCh.sessions : comparePrevious ? 0 : null,
      delta: comparePrevious ? (refChObj?.sessions || 0) - (prevRefCh?.sessions || 0) : null,
      deltaPct: comparePrevious ? calcPctDelta(refChObj?.sessions || 0, prevRefCh?.sessions || 0) : null,
      sharePct: refChObj?.sharePct || 0,
    },
    views: {
      current: sitewideTotals.views || 0,
      previous: null,
      delta: null,
      deltaPct: null,
    },
    conversions: {
      current: sitewideTotals.conversions,
      previous: prevSitewideTotals ? prevSitewideTotals.conversions : null,
      delta: prevSitewideTotals ? round1(sitewideTotals.conversions - prevSitewideTotals.conversions) : null,
      deltaPct: prevSitewideTotals ? calcPctDelta(sitewideTotals.conversions, prevSitewideTotals.conversions) : null,
    },
    revenue: {
      current: sitewideTotals.revenue,
      previous: prevSitewideTotals ? prevSitewideTotals.revenue : null,
      delta: prevSitewideTotals ? round2(sitewideTotals.revenue - prevSitewideTotals.revenue) : null,
      deltaPct: prevSitewideTotals ? calcPctDelta(sitewideTotals.revenue, prevSitewideTotals.revenue) : null,
    },
    gscAvgPosition: gscSummary
      ? {
          current: gscSummary.current.avgPosition,
          previous: gscSummary.previous ? gscSummary.previous.avgPosition : null,
          delta: gscSummary.positionDelta,
          deltaPct: null,
          siteUrl: gscSummary.siteUrl,
        }
      : null,
    gscClicks: gscSummary
      ? {
          current: gscSummary.current.clicks,
          previous: gscSummary.previous ? gscSummary.previous.clicks : null,
          delta: gscSummary.clicksDelta,
          deltaPct: gscSummary.clicksDeltaPct,
          siteUrl: gscSummary.siteUrl,
        }
      : null,
    gscImpressions: gscSummary
      ? {
          current: gscSummary.current.impressions,
          previous: gscSummary.previous ? gscSummary.previous.impressions : null,
          delta: gscSummary.impressionsDelta,
          deltaPct: gscSummary.impressionsDeltaPct,
          siteUrl: gscSummary.siteUrl,
        }
      : null,
  };

  const basePayload = {
    accountId: account.id,
    accountEmail: account.email,
    propertyId: cleanPropId,
    propertyName,
    channelScope: scope,
    ranges,
    comparePrevious,
    hasAnyRevenue,
    gscLinkedSite: gscSummary
      ? {
          accountId: gscSummary.accountId,
          accountEmail: gscSummary.accountEmail,
          siteUrl: gscSummary.siteUrl,
          cleanDomain: gscSummary.cleanDomain,
        }
      : null,
    sitewideTotals,
    prevSitewideTotals,
    websiteKpiSummary,
    totals: {
      current: currentTotals,
      previous: prevTotals,
      sessionsDelta: prevTotals ? currentTotals.sessions - prevTotals.sessions : null,
      sessionsDeltaPct:
        prevTotals && prevTotals.sessions > 0
          ? Math.round(((currentTotals.sessions - prevTotals.sessions) / prevTotals.sessions) * 100)
          : 0,
      usersDelta: prevTotals ? currentTotals.totalUsers - prevTotals.totalUsers : null,
      usersDeltaPct:
        prevTotals && prevTotals.totalUsers > 0
          ? Math.round(((currentTotals.totalUsers - prevTotals.totalUsers) / prevTotals.totalUsers) * 100)
          : 0,
      engagementRateDelta: prevTotals ? round1(currentTotals.engagementRate - prevTotals.engagementRate) : null,
      conversionsDelta: prevTotals ? round1(currentTotals.conversions - prevTotals.conversions) : null,
      revenueDelta: prevTotals ? round2(currentTotals.revenue - prevTotals.revenue) : null,
    },
    dailyTimeline,
    monthlyBreakdown,
    landingPages,
    pagesAndScreens,
    sourceMediums,
    channels,
    devices,
    siteSearchTerms,
    checkedAt: Date.now(),
  };

  setCachedAnalyticsReport(cacheKey, 'ga4', basePayload);
  setHotGa4Cache(cacheKey, basePayload);
  return enrichGa4SiteSearchWithLocalAds({ ...basePayload, fromCache: false });
  });
}

export function enrichGa4SiteSearchWithLocalAds(ga4Payload) {
  const terms = Array.isArray(ga4Payload?.siteSearchTerms) ? ga4Payload.siteSearchTerms : [];
  const pages = Array.isArray(ga4Payload?.landingPages) ? ga4Payload.landingPages : [];

  let convertingPages = 0;
  let lowEngagementPages = 0;
  let decayPages = 0;
  let growingPages = 0;

  for (const p of pages) {
    if (p.flags?.isConverting) convertingPages++;
    if (p.flags?.isLowEngagement) lowEngagementPages++;
    if (p.flags?.isContentDecay) decayPages++;
    if (p.flags?.isGrowing) growingPages++;
  }

  let enrichedTerms = terms;
  if (terms.length > 0) {
    const { hits } = getFreshOrArchivedMetricsBatch(
      terms.map((t) => t.keyword),
      '2704',
      '1040',
      12
    );
    enrichedTerms = terms.map((t) => {
      const m = hits.get(t.keyword);
      return {
        ...t,
        avgMonthlySearches: m && m.avgMonthlySearches != null ? Number(m.avgMonthlySearches) : null,
        metricsFromArchive: m ? Boolean(m.metricsFromArchive) : false,
        metricsArchivedAt: m?.metricsArchivedAt || null,
      };
    });
  }

  return {
    ...ga4Payload,
    siteSearchTerms: enrichedTerms,
    insightCounts: {
      convertingPages,
      lowEngagementPages,
      decayPages,
      growingPages,
      siteSearchCount: enrichedTerms.length,
    },
  };
}

// ============================================================================
// Ultra-Low-Latency Hot In-Memory LRU Cache + Dynamic GA4 Custom Explorer API
// ============================================================================

const HOT_GA4_LRU = new Map();
const MAX_HOT_GA4_ENTRIES = 48;

function getHotGa4Cache(key, maxAgeMs = 30 * 60 * 1000) {
  const entry = HOT_GA4_LRU.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > maxAgeMs) {
    HOT_GA4_LRU.delete(key);
    return null;
  }
  // Refresh LRU recency
  HOT_GA4_LRU.delete(key);
  HOT_GA4_LRU.set(key, entry);
  return entry;
}

function setHotGa4Cache(key, payload, cachedAt = Date.now()) {
  if (HOT_GA4_LRU.has(key)) HOT_GA4_LRU.delete(key);
  HOT_GA4_LRU.set(key, { payload, cachedAt });
  while (HOT_GA4_LRU.size > MAX_HOT_GA4_ENTRIES) {
    const oldestKey = HOT_GA4_LRU.keys().next().value;
    if (!oldestKey) break;
    HOT_GA4_LRU.delete(oldestKey);
  }
}

const GA4_FRACTION_PCT_METRICS = new Set([
  'engagementRate',
  'bounceRate',
  'sessionConversionRate',
  'userConversionRate',
  'sessionKeyEventRate',
  'userKeyEventRate',
  'purchaserConversionRate',
]);

const GA4_DURATION_SEC_METRICS = new Set([
  'averageSessionDuration',
  'userEngagementDuration',
]);

const GA4_FLOAT_2_METRICS = new Set([
  'screenPageViewsPerSession',
  'engagedSessionsPerUser',
  'eventsPerSession',
  'transactionsPerPurchaser',
  'totalRevenue',
  'purchaseRevenue',
  'averagePurchaseRevenue',
  'averageRevenue',
]);

const GA4_CALENDAR_DATE_DIMS = new Set(['date', 'yearMonth', 'yearWeek', 'dateHour', 'dateHourMinute']);

function parseCustomMetricNumericValue(metricName, rawStr) {
  const num = Number(rawStr || 0);
  if (!Number.isFinite(num)) return 0;
  if (GA4_FRACTION_PCT_METRICS.has(metricName)) {
    return round2(num * 100);
  }
  if (GA4_DURATION_SEC_METRICS.has(metricName)) {
    return Math.round(num);
  }
  if (GA4_FLOAT_2_METRICS.has(metricName)) {
    return round2(num);
  }
  return Number.isInteger(num) ? num : round2(num);
}

function formatCustomDimensionDisplayValue(dimName, rawVal) {
  const s = String(rawVal ?? '').trim();
  if (!s) return '(not set)';
  if (dimName === 'date' && /^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  if (dimName === 'yearMonth' && /^\d{6}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}`;
  }
  return s;
}

function buildChannelScopeExpression(channelScope = 'all') {
  const scope = String(channelScope || 'all').trim().toLowerCase();
  if (!scope || scope === 'all') return null;
  if (scope === 'organic') {
    return {
      filter: {
        fieldName: 'sessionDefaultChannelGroup',
        stringFilter: { matchType: 'EXACT', value: 'Organic Search', caseSensitive: false },
      },
    };
  }
  if (scope === 'google_organic') {
    return {
      filter: {
        fieldName: 'sessionSourceMedium',
        stringFilter: { matchType: 'EXACT', value: 'google / organic', caseSensitive: false },
      },
    };
  }
  if (scope === 'referral') {
    return {
      filter: {
        fieldName: 'sessionDefaultChannelGroup',
        stringFilter: { matchType: 'EXACT', value: 'Referral', caseSensitive: false },
      },
    };
  }
  if (scope === 'direct') {
    return {
      filter: {
        fieldName: 'sessionDefaultChannelGroup',
        stringFilter: { matchType: 'EXACT', value: 'Direct', caseSensitive: false },
      },
    };
  }
  if (scope === 'paid_search') {
    return {
      filter: {
        fieldName: 'sessionDefaultChannelGroup',
        stringFilter: { matchType: 'EXACT', value: 'Paid Search', caseSensitive: false },
      },
    };
  }
  return null;
}

function buildSingleDimensionFilterExpr(rule) {
  const fieldName = String(rule?.fieldName || '').trim();
  const val = String(rule?.value ?? '').trim();
  if (!fieldName || val === '') return null;
  const op = String(rule?.operator || 'CONTAINS').trim().toUpperCase();
  const caseSensitive = Boolean(rule?.caseSensitive);

  if (op === 'IN_LIST') {
    const values = val
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (values.length === 0) return null;
    return {
      filter: {
        fieldName,
        inListFilter: { values, caseSensitive },
      },
    };
  }

  const isNegated = op === 'NOT_CONTAINS' || op === 'NOT_EXACT' || op === 'NOT_REGEX';
  const matchType =
    op === 'EXACT' || op === 'NOT_EXACT'
      ? 'EXACT'
      : op === 'BEGINS_WITH'
        ? 'BEGINS_WITH'
        : op === 'ENDS_WITH'
          ? 'ENDS_WITH'
          : op === 'FULL_REGEXP' || op === 'NOT_REGEX'
            ? 'FULL_REGEXP'
            : 'CONTAINS';

  const baseExpr = {
    filter: {
      fieldName,
      stringFilter: {
        matchType,
        value: val,
        caseSensitive,
      },
    },
  };

  return isNegated ? { notExpression: baseExpr } : baseExpr;
}

function buildSingleMetricFilterExpr(rule) {
  const fieldName = String(rule?.fieldName || '').trim();
  const rawNum = Number(String(rule?.value ?? '').replace(/,/g, '').trim());
  if (!fieldName || !Number.isFinite(rawNum)) return null;

  const opRaw = String(rule?.operator || 'GREATER_THAN_OR_EQUAL').trim().toUpperCase();
  const operation =
    opRaw === 'EQUAL' || opRaw === '='
      ? 'EQUAL'
      : opRaw === 'LESS_THAN' || opRaw === '<'
        ? 'LESS_THAN'
        : opRaw === 'LESS_THAN_OR_EQUAL' || opRaw === '<='
          ? 'LESS_THAN_OR_EQUAL'
          : opRaw === 'GREATER_THAN' || opRaw === '>'
            ? 'GREATER_THAN'
            : 'GREATER_THAN_OR_EQUAL';

  let numericVal = rawNum;
  if (GA4_FRACTION_PCT_METRICS.has(fieldName) && numericVal > 1) {
    numericVal = numericVal / 100;
  }

  return {
    filter: {
      fieldName,
      numericFilter: {
        operation,
        value: { doubleValue: numericVal },
      },
    },
  };
}

function combineFilterExpressions(expressions = []) {
  const valid = expressions.filter(Boolean);
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return valid[0];
  return { andGroup: { expressions: valid } };
}

export async function fetchGa4PropertyMetadata({
  accountId = '',
  propertyId = '',
  bypassCache = false,
} = {}) {
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Vui lòng chọn GA4 Property trước khi quét danh mục trường dữ liệu.');
  }

  const cacheKey = `ga4_meta_v1|${cleanPropId}`;
  const TTL_24H = 24 * 60 * 60 * 1000;

  if (!bypassCache) {
    const hot = getHotGa4Cache(cacheKey, TTL_24H);
    if (hot) return { ...hot.payload, fromCache: true, cacheTier: 'ram' };
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, TTL_24H);
    if (sqlHit?.payload) {
      setHotGa4Cache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true, cacheTier: 'sqlite' };
    }
  }

  const { accessToken } = await getValidOAuthServiceToken('ga4', accountId);
  const resp = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${cleanPropId}/metadata`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw formatFriendlyGa4Error(data, resp.status, 'analyticsdata.googleapis.com');
  }

  const dimensions = (data.dimensions || []).map((d) => ({
    apiName: d.apiName,
    uiName: d.uiName || d.apiName,
    description: d.description || '',
    category: d.category || 'Other',
    customDefinition: Boolean(d.customDefinition),
  }));

  const metrics = (data.metrics || []).map((m) => ({
    apiName: m.apiName,
    uiName: m.uiName || m.apiName,
    description: m.description || '',
    type: m.type || 'TYPE_INTEGER',
    category: m.category || 'Other',
    customDefinition: Boolean(m.customDefinition),
  }));

  const payload = {
    propertyId: cleanPropId,
    dimensions,
    metrics,
    customDimensionsCount: dimensions.filter((d) => d.customDefinition).length,
    customMetricsCount: metrics.filter((m) => m.customDefinition).length,
    fetchedAt: Date.now(),
  };

  setCachedAnalyticsReport(cacheKey, 'ga4_meta', payload);
  setHotGa4Cache(cacheKey, payload);
  return { ...payload, fromCache: false };
}

export async function checkGa4Compatibility({
  accountId = '',
  propertyId = '',
  dimensions = [],
  metrics = [],
} = {}) {
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Thiếu GA4 Property ID.');
  }
  const cleanDims = Array.from(new Set((dimensions || []).map((d) => String(d || '').trim()).filter(Boolean))).slice(0, 9);
  const cleanMets = Array.from(new Set((metrics || []).map((m) => String(m || '').trim()).filter(Boolean))).slice(0, 20);

  const cacheKey = `ga4_compat|${cleanPropId}|${cleanDims.slice().sort().join(',')}|${cleanMets.slice().sort().join(',')}`;
  const hot = getHotGa4Cache(cacheKey, 6 * 60 * 60 * 1000);
  if (hot) return hot.payload;

  const { accessToken } = await getValidOAuthServiceToken('ga4', accountId);
  const resp = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${cleanPropId}:checkCompatibility`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dimensions: cleanDims.map((name) => ({ name })),
        metrics: cleanMets.map((name) => ({ name })),
      }),
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw formatFriendlyGa4Error(data, resp.status, 'analyticsdata.googleapis.com');
  }

  const incompatibleDimensions = (data.dimensionCompatibilities || [])
    .filter((x) => x.compatibility && x.compatibility !== 'COMPATIBLE')
    .map((x) => x.dimensionMetadata?.apiName)
    .filter(Boolean);

  const incompatibleMetrics = (data.metricCompatibilities || [])
    .filter((x) => x.compatibility && x.compatibility !== 'COMPATIBLE')
    .map((x) => x.metricMetadata?.apiName)
    .filter(Boolean);

  const result = {
    compatible: incompatibleDimensions.length === 0 && incompatibleMetrics.length === 0,
    incompatibleDimensions,
    incompatibleMetrics,
  };
  setHotGa4Cache(cacheKey, result);
  return result;
}

export async function runGa4CustomReport({
  accountId = '',
  propertyId = '',
  dimensions = [],
  metrics = [],
  filters = [],
  channelScope = 'all',
  days = 28,
  preset = '',
  startDate = '',
  endDate = '',
  comparePrevious = true,
  orderBy = '',
  orderDir = 'desc',
  rowLimit = 1000,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Vui lòng chọn GA4 Property trước khi chạy Báo cáo Tùy chỉnh.');
  }

  const cleanDims = Array.from(
    new Set((Array.isArray(dimensions) ? dimensions : []).map((d) => String(d || '').trim()).filter(Boolean))
  ).slice(0, 9);
  const cleanMets = Array.from(
    new Set((Array.isArray(metrics) ? metrics : []).map((m) => String(m || '').trim()).filter(Boolean))
  ).slice(0, 20);

  if (cleanDims.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 Chiều phân tích (Dimension) cho hàng của bảng.');
  }
  if (cleanMets.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 Chỉ số (Metric) cho cột số liệu của bảng.');
  }

  const { accessToken, account } = await getValidOAuthServiceToken('ga4', accountId);
  const propMeta = (account.resources || []).find((p) => p.propertyId === cleanPropId);
  const propertyName = propMeta?.displayName || `GA4 Property ${cleanPropId}`;
  const ranges = resolveGa4DateRanges({ days, preset, startDate, endDate });
  const capLimit = Math.min(10000, Math.max(50, Number(rowLimit) || 1000));
  const cleanScope = String(channelScope || 'all').trim().toLowerCase() || 'all';
  const cleanFilters = (Array.isArray(filters) ? filters : [])
    .map((f) => ({
      fieldType: f?.fieldType === 'metric' ? 'metric' : 'dimension',
      fieldName: String(f?.fieldName || '').trim(),
      operator: String(f?.operator || 'CONTAINS').trim().toUpperCase(),
      value: String(f?.value ?? '').trim(),
      caseSensitive: Boolean(f?.caseSensitive),
    }))
    .filter((f) => f.fieldName && f.value !== '')
    .slice(0, 20);

  const primaryMetric = cleanMets.includes(orderBy) ? orderBy : cleanMets[0];
  const resolvedOrderBy =
    cleanDims.includes(orderBy) || cleanMets.includes(orderBy) ? orderBy : primaryMetric;
  const resolvedOrderDesc = orderDir !== 'asc';

  const filterSig = JSON.stringify(cleanFilters);
  const cacheKey = [
    'ga4_custom_v1',
    account.id,
    cleanPropId,
    ranges.startDate,
    ranges.endDate,
    comparePrevious ? 'cmp1' : 'cmp0',
    cleanScope,
    cleanDims.join(','),
    cleanMets.join(','),
    filterSig,
    resolvedOrderBy,
    resolvedOrderDesc ? 'd' : 'a',
    capLimit,
  ].join('|');

  if (!bypassCache) {
    const hot = getHotGa4Cache(cacheKey, 30 * 60 * 1000);
    if (hot) {
      return {
        ...hot.payload,
        fromCache: true,
        cacheTier: 'ram',
        cachedAt: hot.cachedAt,
        elapsedMs: Date.now() - tStart,
      };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, 4 * 60 * 60 * 1000);
    if (sqlHit?.payload) {
      setHotGa4Cache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return {
        ...sqlHit.payload,
        fromCache: true,
        cacheTier: 'sqlite',
        cachedAt: sqlHit.cachedAt,
        elapsedMs: Date.now() - tStart,
      };
    }
  }

  // Compile server-side dimensionFilter & metricFilter
  const dimExprs = [];
  const scopeExpr = buildChannelScopeExpression(cleanScope);
  if (scopeExpr) dimExprs.push(scopeExpr);

  const metExprs = [];
  for (const rule of cleanFilters) {
    if (rule.fieldType === 'metric') {
      const me = buildSingleMetricFilterExpr(rule);
      if (me) metExprs.push(me);
    } else {
      const de = buildSingleDimensionFilterExpr(rule);
      if (de) dimExprs.push(de);
    }
  }

  const dimensionFilter = combineFilterExpressions(dimExprs);
  const metricFilter = combineFilterExpressions(metExprs);

  // Split metrics into chunks of <= 10 (GA4 limit per RunReportRequest), ensuring resolvedOrderBy (if metric) is in chunk 0
  const orderedMets = [...cleanMets];
  if (cleanMets.includes(resolvedOrderBy) && orderedMets[0] !== resolvedOrderBy) {
    const idx = orderedMets.indexOf(resolvedOrderBy);
    if (idx > 0) {
      orderedMets.splice(idx, 1);
      orderedMets.unshift(resolvedOrderBy);
    }
  }

  const metricChunks = [];
  for (let i = 0; i < orderedMets.length; i += 10) {
    metricChunks.push(orderedMets.slice(i, i + 10));
  }

  const orderBys = cleanDims.includes(resolvedOrderBy)
    ? [{ dimension: { dimensionName: resolvedOrderBy }, desc: resolvedOrderDesc }]
    : [{ metric: { metricName: resolvedOrderBy }, desc: resolvedOrderDesc }];

  const curRange = [{ startDate: ranges.startDate, endDate: ranges.endDate }];
  const prevRange = [{ startDate: ranges.prevStartDate, endDate: ranges.prevEndDate }];

  const curRequests = metricChunks.map((chunk) => ({
    dateRanges: curRange,
    dimensions: cleanDims.map((name) => ({ name })),
    metrics: chunk.map((name) => ({ name })),
    ...(dimensionFilter ? { dimensionFilter } : {}),
    ...(metricFilter ? { metricFilter } : {}),
    metricAggregations: ['TOTAL'],
    orderBys: chunk.includes(resolvedOrderBy) || cleanDims.includes(resolvedOrderBy) ? orderBys : undefined,
    limit: capLimit,
  }));

  const hasCalendarDateDim = cleanDims.some((d) => GA4_CALENDAR_DATE_DIMS.has(d));
  const prevChunk0 = metricChunks[0];
  const prevRequest = comparePrevious
    ? {
        dateRanges: prevRange,
        ...(hasCalendarDateDim ? {} : { dimensions: cleanDims.map((name) => ({ name })) }),
        metrics: prevChunk0.map((name) => ({ name })),
        ...(dimensionFilter ? { dimensionFilter } : {}),
        ...(metricFilter ? { metricFilter } : {}),
        metricAggregations: ['TOTAL'],
        limit: hasCalendarDateDim ? 1 : capLimit,
      }
    : null;

  const allSubRequests = prevRequest ? [...curRequests, prevRequest] : curRequests;

  let curReports = [];
  let prevReport = null;
  let quotaInfo = null;

  // Execute in ONE SINGLE HTTP ROUNDTRIP to Google Analytics Data API v1beta (guarded by per-property semaphore)!
  if (allSubRequests.length === 1) {
    const singleBody = { ...allSubRequests[0], returnPropertyQuota: true };
    const data = await runGa4SingleReport(accessToken, cleanPropId, singleBody);
    curReports = [data];
    if (data.propertyQuota) {
      quotaInfo = {
        consumedTokens: data.propertyQuota?.tokensPerDay?.consumed ?? null,
        remainingDayTokens: data.propertyQuota?.tokensPerDay?.remaining ?? null,
        remainingHourTokens: data.propertyQuota?.tokensPerHour?.remaining ?? null,
      };
    }
  } else {
    const reports = await runGa4BatchReports(accessToken, cleanPropId, allSubRequests);
    curReports = prevRequest ? reports.slice(0, curRequests.length) : reports;
    prevReport = prevRequest ? reports[curRequests.length] || null : null;
  }

  // Merge current rows across metric chunks in O(N)
  const rowMap = new Map();
  const totalsCurrent = {};

  curReports.forEach((rep, chunkIdx) => {
    const chunkMets = metricChunks[chunkIdx];
    const totVals = rep?.totals?.[0]?.metricValues || [];
    chunkMets.forEach((mName, mIdx) => {
      totalsCurrent[mName] = parseCustomMetricNumericValue(mName, totVals[mIdx]?.value ?? 0);
    });

    for (const r of rep?.rows || []) {
      const rawDimVals = (r.dimensionValues || []).map((dv) => dv?.value ?? '');
      const tupleKey = rawDimVals.join('\u001f');
      let entry = rowMap.get(tupleKey);
      if (!entry) {
        if (chunkIdx > 0) continue; // Keep top N anchored to primary chunk 0 ordering
        const dimsObj = {};
        cleanDims.forEach((dName, dIdx) => {
          dimsObj[dName] = formatCustomDimensionDisplayValue(dName, rawDimVals[dIdx]);
        });
        entry = {
          _key: tupleKey,
          dims: dimsObj,
          metrics: {},
        };
        rowMap.set(tupleKey, entry);
      }
      const mVals = r.metricValues || [];
      chunkMets.forEach((mName, mIdx) => {
        entry.metrics[mName] = parseCustomMetricNumericValue(mName, mVals[mIdx]?.value ?? 0);
      });
    }
  });

  // Backfill 0 for any chunk > 0 metric missing on tail rows
  for (const entry of rowMap.values()) {
    for (const mName of cleanMets) {
      if (entry.metrics[mName] === undefined) entry.metrics[mName] = 0;
    }
  }

  // Parse Previous Period Totals & Row-Level Primary Metric Deltas
  let totalsPrevious = null;
  const prevRowMap = new Map();
  if (comparePrevious && prevReport) {
    totalsPrevious = {};
    const prevTotVals = prevReport?.totals?.[0]?.metricValues || [];
    prevChunk0.forEach((mName, mIdx) => {
      totalsPrevious[mName] = parseCustomMetricNumericValue(mName, prevTotVals[mIdx]?.value ?? 0);
    });

    if (!hasCalendarDateDim) {
      const pIdx = prevChunk0.indexOf(primaryMetric);
      if (pIdx >= 0) {
        for (const r of prevReport?.rows || []) {
          const rawDimVals = (r.dimensionValues || []).map((dv) => dv?.value ?? '');
          const tupleKey = rawDimVals.join('\u001f');
          prevRowMap.set(
            tupleKey,
            parseCustomMetricNumericValue(primaryMetric, r.metricValues?.[pIdx]?.value ?? 0)
          );
        }
      }
    }
  }

  const calcDeltaPctSafe = (curVal, prevVal, metricName) => {
    if (prevVal == null) return null;
    if (GA4_FRACTION_PCT_METRICS.has(metricName)) {
      return round2(curVal - prevVal); // percentage-point diff for rate metrics
    }
    if (prevVal > 0) return round1(((curVal - prevVal) / prevVal) * 100);
    return curVal > 0 ? 100 : 0;
  };

  const rows = Array.from(rowMap.values()).map((entry) => {
    let prevPrimary = null;
    let primaryDelta = null;
    let primaryDeltaPct = null;
    if (comparePrevious && !hasCalendarDateDim) {
      prevPrimary = prevRowMap.has(entry._key) ? prevRowMap.get(entry._key) : 0;
      const curPrimary = Number(entry.metrics[primaryMetric] || 0);
      primaryDelta = round2(curPrimary - prevPrimary);
      primaryDeltaPct = calcDeltaPctSafe(curPrimary, prevPrimary, primaryMetric);
    }
    return {
      dims: entry.dims,
      metrics: entry.metrics,
      ...(comparePrevious && !hasCalendarDateDim
        ? {
            prevPrimary,
            primaryDelta,
            primaryDeltaPct,
          }
        : {}),
    };
  });

  const totalRowCount = Number(curReports[0]?.rowCount || rows.length);
  const elapsedMs = Date.now() - tStart;
  const nowChecked = Date.now();

  const totalsDeltaPct = {};
  if (totalsPrevious) {
    for (const mName of prevChunk0) {
      totalsDeltaPct[mName] = calcDeltaPctSafe(
        Number(totalsCurrent[mName] || 0),
        Number(totalsPrevious[mName] || 0),
        mName
      );
    }
  }

  const payload = {
    accountId: account.id,
    accountEmail: account.email,
    propertyId: cleanPropId,
    propertyName,
    ranges,
    channelScope: cleanScope,
    comparePrevious: Boolean(comparePrevious),
    hasRowComparison: Boolean(comparePrevious && !hasCalendarDateDim),
    primaryMetric,
    dimensions: cleanDims,
    metrics: cleanMets,
    filters: cleanFilters,
    orderBy: resolvedOrderBy,
    orderDir: resolvedOrderDesc ? 'desc' : 'asc',
    rowLimit: capLimit,
    totalRowCount,
    totals: {
      current: totalsCurrent,
      previous: totalsPrevious,
      deltaPct: totalsDeltaPct,
    },
    rows,
    quota: quotaInfo,
    apiElapsedMs: elapsedMs,
    checkedAt: nowChecked,
  };

  setCachedAnalyticsReport(cacheKey, 'ga4_custom', payload);
  setHotGa4Cache(cacheKey, payload, nowChecked);

  return {
    ...payload,
    fromCache: false,
    cacheTier: 'live_api',
    cachedAt: nowChecked,
    elapsedMs,
  };
}

// ============================================================================
// Full-Funnel GSC × GA4 URL Matrix, Site Search Demand Radar, AI Weekly Audit
// & Zero-Delay Saved Project GSC/GA4 Overlay
// ============================================================================

function extractCleanDomainLoose(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('sc-domain:')) {
    return s.replace(/^sc-domain:/, '').replace(/^www\./, '').replace(/\/.*$/, '');
  }
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    return u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    const m = s.match(/([a-z0-9-]+\.(?:com\.vn|net\.vn|org\.vn|edu\.vn|gov\.vn|vn|com|net|org|io|co|shop|store))/i);
    return m ? m[1].replace(/^www\./i, '').toLowerCase() : '';
  }
}

export function normalizeCanonicalFunnelPath(rawUrlOrPath = '') {
  const raw = String(rawUrlOrPath || '').trim();
  if (!raw || raw === '(not set)' || raw === '(other)') return '';
  const cleaned = cleanSerpTrackingUrl(raw);
  let pathname = cleaned;
  let query = '';

  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const u = new URL(cleaned);
      pathname = u.pathname || '/';
      query = u.search || '';
    } catch {
      pathname = cleaned.replace(/^https?:\/\/[^/]+/i, '') || '/';
    }
  } else {
    const qIdx = cleaned.indexOf('?');
    if (qIdx >= 0) {
      pathname = cleaned.slice(0, qIdx) || '/';
      query = cleaned.slice(qIdx);
    }
  }

  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {}
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  return `${pathname}${query}`;
}

export function resolveMatchedGscSiteForHint({ gscSiteCombo = '', domainHint = '' } = {}) {
  const gscAccounts = listGoogleOAuthAccounts('gsc', { includeTokens: false });
  if (!gscAccounts.length) return null;

  if (gscSiteCombo && gscSiteCombo.includes('||')) {
    const [aid, surl] = gscSiteCombo.split('||');
    const acc = gscAccounts.find((a) => a.id === aid) || gscAccounts[0];
    if (acc && surl) {
      return {
        accountId: acc.id,
        accountEmail: acc.email,
        siteUrl: surl,
        cleanDomain: extractCleanDomainLoose(surl),
      };
    }
  }

  const candidates = [];
  for (const acc of gscAccounts) {
    for (const res of acc.resources || []) {
      if (res?.siteUrl) {
        candidates.push({
          accountId: acc.id,
          accountEmail: acc.email,
          siteUrl: res.siteUrl,
          cleanDomain: res.cleanDomain || extractCleanDomainLoose(res.siteUrl),
          isDomainProp: String(res.siteUrl).startsWith('sc-domain:'),
        });
      }
    }
  }
  if (candidates.length === 0) return null;

  const targetDom = extractCleanDomainLoose(domainHint);
  let matched = null;
  if (targetDom) {
    const exacts = candidates.filter(
      (c) =>
        c.cleanDomain === targetDom ||
        c.cleanDomain.endsWith(`.${targetDom}`) ||
        targetDom.endsWith(`.${c.cleanDomain}`)
    );
    matched = exacts.find((c) => c.isDomainProp) || exacts[0] || null;
  }
  if (!matched && domainHint) {
    const lowerHint = String(domainHint).toLowerCase();
    matched = candidates.find((c) => c.cleanDomain && lowerHint.includes(c.cleanDomain)) || null;
  }
  if (!matched && candidates.length === 1) {
    matched = candidates[0];
  }
  return matched || candidates[0];
}

export function resolveMatchedGa4PropForDomain({ ga4PropCombo = '', domainHint = '' } = {}) {
  const ga4Accounts = listGoogleOAuthAccounts('ga4', { includeTokens: false });
  if (!ga4Accounts.length) return null;

  if (ga4PropCombo && ga4PropCombo.includes('||')) {
    const [aid, pid] = ga4PropCombo.split('||');
    const acc = ga4Accounts.find((a) => a.id === aid) || ga4Accounts[0];
    const prop = (acc?.resources || []).find((p) => p.propertyId === pid);
    if (acc && pid) {
      return {
        accountId: acc.id,
        accountEmail: acc.email,
        propertyId: pid,
        propertyName: prop?.displayName || `GA4 ${pid}`,
      };
    }
  }

  const candidates = [];
  for (const acc of ga4Accounts) {
    for (const prop of acc.resources || []) {
      if (prop?.propertyId) {
        candidates.push({
          accountId: acc.id,
          accountEmail: acc.email,
          propertyId: prop.propertyId,
          propertyName: prop.displayName || prop.propertyId,
          fullText: `${prop.displayName || ''} ${prop.accountName || ''} ${prop.fullLabel || ''}`.toLowerCase(),
        });
      }
    }
  }
  if (candidates.length === 0) return null;

  const cleanDom = extractCleanDomainLoose(domainHint);
  const coreBrand = cleanDom ? cleanDom.split('.')[0] : '';
  let matched = null;
  if (cleanDom) {
    matched =
      candidates.find((c) => c.fullText.includes(cleanDom)) ||
      (coreBrand.length >= 3 ? candidates.find((c) => c.fullText.includes(coreBrand)) : null);
  }
  return matched || candidates[0];
}

async function fetchLeanFunnelGa4OrganicSlice({
  accountId = '',
  propertyId = '',
  ranges,
  comparePrevious = true,
  bypassCache = false,
} = {}) {
  // Fast 0ms reuse if Standard GA4 Organic report for this exact Property & Date Range is already cached!
  if (!bypassCache) {
    const exactMatchFrag = `|${propertyId}|${ranges.startDate}|${ranges.endDate}|${comparePrevious ? 'cmp1' : 'cmp0'}|organic|`;
    const cachedStd = findLatestCachedAnalyticsReport({
      service: 'ga4',
      keyContains: exactMatchFrag,
      maxAgeMs: 4 * 60 * 60 * 1000,
    });
    if (cachedStd?.payload?.landingPages) {
      return enrichGa4SiteSearchWithLocalAds(cachedStd.payload);
    }
  }

  const { accessToken, account } = await getValidOAuthServiceToken('ga4', accountId);
  const propMeta = (account.resources || []).find((p) => p.propertyId === propertyId);
  const propertyName = propMeta?.displayName || `GA4 Property ${propertyId}`;
  const organicFilter = buildOrganicFilter('organic');
  const curRange = [{ startDate: ranges.startDate, endDate: ranges.endDate }];
  const prevRange = [{ startDate: ranges.prevStartDate, endDate: ranges.prevEndDate }];

  const sessionMetrics = [
    { name: 'sessions' },
    { name: 'engagedSessions' },
    { name: 'totalUsers' },
    { name: 'engagementRate' },
    { name: 'userEngagementDuration' },
    { name: 'conversions' },
    { name: 'totalRevenue' },
  ];

  // ONE single :batchRunReports call (3–4 sub-requests <= 5 limit, <= 7 semaphore cap!)
  const reqs = [
    // 0: Organic Landing Pages + Exact Deduplicated Organic TOTAL
    {
      dateRanges: curRange,
      dimensions: [{ name: 'landingPage' }],
      metrics: sessionMetrics,
      dimensionFilter: organicFilter,
      metricAggregations: ['TOTAL'],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 2500,
    },
    // 1: Organic Pages & Screens (for Page Titles & ScreenPageViews)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
      metrics: [{ name: 'screenPageViews' }, { name: 'sessions' }],
      dimensionFilter: organicFilter,
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: 2500,
    },
    // 2: Internal Site Search Terms (all site search events)
    {
      dateRanges: curRange,
      dimensions: [{ name: 'searchTerm' }],
      metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 500,
    },
  ];

  if (comparePrevious) {
    // 3: Previous Period Organic Landing Pages (for sessionsDeltaPct & Content Decay)
    reqs.push({
      dateRanges: prevRange,
      dimensions: [{ name: 'landingPage' }],
      metrics: [{ name: 'sessions' }],
      dimensionFilter: organicFilter,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 2500,
    });
  }

  const [landingRep, pagesScreensRep, siteSearchRep, prevLandingRep] = await runGa4BatchReports(
    accessToken,
    propertyId,
    reqs
  );

  const parseLeanRow = (mv = []) => {
    const sessions = Number(mv[0]?.value || 0);
    const engagedSessions = Number(mv[1]?.value || 0);
    const totalUsers = Number(mv[2]?.value || 0);
    const engagementRate = round1(Number(mv[3]?.value || 0) * 100);
    const totalDur = Number(mv[4]?.value || 0);
    const avgEngagementSec = sessions > 0 ? Math.round(totalDur / sessions) : 0;
    const conversions = round1(Number(mv[5]?.value || 0));
    const revenue = round2(Number(mv[6]?.value || 0));
    const convRate = sessions > 0 ? round2((conversions / sessions) * 100) : 0;
    return {
      sessions,
      engagedSessions,
      totalUsers,
      engagementRate,
      avgEngagementSec,
      conversions,
      convRate,
      revenue,
    };
  };

  let hasAnyRevenue = false;
  let totalViewsSum = 0;
  const viewsLookup = new Map();
  const pagesAndScreens = (pagesScreensRep?.rows || []).map((r) => {
    const pagePath = String(r.dimensionValues?.[0]?.value || '/').trim() || '/';
    const pageTitle = String(r.dimensionValues?.[1]?.value || '').trim();
    const views = Number(r.metricValues?.[0]?.value || 0);
    totalViewsSum += views;
    viewsLookup.set(pagePath, (viewsLookup.get(pagePath) || 0) + views);
    return { pagePath, pageTitle, views };
  });

  const prevPageMap = new Map();
  for (const r of prevLandingRep?.rows || []) {
    const lp = String(r.dimensionValues?.[0]?.value || '').trim() || '/';
    prevPageMap.set(lp, Number(r.metricValues?.[0]?.value || 0));
  }

  const landingPages = (landingRep?.rows || []).map((r) => {
    const rawPath = String(r.dimensionValues?.[0]?.value || '').trim();
    const landingPage = !rawPath || rawPath === '(not set)' ? rawPath || '/' : rawPath;
    const m = parseLeanRow(r.metricValues);
    if (m.revenue > 0) hasAnyRevenue = true;
    const cleanPathOnly = landingPage.split('?')[0] || '/';
    const views = viewsLookup.get(landingPage) ?? viewsLookup.get(cleanPathOnly) ?? 0;
    const prevSessions = prevLandingRep ? (prevPageMap.get(landingPage) ?? null) : null;
    const sessionsDelta = prevSessions != null ? m.sessions - prevSessions : null;
    const sessionsDeltaPct =
      prevSessions != null
        ? prevSessions > 0
          ? Math.round(((m.sessions - prevSessions) / prevSessions) * 100)
          : m.sessions > 0
            ? 100
            : 0
        : null;
    const isContentDecay =
      prevSessions != null && prevSessions >= 15 && sessionsDelta < 0 && sessionsDeltaPct <= -20;

    return {
      landingPage,
      ...m,
      views,
      prevSessions,
      sessionsDelta,
      sessionsDeltaPct,
      flags: { isContentDecay },
    };
  });

  const totRow = landingRep?.totals?.[0]?.metricValues
    ? parseLeanRow(landingRep.totals[0].metricValues)
    : {
        sessions: 0,
        engagedSessions: 0,
        totalUsers: 0,
        engagementRate: 0,
        avgEngagementSec: 0,
        conversions: 0,
        convRate: 0,
        revenue: 0,
      };
  if (totRow.revenue > 0) hasAnyRevenue = true;

  const rawSearchTerms = (siteSearchRep?.rows || [])
    .map((r) => ({
      keyword: String(r.dimensionValues?.[0]?.value || '').trim(),
      searches: Number(r.metricValues?.[0]?.value || 0),
      users: Number(r.metricValues?.[1]?.value || 0),
    }))
    .filter((x) => x.keyword && x.keyword !== '(not set)' && x.searches > 0);

  return enrichGa4SiteSearchWithLocalAds({
    propertyId,
    propertyName,
    accountEmail: account.email,
    hasAnyRevenue,
    totals: {
      current: {
        ...totRow,
        views: totalViewsSum,
      },
    },
    landingPages,
    pagesAndScreens,
    siteSearchTerms: rawSearchTerms,
  });
}

export async function analyzeFullFunnelGscGa4({
  accountId = '',
  propertyId = '',
  gscSiteCombo = '',
  days = 28,
  preset = '',
  startDate = '',
  endDate = '',
  comparePrevious = true,
  bypassCache = false,
} = {}) {
  const t0 = Date.now();
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Vui lòng chọn GA4 Property trước khi phân tích Toàn Phễu GSC × GA4.');
  }

  const ga4Accounts = listGoogleOAuthAccounts('ga4', { includeTokens: false });
  const ga4Acc = (accountId && ga4Accounts.find((a) => a.id === accountId)) || ga4Accounts.find((a) => a.isPrimary) || ga4Accounts[0];
  const propMeta = (ga4Acc?.resources || []).find((p) => p.propertyId === cleanPropId);
  const propertyHint = `${propMeta?.displayName || ''} ${propMeta?.accountName || ''}`;

  const matchedGsc = resolveMatchedGscSiteForHint({ gscSiteCombo, domainHint: propertyHint });
  if (!matchedGsc) {
    throw new Error(
      'Chưa tìm thấy tài sản Google Search Console để ghép Toàn Phễu. Hãy kết nối Gmail bên mục Search Console (GSC) trước!'
    );
  }

  const ranges = resolveGa4DateRanges({ days, preset, startDate, endDate });
  const cacheKey = [
    'ga4_funnel_v1',
    ga4Acc?.id || accountId,
    cleanPropId,
    matchedGsc.accountId,
    matchedGsc.siteUrl,
    ranges.startDate,
    ranges.endDate,
    comparePrevious ? 'cmp1' : 'cmp0',
  ].join('|');

  if (!bypassCache) {
    const hot = getHotGa4Cache(cacheKey, 30 * 60 * 1000);
    if (hot) {
      return { ...hot.payload, fromCache: true, cacheTier: 'ram', elapsedMs: Date.now() - t0 };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, 4 * 60 * 60 * 1000);
    if (sqlHit?.payload) {
      setHotGa4Cache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true, cacheTier: 'sqlite', elapsedMs: Date.now() - t0 };
    }
  }

  return coalesceInFlightGa4Op(`funnel:${cacheKey}`, async () => {
  // Run Lean 1-Batch GA4 Organic (3–4 sub-requests) & GSC in parallel!
  const [ga4Rep, gscRep] = await Promise.all([
    fetchLeanFunnelGa4OrganicSlice({
      accountId: ga4Acc?.id || accountId,
      propertyId: cleanPropId,
      ranges,
      comparePrevious,
      bypassCache,
    }),
    analyzeGscSitePerformance({
      accountId: matchedGsc.accountId,
      siteUrl: matchedGsc.siteUrl,
      startDate: ranges.startDate,
      endDate: ranges.endDate,
      comparePrevious,
      rowLimit: 2500,
      bypassCache,
    }),
  ]);

  // 1. Build Unified Canonical URL Map (GSC Pages × GA4 Organic Landing Pages & All Pages)
  const urlMap = new Map();
  const ensureUrlBucket = (pathKey) => {
    let b = urlMap.get(pathKey);
    if (!b) {
      b = {
        path: pathKey,
        fullUrl: matchedGsc.cleanDomain ? `https://${matchedGsc.cleanDomain}${pathKey}` : pathKey,
        pageTitle: '',
        hasGsc: false,
        hasGa4: false,
        gscClicks: 0,
        gscPrevClicks: null,
        gscImpressions: 0,
        gscWeightedPosSum: 0,
        gscPositionDelta: null,
        keywordCount: 0,
        topKeywords: [],
        ga4Sessions: 0,
        ga4PrevSessions: null,
        ga4Users: 0,
        ga4Views: 0,
        ga4EngagedSessions: 0,
        ga4WeightedEngRateSum: 0,
        ga4WeightedAvgDurSum: 0,
        conversions: 0,
        revenue: 0,
        isContentDecay: false,
      };
      urlMap.set(pathKey, b);
    }
    return b;
  };

  for (const gp of gscRep.pages || []) {
    const cleanGpUrl = cleanGscCanonicalUrl(gp.url);
    const pathKey = normalizeCanonicalFunnelPath(cleanGpUrl);
    if (!pathKey) continue;
    const b = ensureUrlBucket(pathKey);
    const imp = Number(gp.impressions || 0);
    const clk = Number(gp.clicks || 0);
    if (!b.hasGsc || clk > (b._bestGscClicks ?? -1)) {
      b._bestGscClicks = clk;
      b.fullUrl = cleanGpUrl || b.fullUrl;
    }
    b.hasGsc = true;
    b.gscClicks += clk;
    if (gp.prevClicks != null) b.gscPrevClicks = (b.gscPrevClicks || 0) + Number(gp.prevClicks);
    b.gscImpressions += imp;
    b.gscWeightedPosSum += Number(gp.position || 0) * imp;
    if (b.gscPositionDelta == null && gp.positionDelta != null) b.gscPositionDelta = gp.positionDelta;
    b.keywordCount += Number(gp.keywordCount || 0);
    if (Array.isArray(gp.topKeywords) && gp.topKeywords.length > 0 && b.topKeywords.length < 8) {
      const seenK = new Set(b.topKeywords.map((x) => x.keyword));
      for (const tk of gp.topKeywords) {
        if (tk?.keyword && !seenK.has(tk.keyword)) {
          seenK.add(tk.keyword);
          b.topKeywords.push(tk);
          if (b.topKeywords.length >= 8) break;
        }
      }
    }
  }

  // Enrich Page Titles & Views from GA4 Pages & Screens
  const titleByPath = new Map();
  const viewsByPath = new Map();
  for (const ps of ga4Rep.pagesAndScreens || []) {
    const pk = normalizeCanonicalFunnelPath(ps.pagePath);
    if (!pk) continue;
    if (ps.pageTitle && !titleByPath.has(pk)) titleByPath.set(pk, ps.pageTitle);
    viewsByPath.set(pk, (viewsByPath.get(pk) || 0) + Number(ps.views || 0));
  }

  for (const lp of ga4Rep.landingPages || []) {
    const pathKey = normalizeCanonicalFunnelPath(lp.landingPage);
    if (!pathKey) continue;
    const b = ensureUrlBucket(pathKey);
    b.hasGa4 = true;
    const sess = Number(lp.sessions || 0);
    b.ga4Sessions += sess;
    if (lp.prevSessions != null) b.ga4PrevSessions = (b.ga4PrevSessions || 0) + Number(lp.prevSessions);
    b.ga4Users += Number(lp.totalUsers || 0);
    b.ga4Views += Number(lp.views ?? viewsByPath.get(pathKey) ?? 0);
    b.ga4EngagedSessions += Number(lp.engagedSessions || 0);
    b.ga4WeightedEngRateSum += Number(lp.engagementRate || 0) * sess;
    b.ga4WeightedAvgDurSum += Number(lp.avgEngagementSec || 0) * sess;
    b.conversions = round1(b.conversions + Number(lp.conversions || 0));
    b.revenue = round2(b.revenue + Number(lp.revenue || 0));
    if (lp.flags?.isContentDecay) b.isContentDecay = true;
  }

  let matchedBothUrls = 0;
  let moneyQuickWins = 0;
  let trafficLeaks = 0;
  let trackingGaps = 0;

  const urlRows = Array.from(urlMap.values())
    .map((b) => {
      if (b.hasGsc && b.hasGa4) matchedBothUrls++;
      if (!b.pageTitle && titleByPath.has(b.path)) b.pageTitle = titleByPath.get(b.path);
      if (b.ga4Views === 0 && viewsByPath.has(b.path)) b.ga4Views = viewsByPath.get(b.path);

      const gscCtr = b.gscImpressions > 0 ? round2((b.gscClicks / b.gscImpressions) * 100) : 0;
      const gscPosition = b.gscImpressions > 0 ? round1(b.gscWeightedPosSum / b.gscImpressions) : 0;
      const gscClicksDelta = b.gscPrevClicks != null ? b.gscClicks - b.gscPrevClicks : null;
      const gscClicksDeltaPct =
        b.gscPrevClicks != null
          ? b.gscPrevClicks > 0
            ? round1(((b.gscClicks - b.gscPrevClicks) / b.gscPrevClicks) * 100)
            : b.gscClicks > 0
              ? 100
              : 0
          : null;

      const engagementRate =
        b.ga4Sessions > 0 ? round1(b.ga4WeightedEngRateSum / b.ga4Sessions) : 0;
      const bounceRate = b.ga4Sessions > 0 ? round1(Math.max(0, 100 - engagementRate)) : 0;
      const avgEngagementSec =
        b.ga4Sessions > 0 ? Math.round(b.ga4WeightedAvgDurSum / b.ga4Sessions) : 0;
      const convRate = b.ga4Sessions > 0 ? round2((b.conversions / b.ga4Sessions) * 100) : 0;
      const ga4SessionsDelta = b.ga4PrevSessions != null ? b.ga4Sessions - b.ga4PrevSessions : null;
      const ga4SessionsDeltaPct =
        b.ga4PrevSessions != null
          ? b.ga4PrevSessions > 0
            ? round1(((b.ga4Sessions - b.ga4PrevSessions) / b.ga4PrevSessions) * 100)
            : b.ga4Sessions > 0
              ? 100
              : 0
          : null;

      const clickToSessionPct =
        b.gscClicks >= 5 ? round1((b.ga4Sessions / b.gscClicks) * 100) : null;

      // Inferred Full-Funnel Diagnostic Signals (Marked TỰ SUY on UI)
      const isMoneyQuickWin =
        (b.conversions > 0 || b.revenue > 0 || (b.ga4Sessions >= 12 && engagementRate >= 62)) &&
        gscPosition >= 4.1 &&
        gscPosition <= 22 &&
        b.gscImpressions >= 30;

      const isTrafficLeak =
        gscPosition > 0 &&
        gscPosition <= 6.5 &&
        b.gscClicks >= 20 &&
        b.ga4Sessions >= 10 &&
        (engagementRate < 42 || (b.gscClicks >= 50 && b.conversions === 0 && engagementRate < 50));

      const isTrackingGap =
        (b.gscClicks >= 25 && b.ga4Sessions / b.gscClicks < 0.45) ||
        (b.ga4Sessions >= 35 && b.gscImpressions === 0);

      if (isMoneyQuickWin) moneyQuickWins++;
      if (isTrafficLeak) trafficLeaks++;
      if (isTrackingGap) trackingGaps++;

      return {
        path: b.path,
        fullUrl: b.fullUrl,
        pageTitle: b.pageTitle || '',
        hasGsc: b.hasGsc,
        hasGa4: b.hasGa4,
        gscClicks: b.gscClicks,
        gscClicksDelta,
        gscClicksDeltaPct,
        gscImpressions: b.gscImpressions,
        gscCtr,
        gscPosition,
        gscPositionDelta: b.gscPositionDelta,
        keywordCount: b.keywordCount,
        topKeywords: b.topKeywords.slice(0, 4),
        ga4Sessions: b.ga4Sessions,
        ga4SessionsDelta,
        ga4SessionsDeltaPct,
        ga4Users: b.ga4Users,
        ga4Views: b.ga4Views,
        engagementRate,
        bounceRate,
        avgEngagementSec,
        conversions: b.conversions,
        convRate,
        revenue: b.revenue,
        clickToSessionPct,
        flags: {
          isMoneyQuickWin,
          isTrafficLeak,
          isTrackingGap,
          isContentDecay: b.isContentDecay,
        },
      };
    })
    .sort((a, b) => {
      const scoreA = a.gscClicks + a.ga4Sessions;
      const scoreB = b.gscClicks + b.ga4Sessions;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.gscImpressions - a.gscImpressions;
    })
    .slice(0, 3000);

  // 2. Build Site Search Demand Radar (GA4 Site Search × GSC Queries × Local 365d Google Ads Volume)
  const gscQueryLookup = new Map();
  for (const q of gscRep.queries || []) {
    if (q?.keyword) gscQueryLookup.set(String(q.keyword).trim().toLowerCase(), q);
  }

  let siteSearchMissed = 0;
  const siteSearchRadar = (ga4Rep.siteSearchTerms || [])
    .map((st) => {
      const kw = String(st.keyword || '').trim().toLowerCase();
      const gscHit = gscQueryLookup.get(kw) || null;
      const gscClicks = gscHit ? Number(gscHit.clicks || 0) : 0;
      const gscImpressions = gscHit ? Number(gscHit.impressions || 0) : 0;
      const gscPosition = gscHit ? Number(gscHit.position || 0) : null;
      const topPage = gscHit?.topPage || '';
      const isMissedOpportunity =
        Number(st.searches || 0) >= 2 && (!gscPosition || gscPosition > 10 || gscClicks < 3);
      if (isMissedOpportunity) siteSearchMissed++;
      return {
        keyword: kw,
        siteSearches: Number(st.searches || 0),
        siteSearchUsers: Number(st.users || 0),
        gscClicks,
        gscImpressions,
        gscPosition,
        topPage,
        avgMonthlySearches: st.avgMonthlySearches ?? null,
        metricsFromArchive: Boolean(st.metricsFromArchive),
        metricsArchivedAt: st.metricsArchivedAt || null,
        isMissedOpportunity,
      };
    })
    .sort((a, b) => {
      if (b.siteSearches !== a.siteSearches) return b.siteSearches - a.siteSearches;
      return (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0);
    });

  const gscCur = gscRep.totals?.current || { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 };
  const ga4Cur = ga4Rep.totals?.current || {
    sessions: 0,
    totalUsers: 0,
    views: 0,
    engagementRate: 0,
    avgEngagementSec: 0,
    conversions: 0,
    convRate: 0,
    revenue: 0,
  };

  const payload = {
    propertyId: cleanPropId,
    propertyName: ga4Rep.propertyName,
    ga4AccountEmail: ga4Rep.accountEmail,
    gscSiteUrl: matchedGsc.siteUrl,
    gscCleanDomain: matchedGsc.cleanDomain,
    gscAccountEmail: matchedGsc.accountEmail,
    gscSiteCombo: `${matchedGsc.accountId}||${matchedGsc.siteUrl}`,
    ranges,
    comparePrevious: Boolean(comparePrevious),
    hasAnyRevenue: Boolean(ga4Rep.hasAnyRevenue),
    totals: {
      gscClicks: gscCur.clicks,
      gscImpressions: gscCur.impressions,
      gscCtr: gscCur.ctr,
      gscAvgPosition: gscCur.avgPosition,
      ga4Sessions: ga4Cur.sessions,
      ga4Users: ga4Cur.totalUsers,
      ga4Views: ga4Cur.views || 0,
      engagementRate: ga4Cur.engagementRate,
      avgEngagementSec: ga4Cur.avgEngagementSec,
      conversions: ga4Cur.conversions,
      convRate: ga4Cur.convRate,
      revenue: ga4Cur.revenue,
      clickToSessionPct: gscCur.clicks > 0 ? round1((ga4Cur.sessions / gscCur.clicks) * 100) : null,
    },
    counts: {
      totalUrls: urlRows.length,
      matchedBothUrls,
      moneyQuickWins,
      trafficLeaks,
      trackingGaps,
      siteSearchTotal: siteSearchRadar.length,
      siteSearchMissed,
    },
    urlRows,
    siteSearchRadar,
    cannibalizationTop: (gscRep.cannibalization || []).slice(0, 10),
    checkedAt: Date.now(),
    elapsedMs: Date.now() - t0,
  };

  setCachedAnalyticsReport(cacheKey, 'full_funnel', payload);
  setHotGa4Cache(cacheKey, payload);
  return { ...payload, fromCache: false, cacheTier: 'live_api' };
  });
}

export async function runFullFunnelWeeklyAiAudit({
  accountId = '',
  propertyId = '',
  gscSiteCombo = '',
  days = 28,
  preset = '',
  startDate = '',
  endDate = '',
  bypassCache = false,
} = {}) {
  const funnel = await analyzeFullFunnelGscGa4({
    accountId,
    propertyId,
    gscSiteCombo,
    days,
    preset,
    startDate,
    endDate,
    comparePrevious: true,
    bypassCache: false,
  });

  const auditCacheKey = `ga4_funnel_ai_v1|${funnel.propertyId}|${funnel.gscSiteUrl}|${funnel.ranges.startDate}|${funnel.ranges.endDate}`;
  if (!bypassCache) {
    const hot = getHotGa4Cache(auditCacheKey, 6 * 60 * 60 * 1000);
    if (hot) return { ...hot.payload, fromCache: true };
    const sqlHit = getCachedAnalyticsReportWithMeta(auditCacheKey, 12 * 60 * 60 * 1000);
    if (sqlHit?.payload) {
      setHotGa4Cache(auditCacheKey, sqlHit.payload, sqlHit.cachedAt);
      return { ...sqlHit.payload, fromCache: true };
    }
  }

  const quickWinsSample = funnel.urlRows
    .filter((r) => r.flags?.isMoneyQuickWin)
    .slice(0, 10)
    .map((r) => {
      const kws = (r.topKeywords || []).map((k) => `"${k.keyword}" (#${k.position}, ${k.clicks} click)`).join(', ');
      return `- ${r.path}: GSC Pos #${r.gscPosition} (${r.gscClicks} clicks, ${r.gscImpressions} imp, CTR ${r.gscCtr}%) | GA4: ${r.ga4Sessions} sess, ER ${r.engagementRate}%, KeyEvents=${r.conversions}, Rev=${r.revenue} | Từ khóa chính: ${kws || 'N/A'}`;
    });

  const leaksSample = funnel.urlRows
    .filter((r) => r.flags?.isTrafficLeak)
    .slice(0, 8)
    .map(
      (r) =>
        `- ${r.path}: Top #${r.gscPosition} (${r.gscClicks} clicks GSC) nhưng GA4 ER=${r.engagementRate}%, AvgTime=${r.avgEngagementSec}s, KeyEvents=${r.conversions}`
    );

  const decaySample = funnel.urlRows
    .filter((r) => r.flags?.isContentDecay)
    .slice(0, 8)
    .map(
      (r) =>
        `- ${r.path}: GA4 Sessions=${r.ga4Sessions} (${r.ga4SessionsDeltaPct}% so kỳ trước), GSC Clicks=${r.gscClicks} (${r.gscClicksDeltaPct ?? 0}%), Pos=#${r.gscPosition}`
    );

  const trackingSample = funnel.urlRows
    .filter((r) => r.flags?.isTrackingGap)
    .slice(0, 6)
    .map(
      (r) =>
        `- ${r.path}: GSC Clicks=${r.gscClicks}, Imp=${r.gscImpressions} vs GA4 Organic Sessions=${r.ga4Sessions} (Tỷ lệ khớp=${r.clickToSessionPct ?? '-'}%)`
    );

  const missedSearchSample = funnel.siteSearchRadar
    .filter((s) => s.isMissedOpportunity)
    .slice(0, 10)
    .map(
      (s) =>
        `- "${s.keyword}": Khách tìm trên web ${s.siteSearches} lần, Volume Ads=${s.avgMonthlySearches ?? 'chưa đo'}, GSC hiện tại=${s.gscPosition ? `#${s.gscPosition} (${s.gscClicks} click)` : 'Chưa lên Top'}`
    );

  const cannibalSample = (funnel.cannibalizationTop || [])
    .slice(0, 6)
    .map(
      (c) =>
        `- "${c.keyword}" (${c.totalImpressions} imp): ${c.urlCount} URL tranh hạng — Chính: ${normalizeCanonicalFunnelPath(c.primaryPage?.url)} (#${c.primaryPage?.position})`
    );

  const contextDigest = [
    `Website GSC: ${funnel.gscSiteUrl} | GA4 Property: ${funnel.propertyName} (${funnel.propertyId})`,
    `Kỳ phân tích: ${funnel.ranges.startDate} đến ${funnel.ranges.endDate} (${funnel.ranges.durationDays} ngày)`,
    `Tổng toàn phễu: GSC Clicks=${funnel.totals.gscClicks}, Impressions=${funnel.totals.gscImpressions}, CTR=${funnel.totals.gscCtr}%, AvgPos=#${funnel.totals.gscAvgPosition} | GA4 Organic Sessions=${funnel.totals.ga4Sessions}, Engagement Rate=${funnel.totals.engagementRate}%, Key Events=${funnel.totals.conversions}, Revenue=${funnel.totals.revenue}`,
    quickWinsSample.length ? `\n[1. URL DỄ RA ĐƠN NHƯNG HẠNG CÒN TOP 5-20 (${funnel.counts.moneyQuickWins} URL)]:\n${quickWinsSample.join('\n')}` : '',
    leaksSample.length ? `\n[2. URL TOP 1-5 KÉO TRAFFIC NHƯNG TƯƠNG TÁC/CHUYỂN ĐỔI THẤP (${funnel.counts.trafficLeaks} URL)]:\n${leaksSample.join('\n')}` : '',
    decaySample.length ? `\n[3. URL ĐANG SUY GIẢM TRAFFIC CONTENT DECAY]:\n${decaySample.join('\n')}` : '',
    cannibalSample.length ? `\n[4. TỪ KHÓA TRÙNG LẶP URL CANNIBALIZATION]:\n${cannibalSample.join('\n')}` : '',
    missedSearchSample.length ? `\n[5. MÃ SẢN PHẨM/TỪ KHÓA KHÁCH TÌM NỘI BỘ TRÊN WEB NHƯNG CHƯA LÊN TOP GSC]:\n${missedSearchSample.join('\n')}` : '',
    trackingSample.length ? `\n[6. URL LỆCH TRACKING GSC CLICKS VS GA4 SESSIONS]:\n${trackingSample.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = `Hãy đóng vai Trưởng phòng SEO Thương mại điện tử thực chiến. Dựa CHÍNH XÁC trên dữ liệu Toàn Phễu GSC × GA4 thực tế đính kèm (tuyệt đối không nói lý thuyết chung chung, phải gắn đích danh từng đường dẫn URL và từ khóa thật trong dữ liệu), hãy lập **Bản Kiểm Toán Tăng Trưởng Tuần Này** thật súc tích, dễ hành động ngay theo cấu trúc:
1. **🎯 Top Đầu Việc Đẩy Hạng Ra Đơn Nhanh Nhất (Money Quick Wins)**: Chỉ rõ URL nào + từ khóa nào đang ở hạng 5–20 nhưng chuyển đổi tốt cần đẩy Internal Link / tối ưu Onpage ngay.
2. **🩸 Khắc Phục Rò Rỉ Chuyển Đổi & Suy Giảm Traffic**: Chỉ rõ URL Top cao nào đang bị thoát nhanh / tụt traffic và cần kiểm tra gì (giá, tồn kho, CTA, Intent).
3. **🔍 Đón Đầu Mã Sản Phẩm Mới (Site Search Gap) & Xử Lý Cannibalization / Lệch Tracking** (nếu có trong số liệu).
4. **✅ Bảng Tóm Tắt Checklist 8–10 Hành Động Ưu Tiên Tuần Này** (dạng bảng Markdown: \`Ưu tiên | URL / Từ khóa | Vấn đề số liệu | Hành động cụ thể\`).`;

  const aiTurn = await sendGeminiChatTurn({
    model: DEFAULT_GEMINI_MODEL,
    historyMessages: [],
    userMessage: prompt,
    pageContext: contextDigest,
  });

  const auditResult = {
    markdown: aiTurn.replyText,
    modelUsed: aiTurn.modelUsed,
    fallbackFrom: aiTurn.fallbackFrom || '',
    accountLabel: aiTurn.accountLabel || '',
    generatedAt: Date.now(),
    ranges: funnel.ranges,
    propertyId: funnel.propertyId,
    gscSiteUrl: funnel.gscSiteUrl,
  };

  setCachedAnalyticsReport(auditCacheKey, 'full_funnel_ai', auditResult);
  setHotGa4Cache(auditCacheKey, auditResult);
  return { ...auditResult, fromCache: false };
}

export async function buildProjectAnalyticsOverlay({
  project = null,
  keywords = [],
  liveSync = false,
  gscSiteCombo = '',
  ga4PropCombo = '',
} = {}) {
  const domain = extractCleanDomainLoose(project?.domain || '');
  if (!domain) {
    return {
      hasDomain: false,
      hasData: false,
      message: 'Dự án chưa gắn tên miền Website.',
      keywordGscMap: {},
      urlPerfMap: {},
      keywordGaps: [],
    };
  }

  const matchedGsc = resolveMatchedGscSiteForHint({ gscSiteCombo, domainHint: domain });
  const matchedGa4 = resolveMatchedGa4PropForDomain({ ga4PropCombo, domainHint: domain });

  let gscPayload = null;
  let ga4Payload = null;
  let gscSource = '';
  let ga4Source = '';

  if (liveSync) {
    const tasks = [
      matchedGsc
        ? analyzeGscSitePerformance({
            accountId: matchedGsc.accountId,
            siteUrl: matchedGsc.siteUrl,
            days: 28,
            comparePrevious: true,
            rowLimit: 5000,
            bypassCache: true,
          }).catch(() => null)
        : Promise.resolve(null),
      matchedGa4
        ? analyzeGa4PropertyPerformance({
            accountId: matchedGa4.accountId,
            propertyId: matchedGa4.propertyId,
            days: 28,
            comparePrevious: true,
            channelScope: 'organic',
            rowLimit: 2500,
            bypassCache: true,
          }).catch(() => null)
        : Promise.resolve(null),
    ];
    [gscPayload, ga4Payload] = await Promise.all(tasks);
    if (gscPayload) gscSource = 'live_28d';
    if (ga4Payload) ga4Source = 'live_28d';
  } else {
    // 0ms Cache-first lookup (up to 72 hours old in analytics_report_cache, or latest saved Snapshot!)
    if (matchedGsc) {
      const cHit =
        findLatestCachedAnalyticsReport({
          service: 'gsc',
          keyContains: matchedGsc.siteUrl,
          maxAgeMs: 72 * 60 * 60 * 1000,
        }) ||
        findLatestCachedAnalyticsReport({
          service: 'gsc',
          keyContains: domain,
          maxAgeMs: 72 * 60 * 60 * 1000,
        });
      if (cHit?.payload) {
        gscPayload = cHit.payload;
        gscSource = 'cache';
      } else {
        const snap = findLatestSnapshotForDomain('gsc', domain);
        if (snap?.payload) {
          gscPayload = snap.payload;
          gscSource = 'snapshot';
        }
      }
    }

    if (matchedGa4) {
      const cHit = findLatestCachedAnalyticsReport({
        service: 'ga4',
        keyContains: matchedGa4.propertyId,
        maxAgeMs: 72 * 60 * 60 * 1000,
      });
      if (cHit?.payload) {
        ga4Payload = cHit.payload;
        ga4Source = 'cache';
      } else {
        const snap = findLatestSnapshotForDomain('ga4', domain);
        if (snap?.payload) {
          ga4Payload = snap.payload;
          ga4Source = 'snapshot';
        }
      }
    }
  }

  if (!gscPayload && !ga4Payload) {
    return {
      hasDomain: true,
      domain,
      hasData: false,
      canSyncLive: Boolean(matchedGsc || matchedGa4),
      matchedGscSite: matchedGsc?.siteUrl || '',
      matchedGa4Property: matchedGa4?.propertyName || '',
      keywordGscMap: {},
      urlPerfMap: {},
      keywordGaps: [],
    };
  }

  const existingKwSet = new Set();
  const kwVolumeByLower = new Map();
  const projectPathsSet = new Set();
  for (const item of keywords || []) {
    const kw = String(item?.keyword || '').trim().toLowerCase();
    if (kw) {
      existingKwSet.add(kw);
      if (item?.avgMonthlySearches != null) {
        kwVolumeByLower.set(kw, Number(item.avgMonthlySearches));
      }
    }
    for (const u of [item?.serpData?.ownDomainUrl, item?.targetUrl, item?.aiAnalysis?.suggestedSlug]) {
      const pk = normalizeCanonicalFunnelPath(u);
      if (pk && pk !== '/') projectPathsSet.add(pk);
    }
  }

  // 1. Map GSC actual clicks/impressions/position/organicSharePct to Project Keywords
  const gscDays = Math.max(1, Number(gscPayload?.ranges?.durationDays || gscPayload?.ranges?.days || 28));
  const keywordGscMap = {};
  let matchedKwCount = 0;
  let totalProjectGscClicks = 0;
  for (const q of gscPayload?.queries || []) {
    const kw = String(q?.keyword || '').trim().toLowerCase();
    if (!kw || !existingKwSet.has(kw)) continue;
    matchedKwCount++;
    const imp = Number(q.impressions || 0);
    const vol = kwVolumeByLower.get(kw);
    let organicSharePct = null;
    if (vol != null && vol > 0) {
      const estMarket = vol * (gscDays / 30.4375);
      const rawPct = estMarket > 0 ? (imp / estMarket) * 100 : 0;
      organicSharePct = imp === 0 ? 0 : rawPct >= 100 ? 100 : rawPct < 0.1 ? 0.1 : Math.round(rawPct * 10) / 10;
    }
    totalProjectGscClicks += Number(q.clicks || 0);
    keywordGscMap[kw] = {
      clicks: Number(q.clicks || 0),
      impressions: imp,
      ctr: Number(q.ctr || 0),
      position: Number(q.position || 0),
      organicSharePct,
      gscDays,
      clicksDelta: q.clicksDelta ?? null,
      topPage: q.topPage || '',
    };
    const topPk = normalizeCanonicalFunnelPath(q.topPage);
    if (topPk && topPk !== '/') projectPathsSet.add(topPk);
  }

  // 2. Map GSC + GA4 URL Performance for Project URLs
  const urlPerfMap = {};
  for (const gp of gscPayload?.pages || []) {
    const pk = normalizeCanonicalFunnelPath(gp.url);
    if (!pk) continue;
    urlPerfMap[pk] = {
      gscClicks: Number(gp.clicks || 0),
      gscImpressions: Number(gp.impressions || 0),
      gscPosition: Number(gp.position || 0),
    };
  }
  for (const lp of ga4Payload?.landingPages || []) {
    const pk = normalizeCanonicalFunnelPath(lp.landingPage);
    if (!pk) continue;
    urlPerfMap[pk] = {
      ...(urlPerfMap[pk] || {}),
      ga4Sessions: Number(lp.sessions || 0),
      engagementRate: Number(lp.engagementRate || 0),
      avgEngagementSec: Number(lp.avgEngagementSec || 0),
      conversions: Number(lp.conversions || 0),
      revenue: Number(lp.revenue || 0),
    };
  }

  // 3. Discover Project Keyword Gaps (Real GSC queries ranking on Project's URLs or matching core cluster stems, not yet tracked in Project)
  const coreStems = Array.from(existingKwSet)
    .slice(0, 30)
    .map((k) => k.split(/\s+/).slice(0, 3).join(' '))
    .filter((s) => s.length >= 4);

  const gapCandidates = [];
  for (const q of gscPayload?.queries || []) {
    const kw = String(q?.keyword || '').trim().toLowerCase();
    if (!kw || existingKwSet.has(kw)) continue;
    if (Number(q.clicks || 0) < 1 && Number(q.impressions || 0) < 25) continue;

    const qPath = normalizeCanonicalFunnelPath(q.topPage);
    const matchesProjectUrl = qPath && projectPathsSet.has(qPath);
    const matchesCoreStem =
      projectPathsSet.size < 2 && coreStems.some((stem) => kw.includes(stem));

    if (matchesProjectUrl || matchesCoreStem) {
      gapCandidates.push({
        keyword: kw,
        clicks: Number(q.clicks || 0),
        impressions: Number(q.impressions || 0),
        ctr: Number(q.ctr || 0),
        position: Number(q.position || 0),
        topPage: qPath || q.topPage || '',
      });
    }
    if (gapCandidates.length >= 100) break;
  }

  // Enrich Gap Keywords with 0ms local 365-day Google Ads Volume archive
  let keywordGaps = gapCandidates;
  if (gapCandidates.length > 0) {
    const { hits } = getFreshOrArchivedMetricsBatch(
      gapCandidates.map((g) => g.keyword),
      '2704',
      '1040',
      12
    );
    keywordGaps = gapCandidates.map((g) => {
      const m = hits.get(g.keyword);
      return {
        ...g,
        avgMonthlySearches: m?.avgMonthlySearches ?? null,
        metricsFromArchive: Boolean(m?.metricsFromArchive),
        metricsArchivedAt: m?.metricsArchivedAt || null,
      };
    });
  }

  return {
    hasDomain: true,
    domain,
    hasData: true,
    canSyncLive: Boolean(matchedGsc || matchedGa4),
    gscSource,
    ga4Source,
    gscRanges: gscPayload?.ranges || null,
    ga4Ranges: ga4Payload?.ranges || null,
    matchedGscSite: matchedGsc?.siteUrl || gscPayload?.siteUrl || '',
    matchedGa4Property: matchedGa4?.propertyName || ga4Payload?.propertyName || '',
    matchedKwCount,
    totalProjectGscClicks,
    keywordGscMap,
    urlPerfMap,
    keywordGaps: keywordGaps.slice(0, 80),
  };
}

// ============================================================================
// Bulk URL List Lookup (GA4 inListFilter Batching & Full-Funnel GSC × GA4 Join)
// ============================================================================

function collectGa4FilterValues(entries = [], includeQuery = false) {
  const vals = new Set();
  for (const e of entries) {
    if (includeQuery) {
      const dec = `${e.pathNoQuery}${e.search}`;
      const enc = `${e.encodedPathname}${e.search}`;
      vals.add(dec);
      vals.add(enc);
      if (e.pathNoQuery !== '/' && !e.pathNoQuery.endsWith('/')) {
        vals.add(`${e.pathNoQuery}/${e.search}`);
        vals.add(`${e.encodedPathname}/${e.search}`);
      }
    } else {
      const dec = e.pathNoQuery || '/';
      const enc = e.encodedPathname || '/';
      vals.add(dec);
      vals.add(enc);
      if (dec !== '/' && !dec.endsWith('/')) {
        vals.add(`${dec}/`);
      }
      if (enc !== '/' && !enc.endsWith('/')) {
        vals.add(`${enc}/`);
      }
    }
  }
  return Array.from(vals).filter(Boolean);
}

function buildInListDimFilter(fieldName, values = [], baseScopeFilter = undefined) {
  const inListExpr = {
    filter: {
      fieldName,
      inListFilter: {
        values,
        caseSensitive: false,
      },
    },
  };
  if (baseScopeFilter) {
    return { andGroup: { expressions: [baseScopeFilter, inListExpr] } };
  }
  return inListExpr;
}

/**
 * Bulk URL Lookup on Google Analytics 4:
 * Uses native GA4 `inListFilter` inside `:batchRunReports` (guarded by per-property concurrency semaphore)
 * to look up exact Sessions, Users, Views, Engagement Rate, Avg Time, Key Events & Revenue for
 * arbitrary URL lists in exact pasted order (#1 -> #N), supporting both Landing Pages and Pages & Screens.
 */
export async function lookupGa4UrlList({
  accountId = '',
  propertyId = '',
  urls = [],
  urlMode = 'landing_page', // 'landing_page' | 'page_path'
  channelScope = 'organic', // 'organic' | 'all'
  days = 28,
  preset = '',
  startDate = '',
  endDate = '',
  comparePrevious = true,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Vui lòng chọn GA4 Property trước khi tra cứu danh sách URL.');
  }

  const parsed = parseAndNormalizeBulkUrlInputs(urls, '', 1000);
  if (parsed.entries.length === 0) {
    throw new Error('Vui lòng dán ít nhất 1 đường dẫn URL hợp lệ để tra cứu trên Google Analytics 4.');
  }

  const { accessToken, account } = await getValidOAuthServiceToken('ga4', accountId);
  const propMeta = (account.resources || []).find((p) => p.propertyId === cleanPropId);
  const propertyName = propMeta?.displayName || `GA4 Property ${cleanPropId}`;
  const ranges = resolveGa4DateRanges({ days, preset, startDate, endDate });
  const mode = urlMode === 'page_path' ? 'page_path' : 'landing_page';
  const scope = channelScope === 'all' ? 'all' : 'organic';

  const urlSigHash = crypto
    .createHash('sha1')
    .update(parsed.entries.map((e) => e.matchKey).join('\n'))
    .digest('hex')
    .slice(0, 16);

  const cacheKey = [
    'ga4_urllist_v1',
    account.id,
    cleanPropId,
    mode,
    scope,
    ranges.startDate,
    ranges.endDate,
    comparePrevious ? 'cmp1' : 'cmp0',
    urlSigHash,
  ].join('|');

  if (!bypassCache) {
    const hot = getHotGa4Cache(cacheKey, 30 * 60 * 1000);
    if (hot?.payload) {
      return {
        ...hot.payload,
        fromCache: true,
        cacheTier: 'ram',
        elapsedMs: Date.now() - tStart,
      };
    }
    const sqlHit = getCachedAnalyticsReportWithMeta(cacheKey, 4 * 60 * 60 * 1000);
    if (sqlHit?.payload) {
      setHotGa4Cache(cacheKey, sqlHit.payload, sqlHit.cachedAt);
      return {
        ...sqlHit.payload,
        fromCache: true,
        cacheTier: 'sqlite',
        elapsedMs: Date.now() - tStart,
      };
    }
  }

  return coalesceInFlightGa4Op(`ga4_urllist:${cacheKey}`, async () => {
    const channelFilter = buildOrganicFilter(scope);
    const curRange = [{ startDate: ranges.startDate, endDate: ranges.endDate }];
    const prevRange = [{ startDate: ranges.prevStartDate, endDate: ranges.prevEndDate }];

    const baseMetrics = [
      { name: 'sessions' },
      { name: 'engagedSessions' },
      { name: 'totalUsers' },
      { name: 'engagementRate' },
      { name: 'userEngagementDuration' },
      { name: 'conversions' },
      { name: 'totalRevenue' },
    ];
    const pageMetrics = [...baseMetrics, { name: 'screenPageViews' }];

    const entriesNoQuery = parsed.entries.filter((e) => !e.hasMeaningfulQuery);
    const entriesWithQuery = parsed.entries.filter((e) => e.hasMeaningfulQuery);

    const chunkArray = (arr, size) => {
      const out = [];
      for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
      return out;
    };

    const requestsMeta = [];
    const requestsBody = [];

    const pushSubReq = (tag, reqObj) => {
      requestsMeta.push(tag);
      requestsBody.push(reqObj);
    };

    const CHUNK_VALUES = 350;

    // 1. Standard paths (no meaningful query string)
    if (entriesNoQuery.length > 0) {
      const dimName = mode === 'page_path' ? 'pagePath' : 'landingPage';
      const mets = mode === 'page_path' ? pageMetrics : baseMetrics;
      const valueChunks = chunkArray(collectGa4FilterValues(entriesNoQuery, false), CHUNK_VALUES);

      for (const vals of valueChunks) {
        pushSubReq('cur_base', {
          dateRanges: curRange,
          dimensions: [{ name: dimName }],
          metrics: mets,
          dimensionFilter: buildInListDimFilter(dimName, vals, channelFilter),
          limit: 5000,
        });
        if (comparePrevious) {
          pushSubReq('prev_base', {
            dateRanges: prevRange,
            dimensions: [{ name: dimName }],
            metrics: [{ name: 'sessions' }, { name: 'totalUsers' }],
            dimensionFilter: buildInListDimFilter(dimName, vals, channelFilter),
            limit: 5000,
          });
        }
        // Companion Views + PageTitle lookup (in the same batch!)
        pushSubReq('title_views', {
          dateRanges: curRange,
          dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
          metrics: [{ name: 'screenPageViews' }],
          dimensionFilter: buildInListDimFilter('pagePath', vals, channelFilter),
          orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
          limit: 5000,
        });
      }
    }

    // 2. Paths with meaningful query string (e.g. ?brand=asus)
    if (entriesWithQuery.length > 0) {
      const dimName = mode === 'page_path' ? 'pagePathPlusQueryString' : 'landingPagePlusQueryString';
      const mets = mode === 'page_path' ? pageMetrics : baseMetrics;
      const valueChunks = chunkArray(collectGa4FilterValues(entriesWithQuery, true), CHUNK_VALUES);

      for (const vals of valueChunks) {
        pushSubReq('cur_query', {
          dateRanges: curRange,
          dimensions: [{ name: dimName }],
          metrics: mets,
          dimensionFilter: buildInListDimFilter(dimName, vals, channelFilter),
          limit: 5000,
        });
        if (comparePrevious) {
          pushSubReq('prev_query', {
            dateRanges: prevRange,
            dimensions: [{ name: dimName }],
            metrics: [{ name: 'sessions' }, { name: 'totalUsers' }],
            dimensionFilter: buildInListDimFilter(dimName, vals, channelFilter),
            limit: 5000,
          });
        }
      }
    }

    // Execute in batches of up to 5 requests per :batchRunReports call (GA4 hard limit = 5/batch)
    const allReports = [];
    for (let i = 0; i < requestsBody.length; i += 5) {
      const slice = requestsBody.slice(i, i + 5);
      const reps = await runGa4BatchReports(accessToken, cleanPropId, slice);
      for (let j = 0; j < slice.length; j++) {
        allReports.push({ tag: requestsMeta[i + j], report: reps[j] || null });
      }
    }

    const curMap = new Map();
    const prevMap = new Map();
    const titleMap = new Map();
    const viewsMap = new Map();

    const mergeCurRow = (key, mv, hasViewsMetric) => {
      if (!key) return;
      const sessions = Number(mv[0]?.value || 0);
      const engagedSessions = Number(mv[1]?.value || 0);
      const totalUsers = Number(mv[2]?.value || 0);
      const engagementRatePct = Number(mv[3]?.value || 0) * 100;
      const durationSec = Number(mv[4]?.value || 0);
      const conversions = Number(mv[5]?.value || 0);
      const revenue = Number(mv[6]?.value || 0);
      const views = hasViewsMetric ? Number(mv[7]?.value || 0) : 0;

      let acc = curMap.get(key);
      if (!acc) {
        acc = {
          sessions: 0,
          engagedSessions: 0,
          totalUsers: 0,
          weightedEr: 0,
          totalDuration: 0,
          conversions: 0,
          revenue: 0,
          views: 0,
          hasDirectViews: false,
        };
        curMap.set(key, acc);
      }
      acc.sessions += sessions;
      acc.engagedSessions += engagedSessions;
      acc.totalUsers += totalUsers;
      acc.weightedEr += engagementRatePct * sessions;
      acc.totalDuration += durationSec;
      acc.conversions += conversions;
      acc.revenue += revenue;
      if (hasViewsMetric) {
        acc.views += views;
        acc.hasDirectViews = true;
      }
    };

    for (const item of allReports) {
      const rows = item.report?.rows || [];
      if (item.tag === 'cur_base' || item.tag === 'cur_query') {
        const hasViews = mode === 'page_path';
        for (const r of rows) {
          const rawVal = String(r.dimensionValues?.[0]?.value || '').trim();
          const normKey = normalizeCanonicalFunnelPath(rawVal).toLowerCase();
          mergeCurRow(normKey, r.metricValues || [], hasViews);
        }
      } else if (item.tag === 'prev_base' || item.tag === 'prev_query') {
        for (const r of rows) {
          const rawVal = String(r.dimensionValues?.[0]?.value || '').trim();
          const normKey = normalizeCanonicalFunnelPath(rawVal).toLowerCase();
          if (!normKey) continue;
          const prevAcc = prevMap.get(normKey) || { sessions: 0, totalUsers: 0 };
          prevAcc.sessions += Number(r.metricValues?.[0]?.value || 0);
          prevAcc.totalUsers += Number(r.metricValues?.[1]?.value || 0);
          prevMap.set(normKey, prevAcc);
        }
      } else if (item.tag === 'title_views') {
        for (const r of rows) {
          const rawPath = String(r.dimensionValues?.[0]?.value || '').trim();
          const pTitle = String(r.dimensionValues?.[1]?.value || '').trim();
          const v = Number(r.metricValues?.[0]?.value || 0);
          const normKey = normalizeCanonicalFunnelPath(rawPath).toLowerCase();
          if (!normKey) continue;
          if (pTitle && pTitle !== '(not set)' && !titleMap.has(normKey)) {
            titleMap.set(normKey, pTitle);
          }
          viewsMap.set(normKey, (viewsMap.get(normKey) || 0) + v);
        }
      }
    }

    let matchedUrls = 0;
    let hasAnyRevenue = false;
    let sumSessions = 0;
    let sumPrevSessions = 0;
    let sumEngagedSessions = 0;
    let sumUsers = 0;
    let sumViews = 0;
    let sumWeightedEr = 0;
    let sumTotalDur = 0;
    let sumConversions = 0;
    let sumRevenue = 0;

    const rows = parsed.entries.map((entry) => {
      const cur = curMap.get(entry.matchKey) || null;
      const prev = comparePrevious ? prevMap.get(entry.matchKey) || null : null;

      const sessions = cur ? cur.sessions : 0;
      const engagedSessions = cur ? cur.engagedSessions : 0;
      const totalUsers = cur ? cur.totalUsers : 0;
      const views = cur?.hasDirectViews ? cur.views : viewsMap.get(entry.matchKeyNoQuery) ?? 0;
      const engagementRate = sessions > 0 ? round1(cur.weightedEr / sessions) : 0;
      const bounceRate = sessions > 0 ? round1(Math.max(0, 100 - engagementRate)) : 0;
      const avgEngagementSec = sessions > 0 ? Math.round(cur.totalDuration / sessions) : 0;
      const conversions = cur ? round1(cur.conversions) : 0;
      const convRate = sessions > 0 ? round2((conversions / sessions) * 100) : 0;
      const revenue = cur ? round2(cur.revenue) : 0;
      const pageTitle = titleMap.get(entry.matchKeyNoQuery) || '';
      const hasData = Boolean(sessions > 0 || views > 0 || totalUsers > 0);

      const prevSessions = comparePrevious ? (prev ? prev.sessions : 0) : null;
      const sessionsDelta = comparePrevious ? sessions - prevSessions : null;
      const sessionsDeltaPct = comparePrevious
        ? prevSessions > 0
          ? Math.round(((sessions - prevSessions) / prevSessions) * 100)
          : sessions > 0
            ? 100
            : 0
        : null;

      if (hasData) matchedUrls++;
      if (revenue > 0) hasAnyRevenue = true;

      sumSessions += sessions;
      if (comparePrevious) sumPrevSessions += prevSessions || 0;
      sumEngagedSessions += engagedSessions;
      sumUsers += totalUsers;
      sumViews += views;
      sumWeightedEr += cur ? cur.weightedEr : 0;
      sumTotalDur += cur ? cur.totalDuration : 0;
      sumConversions += conversions;
      sumRevenue += revenue;

      return {
        index: entry.index,
        inputUrl: entry.inputUrl,
        path: entry.path,
        fullUrl: entry.fullUrl,
        pageTitle,
        hasData,
        sessions,
        prevSessions,
        sessionsDelta,
        sessionsDeltaPct,
        engagedSessions,
        totalUsers,
        views,
        viewsPerSession: sessions > 0 ? round2(views / sessions) : 0,
        engagementRate,
        bounceRate,
        avgEngagementSec,
        conversions,
        convRate,
        revenue,
      };
    });

    const summary = {
      totalUrls: rows.length,
      matchedUrls,
      zeroUrls: rows.length - matchedUrls,
      duplicateRemoved: parsed.duplicateCount,
      sessions: sumSessions,
      prevSessions: comparePrevious ? sumPrevSessions : null,
      sessionsDelta: comparePrevious ? sumSessions - sumPrevSessions : null,
      sessionsDeltaPct: comparePrevious
        ? sumPrevSessions > 0
          ? Math.round(((sumSessions - sumPrevSessions) / sumPrevSessions) * 100)
          : sumSessions > 0
            ? 100
            : 0
        : null,
      engagedSessions: sumEngagedSessions,
      totalUsers: sumUsers,
      views: sumViews,
      viewsPerSession: sumSessions > 0 ? round2(sumViews / sumSessions) : 0,
      engagementRate: sumSessions > 0 ? round1(sumWeightedEr / sumSessions) : 0,
      bounceRate: sumSessions > 0 ? round1(Math.max(0, 100 - round1(sumWeightedEr / sumSessions))) : 0,
      avgEngagementSec: sumSessions > 0 ? Math.round(sumTotalDur / sumSessions) : 0,
      conversions: round1(sumConversions),
      convRate: sumSessions > 0 ? round2((sumConversions / sumSessions) * 100) : 0,
      revenue: round2(sumRevenue),
    };

    const payload = {
      accountId: account.id,
      accountEmail: account.email,
      propertyId: cleanPropId,
      propertyName,
      urlMode: mode,
      channelScope: scope,
      ranges,
      comparePrevious: Boolean(comparePrevious),
      hasAnyRevenue,
      summary,
      rows,
      checkedAt: Date.now(),
    };

    setCachedAnalyticsReport(cacheKey, 'ga4_url_list', payload);
    setHotGa4Cache(cacheKey, payload, payload.checkedAt);
    return {
      ...payload,
      fromCache: false,
      cacheTier: 'live',
      elapsedMs: Date.now() - tStart,
    };
  });
}

/**
 * Full-Funnel Bulk URL Lookup (GSC × GA4 in Parallel):
 * Runs `lookupGscUrlList` and `lookupGa4UrlList` concurrently on the EXACT same resolved date range
 * and joins row-by-row on exact pasted URL index (#1 -> #N).
 */
export async function lookupFullFunnelUrlList({
  accountId = '',
  propertyId = '',
  gscSiteCombo = '',
  urls = [],
  urlMode = 'landing_page',
  channelScope = 'organic',
  days = 28,
  preset = '',
  startDate = '',
  endDate = '',
  comparePrevious = true,
  bypassCache = false,
} = {}) {
  const tStart = Date.now();
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  if (!cleanPropId) {
    throw new Error('Vui lòng chọn GA4 Property trước khi tra cứu Toàn Phễu theo List URL.');
  }

  const ga4Accounts = listGoogleOAuthAccounts('ga4', { includeTokens: false });
  const ga4Acc =
    (accountId && ga4Accounts.find((a) => a.id === accountId)) ||
    ga4Accounts.find((a) => a.isPrimary) ||
    ga4Accounts[0];
  const propMeta = (ga4Acc?.resources || []).find((p) => p.propertyId === cleanPropId);
  const propertyHint = `${propMeta?.displayName || ''} ${propMeta?.accountName || ''}`;

  const matchedGsc = resolveMatchedGscSiteForHint({ gscSiteCombo, domainHint: propertyHint });
  if (!matchedGsc) {
    throw new Error(
      'Chưa tìm thấy tài sản Google Search Console để ghép Toàn Phễu. Hãy kết nối Gmail bên mục Search Console (GSC) trước!'
    );
  }

  // Align exact date range across BOTH GSC and GA4 so periods match 100%
  const ranges = resolveGa4DateRanges({ days, preset, startDate, endDate });

  const [gscRes, ga4Res] = await Promise.all([
    lookupGscUrlList({
      accountId: matchedGsc.accountId,
      siteUrl: matchedGsc.siteUrl,
      urls,
      startDate: ranges.startDate,
      endDate: ranges.endDate,
      comparePrevious,
      bypassCache,
    }),
    lookupGa4UrlList({
      accountId: ga4Acc?.id || accountId,
      propertyId: cleanPropId,
      urls,
      urlMode,
      channelScope,
      startDate: ranges.startDate,
      endDate: ranges.endDate,
      comparePrevious,
      bypassCache,
    }),
  ]);

  let matchedBothUrls = 0;
  let gscMatchedUrls = 0;
  let ga4MatchedUrls = 0;
  let bothZeroUrls = 0;

  const rows = (gscRes.rows || []).map((gr, idx) => {
    const ar = ga4Res.rows?.[idx] || {};
    const hasGsc = Boolean(gr.hasData);
    const hasGa4 = Boolean(ar.hasData);
    if (hasGsc) gscMatchedUrls++;
    if (hasGa4) ga4MatchedUrls++;
    if (hasGsc && hasGa4) matchedBothUrls++;
    if (!hasGsc && !hasGa4) bothZeroUrls++;

    const gscClicks = Number(gr.clicks || 0);
    const ga4Sessions = Number(ar.sessions || 0);
    const clickToSessionPct = gscClicks >= 1 ? round1((ga4Sessions / gscClicks) * 100) : null;

    return {
      index: idx,
      inputUrl: gr.inputUrl || ar.inputUrl || '',
      fullUrl: gr.url || ar.fullUrl || gr.path || '/',
      path: gr.path || ar.path || '/',
      pageTitle: ar.pageTitle || '',
      hasGsc,
      hasGa4,
      hasAnyData: hasGsc || hasGa4,
      gscClicks,
      gscPrevClicks: gr.prevClicks ?? null,
      gscClicksDelta: gr.clicksDelta ?? null,
      gscClicksDeltaPct: gr.clicksDeltaPct ?? null,
      gscImpressions: Number(gr.impressions || 0),
      gscCtr: Number(gr.ctr || 0),
      gscPosition: Number(gr.position || 0),
      gscPositionDelta: gr.positionDelta ?? null,
      ga4Sessions,
      ga4PrevSessions: ar.prevSessions ?? null,
      ga4SessionsDelta: ar.sessionsDelta ?? null,
      ga4SessionsDeltaPct: ar.sessionsDeltaPct ?? null,
      ga4Users: Number(ar.totalUsers || 0),
      ga4Views: Number(ar.views || 0),
      engagementRate: Number(ar.engagementRate || 0),
      bounceRate: Number(ar.bounceRate || 0),
      avgEngagementSec: Number(ar.avgEngagementSec || 0),
      conversions: Number(ar.conversions || 0),
      convRate: Number(ar.convRate || 0),
      revenue: Number(ar.revenue || 0),
      clickToSessionPct,
    };
  });

  const gSum = gscRes.summary || {};
  const aSum = ga4Res.summary || {};

  return {
    propertyId: cleanPropId,
    propertyName: ga4Res.propertyName,
    gscAccountId: matchedGsc.accountId,
    gscSiteUrl: matchedGsc.siteUrl,
    gscCleanDomain: matchedGsc.cleanDomain,
    urlMode: ga4Res.urlMode,
    channelScope: ga4Res.channelScope,
    ranges,
    comparePrevious: Boolean(comparePrevious),
    hasAnyRevenue: Boolean(ga4Res.hasAnyRevenue),
    fromCache: Boolean(gscRes.fromCache && ga4Res.fromCache),
    elapsedMs: Date.now() - tStart,
    summary: {
      totalUrls: rows.length,
      matchedBothUrls,
      gscMatchedUrls,
      ga4MatchedUrls,
      bothZeroUrls,
      duplicateRemoved: gSum.duplicateRemoved || 0,
      gscClicks: gSum.clicks || 0,
      gscPrevClicks: gSum.prevClicks ?? null,
      gscClicksDelta: gSum.clicksDelta ?? null,
      gscClicksDeltaPct: gSum.clicksDeltaPct ?? null,
      gscImpressions: gSum.impressions || 0,
      gscCtr: gSum.ctr || 0,
      gscAvgPosition: gSum.avgPosition || 0,
      ga4Sessions: aSum.sessions || 0,
      ga4PrevSessions: aSum.prevSessions ?? null,
      ga4SessionsDelta: aSum.sessionsDelta ?? null,
      ga4SessionsDeltaPct: aSum.sessionsDeltaPct ?? null,
      ga4Users: aSum.totalUsers || 0,
      ga4Views: aSum.views || 0,
      clickToSessionPct: (gSum.clicks || 0) > 0 ? round1(((aSum.sessions || 0) / gSum.clicks) * 100) : null,
      engagementRate: aSum.engagementRate || 0,
      avgEngagementSec: aSum.avgEngagementSec || 0,
      conversions: aSum.conversions || 0,
      convRate: aSum.convRate || 0,
      revenue: aSum.revenue || 0,
    },
    rows,
    checkedAt: Date.now(),
  };
}

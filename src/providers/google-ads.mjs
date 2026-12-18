import { readEnv, readTokens, saveTokens } from '../config.mjs';
import { getCachedMetricsBatch, setCachedMetricsBatch } from '../db.mjs';

const CANDIDATE_VERSIONS = ['v26', 'v25', 'v24', 'v23', 'v22', 'v21', 'v20'];
let cachedApiVersion = null;

export function getGoogleAdsStatus() {
  const env = readEnv();
  const tokens = readTokens();
  const refreshToken = tokens?.refresh_token || env.GOOGLE_REFRESH_TOKEN || '';
  return {
    hasClientCredentials: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    hasRefreshToken: Boolean(refreshToken),
    customerId: env.GOOGLE_ADS_CUSTOMER_ID || '',
    loginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '',
    ready: Boolean(
      env.GOOGLE_CLIENT_ID &&
      env.GOOGLE_CLIENT_SECRET &&
      refreshToken &&
      env.GOOGLE_ADS_CUSTOMER_ID
    ),
  };
}

export async function getValidAccessToken() {
  const env = readEnv();
  const tokens = readTokens() || {};
  const now = Date.now();

  if (tokens.access_token && tokens.expiry_date && tokens.expiry_date - now > 60_000) {
    return tokens.access_token;
  }

  const refreshToken = tokens.refresh_token || env.GOOGLE_REFRESH_TOKEN;
  if (!refreshToken) {
    throw new Error('Chưa kết nối tài khoản Google Ads. Vui lòng vào mục Cài đặt API để đăng nhập OAuth.');
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Thiếu GOOGLE_CLIENT_ID hoặc GOOGLE_CLIENT_SECRET trong file .env.');
  }

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(`Không thể gia hạn Google OAuth Token: ${data.error_description || JSON.stringify(data)}`);
  }

  const saved = saveTokens({
    access_token: data.access_token,
    refresh_token: refreshToken,
    expiry_date: Date.now() + (data.expires_in || 3500) * 1000,
  });
  return saved.access_token;
}

function buildAdsHeaders(accessToken, loginCustomerId) {
  const env = readEnv();
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  if (env.GOOGLE_ADS_DEVELOPER_TOKEN) {
    headers['developer-token'] = env.GOOGLE_ADS_DEVELOPER_TOKEN;
  }
  if (loginCustomerId) {
    headers['login-customer-id'] = String(loginCustomerId).replace(/\D/g, '');
  }
  return headers;
}

export async function resolveApiVersion(accessToken) {
  if (cachedApiVersion) return cachedApiVersion;
  for (const ver of CANDIDATE_VERSIONS) {
    const resp = await fetch(`https://googleads.googleapis.com/${ver}/customers:listAccessibleCustomers`, {
      method: 'GET',
      headers: buildAdsHeaders(accessToken),
    });
    const ct = resp.headers.get('content-type') || '';
    if (resp.status === 404 && !ct.includes('application/json')) continue;
    cachedApiVersion = ver;
    return ver;
  }
  throw new Error('Không tìm thấy phiên bản Google Ads REST API khả dụng.');
}

export async function listGoogleAdsAccounts() {
  const accessToken = await getValidAccessToken();
  const ver = await resolveApiVersion(accessToken);

  const listResp = await fetch(
    `https://googleads.googleapis.com/${ver}/customers:listAccessibleCustomers`,
    { method: 'GET', headers: buildAdsHeaders(accessToken) }
  );
  const listData = await listResp.json();
  if (!listResp.ok) {
    throw new Error(listData.error?.message || JSON.stringify(listData));
  }

  const topIds = (listData.resourceNames || [])
    .map((r) => r.replace('customers/', '').trim())
    .filter(Boolean);

  const accounts = [];
  for (const rootId of topIds) {
    const query = `
      SELECT
        customer_client.id,
        customer_client.descriptive_name,
        customer_client.manager,
        customer_client.currency_code,
        customer_client.status,
        customer_client.test_account
      FROM customer_client
    `;
    try {
      const searchResp = await fetch(
        `https://googleads.googleapis.com/${ver}/customers/${rootId}/googleAds:search`,
        {
          method: 'POST',
          headers: buildAdsHeaders(accessToken, rootId),
          body: JSON.stringify({ query }),
        }
      );
      const searchData = await searchResp.json();
      if (searchResp.ok && Array.isArray(searchData.results)) {
        for (const row of searchData.results) {
          const cc = row.customerClient || {};
          const cid = String(cc.id || rootId);
          accounts.push({
            customerId: cid,
            loginCustomerId: rootId,
            name: cc.descriptiveName || `Account ${cid}`,
            isManager: Boolean(cc.manager),
            isTest: Boolean(cc.testAccount),
            currency: cc.currencyCode || '',
            status: cc.status || 'UNKNOWN',
          });
        }
      } else {
        accounts.push({
          customerId: rootId,
          loginCustomerId: rootId,
          name: `Account ${rootId}`,
          isManager: false,
          isTest: false,
          currency: '',
          status: 'ACCESSIBLE',
        });
      }
    } catch {
      // Ignore inaccessible individual account
    }
  }

  const dedup = new Map();
  for (const acc of accounts) {
    const key = `${acc.customerId}:${acc.loginCustomerId}`;
    if (!dedup.has(key)) dedup.set(key, acc);
  }

  return {
    apiVersion: ver,
    accounts: Array.from(dedup.values()).sort((a, b) => {
      if (a.isManager !== b.isManager) return Number(a.isManager) - Number(b.isManager);
      const aEn = a.status === 'ENABLED' ? 0 : 1;
      const bEn = b.status === 'ENABLED' ? 0 : 1;
      return aEn - bEn;
    }),
  };
}

const MONTH_TO_NUM = {
  JANUARY: 1, FEBRUARY: 2, MARCH: 3, APRIL: 4, MAY: 5, JUNE: 6,
  JULY: 7, AUGUST: 8, SEPTEMBER: 9, OCTOBER: 10, NOVEMBER: 11, DECEMBER: 12,
};

function parseMetricsObject(keywordText, m = {}, source = 'google_ads', targetMonths = 12, extra = {}) {
  const allMonthly = (m.monthlySearchVolumes || [])
    .map((mv) => {
      const mNum = MONTH_TO_NUM[String(mv.month || '').toUpperCase()] || 0;
      const yr = Number(mv.year || 0);
      return {
        month: mv.month || '',
        monthNum: mNum,
        year: yr,
        label: mNum && yr ? `T${mNum}/${yr}` : `${(mv.month || '').slice(0, 3)}/${yr || ''}`,
        searches: mv.monthlySearches != null ? Number(mv.monthlySearches) : 0,
      };
    })
    .sort((a, b) => a.year * 12 + a.monthNum - (b.year * 12 + b.monthNum));

  // Extract exact Year-over-Year (YoY) baseline month (same month 1 year prior to latest finalized month)
  let yoyBaseSearches = null;
  let yoyBaseLabel = null;
  if (allMonthly.length > 0) {
    const latest = allMonthly[allMonthly.length - 1];
    if (latest.year > 0 && latest.monthNum > 0) {
      const anchor = allMonthly.find(
        (x) => x.year === latest.year - 1 && x.monthNum === latest.monthNum
      );
      if (anchor) {
        yoyBaseSearches = anchor.searches;
        yoyBaseLabel = anchor.label;
      }
    }
  }

  const cap = Math.max(12, Number(targetMonths) || 12);
  const sliced = allMonthly.length > cap ? allMonthly.slice(-cap) : allMonthly;
  const monthly = sliced.map(({ month, year, label, searches }) => ({
    month,
    year,
    label,
    searches,
  }));

  const cleanKw = String(keywordText || '').trim().toLowerCase();
  const closeVariants = Array.isArray(extra.closeVariants)
    ? extra.closeVariants
        .map((v) => String(v || '').trim().toLowerCase())
        .filter((v) => v && v !== cleanKw)
        .slice(0, 20)
    : undefined;

  return {
    keyword: cleanKw,
    source,
    avgMonthlySearches: m.avgMonthlySearches != null ? Number(m.avgMonthlySearches) : 0,
    competition: m.competition || 'UNSPECIFIED',
    competitionIndex: m.competitionIndex != null ? Number(m.competitionIndex) : null,
    lowBid: m.lowTopOfPageBidMicros != null ? Math.round(Number(m.lowTopOfPageBidMicros) / 1_000_000) : null,
    highBid: m.highTopOfPageBidMicros != null ? Math.round(Number(m.highTopOfPageBidMicros) / 1_000_000) : null,
    avgCpc: m.averageCpcMicros != null ? Math.round(Number(m.averageCpcMicros) / 1_000_000) : null,
    yoyBaseSearches,
    yoyBaseLabel,
    ...(closeVariants && closeVariants.length > 0 ? { closeVariants } : {}),
    monthly,
  };
}

function parseDeviceBreakdown(agg = null) {
  const list = agg?.deviceSearches;
  if (!Array.isArray(list) || list.length === 0) return null;
  let mobile = 0;
  let desktop = 0;
  let tablet = 0;
  let other = 0;

  for (const item of list) {
    const count = Math.max(0, Number(item.searchCount ?? item.searches ?? 0));
    const dev = String(item.device || '').toUpperCase();
    if (dev === 'MOBILE') mobile += count;
    else if (dev === 'DESKTOP') desktop += count;
    else if (dev === 'TABLET') tablet += count;
    else other += count;
  }

  const total = mobile + desktop + tablet + other;
  if (total <= 0) return null;

  return {
    mobile,
    desktop,
    tablet,
    other,
    total,
    mobilePct: Number(((mobile / total) * 100).toFixed(1)),
    desktopPct: Number(((desktop / total) * 100).toFixed(1)),
    tabletPct: Number(((tablet / total) * 100).toFixed(1)),
    otherPct: Number(((other / total) * 100).toFixed(1)),
  };
}

function mergeDeviceBreakdowns(breakdowns = []) {
  const valid = breakdowns.filter((b) => b && b.total > 0);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  let mobile = 0;
  let desktop = 0;
  let tablet = 0;
  let other = 0;
  for (const b of valid) {
    mobile += Number(b.mobile || 0);
    desktop += Number(b.desktop || 0);
    tablet += Number(b.tablet || 0);
    other += Number(b.other || 0);
  }
  const total = mobile + desktop + tablet + other;
  if (total <= 0) return null;
  return {
    mobile,
    desktop,
    tablet,
    other,
    total,
    mobilePct: Number(((mobile / total) * 100).toFixed(1)),
    desktopPct: Number(((desktop / total) * 100).toFixed(1)),
    tabletPct: Number(((tablet / total) * 100).toFixed(1)),
    otherPct: Number(((other / total) * 100).toFixed(1)),
  };
}

const MONTH_ENUMS = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];

function buildHistoricalOptions(spanMonths = 12, endLag = 2, forceNoRange = false) {
  if (forceNoRange) {
    return { includeAverageCpc: true };
  }
  const months = Math.min(Math.max(Number(spanMonths) || 12, 12), 48);
  const now = new Date();
  const curAbs = now.getFullYear() * 12 + now.getMonth();
  const endAbs = curAbs - endLag;
  const startAbs = endAbs - (months - 1);

  return {
    includeAverageCpc: true,
    yearMonthRange: {
      start: {
        year: Math.floor(startAbs / 12),
        month: MONTH_ENUMS[((startAbs % 12) + 12) % 12],
      },
      end: {
        year: Math.floor(endAbs / 12),
        month: MONTH_ENUMS[((endAbs % 12) + 12) % 12],
      },
    },
  };
}

async function callAdsWithRangeFallback(url, headers, basePayload, historyMonths = 12) {
  const months = Math.min(Math.max(Number(historyMonths) || 12, 12), 48);
  // Request +2 anchor months (e.g. 14 months for 12T) in the same single API operation so that even
  // during the first 1-10 days of a month (when Google silently drops an unfinalized end month with HTTP 200),
  // at least 13 finalized months are returned and YoY Change (%) stays 100% exact year-round.
  const fetchSpan = Math.min(48, months + 2);

  const candidates =
    months <= 12
      ? [
          { endLag: 1, span: 14 },
          { endLag: 2, span: 14 },
          { endLag: 2, span: 13 },
          { forceNoRange: true },
        ]
      : [
          { endLag: 1, span: fetchSpan },
          { endLag: 2, span: fetchSpan },
          { endLag: 2, span: Math.min(fetchSpan, 47) },
          { endLag: 2, span: Math.min(fetchSpan, 46) },
        ];

  const triedKeys = new Set();
  let lastResult = null;
  for (const cand of candidates) {
    const key = cand.forceNoRange ? 'default_12' : `${cand.endLag}:${cand.span}`;
    if (triedKeys.has(key)) continue;
    triedKeys.add(key);

    const histOpts = buildHistoricalOptions(cand.span, cand.endLag, Boolean(cand.forceNoRange));
    const payload = {
      ...basePayload,
      historicalMetricsOptions: histOpts,
    };
    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
    const data = await resp.json();
    lastResult = { resp, data, appliedRange: histOpts.yearMonthRange || null };
    if (resp.ok) return lastResult;
    // Only retry on 400 invalid date range errors
    if (resp.status !== 400) return lastResult;
  }
  return lastResult;
}

function getAccountPair(overrideCustomerId, overrideLoginId) {
  const env = readEnv();
  const customerId = String(overrideCustomerId || env.GOOGLE_ADS_CUSTOMER_ID || '').replace(/\D/g, '');
  const loginCustomerId = String(
    overrideLoginId || env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || customerId
  ).replace(/\D/g, '');
  if (!customerId) {
    throw new Error('Chưa cấu hình Customer ID tài khoản con Google Ads trong mục Cài đặt.');
  }
  return { customerId, loginCustomerId };
}

export async function discoverKeywordIdeas({
  keywords = [],
  pageUrl = '',
  locationId = '2704',
  languageId = '1040',
  pageSize = 300,
  historyMonths = 12,
  customerId,
  loginCustomerId,
}) {
  const cleanKeywords = keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 20);
  const cleanUrl = String(pageUrl || '').trim();
  if (cleanKeywords.length === 0 && !cleanUrl) {
    throw new Error('Vui lòng nhập ít nhất 1 từ khóa hạt giống hoặc 1 URL trang đích.');
  }

  const acc = getAccountPair(customerId, loginCustomerId);
  const accessToken = await getValidAccessToken();
  const ver = await resolveApiVersion(accessToken);

  const payload = {
    language: `languageConstants/${languageId}`,
    geoTargetConstants: [`geoTargetConstants/${locationId}`],
    keywordPlanNetwork: 'GOOGLE_SEARCH',
    includeAdultKeywords: true,
    pageSize: Math.min(Math.max(Number(pageSize) || 350, 20), 10000),
    aggregateMetrics: {
      aggregateMetricTypes: ['DEVICE'],
    },
  };

  if (cleanKeywords.length > 0 && cleanUrl) {
    payload.keywordAndUrlSeed = { keywords: cleanKeywords, url: cleanUrl };
  } else if (cleanKeywords.length > 0) {
    payload.keywordSeed = { keywords: cleanKeywords };
  } else {
    payload.urlSeed = { url: cleanUrl };
  }

  const { resp, data, appliedRange } = await callAdsWithRangeFallback(
    `https://googleads.googleapis.com/${ver}/customers/${acc.customerId}:generateKeywordIdeas`,
    buildAdsHeaders(accessToken, acc.loginCustomerId),
    payload,
    historyMonths
  );
  if (!resp.ok) {
    const msg = data.error?.details?.[0]?.errors?.[0]?.message || data.error?.message || JSON.stringify(data);
    throw new Error(`Google Ads API lỗi (${resp.status}): ${msg}`);
  }

  const items = (data.results || [])
    .map((r) =>
      parseMetricsObject(r.text, r.keywordIdeaMetrics || {}, 'google_ads_idea', historyMonths, {
        closeVariants: r.closeVariants,
      })
    )
    .filter((r) => r.keyword);

  const returnedMonths = items.find((it) => it.monthly?.length)?.monthly?.length || 0;
  const deviceBreakdown = parseDeviceBreakdown(data.aggregateMetricResults);
  setCachedMetricsBatch(items, locationId, languageId, historyMonths);
  return { apiVersion: ver, count: items.length, returnedMonths, appliedRange, deviceBreakdown, items };
}

export async function fetchHistoricalMetrics({
  keywords = [],
  locationId = '2704',
  languageId = '1040',
  historyMonths = 12,
  bypassCache = false,
  sourceLabel = 'bulk_lookup',
  customerId,
  loginCustomerId,
}) {
  const uniqueKws = Array.from(
    new Set(
      keywords
        .map((k) => String(k || '').trim().toLowerCase())
        .filter((k) => k.length > 0 && k.length <= 80)
    )
  );
  if (uniqueKws.length === 0) return { items: [], fromCache: 0, fromApi: 0 };

  let hits = new Map();
  let misses = uniqueKws;
  if (!bypassCache) {
    const cacheCheck = getCachedMetricsBatch(uniqueKws, locationId, languageId, historyMonths);
    hits = cacheCheck.hits;
    misses = cacheCheck.misses;
  }

  const fetchedItems = [];
  const chunkDeviceBreakdowns = [];
  if (misses.length > 0) {
    const acc = getAccountPair(customerId, loginCustomerId);
    const accessToken = await getValidAccessToken();
    const ver = await resolveApiVersion(accessToken);

    // Google Ads generateKeywordHistoricalMetrics accepts up to 10,000 keywords/call (1 operation);
    // 2,500/call processes ~2,600 keywords in 1-2 requests (~3s) with automatic 750-keyword split fallback on HTTP 400
    const BATCH_SIZE = 2500;
    const runSingleMetricsChunk = async (chunk) => {
      const basePayload = {
        keywords: chunk,
        language: `languageConstants/${languageId}`,
        geoTargetConstants: [`geoTargetConstants/${locationId}`],
        keywordPlanNetwork: 'GOOGLE_SEARCH',
        includeAdultKeywords: true,
        aggregateMetrics: {
          aggregateMetricTypes: ['DEVICE'],
        },
      };
      return callAdsWithRangeFallback(
        `https://googleads.googleapis.com/${ver}/customers/${acc.customerId}:generateKeywordHistoricalMetrics`,
        buildAdsHeaders(accessToken, acc.loginCustomerId),
        basePayload,
        historyMonths
      );
    };

    const ingestApiResponseChunk = (chunk, data) => {
      const devBd = parseDeviceBreakdown(data.aggregateMetricResults);
      if (devBd) chunkDeviceBreakdowns.push(devBd);

      const returnedByKw = new Map();
      for (const row of data.results || []) {
        const metricsObj = row.keywordMetrics || row.keywordIdeaMetrics || {};
        const primary = parseMetricsObject(row.text, metricsObj, sourceLabel, historyMonths, {
          closeVariants: row.closeVariants,
        });
        if (primary.keyword) {
          returnedByKw.set(primary.keyword, primary);
        }
        for (const variant of row.closeVariants || []) {
          const vKey = String(variant || '').trim().toLowerCase();
          if (vKey && !returnedByKw.has(vKey)) {
            returnedByKw.set(vKey, {
              ...parseMetricsObject(vKey, metricsObj, sourceLabel, historyMonths),
              closeVariantOf: primary.keyword,
            });
          }
        }
      }

      for (const kw of chunk) {
        const found = returnedByKw.get(kw) || {
          keyword: kw,
          source: sourceLabel,
          avgMonthlySearches: 0,
          competition: 'UNSPECIFIED',
          competitionIndex: null,
          lowBid: null,
          highBid: null,
          avgCpc: null,
          monthly: [],
        };
        fetchedItems.push(found);
      }
    };

    for (let i = 0; i < misses.length; i += BATCH_SIZE) {
      const chunk = misses.slice(i, i + BATCH_SIZE);
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 350));
      }

      const { resp, data } = await runSingleMetricsChunk(chunk);
      if (!resp.ok) {
        if (resp.status === 400 && chunk.length > 750) {
          const SUB_BATCH = 750;
          for (let j = 0; j < chunk.length; j += SUB_BATCH) {
            if (j > 0) await new Promise((r) => setTimeout(r, 300));
            const subChunk = chunk.slice(j, j + SUB_BATCH);
            const subRes = await runSingleMetricsChunk(subChunk);
            if (!subRes.resp.ok) {
              const msg =
                subRes.data.error?.details?.[0]?.errors?.[0]?.message ||
                subRes.data.error?.message ||
                JSON.stringify(subRes.data);
              throw new Error(`Google Ads Historical Metrics lỗi (${subRes.resp.status}): ${msg}`);
            }
            ingestApiResponseChunk(subChunk, subRes.data);
          }
          continue;
        }
        const msg = data.error?.details?.[0]?.errors?.[0]?.message || data.error?.message || JSON.stringify(data);
        throw new Error(`Google Ads Historical Metrics lỗi (${resp.status}): ${msg}`);
      }

      ingestApiResponseChunk(chunk, data);
    }

    setCachedMetricsBatch(fetchedItems, locationId, languageId, historyMonths);
  }

  const allMap = new Map();
  for (const [k, v] of hits.entries()) {
    allMap.set(k, { ...v, source: v.source || sourceLabel });
  }
  for (const item of fetchedItems) {
    allMap.set(item.keyword, item);
  }

  const ordered = uniqueKws.map((kw) => allMap.get(kw)).filter(Boolean);
  const returnedMonths = ordered.find((it) => it.monthly?.length)?.monthly?.length || 0;
  const deviceBreakdown = mergeDeviceBreakdowns(chunkDeviceBreakdowns);
  return {
    items: ordered,
    fromCache: hits.size,
    fromApi: fetchedItems.length,
    returnedMonths,
    deviceBreakdown,
  };
}

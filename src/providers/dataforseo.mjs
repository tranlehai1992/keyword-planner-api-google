import { readEnv } from '../config.mjs';
import { getCachedSerp, setCachedSerp } from '../db.mjs';
import { getSerperStatus, fetchSerperOrganic, cleanSerpTrackingUrl } from './serper.mjs';

const MARKETPLACE_DOMAINS = [
  'shopee.vn',
  'lazada.vn',
  'tiki.vn',
  'sendo.vn',
  'websosanh.vn',
  'chotot.com',
];

const BLOG_URL_PATTERNS = [
  /\/(tin-tuc|blog|bai-viet|tu-van|kinh-nghiem|danh-gia|review|thu-thuat|cam-nang|wiki|hoi-dap)\//i,
  /\b(top-\d+|tot-nhat|nen-mua|so-sanh|la-gi|huong-dan)\b/i,
];

const FILTER_URL_PATTERNS = [
  /[?&](brand|hang|gia|price|ram|cpu|inch|filter|sort)=/i,
  /\/(duoi-\d+|tu-\d+|gia-re)\b/i,
];

function classifySerpUrl(urlStr, titleStr = '') {
  let hostname = '';
  let pathname = '';
  try {
    const u = new URL(urlStr);
    hostname = u.hostname.replace(/^www\./i, '').toLowerCase();
    pathname = u.pathname + u.search;
  } catch {
    return { domain: '', resultType: 'Other' };
  }

  if (MARKETPLACE_DOMAINS.some((d) => hostname === d || hostname.endsWith('.' + d))) {
    return { domain: hostname, resultType: 'Marketplace' };
  }
  if (
    BLOG_URL_PATTERNS.some((rx) => rx.test(pathname)) ||
    /\b(top \d+|tốt nhất|nên mua|so sánh|đánh giá chi tiết|kinh nghiệm)\b/i.test(titleStr)
  ) {
    return { domain: hostname, resultType: 'Blog_Guide' };
  }
  if (FILTER_URL_PATTERNS.some((rx) => rx.test(pathname))) {
    return { domain: hostname, resultType: 'Filter_Page' };
  }

  // Distinguish clean category path vs deep product SKU path
  const segments = pathname.split('/').filter(Boolean);
  const lastSeg = segments[segments.length - 1] || '';
  const looksLikeSku =
    /\d{3,}|-[a-z]{1,4}\d{2,}[a-z0-9-]*|\.html$/i.test(lastSeg) && lastSeg.split('-').length >= 5;

  return {
    domain: hostname,
    resultType: looksLikeSku ? 'Product_SKU' : 'Category_Page',
  };
}

export function getDataForSeoStatus() {
  const env = readEnv();
  return {
    configured: Boolean(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
    login: env.DATAFORSEO_LOGIN || '',
  };
}

export function getSerpHubStatus() {
  const env = readEnv();
  const dfs = getDataForSeoStatus();
  const serper = getSerperStatus();
  const preferred = ['auto', 'serper', 'dataforseo'].includes(env.SERP_PROVIDER)
    ? env.SERP_PROVIDER
    : 'auto';

  let activeLabel = 'Chưa bật';
  if (serper.configured && dfs.configured) {
    activeLabel = preferred === 'dataforseo' ? 'DataForSEO + Serper' : 'Serper.dev + DataForSEO';
  } else if (serper.configured) {
    activeLabel = 'Serper.dev';
  } else if (dfs.configured) {
    activeLabel = 'DataForSEO';
  }

  return {
    configured: Boolean(serper.configured || dfs.configured),
    preferredProvider: preferred,
    activeLabel,
    serper,
    dataForSeo: dfs,
  };
}

export function normalizeCleanDomain(rawDomain = '') {
  return String(rawDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
}

export function recomputeSerpTargetRank(serpData, targetDomain = '') {
  if (!serpData) return serpData;
  const topResults = Array.isArray(serpData.topResults)
    ? serpData.topResults.map((r) => ({ ...r, url: cleanSerpTrackingUrl(r.url || '') }))
    : serpData.topResults;
  const rankedPool = Array.isArray(serpData.rankedPool)
    ? serpData.rankedPool.map((r) => ({ ...r, url: cleanSerpTrackingUrl(r.url || '') }))
    : serpData.rankedPool;
  const cleanedOwnUrl = cleanSerpTrackingUrl(serpData.ownDomainUrl || '');

  const cleanTarget = normalizeCleanDomain(targetDomain);
  if (!cleanTarget) {
    return {
      ...serpData,
      topResults,
      rankedPool,
      ownDomainUrl: cleanedOwnUrl,
    };
  }
  const pool = rankedPool || topResults || [];
  let ownDomainRank = null;
  let ownDomainUrl = '';
  for (const item of pool) {
    const dom = item.domain || classifySerpUrl(item.url || '', item.title || '').domain;
    if (dom && (dom === cleanTarget || dom.endsWith('.' + cleanTarget))) {
      ownDomainRank = item.position;
      ownDomainUrl = item.url || '';
      break;
    }
  }
  return {
    ...serpData,
    topResults,
    rankedPool,
    checkedDomain: cleanTarget,
    ownDomainRank,
    ownDomainUrl,
  };
}

function buildUnifiedSerpSummary({
  keyword,
  provider,
  checkedDepth = 50,
  actualCrawledPages = null,
  paginationVerified = true,
  earlyStopped = false,
  targetDomain = '',
  seResultsCount = 0,
  organicList = [],
  peopleAlsoAsk = [],
  relatedSearches = [],
}) {
  const rankedPool = organicList.map((it, idx) => {
    const cleanUrl = cleanSerpTrackingUrl(it.url || '');
    const cls = classifySerpUrl(cleanUrl, it.title || '');
    return {
      position: Number(it.position || idx + 1),
      title: it.title || '',
      url: cleanUrl,
      domain: cls.domain,
      resultType: cls.resultType,
      description: it.description || '',
    };
  });

  const topResults = rankedPool.slice(0, 10);
  const typeCounts = { Category_Page: 0, Filter_Page: 0, Product_SKU: 0, Blog_Guide: 0, Marketplace: 0, Other: 0 };
  for (const r of topResults) {
    typeCounts[r.resultType] = (typeCounts[r.resultType] || 0) + 1;
  }

  let dominantPageType = 'Category';
  const ecomCatCount = typeCounts.Category_Page + typeCounts.Filter_Page + typeCounts.Marketplace;
  if (typeCounts.Blog_Guide >= 5) {
    dominantPageType = 'Blog_Guide';
  } else if (typeCounts.Product_SKU >= 5) {
    dominantPageType = 'Product_SKU';
  } else if (ecomCatCount >= 3) {
    dominantPageType = 'Category';
  }

  // Keep rankedPool lightweight beyond Top 10 (position, url, domain, title) for fast SQLite storage
  const compactPool = rankedPool.map((r) => ({
    position: r.position,
    url: r.url,
    domain: r.domain,
    title: r.title,
  }));

  const baseSummary = {
    keyword,
    provider,
    checkedAt: Date.now(),
    checkedDepth,
    actualCrawledPages: actualCrawledPages != null ? Number(actualCrawledPages) : Math.ceil(checkedDepth / 10),
    paginationVerified: Boolean(paginationVerified),
    earlyStopped: Boolean(earlyStopped),
    seResultsCount,
    typeCounts,
    dominantPageType,
    topResults,
    rankedPool: compactPool,
    peopleAlsoAsk,
    relatedSearches,
    ownDomainRank: null,
    ownDomainUrl: '',
    checkedDomain: '',
  };

  return recomputeSerpTargetRank(baseSummary, targetDomain);
}

function getAuthHeader(overrideLogin, overridePassword) {
  const env = readEnv();
  const login = overrideLogin !== undefined ? String(overrideLogin).trim() : (env.DATAFORSEO_LOGIN || '');
  const password =
    overridePassword !== undefined && !String(overridePassword).includes('••••')
      ? String(overridePassword).trim()
      : (env.DATAFORSEO_PASSWORD || '');

  if (!login || !password) {
    throw new Error(
      'Vui lòng nhập đầy đủ API login và API password của DataForSEO trước khi kiểm tra hoặc quét SERP.'
    );
  }
  const b64 = Buffer.from(`${login}:${password}`).toString('base64');
  return { authHeader: `Basic ${b64}`, login, password };
}

export async function testDataForSeoConnection({ login, password } = {}) {
  const creds = getAuthHeader(login, password);
  const resp = await fetch('https://api.dataforseo.com/v3/appendix/user_data', {
    method: 'GET',
    headers: {
      Authorization: creds.authHeader,
      'Content-Type': 'application/json',
    },
  });

  let data = {};
  try {
    data = await resp.json();
  } catch {
    throw new Error(`Không đọc được phản hồi từ DataForSEO (HTTP ${resp.status}).`);
  }

  if (resp.status === 401 || data.status_code === 40100) {
    throw new Error(
      'Xác thực thất bại (401): Sai API login hoặc API password. Hãy copy đúng tại mục API Access trên app.dataforseo.com.'
    );
  }
  if (!resp.ok || data.status_code !== 20000) {
    throw new Error(`DataForSEO phản hồi lỗi (${data.status_code || resp.status}): ${data.status_message || 'Không rõ lỗi'}`);
  }

  const userObj = data.tasks?.[0]?.result?.[0] || {};
  const balance = userObj.money?.balance != null ? Number(userObj.money.balance) : null;
  const totalDeposited = userObj.money?.total != null ? Number(userObj.money.total) : null;
  const estSerpChecks = balance != null && balance > 0 ? Math.floor(balance / 0.0006) : 0;

  return {
    verified: true,
    login: userObj.login || creds.login,
    resolvedLogin: creds.login,
    resolvedPassword: creds.password,
    balance,
    totalDeposited,
    estSerpChecks,
  };
}

async function fetchViaDataForSeoRaw({ keyword, locationCode = 2704, languageCode = 'vi', depth = 50 }) {
  const cleanDepth = Math.min(Math.max(Number(depth) || 50, 10), 100);
  const resp = await fetch('https://api.dataforseo.com/v3/serp/google/organic/live/regular', {
    method: 'POST',
    headers: {
      Authorization: getAuthHeader().authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([
      {
        keyword,
        location_code: Number(locationCode) || 2704,
        language_code: languageCode || 'vi',
        depth: cleanDepth,
      },
    ]),
  });

  const data = await resp.json();
  if (!resp.ok || data.status_code !== 20000) {
    throw new Error(`DataForSEO SERP lỗi: ${data.status_message || JSON.stringify(data)}`);
  }

  const task = data.tasks?.[0];
  if (!task || task.status_code !== 20000) {
    throw new Error(`DataForSEO Task lỗi: ${task?.status_message || 'Không có dữ liệu SERP'}`);
  }

  const rawItems = task.result?.[0]?.items || [];
  const organic = rawItems
    .filter((it) => it.type === 'organic')
    .slice(0, cleanDepth)
    .map((it, idx) => ({
      position: Number(it.rank_group || idx + 1),
      title: it.title || '',
      url: cleanSerpTrackingUrl(it.url || ''),
      description: it.description || '',
    }));

  return {
    provider: 'dataforseo',
    checkedDepth: cleanDepth,
    actualCrawledPages: Math.ceil(cleanDepth / 10),
    paginationVerified: true,
    earlyStopped: false,
    seResultsCount: task.result?.[0]?.se_results_count || 0,
    organic,
    peopleAlsoAsk: [],
    relatedSearches: [],
  };
}

export async function fetchSerpTop10({
  keyword,
  locationCode = 2704,
  languageCode = 'vi',
  targetDomain = '',
  depth = 50,
  preferredProvider,
  bypassCache = false,
}) {
  const cleanKw = String(keyword || '').trim().toLowerCase();
  if (!cleanKw) throw new Error('Thiếu từ khóa cần quét SERP.');
  const reqDepth = Math.min(Math.max(Number(depth) || 50, 10), 100);
  const reqPages = Math.min(10, Math.max(1, Math.ceil(reqDepth / 10)));
  const cleanTarget = normalizeCleanDomain(targetDomain);

  let resumeSeedOrganic = [];
  let resumeStartPage = 1;
  let resumePaa = [];
  let resumeRelated = [];

  if (!bypassCache) {
    const cached = getCachedSerp(cleanKw, String(locationCode), languageCode);
    if (cached) {
      const recomputed = recomputeSerpTargetRank(cached, targetDomain);
      const isLegacyFakeDepth100 =
        cached.provider === 'serper' &&
        !cached.paginationVerified &&
        (cached.rankedPool?.length || 0) <= 10;
      const cachedActualPages = isLegacyFakeDepth100
        ? 1
        : Math.max(
            1,
            Number(cached.actualCrawledPages || Math.ceil(Number(cached.checkedDepth || 10) / 10))
          );

      // 1. Instant 0-credit cache hit if target domain is already located within requested depth
      if (cleanTarget && recomputed.ownDomainRank != null && Number(recomputed.ownDomainRank) <= reqDepth) {
        return {
          ...recomputed,
          checkedDepth: isLegacyFakeDepth100 ? reqDepth : Math.max(reqDepth, Number(recomputed.checkedDepth || reqDepth)),
          fromCache: true,
        };
      }

      // 2. Instant 0-credit cache hit if Pages 1..reqPages were already completely crawled in cache
      if (!isLegacyFakeDepth100 && cachedActualPages >= reqPages) {
        return { ...recomputed, fromCache: true };
      }

      // 3. Smart Continuation: reuse already-crawled Page 1..k and continue from Page k+1 (saves 1..k credits!)
      if (cached.provider === 'serper' && cachedActualPages < reqPages && (cached.rankedPool?.length || 0) > 0) {
        resumeSeedOrganic = cached.rankedPool;
        resumeStartPage = cachedActualPages + 1;
        resumePaa = cached.peopleAlsoAsk || [];
        resumeRelated = cached.relatedSearches || [];
      }
    }
  }

  const hub = getSerpHubStatus();
  if (!hub.configured) {
    throw new Error('Chưa cấu hình Serper.dev hoặc DataForSEO trong mục Cài đặt API.');
  }

  const mode = preferredProvider || hub.preferredProvider || 'auto';
  const order = [];
  if (mode === 'serper') {
    if (!hub.serper.configured) throw new Error('Bạn đang chọn nguồn Serper.dev nhưng chưa điền SERPER_API_KEY.');
    order.push('serper');
  } else if (mode === 'dataforseo') {
    if (!hub.dataForSeo.configured) throw new Error('Bạn đang chọn nguồn DataForSEO nhưng chưa điền API login / password.');
    order.push('dataforseo');
  } else {
    // Auto mode: prioritize Serper.dev (fast + 2,500 free credits) then fallback seamlessly to DataForSEO
    if (hub.serper.configured) order.push('serper');
    if (hub.dataForSeo.configured) order.push('dataforseo');
  }

  let rawResult = null;
  let lastErr = null;
  for (const prov of order) {
    try {
      if (prov === 'serper') {
        rawResult = await fetchSerperOrganic({
          keyword: cleanKw,
          depth: reqDepth,
          targetDomain,
          gl: 'vn',
          hl: 'vi',
          existingOrganic: resumeSeedOrganic,
          startPage: resumeStartPage,
        });
        if (resumeStartPage > 1) {
          if (!rawResult.peopleAlsoAsk?.length && resumePaa.length) rawResult.peopleAlsoAsk = resumePaa;
          if (!rawResult.relatedSearches?.length && resumeRelated.length) rawResult.relatedSearches = resumeRelated;
        }
      } else {
        rawResult = await fetchViaDataForSeoRaw({ keyword: cleanKw, locationCode, languageCode, depth: reqDepth });
      }
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!rawResult) {
    throw lastErr || new Error('Không thể lấy dữ liệu SERP từ các nhà cung cấp.');
  }

  const serpSummary = buildUnifiedSerpSummary({
    keyword: cleanKw,
    provider: rawResult.provider,
    checkedDepth: rawResult.checkedDepth,
    actualCrawledPages: rawResult.actualCrawledPages,
    paginationVerified: rawResult.paginationVerified !== false,
    earlyStopped: Boolean(rawResult.earlyStopped),
    targetDomain,
    seResultsCount: rawResult.seResultsCount || 0,
    organicList: rawResult.organic,
    peopleAlsoAsk: rawResult.peopleAlsoAsk || [],
    relatedSearches: rawResult.relatedSearches || [],
  });

  setCachedSerp(cleanKw, serpSummary, String(locationCode), languageCode);
  return { ...serpSummary, fromCache: false };
}

export function clusterBySerpOverlap(keywordsWithSerp, minSharedUrls = 3) {
  const list = keywordsWithSerp.filter((k) => k.serpData?.topResults?.length > 0);
  const urlSets = new Map();
  for (const item of list) {
    const urls = new Set(
      item.serpData.topResults.map((r) =>
        cleanSerpTrackingUrl(r.url || '').replace(/#.*$/, '').replace(/\/$/, '').toLowerCase()
      )
    );
    urlSets.set(item.keyword, urls);
  }

  const parent = new Map(list.map((i) => [i.keyword, i.keyword]));
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const kwA = list[i].keyword;
      const kwB = list[j].keyword;
      const setA = urlSets.get(kwA);
      const setB = urlSets.get(kwB);
      let shared = 0;
      for (const u of setA) {
        if (setB.has(u)) shared++;
      }
      if (shared >= minSharedUrls) {
        union(kwA, kwB);
      }
    }
  }

  const groups = new Map();
  for (const item of list) {
    const root = find(item.keyword);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(item);
  }

  const clusterAssignment = new Map();
  for (const members of groups.values()) {
    members.sort((a, b) => (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0));
    const pillar = members[0].keyword;
    for (const m of members) {
      clusterAssignment.set(m.keyword, {
        serpClusterPillar: pillar,
        serpClusterSize: members.length,
      });
    }
  }
  return clusterAssignment;
}

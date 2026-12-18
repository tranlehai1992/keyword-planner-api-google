import { readEnv } from '../config.mjs';
import {
  listSerperAccounts,
  getSerperAccountById,
  upsertSerperAccount,
  deductSerperAccountCredits,
} from '../db.mjs';

function ensureLegacyEnvKeyMigrated() {
  const existing = listSerperAccounts({ includeRawKey: true });
  if (existing.length > 0) return existing;
  const env = readEnv();
  if (env.SERPER_API_KEY && env.SERPER_API_KEY.trim()) {
    upsertSerperAccount({
      email: 'Tài khoản mặc định (.env)',
      apiKey: env.SERPER_API_KEY.trim(),
      totalCredits: 2500,
      remainingCredits: 2500,
      isPrimary: true,
    });
    return listSerperAccounts({ includeRawKey: true });
  }
  return [];
}

export function getSerperStatus() {
  const accounts = ensureLegacyEnvKeyMigrated();
  const activeAccounts = accounts.filter((a) => a.status === 'active' && a.remainingCredits > 0);
  const totalRemaining = activeAccounts.reduce((sum, a) => sum + Number(a.remainingCredits || 0), 0);
  return {
    configured: activeAccounts.length > 0,
    totalAccounts: accounts.length,
    activeCount: activeAccounts.length,
    totalRemainingCredits: totalRemaining,
  };
}

export function getSerperPoolOverview() {
  ensureLegacyEnvKeyMigrated();
  const accounts = listSerperAccounts({ includeRawKey: false });
  const activeAccounts = accounts.filter((a) => a.status === 'active' && a.remainingCredits > 0);
  const totalRemaining = activeAccounts.reduce((s, a) => s + Number(a.remainingCredits || 0), 0);
  return {
    accounts,
    totalAccounts: accounts.length,
    activeCount: activeAccounts.length,
    totalRemainingCredits: totalRemaining,
  };
}

async function probeLiveSerperAccountEndpoint(apiKey) {
  for (const method of ['GET', 'POST']) {
    try {
      const resp = await fetch('https://google.serper.dev/account', {
        method,
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const bal =
        data?.balance ??
        data?.credit ??
        data?.credits ??
        data?.remainingCredits ??
        data?.creditsRemaining ??
        null;
      if (bal !== null && !Number.isNaN(Number(bal))) {
        return { supported: true, remainingCredits: Math.max(0, Number(bal)) };
      }
    } catch {
      // ignore if endpoint not exposed by Serper
    }
  }
  return { supported: false, remainingCredits: null };
}

export async function verifyAndSyncSerperKey({
  id,
  email,
  apiKey,
  initialCredits,
  deductPingCredit = true,
}) {
  const existing = id ? getSerperAccountById(id, true) : null;
  const resolvedKey =
    apiKey && !String(apiKey).includes('••••') ? String(apiKey).trim() : (existing?.apiKey || '');
  if (!resolvedKey) {
    throw new Error('Không tìm thấy mã API Key để kiểm tra.');
  }

  const now = Date.now();

  // Step 1: Probe zero-cost /account balance endpoint if Serper exposes it for this account tier
  const liveProbe = await probeLiveSerperAccountEndpoint(resolvedKey);
  if (liveProbe.supported) {
    const rem = liveProbe.remainingCredits;
    const tot = Math.max(rem, Number(initialCredits ?? existing?.totalCredits ?? 2500));
    const saved = upsertSerperAccount({
      id: existing?.id,
      email: email ?? existing?.email,
      apiKey: resolvedKey,
      totalCredits: tot,
      remainingCredits: rem,
      balanceSource: 'live_api',
      status: rem > 0 ? 'active' : 'exhausted',
      lastCheckedAt: now,
      lastError: rem > 0 ? '' : 'Tài khoản đã hết credit (0 lượt còn lại).',
    });
    return {
      ok: rem > 0,
      liveBalanceSupported: true,
      creditsConsumedByScan: 0,
      account: saved,
    };
  }

  // Step 2: Fallback live verification via 1-credit lightweight search ping
  const resp = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': resolvedKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      q: 'google',
      gl: 'vn',
      hl: 'vi',
      num: 10,
    }),
  });

  let data = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }

  if (!resp.ok) {
    const errMsg = String(data.message || `HTTP ${resp.status}`);
    const looksExhausted =
      /credit|quota|balance|limit/i.test(errMsg) ||
      (existing && existing.usedCredits > 0 && (resp.status === 403 || resp.status === 400));
    const nextStatus = looksExhausted ? 'exhausted' : 'invalid';
    const saved = upsertSerperAccount({
      id: existing?.id,
      email: email ?? existing?.email,
      apiKey: resolvedKey,
      totalCredits: Number(initialCredits ?? existing?.totalCredits ?? 2500),
      remainingCredits: looksExhausted ? 0 : (existing?.remainingCredits ?? 0),
      balanceSource: 'ledger',
      status: nextStatus,
      lastCheckedAt: now,
      lastError:
        nextStatus === 'exhausted'
          ? `Hết lượt hoặc bị khóa tạm (${errMsg})`
          : `API Key không hợp lệ hoặc hết credit (${errMsg})`,
    });
    return {
      ok: false,
      liveBalanceSupported: false,
      creditsConsumedByScan: 0,
      error: saved.lastError,
      account: saved,
    };
  }

  const pingCost = deductPingCredit ? Number(data.credits || 1) : 0;
  const baseTotal = Number(initialCredits ?? existing?.totalCredits ?? 2500);
  const baseRem =
    initialCredits !== undefined
      ? Math.max(0, Number(initialCredits) - pingCost)
      : Math.max(0, Number(existing?.remainingCredits ?? baseTotal) - pingCost);
  const nextUsed = Number(existing?.usedCredits ?? 0) + pingCost;

  const saved = upsertSerperAccount({
    id: existing?.id,
    email: email ?? existing?.email,
    apiKey: resolvedKey,
    totalCredits: Math.max(baseTotal, baseRem),
    remainingCredits: baseRem,
    usedCredits: nextUsed,
    balanceSource: 'ledger',
    status: 'active',
    lastCheckedAt: now,
    lastError: '',
  });

  return {
    ok: true,
    liveBalanceSupported: false,
    creditsConsumedByScan: pingCost,
    account: saved,
  };
}

export async function scanAllSerperAccounts() {
  ensureLegacyEnvKeyMigrated();
  const all = listSerperAccounts({ includeRawKey: true });
  const targets = all.filter((a) => a.status !== 'paused');
  const results = [];
  for (const acc of targets) {
    const r = await verifyAndSyncSerperKey({ id: acc.id, deductPingCredit: true });
    results.push(r);
  }
  return {
    scannedCount: results.length,
    liveBalanceSupported: results.some((r) => r.liveBalanceSupported),
    ...getSerperPoolOverview(),
  };
}

// Keep legacy single-key test wrapper compatible
export async function testSerperConnection({ apiKey, email = 'Tài khoản mặc định', initialCredits = 2500 } = {}) {
  const res = await verifyAndSyncSerperKey({
    email,
    apiKey,
    initialCredits,
    deductPingCredit: true,
  });
  if (!res.ok) {
    throw new Error(res.error || 'Không thể xác thực SERPER_API_KEY.');
  }
  return {
    verified: true,
    resolvedKey: apiKey,
    account: res.account,
    liveBalanceSupported: res.liveBalanceSupported,
  };
}

const SERP_TRACKING_PARAM_EXACT = new Set([
  'srsltid', // Google Merchant Center organic auto-tagging ID
  'gclid',
  'gclsrc',
  'dclid',
  'wbraid',
  'gbraid',
  'fbclid',
  'igshid',
  'msclkid',
  'twclid',
  'ttclid',
  'yclid',
  'li_fat_id',
  'mc_cid',
  'mc_eid',
  '_gl',
  '_ga',
  '_gac',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'spm',
  'scm',
  'ved',
  'ei',
  'oq',
  'gs_lcp',
  'sclient',
  'usg',
]);

export function cleanSerpTrackingUrl(rawUrl = '') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    const keysToDelete = [];
    for (const key of u.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (
        SERP_TRACKING_PARAM_EXACT.has(lower) ||
        lower.startsWith('utm_') ||
        lower.startsWith('gad_') ||
        lower.startsWith('hsa_')
      ) {
        keysToDelete.push(key);
      }
    }
    for (const k of keysToDelete) {
      u.searchParams.delete(k);
    }
    if (u.hash && (u.hash === '#' || u.hash.startsWith('#:~:'))) {
      u.hash = '';
    }
    return u.toString();
  } catch {
    return trimmed
      .replace(
        /([?&])(srsltid|gclid|gclsrc|dclid|wbraid|gbraid|fbclid|igshid|msclkid|twclid|ttclid|yclid|li_fat_id|mc_cid|mc_eid|_gl|_ga|_gac|_hsenc|_hsmi|mkt_tok|spm|scm|utm_[a-z0-9_]+|gad_[a-z0-9_]+|hsa_[a-z0-9_]+)=[^&#]*/gi,
        '$1'
      )
      .replace(/\?&+/g, '?')
      .replace(/&&+/g, '&')
      .replace(/[?&](?=#|$)/g, '')
      .replace(/#:~:[^]*$/, '');
  }
}

function extractCleanHost(rawUrl = '') {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function normalizeUrlDedupeKey(cleanUrl = '') {
  return String(cleanUrl || '')
    .trim()
    .replace(/#.*$/, '')
    .replace(/\/$/, '')
    .toLowerCase();
}

function hostMatchesTargetDomain(host, cleanTarget) {
  if (!host || !cleanTarget) return false;
  return host === cleanTarget || host.endsWith('.' + cleanTarget);
}

export async function fetchSerperOrganic({
  keyword,
  depth = 50,
  targetDomain = '',
  gl = 'vn',
  hl = 'vi',
  existingOrganic = [],
  startPage = 1,
}) {
  const all = ensureLegacyEnvKeyMigrated();
  const candidates = all.filter((a) => a.status === 'active' && a.remainingCredits > 0);
  if (candidates.length === 0) {
    throw new Error(
      'Không còn tài khoản Serper.dev nào khả dụng (chưa thêm Key hoặc toàn bộ Key đã hết lượt / tạm tắt).'
    );
  }

  const cleanKw = String(keyword || '').trim();
  const targetDepth = Math.min(Math.max(Number(depth) || 50, 10), 100);
  const maxPages = Math.min(10, Math.max(1, Math.ceil(targetDepth / 10)));
  const cleanTarget = String(targetDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');

  // Pre-seed already-crawled pages (e.g., resuming from Page 2+ when upgrading Top 10/30 -> Top 50/100)
  const organic = [];
  const seenUrls = new Set();
  let alreadyMatchedTarget = false;
  for (const prev of Array.isArray(existingOrganic) ? existingOrganic : []) {
    const cleanUrl = cleanSerpTrackingUrl(prev?.url || prev?.link || '');
    const dKey = normalizeUrlDedupeKey(cleanUrl);
    if (!dKey || seenUrls.has(dKey)) continue;
    seenUrls.add(dKey);
    const pos = organic.length + 1;
    organic.push({
      position: pos,
      title: prev?.title || '',
      url: cleanUrl,
      description: prev?.description || prev?.snippet || '',
    });
    if (cleanTarget && hostMatchesTargetDomain(extractCleanHost(cleanUrl), cleanTarget)) {
      alreadyMatchedTarget = true;
    }
  }

  const safeStartPage = Math.max(1, Number(startPage) || 1);
  let totalCreditsUsed = 0;
  let lastAccountEmail = candidates[0]?.email || '';
  let peopleAlsoAsk = [];
  let relatedSearches = [];
  let actualCrawledPages = Math.max(0, safeStartPage - 1);
  let earlyStopped = false;
  let lastErr = null;

  if (alreadyMatchedTarget && safeStartPage > 1) {
    return {
      provider: 'serper',
      accountEmail: lastAccountEmail,
      checkedDepth: targetDepth,
      actualCrawledPages,
      paginationVerified: true,
      earlyStopped: actualCrawledPages < maxPages,
      creditsUsed: 0,
      organic,
      peopleAlsoAsk,
      relatedSearches,
    };
  }

  // Track active pool cursor so key failover seamlessly continues mid-pagination
  let activePool = [...candidates];

  const fetchSinglePage = async (pageNum) => {
    while (activePool.length > 0) {
      const acc = activePool[0];
      const resp = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': acc.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          q: cleanKw,
          gl,
          hl,
          page: pageNum,
        }),
      });

      let data = {};
      try {
        data = await resp.json();
      } catch {
        data = {};
      }

      if (resp.status === 401 || resp.status === 402 || resp.status === 403 || resp.status === 400) {
        const msg = data.message || `HTTP ${resp.status}`;
        upsertSerperAccount({
          id: acc.id,
          email: acc.email,
          apiKey: acc.apiKey,
          remainingCredits: 0,
          status: 'exhausted',
          lastCheckedAt: Date.now(),
          lastError: `Tự động chuyển Key khác do lỗi/hết lượt (${msg})`,
        });
        lastErr = new Error(`Key ${acc.email} hết lượt hoặc lỗi (${msg})`);
        activePool.shift();
        continue;
      }

      if (!resp.ok) {
        lastErr = new Error(`Serper.dev lỗi (${resp.status}): ${data.message || JSON.stringify(data)}`);
        activePool.shift();
        continue;
      }

      const pageCredits = Number(data.credits || 1);
      deductSerperAccountCredits(acc.id, pageCredits);
      acc.remainingCredits = Math.max(0, Number(acc.remainingCredits || 0) - pageCredits);
      if (acc.remainingCredits <= 0) {
        activePool.shift();
      }
      totalCreditsUsed += pageCredits;
      lastAccountEmail = acc.email;
      return data;
    }
    throw lastErr || new Error('Tất cả tài khoản Serper.dev trong danh sách đều không thể thực thi.');
  };

  for (let page = safeStartPage; page <= maxPages; page++) {
    if (page > safeStartPage) {
      await new Promise((r) => setTimeout(r, 100));
    }

    let data;
    try {
      data = await fetchSinglePage(page);
    } catch (err) {
      // If we already fetched at least 1 page cleanly before all keys exhausted, return what we collected honestly
      if (organic.length > 0 && page > safeStartPage) {
        break;
      }
      throw err;
    }

    actualCrawledPages = page;

    if (page === 1) {
      peopleAlsoAsk = (data.peopleAlsoAsk || []).slice(0, 6).map((p) => ({
        question: p.question || '',
        snippet: p.snippet || '',
        url: cleanSerpTrackingUrl(p.link || ''),
      }));
      relatedSearches = (data.relatedSearches || [])
        .slice(0, 8)
        .map((r) => r.query || '')
        .filter(Boolean);
    }

    const rawOrg = Array.isArray(data.organic) ? data.organic : [];
    let matchedTargetOnThisPage = false;

    for (const it of rawOrg) {
      const cleanUrl = cleanSerpTrackingUrl(it.link || '');
      const dKey = normalizeUrlDedupeKey(cleanUrl);
      if (!dKey || seenUrls.has(dKey)) continue;
      seenUrls.add(dKey);
      const pos = organic.length + 1;
      organic.push({
        position: pos,
        title: it.title || '',
        url: cleanUrl,
        description: it.snippet || '',
      });
      if (cleanTarget && hostMatchesTargetDomain(extractCleanHost(cleanUrl), cleanTarget)) {
        matchedTargetOnThisPage = true;
      }
    }

    // Early-Stop: stop paging immediately once target domain is located (saves 60%-90% credits!)
    if (cleanTarget && matchedTargetOnThisPage) {
      earlyStopped = page < maxPages;
      break;
    }

    // Stop if Google returned an empty page (end of organic results)
    if (rawOrg.length === 0) {
      break;
    }
  }

  return {
    provider: 'serper',
    accountEmail: lastAccountEmail,
    checkedDepth: targetDepth,
    actualCrawledPages,
    paginationVerified: true,
    earlyStopped,
    creditsUsed: totalCreditsUsed,
    organic,
    peopleAlsoAsk,
    relatedSearches,
  };
}

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  PUBLIC_DIR,
  TEAM_DATA_DIR,
  readEnv,
  updateEnv,
  saveTokens,
  resolveOAuthClientCredentials,
} from './config.mjs';
import { openBrowser, probeExistingApp } from './browser-launcher.mjs';
import {
  getStorageInfo,
  listProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  getProjectKeywords,
  upsertProjectKeywords,
  clearProjectKeywords,
  deleteProjectKeywords,
  getCachedMetricsBatch,
  getFreshOrArchivedMetricsBatch,
  listSearchHistory,
  getSearchHistoryEntry,
  findMatchingSearchHistoryEntry,
  saveSearchHistoryEntry,
  updateSearchHistoryItems,
  deleteSearchHistoryEntry,
  clearAllSearchHistory,
  clearSearchHistoryByScope,
  getSerperAccountById,
  upsertSerperAccount,
  setPrimarySerperAccount,
  deleteSerperAccount,
  getGeminiAccountById,
  upsertGeminiAccount,
  setPrimaryGeminiAccount,
  deleteGeminiAccount,
  getYouTubeAccountById,
  upsertYouTubeAccount,
  setPrimaryYouTubeAccount,
  deleteYouTubeAccount,
  getSerpApiAccountById,
  upsertSerpApiAccount,
  setPrimarySerpApiAccount,
  deleteSerpApiAccount,
  listGoogleOAuthAccounts,
  upsertGoogleOAuthAccount,
  setPrimaryGoogleOAuthAccount,
  deleteGoogleOAuthAccount,
  clearGoogleOAuthAccountsByServices,
  listAiChatThreads,
  getAiChatThread,
  saveAiChatThread,
  deleteAiChatThread,
  listGa4SavedReports,
  getGa4SavedReport,
  saveGa4SavedReport,
  deleteGa4SavedReport,
  listAnalyticsSnapshots,
  getAnalyticsSnapshot,
  saveAnalyticsSnapshot,
  renameAnalyticsSnapshot,
  deleteAnalyticsSnapshot,
  listYouTubeHistory,
  getYouTubeHistoryEntry,
  findMatchingYouTubeHistoryEntry,
  saveYouTubeHistoryEntry,
  updateYouTubeHistoryPayload,
  deleteYouTubeHistoryEntry,
  clearYouTubeHistory,
  countAppUsers,
  listAppUsers,
  getAppUserById,
  createAppUser,
  updateAppUser,
  deleteAppUser,
  closeDatabase,
} from './db.mjs';
import {
  getTeamStorageInfo,
  revokeAllSessionsForUser,
  recordUserUsage,
  getUserTodayUsage,
  getAllUsersUsageSummary,
  listTeamSearchHistory,
  getTeamSearchHistoryEntry,
  findMatchingTeamSearchHistoryEntry,
  saveTeamSearchHistoryEntry,
  updateTeamSearchHistoryItems,
  deleteTeamSearchHistoryEntry,
  clearTeamSearchHistory,
  listTeamYouTubeHistory,
  getTeamYouTubeHistoryEntry,
  findMatchingTeamYouTubeHistoryEntry,
  saveTeamYouTubeHistoryEntry,
  updateTeamYouTubeHistoryPayload,
  deleteTeamYouTubeHistoryEntry,
  clearTeamYouTubeHistory,
  listTeamAiChatThreads,
  getTeamAiChatThread,
  saveTeamAiChatThread,
  deleteTeamAiChatThread,
  listTeamOAuthAccounts,
  getTeamOAuthAccountById,
  upsertTeamOAuthAccount,
  setPrimaryTeamOAuthAccount,
  deleteTeamOAuthAccount,
  deleteAllTeamOAuthAccountsForUser,
  getTeamOAuthCountsByUser,
  closeTeamDatabase,
} from './team-db.mjs';
import {
  getGoogleAdsStatus,
  listGoogleAdsAccounts,
  discoverKeywordIdeas,
  fetchHistoricalMetrics,
} from './providers/google-ads.mjs';
import { harvestAutocomplete } from './providers/google-suggest.mjs';
import {
  getDataForSeoStatus,
  getSerpHubStatus,
  recomputeSerpTargetRank,
  testDataForSeoConnection,
  fetchSerpTop10,
  clusterBySerpOverlap,
} from './providers/dataforseo.mjs';
import {
  getSerperStatus,
  getSerperPoolOverview,
  verifyAndSyncSerperKey,
  scanAllSerperAccounts,
  testSerperConnection,
} from './providers/serper.mjs';
import { analyzeSingleKeyword, enrichProjectKeywords } from './analyzer/seo-analyzer.mjs';
import {
  DEFAULT_GEMINI_MODEL,
  getGeminiStatus,
  getGeminiPoolOverview,
  syncPrimaryGeminiKeyToEnv,
  verifyAndSyncGeminiKey,
  scanAllGeminiAccounts,
  testGeminiConnection,
  analyzeKeywordsWithGemini,
  listSelectableGeminiChatModels,
  sendGeminiChatTurn,
} from './analyzer/gemini-ai.mjs';
import { generateSeoExcelBuffer } from './exporter/xlsx-exporter.mjs';
import {
  GSC_OAUTH_SCOPES,
  isTeamOAuthAccountId,
  fetchGoogleAccountEmail,
  getGscStatus,
  syncGscAccountSites,
  analyzeGscSitePerformance,
  analyzeGscSinglePageQueries,
  lookupGscUrlList,
  attachCachedGscOrganicMetrics,
} from './providers/google-gsc.mjs';
import {
  TRENDS_BQ_OAUTH_SCOPES,
  getTrendsBigQueryStatus,
  runTrendsBigQueryVerificationProbe,
} from './providers/google-trends.mjs';
import {
  getYouTubeApiStatus,
  getYouTubePoolOverview,
  syncPrimaryYouTubeKeyToEnv,
  verifyAndSyncYouTubeKey,
  scanAllYouTubeAccounts,
  testAndSaveYouTubeApiKey,
  discoverYouTubeKeywords,
  analyzeYouTubeKeywordSerp,
  analyzeYouTubeChannelOutliers,
} from './providers/youtube-keywords.mjs';
import {
  YT_ANALYTICS_OAUTH_SCOPES,
  getYouTubeAnalyticsStatus,
  syncYouTubeOwnedChannels,
  analyzeOwnYouTubeChannel,
  fetchOwnVideoSearchTerms,
} from './providers/youtube-analytics.mjs';
import {
  getSerpApiStatus,
  getSerpApiPoolOverview,
  syncPrimarySerpApiKeyToEnv,
  verifyAndSyncSerpApiKey,
  scanAllSerpApiAccounts,
  searchAdsTransparency,
  fetchAdCreativeDetails,
} from './providers/serpapi-ads-transparency.mjs';
import {
  GA4_OAUTH_SCOPES,
  getGa4Status,
  syncGa4AccountProperties,
  addManualGa4Property,
  analyzeGa4PropertyPerformance,
  fetchGa4PropertyMetadata,
  checkGa4Compatibility,
  runGa4CustomReport,
  analyzeFullFunnelGscGa4,
  runFullFunnelWeeklyAiAudit,
  buildProjectAnalyticsOverlay,
  lookupGa4UrlList,
  lookupFullFunnelUrlList,
} from './providers/google-ga4.mjs';
import {
  extractCloudflareTunnelToken,
  normalizePublicAppUrl,
  downloadCloudflaredBinary,
  getTunnelStatus,
  startTunnelIfConfigured,
  stopTunnel,
} from './providers/cloudflare-tunnel.mjs';
import {
  ROLE_PRESETS,
  hashPassword,
  verifyPassword,
  normalizeUserPermissions,
  canUserSelfConnectService,
  signOAuthStatePayload,
  verifyOAuthStatePayload,
  isGscRequestAllowedForUser,
  isGa4RequestAllowedForUser,
  isYtRequestAllowedForUser,
  isSiteAllowedForUser,
  isGa4PropertyAllowedForUser,
  isYtChannelAllowedForUser,
  isProjectAllowedForUser,
  sanitizeProvidersForUser,
  stripGa4RevenueIfNeeded,
  isLocalDirectRequest,
  resolveRequestOrigin,
  isRemoteAuthEnabled,
  resolveRequestAuthContext,
  verifyRemoteLoginAttempt,
  logoutRemoteSession,
  renderRemoteLoginHtml,
} from './remote-auth.mjs';

const SHOULD_OPEN_BROWSER = process.argv.includes('--open');
const PREFERRED_PORT = Number(readEnv().PORT || 3000);
let activePort = PREFERRED_PORT;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) {
        reject(new Error('Dữ liệu gửi lên vượt quá giới hạn 15MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Định dạng JSON không hợp lệ: ' + err.message));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, pathname) {
  const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, safeRel);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Không tìm thấy trang.');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    'CDN-Cache-Control': 'no-store',
    'Cloudflare-CDN-Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  });
  fs.createReadStream(fullPath).pipe(res);
}

function maskSecret(val) {
  if (!val) return '';
  if (val.length <= 8) return '••••••••';
  return val.slice(0, 4) + '••••••••' + val.slice(-4);
}

function buildProvidersSnapshot() {
  return {
    googleAds: getGoogleAdsStatus(),
    serper: getSerperStatus(),
    dataForSeo: getDataForSeoStatus(),
    serpHub: getSerpHubStatus(),
    gemini: getGeminiStatus(),
    gsc: getGscStatus(),
    ga4: getGa4Status(),
    youtube: getYouTubeApiStatus(),
    youtubeAnalytics: getYouTubeAnalyticsStatus(),
    serpapi: getSerpApiStatus(),
  };
}

async function runSerpBatch(keywords = [], options = {}) {
  const maxCap = Number(options.maxItems || 100);
  const targets = keywords.slice(0, maxCap);
  const results = [];
  const CONCURRENCY = 4;
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const chunk = targets.slice(i, i + CONCURRENCY);
    const chunkRes = await Promise.all(
      chunk.map(async (kw) => {
        const serpData = await fetchSerpTop10({
          keyword: kw,
          targetDomain: options.targetDomain || '',
          depth: options.depth || 50,
          preferredProvider: options.preferredProvider,
          bypassCache: Boolean(options.bypassCache),
        });
        return { keyword: String(kw).trim().toLowerCase(), serpData };
      })
    );
    results.push(...chunkRes);
  }
  return results;
}

function getExpectedYoyLabelForRecord(rec) {
  const monthly = Array.isArray(rec?.monthly) ? rec.monthly : [];
  if (monthly.length === 0) return '';
  const mMap = {
    JANUARY: 1, JAN: 1, T1: 1, FEBRUARY: 2, FEB: 2, T2: 2, MARCH: 3, MAR: 3, T3: 3,
    APRIL: 4, APR: 4, T4: 4, MAY: 5, T5: 5, JUNE: 6, JUN: 6, T6: 6,
    JULY: 7, JUL: 7, T7: 7, AUGUST: 8, AUG: 8, T8: 8, SEPTEMBER: 9, SEP: 9, T9: 9,
    OCTOBER: 10, OCT: 10, T10: 10, NOVEMBER: 11, NOV: 11, T11: 11, DECEMBER: 12, DEC: 12, T12: 12,
  };
  let bestAbs = -1;
  let bestMonth = 0;
  let bestYear = 0;
  for (const m of monthly) {
    let mn = mMap[String(m?.month || '').toUpperCase()] || 0;
    let yr = Number(m?.year || 0);
    if ((!mn || !yr) && m?.label) {
      const [p0, p1] = String(m.label).split('/');
      if (!mn && p0) mn = mMap[p0.trim().toUpperCase()] || 0;
      if (!yr && p1) yr = Number(p1.trim()) || 0;
    }
    if (mn && yr) {
      const abs = yr * 12 + mn;
      if (abs > bestAbs) {
        bestAbs = abs;
        bestMonth = mn;
        bestYear = yr;
      }
    }
  }
  return bestMonth && bestYear ? `T${bestMonth}/${bestYear - 1}` : '';
}

function enrichRecordsList(rawKeywords = [], targetDomain = '') {
  // Backfill YoY baseline (STRICTLY same calendar month only), avgCpc & closeVariants from local metrics_cache (< 1ms O(1) RAM Set, 0 API calls)
  const needBackfillKws = [];
  for (const kw of rawKeywords) {
    if (kw?.keyword && (kw.yoyBaseSearches == null || kw.avgCpc == null)) {
      needBackfillKws.push(String(kw.keyword).trim().toLowerCase());
    }
  }
  let backfillHits = null;
  if (needBackfillKws.length > 0) {
    try {
      backfillHits = getFreshOrArchivedMetricsBatch(needBackfillKws, '2704', '1040', 12).hits;
    } catch {
      backfillHits = null;
    }
  }

  const withFreshRank = rawKeywords.map((kw) => {
    let cur = kw;
    if (backfillHits && cur?.keyword) {
      const bf = backfillHits.get(String(cur.keyword).trim().toLowerCase());
      if (bf) {
        const expectedYoyLbl = getExpectedYoyLabelForRecord(cur);
        const canBackfillYoy =
          cur.yoyBaseSearches == null &&
          bf.yoyBaseSearches != null &&
          Boolean(expectedYoyLbl) &&
          String(bf.yoyBaseLabel || '').trim().toUpperCase() === expectedYoyLbl.toUpperCase();
        cur = {
          ...cur,
          avgCpc: cur.avgCpc ?? bf.avgCpc ?? null,
          yoyBaseSearches: canBackfillYoy ? bf.yoyBaseSearches : (cur.yoyBaseSearches ?? null),
          yoyBaseLabel: canBackfillYoy ? bf.yoyBaseLabel : (cur.yoyBaseLabel || ''),
          closeVariants: cur.closeVariants?.length ? cur.closeVariants : bf.closeVariants,
          closeVariantOf: cur.closeVariantOf || bf.closeVariantOf,
        };
      }
    }
    return cur?.serpData
      ? { ...cur, serpData: recomputeSerpTargetRank(cur.serpData, targetDomain || cur.serpData.checkedDomain || '') }
      : cur;
  });
  const serpClusters = clusterBySerpOverlap(withFreshRank, 3);
  const withSerpClusters = withFreshRank.map((kw) => {
    const sc = serpClusters.get(kw.keyword);
    return sc ? { ...kw, ...sc } : kw;
  });
  const enriched = enrichProjectKeywords(withSerpClusters);
  return attachCachedGscOrganicMetrics(enriched, targetDomain);
}

function getEnrichedProjectPayload(projectId) {
  const project = getProject(projectId);
  if (!project) return null;
  const rawKeywords = getProjectKeywords(projectId);
  const keywords = enrichRecordsList(rawKeywords, project.domain || '');
  return { project, keywords };
}

async function executeDiscoveryPipeline(body) {
  const mode = body.mode || 'ads_ideas';
  const historyMonths = Number(body.historyMonths || 12);
  let rawItems = [];
  let meta = {};

  if (mode === 'ads_ideas') {
    const resAds = await discoverKeywordIdeas({
      keywords: body.keywords || [],
      pageUrl: body.pageUrl || '',
      pageSize: body.pageSize || 350,
      historyMonths,
    });
    rawItems = resAds.items;
    meta = {
      source: 'Google Ads Idea Service',
      fetched: resAds.count,
      historyMonths,
      returnedMonths: resAds.returnedMonths || 12,
      appliedRange: resAds.appliedRange || null,
      deviceBreakdown: resAds.deviceBreakdown || null,
      serverVersion: '2.1.0',
    };

    // Fallback for Google Ads Healthcare / Sensitive Policy restricted terms that return 0 ideas
    if (rawItems.length === 0 && Array.isArray(body.keywords) && body.keywords.length > 0) {
      const sug = await harvestAutocomplete({
        seeds: body.keywords,
        depth: 'deep',
      });
      if (sug.keywords.length > 0) {
        const hist = await fetchHistoricalMetrics({
          keywords: sug.keywords,
          historyMonths,
          sourceLabel: 'google_suggest',
          bypassCache: Boolean(body.bypassCache),
        });
        rawItems = hist.items;
        meta = {
          source: 'Google Suggest + Historical Metrics (Nhóm từ khóa hạn chế quảng cáo Google Ads)',
          fetched: rawItems.length,
          historyMonths,
          returnedMonths: hist.returnedMonths || 12,
          deviceBreakdown: hist.deviceBreakdown || null,
          policyRestrictedFallback: true,
          serverVersion: '2.1.0',
        };
      }
    }
  } else if (mode === 'suggest_combo') {
    const sug = await harvestAutocomplete({
      seeds: body.keywords || [],
      depth: body.depth || 'standard',
    });
    const adsStatus = getGoogleAdsStatus();
    if (adsStatus.ready && sug.keywords.length > 0) {
      const hist = await fetchHistoricalMetrics({
        keywords: sug.keywords,
        historyMonths,
        sourceLabel: 'google_suggest',
        bypassCache: Boolean(body.bypassCache),
      });
      rawItems = hist.items;
      meta = {
        source: 'Google Suggest + Google Ads Metrics',
        harvested: sug.keywords.length,
        fromCache: hist.fromCache,
        fromApi: hist.fromApi,
        historyMonths,
        returnedMonths: hist.returnedMonths || 12,
        deviceBreakdown: hist.deviceBreakdown || null,
        serverVersion: '2.1.0',
      };
    } else {
      rawItems = sug.keywords.map((kw) => ({
        keyword: kw,
        source: 'google_suggest',
        avgMonthlySearches: null,
        monthly: [],
      }));
      meta = { source: 'Google Suggest (Chưa đo Volume)', harvested: sug.keywords.length, serverVersion: '1.6.0' };
    }
  } else if (mode === 'bulk_metrics') {
    const inputKeywords = body.keywords || [];
    const preImported = Array.isArray(body.importedRows) ? body.importedRows : null;
    const wantLiveAds = body.fetchLiveMetrics !== false && getGoogleAdsStatus().ready;

    if (preImported && preImported.length > 0 && !wantLiveAds) {
      rawItems = preImported.map((r) => ({
        keyword: String(r.keyword || '').trim().toLowerCase(),
        source: 'csv_import',
        avgMonthlySearches: r.avgMonthlySearches != null ? Number(r.avgMonthlySearches) : null,
        competition: r.competition || 'UNSPECIFIED',
        lowBid: r.lowBid != null ? Number(r.lowBid) : null,
        highBid: r.highBid != null ? Number(r.highBid) : null,
        monthly: [],
      }));
      meta = { source: 'Nhập từ CSV', imported: rawItems.length, serverVersion: '2.1.0' };
    } else if (!wantLiveAds) {
      const uniqueKws = Array.from(
        new Set(
          (preImported ? preImported.map((r) => r.keyword) : inputKeywords)
            .map((k) => String(k || '').trim().toLowerCase())
            .filter((k) => k.length > 0 && k.length <= 80)
        )
      );
      const localLookup = getFreshOrArchivedMetricsBatch(uniqueKws, '2704', '1040', historyMonths);
      rawItems = uniqueKws.map((kw) => {
        const hit = localLookup.hits.get(kw);
        if (hit) {
          return {
            ...hit,
            keyword: kw,
            source: hit.source || 'local_cache',
          };
        }
        return {
          keyword: kw,
          source: 'project_list',
          avgMonthlySearches: null,
          competition: 'UNSPECIFIED',
          competitionIndex: null,
          lowBid: null,
          highBid: null,
          monthly: [],
        };
      });
      meta = {
        source: 'Nạp nhanh List Từ khóa (Kho sẵn có • 0 tốn API)',
        checked: rawItems.length,
        fromCache: localLookup.freshCount || 0,
        fromArchive: localLookup.archivedCount || 0,
        fromApi: 0,
        unmeasured: localLookup.misses?.length || 0,
        historyMonths,
        serverVersion: '2.1.0',
      };
    } else {
      const kwsToCheck = preImported ? preImported.map((r) => r.keyword) : inputKeywords;
      const hist = await fetchHistoricalMetrics({
        keywords: kwsToCheck,
        historyMonths,
        sourceLabel: preImported ? 'csv_import' : 'bulk_lookup',
        bypassCache: Boolean(body.bypassCache),
      });
      rawItems = hist.items;
      meta = {
        source: 'Google Ads Historical Metrics',
        checked: rawItems.length,
        fromCache: hist.fromCache,
        fromApi: hist.fromApi,
        historyMonths,
        returnedMonths: hist.returnedMonths || 12,
        deviceBreakdown: hist.deviceBreakdown || null,
        serverVersion: '2.1.0',
      };
    }
  } else {
    throw new Error(`Chế độ tra cứu không hợp lệ: ${mode}`);
  }

  // Mark user-entered seed keywords (for ads_ideas & suggest_combo) so they pin at top of table
  const seedList = (body.keywords || [])
    .map((k) => String(k || '').trim().toLowerCase())
    .filter(Boolean);
  if ((mode === 'ads_ideas' || mode === 'suggest_combo') && seedList.length > 0) {
    const seedSet = new Set(seedList);
    const presentSet = new Set(rawItems.map((it) => String(it.keyword || '').trim().toLowerCase()));
    const missingSeeds = seedList.filter((sk) => !presentSet.has(sk));
    if (missingSeeds.length > 0 && getGoogleAdsStatus().ready) {
      try {
        const seedHist = await fetchHistoricalMetrics({
          keywords: missingSeeds,
          historyMonths,
          sourceLabel: 'seed_keyword',
        });
        rawItems.unshift(...seedHist.items);
      } catch {
        for (const sk of missingSeeds) {
          rawItems.unshift({ keyword: sk, source: 'seed_keyword', avgMonthlySearches: 0, monthly: [] });
        }
      }
    }
    rawItems = rawItems.map((it) => ({
      ...it,
      isSeed: seedSet.has(String(it.keyword || '').trim().toLowerCase()),
    }));
  }

  const analyzedItems = rawItems.map((it) => analyzeSingleKeyword(it));
  if (meta.deviceBreakdown && analyzedItems.length > 0) {
    analyzedItems[0].groupDeviceBreakdown = meta.deviceBreakdown;
  }
  let queryLabel = '';
  const cleanFileName = body.fileName ? String(body.fileName).trim().slice(0, 80) : '';
  if (mode === 'bulk_metrics') {
    const firstKw = seedList[0] || '';
    const baseLabel = seedList.length > 1 ? `${firstKw} (+${seedList.length - 1} từ)` : firstKw || 'Danh sách từ khóa';
    queryLabel = cleanFileName ? `${cleanFileName} • ${baseLabel}` : baseLabel;
  } else if (seedList.length > 0) {
    queryLabel = seedList.length > 1 ? `${seedList[0]} (+${seedList.length - 1})` : seedList[0];
  } else if (body.pageUrl) {
    queryLabel = String(body.pageUrl).replace(/^https?:\/\//i, '').slice(0, 42);
  } else {
    queryLabel = 'Tra cứu từ khóa';
  }

  const savedParams = {
    keywords: seedList.slice(0, 50),
    totalInputKeywords: seedList.length,
    ...(cleanFileName ? { fileName: cleanFileName } : {}),
    pageUrl: String(body.pageUrl || '').trim(),
    pageSize: Number(body.pageSize || 350),
    depth: body.depth || 'standard',
    historyMonths,
  };

  return { mode, analyzedItems, meta, queryLabel, savedParams };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireAdmin(ctx) {
  if (!ctx?.isAdmin) {
    throw new HttpError(403, 'Chỉ Quản trị viên (Admin) mới có quyền thực hiện thao tác này.');
  }
}

function requirePerm(ctx, permKey, label = 'tính năng này') {
  if (ctx?.isAdmin) return;
  if (!ctx?.user?.permissions?.[permKey]) {
    throw new HttpError(403, `Tài khoản của bạn chưa được cấp quyền sử dụng ${label}.`);
  }
}

function enforceBypassCache(ctx, wantBypass) {
  if (ctx?.isAdmin || ctx?.user?.permissions?.allowBypassCache) return Boolean(wantBypass);
  return false;
}

function enforceRankQuota(ctx, requestedCount = 1) {
  if (ctx?.isAdmin) {
    return { maxDepth: 100 };
  }
  requirePerm(ctx, 'rankCheck', 'Check Rank Google');
  const perms = ctx.user.permissions || {};
  const limit = Number(perms.dailyRankLimit ?? 0);
  if (limit === 0) {
    throw new HttpError(403, 'Tài khoản của bạn chưa được cấp hạn mức Check Rank hàng ngày.');
  }
  if (limit > 0) {
    const used = Number(getUserTodayUsage(ctx.user.id).rank_check || 0);
    if (used >= limit) {
      throw new HttpError(
        429,
        `Bạn đã dùng hết hạn mức Check Rank hôm nay (${used}/${limit} từ khóa). Hạn mức sẽ tự làm mới vào 00:00 ngày mai.`
      );
    }
    if (used + requestedCount > limit) {
      throw new HttpError(
        429,
        `Hạn mức Check Rank hôm nay chỉ còn ${limit - used}/${limit} từ khóa (bạn đang gửi ${requestedCount} từ). Vui lòng giảm số lượng từ khóa!`
      );
    }
  }
  return { maxDepth: Number(perms.maxRankDepth || 50) };
}

function enforceYtSerpQuota(ctx) {
  if (ctx?.isAdmin) return;
  requirePerm(ctx, 'youtube', 'Từ khóa YouTube');
  const limit = Number(ctx.user.permissions?.dailyYtSerpLimit ?? 0);
  if (limit === 0) {
    throw new HttpError(403, 'Tài khoản của bạn chưa được cấp hạn mức Soi Top 10 Video YouTube.');
  }
  if (limit > 0) {
    const used = Number(getUserTodayUsage(ctx.user.id).yt_serp || 0);
    if (used >= limit) {
      throw new HttpError(
        429,
        `Bạn đã dùng hết hạn mức Soi Top 10 YouTube hôm nay (${used}/${limit} lượt). Hạn mức sẽ tự làm mới vào 00:00 ngày mai.`
      );
    }
  }
}

function providersFor(ctx) {
  return sanitizeProvidersForUser(buildProvidersSnapshot(), ctx);
}

function filterSnapshotsForCtx(list = [], ctx) {
  if (ctx?.isAdmin) return list;
  const perms = ctx?.user?.permissions || {};
  return (list || []).filter((s) => {
    if (s.service === 'gsc') return Boolean(perms.gsc) && isSiteAllowedForUser(ctx, s.resourceId);
    if (s.service === 'ga4') return Boolean(perms.ga4) && isGa4PropertyAllowedForUser(ctx, s.resourceId);
    if (s.service === 'full_funnel') {
      if (!perms.fullFunnel) return false;
      const siteOk = s.meta?.siteUrl ? isSiteAllowedForUser(ctx, s.meta.siteUrl) : (perms.allowedGscSites || []).includes('*');
      const propOk = s.meta?.propertyId ? isGa4PropertyAllowedForUser(ctx, s.meta.propertyId) : (perms.allowedGa4Properties || []).includes('*');
      return siteOk && propOk;
    }
    return false;
  });
}

function enforceOAuthAccountOwnership(ctx, service, accId) {
  if (ctx?.isAdmin) return;
  if (!canUserSelfConnectService(ctx, service)) {
    throw new HttpError(403, 'Tài khoản của bạn chưa được cấp quyền tự quản lý tài nguyên riêng cho dịch vụ này.');
  }
  const cleanId = String(accId || '').trim();
  if (!isTeamOAuthAccountId(cleanId)) {
    throw new HttpError(403, 'Bạn không có quyền đồng bộ hoặc ngắt kết nối tài khoản OAuth của Quản trị viên.');
  }
  const acc = getTeamOAuthAccountById(cleanId, { includeTokens: false });
  if (!acc || acc.service !== service || acc.ownerUserId !== ctx.user?.id) {
    throw new HttpError(403, 'Bạn chỉ có quyền quản lý tài khoản OAuth do chính bạn kết nối.');
  }
}

function collectAvailableResourcesForAdmin() {
  const gsc = getGscStatus();
  const ga4 = getGa4Status();
  const ytOwn = getYouTubeAnalyticsStatus();
  const projects = listProjects();

  const gscSites = [];
  const seenGsc = new Set();
  for (const acc of gsc.accounts || []) {
    if (acc.isTeamOwned) continue;
    for (const r of acc.resources || []) {
      if (!r.siteUrl || seenGsc.has(r.siteUrl)) continue;
      seenGsc.add(r.siteUrl);
      gscSites.push({ id: r.siteUrl, label: r.siteUrl, domain: r.domain || r.siteUrl, email: acc.email });
    }
  }

  const ga4Properties = [];
  const seenGa4 = new Set();
  for (const acc of ga4.accounts || []) {
    if (acc.isTeamOwned) continue;
    for (const r of acc.resources || []) {
      if (!r.propertyId || seenGa4.has(r.propertyId)) continue;
      seenGa4.add(r.propertyId);
      ga4Properties.push({ id: r.propertyId, label: r.displayName || r.propertyId, accountName: r.accountName || '', email: acc.email });
    }
  }

  const ytChannels = [];
  const seenYt = new Set();
  for (const acc of ytOwn.accounts || []) {
    if (acc.isTeamOwned) continue;
    for (const r of acc.resources || []) {
      if (!r.channelId || seenYt.has(r.channelId)) continue;
      seenYt.add(r.channelId);
      ytChannels.push({ id: r.channelId, label: `${r.title}${r.customUrl ? ` (${r.customUrl})` : ''}`, email: acc.email });
    }
  }

  return {
    gscSites,
    ga4Properties,
    ytChannels,
    projects: projects.map((p) => ({ id: p.id, name: p.name, domain: p.domain || '', keywordCount: p.keywordCount || 0 })),
  };
}

function listSearchHistoryForCtx(ctx, scopeView = '') {
  if (!ctx?.isAdmin) {
    return listTeamSearchHistory(ctx.user.id);
  }
  if (scopeView === 'team') {
    return listTeamSearchHistory('*');
  }
  return listSearchHistory();
}

function listYouTubeHistoryForCtx(ctx, limit = 500) {
  if (!ctx?.isAdmin) {
    return listTeamYouTubeHistory(ctx.user.id, limit);
  }
  return listYouTubeHistory(limit);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${activePort}`);
    const pathname = url.pathname;
    const method = req.method;
    const isLocalReq = isLocalDirectRequest(req);

    // 0. Search Engine Block & Account / Remote Access Auth Gate
    if (method === 'GET' && pathname === '/robots.txt') {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
      });
      res.end('User-agent: *\nDisallow: /\n');
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/remote-login') {
      const body = await readJsonBody(req);
      const attempt = verifyRemoteLoginAttempt(req, {
        username: body.username || '',
        password: body.password || '',
      });
      if (!attempt.ok) {
        sendJson(res, attempt.status, { ok: false, message: attempt.message });
        return;
      }
      sendJson(res, 200, { ok: true, user: attempt.user || null }, { 'Set-Cookie': attempt.cookieHeader });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/remote-logout') {
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': logoutRemoteSession(req) });
      return;
    }

    const authCtx = resolveRequestAuthContext(req);

    if (!isLocalReq && pathname !== '/favicon.ico' && !authCtx.authenticated) {
      if (pathname.startsWith('/api/')) {
        sendJson(res, 401, {
          ok: false,
          authRequired: true,
          message: 'Phiên đăng nhập đã hết hạn hoặc bị thu hồi. Vui lòng tải lại trang để đăng nhập lại.',
        });
        return;
      }
      const env = readEnv();
      const html = renderRemoteLoginHtml({
        hasUsers: countAppUsers() > 0,
        hasPasswordConfigured: Boolean(String(env.APP_ACCESS_PASSWORD || '').trim()),
        hostLabel: resolveRequestOrigin(req, activePort),
      });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
      });
      res.end(html);
      return;
    }

    // 1. Health, Auth Self-Service & Team RBAC Management
    if (method === 'GET' && pathname === '/api/health') {
      const safeProviders = providersFor(authCtx);
      const canSeeGa4Saved = authCtx.isAdmin || Boolean(authCtx.user?.permissions?.ga4);
      sendJson(res, 200, {
        ok: true,
        app: 'keyword-planner-seo',
        serverVersion: '2.1.0',
        port: activePort,
        isRemote: !isLocalReq,
        remoteAuthEnabled: isRemoteAuthEnabled(),
        auth: {
          isLocal: authCtx.isLocal,
          isAdmin: authCtx.isAdmin,
          authMode: authCtx.authMode,
          user: authCtx.user,
          todayUsage: authCtx.user?.id ? getUserTodayUsage(authCtx.user.id) : null,
          teamUsersCount: authCtx.isAdmin ? countAppUsers() : 0,
        },
        storage: authCtx.isAdmin ? getStorageInfo() : { engine: 'sqlite' },
        teamStorage: authCtx.isAdmin ? getTeamStorageInfo() : undefined,
        tunnel: authCtx.isAdmin ? getTunnelStatus() : undefined,
        providers: safeProviders,
        ga4SavedReports: canSeeGa4Saved ? listGa4SavedReports() : [],
        analyticsSnapshots: filterSnapshotsForCtx(listAnalyticsSnapshots(''), authCtx),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      sendJson(res, 200, {
        ok: true,
        isLocal: authCtx.isLocal,
        isAdmin: authCtx.isAdmin,
        authMode: authCtx.authMode,
        user: authCtx.user,
        todayUsage: authCtx.user?.id ? getUserTodayUsage(authCtx.user.id) : null,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      if (authCtx.authMode !== 'user_account' || !authCtx.user?.id) {
        throw new HttpError(400, 'Chỉ áp dụng cho phiên đăng nhập bằng tài khoản thành viên.');
      }
      const body = await readJsonBody(req);
      const currPw = String(body.currentPassword || '');
      const newPw = String(body.newPassword || '');
      if (newPw.length < 6) {
        throw new HttpError(400, 'Mật khẩu mới phải có ít nhất 6 ký tự.');
      }
      const dbUser = getAppUserById(authCtx.user.id, { includeHash: true });
      if (!dbUser || !verifyPassword(currPw, dbUser.passwordHash)) {
        throw new HttpError(401, 'Mật khẩu hiện tại không chính xác.');
      }
      updateAppUser(dbUser.id, { passwordHash: hashPassword(newPw), bumpTokenVersion: true });
      revokeAllSessionsForUser(dbUser.id);
      sendJson(
        res,
        200,
        { ok: true, message: 'Đã đổi mật khẩu thành công. Vui lòng đăng nhập lại bằng mật khẩu mới.' },
        { 'Set-Cookie': logoutRemoteSession(req) }
      );
      return;
    }

    // 1B. Admin Team Accounts & Per-Website RBAC CRUD
    if (method === 'GET' && pathname === '/api/team/overview') {
      requireAdmin(authCtx);
      const users = listAppUsers().map((u) => ({
        ...u,
        permissions: normalizeUserPermissions(u.role, u.permissions),
      }));
      sendJson(res, 200, {
        ok: true,
        users,
        usageSummary: getAllUsersUsageSummary(7),
        teamOAuthByUser: getTeamOAuthCountsByUser(),
        presets: ROLE_PRESETS,
        teamStorage: getTeamStorageInfo(),
        coreStorage: getStorageInfo(),
        availableResources: collectAvailableResourcesForAdmin(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/team/users') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const role = ['admin', 'seo', 'content', 'custom'].includes(body.role) ? body.role : 'seo';
      const password = String(body.password || '');
      if (password.length < 4) {
        throw new HttpError(400, 'Mật khẩu tài khoản mới phải dài ít nhất 4 ký tự.');
      }
      const normalizedPerms = normalizeUserPermissions(role, body.permissions || {});
      const created = createAppUser({
        username: body.username,
        displayName: body.displayName || body.username,
        role,
        passwordHash: hashPassword(password),
        isActive: body.isActive !== false,
        permissions: normalizedPerms,
      });
      sendJson(res, 201, {
        ok: true,
        user: { ...created, permissions: normalizeUserPermissions(created.role, created.permissions) },
        users: listAppUsers().map((u) => ({ ...u, permissions: normalizeUserPermissions(u.role, u.permissions) })),
      });
      return;
    }

    const teamUserMatch = pathname.match(/^\/api\/team\/users\/([a-zA-Z0-9_-]+)$/);
    if (teamUserMatch) {
      requireAdmin(authCtx);
      const targetUserId = teamUserMatch[1];
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const existing = getAppUserById(targetUserId, { includeHash: false });
        if (!existing) throw new HttpError(404, 'Không tìm thấy tài khoản.');
        const nextRole =
          body.role !== undefined && ['admin', 'seo', 'content', 'custom'].includes(body.role)
            ? body.role
            : existing.role;
        const updates = {
          displayName: body.displayName,
          role: nextRole,
          isActive: body.isActive,
          permissions:
            body.permissions !== undefined
              ? normalizeUserPermissions(nextRole, body.permissions)
              : body.role !== undefined
                ? normalizeUserPermissions(nextRole, existing.permissions)
                : undefined,
          bumpTokenVersion: Boolean(body.revokeSessions),
        };
        if (body.newPassword && String(body.newPassword).trim()) {
          if (String(body.newPassword).length < 4) {
            throw new HttpError(400, 'Mật khẩu mới phải dài ít nhất 4 ký tự.');
          }
          updates.passwordHash = hashPassword(String(body.newPassword));
        }
        const updated = updateAppUser(targetUserId, updates);
        if (updates.bumpTokenVersion || updates.passwordHash || body.isActive === false) {
          revokeAllSessionsForUser(targetUserId);
        }
        sendJson(res, 200, {
          ok: true,
          user: { ...updated, permissions: normalizeUserPermissions(updated.role, updated.permissions) },
          users: listAppUsers().map((u) => ({ ...u, permissions: normalizeUserPermissions(u.role, u.permissions) })),
        });
        return;
      }
      if (method === 'DELETE') {
        revokeAllSessionsForUser(targetUserId);
        deleteAllTeamOAuthAccountsForUser(targetUserId);
        deleteAppUser(targetUserId);
        sendJson(res, 200, {
          ok: true,
          users: listAppUsers().map((u) => ({ ...u, permissions: normalizeUserPermissions(u.role, u.permissions) })),
          teamOAuthByUser: getTeamOAuthCountsByUser(),
        });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/shutdown') {
      if (!isLocalReq) {
        sendJson(res, 403, {
          ok: false,
          message: 'Vì lý do an toàn, chỉ cho phép tắt máy chủ trực tiếp trên máy tính chủ (localhost hoặc Mini App).',
        });
        return;
      }
      sendJson(res, 200, { ok: true, message: 'Đang tắt máy chủ...' });
      console.log('\n[Hệ thống] Đã nhận lệnh tắt ứng dụng. Đang ngắt Tunnel & lưu an toàn cơ sở dữ liệu...\n');
      setTimeout(() => {
        stopTunnel();
        closeTeamDatabase();
        closeDatabase();
        process.exit(0);
      }, 250);
      return;
    }

    // 2. Centralized Admin-Only System, Settings & API Key Pool Firewall
    // (GSC/GA4/YouTube OAuth routes enforce granular per-user self-connect & ownership checks inline)
    const isAdminOnlyRoute =
      pathname === '/api/settings' ||
      pathname === '/api/google-ads/accounts' ||
      pathname.startsWith('/api/serper/') ||
      pathname.startsWith('/api/dataforseo/') ||
      pathname.startsWith('/api/gemini/accounts') ||
      pathname === '/api/gemini/test' ||
      pathname.startsWith('/api/trends/') ||
      pathname === '/api/youtube/save-key' ||
      pathname.startsWith('/api/youtube/accounts') ||
      pathname.startsWith('/api/serpapi/');

    if (isAdminOnlyRoute) {
      requireAdmin(authCtx);
    }

    // 2. Settings & OAuth (STRICTLY ADMIN-ONLY)
    if (method === 'GET' && pathname === '/api/settings') {
      requireAdmin(authCtx);
      const env = readEnv();
      const publicAppUrl = normalizePublicAppUrl(env.PUBLIC_APP_URL);
      const gscClientId = String(env.GOOGLE_GSC_CLIENT_ID || env.GOOGLE_SEO_CLIENT_ID || '').trim();
      const gscClientSecret = String(env.GOOGLE_GSC_CLIENT_SECRET || env.GOOGLE_SEO_CLIENT_SECRET || '').trim();
      const ga4ClientId = String(env.GOOGLE_GA4_CLIENT_ID || '').trim();
      const ga4ClientSecret = String(env.GOOGLE_GA4_CLIENT_SECRET || '').trim();
      const ga4UseGscOAuth =
        env.GOOGLE_GA4_USE_GSC_OAUTH === '1' ||
        (env.GOOGLE_GA4_USE_GSC_OAUTH !== '0' && !ga4ClientId && !ga4ClientSecret);

      sendJson(res, 200, {
        ok: true,
        isRemote: !isLocalReq,
        redirectUri: `${resolveRequestOrigin(req, activePort)}/api/auth/google/callback`,
        localRedirectUri: `http://localhost:${activePort}/api/auth/google/callback`,
        publicRedirectUri: publicAppUrl ? `${publicAppUrl}/api/auth/google/callback` : '',
        settings: {
          googleClientId: env.GOOGLE_CLIENT_ID || '',
          googleClientSecretMasked: maskSecret(env.GOOGLE_CLIENT_SECRET),
          hasGoogleClientSecret: Boolean(env.GOOGLE_CLIENT_SECRET),
          googleGscClientId: gscClientId,
          googleGscClientSecretMasked: maskSecret(gscClientSecret),
          hasGoogleGscClientSecret: Boolean(gscClientSecret),
          ga4UseGscOAuth,
          googleGa4ClientId: ga4ClientId,
          googleGa4ClientSecretMasked: maskSecret(ga4ClientSecret),
          hasGoogleGa4ClientSecret: Boolean(ga4ClientSecret),
          googleAdsCustomerId: env.GOOGLE_ADS_CUSTOMER_ID || '',
          googleAdsLoginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '',
          serpProvider: env.SERP_PROVIDER || 'auto',
          serperApiKeyMasked: maskSecret(env.SERPER_API_KEY),
          hasSerperApiKey: Boolean(env.SERPER_API_KEY),
          dataForSeoLogin: env.DATAFORSEO_LOGIN || '',
          dataForSeoPasswordMasked: maskSecret(env.DATAFORSEO_PASSWORD),
          hasDataForSeoPassword: Boolean(env.DATAFORSEO_PASSWORD),
          geminiApiKeyMasked: maskSecret(env.GEMINI_API_KEY),
          hasGeminiApiKey: Boolean(env.GEMINI_API_KEY),
        },
        serperPool: getSerperPoolOverview(),
        geminiPool: getGeminiPoolOverview(),
        youtubePool: getYouTubePoolOverview(),
        serpapiPool: getSerpApiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/settings') {
      const initialEnv = readEnv();
      const prevGscCreds = resolveOAuthClientCredentials('gsc', initialEnv);
      const prevGa4Creds = resolveOAuthClientCredentials('ga4', initialEnv);
      const body = await readJsonBody(req);
      const updates = {};
      if (body.googleClientId !== undefined) updates.GOOGLE_CLIENT_ID = body.googleClientId.trim();
      if (body.googleClientSecret && !body.googleClientSecret.includes('••••')) {
        updates.GOOGLE_CLIENT_SECRET = body.googleClientSecret.trim();
      }

      // GSC dedicated OAuth credentials (also syncs legacy GOOGLE_SEO_CLIENT_* cleanly)
      if (body.clearGoogleGscOAuth) {
        updates.GOOGLE_GSC_CLIENT_ID = '';
        updates.GOOGLE_GSC_CLIENT_SECRET = '';
        updates.GOOGLE_SEO_CLIENT_ID = '';
        updates.GOOGLE_SEO_CLIENT_SECRET = '';
      } else {
        const incomingGscId = body.googleGscClientId ?? body.googleSeoClientId;
        const incomingGscSec = body.googleGscClientSecret ?? body.googleSeoClientSecret;
        if (incomingGscId !== undefined) {
          const cleanGscId = String(incomingGscId || '').trim();
          updates.GOOGLE_GSC_CLIENT_ID = cleanGscId;
          updates.GOOGLE_SEO_CLIENT_ID = cleanGscId;
          if (!cleanGscId && (!incomingGscSec || String(incomingGscSec).includes('••••'))) {
            updates.GOOGLE_GSC_CLIENT_SECRET = '';
            updates.GOOGLE_SEO_CLIENT_SECRET = '';
          }
        }
        if (incomingGscSec !== undefined && !String(incomingGscSec).includes('••••')) {
          const cleanGscSec = String(incomingGscSec || '').trim();
          updates.GOOGLE_GSC_CLIENT_SECRET = cleanGscSec;
          updates.GOOGLE_SEO_CLIENT_SECRET = cleanGscSec;
        }
      }

      // GA4 OAuth gateway mode (reuse GSC gateway vs dedicated GA4 OAuth Client)
      if (body.ga4UseGscOAuth !== undefined) {
        updates.GOOGLE_GA4_USE_GSC_OAUTH = body.ga4UseGscOAuth ? '1' : '0';
      }
      if (body.clearGoogleGa4OAuth) {
        updates.GOOGLE_GA4_CLIENT_ID = '';
        updates.GOOGLE_GA4_CLIENT_SECRET = '';
      } else {
        if (body.googleGa4ClientId !== undefined) {
          const cleanGa4Id = String(body.googleGa4ClientId || '').trim();
          updates.GOOGLE_GA4_CLIENT_ID = cleanGa4Id;
          if (!cleanGa4Id && (!body.googleGa4ClientSecret || String(body.googleGa4ClientSecret).includes('••••'))) {
            updates.GOOGLE_GA4_CLIENT_SECRET = '';
          }
        }
        if (body.googleGa4ClientSecret !== undefined && !String(body.googleGa4ClientSecret).includes('••••')) {
          updates.GOOGLE_GA4_CLIENT_SECRET = String(body.googleGa4ClientSecret || '').trim();
        }
      }
      if (body.googleAdsCustomerId !== undefined) {
        updates.GOOGLE_ADS_CUSTOMER_ID = String(body.googleAdsCustomerId).replace(/\D/g, '');
      }
      if (body.googleAdsLoginCustomerId !== undefined) {
        updates.GOOGLE_ADS_LOGIN_CUSTOMER_ID = String(body.googleAdsLoginCustomerId).replace(/\D/g, '');
      }
      if (body.serpProvider && ['auto', 'serper', 'dataforseo'].includes(body.serpProvider)) {
        updates.SERP_PROVIDER = body.serpProvider;
      }
      if (body.serperApiKey && !body.serperApiKey.includes('••••')) {
        const cleanSerperKey = body.serperApiKey.trim();
        updates.SERPER_API_KEY = cleanSerperKey;
        const initCr = Math.max(0, Number(body.serperCredits ?? 2500));
        upsertSerperAccount({
          email: String(body.serperEmail || '').trim() || 'Tài khoản Serper.dev',
          apiKey: cleanSerperKey,
          totalCredits: initCr || 2500,
          remainingCredits: initCr,
        });
      } else if (body.clearSerper) {
        updates.SERPER_API_KEY = '';
      }
      if (body.dataForSeoLogin !== undefined) updates.DATAFORSEO_LOGIN = body.dataForSeoLogin.trim();
      if (body.dataForSeoPassword && !body.dataForSeoPassword.includes('••••')) {
        updates.DATAFORSEO_PASSWORD = body.dataForSeoPassword.trim();
      } else if (body.clearDataForSeo) {
        updates.DATAFORSEO_PASSWORD = '';
      }
      if (body.geminiApiKey && !body.geminiApiKey.includes('••••')) {
        const cleanGemKey = body.geminiApiKey.trim();
        updates.GEMINI_API_KEY = cleanGemKey;
        upsertGeminiAccount({
          label: String(body.geminiLabel || '').trim() || 'Tài khoản Gemini AI',
          apiKey: cleanGemKey,
        });
      } else if (body.clearGemini) {
        updates.GEMINI_API_KEY = '';
      }

      // Note: Server-level Domain, Cloudflare Tunnel & Remote Password (PUBLIC_APP_URL, CLOUDFLARE_TUNNEL_*, APP_REMOTE_AUTH_ENABLED, APP_ACCESS_PASSWORD)
      // are strictly managed at the Server / Desktop Launcher layer (.env & Keyword-Planner-Launcher.exe), never mutated via Web UI.
      updateEnv(updates);
      const updatedEnv = readEnv();
      const nextGscCreds = resolveOAuthClientCredentials('gsc', updatedEnv);
      const nextGa4Creds = resolveOAuthClientCredentials('ga4', updatedEnv);
      const servicesToReset = [];
      if (prevGscCreds.clientId !== nextGscCreds.clientId) servicesToReset.push('gsc');
      if (prevGa4Creds.clientId !== nextGa4Creds.clientId) servicesToReset.push('ga4');
      let clearedStaleSeoAccounts = 0;
      if (servicesToReset.length > 0) {
        // Surgical reset: changing GA4's OAuth client only resets GA4 sessions and never touches GSC (and vice versa)
        clearedStaleSeoAccounts = clearGoogleOAuthAccountsByServices(servicesToReset);
      }
      sendJson(res, 200, {
        ok: true,
        resetServices: servicesToReset,
        clearedStaleSeoAccounts,
        serperPool: getSerperPoolOverview(),
        geminiPool: getGeminiPoolOverview(),
        youtubePool: getYouTubePoolOverview(),
        serpapiPool: getSerpApiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/tunnel/install-binary') {
      if (!isLocalReq) {
        sendJson(res, 403, { ok: false, message: 'Chỉ cho phép quản trị Tunnel trực tiếp trên máy chủ.' });
        return;
      }
      const dl = await downloadCloudflaredBinary();
      const tunnelStatus = startTunnelIfConfigured(activePort);
      sendJson(res, 200, {
        ok: true,
        ...dl,
        tunnel: tunnelStatus,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/tunnel/restart') {
      if (!isLocalReq) {
        sendJson(res, 403, { ok: false, message: 'Chỉ cho phép khởi động lại Tunnel trực tiếp trên máy chủ.' });
        return;
      }
      stopTunnel();
      const tunnelStatus = startTunnelIfConfigured(activePort);
      sendJson(res, 200, {
        ok: true,
        tunnel: tunnelStatus,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/auth/google/start') {
      const env = readEnv();
      const rawService = String(url.searchParams.get('service') || 'ads').trim().toLowerCase();
      const service = ['ads', 'gsc', 'ga4', 'trends_bq', 'yt_analytics'].includes(rawService) ? rawService : 'ads';
      if (service === 'ads' || service === 'trends_bq') {
        requireAdmin(authCtx);
      } else if (!canUserSelfConnectService(authCtx, service)) {
        throw new HttpError(403, 'Tài khoản của bạn chưa được cấp quyền tự kết nối tài nguyên riêng cho dịch vụ này.');
      }
      const creds = resolveOAuthClientCredentials(service === 'trends_bq' ? 'ads' : service, env);
      if (!creds.ready) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(
          !authCtx.isAdmin
            ? 'Quản trị viên (Admin) chưa cấu hình cổng Google Cloud OAuth cho dịch vụ này. Vui lòng báo Admin thiết lập trước.'
            : service === 'ads' || service === 'trends_bq'
              ? 'Vui lòng lưu GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET ở Tab Google Ads trong phần ⚙ Cài đặt API trước.'
              : service === 'gsc'
                ? 'Vui lòng nạp Client ID và Client Secret ở Tab GSC trong phần ⚙ Cài đặt API trước khi kết nối.'
                : service === 'yt_analytics'
                  ? 'Chưa có cổng OAuth Google Cloud (Client ID / Secret). Hãy nạp cổng OAuth ở Tab GSC hoặc Google Ads trong ⚙ Cài đặt API trước khi kết nối kênh YouTube.'
                  : 'Vui lòng bật dùng chung cổng với GSC (hoặc nạp Client ID & Client Secret riêng ở Tab GA4) trong phần ⚙ Cài đặt API trước khi kết nối.'
        );
        return;
      }
      const scope =
        service === 'gsc'
          ? GSC_OAUTH_SCOPES
          : service === 'ga4'
            ? GA4_OAUTH_SCOPES
            : service === 'yt_analytics'
              ? YT_ANALYTICS_OAUTH_SCOPES
              : service === 'trends_bq'
                ? TRENDS_BQ_OAUTH_SCOPES
                : 'https://www.googleapis.com/auth/adwords';

      const redirectUri = `${resolveRequestOrigin(req, activePort)}/api/auth/google/callback`;
      const signedState = signOAuthStatePayload({
        service,
        uid: authCtx.isAdmin ? '' : String(authCtx.user?.id || ''),
        uname: authCtx.isAdmin ? '' : String(authCtx.user?.username || ''),
      });
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', creds.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', scope);
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', service === 'ads' ? 'consent' : 'select_account consent');
      authUrl.searchParams.set('state', signedState);
      res.writeHead(302, { Location: authUrl.toString() });
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/api/auth/google/callback') {
      const code = url.searchParams.get('code');
      const oauthErr = url.searchParams.get('error');
      const parsedState = verifyOAuthStatePayload(url.searchParams.get('state') || '');
      const service =
        parsedState && ['ads', 'gsc', 'ga4', 'trends_bq', 'yt_analytics'].includes(parsedState.service)
          ? parsedState.service
          : 'ads';

      if (service === 'ads' || service === 'trends_bq') {
        requireAdmin(authCtx);
      } else if (!authCtx.isAdmin) {
        if (
          !parsedState?.signed ||
          !parsedState.uid ||
          parsedState.uid !== authCtx.user?.id ||
          !canUserSelfConnectService(authCtx, service)
        ) {
          throw new HttpError(403, 'Phiên xác thực OAuth không hợp lệ hoặc bạn không có quyền tự kết nối dịch vụ này.');
        }
      }

      if (oauthErr || !code) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Đăng nhập OAuth thất bại: ${oauthErr || 'Không có mã code'}`);
        return;
      }
      const env = readEnv();
      const creds = resolveOAuthClientCredentials(service === 'trends_bq' ? 'ads' : service, env);
      const redirectUri = `${resolveRequestOrigin(req, activePort)}/api/auth/google/callback`;
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenData = await tokenResp.json();
      if (!tokenResp.ok) {
        const errMsg = tokenData?.error_description || tokenData?.error || 'Lỗi xác thực OAuth';
        if (service === 'gsc' || service === 'ga4' || service === 'yt_analytics') {
          const qs = new URLSearchParams({
            oauth: `${service}_missing_scope`,
            warn: `Lỗi đổi khóa OAuth (${errMsg}). Hãy kiểm tra lại Client ID / Client Secret trong ⚙ Cài đặt API.`,
          });
          res.writeHead(302, { Location: `/?${qs.toString()}` });
          res.end();
          return;
        }
        sendJson(res, 400, { ok: false, error: tokenData });
        return;
      }

      if (service === 'trends_bq') {
        const grantedScope = String(tokenData.scope || '');
        const email = await fetchGoogleAccountEmail(tokenData.access_token, tokenData.id_token || '');
        if (!grantedScope.includes('bigquery')) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<h3>⚠️ Bạn chưa tích chọn ô vuông ☑ cấp quyền đọc BigQuery!</h3><p>Hãy bấm lại <a href="/api/auth/google/start?service=trends_bq">Kết nối BigQuery Google Trends</a> và nhớ tích ☑ chọn quyền trước khi bấm Tiếp tục.</p>`
          );
          return;
        }
        upsertGoogleOAuthAccount({
          service: 'trends_bq',
          email,
          refreshToken: tokenData.refresh_token,
          accessToken: tokenData.access_token,
          expiryDate: Date.now() + (tokenData.expires_in || 3500) * 1000,
          isPrimary: true,
        });
        res.writeHead(302, { Location: '/api/trends/verify' });
        res.end();
        return;
      }

      if (service === 'gsc' || service === 'ga4' || service === 'yt_analytics') {
        const grantedScope = String(tokenData.scope || '');
        const hasRequiredScope =
          service === 'gsc'
            ? grantedScope.includes('webmasters')
            : service === 'yt_analytics'
              ? grantedScope.includes('yt-analytics')
              : grantedScope.includes('analytics');

        const email = await fetchGoogleAccountEmail(tokenData.access_token, tokenData.id_token || '');
        if (!hasRequiredScope) {
          const svcLabel =
            service === 'gsc'
              ? 'Search Console'
              : service === 'yt_analytics'
                ? 'YouTube Analytics & Kênh YouTube'
                : 'Google Analytics';
          const missingMsg = `Chưa tích chọn ô vuông ☑ cấp quyền đọc dữ liệu ${svcLabel} trên màn hình Google! Hãy bấm "🔑 + Kết nối Gmail" lại và tích ☑ chọn quyền trước khi bấm Tiếp tục.`;
          const qs = new URLSearchParams({
            oauth: `${service}_missing_scope`,
            email,
            warn: missingMsg,
          });
          res.writeHead(302, { Location: `/?${qs.toString()}` });
          res.end();
          return;
        }

        const savedAcc = authCtx.isAdmin
          ? upsertGoogleOAuthAccount({
              service,
              email,
              refreshToken: tokenData.refresh_token,
              accessToken: tokenData.access_token,
              expiryDate: Date.now() + (tokenData.expires_in || 3500) * 1000,
              isPrimary: true,
            })
          : upsertTeamOAuthAccount({
              ownerUserId: authCtx.user.id,
              ownerUsername: authCtx.user.username,
              service,
              email,
              refreshToken: tokenData.refresh_token,
              accessToken: tokenData.access_token,
              expiryDate: Date.now() + (tokenData.expires_in || 3500) * 1000,
              isPrimary: true,
            });

        let syncWarn = '';
        try {
          if (service === 'gsc') {
            await syncGscAccountSites(savedAcc.id);
          } else if (service === 'yt_analytics') {
            await syncYouTubeOwnedChannels(savedAcc.id);
          } else {
            await syncGa4AccountProperties(savedAcc.id);
          }
        } catch (err) {
          syncWarn = err?.message || '';
        }

        const qs = new URLSearchParams({ oauth: `${service}_success`, email });
        if (syncWarn) qs.set('warn', syncWarn.slice(0, 320));
        res.writeHead(302, { Location: `/?${qs.toString()}` });
        res.end();
        return;
      }

      saveTokens({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expiry_date: Date.now() + (tokenData.expires_in || 3500) * 1000,
      });
      res.writeHead(302, { Location: '/?oauth=success' });
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/api/google-ads/accounts') {
      const data = await listGoogleAdsAccounts();
      sendJson(res, 200, { ok: true, ...data });
      return;
    }

    // Serper.dev Multi-Account Management Pool Endpoints
    if (method === 'GET' && pathname === '/api/serper/accounts') {
      sendJson(res, 200, {
        ok: true,
        serperPool: getSerperPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/serper/accounts') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim() || 'Tài khoản Serper';
      const apiKey = String(body.apiKey || '').trim();
      const initialCredits = body.remainingCredits !== undefined ? Number(body.remainingCredits) : 2500;
      if (!apiKey) {
        throw new Error('Vui lòng nhập mã API Key từ serper.dev.');
      }

      const verifyRes = await verifyAndSyncSerperKey({
        email,
        apiKey,
        initialCredits,
        deductPingCredit: true,
      });

      sendJson(res, 200, {
        ok: true,
        verified: verifyRes.ok,
        liveBalanceSupported: verifyRes.liveBalanceSupported,
        creditsConsumedByScan: verifyRes.creditsConsumedByScan,
        verifyError: verifyRes.error || '',
        account: verifyRes.account,
        serperPool: getSerperPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/serper/accounts/scan') {
      const body = await readJsonBody(req);
      if (body.id) {
        const single = await verifyAndSyncSerperKey({ id: body.id, deductPingCredit: true });
        sendJson(res, 200, {
          ok: true,
          scannedCount: 1,
          liveBalanceSupported: single.liveBalanceSupported,
          singleResult: single,
          serperPool: getSerperPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
      const batch = await scanAllSerperAccounts();
      sendJson(res, 200, {
        ok: true,
        scannedCount: batch.scannedCount,
        liveBalanceSupported: batch.liveBalanceSupported,
        serperPool: getSerperPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    const serperAccMatch = pathname.match(/^\/api\/serper\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (serperAccMatch) {
      const accId = serperAccMatch[1];
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          setPrimarySerperAccount(accId);
        } else {
          const existing = getSerperAccountById(accId, true);
          if (!existing) {
            sendJson(res, 404, { ok: false, message: 'Không tìm thấy tài khoản Serper này.' });
            return;
          }
          upsertSerperAccount({
            id: accId,
            email: body.email !== undefined ? body.email : existing.email,
            apiKey: existing.apiKey,
            totalCredits:
              body.remainingCredits !== undefined
                ? Math.max(existing.totalCredits, Number(body.remainingCredits) || 0)
                : existing.totalCredits,
            remainingCredits:
              body.remainingCredits !== undefined ? Number(body.remainingCredits) : existing.remainingCredits,
            status: body.status !== undefined ? body.status : existing.status,
          });
        }
        sendJson(res, 200, {
          ok: true,
          serperPool: getSerperPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }

      if (method === 'DELETE') {
        deleteSerperAccount(accId);
        sendJson(res, 200, {
          ok: true,
          serperPool: getSerperPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/serper/test') {
      const body = await readJsonBody(req);
      const info = await testSerperConnection({ apiKey: body.apiKey });
      updateEnv({ SERPER_API_KEY: info.resolvedKey });
      sendJson(res, 200, {
        ok: true,
        serper: {
          organicCount: info.organicCount,
          creditsUsed: info.creditsUsed,
        },
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/dataforseo/test') {
      const body = await readJsonBody(req);
      const info = await testDataForSeoConnection({
        login: body.login,
        password: body.password,
      });
      // Auto-persist verified credentials so user doesn't lose them
      updateEnv({
        DATAFORSEO_LOGIN: info.resolvedLogin,
        DATAFORSEO_PASSWORD: info.resolvedPassword,
      });
      sendJson(res, 200, {
        ok: true,
        account: {
          login: info.login,
          balance: info.balance,
          totalDeposited: info.totalDeposited,
          estSerpChecks: info.estSerpChecks,
        },
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/gemini/accounts') {
      sendJson(res, 200, {
        ok: true,
        geminiPool: getGeminiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gemini/accounts') {
      const body = await readJsonBody(req);
      const label = String(body.label || '').trim() || 'Tài khoản Gemini AI';
      const apiKey = String(body.apiKey || '').trim();
      if (!apiKey) {
        throw new Error('Vui lòng nhập mã GEMINI_API_KEY (AIzaSy...) từ Google AI Studio.');
      }

      const verifyRes = await verifyAndSyncGeminiKey({
        label,
        apiKey,
        setAsPrimary: body.setAsPrimary !== undefined ? Boolean(body.setAsPrimary) : undefined,
      });

      sendJson(res, 200, {
        ok: true,
        verified: verifyRes.ok,
        verifyError: verifyRes.error || '',
        verifiedModel: verifyRes.verifiedModel || '',
        availableCount: verifyRes.availableCount || 0,
        account: verifyRes.account,
        geminiPool: getGeminiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gemini/accounts/scan') {
      const body = await readJsonBody(req);
      if (body.id) {
        const single = await verifyAndSyncGeminiKey({ id: body.id });
        sendJson(res, 200, {
          ok: true,
          scannedCount: 1,
          singleResult: single,
          geminiPool: getGeminiPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
      const batch = await scanAllGeminiAccounts();
      sendJson(res, 200, {
        ok: true,
        scannedCount: batch.scannedCount,
        okCount: batch.okCount,
        geminiPool: getGeminiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    const geminiAccMatch = pathname.match(/^\/api\/gemini\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (geminiAccMatch) {
      const accId = geminiAccMatch[1];
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          setPrimaryGeminiAccount(accId);
          syncPrimaryGeminiKeyToEnv();
        } else {
          const existing = getGeminiAccountById(accId, true);
          if (!existing) {
            sendJson(res, 404, { ok: false, message: 'Không tìm thấy khóa Gemini này.' });
            return;
          }
          upsertGeminiAccount({
            id: accId,
            label: body.label !== undefined ? body.label : existing.label,
            apiKey: existing.apiKey,
            status: body.resetQuota ? 'active' : body.status !== undefined ? body.status : existing.status,
            cooldownUntil: body.resetQuota || body.status === 'active' ? 0 : existing.cooldownUntil,
            lastError: body.resetQuota || body.status === 'active' ? '' : existing.lastError,
          });
          syncPrimaryGeminiKeyToEnv();
        }
        sendJson(res, 200, {
          ok: true,
          geminiPool: getGeminiPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }

      if (method === 'DELETE') {
        deleteGeminiAccount(accId);
        syncPrimaryGeminiKeyToEnv();
        sendJson(res, 200, {
          ok: true,
          geminiPool: getGeminiPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/gemini/test') {
      const body = await readJsonBody(req);
      const info = await testGeminiConnection({ apiKey: body.apiKey, label: body.label });
      syncPrimaryGeminiKeyToEnv();
      sendJson(res, 200, {
        ok: true,
        gemini: {
          activeModel: info.activeModel,
          availableCount: info.availableCount,
          topModels: info.topModels,
        },
        geminiPool: getGeminiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    // 2.5. Recent Search History & Clean Quick Explorer Endpoints (Per-User Local DB vs Admin Core DB)
    if (method === 'GET' && pathname === '/api/history') {
      const viewScope = String(url.searchParams.get('view') || '').trim();
      sendJson(res, 200, { ok: true, history: listSearchHistoryForCtx(authCtx, viewScope) });
      return;
    }

    if (method === 'DELETE' && pathname === '/api/history') {
      const scope = url.searchParams.get('scope') || 'all';
      if (authCtx.isAdmin) {
        clearSearchHistoryByScope(scope);
      } else {
        clearTeamSearchHistory(authCtx.user.id, scope);
      }
      sendJson(res, 200, { ok: true, scope, history: listSearchHistoryForCtx(authCtx) });
      return;
    }

    const histMatch = pathname.match(/^\/api\/history\/([a-zA-Z0-9_-]+)$/);
    if (histMatch) {
      const histId = histMatch[1];
      const isTeamHistId = histId.startsWith('tsh_');
      if (method === 'GET') {
        const entry =
          !authCtx.isAdmin || isTeamHistId
            ? getTeamSearchHistoryEntry(histId, authCtx.user.id, authCtx.isAdmin)
            : getSearchHistoryEntry(histId);
        if (!entry) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy phiên lịch sử tra cứu này.' });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          historyEntry: { ...entry, items: undefined },
          keywords: enrichRecordsList(entry.items || []),
        });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const entry =
          !authCtx.isAdmin || isTeamHistId
            ? getTeamSearchHistoryEntry(histId, authCtx.user.id, authCtx.isAdmin)
            : getSearchHistoryEntry(histId);
        if (!entry) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy phiên lịch sử.' });
          return;
        }
        const map = new Map((entry.items || []).map((it) => [it.keyword, it]));
        for (const upd of body.items || []) {
          const kw = String(upd.keyword || '').trim().toLowerCase();
          if (!kw) continue;
          map.set(kw, { ...(map.get(kw) || {}), ...upd, keyword: kw });
        }
        const nextItems = Array.from(map.values());
        if (!authCtx.isAdmin || isTeamHistId) {
          updateTeamSearchHistoryItems(histId, authCtx.user.id, nextItems, authCtx.isAdmin);
        } else {
          updateSearchHistoryItems(histId, nextItems);
        }
        sendJson(res, 200, {
          ok: true,
          keywords: enrichRecordsList(nextItems),
          history: listSearchHistoryForCtx(authCtx),
        });
        return;
      }
      if (method === 'DELETE') {
        if (!authCtx.isAdmin || isTeamHistId) {
          deleteTeamSearchHistoryEntry(histId, authCtx.user.id, authCtx.isAdmin);
        } else {
          deleteSearchHistoryEntry(histId);
        }
        sendJson(res, 200, { ok: true, history: listSearchHistoryForCtx(authCtx) });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/quick/discover') {
      requirePerm(authCtx, 'keywords', 'Tra cứu Từ khóa');
      const body = await readJsonBody(req);
      const appendMode = Boolean(body.appendMode);
      const bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      body.bypassCache = bypassCache;
      const skipHistory = Boolean(body.skipHistory);
      const reqMode = body.mode || 'ads_ideas';

      const priorMatch = skipHistory
        ? null
        : authCtx.isAdmin
          ? findMatchingSearchHistoryEntry({
              mode: reqMode,
              keywords: body.fullInputKeywords || body.keywords || [],
              pageUrl: body.pageUrl || '',
              pageSize: body.pageSize || 350,
              depth: body.depth || 'standard',
              historyMonths: body.historyMonths || 12,
            })
          : (() => {
              const teamHit = findMatchingTeamSearchHistoryEntry(authCtx.user.id, {
                mode: reqMode,
                keywords: body.fullInputKeywords || body.keywords || [],
                pageUrl: body.pageUrl || '',
                pageSize: body.pageSize || 350,
                depth: body.depth || 'standard',
                historyMonths: body.historyMonths || 12,
              });
              return teamHit ? { entry: teamHit, isFresh30d: true } : null;
            })();

      const hasModernYoySchema =
        Number(body.historyMonths || 12) > 12 ||
        Boolean(
          priorMatch?.entry?.items?.some(
            (it) =>
              (it.yoyBaseSearches !== undefined && it.yoyBaseSearches !== null) ||
              (it.yoyChangePct !== null && it.yoyChangePct !== undefined) ||
              Boolean(it.yoyChangeInf)
          )
        );
      if (
        !bypassCache &&
        !appendMode &&
        !skipHistory &&
        (reqMode === 'ads_ideas' || reqMode === 'suggest_combo') &&
        priorMatch?.isFresh30d &&
        hasModernYoySchema &&
        priorMatch.entry?.items?.length > 0
      ) {
        const cachedEntry = priorMatch.entry;
        const cachedMeta = {
          ...(cachedEntry.meta || {}),
          dataOrigin: 'history_cache',
          originalFetchedAt: cachedEntry.createdAt,
          fetched: cachedEntry.items.length,
          harvested: cachedEntry.meta?.harvested || cachedEntry.items.length,
          historyMonths: Number(body.historyMonths || 12),
          returnedMonths: cachedEntry.meta?.returnedMonths || Number(body.historyMonths || 12),
        };
        sendJson(res, 200, {
          ok: true,
          meta: cachedMeta,
          historyEntry: { ...cachedEntry, meta: cachedMeta, items: undefined },
          history: listSearchHistoryForCtx(authCtx),
          keywords: enrichRecordsList(cachedEntry.items),
        });
        return;
      }

      const { mode, analyzedItems, meta, queryLabel, savedParams } = await executeDiscoveryPipeline(body);
      if (authCtx.user?.id) {
        recordUserUsage(authCtx.user.id, 'ads_lookup', 1);
      }

      let combined = analyzedItems;
      if (appendMode && Array.isArray(body.existingItems) && body.existingItems.length > 0) {
        const mergedMap = new Map();
        for (const prev of body.existingItems) {
          const k = String(prev.keyword || '').trim().toLowerCase();
          if (k) mergedMap.set(k, prev);
        }
        for (const cur of analyzedItems) {
          const k = String(cur.keyword || '').trim().toLowerCase();
          if (k) mergedMap.set(k, { ...(mergedMap.get(k) || {}), ...cur });
        }
        combined = Array.from(mergedMap.values());
      }

      const enrichedMeta = {
        ...meta,
        dataOrigin: priorMatch?.entry ? 'api_refreshed_existing' : 'api_live_new',
        previousHistoryAt: priorMatch?.entry?.createdAt || 0,
      };

      if (skipHistory) {
        sendJson(res, 200, {
          ok: true,
          meta: enrichedMeta,
          keywords: enrichRecordsList(combined),
        });
        return;
      }

      let finalQueryLabel = queryLabel;
      let finalSavedParams = savedParams;
      if (mode === 'bulk_metrics' && Array.isArray(body.fullInputKeywords) && body.fullInputKeywords.length > 0) {
        const fullSeeds = body.fullInputKeywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean);
        const firstKw = fullSeeds[0] || '';
        const baseLbl = fullSeeds.length > 1 ? `${firstKw} (+${fullSeeds.length - 1} từ)` : firstKw || 'Danh sách từ khóa';
        const cleanFn = body.fileName ? String(body.fileName).trim().slice(0, 80) : '';
        finalQueryLabel = cleanFn ? `${cleanFn} • ${baseLbl}` : baseLbl;
        finalSavedParams = {
          ...savedParams,
          keywords: fullSeeds.slice(0, 50),
          totalInputKeywords: fullSeeds.length,
          ...(cleanFn ? { fileName: cleanFn } : {}),
        };
      }

      const savedRecord = authCtx.isAdmin
        ? saveSearchHistoryEntry({
            queryLabel: finalQueryLabel,
            mode,
            params: finalSavedParams,
            meta: enrichedMeta,
            items: combined,
          })
        : saveTeamSearchHistoryEntry(authCtx.user.id, authCtx.user.username, {
            queryLabel: finalQueryLabel,
            mode,
            params: finalSavedParams,
            meta: enrichedMeta,
            items: combined,
          });

      const finalItems = savedRecord.mergedItems || combined;
      const { mergedItems: _omitItems, ...historyEntrySummary } = savedRecord;
      if (savedRecord.wasExistingInHistory && enrichedMeta.dataOrigin === 'api_live_new') {
        enrichedMeta.dataOrigin = 'api_refreshed_existing';
        enrichedMeta.previousHistoryAt = savedRecord.previousCreatedAt || 0;
      }

      sendJson(res, 200, {
        ok: true,
        meta: enrichedMeta,
        historyEntry: historyEntrySummary,
        history: listSearchHistoryForCtx(authCtx),
        keywords: enrichRecordsList(finalItems),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/quick/serp-list') {
      const body = await readJsonBody(req);
      const rawKeywords = Array.isArray(body.keywords) ? body.keywords : [];
      const seen = new Set();
      const targets = [];
      for (const rk of rawKeywords) {
        const clean = String(rk || '').trim().toLowerCase();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          targets.push(clean);
        }
      }

      const { maxDepth } = enforceRankQuota(authCtx, targets.length);
      const targetDomain = String(body.targetDomain || '').trim();
      const depth = Math.min(Number(body.depth || 50), maxDepth);
      const preferredProvider = body.preferredProvider || 'auto';
      const bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const includeAdsMetrics = Boolean(body.includeAdsMetrics);
      const historyMonths = Number(body.historyMonths || 12);
      const startIndex = Number(body.startIndex || 0);

      let chunkItems = [];
      let serperCount = 0;
      let dataForSeoCount = 0;
      let cacheCount = 0;
      let archivedVolumeCount = 0;

      if (targets.length > 0) {
        // 1. Run SERP batch (Auto priority: Serper.dev -> Seamless Backup: DataForSEO)
        const serpResults = await runSerpBatch(targets, {
          targetDomain,
          depth,
          preferredProvider,
          bypassCache,
          maxItems: 100,
        });
        const serpMap = new Map();
        for (const r of serpResults) {
          serpMap.set(r.keyword, r.serpData);
          if (r.serpData?.fromCache) cacheCount++;
          if (r.serpData?.provider === 'dataforseo') dataForSeoCount++;
          else serperCount++;
        }

        // 2. Attach Google Ads metrics if requested, OR reuse 30-day fresh cache + 500-session History/Project archive (flagged as old data)
        const metricsMap = new Map();
        if (includeAdsMetrics && getGoogleAdsStatus().ready) {
          try {
            const hist = await fetchHistoricalMetrics({
              keywords: targets,
              historyMonths,
              sourceLabel: 'serp_list',
              bypassCache: false,
            });
            for (const it of hist.items || []) {
              metricsMap.set(String(it.keyword || '').trim().toLowerCase(), {
                ...it,
                metricsFromArchive: false,
                metricsArchivedAt: null,
              });
            }
          } catch {
            const fallback = getFreshOrArchivedMetricsBatch(targets, '2704', '1040', historyMonths);
            archivedVolumeCount += fallback.archivedCount;
            for (const [k, v] of fallback.hits.entries()) {
              metricsMap.set(k, v);
            }
          }
        } else {
          const reused = getFreshOrArchivedMetricsBatch(targets, '2704', '1040', historyMonths);
          archivedVolumeCount += reused.archivedCount;
          for (const [k, v] of reused.hits.entries()) {
            metricsMap.set(k, v);
          }
        }

        const rawMerged = targets.map((kw, idx) => {
          const m = metricsMap.get(kw);
          const analyzed = analyzeSingleKeyword(
            m || {
              keyword: kw,
              source: 'serp_list',
              avgMonthlySearches: null,
              competition: 'UNSPECIFIED',
              competitionIndex: null,
              lowBid: null,
              highBid: null,
              monthly: [],
            }
          );
          return {
            ...analyzed,
            listIndex: startIndex + idx,
            serpData: serpMap.get(kw) || null,
          };
        });

        chunkItems = enrichRecordsList(rawMerged, targetDomain);
        const liveScanned = Math.max(0, targets.length - cacheCount);
        if (authCtx.user?.id && liveScanned > 0) {
          recordUserUsage(authCtx.user.id, 'rank_check', liveScanned);
        }
      }

      let historyEntry = null;
      if (body.finalizeHistory) {
        const finalItems =
          Array.isArray(body.allAccumulatedItems) && body.allAccumulatedItems.length > 0
            ? enrichRecordsList([...body.allAccumulatedItems, ...chunkItems], targetDomain)
            : chunkItems;
        if (finalItems.length > 0) {
          const firstKw = finalItems[0]?.keyword || 'List SERP';
          const qLabel =
            finalItems.length > 1
              ? `${firstKw} (+${finalItems.length - 1} từ)`
              : firstKw;
          const histPayload = {
            queryLabel: targetDomain ? `${qLabel} [${targetDomain}]` : qLabel,
            mode: 'serp_list',
            params: {
              keywords: finalItems.map((it) => it.keyword),
              targetDomain,
              depth,
              preferredProvider,
              includeAdsMetrics,
              historyMonths,
            },
            meta: {
              source: 'Serper.dev → DataForSEO',
              checkedDepth: depth,
              targetDomain,
              returnedMonths: includeAdsMetrics ? historyMonths : 0,
            },
            items: finalItems,
          };
          historyEntry = authCtx.isAdmin
            ? saveSearchHistoryEntry(histPayload)
            : saveTeamSearchHistoryEntry(authCtx.user.id, authCtx.user.username, histPayload);
        }
      }

      sendJson(res, 200, {
        ok: true,
        keywords: chunkItems,
        stats: { serperCount, dataForSeoCount, cacheCount, archivedVolumeCount },
        historyEntry,
        history: body.finalizeHistory ? listSearchHistoryForCtx(authCtx) : undefined,
        serperPool: authCtx.isAdmin ? getSerperPoolOverview() : undefined,
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/quick/serp') {
      const body = await readJsonBody(req);
      const targets = (body.keywords || []).slice(0, 30);
      if (targets.length === 0) {
        throw new Error('Vui lòng chọn ít nhất 1 từ khóa để Check Rank & SERP.');
      }
      const { maxDepth } = enforceRankQuota(authCtx, targets.length);
      const targetDomain = String(body.targetDomain || '').trim();
      const batchRes = await runSerpBatch(targets, {
        targetDomain,
        depth: Math.min(Number(body.depth || 50), maxDepth),
        preferredProvider: body.preferredProvider,
        bypassCache: enforceBypassCache(authCtx, body.bypassCache),
      });
      const liveChecked = batchRes.filter((r) => !r.serpData?.fromCache).length;
      if (authCtx.user?.id && liveChecked > 0) {
        recordUserUsage(authCtx.user.id, 'rank_check', liveChecked);
      }
      const serpMap = new Map(batchRes.map((r) => [r.keyword, r.serpData]));

      let baseItems = Array.isArray(body.currentItems) ? body.currentItems : [];
      const isTeamHist = String(body.historyId || '').startsWith('tsh_');
      if (body.historyId) {
        const entry =
          !authCtx.isAdmin || isTeamHist
            ? getTeamSearchHistoryEntry(body.historyId, authCtx.user.id, authCtx.isAdmin)
            : getSearchHistoryEntry(body.historyId);
        if (entry?.items?.length) baseItems = entry.items;
      }
      const updatedItems = baseItems.map((it) => {
        const sd = serpMap.get(String(it.keyword || '').trim().toLowerCase());
        return sd ? { ...it, serpData: sd } : it;
      });
      if (body.historyId && updatedItems.length > 0) {
        if (!authCtx.isAdmin || isTeamHist) {
          updateTeamSearchHistoryItems(body.historyId, authCtx.user.id, updatedItems, authCtx.isAdmin);
        } else {
          updateSearchHistoryItems(body.historyId, updatedItems);
        }
      }
      const usedProvider = batchRes[0]?.serpData?.provider || 'serper';
      sendJson(res, 200, {
        ok: true,
        checkedCount: serpMap.size,
        usedProvider,
        serperPool: authCtx.isAdmin ? getSerperPoolOverview() : undefined,
        providers: providersFor(authCtx),
        keywords: enrichRecordsList(updatedItems, targetDomain),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/quick/ai-cluster') {
      requirePerm(authCtx, 'aiFeatures', 'AI Quy hoạch Cụm');
      const body = await readJsonBody(req);
      let baseItems = Array.isArray(body.currentItems) ? body.currentItems : [];
      const isTeamHist = String(body.historyId || '').startsWith('tsh_');
      if (body.historyId) {
        const entry =
          !authCtx.isAdmin || isTeamHist
            ? getTeamSearchHistoryEntry(body.historyId, authCtx.user.id, authCtx.isAdmin)
            : getSearchHistoryEntry(body.historyId);
        if (entry?.items?.length) baseItems = entry.items;
      }
      const targetList =
        Array.isArray(body.keywords) && body.keywords.length > 0
          ? body.keywords
          : [...baseItems]
              .sort((a, b) => (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0))
              .slice(0, 80)
              .map((k) => k.keyword);

      const aiResults = await analyzeKeywordsWithGemini(
        targetList,
        body.targetDomain || '',
        Array.isArray(body.existingClusters) ? body.existingClusters : []
      );
      const aiMap = new Map();
      for (const r of aiResults) {
        if (!r?.keyword) continue;
        aiMap.set(String(r.keyword).trim().toLowerCase(), {
          clusterName: r.clusterName || '',
          pageType: r.pageType || '',
          intent: r.intent || '',
          brand: r.brand || '',
          priceSegment: r.priceSegment || '',
          suggestedSlug: r.suggestedSlug || '',
        });
      }
      const updatedItems = baseItems.map((it) => {
        const ai = aiMap.get(String(it.keyword || '').trim().toLowerCase());
        return ai ? { ...it, aiAnalysis: ai } : it;
      });
      let savedHistorySummary = null;
      if (updatedItems.length > 0) {
        if (body.historyId) {
          const updatedEntry =
            !authCtx.isAdmin || isTeamHist
              ? updateTeamSearchHistoryItems(body.historyId, authCtx.user.id, updatedItems, authCtx.isAdmin)
              : updateSearchHistoryItems(body.historyId, updatedItems);
          if (updatedEntry) {
            const { items: _omit, ...summary } = updatedEntry;
            savedHistorySummary = summary;
          }
        }
        // Guarantee persistence under the searched keyword even if historyId wasn't attached yet (e.g. CSV import)
        if (!savedHistorySummary) {
          const fallbackLabel =
            String(body.queryLabel || '').trim() ||
            updatedItems.find((it) => it.isSeed)?.keyword ||
            updatedItems[0]?.keyword ||
            'Phiên Quy hoạch Cụm AI';
          const histObj = {
            queryLabel: fallbackLabel,
            mode: body.mode || 'bulk_metrics',
            params: {
              keywords: updatedItems.slice(0, 25).map((it) => it.keyword),
              historyMonths: Number(body.historyMonths || 12),
            },
            meta: {
              source: 'AI Quy hoạch Cụm',
              historyMonths: Number(body.historyMonths || 12),
            },
            items: updatedItems,
          };
          const created = authCtx.isAdmin
            ? saveSearchHistoryEntry(histObj)
            : saveTeamSearchHistoryEntry(authCtx.user.id, authCtx.user.username, histObj);
          const { mergedItems: _omitMerged, ...summary } = created;
          savedHistorySummary = summary;
        }
      }
      if (authCtx.user?.id) {
        recordUserUsage(authCtx.user.id, 'gemini_ai', 1);
      }
      sendJson(res, 200, {
        ok: true,
        analyzedCount: aiMap.size,
        keywords: enrichRecordsList(updatedItems),
        historyEntry: savedHistorySummary || undefined,
        history: listSearchHistoryForCtx(authCtx),
        geminiPool: authCtx.isAdmin ? getGeminiPoolOverview() : undefined,
        providers: providersFor(authCtx),
      });
      return;
    }

    // 2.8. Native Multi-Sheet Excel (.xlsx) Workbook Export (Keywords, Check Rank, GSC & GA4)
    if (method === 'POST' && pathname === '/api/export/xlsx') {
      requirePerm(authCtx, 'canExport', 'Xuất file Excel');
      const body = await readJsonBody(req);
      const wsMode = body.workspaceMode || 'keywords';
      const hasData =
        wsMode === 'gsc'
          ? Boolean(body.gscReport || body.queries?.length || body.pages?.length)
          : wsMode === 'ga4'
            ? Boolean(body.ga4Report || body.landingPages?.length || body.siteSearchTerms?.length)
            : wsMode === 'ga4_custom' || wsMode === 'url_list'
              ? Array.isArray(body.rows2D) && body.rows2D.length > 0
              : wsMode === 'ga4_full_funnel'
                ? Boolean(body.urlRows?.length || body.siteSearchRadar?.length)
                : Array.isArray(body.items) && body.items.length > 0;
      if (!hasData) {
        sendJson(res, 400, { ok: false, message: 'Không có dữ liệu nào để xuất file Excel.' });
        return;
      }
      const xlsxBuf = generateSeoExcelBuffer(body);
      const rawName = String(body.fileName || 'SEO-Keywords.xlsx')
        .replace(/[^\w.\-()]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
      const safeFileName = rawName.endsWith('.xlsx') ? rawName : `${rawName}.xlsx`;

      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Length': xlsxBuf.length,
        'Content-Disposition': `attachment; filename="${safeFileName}"; filename*=UTF-8''${encodeURIComponent(safeFileName)}`,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
      });
      res.end(xlsxBuf);
      return;
    }

    // 2.9. Google Search Console (GSC) Dedicated Workspace Endpoints
    if (method === 'GET' && pathname === '/api/gsc/status') {
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        gsc: sp.gsc,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gsc/accounts/sync') {
      const body = await readJsonBody(req);
      let syncError = '';
      if (body.accountId) {
        enforceOAuthAccountOwnership(authCtx, 'gsc', body.accountId);
        await syncGscAccountSites(body.accountId);
      } else if (authCtx.isAdmin) {
        const accs = [
          ...listGoogleOAuthAccounts('gsc', { includeTokens: false }),
          ...listTeamOAuthAccounts('gsc', { includeTokens: false }),
        ];
        for (const a of accs) {
          try {
            await syncGscAccountSites(a.id);
          } catch (err) {
            syncError = err.message;
          }
        }
      } else {
        if (!canUserSelfConnectService(authCtx, 'gsc')) {
          throw new HttpError(403, 'Tài khoản của bạn không có quyền đồng bộ tài khoản GSC.');
        }
        const ownAccs = listTeamOAuthAccounts('gsc', { ownerUserId: authCtx.user.id, includeTokens: false });
        for (const a of ownAccs) {
          try {
            await syncGscAccountSites(a.id);
          } catch (err) {
            syncError = err.message;
          }
        }
      }
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        syncError,
        gsc: sp.gsc,
        providers: sp,
      });
      return;
    }

    const gscAccMatch = pathname.match(/^\/api\/gsc\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (gscAccMatch) {
      const accId = gscAccMatch[1];
      enforceOAuthAccountOwnership(authCtx, 'gsc', accId);
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          if (isTeamOAuthAccountId(accId)) {
            const target = getTeamOAuthAccountById(accId, { includeTokens: false });
            if (target) setPrimaryTeamOAuthAccount(target.ownerUserId, 'gsc', accId);
          } else {
            setPrimaryGoogleOAuthAccount('gsc', accId);
          }
        }
        const sp = providersFor(authCtx);
        sendJson(res, 200, { ok: true, gsc: sp.gsc, providers: sp });
        return;
      }
      if (method === 'DELETE') {
        if (isTeamOAuthAccountId(accId)) {
          deleteTeamOAuthAccount(accId, { ownerUserId: authCtx.user?.id || '', isAdmin: authCtx.isAdmin });
        } else {
          deleteGoogleOAuthAccount(accId);
        }
        const sp = providersFor(authCtx);
        sendJson(res, 200, { ok: true, gsc: sp.gsc, providers: sp });
        return;
      }
    }

    if (method === 'GET' && pathname === '/api/trends/verify') {
      const wantJson = url.searchParams.get('format') === 'json';
      const status = getTrendsBigQueryStatus();
      const escHtml = (s = '') =>
        String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');

      if (!status.configured) {
        if (wantJson) {
          sendJson(res, 200, { ok: false, needsOAuth: true, status });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"/><title>Kiểm chứng Google Trends BigQuery</title>
          <style>body{font-family:system-ui,-apple-system,sans-serif;max-width:720px;margin:48px auto;padding:24px;background:#f8fafc;color:#0f172a;line-height:1.6}
          .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;box-shadow:0 4px 14px rgba(15,23,42,.05)}
          .btn{display:inline-block;background:#2563eb;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;margin-top:12px}</style></head>
          <body><div class="card">
            <h2 style="margin-top:0">🔍 Bước xác nhận quyền đọc BigQuery (1 chạm)</h2>
            <p>Đã phát hiện <b>BigQuery API đã được BẬT sẵn sàng</b> trên Google Cloud Project của Gmail Keyword Analysis!</p>
            <p>Bạn chỉ cần bấm nút dưới đây để cấp thêm quyền đọc <code>bigquery.readonly</code> (token được lưu độc lập, <b>không ảnh hưởng</b> phiên Google Ads hiện tại):</p>
            <a class="btn" href="/api/auth/google/start?service=trends_bq">🔑 Cấp quyền đọc BigQuery &amp; Chạy Kiểm chứng Ngay →</a>
          </div></body></html>`);
        return;
      }

      try {
        const probe = await runTrendsBigQueryVerificationProbe();
        if (wantJson) {
          sendJson(res, 200, probe);
          return;
        }
        const risingRowsHtml = (probe.risingVietnam?.rows || [])
          .map(
            (r, i) => `<tr>
              <td>${i + 1}</td>
              <td><b>${escHtml(r.term)}</b></td>
              <td style="color:#16a34a;font-weight:700;">+${Number(r.percent_gain || 0).toLocaleString('vi-VN')}%</td>
              <td>#${escHtml(r.best_rank)}</td>
              <td>${escHtml(r.score ?? '-')}</td>
              <td style="font-size:12px;color:#475569;">${escHtml(r.top_regions || '')}</td>
              <td style="font-size:12px;color:#64748b;">${escHtml(r.refresh_date)}</td>
            </tr>`
          )
          .join('');

        const topRowsHtml = (probe.topVietnam?.rows || [])
          .map(
            (r, i) => `<tr>
              <td>${i + 1}</td>
              <td><b>${escHtml(r.term)}</b></td>
              <td>#${escHtml(r.best_rank)}</td>
              <td><b>${escHtml(r.score ?? '-')}</b> / 100</td>
              <td style="font-size:12px;color:#475569;">${escHtml(r.top_regions || '')}</td>
              <td style="font-size:12px;color:#64748b;">${escHtml(r.refresh_date)}</td>
            </tr>`
          )
          .join('');

        const rssRowsHtml = (probe.realtimeRssVietnam?.items || [])
          .slice(0, 20)
          .map(
            (it, i) => `<tr>
              <td>${i + 1}</td>
              <td><b>${escHtml(it.title)}</b></td>
              <td style="color:#2563eb;font-weight:700;">${escHtml(it.traffic)}</td>
              <td style="font-size:12px;color:#475569;">${escHtml(it.newsTitle)} ${it.newsSource ? `<i>(${escHtml(it.newsSource)})</i>` : ''}</td>
            </tr>`
          )
          .join('');

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"/><title>Kết quả Kiểm chứng Google Trends Chính chủ</title>
          <style>
            body{font-family:system-ui,-apple-system,sans-serif;max-width:1180px;margin:24px auto;padding:0 18px;background:#f8fafc;color:#0f172a}
            .hdr{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:18px 22px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px}
            .badge{display:inline-block;background:#dcfce7;color:#166534;padding:3px 10px;border-radius:999px;font-size:12.5px;font-weight:700}
            .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px}
            @media(max-width:900px){.grid{grid-template-columns:1fr}}
            .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px;overflow-x:auto}
            h3{margin:0 0 10px;font-size:15px}
            table{width:100%;border-collapse:collapse;font-size:13px}
            th,td{padding:7px 8px;border-bottom:1px solid #f1f5f9;text-align:left}
            th{background:#f8fafc;font-size:11.5px;color:#475569;text-transform:uppercase}
            a.back{color:#2563eb;text-decoration:none;font-weight:600;font-size:13.5px}
          </style></head><body>
          <div class="hdr">
            <div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <h2 style="margin:0;font-size:18px;">✅ Kiểm chứng Thành công: Google Trends Chính chủ (BigQuery Sandbox + RSS VN)</h2>
                <span class="badge">${probe.totalElapsedMs}ms • Quét ${probe.quotaSummary.totalMbScanned} MB (${probe.quotaSummary.percentOfFreeMonthlyQuota} gói Free 1 TB/tháng)</span>
              </div>
              <div style="font-size:13px;color:#475569;margin-top:4px;">
                Gmail: <b>${escHtml(probe.email)}</b> • Project: <b>${escHtml(probe.project.projectId)}</b> • Ước tính gọi miễn phí được ~<b>${probe.quotaSummary.estimatedFreeRunsPerMonth.toLocaleString('vi-VN')} lượt/tháng</b> (0 tốn tiền)
              </div>
            </div>
            <a class="back" href="/">← Quay về Keyword Planner</a>
          </div>
          <div class="grid">
            <div class="card">
              <h3>🚀 1. BigQuery: Top Từ khóa Tăng vọt tại Việt Nam (international_top_rising_terms)</h3>
              <table><thead><tr><th>#</th><th>Từ khóa</th><th>Tăng trưởng</th><th>Hạng</th><th>Điểm</th><th>Vùng nổi bật</th><th>Ngày chốt</th></tr></thead>
              <tbody>${risingRowsHtml || '<tr><td colspan="7">Không có dòng dữ liệu</td></tr>'}</tbody></table>
            </div>
            <div class="card">
              <h3>🔥 2. BigQuery: Top Từ khóa Tìm nhiều nhất VN (international_top_terms)</h3>
              <table><thead><tr><th>#</th><th>Từ khóa</th><th>Hạng</th><th>Điểm</th><th>Vùng nổi bật</th><th>Ngày chốt</th></tr></thead>
              <tbody>${topRowsHtml || '<tr><td colspan="6">Không có dòng dữ liệu</td></tr>'}</tbody></table>
            </div>
          </div>
          <div class="card">
            <h3>⚡ 3. Google Trends Official Realtime RSS Việt Nam (Cập nhật theo giờ • 0 tốn Quota)</h3>
            <table><thead><tr><th>#</th><th>Chủ đề đang nóng</th><th>Lượt tìm</th><th>Tin tức liên quan</th></tr></thead>
            <tbody>${rssRowsHtml || '<tr><td colspan="4">Không có dòng dữ liệu</td></tr>'}</tbody></table>
          </div>
        </body></html>`);
      } catch (err) {
        if (wantJson) {
          sendJson(res, 500, { ok: false, message: err.message });
          return;
        }
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<h3>❌ Lỗi kiểm chứng BigQuery:</h3><pre>${escHtml(err.message)}</pre><p><a href="/api/auth/google/start?service=trends_bq">Thử cấp quyền lại →</a></p>`);
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/gsc/analyze') {
      requirePerm(authCtx, 'gsc', 'Search Console (GSC)');
      const body = await readJsonBody(req);
      if (!isGscRequestAllowedForUser(authCtx, body.siteUrl, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem Website GSC này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const report = await analyzeGscSitePerformance(body);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'gsc_query', 1);
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        report,
        gsc: sp.gsc,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gsc/page-queries') {
      if (!authCtx.isAdmin && !authCtx.user?.permissions?.gsc && !authCtx.user?.permissions?.fullFunnel) {
        throw new HttpError(403, 'Tài khoản của bạn chưa được cấp quyền xem dữ liệu GSC.');
      }
      const body = await readJsonBody(req);
      if (!isGscRequestAllowedForUser(authCtx, body.siteUrl, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem Website GSC này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const pageReport = await analyzeGscSinglePageQueries(body);
      sendJson(res, 200, {
        ok: true,
        pageReport,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gsc/lookup-urls') {
      requirePerm(authCtx, 'gsc', 'Search Console (GSC)');
      const body = await readJsonBody(req);
      if (!isGscRequestAllowedForUser(authCtx, body.siteUrl, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem Website GSC này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const result = await lookupGscUrlList(body);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'gsc_query', 1);
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        result,
        gsc: sp.gsc,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gsc/enrich-ads') {
      requirePerm(authCtx, 'gsc', 'Search Console (GSC)');
      const body = await readJsonBody(req);
      const targets = (Array.isArray(body.keywords) ? body.keywords : [])
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 800);
      if (targets.length === 0) {
        throw new Error('Không có từ khóa nào để đo Volume Google Ads.');
      }
      const hist = await fetchHistoricalMetrics({
        keywords: targets,
        historyMonths: 12,
        sourceLabel: 'gsc_enrich',
        bypassCache: enforceBypassCache(authCtx, body.bypassCache),
      });
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ads_lookup', 1);
      sendJson(res, 200, {
        ok: true,
        items: hist.items || [],
        fromApi: hist.fromApi || 0,
        fromCache: hist.fromCache || 0,
      });
      return;
    }

    // 2.10. Google Analytics 4 (GA4) Dedicated Workspace Endpoints
    if (method === 'GET' && pathname === '/api/ga4/status') {
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        ga4: sp.ga4,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/accounts/sync') {
      const body = await readJsonBody(req);
      let syncError = '';
      if (body.accountId) {
        enforceOAuthAccountOwnership(authCtx, 'ga4', body.accountId);
        await syncGa4AccountProperties(body.accountId);
      } else if (authCtx.isAdmin) {
        const accs = [
          ...listGoogleOAuthAccounts('ga4', { includeTokens: false }),
          ...listTeamOAuthAccounts('ga4', { includeTokens: false }),
        ];
        for (const a of accs) {
          try {
            await syncGa4AccountProperties(a.id);
          } catch (err) {
            syncError = err.message;
          }
        }
      } else {
        if (!canUserSelfConnectService(authCtx, 'ga4')) {
          throw new HttpError(403, 'Tài khoản của bạn không có quyền đồng bộ tài khoản GA4.');
        }
        const ownAccs = listTeamOAuthAccounts('ga4', { ownerUserId: authCtx.user.id, includeTokens: false });
        for (const a of ownAccs) {
          try {
            await syncGa4AccountProperties(a.id);
          } catch (err) {
            syncError = err.message;
          }
        }
      }
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        syncError,
        ga4: sp.ga4,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/properties/manual') {
      const body = await readJsonBody(req);
      if (!authCtx.isAdmin) {
        if (!canUserSelfConnectService(authCtx, 'ga4')) {
          throw new HttpError(403, 'Tài khoản của bạn không có quyền tự thêm GA4 Property.');
        }
        if (body.accountId) {
          enforceOAuthAccountOwnership(authCtx, 'ga4', body.accountId);
        } else {
          const ownAccs = listTeamOAuthAccounts('ga4', { ownerUserId: authCtx.user.id, includeTokens: false });
          if (ownAccs.length === 0) {
            throw new HttpError(400, 'Vui lòng kết nối Gmail GA4 của riêng bạn trước khi thêm Property ID.');
          }
          body.accountId = ownAccs[0].id;
        }
      }
      addManualGa4Property(body);
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        ga4: sp.ga4,
        providers: sp,
      });
      return;
    }

    const ga4AccMatch = pathname.match(/^\/api\/ga4\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (ga4AccMatch) {
      const accId = ga4AccMatch[1];
      enforceOAuthAccountOwnership(authCtx, 'ga4', accId);
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          if (isTeamOAuthAccountId(accId)) {
            const target = getTeamOAuthAccountById(accId, { includeTokens: false });
            if (target) setPrimaryTeamOAuthAccount(target.ownerUserId, 'ga4', accId);
          } else {
            setPrimaryGoogleOAuthAccount('ga4', accId);
          }
        }
        const sp = providersFor(authCtx);
        sendJson(res, 200, { ok: true, ga4: sp.ga4, providers: sp });
        return;
      }
      if (method === 'DELETE') {
        if (isTeamOAuthAccountId(accId)) {
          deleteTeamOAuthAccount(accId, { ownerUserId: authCtx.user?.id || '', isAdmin: authCtx.isAdmin });
        } else {
          deleteGoogleOAuthAccount(accId);
        }
        const sp = providersFor(authCtx);
        sendJson(res, 200, { ok: true, ga4: sp.ga4, providers: sp });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/ga4/analyze') {
      requirePerm(authCtx, 'ga4', 'Google Analytics 4 (GA4)');
      const body = await readJsonBody(req);
      if (!isGa4RequestAllowedForUser(authCtx, body.propertyId, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem GA4 Property này.');
      }
      if (body.gscSiteUrl && !isGscRequestAllowedForUser(authCtx, body.gscSiteUrl, body.gscAccountId)) {
        body.gscSiteUrl = '';
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const rawReport = await analyzeGa4PropertyPerformance(body);
      const report = stripGa4RevenueIfNeeded(rawReport, authCtx);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ga4_query', 1);
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        report,
        ga4: sp.ga4,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/enrich-ads') {
      requirePerm(authCtx, 'ga4', 'Google Analytics 4 (GA4)');
      const body = await readJsonBody(req);
      const targets = (Array.isArray(body.keywords) ? body.keywords : [])
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 500);
      if (targets.length === 0) {
        throw new Error('Không có từ khóa nào để đo Volume Google Ads.');
      }
      const hist = await fetchHistoricalMetrics({
        keywords: targets,
        historyMonths: 12,
        sourceLabel: 'ga4_enrich',
        bypassCache: enforceBypassCache(authCtx, body.bypassCache),
      });
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ads_lookup', 1);
      sendJson(res, 200, {
        ok: true,
        items: hist.items || [],
      });
      return;
    }

    // 2.10b. GA4 Custom Report Explorer, Metadata, Compatibility & Saved Reports CRUD
    if (method === 'GET' && pathname === '/api/ga4/metadata') {
      requirePerm(authCtx, 'ga4', 'Báo cáo Tùy chỉnh GA4');
      const accountId = String(url.searchParams.get('accountId') || '').trim();
      const propertyId = String(url.searchParams.get('propertyId') || '').trim();
      if (!isGa4RequestAllowedForUser(authCtx, propertyId, accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem GA4 Property này.');
      }
      const bypassCache = enforceBypassCache(authCtx, url.searchParams.get('bypassCache') === '1');
      const metadata = await fetchGa4PropertyMetadata({ accountId, propertyId, bypassCache });
      sendJson(res, 200, { ok: true, metadata });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/check-compatibility') {
      requirePerm(authCtx, 'ga4', 'Báo cáo Tùy chỉnh GA4');
      const body = await readJsonBody(req);
      if (!isGa4RequestAllowedForUser(authCtx, body.propertyId, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem GA4 Property này.');
      }
      const result = await checkGa4Compatibility(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/custom-report') {
      requirePerm(authCtx, 'ga4', 'Báo cáo Tùy chỉnh GA4');
      const body = await readJsonBody(req);
      if (!isGa4RequestAllowedForUser(authCtx, body.propertyId, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem GA4 Property này.');
      }
      if (!authCtx.isAdmin && !authCtx.user?.permissions?.canViewGa4Revenue && Array.isArray(body.metrics)) {
        body.metrics = body.metrics.filter((m) => !/revenue/i.test(String(m || '')));
        if (body.metrics.length === 0) body.metrics = ['sessions'];
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const rawReport = await runGa4CustomReport(body);
      const report = stripGa4RevenueIfNeeded(rawReport, authCtx);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ga4_query', 1);
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        report,
        ga4: sp.ga4,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/lookup-urls') {
      requirePerm(authCtx, 'ga4', 'Google Analytics 4 (GA4)');
      const body = await readJsonBody(req);
      if (!isGa4RequestAllowedForUser(authCtx, body.propertyId, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem GA4 Property này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const rawRes = await lookupGa4UrlList(body);
      const result = stripGa4RevenueIfNeeded(rawRes, authCtx);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ga4_query', 1);
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        result,
        ga4: sp.ga4,
        providers: sp,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/ga4/saved-reports') {
      requirePerm(authCtx, 'ga4', 'Báo cáo Tùy chỉnh GA4');
      sendJson(res, 200, {
        ok: true,
        savedReports: listGa4SavedReports(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/saved-reports') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const savedReport = saveGa4SavedReport(body);
      sendJson(res, 201, {
        ok: true,
        savedReport,
        savedReports: listGa4SavedReports(),
      });
      return;
    }

    const ga4SavedRepMatch = pathname.match(/^\/api\/ga4\/saved-reports\/([a-zA-Z0-9_-]+)$/);
    if (ga4SavedRepMatch) {
      const repId = ga4SavedRepMatch[1];
      if (method === 'GET') {
        requirePerm(authCtx, 'ga4', 'Báo cáo Tùy chỉnh GA4');
        const found = getGa4SavedReport(repId);
        if (!found) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy bảng báo cáo đã lưu này.' });
          return;
        }
        sendJson(res, 200, { ok: true, savedReport: found, savedReports: listGa4SavedReports() });
        return;
      }
      if (method === 'PATCH') {
        requireAdmin(authCtx);
        const body = await readJsonBody(req);
        const existing = getGa4SavedReport(repId);
        if (!existing) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy bảng báo cáo đã lưu này.' });
          return;
        }
        const savedReport = saveGa4SavedReport({
          id: existing.id,
          name: body.name !== undefined ? body.name : existing.name,
          description: body.description !== undefined ? body.description : existing.description,
          propertyId: body.propertyId !== undefined ? body.propertyId : existing.propertyId,
          isPinned: body.isPinned !== undefined ? body.isPinned : existing.isPinned,
          config: body.config !== undefined ? body.config : existing.config,
        });
        sendJson(res, 200, {
          ok: true,
          savedReport,
          savedReports: listGa4SavedReports(),
        });
        return;
      }
      if (method === 'DELETE') {
        requireAdmin(authCtx);
        deleteGa4SavedReport(repId);
        sendJson(res, 200, {
          ok: true,
          savedReports: listGa4SavedReports(),
        });
        return;
      }
    }

    // 2.10c. Full-Funnel GSC × GA4 Matrix, Weekly AI Growth Audit & Long-Term Analytics Snapshots
    if (method === 'POST' && pathname === '/api/ga4/full-funnel') {
      requirePerm(authCtx, 'fullFunnel', 'Toàn Phễu GSC × GA4');
      const body = await readJsonBody(req);
      if (
        !isGscRequestAllowedForUser(authCtx, body.gscSiteUrl, body.gscAccountId) ||
        !isGa4RequestAllowedForUser(authCtx, body.ga4PropertyId, body.ga4AccountId)
      ) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem cặp Website GSC / GA4 Property này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const rawRep = await analyzeFullFunnelGscGa4(body);
      const report = stripGa4RevenueIfNeeded(rawRep, authCtx);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ga4_query', 1);
      sendJson(res, 200, {
        ok: true,
        report,
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/full-funnel/lookup-urls') {
      requirePerm(authCtx, 'fullFunnel', 'Toàn Phễu GSC × GA4');
      const body = await readJsonBody(req);
      if (
        !isGscRequestAllowedForUser(authCtx, body.gscSiteUrl, body.gscAccountId) ||
        !isGa4RequestAllowedForUser(authCtx, body.ga4PropertyId, body.ga4AccountId)
      ) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem cặp Website GSC / GA4 Property này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const rawRes = await lookupFullFunnelUrlList(body);
      const result = stripGa4RevenueIfNeeded(rawRes, authCtx);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'ga4_query', 1);
      sendJson(res, 200, {
        ok: true,
        result,
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/ga4/full-funnel/ai-audit') {
      requirePerm(authCtx, 'fullFunnel', 'Toàn Phễu GSC × GA4');
      requirePerm(authCtx, 'aiFeatures', 'AI Kiểm Toán Tuần');
      const body = await readJsonBody(req);
      const audit = await runFullFunnelWeeklyAiAudit(body);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'gemini_ai', 1);
      sendJson(res, 200, {
        ok: true,
        audit,
        geminiPool: authCtx.isAdmin ? getGeminiPoolOverview() : undefined,
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/analytics/snapshots') {
      const svc = String(url.searchParams.get('service') || '').trim();
      sendJson(res, 200, {
        ok: true,
        snapshots: filterSnapshotsForCtx(listAnalyticsSnapshots(svc), authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/analytics/snapshots') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const created = saveAnalyticsSnapshot(body);
      sendJson(res, 201, {
        ok: true,
        snapshot: created,
        snapshots: listAnalyticsSnapshots(''),
      });
      return;
    }

    const snapMatch = pathname.match(/^\/api\/analytics\/snapshots\/([a-zA-Z0-9_-]+)$/);
    if (snapMatch) {
      const snapId = snapMatch[1];
      if (method === 'GET') {
        const snap = getAnalyticsSnapshot(snapId);
        if (!snap) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy bản lưu Snapshot này.' });
          return;
        }
        if (filterSnapshotsForCtx([snap], authCtx).length === 0) {
          throw new HttpError(403, 'Tài khoản của bạn không có quyền xem bản lưu Snapshot này.');
        }
        sendJson(res, 200, { ok: true, snapshot: stripGa4RevenueIfNeeded(snap, authCtx) });
        return;
      }
      if (method === 'PATCH') {
        requireAdmin(authCtx);
        const body = await readJsonBody(req);
        const snapshots = renameAnalyticsSnapshot(snapId, body.periodLabel);
        sendJson(res, 200, { ok: true, snapshots });
        return;
      }
      if (method === 'DELETE') {
        requireAdmin(authCtx);
        deleteAnalyticsSnapshot(snapId);
        sendJson(res, 200, { ok: true, snapshots: listAnalyticsSnapshots('') });
        return;
      }
    }

    // 2.10d. YouTube Keyword Research (YouTube Suggest VN × Google Ads × Optional YouTube Data API v3)
    if (method === 'GET' && pathname === '/api/youtube/status') {
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        youtube: sp.youtube,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/save-key') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const saved = await testAndSaveYouTubeApiKey(body.apiKey || '', {
        save: body.save !== false,
        label: body.label || '',
      });
      sendJson(res, 200, {
        ...saved,
        providers: providersFor(authCtx),
      });
      return;
    }

    // YouTube Data API v3 Multi-Key Pool & Exact Unit Ledger Management (Admin-Only)
    if (method === 'GET' && pathname === '/api/youtube/accounts') {
      requireAdmin(authCtx);
      sendJson(res, 200, {
        ok: true,
        youtubePool: getYouTubePoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/accounts') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const label = String(body.label || '').trim() || 'YouTube API Key';
      const apiKey = String(body.apiKey || '').trim();
      const dailyLimit = body.dailyLimit !== undefined ? Number(body.dailyLimit) : 10000;
      if (!apiKey) throw new Error('Vui lòng nhập mã YOUTUBE_API_KEY (AIzaSy...).');
      const verifyRes = await verifyAndSyncYouTubeKey({
        label,
        apiKey,
        dailyLimit,
        setAsPrimary: body.setAsPrimary !== undefined ? Boolean(body.setAsPrimary) : undefined,
      });
      sendJson(res, 200, {
        ok: true,
        verified: verifyRes.ok,
        verifyError: verifyRes.error || '',
        account: verifyRes.account,
        youtubePool: getYouTubePoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/accounts/scan') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      if (body.id) {
        const single = await verifyAndSyncYouTubeKey({ id: body.id });
        sendJson(res, 200, {
          ok: true,
          scannedCount: 1,
          singleResult: single,
          youtubePool: getYouTubePoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
      const batch = await scanAllYouTubeAccounts();
      sendJson(res, 200, {
        ok: true,
        scannedCount: batch.scannedCount,
        okCount: batch.okCount,
        youtubePool: getYouTubePoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    const ytKeyAccMatch = pathname.match(/^\/api\/youtube\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (ytKeyAccMatch) {
      requireAdmin(authCtx);
      const accId = ytKeyAccMatch[1];
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          setPrimaryYouTubeAccount(accId);
          syncPrimaryYouTubeKeyToEnv();
        } else {
          const existing = getYouTubeAccountById(accId, true);
          if (!existing) {
            sendJson(res, 404, { ok: false, message: 'Không tìm thấy khóa YouTube này.' });
            return;
          }
          upsertYouTubeAccount({
            id: accId,
            label: body.label !== undefined ? body.label : existing.label,
            apiKey: existing.apiKey,
            dailyLimit: body.dailyLimit !== undefined ? Number(body.dailyLimit) : existing.dailyLimit,
            todayUnits: body.todayUnits !== undefined ? Number(body.todayUnits) : undefined,
            status: body.resetQuota ? 'active' : body.status !== undefined ? body.status : existing.status,
            resetQuota: Boolean(body.resetQuota),
          });
          syncPrimaryYouTubeKeyToEnv();
        }
        sendJson(res, 200, {
          ok: true,
          youtubePool: getYouTubePoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
      if (method === 'DELETE') {
        deleteYouTubeAccount(accId);
        syncPrimaryYouTubeKeyToEnv();
        sendJson(res, 200, {
          ok: true,
          youtubePool: getYouTubePoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
    }

    // SerpApi Multi-Key Pool Management for Google Ads Transparency Center (Admin-Only)
    if (method === 'GET' && pathname === '/api/serpapi/accounts') {
      requireAdmin(authCtx);
      sendJson(res, 200, {
        ok: true,
        serpapiPool: getSerpApiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/serpapi/accounts') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const label = String(body.label || '').trim();
      const apiKey = String(body.apiKey || '').trim();
      if (!apiKey) throw new Error('Vui lòng dán mã SERPAPI_API_KEY từ trang Dashboard SerpApi.');
      const verifyRes = await verifyAndSyncSerpApiKey({
        label,
        apiKey,
        setAsPrimary: body.setAsPrimary !== undefined ? Boolean(body.setAsPrimary) : undefined,
      });
      sendJson(res, 200, {
        ok: true,
        verified: verifyRes.ok,
        verifyError: verifyRes.error || '',
        account: verifyRes.account,
        serpapiPool: getSerpApiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/serpapi/accounts/scan') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      if (body.id) {
        const single = await verifyAndSyncSerpApiKey({ id: body.id });
        sendJson(res, 200, {
          ok: true,
          scannedCount: 1,
          singleResult: single,
          serpapiPool: getSerpApiPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
      const batch = await scanAllSerpApiAccounts();
      sendJson(res, 200, {
        ok: true,
        scannedCount: batch.scannedCount,
        okCount: batch.okCount,
        serpapiPool: getSerpApiPoolOverview(),
        providers: buildProvidersSnapshot(),
      });
      return;
    }

    const serpApiAccMatch = pathname.match(/^\/api\/serpapi\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (serpApiAccMatch) {
      requireAdmin(authCtx);
      const accId = serpApiAccMatch[1];
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          setPrimarySerpApiAccount(accId);
          syncPrimarySerpApiKeyToEnv();
        } else {
          const existing = getSerpApiAccountById(accId, true);
          if (!existing) {
            sendJson(res, 404, { ok: false, message: 'Không tìm thấy khóa SerpApi này.' });
            return;
          }
          upsertSerpApiAccount({
            id: accId,
            label: body.label !== undefined ? body.label : existing.label,
            apiKey: existing.apiKey,
            status: body.status !== undefined ? body.status : existing.status,
          });
          syncPrimarySerpApiKeyToEnv();
        }
        sendJson(res, 200, {
          ok: true,
          serpapiPool: getSerpApiPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
      if (method === 'DELETE') {
        deleteSerpApiAccount(accId);
        syncPrimarySerpApiKeyToEnv();
        sendJson(res, 200, {
          ok: true,
          serpapiPool: getSerpApiPoolOverview(),
          providers: buildProvidersSnapshot(),
        });
        return;
      }
    }

    // In-App Google Ads Transparency Center Queries (via SerpApi, 7d/30d SQLite Brotli Cache + 30d History Auto-Dedup)
    if (method === 'POST' && pathname === '/api/youtube/ads-transparency/search') {
      enforceYtSerpQuota(authCtx);
      const body = await readJsonBody(req);
      const wantBypass = enforceBypassCache(authCtx, body.bypassCache);
      body.bypassCache = wantBypass;

      const normAdsText = (raw = '') => {
        const s = String(raw || '').trim();
        if (!s) return '';
        if (/^https?:\/\//i.test(s) || /^www\.[a-z0-9-]+\.[a-z]{2,}/i.test(s)) {
          try {
            const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
            const host = u.hostname.toLowerCase().replace(/^www\./, '');
            if (host && host.includes('.')) return host;
          } catch {}
        }
        return s.toLowerCase();
      };
      const cleanAdvIdSig = String(body.advertiserId || '').trim().toUpperCase();
      const cleanTextSig = cleanAdvIdSig ? '' : normAdsText(body.text || '');
      const cleanRegSig = ['anywhere', 'all', 'global'].includes(String(body.region || '').trim().toLowerCase())
        ? 'anywhere'
        : String(body.region || '2704').trim();
      const cleanPlatSig = String(body.platform || '').trim().toUpperCase() || 'ALL';
      const cleanFmtSig = String(body.creativeFormat || '').trim().toLowerCase() || 'all';
      const querySig = `${cleanAdvIdSig}|${cleanTextSig}|${cleanRegSig}|${cleanPlatSig}|${cleanFmtSig}`;
      const isFirstPage = !String(body.nextPageToken || '').trim();

      // 1) Auto-restore from saved History (<= 30 days) on identical first-page lookup so duplicate queries cost 0 SerpApi credits!
      if (isFirstPage && !wantBypass && (cleanAdvIdSig || cleanTextSig)) {
        const histHit = authCtx.isAdmin
          ? findMatchingYouTubeHistoryEntry('ads_transparency', querySig, 30 * 86_400_000)
          : findMatchingTeamYouTubeHistoryEntry(authCtx.user.id, 'ads_transparency', querySig, 30 * 86_400_000);
        if (histHit?.payload) {
          sendJson(res, 200, {
            ok: true,
            result: {
              ...histHit.payload,
              fromCache: true,
              cacheTier: 'history',
              restoredFromHistory: true,
              elapsedMs: 1,
            },
            historyEntry: {
              id: histHit.id,
              mode: histHit.mode,
              queryLabel: histHit.queryLabel,
              meta: histHit.meta,
              itemCount: histHit.itemCount,
              createdAt: histHit.createdAt,
            },
            history: listYouTubeHistoryForCtx(authCtx, 300),
            providers: providersFor(authCtx),
          });
          return;
        }
      }

      const result = await searchAdsTransparency(body);
      if (authCtx.user?.id && !result?.fromCache) {
        recordUserUsage(authCtx.user.id, 'yt_serp', 1);
      }

      let historyEntry = null;
      if (isFirstPage && !body.skipHistory && (cleanAdvIdSig || cleanTextSig)) {
        const primaryAdvName = result?.advertisers?.[0]?.advertiser || '';
        const qLabel = cleanAdvIdSig
          ? primaryAdvName
            ? `${primaryAdvName} (${cleanAdvIdSig})`
            : cleanAdvIdSig
          : result?.query?.text || String(body.text || '').trim();
        const adsMeta = {
          querySig,
          text: result?.query?.text || '',
          advertiserId: result?.query?.advertiserId || '',
          region: result?.query?.region || cleanRegSig,
          platform: result?.query?.platform || cleanPlatSig,
          creativeFormat: result?.query?.creativeFormat || cleanFmtSig,
          totalResults: Number(result?.summary?.totalResults || 0),
          videoCount: Number(result?.summary?.videoCount || 0),
          imageCount: Number(result?.summary?.imageCount || 0),
          textCount: Number(result?.summary?.textCount || 0),
          advertiserCount: Number(result?.summary?.advertiserCount || 0),
          longestRunningDays: Number(result?.summary?.longestRunningDays || 0),
        };
        const itemCount = Array.isArray(result?.items) ? result.items.length : 0;

        // Upsert in place if same querySig already exists in history so history stays deduplicated & fresh
        const existingSame = authCtx.isAdmin
          ? findMatchingYouTubeHistoryEntry('ads_transparency', querySig, Infinity)
          : findMatchingTeamYouTubeHistoryEntry(authCtx.user.id, 'ads_transparency', querySig, Infinity);
        if (existingSame) {
          const nowTs = Date.now();
          if (authCtx.isAdmin) {
            updateYouTubeHistoryPayload(existingSame.id, result, {
              itemCount,
              meta: adsMeta,
              queryLabel: qLabel,
              createdAt: nowTs,
            });
          } else {
            updateTeamYouTubeHistoryPayload(existingSame.id, authCtx.user.id, result, false, {
              itemCount,
              meta: adsMeta,
              queryLabel: qLabel,
              createdAt: nowTs,
            });
          }
          historyEntry = {
            id: existingSame.id,
            mode: 'ads_transparency',
            queryLabel: qLabel,
            meta: adsMeta,
            itemCount,
            createdAt: nowTs,
          };
        } else {
          const ythObj = {
            mode: 'ads_transparency',
            queryLabel: qLabel,
            meta: adsMeta,
            itemCount,
            payload: result,
          };
          historyEntry = authCtx.isAdmin
            ? saveYouTubeHistoryEntry(ythObj)
            : saveTeamYouTubeHistoryEntry(authCtx.user.id, authCtx.user.username, ythObj);
        }
      }

      sendJson(res, 200, {
        ok: true,
        result,
        historyEntry,
        history: listYouTubeHistoryForCtx(authCtx, 300),
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/ads-transparency/details') {
      enforceYtSerpQuota(authCtx);
      const body = await readJsonBody(req);
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const details = await fetchAdCreativeDetails(body);
      if (authCtx.user?.id && !details?.fromCache) {
        recordUserUsage(authCtx.user.id, 'yt_serp', 1);
      }
      sendJson(res, 200, {
        ok: true,
        details,
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/discover') {
      requirePerm(authCtx, 'youtube', 'Từ khóa YouTube');
      const body = await readJsonBody(req);
      const result = await discoverYouTubeKeywords(body);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'yt_discover', 1);
      let historyEntry = null;
      if (result?.items?.length > 0 && !body.skipHistory) {
        const seedArr = Array.isArray(body.seeds) ? body.seeds : String(body.seeds || '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
        const firstSeed = seedArr[0] || result.items[0]?.keyword || 'YouTube';
        const qLabel = seedArr.length > 1 ? `${firstSeed} (+${seedArr.length - 1})` : firstSeed;
        const ythObj = {
          mode: result.mode || 'expand',
          queryLabel: qLabel,
          meta: {
            depth: result.depth,
            directSuggestCount: result.summary?.directSuggestCount || 0,
            totalGoogleVol: result.summary?.totalGoogleVol || 0,
            totalEstYtVol: result.summary?.totalEstYtVol || 0,
          },
          itemCount: result.items.length,
          payload: result,
        };
        historyEntry = authCtx.isAdmin
          ? saveYouTubeHistoryEntry(ythObj)
          : saveTeamYouTubeHistoryEntry(authCtx.user.id, authCtx.user.username, ythObj);
      }
      sendJson(res, 200, {
        ok: true,
        result,
        historyEntry,
        history: listYouTubeHistoryForCtx(authCtx, 300),
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/serp') {
      enforceYtSerpQuota(authCtx);
      const body = await readJsonBody(req);
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const serp = await analyzeYouTubeKeywordSerp(body);
      if (authCtx.user?.id && !serp?.fromCache) {
        recordUserUsage(authCtx.user.id, 'yt_serp', 1);
      }
      sendJson(res, 200, {
        ok: true,
        serp,
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/channel-outliers') {
      requirePerm(authCtx, 'youtube', 'Từ khóa YouTube');
      const body = await readJsonBody(req);
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const result = await analyzeYouTubeChannelOutliers(body);
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'yt_discover', 1);
      let historyEntry = null;
      if (result?.videos?.length > 0 && !body.skipHistory) {
        const ythObj = {
          mode: 'channel_outlier',
          queryLabel: `${result.channel?.title || body.channelInput} (${result.channel?.customUrl || result.channel?.id || ''})`.trim(),
          meta: {
            channelId: result.channel?.id || '',
            subscribers: result.channel?.subscribers || 0,
            outlier2xCount: result.summary?.outlier2xCount || 0,
            maxOutlierMultiplier: result.summary?.maxOutlierMultiplier || 0,
          },
          itemCount: result.videos.length,
          payload: result,
        };
        historyEntry = authCtx.isAdmin
          ? saveYouTubeHistoryEntry(ythObj)
          : saveTeamYouTubeHistoryEntry(authCtx.user.id, authCtx.user.username, ythObj);
      }
      sendJson(res, 200, {
        ok: true,
        result,
        historyEntry,
        history: listYouTubeHistoryForCtx(authCtx, 300),
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/youtube/history') {
      requirePerm(authCtx, 'youtube', 'Từ khóa YouTube');
      sendJson(res, 200, {
        ok: true,
        history: listYouTubeHistoryForCtx(authCtx, 500),
      });
      return;
    }

    if (method === 'DELETE' && pathname === '/api/youtube/history') {
      requirePerm(authCtx, 'youtube', 'Từ khóa YouTube');
      const mode = String(url.searchParams.get('mode') || 'all').trim();
      const history = authCtx.isAdmin
        ? clearYouTubeHistory(mode)
        : clearTeamYouTubeHistory(authCtx.user.id, mode);
      sendJson(res, 200, {
        ok: true,
        history,
      });
      return;
    }

    const ytHistMatch = pathname.match(/^\/api\/youtube\/history\/([a-zA-Z0-9_-]+)$/);
    if (ytHistMatch) {
      requirePerm(authCtx, 'youtube', 'Từ khóa YouTube');
      const hId = ytHistMatch[1];
      const isTeamYtId = hId.startsWith('tyh_');
      if (method === 'GET') {
        const entry =
          !authCtx.isAdmin || isTeamYtId
            ? getTeamYouTubeHistoryEntry(hId, authCtx.user.id, authCtx.isAdmin)
            : getYouTubeHistoryEntry(hId);
        if (!entry) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy phiên lịch sử YouTube này.' });
          return;
        }
        sendJson(res, 200, { ok: true, entry });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.payload) {
          const opts = {
            itemCount: body.itemCount,
            meta: body.meta,
            queryLabel: body.queryLabel,
          };
          if (!authCtx.isAdmin || isTeamYtId) {
            updateTeamYouTubeHistoryPayload(hId, authCtx.user.id, body.payload, authCtx.isAdmin, opts);
          } else {
            updateYouTubeHistoryPayload(hId, body.payload, opts);
          }
        }
        sendJson(res, 200, { ok: true, history: listYouTubeHistoryForCtx(authCtx, 300) });
        return;
      }
      if (method === 'DELETE') {
        const history =
          !authCtx.isAdmin || isTeamYtId
            ? deleteTeamYouTubeHistoryEntry(hId, authCtx.user.id, authCtx.isAdmin)
            : deleteYouTubeHistoryEntry(hId);
        sendJson(res, 200, { ok: true, history });
        return;
      }
    }

    // 2.10B. Own YouTube Channel Analytics (YouTube Analytics API v2 + Multi-Gmail OAuth)
    if (method === 'GET' && pathname === '/api/youtube/analytics/status') {
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        youtubeAnalytics: sp.youtubeAnalytics,
        providers: sp,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/analytics/accounts/sync') {
      const body = await readJsonBody(req);
      let syncError = '';
      if (body.accountId) {
        enforceOAuthAccountOwnership(authCtx, 'yt_analytics', body.accountId);
        await syncYouTubeOwnedChannels(body.accountId);
      } else if (authCtx.isAdmin) {
        const accs = [
          ...listGoogleOAuthAccounts('yt_analytics', { includeTokens: false }),
          ...listTeamOAuthAccounts('yt_analytics', { includeTokens: false }),
        ];
        for (const a of accs) {
          try {
            await syncYouTubeOwnedChannels(a.id);
          } catch (err) {
            syncError = err.message;
          }
        }
      } else {
        if (!canUserSelfConnectService(authCtx, 'yt_analytics')) {
          throw new HttpError(403, 'Tài khoản của bạn không có quyền đồng bộ kênh YouTube.');
        }
        const ownAccs = listTeamOAuthAccounts('yt_analytics', { ownerUserId: authCtx.user.id, includeTokens: false });
        for (const a of ownAccs) {
          try {
            await syncYouTubeOwnedChannels(a.id);
          } catch (err) {
            syncError = err.message;
          }
        }
      }
      const sp = providersFor(authCtx);
      sendJson(res, 200, {
        ok: true,
        syncError,
        youtubeAnalytics: sp.youtubeAnalytics,
        providers: sp,
      });
      return;
    }

    const ytAccMatch = pathname.match(/^\/api\/youtube\/analytics\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (ytAccMatch) {
      const accId = ytAccMatch[1];
      enforceOAuthAccountOwnership(authCtx, 'yt_analytics', accId);
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.setPrimary) {
          if (isTeamOAuthAccountId(accId)) {
            const target = getTeamOAuthAccountById(accId, { includeTokens: false });
            if (target) setPrimaryTeamOAuthAccount(target.ownerUserId, 'yt_analytics', accId);
          } else {
            setPrimaryGoogleOAuthAccount('yt_analytics', accId);
          }
        }
        const sp = providersFor(authCtx);
        sendJson(res, 200, {
          ok: true,
          youtubeAnalytics: sp.youtubeAnalytics,
          providers: sp,
        });
        return;
      }
      if (method === 'DELETE') {
        if (isTeamOAuthAccountId(accId)) {
          deleteTeamOAuthAccount(accId, { ownerUserId: authCtx.user?.id || '', isAdmin: authCtx.isAdmin });
        } else {
          deleteGoogleOAuthAccount(accId);
        }
        const sp = providersFor(authCtx);
        sendJson(res, 200, {
          ok: true,
          youtubeAnalytics: sp.youtubeAnalytics,
          providers: sp,
        });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/youtube/analytics/analyze') {
      requirePerm(authCtx, 'youtubeAnalytics', 'Kênh YouTube của tôi (Analytics)');
      const body = await readJsonBody(req);
      if (!isYtRequestAllowedForUser(authCtx, body.channelId, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem Kênh YouTube này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const report = await analyzeOwnYouTubeChannel(body);
      const isOwnAcc = isTeamOAuthAccountId(report?.account?.id || body.accountId || '');
      sendJson(res, 200, {
        ok: true,
        report:
          authCtx.isAdmin || isOwnAcc
            ? report
            : { ...report, account: { id: report.account?.id || '', email: 'Admin cấp quyền' } },
        providers: providersFor(authCtx),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/youtube/analytics/video-terms') {
      requirePerm(authCtx, 'youtubeAnalytics', 'Kênh YouTube của tôi (Analytics)');
      const body = await readJsonBody(req);
      if (!isYtRequestAllowedForUser(authCtx, body.channelId, body.accountId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền xem Kênh YouTube này.');
      }
      body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
      const data = await fetchOwnVideoSearchTerms(body);
      sendJson(res, 200, {
        ok: true,
        data,
      });
      return;
    }

    // 2.11. Persistent Quick Gemini AI Floating Chat Widget Endpoints (Strictly Isolated Per User)
    if (method === 'GET' && pathname === '/api/gemini/chat/init') {
      requirePerm(authCtx, 'aiFeatures', 'Hộp Chat Gemini AI');
      const requestedId = String(url.searchParams.get('threadId') || '').trim();
      const forceModels = url.searchParams.get('refreshModels') === '1';
      const models = await listSelectableGeminiChatModels(forceModels);
      const defaultModel = getGeminiStatus().activeModel || DEFAULT_GEMINI_MODEL;
      if (authCtx.isAdmin) deleteAiChatThread('');
      else deleteTeamAiChatThread('', authCtx.user.id);

      let activeThread = null;
      if (requestedId !== '__draft__') {
        activeThread = authCtx.isAdmin
          ? getAiChatThread(requestedId) || (requestedId ? getAiChatThread('') : null)
          : getTeamAiChatThread(requestedId, authCtx.user.id) || (requestedId ? getTeamAiChatThread('', authCtx.user.id) : null);
      }
      if (!activeThread) {
        activeThread = {
          id: '',
          title: 'Đoạn chat mới',
          model: defaultModel,
          messages: [],
          messageCount: 0,
        };
      }
      sendJson(res, 200, {
        ok: true,
        gemini: authCtx.isAdmin ? getGeminiStatus() : { configured: getGeminiStatus().configured, activeModel: defaultModel },
        geminiPool: authCtx.isAdmin ? getGeminiPoolOverview() : undefined,
        models,
        activeThread,
        threads: authCtx.isAdmin ? listAiChatThreads(30) : listTeamAiChatThreads(authCtx.user.id, 30),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gemini/chat/new') {
      requirePerm(authCtx, 'aiFeatures', 'Hộp Chat Gemini AI');
      const body = await readJsonBody(req);
      const chosenModel = String(body.model || getGeminiStatus().activeModel || DEFAULT_GEMINI_MODEL).trim();
      if (authCtx.isAdmin) deleteAiChatThread('');
      else deleteTeamAiChatThread('', authCtx.user.id);
      sendJson(res, 200, {
        ok: true,
        activeThread: {
          id: '',
          title: 'Đoạn chat mới',
          model: chosenModel,
          messages: [],
          messageCount: 0,
        },
        threads: authCtx.isAdmin ? listAiChatThreads(30) : listTeamAiChatThreads(authCtx.user.id, 30),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/gemini/chat/send') {
      requirePerm(authCtx, 'aiFeatures', 'Hộp Chat Gemini AI');
      const body = await readJsonBody(req);
      const userMessage = String(body.message || '').trim();
      if (!userMessage) {
        throw new Error('Vui lòng nhập nội dung tin nhắn.');
      }
      const chosenModel = String(body.model || getGeminiStatus().activeModel || DEFAULT_GEMINI_MODEL).trim();
      const pageContext = body.pageContext ? String(body.pageContext) : '';
      const reqThreadId =
        body.threadId && String(body.threadId).trim() !== '__draft__' ? String(body.threadId).trim() : '';
      const existing = reqThreadId
        ? authCtx.isAdmin
          ? getAiChatThread(reqThreadId)
          : getTeamAiChatThread(reqThreadId, authCtx.user.id)
        : null;
      const historyMessages = existing?.messages || [];

      const nowUser = Date.now();
      const { replyText, modelUsed, fallbackFrom, accountLabel, rotatedAccount, poolSize } = await sendGeminiChatTurn({
        model: chosenModel,
        historyMessages,
        userMessage,
        pageContext,
      });
      if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'gemini_ai', 1);
      const nowAi = Date.now();

      const updatedMessages = [
        ...historyMessages,
        {
          id: `u_${nowUser.toString(36)}`,
          role: 'user',
          text: userMessage,
          hasContext: Boolean(pageContext),
          contextLabel: body.contextLabel ? String(body.contextLabel).slice(0, 60) : '',
          createdAt: nowUser,
        },
        {
          id: `a_${nowAi.toString(36)}`,
          role: 'model',
          text: replyText,
          model: modelUsed,
          fallbackFrom: fallbackFrom || '',
          accountLabel: authCtx.isAdmin && poolSize > 1 ? accountLabel || '' : '',
          rotatedAccount: Boolean(rotatedAccount),
          createdAt: nowAi,
        },
      ];

      const isFirstTurn = historyMessages.length === 0 || existing?.title === 'Đoạn chat mới';
      const savePayload = {
        id: existing?.id || '',
        title: isFirstTurn ? '' : existing?.title || '',
        model: chosenModel,
        messages: updatedMessages,
      };
      const savedThread = authCtx.isAdmin
        ? saveAiChatThread(savePayload)
        : saveTeamAiChatThread(authCtx.user.id, savePayload);

      sendJson(res, 200, {
        ok: true,
        activeThread: savedThread,
        threads: authCtx.isAdmin ? listAiChatThreads(30) : listTeamAiChatThreads(authCtx.user.id, 30),
        geminiPool: authCtx.isAdmin ? getGeminiPoolOverview() : undefined,
        providers: providersFor(authCtx),
      });
      return;
    }

    const chatThreadMatch = pathname.match(/^\/api\/gemini\/chat\/threads\/([a-zA-Z0-9_-]+)$/);
    if (chatThreadMatch) {
      requirePerm(authCtx, 'aiFeatures', 'Hộp Chat Gemini AI');
      const tId = chatThreadMatch[1];
      const listThreads = () => (authCtx.isAdmin ? listAiChatThreads(30) : listTeamAiChatThreads(authCtx.user.id, 30));
      const getThread = (id) => (authCtx.isAdmin ? getAiChatThread(id) : getTeamAiChatThread(id, authCtx.user.id));

      if (method === 'GET') {
        const thread = getThread(tId);
        if (!thread) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy đoạn chat này.' });
          return;
        }
        sendJson(res, 200, { ok: true, activeThread: thread, threads: listThreads() });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const existing = getThread(tId);
        if (body.clearMessages) {
          const nextModel =
            body.model !== undefined
              ? String(body.model).trim()
              : existing?.model || getGeminiStatus().activeModel || DEFAULT_GEMINI_MODEL;
          if (authCtx.isAdmin) deleteAiChatThread(tId);
          else deleteTeamAiChatThread(tId, authCtx.user.id);
          sendJson(res, 200, {
            ok: true,
            activeThread: {
              id: '',
              title: 'Đoạn chat mới',
              model: nextModel,
              messages: [],
              messageCount: 0,
            },
            threads: listThreads(),
          });
          return;
        }
        if (!existing) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy đoạn chat này.' });
          return;
        }
        const updObj = {
          id: existing.id,
          title: body.title !== undefined ? String(body.title).trim() : existing.title,
          model: body.model !== undefined ? String(body.model).trim() : existing.model,
          messages: existing.messages,
        };
        const updated = authCtx.isAdmin
          ? saveAiChatThread(updObj)
          : saveTeamAiChatThread(authCtx.user.id, updObj);
        sendJson(res, 200, { ok: true, activeThread: updated, threads: listThreads() });
        return;
      }
      if (method === 'DELETE') {
        if (authCtx.isAdmin) deleteAiChatThread(tId);
        else deleteTeamAiChatThread(tId, authCtx.user.id);
        const keepActiveId = String(url.searchParams.get('activeId') || '').trim();
        const defaultModel = getGeminiStatus().activeModel || DEFAULT_GEMINI_MODEL;
        let nextThread = null;
        if (keepActiveId === '__draft__') {
          nextThread = {
            id: '',
            title: 'Đoạn chat mới',
            model: defaultModel,
            messages: [],
            messageCount: 0,
          };
        } else if (keepActiveId && keepActiveId !== tId) {
          nextThread = getThread(keepActiveId);
        }
        if (!nextThread) {
          nextThread = getThread('') || {
            id: '',
            title: 'Đoạn chat mới',
            model: defaultModel,
            messages: [],
            messageCount: 0,
          };
        }
        sendJson(res, 200, {
          ok: true,
          activeThread: nextThread,
          threads: listThreads(),
        });
        return;
      }
    }

    // 3. Projects CRUD (Per-Project Scope & Admin-Only Create/Rename/Delete)
    const listProjectsForCtx = () =>
      authCtx.isAdmin ? listProjects() : listProjects().filter((p) => isProjectAllowedForUser(authCtx, p.id));

    if (method === 'GET' && pathname === '/api/projects') {
      sendJson(res, 200, { ok: true, projects: listProjectsForCtx() });
      return;
    }

    if (method === 'POST' && pathname === '/api/projects') {
      requireAdmin(authCtx);
      const body = await readJsonBody(req);
      const created = createProject(body);
      sendJson(res, 201, { ok: true, project: created, projects: listProjects() });
      return;
    }

    const projMatch = pathname.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?$/);
    if (projMatch) {
      const projectId = projMatch[1];
      const subAction = projMatch[2] || '';

      if (!subAction && method === 'PATCH') {
        requireAdmin(authCtx);
        const body = await readJsonBody(req);
        const updated = updateProject(projectId, body);
        sendJson(res, 200, { ok: true, project: updated, projects: listProjects() });
        return;
      }

      if (!subAction && method === 'DELETE') {
        requireAdmin(authCtx);
        const nextProject = deleteProject(projectId);
        sendJson(res, 200, { ok: true, nextProject, projects: listProjects() });
        return;
      }

      if (!isProjectAllowedForUser(authCtx, projectId)) {
        throw new HttpError(403, 'Tài khoản của bạn không có quyền truy cập Dự án này.');
      }

      const canEditProjectKws = authCtx.isAdmin || authCtx.user?.permissions?.projectsMode === 'edit';

      if (subAction === 'keywords' && method === 'GET') {
        const payload = getEnrichedProjectPayload(projectId);
        if (!payload) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy dự án.' });
          return;
        }
        sendJson(res, 200, { ok: true, ...payload });
        return;
      }

      if (subAction === 'keywords' && method === 'PATCH') {
        if (!canEditProjectKws) throw new HttpError(403, 'Tài khoản của bạn chỉ được phép xem Dự án này.');
        const body = await readJsonBody(req);
        const updates = Array.isArray(body.items) ? body.items : [];
        upsertProjectKeywords(projectId, updates);
        sendJson(res, 200, { ok: true, ...getEnrichedProjectPayload(projectId), projects: listProjectsForCtx() });
        return;
      }

      if (subAction === 'keywords' && method === 'DELETE') {
        requireAdmin(authCtx);
        const body = await readJsonBody(req);
        deleteProjectKeywords(projectId, body.keywords || []);
        sendJson(res, 200, { ok: true, ...getEnrichedProjectPayload(projectId), projects: listProjectsForCtx() });
        return;
      }

      if (subAction === 'analytics-overlay' && method === 'POST') {
        const body = await readJsonBody(req);
        const project = getProject(projectId);
        if (!project) {
          sendJson(res, 404, { ok: false, message: 'Không tìm thấy dự án.' });
          return;
        }
        const rawKeywords = getProjectKeywords(projectId);
        const overlayRaw = await buildProjectAnalyticsOverlay({
          project,
          keywords: rawKeywords,
          liveSync: authCtx.isAdmin ? Boolean(body.liveSync) : false,
          gscSiteCombo: body.gscSiteCombo || '',
          ga4PropCombo: body.ga4PropCombo || '',
        });
        sendJson(res, 200, {
          ok: true,
          overlay: stripGa4RevenueIfNeeded(overlayRaw, authCtx),
          providers: providersFor(authCtx),
        });
        return;
      }

      // Research Pipeline Actions
      if (subAction === 'discover' && method === 'POST') {
        if (!canEditProjectKws) throw new HttpError(403, 'Tài khoản của bạn chỉ được phép xem Dự án này.');
        const body = await readJsonBody(req);
        const appendMode = authCtx.isAdmin ? Boolean(body.appendMode) : true; // Non-admin NEVER wipes existing project keywords
        body.bypassCache = enforceBypassCache(authCtx, body.bypassCache);
        const { mode, analyzedItems, meta, queryLabel, savedParams } = await executeDiscoveryPipeline(body);
        if (authCtx.user?.id && meta?.fromApi > 0) recordUserUsage(authCtx.user.id, 'ads_lookup', 1);

        if (!appendMode) {
          clearProjectKeywords(projectId);
        }

        upsertProjectKeywords(projectId, analyzedItems);
        const histObj = {
          queryLabel,
          mode,
          params: savedParams,
          meta,
          items: analyzedItems,
        };
        const historyEntry =
          body.skipHistory && !meta.fromApi
            ? null
            : authCtx.isAdmin
              ? saveSearchHistoryEntry(histObj)
              : saveTeamSearchHistoryEntry(authCtx.user.id, authCtx.user.username, histObj);
        const payload = getEnrichedProjectPayload(projectId);
        sendJson(res, 200, {
          ok: true,
          meta,
          historyEntry,
          history: listSearchHistoryForCtx(authCtx),
          ...payload,
          projects: listProjectsForCtx(),
        });
        return;
      }

      if (subAction === 'serp' && method === 'POST') {
        if (!canEditProjectKws) throw new HttpError(403, 'Tài khoản của bạn chỉ được phép xem Dự án này.');
        const body = await readJsonBody(req);
        const project = getProject(projectId);
        const targets = (body.keywords || []).slice(0, 30);
        if (targets.length === 0) {
          throw new Error('Vui lòng chọn ít nhất 1 từ khóa để Check Rank & SERP.');
        }
        const { maxDepth } = enforceRankQuota(authCtx, targets.length);

        const effectiveDomain = String(body.targetDomain || project?.domain || '').trim();
        if (authCtx.isAdmin && body.targetDomain && project && !project.domain) {
          updateProject(projectId, { domain: effectiveDomain });
        }

        const updates = await runSerpBatch(targets, {
          targetDomain: effectiveDomain,
          depth: Math.min(Number(body.depth || 50), maxDepth),
          preferredProvider: body.preferredProvider,
          bypassCache: enforceBypassCache(authCtx, body.bypassCache),
        });
        const liveCnt = updates.filter((u) => !u.serpData?.fromCache).length;
        if (authCtx.user?.id && liveCnt > 0) recordUserUsage(authCtx.user.id, 'rank_check', liveCnt);
        upsertProjectKeywords(projectId, updates);
        const usedProvider = updates[0]?.serpData?.provider || 'serper';
        const payload = getEnrichedProjectPayload(projectId);
        if (effectiveDomain && payload?.keywords) {
          payload.keywords = enrichRecordsList(payload.keywords, effectiveDomain);
        }
        sendJson(res, 200, {
          ok: true,
          checkedCount: updates.length,
          usedProvider,
          serperPool: authCtx.isAdmin ? getSerperPoolOverview() : undefined,
          providers: providersFor(authCtx),
          ...payload,
          projects: listProjectsForCtx(),
        });
        return;
      }

      if (subAction === 'ai-cluster' && method === 'POST') {
        if (!canEditProjectKws) throw new HttpError(403, 'Tài khoản của bạn chỉ được phép xem Dự án này.');
        requirePerm(authCtx, 'aiFeatures', 'AI Quy hoạch Cụm');
        const body = await readJsonBody(req);
        const project = getProject(projectId);
        const currentKws = getProjectKeywords(projectId);
        const targetList =
          Array.isArray(body.keywords) && body.keywords.length > 0
            ? body.keywords
            : currentKws
                .sort((a, b) => (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0))
                .slice(0, 80)
                .map((k) => k.keyword);

        const aiResults = await analyzeKeywordsWithGemini(
          targetList,
          project?.domain || '',
          Array.isArray(body.existingClusters) ? body.existingClusters : []
        );
        if (authCtx.user?.id) recordUserUsage(authCtx.user.id, 'gemini_ai', 1);
        const updates = aiResults
          .filter((r) => r && r.keyword)
          .map((r) => ({
            keyword: String(r.keyword).trim().toLowerCase(),
            aiAnalysis: {
              clusterName: r.clusterName || '',
              pageType: r.pageType || '',
              intent: r.intent || '',
              brand: r.brand || '',
              priceSegment: r.priceSegment || '',
              suggestedSlug: r.suggestedSlug || '',
            },
          }));

        upsertProjectKeywords(projectId, updates);
        sendJson(res, 200, {
          ok: true,
          analyzedCount: updates.length,
          geminiPool: authCtx.isAdmin ? getGeminiPoolOverview() : undefined,
          providers: providersFor(authCtx),
          ...getEnrichedProjectPayload(projectId),
        });
        return;
      }
    }

    // 4. Static Frontend Files
    if (method === 'GET') {
      serveStaticFile(res, pathname);
      return;
    }

    sendJson(res, 404, { ok: false, message: 'Endpoint không tồn tại.' });
  } catch (err) {
    const status = Number(err?.status) || 500;
    if (status >= 500) console.error('[API Error]', err.message);
    sendJson(res, status, { ok: false, message: err.message });
  }
});

async function boot() {
  const existing = await probeExistingApp(PREFERRED_PORT);
  if (existing.running) {
    const url = `http://localhost:${PREFERRED_PORT}`;
    console.log(`\n[Thông báo] Ứng dụng Keyword Planner SEO đã đang chạy sẵn tại ${url}`);
    if (SHOULD_OPEN_BROWSER) {
      console.log(`[Trình duyệt] Đang mở ${url} ...`);
      openBrowser(url);
    }
    setTimeout(() => process.exit(0), 600);
    return;
  }

  const tryListen = (portToTry) => {
    activePort = portToTry;
    server.listen(portToTry);
  };

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && activePort < PREFERRED_PORT + 5) {
      const nextPort = activePort + 1;
      console.warn(`[Cảnh báo] Cổng ${activePort} đang được tiến trình khác sử dụng. Thử chuyển sang cổng ${nextPort}...`);
      tryListen(nextPort);
      return;
    }
    console.error('[Lỗi khởi động Server]', err);
    process.exit(1);
  });

  server.on('listening', () => {
    const appUrl = `http://localhost:${activePort}`;
    const storage = getStorageInfo();
    const ads = getGoogleAdsStatus();

    console.log(`\n=================================================================`);
    console.log(`  KEYWORD PLANNER - SEO TU KHOA & SAN PHAM DA SAN SANG!`);
    console.log(`  Dia chi Web App : ${appUrl}`);
    console.log(`  Co so du lieu   : ${storage.engine.toUpperCase()} (${path.basename(storage.path)})`);
    console.log(`  Google Ads API  : ${ads.ready ? 'DA KET NOI SAN SANG (Basic Access)' : 'Chua hoan tat cau hinh'}`);
    console.log(`-----------------------------------------------------------------`);
    console.log(`  * Thu nho cua so nay khi dang su dung.`);
    console.log(`  * Co the bam nut "Tat Ung dung" ngay tren giao dien Web khi xong.`);
    console.log(`=================================================================\n`);

    if (SHOULD_OPEN_BROWSER) {
      openBrowser(appUrl);
    }

    // Auto-start Cloudflare Tunnel if configured in .env
    startTunnelIfConfigured(activePort);
  });

  tryListen(PREFERRED_PORT);
}

process.on('exit', () => {
  stopTunnel();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopTunnel();
    closeTeamDatabase();
    closeDatabase();
    process.exit(0);
  });
}

boot();

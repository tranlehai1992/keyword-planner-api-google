import crypto from 'node:crypto';
import { resolveOAuthClientCredentials } from '../config.mjs';
import {
  listGoogleOAuthAccounts,
  upsertGoogleOAuthAccount,
  getCachedAnalyticsReportWithMeta,
  setCachedAnalyticsReport,
  getFreshOrArchivedMetricsBatch,
} from '../db.mjs';
import {
  getValidOAuthServiceToken,
  saveUpdatedOAuthAccount,
  listAllOAuthAccountsCombined,
} from './google-gsc.mjs';

export const YT_ANALYTICS_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

const HOT_YT_OWN_LRU = new Map();
const HOT_YT_OWN_MAX = 24;
const HOT_YT_OWN_TTL_MS = 30 * 60 * 1000;
const SQLITE_YT_OWN_TTL_MS = 4 * 60 * 60 * 1000;
const IN_FLIGHT_YT_OWN_OPS = new Map();

function getHotYtOwnCache(key, maxAgeMs = HOT_YT_OWN_TTL_MS) {
  const hit = HOT_YT_OWN_LRU.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > maxAgeMs) {
    HOT_YT_OWN_LRU.delete(key);
    return null;
  }
  HOT_YT_OWN_LRU.delete(key);
  HOT_YT_OWN_LRU.set(key, hit);
  return hit;
}

function setHotYtOwnCache(key, payload, cachedAt = Date.now()) {
  if (!key || !payload) return;
  if (HOT_YT_OWN_LRU.has(key)) HOT_YT_OWN_LRU.delete(key);
  HOT_YT_OWN_LRU.set(key, { payload, cachedAt });
  while (HOT_YT_OWN_LRU.size > HOT_YT_OWN_MAX) {
    const oldest = HOT_YT_OWN_LRU.keys().next().value;
    if (!oldest) break;
    HOT_YT_OWN_LRU.delete(oldest);
  }
}

function coalesceInFlightYtOwn(opKey, asyncFn) {
  const existing = IN_FLIGHT_YT_OWN_OPS.get(opKey);
  if (existing) return existing;
  const p = Promise.resolve()
    .then(asyncFn)
    .finally(() => {
      if (IN_FLIGHT_YT_OWN_OPS.get(opKey) === p) {
        IN_FLIGHT_YT_OWN_OPS.delete(opKey);
      }
    });
  IN_FLIGHT_YT_OWN_OPS.set(opKey, p);
  return p;
}

function formatIsoDateUtc(d) {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function addDaysUtc(d, delta) {
  return new Date(d.getTime() + delta * 86_400_000);
}

function parseIsoDateUtc(str = '') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || '').trim());
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

/**
 * Resolves date ranges for YouTube Analytics API v2.
 * Accounts for ~2-day YouTube Analytics reporting lag on rolling presets (7/28/90/180/365).
 */
export function resolveYtAnalyticsDateRanges({
  preset = '',
  days = 28,
  startDate = '',
  endDate = '',
  comparePrevious = true,
} = {}) {
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const lagEndUtc = addDaysUtc(todayUtc, -2); // YouTube Analytics typically lags ~48h

  let startObj = null;
  let endObj = null;
  const cleanPreset = String(preset || '').trim().toLowerCase();

  if (cleanPreset === 'custom' && startDate && endDate) {
    startObj = parseIsoDateUtc(startDate);
    endObj = parseIsoDateUtc(endDate);
  } else if (cleanPreset === 'last_month') {
    const firstThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    endObj = addDaysUtc(firstThisMonth, -1);
    startObj = new Date(Date.UTC(endObj.getUTCFullYear(), endObj.getUTCMonth(), 1));
  } else if (cleanPreset === 'this_month') {
    startObj = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    endObj = lagEndUtc >= startObj ? lagEndUtc : todayUtc;
  }

  if (!startObj || !endObj || startObj > endObj) {
    const dNum = Math.min(365, Math.max(1, Number(days || 28) || 28));
    endObj = lagEndUtc;
    startObj = addDaysUtc(endObj, -(dNum - 1));
  }

  const spanDays = Math.max(1, Math.round((endObj.getTime() - startObj.getTime()) / 86_400_000) + 1);
  let prevStartDate = '';
  let prevEndDate = '';
  if (comparePrevious) {
    const prevEndObj = addDaysUtc(startObj, -1);
    const prevStartObj = addDaysUtc(prevEndObj, -(spanDays - 1));
    prevStartDate = formatIsoDateUtc(prevStartObj);
    prevEndDate = formatIsoDateUtc(prevEndObj);
  }

  return {
    startDate: formatIsoDateUtc(startObj),
    endDate: formatIsoDateUtc(endObj),
    spanDays,
    prevStartDate,
    prevEndDate,
    preset: cleanPreset || `${spanDays}d`,
  };
}

function parseIsoDurationSec(iso = '') {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(iso || '').trim());
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

export const YT_TRAFFIC_SOURCE_LABELS = {
  YT_SEARCH: 'Tìm kiếm YouTube (YT Search)',
  SUGGESTED_VIDEO: 'Video đề xuất (Suggested)',
  RELATED_VIDEO: 'Video đề xuất (Suggested)',
  SUBSCRIBER: 'Trang chủ & Duyệt xem (Browse / Home)',
  SHORTS: 'Nguồn cấp Shorts (Shorts Feed)',
  EXT_URL: 'Nguồn ngoài / Website (External)',
  PLAYLIST: 'Danh sách phát (Playlist)',
  YT_CHANNEL: 'Trang Kênh YouTube',
  NO_LINK_OTHER: 'Trực tiếp / Không xác định',
  NOTIFICATION: 'Thông báo (Notifications)',
  YT_OTHER_PAGE: 'Tính năng khác của YouTube',
  END_SCREEN: 'Màn hình kết thúc (End Screen)',
  ANNOTATION: 'Thẻ gợi ý / Chú thích',
  CARD: 'Thẻ gợi ý (Cards)',
  ADVERTISING: 'Quảng cáo YouTube Ads',
  HASHTAGS: 'Trang Hashtag',
  SOUND_PAGE: 'Trang Âm thanh',
  LIVE_REDIRECT: 'Chuyển hướng Livestream',
  CAMPAIGN_CARD: 'Thẻ chiến dịch',
  PRODUCT_PAGE: 'Trang sản phẩm YouTube',
};

function formatFriendlyYtAnalyticsError(rawErrorObj, status, defaultApiSlug = 'youtubeanalytics.googleapis.com') {
  const msg = rawErrorObj?.error?.message || rawErrorObj?.message || `HTTP ${status}`;
  const statusStr = rawErrorObj?.error?.status || '';
  const reasons = [
    ...(rawErrorObj?.error?.errors || []).map((e) => e?.reason),
    ...(rawErrorObj?.error?.details || []).flatMap((d) => [d?.reason, ...(d?.violations || []).map((v) => v?.type)]),
  ].filter(Boolean);

  const isDisabled =
    status === 403 &&
    (reasons.includes('SERVICE_DISABLED') ||
      reasons.includes('accessNotConfigured') ||
      /has not been used in project|it is disabled|accessNotConfigured/i.test(msg));

  if (isDisabled) {
    const isDataApi = /youtube\.googleapis\.com|YouTube Data API/i.test(msg) || defaultApiSlug === 'youtube.googleapis.com';
    const apiSlug = isDataApi ? 'youtube.googleapis.com' : 'youtubeanalytics.googleapis.com';
    const apiName = isDataApi ? 'YouTube Data API v3' : 'YouTube Analytics API';
    const projMatch = msg.match(/project\s+(\d+)/i);
    const projParam = projMatch ? `?project=${projMatch[1]}` : '';
    const enableUrl = `https://console.developers.google.com/apis/api/${apiSlug}/overview${projParam}`;
    return new Error(
      `Chưa bật "${apiName}" trên Google Cloud Project. Hãy mở link sau và bấm nút ENABLE (chờ ~30 giây rồi thử lại): ${enableUrl}`
    );
  }

  const isInsufficientScope =
    status === 403 &&
    (reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
      reasons.includes('insufficientPermissions') ||
      /insufficient authentication scopes|insufficient permission/i.test(msg));

  if (isInsufficientScope) {
    return new Error(
      'Bạn chưa tích chọn đủ các ô vuông ☑ cấp quyền đọc YouTube & YouTube Analytics ở màn hình đăng nhập Google! Hãy bấm "🔑 + Kết nối Gmail Kênh YouTube" lại và tích đủ ô cấp quyền trước khi bấm Tiếp tục.'
    );
  }

  if (status === 403) {
    return new Error(
      `Tài khoản Gmail hiện tại không có quyền xem dữ liệu YouTube Analytics cho kênh này (${msg}). Hãy đảm bảo bạn chọn đúng tài khoản/Brand Account quản trị kênh.`
    );
  }

  return new Error(`YouTube Analytics API lỗi (${statusStr || status}): ${msg}`);
}

export function getYouTubeAnalyticsStatus() {
  const creds = resolveOAuthClientCredentials('yt_analytics');
  const accounts = listAllOAuthAccountsCombined('yt_analytics', { includeTokens: false });
  const totalChannels = accounts.reduce((sum, a) => sum + (a.resources?.length || 0), 0);
  const primary = accounts.find((a) => !a.isTeamOwned && a.isPrimary) || accounts[0] || null;
  return {
    hasClientCredentials: creds.ready,
    gatewaySource: creds.gatewaySource || 'none',
    sharesGscGateway: Boolean(creds.sharesGscGateway),
    oauthProjectNumber: creds.projectNumber || '',
    configured: accounts.length > 0,
    accountCount: accounts.length,
    totalChannels,
    primaryEmail: primary?.email || '',
    accounts,
  };
}

export async function syncYouTubeOwnedChannels(accountId = '') {
  const { accessToken, account } = await getValidOAuthServiceToken('yt_analytics', accountId);
  const channels = [];
  let pageToken = '';

  for (let page = 0; page < 4; page++) {
    const url = new URL('https://www.googleapis.com/youtube/v3/channels');
    url.searchParams.set('part', 'snippet,statistics,contentDetails');
    url.searchParams.set('mine', 'true');
    url.searchParams.set('maxResults', '50');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const friendlyErr = formatFriendlyYtAnalyticsError(data, resp.status, 'youtube.googleapis.com');
      saveUpdatedOAuthAccount({
        ...account,
        lastError: friendlyErr.message,
        lastSyncedAt: Date.now(),
      });
      throw friendlyErr;
    }

    for (const item of data.items || []) {
      const cid = String(item.id || '').trim();
      if (!cid) continue;
      const snip = item.snippet || {};
      const stat = item.statistics || {};
      const title = snip.title || cid;
      const customUrl = snip.customUrl || '';
      const subscribers = Number(stat.subscriberCount || 0);
      channels.push({
        channelId: cid,
        title,
        customUrl,
        thumbnail: snip.thumbnails?.medium?.url || snip.thumbnails?.default?.url || '',
        subscribers,
        hiddenSubscriberCount: Boolean(stat.hiddenSubscriberCount),
        totalViews: Number(stat.viewCount || 0),
        videoCount: Number(stat.videoCount || 0),
        uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads || '',
        url: customUrl ? `https://www.youtube.com/${customUrl}` : `https://www.youtube.com/channel/${cid}`,
        fullLabel: `${title}${customUrl ? ` (${customUrl})` : ''} • ${subscribers.toLocaleString('vi-VN')} sub`,
      });
    }

    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }

  const lastError =
    channels.length === 0
      ? 'Gmail này chưa có kênh YouTube cá nhân (hoặc nếu kênh thuộc Brand Account, hãy bấm "+ Kết nối Gmail" lại và chọn đúng Brand Account ở bước 2 màn hình Google).'
      : '';

  const updated = saveUpdatedOAuthAccount({
    ...account,
    resources: channels,
    lastSyncedAt: Date.now(),
    lastError,
  });

  return {
    account: updated,
    channels,
  };
}

async function queryYtAnalyticsReport(accessToken, paramsObj = {}) {
  const url = new URL('https://youtubeanalytics.googleapis.com/v2/reports');
  for (const [k, v] of Object.entries(paramsObj)) {
    if (v !== undefined && v !== null && String(v) !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const resp = await fetch(url.toString(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw formatFriendlyYtAnalyticsError(data, resp.status, 'youtubeanalytics.googleapis.com');
  }

  const headers = (data.columnHeaders || []).map((h) => h.name);
  const rows = (data.rows || []).map((arr) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = arr[i];
    }
    return obj;
  });
  return { headers, rows };
}

async function hydrateVideoMetadataOAuth(accessToken, videoIds = []) {
  const uniqueIds = Array.from(new Set(videoIds.map((id) => String(id || '').trim()).filter(Boolean)));
  const map = new Map();
  if (uniqueIds.length === 0) return map;

  const nowMs = Date.now();
  for (let i = 0; i < uniqueIds.length; i += 50) {
    const batch = uniqueIds.slice(i, i + 50);
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.searchParams.set('part', 'snippet,statistics,contentDetails');
    url.searchParams.set('id', batch.join(','));
    try {
      const resp = await fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!resp.ok) continue;
      const data = await resp.json().catch(() => ({}));
      for (const item of data.items || []) {
        const vid = String(item.id || '').trim();
        if (!vid) continue;
        const snip = item.snippet || {};
        const stat = item.statistics || {};
        const durSec = parseIsoDurationSec(item.contentDetails?.duration || '');
        const pubMs = snip.publishedAt ? new Date(snip.publishedAt).getTime() : nowMs;
        const ageDays = Math.max(1, Math.round((nowMs - pubMs) / 86_400_000));
        map.set(vid, {
          videoId: vid,
          title: snip.title || vid,
          thumbnail: snip.thumbnails?.medium?.url || snip.thumbnails?.default?.url || '',
          publishedAt: snip.publishedAt || '',
          ageDays,
          durationSec: durSec,
          isShort: durSec > 0 && durSec <= 60,
          tags: Array.isArray(snip.tags) ? snip.tags.slice(0, 25) : [],
          lifetimeViews: Number(stat.viewCount || 0),
          lifetimeLikes: Number(stat.likeCount || 0),
          lifetimeComments: Number(stat.commentCount || 0),
          url: `https://www.youtube.com/watch?v=${vid}`,
        });
      }
    } catch {
      // keep partial metadata if a chunk fails
    }
  }

  return map;
}

function calcDeltaPct(curr, prev) {
  const c = Number(curr || 0);
  const p = Number(prev || 0);
  if (p === 0) return c > 0 ? 100 : 0;
  return Math.round(((c - p) / Math.abs(p)) * 1000) / 10;
}

async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function analyzeOwnYouTubeChannel({
  accountId = '',
  channelId = '',
  preset = '',
  days = 28,
  startDate = '',
  endDate = '',
  comparePrevious = true,
  bypassCache = false,
} = {}) {
  const t0 = Date.now();
  const { accessToken, account } = await getValidOAuthServiceToken('yt_analytics', accountId);
  const ownedChannels = Array.isArray(account.resources) ? account.resources : [];
  const chosenChannel =
    ownedChannels.find((c) => c.channelId === channelId) || ownedChannels[0] || { channelId: channelId || 'MINE', title: account.email };
  const resolvedChannelId = chosenChannel.channelId || 'MINE';
  const idsParam = 'channel==MINE';

  const range = resolveYtAnalyticsDateRanges({ preset, days, startDate, endDate, comparePrevious });
  const cacheSig = crypto
    .createHash('sha1')
    .update(`${account.id}|${resolvedChannelId}|${range.startDate}|${range.endDate}|${comparePrevious ? '1' : '0'}`)
    .digest('hex')
    .slice(0, 18);
  const cacheKey = `yt_own_v1|${cacheSig}`;

  if (!bypassCache) {
    const hot = getHotYtOwnCache(cacheKey);
    if (hot?.payload) {
      return { ...hot.payload, fromCache: true, cacheLayer: 'ram', cachedAt: hot.cachedAt, elapsedMs: Date.now() - t0 };
    }
    const dbHit = getCachedAnalyticsReportWithMeta(cacheKey, SQLITE_YT_OWN_TTL_MS);
    if (dbHit?.payload) {
      setHotYtOwnCache(cacheKey, dbHit.payload, dbHit.cachedAt);
      return { ...dbHit.payload, fromCache: true, cacheLayer: 'sqlite', cachedAt: dbHit.cachedAt, elapsedMs: Date.now() - t0 };
    }
  }

  return coalesceInFlightYtOwn(cacheKey, async () => {
    const baseMetrics =
      'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares';
    const videoMetrics =
      'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,likes,comments,shares';

    // Stage 1: Core channel reports in parallel
    const [
      currTotalsRes,
      prevTotalsRes,
      dailyRes,
      trafficRes,
      topVideosRes,
      topSearchVideosRes,
    ] = await Promise.all([
      queryYtAnalyticsReport(accessToken, {
        ids: idsParam,
        startDate: range.startDate,
        endDate: range.endDate,
        metrics: baseMetrics,
      }),
      comparePrevious && range.prevStartDate && range.prevEndDate
        ? queryYtAnalyticsReport(accessToken, {
            ids: idsParam,
            startDate: range.prevStartDate,
            endDate: range.prevEndDate,
            metrics: baseMetrics,
          }).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
      queryYtAnalyticsReport(accessToken, {
        ids: idsParam,
        startDate: range.startDate,
        endDate: range.endDate,
        dimensions: 'day',
        metrics: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes',
        sort: 'day',
      }),
      queryYtAnalyticsReport(accessToken, {
        ids: idsParam,
        startDate: range.startDate,
        endDate: range.endDate,
        dimensions: 'insightTrafficSourceType',
        metrics: 'views,estimatedMinutesWatched',
        sort: '-views',
      }),
      queryYtAnalyticsReport(accessToken, {
        ids: idsParam,
        startDate: range.startDate,
        endDate: range.endDate,
        dimensions: 'video',
        metrics: videoMetrics,
        sort: '-views',
        maxResults: 100,
      }),
      queryYtAnalyticsReport(accessToken, {
        ids: idsParam,
        startDate: range.startDate,
        endDate: range.endDate,
        dimensions: 'video',
        filters: 'insightTrafficSourceType==YT_SEARCH',
        metrics: 'views,estimatedMinutesWatched',
        sort: '-views',
        maxResults: 15,
      }).catch(() => ({ rows: [] })),
    ]);

    const topVideoRows = topVideosRes.rows || [];
    const topSearchVideoRows = topSearchVideosRes.rows || [];
    const searchViewsByVideoId = new Map();
    for (const r of topSearchVideoRows) {
      if (r.video) searchViewsByVideoId.set(String(r.video), Number(r.views || 0));
    }

    // Stage 2: Hydrate metadata + roll up YT_SEARCH insightTrafficSourceDetail across Top 15 Search-driven videos
    // (YouTube Analytics API v2 strictly requires single-video scoping for insightTrafficSourceDetail + sort + maxResults<=25)
    const allVideoIds = [
      ...topVideoRows.map((r) => r.video),
      ...topSearchVideoRows.map((r) => r.video),
    ];

    const topSearchVidIds = topSearchVideoRows
      .map((r) => String(r.video || '').trim())
      .filter(Boolean)
      .slice(0, 15);

    const [metaMap, perVideoTermBatches] = await Promise.all([
      hydrateVideoMetadataOAuth(accessToken, allVideoIds),
      runPool(topSearchVidIds, 5, async (vid) => {
        try {
          const rep = await queryYtAnalyticsReport(accessToken, {
            ids: idsParam,
            startDate: range.startDate,
            endDate: range.endDate,
            dimensions: 'insightTrafficSourceDetail',
            filters: `video==${vid};insightTrafficSourceType==YT_SEARCH`,
            metrics: 'views,estimatedMinutesWatched',
            sort: '-views',
            maxResults: 25,
          });
          return { videoId: vid, rows: rep.rows || [] };
        } catch {
          return { videoId: vid, rows: [] };
        }
      }),
    ]);

    // Build Totals & Deltas
    const cRow = currTotalsRes.rows?.[0] || {};
    const pRow = prevTotalsRes.rows?.[0] || {};

    const totalViews = Number(cRow.views || 0);
    const totalMinutes = Number(cRow.estimatedMinutesWatched || 0);
    const totalWatchHours = Math.round((totalMinutes / 60) * 10) / 10;
    const avgViewDuration = Math.round(Number(cRow.averageViewDuration || 0));
    const avgViewPercentage = Math.round(Number(cRow.averageViewPercentage || 0) * 10) / 10;
    const subsGained = Number(cRow.subscribersGained || 0);
    const subsLost = Number(cRow.subscribersLost || 0);
    const netSubs = subsGained - subsLost;
    const totalLikes = Number(cRow.likes || 0);
    const totalComments = Number(cRow.comments || 0);
    const totalShares = Number(cRow.shares || 0);

    const prevViews = Number(pRow.views || 0);
    const prevMinutes = Number(pRow.estimatedMinutesWatched || 0);
    const prevWatchHours = Math.round((prevMinutes / 60) * 10) / 10;
    const prevAvgDur = Math.round(Number(pRow.averageViewDuration || 0));
    const prevAvgPct = Math.round(Number(pRow.averageViewPercentage || 0) * 10) / 10;
    const prevNetSubs = Number(pRow.subscribersGained || 0) - Number(pRow.subscribersLost || 0);

    const hasPrev = Boolean(comparePrevious && prevTotalsRes.rows?.length > 0);

    // Build Daily Series
    const daily = (dailyRes.rows || []).map((r) => {
      const mins = Number(r.estimatedMinutesWatched || 0);
      return {
        date: String(r.day || ''),
        views: Number(r.views || 0),
        watchMinutes: mins,
        watchHours: Math.round((mins / 60) * 10) / 10,
        avgViewDuration: Math.round(Number(r.averageViewDuration || 0)),
        avgViewPercentage: Math.round(Number(r.averageViewPercentage || 0) * 10) / 10,
        subscribersGained: Number(r.subscribersGained || 0),
        subscribersLost: Number(r.subscribersLost || 0),
        netSubscribers: Number(r.subscribersGained || 0) - Number(r.subscribersLost || 0),
        likes: Number(r.likes || 0),
      };
    });

    // Build Traffic Sources
    let ytSearchViews = 0;
    let ytSearchWatchMinutes = 0;
    const trafficSources = (trafficRes.rows || []).map((r) => {
      const code = String(r.insightTrafficSourceType || 'OTHER');
      const v = Number(r.views || 0);
      const m = Number(r.estimatedMinutesWatched || 0);
      if (code === 'YT_SEARCH') {
        ytSearchViews = v;
        ytSearchWatchMinutes = m;
      }
      return {
        code,
        label: YT_TRAFFIC_SOURCE_LABELS[code] || code,
        views: v,
        sharePct: totalViews > 0 ? Math.round((v / totalViews) * 1000) / 10 : 0,
        watchMinutes: m,
        watchHours: Math.round((m / 60) * 10) / 10,
        avgMinutesPerView: v > 0 ? Math.round((m / v) * 100) / 100 : 0,
      };
    });

    // Build Top Videos
    let shortsCount = 0;
    let longFormCount = 0;
    const topVideos = topVideoRows.map((r, idx) => {
      const vid = String(r.video || '');
      const meta = metaMap.get(vid) || {};
      const views = Number(r.views || 0);
      const mins = Number(r.estimatedMinutesWatched || 0);
      const likes = Number(r.likes || 0);
      const comments = Number(r.comments || 0);
      const shares = Number(r.shares || 0);
      const isShort = Boolean(meta.isShort);
      if (isShort) shortsCount++;
      else longFormCount++;

      const searchViews = searchViewsByVideoId.get(vid) ?? null;
      return {
        rank: idx + 1,
        videoId: vid,
        title: meta.title || `Video ${vid}`,
        thumbnail: meta.thumbnail || '',
        url: meta.url || `https://www.youtube.com/watch?v=${vid}`,
        publishedAt: meta.publishedAt || '',
        ageDays: meta.ageDays || 0,
        durationSec: meta.durationSec || 0,
        isShort,
        tags: meta.tags || [],
        lifetimeViews: meta.lifetimeViews || views,
        views,
        viewsSharePct: totalViews > 0 ? Math.round((views / totalViews) * 1000) / 10 : 0,
        watchMinutes: mins,
        watchHours: Math.round((mins / 60) * 10) / 10,
        averageViewDuration: Math.round(Number(r.averageViewDuration || 0)),
        averageViewPercentage: Math.round(Number(r.averageViewPercentage || 0) * 10) / 10,
        subscribersGained: Number(r.subscribersGained || 0),
        likes,
        comments,
        shares,
        likeRatePct: views > 0 ? Math.round((likes / views) * 10000) / 100 : 0,
        searchViews,
      };
    });

    // Aggregate Real YouTube Search Terms across Top Search-driven videos
    const termAggMap = new Map();
    for (const batch of perVideoTermBatches || []) {
      const vid = batch?.videoId;
      if (!vid) continue;
      const vMeta = metaMap.get(vid) || {};
      for (const row of batch.rows || []) {
        const kw = String(row.insightTrafficSourceDetail || '').trim();
        if (!kw) continue;
        const normKey = kw.toLowerCase();
        const v = Number(row.views || 0);
        const m = Number(row.estimatedMinutesWatched || 0);
        let entry = termAggMap.get(normKey);
        if (!entry) {
          entry = {
            keyword: kw,
            views: 0,
            watchMinutes: 0,
            videos: [],
          };
          termAggMap.set(normKey, entry);
        }
        entry.views += v;
        entry.watchMinutes += m;
        entry.videos.push({
          videoId: vid,
          title: vMeta.title || vid,
          url: vMeta.url || `https://www.youtube.com/watch?v=${vid}`,
          views: v,
        });
      }
    }

    const rawTerms = Array.from(termAggMap.values()).sort((a, b) => b.views - a.views);
    const totalAggTermViews = rawTerms.reduce((s, t) => s + t.views, 0);

    // Enrich channel's real YT Search terms with 0ms local 365-day Google Ads cache
    const adsArchiveMap =
      rawTerms.length > 0
        ? getFreshOrArchivedMetricsBatch(
            rawTerms.map((t) => t.keyword),
            '2704',
            '1040',
            12
          ).hits
        : new Map();

    const searchTerms = rawTerms.map((t, idx) => {
      t.videos.sort((a, b) => b.views - a.views);
      const topVid = t.videos[0] || {};
      const adsHit = adsArchiveMap.get(t.keyword.toLowerCase());
      return {
        rank: idx + 1,
        keyword: t.keyword,
        views: t.views,
        viewsSharePct:
          ytSearchViews > 0
            ? Math.round((t.views / ytSearchViews) * 1000) / 10
            : totalAggTermViews > 0
              ? Math.round((t.views / totalAggTermViews) * 1000) / 10
              : 0,
        watchMinutes: t.watchMinutes,
        watchHours: Math.round((t.watchMinutes / 60) * 10) / 10,
        videoCount: t.videos.length,
        topVideoId: topVid.videoId || '',
        topVideoTitle: topVid.title || '',
        topVideoUrl: topVid.url || '',
        avgMonthlySearches: adsHit?.avgMonthlySearches ?? null,
        metricsFromArchive: Boolean(adsHit?.metricsFromArchive),
        metricsArchivedAt: adsHit?.metricsArchivedAt || null,
      };
    });

    const payload = {
      account: {
        id: account.id,
        email: account.email,
      },
      channel: chosenChannel,
      range,
      summary: {
        views: totalViews,
        watchMinutes: totalMinutes,
        watchHours: totalWatchHours,
        averageViewDuration: avgViewDuration,
        averageViewPercentage: avgViewPercentage,
        subscribersGained: subsGained,
        subscribersLost: subsLost,
        netSubscribers: netSubs,
        likes: totalLikes,
        comments: totalComments,
        shares: totalShares,
        ytSearchViews,
        ytSearchWatchHours: Math.round((ytSearchWatchMinutes / 60) * 10) / 10,
        ytSearchSharePct: totalViews > 0 ? Math.round((ytSearchViews / totalViews) * 1000) / 10 : 0,
        topVideosCount: topVideos.length,
        shortsCount,
        longFormCount,
        searchTermsCount: searchTerms.length,
        scannedSearchVideosCount: topSearchVidIds.length,
      },
      deltas: hasPrev
        ? {
            viewsPct: calcDeltaPct(totalViews, prevViews),
            prevViews,
            watchHoursPct: calcDeltaPct(totalWatchHours, prevWatchHours),
            prevWatchHours,
            avgViewDurationPct: calcDeltaPct(avgViewDuration, prevAvgDur),
            prevAvgDuration: prevAvgDur,
            avgViewPctDiff: Math.round((avgViewPercentage - prevAvgPct) * 10) / 10,
            prevAvgPct,
            netSubsDiff: netSubs - prevNetSubs,
            prevNetSubs,
          }
        : null,
      daily,
      trafficSources,
      topVideos,
      searchTerms,
      fetchedAt: Date.now(),
    };

    const nowTs = Date.now();
    setHotYtOwnCache(cacheKey, payload, nowTs);
    setCachedAnalyticsReport(cacheKey, 'yt_own_analytics', payload);

    return {
      ...payload,
      fromCache: false,
      cacheLayer: 'live',
      cachedAt: nowTs,
      elapsedMs: nowTs - t0,
    };
  });
}

export async function fetchOwnVideoSearchTerms({
  accountId = '',
  videoId = '',
  startDate = '',
  endDate = '',
  bypassCache = false,
} = {}) {
  const cleanVid = String(videoId || '').trim();
  if (!cleanVid) throw new Error('Thiếu mã videoId để tra cứu từ khóa YouTube Search.');

  const t0 = Date.now();
  const { accessToken, account } = await getValidOAuthServiceToken('yt_analytics', accountId);
  const range = resolveYtAnalyticsDateRanges({
    preset: startDate && endDate ? 'custom' : '',
    days: 28,
    startDate,
    endDate,
    comparePrevious: false,
  });

  const cacheKey = `yt_vid_terms_v1|${account.id}|${cleanVid}|${range.startDate}|${range.endDate}`;
  if (!bypassCache) {
    const hot = getHotYtOwnCache(cacheKey);
    if (hot?.payload) {
      return { ...hot.payload, fromCache: true, elapsedMs: Date.now() - t0 };
    }
    const dbHit = getCachedAnalyticsReportWithMeta(cacheKey, SQLITE_YT_OWN_TTL_MS);
    if (dbHit?.payload) {
      setHotYtOwnCache(cacheKey, dbHit.payload, dbHit.cachedAt);
      return { ...dbHit.payload, fromCache: true, elapsedMs: Date.now() - t0 };
    }
  }

  const [termsRep, trafficRep, metaMap] = await Promise.all([
    queryYtAnalyticsReport(accessToken, {
      ids: 'channel==MINE',
      startDate: range.startDate,
      endDate: range.endDate,
      dimensions: 'insightTrafficSourceDetail',
      filters: `video==${cleanVid};insightTrafficSourceType==YT_SEARCH`,
      metrics: 'views,estimatedMinutesWatched',
      sort: '-views',
      maxResults: 25,
    }),
    queryYtAnalyticsReport(accessToken, {
      ids: 'channel==MINE',
      startDate: range.startDate,
      endDate: range.endDate,
      dimensions: 'insightTrafficSourceType',
      filters: `video==${cleanVid}`,
      metrics: 'views,estimatedMinutesWatched',
      sort: '-views',
    }).catch(() => ({ rows: [] })),
    hydrateVideoMetadataOAuth(accessToken, [cleanVid]),
  ]);

  const rows = termsRep.rows || [];
  const totalSearchViews = rows.reduce((s, r) => s + Number(r.views || 0), 0);
  const adsMap =
    rows.length > 0
      ? getFreshOrArchivedMetricsBatch(
          rows.map((r) => String(r.insightTrafficSourceDetail || '').trim()).filter(Boolean),
          '2704',
          '1040',
          12
        ).hits
      : new Map();

  const terms = rows
    .map((r, idx) => {
      const kw = String(r.insightTrafficSourceDetail || '').trim();
      const v = Number(r.views || 0);
      const m = Number(r.estimatedMinutesWatched || 0);
      const adsHit = adsMap.get(kw.toLowerCase());
      return {
        rank: idx + 1,
        keyword: kw,
        views: v,
        sharePct: totalSearchViews > 0 ? Math.round((v / totalSearchViews) * 1000) / 10 : 0,
        watchMinutes: m,
        watchHours: Math.round((m / 60) * 10) / 10,
        avgMonthlySearches: adsHit?.avgMonthlySearches ?? null,
        metricsFromArchive: Boolean(adsHit?.metricsFromArchive),
        metricsArchivedAt: adsHit?.metricsArchivedAt || null,
      };
    })
    .filter((t) => t.keyword);

  const trafficTotalViews = (trafficRep.rows || []).reduce((s, r) => s + Number(r.views || 0), 0);
  const trafficSources = (trafficRep.rows || []).map((r) => {
    const code = String(r.insightTrafficSourceType || 'OTHER');
    const v = Number(r.views || 0);
    return {
      code,
      label: YT_TRAFFIC_SOURCE_LABELS[code] || code,
      views: v,
      sharePct: trafficTotalViews > 0 ? Math.round((v / trafficTotalViews) * 1000) / 10 : 0,
    };
  });

  const payload = {
    video: metaMap.get(cleanVid) || { videoId: cleanVid, title: cleanVid, url: `https://www.youtube.com/watch?v=${cleanVid}` },
    range,
    totalSearchViews,
    terms,
    trafficSources,
    fetchedAt: Date.now(),
  };

  setHotYtOwnCache(cacheKey, payload, Date.now());
  setCachedAnalyticsReport(cacheKey, 'yt_vid_terms', payload);

  return {
    ...payload,
    fromCache: false,
    elapsedMs: Date.now() - t0,
  };
}

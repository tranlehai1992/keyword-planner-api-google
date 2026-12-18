import { resolveOAuthClientCredentials } from '../config.mjs';
import {
  listGoogleOAuthAccounts,
  getGoogleOAuthAccountById,
  upsertGoogleOAuthAccount,
} from '../db.mjs';

export const TRENDS_BQ_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/bigquery.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

export function getTrendsBigQueryStatus() {
  const creds = resolveOAuthClientCredentials('ads');
  const accounts = listGoogleOAuthAccounts('trends_bq', { includeTokens: false });
  const primary = accounts.find((a) => a.isPrimary) || accounts[0] || null;
  return {
    hasClientCredentials: creds.ready,
    oauthProjectNumber: creds.projectNumber,
    configured: accounts.length > 0,
    accountCount: accounts.length,
    primaryEmail: primary?.email || '',
    projectId: primary?.resources?.[0]?.projectId || '',
    accounts,
  };
}

export async function getValidTrendsBigQueryToken(accountId = '') {
  const creds = resolveOAuthClientCredentials('ads');
  if (!creds.ready) {
    throw new Error('Chưa có GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET ở mục Google Ads trong Cài đặt API.');
  }

  let acc = accountId ? getGoogleOAuthAccountById(accountId, { includeTokens: true }) : null;
  if (!acc || acc.service !== 'trends_bq') {
    const all = listGoogleOAuthAccounts('trends_bq', { includeTokens: true });
    acc = all.find((a) => a.isPrimary) || all[0] || null;
  }
  if (!acc || !acc.refreshToken) {
    throw new Error(
      'Chưa cấp quyền đọc BigQuery (bigquery.readonly). Hãy mở link /api/auth/google/start?service=trends_bq để xác nhận 1 chạm.'
    );
  }

  const now = Date.now();
  if (acc.accessToken && acc.expiryDate && acc.expiryDate - now > 60_000) {
    return { accessToken: acc.accessToken, account: acc, creds };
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
    throw new Error(`Không thể làm mới token BigQuery (${errDesc}). Hãy kết nối lại OAuth BigQuery.`);
  }

  const expiryDate = now + Number(data.expires_in || 3500) * 1000;
  const updated = upsertGoogleOAuthAccount({
    ...acc,
    accessToken: data.access_token,
    expiryDate,
    lastError: '',
  });
  return {
    accessToken: data.access_token,
    account: { ...updated, refreshToken: acc.refreshToken, accessToken: data.access_token, expiryDate },
    creds,
  };
}

export async function resolveTrendsBigQueryProjectId(accessToken, fallbackProjectNumber = '') {
  try {
    const resp = await fetch('https://bigquery.googleapis.com/bigquery/v2/projects?maxResults=50', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && Array.isArray(data.projects) && data.projects.length > 0) {
      const exact =
        data.projects.find((p) => String(p.numericId || '') === String(fallbackProjectNumber)) ||
        data.projects[0];
      return {
        projectId: exact.id,
        friendlyName: exact.friendlyName || exact.id,
        numericId: String(exact.numericId || fallbackProjectNumber || ''),
        allProjectsCount: data.projects.length,
      };
    }
  } catch {
    // fallback to projectNumber
  }
  return {
    projectId: String(fallbackProjectNumber || ''),
    friendlyName: `Project #${fallbackProjectNumber}`,
    numericId: String(fallbackProjectNumber || ''),
    allProjectsCount: fallbackProjectNumber ? 1 : 0,
  };
}

function parseBigQueryRows(schemaFields = [], rows = []) {
  return (rows || []).map((r) => {
    const obj = {};
    const cells = r.f || [];
    for (let i = 0; i < schemaFields.length; i++) {
      const col = schemaFields[i];
      const rawVal = cells[i]?.v ?? null;
      if (rawVal !== null && (col.type === 'INTEGER' || col.type === 'INT64' || col.type === 'FLOAT' || col.type === 'NUMERIC')) {
        obj[col.name] = Number(rawVal);
      } else {
        obj[col.name] = rawVal;
      }
    }
    return obj;
  });
}

async function runBigQuerySql(accessToken, projectId, sqlQuery) {
  const t0 = Date.now();
  const resp = await fetch(
    `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: sqlQuery,
        useLegacySql: false,
        timeoutMs: 25000,
        maxResults: 200,
      }),
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data?.error?.message || `HTTP ${resp.status}`;
    throw new Error(`BigQuery API phản hồi lỗi (${data?.error?.status || resp.status}): ${msg}`);
  }
  const fields = data?.schema?.fields || [];
  const rows = parseBigQueryRows(fields, data?.rows || []);
  const bytesProcessed = Number(data?.totalBytesProcessed || 0);
  return {
    rows,
    totalRows: Number(data?.totalRows || rows.length),
    bytesProcessed,
    mbProcessed: Math.round((bytesProcessed / (1024 * 1024)) * 100) / 100,
    cacheHit: Boolean(data?.cacheHit),
    elapsedMs: Date.now() - t0,
  };
}

export async function fetchOfficialVietnamTrendingRss() {
  const t0 = Date.now();
  const resp = await fetch('https://trends.google.com/trending/rss?geo=VN', {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) {
    throw new Error(`Google Trends RSS phản hồi HTTP ${resp.status}`);
  }
  const xml = await resp.text();
  const decodeXml = (s = '') =>
    String(s)
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

  const items = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const title = decodeXml((/<title>([\s\S]*?)<\/title>/.exec(block) || [])[1] || '');
    const traffic = decodeXml((/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/.exec(block) || [])[1] || '');
    const pubDate = decodeXml((/<pubDate>([\s\S]*?)<\/pubDate>/.exec(block) || [])[1] || '');
    const newsTitle = decodeXml(
      (/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/.exec(block) || [])[1] || ''
    );
    const newsSource = decodeXml(
      (/<ht:news_item_source>([\s\S]*?)<\/ht:news_item_source>/.exec(block) || [])[1] || ''
    );
    if (title) {
      items.push({ title, traffic, pubDate, newsTitle, newsSource });
    }
  }
  return {
    items,
    elapsedMs: Date.now() - t0,
  };
}

export async function runTrendsBigQueryVerificationProbe() {
  const tStart = Date.now();
  const rssPromise = fetchOfficialVietnamTrendingRss().catch((e) => ({ items: [], error: e.message, elapsedMs: 0 }));

  const { accessToken, account, creds } = await getValidTrendsBigQueryToken();
  const projInfo = await resolveTrendsBigQueryProjectId(accessToken, creds.projectNumber);
  if (!projInfo.projectId) {
    throw new Error('Không tìm thấy Google Cloud Project nào trên tài khoản Gmail vừa cấp quyền BigQuery.');
  }

  // Persist resolved projectId on account resources
  upsertGoogleOAuthAccount({
    ...account,
    resources: [projInfo],
    lastSyncedAt: Date.now(),
    lastError: '',
  });

  // Query 1: Latest Vietnam Top Rising Terms (Partition-pruned to last 7 days -> tiny scan!)
  const risingSql = `
    WITH recent AS (
      SELECT
        CAST(refresh_date AS STRING) AS refresh_date,
        CAST(week AS STRING) AS week,
        term,
        rank,
        percent_gain,
        score,
        region_name
      FROM \`bigquery-public-data.google_trends.international_top_rising_terms\`
      WHERE refresh_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY)
        AND country_code = 'VN'
    )
    SELECT refresh_date, week, term, MIN(rank) AS best_rank, MAX(percent_gain) AS percent_gain, MAX(score) AS score,
           STRING_AGG(DISTINCT region_name, ', ' LIMIT 4) AS top_regions
    FROM recent
    WHERE refresh_date = (SELECT MAX(refresh_date) FROM recent)
      AND week = (SELECT MAX(week) FROM recent WHERE refresh_date = (SELECT MAX(refresh_date) FROM recent))
    GROUP BY refresh_date, week, term
    ORDER BY best_rank ASC, percent_gain DESC
    LIMIT 35
  `;

  // Query 2: Latest Vietnam Top Overall Terms
  const topSql = `
    WITH recent AS (
      SELECT
        CAST(refresh_date AS STRING) AS refresh_date,
        CAST(week AS STRING) AS week,
        term,
        rank,
        score,
        region_name
      FROM \`bigquery-public-data.google_trends.international_top_terms\`
      WHERE refresh_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY)
        AND country_code = 'VN'
    )
    SELECT refresh_date, week, term, MIN(rank) AS best_rank, MAX(score) AS score,
           STRING_AGG(DISTINCT region_name, ', ' LIMIT 4) AS top_regions
    FROM recent
    WHERE refresh_date = (SELECT MAX(refresh_date) FROM recent)
      AND week = (SELECT MAX(week) FROM recent WHERE refresh_date = (SELECT MAX(refresh_date) FROM recent))
    GROUP BY refresh_date, week, term
    ORDER BY best_rank ASC, score DESC
    LIMIT 35
  `;

  const [risingRes, topRes, rssRes] = await Promise.all([
    runBigQuerySql(accessToken, projInfo.projectId, risingSql),
    runBigQuerySql(accessToken, projInfo.projectId, topSql),
    rssPromise,
  ]);

  const totalMb = Math.round((risingRes.mbProcessed + topRes.mbProcessed) * 100) / 100;
  const freeQuotaPctUsed = ((totalMb / (1024 * 1024)) * 100).toFixed(5);

  return {
    ok: true,
    email: account.email,
    project: projInfo,
    totalElapsedMs: Date.now() - tStart,
    quotaSummary: {
      totalMbScanned: totalMb,
      freeMonthlyAllowanceTb: 1,
      percentOfFreeMonthlyQuota: `${freeQuotaPctUsed}%`,
      estimatedFreeRunsPerMonth: totalMb > 0 ? Math.floor((1024 * 1024) / totalMb) : 100000,
    },
    risingVietnam: risingRes,
    topVietnam: topRes,
    realtimeRssVietnam: rssRes,
  };
}

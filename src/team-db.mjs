import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { TEAM_DATA_DIR } from './config.mjs';

const TEAM_SQLITE_PATH = path.join(TEAM_DATA_DIR, 'team-runtime.sqlite');
const TEAM_JSON_PATH = path.join(TEAM_DATA_DIR, 'team-runtime-store.json');

const MIN_COMPRESS_BYTES = 180;
const BROTLI_OPTS = {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
  },
};

const MAX_TEAM_SEARCH_PER_USER = 500;
const MAX_TEAM_YT_PER_USER = 300;
const MAX_TEAM_CHAT_PER_USER = 30;

function packBrotli(value) {
  const jsonStr = JSON.stringify(value);
  const rawBuf = Buffer.from(jsonStr, 'utf8');
  if (rawBuf.byteLength >= MIN_COMPRESS_BYTES) {
    const comp = zlib.brotliCompressSync(rawBuf, BROTLI_OPTS);
    if (comp.byteLength + 16 < rawBuf.byteLength) {
      return { text: '', blob: comp };
    }
  }
  return { text: jsonStr, blob: null };
}

function unpackBrotli(blobVal, textVal, fallback = null) {
  try {
    if (blobVal && blobVal.byteLength > 0) {
      const decomp = zlib.brotliDecompressSync(blobVal);
      return JSON.parse(Buffer.from(decomp).toString('utf8'));
    }
    if (typeof textVal === 'string' && textVal.length > 0) {
      return JSON.parse(textVal);
    }
  } catch {
    // ignore corrupt payload
  }
  return fallback;
}

function getLocalDateKey(ts = Date.now()) {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function resolveTeamBucket(mode = 'ads_ideas') {
  if (mode === 'suggest_combo') return 'suggest_combo';
  if (mode === 'bulk_metrics') return 'bulk_metrics';
  if (mode === 'serp_list') return 'serp_list';
  return 'keywords';
}

function compactSummaryParams(rawParams = {}) {
  const p = rawParams && typeof rawParams === 'object' ? rawParams : {};
  const kws = Array.isArray(p.keywords) ? p.keywords : [];
  return {
    ...p,
    keywords: kws.slice(0, 6),
    totalInputKeywords: p.totalInputKeywords || kws.length || 0,
  };
}

let teamDb = null;
let teamStorageEngine = 'sqlite';

try {
  if (!fs.existsSync(TEAM_DATA_DIR)) {
    fs.mkdirSync(TEAM_DATA_DIR, { recursive: true });
  }
  const sqliteMod = await import('node:sqlite');
  if (sqliteMod?.DatabaseSync) {
    teamDb = new sqliteMod.DatabaseSync(TEAM_SQLITE_PATH, { timeout: 8000 });
    teamDb.exec(`
      PRAGMA busy_timeout = 8000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;

      CREATE TABLE IF NOT EXISTS app_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_version INTEGER NOT NULL DEFAULT 1,
        ip TEXT DEFAULT '',
        user_agent TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_appsess_user ON app_sessions(user_id);

      CREATE TABLE IF NOT EXISTS app_usage_logs (
        user_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        action_type TEXT NOT NULL,
        units INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, date_key, action_type)
      );
      CREATE INDEX IF NOT EXISTS idx_appuse_date ON app_usage_logs(date_key DESC);

      CREATE TABLE IF NOT EXISTS team_search_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        username TEXT DEFAULT '',
        query_label TEXT NOT NULL,
        mode TEXT NOT NULL,
        params_json TEXT NOT NULL,
        meta_json TEXT NOT NULL,
        items_json TEXT NOT NULL DEFAULT '',
        items_blob BLOB DEFAULT NULL,
        keyword_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tsh_user_created ON team_search_history(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS team_youtube_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        username TEXT DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'expand',
        query_label TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        item_count INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL DEFAULT '',
        payload_blob BLOB DEFAULT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tyh_user_created ON team_youtube_history(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS team_ai_chat_threads (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        messages_json TEXT NOT NULL DEFAULT '',
        messages_blob BLOB DEFAULT NULL,
        message_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tact_user_updated ON team_ai_chat_threads(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS team_oauth_accounts (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        owner_username TEXT NOT NULL DEFAULT '',
        service TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        refresh_token TEXT NOT NULL DEFAULT '',
        access_token TEXT NOT NULL DEFAULT '',
        expiry_date INTEGER NOT NULL DEFAULT 0,
        resources_json TEXT NOT NULL DEFAULT '[]',
        resources_blob BLOB DEFAULT NULL,
        is_primary INTEGER NOT NULL DEFAULT 0,
        last_synced_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_toa_owner_svc ON team_oauth_accounts(owner_user_id, service, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_toa_svc ON team_oauth_accounts(service, updated_at DESC);
    `);

    // Prune expired sessions on startup
    try {
      teamDb.prepare(`DELETE FROM app_sessions WHERE expires_at < ?`).run(Date.now());
    } catch {}
  } else {
    teamStorageEngine = 'json';
  }
} catch {
  teamStorageEngine = 'json';
  teamDb = null;
}

function loadTeamJson() {
  if (!fs.existsSync(TEAM_JSON_PATH)) {
    return { sessions: [], usageLogs: [], searchHistory: [], youtubeHistory: [], chatThreads: [], oauthAccounts: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(TEAM_JSON_PATH, 'utf8'));
  } catch {
    return { sessions: [], usageLogs: [], searchHistory: [], youtubeHistory: [], chatThreads: [], oauthAccounts: [] };
  }
}

function saveTeamJson(obj) {
  try {
    if (!fs.existsSync(TEAM_DATA_DIR)) fs.mkdirSync(TEAM_DATA_DIR, { recursive: true });
    fs.writeFileSync(TEAM_JSON_PATH, JSON.stringify(obj), 'utf8');
  } catch {}
}

export function getTeamStorageInfo() {
  return {
    engine: teamStorageEngine,
    dir: TEAM_DATA_DIR,
    path: teamStorageEngine === 'sqlite' ? TEAM_SQLITE_PATH : TEAM_JSON_PATH,
  };
}

// ============================================================================
// 1. User Sessions (30-day HttpOnly Cookie Token Hash)
// ============================================================================

export function createUserSession({
  tokenHash,
  userId,
  tokenVersion = 1,
  ip = '',
  userAgent = '',
  ttlSec = 30 * 24 * 60 * 60,
} = {}) {
  const now = Date.now();
  const expiresAt = now + ttlSec * 1000;
  if (teamDb) {
    teamDb
      .prepare(
        `INSERT OR REPLACE INTO app_sessions (token_hash, user_id, token_version, ip, user_agent, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(tokenHash, userId, Number(tokenVersion || 1), String(ip || '').slice(0, 64), String(userAgent || '').slice(0, 180), now, now, expiresAt);
    return { tokenHash, userId, expiresAt };
  }
  const s = loadTeamJson();
  s.sessions = (s.sessions || []).filter((x) => x.tokenHash !== tokenHash && x.expiresAt > now);
  s.sessions.push({ tokenHash, userId, tokenVersion: Number(tokenVersion || 1), ip, userAgent, createdAt: now, lastSeenAt: now, expiresAt });
  saveTeamJson(s);
  return { tokenHash, userId, expiresAt };
}

export function getUserSessionByTokenHash(tokenHash) {
  if (!tokenHash) return null;
  const now = Date.now();
  if (teamDb) {
    const r = teamDb.prepare(`SELECT * FROM app_sessions WHERE token_hash = ?`).get(tokenHash);
    if (!r) return null;
    if (Number(r.expires_at || 0) <= now) {
      try {
        teamDb.prepare(`DELETE FROM app_sessions WHERE token_hash = ?`).run(tokenHash);
      } catch {}
      return null;
    }
    return {
      tokenHash: r.token_hash,
      userId: r.user_id,
      tokenVersion: Number(r.token_version || 1),
      ip: r.ip || '',
      createdAt: Number(r.created_at || 0),
      lastSeenAt: Number(r.last_seen_at || 0),
      expiresAt: Number(r.expires_at || 0),
    };
  }
  const s = loadTeamJson();
  const hit = (s.sessions || []).find((x) => x.tokenHash === tokenHash && x.expiresAt > now);
  return hit || null;
}

export function touchUserSession(tokenHash) {
  if (!tokenHash || !teamDb) return;
  try {
    teamDb.prepare(`UPDATE app_sessions SET last_seen_at = ? WHERE token_hash = ?`).run(Date.now(), tokenHash);
  } catch {}
}

export function deleteUserSessionByTokenHash(tokenHash) {
  if (!tokenHash) return;
  if (teamDb) {
    teamDb.prepare(`DELETE FROM app_sessions WHERE token_hash = ?`).run(tokenHash);
    return;
  }
  const s = loadTeamJson();
  s.sessions = (s.sessions || []).filter((x) => x.tokenHash !== tokenHash);
  saveTeamJson(s);
}

export function revokeAllSessionsForUser(userId) {
  if (!userId) return;
  if (teamDb) {
    teamDb.prepare(`DELETE FROM app_sessions WHERE user_id = ?`).run(userId);
    return;
  }
  const s = loadTeamJson();
  s.sessions = (s.sessions || []).filter((x) => x.userId !== userId);
  saveTeamJson(s);
}

// ============================================================================
// 2. Per-User Daily Quota & Audit Usage Logs
// ============================================================================

export function recordUserUsage(userId, actionType, units = 1) {
  const uid = String(userId || '').trim();
  const act = String(actionType || '').trim();
  const add = Math.max(0, Math.round(Number(units || 0)));
  if (!uid || !act || add <= 0) return;
  const dateKey = getLocalDateKey();
  const now = Date.now();

  if (teamDb) {
    teamDb
      .prepare(
        `INSERT INTO app_usage_logs (user_id, date_key, action_type, units, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date_key, action_type)
         DO UPDATE SET units = units + excluded.units, updated_at = excluded.updated_at`
      )
      .run(uid, dateKey, act, add, now);
    return;
  }
  const s = loadTeamJson();
  if (!Array.isArray(s.usageLogs)) s.usageLogs = [];
  const hit = s.usageLogs.find((x) => x.userId === uid && x.dateKey === dateKey && x.actionType === act);
  if (hit) {
    hit.units += add;
    hit.updatedAt = now;
  } else {
    s.usageLogs.push({ userId: uid, dateKey, actionType: act, units: add, updatedAt: now });
  }
  saveTeamJson(s);
}

export function getUserTodayUsage(userId) {
  const empty = {
    dateKey: getLocalDateKey(),
    rank_check: 0,
    yt_serp: 0,
    ads_lookup: 0,
    yt_discover: 0,
    gemini_ai: 0,
    gsc_query: 0,
    ga4_query: 0,
  };
  const uid = String(userId || '').trim();
  if (!uid) return empty;
  const dateKey = empty.dateKey;

  if (teamDb) {
    const rows = teamDb
      .prepare(`SELECT action_type, units FROM app_usage_logs WHERE user_id = ? AND date_key = ?`)
      .all(uid, dateKey);
    for (const r of rows) {
      empty[r.action_type] = Number(r.units || 0);
    }
    return empty;
  }
  const s = loadTeamJson();
  for (const r of s.usageLogs || []) {
    if (r.userId === uid && r.dateKey === dateKey) {
      empty[r.actionType] = Number(r.units || 0);
    }
  }
  return empty;
}

export function getAllUsersUsageSummary(days = 7) {
  const todayKey = getLocalDateKey();
  const cutoffKey = getLocalDateKey(Date.now() - Math.max(1, Number(days || 7) - 1) * 86_400_000);
  const byUser = {};

  const ensure = (uid) => {
    if (!byUser[uid]) {
      byUser[uid] = {
        userId: uid,
        today: { rank_check: 0, yt_serp: 0, ads_lookup: 0, yt_discover: 0, gemini_ai: 0, gsc_query: 0, ga4_query: 0 },
        week: { rank_check: 0, yt_serp: 0, ads_lookup: 0, yt_discover: 0, gemini_ai: 0, gsc_query: 0, ga4_query: 0 },
        lastActiveAt: 0,
      };
    }
    return byUser[uid];
  };

  if (teamDb) {
    const rows = teamDb
      .prepare(`SELECT user_id, date_key, action_type, units, updated_at FROM app_usage_logs WHERE date_key >= ?`)
      .all(cutoffKey);
    for (const r of rows) {
      const u = ensure(r.user_id);
      const val = Number(r.units || 0);
      if (r.date_key === todayKey) {
        u.today[r.action_type] = (u.today[r.action_type] || 0) + val;
      }
      u.week[r.action_type] = (u.week[r.action_type] || 0) + val;
      u.lastActiveAt = Math.max(u.lastActiveAt, Number(r.updated_at || 0));
    }
    return { todayKey, cutoffKey, byUser };
  }

  const s = loadTeamJson();
  for (const r of s.usageLogs || []) {
    if (r.dateKey < cutoffKey) continue;
    const u = ensure(r.userId);
    const val = Number(r.units || 0);
    if (r.dateKey === todayKey) u.today[r.actionType] = (u.today[r.actionType] || 0) + val;
    u.week[r.actionType] = (u.week[r.actionType] || 0) + val;
    u.lastActiveAt = Math.max(u.lastActiveAt, Number(r.updatedAt || 0));
  }
  return { todayKey, cutoffKey, byUser };
}

// ============================================================================
// 3. Per-User Isolated Search History (Keyword Planner & Check Rank)
// ============================================================================

export function listTeamSearchHistory(userId = '*') {
  if (teamDb) {
    const rows =
      userId === '*'
        ? teamDb
            .prepare(
              `SELECT id, user_id, username, query_label, mode, params_json, meta_json, keyword_count, created_at
               FROM team_search_history
               ORDER BY created_at DESC
               LIMIT 1000`
            )
            .all()
        : teamDb
            .prepare(
              `SELECT id, user_id, username, query_label, mode, params_json, meta_json, keyword_count, created_at
               FROM team_search_history
               WHERE user_id = ?
               ORDER BY created_at DESC
               LIMIT ?`
            )
            .all(userId, MAX_TEAM_SEARCH_PER_USER);

    return rows.map((r) => {
      let params = {};
      let meta = {};
      try { params = JSON.parse(r.params_json || '{}'); } catch {}
      try { meta = JSON.parse(r.meta_json || '{}'); } catch {}
      return {
        id: r.id,
        userId: r.user_id,
        username: r.username || '',
        queryLabel: r.query_label,
        mode: r.mode,
        bucket: resolveTeamBucket(r.mode),
        params: compactSummaryParams(params),
        meta: { ...meta, hasYoyData: meta.hasYoyData ?? true },
        keywordCount: Number(r.keyword_count || 0),
        createdAt: Number(r.created_at || 0),
        isTeamEntry: true,
      };
    });
  }
  const s = loadTeamJson();
  return (s.searchHistory || [])
    .filter((h) => userId === '*' || h.userId === userId)
    .slice(0, MAX_TEAM_SEARCH_PER_USER)
    .map(({ items, ...rest }) => ({ ...rest, isTeamEntry: true }));
}

export function getTeamSearchHistoryEntry(historyId, userId = '', isAdmin = false) {
  if (!historyId) return null;
  if (teamDb) {
    const r = isAdmin
      ? teamDb.prepare(`SELECT * FROM team_search_history WHERE id = ?`).get(historyId)
      : teamDb.prepare(`SELECT * FROM team_search_history WHERE id = ? AND user_id = ?`).get(historyId, userId);
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      username: r.username || '',
      queryLabel: r.query_label,
      mode: r.mode,
      params: JSON.parse(r.params_json || '{}'),
      meta: JSON.parse(r.meta_json || '{}'),
      items: unpackBrotli(r.items_blob, r.items_json, []),
      keywordCount: Number(r.keyword_count || 0),
      createdAt: Number(r.created_at || 0),
      isTeamEntry: true,
    };
  }
  const s = loadTeamJson();
  const hit = (s.searchHistory || []).find((h) => h.id === historyId && (isAdmin || h.userId === userId));
  return hit || null;
}

export function findMatchingTeamSearchHistoryEntry(userId, {
  mode = 'ads_ideas',
  keywords = [],
  pageUrl = '',
  pageSize = 350,
  depth = 'standard',
  historyMonths = 12,
  maxAgeMs = 30 * 86_400_000,
} = {}) {
  if (!userId) return null;
  const normSeeds = (Array.isArray(keywords) ? keywords : [keywords])
    .map((k) => String(k || '').trim().toLowerCase())
    .filter(Boolean)
    .join('|');
  const normUrl = String(pageUrl || '').trim().toLowerCase();
  const cutoff = Date.now() - maxAgeMs;

  const list = listTeamSearchHistory(userId);
  for (const h of list) {
    if (h.mode !== mode || h.createdAt < cutoff) continue;
    const p = h.params || {};
    const pSeeds = (Array.isArray(p.keywords) ? p.keywords : []).map((k) => String(k || '').trim().toLowerCase()).filter(Boolean).join('|');
    if (pSeeds !== normSeeds) continue;
    if (String(p.pageUrl || '').trim().toLowerCase() !== normUrl) continue;
    if (Number(p.historyMonths || 12) !== Number(historyMonths || 12)) continue;
    if (mode === 'ads_ideas' && Number(p.pageSize || 350) !== Number(pageSize || 350)) continue;
    if (mode === 'suggest_combo' && String(p.depth || 'standard') !== String(depth || 'standard')) continue;
    return getTeamSearchHistoryEntry(h.id, userId, false);
  }
  return null;
}

export function saveTeamSearchHistoryEntry(userId, username, {
  queryLabel = '',
  mode = 'ads_ideas',
  params = {},
  meta = {},
  items = [],
} = {}) {
  const now = Date.now();
  const id = `tsh_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cleanLabel = String(queryLabel || 'Tra cứu').trim().slice(0, 140);
  const arr = Array.isArray(items) ? items : [];
  const metaClean = { ...meta, hasYoyData: true };

  if (teamDb) {
    const packed = packBrotli(arr);
    teamDb
      .prepare(
        `INSERT INTO team_search_history (id, user_id, username, query_label, mode, params_json, meta_json, items_json, items_blob, keyword_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, userId, username || '', cleanLabel, mode, JSON.stringify(params || {}), JSON.stringify(metaClean), packed.text, packed.blob, arr.length, now);

    teamDb
      .prepare(
        `DELETE FROM team_search_history
         WHERE user_id = ? AND id NOT IN (
           SELECT id FROM team_search_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
         )`
      )
      .run(userId, userId, MAX_TEAM_SEARCH_PER_USER);

    return {
      id,
      userId,
      username: username || '',
      queryLabel: cleanLabel,
      mode,
      bucket: resolveTeamBucket(mode),
      params: compactSummaryParams(params),
      meta: metaClean,
      keywordCount: arr.length,
      createdAt: now,
      isTeamEntry: true,
    };
  }

  const s = loadTeamJson();
  if (!Array.isArray(s.searchHistory)) s.searchHistory = [];
  const entry = {
    id,
    userId,
    username: username || '',
    queryLabel: cleanLabel,
    mode,
    bucket: resolveTeamBucket(mode),
    params: compactSummaryParams(params),
    meta: metaClean,
    items: arr,
    keywordCount: arr.length,
    createdAt: now,
    isTeamEntry: true,
  };
  s.searchHistory.unshift(entry);
  saveTeamJson(s);
  const { items: _omit, ...summary } = entry;
  return summary;
}

export function updateTeamSearchHistoryItems(historyId, userId, items = [], isAdmin = false) {
  const existing = getTeamSearchHistoryEntry(historyId, userId, isAdmin);
  if (!existing) return null;
  const arr = Array.isArray(items) ? items : [];
  if (teamDb) {
    const packed = packBrotli(arr);
    teamDb
      .prepare(`UPDATE team_search_history SET items_json = ?, items_blob = ?, keyword_count = ? WHERE id = ?`)
      .run(packed.text, packed.blob, arr.length, historyId);
    return { ...existing, items: arr, keywordCount: arr.length };
  }
  const s = loadTeamJson();
  const idx = (s.searchHistory || []).findIndex((h) => h.id === historyId);
  if (idx >= 0) {
    s.searchHistory[idx].items = arr;
    s.searchHistory[idx].keywordCount = arr.length;
    saveTeamJson(s);
  }
  return { ...existing, items: arr, keywordCount: arr.length };
}

export function deleteTeamSearchHistoryEntry(historyId, userId, isAdmin = false) {
  if (teamDb) {
    if (isAdmin) {
      teamDb.prepare(`DELETE FROM team_search_history WHERE id = ?`).run(historyId);
    } else {
      teamDb.prepare(`DELETE FROM team_search_history WHERE id = ? AND user_id = ?`).run(historyId, userId);
    }
    return listTeamSearchHistory(userId);
  }
  const s = loadTeamJson();
  s.searchHistory = (s.searchHistory || []).filter((h) => !(h.id === historyId && (isAdmin || h.userId === userId)));
  saveTeamJson(s);
  return listTeamSearchHistory(userId);
}

export function clearTeamSearchHistory(userId, scope = 'all') {
  if (!userId) return [];
  if (teamDb) {
    if (scope === 'all') {
      teamDb.prepare(`DELETE FROM team_search_history WHERE user_id = ?`).run(userId);
    } else if (scope === 'serp_list') {
      teamDb.prepare(`DELETE FROM team_search_history WHERE user_id = ? AND mode = 'serp_list'`).run(userId);
    } else if (scope === 'suggest_combo') {
      teamDb.prepare(`DELETE FROM team_search_history WHERE user_id = ? AND mode = 'suggest_combo'`).run(userId);
    } else if (scope === 'bulk_metrics') {
      teamDb.prepare(`DELETE FROM team_search_history WHERE user_id = ? AND mode = 'bulk_metrics'`).run(userId);
    } else if (scope === 'keywords') {
      teamDb
        .prepare(`DELETE FROM team_search_history WHERE user_id = ? AND mode NOT IN ('serp_list','suggest_combo','bulk_metrics')`)
        .run(userId);
    }
    return listTeamSearchHistory(userId);
  }
  const s = loadTeamJson();
  s.searchHistory = (s.searchHistory || []).filter((h) => {
    if (h.userId !== userId) return true;
    if (scope === 'all') return false;
    return resolveTeamBucket(h.mode) !== scope;
  });
  saveTeamJson(s);
  return listTeamSearchHistory(userId);
}

// ============================================================================
// 4. Per-User Isolated YouTube History
// ============================================================================

export function listTeamYouTubeHistory(userId, limit = 300) {
  const cap = Math.min(MAX_TEAM_YT_PER_USER, Math.max(20, Number(limit) || 300));
  if (teamDb) {
    const rows =
      userId === '*'
        ? teamDb
            .prepare(`SELECT id, user_id, username, mode, query_label, meta_json, item_count, created_at FROM team_youtube_history ORDER BY created_at DESC LIMIT ?`)
            .all(cap)
        : teamDb
            .prepare(`SELECT id, user_id, username, mode, query_label, meta_json, item_count, created_at FROM team_youtube_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`)
            .all(userId, cap);
    return rows.map((r) => {
      let meta = {};
      try { meta = JSON.parse(r.meta_json || '{}'); } catch {}
      return {
        id: r.id,
        userId: r.user_id,
        username: r.username || '',
        mode: r.mode || 'expand',
        queryLabel: r.query_label || '',
        meta,
        itemCount: Number(r.item_count || 0),
        createdAt: Number(r.created_at || 0),
      };
    });
  }
  const s = loadTeamJson();
  return (s.youtubeHistory || [])
    .filter((h) => userId === '*' || h.userId === userId)
    .slice(0, cap)
    .map(({ payload, ...rest }) => rest);
}

export function getTeamYouTubeHistoryEntry(id, userId, isAdmin = false) {
  if (!id) return null;
  if (teamDb) {
    const r = isAdmin
      ? teamDb.prepare(`SELECT * FROM team_youtube_history WHERE id = ?`).get(id)
      : teamDb.prepare(`SELECT * FROM team_youtube_history WHERE id = ? AND user_id = ?`).get(id, userId);
    if (!r) return null;
    let meta = {};
    try { meta = JSON.parse(r.meta_json || '{}'); } catch {}
    return {
      id: r.id,
      userId: r.user_id,
      mode: r.mode || 'expand',
      queryLabel: r.query_label || '',
      meta,
      itemCount: Number(r.item_count || 0),
      payload: unpackBrotli(r.payload_blob, r.payload_json, null),
      createdAt: Number(r.created_at || 0),
    };
  }
  const s = loadTeamJson();
  return (s.youtubeHistory || []).find((h) => h.id === id && (isAdmin || h.userId === userId)) || null;
}

export function saveTeamYouTubeHistoryEntry(userId, username, {
  mode = 'expand',
  queryLabel = '',
  meta = {},
  itemCount = 0,
  payload = null,
} = {}) {
  const now = Date.now();
  const id = `tyh_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cleanMode = ['expand', 'bulk_list', 'channel_outlier', 'ads_transparency'].includes(mode) ? mode : 'expand';
  const cleanLabel = String(queryLabel || 'Phiên YouTube').trim().slice(0, 140);
  const count = Number(itemCount || 0);

  if (teamDb) {
    const packed = packBrotli(payload);
    teamDb
      .prepare(
        `INSERT INTO team_youtube_history (id, user_id, username, mode, query_label, meta_json, item_count, payload_json, payload_blob, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, userId, username || '', cleanMode, cleanLabel, JSON.stringify(meta || {}), count, packed.text, packed.blob, now);

    teamDb
      .prepare(
        `DELETE FROM team_youtube_history WHERE user_id = ? AND id NOT IN (
           SELECT id FROM team_youtube_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
         )`
      )
      .run(userId, userId, MAX_TEAM_YT_PER_USER);

    return { id, userId, mode: cleanMode, queryLabel: cleanLabel, meta: meta || {}, itemCount: count, createdAt: now };
  }

  const s = loadTeamJson();
  if (!Array.isArray(s.youtubeHistory)) s.youtubeHistory = [];
  const rec = { id, userId, username: username || '', mode: cleanMode, queryLabel: cleanLabel, meta: meta || {}, itemCount: count, payload, createdAt: now };
  s.youtubeHistory.unshift(rec);
  saveTeamJson(s);
  const { payload: _omit, ...sum } = rec;
  return sum;
}

export function findMatchingTeamYouTubeHistoryEntry(userId, mode = 'ads_transparency', querySig = '', maxAgeMs = 30 * 86_400_000) {
  const cleanSig = String(querySig || '').trim();
  if (!userId || !cleanSig) return null;
  const cutoff = Number.isFinite(maxAgeMs) ? Date.now() - maxAgeMs : 0;
  const list = listTeamYouTubeHistory(userId, 300);
  for (const h of list) {
    if (h.mode !== mode) continue;
    if (cutoff > 0 && Number(h.createdAt || 0) < cutoff) continue;
    if (String(h.meta?.querySig || '').trim() === cleanSig) {
      return getTeamYouTubeHistoryEntry(h.id, userId, false);
    }
  }
  return null;
}

export function updateTeamYouTubeHistoryPayload(id, userId, payload, isAdmin = false, { itemCount, meta, queryLabel, createdAt } = {}) {
  if (!id || !payload) return false;
  if (teamDb) {
    const packed = packBrotli(payload);
    const sets = ['payload_json = ?', 'payload_blob = ?'];
    const args = [packed.text, packed.blob];
    if (itemCount !== undefined) {
      sets.push('item_count = ?');
      args.push(Number(itemCount || 0));
    }
    if (meta !== undefined) {
      sets.push('meta_json = ?');
      args.push(JSON.stringify(meta || {}));
    }
    if (queryLabel !== undefined && String(queryLabel).trim()) {
      sets.push('query_label = ?');
      args.push(String(queryLabel).trim().slice(0, 140));
    }
    if (createdAt !== undefined && Number(createdAt) > 0) {
      sets.push('created_at = ?');
      args.push(Number(createdAt));
    }
    const res = isAdmin
      ? teamDb.prepare(`UPDATE team_youtube_history SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
      : teamDb.prepare(`UPDATE team_youtube_history SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...args, id, userId);
    return Number(res?.changes || 0) > 0;
  }
  const s = loadTeamJson();
  const hit = (s.youtubeHistory || []).find((h) => h.id === id && (isAdmin || h.userId === userId));
  if (!hit) return false;
  hit.payload = payload;
  if (itemCount !== undefined) hit.itemCount = Number(itemCount || 0);
  if (meta !== undefined) hit.meta = meta || {};
  if (queryLabel !== undefined && String(queryLabel).trim()) hit.queryLabel = String(queryLabel).trim().slice(0, 140);
  if (createdAt !== undefined && Number(createdAt) > 0) hit.createdAt = Number(createdAt);
  saveTeamJson(s);
  return true;
}

export function deleteTeamYouTubeHistoryEntry(id, userId, isAdmin = false) {
  if (teamDb) {
    if (isAdmin) teamDb.prepare(`DELETE FROM team_youtube_history WHERE id = ?`).run(id);
    else teamDb.prepare(`DELETE FROM team_youtube_history WHERE id = ? AND user_id = ?`).run(id, userId);
    return listTeamYouTubeHistory(userId);
  }
  const s = loadTeamJson();
  s.youtubeHistory = (s.youtubeHistory || []).filter((h) => !(h.id === id && (isAdmin || h.userId === userId)));
  saveTeamJson(s);
  return listTeamYouTubeHistory(userId);
}

export function clearTeamYouTubeHistory(userId, mode = 'all') {
  if (!userId) return [];
  if (teamDb) {
    if (mode === 'all') {
      teamDb.prepare(`DELETE FROM team_youtube_history WHERE user_id = ?`).run(userId);
    } else {
      teamDb.prepare(`DELETE FROM team_youtube_history WHERE user_id = ? AND mode = ?`).run(userId, mode);
    }
    return listTeamYouTubeHistory(userId);
  }
  const s = loadTeamJson();
  s.youtubeHistory = (s.youtubeHistory || []).filter((h) => h.userId !== userId || (mode !== 'all' && h.mode !== mode));
  saveTeamJson(s);
  return listTeamYouTubeHistory(userId);
}

// ============================================================================
// 5. Per-User Isolated Gemini AI Chat Threads
// ============================================================================

export function listTeamAiChatThreads(userId, limit = 30) {
  if (!userId) return [];
  const cap = Math.min(MAX_TEAM_CHAT_PER_USER, Math.max(5, Number(limit) || 30));
  if (teamDb) {
    const rows = teamDb
      .prepare(
        `SELECT id, title, model, message_count, created_at, updated_at
         FROM team_ai_chat_threads
         WHERE user_id = ? AND message_count > 0
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .all(userId, cap);
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      model: r.model,
      messageCount: Number(r.message_count || 0),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
    }));
  }
  const s = loadTeamJson();
  return (s.chatThreads || [])
    .filter((t) => t.userId === userId && Number(t.messageCount || 0) > 0)
    .slice(0, cap)
    .map(({ messages, ...rest }) => rest);
}

export function getTeamAiChatThread(threadId, userId) {
  if (!userId) return null;
  if (teamDb) {
    const r = threadId
      ? teamDb.prepare(`SELECT * FROM team_ai_chat_threads WHERE id = ? AND user_id = ?`).get(threadId, userId)
      : teamDb
          .prepare(`SELECT * FROM team_ai_chat_threads WHERE user_id = ? AND message_count > 0 ORDER BY updated_at DESC LIMIT 1`)
          .get(userId);
    if (!r) return null;
    return {
      id: r.id,
      title: r.title,
      model: r.model,
      messages: unpackBrotli(r.messages_blob, r.messages_json, []),
      messageCount: Number(r.message_count || 0),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
    };
  }
  const s = loadTeamJson();
  const hit = threadId
    ? (s.chatThreads || []).find((t) => t.id === threadId && t.userId === userId)
    : (s.chatThreads || []).find((t) => t.userId === userId && Number(t.messageCount || 0) > 0);
  return hit || null;
}

export function saveTeamAiChatThread(userId, { id = '', title = '', model = 'gemini-4-hydrogen', messages = [] } = {}) {
  const arr = Array.isArray(messages) ? messages.slice(-120) : [];
  if (arr.length === 0) return null;
  const now = Date.now();
  const threadId = id || `tchat_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const firstUserMsg = arr.find((m) => m.role === 'user')?.text || '';
  const cleanTitle =
    String(title || '').trim().slice(0, 72) ||
    String(firstUserMsg).replace(/\s+/g, ' ').trim().slice(0, 56) ||
    'Đoạn chat AI';

  if (teamDb) {
    const existing = teamDb.prepare(`SELECT created_at FROM team_ai_chat_threads WHERE id = ? AND user_id = ?`).get(threadId, userId);
    const createdAt = existing ? Number(existing.created_at || now) : now;
    const packed = packBrotli(arr);
    teamDb
      .prepare(
        `INSERT OR REPLACE INTO team_ai_chat_threads (id, user_id, title, model, messages_json, messages_blob, message_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(threadId, userId, cleanTitle, model || 'gemini-4-hydrogen', packed.text, packed.blob, arr.length, createdAt, now);

    teamDb
      .prepare(
        `DELETE FROM team_ai_chat_threads WHERE user_id = ? AND id NOT IN (
           SELECT id FROM team_ai_chat_threads WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?
         )`
      )
      .run(userId, userId, MAX_TEAM_CHAT_PER_USER);

    return { id: threadId, title: cleanTitle, model, messages: arr, messageCount: arr.length, createdAt, updatedAt: now };
  }

  const s = loadTeamJson();
  if (!Array.isArray(s.chatThreads)) s.chatThreads = [];
  const idx = s.chatThreads.findIndex((t) => t.id === threadId && t.userId === userId);
  const rec = { id: threadId, userId, title: cleanTitle, model, messages: arr, messageCount: arr.length, createdAt: idx >= 0 ? s.chatThreads[idx].createdAt : now, updatedAt: now };
  if (idx >= 0) s.chatThreads[idx] = rec;
  else s.chatThreads.unshift(rec);
  saveTeamJson(s);
  return rec;
}

export function deleteTeamAiChatThread(threadId, userId) {
  if (!userId) return;
  if (teamDb) {
    if (threadId) {
      teamDb.prepare(`DELETE FROM team_ai_chat_threads WHERE id = ? AND user_id = ?`).run(threadId, userId);
    } else {
      teamDb.prepare(`DELETE FROM team_ai_chat_threads WHERE user_id = ? AND message_count = 0`).run(userId);
    }
    return;
  }
  const s = loadTeamJson();
  s.chatThreads = (s.chatThreads || []).filter((t) =>
    threadId ? !(t.id === threadId && t.userId === userId) : !(t.userId === userId && Number(t.messageCount || 0) === 0)
  );
  saveTeamJson(s);
}

// ============================================================================
// 6. Per-User Self-Connected Google OAuth Accounts (GSC / GA4 / YouTube)
//    Stored strictly on Local SSD (Method 3A), isolated per owner_user_id,
//    and visible to Admin for centralized management & reporting.
// ============================================================================

const VALID_TEAM_OAUTH_SERVICES = ['gsc', 'ga4', 'yt_analytics'];

function formatTeamOAuthRow(r, includeTokens = false) {
  if (!r) return null;
  const resources =
    r.resources !== undefined
      ? r.resources
      : unpackBrotli(r.resources_blob, r.resources_json, []);
  return {
    id: r.id,
    ownerUserId: String(r.owner_user_id ?? r.ownerUserId ?? '').trim(),
    ownerUsername: String(r.owner_username ?? r.ownerUsername ?? '').trim(),
    isTeamOwned: true,
    service: r.service,
    email: r.email || '',
    ...(includeTokens
      ? {
          refreshToken: r.refresh_token ?? r.refreshToken ?? '',
          accessToken: r.access_token ?? r.accessToken ?? '',
          expiryDate: Number(r.expiry_date ?? r.expiryDate ?? 0),
        }
      : {}),
    resources: Array.isArray(resources) ? resources : [],
    isPrimary: Boolean(r.is_primary ?? r.isPrimary),
    lastSyncedAt: Number(r.last_synced_at ?? r.lastSyncedAt ?? 0),
    lastError: r.last_error ?? r.lastError ?? '',
    createdAt: Number(r.created_at ?? r.createdAt ?? 0),
    updatedAt: Number(r.updated_at ?? r.updatedAt ?? 0),
  };
}

export function listTeamOAuthAccounts(service = '', { ownerUserId = '', includeTokens = false } = {}) {
  const svc = String(service || '').trim().toLowerCase();
  const uid = String(ownerUserId || '').trim();
  let list = [];
  if (teamDb) {
    let rows = [];
    if (svc && uid) {
      rows = teamDb
        .prepare(`SELECT * FROM team_oauth_accounts WHERE service = ? AND owner_user_id = ? ORDER BY is_primary DESC, created_at ASC`)
        .all(svc, uid);
    } else if (svc) {
      rows = teamDb
        .prepare(`SELECT * FROM team_oauth_accounts WHERE service = ? ORDER BY created_at ASC`)
        .all(svc);
    } else if (uid) {
      rows = teamDb
        .prepare(`SELECT * FROM team_oauth_accounts WHERE owner_user_id = ? ORDER BY service ASC, is_primary DESC, created_at ASC`)
        .all(uid);
    } else {
      rows = teamDb
        .prepare(`SELECT * FROM team_oauth_accounts ORDER BY service ASC, created_at ASC`)
        .all();
    }
    list = rows.map((r) => formatTeamOAuthRow(r, includeTokens));
  } else {
    const s = loadTeamJson();
    list = (s.oauthAccounts || [])
      .filter((r) => (!svc || r.service === svc) && (!uid || r.ownerUserId === uid))
      .map((r) => formatTeamOAuthRow(r, includeTokens));
  }
  return list.sort((a, b) => {
    if (a.ownerUserId === b.ownerUserId && a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.createdAt - b.createdAt;
  });
}

export function getTeamOAuthAccountById(id, { includeTokens = true } = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  if (teamDb) {
    const r = teamDb.prepare(`SELECT * FROM team_oauth_accounts WHERE id = ?`).get(cleanId);
    return r ? formatTeamOAuthRow(r, includeTokens) : null;
  }
  const s = loadTeamJson();
  const hit = (s.oauthAccounts || []).find((a) => a.id === cleanId);
  return hit ? formatTeamOAuthRow(hit, includeTokens) : null;
}

export function upsertTeamOAuthAccount({
  id,
  ownerUserId,
  ownerUsername = '',
  service,
  email = '',
  refreshToken = '',
  accessToken,
  expiryDate,
  resources,
  isPrimary,
  lastSyncedAt,
  lastError,
}) {
  const now = Date.now();
  const svc = String(service || '').trim().toLowerCase();
  if (!VALID_TEAM_OAUTH_SERVICES.includes(svc)) {
    throw new Error(`Loại dịch vụ OAuth thành viên không hợp lệ: ${service}`);
  }
  const uid = String(ownerUserId || '').trim();
  if (!uid) {
    throw new Error('Thiếu mã tài khoản chủ sở hữu (ownerUserId) cho kết nối OAuth.');
  }
  const cleanEmail = String(email || '').trim().toLowerCase() || 'google-account';
  const existingForOwner = listTeamOAuthAccounts(svc, { ownerUserId: uid, includeTokens: true });
  const existing =
    (id && existingForOwner.find((a) => a.id === id)) ||
    existingForOwner.find((a) => a.email.toLowerCase() === cleanEmail) ||
    null;

  const targetId = existing?.id || (id && String(id).startsWith('toa_') ? id : `toa_${svc}_${crypto.randomBytes(5).toString('hex')}`);
  const finalOwnerName = String(ownerUsername || existing?.ownerUsername || '').trim();
  const finalRefresh = String(refreshToken || existing?.refreshToken || '').trim();
  if (!finalRefresh) {
    throw new Error('Không nhận được refresh_token từ Google OAuth. Vui lòng đăng nhập và tích chọn đủ quyền.');
  }
  const finalAccess = accessToken !== undefined ? String(accessToken) : (existing?.accessToken || '');
  const finalExpiry = expiryDate !== undefined ? Number(expiryDate) : (existing?.expiryDate || 0);
  const finalResources = Array.isArray(resources) ? resources : (existing?.resources || []);
  const shouldBePrimary =
    isPrimary !== undefined ? Boolean(isPrimary) : existing ? existing.isPrimary : existingForOwner.length === 0;
  const finalSynced = lastSyncedAt !== undefined ? Number(lastSyncedAt) : (existing?.lastSyncedAt || 0);
  const finalErr = lastError !== undefined ? String(lastError) : (existing?.lastError || '');
  const createdAt = existing?.createdAt || now;

  if (teamDb) {
    if (shouldBePrimary) {
      teamDb.prepare(`UPDATE team_oauth_accounts SET is_primary = 0 WHERE owner_user_id = ? AND service = ?`).run(uid, svc);
    }
    const packed = packBrotli(finalResources);
    teamDb
      .prepare(`
        INSERT INTO team_oauth_accounts (
          id, owner_user_id, owner_username, service, email, refresh_token, access_token, expiry_date,
          resources_json, resources_blob, is_primary, last_synced_at, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          owner_username = excluded.owner_username,
          email = excluded.email,
          refresh_token = excluded.refresh_token,
          access_token = excluded.access_token,
          expiry_date = excluded.expiry_date,
          resources_json = excluded.resources_json,
          resources_blob = excluded.resources_blob,
          is_primary = excluded.is_primary,
          last_synced_at = excluded.last_synced_at,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at
      `)
      .run(
        targetId,
        uid,
        finalOwnerName,
        svc,
        cleanEmail,
        finalRefresh,
        finalAccess,
        finalExpiry,
        packed.text,
        packed.blob,
        shouldBePrimary ? 1 : 0,
        finalSynced,
        finalErr,
        createdAt,
        now
      );
    return getTeamOAuthAccountById(targetId, { includeTokens: false });
  }

  const s = loadTeamJson();
  if (!Array.isArray(s.oauthAccounts)) s.oauthAccounts = [];
  if (shouldBePrimary) {
    for (const a of s.oauthAccounts) {
      if (a.ownerUserId === uid && a.service === svc) a.isPrimary = false;
    }
  }
  const rec = {
    id: targetId,
    ownerUserId: uid,
    ownerUsername: finalOwnerName,
    service: svc,
    email: cleanEmail,
    refreshToken: finalRefresh,
    accessToken: finalAccess,
    expiryDate: finalExpiry,
    resources: finalResources,
    isPrimary: shouldBePrimary,
    lastSyncedAt: finalSynced,
    lastError: finalErr,
    createdAt,
    updatedAt: now,
  };
  const idx = s.oauthAccounts.findIndex((a) => a.id === targetId);
  if (idx >= 0) s.oauthAccounts[idx] = rec;
  else s.oauthAccounts.push(rec);
  saveTeamJson(s);
  return getTeamOAuthAccountById(targetId, { includeTokens: false });
}

export function setPrimaryTeamOAuthAccount(ownerUserId, service, id) {
  const acc = getTeamOAuthAccountById(id, { includeTokens: true });
  if (!acc || acc.service !== service) return null;
  if (ownerUserId && acc.ownerUserId !== ownerUserId) return null;
  return upsertTeamOAuthAccount({ ...acc, isPrimary: true });
}

export function deleteTeamOAuthAccount(id, { ownerUserId = '', isAdmin = false } = {}) {
  const target = getTeamOAuthAccountById(id, { includeTokens: false });
  if (!target) return false;
  if (!isAdmin && target.ownerUserId !== ownerUserId) return false;
  if (teamDb) {
    teamDb.prepare(`DELETE FROM team_oauth_accounts WHERE id = ?`).run(id);
  } else {
    const s = loadTeamJson();
    s.oauthAccounts = (s.oauthAccounts || []).filter((a) => a.id !== id);
    saveTeamJson(s);
  }
  const rem = listTeamOAuthAccounts(target.service, { ownerUserId: target.ownerUserId, includeTokens: true });
  if (rem.length > 0 && !rem.some((a) => a.isPrimary)) {
    setPrimaryTeamOAuthAccount(target.ownerUserId, target.service, rem[0].id);
  }
  return true;
}

export function deleteAllTeamOAuthAccountsForUser(ownerUserId) {
  const uid = String(ownerUserId || '').trim();
  if (!uid) return;
  if (teamDb) {
    teamDb.prepare(`DELETE FROM team_oauth_accounts WHERE owner_user_id = ?`).run(uid);
    return;
  }
  const s = loadTeamJson();
  s.oauthAccounts = (s.oauthAccounts || []).filter((a) => a.ownerUserId !== uid);
  saveTeamJson(s);
}

export function getTeamOAuthCountsByUser() {
  const all = listTeamOAuthAccounts('', { includeTokens: false });
  const map = {};
  for (const a of all) {
    if (!a.ownerUserId) continue;
    if (!map[a.ownerUserId]) {
      map[a.ownerUserId] = {
        gscAccounts: 0,
        gscSites: 0,
        ga4Accounts: 0,
        ga4Properties: 0,
        ytAccounts: 0,
        ytChannels: 0,
        items: [],
      };
    }
    const bucket = map[a.ownerUserId];
    const rLen = Array.isArray(a.resources) ? a.resources.length : 0;
    if (a.service === 'gsc') {
      bucket.gscAccounts++;
      bucket.gscSites += rLen;
    } else if (a.service === 'ga4') {
      bucket.ga4Accounts++;
      bucket.ga4Properties += rLen;
    } else if (a.service === 'yt_analytics') {
      bucket.ytAccounts++;
      bucket.ytChannels += rLen;
    }
    bucket.items.push({
      id: a.id,
      service: a.service,
      email: a.email,
      resourceCount: rLen,
      resourceLabels: (a.resources || []).slice(0, 5).map((r) => r.title || r.displayName || r.siteUrl || r.propertyId || ''),
    });
  }
  return map;
}

export function closeTeamDatabase() {
  if (!teamDb) return;
  try {
    teamDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {}
  try {
    teamDb.close();
    teamDb = null;
  } catch {}
}

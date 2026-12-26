import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { DATA_DIR } from './config.mjs';

const SQLITE_PATH = path.join(DATA_DIR, 'keyword-planner.sqlite');
const JSON_FALLBACK_PATH = path.join(DATA_DIR, 'keyword-planner-store.json');

const METRICS_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days fresh threshold
const METRICS_ARCHIVE_RETENTION_MS = 365 * 24 * 60 * 60 * 1000; // 365 days indexed archive retention in metrics_cache
const SERP_TTL_MS = 7 * 24 * 60 * 60 * 1000;     // 7 days
const ANALYTICS_TTL_MS = 24 * 60 * 60 * 1000;    // 24 hours max retention for GSC/GA4 report cache
const LONG_REPORT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for yt_serp & ads_transparency
const DETAIL_REPORT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days for immutable creative details
const MIN_COMPRESS_BYTES = 180;
const FAST_BROTLI_THRESHOLD_BYTES = 3072;
const BROTLI_OPTS = {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
  },
};
const BROTLI_OPTS_FAST = {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 2,
  },
};

function safeJsonParse(rawStr, fallback = null) {
  if (rawStr === null || rawStr === undefined || rawStr === '') return fallback;
  if (typeof rawStr === 'object') return rawStr;
  try {
    return JSON.parse(String(rawStr));
  } catch {
    return fallback;
  }
}

function packPayloadForSqlite(value) {
  const jsonStr = JSON.stringify(value);
  const rawBuf = Buffer.from(jsonStr, 'utf8');
  if (rawBuf.byteLength >= MIN_COMPRESS_BYTES) {
    const opts = rawBuf.byteLength < FAST_BROTLI_THRESHOLD_BYTES ? BROTLI_OPTS_FAST : BROTLI_OPTS;
    const compressed = zlib.brotliCompressSync(rawBuf, opts);
    if (compressed.byteLength + 16 < rawBuf.byteLength) {
      return { text: '', blob: compressed };
    }
  }
  return { text: jsonStr, blob: null };
}

function unpackPayloadFromSqlite(blobVal, textVal, fallback = null) {
  try {
    if (blobVal && blobVal.byteLength > 0) {
      const decomp = zlib.brotliDecompressSync(blobVal);
      return JSON.parse(Buffer.from(decomp).toString('utf8'));
    }
    if (typeof textVal === 'string' && textVal.length > 0) {
      if (textVal.startsWith('br64:')) {
        const decomp = zlib.brotliDecompressSync(Buffer.from(textVal.slice(5), 'base64'));
        return JSON.parse(decomp.toString('utf8'));
      }
      return JSON.parse(textVal);
    }
  } catch {
    // ignore corrupt entry and return fallback
  }
  return fallback;
}

function packPayloadForJsonStore(value) {
  const rawBuf = Buffer.from(JSON.stringify(value), 'utf8');
  if (rawBuf.byteLength >= MIN_COMPRESS_BYTES) {
    const compressed = zlib.brotliCompressSync(rawBuf, BROTLI_OPTS);
    return 'br64:' + compressed.toString('base64');
  }
  return value;
}

function unpackPayloadFromJsonStore(packedOrRaw, fallback = []) {
  if (typeof packedOrRaw === 'string' && packedOrRaw.startsWith('br64:')) {
    try {
      const decomp = zlib.brotliDecompressSync(Buffer.from(packedOrRaw.slice(5), 'base64'));
      return JSON.parse(decomp.toString('utf8'));
    } catch {
      return fallback;
    }
  }
  return packedOrRaw ?? fallback;
}

let sqliteDb = null;
let storageEngine = 'sqlite';

const SYNC_WAIT_BUF = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSyncMs(ms) {
  const waitMs = Math.max(10, Number(ms) || 50);
  if (SYNC_WAIT_BUF) {
    try {
      Atomics.wait(SYNC_WAIT_BUF, 0, 0, waitMs);
      return;
    } catch {}
  }
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    // fallback short spin only if SharedArrayBuffer is unavailable
  }
}

function isTransientSqliteLockOrHandleError(err) {
  const msg = String(err?.message || err?.errstr || err || '');
  return /locking protocol|SQLITE_PROTOCOL|database is locked|SQLITE_BUSY|SQLITE_LOCKED|disk I\/O error|SQLITE_IOERR/i.test(
    msg
  );
}

/**
 * Cloud-drive safe (Google Drive / OneDrive / Local SSD) resilient SQLite wrapper:
 * 1. Uses single-file `PRAGMA journal_mode = DELETE` + `busy_timeout = 8000` (eliminates `.sqlite-shm` mmap
 *    files that trigger `SQLITE_PROTOCOL: locking protocol` when GoogleDriveFS syncs or refreshes virtual handles).
 * 2. Transparently reopens stale file handles & retries up to 3 times if a background cloud-sync daemon
 *    briefly locks or invalidates the OS file descriptor after idle/sleep.
 */
function createCloudSafeSqliteDb(DatabaseSyncClass, dbFilePath) {
  const openRawHandle = () => {
    const raw = new DatabaseSyncClass(dbFilePath, { timeout: 10000 });
    raw.exec(`
      PRAGMA busy_timeout = 10000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
    `);
    try {
      if (fs.existsSync(`${dbFilePath}-wal`) || fs.existsSync(`${dbFilePath}-shm`)) {
        raw.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      }
    } catch {}
    raw.exec(`
      PRAGMA journal_mode = DELETE;
      PRAGMA synchronous = NORMAL;
    `);
    return raw;
  };

  let rawDb = openRawHandle();
  let inManualTx = false;
  const RETRY_DELAYS_MS = [120, 350, 750, 1400];

  const reopenRawHandle = () => {
    try {
      rawDb?.close();
    } catch {}
    inManualTx = false;
    rawDb = openRawHandle();
  };

  return {
    exec(sql) {
      const trimmed = String(sql || '').trim().toUpperCase();
      const isBegin = /^BEGIN\b/.test(trimmed);
      const isEnd = /^(COMMIT|END|ROLLBACK)\b/.test(trimmed);

      for (let attempt = 0; ; attempt++) {
        try {
          const res = rawDb.exec(sql);
          if (isBegin) inManualTx = true;
          else if (isEnd) inManualTx = false;
          return res;
        } catch (err) {
          if (isEnd) inManualTx = false;
          if (!inManualTx && attempt < RETRY_DELAYS_MS.length && isTransientSqliteLockOrHandleError(err)) {
            sleepSyncMs(RETRY_DELAYS_MS[attempt]);
            reopenRawHandle();
            continue;
          }
          if (!inManualTx && isTransientSqliteLockOrHandleError(err)) {
            try {
              reopenRawHandle();
            } catch {}
          }
          throw err;
        }
      }
    },

    prepare(sql) {
      let cachedStmt = null;
      let boundDb = null;

      const getStmt = () => {
        if (!cachedStmt || boundDb !== rawDb) {
          cachedStmt = rawDb.prepare(sql);
          boundDb = rawDb;
        }
        return cachedStmt;
      };

      const invokeWithHeal = (methodName, args) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return getStmt()[methodName](...args);
          } catch (err) {
            if (!inManualTx && attempt < RETRY_DELAYS_MS.length && isTransientSqliteLockOrHandleError(err)) {
              sleepSyncMs(RETRY_DELAYS_MS[attempt]);
              reopenRawHandle();
              cachedStmt = null;
              continue;
            }
            if (!inManualTx && isTransientSqliteLockOrHandleError(err)) {
              try {
                reopenRawHandle();
              } catch {}
            }
            throw err;
          }
        }
      };

      return {
        get: (...args) => invokeWithHeal('get', args),
        all: (...args) => invokeWithHeal('all', args),
        run: (...args) => invokeWithHeal('run', args),
      };
    },

    runWriteTransaction(workFn) {
      for (let attempt = 0; ; attempt++) {
        try {
          inManualTx = true;
          rawDb.exec('BEGIN IMMEDIATE');
          const out = workFn();
          rawDb.exec('COMMIT');
          inManualTx = false;
          return out;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK');
          } catch {}
          inManualTx = false;
          if (attempt < RETRY_DELAYS_MS.length && isTransientSqliteLockOrHandleError(err)) {
            sleepSyncMs(RETRY_DELAYS_MS[attempt]);
            reopenRawHandle();
            continue;
          }
          if (isTransientSqliteLockOrHandleError(err)) {
            try {
              reopenRawHandle();
            } catch {}
          }
          throw err;
        }
      }
    },

    close() {
      inManualTx = false;
      try {
        rawDb?.close();
      } catch {}
      rawDb = null;
    },
  };
}

try {
  const sqliteMod = await import('node:sqlite');
  if (sqliteMod?.DatabaseSync) {
    sqliteDb = createCloudSafeSqliteDb(sqliteMod.DatabaseSync, SQLITE_PATH);
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        domain TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_keywords (
        project_id TEXT NOT NULL,
        keyword TEXT NOT NULL,
        no_accent_key TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '',
        data_blob BLOB DEFAULT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, keyword)
      );
      CREATE INDEX IF NOT EXISTS idx_pk_project ON project_keywords(project_id);

      CREATE TABLE IF NOT EXISTS metrics_cache (
        cache_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL DEFAULT '',
        payload_blob BLOB DEFAULT NULL,
        cached_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS serp_cache (
        cache_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL DEFAULT '',
        payload_blob BLOB DEFAULT NULL,
        cached_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_history (
        id TEXT PRIMARY KEY,
        query_label TEXT NOT NULL,
        mode TEXT NOT NULL,
        params_json TEXT NOT NULL,
        meta_json TEXT NOT NULL,
        items_json TEXT NOT NULL DEFAULT '',
        items_blob BLOB DEFAULT NULL,
        keyword_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sh_created ON search_history(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sh_mode_created ON search_history(mode, created_at DESC);

      CREATE TABLE IF NOT EXISTS serper_accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        api_key TEXT NOT NULL,
        total_credits INTEGER NOT NULL DEFAULT 2500,
        remaining_credits INTEGER NOT NULL DEFAULT 2500,
        used_credits INTEGER NOT NULL DEFAULT 0,
        balance_source TEXT DEFAULT 'ledger',
        status TEXT DEFAULT 'active',
        is_primary INTEGER DEFAULT 0,
        last_checked_at INTEGER DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS google_oauth_accounts (
        id TEXT PRIMARY KEY,
        service TEXT NOT NULL,
        email TEXT NOT NULL,
        refresh_token TEXT NOT NULL,
        access_token TEXT DEFAULT '',
        expiry_date INTEGER DEFAULT 0,
        resources_json TEXT NOT NULL DEFAULT '',
        resources_blob BLOB DEFAULT NULL,
        is_primary INTEGER DEFAULT 0,
        last_synced_at INTEGER DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_goa_service ON google_oauth_accounts(service);

      CREATE TABLE IF NOT EXISTS analytics_report_cache (
        cache_key TEXT PRIMARY KEY,
        service TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '',
        payload_blob BLOB DEFAULT NULL,
        cached_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ga4_saved_reports (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        property_id TEXT DEFAULT '',
        config_json TEXT NOT NULL DEFAULT '',
        config_blob BLOB DEFAULT NULL,
        is_pinned INTEGER DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ga4sr_updated ON ga4_saved_reports(is_pinned DESC, updated_at DESC);

      CREATE TABLE IF NOT EXISTS analytics_snapshots (
        id TEXT PRIMARY KEY,
        service TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        resource_label TEXT NOT NULL,
        period_label TEXT NOT NULL,
        start_date TEXT NOT NULL DEFAULT '',
        end_date TEXT NOT NULL DEFAULT '',
        meta_json TEXT NOT NULL DEFAULT '{}',
        payload_json TEXT NOT NULL DEFAULT '',
        payload_blob BLOB DEFAULT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ansnap_svc_created ON analytics_snapshots(service, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ansnap_res_created ON analytics_snapshots(resource_label, created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_chat_threads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        messages_json TEXT NOT NULL DEFAULT '',
        messages_blob BLOB DEFAULT NULL,
        message_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_act_updated ON ai_chat_threads(updated_at DESC);

      CREATE TABLE IF NOT EXISTS gemini_accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        api_key TEXT NOT NULL,
        status TEXT DEFAULT 'active',
        is_primary INTEGER DEFAULT 0,
        today_date_pt TEXT DEFAULT '',
        today_calls INTEGER NOT NULL DEFAULT 0,
        total_calls INTEGER NOT NULL DEFAULT 0,
        cooldown_until INTEGER DEFAULT 0,
        available_models_count INTEGER DEFAULT 0,
        active_model TEXT DEFAULT 'gemini-4-hydrogen',
        last_checked_at INTEGER DEFAULT 0,
        last_used_at INTEGER DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS youtube_accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        api_key TEXT NOT NULL,
        daily_limit INTEGER NOT NULL DEFAULT 10000,
        today_date_pt TEXT DEFAULT '',
        today_units INTEGER NOT NULL DEFAULT 0,
        total_units INTEGER NOT NULL DEFAULT 0,
        status TEXT DEFAULT 'active',
        is_primary INTEGER DEFAULT 0,
        last_checked_at INTEGER DEFAULT 0,
        last_used_at INTEGER DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS serpapi_accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        api_key TEXT NOT NULL,
        plan_name TEXT DEFAULT 'Free Plan',
        monthly_limit INTEGER NOT NULL DEFAULT 250,
        this_month_usage INTEGER NOT NULL DEFAULT 0,
        remaining_searches INTEGER NOT NULL DEFAULT 250,
        total_searches INTEGER NOT NULL DEFAULT 0,
        status TEXT DEFAULT 'active',
        is_primary INTEGER DEFAULT 0,
        last_checked_at INTEGER DEFAULT 0,
        last_used_at INTEGER DEFAULT 0,
        last_error TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS youtube_history (
        id TEXT PRIMARY KEY,
        mode TEXT NOT NULL DEFAULT 'expand',
        query_label TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        item_count INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL DEFAULT '',
        payload_blob BLOB DEFAULT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_yth_created ON youtube_history(created_at DESC);

      CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'seo',
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        token_version INTEGER NOT NULL DEFAULT 1,
        permissions_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_login_at INTEGER DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_uname ON app_users(username);
    `);

    // Add binary Brotli BLOB columns to existing SQLite tables if upgrading from older schema
    for (const ddl of [
      `ALTER TABLE search_history ADD COLUMN items_blob BLOB DEFAULT NULL`,
      `ALTER TABLE serp_cache ADD COLUMN payload_blob BLOB DEFAULT NULL`,
      `ALTER TABLE metrics_cache ADD COLUMN payload_blob BLOB DEFAULT NULL`,
      `ALTER TABLE project_keywords ADD COLUMN data_blob BLOB DEFAULT NULL`,
    ]) {
      try {
        sqliteDb.exec(ddl);
      } catch {
        // Column already exists
      }
    }

    optimizeAndMigrateSqliteStorage(sqliteDb);
  } else {
    storageEngine = 'json';
  }
} catch {
  storageEngine = 'json';
}

function maybeVacuumSqlite(force = false) {
  if (!sqliteDb) return;
  try {
    const row = sqliteDb.prepare(`PRAGMA freelist_count`).get();
    const freePages = Number(row?.freelist_count ?? 0);
    if (force || freePages > 200) {
      sqliteDb.exec('VACUUM;');
    }
  } catch {
    // ignore vacuum errors if busy
  }
}

function optimizeAndMigrateSqliteStorage(db) {
  if (!db) return;
  const now = Date.now();
  let migratedCount = 0;
  let purgedCount = 0;

  try {
    // 1. Purge expired cache rows (keep metrics_cache up to 365 days so >30d entries serve as instant O(1) archived Volume)
    const delMetrics = db.prepare(`DELETE FROM metrics_cache WHERE cached_at < ?`).run(now - METRICS_ARCHIVE_RETENTION_MS);
    const delSerp = db.prepare(`DELETE FROM serp_cache WHERE cached_at < ?`).run(now - SERP_TTL_MS);
    let delAnalyticsChanges = 0;
    try {
      const delAn = db
        .prepare(
          `DELETE FROM analytics_report_cache
           WHERE (service = 'ads_transparency_detail' AND cached_at < ?)
              OR (service IN ('yt_serp', 'ads_transparency') AND cached_at < ?)
              OR (service NOT IN ('yt_serp', 'ads_transparency', 'ads_transparency_detail') AND cached_at < ?)`
        )
        .run(now - DETAIL_REPORT_CACHE_TTL_MS, now - LONG_REPORT_CACHE_TTL_MS, now - ANALYTICS_TTL_MS);
      delAnalyticsChanges = Number(delAn?.changes || 0);
    } catch {}
    let delEmptyChatChanges = 0;
    try {
      const delEmptyChats = db.prepare(`DELETE FROM ai_chat_threads WHERE message_count <= 0`).run();
      delEmptyChatChanges = Number(delEmptyChats?.changes || 0);
    } catch {}
    purgedCount += Number(delMetrics?.changes || 0) + Number(delSerp?.changes || 0) + delAnalyticsChanges + delEmptyChatChanges;

    // 2. Migrate any legacy uncompressed JSON payloads to Binary Brotli BLOBs
    db.exec('BEGIN');
    try {
      const legacyHist = db
        .prepare(`SELECT id, items_json FROM search_history WHERE items_blob IS NULL AND length(items_json) >= ?`)
        .all(MIN_COMPRESS_BYTES);
      if (legacyHist.length > 0) {
        const upd = db.prepare(`UPDATE search_history SET items_json = '', items_blob = ? WHERE id = ?`);
        for (const r of legacyHist) {
          const buf = Buffer.from(r.items_json, 'utf8');
          const comp = zlib.brotliCompressSync(buf, BROTLI_OPTS);
          if (comp.byteLength + 16 < buf.byteLength) {
            upd.run(comp, r.id);
            migratedCount++;
          }
        }
      }

      const legacySerp = db
        .prepare(`SELECT cache_key, payload_json FROM serp_cache WHERE payload_blob IS NULL AND length(payload_json) >= ?`)
        .all(MIN_COMPRESS_BYTES);
      if (legacySerp.length > 0) {
        const upd = db.prepare(`UPDATE serp_cache SET payload_json = '', payload_blob = ? WHERE cache_key = ?`);
        for (const r of legacySerp) {
          const buf = Buffer.from(r.payload_json, 'utf8');
          const comp = zlib.brotliCompressSync(buf, BROTLI_OPTS);
          if (comp.byteLength + 16 < buf.byteLength) {
            upd.run(comp, r.cache_key);
            migratedCount++;
          }
        }
      }

      const legacyMetrics = db
        .prepare(`SELECT cache_key, payload_json FROM metrics_cache WHERE payload_blob IS NULL AND length(payload_json) >= ?`)
        .all(MIN_COMPRESS_BYTES);
      if (legacyMetrics.length > 0) {
        const upd = db.prepare(`UPDATE metrics_cache SET payload_json = '', payload_blob = ? WHERE cache_key = ?`);
        for (const r of legacyMetrics) {
          const buf = Buffer.from(r.payload_json, 'utf8');
          const comp = zlib.brotliCompressSync(buf, BROTLI_OPTS);
          if (comp.byteLength + 16 < buf.byteLength) {
            upd.run(comp, r.cache_key);
            migratedCount++;
          }
        }
      }

      const legacyProjKw = db
        .prepare(`SELECT project_id, keyword, data_json FROM project_keywords WHERE data_blob IS NULL AND length(data_json) >= ?`)
        .all(MIN_COMPRESS_BYTES);
      if (legacyProjKw.length > 0) {
        const upd = db.prepare(`UPDATE project_keywords SET data_json = '', data_blob = ? WHERE project_id = ? AND keyword = ?`);
        for (const r of legacyProjKw) {
          const buf = Buffer.from(r.data_json, 'utf8');
          const comp = zlib.brotliCompressSync(buf, BROTLI_OPTS);
          if (comp.byteLength + 16 < buf.byteLength) {
            upd.run(comp, r.project_id, r.keyword);
            migratedCount++;
          }
        }
      }

      const histMissingAiMeta = db
        .prepare(`SELECT id, meta_json, items_json, items_blob FROM search_history WHERE meta_json NOT LIKE '%"aiClusterCount"%'`)
        .all();
      if (histMissingAiMeta.length > 0) {
        const updHistMeta = db.prepare(`UPDATE search_history SET meta_json = ? WHERE id = ?`);
        for (const r of histMissingAiMeta) {
          const unpacked = unpackPayloadFromSqlite(r.items_blob, r.items_json, []);
          const aiSummary = computeHistoryAiSummary(unpacked);
          let metaObj = {};
          try {
            metaObj = JSON.parse(r.meta_json || '{}') || {};
          } catch {
            metaObj = {};
          }
          metaObj.aiAnalyzedCount = aiSummary.aiAnalyzedCount;
          metaObj.aiClusterCount = aiSummary.aiClusterCount;
          updHistMeta.run(JSON.stringify(metaObj), r.id);
        }
      }

      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
    }

    if (migratedCount > 0 || purgedCount > 50) {
      maybeVacuumSqlite(true);
    } else {
      maybeVacuumSqlite(false);
    }
  } catch {
    // non-fatal optimization step
  }
}

// JSON fallback helpers (for older Node 18/20 compatibility when copying across machines)
function loadJsonStore() {
  if (!fs.existsSync(JSON_FALLBACK_PATH)) {
    return {
      projects: {},
      projectKeywords: {},
      metricsCache: {},
      serpCache: {},
      analyticsCache: {},
      searchHistory: [],
      serperAccounts: [],
      geminiAccounts: [],
      youtubeAccounts: [],
      serpapiAccounts: [],
      googleOAuthAccounts: [],
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(JSON_FALLBACK_PATH, 'utf8'));
    if (!Array.isArray(parsed.searchHistory)) parsed.searchHistory = [];
    if (!Array.isArray(parsed.serperAccounts)) parsed.serperAccounts = [];
    if (!Array.isArray(parsed.geminiAccounts)) parsed.geminiAccounts = [];
    if (!Array.isArray(parsed.youtubeAccounts)) parsed.youtubeAccounts = [];
    if (!Array.isArray(parsed.serpapiAccounts)) parsed.serpapiAccounts = [];
    if (!Array.isArray(parsed.googleOAuthAccounts)) parsed.googleOAuthAccounts = [];
    if (!parsed.analyticsCache || typeof parsed.analyticsCache !== 'object') parsed.analyticsCache = {};
    return parsed;
  } catch {
    return {
      projects: {},
      projectKeywords: {},
      metricsCache: {},
      serpCache: {},
      analyticsCache: {},
      searchHistory: [],
      serperAccounts: [],
      geminiAccounts: [],
      youtubeAccounts: [],
      serpapiAccounts: [],
      googleOAuthAccounts: [],
    };
  }
}

function saveJsonStore(store) {
  fs.writeFileSync(JSON_FALLBACK_PATH, JSON.stringify(store, null, 2), 'utf8');
}

export function getStorageInfo() {
  const filePath = storageEngine === 'sqlite' ? SQLITE_PATH : JSON_FALLBACK_PATH;
  let sizeBytes = 0;
  try {
    if (fs.existsSync(filePath)) sizeBytes = fs.statSync(filePath).size;
  } catch {}
  return {
    engine: storageEngine,
    compression: 'brotli-binary',
    maxSearchHistory: MAX_SEARCH_HISTORY,
    sizeBytes,
    path: filePath,
  };
}

export function ensureDefaultProject() {
  const existing = listProjects();
  if (existing.length > 0) return existing[0];
  return createProject({
    name: 'Dự án SEO Sản phẩm Mặc định',
    domain: '',
    notes: 'Không gian phân tích từ khóa & quy hoạch danh mục sản phẩm',
  });
}

export function listProjects() {
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`
        SELECT p.*,
          (SELECT COUNT(*) FROM project_keywords pk WHERE pk.project_id = p.id) AS keyword_count
        FROM projects p
        ORDER BY p.updated_at DESC
      `)
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      domain: r.domain || '',
      notes: r.notes || '',
      keywordCount: Number(r.keyword_count || 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  const store = loadJsonStore();
  return Object.values(store.projects)
    .map((p) => ({
      ...p,
      keywordCount: Object.keys(store.projectKeywords[p.id] || {}).length,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getProject(projectId) {
  const all = listProjects();
  return all.find((p) => p.id === projectId) || null;
}

export function createProject({ name, domain = '', notes = '' }) {
  const now = Date.now();
  const id = 'proj_' + crypto.randomBytes(5).toString('hex');
  const cleanName = String(name || 'Dự án mới').trim();
  const cleanDomain = String(domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');

  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO projects (id, name, domain, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, cleanName, cleanDomain, String(notes || ''), now, now);
  } else {
    const store = loadJsonStore();
    store.projects[id] = { id, name: cleanName, domain: cleanDomain, notes: String(notes || ''), createdAt: now, updatedAt: now };
    store.projectKeywords[id] = {};
    saveJsonStore(store);
  }
  return getProject(id);
}

export function updateProject(projectId, { name, domain, notes }) {
  const current = getProject(projectId);
  if (!current) return null;
  const now = Date.now();
  const nextName = name !== undefined ? String(name).trim() || current.name : current.name;
  const nextDomain =
    domain !== undefined
      ? String(domain).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
      : current.domain;
  const nextNotes = notes !== undefined ? String(notes) : current.notes;

  if (sqliteDb) {
    sqliteDb
      .prepare(`UPDATE projects SET name = ?, domain = ?, notes = ?, updated_at = ? WHERE id = ?`)
      .run(nextName, nextDomain, nextNotes, now, projectId);
  } else {
    const store = loadJsonStore();
    if (store.projects[projectId]) {
      store.projects[projectId] = {
        ...store.projects[projectId],
        name: nextName,
        domain: nextDomain,
        notes: nextNotes,
        updatedAt: now,
      };
      saveJsonStore(store);
    }
  }
  return getProject(projectId);
}

export function deleteProject(projectId) {
  invalidateArchivedMetricsIndex();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM project_keywords WHERE project_id = ?`).run(projectId);
    sqliteDb.prepare(`DELETE FROM projects WHERE id = ?`).run(projectId);
  } else {
    const store = loadJsonStore();
    delete store.projects[projectId];
    delete store.projectKeywords[projectId];
    saveJsonStore(store);
  }
  const remaining = listProjects();
  return remaining[0] || null;
}

export function getProjectKeywords(projectId) {
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT data_json, data_blob FROM project_keywords WHERE project_id = ?`)
      .all(projectId);
    return rows.map((r) => unpackPayloadFromSqlite(r.data_blob, r.data_json, {}));
  }
  const store = loadJsonStore();
  return Object.values(store.projectKeywords[projectId] || {});
}

export function upsertProjectKeywords(projectId, keywordItems) {
  if (!Array.isArray(keywordItems) || keywordItems.length === 0) return 0;
  invalidateArchivedMetricsIndex();
  const now = Date.now();

  if (sqliteDb) {
    const selectStmt = sqliteDb.prepare(
      `SELECT data_json, data_blob FROM project_keywords WHERE project_id = ? AND keyword = ?`
    );
    const upsertStmt = sqliteDb.prepare(`
      INSERT INTO project_keywords (project_id, keyword, no_accent_key, data_json, data_blob, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, keyword) DO UPDATE SET
        no_accent_key = excluded.no_accent_key,
        data_json = excluded.data_json,
        data_blob = excluded.data_blob,
        updated_at = excluded.updated_at
    `);

    sqliteDb.runWriteTransaction(() => {
      for (const item of keywordItems) {
        const kw = String(item.keyword || '').trim().toLowerCase();
        if (!kw) continue;
        const existingRow = selectStmt.get(projectId, kw);
        const existing = existingRow ? unpackPayloadFromSqlite(existingRow.data_blob, existingRow.data_json, {}) : {};
        const merged = mergeKeywordRecord(existing, item, kw, now);
        const packed = packPayloadForSqlite(merged);
        upsertStmt.run(projectId, kw, merged.noAccentKey || kw, packed.text, packed.blob, now);
      }
      sqliteDb.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(now, projectId);
    });
    return keywordItems.length;
  }

  const store = loadJsonStore();
  if (!store.projectKeywords[projectId]) store.projectKeywords[projectId] = {};
  for (const item of keywordItems) {
    const kw = String(item.keyword || '').trim().toLowerCase();
    if (!kw) continue;
    const existing = store.projectKeywords[projectId][kw] || {};
    store.projectKeywords[projectId][kw] = mergeKeywordRecord(existing, item, kw, now);
  }
  if (store.projects[projectId]) store.projects[projectId].updatedAt = now;
  saveJsonStore(store);
  return keywordItems.length;
}

function mergeKeywordRecord(existing, incoming, kw, now) {
  const hasNewVolume = incoming.avgMonthlySearches !== undefined && incoming.avgMonthlySearches !== null;
  const incomingIsArchived = Boolean(incoming.metricsFromArchive);
  const existingHasFreshVolume =
    existing.avgMonthlySearches !== undefined &&
    existing.avgMonthlySearches !== null &&
    !existing.metricsFromArchive;

  let avgMonthlySearches = existing.avgMonthlySearches ?? null;
  let monthly = existing.monthly || [];
  let metricsFromArchive = Boolean(existing.metricsFromArchive);
  let metricsArchivedAt = existing.metricsArchivedAt || null;
  let metricsArchiveSource = existing.metricsArchiveSource || null;
  let metricsMeasuredAt = Number(existing.metricsMeasuredAt || existing.updatedAt || 0);

  if (hasNewVolume) {
    if (!incomingIsArchived) {
      avgMonthlySearches = incoming.avgMonthlySearches;
      monthly = incoming.monthly?.length ? incoming.monthly : monthly;
      metricsFromArchive = false;
      metricsArchivedAt = null;
      metricsArchiveSource = null;
      metricsMeasuredAt = Number(incoming.metricsMeasuredAt || now);
    } else if (!existingHasFreshVolume) {
      avgMonthlySearches = incoming.avgMonthlySearches;
      monthly = incoming.monthly?.length ? incoming.monthly : monthly;
      metricsFromArchive = true;
      metricsArchivedAt = Number(incoming.metricsArchivedAt || 0) || null;
      metricsArchiveSource = incoming.metricsArchiveSource || 'history';
      metricsMeasuredAt = Number(incoming.metricsArchivedAt || metricsMeasuredAt || 0);
    }
  } else if (incoming.monthly?.length && !monthly.length) {
    monthly = incoming.monthly;
  }

  const effectiveAiAnalysis = incoming.aiAnalysis ?? existing.aiAnalysis ?? null;
  const preserveClassifiedFields = Boolean(existing.aiAnalysis && !incoming.aiAnalysis);

  return {
    ...existing,
    ...incoming,
    keyword: kw,
    avgMonthlySearches,
    monthly,
    metricsFromArchive,
    metricsArchivedAt,
    metricsArchiveSource,
    metricsMeasuredAt,
    pageType: preserveClassifiedFields && existing.pageType ? existing.pageType : (incoming.pageType || existing.pageType),
    intent: preserveClassifiedFields && existing.intent ? existing.intent : (incoming.intent || existing.intent),
    clusterName:
      preserveClassifiedFields && existing.clusterName
        ? existing.clusterName
        : (incoming.clusterName || existing.clusterName),
    lowBid: incoming.lowBid ?? existing.lowBid ?? null,
    highBid: incoming.highBid ?? existing.highBid ?? null,
    avgCpc: incoming.avgCpc ?? existing.avgCpc ?? null,
    // Only inherit existing YoY anchor if incoming didn't replace the monthly timeline (prevents cross-month YoY mismatch)
    yoyBaseSearches:
      incoming.yoyBaseSearches !== undefined && incoming.yoyBaseSearches !== null
        ? incoming.yoyBaseSearches
        : incoming.monthly?.length
          ? null
          : (existing.yoyBaseSearches ?? null),
    yoyBaseLabel:
      incoming.yoyBaseLabel
        ? incoming.yoyBaseLabel
        : incoming.monthly?.length
          ? null
          : (existing.yoyBaseLabel || null),
    closeVariants: incoming.closeVariants?.length ? incoming.closeVariants : existing.closeVariants,
    closeVariantOf: incoming.closeVariantOf || existing.closeVariantOf || undefined,
    competition: incoming.competition && incoming.competition !== 'UNSPECIFIED'
      ? incoming.competition
      : (existing.competition || incoming.competition || 'UNSPECIFIED'),
    competitionIndex: incoming.competitionIndex ?? existing.competitionIndex ?? null,
    serpData: incoming.serpData ?? existing.serpData ?? null,
    aiAnalysis: effectiveAiAnalysis,
    workflowStatus: incoming.workflowStatus || existing.workflowStatus || 'new',
    targetUrl: incoming.targetUrl !== undefined ? incoming.targetUrl : (existing.targetUrl || ''),
    isSeed: incoming.isSeed !== undefined ? Boolean(incoming.isSeed) : Boolean(existing.isSeed),
    starred: incoming.starred !== undefined ? Boolean(incoming.starred) : Boolean(existing.starred),
    updatedAt: now,
  };
}

export function clearProjectKeywords(projectId) {
  invalidateArchivedMetricsIndex();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM project_keywords WHERE project_id = ?`).run(projectId);
    return;
  }
  const store = loadJsonStore();
  if (store.projectKeywords[projectId]) {
    store.projectKeywords[projectId] = {};
    saveJsonStore(store);
  }
}

export function deleteProjectKeywords(projectId, keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) return 0;
  invalidateArchivedMetricsIndex();
  if (sqliteDb) {
    sqliteDb.runWriteTransaction(() => {
      const stmt = sqliteDb.prepare(`DELETE FROM project_keywords WHERE project_id = ? AND keyword = ?`);
      for (const raw of keywords) {
        stmt.run(projectId, String(raw).trim().toLowerCase());
      }
    });
    return keywords.length;
  }
  const store = loadJsonStore();
  if (store.projectKeywords[projectId]) {
    for (const raw of keywords) {
      delete store.projectKeywords[projectId][String(raw).trim().toLowerCase()];
    }
    saveJsonStore(store);
  }
  return keywords.length;
}

// Lazy in-memory lookup index across recent search_history & project_keywords + O(1) metrics_cache key Set
let archivedMetricsIndexCache = null;
let metricsKnownKeysCache = null;

function invalidateArchivedMetricsIndex() {
  archivedMetricsIndexCache = null;
}

function getOrBuildMetricsKnownKeysSet() {
  if (metricsKnownKeysCache) return metricsKnownKeysCache;
  if (!sqliteDb) return null;
  const set = new Set();
  try {
    const rows = sqliteDb.prepare(`SELECT cache_key FROM metrics_cache`).all();
    for (const r of rows) {
      if (r?.cache_key) set.add(r.cache_key);
    }
  } catch {
    return null;
  }
  metricsKnownKeysCache = set;
  return set;
}

function getOrBuildArchivedMetricsIndex() {
  if (archivedMetricsIndexCache) return archivedMetricsIndexCache;
  const map = new Map();

  const ingestItem = (it, fallbackTs, archiveSource) => {
    if (!it || it.avgMonthlySearches === null || it.avgMonthlySearches === undefined) return;
    const kw = String(it.keyword || '').trim().toLowerCase();
    if (!kw) return;
    const measuredAt = Number(it.metricsArchivedAt || it.metricsMeasuredAt || fallbackTs || 0);
    const prev = map.get(kw);
    if (!prev || measuredAt >= prev.measuredAt) {
      map.set(kw, {
        keyword: kw,
        avgMonthlySearches: Number(it.avgMonthlySearches),
        monthly: Array.isArray(it.monthly) ? it.monthly : [],
        competition: it.competition || 'UNSPECIFIED',
        competitionIndex: it.competitionIndex ?? null,
        lowBid: it.lowBid ?? null,
        highBid: it.highBid ?? null,
        avgCpc: it.avgCpc ?? null,
        yoyBaseSearches: it.yoyBaseSearches ?? null,
        yoyBaseLabel: it.yoyBaseLabel || null,
        closeVariants: it.closeVariants,
        closeVariantOf: it.closeVariantOf,
        measuredAt,
        archiveSource,
      });
    }
  };

  if (sqliteDb) {
    try {
      // metrics_cache already retains 365 days of all Google Ads lookups, so only project_keywords + latest 35 history entries are needed as fallback (< 15ms cold!)
      const histRows = sqliteDb
        .prepare(
          `SELECT created_at, items_json, items_blob FROM search_history ORDER BY created_at DESC LIMIT ?`
        )
        .all(35);
      for (const r of histRows) {
        const items = unpackPayloadFromSqlite(r.items_blob, r.items_json, []);
        if (Array.isArray(items)) {
          for (const it of items) {
            ingestItem(it, r.created_at, 'history');
          }
        }
      }

      const projRows = sqliteDb
        .prepare(`SELECT updated_at, data_json, data_blob FROM project_keywords`)
        .all();
      for (const r of projRows) {
        const it = unpackPayloadFromSqlite(r.data_blob, r.data_json, null);
        if (it) ingestItem(it, r.updated_at, 'project');
      }
    } catch {
      // ignore archive scan errors
    }
  } else {
    const store = loadJsonStore();
    for (const entry of (store.searchHistory || []).slice(0, 60)) {
      const items = entry.itemsPacked
        ? unpackPayloadFromJsonStore(entry.itemsPacked, [])
        : (entry.items || []);
      if (Array.isArray(items)) {
        for (const it of items) ingestItem(it, entry.createdAt, 'history');
      }
    }
    for (const kwMap of Object.values(store.projectKeywords || {})) {
      for (const it of Object.values(kwMap || {})) {
        ingestItem(it, it?.updatedAt, 'project');
      }
    }
  }

  archivedMetricsIndexCache = map;
  return map;
}

export function getFreshOrArchivedMetricsBatch(
  keywords,
  locationId = '2704',
  languageId = '1040',
  historyMonths = 12
) {
  const targetMonths = Number(historyMonths) || 12;
  const now = Date.now();
  const hits = new Map();
  let archivedCount = 0;

  const cleanList = [];
  const seen = new Set();
  for (const rawKw of keywords || []) {
    const kw = String(rawKw || '').trim().toLowerCase();
    if (kw && !seen.has(kw)) {
      seen.add(kw);
      cleanList.push(kw);
    }
  }
  if (cleanList.length === 0) {
    return { hits, misses: [], freshCount: 0, archivedCount: 0 };
  }

  // O(1) RAM Key-Set Pre-filter + Single-Pass SQLite Fetch (< 3ms for 2,500+ keywords instead of 48 queries / 1,087ms!)
  if (sqliteDb) {
    const knownSet = getOrBuildMetricsKnownKeysSet();
    const allBuckets = [targetMonths, ...[12, 24, 36, 48].filter((m) => m !== targetMonths)];
    const candidateKeys = [];
    const keyMetaMap = new Map(); // cache_key -> { kw, mBucket }

    for (const kw of cleanList) {
      for (const mBucket of allBuckets) {
        const ck = makeCacheKey(kw, locationId, languageId, mBucket);
        if (!knownSet || knownSet.has(ck)) {
          candidateKeys.push(ck);
          keyMetaMap.set(ck, { kw, mBucket });
        }
      }
    }

    if (candidateKeys.length > 0) {
      const rowsByKw = new Map();
      const CHUNK = 450;
      for (let i = 0; i < candidateKeys.length; i += CHUNK) {
        const sub = candidateKeys.slice(i, i + CHUNK);
        const placeholders = sub.map(() => '?').join(',');
        const rows = sqliteDb
          .prepare(`SELECT cache_key, payload_json, payload_blob, cached_at FROM metrics_cache WHERE cache_key IN (${placeholders})`)
          .all(...sub);
        for (const row of rows) {
          const meta = keyMetaMap.get(row.cache_key);
          if (!meta) continue;
          if (!rowsByKw.has(meta.kw)) rowsByKw.set(meta.kw, []);
          rowsByKw.get(meta.kw).push({ row, mBucket: meta.mBucket });
        }
      }

      for (const [kw, entries] of rowsByKw.entries()) {
        // Priority: 1) Fresh exact targetMonths, 2) Fresh mBucket >= targetMonths, 3) Newest archived row
        let chosen = null;
        let isFreshChosen = false;

        for (const e of entries) {
          const isFresh = now - Number(e.row.cached_at || 0) < METRICS_TTL_MS;
          if (isFresh && e.mBucket === targetMonths) {
            chosen = e;
            isFreshChosen = true;
            break;
          }
        }
        if (!chosen) {
          for (const e of entries) {
            const isFresh = now - Number(e.row.cached_at || 0) < METRICS_TTL_MS;
            if (isFresh && e.mBucket >= targetMonths) {
              chosen = e;
              isFreshChosen = true;
              break;
            }
          }
        }
        if (!chosen) {
          // Pick freshest cached_at across remaining entries (either fresh < targetMonths without monthly array, or 31d–365d archive)
          const sorted = entries.slice().sort((a, b) => Number(b.row.cached_at || 0) - Number(a.row.cached_at || 0));
          chosen = sorted[0];
          const isFresh = now - Number(chosen.row.cached_at || 0) < METRICS_TTL_MS;
          isFreshChosen = isFresh && chosen.mBucket >= targetMonths;
        }

        const parsed = chosen ? unpackPayloadFromSqlite(chosen.row.payload_blob, chosen.row.payload_json, null) : null;
        if (parsed && parsed.avgMonthlySearches != null) {
          const fullMonthly = Array.isArray(parsed.monthly) ? parsed.monthly : [];
          let derivedYoyBase = parsed.yoyBaseSearches ?? null;
          let derivedYoyLabel = parsed.yoyBaseLabel || null;
          if (derivedYoyBase == null && fullMonthly.length > targetMonths) {
            const anchorIdx = fullMonthly.length - 1 - 12;
            if (anchorIdx >= 0 && fullMonthly[anchorIdx]) {
              derivedYoyBase = Number(fullMonthly[anchorIdx].searches || 0);
              derivedYoyLabel = fullMonthly[anchorIdx].label || null;
            }
          }
          const slicedMonthly = fullMonthly.slice(-targetMonths);
          if (isFreshChosen) {
            hits.set(kw, {
              ...parsed,
              keyword: kw,
              yoyBaseSearches: derivedYoyBase,
              yoyBaseLabel: derivedYoyLabel,
              monthly: slicedMonthly,
              metricsFromArchive: false,
              metricsArchivedAt: null,
              metricsArchiveSource: null,
            });
          } else {
            archivedCount++;
            hits.set(kw, {
              ...parsed,
              keyword: kw,
              yoyBaseSearches: derivedYoyBase,
              yoyBaseLabel: derivedYoyLabel,
              monthly: slicedMonthly,
              metricsFromArchive: true,
              metricsArchivedAt: Number(chosen.row.cached_at || 0) || null,
              metricsArchiveSource: 'history',
            });
          }
        }
      }
    }

    const remainingMisses = cleanList.filter((kw) => !hits.has(kw));
    const finalMisses = [];
    if (remainingMisses.length > 0) {
      const archiveIdx = getOrBuildArchivedMetricsIndex();
      for (const kw of remainingMisses) {
        const arch = archiveIdx.get(kw);
        if (arch) {
          archivedCount++;
          hits.set(kw, {
            keyword: kw,
            source: 'archive_fallback',
            avgMonthlySearches: arch.avgMonthlySearches,
            monthly: Array.isArray(arch.monthly) ? arch.monthly.slice(-targetMonths) : [],
            competition: arch.competition || 'UNSPECIFIED',
            competitionIndex: arch.competitionIndex ?? null,
            lowBid: arch.lowBid ?? null,
            highBid: arch.highBid ?? null,
            avgCpc: arch.avgCpc ?? null,
            yoyBaseSearches: arch.yoyBaseSearches ?? null,
            yoyBaseLabel: arch.yoyBaseLabel || null,
            closeVariants: arch.closeVariants,
            closeVariantOf: arch.closeVariantOf,
            metricsFromArchive: true,
            metricsArchivedAt: arch.measuredAt || null,
            metricsArchiveSource: arch.archiveSource || 'history',
          });
        } else {
          finalMisses.push(kw);
        }
      }
    }

    return {
      hits,
      misses: finalMisses,
      freshCount: hits.size - archivedCount,
      archivedCount,
    };
  }

  // Non-SQLite JSON fallback
  const { hits: freshHits, misses: initialMisses } = getCachedMetricsBatch(
    cleanList,
    locationId,
    languageId,
    targetMonths
  );
  for (const [k, v] of freshHits.entries()) {
    hits.set(k, {
      ...v,
      metricsFromArchive: false,
      metricsArchivedAt: null,
      metricsArchiveSource: null,
    });
  }
  const finalMisses = [];
  if (initialMisses.length > 0) {
    const archiveIdx = getOrBuildArchivedMetricsIndex();
    for (const kw of initialMisses) {
      const arch = archiveIdx.get(kw);
      if (arch) {
        archivedCount++;
        hits.set(kw, {
          keyword: kw,
          source: 'archive_fallback',
          avgMonthlySearches: arch.avgMonthlySearches,
          monthly: Array.isArray(arch.monthly) ? arch.monthly.slice(-targetMonths) : [],
          competition: arch.competition || 'UNSPECIFIED',
          competitionIndex: arch.competitionIndex ?? null,
          lowBid: arch.lowBid ?? null,
          highBid: arch.highBid ?? null,
          metricsFromArchive: true,
          metricsArchivedAt: arch.measuredAt || null,
          metricsArchiveSource: arch.archiveSource || 'history',
        });
      } else {
        finalMisses.push(kw);
      }
    }
  }

  return {
    hits,
    misses: finalMisses,
    freshCount: hits.size - archivedCount,
    archivedCount,
  };
}

// Caching layer for Metrics & SERP
export function makeCacheKey(keyword, locationId = '2704', languageId = '1040', historyMonths = 12) {
  const mTag = Number(historyMonths) > 12 ? `|m${Number(historyMonths)}` : '';
  return `${String(keyword).trim().toLowerCase()}|${locationId}|${languageId}${mTag}`;
}

export function getCachedMetricsBatch(keywords, locationId = '2704', languageId = '1040', historyMonths = 12) {
  const now = Date.now();
  const hits = new Map();
  const misses = [];

  const cleanList = [];
  const seen = new Set();
  for (const rawKw of keywords || []) {
    const kw = String(rawKw || '').trim().toLowerCase();
    if (kw && !seen.has(kw)) {
      seen.add(kw);
      cleanList.push(kw);
    }
  }
  if (cleanList.length === 0) return { hits, misses };

  if (sqliteDb) {
    const knownSet = getOrBuildMetricsKnownKeysSet();
    const CHUNK = 450;
    const foundFreshMap = new Map();
    const candidateKeys = [];
    const keyToKw = new Map();
    for (const kw of cleanList) {
      const ck = makeCacheKey(kw, locationId, languageId, historyMonths);
      if (!knownSet || knownSet.has(ck)) {
        candidateKeys.push(ck);
        keyToKw.set(ck, kw);
      }
    }
    for (let i = 0; i < candidateKeys.length; i += CHUNK) {
      const subKeys = candidateKeys.slice(i, i + CHUNK);
      const placeholders = subKeys.map(() => '?').join(',');
      const rows = sqliteDb
        .prepare(`SELECT cache_key, payload_json, payload_blob, cached_at FROM metrics_cache WHERE cache_key IN (${placeholders})`)
        .all(...subKeys);
      for (const row of rows) {
        if (now - row.cached_at < METRICS_TTL_MS) {
          const kw = keyToKw.get(row.cache_key);
          const parsed = kw ? unpackPayloadFromSqlite(row.payload_blob, row.payload_json, null) : null;
          // Auto-upgrade legacy pre-YoY 12-month cache rows once on active lookups so month-13 YoY & avgCpc populate seamlessly
          const hasYoySchema =
            Number(historyMonths) > 12 ||
            (parsed &&
              (parsed.yoyBaseSearches !== undefined ||
                (Array.isArray(parsed.monthly) && parsed.monthly.length >= 13)));
          if (parsed && hasYoySchema) foundFreshMap.set(kw, parsed);
        }
      }
    }
    for (const kw of cleanList) {
      const hit = foundFreshMap.get(kw);
      if (hit) hits.set(kw, hit);
      else misses.push(kw);
    }
    return { hits, misses };
  }

  const store = loadJsonStore();
  for (const kw of cleanList) {
    const entry = store.metricsCache[makeCacheKey(kw, locationId, languageId, historyMonths)];
    if (entry && now - entry.cachedAt < METRICS_TTL_MS) {
      hits.set(kw, entry.payload);
    } else {
      misses.push(kw);
    }
  }
  return { hits, misses };
}

export function setCachedMetricsBatch(items, locationId = '2704', languageId = '1040', historyMonths = 12) {
  if (!Array.isArray(items) || items.length === 0) return;
  const now = Date.now();
  if (sqliteDb) {
    sqliteDb.runWriteTransaction(() => {
      const stmt = sqliteDb.prepare(`
        INSERT INTO metrics_cache (cache_key, payload_json, payload_blob, cached_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          payload_json = excluded.payload_json,
          payload_blob = excluded.payload_blob,
          cached_at = excluded.cached_at
      `);
      for (const item of items) {
        if (!item?.keyword) continue;
        const packed = packPayloadForSqlite(item);
        const ck = makeCacheKey(item.keyword, locationId, languageId, historyMonths);
        stmt.run(ck, packed.text, packed.blob, now);
        if (metricsKnownKeysCache) metricsKnownKeysCache.add(ck);
      }
    });
    return;
  }
  const store = loadJsonStore();
  for (const item of items) {
    if (!item?.keyword) continue;
    store.metricsCache[makeCacheKey(item.keyword, locationId, languageId, historyMonths)] = {
      payload: item,
      cachedAt: now,
    };
  }
  saveJsonStore(store);
}

export function getCachedSerp(keyword, locationId = '2704', languageId = '1040') {
  const now = Date.now();
  const key = makeCacheKey(keyword, locationId, languageId);
  if (sqliteDb) {
    const row = sqliteDb.prepare(`SELECT payload_json, payload_blob, cached_at FROM serp_cache WHERE cache_key = ?`).get(key);
    if (row && now - row.cached_at < SERP_TTL_MS) {
      return unpackPayloadFromSqlite(row.payload_blob, row.payload_json, null);
    }
    return null;
  }
  const store = loadJsonStore();
  const entry = store.serpCache[key];
  return entry && now - entry.cachedAt < SERP_TTL_MS ? unpackPayloadFromJsonStore(entry.payload, null) : null;
}

export function setCachedSerp(keyword, payload, locationId = '2704', languageId = '1040') {
  const now = Date.now();
  const key = makeCacheKey(keyword, locationId, languageId);
  if (sqliteDb) {
    const packed = packPayloadForSqlite(payload);
    sqliteDb
      .prepare(`
        INSERT INTO serp_cache (cache_key, payload_json, payload_blob, cached_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          payload_json = excluded.payload_json,
          payload_blob = excluded.payload_blob,
          cached_at = excluded.cached_at
      `)
      .run(key, packed.text, packed.blob, now);
    return;
  }
  const store = loadJsonStore();
  store.serpCache[key] = { payload: packPayloadForJsonStore(payload), cachedAt: now };
  saveJsonStore(store);
}

// Recent Search History — 4 Independent Retention Pools (5,000 Keyword Analysis + 5,000 Suggest Expansion + 5,000 Bulk List + 2,000 SERP Check Rank)
export const MAX_SEARCH_HISTORY = 5000;
export const MAX_KEYWORD_ANALYSIS_HISTORY = 5000;
export const MAX_SUGGEST_EXPANSION_HISTORY = 5000;
export const MAX_BULK_LIST_HISTORY = 5000;
export const MAX_SERP_LIST_HISTORY = 2000;

export function resolveHistoryBucket(mode = 'ads_ideas') {
  if (mode === 'suggest_combo') return 'suggest_combo';
  if (mode === 'bulk_metrics') return 'bulk_metrics';
  if (mode === 'serp_list') return 'serp_list';
  return 'keywords';
}

function buildCompactSummaryParams(rawParams = {}) {
  const p = rawParams && typeof rawParams === 'object' ? rawParams : {};
  const kws = Array.isArray(p.keywords) ? p.keywords : [];
  return {
    ...p,
    keywords: kws.slice(0, 6),
    totalInputKeywords: p.totalInputKeywords || kws.length || 0,
  };
}

const HISTORY_MONTH_NAMES = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
];

function computeHistoryHasYoy(items = [], mode = '') {
  if (mode === 'serp_list') return true;
  if (!Array.isArray(items) || items.length === 0) return false;
  let hasMonthlyAny = false;
  for (const it of items) {
    if (!it) continue;
    if (it.yoyBaseSearches !== null && it.yoyBaseSearches !== undefined) return true;
    if (Array.isArray(it.monthly) && it.monthly.length > 0) {
      hasMonthlyAny = true;
      if (it.monthly.length >= 13) return true;
    }
  }
  return !hasMonthlyAny;
}

function inferHistoryMetaHasYoy(mode = '', params = {}, meta = {}, keywordCount = 0) {
  if (mode === 'serp_list') return true;
  if (Number(keywordCount || 0) <= 0) return true;
  if (typeof meta?.hasYoyData === 'boolean') return meta.hasYoyData;
  if (Number(meta?.returnedMonths || params?.historyMonths || 12) >= 13) return true;
  const ar = meta?.appliedRange;
  if (ar?.start?.year && ar?.end?.year) {
    const sIdx = HISTORY_MONTH_NAMES.indexOf(String(ar.start.month || '').toUpperCase());
    const eIdx = HISTORY_MONTH_NAMES.indexOf(String(ar.end.month || '').toUpperCase());
    if (sIdx >= 0 && eIdx >= 0) {
      const span =
        Number(ar.end.year) * 12 + eIdx - (Number(ar.start.year) * 12 + sIdx) + 1;
      if (span >= 13) return true;
    }
  }
  return false;
}

let lastGoodSearchHistoryCache = null;
let searchHistoryCacheDirty = true;

function markSearchHistoryCacheDirty() {
  searchHistoryCacheDirty = true;
}

export function listSearchHistory() {
  if (!searchHistoryCacheDirty && Array.isArray(lastGoodSearchHistoryCache)) {
    return lastGoodSearchHistoryCache;
  }
  const maxTotalFetch =
    MAX_KEYWORD_ANALYSIS_HISTORY +
    MAX_SUGGEST_EXPANSION_HISTORY +
    MAX_BULK_LIST_HISTORY +
    MAX_SERP_LIST_HISTORY;
  if (sqliteDb) {
    try {
      const rows = sqliteDb
        .prepare(
          `SELECT id, query_label, mode, params_json, meta_json, keyword_count, created_at
           FROM search_history
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(maxTotalFetch);
      const mapped = rows.map((r) => {
        let parsedParams = {};
        let parsedMeta = {};
        try {
          parsedParams = JSON.parse(r.params_json || '{}');
        } catch {}
        try {
          parsedMeta = JSON.parse(r.meta_json || '{}');
        } catch {}
        const kwCnt = Number(r.keyword_count || 0);
        const hasYoyData = inferHistoryMetaHasYoy(r.mode, parsedParams, parsedMeta, kwCnt);
        return {
          id: r.id,
          queryLabel: r.query_label,
          mode: r.mode,
          bucket: resolveHistoryBucket(r.mode),
          params: buildCompactSummaryParams(parsedParams),
          meta: { ...parsedMeta, hasYoyData },
          keywordCount: kwCnt,
          createdAt: r.created_at,
        };
      });
      lastGoodSearchHistoryCache = mapped;
      searchHistoryCacheDirty = false;
      return mapped;
    } catch (err) {
      if (Array.isArray(lastGoodSearchHistoryCache)) {
        return lastGoodSearchHistoryCache;
      }
      throw err;
    }
  }
  const store = loadJsonStore();
  const mappedJson = (store.searchHistory || [])
    .slice(0, maxTotalFetch)
    .map(({ items, itemsPacked, ...summary }) => {
      const kwCnt = Number(summary.keywordCount || 0);
      const hasYoyData = inferHistoryMetaHasYoy(
        summary.mode,
        summary.params || {},
        summary.meta || {},
        kwCnt
      );
      return {
        ...summary,
        bucket: resolveHistoryBucket(summary.mode),
        params: buildCompactSummaryParams(summary.params || {}),
        meta: { ...(summary.meta || {}), hasYoyData },
      };
    });
  lastGoodSearchHistoryCache = mappedJson;
  searchHistoryCacheDirty = false;
  return mappedJson;
}

export function getSearchHistoryEntry(historyId) {
  if (sqliteDb) {
    const r = sqliteDb
      .prepare(`SELECT * FROM search_history WHERE id = ?`)
      .get(historyId);
    if (!r) return null;
    return {
      id: r.id,
      queryLabel: r.query_label,
      mode: r.mode,
      params: JSON.parse(r.params_json || '{}'),
      meta: JSON.parse(r.meta_json || '{}'),
      items: unpackPayloadFromSqlite(r.items_blob, r.items_json, []),
      keywordCount: Number(r.keyword_count || 0),
      createdAt: r.created_at,
    };
  }
  const store = loadJsonStore();
  const found = (store.searchHistory || []).find((h) => h.id === historyId);
  if (!found) return null;
  const { itemsPacked, ...rest } = found;
  return {
    ...rest,
    items: itemsPacked ? unpackPayloadFromJsonStore(itemsPacked, []) : (found.items || []),
  };
}

export function findMatchingSearchHistoryEntry({
  mode = 'ads_ideas',
  keywords = [],
  pageUrl = '',
  pageSize = 350,
  depth = 'standard',
  historyMonths = 12,
  maxAgeMs = 30 * 86_400_000,
} = {}) {
  const normSeeds = (Array.isArray(keywords) ? keywords : [keywords])
    .map((k) => String(k || '').trim().toLowerCase())
    .filter(Boolean)
    .join('|');
  const normUrl = String(pageUrl || '').trim().toLowerCase();
  const targetMonths = Number(historyMonths || 12);
  const targetPageSize = Number(pageSize || 350);
  const targetDepth = String(depth || 'standard');

  const matchesParams = (p = {}) => {
    const pSeeds = (Array.isArray(p.keywords) ? p.keywords : [])
      .map((k) => String(k || '').trim().toLowerCase())
      .filter(Boolean)
      .join('|');
    const pUrl = String(p.pageUrl || '').trim().toLowerCase();
    const pMonths = Number(p.historyMonths || 12);
    if (pSeeds !== normSeeds || pUrl !== normUrl || pMonths !== targetMonths) return false;
    if (mode === 'ads_ideas' && Number(p.pageSize || 350) !== targetPageSize) return false;
    if (mode === 'suggest_combo' && String(p.depth || 'standard') !== targetDepth) return false;
    return true;
  };

  let matchedId = null;
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT id, params_json, created_at FROM search_history WHERE mode = ? ORDER BY created_at DESC`)
      .all(mode);
    for (const r of rows) {
      try {
        const p = JSON.parse(r.params_json || '{}');
        if (matchesParams(p)) {
          matchedId = r.id;
          break;
        }
      } catch {
        // ignore malformed row
      }
    }
  } else {
    const store = loadJsonStore();
    const hit = (store.searchHistory || []).find((h) => h.mode === mode && matchesParams(h.params || {}));
    if (hit) matchedId = hit.id;
  }

  if (!matchedId) return null;
  const entry = getSearchHistoryEntry(matchedId);
  if (!entry) return null;
  const ageMs = Math.max(0, Date.now() - Number(entry.createdAt || 0));
  return {
    entry,
    ageMs,
    isFresh30d: ageMs <= maxAgeMs,
  };
}

function computeHistoryAiSummary(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return { aiAnalyzedCount: 0, aiClusterCount: 0 };
  }
  let aiAnalyzedCount = 0;
  const clusterSet = new Set();
  for (const it of items) {
    if (it?.aiAnalysis?.clusterName || it?.aiAnalysis?.pageType) {
      aiAnalyzedCount++;
      const cName = String(it.aiAnalysis.clusterName || it.clusterName || '').trim().toLowerCase();
      const pType = String(it.aiAnalysis.pageType || it.pageType || '').trim();
      if (cName || pType) {
        clusterSet.add(`${cName}||${pType}`);
      }
    }
  }
  return {
    aiAnalyzedCount,
    aiClusterCount: clusterSet.size,
  };
}

export function saveSearchHistoryEntry({ queryLabel, mode, params = {}, meta = {}, items = [] }) {
  invalidateArchivedMetricsIndex();
  markSearchHistoryCacheDirty();
  const now = Date.now();
  const cleanLabel = String(queryLabel || 'Tra cứu từ khóa').trim();
  const histMonths = Number(params.historyMonths || meta.historyMonths || 12);

  const mergePreservedEnrichments = (prevItems = [], nextItems = []) => {
    if (!Array.isArray(prevItems) || prevItems.length === 0) return nextItems;
    const prevMap = new Map();
    for (const oldIt of prevItems) {
      const k = String(oldIt?.keyword || '').trim().toLowerCase();
      if (k && (oldIt.aiAnalysis || oldIt.serpData)) {
        prevMap.set(k, oldIt);
      }
    }
    if (prevMap.size === 0) return nextItems;
    return nextItems.map((it) => {
      const k = String(it?.keyword || '').trim().toLowerCase();
      const old = prevMap.get(k);
      if (!old) return it;
      return {
        ...it,
        ...(old.aiAnalysis && !it.aiAnalysis ? { aiAnalysis: old.aiAnalysis } : {}),
        ...(old.serpData && !it.serpData ? { serpData: old.serpData } : {}),
      };
    });
  };

  if (sqliteDb) {
    // Deduplicate identical mode + queryLabel + historyMonths (+ suggest depth) so history stays tidy without overwriting distinct depths
    const targetDepth = String(params.depth || 'standard');
    const existing = sqliteDb
      .prepare(`SELECT id, params_json, created_at FROM search_history WHERE mode = ? AND lower(query_label) = lower(?)`)
      .all(mode, cleanLabel)
      .find((row) => {
        try {
          const p = JSON.parse(row.params_json || '{}');
          if (Number(p.historyMonths || 12) !== histMonths) return false;
          if (mode === 'suggest_combo' && String(p.depth || 'standard') !== targetDepth) return false;
          return true;
        } catch {
          return false;
        }
      });

    let mergedItems = items;
    if (existing?.id) {
      const oldFull = getSearchHistoryEntry(existing.id);
      if (oldFull?.items?.length) {
        mergedItems = mergePreservedEnrichments(oldFull.items, items);
      }
    }

    const id = existing?.id || 'hist_' + crypto.randomBytes(5).toString('hex');
    const aiSummary = computeHistoryAiSummary(mergedItems);
    const hasYoyData = computeHistoryHasYoy(mergedItems, mode);
    const finalMeta = {
      ...meta,
      hasYoyData,
      aiAnalyzedCount: aiSummary.aiAnalyzedCount,
      aiClusterCount: aiSummary.aiClusterCount,
    };
    const packedItems = packPayloadForSqlite(mergedItems);
    sqliteDb
      .prepare(`
        INSERT INTO search_history (id, query_label, mode, params_json, meta_json, items_json, items_blob, keyword_count, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          query_label = excluded.query_label,
          params_json = excluded.params_json,
          meta_json = excluded.meta_json,
          items_json = excluded.items_json,
          items_blob = excluded.items_blob,
          keyword_count = excluded.keyword_count,
          created_at = excluded.created_at
      `)
      .run(
        id,
        cleanLabel,
        mode,
        JSON.stringify(params),
        JSON.stringify(finalMeta),
        packedItems.text,
        packedItems.blob,
        mergedItems.length,
        now
      );

    // Prune older entries ONLY within this mode's independent retention pool (protecting AI-clustered sessions first!)
    const bucket = resolveHistoryBucket(mode);
    let delOld = null;
    if (bucket === 'suggest_combo') {
      delOld = sqliteDb
        .prepare(`
          DELETE FROM search_history
          WHERE mode = 'suggest_combo'
            AND id NOT IN (
              SELECT id FROM search_history
              WHERE mode = 'suggest_combo'
              ORDER BY (CASE WHEN meta_json LIKE '%"aiClusterCount"%' AND meta_json NOT LIKE '%"aiClusterCount":0%' THEN 1 ELSE 0 END) DESC,
                       created_at DESC
              LIMIT ?
            )
        `)
        .run(MAX_SUGGEST_EXPANSION_HISTORY);
    } else if (bucket === 'bulk_metrics') {
      delOld = sqliteDb
        .prepare(`
          DELETE FROM search_history
          WHERE mode = 'bulk_metrics'
            AND id NOT IN (
              SELECT id FROM search_history
              WHERE mode = 'bulk_metrics'
              ORDER BY (CASE WHEN meta_json LIKE '%"aiClusterCount"%' AND meta_json NOT LIKE '%"aiClusterCount":0%' THEN 1 ELSE 0 END) DESC,
                       created_at DESC
              LIMIT ?
            )
        `)
        .run(MAX_BULK_LIST_HISTORY);
    } else if (bucket === 'serp_list') {
      delOld = sqliteDb
        .prepare(`
          DELETE FROM search_history
          WHERE mode = 'serp_list'
            AND id NOT IN (
              SELECT id FROM search_history
              WHERE mode = 'serp_list'
              ORDER BY created_at DESC
              LIMIT ?
            )
        `)
        .run(MAX_SERP_LIST_HISTORY);
    } else {
      delOld = sqliteDb
        .prepare(`
          DELETE FROM search_history
          WHERE mode NOT IN ('suggest_combo', 'bulk_metrics', 'serp_list')
            AND id NOT IN (
              SELECT id FROM search_history
              WHERE mode NOT IN ('suggest_combo', 'bulk_metrics', 'serp_list')
              ORDER BY (CASE WHEN meta_json LIKE '%"aiClusterCount"%' AND meta_json NOT LIKE '%"aiClusterCount":0%' THEN 1 ELSE 0 END) DESC,
                       created_at DESC
              LIMIT ?
            )
        `)
        .run(MAX_KEYWORD_ANALYSIS_HISTORY);
    }
    if (Number(delOld?.changes || 0) > 0) {
      maybeVacuumSqlite(false);
    }

    return {
      id,
      queryLabel: cleanLabel,
      mode,
      params,
      meta: finalMeta,
      keywordCount: mergedItems.length,
      createdAt: now,
      wasExistingInHistory: Boolean(existing?.id),
      previousCreatedAt: Number(existing?.created_at || 0),
      mergedItems,
    };
  }

  const store = loadJsonStore();
  const list = store.searchHistory || [];
  const targetDepthJson = String(params.depth || 'standard');
  const existIdx = list.findIndex(
    (h) =>
      h.mode === mode &&
      String(h.queryLabel).toLowerCase() === cleanLabel.toLowerCase() &&
      Number(h.params?.historyMonths || 12) === histMonths &&
      (mode !== 'suggest_combo' || String(h.params?.depth || 'standard') === targetDepthJson)
  );
  let mergedItems = items;
  let previousCreatedAt = 0;
  if (existIdx >= 0) {
    previousCreatedAt = Number(list[existIdx].createdAt || 0);
    const oldItems = list[existIdx].itemsPacked
      ? unpackPayloadFromJsonStore(list[existIdx].itemsPacked, [])
      : (list[existIdx].items || []);
    mergedItems = mergePreservedEnrichments(oldItems, items);
  }
  const id = existIdx >= 0 ? list[existIdx].id : 'hist_' + crypto.randomBytes(5).toString('hex');
  if (existIdx >= 0) list.splice(existIdx, 1);

  const aiSummaryJson = computeHistoryAiSummary(mergedItems);
  const hasYoyDataJson = computeHistoryHasYoy(mergedItems, mode);
  const finalMetaJson = {
    ...meta,
    hasYoyData: hasYoyDataJson,
    aiAnalyzedCount: aiSummaryJson.aiAnalyzedCount,
    aiClusterCount: aiSummaryJson.aiClusterCount,
  };

  const entry = {
    id,
    queryLabel: cleanLabel,
    mode,
    params,
    meta: finalMetaJson,
    itemsPacked: packPayloadForJsonStore(mergedItems),
    keywordCount: mergedItems.length,
    createdAt: now,
  };
  list.unshift(entry);
  const byBucketCounts = { keywords: 0, suggest_combo: 0, bulk_metrics: 0, serp_list: 0 };
  const limits = {
    keywords: MAX_KEYWORD_ANALYSIS_HISTORY,
    suggest_combo: MAX_SUGGEST_EXPANSION_HISTORY,
    bulk_metrics: MAX_BULK_LIST_HISTORY,
    serp_list: MAX_SERP_LIST_HISTORY,
  };
  store.searchHistory = list.filter((item) => {
    const b = resolveHistoryBucket(item.mode);
    if (byBucketCounts[b] < limits[b]) {
      byBucketCounts[b]++;
      return true;
    }
    return false;
  });
  saveJsonStore(store);
  const { itemsPacked: _omit, ...summary } = entry;
  return {
    ...summary,
    wasExistingInHistory: existIdx >= 0,
    previousCreatedAt,
    mergedItems,
  };
}

export function updateSearchHistoryItems(historyId, nextItems = []) {
  if (!historyId) return null;
  invalidateArchivedMetricsIndex();
  markSearchHistoryCacheDirty();
  const aiSummary = computeHistoryAiSummary(nextItems);
  if (sqliteDb) {
    const curRow = sqliteDb.prepare(`SELECT mode, meta_json FROM search_history WHERE id = ?`).get(historyId);
    let nextMeta = {};
    try {
      nextMeta = JSON.parse(curRow?.meta_json || '{}') || {};
    } catch {
      nextMeta = {};
    }
    nextMeta.hasYoyData = computeHistoryHasYoy(nextItems, curRow?.mode || '');
    nextMeta.aiAnalyzedCount = aiSummary.aiAnalyzedCount;
    nextMeta.aiClusterCount = aiSummary.aiClusterCount;
    if (aiSummary.aiAnalyzedCount > 0) {
      nextMeta.aiUpdatedAt = Date.now();
    }

    const packed = packPayloadForSqlite(nextItems);
    sqliteDb
      .prepare(`UPDATE search_history SET meta_json = ?, items_json = ?, items_blob = ?, keyword_count = ? WHERE id = ?`)
      .run(JSON.stringify(nextMeta), packed.text, packed.blob, nextItems.length, historyId);
    return getSearchHistoryEntry(historyId);
  }
  const store = loadJsonStore();
  const found = (store.searchHistory || []).find((h) => h.id === historyId);
  if (!found) return null;
  delete found.items;
  found.meta = {
    ...(found.meta || {}),
    hasYoyData: computeHistoryHasYoy(nextItems, found.mode || ''),
    aiAnalyzedCount: aiSummary.aiAnalyzedCount,
    aiClusterCount: aiSummary.aiClusterCount,
    ...(aiSummary.aiAnalyzedCount > 0 ? { aiUpdatedAt: Date.now() } : {}),
  };
  found.itemsPacked = packPayloadForJsonStore(nextItems);
  found.keywordCount = nextItems.length;
  saveJsonStore(store);
  return getSearchHistoryEntry(historyId);
}

export function deleteSearchHistoryEntry(historyId) {
  invalidateArchivedMetricsIndex();
  markSearchHistoryCacheDirty();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM search_history WHERE id = ?`).run(historyId);
    maybeVacuumSqlite(false);
    return;
  }
  const store = loadJsonStore();
  store.searchHistory = (store.searchHistory || []).filter((h) => h.id !== historyId);
  saveJsonStore(store);
}

export function clearSearchHistoryByScope(scope = 'all') {
  invalidateArchivedMetricsIndex();
  markSearchHistoryCacheDirty();
  if (sqliteDb) {
    if (scope === 'suggest_combo') {
      sqliteDb.prepare(`DELETE FROM search_history WHERE mode = 'suggest_combo'`).run();
    } else if (scope === 'bulk_metrics') {
      sqliteDb.prepare(`DELETE FROM search_history WHERE mode = 'bulk_metrics'`).run();
    } else if (scope === 'serp_list') {
      sqliteDb.prepare(`DELETE FROM search_history WHERE mode = 'serp_list'`).run();
    } else if (scope === 'keywords') {
      sqliteDb.prepare(`DELETE FROM search_history WHERE mode NOT IN ('suggest_combo', 'bulk_metrics', 'serp_list')`).run();
    } else {
      sqliteDb.prepare(`DELETE FROM search_history`).run();
    }
    maybeVacuumSqlite(true);
    return;
  }
  const store = loadJsonStore();
  if (scope === 'suggest_combo') {
    store.searchHistory = (store.searchHistory || []).filter((h) => h.mode !== 'suggest_combo');
  } else if (scope === 'bulk_metrics') {
    store.searchHistory = (store.searchHistory || []).filter((h) => h.mode !== 'bulk_metrics');
  } else if (scope === 'serp_list') {
    store.searchHistory = (store.searchHistory || []).filter((h) => h.mode !== 'serp_list');
  } else if (scope === 'keywords') {
    store.searchHistory = (store.searchHistory || []).filter((h) => resolveHistoryBucket(h.mode) !== 'keywords');
  } else {
    store.searchHistory = [];
  }
  saveJsonStore(store);
}

export function clearAllSearchHistory() {
  clearSearchHistoryByScope('all');
}

// Multi-Account Serper.dev Key Pool & Credit Ledger
function maskApiKeyShort(key = '') {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 10) return s.slice(0, 3) + '••••••';
  return `${s.slice(0, 5)}••••••${s.slice(-4)}`;
}

function formatSerperRow(r, includeRawKey = false) {
  const rawKey = r.api_key ?? r.apiKey ?? '';
  return {
    id: r.id,
    email: r.email || 'Tài khoản Serper',
    apiKeyMasked: maskApiKeyShort(rawKey),
    ...(includeRawKey ? { apiKey: rawKey } : {}),
    totalCredits: Number(r.total_credits ?? r.totalCredits ?? 2500),
    remainingCredits: Number(r.remaining_credits ?? r.remainingCredits ?? 2500),
    usedCredits: Number(r.used_credits ?? r.usedCredits ?? 0),
    balanceSource: r.balance_source || r.balanceSource || 'ledger',
    status: r.status || 'active',
    isPrimary: Boolean(r.is_primary ?? r.isPrimary),
    lastCheckedAt: Number(r.last_checked_at ?? r.lastCheckedAt ?? 0),
    lastError: r.last_error ?? r.lastError ?? '',
    createdAt: Number(r.created_at ?? r.createdAt ?? 0),
  };
}

export function listSerperAccounts({ includeRawKey = false } = {}) {
  let list = [];
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT * FROM serper_accounts ORDER BY is_primary DESC, created_at ASC`)
      .all();
    list = rows.map((r) => formatSerperRow(r, includeRawKey));
  } else {
    const store = loadJsonStore();
    list = (store.serperAccounts || []).map((r) => formatSerperRow(r, includeRawKey));
  }

  return list.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    const actA = a.status === 'active' && a.remainingCredits > 0 ? 1 : 0;
    const actB = b.status === 'active' && b.remainingCredits > 0 ? 1 : 0;
    if (actA !== actB) return actB - actA;
    return a.createdAt - b.createdAt;
  });
}

export function getSerperAccountById(id, includeRawKey = true) {
  const all = listSerperAccounts({ includeRawKey });
  return all.find((a) => a.id === id) || null;
}

export function upsertSerperAccount({
  id,
  email = '',
  apiKey = '',
  totalCredits,
  remainingCredits,
  usedCredits,
  balanceSource,
  status,
  isPrimary,
  lastCheckedAt,
  lastError,
}) {
  const now = Date.now();
  const cleanKey = String(apiKey || '').trim();
  const cleanEmail = String(email || '').trim() || 'Chưa ghi email';

  const existingAll = listSerperAccounts({ includeRawKey: true });
  const existing =
    (id && existingAll.find((a) => a.id === id)) ||
    (cleanKey && existingAll.find((a) => a.apiKey === cleanKey)) ||
    null;

  const targetId = existing?.id || id || 'srp_' + crypto.randomBytes(5).toString('hex');
  const finalKey = cleanKey && !cleanKey.includes('••••') ? cleanKey : (existing?.apiKey || '');
  if (!finalKey) {
    throw new Error('Vui lòng nhập mã API Key của Serper.dev.');
  }

  const nextTotal =
    totalCredits !== undefined ? Math.max(0, Number(totalCredits) || 0) : (existing?.totalCredits ?? 2500);
  const nextRem =
    remainingCredits !== undefined
      ? Math.max(0, Number(remainingCredits) || 0)
      : (existing?.remainingCredits ?? nextTotal);
  const nextUsed =
    usedCredits !== undefined ? Math.max(0, Number(usedCredits) || 0) : (existing?.usedCredits ?? 0);
  const nextSrc = balanceSource || existing?.balanceSource || 'ledger';
  const nextStatus = status || existing?.status || (nextRem > 0 ? 'active' : 'exhausted');
  const shouldBePrimary =
    isPrimary !== undefined ? Boolean(isPrimary) : existing ? existing.isPrimary : existingAll.length === 0;
  const nextChecked = lastCheckedAt !== undefined ? Number(lastCheckedAt) : (existing?.lastCheckedAt ?? 0);
  const nextErr = lastError !== undefined ? String(lastError) : (existing?.lastError ?? '');
  const createdAt = existing?.createdAt || now;

  if (sqliteDb) {
    if (shouldBePrimary) {
      sqliteDb.prepare(`UPDATE serper_accounts SET is_primary = 0`).run();
    }
    sqliteDb
      .prepare(`
        INSERT INTO serper_accounts (
          id, email, api_key, total_credits, remaining_credits, used_credits,
          balance_source, status, is_primary, last_checked_at, last_error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          email = excluded.email,
          api_key = excluded.api_key,
          total_credits = excluded.total_credits,
          remaining_credits = excluded.remaining_credits,
          used_credits = excluded.used_credits,
          balance_source = excluded.balance_source,
          status = excluded.status,
          is_primary = excluded.is_primary,
          last_checked_at = excluded.last_checked_at,
          last_error = excluded.last_error
      `)
      .run(
        targetId,
        cleanEmail !== 'Chưa ghi email' || !existing ? cleanEmail : existing.email,
        finalKey,
        nextTotal,
        nextRem,
        nextUsed,
        nextSrc,
        nextStatus,
        shouldBePrimary ? 1 : 0,
        nextChecked,
        nextErr,
        createdAt
      );
    return getSerperAccountById(targetId, false);
  }

  const store = loadJsonStore();
  const arr = store.serperAccounts || [];
  if (shouldBePrimary) {
    for (const a of arr) a.isPrimary = false;
  }
  const record = {
    id: targetId,
    email: cleanEmail !== 'Chưa ghi email' || !existing ? cleanEmail : existing.email,
    apiKey: finalKey,
    totalCredits: nextTotal,
    remainingCredits: nextRem,
    usedCredits: nextUsed,
    balanceSource: nextSrc,
    status: nextStatus,
    isPrimary: shouldBePrimary,
    lastCheckedAt: nextChecked,
    lastError: nextErr,
    createdAt,
  };
  const idx = arr.findIndex((a) => a.id === targetId);
  if (idx >= 0) arr[idx] = record;
  else arr.push(record);
  store.serperAccounts = arr;
  saveJsonStore(store);
  return getSerperAccountById(targetId, false);
}

export function deductSerperAccountCredits(id, creditsUsed = 1) {
  const acc = getSerperAccountById(id, true);
  if (!acc) return null;
  const usedDelta = Math.max(1, Number(creditsUsed) || 1);
  const nextRem = Math.max(0, acc.remainingCredits - usedDelta);
  const nextUsed = acc.usedCredits + usedDelta;
  const nextStatus = nextRem <= 0 && acc.balanceSource !== 'unknown' ? 'exhausted' : acc.status;

  return upsertSerperAccount({
    id: acc.id,
    email: acc.email,
    apiKey: acc.apiKey,
    totalCredits: acc.totalCredits,
    remainingCredits: nextRem,
    usedCredits: nextUsed,
    status: nextStatus,
  });
}

export function setPrimarySerperAccount(id) {
  const acc = getSerperAccountById(id, true);
  if (!acc) return null;
  return upsertSerperAccount({
    ...acc,
    isPrimary: true,
    status: acc.status === 'paused' ? 'active' : acc.status,
  });
}

export function deleteSerperAccount(id) {
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM serper_accounts WHERE id = ?`).run(id);
  } else {
    const store = loadJsonStore();
    store.serperAccounts = (store.serperAccounts || []).filter((a) => a.id !== id);
    saveJsonStore(store);
  }
  const rem = listSerperAccounts({ includeRawKey: true });
  if (rem.length > 0 && !rem.some((a) => a.isPrimary)) {
    setPrimarySerperAccount(rem[0].id);
  }
  return listSerperAccounts({ includeRawKey: false });
}

// ============================================================================
// Multi-Account Google OAuth Pool for GSC & GA4 (Isolated from Google Ads)
// ============================================================================

function formatGoogleOAuthRow(r, includeTokens = false) {
  const resources = sqliteDb
    ? unpackPayloadFromSqlite(r.resources_blob, r.resources_json, [])
    : Array.isArray(r.resources)
      ? r.resources
      : [];
  return {
    id: r.id,
    service: r.service,
    email: r.email || 'Tài khoản Google',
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

export function listGoogleOAuthAccounts(service, { includeTokens = false } = {}) {
  const svc = String(service || '').trim().toLowerCase();
  let list = [];
  if (sqliteDb) {
    const rows = svc
      ? sqliteDb
          .prepare(`SELECT * FROM google_oauth_accounts WHERE service = ? ORDER BY is_primary DESC, created_at ASC`)
          .all(svc)
      : sqliteDb
          .prepare(`SELECT * FROM google_oauth_accounts ORDER BY service ASC, is_primary DESC, created_at ASC`)
          .all();
    list = rows.map((r) => formatGoogleOAuthRow(r, includeTokens));
  } else {
    const store = loadJsonStore();
    list = (store.googleOAuthAccounts || [])
      .filter((r) => !svc || r.service === svc)
      .map((r) => formatGoogleOAuthRow(r, includeTokens));
  }
  return list.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.createdAt - b.createdAt;
  });
}

export function getGoogleOAuthAccountById(id, { includeTokens = true } = {}) {
  if (!id) return null;
  if (sqliteDb) {
    const r = sqliteDb.prepare(`SELECT * FROM google_oauth_accounts WHERE id = ?`).get(id);
    return r ? formatGoogleOAuthRow(r, includeTokens) : null;
  }
  const store = loadJsonStore();
  const r = (store.googleOAuthAccounts || []).find((a) => a.id === id);
  return r ? formatGoogleOAuthRow(r, includeTokens) : null;
}

export function upsertGoogleOAuthAccount({
  id,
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
  if (!['gsc', 'ga4', 'trends_bq', 'yt_analytics'].includes(svc)) {
    throw new Error(`Loại dịch vụ OAuth không hợp lệ: ${service}`);
  }
  const cleanEmail = String(email || '').trim().toLowerCase() || 'google-account';
  const existingServiceAccs = listGoogleOAuthAccounts(svc, { includeTokens: true });
  const existing =
    (id && existingServiceAccs.find((a) => a.id === id)) ||
    existingServiceAccs.find((a) => a.email.toLowerCase() === cleanEmail) ||
    null;

  const targetId = existing?.id || id || `${svc}_` + crypto.randomBytes(5).toString('hex');
  const finalRefresh = String(refreshToken || existing?.refreshToken || '').trim();
  if (!finalRefresh) {
    throw new Error('Không nhận được refresh_token từ Google OAuth. Vui lòng đăng nhập và chấp nhận quyền truy cập.');
  }

  const finalAccess = accessToken !== undefined ? String(accessToken) : (existing?.accessToken || '');
  const finalExpiry = expiryDate !== undefined ? Number(expiryDate) : (existing?.expiryDate || 0);
  const finalResources = Array.isArray(resources) ? resources : (existing?.resources || []);
  const shouldBePrimary =
    isPrimary !== undefined ? Boolean(isPrimary) : existing ? existing.isPrimary : existingServiceAccs.length === 0;
  const finalSynced = lastSyncedAt !== undefined ? Number(lastSyncedAt) : (existing?.lastSyncedAt || 0);
  const finalErr = lastError !== undefined ? String(lastError) : (existing?.lastError || '');
  const createdAt = existing?.createdAt || now;

  if (sqliteDb) {
    if (shouldBePrimary) {
      sqliteDb.prepare(`UPDATE google_oauth_accounts SET is_primary = 0 WHERE service = ?`).run(svc);
    }
    const packedRes = packPayloadForSqlite(finalResources);
    sqliteDb
      .prepare(`
        INSERT INTO google_oauth_accounts (
          id, service, email, refresh_token, access_token, expiry_date,
          resources_json, resources_blob, is_primary, last_synced_at, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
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
        svc,
        cleanEmail,
        finalRefresh,
        finalAccess,
        finalExpiry,
        packedRes.text,
        packedRes.blob,
        shouldBePrimary ? 1 : 0,
        finalSynced,
        finalErr,
        createdAt,
        now
      );
    return getGoogleOAuthAccountById(targetId, { includeTokens: false });
  }

  const store = loadJsonStore();
  const arr = store.googleOAuthAccounts || [];
  if (shouldBePrimary) {
    for (const a of arr) {
      if (a.service === svc) a.isPrimary = false;
    }
  }
  const record = {
    id: targetId,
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
  const idx = arr.findIndex((a) => a.id === targetId);
  if (idx >= 0) arr[idx] = record;
  else arr.push(record);
  store.googleOAuthAccounts = arr;
  saveJsonStore(store);
  return getGoogleOAuthAccountById(targetId, { includeTokens: false });
}

export function setPrimaryGoogleOAuthAccount(service, id) {
  const acc = getGoogleOAuthAccountById(id, { includeTokens: true });
  if (!acc || acc.service !== service) return null;
  return upsertGoogleOAuthAccount({
    ...acc,
    isPrimary: true,
  });
}

export function deleteGoogleOAuthAccount(id) {
  const target = getGoogleOAuthAccountById(id, { includeTokens: false });
  if (!target) return [];
  const svc = target.service;
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM google_oauth_accounts WHERE id = ?`).run(id);
  } else {
    const store = loadJsonStore();
    store.googleOAuthAccounts = (store.googleOAuthAccounts || []).filter((a) => a.id !== id);
    saveJsonStore(store);
  }
  const rem = listGoogleOAuthAccounts(svc, { includeTokens: true });
  if (rem.length > 0 && !rem.some((a) => a.isPrimary)) {
    setPrimaryGoogleOAuthAccount(svc, rem[0].id);
  }
  return listGoogleOAuthAccounts(svc, { includeTokens: false });
}

export function clearGoogleOAuthAccountsByServices(services = ['gsc', 'ga4']) {
  const valid = (Array.isArray(services) ? services : []).filter((s) =>
    ['gsc', 'ga4', 'trends_bq', 'yt_analytics'].includes(s)
  );
  if (valid.length === 0) return 0;
  if (sqliteDb) {
    const placeholders = valid.map(() => '?').join(', ');
    const info = sqliteDb
      .prepare(`DELETE FROM google_oauth_accounts WHERE service IN (${placeholders})`)
      .run(...valid);
    return Number(info?.changes || 0);
  }
  const store = loadJsonStore();
  const before = (store.googleOAuthAccounts || []).length;
  store.googleOAuthAccounts = (store.googleOAuthAccounts || []).filter((a) => !valid.includes(a.service));
  saveJsonStore(store);
  return before - store.googleOAuthAccounts.length;
}

export function getCachedAnalyticsReport(cacheKey, maxAgeMs = 6 * 60 * 60 * 1000) {
  const now = Date.now();
  if (sqliteDb) {
    const row = sqliteDb
      .prepare(`SELECT payload_json, payload_blob, cached_at FROM analytics_report_cache WHERE cache_key = ?`)
      .get(cacheKey);
    if (row && now - row.cached_at < maxAgeMs) {
      return unpackPayloadFromSqlite(row.payload_blob, row.payload_json, null);
    }
    return null;
  }
  const store = loadJsonStore();
  const entry = store.analyticsCache?.[cacheKey];
  if (entry && now - entry.cachedAt < maxAgeMs) {
    return unpackPayloadFromJsonStore(entry.payload, null);
  }
  return null;
}

export function setCachedAnalyticsReport(cacheKey, service, payload) {
  const now = Date.now();
  if (sqliteDb) {
    const packed = packPayloadForSqlite(payload);
    sqliteDb
      .prepare(`
        INSERT INTO analytics_report_cache (cache_key, service, payload_json, payload_blob, cached_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          service = excluded.service,
          payload_json = excluded.payload_json,
          payload_blob = excluded.payload_blob,
          cached_at = excluded.cached_at
      `)
      .run(cacheKey, service, packed.text, packed.blob, now);
    return;
  }
  const store = loadJsonStore();
  if (!store.analyticsCache) store.analyticsCache = {};
  store.analyticsCache[cacheKey] = {
    service,
    payload: packPayloadForJsonStore(payload),
    cachedAt: now,
  };
  saveJsonStore(store);
}

export function getCachedAnalyticsReportWithMeta(cacheKey, maxAgeMs = 6 * 60 * 60 * 1000) {
  const now = Date.now();
  if (sqliteDb) {
    const row = sqliteDb
      .prepare(`SELECT payload_json, payload_blob, cached_at FROM analytics_report_cache WHERE cache_key = ?`)
      .get(cacheKey);
    if (row && now - row.cached_at < maxAgeMs) {
      const data = unpackPayloadFromSqlite(row.payload_blob, row.payload_json, null);
      if (data) return { payload: data, cachedAt: Number(row.cached_at || now) };
    }
    return null;
  }
  const store = loadJsonStore();
  const entry = store.analyticsCache?.[cacheKey];
  if (entry && now - entry.cachedAt < maxAgeMs) {
    const data = unpackPayloadFromJsonStore(entry.payload, null);
    if (data) return { payload: data, cachedAt: Number(entry.cachedAt || now) };
  }
  return null;
}

// ============================================================================
// Persistent GA4 Custom Explorer Saved Report Templates (SQLite + Brotli)
// ============================================================================

const MAX_GA4_SAVED_REPORTS = 200;

function normalizeGa4SavedReportConfig(rawConfig = {}) {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const dimensions = Array.from(
    new Set(
      (Array.isArray(cfg.dimensions) ? cfg.dimensions : [])
        .map((d) => String(d || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 9);
  const metrics = Array.from(
    new Set(
      (Array.isArray(cfg.metrics) ? cfg.metrics : [])
        .map((m) => String(m || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 20);
  const filters = (Array.isArray(cfg.filters) ? cfg.filters : [])
    .map((f) => ({
      fieldType: f?.fieldType === 'metric' ? 'metric' : 'dimension',
      fieldName: String(f?.fieldName || '').trim(),
      operator: String(f?.operator || 'CONTAINS').trim().toUpperCase(),
      value: String(f?.value ?? '').trim(),
      caseSensitive: Boolean(f?.caseSensitive),
    }))
    .filter((f) => f.fieldName && f.value !== '')
    .slice(0, 20);

  return {
    dimensions: dimensions.length > 0 ? dimensions : ['landingPage', 'sessionSourceMedium'],
    metrics: metrics.length > 0 ? metrics : ['sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions'],
    filters,
    channelScope: String(cfg.channelScope || 'inherit').trim(),
    orderBy: String(cfg.orderBy || '').trim(),
    orderDir: cfg.orderDir === 'asc' ? 'asc' : 'desc',
    rowLimit: Math.min(10000, Math.max(50, Number(cfg.rowLimit) || 1000)),
    comparePrevious: cfg.comparePrevious !== undefined ? Boolean(cfg.comparePrevious) : true,
  };
}

export function listGa4SavedReports() {
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(
        `SELECT id, name, description, property_id, config_json, config_blob, is_pinned, created_at, updated_at
         FROM ga4_saved_reports
         ORDER BY is_pinned DESC, updated_at DESC
         LIMIT ?`
      )
      .all(MAX_GA4_SAVED_REPORTS);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description || '',
      propertyId: r.property_id || '',
      isPinned: Boolean(r.is_pinned),
      config: normalizeGa4SavedReportConfig(unpackPayloadFromSqlite(r.config_blob, r.config_json, {})),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
    }));
  }

  const store = loadJsonStore();
  return (store.ga4SavedReports || [])
    .slice()
    .sort((a, b) => {
      if (Boolean(b.isPinned) !== Boolean(a.isPinned)) return b.isPinned ? 1 : -1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    })
    .slice(0, MAX_GA4_SAVED_REPORTS)
    .map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description || '',
      propertyId: r.propertyId || '',
      isPinned: r.isPinned !== false,
      config: normalizeGa4SavedReportConfig(unpackPayloadFromJsonStore(r.config, {})),
      createdAt: Number(r.createdAt || 0),
      updatedAt: Number(r.updatedAt || 0),
    }));
}

export function getGa4SavedReport(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  if (sqliteDb) {
    const r = sqliteDb
      .prepare(
        `SELECT id, name, description, property_id, config_json, config_blob, is_pinned, created_at, updated_at
         FROM ga4_saved_reports WHERE id = ?`
      )
      .get(cleanId);
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      description: r.description || '',
      propertyId: r.property_id || '',
      isPinned: Boolean(r.is_pinned),
      config: normalizeGa4SavedReportConfig(unpackPayloadFromSqlite(r.config_blob, r.config_json, {})),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
    };
  }
  const store = loadJsonStore();
  const hit = (store.ga4SavedReports || []).find((x) => x.id === cleanId);
  if (!hit) return null;
  return {
    id: hit.id,
    name: hit.name,
    description: hit.description || '',
    propertyId: hit.propertyId || '',
    isPinned: hit.isPinned !== false,
    config: normalizeGa4SavedReportConfig(unpackPayloadFromJsonStore(hit.config, {})),
    createdAt: Number(hit.createdAt || 0),
    updatedAt: Number(hit.updatedAt || 0),
  };
}

export function saveGa4SavedReport({
  id = '',
  name = '',
  description = '',
  propertyId = '',
  isPinned = true,
  config = {},
} = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Vui lòng nhập tên bảng báo cáo tùy chỉnh để lưu.');
  }
  const now = Date.now();
  const cleanId =
    String(id || '').trim() || `ga4rep_${now.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const cleanDesc = String(description || '').trim().slice(0, 240);
  const cleanPropId = String(propertyId || '').replace(/^properties\//i, '').replace(/\D/g, '').trim();
  const normConfig = normalizeGa4SavedReportConfig(config);
  const pinnedInt = isPinned === false ? 0 : 1;

  if (sqliteDb) {
    const existing = sqliteDb.prepare(`SELECT created_at FROM ga4_saved_reports WHERE id = ?`).get(cleanId);
    const createdAt = existing ? Number(existing.created_at) : now;
    const packed = packPayloadForSqlite(normConfig);

    sqliteDb
      .prepare(
        `INSERT INTO ga4_saved_reports (id, name, description, property_id, config_json, config_blob, is_pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           property_id = excluded.property_id,
           config_json = excluded.config_json,
           config_blob = excluded.config_blob,
           is_pinned = excluded.is_pinned,
           updated_at = excluded.updated_at`
      )
      .run(cleanId, cleanName, cleanDesc, cleanPropId, packed.text, packed.blob, pinnedInt, createdAt, now);

    sqliteDb
      .prepare(
        `DELETE FROM ga4_saved_reports
         WHERE id NOT IN (
           SELECT id FROM ga4_saved_reports ORDER BY is_pinned DESC, updated_at DESC LIMIT ?
         )`
      )
      .run(MAX_GA4_SAVED_REPORTS);

    return {
      id: cleanId,
      name: cleanName,
      description: cleanDesc,
      propertyId: cleanPropId,
      isPinned: Boolean(pinnedInt),
      config: normConfig,
      createdAt,
      updatedAt: now,
    };
  }

  const store = loadJsonStore();
  if (!Array.isArray(store.ga4SavedReports)) store.ga4SavedReports = [];
  const idx = store.ga4SavedReports.findIndex((x) => x.id === cleanId);
  const createdAt = idx >= 0 ? Number(store.ga4SavedReports[idx].createdAt || now) : now;
  const entry = {
    id: cleanId,
    name: cleanName,
    description: cleanDesc,
    propertyId: cleanPropId,
    isPinned: Boolean(pinnedInt),
    config: packPayloadForJsonStore(normConfig),
    createdAt,
    updatedAt: now,
  };
  if (idx >= 0) store.ga4SavedReports[idx] = entry;
  else store.ga4SavedReports.push(entry);
  store.ga4SavedReports.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (store.ga4SavedReports.length > MAX_GA4_SAVED_REPORTS) {
    store.ga4SavedReports = store.ga4SavedReports.slice(0, MAX_GA4_SAVED_REPORTS);
  }
  saveJsonStore(store);

  return {
    id: cleanId,
    name: cleanName,
    description: cleanDesc,
    propertyId: cleanPropId,
    isPinned: Boolean(pinnedInt),
    config: normConfig,
    createdAt,
    updatedAt: now,
  };
}

export function deleteGa4SavedReport(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  if (sqliteDb) {
    const info = sqliteDb.prepare(`DELETE FROM ga4_saved_reports WHERE id = ?`).run(cleanId);
    return Number(info?.changes || 0) > 0;
  }
  const store = loadJsonStore();
  if (!Array.isArray(store.ga4SavedReports)) return false;
  const before = store.ga4SavedReports.length;
  store.ga4SavedReports = store.ga4SavedReports.filter((x) => x.id !== cleanId);
  saveJsonStore(store);
  return store.ga4SavedReports.length < before;
}

// ============================================================================
// Fast Cached Report Finder & Long-Term Brotli Analytics Snapshots (GSC / GA4 / Full-Funnel)
// ============================================================================

const MAX_ANALYTICS_SNAPSHOTS_PER_SERVICE = 500;

export function findLatestCachedAnalyticsReport({
  service = '',
  keyContains = '',
  maxAgeMs = 48 * 60 * 60 * 1000,
} = {}) {
  const now = Date.now();
  const minTs = now - maxAgeMs;
  const needle = String(keyContains || '').trim().toLowerCase();

  if (sqliteDb) {
    const rows = service
      ? sqliteDb
          .prepare(
            `SELECT cache_key, payload_json, payload_blob, cached_at
             FROM analytics_report_cache
             WHERE service = ? AND cached_at >= ?
             ORDER BY cached_at DESC
             LIMIT 30`
          )
          .all(service, minTs)
      : sqliteDb
          .prepare(
            `SELECT cache_key, payload_json, payload_blob, cached_at
             FROM analytics_report_cache
             WHERE cached_at >= ?
             ORDER BY cached_at DESC
             LIMIT 40`
          )
          .all(minTs);

    for (const r of rows) {
      if (needle && !String(r.cache_key || '').toLowerCase().includes(needle)) continue;
      const unpacked = unpackPayloadFromSqlite(r.payload_blob, r.payload_json, null);
      if (unpacked) {
        return { payload: unpacked, cachedAt: Number(r.cached_at || now), cacheKey: r.cache_key };
      }
    }
    return null;
  }

  const store = loadJsonStore();
  const entries = Object.entries(store.analyticsCache || {})
    .filter(([k, v]) => {
      if (!v || now - (v.cachedAt || 0) > maxAgeMs) return false;
      if (service && v.service !== service) return false;
      if (needle && !k.toLowerCase().includes(needle)) return false;
      return true;
    })
    .sort((a, b) => (b[1].cachedAt || 0) - (a[1].cachedAt || 0));

  if (entries.length === 0) return null;
  const [bestKey, bestEntry] = entries[0];
  const unpacked = unpackPayloadFromJsonStore(bestEntry.payload, null);
  return unpacked ? { payload: unpacked, cachedAt: Number(bestEntry.cachedAt || now), cacheKey: bestKey } : null;
}

export function listAnalyticsSnapshots(service = '') {
  const cleanSvc = String(service || '').trim().toLowerCase();
  if (sqliteDb) {
    const rows = cleanSvc
      ? sqliteDb
          .prepare(
            `SELECT id, service, resource_id, resource_label, period_label, start_date, end_date, meta_json, created_at
             FROM analytics_snapshots
             WHERE service = ?
             ORDER BY created_at DESC
             LIMIT 600`
          )
          .all(cleanSvc)
      : sqliteDb
          .prepare(
            `SELECT id, service, resource_id, resource_label, period_label, start_date, end_date, meta_json, created_at
             FROM analytics_snapshots
             ORDER BY created_at DESC
             LIMIT 1000`
          )
          .all();

    return rows.map((r) => ({
      id: r.id,
      service: r.service,
      resourceId: r.resource_id,
      resourceLabel: r.resource_label,
      periodLabel: r.period_label,
      startDate: r.start_date || '',
      endDate: r.end_date || '',
      meta: safeJsonParse(r.meta_json, {}),
      createdAt: Number(r.created_at || 0),
    }));
  }

  const store = loadJsonStore();
  return (store.analyticsSnapshots || [])
    .filter((s) => !cleanSvc || s.service === cleanSvc)
    .slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((s) => ({
      id: s.id,
      service: s.service,
      resourceId: s.resourceId,
      resourceLabel: s.resourceLabel,
      periodLabel: s.periodLabel,
      startDate: s.startDate || '',
      endDate: s.endDate || '',
      meta: s.meta || {},
      createdAt: Number(s.createdAt || 0),
    }));
}

export function getAnalyticsSnapshot(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;

  if (sqliteDb) {
    const r = sqliteDb
      .prepare(
        `SELECT id, service, resource_id, resource_label, period_label, start_date, end_date, meta_json, payload_json, payload_blob, created_at
         FROM analytics_snapshots WHERE id = ?`
      )
      .get(cleanId);
    if (!r) return null;
    return {
      id: r.id,
      service: r.service,
      resourceId: r.resource_id,
      resourceLabel: r.resource_label,
      periodLabel: r.period_label,
      startDate: r.start_date || '',
      endDate: r.end_date || '',
      meta: safeJsonParse(r.meta_json, {}),
      payload: unpackPayloadFromSqlite(r.payload_blob, r.payload_json, null),
      createdAt: Number(r.created_at || 0),
    };
  }

  const store = loadJsonStore();
  const hit = (store.analyticsSnapshots || []).find((s) => s.id === cleanId);
  if (!hit) return null;
  return {
    id: hit.id,
    service: hit.service,
    resourceId: hit.resourceId,
    resourceLabel: hit.resourceLabel,
    periodLabel: hit.periodLabel,
    startDate: hit.startDate || '',
    endDate: hit.endDate || '',
    meta: hit.meta || {},
    payload: unpackPayloadFromJsonStore(hit.payload, null),
    createdAt: Number(hit.createdAt || 0),
  };
}

export function findLatestSnapshotForDomain(service, cleanDomain = '') {
  const dom = String(cleanDomain || '').trim().toLowerCase();
  if (!dom) return null;
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(
        `SELECT id, resource_id, resource_label FROM analytics_snapshots
         WHERE service = ?
         ORDER BY created_at DESC LIMIT 40`
      )
      .all(service);
    const hit = rows.find((r) => {
      const hay = `${r.resource_id} ${r.resource_label}`.toLowerCase();
      return hay.includes(dom);
    });
    return hit ? getAnalyticsSnapshot(hit.id) : null;
  }
  const list = listAnalyticsSnapshots(service);
  const hit = list.find((r) => `${r.resourceId} ${r.resourceLabel}`.toLowerCase().includes(dom));
  return hit ? getAnalyticsSnapshot(hit.id) : null;
}

export function saveAnalyticsSnapshot({
  service = 'ga4',
  resourceId = '',
  resourceLabel = '',
  periodLabel = '',
  startDate = '',
  endDate = '',
  meta = {},
  payload = null,
} = {}) {
  const cleanSvc = ['gsc', 'ga4', 'full_funnel'].includes(service) ? service : 'ga4';
  if (!payload || typeof payload !== 'object') {
    throw new Error('Không có dữ liệu báo cáo để lưu Snapshot.');
  }
  const now = Date.now();
  const id = `snap_${cleanSvc}_${now.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const cleanResId = String(resourceId || 'resource').trim();
  const cleanResLbl = String(resourceLabel || cleanResId).trim();
  const cleanPeriod =
    String(periodLabel || '').trim() ||
    (startDate && endDate ? `${startDate} → ${endDate}` : `Snapshot ${new Date(now).toISOString().slice(0, 10)}`);

  if (sqliteDb) {
    const packed = packPayloadForSqlite(payload);
    sqliteDb
      .prepare(
        `INSERT INTO analytics_snapshots (
           id, service, resource_id, resource_label, period_label, start_date, end_date, meta_json, payload_json, payload_blob, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        cleanSvc,
        cleanResId,
        cleanResLbl,
        cleanPeriod,
        String(startDate || ''),
        String(endDate || ''),
        JSON.stringify(meta || {}),
        packed.text,
        packed.blob,
        now
      );

    sqliteDb
      .prepare(
        `DELETE FROM analytics_snapshots
         WHERE service = ? AND id NOT IN (
           SELECT id FROM analytics_snapshots WHERE service = ? ORDER BY created_at DESC LIMIT ?
         )`
      )
      .run(cleanSvc, cleanSvc, MAX_ANALYTICS_SNAPSHOTS_PER_SERVICE);

    return {
      id,
      service: cleanSvc,
      resourceId: cleanResId,
      resourceLabel: cleanResLbl,
      periodLabel: cleanPeriod,
      startDate: String(startDate || ''),
      endDate: String(endDate || ''),
      meta: meta || {},
      createdAt: now,
    };
  }

  const store = loadJsonStore();
  if (!Array.isArray(store.analyticsSnapshots)) store.analyticsSnapshots = [];
  store.analyticsSnapshots.unshift({
    id,
    service: cleanSvc,
    resourceId: cleanResId,
    resourceLabel: cleanResLbl,
    periodLabel: cleanPeriod,
    startDate: String(startDate || ''),
    endDate: String(endDate || ''),
    meta: meta || {},
    payload: packPayloadForJsonStore(payload),
    createdAt: now,
  });
  if (store.analyticsSnapshots.length > MAX_ANALYTICS_SNAPSHOTS_PER_SERVICE * 3) {
    store.analyticsSnapshots = store.analyticsSnapshots.slice(0, MAX_ANALYTICS_SNAPSHOTS_PER_SERVICE * 3);
  }
  saveJsonStore(store);

  return {
    id,
    service: cleanSvc,
    resourceId: cleanResId,
    resourceLabel: cleanResLbl,
    periodLabel: cleanPeriod,
    startDate: String(startDate || ''),
    endDate: String(endDate || ''),
    meta: meta || {},
    createdAt: now,
  };
}

export function renameAnalyticsSnapshot(id, nextPeriodLabel) {
  const cleanId = String(id || '').trim();
  const cleanLbl = String(nextPeriodLabel || '').trim();
  if (!cleanId || !cleanLbl) {
    throw new Error('Tên kỳ Snapshot không được để trống.');
  }
  if (sqliteDb) {
    sqliteDb.prepare(`UPDATE analytics_snapshots SET period_label = ? WHERE id = ?`).run(cleanLbl, cleanId);
    return listAnalyticsSnapshots('');
  }
  const store = loadJsonStore();
  const hit = (store.analyticsSnapshots || []).find((s) => s.id === cleanId);
  if (hit) {
    hit.periodLabel = cleanLbl;
    saveJsonStore(store);
  }
  return listAnalyticsSnapshots('');
}

export function deleteAnalyticsSnapshot(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  if (sqliteDb) {
    const info = sqliteDb.prepare(`DELETE FROM analytics_snapshots WHERE id = ?`).run(cleanId);
    return Number(info?.changes || 0) > 0;
  }
  const store = loadJsonStore();
  if (!Array.isArray(store.analyticsSnapshots)) return false;
  const before = store.analyticsSnapshots.length;
  store.analyticsSnapshots = store.analyticsSnapshots.filter((s) => s.id !== cleanId);
  saveJsonStore(store);
  return store.analyticsSnapshots.length < before;
}

// ============================================================================
// Persistent Gemini AI Quick Chat Threads (Brotli-Compressed in SQLite)
// ============================================================================

const MAX_AI_CHAT_THREADS = 40;
const MAX_MESSAGES_PER_THREAD = 120;

export function listAiChatThreads(limit = 30) {
  const cap = Math.max(1, Math.min(MAX_AI_CHAT_THREADS, Number(limit) || 30));
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(
        `SELECT id, title, model, message_count, created_at, updated_at
         FROM ai_chat_threads
         WHERE message_count > 0
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .all(cap);
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      model: r.model || 'gemini-4-hydrogen',
      messageCount: Number(r.message_count || 0),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0),
    }));
  }
  const store = loadJsonStore();
  return (store.aiChatThreads || [])
    .filter((t) => Number(t?.messageCount || 0) > 0)
    .slice()
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, cap)
    .map((t) => ({
      id: t.id,
      title: t.title,
      model: t.model || 'gemini-4-hydrogen',
      messageCount: Number(t.messageCount || 0),
      createdAt: Number(t.createdAt || 0),
      updatedAt: Number(t.updatedAt || 0),
    }));
}

export function getAiChatThread(id = '') {
  const cleanLookupId = String(id || '').trim();
  if (cleanLookupId === '__draft__') return null;

  if (sqliteDb) {
    const row = cleanLookupId
      ? sqliteDb
          .prepare(
            `SELECT id, title, model, messages_json, messages_blob, message_count, created_at, updated_at
             FROM ai_chat_threads WHERE id = ? AND message_count > 0`
          )
          .get(cleanLookupId)
      : sqliteDb
          .prepare(
            `SELECT id, title, model, messages_json, messages_blob, message_count, created_at, updated_at
             FROM ai_chat_threads WHERE message_count > 0 ORDER BY updated_at DESC LIMIT 1`
          )
          .get();

    if (!row) return null;
    const messages = unpackPayloadFromSqlite(row.messages_blob, row.messages_json, []);
    return {
      id: row.id,
      title: row.title,
      model: row.model || 'gemini-4-hydrogen',
      messages: Array.isArray(messages) ? messages : [],
      messageCount: Number(row.message_count || 0),
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  const store = loadJsonStore();
  const list = (store.aiChatThreads || []).filter((t) => Number(t?.messageCount || 0) > 0);
  const hit = cleanLookupId
    ? list.find((t) => t.id === cleanLookupId)
    : list.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (!hit) return null;
  const messages = unpackPayloadFromJsonStore(hit.messages, []);
  return {
    id: hit.id,
    title: hit.title,
    model: hit.model || 'gemini-4-hydrogen',
    messages: Array.isArray(messages) ? messages : [],
    messageCount: Number(hit.messageCount || 0),
    createdAt: Number(hit.createdAt || 0),
    updatedAt: Number(hit.updatedAt || 0),
  };
}

export function saveAiChatThread({ id = '', title = '', model = 'gemini-4-hydrogen', messages = [] } = {}) {
  const now = Date.now();
  const rawId = String(id || '').trim();
  const normalizedId = rawId === '__draft__' ? '' : rawId;
  const trimmedMsgs = (Array.isArray(messages) ? messages : []).slice(-MAX_MESSAGES_PER_THREAD);
  const firstUserMsg = trimmedMsgs.find((m) => m?.role === 'user' && m?.text)?.text || '';
  const autoTitle = firstUserMsg
    ? firstUserMsg.replace(/\s+/g, ' ').trim().slice(0, 48) + (firstUserMsg.trim().length > 48 ? '…' : '')
    : 'Đoạn chat mới';
  const cleanTitle = String(title || '').trim() || autoTitle;
  const cleanModel = String(model || '').trim() || 'gemini-4-hydrogen';

  // Never persist 0-message empty shell drafts into ai_chat_threads history
  if (trimmedMsgs.length === 0) {
    if (normalizedId) {
      deleteAiChatThread(normalizedId);
    }
    return {
      id: '',
      title: cleanTitle,
      model: cleanModel,
      messages: [],
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  const cleanId = normalizedId || `chat_${now.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

  if (sqliteDb) {
    const existing = sqliteDb.prepare(`SELECT created_at FROM ai_chat_threads WHERE id = ?`).get(cleanId);
    const createdAt = existing ? Number(existing.created_at) : now;
    const packed = packPayloadForSqlite(trimmedMsgs);

    sqliteDb
      .prepare(
        `INSERT INTO ai_chat_threads (id, title, model, messages_json, messages_blob, message_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           model = excluded.model,
           messages_json = excluded.messages_json,
           messages_blob = excluded.messages_blob,
           message_count = excluded.message_count,
           updated_at = excluded.updated_at`
      )
      .run(cleanId, cleanTitle, cleanModel, packed.text, packed.blob, trimmedMsgs.length, createdAt, now);

    // Prune oldest threads beyond MAX_AI_CHAT_THREADS
    sqliteDb
      .prepare(
        `DELETE FROM ai_chat_threads
         WHERE id NOT IN (
           SELECT id FROM ai_chat_threads ORDER BY updated_at DESC LIMIT ?
         )`
      )
      .run(MAX_AI_CHAT_THREADS);

    return {
      id: cleanId,
      title: cleanTitle,
      model: cleanModel,
      messages: trimmedMsgs,
      messageCount: trimmedMsgs.length,
      createdAt,
      updatedAt: now,
    };
  }

  const store = loadJsonStore();
  if (!Array.isArray(store.aiChatThreads)) store.aiChatThreads = [];
  const idx = store.aiChatThreads.findIndex((t) => t.id === cleanId);
  const createdAt = idx >= 0 ? store.aiChatThreads[idx].createdAt : now;
  const entry = {
    id: cleanId,
    title: cleanTitle,
    model: cleanModel,
    messages: packPayloadForJsonStore(trimmedMsgs),
    messageCount: trimmedMsgs.length,
    createdAt,
    updatedAt: now,
  };
  if (idx >= 0) store.aiChatThreads[idx] = entry;
  else store.aiChatThreads.push(entry);
  store.aiChatThreads.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (store.aiChatThreads.length > MAX_AI_CHAT_THREADS) {
    store.aiChatThreads = store.aiChatThreads.slice(0, MAX_AI_CHAT_THREADS);
  }
  saveJsonStore(store);
  return {
    id: cleanId,
    title: cleanTitle,
    model: cleanModel,
    messages: trimmedMsgs,
    messageCount: trimmedMsgs.length,
    createdAt,
    updatedAt: now,
  };
}

export function deleteAiChatThread(id) {
  const cleanId = String(id || '').trim();
  if (sqliteDb) {
    if (cleanId) {
      sqliteDb.prepare(`DELETE FROM ai_chat_threads WHERE id = ? OR message_count <= 0`).run(cleanId);
    } else {
      sqliteDb.prepare(`DELETE FROM ai_chat_threads WHERE message_count <= 0`).run();
    }
    return;
  }
  const store = loadJsonStore();
  if (Array.isArray(store.aiChatThreads)) {
    store.aiChatThreads = store.aiChatThreads.filter(
      (t) => (!cleanId || t.id !== cleanId) && Number(t?.messageCount || 0) > 0
    );
    saveJsonStore(store);
  }
}

// ============================================================================
// Multi-Account Gemini AI Studio Key Pool & Daily Quota Auto-Rotation (00:00 PT)
// ============================================================================

export function getCurrentPacificDateKey() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatGeminiAccountRow(r, includeRawKey = false, currentPtDate = getCurrentPacificDateKey(), now = Date.now()) {
  const rawKey = r.api_key ?? r.apiKey ?? '';
  const storedPtDate = r.today_date_pt ?? r.todayDatePt ?? '';
  const isNewPtDay = storedPtDate !== currentPtDate;
  const rawStatus = r.status || 'active';
  const rawCooldown = Number(r.cooldown_until ?? r.cooldownUntil ?? 0);
  const effectiveCooldown = rawCooldown > now ? rawCooldown : 0;

  let effectiveStatus = rawStatus;
  if (rawStatus === 'quota_exhausted' && (isNewPtDay || (rawCooldown > 0 && rawCooldown <= now))) {
    effectiveStatus = 'active';
  }

  return {
    id: r.id,
    label: r.label || 'Khóa Gemini AI',
    apiKeyMasked: maskApiKeyShort(rawKey),
    ...(includeRawKey ? { apiKey: rawKey } : {}),
    status: effectiveStatus,
    isCoolingDown: effectiveStatus === 'active' && effectiveCooldown > now,
    cooldownUntil: effectiveCooldown,
    cooldownSecLeft: effectiveCooldown > now ? Math.ceil((effectiveCooldown - now) / 1000) : 0,
    isPrimary: Boolean(r.is_primary ?? r.isPrimary),
    todayDatePt: currentPtDate,
    todayCalls: isNewPtDay ? 0 : Number(r.today_calls ?? r.todayCalls ?? 0),
    totalCalls: Number(r.total_calls ?? r.totalCalls ?? 0),
    availableModelsCount: Number(r.available_models_count ?? r.availableModelsCount ?? 0),
    activeModel: r.active_model ?? r.activeModel ?? 'gemini-4-hydrogen',
    lastCheckedAt: Number(r.last_checked_at ?? r.lastCheckedAt ?? 0),
    lastUsedAt: Number(r.last_used_at ?? r.lastUsedAt ?? 0),
    lastError: effectiveStatus === 'active' && isNewPtDay && rawStatus === 'quota_exhausted' ? '' : (r.last_error ?? r.lastError ?? ''),
    createdAt: Number(r.created_at ?? r.createdAt ?? 0),
  };
}

export function listGeminiAccounts({ includeRawKey = false } = {}) {
  const ptDate = getCurrentPacificDateKey();
  const now = Date.now();
  let list = [];

  if (sqliteDb) {
    // Persist new Pacific-day wakeup automatically so DB stays clean
    sqliteDb
      .prepare(`
        UPDATE gemini_accounts
        SET today_date_pt = ?, today_calls = 0,
            status = CASE WHEN status = 'quota_exhausted' THEN 'active' ELSE status END,
            cooldown_until = CASE WHEN status = 'quota_exhausted' THEN 0 ELSE cooldown_until END,
            last_error = CASE WHEN status = 'quota_exhausted' THEN '' ELSE last_error END
        WHERE today_date_pt != ? AND today_date_pt != ''
      `)
      .run(ptDate, ptDate);

    const rows = sqliteDb
      .prepare(`SELECT * FROM gemini_accounts ORDER BY is_primary DESC, created_at ASC`)
      .all();
    list = rows.map((r) => formatGeminiAccountRow(r, includeRawKey, ptDate, now));
  } else {
    const store = loadJsonStore();
    list = (store.geminiAccounts || []).map((r) => formatGeminiAccountRow(r, includeRawKey, ptDate, now));
  }

  return list.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    const readyA = a.status === 'active' && !a.isCoolingDown ? 2 : a.status === 'active' ? 1 : 0;
    const readyB = b.status === 'active' && !b.isCoolingDown ? 2 : b.status === 'active' ? 1 : 0;
    if (readyA !== readyB) return readyB - readyA;
    return a.createdAt - b.createdAt;
  });
}

export function getGeminiAccountById(id, includeRawKey = true) {
  if (!id) return null;
  const all = listGeminiAccounts({ includeRawKey });
  return all.find((a) => a.id === id) || null;
}

export function upsertGeminiAccount({
  id,
  label = '',
  apiKey = '',
  status,
  isPrimary,
  todayCalls,
  totalCalls,
  cooldownUntil,
  availableModelsCount,
  activeModel,
  lastCheckedAt,
  lastUsedAt,
  lastError,
}) {
  const now = Date.now();
  const ptDate = getCurrentPacificDateKey();
  const cleanKey = String(apiKey || '').trim();
  const cleanLabel = String(label || '').trim() || 'Tài khoản Gemini AI';

  const existingAll = listGeminiAccounts({ includeRawKey: true });
  const existing =
    (id && existingAll.find((a) => a.id === id)) ||
    (cleanKey && !cleanKey.includes('••••') && existingAll.find((a) => a.apiKey === cleanKey)) ||
    null;

  const targetId = existing?.id || id || 'gem_' + crypto.randomBytes(5).toString('hex');
  const finalKey = cleanKey && !cleanKey.includes('••••') ? cleanKey : (existing?.apiKey || '');
  if (!finalKey) {
    throw new Error('Vui lòng nhập mã GEMINI_API_KEY (AIzaSy...) từ Google AI Studio.');
  }

  const nextLabel =
    label && String(label).trim()
      ? String(label).trim()
      : existing?.label || cleanLabel;
  const nextStatus = status || existing?.status || 'active';
  const shouldBePrimary =
    isPrimary !== undefined ? Boolean(isPrimary) : existing ? existing.isPrimary : existingAll.length === 0;
  const nextTodayCalls = todayCalls !== undefined ? Math.max(0, Number(todayCalls) || 0) : (existing?.todayCalls ?? 0);
  const nextTotalCalls = totalCalls !== undefined ? Math.max(0, Number(totalCalls) || 0) : (existing?.totalCalls ?? 0);
  const nextCooldown = cooldownUntil !== undefined ? Math.max(0, Number(cooldownUntil) || 0) : (existing?.cooldownUntil ?? 0);
  const nextAvailCount =
    availableModelsCount !== undefined ? Math.max(0, Number(availableModelsCount) || 0) : (existing?.availableModelsCount ?? 0);
  const nextActiveModel = activeModel || existing?.activeModel || 'gemini-4-hydrogen';
  const nextChecked = lastCheckedAt !== undefined ? Number(lastCheckedAt) : (existing?.lastCheckedAt ?? 0);
  const nextUsed = lastUsedAt !== undefined ? Number(lastUsedAt) : (existing?.lastUsedAt ?? 0);
  const nextErr = lastError !== undefined ? String(lastError) : (existing?.lastError ?? '');
  const createdAt = existing?.createdAt || now;

  if (sqliteDb) {
    if (shouldBePrimary) {
      sqliteDb.prepare(`UPDATE gemini_accounts SET is_primary = 0`).run();
    }
    sqliteDb
      .prepare(`
        INSERT INTO gemini_accounts (
          id, label, api_key, status, is_primary, today_date_pt, today_calls, total_calls,
          cooldown_until, available_models_count, active_model, last_checked_at, last_used_at, last_error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label = excluded.label,
          api_key = excluded.api_key,
          status = excluded.status,
          is_primary = excluded.is_primary,
          today_date_pt = excluded.today_date_pt,
          today_calls = excluded.today_calls,
          total_calls = excluded.total_calls,
          cooldown_until = excluded.cooldown_until,
          available_models_count = excluded.available_models_count,
          active_model = excluded.active_model,
          last_checked_at = excluded.last_checked_at,
          last_used_at = excluded.last_used_at,
          last_error = excluded.last_error
      `)
      .run(
        targetId,
        nextLabel,
        finalKey,
        nextStatus,
        shouldBePrimary ? 1 : 0,
        ptDate,
        nextTodayCalls,
        nextTotalCalls,
        nextCooldown,
        nextAvailCount,
        nextActiveModel,
        nextChecked,
        nextUsed,
        nextErr,
        createdAt
      );
    return getGeminiAccountById(targetId, false);
  }

  const store = loadJsonStore();
  const arr = store.geminiAccounts || [];
  if (shouldBePrimary) {
    for (const a of arr) a.isPrimary = false;
  }
  const record = {
    id: targetId,
    label: nextLabel,
    apiKey: finalKey,
    status: nextStatus,
    isPrimary: shouldBePrimary,
    todayDatePt: ptDate,
    todayCalls: nextTodayCalls,
    totalCalls: nextTotalCalls,
    cooldownUntil: nextCooldown,
    availableModelsCount: nextAvailCount,
    activeModel: nextActiveModel,
    lastCheckedAt: nextChecked,
    lastUsedAt: nextUsed,
    lastError: nextErr,
    createdAt,
  };
  const idx = arr.findIndex((a) => a.id === targetId);
  if (idx >= 0) arr[idx] = record;
  else arr.push(record);
  store.geminiAccounts = arr;
  saveJsonStore(store);
  return getGeminiAccountById(targetId, false);
}

export function recordGeminiAccountUsage(id, { modelUsed = '' } = {}) {
  const acc = getGeminiAccountById(id, true);
  if (!acc) return null;
  return upsertGeminiAccount({
    id: acc.id,
    label: acc.label,
    apiKey: acc.apiKey,
    status: 'active',
    cooldownUntil: 0,
    todayCalls: acc.todayCalls + 1,
    totalCalls: acc.totalCalls + 1,
    activeModel: modelUsed || acc.activeModel,
    lastUsedAt: Date.now(),
    lastError: '',
  });
}

export function markGeminiAccountRateLimited(id, { isDailyExhausted = false, isInvalidKey = false, cooldownMs = 65_000, errorMessage = '' } = {}) {
  const acc = getGeminiAccountById(id, true);
  if (!acc) return null;
  const now = Date.now();
  if (isInvalidKey) {
    return upsertGeminiAccount({
      id: acc.id,
      label: acc.label,
      apiKey: acc.apiKey,
      status: 'invalid',
      cooldownUntil: 0,
      lastCheckedAt: now,
      lastError: errorMessage || 'API Key không hợp lệ hoặc đã bị thu hồi.',
    });
  }
  if (isDailyExhausted) {
    return upsertGeminiAccount({
      id: acc.id,
      label: acc.label,
      apiKey: acc.apiKey,
      status: 'quota_exhausted',
      cooldownUntil: 0,
      lastError: errorMessage || 'Đã chạm trần lượt miễn phí trong ngày (tự mở lại lúc 14h–15h chiều theo 00:00 PT).',
    });
  }
  return upsertGeminiAccount({
    id: acc.id,
    label: acc.label,
    apiKey: acc.apiKey,
    status: 'active',
    cooldownUntil: now + Math.max(15_000, Number(cooldownMs) || 65_000),
    lastError: errorMessage || 'Chạm giới hạn lượt/phút (RPM/TPM), tạm nghỉ ngắn rồi tự dùng lại.',
  });
}

export function setPrimaryGeminiAccount(id) {
  const acc = getGeminiAccountById(id, true);
  if (!acc) return null;
  return upsertGeminiAccount({
    ...acc,
    isPrimary: true,
    status: acc.status === 'paused' || acc.status === 'quota_exhausted' ? 'active' : acc.status,
    cooldownUntil: 0,
  });
}

export function deleteGeminiAccount(id) {
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM gemini_accounts WHERE id = ?`).run(id);
  } else {
    const store = loadJsonStore();
    store.geminiAccounts = (store.geminiAccounts || []).filter((a) => a.id !== id);
    saveJsonStore(store);
  }
  const rem = listGeminiAccounts({ includeRawKey: true });
  if (rem.length > 0 && !rem.some((a) => a.isPrimary)) {
    const nextPri = rem.find((a) => a.status === 'active') || rem[0];
    setPrimaryGeminiAccount(nextPri.id);
  }
  return listGeminiAccounts({ includeRawKey: false });
}

// ============================================================================
// Independent YouTube Research History (Brotli Compressed • Max 2,000 Sessions)
// ============================================================================

export const MAX_YOUTUBE_HISTORY = 2000;

export function listYouTubeHistory(limit = 500) {
  const cap = Math.min(MAX_YOUTUBE_HISTORY, Math.max(20, Number(limit) || 500));
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(
        `SELECT id, mode, query_label, meta_json, item_count, created_at
         FROM youtube_history
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(cap);
    return rows.map((r) => {
      let meta = {};
      try {
        meta = JSON.parse(r.meta_json || '{}');
      } catch {}
      return {
        id: r.id,
        mode: r.mode || 'expand',
        queryLabel: r.query_label || '',
        meta,
        itemCount: Number(r.item_count || 0),
        createdAt: Number(r.created_at || 0),
      };
    });
  }
  const store = loadJsonStore();
  return (store.youtubeHistory || [])
    .slice(0, cap)
    .map(({ payload, payloadPacked, ...summary }) => summary);
}

export function getYouTubeHistoryEntry(id) {
  if (!id) return null;
  if (sqliteDb) {
    const r = sqliteDb.prepare(`SELECT * FROM youtube_history WHERE id = ?`).get(id);
    if (!r) return null;
    let meta = {};
    try {
      meta = JSON.parse(r.meta_json || '{}');
    } catch {}
    return {
      id: r.id,
      mode: r.mode || 'expand',
      queryLabel: r.query_label || '',
      meta,
      itemCount: Number(r.item_count || 0),
      payload: unpackPayloadFromSqlite(r.payload_blob, r.payload_json, null),
      createdAt: Number(r.created_at || 0),
    };
  }
  const store = loadJsonStore();
  const hit = (store.youtubeHistory || []).find((h) => h.id === id);
  if (!hit) return null;
  const { payloadPacked, ...rest } = hit;
  return {
    ...rest,
    payload: payloadPacked ? unpackPayloadFromJsonStore(payloadPacked, null) : hit.payload || null,
  };
}

export function saveYouTubeHistoryEntry({
  mode = 'expand',
  queryLabel = '',
  meta = {},
  itemCount = 0,
  payload = null,
} = {}) {
  const now = Date.now();
  const id = `yth_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cleanMode = ['expand', 'bulk_list', 'channel_outlier', 'ads_transparency'].includes(mode) ? mode : 'expand';
  const cleanLabel = String(queryLabel || 'Phiên YouTube').trim().slice(0, 140);
  const count = Number(itemCount || 0);

  if (sqliteDb) {
    const packed = packPayloadForSqlite(payload);
    sqliteDb.runWriteTransaction(() => {
      sqliteDb
        .prepare(
          `INSERT INTO youtube_history (id, mode, query_label, meta_json, item_count, payload_json, payload_blob, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, cleanMode, cleanLabel, JSON.stringify(meta || {}), count, packed.text, packed.blob, now);

      sqliteDb
        .prepare(
          `DELETE FROM youtube_history WHERE id NOT IN (
             SELECT id FROM youtube_history ORDER BY created_at DESC LIMIT ?
           )`
        )
        .run(MAX_YOUTUBE_HISTORY);
    });
    return {
      id,
      mode: cleanMode,
      queryLabel: cleanLabel,
      meta: meta || {},
      itemCount: count,
      createdAt: now,
    };
  }

  const store = loadJsonStore();
  const arr = Array.isArray(store.youtubeHistory) ? store.youtubeHistory : [];
  arr.unshift({
    id,
    mode: cleanMode,
    queryLabel: cleanLabel,
    meta: meta || {},
    itemCount: count,
    payloadPacked: packPayloadForJsonStore(payload),
    createdAt: now,
  });
  store.youtubeHistory = arr.slice(0, MAX_YOUTUBE_HISTORY);
  saveJsonStore(store);
  return {
    id,
    mode: cleanMode,
    queryLabel: cleanLabel,
    meta: meta || {},
    itemCount: count,
    createdAt: now,
  };
}

export function findMatchingYouTubeHistoryEntry(mode = 'ads_transparency', querySig = '', maxAgeMs = 30 * 86_400_000) {
  const cleanSig = String(querySig || '').trim();
  if (!cleanSig) return null;
  const cutoff = Number.isFinite(maxAgeMs) ? Date.now() - maxAgeMs : 0;
  const list = listYouTubeHistory(500);
  for (const h of list) {
    if (h.mode !== mode) continue;
    if (cutoff > 0 && Number(h.createdAt || 0) < cutoff) continue;
    if (String(h.meta?.querySig || '').trim() === cleanSig) {
      return getYouTubeHistoryEntry(h.id);
    }
  }
  return null;
}

export function updateYouTubeHistoryPayload(id, payload, { itemCount, meta, queryLabel, createdAt } = {}) {
  if (!id || !payload) return false;
  if (sqliteDb) {
    const packed = packPayloadForSqlite(payload);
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
    args.push(id);
    const res = sqliteDb.prepare(`UPDATE youtube_history SET ${sets.join(', ')} WHERE id = ?`).run(...args);
    return Number(res?.changes || 0) > 0;
  }
  const store = loadJsonStore();
  const idx = (store.youtubeHistory || []).findIndex((h) => h.id === id);
  if (idx < 0) return false;
  store.youtubeHistory[idx].payloadPacked = packPayloadForJsonStore(payload);
  if (itemCount !== undefined) store.youtubeHistory[idx].itemCount = Number(itemCount || 0);
  if (meta !== undefined) store.youtubeHistory[idx].meta = meta || {};
  if (queryLabel !== undefined && String(queryLabel).trim()) {
    store.youtubeHistory[idx].queryLabel = String(queryLabel).trim().slice(0, 140);
  }
  if (createdAt !== undefined && Number(createdAt) > 0) store.youtubeHistory[idx].createdAt = Number(createdAt);
  saveJsonStore(store);
  return true;
}

export function deleteYouTubeHistoryEntry(id) {
  if (!id) return listYouTubeHistory();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM youtube_history WHERE id = ?`).run(id);
    return listYouTubeHistory();
  }
  const store = loadJsonStore();
  store.youtubeHistory = (store.youtubeHistory || []).filter((h) => h.id !== id);
  saveJsonStore(store);
  return listYouTubeHistory();
}

export function clearYouTubeHistory(mode = 'all') {
  const cleanMode = ['expand', 'bulk_list', 'channel_outlier', 'ads_transparency'].includes(mode) ? mode : 'all';
  if (sqliteDb) {
    if (cleanMode === 'all') {
      sqliteDb.prepare(`DELETE FROM youtube_history`).run();
    } else {
      sqliteDb.prepare(`DELETE FROM youtube_history WHERE mode = ?`).run(cleanMode);
    }
    return listYouTubeHistory();
  }
  const store = loadJsonStore();
  store.youtubeHistory =
    cleanMode === 'all' ? [] : (store.youtubeHistory || []).filter((h) => h.mode !== cleanMode);
  saveJsonStore(store);
  return listYouTubeHistory();
}

// ============================================================================
// Multi-Account YouTube Data API v3 Key Pool & Exact Daily Unit Ledger (PT Reset)
// ============================================================================

export function getYouTubePtDateKey(ts = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts - 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

function maskYouTubePoolKey(key = '') {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 5)}••••••••${s.slice(-4)}`;
}

function mapYouTubeAccountRow(row, includeKey = false, todayPt = getYouTubePtDateKey()) {
  if (!row) return null;
  const rawDate = row.today_date_pt ?? row.todayDatePt ?? '';
  const isNewDay = Boolean(rawDate && rawDate !== todayPt);
  const dailyLimit = Math.max(100, Number(row.daily_limit ?? row.dailyLimit ?? 10000));
  const todayUnits = isNewDay ? 0 : Math.max(0, Number(row.today_units ?? row.todayUnits ?? 0));
  let status = row.status || 'active';
  if (isNewDay && status === 'quota_exhausted') {
    status = 'active';
  }
  const remainingUnits = status === 'paused' || status === 'invalid' ? 0 : Math.max(0, dailyLimit - todayUnits);
  const apiKeyRaw = String(row.api_key ?? row.apiKey ?? '').trim();

  const mapped = {
    id: row.id,
    label: row.label || 'YouTube API Key',
    apiKeyMasked: maskYouTubePoolKey(apiKeyRaw),
    dailyLimit,
    todayDatePt: todayPt,
    todayUnits,
    remainingUnits,
    usedPct: dailyLimit > 0 ? Math.min(100, Math.round((todayUnits / dailyLimit) * 1000) / 10) : 0,
    totalUnits: Math.max(0, Number(row.total_units ?? row.totalUnits ?? 0)),
    status,
    isPrimary: Boolean(row.is_primary ?? row.isPrimary ?? 0),
    lastCheckedAt: Number(row.last_checked_at ?? row.lastCheckedAt ?? 0),
    lastUsedAt: Number(row.last_used_at ?? row.lastUsedAt ?? 0),
    lastError: isNewDay && status === 'active' ? '' : (row.last_error ?? row.lastError ?? ''),
    createdAt: Number(row.created_at ?? row.createdAt ?? 0),
  };
  if (includeKey) mapped.apiKey = apiKeyRaw;
  return mapped;
}

export function listYouTubeAccounts({ includeKeys = false } = {}) {
  const todayPt = getYouTubePtDateKey();
  if (sqliteDb) {
    // Auto-reset exhausted keys on new Pacific Time day
    try {
      sqliteDb
        .prepare(
          `UPDATE youtube_accounts
           SET today_units = 0,
               today_date_pt = ?,
               status = CASE WHEN status = 'quota_exhausted' THEN 'active' ELSE status END,
               last_error = CASE WHEN status = 'quota_exhausted' THEN '' ELSE last_error END
           WHERE today_date_pt != '' AND today_date_pt != ?`
        )
        .run(todayPt, todayPt);
    } catch {}

    const rows = sqliteDb
      .prepare(`SELECT * FROM youtube_accounts ORDER BY is_primary DESC, created_at ASC`)
      .all();
    return rows.map((r) => mapYouTubeAccountRow(r, includeKeys, todayPt));
  }

  const store = loadJsonStore();
  let changed = false;
  for (const a of store.youtubeAccounts || []) {
    if (a.todayDatePt && a.todayDatePt !== todayPt) {
      a.todayUnits = 0;
      a.todayDatePt = todayPt;
      if (a.status === 'quota_exhausted') {
        a.status = 'active';
        a.lastError = '';
      }
      changed = true;
    }
  }
  if (changed) saveJsonStore(store);
  return (store.youtubeAccounts || [])
    .slice()
    .sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)) || (a.createdAt || 0) - (b.createdAt || 0))
    .map((r) => mapYouTubeAccountRow(r, includeKeys, todayPt));
}

export function getYouTubeAccountById(id, includeKey = false) {
  if (!id) return null;
  const todayPt = getYouTubePtDateKey();
  if (sqliteDb) {
    const r = sqliteDb.prepare(`SELECT * FROM youtube_accounts WHERE id = ?`).get(id);
    return mapYouTubeAccountRow(r, includeKey, todayPt);
  }
  const store = loadJsonStore();
  const hit = (store.youtubeAccounts || []).find((a) => a.id === id);
  return mapYouTubeAccountRow(hit, includeKey, todayPt);
}

export function upsertYouTubeAccount({
  id = '',
  label = '',
  apiKey = '',
  dailyLimit,
  todayUnits,
  status,
  isPrimary,
  lastCheckedAt,
  lastError,
  resetQuota = false,
} = {}) {
  const now = Date.now();
  const todayPt = getYouTubePtDateKey(now);
  const cleanKey = String(apiKey || '').trim();

  const existingAll = listYouTubeAccounts({ includeKeys: true });
  let existing = id ? existingAll.find((a) => a.id === id) : null;
  if (!existing && cleanKey) {
    existing = existingAll.find((a) => a.apiKey === cleanKey) || null;
  }

  const finalId = existing?.id || id || `ytk_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const finalKey = cleanKey || existing?.apiKey || '';
  if (!finalKey) throw new Error('Thiếu mã YOUTUBE_API_KEY.');

  const finalLabel = String(label || existing?.label || `YouTube Project #${existingAll.length + 1}`).trim().slice(0, 70);
  const finalLimit = Math.max(100, Number(dailyLimit ?? existing?.dailyLimit ?? 10000) || 10000);
  const finalTodayUnits = resetQuota
    ? 0
    : todayUnits !== undefined
      ? Math.max(0, Number(todayUnits || 0))
      : existing?.todayUnits || 0;
  const finalTotalUnits = existing?.totalUnits || 0;
  const finalStatus = resetQuota
    ? 'active'
    : status || existing?.status || 'active';
  const finalPrimary =
    isPrimary !== undefined ? Boolean(isPrimary) : existing ? Boolean(existing.isPrimary) : existingAll.length === 0;
  const finalChecked = lastCheckedAt !== undefined ? Number(lastCheckedAt) : existing?.lastCheckedAt || 0;
  const finalUsed = existing?.lastUsedAt || 0;
  const finalErr = resetQuota ? '' : lastError !== undefined ? String(lastError || '') : existing?.lastError || '';
  const createdAt = existing?.createdAt || now;

  if (sqliteDb) {
    sqliteDb.runWriteTransaction(() => {
      if (finalPrimary) {
        sqliteDb.prepare(`UPDATE youtube_accounts SET is_primary = 0`).run();
      }
      sqliteDb
        .prepare(
          `INSERT INTO youtube_accounts
             (id, label, api_key, daily_limit, today_date_pt, today_units, total_units, status, is_primary, last_checked_at, last_used_at, last_error, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             label = excluded.label,
             api_key = excluded.api_key,
             daily_limit = excluded.daily_limit,
             today_date_pt = excluded.today_date_pt,
             today_units = excluded.today_units,
             status = excluded.status,
             is_primary = excluded.is_primary,
             last_checked_at = excluded.last_checked_at,
             last_error = excluded.last_error`
        )
        .run(
          finalId,
          finalLabel,
          finalKey,
          finalLimit,
          todayPt,
          finalTodayUnits,
          finalTotalUnits,
          finalStatus,
          finalPrimary ? 1 : 0,
          finalChecked,
          finalUsed,
          finalErr,
          createdAt
        );
    });
    return getYouTubeAccountById(finalId, false);
  }

  const store = loadJsonStore();
  if (!Array.isArray(store.youtubeAccounts)) store.youtubeAccounts = [];
  if (finalPrimary) store.youtubeAccounts.forEach((a) => (a.isPrimary = false));
  const rec = {
    id: finalId,
    label: finalLabel,
    apiKey: finalKey,
    dailyLimit: finalLimit,
    todayDatePt: todayPt,
    todayUnits: finalTodayUnits,
    totalUnits: finalTotalUnits,
    status: finalStatus,
    isPrimary: finalPrimary,
    lastCheckedAt: finalChecked,
    lastUsedAt: finalUsed,
    lastError: finalErr,
    createdAt,
  };
  const idx = store.youtubeAccounts.findIndex((a) => a.id === finalId);
  if (idx >= 0) store.youtubeAccounts[idx] = rec;
  else store.youtubeAccounts.push(rec);
  saveJsonStore(store);
  return mapYouTubeAccountRow(rec, false, todayPt);
}

export function setPrimaryYouTubeAccount(id) {
  if (!id) return listYouTubeAccounts();
  if (sqliteDb) {
    sqliteDb.runWriteTransaction(() => {
      sqliteDb.prepare(`UPDATE youtube_accounts SET is_primary = 0`).run();
      sqliteDb.prepare(`UPDATE youtube_accounts SET is_primary = 1 WHERE id = ?`).run(id);
    });
    return listYouTubeAccounts();
  }
  const store = loadJsonStore();
  for (const a of store.youtubeAccounts || []) {
    a.isPrimary = a.id === id;
  }
  saveJsonStore(store);
  return listYouTubeAccounts();
}

export function deleteYouTubeAccount(id) {
  if (!id) return listYouTubeAccounts();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM youtube_accounts WHERE id = ?`).run(id);
    const rem = listYouTubeAccounts();
    if (rem.length > 0 && !rem.some((a) => a.isPrimary)) {
      setPrimaryYouTubeAccount(rem[0].id);
    }
    return listYouTubeAccounts();
  }
  const store = loadJsonStore();
  store.youtubeAccounts = (store.youtubeAccounts || []).filter((a) => a.id !== id);
  if (store.youtubeAccounts.length > 0 && !store.youtubeAccounts.some((a) => a.isPrimary)) {
    store.youtubeAccounts[0].isPrimary = true;
  }
  saveJsonStore(store);
  return listYouTubeAccounts();
}

export function recordYouTubeAccountUsage(id, unitsCost = 1) {
  const cost = Math.max(0, Math.round(Number(unitsCost || 0)));
  if (!id || cost <= 0) return;
  const now = Date.now();
  const todayPt = getYouTubePtDateKey(now);
  if (sqliteDb) {
    const row = sqliteDb.prepare(`SELECT daily_limit, today_date_pt, today_units, status FROM youtube_accounts WHERE id = ?`).get(id);
    if (!row) return;
    const prevUnits = row.today_date_pt === todayPt ? Number(row.today_units || 0) : 0;
    const nextUnits = prevUnits + cost;
    const limit = Math.max(100, Number(row.daily_limit || 10000));
    const nextStatus = row.status === 'active' && nextUnits >= limit ? 'quota_exhausted' : row.status;
    sqliteDb
      .prepare(
        `UPDATE youtube_accounts
         SET today_date_pt = ?, today_units = ?, total_units = total_units + ?, status = ?, last_used_at = ?
         WHERE id = ?`
      )
      .run(todayPt, nextUnits, cost, nextStatus, now, id);
    return;
  }
  const store = loadJsonStore();
  const hit = (store.youtubeAccounts || []).find((a) => a.id === id);
  if (!hit) return;
  const prevUnits = hit.todayDatePt === todayPt ? Number(hit.todayUnits || 0) : 0;
  hit.todayDatePt = todayPt;
  hit.todayUnits = prevUnits + cost;
  hit.totalUnits = Number(hit.totalUnits || 0) + cost;
  hit.lastUsedAt = now;
  if (hit.status === 'active' && hit.todayUnits >= Number(hit.dailyLimit || 10000)) {
    hit.status = 'quota_exhausted';
  }
  saveJsonStore(store);
}

export function markYouTubeAccountQuotaExhausted(id, errorMsg = '') {
  if (!id) return;
  const now = Date.now();
  const todayPt = getYouTubePtDateKey(now);
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `UPDATE youtube_accounts
         SET status = 'quota_exhausted', today_date_pt = ?, today_units = daily_limit, last_error = ?, last_used_at = ?
         WHERE id = ?`
      )
      .run(todayPt, String(errorMsg || 'Đã chạm hạn mức 10.000 units hôm nay (PT)').slice(0, 260), now, id);
    return;
  }
  const store = loadJsonStore();
  const hit = (store.youtubeAccounts || []).find((a) => a.id === id);
  if (hit) {
    hit.status = 'quota_exhausted';
    hit.todayDatePt = todayPt;
    hit.todayUnits = Number(hit.dailyLimit || 10000);
    hit.lastError = String(errorMsg || '').slice(0, 260);
    hit.lastUsedAt = now;
    saveJsonStore(store);
  }
}

export function markYouTubeAccountInvalid(id, errorMsg = '') {
  if (!id) return;
  const now = Date.now();
  if (sqliteDb) {
    sqliteDb
      .prepare(`UPDATE youtube_accounts SET status = 'invalid', last_error = ?, last_checked_at = ? WHERE id = ?`)
      .run(String(errorMsg || 'API Key không hợp lệ').slice(0, 260), now, id);
    return;
  }
  const store = loadJsonStore();
  const hit = (store.youtubeAccounts || []).find((a) => a.id === id);
  if (hit) {
    hit.status = 'invalid';
    hit.lastError = String(errorMsg || '').slice(0, 260);
    hit.lastCheckedAt = now;
    saveJsonStore(store);
  }
}

// ============================================================================
// Multi-Account SerpApi Key Pool (Google Ads Transparency Center — 250/month Free)
// ============================================================================

function maskSerpApiPoolKey(key = '') {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 10) return '••••••••';
  return `${s.slice(0, 6)}••••••••${s.slice(-4)}`;
}

function mapSerpApiAccountRow(row, includeKey = false) {
  if (!row) return null;
  const monthlyLimit = Math.max(1, Number(row.monthly_limit ?? row.monthlyLimit ?? 250));
  const thisMonthUsage = Math.max(0, Number(row.this_month_usage ?? row.thisMonthUsage ?? 0));
  const status = row.status || 'active';
  const rawRemaining = Number(row.remaining_searches ?? row.remainingSearches ?? Math.max(0, monthlyLimit - thisMonthUsage));
  const remainingSearches = status === 'paused' || status === 'invalid' ? 0 : Math.max(0, rawRemaining);
  const apiKeyRaw = String(row.api_key ?? row.apiKey ?? '').trim();

  const mapped = {
    id: row.id,
    label: row.label || 'SerpApi Free',
    apiKeyMasked: maskSerpApiPoolKey(apiKeyRaw),
    planName: row.plan_name ?? row.planName ?? 'Free Plan',
    monthlyLimit,
    thisMonthUsage,
    remainingSearches,
    usedPct: monthlyLimit > 0 ? Math.min(100, Math.round((thisMonthUsage / monthlyLimit) * 1000) / 10) : 0,
    totalSearches: Math.max(0, Number(row.total_searches ?? row.totalSearches ?? 0)),
    status,
    isPrimary: Boolean(row.is_primary ?? row.isPrimary ?? 0),
    lastCheckedAt: Number(row.last_checked_at ?? row.lastCheckedAt ?? 0),
    lastUsedAt: Number(row.last_used_at ?? row.lastUsedAt ?? 0),
    lastError: row.last_error ?? row.lastError ?? '',
    createdAt: Number(row.created_at ?? row.createdAt ?? 0),
  };
  if (includeKey) mapped.apiKey = apiKeyRaw;
  return mapped;
}

export function listSerpApiAccounts({ includeKeys = false } = {}) {
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT * FROM serpapi_accounts ORDER BY is_primary DESC, created_at ASC`)
      .all();
    return rows.map((r) => mapSerpApiAccountRow(r, includeKeys));
  }
  const store = loadJsonStore();
  return (store.serpapiAccounts || [])
    .slice()
    .sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)) || (a.createdAt || 0) - (b.createdAt || 0))
    .map((r) => mapSerpApiAccountRow(r, includeKeys));
}

export function getSerpApiAccountById(id, includeKey = false) {
  if (!id) return null;
  if (sqliteDb) {
    const r = sqliteDb.prepare(`SELECT * FROM serpapi_accounts WHERE id = ?`).get(id);
    return mapSerpApiAccountRow(r, includeKey);
  }
  const store = loadJsonStore();
  const hit = (store.serpapiAccounts || []).find((a) => a.id === id);
  return mapSerpApiAccountRow(hit, includeKey);
}

export function upsertSerpApiAccount({
  id = '',
  label = '',
  apiKey = '',
  planName,
  monthlyLimit,
  thisMonthUsage,
  remainingSearches,
  status,
  isPrimary,
  lastCheckedAt,
  lastError,
} = {}) {
  const now = Date.now();
  const cleanKey = String(apiKey || '').trim();
  const existingAll = listSerpApiAccounts({ includeKeys: true });
  let existing = id ? existingAll.find((a) => a.id === id) : null;
  if (!existing && cleanKey) {
    existing = existingAll.find((a) => a.apiKey === cleanKey) || null;
  }

  const finalId = existing?.id || id || `srpa_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const finalKey = cleanKey || existing?.apiKey || '';
  if (!finalKey) throw new Error('Thiếu mã SERPAPI_API_KEY.');

  const finalLabel = String(label || existing?.label || `SerpApi #${existingAll.length + 1}`).trim().slice(0, 70);
  const finalPlan = String(planName || existing?.planName || 'Free Plan').trim().slice(0, 60);
  const finalLimit = Math.max(1, Number(monthlyLimit ?? existing?.monthlyLimit ?? 250) || 250);
  const finalUsage =
    thisMonthUsage !== undefined ? Math.max(0, Number(thisMonthUsage || 0)) : existing?.thisMonthUsage || 0;
  const finalRem =
    remainingSearches !== undefined
      ? Math.max(0, Number(remainingSearches || 0))
      : existing
        ? existing.remainingSearches
        : Math.max(0, finalLimit - finalUsage);
  const finalTotal = existing?.totalSearches || 0;
  const finalStatus = status || existing?.status || (finalRem > 0 ? 'active' : 'quota_exhausted');
  const finalPrimary =
    isPrimary !== undefined ? Boolean(isPrimary) : existing ? Boolean(existing.isPrimary) : existingAll.length === 0;
  const finalChecked = lastCheckedAt !== undefined ? Number(lastCheckedAt) : existing?.lastCheckedAt || 0;
  const finalUsed = existing?.lastUsedAt || 0;
  const finalErr = lastError !== undefined ? String(lastError || '') : existing?.lastError || '';
  const createdAt = existing?.createdAt || now;

  if (sqliteDb) {
    sqliteDb.runWriteTransaction(() => {
      if (finalPrimary) {
        sqliteDb.prepare(`UPDATE serpapi_accounts SET is_primary = 0`).run();
      }
      sqliteDb
        .prepare(
          `INSERT INTO serpapi_accounts
             (id, label, api_key, plan_name, monthly_limit, this_month_usage, remaining_searches, total_searches, status, is_primary, last_checked_at, last_used_at, last_error, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             label = excluded.label,
             api_key = excluded.api_key,
             plan_name = excluded.plan_name,
             monthly_limit = excluded.monthly_limit,
             this_month_usage = excluded.this_month_usage,
             remaining_searches = excluded.remaining_searches,
             status = excluded.status,
             is_primary = excluded.is_primary,
             last_checked_at = excluded.last_checked_at,
             last_error = excluded.last_error`
        )
        .run(
          finalId,
          finalLabel,
          finalKey,
          finalPlan,
          finalLimit,
          finalUsage,
          finalRem,
          finalTotal,
          finalStatus,
          finalPrimary ? 1 : 0,
          finalChecked,
          finalUsed,
          finalErr,
          createdAt
        );
    });
    return getSerpApiAccountById(finalId, false);
  }

  const store = loadJsonStore();
  if (!Array.isArray(store.serpapiAccounts)) store.serpapiAccounts = [];
  if (finalPrimary) store.serpapiAccounts.forEach((a) => (a.isPrimary = false));
  const rec = {
    id: finalId,
    label: finalLabel,
    apiKey: finalKey,
    planName: finalPlan,
    monthlyLimit: finalLimit,
    thisMonthUsage: finalUsage,
    remainingSearches: finalRem,
    totalSearches: finalTotal,
    status: finalStatus,
    isPrimary: finalPrimary,
    lastCheckedAt: finalChecked,
    lastUsedAt: finalUsed,
    lastError: finalErr,
    createdAt,
  };
  const idx = store.serpapiAccounts.findIndex((a) => a.id === finalId);
  if (idx >= 0) store.serpapiAccounts[idx] = rec;
  else store.serpapiAccounts.push(rec);
  saveJsonStore(store);
  return mapSerpApiAccountRow(rec, false);
}

export function setPrimarySerpApiAccount(id) {
  if (!id) return listSerpApiAccounts();
  if (sqliteDb) {
    sqliteDb.runWriteTransaction(() => {
      sqliteDb.prepare(`UPDATE serpapi_accounts SET is_primary = 0`).run();
      sqliteDb.prepare(`UPDATE serpapi_accounts SET is_primary = 1 WHERE id = ?`).run(id);
    });
    return listSerpApiAccounts();
  }
  const store = loadJsonStore();
  for (const a of store.serpapiAccounts || []) {
    a.isPrimary = a.id === id;
  }
  saveJsonStore(store);
  return listSerpApiAccounts();
}

export function deleteSerpApiAccount(id) {
  if (!id) return listSerpApiAccounts();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM serpapi_accounts WHERE id = ?`).run(id);
    const rem = listSerpApiAccounts();
    if (rem.length > 0 && !rem.some((a) => a.isPrimary)) {
      setPrimarySerpApiAccount(rem[0].id);
    }
    return listSerpApiAccounts();
  }
  const store = loadJsonStore();
  store.serpapiAccounts = (store.serpapiAccounts || []).filter((a) => a.id !== id);
  if (store.serpapiAccounts.length > 0 && !store.serpapiAccounts.some((a) => a.isPrimary)) {
    store.serpapiAccounts[0].isPrimary = true;
  }
  saveJsonStore(store);
  return listSerpApiAccounts();
}

export function recordSerpApiAccountUsage(id, searchesCost = 1) {
  const cost = Math.max(0, Math.round(Number(searchesCost || 0)));
  if (!id || cost <= 0) return;
  const now = Date.now();
  if (sqliteDb) {
    const row = sqliteDb
      .prepare(`SELECT this_month_usage, remaining_searches, status FROM serpapi_accounts WHERE id = ?`)
      .get(id);
    if (!row) return;
    const nextUsage = Math.max(0, Number(row.this_month_usage || 0)) + cost;
    const nextRem = Math.max(0, Number(row.remaining_searches || 0) - cost);
    const nextStatus = row.status === 'active' && nextRem <= 0 ? 'quota_exhausted' : row.status;
    sqliteDb
      .prepare(
        `UPDATE serpapi_accounts
         SET this_month_usage = ?, remaining_searches = ?, total_searches = total_searches + ?, status = ?, last_used_at = ?
         WHERE id = ?`
      )
      .run(nextUsage, nextRem, cost, nextStatus, now, id);
    return;
  }
  const store = loadJsonStore();
  const hit = (store.serpapiAccounts || []).find((a) => a.id === id);
  if (!hit) return;
  hit.thisMonthUsage = Math.max(0, Number(hit.thisMonthUsage || 0)) + cost;
  hit.remainingSearches = Math.max(0, Number(hit.remainingSearches || 0) - cost);
  hit.totalSearches = Math.max(0, Number(hit.totalSearches || 0)) + cost;
  hit.lastUsedAt = now;
  if (hit.status === 'active' && hit.remainingSearches <= 0) {
    hit.status = 'quota_exhausted';
  }
  saveJsonStore(store);
}

export function markSerpApiAccountQuotaExhausted(id, errorMsg = '') {
  if (!id) return;
  const now = Date.now();
  if (sqliteDb) {
    sqliteDb
      .prepare(
        `UPDATE serpapi_accounts
         SET status = 'quota_exhausted', remaining_searches = 0, last_error = ?, last_used_at = ?
         WHERE id = ?`
      )
      .run(String(errorMsg || 'Đã hết lượt tháng này trên SerpApi').slice(0, 260), now, id);
    return;
  }
  const store = loadJsonStore();
  const hit = (store.serpapiAccounts || []).find((a) => a.id === id);
  if (hit) {
    hit.status = 'quota_exhausted';
    hit.remainingSearches = 0;
    hit.lastError = String(errorMsg || '').slice(0, 260);
    hit.lastUsedAt = now;
    saveJsonStore(store);
  }
}

export function markSerpApiAccountInvalid(id, errorMsg = '') {
  if (!id) return;
  const now = Date.now();
  if (sqliteDb) {
    sqliteDb
      .prepare(`UPDATE serpapi_accounts SET status = 'invalid', last_error = ?, last_checked_at = ? WHERE id = ?`)
      .run(String(errorMsg || 'SerpApi API Key không hợp lệ').slice(0, 260), now, id);
    return;
  }
  const store = loadJsonStore();
  const hit = (store.serpapiAccounts || []).find((a) => a.id === id);
  if (hit) {
    hit.status = 'invalid';
    hit.lastError = String(errorMsg || '').slice(0, 260);
    hit.lastCheckedAt = now;
    saveJsonStore(store);
  }
}

// ============================================================================
// Team User Accounts & Permissions (Stored in Core DB for Cross-PC Portability)
// ============================================================================

function mapAppUserRow(row, includeHash = false) {
  if (!row) return null;
  let permissions = {};
  try {
    permissions =
      typeof row.permissions_json === 'string'
        ? JSON.parse(row.permissions_json || '{}')
        : row.permissions || {};
  } catch {
    permissions = {};
  }
  const out = {
    id: row.id,
    username: String(row.username || '').trim().toLowerCase(),
    displayName: row.display_name ?? row.displayName ?? row.username ?? '',
    role: row.role || 'seo',
    isActive: Boolean(row.is_active ?? row.isActive ?? 1),
    tokenVersion: Number(row.token_version ?? row.tokenVersion ?? 1),
    permissions,
    createdAt: Number(row.created_at ?? row.createdAt ?? 0),
    updatedAt: Number(row.updated_at ?? row.updatedAt ?? 0),
    lastLoginAt: Number(row.last_login_at ?? row.lastLoginAt ?? 0),
  };
  if (includeHash) {
    out.passwordHash = row.password_hash ?? row.passwordHash ?? '';
  }
  return out;
}

export function countAppUsers() {
  if (sqliteDb) {
    const r = sqliteDb.prepare(`SELECT COUNT(*) AS cnt FROM app_users`).get();
    return Number(r?.cnt || 0);
  }
  const store = loadJsonStore();
  return Array.isArray(store.appUsers) ? store.appUsers.length : 0;
}

export function listAppUsers() {
  if (sqliteDb) {
    const rows = sqliteDb
      .prepare(`SELECT * FROM app_users ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, created_at ASC`)
      .all();
    return rows.map((r) => mapAppUserRow(r, false));
  }
  const store = loadJsonStore();
  return (store.appUsers || []).map((r) => mapAppUserRow(r, false));
}

export function getAppUserById(id, { includeHash = false } = {}) {
  if (!id) return null;
  if (sqliteDb) {
    const row = sqliteDb.prepare(`SELECT * FROM app_users WHERE id = ?`).get(id);
    return mapAppUserRow(row, includeHash);
  }
  const store = loadJsonStore();
  const hit = (store.appUsers || []).find((u) => u.id === id);
  return mapAppUserRow(hit, includeHash);
}

export function getAppUserByUsername(username, { includeHash = false } = {}) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return null;
  if (sqliteDb) {
    const row = sqliteDb.prepare(`SELECT * FROM app_users WHERE username = ?`).get(clean);
    return mapAppUserRow(row, includeHash);
  }
  const store = loadJsonStore();
  const hit = (store.appUsers || []).find((u) => String(u.username || '').toLowerCase() === clean);
  return mapAppUserRow(hit, includeHash);
}

export function createAppUser({
  username,
  displayName = '',
  role = 'seo',
  passwordHash,
  isActive = true,
  permissions = {},
} = {}) {
  const cleanUser = String(username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  if (!cleanUser || cleanUser.length < 3 || cleanUser.length > 32) {
    throw new Error('Tên đăng nhập phải dài 3–32 ký tự (chỉ gồm chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới).');
  }
  if (cleanUser === 'local_admin') {
    throw new Error('Tên đăng nhập này được hệ thống dành riêng.');
  }
  if (!passwordHash) {
    throw new Error('Thiếu mật khẩu hợp lệ cho tài khoản mới.');
  }
  const existing = getAppUserByUsername(cleanUser);
  if (existing) {
    throw new Error(`Tên đăng nhập "${cleanUser}" đã tồn tại.`);
  }

  const now = Date.now();
  const id = `usr_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cleanRole = ['admin', 'seo', 'content', 'custom'].includes(role) ? role : 'seo';
  const cleanDisplay = String(displayName || cleanUser).trim().slice(0, 60) || cleanUser;
  const activeFlag = isActive ? 1 : 0;
  const permJson = JSON.stringify(permissions || {});

  if (sqliteDb) {
    sqliteDb
      .prepare(
        `INSERT INTO app_users (id, username, display_name, role, password_hash, is_active, token_version, permissions_json, created_at, updated_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0)`
      )
      .run(id, cleanUser, cleanDisplay, cleanRole, passwordHash, activeFlag, permJson, now, now);
    return getAppUserById(id, { includeHash: false });
  }

  const store = loadJsonStore();
  if (!Array.isArray(store.appUsers)) store.appUsers = [];
  const rec = {
    id,
    username: cleanUser,
    displayName: cleanDisplay,
    role: cleanRole,
    passwordHash,
    isActive: Boolean(isActive),
    tokenVersion: 1,
    permissions: permissions || {},
    createdAt: now,
    updatedAt: now,
    lastLoginAt: 0,
  };
  store.appUsers.push(rec);
  saveJsonStore(store);
  return mapAppUserRow(rec, false);
}

export function updateAppUser(id, updates = {}) {
  const existing = getAppUserById(id, { includeHash: true });
  if (!existing) throw new Error('Không tìm thấy tài khoản cần cập nhật.');

  const now = Date.now();
  const nextDisplay =
    updates.displayName !== undefined
      ? String(updates.displayName || existing.username).trim().slice(0, 60) || existing.username
      : existing.displayName;
  const nextRole =
    updates.role !== undefined && ['admin', 'seo', 'content', 'custom'].includes(updates.role)
      ? updates.role
      : existing.role;
  const nextActive = updates.isActive !== undefined ? Boolean(updates.isActive) : existing.isActive;
  const nextHash = updates.passwordHash ? String(updates.passwordHash) : existing.passwordHash;
  const nextPerms = updates.permissions !== undefined ? updates.permissions : existing.permissions;
  const bumpVersion = Boolean(updates.bumpTokenVersion || updates.passwordHash || updates.isActive === false);
  const nextTokenVersion = bumpVersion ? Number(existing.tokenVersion || 1) + 1 : Number(existing.tokenVersion || 1);

  if (sqliteDb) {
    sqliteDb
      .prepare(
        `UPDATE app_users
         SET display_name = ?, role = ?, password_hash = ?, is_active = ?, token_version = ?, permissions_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextDisplay,
        nextRole,
        nextHash,
        nextActive ? 1 : 0,
        nextTokenVersion,
        JSON.stringify(nextPerms || {}),
        now,
        id
      );
    return getAppUserById(id, { includeHash: false });
  }

  const store = loadJsonStore();
  const idx = (store.appUsers || []).findIndex((u) => u.id === id);
  if (idx >= 0) {
    store.appUsers[idx] = {
      ...store.appUsers[idx],
      displayName: nextDisplay,
      role: nextRole,
      passwordHash: nextHash,
      isActive: nextActive,
      tokenVersion: nextTokenVersion,
      permissions: nextPerms || {},
      updatedAt: now,
    };
    saveJsonStore(store);
  }
  return getAppUserById(id, { includeHash: false });
}

export function touchAppUserLastLogin(id) {
  if (!id) return;
  const now = Date.now();
  if (sqliteDb) {
    try {
      sqliteDb.prepare(`UPDATE app_users SET last_login_at = ? WHERE id = ?`).run(now, id);
    } catch {
      // non-fatal
    }
    return;
  }
  const store = loadJsonStore();
  const idx = (store.appUsers || []).findIndex((u) => u.id === id);
  if (idx >= 0) {
    store.appUsers[idx].lastLoginAt = now;
    saveJsonStore(store);
  }
}

export function deleteAppUser(id) {
  if (!id) return listAppUsers();
  if (sqliteDb) {
    sqliteDb.prepare(`DELETE FROM app_users WHERE id = ?`).run(id);
    return listAppUsers();
  }
  const store = loadJsonStore();
  store.appUsers = (store.appUsers || []).filter((u) => u.id !== id);
  saveJsonStore(store);
  return listAppUsers();
}

export function closeDatabase() {
  if (!sqliteDb) return;
  try {
    sqliteDb.close();
    sqliteDb = null;
  } catch {
    // ignore close errors on shutdown
  }
}

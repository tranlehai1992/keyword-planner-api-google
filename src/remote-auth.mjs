import crypto from 'node:crypto';
import { ROOT_DIR, readEnv } from './config.mjs';
import { normalizePublicAppUrl } from './providers/cloudflare-tunnel.mjs';
import { countAppUsers, getAppUserById, getAppUserByUsername, touchAppUserLastLogin } from './db.mjs';
import {
  createUserSession,
  getUserSessionByTokenHash,
  touchUserSession,
  deleteUserSessionByTokenHash,
  listTeamOAuthAccounts,
  getTeamOAuthAccountById,
} from './team-db.mjs';

const LEGACY_COOKIE_NAME = 'kp_remote_session';
const USER_COOKIE_NAME = 'kp_user_session';
const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

const loginAttempts = new Map();

// ============================================================================
// Password Hashing (Zero-dependency node:crypto.scryptSync + Random Salt)
// ============================================================================

export function hashPassword(plainPassword = '') {
  const pw = String(plainPassword || '');
  if (pw.length < 4) {
    throw new Error('Mật khẩu phải có ít nhất 4 ký tự.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword = '', storedHash = '') {
  const raw = String(storedHash || '');
  if (!raw.startsWith('scrypt$')) return false;
  const parts = raw.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex || expectedHex.length !== 128) return false;
  try {
    const derivedBuf = crypto.scryptSync(String(plainPassword || ''), salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

// ============================================================================
// Role Presets & Granular Per-Website Permission Normalizer
// ============================================================================

export const ROLE_PRESETS = {
  admin: {
    label: 'Admin (Toàn quyền)',
    permissions: {
      keywords: true,
      rankCheck: true,
      youtube: true,
      youtubeAnalytics: true,
      gsc: true,
      ga4: true,
      fullFunnel: true,
      projectsMode: 'edit',
      aiFeatures: true,
      canViewGa4Revenue: true,
      canExport: true,
      allowBypassCache: true,
      canConnectOwnResources: true,
      dailyRankLimit: -1,
      maxRankDepth: 100,
      dailyYtSerpLimit: -1,
      allowedGscSites: ['*'],
      allowedGa4Properties: ['*'],
      allowedYtChannels: ['*'],
      allowedProjectIds: ['*'],
    },
  },
  seo: {
    label: 'SEO Team (Nội bộ)',
    permissions: {
      keywords: true,
      rankCheck: true,
      youtube: true,
      youtubeAnalytics: false,
      gsc: true,
      ga4: true,
      fullFunnel: true,
      projectsMode: 'edit',
      aiFeatures: true,
      canViewGa4Revenue: false,
      canExport: true,
      allowBypassCache: false,
      canConnectOwnResources: true,
      dailyRankLimit: 100,
      maxRankDepth: 50,
      dailyYtSerpLimit: 15,
      allowedGscSites: [],
      allowedGa4Properties: [],
      allowedYtChannels: [],
      allowedProjectIds: ['*'],
    },
  },
  content: {
    label: 'Content / CTV (Chỉ Từ khóa)',
    permissions: {
      keywords: true,
      rankCheck: false,
      youtube: true,
      youtubeAnalytics: false,
      gsc: false,
      ga4: false,
      fullFunnel: false,
      projectsMode: 'none',
      aiFeatures: true,
      canViewGa4Revenue: false,
      canExport: true,
      allowBypassCache: false,
      canConnectOwnResources: false,
      dailyRankLimit: 0,
      maxRankDepth: 30,
      dailyYtSerpLimit: 5,
      allowedGscSites: [],
      allowedGa4Properties: [],
      allowedYtChannels: [],
      allowedProjectIds: [],
    },
  },
};

function cleanScopeArray(arr, fallback = []) {
  if (!Array.isArray(arr)) return Array.isArray(fallback) ? [...fallback] : [];
  const cleaned = Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean)));
  if (cleaned.includes('*')) return ['*'];
  return cleaned;
}

export function normalizeUserPermissions(role = 'seo', rawPerms = {}) {
  const cleanRole = ['admin', 'seo', 'content', 'custom'].includes(role) ? role : 'seo';
  if (cleanRole === 'admin') {
    return { ...ROLE_PRESETS.admin.permissions };
  }
  const base = ROLE_PRESETS[cleanRole]?.permissions || ROLE_PRESETS.seo.permissions;
  const src = rawPerms && typeof rawPerms === 'object' ? rawPerms : {};

  const projMode = ['none', 'view', 'edit'].includes(src.projectsMode) ? src.projectsMode : base.projectsMode;
  const maxDepthRaw = Number(src.maxRankDepth ?? base.maxRankDepth);
  const maxRankDepth = [30, 50, 100].includes(maxDepthRaw) ? maxDepthRaw : 50;
  const rankLimRaw = src.dailyRankLimit !== undefined ? Number(src.dailyRankLimit) : base.dailyRankLimit;
  const ytLimRaw = src.dailyYtSerpLimit !== undefined ? Number(src.dailyYtSerpLimit) : base.dailyYtSerpLimit;

  return {
    keywords: src.keywords !== undefined ? Boolean(src.keywords) : base.keywords,
    rankCheck: src.rankCheck !== undefined ? Boolean(src.rankCheck) : base.rankCheck,
    youtube: src.youtube !== undefined ? Boolean(src.youtube) : base.youtube,
    youtubeAnalytics: src.youtubeAnalytics !== undefined ? Boolean(src.youtubeAnalytics) : base.youtubeAnalytics,
    gsc: src.gsc !== undefined ? Boolean(src.gsc) : base.gsc,
    ga4: src.ga4 !== undefined ? Boolean(src.ga4) : base.ga4,
    fullFunnel: src.fullFunnel !== undefined ? Boolean(src.fullFunnel) : base.fullFunnel,
    projectsMode: projMode,
    aiFeatures: src.aiFeatures !== undefined ? Boolean(src.aiFeatures) : base.aiFeatures,
    canViewGa4Revenue: src.canViewGa4Revenue !== undefined ? Boolean(src.canViewGa4Revenue) : base.canViewGa4Revenue,
    canExport: src.canExport !== undefined ? Boolean(src.canExport) : base.canExport,
    allowBypassCache: src.allowBypassCache !== undefined ? Boolean(src.allowBypassCache) : base.allowBypassCache,
    canConnectOwnResources:
      src.canConnectOwnResources !== undefined ? Boolean(src.canConnectOwnResources) : Boolean(base.canConnectOwnResources),
    dailyRankLimit: Number.isFinite(rankLimRaw) ? (rankLimRaw < 0 ? -1 : Math.min(10000, Math.round(rankLimRaw))) : base.dailyRankLimit,
    maxRankDepth,
    dailyYtSerpLimit: Number.isFinite(ytLimRaw) ? (ytLimRaw < 0 ? -1 : Math.min(1000, Math.round(ytLimRaw))) : base.dailyYtSerpLimit,
    allowedGscSites: cleanScopeArray(src.allowedGscSites, base.allowedGscSites),
    allowedGa4Properties: cleanScopeArray(src.allowedGa4Properties, base.allowedGa4Properties),
    allowedYtChannels: cleanScopeArray(src.allowedYtChannels, base.allowedYtChannels),
    allowedProjectIds: cleanScopeArray(src.allowedProjectIds, base.allowedProjectIds),
  };
}

// ============================================================================
// Per-Website / Per-Asset Access Checks & Response Sanitizers
// ============================================================================

function normSiteKey(siteUrl = '') {
  return String(siteUrl || '').trim().toLowerCase().replace(/\/+$/, '');
}

function normPropId(propId = '') {
  return String(propId || '').trim().replace(/^properties\//i, '');
}

export function canUserSelfConnectService(ctx, service = '') {
  const svc = String(service || '').trim().toLowerCase();
  if (ctx?.isAdmin) return true;
  if (!['gsc', 'ga4', 'yt_analytics'].includes(svc)) return false;
  const perms = ctx?.user?.permissions;
  if (!perms || !perms.canConnectOwnResources) return false;
  if (svc === 'gsc') return Boolean(perms.gsc || perms.fullFunnel);
  if (svc === 'ga4') return Boolean(perms.ga4 || perms.fullFunnel);
  if (svc === 'yt_analytics') return Boolean(perms.youtubeAnalytics);
  return false;
}

function deriveOAuthStateSecret() {
  const env = readEnv();
  const seed = `${ROOT_DIR}|${env.GOOGLE_GSC_CLIENT_SECRET || ''}|${env.GOOGLE_CLIENT_SECRET || ''}|${env.APP_ACCESS_PASSWORD || 'kp-oauth'}`;
  return crypto.createHash('sha256').update(`kp-oauth-state-v1|${seed}`).digest();
}

export function signOAuthStatePayload(payloadObj = {}) {
  const body = {
    service: String(payloadObj.service || 'ads').trim().toLowerCase(),
    uid: String(payloadObj.uid || '').trim(),
    uname: String(payloadObj.uname || '').trim(),
    ts: Date.now(),
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', deriveOAuthStateSecret()).update(encoded).digest('base64url').slice(0, 24);
  return `v1.${encoded}.${sig}`;
}

export function verifyOAuthStatePayload(rawState = '') {
  const raw = String(rawState || '').trim();
  if (!raw) return null;
  if (raw.startsWith('v1.')) {
    const parts = raw.split('.');
    if (parts.length !== 3) return null;
    const [, encoded, sig] = parts;
    const expected = crypto.createHmac('sha256', deriveOAuthStateSecret()).update(encoded).digest('base64url').slice(0, 24);
    try {
      const a = Buffer.from(sig, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      const ageMs = Date.now() - Number(parsed?.ts || 0);
      if (ageMs < -60_000 || ageMs > 20 * 60 * 1000) return null;
      return {
        service: String(parsed?.service || 'ads').trim().toLowerCase(),
        uid: String(parsed?.uid || '').trim(),
        uname: String(parsed?.uname || '').trim(),
        signed: true,
      };
    } catch {
      return null;
    }
  }
  // Legacy plain JSON fallback (only allowed for Admin flows with empty uid)
  try {
    const parsed = JSON.parse(raw);
    return {
      service: String(parsed?.service || 'ads').trim().toLowerCase(),
      uid: '',
      uname: '',
      signed: false,
    };
  } catch {
    return null;
  }
}

export function isGscRequestAllowedForUser(ctx, siteUrl = '', accountId = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || (!perms.gsc && !perms.fullFunnel)) return false;
  const uid = String(ctx?.user?.id || '').trim();
  const cleanAccId = String(accountId || '').trim();
  const target = normSiteKey(siteUrl);

  if (cleanAccId.startsWith('toa_')) {
    const acc = getTeamOAuthAccountById(cleanAccId, { includeTokens: false });
    if (!acc || acc.service !== 'gsc' || acc.ownerUserId !== uid) return false;
    if (!target) return true;
    return (acc.resources || []).some((r) => normSiteKey(r.siteUrl) === target);
  }

  if (isSiteAllowedForUser(ctx, siteUrl)) return true;

  // Also allow if the site belongs to any of this user's own connected GSC accounts
  if (uid && target) {
    const ownAccs = listTeamOAuthAccounts('gsc', { ownerUserId: uid, includeTokens: false });
    if (ownAccs.some((a) => (a.resources || []).some((r) => normSiteKey(r.siteUrl) === target))) {
      return true;
    }
  }
  return false;
}

export function isGa4RequestAllowedForUser(ctx, propertyId = '', accountId = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || (!perms.ga4 && !perms.fullFunnel)) return false;
  const uid = String(ctx?.user?.id || '').trim();
  const cleanAccId = String(accountId || '').trim();
  const target = normPropId(propertyId);

  if (cleanAccId.startsWith('toa_')) {
    const acc = getTeamOAuthAccountById(cleanAccId, { includeTokens: false });
    if (!acc || acc.service !== 'ga4' || acc.ownerUserId !== uid) return false;
    if (!target) return true;
    return (acc.resources || []).some((r) => normPropId(r.propertyId) === target);
  }

  if (isGa4PropertyAllowedForUser(ctx, propertyId)) return true;

  if (uid && target) {
    const ownAccs = listTeamOAuthAccounts('ga4', { ownerUserId: uid, includeTokens: false });
    if (ownAccs.some((a) => (a.resources || []).some((r) => normPropId(r.propertyId) === target))) {
      return true;
    }
  }
  return false;
}

export function isYtRequestAllowedForUser(ctx, channelId = '', accountId = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || !perms.youtubeAnalytics) return false;
  const uid = String(ctx?.user?.id || '').trim();
  const cleanAccId = String(accountId || '').trim();
  const target = String(channelId || '').trim();

  if (cleanAccId.startsWith('toa_')) {
    const acc = getTeamOAuthAccountById(cleanAccId, { includeTokens: false });
    if (!acc || acc.service !== 'yt_analytics' || acc.ownerUserId !== uid) return false;
    if (!target || target === 'MINE') return true;
    return (acc.resources || []).some((r) => String(r.channelId || '').trim() === target);
  }

  if (isYtChannelAllowedForUser(ctx, channelId)) return true;

  if (uid && target && target !== 'MINE') {
    const ownAccs = listTeamOAuthAccounts('yt_analytics', { ownerUserId: uid, includeTokens: false });
    if (ownAccs.some((a) => (a.resources || []).some((r) => String(r.channelId || '').trim() === target))) {
      return true;
    }
  }
  return false;
}

export function isSiteAllowedForUser(ctx, siteUrl = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || (!perms.gsc && !perms.fullFunnel)) return false;
  const allowed = perms.allowedGscSites || [];
  if (allowed.includes('*')) return true;
  const target = normSiteKey(siteUrl);
  if (!target) return false;
  return allowed.some((s) => normSiteKey(s) === target);
}

export function isGa4PropertyAllowedForUser(ctx, propertyId = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || (!perms.ga4 && !perms.fullFunnel)) return false;
  const allowed = perms.allowedGa4Properties || [];
  if (allowed.includes('*')) return true;
  const target = normPropId(propertyId);
  if (!target) return false;
  return allowed.some((p) => normPropId(p) === target);
}

export function isYtChannelAllowedForUser(ctx, channelId = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || !perms.youtubeAnalytics) return false;
  const allowed = perms.allowedYtChannels || [];
  if (allowed.includes('*')) return true;
  const target = String(channelId || '').trim();
  if (!target) return false;
  return allowed.includes(target);
}

export function isProjectAllowedForUser(ctx, projectId = '') {
  if (ctx?.isAdmin) return true;
  const perms = ctx?.user?.permissions;
  if (!perms || perms.projectsMode === 'none') return false;
  const allowed = perms.allowedProjectIds || [];
  if (allowed.includes('*')) return true;
  return allowed.includes(String(projectId || '').trim());
}

export function sanitizeProvidersForUser(providers = {}, ctx = null) {
  if (!providers) return providers;
  if (ctx?.isAdmin) {
    const markAdmin = (svcObj) => {
      if (!svcObj) return svcObj;
      return {
        ...svcObj,
        canSelfConnect: true,
        accounts: (svcObj.accounts || []).map((a) => ({
          ...a,
          isTeamOwned: Boolean(a.isTeamOwned),
          isOwnAccount: !a.isTeamOwned,
        })),
      };
    };
    return {
      ...providers,
      gsc: markAdmin(providers.gsc),
      ga4: markAdmin(providers.ga4),
      youtubeAnalytics: markAdmin(providers.youtubeAnalytics),
    };
  }

  const uid = String(ctx?.user?.id || '').trim();
  const perms = ctx?.user?.permissions || {};
  const allowGsc = Boolean(perms.gsc || perms.fullFunnel);
  const allowGa4 = Boolean(perms.ga4 || perms.fullFunnel);
  const allowYtOwn = Boolean(perms.youtubeAnalytics);

  const filterGscAccounts = (gscObj) => {
    const canSelf = canUserSelfConnectService(ctx, 'gsc');
    if (!gscObj || !allowGsc) {
      return { hasClientCredentials: false, canSelfConnect: false, configured: false, accountCount: 0, totalSites: 0, primaryEmail: '', accounts: [] };
    }
    const accounts = [];
    let totalSites = 0;
    for (const acc of gscObj.accounts || []) {
      if (acc.isTeamOwned) {
        if (!uid || acc.ownerUserId !== uid) continue;
        const resources = Array.isArray(acc.resources) ? acc.resources : [];
        totalSites += resources.length;
        accounts.push({
          ...acc,
          isTeamOwned: true,
          isOwnAccount: true,
          resources,
        });
      } else {
        const resources = (acc.resources || []).filter((r) => isSiteAllowedForUser(ctx, r.siteUrl));
        if (resources.length === 0) continue;
        totalSites += resources.length;
        accounts.push({
          id: acc.id,
          service: 'gsc',
          email: 'Admin cấp quyền',
          isTeamOwned: false,
          isOwnAccount: false,
          isPrimary: acc.isPrimary,
          resources,
        });
      }
    }
    return {
      hasClientCredentials: Boolean(gscObj.hasClientCredentials),
      canSelfConnect: canSelf,
      configured: accounts.length > 0,
      accountCount: accounts.length,
      totalSites,
      primaryEmail: '',
      accounts,
    };
  };

  const filterGa4Accounts = (ga4Obj) => {
    const canSelf = canUserSelfConnectService(ctx, 'ga4');
    if (!ga4Obj || !allowGa4) {
      return { hasClientCredentials: false, canSelfConnect: false, configured: false, accountCount: 0, totalProperties: 0, primaryEmail: '', accounts: [] };
    }
    const accounts = [];
    let totalProperties = 0;
    for (const acc of ga4Obj.accounts || []) {
      if (acc.isTeamOwned) {
        if (!uid || acc.ownerUserId !== uid) continue;
        const resources = Array.isArray(acc.resources) ? acc.resources : [];
        totalProperties += resources.length;
        accounts.push({
          ...acc,
          isTeamOwned: true,
          isOwnAccount: true,
          resources,
        });
      } else {
        const resources = (acc.resources || []).filter((r) => isGa4PropertyAllowedForUser(ctx, r.propertyId));
        if (resources.length === 0) continue;
        totalProperties += resources.length;
        accounts.push({
          id: acc.id,
          service: 'ga4',
          email: 'Admin cấp quyền',
          isTeamOwned: false,
          isOwnAccount: false,
          isPrimary: acc.isPrimary,
          resources,
        });
      }
    }
    return {
      hasClientCredentials: Boolean(ga4Obj.hasClientCredentials),
      canSelfConnect: canSelf,
      configured: accounts.length > 0,
      accountCount: accounts.length,
      totalProperties,
      primaryEmail: '',
      accounts,
    };
  };

  const filterYtAccounts = (ytOwnObj) => {
    const canSelf = canUserSelfConnectService(ctx, 'yt_analytics');
    if (!ytOwnObj || !allowYtOwn) {
      return { hasClientCredentials: false, canSelfConnect: false, configured: false, accountCount: 0, totalChannels: 0, primaryEmail: '', accounts: [] };
    }
    const accounts = [];
    let totalChannels = 0;
    for (const acc of ytOwnObj.accounts || []) {
      if (acc.isTeamOwned) {
        if (!uid || acc.ownerUserId !== uid) continue;
        const resources = Array.isArray(acc.resources) ? acc.resources : [];
        totalChannels += resources.length;
        accounts.push({
          ...acc,
          isTeamOwned: true,
          isOwnAccount: true,
          resources,
        });
      } else {
        const resources = (acc.resources || []).filter((r) => isYtChannelAllowedForUser(ctx, r.channelId));
        if (resources.length === 0) continue;
        totalChannels += resources.length;
        accounts.push({
          id: acc.id,
          service: 'yt_analytics',
          email: 'Admin cấp quyền',
          isTeamOwned: false,
          isOwnAccount: false,
          isPrimary: acc.isPrimary,
          resources,
        });
      }
    }
    return {
      hasClientCredentials: Boolean(ytOwnObj.hasClientCredentials),
      canSelfConnect: canSelf,
      configured: accounts.length > 0,
      accountCount: accounts.length,
      totalChannels,
      primaryEmail: '',
      accounts,
    };
  };

  return {
    googleAds: { ready: Boolean(providers.googleAds?.ready) },
    serper: {
      configured: Boolean(providers.serper?.configured),
      activeCount: Number(providers.serper?.activeCount || 0),
    },
    dataForSeo: { configured: Boolean(providers.dataForSeo?.configured) },
    serpHub: {
      configured: Boolean(providers.serpHub?.configured),
      preferredProvider: providers.serpHub?.preferredProvider || 'auto',
      activeLabel: providers.serpHub?.activeLabel || 'Chưa bật',
    },
    gemini: {
      configured: Boolean(providers.gemini?.configured),
      activeCount: Number(providers.gemini?.activeCount || 0),
    },
    gsc: filterGscAccounts(providers.gsc),
    ga4: filterGa4Accounts(providers.ga4),
    youtube: { configured: Boolean(providers.youtube?.configured) },
    youtubeAnalytics: filterYtAccounts(providers.youtubeAnalytics),
    serpapi: {
      configured: Boolean(providers.serpapi?.configured),
      activeCount: Number(providers.serpapi?.activeCount || 0),
    },
  };
}

const REVENUE_KEYS = new Set([
  'totalRevenue',
  'revenue',
  'ga4Revenue',
  'prevRevenue',
  'purchaseRevenue',
  'grossPurchaseRevenue',
  'ecommerceRevenue',
]);

export function stripGa4RevenueIfNeeded(data, ctx) {
  if (!data || ctx?.isAdmin || ctx?.user?.permissions?.canViewGa4Revenue) return data;
  const scrub = (val) => {
    if (Array.isArray(val)) return val.map(scrub);
    if (!val || typeof val !== 'object') return val;
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (REVENUE_KEYS.has(k)) {
        out[k] = 0;
      } else {
        out[k] = scrub(v);
      }
    }
    return out;
  };
  return scrub(data);
}

// ============================================================================
// Request Origin, Session Validation & Login Flows
// ============================================================================

export function isLocalDirectRequest(req) {
  const h = req.headers || {};
  if (
    h['cf-connecting-ip'] ||
    h['cf-ray'] ||
    h['x-forwarded-for'] ||
    h['x-forwarded-host'] ||
    h['x-forwarded-proto'] ||
    h['true-client-ip']
  ) {
    return false;
  }
  const rawHost = String(h.host || '').trim().toLowerCase();
  const hostname = rawHost.replace(/:\d+$/, '');
  const remoteAddr = String(req.socket?.remoteAddress || '');
  const isLoopback =
    remoteAddr === '127.0.0.1' ||
    remoteAddr === '::1' ||
    remoteAddr === '::ffff:127.0.0.1';
  return isLoopback && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]');
}

export function resolveRequestOrigin(req, activePort) {
  if (isLocalDirectRequest(req)) {
    return `http://localhost:${activePort}`;
  }
  const env = readEnv();
  const h = req.headers || {};
  const rawHost = String(h['x-forwarded-host'] || h.host || '')
    .split(',')[0]
    .trim();
  if (/^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost)) {
    const rawProto = String(h['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : h['cf-ray'] ? 'https' : 'https';
    return `${proto}://${rawHost}`;
  }
  const configured = normalizePublicAppUrl(env.PUBLIC_APP_URL);
  return configured || `http://localhost:${activePort}`;
}

function getClientIp(req) {
  const h = req.headers || {};
  const cfIp = String(h['cf-connecting-ip'] || '').trim();
  if (cfIp) return cfIp;
  const xff = String(h['x-forwarded-for'] || '').split(',')[0].trim();
  if (xff) return xff;
  return String(req.socket?.remoteAddress || 'unknown');
}

function deriveHmacSecret(password) {
  return crypto
    .createHash('sha256')
    .update(`kp-remote-auth-v1|${ROOT_DIR}|${password}`)
    .digest();
}

function signLegacySessionToken(password, issuedSec) {
  const secret = deriveHmacSecret(password);
  const sig = crypto.createHmac('sha256', secret).update(String(issuedSec)).digest('hex');
  return `${issuedSec}.${sig}`;
}

function sha256Hex(str = '') {
  return crypto.createHash('sha256').update(String(str || '')).digest('hex');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function isRemoteAuthEnabled() {
  return readEnv().APP_REMOTE_AUTH_ENABLED !== '0';
}

function verifyLegacyCookie(cookies) {
  const password = String(readEnv().APP_ACCESS_PASSWORD || '').trim();
  if (!password) return false;
  const token = cookies[LEGACY_COOKIE_NAME];
  if (!token || !token.includes('.')) return false;
  const [tsPart, sigPart] = token.split('.');
  const issuedSec = Number(tsPart);
  if (!Number.isFinite(issuedSec) || !sigPart || sigPart.length !== 64) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (issuedSec > nowSec + 60 || nowSec - issuedSec > SESSION_TTL_SEC) return false;
  const expected = signLegacySessionToken(password, issuedSec).split('.')[1];
  try {
    return crypto.timingSafeEqual(Buffer.from(sigPart, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

export function resolveRequestAuthContext(req) {
  const localAdminUser = {
    id: 'local_admin',
    username: 'admin',
    displayName: 'Chủ máy (Local)',
    role: 'admin',
    isActive: true,
    permissions: { ...ROLE_PRESETS.admin.permissions },
  };

  if (isLocalDirectRequest(req)) {
    return {
      authenticated: true,
      isLocal: true,
      isAdmin: true,
      authMode: 'local_admin',
      sessionTokenHash: '',
      user: localAdminUser,
    };
  }

  const totalUsers = countAppUsers();
  const cookies = parseCookies(req.headers?.cookie);

  // 1. Account Session Cookie (Preferred & required once accounts exist)
  const rawUserTok = cookies[USER_COOKIE_NAME];
  if (rawUserTok && rawUserTok.length >= 32) {
    const tokenHash = sha256Hex(rawUserTok);
    const sess = getUserSessionByTokenHash(tokenHash);
    if (sess && sess.userId) {
      const dbUser = getAppUserById(sess.userId, { includeHash: false });
      if (dbUser && dbUser.isActive && Number(dbUser.tokenVersion || 1) === Number(sess.tokenVersion || 1)) {
        if (Date.now() - (sess.lastSeenAt || 0) > 60_000) {
          touchUserSession(tokenHash);
        }
        const normUser = {
          ...dbUser,
          permissions: normalizeUserPermissions(dbUser.role, dbUser.permissions),
        };
        return {
          authenticated: true,
          isLocal: false,
          isAdmin: normUser.role === 'admin',
          authMode: 'user_account',
          sessionTokenHash: tokenHash,
          user: normUser,
        };
      }
      // Stale/revoked session -> remove
      deleteUserSessionByTokenHash(tokenHash);
    }
  }

  // 2. Legacy shared password fallback ONLY when no user accounts have been created yet
  if (totalUsers === 0) {
    if (!isRemoteAuthEnabled() || verifyLegacyCookie(cookies)) {
      return {
        authenticated: true,
        isLocal: false,
        isAdmin: true,
        authMode: !isRemoteAuthEnabled() ? 'remote_open' : 'legacy_password',
        sessionTokenHash: '',
        user: {
          ...localAdminUser,
          displayName: 'Quản trị (Mật khẩu chung)',
        },
      };
    }
  }

  return {
    authenticated: false,
    isLocal: false,
    isAdmin: false,
    authMode: totalUsers > 0 ? 'user_login_required' : 'legacy_login_required',
    sessionTokenHash: '',
    user: null,
  };
}

export function isRemoteAuthenticated(req) {
  return resolveRequestAuthContext(req).authenticated;
}

export function verifyRemoteLoginAttempt(req, payloadOrPassword) {
  const ip = getClientIp(req);
  const now = Date.now();

  for (const [k, rec] of loginAttempts.entries()) {
    if (now - rec.firstAt > LOCKOUT_WINDOW_MS) loginAttempts.delete(k);
  }

  const record = loginAttempts.get(ip);
  if (record && record.count >= MAX_FAILED_ATTEMPTS && now - record.firstAt < LOCKOUT_WINDOW_MS) {
    const waitMin = Math.max(1, Math.ceil((LOCKOUT_WINDOW_MS - (now - record.firstAt)) / 60000));
    return {
      ok: false,
      status: 429,
      message: `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${waitMin} phút.`,
    };
  }

  const isObj = payloadOrPassword && typeof payloadOrPassword === 'object';
  const submittedUser = isObj ? String(payloadOrPassword.username || '').trim().toLowerCase() : '';
  const submittedPassword = isObj ? String(payloadOrPassword.password || '') : String(payloadOrPassword || '');

  const isHttps =
    String(req.headers?.['x-forwarded-proto'] || '').includes('https') || Boolean(req.headers?.['cf-ray']);
  const secureFlag = isHttps ? '; Secure' : '';

  const recordFailure = (customMsg = '') => {
    const next =
      record && now - record.firstAt < LOCKOUT_WINDOW_MS
        ? { count: record.count + 1, firstAt: record.firstAt }
        : { count: 1, firstAt: now };
    loginAttempts.set(ip, next);
    const remain = Math.max(0, MAX_FAILED_ATTEMPTS - next.count);
    return {
      ok: false,
      status: 401,
      message:
        customMsg ||
        (remain > 0
          ? `Tên đăng nhập hoặc mật khẩu không chính xác (còn ${remain} lần thử).`
          : 'Nhập sai quá giới hạn. Tạm khóa IP 10 phút để bảo vệ máy chủ.'),
    };
  };

  const totalUsers = countAppUsers();

  // Mode A: Per-User Account Login (required once at least 1 account exists)
  if (totalUsers > 0 || submittedUser) {
    if (!submittedUser) {
      return { ok: false, status: 400, message: 'Vui lòng nhập Tên đăng nhập.' };
    }
    const user = getAppUserByUsername(submittedUser, { includeHash: true });
    if (!user || !verifyPassword(submittedPassword, user.passwordHash)) {
      return recordFailure();
    }
    if (!user.isActive) {
      return {
        ok: false,
        status: 403,
        message: 'Tài khoản này đang bị tạm khóa bởi Quản trị viên.',
      };
    }

    loginAttempts.delete(ip);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    createUserSession({
      tokenHash,
      userId: user.id,
      tokenVersion: user.tokenVersion || 1,
      ip,
      userAgent: req.headers?.['user-agent'] || '',
      ttlSec: SESSION_TTL_SEC,
    });
    touchAppUserLastLogin(user.id);

    const cookieHeader = `${USER_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; SameSite=Lax${secureFlag}`;
    return {
      ok: true,
      cookieHeader,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
      },
    };
  }

  // Mode B: Legacy Shared Password Login (when 0 user accounts exist yet)
  const configuredPassword = String(readEnv().APP_ACCESS_PASSWORD || '').trim();
  if (!configuredPassword) {
    return {
      ok: false,
      status: 403,
      message: 'Máy chủ chưa tạo tài khoản Team hoặc đặt Mật khẩu truy cập từ xa. Vui lòng thiết lập trên máy chủ (localhost).',
    };
  }

  const subHash = crypto.createHash('sha256').update(submittedPassword).digest();
  const cfgHash = crypto.createHash('sha256').update(configuredPassword).digest();
  if (!crypto.timingSafeEqual(subHash, cfgHash)) {
    return recordFailure();
  }

  loginAttempts.delete(ip);
  const issuedSec = Math.floor(now / 1000);
  const sessionToken = signLegacySessionToken(configuredPassword, issuedSec);
  const cookieHeader = `${LEGACY_COOKIE_NAME}=${encodeURIComponent(sessionToken)}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; SameSite=Lax${secureFlag}`;
  return { ok: true, cookieHeader };
}

export function logoutRemoteSession(req) {
  const cookies = parseCookies(req.headers?.cookie);
  const rawUserTok = cookies[USER_COOKIE_NAME];
  if (rawUserTok) {
    deleteUserSessionByTokenHash(sha256Hex(rawUserTok));
  }
  return buildLogoutCookieHeader();
}

export function buildLogoutCookieHeader() {
  return [
    `${USER_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
    `${LEGACY_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
  ];
}

export function renderRemoteLoginHtml({ hasUsers = false, hasPasswordConfigured = false, hostLabel = '' }) {
  const safeHost = String(hostLabel || 'Tên miền riêng')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const canLogin = hasUsers || hasPasswordConfigured;
  const bodyInner = canLogin
    ? `
      <p class="desc">${
        hasUsers
          ? 'Đăng nhập bằng <b>Tài khoản thành viên</b> do Quản trị viên cấp để truy cập hệ thống <b>Keyword Planner SEO</b>.'
          : 'Nhập mật khẩu bảo vệ để truy cập hệ thống <b>Keyword Planner SEO</b> trên máy chủ cá nhân của bạn.'
      }</p>
      <form id="loginForm" onsubmit="submitLogin(event)">
        ${
          hasUsers
            ? `<label for="inpUser">Tên đăng nhập</label>
               <input id="inpUser" type="text" autocomplete="username" placeholder="VD: seo.nam, content.linh..." autofocus required />`
            : ''
        }
        <label for="inpPass">Mật khẩu</label>
        <input id="inpPass" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu..." ${hasUsers ? '' : 'autofocus'} required />
        <div id="errBox" class="err" style="display:none"></div>
        <button id="btnSubmit" type="submit">Đăng nhập (Lưu phiên 30 ngày)</button>
      </form>
      <script>
        async function submitLogin(e) {
          e.preventDefault();
          var btn = document.getElementById('btnSubmit');
          var err = document.getElementById('errBox');
          var userEl = document.getElementById('inpUser');
          var pw = document.getElementById('inpPass').value;
          var uname = userEl ? userEl.value.trim() : '';
          err.style.display = 'none';
          btn.disabled = true;
          btn.textContent = 'Đang xác thực...';
          try {
            var r = await fetch('/api/auth/remote-login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username: uname, password: pw })
            });
            var d = await r.json();
            if (!r.ok || !d.ok) {
              throw new Error(d.message || 'Xác thực thất bại');
            }
            window.location.reload();
          } catch (ex) {
            err.textContent = ex.message;
            err.style.display = 'block';
            btn.disabled = false;
            btn.textContent = 'Đăng nhập (Lưu phiên 30 ngày)';
          }
        }
      </script>`
    : `
      <div class="warn-box">
        <b>Chưa cấu hình Tài khoản hoặc Mật khẩu Truy cập Từ xa!</b><br/>
        Để bảo vệ hạn mức API trên Internet, hệ thống tự động chặn truy cập qua tên miền riêng khi chưa tạo tài khoản hoặc chưa đặt mật khẩu.<br/><br/>
        Hãy mở giao diện trên máy tính chủ (<code>http://localhost:3000</code>) → bấm <b>👥 Quản lý Team</b> để tạo tài khoản đăng nhập cho Admin &amp; Team, hoặc đặt mật khẩu trên <code>Keyword-Planner-Launcher.exe</code>.
      </div>`;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <link rel="icon" href="/favicon.ico" type="image/x-icon" />
  <title>Đăng nhập — Keyword Planner SEO</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      background: #0b1120;
      color: #f1f5f9;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 410px;
      background: #111827;
      border: 1px solid #1f2937;
      border-radius: 16px;
      padding: 28px 26px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    }
    .brand { display: flex; align-items: center; gap: 11px; margin-bottom: 16px; }
    .logo {
      width: 38px; height: 38px; border-radius: 10px;
      background: linear-gradient(135deg, #2563eb, #1d4ed8);
      display: flex; align-items: center; justify-content: center;
      font-weight: 800; font-size: 16px; color: #fff;
    }
    .title { font-size: 17px; font-weight: 700; color: #f8fafc; }
    .sub { font-size: 12px; color: #94a3b8; margin-top: 2px; }
    .desc { font-size: 13px; color: #cbd5e1; line-height: 1.55; margin-bottom: 18px; }
    label { display: block; font-size: 12px; font-weight: 600; color: #94a3b8; margin: 12px 0 6px; }
    input {
      width: 100%; height: 40px; padding: 0 12px; border-radius: 9px;
      border: 1px solid #334155; background: #0f172a; color: #f8fafc; font-size: 14px;
      outline: none; transition: border-color .15s;
    }
    input:focus { border-color: #3b82f6; }
    button {
      width: 100%; height: 42px; margin-top: 18px; border: none; border-radius: 9px;
      background: #2563eb; color: #fff; font-weight: 700; font-size: 14px; cursor: pointer;
    }
    button:hover:not(:disabled) { background: #1d4ed8; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .err {
      margin-top: 12px; padding: 9px 11px; border-radius: 8px;
      background: rgba(239,68,68,0.14); border: 1px solid rgba(239,68,68,0.4);
      color: #fca5a5; font-size: 12.5px; line-height: 1.45;
    }
    .warn-box {
      padding: 13px; border-radius: 10px; background: rgba(245,158,11,0.12);
      border: 1px solid rgba(245,158,11,0.4); color: #fde68a; font-size: 12.5px; line-height: 1.6;
    }
    code { background: rgba(255,255,255,0.08); padding: 1px 5px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="logo">KP</div>
      <div>
        <div class="title">Keyword Planner SEO</div>
        <div class="sub">${safeHost}</div>
      </div>
    </div>
    ${bodyInner}
  </div>
</body>
</html>`;
}

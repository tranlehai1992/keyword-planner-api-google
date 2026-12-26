import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const ENV_PATH = path.join(ROOT_DIR, '.env');
export const TOKENS_PATH = path.join(ROOT_DIR, '.tokens.json');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function resolveTeamDataDir(envObj = null) {
  const env = envObj || readEnv();
  const configured = String(env.TEAM_DATA_DIR || '').trim();
  const candidates = [];
  if (configured) {
    candidates.push(path.resolve(configured));
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  candidates.push(path.join(localAppData, 'KeywordPlannerSEO', 'team-data'));
  candidates.push(path.join(DATA_DIR, 'team-local'));

  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return dir;
    } catch {
      // try next candidate if drive/path is temporarily unavailable
    }
  }
  return DATA_DIR;
}

export const TEAM_DATA_DIR = resolveTeamDataDir();

export function readEnv() {
  const env = {};
  if (!fs.existsSync(ENV_PATH)) return env;
  const content = fs.readFileSync(ENV_PATH, 'utf8').replace(/^\uFEFF/, '');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\"/g, '"');
    }
    env[key] = val;
  }
  return env;
}

export function updateEnv(updates) {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    const escaped = String(value ?? '').replace(/"/g, '\\"');
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (regex.test(content)) {
      content = content.replace(regex, () => `${key}="${escaped}"`);
    } else {
      content += `${content.endsWith('\n') || content.length === 0 ? '' : '\n'}${key}="${escaped}"\n`;
    }
  }
  fs.writeFileSync(ENV_PATH, content, 'utf8');
}

export function readTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8'));
  } catch {
    return null;
  }
}

export function saveTokens(tokens) {
  const existing = readTokens() || {};
  const merged = {
    ...existing,
    ...tokens,
    refresh_token: tokens.refresh_token || existing.refresh_token,
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(TOKENS_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

/**
 * Resolves OAuth 2.0 Client ID & Secret per service:
 * - 'ads': Strictly uses GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.
 * - 'gsc': Strictly uses GOOGLE_GSC_CLIENT_ID / SECRET (backwards-compatible with GOOGLE_SEO_CLIENT_ID / SECRET).
 * - 'ga4':
 *     + When GOOGLE_GA4_USE_GSC_OAUTH !== '0' (default when no separate GA4 key is forced): reuses GSC's OAuth Client
 *       so users managing GSC & GA4 under the same Google Cloud Project / email hierarchy only configure 1 gateway.
 *     + When GOOGLE_GA4_USE_GSC_OAUTH === '0': strictly uses dedicated GOOGLE_GA4_CLIENT_ID / GOOGLE_GA4_CLIENT_SECRET.
 * - 'yt_analytics':
 *     + Uses dedicated GOOGLE_YT_CLIENT_ID / GOOGLE_YT_CLIENT_SECRET if provided,
 *       otherwise gracefully reuses GSC OAuth Client (or Google Ads OAuth Client as final fallback)
 *       so users with an existing Google Cloud OAuth Client can connect their YouTube channel in 1 click.
 */
export function resolveOAuthClientCredentials(service = 'ads', envObj = null) {
  const env = envObj || readEnv();
  const gscClientId = String(env.GOOGLE_GSC_CLIENT_ID || env.GOOGLE_SEO_CLIENT_ID || '').trim();
  const gscClientSecret = String(env.GOOGLE_GSC_CLIENT_SECRET || env.GOOGLE_SEO_CLIENT_SECRET || '').trim();

  if (service === 'gsc') {
    return {
      clientId: gscClientId,
      clientSecret: gscClientSecret,
      ready: Boolean(gscClientId && gscClientSecret),
      isSeparated: true,
      sharesGscGateway: false,
      projectNumber: /^\d+/.exec(gscClientId)?.[0] || '',
    };
  }

  if (service === 'ga4') {
    const ga4DedicatedId = String(env.GOOGLE_GA4_CLIENT_ID || '').trim();
    const ga4DedicatedSecret = String(env.GOOGLE_GA4_CLIENT_SECRET || '').trim();
    const useGscGateway =
      env.GOOGLE_GA4_USE_GSC_OAUTH === '1' ||
      (env.GOOGLE_GA4_USE_GSC_OAUTH !== '0' && !ga4DedicatedId && !ga4DedicatedSecret);

    if (useGscGateway) {
      return {
        clientId: gscClientId,
        clientSecret: gscClientSecret,
        ready: Boolean(gscClientId && gscClientSecret),
        isSeparated: true,
        sharesGscGateway: true,
        projectNumber: /^\d+/.exec(gscClientId)?.[0] || '',
      };
    }

    return {
      clientId: ga4DedicatedId,
      clientSecret: ga4DedicatedSecret,
      ready: Boolean(ga4DedicatedId && ga4DedicatedSecret),
      isSeparated: true,
      sharesGscGateway: false,
      projectNumber: /^\d+/.exec(ga4DedicatedId)?.[0] || '',
    };
  }

  if (service === 'yt_analytics') {
    const ytDedicatedId = String(env.GOOGLE_YT_CLIENT_ID || '').trim();
    const ytDedicatedSecret = String(env.GOOGLE_YT_CLIENT_SECRET || '').trim();
    if (ytDedicatedId && ytDedicatedSecret) {
      return {
        clientId: ytDedicatedId,
        clientSecret: ytDedicatedSecret,
        ready: true,
        isSeparated: true,
        sharesGscGateway: false,
        gatewaySource: 'yt_dedicated',
        projectNumber: /^\d+/.exec(ytDedicatedId)?.[0] || '',
      };
    }
    if (gscClientId && gscClientSecret) {
      return {
        clientId: gscClientId,
        clientSecret: gscClientSecret,
        ready: true,
        isSeparated: true,
        sharesGscGateway: true,
        gatewaySource: 'gsc',
        projectNumber: /^\d+/.exec(gscClientId)?.[0] || '',
      };
    }
    const adsFallbackId = String(env.GOOGLE_CLIENT_ID || '').trim();
    const adsFallbackSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
    return {
      clientId: adsFallbackId,
      clientSecret: adsFallbackSecret,
      ready: Boolean(adsFallbackId && adsFallbackSecret),
      isSeparated: false,
      sharesGscGateway: false,
      gatewaySource: adsFallbackId && adsFallbackSecret ? 'ads' : 'none',
      projectNumber: /^\d+/.exec(adsFallbackId)?.[0] || '',
    };
  }

  const adsClientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const adsClientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  return {
    clientId: adsClientId,
    clientSecret: adsClientSecret,
    ready: Boolean(adsClientId && adsClientSecret),
    isSeparated: true,
    sharesGscGateway: false,
    projectNumber: /^\d+/.exec(adsClientId)?.[0] || '',
  };
}

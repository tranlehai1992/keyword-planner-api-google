import crypto from 'node:crypto';
import { ROOT_DIR, readEnv } from './config.mjs';
import { normalizePublicAppUrl } from './providers/cloudflare-tunnel.mjs';

const COOKIE_NAME = 'kp_remote_session';
const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

const loginAttempts = new Map();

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

function signSessionToken(password, issuedSec) {
  const secret = deriveHmacSecret(password);
  const sig = crypto.createHmac('sha256', secret).update(String(issuedSec)).digest('hex');
  return `${issuedSec}.${sig}`;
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

export function isRemoteAuthenticated(req) {
  if (isLocalDirectRequest(req)) return true;
  if (!isRemoteAuthEnabled()) return true;
  const password = String(readEnv().APP_ACCESS_PASSWORD || '').trim();
  if (!password) return false;

  const cookies = parseCookies(req.headers?.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token || !token.includes('.')) return false;

  const [tsPart, sigPart] = token.split('.');
  const issuedSec = Number(tsPart);
  if (!Number.isFinite(issuedSec) || !sigPart || sigPart.length !== 64) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (issuedSec > nowSec + 60 || nowSec - issuedSec > SESSION_TTL_SEC) return false;

  const expected = signSessionToken(password, issuedSec).split('.')[1];
  try {
    return crypto.timingSafeEqual(Buffer.from(sigPart, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

export function verifyRemoteLoginAttempt(req, submittedPassword) {
  const ip = getClientIp(req);
  const now = Date.now();

  // Prune stale attempt records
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

  const configuredPassword = String(readEnv().APP_ACCESS_PASSWORD || '').trim();
  if (!configuredPassword) {
    return {
      ok: false,
      status: 403,
      message: 'Máy chủ chưa đặt Mật khẩu truy cập từ xa. Vui lòng cài đặt trên máy chủ (localhost) trước.',
    };
  }

  const subHash = crypto.createHash('sha256').update(String(submittedPassword || '')).digest();
  const cfgHash = crypto.createHash('sha256').update(configuredPassword).digest();
  const matched = crypto.timingSafeEqual(subHash, cfgHash);

  if (!matched) {
    const next = record && now - record.firstAt < LOCKOUT_WINDOW_MS
      ? { count: record.count + 1, firstAt: record.firstAt }
      : { count: 1, firstAt: now };
    loginAttempts.set(ip, next);
    const remain = Math.max(0, MAX_FAILED_ATTEMPTS - next.count);
    return {
      ok: false,
      status: 401,
      message: remain > 0
        ? `Mật khẩu không chính xác (còn ${remain} lần thử).`
        : 'Mật khẩu không chính xác. Tạm khóa 10 phút để bảo vệ máy chủ.',
    };
  }

  loginAttempts.delete(ip);
  const issuedSec = Math.floor(now / 1000);
  const sessionToken = signSessionToken(configuredPassword, issuedSec);
  const isHttps =
    String(req.headers?.['x-forwarded-proto'] || '').includes('https') || Boolean(req.headers?.['cf-ray']);
  const secureFlag = isHttps ? '; Secure' : '';
  const cookieHeader = `${COOKIE_NAME}=${encodeURIComponent(sessionToken)}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; SameSite=Lax${secureFlag}`;

  return { ok: true, cookieHeader };
}

export function buildLogoutCookieHeader() {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

export function renderRemoteLoginHtml({ hasPasswordConfigured, hostLabel }) {
  const safeHost = String(hostLabel || 'Tên miền riêng')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const bodyInner = hasPasswordConfigured
    ? `
      <p class="desc">Nhập mật khẩu bảo vệ để truy cập hệ thống <b>Keyword Planner SEO</b> trên máy chủ cá nhân của bạn.</p>
      <form id="loginForm" onsubmit="submitLogin(event)">
        <label for="inpPass">Mật khẩu truy cập</label>
        <input id="inpPass" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu đã đặt..." autofocus required />
        <div id="errBox" class="err" style="display:none"></div>
        <button id="btnSubmit" type="submit">Đăng nhập (Lưu phiên 30 ngày)</button>
      </form>
      <script>
        async function submitLogin(e) {
          e.preventDefault();
          var btn = document.getElementById('btnSubmit');
          var err = document.getElementById('errBox');
          var pw = document.getElementById('inpPass').value;
          err.style.display = 'none';
          btn.disabled = true;
          btn.textContent = 'Đang xác thực...';
          try {
            var r = await fetch('/api/auth/remote-login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ password: pw })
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
        <b>Chưa kích hoạt Mật khẩu Truy cập Từ xa!</b><br/>
        Để bảo vệ hạn mức API của bạn trên Internet, hệ thống tự động chặn truy cập qua tên miền riêng khi chưa đặt mật khẩu.<br/><br/>
        Hãy mở giao diện trên máy tính chủ (<code>http://localhost:3000</code>) → bấm <b>⚙ Cài đặt API</b> → mục <b>4. Tên miền riêng &amp; Bảo mật</b> → đặt mật khẩu rồi tải lại trang này.
      </div>`;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <link rel="icon" href="/favicon.ico" type="image/x-icon" />
  <title>Đăng nhập Bảo mật — Keyword Planner SEO</title>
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
      max-width: 400px;
      background: #131c31;
      border: 1px solid #283655;
      border-radius: 14px;
      padding: 26px 24px;
      box-shadow: 0 18px 40px rgba(0,0,0,0.45);
    }
    .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
    .logo {
      width: 40px; height: 40px; border-radius: 10px;
      background: linear-gradient(135deg, #3b82f6, #06b6d4);
      display: flex; align-items: center; justify-content: center;
      font-weight: 800; font-size: 16px; color: #fff; flex-shrink: 0;
    }
    .title { font-size: 16.5px; font-weight: 700; }
    .host { font-size: 12px; color: #60a5fa; margin-top: 2px; }
    .desc { font-size: 13px; color: #94a3b8; line-height: 1.5; margin-bottom: 18px; }
    label { display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px; }
    input {
      width: 100%; height: 38px; padding: 0 12px;
      background: #0d1526; border: 1px solid #283655; border-radius: 8px;
      color: #f1f5f9; font-size: 13.5px; outline: none; margin-bottom: 12px;
    }
    input:focus { border-color: #3b82f6; }
    button {
      width: 100%; height: 38px; border: none; border-radius: 8px;
      background: #2563eb; color: #fff; font-weight: 700; font-size: 13.5px;
      cursor: pointer; transition: background 0.15s;
    }
    button:hover { background: #3b82f6; }
    button:disabled { opacity: 0.6; cursor: default; }
    .err {
      background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.4);
      color: #fca5a5; font-size: 12.5px; padding: 9px 11px; border-radius: 8px; margin-bottom: 12px;
    }
    .warn-box {
      background: rgba(245, 158, 11, 0.11); border: 1px solid rgba(245, 158, 11, 0.35);
      color: #fde68a; font-size: 12.8px; line-height: 1.55; padding: 13px 14px; border-radius: 9px;
    }
    code { background: #0d1526; padding: 2px 6px; border-radius: 4px; color: #93c5fd; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="logo">KP</div>
      <div>
        <div class="title">Keyword Planner SEO</div>
        <div class="host">${safeHost}</div>
      </div>
    </div>
    ${bodyInner}
  </div>
</body>
</html>`;
}

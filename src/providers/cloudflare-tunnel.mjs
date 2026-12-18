import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { ROOT_DIR, readEnv } from '../config.mjs';

const BIN_DIR = path.join(ROOT_DIR, 'bin');
const LOCAL_CLOUDFLARED = path.join(BIN_DIR, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const OFFICIAL_WIN64_URL =
  'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';

let tunnelProc = null;
let activeTokenUsed = '';
let tunnelState = 'stopped'; // 'stopped' | 'starting' | 'connected' | 'error'
let tunnelLastError = '';
let tunnelConnectedAt = 0;
let isInstallingBinary = false;

export function extractCloudflareTunnelToken(rawInput) {
  const str = String(rawInput || '').trim();
  if (!str) return '';
  // Match Base64 / JWT token starting with eyJ... (including +, /, =, _, -)
  const match = str.match(/eyJ[A-Za-z0-9+/=_-]{20,}(?:\.[A-Za-z0-9+/=_-]+)*/);
  if (match) return match[0];
  // Fallback: last whitespace-separated token
  const parts = str.split(/\s+/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

export function normalizePublicAppUrl(rawUrl) {
  let str = String(rawUrl || '').trim();
  if (!str) return '';
  if (!/^https?:\/\//i.test(str)) {
    str = 'https://' + str;
  }
  try {
    const parsed = new URL(str);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return str.replace(/\/+$/, '');
  }
}

export function resolveCloudflaredBinary() {
  if (fs.existsSync(LOCAL_CLOUDFLARED)) {
    return LOCAL_CLOUDFLARED;
  }

  if (process.platform === 'win32') {
    const pathEnv = process.env.PATH || '';
    for (const rawDir of pathEnv.split(';')) {
      const dir = rawDir.trim().replace(/^"|"$/g, '');
      if (!dir) continue;
      const candidate = path.join(dir, 'cloudflared.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
    const commonWinPaths = [
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
      'C:\\Program Files\\cloudflared\\cloudflared.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
    ];
    for (const p of commonWinPaths) {
      if (p && fs.existsSync(p)) return p;
    }
  } else {
    try {
      const out = execFileSync('which', ['cloudflared'], { encoding: 'utf8', timeout: 1500 }).trim();
      if (out && fs.existsSync(out)) return out;
    } catch {
      // ignore
    }
  }
  return '';
}

export async function downloadCloudflaredBinary() {
  if (process.platform !== 'win32') {
    throw new Error('Tự động tải cloudflared hiện hỗ trợ sẵn cho Windows 64-bit. Vui lòng cài cloudflared qua trình quản lý gói.');
  }
  const existing = resolveCloudflaredBinary();
  if (existing) {
    return { binaryPath: existing, alreadyInstalled: true };
  }
  if (isInstallingBinary) {
    throw new Error('Đang tải cloudflared.exe, vui lòng chờ vài giây...');
  }

  isInstallingBinary = true;
  try {
    if (!fs.existsSync(BIN_DIR)) {
      fs.mkdirSync(BIN_DIR, { recursive: true });
    }
    const tempPath = LOCAL_CLOUDFLARED + '.download';
    const resp = await fetch(OFFICIAL_WIN64_URL, { redirect: 'follow' });
    if (!resp.ok) {
      throw new Error(`Không thể tải cloudflared từ GitHub chính chủ (HTTP ${resp.status}).`);
    }
    const arrayBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 5 * 1024 * 1024) {
      throw new Error('File tải về không hợp lệ hoặc bị gián đoạn mạng.');
    }
    fs.writeFileSync(tempPath, buf);
    if (fs.existsSync(LOCAL_CLOUDFLARED)) {
      fs.unlinkSync(LOCAL_CLOUDFLARED);
    }
    fs.renameSync(tempPath, LOCAL_CLOUDFLARED);
    return { binaryPath: LOCAL_CLOUDFLARED, alreadyInstalled: false, sizeBytes: buf.length };
  } finally {
    isInstallingBinary = false;
  }
}

export function getTunnelStatus() {
  const env = readEnv();
  const token = extractCloudflareTunnelToken(env.CLOUDFLARE_TUNNEL_TOKEN);
  const publicUrl = normalizePublicAppUrl(env.PUBLIC_APP_URL);
  const enabled = env.CLOUDFLARE_TUNNEL_ENABLED !== '0';
  const binaryPath = resolveCloudflaredBinary();
  const hasPassword = Boolean(String(env.APP_ACCESS_PASSWORD || '').trim());
  const remoteAuthEnabled = env.APP_REMOTE_AUTH_ENABLED !== '0';

  return {
    enabled,
    configured: Boolean(token),
    hasBinary: Boolean(binaryPath),
    binaryPath: binaryPath ? path.basename(binaryPath) : '',
    isInstallingBinary,
    publicUrl,
    hasPassword,
    remoteAuthEnabled,
    state: tunnelProc ? tunnelState : 'stopped',
    connected: Boolean(tunnelProc && tunnelState === 'connected'),
    connectedAt: tunnelConnectedAt || null,
    lastError: tunnelLastError,
  };
}

export function startTunnelIfConfigured(targetPort) {
  const env = readEnv();
  const token = extractCloudflareTunnelToken(env.CLOUDFLARE_TUNNEL_TOKEN);
  const enabled = env.CLOUDFLARE_TUNNEL_ENABLED !== '0';
  const port = Number(targetPort || env.PORT || 3000);

  if (!enabled || !token) {
    stopTunnel();
    return getTunnelStatus();
  }

  // If already running with the exact same token, keep alive
  if (tunnelProc && activeTokenUsed === token && (tunnelState === 'connected' || tunnelState === 'starting')) {
    return getTunnelStatus();
  }

  stopTunnel();

  const binaryPath = resolveCloudflaredBinary();
  if (!binaryPath) {
    tunnelState = 'error';
    tunnelLastError = 'Chưa có trình kết nối cloudflared.exe trên máy. Hãy bấm nút "Tự động tải cloudflared.exe" trong mục Cài đặt.';
    return getTunnelStatus();
  }

  tunnelState = 'starting';
  tunnelLastError = '';
  activeTokenUsed = token;

  try {
    const child = spawn(
      binaryPath,
      ['tunnel', '--no-autoupdate', 'run', '--url', `http://localhost:${port}`, '--token', token],
      {
        cwd: ROOT_DIR,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    tunnelProc = child;

    const handleLogChunk = (chunk) => {
      if (tunnelProc !== child) return;
      const text = chunk.toString('utf8');
      if (/Registered tunnel connection|Connection [a-f0-9-]+ registered/i.test(text)) {
        if (tunnelState !== 'connected') {
          tunnelState = 'connected';
          tunnelConnectedAt = Date.now();
          tunnelLastError = '';
          const pub = normalizePublicAppUrl(readEnv().PUBLIC_APP_URL);
          console.log(`[Cloudflare Tunnel] Đã kết nối thông suốt${pub ? ' -> ' + pub : ''}`);
        }
      } else if (/Provided Tunnel token is not valid|failed to unmarshal tunnel token|Unauthorized/i.test(text)) {
        tunnelState = 'error';
        tunnelLastError = 'Mã Cloudflare Tunnel Token không hợp lệ. Vui lòng kiểm tra và dán lại mã mới.';
      }
    };

    child.stdout?.on('data', handleLogChunk);
    child.stderr?.on('data', handleLogChunk);

    child.on('error', (err) => {
      if (tunnelProc !== child) return;
      tunnelState = 'error';
      tunnelLastError = 'Không thể chạy cloudflared: ' + err.message;
      tunnelProc = null;
    });

    child.on('exit', (code) => {
      if (tunnelProc !== child) return;
      tunnelProc = null;
      if (tunnelState !== 'error') {
        if (code && code !== 0) {
          tunnelState = 'error';
          tunnelLastError = tunnelLastError || `Tiến trình cloudflared đã dừng (mã ${code}).`;
        } else {
          tunnelState = 'stopped';
        }
      }
    });
  } catch (err) {
    tunnelState = 'error';
    tunnelLastError = err.message;
    tunnelProc = null;
  }

  return getTunnelStatus();
}

export function stopTunnel() {
  activeTokenUsed = '';
  tunnelConnectedAt = 0;
  if (!tunnelProc) {
    if (tunnelState !== 'error') tunnelState = 'stopped';
    return;
  }
  const proc = tunnelProc;
  tunnelProc = null;
  tunnelState = 'stopped';
  tunnelLastError = '';
  try {
    proc.kill();
  } catch {
    // ignore
  }
}

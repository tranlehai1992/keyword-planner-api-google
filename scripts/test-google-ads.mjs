import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const TOKENS_PATH = path.join(ROOT_DIR, '.tokens.json');

const PORT = 3000;
const REDIRECT_URI = `http://localhost:${PORT}/api/auth/google/callback`;
const CANDIDATE_VERSIONS = ['v26', 'v25', 'v24', 'v23', 'v22', 'v21', 'v20'];
let cachedApiVersion = null;

function readEnv() {
  const env = {};
  if (!fs.existsSync(ENV_PATH)) return env;
  const content = fs.readFileSync(ENV_PATH, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

function updateEnv(updates) {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  for (const [key, value] of Object.entries(updates)) {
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

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function saveTokens(tokens) {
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

async function getValidAccessToken() {
  const env = readEnv();
  const tokens = readTokens();
  if (!tokens) {
    throw new Error('Chưa đăng nhập OAuth Google. Hãy bấm nút "Đăng nhập Google Ads" trước.');
  }
  const now = Date.now();
  if (tokens.access_token && tokens.expiry_date && tokens.expiry_date - now > 60_000) {
    return tokens.access_token;
  }
  if (!tokens.refresh_token) {
    throw new Error('Không tìm thấy refresh_token. Hãy bấm "Đăng nhập lại Google Ads".');
  }

  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID || '',
    client_secret: env.GOOGLE_CLIENT_SECRET || '',
    refresh_token: tokens.refresh_token,
    grant_type: 'refresh_token',
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(`Lỗi làm mới Access Token: ${JSON.stringify(data)}`);
  }
  const saved = saveTokens({
    access_token: data.access_token,
    expiry_date: Date.now() + (data.expires_in || 3500) * 1000,
  });
  return saved.access_token;
}

function buildAdsHeaders(accessToken, loginCustomerId) {
  const env = readEnv();
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  if (env.GOOGLE_ADS_DEVELOPER_TOKEN) {
    headers['developer-token'] = env.GOOGLE_ADS_DEVELOPER_TOKEN;
  }
  if (loginCustomerId) {
    headers['login-customer-id'] = String(loginCustomerId).replace(/\D/g, '');
  }
  return headers;
}

async function resolveApiVersion(accessToken) {
  if (cachedApiVersion) return cachedApiVersion;
  const errors = [];
  for (const ver of CANDIDATE_VERSIONS) {
    const url = `https://googleads.googleapis.com/${ver}/customers:listAccessibleCustomers`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: buildAdsHeaders(accessToken),
    });
    const contentType = resp.headers.get('content-type') || '';
    if (resp.status === 404 && !contentType.includes('application/json')) {
      errors.push(`${ver}: 404`);
      continue;
    }
    cachedApiVersion = ver;
    return ver;
  }
  throw new Error(`Không tìm thấy phiên bản Google Ads REST API khả dụng (${errors.join(', ')})`);
}

async function listAccounts() {
  const accessToken = await getValidAccessToken();
  const ver = await resolveApiVersion(accessToken);

  const listResp = await fetch(
    `https://googleads.googleapis.com/${ver}/customers:listAccessibleCustomers`,
    {
      method: 'GET',
      headers: buildAdsHeaders(accessToken),
    }
  );
  const listData = await listResp.json();
  if (!listResp.ok) {
    return { ok: false, apiVersion: ver, error: listData };
  }

  const resourceNames = listData.resourceNames || [];
  const topIds = resourceNames.map((r) => r.replace('customers/', '').trim()).filter(Boolean);
  const accounts = [];
  const warnings = [];

  for (const rootId of topIds) {
    const query = `
      SELECT
        customer_client.id,
        customer_client.descriptive_name,
        customer_client.manager,
        customer_client.currency_code,
        customer_client.status,
        customer_client.test_account
      FROM customer_client
    `;
    try {
      const searchResp = await fetch(
        `https://googleads.googleapis.com/${ver}/customers/${rootId}/googleAds:search`,
        {
          method: 'POST',
          headers: buildAdsHeaders(accessToken, rootId),
          body: JSON.stringify({ query }),
        }
      );
      const searchData = await searchResp.json();
      if (searchResp.ok && Array.isArray(searchData.results)) {
        for (const row of searchData.results) {
          const cc = row.customerClient || {};
          const cid = String(cc.id || rootId);
          accounts.push({
            customerId: cid,
            loginCustomerId: rootId,
            name: cc.descriptiveName || `Account ${cid}`,
            isManager: Boolean(cc.manager),
            isTest: Boolean(cc.testAccount),
            currency: cc.currencyCode || '',
            status: cc.status || 'UNKNOWN',
          });
        }
      } else {
        warnings.push({ rootId, detail: searchData.error?.message || 'Không đọc được chi tiết tài khoản' });
        accounts.push({
          customerId: rootId,
          loginCustomerId: rootId,
          name: `Account ${rootId}`,
          isManager: false,
          isTest: false,
          currency: '',
          status: 'ACCESSIBLE',
        });
      }
    } catch (err) {
      warnings.push({ rootId, detail: err.message });
    }
  }

  // Deduplicate accounts preferring non-disabled entries
  const map = new Map();
  for (const acc of accounts) {
    const key = `${acc.customerId}:${acc.loginCustomerId}`;
    if (!map.has(key)) map.set(key, acc);
  }

  return {
    ok: true,
    apiVersion: ver,
    accounts: Array.from(map.values()).sort((a, b) => {
      if (a.isManager !== b.isManager) return Number(a.isManager) - Number(b.isManager);
      const aEnabled = a.status === 'ENABLED' ? 0 : 1;
      const bEnabled = b.status === 'ENABLED' ? 0 : 1;
      return aEnabled - bEnabled;
    }),
    warnings,
  };
}

async function generateKeywords({ customerId, loginCustomerId, keywords, locationId = '2704', languageId = '1040' }) {
  const cleanCustomerId = String(customerId || '').replace(/\D/g, '');
  const cleanLoginId = String(loginCustomerId || cleanCustomerId).replace(/\D/g, '');
  if (!cleanCustomerId) {
    throw new Error('Vui lòng chọn hoặc nhập Customer ID (10 chữ số của tài khoản con Google Ads).');
  }

  const accessToken = await getValidAccessToken();
  const ver = await resolveApiVersion(accessToken);

  const payload = {
    language: `languageConstants/${languageId}`,
    geoTargetConstants: [`geoTargetConstants/${locationId}`],
    keywordPlanNetwork: 'GOOGLE_SEARCH',
    keywordSeed: {
      keywords: keywords.map((k) => k.trim()).filter(Boolean),
    },
    pageSize: 30,
  };

  const resp = await fetch(
    `https://googleads.googleapis.com/${ver}/customers/${cleanCustomerId}:generateKeywordIdeas`,
    {
      method: 'POST',
      headers: buildAdsHeaders(accessToken, cleanLoginId),
      body: JSON.stringify(payload),
    }
  );
  const data = await resp.json();
  if (!resp.ok) {
    return { ok: false, apiVersion: ver, status: resp.status, error: data };
  }

  const rawResults = data.results || [];
  const parsed = rawResults.map((item) => {
    const m = item.keywordIdeaMetrics || {};
    const monthly = (m.monthlySearchVolumes || []).map((mv) => ({
      label: `${mv.month?.slice(0, 3) || ''}/${mv.year || ''}`,
      searches: mv.monthlySearches != null ? Number(mv.monthlySearches) : null,
    }));
    return {
      keyword: item.text,
      avgMonthlySearches: m.avgMonthlySearches != null ? Number(m.avgMonthlySearches) : null,
      competition: m.competition || 'UNSPECIFIED',
      competitionIndex: m.competitionIndex != null ? Number(m.competitionIndex) : null,
      lowBid: m.lowTopOfPageBidMicros != null ? Math.round(Number(m.lowTopOfPageBidMicros) / 1_000_000) : null,
      highBid: m.highTopOfPageBidMicros != null ? Math.round(Number(m.highTopOfPageBidMicros) / 1_000_000) : null,
      monthly,
    };
  });

  // Check granularity: bucketed accounts usually only output powers of 10 (10, 100, 1000, 10000...) or empty monthly variations
  const nonZeroAvgs = parsed.map((p) => p.avgMonthlySearches).filter((v) => v && v > 0);
  const hasNonBucketNumber = nonZeroAvgs.some((v) => ![10, 50, 100, 500, 1000, 5000, 10000, 50000, 100000, 500000, 1000000].includes(v));
  const hasMonthlyHistory = parsed.some((p) => p.monthly.length >= 6);

  return {
    ok: true,
    apiVersion: ver,
    totalReturned: parsed.length,
    isGranular: hasNonBucketNumber && hasMonthlyHistory,
    results: parsed,
  };
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj, null, 2));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function renderHtml() {
  const env = readEnv();
  const tokens = readTokens();
  const hasClient = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  const hasToken = Boolean(tokens?.refresh_token);

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Test Google Ads Keyword Planner API</title>
  <style>
    :root { --bg: #0f172a; --card: #1e293b; --border: #334155; --text: #f8fafc; --muted: #94a3b8; --accent: #3b82f6; --ok: #22c55e; --warn: #eab308; --err: #ef4444; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; padding: 28px; background: var(--bg); color: var(--text); line-height: 1.5; }
    .container { max-width: 1120px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .sub { color: var(--muted); margin-bottom: 22px; font-size: 14px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 18px; }
    .step-title { font-weight: 600; font-size: 16px; margin-bottom: 12px; display: flex; align-items: center; gap: 10px; }
    .badge { font-size: 12px; padding: 2px 10px; border-radius: 999px; font-weight: 600; }
    .b-ok { background: rgba(34,197,94,0.18); color: #4ade80; }
    .b-warn { background: rgba(234,179,8,0.18); color: #facc15; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }
    label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 4px; }
    input, select { width: 100%; padding: 9px 12px; border-radius: 8px; border: 1px solid var(--border); background: #0b1120; color: var(--text); font-size: 14px; }
    button, .btn { display: inline-flex; align-items: center; gap: 8px; padding: 9px 16px; border-radius: 8px; border: none; background: var(--accent); color: white; font-weight: 600; font-size: 14px; cursor: pointer; text-decoration: none; }
    button:hover, .btn:hover { filter: brightness(1.1); }
    button.secondary { background: #475569; }
    code { background: #0b1120; padding: 3px 7px; border-radius: 5px; color: #93c5fd; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    pre { background: #0b1120; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; color: #fca5a5; }
    .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 24px; }
    .bar { width: 6px; background: #60a5fa; border-radius: 2px 2px 0 0; min-height: 2px; }
    .alert { padding: 12px 14px; border-radius: 8px; margin-top: 12px; font-size: 14px; }
    .alert-ok { background: rgba(34,197,94,0.14); border: 1px solid rgba(34,197,94,0.4); color: #86efac; }
    .alert-warn { background: rgba(234,179,8,0.14); border: 1px solid rgba(234,179,8,0.4); color: #fde047; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Bộ Kiểm Tra Kết Nối Google Ads Keyword Planner API</h1>
    <div class="sub">Kiểm tra OAuth 2.0 (Basic Access) + Quét danh sách tài khoản Ads + Test độ chi tiết Volume 12 tháng tại Việt Nam</div>

    <div class="card">
      <div class="step-title">
        Bước 1: Cấu hình OAuth Client ID & Client Secret
        <span class="badge ${hasClient ? 'b-ok' : 'b-warn'}">${hasClient ? 'Đã lưu trong .env' : 'Chưa điền'}</span>
      </div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:12px;">
        Khi tạo OAuth Client ID (loại <b>Web application</b>) trên Google Cloud Console, nhớ thêm Authorized redirect URI:
        <code>${REDIRECT_URI}</code>
      </div>
      <div class="row">
        <div>
          <label>GOOGLE_CLIENT_ID</label>
          <input id="clientId" value="${escapeHtml(env.GOOGLE_CLIENT_ID || '')}" placeholder="xxxx.apps.googleusercontent.com" />
        </div>
        <div>
          <label>GOOGLE_CLIENT_SECRET</label>
          <input id="clientSecret" type="password" value="${escapeHtml(env.GOOGLE_CLIENT_SECRET || '')}" placeholder="GOCSPX-..." />
        </div>
      </div>
      <button onclick="saveConfig()">Lưu vào .env</button>
      <span id="cfgMsg" style="margin-left:10px;font-size:13px;color:#4ade80;"></span>
    </div>

    <div class="card">
      <div class="step-title">
        Bước 2: Cấp quyền OAuth & Chọn Tài khoản Google Ads
        <span class="badge ${hasToken ? 'b-ok' : 'b-warn'}">${hasToken ? 'Đã kết nối OAuth' : 'Chưa đăng nhập'}</span>
      </div>
      <div style="display:flex;gap:10px;margin-bottom:14px;">
        <a class="btn" href="/api/auth/google/start">${hasToken ? 'Đăng nhập lại Google Ads' : 'Đăng nhập Google để cấp quyền Ads'}</a>
        ${hasToken ? '<button class="secondary" onclick="loadAccounts()">Tải lại danh sách tài khoản Ads</button>' : ''}
      </div>
      <div id="accountsArea"></div>
    </div>

    <div class="card">
      <div class="step-title">Bước 3: Test gọi KeywordPlanIdeaService (Việt Nam - Tiếng Việt)</div>
      <div class="row">
        <div>
          <label>Chọn tài khoản con từ danh sách (hoặc tự nhập bên dưới)</label>
          <select id="accountSelect" onchange="onSelectAccount()">
            <option value="">-- Bấm đăng nhập ở Bước 2 để tự động liệt kê --</option>
          </select>
        </div>
        <div>
          <label>Từ khóa sản phẩm cần test (phân cách bằng dấu phẩy)</label>
          <input id="keywords" value="laptop gaming, màn hình máy tính" />
        </div>
      </div>
      <div class="row">
        <div>
          <label>Customer ID tài khoản con (10 số, không cần dấu gạch ngang)</label>
          <input id="customerId" value="${env.GOOGLE_ADS_CUSTOMER_ID || ''}" placeholder="VD: 1234567890" />
        </div>
        <div>
          <label>Login Customer ID / MCC ID (để trùng Customer ID nếu không qua MCC)</label>
          <input id="loginCustomerId" value="${env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || ''}" placeholder="VD: 9876543210" />
        </div>
      </div>
      <button onclick="runKeywordTest()" id="testBtn">Test Tra Cứu Từ Khóa Ngay</button>
      <div id="testResult"></div>
    </div>
  </div>

  <script>
    const hasToken = ${JSON.stringify(hasToken)};
    let loadedAccounts = [];

    async function saveConfig() {
      const clientId = document.getElementById('clientId').value.trim();
      const clientSecret = document.getElementById('clientSecret').value.trim();
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, clientSecret })
      });
      const data = await res.json();
      if (data.ok) {
        document.getElementById('cfgMsg').textContent = 'Đã lưu thành công! Giờ bạn có thể bấm Đăng nhập ở Bước 2.';
        setTimeout(() => location.reload(), 700);
      }
    }

    async function loadAccounts() {
      const area = document.getElementById('accountsArea');
      area.innerHTML = '<div style="color:#94a3b8;font-size:13px;">Đang quét danh sách tài khoản Google Ads...</div>';
      const res = await fetch('/api/accounts');
      const data = await res.json();
      if (!data.ok) {
        area.innerHTML = '<pre>' + JSON.stringify(data, null, 2) + '</pre>';
        return;
      }
      loadedAccounts = data.accounts || [];
      const sel = document.getElementById('accountSelect');
      sel.innerHTML = '<option value="">-- Chọn 1 tài khoản con (Client Account) để gọi Keyword Planner --</option>';
      let firstClient = null;
      loadedAccounts.forEach((acc, idx) => {
        const tag = acc.isManager ? '[MCC Quản lý - Không gọi trực tiếp]' : (acc.isTest ? '[Tài khoản Test]' : '[' + acc.status + ']');
        const opt = document.createElement('option');
        opt.value = idx;
        opt.textContent = tag + ' ' + acc.name + ' (' + acc.customerId + (acc.currency ? ' - ' + acc.currency : '') + ')';
        if (acc.isManager) opt.disabled = true;
        sel.appendChild(opt);
        if (!acc.isManager && !firstClient) firstClient = idx;
      });
      if (firstClient !== null && !document.getElementById('customerId').value) {
        sel.value = firstClient;
        onSelectAccount();
      }
      area.innerHTML = '<div style="font-size:13px;color:#86efac;">Kết nối API <b>' + data.apiVersion + '</b> thành công! Tìm thấy <b>' + loadedAccounts.length + '</b> tài khoản liên kết.</div>';
    }

    function onSelectAccount() {
      const idx = document.getElementById('accountSelect').value;
      if (idx === '' || !loadedAccounts[idx]) return;
      const acc = loadedAccounts[idx];
      document.getElementById('customerId').value = acc.customerId;
      document.getElementById('loginCustomerId').value = acc.loginCustomerId;
    }

    async function runKeywordTest() {
      const btn = document.getElementById('testBtn');
      const out = document.getElementById('testResult');
      btn.disabled = true;
      out.innerHTML = '<div style="margin-top:12px;color:#94a3b8;">Đang gọi KeywordPlanIdeaService...</div>';
      try {
        const customerId = document.getElementById('customerId').value.trim();
        const loginCustomerId = document.getElementById('loginCustomerId').value.trim();
        const keywords = document.getElementById('keywords').value.split(',').map(s => s.trim()).filter(Boolean);
        const res = await fetch('/api/test-keywords', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ customerId, loginCustomerId, keywords })
        });
        const data = await res.json();
        if (!data.ok) {
          out.innerHTML = '<pre>' + JSON.stringify(data, null, 2) + '</pre>';
          return;
        }
        const statusBanner = data.isGranular
          ? '<div class="alert alert-ok"><b>KẾT QUẢ TUYỆT VỜI:</b> Tài khoản Google Ads này trả về <b>số liệu Search Volume chính xác từng tháng (12 tháng)</b> và giá thầu CPC chi tiết! Bạn có thể dùng làm nguồn dữ liệu chính chủ miễn phí 100%.</div>'
          : '<div class="alert alert-warn"><b>LƯU Ý:</b> API gọi thành công nhưng tài khoản Ads này đang trả về <b>số liệu làm tròn theo khoảng bậc (100, 1.000, 10.000...)</b> do tài khoản chưa có chi tiêu chiến dịch đang hoạt động đủ ngưỡng. Khi đó nên đổi sang tài khoản con có chi tiêu hoặc kết hợp DataForSEO để lấy Volume chính xác.</div>';

        const rowsHtml = data.results.map(r => {
          const maxM = Math.max(1, ...(r.monthly || []).map(m => m.searches || 0));
          const bars = (r.monthly || []).map(m => {
            const h = Math.max(2, Math.round(((m.searches || 0) / maxM) * 24));
            return '<span class="bar" style="height:' + h + 'px" title="' + m.label + ': ' + (m.searches ?? '-') + '"></span>';
          }).join('');
          const lastMonth = r.monthly?.length ? r.monthly[r.monthly.length - 1] : null;
          return '<tr>' +
            '<td><b>' + r.keyword + '</b></td>' +
            '<td class="num">' + (r.avgMonthlySearches != null ? r.avgMonthlySearches.toLocaleString('vi-VN') : '-') + '</td>' +
            '<td>' + bars + (lastMonth ? ' <span style="color:#94a3b8;font-size:11px;margin-left:4px;">(' + lastMonth.label + ': ' + (lastMonth.searches?.toLocaleString('vi-VN') ?? '-') + ')</span>' : '') + '</td>' +
            '<td>' + r.competition + (r.competitionIndex != null ? ' (' + r.competitionIndex + '/100)' : '') + '</td>' +
            '<td class="num">' + (r.lowBid != null ? r.lowBid.toLocaleString('vi-VN') : '-') + ' - ' + (r.highBid != null ? r.highBid.toLocaleString('vi-VN') : '-') + '</td>' +
          '</tr>';
        }).join('');

        out.innerHTML = statusBanner +
          '<table><thead><tr><th>Từ khóa</th><th class="num">Volume TB/tháng</th><th>Xu hướng 12 tháng</th><th>Cạnh tranh Ads</th><th class="num">CPC Top trang (Đơn vị tiền TK)</th></tr></thead><tbody>' +
          rowsHtml + '</tbody></table>';
      } finally {
        btn.disabled = false;
      }
    }

    if (hasToken) loadAccounts();
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/config') {
      const body = await readBody(req);
      updateEnv({
        GOOGLE_CLIENT_ID: body.clientId || '',
        GOOGLE_CLIENT_SECRET: body.clientSecret || '',
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/auth/google/start') {
      const env = readEnv();
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Vui lòng nhập và Lưu GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET ở Bước 1 trước.');
        return;
      }
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/adwords');
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      res.writeHead(302, { Location: authUrl.toString() });
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/auth/google/callback') {
      const code = url.searchParams.get('code');
      const oauthErr = url.searchParams.get('error');
      if (oauthErr || !code) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Đăng nhập OAuth thất bại: ${oauthErr || 'Không nhận được authorization code'}`);
        return;
      }
      const env = readEnv();
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: REDIRECT_URI,
          grant_type: 'authorization_code',
        }),
      });
      const tokenData = await tokenResp.json();
      if (!tokenResp.ok) {
        sendJson(res, 400, { ok: false, error: tokenData });
        return;
      }
      saveTokens({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expiry_date: Date.now() + (tokenData.expires_in || 3500) * 1000,
      });
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/accounts') {
      const result = await listAccounts();
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/test-keywords') {
      const body = await readBody(req);
      if (body.customerId) {
        updateEnv({
          GOOGLE_ADS_CUSTOMER_ID: String(body.customerId).replace(/\D/g, ''),
          GOOGLE_ADS_LOGIN_CUSTOMER_ID: String(body.loginCustomerId || body.customerId).replace(/\D/g, ''),
        });
      }
      const result = await generateKeywords(body);
      sendJson(res, 200, result);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { ok: false, message: err.message, stack: err.stack });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n[LỖI] Cổng ${PORT} đang được sử dụng bởi tiến trình khác. Hãy tắt tiến trình đang chiếm cổng ${PORT} rồi chạy lại.\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`\n=============================================================`);
  console.log(`  Công cụ test Google Ads API đang chạy tại: http://localhost:${PORT}`);
  console.log(`  Redirect URI cho OAuth Client: ${REDIRECT_URI}`);
  console.log(`=============================================================\n`);
});

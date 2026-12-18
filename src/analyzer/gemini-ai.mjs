import { readEnv, updateEnv } from '../config.mjs';
import {
  getCurrentPacificDateKey,
  listGeminiAccounts,
  getGeminiAccountById,
  upsertGeminiAccount,
  recordGeminiAccountUsage,
  markGeminiAccountRateLimited,
} from '../db.mjs';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

let cachedWorkingModel = null;
let cachedModelsAt = 0;
let cachedChatCatalog = null;
let cachedChatCatalogAt = 0;

// ============================================================================
// Multi-Account Gemini Key Pool Migration & Synchronization
// ============================================================================

export function ensureLegacyGeminiKeyMigrated() {
  const existing = listGeminiAccounts({ includeRawKey: true });
  if (existing.length > 0) return existing;
  const env = readEnv();
  if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()) {
    upsertGeminiAccount({
      label: 'Tài khoản mặc định (.env)',
      apiKey: env.GEMINI_API_KEY.trim(),
      status: 'active',
      isPrimary: true,
      activeModel: env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    });
    return listGeminiAccounts({ includeRawKey: true });
  }
  return [];
}

export function syncPrimaryGeminiKeyToEnv() {
  const all = listGeminiAccounts({ includeRawKey: true });
  const primary =
    all.find((a) => a.isPrimary && a.status !== 'invalid') ||
    all.find((a) => a.status === 'active') ||
    all[0] ||
    null;
  const currentEnvKey = String(readEnv().GEMINI_API_KEY || '').trim();
  const nextEnvKey = primary?.apiKey || '';
  if (currentEnvKey !== nextEnvKey) {
    updateEnv({ GEMINI_API_KEY: nextEnvKey });
  }
  return primary;
}

function getOrderedReadyGeminiAccounts() {
  const all = ensureLegacyGeminiKeyMigrated();
  const now = Date.now();
  // First tier: active & not in temporary RPM cooldown
  const readyNow = all.filter((a) => a.status === 'active' && (!a.cooldownUntil || a.cooldownUntil <= now));
  // Second tier: active keys in brief RPM cooldown (used as last resort before failing completely)
  const cooling = all
    .filter((a) => a.status === 'active' && a.cooldownUntil > now)
    .sort((a, b) => a.cooldownUntil - b.cooldownUntil);
  return [...readyNow, ...cooling];
}

export function getGeminiStatus() {
  const accounts = ensureLegacyGeminiKeyMigrated();
  const activeAccounts = accounts.filter((a) => a.status === 'active');
  const readyNowAccounts = activeAccounts.filter((a) => !a.isCoolingDown);
  const primary =
    accounts.find((a) => a.isPrimary && a.status === 'active') ||
    activeAccounts[0] ||
    accounts[0] ||
    null;
  const todayCallsTotal = accounts.reduce((s, a) => s + Number(a.todayCalls || 0), 0);

  return {
    configured: activeAccounts.length > 0,
    activeModel: cachedWorkingModel || primary?.activeModel || readEnv().GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    totalAccounts: accounts.length,
    activeCount: activeAccounts.length,
    readyNowCount: readyNowAccounts.length,
    todayCallsTotal,
    primaryLabel: primary?.label || '',
  };
}

export function getGeminiPoolOverview() {
  ensureLegacyGeminiKeyMigrated();
  const accounts = listGeminiAccounts({ includeRawKey: false });
  const activeAccounts = accounts.filter((a) => a.status === 'active');
  const readyNowAccounts = activeAccounts.filter((a) => !a.isCoolingDown);
  const exhaustedAccounts = accounts.filter((a) => a.status === 'quota_exhausted');
  const todayCallsTotal = accounts.reduce((s, a) => s + Number(a.todayCalls || 0), 0);
  const lifetimeCallsTotal = accounts.reduce((s, a) => s + Number(a.totalCalls || 0), 0);

  return {
    accounts,
    totalAccounts: accounts.length,
    activeCount: activeAccounts.length,
    readyNowCount: readyNowAccounts.length,
    exhaustedCount: exhaustedAccounts.length,
    todayCallsTotal,
    lifetimeCallsTotal,
    pacificDate: getCurrentPacificDateKey(),
  };
}

// ============================================================================
// Error Classification & Model Discovery Helpers
// ============================================================================

function classifyGeminiHttpError(status, rawMessage = '') {
  const msg = String(rawMessage || '');
  const isInvalidKey =
    status === 401 ||
    (status === 400 && /api_key_invalid|api key not valid|invalid api key/i.test(msg)) ||
    (status === 403 && /api key|permission_denied|unregistered callers|suspended/i.test(msg));

  const isTransientOverload =
    status === 503 ||
    status === 502 ||
    status === 504 ||
    status === 500 ||
    /high demand|overloaded|unavailable|try again later|temporarily|internal error/i.test(msg);

  const isQuotaOrRate =
    status === 429 || /quota|rate|exhausted|resource_exhausted|too many requests|billing/i.test(msg);

  const isDailyQuota =
    isQuotaOrRate &&
    /perday|per_day|per day|daily|generaterequestsperday|rpd/i.test(msg);

  return {
    isInvalidKey,
    isTransientOverload,
    isQuotaOrRate,
    isDailyQuota,
  };
}

function scoreGeminiModelName(shortName = '') {
  const n = shortName.toLowerCase();
  if (!n.startsWith('gemini-')) return -100;
  if (
    /(embedding|imagen|image|banana|lyria|veo|tts|audio|live|transcribe|aqa|vision|bisheng|robotics|learnlm|computer-use|omni)/i.test(
      n
    )
  ) {
    return -100;
  }
  if (/^gemini-4-(carbon|neon|argon)/i.test(n) || /^gemini-3\.1-pro-preview/i.test(n)) {
    return -100;
  }
  if (n === 'gemini-4-hydrogen' || n.startsWith('gemini-4-hydrogen-')) {
    return 520;
  }

  let score = 0;
  const verMatch = n.match(/^gemini-(\d+(?:\.\d+)?)/);
  if (verMatch) {
    score += parseFloat(verMatch[1]) * 100;
  } else if (n === 'gemini-flash-latest') {
    score += 375;
  }
  if (n.includes('flash') && !n.includes('lite')) score += 40;
  else if (n.includes('flash-lite')) score += 20;
  else if (n.includes('hydrogen')) score += 45;
  else if (n.includes('pro')) score += 10;

  if (!n.includes('preview') && !n.includes('exp')) score += 12;
  return score;
}

export async function discoverAvailableGeminiModels(apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`Không thể xác thực Gemini API Key (${resp.status}): ${msg}`);
  }

  const candidates = (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .map((name) => ({ name, score: scoreGeminiModelName(name) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return candidates.map((c) => c.name);
}

async function getOrderedCandidateModels(apiKey) {
  const env = readEnv();
  const preferred = [];
  if (env.GEMINI_MODEL) preferred.push(env.GEMINI_MODEL.replace(/^models\//, ''));
  if (cachedWorkingModel && Date.now() - cachedModelsAt < 6 * 3600 * 1000) {
    preferred.push(cachedWorkingModel);
  }
  preferred.push(
    DEFAULT_GEMINI_MODEL,
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest'
  );

  try {
    const liveModels = await discoverAvailableGeminiModels(apiKey);
    for (const m of liveModels) {
      if (!preferred.includes(m)) preferred.push(m);
    }
  } catch {
    // Fallback to preferred list if models endpoint fails transiently
  }
  return Array.from(new Set(preferred));
}

// ============================================================================
// Multi-Account Key Verification & Pool Scanning
// ============================================================================

export async function verifyAndSyncGeminiKey({ id, label, apiKey, setAsPrimary } = {}) {
  const existing = id ? getGeminiAccountById(id, true) : null;
  const resolvedKey =
    apiKey && !String(apiKey).includes('••••') ? String(apiKey).trim() : (existing?.apiKey || '');
  if (!resolvedKey) {
    throw new Error('Vui lòng dán mã GEMINI_API_KEY (AIzaSy...) từ Google AI Studio.');
  }

  const now = Date.now();
  let liveModels = [];
  try {
    liveModels = await discoverAvailableGeminiModels(resolvedKey);
  } catch (err) {
    const errMsg = String(err?.message || err);
    const isInvalid = /400|401|403|api_key_invalid|not valid/i.test(errMsg);
    const saved = upsertGeminiAccount({
      id: existing?.id,
      label: label ?? existing?.label ?? 'Tài khoản Gemini AI',
      apiKey: resolvedKey,
      status: isInvalid ? 'invalid' : 'active',
      isPrimary: setAsPrimary,
      lastCheckedAt: now,
      lastError: errMsg,
    });
    syncPrimaryGeminiKeyToEnv();
    return {
      ok: false,
      error: errMsg,
      account: saved,
    };
  }

  const ordered = liveModels.includes(DEFAULT_GEMINI_MODEL)
    ? [DEFAULT_GEMINI_MODEL, ...liveModels.filter((m) => m !== DEFAULT_GEMINI_MODEL)]
    : liveModels.length > 0
      ? liveModels
      : [DEFAULT_GEMINI_MODEL, 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];

  let verifiedModel = null;
  let lastErr = '';
  let lastStatus = 200;

  for (const model of ordered.slice(0, 4)) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(resolvedKey)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Trả lời đúng 1 từ: OK' }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 },
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      verifiedModel = model;
      cachedWorkingModel = model;
      cachedModelsAt = Date.now();
      break;
    }
    lastStatus = resp.status;
    lastErr = data.error?.message || `HTTP ${resp.status}`;
  }

  if (!verifiedModel) {
    const cls = classifyGeminiHttpError(lastStatus, lastErr);
    const nextStatus = cls.isInvalidKey
      ? 'invalid'
      : cls.isQuotaOrRate
        ? 'quota_exhausted'
        : 'active';
    const saved = upsertGeminiAccount({
      id: existing?.id,
      label: label ?? existing?.label ?? 'Tài khoản Gemini AI',
      apiKey: resolvedKey,
      status: nextStatus,
      isPrimary: setAsPrimary,
      availableModelsCount: liveModels.length,
      lastCheckedAt: now,
      lastError: lastErr,
    });
    syncPrimaryGeminiKeyToEnv();
    return {
      ok: false,
      error: `Khóa tồn tại (${liveModels.length} model) nhưng hiện chưa gọi được: ${lastErr}`,
      account: saved,
    };
  }

  const saved = upsertGeminiAccount({
    id: existing?.id,
    label: label ?? existing?.label ?? 'Tài khoản Gemini AI',
    apiKey: resolvedKey,
    status: 'active',
    isPrimary: setAsPrimary,
    cooldownUntil: 0,
    availableModelsCount: liveModels.length,
    activeModel: verifiedModel,
    lastCheckedAt: now,
    lastError: '',
  });
  syncPrimaryGeminiKeyToEnv();
  cachedChatCatalog = null;

  return {
    ok: true,
    verifiedModel,
    availableCount: liveModels.length,
    topModels: ordered.slice(0, 5),
    resolvedKey,
    account: saved,
  };
}

export async function scanAllGeminiAccounts() {
  ensureLegacyGeminiKeyMigrated();
  const all = listGeminiAccounts({ includeRawKey: true });
  const targets = all.filter((a) => a.status !== 'paused');
  const results = [];
  for (const acc of targets) {
    const r = await verifyAndSyncGeminiKey({ id: acc.id });
    results.push(r);
  }
  return {
    scannedCount: results.length,
    okCount: results.filter((r) => r.ok).length,
    ...getGeminiPoolOverview(),
  };
}

export async function testGeminiConnection({ apiKey: overrideKey, label = 'Tài khoản Gemini AI' } = {}) {
  ensureLegacyGeminiKeyMigrated();
  const env = readEnv();
  const resolvedKey =
    overrideKey !== undefined && !String(overrideKey).includes('••••')
      ? String(overrideKey).trim()
      : (getOrderedReadyGeminiAccounts()[0]?.apiKey || env.GEMINI_API_KEY || '');

  if (!resolvedKey) {
    throw new Error('Vui lòng dán GEMINI_API_KEY từ Google AI Studio trước khi kiểm tra.');
  }

  const res = await verifyAndSyncGeminiKey({
    label,
    apiKey: resolvedKey,
  });
  if (!res.ok) {
    throw new Error(res.error || 'Không thể xác thực GEMINI_API_KEY.');
  }

  return {
    verified: true,
    resolvedKey: res.resolvedKey,
    activeModel: res.verifiedModel,
    availableCount: res.availableCount,
    topModels: res.topModels,
    account: res.account,
  };
}

// ============================================================================
// Keyword Clustering Engine (Multi-Key Pool × Multi-Model Cascade)
// ============================================================================

export async function analyzeKeywordsWithGemini(keywords = [], domainContext = '', existingClusters = []) {
  const accounts = getOrderedReadyGeminiAccounts();
  if (accounts.length === 0) {
    throw new Error('Chưa có khóa GEMINI_API_KEY nào khả dụng (chưa nạp khóa hoặc toàn bộ khóa đã hết lượt / tạm tắt).');
  }

  const sample = keywords.slice(0, 80);
  if (sample.length === 0) return [];

  const cleanExistingClusters = Array.isArray(existingClusters)
    ? existingClusters
        .filter((c) => c && c.clusterName)
        .slice(0, 65)
        .map((c) => ({
          clusterName: String(c.clusterName).trim(),
          pageType: String(c.pageType || 'Category').trim(),
          suggestedSlug: String(c.suggestedSlug || '').trim(),
        }))
    : [];

  const existingClustersGuidance =
    cleanExistingClusters.length > 0
      ? `\nCác cụm trang đích ĐÃ TỒN TẠI từ các lô trước (BẮT BUỘC tái sử dụng ĐÚNG nguyên văn "clusterName", "pageType" và "suggestedSlug" dưới đây nếu từ khóa thuộc cùng chủ đề/trang đích để gộp thống nhất 100%, chỉ tạo cụm mới khi thực sự cần URL mới):\n${JSON.stringify(cleanExistingClusters)}\n`
      : '';

  const prompt = `Bạn là Chuyên gia Quy hoạch SEO E-commerce & Sản phẩm tại thị trường Việt Nam.
${domainContext ? `Website mục tiêu: ${domainContext}` : ''}
Hãy phân tích danh sách từ khóa dưới đây để gom cụm chủ đề chống ăn thịt từ khóa (Keyword Cannibalization) và định tuyến loại trang đích chuẩn SEO.
${existingClustersGuidance}
Quy tắc gán "pageType" (chỉ chọn 1 trong 3 giá trị chính xác):
- "Category": Mọi trang danh mục gom danh sách sản phẩm — bao gồm danh mục gốc, danh mục hãng, danh mục con theo tầm giá / nhu cầu / thông số (VD: laptop gaming, laptop dell, laptop asus dưới 15 triệu, màn hình 27 inch 2k).
- "Product_SKU": Trang chi tiết 1 dòng/mã sản phẩm cụ thể (VD: lenovo legion 5, msi katana gf66, iphone 16 pro max).
- "Blog_Guide": Bài viết tư vấn, top list, so sánh, hướng dẫn, review (VD: top laptop cho sinh viên, nên mua màn hình hãng nào).

Quy tắc gán "intent" (chỉ chọn 1 trong 4): "Transactional", "Commercial", "Informational", "Navigational".

Trả về ĐÚNG định dạng JSON Array (không bọc markdown), mỗi phần tử gồm:
{
  "keyword": "từ khóa gốc viết thường",
  "clusterName": "Tên cụm trang đích tiếng Việt có dấu ngắn gọn (các từ khóa nên gộp chung 1 URL thì đặt CÙNG clusterName)",
  "pageType": "Category | Product_SKU | Blog_Guide",
  "intent": "Transactional | Commercial | Informational | Navigational",
  "brand": "Tên thương hiệu nếu có hoặc chuỗi rỗng",
  "priceSegment": "Phân khúc giá nếu có hoặc chuỗi rỗng",
  "suggestedSlug": "/duong-dan-goi-y"
}

Danh sách từ khóa cần phân tích:
${JSON.stringify(sample)}`;

  const models = (await getOrderedCandidateModels(accounts[0].apiKey)).slice(0, 5);
  let lastError = null;

  // Outer loop by model, inner loop across ready accounts so top-tier model quality is preserved across all keys first
  const deadAccIds = new Set();

  for (const model of models) {
    for (const acc of accounts) {
      if (deadAccIds.has(acc.id)) continue;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(acc.apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const errMsg = data.error?.message || `HTTP ${resp.status}`;
        lastError = `[${acc.label}] ${errMsg}`;
        const cls = classifyGeminiHttpError(resp.status, errMsg);
        if (cls.isInvalidKey) {
          markGeminiAccountRateLimited(acc.id, { isInvalidKey: true, errorMessage: errMsg });
          deadAccIds.add(acc.id);
          continue;
        }
        if (cls.isTransientOverload) {
          // Server-wide cluster overload on this model -> break inner account loop and try next model immediately
          break;
        }
        if (cls.isQuotaOrRate) {
          if (cls.isDailyQuota) {
            // Only mark full account daily exhausted if it also fails fallback models, otherwise try next account on this model
            markGeminiAccountRateLimited(acc.id, { isDailyExhausted: false, cooldownMs: 60_000, errorMessage: `[${model}] ${errMsg}` });
          } else {
            markGeminiAccountRateLimited(acc.id, { isDailyExhausted: false, cooldownMs: 65_000, errorMessage: `[${model}] ${errMsg}` });
          }
          continue;
        }
        continue;
      }

      const parts = data.candidates?.[0]?.content?.parts || [];
      const rawText =
        parts
          .filter((p) => !p?.thought && typeof p?.text === 'string')
          .map((p) => p.text)
          .join('') ||
        parts[0]?.text ||
        '[]';
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      try {
        const parsed = JSON.parse(cleaned);
        if (Array.isArray(parsed)) {
          cachedWorkingModel = model;
          cachedModelsAt = Date.now();
          recordGeminiAccountUsage(acc.id, { modelUsed: model });
          return parsed.map((row) =>
            row && row.pageType === 'Filter' ? { ...row, pageType: 'Category' } : row
          );
        }
      } catch (parseErr) {
        lastError = `Lỗi đọc JSON từ ${model}: ${parseErr.message}`;
      }
    }
  }

  throw new Error(`Gemini API lỗi trên toàn bộ khóa khả dụng: ${lastError || 'Không phân tích được phản hồi JSON'}`);
}

// ============================================================================
// Interactive Multi-Model & Multi-Key Gemini AI Chat Widget Engine
// ============================================================================

const KNOWN_CHAT_MODEL_META = {
  'gemini-4-hydrogen': { label: 'Gemini 4 Hydrogen (Thế hệ 4 • Mặc định)', tier: 'free', priority: 100 },
  'gemini-3.8-flash': { label: 'Gemini 3.8 Flash (Nhanh & Ổn định)', tier: 'free', priority: 95 },
  'gemini-3.7-flash': { label: 'Gemini 3.7 Flash', tier: 'free', priority: 90 },
  'gemini-3.6-flash': { label: 'Gemini 3.6 Flash', tier: 'free', priority: 88 },
  'gemini-3.5-flash-lite': { label: 'Gemini 3.5 Flash-Lite (Siêu tốc • Tiết kiệm quota)', tier: 'free', priority: 85 },
  'gemini-3.1-flash-lite': { label: 'Gemini 3.1 Flash-Lite', tier: 'free', priority: 82 },
  'gemini-3-flash-preview': { label: 'Gemini 3 Flash Preview', tier: 'free', priority: 78 },
  'gemini-2.5-flash-lite': { label: 'Gemini 2.5 Flash-Lite', tier: 'free', priority: 74 },
  'gemini-flash-latest': { label: 'Gemini Flash Latest (Auto)', tier: 'free', priority: 72 },
  'gemini-4-argon': { label: 'Gemini 4 Argon (Paid Billing)', tier: 'paid', priority: 40 },
  'gemini-4-carbon': { label: 'Gemini 4 Carbon (Paid Billing)', tier: 'paid', priority: 38 },
  'gemini-4-neon': { label: 'Gemini 4 Neon (Paid Billing)', tier: 'paid', priority: 36 },
  'gemini-3.1-pro-preview': { label: 'Gemini 3.1 Pro Preview (Paid Billing)', tier: 'paid', priority: 34 },
};

const DEFAULT_FREE_CHAT_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
];

export async function listSelectableGeminiChatModels(forceRefresh = false) {
  const readyAccs = getOrderedReadyGeminiAccounts();
  const apiKey = readyAccs[0]?.apiKey || readEnv().GEMINI_API_KEY || '';
  if (!forceRefresh && cachedChatCatalog && Date.now() - cachedChatCatalogAt < 30 * 60 * 1000) {
    return cachedChatCatalog;
  }

  const foundNames = new Set(DEFAULT_FREE_CHAT_MODELS);
  if (apiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const data = await resp.json();
        for (const m of data.models || []) {
          if (!(m.supportedGenerationMethods || []).includes('generateContent')) continue;
          const shortName = String(m.name || '').replace(/^models\//, '');
          if (
            /^(gemini-|gemma-)/i.test(shortName) &&
            !/(embedding|imagen|image|banana|lyria|veo|tts|audio|live|transcribe|aqa|vision|bisheng|robotics|learnlm|computer-use|customtools)/i.test(
              shortName
            )
          ) {
            foundNames.add(shortName);
          }
        }
      }
    } catch {
      // Keep default catalog if offline or transient error
    }
  }

  const items = Array.from(foundNames).map((id) => {
    const known = KNOWN_CHAT_MODEL_META[id];
    if (known) {
      return {
        id,
        label: known.label,
        tier: known.tier,
        priority: known.priority,
        isDefault: id === DEFAULT_GEMINI_MODEL,
      };
    }
    const isPaid = /^gemini-4-(carbon|neon|argon)/i.test(id) || /pro|omni|ultra/i.test(id);
    return {
      id,
      label: `${id}${isPaid ? ' (Paid)' : ''}`,
      tier: isPaid ? 'paid' : 'free',
      priority: isPaid ? 20 : 60,
      isDefault: id === DEFAULT_GEMINI_MODEL,
    };
  });

  items.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'free' ? -1 : 1;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.id.localeCompare(b.id);
  });

  cachedChatCatalog = items;
  cachedChatCatalogAt = Date.now();
  return items;
}

export async function sendGeminiChatTurn({
  model = DEFAULT_GEMINI_MODEL,
  historyMessages = [],
  userMessage = '',
  pageContext = '',
} = {}) {
  const accounts = getOrderedReadyGeminiAccounts();
  if (accounts.length === 0) {
    throw new Error(
      'Chưa có khóa GEMINI_API_KEY nào khả dụng (chưa cấu hình hoặc toàn bộ khóa đã hết lượt / tạm tắt). Hãy mở ⚙ Cài đặt API → Tab Gemini AI để thêm hoặc bật khóa!'
    );
  }

  const cleanMsg = String(userMessage || '').trim();
  if (!cleanMsg) {
    throw new Error('Vui lòng nhập nội dung câu hỏi.');
  }

  const env = readEnv();
  const targetModel = String(model || env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL)
    .trim()
    .replace(/^models\//, '');

  const sysLines = [
    'Bạn là Trợ lý AI thông minh tích hợp trực tiếp trong ứng dụng "Keyword Planner SEO" (chuyên sâu về SEO E-commerce Việt Nam, Google Ads Keyword Planner, Check Rank SERP, Google Search Console, Google Analytics 4, Content Marketing & Kỹ thuật Web, đồng thời sẵn sàng giải đáp mọi câu hỏi đa lĩnh vực khác của người dùng).',
    'Phong cách trả lời: Chính xác, súc tích, thực chiến, trình bày rõ ràng bằng tiếng Việt (dùng danh sách, in đậm hoặc bảng Markdown gọn đẹp khi so sánh/lập dàn ý). Không bịa đặt số liệu nếu không có trong ngữ cảnh.',
  ];
  if (pageContext && String(pageContext).trim()) {
    sysLines.push(
      '\n--- NGỮ CẢNH DỮ LIỆU TRANG HIỆN TẠI NGƯỜI DÙNG ĐANG MỞ TRÊN MÀN HÌNH ---\n' +
        String(pageContext).trim().slice(0, 12000)
    );
  }

  const contents = [];
  const recent = (Array.isArray(historyMessages) ? historyMessages : []).slice(-20);
  for (const m of recent) {
    const role = m?.role === 'model' || m?.role === 'assistant' ? 'model' : 'user';
    const text = String(m?.text || '').trim();
    if (!text) continue;
    if (contents.length > 0 && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += '\n\n' + text;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }

  if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
    contents[contents.length - 1].parts[0].text += '\n\n' + cleanMsg;
  } else {
    contents.push({ role: 'user', parts: [{ text: cleanMsg }] });
  }

  const isPaidTarget =
    KNOWN_CHAT_MODEL_META[targetModel]?.tier === 'paid' ||
    /^gemini-4-(carbon|neon|argon)/i.test(targetModel) ||
    /pro|omni|ultra/i.test(targetModel);

  const modelCascade = isPaidTarget
    ? [targetModel]
    : [
        targetModel,
        ...[
          'gemini-3.8-flash',
          'gemini-3.7-flash',
          'gemini-3.6-flash',
          'gemini-3.5-flash-lite',
          'gemini-flash-latest',
          'gemini-2.5-flash-lite',
        ].filter((m) => m !== targetModel),
      ];

  const requestPayload = JSON.stringify({
    systemInstruction: {
      parts: [{ text: sysLines.join('\n') }],
    },
    contents,
    generationConfig: {
      temperature: 0.45,
    },
  });

  const callModelWithKey = async (candidateModel, apiKey) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestPayload,
    });
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };

  const primaryAccountId = accounts[0].id;
  const deadAccIds = new Set();
  const accDailyHitCount = new Map();
  let lastRawErr = '';
  let lastStatus = 500;

  // 2-D Rotation:
  // Outer loop: targetModel first (trying ALL ready keys in pool so user gets targetModel quality across every Gmail key!),
  // then Free-Tier backup models if targetModel is overloaded or exhausted across all keys.
  for (let mIdx = 0; mIdx < modelCascade.length; mIdx++) {
    const candidateModel = modelCascade[mIdx];

    for (let aIdx = 0; aIdx < accounts.length; aIdx++) {
      const acc = accounts[aIdx];
      if (deadAccIds.has(acc.id)) continue;

      let { resp, data } = await callModelWithKey(candidateModel, acc.apiKey);
      lastStatus = resp.status;
      lastRawErr = data?.error?.message || `HTTP ${resp.status}`;

      // Fast 600ms single retry on the primary key for transient 503 High Demand spikes on targetModel
      if (!resp.ok && mIdx === 0 && aIdx === 0) {
        const cls0 = classifyGeminiHttpError(resp.status, lastRawErr);
        if (cls0.isTransientOverload) {
          await new Promise((r) => setTimeout(r, 600));
          const retry = await callModelWithKey(candidateModel, acc.apiKey);
          resp = retry.resp;
          data = retry.data;
          lastStatus = resp.status;
          lastRawErr = data?.error?.message || `HTTP ${resp.status}`;
        }
      }

      if (resp.ok) {
        const parts = data.candidates?.[0]?.content?.parts || [];
        const replyText =
          parts
            .filter((p) => !p?.thought && typeof p?.text === 'string')
            .map((p) => p.text)
            .join('')
            .trim() ||
          parts[0]?.text?.trim() ||
          '';

        if (!replyText) {
          const blockReason = data.promptFeedback?.blockReason || data.candidates?.[0]?.finishReason || 'EMPTY_RESPONSE';
          lastRawErr = `Model "${candidateModel}" không trả về văn bản (${blockReason}).`;
          continue;
        }

        cachedWorkingModel = candidateModel;
        cachedModelsAt = Date.now();
        recordGeminiAccountUsage(acc.id, { modelUsed: candidateModel });

        return {
          replyText,
          modelUsed: candidateModel,
          requestedModel: targetModel,
          fallbackFrom: candidateModel !== targetModel ? targetModel : '',
          accountId: acc.id,
          accountLabel: acc.label,
          rotatedAccount: acc.id !== primaryAccountId,
          poolSize: accounts.length,
        };
      }

      const cls = classifyGeminiHttpError(resp.status, lastRawErr);
      if (cls.isInvalidKey) {
        markGeminiAccountRateLimited(acc.id, { isInvalidKey: true, errorMessage: lastRawErr });
        deadAccIds.add(acc.id);
        continue;
      }

      if (cls.isTransientOverload) {
        // Server-wide cluster overload on candidateModel -> skip hitting same overloaded model with remaining keys, jump to next backup model
        break;
      }

      if (cls.isQuotaOrRate) {
        if (cls.isDailyQuota && !isPaidTarget) {
          const hits = (accDailyHitCount.get(acc.id) || 0) + 1;
          accDailyHitCount.set(acc.id, hits);
          if (hits >= 3) {
            markGeminiAccountRateLimited(acc.id, {
              isDailyExhausted: true,
              errorMessage: `Đã hết hạn mức ngày trên các model Free (${lastRawErr})`,
            });
            deadAccIds.add(acc.id);
          } else {
            markGeminiAccountRateLimited(acc.id, {
              isDailyExhausted: false,
              cooldownMs: 45_000,
              errorMessage: `[${candidateModel}] Hết lượt ngày trên model này, tự xoay sang khóa/model kế tiếp.`,
            });
          }
        } else if (!isPaidTarget) {
          markGeminiAccountRateLimited(acc.id, {
            isDailyExhausted: false,
            cooldownMs: 65_000,
            errorMessage: `[${candidateModel}] Chạm trần RPM/phút (${lastRawErr})`,
          });
        }
        // Immediately rotate to next key in pool on the SAME requested model!
        continue;
      }
    }
  }

  if (lastStatus === 429 || /quota|rate|exhausted|billing/i.test(lastRawErr)) {
    if (isPaidTarget) {
      throw new Error(
        `Model "${targetModel}" thuộc gói Paid Tier (yêu cầu bật Billing trên Google Cloud). Hãy bấm nút chọn Model ngay khung soạn thảo để đổi sang "gemini-4-hydrogen" hoặc "gemini-3.8-flash" (Free Tier)!`
      );
    }
    throw new Error(
      `Toàn bộ ${accounts.length} khóa Gemini trong quỹ hiện đều đang chạm giới hạn tần suất (${lastRawErr}). Hãy thêm khóa từ Gmail khác hoặc chờ vài giây rồi gửi lại.`
    );
  }
  throw new Error(`Lỗi gọi model "${targetModel}": ${lastRawErr}`);
}

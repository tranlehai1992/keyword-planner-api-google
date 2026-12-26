/* global document, window, fetch, Blob, URL, FileReader, confirm */

const SAVED_PAGE_SIZE = Number(window.localStorage?.getItem('kp_page_size') || 50);
const SAVED_HISTORY_MONTHS = Number(window.localStorage?.getItem('kp_history_months') || 12);
const SAVED_RANK_DEPTH = Number(window.localStorage?.getItem('kp_rank_depth') || 50);

const state = {
  workspaceMode: 'quick', // 'quick' | 'project' | 'serp_list' | 'gsc' | 'ga4'
  activeLookupTab: 'ads_ideas', // 'ads_ideas' | 'suggest_combo' | 'bulk_metrics'
  featureSessions: {
    ads_ideas: null,
    suggest_combo: null,
    bulk_metrics: null,
    serp_list: null,
  },
  projects: [],
  activeProject: null,
  searchHistory: [],
  activeHistoryEntry: null,
  historyModalTab: 'keywords',
  saveOnlySelectedFlag: false,
  keywords: [],
  filteredKeywords: [],
  currentPageItems: [],
  selectedSet: new Set(),
  viewMode: 'flat', // 'flat' | 'cluster'
  sortBy: 'avgMonthlySearches',
  sortDir: 'desc',
  currentPage: 1,
  pageSize: [25, 50, 100, 200].includes(SAVED_PAGE_SIZE) ? SAVED_PAGE_SIZE : 50,
  historyMonths: [12, 24, 36, 48].includes(SAVED_HISTORY_MONTHS) ? SAVED_HISTORY_MONTHS : 12,
  providers: {
    googleAds: { ready: false },
    serper: { configured: false },
    dataForSeo: { configured: false },
    serpHub: { configured: false, preferredProvider: 'auto', activeLabel: 'Chưa bật' },
    gemini: { configured: false },
  },
  rankTargetDomain: window.localStorage?.getItem('kp_rank_domain') || '',
  rankCheckDepth: [30, 50, 100].includes(SAVED_RANK_DEPTH) ? SAVED_RANK_DEPTH : 50,
  editingProject: false,
  settingsAccounts: [],
  serperPool: { accounts: [], totalAccounts: 0, activeCount: 0, totalRemainingCredits: 0 },
  geminiPool: { accounts: [], totalAccounts: 0, activeCount: 0, todayCallsTotal: 0 },
  youtubePool: { accounts: [], totalAccounts: 0, activeCount: 0, totalDailyLimit: 0, todayUnitsUsed: 0, todayUnitsRemaining: 0 },
  uploadedCsvKeywords: [],
  uploadedCsvFileName: '',
  trendFocusKeyword: '',
  trendSeriesCache: null,
  deviceBreakdown: null,
  lastSearchedSeeds: new Set(),
  rankTierFilter: '', // '' | 'top3' | 'top5' | 'top4_5' | 'top6_10' | 'top10' | 'top4_10' | 'top11_30' | 'top31_100' | 'miss'
  themeMode: window.localStorage?.getItem('kp_theme_mode') || 'system',
  showInferred: window.localStorage?.getItem('kp_show_inferred') !== '0',
  trendCollapsed: window.localStorage?.getItem('kp_trend_collapsed') === '1',
  serpChartCollapsed: window.localStorage?.getItem('kp_serp_chart_collapsed') === '1',
  sidebarFilterExpanded: window.localStorage?.getItem('kp_sidebar_filter_open') === '1',
  analyticsSnapshots: [],
  projectAnalyticsOverlay: null,
  projectAnalyticsSyncing: false,
  projGscGapOpen: false,
  projGscGapSelected: new Set(),
  serpQueue: {
    jobs: [],
    isWorkerRunning: false,
    viewingJobId: null,
    userPinnedJob: false,
    nextSeq: 1,
  },
};

const COMP_LABELS = {
  HIGH: 'Cao',
  MEDIUM: 'TB',
  LOW: 'Thấp',
  UNSPECIFIED: '-',
};

const PAGE_TYPE_LABELS = {
  Category: 'Danh mục (Category)',
  Filter: 'Danh mục (Category)',
  Product_SKU: 'Sản phẩm (SKU)',
  Blog_Guide: 'Bài Blog / Tư vấn',
};

const INTENT_LABELS = {
  Transactional: 'Mua hàng',
  Commercial: 'Chọn mua',
  Informational: 'Thông tin',
  Navigational: 'Điều hướng',
};

const SERP_TYPE_LABELS = {
  Category_Page: 'Trang Danh mục',
  Filter_Page: 'Trang Danh mục',
  Product_SKU: 'Trang Sản phẩm',
  Blog_Guide: 'Bài Blog / Review',
  Marketplace: 'Sàn TMĐT',
  Other: 'Trang khác',
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  return Number(n).toLocaleString('vi-VN');
}

const ICON_COPY_SVG =
  '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const ICON_CHECK_SVG =
  '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>';
const ICON_PENCIL_MINI_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>';
const ICON_SYNC_MINI_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>';
const ICON_PAUSE_MINI_SVG =
  '<svg viewBox="0 0 24 24" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>';
const ICON_PLAY_MINI_SVG =
  '<svg viewBox="0 0 24 24" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
const ICON_TRASH_MINI_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>';

async function copyTextToClipboard(text) {
  if (window.navigator?.clipboard?.writeText) {
    await window.navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

function escClipboardAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Locale-proof Raw Table Clipboard Writer for Google Sheets (Vietnam & US Locales) + Excel TSV
async function copyRows2DForGoogleSheets(rows2D) {
  if (!Array.isArray(rows2D) || rows2D.length === 0) return;

  const tsvLines = [];
  const htmlRows = [];

  for (const row of rows2D) {
    const cells = Array.isArray(row) ? row : [];
    const tsvCells = [];
    const tdList = [];

    for (const val of cells) {
      if (val === null || val === undefined || val === '') {
        tsvCells.push('');
        tdList.push('<td></td>');
      } else if (typeof val === 'number' && Number.isFinite(val)) {
        tsvCells.push(String(val));
        const dsv = escClipboardAttr(JSON.stringify({ 1: 3, 3: val }));
        tdList.push(`<td data-sheets-value="${dsv}">${val}</td>`);
      } else {
        const cleanStr = String(val).replace(/[\t\r\n]+/g, ' ').trim();
        if (!cleanStr) {
          tsvCells.push('');
          tdList.push('<td></td>');
        } else {
          tsvCells.push(cleanStr);
          const dsv = escClipboardAttr(JSON.stringify({ 1: 2, 2: cleanStr }));
          tdList.push(`<td data-sheets-value="${dsv}">${escClipboardAttr(cleanStr)}</td>`);
        }
      }
    }

    tsvLines.push(tsvCells.join('\t'));
    htmlRows.push(`<tr>${tdList.join('')}</tr>`);
  }

  const tsvText = tsvLines.join('\r\n');
  const htmlText = `<google-sheets-html-origin><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr"><tbody>${htmlRows.join('')}</tbody></table>`;

  if (window.navigator?.clipboard?.write && typeof window.ClipboardItem === 'function') {
    try {
      const clipItem = new window.ClipboardItem({
        'text/plain': new Blob([tsvText], { type: 'text/plain' }),
        'text/html': new Blob([htmlText], { type: 'text/html' }),
      });
      await window.navigator.clipboard.write([clipItem]);
      return;
    } catch {
      // Fallback to plain TSV writeText if browser restricts HTML clipboard write
    }
  }

  await copyTextToClipboard(tsvText);
}

async function copySingleKeyword(event, encodedKw, btnEl) {
  if (event) event.stopPropagation();
  const kw = decodeURIComponent(encodedKw);
  try {
    await copyTextToClipboard(kw);
    if (btnEl) {
      btnEl.classList.add('copied');
      btnEl.innerHTML = ICON_CHECK_SVG;
      setTimeout(() => {
        btnEl.classList.remove('copied');
        btnEl.innerHTML = ICON_COPY_SVG;
      }, 1400);
    }
  } catch {
    showToast('Không thể copy tự động trên trình duyệt này.', 'error');
  }
}

async function copyRankUrl(event, encodedUrl, btnEl) {
  if (event) event.stopPropagation();
  const fullUrl = decodeURIComponent(encodedUrl);
  try {
    await copyTextToClipboard(fullUrl);
    if (btnEl) {
      btnEl.classList.add('copied');
      btnEl.innerHTML = ICON_CHECK_SVG;
      setTimeout(() => {
        btnEl.classList.remove('copied');
        btnEl.innerHTML = ICON_COPY_SVG;
      }, 1400);
    }
    showToast('Đã sao chép URL đang rank vào bộ nhớ tạm!', 'success');
  } catch {
    showToast('Không thể copy URL tự động.', 'error');
  }
}

async function copySelectedKeywords() {
  if (state.selectedSet.size === 0) return;
  const list = Array.from(state.selectedSet).join('\n');
  try {
    await copyTextToClipboard(list);
    showToast(`Đã copy ${fmtNum(state.selectedSet.size)} từ khóa vào bộ nhớ tạm!`, 'success');
  } catch {
    showToast('Lỗi khi copy danh sách.', 'error');
  }
}

function clearFieldError(el) {
  if (!el) return;
  el.classList.remove('input-invalid', 'input-shake');
  const next = el.parentElement?.querySelector('.field-error-msg');
  if (next) next.remove();
}

function flagEmptyInput(inputId, message, linkedInputIds = []) {
  const el = document.getElementById(inputId);
  if (!el) return;

  // Re-trigger shake animation cleanly on repeated clicks
  el.classList.remove('input-shake');
  void el.offsetWidth;
  el.classList.add('input-invalid', 'input-shake');
  el.focus();

  let msgEl = el.parentElement?.querySelector('.field-error-msg');
  if (!msgEl && el.parentElement) {
    msgEl = document.createElement('div');
    msgEl.className = 'field-error-msg';
    el.parentElement.appendChild(msgEl);
  }
  if (msgEl) {
    msgEl.textContent = `⚠ ${message}`;
  }

  const allWatchEls = [el, ...linkedInputIds.map((id) => document.getElementById(id)).filter(Boolean)];
  const cleanup = () => {
    clearFieldError(el);
    allWatchEls.forEach((w) => w.removeEventListener('input', cleanup));
  };
  allWatchEls.forEach((w) => w.addEventListener('input', cleanup));
}

function dismissToastElement(el) {
  if (!el || el.dataset.closing === '1') return;
  el.dataset.closing = '1';
  if (el._toastTimer) {
    clearTimeout(el._toastTimer);
    el._toastTimer = null;
  }
  el.classList.add('is-closing');
  setTimeout(() => el.remove(), 140);
}

function showToast(msg, type = 'info') {
  const area = document.getElementById('toastArea');
  if (!area) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'err' : type === 'success' ? 'ok' : ''}`;

  const msgEl = document.createElement('div');
  msgEl.className = 'toast-msg';
  msgEl.textContent = msg;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close-btn';
  closeBtn.title = 'Đóng thông báo';
  closeBtn.setAttribute('aria-label', 'Đóng thông báo');
  closeBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissToastElement(el);
  });

  const duration = type === 'error' ? 6000 : 4500;
  const startTimer = (ms) => {
    if (el._toastTimer) clearTimeout(el._toastTimer);
    el._toastTimer = setTimeout(() => dismissToastElement(el), ms);
  };

  el.addEventListener('mouseenter', () => {
    if (el._toastTimer) {
      clearTimeout(el._toastTimer);
      el._toastTimer = null;
    }
  });
  el.addEventListener('mouseleave', () => {
    if (el.dataset.closing !== '1') startTimer(2200);
  });

  el.appendChild(msgEl);
  el.appendChild(closeBtn);
  area.appendChild(el);
  startTimer(duration);
}

async function apiFetch(url, options = {}) {
  const opts = { ...options };
  if (opts.body && typeof opts.body === 'object') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const resp = await fetch(url, opts);
  const data = await resp.json();
  if (resp.status === 401 && data?.authRequired) {
    window.location.reload();
    throw new Error(data.message || 'Yêu cầu đăng nhập lại.');
  }
  if (!resp.ok || data.ok === false) {
    throw new Error(data.message || JSON.stringify(data.error || data));
  }
  return data;
}

function resolveEffectiveTheme(mode) {
  if (mode === 'light' || mode === 'dark') return mode;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function syncThemeUi() {
  const effective = resolveEffectiveTheme(state.themeMode);
  document.documentElement.setAttribute('data-theme', effective);
  ['light', 'dark', 'system'].forEach((m) => {
    const btn = document.getElementById(`themeBtn-${m}`);
    if (btn) btn.classList.toggle('active', state.themeMode === m);
  });
}

function setThemeMode(mode) {
  if (!['light', 'dark', 'system'].includes(mode)) return;
  state.themeMode = mode;
  try {
    window.localStorage?.setItem('kp_theme_mode', mode);
  } catch {
    // ignore storage errors
  }
  syncThemeUi();
  if (state.keywords.length > 0 && !['gsc', 'ga4', 'full_funnel', 'ga4_custom', 'youtube'].includes(state.workspaceMode)) {
    renderGroupTrendChart();
  }
  window.rerenderActiveAnalyticsCharts?.();
}

if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.themeMode === 'system') {
      syncThemeUi();
      if (state.keywords.length > 0 && !['gsc', 'ga4', 'full_funnel', 'ga4_custom', 'youtube'].includes(state.workspaceMode)) {
        renderGroupTrendChart();
      }
      window.rerenderActiveAnalyticsCharts?.();
    }
  });
}

function isItemAiOrManual(item) {
  return Boolean(item?.aiAnalysis?.clusterName || item?.aiAnalysis?.pageType);
}

const ICON_SPARKLE_MINI_SVG =
  '<svg class="view-cluster-spark" viewBox="0 0 24 24" width="13" height="13" fill="none" aria-hidden="true"><path d="M12 2.5L14.35 8.65L20.5 11L14.35 13.35L12 19.5L9.65 13.35L3.5 11L9.65 8.65L12 2.5Z" fill="currentColor"/><path d="M19 15.5L19.9 17.9L22.3 18.8L19.9 19.7L19 22.1L18.1 19.7L15.7 18.8L18.1 17.9L19 15.5Z" fill="currentColor" opacity="0.8"/></svg>';

function syncClusterViewTabUi() {
  const clusterViewBtn = document.getElementById('btnViewCluster');
  if (!clusterViewBtn) return;

  const sourceList = state.filteredKeywords?.length ? state.filteredKeywords : state.keywords || [];
  const aiItems = sourceList.filter(isItemAiOrManual);
  const hasAi = aiItems.length > 0 || (state.keywords || []).some(isItemAiOrManual);

  if (!state.showInferred && !hasAi) {
    clusterViewBtn.style.display = 'none';
    return;
  }

  clusterViewBtn.style.display = '';
  const aiClusterKeys = new Set(aiItems.map((it) => `${it.clusterName}||${it.pageType}`));
  const cnt = aiClusterKeys.size;
  if (hasAi && !state.showInferred) {
    clusterViewBtn.innerHTML = `${ICON_SPARKLE_MINI_SVG}<span>Cụm AI đã phân tích</span>${cnt > 0 ? `<span class="view-cluster-pill">${fmtNum(cnt)} cụm</span>` : ''}`;
  } else if (hasAi) {
    clusterViewBtn.innerHTML = `${ICON_SPARKLE_MINI_SVG}<span>Gom Cụm Trang Đích</span><span class="view-cluster-pill">${cnt > 0 ? `${fmtNum(cnt)} cụm AI` : 'AI'}</span>`;
  } else {
    clusterViewBtn.textContent = 'Gom Cụm Trang Đích';
  }
}

function syncInferredVisibilityUi() {
  const chk = document.getElementById('chkShowInferred');
  if (chk) chk.checked = state.showInferred;

  document.querySelectorAll('.inferred-ui-item').forEach((el) => {
    el.style.display = state.showInferred ? '' : 'none';
  });

  const kpiGrid = document.getElementById('kpiGridSection');
  if (kpiGrid) {
    kpiGrid.style.gridTemplateColumns = state.showInferred ? '' : 'repeat(2, minmax(0, 1fr))';
  }

  syncClusterViewTabUi();
}

function toggleInferredColumns(checked) {
  state.showInferred = Boolean(checked);
  try {
    window.localStorage?.setItem('kp_show_inferred', state.showInferred ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  syncInferredVisibilityUi();
  const hasAnyAi = (state.keywords || []).some(isItemAiOrManual);
  if (!state.showInferred) {
    document.getElementById('fltPageType').value = '';
    document.getElementById('fltIntent').value = '';
    if (state.viewMode === 'cluster' && !hasAnyAi) {
      state.viewMode = 'flat';
      document.getElementById('btnViewFlat').classList.add('active');
      document.getElementById('btnViewCluster').classList.remove('active');
    }
  }
  applyFilters(false);
  window.onInferredToggleAnalytics?.(state.showInferred);
  window.onInferredToggleYouTube?.(state.showInferred);
}

async function fetchSearchHistoryWithRetry(maxAttempts = 4) {
  const delays = [350, 900, 1800];
  let lastErr = null;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const histRes = await apiFetch('/api/history');
      if (Array.isArray(histRes?.history)) {
        state.searchHistory = histRes.history;
        return histRes.history;
      }
      return state.searchHistory || [];
    } catch (err) {
      lastErr = err;
      if (i < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, delays[i] || 1500));
      }
    }
  }
  throw lastErr || new Error('Không tải được danh sách Lịch sử từ SQLite.');
}

// Initialization
async function initApp() {
  try {
    syncThemeUi();
    syncInferredVisibilityUi();
    syncSidebarFilterDrawerUi();
    const params = new URLSearchParams(window.location.search);
    const oauthFlag = params.get('oauth') || '';
    const oauthEmail = params.get('email') || '';
    const oauthWarn = params.get('warn') || '';
    if (oauthFlag) {
      window.history.replaceState({}, '', '/');
    }

    const topPs = document.getElementById('topPageSizeSelect');
    if (topPs) topPs.value = String(state.pageSize);
    const histSel = document.getElementById('selHistoryMonths');
    if (histSel) histSel.value = String(state.historyMonths);
    syncRankCheckDepthUi();

    const health = await apiFetch('/api/health');
    state.serverVersion = health.serverVersion || null;
    state.isRemote = Boolean(health.isRemote);
    window.hydrateAuthStateFromHealth?.(health);
    if (Array.isArray(health.ga4SavedReports)) {
      state.ga4SavedReports = health.ga4SavedReports;
      window.hydrateGa4SavedReportsFromBootstrap?.(health.ga4SavedReports);
    }
    if (Array.isArray(health.analyticsSnapshots)) {
      state.analyticsSnapshots = health.analyticsSnapshots;
      window.hydrateAnalyticsSnapshotsFromBootstrap?.(health.analyticsSnapshots);
    }
    syncRemoteUiMode(health);
    updateProviderBadges(health.providers);
    checkOutdatedBackendBanner(health);

    const projRes = await apiFetch('/api/projects');
    state.projects = projRes.projects || [];

    try {
      await fetchSearchHistoryWithRetry(4);
    } catch (histErr) {
      console.warn('Tải /api/history tạm lỗi:', histErr);
      showToast(
        'Ổ đồng bộ Google Drive đang tạm khóa file SQLite nên chưa đọc kịp Lịch sử (dữ liệu vẫn an toàn 100%) — hãy bấm vào nút Lịch sử hoặc F5 lại sau 2 giây.',
        'info'
      );
    }

    if ((oauthFlag === 'gsc_success' || oauthFlag === 'gsc_missing_scope') && window.enterGscWorkspace) {
      await window.enterGscWorkspace();
      if (oauthFlag === 'gsc_success') {
        showToast(`Đã kết nối Gmail ${oauthEmail || ''} với Google Search Console!`, 'success');
      }
      if (oauthWarn) showToast(oauthWarn, 'error');
      return;
    }
    if ((oauthFlag === 'ga4_success' || oauthFlag === 'ga4_missing_scope') && window.enterGa4Workspace) {
      await window.enterGa4Workspace();
      if (oauthFlag === 'ga4_success') {
        showToast(`Đã kết nối Gmail ${oauthEmail || ''} với Google Analytics 4!`, 'success');
      }
      if (oauthWarn) showToast(oauthWarn, 'error');
      return;
    }
    if ((oauthFlag === 'yt_analytics_success' || oauthFlag === 'yt_analytics_missing_scope') && window.enterYouTubeWorkspace) {
      window.enterYouTubeWorkspace('my_channel');
      if (oauthFlag === 'yt_analytics_success') {
        showToast(`Đã kết nối Gmail ${oauthEmail || ''} với YouTube Analytics (Kênh của tôi)!`, 'success');
        if (!oauthWarn) {
          setTimeout(() => window.runYouTubeOwnChannelAnalysis?.(false), 180);
        }
      }
      if (oauthWarn) showToast(oauthWarn, 'error');
      return;
    }
    if (oauthFlag === 'success') {
      showToast('Đã kết nối OAuth Google Ads thành công!', 'success');
    }

    // Start on the user's first allowed workspace (Admin defaults to clean Quick Lookup)
    if (typeof window.enterFirstAllowedWorkspace === 'function') {
      window.enterFirstAllowedWorkspace();
    } else {
      enterQuickCleanWorkspace(false);
    }
  } catch (err) {
    showToast('Lỗi khởi tạo: ' + err.message, 'error');
  }
}

function syncRemoteUiMode(health) {
  const isRemote = Boolean(health?.isRemote);
  const authOn = health?.remoteAuthEnabled !== false;
  const btnShut = document.getElementById('btnSidebarShutdown');
  const btnLogout = document.getElementById('btnSidebarRemoteLogout');
  if (btnShut) btnShut.style.display = isRemote ? 'none' : '';
  if (btnLogout) btnLogout.style.display = isRemote && authOn ? '' : 'none';
}

function checkOutdatedBackendBanner(health) {
  const existing = document.getElementById('outdatedBackendBanner');
  if (health?.serverVersion === '2.1.0') {
    if (existing) existing.remove();
    return;
  }
  if (existing) return;
  const mainArea = document.querySelector('.main-area');
  if (!mainArea) return;
  const banner = document.createElement('div');
  banner.id = 'outdatedBackendBanner';
  banner.className = 'server-restart-banner';
  banner.innerHTML = `
    <div>
      <b>⚠️ Máy chủ nền Node.js cần bấm "🔄 Khởi Động Lại" 1 lần:</b>
      Tiến trình máy chủ đang chạy trong RAM từ phiên trước nên chưa kích hoạt bộ lấy <b>mốc tháng thứ 13 (Cùng kỳ YoY)</b>, <b>CPC Trung bình</b> &amp; <b>Ghép tự động GSC (Organic Share / Pos)</b>.
      Hãy bấm nút <b>🔄 Khởi Động Lại</b> ngay trên cửa sổ <code>Keyword-Planner-Launcher.exe</code> để áp dụng!
    </div>
    ${health?.isRemote ? '' : '<button type="button" class="btn btn-danger btn-sm" onclick="shutdownServer()">⏻ Tắt máy chủ cũ</button>'}
  `;
  mainArea.prepend(banner);
}

function updateProviderBadges(providers) {
  if (!providers) return;
  state.providers = providers;

  const dotAds = document.getElementById('dotAds');
  const lblAds = document.getElementById('lblAds');
  const popAds = document.getElementById('popStatusAds');
  if (providers.googleAds?.ready) {
    dotAds.className = 'dot on';
    lblAds.textContent = 'Sẵn sàng (v26)';
    lblAds.style.color = 'var(--ok-text)';
    if (popAds) {
      popAds.className = 'status-pop-badge on';
      popAds.textContent = 'Đã kết nối';
    }
  } else {
    dotAds.className = 'dot off';
    lblAds.textContent = 'Cần cài đặt';
    lblAds.style.color = 'var(--warn-text)';
    if (popAds) {
      popAds.className = 'status-pop-badge warn';
      popAds.textContent = 'Cần cài đặt';
    }
  }

  const dotDfs = document.getElementById('dotDfs');
  const lblDfs = document.getElementById('lblDfs');
  const popDfs = document.getElementById('popStatusDfs');
  const serpReady = Boolean(providers.serpHub?.configured || providers.serper?.configured || providers.dataForSeo?.configured);
  const serperRem = providers.serper?.totalRemainingCredits;
  let serpLabel =
    providers.serpHub?.activeLabel ||
    (providers.serper?.configured ? 'Serper.dev' : providers.dataForSeo?.configured ? 'DataForSEO' : 'Chưa bật');
  if (providers.serper?.configured && serperRem != null) {
    serpLabel = `${serpLabel} (${fmtNum(serperRem)} lượt)`;
  }
  if (serpReady) {
    dotDfs.className = 'dot on';
    lblDfs.textContent = serpLabel;
    lblDfs.style.color = 'var(--ok-text)';
    if (popDfs) {
      popDfs.className = 'status-pop-badge on';
      popDfs.textContent = serpLabel;
    }
  } else {
    dotDfs.className = 'dot off';
    lblDfs.textContent = 'Chưa điền';
    lblDfs.style.color = 'var(--text-muted)';
    if (popDfs) {
      popDfs.className = 'status-pop-badge off';
      popDfs.textContent = 'Chưa bật (Tùy chọn)';
    }
  }

  const dotGem = document.getElementById('dotGemini');
  const lblGem = document.getElementById('lblGemini');
  const popGem = document.getElementById('popStatusGemini');
  if (providers.gemini?.configured) {
    dotGem.className = 'dot on';
    const activeKeys = Number(providers.gemini.activeCount || 1);
    lblGem.textContent = activeKeys > 1 ? `Đã bật (${activeKeys})` : 'Đã bật';
    lblGem.style.color = 'var(--ok-text)';
    if (popGem) {
      popGem.className = 'status-pop-badge on';
      popGem.textContent = activeKeys > 1 ? `Đã bật (${activeKeys} khóa xoay vòng)` : 'Đã bật';
    }
  } else {
    dotGem.className = 'dot off';
    lblGem.textContent = 'Chưa điền';
    lblGem.style.color = 'var(--text-muted)';
    if (popGem) {
      popGem.className = 'status-pop-badge off';
      popGem.textContent = 'Chưa bật (Tùy chọn)';
    }
  }

  const navBadgeGsc = document.getElementById('navBadgeGsc');
  if (navBadgeGsc) {
    if (providers.gsc?.configured) {
      navBadgeGsc.style.display = 'inline-flex';
      navBadgeGsc.textContent = providers.gsc.totalSites > 0 ? `${providers.gsc.totalSites} web` : 'ON';
    } else {
      navBadgeGsc.style.display = 'none';
    }
  }

  const navBadgeGa4 = document.getElementById('navBadgeGa4');
  if (navBadgeGa4) {
    if (providers.ga4?.configured) {
      navBadgeGa4.style.display = 'inline-flex';
      navBadgeGa4.textContent =
        providers.ga4.totalProperties > 0 ? `${providers.ga4.totalProperties} prop` : 'ON';
    } else {
      navBadgeGa4.style.display = 'none';
    }
  }

  const navBadgeFunnel = document.getElementById('navBadgeFunnel');
  if (navBadgeFunnel) {
    if (providers.gsc?.configured && providers.ga4?.configured) {
      navBadgeFunnel.style.display = 'inline-flex';
      navBadgeFunnel.textContent = 'ON';
    } else {
      navBadgeFunnel.style.display = 'none';
    }
  }

  const navBadgeYouTube = document.getElementById('navBadgeYouTube');
  if (navBadgeYouTube) {
    const hasYtKey = Boolean(providers.youtube?.configured);
    const hasYtOwn = Boolean(providers.youtubeAnalytics?.configured);
    if (hasYtKey && hasYtOwn) {
      navBadgeYouTube.style.display = 'inline-flex';
      navBadgeYouTube.textContent = 'API+Kênh';
    } else if (hasYtOwn) {
      navBadgeYouTube.style.display = 'inline-flex';
      const chCnt = Number(providers.youtubeAnalytics?.totalChannels || 0);
      navBadgeYouTube.textContent = chCnt > 0 ? `${chCnt} kênh` : 'Kênh';
    } else if (hasYtKey) {
      navBadgeYouTube.style.display = 'inline-flex';
      navBadgeYouTube.textContent = 'API';
    } else {
      navBadgeYouTube.style.display = 'none';
    }
  }

  const navBadgeAdsTr = document.getElementById('navBadgeAdsTransparency');
  if (navBadgeAdsTr) {
    const srp = providers?.serpapi || {};
    if (srp.configured) {
      navBadgeAdsTr.style.display = 'inline-flex';
      const cnt = Number(srp.activeCount || 0);
      navBadgeAdsTr.textContent = cnt > 1 ? `${cnt} keys` : 'ON';
    } else {
      navBadgeAdsTr.style.display = 'none';
    }
  }

  window.onProvidersUpdatedAnalytics?.(providers);
  window.onProvidersUpdatedYouTube?.(providers);
  window.syncAiChatWorkspaceBadge?.();
}

const MODE_SHORT_LABELS = {
  ads_ideas: 'Ads Ideas',
  suggest_combo: 'Suggest × Ads',
  bulk_metrics: 'Đo Bulk/CSV',
  serp_list: 'Check Rank',
};

const MODE_FULL_LABELS = {
  ads_ideas: 'Khám phá Google Ads (Idea Service)',
  suggest_combo: 'Mở rộng Từ khóa Ngách (Google Suggest × Google Ads)',
  bulk_metrics: 'Đo Volume Hàng loạt / CSV',
  serp_list: 'Check Rank theo List (Serper.dev → DataForSEO)',
};

function fmtTimeShortVi(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} (${dd}/${mo})`;
}

function renderProjectSidebar() {
  const navQuick = document.getElementById('btnNavQuickMode');
  if (navQuick) {
    navQuick.classList.toggle('active', state.workspaceMode === 'quick');
  }
  const navSerpList = document.getElementById('btnNavSerpListMode');
  if (navSerpList) {
    navSerpList.classList.toggle('active', state.workspaceMode === 'serp_list');
  }
  const navYt = document.getElementById('btnNavYouTubeMode');
  if (navYt) {
    navYt.classList.toggle('active', state.workspaceMode === 'youtube');
  }
  const navAdsTr = document.getElementById('btnNavAdsTransparencyMode');
  if (navAdsTr) {
    navAdsTr.classList.toggle('active', state.workspaceMode === 'ads_transparency');
  }
  const navGsc = document.getElementById('btnNavGscMode');
  if (navGsc) {
    navGsc.classList.toggle('active', state.workspaceMode === 'gsc');
  }
  const navGa4 = document.getElementById('btnNavGa4Mode');
  if (navGa4) {
    navGa4.classList.toggle('active', state.workspaceMode === 'ga4');
  }
  const navFunnel = document.getElementById('btnNavFunnelMode');
  if (navFunnel) {
    navFunnel.classList.toggle('active', state.workspaceMode === 'full_funnel');
  }
  const navCustomGa4 = document.getElementById('btnNavCustomGa4Mode');
  if (navCustomGa4) {
    navCustomGa4.classList.toggle('active', state.workspaceMode === 'ga4_custom');
  }

  const totalBadge = document.getElementById('sidebarProjTotalBadge');
  if (totalBadge) {
    totalBadge.textContent = String(state.projects.length || 0);
  }

  const listEl = document.getElementById('projectList');
  if (state.projects.length === 0) {
    listEl.innerHTML = '<div style="font-size:11.5px;color:var(--text-muted);padding:8px;text-align:center;">Chưa có dự án lưu trữ</div>';
    return;
  }
  listEl.innerHTML = state.projects
    .map((p) => {
      const isAct = state.workspaceMode === 'project' && state.activeProject?.id === p.id;
      const canDelProj = !state.auth || state.auth.isAdmin;
      return `<div class="project-item ${isAct ? 'active' : ''}" onclick="selectProject('${esc(p.id)}')">
        <div style="min-width:0">
          <div class="project-item-name">${esc(p.name)}</div>
          ${p.domain ? `<div class="project-item-domain">🌐 ${esc(p.domain)}</div>` : '<div class="project-item-domain">Chưa gắn domain</div>'}
        </div>
        <div class="project-item-right">
          <span class="project-count">${p.keywordCount || 0}</span>
          ${canDelProj ? `<button type="button" class="project-del-mini" onclick="quickDeleteProjectFromSidebar(event, '${esc(p.id)}')" title="Xóa dự án này">×</button>` : ''}
        </div>
      </div>`;
    })
    .join('');
}

function syncWorkspaceCardsUi() {
  const quickCard = document.getElementById('quickDiscoveryCard');
  const serpListCard = document.getElementById('serpListWorkspaceCard');
  const projCard = document.getElementById('projectWorkspaceCard');
  const gscSec = document.getElementById('gscWorkspaceSection');
  const ga4Sec = document.getElementById('ga4WorkspaceSection');
  const ytSec = document.getElementById('youtubeWorkspaceSection');
  const kpiSec = document.getElementById('kpiGridSection');
  const chartsGrid = document.getElementById('analyticsChartsGrid');
  const kwBulkBar = document.getElementById('bulkActionBar');
  const kwTableSec = document.getElementById('tableWrapSection');
  const sideKwWrap = document.getElementById('sidebarKeywordControlsWrap');
  const sideFilterBox = document.getElementById('sidebarFilterBox');
  const sideAnAccBox = document.getElementById('sidebarAnalyticsAccountBox');
  const btnAi = document.getElementById('btnAiCluster');
  const btnSerp = document.getElementById('btnSerpTop');
  const btnSaveProj = document.getElementById('btnTopSaveToProj');

  const isGsc = state.workspaceMode === 'gsc';
  const isGa4Std = state.workspaceMode === 'ga4';
  const isGa4Family =
    isGa4Std || state.workspaceMode === 'full_funnel' || state.workspaceMode === 'ga4_custom';
  const isYouTube = state.workspaceMode === 'youtube';
  const isAdsTr = state.workspaceMode === 'ads_transparency';
  const isYtFamily = isYouTube || isAdsTr;
  const isAnalytics = isGsc || isGa4Family;
  const isDedicatedOther = isAnalytics || isYtFamily;
  const isProj = state.workspaceMode === 'project' && Boolean(state.activeProject);
  const isSerpList = state.workspaceMode === 'serp_list';

  if (gscSec) gscSec.style.display = isGsc ? 'flex' : 'none';
  if (ga4Sec) ga4Sec.style.display = isGa4Family ? 'flex' : 'none';
  if (ytSec) ytSec.style.display = isYtFamily ? 'flex' : 'none';
  if (!isGsc) {
    const gscDock = document.getElementById('gscBulkDock');
    if (gscDock) gscDock.style.display = 'none';
  }
  if (!isGa4Std) {
    const ga4Dock = document.getElementById('ga4BulkDock');
    if (ga4Dock) ga4Dock.style.display = 'none';
  }
  if (!isYouTube) {
    const ytDock = document.getElementById('ytBulkDock');
    if (ytDock) ytDock.style.display = 'none';
  }

  if (sideKwWrap) sideKwWrap.style.display = isAnalytics ? 'none' : 'flex';
  if (sideFilterBox) sideFilterBox.style.display = isYtFamily ? 'none' : '';
  if (sideAnAccBox) sideAnAccBox.style.display = isAnalytics ? 'block' : 'none';
  if (btnAi) btnAi.style.display = isDedicatedOther ? 'none' : '';
  if (btnSerp) btnSerp.style.display = isDedicatedOther ? 'none' : '';

  if (isDedicatedOther) {
    if (quickCard) quickCard.style.display = 'none';
    if (serpListCard) serpListCard.style.display = 'none';
    if (projCard) projCard.style.display = 'none';
    if (kpiSec) kpiSec.style.display = 'none';
    if (chartsGrid) chartsGrid.style.display = 'none';
    if (kwBulkBar) kwBulkBar.style.display = 'none';
    if (kwTableSec) kwTableSec.style.display = 'none';
    if (btnSaveProj) btnSaveProj.style.display = 'none';
    const ctxBar = document.getElementById('analysisContextBar');
    if (ctxBar) ctxBar.style.display = 'none';
    const serpBar = document.getElementById('serpRankOverviewBar');
    if (serpBar) serpBar.style.display = 'none';
    syncSerpQueueUi();
    if (isAnalytics) window.syncAnalyticsSidebarAccountBox?.();
    window.syncAiChatWorkspaceBadge?.();
    return;
  }

  if (kpiSec) kpiSec.style.display = '';
  if (kwTableSec) kwTableSec.style.display = '';
  if (quickCard) quickCard.style.display = !isProj && !isSerpList ? 'block' : 'none';
  if (serpListCard) serpListCard.style.display = isSerpList ? 'flex' : 'none';
  if (projCard) projCard.style.display = isProj ? 'flex' : 'none';

  if (isProj) {
    renderProjectRankStats();
  }
  if (isSerpList) {
    updateSerpListProviderHint();
  }
  syncSerpQueueUi();
  window.syncAiChatWorkspaceBadge?.();
  renderSerpRankOverviewBar();
}

function renderProjectRankStats() {
  const strip = document.getElementById('projRankStatsStrip');
  const emptyBtn = document.getElementById('btnEmptyProjKws');
  if (!strip || !state.activeProject) return;

  const p = state.activeProject;
  const kws = state.keywords || [];
  if (emptyBtn) emptyBtn.style.display = kws.length > 0 ? 'inline-flex' : 'none';

  const missingVolBtn = document.getElementById('btnProjMeasureMissing');
  const missingVolLbl = document.getElementById('lblProjMeasureMissing');
  if (missingVolBtn) {
    const missingVolCount = kws.filter((k) => k.avgMonthlySearches == null).length;
    if (missingVolCount > 0) {
      missingVolBtn.style.display = 'inline-flex';
      if (missingVolLbl) missingVolLbl.textContent = `Đo Volume (${fmtNum(missingVolCount)} từ chưa có)`;
    } else {
      missingVolBtn.style.display = 'none';
    }
  }

  let checked = 0;
  let top3 = 0;
  let top4_5 = 0;
  let top6_10 = 0;
  let top30 = 0;
  let deep = 0;
  let miss = 0;
  let unchecked = 0;
  for (const k of kws) {
    const r = k.serpData?.ownDomainRank;
    if (r != null) {
      checked++;
      if (r <= 3) top3++;
      else if (r <= 5) top4_5++;
      else if (r <= 10) top6_10++;
      else if (r <= 30) top30++;
      else deep++;
    } else if (!k.serpData) {
      unchecked++;
    } else if (k.serpData?.checkedDomain) {
      checked++;
      miss++;
    }
  }
  const top5 = top3 + top4_5;
  const top10 = top5 + top6_10;
  const pctTag = (n) =>
    checked > 0 ? ` <span class="rank-pill-pct">(${((n / checked) * 100).toFixed(1).replace(/\.0$/, '')}%)</span>` : '';

  const tf = state.rankTierFilter;
  const domPill = p.domain
    ? `<span class="proj-stat-pill" style="border-color:rgba(6,182,212,0.4);color:var(--pt-flt-text);cursor:pointer" onclick="openProjectModal(true)" title="Bấm để đổi tên miền theo dõi Rank">🌐 Domain: <b>${esc(p.domain)}</b></span>`
    : `<span class="proj-stat-pill" style="border-style:dashed;color:var(--warn-text);cursor:pointer" onclick="openProjectModal(true)">⚠️ Chưa gắn Domain Website (Bấm để gắn)</span>`;

  const ov = state.projectAnalyticsOverlay;
  let analyticsPillsHtml = '';
  if (p.domain) {
    const gscConnected = Boolean(state.providers?.gsc?.configured && state.providers?.gsc?.totalSites > 0);
    const ga4Connected = Boolean(state.providers?.ga4?.configured && state.providers?.ga4?.totalProperties > 0);
    if (ov?.hasData) {
      const gapCount = (ov.keywordGaps || []).length;
      if (ov.matchedKwCount > 0 || ov.totalProjectGscClicks > 0) {
        analyticsPillsHtml += `<span class="proj-stat-pill" style="border-color:rgba(59,130,246,0.4);color:var(--primary);" title="Tổng lượt nhấp thực tế trên Google Search Console của các từ khóa đang theo dõi trong dự án (${ov.gscSource === 'snapshot' ? 'từ bản lưu Snapshot' : '28 ngày gần nhất'})">📈 GSC thật: <b>${fmtNum(ov.totalProjectGscClicks || 0)} clicks</b> (${fmtNum(ov.matchedKwCount)} từ)</span>`;
      }
      if (gapCount > 0) {
        analyticsPillsHtml += `<span class="proj-stat-pill proj-gsc-gap-pill ${state.projGscGapOpen ? 'active' : ''}" onclick="toggleProjGscGapPanel()" title="Phát hiện ${fmtNum(gapCount)} từ khóa thực tế đang lên Top &amp; kéo Traffic trên GSC cho các URL của dự án nhưng chưa được thêm vào dự án — Bấm để xem &amp; thêm 1 chạm!">💡 +${fmtNum(gapCount)} từ khóa GSC chưa thêm</span>`;
      }
      if (ov.canSyncLive || gscConnected || ga4Connected) {
        analyticsPillsHtml += `<span class="proj-stat-pill" style="cursor:pointer;color:var(--text-secondary);" onclick="syncActiveProjectAnalyticsLive()" title="Gọi mới trực tiếp số liệu GSC &amp; GA4 28 ngày gần nhất để làm giàu dự án này">${state.projectAnalyticsSyncing ? '⏳ Đang đồng bộ...' : '↻ GSC/GA4'}</span>`;
      }
    } else if (ov?.canSyncLive || gscConnected || ga4Connected) {
      analyticsPillsHtml += `<span class="proj-stat-pill" style="cursor:pointer;border-style:dashed;border-color:rgba(59,130,246,0.45);color:var(--primary);" onclick="syncActiveProjectAnalyticsLive()" title="Tải số liệu Clicks GSC thực tế, Chuyển đổi GA4 trên từng URL và phát hiện các từ khóa GSC còn thiếu cho dự án này">${state.projectAnalyticsSyncing ? '⏳ Đang tải GSC/GA4...' : '🔗 Đồng bộ số liệu GSC/GA4 thật'}</span>`;
    }
  }

  strip.innerHTML = `
    ${domPill}
    <span class="proj-stat-pill rank-filter-pill ${!tf ? 'active' : ''}" onclick="quickFilterRankTier('')" title="Xem toàn bộ từ khóa dự án">📌 Tất cả: <b style="color:var(--text)">${fmtNum(kws.length)}</b></span>
    <span class="proj-stat-pill rank-filter-pill ${tf === 'top3' ? 'active' : ''}" style="color:var(--ok-text)" onclick="quickFilterRankTier('top3')" title="Bấm để lọc riêng từ khóa đạt KPI Top 1–3">🏆 Top 1–3: <b>${fmtNum(top3)}</b>${pctTag(top3)}</span>
    <span class="proj-stat-pill rank-filter-pill kpi-top5-pill ${tf === 'top5' ? 'active' : ''}" onclick="quickFilterRankTier('top5')" title="Mốc KPI Top 5 (Hạng 1–5): ${fmtNum(top5)} từ (gồm ${fmtNum(top3)} từ Top 1–3 + ${fmtNum(top4_5)} từ Hạng 4–5) — Bấm để lọc">🎯 Top 1–5: <b>${fmtNum(top5)}</b>${pctTag(top5)}</span>
    <span class="proj-stat-pill rank-filter-pill ${tf === 'top6_10' ? 'active' : ''}" style="color:var(--pt-cat-text)" onclick="quickFilterRankTier('top6_10')" title="Bấm để lọc riêng từ khóa đạt Hạng 6–10 (nửa dưới Trang 1)">Top 6–10: <b>${fmtNum(top6_10)}</b>${pctTag(top6_10)}</span>
    ${top10 > 0 ? `<span class="proj-stat-pill rank-filter-pill ${tf === 'top10' ? 'active' : ''}" style="color:var(--primary)" onclick="quickFilterRankTier('top10')" title="Tổng từ khóa đạt KPI Trang 1 (Top 1–10) — Bấm để lọc">📘 Top 1–10: <b>${fmtNum(top10)}</b>${pctTag(top10)}</span>` : ''}
    ${top30 > 0 ? `<span class="proj-stat-pill rank-filter-pill ${tf === 'top11_30' ? 'active' : ''}" style="color:var(--warn-text)" onclick="quickFilterRankTier('top11_30')" title="Bấm để lọc riêng từ khóa ở Trang 2–3 (Top 11–30)">Top 11–30: <b>${fmtNum(top30)}</b>${pctTag(top30)}</span>` : ''}
    ${deep > 0 ? `<span class="proj-stat-pill rank-filter-pill ${tf === 'top31_100' ? 'active' : ''}" onclick="quickFilterRankTier('top31_100')" title="Bấm để lọc riêng từ khóa ở Top 31–100">Top 31–100: <b>${fmtNum(deep)}</b>${pctTag(deep)}</span>` : ''}
    ${miss > 0 ? `<span class="proj-stat-pill rank-filter-pill ${tf === 'miss' ? 'active' : ''}" onclick="quickFilterRankTier('miss')" title="Bấm để lọc các từ khóa chưa lọt Top 100">Ngoài Top: <b>${fmtNum(miss)}</b>${pctTag(miss)}</span>` : ''}
    ${unchecked > 0 ? `<span class="proj-stat-pill">Chưa check: <b>${fmtNum(unchecked)}</b></span>` : ''}
    ${analyticsPillsHtml}
  `;
}

function getClientHistoryBucket(mode) {
  if (mode === 'suggest_combo') return 'suggest_combo';
  if (mode === 'bulk_metrics') return 'bulk_metrics';
  if (mode === 'serp_list') return 'serp_list';
  return 'keywords';
}

function renderRecentHistoryBar() {
  const allList = state.searchHistory || [];
  const kwAnalysisList = allList.filter((h) => getClientHistoryBucket(h.mode) === 'keywords');
  const suggestList = allList.filter((h) => h.mode === 'suggest_combo');
  const bulkMetricsList = allList.filter((h) => h.mode === 'bulk_metrics');
  const serpList = allList.filter((h) => h.mode === 'serp_list');

  // Tab 1: Independent Keyword Analysis / Discovery History (5,000 sessions)
  const ideasBtn = document.getElementById('btnOpenIdeasHistory');
  const ideasCnt = document.getElementById('lblIdeasHistoryCount');
  if (ideasBtn && ideasCnt) {
    ideasCnt.textContent = fmtNum(kwAnalysisList.length);
    ideasBtn.style.display = 'inline-flex';
  }

  // Tab 2: Independent Suggest Niche Expansion History (5,000 sessions)
  const suggestBtn = document.getElementById('btnOpenSuggestHistory');
  const suggestCnt = document.getElementById('lblSuggestHistoryCount');
  if (suggestBtn && suggestCnt) {
    suggestCnt.textContent = fmtNum(suggestList.length);
    suggestBtn.style.display = 'inline-flex';
  }

  // Tab 3: Independent Bulk Keyword List / CSV History (5,000 sessions)
  const bulkBtn = document.getElementById('btnOpenBulkHistory');
  const bulkCnt = document.getElementById('lblBulkHistoryCount');
  if (bulkBtn && bulkCnt) {
    bulkCnt.textContent = fmtNum(bulkMetricsList.length);
    bulkBtn.style.display = 'inline-flex';
  }

  // Check Rank List History (2,000 sessions)
  const serpBtn = document.getElementById('btnOpenSerpHistory');
  const serpCnt = document.getElementById('lblSerpHistoryCount');
  if (serpBtn && serpCnt) {
    serpCnt.textContent = fmtNum(serpList.length);
    serpBtn.style.display = serpList.length > 0 ? 'inline-flex' : 'none';
  }

  const modal = document.getElementById('historyModal');
  if (modal && modal.classList.contains('open')) {
    renderHistoryModalTable();
  }
  if ((state.workspaceMode === 'quick' || state.workspaceMode === 'serp_list') && state.keywords.length === 0) {
    renderTable();
  }
}

function openHistoryModal(defaultTab = 'keywords') {
  state.historyModalTab = defaultTab || 'keywords';
  const searchInp = document.getElementById('inpHistorySearch');
  if (searchInp) searchInp.value = '';
  const wrap = document.getElementById('historyModalTableWrap');
  if (wrap) wrap.scrollTop = 0;
  renderHistoryModalTable();
  document.getElementById('historyModal')?.classList.add('open');
  setTimeout(() => searchInp?.focus(), 40);
  if (!Array.isArray(state.searchHistory) || state.searchHistory.length === 0) {
    fetchSearchHistoryWithRetry(3)
      .then(() => {
        renderRecentHistoryBar();
        if (document.getElementById('historyModal')?.classList.contains('open')) {
          renderHistoryModalTable();
        }
      })
      .catch(() => {});
  }
}

function setHistoryModalTab(tab) {
  state.historyModalTab = tab;
  const wrap = document.getElementById('historyModalTableWrap');
  if (wrap) wrap.scrollTop = 0;
  renderHistoryModalTable();
}

const ICON_REFRESH_MINI_SVG =
  '<svg viewBox="0 0 24 24" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>';

const HISTORY_MONTH_NAMES_CLIENT = [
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

function getHistoryEntryFreshness(h) {
  if (!h) {
    return {
      missingYoy: false,
      isExpired: false,
      expiredLabel: '',
      ageDays: 0,
      needsRefresh: false,
      refreshTip: '',
    };
  }
  const isRank = h.mode === 'serp_list';
  const kwCnt = Number(h.keywordCount || 0);
  const createdTs = Number(h.createdAt || 0);
  const ageMs = createdTs > 0 ? Math.max(0, Date.now() - createdTs) : 0;
  const ageDays = Math.floor(ageMs / 86_400_000);
  const maxDays = isRank ? 7 : 30;
  const isExpired = createdTs > 0 && ageMs > maxDays * 86_400_000;
  const expiredLabel = isExpired ? (isRank ? 'Quá 7N' : 'Quá 30N') : '';

  let hasYoy = true;
  if (!isRank && kwCnt > 0) {
    const meta = h.meta || {};
    if (typeof meta.hasYoyData === 'boolean') {
      hasYoy = meta.hasYoyData;
    } else if (Number(meta.returnedMonths || h.params?.historyMonths || 12) >= 13) {
      hasYoy = true;
    } else if (meta.appliedRange?.start?.year && meta.appliedRange?.end?.year) {
      const sIdx = HISTORY_MONTH_NAMES_CLIENT.indexOf(
        String(meta.appliedRange.start.month || '').toUpperCase()
      );
      const eIdx = HISTORY_MONTH_NAMES_CLIENT.indexOf(
        String(meta.appliedRange.end.month || '').toUpperCase()
      );
      const span =
        sIdx >= 0 && eIdx >= 0
          ? Number(meta.appliedRange.end.year) * 12 +
            eIdx -
            (Number(meta.appliedRange.start.year) * 12 + sIdx) +
            1
          : 0;
      hasYoy = span >= 13;
    } else {
      hasYoy = false;
    }
  }

  const missingYoy = !isRank && kwCnt > 0 && !hasYoy;
  const needsRefresh = missingYoy || isExpired;
  const reasons = [];
  if (missingYoy) reasons.push('chưa có mốc tháng 13 tính Cùng kỳ (YoY) & CPC Trung bình');
  if (isExpired) {
    reasons.push(
      isRank
        ? `đã quét cách đây ${ageDays} ngày (quá 7 ngày)`
        : `đã lưu cách đây ${ageDays} ngày (quá chu kỳ 30 ngày Google Ads)`
    );
  }
  const refreshTip = needsRefresh
    ? `Gọi mới API ngay (${reasons.join(' • ')}) — Tự động giữ nguyên 100% Cụm AI & SERP cũ`
    : 'Gọi mới lại trực tiếp từ API để cập nhật số liệu mới nhất (giữ nguyên Cụm AI & SERP cũ)';

  return { missingYoy, isExpired, expiredLabel, ageDays, needsRefresh, refreshTip };
}

function renderHistoryModalTable() {
  const wrap = document.getElementById('historyModalTableWrap');
  const clearBtn = document.getElementById('btnClearAllHistoryModal');
  const titleEl = document.getElementById('historyModalTitle');
  const hintEl = document.getElementById('historyFilterCountHint');
  if (!wrap) return;

  const allList = state.searchHistory || [];
  const kwCount = allList.filter((h) => getClientHistoryBucket(h.mode) === 'keywords').length;
  const suggestCount = allList.filter((h) => h.mode === 'suggest_combo').length;
  const bulkCount = allList.filter((h) => h.mode === 'bulk_metrics').length;
  const serpCount = allList.filter((h) => h.mode === 'serp_list').length;
  const aiClusteredCount = allList.filter((h) => Number(h.meta?.aiClusterCount || 0) > 0).length;

  if (titleEl) {
    if (state.historyModalTab === 'suggest_combo') {
      titleEl.textContent = '⚡ Lịch sử Mở rộng Từ khóa Ngách (Suggest × Ads)';
    } else if (state.historyModalTab === 'bulk_metrics') {
      titleEl.textContent = '📋 Lịch sử Tra cứu Từ khóa theo Danh sách';
    } else if (state.historyModalTab === 'keywords') {
      titleEl.textContent = '🔍 Lịch sử Phân tích & Khám phá Từ khóa';
    } else if (state.historyModalTab === 'serp_list') {
      titleEl.textContent = '🎯 Lịch sử Check Rank theo List';
    } else if (state.historyModalTab === 'ai_clustered') {
      titleEl.textContent = '✦ Lịch sử Các Phiên Đã Chạy Cụm AI';
    } else {
      titleEl.textContent = '🕒 Tất cả Lịch sử Phân tích & Tra cứu';
    }
  }

  document.querySelectorAll('#historyModalTabs .tab-btn').forEach((btn) => {
    const t = btn.dataset.htab;
    btn.classList.toggle('active', t === state.historyModalTab);
    if (t === 'keywords') btn.textContent = `Phân tích Từ khóa (${fmtNum(kwCount)})`;
    else if (t === 'suggest_combo') btn.textContent = `Mở rộng Từ khóa (${fmtNum(suggestCount)})`;
    else if (t === 'bulk_metrics') btn.textContent = `Tra cứu Danh sách (${fmtNum(bulkCount)})`;
    else if (t === 'ai_clustered') btn.textContent = `✦ Đã chạy Cụm AI (${fmtNum(aiClusteredCount)})`;
    else if (t === 'serp_list') btn.textContent = `Check Rank (${fmtNum(serpCount)})`;
    else if (t === 'all') btn.textContent = `Tất cả (${fmtNum(allList.length)})`;
  });

  if (clearBtn) {
    let targetScopeCnt = allList.length;
    let clearLabel = '🗑 Xóa toàn bộ lịch sử';
    if (state.historyModalTab === 'keywords') {
      targetScopeCnt = kwCount;
      clearLabel = `🗑 Xóa kho Phân tích (${fmtNum(kwCount)})`;
    } else if (state.historyModalTab === 'suggest_combo') {
      targetScopeCnt = suggestCount;
      clearLabel = `🗑 Xóa kho Mở rộng (${fmtNum(suggestCount)})`;
    } else if (state.historyModalTab === 'bulk_metrics') {
      targetScopeCnt = bulkCount;
      clearLabel = `🗑 Xóa kho Danh sách (${fmtNum(bulkCount)})`;
    } else if (state.historyModalTab === 'serp_list') {
      targetScopeCnt = serpCount;
      clearLabel = `🗑 Xóa kho Check Rank (${fmtNum(serpCount)})`;
    }
    clearBtn.textContent = clearLabel;
    clearBtn.style.display = targetScopeCnt > 0 && state.historyModalTab !== 'ai_clustered' ? 'inline-flex' : 'none';
  }

  const q = stripAccentsClient(document.getElementById('inpHistorySearch')?.value || '');
  const filtered = allList.filter((h) => {
    const bucket = getClientHistoryBucket(h.mode);
    if (state.historyModalTab === 'keywords' && bucket !== 'keywords') return false;
    if (state.historyModalTab === 'suggest_combo' && h.mode !== 'suggest_combo') return false;
    if (state.historyModalTab === 'bulk_metrics' && h.mode !== 'bulk_metrics') return false;
    if (state.historyModalTab === 'serp_list' && h.mode !== 'serp_list') return false;
    if (state.historyModalTab === 'ai_clustered' && !(Number(h.meta?.aiClusterCount || 0) > 0)) return false;
    if (q) {
      const sampleKws = Array.isArray(h.params?.keywords) ? h.params.keywords.join(' ') : '';
      const fName = h.params?.fileName || '';
      const hay = stripAccentsClient(`${h.queryLabel || ''} ${fName} ${sampleKws} ${MODE_SHORT_LABELS[h.mode] || ''}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (hintEl) {
    hintEl.textContent = q
      ? `Khớp ${fmtNum(filtered.length)} phiên`
      : `${fmtNum(filtered.length)} phiên • Bấm vào dòng để mở lại`;
  }

  const colGroupHtml = `
    <colgroup>
      <col class="hcol-query" />
      <col class="hcol-mode" />
      <col class="hcol-count" />
      <col class="hcol-span" />
      <col class="hcol-time" />
      <col class="hcol-act" />
    </colgroup>
  `;
  const theadHtml = `
    <thead>
      <tr>
        <th>${state.historyModalTab === 'bulk_metrics' ? 'Danh sách / File từ khóa' : 'Từ khóa / Phiên tra cứu'}</th>
        <th>Cơ chế</th>
        <th class="num">Số lượng</th>
        <th>Khung dữ liệu</th>
        <th>Thời gian</th>
        <th style="text-align:right">Thao tác</th>
      </tr>
    </thead>
  `;

  if (filtered.length === 0) {
    const emptyMsg =
      state.historyModalTab === 'suggest_combo' && suggestCount === 0
        ? 'Chưa có phiên Mở rộng Từ khóa Ngách (Suggest × Ads) nào được lưu ở Tab 2.'
        : state.historyModalTab === 'bulk_metrics' && bulkCount === 0
          ? 'Chưa có danh sách từ khóa / CSV nào được tra cứu ở Tab 3.'
          : state.historyModalTab === 'keywords' && kwCount === 0
            ? 'Chưa có phiên Phân tích / Khám phá từ khóa nào được lưu ở Tab 1.'
            : allList.length === 0
              ? 'Chưa có lịch sử tra cứu nào được lưu.'
              : 'Không tìm thấy phiên lịch sử nào khớp với từ khóa lọc.';
    wrap.innerHTML = `
      <table class="history-list-table">
        ${colGroupHtml}
        ${theadHtml}
        <tbody>
          <tr style="cursor:default;background:transparent;">
            <td colspan="6" style="padding:115px 16px;text-align:center;color:var(--text-muted);font-size:13px;border-bottom:none;white-space:normal;">${emptyMsg}</td>
          </tr>
        </tbody>
      </table>
    `;
    return;
  }

  // Cap DOM render to 300 rows per view for instant <4ms UI responsiveness even at 5,000+ stored sessions
  const MAX_DOM_HISTORY_ROWS = 300;
  const visibleSlice = filtered.slice(0, MAX_DOM_HISTORY_ROWS);

  const rowsHtml = visibleSlice
    .map((h) => {
      const isAct =
        (state.workspaceMode === 'quick' || state.workspaceMode === 'serp_list') &&
        state.activeHistoryEntry?.id === h.id;
      const modeShort = MODE_SHORT_LABELS[h.mode] || h.mode;
      const isRank = h.mode === 'serp_list';
      const isBulkList = h.mode === 'bulk_metrics';
      const isSuggest = h.mode === 'suggest_combo';
      const suggestDepthTag = isSuggest
        ? h.params?.depth === 'deep'
          ? ' • Quét sâu A–Z'
          : ' • Tiêu chuẩn'
        : '';
      const spanInfo = isRank
        ? `Top ${h.meta?.checkedDepth || h.params?.depth || 100}`
        : `${h.meta?.returnedMonths || h.params?.historyMonths || 12} tháng${suggestDepthTag}`;
      const activePill = isAct
        ? '<span class="status-pop-badge on" style="margin-left:6px;">Đang xem</span>'
        : '';
      const aiClustersCnt = Number(h.meta?.aiClusterCount || 0);
      const aiKwCnt = Number(h.meta?.aiAnalyzedCount || 0);
      const aiHistPill =
        aiClustersCnt > 0
          ? `<span class="prov-badge prov-ai" style="margin-left:6px;" data-tip="Phiên từ khóa này đã lưu sẵn kết quả AI Quy hoạch Cụm (${fmtNum(aiClustersCnt)} cụm từ ${fmtNum(aiKwCnt)} từ khóa) — mở lại xem ngay không tốn API">✦ ${fmtNum(aiClustersCnt)} cụm AI</span>`
          : '';
      const fresh = getHistoryEntryFreshness(h);
      const missingYoyBadge = fresh.missingYoy
        ? `<span class="hist-stale-badge is-yoy" data-tip="Phiên lưu từ bản cũ chưa có mốc tháng 13 tính Cùng kỳ (YoY) &amp; CPC Trung bình — bấm nút ↻ bên phải để gọi mới API (giữ nguyên Cụm AI cũ)">Thiếu YoY</span>`
        : '';
      const expiredBadge = fresh.isExpired
        ? `<span class="hist-stale-badge is-expired" data-tip="${esc(
            isRank
              ? `Kết quả Check Rank đã quét cách đây ${fresh.ageDays} ngày (quá 7 ngày) — bấm nút ↻ bên phải để quét mới`
              : `Dữ liệu Google Ads đã lưu cách đây ${fresh.ageDays} ngày (vượt chu kỳ 30 ngày) — bấm nút ↻ bên phải để gọi mới API`
          )}">${esc(fresh.expiredLabel)}</span>`
        : '';

      const sampleList = Array.isArray(h.params?.keywords) ? h.params.keywords.slice(0, 4) : [];
      const fileTag = h.params?.fileName
        ? `<span class="prov-badge prov-raw" style="margin-right:6px;" data-tip="Nạp từ file: ${esc(h.params.fileName)}">📂 ${esc(h.params.fileName)}</span>`
        : '';
      const bulkPreviewSub =
        isBulkList && sampleList.length > 1
          ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">Mẫu từ khóa: ${esc(sampleList.join(', '))}${h.keywordCount > sampleList.length ? ', ...' : ''}</div>`
          : '';

      return `<tr class="${isAct ? 'active-hist-row' : ''}" onclick="selectHistoryFromModal('${esc(h.id)}')" title="Bấm để mở lại phiên này (0 tốn API)">
        <td>
          <div style="font-weight:600;color:var(--text);display:flex;align-items:center;flex-wrap:wrap;row-gap:3px;">
            ${fileTag}
            <span>${esc(h.queryLabel)}</span>
            ${missingYoyBadge}
            ${expiredBadge}
            ${aiHistPill}
            ${activePill}
          </div>
          ${bulkPreviewSub}
        </td>
        <td><span class="context-mode-pill" style="font-size:11px;">${esc(modeShort)}</span></td>
        <td class="num" style="font-weight:600;">${fmtNum(h.keywordCount)} từ</td>
        <td style="color:var(--text-secondary);font-size:12px;">${esc(spanInfo)}</td>
        <td style="color:var(--text-muted);font-size:12px;white-space:nowrap;">${esc(fmtTimeShortVi(h.createdAt))}</td>
        <td style="text-align:right;white-space:nowrap;">
          <button type="button" class="mini-icon-btn" style="color:var(--pt-cat-text);margin-right:3px;" onclick="event.stopPropagation();selectHistoryFromModal('${esc(h.id)}')" data-tip="Mở lại dữ liệu đã lưu trong máy (0 tốn API)">Mở lại</button>
          <button type="button" class="mini-icon-btn hist-refresh-btn ${fresh.needsRefresh ? 'is-recommended' : ''}" onclick="refreshHistoryFromModal(event, '${esc(h.id)}')" data-tip="${esc(fresh.refreshTip)}" aria-label="Gọi mới API">${ICON_REFRESH_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" style="color:var(--err-text)" onclick="removeRecentHistoryItem(event, '${esc(h.id)}')" data-tip="Xóa dòng lịch sử này" aria-label="Xóa">${ICON_TRASH_MINI_SVG}</button>
        </td>
      </tr>`;
    })
    .join('');

  const overflowHint =
    filtered.length > MAX_DOM_HISTORY_ROWS
      ? `<div style="padding:8px 12px;font-size:11.5px;color:var(--text-muted);text-align:center;border-top:1px solid var(--border);background:var(--bg-card);">Đang hiển thị <b>${fmtNum(MAX_DOM_HISTORY_ROWS)}</b> / <b>${fmtNum(filtered.length)}</b> phiên gần nhất — gõ ô tìm kiếm phía trên để lọc nhanh bất kỳ phiên nào trong kho ${fmtNum(filtered.length)} phiên.</div>`
      : '';

  wrap.innerHTML = `
    <table class="history-list-table">
      ${colGroupHtml}
      ${theadHtml}
      <tbody>${rowsHtml}</tbody>
    </table>
    ${overflowHint}
  `;
}

async function selectHistoryFromModal(historyId) {
  closeModal('historyModal');
  await loadRecentHistory(historyId);
}

async function refreshHistoryFromModal(event, historyId) {
  event?.stopPropagation();
  closeModal('historyModal');
  try {
    saveCurrentFeatureSession();
    setResultsLoading(true, 'Đang chuẩn bị gọi mới dữ liệu trực tiếp từ API...');
    const res = await apiFetch(`/api/history/${encodeURIComponent(historyId)}`);
    const entry = res.historyEntry;
    if (!entry) {
      setResultsLoading(false);
      showToast('Không tìm thấy phiên lịch sử này để làm mới.', 'error');
      return;
    }

    const p = entry.params || {};
    const isSerpList = entry.mode === 'serp_list';
    const targetQuickTab =
      entry.mode === 'suggest_combo'
        ? 'suggest_combo'
        : entry.mode === 'bulk_metrics'
          ? 'bulk_metrics'
          : 'ads_ideas';

    resetViewModeToFlat();
    state.workspaceMode = isSerpList ? 'serp_list' : 'quick';
    state.activeProject = null;
    state.activeHistoryEntry = entry;
    state.selectedSet.clear();
    clearFilterInputsSilently();

    if (isSerpList) {
      setResultsLoading(false);
      syncWorkspaceCardsUi();
      const orderedKws = (res.keywords || [])
        .slice()
        .sort((a, b) => Number(a.listIndex ?? 0) - Number(b.listIndex ?? 0))
        .map((k) => k.keyword)
        .filter(Boolean);
      const finalKws = orderedKws.length > 0 ? orderedKws : Array.isArray(p.keywords) ? p.keywords : [];
      if (finalKws.length === 0) {
        showToast('Phiên Check Rank này không có danh sách từ khóa để quét lại.', 'error');
        return;
      }
      const ta = document.getElementById('inpSerpListKeywords');
      if (ta) ta.value = finalKws.join('\n');
      const domInp = document.getElementById('inpSerpListDomain');
      if (domInp) domInp.value = p.targetDomain || entry.meta?.targetDomain || '';
      if (p.preferredProvider && document.getElementById('selSerpListProvider')) {
        document.getElementById('selSerpListProvider').value = p.preferredProvider;
      }
      const histDepth = Number(p.depth || entry.meta?.checkedDepth || state.rankCheckDepth || 50);
      if ([30, 50, 100].includes(histDepth)) {
        onChangeRankCheckDepth(histDepth);
      }
      if (document.getElementById('chkSerpListWithAds')) {
        document.getElementById('chkSerpListWithAds').checked = Boolean(
          p.includeAdsMetrics || Number(entry.meta?.returnedMonths || 0) > 0
        );
      }
      updateSerpListCounter();
      await submitSerpListLookup({ forceBypassCache: true });
      return;
    }

    switchLookupTab(targetQuickTab, { skipSaveCurrent: true, skipRestoreTarget: true });
    if ([12, 24, 36, 48].includes(Number(p.historyMonths))) {
      state.historyMonths = Number(p.historyMonths);
      const histSel = document.getElementById('selHistoryMonths');
      if (histSel) histSel.value = String(state.historyMonths);
    }
    syncWorkspaceCardsUi();

    const seeds = Array.isArray(p.keywords) ? p.keywords : [];
    if (targetQuickTab === 'ads_ideas') {
      const kwVal = seeds.length > 0 ? seeds.join(', ') : !p.pageUrl ? entry.queryLabel || '' : '';
      document.getElementById('ideasKeywords').value = kwVal;
      document.getElementById('ideasUrl').value = p.pageUrl || '';
      if (p.pageSize) document.getElementById('ideasLimit').value = String(p.pageSize);
      await submitAdsIdeas({ forceBypassCache: true, forceNoAppend: true });
    } else if (targetQuickTab === 'suggest_combo') {
      document.getElementById('suggestSeeds').value = seeds.length > 0 ? seeds.join(', ') : entry.queryLabel || '';
      if (p.depth) document.getElementById('suggestDepth').value = p.depth;
      await submitSuggestCombo({ forceBypassCache: true, forceNoAppend: true });
    } else if (targetQuickTab === 'bulk_metrics') {
      const fullKws = (res.keywords || []).map((k) => k.keyword).filter(Boolean);
      const listToRun = fullKws.length > 0 ? fullKws : seeds;
      document.getElementById('bulkTextarea').value = listToRun.join('\n');
      state.uploadedCsvFileName = p.fileName || '';
      const csvInfo = document.getElementById('csvPreviewInfo');
      if (csvInfo) {
        csvInfo.textContent = p.fileName ? `📂 Nguồn file: ${p.fileName}` : '';
      }
      updateBulkInputCounter();
      await submitBulkMetrics({ forceBypassCache: true, forceNoAppend: true });
    }
  } catch (err) {
    setResultsLoading(false);
    showToast('Không thể gọi mới phiên lịch sử: ' + err.message, 'error');
  }
}

function renderAnalysisContextBar() {
  const bar = document.getElementById('analysisContextBar');
  const topSaveBtn = document.getElementById('btnTopSaveToProj');
  const cleanQuickBtns = document.querySelectorAll('.js-clean-quick-btn');
  if (!bar) return;

  if (state.keywords.length === 0) {
    bar.style.display = 'none';
    if (topSaveBtn) topSaveBtn.style.display = 'none';
    cleanQuickBtns.forEach((b) => {
      b.style.display = 'none';
    });
    renderSerpRankOverviewBar();
    return;
  }

  if (state.workspaceMode === 'quick' || state.workspaceMode === 'serp_list') {
    if (topSaveBtn) topSaveBtn.style.display = 'inline-flex';
    cleanQuickBtns.forEach((b) => {
      b.style.display = state.workspaceMode === 'quick' ? 'inline-flex' : 'none';
    });

    // When Trend Chart has monthly data OR we are in Check Rank mode (#serpRankOverviewBar),
    // context metadata (Source Mechanism + Timestamp) is merged directly into the Trend / Rank card
    // to eliminate vertical height bloat & duplicated keyword/count/month strings!
    const hasMonthlyChart = state.keywords.some((k) => Array.isArray(k.monthly) && k.monthly.length >= 2);
    if (hasMonthlyChart || state.workspaceMode === 'serp_list') {
      bar.style.display = 'none';
      renderSerpRankOverviewBar();
      return;
    }

    // Minimal fallback ONLY for static CSV imports that have 0 monthly trend chart
    const h = state.activeHistoryEntry;
    const modeShort = h ? MODE_SHORT_LABELS[h.mode] || h.mode : 'Nhập CSV';
    const timeStr = h?.createdAt ? ` • Lúc ${fmtTimeShortVi(h.createdAt)}` : '';
    bar.style.display = 'flex';
    bar.innerHTML = `
      <div class="analysis-context-info">
        <span class="context-mode-pill">${esc(modeShort)}</span>
        <span><b>${fmtNum(state.keywords.length)} từ khóa</b> (chưa có chuỗi lịch sử tháng)${esc(timeStr)}</span>
      </div>
    `;
    renderSerpRankOverviewBar();
    return;
  }

  // Project Mode
  if (topSaveBtn) topSaveBtn.style.display = 'none';
  cleanQuickBtns.forEach((b) => {
    b.style.display = 'none';
  });
  bar.style.display = 'none';
  renderSerpRankOverviewBar();
}

function toggleSerpRankChart(event) {
  event?.stopPropagation();
  state.serpChartCollapsed = !state.serpChartCollapsed;
  try {
    window.localStorage?.setItem('kp_serp_chart_collapsed', state.serpChartCollapsed ? '1' : '0');
  } catch {
    // ignore storage quota errors
  }
  renderSerpRankOverviewBar();
}

function hoverSerpDonutSlice(lbl, pctStr, subStr, color) {
  const pctEl = document.getElementById('serpDonutPct');
  const lblEl = document.getElementById('serpDonutLbl');
  const subEl = document.getElementById('serpDonutSub');
  if (pctEl) {
    pctEl.textContent = pctStr;
    pctEl.style.color = color || 'var(--text)';
  }
  if (lblEl) lblEl.textContent = lbl;
  if (subEl) subEl.textContent = subStr;
}

function resetSerpDonutCenter() {
  const def = state._defaultSerpDonutCenter;
  if (!def) return;
  hoverSerpDonutSlice(def.lbl, def.pct, def.sub, def.color);
}

async function copySerpKpiSummaryForSheets(event) {
  event?.stopPropagation();
  const snap = state._lastSerpKpiSnapshot;
  if (!snap || snap.checked <= 0) return;

  const pctNum = (n) => Math.round((n / snap.checked) * 1000) / 10;
  const rows2D = [
    ['Hạng mục KPI Thứ hạng', 'Số lượng từ khóa', 'Tỷ lệ (%)', 'Tên miền theo dõi'],
    ['Tổng từ khóa kiểm tra', snap.checked, 100, snap.domain],
    ['KPI Top 3 (Hạng 1-3)', snap.top3, pctNum(snap.top3), snap.domain],
    ['KPI Top 5 (Hạng 1-5)', snap.top5, pctNum(snap.top5), snap.domain],
    ['KPI Top 10 (Trang 1 • Hạng 1-10)', snap.top10, pctNum(snap.top10), snap.domain],
    ['Chi tiết: Hạng 4-5', snap.top4_5, pctNum(snap.top4_5), snap.domain],
    ['Chi tiết: Hạng 6-10', snap.top6_10, pctNum(snap.top6_10), snap.domain],
  ];
  if (snap.top30 > 0 || snap.deep > 0) {
    rows2D.push(
      ['Top 11-30 (Trang 2-3)', snap.top30, pctNum(snap.top30), snap.domain],
      ['Top 31-100 (Trang 4-10)', snap.deep, pctNum(snap.deep), snap.domain]
    );
  }
  rows2D.push(
    ['Ngoài Top (Chưa có URL)', snap.miss, pctNum(snap.miss), snap.domain],
    ['Số URL khác nhau đang lên Top', snap.uniqueUrls, '', snap.domain]
  );

  try {
    await copyRows2DForGoogleSheets(rows2D);
    showToast(
      `📋 Đã copy bảng tổng hợp KPI Thứ hạng (Top 3 • Top 5 • Top 10) của ${snap.domain} — Sang Google Sheets bấm Ctrl + V để dán ngay!`,
      'success'
    );
  } catch {
    showToast('Không thể sao chép bảng KPI tự động trên trình duyệt này.', 'error');
  }
}

function renderSerpRankOverviewBar() {
  const bar = document.getElementById('serpRankOverviewBar');
  if (!bar) return;
  if (state.workspaceMode !== 'serp_list' || state.keywords.length === 0) {
    bar.style.display = 'none';
    return;
  }

  let checked = 0;
  let top3 = 0;
  let top4_5 = 0;
  let top6_10 = 0;
  let top30 = 0;
  let deep = 0;
  let miss = 0;
  let viaSerper = 0;
  let viaDfs = 0;
  let checkedDom = '';
  let maxDepth = 10;
  const uniqueUrls = new Set();
  let cannibalCount = 0;

  for (const k of state.keywords) {
    if (!k.serpData) continue;
    checked++;
    const sd = k.serpData;
    if (!checkedDom && sd.checkedDomain) checkedDom = sd.checkedDomain;
    if (Number(sd.checkedDepth || 0) > maxDepth) maxDepth = Number(sd.checkedDepth);
    if (sd.provider === 'dataforseo') viaDfs++;
    else viaSerper++;
    const r = sd.ownDomainRank != null ? Number(sd.ownDomainRank) : null;
    if (r != null && Number.isFinite(r)) {
      if (r <= 3) top3++;
      else if (r <= 5) top4_5++;
      else if (r <= 10) top6_10++;
      else if (r <= 30) top30++;
      else deep++;

      const cleanUrl = cleanSerpTrackingUrl(sd.ownDomainUrl || '');
      if (cleanUrl) {
        const canon = normalizeCanonicalUrlKey(cleanUrl);
        if (canon) uniqueUrls.add(canon);

        if (sd.checkedDomain) {
          const pool = sd.rankedPool || sd.topResults || [];
          const seenForKw = new Set([canon]);
          for (const h of pool) {
            if (!h?.url || !h?.domain) continue;
            if (!(h.domain === sd.checkedDomain || h.domain.endsWith('.' + sd.checkedDomain))) continue;
            const hk = normalizeCanonicalUrlKey(h.url);
            if (hk && !seenForKw.has(hk)) {
              seenForKw.add(hk);
              cannibalCount++;
              break;
            }
          }
        }
      }
    } else if (sd.checkedDomain) {
      miss++;
    }
  }

  if (checked === 0) {
    bar.style.display = 'none';
    return;
  }

  const top5 = top3 + top4_5;
  const top10 = top5 + top6_10;
  const pctFixed = (n) => ((n / checked) * 100).toFixed(1);
  const pctShort = (n) => pctFixed(n).replace(/\.0$/, '');

  const timeNote = state.activeHistoryEntry?.createdAt
    ? ` • Lúc ${fmtTimeShortVi(state.activeHistoryEntry.createdAt)}`
    : '';

  if (!checkedDom) {
    bar.className = 'serp-rank-overview';
    bar.style.display = 'flex';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="proj-stat-pill">📊 Đã quét Top Google VN cho <b>${fmtNum(checked)}</b> từ khóa (Điền tên miền ở ô trên nếu muốn đo tỷ lệ KPI Top 3 • Top 5 • Top 10)</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11.5px;color:var(--text-muted);">
        <span>Nguồn: <b style="color:var(--ok-text)">Serper.dev (${fmtNum(viaSerper)})</b>${viaDfs > 0 ? ` • <b style="color:var(--pt-flt-text)">DataForSEO (${fmtNum(viaDfs)})</b>` : ''}${esc(timeNote)}</span>
        <button type="button" class="mini-icon-btn" onclick="enterSerpListWorkspace('reset_results')" title="Xóa kết quả hiện tại về trang trắng (lịch sử vẫn giữ nguyên)">🧹 Làm mới</button>
      </div>
    `;
    return;
  }

  state._lastSerpKpiSnapshot = {
    domain: checkedDom,
    checked,
    top3,
    top4_5,
    top5,
    top6_10,
    top10,
    top30,
    deep,
    miss,
    uniqueUrls: uniqueUrls.size,
  };

  const tf = state.rankTierFilter;
  const isCollapsed = Boolean(state.serpChartCollapsed);
  bar.className = `serp-rank-overview serp-rank-card${isCollapsed ? ' is-collapsed' : ''}`;
  bar.style.display = 'flex';

  const pillsHtml = `
    <span class="proj-stat-pill" style="border-color:rgba(6,182,212,0.4);color:var(--pt-flt-text)">🌐 Domain: <b>${esc(checkedDom)}</b></span>
    <span class="proj-stat-pill rank-filter-pill ${!tf ? 'active' : ''}" onclick="quickFilterRankTier('')" title="Hiển thị toàn bộ ${fmtNum(checked)} từ khóa">Tất cả: <b>${fmtNum(checked)}</b></span>
    <span class="proj-stat-pill rank-filter-pill ${tf === 'top3' ? 'active' : ''}" style="color:var(--ok-text)" onclick="quickFilterRankTier('top3')" title="Mốc KPI Top 3 (Hạng 1–3): ${fmtNum(top3)} từ (${pctFixed(top3)}%) — Bấm để lọc">🏆 Top 1–3: <b>${fmtNum(top3)}</b><span class="rank-pill-pct">(${pctShort(top3)}%)</span></span>
    <span class="proj-stat-pill rank-filter-pill kpi-top5-pill ${tf === 'top5' ? 'active' : ''}" onclick="quickFilterRankTier('top5')" title="Mốc KPI Top 5 tích lũy (Hạng 1–5): ${fmtNum(top5)} từ (${pctFixed(top5)}%) — Gồm ${fmtNum(top3)} từ Top 1–3 + ${fmtNum(top4_5)} từ Hạng 4–5. Bấm để lọc danh sách đạt Top 5">🎯 Top 1–5: <b>${fmtNum(top5)}</b><span class="rank-pill-pct">(${pctShort(top5)}%)</span></span>
    <span class="proj-stat-pill rank-filter-pill ${tf === 'top6_10' ? 'active' : ''}" style="color:var(--pt-cat-text)" onclick="quickFilterRankTier('top6_10')" title="Hạng 6–10 (Nửa dưới Trang 1): ${fmtNum(top6_10)} từ (${pctFixed(top6_10)}%) — Bấm để lọc">Top 6–10: <b>${fmtNum(top6_10)}</b><span class="rank-pill-pct">(${pctShort(top6_10)}%)</span></span>
    <span class="proj-stat-pill rank-filter-pill ${tf === 'top10' ? 'active' : ''}" style="color:var(--primary)" onclick="quickFilterRankTier('top10')" title="Mốc KPI Trang 1 tích lũy (Hạng 1–10): ${fmtNum(top10)} từ (${pctFixed(top10)}%) — Bấm để lọc toàn bộ từ khóa Trang 1">📘 Top 1–10: <b>${fmtNum(top10)}</b><span class="rank-pill-pct">(${pctShort(top10)}%)</span></span>
    ${top30 > 0 ? `<span class="proj-stat-pill rank-filter-pill ${tf === 'top11_30' ? 'active' : ''}" style="color:var(--warn-text)" onclick="quickFilterRankTier('top11_30')" title="Trang 2–3 tiệm cận (Hạng 11–30): ${fmtNum(top30)} từ (${pctFixed(top30)}%) — Bấm để lọc">Top 11–30: <b>${fmtNum(top30)}</b><span class="rank-pill-pct">(${pctShort(top30)}%)</span></span>` : ''}
    ${deep > 0 ? `<span class="proj-stat-pill rank-filter-pill ${tf === 'top31_100' ? 'active' : ''}" onclick="quickFilterRankTier('top31_100')" title="Hạng 31–${maxDepth}: ${fmtNum(deep)} từ (${pctFixed(deep)}%) — Bấm để lọc">Top 31–${maxDepth}: <b>${fmtNum(deep)}</b><span class="rank-pill-pct">(${pctShort(deep)}%)</span></span>` : ''}
    <span class="proj-stat-pill rank-filter-pill ${tf === 'miss' ? 'active' : ''}" onclick="quickFilterRankTier('miss')" title="Chưa có URL trong Top ${maxDepth}: ${fmtNum(miss)} từ (${pctFixed(miss)}%) — Bấm để lọc">Ngoài Top ${maxDepth}: <b>${fmtNum(miss)}</b><span class="rank-pill-pct">(${pctShort(miss)}%)</span></span>
  `;

  const collapseBtnHtml = `
    <button
      type="button"
      class="collapse-toggle-btn ${isCollapsed ? 'is-collapsed' : ''}"
      onclick="toggleSerpRankChart(event)"
      title="${isCollapsed ? 'Mở biểu đồ tỷ lệ thứ hạng & bảng theo dõi KPI Top 3 / Top 5 / Top 10' : 'Thu gọn biểu đồ tỷ lệ thứ hạng thành 1 dòng gọn'}"
    >
      <svg class="collapse-lead-icon" viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21.21 15.89A10 10 0 1 1 8 2.83"></path>
        <path d="M22 12A10 10 0 0 0 12 2v10z"></path>
      </svg>
      <span>${isCollapsed ? 'Mở biểu đồ' : 'Thu gọn'}</span>
      <span class="collapse-chevron-badge" aria-hidden="true">
        <svg class="trend-collapse-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="17 11 12 6 7 11"></polyline>
          <polyline points="17 18 12 13 7 18"></polyline>
        </svg>
      </span>
    </button>
  `;

  // Mutually-exclusive slices summing to exact 100% for Donut & Stacked Distribution Bar
  const disjointTiers = [
    { key: 'top3', label: 'Top 1–3 (Dẫn đầu)', short: 'TOP 1–3', val: top3, pct: pctFixed(top3), color: '#10b981', always: true },
    { key: 'top4_5', label: 'Top 4–5 (Nhóm Top 5)', short: 'HẠNG 4–5', val: top4_5, pct: pctFixed(top4_5), color: '#06b6d4', always: true },
    { key: 'top6_10', label: 'Top 6–10 (Nửa dưới T1)', short: 'TOP 6–10', val: top6_10, pct: pctFixed(top6_10), color: '#3b82f6', always: true },
    { key: 'top11_30', label: 'Top 11–30 (Trang 2–3)', short: 'TOP 11–30', val: top30, pct: pctFixed(top30), color: '#f59e0b', always: top30 > 0 },
    { key: 'top31_100', label: `Top 31–${maxDepth} (Trang 4–${Math.max(4, Math.ceil(maxDepth / 10))})`, short: `TOP 31–${maxDepth}`, val: deep, pct: pctFixed(deep), color: '#8b5cf6', always: deep > 0 },
    { key: 'miss', label: `Ngoài Top ${maxDepth} (Chưa có URL)`, short: `NGOÀI TOP ${maxDepth}`, val: miss, pct: pctFixed(miss), color: '#94a3b8', always: true },
  ];

  const visibleTiers = disjointTiers.filter((t) => t.always || t.val > 0);
  const nonZeroTiers = disjointTiers.filter((t) => t.val > 0);

  const miniSegsHtml = nonZeroTiers
    .map(
      (s) =>
        `<span class="serp-mini-seg" style="width:${((s.val / checked) * 100).toFixed(2)}%;background:${s.color}" onclick="quickFilterRankTier('${s.key}')" title="${esc(s.label)}: ${fmtNum(s.val)} từ (${s.pct}%) — Bấm để lọc"></span>`
    )
    .join('');

  // Determine default Donut Center readout (reflects active filter if selected, otherwise highlights Page 1 / Top 5 KPI)
  let centerDef = {
    pct: `${pctFixed(top10)}%`,
    lbl: 'TRANG 1 (TOP 10)',
    sub: `${fmtNum(top10)} / ${fmtNum(checked)} từ`,
    color: '#3b82f6',
  };
  if (tf === 'top3') {
    centerDef = { pct: `${pctFixed(top3)}%`, lbl: 'KPI TOP 1–3', sub: `${fmtNum(top3)} / ${fmtNum(checked)} từ`, color: '#10b981' };
  } else if (tf === 'top5') {
    centerDef = { pct: `${pctFixed(top5)}%`, lbl: 'KPI TOP 1–5', sub: `${fmtNum(top5)} / ${fmtNum(checked)} từ`, color: '#06b6d4' };
  } else if (tf === 'top4_5') {
    centerDef = { pct: `${pctFixed(top4_5)}%`, lbl: 'HẠNG 4–5', sub: `${fmtNum(top4_5)} / ${fmtNum(checked)} từ`, color: '#06b6d4' };
  } else if (tf === 'top6_10') {
    centerDef = { pct: `${pctFixed(top6_10)}%`, lbl: 'TOP 6–10', sub: `${fmtNum(top6_10)} / ${fmtNum(checked)} từ`, color: '#3b82f6' };
  } else if (tf === 'top11_30') {
    centerDef = { pct: `${pctFixed(top30)}%`, lbl: 'TOP 11–30', sub: `${fmtNum(top30)} / ${fmtNum(checked)} từ`, color: '#f59e0b' };
  } else if (tf === 'top31_100') {
    centerDef = { pct: `${pctFixed(deep)}%`, lbl: 'TOP 31–100', sub: `${fmtNum(deep)} / ${fmtNum(checked)} từ`, color: '#8b5cf6' };
  } else if (tf === 'miss') {
    centerDef = { pct: `${pctFixed(miss)}%`, lbl: 'NGOÀI TOP', sub: `${fmtNum(miss)} / ${fmtNum(checked)} từ`, color: '#94a3b8' };
  }
  state._defaultSerpDonutCenter = centerDef;

  const R = 58;
  const C = 2 * Math.PI * R;
  let cumLen = 0;
  const gapPx = nonZeroTiers.length > 1 ? 1.3 : 0;
  const donutCirclesHtml = nonZeroTiers
    .map((s) => {
      const len = (s.val / checked) * C;
      const drawLen = gapPx > 0 ? Math.max(0.8, len - gapPx) : len;
      const dashArray = `${drawLen.toFixed(2)} ${C.toFixed(2)}`;
      const dashOffset = (-cumLen).toFixed(2);
      cumLen += len;
      const isSliceActive =
        tf === s.key ||
        (tf === 'top5' && (s.key === 'top3' || s.key === 'top4_5')) ||
        (tf === 'top10' && (s.key === 'top3' || s.key === 'top4_5' || s.key === 'top6_10'));
      return `<circle
        class="serp-donut-seg ${isSliceActive ? 'is-active' : ''}"
        cx="76"
        cy="76"
        r="${R}"
        stroke="${s.color}"
        stroke-dasharray="${dashArray}"
        stroke-dashoffset="${dashOffset}"
        onclick="quickFilterRankTier('${s.key}')"
        onmouseenter="hoverSerpDonutSlice('${s.short}', '${s.pct}%', '${fmtNum(s.val)} / ${fmtNum(checked)} từ', '${s.color}')"
        onmouseleave="resetSerpDonutCenter()"
      ><title>${esc(s.label)}: ${fmtNum(s.val)} từ (${s.pct}%) — Bấm để lọc</title></circle>`;
    })
    .join('');

  const stackedSegsHtml = nonZeroTiers
    .map(
      (s) =>
        `<span
          class="serp-stacked-seg"
          style="width:${((s.val / checked) * 100).toFixed(2)}%;background:${s.color}"
          onclick="quickFilterRankTier('${s.key}')"
          onmouseenter="hoverSerpDonutSlice('${s.short}', '${s.pct}%', '${fmtNum(s.val)} / ${fmtNum(checked)} từ', '${s.color}')"
          onmouseleave="resetSerpDonutCenter()"
          title="${esc(s.label)}: ${fmtNum(s.val)} từ (${s.pct}%) — Bấm để lọc"
        ></span>`
    )
    .join('');

  const tierRowsHtml = visibleTiers
    .map((s) => {
      const widthPct = Math.min(100, Math.max(0, (s.val / checked) * 100));
      return `
        <div
          class="serp-tier-row ${tf === s.key ? 'active' : ''}"
          onclick="quickFilterRankTier('${s.key}')"
          onmouseenter="hoverSerpDonutSlice('${s.short}', '${s.pct}%', '${fmtNum(s.val)} / ${fmtNum(checked)} từ', '${s.color}')"
          onmouseleave="resetSerpDonutCenter()"
          title="${esc(s.label)}: ${fmtNum(s.val)} từ khóa (${s.pct}%) — Bấm để lọc danh sách bên dưới"
        >
          <span class="serp-tier-name">
            <span class="serp-tier-dot" style="background:${s.color}"></span>
            <span>${esc(s.label)}</span>
          </span>
          <div class="serp-tier-track">
            <div class="serp-tier-fill" style="width:${widthPct.toFixed(1)}%;background:${s.color}"></div>
          </div>
          <span class="serp-tier-cnt">${fmtNum(s.val)} từ</span>
          <span class="serp-tier-pct" style="color:${s.val > 0 && s.key !== 'miss' ? s.color : 'var(--text-secondary)'}">${s.pct}%</span>
        </div>
      `;
    })
    .join('');

  const kpiCards = [
    {
      key: 'top3',
      title: '🏆 KPI Top 3 (Hạng 1–3)',
      short: 'KPI TOP 1–3',
      val: top3,
      pct: pctFixed(top3),
      color: '#10b981',
      cls: '',
      tip: `Đạt Top 1–3: ${fmtNum(top3)} / ${fmtNum(checked)} từ (${pctFixed(top3)}%) — Bấm để lọc`,
    },
    {
      key: 'top5',
      title: '🎯 KPI Top 5 (Hạng 1–5)',
      short: 'KPI TOP 1–5',
      val: top5,
      pct: pctFixed(top5),
      color: '#06b6d4',
      cls: 'is-top5',
      tip: `Đạt chuẩn KPI Top 5 tích lũy (Hạng 1–5): ${fmtNum(top5)} / ${fmtNum(checked)} từ (${pctFixed(top5)}%) — Gồm ${fmtNum(top3)} từ Top 1–3 + ${fmtNum(top4_5)} từ Hạng 4–5. Bấm để lọc`,
    },
    {
      key: 'top10',
      title: '📘 KPI Top 10 (Trang 1)',
      short: 'TRANG 1 (TOP 10)',
      val: top10,
      pct: pctFixed(top10),
      color: '#3b82f6',
      cls: '',
      tip: `Đạt chuẩn KPI Trang 1 tích lũy (Hạng 1–10): ${fmtNum(top10)} / ${fmtNum(checked)} từ (${pctFixed(top10)}%) — Bấm để lọc`,
    },
  ];

  const kpiTilesHtml = kpiCards
    .map((k) => {
      const wPct = Math.min(100, Math.max(0, (k.val / checked) * 100));
      return `
        <div
          class="serp-kpi-tile ${k.cls} ${tf === k.key ? 'active' : ''}"
          onclick="quickFilterRankTier('${k.key}')"
          onmouseenter="hoverSerpDonutSlice('${k.short}', '${k.pct}%', '${fmtNum(k.val)} / ${fmtNum(checked)} từ', '${k.color}')"
          onmouseleave="resetSerpDonutCenter()"
          title="${esc(k.tip)}"
        >
          <div class="serp-kpi-row-main">
            <span class="serp-kpi-lbl">${k.title}</span>
            <span class="serp-kpi-nums">
              <span class="serp-kpi-cnt">${fmtNum(k.val)} từ</span>
              <span class="serp-kpi-rate" style="color:${k.color}">${k.pct}%</span>
            </span>
          </div>
          <div class="serp-kpi-bar">
            <div class="serp-kpi-bar-fill" style="width:${wPct.toFixed(1)}%;background:${k.color}"></div>
          </div>
        </div>
      `;
    })
    .join('');

  bar.innerHTML = `
    <div class="serp-rank-top-bar">
      <div class="serp-rank-pills-wrap">
        ${pillsHtml}
      </div>
      <div class="serp-rank-actions-right">
        <span>Nguồn: <b style="color:var(--ok-text)">Serper.dev (${fmtNum(viaSerper)})</b>${viaDfs > 0 ? ` • <b style="color:var(--pt-flt-text)">DataForSEO (${fmtNum(viaDfs)})</b>` : ''}${esc(timeNote)}</span>
        <button type="button" class="mini-icon-btn" onclick="enterSerpListWorkspace('reset_results')" title="Xóa kết quả hiện tại về trang trắng (lịch sử vẫn giữ nguyên)">🧹 Làm mới</button>
        ${collapseBtnHtml}
      </div>
    </div>

    <div class="serp-rank-mini-bar" title="Tỷ lệ phân bổ thứ hạng trên ${fmtNum(checked)} từ khóa — Bấm 'Mở biểu đồ' để xem chi tiết % &amp; KPI Top 5">
      ${miniSegsHtml}
    </div>

    <div class="serp-rank-chart-body">
      <div class="serp-donut-col">
        <div class="serp-donut-wrap">
          <svg class="serp-donut-svg" viewBox="0 0 152 152" aria-label="Biểu đồ tròn tỷ lệ thứ hạng từ khóa">
            <circle cx="76" cy="76" r="${R}" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="15.5" />
            ${donutCirclesHtml}
          </svg>
          <div class="serp-donut-center">
            <div id="serpDonutPct" class="serp-donut-pct" style="color:${centerDef.color}">${centerDef.pct}</div>
            <div id="serpDonutLbl" class="serp-donut-lbl">${esc(centerDef.lbl)}</div>
            <div id="serpDonutSub" class="serp-donut-sub">${esc(centerDef.sub)}</div>
          </div>
        </div>
      </div>

      <div class="serp-dist-col">
        <div class="serp-dist-head">
          <span class="serp-dist-title">Phân bổ Tỷ lệ Từ khóa theo Nhóm Hạng (100%)</span>
          <span class="serp-dist-hint">Rê chuột xem tỷ trọng • Bấm vào thanh để lọc bảng</span>
        </div>
        <div class="serp-stacked-bar">${stackedSegsHtml}</div>
        <div class="serp-tier-bars">${tierRowsHtml}</div>
      </div>

      <div class="serp-kpi-target-col">
        <div class="serp-kpi-head">
          <span class="serp-kpi-title">🎯 Đồng bộ Mốc KPI Mục tiêu</span>
          <button type="button" class="mini-icon-btn" style="height:22px;padding:0 7px;font-size:10.8px;" onclick="copySerpKpiSummaryForSheets(event)" title="Copy bảng số liệu KPI (Top 3 • Top 5 • Top 10 • Ngoài Top) để dán thẳng Ctrl+V vào Google Sheets">📋 Copy KPI</button>
        </div>
        ${kpiTilesHtml}
        <div class="serp-kpi-foot">
          <span>🔗 <b>${fmtNum(uniqueUrls.size)}</b> URL đang lên Top</span>
          ${cannibalCount > 0 ? `<span style="color:var(--warn-text);" title="Số từ khóa có từ 2 URL trở lên cùng website xuất hiện trên kết quả tìm kiếm">⚠️ <b>${fmtNum(cannibalCount)}</b> từ trùng URL</span>` : `<span>Tổng: <b>${fmtNum(checked)}</b> từ</span>`}
        </div>
      </div>
    </div>
  `;
}

function resetViewModeToFlat() {
  state.viewMode = 'flat';
  state.currentPage = 1;
  document.getElementById('btnViewFlat')?.classList.add('active');
  document.getElementById('btnViewCluster')?.classList.remove('active');
}

function createEmptyFeatureSession(slotKey = 'ads_ideas') {
  const isSerp = slotKey === 'serp_list';
  return {
    activeHistoryEntry: null,
    deviceBreakdown: null,
    keywords: [],
    selectedKeywords: [],
    lastSearchedSeeds: [],
    trendFocusKeyword: '',
    viewMode: 'flat',
    sortBy: isSerp ? 'listOrder' : 'avgMonthlySearches',
    sortDir: isSerp ? 'asc' : 'desc',
    currentPage: 1,
    rankTierFilter: '',
    quickSearch: '',
  };
}

function getActiveFeatureSlotKey() {
  if (state.workspaceMode === 'quick') {
    return state.activeLookupTab || 'ads_ideas';
  }
  if (state.workspaceMode === 'serp_list') {
    return 'serp_list';
  }
  return null;
}

function saveCurrentFeatureSession() {
  const slot = getActiveFeatureSlotKey();
  if (!slot) return;
  state.featureSessions[slot] = {
    activeHistoryEntry: state.activeHistoryEntry || null,
    deviceBreakdown: state.deviceBreakdown || null,
    keywords: Array.isArray(state.keywords) ? state.keywords : [],
    selectedKeywords: Array.from(state.selectedSet || []),
    lastSearchedSeeds: Array.from(state.lastSearchedSeeds || []),
    trendFocusKeyword: state.trendFocusKeyword || '',
    viewMode: state.viewMode || 'flat',
    sortBy: state.sortBy || (slot === 'serp_list' ? 'listOrder' : 'avgMonthlySearches'),
    sortDir: state.sortDir || (slot === 'serp_list' ? 'asc' : 'desc'),
    currentPage: state.currentPage || 1,
    rankTierFilter: state.rankTierFilter || '',
    quickSearch: document.getElementById('inpTableQuickSearch')?.value || '',
  };
}

function restoreFeatureSession(slotKey) {
  const snap = state.featureSessions[slotKey] || createEmptyFeatureSession(slotKey);
  clearFilterInputsSilently();

  state.activeHistoryEntry = snap.activeHistoryEntry || null;
  state.deviceBreakdown = snap.deviceBreakdown || null;
  state.keywords = Array.isArray(snap.keywords) ? snap.keywords : [];
  state.filteredKeywords = [];
  state.currentPageItems = [];
  state.selectedSet = new Set(snap.selectedKeywords || []);
  state.lastSearchedSeeds = new Set(snap.lastSearchedSeeds || []);
  state.trendFocusKeyword = snap.trendFocusKeyword || '';
  state.viewMode = snap.viewMode === 'cluster' ? 'cluster' : 'flat';
  state.sortBy = snap.sortBy || (slotKey === 'serp_list' ? 'listOrder' : 'avgMonthlySearches');
  state.sortDir = snap.sortDir || (slotKey === 'serp_list' ? 'asc' : 'desc');
  state.currentPage = Math.max(1, Number(snap.currentPage || 1));
  state.rankTierFilter = snap.rankTierFilter || '';

  document.getElementById('btnViewFlat')?.classList.toggle('active', state.viewMode === 'flat');
  document.getElementById('btnViewCluster')?.classList.toggle('active', state.viewMode === 'cluster');

  const tqs = document.getElementById('inpTableQuickSearch');
  if (tqs) tqs.value = snap.quickSearch || '';
  syncTableQuickSearchUi();

  syncWorkspaceCardsUi();
  updateProjectHeader();
  renderProjectSidebar();
  renderRecentHistoryBar();
  renderAnalysisContextBar();
  updateKpis();
  applyFilters(false);
}

function enterQuickCleanWorkspace(clearActiveTabOnly = false) {
  const activeTab = state.activeLookupTab || 'ads_ideas';

  if (clearActiveTabOnly) {
    state.workspaceMode = 'quick';
    state.activeProject = null;
    state.featureSessions[activeTab] = createEmptyFeatureSession(activeTab);

    if (activeTab === 'ads_ideas') {
      document.getElementById('ideasKeywords').value = '';
      document.getElementById('ideasUrl').value = '';
    } else if (activeTab === 'suggest_combo') {
      document.getElementById('suggestSeeds').value = '';
    } else if (activeTab === 'bulk_metrics') {
      document.getElementById('bulkTextarea').value = '';
      state.uploadedCsvFileName = '';
      const csvInfo = document.getElementById('csvPreviewInfo');
      if (csvInfo) csvInfo.textContent = '';
      updateBulkInputCounter();
    }

    restoreFeatureSession(activeTab);
    return;
  }

  if (state.workspaceMode !== 'quick') {
    saveCurrentFeatureSession();
  }
  state.workspaceMode = 'quick';
  state.activeProject = null;
  restoreFeatureSession(activeTab);
}

function hasActiveSerpQueueWork() {
  return (state.serpQueue?.jobs || []).some((j) => j.status === 'running' || j.status === 'queued');
}

function syncRankCheckDepthUi() {
  const depth = [30, 50, 100].includes(Number(state.rankCheckDepth)) ? Number(state.rankCheckDepth) : 50;
  state.rankCheckDepth = depth;
  const listSel = document.getElementById('selSerpListDepth');
  if (listSel) listSel.value = String(depth);
  const modalSel = document.getElementById('selRankDepth');
  if (modalSel) modalSel.value = String(depth);
  const badge = document.getElementById('serpListDepthBadge');
  if (badge) {
    badge.textContent = `Top ${depth} • Tự dừng sớm • Serper.dev → Backup DataForSEO`;
  }
}

function onChangeRankCheckDepth(val) {
  const parsed = Number(val);
  if (![30, 50, 100].includes(parsed)) return;
  state.rankCheckDepth = parsed;
  try {
    window.localStorage?.setItem('kp_rank_depth', String(parsed));
  } catch {
    // ignore storage errors
  }
  syncRankCheckDepthUi();
}

function enterSerpListWorkspace(clearMode = false) {
  if (state.workspaceMode !== 'serp_list') {
    saveCurrentFeatureSession();
  }
  state.workspaceMode = 'serp_list';
  state.activeProject = null;

  const domInp = document.getElementById('inpSerpListDomain');
  if (domInp && !domInp.value && state.rankTargetDomain) {
    domInp.value = state.rankTargetDomain;
  }

  if (clearMode === 'reset_results') {
    state.serpQueue.viewingJobId = null;
    state.serpQueue.userPinnedJob = true;
    state.featureSessions.serp_list = createEmptyFeatureSession('serp_list');
  } else if (clearMode === true) {
    const kwInp = document.getElementById('inpSerpListKeywords');
    if (kwInp) kwInp.value = '';
    if (!hasActiveSerpQueueWork()) {
      state.serpQueue.viewingJobId = null;
      state.featureSessions.serp_list = createEmptyFeatureSession('serp_list');
    }
  }

  updateSerpListCounter();
  syncRankCheckDepthUi();
  restoreFeatureSession('serp_list');
  syncSerpQueueUi();
}

function updateSerpListCounter() {
  const badge = document.getElementById('serpListCountBadge');
  const inp = document.getElementById('inpSerpListKeywords');
  if (!badge || !inp) return;
  const list = parseUniqueOrderedKeywords(inp.value);
  badge.textContent = `${fmtNum(list.length)} từ`;
}

function clearSerpListInputs() {
  const inp = document.getElementById('inpSerpListKeywords');
  if (inp) {
    inp.value = '';
    clearFieldError(inp);
  }
  updateSerpListCounter();
}

function updateSerpListProviderHint() {
  const el = document.getElementById('serpListProviderHint');
  if (!el) return;
  const sp = state.providers?.serper;
  const dfs = state.providers?.dataForSeo;
  const rem = sp?.totalRemainingCredits != null ? fmtNum(sp.totalRemainingCredits) : null;
  if (sp?.configured && dfs?.configured) {
    el.innerHTML = `Sẵn sàng: <b style="color:var(--ok-text)">Serper.dev${rem ? ` (${rem} lượt)` : ''}</b> → Dự phòng: <b style="color:var(--pt-flt-text)">DataForSEO</b> <button type="button" class="mini-icon-btn" style="margin-left:6px;" onclick="openSerperManagerModal()">🗂 Quản lý API</button>`;
  } else if (sp?.configured) {
    el.innerHTML = `Sẵn sàng: <b style="color:var(--ok-text)">Serper.dev${rem ? ` (${rem} lượt)` : ''}</b> <span style="opacity:0.8">(Chưa gắn backup DataForSEO)</span> <button type="button" class="mini-icon-btn" style="margin-left:6px;" onclick="openSerperManagerModal()">🗂 Quản lý API</button>`;
  } else if (dfs?.configured) {
    el.innerHTML = `Đang chạy qua Backup: <b style="color:var(--pt-flt-text)">DataForSEO</b> <button type="button" class="mini-icon-btn" style="margin-left:6px;" onclick="openSerperManagerModal()">➕ Thêm API Serper</button>`;
  } else {
    el.innerHTML = `<span style="color:var(--warn-text);cursor:pointer" onclick="openSerperManagerModal()">⚠️ Chưa có API Serper.dev / DataForSEO — Bấm để thêm Key</span>`;
  }
}

function parseUniqueOrderedKeywords(raw) {
  const rawList = parseInputKeywordList(raw);
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const clean = item.toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function onSerpListTextareaKey(event) {
  if (event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    const btn = document.getElementById('btnRunSerpList');
    if (btn && !btn.disabled) submitSerpListLookup();
  }
}

function handleSerpListFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const extracted = [];
    for (const line of lines) {
      const firstCol = line.split(/[,;\t]/)[0]?.replace(/^["']|["']$/g, '').trim();
      if (!firstCol) continue;
      if (/^(keyword|từ khóa|tu khoa|search term|query)$/i.test(firstCol)) continue;
      extracted.push(firstCol);
    }
    const ta = document.getElementById('inpSerpListKeywords');
    if (ta) {
      ta.value = extracted.join('\n');
      clearFieldError(ta);
    }
    updateSerpListCounter();
    showToast(`Đã nạp ${fmtNum(extracted.length)} từ khóa từ file "${file.name}"!`, 'success');
    event.target.value = '';
  };
  reader.readAsText(file, 'UTF-8');
}

function buildWaitingStubItemsForJob(job) {
  return (job.keywords || []).map((kw, idx) => ({
    keyword: kw,
    noAccentKey: stripAccentsClient(kw),
    listIndex: idx,
    avgMonthlySearches: null,
    competition: 'UNSPECIFIED',
    monthly: [],
    pageType: 'Category',
    intent: 'Commercial',
    clusterName: kw,
    serpData: null,
  }));
}

function applyQueueJobDataToSession(job, options = {}) {
  if (!job) return;
  const { isInitialSelect = false } = options;
  const itemsToShow =
    Array.isArray(job.normalizedKeywords) && job.normalizedKeywords.length > 0
      ? job.normalizedKeywords
      : buildWaitingStubItemsForJob(job);

  if (state.serpQueue.viewingJobId !== job.id) return;

  // Always keep serp_list background session snapshot fresh even when user is browsing another tab
  const prevSnap = state.featureSessions.serp_list || createEmptyFeatureSession('serp_list');
  state.featureSessions.serp_list = {
    ...prevSnap,
    activeHistoryEntry: job.historyEntry || null,
    deviceBreakdown: null,
    keywords: itemsToShow,
    ...(isInitialSelect
      ? {
          selectedKeywords: [],
          lastSearchedSeeds: [],
          trendFocusKeyword: '',
          viewMode: 'flat',
          sortBy: 'listOrder',
          sortDir: 'asc',
          currentPage: 1,
          rankTierFilter: '',
          quickSearch: '',
        }
      : {}),
  };

  // Only update live main table DOM when the user is currently inside the Check Rank workspace
  if (state.workspaceMode === 'serp_list') {
    if (isInitialSelect) {
      resetViewModeToFlat();
      state.selectedSet.clear();
      state.lastSearchedSeeds = new Set();
      state.trendFocusKeyword = '';
      state.rankTierFilter = '';
      state.sortBy = 'listOrder';
      state.sortDir = 'asc';
      clearFilterInputsSilently();
      const tqs = document.getElementById('inpTableQuickSearch');
      if (tqs) tqs.value = '';
      syncTableQuickSearchUi();
    }
    state.activeHistoryEntry = job.historyEntry || null;
    state.deviceBreakdown = null;
    state.keywords = itemsToShow;
    saveCurrentFeatureSession();
    updateKpis();
    renderAnalysisContextBar();
    applyFilters(Boolean(isInitialSelect));
  }
}

function syncSerpQueueUi() {
  const jobs = state.serpQueue?.jobs || [];
  const runningJob = jobs.find((j) => j.status === 'running') || null;
  const queuedJobs = jobs.filter((j) => j.status === 'queued');
  const finishedJobs = jobs.filter(
    (j) => j.status === 'completed' || j.status === 'cancelled' || j.status === 'error'
  );
  const hasActive = Boolean(runningJob || queuedJobs.length > 0);

  // 1. Dynamic Primary Button & Caption (NEVER disabled while scanning so user can enqueue anytime!)
  const btn = document.getElementById('btnRunSerpList');
  const caption = document.getElementById('lblSerpListKeywordsCaption');
  if (btn) {
    btn.disabled = false;
    btn.classList.toggle('is-enqueue-mode', hasActive);
    if (hasActive) {
      btn.innerHTML = `${ICON_BTN_PLUS_SVG}<span>Thêm Nhóm vào Hàng đợi${queuedJobs.length > 0 ? ` (${queuedJobs.length} chờ)` : ''}</span>`;
      btn.title = 'Dán danh sách nhóm từ khóa mới và bấm (hoặc Ctrl + Enter) để xếp hàng quét nối tiếp tự động';
    } else {
      btn.textContent = '🚀 Bắt đầu Check Rank';
      btn.title = 'Bắt đầu kiểm tra thứ hạng Top 100 Google VN';
    }
  }
  if (caption) {
    caption.innerHTML = hasActive
      ? 'Đang quét ngầm — Bạn có thể dán tiếp <b>Nhóm từ khóa mới</b> vào đây (<b>Ctrl + Enter</b> thêm vào Hàng đợi)'
      : 'Dán danh sách từ khóa (mỗi dòng 1 từ hoặc phẩy • <b>Ctrl + Enter</b> chạy ngay)';
  }

  // 2. Inline Progress Bar on Check Rank Form
  const progWrap = document.getElementById('serpListProgressWrap');
  const progText = document.getElementById('serpListProgressText');
  const progFill = document.getElementById('serpListProgressFill');
  if (progWrap && progText && progFill) {
    if (runningJob) {
      const tot = Math.max(1, runningJob.keywords.length);
      const pct = Math.min(100, Math.max(3, Math.round((runningJob.doneCount / tot) * 100)));
      const waitNote = queuedJobs.length > 0 ? ` • Chờ: ${queuedJobs.length} nhóm` : '';
      progWrap.style.display = 'flex';
      progFill.style.width = `${pct}%`;
      progText.textContent = `${runningJob.label}: ${fmtNum(runningJob.doneCount)}/${fmtNum(tot)} từ (${pct}%)${waitNote}`;
    } else if (queuedJobs.length > 0) {
      progWrap.style.display = 'flex';
      progFill.style.width = '4%';
      progText.textContent = `Chuẩn bị chạy ${queuedJobs[0].label} (${queuedJobs.length} nhóm chờ)...`;
    } else {
      progWrap.style.display = 'none';
    }
  }

  // 3. Left Sidebar Live Badge (visible even when user is working in GSC, GA4, Quick Search or Projects!)
  const navBadge = document.getElementById('navBadgeSerpQueue');
  if (navBadge) {
    if (runningJob) {
      const tot = Math.max(1, runningJob.keywords.length);
      const pct = Math.round((runningJob.doneCount / tot) * 100);
      navBadge.style.display = 'inline-flex';
      navBadge.textContent = queuedJobs.length > 0 ? `${pct}% +${queuedJobs.length}` : `${pct}%`;
      navBadge.title = `Đang chạy ngầm ${runningJob.label}: ${fmtNum(runningJob.doneCount)}/${fmtNum(tot)} từ${queuedJobs.length > 0 ? ` (còn ${queuedJobs.length} nhóm chờ)` : ''}`;
    } else if (queuedJobs.length > 0) {
      navBadge.style.display = 'inline-flex';
      navBadge.textContent = `Chờ ${queuedJobs.length}`;
    } else {
      navBadge.style.display = 'none';
    }
  }

  // 4. Non-blocking Table Top Streaming Bar (ONLY when viewing the currently running job in serp_list)
  const tableWrap = document.getElementById('tableWrapSection');
  if (tableWrap) {
    const isViewingRunning =
      state.workspaceMode === 'serp_list' &&
      Boolean(runningJob && state.serpQueue.viewingJobId === runningJob.id);
    tableWrap.classList.toggle('is-streaming', isViewingRunning);
  }

  // 5. Interactive Multi-Group Queue Strip (#serpQueueBar)
  const qBar = document.getElementById('serpQueueBar');
  if (!qBar) return;
  if (jobs.length === 0) {
    qBar.style.display = 'none';
    qBar.innerHTML = '';
    return;
  }

  const summaryParts = [];
  if (runningJob) summaryParts.push('1 đang quét');
  if (queuedJobs.length > 0) summaryParts.push(`${queuedJobs.length} chờ tới lượt`);
  if (finishedJobs.length > 0) summaryParts.push(`${finishedJobs.length} đã xong`);

  const chipsHtml = jobs
    .map((j) => {
      const tot = Math.max(1, j.keywords.length);
      const pct = j.status === 'completed' ? 100 : Math.min(100, Math.round((j.doneCount / tot) * 100));
      const isViewing = state.workspaceMode === 'serp_list' && state.serpQueue.viewingJobId === j.id;
      const stateCls =
        j.status === 'running'
          ? 'is-running'
          : j.status === 'queued'
            ? 'is-queued'
            : j.status === 'completed'
              ? 'is-completed'
              : 'is-stopped';

      let leadIconHtml = '🕒';
      let statusTxt = `${fmtNum(j.keywords.length)} từ • Đang chờ`;
      if (j.status === 'running') {
        leadIconHtml = '<span class="serp-q-spinner" aria-hidden="true"></span>';
        statusTxt = j.cancelRequested
          ? `Đang dừng tại ${fmtNum(j.doneCount)}/${fmtNum(tot)}...`
          : `Đang quét ${fmtNum(j.doneCount)}/${fmtNum(tot)} từ (${pct}%)`;
      } else if (j.status === 'completed') {
        leadIconHtml = '✅';
        statusTxt = `${fmtNum(j.keywords.length)} từ • Hoàn tất`;
      } else if (j.status === 'cancelled') {
        leadIconHtml = '⏹';
        statusTxt = `Đã dừng (${fmtNum(j.doneCount)}/${fmtNum(tot)} từ)`;
      } else if (j.status === 'error') {
        leadIconHtml = '⚠️';
        statusTxt = `Lỗi tại ${fmtNum(j.doneCount)}/${fmtNum(tot)} từ`;
      }

      const subtitle = j.targetDomain || j.keywords[0] || '';
      const qIdx = queuedJobs.findIndex((qj) => qj.id === j.id);
      const canMoveUp = j.status === 'queued' && qIdx > 0;

      const moveUpBtnHtml = canMoveUp
        ? `<button type="button" class="serp-q-act-btn" onclick="moveSerpQueueJobUp(event, '${esc(j.id)}')" title="Ưu tiên chạy nhóm này sớm hơn">↑</button>`
        : '';
      const actBtnTitle =
        j.status === 'running'
          ? 'Dừng quét nhóm này (giữ lại các từ đã quét xong)'
          : j.status === 'queued'
            ? 'Hủy nhóm này khỏi hàng đợi chờ'
            : 'Ẩn thẻ nhóm này khỏi thanh hàng đợi (dữ liệu trong Lịch sử vẫn giữ nguyên)';
      const actBtnIcon = j.status === 'running' ? '⏹' : '✕';

      const progBarHtml =
        j.status === 'running'
          ? `<div class="serp-q-prog-track"><div class="serp-q-prog-fill" style="width:${Math.max(4, pct)}%"></div></div>`
          : '';

      return `
        <div
          class="serp-q-item ${stateCls} ${isViewing ? 'is-viewing' : ''}"
          onclick="selectSerpQueueJob('${esc(j.id)}')"
          title="Bấm để xem bảng kết quả của ${esc(j.label)}${subtitle ? ' (' + esc(subtitle) + ')' : ''}"
        >
          <div class="serp-q-top">
            <div class="serp-q-title-wrap">
              ${leadIconHtml}
              <span class="serp-q-seq">${esc(j.label)}</span>
              ${subtitle ? `<span class="serp-q-dom">• ${esc(subtitle)}</span>` : ''}
            </div>
            <div class="serp-q-actions">
              ${isViewing ? '<span class="serp-q-view-tag">Đang xem</span>' : ''}
              ${moveUpBtnHtml}
              <button type="button" class="serp-q-act-btn ${j.status === 'running' || j.status === 'queued' ? 'is-stop' : ''}" onclick="stopOrRemoveSerpQueueJob(event, '${esc(j.id)}')" title="${actBtnTitle}">${actBtnIcon}</button>
            </div>
          </div>
          <div class="serp-q-meta">
            <span class="serp-q-status-txt">${esc(statusTxt)}</span>
            <span title="Độ sâu quét thứ hạng Google VN (tự dừng sớm khi thấy domain)">Top ${Number(j.depth || 50)}</span>
            ${j.includeAdsMetrics ? '<span title="Đo kèm Volume Google Ads">+Ads</span>' : ''}
          </div>
          ${progBarHtml}
        </div>
      `;
    })
    .join('');

  qBar.style.display = 'flex';
  qBar.innerHTML = `
    <div class="serp-queue-head">
      <div class="serp-queue-title">
        <span>📋 Hàng đợi Nhóm Check Rank</span>
        <span class="serp-queue-summary-pill">${esc(summaryParts.join(' • '))}</span>
        <span style="font-size:11px;font-weight:400;color:var(--text-muted);">Bấm vào từng nhóm để chuyển xem kết quả ngay khi máy đang quét</span>
      </div>
      <div style="display:inline-flex;align-items:center;gap:6px;">
        ${
          finishedJobs.length > 0
            ? `<button type="button" class="mini-icon-btn" style="height:23px;font-size:11px;" onclick="clearFinishedSerpQueueJobs()" title="Ẩn các thẻ nhóm đã hoàn tất khỏi thanh này (kết quả vẫn nằm trong Lịch sử Check Rank)">🧹 Ẩn nhóm đã xong (${finishedJobs.length})</button>`
            : ''
        }
      </div>
    </div>
    <div class="serp-queue-list">${chipsHtml}</div>
  `;
}

function selectSerpQueueJob(jobId) {
  const job = (state.serpQueue?.jobs || []).find((j) => j.id === jobId);
  if (!job) return;
  state.workspaceMode = 'serp_list';
  state.activeProject = null;
  state.serpQueue.viewingJobId = job.id;
  // If user selects a completed/waiting job while another job is running, pin their view so background progress doesn't yank them away
  state.serpQueue.userPinnedJob = job.status !== 'running';

  if (job.targetDomain) {
    const domInp = document.getElementById('inpSerpListDomain');
    if (domInp && !document.getElementById('inpSerpListKeywords')?.value?.trim()) {
      domInp.value = job.targetDomain;
    }
  }

  applyQueueJobDataToSession(job, { isInitialSelect: true });
  syncWorkspaceCardsUi();
  updateProjectHeader();
  renderProjectSidebar();
  syncSerpQueueUi();
}

function moveSerpQueueJobUp(event, jobId) {
  event?.stopPropagation();
  const jobs = state.serpQueue?.jobs || [];
  const idx = jobs.findIndex((j) => j.id === jobId);
  if (idx <= 0 || jobs[idx].status !== 'queued') return;
  for (let prev = idx - 1; prev >= 0; prev--) {
    if (jobs[prev].status === 'queued') {
      const tmp = jobs[prev];
      jobs[prev] = jobs[idx];
      jobs[idx] = tmp;
      syncSerpQueueUi();
      showToast(`Đã đẩy ${jobs[prev].label} lên chạy trước!`, 'info');
      return;
    }
  }
}

function stopOrRemoveSerpQueueJob(event, jobId) {
  event?.stopPropagation();
  const jobs = state.serpQueue?.jobs || [];
  const idx = jobs.findIndex((j) => j.id === jobId);
  if (idx === -1) return;
  const job = jobs[idx];

  if (job.status === 'running') {
    job.cancelRequested = true;
    syncSerpQueueUi();
    showToast(`Đang dừng ${job.label} sau lô hiện tại (dữ liệu đã quét vẫn được giữ lại)...`, 'info');
    return;
  }

  const wasQueued = job.status === 'queued';
  jobs.splice(idx, 1);

  if (state.serpQueue.viewingJobId === jobId) {
    const nextFallback =
      jobs.find((j) => j.status === 'running') ||
      jobs[jobs.length - 1] ||
      null;
    state.serpQueue.viewingJobId = nextFallback ? nextFallback.id : null;
    state.serpQueue.userPinnedJob = false;
    if (nextFallback) {
      applyQueueJobDataToSession(nextFallback, { isInitialSelect: true });
    } else if (wasQueued && state.workspaceMode === 'serp_list') {
      state.featureSessions.serp_list = createEmptyFeatureSession('serp_list');
      restoreFeatureSession('serp_list');
    }
  }

  syncSerpQueueUi();
  if (wasQueued) {
    showToast(`Đã xóa ${job.label} (${fmtNum(job.keywords.length)} từ) khỏi hàng đợi chờ.`, 'info');
  }
}

function clearFinishedSerpQueueJobs() {
  state.serpQueue.jobs = (state.serpQueue.jobs || []).filter(
    (j) => j.status === 'running' || j.status === 'queued'
  );
  syncSerpQueueUi();
}

async function finalizePartialSerpJobHistory(job) {
  if (!job || job.accumulated.length === 0 || job.historyEntry) return;
  try {
    const res = await apiFetch('/api/quick/serp-list', {
      method: 'POST',
      body: {
        keywords: [],
        targetDomain: job.targetDomain,
        depth: job.depth,
        preferredProvider: job.preferredProvider,
        includeAdsMetrics: job.includeAdsMetrics,
        historyMonths: job.historyMonths,
        finalizeHistory: true,
        allAccumulatedItems: job.accumulated,
      },
    });
    if (res.historyEntry) job.historyEntry = res.historyEntry;
    if (res.history) state.searchHistory = res.history;
  } catch {
    // ignore partial history finalize error
  }
}

async function submitSerpListLookup(opts = {}) {
  const ta = document.getElementById('inpSerpListKeywords');
  const keywords = parseUniqueOrderedKeywords(ta?.value || '');
  if (keywords.length === 0) {
    flagEmptyInput('inpSerpListKeywords', 'Vui lòng dán ít nhất 1 từ khóa vào ô danh sách để tra cứu.');
    return;
  }

  if (!isSerpAnyConfigured()) {
    showToast('Vui lòng thêm tài khoản Serper.dev hoặc DataForSEO trong Cài đặt API trước khi quét.', 'error');
    openSettingsModal('serp');
    return;
  }

  const rawDom = document.getElementById('inpSerpListDomain')?.value || '';
  const targetDomain = rawDom
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
  if (targetDomain) {
    state.rankTargetDomain = targetDomain;
    try {
      window.localStorage?.setItem('kp_rank_domain', targetDomain);
    } catch {
      // ignore
    }
  }

  const rawDepth = Number(document.getElementById('selSerpListDepth')?.value || state.rankCheckDepth || 50);
  const depth = [30, 50, 100].includes(rawDepth) ? rawDepth : 50;
  const preferredProvider = document.getElementById('selSerpListProvider')?.value || 'auto';
  const includeAdsMetrics = Boolean(document.getElementById('chkSerpListWithAds')?.checked);
  const bypassCache = Boolean(opts?.forceBypassCache || document.getElementById('chkSerpListBypassCache')?.checked);

  const hadActiveWork = hasActiveSerpQueueWork();
  const seq = state.serpQueue.nextSeq++;
  const job = {
    id: `sq_${Date.now()}_${seq}`,
    seq,
    label: `Nhóm #${seq}`,
    keywords,
    targetDomain,
    depth,
    preferredProvider,
    includeAdsMetrics,
    bypassCache,
    historyMonths: state.historyMonths,
    status: 'queued',
    doneCount: 0,
    accumulated: [],
    normalizedKeywords: [],
    totalSerper: 0,
    totalDfs: 0,
    totalArchivedVol: 0,
    historyEntry: null,
    cancelRequested: false,
    errorMessage: '',
    createdAt: Date.now(),
    finishedAt: null,
  };

  state.serpQueue.jobs.push(job);

  // Immediately clear keyword textarea so user can paste the next group anytime without waiting
  if (ta) {
    ta.value = '';
    clearFieldError(ta);
  }
  updateSerpListCounter();

  state.workspaceMode = 'serp_list';
  state.activeProject = null;

  if (!hadActiveWork || state.keywords.length === 0) {
    state.serpQueue.viewingJobId = job.id;
    state.serpQueue.userPinnedJob = false;
    applyQueueJobDataToSession(job, { isInitialSelect: true });
  } else {
    const waitingAhead = state.serpQueue.jobs.filter(
      (j) => j.id !== job.id && (j.status === 'running' || j.status === 'queued')
    ).length;
    showToast(
      `📥 Đã thêm ${job.label} (${fmtNum(keywords.length)} từ${targetDomain ? ' • ' + targetDomain : ''}) vào Hàng đợi — Sẽ tự động chạy nối tiếp sau ${waitingAhead} nhóm phía trước!`,
      'info'
    );
  }

  syncWorkspaceCardsUi();
  updateProjectHeader();
  renderProjectSidebar();
  syncSerpQueueUi();

  // Kick off background sequential runner (no-op if already running)
  processSerpQueueLoop();
}

async function processSerpQueueLoop() {
  if (state.serpQueue.isWorkerRunning) return;
  state.serpQueue.isWorkerRunning = true;
  const CHUNK_SIZE = 10;

  try {
    while (true) {
      const job = state.serpQueue.jobs.find((j) => j.status === 'queued');
      if (!job) break;

      job.status = 'running';

      // Auto-switch viewing table to newly starting job ONLY if user hasn't pinned/filtered/selected another result
      const hasActiveInspection =
        state.serpQueue.userPinnedJob ||
        (state.workspaceMode === 'serp_list' &&
          state.serpQueue.viewingJobId &&
          state.serpQueue.viewingJobId !== job.id &&
          (state.selectedSet.size > 0 ||
            Boolean(state.rankTierFilter) ||
            Boolean(document.getElementById('inpTableQuickSearch')?.value?.trim()) ||
            Boolean(document.getElementById('detailModal')?.classList.contains('open'))));

      if (!hasActiveInspection) {
        state.serpQueue.viewingJobId = job.id;
        applyQueueJobDataToSession(job, { isInitialSelect: true });
      }
      syncSerpQueueUi();

      try {
        // Adaptive chunk size keeps live streaming responsive & safely below Cloudflare Tunnel's 100s HTTP timeout
        const jobChunkSize = job.depth >= 100 ? 4 : job.depth >= 50 ? 6 : 8;
        for (let offset = 0; offset < job.keywords.length; offset += jobChunkSize) {
          if (job.cancelRequested) break;

          const chunk = job.keywords.slice(offset, offset + jobChunkSize);
          const isLast = offset + jobChunkSize >= job.keywords.length && !job.cancelRequested;

          let res;
          try {
            res = await apiFetch('/api/quick/serp-list', {
              method: 'POST',
              body: {
                keywords: chunk,
                startIndex: offset,
                targetDomain: job.targetDomain,
                depth: job.depth,
                preferredProvider: job.preferredProvider,
                bypassCache: job.bypassCache,
                includeAdsMetrics: job.includeAdsMetrics,
                historyMonths: job.historyMonths,
                finalizeHistory: isLast,
                allAccumulatedItems: isLast ? job.accumulated : undefined,
              },
            });
          } catch (err) {
            if (String(err.message).includes('Endpoint không tồn tại')) {
              const stubItems = chunk.map((kw, idx) => ({
                keyword: kw,
                noAccentKey: stripAccentsClient(kw),
                listIndex: offset + idx,
                avgMonthlySearches: null,
                competition: 'UNSPECIFIED',
                monthly: [],
                pageType: 'Category',
                intent: 'Commercial',
                clusterName: kw,
              }));
              res = await apiFetch('/api/quick/serp', {
                method: 'POST',
                body: {
                  keywords: chunk,
                  targetDomain: job.targetDomain,
                  depth: job.depth,
                  preferredProvider: job.preferredProvider,
                  bypassCache: job.bypassCache,
                  currentItems: stubItems,
                },
              });
            } else {
              throw err;
            }
          }

          if (res.providers) updateProviderBadges(res.providers);
          if (res.serperPool) state.serperPool = res.serperPool;

          const chunkKws = (res.keywords || []).map((it, idx) => ({
            ...it,
            listIndex: it.listIndex != null ? it.listIndex : offset + idx,
          }));
          for (const ck of chunkKws) {
            if (ck.serpData?.provider === 'dataforseo') job.totalDfs++;
            else if (ck.serpData) job.totalSerper++;
            if (ck.metricsFromArchive && ck.avgMonthlySearches != null) job.totalArchivedVol++;
          }
          job.accumulated.push(...chunkKws);
          job.doneCount = Math.min(job.keywords.length, offset + chunk.length);
          job.normalizedKeywords = normalizeProjectClustersClient(job.accumulated);

          if (res.historyEntry) job.historyEntry = res.historyEntry;
          if (res.history) {
            state.searchHistory = res.history;
            renderRecentHistoryBar();
          }

          applyQueueJobDataToSession(job, { isInitialSelect: false });
          updateSerpListProviderHint();
          syncSerpQueueUi();

          if (job.cancelRequested && !isLast) break;
        }

        if (job.cancelRequested && job.doneCount < job.keywords.length) {
          job.status = 'cancelled';
          job.finishedAt = Date.now();
          await finalizePartialSerpJobHistory(job);
          applyQueueJobDataToSession(job, { isInitialSelect: false });
          renderRecentHistoryBar();
          showToast(
            `⏹ Đã dừng ${job.label} tại ${fmtNum(job.doneCount)}/${fmtNum(job.keywords.length)} từ${job.doneCount > 0 ? ' (đã lưu các từ quét xong vào Lịch sử)' : ''}.`,
            'info'
          );
        } else {
          job.status = 'completed';
          job.finishedAt = Date.now();
          renderRecentHistoryBar();
          const srcMsg =
            job.totalDfs > 0 && job.totalSerper > 0
              ? `Serper.dev: ${fmtNum(job.totalSerper)} • DataForSEO: ${fmtNum(job.totalDfs)}`
              : job.totalDfs > 0
                ? `DataForSEO: ${fmtNum(job.totalDfs)} từ`
                : `Serper.dev: ${fmtNum(job.totalSerper)} từ`;
          const archNote =
            job.totalArchivedVol > 0 ? ` • Ghép ${fmtNum(job.totalArchivedVol)} Volume cũ` : '';
          const remQueued = state.serpQueue.jobs.filter((j) => j.status === 'queued').length;
          const nextNote =
            remQueued > 0 ? ` • Đang tự chuyển sang nhóm tiếp theo (còn ${remQueued} nhóm chờ)!` : '!';
          showToast(
            `✅ Hoàn tất ${job.label}${job.targetDomain ? ' [' + job.targetDomain + ']' : ''}: ${fmtNum(job.keywords.length)} từ (${srcMsg}${archNote})${nextNote}`,
            'success'
          );
        }
      } catch (err) {
        job.status = 'error';
        job.errorMessage = err.message || 'Lỗi kết nối SERP';
        job.finishedAt = Date.now();
        await finalizePartialSerpJobHistory(job);
        applyQueueJobDataToSession(job, { isInitialSelect: false });
        renderRecentHistoryBar();
        showToast(
          `⚠️ ${job.label} gặp lỗi tại ${fmtNum(job.doneCount)}/${fmtNum(job.keywords.length)} từ: ${job.errorMessage}`,
          'error'
        );
      }

      syncSerpQueueUi();
    }
  } finally {
    state.serpQueue.isWorkerRunning = false;
    syncSerpQueueUi();
  }
}

async function loadRecentHistory(historyId) {
  try {
    saveCurrentFeatureSession();
    setResultsLoading(true, 'Đang khôi phục phiên phân tích từ lịch sử máy...');
    const res = await apiFetch(`/api/history/${historyId}`);
    const entry = res.historyEntry;
    const isSerpList = entry?.mode === 'serp_list';
    const targetQuickTab =
      entry?.mode === 'suggest_combo'
        ? 'suggest_combo'
        : entry?.mode === 'bulk_metrics'
          ? 'bulk_metrics'
          : 'ads_ideas';

    resetViewModeToFlat();
    state.workspaceMode = isSerpList ? 'serp_list' : 'quick';
    state.activeProject = null;
    state.activeHistoryEntry = entry;
    state.keywords = normalizeProjectClustersClient(res.keywords || []);
    state.deviceBreakdown =
      entry?.meta?.deviceBreakdown ||
      state.keywords.find((k) => k.groupDeviceBreakdown)?.groupDeviceBreakdown ||
      null;
    state.selectedSet.clear();
    clearFilterInputsSilently();

    const p = entry?.params || {};
    const seeds = Array.isArray(p.keywords) ? p.keywords : [];

    if (isSerpList) {
      // Pin history view so any running background queue job does not overwrite this opened history entry
      state.serpQueue.viewingJobId = null;
      state.serpQueue.userPinnedJob = true;
      state.sortBy = 'listOrder';
      state.sortDir = 'asc';
      state.lastSearchedSeeds = new Set();
      const ta = document.getElementById('inpSerpListKeywords');
      if (ta && (!hasActiveSerpQueueWork() || !ta.value.trim())) {
        ta.value = hasActiveSerpQueueWork() ? '' : seeds.join('\n');
      }
      const domInp = document.getElementById('inpSerpListDomain');
      if (domInp && (!hasActiveSerpQueueWork() || !domInp.value.trim())) {
        domInp.value = p.targetDomain || '';
      }
      if (!hasActiveSerpQueueWork()) {
        if (p.preferredProvider && document.getElementById('selSerpListProvider')) {
          document.getElementById('selSerpListProvider').value = p.preferredProvider;
        }
        if (document.getElementById('chkSerpListWithAds')) {
          document.getElementById('chkSerpListWithAds').checked = Boolean(p.includeAdsMetrics);
        }
      }
      updateSerpListCounter();
    } else {
      state.sortBy = 'avgMonthlySearches';
      state.sortDir = 'desc';
      switchLookupTab(targetQuickTab, { skipSaveCurrent: true, skipRestoreTarget: true });
      if ([12, 24, 36, 48].includes(Number(p.historyMonths))) {
        state.historyMonths = Number(p.historyMonths);
        const histSel = document.getElementById('selHistoryMonths');
        if (histSel) histSel.value = String(state.historyMonths);
      }
      state.lastSearchedSeeds = new Set(seeds.map((s) => String(s).toLowerCase()));
      state.trendFocusKeyword = seeds[0] || '';

      if (targetQuickTab === 'ads_ideas') {
        document.getElementById('ideasKeywords').value = seeds.join(', ');
        document.getElementById('ideasUrl').value = p.pageUrl || '';
        if (p.pageSize) document.getElementById('ideasLimit').value = String(p.pageSize);
      } else if (targetQuickTab === 'suggest_combo') {
        document.getElementById('suggestSeeds').value = seeds.join(', ');
        if (p.depth) document.getElementById('suggestDepth').value = p.depth;
      } else if (targetQuickTab === 'bulk_metrics') {
        const fullKws = state.keywords.length > 0 ? state.keywords.map((k) => k.keyword) : seeds;
        document.getElementById('bulkTextarea').value = fullKws.join('\n');
        state.uploadedCsvFileName = p.fileName || '';
        const csvInfo = document.getElementById('csvPreviewInfo');
        if (csvInfo) {
          csvInfo.textContent = p.fileName ? `📂 Nguồn file: ${p.fileName}` : '';
        }
        updateBulkInputCounter();
      }
    }

    saveCurrentFeatureSession();
    syncWorkspaceCardsUi();
    updateProjectHeader();
    renderProjectSidebar();
    renderRecentHistoryBar();
    renderAnalysisContextBar();
    updateKpis();
    applyFilters(true);

    if (entry) {
      const unitTxt = isSerpList ? 'từ Check Rank' : 'từ khóa';
      const timeTxt = entry.createdAt ? ` • đã lưu lúc ${fmtTimeShortVi(entry.createdAt)}` : '';
      showToast(
        `🕒 Đã mở lại từ Lịch sử máy: “${entry.queryLabel}” (${fmtNum(state.keywords.length)} ${unitTxt}${timeTxt} • 0 tốn API)`,
        'info'
      );
    }
  } catch (err) {
    showToast('Không thể mở lại lịch sử: ' + err.message, 'error');
  } finally {
    setResultsLoading(false);
  }
}

async function removeRecentHistoryItem(event, historyId) {
  if (event) event.stopPropagation();
  try {
    const res = await apiFetch(`/api/history/${historyId}`, { method: 'DELETE' });
    state.searchHistory = res.history || [];
    if (state.activeHistoryEntry?.id === historyId) {
      state.activeHistoryEntry = null;
    }
    for (const k of Object.keys(state.featureSessions)) {
      if (state.featureSessions[k]?.activeHistoryEntry?.id === historyId) {
        state.featureSessions[k].activeHistoryEntry = null;
      }
    }
    renderRecentHistoryBar();
    renderAnalysisContextBar();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function clearRecentSearchHistory() {
  const tab = state.historyModalTab;
  const scope =
    tab === 'keywords' || tab === 'suggest_combo' || tab === 'bulk_metrics' || tab === 'serp_list'
      ? tab
      : 'all';
  const scopeName =
    scope === 'keywords'
      ? 'kho Lịch sử Phân tích Từ khóa (giữ nguyên Lịch sử Mở rộng, Danh sách & Check Rank)'
      : scope === 'suggest_combo'
        ? 'kho Lịch sử Mở rộng Từ khóa Ngách (giữ nguyên Lịch sử Phân tích, Danh sách & Check Rank)'
        : scope === 'bulk_metrics'
          ? 'kho Lịch sử Tra cứu Danh sách (giữ nguyên Lịch sử Phân tích, Mở rộng & Check Rank)'
          : scope === 'serp_list'
            ? 'kho Lịch sử Check Rank (giữ nguyên các kho Lịch sử Từ khóa & Danh sách)'
            : 'toàn bộ tất cả các kho Lịch sử';

  if (!confirm(`Xóa ${scopeName}? (Các Dự án đã lưu ở cột trái vẫn giữ nguyên)`)) return;
  try {
    const res = await apiFetch(`/api/history?scope=${encodeURIComponent(scope)}`, { method: 'DELETE' });
    state.searchHistory = res.history || [];
    if (
      state.activeHistoryEntry &&
      (scope === 'all' ||
        (scope === 'suggest_combo' && state.activeHistoryEntry.mode === 'suggest_combo') ||
        (scope === 'bulk_metrics' && state.activeHistoryEntry.mode === 'bulk_metrics') ||
        (scope === 'serp_list' && state.activeHistoryEntry.mode === 'serp_list') ||
        (scope === 'keywords' && getClientHistoryBucket(state.activeHistoryEntry.mode) === 'keywords'))
    ) {
      state.activeHistoryEntry = null;
    }
    for (const slotKey of Object.keys(state.featureSessions)) {
      const matchesScope =
        scope === 'all' ||
        (scope === 'keywords' && slotKey === 'ads_ideas') ||
        scope === slotKey;
      if (matchesScope && state.featureSessions[slotKey]) {
        state.featureSessions[slotKey].activeHistoryEntry = null;
      }
    }
    renderRecentHistoryBar();
    renderAnalysisContextBar();
    if (state.searchHistory.length === 0) {
      closeModal('historyModal');
    }
    showToast(`Đã dọn sạch ${scopeName}.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

const CLIENT_PROTECTED_WORDS = new Set([
  'asus', 'acer', 'dell', 'hp', 'lenovo', 'msi', 'apple', 'macbook', 'iphone', 'ipad',
  'samsung', 'lg', 'sony', 'xiaomi', 'redmi', 'oppo', 'vivo', 'realme', 'gigabyte', 'aorus',
  'asrock', 'intel', 'amd', 'nvidia', 'kingston', 'corsair', 'logitech', 'razer', 'steelseries',
  'hyperx', 'akko', 'keychron', 'dareu', 'edra', 'viewsonic', 'benq', 'aoc', 'philips',
  'legion', 'ideapad', 'thinkpad', 'thinkbook', 'yoga', 'loq', 'rog', 'strix', 'zephyrus',
  'tuf', 'vivobook', 'zenbook', 'proart', 'inspiron', 'latitude', 'xps', 'alienware', 'vostro',
  'pavilion', 'envy', 'omen', 'victus', 'elitebook', 'probook', 'nitro', 'predator', 'aspire',
  'swift', 'katana', 'cyborg', 'stealth', 'raider', 'modern', 'prestige', 'ultrasharp',
  'odyssey', 'ultragear', 'max', 'ultra', 'air', 'pro', 'gaming', 'wireless', 'bluetooth',
  'custom', 'switch', 'keycap', 'keycaps', 'layout', 'fullsize', 'mini', 'led', 'rgb', 'oled',
  'ips', 'hz', 'inch', 'gb', 'tb', 'ssd', 'hdd', 'ram', 'cpu', 'gpu', 'vga', 'rtx', 'gtx',
  'core', 'ryzen', 'windows', 'macos', 'office', 'laptop', 'pc', 'mouse', 'gear', 'plus',
  'lite', 'fold', 'flip', 'book', 'pad', 'pod', 'pods', 'watch', 'smart', 'wifi', 'router',
  'camera', 'new', 'like', 'review', 'top', 'best', 'vs', 'full', 'size', 'low', 'profile',
  'silent', 'red', 'blue', 'brown', 'black', 'white', 'pink', 'silver', 'gold', 'flow', 'flex',
  'slim', 'thin', 'power', 'super', 'hyper', 'laser', 'pixel',
]);

function stripAccentsClient(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeTelexTokenClient(rawTok) {
  const tok = stripAccentsClient(rawTok);
  if (!tok || tok.length <= 1 || CLIENT_PROTECTED_WORDS.has(tok) || /\d/.test(tok) || !/^[a-z]+$/.test(tok)) {
    return tok;
  }
  let s = tok.replace(/^dd/, 'd').replace(/aa/g, 'a').replace(/ee/g, 'e').replace(/oo/g, 'o');
  const m = s.match(/^([^aeiouy]*[aeiouy])(.*)$/);
  if (!m) return tok;
  const candidate = m[1] + m[2].replace(/[fsrxjw]/g, '');
  return candidate.length >= 2 ? candidate : tok;
}

function hasTelexTypoClient(kw) {
  const tokens = stripAccentsClient(kw).split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (CLIENT_PROTECTED_WORDS.has(tok) || /\d/.test(tok) || !/^[a-z]+$/.test(tok)) continue;
    if (/[fjwz]/.test(tok) || /^dd[aeiouy]/.test(tok)) return true;
    const m = tok.match(/^([^aeiouy]*[aeiouy])(.*)$/);
    if (m && /[srxfjw]/.test(m[2])) return true;
  }
  return false;
}

const MONTH_NAME_MAP = {
  JANUARY: 1, JAN: 1, T1: 1,
  FEBRUARY: 2, FEB: 2, T2: 2,
  MARCH: 3, MAR: 3, T3: 3,
  APRIL: 4, APR: 4, T4: 4,
  MAY: 5, T5: 5,
  JUNE: 6, JUN: 6, T6: 6,
  JULY: 7, JUL: 7, T7: 7,
  AUGUST: 8, AUG: 8, T8: 8,
  SEPTEMBER: 9, SEP: 9, T9: 9,
  OCTOBER: 10, OCT: 10, T10: 10,
  NOVEMBER: 11, NOV: 11, T11: 11,
  DECEMBER: 12, DEC: 12, T12: 12,
};

function computeOrganicImprShareClient(impressions, avgMonthlySearches, periodDays = 28) {
  if (impressions === null || impressions === undefined) return null;
  const imp = Number(impressions);
  if (!Number.isFinite(imp) || imp < 0) return null;
  if (avgMonthlySearches === null || avgMonthlySearches === undefined) return null;
  const vol = Number(avgMonthlySearches);
  if (!Number.isFinite(vol) || vol <= 0) return null;
  if (imp === 0) return 0;
  const days = Math.max(1, Number(periodDays) || 28);
  const estMarketSearches = vol * (days / 30.4375);
  if (estMarketSearches <= 0) return null;
  const rawPct = (imp / estMarketSearches) * 100;
  if (rawPct >= 100) return 100;
  if (rawPct > 0 && rawPct < 0.1) return 0.1;
  return Math.round(rawPct * 10) / 10;
}

function normalizeKeywordTrendMetricsClient(item) {
  if (!item || typeof item !== 'object') return item;
  const monthly = Array.isArray(item.monthly) ? item.monthly : [];
  if (monthly.length === 0) {
    return {
      ...item,
      threeMonthChangePct: item.threeMonthChangePct ?? null,
      threeMonthChangeInf: Boolean(item.threeMonthChangeInf),
      yoyChangePct: item.yoyChangePct ?? null,
      yoyChangeInf: Boolean(item.yoyChangeInf),
    };
  }

  const ordered = monthly
    .map((m, idx) => {
      const p = parseMonthYear(m);
      return {
        raw: m,
        monthNum: p?.monthNum || 0,
        year: p?.year || 0,
        fullLabel: p?.fullLabel || String(m?.label || ''),
        sortKey: p ? p.sortKey : idx,
        searches: Number(m?.searches || 0),
      };
    })
    .sort((a, b) => a.sortKey - b.sortKey);

  const latest = ordered[ordered.length - 1];
  const latestVal = latest.searches;
  const latestMonthLabel = latest.fullLabel;
  const latestAbs = latest.year > 0 && latest.monthNum > 0 ? latest.year * 12 + (latest.monthNum - 1) : null;

  // Official Google Keyword Planner "Three month change":
  // Compares latest finalized month directly against the exact calendar month 2 months prior (e.g. T11/2026 vs T9/2026)
  let threeMonthChangePct = null;
  let threeMonthChangeInf = false;
  let threeMonthBaseLabel = '';
  let threeMonthBaseSearches = null;
  const base3 =
    latestAbs !== null
      ? ordered.find(
          (x) => x.year > 0 && x.monthNum > 0 && x.year * 12 + (x.monthNum - 1) === latestAbs - 2
        ) || null
      : ordered.length >= 3
        ? ordered[ordered.length - 3]
        : null;
  if (base3) {
    threeMonthBaseSearches = base3.searches;
    threeMonthBaseLabel = base3.fullLabel;
    if (base3.searches > 0) {
      threeMonthChangePct = Math.round(((latestVal - base3.searches) / base3.searches) * 100);
    } else if (latestVal > 0) {
      threeMonthChangeInf = true;
    } else {
      threeMonthChangePct = 0;
    }
  }

  // Official Google Keyword Planner "YoY change":
  // Strictly compares latest finalized month against the exact same month 1 year prior (e.g. T11/2026 vs T11/2025)
  let yoyBaseSearches = null;
  let yoyBaseLabel = '';

  if (latest.year > 0 && latest.monthNum > 0) {
    const expectedYoyYear = latest.year - 1;
    const expectedYoyMonth = latest.monthNum;
    const inArrayAnchor = ordered.find(
      (x) => x.year === expectedYoyYear && x.monthNum === expectedYoyMonth
    );
    if (inArrayAnchor) {
      yoyBaseSearches = inArrayAnchor.searches;
      yoyBaseLabel = inArrayAnchor.fullLabel;
    } else if (
      item.yoyBaseSearches !== null &&
      item.yoyBaseSearches !== undefined &&
      Number.isFinite(Number(item.yoyBaseSearches))
    ) {
      const parsedStored = item.yoyBaseLabel ? parseMonthYear({ label: item.yoyBaseLabel }) : null;
      if (parsedStored && parsedStored.year === expectedYoyYear && parsedStored.monthNum === expectedYoyMonth) {
        yoyBaseSearches = Number(item.yoyBaseSearches);
        yoyBaseLabel = `T${expectedYoyMonth}/${expectedYoyYear}`;
      }
    }
  }

  let yoyChangePct = null;
  let yoyChangeInf = false;
  if (yoyBaseSearches !== null && Number.isFinite(yoyBaseSearches)) {
    if (yoyBaseSearches > 0) {
      yoyChangePct = Math.round(((latestVal - yoyBaseSearches) / yoyBaseSearches) * 100);
    } else if (latestVal > 0) {
      yoyChangeInf = true;
    } else {
      yoyChangePct = 0;
    }
  }

  let trendPct = 0;
  let trendStatus = 'stable';
  if (threeMonthChangeInf) {
    trendPct = 999;
    trendStatus = 'rising';
  } else if (threeMonthChangePct !== null) {
    trendPct = threeMonthChangePct;
    if (threeMonthChangePct >= 18) trendStatus = 'rising';
    else if (threeMonthChangePct <= -18) trendStatus = 'declining';
  }

  return {
    ...item,
    trendPct,
    trendStatus,
    latestMonthSearches: latestVal,
    latestMonthLabel,
    threeMonthBaseSearches,
    threeMonthBaseLabel,
    threeMonthChangePct,
    threeMonthChangeInf,
    yoyBaseSearches,
    yoyBaseLabel,
    yoyChangePct,
    yoyChangeInf,
  };
}

function resolveItemOrganicMetrics(item) {
  if (!item) return null;
  const kwLower = String(item.keyword || '').trim().toLowerCase();
  if (!kwLower) return null;

  // 1. Saved Project Analytics Overlay (GSC matched to Project's Domain)
  if (state.workspaceMode === 'project' && state.projectAnalyticsOverlay?.keywordGscMap) {
    const gscHit = state.projectAnalyticsOverlay.keywordGscMap[kwLower];
    if (gscHit) {
      const days = Math.max(
        1,
        Number(
          gscHit.gscDays ||
            state.projectAnalyticsOverlay.gscRanges?.durationDays ||
            state.projectAnalyticsOverlay.gscRanges?.days ||
            28
        )
      );
      const share =
        gscHit.organicSharePct !== null && gscHit.organicSharePct !== undefined
          ? Number(gscHit.organicSharePct)
          : computeOrganicImprShareClient(gscHit.impressions, item.avgMonthlySearches, days);
      const pos = gscHit.position != null ? Math.round(Number(gscHit.position) * 10) / 10 : null;
      return {
        hasGscHit: true,
        organicImprShare: share,
        organicAvgPosition: pos,
        clicks: Number(gscHit.clicks || 0),
        impressions: Number(gscHit.impressions || 0),
        ctr: Number(gscHit.ctr || 0),
        topPage: gscHit.topPage || '',
        domain: state.activeProject?.domain || state.projectAnalyticsOverlay.domain || '',
        days,
      };
    }
  }

  // 2. Backend-enriched GSC metrics (`attachCachedGscOrganicMetrics`)
  if (item.organicAvgPosition != null || item.organicImprShare != null || item.gscOrganicMeta) {
    const meta = item.gscOrganicMeta || {};
    const days = Math.max(1, Number(meta.days || 28));
    const share =
      item.organicImprShare !== null && item.organicImprShare !== undefined
        ? Number(item.organicImprShare)
        : meta.impressions != null
          ? computeOrganicImprShareClient(meta.impressions, item.avgMonthlySearches, days)
          : null;
    const pos =
      item.organicAvgPosition != null
        ? Math.round(Number(item.organicAvgPosition) * 10) / 10
        : null;
    return {
      hasGscHit: true,
      organicImprShare: share,
      organicAvgPosition: pos,
      clicks: Number(meta.clicks || 0),
      impressions: Number(meta.impressions || 0),
      ctr: Number(meta.ctr || 0),
      topPage: meta.topPage || '',
      domain: meta.domain || '',
      days,
    };
  }

  // 3. Client-side live GSC session fallback (when user already opened GSC tab in current browser session)
  if (typeof window.lookupLiveClientGscQuery === 'function') {
    const domainHint = state.activeProject?.domain || state.rankTargetDomain || '';
    const liveHit = window.lookupLiveClientGscQuery(kwLower, domainHint);
    if (liveHit) {
      const days = Math.max(1, Number(liveHit.days || 28));
      const share = computeOrganicImprShareClient(liveHit.impressions, item.avgMonthlySearches, days);
      const pos = liveHit.position != null ? Math.round(Number(liveHit.position) * 10) / 10 : null;
      return {
        hasGscHit: true,
        organicImprShare: share,
        organicAvgPosition: pos,
        clicks: Number(liveHit.clicks || 0),
        impressions: Number(liveHit.impressions || 0),
        ctr: Number(liveHit.ctr || 0),
        topPage: liveHit.topPage || '',
        domain: liveHit.domain || '',
        days,
      };
    }
  }

  return null;
}

function annotateSharedVolumeBucketsClient(list = []) {
  if (!Array.isArray(list) || list.length === 0) return list;

  // Build canonical bucket map STRICTLY from official Google Ads API `closeVariants` / `closeVariantOf`
  const parentMap = new Map();
  for (const it of list) {
    if (!it) continue;
    const kw = String(it.keyword || '').trim().toLowerCase();
    if (!kw) continue;
    if (it.closeVariantOf) {
      const target = String(it.closeVariantOf).trim().toLowerCase();
      if (target && target !== kw) parentMap.set(kw, target);
    }
    if (Array.isArray(it.closeVariants)) {
      for (const rawVar of it.closeVariants) {
        const vk = String(rawVar || '').trim().toLowerCase();
        if (vk && vk !== kw && !parentMap.has(vk)) {
          parentMap.set(vk, kw);
        }
      }
    }
  }

  if (parentMap.size === 0) {
    return list.map((it) =>
      it && (it._sharedVolWith || it._sharedVolSiblings)
        ? { ...it, _sharedVolWith: '', _sharedVolSiblings: undefined }
        : it
    );
  }

  const resolveBucket = (kw) => {
    let cur = kw;
    const visited = new Set([cur]);
    while (parentMap.has(cur)) {
      const nxt = parentMap.get(cur);
      if (!nxt || visited.has(nxt)) break;
      visited.add(nxt);
      cur = nxt;
    }
    return cur;
  };

  const bucketMembers = new Map();
  for (const it of list) {
    const kw = String(it?.keyword || '').trim().toLowerCase();
    if (!kw) continue;
    const bKey = resolveBucket(kw);
    if (!bucketMembers.has(bKey)) bucketMembers.set(bKey, []);
    bucketMembers.get(bKey).push(it);
  }

  const leaderByBucket = new Map();
  for (const [bKey, members] of bucketMembers.entries()) {
    if (members.length <= 1) continue;
    const leader =
      members.find((m) => String(m.keyword || '').trim().toLowerCase() === bKey) ||
      members.find((m) => isKeywordSeed(m)) ||
      members[0];
    leaderByBucket.set(bKey, String(leader.keyword || '').trim().toLowerCase());
  }

  return list.map((it) => {
    const kw = String(it?.keyword || '').trim().toLowerCase();
    if (!kw) return it;
    const bKey = resolveBucket(kw);
    const members = bucketMembers.get(bKey) || [];
    const leaderKw = leaderByBucket.get(bKey) || '';
    if (members.length <= 1 || !leaderKw || Number(it.avgMonthlySearches || 0) <= 0) {
      return {
        ...it,
        _volBucketKey: bKey,
        _sharedVolWith: '',
        _sharedVolSiblings: undefined,
      };
    }
    if (kw === leaderKw) {
      const sibs = members
        .map((m) => String(m.keyword || '').trim().toLowerCase())
        .filter((k) => k && k !== leaderKw);
      return {
        ...it,
        _volBucketKey: bKey,
        _sharedVolWith: '',
        _sharedVolSiblings: sibs,
      };
    }
    return {
      ...it,
      _volBucketKey: bKey,
      _sharedVolWith: leaderKw,
      _sharedVolSiblings: undefined,
    };
  });
}

function normalizeLegacyPageTypeClient(item) {
  if (!item || typeof item !== 'object') return item;
  const ptNeedsFix = item.pageType === 'Filter';
  const aiNeedsFix = item.aiAnalysis?.pageType === 'Filter';
  if (!ptNeedsFix && !aiNeedsFix) return item;
  return {
    ...item,
    pageType: ptNeedsFix ? 'Category' : item.pageType,
    ...(aiNeedsFix ? { aiAnalysis: { ...item.aiAnalysis, pageType: 'Category' } } : {}),
  };
}

function normalizeProjectClustersClient(list = []) {
  const trendNormalized = annotateSharedVolumeBucketsClient(
    Array.isArray(list)
      ? list.map((it) => normalizeLegacyPageTypeClient(normalizeKeywordTrendMetricsClient(it)))
      : []
  );
  if (trendNormalized.length <= 1) return trendNormalized;
  const modRe = /\b(giá rẻ|gia re|chính hãng|chinh hang|cũ|mua|bán|ở đâu|o dau|tốt nhất|tot nhat|nên mua|nen mua|có nên mua|co nen mua|review|đánh giá|danh gia|2024|2025|2026|2027)\b/gi;
  const stripMod = (s) => {
    const c = String(s || '').replace(modRe, ' ').replace(/\s+/g, ' ').trim();
    return (c || String(s || '').trim()).split(/\s+/).slice(0, 4).join(' ');
  };

  const ranked = [...trendNormalized].sort((a, b) => {
    const ca = !hasTelexTypoClient(a.keyword);
    const cb = !hasTelexTypoClient(b.keyword);
    if (ca !== cb) return ca ? -1 : 1;
    const da = a.keyword !== stripAccentsClient(a.keyword);
    const db = b.keyword !== stripAccentsClient(b.keyword);
    if (da !== db) return da ? -1 : 1;
    return (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0);
  });

  const byNoAcc = new Map();
  const byCompact = new Map();
  for (const item of ranked) {
    if (hasTelexTypoClient(item.keyword)) continue;
    const key = stripAccentsClient(stripMod(item.clusterName));
    if (!key) continue;
    const entry = { clusterName: item.clusterName, pageType: item.pageType, intent: item.intent };
    if (!byNoAcc.has(key)) byNoAcc.set(key, entry);
    const comp = key.replace(/\s+/g, '');
    if (comp && !byCompact.has(comp)) byCompact.set(comp, entry);
  }

  return trendNormalized.map((item) => {
    if (item.aiAnalysis?.clusterName || item.serpClusterPillar) return item;
    const rawKey = stripAccentsClient(stripMod(item.clusterName));
    const decKey = stripMod(rawKey.split(/\s+/).map(decodeTelexTokenClient).join(' '));
    const hit = byNoAcc.get(rawKey) || byNoAcc.get(decKey) || byCompact.get(decKey.replace(/\s+/g, ''));
    if (!hit) return item;
    return {
      ...item,
      clusterName: hit.clusterName,
      pageType: item.aiAnalysis?.pageType ? item.pageType : hit.pageType,
      intent: item.aiAnalysis?.intent ? item.intent : hit.intent,
    };
  });
}

async function selectProject(projectId) {
  try {
    saveCurrentFeatureSession();
    const data = await apiFetch(`/api/projects/${projectId}/keywords`);
    resetViewModeToFlat();
    state.workspaceMode = 'project';
    state.activeProject = data.project;
    state.activeHistoryEntry = null;
    state.projectAnalyticsOverlay = null;
    state.projectAnalyticsSyncing = false;
    state.projGscGapOpen = false;
    state.projGscGapSelected.clear();
    const gapPanel = document.getElementById('projGscGapPanel');
    if (gapPanel) gapPanel.style.display = 'none';
    state.keywords = normalizeProjectClustersClient(data.keywords || []);
    state.deviceBreakdown =
      state.keywords.find((k) => k.groupDeviceBreakdown)?.groupDeviceBreakdown || null;
    state.selectedSet.clear();
    state.lastSearchedSeeds = new Set();
    clearFilterInputsSilently();
    syncWorkspaceCardsUi();
    updateProjectHeader();
    renderProjectSidebar();
    renderRecentHistoryBar();
    renderAnalysisContextBar();
    syncProjBulkOptionsUi();
    updateProjBulkCounter();
    updateKpis();
    applyFilters();

    if (data.project?.domain) {
      fetchProjectAnalyticsOverlay(projectId, false);
    }
  } catch (err) {
    showToast('Không thể tải dự án: ' + err.message, 'error');
  }
}

function normalizeProjectCanonicalPathClient(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s || s === '(not set)') return '';
  let pathname = s;
  let query = '';
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(cleanSerpTrackingUrl(s));
      pathname = u.pathname || '/';
      query = u.search || '';
    } else {
      const cleaned = cleanSerpTrackingUrl(`https://example.local${s.startsWith('/') ? s : `/${s}`}`);
      const u = new URL(cleaned);
      pathname = u.pathname || '/';
      query = u.search || '';
    }
  } catch {
    pathname = s.split('#')[0] || '/';
  }
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {}
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  return `${pathname}${query}`;
}

async function fetchProjectAnalyticsOverlay(projectId, liveSync = false) {
  if (!projectId) return;
  if (liveSync) {
    state.projectAnalyticsSyncing = true;
    renderProjectRankStats();
  }
  try {
    const gscSiteCombo = window.localStorage?.getItem('kp_gsc_site') || '';
    const ga4PropCombo = window.localStorage?.getItem('kp_ga4_prop') || '';
    const res = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/analytics-overlay`, {
      method: 'POST',
      body: {
        liveSync: Boolean(liveSync),
        gscSiteCombo,
        ga4PropCombo,
      },
    });
    if (res.providers) updateProviderBadges(res.providers);
    if (state.workspaceMode !== 'project' || state.activeProject?.id !== projectId) return;

    state.projectAnalyticsOverlay = res.overlay || null;
    state.projectAnalyticsSyncing = false;
    renderProjectRankStats();
    if (state.projGscGapOpen) {
      renderProjGscGapDrawerTable();
    }
    if (res.overlay?.hasData) {
      applyFilters(false);
    }
    if (liveSync) {
      if (res.overlay?.hasData) {
        showToast(
          `✅ Đã đồng bộ số liệu GSC/GA4 thật cho dự án (${fmtNum(res.overlay.matchedKwCount || 0)} từ khớp GSC • +${fmtNum((res.overlay.keywordGaps || []).length)} từ khóa GSC chưa thêm)!`,
          'success'
        );
      } else {
        showToast('Chưa tìm thấy Website GSC / GA4 Property khớp với tên miền dự án này.', 'info');
      }
    }
  } catch (err) {
    state.projectAnalyticsSyncing = false;
    renderProjectRankStats();
    if (liveSync) showToast(err.message, 'error');
  }
}

async function syncActiveProjectAnalyticsLive() {
  if (!state.activeProject?.id || state.projectAnalyticsSyncing) return;
  await fetchProjectAnalyticsOverlay(state.activeProject.id, true);
}

function toggleProjGscGapPanel(forceOpen) {
  const panel = document.getElementById('projGscGapPanel');
  if (!panel) return;
  const next = typeof forceOpen === 'boolean' ? forceOpen : !state.projGscGapOpen;
  state.projGscGapOpen = next;
  panel.style.display = next ? 'flex' : 'none';
  renderProjectRankStats();
  if (next) {
    renderProjGscGapDrawerTable();
  }
}

function renderProjGscGapDrawerTable() {
  const wrap = document.getElementById('projGscGapTableWrap');
  const badge = document.getElementById('projGscGapCountBadge');
  const srcHint = document.getElementById('projGscGapSourceHint');
  const addBtnLbl = document.getElementById('lblAddSelectedGscGaps');
  if (!wrap) return;

  const ov = state.projectAnalyticsOverlay;
  const allGaps = ov?.keywordGaps || [];
  if (badge) badge.textContent = `${fmtNum(allGaps.length)} từ gợi ý`;
  if (srcHint && ov) {
    srcHint.textContent = ov.matchedGscSite ? `Nguồn: ${ov.matchedGscSite} (${ov.gscSource === 'snapshot' ? 'Snapshot' : '28 ngày gần nhất'})` : '';
  }

  const q = stripAccentsClient(document.getElementById('inpProjGscGapFilter')?.value || '');
  const filtered = q
    ? allGaps.filter((g) => stripAccentsClient(`${g.keyword} ${g.topPage || ''}`).includes(q))
    : allGaps;

  // Prune stale selections
  const validSet = new Set(allGaps.map((g) => g.keyword));
  for (const k of Array.from(state.projGscGapSelected)) {
    if (!validSet.has(k)) state.projGscGapSelected.delete(k);
  }

  if (addBtnLbl) {
    const selCnt = state.projGscGapSelected.size;
    addBtnLbl.textContent = selCnt > 0 ? `Thêm ${fmtNum(selCnt)} từ đã chọn` : `Thêm tất cả (${fmtNum(filtered.length)})`;
  }

  if (filtered.length === 0) {
    wrap.innerHTML = `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:12.5px;">${
      allGaps.length === 0
        ? 'Tuyệt vời! Toàn bộ các từ khóa kéo Traffic trên GSC cho nhóm URL dự án đều đã có mặt trong dự án.'
        : 'Không có từ khóa gợi ý nào khớp bộ lọc nhanh.'
    }</div>`;
    return;
  }

  const allChecked = filtered.length > 0 && filtered.every((g) => state.projGscGapSelected.has(g.keyword));
  const trs = filtered
    .map((g) => {
      const encKw = encodeURIComponent(g.keyword);
      const isChk = state.projGscGapSelected.has(g.keyword);
      const staleBadge = buildVolumeStaleBadgeHtml(g, false);
      return `
        <tr>
          <td style="width:34px;text-align:center;">
            <input type="checkbox" ${isChk ? 'checked' : ''} style="width:14px;height:14px;" onchange="toggleSelectProjGscGap('${encKw}', this.checked)" />
          </td>
          <td><b>${esc(g.keyword)}</b></td>
          <td class="num"><b style="color:var(--primary)">${fmtNum(g.clicks)}</b></td>
          <td class="num" style="color:var(--text-secondary)">${fmtNum(g.impressions)}</td>
          <td class="num"><b style="color:${g.position <= 10 ? 'var(--ok-text)' : 'var(--warn-text)'}">#${g.position}</b></td>
          <td class="num">
            <div class="vol-cell-inner">
              ${staleBadge}
              <span class="vol-num-val">${g.avgMonthlySearches != null ? fmtNum(g.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">-</span>'}</span>
            </div>
          </td>
          <td style="max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-secondary);" title="${esc(g.topPage || '')}">${esc(g.topPage || '-')}</td>
          <td style="text-align:right;">
            <button type="button" class="mini-icon-btn" style="height:22px;padding:0 8px;font-size:11px;color:var(--ok-text);border-color:rgba(16,185,129,0.4);" onclick="importSingleGscGapToProject('${encKw}')">+ Thêm</button>
          </td>
        </tr>
      `;
    })
    .join('');

  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th style="width:34px;text-align:center;">
            <input type="checkbox" ${allChecked ? 'checked' : ''} style="width:14px;height:14px;" onchange="toggleSelectAllProjGscGaps(this.checked)" title="Chọn / Bỏ chọn tất cả" />
          </th>
          <th>Từ khóa Thực tế trên GSC</th>
          <th class="num">Clicks (28N)</th>
          <th class="num">Impressions</th>
          <th class="num">Vị trí GSC</th>
          <th class="num">Volume Ads</th>
          <th>URL Đang Rank trên GSC</th>
          <th style="text-align:right">Thao tác</th>
        </tr>
      </thead>
      <tbody>${trs}</tbody>
    </table>
  `;
}

function toggleSelectProjGscGap(encodedKw, checked) {
  const kw = decodeURIComponent(encodedKw || '');
  if (!kw) return;
  if (checked) state.projGscGapSelected.add(kw);
  else state.projGscGapSelected.delete(kw);
  renderProjGscGapDrawerTable();
}

function toggleSelectAllProjGscGaps(checked) {
  const ov = state.projectAnalyticsOverlay;
  const q = stripAccentsClient(document.getElementById('inpProjGscGapFilter')?.value || '');
  const allGaps = ov?.keywordGaps || [];
  const filtered = q
    ? allGaps.filter((g) => stripAccentsClient(`${g.keyword} ${g.topPage || ''}`).includes(q))
    : allGaps;
  for (const g of filtered) {
    if (checked) state.projGscGapSelected.add(g.keyword);
    else state.projGscGapSelected.delete(g.keyword);
  }
  renderProjGscGapDrawerTable();
}

async function importGscGapListToActiveProject(keywordsList = []) {
  if (!state.activeProject || keywordsList.length === 0) return;
  const projId = state.activeProject.id;
  const btn = document.getElementById('btnAddSelectedGscGaps');
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch(`/api/projects/${encodeURIComponent(projId)}/discover`, {
      method: 'POST',
      body: {
        mode: 'bulk_metrics',
        keywords: keywordsList,
        fetchLiveMetrics: false,
        bypassCache: false,
        appendMode: true,
        skipHistory: true,
        historyMonths: state.historyMonths,
      },
    });
    for (const k of keywordsList) state.projGscGapSelected.delete(k);
    applyProjectPayload(res, true);
    await fetchProjectAnalyticsOverlay(projId, false);
    if ((state.projectAnalyticsOverlay?.keywordGaps || []).length === 0) {
      toggleProjGscGapPanel(false);
    } else {
      renderProjGscGapDrawerTable();
    }
    showToast(`⚡ Đã thêm ${fmtNum(keywordsList.length)} từ khóa thực tế từ GSC vào dự án "${state.activeProject.name}"!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function importSingleGscGapToProject(encodedKw) {
  const kw = decodeURIComponent(encodedKw || '').trim();
  if (!kw) return;
  await importGscGapListToActiveProject([kw]);
}

async function importSelectedGscGapsToProject() {
  const ov = state.projectAnalyticsOverlay;
  if (!ov?.keywordGaps?.length) return;
  let targets = Array.from(state.projGscGapSelected);
  if (targets.length === 0) {
    const q = stripAccentsClient(document.getElementById('inpProjGscGapFilter')?.value || '');
    const filtered = q
      ? ov.keywordGaps.filter((g) => stripAccentsClient(`${g.keyword} ${g.topPage || ''}`).includes(q))
      : ov.keywordGaps;
    targets = filtered.map((g) => g.keyword);
  }
  if (targets.length === 0) return;
  await importGscGapListToActiveProject(targets);
}

const ICON_BTN_PLUS_SVG =
  '<svg viewBox="0 0 24 24" width="14.5" height="14.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';

const KNOWN_TABLE_HEADER_TOKENS = new Set([
  'keyword',
  'keywords',
  'từ khóa',
  'tu khoa',
  'query',
  'queries',
  'top queries',
  'search term',
  'search terms',
  'từ khóa gốc',
]);

function parseProjBulkKeywordList(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const candidates = [];
  let kwColIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Handle multi-column TSV copied directly from Excel, Google Sheets, GSC or app tables
    if (line.includes('\t')) {
      const cols = line.split('\t').map((c) => c.replace(/^"|"$/g, '').trim());
      const lowerCols = cols.map((c) => c.toLowerCase());
      if (i === 0) {
        const hIdx = lowerCols.findIndex((c) => KNOWN_TABLE_HEADER_TOKENS.has(c));
        if (hIdx !== -1) {
          kwColIdx = hIdx;
          continue;
        }
      }
      let picked = '';
      if (kwColIdx >= 0 && cols[kwColIdx]) {
        picked = cols[kwColIdx];
      } else if (/^\d+$/.test(cols[0]) && cols[1] && !/^\d[\d.,]*%?$/.test(cols[1])) {
        // Skip leading row index "#" column (e.g. "1 \t ssd samsung 1tb \t 5.400")
        picked = cols[1];
      } else {
        picked = cols[0] || '';
      }
      picked = picked.replace(/\s+/g, ' ').trim();
      if (picked && !KNOWN_TABLE_HEADER_TOKENS.has(picked.toLowerCase()) && !/^\d+$/.test(picked)) {
        candidates.push(picked);
      }
      continue;
    }

    // Handle comma / semicolon separated items on a line
    const parts = line.split(/[,;]+/);
    for (const part of parts) {
      const clean = part.replace(/^["'•\-*]+|["']+$/g, '').replace(/\s+/g, ' ').trim();
      if (!clean || clean.length > 80) continue;
      if (i === 0 && KNOWN_TABLE_HEADER_TOKENS.has(clean.toLowerCase())) continue;
      candidates.push(clean);
    }
  }

  const seenLower = new Set();
  const allUnique = [];
  for (const kw of candidates) {
    const lower = kw.toLowerCase();
    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      allUnique.push(lower);
    }
  }

  const existingInProj = new Set((state.keywords || []).map((k) => String(k.keyword || '').trim().toLowerCase()));
  const newKeywords = [];
  const existingKeywords = [];
  for (const kw of allUnique) {
    if (existingInProj.has(kw)) existingKeywords.push(kw);
    else newKeywords.push(kw);
  }

  return { allUnique, newKeywords, existingKeywords };
}

function toggleProjBulkDrawer(forceOpen) {
  const panel = document.getElementById('projBulkAddPanel');
  const singleRow = document.getElementById('projSingleAddRow');
  const trigBtn = document.getElementById('btnToggleProjBulkDrawer');
  if (!panel) return;

  const isCurrentlyOpen = panel.style.display !== 'none';
  const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !isCurrentlyOpen;

  panel.style.display = nextOpen ? 'flex' : 'none';
  if (singleRow) singleRow.style.display = nextOpen ? 'none' : 'grid';
  if (trigBtn) trigBtn.classList.toggle('active', nextOpen);

  if (nextOpen) {
    // Carry over any unfinished text from the 1-line input into the bulk textarea
    const singleInp = document.getElementById('inpProjAddKeywords');
    const bulkTa = document.getElementById('inpProjBulkKeywords');
    if (singleInp && bulkTa && singleInp.value.trim()) {
      const carried = parseInputKeywordList(singleInp.value).join('\n');
      bulkTa.value = bulkTa.value.trim() ? `${bulkTa.value.trim()}\n${carried}` : carried;
      singleInp.value = '';
    }
    syncProjBulkOptionsUi();
    updateProjBulkCounter();
    setTimeout(() => bulkTa?.focus(), 20);
  }
}

function handleProjSingleInputPaste(event) {
  const clip = event.clipboardData?.getData('text') || '';
  if (!clip) return;
  const hasMultiLineOrTab = /[\r\n\t]/.test(clip);
  const parsed = parseProjBulkKeywordList(clip);
  if ((hasMultiLineOrTab && parsed.allUnique.length >= 2) || parsed.allUnique.length >= 6) {
    event.preventDefault();
    const singleInp = document.getElementById('inpProjAddKeywords');
    const existingSingle = singleInp?.value?.trim() ? parseInputKeywordList(singleInp.value) : [];
    if (singleInp) singleInp.value = '';
    toggleProjBulkDrawer(true);
    const bulkTa = document.getElementById('inpProjBulkKeywords');
    if (bulkTa) {
      const combined = [...existingSingle, ...parsed.allUnique];
      const uniqueCombined = Array.from(new Set(combined.map((s) => s.toLowerCase())));
      bulkTa.value = bulkTa.value.trim()
        ? `${bulkTa.value.trim()}\n${uniqueCombined.join('\n')}`
        : uniqueCombined.join('\n');
      clearFieldError(bulkTa);
      updateProjBulkCounter();
    }
    showToast(`Đã tự động mở khung List cho ${fmtNum(parsed.allUnique.length)} từ khóa vừa dán!`, 'info');
  }
}

const ICON_BTN_CHART_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>';

function syncProjBulkOptionsUi() {
  const rankLbl = document.getElementById('txtProjBulkCheckRank');
  if (rankLbl) {
    const dom = state.activeProject?.domain || state.rankTargetDomain || '';
    rankLbl.textContent = dom ? `🎯 Check Rank luôn (${dom})` : '🎯 Check Rank luôn';
  }
}

function onProjBulkOptionChange() {
  const rankChk = document.getElementById('chkProjBulkCheckRank');
  if (rankChk?.checked && !isSerpAnyConfigured()) {
    rankChk.checked = false;
    showToast('Vui lòng kết nối Serper.dev hoặc DataForSEO trong Cài đặt API để bật Check Rank.', 'error');
    openSettingsModal('serp');
  }
}

function updateProjBulkCounter() {
  const ta = document.getElementById('inpProjBulkKeywords');
  const totalBadge = document.getElementById('projBulkTotalBadge');
  const diffWrap = document.getElementById('projBulkDiffBadges');
  const clearBtn = document.getElementById('btnClearProjBulk');
  const submitBtn = document.getElementById('btnSubmitProjBulk');
  const measureBtn = document.getElementById('btnMeasureProjBulk');
  if (!ta) return;

  const { allUnique, newKeywords, existingKeywords } = parseProjBulkKeywordList(ta.value);
  if (totalBadge) totalBadge.textContent = `${fmtNum(allUnique.length)} từ hợp lệ`;
  if (clearBtn) clearBtn.style.display = ta.value.trim() ? 'inline-flex' : 'none';

  if (diffWrap) {
    if (allUnique.length === 0) {
      diffWrap.innerHTML = '';
    } else {
      const pills = [];
      if (newKeywords.length > 0) {
        pills.push(`<span class="proj-diff-pill is-new">+${fmtNum(newKeywords.length)} từ mới</span>`);
      }
      if (existingKeywords.length > 0) {
        pills.push(
          `<span class="proj-diff-pill is-existing" title="Các từ này đã nằm sẵn trong dự án — hệ thống sẽ giữ nguyên phân cụm AI &amp; Rank cũ, chỉ bổ sung Volume nếu còn thiếu">${fmtNum(existingKeywords.length)} từ đã có sẵn</span>`
        );
      }
      diffWrap.innerHTML = pills.join('');
    }
  }

  if (submitBtn && !submitBtn.disabled) {
    let lblHtml = 'Thêm vào Dự án';
    if (allUnique.length > 0) {
      lblHtml =
        newKeywords.length > 0 && existingKeywords.length > 0
          ? `Thêm ${fmtNum(newKeywords.length)} từ mới (tổng ${fmtNum(allUnique.length)})`
          : `Thêm ${fmtNum(allUnique.length)} từ vào Dự án`;
    }
    submitBtn.innerHTML = `${ICON_BTN_PLUS_SVG}<span>${lblHtml}</span>`;
  }

  if (measureBtn && !measureBtn.disabled) {
    const mHtml =
      allUnique.length > 0
        ? `Đo mới Volume &amp; Thêm (${fmtNum(allUnique.length)})`
        : 'Đo mới Volume &amp; Thêm';
    measureBtn.innerHTML = `${ICON_BTN_CHART_SVG}<span>${mHtml}</span>`;
  }
}

async function pasteClipboardToProjBulk() {
  const ta = document.getElementById('inpProjBulkKeywords');
  if (!ta) return;
  try {
    const clip = await navigator.clipboard.readText();
    if (!clip || !clip.trim()) {
      showToast('Clipboard đang trống — hãy sao chép danh sách từ khóa trước.', 'info');
      ta.focus();
      return;
    }
    const parsed = parseProjBulkKeywordList(clip);
    const cleanBlock = parsed.allUnique.length > 0 ? parsed.allUnique.join('\n') : clip.trim();
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${cleanBlock}` : cleanBlock;
    clearFieldError(ta);
    updateProjBulkCounter();
    ta.focus();
  } catch {
    ta.focus();
    showToast('Hãy bấm Ctrl + V trực tiếp vào ô nhập để dán danh sách.', 'info');
  }
}

function clearProjBulkTextarea() {
  const ta = document.getElementById('inpProjBulkKeywords');
  const hint = document.getElementById('projBulkFileHint');
  if (ta) {
    ta.value = '';
    clearFieldError(ta);
    ta.focus();
  }
  if (hint) hint.textContent = 'Mặc định tự ghép Volume từ Lịch sử máy • Ctrl + Enter để thêm';
  updateProjBulkCounter();
}

function handleProjBulkFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const buffer = e.target.result;
    const bytes = new Uint8Array(buffer);
    const text =
      bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
        ? new TextDecoder('utf-16le').decode(bytes)
        : new TextDecoder('utf-8').decode(bytes);

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const extracted = [];
    let kwColIdx = 0;
    let headerFound = false;

    for (const line of lines) {
      const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
      const lowerCols = cols.map((c) => c.toLowerCase());

      if (!headerFound) {
        const idx = lowerCols.findIndex((c) => KNOWN_TABLE_HEADER_TOKENS.has(c));
        if (idx !== -1) {
          kwColIdx = idx;
          headerFound = true;
          continue;
        }
        if (cols.length <= 2 && /keyword stats|plan historical|\d{4}/i.test(line)) {
          continue;
        }
      }

      const candidate = (cols[kwColIdx] || cols[0] || '').trim();
      if (candidate && candidate.length <= 80 && !KNOWN_TABLE_HEADER_TOKENS.has(candidate.toLowerCase())) {
        extracted.push(candidate.toLowerCase());
      }
    }

    const unique = Array.from(new Set(extracted));
    const ta = document.getElementById('inpProjBulkKeywords');
    if (ta) {
      ta.value = ta.value.trim()
        ? Array.from(new Set([...parseProjBulkKeywordList(ta.value).allUnique, ...unique])).join('\n')
        : unique.join('\n');
      clearFieldError(ta);
    }
    const hint = document.getElementById('projBulkFileHint');
    if (hint) hint.textContent = `📂 Đã đọc ${fmtNum(unique.length)} từ khóa từ "${file.name}"`;
    updateProjBulkCounter();
    event.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

function onProjBulkTextareaKey(event) {
  if (event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    const btn = document.getElementById('btnSubmitProjBulk');
    if (btn && !btn.disabled) submitProjBulkKeywords(false);
  }
}

async function submitProjBulkKeywords(forceLiveApi = false) {
  if (!state.activeProject) return;
  const ta = document.getElementById('inpProjBulkKeywords');
  const { allUnique, newKeywords } = parseProjBulkKeywordList(ta?.value || '');

  if (allUnique.length === 0) {
    flagEmptyInput('inpProjBulkKeywords', 'Vui lòng dán danh sách từ khóa hoặc nạp file .txt / .csv trước khi thêm.');
    return;
  }

  if (forceLiveApi && !state.providers?.googleAds?.ready) {
    showToast('Vui lòng kết nối Google Ads API trong Cài đặt trước khi bấm Đo mới Volume.', 'error');
    openSettingsModal('ads');
    return;
  }

  const wantLiveAds = Boolean(forceLiveApi);
  const bypassCache = Boolean(forceLiveApi);
  const wantCheckRank = Boolean(document.getElementById('chkProjBulkCheckRank')?.checked) && isSerpAnyConfigured();

  const addBtn = document.getElementById('btnSubmitProjBulk');
  const measureBtn = document.getElementById('btnMeasureProjBulk');
  const activeBtn = wantLiveAds ? measureBtn : addBtn;
  const hint = document.getElementById('projBulkFileHint');
  if (addBtn) addBtn.disabled = true;
  if (measureBtn) measureBtn.disabled = true;
  if (activeBtn) {
    activeBtn.textContent = wantLiveAds
      ? `⏳ Đang gọi mới API (${fmtNum(allUnique.length)} từ)...`
      : `⏳ Đang thêm ${fmtNum(allUnique.length)} từ...`;
  }

  setResultsLoading(
    true,
    wantLiveAds
      ? `Đang gọi mới Google Ads API (${state.historyMonths} tháng) và thêm ${fmtNum(allUnique.length)} từ khóa vào dự án "${state.activeProject.name}"...`
      : `Đang thêm ${fmtNum(allUnique.length)} từ khóa và đối chiếu Volume từ Lịch sử máy vào dự án "${state.activeProject.name}"...`
  );

  try {
    const res = await apiFetch(`/api/projects/${state.activeProject.id}/discover`, {
      method: 'POST',
      body: {
        mode: 'bulk_metrics',
        keywords: allUnique,
        fetchLiveMetrics: wantLiveAds,
        bypassCache,
        appendMode: true, // NEVER overwrite existing project keywords!
        skipHistory: !wantLiveAds,
        historyMonths: state.historyMonths,
      },
    });

    if (res.providers) updateProviderBadges(res.providers);
    if (res.serperPool) state.serperPool = res.serperPool;
    applyProjectPayload(res, true);

    // Optional chained Top 100 SERP Rank Check in safe 15-keyword batches
    let rankCheckedTotal = 0;
    if (wantCheckRank) {
      const targetDomain = state.activeProject?.domain || state.rankTargetDomain || '';
      const RANK_BATCH = 15;
      for (let i = 0; i < allUnique.length; i += RANK_BATCH) {
        const chunk = allUnique.slice(i, i + RANK_BATCH);
        const doneAfter = Math.min(allUnique.length, i + chunk.length);
        if (activeBtn) activeBtn.textContent = `⏳ Đang Check Rank (${fmtNum(doneAfter)}/${fmtNum(allUnique.length)})...`;
        setResultsLoading(
          true,
          `Đang quét Thứ hạng Top 100${targetDomain ? ` cho ${targetDomain}` : ''} (${fmtNum(doneAfter)}/${fmtNum(allUnique.length)} từ)...`
        );
        const serpRes = await apiFetch(`/api/projects/${state.activeProject.id}/serp`, {
          method: 'POST',
          body: {
            keywords: chunk,
            targetDomain,
            depth: state.rankCheckDepth || 50,
            preferredProvider: state.providers?.serpHub?.preferredProvider || 'auto',
            bypassCache: false,
          },
        });
        if (serpRes.providers) updateProviderBadges(serpRes.providers);
        if (serpRes.serperPool) state.serperPool = serpRes.serperPool;
        rankCheckedTotal += Number(serpRes.checkedCount || chunk.length);
        applyProjectPayload(serpRes, true);
      }
    }

    if (ta) ta.value = '';
    if (hint) hint.textContent = 'Mặc định tự ghép Volume từ Lịch sử máy • Ctrl + Enter để thêm';
    toggleProjBulkDrawer(false);

    const addedTxt =
      newKeywords.length > 0 && newKeywords.length < allUnique.length
        ? `${fmtNum(newKeywords.length)} từ mới (tổng ${fmtNum(allUnique.length)} từ)`
        : `${fmtNum(allUnique.length)} từ khóa`;
    const rankSuffix = rankCheckedTotal > 0 ? ` • Đã Check Rank Top 100 (${fmtNum(rankCheckedTotal)} từ)` : '';

    if (wantLiveAds) {
      const fromApi = Number(res.meta?.fromApi || 0);
      showToast(
        `✅ Đã gọi mới Google Ads API (${fmtNum(fromApi)} từ) & lưu ${addedTxt} vào dự án "${state.activeProject.name}"${rankSuffix}!`,
        'success'
      );
    } else {
      const freshCnt = Number(res.meta?.fromCache || 0);
      const archCnt = Number(res.meta?.fromArchive || 0);
      const matchedVol = freshCnt + archCnt;
      const unmeasuredCnt = Number(res.meta?.unmeasured || 0);
      let volDetail = '0 tốn Ads API';
      if (matchedVol > 0 && unmeasuredCnt > 0) {
        volDetail = `Tự ghép Volume lịch sử cho ${fmtNum(matchedVol)} từ • ${fmtNum(unmeasuredCnt)} từ mới chưa có lịch sử`;
      } else if (matchedVol > 0) {
        volDetail = `Đã tự ghép Volume lịch sử cho toàn bộ ${fmtNum(matchedVol)} từ • 0 tốn API`;
      } else if (unmeasuredCnt > 0) {
        volDetail = `Chưa có trong lịch sử máy — bấm "Đo Volume" nếu muốn gọi API mới`;
      }
      showToast(
        `⚡ Đã thêm ${addedTxt} vào dự án "${state.activeProject.name}" (${volDetail})${rankSuffix}!`,
        'success'
      );
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
    if (addBtn) addBtn.disabled = false;
    if (measureBtn) measureBtn.disabled = false;
    updateProjBulkCounter();
  }
}

async function addCuratedKeywordsToProject(forceLiveApi = false) {
  if (!state.activeProject) return;
  const inp = document.getElementById('inpProjAddKeywords');
  const keywords = parseInputKeywordList(inp?.value || '');
  if (keywords.length === 0) {
    flagEmptyInput('inpProjAddKeywords', 'Nhập ít nhất 1 từ khóa bạn muốn thêm vào dự án này.');
    return;
  }

  if (forceLiveApi && !state.providers?.googleAds?.ready) {
    showToast('Vui lòng kết nối Google Ads API trong Cài đặt trước khi bấm Đo mới Volume.', 'error');
    openSettingsModal('ads');
    return;
  }

  const addBtn = document.getElementById('btnProjAddKeywords');
  const measureBtn = document.getElementById('btnProjMeasureSingle');
  const activeBtn = forceLiveApi ? measureBtn : addBtn;
  const origHtml = activeBtn ? activeBtn.innerHTML : '';
  if (addBtn) addBtn.disabled = true;
  if (measureBtn) measureBtn.disabled = true;
  if (activeBtn) {
    activeBtn.textContent = forceLiveApi
      ? `⏳ Đang gọi API (${keywords.length})...`
      : `⏳ Đang thêm ${keywords.length} từ...`;
  }
  setResultsLoading(
    true,
    forceLiveApi
      ? `Đang gọi mới Google Ads API (${state.historyMonths} tháng) và thêm ${keywords.length} từ vào dự án...`
      : `Đang thêm ${keywords.length} từ khóa và ghép Volume từ Lịch sử máy vào dự án...`
  );
  try {
    const res = await apiFetch(`/api/projects/${state.activeProject.id}/discover`, {
      method: 'POST',
      body: {
        mode: 'bulk_metrics',
        keywords,
        fetchLiveMetrics: Boolean(forceLiveApi),
        bypassCache: Boolean(forceLiveApi),
        skipHistory: !forceLiveApi,
        appendMode: true, // ALWAYS accumulate in a Saved Project — NEVER overwrite!
        historyMonths: state.historyMonths,
      },
    });
    if (inp) inp.value = '';
    if (res.providers) updateProviderBadges(res.providers);
    if (res.serperPool) state.serperPool = res.serperPool;
    applyProjectPayload(res, true);
    if (forceLiveApi) {
      showToast(`✅ Đã gọi mới Volume Google Ads API & thêm ${keywords.length} từ khóa vào dự án "${state.activeProject.name}"!`, 'success');
    } else {
      const matched = Number(res.meta?.fromCache || 0) + Number(res.meta?.fromArchive || 0);
      const volInfo = matched > 0 ? `đã ghép sẵn Volume lịch sử cho ${matched}/${keywords.length} từ • 0 tốn API` : 'chưa có Volume trong lịch sử máy • 0 tốn API';
      showToast(`⚡ Đã thêm ${keywords.length} từ khóa vào dự án "${state.activeProject.name}" (${volInfo})!`, 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
    if (addBtn) addBtn.disabled = false;
    if (measureBtn) measureBtn.disabled = false;
    if (activeBtn) activeBtn.innerHTML = origHtml;
  }
}

async function runLiveVolumeRefreshForKeywords(targetKeywords) {
  const targets = Array.from(new Set((targetKeywords || []).map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)));
  if (targets.length === 0) return;
  if (!state.providers?.googleAds?.ready) {
    showToast('Vui lòng kết nối Google Ads API trong Cài đặt trước khi đo mới Volume.', 'error');
    openSettingsModal('ads');
    return;
  }

  setResultsLoading(true, `Đang gọi mới Google Ads API (${state.historyMonths} tháng) cho ${fmtNum(targets.length)} từ khóa...`);
  try {
    if (state.workspaceMode === 'project' && state.activeProject) {
      const res = await apiFetch(`/api/projects/${state.activeProject.id}/discover`, {
        method: 'POST',
        body: {
          mode: 'bulk_metrics',
          keywords: targets,
          fetchLiveMetrics: true,
          bypassCache: true,
          appendMode: true,
          historyMonths: state.historyMonths,
        },
      });
      if (res.providers) updateProviderBadges(res.providers);
      applyProjectPayload(res, true);
      showToast(`✅ Đã gọi mới Google Ads API cập nhật Volume cho ${fmtNum(targets.length)} từ khóa trong dự án!`, 'success');
    } else {
      const res = await apiFetch('/api/quick/discover', {
        method: 'POST',
        body: {
          mode: 'bulk_metrics',
          keywords: targets,
          fetchLiveMetrics: true,
          bypassCache: true,
          appendMode: true,
          historyMonths: state.historyMonths,
          existingItems: state.keywords,
        },
      });
      if (res.providers) updateProviderBadges(res.providers);
      applyProjectPayload(res, true);
      showToast(`✅ Đã gọi mới Google Ads API cập nhật Volume cho ${fmtNum(targets.length)} từ khóa!`, 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
  }
}

async function measureMissingVolumeInActiveProject() {
  if (!state.activeProject) return;
  const missing = (state.keywords || []).filter((k) => k.avgMonthlySearches == null).map((k) => k.keyword);
  if (missing.length === 0) {
    showToast('Tất cả từ khóa trong dự án đều đã có số liệu Volume.', 'info');
    return;
  }
  await runLiveVolumeRefreshForKeywords(missing);
}

async function measureSelectedKeywordsLiveVolume() {
  if (state.selectedSet.size === 0) return;
  await runLiveVolumeRefreshForKeywords(Array.from(state.selectedSet));
}

async function clearAllKeywordsInActiveProject() {
  if (!state.activeProject || state.keywords.length === 0) return;
  if (
    !confirm(
      `Làm rỗng toàn bộ ${fmtNum(state.keywords.length)} từ khóa đang có trong dự án "${state.activeProject.name}" để bạn tuyển chọn lại từ đầu?`
    )
  ) {
    return;
  }
  try {
    const res = await apiFetch(`/api/projects/${state.activeProject.id}/keywords`, {
      method: 'DELETE',
      body: { keywords: state.keywords.map((k) => k.keyword) },
    });
    state.selectedSet.clear();
    applyProjectPayload(res, false);
    showToast(`Đã làm rỗng dự án "${state.activeProject.name}". Giờ bạn chỉ cần lưu các từ đã chọn lọc vào đây!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function quickDeleteProjectFromSidebar(event, projectId) {
  if (event) event.stopPropagation();
  const proj = state.projects.find((p) => p.id === projectId);
  if (!proj) return;
  if (!confirm(`Xóa vĩnh viễn dự án "${proj.name}" (${proj.keywordCount || 0} từ khóa)?`)) return;
  try {
    const res = await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    state.projects = res.projects || [];
    if (state.activeProject?.id === projectId) {
      enterQuickCleanWorkspace(false);
    } else {
      renderProjectSidebar();
    }
    showToast(`Đã xóa dự án "${proj.name}".`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateProjectHeader() {
  const nameEl = document.getElementById('activeProjectName');
  const domEl = document.getElementById('activeProjectDomain');
  const notesEl = document.getElementById('activeProjectNotes');
  const editBtn = document.getElementById('btnEditActiveProject');

  if (state.workspaceMode === 'gsc') {
    nameEl.textContent = 'Google Search Console (GSC)';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Không gian phân tích độc lập: Từ khóa thực tế • Quick Wins (Hạng 4–20) • Trùng lặp URL Cannibalization • Đối chiếu Volume Google Ads';
    return;
  }

  if (state.workspaceMode === 'ga4') {
    nameEl.textContent = 'Google Analytics 4 (GA4)';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      '6 Bảng báo cáo chuẩn SEO: KPI Tổng hợp • Landing Pages • Pages & Screens • Source / Referral • Site Search • Channels & Devices';
    return;
  }

  if (state.workspaceMode === 'full_funnel') {
    nameEl.textContent = 'Toàn Phễu GSC × GA4';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Ghép trực tiếp Thứ hạng/Clicks Search Console ⇄ Phiên/Chuyển đổi GA4 trên từng URL • Radar Site Search × Volume Ads & AI Kiểm Toán Tuần';
    return;
  }

  if (state.workspaceMode === 'ga4_custom') {
    nameEl.textContent = 'Báo cáo Tùy chỉnh (GA4 Explorer)';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Tự chọn Hàng phân tích (Dimensions) × Cột chỉ số (Metrics) × Bộ lọc điều kiện và lưu vào thư viện SQLite để tra cứu 1 chạm';
    return;
  }

  if (state.workspaceMode === 'youtube') {
    nameEl.textContent = 'Phân tích Từ khóa YouTube';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Mở rộng YouTube Suggest VN (0đ) × Volume Google Ads (GỐC API) × Est. YT Vol & Điểm Nhu cầu [TỰ SUY] • Soi Top 10 Video & Tags đối thủ';
    return;
  }

  if (state.workspaceMode === 'ads_transparency') {
    nameEl.textContent = 'Soi Quảng Cáo Đối Thủ (Google Ads Transparency)';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Tra cứu thư viện quảng cáo gốc Google đa nền tảng (YouTube • Google Search • Shopping • Play • Maps) • Tự lưu Lịch sử 30 ngày & trích Link Video YouTube';
    return;
  }

  if (state.workspaceMode === 'serp_list') {
    nameEl.textContent = 'Check Rank Từ khóa';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Dán danh sách từ khóa để Check Rank Top 100 Google Việt Nam — Chạy ưu tiên Serper.dev, tự động dự phòng sang DataForSEO';
    return;
  }

  if (state.workspaceMode === 'quick' || !state.activeProject) {
    nameEl.textContent = 'Tra cứu & Phân tích Từ khóa';
    domEl.style.display = 'none';
    if (editBtn) editBtn.style.display = 'none';
    notesEl.textContent =
      'Không gian tra cứu độc lập — kết quả tự lưu vào Lịch sử gần đây, bấm "Lưu vào Dự án" khi muốn cất giữ lâu dài';
    return;
  }

  const p = state.activeProject;
  nameEl.textContent = p.name;
  if (editBtn) editBtn.style.display = 'inline-flex';
  if (p.domain) {
    domEl.textContent = p.domain;
    domEl.style.display = 'inline-block';
  } else {
    domEl.style.display = 'none';
  }
  notesEl.textContent = p.notes || 'Đang mở Dự án đã lưu';
}

function updateKpis() {
  const kws = state.keywords;
  let totalVol = 0;
  let nonZeroCount = 0;
  let sharedDupCount = 0;
  let rising = 0;
  const ptCounts = { Category: 0, Product_SKU: 0, Blog_Guide: 0 };

  for (const k of kws) {
    const vol = Number(k.avgMonthlySearches || 0);
    if (k._sharedVolWith && vol > 0) {
      sharedDupCount++;
    } else {
      totalVol += vol;
    }
    if (vol > 0) nonZeroCount++;
    if (k.trendStatus === 'rising') rising++;
    const normPt = k.pageType === 'Filter' ? 'Category' : k.pageType;
    ptCounts[normPt] = (ptCounts[normPt] || 0) + 1;
  }

  document.getElementById('valTotalKw').textContent = fmtNum(kws.length);
  document.getElementById('subTopicClusters').textContent =
    sharedDupCount > 0
      ? `${fmtNum(nonZeroCount)} từ có Vol > 0 • Đã trừ trùng ${fmtNum(sharedDupCount)} biến thể chung Vol`
      : `${fmtNum(nonZeroCount)} từ có Volume > 0`;
  document.getElementById('valTotalVol').textContent = fmtNum(totalVol);
  document.getElementById('subRisingCount').textContent =
    rising > 0
      ? `📈 ${fmtNum(rising)} từ khóa tăng mạnh ≥ +18% (3 tháng qua)`
      : '0 từ khóa tăng mạnh ≥ +18% (3 tháng qua)';
  document.getElementById('valCatCount').textContent = fmtNum(ptCounts.Category || 0);
  const elFlt = document.getElementById('valFilterCount');
  if (elFlt) elFlt.textContent = '0';
  document.getElementById('valSkuCount').textContent = fmtNum(ptCounts.Product_SKU || 0);
  document.getElementById('valBlogCount').textContent = fmtNum(ptCounts.Blog_Guide || 0);
}

// Tabs & Lookup Controls
function syncLookupCollapseUi(isCollapsed) {
  const card = document.getElementById('quickDiscoveryCard');
  const body = document.getElementById('lookupBody');
  const btn = document.getElementById('btnCollapseLookup');
  const lbl = document.getElementById('lblCollapseLookup');
  if (body) body.style.display = isCollapsed ? 'none' : 'block';
  if (card) card.classList.toggle('is-collapsed', isCollapsed);
  if (btn) btn.classList.toggle('is-collapsed', isCollapsed);
  if (lbl) lbl.textContent = isCollapsed ? 'Mở khung tra cứu' : 'Thu gọn';
}

function switchLookupTab(tabName, options = {}) {
  const { skipSaveCurrent = false, skipRestoreTarget = false } = options;
  const targetTab = ['ads_ideas', 'suggest_combo', 'bulk_metrics'].includes(tabName) ? tabName : 'ads_ideas';

  if (state.workspaceMode === 'quick' && !skipSaveCurrent && state.activeLookupTab !== targetTab) {
    saveCurrentFeatureSession();
  }
  state.activeLookupTab = targetTab;

  document.querySelectorAll('#quickDiscoveryCard .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === targetTab);
  });
  document.querySelectorAll('.lookup-pane').forEach((p) => {
    p.style.display = p.id === `tab-${targetTab}` ? 'block' : 'none';
  });
  syncLookupCollapseUi(false);

  if (state.workspaceMode === 'quick' && !skipRestoreTarget) {
    restoreFeatureSession(targetTab);
  }
}

function toggleLookupBody() {
  const body = document.getElementById('lookupBody');
  const willCollapse = body ? body.style.display !== 'none' : false;
  syncLookupCollapseUi(willCollapse);
}

function onLookupInputKey(event, mode) {
  if (event.isComposing) return;
  if (mode === 'bulk_metrics') {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      const btn = document.getElementById('btnRunBulk');
      if (btn && !btn.disabled) submitBulkMetrics();
    }
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (mode === 'ads_ideas') {
      const btn = document.getElementById('btnRunIdeas');
      if (btn && !btn.disabled) submitAdsIdeas();
    } else if (mode === 'suggest_combo') {
      const btn = document.getElementById('btnRunSuggest');
      if (btn && !btn.disabled) submitSuggestCombo();
    }
  }
}

function parseInputKeywordList(raw) {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function onChangeHistoryMonths(val) {
  const m = Number(val);
  if (![12, 24, 36, 48].includes(m)) return;
  state.historyMonths = m;
  try {
    window.localStorage?.setItem('kp_history_months', String(m));
  } catch {
    // ignore storage errors
  }
  if (state.keywords.length > 0) {
    showToast(
      `Đã chọn mốc lịch sử ${m} tháng — bấm "Khám phá & Lấy Volume" (hoặc Enter) để tải chuỗi dữ liệu ${m} tháng mới từ Google Ads API.`,
      'info'
    );
  }
}

function syncTableQuickSearchUi() {
  const inp = document.getElementById('inpTableQuickSearch');
  const wrap = document.getElementById('tableQuickSearchWrap');
  const clearBtn = document.getElementById('btnClearTableQuickSearch');
  const hasVal = Boolean(inp?.value?.trim());
  if (wrap) wrap.classList.toggle('has-value', hasVal);
  if (clearBtn) clearBtn.style.display = hasVal ? 'inline-flex' : 'none';
}

function onTableQuickSearchInput() {
  syncTableQuickSearchUi();
  applyFilters(true);
}

function clearTableQuickSearch(refocus = false) {
  const inp = document.getElementById('inpTableQuickSearch');
  if (inp) {
    inp.value = '';
    if (refocus) inp.focus();
  }
  syncTableQuickSearchUi();
  applyFilters(true);
}

function onTableQuickSearchKeydown(event) {
  if (event.key === 'Escape') {
    const inp = document.getElementById('inpTableQuickSearch');
    if (inp && inp.value) {
      event.preventDefault();
      event.stopPropagation();
      clearTableQuickSearch(true);
    }
  }
}

function clearFilterInputsSilently() {
  state.rankTierFilter = '';
  const tqs = document.getElementById('inpTableQuickSearch');
  if (tqs) tqs.value = '';
  syncTableQuickSearchUi();
  document.getElementById('fltInclude').value = '';
  document.getElementById('fltExclude').value = '';
  document.getElementById('fltMinVol').value = '';
  document.getElementById('fltPageType').value = '';
  document.getElementById('fltIntent').value = '';
  document.getElementById('fltTrend').value = '';
  const seedChk = document.getElementById('fltSeedOnly');
  if (seedChk) seedChk.checked = false;
}

function isKeywordSeed(item) {
  return Boolean(item.isSeed) || state.lastSearchedSeeds.has(item.keyword);
}

function buildSkeletonRowsHtml(count = 8) {
  const rows = [];
  const widths = ['68%', '52%', '76%', '60%', '46%', '72%', '56%', '64%'];
  for (let i = 0; i < count; i++) {
    rows.push(`<div class="skeleton-row">
      <div class="skeleton-bone" style="width:16px;height:16px;border-radius:4px;"></div>
      <div class="skeleton-bone" style="width:${widths[i % widths.length]}"></div>
      <div class="skeleton-bone" style="width:70%;justify-self:end"></div>
      <div class="skeleton-bone" style="width:88%;height:18px"></div>
      <div class="skeleton-bone" style="width:65%;justify-self:end"></div>
      <div class="skeleton-bone" style="width:75%;justify-self:end"></div>
    </div>`);
  }
  return `<div class="skeleton-table">${rows.join('')}</div>`;
}

function setResultsLoading(isLoading, message = 'Đang tải dữ liệu từ khóa...') {
  const tableWrap = document.getElementById('tableWrapSection');
  const kpiSec = document.getElementById('kpiGridSection');
  const chartsGrid = document.getElementById('analyticsChartsGrid');
  const tableContainer = document.getElementById('tableContainer');
  const pagContainer = document.getElementById('paginationContainer');
  const lblText = document.getElementById('tableLoadingText');

  if (lblText && message) lblText.textContent = message;

  if (isLoading) {
    tableWrap?.classList.add('is-loading');
    kpiSec?.classList.add('results-dimmed');
    chartsGrid?.classList.add('results-dimmed');
    pagContainer?.classList.add('results-dimmed');

    if (state.keywords.length === 0 && tableContainer) {
      tableContainer.dataset.showingSkeleton = '1';
      tableContainer.innerHTML = buildSkeletonRowsHtml(8);
    } else {
      tableContainer?.classList.add('results-dimmed');
    }
  } else {
    tableWrap?.classList.remove('is-loading');
    kpiSec?.classList.remove('results-dimmed');
    chartsGrid?.classList.remove('results-dimmed');
    tableContainer?.classList.remove('results-dimmed');
    pagContainer?.classList.remove('results-dimmed');

    if (tableContainer?.dataset.showingSkeleton === '1') {
      delete tableContainer.dataset.showingSkeleton;
      if (state.keywords.length === 0) renderTable();
    }
  }
}

async function legacyPreClearIfNeeded(appendMode) {
  // Only needed if backend Node.js process in RAM is older than v1.5.0
  if (!appendMode && !state.serverVersion && state.activeProject && state.keywords.length > 0) {
    await apiFetch(`/api/projects/${state.activeProject.id}/keywords`, {
      method: 'DELETE',
      body: { keywords: state.keywords.map((k) => k.keyword) },
    });
  }
}

function commitLookupSeedContext(appendMode, seedList = []) {
  const normalizedSeeds = (Array.isArray(seedList) ? seedList : [seedList])
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  const firstSeedKw = normalizedSeeds[0] || '';

  resetViewModeToFlat();
  state.selectedSet.clear();
  if (!appendMode) {
    state.lastSearchedSeeds = new Set(normalizedSeeds);
    clearFilterInputsSilently();
    state.trendFocusKeyword = firstSeedKw;
  } else {
    for (const sk of normalizedSeeds) state.lastSearchedSeeds.add(sk);
    if (firstSeedKw) state.trendFocusKeyword = firstSeedKw;
  }
}

function getDiscoverEndpoint() {
  // The 3-tab Discovery Form ALWAYS runs in isolated Quick Explorer Mode — NEVER overwrites any Saved Project!
  state.workspaceMode = 'quick';
  state.activeProject = null;
  return '/api/quick/discover';
}

function formatActualMonthSpanVi(items = [], fallbackMonths = 12) {
  const sample = (items || []).find((it) => Array.isArray(it?.monthly) && it.monthly.length >= 2);
  if (!sample) return `${fallbackMonths} tháng`;
  const parsed = sample.monthly.map(parseMonthYear).filter(Boolean).sort((a, b) => a.sortKey - b.sortKey);
  if (parsed.length < 2) return `${sample.monthly.length} tháng`;
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  return `T${first.monthNum}/${first.year} – T${last.monthNum}/${last.year} (${parsed.length}T)`;
}

async function submitAdsIdeas(opts = {}) {
  const keywords = parseInputKeywordList(document.getElementById('ideasKeywords').value);
  const pageUrl = document.getElementById('ideasUrl').value.trim();
  const pageSize = Number(document.getElementById('ideasLimit').value || 350);
  const appendMode = opts?.forceNoAppend ? false : Boolean(document.getElementById('chkAppendMode')?.checked);
  const bypassCache = Boolean(opts?.forceBypassCache || document.getElementById('chkIdeasBypassCache')?.checked);
  const historyMonths = state.historyMonths;

  if (keywords.length === 0 && !pageUrl) {
    flagEmptyInput('ideasKeywords', 'Vui lòng nhập ít nhất 1 từ khóa hạt giống (hoặc dán URL ở ô bên cạnh).', ['ideasUrl']);
    return;
  }

  const targetLabel = keywords[0] ? `“${keywords[0]}”${keywords.length - 1 > 0 ? ` (+${keywords.length - 1})` : ''}` : pageUrl;
  const btn = document.getElementById('btnRunIdeas');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = `⏳ Đang tra cứu (${historyMonths} tháng)...`;
  setResultsLoading(true, `Đang phân tích từ khóa (${historyMonths} tháng) cho ${targetLabel}...`);
  try {
    const endpoint = getDiscoverEndpoint();
    const existingItems = state.workspaceMode === 'quick' && appendMode ? state.keywords : undefined;
    let res = await apiFetch(endpoint, {
      method: 'POST',
      body: { mode: 'ads_ideas', keywords, pageUrl, pageSize, appendMode, bypassCache, historyMonths, existingItems },
    });

    // Client-side safety fallback if running older server process where healthcare/adult keyword returned 0 ideas
    if ((res.meta?.fetched || 0) === 0 && keywords.length > 0 && !res.meta?.policyRestrictedFallback) {
      btn.textContent = '⏳ Nhóm từ nhạy cảm/y tế: Đang mở rộng qua Google Suggest VN...';
      setResultsLoading(true, `Từ khóa hạn chế Ads — đang tự động mở rộng qua Google Suggest VN cho ${targetLabel}...`);
      res = await apiFetch(endpoint, {
        method: 'POST',
        body: { mode: 'suggest_combo', keywords, depth: 'deep', appendMode, bypassCache, historyMonths, existingItems },
      });
      commitLookupSeedContext(appendMode, keywords);
      applyProjectPayload(res);
      showToast(
        `Từ khóa thuộc diện hạn chế quảng cáo Y tế/Nhạy cảm của Google Ads — đã tự chuyển sang mở rộng ${fmtNum(res.meta?.harvested || 0)} từ khóa qua Google Suggest VN!`,
        'info'
      );
      return;
    }

    commitLookupSeedContext(appendMode, keywords);
    applyProjectPayload(res);
    const spanTxt = formatActualMonthSpanVi(res.keywords || state.keywords, res.meta?.returnedMonths || historyMonths);
    const countTxt = fmtNum(res.meta?.fetched || (res.keywords || []).length);

    if (historyMonths > 12 && !res.meta?.historyMonths) {
      checkOutdatedBackendBanner({ serverVersion: null });
      showToast(
        'Máy chủ Node.js đang chạy bản cũ trong RAM nên chỉ trả về 12 tháng. Hãy bấm nút "⏻ Tắt" góc trên bên phải rồi bật lại!',
        'error'
      );
    } else if (res.meta?.policyRestrictedFallback) {
      showToast(
        `Từ khóa hạn chế quảng cáo Y tế/Nhạy cảm trên Ads — đã tự mở rộng ${countTxt} từ khóa qua Google Suggest VN (${spanTxt})!`,
        'info'
      );
    } else if (res.meta?.dataOrigin === 'history_cache') {
      const origAt = res.meta?.originalFetchedAt ? fmtTimeShortVi(res.meta.originalFetchedAt) : 'gần đây';
      showToast(
        `⚡ Đã có sẵn trong Lịch sử máy (tra lúc ${origAt} • 0 tốn API): ${countTxt} từ khóa cho ${targetLabel} (${spanTxt}). Tích "Gọi mới API" nếu muốn ép tải lại.`,
        'info'
      );
    } else if (res.meta?.dataOrigin === 'api_refreshed_existing') {
      const prevAt = res.meta?.previousHistoryAt ? ` (làm mới bản cũ ${fmtTimeShortVi(res.meta.previousHistoryAt)})` : '';
      showToast(
        `🔄 Đã gọi mới lại từ Google Ads API${prevAt}: ${countTxt} từ khóa cho ${targetLabel} • Volume ${spanTxt}!`,
        'success'
      );
    } else {
      showToast(
        `✅ Gọi mới từ Google Ads API: ${countTxt} từ khóa cho ${targetLabel} • Volume ${spanTxt}!`,
        'success'
      );
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function submitSuggestCombo(opts = {}) {
  const keywords = parseInputKeywordList(document.getElementById('suggestSeeds').value);
  const depth = document.getElementById('suggestDepth').value;
  const appendMode = opts?.forceNoAppend ? false : Boolean(document.getElementById('chkAppendMode')?.checked);
  const bypassCache = Boolean(opts?.forceBypassCache || document.getElementById('chkSuggestBypassCache')?.checked);

  if (keywords.length === 0) {
    flagEmptyInput('suggestSeeds', 'Vui lòng nhập từ khóa gốc trước khi mở rộng Google Suggest.');
    return;
  }

  const btn = document.getElementById('btnRunSuggest');
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Đang mở rộng Google Suggest & đo Volume...';
  setResultsLoading(true, `Đang mở rộng từ khóa ngách Google Suggest & đo Volume (${state.historyMonths} tháng) cho “${keywords[0]}”...`);
  try {
    const endpoint = getDiscoverEndpoint();
    const existingItems = state.workspaceMode === 'quick' && appendMode ? state.keywords : undefined;
    const res = await apiFetch(endpoint, {
      method: 'POST',
      body: { mode: 'suggest_combo', keywords, depth, appendMode, bypassCache, historyMonths: state.historyMonths, existingItems },
    });
    commitLookupSeedContext(appendMode, keywords);
    applyProjectPayload(res);
    if (state.historyMonths > 12 && !res.meta?.historyMonths) {
      checkOutdatedBackendBanner({ serverVersion: null });
      showToast(
        'Máy chủ Node.js đang chạy bản cũ trong RAM nên chỉ trả về 12 tháng. Hãy bấm "⏻ Tắt" rồi bật lại!',
        'error'
      );
    } else if (res.meta?.dataOrigin === 'history_cache') {
      const spanTxt = formatActualMonthSpanVi(res.keywords || state.keywords, res.meta?.returnedMonths || state.historyMonths);
      const harv = fmtNum(res.meta?.harvested || (res.keywords || []).length);
      const origAt = res.meta?.originalFetchedAt ? fmtTimeShortVi(res.meta.originalFetchedAt) : 'gần đây';
      showToast(
        `⚡ Đã có sẵn trong Lịch sử Mở rộng (tra lúc ${origAt} • 0 tốn API): ${harv} từ khóa ngách (${spanTxt}). Tích "Gọi mới API" nếu muốn ép quét mới.`,
        'info'
      );
    } else {
      const spanTxt = formatActualMonthSpanVi(res.keywords || state.keywords, res.meta?.returnedMonths || state.historyMonths);
      const harv = fmtNum(res.meta?.harvested || (res.keywords || []).length);
      const fromApi = Number(res.meta?.fromApi || 0);
      const fromCache = Number(res.meta?.fromCache || 0);
      if (fromApi === 0 && fromCache > 0) {
        showToast(
          `⚡ Mở rộng ${harv} từ khóa ngách (100% Volume có sẵn trong đệm ≤30 ngày • 0 tốn Ads API • ${spanTxt})!`,
          'info'
        );
      } else if (fromApi > 0 && fromCache > 0) {
        showToast(
          `✅ Mở rộng ${harv} từ khóa ngách • Volume ${spanTxt} (Gọi mới Ads API: ${fmtNum(fromApi)} • Đệm sẵn có: ${fmtNum(fromCache)})!`,
          'success'
        );
      } else {
        showToast(
          `✅ Mở rộng ${harv} từ khóa ngách • Gọi mới 100% Volume từ Google Ads API (${spanTxt})!`,
          'success'
        );
      }
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
    btn.disabled = false;
    btn.textContent = orig;
  }
}

function handleCsvUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const buffer = e.target.result;
    let text = '';
    const bytes = new Uint8Array(buffer);
    // Detect UTF-16LE BOM (Google Keyword Planner standard export)
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      text = new TextDecoder('utf-16le').decode(bytes);
    } else {
      text = new TextDecoder('utf-8').decode(bytes);
    }

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const extracted = [];
    let kwColIdx = 0;
    let headerFound = false;

    for (const line of lines) {
      const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
      const lowerCols = cols.map((c) => c.toLowerCase());

      if (!headerFound) {
        const idx = lowerCols.findIndex((c) =>
          ['keyword', 'từ khóa', 'tu khoa', 'keywords', 'query'].includes(c)
        );
        if (idx !== -1) {
          kwColIdx = idx;
          headerFound = true;
          continue;
        }
        // Skip Google Keyword Planner 2-line title metadata
        if (cols.length <= 2 && /keyword stats|plan historical|\d{4}/i.test(line)) {
          continue;
        }
      }

      const candidate = cols[kwColIdx] || cols[0] || '';
      if (candidate && candidate.length <= 80 && !/^keyword$/i.test(candidate)) {
        extracted.push(candidate);
      }
    }

    const unique = Array.from(new Set(extracted));
    state.uploadedCsvKeywords = unique;
    state.uploadedCsvFileName = file.name || '';
    const bulkEl = document.getElementById('bulkTextarea');
    bulkEl.value = unique.join('\n');
    clearFieldError(bulkEl);
    document.getElementById('csvPreviewInfo').textContent = `Đã đọc ${fmtNum(unique.length)} từ khóa từ file "${file.name}"`;
    updateBulkInputCounter();
  };
  reader.readAsArrayBuffer(file);
}

function updateBulkInputCounter() {
  const badge = document.getElementById('bulkInputCountBadge');
  const ta = document.getElementById('bulkTextarea');
  if (!badge || !ta) return;
  const seen = new Set();
  for (const line of ta.value.split(/\r?\n/)) {
    const clean = line.trim().toLowerCase();
    if (clean) seen.add(clean);
  }
  badge.textContent = `${fmtNum(seen.size)} từ`;
}

function onBulkTextareaInput(el) {
  updateBulkInputCounter();
  if (!el || !el.value.trim()) {
    state.uploadedCsvFileName = '';
    const csvInfo = document.getElementById('csvPreviewInfo');
    if (csvInfo) csvInfo.textContent = '';
  }
}

async function submitBulkMetrics(opts = {}) {
  const rawText = document.getElementById('bulkTextarea').value;
  const seenLower = new Set();
  const keywords = [];
  for (const line of rawText.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const lk = clean.toLowerCase();
    if (!seenLower.has(lk)) {
      seenLower.add(lk);
      keywords.push(clean);
    }
  }

  if (keywords.length === 0) {
    flagEmptyInput('bulkTextarea', 'Vui lòng dán danh sách từ khóa hoặc tải lên file CSV.');
    return;
  }

  const bypassCache = Boolean(opts?.forceBypassCache || document.getElementById('chkBypassCache')?.checked);
  const userAppendMode = opts?.forceNoAppend ? false : Boolean(document.getElementById('chkAppendMode')?.checked);
  const btn = document.getElementById('btnRunBulk');
  const progWrap = document.getElementById('bulkMetricsProgressWrap');
  const progText = document.getElementById('bulkMetricsProgressText');
  const progFill = document.getElementById('bulkMetricsProgressFill');
  const orig = btn.textContent;
  btn.disabled = true;

  // Stream in 1,500-keyword chunks for large lists so the table populates after ~2.5s and shows live % progress
  const STREAM_CHUNK = 1500;
  const isMultiChunk = state.workspaceMode === 'quick' && keywords.length > STREAM_CHUNK;
  if (progWrap) progWrap.style.display = isMultiChunk ? 'flex' : 'none';
  if (progFill) progFill.style.width = '5%';

  let totalFromApi = 0;
  let totalFromCache = 0;
  let lastRes = null;

  try {
    const endpoint = getDiscoverEndpoint();
    let accumulatedItems = state.workspaceMode === 'quick' && userAppendMode ? [...state.keywords] : [];
    commitLookupSeedContext(userAppendMode, []);

    if (!isMultiChunk) {
      btn.textContent = `⏳ Đang đo Volume ${fmtNum(keywords.length)} từ khóa...`;
      setResultsLoading(true, `Đang đo Volume lịch sử (${state.historyMonths} tháng) cho ${fmtNum(keywords.length)} từ khóa...`);
      lastRes = await apiFetch(endpoint, {
        method: 'POST',
        body: {
          mode: 'bulk_metrics',
          keywords,
          fileName: state.uploadedCsvFileName || '',
          bypassCache,
          fetchLiveMetrics: true,
          appendMode: userAppendMode,
          historyMonths: state.historyMonths,
          existingItems: accumulatedItems.length > 0 ? accumulatedItems : undefined,
        },
      });
      totalFromApi = Number(lastRes.meta?.fromApi || 0);
      totalFromCache = Number(lastRes.meta?.fromCache || 0);
      applyProjectPayload(lastRes);
    } else {
      const totalChunks = Math.ceil(keywords.length / STREAM_CHUNK);
      for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
        const start = cIdx * STREAM_CHUNK;
        const chunk = keywords.slice(start, start + STREAM_CHUNK);
        const doneCount = Math.min(keywords.length, start + chunk.length);
        const isLast = cIdx === totalChunks - 1;
        const pctBefore = Math.max(6, Math.round((start / keywords.length) * 100));

        btn.textContent = `⏳ Đang đo ${fmtNum(doneCount)}/${fmtNum(keywords.length)} từ...`;
        if (progFill) progFill.style.width = `${pctBefore}%`;
        if (progText) progText.textContent = `Lô ${cIdx + 1}/${totalChunks}: ${fmtNum(start)}/${fmtNum(keywords.length)} từ (${pctBefore}%)...`;
        setResultsLoading(
          cIdx === 0,
          `Đang đo Volume (${state.historyMonths} tháng) — Lô ${cIdx + 1}/${totalChunks} (${fmtNum(doneCount)}/${fmtNum(keywords.length)} từ khóa)...`
        );

        const res = await apiFetch(endpoint, {
          method: 'POST',
          body: {
            mode: 'bulk_metrics',
            keywords: chunk,
            fullInputKeywords: isLast ? keywords : undefined,
            fileName: isLast ? state.uploadedCsvFileName || '' : '',
            bypassCache,
            fetchLiveMetrics: true,
            appendMode: cIdx > 0 || userAppendMode,
            skipHistory: !isLast,
            historyMonths: state.historyMonths,
            existingItems: accumulatedItems.length > 0 ? accumulatedItems : undefined,
          },
        });

        totalFromApi += Number(res.meta?.fromApi || 0);
        totalFromCache += Number(res.meta?.fromCache || 0);
        accumulatedItems = res.keywords || accumulatedItems;
        lastRes = res;

        const pctAfter = Math.round((doneCount / keywords.length) * 100);
        if (progFill) progFill.style.width = `${pctAfter}%`;
        if (progText) progText.textContent = `Đã xong ${fmtNum(doneCount)}/${fmtNum(keywords.length)} từ (${pctAfter}%)`;
        applyProjectPayload(res, cIdx > 0);
      }
    }

    if (lastRes) {
      const spanTxt = formatActualMonthSpanVi(lastRes.keywords || state.keywords, lastRes.meta?.returnedMonths || state.historyMonths);
      const chkCnt = fmtNum(keywords.length);
      if (totalFromApi === 0 && totalFromCache > 0) {
        showToast(
          `⚡ Đã đo ${chkCnt} từ khóa trong Danh sách (100% lấy từ kho đệm ≤30 ngày • 0 tốn Ads API • ${spanTxt})!`,
          'info'
        );
      } else {
        showToast(
          `✅ Đã đo Danh sách ${chkCnt} từ khóa • Volume ${spanTxt} (Ads API mới: ${fmtNum(totalFromApi)} • Đệm sẵn có: ${fmtNum(totalFromCache)})!`,
          'success'
        );
      }
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
    btn.disabled = false;
    btn.textContent = orig;
    setTimeout(() => {
      if (progWrap) progWrap.style.display = 'none';
    }, 1800);
  }
}

function applyProjectPayload(res, preservePage = false) {
  if (res.projects) state.projects = res.projects;
  if (state.workspaceMode === 'project' && res.project) {
    state.activeProject = res.project;
  }
  if (res.history) state.searchHistory = res.history;
  if (res.historyEntry) state.activeHistoryEntry = res.historyEntry;
  if (res.keywords) state.keywords = normalizeProjectClustersClient(res.keywords);
  if (res.meta?.deviceBreakdown !== undefined) {
    state.deviceBreakdown = res.meta.deviceBreakdown;
  } else if (res.historyEntry?.meta?.deviceBreakdown) {
    state.deviceBreakdown = res.historyEntry.meta.deviceBreakdown;
  } else {
    const savedDev = state.keywords.find((k) => k.groupDeviceBreakdown)?.groupDeviceBreakdown;
    state.deviceBreakdown = savedDev || null;
  }
  saveCurrentFeatureSession();
  syncWorkspaceCardsUi();
  renderProjectSidebar();
  updateProjectHeader();
  renderRecentHistoryBar();
  renderAnalysisContextBar();
  updateKpis();
  applyFilters(!preservePage);
}

// Filtering, Sorting, Pagination & View Modes
function quickFilterPageType(pt) {
  const sel = document.getElementById('fltPageType');
  sel.value = sel.value === pt ? '' : pt;
  applyFilters(true);
}

function quickFilterRisingTrend() {
  const sel = document.getElementById('fltTrend');
  if (!sel) return;
  sel.value = sel.value === 'rising' ? '' : 'rising';
  applyFilters(true);
}

function quickFilterRankTier(tier) {
  state.rankTierFilter = state.rankTierFilter === tier ? '' : tier;
  renderSerpRankOverviewBar();
  if (state.workspaceMode === 'project') renderProjectRankStats();
  applyFilters(true);
}

function resetFilters() {
  clearFilterInputsSilently();
  applyFilters(true);
}

function setViewMode(mode) {
  state.viewMode = mode;
  state.currentPage = 1;
  document.getElementById('btnViewFlat').classList.toggle('active', mode === 'flat');
  document.getElementById('btnViewCluster').classList.toggle('active', mode === 'cluster');
  renderTable();
}

function setSort(field) {
  if (state.sortBy === field) {
    state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
  } else {
    state.sortBy = field;
    state.sortDir =
      field === 'keyword' ||
      field === 'ownDomainRank' ||
      field === 'ownDomainUrl' ||
      field === 'listOrder' ||
      field === 'organicAvgPosition'
        ? 'asc'
        : 'desc';
  }
  applyFilters(true);
}

function changePageSize(newSize) {
  const parsed = Number(newSize);
  if (![25, 50, 100, 200].includes(parsed)) return;
  state.pageSize = parsed;
  state.currentPage = 1;
  try {
    window.localStorage?.setItem('kp_page_size', String(parsed));
  } catch {
    // ignore storage quota errors
  }
  const topPs = document.getElementById('topPageSizeSelect');
  if (topPs) topPs.value = String(parsed);
  renderTable();
}

function goToPage(page, shouldScroll = true) {
  const target = Math.max(1, Number(page) || 1);
  state.currentPage = target;
  renderTable();
  if (shouldScroll) {
    const sec = document.getElementById('tableWrapSection');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function onJumpPageKey(event, totalPages) {
  if (event.key !== 'Enter') return;
  const val = Number(event.target.value);
  if (val >= 1 && val <= totalPages) {
    goToPage(val, true);
  }
}

function buildPageNumbers(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages = [1];
  const left = Math.max(2, current - 2);
  const right = Math.min(total - 1, current + 2);
  if (left > 2) pages.push('...');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push('...');
  pages.push(total);
  return pages;
}

function renderPaginationFooter(totalItems, unitLabel) {
  const pagEl = document.getElementById('paginationContainer');
  if (!pagEl) return;
  if (totalItems === 0) {
    pagEl.innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize));
  if (state.currentPage > totalPages) state.currentPage = totalPages;
  const cur = state.currentPage;
  const startIdx = (cur - 1) * state.pageSize + 1;
  const endIdx = Math.min(totalItems, cur * state.pageSize);

  const pageItems = buildPageNumbers(cur, totalPages);
  const pageBtnsHtml = pageItems
    .map((p) => {
      if (p === '...') return '<span class="page-ellipsis">…</span>';
      return `<button class="page-btn ${p === cur ? 'active' : ''}" onclick="goToPage(${p})">${p}</button>`;
    })
    .join('');

  pagEl.innerHTML = `<div class="pagination-bar">
    <div class="pagination-info">
      Hiển thị <b style="color:var(--text)">${fmtNum(startIdx)} – ${fmtNum(endIdx)}</b> trong tổng số <b style="color:var(--text)">${fmtNum(totalItems)}</b> ${esc(unitLabel)}
    </div>

    <div class="page-controls">
      <button class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="goToPage(1)" title="Trang đầu">« Đầu</button>
      <button class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="goToPage(${cur - 1})">‹ Trước</button>
      ${pageBtnsHtml}
      <button class="page-btn" ${cur >= totalPages ? 'disabled' : ''} onclick="goToPage(${cur + 1})">Sau ›</button>
      <button class="page-btn" ${cur >= totalPages ? 'disabled' : ''} onclick="goToPage(${totalPages})" title="Trang cuối">Cuối »</button>
      ${totalPages > 1 ? `<span class="page-jump-wrap">
        Đến trang
        <input class="page-jump-input" type="number" min="1" max="${totalPages}" value="${cur}" onkeydown="onJumpPageKey(event, ${totalPages})" title="Nhập số trang rồi nhấn Enter" />
        / ${fmtNum(totalPages)}
      </span>` : ''}
    </div>

    <div class="page-size-wrap">
      <span>Dòng/trang:</span>
      <select class="page-size-select" onchange="changePageSize(this.value)">
        ${[25, 50, 100, 200]
          .map((sz) => `<option value="${sz}" ${state.pageSize === sz ? 'selected' : ''}>${sz}</option>`)
          .join('')}
      </select>
    </div>
  </div>`;
}

function clearSingleFilter(filterId) {
  if (filterId === 'rankTierFilter') {
    state.rankTierFilter = '';
    renderSerpRankOverviewBar();
    if (state.workspaceMode === 'project') renderProjectRankStats();
    applyFilters(true);
    return;
  }
  const el = document.getElementById(filterId);
  if (el) {
    if (el.type === 'checkbox') el.checked = false;
    else el.value = '';
  }
  applyFilters(true);
}

const RANK_TIER_LABELS = {
  top3: 'KPI Top 1–3',
  top5: 'KPI Top 1–5 (Top 5)',
  top4_5: 'Hạng 4–5 (Nhóm Top 5)',
  top6_10: 'Top 6–10 (Nửa dưới Trang 1)',
  top10: 'KPI Top 1–10 (Trang 1)',
  top4_10: 'Top 4–10 (Trang 1)',
  top11_30: 'Top 11–30 (Trang 2–3)',
  top31_100: 'Top 31–100',
  miss: 'Ngoài Top',
};

function syncSidebarFilterDrawerUi() {
  const box = document.getElementById('sidebarFilterBox');
  if (box) {
    box.classList.toggle('is-collapsed', !state.sidebarFilterExpanded);
  }
}

function toggleSidebarFilterDrawer() {
  state.sidebarFilterExpanded = !state.sidebarFilterExpanded;
  try {
    window.localStorage?.setItem('kp_sidebar_filter_open', state.sidebarFilterExpanded ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  syncSidebarFilterDrawerUi();
}

function renderActiveFilterChips({ incVal, excVal, minVol, pt, intent, trend, seedOnly }) {
  const chipsEl = document.getElementById('activeFilterChips');
  const resetBtn = document.getElementById('btnSidebarResetFilter');
  const activeBadge = document.getElementById('sidebarFilterActiveBadge');
  const chips = [];

  if (state.rankTierFilter && RANK_TIER_LABELS[state.rankTierFilter]) {
    chips.push({ id: 'rankTierFilter', text: `Vị trí: ${RANK_TIER_LABELS[state.rankTierFilter]}` });
  }
  if (seedOnly) chips.push({ id: 'fltSeedOnly', text: 'Chỉ Từ khóa gốc' });
  if (incVal) chips.push({ id: 'fltInclude', text: `Bao gồm: ${incVal}` });
  if (excVal) chips.push({ id: 'fltExclude', text: `Loại trừ: ${excVal}` });
  if (minVol > 0) chips.push({ id: 'fltMinVol', text: `Vol ≥ ${fmtNum(minVol)}` });
  if (pt) chips.push({ id: 'fltPageType', text: PAGE_TYPE_LABELS[pt] || pt });
  if (intent) chips.push({ id: 'fltIntent', text: `Intent: ${INTENT_LABELS[intent] || intent}` });
  if (trend) {
    const tName = trend === 'rising' ? 'Đang tăng' : trend === 'declining' ? 'Đang giảm' : 'Ổn định';
    chips.push({ id: 'fltTrend', text: `Xu hướng: ${tName}` });
  }

  if (resetBtn) {
    resetBtn.style.display = chips.length > 0 ? 'inline-flex' : 'none';
  }
  if (activeBadge) {
    activeBadge.style.display = chips.length > 0 ? 'inline-flex' : 'none';
    activeBadge.textContent = String(chips.length);
  }
  if (chipsEl) {
    chipsEl.innerHTML = chips
      .map(
        (c) =>
          `<span class="filter-chip" onclick="clearSingleFilter('${c.id}')" title="Bấm để gỡ bộ lọc này">${esc(c.text)} ✕</span>`
      )
      .join('');
  }
}

function applyFilters(resetPage = true) {
  if (resetPage) state.currentPage = 1;
  const quickRaw = document.getElementById('inpTableQuickSearch')?.value?.trim() || '';
  const quickOrGroups = quickRaw
    .split(/[,|]+/)
    .map((grp) =>
      grp
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => {
          const noAcc = stripAccentsClient(w);
          return { raw: w, noAcc, hasAcc: w !== noAcc };
        })
    )
    .filter((words) => words.length > 0);

  const incRaw = document.getElementById('fltInclude').value.trim();
  const excRaw = document.getElementById('fltExclude').value.trim();
  const incTokens = incRaw
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const excTokens = excRaw
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const minVol = Number(document.getElementById('fltMinVol').value || 0);
  const pt = document.getElementById('fltPageType').value;
  const intent = document.getElementById('fltIntent').value;
  const trend = document.getElementById('fltTrend').value;
  const seedOnly = Boolean(document.getElementById('fltSeedOnly')?.checked);

  renderActiveFilterChips({ incVal: incRaw, excVal: excRaw, minVol, pt, intent, trend, seedOnly });

  // Highlight active KPI card
  ['Category', 'Product_SKU', 'Blog_Guide'].forEach((k) => {
    const el = document.getElementById(`kpi-${k}`);
    if (el) el.classList.toggle('active-filter', pt === k);
  });
  const risingCard = document.getElementById('kpi-rising');
  if (risingCard) risingCard.classList.toggle('active-filter', trend === 'rising');

  const filtered = state.keywords.filter((item) => {
    if (seedOnly && !isKeywordSeed(item)) return false;
    const rankUrlStr = item.serpData?.ownDomainUrl || '';
    const hay = `${item.keyword} ${item.noAccentKey} ${item.brand || ''} ${item.clusterName || ''} ${rankUrlStr}`.toLowerCase();
    if (quickOrGroups.length > 0) {
      const noAccHay = `${item.noAccentKey || stripAccentsClient(item.keyword)} ${stripAccentsClient(item.brand || '')} ${stripAccentsClient(item.clusterName || '')} ${rankUrlStr.toLowerCase()}`;
      const matchedQuick = quickOrGroups.some((words) =>
        words.every((w) => (w.hasAcc ? hay.includes(w.raw) : noAccHay.includes(w.noAcc)))
      );
      if (!matchedQuick) return false;
    }
    if (incTokens.length > 0 && !incTokens.every((t) => hay.includes(t))) return false;
    if (excTokens.length > 0 && excTokens.some((t) => hay.includes(t))) return false;
    if (minVol > 0 && (item.avgMonthlySearches || 0) < minVol) return false;
    if (pt && item.pageType !== pt) return false;
    if (intent && item.intent !== intent) return false;
    if (trend && item.trendStatus !== trend) return false;
    if (state.rankTierFilter) {
      const r = item.serpData?.ownDomainRank != null ? Number(item.serpData.ownDomainRank) : null;
      if (state.rankTierFilter === 'top3' && !(r != null && r <= 3)) return false;
      if (state.rankTierFilter === 'top5' && !(r != null && r <= 5)) return false;
      if (state.rankTierFilter === 'top4_5' && !(r != null && r >= 4 && r <= 5)) return false;
      if (state.rankTierFilter === 'top6_10' && !(r != null && r >= 6 && r <= 10)) return false;
      if (state.rankTierFilter === 'top10' && !(r != null && r <= 10)) return false;
      if (state.rankTierFilter === 'top4_10' && !(r != null && r >= 4 && r <= 10)) return false;
      if (state.rankTierFilter === 'top11_30' && !(r != null && r >= 11 && r <= 30)) return false;
      if (state.rankTierFilter === 'top31_100' && !(r != null && r >= 31 && r <= 100)) return false;
      if (state.rankTierFilter === 'miss' && !(item.serpData && r == null)) return false;
    }
    return true;
  });

  const dir = state.sortDir === 'asc' ? 1 : -1;
  const field = state.sortBy;
  filtered.sort((a, b) => {
    // Always pin user-searched seed keywords to the top of the list
    const seedA = isKeywordSeed(a);
    const seedB = isKeywordSeed(b);
    if (seedA !== seedB) return seedA ? -1 : 1;

    if (field === 'listOrder') {
      return ((a.listIndex ?? 999999) - (b.listIndex ?? 999999)) * dir;
    }
    if (field === 'ownDomainRank') {
      const ra = a.serpData?.ownDomainRank != null ? Number(a.serpData.ownDomainRank) : 9999;
      const rb = b.serpData?.ownDomainRank != null ? Number(b.serpData.ownDomainRank) : 9999;
      if (ra === rb) return (a.listIndex ?? 0) - (b.listIndex ?? 0);
      return (ra - rb) * dir;
    }
    if (field === 'ownDomainUrl') {
      const ua = cleanSerpTrackingUrl(a.serpData?.ownDomainUrl || '');
      const ub = cleanSerpTrackingUrl(b.serpData?.ownDomainUrl || '');
      if (!ua && !ub) return (a.listIndex ?? 0) - (b.listIndex ?? 0);
      if (!ua) return 1;
      if (!ub) return -1;
      const cmp = ua.localeCompare(ub, 'vi') * dir;
      if (cmp !== 0) return cmp;
      return (Number(a.serpData?.ownDomainRank || 999) - Number(b.serpData?.ownDomainRank || 999));
    }
    if (field === 'keyword' || field === 'clusterName') {
      return String(a[field] || '').localeCompare(String(b[field] || ''), 'vi') * dir;
    }
    if (field === 'gscClicks') {
      const ga = Number(state.projectAnalyticsOverlay?.keywordGscMap?.[String(a.keyword || '').toLowerCase()]?.clicks ?? -1);
      const gb = Number(state.projectAnalyticsOverlay?.keywordGscMap?.[String(b.keyword || '').toLowerCase()]?.clicks ?? -1);
      return (ga - gb) * dir;
    }
    if (field === 'threeMonthChange' || field === 'trendPct') {
      const hasA = a.threeMonthChangeInf || (a.threeMonthChangePct !== null && a.threeMonthChangePct !== undefined);
      const hasB = b.threeMonthChangeInf || (b.threeMonthChangePct !== null && b.threeMonthChangePct !== undefined);
      if (!hasA && !hasB) return 0;
      if (!hasA) return 1;
      if (!hasB) return -1;
      const va = a.threeMonthChangeInf ? 999999 : Number(a.threeMonthChangePct);
      const vb = b.threeMonthChangeInf ? 999999 : Number(b.threeMonthChangePct);
      return (va - vb) * dir;
    }
    if (field === 'yoyChange') {
      const hasA = a.yoyChangeInf || (a.yoyChangePct !== null && a.yoyChangePct !== undefined);
      const hasB = b.yoyChangeInf || (b.yoyChangePct !== null && b.yoyChangePct !== undefined);
      if (!hasA && !hasB) return 0;
      if (!hasA) return 1;
      if (!hasB) return -1;
      const va = a.yoyChangeInf ? 999999 : Number(a.yoyChangePct);
      const vb = b.yoyChangeInf ? 999999 : Number(b.yoyChangePct);
      return (va - vb) * dir;
    }
    if (field === 'gscImpressions' || field === 'organicImprShare') {
      const oa = resolveItemOrganicMetrics(a)?.impressions;
      const ob = resolveItemOrganicMetrics(b)?.impressions;
      const hasA = oa !== null && oa !== undefined;
      const hasB = ob !== null && ob !== undefined;
      if (!hasA && !hasB) return 0;
      if (!hasA) return 1;
      if (!hasB) return -1;
      return (Number(oa) - Number(ob)) * dir;
    }
    if (field === 'organicAvgPosition') {
      const oa = resolveItemOrganicMetrics(a)?.organicAvgPosition;
      const ob = resolveItemOrganicMetrics(b)?.organicAvgPosition;
      const hasA = oa !== null && oa !== undefined && Number(oa) > 0;
      const hasB = ob !== null && ob !== undefined && Number(ob) > 0;
      if (!hasA && !hasB) return 0;
      if (!hasA) return 1;
      if (!hasB) return -1;
      return (Number(oa) - Number(ob)) * dir;
    }
    const va = Number(a[field] ?? -1);
    const vb = Number(b[field] ?? -1);
    return (va - vb) * dir;
  });

  state.filteredKeywords = filtered;
  renderTable();
}

function fmtMonthLabelVi(rawLabelOrObj, style = 'long') {
  if (!rawLabelOrObj) return '';
  if (typeof rawLabelOrObj === 'object') {
    const p = parseMonthYear(rawLabelOrObj);
    if (!p) return String(rawLabelOrObj.label || '');
    if (style === 'compact') return `T${p.monthNum}/${String(p.year).slice(-2)}`;
    if (style === 'short') return `T${p.monthNum}/${p.year}`;
    return `Tháng ${p.monthNum}/${p.year}`;
  }
  return String(rawLabelOrObj).replace(
    /\b(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER|JAN|FEB|MAR|APR|JUN|JUL|AUG|SEP|OCT|NOV|DEC|T(?:1[0-2]|[1-9]))\/(\d{4})\b/gi,
    (_, mCode, yr) => {
      const mNum = MONTH_NAME_MAP[mCode.toUpperCase()];
      if (!mNum) return `${mCode}/${yr}`;
      return style === 'short' ? `T${mNum}/${yr}` : `Tháng ${mNum}/${yr}`;
    }
  );
}

function parseMonthYear(m) {
  let mNum = MONTH_NAME_MAP[String(m.month || '').toUpperCase()] || 0;
  let yr = Number(m.year || 0);
  if ((!mNum || !yr) && m.label) {
    const parts = String(m.label).split('/');
    if (!mNum && parts[0]) mNum = MONTH_NAME_MAP[parts[0].trim().toUpperCase()] || 0;
    if (!yr && parts[1]) yr = Number(parts[1].trim()) || 0;
  }
  if (!mNum || !yr) return null;
  return {
    sortKey: yr * 100 + mNum,
    monthNum: mNum,
    year: yr,
    shortLabel: `T${mNum}`,
    fullLabel: `T${mNum}/${yr}`,
  };
}

function computeNiceAxisMax(rawMax) {
  if (!rawMax || rawMax <= 0) return 100;
  const target = rawMax * 1.24; // headroom for peak bar + flame icon
  const exp = Math.floor(Math.log10(target));
  const base = Math.pow(10, exp);
  const norm = target / base;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const chosen = steps.find((s) => s >= norm) || 10;
  return chosen * base;
}

function fmtAxisCompact(val) {
  if (!val || val <= 0) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return String(Math.round(val));
}

function buildChartThreeMonthDeltaHtml(points, idx, fieldKey = 'totalVal') {
  if (!Array.isArray(points) || idx < 0 || idx >= points.length) return '';
  const curPt = points[idx];
  if (!curPt || !curPt.year || !curPt.monthNum) return '';
  const curAbs = curPt.year * 12 + (curPt.monthNum - 1);
  const basePt = points.find((p) => p.year > 0 && p.monthNum > 0 && p.year * 12 + (p.monthNum - 1) === curAbs - 2);
  if (!basePt) return '';

  const curVal = Number(curPt[fieldKey] || 0);
  const baseVal = Number(basePt[fieldKey] || 0);
  const scopeLbl = fieldKey === 'focusVal' ? 'Biến động 3T' : 'Biến động 3T nhóm từ';

  if (baseVal <= 0) {
    if (curVal > 0) {
      const tip = `${scopeLbl}: ${basePt.fullLabel} (0) → ${curPt.fullLabel} (${fmtNum(curVal)}) = +∞ (tăng từ 0)`;
      return `<span class="growth-pill up" data-tip="${esc(tip)}">↗ +∞</span>`;
    }
    const tip = `${scopeLbl}: ${basePt.fullLabel} (0) → ${curPt.fullLabel} (0) = 0%`;
    return `<span class="growth-pill flat" data-tip="${esc(tip)}">→ 0%</span>`;
  }

  const pct = Math.round(((curVal - baseVal) / baseVal) * 100);
  const pctStr = pct > 0 ? `+${fmtNum(pct)}%` : `${fmtNum(pct)}%`;
  const tip = `${scopeLbl}: ${basePt.fullLabel} (${fmtNum(baseVal)}) → ${curPt.fullLabel} (${fmtNum(curVal)}) = ${pctStr}`;
  if (pct > 0) return `<span class="growth-pill up" data-tip="${esc(tip)}">↗ ${pctStr}</span>`;
  if (pct < 0) return `<span class="growth-pill down" data-tip="${esc(tip)}">↘ ${pctStr}</span>`;
  return `<span class="growth-pill flat" data-tip="${esc(tip)}">→ 0%</span>`;
}

function formatBidRangeVi(lowBid, highBid) {
  const hasLow = lowBid !== null && lowBid !== undefined && Number(lowBid) > 0;
  const hasHigh = highBid !== null && highBid !== undefined && Number(highBid) > 0;
  if (hasLow && hasHigh) return `${fmtNum(lowBid)} – ${fmtNum(highBid)}đ`;
  if (hasLow) return `Từ ${fmtNum(lowBid)}đ`;
  if (hasHigh) return `Đến ${fmtNum(highBid)}đ`;
  return '-';
}

function roundedTopBarPath(x, y, w, h, r = 6) {
  if (h <= 0) return '';
  const rad = Math.min(r, w / 2, h / 2);
  return `M ${x},${y + h} L ${x},${y + rad} Q ${x},${y} ${x + rad},${y} L ${x + w - rad},${y} Q ${x + w},${y} ${x + w},${y + rad} L ${x + w},${y + h} Z`;
}

function hideAnalyticsChartsGrid() {
  const grid = document.getElementById('analyticsChartsGrid');
  const tSec = document.getElementById('trendChartSection');
  const dSec = document.getElementById('deviceChartSection');
  if (grid) {
    grid.style.display = 'none';
    grid.classList.remove('has-device');
  }
  if (tSec) tSec.style.display = 'none';
  if (dSec) dSec.style.display = 'none';
}

function renderDeviceDonutChart() {
  const dSec = document.getElementById('deviceChartSection');
  const grid = document.getElementById('analyticsChartsGrid');
  if (!dSec || !grid) return false;

  const bd = state.deviceBreakdown;
  if (!bd || !bd.total || bd.total <= 0) {
    dSec.style.display = 'none';
    grid.classList.remove('has-device');
    return false;
  }

  const slices = [
    { key: 'mobile', label: 'MOBILE', short: 'MOBILE', val: Number(bd.mobile || 0), pct: Number(bd.mobilePct || 0), color: '#3b82f6' },
    { key: 'desktop', label: 'DESKTOP', short: 'DESKTOP', val: Number(bd.desktop || 0), pct: Number(bd.desktopPct || 0), color: '#10b981' },
    { key: 'tablet', label: 'TABLET', short: 'TABLET', val: Number(bd.tablet || 0), pct: Number(bd.tabletPct || 0), color: '#f59e0b' },
  ];
  if (Number(bd.other || 0) > 0) {
    slices.push({
      key: 'other',
      label: 'OTHER',
      short: 'OTHER',
      val: Number(bd.other || 0),
      pct: Number(bd.otherPct || 0),
      color: '#8b5cf6',
    });
  }

  const dominant = [...slices].sort((a, b) => b.val - a.val)[0] || slices[0];
  const R = 69;
  const C = 2 * Math.PI * R;
  let cumulativeLen = 0;

  const circlesHtml = slices
    .filter((s) => s.val > 0)
    .map((s) => {
      const len = (s.val / bd.total) * C;
      const dashArray = `${Math.max(0, len - 1.2).toFixed(2)} ${C.toFixed(2)}`;
      const dashOffset = (-cumulativeLen).toFixed(2);
      cumulativeLen += len;
      return `<circle
        class="device-donut-seg"
        cx="88"
        cy="88"
        r="${R}"
        stroke="${s.color}"
        stroke-dasharray="${dashArray}"
        stroke-dashoffset="${dashOffset}"
        onmouseenter="hoverDeviceDonutSlice('${s.short}', '${s.pct}%', '${fmtNum(s.val)} lượt', '${s.color}')"
        onmouseleave="resetDeviceDonutCenter()"
      />`;
    })
    .join('');

  const legendHtml = slices
    .map(
      (s) => `<div
        class="device-legend-row"
        onmouseenter="hoverDeviceDonutSlice('${s.short}', '${s.pct}%', '${fmtNum(s.val)} lượt', '${s.color}')"
        onmouseleave="resetDeviceDonutCenter()"
        title="${esc(s.label)}: ${s.pct}% (${fmtNum(s.val)} lượt tìm kiếm tổng hợp)"
      >
        <span style="display:inline-flex;align-items:center;min-width:0;font-weight:600;letter-spacing:0.3px;color:var(--text);">
          <span class="device-dot" style="background:${s.color}"></span>
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(s.label)}</span>
        </span>
        <b style="color:var(--text);font-variant-numeric:tabular-nums;">${s.pct}%</b>
        <span style="font-size:10.5px;color:var(--text-muted);font-variant-numeric:tabular-nums;">${fmtAxisCompact(s.val)}</span>
      </div>`
    )
    .join('');

  state._defaultDonutCenter = {
    pct: `${dominant.pct}%`,
    lbl: dominant.short,
    sub: `${fmtNum(dominant.val)} lượt`,
    color: dominant.color,
  };

  dSec.style.display = 'flex';
  dSec.innerHTML = `
    <div class="device-card-head">
      <div>
        <div class="device-card-title">Tỷ trọng Thiết bị</div>
        <div class="device-card-sub">Phân bổ nhóm từ khóa (Google Search)</div>
      </div>
      <span class="prov-badge prov-raw" data-tip="Dữ liệu gốc aggregateMetrics (DEVICE) trả về trực tiếp từ Google Ads API — 0 tốn thêm request">GỐC API</span>
    </div>

    <div class="device-donut-wrap">
      <svg class="device-donut-svg" viewBox="0 0 176 176" aria-label="Biểu đồ tròn thiết bị">
        <circle cx="88" cy="88" r="${R}" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="17" />
        ${circlesHtml}
      </svg>
      <div class="device-donut-center">
        <div id="devCenterPct" class="device-center-pct" style="color:${dominant.color}">${dominant.pct}%</div>
        <div id="devCenterLbl" class="device-center-lbl">${esc(dominant.short)}</div>
        <div id="devCenterSub" class="device-center-sub">${fmtNum(dominant.val)} lượt</div>
      </div>
    </div>

    <div class="device-legend-list">${legendHtml}</div>
  `;
  grid.classList.add('has-device');
  return true;
}

function hoverDeviceDonutSlice(name, pctStr, countStr, color) {
  const pctEl = document.getElementById('devCenterPct');
  const lblEl = document.getElementById('devCenterLbl');
  const subEl = document.getElementById('devCenterSub');
  if (pctEl) {
    pctEl.textContent = pctStr;
    pctEl.style.color = color || 'var(--text)';
  }
  if (lblEl) lblEl.textContent = name;
  if (subEl) subEl.textContent = countStr;
}

function resetDeviceDonutCenter() {
  const def = state._defaultDonutCenter;
  if (!def) return;
  const pctEl = document.getElementById('devCenterPct');
  const lblEl = document.getElementById('devCenterLbl');
  const subEl = document.getElementById('devCenterSub');
  if (pctEl) {
    pctEl.textContent = def.pct;
    pctEl.style.color = def.color || 'var(--text)';
  }
  if (lblEl) lblEl.textContent = def.lbl;
  if (subEl) subEl.textContent = def.sub;
}

function renderGroupTrendChart() {
  const sec = document.getElementById('trendChartSection');
  const grid = document.getElementById('analyticsChartsGrid');
  if (!sec) return;

  if (['gsc', 'ga4', 'full_funnel', 'ga4_custom', 'youtube'].includes(state.workspaceMode)) {
    hideAnalyticsChartsGrid();
    return;
  }

  const usingSelection = state.selectedSet.size >= 2;
  const sourceList = usingSelection
    ? state.filteredKeywords.filter((k) => state.selectedSet.has(k.keyword))
    : state.filteredKeywords;

  const withMonthly = sourceList.filter((k) => Array.isArray(k.monthly) && k.monthly.length > 0);
  if (withMonthly.length === 0) {
    hideAnalyticsChartsGrid();
    state.trendSeriesCache = null;
    return;
  }

  // Collect chronological 12-month timeline
  const timelineMap = new Map();
  for (const item of withMonthly) {
    for (const m of item.monthly) {
      const parsed = parseMonthYear(m);
      if (parsed && !timelineMap.has(parsed.sortKey)) {
        timelineMap.set(parsed.sortKey, parsed);
      }
    }
  }

  const timeline = Array.from(timelineMap.values())
    .sort((a, b) => a.sortKey - b.sortKey)
    .slice(-48);

  if (timeline.length < 2) {
    hideAnalyticsChartsGrid();
    return;
  }

  // Pick focus keyword (orange comparison line)
  const sortedByVol = [...withMonthly].sort(
    (a, b) => (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0)
  );
  let focusItem =
    withMonthly.find((k) => k.keyword === state.trendFocusKeyword) || sortedByVol[0];
  state.trendFocusKeyword = focusItem.keyword;

  // Aggregate total group volume (deduplicating shared closeVariants buckets) & focus keyword volume per month
  const totalByKey = new Map(timeline.map((t) => [t.sortKey, 0]));
  const focusByKey = new Map(timeline.map((t) => [t.sortKey, 0]));
  const seenChartBuckets = new Set();

  for (const item of withMonthly) {
    const isFocus = item.keyword === focusItem.keyword;
    const bKey = item._volBucketKey || item.closeVariantOf || item.keyword;
    const skipGroupSum = Boolean(bKey && seenChartBuckets.has(bKey));
    if (bKey) seenChartBuckets.add(bKey);

    for (const m of item.monthly) {
      const parsed = parseMonthYear(m);
      if (!parsed || !totalByKey.has(parsed.sortKey)) continue;
      const val = Number(m.searches || 0);
      if (!skipGroupSum) {
        totalByKey.set(parsed.sortKey, totalByKey.get(parsed.sortKey) + val);
      }
      if (isFocus) focusByKey.set(parsed.sortKey, val);
    }
  }

  const points = timeline.map((t) => ({
    ...t,
    totalVal: totalByKey.get(t.sortKey) || 0,
    focusVal: focusByKey.get(t.sortKey) || 0,
  }));

  let peakIdx = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].totalVal >= points[peakIdx].totalVal) peakIdx = i;
  }

  const lastIdx = points.length - 1;
  const lastPt = points[lastIdx];

  state.trendSeriesCache = {
    points,
    focusKeyword: focusItem.keyword,
    groupCount: sourceList.length,
    candidateKeywords: sortedByVol.map((k) => ({
      keyword: k.keyword,
      vol: k.avgMonthlySearches || 0,
      isSeed: isKeywordSeed(k),
    })),
  };

  // Dual Y-Axis geometry
  const W = 960;
  const H = 230;
  const padL = 52;
  const padR = 52;
  const padT = 22;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const y0 = padT + plotH;

  const maxTotalAxis = computeNiceAxisMax(Math.max(...points.map((p) => p.totalVal)));
  const maxFocusAxis = computeNiceAxisMax(Math.max(...points.map((p) => p.focusVal)));

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const gridColor = isLight ? '#e2e8f0' : '#24324f';
  const axisTextColor = isLight ? '#64748b' : '#94a3b8';
  const rightAxisColor = isLight ? '#d97706' : '#f59e0b';
  const barPeakColor = isLight ? '#60a5fa' : '#60a5fa';
  const barBaseColor = isLight ? '#7cb8ff' : '#5294e2';
  const dotFillColor = isLight ? '#ffffff' : '#131c31';

  // 5 horizontal grid ticks (0%, 25%, 50%, 75%, 100%)
  const gridLinesHtml = [0, 0.25, 0.5, 0.75, 1]
    .map((ratio) => {
      const y = Math.round((y0 - ratio * plotH) * 10) / 10;
      const leftVal = fmtAxisCompact(maxTotalAxis * ratio);
      const rightVal = fmtAxisCompact(maxFocusAxis * ratio);
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${gridColor}" stroke-width="1" ${ratio > 0 ? 'stroke-dasharray="3,3"' : ''} />
        <text x="${padL - 10}" y="${y + 4}" text-anchor="end" fill="${axisTextColor}" font-size="11">${leftVal}</text>
        <text x="${W - padR + 10}" y="${y + 4}" text-anchor="start" fill="${rightAxisColor}" font-size="11">${rightVal}</text>
      `;
    })
    .join('');

  const colW = plotW / points.length;
  const isMultiYear = points.length > 14;
  const barW =
    points.length > 30
      ? Math.max(6, colW * 0.64)
      : points.length > 14
        ? Math.max(10, colW * 0.58)
        : Math.min(40, Math.max(20, colW * 0.52));
  const barRadius = points.length > 24 ? 3 : 6;
  const dotRadius = points.length > 24 ? '3' : '4.5';
  const labelEvery = points.length > 30 ? 3 : points.length > 16 ? 2 : 1;

  const barsAndLabels = [];
  const lineCoords = [];

  points.forEach((pt, idx) => {
    const cx = padL + colW * idx + colW / 2;
    const barH = maxTotalAxis > 0 ? (pt.totalVal / maxTotalAxis) * plotH : 0;
    const bx = cx - barW / 2;
    const by = y0 - barH;

    const fy = maxFocusAxis > 0 ? y0 - (pt.focusVal / maxFocusAxis) * plotH : y0;
    lineCoords.push({ cx, fy, pt, idx });

    const flameSvg =
      idx === peakIdx && pt.totalVal > 0
        ? `<g transform="translate(${cx - 7}, ${Math.max(2, by - 19)})">
            <path d="M7 0C7 0 13 4.8 13 9.5C13 12.8 10.3 15.5 7 15.5C3.7 15.5 1 12.8 1 9.5C1 7.2 2.3 5 3.6 3.7C3.4 5.3 4.5 6.5 5.6 6.7C4.8 4.2 7 0 7 0Z" fill="#f97316"/>
            <path d="M7 7.5C7 7.5 9.6 9.6 9.6 11.6C9.6 13.1 8.4 14.2 7 14.2C5.6 14.2 4.4 13.1 4.4 11.6C4.4 10.1 7 7.5 7 7.5Z" fill="#fde047"/>
          </g>`
        : '';

    const showXLabel = idx % labelEvery === 0 || idx === points.length - 1;
    const xLabelStr = isMultiYear ? `${pt.shortLabel}/${String(pt.year).slice(-2)}` : pt.shortLabel;

    barsAndLabels.push(`
      ${barH > 0 ? `<path id="tbar-${idx}" class="trend-bar-rect" d="${roundedTopBarPath(bx, by, barW, barH, barRadius)}" fill="${idx === peakIdx ? barPeakColor : barBaseColor}" opacity="${idx === peakIdx ? '1' : '0.9'}" />` : ''}
      ${flameSvg}
      ${showXLabel ? `<text x="${cx}" y="${y0 + 19}" text-anchor="middle" fill="${axisTextColor}" font-size="${isMultiYear ? '10.5' : '11.5'}" font-weight="${idx === peakIdx ? '700' : '500'}">${xLabelStr}</text>` : ''}
    `);
  });

  const polylinePts = lineCoords.map((c) => `${c.cx.toFixed(1)},${c.fy.toFixed(1)}`).join(' ');
  const dotsHtml = lineCoords
    .map(
      (c) =>
        `<circle id="tdot-${c.idx}" cx="${c.cx.toFixed(1)}" cy="${c.fy.toFixed(1)}" r="${dotRadius}" fill="${dotFillColor}" stroke="#f59e0b" stroke-width="${points.length > 24 ? '2' : '2.5'}" />`
    )
    .join('');

  const hitZonesHtml = lineCoords
    .map((c) => {
      const hx = padL + colW * c.idx;
      return `<rect class="trend-col-hit" x="${hx.toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${plotH + padB}" onmouseenter="hoverTrendMonth(${c.idx}, event)" onmouseleave="leaveTrendMonth()" />`;
    })
    .join('');

  const focusTriggerLabel = `“${focusItem.keyword}” (${fmtNum(focusItem.avgMonthlySearches)})`;
  const hEntry = state.activeHistoryEntry;
  const ctxSourceLabel =
    state.workspaceMode === 'project'
      ? ''
      : hEntry
        ? MODE_SHORT_LABELS[hEntry.mode] || hEntry.mode
        : 'Google Ads';
  const ctxFullTip = hEntry ? MODE_FULL_LABELS[hEntry.mode] || ctxSourceLabel : 'Dữ liệu Google Ads API';
  const originNote =
    hEntry?.meta?.dataOrigin === 'history_cache'
      ? ' • Sẵn trong Lịch sử'
      : hEntry?.meta?.dataOrigin === 'api_live_new'
        ? ' • Mới từ Ads API'
        : hEntry?.meta?.dataOrigin === 'api_refreshed_existing'
          ? ' • Đã làm mới API'
          : '';
  const ctxTimeHtml =
    state.workspaceMode !== 'project' && hEntry?.createdAt
      ? `<span style="font-size:11.5px;font-weight:400;color:var(--text-muted);">• Lúc ${esc(fmtTimeShortVi(hEntry.createdAt))}${esc(originNote)}</span>`
      : '';
  const ctxBadgeHtml = ctxSourceLabel
    ? `<span class="context-mode-pill" style="font-size:11px;font-weight:600;vertical-align:middle;" title="Cơ chế phân tích: ${esc(ctxFullTip)}">${esc(ctxSourceLabel)}</span>${ctxTimeHtml}`
    : '';

  const isCollapsed = Boolean(state.trendCollapsed);
  const collapseBtnText = isCollapsed ? 'Mở biểu đồ' : 'Thu gọn';
  const peakCompactStr = `🔥 Đỉnh ${points[peakIdx].fullLabel}`;
  const devInlineStr =
    state.deviceBreakdown && Number(state.deviceBreakdown.total) > 0
      ? ` • 📱 ${state.deviceBreakdown.mobilePct || 0}% • 💻 ${state.deviceBreakdown.desktopPct || 0}%`
      : '';

  if (grid) {
    grid.style.display = '';
    grid.classList.toggle('is-collapsed', isCollapsed);
  }
  sec.style.display = 'block';
  sec.classList.toggle('is-collapsed', isCollapsed);
  sec.onclick = (e) => {
    if (state.trendCollapsed && !e.target.closest('button')) {
      toggleTrendChartCollapse(e);
    }
  };
  renderDeviceDonutChart();
  sec.innerHTML = `
    <div class="trend-header">
      <div class="trend-header-left">
        <div class="trend-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span>Xu hướng tìm kiếm ${fmtNum(sourceList.length)} từ khóa${usingSelection ? ' đang chọn' : ''} liên quan đến “${esc(focusItem.keyword)}”</span>
          ${ctxBadgeHtml}
          <span class="trend-collapsed-summary">${esc(peakCompactStr)}${esc(devInlineStr)}</span>
        </div>
        <div class="trend-legend">
          <span class="legend-item"><span class="legend-dot-blue"></span>Tổng lượt tìm</span>
          <span class="legend-item">
            <span class="legend-line-orange"></span>
            Lượt tìm
            <div class="trend-focus-dropdown" id="trendFocusDropdown">
              <button type="button" class="trend-focus-trigger" onclick="toggleTrendFocusMenu(event)" title="Đổi từ khóa đối chiếu đường màu cam">
                <span class="trend-focus-trigger-text">${esc(focusTriggerLabel)}</span>
                <span class="trend-focus-chevron">▾</span>
              </button>
              <div class="trend-focus-menu" onclick="event.stopPropagation()">
                <div class="trend-focus-search-wrap">
                  <input type="text" id="trendFocusSearchInput" class="trend-focus-search" placeholder="Gõ để lọc nhanh từ khóa..." oninput="filterTrendFocusOptions(this.value)" onkeydown="onTrendFocusSearchKey(event)" />
                </div>
                <div class="trend-focus-list" id="trendFocusList"></div>
              </div>
            </div>
          </span>
          <span class="legend-item" style="color:var(--warn-text);font-weight:600;">
            🔥 Cao nhất ${isMultiYear ? points[peakIdx].fullLabel : points[peakIdx].shortLabel} (${points[0].fullLabel} – ${lastPt.fullLabel} • ${points.length} tháng)
          </span>
        </div>
      </div>

      <div class="trend-header-right">
        <div class="trend-metrics">
          <div class="trend-metric-block">
            <div class="trend-metric-label" id="tmTotalLabel">${esc(lastPt.fullLabel)} • Tổng lượt tìm</div>
            <div class="trend-metric-row">
              <span class="trend-collapsed-month-lbl">${esc(lastPt.fullLabel)}:</span>
              <span class="trend-metric-num" id="tmTotalVal">${fmtNum(lastPt.totalVal)}</span>
              <span id="tmTotalGrowth">${buildChartThreeMonthDeltaHtml(points, lastIdx, 'totalVal')}</span>
            </div>
          </div>

          <div class="trend-metric-block trend-focus-metric-block">
            <div class="trend-metric-label" id="tmFocusLabel">${esc(focusItem.keyword)}</div>
            <div class="trend-metric-row">
              <span class="trend-metric-num orange" id="tmFocusVal">${fmtNum(lastPt.focusVal)}</span>
              <span id="tmFocusGrowth">${buildChartThreeMonthDeltaHtml(points, lastIdx, 'focusVal')}</span>
            </div>
          </div>
        </div>

        <button type="button" class="collapse-toggle-btn trend-collapse-btn ${isCollapsed ? 'is-collapsed' : ''}" id="btnToggleTrendCollapse" onclick="toggleTrendChartCollapse(event)" title="Thu gọn / Mở rộng biểu đồ xu hướng để ưu tiên không gian xem bảng từ khóa">
          <svg class="collapse-lead-icon" viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="20" x2="18" y2="10"></line>
            <line x1="12" y1="20" x2="12" y2="4"></line>
            <line x1="6" y1="20" x2="6" y2="14"></line>
          </svg>
          <span id="lblToggleTrendCollapse">${collapseBtnText}</span>
          <span class="collapse-chevron-badge" aria-hidden="true">
            <svg class="trend-collapse-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="17 11 12 6 7 11"></polyline>
              <polyline points="17 18 12 13 7 18"></polyline>
            </svg>
          </span>
        </button>
      </div>
    </div>

    <div class="trend-svg-wrap" id="trendSvgWrap">
      <svg class="trend-svg" viewBox="0 0 ${W} ${H}">
        ${gridLinesHtml}
        ${barsAndLabels.join('')}
        <polyline points="${polylinePts}" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        ${dotsHtml}
        ${hitZonesHtml}
      </svg>
      <div id="trendTooltip" class="trend-tooltip"></div>
    </div>
  `;
}

function toggleTrendChartCollapse(event) {
  event?.stopPropagation();
  state.trendCollapsed = !state.trendCollapsed;
  try {
    window.localStorage?.setItem('kp_trend_collapsed', state.trendCollapsed ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  const grid = document.getElementById('analyticsChartsGrid');
  const sec = document.getElementById('trendChartSection');
  const btn = document.getElementById('btnToggleTrendCollapse');
  const lbl = document.getElementById('lblToggleTrendCollapse');
  if (grid) grid.classList.toggle('is-collapsed', state.trendCollapsed);
  if (sec) sec.classList.toggle('is-collapsed', state.trendCollapsed);
  if (btn) btn.classList.toggle('is-collapsed', state.trendCollapsed);
  if (lbl) lbl.textContent = state.trendCollapsed ? 'Mở biểu đồ' : 'Thu gọn';
  if (state.trendCollapsed) {
    document.getElementById('trendFocusDropdown')?.classList.remove('open');
  }
}

function renderTrendFocusList(query = '') {
  const listEl = document.getElementById('trendFocusList');
  const cache = state.trendSeriesCache;
  if (!listEl || !cache?.candidateKeywords) return;

  const q = String(query || '').trim().toLowerCase();
  const candidates = cache.candidateKeywords;
  // Always pin seed keywords first, then order by volume
  const sorted = [...candidates].sort((a, b) => {
    if (a.isSeed !== b.isSeed) return a.isSeed ? -1 : 1;
    return b.vol - a.vol;
  });
  const matches = (q ? sorted.filter((c) => c.keyword.toLowerCase().includes(q)) : sorted).slice(0, 80);

  if (matches.length === 0) {
    listEl.innerHTML = '<div style="padding:10px;font-size:12px;color:var(--text-muted);text-align:center;">Không tìm thấy từ khóa phù hợp</div>';
    return;
  }

  listEl.innerHTML = matches
    .map((c) => {
      const isAct = c.keyword === cache.focusKeyword;
      const enc = encodeURIComponent(c.keyword);
      return `<button type="button" class="trend-focus-option ${isAct ? 'active' : ''}" data-kw="${enc}" onclick="selectTrendFocusOption('${enc}')">
        <span class="trend-focus-opt-kw">“${esc(c.keyword)}”${c.isSeed ? ' ★' : ''}</span>
        <span class="trend-focus-opt-vol">${fmtNum(c.vol)}</span>
      </button>`;
    })
    .join('');
}

function toggleTrendFocusMenu(event) {
  if (event) event.stopPropagation();
  const wrap = document.getElementById('trendFocusDropdown');
  if (!wrap) return;
  const willOpen = !wrap.classList.contains('open');
  if (!willOpen) {
    wrap.classList.remove('open');
    return;
  }
  wrap.classList.add('open');
  const input = document.getElementById('trendFocusSearchInput');
  if (input) input.value = '';
  renderTrendFocusList('');
  setTimeout(() => {
    input?.focus();
    const activeEl = wrap.querySelector('.trend-focus-option.active');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, 10);
}

function filterTrendFocusOptions(val) {
  renderTrendFocusList(val);
}

function onTrendFocusSearchKey(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    document.getElementById('trendFocusDropdown')?.classList.remove('open');
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const firstBtn = document.querySelector('#trendFocusList .trend-focus-option');
    if (firstBtn?.dataset?.kw) {
      selectTrendFocusOption(firstBtn.dataset.kw);
    }
  }
}

function selectTrendFocusOption(encodedKw) {
  const kw = decodeURIComponent(encodedKw);
  document.getElementById('trendFocusDropdown')?.classList.remove('open');
  changeTrendFocusKeyword(kw);
}

function changeTrendFocusKeyword(kw) {
  state.trendFocusKeyword = kw;
  renderGroupTrendChart();
}

function hoverTrendMonth(idx) {
  const cache = state.trendSeriesCache;
  if (!cache || !cache.points[idx]) return;
  const pt = cache.points[idx];

  // Update top-right KPI blocks dynamically to hovered month
  const lblTot = document.getElementById('tmTotalLabel');
  const valTot = document.getElementById('tmTotalVal');
  const grwTot = document.getElementById('tmTotalGrowth');
  const lblFoc = document.getElementById('tmFocusLabel');
  const valFoc = document.getElementById('tmFocusVal');
  const grwFoc = document.getElementById('tmFocusGrowth');

  if (lblTot) lblTot.textContent = `${pt.fullLabel} • Tổng lượt tìm`;
  if (valTot) valTot.textContent = fmtNum(pt.totalVal);
  if (grwTot) grwTot.innerHTML = buildChartThreeMonthDeltaHtml(cache.points, idx, 'totalVal');
  if (lblFoc) lblFoc.textContent = `${pt.fullLabel} • ${cache.focusKeyword}`;
  if (valFoc) valFoc.textContent = fmtNum(pt.focusVal);
  if (grwFoc) grwFoc.innerHTML = buildChartThreeMonthDeltaHtml(cache.points, idx, 'focusVal');

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const baseFill = isLight ? '#7cb8ff' : '#5294e2';
  const hoverFill = isLight ? '#3b82f6' : '#93c5fd';

  const normalDotR = cache.points.length > 24 ? '3' : '4.5';
  cache.points.forEach((_, i) => {
    const b = document.getElementById(`tbar-${i}`);
    const d = document.getElementById(`tdot-${i}`);
    if (b) b.setAttribute('fill', i === idx ? hoverFill : baseFill);
    if (d) d.setAttribute('r', i === idx ? '6' : normalDotR);
  });

  // Position floating tooltip
  const tip = document.getElementById('trendTooltip');
  const wrap = document.getElementById('trendSvgWrap');
  if (tip && wrap) {
    const share = pt.totalVal > 0 ? ((pt.focusVal / pt.totalVal) * 100).toFixed(1) : '0.0';
    tip.innerHTML = `
      <div style="font-weight:700;color:var(--pt-cat-text);margin-bottom:4px;">Tháng ${esc(pt.fullLabel)}</div>
      <div style="display:flex;justify-content:space-between;gap:14px;">
        <span>Tổng (${fmtNum(cache.groupCount)} từ):</span>
        <b>${fmtNum(pt.totalVal)}</b>
      </div>
      <div style="display:flex;justify-content:space-between;gap:14px;color:var(--warn-text);margin-top:2px;">
        <span>“${esc(cache.focusKeyword)}”:</span>
        <b>${fmtNum(pt.focusVal)} (${share}%)</b>
      </div>
    `;
    tip.style.display = 'block';
    const pctLeft = ((idx + 0.5) / cache.points.length) * 100;
    tip.style.top = '10px';
    if (pctLeft > 70) {
      tip.style.left = 'auto';
      tip.style.right = `${Math.max(6, 100 - pctLeft)}%`;
    } else {
      tip.style.right = 'auto';
      tip.style.left = `${Math.max(4, pctLeft - 6)}%`;
    }
  }
}

function leaveTrendMonth() {
  const cache = state.trendSeriesCache;
  if (!cache || cache.points.length === 0) return;
  const lastIdx = cache.points.length - 1;
  const lastPt = cache.points[lastIdx];

  const lblTot = document.getElementById('tmTotalLabel');
  const valTot = document.getElementById('tmTotalVal');
  const grwTot = document.getElementById('tmTotalGrowth');
  const lblFoc = document.getElementById('tmFocusLabel');
  const valFoc = document.getElementById('tmFocusVal');
  const grwFoc = document.getElementById('tmFocusGrowth');

  if (lblTot) lblTot.textContent = `${lastPt.fullLabel} • Tổng lượt tìm`;
  if (valTot) valTot.textContent = fmtNum(lastPt.totalVal);
  if (grwTot) grwTot.innerHTML = buildChartThreeMonthDeltaHtml(cache.points, lastIdx, 'totalVal');
  if (lblFoc) lblFoc.textContent = cache.focusKeyword;
  if (valFoc) valFoc.textContent = fmtNum(lastPt.focusVal);
  if (grwFoc) grwFoc.innerHTML = buildChartThreeMonthDeltaHtml(cache.points, lastIdx, 'focusVal');

  let peakIdx = 0;
  for (let i = 1; i < cache.points.length; i++) {
    if (cache.points[i].totalVal >= cache.points[peakIdx].totalVal) peakIdx = i;
  }
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const baseFill = isLight ? '#7cb8ff' : '#5294e2';
  const normalDotR = cache.points.length > 24 ? '3' : '4.5';
  cache.points.forEach((_, i) => {
    const b = document.getElementById(`tbar-${i}`);
    const d = document.getElementById(`tdot-${i}`);
    if (b) b.setAttribute('fill', i === peakIdx ? '#60a5fa' : baseFill);
    if (d) d.setAttribute('r', normalDotR);
  });

  const tip = document.getElementById('trendTooltip');
  if (tip) tip.style.display = 'none';
}

function buildVolumeStaleBadgeHtml(item, verbose = false) {
  if (!item || item.avgMonthlySearches == null || !item.metricsFromArchive) return '';
  const ts = Number(item.metricsArchivedAt || 0);
  const srcName = item.metricsArchiveSource === 'project' ? 'Dự án đã lưu' : 'Lịch sử tra cứu';
  let dateStr = '';
  let ageNote = `lấy từ ${srcName} (quá hạn đệm 30 ngày)`;
  if (ts > 0) {
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    dateStr = `${dd}/${mm}/${yyyy}`;
    const daysAgo = Math.max(1, Math.floor((Date.now() - ts) / 86_400_000));
    ageNote = `lấy từ ${srcName} ngày ${dateStr} (~${daysAgo} ngày trước)`;
  }
  const tip = `Dữ liệu Volume cũ (${ageNote}) — Tích chọn "Đo kèm Volume Google Ads" khi Check Rank nếu muốn cập nhật số liệu tháng mới nhất.`;
  const label = verbose && dateStr ? `Dữ liệu cũ (${dateStr})` : 'Cũ';
  return `<span class="vol-stale-badge" data-tip="${esc(tip)}">${esc(label)}</span>`;
}

function formatDeltaPillHtml(pctVal, isInf, tipText = '', emptyTip = '') {
  const tipAttr = tipText ? ` data-tip="${esc(tipText)}"` : emptyTip ? ` data-tip="${esc(emptyTip)}"` : '';
  if (isInf) {
    return `<span class="kp-delta-pill is-inf"${tipAttr}>+∞</span>`;
  }
  if (pctVal === null || pctVal === undefined || !Number.isFinite(Number(pctVal))) {
    return `<span style="color:var(--text-muted);font-size:12px;"${tipAttr}>-</span>`;
  }
  const n = Math.round(Number(pctVal));
  if (n > 0) {
    return `<span class="kp-delta-pill is-up"${tipAttr}>+${fmtNum(n)}%</span>`;
  }
  if (n < 0) {
    return `<span class="kp-delta-pill is-down"${tipAttr}>${fmtNum(n)}%</span>`;
  }
  return `<span class="kp-delta-pill is-flat"${tipAttr}>0%</span>`;
}

function buildItemThreeMonthTooltip(item) {
  if (!item) return '';
  const baseLbl = item.threeMonthBaseLabel || '';
  const latestLbl = item.latestMonthLabel || '';
  if (!baseLbl || !latestLbl) {
    return 'Thay đổi trong 3 tháng (chuẩn Google Keyword Planner): So sánh tháng chốt sổ mới nhất với tháng cách đó 2 tháng';
  }
  const baseVal = item.threeMonthBaseSearches != null ? fmtNum(item.threeMonthBaseSearches) : '?';
  const latestVal = item.latestMonthSearches != null ? fmtNum(item.latestMonthSearches) : '?';
  const deltaStr = item.threeMonthChangeInf
    ? '+∞ (tăng từ 0)'
    : item.threeMonthChangePct != null
      ? `${item.threeMonthChangePct > 0 ? '+' : ''}${fmtNum(item.threeMonthChangePct)}%`
      : '-';
  return `Thay đổi trong 3 tháng: ${baseLbl} (${baseVal}) → ${latestLbl} (${latestVal}) = ${deltaStr}`;
}

function buildItemYoyTooltip(item) {
  if (!item) return '';
  const yoyLbl = item.yoyBaseLabel || '';
  const latestLbl = item.latestMonthLabel || '';
  if (item.yoyChangeInf || (item.yoyChangePct !== null && item.yoyChangePct !== undefined)) {
    const baseVal = item.yoyBaseSearches != null ? fmtNum(item.yoyBaseSearches) : '?';
    const latestVal = item.latestMonthSearches != null ? fmtNum(item.latestMonthSearches) : '?';
    const deltaStr = item.yoyChangeInf
      ? '+∞ (tăng từ 0)'
      : `${item.yoyChangePct > 0 ? '+' : ''}${fmtNum(item.yoyChangePct)}%`;
    return `Thay đổi cùng kỳ năm trước (YoY): ${yoyLbl || 'Cùng kỳ năm trước'} (${baseVal}) → ${latestLbl || 'Tháng mới nhất'} (${latestVal}) = ${deltaStr}`;
  }
  return 'Chưa có mốc tháng thứ 13 cùng kỳ năm trước trong bản ghi cũ này — Tích "Gọi mới API" (hoặc chọn chuỗi 24 tháng) để lấy Cùng kỳ (YoY)';
}

function formatRawDeltaExportValue(pctVal, isInf) {
  if (isInf) return '+∞';
  if (pctVal === null || pctVal === undefined || !Number.isFinite(Number(pctVal))) return '';
  return Math.round(Number(pctVal));
}

function renderSparkline(monthly = [], item = null, showInlineDelta = true) {
  if (!monthly || monthly.length === 0) {
    return '<span style="color:var(--text-muted);font-size:11.5px;">Chưa có chuỗi tháng</span>';
  }
  const maxVal = Math.max(1, ...monthly.map((m) => Number(m.searches || 0)));
  const bw = monthly.length > 26 ? '2.5px' : monthly.length > 14 ? '3.5px' : '5px';
  const gap = monthly.length > 20 ? '1px' : '2px';
  const barsHtml = monthly
    .map((m) => {
      const val = Number(m.searches || 0);
      const h = Math.max(2, Math.round((val / maxVal) * 22));
      const isPeak = val === maxVal && val > 0;
      return `<span class="spark-bar ${isPeak ? 'peak' : ''}" style="width:${bw};height:${h}px" data-tip="${esc(fmtMonthLabelVi(m, 'long'))}: ${fmtNum(val)} lượt tìm"></span>`;
    })
    .join('');

  if (!showInlineDelta) {
    return `<div class="spark-wrap"><div class="spark-bars" style="gap:${gap}">${barsHtml}</div></div>`;
  }

  const inlinePill = formatDeltaPillHtml(
    item?.threeMonthChangePct,
    item?.threeMonthChangeInf,
    buildItemThreeMonthTooltip(item)
  );
  return `<div class="spark-wrap"><div class="spark-bars" style="gap:${gap}">${barsHtml}</div>${inlinePill}</div>`;
}

const SERP_TRACKING_PARAM_SET = new Set([
  'srsltid',
  'gclid',
  'gclsrc',
  'dclid',
  'wbraid',
  'gbraid',
  'fbclid',
  'igshid',
  'msclkid',
  'twclid',
  'ttclid',
  'yclid',
  'li_fat_id',
  'mc_cid',
  'mc_eid',
  '_gl',
  '_ga',
  '_gac',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'spm',
  'scm',
  'ved',
  'ei',
  'oq',
  'gs_lcp',
  'sclient',
  'usg',
]);

function cleanSerpTrackingUrl(rawUrl = '') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    const keysToDelete = [];
    for (const key of u.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (
        SERP_TRACKING_PARAM_SET.has(lower) ||
        lower.startsWith('utm_') ||
        lower.startsWith('gad_') ||
        lower.startsWith('hsa_')
      ) {
        keysToDelete.push(key);
      }
    }
    for (const k of keysToDelete) {
      u.searchParams.delete(k);
    }
    if (u.hash && (u.hash === '#' || u.hash.startsWith('#:~:'))) {
      u.hash = '';
    }
    return u.toString();
  } catch {
    return trimmed
      .replace(
        /([?&])(srsltid|gclid|gclsrc|dclid|wbraid|gbraid|fbclid|igshid|msclkid|twclid|ttclid|yclid|li_fat_id|mc_cid|mc_eid|_gl|_ga|_gac|_hsenc|_hsmi|mkt_tok|spm|scm|utm_[a-z0-9_]+|gad_[a-z0-9_]+|hsa_[a-z0-9_]+)=[^&#]*/gi,
        '$1'
      )
      .replace(/\?&+/g, '?')
      .replace(/&&+/g, '&')
      .replace(/[?&](?=#|$)/g, '')
      .replace(/#:~:[^]*$/, '');
  }
}

function normalizeCanonicalUrlKey(rawUrl = '') {
  return cleanSerpTrackingUrl(rawUrl).replace(/#.*$/, '').replace(/\/$/, '').toLowerCase();
}

function formatReadableUrlParts(cleanUrl = '') {
  const noProto = String(cleanUrl || '').replace(/^https?:\/\/(www\.)?/i, '');
  const slashIdx = noProto.indexOf('/');
  const hostPart = slashIdx > 0 ? noProto.slice(0, slashIdx) : noProto;
  let pathPart = slashIdx > 0 ? noProto.slice(slashIdx) : '/';
  try {
    pathPart = decodeURIComponent(pathPart);
  } catch {
    // keep raw pathPart if malformed percent sequence
  }
  return { hostPart, pathPart };
}

function buildProjUrlGa4TelemetryHtml(cleanUrl) {
  if (state.workspaceMode !== 'project' || !cleanUrl || !state.projectAnalyticsOverlay?.urlPerfMap) {
    return '';
  }
  const pk = normalizeProjectCanonicalPathClient(cleanUrl);
  const perf = pk ? state.projectAnalyticsOverlay.urlPerfMap[pk] : null;
  if (!perf || perf.ga4Sessions == null) return '';
  const kePart =
    Number(perf.conversions || 0) > 0
      ? ` • 🏆 <b style="color:var(--ok-text)">${fmtNum(perf.conversions)} Key Events</b>`
      : '';
  return `<div class="proj-url-ga4-telemetry" data-tip="Số liệu thực tế của URL này trên Google Analytics 4 (Organic Search)">📊 GA4: <b>${fmtNum(perf.ga4Sessions)}</b> phiên • ER <b>${perf.engagementRate}%</b>${kePart}</div>`;
}

function buildRankAndUrlCells(item, encodedKw) {
  if (!item.serpData) {
    // In Saved Project mode, if live SERP hasn't been checked yet, show actual GSC Position & URL + GA4 telemetry if available!
    if (state.workspaceMode === 'project' && state.projectAnalyticsOverlay?.keywordGscMap) {
      const gscHit = state.projectAnalyticsOverlay.keywordGscMap[String(item.keyword || '').toLowerCase()];
      if (gscHit?.topPage) {
        const cleanGscUrl = cleanSerpTrackingUrl(gscHit.topPage);
        const { hostPart, pathPart } = formatReadableUrlParts(cleanGscUrl);
        const encGscUrl = encodeURIComponent(cleanGscUrl);
        const posNum = Math.round(Number(gscHit.position || 0) * 10) / 10;
        const tierCls =
          posNum <= 3.5 ? 'tier-top3' : posNum <= 5.5 ? 'tier-top5' : posNum <= 10.5 ? 'tier-top10' : posNum <= 30 ? 'tier-page23' : 'tier-deep';
        return {
          posTdHtml: `<td class="col-rank-pos" onclick="openKeywordDetail('${encodedKw}')">
            <div class="rank-pos-badge ${tierCls}" data-tip="Vị trí trung bình #${posNum} từ Google Search Console API (28 ngày gần nhất)">
              <span class="rank-pos-num">#${posNum}</span>
              <span class="rank-pos-page">GSC TB</span>
            </div>
          </td>`,
          urlTdHtml: `<td class="col-rank-url" onclick="openKeywordDetail('${encodedKw}')">
            <div class="rank-url-box">
              <div class="rank-url-main-row">
                <a class="rank-url-link" href="${esc(cleanGscUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="URL nhận Clicks/Impressions trên Google Search Console: ${esc(cleanGscUrl)}">
                  <span class="rank-url-host">${esc(hostPart)}</span><span class="rank-url-path">${esc(pathPart)}</span>
                  <span class="rank-url-ext">↗</span>
                </a>
                <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyRankUrl(event, '${encGscUrl}', this)" title="Sao chép URL chuẩn">${ICON_COPY_SVG}</button>
              </div>
              ${buildProjUrlGa4TelemetryHtml(cleanGscUrl)}
            </div>
          </td>`,
        };
      }
    }
    return {
      posTdHtml: `<td class="col-rank-pos"><span style="color:var(--text-muted);font-size:12px;">-</span></td>`,
      urlTdHtml: `<td class="col-rank-url"><span style="color:var(--text-muted);font-size:12px;">-</span></td>`,
    };
  }

  const sd = item.serpData;
  const provTag = sd.provider === 'serper' ? 'Serper.dev' : 'DataForSEO';
  const depthChecked = sd.checkedDepth || 100;
  const pool = sd.rankedPool || sd.topResults || [];

  let posInner = '';
  let urlInner = '';

  if (sd.ownDomainRank != null) {
    const r = Number(sd.ownDomainRank);
    const pageNum = Math.max(1, Math.ceil(r / 10));
    const tierCls =
      r <= 3 ? 'tier-top3' : r <= 5 ? 'tier-top5' : r <= 10 ? 'tier-top10' : r <= 30 ? 'tier-page23' : 'tier-deep';
    const crown = r <= 3 ? '🏆 ' : '';
    posInner = `
      <div class="rank-pos-badge ${tierCls}" data-tip="Vị trí #${r} (Trang ${pageNum}) trên Google Việt Nam • Nguồn: ${provTag}">
        <span class="rank-pos-num">${crown}#${r}</span>
        <span class="rank-pos-page">Trang ${pageNum}</span>
      </div>`;

    const cleanOwnUrl = cleanSerpTrackingUrl(sd.ownDomainUrl || '');
    if (cleanOwnUrl) {
      const ownCanonicalKey = normalizeCanonicalUrlKey(cleanOwnUrl);
      const ownHit =
        pool.find((h) => normalizeCanonicalUrlKey(h.url) === ownCanonicalKey) ||
        pool.find((h) => Number(h.position) === r);
      const ownTitle = ownHit?.title || '';

      const seenExtraKeys = new Set([ownCanonicalKey]);
      const extraHits = [];
      if (sd.checkedDomain) {
        for (const h of pool) {
          if (!h.url || !h.domain) continue;
          if (!(h.domain === sd.checkedDomain || h.domain.endsWith('.' + sd.checkedDomain))) continue;
          const hKey = normalizeCanonicalUrlKey(h.url);
          if (!hKey || seenExtraKeys.has(hKey)) continue;
          seenExtraKeys.add(hKey);
          extraHits.push({ ...h, cleanUrl: cleanSerpTrackingUrl(h.url) });
        }
      }

      const { hostPart, pathPart } = formatReadableUrlParts(cleanOwnUrl);
      const encodedFullUrl = encodeURIComponent(cleanOwnUrl);

      const multiUrlBadge =
        extraHits.length > 0
          ? `<span class="rank-multi-url-pill" data-tip="Phát hiện thêm URL khác cùng website trong Top 100: #${extraHits[0].position} — ${esc(extraHits[0].cleanUrl)}">+${extraHits.length} URL (#${extraHits[0].position})</span>`
          : '';

      urlInner = `
        <div class="rank-url-box">
          <div class="rank-url-main-row">
            <a class="rank-url-link" href="${esc(cleanOwnUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Mở URL đang lên Top: ${esc(cleanOwnUrl)}">
              <span class="rank-url-host">${esc(hostPart)}</span><span class="rank-url-path">${esc(pathPart)}</span>
              <span class="rank-url-ext">↗</span>
            </a>
            <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyRankUrl(event, '${encodedFullUrl}', this)" title="Sao chép URL chuẩn">${ICON_COPY_SVG}</button>
            ${multiUrlBadge}
          </div>
          ${ownTitle ? `<div class="rank-url-title" title="Tiêu đề trang trên Google: ${esc(ownTitle)}">${esc(ownTitle)}</div>` : ''}
          ${buildProjUrlGa4TelemetryHtml(cleanOwnUrl)}
        </div>`;
    } else {
      urlInner = `<span style="color:var(--text-muted);font-size:12px;">-</span>`;
    }
  } else if (sd.checkedDomain) {
    posInner = `
      <div class="rank-pos-badge tier-miss" data-tip="Chưa thấy ${esc(sd.checkedDomain)} trong Top ${depthChecked} Google VN (${provTag})">
        <span class="rank-pos-num">&gt; ${depthChecked}</span>
      </div>`;
    const top1 = sd.topResults?.[0];
    urlInner = `
      <div class="rank-url-miss-wrap" title="Bấm để xem chi tiết 10 đối thủ đang đứng Top 10 Google">
        <span class="rank-url-miss-text">Chưa có URL trong Top ${depthChecked}</span>
        ${top1?.domain ? `<span class="rank-url-top1-hint">• Top #1: ${esc(top1.domain)}</span>` : ''}
      </div>`;
  } else {
    const domLabel = PAGE_TYPE_LABELS[sd.dominantPageType] || sd.dominantPageType;
    const top1 = sd.topResults?.[0];
    const cleanTop1Url = cleanSerpTrackingUrl(top1?.url || '');
    posInner = `
      <div class="rank-pos-badge tier-neutral" data-tip="Đã quét cấu trúc SERP Top 10 (${provTag})">
        <span class="rank-pos-num">Top 10</span>
      </div>`;
    urlInner = cleanTop1Url
      ? `<div class="rank-url-box">
          <div class="rank-url-main-row">
            <a class="rank-url-link" href="${esc(cleanTop1Url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${esc(cleanTop1Url)}">
              <span class="rank-url-host">#1: </span><span class="rank-url-path">${esc(top1.domain || cleanTop1Url)}</span>
              <span class="rank-url-ext">↗</span>
            </a>
          </div>
          <div class="rank-url-title">Đa số Top 10: ${esc(domLabel)}</div>
        </div>`
      : `<span style="font-size:12px;color:var(--text-secondary)">Đa số Top 10: ${esc(domLabel)}</span>`;
  }

  return {
    posTdHtml: `<td class="col-rank-pos" onclick="openKeywordDetail('${encodedKw}')" title="Bấm để xem chi tiết Top 10 đối thủ &amp; lịch sử tìm kiếm">${posInner}</td>`,
    urlTdHtml: `<td class="col-rank-url" onclick="openKeywordDetail('${encodedKw}')">${urlInner}</td>`,
  };
}

function renderTable() {
  const container = document.getElementById('tableContainer');
  const pagEl = document.getElementById('paginationContainer');
  const list = state.filteredKeywords;
  const isSerpList = state.workspaceMode === 'serp_list';

  if (state.keywords.length === 0) {
    syncClusterViewTabUi();
    hideAnalyticsChartsGrid();
    const isQuick = state.workspaceMode === 'quick';
    const curTab = state.activeLookupTab || 'ads_ideas';

    let emptyTitle = 'Dự án này chưa có từ khóa nào';
    let emptyDesc = 'Hãy nhập từ khóa ở khung phía trên hoặc lưu từ khóa từ Trang Tra cứu Nhanh vào dự án này!';
    let histPool = [];
    let histModalTab = 'keywords';
    let histStripLabel = '';

    if (isSerpList) {
      emptyTitle = 'Sẵn sàng Check Rank theo List Từ khóa (Top 100 Google VN)';
      emptyDesc =
        'Dán danh sách từ khóa vào ô phía trên rồi bấm <b>🚀 Bắt đầu Check Rank</b> (hoặc <b>Ctrl + Enter</b>). Hệ thống chạy ưu tiên qua <b>Serper.dev</b> và tự động chuyển dự phòng sang <b>DataForSEO</b>.';
      histPool = (state.searchHistory || []).filter((h) => h.mode === 'serp_list');
      histModalTab = 'serp_list';
      histStripLabel = '🕒 Mở nhanh phiên Check Rank vừa chạy gần đây:';
    } else if (isQuick && curTab === 'suggest_combo') {
      emptyTitle = 'Sẵn sàng Mở rộng Từ khóa Ngách (Google Suggest × Ads)';
      emptyDesc =
        'Nhập từ khóa sản phẩm gốc ở khung trên rồi nhấn <b>Enter</b> để mở rộng từ khóa ngách dài và đo Volume (độc lập hoàn toàn với các Tab khác).';
      histPool = (state.searchHistory || []).filter((h) => h.mode === 'suggest_combo');
      histModalTab = 'suggest_combo';
      histStripLabel = '🕒 Mở nhanh lịch sử Mở rộng Từ khóa gần đây:';
    } else if (isQuick && curTab === 'bulk_metrics') {
      emptyTitle = 'Sẵn sàng Kiểm tra Volume Hàng loạt / Nhập CSV';
      emptyDesc =
        'Dán danh sách từ khóa hoặc chọn file CSV/TXT ở khung trên rồi bấm <b>📊 Đo Volume Lịch sử Hàng Loạt</b> (hoặc <b>Ctrl + Enter</b>).';
      histPool = (state.searchHistory || []).filter((h) => h.mode === 'bulk_metrics');
      histModalTab = 'bulk_metrics';
      histStripLabel = '🕒 Mở nhanh danh sách Volume vừa tra gần đây:';
    } else if (isQuick) {
      emptyTitle = 'Sẵn sàng Khám phá Từ khóa & URL (Google Ads)';
      emptyDesc =
        'Nhập từ khóa hạt giống hoặc URL trang đích ở khung trên rồi nhấn <b>Enter</b> để phân tích ý tưởng &amp; Volume 12–48 tháng.';
      histPool = (state.searchHistory || []).filter((h) => getClientHistoryBucket(h.mode) === 'keywords');
      histModalTab = 'keywords';
      histStripLabel = '🕒 Mở nhanh lịch sử Phân tích Từ khóa gần đây:';
    }

    let recentStripHtml = '';
    if ((isQuick || isSerpList) && histPool.length > 0) {
      const topRecent = histPool.slice(0, 4);
      const chipsHtml = topRecent
        .map(
          (h) => `
            <button type="button" class="empty-hist-chip" onclick="loadRecentHistory('${esc(h.id)}')" title="Bấm để mở lại ngay “${esc(h.queryLabel)}” (0 tốn API)">
              <span class="empty-hist-chip-txt">${esc(h.queryLabel)}</span>
              <span class="empty-hist-chip-cnt">${fmtNum(h.keywordCount)} từ</span>
            </button>`
        )
        .join('');
      const moreBtnHtml =
        histPool.length > 4
          ? `<button type="button" class="empty-hist-chip" style="color:var(--primary);border-style:dashed;" onclick="openHistoryModal('${histModalTab}')">Xem tất cả (${fmtNum(histPool.length)}) →</button>`
          : '';
      recentStripHtml = `
        <div class="empty-recent-strip">
          <div class="empty-recent-label">${histStripLabel}</div>
          <div class="empty-recent-chips">${chipsHtml}${moreBtnHtml}</div>
        </div>
      `;
    }

    container.innerHTML = `<div class="empty-state">
      <div style="font-size:16px;font-weight:600;color:var(--text);margin-bottom:6px;">${emptyTitle}</div>
      <div>${emptyDesc}</div>
      ${recentStripHtml}
    </div>`;
    if (pagEl) pagEl.innerHTML = '';
    document.getElementById('lblFilteredCount').textContent = '0 từ khóa';
    state.currentPageItems = [];
    updateBulkBar();
    return;
  }

  if (list.length === 0) {
    hideAnalyticsChartsGrid();
    container.innerHTML = `<div class="empty-state">
      <div>Không có từ khóa nào khớp với từ khóa tìm kiếm / bộ lọc hiện tại.</div>
      <div style="margin-top:10px;">
        <button type="button" class="btn-sm btn-secondary" onclick="resetFilters()">✕ Xóa tìm kiếm &amp; hiện lại toàn bộ (${fmtNum(state.keywords.length)} từ)</button>
      </div>
    </div>`;
    if (pagEl) pagEl.innerHTML = '';
    document.getElementById('lblFilteredCount').textContent = `0 / ${fmtNum(state.keywords.length)} từ khóa`;
    state.currentPageItems = [];
    updateBulkBar();
    return;
  }

  const hasAnyAiOrManual = state.keywords.some(isItemAiOrManual);
  if (state.viewMode === 'cluster' && (isSerpList || (!state.showInferred && !hasAnyAiOrManual))) {
    resetViewModeToFlat();
  }
  renderGroupTrendChart();
  syncClusterViewTabUi();

  if (state.viewMode === 'cluster') {
    renderClusterTable(container, list);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(list.length / state.pageSize));
  if (state.currentPage > totalPages) state.currentPage = totalPages;
  if (state.currentPage < 1) state.currentPage = 1;

  const offset = (state.currentPage - 1) * state.pageSize;
  const pageSlice = list.slice(offset, offset + state.pageSize);
  state.currentPageItems = pageSlice;

  const allPageChecked =
    pageSlice.length > 0 && pageSlice.every((it) => state.selectedSet.has(it.keyword));

  const filterSuffix =
    list.length < state.keywords.length
      ? ` (lọc từ ${fmtNum(state.keywords.length)})`
      : ` (Trang ${state.currentPage}/${totalPages})`;
  document.getElementById('lblFilteredCount').textContent =
    `${fmtNum(offset + 1)}–${fmtNum(offset + pageSlice.length)} / ${fmtNum(list.length)} từ khóa${filterSuffix}`;
  const arrow = (col) => (state.sortBy === col ? (state.sortDir === 'desc' ? ' ↓' : ' ↑') : '');
  const sampleMonthsCount = list.find((it) => it.monthly?.length)?.monthly?.length || 12;

  const projOv = state.workspaceMode === 'project' && state.projectAnalyticsOverlay?.hasData ? state.projectAnalyticsOverlay : null;
  const showProjGscCol = Boolean(projOv && (projOv.matchedKwCount > 0 || Object.keys(projOv.keywordGscMap || {}).length > 0));
  const hasProjGscUrls = Boolean(
    showProjGscCol && state.keywords.some((k) => Boolean(projOv.keywordGscMap?.[String(k.keyword || '').toLowerCase()]?.topPage))
  );
  const hasAnySerp = isSerpList || hasProjGscUrls || state.keywords.some((k) => Boolean(k.serpData));
  const hasAnyVolume = !isSerpList || state.keywords.some((k) => k.avgMonthlySearches != null);
  const hasAnyMonthly = !isSerpList || state.keywords.some((k) => Array.isArray(k.monthly) && k.monthly.length > 0);
  const showClassCols = state.showInferred || hasAnyAiOrManual;
  const showPaidAdsCols = !isSerpList;
  const showKpTrendCols = !isSerpList && hasAnyMonthly;
  const showKpOrganicCols = !isSerpList;
  const gscConfiguredSiteCnt = Number(state.providers?.gsc?.totalSites || 0);
  const noGscMatchTip =
    gscConfiguredSiteCnt > 0
      ? 'Website chưa ghi nhận lượt hiển thị trong Top Queries GSC gần nhất cho từ khóa này'
      : 'Kết nối & tải dữ liệu Google Search Console (cột trái) để tự động ghép Impressions GSC & Organic Pos thực tế của Website';

  const rowsHtml = pageSlice
    .map((item, idx) => {
      const rowNum = isSerpList && item.listIndex != null ? item.listIndex + 1 : offset + idx + 1;
      const isSeed = isKeywordSeed(item);
      const checked = state.selectedSet.has(item.keyword) ? 'checked' : '';
      const isRankedRow = item.serpData?.ownDomainRank != null;
      const compKey = item.competition || 'UNSPECIFIED';
      const compLabel = COMP_LABELS[compKey] || compKey;
      const compText =
        compKey === 'UNSPECIFIED' && item.competitionIndex == null
          ? '<span style="color:var(--text-muted)">-</span>'
          : `<span class="comp-pill comp-${esc(compKey)}" data-tip="Cạnh tranh quảng cáo gốc Google Ads: ${esc(compLabel)} (${esc(compKey)})${item.competitionIndex != null ? ` • Chỉ số ${item.competitionIndex}/100` : ''}">${esc(compLabel)}${item.competitionIndex != null ? ` (${item.competitionIndex})` : ''}</span>`;

      const encodedKw = encodeURIComponent(item.keyword);
      const { posTdHtml, urlTdHtml } = buildRankAndUrlCells(item, encodedKw);

      const isManualOrAi = isItemAiOrManual(item);
      const isManual = Boolean(item.aiAnalysis?.manualAssigned);
      const rowProvBadge = isManual
        ? '<span class="prov-badge prov-ai" data-tip="Do bạn chủ động gán thủ công">GÁN TAY</span>'
        : isManualOrAi
          ? '<span class="prov-badge prov-ai" data-tip="Phân loại bởi Gemini AI">AI</span>'
          : '';

      const showRowTags = state.showInferred || isManualOrAi;
      const tagDashCls = isManualOrAi ? '' : 'tag-inferred-dashed';
      const inferredTagsHtml = showRowTags
        ? `<div class="kw-tags" title="${isManualOrAi ? 'Nhãn phân tích bởi Gemini AI / Gán thủ công' : 'Các nhãn bóc tách tự suy từ mặt chữ từ khóa'}">
            ${item.brand ? `<span class="tag tag-brand ${tagDashCls}">${esc(item.brand)}</span>` : ''}
            ${item.priceSegment ? `<span class="tag tag-price ${tagDashCls}">${esc(item.priceSegment)}</span>` : ''}
            <span class="tag tag-cluster ${tagDashCls}">Cụm${isManualOrAi && !isManual ? ' AI' : ''}: ${esc(item.clusterName)}</span>
          </div>`
        : '';

      const inferredColsHtml = showClassCols
        ? state.showInferred || isManualOrAi
          ? `<td class="td-inferred">
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                <span class="tag pt-${esc(item.pageType)} ${isManualOrAi ? '' : 'tag-inferred-dashed'}" style="padding:3px 9px;font-size:11.5px;">
                  ${esc(PAGE_TYPE_LABELS[item.pageType] || item.pageType)}
                </span>
                ${rowProvBadge}
              </div>
              ${item.aiAnalysis?.suggestedSlug ? `<div style="font-size:11px;color:var(--pt-cat-text);margin-top:3px;">${esc(item.aiAnalysis.suggestedSlug)}</div>` : ''}
            </td>
            <td class="td-inferred"><span class="in-${esc(item.intent)}">${esc(INTENT_LABELS[item.intent] || item.intent)}</span></td>`
          : `<td class="td-inferred"><span style="color:var(--text-muted);font-size:12px;">-</span></td>
             <td class="td-inferred"><span style="color:var(--text-muted);font-size:12px;">-</span></td>`
        : '';

      const hasVolVal = item.avgMonthlySearches !== null && item.avgMonthlySearches !== undefined;
      const staleVolBadge = buildVolumeStaleBadgeHtml(item, false);
      const sharedVolBadge =
        hasVolVal && item._sharedVolWith
          ? `<span class="vol-shared-badge" data-tip="${esc(
              `[Gốc Google Ads] Từ khóa này dùng chung rổ Volume ${fmtNum(item.avgMonthlySearches)}/tháng với "${item._sharedVolWith}" (không phải ${fmtNum(item.avgMonthlySearches)} lượt riêng biệt thêm — hệ thống đã tự khử trùng khi cộng Tổng Lượt Tìm)`
            )}">Chung Vol</span>`
          : '';
      const volTdHtml = hasAnyVolume
        ? `<td class="num"><div class="vol-cell-inner">${sharedVolBadge}${staleVolBadge}<span class="vol-num-val ${item.metricsFromArchive ? 'is-archived' : ''}">${hasVolVal ? fmtNum(item.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">-</span>'}</span></div></td>`
        : '';
      const gscKwHit = showProjGscCol ? projOv.keywordGscMap?.[String(item.keyword || '').toLowerCase()] : null;
      const projGscTdHtml = showProjGscCol
        ? gscKwHit
          ? `<td class="num" data-tip="Dữ liệu thực tế từ Google Search Console API: ${fmtNum(gscKwHit.clicks)} clicks • ${fmtNum(gscKwHit.impressions)} hiển thị • CTR ${gscKwHit.ctr}% • Vị trí TB #${gscKwHit.position}">
              <b style="color:var(--primary)">${fmtNum(gscKwHit.clicks)}</b>
              <div style="font-size:10.5px;color:var(--text-muted);white-space:nowrap;">CTR ${gscKwHit.ctr}%</div>
            </td>`
          : `<td class="num"><span style="color:var(--text-muted);font-size:12px;">-</span></td>`
        : '';
      const sparkTdHtml = hasAnyMonthly
        ? `<td class="td-spark-click" onclick="openKeywordDetail('${encodedKw}')">
            ${renderSparkline(item.monthly, item, true)}
            ${item.peakMonth ? `<div style="font-size:10.5px;color:var(--text-muted);margin-top:2px;white-space:nowrap;" title="Bấm để mở bảng chi tiết biểu đồ từng tháng &amp; SERP">Đỉnh: ${esc(fmtMonthLabelVi(item.peakMonth, 'long'))}</div>` : ''}
          </td>`
        : '';
      const kpTrendTdsHtml = showKpTrendCols
        ? `<td class="num">${formatDeltaPillHtml(
            item.yoyChangePct,
            item.yoyChangeInf,
            buildItemYoyTooltip(item),
            buildItemYoyTooltip(item)
          )}</td>`
        : '';
      const paidAdsTdsHtml = showPaidAdsCols
        ? `<td class="num">${compText}</td>
           <td class="num" style="font-size:12px;color:var(--text-secondary)">
             ${formatBidRangeVi(item.lowBid, item.highBid)}
           </td>`
        : '';

      let kpOrganicTdsHtml = '';
      if (showKpOrganicCols) {
        const org = resolveItemOrganicMetrics(item);
        if (org?.hasGscHit) {
          const domLbl = org.domain ? `${org.domain} • ` : '';
          const impTip = `Google Search Console (${domLbl}${org.days}N): ${fmtNum(org.impressions)} lượt hiển thị tự nhiên • ${fmtNum(org.clicks)} clicks (CTR ${org.ctr}%)${org.organicAvgPosition ? ` • Vị trí TB #${org.organicAvgPosition}` : ''}`;
          const impHtml = `<div class="org-share-box" data-tip="${esc(impTip)}">
            <span class="org-share-pct">${fmtNum(org.impressions)}</span>
            <span class="org-share-sub">${fmtNum(org.clicks)} clicks</span>
          </div>`;

          const pNum = org.organicAvgPosition;
          const posCls =
            pNum <= 3.5
              ? 'is-top3'
              : pNum <= 5.5
                ? 'is-top5'
                : pNum <= 10.5
                  ? 'is-top10'
                  : pNum <= 30.5
                    ? 'is-page23'
                    : 'is-deep';
          const posTip = `Organic average position (${domLbl}GSC ${org.days}N): Vị trí TB #${pNum}${org.topPage ? ` • URL: ${cleanSerpTrackingUrl(org.topPage)}` : ''}`;
          const posHtml =
            pNum != null && pNum > 0
              ? `<span class="org-pos-pill ${posCls}" data-tip="${esc(posTip)}">#${pNum}</span>`
              : `<span style="color:var(--text-muted);font-size:12px;">-</span>`;

          kpOrganicTdsHtml = `<td class="num">${impHtml}</td><td class="num">${posHtml}</td>`;
        } else {
          kpOrganicTdsHtml = `<td class="num"><span style="color:var(--text-muted);font-size:12px;" data-tip="${esc(noGscMatchTip)}">-</span></td>
            <td class="num"><span style="color:var(--text-muted);font-size:12px;" data-tip="${esc(noGscMatchTip)}">-</span></td>`;
        }
      }

      return `<tr class="${isSerpList && isRankedRow ? 'row-has-rank' : ''}">
        <td class="col-check">
          <label class="cell-check-hit" title="Tích chọn dòng này">
            <input type="checkbox" ${checked} onchange="toggleSelectKw('${encodedKw}', this.checked)" />
          </label>
        </td>
        <td style="width:42px;color:var(--text-muted);font-size:12px;font-variant-numeric:tabular-nums;">${rowNum}</td>
        <td>
          <div class="kw-cell">
            <div class="kw-title-row">
              <span class="kw-link" onclick="openKeywordDetail('${encodedKw}')">${esc(item.keyword)}</span>
              ${isSeed ? '<span class="seed-badge" data-tip="Từ khóa gốc bạn đã nhập để tra cứu">Từ gốc</span>' : ''}
              <button type="button" class="kw-copy-btn" onclick="copySingleKeyword(event, '${encodedKw}', this)" title="Copy tên từ khóa">${ICON_COPY_SVG}</button>
            </div>
            ${inferredTagsHtml}
          </div>
        </td>
        ${
          isSerpList
            ? `${posTdHtml}${urlTdHtml}${volTdHtml}${sparkTdHtml}${paidAdsTdsHtml}`
            : `${volTdHtml}${projGscTdHtml}${sparkTdHtml}${kpTrendTdsHtml}${hasAnySerp ? `${posTdHtml}${urlTdHtml}` : ''}${paidAdsTdsHtml}${kpOrganicTdsHtml}`
        }
        ${inferredColsHtml}
      </tr>`;
    })
    .join('');

  const rawBadgeHtml = '<span class="prov-badge prov-raw">GỐC</span>';
  const classBadgeHtml = state.showInferred
    ? '<span class="prov-badge prov-inferred">TỰ SUY</span>'
    : '<span class="prov-badge prov-ai">AI / GÁN</span>';
  const renderStackedTh = ({
    cls = '',
    sortKey = '',
    showArrow = true,
    label = '',
    badgeHtml = '',
    tip = '',
    nativeTitle = '',
  }) => {
    const fullCls = ['th-stacked', cls].filter(Boolean).join(' ');
    const clickAttr = sortKey ? ` onclick="setSort('${sortKey}')"` : '';
    const tipAttr = tip ? ` data-tip="${esc(tip)}"` : nativeTitle ? ` title="${esc(nativeTitle)}"` : '';
    const sortArrow =
      showArrow && sortKey && state.sortBy === sortKey
        ? `<span class="th-sort-arrow">${state.sortDir === 'desc' ? '↓' : '↑'}</span>`
        : '';
    return `<th class="${fullCls}"${clickAttr}${tipAttr}>
      <div class="th-stack-inner">
        <span class="th-title-line"><span class="th-title-txt">${label}</span>${sortArrow}</span>
        ${badgeHtml}
      </div>
    </th>`;
  };

  const inferredHeadersHtml = showClassCols
    ? `${renderStackedTh({
        cls: 'th-inferred',
        label: 'Loại Trang SEO',
        badgeHtml: classBadgeHtml,
        tip: state.showInferred
          ? 'Phân loại trang đích SEO (Danh mục / Sản phẩm SKU / Blog) tự suy bằng quy tắc từ vựng (viền đứt) hoặc Gemini AI'
          : 'Phân loại trang đích SEO bởi Gemini AI hoặc do bạn gán thủ công',
      })}
       ${renderStackedTh({
         cls: 'th-inferred',
         label: 'Intent',
         badgeHtml: classBadgeHtml,
         tip: state.showInferred
           ? 'Ý định tìm kiếm (Mua hàng / Thương mại / Thông tin / Điều hướng) tự suy từ mặt chữ hoặc Gemini AI'
           : 'Ý định tìm kiếm được phân loại bởi Gemini AI',
       })}`
    : '';

  const rankPosThHtml = `<th class="th-rank-pos" onclick="setSort('ownDomainRank')" data-tip="Thứ hạng thực tế của Website trên Google Việt Nam (#1 → #100 → Ngoài Top) • Bấm tiêu đề để sắp xếp">Vị trí${arrow('ownDomainRank')}</th>`;
  const rankUrlThHtml = `<th class="th-rank-url" onclick="setSort('ownDomainUrl')" data-tip="URL bài viết / danh mục đang lên Top trên Google Việt Nam • Bấm tiêu đề để gom nhóm theo URL">URL Đang Rank${arrow('ownDomainUrl')}</th>`;
  const volThHtml = hasAnyVolume
    ? renderStackedTh({
        cls: 'num',
        sortKey: 'avgMonthlySearches',
        label: 'Volume TB',
        badgeHtml: rawBadgeHtml,
        tip: 'Lượng tìm kiếm trung bình/tháng gốc (avgMonthlySearches) từ Google Ads API • Bấm tiêu đề để sắp xếp',
      })
    : '';
  const projGscThHtml = showProjGscCol
    ? renderStackedTh({
        cls: 'num',
        sortKey: 'gscClicks',
        label: 'Clicks GSC',
        badgeHtml: rawBadgeHtml,
        tip: 'Số lượt nhấp chuột tự nhiên thực tế từ Google Search Console API cho từ khóa dự án này • Bấm tiêu đề để sắp xếp',
      })
    : '';
  const sparkThHtml = hasAnyMonthly
    ? renderStackedTh({
        sortKey: 'threeMonthChange',
        showArrow: true,
        label: `Lịch sử ${sampleMonthsCount}T`,
        badgeHtml: rawBadgeHtml,
        tip: `Chuỗi ${sampleMonthsCount} tháng gốc & Thay đổi trong 3 tháng đặt cạnh biểu đồ (so sánh tháng chốt sổ mới nhất với tháng cách đó 2 tháng • Bấm tiêu đề để sắp xếp theo % biến động 3 tháng)`,
      })
    : '';
  const kpTrendThsHtml = showKpTrendCols
    ? renderStackedTh({
        cls: 'num',
        sortKey: 'yoyChange',
        label: 'Cùng kỳ (YoY)',
        badgeHtml: rawBadgeHtml,
        tip: 'Thay đổi so với cùng kỳ năm trước (YoY): So sánh lượt tìm tháng mới nhất với đúng tháng đó của năm trước (VD: T11/2026 so với T11/2025)',
      })
    : '';
  const paidAdsThsHtml = showPaidAdsCols
    ? `${renderStackedTh({
        cls: 'num',
        sortKey: 'competitionIndex',
        label: 'Cạnh tranh Ads',
        badgeHtml: rawBadgeHtml,
        tip: 'Mức độ cạnh tranh quảng cáo (Thấp / Trung bình / Cao) & chỉ số 0–100 gốc từ Google Ads API • Bấm tiêu đề để sắp xếp',
      })}
       ${renderStackedTh({
         cls: 'num',
         sortKey: 'highBid',
         label: 'CPC Top Trang',
         badgeHtml: rawBadgeHtml,
         tip: 'Khoảng giá thầu đầu trang thấp – cao (Top of page bid) gốc từ Google Ads API • Bấm tiêu đề để sắp xếp',
       })}`
    : '';
  const kpOrganicThsHtml = showKpOrganicCols
    ? `${renderStackedTh({
        cls: 'num',
        sortKey: 'gscImpressions',
        label: 'Impressions GSC',
        badgeHtml: rawBadgeHtml,
        tip: 'Số lượt hiển thị tự nhiên thực tế của Website trên Google Search (Impressions gốc từ Google Search Console API) • Bấm tiêu đề để sắp xếp',
      })}
       ${renderStackedTh({
         cls: 'num',
         sortKey: 'organicAvgPosition',
         label: 'Organic Pos',
         badgeHtml: rawBadgeHtml,
         tip: 'Vị trí trung bình tự nhiên (Organic average position — Google Search Console API): Thứ hạng trung bình thực tế của Website cho từ khóa này',
       })}`
    : '';

  const numColThHtml = isSerpList
    ? `<th style="width:44px" onclick="setSort('listOrder')" data-tip="Bấm để quay về đúng thứ tự danh sách từ khóa ban đầu bạn đã dán">#${arrow('listOrder')}</th>`
    : `<th style="width:42px">#</th>`;
  const kwThHtml = renderStackedTh({
    sortKey: 'keyword',
    label: 'Từ khóa',
    badgeHtml: rawBadgeHtml,
    tip: 'Từ khóa gốc trả về trực tiếp từ Google Ads API (giữ nguyên biến thể có dấu & không dấu • Bấm tiêu đề để sắp xếp A → Z)',
  });

  container.innerHTML = `<table class="${isSerpList ? 'is-checkrank-table' : ''}">
    <thead>
      <tr>
        <th class="col-check">
          <label class="cell-check-hit" title="Chọn / Bỏ chọn các dòng trong trang hiện tại">
            <input type="checkbox" ${allPageChecked ? 'checked' : ''} onchange="toggleSelectAll(this.checked)" />
          </label>
        </th>
        ${numColThHtml}
        ${kwThHtml}
        ${
          isSerpList
            ? `${rankPosThHtml}${rankUrlThHtml}${volThHtml}${sparkThHtml}${paidAdsThsHtml}`
            : `${volThHtml}${projGscThHtml}${sparkThHtml}${kpTrendThsHtml}${hasAnySerp ? `${rankPosThHtml}${rankUrlThHtml}` : ''}${paidAdsThsHtml}${kpOrganicThsHtml}`
        }
        ${inferredHeadersHtml}
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;

  renderPaginationFooter(list.length, 'từ khóa');
  updateBulkBar();
}

function renderClusterTable(container, list) {
  // When "Hiện chỉ số Tự suy" is OFF, strictly display ONLY AI-analyzed / Manually-assigned items so 0 heuristic guesses appear!
  const effectiveItems = state.showInferred ? list : list.filter(isItemAiOrManual);

  if (effectiveItems.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:6px;">Chưa có cụm từ khóa nào được phân tích bởi Gemini AI</div>
      <div>Hãy bấm nút <b>✨ AI Quy hoạch Cụm</b> trên thanh công cụ trên cùng (hoặc tích bật <b>Hiện chỉ số Tự suy</b> ở cột trái để xem gợi ý cụm tự động).</div>
    </div>`;
    const pagEl = document.getElementById('paginationContainer');
    if (pagEl) pagEl.innerHTML = '';
    document.getElementById('lblFilteredCount').textContent = '0 cụm AI';
    return;
  }

  const clustersMap = new Map();
  for (const item of effectiveItems) {
    const key = `${item.clusterName}||${item.pageType}`;
    if (!clustersMap.has(key)) {
      clustersMap.set(key, {
        clusterName: item.clusterName,
        pageType: item.pageType,
        intent: item.intent,
        suggestedSlug: item.aiAnalysis?.suggestedSlug || '',
        hasAi: false,
        hasManual: false,
        members: [],
        seenVolBuckets: new Set(),
        totalVolume: 0,
      });
    }
    const grp = clustersMap.get(key);
    grp.members.push(item);
    const bKey = item._volBucketKey || item.closeVariantOf || item.keyword;
    if (!bKey || !grp.seenVolBuckets.has(bKey)) {
      if (bKey) grp.seenVolBuckets.add(bKey);
      grp.totalVolume += Number(item.avgMonthlySearches || 0);
    }
    if (item.aiAnalysis?.manualAssigned) grp.hasManual = true;
    else if (isItemAiOrManual(item)) grp.hasAi = true;
    if (!grp.suggestedSlug && item.aiAnalysis?.suggestedSlug) {
      grp.suggestedSlug = item.aiAnalysis.suggestedSlug;
    }
  }

  const clusters = Array.from(clustersMap.values()).sort((a, b) => {
    // Prioritize AI/Manual clusters above pure heuristic clusters when both are visible
    const aiA = a.hasAi || a.hasManual ? 1 : 0;
    const aiB = b.hasAi || b.hasManual ? 1 : 0;
    if (aiA !== aiB) return aiB - aiA;
    return b.totalVolume - a.totalVolume;
  });
  const totalPages = Math.max(1, Math.ceil(clusters.length / state.pageSize));
  if (state.currentPage > totalPages) state.currentPage = totalPages;
  if (state.currentPage < 1) state.currentPage = 1;

  const offset = (state.currentPage - 1) * state.pageSize;
  const pageClusters = clusters.slice(offset, offset + state.pageSize);

  const scopeNote =
    !state.showInferred && effectiveItems.length < list.length
      ? `từ ${fmtNum(effectiveItems.length)}/${fmtNum(list.length)} từ khóa đã chạy AI`
      : `từ ${fmtNum(effectiveItems.length)} từ khóa`;

  document.getElementById('lblFilteredCount').textContent =
    `Hiển thị ${fmtNum(offset + 1)}–${fmtNum(offset + pageClusters.length)} / ${fmtNum(clusters.length)} cụm trang đích (${scopeNote})`;

  const rowsHtml = pageClusters
    .map((c, idx) => {
      const rowNum = offset + idx + 1;
      c.members.sort((a, b) => (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0));
      const pillar = c.members[0];
      const topSubs = c.members
        .slice(0, 8)
        .map((m) => `<span class="tag tag-cluster" style="margin:2px;cursor:pointer" onclick="openKeywordDetail('${encodeURIComponent(m.keyword)}')">${esc(m.keyword)} (${fmtNum(m.avgMonthlySearches)})</span>`)
        .join('');
      const more = c.members.length > 8 ? `<span style="font-size:11.5px;color:var(--text-muted)"> +${c.members.length - 8} từ nữa</span>` : '';

      const provBadge = c.hasAi
        ? '<span class="prov-badge prov-ai" data-tip="Cụm được quy hoạch bởi Gemini AI">AI</span>'
        : c.hasManual
          ? '<span class="prov-badge prov-ai" data-tip="Cụm do bạn gán thủ công">GÁN TAY</span>'
          : '<span class="prov-badge prov-inferred" data-tip="Cụm gợi ý tự suy từ mặt chữ">TỰ SUY</span>';

      return `<tr>
        <td style="width:42px;color:var(--text-muted);font-size:12px;">${rowNum}</td>
        <td>
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
            <span style="font-weight:700;font-size:14px;color:var(--pt-cat-text)">${esc(c.clusterName)}</span>
            ${provBadge}
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:2px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <span>Từ khóa trụ cột: <b style="color:var(--text)">${esc(pillar.keyword)}</b></span>
            <button type="button" class="kw-copy-btn" onclick="copySingleKeyword(event, '${encodeURIComponent(pillar.keyword)}', this)" title="Copy từ khóa trụ cột">${ICON_COPY_SVG}</button>
            <span>(${fmtNum(pillar.avgMonthlySearches)}/tháng)</span>
            ${c.suggestedSlug ? `<span>• URL gợi ý: <code style="color:var(--pt-flt-text)">${esc(c.suggestedSlug)}</code></span>` : ''}
          </div>
        </td>
        <td>
          <span class="tag pt-${esc(c.pageType)} ${c.hasAi || c.hasManual ? '' : 'tag-inferred-dashed'}" style="padding:3px 9px;font-size:11.5px;">
            ${esc(PAGE_TYPE_LABELS[c.pageType] || c.pageType)}
          </span>
        </td>
        <td class="num" style="font-weight:700;font-size:15px;">${fmtNum(c.totalVolume)}</td>
        <td class="num">${c.members.length}</td>
        <td style="max-width:440px">${topSubs}${more}</td>
      </tr>`;
    })
    .join('');

  container.innerHTML = `<table>
    <thead>
      <tr>
        <th style="width:42px">#</th>
        <th data-tip="Cụm chủ đề quy hoạch gom chung vào 1 URL trang đích duy nhất để tránh ăn thịt từ khóa (Cannibalization)">Cụm Chủ đề / Trang Đích Đề xuất (Gộp chung 1 URL chống Cannibalization)</th>
        <th data-tip="Loại trang SEO đề xuất cho cụm này (Danh mục / Sản phẩm SKU / Blog)">Loại Trang Đích</th>
        <th class="num" data-tip="Tổng lượt tìm kiếm trung bình/tháng của cụm (đã tự động khử trùng các biến thể dùng chung rổ Volume Google Ads)">Tổng Volume Cụm</th>
        <th class="num" data-tip="Tổng số từ khóa thành viên thuộc cụm trang đích này">Số Từ khóa</th>
        <th data-tip="Các từ khóa nổi bật nhất trong cụm • Bấm vào từng từ để mở biểu đồ chi tiết &amp; SERP">Các Từ khóa Thành viên trong Cụm</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;

  renderPaginationFooter(clusters.length, 'cụm trang đích');
  updateBulkBar();
}

// Selection & Bulk Actions
function toggleSelectKw(encodedKw, isChecked) {
  const kw = decodeURIComponent(encodedKw);
  if (isChecked) state.selectedSet.add(kw);
  else state.selectedSet.delete(kw);
  renderTable();
}

function toggleSelectAll(isChecked) {
  for (const item of state.currentPageItems) {
    if (isChecked) state.selectedSet.add(item.keyword);
    else state.selectedSet.delete(item.keyword);
  }
  renderTable();
}

function selectAllFilteredKeywords() {
  for (const item of state.filteredKeywords) {
    state.selectedSet.add(item.keyword);
  }
  renderTable();
}

function clearAllSelection() {
  state.selectedSet.clear();
  renderTable();
}

function syncAiClusterActionButtonUi() {
  const aiBtn = document.getElementById('btnAiCluster');
  const dockAiBtn = document.getElementById('btnDockAiCluster');
  if (!aiBtn || aiBtn.disabled) return;

  const selCnt = state.selectedSet.size;
  const fltCnt = state.filteredKeywords.length;

  if (selCnt > 0) {
    aiBtn.textContent = `✦ AI Quy hoạch Cụm (${fmtNum(selCnt)})`;
    aiBtn.title = `Dùng Gemini AI phân cụm chủ đề & gợi ý URL cho ${fmtNum(selCnt)} từ khóa đang tích chọn (tự chia lô nếu > 75 từ)`;
    if (dockAiBtn && !dockAiBtn.disabled) {
      dockAiBtn.textContent = `✦ AI Quy hoạch (${fmtNum(selCnt)})`;
    }
  } else if (fltCnt > 0) {
    aiBtn.textContent = `✦ AI Quy hoạch Cụm (${fmtNum(fltCnt)})`;
    aiBtn.title = `Dùng Gemini AI phân cụm chủ đề & gợi ý URL cho toàn bộ ${fmtNum(fltCnt)} từ khóa đang hiển thị (tự chia lô nếu > 75 từ)`;
  } else {
    aiBtn.textContent = '✦ AI Quy hoạch Cụm';
    aiBtn.title = 'Phân cụm chủ đề & gợi ý cấu trúc URL bằng Gemini AI';
  }
}

function updateBulkBar() {
  const bar = document.getElementById('bulkActionBar');
  const cnt = state.selectedSet.size;
  document.getElementById('lblSelectedCount').textContent = fmtNum(cnt);
  bar.style.display = cnt > 0 ? 'flex' : 'none';

  const selectAllBtn = document.getElementById('btnSelectAllFiltered');
  if (selectAllBtn) {
    const totalFiltered = state.filteredKeywords.length;
    if (cnt > 0 && totalFiltered > cnt) {
      selectAllBtn.style.display = 'inline-flex';
      selectAllBtn.textContent = `Chọn toàn bộ ${fmtNum(totalFiltered)} từ khóa đang lọc`;
    } else {
      selectAllBtn.style.display = 'none';
    }
  }

  const expLabel = cnt > 0 ? `Xuất dữ liệu (${fmtNum(cnt)})` : 'Xuất dữ liệu';
  setExportButtonLabel('btnTableExportXlsx', expLabel);
  setExportButtonLabel('btnTopExportXlsx', expLabel);
  syncAiClusterActionButtonUi();
}

async function applyBulkPageType() {
  if (state.selectedSet.size === 0) return;
  const selEl = document.getElementById('bulkPageTypeSelect');
  const pt = selEl?.value || '';
  if (!pt) {
    if (selEl) {
      selEl.classList.remove('input-shake');
      void selEl.offsetWidth;
      selEl.classList.add('input-invalid', 'input-shake');
      selEl.focus();
    }
    showToast('Hãy chọn loại trang đích (Danh mục / Sản phẩm / Blog) ở ô bên trái trước khi bấm "Gán trang".', 'error');
    return;
  }
  const items = Array.from(state.selectedSet).map((kw) => ({
    keyword: kw,
    aiAnalysis: {
      ...(state.keywords.find((x) => x.keyword === kw)?.aiAnalysis || {}),
      pageType: pt,
      manualAssigned: true,
    },
  }));
  try {
    if (state.workspaceMode === 'project' && state.activeProject) {
      const res = await apiFetch(`/api/projects/${state.activeProject.id}/keywords`, {
        method: 'PATCH',
        body: { items },
      });
      if (res.providers) updateProviderBadges(res.providers);
    if (res.serperPool) state.serperPool = res.serperPool;
    applyProjectPayload(res, true);
    } else if (state.activeHistoryEntry?.id) {
      const res = await apiFetch(`/api/history/${state.activeHistoryEntry.id}`, {
        method: 'PATCH',
        body: { items },
      });
      if (res.providers) updateProviderBadges(res.providers);
    if (res.serperPool) state.serperPool = res.serperPool;
    applyProjectPayload(res, true);
    } else {
      const updMap = new Map(items.map((i) => [i.keyword, i]));
      state.keywords = state.keywords.map((k) =>
        updMap.has(k.keyword) ? { ...k, pageType: pt, aiAnalysis: updMap.get(k.keyword).aiAnalysis } : k
      );
      updateKpis();
      applyFilters(false);
    }
    showToast(`Đã cập nhật loại trang đích cho ${items.length} từ khóa.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteSelectedKeywords() {
  if (state.selectedSet.size === 0) return;
  if (!confirm(`Xóa ${state.selectedSet.size} từ khóa đã chọn khỏi danh sách hiện tại?`)) return;
  try {
    if (state.workspaceMode === 'project' && state.activeProject) {
      const res = await apiFetch(`/api/projects/${state.activeProject.id}/keywords`, {
        method: 'DELETE',
        body: { keywords: Array.from(state.selectedSet) },
      });
      state.selectedSet.clear();
      if (res.providers) updateProviderBadges(res.providers);
    if (res.serperPool) state.serperPool = res.serperPool;
    applyProjectPayload(res, true);
    } else {
      const remaining = state.keywords.filter((k) => !state.selectedSet.has(k.keyword));
      state.selectedSet.clear();
      state.keywords = remaining;
      renderAnalysisContextBar();
      updateKpis();
      applyFilters(false);
    }
    showToast('Đã xóa các từ khóa đã chọn.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// Check Rank & Live SERP (Serper.dev + DataForSEO)
function isSerpAnyConfigured() {
  return Boolean(
    state.providers.serpHub?.configured ||
      state.providers.serper?.configured ||
      state.providers.dataForSeo?.configured
  );
}

function openRankCheckModal(singleKw = '') {
  if (!isSerpAnyConfigured()) {
    showToast('Vui lòng điền khóa Serper.dev (2.500 lượt miễn phí) hoặc DataForSEO trong mục Cài đặt API trước khi Check Rank.', 'error');
    openSettingsModal();
    return;
  }
  if (state.keywords.length === 0 && !singleKw) {
    showToast('Hãy tra cứu danh sách từ khóa trước khi Check Rank & SERP.', 'error');
    return;
  }

  state.singleRankTargetKw = singleKw || '';
  const domInp = document.getElementById('inpRankTargetDomain');
  const activeDom = state.activeProject?.domain || state.rankTargetDomain || '';
  if (domInp) domInp.value = activeDom;

  const scopeSel = document.getElementById('selRankScope');
  if (singleKw) {
    scopeSel.innerHTML = `<option value="single">Chỉ từ khóa: “${esc(singleKw)}” (1 từ)</option>`;
  } else if (state.selectedSet.size > 0) {
    const selCnt = Math.min(30, state.selectedSet.size);
    scopeSel.innerHTML = `
      <option value="selected" selected>Các từ đang tích chọn (${selCnt} từ${state.selectedSet.size > 30 ? ' đầu tiên' : ''})</option>
      <option value="top5">Top 5 từ khóa đầu bảng đang lọc</option>
      <option value="top10">Top 10 từ khóa đầu bảng đang lọc</option>
      <option value="top20">Top 20 từ khóa đầu bảng đang lọc</option>
    `;
  } else {
    const maxAvail = state.filteredKeywords.length;
    scopeSel.innerHTML = `
      <option value="top5">Top ${Math.min(5, maxAvail)} từ khóa đầu bảng</option>
      <option value="top10" selected>Top ${Math.min(10, maxAvail)} từ khóa đầu bảng</option>
      <option value="top20">Top ${Math.min(20, maxAvail)} từ khóa đầu bảng</option>
      <option value="top30">Top ${Math.min(30, maxAvail)} từ khóa đầu bảng</option>
    `;
  }

  const provSel = document.getElementById('selRankProvider');
  if (provSel) {
    provSel.value = state.providers.serpHub?.preferredProvider || 'auto';
  }
  syncRankCheckDepthUi();
  document.getElementById('rankCheckModal').classList.add('open');
  setTimeout(() => domInp?.focus(), 30);
}

async function executeRankCheck() {
  const targetDomain = document.getElementById('inpRankTargetDomain').value
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '');
  const scope = document.getElementById('selRankScope').value;
  const rawModalDepth = Number(document.getElementById('selRankDepth')?.value || state.rankCheckDepth || 50);
  const depth = [30, 50, 100].includes(rawModalDepth) ? rawModalDepth : 50;
  const preferredProvider = document.getElementById('selRankProvider').value || 'auto';
  const bypassCache = Boolean(document.getElementById('chkRankBypassCache')?.checked);

  if (targetDomain) {
    state.rankTargetDomain = targetDomain;
    try {
      window.localStorage?.setItem('kp_rank_domain', targetDomain);
    } catch {
      // ignore storage error
    }
  }

  let targets = [];
  if (scope === 'single' && state.singleRankTargetKw) {
    targets = [state.singleRankTargetKw];
  } else if (scope === 'selected') {
    targets = Array.from(state.selectedSet).slice(0, 30);
  } else {
    const n = scope === 'top5' ? 5 : scope === 'top20' ? 20 : scope === 'top30' ? 30 : 10;
    targets = state.filteredKeywords.slice(0, n).map((k) => k.keyword);
  }

  closeModal('rankCheckModal');
  await runSerpForSelected(state.singleRankTargetKw || '', {
    targets,
    targetDomain,
    depth,
    preferredProvider,
    bypassCache,
  });
}

async function runSerpForSelected(singleKw, customOpts = null) {
  if (!isSerpAnyConfigured()) {
    openRankCheckModal(singleKw);
    return;
  }

  const targets = customOpts?.targets
    ? customOpts.targets
    : singleKw
      ? [singleKw]
      : state.selectedSet.size > 0
        ? Array.from(state.selectedSet).slice(0, 20)
        : state.filteredKeywords.slice(0, 10).map((k) => k.keyword);

  if (targets.length === 0) {
    showToast('Chưa có từ khóa nào để Check Rank & SERP.', 'error');
    return;
  }

  const targetDomain =
    customOpts?.targetDomain !== undefined
      ? customOpts.targetDomain
      : (state.activeProject?.domain || state.rankTargetDomain || '');
  const depth = customOpts?.depth || state.rankCheckDepth || 50;
  const preferredProvider = customOpts?.preferredProvider || 'auto';
  const bypassCache = Boolean(customOpts?.bypassCache);

  const btn = document.getElementById('btnSerpTop');
  if (btn) btn.disabled = true;
  const domNote = targetDomain ? ` cho ${targetDomain}` : '';
  setResultsLoading(true, `Đang Check Rank Top ${depth}${domNote} (${targets.length} từ khóa)...`);
  try {
    let res;
    if (state.workspaceMode === 'project' && state.activeProject) {
      res = await apiFetch(`/api/projects/${state.activeProject.id}/serp`, {
        method: 'POST',
        body: { keywords: targets, targetDomain, depth, preferredProvider, bypassCache },
      });
    } else {
      res = await apiFetch('/api/quick/serp', {
        method: 'POST',
        body: {
          keywords: targets,
          targetDomain,
          depth,
          preferredProvider,
          bypassCache,
          historyId: state.activeHistoryEntry?.id || null,
          currentItems: state.keywords,
        },
      });
    }
    if (res.providers) updateProviderBadges(res.providers);
    if (res.serperPool) state.serperPool = res.serperPool;
    applyProjectPayload(res, true);
    const provName = res.usedProvider === 'dataforseo' ? 'DataForSEO' : 'Serper.dev';
    showToast(`Đã Check Rank Top ${depth} (${provName}) cho ${res.checkedCount} từ khóa!`, 'success');
    if (singleKw) openKeywordDetail(encodeURIComponent(singleKw));
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setResultsLoading(false);
    if (btn) btn.disabled = false;
  }
}

async function runGeminiClustering() {
  if (!state.providers.gemini?.configured) {
    showToast('Vui lòng điền GEMINI_API_KEY trong mục "Cài đặt Kết nối API" để bật AI Quy hoạch Cụm.', 'error');
    openSettingsModal('gemini');
    return;
  }

  const isSelectionScope = state.selectedSet.size > 0;
  const orderedSelected = isSelectionScope
    ? [
        ...state.filteredKeywords.filter((k) => state.selectedSet.has(k.keyword)).map((k) => k.keyword),
        ...Array.from(state.selectedSet).filter((kw) => !state.filteredKeywords.some((k) => k.keyword === kw)),
      ]
    : state.filteredKeywords.map((k) => k.keyword);

  const targets = Array.from(new Set(orderedSelected));
  if (targets.length === 0) {
    showToast('Chưa có từ khóa nào để AI phân tích.', 'error');
    return;
  }

  const BATCH_SIZE = 75;
  const batches = [];
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    batches.push(targets.slice(i, i + BATCH_SIZE));
  }

  // Seed canonical clusters map from any already-analyzed AI clusters so multi-batch runs merge into identical cluster names & slugs
  const canonicalClustersMap = new Map();
  for (const item of state.keywords || []) {
    if (item?.aiAnalysis?.clusterName && !item?.aiAnalysis?.manualAssigned) {
      const cKey = `${item.aiAnalysis.clusterName.toLowerCase()}||${item.aiAnalysis.pageType || ''}`;
      if (!canonicalClustersMap.has(cKey)) {
        canonicalClustersMap.set(cKey, {
          clusterName: item.aiAnalysis.clusterName,
          pageType: item.aiAnalysis.pageType || item.pageType,
          suggestedSlug: item.aiAnalysis.suggestedSlug || '',
        });
      }
    }
  }

  const btn = document.getElementById('btnAiCluster');
  const dockBtn = document.getElementById('btnDockAiCluster');
  btn.disabled = true;
  if (dockBtn) dockBtn.disabled = true;

  let totalAnalyzed = 0;
  let completedBatches = 0;

  try {
    for (let bIdx = 0; bIdx < batches.length; bIdx++) {
      const chunk = batches[bIdx];
      const doneBefore = bIdx * BATCH_SIZE;
      const doneAfter = Math.min(targets.length, doneBefore + chunk.length);
      const progressShort =
        batches.length > 1
          ? `⏳ AI lô ${bIdx + 1}/${batches.length} (${fmtNum(doneAfter)}/${fmtNum(targets.length)})...`
          : `⏳ Gemini đang quy hoạch (${fmtNum(targets.length)} từ)...`;
      const progressLong =
        batches.length > 1
          ? `Gemini AI đang phân cụm & gợi ý URL — Lô ${bIdx + 1}/${batches.length} (${fmtNum(doneBefore + 1)}–${fmtNum(doneAfter)} / ${fmtNum(targets.length)} từ khóa)...`
          : `Gemini AI đang phân tích cụm & cấu trúc URL cho ${fmtNum(targets.length)} từ khóa...`;

      btn.textContent = progressShort;
      if (dockBtn) dockBtn.textContent = progressShort;
      setResultsLoading(true, progressLong);

      const existingClusters = Array.from(canonicalClustersMap.values());
      let res;
      if (state.workspaceMode === 'project' && state.activeProject) {
        res = await apiFetch(`/api/projects/${state.activeProject.id}/ai-cluster`, {
          method: 'POST',
          body: {
            keywords: chunk,
            existingClusters,
          },
        });
      } else {
        res = await apiFetch('/api/quick/ai-cluster', {
          method: 'POST',
          body: {
            keywords: chunk,
            existingClusters,
            targetDomain: state.rankTargetDomain || '',
            historyId: state.activeHistoryEntry?.id || null,
            mode:
              state.activeHistoryEntry?.mode ||
              document.querySelector('#quickDiscoveryCard .tab-btn.active')?.dataset?.tab ||
              'bulk_metrics',
            queryLabel:
              state.activeHistoryEntry?.queryLabel ||
              document.getElementById('ideasKeywords')?.value?.trim() ||
              document.getElementById('suggestSeeds')?.value?.trim() ||
              state.keywords[0]?.keyword ||
              'Phiên Quy hoạch Cụm AI',
            historyMonths: state.historyMonths,
            currentItems: state.keywords,
          },
        });
      }

      if (res.geminiPool) state.geminiPool = res.geminiPool;
      if (res.providers) updateProviderBadges(res.providers);

      totalAnalyzed += Number(res.analyzedCount || 0);
      completedBatches++;
      applyProjectPayload(res, true);

      // Harvest canonical AI clusters from updated state.keywords for next batch continuity
      for (const item of state.keywords || []) {
        if (item?.aiAnalysis?.clusterName && !item?.aiAnalysis?.manualAssigned) {
          const cKey = `${item.aiAnalysis.clusterName.toLowerCase()}||${item.aiAnalysis.pageType || ''}`;
          if (!canonicalClustersMap.has(cKey)) {
            canonicalClustersMap.set(cKey, {
              clusterName: item.aiAnalysis.clusterName,
              pageType: item.aiAnalysis.pageType || item.pageType,
              suggestedSlug: item.aiAnalysis.suggestedSlug || '',
            });
          }
        }
      }
    }

    setViewMode('cluster');
    const scopeTxt = isSelectionScope ? 'đã chọn' : 'toàn bộ danh sách';
    showToast(
      `Gemini AI đã quy hoạch cụm & gợi ý URL cho ${fmtNum(totalAnalyzed)} từ khóa (${scopeTxt}${batches.length > 1 ? ` • ${batches.length} lô liên thông` : ''})!`,
      'success'
    );
  } catch (err) {
    if (completedBatches > 0) {
      setViewMode('cluster');
      showToast(
        `Đã lưu kết quả ${completedBatches}/${batches.length} lô đầu (${fmtNum(totalAnalyzed)} từ khóa). Lô tiếp theo tạm dừng: ${err.message}`,
        'error'
      );
    } else {
      showToast(err.message, 'error');
    }
  } finally {
    setResultsLoading(false);
    btn.disabled = false;
    if (dockBtn) dockBtn.disabled = false;
    syncAiClusterActionButtonUi();
  }
}

// Keyword Detail Modal (12-Month Chart + SERP Top 10)
function openKeywordDetail(encodedKw) {
  const kw = decodeURIComponent(encodedKw);
  const item = state.keywords.find((k) => k.keyword === kw);
  if (!item) return;

  const monthly = item.monthly || [];
  document.getElementById('dtKeywordTitle').textContent = item.keyword;
  document.getElementById('dtKeywordMeta').textContent = state.showInferred
    ? `[Tự suy] Cụm gợi ý: ${item.clusterName} • Loại trang: ${PAGE_TYPE_LABELS[item.pageType] || item.pageType} • Intent: ${INTENT_LABELS[item.intent] || item.intent}`
    : `Dữ liệu lịch sử ${monthly.length || 12} tháng gốc từ Google Ads API`;

  let chartHtml = '<div style="color:var(--text-muted);padding:14px 0;">Chưa có dữ liệu chuỗi tháng chi tiết.</div>';
  let peakSummarySub = `Chuỗi ${monthly.length || 12} tháng Google Ads`;
  let peakLegendShort = '';
  let peakTipText = '';
  if (monthly.length > 0) {
    const rawMax = Math.max(0, ...monthly.map((m) => Number(m.searches || 0)));
    const maxM = Math.max(1, rawMax);
    const dense = monthly.length > 16;
    const peakMonths = rawMax > 0 ? monthly.filter((m) => Number(m.searches || 0) === rawMax) : [];
    if (peakMonths.length > 0) {
      const firstPeakLbl = fmtMonthLabelVi(peakMonths[0], 'short');
      const tiedSuffix = peakMonths.length > 1 ? ` (+${peakMonths.length - 1}T)` : '';
      peakTipText =
        peakMonths.length > 1
          ? `Các tháng đạt đỉnh cao nhất (${fmtNum(rawMax)} lượt tìm): ${peakMonths.map((pm) => fmtMonthLabelVi(pm, 'long')).join(', ')}`
          : `Tháng có lượng tìm kiếm cao nhất trong chuỗi ${monthly.length} tháng: ${fmtMonthLabelVi(peakMonths[0], 'long')} (${fmtNum(rawMax)} lượt tìm)`;
      peakSummarySub = `🔥 Đỉnh ${firstPeakLbl}${tiedSuffix}: ${fmtNum(rawMax)}`;
      peakLegendShort = `Tháng đỉnh (${firstPeakLbl}${tiedSuffix}: ${fmtNum(rawMax)})`;
    }

    const cols = monthly
      .map((m, i) => {
        const val = Number(m.searches || 0);
        const isPeak = rawMax > 0 && val === rawMax;
        const hPct = Math.max(4, Math.round((val / maxM) * 95));
        const showVal = !dense || isPeak;
        const showLbl = !dense || isPeak || i % (monthly.length > 30 ? 3 : 2) === 0 || i === monthly.length - 1;
        const colTip = `${fmtMonthLabelVi(m, 'long')}: ${fmtNum(val)} lượt tìm${isPeak ? ' • Tháng đỉnh' : ''}`;
        return `<div class="month-col ${isPeak ? 'is-peak' : ''}" data-tip="${esc(colTip)}">
          <div class="month-val">${showVal ? fmtNum(val) : ''}</div>
          <div class="month-bar" style="height:${hPct}%"></div>
          <div class="month-lbl">${showLbl ? esc(fmtMonthLabelVi(m, dense ? 'compact' : 'short')) : ''}</div>
        </div>`;
      })
      .join('');
    chartHtml = `
      <div class="dt-chart-section">
        <div class="dt-chart-head">
          <span class="dt-chart-title">Lịch sử tìm kiếm ${monthly.length} tháng gần nhất</span>
          <div class="dt-chart-legend">
            <span class="dt-leg-item"><span class="dt-leg-dot is-norm"></span>Tháng thường</span>
            ${peakLegendShort ? `<span class="dt-leg-item is-peak" data-tip="${esc(peakTipText)}"><span class="dt-leg-dot is-peak"></span>${esc(peakLegendShort)}</span>` : ''}
          </div>
        </div>
        <div class="month-chart-grid" style="grid-template-columns:repeat(${monthly.length}, minmax(0, 1fr));gap:${dense ? '3px' : '6px'}">${cols}</div>
      </div>`;
  }

  let serpHtml = `<div style="display:flex;align-items:center;justify-content:space-between;margin-top:14px;gap:8px;flex-wrap:wrap;">
    <div style="font-weight:700;">Thứ hạng &amp; Top 10 Kết quả Tự nhiên Google Việt Nam (SERP)</div>
    <button class="btn-sm" onclick="closeModal('detailModal');openRankCheckModal('${esc(item.keyword).replace(/'/g, "\\'")}')">🔎 Check Rank / Quét lại SERP</button>
  </div>`;

  if (item.serpData?.topResults?.length) {
    const sd = item.serpData;
    const tc = sd.typeCounts || {};
    const provBadge = sd.provider === 'serper' ? 'Serper.dev' : 'DataForSEO';
    const cleanModalOwnUrl = cleanSerpTrackingUrl(sd.ownDomainUrl || '');
    const rankSummary = sd.ownDomainRank
      ? ` • <b style="color:var(--ok-text)">🏆 ${esc(sd.checkedDomain || 'Web của bạn')} đạt Hạng #${sd.ownDomainRank}</b> (<a href="${esc(cleanModalOwnUrl)}" target="_blank" rel="noopener" style="color:var(--ok-text)">Mở URL</a>)`
      : sd.checkedDomain
        ? ` • <span style="color:var(--warn-text)">${esc(sd.checkedDomain)} chưa lọt Top ${sd.checkedDepth || 100}</span>`
        : '';
    serpHtml += `<div style="font-size:12px;color:var(--pt-cat-text);margin:8px 0;">
      Nguồn: <b>${provBadge}</b> • Cấu trúc Top 10: Danh mục (${(tc.Category_Page || 0) + (tc.Filter_Page || 0)}) • Sản phẩm SKU (${tc.Product_SKU || 0}) • Bài Blog (${tc.Blog_Guide || 0}) • Sàn TMĐT (${tc.Marketplace || 0})${rankSummary}
    </div>
    <div style="max-height:260px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;margin-top:6px;">
      <table style="min-width:100%">
        <thead><tr><th style="width:45px">#</th><th>Tiêu đề & URL Đối thủ</th><th style="width:140px">Loại trang</th></tr></thead>
        <tbody>
          ${sd.topResults
            .map((r) => {
              const cleanCompUrl = cleanSerpTrackingUrl(r.url || '');
              return `<tr>
                <td><b>#${r.position}</b></td>
                <td>
                  <div style="font-weight:600">${esc(r.title)}</div>
                  <a href="${esc(cleanCompUrl)}" target="_blank" rel="noopener" style="color:#60a5fa;font-size:11.5px;">${esc(cleanCompUrl)}</a>
                </td>
                <td><span class="tag tag-cluster">${esc(SERP_TYPE_LABELS[r.resultType] || r.resultType)}</span></td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;

    if (sd.peopleAlsoAsk?.length > 0) {
      serpHtml += `<div style="margin-top:12px;">
        <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">❓ Câu hỏi người dùng hay hỏi trên Google (People Also Ask)</div>
        <div style="display:flex;flex-direction:column;gap:5px;">
          ${sd.peopleAlsoAsk
            .map(
              (p) => `<div style="font-size:12px;padding:6px 10px;background:var(--bg-input);border:1px solid var(--border);border-radius:7px;">
                <b>${esc(p.question)}</b>
                ${p.snippet ? `<div style="color:var(--text-muted);font-size:11.5px;margin-top:2px;">${esc(p.snippet)}</div>` : ''}
              </div>`
            )
            .join('')}
        </div>
      </div>`;
    }
  } else {
    serpHtml += `<div style="color:var(--text-muted);font-size:12.5px;margin-top:8px;">
      Chưa quét Rank &amp; SERP cho từ khóa này. Bấm "Check Rank / Quét lại SERP" (hỗ trợ Serper.dev 2.500 lượt miễn phí &amp; DataForSEO) để kiểm tra thứ hạng và xem đối thủ Top 10.
    </div>`;
  }

  const orgDetail = resolveItemOrganicMetrics(item);
  const delta3mBadge = formatDeltaPillHtml(
    item.threeMonthChangePct,
    item.threeMonthChangeInf,
    buildItemThreeMonthTooltip(item)
  );
  const deltaYoyBadge = formatDeltaPillHtml(
    item.yoyChangePct,
    item.yoyChangeInf,
    buildItemYoyTooltip(item),
    buildItemYoyTooltip(item)
  );

  // Card 3: Ads Competition (clean Vietnamese pill + 0-100 progress bar)
  const compKey = item.competition || 'UNSPECIFIED';
  const compLabelVi =
    compKey === 'HIGH' ? 'Cao' : compKey === 'MEDIUM' ? 'Trung bình' : compKey === 'LOW' ? 'Thấp' : 'Chưa rõ';
  const compIdxNum = item.competitionIndex != null ? Math.max(0, Math.min(100, Number(item.competitionIndex))) : null;
  const compBarColor =
    compKey === 'HIGH' ? '#ef4444' : compKey === 'MEDIUM' ? '#f59e0b' : compKey === 'LOW' ? '#10b981' : '#94a3b8';

  // Card 4: CPC Average + Top-of-page Bid range cleanly grouped
  const hasAvgCpc = item.avgCpc != null && Number(item.avgCpc) > 0;
  const bidRangeStr = formatBidRangeVi(item.lowBid, item.highBid);
  const hasBidRange = bidRangeStr !== '-';
  const cpcMainDisplay = hasAvgCpc
    ? `${fmtNum(item.avgCpc)}đ`
    : hasBidRange
      ? bidRangeStr
      : '-';
  const cpcMainSub = hasAvgCpc
    ? hasBidRange
      ? `Đầu trang: ${bidRangeStr}`
      : 'CPC trung bình gốc Google Ads'
    : hasBidRange
      ? 'Khoảng giá thầu đầu trang'
      : 'Chưa có dữ liệu giá thầu';

  const gscDetailStripHtml = orgDetail?.hasGscHit
    ? `<div class="dt-gsc-strip">
        <div class="dt-gsc-left">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--ok-text);flex-shrink:0;" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
          <span class="dt-gsc-brand">Google Search Console</span>
          ${orgDetail.domain ? `<span class="dt-gsc-domain-tag">${esc(orgDetail.domain)} • ${orgDetail.days}N</span>` : ''}
        </div>
        <div class="dt-gsc-metrics">
          <span class="dt-gsc-stat" data-tip="Số lượt hiển thị tự nhiên thực tế của Website trên Google Search (Impressions gốc từ GSC API)"><b>${fmtNum(orgDetail.impressions)}</b> hiển thị</span>
          <span class="dt-gsc-sep"></span>
          <span class="dt-gsc-stat" data-tip="Số lượt nhấp chuột tự nhiên thực tế từ Google Search Console API"><b>${fmtNum(orgDetail.clicks)}</b> clicks</span>
          <span class="dt-gsc-sep"></span>
          <span class="dt-gsc-stat">CTR <b>${orgDetail.ctr}%</b></span>
          <span class="dt-gsc-sep"></span>
          <span class="dt-gsc-stat" data-tip="Vị trí thứ hạng tự nhiên trung bình của Website trên Google Search Console">Hạng TB <b>#${orgDetail.organicAvgPosition ?? '-'}</b></span>
        </div>
      </div>`
    : '';

  let closeVariantsHtml = '';
  if (item._sharedVolWith || item.closeVariantOf) {
    const primaryRef = item._sharedVolWith || item.closeVariantOf;
    closeVariantsHtml = `<div class="dt-variant-strip">
      🔗 <b>Biến thể gộp chung Volume (Gốc Google Ads):</b> Từ khóa này dùng chung rổ Volume <b>${fmtNum(item.avgMonthlySearches)}</b>/tháng với từ chính <b style="color:var(--pt-flt-text)">“${esc(primaryRef)}”</b>${item._sharedVolWith ? ' (đã tự khử trùng trên thẻ KPI Tổng Lượt Tìm)' : ''}.
    </div>`;
  } else if (
    (Array.isArray(item._sharedVolSiblings) && item._sharedVolSiblings.length > 0) ||
    (Array.isArray(item.closeVariants) && item.closeVariants.length > 0)
  ) {
    const mergedList = Array.from(
      new Set([...(item._sharedVolSiblings || []), ...(item.closeVariants || [])])
    );
    closeVariantsHtml = `<div class="dt-variant-strip">
      🔗 <b>Google Ads gộp chung rổ Volume (${fmtNum(item.avgMonthlySearches)}/tháng) với biến thể:</b> <b style="color:var(--pt-flt-text)">${esc(mergedList.join(', '))}</b>
    </div>`;
  }

  document.getElementById('dtContent').innerHTML = `
    <div class="dt-overview-panel">
      <div class="dt-kpi-grid">
        <div class="dt-kpi-card">
          <div class="dt-kpi-label" data-tip="Lượng tìm kiếm trung bình/tháng gốc (avgMonthlySearches) từ Google Ads API">Volume TB / Tháng</div>
          <div class="dt-kpi-val-row">
            <span class="dt-kpi-val">${fmtNum(item.avgMonthlySearches)}</span>
            ${buildVolumeStaleBadgeHtml(item, true)}
          </div>
          <div class="dt-kpi-sub ${peakTipText ? 'is-peak' : ''}" ${peakTipText ? `data-tip="${esc(peakTipText)}"` : ''}>${esc(peakSummarySub)}</div>
        </div>

        <div class="dt-kpi-card">
          <div class="dt-kpi-label">Xu hướng tìm kiếm</div>
          <div class="dt-trend-rows">
            <div class="dt-trend-row">
              <span class="dt-trend-lbl">Biến động 3T</span>
              ${delta3mBadge}
            </div>
            <div class="dt-trend-row">
              <span class="dt-trend-lbl">Cùng kỳ (YoY)</span>
              ${deltaYoyBadge}
            </div>
          </div>
        </div>

        <div class="dt-kpi-card">
          <div class="dt-kpi-label" data-tip="Mức độ cạnh tranh đấu thầu quảng cáo (0–100) gốc từ Google Ads API">Cạnh tranh Ads</div>
          <div class="dt-kpi-val-row">
            <span class="comp-pill comp-${esc(compKey)}" style="font-size:12px;padding:2px 8px;">${esc(compLabelVi)}</span>
            ${compIdxNum != null ? `<span class="dt-comp-idx">${compIdxNum}<span style="font-weight:500;color:var(--text-muted);font-size:11px;">/100</span></span>` : ''}
          </div>
          <div class="dt-comp-track">
            <div class="dt-comp-fill" style="width:${compIdxNum ?? 0}%;background:${compBarColor};"></div>
          </div>
        </div>

        <div class="dt-kpi-card">
          <div class="dt-kpi-label" data-tip="CPC Trung bình gốc (averageCpcMicros) và khoảng giá thầu đầu trang từ Google Ads API">${hasAvgCpc ? 'CPC Trung bình gốc' : 'Giá thầu đầu trang'}</div>
          <div class="dt-kpi-val-row">
            <span class="dt-kpi-val is-cpc">${esc(cpcMainDisplay)}</span>
          </div>
          <div class="dt-kpi-sub">${esc(cpcMainSub)}</div>
        </div>
      </div>
      ${gscDetailStripHtml}
      ${closeVariantsHtml}
      ${chartHtml}
    </div>
    ${serpHtml}
  `;

  document.getElementById('detailModal').classList.add('open');
}

// Native Multi-Sheet Excel (.xlsx), Direct Google Sheets Copy & CSV Export
function setExportButtonLabel(btnOrId, labelText) {
  const el = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
  if (!el) return;
  const cleanText = String(labelText || '').replace(/^⬇\s*/, '');
  const lbl = el.querySelector('.export-btn-lbl');
  if (lbl) lbl.textContent = cleanText;
  else el.textContent = cleanText;
}

function getExportButtonLabel(btnOrId) {
  const el = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
  if (!el) return '';
  const lbl = el.querySelector('.export-btn-lbl');
  return lbl ? lbl.textContent : el.textContent;
}

function closeAllExportMenus(exceptWrapId = '') {
  document.querySelectorAll('.export-split-wrap.open').forEach((el) => {
    if (!exceptWrapId || el.id !== exceptWrapId) {
      el.classList.remove('open');
    }
  });
}

function toggleExportFormatMenu(event, wrapId = 'topExportDropdown') {
  event?.stopPropagation();
  const wrap = document.getElementById(wrapId);
  if (!wrap) return;
  closeAllExportMenus(wrapId);
  wrap.classList.toggle('open');
}

function fmtShortDateVi(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

async function copyTableForGoogleSheets(forceSelectedOnly = false) {
  closeAllExportMenus();

  if ((state.workspaceMode === 'youtube' || state.workspaceMode === 'ads_transparency') && window.copyYouTubeForGoogleSheets) {
    await window.copyYouTubeForGoogleSheets();
    return;
  }

  if (state.workspaceMode === 'gsc' && window.copyGscForGoogleSheets) {
    await window.copyGscForGoogleSheets(forceSelectedOnly);
    return;
  }
  if (
    (state.workspaceMode === 'ga4' ||
      state.workspaceMode === 'full_funnel' ||
      state.workspaceMode === 'ga4_custom') &&
    window.copyGa4ForGoogleSheets
  ) {
    await window.copyGa4ForGoogleSheets(forceSelectedOnly);
    return;
  }

  const useSelected = forceSelectedOnly || state.selectedSet.size > 0;
  const rowsToExport = useSelected
    ? state.filteredKeywords.filter((k) => state.selectedSet.has(k.keyword))
    : state.filteredKeywords;

  if (rowsToExport.length === 0) {
    showToast('Không có dữ liệu nào trong bảng để sao chép sang Google Sheets.', 'error');
    return;
  }

  const isSerpMode = state.workspaceMode === 'serp_list';
  const targetDomain =
    state.activeProject?.domain ||
    rowsToExport.find((r) => r.serpData?.checkedDomain)?.serpData?.checkedDomain ||
    (isSerpMode ? document.getElementById('inpSerpListDomain')?.value?.trim() : '') ||
    state.rankTargetDomain ||
    '';

  const rows2D = [];

  if (isSerpMode) {
    // 1. Check Rank Raw Table
    const hasAnyVolume = rowsToExport.some(
      (it) => it.avgMonthlySearches !== null && it.avgMonthlySearches !== undefined
    );
    const monthHeaders = hasAnyVolume
      ? (rowsToExport.find((r) => Array.isArray(r.monthly) && r.monthly.length > 0)?.monthly || []).map((m) => m.label)
      : [];

    const headers = [
      '#',
      'Từ khóa',
      'Vị trí (Rank)',
      'Trang Google',
      'Nhóm Thứ hạng',
      'URL Đang Rank',
      'Tiêu đề Trang trên Google',
      'Cảnh báo Trùng URL (Cannibalization)',
      'Đối thủ Top #1 Google',
    ];
    if (hasAnyVolume) {
      headers.push(
        'Volume TB / Tháng',
        'Nguồn Volume',
        'Tháng Cao điểm',
        'Thay đổi 3 tháng (%)',
        'Thay đổi cùng kỳ YoY (%)',
        ...monthHeaders.map((mh) => fmtMonthLabelVi(mh, 'long'))
      );
    }
    rows2D.push(headers);

    rowsToExport.forEach((item, idx) => {
      const sd = item.serpData || {};
      const pool = sd.rankedPool || sd.topResults || [];
      const checkedDom = sd.checkedDomain || targetDomain;
      const depth = sd.checkedDepth || 100;
      const rNum = sd.ownDomainRank != null && Number.isFinite(Number(sd.ownDomainRank)) ? Number(sd.ownDomainRank) : null;

      let rankVal = '';
      let pageLbl = '';
      let tierLbl = 'Chưa gắn domain';
      if (rNum != null) {
        const page = Math.max(1, Math.ceil(rNum / 10));
        rankVal = rNum;
        pageLbl = `Trang ${page}`;
        tierLbl =
          rNum <= 3
            ? 'Top 1-3'
            : rNum <= 5
              ? 'Top 4-5 (KPI Top 5)'
              : rNum <= 10
                ? 'Top 6-10 (Trang 1)'
                : rNum <= 30
                  ? 'Top 11-30 (Trang 2-3)'
                  : 'Top 31-100';
      } else if (checkedDom) {
        rankVal = `>${depth}`;
        pageLbl = `Ngoài Top ${depth}`;
        tierLbl = `Ngoài Top ${depth}`;
      }

      const cleanOwnUrl = cleanSerpTrackingUrl(sd.ownDomainUrl || '');
      const ownKey = normalizeCanonicalUrlKey(cleanOwnUrl);
      const ownHit = cleanOwnUrl
        ? pool.find((h) => normalizeCanonicalUrlKey(h.url) === ownKey) ||
          pool.find((h) => Number(h.position) === rNum)
        : null;
      const ownTitle = ownHit?.title || '';

      const extraHits = [];
      if (checkedDom && cleanOwnUrl) {
        const seenKeys = new Set([ownKey]);
        for (const h of pool) {
          if (!h.url || !h.domain) continue;
          if (!(h.domain === checkedDom || h.domain.endsWith('.' + checkedDom))) continue;
          const hk = normalizeCanonicalUrlKey(h.url);
          if (!hk || seenKeys.has(hk)) continue;
          seenKeys.add(hk);
          extraHits.push(`#${h.position}: ${cleanSerpTrackingUrl(h.url)}`);
        }
      }

      const row = [
        item.listIndex != null ? Number(item.listIndex) + 1 : idx + 1,
        item.keyword || '',
        rankVal,
        pageLbl,
        tierLbl,
        cleanOwnUrl,
        ownTitle,
        extraHits.length > 0 ? `${extraHits.length} URL trùng (${extraHits.join(' | ')})` : '',
        sd.topResults?.[0]?.domain || '',
      ];

      if (hasAnyVolume) {
        const hasVol = item.avgMonthlySearches !== null && item.avgMonthlySearches !== undefined;
        const archDate = fmtShortDateVi(item.metricsArchivedAt);
        const volSrc = !hasVol
          ? ''
          : item.metricsFromArchive
            ? archDate
              ? `Cũ (${archDate})`
              : 'Dữ liệu cũ (>30 ngày)'
            : 'Mới (≤30 ngày)';
        const monthMap = new Map((item.monthly || []).map((m) => [m.label, Number(m.searches || 0)]));

        row.push(
          hasVol ? Number(item.avgMonthlySearches) : '',
          volSrc,
          fmtMonthLabelVi(item.peakMonth || '', 'long'),
          hasVol ? formatRawDeltaExportValue(item.threeMonthChangePct, item.threeMonthChangeInf) : '',
          hasVol ? formatRawDeltaExportValue(item.yoyChangePct, item.yoyChangeInf) : '',
          ...monthHeaders.map((mh) => (hasVol && monthMap.has(mh) ? monthMap.get(mh) : ''))
        );
      }

      rows2D.push(row);
    });
  } else if (state.viewMode === 'cluster') {
    // 2. Topic Cluster Plan View (Gom Cụm Trang Đích)
    const effectiveItems = state.showInferred ? rowsToExport : rowsToExport.filter(isItemAiOrManual);
    const sourceList = effectiveItems.length > 0 ? effectiveItems : rowsToExport;
    const clustersMap = new Map();

    for (const item of sourceList) {
      const key = `${item.clusterName || item.keyword}||${item.pageType || 'Category'}`;
      if (!clustersMap.has(key)) {
        clustersMap.set(key, {
          clusterName: item.clusterName || item.keyword,
          pageType: item.pageType || 'Category',
          intent: item.intent || 'Commercial',
          suggestedSlug: item.aiAnalysis?.suggestedSlug || '',
          hasAi: false,
          hasManual: false,
          members: [],
          seenVolBuckets: new Set(),
          totalVolume: 0,
        });
      }
      const grp = clustersMap.get(key);
      grp.members.push(item);
      const bKey = item._volBucketKey || item.closeVariantOf || item.keyword;
      if (!bKey || !grp.seenVolBuckets.has(bKey)) {
        if (bKey) grp.seenVolBuckets.add(bKey);
        grp.totalVolume += Number(item.avgMonthlySearches || 0);
      }
      if (item.aiAnalysis?.manualAssigned) grp.hasManual = true;
      else if (isItemAiOrManual(item)) grp.hasAi = true;
      if (!grp.suggestedSlug && item.aiAnalysis?.suggestedSlug) {
        grp.suggestedSlug = item.aiAnalysis.suggestedSlug;
      }
    }

    const clusters = Array.from(clustersMap.values()).sort((a, b) => {
      const aiA = a.hasAi || a.hasManual ? 1 : 0;
      const aiB = b.hasAi || b.hasManual ? 1 : 0;
      if (aiA !== aiB) return aiB - aiA;
      return b.totalVolume - a.totalVolume;
    });

    rows2D.push([
      '#',
      'Cụm Chủ đề / Trang Đích Đề xuất',
      'Từ khóa Trụ cột (Pillar)',
      'Volume Từ Trụ cột',
      'Loại Trang Đích SEO',
      'Search Intent',
      'Tổng Volume Cụm',
      'Số Từ khóa',
      'URL Slug Gợi ý',
      'Danh sách Từ khóa Thành viên trong Cụm',
    ]);

    clusters.forEach((c, idx) => {
      c.members.sort((a, b) => Number(b.avgMonthlySearches || 0) - Number(a.avgMonthlySearches || 0));
      const pillar = c.members[0] || {};
      const membersStr = c.members.map((m) => `${m.keyword} (${Number(m.avgMonthlySearches || 0)})`).join(', ');
      rows2D.push([
        idx + 1,
        c.clusterName || '',
        pillar.keyword || '',
        pillar.avgMonthlySearches != null ? Number(pillar.avgMonthlySearches) : 0,
        PAGE_TYPE_LABELS[c.pageType] || c.pageType || '',
        INTENT_LABELS[c.intent] || c.intent || '',
        c.totalVolume,
        c.members.length,
        c.suggestedSlug || '',
        membersStr,
      ]);
    });
  } else {
    // 3. Detailed Keyword Research & Project Table (Flat Mode)
    const projOvCopy =
      state.workspaceMode === 'project' && state.projectAnalyticsOverlay?.hasData
        ? state.projectAnalyticsOverlay
        : null;
    const hasProjGscCopy = Boolean(
      projOvCopy && (projOvCopy.matchedKwCount > 0 || Object.keys(projOvCopy.keywordGscMap || {}).length > 0)
    );
    const hasAnySerp =
      rowsToExport.some((it) => Boolean(it.serpData)) ||
      Boolean(
        hasProjGscCopy &&
          rowsToExport.some((it) => Boolean(projOvCopy.keywordGscMap?.[String(it.keyword || '').toLowerCase()]?.topPage))
      );
    const hasAnyAi = rowsToExport.some(isItemAiOrManual);
    const monthHeaders = (rowsToExport.find((r) => Array.isArray(r.monthly) && r.monthly.length > 0)?.monthly || []).map(
      (m) => m.label
    );

    const headers = ['#', 'Từ khóa (Gốc Google Ads)', 'Nhóm Từ', 'Volume TB / Tháng', 'Dùng chung Volume với (Google Ads)'];
    if (hasProjGscCopy) {
      headers.push('Clicks GSC (28N)', 'Impressions GSC (28N)');
    }
    if (hasAnySerp) {
      headers.push('Vị trí (Rank)', 'URL Đang Rank');
      if (projOvCopy && Object.keys(projOvCopy.urlPerfMap || {}).length > 0) {
        headers.push('GA4 Organic Sessions (URL)', 'GA4 Key Events (URL)');
      }
    }
    headers.push(
      'Thay đổi 3 tháng (%)',
      'Thay đổi cùng kỳ YoY (%)',
      'Cạnh tranh Ads',
      'Chỉ số Cạnh tranh (0-100)',
      'CPC Trung bình (VNĐ)',
      'CPC Thấp (VNĐ)',
      'CPC Cao (VNĐ)',
      'Impressions GSC',
      'Organic average position',
      'Tháng Cao điểm'
    );
    if (state.showInferred) {
      headers.push(
        '[Tự suy] Cụm Chủ đề Gợi ý',
        '[Tự suy] Loại Trang SEO',
        '[Tự suy] Search Intent',
        '[Tự suy] Thương hiệu',
        '[Tự suy] Phân khúc Giá',
        '[AI / SERP] URL Gợi ý'
      );
    } else if (hasAnyAi) {
      headers.push('[AI / Gán] Cụm Chủ đề', '[AI / Gán] Loại Trang SEO', '[AI / SERP] URL Gợi ý');
    }
    for (const mh of monthHeaders) {
      headers.push(fmtMonthLabelVi(mh, 'long'));
    }
    rows2D.push(headers);

    rowsToExport.forEach((item, idx) => {
      const hasVol = item.avgMonthlySearches !== null && item.avgMonthlySearches !== undefined;
      const row = [
        idx + 1,
        item.keyword || '',
        isKeywordSeed(item) ? 'Từ gốc' : '',
        hasVol ? Number(item.avgMonthlySearches) : '',
        item._sharedVolWith || item.closeVariantOf || '',
      ];

      const gscCopyHit = hasProjGscCopy ? projOvCopy.keywordGscMap?.[String(item.keyword || '').toLowerCase()] : null;
      if (hasProjGscCopy) {
        row.push(gscCopyHit ? Number(gscCopyHit.clicks || 0) : '', gscCopyHit ? Number(gscCopyHit.impressions || 0) : '');
      }

      if (hasAnySerp) {
        const sd = item.serpData;
        const cleanUrl = cleanSerpTrackingUrl(sd?.ownDomainUrl || gscCopyHit?.topPage || '');
        if (sd) {
          const rankVal =
            sd.ownDomainRank != null
              ? Number(sd.ownDomainRank)
              : sd.checkedDomain || targetDomain
                ? `>${sd.checkedDepth || 100}`
                : '';
          row.push(rankVal, cleanUrl);
        } else if (gscCopyHit?.topPage) {
          row.push(Number(gscCopyHit.position || 0), cleanUrl);
        } else {
          row.push('', '');
        }
        if (projOvCopy && Object.keys(projOvCopy.urlPerfMap || {}).length > 0) {
          const uPerf = cleanUrl ? projOvCopy.urlPerfMap[normalizeProjectCanonicalPathClient(cleanUrl)] : null;
          row.push(
            uPerf?.ga4Sessions != null ? Number(uPerf.ga4Sessions) : '',
            uPerf?.conversions != null ? Number(uPerf.conversions) : ''
          );
        }
      }

      const compKey = item.competition || 'UNSPECIFIED';
      const orgExp = resolveItemOrganicMetrics(item);
      row.push(
        hasVol ? formatRawDeltaExportValue(item.threeMonthChangePct, item.threeMonthChangeInf) : '',
        hasVol ? formatRawDeltaExportValue(item.yoyChangePct, item.yoyChangeInf) : '',
        compKey === 'UNSPECIFIED' ? '' : COMP_LABELS[compKey] === 'TB' ? 'Trung bình' : (COMP_LABELS[compKey] || compKey),
        item.competitionIndex != null ? Number(item.competitionIndex) : '',
        item.avgCpc != null && item.avgCpc > 0 ? Number(item.avgCpc) : '',
        item.lowBid != null && item.lowBid > 0 ? Number(item.lowBid) : '',
        item.highBid != null && item.highBid > 0 ? Number(item.highBid) : '',
        orgExp?.hasGscHit ? Number(orgExp.impressions || 0) : '',
        orgExp?.organicAvgPosition != null && orgExp.organicAvgPosition > 0 ? Number(orgExp.organicAvgPosition) : '',
        fmtMonthLabelVi(item.peakMonth || '', 'long')
      );

      const cleanRankUrl = cleanSerpTrackingUrl(item.serpData?.ownDomainUrl || '');
      if (state.showInferred) {
        row.push(
          item.clusterName || '',
          PAGE_TYPE_LABELS[item.pageType] || item.pageType || '',
          INTENT_LABELS[item.intent] || item.intent || '',
          item.brand || '',
          item.priceSegment || '',
          item.aiAnalysis?.suggestedSlug || cleanRankUrl || ''
        );
      } else if (hasAnyAi) {
        const hasItemAi = isItemAiOrManual(item);
        row.push(
          hasItemAi ? (item.clusterName || '') : '',
          hasItemAi ? (PAGE_TYPE_LABELS[item.pageType] || item.pageType || '') : '',
          item.aiAnalysis?.suggestedSlug || cleanRankUrl || ''
        );
      }

      const monthMap = new Map((item.monthly || []).map((m) => [m.label, Number(m.searches || 0)]));
      for (const mh of monthHeaders) {
        row.push(monthMap.has(mh) ? monthMap.get(mh) : '');
      }

      rows2D.push(row);
    });
  }

  try {
    await copyRows2DForGoogleSheets(rows2D);
    const copiedDataCount = Math.max(0, rows2D.length - 1);
    const unitLabel = !isSerpMode && state.viewMode === 'cluster' ? 'cụm trang đích' : 'dòng dữ liệu thô';
    showToast(
      `📋 Đã copy ${fmtNum(copiedDataCount)} ${unitLabel} — Sang Google Sheets bấm Ctrl + V để dán ngay (giữ chuẩn 100% số nguyên)!`,
      'success'
    );
  } catch {
    showToast('Không thể sao chép dữ liệu tự động trên trình duyệt này.', 'error');
  }
}

function buildAsciiFileSlug(rawStr, fallback = 'seo') {
  const noAcc = stripAccentsClient(String(rawStr || ''))
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  return noAcc || fallback;
}

function compactItemForExcelExport(item) {
  let lightSerp = null;
  if (item.serpData) {
    const sd = item.serpData;
    const checkedDom = sd.checkedDomain || '';
    const pool = sd.rankedPool || sd.topResults || [];
    // Keep only top #1 competitor + own domain hits so 10,000-row export payload stays tiny & fast
    const relevantPool = checkedDom
      ? pool
          .filter(
            (h) =>
              h &&
              h.domain &&
              (h.domain === checkedDom || h.domain.endsWith('.' + checkedDom))
          )
          .map((h) => ({ position: h.position, url: h.url, domain: h.domain, title: h.title }))
      : [];
    lightSerp = {
      provider: sd.provider,
      checkedDepth: sd.checkedDepth || 100,
      checkedDomain: checkedDom,
      ownDomainRank: sd.ownDomainRank,
      ownDomainUrl: sd.ownDomainUrl || '',
      topResults: sd.topResults?.length
        ? [{ position: sd.topResults[0].position, domain: sd.topResults[0].domain, url: sd.topResults[0].url }]
        : [],
      rankedPool: relevantPool,
    };
  }

  const orgExcel = resolveItemOrganicMetrics(item);
  return {
    keyword: item.keyword,
    listIndex: item.listIndex,
    isSeed: isKeywordSeed(item),
    avgMonthlySearches: item.avgMonthlySearches,
    metricsFromArchive: Boolean(item.metricsFromArchive),
    metricsArchivedAt: item.metricsArchivedAt || null,
    competition: item.competition,
    competitionIndex: item.competitionIndex,
    avgCpc: item.avgCpc ?? null,
    lowBid: item.lowBid,
    highBid: item.highBid,
    sharedVolWith: item._sharedVolWith || item.closeVariantOf || '',
    volBucketKey: item._volBucketKey || item.closeVariantOf || item.keyword || '',
    peakMonth: item.peakMonth,
    trendPct: item.trendPct,
    trendStatus: item.trendStatus,
    threeMonthChangePct: item.threeMonthChangePct ?? null,
    threeMonthChangeInf: Boolean(item.threeMonthChangeInf),
    yoyChangePct: item.yoyChangePct ?? null,
    yoyChangeInf: Boolean(item.yoyChangeInf),
    gscImpressions: orgExcel?.hasGscHit ? Number(orgExcel.impressions || 0) : null,
    organicAvgPosition: orgExcel?.organicAvgPosition ?? null,
    clusterName: item.clusterName,
    pageType: item.pageType,
    intent: item.intent,
    brand: item.brand,
    priceSegment: item.priceSegment,
    aiAnalysis: item.aiAnalysis ? { suggestedSlug: item.aiAnalysis.suggestedSlug || '' } : null,
    monthly: Array.isArray(item.monthly)
      ? item.monthly.map((m) => ({ label: m.label, month: m.month, year: m.year, searches: m.searches }))
      : [],
    serpData: lightSerp,
  };
}

async function exportExcelWorkbook(forceSelectedOnly = false) {
  closeAllExportMenus();

  if ((state.workspaceMode === 'youtube' || state.workspaceMode === 'ads_transparency') && window.exportYouTubeExcel) {
    await window.exportYouTubeExcel();
    return;
  }

  if (state.workspaceMode === 'gsc' && window.exportGscExcel) {
    await window.exportGscExcel(forceSelectedOnly);
    return;
  }
  if (
    (state.workspaceMode === 'ga4' ||
      state.workspaceMode === 'full_funnel' ||
      state.workspaceMode === 'ga4_custom') &&
    window.exportGa4Excel
  ) {
    await window.exportGa4Excel(forceSelectedOnly);
    return;
  }

  const useSelected = forceSelectedOnly || state.selectedSet.size > 0;
  const rowsToExport = useSelected
    ? state.filteredKeywords.filter((k) => state.selectedSet.has(k.keyword))
    : state.filteredKeywords;

  if (rowsToExport.length === 0) {
    showToast('Không có dữ liệu nào trong bảng để xuất file Excel.', 'error');
    return;
  }

  const isSerpMode = state.workspaceMode === 'serp_list';
  const targetDomain =
    state.activeProject?.domain ||
    rowsToExport.find((r) => r.serpData?.checkedDomain)?.serpData?.checkedDomain ||
    (isSerpMode ? document.getElementById('inpSerpListDomain')?.value?.trim() : '') ||
    state.rankTargetDomain ||
    '';

  const dateTag = new Date().toISOString().slice(0, 10);
  const contextName = isSerpMode
    ? targetDomain || state.activeHistoryEntry?.queryLabel || rowsToExport[0]?.keyword || 'check-rank'
    : state.activeProject?.name || state.activeHistoryEntry?.queryLabel || rowsToExport[0]?.keyword || 'tu-khoa';
  const filePrefix = isSerpMode ? 'Check-Rank-SEO' : 'Tu-Khoa-SEO';
  const fileName = `${filePrefix}-${buildAsciiFileSlug(contextName)}-${dateTag}.xlsx`;

  const btnTop = document.getElementById('btnTopExportXlsx');
  const btnTbl = document.getElementById('btnTableExportXlsx');
  const origTop = getExportButtonLabel(btnTop);
  const origTbl = getExportButtonLabel(btnTbl);
  if (btnTop) {
    btnTop.disabled = true;
    setExportButtonLabel(btnTop, '⏳ Đang tạo .xlsx...');
  }
  if (btnTbl) {
    btnTbl.disabled = true;
    setExportButtonLabel(btnTbl, '⏳ Đang xuất...');
  }

  try {
    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: state.workspaceMode,
        viewMode: state.viewMode,
        showInferred: state.showInferred,
        projectName: state.activeProject?.name || '',
        queryLabel: state.activeHistoryEntry?.queryLabel || '',
        targetDomain,
        deviceBreakdown: state.deviceBreakdown || null,
        items: rowsToExport.map(compactItemForExcelExport),
      }),
    });

    if (!resp.ok) {
      let errMsg = `Lỗi xuất Excel (HTTP ${resp.status})`;
      try {
        const errJson = await resp.json();
        if (errJson?.message) errMsg = errJson.message;
      } catch {
        // ignore parse error
      }
      throw new Error(errMsg);
    }

    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    const sheetDesc = isSerpMode
      ? '3 Sheet: Bảng Check Rank • Gom Nhóm URL • Thống kê Thứ hạng'
      : '3 Sheet: Danh sách Từ khóa • Gom Cụm Trang Đích • Tổng quan';
    showToast(`Đã xuất ${fmtNum(rowsToExport.length)} dòng ra file Excel (.xlsx — ${sheetDesc})!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btnTop) {
      btnTop.disabled = false;
      setExportButtonLabel(btnTop, origTop);
    }
    if (btnTbl) {
      btnTbl.disabled = false;
      setExportButtonLabel(btnTbl, origTbl);
    }
  }
}

// Excel CSV Export (UTF-8 BOM so Microsoft Excel renders Vietnamese accents properly)
function exportCsvExcel(forceSelectedOnly = false) {
  closeAllExportMenus();
  if ((state.workspaceMode === 'youtube' || state.workspaceMode === 'ads_transparency') && window.exportYouTubeCsv) {
    window.exportYouTubeCsv();
    return;
  }
  if (state.workspaceMode === 'gsc' && window.exportGscCsv) {
    window.exportGscCsv(forceSelectedOnly);
    return;
  }
  if (
    (state.workspaceMode === 'ga4' ||
      state.workspaceMode === 'full_funnel' ||
      state.workspaceMode === 'ga4_custom') &&
    window.exportGa4Csv
  ) {
    window.exportGa4Csv(forceSelectedOnly);
    return;
  }
  const useSelected = forceSelectedOnly || state.selectedSet.size > 0;
  const rowsToExport = useSelected
    ? state.filteredKeywords.filter((k) => state.selectedSet.has(k.keyword))
    : state.filteredKeywords;

  if (rowsToExport.length === 0) {
    showToast('Không có dữ liệu từ khóa nào để xuất.', 'error');
    return;
  }

  const isSerpExport = state.workspaceMode === 'serp_list';
  const monthHeaders = (rowsToExport.find((r) => r.monthly?.length)?.monthly || []).map((m) => m.label);
  const rawHeaders = isSerpExport
    ? [
        '[GỐC API] Từ khóa',
        '[SERP] Vị trí (Rank)',
        '[SERP] URL Đang Lên Top',
        '[SERP] Tiêu đề URL Lên Top',
        '[GỐC API] Volume TB/Tháng',
        '[GỐC API] Thay đổi 3 tháng (%)',
        '[GỐC API] Thay đổi cùng kỳ YoY (%)',
        '[GỐC API] Tháng Cao điểm',
      ]
    : [
        '[GỐC API] Từ khóa',
        '[GỐC API] Volume TB/Tháng',
        '[GỐC API] Dùng chung Volume với (Google Ads)',
        '[GỐC API] Thay đổi 3 tháng (%)',
        '[GỐC API] Thay đổi cùng kỳ YoY (%)',
        '[SERP] Vị trí (Rank)',
        '[SERP] URL Đang Lên Top',
        '[GỐC API] Cạnh tranh Ads',
        '[GỐC API] Chỉ số Cạnh tranh (0-100)',
        '[GỐC API] CPC Trung bình (VND)',
        '[GỐC API] CPC Thấp (VND)',
        '[GỐC API] CPC Cao (VND)',
        '[GỐC GSC] Impressions GSC',
        '[GỐC GSC] Organic average position',
        '[GỐC API] Tháng Cao điểm',
      ];
  const inferredHeaders = state.showInferred
    ? [
        '[TỰ SUY] Cụm Chủ đề Gợi ý',
        '[TỰ SUY] Loại Trang Đích SEO',
        '[TỰ SUY] Search Intent',
        '[TỰ SUY] Thương hiệu Tách từ',
        '[TỰ SUY] Phân khúc Giá Tách từ',
        '[AI / SERP] URL Gợi ý hoặc Hiện tại',
      ]
    : [];
  const headers = [
    ...rawHeaders,
    ...inferredHeaders,
    ...monthHeaders.map((mh) => `[GỐC API] ${fmtMonthLabelVi(mh, 'long')}`),
  ];

  const csvEscape = (v) => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const lines = [headers.map(csvEscape).join(',')];
  for (const item of rowsToExport) {
    const monthMap = new Map((item.monthly || []).map((m) => [m.label, m.searches]));
    const sd = item.serpData;
    const rankCsvVal =
      sd?.ownDomainRank != null
        ? Number(sd.ownDomainRank)
        : sd?.checkedDomain
          ? `>${sd.checkedDepth || 100}`
          : '';
    const pool = sd?.rankedPool || sd?.topResults || [];
    const cleanCsvOwnUrl = cleanSerpTrackingUrl(sd?.ownDomainUrl || '');
    const ownHit = cleanCsvOwnUrl
      ? pool.find((h) => normalizeCanonicalUrlKey(h.url) === normalizeCanonicalUrlKey(cleanCsvOwnUrl))
      : null;
    const orgCsv = resolveItemOrganicMetrics(item);
    const rawCols = isSerpExport
      ? [
          item.keyword,
          rankCsvVal,
          cleanCsvOwnUrl,
          ownHit?.title || '',
          item.avgMonthlySearches ?? '',
          formatRawDeltaExportValue(item.threeMonthChangePct, item.threeMonthChangeInf),
          formatRawDeltaExportValue(item.yoyChangePct, item.yoyChangeInf),
          fmtMonthLabelVi(item.peakMonth || '', 'long'),
        ]
      : [
          item.keyword,
          item.avgMonthlySearches ?? '',
          item._sharedVolWith || item.closeVariantOf || '',
          formatRawDeltaExportValue(item.threeMonthChangePct, item.threeMonthChangeInf),
          formatRawDeltaExportValue(item.yoyChangePct, item.yoyChangeInf),
          rankCsvVal,
          cleanCsvOwnUrl,
          item.competition === 'UNSPECIFIED' ? '' : (item.competition || ''),
          item.competitionIndex ?? '',
          item.avgCpc ?? '',
          item.lowBid ?? '',
          item.highBid ?? '',
          orgCsv?.hasGscHit ? Number(orgCsv.impressions || 0) : '',
          orgCsv?.organicAvgPosition ?? '',
          fmtMonthLabelVi(item.peakMonth || '', 'long'),
        ];
    const inferredCols = state.showInferred
      ? [
          item.clusterName || '',
          PAGE_TYPE_LABELS[item.pageType] || item.pageType,
          INTENT_LABELS[item.intent] || item.intent,
          item.brand || '',
          item.priceSegment || '',
          item.aiAnalysis?.suggestedSlug || cleanCsvOwnUrl || '',
        ]
      : [];
    const row = [
      ...rawCols,
      ...inferredCols,
      ...monthHeaders.map((mh) => monthMap.get(mh) ?? ''),
    ];
    lines.push(row.map(csvEscape).join(','));
  }

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const slug = (state.activeProject?.name || 'keyword-plan').replace(/[^a-zA-Z0-9_-]+/g, '-');
  link.href = URL.createObjectURL(blob);
  link.download = `SEO-Tu-Khoa-${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  showToast(`Đã xuất ${rowsToExport.length} từ khóa ra file CSV mở chuẩn trên Excel!`, 'success');
}

// Project Modal
function openProjectModal(isEdit = false) {
  state.editingProject = Boolean(isEdit && state.activeProject);
  clearFieldError(document.getElementById('inpProjName'));
  document.getElementById('projModalTitle').textContent = state.editingProject
    ? 'Chỉnh sửa Thông tin Dự án'
    : 'Tạo Dự án / Ngành hàng Mới';
  document.getElementById('inpProjName').value = state.editingProject ? state.activeProject.name : '';
  document.getElementById('inpProjDomain').value = state.editingProject ? state.activeProject.domain : '';
  document.getElementById('inpProjNotes').value = state.editingProject ? state.activeProject.notes : '';
  document.getElementById('btnDeleteProj').style.display = state.editingProject ? 'inline-flex' : 'none';
  document.getElementById('projectModal').classList.add('open');
}

async function saveProjectModal() {
  const name = document.getElementById('inpProjName').value.trim();
  const domain = document.getElementById('inpProjDomain').value.trim();
  const notes = document.getElementById('inpProjNotes').value.trim();
  if (!name) {
    flagEmptyInput('inpProjName', 'Vui lòng nhập tên dự án / ngành hàng.');
    return;
  }
  try {
    if (state.editingProject && state.activeProject) {
      const res = await apiFetch(`/api/projects/${state.activeProject.id}`, {
        method: 'PATCH',
        body: { name, domain, notes },
      });
      state.projects = res.projects;
      state.activeProject = res.project;
      renderProjectSidebar();
      updateProjectHeader();
      renderProjectRankStats();
      if (res.project?.domain) {
        fetchProjectAnalyticsOverlay(res.project.id, false);
      }
    } else {
      const res = await apiFetch('/api/projects', {
        method: 'POST',
        body: { name, domain, notes },
      });
      state.projects = res.projects;
      await selectProject(res.project.id);
    }
    closeModal('projectModal');
    showToast('Đã lưu thông tin dự án!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openSaveToProjectModal(onlySelected = false, customExternalItems = null, suggestedDomain = '') {
  if (Array.isArray(customExternalItems) && customExternalItems.length > 0) {
    state.customExternalSaveItems = customExternalItems;
  } else {
    state.customExternalSaveItems = null;
  }
  const useSelected = Boolean(onlySelected && state.selectedSet.size > 0);
  state.saveOnlySelectedFlag = useSelected;
  const itemsToSave = state.customExternalSaveItems
    ? state.customExternalSaveItems
    : useSelected
      ? state.keywords.filter((k) => state.selectedSet.has(k.keyword))
      : state.filteredKeywords;

  if (itemsToSave.length === 0) {
    showToast('Chưa có từ khóa nào để lưu vào dự án.', 'error');
    return;
  }

  document.getElementById('saveProjCountSummary').innerHTML = state.customExternalSaveItems
    ? `Sẽ lưu <b>${fmtNum(itemsToSave.length)} từ khóa đã chọn</b> vào dự án đích (tự động gộp chống trùng từ khóa).`
    : useSelected
      ? `Sẽ lưu <b>${fmtNum(itemsToSave.length)} từ khóa đang tích chọn</b> vào dự án đích (tự động gộp chống trùng từ khóa).`
      : `Sẽ lưu <b>${fmtNum(itemsToSave.length)} từ khóa đang hiển thị</b> vào dự án đích (tự động gộp chống trùng từ khóa).`;

  const sel = document.getElementById('selSaveTargetProj');
  const opts = state.projects.map(
    (p) => `<option value="${esc(p.id)}">📁 ${esc(p.name)} (đang có ${fmtNum(p.keywordCount || 0)} từ)</option>`
  );
  opts.push('<option value="__new__">➕ Tạo một Dự án mới ngay...</option>');
  sel.innerHTML = opts.join('');

  const defaultVal = state.projects.length > 0 ? state.projects[0].id : '__new__';
  sel.value = defaultVal;
  onChangeSaveTargetProj(defaultVal);

  const suggestedName = suggestedDomain || state.activeHistoryEntry?.queryLabel || '';
  document.getElementById('inpSaveNewProjName').value = suggestedName
    ? `Dự án ${suggestedName.charAt(0).toUpperCase() + suggestedName.slice(1)}`
    : '';
  document.getElementById('inpSaveNewProjDomain').value = suggestedDomain || '';
  clearFieldError(document.getElementById('inpSaveNewProjName'));
  document.getElementById('saveToProjectModal').classList.add('open');
}

function onChangeSaveTargetProj(val) {
  const box = document.getElementById('newSaveProjFields');
  if (box) box.style.display = val === '__new__' ? 'flex' : 'none';
}

async function confirmSaveToProject() {
  const selVal = document.getElementById('selSaveTargetProj').value;
  const itemsToSave = state.customExternalSaveItems
    ? state.customExternalSaveItems
    : state.saveOnlySelectedFlag
      ? state.keywords.filter((k) => state.selectedSet.has(k.keyword))
      : state.filteredKeywords;

  if (itemsToSave.length === 0) return;

  try {
    let targetProjectId = selVal;
    let targetProjName = '';

    if (selVal === '__new__') {
      const newName = document.getElementById('inpSaveNewProjName').value.trim();
      const newDom = document.getElementById('inpSaveNewProjDomain').value.trim();
      if (!newName) {
        flagEmptyInput('inpSaveNewProjName', 'Vui lòng đặt tên cho Dự án mới.');
        return;
      }
      const createdRes = await apiFetch('/api/projects', {
        method: 'POST',
        body: { name: newName, domain: newDom, notes: '' },
      });
      state.projects = createdRes.projects || [];
      targetProjectId = createdRes.project.id;
      targetProjName = createdRes.project.name;
    } else {
      targetProjName = state.projects.find((p) => p.id === selVal)?.name || 'Dự án';
    }

    const patchRes = await apiFetch(`/api/projects/${targetProjectId}/keywords`, {
      method: 'PATCH',
      body: { items: itemsToSave },
    });
    if (patchRes.projects) {
      state.projects = patchRes.projects;
    } else {
      const projListRes = await apiFetch('/api/projects');
      state.projects = projListRes.projects || [];
    }
    renderProjectSidebar();
    closeModal('saveToProjectModal');
    showToast(`Đã lưu ${fmtNum(itemsToSave.length)} từ khóa vào "${targetProjName}"!`, 'success');
  } catch (err) {
    showToast('Lỗi khi lưu vào dự án: ' + err.message, 'error');
  }
}

async function confirmDeleteProject() {
  if (!state.activeProject) return;
  if (!confirm(`Xóa vĩnh viễn dự án "${state.activeProject.name}" và toàn bộ từ khóa bên trong?`)) return;
  try {
    const res = await apiFetch(`/api/projects/${state.activeProject.id}`, { method: 'DELETE' });
    state.projects = res.projects || [];
    closeModal('projectModal');
    if (res.nextProject) {
      await selectProject(res.nextProject.id);
    } else {
      enterQuickCleanWorkspace(false);
    }
    showToast('Đã xóa dự án.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function switchSettingsTab(tabKey = 'ads') {
  const normalized = tabKey === 'seo' ? 'gsc' : tabKey;
  const valid = ['ads', 'gsc', 'ga4', 'serp', 'gemini', 'youtube', 'serpapi'];
  const target = valid.includes(normalized) ? normalized : 'ads';
  document.querySelectorAll('#settingsTabsNav .settings-tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.stab === target);
  });
  valid.forEach((k) => {
    const pane = document.getElementById(`stabPane-${k}`);
    if (pane) pane.classList.toggle('active', k === target);
  });
  const tabViewport = document.querySelector('#settingsModal .settings-tab-container');
  if (tabViewport) tabViewport.scrollTop = 0;
}

function updateSettingsTabStatusDots(settingsData = null) {
  const p = state.providers || {};
  const s = settingsData?.settings || {};

  const setDot = (id, stateCls) => {
    const el = document.getElementById(id);
    if (el) el.className = `stab-dot ${stateCls}`;
  };

  setDot('stabDot-ads', p.googleAds?.ready ? 'on' : s.googleClientId ? 'warn' : '');

  const gscIdDraft = document.getElementById('stGscGoogleClientId')?.value?.trim() || '';
  const gscSecDraft = document.getElementById('stGscGoogleClientSecret')?.value?.trim() || '';
  const hasGscCreds = Boolean((gscIdDraft && gscSecDraft) || p.gsc?.hasClientCredentials);
  setDot('stabDot-gsc', p.gsc?.configured ? 'on' : hasGscCreds ? 'warn' : '');

  const useGscForGa4 = document.getElementById('chkGa4UseGscOAuth')
    ? document.getElementById('chkGa4UseGscOAuth').checked
    : p.ga4?.sharesGscGateway !== false;
  const ga4IdDraft = document.getElementById('stGa4GoogleClientId')?.value?.trim() || '';
  const ga4SecDraft = document.getElementById('stGa4GoogleClientSecret')?.value?.trim() || '';
  const hasGa4Creds = useGscForGa4
    ? hasGscCreds
    : Boolean((ga4IdDraft && ga4SecDraft) || p.ga4?.hasClientCredentials);
  setDot('stabDot-ga4', p.ga4?.configured ? 'on' : hasGa4Creds ? 'warn' : '');

  setDot('stabDot-serp', p.serpHub?.configured ? 'on' : '');
  setDot('stabDot-gemini', p.gemini?.configured ? 'on' : '');
  setDot(
    'stabDot-youtube',
    p.youtube?.activeCount > 0 ? 'on' : p.youtube?.configured ? 'warn' : ''
  );
  setDot(
    'stabDot-serpapi',
    p.serpapi?.activeCount > 0 ? 'on' : p.serpapi?.configured ? 'warn' : ''
  );
}

// Settings Modal
async function openSettingsModal(initialTab = null) {
  try {
    const data = await apiFetch('/api/settings');
    const s = data.settings;
    document.getElementById('stRedirectUri').textContent = data.redirectUri;
    const pubUriRow = document.getElementById('stPublicRedirectUriRow');
    const pubUriCode = document.getElementById('stPublicRedirectUri');
    if (pubUriRow && pubUriCode) {
      if (data.publicRedirectUri && data.publicRedirectUri !== data.redirectUri) {
        pubUriCode.textContent = data.publicRedirectUri;
        pubUriRow.style.display = 'block';
      } else {
        pubUriRow.style.display = 'none';
      }
    }
    const locUri = data.localRedirectUri || data.redirectUri || '';
    for (const prefix of ['Gsc', 'Ga4']) {
      const locEl = document.getElementById(`st${prefix}LocalRedirectUri`);
      if (locEl) locEl.textContent = locUri;
      const pubRow = document.getElementById(`st${prefix}PublicRedirectRow`);
      const pubCode = document.getElementById(`st${prefix}PublicRedirectUri`);
      if (pubRow && pubCode) {
        if (data.publicRedirectUri) {
          pubCode.textContent = data.publicRedirectUri;
          pubRow.style.display = 'flex';
        } else {
          pubRow.style.display = 'none';
        }
      }
    }

    document.getElementById('stGoogleClientId').value = s.googleClientId || '';
    const gSecretEl = document.getElementById('stGoogleClientSecret');
    gSecretEl.classList.add('is-masked');
    gSecretEl.value = s.googleClientSecretMasked || '';

    const gscIdEl = document.getElementById('stGscGoogleClientId');
    if (gscIdEl) gscIdEl.value = s.googleGscClientId || '';
    const gscSecEl = document.getElementById('stGscGoogleClientSecret');
    if (gscSecEl) {
      gscSecEl.classList.add('is-masked');
      gscSecEl.value = s.googleGscClientSecretMasked || '';
    }

    const chkShared = document.getElementById('chkGa4UseGscOAuth');
    if (chkShared) chkShared.checked = s.ga4UseGscOAuth !== false;
    const ga4IdEl = document.getElementById('stGa4GoogleClientId');
    if (ga4IdEl) ga4IdEl.value = s.googleGa4ClientId || '';
    const ga4SecEl = document.getElementById('stGa4GoogleClientSecret');
    if (ga4SecEl) {
      ga4SecEl.classList.add('is-masked');
      ga4SecEl.value = s.googleGa4ClientSecretMasked || '';
    }
    updateServiceOAuthBadges();

    document.getElementById('stCustomerId').value = s.googleAdsCustomerId || '';
    document.getElementById('stLoginCustomerId').value = s.googleAdsLoginCustomerId || '';
    const serpProvEl = document.getElementById('stSerpProvider');
    if (serpProvEl) serpProvEl.value = s.serpProvider || 'auto';
    const emailInp = document.getElementById('inpSerperEmail');
    if (emailInp) emailInp.value = '';
    const serperEl = document.getElementById('stSerperKey');
    if (serperEl) {
      serperEl.classList.add('is-masked');
      serperEl.value = '';
    }
    const credInp = document.getElementById('inpSerperCredits');
    if (credInp) credInp.value = '2500';
    clearSerperTestStatus();
    if (data.serperPool) {
      state.serperPool = data.serperPool;
    }
    renderSerperAccountsTable();
    document.getElementById('stDfsLogin').value = s.dataForSeoLogin || '';
    const dfsPwEl = document.getElementById('stDfsPassword');
    dfsPwEl.classList.add('is-masked');
    dfsPwEl.value = s.dataForSeoPasswordMasked || '';
    const b64El = document.getElementById('stDfsBase64');
    if (b64El) b64El.value = '';
    clearDfsTestStatus();
    const gemLblEl = document.getElementById('inpGeminiQuickLabel');
    if (gemLblEl) gemLblEl.value = '';
    const gemEl = document.getElementById('stGeminiKey');
    if (gemEl) {
      gemEl.classList.add('is-masked');
      gemEl.value = '';
    }
    clearGeminiTestStatus();
    if (data.geminiPool) {
      state.geminiPool = data.geminiPool;
    }
    renderGeminiAccountsTable();
    const ytLblEl = document.getElementById('inpYouTubeQuickLabel');
    if (ytLblEl) ytLblEl.value = '';
    const ytKeyEl = document.getElementById('stYouTubeKey');
    if (ytKeyEl) {
      ytKeyEl.classList.add('is-masked');
      ytKeyEl.value = '';
    }
    clearYouTubeTestStatus();
    if (data.youtubePool) {
      state.youtubePool = data.youtubePool;
    }
    renderYouTubeAccountsTable();

    const srpLblEl = document.getElementById('inpSerpApiQuickLabel');
    if (srpLblEl) srpLblEl.value = '';
    const srpKeyEl = document.getElementById('stSerpApiKey');
    if (srpKeyEl) {
      srpKeyEl.classList.add('is-masked');
      srpKeyEl.value = '';
    }
    clearSerpApiTestStatus();
    if (data.serpapiPool) {
      state.serpapiPool = data.serpapiPool;
    }
    renderSerpApiAccountsTable();
    updateSettingsTabStatusDots(data);

    let targetTab = 'ads';
    if (initialTab === true || initialTab === 'seo' || initialTab === 'gsc') {
      targetTab = 'gsc';
    } else if (typeof initialTab === 'string' && ['ads', 'gsc', 'ga4', 'serp', 'gemini', 'youtube', 'serpapi'].includes(initialTab)) {
      targetTab = initialTab;
    } else if (state.workspaceMode === 'gsc') {
      targetTab = 'gsc';
    } else if (state.workspaceMode === 'ga4' || state.workspaceMode === 'full_funnel' || state.workspaceMode === 'ga4_custom') {
      targetTab = 'ga4';
    } else if (state.workspaceMode === 'serp_list') {
      targetTab = 'serp';
    } else if (state.workspaceMode === 'youtube') {
      targetTab = 'youtube';
    } else if (state.workspaceMode === 'ads_transparency') {
      targetTab = 'serpapi';
    }
    switchSettingsTab(targetTab);

    document.getElementById('settingsModal').classList.add('open');
  } catch (err) {
    showToast('Không thể tải cài đặt: ' + err.message, 'error');
  }
}

function openSeoOAuthSettingsModal(service = '') {
  const svc = service || (state.workspaceMode === 'ga4' ? 'ga4' : 'gsc');
  openSettingsModal(svc === 'ga4' ? 'ga4' : 'gsc');
}

function onToggleGa4UseGscGateway() {
  updateServiceOAuthBadges();
}

function updateServiceOAuthBadges() {
  const gscId = document.getElementById('stGscGoogleClientId')?.value?.trim() || '';
  const gscSec = document.getElementById('stGscGoogleClientSecret')?.value?.trim() || '';
  const gscBadge = document.getElementById('stGscOAuthBadge');
  const gscReset = document.getElementById('btnResetGscOAuth');
  const gscProjNum = /^\d+/.exec(gscId)?.[0] || '';

  if (gscBadge) {
    if (gscId && gscSec) {
      gscBadge.className = 'status-pop-badge on';
      gscBadge.textContent = `🛡️ Khóa Độc Lập${gscProjNum ? ' (#' + gscProjNum + ')' : ''}`;
      if (gscReset) gscReset.style.display = '';
    } else if (gscId || gscSec) {
      gscBadge.className = 'status-pop-badge warn';
      gscBadge.textContent = '🟠 Điền đủ ID & Secret';
      if (gscReset) gscReset.style.display = '';
    } else {
      gscBadge.className = 'status-pop-badge warn';
      gscBadge.textContent = '🟠 Chưa nạp khóa';
      if (gscReset) gscReset.style.display = 'none';
    }
  }

  const useShared = document.getElementById('chkGa4UseGscOAuth')?.checked !== false;
  const ga4Id = document.getElementById('stGa4GoogleClientId')?.value?.trim() || '';
  const ga4Sec = document.getElementById('stGa4GoogleClientSecret')?.value?.trim() || '';
  const ga4Badge = document.getElementById('stGa4OAuthBadge');
  const ga4Reset = document.getElementById('btnResetGa4OAuth');
  const ga4HeaderBtns = document.getElementById('ga4DedicatedHeaderBtns');
  const ga4SharedBox = document.getElementById('ga4SharedGatewayBox');
  const ga4DedWrap = document.getElementById('ga4DedicatedFieldsWrap');

  if (ga4HeaderBtns) ga4HeaderBtns.style.display = useShared ? 'none' : 'inline-flex';
  if (ga4SharedBox) ga4SharedBox.style.display = useShared ? 'flex' : 'none';
  if (ga4DedWrap) ga4DedWrap.style.display = useShared ? 'none' : 'block';

  if (useShared) {
    if (gscId && gscSec) {
      if (ga4Badge) {
        ga4Badge.className = 'status-pop-badge on';
        ga4Badge.textContent = `🔗 Chung cổng GSC${gscProjNum ? ' (#' + gscProjNum + ')' : ''}`;
      }
      if (ga4SharedBox) {
        ga4SharedBox.innerHTML = `
          <div style="color:var(--ok-text);font-weight:600;">✅ Đang tận dụng sẵn cổng khóa OAuth từ Tab GSC${gscProjNum ? ' (Project #' + esc(gscProjNum) + ')' : ''}!</div>
          <div>Chỉ cần Project đó đã bật <code>Google Analytics Admin API</code> &amp; <code>Google Analytics Data API</code>, bạn bấm luôn nút <b>📊 Lưu &amp; Kết nối Gmail GA4</b> bên dưới để đăng nhập mà không cần tạo thêm khóa mới. <i>(Nếu muốn dùng Google Cloud Project khác hẳn cho GA4, hãy bỏ tích ô ở trên).</i></div>
        `;
      }
    } else {
      if (ga4Badge) {
        ga4Badge.className = 'status-pop-badge warn';
        ga4Badge.textContent = '🟠 Tab GSC chưa có khóa';
      }
      if (ga4SharedBox) {
        ga4SharedBox.innerHTML = `
          <div style="color:var(--warn-text);font-weight:600;">⚠️ Tab GSC hiện chưa nạp khóa OAuth</div>
          <div>Hãy nạp khóa ở <b>Tab GSC</b> để dùng chung cho cả hai, hoặc <b>bỏ tích ô ở trên</b> nếu bạn muốn nạp khóa Google Cloud riêng chỉ dành cho GA4.</div>
        `;
      }
    }
  } else {
    const ga4ProjNum = /^\d+/.exec(ga4Id)?.[0] || '';
    if (ga4Badge) {
      if (ga4Id && ga4Sec) {
        ga4Badge.className = 'status-pop-badge on';
        ga4Badge.textContent = `🛡️ Khóa GA4 Riêng${ga4ProjNum ? ' (#' + ga4ProjNum + ')' : ''}`;
        if (ga4Reset) ga4Reset.style.display = '';
      } else if (ga4Id || ga4Sec) {
        ga4Badge.className = 'status-pop-badge warn';
        ga4Badge.textContent = '🟠 Điền đủ ID & Secret';
        if (ga4Reset) ga4Reset.style.display = '';
      } else {
        ga4Badge.className = 'status-pop-badge warn';
        ga4Badge.textContent = '🟠 Chưa nạp khóa GA4 riêng';
        if (ga4Reset) ga4Reset.style.display = 'none';
      }
    }
  }

  updateSettingsTabStatusDots();
}

function clearServiceOAuthUi(service = 'gsc') {
  const prefix = service === 'ga4' ? 'Ga4' : 'Gsc';
  const idEl = document.getElementById(`st${prefix}GoogleClientId`);
  const secEl = document.getElementById(`st${prefix}GoogleClientSecret`);
  if (idEl) idEl.value = '';
  if (secEl) secEl.value = '';
  updateServiceOAuthBadges();
  showToast(`Đã xóa trống ô khóa ${service.toUpperCase()} trên biểu mẫu.`, 'info');
}

function startIndependentSeoOAuth(service = 'gsc') {
  const isAdmin = !state.auth || Boolean(state.auth.isAdmin);
  const svcInfo = service === 'ga4' ? state.providers?.ga4 : state.providers?.gsc;
  if (!isAdmin && !svcInfo?.canSelfConnect) {
    showToast('Tài khoản của bạn chưa được cấp quyền tự kết nối tài nguyên riêng cho dịch vụ này.', 'error');
    return;
  }
  if (!svcInfo?.hasClientCredentials) {
    if (!isAdmin) {
      showToast('Quản trị viên (Admin) chưa thiết lập cổng OAuth cho dịch vụ này. Vui lòng báo Admin cấu hình trước.', 'error');
      return;
    }
    showToast(
      service === 'ga4'
        ? 'Chưa có khóa OAuth cho GA4 — hãy kiểm tra Tab GA4 trong Cài đặt!'
        : 'Chưa nạp khóa OAuth cho GSC — hãy nạp khóa ở Tab GSC trong Cài đặt!',
      'info'
    );
    openSeoOAuthSettingsModal(service);
    return;
  }
  window.location.href = `/api/auth/google/start?service=${encodeURIComponent(service)}`;
}

function copyRedirectUriText(elId) {
  const txt = document.getElementById(elId)?.textContent?.trim() || '';
  if (!txt) return;
  copyTextToClipboard(txt, 'Redirect URI');
}

function onUploadServiceOAuthJson(fileInput, service = 'gsc') {
  const file = fileInput?.files?.[0];
  if (!file) return;
  const prefix = service === 'ga4' ? 'Ga4' : 'Gsc';
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || '{}'));
      const node = parsed.web || parsed.installed || parsed;
      const cid = String(node?.client_id || '').trim();
      const csec = String(node?.client_secret || '').trim();
      if (!cid || !csec) {
        throw new Error('File JSON không chứa client_id / client_secret chuẩn của Google Cloud OAuth.');
      }
      const idEl = document.getElementById(`st${prefix}GoogleClientId`);
      const secEl = document.getElementById(`st${prefix}GoogleClientSecret`);
      if (idEl) idEl.value = cid;
      if (secEl) secEl.value = csec;
      updateServiceOAuthBadges();
      showToast(`Đã tự điền Client ID & Secret cho ${service.toUpperCase()} từ file JSON!`, 'success');
    } catch (err) {
      showToast(err.message || 'Không đọc được file JSON OAuth.', 'error');
    } finally {
      fileInput.value = '';
    }
  };
  reader.readAsText(file);
}

async function saveAndConnectServiceOAuth(service = 'gsc') {
  const gscId = document.getElementById('stGscGoogleClientId')?.value?.trim() || '';
  const gscSec = document.getElementById('stGscGoogleClientSecret')?.value?.trim() || '';
  const useSharedGa4 = document.getElementById('chkGa4UseGscOAuth')?.checked !== false;
  const ga4Id = document.getElementById('stGa4GoogleClientId')?.value?.trim() || '';
  const ga4Sec = document.getElementById('stGa4GoogleClientSecret')?.value?.trim() || '';

  if (service === 'gsc' && (!gscId || !gscSec)) {
    showToast('Vui lòng điền đủ Client ID và Client Secret ở Tab GSC trước khi kết nối!', 'error');
    document.getElementById('stGscGoogleClientId')?.focus();
    return;
  }
  if (service === 'ga4') {
    if (useSharedGa4 && (!gscId || !gscSec)) {
      showToast('Tab GSC chưa có khóa để dùng chung! Hãy nạp khóa bên Tab GSC hoặc bỏ tích để nhập khóa riêng cho GA4.', 'error');
      return;
    }
    if (!useSharedGa4 && (!ga4Id || !ga4Sec)) {
      showToast('Vui lòng điền đủ Client ID và Client Secret riêng cho GA4 (hoặc tích dùng chung cổng GSC)!', 'error');
      document.getElementById('stGa4GoogleClientId')?.focus();
      return;
    }
  }

  try {
    const res = await apiFetch('/api/settings', {
      method: 'POST',
      body: {
        googleGscClientId: gscId,
        googleGscClientSecret: gscSec,
        clearGoogleGscOAuth: !gscId && !gscSec,
        ga4UseGscOAuth: useSharedGa4,
        googleGa4ClientId: ga4Id,
        googleGa4ClientSecret: ga4Sec,
        clearGoogleGa4OAuth: !ga4Id && !ga4Sec,
      },
    });
    if (res.providers) updateProviderBadges(res.providers);
    window.location.href = `/api/auth/google/start?service=${encodeURIComponent(service)}`;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function clearSerperTestStatus() {
  const box = document.getElementById('serperTestResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

async function openSerperManagerModal() {
  clearSerperTestStatus();
  const emailInp = document.getElementById('inpSerperEmail');
  if (emailInp) emailInp.value = '';
  const serperEl = document.getElementById('stSerperKey');
  if (serperEl) {
    serperEl.classList.add('is-masked');
    serperEl.value = '';
    clearFieldError(serperEl);
  }
  const credInp = document.getElementById('inpSerperCredits');
  if (credInp) credInp.value = '2500';

  try {
    const data = await apiFetch('/api/serper/accounts');
    if (data.serperPool) state.serperPool = data.serperPool;
    if (data.providers) updateProviderBadges(data.providers);
  } catch {
    // fallback to existing state.serperPool
  }
  renderSerperAccountsTable();
  document.getElementById('serperManagerModal')?.classList.add('open');
}

function renderSerperExternalSummary(pool) {
  const extWrap = document.getElementById('serperExternalStatsWrap');
  if (!extWrap) return;

  const accounts = pool?.accounts || [];
  if (accounts.length === 0) {
    extWrap.innerHTML = `
      <div style="padding:11px 12px;border:1px dashed var(--border);border-radius:8px;background:var(--bg-input);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <span style="font-size:12px;color:var(--text-muted);">Chưa có tài khoản Serper.dev nào được thêm vào hệ thống.</span>
        <button type="button" class="btn-sm" onclick="openSerperManagerModal()">${ICON_BTN_PLUS_SVG}<span>Thêm API Key Serper.dev</span></button>
      </div>
    `;
    return;
  }

  let totalCap = 0;
  let totalRemAll = 0;
  let totalUsed = 0;
  let activeAccCount = 0;
  let exhaustedOrErrCount = 0;
  let pausedCount = 0;

  for (const acc of accounts) {
    const tot = Math.max(0, Number(acc.totalCredits || 2500));
    const rem = Math.max(0, Number(acc.remainingCredits || 0));
    const used = Math.max(0, Number(acc.usedCredits || 0), tot > rem ? tot - rem : 0);
    totalCap += tot;
    totalUsed += used;
    if (acc.status === 'active' && rem > 0) {
      activeAccCount++;
      totalRemAll += rem;
    } else if (acc.status === 'paused') {
      pausedCount++;
    } else {
      exhaustedOrErrCount++;
    }
  }

  const primaryAcc =
    accounts.find((a) => a.isPrimary && a.status === 'active' && a.remainingCredits > 0) ||
    accounts.find((a) => a.status === 'active' && a.remainingCredits > 0) ||
    accounts[0];

  const pctRemain = totalCap > 0 ? Math.min(100, Math.max(0, Math.round((totalRemAll / totalCap) * 100))) : 0;
  const pctUsed = totalCap > 0 ? Math.min(100, Math.max(0, 100 - pctRemain)) : 0;
  const remColor = totalRemAll <= 0 ? 'var(--err-text)' : totalRemAll < 300 ? 'var(--warn-text)' : 'var(--ok-text)';

  let accSubText = `Tổng đã nạp: ${accounts.length} tài khoản`;
  if (exhaustedOrErrCount > 0 || pausedCount > 0) {
    const parts = [];
    if (exhaustedOrErrCount > 0) parts.push(`${exhaustedOrErrCount} hết/lỗi`);
    if (pausedCount > 0) parts.push(`${pausedCount} tạm tắt`);
    accSubText = parts.join(' • ');
  }

  extWrap.innerHTML = `
    <div class="serper-ext-stats">
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Tổng Lượt Khả Dụng</div>
        <div class="serper-stat-val" style="color:${remColor}">${fmtNum(totalRemAll)}</div>
        <div class="serper-stat-sub">trên tổng ${fmtNum(totalCap)} lượt (${pctRemain}%)</div>
      </div>
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Tài Khoản Sẵn Sàng</div>
        <div class="serper-stat-val">${activeAccCount} <span style="font-size:12.5px;font-weight:500;color:var(--text-muted)">/ ${accounts.length}</span></div>
        <div class="serper-stat-sub">${esc(accSubText)}</div>
      </div>
      <div class="serper-stat-tile" style="cursor:pointer" onclick="openSerperManagerModal()" title="Bấm để mở bảng đổi tài khoản ưu tiên">
        <div class="serper-stat-lbl">Đang Gọi Ưu Tiên</div>
        <div class="serper-stat-val" style="font-size:13px;color:var(--pt-cat-text);margin-top:2px;">★ ${esc(primaryAcc?.email || 'Chưa có')}</div>
        <div class="serper-stat-sub">Còn ${fmtNum(primaryAcc?.remainingCredits || 0)} lượt • Bấm để đổi</div>
      </div>
    </div>
    <div class="serper-total-bar" title="Còn lại ${pctRemain}% tổng quỹ lượt Serper.dev (${fmtNum(totalRemAll)} / ${fmtNum(totalCap)} lượt)">
      <div class="serper-total-fill" style="width:${pctRemain}%"></div>
    </div>
  `;
}

function renderSerperAccountsTable(nextPool = null) {
  if (nextPool) state.serperPool = nextPool;
  const pool = state.serperPool || { accounts: [], activeCount: 0, totalRemainingCredits: 0 };
  renderSerperExternalSummary(pool);
  updateSerpListProviderHint();
  const wrap = document.getElementById('serperAccountsTableWrap');
  const pill = document.getElementById('serperPoolSummaryPill');
  if (!wrap) return;
  const accounts = pool.accounts || [];

  if (pill) {
    if (pool.activeCount > 0) {
      pill.className = 'status-pop-badge on';
      pill.textContent = `Tổng khả dụng: ${fmtNum(pool.totalRemainingCredits)} lượt (${pool.activeCount} tài khoản)`;
    } else {
      pill.className = 'status-pop-badge off';
      pill.textContent = `Tổng khả dụng: 0 lượt (${accounts.length} tài khoản)`;
    }
  }

  if (accounts.length === 0) {
    wrap.innerHTML = `<div style="padding:12px;text-align:center;font-size:12px;color:var(--text-muted);border:1px dashed var(--border);border-radius:8px;">
      Chưa có tài khoản Serper.dev nào trong bảng. Hãy nhập <b>Email + API Key</b> ở trên rồi bấm <b>➕ Thêm &amp; Quét</b>!
    </div>`;
    return;
  }

  const rowsHtml = accounts
    .map((acc) => {
      const rem = Number(acc.remainingCredits || 0);
      const tot = Math.max(1, Number(acc.totalCredits || 2500));
      const pct = Math.min(100, Math.max(0, Math.round((rem / tot) * 100)));
      const barCls = rem <= 0 ? 'zero' : rem < 150 ? 'low' : '';

      let statusHtml = '';
      if (acc.status === 'paused') {
        statusHtml = '<span class="status-pop-badge off">⏸ Tạm tắt</span>';
      } else if (acc.status === 'exhausted' || rem <= 0) {
        statusHtml = `<span class="status-pop-badge warn" title="${esc(acc.lastError || 'Đã hết lượt')}">🔴 Hết lượt</span>`;
      } else if (acc.status === 'invalid') {
        statusHtml = `<span class="status-pop-badge warn" style="color:var(--err-text);border-color:rgba(239,68,68,0.4);" title="${esc(acc.lastError)}">❌ Lỗi Key</span>`;
      } else if (rem < 150) {
        statusHtml = '<span class="status-pop-badge warn">🟠 Sắp hết</span>';
      } else {
        statusHtml = '<span class="status-pop-badge on">🟢 Sẵn sàng</span>';
      }

      const priHtml = acc.isPrimary
        ? '<span class="status-pop-badge on" title="Tài khoản đang được ưu tiên gọi đầu tiên">★ Đang dùng</span>'
        : `<button type="button" class="mini-icon-btn" onclick="setPrimarySerperAccountUi('${esc(acc.id)}')" title="Đặt làm tài khoản gọi ưu tiên đầu tiên">Chọn</button>`;

      const srcHint =
        acc.balanceSource === 'live_api'
          ? 'Đồng bộ trực tiếp từ API /account'
          : `Đã dùng ${fmtNum(acc.usedCredits || 0)} lượt (tự động trừ sau mỗi lần quét)`;
      const checkedHint = acc.lastCheckedAt ? `Quét lúc ${fmtTimeShortVi(acc.lastCheckedAt)}` : 'Chưa quét';
      const pauseTitle = acc.status === 'paused' ? 'Bật lại tài khoản này' : 'Tạm ngưng dùng tài khoản này';
      const pauseIcon = acc.status === 'paused' ? '▶' : '⏸';

      return `<tr>
        <td style="width:88px">${priHtml}</td>
        <td>
          <div style="font-weight:600;color:var(--text)">${esc(acc.email)}</div>
          <div style="font-size:10.5px;color:var(--text-muted)">${esc(checkedHint)}</div>
        </td>
        <td><code style="font-size:11.5px;color:var(--text-secondary)">${esc(acc.apiKeyMasked)}</code></td>
        <td>
          <div style="display:flex;align-items:center;gap:5px;" title="${esc(srcHint)}">
            <b style="font-size:13px;color:${rem > 0 ? 'var(--text)' : 'var(--err-text)'}">${fmtNum(rem)}</b>
            <span style="font-size:11px;color:var(--text-muted)">/ ${fmtNum(tot)}</span>
            <button type="button" class="mini-icon-btn" style="padding:0 5px;height:21px;" onclick="editSerperCreditsUi('${esc(acc.id)}', ${rem}, '${esc(acc.email).replace(/'/g, "\\'")}')" title="Chỉnh sửa tên gợi nhớ &amp; số lượt còn lại thực tế trên Dashboard Serper">${ICON_PENCIL_MINI_SVG}</button>
          </div>
          <div class="serper-credit-bar"><div class="serper-credit-fill ${barCls}" style="width:${pct}%"></div></div>
        </td>
        <td>${statusHtml}</td>
        <td style="text-align:right;white-space:nowrap;">
          <button type="button" class="mini-icon-btn" onclick="scanSingleSerperAccountUi('${esc(acc.id)}', this)" title="Quét kiểm tra tình trạng sống của Key này">${ICON_SYNC_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" onclick="togglePauseSerperAccountUi('${esc(acc.id)}', '${esc(acc.status)}')" title="${pauseTitle}">${acc.status === 'paused' ? ICON_PLAY_MINI_SVG : ICON_PAUSE_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" style="color:var(--err-text)" onclick="deleteSerperAccountUi('${esc(acc.id)}', '${esc(acc.email).replace(/'/g, "\\'")}')" title="Xóa tài khoản này">${ICON_TRASH_MINI_SVG}</button>
        </td>
      </tr>`;
    })
    .join('');

  wrap.innerHTML = `
    <div class="serper-pool-wrap">
      <table class="serper-pool-table">
        <thead>
          <tr>
            <th>Ưu tiên</th>
            <th>Email / Tài khoản</th>
            <th>API Key</th>
            <th>Lượt còn lại</th>
            <th>Trạng thái</th>
            <th style="text-align:right">Thao tác</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

async function addSerperAccountUi() {
  const email = document.getElementById('inpSerperEmail').value.trim();
  const apiKey = document.getElementById('stSerperKey').value.trim();
  const remainingCredits = Number(document.getElementById('inpSerperCredits').value || 2500);
  const box = document.getElementById('serperTestResultBox');
  const btn = document.getElementById('btnAddSerperAcc');

  if (!apiKey) {
    flagEmptyInput('stSerperKey', 'Vui lòng dán mã API Key từ serper.dev.');
    return;
  }

  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = '⏳ Đang quét...';
  if (box) {
    box.className = 'api-test-result info';
    box.style.display = 'block';
    box.textContent = 'Đang xác thực API Key & kiểm tra số lượt trên Serper.dev...';
  }

  try {
    const res = await apiFetch('/api/serper/accounts', {
      method: 'POST',
      body: { email: email || 'Tài khoản Serper', apiKey, remainingCredits },
    });
    state.serperPool = res.serperPool || state.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();

    document.getElementById('inpSerperEmail').value = '';
    document.getElementById('stSerperKey').value = '';
    document.getElementById('inpSerperCredits').value = '2500';

    if (res.verified) {
      const modeNote = res.liveBalanceSupported
        ? 'Đã đồng bộ trực tiếp số dư từ cổng /account của Serper!'
        : `Key hoạt động tốt (đã trừ ${res.creditsConsumedByScan || 1} credit quét thử, tự động đếm chuẩn từ mốc ${fmtNum(remainingCredits)}).`;
      if (box) {
        box.className = 'api-test-result ok';
        box.style.display = 'block';
        box.innerHTML = `✅ <b>Đã thêm tài khoản "${esc(res.account?.email || email)}" thành công!</b> ${esc(modeNote)}`;
      }
      showToast('Đã thêm & xác thực tài khoản Serper.dev!', 'success');
    } else {
      if (box) {
        box.className = 'api-test-result err';
        box.style.display = 'block';
        box.innerHTML = `⚠️ Đã lưu vào bảng nhưng Key báo lỗi: <b>${esc(res.verifyError || 'Không hợp lệ hoặc đã hết lượt')}</b>`;
      }
    }
  } catch (err) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      if (String(err.message).includes('Endpoint không tồn tại')) {
        box.innerHTML =
          '⚠️ Máy chủ Node.js cần khởi động lại 1 lần để nạp Bảng Quản trị Đa Tài khoản Serper.dev. Hãy bấm nút <b>⏻ Tắt</b> ở góc dưới cột trái rồi mở lại file <code>Khoi-Dong-Keyword-Planner.bat</code>!';
      } else {
        box.textContent = '❌ ' + err.message;
      }
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

async function scanAllSerperAccountsUi() {
  const btn = document.getElementById('btnScanAllSerper');
  const btnExt = document.getElementById('btnScanAllSerperExt');
  const box = document.getElementById('serperTestResultBox');
  if ((state.serperPool?.accounts?.length || 0) === 0) {
    showToast('Chưa có tài khoản Serper.dev nào trong bảng để quét.', 'error');
    return;
  }
  const orig = btn ? btn.textContent : '';
  const origExt = btnExt ? btnExt.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang quét...';
  }
  if (btnExt) {
    btnExt.disabled = true;
    btnExt.textContent = '⏳ Đang quét...';
  }
  try {
    const res = await apiFetch('/api/serper/accounts/scan', {
      method: 'POST',
      body: {},
    });
    state.serperPool = res.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();
    if (box) {
      box.className = 'api-test-result ok';
      box.style.display = 'block';
      box.innerHTML = `✅ Đã quét kiểm tra xong <b>${res.scannedCount}</b> tài khoản Serper.dev • Tổng quỹ khả dụng: <b>${fmtNum(res.serperPool?.totalRemainingCredits || 0)} lượt</b>.`;
    }
    showToast(`Đã đồng bộ ${res.scannedCount} tài khoản Serper (${fmtNum(res.serperPool?.totalRemainingCredits || 0)} lượt còn lại)!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = orig;
    }
    if (btnExt) {
      btnExt.disabled = false;
      btnExt.textContent = origExt;
    }
  }
}

async function scanSingleSerperAccountUi(accId, btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await apiFetch('/api/serper/accounts/scan', {
      method: 'POST',
      body: { id: accId },
    });
    state.serperPool = res.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();
    const ok = res.singleResult?.ok;
    showToast(
      ok ? 'Key hoạt động tốt & đã cập nhật số lượt!' : `Key báo lỗi: ${res.singleResult?.error || 'Hết lượt / Sai Key'}`,
      ok ? 'success' : 'error'
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function setPrimarySerperAccountUi(accId) {
  try {
    const res = await apiFetch(`/api/serper/accounts/${accId}`, {
      method: 'PATCH',
      body: { setPrimary: true },
    });
    state.serperPool = res.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();
    showToast('Đã đổi tài khoản Serper ưu tiên!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function togglePauseSerperAccountUi(accId, currentStatus) {
  const nextStatus = currentStatus === 'paused' ? 'active' : 'paused';
  try {
    const res = await apiFetch(`/api/serper/accounts/${accId}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    state.serperPool = res.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function editSerperCreditsUi(accId, currentRem, currentEmail = '') {
  const values = await openQuickInputDialog({
    title: 'Cập nhật Tài khoản Serper.dev',
    subtitle: 'Chỉnh tên gợi nhớ / Email hoặc khớp lại số lượt thực tế còn trên Dashboard Serper.dev.',
    confirmText: 'Lưu cập nhật',
    fields: [
      {
        key: 'email',
        label: 'Email / Tên gợi nhớ',
        value: currentEmail || '',
        placeholder: 'VD: seo01@gmail.com',
      },
      {
        key: 'credits',
        label: 'Số lượt (credits) hiện còn',
        type: 'number',
        value: String(currentRem ?? 0),
        placeholder: 'VD: 2500',
        required: true,
      },
    ],
  });
  if (!values) return;
  const val = Math.max(0, Number(String(values.credits).replace(/\D/g, '')) || 0);
  const nextEmail = String(values.email || '').trim();
  try {
    const res = await apiFetch(`/api/serper/accounts/${accId}`, {
      method: 'PATCH',
      body: {
        ...(nextEmail ? { email: nextEmail } : {}),
        remainingCredits: val,
        status: val > 0 ? 'active' : 'exhausted',
      },
    });
    state.serperPool = res.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();
    showToast(`Đã cập nhật tài khoản Serper (${fmtNum(val)} lượt)!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteSerperAccountUi(accId, email) {
  if (!confirm(`Xóa tài khoản Serper "${email}" khỏi bảng quản trị?`)) return;
  try {
    const res = await apiFetch(`/api/serper/accounts/${accId}`, { method: 'DELETE' });
    state.serperPool = res.serperPool;
    updateProviderBadges(res.providers);
    renderSerperAccountsTable();
    showToast('Đã xóa tài khoản Serper.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function clearDfsTestStatus() {
  const box = document.getElementById('dfsTestResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

function togglePasswordEye(inputId, btnEl) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const nowMasked = inp.classList.toggle('is-masked');
  if (btnEl) btnEl.style.opacity = nowMasked ? '0.65' : '1';
}

function onPasteDataForSeoBase64(rawVal) {
  const cleaned = String(rawVal || '').trim().replace(/^Basic\s+/i, '');
  if (!cleaned) return;
  const box = document.getElementById('dfsTestResultBox');
  try {
    const decoded = window.atob(cleaned);
    const colonIdx = decoded.indexOf(':');
    if (colonIdx <= 0) throw new Error('not-pair');
    const login = decoded.slice(0, colonIdx).trim();
    const pw = decoded.slice(colonIdx + 1).trim();
    if (!login || !pw) throw new Error('empty-pair');
    document.getElementById('stDfsLogin').value = login;
    document.getElementById('stDfsPassword').value = pw;
    if (box) {
      box.className = 'api-test-result info';
      box.style.display = 'block';
      box.innerHTML = `✓ Đã tự tách thành công <b>API login</b> (<code>${esc(login)}</code>) và <b>API password</b> từ chuỗi Base64. Bấm <b>🔌 Kiểm tra kết nối &amp; Số dư</b> để xác nhận!`;
    }
  } catch {
    if (box && cleaned.length > 10) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent = 'Chuỗi Base64 chưa đúng định dạng login:password của DataForSEO.';
    }
  }
}

async function testDataForSeoApi() {
  const login = document.getElementById('stDfsLogin').value.trim();
  const password = document.getElementById('stDfsPassword').value.trim();
  const box = document.getElementById('dfsTestResultBox');
  const btn = document.getElementById('btnTestDfs');

  if (!login || !password) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent = 'Vui lòng điền đầy đủ API login và API password (hoặc dán chuỗi Base64) trước khi kiểm tra.';
    }
    return;
  }

  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Đang kiểm tra...';
  if (box) {
    box.className = 'api-test-result info';
    box.style.display = 'block';
    box.textContent = 'Đang kết nối thử tới máy chủ DataForSEO (miễn phí 0đ)...';
  }

  try {
    const res = await apiFetch('/api/dataforseo/test', {
      method: 'POST',
      body: { login, password },
    });
    updateProviderBadges(res.providers);
    if (res.serperPool) renderSerperAccountsTable(res.serperPool);
    const acc = res.account || {};
    const balStr = acc.balance != null ? `$${Number(acc.balance).toFixed(3)} USD` : 'Đã xác thực';
    const estStr = acc.estSerpChecks > 0 ? ` (~${fmtNum(acc.estSerpChecks)} lượt quét Top 10 SERP)` : '';
    if (box) {
      box.className = 'api-test-result ok';
      box.style.display = 'block';
      box.innerHTML = `✅ <b>Kết nối DataForSEO thành công &amp; đã tự động lưu!</b><br/>Tài khoản API: <code>${esc(acc.login || login)}</code> • Số dư hiện tại: <b>${esc(balStr)}</b>${esc(estStr)}`;
    }
    showToast('Kết nối DataForSEO thành công!', 'success');
  } catch (err) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      if (String(err.message).includes('Endpoint không tồn tại')) {
        box.innerHTML =
          '⚠️ Máy chủ Node.js đang chạy bản cũ trong RAM chưa nạp API kiểm tra mới. Hãy bấm nút <b>⏻ Tắt</b> ở góc dưới cột trái rồi mở lại file <code>Khoi-Dong-Keyword-Planner.bat</code>!';
      } else {
        box.textContent = '❌ ' + err.message;
      }
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

function clearGeminiTestStatus() {
  const box = document.getElementById('geminiTestResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

function clearGeminiModalTestStatus() {
  const box = document.getElementById('geminiModalResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

async function openGeminiManagerModal() {
  clearGeminiModalTestStatus();
  const lblEl = document.getElementById('inpGeminiModalLabel');
  if (lblEl) lblEl.value = '';
  const keyEl = document.getElementById('inpGeminiModalKey');
  if (keyEl) {
    keyEl.classList.add('is-masked');
    keyEl.value = '';
    clearFieldError(keyEl);
  }
  try {
    const data = await apiFetch('/api/gemini/accounts');
    if (data.geminiPool) state.geminiPool = data.geminiPool;
    if (data.providers) updateProviderBadges(data.providers);
  } catch {
    // fallback to existing state.geminiPool
  }
  renderGeminiAccountsTable();
  document.getElementById('geminiManagerModal')?.classList.add('open');
}

function renderGeminiExternalSummary(pool) {
  const extWrap = document.getElementById('geminiExternalStatsWrap');
  if (!extWrap) return;

  const accounts = pool?.accounts || [];
  if (accounts.length === 0) {
    extWrap.innerHTML = `
      <div style="padding:10px 12px;border:1px dashed var(--border);border-radius:8px;background:var(--bg-input);font-size:12px;color:var(--text-muted);">
        Chưa có khóa Gemini API nào trong quỹ. Hãy nhập <b>Gmail / Tên gợi nhớ + GEMINI_API_KEY</b> ở khung bên dưới rồi bấm <b>➕ Thêm &amp; Kiểm tra</b>!
      </div>
    `;
    return;
  }

  let activeAccCount = 0;
  let coolingCount = 0;
  let exhaustedCount = 0;
  let pausedCount = 0;
  let invalidCount = 0;
  let todayCalls = 0;
  let totalCalls = 0;

  for (const acc of accounts) {
    todayCalls += Number(acc.todayCalls || 0);
    totalCalls += Number(acc.totalCalls || 0);
    if (acc.status === 'active') {
      activeAccCount++;
      if (acc.isCoolingDown) coolingCount++;
    } else if (acc.status === 'quota_exhausted') {
      exhaustedCount++;
    } else if (acc.status === 'paused') {
      pausedCount++;
    } else {
      invalidCount++;
    }
  }

  const primaryAcc =
    accounts.find((a) => a.isPrimary && a.status === 'active' && !a.isCoolingDown) ||
    accounts.find((a) => a.status === 'active' && !a.isCoolingDown) ||
    accounts.find((a) => a.status === 'active') ||
    accounts[0];

  const subParts = [];
  if (coolingCount > 0) subParts.push(`${coolingCount} nghỉ RPM`);
  if (exhaustedCount > 0) subParts.push(`${exhaustedCount} hết lượt ngày`);
  if (pausedCount > 0) subParts.push(`${pausedCount} tạm tắt`);
  if (invalidCount > 0) subParts.push(`${invalidCount} lỗi key`);
  const accSubText = subParts.length > 0 ? subParts.join(' • ') : `Tổng đã nạp: ${accounts.length} khóa`;

  const activeColor = activeAccCount > 0 ? 'var(--ok-text)' : 'var(--err-text)';

  extWrap.innerHTML = `
    <div class="serper-ext-stats">
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Khóa Sẵn Sàng</div>
        <div class="serper-stat-val" style="color:${activeColor}">${activeAccCount} <span style="font-size:12.5px;font-weight:500;color:var(--text-muted)">/ ${accounts.length}</span></div>
        <div class="serper-stat-sub">${esc(accSubText)}</div>
      </div>
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Lượt Gọi Hôm Nay</div>
        <div class="serper-stat-val" style="color:var(--primary)">${fmtNum(todayCalls)}</div>
        <div class="serper-stat-sub">Tổng tích lũy: ${fmtNum(totalCalls)} lượt</div>
      </div>
      <div class="serper-stat-tile" style="cursor:pointer" onclick="openGeminiManagerModal()" title="Bấm để mở bảng quản lý & đổi khóa ưu tiên">
        <div class="serper-stat-lbl">Đang Gọi Ưu Tiên</div>
        <div class="serper-stat-val" style="font-size:13px;color:var(--brand-tag-text);margin-top:2px;">★ ${esc(primaryAcc?.label || 'Chưa có')}</div>
        <div class="serper-stat-sub">${esc(primaryAcc?.activeModel || 'gemini-4-hydrogen')} • Bấm để đổi</div>
      </div>
    </div>
  `;
}

function renderGeminiAccountsTable(nextPool = null) {
  if (nextPool) state.geminiPool = nextPool;
  const pool = state.geminiPool || { accounts: [], activeCount: 0, todayCallsTotal: 0 };
  renderGeminiExternalSummary(pool);
  const wrap = document.getElementById('geminiAccountsTableWrap');
  const pill = document.getElementById('geminiPoolSummaryPill');
  if (pill) {
    if (pool.activeCount > 0) {
      pill.className = 'status-pop-badge on';
      pill.textContent = `${pool.activeCount} / ${(pool.accounts || []).length} khóa sẵn sàng • Hôm nay: ${fmtNum(pool.todayCallsTotal || 0)} lượt`;
    } else {
      pill.className = 'status-pop-badge off';
      pill.textContent = `0 khóa sẵn sàng (${(pool.accounts || []).length} khóa đã lưu)`;
    }
  }
  if (!wrap) return;

  const accounts = pool.accounts || [];
  if (accounts.length === 0) {
    wrap.innerHTML = `<div style="padding:14px;text-align:center;font-size:12px;color:var(--text-muted);border:1px dashed var(--border);border-radius:8px;">
      Chưa có khóa Gemini API nào trong quỹ. Hãy nhập <b>Gmail / Tên gợi nhớ + GEMINI_API_KEY</b> ở trên rồi bấm <b>➕ Thêm &amp; Kiểm tra</b>!
    </div>`;
    return;
  }

  const rowsHtml = accounts
    .map((acc) => {
      let statusHtml = '';
      if (acc.status === 'paused') {
        statusHtml = '<span class="status-pop-badge off">⏸ Tạm tắt</span>';
      } else if (acc.status === 'invalid') {
        statusHtml = `<span class="status-pop-badge warn" style="color:var(--err-text);border-color:rgba(239,68,68,0.4);" title="${esc(acc.lastError)}">❌ Lỗi Key</span>`;
      } else if (acc.status === 'quota_exhausted') {
        statusHtml = `<span class="status-pop-badge warn" title="${esc(acc.lastError || 'Đã hết lượt ngày — tự mở lại lúc 14h–15h VN')}">🟠 Hết lượt ngày</span>`;
      } else if (acc.isCoolingDown) {
        statusHtml = `<span class="status-pop-badge warn" title="${esc(acc.lastError)}">⏳ Nghỉ RPM (${acc.cooldownSecLeft || 30}s)</span>`;
      } else {
        statusHtml = '<span class="status-pop-badge on">🟢 Sẵn sàng</span>';
      }

      const priHtml = acc.isPrimary
        ? '<span class="status-pop-badge on" title="Khóa đang được ưu tiên gọi đầu tiên">★ Đang dùng</span>'
        : `<button type="button" class="mini-icon-btn" onclick="setPrimaryGeminiAccountUi('${esc(acc.id)}')" title="Đặt làm khóa gọi ưu tiên đầu tiên">Chọn</button>`;

      const timeSub = acc.lastUsedAt
        ? `Vừa gọi lúc ${fmtTimeShortVi(acc.lastUsedAt)}`
        : acc.lastCheckedAt
          ? `Kiểm tra lúc ${fmtTimeShortVi(acc.lastCheckedAt)}`
          : 'Chưa kiểm tra';

      const modelCountSub = acc.availableModelsCount > 0 ? `${acc.availableModelsCount} model Free` : acc.activeModel || 'gemini-4-hydrogen';
      const pauseTitle = acc.status === 'paused' ? 'Bật lại khóa này' : 'Tạm ngưng dùng khóa này';
      const pauseIcon = acc.status === 'paused' ? '▶' : '⏸';
      const safeLblJs = esc(acc.label).replace(/'/g, "\\'");

      const resetBtn =
        acc.status === 'quota_exhausted' || acc.isCoolingDown
          ? `<button type="button" class="mini-icon-btn" onclick="resetGeminiQuotaUi('${esc(acc.id)}')" title="Mở khóa lại ngay để thử gọi tiếp">↺</button>`
          : '';

      return `<tr>
        <td style="width:88px">${priHtml}</td>
        <td>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-weight:600;color:var(--text)">${esc(acc.label)}</span>
            <button type="button" class="mini-icon-btn" style="padding:0 5px;height:21px;" onclick="editGeminiLabelUi('${esc(acc.id)}', '${safeLblJs}')" title="Đổi tên gợi nhớ / Email của khóa này">${ICON_PENCIL_MINI_SVG}</button>
          </div>
          <div style="font-size:10.5px;color:var(--text-muted)">${esc(timeSub)}</div>
        </td>
        <td><code style="font-size:11.5px;color:var(--text-secondary)">${esc(acc.apiKeyMasked)}</code></td>
        <td>
          <div style="font-size:12.5px;"><b>${fmtNum(acc.todayCalls || 0)}</b> <span style="font-size:11px;color:var(--text-muted)">lượt hôm nay</span></div>
          <div style="font-size:10.5px;color:var(--text-muted)">Tổng: ${fmtNum(acc.totalCalls || 0)} • ${esc(modelCountSub)}</div>
        </td>
        <td>${statusHtml}</td>
        <td style="text-align:right;white-space:nowrap;">
          ${resetBtn}
          <button type="button" class="mini-icon-btn" onclick="scanSingleGeminiAccountUi('${esc(acc.id)}', this)" title="Kiểm tra kết nối trực tiếp khóa này">${ICON_SYNC_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" onclick="togglePauseGeminiAccountUi('${esc(acc.id)}', '${esc(acc.status)}')" title="${pauseTitle}">${acc.status === 'paused' ? ICON_PLAY_MINI_SVG : ICON_PAUSE_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" style="color:var(--err-text)" onclick="deleteGeminiAccountUi('${esc(acc.id)}', '${safeLblJs}')" title="Xóa khóa này khỏi quỹ">${ICON_TRASH_MINI_SVG}</button>
        </td>
      </tr>`;
    })
    .join('');

  wrap.innerHTML = `
    <div class="serper-pool-wrap">
      <table class="serper-pool-table">
        <thead>
          <tr>
            <th>Ưu tiên</th>
            <th>Gmail / Tên gợi nhớ</th>
            <th>API Key</th>
            <th>Hoạt động (00:00 PT)</th>
            <th>Trạng thái</th>
            <th style="text-align:right">Thao tác</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

async function submitAddGeminiAccountCommon({ labelInputId, keyInputId, btnId, resultBoxId }) {
  const labelEl = document.getElementById(labelInputId);
  const keyEl = document.getElementById(keyInputId);
  const btn = document.getElementById(btnId);
  const box = document.getElementById(resultBoxId);

  const label = labelEl?.value?.trim() || '';
  const apiKey = keyEl?.value?.trim() || '';

  if (!apiKey || apiKey.includes('••••')) {
    flagEmptyInput(keyInputId, 'Vui lòng dán mã GEMINI_API_KEY (AIzaSy...) từ Google AI Studio.');
    return;
  }

  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang kiểm tra...';
  }
  if (box) {
    box.className = 'api-test-result info';
    box.style.display = 'block';
    box.textContent = 'Đang xác thực khóa & quét danh sách model Free khả dụng trên Google AI Studio...';
  }

  try {
    const res = await apiFetch('/api/gemini/accounts', {
      method: 'POST',
      body: {
        label: label || `Gmail Gemini #${(state.geminiPool?.accounts?.length || 0) + 1}`,
        apiKey,
      },
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    window.refreshAiChatModelsCatalog?.();

    if (labelEl) labelEl.value = '';
    if (keyEl) keyEl.value = '';

    if (res.verified) {
      if (box) {
        box.className = 'api-test-result ok';
        box.style.display = 'block';
        box.innerHTML = `✅ <b>Đã nạp &amp; kích hoạt khóa "${esc(res.account?.label)}"!</b> Model sẵn sàng: <code>${esc(res.verifiedModel || 'gemini-4-hydrogen')}</code> (${res.availableCount || 1} model Free khả dụng).`;
      }
      showToast(`Đã thêm khóa Gemini "${res.account?.label}" vào quỹ xoay vòng!`, 'success');
    } else {
      if (box) {
        box.className = 'api-test-result err';
        box.style.display = 'block';
        box.innerHTML = `⚠️ Đã lưu vào bảng nhưng khóa đang báo lỗi: <b>${esc(res.verifyError || 'Không hợp lệ hoặc đang chạm trần quota')}</b>`;
      }
    }
  } catch (err) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent = '❌ ' + err.message;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

async function addGeminiAccountQuickUi() {
  await submitAddGeminiAccountCommon({
    labelInputId: 'inpGeminiQuickLabel',
    keyInputId: 'stGeminiKey',
    btnId: 'btnTestGemini',
    resultBoxId: 'geminiTestResultBox',
  });
}

async function addGeminiAccountModalUi() {
  await submitAddGeminiAccountCommon({
    labelInputId: 'inpGeminiModalLabel',
    keyInputId: 'inpGeminiModalKey',
    btnId: 'btnAddGeminiAccModal',
    resultBoxId: 'geminiModalResultBox',
  });
}

async function testGeminiApi() {
  await addGeminiAccountQuickUi();
}

async function scanAllGeminiAccountsUi() {
  const btn = document.getElementById('btnScanAllGemini');
  const btnExt = document.getElementById('btnScanAllGeminiExt');
  const box = document.getElementById('geminiModalResultBox');
  const boxExt = document.getElementById('geminiTestResultBox');

  if ((state.geminiPool?.accounts?.length || 0) === 0) {
    showToast('Chưa có khóa Gemini nào trong quỹ để kiểm tra.', 'error');
    return;
  }

  const orig = btn ? btn.textContent : '';
  const origExt = btnExt ? btnExt.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang quét...';
  }
  if (btnExt) {
    btnExt.disabled = true;
    btnExt.textContent = '⏳ Đang quét...';
  }

  try {
    const res = await apiFetch('/api/gemini/accounts/scan', {
      method: 'POST',
      body: {},
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    window.refreshAiChatModelsCatalog?.();

    const msgHtml = `✅ Đã kiểm tra xong <b>${res.scannedCount}</b> khóa Gemini • Sẵn sàng hoạt động: <b>${res.okCount} khóa</b>.`;
    if (box && document.getElementById('geminiManagerModal')?.classList.contains('open')) {
      box.className = 'api-test-result ok';
      box.style.display = 'block';
      box.innerHTML = msgHtml;
    } else if (boxExt) {
      boxExt.className = 'api-test-result ok';
      boxExt.style.display = 'block';
      boxExt.innerHTML = msgHtml;
    }
    showToast(`Đã kiểm tra ${res.scannedCount} khóa Gemini (${res.okCount} sẵn sàng)!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = orig;
    }
    if (btnExt) {
      btnExt.disabled = false;
      btnExt.textContent = origExt;
    }
  }
}

async function scanSingleGeminiAccountUi(accId, btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await apiFetch('/api/gemini/accounts/scan', {
      method: 'POST',
      body: { id: accId },
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    const ok = res.singleResult?.ok;
    showToast(
      ok
        ? `Khóa hoạt động tốt (${res.singleResult?.verifiedModel || 'gemini-4-hydrogen'})!`
        : `Khóa báo lỗi: ${res.singleResult?.error || 'Hết lượt / Sai Key'}`,
      ok ? 'success' : 'error'
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function setPrimaryGeminiAccountUi(accId) {
  try {
    const res = await apiFetch(`/api/gemini/accounts/${accId}`, {
      method: 'PATCH',
      body: { setPrimary: true },
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    showToast('Đã đổi khóa Gemini gọi ưu tiên đầu tiên!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function togglePauseGeminiAccountUi(accId, currentStatus) {
  const nextStatus = currentStatus === 'paused' ? 'active' : 'paused';
  try {
    const res = await apiFetch(`/api/gemini/accounts/${accId}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function resetGeminiQuotaUi(accId) {
  try {
    const res = await apiFetch(`/api/gemini/accounts/${accId}`, {
      method: 'PATCH',
      body: { resetQuota: true },
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    showToast('Đã mở lại trạng thái Sẵn sàng cho khóa Gemini này!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function editGeminiLabelUi(accId, currentLabel) {
  const values = await openQuickInputDialog({
    title: 'Đổi tên gợi nhớ khóa Gemini AI',
    subtitle: 'Đặt tên Email Gmail hoặc tên Google Cloud Project để dễ nhận biết khi xoay vòng khóa.',
    confirmText: 'Lưu thay đổi',
    fields: [
      {
        key: 'label',
        label: 'Gmail / Tên gợi nhớ',
        value: currentLabel || '',
        placeholder: 'VD: your-email@example.com',
        required: true,
      },
    ],
  });
  if (!values) return;
  const clean = String(values.label || '').trim();
  if (!clean) return;
  try {
    const res = await apiFetch(`/api/gemini/accounts/${accId}`, {
      method: 'PATCH',
      body: { label: clean },
    });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    showToast('Đã cập nhật tên gợi nhớ cho khóa Gemini!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteGeminiAccountUi(accId, label) {
  if (!confirm(`Xóa khóa Gemini "${label}" khỏi quỹ xoay vòng?`)) return;
  try {
    const res = await apiFetch(`/api/gemini/accounts/${accId}`, { method: 'DELETE' });
    if (res.geminiPool) state.geminiPool = res.geminiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderGeminiAccountsTable();
    showToast('Đã xóa khóa Gemini khỏi quỹ.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ============================================================================
// YouTube Data API v3 Multi-Key Pool & Real Daily Unit Ledger UI
// ============================================================================

function clearYouTubeTestStatus() {
  const box = document.getElementById('youtubeTestResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

function clearYouTubeModalTestStatus() {
  const box = document.getElementById('youtubeModalResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

async function openYouTubeManagerModal() {
  clearYouTubeModalTestStatus();
  const lblEl = document.getElementById('inpYouTubeModalLabel');
  if (lblEl) lblEl.value = '';
  const keyEl = document.getElementById('inpYouTubeModalKey');
  if (keyEl) {
    keyEl.classList.add('is-masked');
    keyEl.value = '';
    clearFieldError(keyEl);
  }
  const limEl = document.getElementById('inpYouTubeModalLimit');
  if (limEl) limEl.value = '10000';
  try {
    const data = await apiFetch('/api/youtube/accounts');
    if (data.youtubePool) state.youtubePool = data.youtubePool;
    if (data.providers) updateProviderBadges(data.providers);
  } catch {
    // fallback to existing pool
  }
  renderYouTubeAccountsTable();
  document.getElementById('youtubeManagerModal')?.classList.add('open');
}

function renderYouTubeExternalSummary(pool) {
  const extWrap = document.getElementById('youtubeExternalStatsWrap');
  if (!extWrap) return;

  const accounts = pool?.accounts || [];
  if (accounts.length === 0) {
    extWrap.innerHTML = `
      <div style="padding:10px 12px;border:1px dashed var(--border);border-radius:8px;background:var(--bg-input);font-size:12px;color:var(--text-muted);">
        Chưa có khóa YouTube Data API v3 nào trong quỹ. Nhập <b>Project + YOUTUBE_API_KEY</b> ở khung bên dưới (10.000 units/ngày miễn phí mỗi Project) để mở khóa Soi Top 10 &amp; Săn Kênh Đối thủ!
      </div>
    `;
    return;
  }

  const totalLimit = Number(pool.totalDailyLimit || 0);
  const used = Number(pool.todayUnitsUsed || 0);
  const rem = Number(pool.todayUnitsRemaining || 0);
  const remPct = totalLimit > 0 ? Math.min(100, Math.max(0, Math.round((rem / totalLimit) * 100))) : 0;
  const activeCnt = Number(pool.activeCount || 0);
  const pri = pool.primaryAccount;
  const remColor = remPct <= 15 ? 'var(--err-text)' : remPct <= 40 ? 'var(--warn-text)' : 'var(--ok-text)';

  extWrap.innerHTML = `
    <div class="serper-ext-stats">
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Hạn mức Còn lại Hôm nay (PT)</div>
        <div class="serper-stat-val" style="color:${remColor}">${fmtNum(rem)} <span style="font-size:12px;font-weight:500;color:var(--text-muted)">/ ${fmtNum(totalLimit)} u</span></div>
        <div class="serper-stat-sub">Đã dùng: <b>${fmtNum(used)} u</b> • Còn ~${fmtNum(pool.estRemainingTop10 || 0)} lần Top 10</div>
      </div>
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Khóa Sẵn Sàng Xoay vòng</div>
        <div class="serper-stat-val" style="color:${activeCnt > 0 ? 'var(--ok-text)' : 'var(--err-text)'}">${activeCnt} <span style="font-size:12px;font-weight:500;color:var(--text-muted)">/ ${accounts.length}</span></div>
        <div class="serper-stat-sub">Tích lũy: ${fmtNum(pool.totalLifetimeUnits || 0)} units</div>
      </div>
      <div class="serper-stat-tile" style="cursor:pointer" onclick="openYouTubeManagerModal()" title="Bấm để mở bảng quản lý chi tiết &amp; đổi khóa ưu tiên">
        <div class="serper-stat-lbl">Đang Gọi Ưu Tiên</div>
        <div class="serper-stat-val" style="font-size:13px;color:#dc2626;margin-top:2px;">★ ${esc(pri?.label || 'Chưa có')}</div>
        <div class="serper-stat-sub">${pri ? `${fmtNum(pri.todayUnits)} / ${fmtNum(pri.dailyLimit)} u` : ''} • Bấm để quản lý</div>
      </div>
    </div>
    <div class="serper-total-bar" title="Còn lại ${remPct}% hạn mức YouTube Data API v3 hôm nay (${fmtNum(rem)} / ${fmtNum(totalLimit)} units)">
      <div class="serper-total-fill" style="width:${remPct}%;background:${remColor === 'var(--err-text)' ? 'var(--err-text)' : remColor === 'var(--warn-text)' ? 'var(--warn-text)' : 'linear-gradient(90deg, var(--success), #34d399)'}"></div>
    </div>
  `;
}

function renderYouTubeAccountsTable(nextPool = null) {
  if (nextPool) state.youtubePool = nextPool;
  const pool = state.youtubePool || { accounts: [], activeCount: 0, totalDailyLimit: 0, todayUnitsUsed: 0, todayUnitsRemaining: 0 };
  renderYouTubeExternalSummary(pool);
  const wrap = document.getElementById('youtubeAccountsTableWrap');
  const pill = document.getElementById('youtubePoolSummaryPill');
  if (pill) {
    if (pool.activeCount > 0) {
      pill.className = 'status-pop-badge on';
      pill.textContent = `${pool.activeCount}/${(pool.accounts || []).length} khóa sẵn sàng • Còn ${fmtNum(pool.todayUnitsRemaining)}/${fmtNum(pool.totalDailyLimit)} units`;
    } else {
      pill.className = 'status-pop-badge off';
      pill.textContent = `0 khóa sẵn sàng (${(pool.accounts || []).length} khóa đã lưu)`;
    }
  }
  if (!wrap) return;

  const accounts = pool.accounts || [];
  if (accounts.length === 0) {
    wrap.innerHTML = `<div style="padding:14px;text-align:center;font-size:12px;color:var(--text-muted);border:1px dashed var(--border);border-radius:8px;">
      Chưa có khóa YouTube Data API v3 nào. Nhập <b>Project / Tên gợi nhớ + YOUTUBE_API_KEY</b> ở trên rồi bấm <b>+ Thêm &amp; Test</b>!
    </div>`;
    return;
  }

  const rowsHtml = accounts
    .map((acc) => {
      let statusHtml = '';
      if (acc.status === 'paused') {
        statusHtml = '<span class="status-pop-badge off">⏸ Tạm tắt</span>';
      } else if (acc.status === 'invalid') {
        statusHtml = `<span class="status-pop-badge warn" style="color:var(--err-text);border-color:rgba(239,68,68,0.4);" title="${esc(acc.lastError)}">❌ Lỗi Key</span>`;
      } else if (acc.status === 'quota_exhausted' || acc.remainingUnits <= 0) {
        statusHtml = `<span class="status-pop-badge warn" title="${esc(acc.lastError || 'Hết hạn mức hôm nay — tự mở lại lúc 14h–15h VN')}">🟠 Hết units hôm nay</span>`;
      } else {
        statusHtml = '<span class="status-pop-badge on">🟢 Sẵn sàng</span>';
      }

      const priHtml = acc.isPrimary
        ? '<span class="status-pop-badge on" title="Khóa đang được ưu tiên gọi đầu tiên">★ Đang dùng</span>'
        : `<button type="button" class="mini-icon-btn" onclick="setPrimaryYouTubeAccountUi('${esc(acc.id)}')" title="Đặt làm khóa gọi ưu tiên đầu tiên">Chọn</button>`;

      const timeSub = acc.lastUsedAt
        ? `Dùng lúc ${fmtTimeShortVi(acc.lastUsedAt)}`
        : acc.lastCheckedAt
          ? `Test lúc ${fmtTimeShortVi(acc.lastCheckedAt)}`
          : 'Chưa kiểm tra';

      const pctUsed = Number(acc.usedPct || 0);
      const barColor = pctUsed >= 90 ? 'var(--err-text)' : pctUsed >= 65 ? 'var(--warn-text)' : 'var(--primary)';
      const safeLblJs = esc(acc.label).replace(/'/g, "\\'");
      const resetBtn =
        acc.status === 'quota_exhausted' || acc.todayUnits > 0
          ? `<button type="button" class="mini-icon-btn" onclick="resetYouTubeQuotaUi('${esc(acc.id)}')" title="Đặt lại bộ đếm units hôm nay về 0 &amp; mở khóa Sẵn sàng">↺</button>`
          : '';

      return `<tr>
        <td style="width:86px">${priHtml}</td>
        <td>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-weight:600;color:var(--text)">${esc(acc.label)}</span>
            <button type="button" class="mini-icon-btn" style="padding:0 5px;height:21px;" onclick="editYouTubeAccountUi('${esc(acc.id)}', '${safeLblJs}', ${Number(acc.dailyLimit || 10000)})" title="Sửa tên gợi nhớ hoặc hạn mức ngày">${ICON_PENCIL_MINI_SVG}</button>
          </div>
          <div style="font-size:10.5px;color:var(--text-muted)">${esc(timeSub)}</div>
        </td>
        <td><code style="font-size:11.5px;color:var(--text-secondary)">${esc(acc.apiKeyMasked)}</code></td>
        <td style="min-width:165px;">
          <div style="font-size:12px;display:flex;justify-content:space-between;gap:6px;">
            <span><b>${fmtNum(acc.todayUnits)}</b> / ${fmtNum(acc.dailyLimit)} u</span>
            <span style="color:var(--ok-text);font-weight:600;">còn ${fmtNum(acc.remainingUnits)}</span>
          </div>
          <div class="serper-total-bar" style="margin-top:4px;height:5px;">
            <div class="serper-total-fill" style="width:${Math.min(100, pctUsed)}%;background:${barColor}"></div>
          </div>
          <div style="font-size:10.3px;color:var(--text-muted);margin-top:2px;">Tích lũy: ${fmtNum(acc.totalUnits || 0)} units</div>
        </td>
        <td>${statusHtml}</td>
        <td style="text-align:right;white-space:nowrap;">
          ${resetBtn}
          <button type="button" class="mini-icon-btn" onclick="scanSingleYouTubeAccountUi('${esc(acc.id)}', this)" title="Kiểm tra kết nối trực tiếp khóa này (1 unit)">${ICON_SYNC_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" onclick="togglePauseYouTubeAccountUi('${esc(acc.id)}', '${esc(acc.status)}')" title="${acc.status === 'paused' ? 'Bật lại khóa này' : 'Tạm ngưng dùng khóa này'}">${acc.status === 'paused' ? ICON_PLAY_MINI_SVG : ICON_PAUSE_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" style="color:var(--err-text)" onclick="deleteYouTubeAccountUi('${esc(acc.id)}', '${safeLblJs}')" title="Xóa khóa này khỏi quỹ">${ICON_TRASH_MINI_SVG}</button>
        </td>
      </tr>`;
    })
    .join('');

  wrap.innerHTML = `
    <div class="serper-pool-wrap">
      <table class="serper-pool-table" style="min-width:0;width:100%;">
        <thead>
          <tr>
            <th>Ưu tiên</th>
            <th>Project / Tên gợi nhớ</th>
            <th>API Key</th>
            <th>Đã dùng Hôm nay (00:00 PT)</th>
            <th>Trạng thái</th>
            <th style="text-align:right">Thao tác</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

async function submitAddYouTubeAccountCommon({ labelInputId, keyInputId, limitInputId, btnId, resultBoxId }) {
  const labelEl = document.getElementById(labelInputId);
  const keyEl = document.getElementById(keyInputId);
  const limEl = limitInputId ? document.getElementById(limitInputId) : null;
  const btn = document.getElementById(btnId);
  const box = document.getElementById(resultBoxId);

  const label = labelEl?.value?.trim() || '';
  const apiKey = keyEl?.value?.trim() || '';
  const dailyLimit = limEl ? Number(limEl.value || 10000) : 10000;

  if (!apiKey || apiKey.includes('••••')) {
    flagEmptyInput(keyInputId, 'Vui lòng dán mã YOUTUBE_API_KEY (AIzaSy...) từ Google Cloud Console.');
    return;
  }

  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang test (1u)...';
  }
  if (box) {
    box.className = 'api-test-result info';
    box.style.display = 'block';
    box.textContent = 'Đang xác thực khóa YouTube Data API v3 (chỉ tốn 1 unit)...';
  }

  try {
    const res = await apiFetch('/api/youtube/accounts', {
      method: 'POST',
      body: {
        label: label || `YouTube Project #${(state.youtubePool?.accounts?.length || 0) + 1}`,
        apiKey,
        dailyLimit,
      },
    });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    updateSettingsTabStatusDots();

    if (labelEl) labelEl.value = '';
    if (keyEl) keyEl.value = '';

    if (res.verified) {
      if (box) {
        box.className = 'api-test-result ok';
        box.style.display = 'block';
        box.innerHTML = `✅ <b>Đã nạp &amp; kích hoạt khóa "${esc(res.account?.label)}"!</b> Sẵn sàng xoay vòng với hạn mức ${fmtNum(res.account?.dailyLimit || 10000)} units/ngày.`;
      }
      showToast(`Đã thêm khóa YouTube "${res.account?.label}" vào quỹ xoay vòng!`, 'success');
    } else if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.innerHTML = `⚠️ Đã lưu nhưng khóa đang báo lỗi: <b>${esc(res.verifyError || 'Không hợp lệ hoặc hết quota')}</b>`;
    }
  } catch (err) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent = '❌ ' + err.message;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

async function addYouTubeAccountQuickUi() {
  await submitAddYouTubeAccountCommon({
    labelInputId: 'inpYouTubeQuickLabel',
    keyInputId: 'stYouTubeKey',
    btnId: 'btnAddYouTubeQuick',
    resultBoxId: 'youtubeTestResultBox',
  });
}

async function addYouTubeAccountModalUi() {
  await submitAddYouTubeAccountCommon({
    labelInputId: 'inpYouTubeModalLabel',
    keyInputId: 'inpYouTubeModalKey',
    limitInputId: 'inpYouTubeModalLimit',
    btnId: 'btnAddYouTubeAccModal',
    resultBoxId: 'youtubeModalResultBox',
  });
}

async function scanAllYouTubeAccountsUi() {
  const btn = document.getElementById('btnScanAllYouTube');
  const btnExt = document.getElementById('btnScanAllYouTubeExt');
  if ((state.youtubePool?.accounts?.length || 0) === 0) {
    showToast('Chưa có khóa YouTube nào trong quỹ để kiểm tra.', 'error');
    return;
  }
  const orig = btn ? btn.textContent : '';
  const origExt = btnExt ? btnExt.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang test...'; }
  if (btnExt) { btnExt.disabled = true; btnExt.textContent = '⏳ Đang test...'; }
  try {
    const res = await apiFetch('/api/youtube/accounts/scan', { method: 'POST', body: {} });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    updateSettingsTabStatusDots();
    showToast(`Đã kiểm tra ${res.scannedCount} khóa YouTube: ${res.okCount} khóa sẵn sàng!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
    if (btnExt) { btnExt.disabled = false; btnExt.textContent = origExt; }
  }
}

async function scanSingleYouTubeAccountUi(accId, btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await apiFetch('/api/youtube/accounts/scan', { method: 'POST', body: { id: accId } });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    updateSettingsTabStatusDots();
    const ok = res.singleResult?.ok;
    showToast(ok ? 'Khóa YouTube hoạt động tốt (1 unit probe)!' : `Khóa báo lỗi: ${res.singleResult?.error || 'Lỗi'}`, ok ? 'success' : 'error');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function setPrimaryYouTubeAccountUi(accId) {
  try {
    const res = await apiFetch(`/api/youtube/accounts/${accId}`, { method: 'PATCH', body: { setPrimary: true } });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    showToast('Đã đổi khóa YouTube ưu tiên đầu tiên!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function togglePauseYouTubeAccountUi(accId, currentStatus) {
  const nextStatus = currentStatus === 'paused' ? 'active' : 'paused';
  try {
    const res = await apiFetch(`/api/youtube/accounts/${accId}`, { method: 'PATCH', body: { status: nextStatus } });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    updateSettingsTabStatusDots();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function resetYouTubeQuotaUi(accId) {
  try {
    const res = await apiFetch(`/api/youtube/accounts/${accId}`, { method: 'PATCH', body: { resetQuota: true } });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    updateSettingsTabStatusDots();
    showToast('Đã đặt lại bộ đếm units hôm nay về 0 và mở lại trạng thái Sẵn sàng!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function editYouTubeAccountUi(accId, currentLabel, currentLimit) {
  const values = await openQuickInputDialog({
    title: 'Chỉnh sửa khóa YouTube Data API v3',
    subtitle: 'Đổi tên Project gợi nhớ hoặc chỉnh hạn mức units/ngày nếu Google Cloud Project được cấp quota cao hơn.',
    confirmText: 'Lưu thay đổi',
    fields: [
      { key: 'label', label: 'Project / Tên gợi nhớ', value: currentLabel || '', required: true },
      { key: 'dailyLimit', label: 'Hạn mức ngày (units)', type: 'number', value: String(currentLimit || 10000), required: true },
    ],
  });
  if (!values) return;
  try {
    const res = await apiFetch(`/api/youtube/accounts/${accId}`, {
      method: 'PATCH',
      body: { label: values.label, dailyLimit: Number(values.dailyLimit || 10000) },
    });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    showToast('Đã cập nhật thông tin khóa YouTube!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteYouTubeAccountUi(accId, label) {
  if (!confirm(`Xóa khóa YouTube "${label}" khỏi quỹ xoay vòng?`)) return;
  try {
    const res = await apiFetch(`/api/youtube/accounts/${accId}`, { method: 'DELETE' });
    if (res.youtubePool) state.youtubePool = res.youtubePool;
    if (res.providers) updateProviderBadges(res.providers);
    renderYouTubeAccountsTable();
    updateSettingsTabStatusDots();
    showToast('Đã xóa khóa YouTube khỏi quỹ.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ============================================================================
// SerpApi Multi-Key Pool Manager UI (Google Ads Transparency Center — 250/mo)
// ============================================================================

function clearSerpApiTestStatus() {
  const box = document.getElementById('serpapiTestResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

function clearSerpApiModalTestStatus() {
  const box = document.getElementById('serpapiModalResultBox');
  if (box) {
    box.style.display = 'none';
    box.textContent = '';
  }
}

async function openSerpApiManagerModal() {
  clearSerpApiModalTestStatus();
  const lblEl = document.getElementById('inpSerpApiModalLabel');
  if (lblEl) lblEl.value = '';
  const keyEl = document.getElementById('inpSerpApiModalKey');
  if (keyEl) {
    keyEl.classList.add('is-masked');
    keyEl.value = '';
    clearFieldError(keyEl);
  }
  try {
    const data = await apiFetch('/api/serpapi/accounts');
    if (data.serpapiPool) state.serpapiPool = data.serpapiPool;
    if (data.providers) updateProviderBadges(data.providers);
  } catch {
    // fallback to existing pool
  }
  renderSerpApiAccountsTable();
  document.getElementById('serpapiManagerModal')?.classList.add('open');
}

function renderSerpApiExternalSummary(pool) {
  const extWrap = document.getElementById('serpapiExternalStatsWrap');
  if (!extWrap) return;

  const accounts = pool?.accounts || [];
  if (accounts.length === 0) {
    extWrap.innerHTML = `
      <div style="padding:10px 12px;border:1px dashed var(--border);border-radius:8px;background:var(--bg-input);font-size:12px;color:var(--text-muted);">
        Chưa có khóa SerpApi nào trong quỹ. Dán <b>Your Private API Key</b> ở khung bên dưới (250 lượt/tháng miễn phí — kiểm tra kết nối tốn 0 lượt) để bật Tab <b>5. 📢 Soi Ads Đối thủ</b> ngay trong công cụ!
      </div>
    `;
    return;
  }

  const totalLimit = Number(pool.totalMonthlyLimit || 0);
  const used = Number(pool.totalMonthUsage || 0);
  const rem = Number(pool.totalRemaining || 0);
  const remPct = totalLimit > 0 ? Math.min(100, Math.max(0, Math.round((rem / totalLimit) * 100))) : 0;
  const activeCnt = Number(pool.activeCount || 0);
  const pri = pool.primaryAccount;
  const remColor = remPct <= 15 ? 'var(--err-text)' : remPct <= 40 ? 'var(--warn-text)' : 'var(--ok-text)';

  extWrap.innerHTML = `
    <div class="serper-ext-stats">
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Lượt Còn lại Tháng này</div>
        <div class="serper-stat-val" style="color:${remColor}">${fmtNum(rem)} <span style="font-size:12px;font-weight:500;color:var(--text-muted)">/ ${fmtNum(totalLimit)}</span></div>
        <div class="serper-stat-sub">Đã dùng: <b>${fmtNum(used)}</b> lượt • 1 lượt = tối đa 40 mẫu Ads</div>
      </div>
      <div class="serper-stat-tile">
        <div class="serper-stat-lbl">Khóa Sẵn Sàng Xoay vòng</div>
        <div class="serper-stat-val" style="color:${activeCnt > 0 ? 'var(--ok-text)' : 'var(--err-text)'}">${activeCnt} <span style="font-size:12px;font-weight:500;color:var(--text-muted)">/ ${accounts.length}</span></div>
        <div class="serper-stat-sub">Đệm SQLite: 7 ngày (chi tiết 30 ngày)</div>
      </div>
      <div class="serper-stat-tile" style="cursor:pointer" onclick="openSerpApiManagerModal()" title="Bấm để mở bảng quản lý chi tiết &amp; đổi khóa ưu tiên">
        <div class="serper-stat-lbl">Đang Gọi Ưu Tiên</div>
        <div class="serper-stat-val" style="font-size:13px;color:var(--warn-text);margin-top:2px;">★ ${esc(pri?.label || 'Chưa có')}</div>
        <div class="serper-stat-sub">${pri ? `${esc(pri.planName || 'Free Plan')} • còn ${fmtNum(pri.remainingSearches)}` : ''}</div>
      </div>
    </div>
    <div class="serper-total-bar" title="Còn lại ${remPct}% hạn mức SerpApi tháng này (${fmtNum(rem)} / ${fmtNum(totalLimit)} lượt)">
      <div class="serper-total-fill" style="width:${remPct}%;background:${remColor === 'var(--err-text)' ? 'var(--err-text)' : remColor === 'var(--warn-text)' ? 'var(--warn-text)' : 'linear-gradient(90deg, var(--success), #34d399)'}"></div>
    </div>
  `;
}

function renderSerpApiAccountsTable(nextPool = null) {
  if (nextPool) state.serpapiPool = nextPool;
  const pool = state.serpapiPool || { accounts: [], activeCount: 0, totalMonthlyLimit: 0, totalMonthUsage: 0, totalRemaining: 0 };
  renderSerpApiExternalSummary(pool);
  const wrap = document.getElementById('serpapiAccountsTableWrap');
  const pill = document.getElementById('serpapiPoolSummaryPill');
  if (pill) {
    if (pool.activeCount > 0) {
      pill.className = 'status-pop-badge on';
      pill.textContent = `${pool.activeCount}/${(pool.accounts || []).length} khóa sẵn sàng • Còn ${fmtNum(pool.totalRemaining)}/${fmtNum(pool.totalMonthlyLimit)} lượt`;
    } else {
      pill.className = 'status-pop-badge off';
      pill.textContent = `0 khóa sẵn sàng (${(pool.accounts || []).length} khóa đã lưu)`;
    }
  }
  if (!wrap) return;

  const accounts = pool.accounts || [];
  if (accounts.length === 0) {
    wrap.innerHTML = `<div style="padding:14px;text-align:center;font-size:12px;color:var(--text-muted);border:1px dashed var(--border);border-radius:8px;">
      Chưa có khóa SerpApi nào. Dán <b>Your Private API Key</b> ở trên rồi bấm <b>+ Thêm &amp; Kiểm tra</b>!
    </div>`;
    return;
  }

  const rowsHtml = accounts
    .map((acc) => {
      let statusHtml = '';
      if (acc.status === 'paused') {
        statusHtml = '<span class="status-pop-badge off">⏸ Tạm tắt</span>';
      } else if (acc.status === 'invalid') {
        statusHtml = `<span class="status-pop-badge warn" style="color:var(--err-text);border-color:rgba(239,68,68,0.4);" title="${esc(acc.lastError)}">❌ Lỗi Key</span>`;
      } else if (acc.status === 'quota_exhausted' || acc.remainingSearches <= 0) {
        statusHtml = `<span class="status-pop-badge warn" title="${esc(acc.lastError || 'Đã hết lượt tháng này — tự reset đầu chu kỳ tháng mới')}">🟠 Hết lượt tháng</span>`;
      } else {
        statusHtml = '<span class="status-pop-badge on">🟢 Sẵn sàng</span>';
      }

      const priHtml = acc.isPrimary
        ? '<span class="status-pop-badge on" title="Khóa đang được ưu tiên gọi đầu tiên">★ Đang dùng</span>'
        : `<button type="button" class="mini-icon-btn" onclick="setPrimarySerpApiAccountUi('${esc(acc.id)}')" title="Đặt làm khóa gọi ưu tiên đầu tiên">Chọn</button>`;

      const timeSub = acc.lastUsedAt
        ? `Dùng lúc ${fmtTimeShortVi(acc.lastUsedAt)}`
        : acc.lastCheckedAt
          ? `Đồng bộ lúc ${fmtTimeShortVi(acc.lastCheckedAt)}`
          : 'Chưa đồng bộ';

      const pctUsed = Number(acc.usedPct || 0);
      const barColor = pctUsed >= 90 ? 'var(--err-text)' : pctUsed >= 65 ? 'var(--warn-text)' : 'var(--primary)';
      const safeLblJs = esc(acc.label).replace(/'/g, "\\'");

      return `<tr>
        <td style="width:86px">${priHtml}</td>
        <td>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-weight:600;color:var(--text)">${esc(acc.label)}</span>
            <button type="button" class="mini-icon-btn" style="padding:0 5px;height:21px;" onclick="editSerpApiLabelUi('${esc(acc.id)}', '${safeLblJs}')" title="Sửa tên gợi nhớ">${ICON_PENCIL_MINI_SVG}</button>
          </div>
          <div style="font-size:10.5px;color:var(--text-muted)">${esc(acc.planName || 'Free Plan')} • ${esc(timeSub)}</div>
        </td>
        <td><code style="font-size:11.5px;color:var(--text-secondary)">${esc(acc.apiKeyMasked)}</code></td>
        <td style="min-width:165px;">
          <div style="font-size:12px;display:flex;justify-content:space-between;gap:6px;">
            <span><b>${fmtNum(acc.thisMonthUsage)}</b> / ${fmtNum(acc.monthlyLimit)}</span>
            <span style="color:var(--ok-text);font-weight:600;">còn ${fmtNum(acc.remainingSearches)}</span>
          </div>
          <div class="serper-total-bar" style="margin-top:4px;height:5px;">
            <div class="serper-total-fill" style="width:${Math.min(100, pctUsed)}%;background:${barColor}"></div>
          </div>
        </td>
        <td>${statusHtml}</td>
        <td style="text-align:right;white-space:nowrap;">
          <button type="button" class="mini-icon-btn" onclick="scanSingleSerpApiAccountUi('${esc(acc.id)}', this)" title="Đồng bộ số lượt thực từ /account.json (0 lượt)">${ICON_SYNC_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" onclick="togglePauseSerpApiAccountUi('${esc(acc.id)}', '${esc(acc.status)}')" title="${acc.status === 'paused' ? 'Bật lại khóa này' : 'Tạm ngưng dùng khóa này'}">${acc.status === 'paused' ? ICON_PLAY_MINI_SVG : ICON_PAUSE_MINI_SVG}</button>
          <button type="button" class="mini-icon-btn" style="color:var(--err-text)" onclick="deleteSerpApiAccountUi('${esc(acc.id)}', '${safeLblJs}')" title="Xóa khóa này khỏi quỹ">${ICON_TRASH_MINI_SVG}</button>
        </td>
      </tr>`;
    })
    .join('');

  wrap.innerHTML = `
    <div class="serper-pool-wrap">
      <table class="serper-pool-table" style="min-width:0;width:100%;">
        <thead>
          <tr>
            <th>Ưu tiên</th>
            <th>Tài khoản / Gói</th>
            <th>API Key</th>
            <th>Hạn mức Tháng này</th>
            <th>Trạng thái</th>
            <th style="text-align:right">Thao tác</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

async function submitAddSerpApiAccountCommon({ labelInputId, keyInputId, btnId, resultBoxId }) {
  const labelEl = document.getElementById(labelInputId);
  const keyEl = document.getElementById(keyInputId);
  const btn = document.getElementById(btnId);
  const box = document.getElementById(resultBoxId);

  const label = labelEl?.value?.trim() || '';
  const apiKey = keyEl?.value?.trim() || '';

  if (!apiKey || apiKey.includes('••••')) {
    flagEmptyInput(keyInputId, 'Vui lòng dán chuỗi Your Private API Key từ serpapi.com/manage-api-key.');
    return;
  }

  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang kiểm tra...';
  }
  if (box) {
    box.className = 'api-test-result info';
    box.style.display = 'block';
    box.textContent = 'Đang xác thực khóa qua /account.json của SerpApi (tốn 0 lượt)...';
  }

  try {
    const res = await apiFetch('/api/serpapi/accounts', {
      method: 'POST',
      body: { label, apiKey },
    });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    updateSettingsTabStatusDots();

    if (labelEl) labelEl.value = '';
    if (keyEl) keyEl.value = '';

    if (res.verified) {
      if (box) {
        box.className = 'api-test-result ok';
        box.style.display = 'block';
        box.innerHTML = `✅ <b>Đã kích hoạt khóa "${esc(res.account?.label)}" (${esc(res.account?.planName || 'Free Plan')})!</b> Còn lại <b>${fmtNum(res.account?.remainingSearches || 0)} / ${fmtNum(res.account?.monthlyLimit || 250)}</b> lượt tháng này.`;
      }
      showToast(`Đã thêm khóa SerpApi "${res.account?.label}" thành công!`, 'success');
    } else if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.innerHTML = `⚠️ Đã lưu nhưng khóa đang báo lỗi: <b>${esc(res.verifyError || 'Không hợp lệ hoặc hết lượt tháng')}</b>`;
    }
  } catch (err) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent = '❌ ' + err.message;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

async function addSerpApiAccountQuickUi() {
  await submitAddSerpApiAccountCommon({
    labelInputId: 'inpSerpApiQuickLabel',
    keyInputId: 'stSerpApiKey',
    btnId: 'btnAddSerpApiQuick',
    resultBoxId: 'serpapiTestResultBox',
  });
}

async function addSerpApiAccountModalUi() {
  await submitAddSerpApiAccountCommon({
    labelInputId: 'inpSerpApiModalLabel',
    keyInputId: 'inpSerpApiModalKey',
    btnId: 'btnAddSerpApiAccModal',
    resultBoxId: 'serpapiModalResultBox',
  });
}

async function scanAllSerpApiAccountsUi() {
  const btn = document.getElementById('btnScanAllSerpApi');
  const btnExt = document.getElementById('btnScanAllSerpApiExt');
  if ((state.serpapiPool?.accounts?.length || 0) === 0) {
    showToast('Chưa có khóa SerpApi nào trong quỹ để đồng bộ.', 'error');
    return;
  }
  const orig = btn ? btn.textContent : '';
  const origExt = btnExt ? btnExt.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang đồng bộ...'; }
  if (btnExt) { btnExt.disabled = true; btnExt.textContent = '⏳ Đang đồng bộ...'; }
  try {
    const res = await apiFetch('/api/serpapi/accounts/scan', { method: 'POST', body: {} });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    updateSettingsTabStatusDots();
    showToast(`Đã đồng bộ ${res.scannedCount} khóa SerpApi (0 lượt): ${res.okCount} khóa sẵn sàng!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
    if (btnExt) { btnExt.disabled = false; btnExt.textContent = origExt; }
  }
}

async function scanSingleSerpApiAccountUi(accId, btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await apiFetch('/api/serpapi/accounts/scan', { method: 'POST', body: { id: accId } });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    updateSettingsTabStatusDots();
    const ok = res.singleResult?.ok;
    showToast(
      ok
        ? `Đồng bộ xong: còn ${fmtNum(res.singleResult?.account?.remainingSearches || 0)} lượt tháng này!`
        : `Khóa báo lỗi: ${res.singleResult?.error || 'Lỗi'}`,
      ok ? 'success' : 'error'
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function setPrimarySerpApiAccountUi(accId) {
  try {
    const res = await apiFetch(`/api/serpapi/accounts/${accId}`, { method: 'PATCH', body: { setPrimary: true } });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    showToast('Đã đổi khóa SerpApi ưu tiên đầu tiên!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function togglePauseSerpApiAccountUi(accId, currentStatus) {
  const nextStatus = currentStatus === 'paused' ? 'active' : 'paused';
  try {
    const res = await apiFetch(`/api/serpapi/accounts/${accId}`, { method: 'PATCH', body: { status: nextStatus } });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    updateSettingsTabStatusDots();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function editSerpApiLabelUi(accId, currentLabel) {
  const values = await openQuickInputDialog({
    title: 'Đổi tên gợi nhớ khóa SerpApi',
    confirmText: 'Lưu thay đổi',
    fields: [{ key: 'label', label: 'Email / Tên gợi nhớ', value: currentLabel || '', required: true }],
  });
  if (!values) return;
  try {
    const res = await apiFetch(`/api/serpapi/accounts/${accId}`, { method: 'PATCH', body: { label: values.label } });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    showToast('Đã cập nhật tên gợi nhớ khóa SerpApi!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteSerpApiAccountUi(accId, label) {
  if (!confirm(`Xóa khóa SerpApi "${label}" khỏi quỹ xoay vòng?`)) return;
  try {
    const res = await apiFetch(`/api/serpapi/accounts/${accId}`, { method: 'DELETE' });
    if (res.serpapiPool) state.serpapiPool = res.serpapiPool;
    if (res.providers) updateProviderBadges(res.providers);
    renderSerpApiAccountsTable();
    updateSettingsTabStatusDots();
    showToast('Đã xóa khóa SerpApi khỏi quỹ.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadSettingsAdsAccounts() {
  const sel = document.getElementById('stAccountDropdown');
  sel.innerHTML = '<option value="">Đang tải danh sách tài khoản Google Ads...</option>';
  try {
    const data = await apiFetch('/api/google-ads/accounts');
    state.settingsAccounts = data.accounts || [];
    sel.innerHTML = '<option value="">-- Chọn 1 tài khoản con (Client Account) --</option>';
    state.settingsAccounts.forEach((acc, idx) => {
      const tag = acc.isManager ? '[MCC Quản lý]' : acc.isTest ? '[Tài khoản Test]' : `[${acc.status}]`;
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${tag} ${acc.name} (${acc.customerId}${acc.currency ? ' - ' + acc.currency : ''})`;
      if (acc.isManager) opt.disabled = true;
      sel.appendChild(opt);
    });
    showToast(`Tìm thấy ${state.settingsAccounts.length} tài khoản trên Google Ads ${data.apiVersion}!`, 'success');
  } catch (err) {
    sel.innerHTML = '<option value="">Lỗi tải danh sách tài khoản</option>';
    showToast(err.message, 'error');
  }
}

function onPickSettingsAccount() {
  const idx = document.getElementById('stAccountDropdown').value;
  if (idx === '' || !state.settingsAccounts[idx]) return;
  const acc = state.settingsAccounts[idx];
  document.getElementById('stCustomerId').value = acc.customerId;
  document.getElementById('stLoginCustomerId').value = acc.loginCustomerId;
}

async function saveApiSettings() {
  try {
    const gscIdVal = document.getElementById('stGscGoogleClientId')?.value?.trim() || '';
    const gscSecVal = document.getElementById('stGscGoogleClientSecret')?.value?.trim() || '';
    if ((gscIdVal && !gscSecVal) || (!gscIdVal && gscSecVal)) {
      showToast('Ở Tab GSC, vui lòng điền đủ cả Client ID và Client Secret (hoặc để trống cả 2 ô).', 'error');
      switchSettingsTab('gsc');
      return;
    }

    const ga4UseGsc = document.getElementById('chkGa4UseGscOAuth')?.checked !== false;
    const ga4IdVal = document.getElementById('stGa4GoogleClientId')?.value?.trim() || '';
    const ga4SecVal = document.getElementById('stGa4GoogleClientSecret')?.value?.trim() || '';
    if (!ga4UseGsc && ((ga4IdVal && !ga4SecVal) || (!ga4IdVal && ga4SecVal))) {
      showToast('Ở Tab GA4, vui lòng điền đủ cả Client ID và Client Secret riêng (hoặc tích dùng chung cổng GSC).', 'error');
      switchSettingsTab('ga4');
      return;
    }

    const res = await apiFetch('/api/settings', {
      method: 'POST',
      body: {
        googleClientId: document.getElementById('stGoogleClientId').value,
        googleClientSecret: document.getElementById('stGoogleClientSecret').value,
        googleGscClientId: gscIdVal,
        googleGscClientSecret: gscSecVal,
        clearGoogleGscOAuth: !gscIdVal && !gscSecVal,
        ga4UseGscOAuth: ga4UseGsc,
        googleGa4ClientId: ga4IdVal,
        googleGa4ClientSecret: ga4SecVal,
        clearGoogleGa4OAuth: !ga4IdVal && !ga4SecVal,
        googleAdsCustomerId: document.getElementById('stCustomerId').value,
        googleAdsLoginCustomerId: document.getElementById('stLoginCustomerId').value,
        serpProvider: document.getElementById('stSerpProvider')?.value || 'auto',
        serperEmail: document.getElementById('inpSerperEmail')?.value || '',
        serperApiKey: document.getElementById('stSerperKey')?.value || '',
        serperCredits: Number(document.getElementById('inpSerperCredits')?.value ?? 2500),
        dataForSeoLogin: document.getElementById('stDfsLogin').value,
        dataForSeoPassword: document.getElementById('stDfsPassword').value,
        geminiLabel: document.getElementById('inpGeminiQuickLabel')?.value || '',
        geminiApiKey: document.getElementById('stGeminiKey')?.value || '',
      },
    });
    updateProviderBadges(res.providers);
    if (res.serperPool) renderSerperAccountsTable(res.serperPool);
    if (res.geminiPool) renderGeminiAccountsTable(res.geminiPool);
    showToast('Đã lưu cấu hình API thành công!', 'success');
    closeModal('settingsModal');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function onPasteTunnelTokenInput(inputEl) {
  if (!inputEl) return;
  const raw = String(inputEl.value || '').trim();
  if (!raw || raw.includes('••••')) return;
  if (raw.includes(' ')) {
    const match = raw.match(/eyJ[A-Za-z0-9+/=_-]{20,}(?:\.[A-Za-z0-9+/=_-]+)*/);
    if (match) {
      inputEl.value = match[0];
      showToast('Đã tự động tách mã Cloudflare Tunnel Token!', 'success');
    }
  }
}

function renderTunnelSettingsStatus(tunnel) {
  const badge = document.getElementById('tunnelLiveBadge');
  const btnDl = document.getElementById('btnInstallCloudflared');
  const btnRe = document.getElementById('btnRestartTunnel');
  const box = document.getElementById('tunnelStatusInfoBox');
  if (!badge) return;

  const t = tunnel || {};
  if (btnDl) btnDl.style.display = t.hasBinary ? 'none' : '';
  if (btnRe) btnRe.style.display = t.configured && t.hasBinary ? '' : 'none';

  if (t.connected) {
    badge.className = 'status-pop-badge on';
    badge.textContent = '🟢 Đã kết nối Internet';
    if (box) {
      box.className = 'api-test-result ok';
      box.style.display = 'block';
      const urlHtml = t.publicUrl
        ? `<a href="${esc(t.publicUrl)}" target="_blank" rel="noopener" style="color:var(--pt-flt-text);font-weight:700">${esc(t.publicUrl)}</a>`
        : 'Subdomain trên Cloudflare';
      const pwWarn =
        t.remoteAuthEnabled === false
          ? '<br/>🔓 <b>Chế độ:</b> Đang tắt khóa mật khẩu (truy cập thẳng qua Subdomain).'
          : !t.hasPassword
            ? '<br/>⚠️ <b>Lưu ý:</b> Bạn chưa đặt <i>Mật khẩu bảo vệ từ xa</i> nên truy cập từ ngoài sẽ tạm khóa để bảo vệ API.'
            : '<br/>🔒 <b>Bảo mật:</b> Đang bật khóa mật khẩu bảo vệ từ xa.';
      box.innerHTML = `✅ Cloudflare Tunnel đang trực tuyến qua ${urlHtml}.${pwWarn}`;
    }
  } else if (t.state === 'starting') {
    badge.className = 'status-pop-badge warn';
    badge.textContent = '🟡 Đang nối mạng...';
    if (box) {
      box.className = 'api-test-result info';
      box.style.display = 'block';
      box.textContent = 'Đang đăng ký đường truyền bảo mật với mạng lưới Cloudflare...';
    }
  } else if (t.state === 'error' || (t.configured && t.enabled && !t.hasBinary)) {
    badge.className = 'status-pop-badge warn';
    badge.textContent = !t.hasBinary ? '🟠 Cần tải cloudflared' : '🔴 Lỗi kết nối';
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent =
        t.lastError ||
        'Chưa có file cloudflared.exe trên máy. Hãy bấm nút "⬇ Tự tải cloudflared.exe" ở góc trên bên phải khung này.';
    }
  } else {
    badge.className = 'status-pop-badge off';
    badge.textContent = t.hasBinary ? 'Sẵn sàng (Chưa bật)' : 'Tùy chọn';
    if (box) {
      box.style.display = 'none';
      box.textContent = '';
    }
  }
}

async function installCloudflaredUi() {
  const btn = document.getElementById('btnInstallCloudflared');
  const box = document.getElementById('tunnelStatusInfoBox');
  if (!btn) return;
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Đang tải (~38MB)...';
  if (box) {
    box.className = 'api-test-result info';
    box.style.display = 'block';
    box.textContent = 'Đang tải trình kết nối cloudflared.exe chính chủ từ GitHub Cloudflare vào thư mục bin/...';
  }
  try {
    const res = await apiFetch('/api/tunnel/install-binary', { method: 'POST' });
    renderTunnelSettingsStatus(res.tunnel);
    showToast('Đã cài đặt cloudflared.exe thành công!', 'success');
    if (res.tunnel?.state === 'starting') {
      setTimeout(async () => {
        try {
          const h = await apiFetch('/api/health');
          if (h.tunnel) renderTunnelSettingsStatus(h.tunnel);
        } catch {}
      }, 2800);
    }
  } catch (err) {
    if (box) {
      box.className = 'api-test-result err';
      box.style.display = 'block';
      box.textContent = '❌ ' + err.message;
    }
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function restartTunnelUi() {
  const btn = document.getElementById('btnRestartTunnel');
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch('/api/tunnel/restart', { method: 'POST' });
    renderTunnelSettingsStatus(res.tunnel);
    setTimeout(async () => {
      try {
        const h = await apiFetch('/api/health');
        if (h.tunnel) renderTunnelSettingsStatus(h.tunnel);
      } catch {}
      if (btn) btn.disabled = false;
    }, 2500);
  } catch (err) {
    if (btn) btn.disabled = false;
    showToast(err.message, 'error');
  }
}

async function remoteLogout() {
  try {
    await apiFetch('/api/auth/remote-logout', { method: 'POST' });
  } catch {}
  window.location.reload();
}

async function shutdownServer() {
  if (!confirm('Bạn muốn tắt máy chủ Keyword Planner SEO đang chạy trên máy tính? (Khi cần mở lại, bạn có thể bấm Bật ngay trên Mini App hoặc mở Keyword-Planner-Launcher.exe)')) {
    return;
  }
  try {
    await apiFetch('/api/shutdown', { method: 'POST' });
    document.body.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;gap:12px;color:#94a3b8;text-align:center;padding:24px;">
      <h2 style="color:#f8fafc">Ứng dụng đã tắt an toàn</h2>
      <div>Bạn có thể đóng tab trình duyệt này. Khi cần dùng lại, chỉ cần bấm <b>Bật Máy Chủ</b> trên cửa sổ <b>Keyword-Planner-Launcher.exe</b> (hoặc dưới khay đồng hồ Windows).</div>
    </div>`;
  } catch {
    // Expected if connection closes immediately
  }
}

let activeQuickInputSession = null;

function openQuickInputDialog({
  title = 'Chỉnh sửa thông tin',
  subtitle = '',
  confirmText = 'Lưu thay đổi',
  fields = [],
} = {}) {
  if (activeQuickInputSession?.resolve) {
    activeQuickInputSession.resolve(null);
    activeQuickInputSession = null;
  }

  const modal = document.getElementById('quickInputModal');
  const titleEl = document.getElementById('quickInputTitle');
  const subEl = document.getElementById('quickInputSubtitle');
  const fieldsWrap = document.getElementById('quickInputFieldsWrap');
  const confirmBtn = document.getElementById('btnQuickInputConfirm');
  if (!modal || !fieldsWrap) return Promise.resolve(null);

  if (titleEl) titleEl.textContent = title;
  if (subEl) {
    subEl.textContent = subtitle;
    subEl.style.display = subtitle ? 'block' : 'none';
  }
  if (confirmBtn) confirmBtn.textContent = confirmText;

  const normalizedFields = fields.map((f, idx) => ({
    key: f.key || `field_${idx}`,
    inputId: `qiFieldInp_${idx}`,
    label: f.label || '',
    type: f.type === 'number' ? 'number' : 'text',
    value: f.value ?? '',
    placeholder: f.placeholder || '',
    hint: f.hint || '',
    required: Boolean(f.required),
  }));

  fieldsWrap.innerHTML = normalizedFields
    .map(
      (f) => `
        <div class="quick-input-field">
          ${f.label ? `<label for="${f.inputId}">${esc(f.label)}</label>` : ''}
          <input
            id="${f.inputId}"
            type="${f.type}"
            value="${esc(f.value)}"
            placeholder="${esc(f.placeholder)}"
            autocomplete="off"
            spellcheck="false"
            data-lpignore="true"
            data-form-type="other"
            onkeydown="onQuickInputFieldKeydown(event)"
          />
          ${f.hint ? `<div class="quick-input-hint">${esc(f.hint)}</div>` : ''}
        </div>
      `
    )
    .join('');

  modal.classList.add('open');

  setTimeout(() => {
    const firstInp = document.getElementById(normalizedFields[0]?.inputId || '');
    if (firstInp) {
      firstInp.focus();
      if (firstInp.type === 'text') firstInp.select();
    }
  }, 40);

  return new Promise((resolve) => {
    activeQuickInputSession = { resolve, fields: normalizedFields };
  });
}

function resolveQuickInputDialog(resultObj = null) {
  const modal = document.getElementById('quickInputModal');
  if (modal) modal.classList.remove('open');
  const sess = activeQuickInputSession;
  activeQuickInputSession = null;
  if (sess?.resolve) {
    sess.resolve(resultObj);
  }
}

function confirmQuickInputDialog() {
  if (!activeQuickInputSession) return;
  const out = {};
  for (const f of activeQuickInputSession.fields) {
    const inp = document.getElementById(f.inputId);
    const val = String(inp?.value ?? '').trim();
    if (f.required && !val) {
      flagEmptyInput(f.inputId, `Vui lòng nhập ${f.label || 'thông tin này'}.`);
      return;
    }
    out[f.key] = val;
  }
  resolveQuickInputDialog(out);
}

function onQuickInputFieldKeydown(event) {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    confirmQuickInputDialog();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    resolveQuickInputDialog(null);
  }
}

function onQuickInputBackdropClick(event) {
  if (event.target?.id === 'quickInputModal') {
    resolveQuickInputDialog(null);
  }
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function closeModalOnBackdrop(event, id) {
  if (event.target.id === id) closeModal(id);
}

// Expose handlers globally
Object.assign(window, {
  setThemeMode,
  toggleInferredColumns,
  copySingleKeyword,
  copyRankUrl,
  copySelectedKeywords,
  selectProject,
  syncActiveProjectAnalyticsLive,
  toggleProjGscGapPanel,
  renderProjGscGapDrawerTable,
  toggleSelectProjGscGap,
  toggleSelectAllProjGscGaps,
  importSingleGscGapToProject,
  importSelectedGscGapsToProject,
  addCuratedKeywordsToProject,
  clearAllKeywordsInActiveProject,
  quickDeleteProjectFromSidebar,
  enterQuickCleanWorkspace,
  enterSerpListWorkspace,
  updateSerpListCounter,
  clearSerpListInputs,
  onSerpListTextareaKey,
  handleSerpListFileUpload,
  submitSerpListLookup,
  loadRecentHistory,
  openHistoryModal,
  setHistoryModalTab,
  renderHistoryModalTable,
  selectHistoryFromModal,
  removeRecentHistoryItem,
  clearRecentSearchHistory,
  openSaveToProjectModal,
  onChangeSaveTargetProj,
  confirmSaveToProject,
  switchLookupTab,
  toggleLookupBody,
  onChangeHistoryMonths,
  onTableQuickSearchInput,
  clearTableQuickSearch,
  onTableQuickSearchKeydown,
  clearSingleFilter,
  toggleSidebarFilterDrawer,
  onLookupInputKey,
  submitAdsIdeas,
  submitSuggestCombo,
  handleCsvUpload,
  submitBulkMetrics,
  quickFilterPageType,
  quickFilterRisingTrend,
  quickFilterRankTier,
  resetFilters,
  setViewMode,
  setSort,
  changePageSize,
  goToPage,
  onJumpPageKey,
  toggleTrendChartCollapse,
  changeTrendFocusKeyword,
  toggleTrendFocusMenu,
  filterTrendFocusOptions,
  onTrendFocusSearchKey,
  selectTrendFocusOption,
  hoverTrendMonth,
  leaveTrendMonth,
  hoverDeviceDonutSlice,
  resetDeviceDonutCenter,
  toggleSerpRankChart,
  hoverSerpDonutSlice,
  resetSerpDonutCenter,
  copySerpKpiSummaryForSheets,
  selectSerpQueueJob,
  moveSerpQueueJobUp,
  stopOrRemoveSerpQueueJob,
  clearFinishedSerpQueueJobs,
  applyFilters,
  toggleSelectKw,
  toggleSelectAll,
  selectAllFilteredKeywords,
  clearAllSelection,
  applyBulkPageType,
  deleteSelectedKeywords,
  openRankCheckModal,
  executeRankCheck,
  runSerpForSelected,
  runGeminiClustering,
  openKeywordDetail,
  toggleExportFormatMenu,
  copyTableForGoogleSheets,
  exportExcelWorkbook,
  exportCsvExcel,
  openProjectModal,
  saveProjectModal,
  confirmDeleteProject,
  openSettingsModal,
  switchSettingsTab,
  openSeoOAuthSettingsModal,
  onToggleGa4UseGscGateway,
  startIndependentSeoOAuth,
  updateServiceOAuthBadges,
  clearServiceOAuthUi,
  copyRedirectUriText,
  onUploadServiceOAuthJson,
  saveAndConnectServiceOAuth,
  openSerperManagerModal,
  clearSerperTestStatus,
  addSerperAccountUi,
  scanAllSerperAccountsUi,
  scanSingleSerperAccountUi,
  setPrimarySerperAccountUi,
  togglePauseSerperAccountUi,
  editSerperCreditsUi,
  deleteSerperAccountUi,
  clearDfsTestStatus,
  togglePasswordEye,
  onPasteDataForSeoBase64,
  testDataForSeoApi,
  clearGeminiTestStatus,
  clearGeminiModalTestStatus,
  openGeminiManagerModal,
  addGeminiAccountQuickUi,
  addGeminiAccountModalUi,
  scanAllGeminiAccountsUi,
  scanSingleGeminiAccountUi,
  setPrimaryGeminiAccountUi,
  togglePauseGeminiAccountUi,
  resetGeminiQuotaUi,
  editGeminiLabelUi,
  deleteGeminiAccountUi,
  testGeminiApi,
  clearYouTubeTestStatus,
  clearYouTubeModalTestStatus,
  openYouTubeManagerModal,
  addYouTubeAccountQuickUi,
  addYouTubeAccountModalUi,
  scanAllYouTubeAccountsUi,
  scanSingleYouTubeAccountUi,
  setPrimaryYouTubeAccountUi,
  togglePauseYouTubeAccountUi,
  resetYouTubeQuotaUi,
  editYouTubeAccountUi,
  deleteYouTubeAccountUi,
  clearSerpApiTestStatus,
  clearSerpApiModalTestStatus,
  openSerpApiManagerModal,
  addSerpApiAccountQuickUi,
  addSerpApiAccountModalUi,
  scanAllSerpApiAccountsUi,
  scanSingleSerpApiAccountUi,
  setPrimarySerpApiAccountUi,
  togglePauseSerpApiAccountUi,
  editSerpApiLabelUi,
  deleteSerpApiAccountUi,
  loadSettingsAdsAccounts,
  onPickSettingsAccount,
  saveApiSettings,
  onPasteTunnelTokenInput,
  installCloudflaredUi,
  restartTunnelUi,
  remoteLogout,
  shutdownServer,
  closeModal,
  closeModalOnBackdrop,
  openQuickInputDialog,
  resolveQuickInputDialog,
  confirmQuickInputDialog,
  onQuickInputFieldKeydown,
  onQuickInputBackdropClick,
  __kpCore: {
    state,
    apiFetch,
    showToast,
    fmtNum,
    esc,
    openQuickInputDialog,
    cleanSerpTrackingUrl,
    formatReadableUrlParts,
    buildVolumeStaleBadgeHtml,
    computeOrganicImprShareClient,
    copyTextToClipboard,
    copyRows2DForGoogleSheets,
    setExportButtonLabel,
    ICON_COPY_SVG,
    ICON_CHECK_SVG,
    buildAsciiFileSlug,
    updateProviderBadges,
    syncWorkspaceCardsUi,
    updateProjectHeader,
    renderProjectSidebar,
    enterSerpListWorkspace,
    enterQuickCleanWorkspace,
    saveCurrentFeatureSession,
    openSaveToProjectModal,
  },
});

document.addEventListener('click', (e) => {
  const dd = document.getElementById('trendFocusDropdown');
  if (dd && dd.classList.contains('open') && !dd.contains(e.target)) {
    dd.classList.remove('open');
  }
  document.querySelectorAll('.export-split-wrap.open').forEach((expDd) => {
    if (!expDd.contains(e.target)) {
      expDd.classList.remove('open');
    }
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;

  // 1. Close open floating dropdown menus first (Export menus or Trend Focus dropdown)
  const openExports = document.querySelectorAll('.export-split-wrap.open');
  const trendDd = document.getElementById('trendFocusDropdown');
  const hasOpenTrendDd = Boolean(trendDd && trendDd.classList.contains('open'));
  if (openExports.length > 0 || hasOpenTrendDd) {
    e.preventDefault();
    closeAllExportMenus();
    if (hasOpenTrendDd) trendDd.classList.remove('open');
    return;
  }

  // 2. Close topmost Quick Input Dialog if active
  if (activeQuickInputSession || document.getElementById('quickInputModal')?.classList.contains('open')) {
    e.preventDefault();
    resolveQuickInputDialog(null);
    return;
  }

  // 3. Close topmost open Modal Backdrop (supports stacked z-index modals like Serper/Gemini Manager over Settings, as well as #detailModal)
  const openModals = Array.from(document.querySelectorAll('.modal-backdrop.open'));
  if (openModals.length > 0) {
    e.preventDefault();
    let topModal = openModals[openModals.length - 1];
    let topZ = -1;
    for (const m of openModals) {
      const z = Number.parseInt(window.getComputedStyle(m).zIndex, 10);
      const zVal = Number.isFinite(z) ? z : 100;
      if (zVal >= topZ) {
        topZ = zVal;
        topModal = m;
      }
    }
    if (topModal?.id) {
      closeModal(topModal.id);
    } else if (topModal) {
      topModal.classList.remove('open');
    }
  }
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => initApp());
} else {
  setTimeout(() => initApp(), 0);
}

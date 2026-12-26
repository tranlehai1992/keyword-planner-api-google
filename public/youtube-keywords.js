/* global document, window, fetch, Blob, URL, FileReader, confirm */

(function initYouTubeKeywordWorkspace() {
  const core = window.__kpCore;
  if (!core) return;

  const {
    state,
    apiFetch,
    showToast,
    fmtNum,
    esc,
    buildVolumeStaleBadgeHtml,
    copyTextToClipboard,
    copyRows2DForGoogleSheets,
    ICON_COPY_SVG,
    buildAsciiFileSlug,
    updateProviderBadges,
    syncWorkspaceCardsUi,
    updateProjectHeader,
    renderProjectSidebar,
    enterSerpListWorkspace,
    saveCurrentFeatureSession,
    openSaveToProjectModal,
  } = core;

  const ytState = {
    tab: 'expand', // 'expand' | 'bulk_list' | 'channel_outlier' | 'my_channel' | 'ads_transparency'
    lastYtTab: 'expand', // remembers last YouTube tab when switching to/from standalone Ads Transparency workspace
    result: null,
    activeKwHistoryId: '',
    intentFilter: 'all',
    searchQuery: '',
    sortBy: 'ytDemandScore',
    sortDir: 'desc',
    page: 1,
    pageSize: 50,
    filteredRows: [],
    currentPageRows: [],
    selectedKeywords: new Set(),
    batchRunning: false,
    batchStopRequested: false,
    loading: false,
    formulaOpen: false,
    serpByKeyword: new Map(),
    activeModalKeyword: '',
    // Tab 3: Competitor Channel Outlier Hunter
    channelResult: null,
    activeChannelHistoryId: '',
    channelFilter: 'all', // 'all' | 'outlier2x' | 'outlier5x' | 'organic_outlier' | 'suspected_paid' | 'long' | 'shorts'
    channelSortBy: 'outlierMultiplier',
    channelSortDir: 'desc',
    channelPage: 1,
    channelFilteredRows: [],
    // Tab 4: Own YouTube Channel Analytics (YouTube Analytics API v2)
    ownReport: null,
    ownSubView: 'search_terms', // 'search_terms' | 'videos' | 'traffic_sources' | 'content_gap'
    ownVideoFilter: 'all', // 'all' | 'long' | 'shorts' | 'high_ret' | 'has_search'
    ownGapFilter: 'gap_only', // 'gap_only' | 'all' | 'covered'
    ownSortBy: 'views',
    ownSortDir: 'desc',
    ownPage: 1,
    ownFilteredRows: [],
    ownSelectedCombo: '',
    ownTrendCollapsed: window.localStorage?.getItem('kp_yt_own_trend_collapsed') === '1',
    ownLoading: false,
    // Tab 5: In-App Google Ads Transparency Center (via SerpApi Free 250/month)
    adsResult: null,
    activeAdsHistoryId: '',
    adsItems: [],
    adsAdvertisers: [],
    adsNextPageToken: '',
    adsFormatFilter: 'all', // 'all' | 'video' | 'image' | 'text' | 'long_running'
    adsAdvFilter: 'all',
    adsSortBy: 'lastShownTs',
    adsSortDir: 'desc',
    adsPage: 1,
    adsFilteredRows: [],
    adsLoading: false,
    adsSuggestedDomains: [],
    adsDetailCache: new Map(),
    // Independent SQLite YouTube History
    historyList: [],
    historyLoaded: false,
    historyModalTab: 'all', // 'all' | 'expand' | 'bulk_list' | 'channel_outlier'
  };

  function stripAccentsYtClient(str = '') {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function fmtYtDuration(sec = 0) {
    const s = Math.max(0, Math.round(Number(sec || 0)));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function fmtYtAge(days = 0) {
    const d = Math.max(1, Number(days || 1));
    if (d < 30) return `${d} ngày trước`;
    if (d < 365) return `${Math.round(d / 30)} tháng trước`;
    return `${(d / 365).toFixed(1).replace(/\.0$/, '')} năm trước`;
  }

  function fmtYtTimeShort(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${hh}:${mm} (${dd}/${mo})`;
  }

  function syncYouTubeApiBadgeUi() {
    const badge = document.getElementById('ytApiStatusBadge');
    if (!badge) return;
    const ytInfo = state.providers?.youtube || {};
    const ytOwn = state.providers?.youtubeAnalytics || {};
    if (ytInfo.configured) {
      const rem = Number(ytInfo.todayUnitsRemaining ?? 0);
      const lim = Number(ytInfo.totalDailyLimit ?? 10000);
      const used = Number(ytInfo.todayUnitsUsed ?? 0);
      const keysCnt = Number(ytInfo.totalAccounts || 1);
      const activeCnt = Number(ytInfo.activeCount ?? (rem > 0 ? 1 : 0));
      const keyLabel = keysCnt > 1 ? `${activeCnt}/${keysCnt} keys` : '1 key';
      const tipText = `Quỹ YouTube Data API v3 (${keyLabel}): Đã dùng ${fmtNum(used)} / ${fmtNum(lim)} units hôm nay (PT) • Còn lại ${fmtNum(rem)} units (~${fmtNum(ytInfo.estRemainingTop10 || 0)} lượt Soi Top 10 hoặc ~${fmtNum(ytInfo.estRemainingChannelScans || 0)} lượt Săn Kênh) • Tự reset 14h–15h VN.${ytOwn.configured ? ` • Đã nối ${ytOwn.totalChannels || ytOwn.accountCount} Kênh Analytics.` : ''}`;
      badge.setAttribute('data-tip', tipText);
      if (activeCnt > 0 && rem > 0) {
        badge.className = 'status-pop-badge on';
        badge.textContent = `✓ YT API (${keyLabel} • còn ${fmtNum(rem)}/${fmtNum(lim)} u)`;
      } else {
        badge.className = 'status-pop-badge warn';
        badge.textContent = `🟠 YT API hết units hôm nay (${fmtNum(used)}/${fmtNum(lim)} u)`;
      }
    } else if (ytOwn.configured) {
      badge.className = 'status-pop-badge on';
      badge.textContent = `✓ Đã nối ${ytOwn.totalChannels || ytOwn.accountCount} Kênh Analytics`;
    } else {
      badge.className = 'status-pop-badge warn';
      badge.textContent = 'YT Suggest + Ads Sẵn sàng • Chưa gắn Key v3';
    }
  }

  function syncYtHistoryBadge() {
    const list = Array.isArray(ytState.historyList) ? ytState.historyList : [];
    const totalCnt = list.length;
    let expandCnt = 0;
    let bulkCnt = 0;
    let channelCnt = 0;
    let adsCnt = 0;
    for (const h of list) {
      if (h?.mode === 'bulk_list') bulkCnt++;
      else if (h?.mode === 'channel_outlier') channelCnt++;
      else if (h?.mode === 'ads_transparency') adsCnt++;
      else expandCnt++;
    }

    const elExp = document.getElementById('lblYtExpandHistCount');
    if (elExp) elExp.textContent = fmtNum(expandCnt);
    const elBulk = document.getElementById('lblYtBulkHistCount');
    if (elBulk) elBulk.textContent = fmtNum(bulkCnt);
    const elCh = document.getElementById('lblYtChannelHistCount');
    if (elCh) elCh.textContent = fmtNum(channelCnt);
    const elAds = document.getElementById('lblYtAdsHistCount');
    if (elAds) elAds.textContent = fmtNum(adsCnt);
    const elLegacy = document.getElementById('lblYtHistoryCount');
    if (elLegacy) elLegacy.textContent = fmtNum(totalCnt);

    document.querySelectorAll('#ytHistoryModalTabs .tab-btn').forEach((btn) => {
      const t = btn.dataset.ythtab;
      if (t === 'all') btn.textContent = `Tất cả (${fmtNum(totalCnt)})`;
      else if (t === 'expand') btn.textContent = `Mở rộng Từ khóa (${fmtNum(expandCnt)})`;
      else if (t === 'bulk_list') btn.textContent = `Kiểm tra List (${fmtNum(bulkCnt)})`;
      else if (t === 'channel_outlier') btn.textContent = `🕵️ Săn Kênh Đối thủ (${fmtNum(channelCnt)})`;
      else if (t === 'ads_transparency') btn.textContent = `📢 Soi Ads Đối thủ (${fmtNum(adsCnt)})`;
    });
  }

  async function ensureYouTubeHistoryLoaded(force = false) {
    if (ytState.historyLoaded && !force) return;
    try {
      const res = await apiFetch('/api/youtube/history');
      if (Array.isArray(res.history)) {
        ytState.historyList = res.history;
        ytState.historyLoaded = true;
        syncYtHistoryBadge();
        if (state.workspaceMode === 'ads_transparency' && ytState.tab === 'ads_transparency' && !ytState.adsResult) {
          renderYouTubeTable();
        }
      }
    } catch {
      // ignore initial history load error
    }
  }

  function enterYouTubeWorkspace(initialTab = '') {
    saveCurrentFeatureSession?.();
    state.workspaceMode = 'youtube';
    state.activeProject = null;
    syncWorkspaceCardsUi();
    updateProjectHeader();
    renderProjectSidebar();
    syncYouTubeApiBadgeUi();
    ensureYouTubeHistoryLoaded();
    const validYtTabs = ['expand', 'bulk_list', 'channel_outlier', 'my_channel'];
    if (initialTab && validYtTabs.includes(initialTab)) {
      ytState.tab = initialTab;
    } else if (!validYtTabs.includes(ytState.tab)) {
      ytState.tab = validYtTabs.includes(ytState.lastYtTab) ? ytState.lastYtTab : 'expand';
    }
    switchYouTubeTab(ytState.tab, true);
    renderYouTubeEverything();
    setTimeout(() => {
      if (ytState.tab === 'my_channel') return;
      const targetId =
        ytState.tab === 'channel_outlier'
          ? 'inpYtChannelInput'
          : ytState.tab === 'bulk_list'
            ? 'inpYtBulkKeywords'
            : 'inpYtSeeds';
      document.getElementById(targetId)?.focus();
    }, 40);
  }

  function enterAdsTransparencyWorkspace() {
    saveCurrentFeatureSession?.();
    if (['expand', 'bulk_list', 'channel_outlier', 'my_channel'].includes(ytState.tab)) {
      ytState.lastYtTab = ytState.tab;
    }
    state.workspaceMode = 'ads_transparency';
    state.activeProject = null;
    syncWorkspaceCardsUi();
    updateProjectHeader();
    renderProjectSidebar();
    ensureYouTubeHistoryLoaded();
    switchYouTubeTab('ads_transparency', true);
    renderYouTubeEverything();
    setTimeout(() => document.getElementById('inpYtAdsQuery')?.focus(), 40);
  }

  function switchYouTubeTab(tabName, silent = false) {
    ytState.tab = ['expand', 'bulk_list', 'channel_outlier', 'my_channel', 'ads_transparency'].includes(tabName)
      ? tabName
      : 'expand';
    const isAdsWs = ytState.tab === 'ads_transparency';
    if (!isAdsWs) {
      ytState.lastYtTab = ytState.tab;
      if (state.workspaceMode === 'ads_transparency') {
        state.workspaceMode = 'youtube';
        syncWorkspaceCardsUi();
        updateProjectHeader();
        renderProjectSidebar();
      }
    } else if (state.workspaceMode !== 'ads_transparency') {
      state.workspaceMode = 'ads_transparency';
      syncWorkspaceCardsUi();
      updateProjectHeader();
      renderProjectSidebar();
    }

    const ytTopBar = document.getElementById('ytTopTabsBar');
    if (ytTopBar) ytTopBar.style.display = isAdsWs ? 'none' : 'flex';
    const adsTopBar = document.getElementById('adsTrTopHeaderBar');
    if (adsTopBar) adsTopBar.style.display = isAdsWs ? 'flex' : 'none';
    if (isAdsWs) {
      const fBox = document.getElementById('ytFormulaInfoBox');
      if (fBox) fBox.style.display = 'none';
    }

    ['expand', 'bulk_list', 'channel_outlier', 'my_channel', 'ads_transparency'].forEach((t) => {
      document.getElementById(`btnYtTab-${t}`)?.classList.toggle('active', ytState.tab === t);
      const pane = document.getElementById(`ytPane-${t}`);
      if (pane) pane.style.display = ytState.tab === t ? 'flex' : 'none';
    });

    if (ytState.tab === 'my_channel') {
      syncYtOwnControlsUi();
    } else if (ytState.tab === 'ads_transparency') {
      syncYtAdsControlsUi();
    }

    const quickInp = document.getElementById('inpYtQuickSearch');
    if (quickInp) {
      quickInp.placeholder =
        ytState.tab === 'ads_transparency'
          ? '🔍 Lọc nhanh tên nhà quảng cáo, mã AR/CR hoặc tên miền đích...'
          : ytState.tab === 'channel_outlier'
            ? '🔍 Lọc nhanh tiêu đề video hoặc tag trong kênh...'
            : ytState.tab === 'my_channel'
              ? '🔍 Lọc nhanh từ khóa YT Search, video hoặc nguồn traffic của kênh...'
              : '🔍 Lọc nhanh từ khóa YouTube (có dấu / không dấu)...';
    }

    renderYouTubeEverything();
    if (!silent && ytState.tab !== 'my_channel') {
      const targetId =
        ytState.tab === 'ads_transparency'
          ? 'inpYtAdsQuery'
          : ytState.tab === 'channel_outlier'
            ? 'inpYtChannelInput'
            : ytState.tab === 'bulk_list'
              ? 'inpYtBulkKeywords'
              : 'inpYtSeeds';
      setTimeout(() => document.getElementById(targetId)?.focus(), 30);
    }
  }

  function toggleYtFormulaDrawer(forceState) {
    ytState.formulaOpen = typeof forceState === 'boolean' ? forceState : !ytState.formulaOpen;
    const box = document.getElementById('ytFormulaInfoBox');
    if (box) box.style.display = ytState.formulaOpen ? 'block' : 'none';
  }

  function parseBulkKeywordsClient(raw = '') {
    return Array.from(
      new Set(
        String(raw || '')
          .split(/[\n,;]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    );
  }

  function updateYtBulkCount() {
    const ta = document.getElementById('inpYtBulkKeywords');
    const pill = document.getElementById('lblYtBulkCount');
    if (!ta || !pill) return;
    pill.textContent = `${fmtNum(parseBulkKeywordsClient(ta.value).length)} từ`;
  }

  function clearYtBulkInput() {
    const ta = document.getElementById('inpYtBulkKeywords');
    if (ta) {
      ta.value = '';
      ta.focus();
    }
    updateYtBulkCount();
  }

  function onYtBulkFileSelected(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      const lines = txt.split(/\r?\n/).map((l) => l.split(/[,;\t]/)[0]?.replace(/^["']|["']$/g, '').trim()).filter(Boolean);
      const cleaned = lines.filter((l) => !/^(keyword|từ khóa|tu khoa|query)$/i.test(l));
      const ta = document.getElementById('inpYtBulkKeywords');
      if (ta) ta.value = cleaned.join('\n');
      updateYtBulkCount();
      showToast(`Đã nạp ${fmtNum(cleaned.length)} từ khóa từ "${file.name}"!`, 'success');
    };
    reader.readAsText(file, 'utf-8');
  }

  async function submitYouTubeDiscover(mode) {
    const cleanMode = mode === 'bulk_list' ? 'bulk_list' : 'expand';
    let seeds = [];
    let includeAdsMetrics = true;
    let depth = 'standard';

    if (cleanMode === 'bulk_list') {
      const ta = document.getElementById('inpYtBulkKeywords');
      seeds = parseBulkKeywordsClient(ta?.value || '');
      if (seeds.length === 0) {
        showToast('Vui lòng dán ít nhất 1 từ khóa cần kiểm tra trên YouTube.', 'error');
        ta?.focus();
        return;
      }
      includeAdsMetrics = Boolean(document.getElementById('chkYtBulkWithAds')?.checked);
    } else {
      const inp = document.getElementById('inpYtSeeds');
      seeds = parseBulkKeywordsClient(inp?.value || '').slice(0, 5);
      if (seeds.length === 0) {
        showToast('Vui lòng nhập ít nhất 1 từ khóa gốc (VD: laptop gaming, màn hình 27 inch).', 'error');
        inp?.focus();
        return;
      }
      depth = document.getElementById('selYtDepth')?.value || 'standard';
      includeAdsMetrics = Boolean(document.getElementById('chkYtWithAds')?.checked);
    }

    const btn = document.getElementById(cleanMode === 'bulk_list' ? 'btnRunYtBulk' : 'btnRunYtExpand');
    const wrap = document.getElementById('ytTableWrapSection');
    const origTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent =
        cleanMode === 'bulk_list' ? '⏳ Đang kiểm tra YouTube...' : '⏳ Đang quét YouTube Suggest & Ads...';
    }
    wrap?.classList.add('is-loading');
    ytState.loading = true;

    try {
      const res = await apiFetch('/api/youtube/discover', {
        method: 'POST',
        body: {
          mode: cleanMode,
          seeds,
          depth,
          includeAdsMetrics,
          historyMonths: state.historyMonths || 12,
        },
      });
      if (res.providers) updateProviderBadges(res.providers);
      if (Array.isArray(res.history)) {
        ytState.historyList = res.history;
        ytState.historyLoaded = true;
        syncYtHistoryBadge();
        if (state.workspaceMode === 'ads_transparency' && ytState.tab === 'ads_transparency' && !ytState.adsResult) {
          renderYouTubeTable();
        }
      }

      ytState.result = res.result;
      ytState.activeKwHistoryId = res.historyEntry?.id || '';
      ytState.selectedKeywords.clear();
      ytState.intentFilter = 'all';
      ytState.page = 1;
      ytState.sortBy = cleanMode === 'bulk_list' ? 'listIndex' : 'ytDemandScore';
      ytState.sortDir = cleanMode === 'bulk_list' ? 'asc' : 'desc';

      const hint = document.getElementById('ytLastRunHint');
      if (hint && res.result) {
        hint.textContent = `⚡ ${(res.result.elapsedMs / 1000).toFixed(2)}s • ${fmtNum(res.result.queriesRun)} lượt YT Suggest • ${res.result.adsSourceLabel || ''}`;
      }

      renderYouTubeEverything();
      showToast(
        `Đã phân tích ${fmtNum(res.result?.items?.length || 0)} từ khóa YouTube Việt Nam (${(res.result.elapsedMs / 1000).toFixed(2)}s) & lưu vào Lịch sử YT!`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      ytState.loading = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origTxt;
      }
      wrap?.classList.remove('is-loading');
    }
  }

  // ==========================================================================
  // Tab 3: Competitor Channel Outlier Video Hunter (ONLY ~3 units/channel!)
  // ==========================================================================

  async function submitYouTubeChannelOutliers(forceBypass = false) {
    const inp = document.getElementById('inpYtChannelInput');
    const channelInput = String(inp?.value || '').trim();
    if (!channelInput) {
      showToast('Vui lòng nhập @handle kênh, link kênh YouTube hoặc link 1 video bất kỳ của đối thủ.', 'error');
      inp?.focus();
      return;
    }

    if (!state.providers?.youtube?.configured) {
      openYtApiKeyModal('__channel__');
      return;
    }

    const maxVideos = Number(document.getElementById('selYtChannelMaxVideos')?.value || 50);
    const bypassCache = Boolean(forceBypass || document.getElementById('chkYtChannelBypassCache')?.checked);
    const btn = document.getElementById('btnRunYtChannel');
    const wrap = document.getElementById('ytTableWrapSection');
    const origTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang quét kênh đối thủ...';
    }
    wrap?.classList.add('is-loading');

    try {
      const res = await apiFetch('/api/youtube/channel-outliers', {
        method: 'POST',
        body: { channelInput, maxVideos, bypassCache },
      });
      if (res.providers) updateProviderBadges(res.providers);
      if (Array.isArray(res.history)) {
        ytState.historyList = res.history;
        ytState.historyLoaded = true;
        syncYtHistoryBadge();
        if (state.workspaceMode === 'ads_transparency' && ytState.tab === 'ads_transparency' && !ytState.adsResult) {
          renderYouTubeTable();
        }
      }

      ytState.channelResult = res.result;
      ytState.activeChannelHistoryId = res.historyEntry?.id || '';
      ytState.channelFilter = 'all';
      ytState.channelSortBy = 'outlierMultiplier';
      ytState.channelSortDir = 'desc';
      ytState.channelPage = 1;

      const hint = document.getElementById('ytChannelRunHint');
      if (hint && res.result) {
        const ch = res.result.channel || {};
        hint.textContent = `${ch.title || ''} • ${res.result.fromCache ? '⚡ Từ đệm 12h (0 units)' : `⚡ ${(res.result.elapsedMs / 1000).toFixed(2)}s (${res.result.unitsUsed || 3} units)`}`;
      }

      renderYouTubeEverything();
      showToast(
        `Đã quét ${fmtNum(res.result?.videos?.length || 0)} video kênh "${res.result?.channel?.title || ''}" — Tìm thấy ${fmtNum(res.result?.summary?.outlier2xCount || 0)} video nổ view ≥ 2x!`,
        'success'
      );
    } catch (err) {
      if (String(err.message || '').includes('YOUTUBE_API_KEY')) {
        openYtApiKeyModal('__channel__');
        return;
      }
      showToast(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origTxt;
      }
      wrap?.classList.remove('is-loading');
    }
  }

  // ==========================================================================
  // Tab 4: Own YouTube Channel Analytics (YouTube Analytics API v2)
  // ==========================================================================

  function parseYtOwnCombo(val = '') {
    const [accountId = '', channelId = ''] = String(val || '').split('||');
    return { accountId, channelId };
  }

  function formatYtOwnSourceTag(acc, isAdmin) {
    if (isAdmin) {
      return acc.isTeamOwned
        ? `Team: @${acc.ownerUsername || 'user'} • ${acc.email}`
        : acc.email || 'Admin';
    }
    return acc.isOwnAccount ? `Của tôi • ${acc.email}` : 'Admin cấp';
  }

  function syncYtOwnControlsUi() {
    const onb = document.getElementById('ytOwnOnboardingBox');
    const conn = document.getElementById('ytOwnConnectedBox');
    const sel = document.getElementById('selYtOwnChannel');
    const warnBox = document.getElementById('ytOwnAccountWarnBox');
    if (!onb || !conn) return;

    const isAdmin = !state.auth || Boolean(state.auth.isAdmin);
    const info = state.providers?.youtubeAnalytics || {};
    const canSelfConnect = isAdmin || Boolean(info.canSelfConnect);
    const accounts = Array.isArray(info.accounts) ? info.accounts : [];

    if (accounts.length === 0) {
      conn.style.display = 'none';
      onb.style.display = 'flex';

      if (!isAdmin) {
        if (canSelfConnect && info.hasClientCredentials) {
          onb.innerHTML = `
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:14px;flex-wrap:wrap;">
              <div style="min-width:260px;flex:1;">
                <div style="font-size:14.5px;font-weight:750;color:var(--text);margin-bottom:4px;">📊 Kết nối Kênh YouTube của Chính Bạn (YouTube Analytics API v2)</div>
                <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.6;">
                  Tài khoản của bạn được phép <b>tự kết nối kênh YouTube riêng</b> để phân tích <b>Từ khóa YT Search thật</b>, <b>Top 100 Video &amp; Giữ chân (%)</b>, <b>Nguồn Traffic</b> và <b>Content Gap</b>.<br/>
                  <span style="font-size:11.8px;color:var(--text-muted);">💡 Dữ liệu chỉ hiển thị cho riêng tài khoản của bạn (và Quản trị viên). Nếu thấy màn hình <i>"Google chưa xác minh ứng dụng này"</i>, bấm <b>Nâng cao → Tiếp tục</b> và tích chọn hết các ô <b>☑</b>.</span>
                </div>
              </div>
              <div style="display:flex;align-items:center;">
                <button type="button" onclick="connectYouTubeAnalyticsOAuth()" style="height:38px;padding:0 16px;font-weight:700;">🔑 + Kết nối Kênh YouTube của tôi</button>
              </div>
            </div>
          `;
        } else {
          onb.innerHTML = `
            <div style="font-size:13px;color:var(--text-secondary);line-height:1.6;">
              <b>ℹ️ Chưa có Kênh YouTube nào khả dụng cho tài khoản của bạn.</b><br/>
              ${
                canSelfConnect && !info.hasClientCredentials
                  ? 'Quản trị viên (Admin) chưa thiết lập cổng Google Cloud OAuth. Vui lòng báo Admin cấu hình trước.'
                  : 'Vui lòng liên hệ Quản trị viên (Admin) để được cấp quyền xem kênh hoặc bật quyền tự kết nối kênh riêng.'
              }
            </div>
          `;
        }
        return;
      }

      const gwHint = info.hasClientCredentials
        ? info.gatewaySource === 'gsc'
          ? 'Đang tự tận dụng sẵn cổng OAuth từ Google Cloud Project của GSC — bấm kết nối ngay chỉ trong 1 chạm!'
          : info.gatewaySource === 'ads'
            ? 'Đang tự tận dụng sẵn cổng OAuth Google Ads — bấm kết nối ngay chỉ trong 1 chạm!'
            : 'Đã sẵn sàng cổng OAuth YouTube riêng — bấm kết nối ngay!'
        : 'Bạn cần cấu hình OAuth Client ID / Secret ở mục ⚙ Cài đặt API (Tab GSC hoặc Google Ads) trước khi kết nối.';

      const projParam = info.oauthProjectNumber ? `?project=${encodeURIComponent(info.oauthProjectNumber)}` : '';
      const enableAnalyticsUrl = `https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com${projParam}`;
      const enableDataUrl = `https://console.cloud.google.com/apis/library/youtube.googleapis.com${projParam}`;

      onb.innerHTML = `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:14px;flex-wrap:wrap;">
          <div style="min-width:260px;flex:1;">
            <div style="font-size:14.5px;font-weight:750;color:var(--text);margin-bottom:4px;">📊 Phân tích Kênh YouTube của Chính Bạn (YouTube Analytics API v2 — Miễn phí Chính chủ)</div>
            <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.6;">
              Kết nối tài khoản Gmail / Brand Account quản trị kênh YouTube để đọc trực tiếp dữ liệu <b>GỐC API 100%</b>:<br/>
              • <b>Từ khóa tìm kiếm YouTube thật (YT Search Terms)</b> đang kéo View về kênh của bạn (ghép sẵn Volume Google Ads 0ms).<br/>
              • <b>Top 100 Video</b> kèm <b>Tỷ lệ giữ chân TB (%)</b>, Giờ xem, Sub mới, soi từ khóa riêng từng video &amp; <b>Nguồn Traffic</b>.<br/>
              • <b>Content Gap tự động</b>: đối chiếu từ khóa nghiên cứu ở Tab 1/2 với kênh bạn để tìm ngay chủ đề <b>kênh chưa làm video</b>!
            </div>
            <div style="margin-top:8px;font-size:11.8px;color:var(--text-muted);line-height:1.55;">
              💡 <b>Cổng OAuth:</b> ${esc(gwHint)}<br/>
              ⚡ <b>Lưu ý trước khi tải số liệu:</b> Đảm bảo Google Cloud Project đã bấm <b>ENABLE</b> 2 API miễn phí:
              <a href="${enableAnalyticsUrl}" target="_blank" rel="noopener">YouTube Analytics API ↗</a> &amp;
              <a href="${enableDataUrl}" target="_blank" rel="noopener">YouTube Data API v3 ↗</a>.
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end;justify-content:center;">
            <button type="button" onclick="connectYouTubeAnalyticsOAuth()" style="height:38px;padding:0 16px;font-weight:700;">🔑 + Kết nối Gmail Kênh YouTube</button>
            ${
              !info.hasClientCredentials
                ? `<button type="button" class="btn-sm btn-secondary" onclick="openSettingsModal?.('gsc')">⚙ Mở Cài đặt OAuth</button>`
                : ''
            }
          </div>
        </div>
      `;
      return;
    }

    onb.style.display = 'none';
    conn.style.display = 'flex';

    const options = [];
    let selectedAccError = '';
    for (const acc of accounts) {
      const tag = formatYtOwnSourceTag(acc, isAdmin);
      const chs = Array.isArray(acc.resources) ? acc.resources : [];
      if (chs.length > 0) {
        for (const ch of chs) {
          options.push({
            val: `${acc.id}||${ch.channelId}`,
            acc,
            label: `▶ ${ch.title}${ch.customUrl ? ` (${ch.customUrl})` : ''} • ${fmtNum(ch.subscribers)} sub — [${tag}]`,
            err: acc.lastError || '',
          });
        }
      } else {
        options.push({
          val: `${acc.id}||MINE`,
          acc,
          label: `⚠️ ${tag} (Chưa quét được kênh — bấm đồng bộ)`,
          err: acc.lastError || '',
        });
      }
    }

    let selectedAcc = null;
    if (sel) {
      const prevVal = ytState.ownSelectedCombo || sel.value;
      sel.innerHTML = options
        .map((o) => `<option value="${esc(o.val)}">${esc(o.label)}</option>`)
        .join('');
      if (prevVal && options.some((o) => o.val === prevVal)) {
        sel.value = prevVal;
      } else if (options[0]) {
        sel.value = options[0].val;
      }
      ytState.ownSelectedCombo = sel.value || '';
      const activeOpt = options.find((o) => o.val === sel.value);
      selectedAccError = activeOpt?.err || '';
      selectedAcc = activeOpt?.acc || null;
    }

    // Dynamically scope action buttons: Admin sees all; Non-Admin sees + Thêm if canSelfConnect, and ↻ / ✕ ONLY on own accounts
    const acctActions = conn.querySelector('.yt-own-acct-actions');
    const addBtn = acctActions?.querySelector('.yt-own-add-btn');
    const syncBtn = document.getElementById('btnYtOwnSyncAccs');
    const discBtn = document.getElementById('btnYtOwnDisconnect');
    const canManageSelected = isAdmin || Boolean(selectedAcc?.isOwnAccount && canSelfConnect);

    if (addBtn) addBtn.style.display = canSelfConnect ? '' : 'none';
    if (syncBtn) syncBtn.style.display = canManageSelected ? '' : 'none';
    if (discBtn) discBtn.style.display = canManageSelected ? '' : 'none';
    if (acctActions) {
      acctActions.style.display = canSelfConnect || canManageSelected ? 'inline-flex' : 'none';
    }

    if (warnBox) {
      if (selectedAccError) {
        warnBox.style.display = 'block';
        warnBox.innerHTML = `⚠️ ${esc(selectedAccError)}`;
      } else {
        warnBox.style.display = 'none';
      }
    }
  }

  function connectYouTubeAnalyticsOAuth() {
    const isAdmin = !state.auth || Boolean(state.auth.isAdmin);
    const info = state.providers?.youtubeAnalytics || {};
    if (!isAdmin && !info.canSelfConnect) {
      showToast('Tài khoản của bạn chưa được cấp quyền tự kết nối Kênh YouTube riêng.', 'error');
      return;
    }
    if (!info.hasClientCredentials) {
      if (!isAdmin) {
        showToast('Quản trị viên (Admin) chưa thiết lập cổng OAuth Google Cloud. Vui lòng báo Admin cấu hình trước.', 'error');
        return;
      }
      showToast('Chưa có cổng OAuth Google Cloud (Client ID / Secret). Hãy nạp ở Tab GSC hoặc Google Ads trong ⚙ Cài đặt API trước.', 'error');
      window.openSettingsModal?.('gsc');
      return;
    }
    window.location.href = '/api/auth/google/start?service=yt_analytics';
  }

  function onYtOwnChannelChange() {
    const sel = document.getElementById('selYtOwnChannel');
    ytState.ownSelectedCombo = sel?.value || '';
    syncYtOwnControlsUi();
  }

  function onYtOwnDatePresetChange() {
    const val = document.getElementById('selYtOwnDatePreset')?.value || '28';
    const customRow = document.getElementById('ytOwnCustomDateRow');
    if (customRow) customRow.style.display = val === 'custom' ? 'grid' : 'none';
    if (val !== 'custom' && ytState.ownReport) {
      runYouTubeOwnChannelAnalysis(false);
    }
  }

  async function syncYtOwnAccountsUi() {
    const btn = document.getElementById('btnYtOwnSyncAccs');
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/youtube/analytics/accounts/sync', { method: 'POST', body: {} });
      if (res.providers) updateProviderBadges(res.providers);
      syncYtOwnControlsUi();
      if (res.syncError) {
        showToast(res.syncError, 'error');
      } else {
        showToast(`Đã đồng bộ ${fmtNum(res.youtubeAnalytics?.totalChannels || 0)} kênh YouTube!`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function disconnectYtOwnAccountUi() {
    const { accountId } = parseYtOwnCombo(document.getElementById('selYtOwnChannel')?.value || ytState.ownSelectedCombo);
    if (!accountId) return;
    if (!confirm('Ngắt kết nối tài khoản Gmail YouTube này khỏi phần mềm?')) return;
    try {
      const res = await apiFetch(`/api/youtube/analytics/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' });
      if (res.providers) updateProviderBadges(res.providers);
      ytState.ownReport = null;
      ytState.ownSelectedCombo = '';
      syncYtOwnControlsUi();
      renderYouTubeEverything();
      showToast('Đã ngắt kết nối Gmail YouTube.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function runYouTubeOwnChannelAnalysis(forceBypass = false) {
    const combo = document.getElementById('selYtOwnChannel')?.value || ytState.ownSelectedCombo;
    const { accountId, channelId } = parseYtOwnCombo(combo);
    if (!accountId) {
      showToast('Vui lòng kết nối tài khoản Gmail quản trị kênh YouTube trước.', 'error');
      return;
    }

    const presetVal = document.getElementById('selYtOwnDatePreset')?.value || '28';
    const isNumericDays = /^\d+$/.test(presetVal);
    const startDate = presetVal === 'custom' ? document.getElementById('inpYtOwnStartDate')?.value || '' : '';
    const endDate = presetVal === 'custom' ? document.getElementById('inpYtOwnEndDate')?.value || '' : '';
    if (presetVal === 'custom' && (!startDate || !endDate)) {
      showToast('Vui lòng chọn đủ "Từ ngày" và "Đến ngày".', 'error');
      return;
    }

    const comparePrevious = Boolean(document.getElementById('chkYtOwnComparePrev')?.checked);
    const bypassCache = Boolean(forceBypass || document.getElementById('chkYtOwnBypassCache')?.checked);

    const btn = document.getElementById('btnRunYtOwnAnalyze');
    const wrap = document.getElementById('ytTableWrapSection');
    const origTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang tải YouTube Analytics...';
    }
    wrap?.classList.add('is-loading');
    ytState.ownLoading = true;

    try {
      const res = await apiFetch('/api/youtube/analytics/analyze', {
        method: 'POST',
        body: {
          accountId,
          channelId,
          preset: isNumericDays ? '' : presetVal,
          days: isNumericDays ? Number(presetVal) : 28,
          startDate,
          endDate,
          comparePrevious,
          bypassCache,
        },
      });
      if (res.providers) updateProviderBadges(res.providers);
      ytState.ownReport = res.report;
      ytState.ownPage = 1;
      ytState.selectedKeywords.clear();
      if (!['search_terms', 'videos', 'traffic_sources', 'content_gap'].includes(ytState.ownSubView)) {
        ytState.ownSubView = 'search_terms';
      }

      const hint = document.getElementById('ytOwnRunHint');
      if (hint && res.report) {
        const r = res.report.range || {};
        const cacheLbl = res.report.fromCache ? `⚡ Đệm (${res.report.elapsedMs}ms)` : `⚡ Live API (${(res.report.elapsedMs / 1000).toFixed(2)}s)`;
        hint.textContent = `${cacheLbl} • Kỳ: ${r.startDate} → ${r.endDate}${r.prevStartDate ? ` (vs ${r.prevStartDate} → ${r.prevEndDate})` : ''}`;
      }

      renderYouTubeEverything();
      showToast(
        `Đã tải số liệu kênh "${res.report?.channel?.title || ''}" (${fmtNum(res.report?.summary?.views || 0)} views • ${fmtNum(res.report?.searchTerms?.length || 0)} từ khóa YT Search)!`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      ytState.ownLoading = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origTxt;
      }
      wrap?.classList.remove('is-loading');
    }
  }

  function setYtOwnSubView(viewName) {
    ytState.ownSubView = ['search_terms', 'videos', 'traffic_sources', 'content_gap'].includes(viewName)
      ? viewName
      : 'search_terms';
    ytState.ownPage = 1;
    ytState.selectedKeywords.clear();
    if (ytState.ownSubView === 'content_gap') {
      ytState.ownSortBy = 'ytDemandScore';
      ytState.ownSortDir = 'desc';
    } else {
      ytState.ownSortBy = 'views';
      ytState.ownSortDir = 'desc';
    }
    renderYouTubeEverything();
  }

  function toggleYtOwnTrendCollapse() {
    ytState.ownTrendCollapsed = !ytState.ownTrendCollapsed;
    try {
      window.localStorage?.setItem('kp_yt_own_trend_collapsed', ytState.ownTrendCollapsed ? '1' : '0');
    } catch {
      // ignore storage error
    }
    renderYtOwnDailyTrendChart();
  }

  function computeYtOwnContentGapRows() {
    const researched = ytState.result?.items || [];
    const rep = ytState.ownReport;
    if (researched.length === 0 || !rep) return [];

    const ownTermsMap = new Map();
    for (const t of rep.searchTerms || []) {
      ownTermsMap.set(stripAccentsYtClient(t.keyword), t);
    }
    const ownVideoNorms = (rep.topVideos || []).map((v) => ({
      videoId: v.videoId,
      title: v.title,
      url: v.url,
      views: v.views,
      normText: stripAccentsYtClient(`${v.title} ${(v.tags || []).join(' ')}`),
    }));

    return researched.map((it) => {
      const kwNorm = stripAccentsYtClient(it.keyword);
      const exactTerm = ownTermsMap.get(kwNorm) || null;
      // Match if channel search term contains or equals keyword, OR if any video title/tags contains all meaningful tokens
      let matchedTerm = exactTerm;
      if (!matchedTerm && kwNorm.length >= 4) {
        for (const [tNorm, tObj] of ownTermsMap.entries()) {
          if (tNorm.includes(kwNorm) || kwNorm.includes(tNorm)) {
            if (!matchedTerm || tObj.views > matchedTerm.views) matchedTerm = tObj;
          }
        }
      }

      const tokens = kwNorm.split(' ').filter((w) => w.length >= 2);
      let matchedVideo = null;
      if (tokens.length > 0) {
        for (const ov of ownVideoNorms) {
          const hitAll = tokens.every((tok) => ov.normText.includes(tok));
          if (hitAll && (!matchedVideo || ov.views > matchedVideo.views)) {
            matchedVideo = ov;
          }
        }
      }

      const isCovered = Boolean(matchedTerm || matchedVideo);
      return {
        keyword: it.keyword,
        ytSuggestRank: it.ytSuggestRank,
        ytSuggestSource: it.ytSuggestSource,
        avgMonthlySearches: it.avgMonthlySearches,
        estYtMonthlySearches: it.estYtMonthlySearches,
        videoIntentLabel: it.videoIntentLabel,
        ytDemandScore: Number(it.ytDemandScore || 0),
        isCovered,
        ownSearchViews: matchedTerm?.views || 0,
        matchedVideoTitle: matchedVideo?.title || matchedTerm?.topVideoTitle || '',
        matchedVideoUrl: matchedVideo?.url || matchedTerm?.topVideoUrl || '',
        matchedVideoViews: matchedVideo?.views || 0,
      };
    });
  }

  function renderYtOwnSubViewBar() {
    const bar = document.getElementById('ytOwnSubViewBar');
    if (!bar) return;
    if (ytState.tab !== 'my_channel' || !ytState.ownReport) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    const rep = ytState.ownReport;
    const gapRows = computeYtOwnContentGapRows();
    const gapMissingCnt = gapRows.filter((g) => !g.isCovered).length;

    const defs = [
      { id: 'search_terms', label: `🔑 Từ khóa YT Search về kênh (${fmtNum(rep.searchTerms?.length || 0)})` },
      { id: 'videos', label: `🎬 Top Video của kênh (${fmtNum(rep.topVideos?.length || 0)})` },
      { id: 'traffic_sources', label: `🌐 Nguồn Traffic (${fmtNum(rep.trafficSources?.length || 0)})` },
      {
        id: 'content_gap',
        label: gapRows.length > 0 ? `💡 Content Gap (${fmtNum(gapMissingCnt)} chưa làm)` : '💡 Content Gap (So Tab 1/2)',
      },
    ];
    for (const d of defs) {
      const btn = document.getElementById(`btnYtOwnView-${d.id}`);
      if (btn) {
        btn.classList.toggle('active', ytState.ownSubView === d.id);
        btn.textContent = d.label;
      }
    }
  }

  function fmtYtDeltaPill(pct, suffix = '%') {
    if (pct === null || pct === undefined || Number.isNaN(Number(pct))) return '';
    const v = Number(pct);
    const cls = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
    const sign = v > 0 ? '+' : '';
    return `<span class="yt-own-delta-pill ${cls}">${sign}${v}${suffix}</span>`;
  }

  function renderYtOwnDailyTrendChart() {
    const card = document.getElementById('ytOwnTrendCard');
    if (!card) return;
    const rep = ytState.ownReport;
    const daily = rep?.daily || [];
    if (ytState.tab !== 'my_channel' || daily.length === 0) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    const collapsed = Boolean(ytState.ownTrendCollapsed);

    let bodyHtml = '';
    if (!collapsed) {
      const W = 920;
      const H = 185;
      const padL = 52;
      const padR = 50;
      const padT = 16;
      const padB = 28;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const maxViews = Math.max(1, ...daily.map((d) => Number(d.views || 0)));
      const maxHours = Math.max(0.1, ...daily.map((d) => Number(d.watchHours || 0)));
      const n = daily.length;
      const xAt = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
      const yViews = (v) => padT + plotH - (Number(v || 0) / maxViews) * plotH;
      const yHours = (h) => padT + plotH - (Number(h || 0) / maxHours) * plotH;

      const viewPts = daily.map((d, i) => `${xAt(i).toFixed(1)},${yViews(d.views).toFixed(1)}`);
      const hourPts = daily.map((d, i) => `${xAt(i).toFixed(1)},${yHours(d.watchHours).toFixed(1)}`);
      const areaD = `M ${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} L ${viewPts.join(' L ')} L ${xAt(n - 1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

      const labelStep = Math.max(1, Math.ceil(n / 8));
      const xLabels = daily
        .map((d, i) => {
          if (i !== 0 && i !== n - 1 && i % labelStep !== 0) return '';
          const shortD = d.date ? `${d.date.slice(8, 10)}/${d.date.slice(5, 7)}` : '';
          return `<text x="${xAt(i).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="10.5" fill="var(--text-muted)">${shortD}</text>`;
        })
        .join('');

      const gridLines = [0, 0.5, 1]
        .map((f) => {
          const y = padT + plotH * (1 - f);
          const vLbl = fmtNum(Math.round(maxViews * f));
          const hLbl = (maxHours * f).toFixed(maxHours >= 10 ? 0 : 1);
          return `
            <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3,3" stroke-width="1" />
            <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--text-muted)">${vLbl}</text>
            <text x="${W - padR + 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="start" font-size="10" fill="var(--ok-text)">${hLbl}h</text>
          `;
        })
        .join('');

      const hitCircles = daily
        .map((d, i) => {
          const cx = xAt(i).toFixed(1);
          const cy = yViews(d.views).toFixed(1);
          const tip = `${d.date}: ${fmtNum(d.views)} views • ${d.watchHours} giờ xem • Sub ròng: ${d.netSubscribers >= 0 ? `+${d.netSubscribers}` : d.netSubscribers}`;
          return `<circle cx="${cx}" cy="${cy}" r="${n <= 35 ? 3.5 : 2.2}" fill="var(--primary)" opacity="${n <= 35 ? 0.9 : 0.65}" style="cursor:pointer;" onmouseenter="hoverYtOwnChartDay(${i})" data-tip="${esc(tip)}"><title>${esc(tip)}</title></circle>`;
        })
        .join('');

      bodyHtml = `
        <div class="yt-own-svg-wrap">
          <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-height:190px;display:block;">
            <defs>
              <linearGradient id="ytOwnAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#2563eb" stop-opacity="0.22" />
                <stop offset="100%" stop-color="#2563eb" stop-opacity="0.01" />
              </linearGradient>
            </defs>
            ${gridLines}
            <path d="${areaD}" fill="url(#ytOwnAreaGrad)" />
            <polyline fill="none" stroke="#2563eb" stroke-width="2.2" stroke-linejoin="round" points="${viewPts.join(' ')}" />
            <polyline fill="none" stroke="#10b981" stroke-width="1.8" stroke-dasharray="5,3" stroke-linejoin="round" points="${hourPts.join(' ')}" />
            ${hitCircles}
            ${xLabels}
          </svg>
        </div>
      `;
    }

    const r = rep.range || {};
    card.innerHTML = `
      <div class="trend-card-header" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;cursor:pointer;" onclick="toggleYtOwnTrendCollapse()">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span style="font-size:13px;font-weight:700;color:var(--text);">📈 Biểu đồ Views &amp; Giờ xem theo ngày (${r.startDate || ''} → ${r.endDate || ''})</span>
          <span style="font-size:11.5px;color:var(--primary);font-weight:600;">● Views</span>
          <span style="font-size:11.5px;color:var(--ok-text);font-weight:600;">┄ Giờ xem (h)</span>
          <span id="lblYtOwnChartHover" style="font-size:11.5px;color:var(--text-secondary);"></span>
        </div>
        <button type="button" class="collapse-toggle-btn ${collapsed ? 'is-collapsed' : ''}" onclick="event.stopPropagation();toggleYtOwnTrendCollapse()">
          <span>${collapsed ? 'Mở biểu đồ' : 'Thu gọn'}</span>
          <span class="collapse-chevron-badge">
            <svg class="trend-collapse-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="${collapsed ? '6 9 12 15 18 9' : '18 15 12 9 6 15'}"></polyline></svg>
          </span>
        </button>
      </div>
      ${bodyHtml}
    `;
  }

  function hoverYtOwnChartDay(idx) {
    const d = ytState.ownReport?.daily?.[idx];
    const lbl = document.getElementById('lblYtOwnChartHover');
    if (!d || !lbl) return;
    const netSign = d.netSubscribers >= 0 ? `+${fmtNum(d.netSubscribers)}` : fmtNum(d.netSubscribers);
    lbl.innerHTML = `| <b>${esc(d.date)}</b>: <b>${fmtNum(d.views)}</b> views • <b>${d.watchHours}h</b> xem • Sub ròng: <b>${netSign}</b>`;
  }

  async function openYtOwnVideoTermsModal(encVid, encTitle, forceBypass = false) {
    const videoId = decodeURIComponent(encVid || '').trim();
    const title = decodeURIComponent(encTitle || '').trim();
    if (!videoId) return;

    const titleEl = document.getElementById('ytSerpModalTitle');
    const subEl = document.getElementById('ytSerpModalSub');
    const bodyEl = document.getElementById('ytSerpModalBody');

    if (titleEl) titleEl.textContent = `🔍 Từ khóa YouTube Search kéo view về Video`;
    if (subEl) subEl.textContent = title || videoId;
    if (bodyEl) {
      bodyEl.innerHTML = `<div class="empty-state" style="padding:36px;">⏳ Đang truy vấn YouTube Analytics API v2 cho video <b>"${esc(title || videoId)}"</b>...</div>`;
    }
    document.getElementById('ytSerpModal')?.classList.add('open');

    const rep = ytState.ownReport;
    const { accountId } = parseYtOwnCombo(document.getElementById('selYtOwnChannel')?.value || ytState.ownSelectedCombo);
    try {
      const res = await apiFetch('/api/youtube/analytics/video-terms', {
        method: 'POST',
        body: {
          accountId: rep?.account?.id || accountId,
          videoId,
          startDate: rep?.range?.startDate || '',
          endDate: rep?.range?.endDate || '',
          bypassCache: Boolean(forceBypass),
        },
      });
      const d = res.data || {};
      const terms = d.terms || [];
      const sources = d.trafficSources || [];
      const plainKws = terms.map((t) => t.keyword).join('\n');

      if (subEl) {
        subEl.innerHTML = `${esc(d.video?.title || title)} • Kỳ ${esc(d.range?.startDate || '')} → ${esc(d.range?.endDate || '')} • ${d.fromCache ? '⚡ Đệm 4h' : `⚡ ${(d.elapsedMs / 1000).toFixed(2)}s`} • <a href="${esc(d.video?.url || `https://www.youtube.com/watch?v=${videoId}`)}" target="_blank" rel="noopener">Mở trên YouTube ↗</a> • <a href="javascript:void(0)" onclick="openYtOwnVideoTermsModal('${encodeURIComponent(videoId)}','${encodeURIComponent(title)}',true)">↻ Tải mới</a>`;
      }

      const srcPills = sources
        .slice(0, 6)
        .map((s) => `<span class="yt-tag-chip">${esc(s.label)} <b>${s.sharePct}%</b> (${fmtNum(s.views)})</span>`)
        .join('');

      const trs =
        terms.length === 0
          ? `<tr><td colspan="6" style="padding:24px;text-align:center;color:var(--text-muted);">Video này có quá ít lượt xem từ YouTube Search trong kỳ nên YouTube chưa mở chi tiết từ khóa (ngưỡng ẩn danh của YouTube Studio).</td></tr>`
          : terms
              .map((t) => {
                const encKw = encodeURIComponent(t.keyword);
                return `<tr>
                  <td style="width:36px;color:var(--text-muted);">${t.rank}</td>
                  <td>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <b>${esc(t.keyword)}</b>
                      <button type="button" class="kw-copy-btn" onclick="copyYtSingleKeyword(event, '${encKw}', this)">${ICON_COPY_SVG}</button>
                    </div>
                  </td>
                  <td class="num"><b style="color:var(--primary)">${fmtNum(t.views)}</b></td>
                  <td class="num">${t.sharePct}%</td>
                  <td class="num">${t.watchHours}h</td>
                  <td class="num" style="white-space:nowrap;">
                    ${t.avgMonthlySearches != null ? `<span style="margin-right:6px;font-weight:600;" title="Volume Google Search trong kho đệm máy">${fmtNum(t.avgMonthlySearches)}</span>` : ''}
                    <button type="button" class="mini-icon-btn" onclick="closeModal('ytSerpModal');expandKeywordFromYtTitle('${encKw}')" title="Chuyển từ khóa thật này sang Tab 1 để mở rộng từ khóa ngách liên quan">▶ Mở rộng</button>
                  </td>
                </tr>`;
              })
              .join('');

      if (bodyEl) {
        bodyEl.innerHTML = `
          ${
            srcPills
              ? `<div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--bg-panel);margin-bottom:12px;">
                  <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:5px;">🌐 Cơ cấu Nguồn Traffic của riêng Video này (GỐC API)</div>
                  <div class="yt-tags-strip" style="margin-top:0;">${srcPills}</div>
                </div>`
              : ''
          }
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
            <span style="font-size:12.5px;font-weight:700;color:var(--text);">🔑 Top ${terms.length} Từ khóa YouTube Search thật (${fmtNum(d.totalSearchViews || 0)} views • GỐC API)</span>
            ${
              terms.length > 0
                ? `<button type="button" class="btn-sm btn-secondary" onclick="copyYtTagsText('${encodeURIComponent(plainKws)}')">📋 Copy ${terms.length} từ khóa</button>`
                : ''
            }
          </div>
          <div style="border:1px solid var(--border);border-radius:9px;overflow:hidden;">
            <table>
              <thead>
                <tr>
                  <th style="width:36px">#</th>
                  <th>Từ khóa Tìm kiếm trên YouTube (GỐC)</th>
                  <th class="num">Views Search</th>
                  <th class="num">Tỷ trọng</th>
                  <th class="num">Giờ xem</th>
                  <th class="num">Vol Ads &amp; Mở rộng</th>
                </tr>
              </thead>
              <tbody>${trs}</tbody>
            </table>
          </div>
        `;
      }
    } catch (err) {
      if (bodyEl) {
        bodyEl.innerHTML = `<div class="empty-state" style="color:var(--err-text);">⚠️ ${esc(err.message)}</div>`;
      }
    }
  }

  function setYtIntentFilter(key) {
    if (ytState.tab === 'ads_transparency') {
      ytState.adsFormatFilter = ytState.adsFormatFilter === key && key !== 'all' ? 'all' : key;
      ytState.adsPage = 1;
    } else if (ytState.tab === 'channel_outlier') {
      ytState.channelFilter = ytState.channelFilter === key && key !== 'all' ? 'all' : key;
      ytState.channelPage = 1;
    } else if (ytState.tab === 'my_channel') {
      if (ytState.ownSubView === 'videos') {
        ytState.ownVideoFilter = ytState.ownVideoFilter === key && key !== 'all' ? 'all' : key;
      } else if (ytState.ownSubView === 'content_gap') {
        ytState.ownGapFilter = key || 'gap_only';
      }
      ytState.ownPage = 1;
    } else {
      ytState.intentFilter = ytState.intentFilter === key && key !== 'all' ? 'all' : key;
      ytState.page = 1;
    }
    renderYouTubeLensBar();
    renderYouTubeTable();
  }

  function setYtAdsAdvertiserFilter(encAdvId) {
    const id = decodeURIComponent(encAdvId || 'all');
    ytState.adsAdvFilter = ytState.adsAdvFilter === id && id !== 'all' ? 'all' : id;
    ytState.adsPage = 1;
    renderYouTubeLensBar();
    renderYouTubeTable();
  }

  function onYtFilterChange() {
    ytState.searchQuery = String(document.getElementById('inpYtQuickSearch')?.value || '').trim();
    ytState.page = 1;
    ytState.channelPage = 1;
    ytState.ownPage = 1;
    ytState.adsPage = 1;
    renderYouTubeTable();
  }

  function setYtSort(colKey) {
    if (ytState.tab === 'ads_transparency') {
      if (ytState.adsSortBy === colKey) {
        ytState.adsSortDir = ytState.adsSortDir === 'desc' ? 'asc' : 'desc';
      } else {
        ytState.adsSortBy = colKey;
        ytState.adsSortDir = colKey === 'advertiser' || colKey === 'format' ? 'asc' : 'desc';
      }
      ytState.adsPage = 1;
      renderYouTubeTable();
      return;
    }

    if (ytState.tab === 'channel_outlier') {
      if (ytState.channelSortBy === colKey) {
        ytState.channelSortDir = ytState.channelSortDir === 'desc' ? 'asc' : 'desc';
      } else {
        ytState.channelSortBy = colKey;
        ytState.channelSortDir = colKey === 'title' || colKey === 'ageDays' ? 'asc' : 'desc';
      }
      ytState.channelPage = 1;
      renderYouTubeTable();
      return;
    }

    if (ytState.tab === 'my_channel') {
      if (ytState.ownSortBy === colKey) {
        ytState.ownSortDir = ytState.ownSortDir === 'desc' ? 'asc' : 'desc';
      } else {
        ytState.ownSortBy = colKey;
        ytState.ownSortDir = colKey === 'keyword' || colKey === 'title' || colKey === 'label' ? 'asc' : 'desc';
      }
      ytState.ownPage = 1;
      renderYouTubeTable();
      return;
    }

    if (ytState.sortBy === colKey) {
      ytState.sortDir = ytState.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      ytState.sortBy = colKey;
      const ascCols = new Set(['listIndex', 'keyword', 'ytSuggestRank']);
      ytState.sortDir = ascCols.has(colKey) ? 'asc' : 'desc';
    }
    ytState.page = 1;
    renderYouTubeTable();
  }

  function goToYtPage(p) {
    if (ytState.tab === 'ads_transparency') {
      ytState.adsPage = Math.max(1, Number(p) || 1);
    } else if (ytState.tab === 'channel_outlier') {
      ytState.channelPage = Math.max(1, Number(p) || 1);
    } else if (ytState.tab === 'my_channel') {
      ytState.ownPage = Math.max(1, Number(p) || 1);
    } else {
      ytState.page = Math.max(1, Number(p) || 1);
    }
    renderYouTubeTable();
  }

  function changeYtPageSize(val) {
    ytState.pageSize = Number(val) || 50;
    ytState.page = 1;
    ytState.channelPage = 1;
    ytState.ownPage = 1;
    ytState.adsPage = 1;
    renderYouTubeTable();
  }

  function renderYouTubeEverything() {
    syncYouTubeApiBadgeUi();
    syncYtHistoryBadge();
    if (ytState.tab === 'my_channel') syncYtOwnControlsUi();
    if (ytState.tab === 'ads_transparency') syncYtAdsControlsUi();
    renderYouTubeChannelBanner();
    renderYouTubeKpis();
    renderYtOwnDailyTrendChart();
    renderYouTubeLensBar();
    renderYtOwnSubViewBar();
    renderYouTubeTable();
    updateYtBulkDock();
  }

  function detectSuspectedPaidVideo(v) {
    const views = Number(v?.views || 0);
    const likes = Number(v?.likes || 0);
    const comments = Number(v?.comments || 0);
    const likePct =
      v?.likeRatePct != null
        ? Number(v.likeRatePct)
        : views > 0
          ? Math.round((likes / views) * 10000) / 100
          : 0;
    const cmtPct =
      v?.commentRatePct != null
        ? Number(v.commentRatePct)
        : views > 0
          ? Math.round((comments / views) * 10000) / 100
          : 0;

    const suspected = views >= 20000 && likePct < 0.35 && cmtPct < 0.03;
    const reasonTip = suspected
      ? `[TỰ SUY] Nghi ngờ lượt xem có đẩy Ads In-Stream hoặc nguồn thụ động: ${fmtNum(views)} views nhưng tỷ lệ Like rất thấp (${likePct}% < 0.35%) và Comment thấp (${cmtPct}% < 0.03%). Lưu ý: Video nhạc, thiếu nhi, tắt bình luận hoặc nhúng web cũng có thể tương tác thấp — hãy bấm "📢 Soi Ads Đối thủ" để kiểm chứng dữ liệu gốc Google.`
      : '';
    return { suspected, likePct, cmtPct, reasonTip };
  }

  function syncYtAdsControlsUi() {
    const onb = document.getElementById('ytAdsOnboardingBox');
    const conn = document.getElementById('ytAdsConnectedBox');
    const pill = document.getElementById('ytAdsQuotaPill');
    const suggestRow = document.getElementById('ytAdsDomainSuggestRow');
    const serpApi = state.providers?.serpapi || {};
    const isAdmin = state.auth?.isAdmin !== false;

    if (onb && conn) {
      if (!serpApi.configured) {
        onb.style.display = 'flex';
        conn.style.display = 'none';
        onb.innerHTML = isAdmin
          ? `
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div>
                <div style="font-size:14px;font-weight:750;color:var(--text);margin-bottom:4px;">📢 Kéo trực tiếp dữ liệu Google Ads Transparency Center về công cụ (SerpApi Free • 250 lượt/tháng)</div>
                <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.6;">
                  <b>Bước 1:</b> Mở <a href="https://serpapi.com/manage-api-key" target="_blank" rel="noopener" style="color:var(--primary);font-weight:600;">serpapi.com/manage-api-key ↗</a> (hoặc Dashboard SerpApi) và bấm <b>Copy</b> chuỗi <b>Your Private API Key</b>.<br/>
                  <b>Bước 2:</b> Bấm nút bên phải để dán khóa vào <b>⚙ Cài đặt API → Tab Soi Ads</b> (kiểm tra khóa qua <code>/account.json</code> tốn 0 lượt).<br/>
                  <b>Bước 3:</b> Tra trực tiếp mẫu quảng cáo Video/YouTube/Search của đối thủ ngay tại đây — tự đệm SQLite 7 ngày và trích thẳng Link Video YouTube đang chạy Ads!
                </div>
              </div>
              <button type="button" onclick="openSettingsModal('serpapi')" style="flex-shrink:0;">⚙ Nạp API Key SerpApi ngay</button>
            </div>
          `
          : `
            <div style="font-size:13px;color:var(--text-secondary);line-height:1.55;">
              📢 Tính năng <b>Soi Ads Đối thủ</b> (Google Ads Transparency Center qua SerpApi) hiện chưa được Quản trị viên nạp API Key. Vui lòng báo Quản trị viên bật trong mục <b>⚙ Cài đặt API → Tab Soi Ads</b>.
            </div>
          `;
      } else {
        onb.style.display = 'none';
        conn.style.display = 'flex';
      }
    }

    if (pill) {
      if (serpApi.configured) {
        pill.style.display = 'inline-flex';
        if (isAdmin) {
          const rem = Number(serpApi.totalRemaining ?? 0);
          const lim = Number(serpApi.totalMonthlyLimit ?? 250);
          const keysCnt = Number(serpApi.totalAccounts || 1);
          const activeCnt = Number(serpApi.activeCount || 0);
          pill.className = activeCnt > 0 && rem > 0 ? 'status-pop-badge on' : 'status-pop-badge warn';
          pill.textContent = `✓ SerpApi (${keysCnt > 1 ? `${activeCnt}/${keysCnt} keys • ` : ''}còn ${fmtNum(rem)}/${fmtNum(lim)} lượt)`;
          pill.style.cursor = 'pointer';
          pill.onclick = () => window.openSettingsModal?.('serpapi');
          pill.setAttribute('data-tip', 'Bấm để mở ⚙ Cài đặt API → Tab Soi Ads (đồng bộ số lượt thực từ /account.json hoặc thêm khóa dự phòng)');
        } else {
          pill.className = serpApi.activeCount > 0 ? 'status-pop-badge on' : 'status-pop-badge warn';
          pill.textContent = serpApi.activeCount > 0 ? '✓ SerpApi Sẵn sàng' : '🟠 SerpApi hết lượt tháng';
          pill.style.cursor = 'default';
          pill.onclick = null;
        }
      } else {
        pill.style.display = 'none';
      }
    }

    if (suggestRow) {
      const suggestions = Array.isArray(ytState.adsSuggestedDomains) ? ytState.adsSuggestedDomains : [];
      if (suggestions.length > 0) {
        suggestRow.style.display = 'flex';
        suggestRow.innerHTML = `
          <span style="font-weight:600;color:var(--text-muted);">Gợi ý tra nhanh đối thủ:</span>
          ${suggestions
            .map(
              (s) =>
                `<button type="button" class="yt-tag-chip" style="cursor:pointer;" onclick="pickYtAdsSuggestedQuery('${encodeURIComponent(s.value)}')" title="Bấm để tra ngay bằng ${esc(s.label)}">${s.isDomain ? '🌐' : '📺'} ${esc(s.label)}</button>`
            )
            .join('')}
        `;
      } else {
        suggestRow.style.display = 'none';
        suggestRow.innerHTML = '';
      }
    }
  }

  function pickYtAdsSuggestedQuery(encVal) {
    const val = decodeURIComponent(encVal || '').trim();
    const inp = document.getElementById('inpYtAdsQuery');
    if (inp) inp.value = val;
    if (val) submitYtAdsTransparencySearch();
  }

  function openInAppAdsTransparency(encQuery, encDomainsCsv = '') {
    const rawQuery = decodeURIComponent(encQuery || '').trim();
    const rawDomains = decodeURIComponent(encDomainsCsv || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    // Close Top-10 modal if invoked from inside #ytSerpModal
    document.getElementById('ytSerpModal')?.classList.remove('open');

    const suggestions = [];
    for (const d of rawDomains) {
      if (!suggestions.some((x) => x.value.toLowerCase() === d.toLowerCase())) {
        suggestions.push({ label: d, value: d, isDomain: true });
      }
    }
    if (rawQuery && !suggestions.some((x) => x.value.toLowerCase() === rawQuery.toLowerCase())) {
      suggestions.push({ label: rawQuery, value: rawQuery, isDomain: false });
    }
    ytState.adsSuggestedDomains = suggestions;

    const primaryQuery = rawDomains[0] || rawQuery;
    switchYouTubeTab('ads_transparency', true);

    const inp = document.getElementById('inpYtAdsQuery');
    if (inp && primaryQuery) inp.value = primaryQuery;
    const platEl = document.getElementById('selYtAdsPlatform');
    if (platEl) platEl.value = 'YOUTUBE';
    const fmtEl = document.getElementById('selYtAdsFormat');
    if (fmtEl) fmtEl.value = '';
    const regEl = document.getElementById('selYtAdsRegion');
    if (regEl) regEl.value = '2704';

    syncYtAdsControlsUi();

    if (primaryQuery && state.providers?.serpapi?.configured) {
      submitYtAdsTransparencySearch();
    } else if (inp) {
      setTimeout(() => inp.focus(), 40);
    }
  }

  async function submitYtAdsTransparencySearch({ append = false, overrideAdvId = '' } = {}) {
    if (ytState.adsLoading) return;
    const inp = document.getElementById('inpYtAdsQuery');
    const rawInput = String(overrideAdvId || inp?.value || '').trim();
    if (!rawInput) {
      showToast('Vui lòng nhập Tên miền đối thủ (VD: cellphones.com.vn), Thương hiệu hoặc mã AR...', 'error');
      inp?.focus();
      return;
    }

    const isAdvId = /^AR\d{10,}$/i.test(rawInput);
    const platform = String(document.getElementById('selYtAdsPlatform')?.value || '').trim();
    const creativeFormat = String(document.getElementById('selYtAdsFormat')?.value || '').trim();
    const region = String(document.getElementById('selYtAdsRegion')?.value || '2704').trim();
    const bypassCache = Boolean(document.getElementById('chkYtAdsBypassCache')?.checked);

    const btn = document.getElementById('btnRunYtAdsSearch');
    const loadMoreBtn = document.getElementById('btnYtAdsLoadMore');
    const loadBar = document.getElementById('ytLoadingBar');
    const hintEl = document.getElementById('ytAdsRunHint');

    const origBtn = btn ? btn.textContent : '';
    ytState.adsLoading = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = append ? '⏳ Đang tải thêm...' : '⏳ Đang soi Ads...';
    }
    if (loadMoreBtn) loadMoreBtn.disabled = true;
    if (loadBar) loadBar.classList.add('active');

    try {
      const res = await apiFetch('/api/youtube/ads-transparency/search', {
        method: 'POST',
        body: {
          text: isAdvId ? '' : rawInput,
          advertiserId: isAdvId ? rawInput.toUpperCase() : '',
          region,
          platform,
          creativeFormat,
          num: 40,
          nextPageToken: append ? ytState.adsNextPageToken : '',
          bypassCache: append ? false : bypassCache,
        },
      });

      if (res.providers) updateProviderBadges(res.providers);
      if (Array.isArray(res.history)) {
        ytState.historyList = res.history;
        ytState.historyLoaded = true;
        syncYtHistoryBadge();
        if (state.workspaceMode === 'ads_transparency' && ytState.tab === 'ads_transparency' && !ytState.adsResult) {
          renderYouTubeTable();
        }
      }
      const data = res.result;

      if (append && ytState.adsResult) {
        const seenCr = new Set(ytState.adsItems.map((x) => `${x.advertiserId}|${x.creativeId}`));
        const mergedItems = [...ytState.adsItems];
        for (const it of data.items || []) {
          const k = `${it.advertiserId}|${it.creativeId}`;
          if (!seenCr.has(k)) {
            seenCr.add(k);
            mergedItems.push({ ...it, index: mergedItems.length + 1 });
          }
        }
        const advMap = new Map();
        for (const it of mergedItems) {
          const aKey = it.advertiserId || it.advertiser.toLowerCase();
          const prev = advMap.get(aKey) || {
            advertiserId: it.advertiserId,
            advertiser: it.advertiser,
            count: 0,
            videoCount: 0,
            imageCount: 0,
            textCount: 0,
            domains: [],
          };
          prev.count++;
          if (it.format === 'video') prev.videoCount++;
          else if (it.format === 'image') prev.imageCount++;
          else if (it.format === 'text') prev.textCount++;
          if (it.targetDomain && !prev.domains.includes(it.targetDomain)) prev.domains.push(it.targetDomain);
          advMap.set(aKey, prev);
        }
        ytState.adsItems = mergedItems;
        ytState.adsAdvertisers = Array.from(advMap.values()).sort((a, b) => b.count - a.count);
        ytState.adsNextPageToken = data.nextPageToken || '';
        ytState.adsResult = {
          ...data,
          items: mergedItems,
          advertisers: ytState.adsAdvertisers,
          summary: {
            ...data.summary,
            totalResults: Math.max(Number(ytState.adsResult.summary?.totalResults || 0), mergedItems.length),
            returnedCount: mergedItems.length,
            videoCount: mergedItems.filter((x) => x.format === 'video').length,
            imageCount: mergedItems.filter((x) => x.format === 'image').length,
            textCount: mergedItems.filter((x) => x.format === 'text').length,
            advertiserCount: ytState.adsAdvertisers.length,
            longestRunningDays: mergedItems.reduce((mx, x) => Math.max(mx, Number(x.totalDaysShown || 0)), 0),
          },
        };
        persistActiveYtAdsHistoryUpdate();
      } else {
        ytState.adsResult = data;
        ytState.activeAdsHistoryId = res.historyEntry?.id || '';
        ytState.adsItems = data.items || [];
        ytState.adsAdvertisers = data.advertisers || [];
        ytState.adsNextPageToken = data.nextPageToken || '';
        ytState.adsFormatFilter = 'all';
        ytState.adsAdvFilter = 'all';
        ytState.adsPage = 1;
      }

      if (hintEl) {
        const cacheBadge = data.restoredFromHistory
          ? `🕒 Đã có sẵn trong Lịch sử máy (0ms • 0 tốn lượt SerpApi)`
          : data.fromCache
            ? `⚡ Đệm 7 ngày (${data.elapsedMs}ms • 0 lượt)`
            : `⚡ Live (${(data.elapsedMs / 1000).toFixed(2)}s • 1 lượt SerpApi)`;
        hintEl.textContent = `${cacheBadge} • Tổng tìm thấy: ${fmtNum(ytState.adsResult.summary?.totalResults || 0)} mẫu (đã tải ${fmtNum(ytState.adsItems.length)})`;
      }

      syncYtAdsControlsUi();
      renderYouTubeEverything();

      if (!append) {
        if (ytState.adsItems.length === 0) {
          showToast(
            data.restoredFromHistory
              ? `⚡ Mở lại từ Lịch sử Soi Ads (0 tốn lượt): 0 mẫu khớp "${rawInput}". Tích "Gọi mới API" nếu muốn quét lại.`
              : `Không tìm thấy mẫu quảng cáo nào cho "${rawInput}" với bộ lọc hiện tại. Thử đổi sang "Tất cả nền tảng" hoặc gõ tên miền website đối thủ!`,
            'info'
          );
        } else if (data.restoredFromHistory) {
          showToast(
            `⚡ Đã có sẵn trong Lịch sử Soi Ads (${fmtNum(ytState.adsItems.length)} mẫu • 0 tốn lượt SerpApi)!`,
            'info'
          );
        } else {
          showToast(
            `Đã tải ${fmtNum(ytState.adsItems.length)} mẫu quảng cáo Google Ads Transparency (${data.fromCache ? '0 lượt đệm 7 ngày' : 'Live • đã lưu Lịch sử'})!`,
            'success'
          );
        }
      }
    } catch (err) {
      const msg = String(err.message || '');
      if (msg.includes('SERPAPI_KEY_REQUIRED')) {
        syncYtAdsControlsUi();
        showToast('Chưa nạp API Key SerpApi. Bấm "⚙ Nạp API Key SerpApi ngay" để dán khóa miễn phí!', 'error');
      } else {
        showToast(msg, 'error');
      }
    } finally {
      ytState.adsLoading = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origBtn || '📢 Soi Quảng cáo Đối thủ';
      }
      if (loadMoreBtn) loadMoreBtn.disabled = false;
      if (loadBar) loadBar.classList.remove('active');
    }
  }

  async function persistActiveYtAdsHistoryUpdate() {
    if (!ytState.activeAdsHistoryId || !ytState.adsResult) return;
    try {
      const s = ytState.adsResult.summary || {};
      const q = ytState.adsResult.query || {};
      const existingEntry = (ytState.historyList || []).find((h) => h.id === ytState.activeAdsHistoryId);
      const nextMeta = {
        ...(existingEntry?.meta || {}),
        text: q.text || existingEntry?.meta?.text || '',
        advertiserId: q.advertiserId || existingEntry?.meta?.advertiserId || '',
        region: q.region || existingEntry?.meta?.region || '2704',
        platform: q.platform || existingEntry?.meta?.platform || 'ALL',
        creativeFormat: q.creativeFormat || existingEntry?.meta?.creativeFormat || 'all',
        totalResults: Number(s.totalResults || ytState.adsItems.length || 0),
        videoCount: Number(s.videoCount || 0),
        imageCount: Number(s.imageCount || 0),
        textCount: Number(s.textCount || 0),
        advertiserCount: Number(s.advertiserCount || ytState.adsAdvertisers.length || 0),
        longestRunningDays: Number(s.longestRunningDays || 0),
      };
      const payloadToSave = {
        ...ytState.adsResult,
        items: ytState.adsItems,
        advertisers: ytState.adsAdvertisers,
        nextPageToken: ytState.adsNextPageToken,
      };
      const res = await apiFetch(`/api/youtube/history/${encodeURIComponent(ytState.activeAdsHistoryId)}`, {
        method: 'PATCH',
        body: {
          payload: payloadToSave,
          itemCount: ytState.adsItems.length,
          meta: nextMeta,
        },
      });
      if (Array.isArray(res.history)) {
        ytState.historyList = res.history;
        syncYtHistoryBadge();
      }
    } catch {
      // ignore background persistence error
    }
  }

  function drillDownYtAdsAdvertiser(encAdvId) {
    const advId = decodeURIComponent(encAdvId || '').trim();
    if (!advId) return;
    const inp = document.getElementById('inpYtAdsQuery');
    if (inp) inp.value = advId;
    submitYtAdsTransparencySearch({ append: false, overrideAdvId: advId });
  }

  function scanChannelFromYtVideoUrl(encVideoUrl) {
    const url = decodeURIComponent(encVideoUrl || '').trim();
    if (!url) return;
    document.getElementById('ytAdsDetailModal')?.classList.remove('open');
    switchYouTubeTab('channel_outlier', true);
    const inp = document.getElementById('inpYtChannelInput');
    if (inp) inp.value = url;
    submitYouTubeChannelOutliers();
  }

  async function openYtAdsCreativeDetailModal(encAdvId, encCrId, encAdvName = '', encFormat = '') {
    const advertiserId = decodeURIComponent(encAdvId || '').trim();
    const creativeId = decodeURIComponent(encCrId || '').trim();
    const advName = decodeURIComponent(encAdvName || '').trim();
    const format = decodeURIComponent(encFormat || '').trim();
    const region = String(document.getElementById('selYtAdsRegion')?.value || ytState.adsResult?.query?.region || '2704');

    const modal = document.getElementById('ytAdsDetailModal');
    const titleEl = document.getElementById('ytAdsDetailModalTitle');
    const subEl = document.getElementById('ytAdsDetailModalSub');
    const bodyEl = document.getElementById('ytAdsDetailModalBody');
    if (!modal || !bodyEl) return;

    if (titleEl) {
      titleEl.textContent = `📢 Chi tiết Mẫu QC • ${advName || advertiserId}`;
    }
    if (subEl) {
      subEl.textContent = `Creative ${creativeId} • Nhà QC ${advertiserId} • Đang tải chi tiết & trích xuất Link Video YouTube...`;
    }
    bodyEl.innerHTML = `<div class="empty-state" style="padding:36px 20px;">⏳ Đang lấy chi tiết mẫu quảng cáo &amp; quét Link Video YouTube (đệm 30 ngày)...</div>`;
    modal.classList.add('open');

    try {
      const cacheKey = `${advertiserId}|${creativeId}|${region}`;
      let det = ytState.adsDetailCache.get(cacheKey);
      if (!det) {
        const res = await apiFetch('/api/youtube/ads-transparency/details', {
          method: 'POST',
          body: { advertiserId, creativeId, region },
        });
        if (res.providers) updateProviderBadges(res.providers);
        det = res.details;
        ytState.adsDetailCache.set(cacheKey, det);
        syncYtAdsControlsUi();
      }

      const ytVids = det.youtubeVideos || [];
      const vars = det.variations || [];
      const scannedChannelVideos = ytState.channelResult?.videos || [];

      // Persist extracted YouTube link back onto the item & saved history session for 0ms visibility later
      if (ytVids.length > 0) {
        const hitItem = (ytState.adsItems || []).find(
          (x) => x.advertiserId === advertiserId && x.creativeId === creativeId
        );
        if (hitItem && hitItem.extractedYoutubeUrl !== ytVids[0].url) {
          hitItem.extractedYoutubeUrl = ytVids[0].url;
          hitItem.extractedYoutubeVideoId = ytVids[0].videoId;
          renderYouTubeTable();
          persistActiveYtAdsHistoryUpdate();
        }
      }

      if (subEl) {
        subEl.innerHTML = `Creative <code>${esc(creativeId)}</code> • Nhà QC <code>${esc(advertiserId)}</code> • ${det.fromCache ? '⚡ Đệm 30 ngày (0 lượt)' : '⚡ Live (1 lượt SerpApi • đã lưu đệm 30 ngày)'}`;
      }

      const ytSectionHtml =
        ytVids.length > 0
          ? `<div style="margin-bottom:14px;display:flex;flex-direction:column;gap:8px;">
              <div style="font-size:13px;font-weight:750;color:#dc2626;">▶ Video YouTube ĐƯỢC XÁC THỰC CHẠY QUẢNG CÁO (${ytVids.length} video • GỐC GOOGLE)</div>
              ${ytVids
                .map((yv) => {
                  const matched = scannedChannelVideos.find((cv) => cv.videoId === yv.videoId);
                  return `<div class="yt-ads-detail-yt-card">
                    <a href="${esc(yv.url)}" target="_blank" rel="noopener">
                      <img class="yt-thumb-img" style="width:112px;height:64px;" src="${esc(yv.thumbnail)}" alt="" />
                    </a>
                    <div style="min-width:0;flex:1;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <a href="${esc(yv.url)}" target="_blank" rel="noopener" style="font-weight:700;font-size:13px;color:var(--primary);text-decoration:none;">${esc(yv.url)} ↗</a>
                        <button type="button" class="mini-icon-btn" style="height:22px;padding:0 7px;font-size:11px;" onclick="copyYtAdsVideoUrl('${encodeURIComponent(yv.url)}')">📋 Copy link</button>
                        <button type="button" class="mini-icon-btn" style="height:22px;padding:0 7px;font-size:11px;" onclick="scanChannelFromYtVideoUrl('${encodeURIComponent(yv.url)}')" title="Chuyển sang Tab 3 để săn toàn bộ video kênh sở hữu video chạy Ads này">🕵️ Săn kênh này</button>
                      </div>
                      ${
                        matched
                          ? `<div style="margin-top:5px;font-size:12px;color:var(--ok-text);font-weight:700;">✅ KHỚP 100% VIDEO ĐANG SĂN TRÊN TAB 3: "${esc(matched.title)}" (${fmtNum(matched.views)} views • ${matched.outlierMultiplier}x)</div>`
                          : `<div style="margin-top:4px;font-size:11.5px;color:var(--text-secondary);">Video ID: <code>${esc(yv.videoId)}</code> — xác thực 100% từng được dùng làm mẫu quảng cáo trên hệ thống Google Ads.</div>`
                      }
                    </div>
                  </div>`;
                })
                .join('')}
            </div>`
          : format === 'video'
            ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:8px;border:1px dashed var(--border);background:var(--bg-panel);font-size:12px;color:var(--text-secondary);">
                ℹ️ Mẫu Video này được Google đóng gói dạng tài sản động không nhúng trực tiếp ID YouTube công khai trong file preview (thường gặp ở mẫu Performance Max / Demand Gen tự động dựng video).
              </div>`
            : '';

      const varsHtml =
        vars.length > 0
          ? `<div style="display:flex;flex-direction:column;gap:9px;">
              <div style="font-size:13px;font-weight:700;color:var(--text);">📄 Các biến thể nội dung &amp; hiển thị (${vars.length})</div>
              ${vars
                .map(
                  (v) => `<div class="yt-ads-detail-var-card">
                    ${v.image ? `<a href="${esc(v.image)}" target="_blank" rel="noopener"><img class="yt-ads-preview-img" style="width:128px;height:76px;" src="${esc(v.image)}" alt="" /></a>` : ''}
                    <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:4px;">
                      ${v.headline ? `<div style="font-weight:700;font-size:13px;color:var(--text);">${esc(v.headline)}</div>` : ''}
                      ${v.longHeadline ? `<div style="font-weight:600;font-size:12.5px;color:var(--text);">${esc(v.longHeadline)}</div>` : ''}
                      ${v.snippet ? `<div style="font-size:12.2px;color:var(--text-secondary);line-height:1.45;">${esc(v.snippet)}</div>` : ''}
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                        ${v.callToAction ? `<span class="tag tag-cluster">CTA: ${esc(v.callToAction)}</span>` : ''}
                        ${v.link ? `<a href="${esc(v.link)}" target="_blank" rel="noopener" style="color:var(--primary);text-decoration:none;word-break:break-all;">🔗 ${esc(v.link)} ↗</a>` : ''}
                      </div>
                    </div>
                  </div>`
                )
                .join('')}
            </div>`
          : `<div class="empty-state" style="padding:20px;">Không có thêm văn bản biến thể phụ cho mẫu quảng cáo này.</div>`;

      bodyEl.innerHTML = `${ytSectionHtml}${varsHtml}`;
    } catch (err) {
      bodyEl.innerHTML = `<div class="empty-state" style="color:var(--err-text);padding:26px;">⚠️ ${esc(err.message)}</div>`;
    }
  }

  function renderYouTubeChannelBanner() {
    const card = document.getElementById('ytChannelHeaderCard');
    if (!card) return;
    if (ytState.tab === 'my_channel' && ytState.ownReport?.channel) {
      const rep = ytState.ownReport;
      const ch = rep.channel;
      const r = rep.range || {};
      card.style.display = 'flex';
      card.innerHTML = `
        <div class="yt-channel-banner-top">
          <div class="yt-channel-id-wrap">
            ${ch.thumbnail ? `<img class="yt-channel-avatar" src="${esc(ch.thumbnail)}" alt="" />` : ''}
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <a href="${esc(ch.url || '#')}" target="_blank" rel="noopener" style="font-size:15px;font-weight:750;color:var(--text);text-decoration:none;">${esc(ch.title || rep.account?.email)} ↗</a>
                ${ch.customUrl ? `<span class="tag tag-cluster" style="font-size:11px;">${esc(ch.customUrl)}</span>` : ''}
                <span class="prov-badge prov-raw">KÊNH CHÍNH CHỦ • GỐC API</span>
                <span class="ga4-speed-badge">${rep.fromCache ? `⚡ Đệm (${rep.elapsedMs}ms)` : `⚡ Live (${(rep.elapsedMs / 1000).toFixed(2)}s)`}</span>
              </div>
              <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
                <b>${fmtNum(ch.subscribers || 0)}</b> Subscribers • <b>${fmtNum(ch.totalViews || 0)}</b> Tổng Views toàn kênh • <b>${fmtNum(ch.videoCount || 0)}</b> Video • Kỳ báo cáo: <b>${esc(r.startDate)} → ${esc(r.endDate)}</b>
              </div>
            </div>
          </div>
          <button type="button" class="btn-sm btn-secondary" onclick="runYouTubeOwnChannelAnalysis(true)">↻ Tải mới từ YouTube Studio API</button>
        </div>
      `;
      return;
    }

    if (ytState.tab !== 'channel_outlier' || !ytState.channelResult?.channel) {
      card.style.display = 'none';
      return;
    }
    const res = ytState.channelResult;
    const ch = res.channel;
    const topTags = res.topTags || [];
    const tagsPlain = topTags.map((t) => t.tag).join(', ');

    card.style.display = 'flex';
    card.innerHTML = `
      <div class="yt-channel-banner-top">
        <div class="yt-channel-id-wrap">
          ${ch.thumbnail ? `<img class="yt-channel-avatar" src="${esc(ch.thumbnail)}" alt="" />` : ''}
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <a href="${esc(ch.url)}" target="_blank" rel="noopener" style="font-size:15px;font-weight:750;color:var(--text);text-decoration:none;">${esc(ch.title)} ↗</a>
              ${ch.customUrl ? `<span class="tag tag-cluster" style="font-size:11px;">${esc(ch.customUrl)}</span>` : ''}
              <span class="ga4-speed-badge">${res.fromCache ? '⚡ Đệm 12h (0 units)' : `⚡ ${res.unitsUsed || 3} units`}</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
              <b>${fmtNum(ch.subscribers)}</b> Subscribers • <b>${fmtNum(ch.totalViews)}</b> Tổng Views • <b>${fmtNum(ch.totalVideos)}</b> Tổng Video
            </div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn-sm btn-secondary" onclick="openInAppAdsTransparency('${encodeURIComponent(ch.title || ch.customUrl || '')}', '${encodeURIComponent((ch.suggestedDomains || []).join(','))}')" data-tip="Chuyển sang Tab 5 để kéo trực tiếp danh sách mẫu quảng cáo Google Ads / YouTube Ads của đối thủ ngay trong công cụ (qua SerpApi Free • 0 lỗi web ngoài)">📢 Soi Ads Đối thủ</button>
          ${
            topTags.length > 0
              ? `<button type="button" class="btn-sm btn-secondary" onclick="copyYtTagsText('${encodeURIComponent(tagsPlain)}')">📋 Copy ${topTags.length} Tags hay dùng nhất của kênh</button>`
              : ''
          }
        </div>
      </div>
      ${
        topTags.length > 0
          ? `<div class="yt-tags-strip">${topTags.slice(0, 16).map((t) => `<span class="yt-tag-chip" style="cursor:pointer;" onclick="expandKeywordFromYtTitle('${encodeURIComponent(t.tag)}')" title="Bấm để mở rộng từ khóa YouTube từ tag này">${esc(t.tag)} <b>×${t.count}</b></span>`).join('')}</div>`
          : ''
      }
    `;
  }

  function renderYouTubeKpis() {
    const grid = document.getElementById('ytKpiGrid');
    if (!grid) return;

    if (ytState.tab === 'ads_transparency') {
      const res = ytState.adsResult;
      if (!res?.summary) {
        grid.style.display = 'none';
        return;
      }
      const s = res.summary;
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = '';
      grid.innerHTML = `
        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Tổng số mẫu quảng cáo khớp điều kiện trên Google Ads Transparency Center (GỐC GOOGLE qua SerpApi)">Tổng Mẫu Quảng Cáo</span>
            <span class="prov-badge prov-raw">GỐC GOOGLE</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(s.totalResults || 0)}</span>
          </div>
          <div class="analytics-kpi-sub">Đã tải về máy: <b>${fmtNum(ytState.adsItems.length)}</b> mẫu ${ytState.adsNextPageToken ? '• Còn trang tiếp' : ''}</div>
        </div>

        <div class="analytics-kpi-card" style="cursor:pointer;" onclick="setYtIntentFilter('video')" title="Bấm để lọc riêng mẫu Quảng cáo Video">
          <div class="analytics-kpi-top">
            <span data-tip="Phân bổ theo định dạng mẫu quảng cáo đã tải: Video (YouTube), Ảnh (Display) và Văn bản (Search)">Phân bổ Định dạng</span>
            <span class="prov-badge prov-raw">GỐC GOOGLE</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:#dc2626">${fmtNum(s.videoCount || 0)}</span>
            <span style="font-size:12px;color:var(--text-secondary);font-weight:600;">Video</span>
          </div>
          <div class="analytics-kpi-sub">🖼 Ảnh: <b>${fmtNum(s.imageCount || 0)}</b> • 📝 Chữ: <b>${fmtNum(s.textCount || 0)}</b></div>
        </div>

        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Số pháp nhân / tài khoản quảng cáo Google Ads khác nhau xuất hiện trong kết quả">Nhà Quảng Cáo</span>
            <span class="prov-badge prov-raw">GỐC GOOGLE</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:var(--ok-text)">${fmtNum(s.advertiserCount || 0)}</span>
          </div>
          <div class="analytics-kpi-sub">${ytState.adsAdvertisers[0] ? `Lớn nhất: <b>${esc(ytState.adsAdvertisers[0].advertiser).slice(0, 26)}</b>` : 'Không có dữ liệu'}</div>
        </div>

        <div class="analytics-kpi-card" style="cursor:pointer;" onclick="setYtIntentFilter('long_running')" title="Bấm để lọc riêng các mẫu quảng cáo chạy bền ≥ 14 ngày">
          <div class="analytics-kpi-top">
            <span data-tip="Thời gian duy trì phân phối lâu nhất (Ngày cuối − Ngày đầu). Mẫu chạy bền bỉ hàng tuần/tháng thường là mẫu thắng (ra đơn tốt)">Mẫu Chạy Bền Nhất</span>
            <span class="prov-badge prov-raw">GỐC GOOGLE</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:var(--warn-text)">${fmtNum(s.longestRunningDays || 0)} ngày</span>
          </div>
          <div class="analytics-kpi-sub">Bấm để lọc các mẫu chạy ≥ 14 ngày</div>
        </div>
      `;
      return;
    }

    if (ytState.tab === 'my_channel') {
      const rep = ytState.ownReport;
      if (!rep?.summary) {
        grid.style.display = 'none';
        return;
      }
      const s = rep.summary;
      const d = rep.deltas;
      const netSign = s.netSubscribers >= 0 ? `+${fmtNum(s.netSubscribers)}` : fmtNum(s.netSubscribers);
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = '';
      grid.innerHTML = `
        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Tổng lượt xem thực tế toàn kênh trong kỳ báo cáo (YouTube Analytics API v2)">Tổng Lượt Xem (Views)</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(s.views)}</span>
            ${d ? fmtYtDeltaPill(d.viewsPct, '%') : ''}
          </div>
          <div class="analytics-kpi-sub">🔍 Từ YT Search: <b>${fmtNum(s.ytSearchViews)}</b> (<b>${s.ytSearchSharePct}%</b>)</div>
        </div>

        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Tổng thời gian người xem dành cho kênh quy đổi ra giờ (estimatedMinutesWatched ÷ 60)">Thời gian xem (Giờ)</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num">${fmtNum(s.watchHours)}h</span>
            ${d ? fmtYtDeltaPill(d.watchHoursPct, '%') : ''}
          </div>
          <div class="analytics-kpi-sub">Xem TB: <b>${fmtYtDuration(s.averageViewDuration)}</b> / lượt ${d ? fmtYtDeltaPill(d.avgViewDurationPct, '%') : ''}</div>
        </div>

        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Tỷ lệ phần trăm thời lượng video trung bình người xem ở lại xem (averageViewPercentage — chỉ số vàng của thuật toán YouTube)">Tỷ lệ Giữ chân TB</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:${s.averageViewPercentage >= 45 ? 'var(--ok-text)' : 'var(--primary)'}">${s.averageViewPercentage}%</span>
            ${d ? fmtYtDeltaPill(d.avgViewPctDiff, 'đ%') : ''}
          </div>
          <div class="analytics-kpi-sub">👍 ${fmtNum(s.likes)} • 💬 ${fmtNum(s.comments)} • ↗ ${fmtNum(s.shares)}</div>
        </div>

        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Số Subscribers tăng ròng trong kỳ = Sub mới (+Gained) trừ đi Sub hủy (-Lost)">Subscribers Mới (Ròng)</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:${s.netSubscribers >= 0 ? 'var(--ok-text)' : 'var(--err-text)'}">${netSign}</span>
            ${d ? fmtYtDeltaPill(d.netSubsDiff, '') : ''}
          </div>
          <div class="analytics-kpi-sub">+${fmtNum(s.subscribersGained)} mới • −${fmtNum(s.subscribersLost)} rời kênh</div>
        </div>
      `;
      return;
    }

    if (ytState.tab === 'channel_outlier') {
      const res = ytState.channelResult;
      if (!res?.summary) {
        grid.style.display = 'none';
        return;
      }
      const s = res.summary;
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = '';
      grid.innerHTML = `
        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Tổng số video gần nhất vừa quét của kênh đối thủ, tách riêng Video Dài (>60s) và Shorts (≤60s)">Video phân tích</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(s.analyzedCount)}</span>
          </div>
          <div class="analytics-kpi-sub">🎬 Video Dài: <b>${fmtNum(s.longFormCount)}</b> • 📱 Shorts: <b>${fmtNum(s.shortsCount)}</b></div>
        </div>

        <div class="analytics-kpi-card">
          <div class="analytics-kpi-top">
            <span data-tip="Lượt xem trung vị (Median) chuẩn riêng cho Video Dài và Shorts để làm mốc đo hệ số nổ view (Outlier) chính xác">Mốc Views Trung vị (1x)</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num">${fmtNum(s.longFormCount > 0 ? s.longMedianViews : s.shortMedianViews)}</span>
          </div>
          <div class="analytics-kpi-sub">${s.longFormCount > 0 ? `🎬 Dài TB: <b>${fmtNum(s.longAvgViews)}</b>` : ''}${s.shortsCount > 0 ? `${s.longFormCount > 0 ? ' • ' : ''}📱 Shorts Median: <b>${fmtNum(s.shortMedianViews)}</b>` : ''}</div>
        </div>

        <div class="analytics-kpi-card" style="cursor:pointer;" onclick="setYtIntentFilter('outlier2x')" title="Bấm để lọc riêng các video có lượng view cao gấp từ 2 lần trở lên so với trung vị kênh">
          <div class="analytics-kpi-top">
            <span data-tip="Số video đạt lượng view gấp ≥ 2 lần mức trung vị cùng định dạng của kênh (và ≥ 1.000 views)">🔥 Video Nổ View (≥ 2x)</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:var(--ok-text)">${fmtNum(s.outlier2xCount)}</span>
          </div>
          <div class="analytics-kpi-sub">Chủ đề thắng đậm của kênh (Bấm để lọc)</div>
        </div>

        <div class="analytics-kpi-card" style="cursor:pointer;" onclick="setYtIntentFilter('outlier5x')" title="Bấm để lọc riêng các siêu video nổ view ≥ 5x">
          <div class="analytics-kpi-top">
            <span data-tip="Các siêu video vượt gấp ≥ 5 lần mức trung vị kênh (và ≥ 3.000 views) — tín hiệu chủ đề viral mạnh">🚀 Siêu Outlier (≥ 5x)</span>
            <span class="prov-badge prov-raw">GỐC API</span>
          </div>
          <div class="analytics-kpi-val-row">
            <span class="analytics-kpi-num" style="color:#dc2626">${fmtNum(s.outlier5xCount)}</span>
          </div>
          <div class="analytics-kpi-sub">Đỉnh cao nhất: <b style="color:#dc2626">${s.maxOutlierMultiplier || 0}x</b></div>
        </div>
      `;
      return;
    }

    const res = ytState.result;
    if (!res?.summary) {
      grid.style.display = 'none';
      return;
    }
    const s = res.summary;
    const showInf = Boolean(state.showInferred);
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = showInf ? '' : 'repeat(2, minmax(0, 1fr))';
    grid.innerHTML = `
      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng số từ khóa thực tế thu thập từ YouTube Việt Nam Autocomplete (ds=yt)">Từ khóa YouTube VN</span>
          <span class="prov-badge prov-raw">GỐC API</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(s.totalKeywords)}</span>
        </div>
        <div class="analytics-kpi-sub">Top gợi ý trực tiếp: <b>${fmtNum(s.directSuggestCount)}</b> • Riêng YT: <b>${fmtNum(s.ytNativeCount)}</b></div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng lượng tìm kiếm trung bình/tháng trên Google Search (Việt Nam) lấy nguyên bản từ Google Ads API v26">Volume Google Search</span>
          <span class="prov-badge prov-raw">GỐC API</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num">${fmtNum(s.totalGoogleVol)}</span>
        </div>
        <div class="analytics-kpi-sub">${esc(res.adsSourceLabel || 'Google Ads API v26 (VN)')}</div>
      </div>

      ${
        showInf
          ? `
            <div class="analytics-kpi-card">
              <div class="analytics-kpi-top">
                <span data-tip="[Tự suy — kiểu Ahrefs × vidIQ] Tổng ước tính lượng tìm kiếm trên YouTube = Google Ads Vol × Hệ số Ý định Video × Hệ số Gợi ý YT. Chỉ mang tính tham khảo tương đối.">Est. YT Search Vol</span>
                <span class="prov-badge prov-inferred">TỰ SUY</span>
              </div>
              <div class="analytics-kpi-val-row">
                <span class="analytics-kpi-num" style="color:#dc2626">${fmtNum(s.totalEstYtVol)}</span>
              </div>
              <div class="analytics-kpi-sub">Quy đổi theo công thức Video Intent × YT Suggest</div>
            </div>

            <div class="analytics-kpi-card" style="cursor:pointer;" onclick="setYtIntentFilter('high_video')" title="Bấm để lọc nhanh nhóm từ khóa có Ý định xem Video mạnh (Review, Hướng dẫn, So sánh)">
              <div class="analytics-kpi-top">
                <span data-tip="[Tự suy] Các từ khóa mang ý định xem video rất cao trên YouTube (Review/Test, Hướng dẫn/Cách làm, So sánh/Tư vấn)">Ý định Video Cao</span>
                <span class="prov-badge prov-inferred">TỰ SUY</span>
              </div>
              <div class="analytics-kpi-val-row">
                <span class="analytics-kpi-num" style="color:var(--ok-text)">${fmtNum(s.highVideoIntentCount)}</span>
              </div>
              <div class="analytics-kpi-sub">Review • Hướng dẫn • So sánh (Bấm để lọc)</div>
            </div>
          `
          : ''
      }
    `;
  }

  function renderYouTubeLensBar() {
    const bar = document.getElementById('ytLensBar');
    if (!bar) return;

    if (ytState.tab === 'ads_transparency') {
      const items = ytState.adsItems || [];
      if (items.length === 0) {
        bar.style.display = 'none';
        return;
      }
      const ff = ytState.adsFormatFilter || 'all';
      const af = ytState.adsAdvFilter || 'all';
      const vidCnt = items.filter((x) => x.format === 'video').length;
      const imgCnt = items.filter((x) => x.format === 'image').length;
      const txtCnt = items.filter((x) => x.format === 'text').length;
      const longCnt = items.filter((x) => Number(x.totalDaysShown || 0) >= 14).length;
      const topAdvs = (ytState.adsAdvertisers || []).slice(0, 7);

      bar.style.display = 'flex';
      bar.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:7px;width:100%;">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
            <span class="proj-stat-pill rank-filter-pill ${ff === 'all' ? 'active' : ''}" onclick="setYtIntentFilter('all')">📌 Tất cả: <b>${fmtNum(items.length)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${ff === 'video' ? 'active' : ''}" style="color:#dc2626" onclick="setYtIntentFilter('video')">🎬 Video: <b>${fmtNum(vidCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${ff === 'image' ? 'active' : ''}" style="color:var(--primary)" onclick="setYtIntentFilter('image')">🖼 Ảnh: <b>${fmtNum(imgCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${ff === 'text' ? 'active' : ''}" onclick="setYtIntentFilter('text')">📝 Chữ: <b>${fmtNum(txtCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${ff === 'long_running' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setYtIntentFilter('long_running')" data-tip="Mẫu quảng cáo duy trì phân phối từ 14 ngày trở lên — dấu hiệu mẫu hiệu quả cao">🔥 Chạy bền ≥ 14 ngày: <b>${fmtNum(longCnt)}</b></span>
          </div>
          ${
            topAdvs.length > 1
              ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;">
                  <span style="color:var(--text-muted);font-weight:600;">Nhà QC:</span>
                  <span class="proj-stat-pill rank-filter-pill ${af === 'all' ? 'active' : ''}" onclick="setYtAdsAdvertiserFilter('all')">Tất cả (${topAdvs.length}${ytState.adsAdvertisers.length > topAdvs.length ? '+' : ''})</span>
                  ${topAdvs
                    .map((a) => {
                      const key = a.advertiserId || a.advertiser;
                      return `<span class="proj-stat-pill rank-filter-pill ${af === key ? 'active' : ''}" onclick="setYtAdsAdvertiserFilter('${encodeURIComponent(key)}')" title="Bấm lọc trong bảng • Mã: ${esc(a.advertiserId)}">${esc(a.advertiser).slice(0, 32)} <b>(${a.count})</b></span>`;
                    })
                    .join('')}
                </div>`
              : ''
          }
        </div>
      `;
      return;
    }

    if (ytState.tab === 'my_channel') {
      const rep = ytState.ownReport;
      if (!rep) {
        bar.style.display = 'none';
        return;
      }
      if (ytState.ownSubView === 'videos') {
        const vids = rep.topVideos || [];
        const vf = ytState.ownVideoFilter;
        const longCnt = vids.filter((v) => !v.isShort).length;
        const shortCnt = vids.filter((v) => v.isShort).length;
        const highRetCnt = vids.filter((v) => Number(v.averageViewPercentage || 0) >= 50).length;
        const hasSearchCnt = vids.filter((v) => Number(v.searchViews || 0) > 0).length;
        bar.style.display = 'flex';
        bar.innerHTML = `
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
            <span class="proj-stat-pill rank-filter-pill ${vf === 'all' ? 'active' : ''}" onclick="setYtIntentFilter('all')">📌 Tất cả Video: <b>${fmtNum(vids.length)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${vf === 'long' ? 'active' : ''}" style="color:var(--primary)" onclick="setYtIntentFilter('long')">🎬 Video Dài (>60s): <b>${fmtNum(longCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${vf === 'shorts' ? 'active' : ''}" style="color:#dc2626" onclick="setYtIntentFilter('shorts')">📱 Shorts (≤60s): <b>${fmtNum(shortCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${vf === 'high_ret' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setYtIntentFilter('high_ret')">🔥 Giữ chân ≥ 50%: <b>${fmtNum(highRetCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${vf === 'has_search' ? 'active' : ''}" onclick="setYtIntentFilter('has_search')">🔍 Top kéo YT Search: <b>${fmtNum(hasSearchCnt)}</b></span>
          </div>
        `;
        return;
      }
      if (ytState.ownSubView === 'content_gap') {
        const gaps = computeYtOwnContentGapRows();
        if (gaps.length === 0) {
          bar.style.display = 'none';
          return;
        }
        const missCnt = gaps.filter((g) => !g.isCovered).length;
        const covCnt = gaps.length - missCnt;
        const gf = ytState.ownGapFilter || 'gap_only';
        bar.style.display = 'flex';
        bar.innerHTML = `
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
            <span class="proj-stat-pill rank-filter-pill ${gf === 'gap_only' ? 'active' : ''}" style="color:#dc2626" onclick="setYtIntentFilter('gap_only')">💡 Kênh CHƯA có video: <b>${fmtNum(missCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${gf === 'covered' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setYtIntentFilter('covered')">✅ Kênh đã phủ: <b>${fmtNum(covCnt)}</b></span>
            <span class="proj-stat-pill rank-filter-pill ${gf === 'all' ? 'active' : ''}" onclick="setYtIntentFilter('all')">📌 Tất cả từ Tab 1/2: <b>${fmtNum(gaps.length)}</b></span>
          </div>
        `;
        return;
      }
      bar.style.display = 'none';
      return;
    }

    if (ytState.tab === 'channel_outlier') {
      const vids = ytState.channelResult?.videos || [];
      if (vids.length === 0) {
        bar.style.display = 'none';
        return;
      }
      const s = ytState.channelResult.summary || {};
      const showInf = Boolean(state.showInferred);
      const cf =
        !showInf && (ytState.channelFilter === 'organic_outlier' || ytState.channelFilter === 'suspected_paid')
          ? 'all'
          : ytState.channelFilter;
      let organicOutlierCount = 0;
      let suspectedPaidCount = 0;
      for (const v of vids) {
        const isSusp = detectSuspectedPaidVideo(v).suspected;
        if (isSusp) suspectedPaidCount++;
        if (v.outlierMultiplier >= 2 && v.views >= 1000 && !isSusp) organicOutlierCount++;
      }
      bar.style.display = 'flex';
      bar.innerHTML = `
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
          <span class="proj-stat-pill rank-filter-pill ${cf === 'all' ? 'active' : ''}" onclick="setYtIntentFilter('all')">📌 Tất cả: <b>${fmtNum(vids.length)}</b></span>
          <span class="proj-stat-pill rank-filter-pill ${cf === 'outlier2x' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setYtIntentFilter('outlier2x')">🔥 Nổ View ≥ 2x: <b>${fmtNum(s.outlier2xCount || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill ${cf === 'outlier5x' ? 'active' : ''}" style="color:#dc2626" onclick="setYtIntentFilter('outlier5x')">🚀 Siêu Outlier ≥ 5x: <b>${fmtNum(s.outlier5xCount || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill ${cf === 'long' ? 'active' : ''}" style="color:var(--primary)" onclick="setYtIntentFilter('long')">🎬 Video Dài (>60s): <b>${fmtNum(s.longFormCount || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill ${cf === 'shorts' ? 'active' : ''}" style="color:#dc2626" onclick="setYtIntentFilter('shorts')">📱 Shorts (≤60s): <b>${fmtNum(s.shortsCount || 0)}</b></span>
          ${
            showInf
              ? `<span class="inferred-lens-group">
                  <span class="prov-badge prov-inferred" data-tip="Tín hiệu lọc [TỰ SUY] dựa trên tỷ lệ tương tác bất thường (≥ 20.000 views nhưng Like < 0.35% &amp; Comment < 0.03%) để tách video có khả năng đẩy Ads In-Stream">TỰ SUY</span>
                  <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${cf === 'organic_outlier' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setYtIntentFilter('organic_outlier')" data-tip="[Tự suy] Lọc riêng các video Nổ View ≥ 2x (≥ 1.000 views) có tương tác thật, đã loại bỏ các video có dấu hiệu nghi đẩy Ads">🌿 Outlier Tự nhiên: <b>${fmtNum(organicOutlierCount)}</b></span>
                  <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${cf === 'suspected_paid' ? 'active' : ''}" style="color:var(--warn-text)" onclick="setYtIntentFilter('suspected_paid')" data-tip="[Tự suy] Video ≥ 20.000 views nhưng Like < 0.35% và Comment < 0.03% — dễ là video từng chạy quảng cáo In-Stream hoặc nguồn view thụ động">📢 Nghi Ads / Tương tác thấp: <b>${fmtNum(suspectedPaidCount)}</b></span>
                </span>`
              : ''
          }
        </div>
      `;
      return;
    }

    const items = ytState.result?.items || [];
    if (items.length === 0) {
      bar.style.display = 'none';
      return;
    }

    const cnt = {
      all: items.length,
      video_review: 0,
      video_tutorial: 0,
      video_compare: 0,
      product_model: 0,
      transactional_web: 0,
      yt_native: 0,
    };
    for (const it of items) {
      if (cnt[it.videoIntent] != null) cnt[it.videoIntent]++;
      if (it.isYtNativeOnly) cnt.yt_native++;
    }

    const f = ytState.intentFilter;
    const showInf = Boolean(state.showInferred);
    bar.style.display = 'flex';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
        <span class="proj-stat-pill rank-filter-pill ${f === 'all' ? 'active' : ''}" onclick="setYtIntentFilter('all')">📌 Tất cả: <b>${fmtNum(cnt.all)}</b></span>
        ${
          cnt.yt_native > 0
            ? `<span class="proj-stat-pill rank-filter-pill ${f === 'yt_native' ? 'active' : ''}" style="color:#dc2626" onclick="setYtIntentFilter('yt_native')" data-tip="Từ khóa xuất hiện trên thanh gợi ý YouTube VN nhưng Google Ads ghi nhận 0/chưa có Volume — Chủ đề ngách đặc thù riêng trên YouTube!">🔥 Đặc thù YouTube: <b>${fmtNum(cnt.yt_native)}</b></span>`
            : ''
        }
        ${
          showInf
            ? `<span class="inferred-lens-group">
                <span class="prov-badge prov-inferred" data-tip="Phân loại ý định xem Video bằng bộ từ khóa mẫu nội bộ (TỰ SUY)">TỰ SUY</span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${f === 'video_review' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setYtIntentFilter('video_review')">🎬 Review &amp; Test: <b>${fmtNum(cnt.video_review)}</b></span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${f === 'video_tutorial' ? 'active' : ''}" style="color:var(--primary)" onclick="setYtIntentFilter('video_tutorial')">🛠 Hướng dẫn: <b>${fmtNum(cnt.video_tutorial)}</b></span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${f === 'video_compare' ? 'active' : ''}" style="color:var(--brand-tag-text)" onclick="setYtIntentFilter('video_compare')">⚖️ So sánh: <b>${fmtNum(cnt.video_compare)}</b></span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${f === 'product_model' ? 'active' : ''}" onclick="setYtIntentFilter('product_model')">📦 Sản phẩm: <b>${fmtNum(cnt.product_model)}</b></span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${f === 'transactional_web' ? 'active' : ''}" style="color:var(--text-muted)" onclick="setYtIntentFilter('transactional_web')">🛒 Mua hàng (Web): <b>${fmtNum(cnt.transactional_web)}</b></span>
              </span>`
            : ''
        }
      </div>
    `;
  }

  const YT_RAW_BADGE_HTML = '<span class="prov-badge prov-raw">GỐC</span>';
  const YT_INF_BADGE_HTML = '<span class="prov-badge prov-inferred">TỰ SUY</span>';

  function renderYtStackedTh({
    cls = '',
    sortKey = '',
    activeSortBy = '',
    activeSortDir = 'desc',
    label = '',
    badgeHtml = '',
    tip = '',
  }) {
    const fullCls = ['th-stacked', cls].filter(Boolean).join(' ');
    const clickAttr = sortKey ? ` onclick="setYtSort('${sortKey}')"` : '';
    const tipAttr = tip ? ` data-tip="${esc(tip)}"` : '';
    const sortArrow =
      sortKey && activeSortBy === sortKey
        ? `<span class="th-sort-arrow">${activeSortDir === 'desc' ? '↓' : '↑'}</span>`
        : '';
    return `<th class="${fullCls}"${clickAttr}${tipAttr}>
      <div class="th-stack-inner">
        <span class="th-title-line"><span class="th-title-txt">${label}</span>${sortArrow}</span>
        ${badgeHtml}
      </div>
    </th>`;
  }

  function formatYtSuggestPillHtml(it) {
    if (it.ytSuggestRank != null) {
      return `<span class="yt-suggest-pill is-top" data-tip="Xuất hiện ngay ở vị trí Top #${it.ytSuggestRank} trên thanh gợi ý YouTube Việt Nam khi gõ từ gốc">▶ Top #${it.ytSuggestRank} YT</span>`;
    }
    if (it.isSeed) {
      return `<span class="yt-suggest-pill is-mod" data-tip="Từ khóa hạt giống bạn nhập">Từ gốc</span>`;
    }
    if (it.ytSuggestSource === 'video_modifier') {
      return `<span class="yt-suggest-pill is-mod" data-tip="Gợi ý thực tế từ thanh tìm kiếm YouTube VN theo nhóm từ Video (review, cách, so sánh...)">Gợi ý Video</span>`;
    }
    if (it.ytSuggestSource === 'alphabet') {
      return `<span class="yt-suggest-pill is-az" data-tip="Gợi ý từ khóa dài thu thập qua quét mở rộng A–Z trên YouTube VN">Mở rộng A–Z</span>`;
    }
    return `<span style="color:var(--text-muted);font-size:11.5px;">Không thấy</span>`;
  }

  function formatYt3mDeltaHtml(it) {
    if (it.threeMonthChangeInf) return `<span style="color:var(--ok-text);font-weight:700;">+∞</span>`;
    if (it.threeMonthChangePct == null) return `<span style="color:var(--text-muted)">—</span>`;
    const v = Math.round(Number(it.threeMonthChangePct));
    const color = v > 0 ? 'var(--ok-text)' : v < 0 ? 'var(--err-text)' : 'var(--text-secondary)';
    return `<span style="color:${color};font-weight:600;">${v > 0 ? `+${v}%` : `${v}%`}</span>`;
  }

  function renderYtPagination(pagEl, total, page, pageSize, unitLabel) {
    if (!pagEl) return;
    if (total <= pageSize) {
      pagEl.innerHTML = '';
      return;
    }
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    pagEl.innerHTML = `
      <div class="pagination-bar">
        <span style="font-size:12px;color:var(--text-secondary);">Hiển thị <b>${fmtNum(offset + 1)}–${fmtNum(Math.min(total, offset + pageSize))}</b> / <b>${fmtNum(total)}</b> ${esc(unitLabel)}</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="btn-sm btn-secondary" ${page <= 1 ? 'disabled' : ''} onclick="goToYtPage(${page - 1})">← Trước</button>
          <span style="font-size:12px;font-weight:600;padding:0 6px;">Trang ${page} / ${totalPages}</span>
          <button type="button" class="btn-sm btn-secondary" ${page >= totalPages ? 'disabled' : ''} onclick="goToYtPage(${page + 1})">Sau →</button>
        </div>
      </div>
    `;
  }

  function renderChannelOutlierTable(container, countEl, pagEl) {
    const res = ytState.channelResult;
    const allVids = res?.videos || [];
    if (allVids.length === 0) {
      if (countEl) countEl.textContent = '0 video';
      if (pagEl) pagEl.innerHTML = '';
      container.innerHTML = `
        <div class="empty-state" style="padding:40px 20px;">
          <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">🕵️ Săn Video Nổ View (Outlier) của Kênh Đối thủ</div>
          <div style="max-width:650px;margin:0 auto;line-height:1.6;">
            Dán <b>@handle kênh</b>, <b>link kênh YouTube</b> hoặc <b>link 1 video bất kỳ</b> của đối thủ ở ô phía trên rồi nhấn <b>Enter</b>.<br/>
            Chỉ tốn <b>3 units</b> (trên 10.000 units miễn phí/ngày) để quét 50 video gần nhất, tự tách riêng <b>Video Dài vs Shorts (≤60s)</b> và phát hiện ngay các chủ đề đang nổ view gấp <b>2x – 20x</b> mức bình thường của kênh đó!
          </div>
        </div>
      `;
      return;
    }

    const qNoAcc = stripAccentsYtClient(ytState.searchQuery);
    const showInf = Boolean(state.showInferred);
    const cf =
      !showInf && (ytState.channelFilter === 'organic_outlier' || ytState.channelFilter === 'suspected_paid')
        ? 'all'
        : ytState.channelFilter;
    let rows = allVids.filter((v) => {
      if (cf === 'outlier2x' && !(v.outlierMultiplier >= 2 && v.views >= 1000)) return false;
      if (cf === 'outlier5x' && !(v.outlierMultiplier >= 5 && v.views >= 3000)) return false;
      if (cf === 'organic_outlier' && !(v.outlierMultiplier >= 2 && v.views >= 1000 && !detectSuspectedPaidVideo(v).suspected)) return false;
      if (cf === 'suspected_paid' && !detectSuspectedPaidVideo(v).suspected) return false;
      if (cf === 'long' && v.isShort) return false;
      if (cf === 'shorts' && !v.isShort) return false;
      if (qNoAcc) {
        const hay = stripAccentsYtClient(`${v.title} ${(v.tags || []).join(' ')}`);
        if (!hay.includes(qNoAcc)) return false;
      }
      return true;
    });

    const sk = ytState.channelSortBy || 'outlierMultiplier';
    const dir = ytState.channelSortDir === 'asc' ? 1 : -1;
    rows = rows.slice().sort((a, b) => {
      if (sk === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'vi') * dir;
      return (Number(a[sk] ?? -1) - Number(b[sk] ?? -1)) * dir;
    });

    ytState.channelFilteredRows = rows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / ytState.pageSize));
    if (ytState.channelPage > totalPages) ytState.channelPage = totalPages;
    if (ytState.channelPage < 1) ytState.channelPage = 1;
    const offset = (ytState.channelPage - 1) * ytState.pageSize;
    const slice = rows.slice(offset, offset + ytState.pageSize);

    if (countEl) {
      countEl.textContent = total < allVids.length ? `${fmtNum(total)} / ${fmtNum(allVids.length)} video` : `${fmtNum(total)} video`;
    }

    const arrow = (k) => (sk === k ? (ytState.channelSortDir === 'desc' ? ' ↓' : ' ↑') : '');

    const trsHtml =
      slice.length === 0
        ? `<tr><td colspan="7" style="padding:26px;text-align:center;color:var(--text-muted);">Không có video nào khớp bộ lọc hiện tại.</td></tr>`
        : slice
            .map((v, idx) => {
              const isMega = v.outlierMultiplier >= 5 && v.views >= 3000;
              const isHot = v.outlierMultiplier >= 2 && v.views >= 1000;
              const outHtml = isMega
                ? `<span class="yt-outlier-badge is-mega" data-tip="Siêu Outlier: ${fmtNum(v.views)} views ÷ ${fmtNum(v.baselineMedianViews)} views trung vị (${v.isShort ? 'Shorts' : 'Video Dài'})">${v.outlierMultiplier}x 🚀</span>`
                : isHot
                  ? `<span class="yt-outlier-badge" data-tip="Nổ view mạnh: ${fmtNum(v.views)} views ÷ ${fmtNum(v.baselineMedianViews)} views trung vị (${v.isShort ? 'Shorts' : 'Video Dài'})">${v.outlierMultiplier}x 🔥</span>`
                  : `<span style="color:var(--text-secondary);" data-tip="${fmtNum(v.views)} views ÷ ${fmtNum(v.baselineMedianViews)} views trung vị">${v.outlierMultiplier}x</span>`;

              const fmtBadge = v.isShort
                ? `<span class="yt-format-badge is-short">📱 Shorts</span>`
                : `<span class="yt-format-badge is-long">🎬 Dài</span>`;

              const suspect = detectSuspectedPaidVideo(v);
              const suspectBadge =
                showInf && suspect.suspected
                  ? `<span class="yt-paid-suspect-badge" data-tip="${esc(suspect.reasonTip)}">📢 Nghi Ads</span>`
                  : '';

              const encTitle = encodeURIComponent(v.title);
              const encTags = encodeURIComponent((v.tags || []).join(', '));

              return `<tr>
                <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                <td style="min-width:340px;">
                  <div style="display:flex;gap:10px;align-items:flex-start;">
                    <a href="${esc(v.url)}" target="_blank" rel="noopener">
                      <img class="yt-thumb-img" src="${esc(v.thumbnail)}" alt="" loading="lazy" />
                    </a>
                    <div style="min-width:0;">
                      <a href="${esc(v.url)}" target="_blank" rel="noopener" style="font-weight:650;font-size:12.8px;color:var(--text);text-decoration:none;display:block;line-height:1.35;">${esc(v.title)}</a>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:11.2px;color:var(--text-secondary);">
                        ${fmtBadge}
                        ${suspectBadge}
                        <span>⏱ ${fmtYtDuration(v.durationSec)}</span>
                        <span>• ${fmtYtAge(v.ageDays)}</span>
                        <button type="button" class="mini-icon-btn" style="height:21px;padding:0 6px;font-size:10.8px;" onclick="expandKeywordFromYtTitle('${encTitle}')" title="Chuyển chủ đề tiêu đề này sang Tab 1 để mở rộng từ khóa YouTube">▶ Mở rộng từ khóa</button>
                        ${v.tags?.length ? `<button type="button" class="mini-icon-btn" style="height:21px;padding:0 6px;font-size:10.8px;" onclick="copyYtTagsText('${encTags}')" title="Copy ${v.tags.length} tags ẩn của video này">🏷 ${v.tags.length} tags</button>` : ''}
                      </div>
                    </div>
                  </div>
                </td>
                <td class="num"><b style="color:var(--primary)">${fmtNum(v.views)}</b></td>
                <td class="num">${outHtml}</td>
                <td class="num"><b>${fmtNum(v.viewsPerDay)}</b><div style="font-size:10.5px;color:var(--text-muted);">views/ngày</div></td>
                <td class="num">${v.viewsPerSub != null ? `<b>${v.viewsPerSub}x</b>` : '—'}</td>
                <td class="num" style="white-space:nowrap;">
                  <div style="font-size:12px;">👍 <b>${v.likeRatePct}%</b></div>
                  <div style="font-size:11px;color:var(--text-muted);">💬 ${v.commentRatePct}% (${fmtNum(v.comments)})</div>
                </td>
              </tr>`;
            })
            .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            ${renderYtStackedTh({ sortKey: 'title', activeSortBy: sk, activeSortDir: ytState.channelSortDir, label: 'Video Kênh Đối thủ', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Video gần nhất của kênh đối thủ kèm nhãn Shorts/Dài và bộ Tags ẩn (YouTube Data API v3)' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'views', activeSortBy: sk, activeSortDir: ytState.channelSortDir, label: 'Lượt xem', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tổng lượt xem thực tế của video (YouTube Data API v3)' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'outlierMultiplier', activeSortBy: sk, activeSortDir: ytState.channelSortDir, label: 'Nổ View (Outlier)', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Hệ số Nổ View = Lượt xem Video ÷ Lượt xem Trung vị của CÙNG ĐỊNH DẠNG (Dài riêng / Shorts riêng) trên kênh này' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'viewsPerDay', activeSortBy: sk, activeSortDir: ytState.channelSortDir, label: 'Tốc độ', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tốc độ tăng lượt xem trung bình mỗi ngày kể từ lúc đăng' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'viewsPerSub', activeSortBy: sk, activeSortDir: ytState.channelSortDir, label: 'Views / Sub', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tỷ lệ Lượt xem Video ÷ Số Subscribe của kênh' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'likeRatePct', activeSortBy: sk, activeSortDir: ytState.channelSortDir, label: 'Tương tác', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tỷ lệ tương tác thực tế của người xem: Like/Views (%) và Comment/Views (%)' })}
          </tr>
        </thead>
        <tbody>${trsHtml}</tbody>
      </table>
    `;

    renderYtPagination(pagEl, total, ytState.channelPage, ytState.pageSize, 'video');
  }

  function renderYtOwnTable(container, countEl, pagEl) {
    const rep = ytState.ownReport;
    if (!rep) {
      ytState.currentPageRows = [];
      if (countEl) countEl.textContent = '0 dòng';
      if (pagEl) pagEl.innerHTML = '';
      const ytOwnInfo = state.providers?.youtubeAnalytics || {};
      container.innerHTML = `
        <div class="empty-state" style="padding:40px 20px;">
          <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">📊 Phân tích Kênh YouTube của Chính Bạn (YouTube Analytics API v2)</div>
          <div style="max-width:660px;margin:0 auto;line-height:1.65;">
            ${
              ytOwnInfo.configured
                ? 'Chọn kênh và khung thời gian ở thanh trên rồi bấm <b>🚀 Tải &amp; Phân tích Kênh</b> để đọc trực tiếp toàn bộ <b>Từ khóa YouTube Search thật</b>, <b>Top 100 Video &amp; Giữ chân (%)</b>, <b>Nguồn Traffic</b> và <b>Content Gap</b>.'
                : 'Bấm nút <b>🔑 + Kết nối Gmail Kênh YouTube</b> phía trên để liên kết kênh chính chủ (chỉ quyền đọc, miễn phí 100% — tương tự Google Search Console cho YouTube).'
            }
          </div>
        </div>
      `;
      updateYtBulkDock();
      return;
    }

    const qNoAcc = stripAccentsYtClient(ytState.searchQuery);
    const sub = ytState.ownSubView || 'search_terms';
    const sk = ytState.ownSortBy || 'views';
    const dir = ytState.ownSortDir === 'asc' ? 1 : -1;
    const arrow = (k) => (sk === k ? (ytState.ownSortDir === 'desc' ? ' ↓' : ' ↑') : '');

    // 1) Sub-view: Real YouTube Search Terms pulling traffic to your channel
    if (sub === 'search_terms') {
      const allTerms = rep.searchTerms || [];
      let rows = allTerms.filter((t) => {
        if (!qNoAcc) return true;
        return stripAccentsYtClient(`${t.keyword} ${t.topVideoTitle}`).includes(qNoAcc);
      });
      rows = rows.slice().sort((a, b) => {
        if (sk === 'keyword') return String(a.keyword || '').localeCompare(String(b.keyword || ''), 'vi') * dir;
        return (Number(a[sk] ?? -1) - Number(b[sk] ?? -1)) * dir;
      });
      ytState.ownFilteredRows = rows;
      const total = rows.length;
      const totalPages = Math.max(1, Math.ceil(total / ytState.pageSize));
      if (ytState.ownPage > totalPages) ytState.ownPage = totalPages;
      if (ytState.ownPage < 1) ytState.ownPage = 1;
      const offset = (ytState.ownPage - 1) * ytState.pageSize;
      const slice = rows.slice(offset, offset + ytState.pageSize);
      ytState.currentPageRows = slice;

      if (countEl) countEl.textContent = `${fmtNum(total)} từ khóa YT Search`;
      const allChecked = slice.length > 0 && slice.every((r) => ytState.selectedKeywords.has(r.keyword));

      const trs =
        slice.length === 0
          ? `<tr><td colspan="8" style="padding:28px;text-align:center;color:var(--text-muted);">Kỳ này kênh có ít lượt tìm kiếm hoặc chưa đủ ngưỡng ẩn danh của YouTube Studio để mở chi tiết từ khóa (thử đổi sang <b>90 ngày</b> hoặc <b>365 ngày</b>).</td></tr>`
          : slice
              .map((t, idx) => {
                const encKw = encodeURIComponent(t.keyword);
                const isChecked = ytState.selectedKeywords.has(t.keyword);
                const staleBadge = buildVolumeStaleBadgeHtml(t, false);
                const hasAds = t.avgMonthlySearches !== null && t.avgMonthlySearches !== undefined;
                return `<tr class="${isChecked ? 'row-selected' : ''}">
                  <td class="col-check">
                    <label class="cell-check-hit">
                      <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleYtKwSelect('${encKw}', this.checked)" />
                    </label>
                  </td>
                  <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                  <td style="min-width:220px;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <b style="color:var(--text);">${esc(t.keyword)}</b>
                      <button type="button" class="kw-copy-btn" onclick="copyYtSingleKeyword(event, '${encKw}', this)">${ICON_COPY_SVG}</button>
                      <a href="https://www.youtube.com/results?search_query=${encKw}" target="_blank" rel="noopener" style="font-size:11px;color:var(--text-muted);text-decoration:none;" title="Kiểm tra thứ hạng trên YouTube">↗</a>
                    </div>
                  </td>
                  <td class="num"><b style="color:var(--primary)">${fmtNum(t.views)}</b></td>
                  <td class="num">${t.viewsSharePct}%</td>
                  <td class="num"><b>${t.watchHours}h</b></td>
                  <td style="max-width:300px;">
                    <a href="${esc(t.topVideoUrl)}" target="_blank" rel="noopener" style="font-size:12px;color:var(--text);text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(t.topVideoTitle)}">${esc(t.topVideoTitle)}</a>
                    ${t.videoCount > 1 ? `<div style="font-size:10.8px;color:var(--text-muted);">+${t.videoCount - 1} video khác cũng ăn từ khóa này</div>` : ''}
                  </td>
                  <td class="num">
                    <div style="display:inline-flex;align-items:center;gap:5px;justify-content:flex-end;">
                      <div class="vol-cell-inner" style="margin-right:4px;">
                        ${staleBadge}
                        <span class="vol-num-val">${hasAds ? fmtNum(t.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">—</span>'}</span>
                      </div>
                      <button type="button" class="mini-icon-btn" onclick="expandKeywordFromYtTitle('${encKw}')" title="Mở rộng từ khóa ngách YouTube từ từ khóa thật này">▶ Mở rộng</button>
                      <button type="button" class="mini-icon-btn" onclick="openYtSerpAuditModal('${encKw}', false)" title="Soi Top 10 Video đối thủ cho từ khóa này">🎬</button>
                      <button type="button" class="mini-icon-btn" style="padding:0 6px;" onclick="pushYtKeywordToCheckRank('${encKw}')" title="Check Rank Google">🎯</button>
                    </div>
                  </td>
                </tr>`;
              })
              .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th class="col-check">
                <label class="cell-check-hit">
                  <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="toggleYtSelectAllPage(this.checked)" />
                </label>
              </th>
              <th style="width:42px">#</th>
              ${renderYtStackedTh({ sortKey: 'keyword', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Từ khóa YT Search về kênh', badgeHtml: YT_RAW_BADGE_HTML, tip: `Từ khóa thực tế người dùng gõ trên YouTube dẫn trực tiếp vào các video của kênh bạn (tổng hợp từ Top ${rep.summary?.scannedSearchVideosCount || 15} video có YT Search cao nhất)` })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'views', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Views Search', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Số lượt xem thực tế đến từ từ khóa này trên YouTube Search' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'viewsSharePct', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: '% Search', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tỷ trọng trên tổng lượt xem từ nguồn YouTube Search của kênh' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'watchHours', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Giờ xem', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tổng giờ xem thu được từ từ khóa tìm kiếm này' })}
              ${renderYtStackedTh({ label: 'Video kéo view chính', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Video của bạn đang nhận nhiều view nhất cho từ khóa này' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'avgMonthlySearches', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Vol Ads &amp; Thao tác', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Volume Google Search đối chiếu miễn phí 0ms từ kho đệm 365 ngày + thao tác mở rộng' })}
            </tr>
          </thead>
          <tbody>${trs}</tbody>
        </table>
      `;
      renderYtPagination(pagEl, total, ytState.ownPage, ytState.pageSize, 'từ khóa');
      updateYtBulkDock();
      return;
    }

    // 2) Sub-view: Top 100 Channel Videos with Retention % & Per-Video Search Terms Drilldown
    if (sub === 'videos') {
      const allVids = rep.topVideos || [];
      const vf = ytState.ownVideoFilter || 'all';
      let rows = allVids.filter((v) => {
        if (vf === 'long' && v.isShort) return false;
        if (vf === 'shorts' && !v.isShort) return false;
        if (vf === 'high_ret' && Number(v.averageViewPercentage || 0) < 50) return false;
        if (vf === 'has_search' && !(Number(v.searchViews || 0) > 0)) return false;
        if (qNoAcc) {
          const hay = stripAccentsYtClient(`${v.title} ${(v.tags || []).join(' ')}`);
          if (!hay.includes(qNoAcc)) return false;
        }
        return true;
      });
      rows = rows.slice().sort((a, b) => {
        if (sk === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'vi') * dir;
        return (Number(a[sk] ?? -1) - Number(b[sk] ?? -1)) * dir;
      });
      ytState.ownFilteredRows = rows;
      ytState.currentPageRows = [];
      const total = rows.length;
      const totalPages = Math.max(1, Math.ceil(total / ytState.pageSize));
      if (ytState.ownPage > totalPages) ytState.ownPage = totalPages;
      if (ytState.ownPage < 1) ytState.ownPage = 1;
      const offset = (ytState.ownPage - 1) * ytState.pageSize;
      const slice = rows.slice(offset, offset + ytState.pageSize);
      if (countEl) countEl.textContent = `${fmtNum(total)} video`;

      const trs =
        slice.length === 0
          ? `<tr><td colspan="8" style="padding:26px;text-align:center;color:var(--text-muted);">Không có video nào khớp bộ lọc hiện tại.</td></tr>`
          : slice
              .map((v, idx) => {
                const ret = Number(v.averageViewPercentage || 0);
                const retColor = ret >= 50 ? 'var(--ok-text)' : ret >= 30 ? 'var(--primary)' : 'var(--warn-text)';
                const fmtBadge = v.isShort
                  ? `<span class="yt-format-badge is-short">📱 Shorts</span>`
                  : `<span class="yt-format-badge is-long">🎬 Dài</span>`;
                const encVid = encodeURIComponent(v.videoId);
                const encTitle = encodeURIComponent(v.title);
                return `<tr>
                  <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                  <td style="min-width:340px;">
                    <div style="display:flex;gap:10px;align-items:flex-start;">
                      <a href="${esc(v.url)}" target="_blank" rel="noopener">
                        ${v.thumbnail ? `<img class="yt-thumb-img" src="${esc(v.thumbnail)}" alt="" loading="lazy" />` : ''}
                      </a>
                      <div style="min-width:0;">
                        <a href="${esc(v.url)}" target="_blank" rel="noopener" style="font-weight:650;font-size:12.8px;color:var(--text);text-decoration:none;display:block;line-height:1.35;">${esc(v.title)}</a>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:11.2px;color:var(--text-secondary);">
                          ${fmtBadge}
                          <span>⏱ ${fmtYtDuration(v.durationSec)}</span>
                          ${v.ageDays ? `<span>• ${fmtYtAge(v.ageDays)}</span>` : ''}
                          ${v.searchViews ? `<span style="color:var(--primary);font-weight:600;">• 🔍 ${fmtNum(v.searchViews)} Search</span>` : ''}
                          <button type="button" class="mini-icon-btn" style="height:21px;padding:0 7px;font-size:10.8px;color:var(--primary);" onclick="openYtOwnVideoTermsModal('${encVid}', '${encTitle}', false)" title="Xem danh sách chính xác các từ khóa YouTube Search kéo view về riêng video này">🔍 Từ khóa YT Search</button>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td class="num"><b style="color:var(--primary)">${fmtNum(v.views)}</b><div style="font-size:10.5px;color:var(--text-muted);">${v.viewsSharePct}% kênh</div></td>
                  <td class="num"><b>${v.watchHours}h</b></td>
                  <td class="num">
                    <div class="eng-bar-wrap" style="justify-content:flex-end;">
                      <div class="eng-bar-track" style="width:52px;"><div class="eng-bar-fill" style="width:${Math.min(100, ret)}%;background:${retColor}"></div></div>
                      <b style="color:${retColor};min-width:40px;">${ret}%</b>
                    </div>
                  </td>
                  <td class="num" style="white-space:nowrap;">${fmtYtDuration(v.averageViewDuration)}</td>
                  <td class="num"><b style="color:var(--ok-text)">+${fmtNum(v.subscribersGained)}</b></td>
                  <td class="num" style="white-space:nowrap;">
                    <div style="font-size:11.8px;">👍 <b>${fmtNum(v.likes)}</b> (${v.likeRatePct}%)</div>
                    <div style="font-size:10.8px;color:var(--text-muted);">💬 ${fmtNum(v.comments)} • ↗ ${fmtNum(v.shares)}</div>
                  </td>
                </tr>`;
              })
              .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              ${renderYtStackedTh({ sortKey: 'title', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Video của Kênh', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Danh sách Top 100 Video của kênh bạn từ YouTube Analytics API v2' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'views', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Views kỳ này', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Lượt xem thực tế trong kỳ đã chọn' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'watchHours', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Giờ xem', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tổng số giờ người xem đã xem video này trong kỳ' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'averageViewPercentage', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Giữ chân TB', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tỷ lệ phần trăm thời lượng video trung bình người xem ở lại xem (averageViewPercentage)' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'averageViewDuration', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Xem TB', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Thời lượng xem trung bình mỗi lượt xem (averageViewDuration)' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'subscribersGained', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Sub mới', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Số lượng người đăng ký mới thu được từ video này' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'likes', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Tương tác', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tổng Likes, Comments và Shares thực tế trong kỳ' })}
            </tr>
          </thead>
          <tbody>${trs}</tbody>
        </table>
      `;
      renderYtPagination(pagEl, total, ytState.ownPage, ytState.pageSize, 'video');
      updateYtBulkDock();
      return;
    }

    // 3) Sub-view: Traffic Sources Breakdown
    if (sub === 'traffic_sources') {
      let rows = (rep.trafficSources || []).filter((s) => !qNoAcc || stripAccentsYtClient(`${s.label} ${s.code}`).includes(qNoAcc));
      rows = rows.slice().sort((a, b) => {
        if (sk === 'label') return String(a.label || '').localeCompare(String(b.label || ''), 'vi') * dir;
        return (Number(a[sk] ?? -1) - Number(b[sk] ?? -1)) * dir;
      });
      ytState.ownFilteredRows = rows;
      ytState.currentPageRows = [];
      if (countEl) countEl.textContent = `${fmtNum(rows.length)} nguồn traffic`;
      if (pagEl) pagEl.innerHTML = '';

      const trs = rows
        .map((s, idx) => {
          const fillColor = s.code === 'YT_SEARCH' ? '#10b981' : s.code === 'SHORTS' ? '#ef4444' : 'var(--primary)';
          return `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${idx + 1}</td>
            <td>
              <div style="font-weight:650;color:var(--text);">${esc(s.label)}</div>
              <div style="font-size:11px;color:var(--text-muted);font-family:monospace;">${esc(s.code)}</div>
            </td>
            <td class="num"><b style="color:var(--primary)">${fmtNum(s.views)}</b></td>
            <td class="num">
              <div class="yt-own-share-bar">
                <div class="yt-own-share-track"><div class="yt-own-share-fill" style="width:${Math.min(100, s.sharePct)}%;background:${fillColor}"></div></div>
                <b style="min-width:44px;">${s.sharePct}%</b>
              </div>
            </td>
            <td class="num"><b>${s.watchHours}h</b></td>
            <td class="num">${s.avgMinutesPerView} phút/view</td>
          </tr>`;
        })
        .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              ${renderYtStackedTh({ sortKey: 'label', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Nguồn Traffic YouTube', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Nguồn lưu lượng truy cập thực tế từ YouTube Analytics API v2' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'views', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Lượt xem (Views)', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tổng lượt xem đến từ nguồn này' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'sharePct', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Tỷ trọng Views', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Phần trăm trên tổng lượt xem của kênh' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'watchHours', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Giờ xem', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Tổng giờ xem đến từ nguồn này' })}
              ${renderYtStackedTh({ cls: 'num', sortKey: 'avgMinutesPerView', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Thời lượng TB / View', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Số phút xem trung bình cho mỗi lượt xem từ nguồn này' })}
            </tr>
          </thead>
          <tbody>${trs}</tbody>
        </table>
      `;
      updateYtBulkDock();
      return;
    }

    // 4) Sub-view: Content Gap (Cross-check Tab 1/2 Researched Keywords vs Own Channel)
    const allGaps = computeYtOwnContentGapRows();
    if (allGaps.length === 0) {
      ytState.ownFilteredRows = [];
      ytState.currentPageRows = [];
      if (countEl) countEl.textContent = '0 từ khóa đối chiếu';
      if (pagEl) pagEl.innerHTML = '';
      container.innerHTML = `
        <div class="empty-state" style="padding:38px 20px;">
          <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">💡 Đối chiếu Content Gap (Chủ đề Kênh chưa làm Video)</div>
          <div style="max-width:600px;margin:0 auto 14px;line-height:1.6;">
            Tính năng này tự động lấy bộ từ khóa bạn vừa nghiên cứu ở <b>Tab 1 (Mở rộng YouTube)</b> hoặc <b>Tab 2 (Kiểm tra List)</b> để đối chiếu với toàn bộ Video &amp; Từ khóa Search của kênh <b>${esc(rep.channel?.title || '')}</b>, lọc ngay ra các chủ đề có nhu cầu cao mà kênh bạn <b>chưa làm video</b>!
          </div>
          <button type="button" onclick="switchYouTubeTab('expand')">▶ Sang Tab 1 Nghiên cứu Từ khóa Chủ đề ngay</button>
        </div>
      `;
      updateYtBulkDock();
      return;
    }

    const gf = ytState.ownGapFilter || 'gap_only';
    let rows = allGaps.filter((g) => {
      if (gf === 'gap_only' && g.isCovered) return false;
      if (gf === 'covered' && !g.isCovered) return false;
      if (qNoAcc && !stripAccentsYtClient(`${g.keyword} ${g.matchedVideoTitle}`).includes(qNoAcc)) return false;
      return true;
    });
    rows = rows.slice().sort((a, b) => {
      if (sk === 'keyword') return String(a.keyword || '').localeCompare(String(b.keyword || ''), 'vi') * dir;
      return (Number(a[sk] ?? -1) - Number(b[sk] ?? -1)) * dir;
    });
    ytState.ownFilteredRows = rows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / ytState.pageSize));
    if (ytState.ownPage > totalPages) ytState.ownPage = totalPages;
    if (ytState.ownPage < 1) ytState.ownPage = 1;
    const offset = (ytState.ownPage - 1) * ytState.pageSize;
    const slice = rows.slice(offset, offset + ytState.pageSize);
    ytState.currentPageRows = slice;
    if (countEl) countEl.textContent = `${fmtNum(total)} từ khóa`;

    const allChecked = slice.length > 0 && slice.every((r) => ytState.selectedKeywords.has(r.keyword));
    const trs =
      slice.length === 0
        ? `<tr><td colspan="7" style="padding:26px;text-align:center;color:var(--text-muted);">Không có từ khóa nào khớp bộ lọc Content Gap.</td></tr>`
        : slice
            .map((g, idx) => {
              const encKw = encodeURIComponent(g.keyword);
              const isChecked = ytState.selectedKeywords.has(g.keyword);
              const statusHtml = g.isCovered
                ? `<span class="status-pop-badge on" style="font-size:11px;">✓ Đã phủ${g.ownSearchViews > 0 ? ` (${fmtNum(g.ownSearchViews)} v)` : ''}</span>`
                : `<span class="yt-native-badge">💡 Chưa làm video</span>`;
              return `<tr class="${isChecked ? 'row-selected' : ''}">
                <td class="col-check">
                  <label class="cell-check-hit">
                    <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleYtKwSelect('${encKw}', this.checked)" />
                  </label>
                </td>
                <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                <td>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <b>${esc(g.keyword)}</b>
                    <button type="button" class="kw-copy-btn" onclick="copyYtSingleKeyword(event, '${encKw}', this)">${ICON_COPY_SVG}</button>
                  </div>
                </td>
                <td>${statusHtml}${g.matchedVideoTitle ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><a href="${esc(g.matchedVideoUrl)}" target="_blank" rel="noopener" style="color:inherit;">${esc(g.matchedVideoTitle)}</a></div>` : ''}</td>
                <td class="num">${g.avgMonthlySearches != null ? fmtNum(g.avgMonthlySearches) : '—'}</td>
                <td class="num td-inferred"><b style="color:${g.ytDemandScore >= 70 ? 'var(--ok-text)' : 'var(--primary)'}">${g.ytDemandScore}</b></td>
                <td class="num" style="white-space:nowrap;">
                  <button type="button" class="mini-icon-btn" onclick="openYtSerpAuditModal('${encKw}', false)" title="Soi Top 10 Video đối thủ cho chủ đề bỏ ngỏ này">🎬 Soi Top 10</button>
                  <button type="button" class="mini-icon-btn" style="padding:0 6px;color:var(--primary);" onclick="pushYtKeywordToProject('${encKw}')" title="Lưu chủ đề vào Dự án">📁+</button>
                </td>
              </tr>`;
            })
            .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th class="col-check"><label class="cell-check-hit"><input type="checkbox" ${allChecked ? 'checked' : ''} onchange="toggleYtSelectAllPage(this.checked)" /></label></th>
            <th style="width:42px">#</th>
            ${renderYtStackedTh({ sortKey: 'keyword', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Từ khóa nghiên cứu (Tab 1/2)', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Từ khóa từ danh sách nghiên cứu ở Tab 1 hoặc Tab 2' })}
            ${renderYtStackedTh({ label: 'Trạng thái trên Kênh của bạn', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Đối chiếu với toàn bộ Video, Tags và Từ khóa YT Search thực tế của kênh' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'avgMonthlySearches', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Vol Google (Ads)', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Volume tìm kiếm trung bình/tháng gốc từ Google Ads API' })}
            ${renderYtStackedTh({ cls: 'num th-inferred', sortKey: 'ytDemandScore', activeSortBy: sk, activeSortDir: ytState.ownSortDir, label: 'Điểm Nhu cầu', badgeHtml: YT_INF_BADGE_HTML, tip: '[TỰ SUY] Điểm nhu cầu tổng hợp 0–100 trên YouTube' })}
            ${renderYtStackedTh({ cls: 'num', label: 'Thao tác', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Soi Top 10 video đối thủ hoặc lưu chủ đề vào Dự án SEO' })}
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>
    `;
    renderYtPagination(pagEl, total, ytState.ownPage, ytState.pageSize, 'từ khóa');
    updateYtBulkDock();
  }

  function renderYtAdsTransparencyTable(container, countEl, pagEl) {
    const allItems = ytState.adsItems || [];
    if (!ytState.adsResult) {
      if (countEl) countEl.textContent = '0 mẫu QC';
      if (pagEl) pagEl.innerHTML = '';
      const recentAds = (ytState.historyList || []).filter((h) => h.mode === 'ads_transparency').slice(0, 6);
      const recentCardsHtml =
        recentAds.length > 0
          ? `<div style="margin-top:18px;max-width:760px;margin-left:auto;margin-right:auto;text-align:left;">
              <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:8px;">🕒 Các đối thủ đã soi gần đây (Bấm mở lại tức thì 0ms • 0 tốn lượt SerpApi):</div>
              <div style="display:flex;flex-wrap:wrap;gap:7px;">
                ${recentAds
                  .map(
                    (h) =>
                      `<button type="button" class="yt-tag-chip" style="cursor:pointer;padding:5px 10px;" onclick="restoreYtHistoryUi('${esc(h.id)}')" title="Mở lại kết quả đã lưu lúc ${esc(fmtYtTimeShort(h.createdAt))} (0 tốn lượt)">📢 <b>${esc(h.queryLabel)}</b> <span style="color:var(--text-muted);font-size:10.8px;">(${fmtNum(h.itemCount)} mẫu • ${esc(h.meta?.platform || 'ALL')})</span></button>`
                  )
                  .join('')}
              </div>
            </div>`
          : '';
      container.innerHTML = `
        <div class="empty-state" style="padding:36px 20px;">
          <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">📢 Soi Trực tiếp Thư viện Quảng cáo Đối thủ (Google Ads Transparency Center)</div>
          <div style="max-width:670px;margin:0 auto;line-height:1.65;">
            Nhập <b>tên miền website đối thủ</b> (VD: <code>cellphones.com.vn</code>), <b>tên thương hiệu / pháp nhân</b> hoặc mã <b>Advertiser ID (<code>AR...</code>)</b> ở ô phía trên rồi nhấn <b>Enter</b>.<br/>
            Mọi lượt soi đều <b>tự động lưu vào Lịch sử SQLite (30 ngày)</b> — khi tra trùng đối thủ cũ hệ thống tự mở lại <b>0 tốn lượt SerpApi</b> (trừ khi bạn tích <i>Gọi mới API</i>).
          </div>
          ${recentCardsHtml}
        </div>
      `;
      return;
    }

    const qNoAcc = stripAccentsYtClient(ytState.searchQuery);
    const ff = ytState.adsFormatFilter || 'all';
    const af = ytState.adsAdvFilter || 'all';

    let rows = allItems.filter((it) => {
      if (ff === 'video' && it.format !== 'video') return false;
      if (ff === 'image' && it.format !== 'image') return false;
      if (ff === 'text' && it.format !== 'text') return false;
      if (ff === 'long_running' && Number(it.totalDaysShown || 0) < 14) return false;
      if (af !== 'all' && it.advertiserId !== af && it.advertiser !== af) return false;
      if (qNoAcc) {
        const hay = stripAccentsYtClient(`${it.advertiser} ${it.advertiserId} ${it.creativeId} ${it.targetDomain} ${it.format}`);
        if (!hay.includes(qNoAcc)) return false;
      }
      return true;
    });

    const sk = ytState.adsSortBy || 'lastShownTs';
    const dir = ytState.adsSortDir === 'asc' ? 1 : -1;
    rows = rows.slice().sort((a, b) => {
      if (sk === 'advertiser' || sk === 'format') {
        return String(a[sk] || '').localeCompare(String(b[sk] || ''), 'vi') * dir;
      }
      return (Number(a[sk] ?? 0) - Number(b[sk] ?? 0)) * dir;
    });

    ytState.adsFilteredRows = rows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / ytState.pageSize));
    if (ytState.adsPage > totalPages) ytState.adsPage = totalPages;
    if (ytState.adsPage < 1) ytState.adsPage = 1;
    const offset = (ytState.adsPage - 1) * ytState.pageSize;
    const slice = rows.slice(offset, offset + ytState.pageSize);

    if (countEl) {
      countEl.textContent =
        total < allItems.length
          ? `${fmtNum(total)} / ${fmtNum(allItems.length)} mẫu QC`
          : `${fmtNum(total)} mẫu QC`;
    }

    const trsHtml =
      slice.length === 0
        ? `<tr><td colspan="6" style="padding:28px;text-align:center;color:var(--text-muted);">Không có mẫu quảng cáo nào khớp điều kiện lọc hiện tại. Thử đổi <b>Nền tảng → Tất cả nền tảng</b> hoặc gõ <b>tên miền website</b> của đối thủ.</td></tr>`
        : slice
            .map((it, idx) => {
              const fmtBadge =
                it.format === 'video'
                  ? `<span class="yt-format-badge is-short">🎬 Video</span>`
                  : it.format === 'image'
                    ? `<span class="yt-format-badge is-long">🖼 Ảnh</span>`
                    : `<span class="tag tag-cluster" style="font-size:10.8px;padding:1px 6px;">📝 Chữ</span>`;

              const days = Number(it.totalDaysShown || 1);
              const daysHtml =
                days >= 30
                  ? `<span class="yt-ads-longevity-badge is-long" data-tip="Mẫu chạy bền bỉ ${days} ngày — tín hiệu rất mạnh đây là mẫu quảng cáo hiệu quả / thắng lớn">🔥 ${fmtNum(days)} ngày</span>`
                  : days >= 14
                    ? `<span class="yt-ads-longevity-badge" data-tip="Mẫu duy trì chạy ${days} ngày">⚡ ${fmtNum(days)} ngày</span>`
                    : `<span style="color:var(--text-secondary);font-size:12px;">${fmtNum(days)} ngày</span>`;

              const encAdvId = encodeURIComponent(it.advertiserId || '');
              const encCrId = encodeURIComponent(it.creativeId || '');
              const encAdvName = encodeURIComponent(it.advertiser || '');
              const encFmt = encodeURIComponent(it.format || '');

              const thumbHtml = it.image
                ? `<img class="yt-ads-preview-img" src="${esc(it.image)}" alt="" loading="lazy" onclick="openYtAdsCreativeDetailModal('${encAdvId}', '${encCrId}', '${encAdvName}', '${encFmt}')" title="Bấm xem chi tiết mẫu quảng cáo &amp; trích Link Video YouTube" />`
                : `<div class="yt-ads-preview-placeholder" onclick="openYtAdsCreativeDetailModal('${encAdvId}', '${encCrId}', '${encAdvName}', '${encFmt}')" title="Bấm xem chi tiết mẫu quảng cáo">${it.format === 'video' ? '▶ Video' : it.format === 'image' ? '🖼 Ảnh' : '📝 Text'}</div>`;

              return `<tr>
                <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                <td style="min-width:320px;">
                  <div style="display:flex;gap:10px;align-items:flex-start;">
                    ${thumbHtml}
                    <div style="min-width:0;">
                      <div style="font-weight:700;font-size:13px;color:var(--text);line-height:1.3;">${esc(it.advertiser)}</div>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:11.2px;color:var(--text-secondary);">
                        ${it.targetDomain ? `<span>🌐 <b>${esc(it.targetDomain)}</b></span>` : ''}
                        ${it.advertiserId ? `<code>${esc(it.advertiserId)}</code>` : ''}
                        ${it.advertiserId ? `<button type="button" class="mini-icon-btn" style="height:20px;padding:0 6px;font-size:10.5px;" onclick="drillDownYtAdsAdvertiser('${encAdvId}')" title="Tra toàn bộ thư viện quảng cáo của riêng pháp nhân ${esc(it.advertiser)}">🔍 Soi toàn bộ nhà QC</button>` : ''}
                      </div>
                      <div style="font-size:10.8px;color:var(--text-muted);margin-top:2px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span>Creative ID: <code>${esc(it.creativeId || '—')}</code></span>
                        ${
                          it.extractedYoutubeUrl
                            ? `<a href="${esc(it.extractedYoutubeUrl)}" target="_blank" rel="noopener" class="yt-format-badge is-short" style="text-decoration:none;" title="Link Video YouTube đã được trích xuất và lưu từ mẫu quảng cáo này">▶ Video YT ↗</a>`
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                </td>
                <td>${fmtBadge}</td>
                <td style="white-space:nowrap;font-size:12px;">
                  <div><b>${esc(it.lastShownDate || '—')}</b> <span style="font-size:10.5px;color:var(--text-muted);">(gần nhất)</span></div>
                  <div style="font-size:11px;color:var(--text-muted);">Bắt đầu: ${esc(it.firstShownDate || '—')}</div>
                </td>
                <td class="num">${daysHtml}</td>
                <td class="num" style="white-space:nowrap;">
                  ${
                    it.hasDetailsEndpoint
                      ? `<button type="button" class="mini-icon-btn" onclick="openYtAdsCreativeDetailModal('${encAdvId}', '${encCrId}', '${encAdvName}', '${encFmt}')" data-tip="Xem chi tiết nội dung mẫu QC &amp; trích Link Video YouTube đang chạy Ads (đệm SQLite 30 ngày)">${it.format === 'video' ? '▶ Chi tiết &amp; Video YT' : '🔍 Xem chi tiết'}</button>`
                      : '<span style="color:var(--text-muted);font-size:11.5px;">—</span>'
                  }
                </td>
              </tr>`;
            })
            .join('');

    const loadMoreHtml = ytState.adsNextPageToken
      ? `<div style="display:flex;justify-content:center;padding:12px 14px;border-top:1px solid var(--border);background:var(--bg-panel);">
          <button type="button" id="btnYtAdsLoadMore" class="btn-secondary" onclick="submitYtAdsTransparencySearch({ append: true })">⬇ Tải thêm mẫu quảng cáo tiếp theo (+40 mẫu • 1 lượt SerpApi)</button>
        </div>`
      : '';

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            ${renderYtStackedTh({ sortKey: 'advertiser', activeSortBy: sk, activeSortDir: ytState.adsSortDir, label: 'Mẫu Quảng Cáo &amp; Nhà Quảng Cáo', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Ảnh xem trước, tên pháp nhân xác minh, tên miền đích và mã Advertiser ID gốc từ Google Ads Transparency Center' })}
            ${renderYtStackedTh({ sortKey: 'format', activeSortBy: sk, activeSortDir: ytState.adsSortDir, label: 'Định dạng', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Loại mẫu quảng cáo: Video (YouTube), Ảnh (Image/Display) hoặc Văn bản (Text/Search)' })}
            ${renderYtStackedTh({ sortKey: 'lastShownTs', activeSortBy: sk, activeSortDir: ytState.adsSortDir, label: 'Thời gian Chạy Ads', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Ngày hiển thị gần nhất và ngày bắt đầu chạy ghi nhận trên Google Ads Transparency Center' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'totalDaysShown', activeSortBy: sk, activeSortDir: ytState.adsSortDir, label: 'Độ bền', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Số ngày duy trì chạy mẫu quảng cáo. Mẫu chạy dai dẳng ≥ 14–30 ngày thường là mẫu ra đơn / hiệu quả tốt' })}
            ${renderYtStackedTh({ cls: 'num', label: 'Chi tiết &amp; Link Video YT', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Mở hộp thoại chi tiết trong app (đệm 30 ngày) để đọc nội dung quảng cáo và trích xuất Link Video YouTube đối chiếu trực tiếp với Tab 3' })}
          </tr>
        </thead>
        <tbody>${trsHtml}</tbody>
      </table>
      ${loadMoreHtml}
    `;

    renderYtPagination(pagEl, total, ytState.adsPage, ytState.pageSize, 'mẫu QC');
  }

  function renderYouTubeTable() {
    const container = document.getElementById('ytTableContainer');
    const countEl = document.getElementById('lblYtTableCount');
    const pagEl = document.getElementById('ytPaginationContainer');
    if (!container) return;

    if (ytState.tab === 'ads_transparency') {
      renderYtAdsTransparencyTable(container, countEl, pagEl);
      return;
    }

    if (ytState.tab === 'channel_outlier') {
      renderChannelOutlierTable(container, countEl, pagEl);
      return;
    }

    if (ytState.tab === 'my_channel') {
      renderYtOwnTable(container, countEl, pagEl);
      return;
    }

    const allItems = ytState.result?.items || [];
    if (allItems.length === 0) {
      ytState.currentPageRows = [];
      if (countEl) countEl.textContent = '0 từ khóa';
      if (pagEl) pagEl.innerHTML = '';
      container.innerHTML = `
        <div class="empty-state" style="padding:40px 20px;">
          <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">▶ Sẵn sàng Phân tích Từ khóa YouTube Việt Nam</div>
          <div style="max-width:650px;margin:0 auto;line-height:1.6;">
            Nhập 1–5 từ khóa sản phẩm / chủ đề ở ô phía trên rồi nhấn <b>Enter</b> để vét toàn bộ gợi ý thực tế trên <b>YouTube Việt Nam (0đ)</b>, ghép <b>Volume Google Ads gốc</b> và tính tham khảo <b>Est. YT Vol &amp; Điểm Nhu cầu [TỰ SUY]</b>.<br/>
            Bạn có thể tích chọn nhiều từ để <b>🎬 Soi Top 10 hàng loạt</b> hoặc mở Tab <b>3. Săn Video Kênh Đối thủ (Outlier)</b> chỉ tốn <b>3 units/kênh</b>!
          </div>
        </div>
      `;
      updateYtBulkDock();
      return;
    }

    const qNoAcc = stripAccentsYtClient(ytState.searchQuery);
    const f = ytState.intentFilter;
    let rows = allItems.filter((it) => {
      if (f === 'yt_native' && !it.isYtNativeOnly) return false;
      if (f === 'high_video' && !['video_review', 'video_tutorial', 'video_compare'].includes(it.videoIntent)) return false;
      if (['video_review', 'video_tutorial', 'video_compare', 'product_model', 'transactional_web'].includes(f) && it.videoIntent !== f) {
        return false;
      }
      if (qNoAcc) {
        const hay = stripAccentsYtClient(`${it.keyword} ${it.videoIntentLabel || ''}`);
        if (!hay.includes(qNoAcc)) return false;
      }
      return true;
    });

    const sk = ytState.sortBy || 'ytDemandScore';
    const dir = ytState.sortDir === 'asc' ? 1 : -1;
    rows = rows.slice().sort((a, b) => {
      if (sk === 'keyword') return String(a.keyword || '').localeCompare(String(b.keyword || ''), 'vi') * dir;
      if (sk === 'ytSuggestRank') {
        const ra = a.ytSuggestRank != null ? Number(a.ytSuggestRank) : 999;
        const rb = b.ytSuggestRank != null ? Number(b.ytSuggestRank) : 999;
        return (ra - rb) * dir;
      }
      if (sk === 'ytOpportunityScore') {
        const oa = a.ytSerp?.summary?.opportunityScore ?? -1;
        const ob = b.ytSerp?.summary?.opportunityScore ?? -1;
        return (oa - ob) * dir;
      }
      return (Number(a[sk] ?? -1) - Number(b[sk] ?? -1)) * dir;
    });

    ytState.filteredRows = rows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / ytState.pageSize));
    if (ytState.page > totalPages) ytState.page = totalPages;
    if (ytState.page < 1) ytState.page = 1;
    const offset = (ytState.page - 1) * ytState.pageSize;
    const slice = rows.slice(offset, offset + ytState.pageSize);
    ytState.currentPageRows = slice;

    if (countEl) {
      countEl.textContent = total < allItems.length ? `${fmtNum(total)} / ${fmtNum(allItems.length)} từ khóa` : `${fmtNum(total)} từ khóa`;
    }

    const showInf = Boolean(state.showInferred);
    const arrow = (k) => (sk === k ? (ytState.sortDir === 'desc' ? ' ↓' : ' ↑') : '');
    const allChecked = slice.length > 0 && slice.every((r) => ytState.selectedKeywords.has(r.keyword));

    const trsHtml =
      slice.length === 0
        ? `<tr><td colspan="${showInf ? 10 : 7}" style="padding:26px;text-align:center;color:var(--text-muted);">Không có từ khóa YouTube nào khớp bộ lọc hiện tại.</td></tr>`
        : slice
            .map((it, idx) => {
              const encKw = encodeURIComponent(it.keyword);
              const isChecked = ytState.selectedKeywords.has(it.keyword);
              const hasAds = it.avgMonthlySearches !== null && it.avgMonthlySearches !== undefined;
              const staleBadge = buildVolumeStaleBadgeHtml(it, false);
              const dScore = Number(it.ytDemandScore || 0);
              const dColor = dScore >= 70 ? 'var(--ok-text)' : dScore >= 45 ? 'var(--primary)' : 'var(--text-muted)';

              const serpSum = it.ytSerp?.summary || null;
              const shortsHint =
                serpSum && serpSum.shortsCount > 0
                  ? `<span class="yt-format-badge is-short" title="Trong Top 10 có ${serpSum.shortsCount} video Shorts (≤60s)">${serpSum.shortsCount}S</span>`
                  : '';
              const serpCellHtml = serpSum
                ? `<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                    ${shortsHint}
                    <span style="font-size:11.5px;color:var(--text-secondary);" data-tip="YouTube Data API v3: Views TB Top 10 = ${fmtNum(serpSum.avgViews)} • Tốc độ = ${fmtNum(serpSum.medianViewsPerDay)} views/ngày • Shorts: ${serpSum.shortsCount || 0}/10 • Max Views/Sub = ${serpSum.maxOutlierRatio}x">
                      <b>${fmtNum(serpSum.medianViewsPerDay)}</b> v/n
                      ${serpSum.maxOutlierRatio >= 3 ? ` • <span class="yt-outlier-badge">${serpSum.maxOutlierRatio}x</span>` : ''}
                    </span>
                    ${
                      showInf && serpSum.opportunityScore != null
                        ? `<span class="tag tag-cluster" style="font-weight:700;color:${serpSum.opportunityScore >= 65 ? 'var(--ok-text)' : 'var(--primary)'};" data-tip="[Tự suy] Điểm Cơ hội YouTube = Nhu cầu (${dScore}) kết hợp Cạnh tranh (${serpSum.competitionScore}/100)">${serpSum.opportunityScore}/100</span>`
                        : ''
                    }
                    <button type="button" class="mini-icon-btn" onclick="openYtSerpAuditModal('${encKw}', false)" title="Mở chi tiết Top 10 Video &amp; bộ Tags ẩn của đối thủ">🎬 Top 10</button>
                  </div>`
                : `<div style="display:inline-flex;align-items:center;gap:4px;justify-content:flex-end;">
                    <button type="button" class="mini-icon-btn" onclick="openYtSerpAuditModal('${encKw}', false)" title="Soi Top 10 Video đối thủ trên YouTube VN (Views/ngày, Shorts/Dài, Views/Sub &amp; bộ Tags ẩn)">🎬 Soi Top 10</button>
                    <button type="button" class="mini-icon-btn" style="padding:0 6px;" onclick="pushYtKeywordToCheckRank('${encKw}')" title="Đẩy từ khóa này sang tab Check Rank Google">🎯</button>
                    <button type="button" class="mini-icon-btn" style="padding:0 6px;color:var(--primary);" onclick="pushYtKeywordToProject('${encKw}')" title="Lưu từ khóa này vào Dự án SEO">📁+</button>
                  </div>`;

              const estCellHtml =
                it.estYtMonthlySearches != null
                  ? `<b style="color:#dc2626;border-bottom:1px dotted rgba(220,38,38,0.45);cursor:help;" data-tip="${esc(it.formulaBreakdown || '')}">~${fmtNum(it.estYtMonthlySearches)}</b>`
                  : it.isYtNativeOnly
                    ? `<span class="yt-native-badge" data-tip="${esc(it.formulaBreakdown || '')}">YT-Native</span>`
                    : `<span style="color:var(--text-muted);" data-tip="${esc(it.formulaBreakdown || '')}">—</span>`;

              return `<tr class="${isChecked ? 'row-selected' : ''}">
                <td class="col-check">
                  <label class="cell-check-hit">
                    <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleYtKwSelect('${encKw}', this.checked)" />
                  </label>
                </td>
                <td style="width:42px;color:var(--text-muted);font-size:12px;">${ytState.tab === 'bulk_list' ? it.listIndex + 1 : offset + idx + 1}</td>
                <td style="min-width:215px;">
                  <div class="kw-cell">
                    <div class="kw-title-row">
                      <span class="kw-link" onclick="openYtSerpAuditModal('${encKw}', false)" title="Bấm để soi Top 10 Video đối thủ trên YouTube VN">${esc(it.keyword)}</span>
                      ${it.isSeed ? '<span class="seed-badge" data-tip="Từ khóa gốc bạn đã nhập để mở rộng YouTube">Từ gốc</span>' : ''}
                      <button type="button" class="kw-copy-btn" onclick="copyYtSingleKeyword(event, '${encKw}', this)" title="Copy tên từ khóa">${ICON_COPY_SVG}</button>
                      <a href="https://www.youtube.com/results?search_query=${encKw}" target="_blank" rel="noopener" style="font-size:11px;color:var(--text-muted);text-decoration:none;" title="Mở trực tiếp kết quả tìm kiếm trên YouTube">↗</a>
                    </div>
                  </div>
                </td>
                <td>${formatYtSuggestPillHtml(it)}</td>
                <td class="num">
                  <div class="vol-cell-inner">
                    ${staleBadge}
                    <span class="vol-num-val">${hasAds ? fmtNum(it.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">—</span>'}</span>
                  </div>
                </td>
                <td class="num">${formatYt3mDeltaHtml(it)}</td>
                ${
                  showInf
                    ? `
                      <td class="num td-inferred">${estCellHtml}</td>
                      <td class="td-inferred"><span class="tag tag-cluster tag-inferred-dashed" style="font-size:11px;padding:2px 8px;">${esc(it.videoIntentLabel || '')}</span></td>
                      <td class="num td-inferred">
                        <div class="eng-bar-wrap" style="justify-content:flex-end;" data-tip="${esc(it.formulaBreakdown || '')}">
                          <div class="eng-bar-track" style="width:52px;"><div class="eng-bar-fill" style="width:${dScore}%;background:${dColor}"></div></div>
                          <b style="color:${dColor};min-width:26px;">${dScore}</b>
                        </div>
                      </td>
                    `
                    : ''
                }
                <td class="num">${serpCellHtml}</td>
              </tr>`;
            })
            .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th class="col-check">
              <label class="cell-check-hit">
                <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="toggleYtSelectAllPage(this.checked)" />
              </label>
            </th>
            <th style="width:42px;cursor:pointer;" onclick="setYtSort('listIndex')" data-tip="Số thứ tự">#${arrow('listIndex')}</th>
            ${renderYtStackedTh({ sortKey: 'keyword', activeSortBy: sk, activeSortDir: ytState.sortDir, label: 'Từ khóa YouTube', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Từ khóa thu thập trực tiếp từ thanh tìm kiếm YouTube Việt Nam • Bấm tiêu đề để sắp xếp' })}
            ${renderYtStackedTh({ sortKey: 'ytSuggestRank', activeSortBy: sk, activeSortDir: ytState.sortDir, label: 'Gợi ý YT', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Xác thực độ ưu tiên xuất hiện trên thanh gợi ý YouTube Việt Nam (ds=yt)' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'avgMonthlySearches', activeSortBy: sk, activeSortDir: ytState.sortDir, label: 'Vol Google (Ads)', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Lượng tìm kiếm TB/tháng trên Google Search (Việt Nam) lấy trực tiếp từ Google Ads API v26' })}
            ${renderYtStackedTh({ cls: 'num', sortKey: 'threeMonthChangePct', activeSortBy: sk, activeSortDir: ytState.sortDir, label: '3 Tháng', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Biến động 3 tháng gần nhất gốc từ Google Ads API' })}
            ${
              showInf
                ? `
                  ${renderYtStackedTh({ cls: 'num th-inferred', sortKey: 'estYtMonthlySearches', activeSortBy: sk, activeSortDir: ytState.sortDir, label: 'Est. YT Vol', badgeHtml: YT_INF_BADGE_HTML, tip: '[TỰ SUY — kiểu Ahrefs × vidIQ] Ước tính tìm kiếm trên YouTube = Vol Google Ads × Hệ số Ý định Video × Hệ số Gợi ý YouTube. Rê chuột vào số để xem chi tiết phép tính.' })}
                  ${renderYtStackedTh({ cls: 'th-inferred', label: 'Ý định Video', badgeHtml: YT_INF_BADGE_HTML, tip: '[TỰ SUY] Phân loại ý định xem Video (Review/Test, Hướng dẫn, So sánh, Sản phẩm, Mua hàng)' })}
                  ${renderYtStackedTh({ cls: 'num th-inferred', sortKey: 'ytDemandScore', activeSortBy: sk, activeSortDir: ytState.sortDir, label: 'Nhu cầu', badgeHtml: YT_INF_BADGE_HTML, tip: '[TỰ SUY] Điểm nhu cầu tổng hợp 0–100 (từ thứ hạng YT Suggest + Est. YT Vol + Ý định Video)' })}
                `
                : ''
            }
            ${renderYtStackedTh({ cls: 'num', sortKey: 'ytOpportunityScore', activeSortBy: sk, activeSortDir: ytState.sortDir, label: 'Top 10 Đối thủ &amp; Thao tác', badgeHtml: YT_RAW_BADGE_HTML, tip: 'Bấm 🎬 Soi Top 10 (hoặc tích chọn nhiều từ để soi hàng loạt) xem Views/ngày, Shorts/Dài, Views/Sub & Tags đối thủ' })}
          </tr>
        </thead>
        <tbody>${trsHtml}</tbody>
      </table>
    `;

    renderYtPagination(pagEl, total, ytState.page, ytState.pageSize, 'từ khóa');
    updateYtBulkDock();
  }

  // ==========================================================================
  // Selection & Batch Top-10 Competitor Video Audit
  // ==========================================================================

  function toggleYtKwSelect(encKw, checked) {
    const kw = decodeURIComponent(encKw || '');
    if (!kw) return;
    if (checked) ytState.selectedKeywords.add(kw);
    else ytState.selectedKeywords.delete(kw);
    renderYouTubeTable();
  }

  function toggleYtSelectAllPage(checked) {
    for (const r of ytState.currentPageRows || []) {
      if (checked) ytState.selectedKeywords.add(r.keyword);
      else ytState.selectedKeywords.delete(r.keyword);
    }
    renderYouTubeTable();
  }

  function clearYtSelection() {
    ytState.selectedKeywords.clear();
    renderYouTubeTable();
  }

  function updateYtBulkDock() {
    const dock = document.getElementById('ytBulkDock');
    const cntEl = document.getElementById('lblYtSelectedCount');
    const batchBtn = document.getElementById('btnYtBatchSerp');
    const stopBtn = document.getElementById('btnYtBatchSerpStop');
    if (!dock) return;

    const allowBulk =
      ytState.tab === 'expand' ||
      ytState.tab === 'bulk_list' ||
      (ytState.tab === 'my_channel' && (ytState.ownSubView === 'search_terms' || ytState.ownSubView === 'content_gap'));
    const cnt = allowBulk ? ytState.selectedKeywords.size : 0;
    if (cntEl) cntEl.textContent = fmtNum(cnt);
    dock.style.display = state.workspaceMode === 'youtube' && cnt > 0 ? 'flex' : 'none';

    if (batchBtn && !ytState.batchRunning) {
      const selArr = Array.from(ytState.selectedKeywords).slice(0, 15);
      const allItems = ytState.result?.items || [];
      let uncachedCount = 0;
      for (const kw of selArr) {
        const hit = allItems.find((it) => it.keyword === kw);
        if (!hit?.ytSerp && !ytState.serpByKeyword.has(kw)) uncachedCount++;
      }
      const estUnits = uncachedCount * 102;
      batchBtn.disabled = false;
      batchBtn.textContent =
        estUnits > 0
          ? `🎬 Soi Top 10 (${selArr.length} từ • ~${fmtNum(estUnits)} units)`
          : `🎬 Soi Top 10 (${selArr.length} từ • 0 units đệm)`;
    }
    if (stopBtn) stopBtn.style.display = ytState.batchRunning ? 'inline-flex' : 'none';
  }

  function stopBatchYouTubeSerpAudit() {
    ytState.batchStopRequested = true;
    showToast('Đang dừng Soi Top 10 hàng loạt sau từ khóa hiện tại...', 'info');
  }

  async function persistActiveYtHistoryUpdate() {
    if (!ytState.activeKwHistoryId || !ytState.result) return;
    try {
      await apiFetch(`/api/youtube/history/${encodeURIComponent(ytState.activeKwHistoryId)}`, {
        method: 'PATCH',
        body: { payload: ytState.result },
      });
    } catch {
      // ignore background persistence failure
    }
  }

  async function runBatchYouTubeSerpAudit() {
    if (ytState.batchRunning) return;
    if (!state.providers?.youtube?.configured) {
      openYtApiKeyModal('');
      return;
    }

    const targets = Array.from(ytState.selectedKeywords).slice(0, 15);
    if (targets.length === 0) return;

    if (ytState.selectedKeywords.size > 15) {
      showToast('Để bảo vệ hạn mức 10.000 units/ngày của YouTube API, mỗi lượt soi hàng loạt chạy tối đa 15 từ đầu tiên đang chọn.', 'info');
    }

    ytState.batchRunning = true;
    ytState.batchStopRequested = false;
    const batchBtn = document.getElementById('btnYtBatchSerp');
    const stopBtn = document.getElementById('btnYtBatchSerpStop');
    if (stopBtn) stopBtn.style.display = 'inline-flex';

    let done = 0;
    let liveCalls = 0;
    const allItems = ytState.result?.items || [];

    try {
      for (const kw of targets) {
        if (ytState.batchStopRequested) break;
        if (batchBtn) {
          batchBtn.disabled = true;
          batchBtn.textContent = `⏳ Đang soi ${done + 1}/${targets.length}: ${kw.slice(0, 22)}...`;
        }
        const rowItem = allItems.find((it) => it.keyword === kw) || {};
        try {
          const res = await apiFetch('/api/youtube/serp', {
            method: 'POST',
            body: {
              keyword: kw,
              googleAdsVol: rowItem.avgMonthlySearches ?? null,
              ytSuggestRank: rowItem.ytSuggestRank ?? null,
              ytSuggestSource: rowItem.ytSuggestSource || 'none',
              bypassCache: false,
            },
          });
          if (res.providers) updateProviderBadges(res.providers);
          const serp = res.serp;
          if (!serp.fromCache) liveCalls++;
          ytState.serpByKeyword.set(kw, serp);
          if (rowItem.keyword) {
            rowItem.ytSerp = {
              summary: serp.summary,
              topTags: (serp.topTags || []).slice(0, 8),
              checkedAt: serp.checkedAt,
            };
            rowItem.ytOpportunityScore = serp.summary?.opportunityScore ?? rowItem.ytOpportunityScore;
          }
          done++;
          renderYouTubeTable();
        } catch (err) {
          showToast(`Lỗi khi soi "${kw}": ${err.message}`, 'error');
          if (/quota|hạn mức/i.test(String(err.message || ''))) break;
        }
      }

      if (done > 0) {
        ytState.sortBy = 'ytOpportunityScore';
        ytState.sortDir = 'desc';
        renderYouTubeTable();
        persistActiveYtHistoryUpdate();
        showToast(
          `✅ Hoàn tất Soi Top 10 cho ${done}/${targets.length} từ khóa (tốn ~${fmtNum(liveCalls * 102)} units • Đã xếp theo Điểm Cơ hội cao nhất)!`,
          'success'
        );
      }
    } finally {
      ytState.batchRunning = false;
      ytState.batchStopRequested = false;
      updateYtBulkDock();
    }
  }

  function copySelectedYtKeywords() {
    const list = Array.from(ytState.selectedKeywords);
    if (list.length === 0) return;
    copyTextToClipboard(list.join('\n')).then(() => showToast(`Đã copy ${fmtNum(list.length)} từ khóa YouTube!`, 'success'));
  }

  function pushSelectedYtToCheckRank() {
    const list = Array.from(ytState.selectedKeywords);
    if (list.length === 0) return;
    enterSerpListWorkspace(true);
    const ta = document.getElementById('inpSerpListKeywords');
    if (ta) ta.value = list.join('\n');
    window.updateSerpListCounter?.();
    showToast(`Đã chuyển ${fmtNum(list.length)} từ khóa YouTube sang Check Rank Google!`, 'success');
  }

  function saveSelectedYtToProject() {
    const resMap = new Map((ytState.result?.items || []).map((it) => [it.keyword, it]));
    const ownMap = new Map((ytState.ownReport?.searchTerms || []).map((t) => [t.keyword, t]));
    const picked = Array.from(ytState.selectedKeywords).map((kw) => {
      const it = resMap.get(kw) || ownMap.get(kw) || {};
      return {
        keyword: kw,
        avgMonthlySearches: it.avgMonthlySearches ?? null,
        monthly: it.monthly || [],
        competition: it.competition || 'UNSPECIFIED',
        competitionIndex: it.competitionIndex ?? null,
        metricsFromArchive: Boolean(it.metricsFromArchive),
        metricsArchivedAt: it.metricsArchivedAt || null,
      };
    });
    if (picked.length === 0) return;
    openSaveToProjectModal?.(true, picked, '');
  }

  function expandKeywordFromYtTitle(encText) {
    const raw = decodeURIComponent(encText || '').trim();
    if (!raw) return;
    // Strip punctuation/brackets to form a clean seed phrase
    const cleanSeed = raw
      .replace(/[\[\]()|🔥🚀✅⭐!?:]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .slice(0, 6)
      .join(' ');
    switchYouTubeTab('expand', true);
    const inp = document.getElementById('inpYtSeeds');
    if (inp) {
      inp.value = cleanSeed;
      inp.focus();
      inp.select();
    }
    showToast(`Đã điền hạt giống "${cleanSeed}" sang Tab 1 — Chỉnh gọn lại nếu cần rồi nhấn Enter!`, 'info');
  }

  function copyYtSingleKeyword(event, encKw, btnEl) {
    event?.stopPropagation();
    const kw = decodeURIComponent(encKw || '');
    if (!kw) return;
    copyTextToClipboard(kw).then(() => {
      showToast(`Đã copy từ khóa "${kw}"!`, 'success');
      if (btnEl) {
        const old = btnEl.innerHTML;
        btnEl.innerHTML = '✓';
        setTimeout(() => {
          btnEl.innerHTML = old;
        }, 1200);
      }
    });
  }

  function pushYtKeywordToCheckRank(encKw) {
    const kw = decodeURIComponent(encKw || '').trim();
    if (!kw) return;
    enterSerpListWorkspace(true);
    const ta = document.getElementById('inpSerpListKeywords');
    if (ta) ta.value = kw;
    window.updateSerpListCounter?.();
    showToast(`Đã chuyển "${kw}" sang Check Rank Top Google VN!`, 'success');
  }

  function pushYtKeywordToProject(encKw) {
    const kw = decodeURIComponent(encKw || '').trim();
    if (!kw) return;
    const hit = (ytState.result?.items || []).find((it) => it.keyword === kw);
    openSaveToProjectModal?.(
      false,
      [
        {
          keyword: kw,
          avgMonthlySearches: hit?.avgMonthlySearches ?? null,
          monthly: hit?.monthly || [],
          competition: hit?.competition || 'UNSPECIFIED',
          competitionIndex: hit?.competitionIndex ?? null,
          metricsFromArchive: Boolean(hit?.metricsFromArchive),
          metricsArchivedAt: hit?.metricsArchivedAt || null,
        },
      ],
      ''
    );
  }

  // ==========================================================================
  // Independent YouTube History Modal (SQLite Brotli • 0ms Restore)
  // ==========================================================================

  async function openYtHistoryModal(initialTab = '') {
    const validTabs = ['all', 'expand', 'bulk_list', 'channel_outlier', 'ads_transparency'];
    if (initialTab && validTabs.includes(initialTab)) {
      ytState.historyModalTab = initialTab;
    } else if (!validTabs.includes(ytState.historyModalTab)) {
      ytState.historyModalTab = 'all';
    }
    document.querySelectorAll('#ytHistoryModalTabs .tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.ythtab === ytState.historyModalTab);
    });
    document.getElementById('ytHistoryModal')?.classList.add('open');
    const inp = document.getElementById('inpYtHistorySearch');
    if (inp) inp.value = '';
    await ensureYouTubeHistoryLoaded(true);
    renderYtHistoryModalTable();
    setTimeout(() => inp?.focus(), 40);
  }

  function setYtHistoryTab(tab) {
    ytState.historyModalTab = tab || 'all';
    document.querySelectorAll('#ytHistoryModalTabs .tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.ythtab === ytState.historyModalTab);
    });
    renderYtHistoryModalTable();
  }

  function renderYtHistoryModalTable() {
    const wrap = document.getElementById('ytHistoryModalTableWrap');
    const hint = document.getElementById('ytHistoryFilterCountHint');
    if (!wrap) return;

    const q = stripAccentsYtClient(document.getElementById('inpYtHistorySearch')?.value || '');
    const tab = ytState.historyModalTab;

    const list = (ytState.historyList || []).filter((h) => {
      if (tab !== 'all' && h.mode !== tab) return false;
      if (q && !stripAccentsYtClient(h.queryLabel || '').includes(q)) return false;
      return true;
    });

    if (hint) {
      hint.textContent = q
        ? `Khớp ${fmtNum(list.length)} phiên`
        : `${fmtNum(list.length)} phiên • Bấm vào dòng để mở lại`;
    }

    const colGroupHtml = `
      <colgroup>
        <col style="width:44%" />
        <col style="width:15%" />
        <col style="width:12%" />
        <col style="width:14%" />
        <col style="width:15%" />
      </colgroup>
    `;
    const theadHtml = `
      <thead>
        <tr>
          <th>TỪ KHÓA / KÊNH YOUTUBE</th>
          <th>LOẠI PHIÊN</th>
          <th class="num">SỐ LƯỢNG</th>
          <th>THỜI GIAN</th>
          <th class="num">THAO TÁC</th>
        </tr>
      </thead>
    `;

    if (list.length === 0) {
      wrap.innerHTML = `
        <table class="history-list-table">
          ${colGroupHtml}
          ${theadHtml}
          <tbody>
            <tr style="cursor:default;background:transparent;">
              <td colspan="5" style="padding:115px 16px;text-align:center;color:var(--text-muted);font-size:13px;border-bottom:none;white-space:normal;">Chưa có phiên lịch sử YouTube nào trong kho này.</td>
            </tr>
          </tbody>
        </table>
      `;
      return;
    }

    const modeBadge = (m) =>
      m === 'ads_transparency'
        ? `<span class="tag pt-Blog" style="font-size:11px;">📢 Soi Ads</span>`
        : m === 'channel_outlier'
          ? `<span class="tag pt-Product_SKU" style="font-size:11px;">🕵️ Săn Kênh</span>`
          : m === 'bulk_list'
            ? `<span class="tag pt-Category" style="font-size:11px;">📋 List YT</span>`
            : `<span class="tag tag-cluster" style="font-size:11px;">▶ Mở rộng YT</span>`;

    const trs = list
      .slice(0, 300)
      .map((h) => {
        const isAct =
          (h.mode === 'ads_transparency' && ytState.tab === 'ads_transparency' && ytState.activeAdsHistoryId === h.id) ||
          (h.mode === 'channel_outlier' && ytState.tab === 'channel_outlier' && ytState.activeChannelHistoryId === h.id) ||
          ((h.mode === 'expand' || h.mode === 'bulk_list') && (ytState.tab === 'expand' || ytState.tab === 'bulk_list') && ytState.activeKwHistoryId === h.id);
        const activePill = isAct
          ? '<span class="status-pop-badge on" style="margin-left:6px;">Đang xem</span>'
          : '';
        const adsPlatLbl = h.meta?.platform && h.meta.platform !== 'ALL' ? h.meta.platform : 'Mọi nền tảng';
        const adsRegLbl = h.meta?.region === '2704' ? 'VN' : h.meta?.region === '2840' ? 'US' : h.meta?.region === 'anywhere' ? 'Toàn cầu' : h.meta?.region || 'VN';
        const subMeta =
          h.mode === 'ads_transparency'
            ? `${esc(adsPlatLbl)} • ${esc(adsRegLbl)} • 🎬 ${fmtNum(h.meta?.videoCount || 0)} Video • 🖼 ${fmtNum(h.meta?.imageCount || 0)} Ảnh • Bền nhất ${fmtNum(h.meta?.longestRunningDays || 0)} ngày`
            : h.mode === 'channel_outlier'
              ? `${fmtNum(h.meta?.subscribers || 0)} sub • 🔥 ${fmtNum(h.meta?.outlier2xCount || 0)} outlier (Max ${h.meta?.maxOutlierMultiplier || 0}x)`
              : `Vol Ads: ${fmtNum(h.meta?.totalGoogleVol || 0)} • Est YT: ~${fmtNum(h.meta?.totalEstYtVol || 0)}`;
        const countUnit =
          h.mode === 'ads_transparency' ? 'mẫu QC' : h.mode === 'channel_outlier' ? 'video' : 'từ';
        return `<tr class="${isAct ? 'active-hist-row' : ''}" onclick="restoreYtHistoryUi('${esc(h.id)}')" title="Bấm trực tiếp vào dòng để mở lại phiên này (0 tốn API)">
          <td>
            <div style="font-weight:650;color:var(--text);display:flex;align-items:center;flex-wrap:wrap;row-gap:3px;">
              <span>${esc(h.queryLabel)}</span>
              ${activePill}
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${subMeta}</div>
          </td>
          <td>${modeBadge(h.mode)}</td>
          <td class="num"><b>${fmtNum(h.itemCount)}</b> ${countUnit}</td>
          <td style="font-size:12px;color:var(--text-secondary);white-space:nowrap;">${fmtYtTimeShort(h.createdAt)}</td>
          <td class="num" style="white-space:nowrap;">
            <button type="button" class="btn-sm btn-secondary" onclick="event.stopPropagation();restoreYtHistoryUi('${esc(h.id)}')">Mở lại</button>
            <button type="button" class="mini-icon-btn" style="margin-left:4px;color:var(--err-text);" onclick="deleteYtHistoryUi(event, '${esc(h.id)}')" title="Xóa phiên này">✕</button>
          </td>
        </tr>`;
      })
      .join('');

    wrap.innerHTML = `
      <table class="history-list-table">
        ${colGroupHtml}
        ${theadHtml}
        <tbody>${trs}</tbody>
      </table>
    `;
  }

  async function restoreYtHistoryUi(historyId) {
    try {
      const res = await apiFetch(`/api/youtube/history/${encodeURIComponent(historyId)}`);
      const entry = res.entry;
      if (!entry?.payload) {
        showToast('Phiên lịch sử này không có dữ liệu để khôi phục.', 'error');
        return;
      }
      window.closeModal?.('ytHistoryModal');
      if (entry.mode === 'ads_transparency') {
        const data = entry.payload;
        ytState.adsResult = data;
        ytState.activeAdsHistoryId = entry.id;
        ytState.adsItems = Array.isArray(data.items) ? data.items : [];
        ytState.adsAdvertisers = Array.isArray(data.advertisers) ? data.advertisers : [];
        ytState.adsNextPageToken = data.nextPageToken || '';
        ytState.adsFormatFilter = 'all';
        ytState.adsAdvFilter = 'all';
        ytState.adsPage = 1;
        switchYouTubeTab('ads_transparency', true);
        const q = data.query || entry.meta || {};
        const inp = document.getElementById('inpYtAdsQuery');
        if (inp) inp.value = q.advertiserId || q.text || entry.queryLabel || '';
        const platEl = document.getElementById('selYtAdsPlatform');
        if (platEl) platEl.value = q.platform && q.platform !== 'ALL' ? q.platform : '';
        const fmtEl = document.getElementById('selYtAdsFormat');
        if (fmtEl) fmtEl.value = q.creativeFormat && q.creativeFormat !== 'all' ? q.creativeFormat : '';
        const regEl = document.getElementById('selYtAdsRegion');
        if (regEl && q.region) regEl.value = q.region;
        const hintEl = document.getElementById('ytAdsRunHint');
        if (hintEl) {
          hintEl.textContent = `🕒 Mở lại từ Lịch sử máy (lưu lúc ${fmtYtTimeShort(entry.createdAt)} • 0 tốn lượt SerpApi) • ${fmtNum(ytState.adsItems.length)} mẫu QC`;
        }
      } else if (entry.mode === 'channel_outlier') {
        ytState.channelResult = entry.payload;
        ytState.activeChannelHistoryId = entry.id;
        ytState.channelFilter = 'all';
        ytState.channelPage = 1;
        switchYouTubeTab('channel_outlier', true);
      } else {
        ytState.result = entry.payload;
        ytState.activeKwHistoryId = entry.id;
        ytState.selectedKeywords.clear();
        ytState.intentFilter = 'all';
        ytState.page = 1;
        switchYouTubeTab(entry.mode === 'bulk_list' ? 'bulk_list' : 'expand', true);
      }
      showToast(`🕒 Đã khôi phục phiên "${entry.queryLabel}" tức thì (0 tốn API)!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function deleteYtHistoryUi(event, historyId) {
    event?.stopPropagation();
    try {
      const res = await apiFetch(`/api/youtube/history/${encodeURIComponent(historyId)}`, { method: 'DELETE' });
      if (Array.isArray(res.history)) {
        ytState.historyList = res.history;
        syncYtHistoryBadge();
        renderYtHistoryModalTable();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function clearYtHistoryUi() {
    const tab = ytState.historyModalTab;
    const lbl =
      tab === 'ads_transparency'
        ? 'kho Lịch sử Soi Quảng cáo Đối thủ'
        : tab === 'channel_outlier'
          ? 'kho Lịch sử Săn Kênh Đối thủ'
          : tab === 'bulk_list'
            ? 'kho Lịch sử Kiểm tra List YouTube'
            : tab === 'expand'
              ? 'kho Lịch sử Mở rộng Từ khóa YouTube'
              : 'toàn bộ Lịch sử YouTube';
    if (!confirm(`Xóa vĩnh viễn ${lbl}?`)) return;
    try {
      const res = await apiFetch(`/api/youtube/history?mode=${encodeURIComponent(tab)}`, { method: 'DELETE' });
      ytState.historyList = res.history || [];
      syncYtHistoryBadge();
      renderYtHistoryModalTable();
      showToast(`Đã xóa ${lbl}.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ==========================================================================
  // YouTube Data API v3 Key Setup & Top-10 Competitor Video Modal (w/ Shorts & Engagement)
  // ==========================================================================

  function openYtApiKeyModal(pendingKeyword = '') {
    ytState.activeModalKeyword = pendingKeyword;
    if (state.auth && !state.auth.isAdmin) {
      showToast('Chưa có khóa YouTube Data API v3 khả dụng. Vui lòng báo Quản trị viên (Admin) cấu hình trong Cài đặt API.', 'error');
      return;
    }
    if (typeof window.openSettingsModal === 'function') {
      window.openSettingsModal('youtube');
      return;
    }
    showToast('Vui lòng mở ⚙ Cài đặt API → Tab YouTube để cấu hình khóa.', 'info');
  }

  async function saveYtApiKeyUi(clearKey = false) {
    const inp = document.getElementById('inpYtApiKeyModal');
    const btn = document.getElementById('btnSaveYtApiKey');
    const keyVal = clearKey ? '' : String(inp?.value || '').trim();
    if (!clearKey && !keyVal) {
      showToast('Vui lòng dán mã API Key (AIza...) trước khi lưu.', 'error');
      inp?.focus();
      return;
    }

    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang kiểm tra (1 unit)...';
    }
    try {
      const res = await apiFetch('/api/youtube/save-key', {
        method: 'POST',
        body: { apiKey: keyVal, save: true },
      });
      if (res.providers) updateProviderBadges(res.providers);
      syncYouTubeApiBadgeUi();
      showToast(clearKey ? 'Đã xóa khóa YouTube Data API v3.' : '✅ Khóa YouTube Data API v3 hoạt động tốt và đã được lưu!', 'success');

      if (!clearKey && ytState.activeModalKeyword === '__channel__') {
        ytState.activeModalKeyword = '';
        window.closeModal?.('ytSerpModal');
        await submitYouTubeChannelOutliers(false);
      } else if (!clearKey && ytState.activeModalKeyword) {
        const kw = ytState.activeModalKeyword;
        ytState.activeModalKeyword = '';
        await openYtSerpAuditModal(encodeURIComponent(kw), false);
      } else {
        window.closeModal?.('ytSerpModal');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function openYtSerpAuditModal(encKw, forceBypassCache = false) {
    const kw = decodeURIComponent(encKw || '').trim();
    if (!kw) return;

    const ytInfo = state.providers?.youtube || {};
    const cachedClient = !forceBypassCache ? ytState.serpByKeyword.get(kw) : null;
    if (!ytInfo.configured && !cachedClient) {
      openYtApiKeyModal(kw);
      return;
    }

    const titleEl = document.getElementById('ytSerpModalTitle');
    const subEl = document.getElementById('ytSerpModalSub');
    const bodyEl = document.getElementById('ytSerpModalBody');

    if (titleEl) titleEl.textContent = `🎬 Top 10 Video YouTube VN: "${kw}"`;
    if (subEl) subEl.textContent = 'Đang truy vấn YouTube Data API v3 (Views, Shorts/Dài, Views/Sub, Tương tác & Tags ẩn)...';
    if (bodyEl) {
      bodyEl.innerHTML = `<div class="empty-state" style="padding:36px;">⏳ Đang quét Top 10 video đối thủ cho từ khóa <b>"${esc(kw)}"</b>...</div>`;
    }
    document.getElementById('ytSerpModal')?.classList.add('open');

    const rowItem = (ytState.result?.items || []).find((it) => it.keyword === kw) || {};

    try {
      let serp = cachedClient;
      if (!serp) {
        const serpRes = await apiFetch('/api/youtube/serp', {
          method: 'POST',
          body: {
            keyword: kw,
            googleAdsVol: rowItem.avgMonthlySearches ?? null,
            ytSuggestRank: rowItem.ytSuggestRank ?? null,
            ytSuggestSource: rowItem.ytSuggestSource || 'none',
            bypassCache: Boolean(forceBypassCache),
          },
        });
        if (serpRes.providers) updateProviderBadges(serpRes.providers);
        serp = serpRes.serp;
      }

      ytState.serpByKeyword.set(kw, serp);

      if (ytState.result?.items) {
        const hit = ytState.result.items.find((it) => it.keyword === kw);
        if (hit) {
          hit.ytSerp = {
            summary: serp.summary,
            topTags: (serp.topTags || []).slice(0, 8),
            checkedAt: serp.checkedAt,
          };
          hit.ytOpportunityScore = serp.summary?.opportunityScore ?? hit.ytOpportunityScore;
          renderYouTubeTable();
          persistActiveYtHistoryUpdate();
        }
      }

      const s = serp.summary || {};
      const showInf = Boolean(state.showInferred);
      const shortsCnt = s.shortsCount ?? (serp.topVideos || []).filter((v) => v.isShort || (v.durationSec > 0 && v.durationSec <= 60)).length;
      const longCnt = (s.videoCount || (serp.topVideos || []).length) - shortsCnt;

      if (subEl) {
        subEl.innerHTML = `Top ${s.videoCount || 0} video (🎬 ${longCnt} Dài • 📱 ${shortsCnt} Shorts) • ${serp.fromCache ? '⚡ Từ đệm 7 ngày (0 units)' : '🔴 Vừa quét YouTube Data API v3 (102 units)'} • <a href="javascript:void(0)" onclick="openYtSerpAuditModal('${encodeURIComponent(kw)}', true)">↻ Quét mới lại</a>`;
      }

      const tagsList = serp.topTags || [];
      const tagsPlain = tagsList.map((t) => t.tag).join(', ');
      const tagsHtml =
        tagsList.length > 0
          ? `<div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:var(--bg-panel);margin-bottom:12px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span style="font-size:12.5px;font-weight:700;color:var(--text);">🏷 Bộ Tags ẩn đối thủ dùng nhiều nhất (${tagsList.length} tags • GỐC API)</span>
                <button type="button" class="btn-sm btn-secondary" onclick="copyYtTagsText('${encodeURIComponent(tagsPlain)}')">📋 Copy toàn bộ Tags</button>
              </div>
              <div class="yt-tags-strip">
                ${tagsList.map((t) => `<span class="yt-tag-chip">${esc(t.tag)} <b>×${t.count}</b></span>`).join('')}
              </div>
            </div>`
          : '';

      const vidsHtml = (serp.topVideos || [])
        .map((v) => {
          const isShort = Boolean(v.isShort || (v.durationSec > 0 && v.durationSec <= 60));
          const isOutlier = v.outlierRatio != null && v.outlierRatio >= 3 && v.views >= 3000;
          const suspect = detectSuspectedPaidVideo(v);
          const likePct = suspect.likePct;
          const cmtPct = suspect.cmtPct;
          const suspectBadge =
            showInf && suspect.suspected
              ? `<span class="yt-paid-suspect-badge" data-tip="${esc(suspect.reasonTip)}">📢 Nghi Ads</span>`
              : '';

          return `<tr>
            <td style="width:32px;color:var(--text-muted);font-weight:700;">#${v.rank}</td>
            <td>
              <div style="display:flex;gap:10px;align-items:flex-start;">
                <a href="${esc(v.url)}" target="_blank" rel="noopener">
                  <img class="yt-thumb-img" src="${esc(v.thumbnail)}" alt="" loading="lazy" />
                </a>
                <div style="min-width:0;">
                  <a href="${esc(v.url)}" target="_blank" rel="noopener" style="font-weight:650;font-size:12.8px;color:var(--text);text-decoration:none;display:block;line-height:1.35;">${esc(v.title)}</a>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.3px;color:var(--text-secondary);margin-top:3px;">
                    <span class="yt-format-badge ${isShort ? 'is-short' : 'is-long'}">${isShort ? '📱 Shorts' : '🎬 Dài'}</span>
                    ${suspectBadge}
                    <b>${esc(v.channelTitle)}</b>
                    <span>• ${fmtNum(v.channelSubs)} sub • ⏱ ${fmtYtDuration(v.durationSec)} • ${fmtYtAge(v.ageDays)}</span>
                    ${v.exactTitleMatch ? '• <span style="color:var(--ok-text);font-weight:600;">Khớp tiêu đề</span>' : ''}
                    <button type="button" class="mini-icon-btn" style="height:20px;padding:0 6px;font-size:10.5px;" onclick="openInAppAdsTransparency('${encodeURIComponent(v.channelTitle || '')}')" data-tip="Chuyển sang Tab 5 để kéo trực tiếp danh sách mẫu quảng cáo của kênh đối thủ này ngay trong công cụ (qua SerpApi)">📢 Soi Ads</button>
                  </div>
                </div>
              </div>
            </td>
            <td class="num"><b>${fmtNum(v.views)}</b></td>
            <td class="num"><b style="color:var(--primary)">${fmtNum(v.viewsPerDay)}</b><div style="font-size:10.5px;color:var(--text-muted);">views/ngày</div></td>
            <td class="num">${v.outlierRatio != null ? (isOutlier ? `<span class="yt-outlier-badge" title="Video kênh nhỏ nhưng vượt gấp ${v.outlierRatio} lần lượng Sub — tín hiệu chủ đề rất dễ ăn đề xuất!">${v.outlierRatio}x 🔥</span>` : `<span>${v.outlierRatio}x</span>`) : '—'}</td>
            <td class="num" style="white-space:nowrap;">
              <div style="font-size:11.8px;">👍 <b>${likePct}%</b></div>
              <div style="font-size:10.8px;color:var(--text-muted);">💬 ${cmtPct}% (${fmtNum(v.comments || 0)})</div>
            </td>
          </tr>`;
        })
        .join('');

      if (bodyEl) {
        bodyEl.innerHTML = `
          <div class="yt-serp-kpi-grid">
            <div class="analytics-kpi-card" style="padding:10px 12px;">
              <div class="analytics-kpi-top"><span>Views TB &amp; Định dạng</span><span class="prov-badge prov-raw">GỐC</span></div>
              <div class="analytics-kpi-num" style="font-size:18px;color:var(--primary);">${fmtNum(s.avgViews)}</div>
              <div class="analytics-kpi-sub">🎬 Dài: <b>${longCnt}</b> • 📱 Shorts: <b>${shortsCnt}</b></div>
            </div>
            <div class="analytics-kpi-card" style="padding:10px 12px;">
              <div class="analytics-kpi-top"><span>Tốc độ Views/ngày</span><span class="prov-badge prov-raw">GỐC</span></div>
              <div class="analytics-kpi-num" style="font-size:18px;color:var(--ok-text);">${fmtNum(s.medianViewsPerDay)}</div>
              <div class="analytics-kpi-sub">👍 ${s.avgLikeRatePct ?? '-'}% Like • 💬 ${s.avgCommentRatePct ?? '-'}% Cmt</div>
            </div>
            <div class="analytics-kpi-card" style="padding:10px 12px;">
              <div class="analytics-kpi-top"><span>Sub TB Đối thủ</span><span class="prov-badge prov-raw">GỐC</span></div>
              <div class="analytics-kpi-num" style="font-size:18px;">${fmtNum(s.medianChannelSubs)}</div>
              <div class="analytics-kpi-sub">Max Views/Sub: <b style="color:var(--ok-text)">${s.maxOutlierRatio || 0}x</b> (${s.outlierVideoCount || 0} video)</div>
            </div>
            <div class="analytics-kpi-card" style="padding:10px 12px;">
              <div class="analytics-kpi-top"><span>${showInf ? 'Cơ hội / Cạnh tranh' : 'Khớp Tiêu đề'}</span><span class="prov-badge ${showInf ? 'prov-inferred' : 'prov-raw'}">${showInf ? 'TỰ SUY' : 'GỐC'}</span></div>
              <div class="analytics-kpi-num" style="font-size:18px;color:${(s.opportunityScore || 0) >= 60 ? 'var(--ok-text)' : 'var(--warn-text)'};">${showInf ? `${s.opportunityScore ?? '-'} / 100` : `${s.exactTitleMatchPct || 0}%`}</div>
              <div class="analytics-kpi-sub">${showInf ? `${esc(s.verdictLabel || '')} • Khó: <b>${s.competitionScore}/100</b>` : 'Tỷ lệ video Top 10 chứa chính xác từ khóa'}</div>
            </div>
          </div>

          ${tagsHtml}

          <div style="border:1px solid var(--border);border-radius:9px;overflow:hidden;">
            <table>
              <thead>
                <tr>
                  <th style="width:36px">#</th>
                  <th>Top 10 Video YouTube Việt Nam</th>
                  <th class="num">Lượt xem</th>
                  <th class="num">Tốc độ</th>
                  <th class="num" data-tip="Tỷ lệ Lượt xem Video ÷ Số Subscribe Kênh. Nếu ≥ 3x chứng tỏ kênh nhỏ vẫn kéo được nhiều view!">Views / Sub</th>
                  <th class="num" data-tip="Tỷ lệ tương tác thực tế của người xem: Like/Views (%) và Comment/Views (%)">Tương tác</th>
                </tr>
              </thead>
              <tbody>${vidsHtml}</tbody>
            </table>
          </div>
        `;
      }
    } catch (err) {
      if (String(err.message || '').includes('YOUTUBE_API_KEY')) {
        openYtApiKeyModal(kw);
        return;
      }
      if (bodyEl) {
        bodyEl.innerHTML = `<div class="empty-state" style="color:var(--err-text);">⚠️ ${esc(err.message)}</div>`;
      }
    }
  }

  function copyYtAdsVideoUrl(encUrl) {
    const url = decodeURIComponent(encUrl || '').trim();
    if (!url) return;
    copyTextToClipboard(url).then(() => showToast('📋 Đã copy link Video YouTube chạy Ads!', 'success'));
  }

  function copyYtTagsText(encTags) {
    const txt = decodeURIComponent(encTags || '');
    if (!txt) return;
    copyTextToClipboard(txt).then(() => showToast('📋 Đã copy toàn bộ bộ Tags để dán vào YouTube Studio!', 'success'));
  }

  // ==========================================================================
  // Raw Unformatted Exports (Google Sheets, .xlsx, .csv) — Keywords & Outliers
  // ==========================================================================

  function buildYouTubeExportPayload() {
    if (ytState.tab === 'ads_transparency') {
      const rows = ytState.adsFilteredRows?.length ? ytState.adsFilteredRows : ytState.adsItems || [];
      if (rows.length === 0) return null;
      const q = ytState.adsResult?.query || {};
      const headers = [
        '#',
        'Nhà Quảng Cáo (GỐC Google)',
        'Advertiser ID',
        'Creative ID',
        'Định dạng',
        'Tên miền đích',
        'Ngày bắt đầu chạy',
        'Ngày hiển thị gần nhất',
        'Số ngày chạy',
        'Ảnh xem trước',
      ];
      const dataRows = rows.map((it, idx) => [
        idx + 1,
        it.advertiser || '',
        it.advertiserId || '',
        it.creativeId || '',
        it.format || '',
        it.targetDomain || '',
        it.firstShownDate || '',
        it.lastShownDate || '',
        Number(it.totalDaysShown || 1),
        it.image || '',
      ]);
      return {
        reportTitle: 'Google Ads Transparency',
        headers,
        dataRows,
        rows2D: [headers, ...dataRows],
        fileSlug: `Google-Ads-Transparency-${buildAsciiFileSlug(q.text || q.advertiserId || 'ads')}`,
        metaRows: [
          ['Nguồn dữ liệu', 'Google Ads Transparency Center (qua SerpApi)'],
          ['Truy vấn', q.text || q.advertiserId || ''],
          ['Nền tảng / Khu vực', `${q.platform || 'ALL'} • ${q.region || '2704'}`],
          ['Tổng mẫu đã tải', rows.length],
        ],
      };
    }

    if (ytState.tab === 'my_channel') {
      const rep = ytState.ownReport;
      if (!rep) return null;
      const chTitle = rep.channel?.title || 'My-Channel';
      const sub = ytState.ownSubView || 'search_terms';
      const baseMeta = [
        ['Kênh YouTube', `${chTitle} (${rep.channel?.customUrl || rep.channel?.channelId || ''})`],
        ['Kỳ dữ liệu', `${rep.range?.startDate || ''} -> ${rep.range?.endDate || ''}`],
        ['Tổng Views', rep.summary?.views || 0],
        ['Tổng Giờ xem', rep.summary?.watchHours || 0],
        ['Tỷ lệ Giữ chân TB (%)', rep.summary?.averageViewPercentage || 0],
      ];

      if (sub === 'videos') {
        const rows = ytState.ownFilteredRows?.length ? ytState.ownFilteredRows : rep.topVideos || [];
        if (rows.length === 0) return null;
        const headers = [
          '#',
          'Tiêu đề Video',
          'Định dạng',
          'Thời lượng (giây)',
          'Views trong kỳ',
          'Tỷ trọng Views (%)',
          'Giờ xem',
          'Tỷ lệ Giữ chân TB (%)',
          'Thời gian xem TB (giây)',
          'Subscribers mới',
          'Views từ YT Search',
          'Likes',
          'Comments',
          'Shares',
          'URL Video',
        ];
        const dataRows = rows.map((v, i) => [
          i + 1,
          v.title || '',
          v.isShort ? 'Shorts' : 'Video Dài',
          Number(v.durationSec || 0),
          Number(v.views || 0),
          Number(v.viewsSharePct || 0),
          Number(v.watchHours || 0),
          Number(v.averageViewPercentage || 0),
          Number(v.averageViewDuration || 0),
          Number(v.subscribersGained || 0),
          v.searchViews != null ? Number(v.searchViews) : '',
          Number(v.likes || 0),
          Number(v.comments || 0),
          Number(v.shares || 0),
          v.url || '',
        ]);
        return {
          reportTitle: 'Top Video Kenh YT',
          headers,
          dataRows,
          rows2D: [headers, ...dataRows],
          fileSlug: `YouTube-MyChannel-Videos-${buildAsciiFileSlug(chTitle)}`,
          metaRows: baseMeta,
        };
      }

      if (sub === 'traffic_sources') {
        const rows = ytState.ownFilteredRows?.length ? ytState.ownFilteredRows : rep.trafficSources || [];
        if (rows.length === 0) return null;
        const headers = ['#', 'Nguồn Traffic', 'Mã API', 'Views', 'Tỷ trọng (%)', 'Giờ xem', 'Phút xem TB / View'];
        const dataRows = rows.map((s, i) => [
          i + 1,
          s.label || '',
          s.code || '',
          Number(s.views || 0),
          Number(s.sharePct || 0),
          Number(s.watchHours || 0),
          Number(s.avgMinutesPerView || 0),
        ]);
        return {
          reportTitle: 'Nguon Traffic Kenh YT',
          headers,
          dataRows,
          rows2D: [headers, ...dataRows],
          fileSlug: `YouTube-MyChannel-Traffic-${buildAsciiFileSlug(chTitle)}`,
          metaRows: baseMeta,
        };
      }

      if (sub === 'content_gap') {
        const rows = ytState.ownFilteredRows?.length ? ytState.ownFilteredRows : computeYtOwnContentGapRows();
        if (rows.length === 0) return null;
        const headers = ['#', 'Từ khóa YouTube', 'Trạng thái Kênh', 'Views Search trên Kênh', 'Video khớp', 'Vol Google (Ads)', 'Điểm Nhu cầu'];
        const dataRows = rows.map((g, i) => [
          i + 1,
          g.keyword || '',
          g.isCovered ? 'Đã phủ' : 'Chưa làm video',
          Number(g.ownSearchViews || 0),
          g.matchedVideoTitle || '',
          g.avgMonthlySearches != null ? Number(g.avgMonthlySearches) : '',
          Number(g.ytDemandScore || 0),
        ]);
        return {
          reportTitle: 'YouTube Content Gap',
          headers,
          dataRows,
          rows2D: [headers, ...dataRows],
          fileSlug: `YouTube-ContentGap-${buildAsciiFileSlug(chTitle)}`,
          metaRows: baseMeta,
        };
      }

      const rows = ytState.ownFilteredRows?.length ? ytState.ownFilteredRows : rep.searchTerms || [];
      if (rows.length === 0) return null;
      const headers = [
        '#',
        'Từ khóa YouTube Search (GỐC API)',
        'Views từ YT Search',
        'Tỷ trọng Search (%)',
        'Giờ xem',
        'Số Video kéo view',
        'Video chính',
        'URL Video chính',
        'Volume Google Search (Ads)',
      ];
      const dataRows = rows.map((t, i) => [
        i + 1,
        t.keyword || '',
        Number(t.views || 0),
        Number(t.viewsSharePct || 0),
        Number(t.watchHours || 0),
        Number(t.videoCount || 1),
        t.topVideoTitle || '',
        t.topVideoUrl || '',
        t.avgMonthlySearches != null ? Number(t.avgMonthlySearches) : '',
      ]);
      return {
        reportTitle: 'Tu khoa YT Search Kenh',
        headers,
        dataRows,
        rows2D: [headers, ...dataRows],
        fileSlug: `YouTube-MyChannel-SearchTerms-${buildAsciiFileSlug(chTitle)}`,
        metaRows: baseMeta,
      };
    }

    if (ytState.tab === 'channel_outlier') {
      const rows = ytState.channelFilteredRows?.length ? ytState.channelFilteredRows : ytState.channelResult?.videos || [];
      if (rows.length === 0) return null;
      const ch = ytState.channelResult?.channel || {};
      const showInf = Boolean(state.showInferred);
      const headers = [
        '#',
        'Tiêu đề Video',
        'Định dạng',
        'Thời lượng (giây)',
        'Lượt xem',
        'Hệ số Nổ View (Outlier x)',
        'Views / Ngày',
        'Views / Sub',
        'Likes',
        'Like Rate (%)',
        'Comments',
        'Comment Rate (%)',
        ...(showInf ? ['[Tự suy] Tín hiệu Ads'] : []),
        'Ngày đăng',
        'URL Video',
        'Tags',
      ];
      const dataRows = rows.map((v, idx) => [
        idx + 1,
        v.title || '',
        v.isShort ? 'Shorts' : 'Video Dài',
        Number(v.durationSec || 0),
        Number(v.views || 0),
        Number(v.outlierMultiplier || 0),
        Number(v.viewsPerDay || 0),
        v.viewsPerSub != null ? Number(v.viewsPerSub) : '',
        Number(v.likes || 0),
        Number(v.likeRatePct || 0),
        Number(v.comments || 0),
        Number(v.commentRatePct || 0),
        ...(showInf ? [detectSuspectedPaidVideo(v).suspected ? 'Nghi Ads / Tương tác thấp' : 'Tự nhiên'] : []),
        v.publishedAt ? v.publishedAt.slice(0, 10) : '',
        v.url || '',
        (v.tags || []).join(', '),
      ]);
      return {
        reportTitle: `Outlier ${ch.title || 'YouTube'}`.slice(0, 31),
        headers,
        dataRows,
        rows2D: [headers, ...dataRows],
        fileSlug: `YouTube-Outlier-${buildAsciiFileSlug(ch.title || 'channel')}`,
        metaRows: [
          ['Kênh YouTube', `${ch.title || ''} (${ch.customUrl || ch.id || ''})`],
          ['Subscribers', ch.subscribers || 0],
          ['Video phân tích', rows.length],
        ],
      };
    }

    const rows = ytState.filteredRows?.length ? ytState.filteredRows : ytState.result?.items || [];
    if (rows.length === 0) return null;
    const showInf = Boolean(state.showInferred);

    const headers = [
      '#',
      'Từ khóa YouTube',
      'Gợi ý YouTube VN',
      'Volume Google Search (Ads)',
      'Biến động 3 Tháng (%)',
      ...(showInf
        ? ['[Tự suy] Est. YT Search Vol', '[Tự suy] Ý định Video', '[Tự suy] Điểm Nhu cầu (0-100)']
        : []),
      'Top 10 Views/ngày (API v3)',
      'Shorts trong Top 10',
      'Max Views/Sub (API v3)',
      ...(showInf ? ['[Tự suy] Điểm Cơ hội YT (0-100)'] : []),
    ];

    const dataRows = rows.map((it, idx) => [
      idx + 1,
      it.keyword || '',
      it.ytSuggestRank != null ? `Top #${it.ytSuggestRank}` : it.ytSuggestSource === 'video_modifier' ? 'Gợi ý Video' : it.ytSuggestSource === 'alphabet' ? 'Mở rộng A-Z' : it.isSeed ? 'Từ gốc' : '',
      it.avgMonthlySearches != null ? Number(it.avgMonthlySearches) : '',
      it.threeMonthChangeInf ? '+∞' : it.threeMonthChangePct != null ? Math.round(Number(it.threeMonthChangePct)) : '',
      ...(showInf
        ? [
            it.estYtMonthlySearches != null ? Number(it.estYtMonthlySearches) : it.isYtNativeOnly ? 'YT-Native' : '',
            it.videoIntentLabel || '',
            Number(it.ytDemandScore || 0),
          ]
        : []),
      it.ytSerp?.summary?.medianViewsPerDay ?? '',
      it.ytSerp?.summary?.shortsCount ?? '',
      it.ytSerp?.summary?.maxOutlierRatio ?? '',
      ...(showInf ? [it.ytSerp?.summary?.opportunityScore ?? ''] : []),
    ]);

    return {
      reportTitle: 'Tu khoa YouTube VN',
      headers,
      dataRows,
      rows2D: [headers, ...dataRows],
      fileSlug: `YouTube-Keywords-${buildAsciiFileSlug(rows[0]?.keyword || 'youtube')}`,
      metaRows: [
        ['Nguồn dữ liệu GỐC', 'YouTube Autocomplete VN (ds=yt) + Google Ads API v26 + YouTube Data API v3'],
        ['Chỉ số [Tự suy]', 'Est. YT Vol = Google Ads Vol x K_intent x K_suggest (tham khảo)'],
        ['Tổng số từ khóa', dataRows.length],
      ],
    };
  }

  async function copyYouTubeForGoogleSheets() {
    const exp = buildYouTubeExportPayload();
    if (!exp) {
      showToast('Chưa có dữ liệu YouTube để sao chép.', 'error');
      return;
    }
    await (copyRows2DForGoogleSheets
      ? copyRows2DForGoogleSheets(exp.rows2D)
      : copyTextToClipboard(exp.rows2D.map((r) => r.join('\t')).join('\r\n')));
    showToast(`📋 Đã copy ${fmtNum(exp.dataRows.length)} dòng YouTube — Sang Google Sheets bấm Ctrl + V để dán ngay!`, 'success');
  }

  async function exportYouTubeExcel() {
    const exp = buildYouTubeExportPayload();
    if (!exp) {
      showToast('Chưa có dữ liệu YouTube để xuất Excel.', 'error');
      return;
    }
    const fileName = `${exp.fileSlug}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: 'url_list',
        reportTitle: exp.reportTitle,
        headers: exp.headers,
        rows2D: exp.dataRows,
        metaRows: exp.metaRows,
      }),
    });
    if (!resp.ok) throw new Error(`Lỗi xuất Excel YouTube (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`Đã xuất ${fmtNum(exp.dataRows.length)} dòng YouTube ra file Excel dữ liệu thô (.xlsx)!`, 'success');
  }

  function exportYouTubeCsv() {
    const exp = buildYouTubeExportPayload();
    if (!exp) {
      showToast('Chưa có dữ liệu YouTube để xuất CSV.', 'error');
      return;
    }
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = exp.rows2D.map((r) => r.map(escCsv).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${exp.fileSlug}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast(`Đã xuất ${fmtNum(exp.dataRows.length)} dòng YouTube ra file CSV thuần!`, 'success');
  }

  function onProvidersUpdatedYouTube() {
    if (state.workspaceMode === 'youtube' || state.workspaceMode === 'ads_transparency') {
      syncYouTubeApiBadgeUi();
      if (ytState.tab === 'my_channel') syncYtOwnControlsUi();
      if (ytState.tab === 'ads_transparency') syncYtAdsControlsUi();
    }
  }

  function onInferredToggleYouTube() {
    if (state.workspaceMode === 'youtube' || state.workspaceMode === 'ads_transparency') {
      renderYouTubeEverything();
    }
  }

  Object.assign(window, {
    enterYouTubeWorkspace,
    enterAdsTransparencyWorkspace,
    switchYouTubeTab,
    toggleYtFormulaDrawer,
    updateYtBulkCount,
    clearYtBulkInput,
    onYtBulkFileSelected,
    submitYouTubeDiscover,
    submitYouTubeChannelOutliers,
    connectYouTubeAnalyticsOAuth,
    onYtOwnChannelChange,
    onYtOwnDatePresetChange,
    syncYtOwnAccountsUi,
    disconnectYtOwnAccountUi,
    runYouTubeOwnChannelAnalysis,
    setYtOwnSubView,
    toggleYtOwnTrendCollapse,
    hoverYtOwnChartDay,
    openYtOwnVideoTermsModal,
    setYtIntentFilter,
    onYtFilterChange,
    setYtSort,
    goToYtPage,
    changeYtPageSize,
    toggleYtKwSelect,
    toggleYtSelectAllPage,
    clearYtSelection,
    runBatchYouTubeSerpAudit,
    stopBatchYouTubeSerpAudit,
    copySelectedYtKeywords,
    pushSelectedYtToCheckRank,
    saveSelectedYtToProject,
    expandKeywordFromYtTitle,
    copyYtSingleKeyword,
    pushYtKeywordToCheckRank,
    pushYtKeywordToProject,
    openYtHistoryModal,
    setYtHistoryTab,
    renderYtHistoryModalTable,
    restoreYtHistoryUi,
    deleteYtHistoryUi,
    clearYtHistoryUi,
    openYtApiKeyModal,
    saveYtApiKeyUi,
    openYtSerpAuditModal,
    openInAppAdsTransparency,
    pickYtAdsSuggestedQuery,
    submitYtAdsTransparencySearch,
    drillDownYtAdsAdvertiser,
    setYtAdsAdvertiserFilter,
    openYtAdsCreativeDetailModal,
    scanChannelFromYtVideoUrl,
    copyYtAdsVideoUrl,
    copyYtTagsText,
    copyYouTubeForGoogleSheets,
    exportYouTubeExcel,
    exportYouTubeCsv,
    onProvidersUpdatedYouTube,
    onInferredToggleYouTube,
  });
})();

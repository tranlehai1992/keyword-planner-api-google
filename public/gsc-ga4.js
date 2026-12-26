/* global document, window, fetch, Blob, URL, confirm, prompt */

(function initGscAndGa4Workspaces() {
  const core = window.__kpCore;
  if (!core) return;

  const {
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
  } = core;

  const gscState = {
    selectedSiteCombo: window.localStorage?.getItem('kp_gsc_site') || '',
    report: null,
    subView: 'queries', // 'queries' | 'pages' | 'url_list' | 'cannibal'
    lastOverviewSubView: 'queries',
    lens: 'all', // 'all' | 'quickWins' | 'lowCtr' | 'cannibalized' | 'declining' | 'growing' | 'volumeGap'
    pageUrlFilter: '',
    searchQuery: '',
    sortBy: 'clicks',
    sortDir: 'desc',
    page: 1,
    pageSize: 50,
    selectedQueries: new Set(),
    filteredRows: [],
    currentPageRows: [],
    chartCollapsed: window.localStorage?.getItem('kp_gsc_chart_collapsed') === '1',
    sessionLru: new Map(),
    pageSpecificQueriesMap: new Map(),
    pageSpecificLoadingKey: '',
    instantSeedQueries: [],
    _clientLookupRef: null,
    _clientLookupMap: null,
  };

  function calcGscOrganicShare(impressions, avgMonthlySearches, periodDays = 28) {
    if (typeof computeOrganicImprShareClient === 'function') {
      return computeOrganicImprShareClient(impressions, avgMonthlySearches, periodDays);
    }
    if (impressions == null || avgMonthlySearches == null) return null;
    const imp = Number(impressions);
    const vol = Number(avgMonthlySearches);
    if (!Number.isFinite(imp) || imp < 0 || !Number.isFinite(vol) || vol <= 0) return null;
    if (imp === 0) return 0;
    const days = Math.max(1, Number(periodDays) || 28);
    const est = vol * (days / 30.4375);
    if (est <= 0) return null;
    const rawPct = (imp / est) * 100;
    if (rawPct >= 100) return 100;
    if (rawPct > 0 && rawPct < 0.1) return 0.1;
    return Math.round(rawPct * 10) / 10;
  }

  function resolveGscQueryOrganicShare(qObj, repObj = gscState.report) {
    if (!qObj) return null;
    if (qObj.organicSharePct !== null && qObj.organicSharePct !== undefined) {
      return Number(qObj.organicSharePct);
    }
    const days = Math.max(1, Number(repObj?.ranges?.durationDays || repObj?.ranges?.days || 28));
    return calcGscOrganicShare(qObj.impressions, qObj.avgMonthlySearches, days);
  }

  function lookupLiveClientGscQuery(kwLower, domainHint = '') {
    const rep = gscState.report;
    if (!rep || !Array.isArray(rep.queries) || rep.queries.length === 0) return null;
    const cleanHint = String(domainHint || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/\/.*$/, '');
    const repDom = String(rep.cleanDomain || rep.siteUrl || '').toLowerCase();
    if (cleanHint && repDom && !repDom.includes(cleanHint)) return null;

    if (gscState._clientLookupRef !== rep.queries || !gscState._clientLookupMap) {
      const m = new Map();
      for (const q of rep.queries) {
        const k = String(q?.keyword || '').trim().toLowerCase();
        if (k && !m.has(k)) m.set(k, q);
      }
      gscState._clientLookupRef = rep.queries;
      gscState._clientLookupMap = m;
    }
    const hit = gscState._clientLookupMap.get(kwLower);
    if (!hit) return null;
    return {
      clicks: Number(hit.clicks || 0),
      impressions: Number(hit.impressions || 0),
      ctr: Number(hit.ctr || 0),
      position: Number(hit.position || 0),
      topPage: hit.topPage || '',
      domain: rep.cleanDomain || '',
      days: Math.max(1, Number(rep.ranges?.durationDays || rep.ranges?.days || 28)),
    };
  }

  function cleanGscUrlClient(rawUrl = '') {
    let s = String(rawUrl || '').trim();
    if (!s) return '';
    try {
      if (/%[0-9a-fA-F]{2}/.test(s) && !/^https?:\/\//i.test(s) && !s.startsWith('/')) {
        s = decodeURIComponent(s);
      }
    } catch {}
    const cleaned = cleanSerpTrackingUrl(s);
    const hashIdx = cleaned.indexOf('#');
    return hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned;
  }

  function normalizeGscUrlCompareKey(rawUrl = '') {
    const cleaned = cleanGscUrlClient(rawUrl);
    if (!cleaned) return '';
    let pathAndQuery = cleaned;
    if (/^https?:\/\//i.test(cleaned)) {
      try {
        const u = new URL(cleaned);
        const host = u.hostname.replace(/^www\./i, '').toLowerCase();
        let p = u.pathname || '/';
        try {
          p = decodeURIComponent(p);
        } catch {}
        if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
        return `${host}${p}${u.search || ''}`.toLowerCase();
      } catch {
        pathAndQuery = cleaned.replace(/^https?:\/\/(www\.)?/i, '');
      }
    }
    try {
      pathAndQuery = decodeURIComponent(pathAndQuery);
    } catch {}
    if (pathAndQuery.length > 1 && pathAndQuery.endsWith('/')) {
      pathAndQuery = pathAndQuery.slice(0, -1);
    }
    return pathAndQuery.toLowerCase();
  }

  function normalizeGscPathOnlyKey(rawUrl = '') {
    const cleaned = cleanGscUrlClient(rawUrl);
    if (!cleaned) return '';
    let p = cleaned;
    if (/^https?:\/\//i.test(cleaned)) {
      try {
        const u = new URL(cleaned);
        p = `${u.pathname || '/'}${u.search || ''}`;
      } catch {
        p = cleaned.replace(/^https?:\/\/[^/]+/i, '') || '/';
      }
    }
    if (!p.startsWith('/')) p = `/${p}`;
    try {
      p = decodeURIComponent(p);
    } catch {}
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
    return p.toLowerCase();
  }

  const ga4State = {
    selectedPropCombo: window.localStorage?.getItem('kp_ga4_prop') || '',
    linkedGscCombo: window.localStorage?.getItem('kp_ga4_linked_gsc') || '',
    daysPreset: window.localStorage?.getItem('kp_ga4_days_preset') || '28',
    report: null,
    subView:
      window.localStorage?.getItem('kp_ga4_subview') && window.localStorage.getItem('kp_ga4_subview') !== 'url_list'
        ? window.localStorage.getItem('kp_ga4_subview')
        : 'kpi_summary',
    lastOverviewSubView:
      window.localStorage?.getItem('kp_ga4_subview') && window.localStorage.getItem('kp_ga4_subview') !== 'url_list'
        ? window.localStorage.getItem('kp_ga4_subview')
        : 'kpi_summary',
    sourceFilter: 'all', // 'all' | 'referral' | 'organic' | 'google_organic' | 'direct'
    lens: 'all', // 'all' | 'converting' | 'lowEngagement' | 'decay' | 'growing'
    searchQuery: '',
    sortBy: 'sessions',
    sortDir: 'desc',
    page: 1,
    pageSize: 50,
    selectedTerms: new Set(),
    filteredRows: [],
    currentPageRows: [],
    chartCollapsed: window.localStorage?.getItem('kp_ga4_chart_collapsed') === '1',
    customColsByDataset: (() => {
      try {
        const raw = window.localStorage?.getItem('kp_ga4_cols_v1');
        return raw ? JSON.parse(raw) || {} : {};
      } catch {
        return {};
      }
    })(),
    customViews: (() => {
      try {
        const raw = window.localStorage?.getItem('kp_ga4_custom_views_v1');
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    })(),
    mainTab: ['custom_explorer', 'full_funnel'].includes(window.localStorage?.getItem('kp_ga4_main_tab'))
      ? window.localStorage.getItem('kp_ga4_main_tab')
      : 'standard',
    savedReports: Array.isArray(state.ga4SavedReports) ? state.ga4SavedReports : [],
    savedReportsLoaded: Array.isArray(state.ga4SavedReports),
    funnel: {
      report: null,
      gscSiteCombo: window.localStorage?.getItem('kp_ga4_linked_gsc') || '',
      lens: 'all', // 'all' | 'url_list' | 'site_search' | 'money_wins' | 'traffic_leaks' | 'tracking_gaps'
      lastOverviewLens: 'all',
      quickSearch: '',
      sortBy: 'gscClicks',
      sortDir: 'desc',
      page: 1,
      pageSize: 50,
      filteredRows: [],
      aiAudit: null,
      aiAuditCollapsed: false,
      sessionLru: new Map(),
    },
    explorer: {
      activeSavedId: '',
      activeTitle: 'Bảng báo cáo tùy chỉnh',
      activePropBound: '',
      dimensions: ['landingPage', 'sessionSourceMedium'],
      metrics: ['sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions'],
      filters: [],
      channelScope: 'all',
      rowLimit: 1000,
      builderCollapsed: false,
      metadataByProp: {},
      sessionLru: new Map(),
      report: null,
      quickSearch: '',
      sortBy: '',
      sortDir: 'desc',
      page: 1,
      pageSize: 50,
      filteredRows: [],
      compatNotice: '',
    },
  };

  const snapshotState = {
    list: Array.isArray(state.analyticsSnapshots) ? state.analyticsSnapshots : [],
    loaded: Array.isArray(state.analyticsSnapshots),
    modalTab: 'all', // 'all' | 'gsc' | 'ga4' | 'full_funnel'
    restoredByService: {
      gsc: null,
      ga4: null,
      full_funnel: null,
    },
    compareByService: {
      gsc: null,
      ga4: null,
      full_funnel: null,
    },
  };

  // Dedicated Bulk URL List Lookup state across GSC, GA4, and Full-Funnel GSC x GA4
  const urlLookupState = {
    lastSharedText: '',
    gsc: {
      rawText: '',
      lastExecutedText: '',
      isDraftingNew: false,
      result: null,
      statusFilter: 'all', // 'all' | 'has_data' | 'zero'
      sortBy: 'index',
      sortDir: 'asc',
      page: 1,
      collapsed: false,
      loading: false,
      filteredRows: [],
    },
    ga4: {
      rawText: '',
      lastExecutedText: '',
      isDraftingNew: false,
      result: null,
      urlMode: 'landing_page', // 'landing_page' | 'page_path'
      statusFilter: 'all',
      sortBy: 'index',
      sortDir: 'asc',
      page: 1,
      collapsed: false,
      loading: false,
      filteredRows: [],
    },
    full_funnel: {
      rawText: '',
      lastExecutedText: '',
      isDraftingNew: false,
      result: null,
      urlMode: 'landing_page', // 'landing_page' | 'page_path'
      channelScope: 'organic', // 'organic' | 'all'
      statusFilter: 'all',
      sortBy: 'index',
      sortDir: 'asc',
      page: 1,
      collapsed: false,
      loading: false,
      filteredRows: [],
    },
  };

  // ==========================================================================
  // GA4 Customizable Metric & Column Catalogs (Official English + Vietnamese Tips)
  // ==========================================================================

  const GA4_KPI_METRIC_CATALOG = [
    {
      key: 'totalUsers',
      en: 'Total Users',
      viReport: 'Tổng số người dùng truy cập website trong kỳ/tháng',
      tip: 'Tổng số người dùng riêng biệt truy cập toàn Website trên mọi kênh (đã khử trùng lặp trong kỳ)',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'totalUsers',
      defaultOn: true,
    },
    {
      key: 'avgEngagementSec',
      en: 'Avg. Engagement Time',
      viReport: 'Thời gian tương tác trung bình mỗi phiên',
      tip: 'Thời gian đọc/tương tác thực tế trung bình trên mỗi phiên truy cập (userEngagementDuration ÷ Sessions)',
      scopeTag: 'GA4 • All Channels',
      fmt: 'duration',
      monthlyKey: 'avgEngagementSec',
      defaultOn: true,
    },
    {
      key: 'engagementRate',
      en: 'Engagement Rate',
      viReport: 'Tỷ lệ tương tác',
      tip: 'Tỷ lệ % phiên khách ở lại >10 giây, xem từ 2 trang trở lên hoặc phát sinh chuyển đổi',
      scopeTag: 'GA4 • All Channels',
      fmt: 'pct',
      monthlyKey: 'engagementRate',
      defaultOn: true,
    },
    {
      key: 'organicSearchSessions',
      en: 'Organic Search Sessions',
      viReport: 'Số lượng phiên đổ về từ tìm kiếm tự nhiên (Organic Search)',
      tip: 'Tổng số phiên truy cập từ kênh tìm kiếm tự nhiên Organic Search (hiển thị kèm số phiên thuần từ Google)',
      scopeTag: 'GA4 • Organic Search',
      fmt: 'int',
      monthlyKey: 'organicSessions',
      defaultOn: true,
    },
    {
      key: 'directSessions',
      en: 'Direct Sessions',
      viReport: 'Lưu lượng truy cập trực tiếp (Direct traffics)',
      tip: 'Số phiên khách gõ trực tiếp địa chỉ web, mở từ Bookmark hoặc ứng dụng không truyền nguồn giới thiệu',
      scopeTag: 'GA4 • Direct',
      fmt: 'int',
      monthlyKey: 'directSessions',
      defaultOn: true,
    },
    {
      key: 'referralSessions',
      en: 'Referral Sessions',
      viReport: 'Số lượng phiên đổ về từ các nguồn website khác (Referral)',
      tip: 'Số phiên khách nhấp link giới thiệu trỏ về từ các website bên ngoài (báo chí, diễn đàn, đối tác...)',
      scopeTag: 'GA4 • Referral',
      fmt: 'int',
      monthlyKey: 'referralSessions',
      defaultOn: true,
    },
    {
      key: 'gscAvgPosition',
      en: 'Average Position',
      viReport: 'Vị trí trung bình của website (vị trí tìm kiếm trung bình)',
      tip: 'Thứ hạng tìm kiếm trung bình toàn Website trên Google Search (đồng bộ tự động từ Search Console cùng kỳ)',
      scopeTag: 'GSC • Search Console',
      fmt: 'pos',
      monthlyKey: 'gscAvgPosition',
      defaultOn: true,
    },
    {
      key: 'googleOrganicSessions',
      en: 'Google Organic Sessions',
      viReport: 'Số lượng phiên đổ về riêng từ Google (google / organic)',
      tip: 'Số phiên tìm kiếm tự nhiên chỉ tính riêng nguồn google / organic (tách biệt khỏi Bing, Cốc Cốc...)',
      scopeTag: 'GA4 • google / organic',
      fmt: 'int',
      monthlyKey: 'googleOrganicSessions',
      defaultOn: false,
    },
    {
      key: 'activeUsers',
      en: 'Active Users',
      viReport: 'Số người dùng hoạt động có tương tác (Active Users)',
      tip: 'Số người dùng có ít nhất 1 phiên tương tác thực tế trên Website trong kỳ',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'activeUsers',
      defaultOn: false,
    },
    {
      key: 'newUsers',
      en: 'New Users',
      viReport: 'Số người dùng mới truy cập lần đầu',
      tip: 'Số người dùng lần đầu tiên truy cập vào Website trong kỳ báo cáo',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'newUsers',
      defaultOn: false,
    },
    {
      key: 'totalSessions',
      en: 'Sessions (All Channels)',
      viReport: 'Tổng số phiên truy cập toàn website (Mọi kênh)',
      tip: 'Tổng số phiên truy cập vào toàn Website gộp tất cả các kênh',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'sessions',
      defaultOn: false,
    },
    {
      key: 'views',
      en: 'Views',
      viReport: 'Tổng số lượt xem trang toàn website (Pageviews)',
      tip: 'Tổng số lần trang/màn hình được tải xem trên toàn Website (screenPageViews)',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'views',
      defaultOn: false,
    },
    {
      key: 'bounceRate',
      en: 'Bounce Rate',
      viReport: 'Tỷ lệ thoát phiên (100% − Engagement Rate)',
      tip: 'Tỷ lệ % các phiên khách rời đi sớm mà không có tương tác (= 100% − Engagement Rate)',
      scopeTag: 'GA4 • All Channels',
      fmt: 'pct',
      monthlyKey: 'bounceRate',
      defaultOn: false,
    },
    {
      key: 'conversions',
      en: 'Key Events',
      viReport: 'Tổng sự kiện quan trọng / chuyển đổi',
      tip: 'Tổng số sự kiện quan trọng / chuyển đổi hoàn thành trên toàn Website',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'conversions',
      defaultOn: false,
    },
    {
      key: 'revenue',
      en: 'Total Revenue',
      viReport: 'Tổng doanh thu ghi nhận trên GA4',
      tip: 'Tổng doanh thu thương mại điện tử ghi nhận trên GA4 trong kỳ',
      scopeTag: 'GA4 • All Channels',
      fmt: 'int',
      monthlyKey: 'revenue',
      defaultOn: false,
    },
    {
      key: 'gscClicks',
      en: 'Total Clicks (GSC)',
      viReport: 'Tổng lượt nhấp tự nhiên từ Google Search Console',
      tip: 'Tổng số lượt Click vào Website trên kết quả tìm kiếm Google cùng kỳ (lấy từ GSC)',
      scopeTag: 'GSC • Search Console',
      fmt: 'int',
      monthlyKey: 'gscClicks',
      defaultOn: false,
    },
    {
      key: 'gscImpressions',
      en: 'Total Impressions (GSC)',
      viReport: 'Tổng lượt hiển thị trên Google Search Console',
      tip: 'Tổng số lần Website hiển thị trên kết quả tìm kiếm Google cùng kỳ (lấy từ GSC)',
      scopeTag: 'GSC • Search Console',
      fmt: 'int',
      monthlyKey: 'gscImpressions',
      defaultOn: false,
    },
  ];

  const GA4_TABULAR_COLS_COMMON = [
    { key: 'sessions', en: 'Sessions', viReport: 'Số phiên truy cập', tip: 'Tổng số phiên truy cập phát sinh', fmt: 'int', defaultOn: true },
    { key: 'sessionsDeltaPct', en: 'Δ Sessions (%)', viReport: 'Biến động % phiên so với kỳ trước', tip: 'Tỷ lệ % tăng/giảm số phiên so với kỳ liền trước', fmt: 'deltaPct', defaultOn: true },
    { key: 'prevSessions', en: 'Prev. Sessions', viReport: 'Số phiên của kỳ liền trước', tip: 'Số lượng phiên truy cập của kỳ đối chiếu liền trước', fmt: 'int', defaultOn: false },
    { key: 'totalUsers', en: 'Total Users', viReport: 'Tổng số người dùng riêng biệt', tip: 'Tổng số người dùng riêng biệt đã truy cập', fmt: 'int', defaultOn: true },
    { key: 'activeUsers', en: 'Active Users', viReport: 'Người dùng hoạt động có tương tác', tip: 'Số người dùng thực sự có tương tác hoạt động', fmt: 'int', defaultOn: false },
    { key: 'newUsers', en: 'New Users', viReport: 'Người dùng mới lần đầu vào web', tip: 'Số người dùng truy cập Website lần đầu tiên', fmt: 'int', defaultOn: false },
    { key: 'engagedSessions', en: 'Engaged Sessions', viReport: 'Số phiên có tương tác thực tế', tip: 'Số phiên khách ở lại >10 giây, xem ≥ 2 trang hoặc tạo chuyển đổi', fmt: 'int', defaultOn: false },
    { key: 'engagementRate', en: 'Engagement Rate', viReport: 'Tỷ lệ tương tác (%)', tip: 'Tỷ lệ % phiên có tương tác thực tế (>10s, ≥ 2 trang hoặc có Key Event)', fmt: 'erBar', defaultOn: true },
    { key: 'bounceRate', en: 'Bounce Rate', viReport: 'Tỷ lệ thoát phiên (%)', tip: 'Tỷ lệ % phiên thoát không tương tác (= 100% − Engagement Rate)', fmt: 'pct', defaultOn: false },
    { key: 'avgEngagementSec', en: 'Avg. Engagement Time', viReport: 'Thời gian tương tác TB mỗi phiên', tip: 'Thời gian đọc/tương tác thực tế trung bình trên mỗi phiên', fmt: 'duration', defaultOn: true },
    { key: 'conversions', en: 'Key Events', viReport: 'Số sự kiện chuyển đổi quan trọng', tip: 'Số sự kiện quan trọng / chuyển đổi phát sinh (đơn hàng, form, gọi...)', fmt: 'int', defaultOn: true },
    { key: 'convRate', en: 'Session Key Event Rate', viReport: 'Tỷ lệ chuyển đổi phiên (%)', tip: 'Tỷ lệ % số phiên tạo ra sự kiện chuyển đổi (Key Events ÷ Sessions)', fmt: 'pct', defaultOn: false },
    { key: 'revenue', en: 'Total Revenue', viReport: 'Tổng doanh thu ghi nhận', tip: 'Tổng doanh thu ghi nhận từ các phiên thuộc dòng này', fmt: 'int', defaultOn: false },
  ];

  const GA4_DATASET_CATALOGS = {
    kpi_summary: {
      label: '📋 KPI Tổng hợp (GA4 × GSC)',
      columns: GA4_KPI_METRIC_CATALOG,
    },
    monthly: {
      label: '📅 Theo Từng Tháng (Monthly KPI)',
      columns: GA4_KPI_METRIC_CATALOG,
    },
    daily: {
      label: '📆 Theo Từng Ngày (Daily GA4 × GSC)',
      columns: [
        { key: 'sitewideUsers', en: 'Total Users (All)', viReport: 'Tổng người dùng toàn web trong ngày', tip: 'Tổng người dùng truy cập toàn Website (mọi kênh) trong ngày', fmt: 'int', defaultOn: true },
        { key: 'sitewideSessions', en: 'Sessions (All)', viReport: 'Tổng phiên toàn web (mọi kênh)', tip: 'Tổng số phiên truy cập toàn Website gộp mọi kênh trong ngày', fmt: 'int', defaultOn: false },
        { key: 'sessions', en: 'Sessions', viReport: 'Số phiên theo kênh đang chọn', tip: 'Số phiên truy cập trong ngày theo phạm vi kênh đang lọc', fmt: 'int', defaultOn: true },
        { key: 'views', en: 'Views', viReport: 'Tổng lượt xem trang trong ngày', tip: 'Tổng số lượt xem trang (screenPageViews) trong ngày', fmt: 'int', defaultOn: true },
        { key: 'engagementRate', en: 'Engagement Rate', viReport: 'Tỷ lệ tương tác trong ngày (%)', tip: 'Tỷ lệ % phiên có tương tác trong ngày', fmt: 'erBar', defaultOn: true },
        { key: 'bounceRate', en: 'Bounce Rate', viReport: 'Tỷ lệ thoát trong ngày (%)', tip: 'Tỷ lệ % phiên thoát không tương tác trong ngày', fmt: 'pct', defaultOn: false },
        { key: 'avgEngagementSec', en: 'Avg. Engagement Time', viReport: 'Thời gian tương tác TB mỗi phiên', tip: 'Thời gian tương tác trung bình mỗi phiên trong ngày', fmt: 'duration', defaultOn: true },
        { key: 'conversions', en: 'Key Events', viReport: 'Sự kiện chuyển đổi trong ngày', tip: 'Số sự kiện chuyển đổi quan trọng phát sinh trong ngày', fmt: 'int', defaultOn: true },
        { key: 'gscPosition', en: 'Average Position (GSC)', viReport: 'Vị trí tìm kiếm trung bình ngày (GSC)', tip: 'Thứ hạng tìm kiếm trung bình của Website trên Google trong ngày đó (từ GSC)', fmt: 'pos', defaultOn: true },
        { key: 'gscClicks', en: 'Clicks (GSC)', viReport: 'Lượt nhấp Google Search trong ngày', tip: 'Số lượt nhấp từ Google Search Console trong ngày', fmt: 'int', defaultOn: true },
        { key: 'gscImpressions', en: 'Impressions (GSC)', viReport: 'Lượt hiển thị Google Search trong ngày', tip: 'Số lượt hiển thị trên Google Search Console trong ngày', fmt: 'int', defaultOn: false },
      ],
    },
    pages: {
      label: '📄 Landing Pages (Trang Đích)',
      columns: [
        ...GA4_TABULAR_COLS_COMMON.slice(0, 6),
        { key: 'views', en: 'Views', viReport: 'Tổng lượt xem của URL này', tip: 'Tổng số lượt tải xem (Pageviews) ghi nhận tại đường dẫn URL này', fmt: 'int', defaultOn: false },
        { key: 'viewsPerSession', en: 'Views / Session', viReport: 'Số lượt xem trung bình / phiên', tip: 'Trung bình số lần xem trang trên mỗi phiên', fmt: 'float', defaultOn: false },
        ...GA4_TABULAR_COLS_COMMON.slice(6),
      ],
    },
    all_pages: {
      label: '📑 Pages & Screens (Tất cả Trang)',
      columns: [
        { key: 'pageTitle', en: 'Page Title', viReport: 'Tiêu đề trang HTML (<title>)', tip: 'Tiêu đề hiển thị trên trình duyệt của trang web', fmt: 'text', defaultOn: true },
        { key: 'views', en: 'Views', viReport: 'Tổng số lượt xem trang (Pageviews)', tip: 'Tổng số lần trang này được người dùng mở xem (screenPageViews)', fmt: 'int', defaultOn: true },
        { key: 'sessions', en: 'Sessions', viReport: 'Số phiên có ghé xem trang này', tip: 'Số phiên truy cập có mở xem trang này', fmt: 'int', defaultOn: true },
        { key: 'totalUsers', en: 'Total Users', viReport: 'Tổng người dùng đã xem trang', tip: 'Tổng số người dùng riêng biệt đã mở trang này', fmt: 'int', defaultOn: true },
        { key: 'activeUsers', en: 'Active Users', viReport: 'Người dùng hoạt động trên trang', tip: 'Số người dùng có tương tác thực tế trên trang này', fmt: 'int', defaultOn: false },
        { key: 'newUsers', en: 'New Users', viReport: 'Người dùng mới xem trang', tip: 'Số người dùng lần đầu vào web có xem trang này', fmt: 'int', defaultOn: false },
        { key: 'viewsPerSession', en: 'Views / Session', viReport: 'Lượt xem / Phiên', tip: 'Tỷ số Views ÷ Sessions tại trang này', fmt: 'float', defaultOn: true },
        { key: 'engagementRate', en: 'Engagement Rate', viReport: 'Tỷ lệ tương tác (%)', tip: 'Tỷ lệ % phiên có tương tác thực tế', fmt: 'erBar', defaultOn: true },
        { key: 'bounceRate', en: 'Bounce Rate', viReport: 'Tỷ lệ thoát (%)', tip: 'Tỷ lệ % phiên không tương tác', fmt: 'pct', defaultOn: false },
        { key: 'avgEngagementSec', en: 'Avg. Engagement Time', viReport: 'Thời gian xem/tương tác TB', tip: 'Thời gian đọc/tương tác thực tế trung bình tại trang', fmt: 'duration', defaultOn: true },
        { key: 'conversions', en: 'Key Events', viReport: 'Sự kiện chuyển đổi', tip: 'Số sự kiện chuyển đổi phát sinh tại trang này', fmt: 'int', defaultOn: true },
        { key: 'revenue', en: 'Total Revenue', viReport: 'Doanh thu ghi nhận', tip: 'Tổng doanh thu phát sinh tại trang này', fmt: 'int', defaultOn: false },
      ],
    },
    sources: {
      label: '🔗 Source / Medium & Referral',
      columns: [
        { key: 'channelGroup', en: 'Default Channel Group', viReport: 'Nhóm kênh nguồn mặc định', tip: 'Nhóm kênh phân loại tự động của GA4 (Organic Search, Referral, Direct...)', fmt: 'badge', defaultOn: true },
        { key: 'sessions', en: 'Sessions', viReport: 'Số phiên đổ về từ nguồn này', tip: 'Tổng số phiên truy cập đổ về Website từ nguồn / website giới thiệu này', fmt: 'int', defaultOn: true },
        { key: 'sessionsDeltaPct', en: 'Δ Sessions (%)', viReport: 'Biến động % phiên so với kỳ trước', tip: 'Tỷ lệ % tăng/giảm phiên của nguồn này so với kỳ trước', fmt: 'deltaPct', defaultOn: true },
        { key: 'prevSessions', en: 'Prev. Sessions', viReport: 'Số phiên kỳ trước', tip: 'Số phiên của nguồn này trong kỳ liền trước', fmt: 'int', defaultOn: false },
        { key: 'sharePct', en: 'Share (%)', viReport: 'Tỷ trọng % trên tổng lưu lượng web', tip: 'Tỷ trọng phần trăm phiên của nguồn này trên toàn bộ Website', fmt: 'pct', defaultOn: true },
        ...GA4_TABULAR_COLS_COMMON.slice(3),
      ],
    },
    channels: {
      label: '🌐 Channels & Devices',
      columns: [
        { key: 'dimensionType', en: 'Dimension', viReport: 'Loại chiều dữ liệu (Kênh / Thiết bị)', tip: 'Phân loại dòng thuộc Nhóm kênh nguồn hay Danh mục thiết bị', fmt: 'badge', defaultOn: true },
        { key: 'sessions', en: 'Sessions', viReport: 'Tổng số phiên truy cập', tip: 'Tổng số phiên truy cập thuộc kênh hoặc thiết bị này', fmt: 'int', defaultOn: true },
        { key: 'sessionsDeltaPct', en: 'Δ Sessions (%)', viReport: 'Biến động % phiên so với kỳ trước', tip: 'Tỷ lệ % tăng/giảm số phiên của kênh này so với kỳ trước', fmt: 'deltaPct', defaultOn: true },
        { key: 'sharePct', en: 'Share (%)', viReport: 'Tỷ trọng % lưu lượng', tip: 'Tỷ trọng phần trăm số phiên trên tổng lưu lượng Website', fmt: 'pct', defaultOn: true },
        ...GA4_TABULAR_COLS_COMMON.slice(3),
      ],
    },
    site_search: {
      label: '🔍 Site Search (Search Terms)',
      columns: [
        { key: 'searches', en: 'Event Count', viReport: 'Số lượt gõ tìm trên web', tip: 'Số lần khách thực hiện tìm kiếm từ khóa này trên ô tìm kiếm nội bộ web', fmt: 'int', defaultOn: true },
        { key: 'users', en: 'Total Users', viReport: 'Số người dùng đã gõ tìm', tip: 'Số người dùng riêng biệt đã gõ tìm từ khóa này trên Website', fmt: 'int', defaultOn: true },
        { key: 'avgMonthlySearches', en: 'Search Volume', viReport: 'Lượng tìm kiếm thị trường (Google Ads)', tip: 'Lượng tìm kiếm trung bình hàng tháng ngoài thị trường Google (Google Ads)', fmt: 'adsVol', defaultOn: true },
      ],
    },
  };

  function getDefaultGa4ColsForDataset(dataset) {
    const cat = GA4_DATASET_CATALOGS[dataset] || GA4_DATASET_CATALOGS.pages;
    return cat.columns.filter((c) => c.defaultOn).map((c) => c.key);
  }

  function resolveActiveGa4ViewConfig() {
    const sv = ga4State.subView || 'kpi_summary';
    if (sv.startsWith('cv_')) {
      const cv = ga4State.customViews.find((v) => v.id === sv);
      if (cv) {
        const cat = GA4_DATASET_CATALOGS[cv.dataset] || GA4_DATASET_CATALOGS.pages;
        const validKeys = new Set(cat.columns.map((c) => c.key));
        const activeKeys = (Array.isArray(cv.cols) ? cv.cols : []).filter((k) => validKeys.has(k));
        return {
          isCustom: true,
          customView: cv,
          viewId: cv.id,
          title: cv.name,
          dataset: cv.dataset,
          presetFilter: cv.presetFilter || 'all',
          keywordFilter: String(cv.keywordFilter || '').trim().toLowerCase(),
          colKeys: activeKeys.length > 0 ? activeKeys : getDefaultGa4ColsForDataset(cv.dataset),
          catalogCols: cat.columns,
        };
      }
      ga4State.subView = 'kpi_summary';
    }

    const dataset = GA4_DATASET_CATALOGS[ga4State.subView] ? ga4State.subView : 'kpi_summary';
    const cat = GA4_DATASET_CATALOGS[dataset];
    const validKeys = new Set(cat.columns.map((c) => c.key));
    const saved = ga4State.customColsByDataset?.[dataset];
    const activeKeys = Array.isArray(saved) ? saved.filter((k) => validKeys.has(k)) : [];
    return {
      isCustom: false,
      customView: null,
      viewId: dataset,
      title: cat.label,
      dataset,
      presetFilter: 'all',
      keywordFilter: '',
      colKeys: activeKeys.length > 0 ? activeKeys : getDefaultGa4ColsForDataset(dataset),
      catalogCols: cat.columns,
    };
  }

  function persistGa4CustomCols() {
    try {
      window.localStorage?.setItem('kp_ga4_cols_v1', JSON.stringify(ga4State.customColsByDataset));
    } catch {}
  }

  function persistGa4CustomViews() {
    try {
      window.localStorage?.setItem('kp_ga4_custom_views_v1', JSON.stringify(ga4State.customViews));
    } catch {}
  }

  function fmtDurationSec(sec = 0) {
    const s = Math.max(0, Math.round(Number(sec || 0)));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return m > 0 ? `${m}p ${String(rem).padStart(2, '0')}s` : `${rem}s`;
  }

  function fmtShortDateVi(isoDate = '') {
    const parts = String(isoDate || '').split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
    return isoDate;
  }

  function fmtFullDateVi(isoDate = '') {
    const parts = String(isoDate || '').split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return isoDate;
  }

  function linkifyGoogleCloudUrl(text = '') {
    const escaped = esc(text);
    return escaped.replace(
      /(https:\/\/console\.developers\.google\.com\/[^\s<"]+)/g,
      '<a href="$1" target="_blank" rel="noopener">🔗 Mở Google Cloud Console để bật (Enable) API ngay ↗</a>'
    );
  }

  function buildDeltaPillHtml(delta, pct = null, isPosition = false, suffix = '') {
    if (delta === null || delta === undefined || Number.isNaN(Number(delta))) return '';
    const d = Number(delta);
    if (d === 0) return '<span class="delta-pill flat">0</span>';

    if (isPosition) {
      // Positive positionDelta means rank climbed higher (e.g. #14 -> #6 = +8.0)
      const cls = d > 0 ? 'up' : 'down';
      const arrow = d > 0 ? '▲ +' : '▼ ';
      return `<span class="delta-pill ${cls}" title="Thay đổi thứ hạng trung bình so với kỳ trước">${arrow}${d}${suffix}</span>`;
    }

    const cls = d > 0 ? 'up' : 'down';
    const sign = d > 0 ? '+' : '';
    if (pct !== null && pct !== undefined && suffix !== '%') {
      return `<span class="delta-pill ${cls}" title="Biến động so với kỳ trước (${sign}${fmtNum(d)})">${sign}${pct}%</span>`;
    }
    return `<span class="delta-pill ${cls}">${sign}${fmtNum(d)}${suffix}</span>`;
  }

  function flashCopyButton(event, text, btnEl, label = 'nội dung') {
    event?.stopPropagation();
    copyTextToClipboard(text)
      .then(() => {
        if (btnEl) {
          btnEl.classList.add('copied');
          btnEl.innerHTML = ICON_CHECK_SVG;
          setTimeout(() => {
            btnEl.classList.remove('copied');
            btnEl.innerHTML = ICON_COPY_SVG;
          }, 1300);
        }
        showToast(`Đã sao chép ${label}!`, 'success');
      })
      .catch(() => showToast('Không thể sao chép vào clipboard.', 'error'));
  }

  // ==========================================================================
  // 1. Sidebar Contextual Account Manager (Shared cleanly by GSC & GA4)
  // ==========================================================================

  function isGa4FamilyMode(m = state.workspaceMode) {
    return m === 'ga4' || m === 'full_funnel' || m === 'ga4_custom';
  }

  function syncSavedReportSidebarBadge() {
    const cntEl = document.getElementById('lblGa4SavedRepCount');
    if (!cntEl) return;
    const n = (ga4State.savedReports || []).length;
    cntEl.textContent = String(n);
    cntEl.style.display = n > 0 ? 'inline-flex' : 'none';
  }

  function formatAnalyticsAccOwnerLabel(acc, isAdmin) {
    if (isAdmin) {
      return acc.isTeamOwned
        ? `Team: @${acc.ownerUsername || 'user'} • ${acc.email}`
        : acc.email || 'Admin';
    }
    return acc.isOwnAccount ? `Của tôi • ${acc.email}` : 'Admin cấp';
  }

  function syncAnalyticsSidebarAccountBox() {
    const box = document.getElementById('sidebarAnalyticsAccountBox');
    if (!box) return;
    const isGsc = state.workspaceMode === 'gsc';
    const isFunnel = state.workspaceMode === 'full_funnel';
    const isGa4 = state.workspaceMode === 'ga4' || state.workspaceMode === 'ga4_custom';
    if (!isGsc && !isGa4 && !isFunnel) {
      box.style.display = 'none';
      return;
    }

    const isAdmin = !state.auth || Boolean(state.auth.isAdmin);
    const gscInfo = state.providers?.gsc || {};
    const ga4Info = state.providers?.ga4 || {};
    const canSelfGsc = isAdmin || Boolean(gscInfo.canSelfConnect);
    const canSelfGa4 = isAdmin || Boolean(ga4Info.canSelfConnect);

    if (isFunnel) {
      if (!isAdmin && !canSelfGsc && !canSelfGa4) {
        box.style.display = 'none';
        return;
      }
      const gscAccs = (gscInfo.accounts || []).filter((a) => isAdmin || a.isOwnAccount);
      const ga4Accs = (ga4Info.accounts || []).filter((a) => isAdmin || a.isOwnAccount);
      const buildMiniRows = (accs, svc, unit, icon) =>
        accs.length === 0
          ? `<div style="font-size:11px;color:var(--text-muted);padding:5px 6px;">${icon} ${isAdmin ? `Chưa nối Gmail ${svc.toUpperCase()}` : `Chưa tự nối Gmail ${svc.toUpperCase()} riêng`}</div>`
          : accs
              .map((a) => {
                const cnt = a.resources?.length || 0;
                const ownerTag = isAdmin && a.isTeamOwned ? ` [@${a.ownerUsername || 'team'}]` : '';
                return `<div class="oauth-acc-row" title="${esc(a.email)}${esc(ownerTag)} (${cnt} ${unit})">
                  <div style="min-width:0;flex:1;">
                    <div class="oauth-acc-email">${icon} ${esc(a.email)}${ownerTag ? ` <span style="color:var(--primary);font-size:10px;">${esc(ownerTag)}</span>` : ''}</div>
                    <div style="font-size:10px;color:${a.lastError ? 'var(--err-text)' : 'var(--text-muted)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                      ${a.lastError ? '⚠️ Cần kiểm tra quyền' : `${svc.toUpperCase()} • ${cnt} ${unit}`}
                    </div>
                  </div>
                  <button type="button" class="mini-icon-btn" style="color:var(--err-text);height:22px;padding:0 6px;" onclick="disconnectAnalyticsAccountUi('${svc}', '${esc(a.id)}', '${esc(a.email).replace(/'/g, "\\'")}')" title="Ngắt kết nối Gmail này">×</button>
                </div>`;
              })
              .join('');

      box.style.display = 'block';
      box.innerHTML = `
        <div class="projects-box-header">
          <div class="projects-box-title">
            <span>🔗</span>
            <span>${isAdmin ? 'Gmail GSC + GA4' : 'Gmail Riêng của tôi'}</span>
            <span class="proj-header-count">${gscAccs.length + ga4Accs.length}</span>
          </div>
          <div style="display:inline-flex;gap:4px;">
            ${canSelfGsc ? `<button type="button" class="btn-add-oauth-self" onclick="startIndependentSeoOAuth('gsc')" title="Kết nối thêm Gmail Search Console">+ GSC</button>` : ''}
            ${canSelfGa4 ? `<button type="button" class="btn-add-oauth-self" onclick="startIndependentSeoOAuth('ga4')" title="Kết nối thêm Gmail Google Analytics 4">+ GA4</button>` : ''}
          </div>
        </div>
        <div style="padding:7px;display:flex;flex-direction:column;gap:5px;max-height:195px;overflow-y:auto;">
          ${canSelfGsc ? buildMiniRows(gscAccs, 'gsc', 'web', '📈') : ''}
          ${canSelfGa4 ? buildMiniRows(ga4Accs, 'ga4', 'prop', '📊') : ''}
        </div>
      `;
      return;
    }

    const svc = isGsc ? 'gsc' : 'ga4';
    const svcInfo = isGsc ? gscInfo : ga4Info;
    const canSelfThis = isGsc ? canSelfGsc : canSelfGa4;
    if (!isAdmin && !canSelfThis) {
      box.style.display = 'none';
      return;
    }

    const accounts = (svcInfo?.accounts || []).filter((a) => isAdmin || a.isOwnAccount);
    const title = isAdmin
      ? isGsc
        ? 'Tài khoản Gmail GSC'
        : 'Tài khoản Gmail GA4'
      : isGsc
        ? 'Gmail GSC của tôi'
        : 'Gmail GA4 của tôi';
    const unit = isGsc ? 'web' : 'prop';

    const listHtml =
      accounts.length === 0
        ? `<div style="font-size:11.5px;color:var(--text-muted);padding:10px 8px;text-align:center;">
            ${isAdmin ? 'Chưa kết nối tài khoản Gmail nào.' : 'Bạn chưa tự nối Gmail riêng nào.'}<br/>Bấm <b>+ Thêm</b> để đăng nhập 1 chạm.
          </div>`
        : accounts
            .map((a) => {
              const cnt = a.resources?.length || 0;
              const ownerTag = isAdmin && a.isTeamOwned ? ` [@${a.ownerUsername || 'team'}]` : '';
              return `<div class="oauth-acc-row" title="${esc(a.email)}${esc(ownerTag)} (${cnt} ${unit})">
                <div style="min-width:0;flex:1;">
                  <div class="oauth-acc-email">${a.isPrimary && !a.isTeamOwned ? '★ ' : ''}${esc(a.email)}${ownerTag ? ` <span style="color:var(--primary);font-size:10px;">${esc(ownerTag)}</span>` : ''}</div>
                  <div style="font-size:10.5px;color:${a.lastError ? 'var(--err-text)' : 'var(--text-muted)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    ${a.lastError ? '⚠️ Cần kiểm tra quyền' : `${cnt} tài sản đã đồng bộ`}
                  </div>
                </div>
                <button type="button" class="mini-icon-btn" style="color:var(--err-text);height:22px;padding:0 6px;" onclick="disconnectAnalyticsAccountUi('${svc}', '${esc(a.id)}', '${esc(a.email).replace(/'/g, "\\'")}')" title="Ngắt kết nối Gmail này">×</button>
              </div>`;
            })
            .join('');

    box.style.display = 'block';
    box.innerHTML = `
      <div class="projects-box-header">
        <div class="projects-box-title">
          <span>${isGsc ? '📈' : '📊'}</span>
          <span>${esc(title)}</span>
          <span class="proj-header-count">${accounts.length}</span>
        </div>
        <button type="button" class="btn-add-oauth-self" onclick="startIndependentSeoOAuth('${svc}')" title="Kết nối thêm tài khoản Gmail khác">+ Thêm</button>
      </div>
      <div style="padding:7px;display:flex;flex-direction:column;gap:5px;max-height:190px;overflow-y:auto;">
        ${listHtml}
      </div>
    `;
  }

  async function disconnectAnalyticsAccountUi(service, accId, email) {
    const svcLabel = service === 'ga4' ? 'Google Analytics 4' : 'Google Search Console';
    if (!confirm(`Ngắt kết nối tài khoản "${email}" khỏi ${svcLabel}? (Không ảnh hưởng Google Ads)`)) return;
    try {
      const res = await apiFetch(`/api/${service}/accounts/${accId}`, { method: 'DELETE' });
      if (res.providers) updateProviderBadges(res.providers);
      syncAnalyticsSidebarAccountBox();
      if (service === 'gsc') syncGscControlBarUi();
      else syncGa4ControlBarUi();
      showToast(`Đã ngắt kết nối ${email}.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ==========================================================================
  // 2. Shared Dual-Series Collapsible SVG Daily Chart Renderer (GSC & GA4)
  // ==========================================================================

  function renderDailyAnalyticsSvgChart({
    containerId,
    title,
    subtitle,
    timeline,
    barKey,
    barLabel,
    barColor,
    lineKey,
    lineLabel,
    lineColor,
    collapsed,
    toggleFnName,
    hoverTipBuilder,
  }) {
    const card = document.getElementById(containerId);
    if (!card) return;
    if (!Array.isArray(timeline) || timeline.length < 2) {
      card.style.display = 'none';
      return;
    }

    const W = 960;
    const H = 205;
    const padL = 52;
    const padR = 52;
    const padT = 18;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const y0 = padT + plotH;

    const maxBarRaw = Math.max(1, ...timeline.map((d) => Number(d[barKey] || 0)));
    const maxLineRaw = Math.max(1, ...timeline.map((d) => Number(d[lineKey] || 0)));
    const niceMax = (v) => {
      const target = v * 1.18;
      const exp = Math.floor(Math.log10(Math.max(1, target)));
      const base = Math.pow(10, exp);
      const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
      return (steps.find((s) => s >= target / base) || 10) * base;
    };
    const maxBar = niceMax(maxBarRaw);
    const maxLine = niceMax(maxLineRaw);

    const fmtCompact = (val) => {
      if (!val || val <= 0) return '0';
      if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
      if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
      return String(Math.round(val));
    };

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const gridColor = isLight ? '#e2e8f0' : '#24324f';
    const axisTextColor = isLight ? '#64748b' : '#94a3b8';
    const dotFill = isLight ? '#ffffff' : '#131c31';

    const gridHtml = [0, 0.25, 0.5, 0.75, 1]
      .map((r) => {
        const y = Math.round((y0 - r * plotH) * 10) / 10;
        return `
          <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${gridColor}" stroke-width="1" ${r > 0 ? 'stroke-dasharray="3,3"' : ''} />
          <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="${axisTextColor}" font-size="10.5">${fmtCompact(maxBar * r)}</text>
          <text x="${W - padR + 8}" y="${y + 4}" text-anchor="start" fill="${lineColor}" font-size="10.5">${fmtCompact(maxLine * r)}</text>
        `;
      })
      .join('');

    const colW = plotW / timeline.length;
    const barW = Math.min(26, Math.max(3, colW * 0.58));
    const labelEvery = Math.max(1, Math.ceil(timeline.length / 12));

    const barsHtml = [];
    const linePts = [];
    const dotsHtml = [];
    const hitsHtml = [];

    timeline.forEach((pt, idx) => {
      const cx = padL + colW * idx + colW / 2;
      const bVal = Number(pt[barKey] || 0);
      const lVal = Number(pt[lineKey] || 0);
      const bh = maxBar > 0 ? (bVal / maxBar) * plotH : 0;
      const bx = cx - barW / 2;
      const by = y0 - bh;
      const ly = maxLine > 0 ? y0 - (lVal / maxLine) * plotH : y0;

      linePts.push(`${cx.toFixed(1)},${ly.toFixed(1)}`);
      if (bh > 0) {
        barsHtml.push(
          `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${barW > 8 ? 3 : 1.5}" fill="${barColor}" opacity="0.72" />`
        );
      }
      if (idx % labelEvery === 0 || idx === timeline.length - 1) {
        barsHtml.push(
          `<text x="${cx.toFixed(1)}" y="${y0 + 18}" text-anchor="middle" fill="${axisTextColor}" font-size="10.5">${esc(fmtShortDateVi(pt.date))}</text>`
        );
      }
      if (timeline.length <= 45) {
        dotsHtml.push(
          `<circle cx="${cx.toFixed(1)}" cy="${ly.toFixed(1)}" r="${timeline.length > 30 ? '2.5' : '3.6'}" fill="${dotFill}" stroke="${lineColor}" stroke-width="2" />`
        );
      }
      const tipStr = hoverTipBuilder(pt);
      hitsHtml.push(
        `<rect class="trend-col-hit" x="${(padL + colW * idx).toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${plotH + padB}">
          <title>${esc(tipStr)}</title>
        </rect>`
      );
    });

    const firstDate = fmtFullDateVi(timeline[0].date);
    const lastDate = fmtFullDateVi(timeline[timeline.length - 1].date);

    card.style.display = 'block';
    card.classList.toggle('is-collapsed', Boolean(collapsed));
    card.onclick = (e) => {
      if (card.classList.contains('is-collapsed') && !e.target.closest('button')) {
        window[toggleFnName]?.(e);
      }
    };

    card.innerHTML = `
      <div class="trend-header">
        <div class="trend-header-left">
          <div class="trend-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>${esc(title)}</span>
            <span class="context-mode-pill" style="font-size:11px;">${esc(firstDate)} → ${esc(lastDate)} (${timeline.length} ngày)</span>
          </div>
          <div class="trend-legend">
            <span class="legend-item"><span class="legend-dot-blue" style="background:${barColor}"></span>${esc(barLabel)} (Cột trái)</span>
            <span class="legend-item"><span class="legend-line-orange" style="background:${lineColor}"></span>${esc(lineLabel)} (Đường phải)</span>
            <span class="legend-item" style="color:var(--text-muted);font-size:12px;">${esc(subtitle)}</span>
          </div>
        </div>
        <div class="trend-header-right">
          <button type="button" class="collapse-toggle-btn trend-collapse-btn ${collapsed ? 'is-collapsed' : ''}" onclick="${toggleFnName}(event)" title="Thu gọn / Mở rộng biểu đồ theo ngày">
            <svg class="collapse-lead-icon" viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="20" x2="18" y2="10"></line>
              <line x1="12" y1="20" x2="12" y2="4"></line>
              <line x1="6" y1="20" x2="6" y2="14"></line>
            </svg>
            <span>${collapsed ? 'Mở biểu đồ' : 'Thu gọn'}</span>
            <span class="collapse-chevron-badge" aria-hidden="true">
              <svg class="trend-collapse-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="17 11 12 6 7 11"></polyline>
                <polyline points="17 18 12 13 7 18"></polyline>
              </svg>
            </span>
          </button>
        </div>
      </div>
      <div class="trend-svg-wrap">
        <svg class="trend-svg" viewBox="0 0 ${W} ${H}">
          ${gridHtml}
          ${barsHtml.join('')}
          <polyline points="${linePts.join(' ')}" fill="none" stroke="${lineColor}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
          ${dotsHtml.join('')}
          ${hitsHtml.join('')}
        </svg>
      </div>
    `;
  }

  // ==========================================================================
  // 3. Shared Pagination Renderer for GSC & GA4 Tables
  // ==========================================================================

  function renderAnalyticsPagination(containerId, totalItems, currentPage, pageSize, goFnName, unitLabel) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (totalItems <= 0) {
      el.innerHTML = '';
      return;
    }
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const cur = Math.min(totalPages, Math.max(1, currentPage));
    const start = (cur - 1) * pageSize + 1;
    const end = Math.min(totalItems, cur * pageSize);

    const pages = [];
    for (let p = Math.max(1, cur - 2); p <= Math.min(totalPages, cur + 2); p++) {
      pages.push(
        `<button type="button" class="page-btn ${p === cur ? 'active' : ''}" onclick="${goFnName}(${p})">${p}</button>`
      );
    }

    el.innerHTML = `
      <div class="pagination-bar">
        <div class="pagination-info">Hiển thị <b>${fmtNum(start)}–${fmtNum(end)}</b> trong tổng số <b>${fmtNum(totalItems)}</b> ${esc(unitLabel)}</div>
        <div class="page-controls">
          <button type="button" class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="${goFnName}(1)">« Đầu</button>
          <button type="button" class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="${goFnName}(${cur - 1})">‹ Trước</button>
          ${pages.join('')}
          <button type="button" class="page-btn" ${cur >= totalPages ? 'disabled' : ''} onclick="${goFnName}(${cur + 1})">Sau ›</button>
          <button type="button" class="page-btn" ${cur >= totalPages ? 'disabled' : ''} onclick="${goFnName}(${totalPages})">Cuối »</button>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // 4. DEDICATED WORKSPACE: GOOGLE SEARCH CONSOLE (GSC)
  // ==========================================================================

  async function enterGscWorkspace(opts = {}) {
    saveCurrentFeatureSession?.();
    state.workspaceMode = 'gsc';
    state.activeProject = null;
    syncWorkspaceCardsUi();
    updateProjectHeader();
    renderProjectSidebar();
    syncAnalyticsSidebarAccountBox();
    ensureAnalyticsSnapshotsLoaded();
    syncSnapshotCountBadges();
    syncGscControlBarUi();
    renderGscEverything();

    // Auto-run first report if a site is selected and no report loaded yet
    if (!opts.skipAutoLoad && !gscState.report && gscState.selectedSiteCombo && state.providers?.gsc?.totalSites > 0) {
      await runGscAnalysis({ silentToast: Boolean(opts.silentToast) });
    }
  }

  function syncGscControlBarUi() {
    const gscInfo = state.providers?.gsc || { accounts: [], configured: false, totalSites: 0 };
    const badge = document.getElementById('gscConnBadge');
    const onboard = document.getElementById('gscOnboardingBox');
    const dailyWrap = document.getElementById('gscDailyControlsWrap');
    const syncIconBtn = document.getElementById('btnSyncGscSites');
    const tableWrap = document.getElementById('gscTableWrapSection');
    const sel = document.getElementById('selGscSiteUrl');

    const isAdmin = !state.auth || Boolean(state.auth.isAdmin);
    const canSelfGsc = isAdmin || Boolean(gscInfo.canSelfConnect);
    const hasOwnGscAcc = (gscInfo.accounts || []).some((a) => a.isOwnAccount);
    const errAcc = (gscInfo.accounts || []).find((a) => a.lastError);
    const isDailyReady = Boolean(gscInfo.hasClientCredentials && gscInfo.configured && gscInfo.totalSites > 0);

    if (badge) {
      if (isDailyReady) {
        badge.className = 'status-pop-badge on';
        badge.textContent = isAdmin
          ? `${gscInfo.accountCount} Gmail • ${gscInfo.totalSites} Website`
          : `${gscInfo.totalSites} Website khả dụng`;
      } else if (gscInfo.hasClientCredentials && !gscInfo.configured) {
        badge.className = 'status-pop-badge warn';
        badge.textContent = canSelfGsc ? 'Chờ kết nối Gmail' : 'Chưa được cấp Website';
      } else {
        badge.className = 'status-pop-badge off';
        badge.textContent = isAdmin ? 'Thiết lập lần đầu' : 'Chưa khả dụng';
      }
    }

    if (dailyWrap) dailyWrap.style.display = isDailyReady ? 'flex' : 'none';
    if (syncIconBtn) syncIconBtn.style.display = isDailyReady && (isAdmin || (canSelfGsc && hasOwnGscAcc)) ? 'inline-flex' : 'none';
    if (tableWrap) tableWrap.style.display = isDailyReady || gscState.report ? '' : 'none';

    if (onboard) {
      if (isDailyReady && !errAcc) {
        onboard.style.display = 'none';
      } else if (!isAdmin) {
        onboard.style.display = 'block';
        if (errAcc && errAcc.isOwnAccount) {
          onboard.innerHTML = `
            <div class="onboard-title" style="color:var(--warn-text);">⚠️ Cần kiểm tra quyền trên tài khoản ${esc(errAcc.email)}</div>
            <div>${esc(errAcc.lastError)}</div>
            <div class="onboard-actions">
              <button type="button" class="btn-sm" onclick="syncGscSitesUi()">↻ Đồng bộ lại danh sách Website</button>
              <button type="button" class="btn-sm btn-secondary" onclick="startIndependentSeoOAuth('gsc')">🔑 Kết nối lại Gmail</button>
            </div>
          `;
        } else if (canSelfGsc && gscInfo.hasClientCredentials) {
          onboard.innerHTML = `
            <div class="onboard-title">📈 Kết nối Website Google Search Console của riêng bạn</div>
            <div>Chọn tài khoản Gmail có quyền xem Website trên Search Console và nhớ <b>tích chọn ô vuông ☑ cấp quyền đọc dữ liệu</b> (nếu thấy cảnh báo Google chưa xác minh → bấm <b>Nâng cao → Tiếp tục</b>).</div>
            <div class="onboard-actions">
              <button type="button" onclick="startIndependentSeoOAuth('gsc')">🔑 + Kết nối Gmail GSC của tôi</button>
              ${hasOwnGscAcc ? `<button type="button" class="btn-sm btn-secondary" onclick="syncGscSitesUi()">↻ Quét lại Website</button>` : ''}
            </div>
          `;
        } else {
          onboard.innerHTML = `
            <div class="onboard-title">ℹ️ Chưa có Website Search Console nào khả dụng</div>
            <div>${canSelfGsc && !gscInfo.hasClientCredentials ? 'Quản trị viên (Admin) chưa thiết lập cổng Google Cloud OAuth cho GSC.' : 'Tài khoản của bạn chưa được Quản trị viên cấp quyền xem Website nào. Vui lòng liên hệ Admin.'}</div>
          `;
        }
      } else if (!gscInfo.hasClientCredentials) {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-step-pill">Bước 1 / 2 • Chỉ cài đặt 1 lần đầu tiên</div>
          <div class="onboard-title">Thiết lập Khóa Google Cloud OAuth cho Search Console</div>
          <div>Nạp file <code>.json</code> (hoặc <code>Client ID + Client Secret</code>) từ Google Cloud Project riêng của bạn (tách biệt 100% với khóa Google Ads). Sau khi hoàn tất kết nối, bảng thiết lập này sẽ tự ẩn đi để giao diện tra cứu gọn thoáng.</div>
          <div class="onboard-actions">
            <button type="button" onclick="openSeoOAuthSettingsModal('gsc')">⚙ Cài đặt Khóa OAuth GSC</button>
          </div>
        `;
      } else if (!gscInfo.configured) {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-step-pill">Bước 2 / 2 • Đã nạp Khóa OAuth${gscInfo.oauthProjectNumber ? ' (#' + esc(gscInfo.oauthProjectNumber) + ')' : ''}</div>
          <div class="onboard-title">Kết nối tài khoản Gmail quản lý Search Console</div>
          <div>Chọn tài khoản Gmail có quyền xem Website trên Search Console và nhớ <b>tích chọn ô vuông ☑ cấp quyền đọc dữ liệu</b> trên màn hình Google.</div>
          <div class="onboard-actions">
            <button type="button" onclick="startIndependentSeoOAuth('gsc')">🔑 + Kết nối Gmail GSC</button>
            <button type="button" class="btn-sm btn-secondary" onclick="openSeoOAuthSettingsModal('gsc')">⚙ Đổi khóa OAuth</button>
          </div>
        `;
      } else if (errAcc) {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-title" style="color:var(--warn-text);">⚠️ Cần kiểm tra quyền trên tài khoản ${esc(errAcc.email)}</div>
          <div>${linkifyGoogleCloudUrl(errAcc.lastError)}</div>
          <div class="onboard-actions">
            <button type="button" class="btn-sm" onclick="syncGscSitesUi()">↻ Đồng bộ lại danh sách Website</button>
            <button type="button" class="btn-sm btn-secondary" onclick="startIndependentSeoOAuth('gsc')">🔑 Kết nối lại Gmail</button>
            <button type="button" class="btn-sm btn-secondary" onclick="openSeoOAuthSettingsModal('gsc')">⚙ Kiểm tra khóa OAuth</button>
          </div>
        `;
      } else {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-title">ℹ️ Chưa tìm thấy Website nào trên tài khoản Gmail vừa nối</div>
          <div>Tài khoản Gmail hiện tại chưa có Website được xác minh trên Google Search Console. Bạn có thể đồng bộ lại hoặc kết nối một Gmail khác.</div>
          <div class="onboard-actions">
            <button type="button" class="btn-sm" onclick="syncGscSitesUi()">↻ Quét lại danh sách Website</button>
            <button type="button" class="btn-sm btn-secondary" onclick="startIndependentSeoOAuth('gsc')">🔑 + Kết nối Gmail khác</button>
          </div>
        `;
      }
    }

    if (sel) {
      const options = [];
      for (const acc of gscInfo.accounts || []) {
        const tag = formatAnalyticsAccOwnerLabel(acc, isAdmin);
        for (const site of acc.resources || []) {
          const val = `${acc.id}||${site.siteUrl}`;
          options.push({
            val,
            label: `🌐 ${site.displayName} — [${tag}]`,
          });
        }
      }

      if (options.length === 0) {
        sel.innerHTML = '<option value="">-- Chưa có Website GSC (Bấm Kết nối Gmail / Đồng bộ) --</option>';
      } else {
        const hasSaved = options.some((o) => o.val === gscState.selectedSiteCombo);
        if (!hasSaved) {
          gscState.selectedSiteCombo = options[0].val;
          try {
            window.localStorage?.setItem('kp_gsc_site', gscState.selectedSiteCombo);
          } catch {}
        }
        sel.innerHTML = options
          .map(
            (o) =>
              `<option value="${esc(o.val)}" ${o.val === gscState.selectedSiteCombo ? 'selected' : ''}>${esc(o.label)}</option>`
          )
          .join('');
      }
    }
  }

  function onChangeGscSiteSelect(val) {
    gscState.selectedSiteCombo = val;
    try {
      window.localStorage?.setItem('kp_gsc_site', val);
    } catch {}
  }

  function onChangeGscDaysPreset(val) {
    const row = document.getElementById('gscCustomDateRow');
    if (!row) return;
    if (val === 'custom') {
      row.style.display = 'grid';
      const endInp = document.getElementById('inpGscEndDate');
      const startInp = document.getElementById('inpGscStartDate');
      if (endInp && !endInp.value) {
        const now = new Date();
        const endD = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
        const startD = new Date(endD.getFullYear(), endD.getMonth(), endD.getDate() - 27);
        endInp.value = endD.toISOString().slice(0, 10);
        if (startInp) startInp.value = startD.toISOString().slice(0, 10);
      }
    } else {
      row.style.display = 'none';
      if (gscState.subView === 'url_list' && urlLookupState.gsc.result && !urlLookupState.gsc.isDraftingNew) {
        runUrlListLookup('gsc', false);
      }
    }
  }

  async function syncGscSitesUi() {
    const btn = document.getElementById('btnSyncGscSites');
    const orig = btn ? btn.textContent : '↻';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳';
    }
    try {
      const res = await apiFetch('/api/gsc/accounts/sync', { method: 'POST', body: {} });
      if (res.providers) updateProviderBadges(res.providers);
      syncAnalyticsSidebarAccountBox();
      syncGscControlBarUi();
      if (res.syncError) {
        showToast(res.syncError, 'error');
      } else {
        showToast(`Đã đồng bộ ${res.gsc?.totalSites || 0} Website từ Google Search Console!`, 'success');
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

  function updateGscSpeedBadgeUi(rep) {
    const badge = document.getElementById('lblGscSpeedBadge');
    if (!badge) return;
    if (!rep) {
      badge.style.display = 'none';
      return;
    }
    badge.style.display = 'inline-flex';
    if (rep.cacheTier === 'client_0ms') {
      badge.textContent = '⚡ 0ms • Phiên tức thì';
      badge.title = 'Khôi phục tức thì 0ms từ bộ nhớ phiên trình duyệt (tích "Bỏ qua đệm 4 giờ" nếu muốn tải mới từ Google)';
    } else if (rep.fromCache) {
      const ms = rep.clientRoundtripMs ?? rep.elapsedMs ?? 2;
      badge.textContent = `⚡ ${ms}ms • Đệm nhanh`;
      badge.title = 'Phản hồi tức thì từ bộ đệm RAM / SQLite (0 gọi lại Google API)';
    } else {
      const sec = ((rep.elapsedMs || rep.clientRoundtripMs || 1500) / 1000).toFixed(2);
      badge.textContent = `⚡ ${sec}s từ GSC API`;
      badge.title = 'Dữ liệu mới trực tiếp từ Google Search Console API';
    }
  }

  function buildActiveGscParams() {
    const combo = document.getElementById('selGscSiteUrl')?.value || gscState.selectedSiteCombo;
    const [accountId = '', siteUrl = ''] = combo && combo.includes('||') ? combo.split('||') : ['', ''];
    const daysVal = document.getElementById('selGscDays')?.value || '28';
    const isCustom = daysVal === 'custom';
    const startDate = isCustom ? document.getElementById('inpGscStartDate')?.value || '' : '';
    const endDate = isCustom ? document.getElementById('inpGscEndDate')?.value || '' : '';
    const device = document.getElementById('selGscDevice')?.value || '';
    const rowLimit = Number(document.getElementById('selGscRowLimit')?.value || 2500);
    const comparePrevious = Boolean(document.getElementById('chkGscComparePrev')?.checked);
    const bypassCache = Boolean(document.getElementById('chkGscBypassCache')?.checked);
    return {
      combo,
      accountId,
      siteUrl,
      daysVal,
      days: isCustom ? 28 : Number(daysVal),
      isCustom,
      startDate,
      endDate,
      device,
      rowLimit,
      comparePrevious,
      bypassCache,
    };
  }

  function makeGscPageSpecificSig(pageUrl) {
    const p = buildActiveGscParams();
    const siteKey = p.siteUrl || gscState.report?.siteUrl || '';
    const pathKey = normalizeGscPathOnlyKey(pageUrl);
    const rangeSig = gscState.report?.ranges
      ? `${gscState.report.ranges.startDate}_${gscState.report.ranges.endDate}`
      : `${p.days}_${p.startDate}_${p.endDate}`;
    return `${siteKey}|${rangeSig}|${p.device}|${p.comparePrevious ? '1' : '0'}|${pathKey}`;
  }

  async function loadGscSinglePageQueries(targetUrl, forceBypass = false) {
    const cleanUrl = cleanGscUrlClient(targetUrl);
    if (!cleanUrl) return;
    const p = buildActiveGscParams();
    const accountId = p.accountId || gscState.report?.accountId || '';
    const siteUrl = p.siteUrl || gscState.report?.siteUrl || '';
    if (!siteUrl) return;

    const sig = makeGscPageSpecificSig(cleanUrl);
    if (!forceBypass && !p.bypassCache && gscState.pageSpecificQueriesMap.has(sig)) {
      if (state.workspaceMode === 'gsc') applyGscFiltersAndRenderTable(false);
      return;
    }

    gscState.pageSpecificLoadingKey = sig;
    if (state.workspaceMode === 'gsc') applyGscFiltersAndRenderTable(false);

    try {
      const t0 = performance.now();
      const res = await apiFetch('/api/gsc/page-queries', {
        method: 'POST',
        body: {
          accountId,
          siteUrl,
          pageUrl: cleanUrl,
          days: p.days,
          startDate: p.startDate || gscState.report?.ranges?.startDate || '',
          endDate: p.endDate || gscState.report?.ranges?.endDate || '',
          device: p.device,
          comparePrevious: p.comparePrevious,
          rowLimit: 1000,
          bypassCache: Boolean(forceBypass || p.bypassCache),
        },
      });
      const roundtripMs = Math.round(performance.now() - t0);
      if (res?.pageReport && Array.isArray(res.pageReport.queries)) {
        gscState.pageSpecificQueriesMap.set(sig, {
          ...res.pageReport,
          clientRoundtripMs: roundtripMs,
        });
      }
    } catch {
      // Fall back gracefully to site-wide report queries if single-page fetch encounters any error
    } finally {
      if (gscState.pageSpecificLoadingKey === sig) {
        gscState.pageSpecificLoadingKey = '';
      }
      if (state.workspaceMode === 'gsc' && gscState.pageUrlFilter) {
        applyGscFiltersAndRenderTable(false);
      }
    }
  }

  async function runGscAnalysis(opts = {}) {
    const p = buildActiveGscParams();
    if (!p.combo || !p.siteUrl) {
      showToast('Vui lòng kết nối Gmail và chọn Website trên Google Search Console trước.', 'error');
      return;
    }

    const prevSiteUrl = gscState.report?.siteUrl || '';
    const reqBody = {
      accountId: p.accountId,
      siteUrl: p.siteUrl,
      days: p.days,
      startDate: p.startDate,
      endDate: p.endDate,
      device: p.device,
      rowLimit: p.rowLimit,
      comparePrevious: p.comparePrevious,
      bypassCache: p.bypassCache,
    };

    const clientSig = JSON.stringify({ ...reqBody, bypassCache: false });
    if (!p.bypassCache && gscState.sessionLru.has(clientSig)) {
      const cached = gscState.sessionLru.get(clientSig);
      gscState.report = { ...cached, fromCache: true, cacheTier: 'client_0ms', elapsedMs: 0 };
      snapshotState.restoredByService.gsc = null;
      gscState.selectedQueries.clear();
      gscState.page = 1;
      if (prevSiteUrl && prevSiteUrl !== p.siteUrl) {
        gscState.pageUrlFilter = '';
        gscState.instantSeedQueries = [];
      }
      updateGscSpeedBadgeUi(gscState.report);
      renderGscEverything();
      if (gscState.pageUrlFilter) {
        loadGscSinglePageQueries(gscState.pageUrlFilter, false);
      }
      return;
    }

    const btn = document.getElementById('btnRunGscAnalyze');
    const wrap = document.getElementById('gscTableWrapSection');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang tải dữ liệu GSC...';
    }
    if (!gscState.pageUrlFilter) {
      wrap?.classList.add('is-loading');
    }

    try {
      const t0 = performance.now();
      const res = await apiFetch('/api/gsc/analyze', {
        method: 'POST',
        body: reqBody,
      });
      const roundtripMs = Math.round(performance.now() - t0);
      if (res.providers) updateProviderBadges(res.providers);
      const rep = res.report;
      if (rep) rep.clientRoundtripMs = roundtripMs;
      gscState.report = rep;
      snapshotState.restoredByService.gsc = null;
      gscState.selectedQueries.clear();
      gscState.page = 1;
      // Preserve active URL filter when reloading the same site; only clear when switching website!
      if (prevSiteUrl && prevSiteUrl !== p.siteUrl) {
        gscState.pageUrlFilter = '';
        gscState.instantSeedQueries = [];
      }

      if (rep) {
        if (gscState.sessionLru.has(clientSig)) gscState.sessionLru.delete(clientSig);
        gscState.sessionLru.set(clientSig, rep);
        while (gscState.sessionLru.size > 16) {
          const fk = gscState.sessionLru.keys().next().value;
          if (!fk) break;
          gscState.sessionLru.delete(fk);
        }
      }

      const hint = document.getElementById('gscLastSyncHint');
      if (hint && rep?.ranges) {
        const r = rep.ranges;
        hint.textContent = `Kỳ: ${fmtFullDateVi(r.startDate)} → ${fmtFullDateVi(r.endDate)} (${r.durationDays} ngày)${rep.fromCache ? ' • Từ bộ đệm nhanh' : ''}`;
      }

      updateGscSpeedBadgeUi(rep);
      renderGscEverything();
      if (gscState.pageUrlFilter) {
        loadGscSinglePageQueries(gscState.pageUrlFilter, p.bypassCache);
      }
      if (!opts.silentToast) {
        showToast(
          `Đã tải ${fmtNum(rep?.queries?.length || 0)} từ khóa & ${fmtNum(rep?.pages?.length || 0)} URL từ Search Console!`,
          'success'
        );
      }
    } catch (err) {
      showToast(err.message, 'error');
      syncGscControlBarUi();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig || '🚀 Tải & Phân tích GSC';
      }
      wrap?.classList.remove('is-loading');
    }
  }

  function syncGscTopModeUi() {
    const isUrlList = gscState.subView === 'url_list';
    document.getElementById('btnGscMode-overview')?.classList.toggle('active', !isUrlList);
    document.getElementById('btnGscMode-url_list')?.classList.toggle('active', isUrlList);

    const grid = document.getElementById('gscTopFormGrid');
    const limitField = document.getElementById('wrapGscRowLimitField');
    const overviewActions = document.getElementById('gscOverviewActionsRow');
    const subToggle = document.getElementById('gscSubViewToggle');
    const urlPanel = document.getElementById('gscUrlListPanel');
    const quickInp = document.getElementById('inpGscQuickSearch');

    if (grid) grid.classList.toggle('is-3col', isUrlList);
    if (limitField) limitField.style.display = isUrlList ? 'none' : '';
    if (overviewActions) overviewActions.style.display = isUrlList ? 'none' : 'flex';
    if (subToggle) subToggle.style.display = isUrlList ? 'none' : 'inline-flex';
    if (urlPanel && !isUrlList) urlPanel.style.display = 'none';
    if (quickInp) {
      quickInp.placeholder = isUrlList ? '🔍 Lọc nhanh URL trong danh sách...' : '🔍 Lọc nhanh Query hoặc URL...';
    }
  }

  function switchGscTopMode(mode) {
    if (mode === 'url_list') {
      if (gscState.subView !== 'url_list') {
        gscState.lastOverviewSubView = gscState.subView || 'queries';
      }
      setGscSubView('url_list');
    } else {
      const target =
        gscState.lastOverviewSubView && gscState.lastOverviewSubView !== 'url_list'
          ? gscState.lastOverviewSubView
          : 'queries';
      setGscSubView(target);
    }
  }

  function renderGscEverything() {
    const canBtn = document.getElementById('btnGscView-cannibal');
    if (canBtn) {
      canBtn.style.display = state.showInferred ? '' : 'none';
      if (!state.showInferred && gscState.subView === 'cannibal') {
        gscState.subView = 'queries';
        syncGscSubViewButtons();
      }
    }
    if (!state.showInferred && gscState.lens !== 'all') {
      gscState.lens = 'all';
    }
    syncSnapshotCountBadges();
    syncGscTopModeUi();

    if (gscState.subView === 'url_list') {
      const snapBanner = document.getElementById('gscSnapshotBanner');
      const kpiGrid = document.getElementById('gscKpiGrid');
      const trendCard = document.getElementById('gscTrendCard');
      const lensBar = document.getElementById('gscLensBar');
      if (snapBanner) snapBanner.style.display = 'none';
      if (kpiGrid) kpiGrid.style.display = 'none';
      if (trendCard) trendCard.style.display = 'none';
      if (lensBar) lensBar.style.display = 'none';
      applyGscFiltersAndRenderTable(false);
      return;
    }

    renderSnapshotActiveBanner('gsc');
    renderGscKpis();
    renderGscTrend();
    renderGscLensStrip();
    applyGscFiltersAndRenderTable(false);
  }

  function renderGscKpis() {
    const grid = document.getElementById('gscKpiGrid');
    if (!grid) return;
    const rep = gscState.report;
    if (!rep?.totals?.current) {
      grid.style.display = 'none';
      return;
    }
    const cur = rep.totals.current;
    const t = rep.totals;
    const showInf = Boolean(state.showInferred);
    grid.style.display = 'grid';
    grid.innerHTML = `
      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng số lượt người dùng nhấp chuột vào Website từ kết quả Google Search">Total Clicks</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(cur.clicks)}</span>
          ${rep.comparePrevious ? buildDeltaPillHtml(t.clicksDelta, t.clicksDeltaPct) : ''}
        </div>
        <div class="analytics-kpi-sub">Mobile: ${rep.devices?.mobile?.clicksPct || 0}% • Desktop: ${rep.devices?.desktop?.clicksPct || 0}%</div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng số lần link Website hiển thị trên trang kết quả tìm kiếm Google">Total Impressions</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num">${fmtNum(cur.impressions)}</span>
          ${rep.comparePrevious ? buildDeltaPillHtml(t.impressionsDelta, t.impressionsDeltaPct) : ''}
        </div>
        <div class="analytics-kpi-sub">${fmtNum(rep.queries?.length || 0)} Queries • ${fmtNum(rep.pages?.length || 0)} Pages</div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tỷ lệ nhấp trung bình = Total Clicks ÷ Total Impressions (%)">Average CTR</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--ok-text)">${cur.ctr}%</span>
          ${rep.comparePrevious && t.ctrDelta != null ? buildDeltaPillHtml(t.ctrDelta, null, false, '%') : ''}
        </div>
        <div class="analytics-kpi-sub">${showInf ? `${fmtNum(rep.opportunityCounts?.lowCtr || 0)} Queries Trang 1 có Low CTR (Tự suy)` : 'Tỷ lệ nhấp trung bình toàn kỳ'}</div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Vị trí thứ hạng trung bình của Website trên Google Search (càng nhỏ càng cao)">Average Position</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--warn-text)">#${cur.avgPosition || '-'}</span>
          ${rep.comparePrevious && t.positionDelta != null ? buildDeltaPillHtml(t.positionDelta, null, true) : ''}
        </div>
        <div class="analytics-kpi-sub">${showInf ? `🎯 ${fmtNum(rep.opportunityCounts?.quickWins || 0)} Quick Wins Pos 4–20 (Tự suy)` : 'Thứ hạng tìm kiếm trung bình toàn site'}</div>
      </div>
    `;
  }

  function renderGscTrend() {
    const rep = gscState.report;
    if (!rep?.dailyTimeline?.length) {
      const card = document.getElementById('gscTrendCard');
      if (card) card.style.display = 'none';
      return;
    }
    renderDailyAnalyticsSvgChart({
      containerId: 'gscTrendCard',
      title: `Daily Clicks & Impressions — ${rep.cleanDomain || rep.siteUrl}`,
      subtitle: 'Rê chuột vào từng ngày để xem Clicks, Impressions, CTR & Avg. Position',
      timeline: rep.dailyTimeline,
      barKey: 'impressions',
      barLabel: 'Impressions',
      barColor: '#60a5fa',
      lineKey: 'clicks',
      lineLabel: 'Clicks',
      lineColor: '#10b981',
      collapsed: gscState.chartCollapsed,
      toggleFnName: 'toggleGscChartCollapse',
      hoverTipBuilder: (pt) =>
        `${fmtFullDateVi(pt.date)} — Clicks: ${fmtNum(pt.clicks)} • Impressions: ${fmtNum(pt.impressions)} • CTR: ${pt.ctr}% • Position: #${pt.position}`,
    });
  }

  function toggleGscChartCollapse(event) {
    event?.stopPropagation();
    gscState.chartCollapsed = !gscState.chartCollapsed;
    try {
      window.localStorage?.setItem('kp_gsc_chart_collapsed', gscState.chartCollapsed ? '1' : '0');
    } catch {}
    renderGscTrend();
  }

  function renderGscLensStrip() {
    const bar = document.getElementById('gscLensBar');
    if (!bar) return;
    const rep = gscState.report;
    if (!rep || !rep.queries?.length || !state.showInferred || gscState.subView === 'url_list') {
      bar.style.display = 'none';
      return;
    }
    const oc = rep.opportunityCounts || {};
    const l = gscState.lens;
    bar.style.display = 'flex';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
        <span class="proj-stat-pill rank-filter-pill ${l === 'all' ? 'active' : ''}" onclick="setGscLens('all')" data-tip="Hiển thị toàn bộ từ khóa thực tế từ Search Console API">📌 All Queries: <b>${fmtNum(rep.queries.length)}</b></span>
        <span class="inferred-lens-group">
          <span class="prov-badge prov-inferred" data-tip="Các bộ lọc bên phải là gợi ý chẩn đoán TỰ SUY theo ngưỡng nội bộ trên số liệu GSC gốc (ẩn/hiện qua công tắc Hiện chỉ số Tự suy ở cột trái)">TỰ SUY</span>
          <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'quickWins' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setGscLens('quickWins')" data-tip="[Tự suy] Ngưỡng nội bộ: Hạng 3.5–20.5 và ≥ 15 Impressions (từ khóa tiệm cận dễ tối ưu lên Top 1–3)">🎯 Quick Wins (Pos 4–20): <b>${fmtNum(oc.quickWins || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'lowCtr' ? 'active' : ''}" style="color:var(--warn-text)" onclick="setGscLens('lowCtr')" data-tip="[Tự suy] Ngưỡng nội bộ: Hạng ≤ 3.5 có CTR < 7% hoặc Hạng 3.5–10.5 có CTR < 2.2%">⚡ Low CTR (Page 1): <b>${fmtNum(oc.lowCtr || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'cannibalized' ? 'active' : ''}" style="color:var(--err-text)" onclick="setGscLens('cannibalized')" data-tip="[Tự suy] Ngưỡng nội bộ: ≥ 15 Impressions và có ≥ 2 URL cùng chia ≥ 12% lượt hiển thị">⚠️ Cannibalization: <b>${fmtNum(oc.cannibalized || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'declining' ? 'active' : ''}" onclick="setGscLens('declining')" data-tip="[Tự suy] Ngưỡng nội bộ: Giảm ≥ 20% Clicks hoặc tụt ≥ 2 bậc hạng so với kỳ trước">📉 Declining: <b>${fmtNum(oc.declining || 0)}</b></span>
          <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'growing' ? 'active' : ''}" style="color:var(--pt-cat-text)" onclick="setGscLens('growing')" data-tip="[Tự suy] Ngưỡng nội bộ: Tăng ≥ 20% Clicks hoặc tăng ≥ 2 bậc hạng so với kỳ trước">📈 Growing: <b>${fmtNum(oc.growing || 0)}</b></span>
          ${oc.volumeGap > 0 ? `<span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'volumeGap' ? 'active' : ''}" style="color:var(--brand-tag-text)" onclick="setGscLens('volumeGap')" data-tip="[Tự suy] Ngưỡng nội bộ: Search Volume Ads ≥ 90 nhưng Impressions GSC < 40% Volume">💎 High Volume Gap: <b>${fmtNum(oc.volumeGap)}</b></span>` : ''}
        </span>
      </div>
    `;
  }

  function setGscLens(lensKey) {
    gscState.lens = gscState.lens === lensKey && lensKey !== 'all' ? 'all' : lensKey;
    if (gscState.lens === 'cannibalized' && gscState.subView === 'pages') {
      gscState.subView = 'queries';
    }
    gscState.page = 1;
    syncGscSubViewButtons();
    renderGscLensStrip();
    applyGscFiltersAndRenderTable(true);
  }

  function setGscSubView(view) {
    const prevWasUrlList = gscState.subView === 'url_list';
    if (view !== 'url_list') {
      gscState.lastOverviewSubView = view;
    }
    gscState.subView = view;
    gscState.page = 1;
    if (view === 'url_list') {
      if (!urlLookupState.gsc.rawText && urlLookupState.lastSharedText) {
        urlLookupState.gsc.rawText = urlLookupState.lastSharedText;
      }
      urlLookupState.gsc.page = 1;
    } else if (view === 'queries') {
      gscState.sortBy = 'clicks';
      gscState.sortDir = 'desc';
    } else if (view === 'pages') {
      gscState.sortBy = 'clicks';
      gscState.sortDir = 'desc';
    } else {
      gscState.sortBy = 'totalClicks';
      gscState.sortDir = 'desc';
    }
    syncGscSubViewButtons();
    if (prevWasUrlList !== (view === 'url_list')) {
      renderGscEverything();
    } else {
      syncGscTopModeUi();
      renderGscLensStrip();
      applyGscFiltersAndRenderTable(true);
    }
  }

  function syncGscSubViewButtons() {
    ['queries', 'pages', 'cannibal'].forEach((v) => {
      const btn = document.getElementById(`btnGscView-${v}`);
      if (btn) btn.classList.toggle('active', gscState.subView === v);
    });
  }

  function filterGscByPageUrl(encodedUrl, seedKeywords = null) {
    let decoded = '';
    if (encodedUrl) {
      try {
        decoded = decodeURIComponent(encodedUrl);
      } catch {
        decoded = String(encodedUrl);
      }
    }
    const cleanUrl = cleanGscUrlClient(decoded);
    gscState.pageUrlFilter = cleanUrl;
    if (!cleanUrl) {
      gscState.instantSeedQueries = [];
      gscState.pageSpecificLoadingKey = '';
    } else if (Array.isArray(seedKeywords) && seedKeywords.length > 0) {
      gscState.instantSeedQueries = seedKeywords.map((tk) => ({
        keyword: String(tk.keyword || '').trim().toLowerCase(),
        clicks: Number(tk.clicks || 0),
        impressions: Number(tk.impressions || 0),
        ctr: tk.impressions > 0 ? Math.round((Number(tk.clicks || 0) / Number(tk.impressions)) * 10000) / 100 : 0,
        position: Number(tk.position || 0),
        topPage: cleanUrl,
        avgMonthlySearches: tk.avgMonthlySearches ?? null,
        flags: {},
      }));
    } else if (gscState.report?.pages) {
      const targetPathKey = normalizeGscPathOnlyKey(cleanUrl);
      const hitPage = (gscState.report.pages || []).find(
        (pg) => normalizeGscPathOnlyKey(pg.url) === targetPathKey
      );
      gscState.instantSeedQueries = (hitPage?.topKeywords || []).map((tk) => ({
        keyword: String(tk.keyword || '').trim().toLowerCase(),
        clicks: Number(tk.clicks || 0),
        impressions: Number(tk.impressions || 0),
        ctr: tk.impressions > 0 ? Math.round((Number(tk.clicks || 0) / Number(tk.impressions)) * 10000) / 100 : 0,
        position: Number(tk.position || 0),
        topPage: cleanUrl,
        avgMonthlySearches: null,
        flags: {},
      }));
    }
    gscState.subView = 'queries';
    gscState.lastOverviewSubView = 'queries';
    gscState.lens = 'all';
    gscState.page = 1;
    syncGscSubViewButtons();
    renderGscEverything();
    if (cleanUrl) {
      loadGscSinglePageQueries(cleanUrl, false);
    }
  }

  function getActiveGscQueriesPool() {
    const rep = gscState.report;
    if (!gscState.pageUrlFilter) {
      return rep?.queries || [];
    }
    const sig = makeGscPageSpecificSig(gscState.pageUrlFilter);
    const pageSpec = gscState.pageSpecificQueriesMap.get(sig);
    if (pageSpec?.queries?.length) {
      return pageSpec.queries;
    }

    // Instant 0ms fallback while dedicated single-URL query is in-flight: match by canonical path + merge seed topKeywords
    const filterPathKey = normalizeGscPathOnlyKey(gscState.pageUrlFilter);
    const filterFullKey = normalizeGscUrlCompareKey(gscState.pageUrlFilter);
    const matchedMap = new Map();

    for (const it of rep?.queries || []) {
      const topMatches =
        it.topPage &&
        (normalizeGscPathOnlyKey(it.topPage) === filterPathKey ||
          normalizeGscUrlCompareKey(it.topPage) === filterFullKey);
      const compMatches =
        !topMatches &&
        (it.competingPages || []).some(
          (cp) =>
            normalizeGscPathOnlyKey(cp.url) === filterPathKey ||
            normalizeGscUrlCompareKey(cp.url) === filterFullKey
        );
      if (topMatches || compMatches) {
        matchedMap.set(it.keyword, it);
      }
    }

    for (const seed of gscState.instantSeedQueries || []) {
      if (seed?.keyword && !matchedMap.has(seed.keyword)) {
        matchedMap.set(seed.keyword, seed);
      }
    }

    return Array.from(matchedMap.values());
  }

  function onGscFilterChange() {
    gscState.searchQuery = (document.getElementById('inpGscQuickSearch')?.value || '').trim().toLowerCase();
    gscState.page = 1;
    urlLookupState.gsc.page = 1;
    applyGscFiltersAndRenderTable(true);
  }

  function setGscSort(col) {
    if (gscState.sortBy === col) {
      gscState.sortDir = gscState.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      gscState.sortBy = col;
      gscState.sortDir = col === 'position' || col === 'keyword' || col === 'url' ? 'asc' : 'desc';
    }
    applyGscFiltersAndRenderTable(false);
  }

  function goToGscPage(p) {
    gscState.page = p;
    applyGscFiltersAndRenderTable(false);
  }

  function changeGscPageSize(val) {
    gscState.pageSize = Number(val) || 50;
    gscState.page = 1;
    applyGscFiltersAndRenderTable(true);
  }

  function applyGscFiltersAndRenderTable() {
    const container = document.getElementById('gscTableContainer');
    const countEl = document.getElementById('lblGscTableCount');
    const chipWrap = document.getElementById('gscActivePageFilterChip');
    const enrichBtn = document.getElementById('btnGscEnrichMissingAds');
    const urlPanelEl = document.getElementById('gscUrlListPanel');
    if (!container) return;

    if (gscState.subView === 'url_list') {
      if (chipWrap) chipWrap.innerHTML = '';
      if (enrichBtn) enrichBtn.style.display = 'none';
      renderUrlListWorkspaceView('gsc');
      updateGscBulkDock();
      return;
    }
    if (urlPanelEl) urlPanelEl.style.display = 'none';

    const pageSpecSig = gscState.pageUrlFilter ? makeGscPageSpecificSig(gscState.pageUrlFilter) : '';
    const pageSpecHit = pageSpecSig ? gscState.pageSpecificQueriesMap.get(pageSpecSig) : null;
    const isPageSpecLoading = Boolean(pageSpecSig && gscState.pageSpecificLoadingKey === pageSpecSig);

    if (chipWrap) {
      if (gscState.pageUrlFilter) {
        const { pathPart } = formatReadableUrlParts(gscState.pageUrlFilter);
        const statusPill = isPageSpecLoading
          ? `<span class="ga4-speed-badge" style="margin-left:6px;">⏳ Đang tải đủ 100% từ khóa của URL...</span>`
          : pageSpecHit
            ? `<span class="ga4-speed-badge" style="margin-left:6px;" title="Đã truy vấn chuyên biệt 100% từ khóa thực tế của riêng URL này từ GSC">✅ Đầy đủ ${fmtNum(pageSpecHit.queries?.length || 0)} từ khóa của URL</span>`
            : '';
        chipWrap.innerHTML = `<span class="filter-chip" onclick="filterGscByPageUrl('')" title="Bấm để bỏ lọc theo URL và xem toàn site">URL: ${esc(pathPart)} ✕</span>${statusPill}`;
      } else {
        chipWrap.innerHTML = '';
      }
    }

    const rep = gscState.report;
    const hasInstantUrlRows =
      Boolean(gscState.pageUrlFilter) &&
      (Boolean(pageSpecHit?.queries?.length) || (gscState.instantSeedQueries?.length || 0) > 0);
    if (!rep && !hasInstantUrlRows) {
      if (countEl) countEl.textContent = isPageSpecLoading ? 'Đang tải...' : '0 dòng';
      if (enrichBtn) enrichBtn.style.display = 'none';
      document.getElementById('gscPaginationContainer').innerHTML = '';
      container.innerHTML = isPageSpecLoading
        ? `<div class="empty-state">⏳ Đang tải danh sách đầy đủ từ khóa GSC của URL <b>${esc(gscState.pageUrlFilter)}</b>...</div>`
        : `
        <div class="empty-state">
          <div style="font-size:16px;font-weight:600;color:var(--text);margin-bottom:6px;">Sẵn sàng phân tích Từ khóa thực tế từ Google Search Console</div>
          <div>Chọn <b>Website / Domain Property</b> ở thanh phía trên rồi bấm <b>🚀 Tải &amp; Phân tích GSC</b> để xem từ khóa lên Top, Quick Wins (Hạng 4–20), cảnh báo Trùng URL (Cannibalization) và đối chiếu Volume Google Ads!</div>
        </div>
      `;
      updateGscBulkDock();
      return;
    }

    const q = gscState.searchQuery;
    const dir = gscState.sortDir === 'asc' ? 1 : -1;
    const arrow = (col) => (gscState.sortBy === col ? (gscState.sortDir === 'desc' ? ' ↓' : ' ↑') : '');

    // SUB-VIEW 1: QUERIES
    if (gscState.subView === 'queries') {
      const basePool = getActiveGscQueriesPool();
      let rows = basePool.filter((it) => {
        if (gscState.lens === 'quickWins' && !it.flags?.isQuickWin) return false;
        if (gscState.lens === 'lowCtr' && !it.flags?.isLowCtr) return false;
        if (gscState.lens === 'cannibalized' && !it.flags?.isCannibalized) return false;
        if (gscState.lens === 'declining' && !it.flags?.isDeclining) return false;
        if (gscState.lens === 'growing' && !it.flags?.isGrowing) return false;
        if (gscState.lens === 'volumeGap' && !it.flags?.isVolumeGap) return false;
        if (q && !`${it.keyword} ${it.topPage || ''}`.toLowerCase().includes(q)) return false;
        return true;
      });

      rows.sort((a, b) => {
        const f = gscState.sortBy;
        if (f === 'keyword' || f === 'topPage') {
          return String(a[f] || '').localeCompare(String(b[f] || ''), 'vi') * dir;
        }
        if (f === 'organicSharePct') {
          const sa = resolveGscQueryOrganicShare(a, rep);
          const sb = resolveGscQueryOrganicShare(b, rep);
          const hasA = sa !== null && sa !== undefined;
          const hasB = sb !== null && sb !== undefined;
          if (!hasA && !hasB) return 0;
          if (!hasA) return 1;
          if (!hasB) return -1;
          return (Number(sa) - Number(sb)) * dir;
        }
        const va = a[f] != null ? Number(a[f]) : -999999;
        const vb = b[f] != null ? Number(b[f]) : -999999;
        return (va - vb) * dir;
      });

      gscState.filteredRows = rows;
      const missingAdsCount = rows.filter((r) => r.avgMonthlySearches == null).length;
      if (enrichBtn) {
        if (missingAdsCount > 0 && state.providers?.googleAds?.ready) {
          enrichBtn.style.display = 'inline-flex';
          enrichBtn.textContent = `📊 Đo Volume Ads (${fmtNum(Math.min(200, missingAdsCount))} từ thiếu)`;
        } else {
          enrichBtn.style.display = 'none';
        }
      }

      const totalPages = Math.max(1, Math.ceil(rows.length / gscState.pageSize));
      if (gscState.page > totalPages) gscState.page = totalPages;
      const offset = (gscState.page - 1) * gscState.pageSize;
      const slice = rows.slice(offset, offset + gscState.pageSize);
      gscState.currentPageRows = slice;

      if (countEl) {
        countEl.textContent =
          rows.length > 0
            ? `${fmtNum(offset + 1)}–${fmtNum(offset + slice.length)} / ${fmtNum(rows.length)} từ khóa`
            : '0 từ khóa';
      }

      if (slice.length === 0) {
        container.innerHTML = `<div class="empty-state">Không có từ khóa GSC nào khớp với bộ lọc hiện tại.</div>`;
        document.getElementById('gscPaginationContainer').innerHTML = '';
        updateGscBulkDock();
        return;
      }

      const allChecked = slice.every((it) => gscState.selectedQueries.has(it.keyword));
      const tbodyHtml = slice
        .map((it, idx) => {
          const encKw = encodeURIComponent(it.keyword);
          const checked = gscState.selectedQueries.has(it.keyword) ? 'checked' : '';
          const pos = Number(it.position || 0);
          const tierCls =
            pos <= 3.5 ? 'tier-top3' : pos <= 10.5 ? 'tier-top10' : pos <= 30.5 ? 'tier-page23' : 'tier-deep';

          const badges = [];
          if (state.showInferred) {
            if (it.flags?.isQuickWin) {
              badges.push('<span class="inferred-diag-tag" data-tip="[Tự suy] Ngưỡng nội bộ: Hạng 3.5–20.5 &amp; Impressions ≥ 15">🎯 Quick Win</span>');
            }
            if (it.flags?.isLowCtr) {
              badges.push('<span class="inferred-diag-tag" data-tip="[Tự suy] Ngưỡng nội bộ: Từ khóa Trang 1 có CTR thấp hơn kỳ vọng">⚡ Low CTR</span>');
            }
            if (it.flags?.isCannibalized) {
              badges.push(
                `<span class="inferred-diag-tag is-danger" style="cursor:pointer" onclick="setGscSubView('cannibal')" data-tip="[Tự suy] Ngưỡng nội bộ: Bị chia ≥ 12% Impressions cho ${it.competingUrlCount} URL — Bấm để xem">⚠️ ${it.competingUrlCount} URL</span>`
              );
            }
          }

          let urlHtml = '<span style="color:var(--text-muted);font-size:12px;">-</span>';
          if (it.topPage) {
            const cleanUrl = cleanSerpTrackingUrl(it.topPage);
            const { hostPart, pathPart } = formatReadableUrlParts(cleanUrl);
            const encUrl = encodeURIComponent(cleanUrl);
            urlHtml = `
              <div class="rank-url-main-row">
                <a class="rank-url-link" href="${esc(cleanUrl)}" target="_blank" rel="noopener" title="${esc(cleanUrl)}">
                  <span class="rank-url-host">${esc(hostPart)}</span><span class="rank-url-path">${esc(pathPart)}</span>
                  <span class="rank-url-ext">↗</span>
                </a>
                <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyAnalyticsText(event, '${encUrl}', this, 'URL')" title="Copy URL">${ICON_COPY_SVG}</button>
              </div>
            `;
          }

          const hasVol = it.avgMonthlySearches !== null && it.avgMonthlySearches !== undefined;
          const staleBadge = buildVolumeStaleBadgeHtml(it, false);
          const orgSharePct = resolveGscQueryOrganicShare(it, rep);
          const orgShareCls =
            orgSharePct != null && orgSharePct >= 25
              ? 'is-high'
              : orgSharePct != null && orgSharePct >= 8
                ? 'is-mid'
                : '';
          const gscPeriodDays = Math.max(1, Number(rep?.ranges?.durationDays || rep?.ranges?.days || 28));
          const orgShareCellHtml =
            orgSharePct != null
              ? `<span class="org-share-pct ${orgShareCls}" data-tip="[Ước tính tham khảo • ${gscPeriodDays} ngày]: ${fmtNum(it.impressions)} hiển thị GSC ÷ (Volume TB 12T Ads VN × ${gscPeriodDays}/30.44) = ${orgSharePct}%">${orgSharePct}%</span>`
              : `<span style="color:var(--text-muted);font-weight:400;" data-tip="${hasVol ? 'Volume Google Ads = 0 nên không tính % thị phần' : 'Bấm Đo Volume Ads để tính tỷ lệ % Organic Share'}">-</span>`;

          return `<tr>
            <td class="col-check">
              <label class="cell-check-hit">
                <input type="checkbox" ${checked} onchange="toggleGscQuerySelect('${encKw}', this.checked)" />
              </label>
            </td>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td>
              <div class="kw-cell">
                <div class="kw-title-row">
                  <span style="font-weight:600;color:var(--text)">${esc(it.keyword)}</span>
                  <button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${encKw}', this, 'từ khóa')">${ICON_COPY_SVG}</button>
                </div>
                ${badges.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:2px;">${badges.join('')}</div>` : ''}
              </div>
            </td>
            <td class="num">
              <div style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end;">
                ${rep?.comparePrevious && it.clicksDelta != null ? buildDeltaPillHtml(it.clicksDelta) : ''}
                <b style="font-size:13.5px;color:var(--primary)">${fmtNum(it.clicks)}</b>
              </div>
            </td>
            <td class="num">${fmtNum(it.impressions)}</td>
            <td class="num" style="font-weight:600;color:${state.showInferred && it.flags?.isLowCtr ? 'var(--warn-text)' : 'var(--text-secondary)'}">${it.ctr}%</td>
            <td class="col-rank-pos">
              <div style="display:inline-flex;flex-direction:column;align-items:center;gap:3px;">
                <div class="rank-pos-badge ${tierCls}" style="padding:3px 8px;min-width:56px;">
                  <span class="rank-pos-num">#${pos}</span>
                </div>
                ${rep?.comparePrevious && it.positionDelta != null && it.positionDelta !== 0 ? buildDeltaPillHtml(it.positionDelta, null, true) : ''}
              </div>
            </td>
            <td class="col-rank-url">${urlHtml}</td>
            <td class="num">
              <div class="vol-cell-inner">
                ${staleBadge}
                <span class="vol-num-val ${it.metricsFromArchive ? 'is-archived' : ''}">${hasVol ? fmtNum(it.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">-</span>'}</span>
              </div>
            </td>
            <td class="num">${orgShareCellHtml}</td>
          </tr>`;
        })
        .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th class="col-check">
                <label class="cell-check-hit">
                  <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="toggleGscSelectAllPage(this.checked)" />
                </label>
              </th>
              <th style="width:42px">#</th>
              <th onclick="setGscSort('keyword')" data-tip="Từ khóa thực tế người dùng gõ trên Google để thấy Website">Top Queries${arrow('keyword')}</th>
              <th class="num" onclick="setGscSort('clicks')" data-tip="Số lượt nhấp chuột vào Website từ kết quả tìm kiếm">Clicks${arrow('clicks')}</th>
              <th class="num" onclick="setGscSort('impressions')" data-tip="Số lần link Website hiển thị trên trang kết quả Google">Impressions${arrow('impressions')}</th>
              <th class="num" onclick="setGscSort('ctr')" data-tip="Tỷ lệ nhấp chuột = Clicks ÷ Impressions (%)">CTR${arrow('ctr')}</th>
              <th class="th-rank-pos" onclick="setGscSort('position')" data-tip="Vị trí thứ hạng trung bình của từ khóa trên Google">Position${arrow('position')}</th>
              <th class="th-rank-url" onclick="setGscSort('topPage')" data-tip="URL trang đích đang nhận nhiều lượt hiển thị nhất cho từ khóa này">Top Page (URL)${arrow('topPage')}</th>
              <th class="num" onclick="setGscSort('avgMonthlySearches')" data-tip="Lượng tìm kiếm trung bình/tháng toàn thị trường lấy trực tiếp từ Google Ads API">Search Volume (Ads)${arrow('avgMonthlySearches')}</th>
              <th class="num" onclick="setGscSort('organicSharePct')" data-tip="[Ước tính tham khảo] Tỷ lệ hiển thị tự nhiên = Impressions GSC ÷ (Volume TB 12T Google Ads × số ngày / 30.44) — không phải số gốc trực tiếp từ API">Organic Share (Ước tính)${arrow('organicSharePct')}</th>
            </tr>
          </thead>
          <tbody>${tbodyHtml}</tbody>
        </table>
      `;
      renderAnalyticsPagination('gscPaginationContainer', rows.length, gscState.page, gscState.pageSize, 'goToGscPage', 'từ khóa GSC');
      updateGscBulkDock();
      return;
    }

    if (enrichBtn) enrichBtn.style.display = 'none';

    // SUB-VIEW 2: PAGES
    if (gscState.subView === 'pages') {
      let rows = (rep.pages || []).filter((p) => !q || String(p.url || '').toLowerCase().includes(q));
      rows.sort((a, b) => {
        const f = gscState.sortBy;
        if (f === 'url') return String(a.url || '').localeCompare(String(b.url || ''), 'vi') * dir;
        return (Number(a[f] ?? 0) - Number(b[f] ?? 0)) * dir;
      });
      gscState.filteredRows = rows;

      const totalPages = Math.max(1, Math.ceil(rows.length / gscState.pageSize));
      if (gscState.page > totalPages) gscState.page = totalPages;
      const offset = (gscState.page - 1) * gscState.pageSize;
      const slice = rows.slice(offset, offset + gscState.pageSize);

      if (countEl) countEl.textContent = `${fmtNum(rows.length)} URL trang đích`;

      const tbodyHtml = slice
        .map((p, idx) => {
          const cleanUrl = cleanSerpTrackingUrl(p.url);
          const { hostPart, pathPart } = formatReadableUrlParts(cleanUrl);
          const encUrl = encodeURIComponent(cleanUrl);
          const topKwsHtml = (p.topKeywords || [])
            .slice(0, 4)
            .map(
              (k) =>
                `<span class="tag tag-cluster" style="margin:1px 2px;font-size:10.5px;">${esc(k.keyword)} <b>(${fmtNum(k.clicks)} • #${k.position})</b></span>`
            )
            .join('');

          return `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td style="max-width:430px;">
              <div class="rank-url-main-row">
                <a class="rank-url-link" href="${esc(cleanUrl)}" target="_blank" rel="noopener" title="${esc(cleanUrl)}">
                  <span class="rank-url-host">${esc(hostPart)}</span><span class="rank-url-path">${esc(pathPart)}</span>
                  <span class="rank-url-ext">↗</span>
                </a>
                <button type="button" class="mini-icon-btn" onclick="filterGscByPageUrl('${encUrl}')" title="Xem toàn bộ từ khóa đang kéo traffic cho URL này">🔍 Xem từ khóa</button>
              </div>
            </td>
            <td class="num">
              <div style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end;">
                ${rep.comparePrevious && p.clicksDelta != null ? buildDeltaPillHtml(p.clicksDelta, p.clicksDeltaPct) : ''}
                <b style="color:var(--primary)">${fmtNum(p.clicks)}</b>
              </div>
            </td>
            <td class="num">${fmtNum(p.impressions)}</td>
            <td class="num">${p.ctr}%</td>
            <td class="num"><b>#${p.position}</b></td>
            <td class="num"><b>${fmtNum(p.keywordCount)}</b></td>
            <td style="max-width:380px;">${topKwsHtml || '<span style="color:var(--text-muted);font-size:11.5px;">-</span>'}</td>
          </tr>`;
        })
        .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th onclick="setGscSort('url')" data-tip="Đường dẫn URL trang đích nhận truy cập từ Google Search">Pages (URL)${arrow('url')}</th>
              <th class="num" onclick="setGscSort('clicks')" data-tip="Tổng lượt nhấp chuột vào trang đích này từ Google">Clicks${arrow('clicks')}</th>
              <th class="num" onclick="setGscSort('impressions')" data-tip="Tổng số lần trang đích này hiển thị trên kết quả tìm kiếm">Impressions${arrow('impressions')}</th>
              <th class="num" onclick="setGscSort('ctr')" data-tip="Tỷ lệ nhấp trung bình của URL = Clicks ÷ Impressions (%)">CTR${arrow('ctr')}</th>
              <th class="num" onclick="setGscSort('position')" data-tip="Thứ hạng trung bình của URL trên các từ khóa đang lên Top">Position${arrow('position')}</th>
              <th class="num" onclick="setGscSort('keywordCount')" data-tip="Tổng số từ khóa khác nhau đang kéo hiển thị/nhấp chuột về URL này">Queries${arrow('keywordCount')}</th>
              <th data-tip="Các từ khóa mang lại nhiều lượt nhấp nhất cho URL trang đích này">Top Queries</th>
            </tr>
          </thead>
          <tbody>${tbodyHtml}</tbody>
        </table>
      `;
      renderAnalyticsPagination('gscPaginationContainer', rows.length, gscState.page, gscState.pageSize, 'goToGscPage', 'URL trang đích');
      updateGscBulkDock();
      return;
    }

    // SUB-VIEW 3: CANNIBALIZATION AUDIT
    let rows = (rep.cannibalization || []).filter(
      (c) => !q || `${c.keyword} ${c.primaryPage?.url || ''}`.toLowerCase().includes(q)
    );
    rows.sort((a, b) => (Number(a[gscState.sortBy] ?? 0) - Number(b[gscState.sortBy] ?? 0)) * dir);
    gscState.filteredRows = rows;

    const totalPages = Math.max(1, Math.ceil(rows.length / gscState.pageSize));
    if (gscState.page > totalPages) gscState.page = totalPages;
    const offset = (gscState.page - 1) * gscState.pageSize;
    const slice = rows.slice(offset, offset + gscState.pageSize);
    if (countEl) countEl.textContent = `${fmtNum(rows.length)} từ khóa trùng URL`;

    if (slice.length === 0) {
      container.innerHTML = `<div class="empty-state">🎉 Tuyệt vời! Không phát hiện từ khóa nào bị ăn thịt nội dung (Cannibalization) đáng kể trong kỳ này.</div>`;
      document.getElementById('gscPaginationContainer').innerHTML = '';
      updateGscBulkDock();
      return;
    }

    const tbodyHtml = slice
      .map((c, idx) => {
        const pri = c.primaryPage || {};
        const priParts = formatReadableUrlParts(pri.url || '');
        const secHtml = (c.secondaryPages || [])
          .map((s) => {
            const sp = formatReadableUrlParts(s.url || '');
            return `<div style="margin-bottom:4px;font-size:12px;">
              <a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--err-text);font-weight:600;text-decoration:none;">${esc(sp.pathPart)} ↗</a>
              <span style="color:var(--text-muted);font-size:11px;"> — Hạng <b>#${s.position}</b> • Chia <b>${s.sharePct}%</b> Imp (${fmtNum(s.impressions)} imp • ${fmtNum(s.clicks)} click)</span>
            </div>`;
          })
          .join('');

        return `<tr>
          <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
          <td>
            <b style="color:var(--text)">${esc(c.keyword)}</b>
            <div style="margin-top:3px;"><span class="rank-multi-url-pill">⚠️ ${c.urlCount} URL cùng tranh hạng</span></div>
          </td>
          <td class="num"><b style="color:var(--primary)">${fmtNum(c.totalClicks)}</b></td>
          <td class="num">${fmtNum(c.totalImpressions)}</td>
          <td style="max-width:340px;">
            <a href="${esc(pri.url)}" target="_blank" rel="noopener" style="color:var(--ok-text);font-weight:600;text-decoration:none;font-size:12.5px;">${esc(priParts.pathPart)} ↗</a>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">Hạng <b>#${pri.position}</b> • Giữ <b>${pri.sharePct}%</b> Imp (${fmtNum(pri.impressions)} imp • ${fmtNum(pri.clicks)} click)</div>
          </td>
          <td style="max-width:390px;">${secHtml}</td>
        </tr>`;
      })
      .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            <th data-tip="Từ khóa bị từ 2 URL trở lên trên cùng Website chia cắt lượt hiển thị">Query (Cannibalized)</th>
            <th class="num" onclick="setGscSort('totalClicks')" data-tip="Tổng lượt nhấp của từ khóa cộng gộp trên tất cả URL">Total Clicks${arrow('totalClicks')}</th>
            <th class="num" onclick="setGscSort('totalImpressions')" data-tip="Tổng lượt hiển thị của từ khóa cộng gộp trên tất cả URL">Total Impressions${arrow('totalImpressions')}</th>
            <th data-tip="URL chính đang nhận tỷ trọng hiển thị lớn nhất (nên chọn làm trang trụ cột)">Primary Page</th>
            <th data-tip="Các URL phụ đang tranh chấp thứ hạng (cân nhắc gộp bài, đặt Canonical hoặc Redirect 301)">Competing Pages</th>
          </tr>
        </thead>
        <tbody>${tbodyHtml}</tbody>
      </table>
    `;
    renderAnalyticsPagination('gscPaginationContainer', rows.length, gscState.page, gscState.pageSize, 'goToGscPage', 'từ khóa trùng URL');
    updateGscBulkDock();
  }

  function toggleGscQuerySelect(encodedKw, checked) {
    const kw = decodeURIComponent(encodedKw);
    if (checked) gscState.selectedQueries.add(kw);
    else gscState.selectedQueries.delete(kw);
    applyGscFiltersAndRenderTable();
  }

  function toggleGscSelectAllPage(checked) {
    for (const r of gscState.currentPageRows) {
      if (checked) gscState.selectedQueries.add(r.keyword);
      else gscState.selectedQueries.delete(r.keyword);
    }
    applyGscFiltersAndRenderTable();
  }

  function selectAllFilteredGscQueries() {
    if (gscState.subView !== 'queries') return;
    for (const r of gscState.filteredRows) {
      if (r.keyword) gscState.selectedQueries.add(r.keyword);
    }
    applyGscFiltersAndRenderTable();
  }

  function clearGscSelection() {
    gscState.selectedQueries.clear();
    applyGscFiltersAndRenderTable();
  }

  function updateGscBulkDock() {
    const dock = document.getElementById('gscBulkDock');
    const cntEl = document.getElementById('lblGscSelectedCount');
    const selAllBtn = document.getElementById('btnGscSelectAllFiltered');
    const tblExp = document.getElementById('btnGscTableExport');
    const topExp = document.getElementById('btnTopExportXlsx');
    const cnt = gscState.subView === 'queries' ? gscState.selectedQueries.size : 0;

    if (cntEl) cntEl.textContent = fmtNum(cnt);
    if (dock) dock.style.display = state.workspaceMode === 'gsc' && cnt > 0 ? 'flex' : 'none';
    if (selAllBtn) {
      const tot = gscState.filteredRows.length;
      if (cnt > 0 && tot > cnt) {
        selAllBtn.style.display = 'inline-flex';
        selAllBtn.textContent = `Chọn toàn bộ ${fmtNum(tot)} từ đang lọc`;
      } else {
        selAllBtn.style.display = 'none';
      }
    }
    const expLabel = cnt > 0 ? `Xuất dữ liệu (${fmtNum(cnt)})` : 'Xuất dữ liệu';
    if (tblExp) setExportButtonLabel(tblExp, expLabel);
    if (topExp && state.workspaceMode === 'gsc') {
      setExportButtonLabel(topExp, expLabel);
    }
  }

  async function enrichGscKeywordsWithAdsApi(targetKeywords) {
    if (!state.providers?.googleAds?.ready) {
      showToast('Vui lòng kết nối Google Ads API trong mục Cài đặt trước khi đo Volume trực tiếp.', 'error');
      return;
    }
    const btn = document.getElementById('btnGscEnrichMissingAds');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = `⏳ Đang đo Volume ${targetKeywords.length} từ...`;
    }
    try {
      const res = await apiFetch('/api/gsc/enrich-ads', {
        method: 'POST',
        body: { keywords: targetKeywords },
      });
      const map = new Map((res.items || []).map((it) => [String(it.keyword || '').toLowerCase(), it]));
      const periodDays = Math.max(
        1,
        Number(gscState.report?.ranges?.durationDays || gscState.report?.ranges?.days || 28)
      );
      const applyAdsHit = (q) => {
        const hit = map.get(q.keyword);
        if (!hit) return q;
        return {
          ...q,
          avgMonthlySearches: hit.avgMonthlySearches,
          organicSharePct: calcGscOrganicShare(q.impressions, hit.avgMonthlySearches, periodDays),
          monthly: hit.monthly || [],
          competition: hit.competition || q.competition,
          competitionIndex: hit.competitionIndex ?? q.competitionIndex,
          lowBid: hit.lowBid ?? q.lowBid,
          highBid: hit.highBid ?? q.highBid,
          metricsFromArchive: false,
          metricsArchivedAt: null,
        };
      };
      if (gscState.report?.queries) {
        gscState.report.queries = gscState.report.queries.map(applyAdsHit);
      }
      for (const [, pEntry] of gscState.pageSpecificQueriesMap.entries()) {
        if (Array.isArray(pEntry?.queries)) {
          pEntry.queries = pEntry.queries.map(applyAdsHit);
        }
      }
      renderGscEverything();
      showToast(`Đã cập nhật Volume Google Ads mới nhất cho ${map.size} từ khóa GSC!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function enrichMissingGscAdsTop() {
    const targets = gscState.filteredRows
      .filter((r) => r.avgMonthlySearches == null && r.keyword)
      .slice(0, 200)
      .map((r) => r.keyword);
    if (targets.length === 0) {
      showToast('Toàn bộ từ khóa đang lọc đều đã có số liệu Volume Google Ads!', 'info');
      return;
    }
    await enrichGscKeywordsWithAdsApi(targets);
  }

  async function enrichSelectedGscWithLiveAds() {
    const targets = Array.from(gscState.selectedQueries).slice(0, 300);
    if (targets.length === 0) return;
    await enrichGscKeywordsWithAdsApi(targets);
  }

  function pushGscSelectedToLiveRankCheck() {
    const targets = Array.from(gscState.selectedQueries);
    if (targets.length === 0) return;
    const dom = gscState.report?.cleanDomain || '';
    enterSerpListWorkspace(true);
    const ta = document.getElementById('inpSerpListKeywords');
    if (ta) ta.value = targets.join('\n');
    const domInp = document.getElementById('inpSerpListDomain');
    if (domInp && dom) domInp.value = dom;
    window.updateSerpListCounter?.();
    showToast(
      `Đã nạp ${fmtNum(targets.length)} từ khóa từ GSC${dom ? ` (Domain: ${dom})` : ''} sang khung Check Rank — Bấm "🚀 Bắt đầu Check Rank" để quét hạng thực tế hôm nay!`,
      'success'
    );
  }

  function saveGscSelectedToProject() {
    const rep = gscState.report;
    const pool = getActiveGscQueriesPool();
    if (pool.length === 0) return;
    const selectedSet = gscState.selectedQueries;
    const rows = pool.filter((q) => selectedSet.has(q.keyword));
    if (rows.length === 0) return;

    const mapped = rows.map((q) => ({
      keyword: q.keyword,
      avgMonthlySearches: q.avgMonthlySearches ?? null,
      monthly: q.monthly || [],
      competition: q.competition || 'UNSPECIFIED',
      competitionIndex: q.competitionIndex ?? null,
      lowBid: q.lowBid ?? null,
      highBid: q.highBid ?? null,
      metricsFromArchive: Boolean(q.metricsFromArchive),
      metricsArchivedAt: q.metricsArchivedAt || null,
      targetUrl: cleanGscUrlClient(q.topPage || gscState.pageUrlFilter || ''),
    }));
    openSaveToProjectModal(true, mapped, rep?.cleanDomain || '');
  }

  function copyGscSelectedKeywords() {
    const list = Array.from(gscState.selectedQueries);
    if (list.length === 0) return;
    copyTextToClipboard(list.join('\n'))
      .then(() => showToast(`Đã copy ${fmtNum(list.length)} từ khóa GSC!`, 'success'))
      .catch(() => showToast('Không thể copy.', 'error'));
  }

  async function exportGscExcel(forceSelectedOnly = false) {
    if (gscState.subView === 'url_list') {
      await exportUrlListExcel('gsc');
      return;
    }
    const rep = gscState.report;
    if (!rep) {
      showToast('Hãy bấm "Tải & Phân tích GSC" trước khi xuất file Excel.', 'error');
      return;
    }
    const pool = getActiveGscQueriesPool();
    const useSel = (forceSelectedOnly || gscState.selectedQueries.size > 0) && gscState.subView === 'queries';
    const exportQueries = useSel
      ? pool.filter((q) => gscState.selectedQueries.has(q.keyword))
      : gscState.subView === 'queries'
        ? gscState.filteredRows
        : pool;

    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `GSC-SEO-${buildAsciiFileSlug(rep.cleanDomain || rep.siteUrl || 'website')}-${dateTag}.xlsx`;

    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: 'gsc',
        showInferred: Boolean(state.showInferred),
        subView: gscState.subView,
        queries: exportQueries,
        pages: gscState.subView === 'pages' ? gscState.filteredRows : rep.pages,
        cannibalization: gscState.subView === 'cannibal' ? gscState.filteredRows : rep.cannibalization,
        gscReport: {
          siteUrl: rep.siteUrl,
          accountEmail: rep.accountEmail,
          ranges: rep.ranges,
          totals: rep.totals,
          devices: rep.devices,
        },
      }),
    });
    if (!resp.ok) throw new Error(`Lỗi xuất Excel GSC (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`Đã xuất báo cáo Search Console ra file Excel (.xlsx — 4 Sheet)!`, 'success');
  }

  function fmtShortArchDate(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${d.getFullYear()}`;
  }

  async function copyGscForGoogleSheets(forceSelectedOnly = false) {
    if (gscState.subView === 'url_list') {
      await copyUrlListForGoogleSheets('gsc');
      return;
    }
    const rep = gscState.report;
    if (!rep) {
      showToast('Hãy bấm "Tải & Phân tích GSC" trước khi sao chép dữ liệu.', 'error');
      return;
    }

    const rows2D = [];
    if (gscState.subView === 'pages') {
      const pages = gscState.filteredRows || rep.pages || [];
      rows2D.push(['#', 'Pages (URL)', 'Clicks', 'Δ Clicks (%)', 'Impressions', 'CTR (%)', 'Position', 'Queries', 'Top Queries']);
      pages.forEach((p, idx) => {
        const cleanUrl = cleanSerpTrackingUrl(p.url || '');
        const topKwStr = (p.topKeywords || []).map((k) => `${k.keyword} (${k.clicks} click • #${k.position})`).join(', ');
        rows2D.push([
          idx + 1,
          cleanUrl || p.url || '',
          Number(p.clicks || 0),
          p.clicksDelta != null ? Number(p.clicksDeltaPct || 0) : '',
          Number(p.impressions || 0),
          Number(p.ctr ?? 0),
          Number(p.position || 0),
          Number(p.keywordCount || 0),
          topKwStr,
        ]);
      });
    } else if (gscState.subView === 'cannibal') {
      const cannibal = gscState.filteredRows || rep.cannibalization || [];
      rows2D.push(['#', 'Query', 'Competing URLs', 'Total Clicks', 'Total Impressions', 'Primary Page', 'Competing Pages']);
      cannibal.forEach((c, idx) => {
        const pri = c.primaryPage || {};
        const priStr = pri.url ? `${pri.url} (#${pri.position} • ${pri.sharePct}% Imp • ${pri.clicks} click)` : '';
        const secStr = (c.secondaryPages || [])
          .map((s) => `${s.url} (#${s.position} • ${s.sharePct}% Imp • ${s.clicks} click)`)
          .join(' | ');
        rows2D.push([
          idx + 1,
          c.keyword || '',
          Number(c.urlCount || 2),
          Number(c.totalClicks || 0),
          Number(c.totalImpressions || 0),
          priStr,
          secStr,
        ]);
      });
    } else {
      const pool = getActiveGscQueriesPool();
      const useSel = forceSelectedOnly || gscState.selectedQueries.size > 0;
      const queries = useSel
        ? pool.filter((q) => gscState.selectedQueries.has(q.keyword))
        : gscState.filteredRows || pool;

      rows2D.push([
        '#',
        'Top Queries',
        'Clicks',
        'Δ Clicks',
        'Impressions',
        'CTR (%)',
        'Position',
        'Δ Position',
        'Top Page (URL)',
        'Search Volume (Ads)',
        'Organic Impression Share (%)',
        'Volume Source',
        ...(state.showInferred ? ['[Tự suy] SEO Opportunity Signals'] : []),
      ]);

      queries.forEach((q, idx) => {
        const hasVol = q.avgMonthlySearches !== null && q.avgMonthlySearches !== undefined;
        const orgShare = resolveGscQueryOrganicShare(q, rep);
        const volSrc = !hasVol
          ? ''
          : q.metricsFromArchive
            ? `Cũ (${fmtShortArchDate(q.metricsArchivedAt) || '>30d'})`
            : 'Mới (≤30 ngày)';
        const notes = [];
        if (q.flags?.isQuickWin) notes.push('Quick Win (Hạng 4-20)');
        if (q.flags?.isLowCtr) notes.push('CTR thấp (Tối ưu Title)');
        if (q.flags?.isCannibalized) notes.push(`Trùng ${q.competingUrlCount} URL`);
        if (q.flags?.isDeclining) notes.push('Đang tụt giảm');
        if (q.flags?.isGrowing) notes.push('Đang tăng trưởng');
        if (q.flags?.isVolumeGap) notes.push('Volume Ads cao >> Imp');

        rows2D.push([
          idx + 1,
          q.keyword || '',
          Number(q.clicks || 0),
          q.clicksDelta != null ? Number(q.clicksDelta) : '',
          Number(q.impressions || 0),
          Number(q.ctr ?? 0),
          Number(q.position || 0),
          q.positionDelta != null ? Number(q.positionDelta) : '',
          cleanSerpTrackingUrl(q.topPage || ''),
          hasVol ? Number(q.avgMonthlySearches) : '',
          orgShare != null ? Number(orgShare) : '',
          volSrc,
          ...(state.showInferred ? [notes.join(' | ')] : []),
        ]);
      });
    }

    if (rows2D.length <= 1) {
      showToast('Không có dòng dữ liệu GSC nào trong bảng hiện tại để sao chép.', 'error');
      return;
    }

    await (copyRows2DForGoogleSheets ? copyRows2DForGoogleSheets(rows2D) : copyTextToClipboard(rows2D.map((r) => r.join('\t')).join('\r\n')));
    showToast(
      `📋 Đã copy ${fmtNum(rows2D.length - 1)} dòng GSC dữ liệu thô — Sang Google Sheets bấm Ctrl + V để dán ngay!`,
      'success'
    );
  }

  function exportGscCsv(forceSelectedOnly = false) {
    if (gscState.subView === 'url_list') {
      exportUrlListCsv('gsc');
      return;
    }
    const rep = gscState.report;
    if (!rep) {
      showToast('Chưa có dữ liệu GSC để xuất CSV.', 'error');
      return;
    }
    const pool = getActiveGscQueriesPool();
    const useSel = (forceSelectedOnly || gscState.selectedQueries.size > 0) && gscState.subView === 'queries';
    const rows = useSel
      ? pool.filter((q) => gscState.selectedQueries.has(q.keyword))
      : gscState.subView === 'queries'
        ? gscState.filteredRows
        : pool;
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Query',
      'Clicks',
      'Δ Clicks',
      'Impressions',
      'CTR (%)',
      'Position',
      'Δ Position',
      'Top Page (URL)',
      'Search Volume (Ads)',
      'Organic Impression Share (%)',
    ];
    const lines = [headers.map(escCsv).join(',')];
    for (const r of rows) {
      const orgShare = resolveGscQueryOrganicShare(r, rep);
      lines.push(
        [
          r.keyword,
          r.clicks,
          r.clicksDelta ?? '',
          r.impressions,
          r.ctr,
          r.position,
          r.positionDelta ?? '',
          r.topPage || '',
          r.avgMonthlySearches ?? '',
          orgShare ?? '',
        ]
          .map(escCsv)
          .join(',')
      );
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GSC-Queries-${buildAsciiFileSlug(rep.cleanDomain || 'site')}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast(`Đã xuất ${fmtNum(rows.length)} dòng GSC ra file CSV!`, 'success');
  }

  // ==========================================================================
  // 5. DEDICATED WORKSPACE: GOOGLE ANALYTICS 4 (GA4)
  // ==========================================================================

  function resolveGa4TabAndWorkspaceMode(rawMode) {
    if (rawMode === 'custom_explorer' || rawMode === 'ga4_custom') {
      return { tab: 'custom_explorer', wsMode: 'ga4_custom' };
    }
    if (rawMode === 'full_funnel') {
      return { tab: 'full_funnel', wsMode: 'full_funnel' };
    }
    return { tab: 'standard', wsMode: 'ga4' };
  }

  async function enterGa4Workspace(modeOverride = '') {
    saveCurrentFeatureSession?.();
    const targetRaw =
      modeOverride ||
      window.localStorage?.getItem('kp_ga4_main_tab') ||
      ga4State.mainTab ||
      'standard';
    const { tab, wsMode } = resolveGa4TabAndWorkspaceMode(targetRaw);
    ga4State.mainTab = tab;
    state.workspaceMode = wsMode;
    state.activeProject = null;
    try {
      window.localStorage?.setItem('kp_ga4_main_tab', tab);
    } catch {}

    syncWorkspaceCardsUi();
    updateProjectHeader();
    renderProjectSidebar();
    syncAnalyticsSidebarAccountBox();

    const selDays = document.getElementById('selGa4Days');
    if (selDays && ga4State.daysPreset) {
      const hasOpt = Array.from(selDays.options || []).some((o) => o.value === ga4State.daysPreset);
      if (hasOpt) {
        selDays.value = ga4State.daysPreset;
        onChangeGa4DaysPreset(ga4State.daysPreset);
      }
    }

    ensureGa4SavedReportsLoaded();
    ensureAnalyticsSnapshotsLoaded();
    syncSnapshotCountBadges();
    syncSavedReportSidebarBadge();
    syncGa4ControlBarUi();
    renderGa4CustomViewsStrip();
    syncGa4SubViewButtons();
    renderGa4Everything();

    if (ga4State.selectedPropCombo && state.providers?.ga4?.totalProperties > 0) {
      if (ga4State.mainTab === 'custom_explorer') {
        if (!ga4State.explorer.report) {
          if (!ga4State.explorer.activeSavedId && ga4State.savedReports.length > 0) {
            await loadAndRunGa4SavedReport(ga4State.savedReports[0].id);
          } else {
            await executeGa4CustomReport(false);
          }
        }
      } else if (ga4State.mainTab === 'full_funnel') {
        if (!ga4State.funnel.report && state.providers?.gsc?.totalSites > 0) {
          await runFullFunnelAnalysis(false);
        }
      } else if (!ga4State.report) {
        await runGa4Analysis();
      }
    }
  }

  async function enterGa4StandardWorkspace() {
    await enterGa4Workspace('standard');
  }

  async function enterFullFunnelWorkspace() {
    await enterGa4Workspace('full_funnel');
  }

  async function enterGa4CustomExplorerWorkspace() {
    await enterGa4Workspace('custom_explorer');
  }

  function syncGa4ControlBarUi() {
    const ga4Info = state.providers?.ga4 || { accounts: [], configured: false, totalProperties: 0 };
    const gscInfo = state.providers?.gsc || { accounts: [], configured: false, totalSites: 0 };
    const badge = document.getElementById('ga4ConnBadge');
    const titleEl = document.getElementById('lblGa4CtrlCardTitle');
    const speedBadge = document.getElementById('lblGa4FunnelSpeedBadge');
    const onboard = document.getElementById('ga4OnboardingBox');
    const dailyWrap = document.getElementById('ga4DailyControlsWrap');
    const topGrid = document.getElementById('ga4TopFormGrid');
    const wrapFunnelGsc = document.getElementById('wrapFunnelGscField');
    const funnelGscWrap = document.getElementById('ga4FunnelGscSelectWrap');
    const wrapScope = document.getElementById('wrapGa4ScopeField');
    const wrapLimit = document.getElementById('wrapGa4LimitField');
    const syncIconBtn = document.getElementById('btnSyncGa4Props');
    const tableWrap = document.getElementById('ga4TableWrapSection');
    const sel = document.getElementById('selGa4PropertyId');

    const isExplorer = ga4State.mainTab === 'custom_explorer';
    const isFunnel = ga4State.mainTab === 'full_funnel';
    const isStd = !isExplorer && !isFunnel;

    const isAdmin = !state.auth || Boolean(state.auth.isAdmin);
    const canSelfGa4 = isAdmin || Boolean(ga4Info.canSelfConnect);
    const canSelfGsc = isAdmin || Boolean(gscInfo.canSelfConnect);
    const hasOwnGa4Acc = (ga4Info.accounts || []).some((a) => a.isOwnAccount);

    const errAcc = (ga4Info.accounts || []).find((a) => a.lastError);
    const isDailyReady = Boolean(ga4Info.hasClientCredentials && ga4Info.configured && ga4Info.totalProperties > 0);
    const isGscReadyForFunnel = Boolean(gscInfo.configured && gscInfo.totalSites > 0);

    const topModeTabs = document.getElementById('ga4TopModeTabs');
    const btnModeOv = document.getElementById('btnGa4Mode-overview');
    const btnModeUrl = document.getElementById('btnGa4Mode-url_list');
    const overviewActionsRow = document.getElementById('ga4OverviewActionsRow');
    const ga4UrlPanel = document.getElementById('ga4UrlListPanel');
    const funnelUrlPanel = document.getElementById('funnelUrlListPanel');
    const ga4ViewHdr = document.getElementById('ga4ViewTabsHeader');

    const isUrlListActive =
      (isStd && ga4State.subView === 'url_list') || (isFunnel && ga4State.funnel.lens === 'url_list');

    if (topModeTabs && titleEl) {
      if (isExplorer) {
        topModeTabs.style.display = 'none';
        titleEl.style.display = '';
        titleEl.textContent = '🧩 Thiết kế & Lưu trữ Bảng Báo cáo Tùy chỉnh (GA4 Explorer)';
      } else {
        topModeTabs.style.display = 'flex';
        titleEl.style.display = 'none';
        if (btnModeOv) {
          btnModeOv.textContent = isFunnel ? '1. Phân tích Toàn Phễu (GSC × GA4)' : '1. Phân tích Toàn Website (GA4)';
          btnModeOv.classList.toggle('active', !isUrlListActive);
        }
        if (btnModeUrl) {
          btnModeUrl.textContent = isFunnel ? '2. Tra cứu List URL Hàng loạt (GSC × GA4)' : '2. Tra cứu List URL Hàng loạt';
          btnModeUrl.classList.toggle('active', isUrlListActive);
        }
      }
    } else if (titleEl) {
      titleEl.textContent = isFunnel
        ? '🔗 Phân tích Toàn Phễu SEO (Search Console ⇄ Analytics 4 × Volume Ads)'
        : isExplorer
          ? '🧩 Thiết kế & Lưu trữ Bảng Báo cáo Tùy chỉnh (GA4 Explorer)'
          : '📊 Phân tích Trang Đích SEO & Chuyển đổi (GA4)';
    }

    if (overviewActionsRow) {
      overviewActionsRow.style.display = !isExplorer && isUrlListActive ? 'none' : 'flex';
    }
    if (ga4UrlPanel && !(isStd && ga4State.subView === 'url_list')) {
      ga4UrlPanel.style.display = 'none';
    }
    if (funnelUrlPanel && !(isFunnel && ga4State.funnel.lens === 'url_list')) {
      funnelUrlPanel.style.display = 'none';
    }
    if (ga4ViewHdr) {
      ga4ViewHdr.style.display = isStd && ga4State.subView === 'url_list' ? 'none' : '';
    }

    if (speedBadge && !isFunnel) {
      speedBadge.style.display = 'none';
    }

    if (badge) {
      if (isFunnel && isDailyReady) {
        if (isGscReadyForFunnel) {
          badge.className = 'status-pop-badge on';
          badge.textContent = `GSC (${gscInfo.totalSites} web) ⇄ GA4 (${ga4Info.totalProperties} Prop)`;
        } else {
          badge.className = 'status-pop-badge warn';
          badge.textContent = 'Chờ kết nối GSC';
        }
      } else if (isDailyReady) {
        badge.className = 'status-pop-badge on';
        badge.textContent = isAdmin
          ? `${ga4Info.accountCount} Gmail • ${ga4Info.totalProperties} Property`
          : `${ga4Info.totalProperties} Property khả dụng`;
      } else if (ga4Info.hasClientCredentials && !ga4Info.configured) {
        badge.className = 'status-pop-badge warn';
        badge.textContent = canSelfGa4 ? 'Chờ kết nối Gmail' : 'Chưa được cấp Property';
      } else {
        badge.className = 'status-pop-badge off';
        badge.textContent = isAdmin ? 'Thiết lập lần đầu' : 'Chưa khả dụng';
      }
    }

    if (dailyWrap) dailyWrap.style.display = isDailyReady ? 'flex' : 'none';
    if (syncIconBtn) syncIconBtn.style.display = isDailyReady && (isAdmin || (canSelfGa4 && hasOwnGa4Acc)) ? 'inline-flex' : 'none';

    if (topGrid) {
      topGrid.classList.toggle('is-funnel-grid', isFunnel);
      topGrid.classList.toggle('is-explorer-grid', isExplorer);
      topGrid.classList.toggle('is-3col', isStd && ga4State.subView === 'url_list');
    }
    if (wrapFunnelGsc) {
      wrapFunnelGsc.style.display = isFunnel ? '' : 'none';
    }
    if (isFunnel && funnelGscWrap) {
      funnelGscWrap.innerHTML = buildFunnelGscSelectHtml(ga4State.funnel.report);
    }
    if (wrapScope) wrapScope.style.display = isStd ? '' : 'none';
    if (wrapLimit) wrapLimit.style.display = isStd && ga4State.subView !== 'url_list' ? '' : 'none';

    if (tableWrap) {
      tableWrap.style.display = isStd && (isDailyReady || ga4State.report) ? '' : 'none';
    }
    const funnelWrap = document.getElementById('ga4FullFunnelSection');
    if (funnelWrap) {
      funnelWrap.style.display = isFunnel && (isDailyReady || ga4State.funnel.report) ? 'flex' : 'none';
    }
    const explorerWrap = document.getElementById('ga4ExplorerSection');
    if (explorerWrap) {
      explorerWrap.style.display = isExplorer && (isDailyReady || ga4State.explorer.report) ? 'flex' : 'none';
    }

    syncSavedReportSidebarBadge();

    const aiAuditBtn = document.getElementById('btnRunFunnelAiAudit');
    if (aiAuditBtn) aiAuditBtn.style.display = isFunnel ? 'inline-flex' : 'none';

    const saveSnapBtn = document.getElementById('btnSaveGa4Snapshot');
    if (saveSnapBtn) saveSnapBtn.style.display = isExplorer ? 'none' : 'inline-flex';
    const openSnapBtn = document.getElementById('btnOpenGa4Snapshots');
    if (openSnapBtn) openSnapBtn.style.display = isExplorer ? 'none' : 'inline-flex';

    const cmpTextEl = document.getElementById('lblGa4ComparePrevText');
    if (cmpTextEl) {
      cmpTextEl.textContent = isFunnel
        ? 'Đối chiếu kỳ trước'
        : isExplorer
          ? 'So sánh kỳ trước (Δ %)'
          : 'So sánh với kỳ trước (Δ Sessions % / Content Decay)';
    }

    const topRunBtn = document.getElementById('btnRunGa4Analyze');
    if (topRunBtn && !topRunBtn.disabled) {
      topRunBtn.textContent = isExplorer
        ? '⚡ Tạo & Xem Bảng Dữ Liệu'
        : isFunnel
          ? '🔗 Tải & Phân tích Toàn Phễu'
          : '🚀 Tải & Phân tích GA4';
    }
    syncSnapshotCountBadges();

    if (onboard) {
      if (isDailyReady && !errAcc) {
        if (isFunnel && !isGscReadyForFunnel) {
          onboard.style.display = 'block';
          onboard.innerHTML = `
            <div class="onboard-title" style="color:var(--warn-text);">🔗 Kết nối thêm Google Search Console để ghép Toàn Phễu GSC × GA4</div>
            <div>GA4 đã sẵn sàng, ${canSelfGsc ? 'bạn chỉ cần kết nối tài khoản Gmail có quyền xem Search Console' : 'tài khoản của bạn cần được Quản trị viên cấp thêm Website GSC'} để ghép Thứ hạng/Clicks GSC với Phiên/Chuyển đổi GA4 trên từng URL.</div>
            <div class="onboard-actions">
              ${
                canSelfGsc
                  ? gscInfo.hasClientCredentials
                    ? `<button type="button" class="btn-sm" onclick="startIndependentSeoOAuth('gsc')">🔑 + Kết nối Gmail GSC</button>`
                    : isAdmin
                      ? `<button type="button" class="btn-sm" onclick="openSeoOAuthSettingsModal('gsc')">⚙ Thiết lập Cổng OAuth GSC</button>`
                      : ''
                  : ''
              }
              <button type="button" class="btn-sm btn-secondary" onclick="enterGscWorkspace()">📈 Mở tab Search Console</button>
            </div>
          `;
        } else {
          onboard.style.display = 'none';
        }
      } else if (!isAdmin) {
        onboard.style.display = 'block';
        if (errAcc && errAcc.isOwnAccount) {
          onboard.innerHTML = `
            <div class="onboard-title" style="color:var(--warn-text);">⚠️ Cần kiểm tra quyền trên tài khoản ${esc(errAcc.email)}</div>
            <div>${esc(errAcc.lastError)}</div>
            <div class="onboard-actions">
              <button type="button" class="btn-sm" onclick="syncGa4PropertiesUi()">↻ Đồng bộ lại Property</button>
              <button type="button" class="btn-sm btn-secondary" onclick="promptManualGa4Property()">➕ Nhập thủ công mã Property ID</button>
            </div>
          `;
        } else if (canSelfGa4 && ga4Info.hasClientCredentials) {
          onboard.innerHTML = `
            <div class="onboard-title">📊 Kết nối Google Analytics 4 (GA4) của riêng bạn</div>
            <div>Chọn tài khoản Gmail có quyền xem GA4 Property và nhớ <b>tích chọn ô vuông ☑ cấp quyền đọc Google Analytics</b> (nếu thấy cảnh báo Google chưa xác minh → bấm <b>Nâng cao → Tiếp tục</b>).</div>
            <div class="onboard-actions">
              <button type="button" onclick="startIndependentSeoOAuth('ga4')">🔑 + Kết nối Gmail GA4 của tôi</button>
              ${hasOwnGa4Acc ? `<button type="button" class="btn-sm btn-secondary" onclick="syncGa4PropertiesUi()">↻ Quét lại Property</button><button type="button" class="btn-sm btn-secondary" onclick="promptManualGa4Property()">➕ Nhập mã Property ID</button>` : ''}
            </div>
          `;
        } else {
          onboard.innerHTML = `
            <div class="onboard-title">ℹ️ Chưa có GA4 Property nào khả dụng</div>
            <div>${canSelfGa4 && !ga4Info.hasClientCredentials ? 'Quản trị viên (Admin) chưa thiết lập cổng Google Cloud OAuth cho GA4.' : 'Tài khoản của bạn chưa được Quản trị viên cấp quyền xem GA4 Property nào. Vui lòng liên hệ Admin.'}</div>
          `;
        }
      } else if (!ga4Info.hasClientCredentials) {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-step-pill">Bước 1 / 2 • Chỉ cài đặt 1 lần đầu tiên</div>
          <div class="onboard-title">Thiết lập Cổng Google Cloud OAuth cho Google Analytics 4</div>
          <div>Bạn có thể <b>tận dụng chung cổng khóa với GSC</b> (nếu GSC &amp; GA4 cùng 1 mail / Project) hoặc <b>tách khóa OAuth riêng</b> cho GA4. Hoàn tất xong bảng này sẽ tự ẩn đi.</div>
          <div class="onboard-actions">
            <button type="button" onclick="openSeoOAuthSettingsModal('ga4')">⚙ Mở Cài đặt Cổng OAuth GA4</button>
          </div>
        `;
      } else if (!ga4Info.configured) {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-step-pill">Bước 2 / 2 • ${ga4Info.sharesGscGateway ? 'Đang tận dụng chung cổng GSC' : 'Khóa GA4 Riêng'}${ga4Info.oauthProjectNumber ? ' (#' + esc(ga4Info.oauthProjectNumber) + ')' : ''}</div>
          <div class="onboard-title">Kết nối tài khoản Gmail xem Google Analytics 4</div>
          <div>Chọn tài khoản Gmail có quyền xem GA4 Property và nhớ <b>tích chọn ô vuông ☑ cấp quyền đọc Google Analytics</b> trên màn hình Google.</div>
          <div class="onboard-actions">
            <button type="button" onclick="startIndependentSeoOAuth('ga4')">🔑 + Kết nối Gmail GA4</button>
            <button type="button" class="btn-sm btn-secondary" onclick="openSeoOAuthSettingsModal('ga4')">⚙ Cấu hình cổng OAuth GA4</button>
          </div>
        `;
      } else if (errAcc) {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-title" style="color:var(--warn-text);">⚠️ Cần kiểm tra quyền trên tài khoản ${esc(errAcc.email)}</div>
          <div>${linkifyGoogleCloudUrl(errAcc.lastError)}</div>
          <div class="onboard-actions">
            <button type="button" class="btn-sm" onclick="syncGa4PropertiesUi()">↻ Đồng bộ lại Property</button>
            <button type="button" class="btn-sm btn-secondary" onclick="promptManualGa4Property()">➕ Nhập thủ công mã Property ID</button>
            <button type="button" class="btn-sm btn-secondary" onclick="openSeoOAuthSettingsModal('ga4')">⚙ Cấu hình cổng OAuth GA4</button>
          </div>
        `;
      } else {
        onboard.style.display = 'block';
        onboard.innerHTML = `
          <div class="onboard-title">ℹ️ Chưa tìm thấy GA4 Property nào trên Gmail vừa nối</div>
          <div>Bạn có thể quét đồng bộ lại, nhập trực tiếp mã số GA4 Property ID hoặc kết nối một Gmail khác.</div>
          <div class="onboard-actions">
            <button type="button" class="btn-sm" onclick="syncGa4PropertiesUi()">↻ Quét lại Property</button>
            <button type="button" class="btn-sm btn-secondary" onclick="promptManualGa4Property()">➕ Nhập mã Property ID</button>
            <button type="button" class="btn-sm btn-secondary" onclick="startIndependentSeoOAuth('ga4')">🔑 + Kết nối Gmail khác</button>
          </div>
        `;
      }
    }

    if (sel) {
      const options = [];
      for (const acc of ga4Info.accounts || []) {
        const tag = formatAnalyticsAccOwnerLabel(acc, isAdmin);
        for (const prop of acc.resources || []) {
          const val = `${acc.id}||${prop.propertyId}`;
          options.push({
            val,
            label: `📊 ${prop.fullLabel || prop.displayName} — [${tag}]`,
          });
        }
      }

      if (options.length === 0) {
        sel.innerHTML = '<option value="">-- Chưa có GA4 Property --</option>';
      } else {
        const hasSaved = options.some((o) => o.val === ga4State.selectedPropCombo);
        if (!hasSaved) {
          ga4State.selectedPropCombo = options[0].val;
          try {
            window.localStorage?.setItem('kp_ga4_prop', ga4State.selectedPropCombo);
          } catch {}
        }
        sel.innerHTML =
          options
            .map(
              (o) =>
                `<option value="${esc(o.val)}" ${o.val === ga4State.selectedPropCombo ? 'selected' : ''}>${esc(o.label)}</option>`
            )
            .join('') +
          (isAdmin || (canSelfGa4 && hasOwnGa4Acc)
            ? '<option value="__manual__">➕ Nhập thêm mã Property ID khác...</option>'
            : '');
      }
    }
  }

  function onChangeGa4PropertySelect(val) {
    if (val === '__manual__') {
      const sel = document.getElementById('selGa4PropertyId');
      if (sel) sel.value = ga4State.selectedPropCombo || '';
      promptManualGa4Property();
      return;
    }
    ga4State.selectedPropCombo = val;
    try {
      window.localStorage?.setItem('kp_ga4_prop', val);
    } catch {}
    if (ga4State.mainTab === 'custom_explorer') {
      renderGa4BuilderPickers();
    }
  }

  function onChangeGa4DaysPreset(val) {
    ga4State.daysPreset = val || '28';
    try {
      window.localStorage?.setItem('kp_ga4_days_preset', ga4State.daysPreset);
    } catch {}
    const row = document.getElementById('ga4CustomDateRow');
    if (!row) return;
    if (val === 'custom') {
      row.style.display = 'grid';
      const endInp = document.getElementById('inpGa4EndDate');
      const startInp = document.getElementById('inpGa4StartDate');
      if (endInp && !endInp.value) {
        const now = new Date();
        const endD = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const startD = new Date(endD.getFullYear(), endD.getMonth(), endD.getDate() - 27);
        endInp.value = endD.toISOString().slice(0, 10);
        if (startInp) startInp.value = startD.toISOString().slice(0, 10);
      }
    } else {
      row.style.display = 'none';
      if (ga4State.mainTab === 'standard' && ga4State.subView === 'url_list' && urlLookupState.ga4.result && !urlLookupState.ga4.isDraftingNew) {
        runUrlListLookup('ga4', false);
      } else if (ga4State.mainTab === 'full_funnel' && ga4State.funnel.lens === 'url_list' && urlLookupState.full_funnel.result && !urlLookupState.full_funnel.isDraftingNew) {
        runUrlListLookup('full_funnel', false);
      }
    }
  }

  async function syncGa4PropertiesUi() {
    const btn = document.getElementById('btnSyncGa4Props');
    const orig = btn ? btn.textContent : '↻';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳';
    }
    try {
      const res = await apiFetch('/api/ga4/accounts/sync', { method: 'POST', body: {} });
      if (res.providers) updateProviderBadges(res.providers);
      syncAnalyticsSidebarAccountBox();
      syncGa4ControlBarUi();
      if (res.syncError) {
        showToast(res.syncError, 'error');
      } else {
        showToast(`Đã đồng bộ ${res.ga4?.totalProperties || 0} GA4 Property!`, 'success');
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

  async function promptManualGa4Property() {
    if (!state.providers?.ga4?.configured) {
      showToast('Hãy bấm "🔑 + Kết nối Gmail GA4" trước khi thêm mã Property ID.', 'error');
      return;
    }
    const values = await window.openQuickInputDialog?.({
      title: 'Thêm GA4 Property Thủ công',
      subtitle: 'Dùng khi tài khoản Gmail có quyền đọc Property nhưng Admin API chưa tự liệt kê.',
      confirmText: '+ Thêm Property',
      fields: [
        {
          key: 'propertyId',
          label: 'Mã số GA4 Property ID',
          placeholder: 'VD: 284610860 (xem trong GA4 Admin → Property Details)',
          required: true,
        },
        {
          key: 'displayName',
          label: 'Tên gợi nhớ Website / Property',
          value: 'Website GA4',
          placeholder: 'VD: example.com – GA4',
          required: true,
        },
      ],
    });
    if (!values?.propertyId) return;
    const rawId = values.propertyId;
    const rawName = values.displayName || 'Website GA4';
    try {
      const res = await apiFetch('/api/ga4/properties/manual', {
        method: 'POST',
        body: { propertyId: rawId, displayName: rawName },
      });
      if (res.providers) updateProviderBadges(res.providers);
      syncGa4ControlBarUi();
      showToast('Đã thêm GA4 Property thành công!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function runGa4Analysis() {
    if (ga4State.mainTab === 'custom_explorer') {
      const bypass = Boolean(document.getElementById('chkGa4BypassCache')?.checked);
      await executeGa4CustomReport(bypass);
      return;
    }
    if (ga4State.mainTab === 'full_funnel') {
      const bypass = Boolean(document.getElementById('chkGa4BypassCache')?.checked);
      await runFullFunnelAnalysis(bypass);
      return;
    }
    const combo = document.getElementById('selGa4PropertyId')?.value || ga4State.selectedPropCombo;
    if (!combo || !combo.includes('||')) {
      showToast('Vui lòng kết nối Gmail và chọn GA4 Property trước khi phân tích.', 'error');
      return;
    }
    const [accountId, propertyId] = combo.split('||');
    const channelScope = document.getElementById('selGa4ChannelScope')?.value || 'organic';
    const daysVal = document.getElementById('selGa4Days')?.value || '28';
    const isCustom = daysVal === 'custom';
    const startDate = isCustom ? document.getElementById('inpGa4StartDate')?.value || '' : '';
    const endDate = isCustom ? document.getElementById('inpGa4EndDate')?.value || '' : '';
    const rowLimit = Number(document.getElementById('selGa4RowLimit')?.value || 2000);
    const comparePrevious = Boolean(document.getElementById('chkGa4ComparePrev')?.checked);
    const bypassCache = Boolean(document.getElementById('chkGa4BypassCache')?.checked);

    const btn = document.getElementById('btnRunGa4Analyze');
    const wrap = document.getElementById('ga4TableWrapSection');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang tải dữ liệu GA4...';
    }
    wrap?.classList.add('is-loading');

    try {
      const res = await apiFetch('/api/ga4/analyze', {
        method: 'POST',
        body: {
          accountId,
          propertyId,
          channelScope,
          preset: daysVal,
          days: /^\d+$/.test(daysVal) ? Number(daysVal) : 28,
          startDate,
          endDate,
          rowLimit,
          comparePrevious,
          bypassCache,
          gscSiteCombo: ga4State.linkedGscCombo || '',
        },
      });
      if (res.providers) updateProviderBadges(res.providers);
      ga4State.report = res.report;
      snapshotState.restoredByService.ga4 = null;
      ga4State.selectedTerms.clear();
      ga4State.page = 1;

      const hint = document.getElementById('ga4LastSyncHint');
      if (hint && res.report?.ranges) {
        const r = res.report.ranges;
        const gscTag = res.report?.gscLinkedSite?.siteUrl
          ? ` • 🔗 GSC: ${res.report.gscLinkedSite.siteUrl}`
          : '';
        hint.textContent = `Kỳ: ${fmtFullDateVi(r.startDate)} → ${fmtFullDateVi(r.endDate)} (${r.durationDays} ngày)${gscTag}${res.report.fromCache ? ' • Từ bộ đệm nhanh' : ''}`;
      }

      renderGa4Everything();
      showToast(
        `Đã tải báo cáo GA4 (${fmtNum(res.report?.landingPages?.length || 0)} Landing Pages • ${fmtNum(res.report?.sourceMediums?.length || 0)} Nguồn)!`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
      syncGa4ControlBarUi();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
      wrap?.classList.remove('is-loading');
    }
  }

  function switchGa4TopMode(mode) {
    if (ga4State.mainTab === 'full_funnel') {
      if (mode === 'url_list') {
        if (ga4State.funnel.lens !== 'url_list') {
          ga4State.funnel.lastOverviewLens = ga4State.funnel.lens || 'all';
        }
        setGa4FunnelLens('url_list');
      } else {
        const target =
          ga4State.funnel.lastOverviewLens && ga4State.funnel.lastOverviewLens !== 'url_list'
            ? ga4State.funnel.lastOverviewLens
            : 'all';
        setGa4FunnelLens(target);
      }
      return;
    }

    if (mode === 'url_list') {
      if (ga4State.subView !== 'url_list') {
        ga4State.lastOverviewSubView = ga4State.subView || 'kpi_summary';
      }
      setGa4SubView('url_list');
    } else {
      const target =
        ga4State.lastOverviewSubView && ga4State.lastOverviewSubView !== 'url_list'
          ? ga4State.lastOverviewSubView
          : 'kpi_summary';
      setGa4SubView(target);
    }
  }

  function renderGa4Everything() {
    const isExplorer = ga4State.mainTab === 'custom_explorer';
    const isFunnel = ga4State.mainTab === 'full_funnel';
    syncGa4ControlBarUi();

    if (isExplorer || isFunnel) {
      renderSnapshotActiveBanner(isFunnel && ga4State.funnel.lens !== 'url_list' ? 'full_funnel' : 'none');
      const kpiGrid = document.getElementById('ga4KpiGrid');
      const trendCard = document.getElementById('ga4TrendCard');
      const lensBar = document.getElementById('ga4LensBar');
      const bulkDock = document.getElementById('ga4BulkDock');
      const stdTable = document.getElementById('ga4TableWrapSection');
      if (kpiGrid) kpiGrid.style.display = 'none';
      if (trendCard) trendCard.style.display = 'none';
      if (lensBar) lensBar.style.display = 'none';
      if (bulkDock) bulkDock.style.display = 'none';
      if (stdTable) stdTable.style.display = 'none';
      const topExp = document.getElementById('btnTopExportXlsx');
      if (topExp && isGa4FamilyMode()) {
        setExportButtonLabel(topExp, 'Xuất dữ liệu');
      }
      if (isFunnel) {
        renderFullFunnelEverything();
      } else {
        renderGa4ExplorerEverything();
      }
      return;
    }

    if (ga4State.subView === 'url_list') {
      renderSnapshotActiveBanner('none');
      const kpiGrid = document.getElementById('ga4KpiGrid');
      const trendCard = document.getElementById('ga4TrendCard');
      const lensBar = document.getElementById('ga4LensBar');
      if (kpiGrid) kpiGrid.style.display = 'none';
      if (trendCard) trendCard.style.display = 'none';
      if (lensBar) lensBar.style.display = 'none';
      applyGa4FiltersAndRenderTable();
      return;
    }

    renderSnapshotActiveBanner('ga4');
    if (!state.showInferred && (ga4State.lens === 'lowEngagement' || ga4State.lens === 'decay' || ga4State.lens === 'growing')) {
      ga4State.lens = 'all';
    }
    renderGa4Kpis();
    renderGa4Trend();
    renderGa4LensStrip();
    applyGa4FiltersAndRenderTable();
  }

  function renderGa4Kpis() {
    const grid = document.getElementById('ga4KpiGrid');
    if (!grid) return;
    const rep = ga4State.report;
    if (!rep?.totals?.current) {
      grid.style.display = 'none';
      return;
    }
    const cur = rep.totals.current;
    const t = rep.totals;
    const scopeLabel = rep.channelScope === 'all' ? 'All Channels' : 'Organic Search';
    const orgCh = (rep.channels || []).find((c) => /organic search/i.test(c.channel));

    grid.style.display = 'grid';
    grid.innerHTML = `
      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng số phiên truy cập vào Website (1 phiên tính từ lúc khách mở trang đến khi rời đi)">Sessions</span>
          <span style="font-size:11px;color:var(--text-muted);font-weight:600;">${scopeLabel}</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(cur.sessions)}</span>
          ${rep.comparePrevious ? buildDeltaPillHtml(t.sessionsDelta, t.sessionsDeltaPct) : ''}
        </div>
        <div class="analytics-kpi-sub">${orgCh ? `Organic Search share: ${orgCh.sharePct}%` : `${fmtNum(rep.landingPages?.length || 0)} Landing Pages`}</div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng số người dùng riêng biệt đã truy cập Website trong kỳ">Total Users</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num">${fmtNum(cur.totalUsers)}</span>
          ${rep.comparePrevious ? buildDeltaPillHtml(t.usersDelta, t.usersDeltaPct) : ''}
        </div>
        <div class="analytics-kpi-sub">New users: <b>${fmtNum(cur.newUsers)}</b></div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tỷ lệ phiên tương tác: % phiên khách ở lại >10 giây, xem từ 2 trang hoặc tạo chuyển đổi">Engagement Rate</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:${cur.engagementRate >= 55 ? 'var(--ok-text)' : 'var(--warn-text)'}">${cur.engagementRate}%</span>
          ${rep.comparePrevious && t.engagementRateDelta != null ? buildDeltaPillHtml(t.engagementRateDelta, null, false, '%') : ''}
        </div>
        <div class="analytics-kpi-sub">⏱ Avg. engagement time: <b>${fmtDurationSec(cur.avgEngagementSec)}</b></div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Số sự kiện quan trọng / chuyển đổi hoàn thành (đặt hàng, gửi form, bấm gọi...)">Key Events</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--ok-text)">${fmtNum(cur.conversions)}</span>
          ${rep.comparePrevious && t.conversionsDelta != null ? buildDeltaPillHtml(t.conversionsDelta) : ''}
        </div>
        <div class="analytics-kpi-sub">Session key event rate: <b>${cur.convRate}%</b>${rep.hasAnyRevenue ? ` • Total revenue: <b>${fmtNum(cur.revenue)}</b>` : ''}</div>
      </div>
    `;
  }

  function renderGa4Trend() {
    const rep = ga4State.report;
    if (!rep?.dailyTimeline?.length) {
      const card = document.getElementById('ga4TrendCard');
      if (card) card.style.display = 'none';
      return;
    }
    const hasConvs = rep.dailyTimeline.some((d) => Number(d.conversions || 0) > 0);
    renderDailyAnalyticsSvgChart({
      containerId: 'ga4TrendCard',
      title: `Daily ${rep.channelScope === 'all' ? 'All Channels' : 'Organic Search'} Sessions — ${rep.propertyName}`,
      subtitle: 'Rê chuột vào từng ngày để xem Sessions, Total Users, Engagement Rate & Key Events',
      timeline: rep.dailyTimeline,
      barKey: 'sessions',
      barLabel: 'Sessions',
      barColor: '#3b82f6',
      lineKey: hasConvs ? 'conversions' : 'engagedSessions',
      lineLabel: hasConvs ? 'Key Events' : 'Engaged Sessions',
      lineColor: '#f59e0b',
      collapsed: ga4State.chartCollapsed,
      toggleFnName: 'toggleGa4ChartCollapse',
      hoverTipBuilder: (pt) =>
        `${fmtFullDateVi(pt.date)} — Sessions: ${fmtNum(pt.sessions)} • Total Users: ${fmtNum(pt.totalUsers)} • Engagement Rate: ${pt.engagementRate}% • Key Events: ${fmtNum(pt.conversions)}`,
    });
  }

  function toggleGa4ChartCollapse(event) {
    event?.stopPropagation();
    ga4State.chartCollapsed = !ga4State.chartCollapsed;
    try {
      window.localStorage?.setItem('kp_ga4_chart_collapsed', ga4State.chartCollapsed ? '1' : '0');
    } catch {}
    renderGa4Trend();
  }

  function renderGa4LensStrip() {
    const bar = document.getElementById('ga4LensBar');
    if (!bar) return;
    const rep = ga4State.report;
    if (!rep || ga4State.subView === 'url_list') {
      bar.style.display = 'none';
      return;
    }
    const ic = rep.insightCounts || {};
    const l = ga4State.lens;
    const refCnt = (rep.sourceMediums || []).filter((s) => s.isReferral).length;
    const gscPos = rep.websiteKpiSummary?.gscAvgPosition?.current;
    const showInf = Boolean(state.showInferred);
    bar.style.display = 'flex';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
        <span class="proj-stat-pill rank-filter-pill ${ga4State.subView === 'kpi_summary' ? 'active' : ''}" onclick="setGa4SubView('kpi_summary')" data-tip="Bảng 7 chỉ số KPI tổng hợp toàn Website lấy trực tiếp từ GA4 API &amp; GSC API">📋 KPI Tổng hợp${gscPos ? `: <b>Pos #${gscPos}</b>` : ''}</span>
        <span class="proj-stat-pill rank-filter-pill ${ga4State.subView === 'pages' && l === 'all' ? 'active' : ''}" onclick="setGa4Lens('all')" data-tip="Hiển thị toàn bộ các trang đích nhận truy cập (Dữ liệu gốc GA4)">📌 All Landing Pages: <b>${fmtNum(rep.landingPages?.length || 0)}</b></span>
        <span class="proj-stat-pill rank-filter-pill ${ga4State.subView === 'pages' && l === 'converting' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setGa4Lens('converting')" data-tip="Các trang đích có phát sinh Key Events > 0 (Dữ liệu sự kiện gốc GA4)">🏆 Key Event Pages: <b>${fmtNum(ic.convertingPages || 0)}</b></span>
        <span class="proj-stat-pill rank-filter-pill ${ga4State.subView === 'sources' && ga4State.sourceFilter === 'referral' ? 'active' : ''}" style="color:var(--pt-cat-text)" onclick="jumpToGa4ReferralSources()" data-tip="Danh sách các Website khác đang trỏ lưu lượng Referral về Website (Dữ liệu gốc GA4)">🔗 Referral Websites: <b>${fmtNum(refCnt)}</b></span>
        ${ic.siteSearchCount > 0 ? `<span class="proj-stat-pill rank-filter-pill ${ga4State.subView === 'site_search' ? 'active' : ''}" style="color:var(--brand-tag-text)" onclick="setGa4SubView('site_search')" data-tip="Danh sách từ khóa khách gõ vào ô tìm kiếm nội bộ trên web (Sự kiện view_search_results gốc GA4)">🔍 Site Search: <b>${fmtNum(ic.siteSearchCount)} terms</b></span>` : ''}
        ${
          showInf
            ? `<span class="inferred-lens-group">
                <span class="prov-badge prov-inferred" data-tip="2 bộ lọc cảnh báo bên phải là TỰ SUY theo ngưỡng nội bộ trên số liệu GA4 gốc (ẩn/hiện qua công tắc Hiện chỉ số Tự suy ở cột trái)">TỰ SUY</span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${ga4State.subView === 'pages' && l === 'lowEngagement' ? 'active' : ''}" style="color:var(--warn-text)" onclick="setGa4Lens('lowEngagement')" data-tip="[Tự suy] Ngưỡng nội bộ: Trang có ≥ 15 phiên nhưng Engagement Rate < 45%">⚠️ Low Engagement (&lt;45%): <b>${fmtNum(ic.lowEngagementPages || 0)}</b></span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${ga4State.subView === 'pages' && l === 'decay' ? 'active' : ''}" style="color:var(--err-text)" onclick="setGa4Lens('decay')" data-tip="[Tự suy] Ngưỡng nội bộ: Trang có kỳ trước ≥ 15 phiên và bị sụt giảm ≥ 20% lượng phiên">📉 Content Decay: <b>${fmtNum(ic.decayPages || 0)}</b></span>
              </span>`
            : ''
        }
      </div>
    `;
  }

  function jumpToGa4ReferralSources() {
    ga4State.sourceFilter = 'referral';
    setGa4SubView('sources');
  }

  function setGa4SourceFilter(filterKey) {
    ga4State.sourceFilter = filterKey || 'all';
    ga4State.page = 1;
    renderGa4LensStrip();
    applyGa4FiltersAndRenderTable();
  }

  function setGa4Lens(lensKey) {
    if (ga4State.subView !== 'pages') {
      ga4State.lens = lensKey;
      ga4State.subView = 'pages';
    } else {
      ga4State.lens = ga4State.lens === lensKey && lensKey !== 'all' ? 'all' : lensKey;
    }
    try {
      window.localStorage?.setItem('kp_ga4_subview', ga4State.subView);
    } catch {}
    ga4State.page = 1;
    syncGa4SubViewButtons();
    renderGa4LensStrip();
    applyGa4FiltersAndRenderTable();
  }

  function setGa4SubView(view) {
    const prevWasUrlList = ga4State.subView === 'url_list';
    if (view !== 'url_list') {
      ga4State.lastOverviewSubView = view;
    }
    ga4State.subView = view;
    if (view !== 'url_list') {
      try {
        window.localStorage?.setItem('kp_ga4_subview', view);
      } catch {}
    }
    ga4State.page = 1;
    if (view === 'url_list') {
      if (!urlLookupState.ga4.rawText && urlLookupState.lastSharedText) {
        urlLookupState.ga4.rawText = urlLookupState.lastSharedText;
      }
      urlLookupState.ga4.page = 1;
      syncGa4SubViewButtons();
      renderGa4Everything();
      return;
    }
    const cfg = resolveActiveGa4ViewConfig();
    if (cfg.dataset === 'site_search') ga4State.sortBy = 'searches';
    else if (cfg.dataset === 'all_pages') ga4State.sortBy = 'views';
    else if (cfg.dataset === 'monthly') ga4State.sortBy = 'yearMonth';
    else if (cfg.dataset === 'daily') ga4State.sortBy = 'date';
    else ga4State.sortBy = 'sessions';
    ga4State.sortDir = 'desc';
    syncGa4SubViewButtons();
    if (prevWasUrlList) {
      renderGa4Everything();
    } else {
      renderGa4LensStrip();
      applyGa4FiltersAndRenderTable();
    }
  }

  function renderGa4CustomViewsStrip() {
    const strip = document.getElementById('ga4CustomViewsStrip');
    if (!strip) return;
    const views = ga4State.customViews || [];
    if (views.length === 0) {
      strip.style.display = 'none';
      strip.innerHTML = '';
      return;
    }
    strip.style.display = 'inline-flex';
    strip.innerHTML = views
      .map((cv) => {
        const isActive = ga4State.subView === cv.id;
        const dsLabel = GA4_DATASET_CATALOGS[cv.dataset]?.label || cv.dataset;
        return `<span class="ga4-custom-view-pill ${isActive ? 'active' : ''}" onclick="setGa4SubView('${esc(cv.id)}')" data-tip="Luồng View tùy chỉnh • Nguồn: ${esc(dsLabel)} (${cv.cols?.length || 0} cột)">
          <span>★ ${esc(cv.name)}</span>
          <span class="ga4-cv-edit-icon" onclick="editGa4CustomView(event, '${esc(cv.id)}')" title="Sửa hoặc xóa View này">✎</span>
        </span>`;
      })
      .join('');
  }

  function syncGa4SubViewButtons() {
    ['kpi_summary', 'pages', 'all_pages', 'sources', 'site_search', 'channels'].forEach((v) => {
      const btn = document.getElementById(`btnGa4View-${v}`);
      if (btn) btn.classList.toggle('active', ga4State.subView === v);
    });
    renderGa4CustomViewsStrip();
  }

  function onGa4FilterChange() {
    ga4State.searchQuery = (document.getElementById('inpGa4QuickSearch')?.value || '').trim().toLowerCase();
    ga4State.page = 1;
    urlLookupState.ga4.page = 1;
    applyGa4FiltersAndRenderTable();
  }

  function setGa4Sort(col) {
    if (ga4State.sortBy === col) {
      ga4State.sortDir = ga4State.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      ga4State.sortBy = col;
      const ascTextCols = new Set(['landingPage', 'pagePath', 'pageTitle', 'sourceMedium', 'channel', 'keyword']);
      ga4State.sortDir = ascTextCols.has(col) ? 'asc' : 'desc';
    }
    applyGa4FiltersAndRenderTable();
  }

  function goToGa4Page(p) {
    ga4State.page = p;
    applyGa4FiltersAndRenderTable();
  }

  function changeGa4PageSize(val) {
    ga4State.pageSize = Number(val) || 50;
    ga4State.page = 1;
    applyGa4FiltersAndRenderTable();
  }

  function formatGa4MetricCellHtml(colDef, rowObj, rep) {
    const val = rowObj?.[colDef.key];
    const fmt = colDef.fmt;
    if (fmt === 'text') {
      return `<span style="font-size:12.5px;color:var(--text-secondary);display:block;max-width:290px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(val || '')}">${esc(val || '-')}</span>`;
    }
    if (fmt === 'badge') {
      const str = String(val || '-');
      const isOrg = /organic search/i.test(str);
      const isRef = /referral/i.test(str);
      const cls = isOrg ? 'tag pt-Product_SKU' : isRef ? 'tag pt-Category' : 'tag tag-cluster';
      return `<span class="${cls}" style="font-size:11px;">${esc(str)}</span>`;
    }
    if (fmt === 'deltaPct') {
      if (!rep?.comparePrevious || rowObj?.sessionsDelta == null) {
        return '<span style="color:var(--text-muted)">-</span>';
      }
      return buildDeltaPillHtml(rowObj.sessionsDelta, rowObj.sessionsDeltaPct);
    }
    if (fmt === 'erBar') {
      const er = Number(val ?? 0);
      const erColor = er >= 60 ? 'var(--ok-text)' : er >= 45 ? 'var(--primary)' : 'var(--err-text)';
      return `
        <div class="eng-bar-wrap" style="justify-content:flex-end;">
          <div class="eng-bar-track"><div class="eng-bar-fill" style="width:${Math.min(100, er)}%;background:${erColor}"></div></div>
          <b style="color:${erColor};min-width:42px;">${er}%</b>
        </div>
      `;
    }
    if (fmt === 'pct') {
      if (val == null || Number.isNaN(Number(val))) return '<span style="color:var(--text-muted)">-</span>';
      return `${Number(val)}%`;
    }
    if (fmt === 'duration') {
      if (val == null) return '<span style="color:var(--text-muted)">-</span>';
      return `<span style="color:var(--text-secondary)">${fmtDurationSec(val)}</span>`;
    }
    if (fmt === 'pos') {
      if (val == null || Number(val) <= 0) return '<span style="color:var(--text-muted)">-</span>';
      return `<b style="color:var(--warn-text)">#${val}</b>`;
    }
    if (fmt === 'float') {
      if (val == null) return '<span style="color:var(--text-muted)">-</span>';
      return Number(val).toFixed(2);
    }
    if (fmt === 'adsVol') {
      const hasVol = rowObj?.avgMonthlySearches != null;
      const staleBadge = buildVolumeStaleBadgeHtml(rowObj, false);
      return `
        <div class="vol-cell-inner">
          ${staleBadge}
          <span class="vol-num-val">${hasVol ? fmtNum(rowObj.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">-</span>'}</span>
        </div>
      `;
    }
    if (val == null || Number.isNaN(Number(val))) {
      return '<span style="color:var(--text-muted)">-</span>';
    }
    const num = Number(val);
    if (colDef.key === 'sessions' || colDef.key === 'views' || colDef.key === 'searches') {
      return `<b style="font-size:13.5px;color:var(--primary)">${fmtNum(num)}</b>`;
    }
    if (colDef.key === 'conversions') {
      return `<b style="color:${num > 0 ? 'var(--ok-text)' : 'var(--text-muted)'}">${fmtNum(num)}</b>`;
    }
    if (colDef.key === 'totalUsers' || colDef.key === 'revenue' || colDef.key === 'organicSessions') {
      return `<b>${fmtNum(num)}</b>`;
    }
    return fmtNum(num);
  }

  function formatRawKpiDisplayVal(colDef, val) {
    if (val == null || (colDef.fmt === 'pos' && Number(val) <= 0)) return '-';
    if (colDef.fmt === 'duration') return fmtDurationSec(val);
    if (colDef.fmt === 'pct') return `${val}%`;
    if (colDef.fmt === 'pos') return `#${val}`;
    return fmtNum(val);
  }

  function formatPlainKpiCopyVal(colDef, val) {
    if (val == null || (colDef.fmt === 'pos' && Number(val) <= 0)) return '';
    if (colDef.fmt === 'duration') return fmtDurationSec(val);
    if (colDef.fmt === 'pct') return `${val}%`;
    if (colDef.fmt === 'pos') return String(val);
    return String(val);
  }

  // ==========================================================================
  // Native GA4 "Tổng cộng" Summary Row Builder (Pinned Directly Below <thead>)
  // ==========================================================================

  const GA4_ADDITIVE_SUM_KEYS = new Set([
    'sessions',
    'prevSessions',
    'totalUsers',
    'activeUsers',
    'newUsers',
    'engagedSessions',
    'views',
    'conversions',
    'revenue',
    'searches',
    'users',
    'avgMonthlySearches',
    'sitewideUsers',
    'sitewideSessions',
    'gscClicks',
    'gscImpressions',
    'organicSessions',
    'organicSearchSessions',
    'googleOrganicSessions',
    'directSessions',
    'referralSessions',
    'totalSessions',
  ]);

  function roundSummary1(n) {
    return Math.round(Number(n || 0) * 10) / 10;
  }

  function roundSummary2(n) {
    return Math.round(Number(n || 0) * 100) / 100;
  }

  function buildGa4BaseDatasetTotals(dataset, rep, presetFilter = 'all') {
    const kpi = rep?.websiteKpiSummary || {};
    const sw = rep?.sitewideTotals || {};
    const pSw = rep?.prevSitewideTotals || null;
    const sc = rep?.totals?.current || sw;
    const pSc = rep?.totals?.previous || null;

    const useSitewide =
      dataset === 'sources' ||
      dataset === 'monthly' ||
      (dataset === 'channels' && presetFilter !== 'devices_only');

    const cur = useSitewide ? sw : sc;
    const prev = useSitewide ? pSw : pSc;

    if (dataset === 'site_search') {
      const allTerms = rep?.siteSearchTerms || [];
      return {
        searches: allTerms.reduce((s, r) => s + Number(r.searches || 0), 0),
        users: allTerms.reduce((s, r) => s + Number(r.users || 0), 0),
        avgMonthlySearches: allTerms.reduce((s, r) => s + Number(r.avgMonthlySearches || 0), 0),
      };
    }

    const sessions = Number(cur.sessions || 0);
    const prevSessions = prev ? Number(prev.sessions || 0) : null;
    const sessionsDelta = prevSessions != null ? sessions - prevSessions : null;
    const sessionsDeltaPct =
      prevSessions != null
        ? prevSessions > 0
          ? roundSummary1((sessionsDelta / prevSessions) * 100)
          : sessions > 0
            ? 100
            : 0
        : null;

    return {
      sessions,
      totalSessions: Number(sw.sessions || sessions),
      prevSessions,
      sessionsDelta,
      sessionsDeltaPct,
      sharePct: 100,
      totalUsers: Number(cur.totalUsers || 0),
      activeUsers: Number(cur.activeUsers || 0),
      newUsers: Number(cur.newUsers || 0),
      engagedSessions: Number(cur.engagedSessions || 0),
      views: Number(cur.views || sw.views || 0),
      viewsPerSession:
        sessions > 0 && Number(cur.views || 0) > 0
          ? roundSummary2(Number(cur.views || 0) / sessions)
          : Number(cur.viewsPerSession || sw.viewsPerSession || 0),
      engagementRate: Number(cur.engagementRate || 0),
      bounceRate: Number(cur.bounceRate ?? roundSummary1(Math.max(0, 100 - Number(cur.engagementRate || 0)))),
      avgEngagementSec: Number(cur.avgEngagementSec || 0),
      conversions: roundSummary1(Number(cur.conversions || 0)),
      convRate:
        sessions > 0
          ? roundSummary2((Number(cur.conversions || 0) / sessions) * 100)
          : Number(cur.convRate || 0),
      revenue: roundSummary2(Number(cur.revenue || 0)),
      sitewideUsers: Number(sw.totalUsers || 0),
      sitewideSessions: Number(sw.sessions || 0),
      organicSessions: Number(kpi.organicSearchSessions?.current || 0),
      organicSearchSessions: Number(kpi.organicSearchSessions?.current || 0),
      googleOrganicSessions: Number(kpi.googleOrganicSessions?.current || 0),
      directSessions: Number(kpi.directSessions?.current || 0),
      referralSessions: Number(kpi.referralSessions?.current || 0),
      gscPosition: kpi.gscAvgPosition?.current ?? null,
      gscAvgPosition: kpi.gscAvgPosition?.current ?? null,
      gscClicks: kpi.gscClicks?.current ?? null,
      gscImpressions: kpi.gscImpressions?.current ?? null,
    };
  }

  function computeGa4SubsetAggregates(dataset, rows, baseTot) {
    let targetRows = Array.isArray(rows) ? rows : [];
    // Prevent double-counting Channel Group + Device Category when both appear in filtered Channels & Devices view
    if (dataset === 'channels' && targetRows.length > 0) {
      const onlyChannels = targetRows.filter((r) => r.dimensionType === 'Channel Group');
      if (onlyChannels.length > 0) targetRows = onlyChannels;
    }

    if (dataset === 'site_search') {
      let hasAnyVol = false;
      let sumVol = 0;
      for (const r of targetRows) {
        if (r.avgMonthlySearches != null) {
          hasAnyVol = true;
          sumVol += Number(r.avgMonthlySearches || 0);
        }
      }
      return {
        searches: targetRows.reduce((s, r) => s + Number(r.searches || 0), 0),
        users: targetRows.reduce((s, r) => s + Number(r.users || 0), 0),
        avgMonthlySearches: hasAnyVol ? sumVol : null,
      };
    }

    let sessions = 0;
    let prevSessions = 0;
    let hasPrev = false;
    let engagedSessions = 0;
    let totalUsers = 0;
    let activeUsers = 0;
    let newUsers = 0;
    let views = 0;
    let hasViews = false;
    let weightedDuration = 0;
    let conversions = 0;
    let revenue = 0;
    let sitewideUsers = 0;
    let sitewideSessions = 0;
    let organicSessions = 0;
    let googleOrganicSessions = 0;
    let directSessions = 0;
    let referralSessions = 0;
    let gscClicks = 0;
    let gscImpressions = 0;
    let hasGsc = false;
    let weightedGscPos = 0;
    let posWeightSum = 0;
    let simplePosSum = 0;
    let simplePosCnt = 0;

    for (const r of targetRows) {
      const s = Number(r.sessions || 0);
      sessions += s;
      if (r.prevSessions != null) {
        hasPrev = true;
        prevSessions += Number(r.prevSessions || 0);
      }
      if (r.engagedSessions != null) {
        engagedSessions += Number(r.engagedSessions || 0);
      } else if (r.engagementRate != null) {
        engagedSessions += (Number(r.engagementRate || 0) / 100) * s;
      }
      totalUsers += Number(r.totalUsers || 0);
      activeUsers += Number(r.activeUsers || 0);
      newUsers += Number(r.newUsers || 0);
      if (r.views != null) {
        hasViews = true;
        views += Number(r.views || 0);
      }
      weightedDuration += Number(r.avgEngagementSec || 0) * s;
      conversions += Number(r.conversions || 0);
      revenue += Number(r.revenue || 0);
      sitewideUsers += Number(r.sitewideUsers || r.totalUsers || 0);
      sitewideSessions += Number(r.sitewideSessions || s);
      organicSessions += Number(r.organicSessions || 0);
      googleOrganicSessions += Number(r.googleOrganicSessions || 0);
      directSessions += Number(r.directSessions || 0);
      referralSessions += Number(r.referralSessions || 0);

      const posVal = r.gscPosition ?? r.gscAvgPosition ?? null;
      if (r.gscClicks != null || r.gscImpressions != null || posVal != null) {
        hasGsc = true;
        const imp = Number(r.gscImpressions || 0);
        gscClicks += Number(r.gscClicks || 0);
        gscImpressions += imp;
        if (posVal != null && Number(posVal) > 0) {
          simplePosSum += Number(posVal);
          simplePosCnt += 1;
          if (imp > 0) {
            weightedGscPos += Number(posVal) * imp;
            posWeightSum += imp;
          }
        }
      }
    }

    const engagementRate = sessions > 0 ? roundSummary1((engagedSessions / sessions) * 100) : 0;
    const bounceRate = roundSummary1(Math.max(0, 100 - engagementRate));
    const avgEngagementSec = sessions > 0 ? Math.round(weightedDuration / sessions) : 0;
    const viewsPerSession = hasViews && sessions > 0 ? roundSummary2(views / sessions) : null;
    const convRate = sessions > 0 ? roundSummary2((conversions / sessions) * 100) : 0;
    const sessionsDelta = hasPrev ? sessions - prevSessions : null;
    const sessionsDeltaPct =
      hasPrev
        ? prevSessions > 0
          ? roundSummary1((sessionsDelta / prevSessions) * 100)
          : sessions > 0
            ? 100
            : 0
        : null;
    const shareBase = Number(baseTot?.sessions || 0);
    const sharePct = shareBase > 0 ? roundSummary1(Math.min(100, (sessions / shareBase) * 100)) : 0;
    const avgPos =
      posWeightSum > 0
        ? roundSummary1(weightedGscPos / posWeightSum)
        : simplePosCnt > 0
          ? roundSummary1(simplePosSum / simplePosCnt)
          : null;

    return {
      sessions,
      totalSessions: sitewideSessions,
      prevSessions: hasPrev ? prevSessions : null,
      sessionsDelta,
      sessionsDeltaPct,
      sharePct,
      totalUsers,
      activeUsers,
      newUsers,
      engagedSessions: Math.round(engagedSessions),
      views: hasViews ? views : null,
      viewsPerSession,
      engagementRate,
      bounceRate,
      avgEngagementSec,
      conversions: roundSummary1(conversions),
      convRate,
      revenue: roundSummary2(revenue),
      sitewideUsers,
      sitewideSessions,
      organicSessions,
      organicSearchSessions: organicSessions,
      googleOrganicSessions,
      directSessions,
      referralSessions,
      gscPosition: avgPos,
      gscAvgPosition: avgPos,
      gscClicks: hasGsc ? gscClicks : null,
      gscImpressions: hasGsc ? gscImpressions : null,
    };
  }

  function buildGa4NativeTotalsRowHtml({
    dataset,
    activeCols,
    filteredRows,
    allRowsCount,
    isFiltered,
    rep,
    presetFilter = 'all',
    hasCheckCol = false,
  }) {
    const baseTot = buildGa4BaseDatasetTotals(dataset, rep, presetFilter);
    const agg = isFiltered ? computeGa4SubsetAggregates(dataset, filteredRows, baseTot) : baseTot;

    const mainLabel = isFiltered ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng';
    const subLabel = isFiltered
      ? `${fmtNum(filteredRows.length)} / ${fmtNum(allRowsCount)} dòng khớp lọc`
      : dataset === 'channels'
        ? 'Tổng toàn bộ các kênh'
        : dataset === 'monthly'
          ? `Tổng hợp ${fmtNum(allRowsCount)} tháng (khử trùng lặp Users)`
          : 'Toàn bộ dữ liệu trong kỳ';

    const metricTds = activeCols
      .map((col) => {
        const lookupKey = dataset === 'monthly' ? (col.monthlyKey || col.key) : col.key;
        const val = agg?.[lookupKey];
        const baseVal = baseTot?.[lookupKey];
        const fmt = col.fmt;

        if (fmt === 'text' || fmt === 'badge') {
          return `<td class="${fmt === 'text' || fmt === 'badge' ? '' : 'num'}"><span style="color:var(--text-muted);font-size:12px;">—</span></td>`;
        }

        let topHtml = '-';
        if (fmt === 'deltaPct') {
          topHtml =
            rep?.comparePrevious && agg?.sessionsDelta != null
              ? buildDeltaPillHtml(agg.sessionsDelta, agg.sessionsDeltaPct)
              : '<span style="color:var(--text-muted)">-</span>';
        } else if (fmt === 'erBar' || fmt === 'pct') {
          topHtml = val != null && !Number.isNaN(Number(val)) ? `${Number(val)}%` : '-';
        } else if (fmt === 'duration') {
          topHtml = val != null ? fmtDurationSec(val) : '-';
        } else if (fmt === 'pos') {
          topHtml = val != null && Number(val) > 0 ? `<span style="color:var(--warn-text)">#${val}</span>` : '-';
        } else if (fmt === 'float') {
          topHtml = val != null ? Number(val).toFixed(2) : '-';
        } else if (val != null && !Number.isNaN(Number(val))) {
          const num = Number(val);
          const color =
            lookupKey === 'sessions' || lookupKey === 'views' || lookupKey === 'searches'
              ? 'var(--primary)'
              : lookupKey === 'conversions' && num > 0
                ? 'var(--ok-text)'
                : 'var(--text)';
          topHtml = `<span style="color:${color}">${fmtNum(num)}</span>`;
        }

        let bottomCaption = 'Trung bình';
        if (lookupKey === 'sharePct') {
          bottomCaption = isFiltered ? 'Tổng tỷ trọng nhóm lọc' : '100% trong tổng số';
        } else if (fmt === 'deltaPct') {
          bottomCaption = 'So với kỳ trước';
        } else if (GA4_ADDITIVE_SUM_KEYS.has(lookupKey) || GA4_ADDITIVE_SUM_KEYS.has(col.key)) {
          if (!isFiltered) {
            bottomCaption = '100% trong tổng số';
          } else if (val == null) {
            bottomCaption = '—';
          } else if (baseVal != null && Number(baseVal) > 0) {
            const rawPct = roundSummary1((Number(val) / Number(baseVal)) * 100);
            const pctStr = rawPct > 100 ? '~100' : String(rawPct);
            bottomCaption = `${pctStr}% trong tổng số`;
          } else {
            bottomCaption = Number(val) === 0 ? '0% trong tổng số' : '100% trong tổng số';
          }
        } else if (isFiltered) {
          bottomCaption = 'Trung bình nhóm lọc';
        }

        return `<td class="num">
          <div class="ga4-tot-val">${topHtml}</div>
          <div class="ga4-tot-sub">${esc(bottomCaption)}</div>
        </td>`;
      })
      .join('');

    return `<tr class="ga4-total-summary-row">
      ${hasCheckCol ? '<td class="col-check"></td>' : ''}
      <td style="width:42px;color:var(--primary);font-weight:800;font-size:13.5px;" title="Dòng tổng hợp chuẩn Google Analytics 4">Σ</td>
      <td>
        <div class="ga4-tot-label-main">${esc(mainLabel)}</div>
        <div class="ga4-tot-sub">${esc(subLabel)}</div>
      </td>
      ${metricTds}
    </tr>`;
  }

  async function onChangeGa4LinkedGscSite(val) {
    ga4State.linkedGscCombo = val || '';
    try {
      window.localStorage?.setItem('kp_ga4_linked_gsc', ga4State.linkedGscCombo);
    } catch {}
    if (ga4State.report) {
      await runGa4Analysis();
    }
  }

  function formatRawGa4SheetCell(colDef, val) {
    if (val === null || val === undefined || val === '' || (colDef?.fmt === 'pos' && Number(val) <= 0)) {
      return '';
    }
    if (colDef?.fmt === 'duration') {
      return fmtDurationSec(val);
    }
    const n = Number(val);
    return Number.isFinite(n) ? n : String(val);
  }

  function copyGa4KpiSummaryTsv() {
    copyGa4ForGoogleSheets(false);
  }

  function buildGscLinkedSelectHtml(rep) {
    const gscAccounts = state.providers?.gsc?.accounts || [];
    const siteOpts = [];
    for (const acc of gscAccounts) {
      for (const s of acc.resources || []) {
        siteOpts.push({
          val: `${acc.id}||${s.siteUrl}`,
          label: `${s.displayName || s.siteUrl} (${acc.email})`,
          siteUrl: s.siteUrl,
        });
      }
    }
    if (siteOpts.length === 0) {
      return `<span style="font-size:11.5px;color:var(--warn-text);">⚠️ Chưa kết nối Search Console (kết nối GSC để lấy tự động Vị trí TB)</span>`;
    }
    const autoLinked = rep?.gscLinkedSite;
    const currentCombo =
      ga4State.linkedGscCombo ||
      (autoLinked ? `${autoLinked.accountId}||${autoLinked.siteUrl}` : '');

    return `
      <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <span style="font-size:11.5px;color:var(--text-secondary);font-weight:600;" data-tip="Nguồn Search Console dùng để lấy chỉ số Vị trí trung bình (Average Position) cùng khung thời gian với GA4">🔗 Nguồn GSC Vị trí TB:</span>
        <select style="height:27px;font-size:11.5px;padding:2px 8px;width:auto;max-width:290px;" onchange="onChangeGa4LinkedGscSite(this.value)">
          <option value="" ${!ga4State.linkedGscCombo ? 'selected' : ''}>⚡ Tự động khớp tên miền${autoLinked ? ` (${esc(autoLinked.siteUrl)})` : ''}</option>
          ${siteOpts
            .map(
              (o) =>
                `<option value="${esc(o.val)}" ${ga4State.linkedGscCombo === o.val || (!ga4State.linkedGscCombo && currentCombo === o.val && !autoLinked) ? 'selected' : ''}>🌐 ${esc(o.label)}</option>`
            )
            .join('')}
        </select>
      </div>
    `;
  }

  function buildMonthlyBreakdownTableHtml(rep, activeKpiDefs, isStandalone = false) {
    let months = [...(rep.monthlyBreakdown || [])];
    if (months.length === 0) {
      return isStandalone
        ? '<div class="empty-state">Không có dữ liệu phân rã theo tháng trong kỳ này.</div>'
        : '';
    }
    if (isStandalone) {
      const q = ga4State.searchQuery;
      if (q) {
        months = months.filter(
          (m) =>
            String(m.monthLabel || '').toLowerCase().includes(q) ||
            String(m.isoMonth || '').toLowerCase().includes(q)
        );
      }
      const dir = ga4State.sortDir === 'asc' ? 1 : -1;
      months.sort((a, b) => {
        const f = ga4State.sortBy || 'yearMonth';
        if (f === 'yearMonth') return String(a.yearMonth || '').localeCompare(String(b.yearMonth || '')) * dir;
        return (Number(a[f] ?? -999999) - Number(b[f] ?? -999999)) * dir;
      });
      ga4State.filteredRows = months;
    }

    const arrow = (col) => (isStandalone && ga4State.sortBy === col ? (ga4State.sortDir === 'desc' ? ' ↓' : ' ↑') : '');

    const ths = activeKpiDefs
      .map((def) => {
        const mKey = def.monthlyKey || def.key;
        const clickAttr = isStandalone ? `onclick="setGa4Sort('${mKey}')"` : '';
        return `<th class="num" ${clickAttr} data-tip="${esc(def.viReport)} — ${esc(def.tip)}">${esc(def.en)}${arrow(mKey)}</th>`;
      })
      .join('');

    const trs = months
      .map((m, idx) => {
        const cells = activeKpiDefs
          .map((def) => {
            const mKey = def.monthlyKey || def.key;
            const rawVal = m[mKey];
            const disp = formatRawKpiDisplayVal(def, rawVal);
            const isPrimary = def.key === 'totalUsers' || def.key === 'organicSearchSessions';
            const color =
              def.fmt === 'pos'
                ? 'var(--warn-text)'
                : isPrimary
                  ? 'var(--primary)'
                  : 'var(--text)';
            return `<td class="num" style="color:${color};font-weight:${isPrimary || def.fmt === 'pos' ? '700' : '500'};">${esc(disp)}</td>`;
          })
          .join('');
        return `<tr>
          <td style="width:42px;color:var(--text-muted);font-size:12px;">${idx + 1}</td>
          <td><b>${esc(m.monthLabel)}</b> <span style="font-size:11px;color:var(--text-muted);">(${esc(m.isoMonth)})</span></td>
          ${cells}
        </tr>`;
      })
      .join('');

    const allMonthsCount = (rep.monthlyBreakdown || []).length;
    const isMonthFiltered = Boolean(isStandalone && ga4State.searchQuery && months.length < allMonthsCount);
    const monthTotalsRowHtml = buildGa4NativeTotalsRowHtml({
      dataset: 'monthly',
      activeCols: activeKpiDefs,
      filteredRows: months,
      allRowsCount: allMonthsCount,
      isFiltered: isMonthFiltered,
      rep,
    });

    return `
      ${
        !isStandalone
          ? `<div class="ga4-kpi-section-bar" style="border-top:2px solid var(--border);">
              <div style="font-size:13px;font-weight:700;color:var(--text);">📅 Bảng Phân Rã Chỉ Số Theo Từng Tháng (${months.length} tháng • Đã khử trùng lặp Total Users từng tháng)</div>
              <div style="font-size:11.5px;color:var(--text-muted);">Mẹo: Chọn khung <b>3 / 6 / 12 Tháng gần nhất</b> ở trên để so sánh chuỗi KPI nhiều tháng liên tiếp</div>
            </div>`
          : ''
      }
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            <th ${isStandalone ? `onclick="setGa4Sort('yearMonth')"` : ''} data-tip="Tháng lịch theo chuẩn yearMonth của GA4 &amp; GSC">Month${arrow('yearMonth')}</th>
            ${ths}
          </tr>
        </thead>
        <tbody>${monthTotalsRowHtml}${trs}</tbody>
      </table>
    `;
  }

  function applyGa4FiltersAndRenderTable() {
    const container = document.getElementById('ga4TableContainer');
    const countEl = document.getElementById('lblGa4TableCount');
    const pageEl = document.getElementById('ga4PaginationContainer');
    const urlPanelEl = document.getElementById('ga4UrlListPanel');
    const colBtn = document.getElementById('btnGa4CustomizeCols');
    if (!container) return;

    if (ga4State.subView === 'url_list') {
      if (colBtn) colBtn.style.display = 'none';
      renderUrlListWorkspaceView('ga4');
      updateGa4BulkDock();
      return;
    }
    if (urlPanelEl) urlPanelEl.style.display = 'none';
    if (colBtn) colBtn.style.display = '';

    const rep = ga4State.report;
    if (!rep) {
      if (countEl) countEl.textContent = '0 dòng';
      if (pageEl) pageEl.innerHTML = '';
      container.innerHTML = `
        <div class="empty-state">
          <div style="font-size:16px;font-weight:600;color:var(--text);margin-bottom:6px;">Sẵn sàng phân tích KPI Tổng hợp, Trang Đích SEO &amp; Luồng Dữ liệu GA4</div>
          <div>Chọn <b>GA4 Property</b> và <b>Khung thời gian</b> (VD: <i>Tháng trước</i> hoặc <i>28 ngày</i>) rồi bấm <b>🚀 Tải &amp; Phân tích GA4</b> để xem bảng 7 chỉ số KPI Website (kèm Vị trí TB từ GSC), phân tích Referral, Landing Pages và tùy chỉnh cột linh hoạt!</div>
        </div>
      `;
      updateGa4BulkDock();
      return;
    }

    const cfg = resolveActiveGa4ViewConfig();
    const dataset = cfg.dataset;
    const activeCols = cfg.colKeys
      .map((k) => cfg.catalogCols.find((c) => c.key === k))
      .filter(Boolean);

    const userQ = ga4State.searchQuery;
    const cvKw = cfg.keywordFilter;
    const matchText = (str) => {
      const s = String(str || '').toLowerCase();
      if (cvKw && !s.includes(cvKw)) return false;
      if (userQ && !s.includes(userQ)) return false;
      return true;
    };

    const dir = ga4State.sortDir === 'asc' ? 1 : -1;
    const arrow = (col) => (ga4State.sortBy === col ? (ga4State.sortDir === 'desc' ? ' ↓' : ' ↑') : '');

    // ------------------------------------------------------------------------
    // DATASET 1: KPI EXECUTIVE SUMMARY SHEET (7 Core KPIs + Optional + Monthly)
    // ------------------------------------------------------------------------
    if (dataset === 'kpi_summary') {
      const kpiMap = rep.websiteKpiSummary || {};
      const visibleDefs = activeCols.filter((d) => !userQ || matchText(`${d.en} ${d.viReport} ${d.scopeTag}`));
      ga4State.filteredRows = visibleDefs;
      if (countEl) countEl.textContent = `${visibleDefs.length} chỉ số KPI`;
      if (pageEl) pageEl.innerHTML = '';

      const r = rep.ranges || {};
      const googleOrgExact = kpiMap.googleOrganicSessions?.current ?? 0;
      const refSiteCount = (rep.sourceMediums || []).filter((s) => s.isReferral).length;

      const rowsHtml = visibleDefs
        .map((def, idx) => {
          const item = kpiMap[def.key] || null;
          const hasData = item && item.current != null && !(def.fmt === 'pos' && Number(item.current) <= 0);
          const curDisplay = hasData ? formatRawKpiDisplayVal(def, item.current) : 'Chưa nối GSC';
          const copyVal = hasData ? encodeURIComponent(formatPlainKpiCopyVal(def, item.current)) : '';
          const prevDisplay =
            rep.comparePrevious && item && item.previous != null
              ? formatRawKpiDisplayVal(def, item.previous)
              : '-';

          let deltaHtml = '<span style="color:var(--text-muted)">-</span>';
          if (rep.comparePrevious && item && item.delta != null) {
            if (def.fmt === 'pos') {
              deltaHtml = buildDeltaPillHtml(item.delta, null, true);
            } else if (def.fmt === 'pct') {
              deltaHtml = buildDeltaPillHtml(item.delta, null, false, '%');
            } else if (def.fmt === 'duration') {
              deltaHtml = buildDeltaPillHtml(item.delta, item.deltaPct);
            } else {
              deltaHtml = buildDeltaPillHtml(item.delta, item.deltaPct);
            }
          }

          let extraHintHtml = '';
          if (def.key === 'organicSearchSessions') {
            extraHintHtml = `<div style="font-size:11px;color:var(--ok-text);margin-top:2px;">• Tỷ trọng: <b>${item?.sharePct || 0}%</b> toàn site • Riêng <code>google / organic</code>: <b>${fmtNum(googleOrgExact)}</b> phiên</div>`;
          } else if (def.key === 'directSessions') {
            extraHintHtml = `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">• Chiếm <b>${item?.sharePct || 0}%</b> tổng số phiên toàn Website</div>`;
          } else if (def.key === 'referralSessions') {
            extraHintHtml = `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">• Chiếm <b>${item?.sharePct || 0}%</b> toàn site • <a href="javascript:void(0)" onclick="jumpToGa4ReferralSources()" style="font-weight:600;">Xem chi tiết ${fmtNum(refSiteCount)} website nguồn Referral →</a></div>`;
          } else if (def.key === 'gscAvgPosition' && rep.gscLinkedSite?.siteUrl) {
            extraHintHtml = `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">• Đồng bộ từ GSC: <code>${esc(rep.gscLinkedSite.siteUrl)}</code> (Clicks: <b>${fmtNum(kpiMap.gscClicks?.current || 0)}</b> • Impressions: <b>${fmtNum(kpiMap.gscImpressions?.current || 0)}</b>)</div>`;
          }

          const valColor =
            !hasData
              ? 'var(--text-muted)'
              : def.fmt === 'pos'
                ? 'var(--warn-text)'
                : def.key === 'totalUsers' || def.key === 'organicSearchSessions'
                  ? 'var(--primary)'
                  : 'var(--text)';

          return `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${idx + 1}</td>
            <td>
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                <b style="font-size:13.5px;color:var(--text);" data-tip="${esc(def.tip)}">${esc(def.viReport)}</b>
              </div>
              <div style="font-size:11.5px;color:var(--text-secondary);margin-top:1px;">Chuẩn Google: <code style="font-size:11px;">${esc(def.en)}</code></div>
              ${extraHintHtml}
            </td>
            <td><span class="tag ${def.key.startsWith('gsc') ? 'pt-Category' : 'tag-cluster'}" style="font-size:11px;">${esc(def.scopeTag)}</span></td>
            <td class="num">
              <div style="display:inline-flex;align-items:center;gap:7px;justify-content:flex-end;">
                <b style="font-size:15px;color:${valColor};">${esc(curDisplay)}</b>
                ${hasData ? `<button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${copyVal}', this, '${esc(def.en)}')" title="Sao chép con số này">${ICON_COPY_SVG}</button>` : ''}
              </div>
            </td>
            ${
              rep.comparePrevious
                ? `<td class="num" style="color:var(--text-secondary);">${esc(prevDisplay)}</td>
                   <td class="num">${deltaHtml}</td>`
                : ''
            }
          </tr>`;
        })
        .join('');

      container.innerHTML = `
        <div class="ga4-kpi-section-bar">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span style="font-size:13.5px;font-weight:700;color:var(--text);">📋 Bảng Báo Cáo Chỉ Số KPI Website (${esc(fmtFullDateVi(r.startDate))} → ${esc(fmtFullDateVi(r.endDate))})</span>
            ${buildGscLinkedSelectHtml(rep)}
          </div>
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
            <button type="button" class="btn-sm btn-secondary" onclick="copyGa4KpiSummaryTsv()" data-tip="Sao chép toàn bộ bảng chỉ số để dán thẳng (Ctrl+V) vào Google Sheets hoặc Excel">📋 Copy Bảng KPI (Dán Sheets/Excel)</button>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th data-tip="Tên chỉ số trên bảng báo cáo Tiếng Việt kèm tên gốc chuẩn Tiếng Anh của Google Analytics 4 / Search Console">Tên Chỉ Số Báo Cáo (KPI Metric)</th>
              <th data-tip="Nguồn dữ liệu và phạm vi kênh áp dụng cho chỉ số">Source / Scope</th>
              <th class="num" data-tip="Số liệu thực tế trong kỳ thời gian đang chọn">Current Period</th>
              ${
                rep.comparePrevious
                  ? `<th class="num" data-tip="Số liệu của kỳ liền trước (${esc(fmtFullDateVi(r.prevStartDate))} → ${esc(fmtFullDateVi(r.prevEndDate))})">Previous Period</th>
                     <th class="num" data-tip="Mức tăng giảm so với kỳ liền trước">Change (Δ / %)</th>`
                  : ''
              }
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        ${buildMonthlyBreakdownTableHtml(rep, activeCols, false)}
      `;
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 2: STANDALONE MONTHLY BREAKDOWN VIEW
    // ------------------------------------------------------------------------
    if (dataset === 'monthly') {
      const html = buildMonthlyBreakdownTableHtml(rep, activeCols, true);
      if (countEl) countEl.textContent = `${fmtNum(ga4State.filteredRows.length)} tháng`;
      if (pageEl) pageEl.innerHTML = '';
      container.innerHTML = html;
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 3: DAILY TIMELINE (GA4 x GSC BY DAY)
    // ------------------------------------------------------------------------
    if (dataset === 'daily') {
      let rows = (rep.dailyTimeline || []).filter((d) => matchText(`${d.date} ${fmtFullDateVi(d.date)}`));
      rows.sort((a, b) => {
        const f = ga4State.sortBy || 'date';
        if (f === 'date') return String(a.date || '').localeCompare(String(b.date || '')) * dir;
        return (Number(a[f] ?? -999999) - Number(b[f] ?? -999999)) * dir;
      });
      ga4State.filteredRows = rows;

      const totalPages = Math.max(1, Math.ceil(rows.length / ga4State.pageSize));
      if (ga4State.page > totalPages) ga4State.page = totalPages;
      const offset = (ga4State.page - 1) * ga4State.pageSize;
      const slice = rows.slice(offset, offset + ga4State.pageSize);
      if (countEl) countEl.textContent = `${fmtNum(rows.length)} ngày`;

      const ths = activeCols
        .map((c) => `<th class="num" onclick="setGa4Sort('${c.key}')" data-tip="${esc(c.tip)}">${esc(c.en)}${arrow(c.key)}</th>`)
        .join('');
      const trs = slice
        .map(
          (r, idx) => `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td><b>${esc(fmtFullDateVi(r.date))}</b></td>
            ${activeCols.map((c) => `<td class="num">${formatGa4MetricCellHtml(c, r, rep)}</td>`).join('')}
          </tr>`
        )
        .join('');

      const allDaysCount = (rep.dailyTimeline || []).length;
      const isDailyFiltered = Boolean((userQ || cvKw) && rows.length < allDaysCount);
      const dailyTotalsHtml = buildGa4NativeTotalsRowHtml({
        dataset: 'daily',
        activeCols,
        filteredRows: rows,
        allRowsCount: allDaysCount,
        isFiltered: isDailyFiltered,
        rep,
      });

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th onclick="setGa4Sort('date')" data-tip="Ngày ghi nhận dữ liệu">Date${arrow('date')}</th>
              ${ths}
            </tr>
          </thead>
          <tbody>${dailyTotalsHtml}${trs}</tbody>
        </table>
      `;
      renderAnalyticsPagination('ga4PaginationContainer', rows.length, ga4State.page, ga4State.pageSize, 'goToGa4Page', 'ngày');
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 4: SOURCE / MEDIUM & REFERRAL WEBSITES
    // ------------------------------------------------------------------------
    if (dataset === 'sources') {
      const allSrc = rep.sourceMediums || [];
      const refCnt = allSrc.filter((s) => s.isReferral).length;
      const orgCnt = allSrc.filter((s) => s.isOrganic).length;
      const dirCnt = allSrc.filter((s) => s.isDirect).length;

      const effFilter = cfg.isCustom && cfg.presetFilter !== 'all' ? cfg.presetFilter : ga4State.sourceFilter;

      let rows = allSrc.filter((s) => {
        if (effFilter === 'referral' && !s.isReferral) return false;
        if (effFilter === 'organic' && !s.isOrganic) return false;
        if (effFilter === 'google_organic' && String(s.sourceMedium || '').toLowerCase() !== 'google / organic') return false;
        if (effFilter === 'direct' && !s.isDirect) return false;
        if (!matchText(`${s.sourceMedium} ${s.channelGroup}`)) return false;
        return true;
      });

      rows.sort((a, b) => {
        const f = ga4State.sortBy;
        if (f === 'sourceMedium' || f === 'channelGroup') {
          return String(a[f] || '').localeCompare(String(b[f] || ''), 'vi') * dir;
        }
        return (Number(a[f] ?? -999999) - Number(b[f] ?? -999999)) * dir;
      });
      ga4State.filteredRows = rows;

      const totalPages = Math.max(1, Math.ceil(rows.length / ga4State.pageSize));
      if (ga4State.page > totalPages) ga4State.page = totalPages;
      const offset = (ga4State.page - 1) * ga4State.pageSize;
      const slice = rows.slice(offset, offset + ga4State.pageSize);
      const sumFilteredSessions = rows.reduce((acc, s) => acc + Number(s.sessions || 0), 0);

      if (countEl) countEl.textContent = `${fmtNum(rows.length)} nguồn (${fmtNum(sumFilteredSessions)} phiên)`;

      const subBarHtml = !cfg.isCustom
        ? `<div class="ga4-subfilter-bar">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="proj-stat-pill rank-filter-pill ${effFilter === 'all' ? 'active' : ''}" onclick="setGa4SourceFilter('all')">📌 All Sources: <b>${fmtNum(allSrc.length)}</b></span>
              <span class="proj-stat-pill rank-filter-pill ${effFilter === 'referral' ? 'active' : ''}" style="color:var(--pt-cat-text)" onclick="setGa4SourceFilter('referral')" data-tip="Chỉ lọc các Website bên ngoài có link trỏ người dùng về Website của bạn">🌐 Referral (Website khác): <b>${fmtNum(refCnt)}</b></span>
              <span class="proj-stat-pill rank-filter-pill ${effFilter === 'organic' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setGa4SourceFilter('organic')" data-tip="Các công cụ tìm kiếm tự nhiên (Google, Bing, Cốc Cốc...)">🔍 Organic Search: <b>${fmtNum(orgCnt)}</b></span>
              <span class="proj-stat-pill rank-filter-pill ${effFilter === 'direct' ? 'active' : ''}" onclick="setGa4SourceFilter('direct')" data-tip="Truy cập trực tiếp (direct) / (none)">🎯 Direct: <b>${fmtNum(dirCnt)}</b></span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);">Tổng phiên nhóm đang lọc: <b style="color:var(--primary)">${fmtNum(sumFilteredSessions)}</b></div>
          </div>`
        : '';

      if (slice.length === 0) {
        container.innerHTML = `${subBarHtml}<div class="empty-state">Không có nguồn truy cập nào khớp với điều kiện lọc hiện tại.</div>`;
        if (pageEl) pageEl.innerHTML = '';
        updateGa4BulkDock();
        return;
      }

      const ths = activeCols
        .map((c) => `<th class="${c.fmt === 'badge' || c.fmt === 'text' ? '' : 'num'}" onclick="setGa4Sort('${c.key}')" data-tip="${esc(c.tip)}">${esc(c.en)}${arrow(c.key)}</th>`)
        .join('');

      const trs = slice
        .map((s, idx) => {
          const encSm = encodeURIComponent(s.sourceMedium || '');
          return `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td>
              <div style="display:flex;align-items:center;gap:6px;">
                <b style="color:${s.isOrganic ? 'var(--ok-text)' : s.isReferral ? 'var(--primary)' : 'var(--text)'}">${esc(s.sourceMedium)}</b>
                <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyAnalyticsText(event, '${encSm}', this, 'nguồn truy cập')">${ICON_COPY_SVG}</button>
              </div>
            </td>
            ${activeCols.map((c) => `<td class="${c.fmt === 'badge' || c.fmt === 'text' ? '' : 'num'}">${formatGa4MetricCellHtml(c, s, rep)}</td>`).join('')}
          </tr>`;
        })
        .join('');

      const isSourcesFiltered = Boolean(effFilter !== 'all' || userQ || cvKw);
      const sourcesTotalsHtml = buildGa4NativeTotalsRowHtml({
        dataset: 'sources',
        activeCols,
        filteredRows: rows,
        allRowsCount: allSrc.length,
        isFiltered: isSourcesFiltered,
        rep,
      });

      container.innerHTML = `
        ${subBarHtml}
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th onclick="setGa4Sort('sourceMedium')" data-tip="Nguồn và phương tiện dẫn khách vào Website (VD: google / organic, tinhte.vn / referral, (direct) / (none))">Session Source / Medium${arrow('sourceMedium')}</th>
              ${ths}
            </tr>
          </thead>
          <tbody>${sourcesTotalsHtml}${trs}</tbody>
        </table>
      `;
      renderAnalyticsPagination('ga4PaginationContainer', rows.length, ga4State.page, ga4State.pageSize, 'goToGa4Page', 'nguồn truy cập');
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 5: ALL PAGES & SCREENS (pagePath + pageTitle + Views)
    // ------------------------------------------------------------------------
    if (dataset === 'all_pages') {
      let rows = (rep.pagesAndScreens || []).filter((p) => {
        if (cfg.isCustom && cfg.presetFilter === 'converting' && !(p.conversions > 0 || p.revenue > 0)) return false;
        if (cfg.isCustom && cfg.presetFilter === 'lowEngagement' && !(p.sessions >= 15 && p.engagementRate < 45)) return false;
        return matchText(`${p.pagePath} ${p.pageTitle}`);
      });

      rows.sort((a, b) => {
        const f = ga4State.sortBy;
        if (f === 'pagePath' || f === 'pageTitle') {
          return String(a[f] || '').localeCompare(String(b[f] || ''), 'vi') * dir;
        }
        return (Number(a[f] ?? -999999) - Number(b[f] ?? -999999)) * dir;
      });
      ga4State.filteredRows = rows;

      const totalPages = Math.max(1, Math.ceil(rows.length / ga4State.pageSize));
      if (ga4State.page > totalPages) ga4State.page = totalPages;
      const offset = (ga4State.page - 1) * ga4State.pageSize;
      const slice = rows.slice(offset, offset + ga4State.pageSize);
      if (countEl) countEl.textContent = `${fmtNum(rows.length)} trang xem`;

      if (slice.length === 0) {
        container.innerHTML = `<div class="empty-state">Không có trang nào khớp với bộ lọc hiện tại.</div>`;
        if (pageEl) pageEl.innerHTML = '';
        updateGa4BulkDock();
        return;
      }

      const ths = activeCols
        .map((c) => `<th class="${c.fmt === 'text' ? '' : 'num'}" onclick="setGa4Sort('${c.key}')" data-tip="${esc(c.tip)}">${esc(c.en)}${arrow(c.key)}</th>`)
        .join('');

      const trs = slice
        .map((p, idx) => {
          let decoded = p.pagePath || '/';
          try {
            decoded = decodeURIComponent(decoded);
          } catch {}
          const enc = encodeURIComponent(p.pagePath || '/');
          return `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td style="max-width:390px;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="rank-url-path" style="font-size:13px;" title="${esc(decoded)}">${esc(decoded)}</span>
                <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyAnalyticsText(event, '${enc}', this, 'đường dẫn')">${ICON_COPY_SVG}</button>
              </div>
            </td>
            ${activeCols.map((c) => `<td class="${c.fmt === 'text' ? '' : 'num'}">${formatGa4MetricCellHtml(c, p, rep)}</td>`).join('')}
          </tr>`;
        })
        .join('');

      const allPsCount = (rep.pagesAndScreens || []).length;
      const isAllPagesFiltered = Boolean((cfg.isCustom && cfg.presetFilter !== 'all') || userQ || cvKw);
      const allPagesTotalsHtml = buildGa4NativeTotalsRowHtml({
        dataset: 'all_pages',
        activeCols,
        filteredRows: rows,
        allRowsCount: allPsCount,
        isFiltered: isAllPagesFiltered,
        rep,
      });

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th onclick="setGa4Sort('pagePath')" data-tip="Đường dẫn URL của trang được người dùng mở xem (bao gồm cả trang xem thứ 2, thứ 3 trong phiên)">Page Path${arrow('pagePath')}</th>
              ${ths}
            </tr>
          </thead>
          <tbody>${allPagesTotalsHtml}${trs}</tbody>
        </table>
      `;
      renderAnalyticsPagination('ga4PaginationContainer', rows.length, ga4State.page, ga4State.pageSize, 'goToGa4Page', 'trang');
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 6: LANDING PAGES (Customizable Columns!)
    // ------------------------------------------------------------------------
    if (dataset === 'pages') {
      const effLens = cfg.isCustom && cfg.presetFilter !== 'all' ? cfg.presetFilter : ga4State.lens;
      let rows = (rep.landingPages || []).filter((p) => {
        if (effLens === 'converting' && !p.flags?.isConverting) return false;
        if (effLens === 'lowEngagement' && !p.flags?.isLowEngagement) return false;
        if (effLens === 'decay' && !p.flags?.isContentDecay) return false;
        if (effLens === 'growing' && !p.flags?.isGrowing) return false;
        if (!matchText(p.landingPage)) return false;
        return true;
      });

      rows.sort((a, b) => {
        const f = ga4State.sortBy;
        if (f === 'landingPage') return String(a.landingPage || '').localeCompare(String(b.landingPage || ''), 'vi') * dir;
        return (Number(a[f] ?? -999999) - Number(b[f] ?? -999999)) * dir;
      });
      ga4State.filteredRows = rows;

      const totalPages = Math.max(1, Math.ceil(rows.length / ga4State.pageSize));
      if (ga4State.page > totalPages) ga4State.page = totalPages;
      const offset = (ga4State.page - 1) * ga4State.pageSize;
      const slice = rows.slice(offset, offset + ga4State.pageSize);

      if (countEl) {
        countEl.textContent =
          rows.length > 0
            ? `${fmtNum(offset + 1)}–${fmtNum(offset + slice.length)} / ${fmtNum(rows.length)} trang đích`
            : '0 trang đích';
      }

      if (slice.length === 0) {
        container.innerHTML = `<div class="empty-state">Không có trang đích GA4 nào khớp với bộ lọc hiện tại.</div>`;
        if (pageEl) pageEl.innerHTML = '';
        updateGa4BulkDock();
        return;
      }

      const ths = activeCols
        .map((c) => `<th class="num" onclick="setGa4Sort('${c.key}')" data-tip="${esc(c.tip)}">${esc(c.en)}${arrow(c.key)}</th>`)
        .join('');

      const tbodyHtml = slice
        .map((p, idx) => {
          let decodedPath = p.landingPage || '/';
          try {
            decodedPath = decodeURIComponent(decodedPath);
          } catch {}
          const encPath = encodeURIComponent(p.landingPage || '/');

          const tags = [];
          if (state.showInferred) {
            if (p.flags?.isContentDecay) {
              tags.push('<span class="inferred-diag-tag is-danger" data-tip="[Tự suy] Ngưỡng nội bộ: Sụt giảm ≥ 20% lượng phiên so với kỳ trước (kỳ trước ≥ 15 phiên)">📉 Content Decay</span>');
            }
            if (p.flags?.isLowEngagement) {
              tags.push('<span class="inferred-diag-tag" data-tip="[Tự suy] Ngưỡng nội bộ: Trang có ≥ 15 phiên nhưng Engagement Rate < 45%">⚠️ Low Engagement</span>');
            }
          }

          return `<tr>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td style="max-width:430px;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="rank-url-path" style="font-size:13px;" title="${esc(decodedPath)}">${esc(decodedPath)}</span>
                <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyAnalyticsText(event, '${encPath}', this, 'đường dẫn')">${ICON_COPY_SVG}</button>
              </div>
              ${tags.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px;">${tags.join('')}</div>` : ''}
            </td>
            ${activeCols.map((c) => `<td class="num">${formatGa4MetricCellHtml(c, p, rep)}</td>`).join('')}
          </tr>`;
        })
        .join('');

      const allLpCount = (rep.landingPages || []).length;
      const isPagesFiltered = Boolean(effLens !== 'all' || userQ || cvKw);
      const pagesTotalsHtml = buildGa4NativeTotalsRowHtml({
        dataset: 'pages',
        activeCols,
        filteredRows: rows,
        allRowsCount: allLpCount,
        isFiltered: isPagesFiltered,
        rep,
      });

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th onclick="setGa4Sort('landingPage')" data-tip="Trang đầu tiên khách đặt chân vào Website khi bắt đầu phiên truy cập">Landing Page${arrow('landingPage')}</th>
              ${ths}
            </tr>
          </thead>
          <tbody>${pagesTotalsHtml}${tbodyHtml}</tbody>
        </table>
      `;
      renderAnalyticsPagination('ga4PaginationContainer', rows.length, ga4State.page, ga4State.pageSize, 'goToGa4Page', 'trang đích');
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 7: INTERNAL SITE SEARCH KEYWORDS
    // ------------------------------------------------------------------------
    if (dataset === 'site_search') {
      let rows = (rep.siteSearchTerms || []).filter((t) => matchText(t.keyword));
      rows.sort((a, b) => {
        const f = ga4State.sortBy;
        if (f === 'keyword') return String(a.keyword || '').localeCompare(String(b.keyword || ''), 'vi') * dir;
        return (Number(a[f] ?? -1) - Number(b[f] ?? -1)) * dir;
      });
      ga4State.filteredRows = rows;

      const totalPages = Math.max(1, Math.ceil(rows.length / ga4State.pageSize));
      if (ga4State.page > totalPages) ga4State.page = totalPages;
      const offset = (ga4State.page - 1) * ga4State.pageSize;
      const slice = rows.slice(offset, offset + ga4State.pageSize);
      ga4State.currentPageRows = slice;

      if (countEl) countEl.textContent = `${fmtNum(rows.length)} từ khóa tìm nội bộ`;

      if (slice.length === 0) {
        container.innerHTML = `<div class="empty-state">Website chưa phát sinh sự kiện tìm kiếm nội bộ (<code>view_search_results</code>) trong khoảng thời gian này.</div>`;
        if (pageEl) pageEl.innerHTML = '';
        updateGa4BulkDock();
        return;
      }

      const allChecked = slice.every((it) => ga4State.selectedTerms.has(it.keyword));
      const ths = activeCols
        .map((c) => `<th class="num" onclick="setGa4Sort('${c.key}')" data-tip="${esc(c.tip)}">${esc(c.en)}${c.fmt === 'adsVol' ? ' (Ads)' : ''}${arrow(c.key)}</th>`)
        .join('');

      const tbodyHtml = slice
        .map((it, idx) => {
          const encKw = encodeURIComponent(it.keyword);
          const checked = ga4State.selectedTerms.has(it.keyword) ? 'checked' : '';
          return `<tr>
            <td class="col-check">
              <label class="cell-check-hit">
                <input type="checkbox" ${checked} onchange="toggleGa4TermSelect('${encKw}', this.checked)" />
              </label>
            </td>
            <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
            <td>
              <div class="kw-title-row">
                <b style="color:var(--text)">${esc(it.keyword)}</b>
                <button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${encKw}', this, 'từ khóa')">${ICON_COPY_SVG}</button>
              </div>
            </td>
            ${activeCols.map((c) => `<td class="num">${formatGa4MetricCellHtml(c, it, rep)}</td>`).join('')}
          </tr>`;
        })
        .join('');

      const allTermsCount = (rep.siteSearchTerms || []).length;
      const isSearchFiltered = Boolean((userQ || cvKw) && rows.length < allTermsCount);
      const siteSearchTotalsHtml = buildGa4NativeTotalsRowHtml({
        dataset: 'site_search',
        activeCols,
        filteredRows: rows,
        allRowsCount: allTermsCount,
        isFiltered: isSearchFiltered,
        rep,
        hasCheckCol: true,
      });

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th class="col-check">
                <label class="cell-check-hit">
                  <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="toggleGa4SelectAllPage(this.checked)" />
                </label>
              </th>
              <th style="width:42px">#</th>
              <th onclick="setGa4Sort('keyword')" data-tip="Từ khóa khách hàng trực tiếp gõ vào ô tìm kiếm nội bộ trên Website">Search Term${arrow('keyword')}</th>
              ${ths}
            </tr>
          </thead>
          <tbody>${siteSearchTotalsHtml}${tbodyHtml}</tbody>
        </table>
      `;
      renderAnalyticsPagination('ga4PaginationContainer', rows.length, ga4State.page, ga4State.pageSize, 'goToGa4Page', 'từ khóa tìm nội bộ');
      updateGa4BulkDock();
      return;
    }

    // ------------------------------------------------------------------------
    // DATASET 8: CHANNELS & DEVICES SHARE (Customizable Columns!)
    // ------------------------------------------------------------------------
    const combined = [
      ...(rep.channels || []).map((c, i) => ({
        ...c,
        rowIdxLabel: String(i + 1),
        labelName: c.channel,
        dimensionType: 'Channel Group',
        isOrg: /organic search/i.test(c.channel),
      })),
      ...(rep.devices || []).map((d, i) => ({
        ...d,
        rowIdxLabel: `D${i + 1}`,
        labelName: String(d.device || '').toUpperCase(),
        dimensionType: 'Device Category',
        isOrg: false,
      })),
    ].filter((row) => {
      if (cfg.isCustom && cfg.presetFilter === 'channels_only' && row.dimensionType !== 'Channel Group') return false;
      if (cfg.isCustom && cfg.presetFilter === 'devices_only' && row.dimensionType !== 'Device Category') return false;
      return matchText(`${row.labelName} ${row.dimensionType}`);
    });

    ga4State.filteredRows = combined;
    if (countEl) countEl.textContent = `${(rep.channels || []).length} kênh • ${(rep.devices || []).length} thiết bị`;
    if (pageEl) pageEl.innerHTML = '';

    const ths = activeCols
      .map((c) => `<th class="${c.fmt === 'badge' ? '' : 'num'}" data-tip="${esc(c.tip)}">${esc(c.en)}</th>`)
      .join('');

    const rowsHtml = combined
      .map(
        (r) => `<tr style="${r.isOrg ? 'background:rgba(16,185,129,0.07);' : ''}">
          <td style="width:42px;color:var(--text-muted)">${esc(r.rowIdxLabel)}</td>
          <td>
            <b style="color:${r.isOrg ? 'var(--ok-text)' : 'var(--text)'}">${esc(r.labelName)}</b>
          </td>
          ${activeCols.map((c) => `<td class="${c.fmt === 'badge' ? '' : 'num'}">${formatGa4MetricCellHtml(c, r, rep)}</td>`).join('')}
        </tr>`
      )
      .join('');

    const isChannelsFiltered = Boolean(userQ || cvKw);
    const channelsTotalsHtml = buildGa4NativeTotalsRowHtml({
      dataset: 'channels',
      activeCols,
      filteredRows: combined,
      allRowsCount: (rep.channels || []).length + (rep.devices || []).length,
      isFiltered: isChannelsFiltered,
      rep,
      presetFilter: cfg.presetFilter || 'all',
    });

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            <th data-tip="Nhóm kênh nguồn truy cập mặc định của GA4 (Organic Search, Direct, Referral...) hoặc loại thiết bị">Session Default Channel Group / Device</th>
            ${ths}
          </tr>
        </thead>
        <tbody>${channelsTotalsHtml}${rowsHtml}</tbody>
      </table>
    `;
    updateGa4BulkDock();
  }

  // ==========================================================================
  // GA4 Column Customizer Modal & Custom View Stream Builder Modal
  // ==========================================================================

  function renderColCheckboxItemsHtml(containerId, catalogCols, selectedSet, inputNamePrefix) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = catalogCols
      .map((col) => {
        const checked = selectedSet.has(col.key);
        const isGsc = String(col.key || '').startsWith('gsc');
        return `
          <label class="ga4-col-check-item ${checked ? 'is-checked' : ''}">
            <input type="checkbox" name="${esc(inputNamePrefix)}" value="${esc(col.key)}" ${checked ? 'checked' : ''} onchange="onToggleGa4ColCheckboxItem(this)" />
            <div class="ga4-col-item-body">
              <div class="ga4-col-item-en">
                <span>${esc(col.en)}</span>
                ${isGsc ? '<span class="tag pt-Category" style="font-size:9.5px;padding:0 5px;">GSC</span>' : ''}
              </div>
              <div class="ga4-col-item-vi">${esc(col.viReport || col.tip)}</div>
            </div>
          </label>
        `;
      })
      .join('');
  }

  function onToggleGa4ColCheckboxItem(inp) {
    const lbl = inp?.closest('.ga4-col-check-item');
    if (lbl) lbl.classList.toggle('is-checked', Boolean(inp.checked));
    updateGa4ColModalCounter();
  }

  function updateGa4ColModalCounter() {
    const cntEl = document.getElementById('ga4ColSelectedCounter');
    if (!cntEl) return;
    const boxes = document.querySelectorAll('#ga4ColCheckGrid input[name="ga4ColPick"]');
    const checked = Array.from(boxes).filter((b) => b.checked).length;
    cntEl.textContent = `Đang chọn ${checked} / ${boxes.length} cột chỉ số`;
  }

  function openGa4ColumnModal() {
    const cfg = resolveActiveGa4ViewConfig();
    const titleEl = document.getElementById('ga4ColModalTitle');
    const subEl = document.getElementById('ga4ColModalSub');
    if (titleEl) {
      titleEl.textContent = `⚙ Tùy chỉnh Cột Dữ liệu — ${cfg.title}`;
    }
    if (subEl) {
      subEl.textContent = cfg.isCustom
        ? `Cập nhật danh sách cột chỉ số riêng cho luồng View tùy chỉnh "${cfg.title}".`
        : 'Tích chọn các chỉ số bạn muốn hiển thị trên bảng và bản xuất Excel/CSV (tự động ghi nhớ trên trình duyệt).';
    }
    renderColCheckboxItemsHtml('ga4ColCheckGrid', cfg.catalogCols, new Set(cfg.colKeys), 'ga4ColPick');
    updateGa4ColModalCounter();
    document.getElementById('ga4ColumnModal')?.classList.add('open');
  }

  function applyGa4ColPreset(mode) {
    const cfg = resolveActiveGa4ViewConfig();
    const targetSet =
      mode === 'all'
        ? new Set(cfg.catalogCols.map((c) => c.key))
        : new Set(getDefaultGa4ColsForDataset(cfg.dataset));
    renderColCheckboxItemsHtml('ga4ColCheckGrid', cfg.catalogCols, targetSet, 'ga4ColPick');
    updateGa4ColModalCounter();
  }

  function saveGa4ColumnModalSelection() {
    const boxes = Array.from(document.querySelectorAll('#ga4ColCheckGrid input[name="ga4ColPick"]:checked'));
    const picked = boxes.map((b) => b.value);
    if (picked.length === 0) {
      showToast('Vui lòng tích chọn ít nhất 1 cột dữ liệu để hiển thị.', 'error');
      return;
    }
    const cfg = resolveActiveGa4ViewConfig();
    if (cfg.isCustom && cfg.customView) {
      cfg.customView.cols = picked;
      persistGa4CustomViews();
      renderGa4CustomViewsStrip();
    } else {
      ga4State.customColsByDataset[cfg.dataset] = picked;
      persistGa4CustomCols();
    }
    window.closeModal?.('ga4ColumnModal');
    applyGa4FiltersAndRenderTable();
    showToast(`Đã cập nhật ${picked.length} cột dữ liệu cho "${cfg.title}"!`, 'success');
  }

  function populateGa4CustomViewPresetFilters(dataset, selectedVal = 'all') {
    const sel = document.getElementById('selGa4CvPresetFilter');
    const row = document.getElementById('ga4CvFilterRow');
    if (!sel) return;
    if (row) row.style.display = dataset === 'kpi_summary' || dataset === 'monthly' ? 'none' : 'grid';

    let opts = [{ val: 'all', label: 'Tất cả dòng dữ liệu' }];
    if (dataset === 'sources') {
      opts = [
        { val: 'all', label: 'Tất cả Nguồn / Phương tiện' },
        { val: 'referral', label: '🌐 Chỉ nguồn Website khác trỏ về (Referral)' },
        { val: 'organic', label: '🔍 Chỉ nguồn Tìm kiếm tự nhiên (Organic Search)' },
        { val: 'google_organic', label: '🇬 Chỉ riêng Google Organic (google / organic)' },
        { val: 'direct', label: '🎯 Chỉ truy cập trực tiếp (Direct)' },
      ];
    } else if (dataset === 'pages') {
      opts = [
        { val: 'all', label: 'Tất cả Trang đích (Landing Pages)' },
        { val: 'converting', label: '🏆 Chỉ trang có chuyển đổi (Key Events > 0)' },
        { val: 'lowEngagement', label: '⚠️ Chỉ trang tương tác thấp (< 45%)' },
        { val: 'decay', label: '📉 Chỉ trang suy giảm traffic (Content Decay)' },
        { val: 'growing', label: '📈 Chỉ trang đang tăng trưởng (+20%)' },
      ];
    } else if (dataset === 'all_pages') {
      opts = [
        { val: 'all', label: 'Tất cả Trang & Màn hình' },
        { val: 'converting', label: '🏆 Chỉ trang tạo chuyển đổi' },
        { val: 'lowEngagement', label: '⚠️ Chỉ trang tương tác thấp (< 45%)' },
      ];
    } else if (dataset === 'channels') {
      opts = [
        { val: 'all', label: 'Gộp cả Kênh nguồn & Thiết bị' },
        { val: 'channels_only', label: '🌐 Chỉ bảng Nhóm Kênh (Default Channel Group)' },
        { val: 'devices_only', label: '📱 Chỉ bảng Danh mục Thiết bị (Device Category)' },
      ];
    }
    sel.innerHTML = opts
      .map((o) => `<option value="${esc(o.val)}" ${o.val === selectedVal ? 'selected' : ''}>${esc(o.label)}</option>`)
      .join('');
  }

  function onChangeGa4CustomViewDataset(dataset, customCols = null, presetFilter = 'all') {
    const ds = GA4_DATASET_CATALOGS[dataset] ? dataset : 'kpi_summary';
    populateGa4CustomViewPresetFilters(ds, presetFilter);
    const cat = GA4_DATASET_CATALOGS[ds];
    const selected = new Set(Array.isArray(customCols) && customCols.length > 0 ? customCols : getDefaultGa4ColsForDataset(ds));
    renderColCheckboxItemsHtml('ga4CvColCheckGrid', cat.columns, selected, 'ga4CvColPick');
  }

  function toggleAllGa4CvCols(selectAll) {
    const ds = document.getElementById('selGa4CvDataset')?.value || 'kpi_summary';
    const cat = GA4_DATASET_CATALOGS[ds] || GA4_DATASET_CATALOGS.kpi_summary;
    const set = selectAll
      ? new Set(cat.columns.map((c) => c.key))
      : new Set(getDefaultGa4ColsForDataset(ds));
    renderColCheckboxItemsHtml('ga4CvColCheckGrid', cat.columns, set, 'ga4CvColPick');
  }

  function openGa4CustomViewModal(editId = '') {
    const idInp = document.getElementById('inpGa4CvId');
    const nameInp = document.getElementById('inpGa4CvName');
    const dsSel = document.getElementById('selGa4CvDataset');
    const kwInp = document.getElementById('inpGa4CvKeywordFilter');
    const delBtn = document.getElementById('btnDeleteGa4Cv');
    const titleEl = document.getElementById('ga4CustomViewModalTitle');

    const existing = editId ? ga4State.customViews.find((v) => v.id === editId) : null;
    if (existing) {
      if (titleEl) titleEl.textContent = `✎ Chỉnh sửa Luồng View: ${existing.name}`;
      if (idInp) idInp.value = existing.id;
      if (nameInp) nameInp.value = existing.name;
      if (dsSel) dsSel.value = existing.dataset;
      if (kwInp) kwInp.value = existing.keywordFilter || '';
      if (delBtn) delBtn.style.display = 'inline-flex';
      onChangeGa4CustomViewDataset(existing.dataset, existing.cols, existing.presetFilter || 'all');
    } else {
      if (titleEl) titleEl.textContent = '➕ Tạo Luồng View Bổ sung (GA4)';
      if (idInp) idInp.value = '';
      if (nameInp) nameInp.value = '';
      if (dsSel) dsSel.value = 'sources';
      if (kwInp) kwInp.value = '';
      if (delBtn) delBtn.style.display = 'none';
      onChangeGa4CustomViewDataset('sources', null, 'referral');
    }

    document.getElementById('ga4CustomViewModal')?.classList.add('open');
    setTimeout(() => nameInp?.focus(), 60);
  }

  function editGa4CustomView(event, viewId) {
    event?.stopPropagation();
    openGa4CustomViewModal(viewId);
  }

  function saveGa4CustomViewUi() {
    const editId = (document.getElementById('inpGa4CvId')?.value || '').trim();
    const name = (document.getElementById('inpGa4CvName')?.value || '').trim();
    const dataset = document.getElementById('selGa4CvDataset')?.value || 'kpi_summary';
    const presetFilter = document.getElementById('selGa4CvPresetFilter')?.value || 'all';
    const keywordFilter = (document.getElementById('inpGa4CvKeywordFilter')?.value || '').trim();
    const cols = Array.from(document.querySelectorAll('#ga4CvColCheckGrid input[name="ga4CvColPick"]:checked')).map(
      (b) => b.value
    );

    if (!name) {
      showToast('Vui lòng đặt tên ngắn gọn cho luồng View (VD: Nguồn Referral, KPI Tháng...).', 'error');
      document.getElementById('inpGa4CvName')?.focus();
      return;
    }
    if (cols.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 cột chỉ số cho luồng View này.', 'error');
      return;
    }

    let targetId = editId;
    if (editId) {
      const idx = ga4State.customViews.findIndex((v) => v.id === editId);
      if (idx >= 0) {
        ga4State.customViews[idx] = { id: editId, name, dataset, presetFilter, keywordFilter, cols };
      }
    } else {
      targetId = `cv_${Date.now().toString(36)}`;
      ga4State.customViews.push({ id: targetId, name, dataset, presetFilter, keywordFilter, cols });
    }

    persistGa4CustomViews();
    window.closeModal?.('ga4CustomViewModal');
    setGa4SubView(targetId);
    showToast(`Đã lưu và mở luồng View "${name}"!`, 'success');
  }

  function deleteCurrentGa4CustomView() {
    const editId = (document.getElementById('inpGa4CvId')?.value || '').trim();
    if (!editId) return;
    const cv = ga4State.customViews.find((v) => v.id === editId);
    if (!confirm(`Xóa luồng View tùy chỉnh "${cv?.name || editId}"?`)) return;
    ga4State.customViews = ga4State.customViews.filter((v) => v.id !== editId);
    persistGa4CustomViews();
    window.closeModal?.('ga4CustomViewModal');
    if (ga4State.subView === editId) {
      setGa4SubView('kpi_summary');
    } else {
      renderGa4CustomViewsStrip();
    }
    showToast('Đã xóa luồng View tùy chỉnh.', 'success');
  }

  function toggleGa4TermSelect(encodedKw, checked) {
    const kw = decodeURIComponent(encodedKw);
    if (checked) ga4State.selectedTerms.add(kw);
    else ga4State.selectedTerms.delete(kw);
    applyGa4FiltersAndRenderTable();
  }

  function toggleGa4SelectAllPage(checked) {
    for (const r of ga4State.currentPageRows) {
      if (checked) ga4State.selectedTerms.add(r.keyword);
      else ga4State.selectedTerms.delete(r.keyword);
    }
    applyGa4FiltersAndRenderTable();
  }

  function clearGa4Selection() {
    ga4State.selectedTerms.clear();
    applyGa4FiltersAndRenderTable();
  }

  function updateGa4BulkDock() {
    const dock = document.getElementById('ga4BulkDock');
    const cntEl = document.getElementById('lblGa4SelectedCount');
    const tblExp = document.getElementById('btnGa4TableExport');
    const topExp = document.getElementById('btnTopExportXlsx');
    const cnt = resolveActiveGa4ViewConfig().dataset === 'site_search' ? ga4State.selectedTerms.size : 0;

    if (cntEl) cntEl.textContent = fmtNum(cnt);
    if (dock) dock.style.display = state.workspaceMode === 'ga4' && cnt > 0 ? 'flex' : 'none';
    const expLabel = cnt > 0 ? `Xuất dữ liệu (${fmtNum(cnt)})` : 'Xuất dữ liệu';
    if (tblExp) setExportButtonLabel(tblExp, expLabel);
    if (topExp && state.workspaceMode === 'ga4') {
      setExportButtonLabel(topExp, expLabel);
    }
  }

  async function enrichSelectedGa4SiteSearchWithAds() {
    if (!state.providers?.googleAds?.ready) {
      showToast('Vui lòng kết nối Google Ads API trước khi đo Volume.', 'error');
      return;
    }
    const targets = Array.from(ga4State.selectedTerms).slice(0, 300);
    if (targets.length === 0) return;
    try {
      const res = await apiFetch('/api/ga4/enrich-ads', {
        method: 'POST',
        body: { keywords: targets },
      });
      const map = new Map((res.items || []).map((it) => [String(it.keyword || '').toLowerCase(), it]));
      if (ga4State.report?.siteSearchTerms) {
        ga4State.report.siteSearchTerms = ga4State.report.siteSearchTerms.map((t) => {
          const hit = map.get(t.keyword);
          return hit ? { ...t, avgMonthlySearches: hit.avgMonthlySearches, metricsFromArchive: false } : t;
        });
      }
      applyGa4FiltersAndRenderTable();
      showToast(`Đã cập nhật Volume Google Ads cho ${map.size} từ khóa tìm kiếm nội bộ!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function pushGa4SiteSearchToRankCheck() {
    const targets = Array.from(ga4State.selectedTerms);
    if (targets.length === 0) return;
    enterSerpListWorkspace(true);
    const ta = document.getElementById('inpSerpListKeywords');
    if (ta) ta.value = targets.join('\n');
    window.updateSerpListCounter?.();
    showToast(`Đã chuyển ${fmtNum(targets.length)} từ khóa khách tìm trên web sang Check Rank!`, 'success');
  }

  function pushGa4SiteSearchToQuickDiscover() {
    const targets = Array.from(ga4State.selectedTerms).slice(0, 20);
    if (targets.length === 0) return;
    saveCurrentFeatureSession?.();
    state.workspaceMode = 'quick';
    state.activeProject = null;
    window.switchLookupTab?.('ads_ideas');
    enterQuickCleanWorkspace(true);
    const inp = document.getElementById('ideasKeywords');
    if (inp) inp.value = targets.join(', ');
    showToast(`Đã điền từ khóa khách tìm nội bộ vào ô Khám phá Google Ads — Nhấn Enter để mở rộng!`, 'success');
  }

  async function exportGa4Excel(forceSelectedOnly = false) {
    if (ga4State.mainTab === 'custom_explorer') {
      await exportGa4CustomReportExcel();
      return;
    }
    if (ga4State.mainTab === 'full_funnel') {
      await exportGa4FullFunnelExcel();
      return;
    }
    if (ga4State.subView === 'url_list') {
      await exportUrlListExcel('ga4');
      return;
    }
    const rep = ga4State.report;
    if (!rep) {
      showToast('Hãy bấm "Tải & Phân tích GA4" trước khi xuất file Excel.', 'error');
      return;
    }
    const cfg = resolveActiveGa4ViewConfig();
    const useSel = (forceSelectedOnly || ga4State.selectedTerms.size > 0) && cfg.dataset === 'site_search';
    const exportTerms = useSel
      ? (rep.siteSearchTerms || []).filter((t) => ga4State.selectedTerms.has(t.keyword))
      : cfg.dataset === 'site_search'
        ? ga4State.filteredRows
        : (rep.siteSearchTerms || []);

    const kpiColKeys = (ga4State.customColsByDataset?.kpi_summary?.length
      ? ga4State.customColsByDataset.kpi_summary
      : getDefaultGa4ColsForDataset('kpi_summary'));

    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `GA4-SEO-${buildAsciiFileSlug(rep.propertyName || rep.propertyId || 'property')}-${dateTag}.xlsx`;

    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: 'ga4',
        showInferred: Boolean(state.showInferred),
        subView: cfg.dataset,
        activeViewTitle: cfg.title,
        activeColKeys: cfg.colKeys,
        kpiColKeys,
        landingPages: cfg.dataset === 'pages' ? ga4State.filteredRows : rep.landingPages,
        pagesAndScreens: cfg.dataset === 'all_pages' ? ga4State.filteredRows : rep.pagesAndScreens,
        sourceMediums: cfg.dataset === 'sources' ? ga4State.filteredRows : rep.sourceMediums,
        dailyTimeline: cfg.dataset === 'daily' ? ga4State.filteredRows : rep.dailyTimeline,
        monthlyBreakdown: cfg.dataset === 'monthly' ? ga4State.filteredRows : rep.monthlyBreakdown,
        siteSearchTerms: exportTerms,
        ga4Report: {
          propertyId: rep.propertyId,
          propertyName: rep.propertyName,
          accountEmail: rep.accountEmail,
          channelScope: rep.channelScope,
          comparePrevious: rep.comparePrevious,
          hasAnyRevenue: rep.hasAnyRevenue,
          gscLinkedSite: rep.gscLinkedSite,
          websiteKpiSummary: rep.websiteKpiSummary,
          monthlyBreakdown: rep.monthlyBreakdown,
          ranges: rep.ranges,
          totals: rep.totals,
          sitewideTotals: rep.sitewideTotals,
          channels: rep.channels,
          devices: rep.devices,
        },
      }),
    });
    if (!resp.ok) throw new Error(`Lỗi xuất Excel GA4 (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`Đã xuất báo cáo Google Analytics 4 ra file Excel (.xlsx — 5 Sheet)!`, 'success');
  }

  function buildGa4ExportRows2D(forceSelectedOnly = false) {
    const rep = ga4State.report;
    if (!rep) return { rows2D: [], cfg: null };

    const cfg = resolveActiveGa4ViewConfig();
    const activeDefs = cfg.colKeys
      .map((k) => cfg.catalogCols.find((c) => c.key === k))
      .filter(Boolean);
    const rows2D = [];

    if (cfg.dataset === 'kpi_summary') {
      const headers = ['#', 'Tên chỉ số (Báo cáo)', 'Metric (Google)', 'Source / Scope', 'Current Period'];
      if (rep.comparePrevious) headers.push('Previous Period', 'Change (Δ)', 'Change (%)');
      rows2D.push(headers);

      activeDefs.forEach((def, idx) => {
        const item = rep.websiteKpiSummary?.[def.key] || null;
        const row = [
          idx + 1,
          def.viReport,
          def.en,
          def.scopeTag,
          item ? formatRawGa4SheetCell(def, item.current) : '',
        ];
        if (rep.comparePrevious) {
          row.push(
            item && item.previous != null ? formatRawGa4SheetCell(def, item.previous) : '',
            item?.delta != null && Number.isFinite(Number(item.delta)) ? Number(item.delta) : '',
            item?.deltaPct != null && Number.isFinite(Number(item.deltaPct)) ? Number(item.deltaPct) : ''
          );
        }
        rows2D.push(row);
      });

      const months = rep.monthlyBreakdown || [];
      if (months.length > 0) {
        rows2D.push([]);
        rows2D.push(['#', 'Month', 'YearMonth', ...activeDefs.map((d) => d.en)]);
        months.forEach((m, mIdx) => {
          rows2D.push([
            mIdx + 1,
            m.monthLabel || '',
            m.isoMonth || '',
            ...activeDefs.map((d) => formatRawGa4SheetCell(d, m[d.monthlyKey || d.key])),
          ]);
        });
      }
    } else if (cfg.dataset === 'monthly') {
      rows2D.push(['#', 'Month', 'YearMonth', ...activeDefs.map((d) => d.en)]);
      (ga4State.filteredRows || []).forEach((m, idx) => {
        rows2D.push([
          idx + 1,
          m.monthLabel || '',
          m.isoMonth || '',
          ...activeDefs.map((d) => formatRawGa4SheetCell(d, m[d.monthlyKey || d.key])),
        ]);
      });
    } else {
      const dimHeader =
        cfg.dataset === 'sources'
          ? 'Session Source / Medium'
          : cfg.dataset === 'all_pages'
            ? 'Page Path'
            : cfg.dataset === 'site_search'
              ? 'Search Term'
              : cfg.dataset === 'daily'
                ? 'Date'
                : cfg.dataset === 'channels'
                  ? 'Channel Group / Device'
                  : 'Landing Page';
      const dimKey =
        cfg.dataset === 'sources'
          ? 'sourceMedium'
          : cfg.dataset === 'all_pages'
            ? 'pagePath'
            : cfg.dataset === 'site_search'
              ? 'keyword'
              : cfg.dataset === 'daily'
                ? 'date'
                : cfg.dataset === 'channels'
                  ? 'labelName'
                  : 'landingPage';

      const useSel = (forceSelectedOnly || ga4State.selectedTerms.size > 0) && cfg.dataset === 'site_search';
      const targetRows = useSel
        ? (rep.siteSearchTerms || []).filter((t) => ga4State.selectedTerms.has(t.keyword))
        : ga4State.filteredRows || [];

      rows2D.push(['#', dimHeader, ...activeDefs.map((d) => d.en)]);

      if (!useSel) {
        const baseTot = buildGa4BaseDatasetTotals(cfg.dataset, rep, cfg.presetFilter || 'all');
        const isFilteredNow = Boolean(
          ga4State.searchQuery ||
            cfg.keywordFilter ||
            (cfg.dataset === 'pages' && (cfg.presetFilter !== 'all' || ga4State.lens !== 'all')) ||
            (cfg.dataset === 'sources' && (cfg.presetFilter !== 'all' || ga4State.sourceFilter !== 'all'))
        );
        const totObj = isFilteredNow
          ? computeGa4SubsetAggregates(cfg.dataset, targetRows, baseTot)
          : baseTot;
        rows2D.push([
          '',
          isFilteredNow ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng',
          ...activeDefs.map((d) => formatRawGa4SheetCell(d, totObj?.[d.key])),
        ]);
      }

      targetRows.forEach((r, idx) => {
        rows2D.push([
          idx + 1,
          r[dimKey] ?? '',
          ...activeDefs.map((d) => formatRawGa4SheetCell(d, r[d.key])),
        ]);
      });
    }

    return { rows2D, cfg };
  }

  async function copyGa4ForGoogleSheets(forceSelectedOnly = false) {
    if (ga4State.mainTab === 'custom_explorer') {
      await copyGa4CustomReportForGoogleSheets();
      return;
    }
    if (ga4State.mainTab === 'full_funnel') {
      await copyGa4FullFunnelForGoogleSheets();
      return;
    }
    if (ga4State.subView === 'url_list') {
      await copyUrlListForGoogleSheets('ga4');
      return;
    }
    const rep = ga4State.report;
    if (!rep) {
      showToast('Hãy bấm "Tải & Phân tích GA4" trước khi sao chép dữ liệu.', 'error');
      return;
    }
    const { rows2D, cfg } = buildGa4ExportRows2D(forceSelectedOnly);
    if (rows2D.length <= 1) {
      showToast('Không có dữ liệu GA4 nào trong bảng hiện tại để sao chép.', 'error');
      return;
    }
    await (copyRows2DForGoogleSheets ? copyRows2DForGoogleSheets(rows2D) : copyTextToClipboard(rows2D.map((r) => r.join('\t')).join('\r\n')));
    showToast(
      `📋 Đã copy bảng "${cfg?.title || 'GA4'}" dữ liệu thô — Sang Google Sheets bấm Ctrl + V để dán ngay!`,
      'success'
    );
  }

  function exportGa4Csv(forceSelectedOnly = false) {
    if (ga4State.mainTab === 'custom_explorer') {
      exportGa4CustomReportCsv();
      return;
    }
    if (ga4State.mainTab === 'full_funnel') {
      exportGa4FullFunnelCsv();
      return;
    }
    if (ga4State.subView === 'url_list') {
      exportUrlListCsv('ga4');
      return;
    }
    const rep = ga4State.report;
    if (!rep) {
      showToast('Chưa có dữ liệu GA4 để xuất CSV.', 'error');
      return;
    }
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const { rows2D, cfg } = buildGa4ExportRows2D(forceSelectedOnly);
    const lines = rows2D.map((row) => row.map(escCsv).join(','));

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GA4-${buildAsciiFileSlug(cfg.title || 'view')}-${buildAsciiFileSlug(rep.propertyName || 'ga4')}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast(`Đã xuất "${cfg.title}" ra file CSV theo đúng các cột đang chọn!`, 'success');
  }

  function copyAnalyticsText(event, encodedStr, btnEl, label) {
    flashCopyButton(event, decodeURIComponent(encodedStr), btnEl, label);
  }

  function onProvidersUpdatedAnalytics() {
    if (state.workspaceMode === 'gsc') {
      syncAnalyticsSidebarAccountBox();
      syncGscControlBarUi();
    } else if (isGa4FamilyMode()) {
      syncAnalyticsSidebarAccountBox();
      syncGa4ControlBarUi();
    }
  }

  function onInferredToggleAnalytics() {
    if (state.workspaceMode === 'gsc') {
      renderGscEverything();
    } else if (isGa4FamilyMode()) {
      renderGa4Everything();
    }
  }

  function getAnalyticsSnapshotForAi() {
    return {
      gscReport: gscState.report,
      gscSubView: gscState.subView,
      gscFilteredRows: gscState.filteredRows,
      ga4MainTab: ga4State.mainTab,
      ga4Report: ga4State.report,
      ga4SubView: ga4State.subView,
      ga4FilteredRows: ga4State.filteredRows,
      ga4FunnelReport: ga4State.funnel.report,
      ga4FunnelLens: ga4State.funnel.lens,
      ga4FunnelFilteredRows: ga4State.funnel.filteredRows,
      ga4CustomReport: ga4State.explorer.report,
      ga4CustomTitle: ga4State.explorer.activeTitle,
      ga4CustomFilteredRows: ga4State.explorer.filteredRows,
    };
  }

  // ==========================================================================
  // 6. GA4 CUSTOM REPORT EXPLORER (0ms Local Matrix + 1-Roundtrip API + SQLite Saved Library)
  // ==========================================================================

  const GA4_EXPLORER_DIMENSIONS = [
    // Group 1: Trang & Nội dung (Page & Content)
    { apiName: 'landingPage', en: 'Landing Page', vi: 'Đường dẫn trang đích mở đầu phiên (không gồm query ?)', group: 'Trang & URL', isUrl: true },
    { apiName: 'landingPagePlusQueryString', en: 'Landing Page + Query String', vi: 'Trang đích đầu phiên kèm đầy đủ tham số ?query', group: 'Trang & URL', isUrl: true },
    { apiName: 'pagePath', en: 'Page Path', vi: 'Đường dẫn mọi trang được mở xem (tương thích Views & Events)', group: 'Trang & URL', isUrl: true },
    { apiName: 'pagePathPlusQueryString', en: 'Page Path + Query String', vi: 'Đường dẫn trang kèm tham số ?query', group: 'Trang & URL', isUrl: true },
    { apiName: 'pageTitle', en: 'Page Title', vi: 'Tiêu đề thẻ <title> của trang web', group: 'Trang & URL' },
    { apiName: 'hostName', en: 'Hostname', vi: 'Tên miền / Subdomain nơi trang được tải', group: 'Trang & URL' },
    { apiName: 'contentGroup', en: 'Content Group', vi: 'Nhóm nội dung phân loại trên GA4 / GTM', group: 'Trang & URL' },
    { apiName: 'pageReferrer', en: 'Page Referrer', vi: 'URL đầy đủ của trang trước đó / bài báo ngoài trỏ link về', group: 'Trang & URL', isUrl: true },

    // Group 2: Nguồn Traffic & Chiến dịch
    { apiName: 'sessionDefaultChannelGroup', en: 'Session Default Channel Group', vi: 'Nhóm kênh mặc định của phiên (Organic Search, Direct, Referral...)', group: 'Nguồn Traffic & Kênh' },
    { apiName: 'sessionSourceMedium', en: 'Session Source / Medium', vi: 'Nguồn / Phương tiện phiên (VD: google / organic, vnexpress.net / referral)', group: 'Nguồn Traffic & Kênh' },
    { apiName: 'sessionSource', en: 'Session Source', vi: 'Tên nguồn giới thiệu phiên (google, direct, facebook, tên miền ngoài...)', group: 'Nguồn Traffic & Kênh' },
    { apiName: 'sessionMedium', en: 'Session Medium', vi: 'Phương tiện tiếp thị của phiên (organic, referral, cpc, (none)...)', group: 'Nguồn Traffic & Kênh' },
    { apiName: 'sessionCampaignName', en: 'Session Campaign', vi: 'Tên chiến dịch UTM (utm_campaign) của phiên', group: 'Nguồn Traffic & Kênh' },
    { apiName: 'firstUserDefaultChannelGroup', en: 'First User Channel Group', vi: 'Nhóm kênh đầu tiên đưa người dùng biết tới Website', group: 'Nguồn Traffic & Kênh' },
    { apiName: 'firstUserSourceMedium', en: 'First User Source / Medium', vi: 'Nguồn / Phương tiện thu hút người dùng ở lần truy cập đầu tiên', group: 'Nguồn Traffic & Kênh' },

    // Group 3: Thời gian
    { apiName: 'date', en: 'Date', vi: 'Ngày cụ thể (YYYY-MM-DD)', group: 'Thời gian' },
    { apiName: 'yearMonth', en: 'Year Month', vi: 'Tháng lịch (YYYY-MM) — theo dõi chuỗi nhiều tháng', group: 'Thời gian' },
    { apiName: 'yearWeek', en: 'Year Week', vi: 'Tuần trong năm (YYYYWW)', group: 'Thời gian' },
    { apiName: 'dayOfWeekName', en: 'Day of Week', vi: 'Thứ trong tuần (Monday..Sunday)', group: 'Thời gian' },
    { apiName: 'hour', en: 'Hour', vi: 'Khung giờ truy cập trong ngày (00..23)', group: 'Thời gian' },

    // Group 4: Sự kiện, Tìm kiếm & Click
    { apiName: 'eventName', en: 'Event Name', vi: 'Tên sự kiện GA4 (page_view, click, purchase, zalo_click, call...)', group: 'Sự kiện & Hành vi' },
    { apiName: 'searchTerm', en: 'Search Term', vi: 'Từ khóa khách gõ vào ô tìm kiếm nội bộ trên web', group: 'Sự kiện & Hành vi' },
    { apiName: 'linkUrl', en: 'Link URL (Outbound)', vi: 'URL liên kết ngoài mà khách đã nhấp chuột', group: 'Sự kiện & Hành vi', isUrl: true },
    { apiName: 'linkDomain', en: 'Link Domain (Outbound)', vi: 'Tên miền ngoài nhận lượt nhấp từ website của bạn', group: 'Sự kiện & Hành vi' },
    { apiName: 'fileName', en: 'File Name', vi: 'Tên tệp tài liệu khách tải về (file_download)', group: 'Sự kiện & Hành vi' },

    // Group 5: Thiết bị & Địa lý
    { apiName: 'deviceCategory', en: 'Device Category', vi: 'Loại thiết bị (mobile, desktop, tablet)', group: 'Thiết bị & Địa lý' },
    { apiName: 'operatingSystem', en: 'Operating System', vi: 'Hệ điều hành (Windows, iOS, Android, Macintosh...)', group: 'Thiết bị & Địa lý' },
    { apiName: 'browser', en: 'Browser', vi: 'Trình duyệt (Chrome, Safari, Edge...)', group: 'Thiết bị & Địa lý' },
    { apiName: 'country', en: 'Country', vi: 'Quốc gia truy cập (Vietnam, United States...)', group: 'Thiết bị & Địa lý' },
    { apiName: 'city', en: 'City', vi: 'Tỉnh / Thành phố truy cập (Ho Chi Minh City, Hanoi...)', group: 'Thiết bị & Địa lý' },
    { apiName: 'region', en: 'Region', vi: 'Vùng / Khu vực địa lý', group: 'Thiết bị & Địa lý' },
  ];

  const GA4_EXPLORER_METRICS = [
    // Lưu lượng & Người dùng
    { apiName: 'sessions', en: 'Sessions', vi: 'Tổng số phiên truy cập', fmt: 'int', additive: true, group: 'Lưu lượng & Người dùng' },
    { apiName: 'engagedSessions', en: 'Engaged Sessions', vi: 'Số phiên có tương tác thực tế (>10s, ≥2 trang hoặc chuyển đổi)', fmt: 'int', additive: true, group: 'Lưu lượng & Người dùng' },
    { apiName: 'totalUsers', en: 'Total Users', vi: 'Tổng số người dùng riêng biệt (GA4 tự khử trùng lặp ở dòng Tổng cộng)', fmt: 'int', additive: true, group: 'Lưu lượng & Người dùng' },
    { apiName: 'activeUsers', en: 'Active Users', vi: 'Số người dùng hoạt động có tương tác', fmt: 'int', additive: true, group: 'Lưu lượng & Người dùng' },
    { apiName: 'newUsers', en: 'New Users', vi: 'Số người dùng mới truy cập lần đầu', fmt: 'int', additive: true, group: 'Lưu lượng & Người dùng' },
    { apiName: 'screenPageViews', en: 'Views', vi: 'Tổng số lượt tải xem trang (screenPageViews • dùng với Page Path)', fmt: 'int', additive: true, group: 'Lưu lượng & Người dùng' },
    { apiName: 'screenPageViewsPerSession', en: 'Views / Session', vi: 'Số lượt xem trang trung bình trên mỗi phiên', fmt: 'float', additive: false, weightBy: 'sessions', group: 'Lưu lượng & Người dùng' },

    // Chất lượng tương tác
    { apiName: 'engagementRate', en: 'Engagement Rate', vi: 'Tỷ lệ phiên tương tác (%)', fmt: 'erBar', additive: false, weightBy: 'sessions', group: 'Chất lượng Tương tác' },
    { apiName: 'bounceRate', en: 'Bounce Rate', vi: 'Tỷ lệ thoát phiên không tương tác (%)', fmt: 'pct', additive: false, weightBy: 'sessions', group: 'Chất lượng Tương tác' },
    { apiName: 'averageSessionDuration', en: 'Avg. Session Duration', vi: 'Thời lượng trung bình mỗi phiên (phút/giây)', fmt: 'duration', additive: false, weightBy: 'sessions', group: 'Chất lượng Tương tác' },
    { apiName: 'userEngagementDuration', en: 'Total Engagement Time', vi: 'Tổng thời gian khách tương tác chủ động trên màn hình (giây)', fmt: 'duration', additive: true, group: 'Chất lượng Tương tác' },
    { apiName: 'engagedSessionsPerUser', en: 'Engaged Sessions / User', vi: 'Số phiên tương tác trung bình trên mỗi người dùng', fmt: 'float', additive: false, weightBy: 'activeUsers', group: 'Chất lượng Tương tác' },

    // Sự kiện, Chuyển đổi & Doanh thu
    { apiName: 'eventCount', en: 'Event Count', vi: 'Tổng số lần sự kiện được kích hoạt (dùng với Event Name / Page Path)', fmt: 'int', additive: true, group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'eventsPerSession', en: 'Events / Session', vi: 'Số sự kiện trung bình trên mỗi phiên', fmt: 'float', additive: false, weightBy: 'sessions', group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'conversions', en: 'Key Events', vi: 'Tổng số sự kiện chuyển đổi quan trọng (Key Events)', fmt: 'int', additive: true, group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'sessionConversionRate', en: 'Session Key Event Rate', vi: 'Tỷ lệ % phiên tạo ra sự kiện chuyển đổi', fmt: 'pct', additive: false, weightBy: 'sessions', group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'userConversionRate', en: 'User Key Event Rate', vi: 'Tỷ lệ % người dùng tạo ra sự kiện chuyển đổi', fmt: 'pct', additive: false, weightBy: 'totalUsers', group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'totalRevenue', en: 'Total Revenue', vi: 'Tổng doanh thu ghi nhận trên GA4', fmt: 'float', additive: true, group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'transactions', en: 'Transactions', vi: 'Tổng số giao dịch / đơn hàng hoàn tất', fmt: 'int', additive: true, group: 'Sự kiện & Chuyển đổi' },
    { apiName: 'ecommercePurchases', en: 'Ecommerce Purchases', vi: 'Số lượt mua hàng thương mại điện tử', fmt: 'int', additive: true, group: 'Sự kiện & Chuyển đổi' },
  ];

  // GA4 v1beta Scope Compatibility Guard (0ms instant client check — prevents HTTP 400 scope conflicts!)
  const GA4_SESSION_LANDING_DIMS = new Set(['landingPage', 'landingPagePlusQueryString']);
  const GA4_EVENT_ONLY_DIMS = new Set([
    'pagePath',
    'pagePathPlusQueryString',
    'pageTitle',
    'pageLocation',
    'pageReferrer',
    'contentGroup',
    'eventName',
    'searchTerm',
    'linkUrl',
    'linkDomain',
    'fileName',
    'fileExtension',
  ]);
  const GA4_EVENT_ONLY_METRICS = new Set(['screenPageViews', 'eventCount', 'eventsPerSession']);

  const GA4_STARTER_TEMPLATES = {
    lp_source: {
      title: 'Trang Đích × Nguồn Traffic',
      dimensions: ['landingPage', 'sessionSourceMedium'],
      metrics: ['sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions', 'totalRevenue'],
      filters: [],
      channelScope: 'all',
      rowLimit: 1000,
    },
    url_monthly: {
      title: 'Lịch sử URL theo Tháng',
      dimensions: ['pagePath', 'yearMonth'],
      metrics: ['screenPageViews', 'sessions', 'totalUsers', 'engagementRate', 'conversions'],
      filters: [],
      channelScope: 'organic',
      rowLimit: 2500,
    },
    page_events: {
      title: 'Trang × Sự kiện Chuyển đổi (Event Name)',
      dimensions: ['pagePath', 'eventName'],
      metrics: ['eventCount', 'totalUsers', 'sessions', 'conversions'],
      filters: [
        {
          id: 'flt_no_pv',
          fieldType: 'dimension',
          fieldName: 'eventName',
          operator: 'NOT_IN_CORE',
          value: 'session_start',
        },
      ].map((f) => ({ ...f, operator: 'NOT_EXACT' })),
      channelScope: 'all',
      rowLimit: 1000,
    },
    referrer_url: {
      title: 'Link Referral Chi tiết → Trang Nhận',
      dimensions: ['pageReferrer', 'pagePath'],
      metrics: ['screenPageViews', 'sessions', 'totalUsers', 'engagementRate', 'conversions'],
      filters: [],
      channelScope: 'referral',
      rowLimit: 1000,
    },
    device_city: {
      title: 'Thiết bị × Tỉnh/Thành phố',
      dimensions: ['deviceCategory', 'city'],
      metrics: ['sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions', 'sessionConversionRate'],
      filters: [],
      channelScope: 'all',
      rowLimit: 1000,
    },
  };

  function stripAccentsQuick(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function getActiveGa4PropPair() {
    const combo = document.getElementById('selGa4PropertyId')?.value || ga4State.selectedPropCombo || '';
    if (!combo || !combo.includes('||')) return { accountId: '', propertyId: '' };
    const [accountId, propertyId] = combo.split('||');
    return { accountId, propertyId };
  }

  function getMergedExplorerCatalogs() {
    const { propertyId } = getActiveGa4PropPair();
    const customMeta = propertyId ? ga4State.explorer.metadataByProp[propertyId] : null;

    const knownDims = new Set(GA4_EXPLORER_DIMENSIONS.map((d) => d.apiName));
    const extraDims = (customMeta?.dimensions || [])
      .filter((d) => d.apiName && !knownDims.has(d.apiName))
      .sort((a, b) => (b.customDefinition ? 1 : 0) - (a.customDefinition ? 1 : 0))
      .map((d) => ({
        apiName: d.apiName,
        en: d.uiName || d.apiName,
        vi: d.description || `${d.category || 'GA4'} (${d.apiName})`,
        group: d.customDefinition ? '✦ Custom Dimensions (GTM / Riêng)' : `Mở rộng • ${d.category || 'GA4'}`,
        isCustom: Boolean(d.customDefinition),
      }));

    const knownMets = new Set(GA4_EXPLORER_METRICS.map((m) => m.apiName));
    const extraMets = (customMeta?.metrics || [])
      .filter((m) => m.apiName && !knownMets.has(m.apiName))
      .sort((a, b) => (b.customDefinition ? 1 : 0) - (a.customDefinition ? 1 : 0))
      .map((m) => {
        const isSec = m.type === 'TYPE_SECONDS';
        const isFloat = m.type === 'TYPE_FLOAT' || m.type === 'TYPE_CURRENCY';
        return {
          apiName: m.apiName,
          en: m.uiName || m.apiName,
          vi: m.description || `${m.category || 'GA4'} (${m.apiName})`,
          fmt: isSec ? 'duration' : isFloat ? 'float' : 'int',
          additive: m.type === 'TYPE_INTEGER' || m.type === 'TYPE_CURRENCY',
          group: m.customDefinition ? '✦ Custom Metrics (GTM / Riêng)' : `Mở rộng • ${m.category || 'GA4'}`,
          isCustom: Boolean(m.customDefinition),
        };
      });

    return {
      dimensions: [...GA4_EXPLORER_DIMENSIONS, ...extraDims],
      metrics: [...GA4_EXPLORER_METRICS, ...extraMets],
    };
  }

  function lookupExplorerDimDef(apiName) {
    const { dimensions } = getMergedExplorerCatalogs();
    return (
      dimensions.find((d) => d.apiName === apiName) || {
        apiName,
        en: apiName,
        vi: apiName,
        group: 'Custom',
      }
    );
  }

  function lookupExplorerMetDef(apiName) {
    const { metrics } = getMergedExplorerCatalogs();
    return (
      metrics.find((m) => m.apiName === apiName) || {
        apiName,
        en: apiName,
        vi: apiName,
        fmt: 'float',
        additive: true,
        group: 'Custom',
      }
    );
  }

  function evaluateFieldCompat(fieldType, apiName, pickedDims, pickedMets) {
    const hasLanding = pickedDims.some((d) => GA4_SESSION_LANDING_DIMS.has(d));
    const hasEventDim = pickedDims.some((d) => GA4_EVENT_ONLY_DIMS.has(d));
    const hasEventMet = pickedMets.some((m) => GA4_EVENT_ONLY_METRICS.has(m));

    if (fieldType === 'dimension') {
      if (GA4_SESSION_LANDING_DIMS.has(apiName) && (hasEventDim || hasEventMet)) {
        return {
          compatible: false,
          reason: 'Đang chọn trường phạm vi Sự kiện/Trang (Page Path, Views, Event Count...) — GA4 không ghép chung với Landing Page',
        };
      }
      if (GA4_EVENT_ONLY_DIMS.has(apiName) && hasLanding) {
        return {
          compatible: false,
          reason: 'Đang chọn Landing Page (phạm vi Phiên) — hãy bỏ Landing Page và dùng Page Path nếu cần ghép chiều Sự kiện này',
        };
      }
    } else if (fieldType === 'metric') {
      if (GA4_EVENT_ONLY_METRICS.has(apiName) && hasLanding) {
        return {
          compatible: false,
          reason: 'GA4 không cho phép ghép Views / Event Count trực tiếp với Landing Page — hãy đổi sang Page Path để đo Views',
        };
      }
    }
    return { compatible: true, reason: '' };
  }

  function hydrateGa4SavedReportsFromBootstrap(list) {
    if (Array.isArray(list)) {
      ga4State.savedReports = list;
      ga4State.savedReportsLoaded = true;
      syncSavedReportSidebarBadge();
    }
  }

  async function ensureGa4SavedReportsLoaded(force = false) {
    if (ga4State.savedReportsLoaded && !force) return;
    try {
      const res = await apiFetch('/api/ga4/saved-reports');
      if (Array.isArray(res.savedReports)) {
        ga4State.savedReports = res.savedReports;
        state.ga4SavedReports = res.savedReports;
        ga4State.savedReportsLoaded = true;
        renderGa4SavedReportsStrip();
        syncGa4ControlBarUi();
      }
    } catch {
      // ignore background fetch error
    }
  }

  async function switchGa4MainMode(nextMode) {
    await enterGa4Workspace(nextMode || 'standard');
  }

  function renderGa4ExplorerEverything() {
    renderGa4SavedReportsStrip();
    syncGa4BuilderHeaderAndCollapseUi();
    renderGa4BuilderPickers();
    renderGa4CustomFiltersList();
    applyGa4CustomQuickSearchAndRenderTable();
  }

  function renderGa4SavedReportsStrip() {
    const strip = document.getElementById('ga4SavedReportsStrip');
    const newBtn = document.getElementById('btnGa4NewCustomDraft');
    const list = ga4State.savedReports || [];
    syncSavedReportSidebarBadge();
    if (newBtn) newBtn.classList.toggle('active', !ga4State.explorer.activeSavedId);
    if (!strip) return;

    if (list.length === 0) {
      strip.innerHTML = `<span class="ga4-saved-empty-hint">Chưa có bảng nào được lưu — Hãy chọn cột bên dưới rồi bấm <b>💾 Lưu bảng tùy chọn</b> (hoặc chọn <b>⚡ Mẫu gợi ý</b> ở góc phải).</span>`;
      return;
    }

    strip.innerHTML = list
      .map((sr) => {
        const isAct = ga4State.explorer.activeSavedId === sr.id;
        const dimsLbl = (sr.config?.dimensions || []).map((d) => lookupExplorerDimDef(d).en).join(' × ');
        const metsCnt = (sr.config?.metrics || []).length;
        const propNote = sr.propertyId ? ` • Riêng ID: ${sr.propertyId}` : ' • Dùng chung mọi Website';
        return `
          <div class="ga4-saved-pill ${isAct ? 'active' : ''}" onclick="loadAndRunGa4SavedReport('${esc(sr.id)}')" data-tip="${esc(dimsLbl)} (${metsCnt} chỉ số${propNote})">
            <span class="ga4-saved-pill-name">★ ${esc(sr.name)}</span>
            <span class="ga4-saved-pill-act" onclick="renameGa4SavedReportUi(event, '${esc(sr.id)}')" title="Đổi tên bảng này">✎</span>
            <span class="ga4-saved-pill-act is-del" onclick="deleteGa4SavedReportUi(event, '${esc(sr.id)}')" title="Xóa bảng đã lưu này">×</span>
          </div>
        `;
      })
      .join('');
  }

  function syncGa4BuilderHeaderAndCollapseUi() {
    const exp = ga4State.explorer;
    const card = document.getElementById('ga4BuilderCard');
    const titleEl = document.getElementById('lblGa4BuilderTitle');
    const sumEl = document.getElementById('lblGa4BuilderSummary');
    const toggleBtn = document.getElementById('btnToggleGa4Builder');
    const toggleLbl = document.getElementById('lblToggleGa4Builder');
    const updBtn = document.getElementById('btnUpdateGa4SavedReport');
    const saveNewBtn = document.getElementById('btnSaveAsNewGa4Report');
    const scopeSel = document.getElementById('selGa4CustomScope');
    const limSel = document.getElementById('selGa4CustomLimit');

    if (card) card.classList.toggle('is-collapsed', Boolean(exp.builderCollapsed));
    if (toggleBtn) toggleBtn.classList.toggle('is-collapsed', Boolean(exp.builderCollapsed));
    if (toggleLbl) toggleLbl.textContent = exp.builderCollapsed ? 'Mở cấu hình' : 'Thu gọn';

    if (titleEl) {
      titleEl.textContent = exp.activeSavedId
        ? `★ ${exp.activeTitle}`
        : `🧩 ${exp.activeTitle || 'Thiết kế Bảng Báo cáo Tùy chỉnh'}`;
    }
    if (sumEl) {
      const fltTxt = exp.filters.length > 0 ? ` • ${exp.filters.length} lọc` : '';
      sumEl.textContent = `${exp.dimensions.length} Dimensions × ${exp.metrics.length} Metrics${fltTxt}`;
    }
    if (scopeSel && scopeSel.value !== exp.channelScope) {
      scopeSel.value = exp.channelScope || 'all';
    }
    if (limSel && Number(limSel.value) !== Number(exp.rowLimit)) {
      limSel.value = String(exp.rowLimit || 1000);
    }
    if (updBtn) {
      updBtn.style.display = exp.activeSavedId ? 'inline-flex' : 'none';
    }
    if (saveNewBtn) {
      saveNewBtn.textContent = exp.activeSavedId ? '➕ Lưu bản sao mới' : '💾 Lưu bảng tùy chọn';
    }
  }

  function toggleGa4BuilderCollapse(event) {
    event?.stopPropagation();
    ga4State.explorer.builderCollapsed = !ga4State.explorer.builderCollapsed;
    syncGa4BuilderHeaderAndCollapseUi();
  }

  function onGa4BuilderHeadClick(event) {
    if (!ga4State.explorer.builderCollapsed) return;
    if (event?.target?.closest?.('button')) return;
    ga4State.explorer.builderCollapsed = false;
    syncGa4BuilderHeaderAndCollapseUi();
  }

  function renderGa4BuilderPickers() {
    const exp = ga4State.explorer;
    const { dimensions, metrics } = getMergedExplorerCatalogs();

    const dimCntEl = document.getElementById('lblGa4DimPickedCnt');
    const metCntEl = document.getElementById('lblGa4MetPickedCnt');
    if (dimCntEl) dimCntEl.textContent = `${exp.dimensions.length} / 6`;
    if (metCntEl) metCntEl.textContent = `${exp.metrics.length} chỉ số`;

    // Selected Chips with 0ms Reorder & Remove
    const dimChipsEl = document.getElementById('ga4PickedDimsChips');
    if (dimChipsEl) {
      if (exp.dimensions.length === 0) {
        dimChipsEl.innerHTML = `<span style="font-size:11px;color:var(--text-muted);">Chọn ít nhất 1 chiều phân tích bên dưới...</span>`;
      } else {
        dimChipsEl.innerHTML = exp.dimensions
          .map((dKey, idx) => {
            const def = lookupExplorerDimDef(dKey);
            return `
              <span class="ga4-picked-chip" title="${esc(def.vi)}">
                <span>${idx + 1}. ${esc(def.en)}</span>
                ${idx > 0 ? `<button type="button" class="ga4-chip-mini-btn" onclick="moveGa4ExplorerField('dimension', '${esc(dKey)}', -1)" title="Đưa cột sang trái">←</button>` : ''}
                ${idx < exp.dimensions.length - 1 ? `<button type="button" class="ga4-chip-mini-btn" onclick="moveGa4ExplorerField('dimension', '${esc(dKey)}', 1)" title="Đưa cột sang phải">→</button>` : ''}
                <button type="button" class="ga4-chip-mini-btn" onclick="toggleGa4ExplorerDimension('${esc(dKey)}', false)" title="Gỡ chiều này">×</button>
              </span>
            `;
          })
          .join('');
      }
    }

    const metChipsEl = document.getElementById('ga4PickedMetsChips');
    if (metChipsEl) {
      if (exp.metrics.length === 0) {
        metChipsEl.innerHTML = `<span style="font-size:11px;color:var(--text-muted);">Chọn ít nhất 1 chỉ số đo lường...</span>`;
      } else {
        metChipsEl.innerHTML = exp.metrics
          .map((mKey, idx) => {
            const def = lookupExplorerMetDef(mKey);
            return `
              <span class="ga4-picked-chip is-metric" title="${esc(def.vi)}">
                <span>${esc(def.en)}</span>
                ${idx > 0 ? `<button type="button" class="ga4-chip-mini-btn" onclick="moveGa4ExplorerField('metric', '${esc(mKey)}', -1)" title="Đưa cột sang trái">←</button>` : ''}
                ${idx < exp.metrics.length - 1 ? `<button type="button" class="ga4-chip-mini-btn" onclick="moveGa4ExplorerField('metric', '${esc(mKey)}', 1)" title="Đưa cột sang phải">→</button>` : ''}
                <button type="button" class="ga4-chip-mini-btn" onclick="toggleGa4ExplorerMetric('${esc(mKey)}', false)" title="Gỡ chỉ số này">×</button>
              </span>
            `;
          })
          .join('');
      }
    }

    // Dimension Scrollable Grouped Picker
    const dimQ = stripAccentsQuick(document.getElementById('inpGa4DimSearch')?.value || '').trim();
    const dimListEl = document.getElementById('ga4DimPickerList');
    if (dimListEl) {
      const dimGroups = new Map();
      for (const d of dimensions) {
        if (dimQ) {
          const hay = stripAccentsQuick(`${d.en} ${d.vi} ${d.apiName} ${d.group}`);
          if (!hay.includes(dimQ)) continue;
        }
        if (!dimGroups.has(d.group)) dimGroups.set(d.group, []);
        dimGroups.get(d.group).push(d);
      }
      let html = '';
      for (const [grpName, items] of dimGroups.entries()) {
        html += `<div class="ga4-picker-group-hdr">${esc(grpName)}</div>`;
        for (const d of items) {
          const checked = exp.dimensions.includes(d.apiName);
          const compat = checked
            ? { compatible: true, reason: '' }
            : evaluateFieldCompat('dimension', d.apiName, exp.dimensions, exp.metrics);
          const disabled = !checked && (!compat.compatible || exp.dimensions.length >= 6);
          const rowTip = !compat.compatible
            ? compat.reason
            : exp.dimensions.length >= 6 && !checked
              ? 'Tối đa 6 chiều phân tích trên 1 bảng để đọc rõ ràng nhất'
              : `${d.apiName} — ${d.vi}`;
          html += `
            <label class="ga4-field-row ${checked ? 'is-checked' : ''} ${!compat.compatible ? 'is-incompatible' : ''}" title="${esc(rowTip)}">
              <input type="checkbox" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="toggleGa4ExplorerDimension('${esc(d.apiName)}', this.checked)" />
              <div class="ga4-field-text">
                <div class="ga4-field-en">
                  <span>${esc(d.en)}</span>
                  ${d.isCustom ? '<span class="ga4-custom-tag">GTM</span>' : ''}
                  ${!compat.compatible ? '<span class="ga4-incompat-tag">Khác scope</span>' : ''}
                </div>
                <div class="ga4-field-vi">${esc(d.vi)}</div>
              </div>
            </label>
          `;
        }
      }
      dimListEl.innerHTML = html || `<div style="padding:10px;font-size:12px;color:var(--text-muted);text-align:center;">Không tìm thấy Dimension khớp từ khóa.</div>`;
    }

    // Metric Scrollable Grouped Picker
    const metQ = stripAccentsQuick(document.getElementById('inpGa4MetSearch')?.value || '').trim();
    const metListEl = document.getElementById('ga4MetPickerList');
    if (metListEl) {
      const metGroups = new Map();
      for (const m of metrics) {
        if (metQ) {
          const hay = stripAccentsQuick(`${m.en} ${m.vi} ${m.apiName} ${m.group}`);
          if (!hay.includes(metQ)) continue;
        }
        if (!metGroups.has(m.group)) metGroups.set(m.group, []);
        metGroups.get(m.group).push(m);
      }
      let html = '';
      for (const [grpName, items] of metGroups.entries()) {
        html += `<div class="ga4-picker-group-hdr">${esc(grpName)}</div>`;
        for (const m of items) {
          const checked = exp.metrics.includes(m.apiName);
          const compat = checked
            ? { compatible: true, reason: '' }
            : evaluateFieldCompat('metric', m.apiName, exp.dimensions, exp.metrics);
          const rowTip = !compat.compatible ? compat.reason : `${m.apiName} — ${m.vi}`;
          html += `
            <label class="ga4-field-row is-metric-row ${checked ? 'is-checked' : ''} ${!compat.compatible ? 'is-incompatible' : ''}" title="${esc(rowTip)}">
              <input type="checkbox" ${checked ? 'checked' : ''} ${!compat.compatible && !checked ? 'disabled' : ''} onchange="toggleGa4ExplorerMetric('${esc(m.apiName)}', this.checked)" />
              <div class="ga4-field-text">
                <div class="ga4-field-en">
                  <span>${esc(m.en)}</span>
                  ${m.isCustom ? '<span class="ga4-custom-tag">GTM</span>' : ''}
                  ${!compat.compatible ? '<span class="ga4-incompat-tag">Khác scope</span>' : ''}
                </div>
                <div class="ga4-field-vi">${esc(m.vi)}</div>
              </div>
            </label>
          `;
        }
      }
      metListEl.innerHTML = html || `<div style="padding:10px;font-size:12px;color:var(--text-muted);text-align:center;">Không tìm thấy Metric khớp từ khóa.</div>`;
    }

    const noticeEl = document.getElementById('ga4CompatNoticeBox');
    if (noticeEl) {
      if (exp.compatNotice) {
        noticeEl.style.display = 'block';
        noticeEl.textContent = exp.compatNotice;
      } else {
        noticeEl.style.display = 'none';
      }
    }
  }

  function toggleGa4ExplorerDimension(apiName, shouldAdd) {
    const exp = ga4State.explorer;
    exp.compatNotice = '';
    if (shouldAdd) {
      if (exp.dimensions.includes(apiName)) return;
      if (exp.dimensions.length >= 6) {
        showToast('Tối đa 6 chiều phân tích (Dimensions) trong một bảng.', 'info');
        renderGa4BuilderPickers();
        return;
      }
      // If adding Landing Page while event-only metrics were selected, auto-clean incompatible metrics smoothly
      if (GA4_SESSION_LANDING_DIMS.has(apiName)) {
        const removedMets = exp.metrics.filter((m) => GA4_EVENT_ONLY_METRICS.has(m));
        if (removedMets.length > 0) {
          exp.metrics = exp.metrics.filter((m) => !GA4_EVENT_ONLY_METRICS.has(m));
          if (exp.metrics.length === 0) exp.metrics = ['sessions', 'totalUsers', 'engagementRate', 'conversions'];
          exp.compatNotice = `ℹ️ Đã tự gỡ ${removedMets.join(', ')} vì GA4 không ghép chung với Landing Page (phạm vi Phiên).`;
        }
      }
      exp.dimensions.push(apiName);
    } else {
      exp.dimensions = exp.dimensions.filter((d) => d !== apiName);
    }
    syncGa4BuilderHeaderAndCollapseUi();
    renderGa4BuilderPickers();
  }

  function toggleGa4ExplorerMetric(apiName, shouldAdd) {
    const exp = ga4State.explorer;
    exp.compatNotice = '';
    if (shouldAdd) {
      if (!exp.metrics.includes(apiName)) {
        if (exp.metrics.length >= 20) {
          showToast('Tối đa 20 cột chỉ số trên 1 bảng tùy chỉnh.', 'info');
          renderGa4BuilderPickers();
          return;
        }
        exp.metrics.push(apiName);
      }
    } else {
      exp.metrics = exp.metrics.filter((m) => m !== apiName);
    }
    syncGa4BuilderHeaderAndCollapseUi();
    renderGa4BuilderPickers();
  }

  function moveGa4ExplorerField(fieldType, apiName, dir) {
    const arr = fieldType === 'dimension' ? ga4State.explorer.dimensions : ga4State.explorer.metrics;
    const idx = arr.indexOf(apiName);
    if (idx < 0) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= arr.length) return;
    const tmp = arr[idx];
    arr[idx] = arr[nextIdx];
    arr[nextIdx] = tmp;
    renderGa4BuilderPickers();
    // If current report already contains these exact fields, re-render columns in 0ms without re-fetching API!
    const rep = ga4State.explorer.report;
    if (
      rep &&
      rep.dimensions.length === ga4State.explorer.dimensions.length &&
      rep.dimensions.every((d) => ga4State.explorer.dimensions.includes(d)) &&
      rep.metrics.length === ga4State.explorer.metrics.length &&
      rep.metrics.every((m) => ga4State.explorer.metrics.includes(m))
    ) {
      rep.dimensions = [...ga4State.explorer.dimensions];
      rep.metrics = [...ga4State.explorer.metrics];
      applyGa4CustomQuickSearchAndRenderTable();
    }
  }

  function resetGa4CustomDefaultMetrics() {
    const hasLanding = ga4State.explorer.dimensions.some((d) => GA4_SESSION_LANDING_DIMS.has(d));
    ga4State.explorer.metrics = hasLanding
      ? ['sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions']
      : ['screenPageViews', 'sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions'];
    ga4State.explorer.compatNotice = '';
    syncGa4BuilderHeaderAndCollapseUi();
    renderGa4BuilderPickers();
  }

  function onGa4CustomOptionChange() {
    ga4State.explorer.channelScope = document.getElementById('selGa4CustomScope')?.value || 'all';
    ga4State.explorer.rowLimit = Number(document.getElementById('selGa4CustomLimit')?.value || 1000);
    syncGa4BuilderHeaderAndCollapseUi();
  }

  function renderGa4CustomFiltersList() {
    const listEl = document.getElementById('ga4CustomFiltersList');
    if (!listEl) return;
    const filters = ga4State.explorer.filters;
    if (!filters || filters.length === 0) {
      listEl.innerHTML = `<div class="ga4-filter-empty">Chưa có bộ lọc điều kiện. Bấm <b>+ Thêm lọc</b> ở góc trên để lọc theo Đường dẫn URL, Nguồn, Tên sự kiện hoặc ngưỡng Phiên/Chuyển đổi ngay từ máy chủ Google.</div>`;
      return;
    }

    const { dimensions, metrics } = getMergedExplorerCatalogs();
    listEl.innerHTML = filters
      .map((f, idx) => {
        const isMet = f.fieldType === 'metric';
        const dimOpts = dimensions
          .map(
            (d) =>
              `<option value="dimension:${esc(d.apiName)}" ${!isMet && f.fieldName === d.apiName ? 'selected' : ''}>[Chiều] ${esc(d.en)}</option>`
          )
          .join('');
        const metOpts = metrics
          .map(
            (m) =>
              `<option value="metric:${esc(m.apiName)}" ${isMet && f.fieldName === m.apiName ? 'selected' : ''}>[Số liệu] ${esc(m.en)}</option>`
          )
          .join('');

        const opOpts = isMet
          ? [
              { v: 'GREATER_THAN_OR_EQUAL', l: '≥ Lớn hơn / bằng' },
              { v: 'GREATER_THAN', l: '> Lớn hơn' },
              { v: 'LESS_THAN_OR_EQUAL', l: '≤ Nhỏ hơn / bằng' },
              { v: 'LESS_THAN', l: '< Nhỏ hơn' },
              { v: 'EQUAL', l: '= Bằng' },
            ]
          : [
              { v: 'CONTAINS', l: 'Chứa chuỗi' },
              { v: 'NOT_CONTAINS', l: 'Không chứa' },
              { v: 'EXACT', l: 'Bằng chính xác' },
              { v: 'NOT_EXACT', l: 'Khác giá trị' },
              { v: 'BEGINS_WITH', l: 'Bắt đầu bằng' },
              { v: 'ENDS_WITH', l: 'Kết thúc bằng' },
              { v: 'FULL_REGEXP', l: 'Khớp Regex' },
              { v: 'IN_LIST', l: 'Thuộc DS (dấu phẩy)' },
            ];

        return `
          <div class="ga4-filter-rule-row">
            <select onchange="onChangeGa4FilterField(${idx}, this.value)">
              <optgroup label="Chiều phân tích (Dimensions)">${dimOpts}</optgroup>
              <optgroup label="Chỉ số đo lường (Metrics)">${metOpts}</optgroup>
            </select>
            <select onchange="onChangeGa4FilterOp(${idx}, this.value)">
              ${opOpts.map((o) => `<option value="${o.v}" ${f.operator === o.v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}
            </select>
            <input type="text" value="${esc(f.value || '')}" placeholder="${isMet ? 'VD: 20' : 'VD: /laptop'}" oninput="onChangeGa4FilterVal(${idx}, this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();executeGa4CustomReport(false);}" />
            <button type="button" class="mini-icon-btn" style="height:26px;padding:0 6px;color:var(--err-text);" onclick="removeGa4CustomFilterRow(${idx})" title="Xóa điều kiện này">×</button>
          </div>
        `;
      })
      .join('');
  }

  function addGa4CustomFilterRow() {
    const firstDim = ga4State.explorer.dimensions[0] || 'pagePath';
    ga4State.explorer.filters.push({
      fieldType: 'dimension',
      fieldName: firstDim,
      operator: 'CONTAINS',
      value: '',
    });
    syncGa4BuilderHeaderAndCollapseUi();
    renderGa4CustomFiltersList();
  }

  function removeGa4CustomFilterRow(idx) {
    ga4State.explorer.filters.splice(idx, 1);
    syncGa4BuilderHeaderAndCollapseUi();
    renderGa4CustomFiltersList();
  }

  function onChangeGa4FilterField(idx, combinedVal) {
    const rule = ga4State.explorer.filters[idx];
    if (!rule) return;
    const [type, name] = String(combinedVal || '').split(':');
    const nextIsMet = type === 'metric';
    const prevIsMet = rule.fieldType === 'metric';
    rule.fieldType = nextIsMet ? 'metric' : 'dimension';
    rule.fieldName = name || 'pagePath';
    if (nextIsMet !== prevIsMet) {
      rule.operator = nextIsMet ? 'GREATER_THAN_OR_EQUAL' : 'CONTAINS';
    }
    renderGa4CustomFiltersList();
  }

  function onChangeGa4FilterOp(idx, op) {
    const rule = ga4State.explorer.filters[idx];
    if (rule) rule.operator = op;
  }

  function onChangeGa4FilterVal(idx, val) {
    const rule = ga4State.explorer.filters[idx];
    if (rule) rule.value = val;
  }

  async function syncGa4CustomPropertyMetadataUi(event) {
    event?.stopPropagation();
    const { accountId, propertyId } = getActiveGa4PropPair();
    if (!propertyId) {
      showToast('Vui lòng chọn GA4 Property ở thanh trên trước khi quét trường tùy chỉnh.', 'error');
      return;
    }
    const btn = document.getElementById('btnGa4FetchCustomMeta');
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Đang quét...';
    }
    try {
      const qs = new URLSearchParams({ accountId, propertyId, bypassCache: '1' });
      const res = await apiFetch(`/api/ga4/metadata?${qs.toString()}`);
      if (res.metadata) {
        ga4State.explorer.metadataByProp[propertyId] = res.metadata;
        renderGa4BuilderPickers();
        showToast(
          `Đã nạp danh mục GA4 Property (${res.metadata.customDimensionsCount || 0} Custom Dimensions & ${res.metadata.customMetricsCount || 0} Custom Metrics cài riêng qua GTM)!`,
          'success'
        );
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

  function startNewGa4CustomDraft() {
    ga4State.explorer.activeSavedId = '';
    ga4State.explorer.activeTitle = 'Bảng tùy chỉnh mới';
    ga4State.explorer.activePropBound = '';
    ga4State.explorer.dimensions = ['landingPage', 'sessionSourceMedium'];
    ga4State.explorer.metrics = ['sessions', 'totalUsers', 'engagementRate', 'averageSessionDuration', 'conversions'];
    ga4State.explorer.filters = [];
    ga4State.explorer.channelScope = 'all';
    ga4State.explorer.rowLimit = 1000;
    ga4State.explorer.compatNotice = '';
    ga4State.explorer.builderCollapsed = false;
    renderGa4ExplorerEverything();
  }

  async function applyGa4StarterTemplate(tplKey) {
    window.closeAllExportMenus?.();
    const tpl = GA4_STARTER_TEMPLATES[tplKey];
    if (!tpl) return;
    ga4State.explorer.activeSavedId = '';
    ga4State.explorer.activeTitle = tpl.title;
    ga4State.explorer.activePropBound = '';
    ga4State.explorer.dimensions = [...tpl.dimensions];
    ga4State.explorer.metrics = [...tpl.metrics];
    ga4State.explorer.filters = (tpl.filters || []).map((f) => ({ ...f }));
    ga4State.explorer.channelScope = tpl.channelScope || 'all';
    ga4State.explorer.rowLimit = tpl.rowLimit || 1000;
    ga4State.explorer.compatNotice = '';
    renderGa4ExplorerEverything();
    const { propertyId } = getActiveGa4PropPair();
    if (propertyId) {
      await executeGa4CustomReport(false);
    }
  }

  function buildCurrentExplorerConfigPayload() {
    const exp = ga4State.explorer;
    return {
      dimensions: [...exp.dimensions],
      metrics: [...exp.metrics],
      filters: exp.filters
        .map((f) => ({
          fieldType: f.fieldType === 'metric' ? 'metric' : 'dimension',
          fieldName: String(f.fieldName || '').trim(),
          operator: String(f.operator || 'CONTAINS').trim(),
          value: String(f.value ?? '').trim(),
        }))
        .filter((f) => f.fieldName && f.value !== ''),
      channelScope: exp.channelScope || 'all',
      rowLimit: Number(exp.rowLimit || 1000),
      orderBy: exp.sortBy || exp.metrics[0] || '',
      orderDir: exp.sortDir || 'desc',
    };
  }

  async function loadAndRunGa4SavedReport(savedId) {
    const sr = (ga4State.savedReports || []).find((x) => x.id === savedId);
    if (!sr) return;
    const cfg = sr.config || {};
    ga4State.explorer.activeSavedId = sr.id;
    ga4State.explorer.activeTitle = sr.name;
    ga4State.explorer.activePropBound = sr.propertyId || '';
    ga4State.explorer.dimensions = [...(cfg.dimensions || ['landingPage'])];
    ga4State.explorer.metrics = [...(cfg.metrics || ['sessions', 'totalUsers'])];
    ga4State.explorer.filters = (cfg.filters || []).map((f) => ({ ...f }));
    ga4State.explorer.channelScope = cfg.channelScope || 'all';
    ga4State.explorer.rowLimit = Number(cfg.rowLimit || 1000);
    ga4State.explorer.compatNotice = '';
    renderGa4ExplorerEverything();

    const { propertyId } = getActiveGa4PropPair();
    if (propertyId) {
      await executeGa4CustomReport(false);
    }
  }

  async function promptSaveNewGa4CustomReportUi() {
    const exp = ga4State.explorer;
    if (exp.dimensions.length === 0 || exp.metrics.length === 0) {
      showToast('Hãy chọn ít nhất 1 Dimension và 1 Metric trước khi lưu bảng.', 'error');
      return;
    }
    const defaultName =
      exp.activeTitle && exp.activeTitle !== 'Bảng báo cáo tùy chỉnh' && exp.activeTitle !== 'Bảng tùy chỉnh mới'
        ? exp.activeSavedId
          ? `${exp.activeTitle} (Bản sao)`
          : exp.activeTitle
        : exp.dimensions.map((d) => lookupExplorerDimDef(d).en).join(' × ');

    const dialogFn = openQuickInputDialog || window.openQuickInputDialog;
    const values = await dialogFn?.({
      title: '💾 Lưu Bảng Báo cáo Tùy chỉnh GA4',
      subtitle: 'Bảng được lưu bền vững vào cơ sở dữ liệu SQLite và dùng chung được ngay trên mọi GA4 Property.',
      confirmText: 'Lưu vào Thư viện',
      fields: [
        {
          key: 'name',
          label: 'Tên bảng báo cáo (hiển thị trên thanh mở nhanh)',
          value: defaultName.slice(0, 60),
          placeholder: 'VD: Trang Đích × Nguồn Traffic, Lịch sử URL theo Tháng...',
          required: true,
        },
        {
          key: 'description',
          label: 'Ghi chú ngắn (không bắt buộc)',
          value: '',
          placeholder: 'VD: Dùng kiểm tra nguồn Referral & Organic đổ về từng trang đích',
          required: false,
        },
      ],
    });
    if (!values?.name) return;

    try {
      const res = await apiFetch('/api/ga4/saved-reports', {
        method: 'POST',
        body: {
          name: values.name,
          description: values.description || '',
          propertyId: '', // Shared across all GA4 properties by default
          isPinned: true,
          config: buildCurrentExplorerConfigPayload(),
        },
      });
      if (Array.isArray(res.savedReports)) {
        ga4State.savedReports = res.savedReports;
        state.ga4SavedReports = res.savedReports;
      }
      if (res.savedReport) {
        ga4State.explorer.activeSavedId = res.savedReport.id;
        ga4State.explorer.activeTitle = res.savedReport.name;
      }
      renderGa4SavedReportsStrip();
      syncGa4BuilderHeaderAndCollapseUi();
      showToast(`Đã lưu bảng "${values.name}" vào thư viện SQLite!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function updateActiveGa4SavedReportUi() {
    const savedId = ga4State.explorer.activeSavedId;
    if (!savedId) return;
    try {
      const res = await apiFetch(`/api/ga4/saved-reports/${encodeURIComponent(savedId)}`, {
        method: 'PATCH',
        body: {
          config: buildCurrentExplorerConfigPayload(),
        },
      });
      if (Array.isArray(res.savedReports)) {
        ga4State.savedReports = res.savedReports;
        state.ga4SavedReports = res.savedReports;
      }
      renderGa4SavedReportsStrip();
      showToast(`Đã cập nhật cấu hình mới cho bảng "${ga4State.explorer.activeTitle}"!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function renameGa4SavedReportUi(event, savedId) {
    event?.stopPropagation();
    const sr = (ga4State.savedReports || []).find((x) => x.id === savedId);
    if (!sr) return;
    const dialogFn = openQuickInputDialog || window.openQuickInputDialog;
    const values = await dialogFn?.({
      title: '✎ Đổi tên Bảng Báo cáo Đã lưu',
      subtitle: 'Cập nhật tên hiển thị trên thanh thư viện Báo cáo Tùy chỉnh GA4.',
      confirmText: 'Lưu thay đổi',
      fields: [
        {
          key: 'name',
          label: 'Tên bảng báo cáo',
          value: sr.name,
          required: true,
        },
        {
          key: 'description',
          label: 'Ghi chú ngắn',
          value: sr.description || '',
          required: false,
        },
      ],
    });
    if (!values?.name) return;
    try {
      const res = await apiFetch(`/api/ga4/saved-reports/${encodeURIComponent(savedId)}`, {
        method: 'PATCH',
        body: { name: values.name, description: values.description || '' },
      });
      if (Array.isArray(res.savedReports)) {
        ga4State.savedReports = res.savedReports;
        state.ga4SavedReports = res.savedReports;
      }
      if (ga4State.explorer.activeSavedId === savedId) {
        ga4State.explorer.activeTitle = values.name;
      }
      renderGa4SavedReportsStrip();
      syncGa4BuilderHeaderAndCollapseUi();
      showToast('Đã đổi tên bảng báo cáo!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function deleteGa4SavedReportUi(event, savedId) {
    event?.stopPropagation();
    const sr = (ga4State.savedReports || []).find((x) => x.id === savedId);
    if (!sr) return;
    if (!confirm(`Xóa bảng báo cáo tùy chỉnh "${sr.name}" khỏi thư viện?`)) return;
    try {
      const res = await apiFetch(`/api/ga4/saved-reports/${encodeURIComponent(savedId)}`, {
        method: 'DELETE',
      });
      if (Array.isArray(res.savedReports)) {
        ga4State.savedReports = res.savedReports;
        state.ga4SavedReports = res.savedReports;
      }
      if (ga4State.explorer.activeSavedId === savedId) {
        ga4State.explorer.activeSavedId = '';
        ga4State.explorer.activeTitle = 'Bảng tùy chỉnh mới';
      }
      renderGa4SavedReportsStrip();
      syncGa4BuilderHeaderAndCollapseUi();
      showToast(`Đã xóa bảng "${sr.name}".`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function executeGa4CustomReport(forceBypassCache = false) {
    const exp = ga4State.explorer;
    const { accountId, propertyId } = getActiveGa4PropPair();
    if (!propertyId) {
      showToast('Vui lòng kết nối Gmail và chọn GA4 Property ở thanh trên trước khi chạy báo cáo.', 'error');
      return;
    }
    if (exp.dimensions.length === 0) {
      showToast('Hãy tích chọn ít nhất 1 Chiều phân tích (Dimension) ở cột 1.', 'error');
      return;
    }
    if (exp.metrics.length === 0) {
      showToast('Hãy tích chọn ít nhất 1 Chỉ số (Metric) ở cột 2.', 'error');
      return;
    }

    const topScope = document.getElementById('selGa4ChannelScope')?.value || 'organic';
    const effectiveScope = exp.channelScope === 'inherit' ? topScope : exp.channelScope || 'all';
    const daysVal = document.getElementById('selGa4Days')?.value || '28';
    const isCustomDate = daysVal === 'custom';
    const startDate = isCustomDate ? document.getElementById('inpGa4StartDate')?.value || '' : '';
    const endDate = isCustomDate ? document.getElementById('inpGa4EndDate')?.value || '' : '';
    const comparePrevious = Boolean(document.getElementById('chkGa4ComparePrev')?.checked);
    const bypassCache = Boolean(forceBypassCache || document.getElementById('chkGa4BypassCache')?.checked);

    const cfgPayload = buildCurrentExplorerConfigPayload();
    const requestBody = {
      accountId,
      propertyId,
      dimensions: cfgPayload.dimensions,
      metrics: cfgPayload.metrics,
      filters: cfgPayload.filters,
      channelScope: effectiveScope,
      preset: daysVal,
      days: /^\d+$/.test(daysVal) ? Number(daysVal) : 28,
      startDate,
      endDate,
      comparePrevious,
      orderBy: exp.metrics[0],
      orderDir: 'desc',
      rowLimit: cfgPayload.rowLimit,
      bypassCache,
    };

    const clientCacheSig = JSON.stringify({ ...requestBody, bypassCache: false });

    // Tier 0: 0ms Instant Client Session LRU Hit!
    if (!bypassCache && exp.sessionLru.has(clientCacheSig)) {
      const cachedRep = exp.sessionLru.get(clientCacheSig);
      exp.report = { ...cachedRep, fromCache: true, cacheTier: 'client_0ms', elapsedMs: 0 };
      exp.page = 1;
      if (!exp.sortBy || (!exp.dimensions.includes(exp.sortBy) && !exp.metrics.includes(exp.sortBy))) {
        exp.sortBy = exp.report.primaryMetric || exp.metrics[0];
        exp.sortDir = 'desc';
      }
      updateGa4CustomSpeedAndRefreshUi(exp.report);
      applyGa4CustomQuickSearchAndRenderTable();
      return;
    }

    const runBtn = document.getElementById('btnRunGa4CustomReport');
    const topBtn = document.getElementById('btnRunGa4Analyze');
    const tableWrap = document.getElementById('ga4CustomTableWrap');
    const origRunTxt = runBtn ? runBtn.textContent : '';
    const origTopTxt = topBtn ? topBtn.textContent : '';

    if (runBtn) {
      runBtn.disabled = true;
      runBtn.textContent = '⏳ Đang truy vấn GA4 API...';
    }
    if (topBtn) {
      topBtn.disabled = true;
      topBtn.textContent = '⏳ Đang tải bảng tùy chỉnh...';
    }
    tableWrap?.classList.add('is-loading');

    try {
      const tClient0 = performance.now();
      const res = await apiFetch('/api/ga4/custom-report', {
        method: 'POST',
        body: requestBody,
      });
      const roundtripMs = Math.round(performance.now() - tClient0);
      const rep = res.report;
      rep.clientRoundtripMs = roundtripMs;

      // Store in client 0ms session LRU (cap 20)
      if (exp.sessionLru.has(clientCacheSig)) exp.sessionLru.delete(clientCacheSig);
      exp.sessionLru.set(clientCacheSig, rep);
      while (exp.sessionLru.size > 20) {
        const firstKey = exp.sessionLru.keys().next().value;
        if (!firstKey) break;
        exp.sessionLru.delete(firstKey);
      }

      exp.report = rep;
      exp.page = 1;
      exp.sortBy = rep.orderBy || rep.primaryMetric || exp.metrics[0];
      exp.sortDir = rep.orderDir || 'desc';

      updateGa4CustomSpeedAndRefreshUi(rep);
      applyGa4CustomQuickSearchAndRenderTable();

      const hint = document.getElementById('ga4LastSyncHint');
      if (hint && rep?.ranges) {
        hint.textContent = `Kỳ: ${fmtFullDateVi(rep.ranges.startDate)} → ${fmtFullDateVi(rep.ranges.endDate)} (${rep.ranges.durationDays} ngày) • ${fmtNum(rep.rows?.length || 0)}/${fmtNum(rep.totalRowCount || 0)} dòng`;
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (runBtn) {
        runBtn.disabled = false;
        runBtn.textContent = origRunTxt || '⚡ Tạo & Xem Bảng Dữ Liệu';
      }
      if (topBtn) {
        topBtn.disabled = false;
        topBtn.textContent = origTopTxt || '⚡ Tạo & Xem Bảng Dữ Liệu';
      }
      tableWrap?.classList.remove('is-loading');
    }
  }

  function updateGa4CustomSpeedAndRefreshUi(rep) {
    const speedBadge = document.getElementById('lblGa4CustomSpeedBadge');
    const refreshBtn = document.getElementById('btnForceRefreshGa4Custom');
    if (!speedBadge) return;
    if (!rep) {
      speedBadge.style.display = 'none';
      if (refreshBtn) refreshBtn.style.display = 'none';
      return;
    }
    speedBadge.style.display = 'inline-flex';
    if (refreshBtn) refreshBtn.style.display = 'inline-flex';

    if (rep.cacheTier === 'client_0ms') {
      speedBadge.textContent = '⚡ 0ms • Phiên tức thì';
      speedBadge.title = 'Khôi phục trực tiếp 0ms từ bộ nhớ phiên trình duyệt (bấm "↻ Tải mới API" nếu muốn lấy dữ liệu mới nhất từ Google)';
    } else if (rep.fromCache) {
      speedBadge.textContent = `⚡ ${rep.clientRoundtripMs ?? rep.elapsedMs ?? 2}ms • Đệm nhanh`;
      speedBadge.title = 'Phản hồi tức thì từ bộ đệm RAM/SQLite (0 tốn GA4 quota token)';
    } else {
      const sec = ((rep.apiElapsedMs || rep.clientRoundtripMs || 500) / 1000).toFixed(2);
      const tokTxt =
        rep.quota?.remainingDayTokens != null
          ? ` • Còn ${fmtNum(rep.quota.remainingDayTokens)} token/ngày`
          : '';
      speedBadge.textContent = `⚡ ${sec}s từ GA4 API${tokTxt}`;
      speedBadge.title = 'Dữ liệu trực tiếp mới 100% từ Google Analytics Data API v1beta (1-roundtrip)';
    }
  }

  function onGa4CustomQuickSearchInput(val) {
    const exp = ga4State.explorer;
    exp.quickSearch = String(val || '');
    exp.page = 1;
    const wrap = document.getElementById('ga4CustomQuickSearchWrap');
    const clr = document.getElementById('btnClearGa4CustomSearch');
    const hasVal = exp.quickSearch.trim().length > 0;
    if (wrap) wrap.classList.toggle('has-value', hasVal);
    if (clr) clr.style.display = hasVal ? 'inline-flex' : 'none';
    applyGa4CustomQuickSearchAndRenderTable();
  }

  function clearGa4CustomQuickSearch() {
    const inp = document.getElementById('inpGa4CustomQuickSearch');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    onGa4CustomQuickSearchInput('');
  }

  function setGa4CustomSort(colKey) {
    const exp = ga4State.explorer;
    if (exp.sortBy === colKey) {
      exp.sortDir = exp.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      exp.sortBy = colKey;
      const isDim = (exp.report?.dimensions || []).includes(colKey);
      exp.sortDir = isDim && colKey !== 'date' && colKey !== 'yearMonth' && colKey !== 'yearWeek' ? 'asc' : 'desc';
    }
    applyGa4CustomQuickSearchAndRenderTable();
  }

  function goToGa4CustomPage(p) {
    ga4State.explorer.page = p;
    applyGa4CustomQuickSearchAndRenderTable();
  }

  function changeGa4CustomPageSize(val) {
    ga4State.explorer.pageSize = Number(val) || 50;
    ga4State.explorer.page = 1;
    applyGa4CustomQuickSearchAndRenderTable();
  }

  function computeCustomReportFilteredTotals(rows, metricKeys, baseTotalsCurrent = {}) {
    const out = {};
    const weightSums = {};
    for (const mKey of metricKeys) {
      const def = lookupExplorerMetDef(mKey);
      if (def.additive) {
        out[mKey] = rows.reduce((s, r) => s + Number(r.metrics?.[mKey] || 0), 0);
        if (def.fmt === 'float') out[mKey] = roundSummary2(out[mKey]);
        else out[mKey] = roundSummary1(out[mKey]);
      }
    }
    for (const mKey of metricKeys) {
      const def = lookupExplorerMetDef(mKey);
      if (def.additive) continue;
      const wField = def.weightBy && metricKeys.includes(def.weightBy) ? def.weightBy : '';
      if (wField) {
        if (weightSums[wField] === undefined) {
          weightSums[wField] = rows.reduce((s, r) => s + Number(r.metrics?.[wField] || 0), 0);
        }
        const totalW = weightSums[wField];
        if (totalW > 0) {
          const weighted = rows.reduce(
            (s, r) => s + Number(r.metrics?.[mKey] || 0) * Number(r.metrics?.[wField] || 0),
            0
          );
          out[mKey] = def.fmt === 'duration' ? Math.round(weighted / totalW) : roundSummary2(weighted / totalW);
          continue;
        }
      }
      if (rows.length > 0) {
        const avg = rows.reduce((s, r) => s + Number(r.metrics?.[mKey] || 0), 0) / rows.length;
        out[mKey] = def.fmt === 'duration' ? Math.round(avg) : roundSummary2(avg);
      } else {
        out[mKey] = baseTotalsCurrent[mKey] ?? 0;
      }
    }
    return out;
  }

  function formatExplorerMetricCellHtml(metDef, val) {
    if (val == null || Number.isNaN(Number(val))) {
      return '<span style="color:var(--text-muted)">-</span>';
    }
    const num = Number(val);
    if (metDef.fmt === 'erBar') {
      const er = roundSummary1(num);
      const erColor = er >= 60 ? 'var(--ok-text)' : er >= 45 ? 'var(--primary)' : 'var(--err-text)';
      return `
        <div class="eng-bar-wrap" style="justify-content:flex-end;">
          <div class="eng-bar-track"><div class="eng-bar-fill" style="width:${Math.min(100, er)}%;background:${erColor}"></div></div>
          <b style="color:${erColor};min-width:42px;">${er}%</b>
        </div>
      `;
    }
    if (metDef.fmt === 'pct') {
      return `${roundSummary2(num)}%`;
    }
    if (metDef.fmt === 'duration') {
      return `<span style="color:var(--text-secondary)">${fmtDurationSec(num)}</span>`;
    }
    if (metDef.fmt === 'float') {
      return metDef.apiName === 'totalRevenue' ? `<b>${fmtNum(num)}</b>` : num.toFixed(2);
    }
    if (metDef.apiName === 'sessions' || metDef.apiName === 'screenPageViews' || metDef.apiName === 'eventCount') {
      return `<b style="font-size:13.4px;color:var(--primary)">${fmtNum(num)}</b>`;
    }
    if (metDef.apiName === 'conversions' || metDef.apiName === 'transactions' || metDef.apiName === 'ecommercePurchases') {
      return `<b style="color:${num > 0 ? 'var(--ok-text)' : 'var(--text-muted)'}">${fmtNum(num)}</b>`;
    }
    if (metDef.apiName === 'totalUsers') {
      return `<b>${fmtNum(num)}</b>`;
    }
    return fmtNum(num);
  }

  function formatExplorerTotalMainVal(metDef, val) {
    if (val == null || Number.isNaN(Number(val))) return '-';
    const num = Number(val);
    if (metDef.fmt === 'erBar' || metDef.fmt === 'pct') return `${roundSummary2(num)}%`;
    if (metDef.fmt === 'duration') return fmtDurationSec(num);
    if (metDef.fmt === 'float') return metDef.apiName === 'totalRevenue' ? fmtNum(num) : num.toFixed(2);
    return fmtNum(num);
  }

  function applyGa4CustomQuickSearchAndRenderTable() {
    const container = document.getElementById('ga4CustomTableContainer');
    const countEl = document.getElementById('lblGa4CustomTableCount');
    const pagEl = document.getElementById('ga4CustomPaginationContainer');
    if (!container) return;

    const exp = ga4State.explorer;
    const rep = exp.report;
    if (!rep) {
      if (countEl) countEl.textContent = '0 dòng';
      if (pagEl) pagEl.innerHTML = '';
      container.innerHTML = `
        <div class="empty-state">
          <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">🧩 Sẵn sàng tạo Bảng Báo cáo Tùy chỉnh Google Analytics 4</div>
          <div>Chọn các <b>Hàng phân tích (Dimensions)</b> và <b>Cột chỉ số (Metrics)</b> ở khung trên (hoặc bấm vào một <b>★ Bảng đã lưu / ⚡ Mẫu gợi ý</b>) rồi nhấn <b>⚡ Tạo &amp; Xem Bảng Dữ Liệu</b>!</div>
        </div>
      `;
      return;
    }

    const dimKeys = rep.dimensions || [];
    const metKeys = rep.metrics || [];
    const dimDefs = dimKeys.map(lookupExplorerDimDef);
    const metDefs = metKeys.map(lookupExplorerMetDef);
    const hasDeltaCol = Boolean(rep.hasRowComparison && rep.primaryMetric && metKeys.includes(rep.primaryMetric));

    // 0ms Accent-insensitive Multi-term OR (comma) + Multi-word AND (space) Search across ALL Dimensions
    const rawQ = exp.quickSearch.trim();
    const orGroups = rawQ
      ? rawQ
          .split(',')
          .map((seg) => stripAccentsQuick(seg).trim().split(/\s+/).filter(Boolean))
          .filter((tokens) => tokens.length > 0)
      : [];

    const allRows = rep.rows || [];
    let filtered = allRows;
    if (orGroups.length > 0) {
      filtered = allRows.filter((row) => {
        const hay = stripAccentsQuick(dimKeys.map((dk) => row.dims?.[dk] || '').join(' '));
        return orGroups.some((andTokens) => andTokens.every((tok) => hay.includes(tok)));
      });
    }

    // 0ms Client Sort on Any Dimension, Metric, or Δ% Column
    const sortKey = exp.sortBy || rep.primaryMetric || metKeys[0] || dimKeys[0];
    const dirMul = exp.sortDir === 'asc' ? 1 : -1;
    const isDimSort = dimKeys.includes(sortKey);

    filtered = filtered.slice().sort((a, b) => {
      if (sortKey === '__primaryDeltaPct') {
        return ((a.primaryDeltaPct ?? -999999) - (b.primaryDeltaPct ?? -999999)) * dirMul;
      }
      if (isDimSort) {
        const sa = String(a.dims?.[sortKey] || '');
        const sb = String(b.dims?.[sortKey] || '');
        return sa.localeCompare(sb, 'vi', { numeric: true }) * dirMul;
      }
      const na = Number(a.metrics?.[sortKey] ?? 0);
      const nb = Number(b.metrics?.[sortKey] ?? 0);
      return (na - nb) * dirMul;
    });

    exp.filteredRows = filtered;

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / exp.pageSize));
    if (exp.page > totalPages) exp.page = totalPages;
    if (exp.page < 1) exp.page = 1;
    const offset = (exp.page - 1) * exp.pageSize;
    const pageRows = filtered.slice(offset, offset + exp.pageSize);

    if (countEl) {
      countEl.textContent =
        orGroups.length > 0
          ? `${fmtNum(totalFiltered)} / ${fmtNum(allRows.length)} dòng`
          : rep.totalRowCount > allRows.length
            ? `${fmtNum(allRows.length)} / ${fmtNum(rep.totalRowCount)} dòng`
            : `${fmtNum(totalFiltered)} dòng`;
    }

    const arrow = (k) => (sortKey === k ? (exp.sortDir === 'desc' ? ' ↓' : ' ↑') : '');

    // Build Header Columns
    const dimThsHtml = dimDefs
      .map(
        (d) =>
          `<th onclick="setGa4CustomSort('${esc(d.apiName)}')" data-tip="${esc(d.vi)} (${esc(d.apiName)})">${esc(d.en)}${arrow(d.apiName)}</th>`
      )
      .join('');

    const metThsParts = [];
    for (const m of metDefs) {
      metThsParts.push(
        `<th class="num" onclick="setGa4CustomSort('${esc(m.apiName)}')" data-tip="${esc(m.vi)} (${esc(m.apiName)})">${esc(m.en)}${arrow(m.apiName)}</th>`
      );
      if (hasDeltaCol && m.apiName === rep.primaryMetric) {
        metThsParts.push(
          `<th class="num" onclick="setGa4CustomSort('__primaryDeltaPct')" data-tip="Tỷ lệ biến động của ${esc(m.en)} so với kỳ liền trước (${esc(rep.ranges?.prevStartDate)} → ${esc(rep.ranges?.prevEndDate)})">Δ ${esc(m.en)}${arrow('__primaryDeltaPct')}</th>`
        );
      }
    }

    // Build Pinned GA4 "Tổng cộng" Summary Row Directly Below <thead>
    const isFilteredNow = orGroups.length > 0;
    const baseTotals = rep.totals?.current || {};
    const activeTotals = isFilteredNow
      ? computeCustomReportFilteredTotals(filtered, metKeys, baseTotals)
      : baseTotals;

    const totalMetTds = [];
    for (const m of metDefs) {
      const val = activeTotals[m.apiName];
      const baseVal = Number(baseTotals[m.apiName] || 0);
      let subLabel = m.additive ? '100% trong tổng số' : 'Trung bình';
      if (isFilteredNow && m.additive) {
        const pct = baseVal > 0 ? Math.min(100, roundSummary1((Number(val || 0) / baseVal) * 100)) : 0;
        subLabel = `${pct}% trong tổng số`;
      } else if (isFilteredNow && !m.additive) {
        subLabel = 'Trung bình nhóm lọc';
      }
      totalMetTds.push(`
        <td class="num">
          <div class="ga4-tot-val">${esc(formatExplorerTotalMainVal(m, val))}</div>
          <div class="ga4-tot-sub">${esc(subLabel)}</div>
        </td>
      `);
      if (hasDeltaCol && m.apiName === rep.primaryMetric) {
        const totDeltaPct = !isFilteredNow ? rep.totals?.deltaPct?.[m.apiName] : null;
        const totPrev = !isFilteredNow ? rep.totals?.previous?.[m.apiName] : null;
        const totDelta =
          !isFilteredNow && totPrev != null ? roundSummary2(Number(val || 0) - Number(totPrev)) : null;
        totalMetTds.push(`
          <td class="num">
            ${totDelta != null ? buildDeltaPillHtml(totDelta, totDeltaPct) : '<span class="ga4-tot-sub">-</span>'}
          </td>
        `);
      }
    }

    const summaryRowHtml = `
      <tr class="ga4-total-summary-row">
        <td><span style="font-size:12px;font-weight:800;color:var(--primary);">Σ</span></td>
        <td colspan="${dimDefs.length}">
          <div class="ga4-tot-label-main">${isFilteredNow ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng'}</div>
          <div class="ga4-tot-sub">${
            isFilteredNow
              ? `${fmtNum(totalFiltered)} / ${fmtNum(allRows.length)} dòng khớp bộ lọc nhanh`
              : `Tổng toàn bảng từ GA4 API (đã khử trùng lặp Users)`
          }</div>
        </td>
        ${totalMetTds.join('')}
      </tr>
    `;

    // Build Data Rows
    const trsHtml =
      pageRows.length === 0
        ? `<tr><td colspan="${1 + dimDefs.length + totalMetTds.length}" style="padding:26px;text-align:center;color:var(--text-muted);">Không có dòng dữ liệu nào khớp điều kiện lọc hiện tại.</td></tr>`
        : pageRows
            .map((row, idx) => {
              const dimTds = dimDefs
                .map((d) => {
                  const rawVal = String(row.dims?.[d.apiName] ?? '(not set)');
                  if (d.isUrl && rawVal !== '(not set)') {
                    const enc = encodeURIComponent(rawVal);
                    let readable = rawVal;
                    try {
                      readable = decodeURIComponent(rawVal);
                    } catch {}
                    return `
                      <td>
                        <div style="display:flex;align-items:center;gap:6px;max-width:390px;">
                          <span style="font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(readable)}">${esc(readable)}</span>
                          <button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${enc}', this, '${esc(d.en)}')">${ICON_COPY_SVG}</button>
                        </div>
                      </td>
                    `;
                  }
                  if (d.apiName === 'yearMonth' && /^\d{4}-\d{2}$/.test(rawVal)) {
                    const [y, mm] = rawVal.split('-');
                    return `<td><b>Tháng ${Number(mm)}/${y}</b> <span style="font-size:11px;color:var(--text-muted);">(${esc(rawVal)})</span></td>`;
                  }
                  return `<td><span style="font-weight:500;color:var(--text);display:block;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(rawVal)}">${esc(rawVal)}</span></td>`;
                })
                .join('');

              const metTds = [];
              for (const m of metDefs) {
                metTds.push(`<td class="num">${formatExplorerMetricCellHtml(m, row.metrics?.[m.apiName])}</td>`);
                if (hasDeltaCol && m.apiName === rep.primaryMetric) {
                  metTds.push(
                    `<td class="num">${
                      row.primaryDelta != null
                        ? buildDeltaPillHtml(row.primaryDelta, row.primaryDeltaPct)
                        : '<span style="color:var(--text-muted)">-</span>'
                    }</td>`
                  );
                }
              }

              return `
                <tr>
                  <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                  ${dimTds}
                  ${metTds.join('')}
                </tr>
              `;
            })
            .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            ${dimThsHtml}
            ${metThsParts.join('')}
          </tr>
        </thead>
        <tbody>
          ${summaryRowHtml}
          ${trsHtml}
        </tbody>
      </table>
    `;

    // Pagination Footer
    if (pagEl) {
      if (totalFiltered <= exp.pageSize) {
        pagEl.innerHTML = '';
      } else {
        const cur = exp.page;
        const startIdx = offset + 1;
        const endIdx = Math.min(totalFiltered, offset + pageRows.length);
        const pages = [];
        for (let p = Math.max(1, cur - 2); p <= Math.min(totalPages, cur + 2); p++) {
          pages.push(
            `<button type="button" class="page-btn ${p === cur ? 'active' : ''}" onclick="goToGa4CustomPage(${p})">${p}</button>`
          );
        }
        pagEl.innerHTML = `
          <div class="pagination-bar">
            <div class="pagination-info">
              Hiển thị <b style="color:var(--text)">${fmtNum(startIdx)} – ${fmtNum(endIdx)}</b> trong tổng số <b style="color:var(--text)">${fmtNum(totalFiltered)}</b> dòng
            </div>
            <div class="page-controls">
              <button type="button" class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="goToGa4CustomPage(1)">« Đầu</button>
              <button type="button" class="page-btn" ${cur <= 1 ? 'disabled' : ''} onclick="goToGa4CustomPage(${cur - 1})">‹ Trước</button>
              ${pages.join('')}
              <button type="button" class="page-btn" ${cur >= totalPages ? 'disabled' : ''} onclick="goToGa4CustomPage(${cur + 1})">Sau ›</button>
              <button type="button" class="page-btn" ${cur >= totalPages ? 'disabled' : ''} onclick="goToGa4CustomPage(${totalPages})">Cuối »</button>
            </div>
          </div>
        `;
      }
    }
  }

  function buildGa4CustomExportMatrix() {
    const exp = ga4State.explorer;
    const rep = exp.report;
    if (!rep) return null;

    const dimKeys = rep.dimensions || [];
    const metKeys = rep.metrics || [];
    const dimDefs = dimKeys.map(lookupExplorerDimDef);
    const metDefs = metKeys.map(lookupExplorerMetDef);
    const hasDeltaCol = Boolean(rep.hasRowComparison && rep.primaryMetric && metKeys.includes(rep.primaryMetric));

    const headers = ['#', ...dimDefs.map((d) => d.en)];
    for (const m of metDefs) {
      const unitSuffix = m.fmt === 'erBar' || m.fmt === 'pct' ? ' (%)' : m.fmt === 'duration' ? ' (sec)' : '';
      headers.push(`${m.en}${unitSuffix}`);
      if (hasDeltaCol && m.apiName === rep.primaryMetric) {
        headers.push(`Δ ${m.en} (%)`);
      }
    }

    const rowsSource = exp.filteredRows || rep.rows || [];
    const isFilteredNow = exp.quickSearch.trim().length > 0;
    const baseTotals = rep.totals?.current || {};
    const activeTotals = isFilteredNow
      ? computeCustomReportFilteredTotals(rowsSource, metKeys, baseTotals)
      : baseTotals;

    const totalsRow = ['', isFilteredNow ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng'];
    for (let i = 1; i < dimDefs.length; i++) totalsRow.push('');
    for (const m of metDefs) {
      const v = activeTotals[m.apiName];
      totalsRow.push(v != null && Number.isFinite(Number(v)) ? Number(v) : '');
      if (hasDeltaCol && m.apiName === rep.primaryMetric) {
        const dp = !isFilteredNow ? rep.totals?.deltaPct?.[m.apiName] : null;
        totalsRow.push(dp != null && Number.isFinite(Number(dp)) ? Number(dp) : '');
      }
    }

    const dataRows = rowsSource.map((row, idx) => {
      const cells = [idx + 1, ...dimDefs.map((d) => String(row.dims?.[d.apiName] ?? ''))];
      for (const m of metDefs) {
        const v = row.metrics?.[m.apiName];
        cells.push(v != null && Number.isFinite(Number(v)) ? Number(v) : '');
        if (hasDeltaCol && m.apiName === rep.primaryMetric) {
          cells.push(
            row.primaryDeltaPct != null && Number.isFinite(Number(row.primaryDeltaPct))
              ? Number(row.primaryDeltaPct)
              : ''
          );
        }
      }
      return cells;
    });

    const metaRows = [
      ['GA4 Property', `${rep.propertyName} (ID: ${rep.propertyId})`],
      ['Khung thời gian', `${rep.ranges?.startDate} → ${rep.ranges?.endDate} (${rep.ranges?.durationDays} ngày)`],
      ['Phạm vi Kênh', rep.channelScope || 'all'],
      ['Dimensions (Hàng)', dimDefs.map((d) => `${d.en} (${d.apiName})`).join(' × ')],
      ['Metrics (Cột số)', metDefs.map((m) => `${m.en} (${m.apiName})`).join(', ')],
      [
        'Bộ lọc API',
        (rep.filters || []).length > 0
          ? rep.filters.map((f) => `${f.fieldName} ${f.operator} "${f.value}"`).join(' AND ')
          : 'Không áp dụng',
      ],
      ['Tổng số dòng', rowsSource.length],
    ];

    return {
      title: exp.activeTitle || 'Bao cao Tuy chinh GA4',
      rep,
      headers,
      totalsRow,
      dataRows,
      allRowsWithHeaderAndTotals: [headers, totalsRow, ...dataRows],
      metaRows,
    };
  }

  async function copyGa4CustomReportForGoogleSheets() {
    const mat = buildGa4CustomExportMatrix();
    if (!mat || mat.dataRows.length === 0) {
      showToast('Hãy bấm "⚡ Tạo & Xem Bảng Dữ Liệu" trước khi sao chép sang Google Sheets.', 'error');
      return;
    }
    await (copyRows2DForGoogleSheets
      ? copyRows2DForGoogleSheets(mat.allRowsWithHeaderAndTotals)
      : copyTextToClipboard(mat.allRowsWithHeaderAndTotals.map((r) => r.join('\t')).join('\r\n')));
    showToast(
      `📋 Đã copy ${fmtNum(mat.dataRows.length)} dòng bảng "${mat.title}" — Sang Google Sheets bấm Ctrl + V để dán ngay!`,
      'success'
    );
  }

  async function exportGa4CustomReportExcel() {
    const mat = buildGa4CustomExportMatrix();
    if (!mat || mat.dataRows.length === 0) {
      showToast('Chưa có dữ liệu bảng tùy chỉnh GA4 để xuất file Excel.', 'error');
      return;
    }
    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `GA4-Custom-${buildAsciiFileSlug(mat.title)}-${buildAsciiFileSlug(mat.rep.propertyName || mat.rep.propertyId)}-${dateTag}.xlsx`;

    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: 'ga4_custom',
        reportTitle: mat.title,
        headers: mat.headers,
        totalsRow: mat.totalsRow,
        rows2D: mat.dataRows,
        metaRows: mat.metaRows,
      }),
    });
    if (!resp.ok) throw new Error(`Lỗi xuất Excel GA4 Tùy chỉnh (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`Đã xuất bảng tùy chỉnh "${mat.title}" ra file Excel dữ liệu thô (.xlsx)!`, 'success');
  }

  function exportGa4CustomReportCsv() {
    const mat = buildGa4CustomExportMatrix();
    if (!mat || mat.dataRows.length === 0) {
      showToast('Chưa có dữ liệu bảng tùy chỉnh GA4 để xuất CSV.', 'error');
      return;
    }
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = mat.allRowsWithHeaderAndTotals.map((row) => row.map(escCsv).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GA4-Custom-${buildAsciiFileSlug(mat.title)}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast(`Đã xuất ${fmtNum(mat.dataRows.length)} dòng "${mat.title}" ra file CSV thuần!`, 'success');
  }

  function rerenderActiveAnalyticsCharts() {
    if (state.workspaceMode === 'gsc' && gscState.report) {
      renderGscTrend();
    } else if (state.workspaceMode === 'ga4' && ga4State.report) {
      renderGa4Trend();
    }
  }

  // ==========================================================================
  // 7. FULL-FUNNEL GSC × GA4 MATRIX, SITE SEARCH RADAR & WEEKLY AI AUDIT
  // ==========================================================================

  function fmtSnapshotTimestampVi(ts) {
    if (!ts) return '-';
    const d = new Date(Number(ts));
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const yy = d.getFullYear();
    return `${hh}:${mm} • ${dd}/${mo}/${yy}`;
  }

  function renderFallbackMarkdownHtml(mdText = '') {
    if (typeof window.renderAiMarkdownHtml === 'function') {
      return window.renderAiMarkdownHtml(mdText);
    }
    return `<pre style="white-space:pre-wrap;font-family:inherit;font-size:13px;line-height:1.55;">${esc(mdText)}</pre>`;
  }

  function buildFunnelGscSelectHtml(frep) {
    const gscAccounts = state.providers?.gsc?.accounts || [];
    const siteOpts = [];
    for (const acc of gscAccounts) {
      for (const s of acc.resources || []) {
        siteOpts.push({
          val: `${acc.id}||${s.siteUrl}`,
          label: `🌐 ${s.displayName || s.siteUrl} (${acc.email})`,
        });
      }
    }
    if (siteOpts.length === 0) {
      return `<button type="button" class="btn-secondary" style="width:100%;height:36px;justify-content:flex-start;font-size:12.5px;color:var(--warn-text);" onclick="enterGscWorkspace()">⚠️ Chưa kết nối GSC — Bấm kết nối ngay →</button>`;
    }
    const chosen = ga4State.funnel.gscSiteCombo || ga4State.linkedGscCombo || '';
    const autoText = frep?.gscSiteUrl ? `⚡ Tự động (${frep.gscSiteUrl})` : '⚡ Tự động khớp tên miền';
    return `
      <select id="selFunnelGscSite" onchange="onChangeFunnelGscSite(this.value)">
        <option value="" ${!chosen ? 'selected' : ''}>${esc(autoText)}</option>
        ${siteOpts
          .map(
            (o) =>
              `<option value="${esc(o.val)}" ${o.val === chosen ? 'selected' : ''}>${esc(o.label)}</option>`
          )
          .join('')}
      </select>
    `;
  }

  async function onChangeFunnelGscSite(val) {
    ga4State.funnel.gscSiteCombo = val || '';
    ga4State.linkedGscCombo = val || '';
    try {
      window.localStorage?.setItem('kp_ga4_linked_gsc', ga4State.linkedGscCombo);
    } catch {}
    await runFullFunnelAnalysis(false);
  }

  async function runFullFunnelAnalysis(forceBypassCache = false) {
    const { accountId, propertyId } = getActiveGa4PropPair();
    if (!propertyId) {
      showToast('Vui lòng kết nối Gmail và chọn GA4 Property ở thanh trên trước.', 'error');
      return;
    }
    if (!(state.providers?.gsc?.totalSites > 0)) {
      showToast('Hãy kết nối tài khoản Gmail bên mục Search Console (GSC) để ghép Toàn Phễu GSC × GA4!', 'error');
      return;
    }

    const daysVal = document.getElementById('selGa4Days')?.value || '28';
    const isCustom = daysVal === 'custom';
    const startDate = isCustom ? document.getElementById('inpGa4StartDate')?.value || '' : '';
    const endDate = isCustom ? document.getElementById('inpGa4EndDate')?.value || '' : '';
    const comparePrevious = Boolean(document.getElementById('chkGa4ComparePrev')?.checked);
    const bypassCache = Boolean(forceBypassCache || document.getElementById('chkGa4BypassCache')?.checked);
    const gscSiteCombo = ga4State.funnel.gscSiteCombo || ga4State.linkedGscCombo || '';

    const reqBody = {
      accountId,
      propertyId,
      gscSiteCombo,
      preset: daysVal,
      days: /^\d+$/.test(daysVal) ? Number(daysVal) : 28,
      startDate,
      endDate,
      comparePrevious,
      bypassCache,
    };

    const clientSig = JSON.stringify({ ...reqBody, bypassCache: false });
    if (!bypassCache && ga4State.funnel.sessionLru.has(clientSig)) {
      const cached = ga4State.funnel.sessionLru.get(clientSig);
      ga4State.funnel.report = { ...cached, fromCache: true, cacheTier: 'client_0ms', elapsedMs: 0 };
      snapshotState.restoredByService.full_funnel = null;
      ga4State.funnel.page = 1;
      renderFullFunnelEverything();
      return;
    }

    const topBtn = document.getElementById('btnRunGa4Analyze');
    const refBtn = document.getElementById('btnRefreshFullFunnel');
    const wrap = document.getElementById('ga4FunnelTableWrap');
    const origTop = topBtn ? topBtn.textContent : '';
    const origRef = refBtn ? refBtn.textContent : '';

    if (topBtn) {
      topBtn.disabled = true;
      topBtn.textContent = '⏳ Đang ghép Toàn Phễu GSC × GA4...';
    }
    if (refBtn) {
      refBtn.disabled = true;
      refBtn.textContent = '⏳ Đang tải...';
    }
    wrap?.classList.add('is-loading');

    try {
      const t0 = performance.now();
      const res = await apiFetch('/api/ga4/full-funnel', {
        method: 'POST',
        body: reqBody,
      });
      const roundtripMs = Math.round(performance.now() - t0);
      if (res.providers) updateProviderBadges(res.providers);

      const rep = res.report;
      rep.clientRoundtripMs = roundtripMs;
      ga4State.funnel.report = rep;
      snapshotState.restoredByService.full_funnel = null;
      ga4State.funnel.page = 1;

      if (ga4State.funnel.sessionLru.has(clientSig)) ga4State.funnel.sessionLru.delete(clientSig);
      ga4State.funnel.sessionLru.set(clientSig, rep);
      while (ga4State.funnel.sessionLru.size > 16) {
        const fk = ga4State.funnel.sessionLru.keys().next().value;
        if (!fk) break;
        ga4State.funnel.sessionLru.delete(fk);
      }

      const hint = document.getElementById('ga4LastSyncHint');
      if (hint && rep?.ranges) {
        hint.textContent = `Toàn Phễu: ${fmtFullDateVi(rep.ranges.startDate)} → ${fmtFullDateVi(rep.ranges.endDate)} (${rep.ranges.durationDays} ngày) • 🔗 ${rep.gscSiteUrl} ⇄ ${rep.propertyName}`;
      }

      renderGa4Everything();
      showToast(
        `Đã ghép Toàn Phễu ${fmtNum(rep.counts?.totalUrls || 0)} URL (${fmtNum(rep.counts?.matchedBothUrls || 0)} URL khớp trực tiếp GSC ⇄ GA4)!`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (topBtn) {
        topBtn.disabled = false;
        topBtn.textContent = origTop || '🔗 Tải & Phân tích Toàn Phễu';
      }
      if (refBtn) {
        refBtn.disabled = false;
        refBtn.textContent = origRef || '↻ Tải mới API';
      }
      wrap?.classList.remove('is-loading');
    }
  }

  function renderFullFunnelEverything() {
    const fn = ga4State.funnel;
    if (
      !state.showInferred &&
      (fn.lens === 'money_wins' || fn.lens === 'traffic_leaks' || fn.lens === 'tracking_gaps')
    ) {
      fn.lens = 'all';
    }

    const rep = fn.report;
    const propNameEl = document.getElementById('lblFunnelGa4PropName');
    const gscSelWrap = document.getElementById('ga4FunnelGscSelectWrap');
    const speedBadge = document.getElementById('lblGa4FunnelSpeedBadge');

    if (propNameEl) {
      const selEl = document.getElementById('selGa4PropertyId');
      const optTxt = selEl?.selectedOptions?.[0]?.textContent || '';
      propNameEl.textContent = rep?.propertyName
        ? `📊 ${rep.propertyName}`
        : optTxt
          ? optTxt.split(' — ')[0]
          : 'GA4 Property';
    }
    if (gscSelWrap) {
      gscSelWrap.innerHTML = buildFunnelGscSelectHtml(rep);
    }
    if (speedBadge) {
      if (!rep) {
        speedBadge.style.display = 'none';
      } else {
        speedBadge.style.display = 'inline-flex';
        if (rep.cacheTier === 'client_0ms') {
          speedBadge.textContent = '⚡ 0ms • Phiên tức thì';
        } else if (rep.fromCache) {
          speedBadge.textContent = `⚡ ${rep.clientRoundtripMs ?? rep.elapsedMs ?? 2}ms • Đệm nhanh`;
        } else {
          speedBadge.textContent = `⚡ ${((rep.elapsedMs || rep.clientRoundtripMs || 600) / 1000).toFixed(2)}s GSC × GA4`;
        }
      }
    }

    if (fn.lens === 'url_list') {
      const kpiGrid = document.getElementById('ga4FunnelKpiGrid');
      const aiCard = document.getElementById('ga4FunnelAiAuditCard');
      const lensBar = document.getElementById('ga4FunnelLensBar');
      if (kpiGrid) kpiGrid.style.display = 'none';
      if (aiCard) aiCard.style.display = 'none';
      if (lensBar) lensBar.style.display = 'none';
      applyFullFunnelSearchAndRenderTable();
      return;
    }

    renderFullFunnelKpis();
    renderFullFunnelAiAuditCard();
    renderFullFunnelLensBar();
    applyFullFunnelSearchAndRenderTable();
  }

  function renderFullFunnelKpis() {
    const grid = document.getElementById('ga4FunnelKpiGrid');
    if (!grid) return;
    const rep = ga4State.funnel.report;
    if (!rep?.totals) {
      grid.style.display = 'none';
      return;
    }
    const tot = rep.totals;
    const cnt = rep.counts || {};
    grid.style.display = 'grid';
    grid.innerHTML = `
      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Đối chiếu trực tiếp tổng lượt nhấp GSC với số phiên Organic Search ghi nhận trên GA4 trong cùng kỳ">GSC Clicks → GA4 Sessions</span>
          ${tot.clickToSessionPct != null ? `<span class="status-pop-badge ${tot.clickToSessionPct >= 70 && tot.clickToSessionPct <= 135 ? 'on' : 'warn'}" style="font-size:10.5px;padding:1px 7px;" data-tip="Tỷ lệ phiên Organic GA4 / lượt nhấp GSC">${tot.clickToSessionPct}% khớp</span>` : ''}
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--primary)">${fmtNum(tot.gscClicks)}</span>
          <span style="color:var(--text-muted);font-weight:700;">→</span>
          <span class="analytics-kpi-num" style="color:var(--ok-text)">${fmtNum(tot.ga4Sessions)}</span>
        </div>
        <div class="analytics-kpi-sub">Khớp 2 chiều: <b>${fmtNum(cnt.matchedBothUrls || 0)}</b> / ${fmtNum(cnt.totalUrls || 0)} URL</div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng lượt hiển thị, tỷ lệ nhấp CTR và vị trí trung bình của Website trên Google Search Console">GSC Impressions &amp; Pos</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num">${fmtNum(tot.gscImpressions)}</span>
          <span class="delta-pill flat" title="Tỷ lệ nhấp trung bình (Average CTR)">CTR ${tot.gscCtr}%</span>
        </div>
        <div class="analytics-kpi-sub">Vị trí trung bình GSC: <b style="color:var(--warn-text)">#${tot.gscAvgPosition || '-'}</b></div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Chất lượng tương tác thực tế của lưu lượng SEO trên Website (GA4 Organic Search)">GA4 Engagement Quality</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:${tot.engagementRate >= 55 ? 'var(--ok-text)' : 'var(--warn-text)'}">${tot.engagementRate}%</span>
        </div>
        <div class="analytics-kpi-sub">⏱ Thời gian đọc TB: <b>${fmtDurationSec(tot.avgEngagementSec)}</b> • Users: <b>${fmtNum(tot.ga4Users)}</b></div>
      </div>

      <div class="analytics-kpi-card">
        <div class="analytics-kpi-top">
          <span data-tip="Tổng sự kiện quan trọng / chuyển đổi (Key Events) và doanh thu tạo ra từ lưu lượng SEO">Organic Key Events</span>
        </div>
        <div class="analytics-kpi-val-row">
          <span class="analytics-kpi-num" style="color:var(--ok-text)">${fmtNum(tot.conversions)}</span>
          <span class="delta-pill up" title="Tỷ lệ phiên SEO phát sinh chuyển đổi">${tot.convRate}% CVR</span>
        </div>
        <div class="analytics-kpi-sub">${rep.hasAnyRevenue ? `💰 Doanh thu SEO: <b>${fmtNum(tot.revenue)}</b>` : `🔍 Site Search: <b>${fmtNum(cnt.siteSearchTotal || 0)} từ</b>`}</div>
      </div>
    `;
  }

  function renderFullFunnelLensBar() {
    const bar = document.getElementById('ga4FunnelLensBar');
    if (!bar) return;
    const rep = ga4State.funnel.report;
    if (!rep || ga4State.funnel.lens === 'url_list') {
      bar.style.display = 'none';
      return;
    }
    const cnt = rep.counts || {};
    const l = ga4State.funnel.lens;
    const showInf = Boolean(state.showInferred);

    bar.style.display = 'flex';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
        <span class="proj-stat-pill rank-filter-pill ${l === 'all' ? 'active' : ''}" onclick="setGa4FunnelLens('all')" data-tip="Ma trận đầy đủ các URL ghép số liệu gốc từ GSC API &amp; GA4 Data API">
          🔗 Tất cả URL Toàn Phễu: <b>${fmtNum(cnt.totalUrls || 0)}</b>
        </span>
        <span class="proj-stat-pill rank-filter-pill ${l === 'site_search' ? 'active' : ''}" style="color:var(--brand-tag-text)" onclick="setGa4FunnelLens('site_search')" data-tip="Đối chiếu từ khóa khách gõ tìm nội bộ trên web (GA4) × Thứ hạng GSC hiện tại × Volume thị trường Google Ads">
          🔍 Radar Site Search × GSC × Ads: <b>${fmtNum(cnt.siteSearchTotal || 0)} từ</b>
        </span>
        ${
          showInf
            ? `<span class="inferred-lens-group">
                <span class="prov-badge prov-inferred" data-tip="3 bộ lọc chẩn đoán bên phải là TỰ SUY theo ngưỡng thực chiến trên số liệu gốc GSC × GA4 (ẩn/hiện qua công tắc Hiện chỉ số Tự suy ở cột trái)">TỰ SUY</span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'money_wins' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setGa4FunnelLens('money_wins')" data-tip="[Tự suy] URL đã phát sinh Key Events / Tương tác cao (ER ≥ 62%) nhưng thứ hạng GSC còn ở Top 5–22 — Đẩy nhẹ Onpage/Internal Link là tăng đơn ngay!">
                  💎 Dễ ra đơn • Hạng 5–20: <b>${fmtNum(cnt.moneyQuickWins || 0)}</b>
                </span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'traffic_leaks' ? 'active' : ''}" style="color:var(--err-text)" onclick="setGa4FunnelLens('traffic_leaks')" data-tip="[Tự suy] URL đang đứng Top 1–6 kéo nhiều Clicks từ Google nhưng khách vào thoát nhanh (ER < 42%) hoặc 0 chuyển đổi">
                  🩸 Top 1–5 bị Rò rỉ: <b>${fmtNum(cnt.trafficLeaks || 0)}</b>
                </span>
                <span class="proj-stat-pill rank-filter-pill is-inferred-pill ${l === 'tracking_gaps' ? 'active' : ''}" style="color:var(--warn-text)" onclick="setGa4FunnelLens('tracking_gaps')" data-tip="[Tự suy] URL có GSC Clicks cao nhưng GA4 ghi nhận dưới 45% phiên (nghi thiếu mã GTM/redirect mất nguồn), hoặc GA4 có phiên nhưng GSC = 0 Impressions">
                  ⚠️ Lệch Tracking Click/Phiên: <b>${fmtNum(cnt.trackingGaps || 0)}</b>
                </span>
              </span>`
            : ''
        }
      </div>
    `;
  }

  function setGa4FunnelLens(nextLens) {
    const fn = ga4State.funnel;
    const prevWasUrlList = fn.lens === 'url_list';
    if (nextLens === 'url_list') {
      if (fn.lens !== 'url_list') {
        fn.lastOverviewLens = fn.lens || 'all';
      }
      fn.lens = 'url_list';
      if (!urlLookupState.full_funnel.rawText && urlLookupState.lastSharedText) {
        urlLookupState.full_funnel.rawText = urlLookupState.lastSharedText;
      }
      urlLookupState.full_funnel.page = 1;
      renderGa4Everything();
      return;
    }
    const prevWasSearch = fn.lens === 'site_search';
    fn.lens = fn.lens === nextLens && nextLens !== 'all' && nextLens !== 'site_search' ? 'all' : nextLens;
    fn.lastOverviewLens = fn.lens;
    fn.page = 1;
    if (prevWasSearch !== (fn.lens === 'site_search')) {
      fn.sortBy = fn.lens === 'site_search' ? 'siteSearches' : 'gscClicks';
      fn.sortDir = 'desc';
    }
    if (prevWasUrlList) {
      renderGa4Everything();
    } else {
      renderFullFunnelLensBar();
      applyFullFunnelSearchAndRenderTable();
    }
  }

  function onGa4FunnelQuickSearchInput(val) {
    const fn = ga4State.funnel;
    fn.quickSearch = String(val || '');
    fn.page = 1;
    urlLookupState.full_funnel.page = 1;
    const wrap = document.getElementById('ga4FunnelQuickSearchWrap');
    const clr = document.getElementById('btnClearGa4FunnelSearch');
    const hasVal = fn.quickSearch.trim().length > 0;
    if (wrap) wrap.classList.toggle('has-value', hasVal);
    if (clr) clr.style.display = hasVal ? 'inline-flex' : 'none';
    applyFullFunnelSearchAndRenderTable();
  }

  function clearGa4FunnelQuickSearch() {
    const inp = document.getElementById('inpGa4FunnelQuickSearch');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    onGa4FunnelQuickSearchInput('');
  }

  function setGa4FunnelSort(colKey) {
    const fn = ga4State.funnel;
    if (fn.sortBy === colKey) {
      fn.sortDir = fn.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      fn.sortBy = colKey;
      const ascCols = new Set(['path', 'keyword', 'gscPosition']);
      fn.sortDir = ascCols.has(colKey) ? 'asc' : 'desc';
    }
    applyFullFunnelSearchAndRenderTable();
  }

  function goToGa4FunnelPage(p) {
    ga4State.funnel.page = p;
    applyFullFunnelSearchAndRenderTable();
  }

  function changeGa4FunnelPageSize(val) {
    ga4State.funnel.pageSize = Number(val) || 50;
    ga4State.funnel.page = 1;
    applyFullFunnelSearchAndRenderTable();
  }

  function jumpFromFunnelUrlToGscQueries(encodedOrRawUrl) {
    if (!encodedOrRawUrl) return;
    let raw = String(encodedOrRawUrl);
    try {
      raw = decodeURIComponent(raw);
    } catch {}
    const cleanUrl = cleanGscUrlClient(raw);
    if (!cleanUrl) return;

    const frep = ga4State.funnel.report;
    const targetPathKey = normalizeGscPathOnlyKey(cleanUrl);
    const funnelRow = (frep?.urlRows || []).find(
      (r) => normalizeGscPathOnlyKey(r.fullUrl || r.path) === targetPathKey
    );

    // Sync GSC dropdown to the exact GSC site used in Full-Funnel if available
    if (frep?.gscAccountId && frep?.gscSiteUrl) {
      gscState.selectedSiteCombo = `${frep.gscAccountId}||${frep.gscSiteUrl}`;
    }

    // Enter GSC immediately in 0ms without blocking on full-site reload, render instant seed keywords & fetch 100% URL queries!
    enterGscWorkspace({ skipAutoLoad: true }).then(() => {
      filterGscByPageUrl(encodeURIComponent(cleanUrl), funnelRow?.topKeywords || null);
      if (!gscState.report && gscState.selectedSiteCombo && state.providers?.gsc?.totalSites > 0) {
        runGscAnalysis({ silentToast: true });
      }
    });
  }

  function pushFunnelTermToDiscover(encodedKw) {
    const kw = decodeURIComponent(encodedKw || '').trim();
    if (!kw) return;
    saveCurrentFeatureSession?.();
    state.workspaceMode = 'quick';
    state.activeProject = null;
    window.switchLookupTab?.('ads_ideas');
    enterQuickCleanWorkspace(true);
    const inp = document.getElementById('ideasKeywords');
    if (inp) {
      inp.value = kw;
      inp.focus();
    }
    showToast(`Đã chuyển "${kw}" sang Khám phá Google Ads — Nhấn Enter để phân tích!`, 'success');
  }

  function pushFunnelTermToRankCheck(encodedKw) {
    const kw = decodeURIComponent(encodedKw || '').trim();
    if (!kw) return;
    const dom = ga4State.funnel.report?.gscCleanDomain || '';
    enterSerpListWorkspace(true);
    const ta = document.getElementById('inpSerpListKeywords');
    if (ta) ta.value = kw;
    const domInp = document.getElementById('inpSerpListDomain');
    if (domInp && dom && !domInp.value.trim()) domInp.value = dom;
    window.updateSerpListCounter?.();
    showToast(`Đã chuyển "${kw}" sang Check Rank Top 100 Google VN!`, 'success');
  }

  function pushFunnelTermToProject(encodedKw) {
    const kw = decodeURIComponent(encodedKw || '').trim();
    if (!kw) return;
    const radarRow = (ga4State.funnel.report?.siteSearchRadar || []).find((r) => r.keyword === kw);
    const item = {
      keyword: kw,
      avgMonthlySearches: radarRow?.avgMonthlySearches ?? null,
      metricsFromArchive: Boolean(radarRow?.metricsFromArchive),
      metricsArchivedAt: radarRow?.metricsArchivedAt || null,
      competition: 'UNSPECIFIED',
      monthly: [],
    };
    openSaveToProjectModal?.(false, [item], ga4State.funnel.report?.gscCleanDomain || '');
  }

  function applyFullFunnelSearchAndRenderTable() {
    const container = document.getElementById('ga4FunnelTableContainer');
    const countEl = document.getElementById('lblGa4FunnelTableCount');
    const pagEl = document.getElementById('ga4FunnelPaginationContainer');
    const urlPanelEl = document.getElementById('funnelUrlListPanel');
    const refreshBtn = document.getElementById('btnRefreshFullFunnel');
    if (!container) return;

    const fn = ga4State.funnel;
    if (fn.lens === 'url_list') {
      if (refreshBtn) refreshBtn.style.display = 'none';
      renderUrlListWorkspaceView('full_funnel');
      return;
    }
    if (urlPanelEl) urlPanelEl.style.display = 'none';
    if (refreshBtn) refreshBtn.style.display = '';

    const rep = fn.report;
    if (!rep) {
      if (countEl) countEl.textContent = '0 dòng';
      if (pagEl) pagEl.innerHTML = '';
      const hasGsc = state.providers?.gsc?.totalSites > 0;
      container.innerHTML = `
        <div class="empty-state">
          <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">🔗 Sẵn sàng Phân tích Toàn Phễu SEO (GSC × GA4 × Volume Ads)</div>
          <div>${
            hasGsc
              ? 'Bấm nút <b>🔗 Tải &amp; Phân tích Toàn Phễu</b> ở phía trên để khớp tự động từng URL giữa Google Search Console và Google Analytics 4!'
              : 'Hãy kết nối tài khoản Gmail bên không gian <b>📈 Search Console (GSC)</b> trước để ghép nối dữ liệu Toàn Phễu với GA4.'
          }</div>
        </div>
      `;
      return;
    }

    const isRadar = fn.lens === 'site_search';
    const rawQ = fn.quickSearch.trim();
    const orGroups = rawQ
      ? rawQ
          .split(',')
          .map((seg) => stripAccentsQuick(seg).trim().split(/\s+/).filter(Boolean))
          .filter((t) => t.length > 0)
      : [];

    if (isRadar) {
      const allRadar = rep.siteSearchRadar || [];
      let rows = allRadar;
      if (orGroups.length > 0) {
        rows = rows.filter((r) => {
          const hay = stripAccentsQuick(`${r.keyword} ${r.topPage || ''}`);
          return orGroups.some((toks) => toks.every((tok) => hay.includes(tok)));
        });
      }

      const sortKey = fn.sortBy || 'siteSearches';
      const dir = fn.sortDir === 'asc' ? 1 : -1;
      rows = rows.slice().sort((a, b) => {
        if (sortKey === 'keyword' || sortKey === 'topPage') {
          return String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''), 'vi') * dir;
        }
        if (sortKey === 'gscPosition') {
          const pa = a.gscPosition != null && a.gscPosition > 0 ? Number(a.gscPosition) : 9999;
          const pb = b.gscPosition != null && b.gscPosition > 0 ? Number(b.gscPosition) : 9999;
          return (pa - pb) * dir;
        }
        return (Number(a[sortKey] ?? -1) - Number(b[sortKey] ?? -1)) * dir;
      });

      fn.filteredRows = rows;
      const total = rows.length;
      const totalPages = Math.max(1, Math.ceil(total / fn.pageSize));
      if (fn.page > totalPages) fn.page = totalPages;
      if (fn.page < 1) fn.page = 1;
      const offset = (fn.page - 1) * fn.pageSize;
      const pageRows = rows.slice(offset, offset + fn.pageSize);

      if (countEl) {
        countEl.textContent =
          total < allRadar.length ? `${fmtNum(total)} / ${fmtNum(allRadar.length)} từ` : `${fmtNum(total)} từ`;
      }

      const sumSearches = rows.reduce((s, r) => s + Number(r.siteSearches || 0), 0);
      const sumUsers = rows.reduce((s, r) => s + Number(r.siteSearchUsers || 0), 0);
      const sumVol = rows.reduce((s, r) => s + Number(r.avgMonthlySearches || 0), 0);
      const sumClicks = rows.reduce((s, r) => s + Number(r.gscClicks || 0), 0);
      const sumImps = rows.reduce((s, r) => s + Number(r.gscImpressions || 0), 0);
      const arrow = (k) => (sortKey === k ? (fn.sortDir === 'desc' ? ' ↓' : ' ↑') : '');
      const showInf = Boolean(state.showInferred);

      const trsHtml =
        pageRows.length === 0
          ? `<tr><td colspan="9" style="padding:28px;text-align:center;color:var(--text-muted);">${
              allRadar.length === 0
                ? 'GA4 Property này chưa ghi nhận sự kiện Site Search (view_search_results) trong kỳ đang chọn.'
                : 'Không có từ khóa Site Search nào khớp điều kiện lọc nhanh.'
            }</td></tr>`
          : pageRows
              .map((r, idx) => {
                const encKw = encodeURIComponent(r.keyword);
                const staleBadge = buildVolumeStaleBadgeHtml(r, false);
                const missedBadge =
                  showInf && r.isMissedOpportunity
                    ? `<span class="inferred-diag-tag" title="[Tự suy] Khách gõ tìm trên web nhưng chưa vào Top 10 GSC hoặc có dưới 3 clicks — Cơ hội tạo Landing Page / nhập thêm mã sản phẩm mới!">💡 Cơ hội bỏ lỡ</span>`
                    : '';
                const urlShort = r.topPage ? normalizePathForUi(r.topPage) : '';
                return `
                  <tr>
                    <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                    <td>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <b style="color:var(--text);">${esc(r.keyword)}</b>
                        <button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${encKw}', this, 'từ khóa')">${ICON_COPY_SVG}</button>
                        ${missedBadge}
                      </div>
                    </td>
                    <td class="num"><b style="color:var(--primary)">${fmtNum(r.siteSearches)}</b></td>
                    <td class="num">${fmtNum(r.siteSearchUsers)}</td>
                    <td class="num">
                      <div class="vol-cell-inner">
                        ${staleBadge}
                        <span class="vol-num-val">${r.avgMonthlySearches != null ? fmtNum(r.avgMonthlySearches) : '<span style="color:var(--text-muted);font-weight:400;">-</span>'}</span>
                      </div>
                    </td>
                    <td class="num">${r.gscPosition ? `<b style="color:${r.gscPosition <= 10 ? 'var(--ok-text)' : 'var(--warn-text)'}">#${r.gscPosition}</b>` : '<span style="color:var(--text-muted)">Chưa Top</span>'}</td>
                    <td class="num">${r.gscClicks > 0 ? `<b>${fmtNum(r.gscClicks)}</b>` : '<span style="color:var(--text-muted)">0</span>'}</td>
                    <td class="num" style="color:var(--text-secondary)">${fmtNum(r.gscImpressions)}</td>
                    <td>
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <span style="font-size:12px;color:var(--text-secondary);max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(r.topPage || '')}">${esc(urlShort || '-')}</span>
                        <div style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0;">
                          <button type="button" class="mini-icon-btn" style="height:23px;padding:0 6px;font-size:11px;" onclick="pushFunnelTermToDiscover('${encKw}')" title="Mở rộng &amp; đo Volume từ khóa này trên Google Ads">🔍</button>
                          <button type="button" class="mini-icon-btn" style="height:23px;padding:0 6px;font-size:11px;" onclick="pushFunnelTermToRankCheck('${encKw}')" title="Check Rank Top 100 trực tiếp hôm nay">🎯</button>
                          <button type="button" class="mini-icon-btn" style="height:23px;padding:0 6px;font-size:11px;color:var(--primary);" onclick="pushFunnelTermToProject('${encKw}')" title="Lưu từ khóa này vào Dự án SEO">📁+</button>
                        </div>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:42px">#</th>
              <th onclick="setGa4FunnelSort('keyword')" data-tip="Từ khóa khách hàng trực tiếp gõ vào ô tìm kiếm nội bộ trên Website (GA4 searchTerm)">Site Search Term (GA4)${arrow('keyword')}</th>
              <th class="num" onclick="setGa4FunnelSort('siteSearches')" data-tip="Số lượt khách thực hiện tìm kiếm từ khóa này trên web">Site Searches${arrow('siteSearches')}</th>
              <th class="num" onclick="setGa4FunnelSort('siteSearchUsers')" data-tip="Số người dùng riêng biệt đã gõ tìm từ khóa này">Users${arrow('siteSearchUsers')}</th>
              <th class="num" onclick="setGa4FunnelSort('avgMonthlySearches')" data-tip="Lượng tìm kiếm trung bình hàng tháng ngoài thị trường Google Việt Nam (ghép miễn phí từ kho 365 ngày Google Ads)">Search Volume${arrow('avgMonthlySearches')}</th>
              <th class="num" onclick="setGa4FunnelSort('gscPosition')" data-tip="Vị trí trung bình hiện tại của Website cho đúng từ khóa này trên Google Search Console">GSC Pos${arrow('gscPosition')}</th>
              <th class="num" onclick="setGa4FunnelSort('gscClicks')" data-tip="Số lượt nhấp SEO thực tế từ Google Search Console cho từ khóa này">GSC Clicks${arrow('gscClicks')}</th>
              <th class="num" onclick="setGa4FunnelSort('gscImpressions')" data-tip="Số lượt hiển thị trên Google Search Console">GSC Imp.${arrow('gscImpressions')}</th>
              <th data-tip="Trang đích đang nhận hiển thị trên GSC &amp; Thao tác đẩy nhanh 1 chạm">URL GSC &amp; Hành động</th>
            </tr>
          </thead>
          <tbody>
            <tr class="ga4-total-summary-row">
              <td style="color:var(--primary);font-weight:800;">Σ</td>
              <td>
                <div class="ga4-tot-label-main">${orGroups.length > 0 ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng Site Search'}</div>
                <div class="ga4-tot-sub">${fmtNum(total)} từ khóa tìm kiếm nội bộ</div>
              </td>
              <td class="num"><div class="ga4-tot-val" style="color:var(--primary)">${fmtNum(sumSearches)}</div><div class="ga4-tot-sub">Lượt tìm web</div></td>
              <td class="num"><div class="ga4-tot-val">${fmtNum(sumUsers)}</div><div class="ga4-tot-sub">Người tìm</div></td>
              <td class="num"><div class="ga4-tot-val">${sumVol > 0 ? fmtNum(sumVol) : '-'}</div><div class="ga4-tot-sub">Tổng Vol Ads</div></td>
              <td class="num"><div class="ga4-tot-val">—</div><div class="ga4-tot-sub">Thứ hạng</div></td>
              <td class="num"><div class="ga4-tot-val">${fmtNum(sumClicks)}</div><div class="ga4-tot-sub">Lượt nhấp GSC</div></td>
              <td class="num"><div class="ga4-tot-val">${fmtNum(sumImps)}</div><div class="ga4-tot-sub">Hiển thị GSC</div></td>
              <td></td>
            </tr>
            ${trsHtml}
          </tbody>
        </table>
      `;
      renderAnalyticsPagination('ga4FunnelPaginationContainer', total, fn.page, fn.pageSize, 'goToGa4FunnelPage', 'từ khóa');
      return;
    }

    // URL Matrix Mode ('all' | 'money_wins' | 'traffic_leaks' | 'tracking_gaps')
    const allUrls = rep.urlRows || [];
    let rows = allUrls;
    if (fn.lens === 'money_wins') rows = rows.filter((r) => r.flags?.isMoneyQuickWin);
    else if (fn.lens === 'traffic_leaks') rows = rows.filter((r) => r.flags?.isTrafficLeak);
    else if (fn.lens === 'tracking_gaps') rows = rows.filter((r) => r.flags?.isTrackingGap);

    if (orGroups.length > 0) {
      rows = rows.filter((r) => {
        const kwText = (r.topKeywords || []).map((k) => k.keyword).join(' ');
        const hay = stripAccentsQuick(`${r.path} ${r.pageTitle || ''} ${kwText}`);
        return orGroups.some((toks) => toks.every((tok) => hay.includes(tok)));
      });
    }

    const sortKey = fn.sortBy || 'gscClicks';
    const dir = fn.sortDir === 'asc' ? 1 : -1;
    rows = rows.slice().sort((a, b) => {
      if (sortKey === 'path') {
        return String(a.path || '').localeCompare(String(b.path || ''), 'vi') * dir;
      }
      if (sortKey === 'gscPosition') {
        const pa = a.gscPosition > 0 ? Number(a.gscPosition) : 9999;
        const pb = b.gscPosition > 0 ? Number(b.gscPosition) : 9999;
        return (pa - pb) * dir;
      }
      return (Number(a[sortKey] ?? -1) - Number(b[sortKey] ?? -1)) * dir;
    });

    fn.filteredRows = rows;
    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / fn.pageSize));
    if (fn.page > totalPages) fn.page = totalPages;
    if (fn.page < 1) fn.page = 1;
    const offset = (fn.page - 1) * fn.pageSize;
    const pageRows = rows.slice(offset, offset + fn.pageSize);

    if (countEl) {
      countEl.textContent =
        total < allUrls.length ? `${fmtNum(total)} / ${fmtNum(allUrls.length)} URL` : `${fmtNum(total)} URL`;
    }

    const isFilteredNow = fn.lens !== 'all' || orGroups.length > 0;
    const baseTot = rep.totals || {};
    let agg = baseTot;
    if (isFilteredNow) {
      const sumClk = rows.reduce((s, r) => s + Number(r.gscClicks || 0), 0);
      const sumImp = rows.reduce((s, r) => s + Number(r.gscImpressions || 0), 0);
      const wPos = rows.reduce((s, r) => s + Number(r.gscPosition || 0) * Number(r.gscImpressions || 0), 0);
      const sumSess = rows.reduce((s, r) => s + Number(r.ga4Sessions || 0), 0);
      const wEr = rows.reduce((s, r) => s + Number(r.engagementRate || 0) * Number(r.ga4Sessions || 0), 0);
      const wDur = rows.reduce((s, r) => s + Number(r.avgEngagementSec || 0) * Number(r.ga4Sessions || 0), 0);
      const sumConv = roundSummary1(rows.reduce((s, r) => s + Number(r.conversions || 0), 0));
      const sumRev = roundSummary2(rows.reduce((s, r) => s + Number(r.revenue || 0), 0));
      agg = {
        gscAvgPosition: sumImp > 0 ? roundSummary1(wPos / sumImp) : 0,
        gscImpressions: sumImp,
        gscClicks: sumClk,
        gscCtr: sumImp > 0 ? roundSummary2((sumClk / sumImp) * 100) : 0,
        ga4Sessions: sumSess,
        clickToSessionPct: sumClk > 0 ? roundSummary1((sumSess / sumClk) * 100) : null,
        engagementRate: sumSess > 0 ? roundSummary1(wEr / sumSess) : 0,
        avgEngagementSec: sumSess > 0 ? Math.round(wDur / sumSess) : 0,
        conversions: sumConv,
        convRate: sumSess > 0 ? roundSummary2((sumConv / sumSess) * 100) : 0,
        revenue: sumRev,
      };
    }

    const hasRev = Boolean(rep.hasAnyRevenue);
    const showInf = Boolean(state.showInferred);
    const arrow = (k) => (sortKey === k ? (fn.sortDir === 'desc' ? ' ↓' : ' ↑') : '');
    const colSpanCount = hasRev ? 12 : 11;

    const trsHtml =
      pageRows.length === 0
        ? `<tr><td colspan="${colSpanCount}" style="padding:28px;text-align:center;color:var(--text-muted);">Không có URL nào khớp bộ lọc hiện tại.</td></tr>`
        : pageRows
            .map((r, idx) => {
              const encUrl = encodeURIComponent(r.fullUrl || r.path);
              const er = Number(r.engagementRate || 0);
              const erColor = er >= 60 ? 'var(--ok-text)' : er >= 45 ? 'var(--primary)' : 'var(--err-text)';
              const diagTags = [];
              if (showInf) {
                if (r.flags?.isMoneyQuickWin) {
                  diagTags.push(
                    `<span class="inferred-diag-tag" style="color:var(--ok-text);border-color:rgba(16,185,129,0.45);background:rgba(16,185,129,0.08);" title="[Tự suy] Đã có chuyển đổi / tương tác tốt nhưng hạng GSC còn ở Top 5–22 — Đẩy hạng trang này để tăng đơn nhanh nhất">💎 Dễ ra đơn</span>`
                  );
                }
                if (r.flags?.isTrafficLeak) {
                  diagTags.push(
                    `<span class="inferred-diag-tag is-danger" title="[Tự suy] Đứng Top cao kéo nhiều Clicks nhưng tỷ lệ tương tác thấp / chưa ra chuyển đổi">🩸 Rò rỉ Top cao</span>`
                  );
                }
                if (r.flags?.isTrackingGap) {
                  diagTags.push(
                    `<span class="inferred-diag-tag" title="[Tự suy] Chênh lệch lớn giữa GSC Clicks và GA4 Organic Sessions — kiểm tra thẻ GA4/GTM hoặc redirect">⚠️ Lệch Click/Phiên</span>`
                  );
                }
                if (r.flags?.isContentDecay) {
                  diagTags.push(
                    `<span class="inferred-diag-tag is-danger" title="[Tự suy] Lượng phiên sụt giảm ≥ 20% so với kỳ trước">📉 Suy giảm</span>`
                  );
                }
              }

              const kwPreview = (r.topKeywords || [])
                .slice(0, 3)
                .map((k) => `${k.keyword} (#${k.position})`)
                .join(' • ');

              const matchPctTxt =
                r.clickToSessionPct != null
                  ? `<span style="font-size:11.5px;font-weight:600;color:${r.clickToSessionPct < 50 ? 'var(--warn-text)' : 'var(--text-secondary)'};">${r.clickToSessionPct}%</span>`
                  : '<span style="color:var(--text-muted)">-</span>';

              return `
                <tr>
                  <td style="width:42px;color:var(--text-muted);font-size:12px;">${offset + idx + 1}</td>
                  <td>
                    <div style="display:flex;flex-direction:column;gap:2px;max-width:390px;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <a href="${esc(r.fullUrl || r.path)}" target="_blank" rel="noopener" style="font-weight:650;color:var(--text);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:295px;" title="${esc(r.fullUrl || r.path)}">${esc(r.path)}</a>
                        <button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${encUrl}', this, 'URL')">${ICON_COPY_SVG}</button>
                        ${r.keywordCount > 0 ? `<span class="tag tag-cluster" style="cursor:pointer;font-size:10.5px;" onclick="jumpFromFunnelUrlToGscQueries('${encUrl}')" title="Bấm để mở tức thì danh sách đầy đủ từ khóa của URL này bên Search Console">${fmtNum(r.keywordCount)} kw</span>` : ''}
                        ${diagTags.join('')}
                      </div>
                      ${r.pageTitle ? `<div style="font-size:11.3px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(r.pageTitle)}">${esc(r.pageTitle)}</div>` : ''}
                      ${kwPreview ? `<div style="font-size:10.8px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="Từ khóa kéo traffic chính trên GSC: ${esc(kwPreview)}">🔑 ${esc(kwPreview)}</div>` : ''}
                    </div>
                  </td>
                  <td class="num">${r.gscPosition > 0 ? `<b style="color:${r.gscPosition <= 5 ? 'var(--ok-text)' : r.gscPosition <= 12 ? 'var(--primary)' : 'var(--warn-text)'}">#${r.gscPosition}</b>` : '<span style="color:var(--text-muted)">-</span>'}</td>
                  <td class="num" style="color:var(--text-secondary)">${fmtNum(r.gscImpressions)}</td>
                  <td class="num">
                    <b style="color:var(--primary)">${fmtNum(r.gscClicks)}</b>
                    ${rep.comparePrevious && r.gscClicksDeltaPct != null ? `<div style="margin-top:2px;">${buildDeltaPillHtml(r.gscClicksDelta, r.gscClicksDeltaPct)}</div>` : ''}
                  </td>
                  <td class="num">${r.gscImpressions > 0 ? `${r.gscCtr}%` : '<span style="color:var(--text-muted)">-</span>'}</td>
                  <td class="num">
                    <b style="color:var(--text)">${fmtNum(r.ga4Sessions)}</b>
                    ${rep.comparePrevious && r.ga4SessionsDeltaPct != null ? `<div style="margin-top:2px;">${buildDeltaPillHtml(r.ga4SessionsDelta, r.ga4SessionsDeltaPct)}</div>` : ''}
                  </td>
                  <td class="num">${matchPctTxt}</td>
                  <td class="num">
                    ${
                      r.hasGa4
                        ? `<div class="eng-bar-wrap" style="justify-content:flex-end;">
                            <div class="eng-bar-track"><div class="eng-bar-fill" style="width:${Math.min(100, er)}%;background:${erColor}"></div></div>
                            <b style="color:${erColor};min-width:40px;">${er}%</b>
                          </div>`
                        : '<span style="color:var(--text-muted)">-</span>'
                    }
                  </td>
                  <td class="num" style="color:var(--text-secondary)">${r.hasGa4 ? fmtDurationSec(r.avgEngagementSec) : '-'}</td>
                  <td class="num">
                    <b style="color:${r.conversions > 0 ? 'var(--ok-text)' : 'var(--text-muted)'}">${fmtNum(r.conversions)}</b>
                    ${r.conversions > 0 ? `<div style="font-size:10.5px;color:var(--text-muted);">${r.convRate}%</div>` : ''}
                  </td>
                  ${hasRev ? `<td class="num"><b>${fmtNum(r.revenue)}</b></td>` : ''}
                </tr>
              `;
            })
            .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:42px">#</th>
            <th onclick="setGa4FunnelSort('path')" data-tip="Đường dẫn URL chuẩn hóa ghép trực tiếp giữa Google Search Console (Pages) và Google Analytics 4 (Landing Pages)">URL Trang Đích (GSC ⇄ GA4)${arrow('path')}</th>
            <th class="num" onclick="setGa4FunnelSort('gscPosition')" data-tip="Thứ hạng trung bình của URL này trên Google Search Console">GSC Pos${arrow('gscPosition')}</th>
            <th class="num" onclick="setGa4FunnelSort('gscImpressions')" data-tip="Tổng lượt hiển thị của URL trên kết quả tìm kiếm Google (GSC)">Impressions${arrow('gscImpressions')}</th>
            <th class="num" onclick="setGa4FunnelSort('gscClicks')" data-tip="Tổng lượt nhấp vào URL từ Google Search Console">GSC Clicks${arrow('gscClicks')}</th>
            <th class="num" onclick="setGa4FunnelSort('gscCtr')" data-tip="Tỷ lệ nhấp CTR trên Google Search Console (%)">CTR${arrow('gscCtr')}</th>
            <th class="num" onclick="setGa4FunnelSort('ga4Sessions')" data-tip="Số phiên truy cập Organic Search mở đầu tại URL này trên Google Analytics 4">GA4 Sessions${arrow('ga4Sessions')}</th>
            <th class="num" onclick="setGa4FunnelSort('clickToSessionPct')" data-tip="Tỷ lệ khớp giữa GA4 Organic Sessions và GSC Clicks (%)">Click→Sess${arrow('clickToSessionPct')}</th>
            <th class="num" onclick="setGa4FunnelSort('engagementRate')" data-tip="Tỷ lệ phiên tương tác trên trang đích (ở lại >10s, xem ≥2 trang hoặc chuyển đổi)">Engagement Rate${arrow('engagementRate')}</th>
            <th class="num" onclick="setGa4FunnelSort('avgEngagementSec')" data-tip="Thời gian đọc / tương tác thực tế trung bình mỗi phiên">Avg. Time${arrow('avgEngagementSec')}</th>
            <th class="num" onclick="setGa4FunnelSort('conversions')" data-tip="Số sự kiện quan trọng / chuyển đổi (Key Events) phát sinh từ phiên SEO vào URL này">Key Events${arrow('conversions')}</th>
            ${hasRev ? `<th class="num" onclick="setGa4FunnelSort('revenue')" data-tip="Doanh thu phát sinh trên GA4 từ lưu lượng SEO vào URL này">Revenue${arrow('revenue')}</th>` : ''}
          </tr>
        </thead>
        <tbody>
          <tr class="ga4-total-summary-row">
            <td style="color:var(--primary);font-weight:800;">Σ</td>
            <td>
              <div class="ga4-tot-label-main">${isFilteredNow ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng Toàn Phễu'}</div>
              <div class="ga4-tot-sub">${isFilteredNow ? `${fmtNum(total)} / ${fmtNum(allUrls.length)} URL khớp lọc` : `Tổng hợp trực tiếp GSC API × GA4 Organic API`}</div>
            </td>
            <td class="num"><div class="ga4-tot-val" style="color:var(--warn-text)">${agg.gscAvgPosition > 0 ? `#${agg.gscAvgPosition}` : '-'}</div><div class="ga4-tot-sub">Vị trí TB</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtNum(agg.gscImpressions)}</div><div class="ga4-tot-sub">GSC Imp.</div></td>
            <td class="num"><div class="ga4-tot-val" style="color:var(--primary)">${fmtNum(agg.gscClicks)}</div><div class="ga4-tot-sub">GSC Clicks</div></td>
            <td class="num"><div class="ga4-tot-val">${agg.gscCtr}%</div><div class="ga4-tot-sub">CTR TB</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtNum(agg.ga4Sessions)}</div><div class="ga4-tot-sub">GA4 Sessions</div></td>
            <td class="num"><div class="ga4-tot-val">${agg.clickToSessionPct != null ? `${agg.clickToSessionPct}%` : '-'}</div><div class="ga4-tot-sub">Tỷ lệ khớp</div></td>
            <td class="num"><div class="ga4-tot-val">${agg.engagementRate}%</div><div class="ga4-tot-sub">Tương tác TB</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtDurationSec(agg.avgEngagementSec)}</div><div class="ga4-tot-sub">Thời gian TB</div></td>
            <td class="num"><div class="ga4-tot-val" style="color:var(--ok-text)">${fmtNum(agg.conversions)}</div><div class="ga4-tot-sub">${agg.convRate}% CVR</div></td>
            ${hasRev ? `<td class="num"><div class="ga4-tot-val">${fmtNum(agg.revenue)}</div><div class="ga4-tot-sub">Doanh thu</div></td>` : ''}
          </tr>
          ${trsHtml}
        </tbody>
      </table>
    `;
    renderAnalyticsPagination('ga4FunnelPaginationContainer', total, fn.page, fn.pageSize, 'goToGa4FunnelPage', 'URL');
  }

  function normalizePathForUi(rawUrl = '') {
    try {
      const u = new URL(rawUrl);
      return decodeURIComponent(u.pathname + (u.search || ''));
    } catch {
      return rawUrl;
    }
  }

  function renderFullFunnelAiAuditCard() {
    const card = document.getElementById('ga4FunnelAiAuditCard');
    const bodyEl = document.getElementById('ga4FunnelAiAuditBody');
    const modelBadge = document.getElementById('lblFunnelAiModelBadge');
    const timeHint = document.getElementById('lblFunnelAiTimeHint');
    const toggleBtn = document.getElementById('btnToggleFunnelAiAudit');
    const toggleLbl = document.getElementById('lblToggleFunnelAiAudit');
    if (!card || !bodyEl) return;

    const audit = ga4State.funnel.aiAudit;
    if (!audit?.markdown) {
      card.style.display = 'none';
      return;
    }

    card.style.display = 'flex';
    card.classList.toggle('is-collapsed', Boolean(ga4State.funnel.aiAuditCollapsed));
    if (toggleBtn) toggleBtn.classList.toggle('is-collapsed', Boolean(ga4State.funnel.aiAuditCollapsed));
    if (toggleLbl) toggleLbl.textContent = ga4State.funnel.aiAuditCollapsed ? 'Mở kiểm toán' : 'Thu gọn';
    if (modelBadge) {
      modelBadge.textContent = audit.fallbackFrom
        ? `${audit.modelUsed} (dự phòng ${audit.fallbackFrom})`
        : audit.modelUsed || 'gemini-4-hydrogen';
    }
    if (timeHint) {
      timeHint.textContent = `${fmtSnapshotTimestampVi(audit.generatedAt)}${audit.fromCache ? ' • Từ bộ đệm' : ''}`;
    }
    bodyEl.innerHTML = renderFallbackMarkdownHtml(audit.markdown);
  }

  function toggleFunnelAiAuditCollapse(event) {
    event?.stopPropagation();
    ga4State.funnel.aiAuditCollapsed = !ga4State.funnel.aiAuditCollapsed;
    renderFullFunnelAiAuditCard();
  }

  function onFunnelAiAuditHeadClick(event) {
    if (!ga4State.funnel.aiAuditCollapsed) return;
    if (event?.target?.closest?.('button')) return;
    ga4State.funnel.aiAuditCollapsed = false;
    renderFullFunnelAiAuditCard();
  }

  async function copyFunnelAiAuditMarkdown(event) {
    event?.stopPropagation();
    const md = ga4State.funnel.aiAudit?.markdown || '';
    if (!md) return;
    await copyTextToClipboard(md);
    showToast('📋 Đã sao chép Bản Kiểm Toán Tăng Trưởng Tuần vào Clipboard!', 'success');
  }

  async function runFunnelWeeklyAiAuditUi(forceBypassCache = false) {
    if (!state.providers?.gemini?.configured) {
      showToast('Vui lòng thêm khóa GEMINI_API_KEY trong Cài đặt → Tab Gemini AI trước khi chạy Kiểm toán!', 'error');
      window.openSettingsModal?.('gemini');
      return;
    }
    const { accountId, propertyId } = getActiveGa4PropPair();
    if (!propertyId) {
      showToast('Hãy chọn GA4 Property trước khi chạy AI Kiểm Toán Tuần.', 'error');
      return;
    }

    const daysVal = document.getElementById('selGa4Days')?.value || '28';
    const isCustom = daysVal === 'custom';
    const startDate = isCustom ? document.getElementById('inpGa4StartDate')?.value || '' : '';
    const endDate = isCustom ? document.getElementById('inpGa4EndDate')?.value || '' : '';
    const gscSiteCombo = ga4State.funnel.gscSiteCombo || ga4State.linkedGscCombo || '';

    const btn = document.getElementById('btnRunFunnelAiAudit');
    const reBtn = document.getElementById('btnRerunFunnelAiAudit');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Gemini đang kiểm toán phễu...';
    }
    if (reBtn) reBtn.disabled = true;

    try {
      const res = await apiFetch('/api/ga4/full-funnel/ai-audit', {
        method: 'POST',
        body: {
          accountId,
          propertyId,
          gscSiteCombo,
          preset: daysVal,
          days: /^\d+$/.test(daysVal) ? Number(daysVal) : 28,
          startDate,
          endDate,
          bypassCache: Boolean(forceBypassCache),
        },
      });
      if (res.geminiPool) state.geminiPool = res.geminiPool;
      if (res.providers) updateProviderBadges(res.providers);

      ga4State.funnel.aiAudit = res.audit;
      ga4State.funnel.aiAuditCollapsed = false;
      renderFullFunnelAiAuditCard();
      showToast(
        res.audit?.fromCache
          ? '⚡ Đã mở lại Bản Kiểm Toán Tuần từ bộ đệm nhanh (bấm "↻ Phân tích lại" nếu muốn tạo mới)!'
          : `✦ Hoàn tất Bản Kiểm Toán Tăng Trưởng Tuần (${res.audit?.modelUsed || 'Gemini AI'})!`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
      if (reBtn) reBtn.disabled = false;
    }
  }

  function buildGa4FullFunnelRows2D() {
    const fn = ga4State.funnel;
    const rep = fn.report;
    if (!rep) return { rows2D: [], label: 'Toan Pheu GSC x GA4' };

    if (fn.lens === 'site_search') {
      const rows = fn.filteredRows || rep.siteSearchRadar || [];
      const headers = [
        '#',
        'Site Search Term (GA4)',
        'Site Searches',
        'Search Users',
        'Google Ads Search Volume',
        'GSC Position',
        'GSC Clicks',
        'GSC Impressions',
        'Current GSC URL',
      ];
      const data = rows.map((r, idx) => [
        idx + 1,
        r.keyword || '',
        Number(r.siteSearches || 0),
        Number(r.siteSearchUsers || 0),
        r.avgMonthlySearches != null ? Number(r.avgMonthlySearches) : '',
        r.gscPosition != null ? Number(r.gscPosition) : '',
        Number(r.gscClicks || 0),
        Number(r.gscImpressions || 0),
        r.topPage || '',
      ]);
      return { rows2D: [headers, ...data], label: 'Radar Site Search x GSC x Ads' };
    }

    const rows = fn.filteredRows || rep.urlRows || [];
    const hasRev = Boolean(rep.hasAnyRevenue);
    const showInf = Boolean(state.showInferred);
    const headers = [
      '#',
      'URL Path (GSC x GA4)',
      'Page Title',
      'GSC Position',
      'GSC Impressions',
      'GSC Clicks',
      'GSC CTR (%)',
      'GA4 Organic Sessions',
      'Click-to-Session (%)',
      'Engagement Rate (%)',
      'Avg. Engagement Time (sec)',
      'Key Events',
      'Session Key Event Rate (%)',
      ...(hasRev ? ['Total Revenue'] : []),
      'Top GSC Queries',
      ...(showInf ? ['[Tu suy] Chan doan Pheu'] : []),
    ];

    const tot = rep.totals || {};
    const totRow = [
      '',
      fn.lens === 'all' && !fn.quickSearch.trim() ? 'Tổng cộng Toàn Phễu' : 'Tổng cộng (Toàn site)',
      '',
      Number(tot.gscAvgPosition || 0),
      Number(tot.gscImpressions || 0),
      Number(tot.gscClicks || 0),
      Number(tot.gscCtr || 0),
      Number(tot.ga4Sessions || 0),
      tot.clickToSessionPct != null ? Number(tot.clickToSessionPct) : '',
      Number(tot.engagementRate || 0),
      Number(tot.avgEngagementSec || 0),
      Number(tot.conversions || 0),
      Number(tot.convRate || 0),
      ...(hasRev ? [Number(tot.revenue || 0)] : []),
      '',
      ...(showInf ? [''] : []),
    ];

    const dataRows = rows.map((r, idx) => {
      const topKw = (r.topKeywords || []).map((k) => `${k.keyword} (${k.clicks} click • #${k.position})`).join(', ');
      const diag = [];
      if (r.flags?.isMoneyQuickWin) diag.push('Dễ ra đơn • Hạng 5-20');
      if (r.flags?.isTrafficLeak) diag.push('Top 1-5 bị Rò rỉ');
      if (r.flags?.isTrackingGap) diag.push('Lệch Click vs Phiên');
      if (r.flags?.isContentDecay) diag.push('Content Decay');
      return [
        idx + 1,
        r.path || '/',
        r.pageTitle || '',
        r.gscPosition ? Number(r.gscPosition) : '',
        Number(r.gscImpressions || 0),
        Number(r.gscClicks || 0),
        Number(r.gscCtr || 0),
        Number(r.ga4Sessions || 0),
        r.clickToSessionPct != null ? Number(r.clickToSessionPct) : '',
        Number(r.engagementRate || 0),
        Number(r.avgEngagementSec || 0),
        Number(r.conversions || 0),
        Number(r.convRate || 0),
        ...(hasRev ? [Number(r.revenue || 0)] : []),
        topKw,
        ...(showInf ? [diag.join(' | ')] : []),
      ];
    });

    return { rows2D: [headers, totRow, ...dataRows], label: 'Toan Pheu URL GSC x GA4' };
  }

  async function copyGa4FullFunnelForGoogleSheets() {
    if (ga4State.funnel.lens === 'url_list') {
      await copyUrlListForGoogleSheets('full_funnel');
      return;
    }
    const { rows2D, label } = buildGa4FullFunnelRows2D();
    if (rows2D.length <= 1) {
      showToast('Hãy bấm "🔗 Tải & Phân tích Toàn Phễu" trước khi sao chép sang Google Sheets.', 'error');
      return;
    }
    await (copyRows2DForGoogleSheets
      ? copyRows2DForGoogleSheets(rows2D)
      : copyTextToClipboard(rows2D.map((r) => r.join('\t')).join('\r\n')));
    showToast(`📋 Đã copy bảng "${label}" — Sang Google Sheets bấm Ctrl + V để dán ngay!`, 'success');
  }

  async function exportGa4FullFunnelExcel() {
    if (ga4State.funnel.lens === 'url_list') {
      await exportUrlListExcel('full_funnel');
      return;
    }
    const fn = ga4State.funnel;
    const rep = fn.report;
    if (!rep) {
      showToast('Chưa có dữ liệu Toàn Phễu GSC × GA4 để xuất Excel.', 'error');
      return;
    }
    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `Full-Funnel-GSC-GA4-${buildAsciiFileSlug(rep.gscCleanDomain || rep.propertyName || 'site')}-${dateTag}.xlsx`;
    const urlRowsToExp = fn.lens !== 'site_search' ? fn.filteredRows || rep.urlRows || [] : rep.urlRows || [];
    const radarToExp = fn.lens === 'site_search' ? fn.filteredRows || rep.siteSearchRadar || [] : rep.siteSearchRadar || [];

    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: 'ga4_full_funnel',
        showInferred: Boolean(state.showInferred),
        totals: rep.totals,
        hasAnyRevenue: Boolean(rep.hasAnyRevenue),
        urlRows: urlRowsToExp,
        siteSearchRadar: radarToExp,
      }),
    });
    if (!resp.ok) throw new Error(`Lỗi xuất Excel Toàn Phễu (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('Đã xuất báo cáo Toàn Phễu GSC × GA4 (2 Sheet dữ liệu thô .xlsx)!', 'success');
  }

  function exportGa4FullFunnelCsv() {
    if (ga4State.funnel.lens === 'url_list') {
      exportUrlListCsv('full_funnel');
      return;
    }
    const { rows2D, label } = buildGa4FullFunnelRows2D();
    if (rows2D.length <= 1) {
      showToast('Chưa có dữ liệu Toàn Phễu để xuất CSV.', 'error');
      return;
    }
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = rows2D.map((row) => row.map(escCsv).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${buildAsciiFileSlug(label)}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast(`Đã xuất bảng "${label}" ra file CSV thuần!`, 'success');
  }

  // ==========================================================================
  // 8. LONG-TERM ANALYTICS SNAPSHOTS ARCHIVE & CROSS-PERIOD COMPARISON
  // ==========================================================================

  function hydrateAnalyticsSnapshotsFromBootstrap(list) {
    if (Array.isArray(list)) {
      snapshotState.list = list;
      snapshotState.loaded = true;
      syncSnapshotCountBadges();
    }
  }

  async function ensureAnalyticsSnapshotsLoaded(force = false) {
    if (snapshotState.loaded && !force) return;
    try {
      const res = await apiFetch('/api/analytics/snapshots');
      if (Array.isArray(res.snapshots)) {
        snapshotState.list = res.snapshots;
        state.analyticsSnapshots = res.snapshots;
        snapshotState.loaded = true;
        syncSnapshotCountBadges();
      }
    } catch {
      // ignore background fetch error
    }
  }

  function syncSnapshotCountBadges() {
    const list = snapshotState.list || [];
    const gscCnt = list.filter((s) => s.service === 'gsc' || s.service === 'full_funnel').length;
    const ga4Cnt = list.filter((s) => s.service === 'ga4' || s.service === 'full_funnel').length;
    const gscEl = document.getElementById('lblGscSnapCount');
    const ga4El = document.getElementById('lblGa4SnapCount');
    if (gscEl) gscEl.textContent = String(gscCnt || list.length);
    if (ga4El) ga4El.textContent = String(ga4Cnt || list.length);
  }

  function buildSuggestedPeriodLabel(ranges) {
    if (!ranges?.startDate || !ranges?.endDate) {
      return `Snapshot ${new Date().toISOString().slice(0, 10)}`;
    }
    const [sy, sm, sd] = ranges.startDate.split('-').map(Number);
    const [ey, em, ed] = ranges.endDate.split('-').map(Number);
    if (sy === ey && sm === em && sd === 1 && ed >= 28) {
      return `Chốt KPI Tháng ${sm}/${sy} (${fmtShortDateVi(ranges.startDate)} → ${fmtShortDateVi(ranges.endDate)})`;
    }
    return `Kỳ ${fmtFullDateVi(ranges.startDate)} → ${fmtFullDateVi(ranges.endDate)} (${ranges.durationDays || ''}N)`;
  }

  async function saveCurrentAnalyticsSnapshotUi(serviceHint = 'gsc') {
    const svc =
      serviceHint === 'auto_ga4'
        ? ga4State.mainTab === 'full_funnel'
          ? 'full_funnel'
          : 'ga4'
        : serviceHint;

    let rep = null;
    let resourceId = '';
    let resourceLabel = '';
    let meta = {};

    if (svc === 'gsc') {
      rep = gscState.report;
      if (!rep) {
        showToast('Hãy bấm "🚀 Tải & Phân tích GSC" trước khi lưu Snapshot.', 'error');
        return;
      }
      resourceId = rep.siteUrl || 'gsc_site';
      resourceLabel = rep.cleanDomain || rep.siteUrl || 'GSC Website';
      const cur = rep.totals?.current || {};
      meta = {
        clicks: Number(cur.clicks || 0),
        impressions: Number(cur.impressions || 0),
        ctr: Number(cur.ctr || 0),
        avgPosition: Number(cur.avgPosition || 0),
        queryCount: (rep.queries || []).length,
        pageCount: (rep.pages || []).length,
      };
    } else if (svc === 'full_funnel') {
      rep = ga4State.funnel.report;
      if (!rep) {
        showToast('Hãy bấm "🔗 Tải & Phân tích Toàn Phễu" trước khi lưu Snapshot.', 'error');
        return;
      }
      resourceId = `${rep.propertyId}||${rep.gscSiteUrl}`;
      resourceLabel = `${rep.gscCleanDomain || rep.gscSiteUrl} ⇄ ${rep.propertyName}`;
      const tot = rep.totals || {};
      meta = {
        gscClicks: Number(tot.gscClicks || 0),
        gscImpressions: Number(tot.gscImpressions || 0),
        gscAvgPosition: Number(tot.gscAvgPosition || 0),
        ga4Sessions: Number(tot.ga4Sessions || 0),
        engagementRate: Number(tot.engagementRate || 0),
        conversions: Number(tot.conversions || 0),
        revenue: Number(tot.revenue || 0),
        urlCount: rep.counts?.totalUrls || (rep.urlRows || []).length,
      };
    } else {
      rep = ga4State.report;
      if (!rep) {
        showToast('Hãy bấm "🚀 Tải & Phân tích GA4" trước khi lưu Snapshot.', 'error');
        return;
      }
      resourceId = String(rep.propertyId || 'ga4_prop');
      resourceLabel = `${rep.propertyName || rep.propertyId} (${rep.channelScope === 'all' ? 'All Channels' : 'Organic'})`;
      const cur = rep.totals?.current || {};
      meta = {
        sessions: Number(cur.sessions || 0),
        totalUsers: Number(cur.totalUsers || 0),
        engagementRate: Number(cur.engagementRate || 0),
        conversions: Number(cur.conversions || 0),
        revenue: Number(cur.revenue || 0),
        channelScope: rep.channelScope || 'organic',
        gscAvgPosition: rep.websiteKpiSummary?.gscAvgPosition?.current ?? null,
      };
    }

    const svcTitle =
      svc === 'gsc' ? 'Search Console (GSC)' : svc === 'full_funnel' ? 'Toàn Phễu GSC × GA4' : 'Google Analytics 4 (GA4)';
    const dialogFn = openQuickInputDialog || window.openQuickInputDialog;
    const values = await dialogFn?.({
      title: `📌 Lưu Snapshot ${svcTitle}`,
      subtitle: 'Dữ liệu được nén nhị phân Brotli lưu vĩnh viễn trong SQLite trên máy — giữ trọn lịch sử nhiều năm vượt giới hạn 16 tháng của Google.',
      confirmText: '📌 Lưu Snapshot Vĩnh viễn',
      fields: [
        {
          key: 'periodLabel',
          label: 'Tên Kỳ / Tháng chốt số liệu',
          value: buildSuggestedPeriodLabel(rep.ranges),
          placeholder: 'VD: Chốt KPI Tháng 11/2026, Trước đợt Update Core T12...',
          required: true,
        },
        {
          key: 'note',
          label: 'Ghi chú chiến dịch (không bắt buộc)',
          value: '',
          placeholder: 'VD: Đã tối ưu 35 trang danh mục Laptop & thêm Internal Link',
          required: false,
        },
      ],
    });
    if (!values?.periodLabel) return;
    if (values.note) meta.note = values.note;

    try {
      const res = await apiFetch('/api/analytics/snapshots', {
        method: 'POST',
        body: {
          service: svc,
          resourceId,
          resourceLabel,
          periodLabel: values.periodLabel,
          startDate: rep.ranges?.startDate || '',
          endDate: rep.ranges?.endDate || '',
          meta,
          payload: rep,
        },
      });
      if (Array.isArray(res.snapshots)) {
        snapshotState.list = res.snapshots;
        state.analyticsSnapshots = res.snapshots;
        snapshotState.loaded = true;
      }
      syncSnapshotCountBadges();
      showToast(`📌 Đã chốt & lưu vĩnh viễn Snapshot "${values.periodLabel}"!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function openAnalyticsSnapshotModal(defaultTab = 'all') {
    await ensureAnalyticsSnapshotsLoaded();
    const mapped =
      defaultTab === 'auto_ga4'
        ? ga4State.mainTab === 'full_funnel'
          ? 'full_funnel'
          : 'ga4'
        : defaultTab || 'all';
    const hasAnyInMapped =
      mapped === 'all' || (snapshotState.list || []).some((s) => s.service === mapped);
    snapshotState.modalTab = hasAnyInMapped ? mapped : 'all';

    const inp = document.getElementById('inpSnapshotSearch');
    if (inp) inp.value = '';
    const wrap = document.getElementById('snapshotModalTableWrap');
    if (wrap) wrap.scrollTop = 0;
    renderSnapshotModalTable();
    document.getElementById('snapshotModal')?.classList.add('open');
    setTimeout(() => inp?.focus(), 40);
  }

  function setSnapshotModalTab(tab) {
    snapshotState.modalTab = tab || 'all';
    const wrap = document.getElementById('snapshotModalTableWrap');
    if (wrap) wrap.scrollTop = 0;
    renderSnapshotModalTable();
  }

  function formatSnapshotPrimaryMetricsHtml(s) {
    const m = s.meta || {};
    if (s.service === 'gsc') {
      return `<b style="color:var(--primary)">${fmtNum(m.clicks || 0)}</b> clicks • ${fmtNum(m.impressions || 0)} imp • <b style="color:var(--warn-text)">#${m.avgPosition || '-'}</b>`;
    }
    if (s.service === 'full_funnel') {
      return `GSC <b style="color:var(--primary)">${fmtNum(m.gscClicks || 0)}</b> clk ⇄ GA4 <b>${fmtNum(m.ga4Sessions || 0)}</b> sess • <b style="color:var(--ok-text)">${fmtNum(m.conversions || 0)}</b> KE`;
    }
    return `<b style="color:var(--primary)">${fmtNum(m.sessions || 0)}</b> sess • ${fmtNum(m.totalUsers || 0)} users • ER ${m.engagementRate ?? 0}% • <b style="color:var(--ok-text)">${fmtNum(m.conversions || 0)}</b> KE`;
  }

  function renderSnapshotModalTable() {
    const wrap = document.getElementById('snapshotModalTableWrap');
    const hintEl = document.getElementById('snapshotFilterCountHint');
    if (!wrap) return;

    const allList = snapshotState.list || [];
    const gscCount = allList.filter((s) => s.service === 'gsc').length;
    const ga4Count = allList.filter((s) => s.service === 'ga4').length;
    const funCount = allList.filter((s) => s.service === 'full_funnel').length;

    document.querySelectorAll('#snapshotModalTabs .tab-btn').forEach((btn) => {
      const t = btn.dataset.stab;
      btn.classList.toggle('active', t === snapshotState.modalTab);
      if (t === 'all') btn.textContent = `Tất cả (${fmtNum(allList.length)})`;
      else if (t === 'gsc') btn.textContent = `Search Console (${fmtNum(gscCount)})`;
      else if (t === 'ga4') btn.textContent = `Analytics 4 (${fmtNum(ga4Count)})`;
      else if (t === 'full_funnel') btn.textContent = `Toàn Phễu GSC × GA4 (${fmtNum(funCount)})`;
    });

    const q = stripAccentsQuick(document.getElementById('inpSnapshotSearch')?.value || '').trim();
    const filtered = allList.filter((s) => {
      if (snapshotState.modalTab !== 'all' && s.service !== snapshotState.modalTab) return false;
      if (q) {
        const hay = stripAccentsQuick(
          `${s.periodLabel || ''} ${s.resourceLabel || ''} ${s.startDate || ''} ${s.endDate || ''} ${s.meta?.note || ''}`
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (hintEl) {
      hintEl.textContent = `${fmtNum(filtered.length)} bản lưu Snapshot`;
    }

    const colGroupHtml = `
      <colgroup>
        <col style="width:28%" />
        <col style="width:12%" />
        <col style="width:19%" />
        <col style="width:21%" />
        <col style="width:130px" />
        <col style="width:165px" />
      </colgroup>
    `;
    const theadHtml = `
      <thead>
        <tr>
          <th>Kỳ / Tên bản lưu Snapshot</th>
          <th>Nguồn</th>
          <th>Website / Property</th>
          <th>Chỉ số chốt kỳ</th>
          <th>Thời gian lưu</th>
          <th style="text-align:right">Thao tác</th>
        </tr>
      </thead>
    `;

    if (filtered.length === 0) {
      wrap.innerHTML = `
        <table class="history-list-table">
          ${colGroupHtml}
          ${theadHtml}
          <tbody>
            <tr style="cursor:default;background:transparent;">
              <td colspan="6" style="padding:115px 16px;text-align:center;color:var(--text-muted);font-size:13px;border-bottom:none;white-space:normal;">
                ${
                  allList.length === 0
                    ? 'Chưa có bản Snapshot nào được lưu. Khi phân tích GSC, GA4 hoặc Toàn Phễu, hãy bấm nút <b>📌 Lưu Snapshot</b> để cất giữ vĩnh viễn số liệu từng tháng/quý!'
                    : 'Không tìm thấy bản Snapshot nào khớp với bộ lọc hiện tại.'
                }
              </td>
            </tr>
          </tbody>
        </table>
      `;
      return;
    }

    const rowsHtml = filtered
      .slice(0, 300)
      .map((s) => {
        const svcBadge =
          s.service === 'gsc'
            ? '<span class="prov-badge prov-raw">GSC</span>'
            : s.service === 'full_funnel'
              ? '<span class="prov-badge prov-ai">GSC × GA4</span>'
              : '<span class="context-mode-pill" style="font-size:10.5px;">GA4</span>';

        const isRestored = snapshotState.restoredByService[s.service]?.id === s.id;
        const isCompared = snapshotState.compareByService[s.service]?.id === s.id;
        const statusTag = isRestored
          ? '<span class="status-pop-badge on" style="margin-left:5px;font-size:10px;">Đang mở</span>'
          : isCompared
            ? '<span class="status-pop-badge warn" style="margin-left:5px;font-size:10px;">Đang đối chiếu</span>'
            : '';

        return `
          <tr class="${isRestored ? 'active-hist-row' : ''}" onclick="restoreAnalyticsSnapshotUi('${esc(s.id)}')" title="Bấm để mở lại ngay bản Snapshot này (0ms • 0 tốn API)">
            <td>
              <div style="font-weight:650;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(s.periodLabel)}">
                ${esc(s.periodLabel)}${statusTag}
              </div>
              <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                ${s.startDate && s.endDate ? `${fmtFullDateVi(s.startDate)} → ${fmtFullDateVi(s.endDate)}` : ''}${s.meta?.note ? ` • ${esc(s.meta.note)}` : ''}
              </div>
            </td>
            <td>${svcBadge}</td>
            <td style="font-size:12px;color:var(--text-secondary);" title="${esc(s.resourceLabel)}">${esc(s.resourceLabel)}</td>
            <td style="font-size:11.8px;">${formatSnapshotPrimaryMetricsHtml(s)}</td>
            <td style="font-size:11.5px;color:var(--text-muted);white-space:nowrap;">${esc(fmtSnapshotTimestampVi(s.createdAt))}</td>
            <td style="text-align:right;white-space:nowrap;">
              <button type="button" class="mini-icon-btn" style="color:var(--pt-cat-text);margin-right:3px;" onclick="event.stopPropagation();restoreAnalyticsSnapshotUi('${esc(s.id)}')" title="Khôi phục nguyên bản bảng báo cáo kỳ này (0 tốn API)">Mở lại</button>
              <button type="button" class="mini-icon-btn" style="color:var(--ok-text);margin-right:3px;" onclick="event.stopPropagation();compareWithAnalyticsSnapshotUi('${esc(s.id)}')" title="Đối chiếu chéo kỳ đang xem trên màn hình với bản lưu Snapshot này">⇄</button>
              <button type="button" class="mini-icon-btn" style="margin-right:3px;" onclick="renameAnalyticsSnapshotUi(event, '${esc(s.id)}')" title="Đổi tên bản lưu Snapshot">✎</button>
              <button type="button" class="mini-icon-btn" style="color:var(--err-text);" onclick="deleteAnalyticsSnapshotUi(event, '${esc(s.id)}')" title="Xóa bản lưu này">×</button>
            </td>
          </tr>
        `;
      })
      .join('');

    wrap.innerHTML = `
      <table class="history-list-table">
        ${colGroupHtml}
        ${theadHtml}
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  async function restoreAnalyticsSnapshotUi(snapId) {
    try {
      const res = await apiFetch(`/api/analytics/snapshots/${encodeURIComponent(snapId)}`);
      const snap = res.snapshot;
      if (!snap?.payload) {
        throw new Error('Bản lưu Snapshot này không có dữ liệu chi tiết.');
      }
      window.closeModal?.('snapshotModal');

      if (snap.service === 'gsc') {
        gscState.report = snap.payload;
        gscState.selectedQueries.clear();
        gscState.page = 1;
        gscState.pageUrlFilter = '';
        snapshotState.restoredByService.gsc = snap;
        if (state.workspaceMode !== 'gsc') {
          await enterGscWorkspace();
        } else {
          renderGscEverything();
        }
      } else if (snap.service === 'full_funnel') {
        ga4State.funnel.report = snap.payload;
        ga4State.funnel.page = 1;
        snapshotState.restoredByService.full_funnel = snap;
        if (state.workspaceMode !== 'full_funnel') {
          await enterFullFunnelWorkspace();
        } else {
          renderGa4Everything();
        }
      } else {
        ga4State.report = snap.payload;
        ga4State.selectedTerms.clear();
        ga4State.page = 1;
        snapshotState.restoredByService.ga4 = snap;
        if (state.workspaceMode !== 'ga4') {
          await enterGa4StandardWorkspace();
        } else {
          renderGa4Everything();
        }
      }
      showToast(`🕒 Đã khôi phục Snapshot "${snap.periodLabel}" (0ms • 0 tốn API)!`, 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function compareWithAnalyticsSnapshotUi(snapId) {
    try {
      const res = await apiFetch(`/api/analytics/snapshots/${encodeURIComponent(snapId)}`);
      const snap = res.snapshot;
      if (!snap?.payload) throw new Error('Không đọc được dữ liệu Snapshot để đối chiếu.');

      if (snap.service === 'gsc' && !gscState.report) {
        showToast('Hãy tải một báo cáo GSC trên màn hình trước, sau đó bấm ⇄ để đối chiếu với Snapshot này.', 'info');
        return;
      }
      if (snap.service === 'ga4' && !ga4State.report) {
        showToast('Hãy tải một báo cáo GA4 Chuẩn trên màn hình trước, sau đó bấm ⇄ để đối chiếu với Snapshot này.', 'info');
        return;
      }
      if (snap.service === 'full_funnel' && !ga4State.funnel.report) {
        showToast('Hãy tải báo cáo Toàn Phễu GSC × GA4 trước, sau đó bấm ⇄ để đối chiếu với Snapshot này.', 'info');
        return;
      }

      snapshotState.compareByService[snap.service] = snap;
      window.closeModal?.('snapshotModal');

      if (snap.service === 'gsc') {
        if (state.workspaceMode !== 'gsc') await enterGscWorkspace();
        else renderGscEverything();
      } else if (snap.service === 'full_funnel') {
        if (state.workspaceMode !== 'full_funnel') await enterFullFunnelWorkspace();
        else renderGa4Everything();
      } else {
        if (state.workspaceMode !== 'ga4') await enterGa4StandardWorkspace();
        else renderGa4Everything();
      }
      showToast(`⇄ Đang đối chiếu kỳ hiện tại với Snapshot "${snap.periodLabel}"!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function clearAnalyticsSnapshotBanner(service) {
    if (service === 'gsc') {
      snapshotState.compareByService.gsc = null;
      snapshotState.restoredByService.gsc = null;
      renderSnapshotActiveBanner('gsc');
    } else {
      snapshotState.compareByService.ga4 = null;
      snapshotState.compareByService.full_funnel = null;
      snapshotState.restoredByService.ga4 = null;
      snapshotState.restoredByService.full_funnel = null;
      renderSnapshotActiveBanner(ga4State.mainTab === 'full_funnel' ? 'full_funnel' : 'ga4');
    }
  }

  function calcPctDiff(cur, base) {
    const c = Number(cur || 0);
    const b = Number(base || 0);
    if (b === 0) return c > 0 ? 100 : 0;
    return roundSummary1(((c - b) / b) * 100);
  }

  function renderSnapshotActiveBanner(service) {
    const bannerEl =
      service === 'gsc'
        ? document.getElementById('gscSnapshotBanner')
        : document.getElementById('ga4SnapshotBanner');
    if (!bannerEl) return;

    if (service === 'none') {
      bannerEl.style.display = 'none';
      return;
    }

    const cmpSnap = snapshotState.compareByService[service];
    const resSnap = snapshotState.restoredByService[service];

    if (!cmpSnap && !resSnap) {
      bannerEl.style.display = 'none';
      bannerEl.innerHTML = '';
      return;
    }

    const parts = [];
    if (resSnap) {
      parts.push(`
        <div class="snap-banner-row">
          <div>
            <span class="status-pop-badge on" style="margin-right:6px;">📌 Bản lưu Snapshot</span>
            Đang xem nguyên bản: <b>${esc(resSnap.periodLabel)}</b> (${esc(resSnap.resourceLabel)}) • Chốt lúc ${esc(fmtSnapshotTimestampVi(resSnap.createdAt))}
          </div>
          <button type="button" class="btn-sm btn-secondary" onclick="${
            service === 'gsc'
              ? 'runGscAnalysis()'
              : service === 'full_funnel'
                ? 'runFullFunnelAnalysis(true)'
                : 'runGa4Analysis()'
          }">↻ Quay về Tải Live API</button>
        </div>
      `);
    }

    if (cmpSnap) {
      let diffHtml = '';
      if (service === 'gsc' && gscState.report) {
        const cur = gscState.report.totals?.current || {};
        const old = cmpSnap.payload?.totals?.current || {};
        const clkD = Number(cur.clicks || 0) - Number(old.clicks || 0);
        const impD = Number(cur.impressions || 0) - Number(old.impressions || 0);
        const ctrD = roundSummary2(Number(cur.ctr || 0) - Number(old.ctr || 0));
        const posD = roundSummary1(Number(old.avgPosition || 0) - Number(cur.avgPosition || 0));
        diffHtml = `
          <div class="snap-cmp-metrics">
            <span>Clicks: <b>${fmtNum(cur.clicks)}</b> vs ${fmtNum(old.clicks)} ${buildDeltaPillHtml(clkD, calcPctDiff(cur.clicks, old.clicks))}</span>
            <span>Impressions: <b>${fmtNum(cur.impressions)}</b> vs ${fmtNum(old.impressions)} ${buildDeltaPillHtml(impD, calcPctDiff(cur.impressions, old.impressions))}</span>
            <span>CTR: <b>${cur.ctr}%</b> vs ${old.ctr}% ${buildDeltaPillHtml(ctrD, null, false, '%')}</span>
            <span>Avg Pos: <b>#${cur.avgPosition}</b> vs #${old.avgPosition} ${buildDeltaPillHtml(posD, null, true)}</span>
          </div>
        `;
      } else if (service === 'full_funnel' && ga4State.funnel.report) {
        const cur = ga4State.funnel.report.totals || {};
        const old = cmpSnap.payload?.totals || {};
        const clkD = Number(cur.gscClicks || 0) - Number(old.gscClicks || 0);
        const sesD = Number(cur.ga4Sessions || 0) - Number(old.ga4Sessions || 0);
        const erD = roundSummary1(Number(cur.engagementRate || 0) - Number(old.engagementRate || 0));
        const cvD = roundSummary1(Number(cur.conversions || 0) - Number(old.conversions || 0));
        diffHtml = `
          <div class="snap-cmp-metrics">
            <span>GSC Clicks: <b>${fmtNum(cur.gscClicks)}</b> vs ${fmtNum(old.gscClicks)} ${buildDeltaPillHtml(clkD, calcPctDiff(cur.gscClicks, old.gscClicks))}</span>
            <span>GA4 Sessions: <b>${fmtNum(cur.ga4Sessions)}</b> vs ${fmtNum(old.ga4Sessions)} ${buildDeltaPillHtml(sesD, calcPctDiff(cur.ga4Sessions, old.ga4Sessions))}</span>
            <span>Engagement: <b>${cur.engagementRate}%</b> vs ${old.engagementRate}% ${buildDeltaPillHtml(erD, null, false, '%')}</span>
            <span>Key Events: <b>${fmtNum(cur.conversions)}</b> vs ${fmtNum(old.conversions)} ${buildDeltaPillHtml(cvD, calcPctDiff(cur.conversions, old.conversions))}</span>
          </div>
        `;
      } else if (service === 'ga4' && ga4State.report) {
        const cur = ga4State.report.totals?.current || {};
        const old = cmpSnap.payload?.totals?.current || {};
        const sesD = Number(cur.sessions || 0) - Number(old.sessions || 0);
        const usrD = Number(cur.totalUsers || 0) - Number(old.totalUsers || 0);
        const erD = roundSummary1(Number(cur.engagementRate || 0) - Number(old.engagementRate || 0));
        const cvD = roundSummary1(Number(cur.conversions || 0) - Number(old.conversions || 0));
        diffHtml = `
          <div class="snap-cmp-metrics">
            <span>Sessions: <b>${fmtNum(cur.sessions)}</b> vs ${fmtNum(old.sessions)} ${buildDeltaPillHtml(sesD, calcPctDiff(cur.sessions, old.sessions))}</span>
            <span>Total Users: <b>${fmtNum(cur.totalUsers)}</b> vs ${fmtNum(old.totalUsers)} ${buildDeltaPillHtml(usrD, calcPctDiff(cur.totalUsers, old.totalUsers))}</span>
            <span>Engagement Rate: <b>${cur.engagementRate}%</b> vs ${old.engagementRate}% ${buildDeltaPillHtml(erD, null, false, '%')}</span>
            <span>Key Events: <b>${fmtNum(cur.conversions)}</b> vs ${fmtNum(old.conversions)} ${buildDeltaPillHtml(cvD, calcPctDiff(cur.conversions, old.conversions))}</span>
          </div>
        `;
      }

      parts.push(`
        <div class="snap-banner-row is-compare">
          <div style="display:flex;flex-direction:column;gap:5px;min-width:0;flex:1;">
            <div>
              <span class="status-pop-badge warn" style="margin-right:6px;">⇄ Đối chiếu Chéo Kỳ</span>
              Đang so sánh kỳ hiện tại với mốc lịch sử: <b>${esc(cmpSnap.periodLabel)}</b> (${fmtFullDateVi(cmpSnap.startDate)} → ${fmtFullDateVi(cmpSnap.endDate)})
            </div>
            ${diffHtml}
          </div>
          <button type="button" class="btn-sm btn-secondary" onclick="clearAnalyticsSnapshotBanner('${esc(service)}')">✕ Đóng đối chiếu</button>
        </div>
      `);
    }

    bannerEl.style.display = 'flex';
    bannerEl.innerHTML = parts.join('');
  }

  async function renameAnalyticsSnapshotUi(event, snapId) {
    event?.stopPropagation();
    const hit = (snapshotState.list || []).find((s) => s.id === snapId);
    if (!hit) return;
    const dialogFn = openQuickInputDialog || window.openQuickInputDialog;
    const values = await dialogFn?.({
      title: '✎ Đổi tên Bản lưu Snapshot',
      confirmText: 'Lưu tên mới',
      fields: [
        {
          key: 'periodLabel',
          label: 'Tên Kỳ / Tháng Snapshot',
          value: hit.periodLabel,
          required: true,
        },
      ],
    });
    if (!values?.periodLabel) return;
    try {
      const res = await apiFetch(`/api/analytics/snapshots/${encodeURIComponent(snapId)}`, {
        method: 'PATCH',
        body: { periodLabel: values.periodLabel },
      });
      if (Array.isArray(res.snapshots)) {
        snapshotState.list = res.snapshots;
        state.analyticsSnapshots = res.snapshots;
      }
      renderSnapshotModalTable();
      showToast('Đã cập nhật tên bản lưu Snapshot!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function deleteAnalyticsSnapshotUi(event, snapId) {
    event?.stopPropagation();
    const hit = (snapshotState.list || []).find((s) => s.id === snapId);
    if (!hit) return;
    if (!confirm(`Xóa vĩnh viễn bản lưu Snapshot "${hit.periodLabel}"?`)) return;
    try {
      const res = await apiFetch(`/api/analytics/snapshots/${encodeURIComponent(snapId)}`, {
        method: 'DELETE',
      });
      if (Array.isArray(res.snapshots)) {
        snapshotState.list = res.snapshots;
        state.analyticsSnapshots = res.snapshots;
      }
      for (const k of ['gsc', 'ga4', 'full_funnel']) {
        if (snapshotState.restoredByService[k]?.id === snapId) snapshotState.restoredByService[k] = null;
        if (snapshotState.compareByService[k]?.id === snapId) snapshotState.compareByService[k] = null;
      }
      syncSnapshotCountBadges();
      renderSnapshotModalTable();
      renderSnapshotActiveBanner(state.workspaceMode === 'gsc' ? 'gsc' : ga4State.mainTab === 'full_funnel' ? 'full_funnel' : 'ga4');
      showToast(`Đã xóa Snapshot "${hit.periodLabel}".`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ==========================================================================
  // 9. BULK URL LIST LOOKUP (GSC, GA4 & FULL-FUNNEL GSC × GA4)
  // ==========================================================================

  function countValidBulkUrlLines(rawText = '') {
    const lines = String(rawText || '').split(/\r?\n/);
    const seen = new Set();
    let count = 0;
    for (const raw of lines) {
      let s = String(raw || '').trim();
      if (!s) continue;
      if (s.includes('\t')) {
        const cells = s.split('\t').map((c) => c.trim()).filter(Boolean);
        s = cells.find((c) => /^https?:\/\//i.test(c) || c.startsWith('/')) || cells[0] || '';
      }
      s = s.replace(/^["']|["']$/g, '').trim();
      if (!s || /^(url|link|page|pages|landing\s*page|page\s*path|đường\s*dẫn|liên\s*kết|#)$/i.test(s)) continue;
      const key = normalizeGscPathOnlyKey(s) || s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      count++;
      if (count >= 1000) break;
    }
    return count;
  }

  function getUrlLookupDomIds(scope) {
    if (scope === 'gsc') {
      return {
        panelId: 'gscUrlListPanel',
        tableId: 'gscTableContainer',
        countId: 'lblGscTableCount',
        pagId: 'gscPaginationContainer',
        wrapId: 'gscTableWrapSection',
        textareaId: 'inpUrlLookup_gsc',
        fileId: 'fileUrlLookup_gsc',
        countPillId: 'lblUrlLookupCount_gsc',
      };
    }
    if (scope === 'ga4') {
      return {
        panelId: 'ga4UrlListPanel',
        tableId: 'ga4TableContainer',
        countId: 'lblGa4TableCount',
        pagId: 'ga4PaginationContainer',
        wrapId: 'ga4TableWrapSection',
        textareaId: 'inpUrlLookup_ga4',
        fileId: 'fileUrlLookup_ga4',
        countPillId: 'lblUrlLookupCount_ga4',
      };
    }
    return {
      panelId: 'funnelUrlListPanel',
      tableId: 'ga4FunnelTableContainer',
      countId: 'lblGa4FunnelTableCount',
      pagId: 'ga4FunnelPaginationContainer',
      wrapId: 'ga4FunnelTableWrap',
      textareaId: 'inpUrlLookup_full_funnel',
      fileId: 'fileUrlLookup_full_funnel',
      countPillId: 'lblUrlLookupCount_full_funnel',
    };
  }

  function onUrlLookupTextareaInput(scope, val) {
    const st = urlLookupState[scope];
    if (!st) return;
    st.rawText = String(val || '');
    if (st.rawText.trim()) {
      urlLookupState.lastSharedText = st.rawText;
    }
    const { countPillId } = getUrlLookupDomIds(scope);
    const pill = document.getElementById(countPillId);
    if (pill) {
      const cnt = countValidBulkUrlLines(st.rawText);
      pill.textContent = `${fmtNum(cnt)} URL`;
    }
  }

  function onUrlLookupTextareaKeydown(scope, event) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      runUrlListLookup(scope, false);
    }
  }

  function clearUrlLookupInput(scope) {
    const st = urlLookupState[scope];
    if (!st) return;
    st.rawText = '';
    const { textareaId, countPillId } = getUrlLookupDomIds(scope);
    const ta = document.getElementById(textareaId);
    if (ta) {
      ta.value = '';
      ta.focus();
    }
    const pill = document.getElementById(countPillId);
    if (pill) pill.textContent = '0 URL';
  }

  function startNewUrlLookupList(scope) {
    const st = urlLookupState[scope];
    if (!st) return;
    if (st.rawText.trim() && !st.lastExecutedText) {
      st.lastExecutedText = st.rawText;
    }
    st.rawText = '';
    st.isDraftingNew = true;
    st.collapsed = false;
    renderUrlLookupPanel(scope);
    const { textareaId } = getUrlLookupDomIds(scope);
    setTimeout(() => document.getElementById(textareaId)?.focus(), 30);
  }

  function cancelDraftNewUrlLookup(scope) {
    const st = urlLookupState[scope];
    if (!st) return;
    if (st.lastExecutedText) {
      st.rawText = st.lastExecutedText;
    }
    st.isDraftingNew = false;
    st.collapsed = Boolean(st.result);
    renderUrlLookupPanel(scope);
  }

  async function pasteUrlLookupFromClipboard(scope, runImmediately = false) {
    const st = urlLookupState[scope];
    if (!st) return;
    try {
      const clipText = await navigator.clipboard?.readText?.();
      const trimmed = String(clipText || '').trim();
      const validCnt = countValidBulkUrlLines(trimmed);
      if (!trimmed || validCnt === 0) {
        showToast('Clipboard đang trống hoặc chưa có đường dẫn URL hợp lệ — Hãy copy cột URL rồi dán vào ô bên dưới.', 'info');
        startNewUrlLookupList(scope);
        return;
      }
      st.rawText = trimmed;
      urlLookupState.lastSharedText = trimmed;
      st.isDraftingNew = false;
      if (runImmediately) {
        st.collapsed = false;
        renderUrlLookupPanel(scope);
        await runUrlListLookup(scope, false);
      } else {
        st.collapsed = false;
        renderUrlLookupPanel(scope);
        showToast(`Đã dán ${fmtNum(validCnt)} URL từ Clipboard — Nhấn Ctrl + Enter hoặc bấm "🚀 Tra cứu List URL"!`, 'success');
        const { textareaId } = getUrlLookupDomIds(scope);
        setTimeout(() => document.getElementById(textareaId)?.focus(), 30);
      }
    } catch {
      showToast('Trình duyệt chưa cấp quyền đọc Clipboard tự động — Đã mở sẵn ô trống, bạn chỉ cần nhấn Ctrl + V!', 'info');
      startNewUrlLookupList(scope);
    }
  }

  function triggerUrlLookupFilePick(scope) {
    const { fileId } = getUrlLookupDomIds(scope);
    const el = document.getElementById(fileId);
    if (el) {
      el.value = '';
      el.click();
    }
  }

  function onUrlLookupFileSelected(scope, inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      const st = urlLookupState[scope];
      if (!st) return;
      st.rawText = txt;
      if (txt.trim()) urlLookupState.lastSharedText = txt;
      st.collapsed = false;
      renderUrlListWorkspaceView(scope);
      const cnt = countValidBulkUrlLines(txt);
      showToast(`Đã nạp ${fmtNum(cnt)} URL từ tệp "${file.name}" — Bấm "🚀 Tra cứu List URL" để chạy ngay!`, 'success');
    };
    reader.readAsText(file, 'utf-8');
  }

  function setUrlLookupMode(scope, nextMode) {
    const st = urlLookupState[scope];
    if (!st) return;
    st.urlMode = nextMode === 'page_path' ? 'page_path' : 'landing_page';
    renderUrlLookupPanel(scope);
    if (st.result && st.rawText.trim()) {
      runUrlListLookup(scope, false);
    }
  }

  function setUrlLookupFunnelScope(nextScope) {
    urlLookupState.full_funnel.channelScope = nextScope === 'all' ? 'all' : 'organic';
    if (urlLookupState.full_funnel.result && urlLookupState.full_funnel.rawText.trim()) {
      runUrlListLookup('full_funnel', false);
    }
  }

  function setUrlLookupStatusFilter(scope, nextFilter) {
    const st = urlLookupState[scope];
    if (!st) return;
    st.statusFilter = st.statusFilter === nextFilter && nextFilter !== 'all' ? 'all' : nextFilter;
    st.page = 1;
    renderUrlListWorkspaceView(scope);
  }

  function toggleUrlLookupCollapse(scope, forceState) {
    const st = urlLookupState[scope];
    if (!st) return;
    st.collapsed = typeof forceState === 'boolean' ? forceState : !st.collapsed;
    renderUrlLookupPanel(scope);
    if (!st.collapsed) {
      const { textareaId } = getUrlLookupDomIds(scope);
      setTimeout(() => document.getElementById(textareaId)?.focus(), 40);
    }
  }

  function setUrlLookupSort(scope, colKey) {
    const st = urlLookupState[scope];
    if (!st) return;
    if (st.sortBy === colKey) {
      st.sortDir = st.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      st.sortBy = colKey;
      const ascCols = new Set(['index', 'path', 'url', 'position', 'gscPosition']);
      st.sortDir = ascCols.has(colKey) ? 'asc' : 'desc';
    }
    st.page = 1;
    renderUrlListWorkspaceView(scope);
  }

  function goToUrlLookupPage(scope, pageNum) {
    const st = urlLookupState[scope];
    if (!st) return;
    st.page = Math.max(1, Number(pageNum) || 1);
    renderUrlListWorkspaceView(scope);
  }

  async function runUrlListLookup(scope, forceBypassCache = false) {
    const st = urlLookupState[scope];
    if (!st) return;
    const { textareaId, wrapId } = getUrlLookupDomIds(scope);
    const taEl = document.getElementById(textareaId);
    if (taEl) {
      st.rawText = taEl.value;
    }
    const rawText = String(st.rawText || '').trim();
    if (!rawText) {
      showToast('Vui lòng dán danh sách URL (mỗi dòng 1 link) hoặc nạp file .txt/.csv trước khi tra cứu.', 'error');
      taEl?.focus();
      return;
    }
    urlLookupState.lastSharedText = st.rawText;

    let endpoint = '';
    let reqBody = {};

    if (scope === 'gsc') {
      const combo = document.getElementById('selGscSiteUrl')?.value || gscState.selectedSiteCombo;
      if (!combo || !combo.includes('||')) {
        showToast('Vui lòng kết nối Gmail và chọn Website (GSC Property) trước khi tra cứu.', 'error');
        return;
      }
      const [accountId, siteUrl] = combo.split('||');
      const daysVal = document.getElementById('selGscDays')?.value || '28';
      const isCustom = daysVal === 'custom';
      endpoint = '/api/gsc/lookup-urls';
      reqBody = {
        accountId,
        siteUrl,
        urls: rawText,
        days: isCustom ? 28 : Number(daysVal) || 28,
        startDate: isCustom ? document.getElementById('inpGscStartDate')?.value || '' : '',
        endDate: isCustom ? document.getElementById('inpGscEndDate')?.value || '' : '',
        device: document.getElementById('selGscDevice')?.value || 'ALL',
        comparePrevious: Boolean(document.getElementById('chkGscComparePrev')?.checked),
        bypassCache: Boolean(forceBypassCache || document.getElementById('chkGscBypassCache')?.checked),
      };
    } else if (scope === 'ga4') {
      const combo = document.getElementById('selGa4PropertyId')?.value || ga4State.selectedPropCombo;
      if (!combo || !combo.includes('||')) {
        showToast('Vui lòng kết nối Gmail và chọn GA4 Property trước khi tra cứu.', 'error');
        return;
      }
      const [accountId, propertyId] = combo.split('||');
      const daysVal = document.getElementById('selGa4Days')?.value || '28';
      const isCustom = daysVal === 'custom';
      endpoint = '/api/ga4/lookup-urls';
      reqBody = {
        accountId,
        propertyId,
        urls: rawText,
        urlMode: st.urlMode || 'landing_page',
        channelScope: document.getElementById('selGa4ChannelScope')?.value || 'organic',
        preset: daysVal,
        days: /^\d+$/.test(daysVal) ? Number(daysVal) : 28,
        startDate: isCustom ? document.getElementById('inpGa4StartDate')?.value || '' : '',
        endDate: isCustom ? document.getElementById('inpGa4EndDate')?.value || '' : '',
        comparePrevious: Boolean(document.getElementById('chkGa4ComparePrev')?.checked),
        bypassCache: Boolean(forceBypassCache || document.getElementById('chkGa4BypassCache')?.checked),
      };
    } else {
      const { accountId, propertyId } = getActiveGa4PropPair();
      if (!propertyId) {
        showToast('Vui lòng kết nối Gmail và chọn GA4 Property ở thanh trên trước.', 'error');
        return;
      }
      if (!(state.providers?.gsc?.totalSites > 0)) {
        showToast('Hãy kết nối tài khoản Gmail bên mục Search Console (GSC) để ghép Toàn Phễu!', 'error');
        return;
      }
      const daysVal = document.getElementById('selGa4Days')?.value || '28';
      const isCustom = daysVal === 'custom';
      endpoint = '/api/ga4/full-funnel/lookup-urls';
      reqBody = {
        accountId,
        propertyId,
        gscSiteCombo: ga4State.funnel.gscSiteCombo || ga4State.linkedGscCombo || '',
        urls: rawText,
        urlMode: st.urlMode || 'landing_page',
        channelScope: st.channelScope || 'organic',
        preset: daysVal,
        days: /^\d+$/.test(daysVal) ? Number(daysVal) : 28,
        startDate: isCustom ? document.getElementById('inpGa4StartDate')?.value || '' : '',
        endDate: isCustom ? document.getElementById('inpGa4EndDate')?.value || '' : '',
        comparePrevious: Boolean(document.getElementById('chkGa4ComparePrev')?.checked),
        bypassCache: Boolean(forceBypassCache || document.getElementById('chkGa4BypassCache')?.checked),
      };
    }

    st.loading = true;
    renderUrlLookupPanel(scope);
    const wrap = document.getElementById(wrapId);
    wrap?.classList.add('is-loading');

    try {
      const t0 = performance.now();
      const res = await apiFetch(endpoint, { method: 'POST', body: reqBody });
      const roundtripMs = Math.round(performance.now() - t0);
      if (res.providers) updateProviderBadges(res.providers);

      const data = res.result;
      data.clientRoundtripMs = roundtripMs;
      st.result = data;
      st.lastExecutedText = rawText;
      st.isDraftingNew = false;
      st.page = 1;
      st.statusFilter = 'all';
      st.sortBy = 'index';
      st.sortDir = 'asc';
      st.collapsed = true;

      const sum = data.summary || {};
      const matched = scope === 'full_funnel' ? (sum.totalUrls - (sum.bothZeroUrls || 0)) : (sum.matchedUrls || 0);
      const zeroCnt = scope === 'full_funnel' ? (sum.bothZeroUrls || 0) : (sum.zeroUrls || 0);
      showToast(
        `Đã tra cứu ${fmtNum(sum.totalUrls || 0)} URL (${fmtNum(matched)} có dữ liệu • ${fmtNum(zeroCnt)} URL = 0)${data.fromCache ? ' ⚡ từ đệm' : ` trong ${(roundtripMs / 1000).toFixed(2)}s`}!`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      st.loading = false;
      wrap?.classList.remove('is-loading');
      renderUrlListWorkspaceView(scope);
    }
  }

  function onToggleUrlLookupComparePrev(scope, checked) {
    const targetId = scope === 'gsc' ? 'chkGscComparePrev' : 'chkGa4ComparePrev';
    const chk = document.getElementById(targetId);
    if (chk) chk.checked = Boolean(checked);
  }

  function renderUrlLookupPanel(scope) {
    const st = urlLookupState[scope];
    const { panelId, textareaId, fileId, countPillId } = getUrlLookupDomIds(scope);
    const panel = document.getElementById(panelId);
    if (!panel || !st) return;

    panel.style.display = 'flex';
    const res = st.result;
    const sum = res?.summary || null;
    const urlCount = countValidBulkUrlLines(st.rawText);

    const statusPillsHtml = sum
      ? (() => {
          const total = sum.totalUrls || 0;
          const hasCnt = scope === 'full_funnel' ? total - (sum.bothZeroUrls || 0) : sum.matchedUrls || 0;
          const zeroCnt = scope === 'full_funnel' ? sum.bothZeroUrls || 0 : sum.zeroUrls || 0;
          const sf = st.statusFilter;
          return `
            <div class="url-lookup-status-pills">
              <span class="proj-stat-pill rank-filter-pill ${sf === 'all' ? 'active' : ''}" onclick="setUrlLookupStatusFilter('${scope}', 'all')">Tất cả: <b>${fmtNum(total)}</b></span>
              <span class="proj-stat-pill rank-filter-pill ${sf === 'has_data' ? 'active' : ''}" style="color:var(--ok-text)" onclick="setUrlLookupStatusFilter('${scope}', 'has_data')">Có dữ liệu: <b>${fmtNum(hasCnt)}</b></span>
              <span class="proj-stat-pill rank-filter-pill ${sf === 'zero' ? 'active' : ''}" style="color:var(--text-muted)" onclick="setUrlLookupStatusFilter('${scope}', 'zero')">0 truy cập: <b>${fmtNum(zeroCnt)}</b></span>
            </div>
          `;
        })()
      : '';

    const speedBadgeHtml = res
      ? `<span class="ga4-speed-badge" title="${res.ranges ? `Kỳ dữ liệu: ${fmtFullDateVi(res.ranges.startDate)} → ${fmtFullDateVi(res.ranges.endDate)}` : ''}">
          ${res.fromCache ? `⚡ ${res.clientRoundtripMs ?? res.elapsedMs ?? 2}ms • Đệm 4h` : `⚡ ${((res.elapsedMs || res.clientRoundtripMs || 500) / 1000).toFixed(2)}s API`}
          ${res.ranges ? ` • ${fmtFullDateVi(res.ranges.startDate)} → ${fmtFullDateVi(res.ranges.endDate)}` : ''}
        </span>`
      : '';

    const modeSwitchHtml =
      scope === 'ga4' || scope === 'full_funnel'
        ? `
          <div class="url-lookup-mode-seg" title="Chọn cách đo lưu lượng URL trên Google Analytics 4">
            <button type="button" class="${st.urlMode !== 'page_path' ? 'active' : ''}" onclick="setUrlLookupMode('${scope}', 'landing_page')" data-tip="Đo theo Trang đích đầu phiên (Landing Page — chuẩn SEO đo phiên khách từ Google vào thẳng link này)">📄 Landing Page</button>
            <button type="button" class="${st.urlMode === 'page_path' ? 'active' : ''}" onclick="setUrlLookupMode('${scope}', 'page_path')" data-tip="Đo theo Mọi trang được xem (Page Path — bao gồm cả khách đi từ trang khác sang URL này)">📑 Pages &amp; Screens</button>
          </div>
          ${
            scope === 'full_funnel'
              ? `<select class="url-lookup-scope-sel" onchange="setUrlLookupFunnelScope(this.value)" title="Phạm vi kênh GA4 khi ghép với GSC">
                  <option value="organic" ${st.channelScope !== 'all' ? 'selected' : ''}>🔍 GA4: Organic Search</option>
                  <option value="all" ${st.channelScope === 'all' ? 'selected' : ''}>🌐 GA4: All Channels</option>
                </select>`
              : ''
          }
        `
        : '';

    if (st.collapsed && res) {
      panel.classList.add('is-collapsed');
      panel.innerHTML = `
        <div class="url-lookup-head">
          <div class="url-lookup-head-left">
            <span class="url-lookup-title">📋 Danh sách ${fmtNum(sum?.totalUrls || 0)} URL</span>
            ${statusPillsHtml}
            ${speedBadgeHtml}
          </div>
          <div class="url-lookup-head-right">
            ${modeSwitchHtml}
            <button type="button" class="btn-sm" ${st.loading ? 'disabled' : ''} onclick="startNewUrlLookupList('${scope}')" title="Mở ngay ô trống để dán và tra cứu một danh sách URL mới (bảng cũ vẫn giữ bên dưới cho đến khi bạn bấm Tra cứu)">＋ Tra List mới</button>
            <button type="button" class="btn-sm btn-secondary" ${st.loading ? 'disabled' : ''} onclick="pasteUrlLookupFromClipboard('${scope}', true)" title="Đọc trực tiếp danh sách URL vừa copy trong Clipboard và chạy tra cứu ngay trong 1 chạm">📋 Dán &amp; Chạy ngay</button>
            <button type="button" class="btn-sm btn-secondary" onclick="toggleUrlLookupCollapse('${scope}', false)" title="Mở lại danh sách URL hiện tại để thêm hoặc sửa link">✏️ Sửa List</button>
            <button type="button" class="btn-sm btn-secondary" ${st.loading ? 'disabled' : ''} onclick="runUrlListLookup('${scope}', true)" title="Bỏ qua đệm 4 giờ, gọi trực tiếp mới 100% từ Google API">${st.loading ? '⏳ Đang tải...' : '↻ Tải mới API'}</button>
          </div>
        </div>
      `;
      return;
    }

    panel.classList.remove('is-collapsed');
    const scopeTitle = st.isDraftingNew
      ? '✨ Nhập Danh sách URL mới để tra cứu (nhấn Ctrl + V rồi Ctrl + Enter)'
      : scope === 'gsc'
        ? '📋 Tra cứu hàng loạt URL trên Google Search Console (GSC)'
        : scope === 'ga4'
          ? '📋 Tra cứu hàng loạt URL trên Google Analytics 4 (GA4)'
          : '📋 Tra cứu hàng loạt URL Toàn Phễu (GSC Clicks/Pos ⇄ GA4 Sessions/Views/Key Events)';

    const placeholder =
      'Dán danh sách URL cần tra cứu (mỗi dòng 1 URL đầy đủ hoặc đường dẫn /path — hỗ trợ copy trực tiếp cột từ Google Sheets / Excel • Ctrl + Enter chạy ngay)\nVD:\nhttps://example.com/danh-muc-san-pham\n/bai-viet-seo-mau';

    const cmpChecked = Boolean(
      document.getElementById(scope === 'gsc' ? 'chkGscComparePrev' : 'chkGa4ComparePrev')?.checked ?? true
    );
    const cmpTip =
      scope === 'gsc'
        ? 'Đối chiếu từng URL với khoảng thời gian cùng số ngày ngay liền trước đó (VD: 28 ngày này so với 28 ngày trước) để hiện huy hiệu tăng/giảm Δ Clicks (%) và Δ Position. Tắt đi sẽ tải nhanh gấp đôi khi tra danh sách rất dài.'
        : scope === 'ga4'
          ? 'Đối chiếu từng URL với khoảng thời gian cùng số ngày ngay liền trước đó (VD: Tháng trước so với Tháng trước nữa, hoặc 28 ngày này so với 28 ngày trước) để hiện huy hiệu tăng/giảm Δ Sessions (%). Tắt đi sẽ giảm số truy vấn API.'
          : 'Đối chiếu song song từng URL trên cả GSC và GA4 với kỳ liền trước có cùng số ngày để hiện huy hiệu biến động Δ Clicks (%) và Δ Sessions (%). Tắt đi nếu chỉ cần xem nhanh số liệu kỳ hiện tại.';

    panel.innerHTML = `
      <div class="url-lookup-head">
        <div class="url-lookup-head-left">
          <span class="url-lookup-title">${scopeTitle}</span>
          <span class="url-lookup-count-pill" id="${countPillId}">${fmtNum(urlCount)} URL</span>
          ${!st.isDraftingNew ? speedBadgeHtml : ''}
        </div>
        <div class="url-lookup-head-right">
          ${modeSwitchHtml}
          <button type="button" class="btn-sm btn-secondary" onclick="pasteUrlLookupFromClipboard('${scope}', false)" title="Dán nhanh danh sách URL mới nhất từ Clipboard vào ô bên dưới">📋 Dán nhanh</button>
          <input type="file" id="${fileId}" accept=".txt,.csv" style="display:none" onchange="onUrlLookupFileSelected('${scope}', this)" />
          <button type="button" class="btn-sm btn-secondary" onclick="triggerUrlLookupFilePick('${scope}')" title="Nạp danh sách URL từ tệp .txt hoặc .csv">📂 Nạp .txt / .csv</button>
          ${
            res
              ? st.isDraftingNew
                ? `<button type="button" class="btn-sm btn-secondary" onclick="cancelDraftNewUrlLookup('${scope}')">↩ Hủy • Giữ List cũ</button>`
                : `<button type="button" class="btn-sm btn-secondary" onclick="toggleUrlLookupCollapse('${scope}', true)">▲ Thu gọn</button>`
              : ''
          }
        </div>
      </div>

      <textarea
        id="${textareaId}"
        class="url-lookup-textarea"
        spellcheck="false"
        placeholder="${esc(placeholder)}"
        oninput="onUrlLookupTextareaInput('${scope}', this.value)"
        onkeydown="onUrlLookupTextareaKeydown('${scope}', event)"
      >${esc(st.rawText || '')}</textarea>

      <div class="url-lookup-footer">
        <div class="url-lookup-actions">
          <button type="button" ${st.loading ? 'disabled' : ''} onclick="runUrlListLookup('${scope}', false)">
            ${st.loading ? '⏳ Đang truy vấn Google API...' : '🚀 Tra cứu List URL'}
          </button>
          ${
            res && !st.isDraftingNew
              ? `<button type="button" class="btn-secondary" ${st.loading ? 'disabled' : ''} onclick="runUrlListLookup('${scope}', true)" title="Bỏ qua đệm 4 giờ để tải số liệu mới nhất">↻ Tải mới API</button>`
              : ''
          }
          <button type="button" class="btn-secondary" onclick="clearUrlLookupInput('${scope}')">Xóa ô nhập</button>
          <label style="display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer;font-size:12.5px;color:var(--text);" data-tip="${esc(cmpTip)}">
            <input type="checkbox" ${cmpChecked ? 'checked' : ''} onchange="onToggleUrlLookupComparePrev('${scope}', this.checked)" style="width:auto" />
            <span style="border-bottom:1px dotted var(--text-muted);">So sánh kỳ trước</span>
          </label>
        </div>
        ${!st.isDraftingNew ? statusPillsHtml : ''}
      </div>
    `;
  }

  function getFilteredAndSortedUrlListRows(scope) {
    const st = urlLookupState[scope];
    const res = st?.result;
    if (!res || !Array.isArray(res.rows)) return [];

    const quickQ =
      scope === 'gsc'
        ? gscState.searchQuery
        : scope === 'ga4'
          ? ga4State.searchQuery
          : String(ga4State.funnel.quickSearch || '').trim().toLowerCase();

    let rows = res.rows.filter((r) => {
      const hasAny = scope === 'full_funnel' ? Boolean(r.hasAnyData) : Boolean(r.hasData);
      if (st.statusFilter === 'has_data' && !hasAny) return false;
      if (st.statusFilter === 'zero' && hasAny) return false;
      if (quickQ) {
        const hay = `${r.inputUrl || ''} ${r.url || ''} ${r.fullUrl || ''} ${r.path || ''} ${r.pageTitle || ''}`.toLowerCase();
        if (!hay.includes(quickQ)) return false;
      }
      return true;
    });

    const f = st.sortBy || 'index';
    const dir = st.sortDir === 'asc' ? 1 : -1;
    rows = rows.slice().sort((a, b) => {
      if (f === 'index') return (Number(a.index || 0) - Number(b.index || 0)) * dir;
      if (f === 'path' || f === 'url') {
        return String(a[f] || a.path || '').localeCompare(String(b[f] || b.path || ''), 'vi') * dir;
      }
      if (f === 'position' || f === 'gscPosition') {
        const pa = Number(a[f] || 0) > 0 ? Number(a[f]) : 9999;
        const pb = Number(b[f] || 0) > 0 ? Number(b[f]) : 9999;
        return (pa - pb) * dir;
      }
      return (Number(a[f] ?? -1) - Number(b[f] ?? -1)) * dir;
    });

    st.filteredRows = rows;
    return rows;
  }

  function computeUrlListSubsetTotals(scope, rows) {
    if (scope === 'gsc') {
      let clicks = 0;
      let prevClicks = 0;
      let hasPrev = false;
      let impressions = 0;
      let weightedPos = 0;
      let matched = 0;
      for (const r of rows) {
        if (r.hasData) matched++;
        clicks += Number(r.clicks || 0);
        if (r.prevClicks != null) {
          hasPrev = true;
          prevClicks += Number(r.prevClicks || 0);
        }
        const imp = Number(r.impressions || 0);
        impressions += imp;
        weightedPos += Number(r.position || 0) * imp;
      }
      return {
        totalUrls: rows.length,
        matchedUrls: matched,
        clicks,
        prevClicks: hasPrev ? prevClicks : null,
        clicksDelta: hasPrev ? clicks - prevClicks : null,
        clicksDeltaPct: hasPrev
          ? prevClicks > 0
            ? Math.round(((clicks - prevClicks) / prevClicks) * 100)
            : clicks > 0
              ? 100
              : 0
          : null,
        impressions,
        ctr: impressions > 0 ? roundSummary2((clicks / impressions) * 100) : 0,
        avgPosition: impressions > 0 ? roundSummary1(weightedPos / impressions) : 0,
      };
    }

    if (scope === 'ga4') {
      let sessions = 0;
      let prevSessions = 0;
      let hasPrev = false;
      let totalUsers = 0;
      let views = 0;
      let wEr = 0;
      let wDur = 0;
      let conversions = 0;
      let revenue = 0;
      let matched = 0;
      for (const r of rows) {
        if (r.hasData) matched++;
        const s = Number(r.sessions || 0);
        sessions += s;
        if (r.prevSessions != null) {
          hasPrev = true;
          prevSessions += Number(r.prevSessions || 0);
        }
        totalUsers += Number(r.totalUsers || 0);
        views += Number(r.views || 0);
        wEr += Number(r.engagementRate || 0) * s;
        wDur += Number(r.avgEngagementSec || 0) * s;
        conversions += Number(r.conversions || 0);
        revenue += Number(r.revenue || 0);
      }
      return {
        totalUrls: rows.length,
        matchedUrls: matched,
        sessions,
        prevSessions: hasPrev ? prevSessions : null,
        sessionsDelta: hasPrev ? sessions - prevSessions : null,
        sessionsDeltaPct: hasPrev
          ? prevSessions > 0
            ? Math.round(((sessions - prevSessions) / prevSessions) * 100)
            : sessions > 0
              ? 100
              : 0
          : null,
        totalUsers,
        views,
        engagementRate: sessions > 0 ? roundSummary1(wEr / sessions) : 0,
        avgEngagementSec: sessions > 0 ? Math.round(wDur / sessions) : 0,
        conversions: roundSummary1(conversions),
        convRate: sessions > 0 ? roundSummary2((conversions / sessions) * 100) : 0,
        revenue: roundSummary2(revenue),
      };
    }

    // Full-Funnel
    let gscClicks = 0;
    let gscPrevClicks = 0;
    let hasGscPrev = false;
    let gscImpressions = 0;
    let wPos = 0;
    let ga4Sessions = 0;
    let ga4PrevSessions = 0;
    let hasGa4Prev = false;
    let ga4Users = 0;
    let ga4Views = 0;
    let wEr = 0;
    let wDur = 0;
    let conversions = 0;
    let revenue = 0;
    let matchedAny = 0;
    for (const r of rows) {
      if (r.hasAnyData) matchedAny++;
      gscClicks += Number(r.gscClicks || 0);
      if (r.gscPrevClicks != null) {
        hasGscPrev = true;
        gscPrevClicks += Number(r.gscPrevClicks || 0);
      }
      const imp = Number(r.gscImpressions || 0);
      gscImpressions += imp;
      wPos += Number(r.gscPosition || 0) * imp;

      const s = Number(r.ga4Sessions || 0);
      ga4Sessions += s;
      if (r.ga4PrevSessions != null) {
        hasGa4Prev = true;
        ga4PrevSessions += Number(r.ga4PrevSessions || 0);
      }
      ga4Users += Number(r.ga4Users || 0);
      ga4Views += Number(r.ga4Views || 0);
      wEr += Number(r.engagementRate || 0) * s;
      wDur += Number(r.avgEngagementSec || 0) * s;
      conversions += Number(r.conversions || 0);
      revenue += Number(r.revenue || 0);
    }
    return {
      totalUrls: rows.length,
      matchedAny,
      gscClicks,
      gscPrevClicks: hasGscPrev ? gscPrevClicks : null,
      gscClicksDelta: hasGscPrev ? gscClicks - gscPrevClicks : null,
      gscClicksDeltaPct: hasGscPrev
        ? gscPrevClicks > 0
          ? Math.round(((gscClicks - gscPrevClicks) / gscPrevClicks) * 100)
          : gscClicks > 0
            ? 100
            : 0
        : null,
      gscImpressions,
      gscCtr: gscImpressions > 0 ? roundSummary2((gscClicks / gscImpressions) * 100) : 0,
      gscAvgPosition: gscImpressions > 0 ? roundSummary1(wPos / gscImpressions) : 0,
      ga4Sessions,
      ga4PrevSessions: hasGa4Prev ? ga4PrevSessions : null,
      ga4SessionsDelta: hasGa4Prev ? ga4Sessions - ga4PrevSessions : null,
      ga4SessionsDeltaPct: hasGa4Prev
        ? ga4PrevSessions > 0
          ? Math.round(((ga4Sessions - ga4PrevSessions) / ga4PrevSessions) * 100)
          : ga4Sessions > 0
            ? 100
            : 0
        : null,
      ga4Users,
      ga4Views,
      clickToSessionPct: gscClicks > 0 ? roundSummary1((ga4Sessions / gscClicks) * 100) : null,
      engagementRate: ga4Sessions > 0 ? roundSummary1(wEr / ga4Sessions) : 0,
      avgEngagementSec: ga4Sessions > 0 ? Math.round(wDur / ga4Sessions) : 0,
      conversions: roundSummary1(conversions),
      convRate: ga4Sessions > 0 ? roundSummary2((conversions / ga4Sessions) * 100) : 0,
      revenue: roundSummary2(revenue),
    };
  }

  function renderUrlListWorkspaceView(scope) {
    renderUrlLookupPanel(scope);
    const st = urlLookupState[scope];
    const { tableId, countId, pagId } = getUrlLookupDomIds(scope);
    const container = document.getElementById(tableId);
    const countEl = document.getElementById(countId);
    const pagEl = document.getElementById(pagId);
    if (!container || !st) return;

    const res = st.result;
    if (!res) {
      if (countEl) countEl.textContent = '0 URL';
      if (pagEl) pagEl.innerHTML = '';
      container.innerHTML = `
        <div class="empty-state" style="padding:36px 20px;">
          <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">
            ${
              scope === 'gsc'
                ? '📋 Tra cứu hàng loạt URL trên Google Search Console'
                : scope === 'ga4'
                  ? '📋 Tra cứu hàng loạt URL trên Google Analytics 4'
                  : '📋 Tra cứu hàng loạt URL Toàn Phễu (GSC × GA4)'
            }
          </div>
          <div style="max-width:640px;margin:0 auto;">
            Dán danh sách các liên kết website vào khung phía trên (hỗ trợ cả URL đầy đủ lẫn đường dẫn <code>/path</code>) rồi bấm <b>🚀 Tra cứu List URL</b> (hoặc nhấn <b>Ctrl + Enter</b>).<br/>
            Kết quả giữ nguyên <b>đúng thứ tự #1 → #N</b>, hiển thị rõ cả những URL có <b>0 truy cập</b> và sẵn sàng <b>Copy dán thẳng Google Sheets / Xuất Excel</b>!
          </div>
        </div>
      `;
      return;
    }

    const rows = getFilteredAndSortedUrlListRows(scope);
    const pageSize =
      scope === 'gsc'
        ? gscState.pageSize || 50
        : scope === 'ga4'
          ? ga4State.pageSize || 50
          : ga4State.funnel.pageSize || 50;

    const total = rows.length;
    const allTotal = (res.rows || []).length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (st.page > totalPages) st.page = totalPages;
    if (st.page < 1) st.page = 1;
    const offset = (st.page - 1) * pageSize;
    const slice = rows.slice(offset, offset + pageSize);

    if (countEl) {
      countEl.textContent = total < allTotal ? `${fmtNum(total)} / ${fmtNum(allTotal)} URL` : `${fmtNum(total)} URL`;
    }

    const arrow = (k) => (st.sortBy === k ? (st.sortDir === 'desc' ? ' ↓' : ' ↑') : '');
    const agg = computeUrlListSubsetTotals(scope, rows);
    const isFiltered = total < allTotal;
    const pagFn =
      scope === 'gsc'
        ? 'goToGscUrlLookupPage'
        : scope === 'ga4'
          ? 'goToGa4UrlLookupPage'
          : 'goToFunnelUrlLookupPage';

    // --- GSC BULK URL TABLE ---
    if (scope === 'gsc') {
      const trs =
        slice.length === 0
          ? `<tr><td colspan="6" style="padding:26px;text-align:center;color:var(--text-muted);">Không có URL nào khớp bộ lọc hiện tại.</td></tr>`
          : slice
              .map((r) => {
                const cleanUrl = cleanSerpTrackingUrl(r.url || r.inputUrl || '');
                const { hostPart, pathPart } = formatReadableUrlParts(cleanUrl || r.path);
                const encUrl = encodeURIComponent(cleanUrl || r.url || r.path);
                const isZero = !r.hasData;
                return `<tr class="${isZero ? 'url-lookup-zero-row' : ''}">
                  <td style="width:46px;color:var(--text-muted);font-size:12px;font-variant-numeric:tabular-nums;">${r.index + 1}</td>
                  <td style="max-width:480px;">
                    <div class="rank-url-main-row">
                      <a class="rank-url-link" href="${esc(cleanUrl)}" target="_blank" rel="noopener" title="${esc(cleanUrl)}">
                        <span class="rank-url-host">${esc(hostPart)}</span><span class="rank-url-path">${esc(pathPart || r.path)}</span>
                        <span class="rank-url-ext">↗</span>
                      </a>
                      <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyAnalyticsText(event, '${encUrl}', this, 'URL')">${ICON_COPY_SVG}</button>
                      ${isZero ? '<span class="url-zero-badge">0 truy cập</span>' : `<button type="button" class="mini-icon-btn" onclick="filterGscByPageUrl('${encUrl}')" title="Xem toàn bộ từ khóa đang kéo traffic cho URL này">🔍 Xem từ khóa</button>`}
                    </div>
                  </td>
                  <td class="num">
                    <div style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end;">
                      ${res.comparePrevious && r.clicksDelta != null ? buildDeltaPillHtml(r.clicksDelta, r.clicksDeltaPct) : ''}
                      <b style="color:${r.clicks > 0 ? 'var(--primary)' : 'var(--text-muted)'}">${fmtNum(r.clicks)}</b>
                    </div>
                  </td>
                  <td class="num">${fmtNum(r.impressions)}</td>
                  <td class="num">${r.impressions > 0 ? `${r.ctr}%` : '<span style="color:var(--text-muted)">0%</span>'}</td>
                  <td class="num">
                    <div style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end;">
                      ${res.comparePrevious && r.positionDelta != null ? buildDeltaPillHtml(r.positionDelta, null, true) : ''}
                      ${r.position > 0 ? `<b style="color:${r.position <= 5 ? 'var(--ok-text)' : r.position <= 12 ? 'var(--primary)' : 'var(--warn-text)'}">#${r.position}</b>` : '<span style="color:var(--text-muted)">—</span>'}
                    </div>
                  </td>
                </tr>`;
              })
              .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:46px;cursor:pointer;" onclick="setUrlLookupSort('gsc', 'index')" data-tip="Số thứ tự gốc trong danh sách bạn dán (bấm để khôi phục thứ tự gốc #1 → #N)">#${arrow('index')}</th>
              <th onclick="setUrlLookupSort('gsc', 'path')" data-tip="URL trang đích trong danh sách tra cứu (tự động gộp các biến thể www, trailing slash và ?srsltid)">URL Trang Đích (GSC)${arrow('path')}</th>
              <th class="num" onclick="setUrlLookupSort('gsc', 'clicks')" data-tip="Tổng lượt nhấp chuột từ Google Search vào URL trong kỳ">Clicks${arrow('clicks')}</th>
              <th class="num" onclick="setUrlLookupSort('gsc', 'impressions')" data-tip="Tổng số lần URL hiển thị trên kết quả tìm kiếm Google">Impressions${arrow('impressions')}</th>
              <th class="num" onclick="setUrlLookupSort('gsc', 'ctr')" data-tip="Tỷ lệ nhấp = Clicks ÷ Impressions (%)">CTR${arrow('ctr')}</th>
              <th class="num" onclick="setUrlLookupSort('gsc', 'position')" data-tip="Vị trí trung bình có trọng số Impressions của URL trên Google Search">Position${arrow('position')}</th>
            </tr>
          </thead>
          <tbody>
            <tr class="ga4-total-summary-row">
              <td style="color:var(--primary);font-weight:800;">Σ</td>
              <td>
                <div class="ga4-tot-label-main">${isFiltered ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng List URL (GSC)'}</div>
                <div class="ga4-tot-sub">${fmtNum(agg.matchedUrls)} / ${fmtNum(agg.totalUrls)} URL có dữ liệu trong kỳ</div>
              </td>
              <td class="num">
                <div class="ga4-tot-val" style="color:var(--primary)">${fmtNum(agg.clicks)}</div>
                <div class="ga4-tot-sub">${res.comparePrevious && agg.clicksDeltaPct != null ? `${agg.clicksDelta >= 0 ? '+' : ''}${agg.clicksDeltaPct}% vs kỳ trước` : 'Tổng Clicks'}</div>
              </td>
              <td class="num"><div class="ga4-tot-val">${fmtNum(agg.impressions)}</div><div class="ga4-tot-sub">Tổng Imp.</div></td>
              <td class="num"><div class="ga4-tot-val">${agg.ctr}%</div><div class="ga4-tot-sub">CTR TB</div></td>
              <td class="num"><div class="ga4-tot-val" style="color:var(--warn-text)">${agg.avgPosition > 0 ? `#${agg.avgPosition}` : '—'}</div><div class="ga4-tot-sub">Vị trí TB</div></td>
            </tr>
            ${trs}
          </tbody>
        </table>
      `;
      renderAnalyticsPagination(pagId, total, st.page, pageSize, pagFn, 'URL');
      return;
    }

    // --- GA4 BULK URL TABLE ---
    if (scope === 'ga4') {
      const hasRev = Boolean(res.hasAnyRevenue);
      const colSpan = hasRev ? 9 : 8;
      const trs =
        slice.length === 0
          ? `<tr><td colspan="${colSpan}" style="padding:26px;text-align:center;color:var(--text-muted);">Không có URL nào khớp bộ lọc hiện tại.</td></tr>`
          : slice
              .map((r) => {
                const isZero = !r.hasData;
                const enc = encodeURIComponent(r.inputUrl || r.path);
                const er = Number(r.engagementRate || 0);
                const erColor = er >= 60 ? 'var(--ok-text)' : er >= 45 ? 'var(--primary)' : 'var(--err-text)';
                return `<tr class="${isZero ? 'url-lookup-zero-row' : ''}">
                  <td style="width:46px;color:var(--text-muted);font-size:12px;font-variant-numeric:tabular-nums;">${r.index + 1}</td>
                  <td style="max-width:430px;">
                    <div style="display:flex;flex-direction:column;gap:2px;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span class="rank-url-path" style="font-size:12.8px;font-weight:600;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(r.inputUrl || r.path)}">${esc(r.path)}</span>
                        <button type="button" class="kw-copy-btn url-copy-btn" onclick="copyAnalyticsText(event, '${enc}', this, 'URL')">${ICON_COPY_SVG}</button>
                        ${isZero ? '<span class="url-zero-badge">0 truy cập</span>' : ''}
                      </div>
                      ${r.pageTitle ? `<div style="font-size:11.2px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:390px;" title="${esc(r.pageTitle)}">${esc(r.pageTitle)}</div>` : ''}
                    </div>
                  </td>
                  <td class="num">
                    <div style="display:inline-flex;align-items:center;gap:6px;justify-content:flex-end;">
                      ${res.comparePrevious && r.sessionsDelta != null ? buildDeltaPillHtml(r.sessionsDelta, r.sessionsDeltaPct) : ''}
                      <b style="color:${r.sessions > 0 ? 'var(--primary)' : 'var(--text-muted)'}">${fmtNum(r.sessions)}</b>
                    </div>
                  </td>
                  <td class="num"><b>${fmtNum(r.totalUsers)}</b></td>
                  <td class="num">${fmtNum(r.views)}</td>
                  <td class="num">
                    ${
                      r.sessions > 0
                        ? `<div class="eng-bar-wrap" style="justify-content:flex-end;">
                            <div class="eng-bar-track"><div class="eng-bar-fill" style="width:${Math.min(100, er)}%;background:${erColor}"></div></div>
                            <b style="color:${erColor};min-width:40px;">${er}%</b>
                          </div>`
                        : '<span style="color:var(--text-muted)">—</span>'
                    }
                  </td>
                  <td class="num" style="color:var(--text-secondary)">${r.sessions > 0 ? fmtDurationSec(r.avgEngagementSec) : '—'}</td>
                  <td class="num">
                    <b style="color:${r.conversions > 0 ? 'var(--ok-text)' : 'var(--text-muted)'}">${fmtNum(r.conversions)}</b>
                    ${r.conversions > 0 ? `<div style="font-size:10.5px;color:var(--text-muted);">${r.convRate}%</div>` : ''}
                  </td>
                  ${hasRev ? `<td class="num"><b>${fmtNum(r.revenue)}</b></td>` : ''}
                </tr>`;
              })
              .join('');

      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th style="width:46px;cursor:pointer;" onclick="setUrlLookupSort('ga4', 'index')" data-tip="Số thứ tự gốc trong danh sách bạn dán (bấm để khôi phục thứ tự gốc #1 → #N)">#${arrow('index')}</th>
              <th onclick="setUrlLookupSort('ga4', 'path')" data-tip="Đường dẫn URL chuẩn hóa đối chiếu trên GA4 (${res.urlMode === 'page_path' ? 'Pages & Screens / pagePath' : 'Landing Page'})">URL Trang (GA4 • ${res.urlMode === 'page_path' ? 'Page Path' : 'Landing Page'})${arrow('path')}</th>
              <th class="num" onclick="setUrlLookupSort('ga4', 'sessions')" data-tip="Tổng số phiên truy cập (${res.channelScope === 'all' ? 'Mọi kênh' : 'Organic Search'})">Sessions${arrow('sessions')}</th>
              <th class="num" onclick="setUrlLookupSort('ga4', 'totalUsers')" data-tip="Số người dùng truy cập URL này trong kỳ">Total Users${arrow('totalUsers')}</th>
              <th class="num" onclick="setUrlLookupSort('ga4', 'views')" data-tip="Tổng lượt xem trang (screenPageViews) của URL trong kỳ">Views${arrow('views')}</th>
              <th class="num" onclick="setUrlLookupSort('ga4', 'engagementRate')" data-tip="Tỷ lệ phiên tương tác trên trang (%)">Engagement Rate${arrow('engagementRate')}</th>
              <th class="num" onclick="setUrlLookupSort('ga4', 'avgEngagementSec')" data-tip="Thời gian tương tác trung bình mỗi phiên">Avg. Time${arrow('avgEngagementSec')}</th>
              <th class="num" onclick="setUrlLookupSort('ga4', 'conversions')" data-tip="Số sự kiện quan trọng / chuyển đổi (Key Events)">Key Events${arrow('conversions')}</th>
              ${hasRev ? `<th class="num" onclick="setUrlLookupSort('ga4', 'revenue')" data-tip="Tổng doanh thu GA4">Revenue${arrow('revenue')}</th>` : ''}
            </tr>
          </thead>
          <tbody>
            <tr class="ga4-total-summary-row">
              <td style="color:var(--primary);font-weight:800;">Σ</td>
              <td>
                <div class="ga4-tot-label-main">${isFiltered ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng List URL (GA4)'}</div>
                <div class="ga4-tot-sub">${fmtNum(agg.matchedUrls)} / ${fmtNum(agg.totalUrls)} URL có dữ liệu • ${res.channelScope === 'all' ? 'All Channels' : 'Organic Search'}</div>
              </td>
              <td class="num">
                <div class="ga4-tot-val" style="color:var(--primary)">${fmtNum(agg.sessions)}</div>
                <div class="ga4-tot-sub">${res.comparePrevious && agg.sessionsDeltaPct != null ? `${agg.sessionsDelta >= 0 ? '+' : ''}${agg.sessionsDeltaPct}% vs kỳ trước` : 'Tổng Sessions'}</div>
              </td>
              <td class="num"><div class="ga4-tot-val">${fmtNum(agg.totalUsers)}</div><div class="ga4-tot-sub">Cộng từng URL</div></td>
              <td class="num"><div class="ga4-tot-val">${fmtNum(agg.views)}</div><div class="ga4-tot-sub">Tổng Views</div></td>
              <td class="num"><div class="ga4-tot-val">${agg.engagementRate}%</div><div class="ga4-tot-sub">Tương tác TB</div></td>
              <td class="num"><div class="ga4-tot-val">${fmtDurationSec(agg.avgEngagementSec)}</div><div class="ga4-tot-sub">Thời gian TB</div></td>
              <td class="num"><div class="ga4-tot-val" style="color:var(--ok-text)">${fmtNum(agg.conversions)}</div><div class="ga4-tot-sub">${agg.convRate}% CVR</div></td>
              ${hasRev ? `<td class="num"><div class="ga4-tot-val">${fmtNum(agg.revenue)}</div><div class="ga4-tot-sub">Doanh thu</div></td>` : ''}
            </tr>
            ${trs}
          </tbody>
        </table>
      `;
      renderAnalyticsPagination(pagId, total, st.page, pageSize, pagFn, 'URL');
      return;
    }

    // --- FULL-FUNNEL GSC × GA4 BULK URL TABLE ---
    const hasRev = Boolean(res.hasAnyRevenue);
    const colSpan = hasRev ? 13 : 12;
    const trs =
      slice.length === 0
        ? `<tr><td colspan="${colSpan}" style="padding:26px;text-align:center;color:var(--text-muted);">Không có URL nào khớp bộ lọc hiện tại.</td></tr>`
        : slice
            .map((r) => {
              const isZero = !r.hasAnyData;
              const encUrl = encodeURIComponent(r.fullUrl || r.path);
              const er = Number(r.engagementRate || 0);
              const erColor = er >= 60 ? 'var(--ok-text)' : er >= 45 ? 'var(--primary)' : 'var(--err-text)';
              const matchPctHtml =
                r.clickToSessionPct != null
                  ? `<span style="font-size:11.5px;font-weight:600;color:${r.clickToSessionPct < 50 ? 'var(--warn-text)' : 'var(--text-secondary)'};">${r.clickToSessionPct}%</span>`
                  : '<span style="color:var(--text-muted)">—</span>';

              return `<tr class="${isZero ? 'url-lookup-zero-row' : ''}">
                <td style="width:46px;color:var(--text-muted);font-size:12px;font-variant-numeric:tabular-nums;">${r.index + 1}</td>
                <td style="max-width:380px;">
                  <div style="display:flex;flex-direction:column;gap:2px;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <a href="${esc(r.fullUrl || r.path)}" target="_blank" rel="noopener" style="font-weight:650;color:${isZero ? 'var(--text-muted)' : 'var(--text)'};text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:275px;" title="${esc(r.fullUrl || r.path)}">${esc(r.path)}</a>
                      <button type="button" class="kw-copy-btn" onclick="copyAnalyticsText(event, '${encUrl}', this, 'URL')">${ICON_COPY_SVG}</button>
                      ${
                        r.hasGsc
                          ? `<button type="button" class="mini-icon-btn" style="height:22px;padding:0 6px;font-size:10.8px;" onclick="jumpFromFunnelUrlToGscQueries('${encUrl}')" title="Xem toàn bộ từ khóa GSC của URL này">🔍 Từ khóa</button>`
                          : ''
                      }
                      ${isZero ? '<span class="url-zero-badge">0 truy cập</span>' : ''}
                    </div>
                    ${r.pageTitle ? `<div style="font-size:11.2px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(r.pageTitle)}">${esc(r.pageTitle)}</div>` : ''}
                  </div>
                </td>
                <td class="num">${r.gscPosition > 0 ? `<b style="color:${r.gscPosition <= 5 ? 'var(--ok-text)' : r.gscPosition <= 12 ? 'var(--primary)' : 'var(--warn-text)'}">#${r.gscPosition}</b>` : '<span style="color:var(--text-muted)">—</span>'}</td>
                <td class="num" style="color:var(--text-secondary)">${fmtNum(r.gscImpressions)}</td>
                <td class="num">
                  <b style="color:${r.gscClicks > 0 ? 'var(--primary)' : 'var(--text-muted)'}">${fmtNum(r.gscClicks)}</b>
                  ${res.comparePrevious && r.gscClicksDeltaPct != null && (r.gscClicks > 0 || r.gscPrevClicks > 0) ? `<div style="margin-top:2px;">${buildDeltaPillHtml(r.gscClicksDelta, r.gscClicksDeltaPct)}</div>` : ''}
                </td>
                <td class="num">${r.gscImpressions > 0 ? `${r.gscCtr}%` : '<span style="color:var(--text-muted)">0%</span>'}</td>
                <td class="num">
                  <b style="color:${r.ga4Sessions > 0 ? 'var(--text)' : 'var(--text-muted)'}">${fmtNum(r.ga4Sessions)}</b>
                  ${res.comparePrevious && r.ga4SessionsDeltaPct != null && (r.ga4Sessions > 0 || r.ga4PrevSessions > 0) ? `<div style="margin-top:2px;">${buildDeltaPillHtml(r.ga4SessionsDelta, r.ga4SessionsDeltaPct)}</div>` : ''}
                </td>
                <td class="num">${matchPctHtml}</td>
                <td class="num">${fmtNum(r.ga4Views)}</td>
                <td class="num">
                  ${
                    r.ga4Sessions > 0
                      ? `<div class="eng-bar-wrap" style="justify-content:flex-end;">
                          <div class="eng-bar-track"><div class="eng-bar-fill" style="width:${Math.min(100, er)}%;background:${erColor}"></div></div>
                          <b style="color:${erColor};min-width:40px;">${er}%</b>
                        </div>`
                      : '<span style="color:var(--text-muted)">—</span>'
                  }
                </td>
                <td class="num" style="color:var(--text-secondary)">${r.ga4Sessions > 0 ? fmtDurationSec(r.avgEngagementSec) : '—'}</td>
                <td class="num">
                  <b style="color:${r.conversions > 0 ? 'var(--ok-text)' : 'var(--text-muted)'}">${fmtNum(r.conversions)}</b>
                  ${r.conversions > 0 ? `<div style="font-size:10.5px;color:var(--text-muted);">${r.convRate}%</div>` : ''}
                </td>
                ${hasRev ? `<td class="num"><b>${fmtNum(r.revenue)}</b></td>` : ''}
              </tr>`;
            })
            .join('');

    container.innerHTML = `
      <table>
        <thead>
          <tr>
            <th style="width:46px;cursor:pointer;" onclick="setUrlLookupSort('full_funnel', 'index')" data-tip="Số thứ tự gốc trong danh sách bạn dán (bấm để khôi phục #1 → #N)">#${arrow('index')}</th>
            <th onclick="setUrlLookupSort('full_funnel', 'path')" data-tip="Đường dẫn URL ghép song song GSC &amp; GA4 trong cùng 1 khoảng thời gian">URL Trang (GSC ⇄ GA4)${arrow('path')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'gscPosition')" data-tip="Vị trí trung bình trên Google Search Console">GSC Pos${arrow('gscPosition')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'gscImpressions')" data-tip="Lượt hiển thị trên Google Search Console">GSC Imp.${arrow('gscImpressions')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'gscClicks')" data-tip="Lượt nhấp trên Google Search Console">GSC Clicks${arrow('gscClicks')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'gscCtr')" data-tip="Tỷ lệ nhấp CTR trên GSC (%)">CTR${arrow('gscCtr')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'ga4Sessions')" data-tip="Số phiên truy cập trên GA4 (${res.channelScope === 'all' ? 'All Channels' : 'Organic Search'})">GA4 Sessions${arrow('ga4Sessions')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'clickToSessionPct')" data-tip="Tỷ lệ khớp GA4 Sessions ÷ GSC Clicks (%)">Click→Sess${arrow('clickToSessionPct')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'ga4Views')" data-tip="Tổng lượt xem trang (Views) trên GA4">Views${arrow('ga4Views')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'engagementRate')" data-tip="Tỷ lệ tương tác trên GA4 (%)">Eng. Rate${arrow('engagementRate')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'avgEngagementSec')" data-tip="Thời gian tương tác TB trên GA4">Avg. Time${arrow('avgEngagementSec')}</th>
            <th class="num" onclick="setUrlLookupSort('full_funnel', 'conversions')" data-tip="Số sự kiện quan trọng / chuyển đổi (Key Events) trên GA4">Key Events${arrow('conversions')}</th>
            ${hasRev ? `<th class="num" onclick="setUrlLookupSort('full_funnel', 'revenue')" data-tip="Doanh thu GA4">Revenue${arrow('revenue')}</th>` : ''}
          </tr>
        </thead>
        <tbody>
          <tr class="ga4-total-summary-row">
            <td style="color:var(--primary);font-weight:800;">Σ</td>
            <td>
              <div class="ga4-tot-label-main">${isFiltered ? 'Tổng cộng (Đang lọc)' : 'Tổng cộng List URL (GSC × GA4)'}</div>
              <div class="ga4-tot-sub">${fmtNum(agg.matchedAny)} / ${fmtNum(agg.totalUrls)} URL có dữ liệu</div>
            </td>
            <td class="num"><div class="ga4-tot-val" style="color:var(--warn-text)">${agg.gscAvgPosition > 0 ? `#${agg.gscAvgPosition}` : '—'}</div><div class="ga4-tot-sub">Pos TB</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtNum(agg.gscImpressions)}</div><div class="ga4-tot-sub">GSC Imp.</div></td>
            <td class="num"><div class="ga4-tot-val" style="color:var(--primary)">${fmtNum(agg.gscClicks)}</div><div class="ga4-tot-sub">GSC Clicks</div></td>
            <td class="num"><div class="ga4-tot-val">${agg.gscCtr}%</div><div class="ga4-tot-sub">CTR TB</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtNum(agg.ga4Sessions)}</div><div class="ga4-tot-sub">GA4 Sessions</div></td>
            <td class="num"><div class="ga4-tot-val">${agg.clickToSessionPct != null ? `${agg.clickToSessionPct}%` : '—'}</div><div class="ga4-tot-sub">Tỷ lệ khớp</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtNum(agg.ga4Views)}</div><div class="ga4-tot-sub">GA4 Views</div></td>
            <td class="num"><div class="ga4-tot-val">${agg.engagementRate}%</div><div class="ga4-tot-sub">ER TB</div></td>
            <td class="num"><div class="ga4-tot-val">${fmtDurationSec(agg.avgEngagementSec)}</div><div class="ga4-tot-sub">Time TB</div></td>
            <td class="num"><div class="ga4-tot-val" style="color:var(--ok-text)">${fmtNum(agg.conversions)}</div><div class="ga4-tot-sub">${agg.convRate}% CVR</div></td>
            ${hasRev ? `<td class="num"><div class="ga4-tot-val">${fmtNum(agg.revenue)}</div><div class="ga4-tot-sub">Doanh thu</div></td>` : ''}
          </tr>
          ${trs}
        </tbody>
      </table>
    `;
    renderAnalyticsPagination(pagId, total, st.page, pageSize, pagFn, 'URL');
  }

  function goToGscUrlLookupPage(p) {
    goToUrlLookupPage('gsc', p);
  }
  function goToGa4UrlLookupPage(p) {
    goToUrlLookupPage('ga4', p);
  }
  function goToFunnelUrlLookupPage(p) {
    goToUrlLookupPage('full_funnel', p);
  }

  function buildUrlListExportPayload(scope) {
    const st = urlLookupState[scope];
    const res = st?.result;
    if (!res) return null;
    const rows = getFilteredAndSortedUrlListRows(scope);
    const agg = computeUrlListSubsetTotals(scope, rows);
    const cmp = Boolean(res.comparePrevious);
    const rangeStr = res.ranges ? `${res.ranges.startDate} → ${res.ranges.endDate}` : '';

    if (scope === 'gsc') {
      const headers = [
        '#',
        'URL',
        'Clicks',
        ...(cmp ? ['Previous Clicks', 'Δ Clicks (%)'] : []),
        'Impressions',
        'CTR (%)',
        'Position',
        ...(cmp ? ['Δ Position'] : []),
        'Status',
      ];
      const totalsRow = [
        '',
        'Tổng cộng',
        agg.clicks,
        ...(cmp ? [agg.prevClicks ?? '', agg.clicksDeltaPct ?? ''] : []),
        agg.impressions,
        agg.ctr,
        agg.avgPosition || '',
        ...(cmp ? [''] : []),
        `${agg.matchedUrls}/${agg.totalUrls} có dữ liệu`,
      ];
      const dataRows = rows.map((r) => [
        r.index + 1,
        r.url || r.inputUrl || r.path,
        Number(r.clicks || 0),
        ...(cmp ? [r.prevClicks != null ? Number(r.prevClicks) : 0, r.clicksDeltaPct != null ? Number(r.clicksDeltaPct) : 0] : []),
        Number(r.impressions || 0),
        Number(r.ctr || 0),
        r.position > 0 ? Number(r.position) : '',
        ...(cmp ? [r.positionDelta != null ? Number(r.positionDelta) : ''] : []),
        r.hasData ? 'Có dữ liệu' : '0 truy cập',
      ]);
      return {
        reportTitle: 'GSC Tra cuu List URL',
        fileSlug: `GSC-List-URL-${buildAsciiFileSlug(res.cleanDomain || res.siteUrl || 'site')}`,
        headers,
        totalsRow,
        dataRows,
        rows2D: [headers, totalsRow, ...dataRows],
        metaRows: [
          ['Website (GSC)', res.siteUrl || ''],
          ['Kỳ dữ liệu', rangeStr],
          ['Thiết bị', res.device || 'ALL'],
          ['Tổng số URL tra cứu', agg.totalUrls],
          ['URL có dữ liệu / 0 truy cập', `${agg.matchedUrls} / ${agg.totalUrls - agg.matchedUrls}`],
        ],
      };
    }

    if (scope === 'ga4') {
      const hasRev = Boolean(res.hasAnyRevenue);
      const headers = [
        '#',
        'URL Path',
        'Page Title',
        'Sessions',
        ...(cmp ? ['Previous Sessions', 'Δ Sessions (%)'] : []),
        'Total Users',
        'Views',
        'Engagement Rate (%)',
        'Avg. Engagement Time (sec)',
        'Key Events',
        'Key Event Rate (%)',
        ...(hasRev ? ['Total Revenue'] : []),
        'Status',
      ];
      const totalsRow = [
        '',
        'Tổng cộng',
        '',
        agg.sessions,
        ...(cmp ? [agg.prevSessions ?? '', agg.sessionsDeltaPct ?? ''] : []),
        agg.totalUsers,
        agg.views,
        agg.engagementRate,
        agg.avgEngagementSec,
        agg.conversions,
        agg.convRate,
        ...(hasRev ? [agg.revenue] : []),
        `${agg.matchedUrls}/${agg.totalUrls} có dữ liệu`,
      ];
      const dataRows = rows.map((r) => [
        r.index + 1,
        r.path || r.inputUrl || '/',
        r.pageTitle || '',
        Number(r.sessions || 0),
        ...(cmp ? [r.prevSessions != null ? Number(r.prevSessions) : 0, r.sessionsDeltaPct != null ? Number(r.sessionsDeltaPct) : 0] : []),
        Number(r.totalUsers || 0),
        Number(r.views || 0),
        Number(r.engagementRate || 0),
        Number(r.avgEngagementSec || 0),
        Number(r.conversions || 0),
        Number(r.convRate || 0),
        ...(hasRev ? [Number(r.revenue || 0)] : []),
        r.hasData ? 'Có dữ liệu' : '0 truy cập',
      ]);
      return {
        reportTitle: 'GA4 Tra cuu List URL',
        fileSlug: `GA4-List-URL-${buildAsciiFileSlug(res.propertyName || res.propertyId || 'ga4')}`,
        headers,
        totalsRow,
        dataRows,
        rows2D: [headers, totalsRow, ...dataRows],
        metaRows: [
          ['GA4 Property', `${res.propertyName || ''} (${res.propertyId || ''})`],
          ['Kỳ dữ liệu', rangeStr],
          ['Chế độ URL', res.urlMode === 'page_path' ? 'Pages & Screens (pagePath)' : 'Landing Page'],
          ['Phạm vi kênh', res.channelScope === 'all' ? 'All Channels' : 'Organic Search'],
          ['Tổng số URL tra cứu', agg.totalUrls],
        ],
      };
    }

    // Full-Funnel
    const hasRev = Boolean(res.hasAnyRevenue);
    const headers = [
      '#',
      'URL',
      'Page Title',
      'GSC Position',
      'GSC Impressions',
      'GSC Clicks',
      ...(cmp ? ['GSC Δ Clicks (%)'] : []),
      'GSC CTR (%)',
      'GA4 Sessions',
      ...(cmp ? ['GA4 Δ Sessions (%)'] : []),
      'Click->Session (%)',
      'GA4 Users',
      'GA4 Views',
      'Engagement Rate (%)',
      'Avg. Engagement Time (sec)',
      'Key Events',
      'Key Event Rate (%)',
      ...(hasRev ? ['Total Revenue'] : []),
      'Status',
    ];
    const totalsRow = [
      '',
      'Tổng cộng',
      '',
      agg.gscAvgPosition || '',
      agg.gscImpressions,
      agg.gscClicks,
      ...(cmp ? [agg.gscClicksDeltaPct ?? ''] : []),
      agg.gscCtr,
      agg.ga4Sessions,
      ...(cmp ? [agg.ga4SessionsDeltaPct ?? ''] : []),
      agg.clickToSessionPct != null ? agg.clickToSessionPct : '',
      agg.ga4Users,
      agg.ga4Views,
      agg.engagementRate,
      agg.avgEngagementSec,
      agg.conversions,
      agg.convRate,
      ...(hasRev ? [agg.revenue] : []),
      `${agg.matchedAny}/${agg.totalUrls} có dữ liệu`,
    ];
    const dataRows = rows.map((r) => [
      r.index + 1,
      r.fullUrl || r.path,
      r.pageTitle || '',
      r.gscPosition > 0 ? Number(r.gscPosition) : '',
      Number(r.gscImpressions || 0),
      Number(r.gscClicks || 0),
      ...(cmp ? [r.gscClicksDeltaPct != null ? Number(r.gscClicksDeltaPct) : 0] : []),
      Number(r.gscCtr || 0),
      Number(r.ga4Sessions || 0),
      ...(cmp ? [r.ga4SessionsDeltaPct != null ? Number(r.ga4SessionsDeltaPct) : 0] : []),
      r.clickToSessionPct != null ? Number(r.clickToSessionPct) : '',
      Number(r.ga4Users || 0),
      Number(r.ga4Views || 0),
      Number(r.engagementRate || 0),
      Number(r.avgEngagementSec || 0),
      Number(r.conversions || 0),
      Number(r.convRate || 0),
      ...(hasRev ? [Number(r.revenue || 0)] : []),
      r.hasAnyData ? 'Có dữ liệu' : '0 truy cập',
    ]);
    return {
      reportTitle: 'GSC x GA4 Tra cuu List URL',
      fileSlug: `Full-Funnel-List-URL-${buildAsciiFileSlug(res.gscCleanDomain || res.propertyName || 'site')}`,
      headers,
      totalsRow,
      dataRows,
      rows2D: [headers, totalsRow, ...dataRows],
      metaRows: [
        ['GSC Property', res.gscSiteUrl || ''],
        ['GA4 Property', `${res.propertyName || ''} (${res.propertyId || ''})`],
        ['Kỳ dữ liệu (Đồng bộ)', rangeStr],
        ['Chế độ GA4', `${res.urlMode === 'page_path' ? 'Pages & Screens' : 'Landing Page'} • ${res.channelScope === 'all' ? 'All Channels' : 'Organic Search'}`],
        ['Tổng số URL tra cứu', agg.totalUrls],
      ],
    };
  }

  async function copyUrlListForGoogleSheets(scope) {
    const exp = buildUrlListExportPayload(scope);
    if (!exp || exp.dataRows.length === 0) {
      showToast('Hãy dán danh sách URL và bấm "🚀 Tra cứu List URL" trước khi sao chép.', 'error');
      return;
    }
    await (copyRows2DForGoogleSheets
      ? copyRows2DForGoogleSheets(exp.rows2D)
      : copyTextToClipboard(exp.rows2D.map((r) => r.join('\t')).join('\r\n')));
    showToast(
      `📋 Đã copy ${fmtNum(exp.dataRows.length)} URL (kèm dòng Tổng cộng) — Sang Google Sheets bấm Ctrl + V để dán ngay!`,
      'success'
    );
  }

  async function exportUrlListExcel(scope) {
    const exp = buildUrlListExportPayload(scope);
    if (!exp || exp.dataRows.length === 0) {
      showToast('Hãy dán danh sách URL và bấm "🚀 Tra cứu List URL" trước khi xuất file Excel.', 'error');
      return;
    }
    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `${exp.fileSlug}-${dateTag}.xlsx`;
    const resp = await fetch('/api/export/xlsx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        workspaceMode: 'url_list',
        reportTitle: exp.reportTitle,
        headers: exp.headers,
        totalsRow: exp.totalsRow,
        rows2D: exp.dataRows,
        metaRows: exp.metaRows,
      }),
    });
    if (!resp.ok) throw new Error(`Lỗi xuất Excel List URL (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`Đã xuất ${fmtNum(exp.dataRows.length)} URL ra file Excel dữ liệu thô (.xlsx)!`, 'success');
  }

  function exportUrlListCsv(scope) {
    const exp = buildUrlListExportPayload(scope);
    if (!exp || exp.dataRows.length === 0) {
      showToast('Chưa có kết quả Tra cứu List URL để xuất CSV.', 'error');
      return;
    }
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = exp.rows2D.map((row) => row.map(escCsv).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${exp.fileSlug}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    showToast(`Đã xuất ${fmtNum(exp.dataRows.length)} URL ra file CSV thuần!`, 'success');
  }

  Object.assign(window, {
    enterGscWorkspace,
    onChangeGscSiteSelect,
    onChangeGscDaysPreset,
    syncGscSitesUi,
    runGscAnalysis,
    toggleGscChartCollapse,
    setGscLens,
    setGscSubView,
    filterGscByPageUrl,
    onGscFilterChange,
    setGscSort,
    goToGscPage,
    changeGscPageSize,
    toggleGscQuerySelect,
    toggleGscSelectAllPage,
    selectAllFilteredGscQueries,
    clearGscSelection,
    enrichMissingGscAdsTop,
    enrichSelectedGscWithLiveAds,
    pushGscSelectedToLiveRankCheck,
    saveGscSelectedToProject,
    copyGscSelectedKeywords,
    copyGscForGoogleSheets,
    exportGscExcel,
    exportGscCsv,

    enterGa4Workspace,
    enterGa4StandardWorkspace,
    enterFullFunnelWorkspace,
    enterGa4CustomExplorerWorkspace,
    onChangeGa4PropertySelect,
    onChangeGa4DaysPreset,
    onChangeGa4LinkedGscSite,
    syncGa4PropertiesUi,
    promptManualGa4Property,
    runGa4Analysis,
    toggleGa4ChartCollapse,
    setGa4Lens,
    setGa4SubView,
    setGa4SourceFilter,
    jumpToGa4ReferralSources,
    copyGa4KpiSummaryTsv,
    openGa4ColumnModal,
    onToggleGa4ColCheckboxItem,
    applyGa4ColPreset,
    saveGa4ColumnModalSelection,
    openGa4CustomViewModal,
    editGa4CustomView,
    onChangeGa4CustomViewDataset,
    toggleAllGa4CvCols,
    saveGa4CustomViewUi,
    deleteCurrentGa4CustomView,
    onGa4FilterChange,
    setGa4Sort,
    goToGa4Page,
    changeGa4PageSize,
    toggleGa4TermSelect,
    toggleGa4SelectAllPage,
    clearGa4Selection,
    enrichSelectedGa4SiteSearchWithAds,
    pushGa4SiteSearchToRankCheck,
    pushGa4SiteSearchToQuickDiscover,
    copyGa4ForGoogleSheets,
    exportGa4Excel,
    exportGa4Csv,
    hydrateGa4SavedReportsFromBootstrap,
    switchGa4MainMode,
    toggleGa4BuilderCollapse,
    onGa4BuilderHeadClick,
    renderGa4BuilderPickers,
    toggleGa4ExplorerDimension,
    toggleGa4ExplorerMetric,
    moveGa4ExplorerField,
    resetGa4CustomDefaultMetrics,
    onGa4CustomOptionChange,
    addGa4CustomFilterRow,
    removeGa4CustomFilterRow,
    onChangeGa4FilterField,
    onChangeGa4FilterOp,
    onChangeGa4FilterVal,
    syncGa4CustomPropertyMetadataUi,
    startNewGa4CustomDraft,
    applyGa4StarterTemplate,
    loadAndRunGa4SavedReport,
    promptSaveNewGa4CustomReportUi,
    updateActiveGa4SavedReportUi,
    renameGa4SavedReportUi,
    deleteGa4SavedReportUi,
    executeGa4CustomReport,
    onGa4CustomQuickSearchInput,
    clearGa4CustomQuickSearch,
    setGa4CustomSort,
    goToGa4CustomPage,
    changeGa4CustomPageSize,

    onChangeFunnelGscSite,
    runFullFunnelAnalysis,
    setGa4FunnelLens,
    onGa4FunnelQuickSearchInput,
    clearGa4FunnelQuickSearch,
    setGa4FunnelSort,
    goToGa4FunnelPage,
    changeGa4FunnelPageSize,
    jumpFromFunnelUrlToGscQueries,
    pushFunnelTermToDiscover,
    pushFunnelTermToRankCheck,
    pushFunnelTermToProject,
    runFunnelWeeklyAiAuditUi,
    toggleFunnelAiAuditCollapse,
    onFunnelAiAuditHeadClick,
    copyFunnelAiAuditMarkdown,
    copyGa4FullFunnelForGoogleSheets,
    exportGa4FullFunnelExcel,
    exportGa4FullFunnelCsv,

    hydrateAnalyticsSnapshotsFromBootstrap,
    saveCurrentAnalyticsSnapshotUi,
    openAnalyticsSnapshotModal,
    setSnapshotModalTab,
    renderSnapshotModalTable,
    restoreAnalyticsSnapshotUi,
    compareWithAnalyticsSnapshotUi,
    clearAnalyticsSnapshotBanner,
    renameAnalyticsSnapshotUi,
    deleteAnalyticsSnapshotUi,

    disconnectAnalyticsAccountUi,
    syncAnalyticsSidebarAccountBox,
    copyAnalyticsText,
    onProvidersUpdatedAnalytics,
    onInferredToggleAnalytics,
    getAnalyticsSnapshotForAi,
    rerenderActiveAnalyticsCharts,
    lookupLiveClientGscQuery,

    onUrlLookupTextareaInput,
    onUrlLookupTextareaKeydown,
    clearUrlLookupInput,
    triggerUrlLookupFilePick,
    onUrlLookupFileSelected,
    setUrlLookupMode,
    setUrlLookupFunnelScope,
    setUrlLookupStatusFilter,
    toggleUrlLookupCollapse,
    runUrlListLookup,
    setUrlLookupSort,
    goToGscUrlLookupPage,
    goToGa4UrlLookupPage,
    goToFunnelUrlLookupPage,
    switchGscTopMode,
    switchGa4TopMode,
    onToggleUrlLookupComparePrev,
    startNewUrlLookupList,
    cancelDraftNewUrlLookup,
    pasteUrlLookupFromClipboard,
  });

  // Instant floating Vietnamese tooltip for English GSC & GA4 columns/metrics ([data-tip])
  (function initInstantMetricTooltips() {
    let tipEl = null;
    let activeTarget = null;

    const ensureTipEl = () => {
      if (!tipEl) {
        tipEl = document.createElement('div');
        tipEl.id = 'metricHoverTip';
        tipEl.className = 'metric-hover-tip';
        tipEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(tipEl);
      }
      return tipEl;
    };

    const hideTip = () => {
      activeTarget = null;
      if (tipEl) tipEl.classList.remove('visible');
    };

    document.addEventListener('mouseover', (e) => {
      const target = e.target?.closest?.('[data-tip]');
      if (!target) {
        if (activeTarget) hideTip();
        return;
      }
      if (target === activeTarget) return;
      const text = target.getAttribute('data-tip');
      if (!text) {
        hideTip();
        return;
      }
      activeTarget = target;
      const el = ensureTipEl();
      el.textContent = text;
      el.classList.add('visible');

      const rect = target.getBoundingClientRect();
      const tipRect = el.getBoundingClientRect();
      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = Math.max(10, Math.min(window.innerWidth - tipRect.width - 10, left));
      let top = rect.top - tipRect.height - 7;
      if (top < 10) {
        top = rect.bottom + 7;
      }
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    });

    document.addEventListener('mouseout', (e) => {
      if (!activeTarget) return;
      const related = e.relatedTarget;
      if (!related || !activeTarget.contains(related)) {
        hideTip();
      }
    });

    window.addEventListener('scroll', hideTip, true);
    document.addEventListener('mousedown', hideTip);
  })();
})();

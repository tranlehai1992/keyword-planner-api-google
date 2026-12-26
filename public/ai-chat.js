/* global document, window, confirm */

(function initQuickGeminiAiChatWidget() {
  const core = window.__kpCore;
  if (!core) return;

  const { state, apiFetch, showToast, fmtNum, esc, copyTextToClipboard } = core;

  const LS_OPEN_KEY = 'kp_ai_chat_open_v1';
  const LS_WIDE_KEY = 'kp_ai_chat_wide_v1';
  const LS_CTX_KEY = 'kp_ai_chat_ctx_v1';
  const LS_THREAD_ID_KEY = 'kp_ai_chat_thread_id_v1';
  const LS_MODEL_KEY = 'kp_ai_chat_model_v1';
  const LS_CACHE_KEY = 'kp_ai_chat_cache_v1';

  const chatState = {
    isOpen: window.localStorage?.getItem(LS_OPEN_KEY) === '1',
    isExpanded: window.localStorage?.getItem(LS_WIDE_KEY) === '1',
    attachContext: window.localStorage?.getItem(LS_CTX_KEY) === '1',
    historyDrawerOpen: false,
    modelMenuOpen: false,
    isSending: false,
    initialized: false,
    geminiConfigured: true,
    selectedModel: window.localStorage?.getItem(LS_MODEL_KEY) || 'gemini-4-hydrogen',
    models: [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Thế hệ 4 • Mặc định)', tier: 'free' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Nhanh & Ổn định)', tier: 'free' },
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', tier: 'free' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Siêu tốc)', tier: 'free' },
    ],
    activeThread: {
      id:
        window.localStorage?.getItem(LS_THREAD_ID_KEY) &&
        window.localStorage?.getItem(LS_THREAD_ID_KEY) !== '__draft__'
          ? window.localStorage.getItem(LS_THREAD_ID_KEY)
          : '',
      title: 'Đoạn chat mới',
      model: window.localStorage?.getItem(LS_MODEL_KEY) || 'gemini-4-hydrogen',
      messages: [],
    },
    threads: [],
  };

  function buildBlankChatDraft(modelOverride = '') {
    return {
      id: '',
      title: 'Đoạn chat mới',
      model: modelOverride || chatState.selectedModel || 'gemini-4-hydrogen',
      messages: [],
      messageCount: 0,
    };
  }

  function hydrateLocalCache() {
    try {
      const raw = window.localStorage?.getItem(LS_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.models) && parsed.models.length > 0) {
        chatState.models = parsed.models;
      }
      if (Array.isArray(parsed?.threads)) {
        chatState.threads = parsed.threads.filter((t) => Number(t?.messageCount || 0) > 0);
      }
      if (parsed?.activeThread) {
        const hasRealMsgs = Array.isArray(parsed.activeThread.messages) && parsed.activeThread.messages.length > 0;
        if (parsed.activeThread.model) {
          chatState.selectedModel = parsed.activeThread.model;
        }
        chatState.activeThread =
          parsed.activeThread.id && hasRealMsgs
            ? parsed.activeThread
            : buildBlankChatDraft(parsed.activeThread.model);
      }
    } catch {
      // ignore local cache parse error
    }
  }

  function persistLocalCache() {
    try {
      const hasSavedMsgs = Boolean(
        chatState.activeThread?.id && (chatState.activeThread?.messages?.length || 0) > 0
      );
      if (hasSavedMsgs) {
        window.localStorage?.setItem(LS_THREAD_ID_KEY, chatState.activeThread.id);
      } else if ((chatState.threads?.length || 0) > 0) {
        window.localStorage?.setItem(LS_THREAD_ID_KEY, '__draft__');
      } else {
        window.localStorage?.removeItem(LS_THREAD_ID_KEY);
      }
      if (chatState.selectedModel) {
        window.localStorage?.setItem(LS_MODEL_KEY, chatState.selectedModel);
      }
      window.localStorage?.setItem(
        LS_CACHE_KEY,
        JSON.stringify({
          activeThread: chatState.activeThread,
          models: chatState.models,
          threads: chatState.threads,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }

  function fmtChatTime(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function fmtChatDateShort(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} ${hh}:${mi}`;
  }

  function getTimeGreetingVi() {
    const h = new Date().getHours();
    if (h < 11) return 'Chào buổi sáng!';
    if (h < 14) return 'Chào buổi trưa!';
    if (h < 18) return 'Chào buổi chiều!';
    return 'Chào buổi tối!';
  }

  // ==========================================================================
  // Safe Zero-Dependency Markdown Renderer for AI Responses
  // ==========================================================================

  function renderInlineMd(escapedLine) {
    return escapedLine
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>');
  }

  function renderAiMarkdownHtml(rawText = '') {
    const text = String(rawText || '').replace(/\r\n/g, '\n');
    const codeBlocks = [];
    const withPlaceholders = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const cleanCode = String(code || '').replace(/\n$/, '');
      const encCode = encodeURIComponent(cleanCode);
      codeBlocks.push(`
        <div class="ai-md-codeblock">
          <div class="ai-md-codehead">
            <span>${esc(lang || 'code')}</span>
            <button type="button" class="ai-msg-copy-btn" onclick="copyAiRawEncoded(event, '${encCode}')">📋 Copy</button>
          </div>
          <pre><code>${esc(cleanCode)}</code></pre>
        </div>
      `);
      return `\n@@AICODEBLOCK_${idx}@@\n`;
    });

    const lines = withPlaceholders.split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      const cbMatch = trimmed.match(/^@@AICODEBLOCK_(\d+)@@$/);
      if (cbMatch) {
        out.push(codeBlocks[Number(cbMatch[1])] || '');
        i++;
        continue;
      }

      // Markdown Table
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseCells = (rowStr) =>
          rowStr
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => renderInlineMd(esc(c.trim())));
        const headers = parseCells(rawLine);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].trim().includes('|') && !/^@@AICODEBLOCK_/.test(lines[i].trim())) {
          bodyRows.push(parseCells(lines[i]));
          i++;
        }
        out.push(`
          <div class="ai-md-table-wrap">
            <table class="ai-md-table">
              <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
              <tbody>${bodyRows
                .map((r) => `<tr>${headers.map((_, cIdx) => `<td>${r[cIdx] ?? ''}</td>`).join('')}</tr>`)
                .join('')}</tbody>
            </table>
          </div>
        `);
        continue;
      }

      // Headings
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const lvl = Math.min(4, hMatch[1].length);
        out.push(`<h${lvl}>${renderInlineMd(esc(hMatch[2]))}</h${lvl}>`);
        i++;
        continue;
      }

      // Unordered List
      if (/^[-*•]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(`<li>${renderInlineMd(esc(lines[i].trim().replace(/^[-*•]\s+/, '')))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered List
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          items.push(`<li>${renderInlineMd(esc(lines[i].trim().replace(/^\d+[.)]\s+/, '')))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^@@AICODEBLOCK_\d+@@$/.test(lines[i].trim()) &&
        !/^(#{1,4}\s+|[-*•]\s+|\d+[.)]\s+)/.test(lines[i].trim()) &&
        !(lines[i].trim().includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
      ) {
        paraLines.push(renderInlineMd(esc(lines[i].trim())));
        i++;
      }
      if (paraLines.length > 0) {
        out.push(`<p>${paraLines.join('<br/>')}</p>`);
      }
    }

    return `<div class="ai-md-content">${out.join('')}</div>`;
  }

  // ==========================================================================
  // Live Workspace Context Snapshot Builder (Optional 1-Click Attachment)
  // ==========================================================================

  function getCurrentWorkspaceLabelShort() {
    const mode = state.workspaceMode || 'quick';
    if (mode === 'full_funnel') return 'Toàn Phễu GSC×GA4';
    if (mode === 'ga4_custom') return 'GA4 Tùy chỉnh';
    if (mode === 'ga4') return 'GA4';
    if (mode === 'gsc') return 'Search Console';
    if (mode === 'youtube') return 'Từ khóa YouTube';
    if (mode === 'ads_transparency') return 'Soi Ads Đối thủ';
    if (mode === 'serp_list') return 'Check Rank';
    if (state.activeProject?.name) return `Dự án: ${state.activeProject.name}`;
    return 'Tra cứu Từ khóa';
  }

  function buildCurrentWorkspaceContextSummary() {
    const mode = state.workspaceMode || 'quick';
    const analytics = window.getAnalyticsSnapshotForAi?.() || {};

    if (
      (mode === 'full_funnel' || (mode === 'ga4' && analytics.ga4MainTab === 'full_funnel')) &&
      analytics.ga4FunnelReport
    ) {
      const frep = analytics.ga4FunnelReport;
      const tot = frep.totals || {};
      const cnt = frep.counts || {};
      const lines = [
        `Không gian đang mở: Toàn Phễu GSC × GA4 — GA4 Property: ${frep.propertyName || frep.propertyId} ⇄ GSC: ${frep.gscSiteUrl}`,
        `Kỳ dữ liệu: ${frep.ranges?.startDate} đến ${frep.ranges?.endDate} (${frep.ranges?.durationDays} ngày)`,
        `Tổng toàn phễu: GSC Clicks=${tot.gscClicks}, Impressions=${tot.gscImpressions}, CTR=${tot.gscCtr}%, AvgPos=#${tot.gscAvgPosition} | GA4 Organic Sessions=${tot.ga4Sessions} (Khớp Click→Session=${tot.clickToSessionPct ?? '-'}%), Engagement Rate=${tot.engagementRate}%, Key Events=${tot.conversions}, Revenue=${tot.revenue}`,
        `Tín hiệu chẩn đoán: ${cnt.moneyQuickWins || 0} URL Dễ ra đơn Hạng 5–20, ${cnt.trafficLeaks || 0} URL Top 1–5 Rò rỉ, ${cnt.trackingGaps || 0} URL Lệch Tracking, ${cnt.siteSearchMissed || 0}/${cnt.siteSearchTotal || 0} mã Site Search chưa lên Top.`,
      ];
      if (analytics.ga4FunnelLens === 'site_search') {
        const sRows = (analytics.ga4FunnelFilteredRows || frep.siteSearchRadar || [])
          .slice(0, 20)
          .map(
            (s) =>
              `"${s.keyword}" (SiteSearch=${s.siteSearches}, VolAds=${s.avgMonthlySearches ?? '-'}, GSCPos=${s.gscPosition ? `#${s.gscPosition}` : 'Chưa Top'}, GSCClicks=${s.gscClicks})`
          );
        if (sRows.length) lines.push(`Top từ khóa khách tìm nội bộ (Site Search Radar):\n- ${sRows.join('\n- ')}`);
      } else {
        const uRows = (analytics.ga4FunnelFilteredRows || frep.urlRows || [])
          .slice(0, 18)
          .map(
            (r) =>
              `${r.path} (GSC: #${r.gscPosition}, ${r.gscClicks} clicks, ${r.gscImpressions} imp | GA4: ${r.ga4Sessions} sess, ER=${r.engagementRate}%, KeyEvents=${r.conversions})`
          );
        if (uRows.length) lines.push(`Top URL Toàn Phễu đang hiển thị:\n- ${uRows.join('\n- ')}`);
      }
      return { label: `Toàn Phễu GSC×GA4 (${frep.gscCleanDomain || frep.propertyName})`, text: lines.join('\n') };
    }

    if (
      (mode === 'ga4_custom' || (mode === 'ga4' && analytics.ga4MainTab === 'custom_explorer')) &&
      analytics.ga4CustomReport
    ) {
      const crep = analytics.ga4CustomReport;
      const dims = (crep.dimensions || []).join(' × ');
      const mets = (crep.metrics || []).join(', ');
      const totStr = (crep.metrics || [])
        .map((m) => `${m}=${crep.totals?.current?.[m] ?? '-'}`)
        .join(', ');
      const sampleRows = (analytics.ga4CustomFilteredRows || crep.rows || [])
        .slice(0, 20)
        .map((r) => {
          const dTxt = (crep.dimensions || []).map((d) => r.dims?.[d] || '-').join(' | ');
          const mTxt = (crep.metrics || []).map((m) => `${m}:${r.metrics?.[m] ?? 0}`).join(', ');
          return `[${dTxt}] → ${mTxt}`;
        });
      const lines = [
        `Không gian đang mở: GA4 Báo cáo Tùy chỉnh (${analytics.ga4CustomTitle || 'Custom Explorer'}) — Property: ${crep.propertyName || crep.propertyId}`,
        `Kỳ dữ liệu: ${crep.ranges?.startDate} đến ${crep.ranges?.endDate} • Kênh: ${crep.channelScope} • Chiều phân tích: ${dims} • Chỉ số: ${mets}`,
        `Tổng cộng toàn bảng (GA4 TOTAL): ${totStr}`,
      ];
      if (sampleRows.length) lines.push(`Top ${sampleRows.length} dòng dữ liệu đang hiển thị:\n- ${sampleRows.join('\n- ')}`);
      return { label: `GA4 Tùy chỉnh (${analytics.ga4CustomTitle || crep.propertyName})`, text: lines.join('\n') };
    }

    if (mode === 'ga4' && analytics.ga4Report) {
      const rep = analytics.ga4Report;
      const kpi = rep.websiteKpiSummary || {};
      const lines = [
        `Không gian đang mở: Google Analytics 4 (GA4) — Property: ${rep.propertyName || rep.propertyId}`,
        `Kỳ dữ liệu: ${rep.ranges?.startDate} đến ${rep.ranges?.endDate} (${rep.ranges?.durationDays} ngày) • Kênh lọc: ${rep.channelScope}`,
        `KPI toàn site: Total Users=${kpi.totalUsers?.current ?? '-'}, Avg Engagement Time=${kpi.avgEngagementSec?.current ?? '-'}s, Engagement Rate=${kpi.engagementRate?.current ?? '-'}%, Organic Search Sessions=${kpi.organicSearchSessions?.current ?? '-'} (riêng google/organic=${kpi.googleOrganicSessions?.current ?? '-'}), Direct Sessions=${kpi.directSessions?.current ?? '-'}, Referral Sessions=${kpi.referralSessions?.current ?? '-'}, GSC Avg Position=${kpi.gscAvgPosition?.current ?? '-'}.`,
      ];
      const topPages = (rep.landingPages || []).slice(0, 15).map(
        (p) => `${p.landingPage} (${p.sessions} phiên, Δ=${p.sessionsDeltaPct ?? 0}%, ER=${p.engagementRate}%, KeyEvents=${p.conversions})`
      );
      if (topPages.length) lines.push(`Top Landing Pages:\n- ${topPages.join('\n- ')}`);
      const topRefs = (rep.sourceMediums || [])
        .filter((s) => s.isReferral)
        .slice(0, 10)
        .map((s) => `${s.sourceMedium} (${s.sessions} phiên)`);
      if (topRefs.length) lines.push(`Top Referral Sources: ${topRefs.join(', ')}`);
      return { label: `GA4 (${rep.propertyName || rep.propertyId})`, text: lines.join('\n') };
    }

    if (mode === 'gsc' && analytics.gscReport) {
      const rep = analytics.gscReport;
      const cur = rep.totals?.current || {};
      const lines = [
        `Không gian đang mở: Google Search Console (GSC) — Website: ${rep.siteUrl}`,
        `Kỳ dữ liệu: ${rep.ranges?.startDate} đến ${rep.ranges?.endDate} • Clicks=${cur.clicks}, Impressions=${cur.impressions}, CTR=${cur.ctr}%, Avg Position=#${cur.avgPosition}`,
      ];
      const topQ = (analytics.gscFilteredRows?.length ? analytics.gscFilteredRows : rep.queries || [])
        .slice(0, 20)
        .map((q) => `"${q.keyword}" (Clicks=${q.clicks}, Imp=${q.impressions}, CTR=${q.ctr}%, Pos=#${q.position}, VolAds=${q.avgMonthlySearches ?? '-'}, URL=${q.topPage || '-'})`);
      if (topQ.length) lines.push(`Top Queries đang xem:\n- ${topQ.join('\n- ')}`);
      return { label: `GSC (${rep.cleanDomain || rep.siteUrl})`, text: lines.join('\n') };
    }

    const kws = state.filteredKeywords?.length ? state.filteredKeywords : state.keywords || [];
    if (mode === 'serp_list') {
      const dom = document.getElementById('inpSerpListDomain')?.value?.trim() || state.activeProject?.domain || '';
      const sample = kws.slice(0, 25).map((k) => {
        const rk = k.serpData?.ownDomainRank ? `#${k.serpData.ownDomainRank}` : '>100';
        return `"${k.keyword}" (Rank=${rk}, Vol=${k.avgMonthlySearches ?? '-'}, URL=${k.serpData?.ownDomainUrl || '-'})`;
      });
      return {
        label: `Check Rank (${kws.length} từ)`,
        text: `Không gian đang mở: Check Rank Từ khóa Top 100 Google VN ${dom ? `cho domain ${dom}` : ''} (Tổng ${kws.length} từ khóa).\nDanh sách tiêu biểu:\n- ${sample.join('\n- ')}`,
      };
    }

    if (kws.length > 0) {
      const ov = state.activeProject && state.projectAnalyticsOverlay?.hasData ? state.projectAnalyticsOverlay : null;
      const projInfo = state.activeProject
        ? `Dự án "${state.activeProject.name}" (Domain: ${state.activeProject.domain || 'chưa gán'}${ov ? ` • GSC 28N: ${ov.totalProjectGscClicks || 0} clicks thực tế, +${(ov.keywordGaps || []).length} từ khóa GSC chưa thêm` : ''})`
        : `Tra cứu nhanh (${state.activeHistoryEntry?.queryLabel || 'Từ khóa SEO'})`;
      const sample = kws.slice(0, 25).map((k) => {
        const gscHit = ov?.keywordGscMap?.[String(k.keyword || '').toLowerCase()];
        const gscTxt = gscHit ? `, GSC=${gscHit.clicks}click/#${gscHit.position}` : '';
        return `"${k.keyword}" (Vol=${k.avgMonthlySearches ?? 0}, Trend3T=${k.trendPct ?? 0}%${gscTxt}, Cụm=${k.clusterName || '-'}, Loại=${k.pageType || '-'})`;
      });
      return {
        label: `${getCurrentWorkspaceLabelShort()} (${kws.length} từ)`,
        text: `Không gian đang mở: ${projInfo} — Đang hiển thị ${kws.length} từ khóa.\nTop từ khóa đang xem:\n- ${sample.join('\n- ')}`,
      };
    }

    return { label: getCurrentWorkspaceLabelShort(), text: '' };
  }

  // ==========================================================================
  // UI Rendering & Synchronization
  // ==========================================================================

  function parseModelDisplayParts(modelObj) {
    const id = modelObj?.id || chatState.selectedModel || 'gemini-4-hydrogen';
    const rawLabel = String(modelObj?.label || id).trim();
    const parenMatch = rawLabel.match(/^([^(]+)\(([^)]+)\)\s*$/);
    if (parenMatch) {
      return {
        shortName: parenMatch[1].trim(),
        hint: `${id} • ${parenMatch[2].trim()}`,
      };
    }
    return {
      shortName: rawLabel,
      hint: id === rawLabel ? (modelObj?.tier === 'paid' ? 'Paid Tier' : 'Free Tier') : id,
    };
  }

  function syncAiChatShellUi() {
    const root = document.getElementById('aiChatWidgetRoot');
    const panel = document.getElementById('aiChatPanel');
    const fabDot = document.getElementById('aiChatFabDot');
    const headDot = document.getElementById('aiChatHeadDot');
    const headStatus = document.getElementById('aiChatHeadStatus');
    const histBtn = document.getElementById('btnAiChatHistory');
    const histDrawer = document.getElementById('aiChatHistoryDrawer');
    const ctxPill = document.getElementById('btnAiChatCtxToggle');
    const ctxTxt = document.getElementById('txtAiChatCtxStatus');
    const clearBtn = document.getElementById('btnAiChatClearThread');
    const modelBtn = document.getElementById('btnAiChatModelTrigger');
    const modelTxt = document.getElementById('txtAiChatModelCurrent');
    const modelPop = document.getElementById('aiChatModelPopover');

    const isReady = state.providers?.gemini ? Boolean(state.providers.gemini.configured) : chatState.geminiConfigured;

    if (root) root.classList.toggle('is-open', Boolean(chatState.isOpen));
    if (panel) panel.classList.toggle('is-expanded', Boolean(chatState.isExpanded));
    if (fabDot) fabDot.classList.toggle('is-off', !isReady);
    if (headDot) headDot.classList.toggle('is-off', !isReady);
    if (headStatus) {
      headStatus.textContent = isReady ? 'Trực tuyến' : 'Chưa điền khóa API • Bấm Cài đặt';
    }
    if (histBtn) {
      histBtn.classList.toggle('active', Boolean(chatState.historyDrawerOpen));
      const savedCnt = (chatState.threads || []).length;
      histBtn.title =
        savedCnt > 0
          ? `Lịch sử các đoạn chat đã lưu (${savedCnt})`
          : 'Lịch sử các đoạn chat đã lưu (Chưa có đoạn chat nào)';
    }
    if (histDrawer) histDrawer.style.display = chatState.historyDrawerOpen ? 'flex' : 'none';

    const curModelId = chatState.selectedModel || 'gemini-4-hydrogen';
    const curModelObj = chatState.models.find((m) => m.id === curModelId) || { id: curModelId, label: curModelId, tier: 'free' };
    const { shortName } = parseModelDisplayParts(curModelObj);
    if (modelTxt) modelTxt.textContent = shortName;
    if (modelBtn) {
      modelBtn.classList.toggle('is-open', Boolean(chatState.modelMenuOpen));
      modelBtn.classList.toggle('is-paid', curModelObj.tier === 'paid');
      modelBtn.title = `Model đang chọn: ${curModelObj.label || curModelId} (Bấm để đổi Model)`;
    }
    if (modelPop) {
      modelPop.style.display = chatState.modelMenuOpen ? 'flex' : 'none';
    }

    if (ctxPill) ctxPill.classList.toggle('is-active', Boolean(chatState.attachContext));
    if (ctxTxt) {
      ctxTxt.textContent = chatState.attachContext
        ? `Kèm: ${getCurrentWorkspaceLabelShort()}`
        : 'Đính kèm trang';
    }
    if (clearBtn) {
      const hasMsgs = (chatState.activeThread?.messages?.length || 0) > 0;
      clearBtn.style.display = hasMsgs ? 'inline-flex' : 'none';
    }
  }

  function renderAiChatModelSelect() {
    const listEl = document.getElementById('aiChatModelList');
    syncAiChatShellUi();
    if (!listEl) return;

    const freeModels = chatState.models.filter((m) => m.tier !== 'paid');
    const paidModels = chatState.models.filter((m) => m.tier === 'paid');
    const cur = chatState.selectedModel || 'gemini-4-hydrogen';

    const renderGroupRows = (list) =>
      list
        .map((m) => {
          const isAct = m.id === cur;
          const isPaid = m.tier === 'paid';
          const { shortName, hint } = parseModelDisplayParts(m);
          return `
            <button type="button" class="ai-model-opt ${isAct ? 'active' : ''}" role="option" aria-selected="${isAct ? 'true' : 'false'}" onclick="selectAiChatModelFromMenu('${esc(m.id)}')">
              <div class="ai-model-opt-main">
                <div class="ai-model-opt-name">${esc(shortName)}</div>
                <div class="ai-model-opt-sub">${esc(hint)}</div>
              </div>
              <div class="ai-model-opt-right">
                <span class="ai-model-tier-badge ${isPaid ? 'is-paid' : 'is-free'}">${isPaid ? 'PAID' : 'FREE'}</span>
                <span class="ai-model-check">${
                  isAct
                    ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>'
                    : ''
                }</span>
              </div>
            </button>
          `;
        })
        .join('');

    let html = '';
    if (freeModels.length > 0) {
      html += `<div class="ai-model-group-label">Miễn phí • Free Tier ($0)</div>${renderGroupRows(freeModels)}`;
    }
    if (paidModels.length > 0) {
      html += `<div class="ai-model-group-label" style="margin-top:4px;">Trả phí • Paid Tier (Billing)</div>${renderGroupRows(paidModels)}`;
    }
    listEl.innerHTML = html;
  }

  function renderAiChatHistoryDrawer() {
    const drawer = document.getElementById('aiChatHistoryDrawer');
    if (!drawer) return;

    const list = (chatState.threads || []).filter((t) => Number(t?.messageCount || 0) > 0);
    if (list.length === 0) {
      drawer.innerHTML = `<div style="font-size:12px;color:var(--text-muted);padding:8px;text-align:center;">Chưa có đoạn chat nào được lưu.</div>`;
      return;
    }

    drawer.innerHTML = list
      .map((t) => {
        const isAct = t.id === chatState.activeThread?.id;
        return `
          <div class="ai-chat-thread-item ${isAct ? 'active' : ''}" onclick="switchAiChatThread('${esc(t.id)}')">
            <div style="min-width:0;flex:1;">
              <div style="font-size:12.3px;font-weight:600;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${isAct ? '● ' : ''}${esc(t.title || 'Đoạn chat mới')}
              </div>
              <div style="font-size:10.5px;color:var(--text-muted);margin-top:1px;">
                <code>${esc(t.model || 'gemini-4-hydrogen')}</code> • ${fmtNum(t.messageCount || 0)} tin • ${esc(fmtChatDateShort(t.updatedAt))}
              </div>
            </div>
            <button type="button" class="mini-icon-btn" style="height:22px;padding:0 6px;color:var(--err-text);" onclick="deleteAiChatThreadUi(event, '${esc(t.id)}')" title="Xóa đoạn chat này">×</button>
          </div>
        `;
      })
      .join('');
  }

  function renderAiChatBody(scrollToBottom = true) {
    const body = document.getElementById('aiChatBody');
    if (!body) return;

    const msgs = chatState.activeThread?.messages || [];
    const isReady = state.providers?.gemini ? Boolean(state.providers.gemini.configured) : chatState.geminiConfigured;

    if (msgs.length === 0 && !chatState.isSending) {
      body.innerHTML = `
        <div class="ai-chat-welcome">
          <div class="ai-chat-empty-spark">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" aria-hidden="true">
              <path d="M12 2.5L14.35 8.65L20.5 11L14.35 13.35L12 19.5L9.65 13.35L3.5 11L9.65 8.65L12 2.5Z" fill="currentColor"/>
              <path d="M19 15.5L19.9 17.9L22.3 18.8L19.9 19.7L19 22.1L18.1 19.7L15.7 18.8L18.1 17.9L19 15.5Z" fill="currentColor" opacity="0.72"/>
            </svg>
          </div>
          <div class="ai-chat-greet">${esc(getTimeGreetingVi())}</div>
          <div class="ai-chat-hero-title">
            Cần phân tích SEO hay nội dung?<br/>
            <span class="ai-chat-hero-accent">Trò chuyện cùng Gemini ngay!</span>
          </div>
          <div class="ai-chat-hero-desc">
            Hỗ trợ nghiên cứu từ khóa, phân tích trực tiếp bảng số liệu đang mở và biên tập nội dung nhanh chóng.
            ${!isReady ? `<br/><a href="javascript:void(0)" onclick="window.openSettingsModal?.('gemini')" style="color:var(--warn-text);font-weight:700;">⚠️ Bấm vào đây để thêm khóa Gemini API trước khi chat →</a>` : ''}
          </div>
        </div>
      `;
      syncAiChatShellUi();
      return;
    }

    const htmlList = msgs.map((m) => {
      const isUser = m.role === 'user';
      if (isUser) {
        return `
          <div class="ai-msg-row is-user">
            <div class="ai-msg-bubble">${esc(m.text)}</div>
            <div class="ai-msg-meta">
              ${m.hasContext ? `<span>📎 ${esc(m.contextLabel || 'Kèm dữ liệu trang')}</span> • ` : ''}
              <span>${esc(fmtChatTime(m.createdAt))}</span>
            </div>
          </div>
        `;
      }
      const encText = encodeURIComponent(m.text || '');
      const fallbackNote = m.fallbackFrom
        ? ` <span title="Máy chủ Google của ${esc(m.fallbackFrom)} đang quá tải tạm thời (High Demand), hệ thống đã tự động chuyển sang ${esc(m.model)} để trả lời ngay không gián đoạn">(dự phòng khi ${esc(m.fallbackFrom)} quá tải)</span>`
        : '';
      const accBadge = m.accountLabel
        ? `<span>•</span><span title="${m.rotatedAccount ? 'Đã tự động xoay vòng sang khóa này do khóa trước chạm giới hạn' : 'Khóa API đã trả lời lượt này'}">${m.rotatedAccount ? '↻ ' : ''}${esc(m.accountLabel)}</span>`
        : '';
      return `
        <div class="ai-msg-row is-model">
          <div class="ai-msg-bubble">${renderAiMarkdownHtml(m.text)}</div>
          <div class="ai-msg-meta">
            <span>✨ ${esc(m.model || chatState.selectedModel)}${fallbackNote}</span>
            ${accBadge}
            <span>•</span>
            <span>${esc(fmtChatTime(m.createdAt))}</span>
            <button type="button" class="ai-msg-copy-btn" onclick="copyAiRawEncoded(event, '${encText}')">📋 Copy</button>
          </div>
        </div>
      `;
    });

    if (chatState.isSending) {
      htmlList.push(`
        <div class="ai-msg-row is-model">
          <div class="ai-msg-bubble" style="display:inline-flex;align-items:center;gap:9px;">
            <div class="ai-typing-dots"><span></span><span></span><span></span></div>
            <span style="font-size:12px;color:var(--text-muted);">Đang phản hồi (${esc(chatState.selectedModel)})...</span>
          </div>
        </div>
      `);
    }

    body.innerHTML = htmlList.join('');
    syncAiChatShellUi();
    if (scrollToBottom) {
      body.scrollTop = body.scrollHeight;
    }
  }

  // ==========================================================================
  // Server Sync & Actions
  // ==========================================================================

  async function initAiChatFromServer(forceRefreshModels = false) {
    try {
      const storedKey = window.localStorage?.getItem(LS_THREAD_ID_KEY) || '';
      const hasActiveSaved =
        chatState.activeThread?.id && (chatState.activeThread?.messages?.length || 0) > 0;
      const savedId = hasActiveSaved ? chatState.activeThread.id : storedKey;
      const qs = new URLSearchParams();
      if (savedId) qs.set('threadId', savedId);
      if (forceRefreshModels) qs.set('refreshModels', '1');

      const res = await apiFetch(`/api/gemini/chat/init?${qs.toString()}`);
      chatState.initialized = true;
      chatState.geminiConfigured = Boolean(res.gemini?.configured);
      if (res.geminiPool) state.geminiPool = res.geminiPool;
      if (res.gemini && state.providers) state.providers.gemini = res.gemini;
      if (Array.isArray(res.models) && res.models.length > 0) {
        chatState.models = res.models;
      }
      if (res.providers) core.updateProviderBadges?.(res.providers);
      if (Array.isArray(res.threads)) {
        chatState.threads = res.threads.filter((t) => Number(t?.messageCount || 0) > 0);
      }
      if (res.activeThread && res.activeThread.id && (res.activeThread.messages?.length || 0) > 0) {
        chatState.activeThread = res.activeThread;
        chatState.selectedModel = res.activeThread.model || chatState.selectedModel || 'gemini-4-hydrogen';
      } else {
        const nextModel = res.activeThread?.model || chatState.selectedModel || 'gemini-4-hydrogen';
        chatState.selectedModel = nextModel;
        chatState.activeThread = buildBlankChatDraft(nextModel);
      }
      if (chatState.threads.length === 0 && chatState.historyDrawerOpen) {
        chatState.historyDrawerOpen = false;
      }
      persistLocalCache();
      renderAiChatModelSelect();
      renderAiChatHistoryDrawer();
      renderAiChatBody(true);
    } catch {
      // Keep local cache usable even if server hasn't responded yet
    }
  }

  function toggleAiChatPanel(forceState) {
    chatState.isOpen = typeof forceState === 'boolean' ? forceState : !chatState.isOpen;
    if (!chatState.isOpen) chatState.modelMenuOpen = false;
    try {
      window.localStorage?.setItem(LS_OPEN_KEY, chatState.isOpen ? '1' : '0');
    } catch {}
    syncAiChatShellUi();
    if (chatState.isOpen) {
      renderAiChatBody(true);
      if (!chatState.initialized) {
        initAiChatFromServer(false);
      }
      setTimeout(() => document.getElementById('inpAiChatPrompt')?.focus(), 80);
    }
  }

  function toggleAiChatExpand() {
    chatState.isExpanded = !chatState.isExpanded;
    try {
      window.localStorage?.setItem(LS_WIDE_KEY, chatState.isExpanded ? '1' : '0');
    } catch {}
    syncAiChatShellUi();
  }

  function toggleAiChatHistoryDrawer() {
    chatState.historyDrawerOpen = !chatState.historyDrawerOpen;
    if (chatState.historyDrawerOpen) chatState.modelMenuOpen = false;
    renderAiChatHistoryDrawer();
    syncAiChatShellUi();
  }

  function toggleAiChatModelMenu(event) {
    event?.stopPropagation();
    chatState.modelMenuOpen = !chatState.modelMenuOpen;
    if (chatState.modelMenuOpen) {
      chatState.historyDrawerOpen = false;
      renderAiChatModelSelect();
    } else {
      syncAiChatShellUi();
    }
  }

  async function selectAiChatModelFromMenu(modelId) {
    chatState.modelMenuOpen = false;
    await onChangeAiChatModel(modelId);
    renderAiChatModelSelect();
    document.getElementById('inpAiChatPrompt')?.focus();
  }

  async function refreshAiChatModelsUi(event) {
    event?.stopPropagation();
    await initAiChatFromServer(true);
    chatState.modelMenuOpen = true;
    renderAiChatModelSelect();
    showToast('Đã cập nhật danh sách Model Gemini AI mới nhất!', 'success');
  }

  function onToggleAiChatAttachCtx(checked) {
    chatState.attachContext = Boolean(checked);
    try {
      window.localStorage?.setItem(LS_CTX_KEY, chatState.attachContext ? '1' : '0');
    } catch {}
    syncAiChatShellUi();
  }

  function toggleAiChatAttachCtx() {
    onToggleAiChatAttachCtx(!chatState.attachContext);
  }

  async function onChangeAiChatModel(newModel) {
    if (!newModel) return;
    chatState.selectedModel = newModel;
    if (chatState.activeThread) {
      chatState.activeThread.model = newModel;
    }
    persistLocalCache();
    if (chatState.activeThread?.id) {
      try {
        const res = await apiFetch(`/api/gemini/chat/threads/${encodeURIComponent(chatState.activeThread.id)}`, {
          method: 'PATCH',
          body: { model: newModel },
        });
        if (Array.isArray(res.threads)) chatState.threads = res.threads;
        persistLocalCache();
      } catch {}
    }
  }

  async function startNewAiChatThread() {
    if (chatState.isSending) return;
    chatState.historyDrawerOpen = false;
    chatState.modelMenuOpen = false;
    chatState.activeThread = buildBlankChatDraft(chatState.selectedModel || 'gemini-4-hydrogen');
    persistLocalCache();
    renderAiChatHistoryDrawer();
    renderAiChatBody(true);
    document.getElementById('inpAiChatPrompt')?.focus();
  }

  async function switchAiChatThread(threadId) {
    if (!threadId || chatState.isSending) return;
    try {
      const res = await apiFetch(`/api/gemini/chat/threads/${encodeURIComponent(threadId)}`);
      if (res.geminiPool) state.geminiPool = res.geminiPool;
      if (res.providers) core.updateProviderBadges?.(res.providers);
      if (res.activeThread) {
        chatState.activeThread = res.activeThread;
        chatState.selectedModel = res.activeThread.model || chatState.selectedModel;
      }
      if (Array.isArray(res.threads)) {
        chatState.threads = res.threads.filter((t) => Number(t?.messageCount || 0) > 0);
      }
      chatState.historyDrawerOpen = false;
      persistLocalCache();
      renderAiChatModelSelect();
      renderAiChatHistoryDrawer();
      renderAiChatBody(true);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function deleteAiChatThreadUi(event, threadId) {
    event?.stopPropagation();
    if (!threadId || chatState.isSending) return;
    const targetEntry = (chatState.threads || []).find((t) => t.id === threadId);
    const hasMessages = !targetEntry || Number(targetEntry.messageCount || 0) > 0;
    if (hasMessages && !confirm('Xóa đoạn hội thoại này khỏi lịch sử?')) return;

    const wasViewingDraft =
      !chatState.activeThread?.id && (chatState.activeThread?.messages?.length || 0) === 0;
    const currentActiveId = wasViewingDraft ? '__draft__' : chatState.activeThread?.id || '';

    try {
      const qs = currentActiveId ? `?activeId=${encodeURIComponent(currentActiveId)}` : '';
      const res = await apiFetch(`/api/gemini/chat/threads/${encodeURIComponent(threadId)}${qs}`, {
        method: 'DELETE',
      });
      if (res.geminiPool) state.geminiPool = res.geminiPool;
      if (res.providers) core.updateProviderBadges?.(res.providers);
      if (Array.isArray(res.threads)) {
        chatState.threads = res.threads.filter((t) => Number(t?.messageCount || 0) > 0);
      } else {
        chatState.threads = (chatState.threads || []).filter(
          (t) => t.id !== threadId && Number(t?.messageCount || 0) > 0
        );
      }

      if (wasViewingDraft) {
        chatState.activeThread = buildBlankChatDraft(chatState.selectedModel);
      } else if (!currentActiveId || currentActiveId === threadId) {
        if (res.activeThread && res.activeThread.id && (res.activeThread.messages?.length || 0) > 0) {
          chatState.activeThread = res.activeThread;
          chatState.selectedModel = res.activeThread.model || chatState.selectedModel;
        } else {
          chatState.activeThread = buildBlankChatDraft(chatState.selectedModel);
        }
      }

      // Close the top history drawer automatically once the last thread is deleted
      if (chatState.threads.length === 0) {
        chatState.historyDrawerOpen = false;
      }

      persistLocalCache();
      renderAiChatModelSelect();
      renderAiChatHistoryDrawer();
      renderAiChatBody(true);
      syncAiChatShellUi();
      showToast('Đã xóa đoạn chat.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function clearCurrentAiChatMessages() {
    if (chatState.isSending) return;
    if (!(chatState.activeThread?.messages?.length > 0)) return;
    if (!confirm('Làm trống toàn bộ tin nhắn trong đoạn chat hiện tại?')) return;
    try {
      if (chatState.activeThread?.id) {
        const res = await apiFetch(`/api/gemini/chat/threads/${encodeURIComponent(chatState.activeThread.id)}`, {
          method: 'PATCH',
          body: { clearMessages: true, title: 'Đoạn chat mới' },
        });
        if (Array.isArray(res.threads)) {
          chatState.threads = res.threads.filter((t) => Number(t?.messageCount || 0) > 0);
        }
      }
      chatState.activeThread = buildBlankChatDraft(chatState.selectedModel);
      if (chatState.threads.length === 0) {
        chatState.historyDrawerOpen = false;
      }
      persistLocalCache();
      renderAiChatHistoryDrawer();
      renderAiChatBody(true);
      syncAiChatShellUi();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function autoResizeAiChatInput(el) {
    if (!el) return;
    el.style.height = '24px';
    const nextH = Math.min(110, Math.max(24, el.scrollHeight));
    el.style.height = `${nextH}px`;
    el.style.overflowY = el.scrollHeight > 110 ? 'auto' : 'hidden';
  }

  function onAiChatInputKeydown(event) {
    if (event.key === 'Escape' && chatState.modelMenuOpen) {
      event.preventDefault();
      chatState.modelMenuOpen = false;
      syncAiChatShellUi();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitAiChatMessage();
    }
  }

  async function submitAiChatMessage(overridePrompt = '') {
    if (chatState.isSending) return;
    const inp = document.getElementById('inpAiChatPrompt');
    const sendBtn = document.getElementById('btnAiChatSend');
    const message = String(overridePrompt || inp?.value || '').trim();
    if (!message) {
      inp?.focus();
      return;
    }

    let pageContext = '';
    let contextLabel = '';
    if (chatState.attachContext) {
      const snap = buildCurrentWorkspaceContextSummary();
      pageContext = snap.text || '';
      contextLabel = snap.label || '';
    }

    // Optimistic append user message immediately
    const tempUserMsg = {
      id: `tmp_${Date.now()}`,
      role: 'user',
      text: message,
      hasContext: Boolean(pageContext),
      contextLabel,
      createdAt: Date.now(),
    };
    if (!Array.isArray(chatState.activeThread.messages)) {
      chatState.activeThread.messages = [];
    }
    const prevMessagesBackup = [...chatState.activeThread.messages];
    chatState.activeThread.messages.push(tempUserMsg);

    if (!overridePrompt && inp) {
      inp.value = '';
      inp.style.height = '24px';
      inp.style.overflowY = 'hidden';
    }
    chatState.modelMenuOpen = false;

    chatState.isSending = true;
    if (sendBtn) sendBtn.disabled = true;
    renderAiChatBody(true);

    try {
      const res = await apiFetch('/api/gemini/chat/send', {
        method: 'POST',
        body: {
          threadId: chatState.activeThread?.id || '',
          model: chatState.selectedModel || 'gemini-4-hydrogen',
          message,
          pageContext,
          contextLabel,
        },
      });
      if (res.geminiPool) state.geminiPool = res.geminiPool;
      if (res.providers) core.updateProviderBadges?.(res.providers);
      if (res.activeThread) {
        chatState.activeThread = res.activeThread;
        chatState.selectedModel = res.activeThread.model || chatState.selectedModel;
      }
      if (Array.isArray(res.threads)) {
        chatState.threads = res.threads;
      }
      chatState.isSending = false;
      persistLocalCache();
      renderAiChatModelSelect();
      renderAiChatHistoryDrawer();
      renderAiChatBody(true);
    } catch (err) {
      // Rollback optimistic message & restore text into input so user doesn't lose typing!
      chatState.activeThread.messages = prevMessagesBackup;
      chatState.isSending = false;
      if (inp && !inp.value) {
        inp.value = message;
        autoResizeAiChatInput(inp);
      }
      renderAiChatBody(true);
      showToast(err.message, 'error');
    } finally {
      chatState.isSending = false;
      if (sendBtn) sendBtn.disabled = false;
      inp?.focus();
    }
  }

  function runAiQuickActionCard(actionKey) {
    const inp = document.getElementById('inpAiChatPrompt');
    if (actionKey === 'analyze_screen') {
      onToggleAiChatAttachCtx(true);
      const snap = buildCurrentWorkspaceContextSummary();
      if (!snap.text) {
        if (inp) {
          inp.value = 'Hãy gợi ý quy trình phân tích từ khóa và tối ưu SEO ưu tiên cho website thương mại điện tử của tôi.';
          autoResizeAiChatInput(inp);
          inp.focus();
        }
        showToast('Chưa có bảng dữ liệu nào đang tải trên màn hình — hãy bấm tra cứu hoặc gửi câu hỏi trực tiếp!', 'info');
        return;
      }
      submitAiChatMessage(
        `Dựa trên dữ liệu ${snap.label} đang mở trên màn hình, hãy phân tích ngắn gọn các điểm nổi bật nhất, các rủi ro/điểm nghẽn cần xử lý và đề xuất 3 hành động SEO ưu tiên mang lại hiệu quả nhanh nhất.`
      );
      return;
    }

    if (actionKey === 'outline_seo') {
      if (inp) {
        inp.value = 'Hãy lập dàn ý chi tiết (H1, H2, H3), kèm 3 phương án Title & Meta Description tối ưu CTR cho từ khóa chính: ';
        autoResizeAiChatInput(inp);
        inp.focus();
      }
      return;
    }

    if (actionKey === 'cluster_plan') {
      onToggleAiChatAttachCtx(true);
      const snap = buildCurrentWorkspaceContextSummary();
      if (snap.text && (state.workspaceMode === 'quick' || state.activeProject)) {
        submitAiChatMessage(
          'Dựa trên danh sách từ khóa đang mở trên màn hình, hãy tư vấn cách chia nhóm trang đích (Trang Danh mục, Trang Bộ lọc, Trang Sản phẩm SKU và Bài viết Blog) để không bị ăn thịt từ khóa (Cannibalization).'
        );
      } else if (inp) {
        inp.value = 'Tư vấn cách phân chia từ khóa vào trang Danh mục, Bộ lọc, Sản phẩm SKU và Blog chống trùng lặp URL cho nhóm chủ đề: ';
        autoResizeAiChatInput(inp);
        inp.focus();
      }
    }
  }

  function sendQuickChipPrompt(text) {
    const inp = document.getElementById('inpAiChatPrompt');
    if (text.endsWith(': ')) {
      if (inp) {
        inp.value = text;
        autoResizeAiChatInput(inp);
        inp.focus();
      }
      return;
    }
    submitAiChatMessage(text);
  }

  function copyAiRawEncoded(event, encodedStr) {
    event?.stopPropagation();
    copyTextToClipboard(decodeURIComponent(encodedStr))
      .then(() => showToast('Đã sao chép nội dung!', 'success'))
      .catch(() => showToast('Không thể sao chép.', 'error'));
  }

  // Close upward model menu when clicking outside or pressing Escape
  document.addEventListener('click', (e) => {
    if (!chatState.modelMenuOpen) return;
    const pop = document.getElementById('aiChatModelPopover');
    const trig = document.getElementById('btnAiChatModelTrigger');
    if (pop?.contains(e.target) || trig?.contains(e.target)) return;
    chatState.modelMenuOpen = false;
    syncAiChatShellUi();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chatState.modelMenuOpen) {
      chatState.modelMenuOpen = false;
      syncAiChatShellUi();
    }
  });

  // Boot widget immediately with cached state (0ms across F5), then sync SQLite in background
  hydrateLocalCache();
  renderAiChatModelSelect();
  renderAiChatBody(false);
  syncAiChatShellUi();
  setTimeout(() => initAiChatFromServer(false), 120);

  Object.assign(window, {
    toggleAiChatPanel,
    toggleAiChatExpand,
    toggleAiChatHistoryDrawer,
    toggleAiChatModelMenu,
    selectAiChatModelFromMenu,
    refreshAiChatModelsUi,
    onToggleAiChatAttachCtx,
    toggleAiChatAttachCtx,
    onChangeAiChatModel,
    startNewAiChatThread,
    switchAiChatThread,
    deleteAiChatThreadUi,
    clearCurrentAiChatMessages,
    autoResizeAiChatInput,
    onAiChatInputKeydown,
    submitAiChatMessage,
    runAiQuickActionCard,
    sendQuickChipPrompt,
    copyAiRawEncoded,
    renderAiMarkdownHtml,
    refreshAiChatModelsCatalog: () => initAiChatFromServer(true),
    syncAiChatWorkspaceBadge: syncAiChatShellUi,
  });
})();

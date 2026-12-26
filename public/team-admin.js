/* global document, window, confirm */

(function initTeamAdminAndRbacModule() {
  const core = window.__kpCore;
  if (!core) return;

  const {
    state,
    apiFetch,
    showToast,
    fmtNum,
    esc,
    copyTextToClipboard,
    openQuickInputDialog,
    enterQuickCleanWorkspace,
    enterSerpListWorkspace,
  } = core;

  const teamUi = {
    tab: 'users', // 'users' | 'usage'
    overview: null,
    editingUserId: '', // '' = create mode, 'usr_...' = edit mode
    formOpen: false,
    draftRole: 'seo',
    draftPerms: null,
  };

  const ROLE_BADGE_MAP = {
    admin: { label: 'Admin', cls: 'is-admin' },
    seo: { label: 'SEO Team', cls: 'is-seo' },
    content: { label: 'Content / CTV', cls: 'is-content' },
    custom: { label: 'Tùy chỉnh', cls: 'is-custom' },
  };

  function getAuth() {
    return state.auth || { isLocal: true, isAdmin: true, authMode: 'local_admin', user: null };
  }

  function isAdminUser() {
    return Boolean(getAuth().isAdmin);
  }

  function getUserPerms() {
    return getAuth().user?.permissions || {};
  }

  function fmtDateShort(ts) {
    if (!ts) return 'Chưa đăng nhập';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '—';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${hh}:${mm} ${dd}/${mo}`;
  }

  function hydrateAuthStateFromHealth(health) {
    state.auth = health?.auth || {
      isLocal: !health?.isRemote,
      isAdmin: true,
      authMode: 'local_admin',
      user: { id: 'local_admin', username: 'admin', displayName: 'Chủ máy (Local)', role: 'admin', permissions: {} },
      todayUsage: null,
      teamUsersCount: 0,
    };
    applyCurrentUserPermissionsUi();
  }

  function setElVisible(selectorOrEl, visible, displayVal = '') {
    const el = typeof selectorOrEl === 'string' ? document.querySelector(selectorOrEl) : selectorOrEl;
    if (!el) return;
    el.style.display = visible ? displayVal : 'none';
  }

  function setAllVisible(selector, visible) {
    document.querySelectorAll(selector).forEach((el) => {
      el.style.display = visible ? '' : 'none';
    });
  }

  function applyCurrentUserPermissionsUi() {
    const auth = getAuth();
    const isAdmin = Boolean(auth.isAdmin);
    const p = isAdmin
      ? {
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
          dailyRankLimit: -1,
          maxRankDepth: 100,
          dailyYtSerpLimit: -1,
        }
      : auth.user?.permissions || {};

    document.body.classList.toggle('is-non-admin-user', !isAdmin);
    document.body.classList.toggle('perm-no-ai', !isAdmin && !p.aiFeatures);
    document.body.classList.toggle('perm-no-rank', !isAdmin && !p.rankCheck);
    document.body.classList.toggle('perm-no-export', !isAdmin && !p.canExport);
    document.body.classList.toggle('perm-no-proj-edit', !isAdmin && p.projectsMode !== 'edit');
    document.body.classList.toggle('perm-no-bypass', !isAdmin && !p.allowBypassCache);

    // 1. Sidebar User Identity Card & Team Admin Trigger
    renderSidebarUserBox();

    // 2. Sidebar Navigation Items
    setElVisible('#btnNavQuickMode', Boolean(p.keywords));
    setElVisible('#btnNavSerpListMode', Boolean(p.rankCheck));
    setElVisible('#btnNavYouTubeMode', Boolean(p.youtube || p.youtubeAnalytics));
    setElVisible('#btnNavAdsTransparencyMode', Boolean(p.youtube));
    setElVisible('#btnNavGscMode', Boolean(p.gsc));
    setElVisible('#btnNavGa4Mode', Boolean(p.ga4));
    setElVisible('#btnNavFunnelMode', Boolean(p.fullFunnel));
    setElVisible('#btnNavCustomGa4Mode', Boolean(p.ga4));
    setElVisible('.projects-side-box', p.projectsMode && p.projectsMode !== 'none');

    // Hide empty nav group captions cleanly
    const cap1 = document.querySelectorAll('.quick-nav-stack .nav-group-caption')[0];
    const cap2 = document.querySelectorAll('.quick-nav-stack .nav-group-caption')[1];
    if (cap1) cap1.style.display = p.keywords || p.rankCheck || p.youtube || p.youtubeAnalytics ? '' : 'none';
    if (cap2) cap2.style.display = p.gsc || p.ga4 || p.fullFunnel ? '' : 'none';

    // 3. YouTube Tab 4 & Key Modal Button
    setElVisible('#btnYtTab-my_channel', Boolean(p.youtubeAnalytics));
    setElVisible('#btnOpenYtKeyModal', isAdmin);
    if (!p.youtube && p.youtubeAnalytics) {
      setElVisible('#btnYtTab-expand', false);
      setElVisible('#btnYtTab-bulk_list', false);
      setElVisible('#btnYtTab-channel_outlier', false);
    }

    // 4. AI Features & Floating Chat Widget
    setElVisible('#aiChatWidgetRoot', Boolean(p.aiFeatures));
    if (!p.aiFeatures) {
      setElVisible('#btnAiCluster', false);
      setElVisible('#btnRunFunnelAiAudit', false);
    }

    // 5. Check Rank Depth Ceiling & Topbar Rank Button
    if (!p.rankCheck) {
      setElVisible('#btnSerpTop', false);
    }
    const maxDepth = Number(p.maxRankDepth || 50);
    ['selSerpListDepth', 'selRankDepth'].forEach((selId) => {
      const sel = document.getElementById(selId);
      if (!sel) return;
      Array.from(sel.options).forEach((opt) => {
        const val = Number(opt.value || 50);
        opt.disabled = !isAdmin && val > maxDepth;
        opt.hidden = !isAdmin && val > maxDepth;
      });
      if (!isAdmin && Number(sel.value) > maxDepth) {
        sel.value = String(maxDepth);
      }
    });

    // 6. Export Controls
    if (!p.canExport) {
      setAllVisible('.export-split-wrap', false);
    }

    // 7. Admin-Only System, Settings, OAuth & Destructive Controls
    setElVisible('#btnSidebarOpenSettings', isAdmin);
    setElVisible('.mini-status-strip', isAdmin);
    setAllVisible('.btn-add-proj', isAdmin);
    setAllVisible('.project-del-mini', isAdmin);
    if (!isAdmin) {
      setElVisible('#btnEditActiveProject', false);
      setElVisible('#btnEmptyProjKws', false);
      setElVisible('#btnSaveGscSnapshot', false);
      setElVisible('#btnSaveGa4Snapshot', false);
      setElVisible('#btnSaveAsNewGa4Report', false);
      setElVisible('#btnUpdateGa4SavedReport', false);
      if (p.projectsMode !== 'edit') {
        setElVisible('#btnTopSaveToProj', false);
      }
    }

    // 8. Bypass Cache Checkboxes
    if (!p.allowBypassCache) {
      [
        'chkBypassCache',
        'chkGscBypassCache',
        'chkGa4BypassCache',
        'chkYtChannelBypassCache',
        'chkYtOwnBypassCache',
        'chkYtAdsBypassCache',
        'chkRankBypassCache',
        'chkSerpListBypassCache',
      ].forEach((chkId) => {
        const el = document.getElementById(chkId);
        if (!el) return;
        el.checked = false;
        const lbl = el.closest('label');
        if (lbl) lbl.style.display = 'none';
      });
    }
  }

  function renderSidebarUserBox() {
    const box = document.getElementById('sidebarUserBox');
    if (!box) return;
    const auth = getAuth();
    const u = auth.user || {};
    const isAdmin = Boolean(auth.isAdmin);
    const roleMeta = ROLE_BADGE_MAP[u.role || (isAdmin ? 'admin' : 'seo')] || ROLE_BADGE_MAP.seo;
    const uCnt = Number(auth.teamUsersCount || 0);

    if (isAdmin) {
      box.style.display = 'flex';
      box.innerHTML = `
        <div class="sidebar-user-top">
          <div style="min-width:0;">
            <div class="sidebar-user-name">👑 ${esc(u.displayName || 'Chủ máy (Admin)')}</div>
            <div class="sidebar-user-sub">${auth.isLocal ? 'Truy cập trực tiếp (localhost)' : `Đăng nhập từ xa • @${esc(u.username || 'admin')}`}</div>
          </div>
          <span class="team-role-pill is-admin">Admin</span>
        </div>
        <div class="sidebar-user-actions">
          <button type="button" class="btn-sm btn-secondary" style="flex:1;justify-content:center;" onclick="openTeamAdminModal()" title="Tạo tài khoản đăng nhập riêng, phân quyền từng Website GSC/GA4/YouTube và xem nhật ký Quota của Team">
            <span>👥 Quản lý Team</span>
            <span class="proj-header-count" id="lblSidebarTeamCnt">${fmtNum(uCnt)}</span>
          </button>
          ${
            auth.authMode === 'user_account'
              ? `<button type="button" class="btn-sm btn-secondary" onclick="openChangeMyPasswordUi()" title="Đổi mật khẩu tài khoản của bạn">🔑</button>`
              : ''
          }
        </div>
      `;
      return;
    }

    const perms = u.permissions || {};
    const usage = auth.todayUsage || {};
    const quotaBits = [];
    if (perms.rankCheck && Number(perms.dailyRankLimit) > 0) {
      quotaBits.push(`Rank: ${usage.rank_check || 0}/${perms.dailyRankLimit}`);
    }
    if (perms.youtube && Number(perms.dailyYtSerpLimit) > 0) {
      quotaBits.push(`YT10: ${usage.yt_serp || 0}/${perms.dailyYtSerpLimit}`);
    }

    box.style.display = 'flex';
    box.innerHTML = `
      <div class="sidebar-user-top">
        <div style="min-width:0;">
          <div class="sidebar-user-name">👤 ${esc(u.displayName || u.username)}</div>
          <div class="sidebar-user-sub">@${esc(u.username || '')}${quotaBits.length ? ` • ${quotaBits.join(' | ')}` : ''}</div>
        </div>
        <span class="team-role-pill ${roleMeta.cls}">${esc(roleMeta.label)}</span>
      </div>
      <div class="sidebar-user-actions">
        <button type="button" class="btn-sm btn-secondary" style="flex:1;" onclick="openChangeMyPasswordUi()" title="Đổi mật khẩu đăng nhập cá nhân">🔑 Đổi MK</button>
        <button type="button" class="btn-sm btn-secondary" onclick="remoteLogout()" title="Đăng xuất tài khoản trên thiết bị này">🔒 Thoát</button>
      </div>
    `;
  }

  function enterFirstAllowedWorkspace() {
    const auth = getAuth();
    if (auth.isAdmin) {
      enterQuickCleanWorkspace(false);
      return;
    }
    const p = auth.user?.permissions || {};
    if (p.keywords) {
      enterQuickCleanWorkspace(false);
    } else if (p.rankCheck) {
      enterSerpListWorkspace();
    } else if (p.youtube) {
      window.enterYouTubeWorkspace?.('expand');
    } else if (p.youtubeAnalytics) {
      window.enterYouTubeWorkspace?.('my_channel');
    } else if (p.gsc) {
      window.enterGscWorkspace?.();
    } else if (p.ga4) {
      window.enterGa4StandardWorkspace?.();
    } else if (p.fullFunnel) {
      window.enterFullFunnelWorkspace?.();
    } else if (p.projectsMode && p.projectsMode !== 'none' && state.projects?.length > 0) {
      window.selectProject?.(state.projects[0].id);
    } else {
      enterQuickCleanWorkspace(false);
    }
  }

  // ==========================================================================
  // Self-Service Password Change (For Logged-In User Accounts)
  // ==========================================================================

  async function openChangeMyPasswordUi() {
    const res = await openQuickInputDialog({
      title: '🔑 Đổi Mật khẩu Cá nhân',
      subtitle: 'Sau khi đổi mật khẩu, toàn bộ phiên đăng nhập cũ sẽ tự đăng xuất để bảo vệ tài khoản.',
      confirmText: 'Cập nhật mật khẩu',
      fields: [
        { key: 'currentPassword', label: 'Mật khẩu hiện tại', placeholder: 'Nhập mật khẩu cũ...', required: true },
        { key: 'newPassword', label: 'Mật khẩu mới (tối thiểu 6 ký tự)', placeholder: 'Nhập mật khẩu mới...', required: true },
      ],
    });
    if (!res) return;
    try {
      const data = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: res.currentPassword, newPassword: res.newPassword },
      });
      showToast(data.message || 'Đã đổi mật khẩu thành công!', 'success');
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // ==========================================================================
  // Admin Team Accounts, Per-Website RBAC & Quota Dashboard Modal
  // ==========================================================================

  async function openTeamAdminModal(tab = 'users') {
    if (!isAdminUser()) return;
    teamUi.tab = tab === 'usage' ? 'usage' : 'users';
    teamUi.formOpen = false;
    teamUi.editingUserId = '';
    document.getElementById('teamAdminModal')?.classList.add('open');
    await refreshTeamAdminOverview();
  }

  function switchTeamAdminTab(tab) {
    teamUi.tab = tab === 'usage' ? 'usage' : 'users';
    document.getElementById('btnTeamTab-users')?.classList.toggle('active', teamUi.tab === 'users');
    document.getElementById('btnTeamTab-usage')?.classList.toggle('active', teamUi.tab === 'usage');
    renderTeamAdminModalBody();
  }

  async function refreshTeamAdminOverview() {
    const body = document.getElementById('teamAdminModalBody');
    if (body && !teamUi.overview) {
      body.innerHTML = `<div class="empty-state" style="padding:40px;">⏳ Đang tải danh sách tài khoản &amp; nhật ký Quota...</div>`;
    }
    try {
      const res = await apiFetch('/api/team/overview');
      teamUi.overview = res;
      if (state.auth) {
        state.auth.teamUsersCount = (res.users || []).length;
        renderSidebarUserBox();
      }
      document.getElementById('btnTeamTab-users')?.classList.toggle('active', teamUi.tab === 'users');
      document.getElementById('btnTeamTab-usage')?.classList.toggle('active', teamUi.tab === 'usage');
      renderTeamAdminModalBody();
    } catch (err) {
      if (body) body.innerHTML = `<div class="empty-state" style="color:var(--err-text);">⚠️ ${esc(err.message)}</div>`;
    }
  }

  function clonePresetPerms(role) {
    const presets = teamUi.overview?.presets || {};
    const base = presets[role]?.permissions || presets.seo?.permissions || {};
    return JSON.parse(JSON.stringify(base));
  }

  function startCreateTeamUserForm(presetRole = 'seo') {
    teamUi.formOpen = true;
    teamUi.editingUserId = '';
    teamUi.draftRole = presetRole;
    teamUi.draftPerms = clonePresetPerms(presetRole);
    renderTeamAdminModalBody();
    setTimeout(() => document.getElementById('inpTeamUsername')?.focus(), 40);
  }

  function startEditTeamUserForm(userId) {
    const u = (teamUi.overview?.users || []).find((x) => x.id === userId);
    if (!u) return;
    teamUi.formOpen = true;
    teamUi.editingUserId = u.id;
    teamUi.draftRole = u.role || 'seo';
    teamUi.draftPerms = JSON.parse(JSON.stringify(u.permissions || clonePresetPerms(u.role)));
    renderTeamAdminModalBody();
    setTimeout(() => document.getElementById('inpTeamDisplayName')?.focus(), 40);
  }

  function cancelTeamUserForm() {
    teamUi.formOpen = false;
    teamUi.editingUserId = '';
    renderTeamAdminModalBody();
  }

  function applyTeamRolePresetUi(role) {
    teamUi.draftRole = role;
    teamUi.draftPerms = clonePresetPerms(role);
    renderTeamAdminModalBody();
  }

  function generateRandomTeamPassword() {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789@#';
    let pw = '';
    for (let i = 0; i < 10; i++) {
      pw += chars[Math.floor(Math.random() * chars.length)];
    }
    const inp = document.getElementById('inpTeamPassword');
    if (inp) {
      inp.value = pw;
      inp.type = 'text';
    }
    copyTextToClipboard(pw).then(() => showToast(`Đã tạo & copy mật khẩu "${pw}"!`, 'success'));
  }

  function onTeamScopeAllToggle(scopeKey, checked) {
    if (!teamUi.draftPerms) return;
    teamUi.draftPerms[scopeKey] = checked ? ['*'] : [];
    renderTeamAdminModalBody();
  }

  function onTeamScopeItemToggle(scopeKey, itemVal, checked) {
    if (!teamUi.draftPerms) return;
    let arr = Array.isArray(teamUi.draftPerms[scopeKey]) ? teamUi.draftPerms[scopeKey].filter((x) => x !== '*') : [];
    if (checked) {
      if (!arr.includes(itemVal)) arr.push(itemVal);
    } else {
      arr = arr.filter((x) => x !== itemVal);
    }
    teamUi.draftPerms[scopeKey] = arr;
  }

  function readDraftFormPermsFromDom() {
    const p = { ...(teamUi.draftPerms || clonePresetPerms(teamUi.draftRole)) };
    const chk = (id) => Boolean(document.getElementById(id)?.checked);
    const val = (id) => document.getElementById(id)?.value;

    if (teamUi.draftRole === 'admin') {
      return clonePresetPerms('admin');
    }

    p.keywords = chk('chkTp_keywords');
    p.rankCheck = chk('chkTp_rankCheck');
    p.youtube = chk('chkTp_youtube');
    p.youtubeAnalytics = chk('chkTp_youtubeAnalytics');
    p.gsc = chk('chkTp_gsc');
    p.ga4 = chk('chkTp_ga4');
    p.fullFunnel = chk('chkTp_fullFunnel');
    p.aiFeatures = chk('chkTp_aiFeatures');
    p.canViewGa4Revenue = chk('chkTp_canViewGa4Revenue');
    p.canExport = chk('chkTp_canExport');
    p.allowBypassCache = chk('chkTp_allowBypassCache');
    p.canConnectOwnResources = chk('chkTp_canConnectOwnResources');
    p.projectsMode = val('selTp_projectsMode') || 'none';
    p.dailyRankLimit = Number(val('inpTp_dailyRankLimit') ?? 100);
    p.maxRankDepth = Number(val('selTp_maxRankDepth') || 50);
    p.dailyYtSerpLimit = Number(val('inpTp_dailyYtSerpLimit') ?? 15);
    return p;
  }

  async function saveTeamUserFormUi() {
    const isEdit = Boolean(teamUi.editingUserId);
    const username = String(document.getElementById('inpTeamUsername')?.value || '').trim().toLowerCase();
    const displayName = String(document.getElementById('inpTeamDisplayName')?.value || '').trim();
    const password = String(document.getElementById('inpTeamPassword')?.value || '').trim();
    const permissions = readDraftFormPermsFromDom();

    if (!isEdit && !username) {
      showToast('Vui lòng nhập Tên đăng nhập (VD: seo.nam).', 'error');
      document.getElementById('inpTeamUsername')?.focus();
      return;
    }
    if (!isEdit && password.length < 4) {
      showToast('Vui lòng đặt mật khẩu tối thiểu 4 ký tự cho tài khoản mới.', 'error');
      document.getElementById('inpTeamPassword')?.focus();
      return;
    }

    const btn = document.getElementById('btnSaveTeamUser');
    if (btn) btn.disabled = true;
    try {
      if (isEdit) {
        await apiFetch(`/api/team/users/${encodeURIComponent(teamUi.editingUserId)}`, {
          method: 'PATCH',
          body: {
            displayName,
            role: teamUi.draftRole,
            permissions,
            ...(password ? { newPassword: password } : {}),
          },
        });
        showToast('Đã cập nhật phân quyền tài khoản!', 'success');
      } else {
        await apiFetch('/api/team/users', {
          method: 'POST',
          body: {
            username,
            displayName: displayName || username,
            password,
            role: teamUi.draftRole,
            permissions,
          },
        });
        showToast(`Đã tạo tài khoản "${username}" thành công!`, 'success');
      }
      teamUi.formOpen = false;
      teamUi.editingUserId = '';
      await refreshTeamAdminOverview();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function toggleTeamUserActiveUi(userId, nextActive) {
    try {
      await apiFetch(`/api/team/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: { isActive: Boolean(nextActive) },
      });
      showToast(nextActive ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản & đá văng mọi phiên đang online!', 'success');
      await refreshTeamAdminOverview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function revokeTeamUserSessionsUi(userId, username) {
    try {
      await apiFetch(`/api/team/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: { revokeSessions: true },
      });
      showToast(`Đã buộc đăng xuất mọi thiết bị của @${username}.`, 'success');
      await refreshTeamAdminOverview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function deleteTeamUserUi(userId, username) {
    if (!confirm(`Xóa vĩnh viễn tài khoản "@${username}"? Người này sẽ không thể đăng nhập được nữa.`)) return;
    try {
      await apiFetch(`/api/team/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
      showToast(`Đã xóa tài khoản @${username}.`, 'success');
      await refreshTeamAdminOverview();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderScopeChecklistHtml(scopeKey, title, items, selectedArr, emptyText) {
    const isAll = Array.isArray(selectedArr) && selectedArr.includes('*');
    const selectedSet = new Set(Array.isArray(selectedArr) ? selectedArr : []);
    return `
      <div class="team-scope-box">
        <div class="team-scope-head">
          <span>${esc(title)}</span>
          <label style="display:inline-flex;align-items:center;gap:5px;margin:0;cursor:pointer;font-size:11.5px;color:var(--primary);font-weight:600;">
            <input type="checkbox" style="width:auto;height:auto;" ${isAll ? 'checked' : ''} onchange="onTeamScopeAllToggle('${scopeKey}', this.checked)" />
            <span>Tất cả</span>
          </label>
        </div>
        <div class="team-scope-list">
          ${
            items.length === 0
              ? `<div style="font-size:11.5px;color:var(--text-muted);padding:6px 4px;">${esc(emptyText)}</div>`
              : items
                  .map((it) => {
                    const checked = isAll || selectedSet.has(it.id);
                    return `<label class="team-scope-item ${isAll ? 'is-muted' : ''}">
                      <input type="checkbox" style="width:auto;height:auto;" ${checked ? 'checked' : ''} ${isAll ? 'disabled' : ''} onchange="onTeamScopeItemToggle('${scopeKey}', '${esc(it.id)}', this.checked)" />
                      <span title="${esc(it.label)}">${esc(it.label)}</span>
                    </label>`;
                  })
                  .join('')
          }
        </div>
      </div>
    `;
  }

  function renderTeamUserEditorHtml(ov) {
    const isEdit = Boolean(teamUi.editingUserId);
    const editUser = isEdit ? (ov.users || []).find((u) => u.id === teamUi.editingUserId) : null;
    const role = teamUi.draftRole || 'seo';
    const p = teamUi.draftPerms || clonePresetPerms(role);
    const isAdminDraft = role === 'admin';
    const res = ov.availableResources || {};

    return `
      <div class="team-editor-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
          <div style="font-size:14px;font-weight:750;color:var(--text);">
            ${isEdit ? `✏ Chỉnh sửa quyền tài khoản @${esc(editUser?.username || '')}` : '➕ Tạo Tài khoản Đăng nhập Mới'}
          </div>
          <button type="button" class="btn-sm btn-secondary" onclick="cancelTeamUserForm()">✕ Hủy</button>
        </div>

        <div class="team-form-grid-3">
          <div>
            <label>Tên đăng nhập (không dấu, 3–32 ký tự)</label>
            <input id="inpTeamUsername" value="${esc(editUser?.username || '')}" ${isEdit ? 'disabled' : ''} placeholder="VD: seo.nam, content.linh" autocomplete="off" />
          </div>
          <div>
            <label>Tên hiển thị</label>
            <input id="inpTeamDisplayName" value="${esc(editUser?.displayName || '')}" placeholder="VD: Nam (SEO Team)" autocomplete="off" />
          </div>
          <div>
            <label>${isEdit ? 'Đặt lại Mật khẩu mới (để trống nếu giữ nguyên)' : 'Mật khẩu đăng nhập'}</label>
            <div style="display:flex;gap:6px;">
              <input id="inpTeamPassword" type="text" placeholder="${isEdit ? 'Để trống nếu không đổi' : 'Tối thiểu 4 ký tự...'}" autocomplete="off" style="flex:1;" />
              <button type="button" class="btn-sm btn-secondary" onclick="generateRandomTeamPassword()" title="Tạo mật khẩu ngẫu nhiên &amp; copy">🎲</button>
            </div>
          </div>
        </div>

        <div style="margin:12px 0 10px;">
          <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:6px;">1. Chọn nhanh Vai trò mẫu (sau đó có thể tick chỉnh chi tiết bên dưới):</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="tab-btn ${role === 'content' ? 'active' : ''}" onclick="applyTeamRolePresetUi('content')">🟢 Content / CTV (Chỉ Từ khóa)</button>
            <button type="button" class="tab-btn ${role === 'seo' ? 'active' : ''}" onclick="applyTeamRolePresetUi('seo')">🔵 SEO Team (Nội bộ)</button>
            <button type="button" class="tab-btn ${role === 'admin' ? 'active' : ''}" onclick="applyTeamRolePresetUi('admin')">🔴 Admin (Toàn quyền)</button>
          </div>
        </div>

        ${
          isAdminDraft
            ? `<div class="yt-own-warn-box" style="margin:10px 0;">👑 Tài khoản <b>Admin</b> có toàn quyền quản trị (bao gồm Cài đặt API, Nối/Ngắt Gmail, Tạo/Xóa tài khoản Team và xem toàn bộ Website — chỉ chặn tắt máy chủ từ xa). Hãy tạo ít nhất 1 tài khoản Admin cho chính bạn dùng khi đăng nhập ngoài văn phòng.</div>`
            : `
              <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin:12px 0 6px;">2. Không gian tính năng được phép sử dụng:</div>
              <div class="team-perm-grid">
                <label><input type="checkbox" id="chkTp_keywords" ${p.keywords ? 'checked' : ''} /> 🔍 Tra cứu Từ khóa (Ads × Suggest)</label>
                <label><input type="checkbox" id="chkTp_rankCheck" ${p.rankCheck ? 'checked' : ''} /> 🎯 Check Rank Google</label>
                <label><input type="checkbox" id="chkTp_youtube" ${p.youtube ? 'checked' : ''} /> ▶ Từ khóa YouTube (Tab 1–3)</label>
                <label><input type="checkbox" id="chkTp_youtubeAnalytics" ${p.youtubeAnalytics ? 'checked' : ''} /> 📊 Kênh YouTube của tôi (Tab 4)</label>
                <label><input type="checkbox" id="chkTp_gsc" ${p.gsc ? 'checked' : ''} /> 📈 Search Console (GSC)</label>
                <label><input type="checkbox" id="chkTp_ga4" ${p.ga4 ? 'checked' : ''} /> 📊 Analytics 4 &amp; Báo cáo Tùy chỉnh</label>
                <label><input type="checkbox" id="chkTp_fullFunnel" ${p.fullFunnel ? 'checked' : ''} /> 🔗 Toàn Phễu GSC × GA4</label>
                <label><input type="checkbox" id="chkTp_aiFeatures" ${p.aiFeatures ? 'checked' : ''} /> ✦ AI Quy hoạch &amp; Chat Gemini riêng</label>
              </div>

              <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin:12px 0 6px;">3. Chia đích danh theo Website / Tài sản được phép xem:</div>
              <div class="team-scope-grid">
                ${renderScopeChecklistHtml('allowedGscSites', '📈 Website GSC', res.gscSites || [], p.allowedGscSites, 'Chưa kết nối Website GSC nào')}
                ${renderScopeChecklistHtml('allowedGa4Properties', '📊 GA4 Property', res.ga4Properties || [], p.allowedGa4Properties, 'Chưa kết nối GA4 Property nào')}
                ${renderScopeChecklistHtml('allowedYtChannels', '▶ Kênh YouTube (Tab 4)', res.ytChannels || [], p.allowedYtChannels, 'Chưa kết nối Kênh YouTube nào')}
                ${renderScopeChecklistHtml('allowedProjectIds', '📁 Dự án đã lưu', (res.projects || []).map((pr) => ({ id: pr.id, label: `${pr.name}${pr.domain ? ` (${pr.domain})` : ''}` })), p.allowedProjectIds, 'Chưa có Dự án nào')}
              </div>

              <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin:12px 0 6px;">4. Trần Quota ngày &amp; Quyền dữ liệu nhạy cảm:</div>
              <div class="team-quota-grid">
                <div>
                  <label>Check Rank tối đa / ngày (-1 = không giới hạn)</label>
                  <input id="inpTp_dailyRankLimit" type="number" min="-1" max="10000" value="${Number(p.dailyRankLimit ?? 100)}" />
                </div>
                <div>
                  <label>Độ sâu Check Rank tối đa</label>
                  <select id="selTp_maxRankDepth">
                    <option value="30" ${Number(p.maxRankDepth) === 30 ? 'selected' : ''}>Top 30</option>
                    <option value="50" ${Number(p.maxRankDepth) === 50 ? 'selected' : ''}>Top 50</option>
                    <option value="100" ${Number(p.maxRankDepth) === 100 ? 'selected' : ''}>Top 100</option>
                  </select>
                </div>
                <div>
                  <label>Soi Top 10 YT / ngày (-1 = không giới hạn)</label>
                  <input id="inpTp_dailyYtSerpLimit" type="number" min="-1" max="1000" value="${Number(p.dailyYtSerpLimit ?? 15)}" />
                </div>
                <div>
                  <label>Quyền thao tác trên Dự án</label>
                  <select id="selTp_projectsMode">
                    <option value="none" ${p.projectsMode === 'none' ? 'selected' : ''}>Không thấy Dự án</option>
                    <option value="view" ${p.projectsMode === 'view' ? 'selected' : ''}>Chỉ xem (Read-only)</option>
                    <option value="edit" ${p.projectsMode === 'edit' ? 'selected' : ''}>Xem &amp; Thêm từ khóa (Không xóa)</option>
                  </select>
                </div>
              </div>
              <div class="team-perm-grid" style="margin-top:8px;">
                <label data-tip="Cho phép thành viên tự đăng nhập Gmail để nối thêm Kênh YouTube, Website GSC hoặc GA4 Property của riêng họ (chỉ mở đúng dịch vụ bạn tích ở mục 2; lưu trên Local SSD; Admin vẫn xem được dữ liệu)."><input type="checkbox" id="chkTp_canConnectOwnResources" ${p.canConnectOwnResources ? 'checked' : ''} /> 🔑 Tự kết nối tài nguyên riêng (YT / GSC / GA4)</label>
                <label><input type="checkbox" id="chkTp_canExport" ${p.canExport ? 'checked' : ''} /> 📥 Được Xuất Excel / Copy Sheets</label>
                <label><input type="checkbox" id="chkTp_canViewGa4Revenue" ${p.canViewGa4Revenue ? 'checked' : ''} /> 💰 Được xem Doanh thu (Revenue GA4)</label>
                <label><input type="checkbox" id="chkTp_allowBypassCache" ${p.allowBypassCache ? 'checked' : ''} /> 🔄 Được ép bỏ qua Cache (Gọi mới API)</label>
              </div>
            `
        }

        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
          <button type="button" class="btn-secondary" onclick="cancelTeamUserForm()">Hủy</button>
          <button type="button" id="btnSaveTeamUser" onclick="saveTeamUserFormUi()">💾 ${isEdit ? 'Lưu thay đổi' : 'Tạo Tài khoản'}</button>
        </div>
      </div>
    `;
  }

  function summarizeUserScopeText(u) {
    if (u.role === 'admin') return 'Toàn quyền mọi tính năng & Website';
    const p = u.permissions || {};
    const mods = [];
    if (p.keywords) mods.push('Từ khóa');
    if (p.rankCheck) mods.push(`Rank (${p.dailyRankLimit < 0 ? '∞' : p.dailyRankLimit}/N • Top ${p.maxRankDepth})`);
    if (p.youtube) mods.push('YouTube');
    if (p.youtubeAnalytics) mods.push(`YT Kênh (${p.allowedYtChannels?.includes('*') ? 'Tất cả' : (p.allowedYtChannels?.length || 0)})`);
    if (p.gsc) mods.push(`GSC (${p.allowedGscSites?.includes('*') ? 'Tất cả' : (p.allowedGscSites?.length || 0)} web)`);
    if (p.ga4) mods.push(`GA4 (${p.allowedGa4Properties?.includes('*') ? 'Tất cả' : (p.allowedGa4Properties?.length || 0)} prop)`);
    if (p.fullFunnel) mods.push('Toàn Phễu');
    if (p.projectsMode && p.projectsMode !== 'none') mods.push(`Dự án (${p.projectsMode === 'edit' ? 'Sửa' : 'Xem'})`);
    if (p.canConnectOwnResources) mods.push('🔑 Tự nối riêng');
    return mods.join(' • ') || 'Chưa cấp quyền nào';
  }

  function renderTeamAdminModalBody() {
    const body = document.getElementById('teamAdminModalBody');
    const ov = teamUi.overview;
    if (!body || !ov) return;

    const storageStrip = `
      <div class="team-storage-strip">
        <span>☁️ <b>Core / Admin DB:</b> <code>${esc(ov.coreStorage?.path || 'data/keyword-planner.sqlite')}</code></span>
        <span>⚡ <b>Team Local SSD DB (3A):</b> <code>${esc(ov.teamStorage?.path || '')}</code></span>
      </div>
    `;

    if (teamUi.tab === 'usage') {
      const users = ov.users || [];
      const usageMap = ov.usageSummary?.byUser || {};
      const rows = [
        { id: 'local_admin', username: 'local_admin', displayName: 'Chủ máy (Local Admin)', role: 'admin' },
        ...users,
      ];

      const trs = rows
        .map((u) => {
          const st = usageMap[u.id] || { today: {}, week: {}, lastActiveAt: 0 };
          const td = st.today || {};
          const wk = st.week || {};
          const rMeta = ROLE_BADGE_MAP[u.role] || ROLE_BADGE_MAP.seo;
          return `<tr>
            <td><b>${esc(u.displayName || u.username)}</b><div style="font-size:11px;color:var(--text-muted);">@${esc(u.username)}</div></td>
            <td><span class="team-role-pill ${rMeta.cls}">${esc(rMeta.label)}</span></td>
            <td class="num"><b>${fmtNum(td.ads_lookup || 0)}</b> <span style="color:var(--text-muted);font-size:11px;">(${fmtNum(wk.ads_lookup || 0)})</span></td>
            <td class="num"><b style="color:var(--primary)">${fmtNum(td.rank_check || 0)}</b> <span style="color:var(--text-muted);font-size:11px;">(${fmtNum(wk.rank_check || 0)})</span></td>
            <td class="num"><b style="color:#dc2626">${fmtNum(td.yt_serp || 0)}</b> <span style="color:var(--text-muted);font-size:11px;">(${fmtNum(wk.yt_serp || 0)})</span></td>
            <td class="num"><b>${fmtNum(td.gemini_ai || 0)}</b> <span style="color:var(--text-muted);font-size:11px;">(${fmtNum(wk.gemini_ai || 0)})</span></td>
            <td class="num"><b>${fmtNum((td.gsc_query || 0) + (td.ga4_query || 0))}</b> <span style="color:var(--text-muted);font-size:11px;">(${fmtNum((wk.gsc_query || 0) + (wk.ga4_query || 0))})</span></td>
            <td style="font-size:11.5px;color:var(--text-secondary);white-space:nowrap;">${st.lastActiveAt ? fmtDateShort(st.lastActiveAt) : '—'}</td>
          </tr>`;
        })
        .join('');

      body.innerHTML = `
        ${storageStrip}
        <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 8px;">
          <span style="font-size:12.5px;color:var(--text-secondary);">Số hiển thị: <b>Hôm nay (${esc(ov.usageSummary?.todayKey || '')})</b> <span style="color:var(--text-muted);">(Trong ngoặc: Tổng 7 ngày gần nhất)</span></span>
          <button type="button" class="btn-sm btn-secondary" onclick="refreshTeamAdminOverview()">↻ Làm mới</button>
        </div>
        <div class="team-table-wrap">
          <table class="team-compact-table">
            <colgroup>
              <col style="width:23%" />
              <col style="width:12%" />
              <col style="width:10%" />
              <col style="width:13%" />
              <col style="width:11%" />
              <col style="width:9%" />
              <col style="width:10%" />
              <col style="width:12%" />
            </colgroup>
            <thead>
              <tr>
                <th>Tài khoản</th>
                <th>Vai trò</th>
                <th class="num">Ads</th>
                <th class="num">Check Rank</th>
                <th class="num">YT Top 10</th>
                <th class="num">Gemini</th>
                <th class="num">GSC/GA4</th>
                <th>Hoạt động</th>
              </tr>
            </thead>
            <tbody>${trs}</tbody>
          </table>
        </div>
      `;
      return;
    }

    const users = ov.users || [];
    const hasAdminRemote = users.some((u) => u.role === 'admin' && u.isActive);
    const usageMap = ov.usageSummary?.byUser || {};
    const teamOAuthMap = ov.teamOAuthByUser || {};

    const usersRows =
      users.length === 0
        ? `<tr><td colspan="5" style="padding:28px;text-align:center;color:var(--text-muted);">Chưa có tài khoản Team nào. Khi bạn tạo tài khoản đầu tiên, màn hình truy cập từ xa qua Subdomain sẽ tự chuyển sang đăng nhập <b>Tên đăng nhập + Mật khẩu</b> theo từng người.</td></tr>`
        : users
            .map((u) => {
              const rMeta = ROLE_BADGE_MAP[u.role] || ROLE_BADGE_MAP.seo;
              const td = usageMap[u.id]?.today || {};
              const ownOAuth = teamOAuthMap[u.id] || null;
              const ownBits = [];
              if (ownOAuth?.ytAccounts) ownBits.push(`${ownOAuth.ytChannels || ownOAuth.ytAccounts} Kênh YT`);
              if (ownOAuth?.gscAccounts) ownBits.push(`${ownOAuth.gscSites || ownOAuth.gscAccounts} GSC`);
              if (ownOAuth?.ga4Accounts) ownBits.push(`${ownOAuth.ga4Properties || ownOAuth.ga4Accounts} GA4`);
              const ownResHtml =
                ownBits.length > 0
                  ? `<div style="font-size:11px;color:var(--ok-text);margin-top:3px;font-weight:600;">🔗 Đã tự nối riêng: ${esc(ownBits.join(' • '))}</div>`
                  : '';
              return `<tr>
                <td>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <b>${esc(u.displayName || u.username)}</b>
                    <span class="team-role-pill ${rMeta.cls}">${esc(rMeta.label)}</span>
                    ${!u.isActive ? '<span class="status-pop-badge off" style="font-size:10.5px;">Đã khóa</span>' : '<span class="status-pop-badge on" style="font-size:10.5px;">Hoạt động</span>'}
                  </div>
                  <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">@${esc(u.username)} • Đăng nhập cuối: ${fmtDateShort(u.lastLoginAt)}</div>
                </td>
                <td style="font-size:12px;color:var(--text-secondary);max-width:340px;line-height:1.45;">
                  <div>${esc(summarizeUserScopeText(u))}</div>
                  ${ownResHtml}
                </td>
                <td class="num" style="font-size:12px;white-space:nowrap;">
                  <div>Rank: <b>${fmtNum(td.rank_check || 0)}</b></div>
                  <div style="color:var(--text-muted);font-size:11px;">YT10: ${fmtNum(td.yt_serp || 0)} • AI: ${fmtNum(td.gemini_ai || 0)}</div>
                </td>
                <td class="num" style="white-space:nowrap;">
                  <div class="team-row-actions">
                    <button type="button" class="btn-sm btn-secondary" style="padding:3px 9px;height:26px;font-size:11.5px;" onclick="startEditTeamUserForm('${esc(u.id)}')" title="Sửa quyền tính năng, Website &amp; hạn mức Quota">Sửa</button>
                    <button type="button" class="mini-icon-btn" onclick="toggleTeamUserActiveUi('${esc(u.id)}', ${u.isActive ? 'false' : 'true'})" title="${u.isActive ? 'Khóa tài khoản &amp; đá văng phiên ngay' : 'Mở khóa lại tài khoản'}">${u.isActive ? '🔒' : '🔓'}</button>
                    <button type="button" class="mini-icon-btn" onclick="revokeTeamUserSessionsUi('${esc(u.id)}', '${esc(u.username)}')" title="Buộc đăng xuất mọi thiết bị đang đăng nhập">⏏</button>
                    <button type="button" class="mini-icon-btn" style="color:var(--err-text);" onclick="deleteTeamUserUi('${esc(u.id)}', '${esc(u.username)}')" title="Xóa tài khoản này">✕</button>
                  </div>
                </td>
              </tr>`;
            })
            .join('');

    body.innerHTML = `
      ${storageStrip}
      ${
        users.length > 0 && !hasAdminRemote
          ? `<div class="yt-own-warn-box" style="margin-top:10px;">💡 <b>Gợi ý:</b> Bạn nên tạo thêm 1 tài khoản vai trò <b>Admin</b> cho chính mình để có thể đăng nhập toàn quyền từ điện thoại hoặc máy tính ngoài văn phòng (trên máy chủ <code>localhost</code> bạn vẫn luôn tự vào thẳng Admin).</div>`
          : ''
      }
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin:12px 0 10px;flex-wrap:wrap;">
        <div style="font-size:13px;font-weight:700;color:var(--text);">Danh sách Tài khoản Team (${fmtNum(users.length)})</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn-sm" onclick="startCreateTeamUserForm('seo')">+ Tạo Tài khoản Mới</button>
          ${!hasAdminRemote ? `<button type="button" class="btn-sm btn-secondary" onclick="startCreateTeamUserForm('admin')">👑 Tạo Tài khoản Admin cho tôi</button>` : ''}
        </div>
      </div>

      ${teamUi.formOpen ? renderTeamUserEditorHtml(ov) : ''}

      <div class="team-table-wrap" style="margin-top:${teamUi.formOpen ? '12px' : '0'};">
        <table class="team-compact-table">
          <colgroup>
            <col style="width:30%" />
            <col style="width:35%" />
            <col style="width:14%" />
            <col style="width:21%" />
          </colgroup>
          <thead>
            <tr>
              <th>Tài khoản</th>
              <th>Quyền chức năng &amp; Website</th>
              <th class="num">Dùng hôm nay</th>
              <th class="num">Thao tác</th>
            </tr>
          </thead>
          <tbody>${usersRows}</tbody>
        </table>
      </div>
    `;
  }

  // Guard Settings Modal for non-Admin users
  const origOpenSettings = window.openSettingsModal;
  if (typeof origOpenSettings === 'function') {
    window.openSettingsModal = function guardedOpenSettingsModal(...args) {
      if (!isAdminUser()) {
        showToast('Chỉ Quản trị viên (Admin) mới có quyền mở Cài đặt API.', 'error');
        return;
      }
      return origOpenSettings.apply(this, args);
    };
  }

  Object.assign(window, {
    hydrateAuthStateFromHealth,
    applyCurrentUserPermissionsUi,
    enterFirstAllowedWorkspace,
    openChangeMyPasswordUi,
    openTeamAdminModal,
    switchTeamAdminTab,
    refreshTeamAdminOverview,
    startCreateTeamUserForm,
    startEditTeamUserForm,
    cancelTeamUserForm,
    applyTeamRolePresetUi,
    generateRandomTeamPassword,
    onTeamScopeAllToggle,
    onTeamScopeItemToggle,
    saveTeamUserFormUi,
    toggleTeamUserActiveUi,
    revokeTeamUserSessionsUi,
    deleteTeamUserUi,
  });
})();

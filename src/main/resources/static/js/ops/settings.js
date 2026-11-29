(function (global) {
    'use strict';

    const PREF_STORAGE_KEY = 'le_ops_console_prefs';

    const state = {
        profile: null,
        auditEntries: [],
        prefs: {
            maskPii: false,
            pageSize: 20
        },
        activeTab: 'panel-account'
    };

    function showBanner(type, message) {
        const el = document.getElementById('settings-alert');
        if (!el) return;
        el.className = 'alert alert-' + type + ' mb-4';
        el.textContent = message;
        el.classList.remove('d-none');
        global.setTimeout(function () { el.classList.add('d-none'); }, 5000);
    }

    function showFormMsg(id, type, message) {
        const el = document.getElementById(id);
        if (!el) return;
        if (!message) {
            el.classList.add('d-none');
            return;
        }
        el.className = 'alert alert-' + type + ' py-2 small';
        el.textContent = message;
        el.classList.remove('d-none');
    }

    async function safeJson(url) {
        try {
            const res = await global.apiFetch(url, { method: 'GET' });
            if (!res || !res.ok) return null;
            return await res.json();
        } catch (_) {
            return null;
        }
    }

    async function extractErrorMessage(res, fallback) {
        try {
            const data = await res.json();
            if (data && data.message) return data.message;
            if (data && data.error) return data.error;
        } catch (_) { /* ignore */ }
        return fallback;
    }

    function loadLocalPrefs() {
        try {
            const raw = global.localStorage.getItem(PREF_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                state.prefs.maskPii = !!parsed.maskPii;
                state.prefs.pageSize = Number(parsed.pageSize) || 20;
            }
        } catch (_) { /* ignore */ }

        const maskChk = document.getElementById('pref-mask-pii');
        const sizeSel = document.getElementById('pref-page-size');
        if (maskChk) maskChk.checked = state.prefs.maskPii;
        if (sizeSel) sizeSel.value = String(state.prefs.pageSize);
    }

    function saveLocalPrefs() {
        const maskChk = document.getElementById('pref-mask-pii');
        const sizeSel = document.getElementById('pref-page-size');
        state.prefs.maskPii = !!(maskChk && maskChk.checked);
        state.prefs.pageSize = sizeSel ? (parseInt(sizeSel.value, 10) || 20) : 20;

        try {
            global.localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(state.prefs));
        } catch (_) { /* ignore */ }

        showBanner('success', 'Đã lưu tùy chọn hiển thị cục bộ.');
        renderAuditTable();
    }

    function maskPhoneOrEmail(text) {
        if (!state.prefs.maskPii || !text) return text || '';
        return String(text)
            .replace(/(\b0|\+84)(\d{2})\d{4,5}(\d{3}\b)/g, '$1$2****$3')
            .replace(/([a-zA-Z0-9._%+-]{2})[a-zA-Z0-9._%+-]*(@[a-zA-Z0-9.-]+)/g, '$1***$2');
    }

    function renderRolesBadges(rolesList) {
        const container = document.getElementById('set-roles-badges');
        if (!container) return;
        const esc = global.opsCommon.escapeHtml;
        const cleaned = (rolesList || []).map(function (r) {
            return String(r).replace(/^ROLE_/, '');
        }).filter(Boolean);

        container.innerHTML = cleaned.map(function (r) {
            const cls = r === 'ADMIN' ? 'le-badge-danger' : 'le-badge-info';
            return '<span class="le-badge ' + cls + '">' + esc(r) + '</span>';
        }).join('');
    }

    async function loadProfile() {
        const main = document.getElementById('main-content');
        const fallbackUsername = main ? main.getAttribute('data-username') : '';
        const fallbackEmail = main ? main.getAttribute('data-email') : '';
        const fallbackRoles = main ? (main.getAttribute('data-roles') || '').split(',').filter(Boolean) : [];

        renderRolesBadges(fallbackRoles);

        const data = await safeJson('/api/users/me');
        if (data) {
            state.profile = data;
            document.getElementById('set-username').value = data.username || fallbackUsername;
            document.getElementById('set-email').value = data.email || fallbackEmail;
            document.getElementById('set-fullname').value = data.fullName || '';
            document.getElementById('set-phone').value = data.phone || '';
            document.getElementById('set-avatar-url').value = data.avatarUrl || '';
            document.getElementById('set-display-name').textContent = data.fullName || data.username || fallbackUsername;
            document.getElementById('set-display-email').textContent = data.email || fallbackEmail || '—';
            document.getElementById('set-account-status').textContent = data.status || 'ACTIVE';
            document.getElementById('set-last-login').textContent =
                'Đăng nhập gần nhất: ' + global.opsCommon.formatDateTime(data.lastLoginAt);
            if (Array.isArray(data.roles) && data.roles.length > 0) {
                renderRolesBadges(data.roles);
            }
            const initials = (data.fullName || data.username || 'AD').trim().substring(0, 2).toUpperCase();
            document.getElementById('set-avatar-initials').textContent = initials;
        } else {
            document.getElementById('set-last-login').textContent = 'Đang dùng thông tin phiên hiện tại';
        }
    }

    async function handleSaveProfile(e) {
        e.preventDefault();
        showFormMsg('profile-form-msg', 'info', '');

        const fullName = (document.getElementById('set-fullname').value || '').trim();
        const phone = (document.getElementById('set-phone').value || '').trim();
        const avatarUrl = (document.getElementById('set-avatar-url').value || '').trim();

        if (!fullName || !phone) {
            showFormMsg('profile-form-msg', 'danger', 'Vui lòng nhập đầy đủ Họ và tên và Số điện thoại.');
            return;
        }
        if (!/^(0|\+84)[0-9]{9,10}$/.test(phone)) {
            showFormMsg('profile-form-msg', 'danger', 'Số điện thoại không đúng định dạng Việt Nam (VD: 0901234567).');
            return;
        }

        const btn = document.getElementById('btn-save-profile');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/users/me', {
                method: 'PUT',
                body: { fullName: fullName, phone: phone, avatarUrl: avatarUrl || null }
            });
            if (!res.ok) {
                showFormMsg('profile-form-msg', 'danger', await extractErrorMessage(res, 'Không thể cập nhật hồ sơ cá nhân.'));
                return;
            }
            showFormMsg('profile-form-msg', 'success', 'Đã cập nhật thông tin hồ sơ cá nhân thành công.');
            await loadProfile();
        } catch (_) {
            showFormMsg('profile-form-msg', 'danger', 'Lỗi kết nối máy chủ khi lưu hồ sơ.');
        } finally {
            btn.disabled = false;
        }
    }

    function updatePasswordStrength() {
        const val = document.getElementById('pwd-new').value || '';
        const bar = document.getElementById('pwd-strength-bar');
        const label = document.getElementById('pwd-strength-label');
        if (!bar || !label) return;

        if (!val) {
            bar.style.width = '0%';
            label.textContent = 'Chưa nhập';
            label.style.color = 'var(--le-muted)';
            return;
        }

        let score = 0;
        if (val.length >= 6) score += 25;
        if (val.length >= 10) score += 20;
        if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score += 20;
        if (/\d/.test(val)) score += 15;
        if (/[^A-Za-z0-9]/.test(val)) score += 20;

        bar.style.width = score + '%';
        if (score < 45) {
            bar.style.background = 'var(--le-primary)';
            label.textContent = 'Yếu';
            label.style.color = 'var(--le-primary-hover)';
        } else if (score < 75) {
            bar.style.background = 'var(--le-warning)';
            label.textContent = 'Trung bình';
            label.style.color = 'var(--le-on-warning-container)';
        } else {
            bar.style.background = 'var(--le-success)';
            label.textContent = 'Mạnh';
            label.style.color = 'var(--le-on-success-container)';
        }
    }

    async function handleChangePassword(e) {
        e.preventDefault();
        showFormMsg('pwd-form-msg', 'info', '');

        const currentPassword = document.getElementById('pwd-current').value;
        const newPassword = document.getElementById('pwd-new').value;
        const confirmPassword = document.getElementById('pwd-confirm').value;

        if (!currentPassword || !newPassword) {
            showFormMsg('pwd-form-msg', 'danger', 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.');
            return;
        }
        if (newPassword.length < 6) {
            showFormMsg('pwd-form-msg', 'danger', 'Mật khẩu mới phải có ít nhất 6 ký tự.');
            return;
        }
        if (newPassword !== confirmPassword) {
            showFormMsg('pwd-form-msg', 'danger', 'Mật khẩu xác nhận không khớp với mật khẩu mới.');
            return;
        }

        const btn = document.getElementById('btn-change-password');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/auth/change-password', {
                method: 'POST',
                body: { currentPassword: currentPassword, newPassword: newPassword }
            });
            if (!res.ok) {
                showFormMsg('pwd-form-msg', 'danger', await extractErrorMessage(res, 'Mật khẩu hiện tại không đúng hoặc không thể đổi mật khẩu.'));
                return;
            }
            document.getElementById('settings-password-form').reset();
            updatePasswordStrength();
            showFormMsg('pwd-form-msg', 'success', 'Đổi mật khẩu thành công! Các phiên cũ sẽ yêu cầu xác thực lại.');
        } catch (_) {
            showFormMsg('pwd-form-msg', 'danger', 'Lỗi kết nối máy chủ khi đổi mật khẩu.');
        } finally {
            btn.disabled = false;
        }
    }

    async function loadAuditTrail() {
        const [shipPage, users, hubs] = await Promise.all([
            safeJson('/api/ops/shipments?size=40'),
            safeJson('/api/ops/users'),
            safeJson('/api/ops/hubs')
        ]);

        const entries = [];
        const shipments = (shipPage && Array.isArray(shipPage.content)) ? shipPage.content : [];

        shipments.forEach(function (s) {
            const ts = s.deliveredAt || s.createdAt;
            const isRisk = s.currentStatus === 'DELIVERY_FAILED' || s.currentStatus === 'REFUSED' || s.currentStatus === 'CANCELLED';
            entries.push({
                time: ts,
                category: 'SHIPMENT',
                action: 'Trạng thái: ' + (s.currentStatus || 'CREATED'),
                target: s.trackingCode || s.id,
                targetHref: '/ops/shipments/' + encodeURIComponent(s.trackingCode || ''),
                detail: (s.senderName || 'Shop') + ' (' + (s.senderPhone || '') + ') → ' + (s.receiverName || 'Khách') + ' (' + (s.receiverPhone || '') + ')',
                level: isRisk ? 'WARN' : 'INFO'
            });
        });

        if (Array.isArray(users)) {
            users.forEach(function (u) {
                if (u.lastLoginAt) {
                    entries.push({
                        time: u.lastLoginAt,
                        category: 'USER',
                        action: 'Đăng nhập hệ thống',
                        target: u.username,
                        targetHref: '/ops/users',
                        detail: (u.fullName || u.username) + ' · ' + (u.email || '') + ' · ' + (u.phone || ''),
                        level: u.status === 'ACTIVE' ? 'INFO' : 'WARN'
                    });
                } else if (u.createdAt) {
                    entries.push({
                        time: u.createdAt,
                        category: 'USER',
                        action: 'Khởi tạo tài khoản nhân sự',
                        target: u.username,
                        targetHref: '/ops/users',
                        detail: (u.fullName || u.username) + ' · ' + (u.email || ''),
                        level: 'INFO'
                    });
                }
            });
        }

        if (Array.isArray(hubs)) {
            hubs.forEach(function (h) {
                const ts = h.updatedAt || h.createdAt;
                if (ts) {
                    entries.push({
                        time: ts,
                        category: 'HUB',
                        action: h.updatedAt ? 'Cập nhật cấu hình Hub' : 'Tạo mới Hub',
                        target: h.code,
                        targetHref: '/ops/hubs',
                        detail: h.name + ' (' + (h.level || 'HUB') + ') · ' + (Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes.length : 0) + ' phường/xã',
                        level: 'INFO'
                    });
                }
            });
        }

        entries.sort(function (a, b) {
            const ta = a.time ? new Date(a.time).getTime() : 0;
            const tb = b.time ? new Date(b.time).getTime() : 0;
            return tb - ta;
        });

        state.auditEntries = entries;
        const countEl = document.getElementById('tab-audit-count');
        if (countEl) countEl.textContent = String(entries.length);
        renderAuditTable();
    }

    function getFilteredAuditEntries() {
        const q = (document.getElementById('audit-search').value || '').trim().toLowerCase();
        const cat = document.getElementById('audit-category-filter').value;

        return state.auditEntries.filter(function (e) {
            if (cat && e.category !== cat) return false;
            if (q) {
                const hay = [e.action, e.target, e.detail, e.category].filter(Boolean).join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderAuditTable() {
        const tbody = document.getElementById('audit-table-body');
        if (!tbody) return;

        const rows = getFilteredAuditEntries().slice(0, state.prefs.pageSize || 50);
        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-5 text-muted">Không tìm thấy bản ghi nhật ký phù hợp.</td></tr>';
            return;
        }

        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const catMeta = {
            SHIPMENT: { label: 'Vận đơn', cls: 'le-badge-info' },
            USER: { label: 'Nhân sự', cls: 'le-badge-teal' },
            HUB: { label: 'Hub', cls: 'le-badge-neutral' }
        };

        tbody.innerHTML = rows.map(function (e) {
            const cm = catMeta[e.category] || { label: e.category, cls: 'le-badge-neutral' };
            const lvlBadge = e.level === 'WARN'
                ? '<span class="le-badge le-badge-warning">Cảnh báo</span>'
                : '<span class="le-badge le-badge-success">Bình thường</span>';
            const detailText = maskPhoneOrEmail(e.detail);

            return '<tr>' +
                '<td class="small le-tabular text-muted">' + esc(c.formatDateTime(e.time)) + '</td>' +
                '<td><span class="le-badge ' + cm.cls + '">' + esc(cm.label) + '</span></td>' +
                '<td class="fw-semibold" style="font-size:13px;">' + esc(e.action) + '</td>' +
                '<td><a href="' + e.targetHref + '" class="font-monospace fw-semibold text-decoration-none" style="color:var(--le-primary-hover);">' + esc(e.target) + '</a></td>' +
                '<td class="small text-muted">' + esc(detailText) + '</td>' +
                '<td>' + lvlBadge + '</td>' +
            '</tr>';
        }).join('');
    }

    function exportAuditCsv() {
        const rows = getFilteredAuditEntries();
        const headers = ['Thoi gian', 'Phan he', 'Hanh dong', 'Doi tuong', 'Chi tiet', 'Muc do'];
        const csvRows = rows.map(function (e) {
            return [
                e.time || '',
                e.category || '',
                e.action || '',
                e.target || '',
                maskPhoneOrEmail(e.detail),
                e.level || ''
            ].map(function (cell) {
                return '"' + String(cell).replace(/"/g, '""') + '"';
            }).join(',');
        });
        const csv = '\uFEFF' + [headers.join(',')].concat(csvRows).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-audit-log.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function switchTab(targetId) {
        state.activeTab = targetId;
        document.querySelectorAll('[data-set-tab]').forEach(function (btn) {
            const active = btn.getAttribute('data-set-tab') === targetId;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        ['panel-account', 'panel-system', 'panel-audit'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.classList.toggle('d-none', id !== targetId);
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        loadLocalPrefs();

        document.querySelectorAll('[data-set-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchTab(btn.getAttribute('data-set-tab'));
            });
        });

        const profileForm = document.getElementById('settings-profile-form');
        if (profileForm) profileForm.addEventListener('submit', handleSaveProfile);

        const pwdNew = document.getElementById('pwd-new');
        if (pwdNew) pwdNew.addEventListener('input', updatePasswordStrength);

        const pwdForm = document.getElementById('settings-password-form');
        if (pwdForm) pwdForm.addEventListener('submit', handleChangePassword);

        const prefBtn = document.getElementById('btn-save-prefs');
        if (prefBtn) prefBtn.addEventListener('click', saveLocalPrefs);

        ['audit-search', 'audit-category-filter'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderAuditTable);
        });

        const exportAuditBtn = document.getElementById('btn-export-audit-csv');
        if (exportAuditBtn) exportAuditBtn.addEventListener('click', exportAuditCsv);

        const refreshBtn = document.getElementById('btn-refresh-settings');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', function () {
                loadProfile();
                loadAuditTrail();
            });
        }

        const logoutBtn = document.getElementById('btn-settings-logout');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', function () {
                if (typeof global.authLogout === 'function') {
                    global.authLogout('/login?logged_out=1');
                }
            });
        }

        loadProfile();
        loadAuditTrail();
    });
})(window);

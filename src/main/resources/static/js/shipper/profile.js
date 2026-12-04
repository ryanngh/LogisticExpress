(function (global) {
    'use strict';

    const common = global.shipperCommon;
    let cachedProfile = null;

    async function loadProfile() {
        try {
            const resp = await global.apiFetch('/api/users/me');
            if (!resp.ok) {
                common.showToast('Không tải được thông tin tài khoản.', 'error');
                return;
            }
            const me = await resp.json();
            cachedProfile = me;

            const displayName = me.fullName || me.username || 'Shipper';
            document.getElementById('prof-avatar-initials').textContent = common.getInitials(displayName);
            document.getElementById('prof-display-name').textContent = displayName;
            document.getElementById('prof-email').textContent = me.email || '—';
            document.getElementById('prof-username').value = me.username || '';
            document.getElementById('prof-fullname').value = me.fullName || '';
            document.getElementById('prof-phone').value = me.phone || '';

            const statusBadge = document.getElementById('prof-status-badge');
            if (me.status && me.status !== 'ACTIVE') {
                statusBadge.className = 'le-sh-badge le-sh-badge-warning';
                statusBadge.textContent = me.status;
            } else {
                statusBadge.className = 'le-sh-badge le-sh-badge-success';
                statusBadge.textContent = 'Đang hoạt động';
            }

            if (me.lastLoginAt) {
                document.getElementById('prof-last-login').textContent = 'Đăng nhập gần nhất: ' + common.formatDateTime(me.lastLoginAt);
            }
        } catch (_) {
            common.showToast('Lỗi kết nối khi tải hồ sơ.', 'error');
        }
    }

    async function handleSaveProfile(e) {
        e.preventDefault();
        const fullName = (document.getElementById('prof-fullname').value || '').trim();
        const phone = (document.getElementById('prof-phone').value || '').replace(/\s+/g, '');

        if (!fullName) {
            common.showToast('Vui lòng nhập họ và tên.', 'error');
            return;
        }
        if (!/^(0|\+84)[0-9]{9,10}$/.test(phone)) {
            common.showToast('Số điện thoại không hợp lệ (VD: 0912345678).', 'error');
            return;
        }

        const btn = document.getElementById('btn-save-profile');
        btn.disabled = true;

        try {
            const resp = await global.apiFetch('/api/users/me', {
                method: 'PUT',
                body: JSON.stringify({
                    fullName: fullName,
                    phone: phone,
                    avatarUrl: cachedProfile ? cachedProfile.avatarUrl : null
                })
            });

            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Không thể cập nhật hồ sơ.');
                common.showToast(msg, 'error');
                return;
            }

            const updated = await resp.json();
            cachedProfile = updated;
            const displayName = updated.fullName || updated.username || 'Shipper';
            document.getElementById('prof-avatar-initials').textContent = common.getInitials(displayName);
            document.getElementById('prof-display-name').textContent = displayName;
            document.querySelectorAll('[data-sh-user-name]').forEach((el) => { el.textContent = displayName; });
            document.querySelectorAll('[data-sh-initials]').forEach((el) => { el.textContent = common.getInitials(displayName); });
            document.querySelectorAll('[data-sh-user-phone]').forEach((el) => { el.textContent = phone; });

            common.showToast('Đã cập nhật thông tin tài khoản.');
        } catch (_) {
            common.showToast('Lỗi kết nối khi lưu hồ sơ.', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function handleChangePassword(e) {
        e.preventDefault();
        const currentPassword = document.getElementById('current-password').value;
        const newPassword = document.getElementById('new-password').value;
        const confirmPassword = document.getElementById('confirm-password').value;

        if (!currentPassword || !newPassword) {
            common.showToast('Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.', 'error');
            return;
        }
        if (newPassword.length < 6) {
            common.showToast('Mật khẩu mới phải có tối thiểu 6 ký tự.', 'error');
            return;
        }
        if (newPassword !== confirmPassword) {
            common.showToast('Xác nhận mật khẩu mới không khớp.', 'error');
            return;
        }

        const btn = document.getElementById('btn-change-password');
        btn.disabled = true;

        try {
            const resp = await global.apiFetch('/auth/change-password', {
                method: 'POST',
                body: JSON.stringify({
                    currentPassword: currentPassword,
                    newPassword: newPassword
                })
            });

            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Đổi mật khẩu thất bại.');
                common.showToast(msg, 'error');
                return;
            }

            common.showToast('Đã đổi mật khẩu! Đang chuyển về trang đăng nhập...');
            setTimeout(() => {
                if (global.authState && typeof global.authState.clear === 'function') {
                    global.authState.clear();
                }
                global.location.assign('/login');
            }, 1200);
        } catch (_) {
            common.showToast('Lỗi kết nối khi đổi mật khẩu.', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        document.getElementById('shipper-profile-form').addEventListener('submit', handleSaveProfile);
        document.getElementById('shipper-password-form').addEventListener('submit', handleChangePassword);

        document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const targetId = btn.getAttribute('data-toggle-password');
                const input = document.getElementById(targetId);
                if (!input) return;
                const isPassword = input.type === 'password';
                input.type = isPassword ? 'text' : 'password';
                const icon = btn.querySelector('i');
                if (icon) {
                    icon.setAttribute('data-lucide', isPassword ? 'eye-off' : 'eye');
                    common.refreshIcons();
                }
            });
        });

        document.getElementById('btn-profile-logout').addEventListener('click', () => {
            if (typeof global.authLogout === 'function') {
                global.authLogout('/login?logged_out=1');
            }
        });

        loadProfile();
    });
})(window);

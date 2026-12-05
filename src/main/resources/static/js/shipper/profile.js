(function (global) {
    'use strict';

    const sc = global.shipperCommon;
    if (!sc) return;

    const PHONE_REGEX = /^(0|\+84)[0-9]{9,10}$/;

    document.addEventListener('DOMContentLoaded', function () {
        document.querySelectorAll('[data-shipper-refresh]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                global.location.reload();
            });
        });

        const profileForm = document.getElementById('shipper-profile-form');
        profileForm?.addEventListener('submit', async function (e) {
            e.preventDefault();
            const fullName = (document.getElementById('prof-fullname')?.value || '').trim();
            const phone = (document.getElementById('prof-phone')?.value || '').trim();

            if (!fullName) {
                sc.showToast('Vui lòng nhập họ và tên', 'error');
                return;
            }
            if (!PHONE_REGEX.test(phone)) {
                sc.showToast('Số điện thoại không hợp lệ (VD: 0901234567)', 'error');
                return;
            }

            const btn = document.getElementById('btn-save-profile');
            btn.disabled = true;
            try {
                const res = await sc.apiMutation('/api/users/me', {
                    method: 'PUT',
                    body: { fullName: fullName, phone: phone }
                });
                if (!res.ok) {
                    const err = await sc.parseApiError(res);
                    sc.showToast(err.message, 'error');
                    return;
                }
                sc.showToast('Đã cập nhật thông tin liên hệ');
            } finally {
                btn.disabled = false;
            }
        });

        const pwForm = document.getElementById('shipper-password-form');
        pwForm?.addEventListener('submit', async function (e) {
            e.preventDefault();
            const currentPassword = document.getElementById('pw-current')?.value || '';
            const newPassword = document.getElementById('pw-new')?.value || '';
            const confirmPassword = document.getElementById('pw-confirm')?.value || '';

            if (!currentPassword) {
                sc.showToast('Vui lòng nhập mật khẩu hiện tại', 'error');
                return;
            }
            if (newPassword.length < 6 || newPassword.length > 100) {
                sc.showToast('Mật khẩu mới phải từ 6 đến 100 ký tự', 'error');
                return;
            }
            if (newPassword !== confirmPassword) {
                sc.showToast('Mật khẩu xác nhận không khớp', 'error');
                return;
            }

            const btn = document.getElementById('btn-change-pw');
            btn.disabled = true;
            try {
                const res = await sc.apiMutation('/auth/change-password', {
                    method: 'POST',
                    body: {
                        currentPassword: currentPassword,
                        newPassword: newPassword
                    }
                });
                if (!res.ok) {
                    const err = await sc.parseApiError(res);
                    sc.showToast(err.message, 'error');
                    return;
                }
                pwForm.reset();
                sc.showToast('Đổi mật khẩu thành công. Đang đăng nhập lại...');
                setTimeout(function () {
                    if (typeof global.authLogout === 'function') {
                        global.authLogout('/login?logged_out=1');
                    } else {
                        global.location.assign('/login');
                    }
                }, 900);
            } finally {
                btn.disabled = false;
            }
        });
    });
})(window);

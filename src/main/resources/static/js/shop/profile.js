(function (global) {
    'use strict';

    let cachedProfile = null;
    let cachedShopProfile = null;

    async function loadWards(provinceCode, selectedWardCode) {
        const wardSel = document.getElementById('pickup-ward');
        if (!provinceCode) {
            wardSel.innerHTML = '<option value="">— Chọn Tỉnh/Thành trước —</option>';
            return;
        }
        wardSel.innerHTML = '<option value="">Đang tải...</option>';
        const res = await global.apiFetch('/api/public/provinces/' + encodeURIComponent(provinceCode) + '/wards');
        if (!res.ok) {
            wardSel.innerHTML = '<option value="">Không tải được Phường/Xã</option>';
            return;
        }
        const wards = await res.json();
        wardSel.innerHTML = '<option value="">— Chọn Phường/Xã —</option>' + wards.map(function (w) {
            const sel = w.code === selectedWardCode ? ' selected' : '';
            return '<option value="' + global.shopCommon.escapeHtml(w.code) + '"' + sel + '>' + global.shopCommon.escapeHtml(w.name) + '</option>';
        }).join('');
    }

    async function loadData() {
        const [meRes, shopRes, provRes] = await Promise.all([
            global.apiFetch('/api/users/me'),
            global.apiFetch('/api/shop/profile'),
            global.apiFetch('/api/public/provinces')
        ]);

        const provinces = provRes.ok ? await provRes.json() : [];
        const provSel = document.getElementById('pickup-province');
        provSel.innerHTML = '<option value="">— Chọn Tỉnh / Thành phố —</option>' + provinces.map(function (p) {
            return '<option value="' + global.shopCommon.escapeHtml(p.code) + '">' + global.shopCommon.escapeHtml(p.name) + '</option>';
        }).join('');

        if (meRes.ok) {
            cachedProfile = await meRes.json();
            document.getElementById('prof-email').textContent = cachedProfile.email || cachedProfile.username || '—';
            document.getElementById('owner-name').value = cachedProfile.fullName || '';
            document.getElementById('owner-phone').value = cachedProfile.phone || '';
        }

        if (shopRes.ok) {
            cachedShopProfile = await shopRes.json();
            const shopName = cachedShopProfile.shopName || (cachedProfile && cachedProfile.fullName) || 'Shop';
            document.getElementById('profile-info-heading').textContent = shopName;
            document.getElementById('shop-name').value = cachedShopProfile.shopName || '';
            document.getElementById('prof-debt-balance').textContent = global.shopCommon.formatVnd(cachedShopProfile.debtBalance || 0);
            document.getElementById('bank-name').value = cachedShopProfile.bankName || '';
            document.getElementById('bank-number').value = cachedShopProfile.bankAccountNo || '';
            document.getElementById('bank-holder').value = cachedShopProfile.bankAccountHolder || '';

            if (cachedShopProfile.pickupAddress) {
                provSel.value = cachedShopProfile.pickupAddress.provinceCode || '';
                await loadWards(provSel.value, cachedShopProfile.pickupAddress.wardCode || '');
                document.getElementById('pickup-street').value = cachedShopProfile.pickupAddress.streetDetail || '';
            }
        }
    }

    async function saveProfileAndAddress() {
        const fullName = document.getElementById('owner-name').value.trim();
        const phone = document.getElementById('owner-phone').value.replace(/\s+/g, '');
        const shopName = document.getElementById('shop-name').value.trim() || fullName;
        const provCode = document.getElementById('pickup-province').value;
        const wardCode = document.getElementById('pickup-ward').value;
        const street = document.getElementById('pickup-street').value.trim();

        if (!fullName || !/^(0|\+84)[0-9]{9,10}$/.test(phone)) {
            global.shopCommon.showToast('Vui lòng nhập họ tên và SĐT hợp lệ (0xxxxxxxxx).', 'error');
            return;
        }
        if (!provCode || !wardCode || !street) {
            global.shopCommon.showToast('Vui lòng chọn đủ Tỉnh/Thành, Phường/Xã và số nhà lấy hàng.', 'error');
            return;
        }

        const btn = document.getElementById('btn-save-profile');
        btn.disabled = true;
        try {
            const meRes = await global.shopCommon.apiMutation('/api/users/me', {
                method: 'PUT',
                body: { fullName: fullName, phone: phone }
            });
            if (!meRes.ok) {
                const err = await global.shopCommon.parseApiError(meRes);
                global.shopCommon.showToast(err.message, 'error');
                return;
            }

            // Preserve existing bank fields while creating a new address snapshot (A4)
            const spRes = await global.shopCommon.apiMutation('/api/shop/profile', {
                method: 'PUT',
                body: {
                    shopName: shopName,
                    pickupAddress: {
                        provinceCode: provCode,
                        wardCode: wardCode,
                        streetDetail: street
                    },
                    bankName: (cachedShopProfile && cachedShopProfile.bankName) || null,
                    bankAccountNo: (cachedShopProfile && cachedShopProfile.bankAccountNo) || null,
                    bankAccountHolder: (cachedShopProfile && cachedShopProfile.bankAccountHolder) || null
                }
            });
            if (!spRes.ok) {
                const err2 = await global.shopCommon.parseApiError(spRes);
                global.shopCommon.showToast(err2.message, 'error');
                return;
            }
            cachedShopProfile = await spRes.json();
            document.getElementById('profile-info-heading').textContent = cachedShopProfile.shopName || fullName;
            document.querySelectorAll('[data-sidebar-shop-name]').forEach(function (el) {
                el.textContent = cachedShopProfile.shopName || fullName;
            });
            document.querySelectorAll('[data-sidebar-shop-phone]').forEach(function (el) {
                el.textContent = phone;
            });
            global.shopCommon.showToast('Đã lưu hồ sơ Shop & địa chỉ lấy hàng mặc định.');
        } finally {
            btn.disabled = false;
        }
    }

    async function saveBankAccount() {
        const bankName = document.getElementById('bank-name').value.trim();
        const bankNumber = document.getElementById('bank-number').value.trim();
        const bankHolder = document.getElementById('bank-holder').value.trim();

        const any = Boolean(bankName || bankNumber || bankHolder);
        const all = Boolean(bankName && bankNumber && bankHolder);
        if (any && !all) {
            global.shopCommon.showToast('Vui lòng điền đủ cả 3 thông tin ngân hàng hoặc để trống cả 3.', 'error');
            return;
        }
        if (bankNumber && !/^[0-9]{6,20}$/.test(bankNumber)) {
            global.shopCommon.showToast('Số tài khoản ngân hàng phải gồm 6–20 chữ số.', 'error');
            return;
        }

        const btn = document.getElementById('btn-save-bank');
        btn.disabled = true;
        try {
            const shopName = (cachedShopProfile && cachedShopProfile.shopName)
                || document.getElementById('shop-name').value.trim()
                || document.getElementById('owner-name').value.trim()
                || 'Shop';

            // Preserve pickupAddressId so saving bank info never wipes pickup address
            const res = await global.shopCommon.apiMutation('/api/shop/profile', {
                method: 'PUT',
                body: {
                    shopName: shopName,
                    pickupAddressId: cachedShopProfile ? cachedShopProfile.pickupAddressId : null,
                    bankName: bankName || null,
                    bankAccountNo: bankNumber || null,
                    bankAccountHolder: bankHolder || null
                }
            });
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                global.shopCommon.showToast(err.message, 'error');
                return;
            }
            cachedShopProfile = await res.json();
            global.shopCommon.showToast('Đã cập nhật tài khoản ngân hàng nhận COD.');
        } finally {
            btn.disabled = false;
        }
    }

    async function changePassword() {
        const currentPassword = document.getElementById('current-password').value;
        const newPassword = document.getElementById('new-password').value;
        const confirmPassword = document.getElementById('confirm-password').value;

        if (!currentPassword || !newPassword) {
            global.shopCommon.showToast('Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.', 'error');
            return;
        }
        if (newPassword.length < 6) {
            global.shopCommon.showToast('Mật khẩu mới phải có tối thiểu 6 ký tự.', 'error');
            return;
        }
        if (newPassword !== confirmPassword) {
            global.shopCommon.showToast('Xác nhận mật khẩu mới không khớp.', 'error');
            return;
        }

        const btn = document.getElementById('btn-change-password');
        btn.disabled = true;
        try {
            const res = await global.shopCommon.apiMutation('/auth/change-password', {
                method: 'POST',
                body: { currentPassword: currentPassword, newPassword: newPassword }
            });
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                global.shopCommon.showToast(err.message, 'error');
                return;
            }
            global.shopCommon.showToast('Đã đổi mật khẩu. Đang chuyển về trang đăng nhập...');
            setTimeout(function () {
                if (global.authState) global.authState.clear();
                global.location.assign('/login');
            }, 1200);
        } finally {
            btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        document.getElementById('pickup-province').addEventListener('change', function () {
            loadWards(this.value, '');
        });
        document.getElementById('btn-save-profile').addEventListener('click', saveProfileAndAddress);
        document.getElementById('btn-save-bank').addEventListener('click', saveBankAccount);
        document.getElementById('btn-change-password').addEventListener('click', changePassword);

        document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const input = document.getElementById(btn.getAttribute('data-toggle-password'));
                if (input) input.type = input.type === 'password' ? 'text' : 'password';
            });
        });

        loadData();
    });
})(window);

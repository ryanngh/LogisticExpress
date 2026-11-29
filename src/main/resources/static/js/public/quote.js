(() => {
    const form = document.getElementById('quote-form');
    const senderProvinceEl = document.getElementById('sender-province');
    const senderWardEl = document.getElementById('sender-ward');
    const receiverProvinceEl = document.getElementById('receiver-province');
    const receiverWardEl = document.getElementById('receiver-ward');
    const serviceOptionsEl = document.getElementById('service-options');
    const loadingBadge = document.getElementById('quote-loading-badge');
    const errorBox = document.getElementById('quote-error-box');

    const ZONE_LABELS = {
        INTRA_PROVINCE: 'Nội tỉnh',
        INTRA_REGION: 'Nội miền',
        INTER_REGION: 'Liên miền'
    };

    let debounceTimer = null;

    function formatDong(val) {
        return new Intl.NumberFormat('vi-VN').format(Math.round(Number(val || 0))) + ' đ';
    }

    function formatGram(val) {
        return new Intl.NumberFormat('vi-VN').format(Math.round(Number(val || 0))) + ' gram';
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function showError(msg) {
        if (!msg) {
            errorBox.classList.add('d-none');
            errorBox.textContent = '';
            return;
        }
        errorBox.textContent = msg;
        errorBox.classList.remove('d-none');
    }

    async function loadWards(provinceCode, targetSelect) {
        if (!provinceCode) {
            targetSelect.innerHTML = '<option value="">Chọn Tỉnh/Thành trước</option>';
            return;
        }
        targetSelect.innerHTML = '<option value="">Đang tải Phường/Xã...</option>';
        try {
            const resp = await fetch('/api/public/provinces/' + encodeURIComponent(provinceCode) + '/wards');
            if (!resp.ok) throw new Error('Không tải được danh sách Phường/Xã');
            const wards = await resp.json();
            if (!Array.isArray(wards) || wards.length === 0) {
                targetSelect.innerHTML = '<option value="">Không có dữ liệu Phường/Xã</option>';
                return;
            }
            targetSelect.innerHTML = '<option value="">Tất cả Phường/Xã</option>' +
                wards.map((w) => `<option value="${escapeHtml(w.code)}">${escapeHtml(w.name)}</option>`).join('');
        } catch (e) {
            targetSelect.innerHTML = '<option value="">Không tải được Phường/Xã</option>';
        }
    }

    async function loadProvinces() {
        try {
            const resp = await fetch('/api/public/provinces');
            if (!resp.ok) throw new Error('Không tải được danh mục Tỉnh/Thành');
            const provinces = await resp.json();
            if (!Array.isArray(provinces) || provinces.length === 0) return;

            const optionsHtml = provinces
                .map((p) => `<option value="${escapeHtml(p.code)}">${escapeHtml(p.name)}</option>`)
                .join('');
            senderProvinceEl.innerHTML = optionsHtml;
            receiverProvinceEl.innerHTML = optionsHtml;

            // Default: pick first province for sender, second (or first) for receiver
            senderProvinceEl.selectedIndex = 0;
            receiverProvinceEl.selectedIndex = provinces.length > 1 ? 1 : 0;

            await Promise.all([
                loadWards(senderProvinceEl.value, senderWardEl),
                loadWards(receiverProvinceEl.value, receiverWardEl)
            ]);
        } catch (err) {
            showError('Không thể tải danh mục Tỉnh/Thành từ hệ thống.');
        }
    }

    async function loadServiceTypes() {
        try {
            const resp = await fetch('/api/public/service-types');
            if (!resp.ok) return;
            const list = await resp.json();
            const active = Array.isArray(list) ? list.filter((s) => s.active !== false) : [];
            if (active.length === 0) return;

            serviceOptionsEl.innerHTML = active.map((s, idx) => `
                <label class="le-service-radio">
                    <input type="radio" name="serviceTypeCode" value="${escapeHtml(s.code)}" ${idx === 0 ? 'checked' : ''}>
                    <span>${escapeHtml(s.name || s.code)}</span>
                </label>
            `).join('');
        } catch (err) {
            // Keep default static radio options as fallback
        }
    }

    async function requestQuote() {
        const senderProvinceCode = senderProvinceEl.value;
        const receiverProvinceCode = receiverProvinceEl.value;
        if (!senderProvinceCode || !receiverProvinceCode) return;

        const selectedService = document.querySelector('input[name="serviceTypeCode"]:checked');
        const serviceTypeCode = selectedService ? selectedService.value : 'STANDARD';
        const actualWeightGram = Math.max(1, Number(document.getElementById('weight').value) || 1);
        const lengthCm = Math.max(1, Number(document.getElementById('length').value) || 1);
        const widthCm = Math.max(1, Number(document.getElementById('width').value) || 1);
        const heightCm = Math.max(1, Number(document.getElementById('height').value) || 1);
        const declaredValue = Math.max(0, Number(document.getElementById('declared-value').value) || 0);
        const codAmount = Math.max(0, Number(document.getElementById('cod-amount').value) || 0);
        const feePayer = document.getElementById('fee-payer').value || 'SENDER';

        loadingBadge.classList.remove('d-none');
        showError('');

        try {
            const fetcher = typeof window.apiFetch === 'function' ? window.apiFetch : fetch;
            const resp = await fetcher('/api/public/quote', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({
                    serviceTypeCode,
                    senderProvinceCode,
                    receiverProvinceCode,
                    actualWeightGram,
                    lengthCm,
                    widthCm,
                    heightCm,
                    declaredValue,
                    codAmount,
                    feePayer
                })
            });

            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                showError(err.message || 'Chưa có biểu phí áp dụng cho tuyến và gói dịch vụ này.');
                return;
            }

            const q = await resp.json();
            document.getElementById('volume-weight').textContent = formatGram(q.volumetricWeightGram);
            document.getElementById('chargeable-weight').textContent = formatGram(q.chargeableWeightGram);
            document.getElementById('res-zone').textContent = ZONE_LABELS[q.zoneType] || q.zoneType || '—';
            document.getElementById('res-service-name').textContent = q.serviceTypeName || q.serviceTypeCode || '—';
            document.getElementById('res-base-fee').textContent = formatDong(q.baseFee);
            document.getElementById('res-insurance-fee').textContent = formatDong(q.insuranceFee);
            document.getElementById('res-return-fee').textContent = formatDong(q.returnFee);
            document.getElementById('res-shipping-fee').textContent = formatDong(q.shippingFee);
            document.getElementById('res-collect').textContent = formatDong(q.amountToCollect);
        } catch (err) {
            showError('Không thể kết nối tới máy chủ tính cước.');
        } finally {
            loadingBadge.classList.add('d-none');
        }
    }

    function scheduleQuote() {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(requestQuote, 250);
    }

    senderProvinceEl.addEventListener('change', () => {
        loadWards(senderProvinceEl.value, senderWardEl);
        scheduleQuote();
    });

    receiverProvinceEl.addEventListener('change', () => {
        loadWards(receiverProvinceEl.value, receiverWardEl);
        scheduleQuote();
    });

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        requestQuote();
    });
    form.addEventListener('input', scheduleQuote);
    form.addEventListener('change', scheduleQuote);

    if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
    }

    Promise.all([loadProvinces(), loadServiceTypes()]).then(() => {
        requestQuote();
    });
})();

(function (global) {
    'use strict';

    let serviceTypes = [];
    let provinces = [];
    let selectedServiceCode = '';
    let selectedFeePayer = 'RECEIVER';
    let defaultPickupAddressId = null;
    let defaultPickupProvinceCode = '';
    let usePickupOverride = false;
    let idempotencyKey = generateUuid();
    let quoteDebounce = null;
    let createdShipment = null;

    function generateUuid() {
        if (global.crypto && typeof global.crypto.randomUUID === 'function') {
            return global.crypto.randomUUID();
        }
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    async function loadWards(provinceCode, selectEl, selectedCode) {
        if (!selectEl) return;
        if (!provinceCode) {
            selectEl.innerHTML = '<option value="">— Chọn Tỉnh/Thành trước —</option>';
            return;
        }
        selectEl.innerHTML = '<option value="">Đang tải...</option>';
        const res = await global.apiFetch('/api/public/provinces/' + encodeURIComponent(provinceCode) + '/wards');
        if (!res.ok) {
            selectEl.innerHTML = '<option value="">Không tải được Phường/Xã</option>';
            return;
        }
        const wards = await res.json();
        selectEl.innerHTML = '<option value="">— Chọn Phường/Xã —</option>' + wards.map(function (w) {
            const sel = w.code === selectedCode ? ' selected' : '';
            const hubAttr = w.assignedHubId ? ' data-hub-id="' + global.shopCommon.escapeHtml(w.assignedHubId) + '"' : '';
            const suffix = w.assignedHubId ? '' : ' (Chưa hỗ trợ)';
            return '<option value="' + global.shopCommon.escapeHtml(w.code) + '"' + hubAttr + sel + '>'
                + global.shopCommon.escapeHtml(w.name + suffix) + '</option>';
        }).join('');
    }

    function getActiveDivisor() {
        const svc = serviceTypes.find(function (s) { return s.code === selectedServiceCode; });
        return (svc && svc.volumetricDivisor) || 6000;
    }

    function readValidatedPackage(requireWeight) {
        const v = global.ShipmentFormValidation;
        const root = document.getElementById('create-form-workspace');
        return v.validatePackageFields({
            weightRaw: document.getElementById('inp-weight').value,
            lengthRaw: document.getElementById('inp-len').value,
            widthRaw: document.getElementById('inp-wid').value,
            heightRaw: document.getElementById('inp-hei').value,
            codRaw: document.getElementById('inp-cod').value,
            declaredRaw: document.getElementById('inp-declared').value,
            divisor: getActiveDivisor(),
            requireWeight: requireWeight,
            limits: v.readLimits(root)
        });
    }

    function applyPackageInlineErrors(pkg) {
        const v = global.ShipmentFormValidation;
        v.setFieldError(document.getElementById('inp-weight'), pkg.errors.weight || '');
        v.setFieldError(document.getElementById('inp-len'), pkg.errors.length || '');
        v.setFieldError(document.getElementById('inp-wid'), pkg.errors.width || '');
        v.setFieldError(document.getElementById('inp-hei'), pkg.errors.height || '');
        v.setFieldError(document.getElementById('inp-cod'), pkg.errors.cod || '');
        v.setFieldError(document.getElementById('inp-declared'), pkg.errors.declared || '');
    }

    function updateVolumetricHelper() {
        const pkg = readValidatedPackage(false);
        const w = pkg.values.actualWeightGram || 0;
        const vol = pkg.values.volumetricWeightGram || 0;
        const divisor = getActiveDivisor();
        if (w === 0 && vol === 0) {
            document.getElementById('weight-helper').innerHTML =
                'Quy đổi: — → Tính cước theo <strong style="color:var(--le-on-surface);">—</strong>';
            return;
        }
        const bill = Math.max(w, vol);
        document.getElementById('weight-helper').innerHTML =
            'Quy đổi: ' + global.shopCommon.formatNumber(vol) + 'g (÷' + global.shopCommon.formatNumber(divisor)
            + ') → Tính cước theo <strong style="color:var(--le-on-surface);">' + global.shopCommon.formatNumber(bill) + 'g</strong>';
    }

    function renderServiceCards() {
        const grid = document.getElementById('create-service-grid');
        if (!serviceTypes.length) {
            grid.innerHTML = '<div class="col-12 text-danger" style="font-size:13px;">Chưa có dịch vụ vận chuyển nào được cấu hình.</div>';
            return;
        }
        grid.innerHTML = serviceTypes.map(function (svc) {
            const active = svc.code === selectedServiceCode;
            return '<div class="col-12 col-sm-6">'
                + '<button type="button" data-service-code="' + global.shopCommon.escapeHtml(svc.code) + '" class="le-shop-svc-card ' + (active ? 'is-selected' : '') + '">'
                + '  <div class="d-flex align-items-center justify-content-between gap-2">'
                + '    <span class="fw-semibold" style="font-size:14px;color:var(--le-on-surface);">' + global.shopCommon.escapeHtml(svc.name) + '</span>'
                + '    <span id="svc-price-' + global.shopCommon.escapeHtml(svc.code) + '" class="fw-bold le-tabular" style="font-size:14px;color:' + (active ? 'var(--le-primary)' : 'var(--le-on-surface)') + ';">—</span>'
                + '  </div>'
                + '  <p class="mb-0 mt-1 le-tabular" style="font-size:11px;color:var(--le-ink-nav);">Mã: ' + global.shopCommon.escapeHtml(svc.code) + ' · Hệ số ÷' + global.shopCommon.formatNumber(svc.volumetricDivisor) + '</p>'
                + '</button>'
                + '</div>';
        }).join('');

        grid.querySelectorAll('[data-service-code]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectedServiceCode = btn.getAttribute('data-service-code');
                renderServiceCards();
                updateVolumetricHelper();
                scheduleQuote();
            });
        });
    }

    function getActiveSenderProvinceCode() {
        if (usePickupOverride || !defaultPickupAddressId) {
            return document.getElementById('pickup-province').value || '';
        }
        return defaultPickupProvinceCode || document.getElementById('pickup-province').value || '';
    }

    function buildQuotePayload(svcCode, validatedPkg) {
        const senderProv = getActiveSenderProvinceCode();
        const recvProv = document.getElementById('recv-province').value || '';
        const pkg = validatedPkg || readValidatedPackage(false);
        if (!svcCode || !senderProv || !recvProv || !pkg.valid || !pkg.values.actualWeightGram) return null;

        return {
            serviceTypeCode: svcCode,
            senderProvinceCode: senderProv,
            receiverProvinceCode: recvProv,
            actualWeightGram: pkg.values.actualWeightGram,
            lengthCm: pkg.values.lengthCm,
            widthCm: pkg.values.widthCm,
            heightCm: pkg.values.heightCm,
            declaredValue: pkg.values.declaredValue,
            codAmount: pkg.values.codAmount,
            feePayer: selectedFeePayer
        };
    }

    function resetQuoteDisplay(statusText) {
        document.getElementById('q-zone-badge').textContent = statusText || 'Chưa rõ';
        document.getElementById('q-service').textContent = '—';
        document.getElementById('q-weight').textContent = '—';
        document.getElementById('q-base-fee').textContent = '—';
        document.getElementById('q-ins-fee').textContent = '—';
        document.getElementById('q-total-fee').textContent = '—';
        document.getElementById('q-return-fee').textContent = '—';
        document.getElementById('q-collect-total').textContent = '—';
        const formulaEl = document.getElementById('q-collect-formula');
        if (formulaEl) formulaEl.textContent = 'Chọn Tỉnh/Thành gửi và nhận để tính cước.';
    }

    async function refreshOtherServiceCardPrices() {
        for (const svc of serviceTypes) {
            if (svc.code === selectedServiceCode) continue;
            const p = buildQuotePayload(svc.code);
            if (!p) continue;
            try {
                const r2 = await global.shopCommon.apiMutation('/api/public/quote', { method: 'POST', body: p });
                const el2 = document.getElementById('svc-price-' + svc.code);
                if (!el2) continue;
                if (r2.ok) {
                    const q2 = await r2.json();
                    el2.textContent = global.shopCommon.formatVnd(q2.baseFee);
                } else {
                    el2.textContent = 'Chưa có giá';
                }
            } catch (_) {}
        }
    }

    function formatQuoteError(err) {
        if (err && err.code === 'RATE_CARD_NOT_FOUND') {
            return 'Chưa có biểu phí đang hoạt động cho dịch vụ và tuyến tỉnh/thành đã chọn. Vui lòng chọn dịch vụ khác hoặc liên hệ Admin cấu hình bảng giá. Dữ liệu bạn đã nhập vẫn được giữ nguyên.';
        }
        return (err && err.message) || 'Không thể ước tính cước. Vui lòng thử lại.';
    }

    async function refreshQuote() {
        const weightRaw = document.getElementById('inp-weight').value;
        const pkg = readValidatedPackage(Boolean(weightRaw && weightRaw.trim() !== ''));
        applyPackageInlineErrors(pkg);
        updateVolumetricHelper();
        const errEl = document.getElementById('q-quote-error');
        errEl.classList.add('d-none');

        if (!pkg.valid) {
            resetQuoteDisplay('Chưa hợp lệ');
            errEl.textContent = Object.values(pkg.errors)[0] || 'Vui lòng kiểm tra thông số kiện hàng.';
            errEl.classList.remove('d-none');
            return;
        }

        const mainPayload = buildQuotePayload(selectedServiceCode, pkg);
        if (!mainPayload) {
            resetQuoteDisplay('Chưa rõ');
            return;
        }

        try {
            const res = await global.shopCommon.apiMutation('/api/public/quote', {
                method: 'POST',
                body: mainPayload
            });
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                resetQuoteDisplay(err && err.code === 'RATE_CARD_NOT_FOUND' ? 'Chưa có biểu phí' : 'Chưa rõ');
                const activePriceEl = document.getElementById('svc-price-' + selectedServiceCode);
                if (activePriceEl) activePriceEl.textContent = 'Chưa có giá';
                errEl.textContent = formatQuoteError(err);
                errEl.classList.remove('d-none');
                await refreshOtherServiceCardPrices();
                return;
            }
            const q = await res.json();
            document.getElementById('q-zone-badge').textContent = global.shopCommon.ZONE_LABELS[q.zoneType] || q.zoneType;
            document.getElementById('q-service').textContent = q.serviceTypeName || q.serviceTypeCode;
            document.getElementById('q-weight').textContent = global.shopCommon.formatNumber(q.chargeableWeightGram) + ' g';
            document.getElementById('q-base-fee').textContent = global.shopCommon.formatVnd(q.baseFee);
            document.getElementById('q-ins-fee').textContent = global.shopCommon.formatVnd(q.insuranceFee);
            document.getElementById('q-total-fee').textContent = global.shopCommon.formatVnd(q.shippingFee);
            document.getElementById('q-return-fee').textContent = global.shopCommon.formatVnd(q.returnFee);
            document.getElementById('q-collect-total').textContent = global.shopCommon.formatVnd(q.amountToCollect);

            const codVal = Number(document.getElementById('inp-cod').value) || 0;
            document.getElementById('q-collect-formula').textContent = selectedFeePayer === 'RECEIVER'
                ? global.shopCommon.formatVnd(codVal) + ' COD + ' + global.shopCommon.formatVnd(q.shippingFee) + ' cước (Người nhận trả)'
                : global.shopCommon.formatVnd(codVal) + ' COD (Shop trả cước ' + global.shopCommon.formatVnd(q.shippingFee) + ')';

            const activePriceEl = document.getElementById('svc-price-' + selectedServiceCode);
            if (activePriceEl) activePriceEl.textContent = global.shopCommon.formatVnd(q.baseFee);

            await refreshOtherServiceCardPrices();
        } catch (_) {
            resetQuoteDisplay('Lỗi báo giá');
            errEl.textContent = 'Không thể ước tính cước. Vui lòng thử lại.';
            errEl.classList.remove('d-none');
        }
    }

    function scheduleQuote() {
        clearTimeout(quoteDebounce);
        quoteDebounce = setTimeout(refreshQuote, 250);
    }

    function clearErrors() {
        document.getElementById('create-error-summary').hidden = true;
        document.getElementById('create-error-list').innerHTML = '';
        global.ShipmentFormValidation.clearFormFieldErrors(document.getElementById('create-form-workspace'));
        document.querySelectorAll('.is-invalid').forEach(function (el) {
            el.classList.remove('is-invalid');
        });
    }

    function showValidationErrors(errors) {
        const box = document.getElementById('create-error-summary');
        const heading = document.getElementById('create-error-heading');
        const list = document.getElementById('create-error-list');
        heading.textContent = 'Vui lòng sửa ' + errors.length + ' trường chưa hợp lệ:';
        list.innerHTML = errors.map(function (e) {
            const input = document.getElementById(e.id);
            if (input) global.ShipmentFormValidation.setFieldError(input, e.message);
            return '<li><a href="#' + e.id + '" data-focus-id="' + e.id + '" class="fw-medium text-decoration-underline" style="color:var(--le-primary-hover);">'
                + global.shopCommon.escapeHtml(e.message) + '</a></li>';
        }).join('');
        list.querySelectorAll('[data-focus-id]').forEach(function (a) {
            a.addEventListener('click', function (ev) {
                ev.preventDefault();
                const t = document.getElementById(a.getAttribute('data-focus-id'));
                if (t) {
                    t.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    t.focus();
                }
            });
        });
        box.hidden = false;
        box.focus();
    }

    function validateForm() {
        const errs = [];
        const v = global.ShipmentFormValidation;

        const senderName = document.getElementById('sender-name').value.trim();
        const senderPhone = document.getElementById('sender-phone').value.replace(/\s+/g, '');
        if (!senderName) errs.push({ id: 'sender-name', message: 'Tên người gửi bắt buộc' });
        else if (senderName.length > 150) errs.push({ id: 'sender-name', message: 'Tên người gửi tối đa 150 ký tự' });
        if (!v.validateVnPhone(senderPhone)) errs.push({ id: 'sender-phone', message: 'SĐT người gửi không hợp lệ' });

        if (usePickupOverride || !defaultPickupAddressId) {
            const pickWardEl = document.getElementById('pickup-ward');
            if (!document.getElementById('pickup-province').value) errs.push({ id: 'pickup-province', message: 'Chọn Tỉnh/Thành lấy hàng' });
            if (!pickWardEl.value) {
                errs.push({ id: 'pickup-ward', message: 'Chọn Phường/Xã lấy hàng' });
            } else if (!pickWardEl.selectedOptions[0]?.dataset.hubId) {
                errs.push({ id: 'pickup-ward', message: 'Hệ thống hiện không hỗ trợ lấy hàng ở khu vực này' });
            }
            if (!document.getElementById('pickup-street').value.trim()) errs.push({ id: 'pickup-street', message: 'Nhập số nhà/đường lấy hàng' });
        }

        const recvName = document.getElementById('recv-name').value.trim();
        const recvPhone = document.getElementById('recv-phone').value.replace(/\s+/g, '');
        if (!recvName) errs.push({ id: 'recv-name', message: 'Họ tên người nhận bắt buộc' });
        else if (recvName.length > 150) errs.push({ id: 'recv-name', message: 'Họ tên người nhận tối đa 150 ký tự' });
        if (!v.validateVnPhone(recvPhone)) errs.push({ id: 'recv-phone', message: 'SĐT người nhận không hợp lệ' });
        if (!document.getElementById('recv-province').value) errs.push({ id: 'recv-province', message: 'Chọn Tỉnh/Thành người nhận' });
        const recvWardEl = document.getElementById('recv-ward');
        if (!recvWardEl.value) {
            errs.push({ id: 'recv-ward', message: 'Chọn Phường/Xã người nhận' });
        } else if (!recvWardEl.selectedOptions[0]?.dataset.hubId) {
            errs.push({ id: 'recv-ward', message: 'Hệ thống hiện không hỗ trợ giao ở khu vực này' });
        }
        if (!document.getElementById('recv-street').value.trim()) errs.push({ id: 'recv-street', message: 'Nhập địa chỉ chi tiết người nhận' });

        const pkg = readValidatedPackage(true);
        if (pkg.errors.weight) errs.push({ id: 'inp-weight', message: pkg.errors.weight });
        if (pkg.errors.length) errs.push({ id: 'inp-len', message: pkg.errors.length });
        if (pkg.errors.width) errs.push({ id: 'inp-wid', message: pkg.errors.width });
        if (pkg.errors.height) errs.push({ id: 'inp-hei', message: pkg.errors.height });
        if (pkg.errors.cod) errs.push({ id: 'inp-cod', message: pkg.errors.cod });
        if (pkg.errors.declared) errs.push({ id: 'inp-declared', message: pkg.errors.declared });

        const dateRes = v.validateDeliveryDate(document.getElementById('deliv-date').value);
        if (!dateRes.valid) errs.push({ id: 'deliv-date', message: dateRes.error });
        const winRes = v.validateTimeWindow(document.getElementById('deliv-from').value, document.getElementById('deliv-to').value);
        if (!winRes.valid) errs.push({ id: 'deliv-from', message: winRes.error });

        return { errs: errs, pkg: pkg, dateRes: dateRes, winRes: winRes };
    }

    function renderSuccess(s) {
        createdShipment = s;
        document.getElementById('create-form-workspace').classList.add('d-none');
        const sucWrap = document.getElementById('create-success-workspace');
        sucWrap.hidden = false;

        document.getElementById('suc-tracking-code').textContent = s.trackingCode;
        document.getElementById('suc-receiver').textContent = s.receiverName + ' · ' + s.receiverPhone;
        document.getElementById('suc-address').textContent = global.shopCommon.formatFullAddress(s.deliveryAddress);
        document.getElementById('suc-service-weight').textContent = (s.serviceTypeName || s.serviceTypeCode) + ' · ' + global.shopCommon.formatNumber(s.chargeableWeightGram) + ' g';
        document.getElementById('suc-cod').textContent = global.shopCommon.formatVnd(s.codAmount || 0);
        const payerText = s.feePayer === 'RECEIVER' ? 'Người nhận trả' : 'Shop trả';
        document.getElementById('suc-fee').textContent = global.shopCommon.formatVnd(s.shippingFee || 0) + ' · ' + payerText;
        document.getElementById('suc-collect').textContent = global.shopCommon.formatVnd(s.amountToCollect || 0);
        global.shopCommon.renderLucide();
    }

    async function submitShipment() {
        clearErrors();
        const validation = validateForm();
        const errs = validation.errs;
        if (errs.length) {
            if (errs.some(function (e) { return e.id.startsWith('pickup-') || e.id.startsWith('sender-'); })) {
                document.getElementById('pickup-edit-fields').hidden = false;
            }
            showValidationErrors(errs);
            return;
        }

        const btn = document.getElementById('btn-submit-shipment');
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Đang tạo vận đơn...';

        const pkgVals = validation.pkg.values;
        const delivDate = validation.dateRes.value;
        const delivFrom = validation.winRes.start;
        const delivTo = validation.winRes.end;

        const payload = {
            idempotencyKey: idempotencyKey,
            serviceTypeCode: selectedServiceCode,
            senderName: document.getElementById('sender-name').value.trim(),
            senderPhone: document.getElementById('sender-phone').value.replace(/\s+/g, ''),
            pickupAddressId: (!usePickupOverride && defaultPickupAddressId) ? defaultPickupAddressId : null,
            pickupAddress: (usePickupOverride || !defaultPickupAddressId) ? {
                provinceCode: document.getElementById('pickup-province').value,
                wardCode: document.getElementById('pickup-ward').value,
                streetDetail: document.getElementById('pickup-street').value.trim()
            } : null,
            receiverName: document.getElementById('recv-name').value.trim(),
            receiverPhone: document.getElementById('recv-phone').value.replace(/\s+/g, ''),
            deliveryAddress: {
                provinceCode: document.getElementById('recv-province').value,
                wardCode: document.getElementById('recv-ward').value,
                streetDetail: document.getElementById('recv-street').value.trim()
            },
            actualWeightGram: pkgVals.actualWeightGram,
            lengthCm: pkgVals.lengthCm,
            widthCm: pkgVals.widthCm,
            heightCm: pkgVals.heightCm,
            declaredValue: pkgVals.declaredValue,
            codAmount: pkgVals.codAmount,
            feePayer: selectedFeePayer,
            deliveryTimeWindowStart: delivFrom,
            deliveryTimeWindowEnd: delivTo,
            scheduledDeliveryDate: delivDate
        };

        try {
            const res = await global.shopCommon.apiMutation('/api/shop/shipments', {
                method: 'POST',
                body: payload
            });
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                const focusId = (err && err.code === 'RATE_CARD_NOT_FOUND') ? 'create-service-grid' : 'recv-name';
                showValidationErrors([{ id: focusId, message: formatQuoteError(err) }]);
                if (err && err.code === 'RATE_CARD_NOT_FOUND') {
                    const qErrEl = document.getElementById('q-quote-error');
                    if (qErrEl) {
                        qErrEl.textContent = formatQuoteError(err);
                        qErrEl.classList.remove('d-none');
                    }
                }
                return;
            }
            const created = await res.json();
            global.shopCommon.showToast('Đã tạo vận đơn ' + created.trackingCode + ' thành công!');
            renderSuccess(created);
        } catch (_) {
            global.shopCommon.showToast('Lỗi kết nối khi tạo vận đơn.', 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Tạo vận đơn';
        }
    }

    async function init() {
        try {
            await global.shopCommon.whenReady();
            const [provRes, svcRes, meRes, shopProfRes] = await Promise.all([
                global.apiFetch('/api/public/provinces'),
                global.apiFetch('/api/public/service-types'),
                global.apiFetch('/api/users/me'),
                global.apiFetch('/api/shop/profile')
            ]);

            provinces = provRes.ok ? await provRes.json() : [];
            serviceTypes = global.shopCommon.sortServiceTypes(svcRes.ok ? await svcRes.json() : []);
            const me = meRes.ok ? await meRes.json() : null;
            const shopProf = shopProfRes.ok ? await shopProfRes.json() : null;

            const provOptions = '<option value="">— Chọn Tỉnh / Thành phố —</option>' + provinces.map(function (p) {
                return '<option value="' + global.shopCommon.escapeHtml(p.code) + '">' + global.shopCommon.escapeHtml(p.name) + '</option>';
            }).join('');

            const recvProv = document.getElementById('recv-province');
            const pickProv = document.getElementById('pickup-province');
            recvProv.innerHTML = provOptions;
            pickProv.innerHTML = provOptions;

            // Populate sender from profile
            const senderName = (shopProf && shopProf.shopName) || (me && me.fullName) || 'Shop';
            const senderPhone = (me && me.phone) || '';
            document.getElementById('sender-name').value = senderName;
            document.getElementById('sender-phone').value = senderPhone;
            document.getElementById('sender-summary-line').textContent = senderName + (senderPhone ? ' · ' + senderPhone : '');

            if (shopProf && shopProf.pickupAddress) {
                defaultPickupAddressId = shopProf.pickupAddressId;
                defaultPickupProvinceCode = shopProf.pickupAddress.provinceCode || '';
                document.getElementById('sender-summary-addr').textContent = global.shopCommon.formatFullAddress(shopProf.pickupAddress);
                pickProv.value = defaultPickupProvinceCode;
                await loadWards(defaultPickupProvinceCode, document.getElementById('pickup-ward'), shopProf.pickupAddress.wardCode || '');
                document.getElementById('pickup-street').value = shopProf.pickupAddress.streetDetail || '';
            } else {
                usePickupOverride = true;
                document.getElementById('sender-summary-addr').textContent = 'Chưa thiết lập địa chỉ lấy hàng mặc định';
                document.getElementById('sender-missing-addr-warn').classList.remove('d-none');
                document.getElementById('pickup-edit-fields').hidden = false;
            }

            // Pre-fill from /shop/quote query params if present
            const qs = new URLSearchParams(global.location.search);
            if (serviceTypes.length) {
                const qSvc = qs.get('serviceTypeCode');
                selectedServiceCode = (qSvc && serviceTypes.some(function (s) { return s.code === qSvc; }))
                    ? qSvc
                    : serviceTypes[0].code;
            }
            if (qs.get('receiverProvinceCode')) {
                recvProv.value = qs.get('receiverProvinceCode');
                await loadWards(recvProv.value, document.getElementById('recv-ward'), '');
            }
            if (qs.get('actualWeightGram')) document.getElementById('inp-weight').value = qs.get('actualWeightGram');
            if (qs.get('lengthCm')) document.getElementById('inp-len').value = qs.get('lengthCm');
            if (qs.get('widthCm')) document.getElementById('inp-wid').value = qs.get('widthCm');
            if (qs.get('heightCm')) document.getElementById('inp-hei').value = qs.get('heightCm');
            if (qs.get('codAmount')) document.getElementById('inp-cod').value = qs.get('codAmount');
            if (qs.get('declaredValue')) document.getElementById('inp-declared').value = qs.get('declaredValue');
            if (qs.get('feePayer') === 'SENDER' || qs.get('feePayer') === 'RECEIVER') {
                selectedFeePayer = qs.get('feePayer');
                document.querySelectorAll('[data-payer]').forEach(function (b) {
                    b.classList.toggle('is-selected', b.getAttribute('data-payer') === selectedFeePayer);
                });
            }

            renderServiceCards();
            updateVolumetricHelper();
            await refreshQuote();
            global.shopCommon.renderLucide();
        } catch (_) {
            global.shopCommon.showToast('Không thể khởi tạo dữ liệu tạo vận đơn.', 'error');
        }
    }

    async function applyNormalizedAddress(provinceCode, wardCode, streetDetail) {
        const recvProv = document.getElementById('recv-province');
        const recvWard = document.getElementById('recv-ward');
        const recvStreet = document.getElementById('recv-street');
        if (!recvProv || !recvWard) return;

        if (provinceCode) {
            recvProv.value = provinceCode;
            recvProv.classList.remove('is-invalid');
            await loadWards(provinceCode, recvWard, wardCode || '');
            if (wardCode) {
                recvWard.value = wardCode;
                recvWard.classList.remove('is-invalid');
            }
        }
        if (streetDetail && streetDetail.trim() && recvStreet) {
            recvStreet.value = streetDetail.trim();
            recvStreet.classList.remove('is-invalid');
        }
        scheduleQuote();
        global.shopCommon.showToast('Đã áp dụng địa chỉ chuẩn hóa 2 cấp.');
    }

    async function handleNormalizeAddress() {
        const pasteInput = document.getElementById('smart-addr-paste');
        const resultBox = document.getElementById('smart-addr-result');
        const btn = document.getElementById('btn-normalize-addr');
        if (!pasteInput || !resultBox || !btn) return;

        const rawText = (pasteInput.value || '').trim();
        const currentStreet = (document.getElementById('recv-street')?.value || '').trim();
        const esc = global.shopCommon.escapeHtml;

        if (!rawText) {
            resultBox.innerHTML = '<div class="rounded-3 border px-3 py-2 small" style="background:var(--le-warning-container);border-color:var(--le-warning-border) !important;color:var(--le-on-warning-container);">Vui lòng nhập hoặc dán địa chỉ cần chuẩn hóa (VD: <em>45 Hai Bà Trưng, P. Bến Nghé, Q.1, TP.HCM</em>).</div>';
            resultBox.hidden = false;
            pasteInput.focus();
            return;
        }

        const origText = btn.textContent;
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>Đang xử lý';
        try {
            const res = await global.shopCommon.apiMutation('/api/address/normalize', {
                method: 'POST',
                body: { rawText: rawText, streetDetail: currentStreet || null, queueUnverified: false }
            });
            const data = await res.json().catch(function () { return null; });
            if (!res.ok || !data) {
                const msg = (data && data.message) || 'Không thể chuẩn hóa địa chỉ lúc này. Vui lòng chọn thủ công bên dưới.';
                resultBox.innerHTML = '<div class="rounded-3 border px-3 py-2 small" style="background:var(--le-rose);border-color:var(--le-rose-line) !important;color:var(--le-primary-hover);">' + esc(msg) + '</div>';
                resultBox.hidden = false;
                return;
            }

            const score = Number(data.matchScore || 0);
            const pct = Math.round(score * 100);
            const status = data.status || 'PENDING_REVIEW';
            const isVerified = status === 'VERIFIED' && !data.ambiguousSplit && data.provinceCode && data.wardCode;
            const badgeHtml = isVerified
                ? '<span class="le-shop-badge le-badge-success">Độ tin cậy cao (' + pct + '%)</span>'
                : (status === 'SUGGESTED'
                    ? '<span class="le-shop-badge le-badge-info">Đề xuất cần xác nhận (' + pct + '%)</span>'
                    : '<span class="le-shop-badge le-badge-warning">Cần kiểm tra thủ công (' + pct + '%)</span>');

            const candidates = Array.isArray(data.candidates) ? data.candidates : [];
            const hasPrimary = Boolean(data.provinceCode && data.wardCode && data.wardName);
            const suggestedText = hasPrimary
                ? ((data.streetDetail ? (data.streetDetail + ', ') : '') + data.wardName + ', ' + (data.provinceName || ''))
                : '';

            let actionsHtml = '';
            if (isVerified) {
                actionsHtml = '<div class="d-flex flex-wrap gap-2 mt-2">' +
                    '<button type="button" id="btn-apply-norm-primary" class="le-shop-btn le-shop-btn-primary" style="min-height:32px;padding:4px 12px;font-size:12px;">Áp dụng địa chỉ này</button>' +
                    '<button type="button" id="btn-dismiss-norm" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 12px;font-size:12px;">Giữ nguyên để tự chọn</button>' +
                    '</div>';
            } else if (hasPrimary && !data.ambiguousSplit) {
                actionsHtml = '<div class="d-flex flex-wrap gap-2 mt-2">' +
                    '<button type="button" id="btn-apply-norm-primary" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 12px;font-size:12px;">Áp dụng đề xuất này</button>' +
                    '<button type="button" id="btn-queue-norm" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 12px;font-size:12px;">Gửi duyệt ánh xạ</button>' +
                    '</div>';
            } else {
                actionsHtml = '<div class="d-flex flex-wrap gap-2 mt-2">' +
                    '<button type="button" id="btn-queue-norm" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 12px;font-size:12px;">Gửi vào hàng đợi duyệt địa chỉ</button>' +
                    '<button type="button" id="btn-dismiss-norm" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 12px;font-size:12px;">Tự chọn thủ công</button>' +
                    '</div>';
            }

            const candListHtml = (!isVerified && candidates.length > 0)
                ? '<div class="mt-2 pt-2 border-top d-flex flex-column gap-1" style="border-color:var(--le-outline) !important;">' +
                    '<div class="fw-semibold" style="font-size:12px;color:var(--le-ink-label);">Chọn đơn vị hành chính phù hợp:</div>' +
                    candidates.map(function (c, idx) {
                        const cPct = Math.round(Number(c.matchScore || 0) * 100);
                        return '<div class="d-flex align-items-center justify-content-between gap-2 rounded px-2 py-1 bg-white border" style="border-color:var(--le-outline) !important;">' +
                            '<span class="small">' + esc(c.wardName) + ', ' + esc(c.provinceName) + ' <span class="text-muted le-tabular">(' + cPct + '%)</span></span>' +
                            '<button type="button" class="le-shop-btn le-shop-btn-outline" data-pick-cand="' + idx + '" style="min-height:28px;padding:2px 10px;font-size:11px;">Chọn</button>' +
                            '</div>';
                    }).join('') +
                  '</div>'
                : '';

            const boxStyle = isVerified
                ? 'background:var(--le-success-container);border-color:var(--le-success-border) !important;'
                : 'background:var(--le-warning-container);border-color:var(--le-warning-border) !important;';

            resultBox.innerHTML = '<div class="rounded-3 border p-3 small" style="' + boxStyle + '">' +
                '<div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">' +
                    badgeHtml +
                    (data.ambiguousSplit ? '<span class="le-shop-badge le-badge-danger">Địa giới tách 1→nhiều</span>' : '') +
                '</div>' +
                (suggestedText
                    ? '<div class="fw-semibold" style="color:var(--le-on-surface);">Địa chỉ đề xuất: ' + esc(suggestedText) + '</div>'
                    : '<div class="fw-semibold" style="color:var(--le-on-warning-container);">Không tìm thấy Phường/Xã khớp đủ tin cậy — chưa tự động thay đổi biểu mẫu.</div>') +
                (!isVerified && data.ambiguousSplit
                    ? '<div class="mt-1" style="color:var(--le-on-warning-container);">Địa giới cũ được tách thành nhiều Phường/Xã mới, vui lòng chọn chính xác bên dưới hoặc tự chọn ở ô Tỉnh/Phường.</div>'
                    : '') +
                candListHtml +
                actionsHtml +
                '</div>';
            resultBox.hidden = false;

            document.getElementById('btn-apply-norm-primary')?.addEventListener('click', function () {
                applyNormalizedAddress(data.provinceCode, data.wardCode, data.streetDetail);
            });
            document.getElementById('btn-dismiss-norm')?.addEventListener('click', function () {
                resultBox.hidden = true;
            });
            document.getElementById('btn-queue-norm')?.addEventListener('click', async function () {
                const qBtn = document.getElementById('btn-queue-norm');
                if (qBtn) qBtn.disabled = true;
                try {
                    const qRes = await global.shopCommon.apiMutation('/api/address/normalize-and-save', {
                        method: 'POST',
                        body: { rawText: rawText, streetDetail: currentStreet || null, queueUnverified: true }
                    });
                    if (qRes.ok) {
                        global.shopCommon.showToast('Đã gửi địa chỉ vào hàng đợi duyệt thủ công.');
                    } else {
                        global.shopCommon.showToast('Không thể gửi hàng đợi duyệt địa chỉ.', 'error');
                    }
                } finally {
                    if (qBtn) qBtn.disabled = false;
                }
            });
            resultBox.querySelectorAll('[data-pick-cand]').forEach(function (cBtn) {
                cBtn.addEventListener('click', function () {
                    const c = candidates[Number(cBtn.getAttribute('data-pick-cand'))];
                    if (c) {
                        applyNormalizedAddress(c.provinceCode, c.wardCode, data.streetDetail);
                    }
                });
            });
        } catch (_) {
            resultBox.innerHTML = '<div class="rounded-3 border px-3 py-2 small" style="background:var(--le-rose);border-color:var(--le-rose-line) !important;color:var(--le-primary-hover);">Lỗi kết nối máy chủ khi chuẩn hóa địa chỉ. Vui lòng chọn thủ công bên dưới.</div>';
            resultBox.hidden = false;
        } finally {
            btn.disabled = false;
            btn.textContent = origText;
            global.shopCommon.renderLucide();
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        document.getElementById('btn-toggle-pickup').addEventListener('click', function () {
            const box = document.getElementById('pickup-edit-fields');
            box.hidden = !box.hidden;
            usePickupOverride = !box.hidden || !defaultPickupAddressId;
            scheduleQuote();
        });

        document.getElementById('btn-normalize-addr').addEventListener('click', handleNormalizeAddress);

        document.getElementById('pickup-province').addEventListener('change', function () {
            usePickupOverride = true;
            loadWards(this.value, document.getElementById('pickup-ward'), '');
            scheduleQuote();
        });

        document.getElementById('recv-province').addEventListener('change', function () {
            loadWards(this.value, document.getElementById('recv-ward'), '');
            scheduleQuote();
        });

        ['pickup-ward', 'recv-ward'].forEach(function (id) {
            document.getElementById(id)?.addEventListener('change', function () {
                const opt = this.selectedOptions[0];
                if (this.value && !opt?.dataset.hubId) {
                    this.classList.add('is-invalid');
                    const label = id === 'pickup-ward' ? 'lấy hàng' : 'giao';
                    global.shopCommon.showToast('Hệ thống hiện không hỗ trợ ' + label + ' ở khu vực này.', 'error');
                } else {
                    this.classList.remove('is-invalid');
                }
            });
        });

        document.querySelectorAll('[data-payer]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectedFeePayer = btn.getAttribute('data-payer');
                document.querySelectorAll('[data-payer]').forEach(function (b) {
                    b.classList.toggle('is-selected', b === btn);
                });
                scheduleQuote();
            });
        });

        ['inp-weight', 'inp-len', 'inp-wid', 'inp-hei', 'inp-cod', 'inp-declared'].forEach(function (id) {
            document.getElementById(id).addEventListener('input', scheduleQuote);
        });

        document.getElementById('btn-submit-shipment').addEventListener('click', submitShipment);

        document.getElementById('btn-suc-copy').addEventListener('click', function () {
            if (createdShipment) {
                global.shopCommon.copyText(createdShipment.trackingCode, 'Đã sao chép mã ' + createdShipment.trackingCode);
            }
        });
        document.getElementById('btn-suc-print').addEventListener('click', function () {
            if (createdShipment) {
                global.shopCommon.openA6LabelModal(createdShipment.trackingCode);
            }
        });
        document.getElementById('btn-suc-next').addEventListener('click', function () {
            idempotencyKey = generateUuid();
            createdShipment = null;
            document.getElementById('create-success-workspace').hidden = true;
            document.getElementById('create-form-workspace').classList.remove('d-none');
            document.getElementById('recv-name').value = '';
            document.getElementById('recv-phone').value = '';
            document.getElementById('recv-province').value = '';
            loadWards('', document.getElementById('recv-ward'), '');
            document.getElementById('recv-street').value = '';
            const smartPaste = document.getElementById('smart-addr-paste');
            if (smartPaste) smartPaste.value = '';
            const smartResult = document.getElementById('smart-addr-result');
            if (smartResult) {
                smartResult.hidden = true;
                smartResult.innerHTML = '';
            }
            document.getElementById('inp-weight').value = '';
            document.getElementById('inp-len').value = '';
            document.getElementById('inp-wid').value = '';
            document.getElementById('inp-hei').value = '';
            document.getElementById('inp-cod').value = '';
            document.getElementById('inp-declared').value = '';
            document.getElementById('deliv-date').value = '';
            document.getElementById('deliv-from').value = '';
            document.getElementById('deliv-to').value = '';
            clearErrors();
            refreshQuote();
        });

        init();
    });
})(window);

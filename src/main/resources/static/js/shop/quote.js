(function (global) {
    'use strict';

    let serviceTypes = [];
    let selectedServiceCode = '';
    let selectedPayer = 'SENDER';
    let debounceTimer = null;

    function getServiceDisplayMeta(svc) {
        if (!svc) {
            return {
                title: 'Dịch vụ vận chuyển',
                mode: 'Vận chuyển tiêu chuẩn',
                tag: 'Tiêu chuẩn',
                tagCls: 'le-badge-neutral',
                icon: 'package',
                iconStyle: 'background:var(--le-surface-subtle);color:var(--le-ink-label);'
            };
        }
        if (svc.code === 'STANDARD') {
            return {
                title: 'Tiêu chuẩn',
                mode: 'Vận chuyển đường bộ',
                tag: 'Tiết kiệm',
                tagCls: 'le-badge-success',
                icon: 'truck',
                iconStyle: 'background:#F0FDF4;color:#15803D;'
            };
        }
        if (svc.code === 'EXPRESS') {
            return {
                title: 'Chuyển phát nhanh',
                mode: 'Vận chuyển đường hàng không',
                tag: 'Nhanh chóng',
                tagCls: 'le-badge-info',
                icon: 'plane',
                iconStyle: 'background:#EFF6FF;color:#2563EB;'
            };
        }
        return {
            title: svc.name || svc.code,
            mode: 'Dịch vụ vận chuyển',
            tag: svc.code,
            tagCls: 'le-badge-neutral',
            icon: 'package',
            iconStyle: 'background:var(--le-surface-subtle);color:var(--le-ink-label);'
        };
    }

    function formatZoneBadge(zoneType) {
        const label = global.shopCommon.ZONE_LABELS[zoneType];
        if (!label) return zoneType || '—';
        return 'Tuyến ' + label.toLowerCase();
    }

    function renderServiceCards() {
        const grid = document.getElementById('quote-service-grid');
        if (!serviceTypes.length) {
            grid.innerHTML = '<div class="col-12 text-danger" style="font-size:13px;">Chưa có dịch vụ vận chuyển nào.</div>';
            return;
        }
        grid.innerHTML = serviceTypes.map(function (svc) {
            const active = svc.code === selectedServiceCode;
            const meta = getServiceDisplayMeta(svc);
            return '<div class="col-12 col-sm-6">'
                + '<button type="button" data-q-service="' + global.shopCommon.escapeHtml(svc.code) + '" class="le-quote-svc-card ' + (active ? 'is-selected' : '') + '" aria-pressed="' + (active ? 'true' : 'false') + '">'
                + '  <div class="d-flex align-items-start justify-content-between gap-2 w-100">'
                + '    <div class="d-flex align-items-center gap-2">'
                + '      <span class="le-quote-svc-icon" style="' + meta.iconStyle + '" aria-hidden="true">'
                + '        <i data-lucide="' + global.shopCommon.escapeHtml(meta.icon) + '" style="width:16px;height:16px;"></i>'
                + '      </span>'
                + '      <span class="fw-bold" style="font-size:14px;color:var(--le-on-surface);">' + global.shopCommon.escapeHtml(meta.title) + '</span>'
                + '    </div>'
                + '    <span class="le-shop-badge ' + meta.tagCls + '">' + global.shopCommon.escapeHtml(meta.tag) + '</span>'
                + '  </div>'
                + '  <div class="d-flex align-items-center justify-content-between gap-2 w-100">'
                + '    <span style="font-size:12px;color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(meta.mode) + '</span>'
                + '    <span class="le-tabular" style="font-size:11px;color:var(--le-muted);">Hệ số ÷' + global.shopCommon.formatNumber(svc.volumetricDivisor) + '</span>'
                + '  </div>'
                + '</button>'
                + '</div>';
        }).join('');

        grid.querySelectorAll('[data-q-service]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectedServiceCode = btn.getAttribute('data-q-service');
                renderServiceCards();
                calculateQuote(false);
            });
        });

        const modalTabs = document.getElementById('rate-modal-tabs');
        if (modalTabs) {
            modalTabs.innerHTML = serviceTypes.map(function (svc, idx) {
                const meta = getServiceDisplayMeta(svc);
                return '<button type="button" role="tab" class="le-shop-tab ' + (idx === 0 ? 'is-active' : '') + '" data-rate-tab="' + global.shopCommon.escapeHtml(svc.code) + '">'
                    + global.shopCommon.escapeHtml(meta.title) + ' (÷' + global.shopCommon.formatNumber(svc.volumetricDivisor) + ')'
                    + '</button>';
            }).join('');
            modalTabs.querySelectorAll('[data-rate-tab]').forEach(function (t) {
                t.addEventListener('click', function () {
                    modalTabs.querySelectorAll('[data-rate-tab]').forEach(function (x) { x.classList.remove('is-active'); });
                    t.classList.add('is-active');
                });
            });
        }

        global.shopCommon.renderLucide();
    }

    async function calculateQuote(showSuccessToast) {
        const errBox = document.getElementById('quote-api-error');
        errBox.classList.add('d-none');

        const fromProv = document.getElementById('q-from-province').value;
        const toProv = document.getElementById('q-to-province').value;
        const weight = Number(document.getElementById('q-weight').value) || 0;
        if (!selectedServiceCode || !fromProv || !toProv || weight < 1) return;

        const len = Number(document.getElementById('q-len').value) || null;
        const wid = Number(document.getElementById('q-wid').value) || null;
        const hei = Number(document.getElementById('q-hei').value) || null;
        const cod = Math.max(0, Number(document.getElementById('q-cod').value) || 0);
        const declared = Math.max(0, Number(document.getElementById('q-declared').value) || 0);

        try {
            const res = await global.shopCommon.apiMutation('/api/public/quote', {
                method: 'POST',
                body: {
                    serviceTypeCode: selectedServiceCode,
                    senderProvinceCode: fromProv,
                    receiverProvinceCode: toProv,
                    actualWeightGram: weight,
                    lengthCm: len && len > 0 ? len : null,
                    widthCm: wid && wid > 0 ? wid : null,
                    heightCm: hei && hei > 0 ? hei : null,
                    declaredValue: declared,
                    codAmount: cod,
                    feePayer: selectedPayer
                }
            });
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                errBox.textContent = err.message;
                errBox.classList.remove('d-none');
                return;
            }
            const q = await res.json();
            document.getElementById('res-zone-tag').textContent = formatZoneBadge(q.zoneType);
            document.getElementById('res-actual-w').textContent = global.shopCommon.formatNumber(q.actualWeightGram) + ' g';

            const svc = serviceTypes.find(function (s) { return s.code === q.serviceTypeCode; });
            const divisor = (svc && svc.volumetricDivisor) || 6000;
            if (len && wid && hei) {
                document.getElementById('res-vol-label').textContent = 'Khối lượng quy đổi (' + len + '×' + wid + '×' + hei + ' ÷ ' + global.shopCommon.formatNumber(divisor) + ')';
            } else {
                document.getElementById('res-vol-label').textContent = 'Khối lượng quy đổi';
            }
            document.getElementById('res-vol-w').textContent = global.shopCommon.formatNumber(q.volumetricWeightGram) + ' g';
            document.getElementById('res-bill-w').textContent = global.shopCommon.formatNumber(q.chargeableWeightGram) + ' g';

            document.getElementById('res-base-fee').textContent = global.shopCommon.formatVnd(q.baseFee);
            document.getElementById('res-ins-fee').textContent = global.shopCommon.formatVnd(q.insuranceFee);
            document.getElementById('res-total-fee').textContent = global.shopCommon.formatVnd(q.shippingFee);
            document.getElementById('res-return-fee').textContent = global.shopCommon.formatVnd(q.returnFee);

            const codAmountEl = document.getElementById('res-cod-amount');
            const codSubEl = document.getElementById('res-cod-sub');
            const payerLabelEl = document.getElementById('res-payer-row-label');
            const payerValueEl = document.getElementById('res-payer-row-value');
            const payerNoteEl = document.getElementById('res-payer-row-note');

            if (selectedPayer === 'SENDER') {
                codAmountEl.textContent = global.shopCommon.formatVnd(q.amountToCollect);
                codSubEl.textContent = 'Số tiền Shipper thu từ người nhận';
                payerLabelEl.textContent = 'Người gửi thanh toán cước';
                payerValueEl.textContent = global.shopCommon.formatVnd(q.shippingFee);
                payerNoteEl.textContent = 'Khoản cước được ghi nhận để khấu trừ khi đối soát COD.';
            } else {
                codAmountEl.textContent = global.shopCommon.formatVnd(cod);
                codSubEl.textContent = 'Tiền hàng thu hộ (chưa gồm phí vận chuyển)';
                payerLabelEl.textContent = 'Tổng tiền Shipper thu từ người nhận';
                payerValueEl.textContent = global.shopCommon.formatVnd(q.amountToCollect);
                payerNoteEl.textContent = 'Gồm ' + global.shopCommon.formatVnd(cod) + ' tiền COD thu hộ + '
                    + global.shopCommon.formatVnd(q.shippingFee) + ' phí vận chuyển (Người nhận trả).';
            }

            if (showSuccessToast) {
                global.shopCommon.showToast('Đã cập nhật báo giá cước vận chuyển.');
            }
        } catch (_) {
            errBox.textContent = 'Lỗi kết nối khi tính cước.';
            errBox.classList.remove('d-none');
        }
    }

    function scheduleCalc() {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(function () { calculateQuote(false); }, 250);
    }

    async function init() {
        try {
            await global.shopCommon.whenReady();
            const [provRes, svcRes, shopProfRes] = await Promise.all([
                global.apiFetch('/api/public/provinces'),
                global.apiFetch('/api/public/service-types'),
                global.apiFetch('/api/shop/profile')
            ]);
            const provinces = provRes.ok ? await provRes.json() : [];
            serviceTypes = global.shopCommon.sortServiceTypes(svcRes.ok ? await svcRes.json() : []);
            const shopProf = shopProfRes.ok ? await shopProfRes.json() : null;

            const opts = provinces.map(function (p) {
                return '<option value="' + global.shopCommon.escapeHtml(p.code) + '">' + global.shopCommon.escapeHtml(p.name) + '</option>';
            }).join('');

            const fromSel = document.getElementById('q-from-province');
            const toSel = document.getElementById('q-to-province');
            fromSel.innerHTML = opts;
            toSel.innerHTML = opts;

            if (shopProf && shopProf.pickupAddress && shopProf.pickupAddress.provinceCode) {
                fromSel.value = shopProf.pickupAddress.provinceCode;
            }
            if (provinces.length > 1 && toSel.value === fromSel.value) {
                toSel.selectedIndex = 1;
            }

            if (serviceTypes.length) {
                selectedServiceCode = serviceTypes[0].code;
            }
            renderServiceCards();
            await calculateQuote(false);
            global.shopCommon.renderLucide();
        } catch (_) {
            global.shopCommon.showToast('Không thể tải dữ liệu báo giá.', 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        document.querySelectorAll('[data-q-payer]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectedPayer = btn.getAttribute('data-q-payer');
                document.querySelectorAll('[data-q-payer]').forEach(function (b) {
                    b.classList.toggle('is-selected', b === btn);
                });
                calculateQuote(false);
            });
        });

        ['q-from-province', 'q-to-province'].forEach(function (id) {
            document.getElementById(id).addEventListener('change', scheduleCalc);
        });
        ['q-weight', 'q-len', 'q-wid', 'q-hei', 'q-cod', 'q-declared'].forEach(function (id) {
            document.getElementById(id).addEventListener('input', scheduleCalc);
        });

        document.getElementById('btn-calc-quote').addEventListener('click', function () {
            calculateQuote(true);
        });

        document.getElementById('btn-use-quote').addEventListener('click', function () {
            const qs = new URLSearchParams({
                serviceTypeCode: selectedServiceCode,
                receiverProvinceCode: document.getElementById('q-to-province').value,
                actualWeightGram: document.getElementById('q-weight').value,
                lengthCm: document.getElementById('q-len').value,
                widthCm: document.getElementById('q-wid').value,
                heightCm: document.getElementById('q-hei').value,
                codAmount: document.getElementById('q-cod').value,
                declaredValue: document.getElementById('q-declared').value,
                feePayer: selectedPayer
            });
            global.location.assign('/shop/shipments/new?' + qs.toString());
        });

        init();
    });
})(window);

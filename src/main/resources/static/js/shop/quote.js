(function (global) {
    'use strict';

    let serviceTypes = [];
    let activeRateCards = [];
    let rateCardsLoaded = false;
    let selectedModalSvcCode = '';
    let selectedServiceCode = '';
    let selectedPayer = 'SENDER';
    let debounceTimer = null;

    const ZONE_SCOPE_DESC = {
        INTRA_PROVINCE: 'Giao nhận trong cùng Tỉnh/Thành phố',
        SAME_REGION: 'Khác Tỉnh/Thành, cùng miền (Bắc / Trung / Nam)',
        INTER_REGION: 'Giao nhận liên miền toàn quốc'
    };

    const ZONE_ORDER = { INTRA_PROVINCE: 0, SAME_REGION: 1, INTER_REGION: 2 };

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
            if (!selectedModalSvcCode && serviceTypes.length) {
                selectedModalSvcCode = serviceTypes[0].code;
            }
            modalTabs.innerHTML = serviceTypes.map(function (svc) {
                const meta = getServiceDisplayMeta(svc);
                const isAct = svc.code === selectedModalSvcCode;
                return '<button type="button" role="tab" aria-selected="' + (isAct ? 'true' : 'false') + '" class="le-shop-tab ' + (isAct ? 'is-active' : '') + '" data-rate-tab="' + global.shopCommon.escapeHtml(svc.code) + '">'
                    + global.shopCommon.escapeHtml(meta.title) + ' (÷' + global.shopCommon.formatNumber(svc.volumetricDivisor) + ')'
                    + '</button>';
            }).join('');
            modalTabs.querySelectorAll('[data-rate-tab]').forEach(function (t) {
                t.addEventListener('click', function () {
                    selectedModalSvcCode = t.getAttribute('data-rate-tab') || '';
                    modalTabs.querySelectorAll('[data-rate-tab]').forEach(function (x) {
                        const active = x === t;
                        x.classList.toggle('is-active', active);
                        x.setAttribute('aria-selected', active ? 'true' : 'false');
                    });
                    renderRateModalTable();
                });
            });
        }

        global.shopCommon.renderLucide();
    }

    function renderRateModalTable() {
        const tbody = document.getElementById('rate-modal-tbody');
        if (!tbody) return;
        const esc = global.shopCommon.escapeHtml;
        const c = global.shopCommon;

        const targetCode = selectedModalSvcCode || (serviceTypes[0] && serviceTypes[0].code) || '';
        const rows = activeRateCards
            .filter(function (rc) { return rc.serviceTypeCode === targetCode; })
            .slice()
            .sort(function (a, b) {
                return (ZONE_ORDER[a.zoneType] ?? 9) - (ZONE_ORDER[b.zoneType] ?? 9);
            });

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4" style="color:var(--le-muted);">Chưa có biểu phí đang áp dụng cho gói dịch vụ này.</td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(function (rc) {
            const zLabel = c.ZONE_LABELS[rc.zoneType] || rc.zoneType;
            const zScope = ZONE_SCOPE_DESC[rc.zoneType] || 'Theo vùng địa giới 2 cấp';
            const returnPct = Math.round(Number(rc.returnFeeRatio || 0) * 100);
            return '<tr>'
                + '<td class="fw-semibold" style="color:var(--le-on-surface);">' + esc(zLabel) + '</td>'
                + '<td style="color:var(--le-ink-nav);">' + esc(zScope) + '</td>'
                + '<td><strong style="color:var(--le-on-surface);">' + c.formatVnd(rc.basePrice) + '</strong>'
                + '  <span style="color:var(--le-muted);font-size:12px;"> (đến ' + c.formatNumber(rc.baseWeightGram) + 'g)</span></td>'
                + '<td>+' + c.formatVnd(rc.stepPrice) + ' <span style="color:var(--le-muted);font-size:12px;">/ ' + c.formatNumber(rc.stepWeightGram) + 'g</span></td>'
                + '<td class="fw-medium">' + returnPct + '% cước cơ bản</td>'
                + '</tr>';
        }).join('');
    }

    async function loadRateCardsForModal() {
        const tbody = document.getElementById('rate-modal-tbody');
        if (!tbody) return;
        if (rateCardsLoaded) {
            renderRateModalTable();
            return;
        }
        tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4" style="color:var(--le-muted);">'
            + '<span class="spinner-border spinner-border-sm text-danger me-2" role="status" aria-hidden="true"></span>Đang tải bảng giá hiện hành...</td></tr>';
        try {
            const res = await global.apiFetch('/api/public/rate-cards');
            if (!res.ok) {
                tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4 text-danger">Không thể tải bảng giá lúc này. Vui lòng thử lại sau.</td></tr>';
                return;
            }
            const data = await res.json();
            activeRateCards = Array.isArray(data) ? data : [];
            rateCardsLoaded = true;
            renderRateModalTable();
        } catch (_) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4 text-danger">Lỗi kết nối máy chủ khi tải bảng giá.</td></tr>';
        }
    }

    function resetQuoteResult() {
        document.getElementById('res-zone-tag').textContent = 'Nhập thông số';
        ['res-actual-w', 'res-vol-w', 'res-bill-w', 'res-base-fee', 'res-ins-fee',
         'res-total-fee', 'res-return-fee', 'res-cod-amount', 'res-payer-row-value', 'res-payer-row-note'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.textContent = '—';
        });
        document.getElementById('res-vol-label').textContent = 'Khối lượng quy đổi';
    }

    function validateQuoteForm(requireWeight) {
        const v = global.ShipmentFormValidation;
        const formRoot = document.getElementById('shop-quote-form');
        const weightEl = document.getElementById('q-weight');
        const lenEl = document.getElementById('q-len');
        const widEl = document.getElementById('q-wid');
        const heiEl = document.getElementById('q-hei');
        const codEl = document.getElementById('q-cod');
        const declEl = document.getElementById('q-declared');
        const svc = serviceTypes.find(function (s) { return s.code === selectedServiceCode; });
        const divisor = (svc && svc.volumetricDivisor) || 6000;

        const pkg = v.validatePackageFields({
            weightRaw: weightEl.value,
            lengthRaw: lenEl.value,
            widthRaw: widEl.value,
            heightRaw: heiEl.value,
            codRaw: codEl.value,
            declaredRaw: declEl.value,
            divisor: divisor,
            requireWeight: requireWeight,
            limits: v.readLimits(formRoot)
        });
        v.setFieldError(weightEl, pkg.errors.weight || '');
        v.setFieldError(lenEl, pkg.errors.length || '');
        v.setFieldError(widEl, pkg.errors.width || '');
        v.setFieldError(heiEl, pkg.errors.height || '');
        v.setFieldError(codEl, pkg.errors.cod || '');
        v.setFieldError(declEl, pkg.errors.declared || '');
        return pkg;
    }

    async function calculateQuote(explicitTrigger) {
        const errBox = document.getElementById('q-quote-error');
        if (errBox) {
            errBox.textContent = '';
            errBox.classList.add('d-none');
        }
        const fromProv = document.getElementById('q-from-province').value;
        const toProv = document.getElementById('q-to-province').value;
        const weightVal = document.getElementById('q-weight').value;
        const pkg = validateQuoteForm(Boolean(explicitTrigger || (weightVal && weightVal.trim() !== '')));

        if (!pkg.valid) {
            resetQuoteResult();
            if (errBox) {
                errBox.textContent = Object.values(pkg.errors)[0] || 'Vui lòng kiểm tra lại thông số.';
                errBox.classList.remove('d-none');
            }
            return;
        }
        if (!selectedServiceCode || !fromProv || !toProv || !pkg.values.actualWeightGram) {
            resetQuoteResult();
            if (explicitTrigger && errBox) {
                errBox.textContent = 'Vui lòng chọn Tỉnh/Thành gửi–nhận và nhập khối lượng thực tế tối thiểu 1 gram.';
                errBox.classList.remove('d-none');
            }
            return;
        }

        const len = pkg.values.lengthCm;
        const wid = pkg.values.widthCm;
        const hei = pkg.values.heightCm;
        const cod = pkg.values.codAmount;
        const declared = pkg.values.declaredValue;

        try {
            const res = await global.shopCommon.apiMutation('/api/public/quote', {
                method: 'POST',
                body: {
                    serviceTypeCode: selectedServiceCode,
                    senderProvinceCode: fromProv,
                    receiverProvinceCode: toProv,
                    actualWeightGram: pkg.values.actualWeightGram,
                    lengthCm: len,
                    widthCm: wid,
                    heightCm: hei,
                    declaredValue: declared,
                    codAmount: cod,
                    feePayer: selectedPayer
                }
            });
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                global.shopCommon.showToast(err.message, 'error');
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

            if (explicitTrigger) {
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
            resetQuoteResult();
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
            const pkg = validateQuoteForm(true);
            if (!pkg.valid) {
                const errBox = document.getElementById('q-quote-error');
                if (errBox) {
                    errBox.textContent = Object.values(pkg.errors)[0] || 'Vui lòng sửa thông số không hợp lệ.';
                    errBox.classList.remove('d-none');
                }
                return;
            }
            const qs = new URLSearchParams({
                serviceTypeCode: selectedServiceCode,
                receiverProvinceCode: document.getElementById('q-to-province').value,
                actualWeightGram: String(pkg.values.actualWeightGram),
                lengthCm: pkg.values.lengthCm != null ? String(pkg.values.lengthCm) : '',
                widthCm: pkg.values.widthCm != null ? String(pkg.values.widthCm) : '',
                heightCm: pkg.values.heightCm != null ? String(pkg.values.heightCm) : '',
                codAmount: String(pkg.values.codAmount),
                declaredValue: String(pkg.values.declaredValue),
                feePayer: selectedPayer
            });
            global.location.assign('/shop/shipments/new?' + qs.toString());
        });

        document.getElementById('shopRateCardModal')?.addEventListener('show.bs.modal', loadRateCardsForModal);
        document.getElementById('btn-view-rate-card')?.addEventListener('click', loadRateCardsForModal);

        init();
    });
})(window);

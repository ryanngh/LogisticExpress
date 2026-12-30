(function (global) {
    'use strict';

    let shipmentId = '';
    let trackingCode = '';
    let originHubId = '';

    let assignModalInstance = null;
    let intakeModalInstance = null;
    let reweighModalInstance = null;
    let podModalInstance = null;
    let pinMapCtrl = null;
    let currentPinMode = 'delivery';
    let isEditingPin = false;
    const autoRegeocodedIds = new Set();
    const pinState = {
        canEditCoords: false,
        canRegeocode: false,
        pickup: { addrId: '', lat: null, lng: null, wardLat: null, wardLng: null, text: '' },
        delivery: { addrId: '', lat: null, lng: null, wardLat: null, wardLng: null, text: '' }
    };

    function refreshIcons() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }
    }

    function initTooltips() {
        if (!global.bootstrap || !global.bootstrap.Tooltip) return;
        document.querySelectorAll('[data-detail-tooltip]').forEach(function (el) {
            new global.bootstrap.Tooltip(el, {
                trigger: 'hover focus',
                placement: 'top'
            });
        });
    }

    function showToast(message, variant) {
        global.opsCommon.showToast(message, variant);
    }

    async function copyTextWithToast(text, label, btnEl) {
        if (!text) return;
        let copied = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
                copied = true;
            }
        } catch (_) { /* fallback below */ }

        if (!copied) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                copied = document.execCommand('copy');
                ta.remove();
            } catch (_) { /* ignore */ }
        }

        if (btnEl) {
            const iconSize = btnEl.id === 'btn-copy-tracking' ? '14px' : '12px';
            btnEl.classList.add('is-copied');
            btnEl.innerHTML = '<i data-lucide="check" style="width:' + iconSize + ';height:' + iconSize + ';" aria-hidden="true"></i>';
            refreshIcons();
            setTimeout(function () {
                btnEl.classList.remove('is-copied');
                btnEl.innerHTML = '<i data-lucide="copy" style="width:' + iconSize + ';height:' + iconSize + ';" aria-hidden="true"></i>';
                refreshIcons();
            }, 1400);
        }

        if (copied) {
            showToast('Đã sao chép ' + label + ' ' + text + '.');
        } else {
            showToast('Không thể sao chép vào bộ nhớ tạm.', 'error');
        }
    }

    function setBoxError(id, msg) {
        const el = document.getElementById(id);
        if (!el) return;
        if (!msg) {
            el.classList.add('d-none');
            el.textContent = '';
            return;
        }
        el.textContent = msg;
        el.classList.remove('d-none');
    }

    async function extractErrorMessage(res, fallback) {
        try {
            const data = await res.json();
            if (data && data.message) return data.message;
        } catch (_) { /* ignore */ }
        return fallback;
    }

    function hydrateStatusLabels() {
        const map = global.opsCommon?.STATUS_MAP || {};
        document.querySelectorAll('[data-status]').forEach(function (el) {
            if (el.id === 'main-content') return;
            const code = el.getAttribute('data-status');
            const meta = map[code];
            if (!meta) return;
            el.className = 'le-badge ' + meta.cls;
            el.textContent = meta.label;
        });

        document.querySelectorAll('[data-status-label]').forEach(function (el) {
            const code = el.getAttribute('data-status-label');
            const meta = map[code];
            if (meta) {
                el.textContent = meta.label;
            }
        });
    }

    function hydrateCurrentLocation() {
        const mainEl = document.getElementById('main-content');
        const pillEl = document.getElementById('detail-location-pill');
        const textEl = document.getElementById('detail-location-text');
        if (!mainEl || !pillEl || !textEl) return;

        const st = mainEl.getAttribute('data-status') || '';
        const originHub = mainEl.getAttribute('data-origin-hub-name') || '';
        const destHub = mainEl.getAttribute('data-dest-hub-name') || '';
        const currentHub = mainEl.getAttribute('data-current-hub-name') || '';

        let label = currentHub || 'Chưa xác định';
        let cls = '';

        switch (st) {
            case 'CREATED':
                label = 'Chờ lấy tại Shop';
                break;
            case 'PICKUP_ASSIGNED':
                label = 'Đang ở Shipper (đi lấy)';
                cls = 'is-shipper';
                break;
            case 'PICKED_UP':
                label = 'Đang ở Shipper';
                cls = 'is-shipper';
                break;
            case 'AT_ORIGIN_HUB':
                label = currentHub || originHub || 'Hub gốc';
                cls = 'is-at-hub';
                break;
            case 'IN_LINEHAUL':
                label = currentHub || 'Đang trung chuyển';
                cls = 'is-at-hub';
                break;
            case 'AT_DEST_HUB':
                label = currentHub || destHub || 'Hub đích';
                cls = 'is-at-hub';
                break;
            case 'OUT_FOR_DELIVERY':
                label = 'Đang ở Shipper (đi giao)';
                cls = 'is-shipper';
                break;
            case 'DELIVERED':
                label = 'Đã giao người nhận';
                cls = 'is-done';
                break;
            case 'DELIVERY_FAILED':
            case 'REFUSED':
            case 'ON_HOLD_FOR_RETURN':
            case 'RETURN_INITIATED':
                label = currentHub || destHub || 'Tại Hub đích';
                cls = 'is-at-hub';
                break;
            case 'IN_RETURN_TRANSIT':
                label = currentHub || 'Đang ở Shipper hoàn';
                cls = 'is-shipper';
                break;
            case 'RETURNED':
                label = 'Đã hoàn Shop';
                break;
            case 'CANCELLED':
                label = 'Đã hủy đơn';
                break;
        }

        pillEl.className = 'le-hub-current-pill' + (cls ? (' ' + cls) : '');
        textEl.textContent = label;
    }

    function bindTabs() {
        const tabs = document.querySelectorAll('[data-detail-tab]');
        tabs.forEach(function (btn) {
            btn.addEventListener('click', function () {
                const targetId = btn.getAttribute('data-detail-tab');
                tabs.forEach(function (b) {
                    const active = b === btn;
                    b.classList.toggle('is-active', active);
                    b.setAttribute('aria-selected', String(active));
                    const panel = document.getElementById(b.getAttribute('data-detail-tab'));
                    if (panel) panel.classList.toggle('d-none', !active);
                });
                if (targetId === 'panel-events') {
                    hydrateStatusLabels();
                }
            });
        });
    }

    async function openAssignModal() {
        setBoxError('da-error', '');
        document.getElementById('da-note').value = '';
        const select = document.getElementById('da-shipper-id');
        select.innerHTML = '<option value="">-- Đang tải danh sách Shipper... --</option>';
        assignModalInstance?.show();

        try {
            const q = new URLSearchParams({ role: 'ROLE_SHIPPER' });
            if (originHubId) q.set('hubId', originHubId);
            const res = await global.apiFetch('/api/ops/users?' + q.toString());
            if (!res.ok) {
                setBoxError('da-error', await extractErrorMessage(res, 'Không thể tải danh sách Shipper.'));
                select.innerHTML = '<option value="">Không tải được Shipper</option>';
                return;
            }
            const staff = await res.json();
            const active = (Array.isArray(staff) ? staff : []).filter(function (u) {
                return u.status == null || u.status === 'ACTIVE';
            });
            const esc = global.opsCommon.escapeHtml;
            if (active.length === 0) {
                select.innerHTML = '<option value="">Không có Shipper đang hoạt động tại Hub gốc</option>';
                setBoxError('da-error', 'Chưa có Shipper đang hoạt động thuộc Hub gốc của vận đơn.');
                return;
            }
            select.innerHTML = '<option value="">-- Chọn Shipper nhận lấy hàng --</option>' +
                active.map(function (u) {
                    const plate = u.staffProfile?.vehiclePlate ? ' · ' + u.staffProfile.vehiclePlate : '';
                    return '<option value="' + esc(u.id) + '">' + esc(u.fullName || u.username) + esc(plate) + '</option>';
                }).join('');
        } catch (_) {
            setBoxError('da-error', 'Lỗi kết nối khi tải danh sách Shipper.');
        }
    }

    async function handleAssignSubmit(e) {
        e.preventDefault();
        setBoxError('da-error', '');
        const shipperId = document.getElementById('da-shipper-id').value;
        const note = (document.getElementById('da-note').value || '').trim();
        if (!shipperId) {
            setBoxError('da-error', 'Vui lòng chọn một Shipper.');
            return;
        }
        const btn = document.getElementById('btn-da-submit');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang xác nhận...';
        try {
            const res = await global.apiFetch('/api/ops/shipments/' + encodeURIComponent(shipmentId) + '/assign-pickup', {
                method: 'POST',
                body: { shipperId: shipperId, note: note || null }
            });
            if (!res.ok) {
                setBoxError('da-error', await extractErrorMessage(res, 'Không thể gán Shipper lấy hàng.'));
                return;
            }
            assignModalInstance?.hide();
            global.location.reload();
        } catch (_) {
            setBoxError('da-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    async function handleIntakeSubmit(e) {
        e.preventDefault();
        setBoxError('di-error', '');
        const note = (document.getElementById('di-note').value || '').trim();
        const btn = document.getElementById('btn-di-submit');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang nhập Hub...';
        try {
            const res = await global.apiFetch('/api/ops/shipments/intake', {
                method: 'POST',
                body: {
                    trackingCode: trackingCode,
                    hubId: originHubId || null,
                    note: note || null
                }
            });
            if (!res.ok) {
                setBoxError('di-error', await extractErrorMessage(res, 'Không thể tiếp nhận vận đơn tại Hub.'));
                return;
            }
            intakeModalInstance?.hide();
            global.location.reload();
        } catch (_) {
            setBoxError('di-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    function openReweighModal() {
        const mainEl = document.getElementById('main-content');
        setBoxError('dr-error', '');
        const resultEl = document.getElementById('dr-result');
        if (resultEl) resultEl.classList.add('d-none');

        document.getElementById('dr-weight').value = mainEl?.getAttribute('data-actual-weight') || '';
        document.getElementById('dr-length').value = mainEl?.getAttribute('data-length-cm') || '';
        document.getElementById('dr-width').value = mainEl?.getAttribute('data-width-cm') || '';
        document.getElementById('dr-height').value = mainEl?.getAttribute('data-height-cm') || '';
        document.getElementById('dr-note').value = '';
        reweighModalInstance?.show();
    }

    async function handleReweighSubmit(e) {
        e.preventDefault();
        setBoxError('dr-error', '');
        const resultEl = document.getElementById('dr-result');
        if (resultEl) resultEl.classList.add('d-none');

        const weight = parseInt(document.getElementById('dr-weight').value, 10);
        const lengthVal = document.getElementById('dr-length').value;
        const widthVal = document.getElementById('dr-width').value;
        const heightVal = document.getElementById('dr-height').value;
        const note = (document.getElementById('dr-note').value || '').trim();

        if (!weight || weight <= 0) {
            setBoxError('dr-error', 'Vui lòng nhập cân nặng thực tế (> 0 gram).');
            return;
        }

        const payload = {
            actualWeightGram: weight,
            lengthCm: lengthVal ? parseInt(lengthVal, 10) : null,
            widthCm: widthVal ? parseInt(widthVal, 10) : null,
            heightCm: heightVal ? parseInt(heightVal, 10) : null,
            note: note || null
        };

        const btn = document.getElementById('btn-dr-submit');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang cập nhật...';
        try {
            const res = await global.apiFetch('/api/ops/shipments/' + encodeURIComponent(shipmentId) + '/reweigh', {
                method: 'POST',
                body: payload
            });
            if (!res.ok) {
                setBoxError('dr-error', await extractErrorMessage(res, 'Không thể cập nhật kết quả cân đo.'));
                return;
            }
            const data = await res.json();
            const c = global.opsCommon;
            if (resultEl) {
                resultEl.innerHTML =
                    '<strong>Đã cập nhật cân đo thành công!</strong><br>' +
                    'KL tính cước: ' + c.formatNumber(data.oldChargeableWeightGram) + 'g &rarr; <strong>' + c.formatNumber(data.newChargeableWeightGram) + 'g</strong><br>' +
                    'Cước vận chuyển: ' + c.formatVnd(data.oldShippingFee) + ' &rarr; <strong>' + c.formatVnd(data.newShippingFee) + '</strong>';
                resultEl.classList.remove('d-none');
            }
            setTimeout(function () {
                global.location.reload();
            }, 1200);
        } catch (_) {
            setBoxError('dr-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        shipmentId = mainEl?.getAttribute('data-shipment-id') || '';
        trackingCode = mainEl?.getAttribute('data-tracking-code') || '';
        originHubId = mainEl?.getAttribute('data-origin-hub-id') || '';

        hydrateStatusLabels();
        hydrateCurrentLocation();
        bindTabs();
        initTooltips();

        const tabParam = new URLSearchParams(global.location.search).get('tab');
        if (tabParam === 'events') {
            document.querySelector('[data-detail-tab="panel-events"]')?.click();
        }

        if (global.bootstrap) {
            const m1 = document.getElementById('detailAssignModal');
            const m2 = document.getElementById('detailIntakeModal');
            const m3 = document.getElementById('detailReweighModal');
            const m4 = document.getElementById('podPreviewModal');
            if (m1) assignModalInstance = new global.bootstrap.Modal(m1);
            if (m2) intakeModalInstance = new global.bootstrap.Modal(m2);
            if (m3) reweighModalInstance = new global.bootstrap.Modal(m3);
            if (m4) podModalInstance = new global.bootstrap.Modal(m4);
        }

        const podImg = document.getElementById('pod-preview-img');
        const podBtn = document.getElementById('btn-open-pod-modal');
        if (podImg && podBtn) {
            podImg.addEventListener('error', function () {
                podBtn.classList.add('d-none');
                document.getElementById('pod-zoom-hint')?.classList.add('d-none');
                document.getElementById('pod-load-error')?.classList.remove('d-none');
            });
            podBtn.addEventListener('click', function () {
                podModalInstance?.show();
            });
        }

        document.getElementById('btn-copy-tracking')?.addEventListener('click', function () {
            copyTextWithToast(trackingCode, 'mã vận đơn', this);
        });

        document.querySelectorAll('[data-copy-text]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const txt = btn.getAttribute('data-copy-text');
                const label = btn.getAttribute('data-copy-label') || 'thông tin';
                copyTextWithToast(txt, label, btn);
            });
        });

        let opsA6ModalInstance = null;
        document.getElementById('btn-print-label')?.addEventListener('click', function () {
            const root = document.getElementById('ops-a6-print-root');
            const slot = document.getElementById('ops-a6-preview-slot');
            if (root && slot && !slot.firstChild) {
                slot.innerHTML = root.innerHTML;
            }
            if (!opsA6ModalInstance && global.bootstrap) {
                const el = document.getElementById('opsA6LabelModal');
                if (el) opsA6ModalInstance = new global.bootstrap.Modal(el);
            }
            if (opsA6ModalInstance) opsA6ModalInstance.show();
            else {
                document.body.classList.add('le-print-a6');
                global.print();
                setTimeout(function () { document.body.classList.remove('le-print-a6'); }, 500);
            }
        });
        document.getElementById('btn-ops-a6-print-now')?.addEventListener('click', function () {
            document.body.classList.remove('le-print-a4');
            document.body.classList.add('le-print-a6');
            global.print();
            setTimeout(function () { document.body.classList.remove('le-print-a6'); }, 500);
        });

        document.getElementById('btn-detail-assign-pickup')?.addEventListener('click', openAssignModal);
        document.getElementById('btn-detail-intake')?.addEventListener('click', function () {
            setBoxError('di-error', '');
            document.getElementById('di-note').value = '';
            intakeModalInstance?.show();
        });
        document.getElementById('btn-detail-reweigh')?.addEventListener('click', openReweighModal);

        document.getElementById('detail-assign-form')?.addEventListener('submit', handleAssignSubmit);
        document.getElementById('detail-intake-form')?.addEventListener('submit', handleIntakeSubmit);
        document.getElementById('detail-reweigh-form')?.addEventListener('submit', handleReweighSubmit);

        initShipmentPinMap(mainEl);
        initOpsRescueCountdown(mainEl);
    });

    function formatCountdownHms(remainingSec) {
        const clamped = Math.max(0, Math.floor(remainingSec));
        const h = Math.floor(clamped / 3600);
        const m = Math.floor((clamped % 3600) / 60);
        const s = clamped % 60;
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    function initOpsRescueCountdown(mainEl) {
        const countdownEl = document.getElementById('ops-rescue-countdown');
        if (!countdownEl || !mainEl) return;
        const deadlineStr = mainEl.getAttribute('data-rescue-deadline') || '';
        const serverStr = mainEl.getAttribute('data-server-time') || '';
        const rescueCount = Number(mainEl.getAttribute('data-rescue-count') || 0);
        const baseCod = Number(mainEl.getAttribute('data-cod-amount') || 0);

        const badgeEl = document.getElementById('ops-rescue-status-badge');
        const expiredBox = document.getElementById('ops-rescue-expired-notice');
        const actionSel = document.getElementById('ops-rescue-action');
        const codWrap = document.getElementById('ops-rescue-cod-wrap');
        const addrWrap = document.getElementById('ops-rescue-addr-wrap');
        const submitBtn = document.getElementById('btn-ops-rescue-submit');
        const errBox = document.getElementById('ops-rescue-error');

        const deadlineMs = deadlineStr ? Date.parse(deadlineStr) : NaN;
        const serverMs = serverStr ? Date.parse(serverStr) : Date.now();
        const serverOffsetMs = (isNaN(serverMs) ? Date.now() : serverMs) - Date.now();

        function syncActionFields() {
            const isReturn = actionSel && actionSel.value === 'CONFIRM_RETURN';
            if (codWrap) codWrap.classList.toggle('d-none', isReturn);
            if (addrWrap) addrWrap.classList.toggle('d-none', isReturn);
        }

        function tick() {
            if (isNaN(deadlineMs)) {
                countdownEl.textContent = 'Không xác định';
                return;
            }
            const remainingSec = Math.floor((deadlineMs - (Date.now() + serverOffsetMs)) / 1000);
            const expired = remainingSec <= 0;
            const warning = !expired && remainingSec <= 4 * 3600;
            countdownEl.textContent = expired ? '00:00:00' : formatCountdownHms(remainingSec);

            if (badgeEl) {
                if (expired) {
                    badgeEl.className = 'le-badge le-badge-danger mb-1 d-inline-block';
                    badgeEl.textContent = 'Đã hết thời hạn';
                } else if (warning) {
                    badgeEl.className = 'le-badge le-badge-warning mb-1 d-inline-block';
                    badgeEl.textContent = 'Sắp hết thời hạn';
                } else {
                    badgeEl.className = 'le-badge le-badge-info mb-1 d-inline-block';
                    badgeEl.textContent = 'Đang trong thời hạn cứu đơn';
                }
            }
            if (expiredBox) expiredBox.classList.toggle('d-none', !expired);
            if (actionSel) {
                const redeliveryOpt = actionSel.querySelector('option[value="REDELIVER_FINAL"]');
                if (redeliveryOpt) {
                    redeliveryOpt.disabled = expired || rescueCount >= 1;
                }
                if ((expired || rescueCount >= 1) && actionSel.value === 'REDELIVER_FINAL') {
                    actionSel.value = 'CONFIRM_RETURN';
                    syncActionFields();
                }
            }
        }

        actionSel?.addEventListener('change', syncActionFields);
        syncActionFields();
        tick();
        setInterval(tick, 1000);

        submitBtn?.addEventListener('click', async function () {
            if (errBox) { errBox.classList.add('d-none'); errBox.textContent = ''; }
            const actionType = actionSel ? actionSel.value : 'CONFIRM_RETURN';
            const reason = (document.getElementById('ops-rescue-reason')?.value || '').trim();
            const payload = {
                actionType: actionType,
                reason: reason || (actionType === 'CONFIRM_RETURN' ? 'Ops xác nhận hoàn hàng' : 'Ops kích hoạt giao lại lần cuối')
            };
            if (actionType === 'REDELIVER_FINAL') {
                const rawCod = (document.getElementById('ops-rescue-new-cod')?.value || '').trim();
                if (rawCod !== '') {
                    const numCod = Number(rawCod);
                    if (isNaN(numCod) || numCod < 0 || numCod > baseCod) {
                        if (errBox) {
                            errBox.textContent = 'Số tiền COD mới phải từ 0 đến ' + global.opsCommon.formatVnd(baseCod) + '.';
                            errBox.classList.remove('d-none');
                        }
                        return;
                    }
                    if (numCod !== baseCod) payload.newCodAmount = numCod;
                }
                const addrId = (document.getElementById('ops-rescue-addr-id')?.value || '').trim();
                if (addrId) payload.newDeliveryAddressId = addrId;
            }
            submitBtn.disabled = true;
            try {
                const res = await global.apiFetch('/api/ops/dispatch/shipments/' + encodeURIComponent(shipmentId) + '/rescue', {
                    method: 'POST',
                    body: payload
                });
                const data = await res.json().catch(function () { return {}; });
                if (!res.ok) {
                    if (errBox) {
                        errBox.textContent = data.message || 'Không thể thực hiện thao tác cứu đơn.';
                        errBox.classList.remove('d-none');
                    }
                    return;
                }
                showToast(actionType === 'CONFIRM_RETURN' ? 'Đã xác nhận hoàn hàng.' : 'Đã cứu đơn và chuyển về Hub đích giao lại.');
                setTimeout(function () { global.location.reload(); }, 400);
            } catch (_) {
                if (errBox) {
                    errBox.textContent = 'Lỗi kết nối máy chủ.';
                    errBox.classList.remove('d-none');
                }
            } finally {
                submitBtn.disabled = false;
            }
        });
    }

    function parseNumOrNull(val) {
        if (val == null || String(val).trim() === '') return null;
        const n = Number(val);
        return isNaN(n) ? null : n;
    }

    function isWardCentroid(info) {
        if (!info || info.lat == null || info.lng == null || info.wardLat == null || info.wardLng == null) {
            return false;
        }
        return Math.abs(info.lat - info.wardLat) < 1e-5 && Math.abs(info.lng - info.wardLng) < 1e-5;
    }

    function initShipmentPinMap(mainEl) {
        if (!mainEl) return;
        pinState.canEditCoords = mainEl.getAttribute('data-can-edit-coords') === 'true';
        pinState.canRegeocode = mainEl.getAttribute('data-can-regeocode') === 'true';
        pinState.pickup = {
            addrId: mainEl.getAttribute('data-pickup-addr-id') || '',
            lat: parseNumOrNull(mainEl.getAttribute('data-pickup-lat')),
            lng: parseNumOrNull(mainEl.getAttribute('data-pickup-lng')),
            wardLat: parseNumOrNull(mainEl.getAttribute('data-pickup-ward-lat')),
            wardLng: parseNumOrNull(mainEl.getAttribute('data-pickup-ward-lng')),
            text: mainEl.getAttribute('data-pickup-addr-text') || ''
        };
        pinState.delivery = {
            addrId: mainEl.getAttribute('data-delivery-addr-id') || '',
            lat: parseNumOrNull(mainEl.getAttribute('data-delivery-lat')),
            lng: parseNumOrNull(mainEl.getAttribute('data-delivery-lng')),
            wardLat: parseNumOrNull(mainEl.getAttribute('data-delivery-ward-lat')),
            wardLng: parseNumOrNull(mainEl.getAttribute('data-delivery-ward-lng')),
            text: mainEl.getAttribute('data-delivery-addr-text') || ''
        };

        const pickupLink = document.getElementById('link-pickup-gmaps');
        if (pickupLink && global.leMap) {
            pickupLink.href = global.leMap.buildGoogleMapsPinUrl(pinState.pickup.lat, pinState.pickup.lng, pinState.pickup.text);
        }
        const deliveryLink = document.getElementById('link-delivery-gmaps');
        if (deliveryLink && global.leMap) {
            deliveryLink.href = global.leMap.buildGoogleMapsPinUrl(pinState.delivery.lat, pinState.delivery.lng, pinState.delivery.text);
        }

        document.querySelectorAll('[data-pin-mode]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchPinMode(btn.getAttribute('data-pin-mode'));
            });
        });
        document.querySelectorAll('[data-pin-focus]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const mode = btn.getAttribute('data-pin-focus');
                switchPinMode(mode);
                document.getElementById('shipment-pin-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
        });
        document.getElementById('btn-shipment-regeocode')?.addEventListener('click', async function () {
            const btn = this;
            btn.disabled = true;
            try {
                if (currentPinMode === 'both') {
                    await regeocodeSide('pickup', false);
                    await regeocodeSide('delivery', false);
                } else {
                    await regeocodeSide(currentPinMode === 'pickup' ? 'pickup' : 'delivery', false);
                }
            } finally {
                btn.disabled = false;
            }
        });
        document.getElementById('btn-shipment-edit-pin')?.addEventListener('click', function () {
            if (!pinState.canEditCoords) return;
            if (currentPinMode === 'both') {
                currentPinMode = 'delivery';
                document.querySelectorAll('[data-pin-mode]').forEach(function (b) {
                    b.classList.toggle('is-active', b.getAttribute('data-pin-mode') === currentPinMode);
                });
            }
            isEditingPin = !isEditingPin;
            this.classList.toggle('is-active', isEditingPin);
            renderShipmentPinMap();
        });
        document.getElementById('btn-smc-use-ward')?.addEventListener('click', function () {
            const side = document.getElementById('smc-side')?.value || 'delivery';
            const info = pinState[side];
            if (info && info.wardLat != null && info.wardLng != null) {
                document.getElementById('smc-lat').value = info.wardLat;
                document.getElementById('smc-lng').value = info.wardLng;
            }
        });
        document.getElementById('smc-coord-form')?.addEventListener('submit', handleSaveMissingCoords);

        renderShipmentPinMap();
        maybeAutoRegeocode('delivery');
    }

    function maybeAutoRegeocode(side) {
        const info = pinState[side];
        if (!pinState.canRegeocode || !info || !info.addrId || !isWardCentroid(info)) return;
        if (autoRegeocodedIds.has(info.addrId)) return;
        autoRegeocodedIds.add(info.addrId);
        regeocodeSide(side, true);
    }

    async function regeocodeSide(side, silent) {
        const info = pinState[side];
        if (!info || !info.addrId) return;
        try {
            const res = await global.apiFetch('/api/ops/addresses/' + encodeURIComponent(info.addrId) + '/regeocode', {
                method: 'POST'
            });
            if (!res.ok) {
                if (!silent) showToast('Chưa tìm được tọa độ chi tiết hơn; Admin có thể bấm Chỉnh ghim để kéo ghim thủ công.', 'warning');
                return;
            }
            const data = await res.json();
            if (data && data.geocoded && data.address && data.address.lat != null && data.address.lng != null) {
                info.lat = Number(data.address.lat);
                info.lng = Number(data.address.lng);
                showToast('Đã cập nhật tọa độ chính xác cho địa chỉ.');
                renderShipmentPinMap();
            } else if (!silent) {
                showToast('Chưa tìm được tọa độ chi tiết hơn; Admin có thể bấm Chỉnh ghim để kéo ghim thủ công.', 'warning');
            }
        } catch (_) {
            if (!silent) showToast('Lỗi kết nối máy chủ khi định vị lại địa chỉ.', 'danger');
        }
    }

    function switchPinMode(mode) {
        currentPinMode = mode || 'delivery';
        isEditingPin = false;
        document.getElementById('btn-shipment-edit-pin')?.classList.remove('is-active');
        document.querySelectorAll('[data-pin-mode]').forEach(function (b) {
            b.classList.toggle('is-active', b.getAttribute('data-pin-mode') === currentPinMode);
        });
        renderShipmentPinMap();
        if (currentPinMode === 'pickup') {
            maybeAutoRegeocode('pickup');
        } else if (currentPinMode === 'delivery') {
            maybeAutoRegeocode('delivery');
        }
    }

    function updateCoordHint(targetSide, target) {
        const hintEl = document.getElementById('shipment-coord-hint');
        if (!hintEl) return;
        if (isEditingPin && pinState.canEditCoords && currentPinMode !== 'both') {
            hintEl.textContent = 'Kéo ghim trên bản đồ hoặc nhập Vĩ độ/Kinh độ bên dưới rồi bấm Lưu tọa độ GPS.';
            hintEl.classList.remove('d-none');
        } else if (currentPinMode !== 'both' && isWardCentroid(target)) {
            hintEl.textContent = 'Ghim hiện tại đang ở tâm Phường/Xã (tọa độ ước lượng). Bấm "Định vị lại" để lấy tọa độ chính xác theo địa chỉ.';
            hintEl.classList.remove('d-none');
        } else {
            hintEl.textContent = '';
            hintEl.classList.add('d-none');
        }
    }

    async function renderShipmentPinMap() {
        const container = document.getElementById('shipment-pin-map');
        const gmapsBtn = document.getElementById('btn-shipment-open-gmaps');
        const missingBox = document.getElementById('shipment-missing-coord-box');
        if (!container || !global.leMap) return;

        if (pinMapCtrl && typeof pinMapCtrl.destroy === 'function') {
            pinMapCtrl.destroy();
            pinMapCtrl = null;
        }

        const p = pinState.pickup;
        const d = pinState.delivery;
        const targetSide = currentPinMode === 'pickup' ? 'pickup' : 'delivery';
        const target = pinState[targetSide];

        if (gmapsBtn) {
            if (currentPinMode === 'both' && p.lat != null && p.lng != null && d.lat != null && d.lng != null) {
                gmapsBtn.href = 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(p.lat + ',' + p.lng)
                    + '&destination=' + encodeURIComponent(d.lat + ',' + d.lng);
            } else {
                gmapsBtn.href = global.leMap.buildGoogleMapsPinUrl(target.lat, target.lng, target.text);
            }
        }

        if (currentPinMode === 'both') {
            updateCoordHint(targetSide, target);
            const points = [];
            if (p.lat != null && p.lng != null) points.push([p.lat, p.lng]);
            if (d.lat != null && d.lng != null) points.push([d.lat, d.lng]);
            if (points.length === 0) {
                await global.leMap.renderPinMap(container, { lat: null, lng: null, tileStyle: 'street' });
                updateMissingCoordBox('delivery', d);
                return;
            }
            if (missingBox) missingBox.classList.add('d-none');
            pinMapCtrl = await global.leMap.createMap(container, { center: points[0], zoom: 12, tileStyle: 'street' });
            if (!pinMapCtrl) return;
            const esc = global.opsCommon.escapeHtml;
            if (p.lat != null && p.lng != null) {
                pinMapCtrl.addMarker({
                    id: 'pickup',
                    groupId: 'pins',
                    lat: p.lat,
                    lng: p.lng,
                    label: 'L',
                    color: '#0D9488',
                    popupHtml: '<strong>Điểm lấy hàng</strong><br><span style="font-size:12px;">' + esc(p.text) + '</span>'
                });
            }
            if (d.lat != null && d.lng != null) {
                pinMapCtrl.addMarker({
                    id: 'delivery',
                    groupId: 'pins',
                    lat: d.lat,
                    lng: d.lng,
                    label: 'G',
                    color: '#DC2626',
                    popupHtml: '<strong>Điểm giao hàng</strong><br><span style="font-size:12px;">' + esc(d.text) + '</span>'
                });
            }
            if (points.length === 2) {
                pinMapCtrl.addPolyline({ groupId: 'pins', points: points, color: '#2563EB', weight: 3, dashed: true });
            }
            pinMapCtrl.fitBounds(points, 40);
            return;
        }

        updateMissingCoordBox(targetSide, target);
        updateCoordHint(targetSide, target);
        const labelTitle = targetSide === 'pickup' ? 'Điểm lấy hàng' : 'Điểm giao hàng';
        const allowDrag = isEditingPin && pinState.canEditCoords && currentPinMode !== 'both';
        pinMapCtrl = await global.leMap.renderPinMap(container, {
            lat: target.lat,
            lng: target.lng,
            title: labelTitle,
            subtitle: target.text,
            color: targetSide === 'pickup' ? '#0D9488' : '#DC2626',
            label: targetSide === 'pickup' ? 'L' : 'G',
            externalUrl: global.leMap.buildGoogleMapsPinUrl(target.lat, target.lng, target.text),
            zoom: 15,
            tileStyle: 'street',
            draggable: allowDrag,
            openPopup: !allowDrag,
            onDragEnd: allowDrag ? function (newLat, newLng) {
                const latInput = document.getElementById('smc-lat');
                const lngInput = document.getElementById('smc-lng');
                if (latInput) latInput.value = Number(newLat).toFixed(6);
                if (lngInput) lngInput.value = Number(newLng).toFixed(6);
            } : undefined
        });
    }

    function updateMissingCoordBox(side, info) {
        const box = document.getElementById('shipment-missing-coord-box');
        if (!box) return;
        const missing = !info || info.lat == null || info.lng == null;
        const showForEdit = isEditingPin && pinState.canEditCoords && info && info.addrId;
        if ((!missing && !showForEdit) || !pinState.canEditCoords || !info || !info.addrId) {
            box.classList.add('d-none');
            return;
        }
        box.classList.remove('d-none');
        document.getElementById('smc-title').textContent = showForEdit
            ? 'Chỉnh tọa độ GPS thủ công'
            : ((side === 'pickup' ? 'Địa chỉ lấy hàng' : 'Địa chỉ giao hàng') + ' chưa có tọa độ GPS');
        document.getElementById('smc-address-id').value = info.addrId;
        document.getElementById('smc-side').value = side;
        document.getElementById('smc-lat').value = info.lat != null ? Number(info.lat).toFixed(6) : '';
        document.getElementById('smc-lng').value = info.lng != null ? Number(info.lng).toFixed(6) : '';
        document.getElementById('smc-error')?.classList.add('d-none');
        const wardBtn = document.getElementById('btn-smc-use-ward');
        if (wardBtn) {
            wardBtn.classList.toggle('d-none', info.wardLat == null || info.wardLng == null);
        }
    }

    async function handleSaveMissingCoords(e) {
        e.preventDefault();
        const errEl = document.getElementById('smc-error');
        if (errEl) errEl.classList.add('d-none');
        const addrId = document.getElementById('smc-address-id')?.value || '';
        const side = document.getElementById('smc-side')?.value || 'delivery';
        const lat = Number(document.getElementById('smc-lat')?.value);
        const lng = Number(document.getElementById('smc-lng')?.value);
        if (!addrId || isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            if (errEl) {
                errEl.textContent = 'Vĩ độ (-90..90) hoặc Kinh độ (-180..180) không hợp lệ.';
                errEl.classList.remove('d-none');
            }
            return;
        }
        const btn = document.getElementById('btn-smc-save');
        if (btn) btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/addresses/' + encodeURIComponent(addrId) + '/coordinates', {
                method: 'PATCH',
                body: { lat: lat, lng: lng }
            });
            if (!res.ok) {
                const msg = await extractErrorMessage(res, 'Không thể lưu tọa độ GPS.');
                if (errEl) {
                    errEl.textContent = msg;
                    errEl.classList.remove('d-none');
                }
                return;
            }
            const updated = await res.json();
            pinState[side].lat = Number(updated.lat);
            pinState[side].lng = Number(updated.lng);
            isEditingPin = false;
            document.getElementById('btn-shipment-edit-pin')?.classList.remove('is-active');
            showToast('Đã cập nhật tọa độ GPS cho địa chỉ.');
            renderShipmentPinMap();
        } catch (_) {
            if (errEl) {
                errEl.textContent = 'Lỗi kết nối máy chủ khi lưu tọa độ.';
                errEl.classList.remove('d-none');
            }
        } finally {
            if (btn) btn.disabled = false;
        }
    }
})(window);

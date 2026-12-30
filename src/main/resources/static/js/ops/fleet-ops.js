(function (global) {
    'use strict';

    let shippers = [];
    let hubs = [];
    let returnShipments = [];

    function showAlert(type, msg) {
        global.opsCommon.showToast(msg, type);
    }

    async function extractMsg(res, fallback) {
        try {
            const d = await res.json();
            if (d && d.message) return d.message;
        } catch (_) { /* ignore */ }
        return fallback;
    }

    async function fetchJson(url) {
        try {
            const res = await global.apiFetch(url);
            return res.ok ? await res.json() : null;
        } catch (_) {
            return null;
        }
    }

    function getScopeMeta() {
        const main = document.getElementById('main-content');
        const isAdmin = main && main.getAttribute('data-is-admin') === 'true';
        const staffHubId = (main && main.getAttribute('data-staff-hub-id')) || '';
        return {
            isAdmin: isAdmin,
            staffHubId: staffHubId,
            isHubScoped: !isAdmin && !!staffHubId
        };
    }

    async function loadDropdowns() {
        const scope = getScopeMeta();
        const hubQuery = scope.isHubScoped ? ('&hubId=' + encodeURIComponent(scope.staffHubId)) : '';
        const [sp, hb] = await Promise.all([
            fetchJson('/api/ops/users?role=ROLE_SHIPPER' + hubQuery),
            fetchJson('/api/ops/hubs')
        ]);
        shippers = Array.isArray(sp) ? sp : [];
        hubs = Array.isArray(hb) ? hb : [];
        const esc = global.opsCommon.escapeHtml;

        const spSel = document.getElementById('sc-shipper-id');
        if (spSel) {
            spSel.innerHTML = '<option value="">-- Chọn Shipper --</option>' +
                shippers.map(function (u) {
                    return '<option value="' + esc(u.id) + '">' + esc((u.fullName || u.username) + ' (@' + u.username + ')') + '</option>';
                }).join('');
        }
        const hubSel = document.getElementById('sc-hub-id');
        if (hubSel) {
            if (scope.isHubScoped) {
                const scopedHubs = hubs.filter(function (h) { return h.id === scope.staffHubId; });
                hubSel.innerHTML = scopedHubs.map(function (h) {
                    return '<option value="' + esc(h.id) + '">' + esc(h.code + ' — ' + h.name) + '</option>';
                }).join('') || '<option value="' + esc(scope.staffHubId) + '">Bưu cục trực thuộc</option>';
                hubSel.value = scope.staffHubId;
                hubSel.disabled = true;
            } else {
                hubSel.innerHTML = '<option value="">-- Tự động theo Shipper --</option>' +
                    hubs.map(function (h) {
                        return '<option value="' + esc(h.id) + '">' + esc(h.code + ' — ' + h.name) + '</option>';
                    }).join('');
                hubSel.disabled = false;
            }
        }
    }

    async function loadReturnQueue() {
        const scope = getScopeMeta();
        const hubQuery = scope.isHubScoped ? ('&hubId=' + encodeURIComponent(scope.staffHubId)) : '';
        const [failedP, holdP, initP, transitP] = await Promise.all([
            fetchJson('/api/ops/shipments?status=DELIVERY_FAILED&size=30' + hubQuery),
            fetchJson('/api/ops/shipments?status=ON_HOLD_FOR_RETURN&size=30' + hubQuery),
            fetchJson('/api/ops/shipments?status=RETURN_INITIATED&size=30' + hubQuery),
            fetchJson('/api/ops/shipments?status=IN_RETURN_TRANSIT&size=30' + hubQuery)
        ]);
        const list = []
            .concat(failedP?.content || [])
            .concat(holdP?.content || [])
            .concat(initP?.content || [])
            .concat(transitP?.content || []);
        returnShipments = list;
        renderReturnQueue();
    }

    function renderReturnQueue() {
        const tbody = document.getElementById('return-queue-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;

        if (returnShipments.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-5 text-muted">Không có đơn hàng nào cần cứu đơn hoặc đang hoàn.</td></tr>';
            return;
        }
        const shipperOpts = '<option value="">-- Không gán / Hub --</option>' +
            shippers.map(function (u) {
                return '<option value="' + esc(u.id) + '">' + esc(u.fullName || u.username) + '</option>';
            }).join('');

        tbody.innerHTML = returnShipments.map(function (s) {
            const detailUrl = '/ops/shipments/' + encodeURIComponent(s.trackingCode);
            let shipperSelectHtml = '<span class="small text-muted">—</span>';
            let actionsHtml = '';
            if (s.currentStatus === 'DELIVERY_FAILED') {
                actionsHtml = '<button type="button" class="btn btn-outline-primary btn-sm py-0 px-2" data-fill-shift-code="' + esc(s.trackingCode) + '" data-fill-shift-hub="' + esc(s.destHubId || s.currentHubId || '') + '">Trả kho đóng ca</button>';
            } else if (s.currentStatus === 'ON_HOLD_FOR_RETURN') {
                actionsHtml = '<div class="d-inline-flex gap-1">' +
                    (s.rescueCount < 1
                        ? '<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-ret-action="rescue" data-id="' + esc(s.id) + '">Cứu đơn</button>'
                        : '') +
                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-ret-action="initiate" data-id="' + esc(s.id) + '">Khởi tạo hoàn</button>' +
                '</div>';
            } else if (s.currentStatus === 'RETURN_INITIATED') {
                shipperSelectHtml = '<select class="form-select form-select-sm ret-shipper-sel" data-id="' + esc(s.id) + '" style="min-width:150px;">' + shipperOpts + '</select>';
                actionsHtml = '<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-ret-action="transit" data-id="' + esc(s.id) + '">Chuyển hoàn</button>';
            } else if (s.currentStatus === 'IN_RETURN_TRANSIT') {
                actionsHtml = '<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-ret-action="complete" data-id="' + esc(s.id) + '">Xác nhận hoàn Shop</button>';
            }

            return '<tr>' +
                '<td><a href="' + detailUrl + '" class="fw-bold font-monospace text-decoration-none" style="color:var(--le-primary-hover);">' + esc(s.trackingCode) + '</a></td>' +
                '<td class="small"><div class="fw-semibold">' + esc(s.receiverName || '—') + '</div><div class="text-muted">' + esc(s.deliveryAddress?.wardName || '') + '</div></td>' +
                '<td>' + c.renderStatusBadge(s.currentStatus) + '</td>' +
                '<td class="text-end le-tabular small"><div>' + esc(c.formatVnd(s.codAmount)) + '</div><div class="text-muted">Hoàn: ' + esc(c.formatVnd(s.returnFee)) + '</div></td>' +
                '<td>' + shipperSelectHtml + '</td>' +
                '<td class="text-end">' + actionsHtml + '</td>' +
            '</tr>';
        }).join('');
    }

    async function handleShiftClose(e) {
        e.preventDefault();
        const shipperId = document.getElementById('sc-shipper-id')?.value || '';
        if (!shipperId) {
            showAlert('warning', 'Vui lòng chọn Shipper đóng ca.');
            return;
        }
        const main = document.getElementById('main-content');
        const isAdmin = main && main.getAttribute('data-is-admin') === 'true';
        const hasHub = main && main.getAttribute('data-has-hub') === 'true';
        const hubId = document.getElementById('sc-hub-id')?.value || '';
        if (isAdmin && !hasHub && !hubId) {
            showAlert('warning', 'Tài khoản Quản trị chưa gắn Hub cố định. Vui lòng chọn Hub tiếp nhận trước khi đóng ca.');
            return;
        }
        const codes = (document.getElementById('sc-returned-codes')?.value || '').split(/[\s,;]+/).map(function (c) {
            return c.trim().toUpperCase();
        }).filter(Boolean);

        const btn = document.getElementById('btn-shift-close-submit');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/dispatch/shift-close', {
                method: 'POST',
                body: {
                    shipperId: shipperId,
                    hubId: document.getElementById('sc-hub-id')?.value || null,
                    routeDate: document.getElementById('sc-route-date')?.value || null,
                    returnedTrackingCodes: codes,
                    note: (document.getElementById('sc-note')?.value || '').trim() || null
                }
            });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Không thể đóng ca hàng tồn.'));
                return;
            }
            const data = await res.json();
            const resEl = document.getElementById('shift-close-result');
            if (resEl) {
                resEl.classList.remove('d-none');
                resEl.textContent = 'Đóng ca thành công: đã giao ' + data.deliveredCount +
                    ' đơn, trả kho ' + (data.returnedToHubTrackingCodes?.length || 0) +
                    ' đơn, giữ hoàn ' + (data.onHoldReturnedTrackingCodes?.length || 0) +
                    ' đơn, COD dự kiến: ' + global.opsCommon.formatVnd(data.expectedCodTotal) + '.';
            }
            showAlert('success', 'Đã đóng ca hàng tồn.');
            await loadReturnQueue();
            document.dispatchEvent(new CustomEvent('dispatch:route-updated'));
        } finally {
            btn.disabled = false;
        }
    }

    async function handleReturnAction(action, id, btn) {
        btn.disabled = true;
        try {
            let url = '';
            let body = {};
            if (action === 'rescue') {
                url = '/api/ops/dispatch/shipments/' + encodeURIComponent(id) + '/rescue';
                body = { actionType: 'REDELIVER_FINAL', reason: 'Ops rescued shipment from ON_HOLD_FOR_RETURN' };
            } else if (action === 'initiate') {
                url = '/api/ops/dispatch/shipments/' + encodeURIComponent(id) + '/return/initiate';
                body = { reason: 'Ops initiated return to shop' };
            } else if (action === 'transit') {
                const sel = document.querySelector('.ret-shipper-sel[data-id="' + id + '"]');
                url = '/api/ops/dispatch/shipments/' + encodeURIComponent(id) + '/return/transit';
                body = { shipperId: sel?.value || null };
            } else if (action === 'complete') {
                url = '/api/ops/dispatch/shipments/' + encodeURIComponent(id) + '/return/complete';
                body = { note: 'Completed return at hub' };
            }
            const res = await global.apiFetch(url, { method: 'POST', body: body });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Thao tác xử lý hoàn/cứu đơn thất bại.'));
                return;
            }
            showAlert('success', 'Đã cập nhật trạng thái xử lý đơn.');
            await loadReturnQueue();
        } finally {
            btn.disabled = false;
        }
    }

    function getLocalDateIso() {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    document.addEventListener('DOMContentLoaded', function () {
        const dateEl = document.getElementById('sc-route-date');
        if (dateEl && !dateEl.value) {
            dateEl.value = getLocalDateIso();
        }
        document.getElementById('shift-close-form')?.addEventListener('submit', handleShiftClose);
        document.getElementById('btn-refresh-return-queue')?.addEventListener('click', loadReturnQueue);
        document.addEventListener('fleet:tab-changed', async function (ev) {
            if (ev.detail === 'panel-shift-return') {
                await loadDropdowns();
                await loadReturnQueue();
            }
        });
        document.addEventListener('click', function (e) {
            const fillBtn = e.target.closest('[data-fill-shift-code]');
            if (fillBtn) {
                const code = fillBtn.getAttribute('data-fill-shift-code') || '';
                const hubVal = fillBtn.getAttribute('data-fill-shift-hub') || '';
                const hubSel = document.getElementById('sc-hub-id');
                const codesEl = document.getElementById('sc-returned-codes');
                if (hubSel && hubVal) hubSel.value = hubVal;
                if (codesEl && code) {
                    const existing = codesEl.value.split(/[\s,;]+/).map(function (c) { return c.trim().toUpperCase(); }).filter(Boolean);
                    if (!existing.includes(code.toUpperCase())) existing.push(code.toUpperCase());
                    codesEl.value = existing.join(', ');
                }
                document.getElementById('sc-shipper-id')?.focus();
                document.getElementById('shift-close-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            const btn = e.target.closest('[data-ret-action]');
            if (!btn) return;
            handleReturnAction(btn.getAttribute('data-ret-action'), btn.getAttribute('data-id'), btn);
        });
    });
})(window);

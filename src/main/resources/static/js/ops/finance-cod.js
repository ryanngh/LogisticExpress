(function (global) {
    'use strict';

    const TX_META = {
        COLLECTED_FROM_RECEIVER: { label: 'Thu tại cửa', cls: 'le-badge-info' },
        REMITTED_TO_HUB: { label: 'Nộp quỹ Hub', cls: 'le-badge-teal' },
        SETTLED_TO_SHOP: { label: 'Quyết toán Shop', cls: 'le-badge-success' },
        ADJUSTMENT: { label: 'Điều chỉnh', cls: 'le-badge-warning' },
        REVERSAL: { label: 'Đảo bút toán', cls: 'le-badge-danger' }
    };

    const STL_META = {
        DRAFT: { label: 'Bản nháp', cls: 'le-badge-warning' },
        CONFIRMED: { label: 'Đã chốt', cls: 'le-badge-info' },
        PAID: { label: 'Đã thanh toán', cls: 'le-badge-success' }
    };

    let isAccountant = false;
    let handovers = [];
    let ledgerRows = [];
    let settlements = [];
    let shippers = [];
    let shops = [];
    let confirmModal = null;
    let detailModal = null;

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

    function updateCodKpis() {
        const c = global.opsCommon;
        const openCount = handovers.filter(function (h) { return h.status === 'OPEN'; }).length;
        const set = function (id, v) {
            const el = document.getElementById(id);
            if (el) el.textContent = v;
        };
        set('fin-kpi-open-handovers', c.formatNumber(openCount));
        set('fin-kpi-handover-sub', 'Tổng phiên đóng ca: ' + c.formatNumber(handovers.length));
        set('tab-handover-count', c.formatNumber(handovers.length));

        const pendingStl = settlements.filter(function (b) { return b.status !== 'PAID'; }).length;
        set('fin-kpi-settlements', c.formatNumber(settlements.length));
        set('fin-kpi-settlements-sub', 'Chưa thanh toán: ' + c.formatNumber(pendingStl) + ' lô');
        set('tab-settlement-count', c.formatNumber(settlements.length));
        set('tab-ledger-count', c.formatNumber(ledgerRows.length));
    }

    async function loadUsersForDropdowns() {
        if (shippers.length > 0 && shops.length > 0) return;
        const [spList, shList] = await Promise.all([
            fetchJson('/api/ops/users?role=ROLE_SHIPPER'),
            fetchJson('/api/ops/users?role=ROLE_SHOP')
        ]);
        const esc = global.opsCommon.escapeHtml;
        shippers = Array.isArray(spList) ? spList : [];
        shops = Array.isArray(shList) ? shList : [];

        const balSel = document.getElementById('ledger-shipper-balance-select');
        if (balSel && shippers.length > 0) {
            balSel.innerHTML = '<option value="">-- Chọn Shipper để tra cứu số dư động --</option>' +
                shippers.map(function (u) {
                    return '<option value="' + esc(u.id) + '">' + esc((u.fullName || u.username) + ' (@' + u.username + ')') + '</option>';
                }).join('');
        }
        const shopSel = document.getElementById('stl-create-shop-id');
        if (shopSel && shops.length > 0) {
            shopSel.innerHTML = '<option value="">-- Chọn tài khoản Shop --</option>' +
                shops.map(function (u) {
                    return '<option value="' + esc(u.id) + '">' + esc((u.fullName || u.username) + ' (@' + u.username + ')') + '</option>';
                }).join('');
        }
    }

    async function loadHandovers() {
        const qs = new URLSearchParams({ size: '50', sort: 'createdAt,desc' });
        const status = document.getElementById('ho-status-filter')?.value || '';
        const shiftDate = document.getElementById('ho-date-filter')?.value || '';
        if (status) qs.set('status', status);
        if (shiftDate) qs.set('shiftDate', shiftDate);

        const page = await fetchJson('/api/ops/cod/handovers?' + qs.toString());
        handovers = page && Array.isArray(page.content) ? page.content : [];
        renderHandovers();
        updateCodKpis();
    }

    function renderHandovers() {
        const tbody = document.getElementById('handovers-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;

        if (handovers.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" class="text-center py-5 text-muted">Không có phiên đóng ca nộp quỹ nào phù hợp.</td></tr>';
            return;
        }
        tbody.innerHTML = handovers.map(function (h) {
            const expected = Number(h.totalCodExpected || 0);
            const remitted = h.totalCodRemitted != null ? Number(h.totalCodRemitted) : null;
            const variance = remitted != null ? (remitted - expected) : null;
            const badge = h.status === 'CONFIRMED'
                ? '<span class="le-badge le-badge-success">Đã xác nhận</span>'
                : '<span class="le-badge le-badge-warning">Chờ xác nhận</span>';
            let actionHtml = '<span class="small text-muted">—</span>';
            if (h.status === 'OPEN') {
                actionHtml = isAccountant
                    ? '<button type="button" class="le-btn le-btn-primary" style="min-height:30px;padding:4px 10px;font-size:12px;" data-cod-action="open-confirm-ho" data-id="' + esc(h.id) + '">Xác nhận nộp quỹ</button>'
                    : '<span class="le-badge le-badge-neutral">Chỉ Kế toán</span>';
            }
            return '<tr>' +
                '<td class="le-tabular small">' + esc(h.shiftDate || '—') + '</td>' +
                '<td class="fw-semibold">' + esc(h.shipperUsername || '—') + '</td>' +
                '<td class="small font-monospace">' + esc(h.hubCode || '—') + '</td>' +
                '<td class="text-end le-tabular fw-semibold">' + esc(c.formatVnd(expected)) + '</td>' +
                '<td class="text-end le-tabular">' + (remitted != null ? esc(c.formatVnd(remitted)) : '—') + '</td>' +
                '<td class="text-end le-tabular">' + (variance != null ? esc(c.formatVnd(variance)) : '—') + '</td>' +
                '<td>' + badge + '</td>' +
                '<td class="small text-muted">' + esc(h.receivedByStaffUsername || '—') + '</td>' +
                '<td class="text-end">' + actionHtml + '</td>' +
            '</tr>';
        }).join('');
    }

    function openConfirmHandoverModal(id) {
        const h = handovers.find(function (x) { return x.id === id; });
        if (!h) return;
        const c = global.opsCommon;
        document.getElementById('ch-form-error')?.classList.add('d-none');
        document.getElementById('ch-id').value = h.id;
        document.getElementById('ch-version').value = String(h.version ?? 0);
        document.getElementById('ch-expected-raw').value = String(h.totalCodExpected ?? 0);
        document.getElementById('ch-subtitle').textContent = 'Shipper: ' + h.shipperUsername + ' · Hub ' + h.hubCode + ' · Ngày ' + h.shiftDate;
        document.getElementById('ch-expected-display').textContent = c.formatVnd(h.totalCodExpected || 0);
        document.getElementById('ch-remitted').value = Number(h.totalCodExpected || 0);
        document.getElementById('ch-failed-returned').value = '0';
        updateVariancePreview();
        confirmModal?.show();
    }

    function updateVariancePreview() {
        const expected = Number(document.getElementById('ch-expected-raw')?.value || 0);
        const remitted = Number(document.getElementById('ch-remitted')?.value || 0);
        const el = document.getElementById('ch-variance-display');
        if (el) el.textContent = global.opsCommon.formatVnd(remitted - expected);
    }

    async function handleConfirmHandoverSubmit(e) {
        e.preventDefault();
        const errBox = document.getElementById('ch-form-error');
        errBox?.classList.add('d-none');

        const id = document.getElementById('ch-id').value;
        const payload = {
            totalCodRemitted: Number(document.getElementById('ch-remitted').value),
            version: Number(document.getElementById('ch-version').value),
            totalFailedParcelsReturned: Number(document.getElementById('ch-failed-returned').value || 0)
        };
        const btn = document.getElementById('btn-confirm-handover-submit');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/cod/handovers/' + encodeURIComponent(id) + '/confirm', {
                method: 'POST',
                body: payload
            });
            if (!res.ok) {
                errBox.textContent = await extractMsg(res, 'Không thể xác nhận phiên nộp quỹ.');
                errBox.classList.remove('d-none');
                return;
            }
            confirmModal?.hide();
            showAlert('success', 'Đã xác nhận nộp quỹ và ghi nhận bút toán nộp về Hub vào Sổ cái COD.');
            await Promise.all([loadHandovers(), loadLedger()]);
        } catch (_) {
            errBox.textContent = 'Lỗi kết nối máy chủ.';
            errBox.classList.remove('d-none');
        } finally {
            btn.disabled = false;
        }
    }

    async function loadShipperBalance(shipperId) {
        const card = document.getElementById('shipper-balance-card');
        if (!shipperId) {
            card?.classList.add('d-none');
            return;
        }
        const data = await fetchJson('/api/ops/cod/shippers/' + encodeURIComponent(shipperId) + '/balance');
        if (!data) return;
        const c = global.opsCommon;
        document.getElementById('sb-collected').textContent = c.formatVnd(data.totalCollected);
        document.getElementById('sb-remitted').textContent = c.formatVnd(data.totalRemitted);
        document.getElementById('sb-holding').textContent = c.formatVnd(data.holdingBalance);
        card?.classList.remove('d-none');
    }

    async function loadLedger() {
        const qs = new URLSearchParams({ size: '100', sort: 'createdAt,desc' });
        const txType = document.getElementById('ledger-tx-type')?.value || '';
        const fromDate = document.getElementById('ledger-from-date')?.value || '';
        const toDate = document.getElementById('ledger-to-date')?.value || '';
        if (txType) qs.set('txType', txType);
        if (fromDate) qs.set('fromDate', fromDate);
        if (toDate) qs.set('toDate', toDate);

        const page = await fetchJson('/api/ops/cod/ledger?' + qs.toString());
        ledgerRows = page && Array.isArray(page.content) ? page.content : [];
        renderLedger();
        updateCodKpis();
    }

    function renderLedger() {
        const tbody = document.getElementById('cod-ledger-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;

        if (ledgerRows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-5 text-muted">Chưa có bút toán nào trong Sổ cái COD khớp bộ lọc.</td></tr>';
            return;
        }
        tbody.innerHTML = ledgerRows.map(function (tx) {
            const meta = TX_META[tx.txType] || { label: tx.txType, cls: 'le-badge-neutral' };
            return '<tr>' +
                '<td class="small le-tabular text-muted">' + esc(c.formatDateTime(tx.createdAt)) + '</td>' +
                '<td><a href="/ops/shipments/' + encodeURIComponent(tx.trackingCode) + '" class="fw-bold font-monospace text-decoration-none" style="color:var(--le-primary-hover);">' + esc(tx.trackingCode) + '</a></td>' +
                '<td><span class="le-badge ' + meta.cls + '">' + esc(meta.label) + '</span></td>' +
                '<td class="text-end le-tabular fw-semibold">' + esc(c.formatVnd(tx.amount)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(tx.shippingFeeCollected)) + '</td>' +
                '<td class="text-end le-tabular fw-bold" style="color:var(--le-wine);">' + esc(c.formatVnd(tx.goodsCodAmount)) + '</td>' +
                '<td class="small text-muted">' + esc(tx.reason || '—') + '</td>' +
            '</tr>';
        }).join('');
    }

    function exportLedgerCsv() {
        const rows = ledgerRows.map(function (tx) {
            return [tx.createdAt, tx.trackingCode, tx.txType, tx.amount, tx.shippingFeeCollected, tx.goodsCodAmount, tx.reason || ''];
        });
        const lines = ['CreatedAt,TrackingCode,TxType,Amount,ShippingFeeCollected,GoodsCodAmount,Reason'].concat(
            rows.map(function (r) {
                return r.map(function (v) { return '"' + String(v ?? '').replace(/"/g, '""') + '"'; }).join(',');
            })
        );
        const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-cod-ledger.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    async function loadSettlements() {
        const qs = new URLSearchParams({ size: '50', sort: 'createdAt,desc' });
        const status = document.getElementById('stl-status-filter')?.value || '';
        if (status) qs.set('status', status);

        const page = await fetchJson('/api/ops/cod/settlements?' + qs.toString());
        settlements = page && Array.isArray(page.content) ? page.content : [];
        renderSettlements();
        updateCodKpis();
    }

    function renderSettlements() {
        const tbody = document.getElementById('settlements-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;

        if (settlements.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" class="text-center py-5 text-muted">Chưa có lô đối soát nào phù hợp.</td></tr>';
            return;
        }
        tbody.innerHTML = settlements.map(function (b) {
            const meta = STL_META[b.status] || { label: b.status, cls: 'le-badge-neutral' };
            const net = Number(b.netPayoutAmount || 0);
            const netStyle = net < 0 ? 'color:var(--le-primary-hover);' : 'color:var(--le-on-success-container);';
            return '<tr>' +
                '<td class="fw-bold font-monospace">' + esc(b.code) + '</td>' +
                '<td class="fw-semibold">' + esc(b.shopUsername) + '</td>' +
                '<td class="text-end le-tabular">' + esc(c.formatVnd(b.totalCodCollected)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(b.totalShippingFeeDeducted)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(b.totalReturnFeeDeducted)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(b.previousDebtDeducted)) + '</td>' +
                '<td class="text-end le-tabular fw-bold" style="' + netStyle + '">' + esc(c.formatVnd(net)) + '</td>' +
                '<td><span class="le-badge ' + meta.cls + '">' + esc(meta.label) + '</span></td>' +
                '<td class="text-end">' +
                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-cod-action="view-stl" data-id="' + esc(b.id) + '">Chi tiết</button>' +
                '</td>' +
            '</tr>';
        }).join('');
    }

    async function handleCreateSettlement() {
        const shopId = document.getElementById('stl-create-shop-id')?.value || '';
        if (!shopId) {
            showAlert('warning', 'Vui lòng chọn tài khoản Shop cần tạo lô đối soát.');
            return;
        }
        const btn = document.getElementById('btn-create-settlement');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/cod/settlements', {
                method: 'POST',
                body: { shopId: shopId }
            });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Không thể tạo lô đối soát nháp.'));
                return;
            }
            const created = await res.json();
            showAlert('success', 'Đã tạo lô đối soát nháp ' + created.code + ' gồm ' + (created.items?.length || 0) + ' vận đơn.');
            await loadSettlements();
            openSettlementDetail(created.id);
        } catch (_) {
            showAlert('danger', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
        }
    }

    async function openSettlementDetail(batchId) {
        const body = document.getElementById('sd-body');
        const footer = document.getElementById('sd-footer');
        const sub = document.getElementById('sd-subtitle');
        if (!body || !footer) return;
        body.innerHTML = '<div class="text-center py-4 text-muted">Đang tải chi tiết lô đối soát...</div>';
        footer.innerHTML = '<button type="button" class="le-btn le-btn-tertiary" data-bs-dismiss="modal">Đóng</button>';
        detailModal?.show();

        const b = await fetchJson('/api/ops/cod/settlements/' + encodeURIComponent(batchId));
        if (!b) {
            body.innerHTML = '<div class="alert alert-danger mb-0">Không thể tải chi tiết lô đối soát.</div>';
            return;
        }
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const statusMeta = STL_META[b.status] || { label: b.status, cls: 'le-badge-neutral' };
        sub.textContent = b.code + ' · Shop: ' + b.shopUsername + ' · Trạng thái: ' + statusMeta.label;

        const itemsHtml = (b.items || []).map(function (it) {
            const payerText = it.feePayer === 'RECEIVER' ? 'Người nhận trả' : 'Shop trả';
            return '<tr>' +
                '<td class="font-monospace fw-semibold">' + esc(it.trackingCode) + '</td>' +
                '<td>' + c.renderStatusBadge(it.shipmentStatus) + '</td>' +
                '<td class="small">' + esc(payerText) + '</td>' +
                '<td class="text-end le-tabular">' + esc(c.formatVnd(it.codAmount)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(it.shippingFeeDeducted)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(it.returnFeeDeducted)) + '</td>' +
            '</tr>';
        }).join('');

        const net = Number(b.netPayoutAmount || 0);
        const payRefSection = (isAccountant && b.status === 'CONFIRMED')
            ? '<div class="mt-3 p-3 rounded border bg-light">' +
                '<label for="sd-payment-ref" class="form-label small fw-semibold mb-1">' +
                    'Mã giao dịch chuyển khoản ngân hàng' + (net > 0 ? ' <span class="text-danger">*</span>' : ' (không bắt buộc)') +
                '</label>' +
                '<input type="text" id="sd-payment-ref" class="form-control form-control-sm font-monospace" maxlength="100" ' +
                    'placeholder="VD: VCB-FT261206001234">' +
                '<div class="form-text">' +
                    (net > 0
                        ? 'Nhập mã tham chiếu ngân hàng sau khi chuyển khoản thực trả cho Shop.'
                        : 'Lô cấn trừ công nợ không phát sinh chuyển khoản.') +
                '</div>' +
                '<div id="sd-pay-error" class="text-danger small mt-1 d-none" role="alert"></div>' +
              '</div>'
            : '';

        body.innerHTML =
            '<div class="row g-2 mb-3 small">' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">Tổng COD thu hộ</div><div class="fw-bold le-tabular">' + esc(c.formatVnd(b.totalCodCollected)) + '</div></div></div>' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">Trừ cước</div><div class="fw-bold le-tabular">' + esc(c.formatVnd(b.totalShippingFeeDeducted)) + '</div></div></div>' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">Trừ hoàn + nợ cũ</div><div class="fw-bold le-tabular">' + esc(c.formatVnd(Number(b.totalReturnFeeDeducted || 0) + Number(b.previousDebtDeducted || 0))) + '</div></div></div>' +
                '<div class="col-6 col-md-3"><div class="le-metric-box is-success p-2"><div class="text-muted">Thực trả cho Shop</div><div class="fw-bold le-tabular">' + esc(c.formatVnd(b.netPayoutAmount)) + '</div></div></div>' +
            '</div>' +
            '<div class="table-responsive"><table class="table table-sm le-table mb-0"><thead><tr><th>Mã vận đơn</th><th>Trạng thái</th><th>Trả phí</th><th class="text-end">COD</th><th class="text-end">Trừ cước</th><th class="text-end">Phí hoàn</th></tr></thead><tbody>' +
            (itemsHtml || '<tr><td colspan="6" class="text-center py-3 text-muted">Không có đơn trong lô.</td></tr>') +
            '</tbody></table></div>' +
            payRefSection;

        const btns = ['<button type="button" class="le-btn le-btn-tertiary" data-bs-dismiss="modal">Đóng</button>'];
        if (isAccountant) {
            if (b.status === 'DRAFT') {
                btns.push('<button type="button" class="le-btn le-btn-tertiary text-danger" data-cod-action="cancel-stl" data-id="' + esc(b.id) + '">Hủy nháp</button>');
                btns.push('<button type="button" class="le-btn le-btn-primary" data-cod-action="confirm-stl" data-id="' + esc(b.id) + '">Chốt lô đối soát</button>');
            } else if (b.status === 'CONFIRMED') {
                btns.push('<button type="button" class="le-btn le-btn-primary" data-cod-action="pay-stl" data-id="' + esc(b.id) + '" data-net-payout="' + esc(String(net)) + '">Xác nhận đã thanh toán</button>');
            }
        }
        footer.innerHTML = btns.join('');
    }

    async function executeSettlementAction(action, id, btn) {
        const map = {
            'cancel-stl': { url: '/api/ops/cod/settlements/' + encodeURIComponent(id), method: 'DELETE', okMsg: 'Đã hủy lô đối soát nháp.' },
            'confirm-stl': { url: '/api/ops/cod/settlements/' + encodeURIComponent(id) + '/confirm', method: 'POST', okMsg: 'Đã chốt lô đối soát.' },
            'pay-stl': { url: '/api/ops/cod/settlements/' + encodeURIComponent(id) + '/pay', method: 'POST', okMsg: 'Đã thanh toán và ghi nhận quyết toán Shop vào Sổ cái COD.' }
        };
        const cfg = map[action];
        if (!cfg) return;

        let fetchOpts = { method: cfg.method };
        if (action === 'pay-stl') {
            const refInput = document.getElementById('sd-payment-ref');
            const errEl = document.getElementById('sd-pay-error');
            const ref = (refInput?.value || '').trim();
            const netPayout = Number(btn?.getAttribute('data-net-payout') || 0);
            if (errEl) {
                errEl.classList.add('d-none');
                errEl.textContent = '';
            }
            refInput?.classList.remove('is-invalid');
            if (netPayout > 0 && !ref) {
                if (errEl) {
                    errEl.textContent = 'Vui lòng nhập mã giao dịch chuyển khoản ngân hàng trước khi xác nhận thanh toán.';
                    errEl.classList.remove('d-none');
                }
                refInput?.classList.add('is-invalid');
                refInput?.focus();
                return;
            }
            fetchOpts.body = ref ? { paymentReference: ref } : {};
        }

        if (btn) btn.disabled = true;
        try {
            const res = await global.apiFetch(cfg.url, fetchOpts);
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Thao tác đối soát thất bại.'));
                return;
            }
            detailModal?.hide();
            showAlert('success', cfg.okMsg);
            await Promise.all([loadSettlements(), loadLedger()]);
        } catch (_) {
            showAlert('danger', 'Lỗi kết nối máy chủ.');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function refreshAllCodData() {
        await Promise.all([loadUsersForDropdowns(), loadHandovers(), loadLedger(), loadSettlements()]);
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        isAccountant = mainEl?.getAttribute('data-is-accountant') === 'true';

        if (global.bootstrap) {
            const m1 = document.getElementById('confirmHandoverModal');
            const m2 = document.getElementById('settlementDetailModal');
            if (m1) confirmModal = new global.bootstrap.Modal(m1);
            if (m2) detailModal = new global.bootstrap.Modal(m2);
        }

        document.getElementById('btn-ho-filter')?.addEventListener('click', loadHandovers);
        document.getElementById('ch-remitted')?.addEventListener('input', updateVariancePreview);
        document.getElementById('confirm-handover-form')?.addEventListener('submit', handleConfirmHandoverSubmit);
        document.getElementById('ledger-shipper-balance-select')?.addEventListener('change', function (e) {
            loadShipperBalance(e.target.value);
        });
        document.getElementById('btn-ledger-filter')?.addEventListener('click', loadLedger);
        document.getElementById('btn-export-cod-csv')?.addEventListener('click', exportLedgerCsv);
        document.getElementById('stl-status-filter')?.addEventListener('change', loadSettlements);
        document.getElementById('btn-create-settlement')?.addEventListener('click', handleCreateSettlement);

        document.addEventListener('finance:refresh', refreshAllCodData);
        document.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-cod-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-cod-action');
            const id = btn.getAttribute('data-id');
            if (action === 'open-confirm-ho') openConfirmHandoverModal(id);
            else if (action === 'view-stl') openSettlementDetail(id);
            else if (action === 'cancel-stl' || action === 'confirm-stl' || action === 'pay-stl') {
                executeSettlementAction(action, id, btn);
            }
        });

        refreshAllCodData();
    });
})(window);

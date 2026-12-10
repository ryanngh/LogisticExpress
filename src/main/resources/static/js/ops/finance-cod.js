(function (global) {
    'use strict';

    const HANDOVER_META = {
        OPEN: { label: 'Chờ xác nhận', cls: 'le-badge-warning' },
        CONFIRMED: { label: 'Đã nhận tiền', cls: 'le-badge-success' },
        DISCREPANCY: { label: 'Chênh lệch', cls: 'le-badge-danger' }
    };

    const TX_META = {
        COLLECTED_FROM_RECEIVER: { label: 'Thu tại cửa', cls: 'le-badge-info' },
        REMITTED_TO_HUB: { label: 'Nộp quỹ Hub', cls: 'le-badge-teal' },
        SETTLED_TO_SHOP: { label: 'Quyết toán Shop', cls: 'le-badge-success' },
        ADJUSTMENT: { label: 'Điều chỉnh', cls: 'le-badge-warning' },
        REVERSAL: { label: 'Đảo bút toán', cls: 'le-badge-danger' }
    };

    const STL_META = {
        DRAFT: { label: 'Bản nháp', cls: 'le-badge-warning' },
        CONFIRMED: { label: 'Đã đối soát', cls: 'le-badge-info' },
        PAID: { label: 'Đã thanh toán', cls: 'le-badge-success' }
    };

    let isAdmin = false;
    let isHubAccountant = false;
    let isCentralAccountant = false;
    let scopedHubId = '';

    let summaryData = null;
    let handovers = [];
    let hoPage = 0;
    let hoTotalPages = 1;
    let hoTotalElements = 0;

    let ledgerRows = [];
    let ledgerPage = 0;
    let ledgerTotalPages = 1;
    let ledgerTotalElements = 0;

    let settlements = [];
    let stlPage = 0;
    let stlTotalPages = 1;
    let stlTotalElements = 0;

    let shippers = [];
    let shops = [];
    let hubs = [];

    let confirmModal = null;
    let handoverDetailModal = null;
    let settlementDetailModal = null;
    let pendingSettlementAction = null;

    function refreshIcons() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }
    }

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

    async function fetchJsonResult(url) {
        try {
            const res = await global.apiFetch(url);
            if (!res.ok) {
                return { ok: false, status: res.status, message: await extractMsg(res, 'Lỗi HTTP ' + res.status), data: null };
            }
            return { ok: true, status: res.status, message: '', data: await res.json() };
        } catch (_) {
            return { ok: false, status: 0, message: 'Lỗi kết nối máy chủ.', data: null };
        }
    }

    function setBoxError(boxId, textId, msg) {
        const box = document.getElementById(boxId);
        const txt = textId ? document.getElementById(textId) : null;
        if (!box) return;
        if (!msg) {
            box.classList.add('d-none');
            if (txt) txt.textContent = '';
            return;
        }
        if (txt) txt.textContent = msg;
        else box.textContent = msg;
        box.classList.remove('d-none');
    }

    function renderSummary() {
        const c = global.opsCommon;
        const set = function (id, v) {
            const el = document.getElementById(id);
            if (el) el.textContent = v;
        };

        if (!summaryData) return;

        const collected = Number(summaryData.totalCodCollected || 0);
        const received = Number(summaryData.totalCashReceivedAtHub || 0);
        const pending = Number(summaryData.totalPendingHandover || 0);
        const openCount = Number(summaryData.openHandoverCount || 0);
        const openAmount = Number(summaryData.openHandoverAmount || 0);
        const confirmedCount = Number(summaryData.confirmedHandoverCount || 0);
        const discCount = Number(summaryData.discrepancyHandoverCount || 0);
        const shortage = Number(summaryData.discrepancyShortageAmount || 0);
        const overage = Number(summaryData.discrepancyOverageAmount || 0);

        set('fin-kpi-collected', c.formatVnd(collected));
        set('fin-kpi-collected-sub', isHubAccountant
            ? ('Phiếu mở chờ xác nhận: ' + c.formatNumber(openCount) + ' phiếu')
            : ('Đang chờ bàn giao: ' + c.formatVnd(pending)));

        set('fin-kpi-received', c.formatVnd(received));
        const pct = collected > 0 ? Math.min(100, Math.round((Number(summaryData.totalCodRemittedExpected || 0) / collected) * 100)) : 0;
        set('fin-kpi-received-sub', 'Đã xác nhận: ' + c.formatNumber(confirmedCount + discCount) + ' phiếu (' + pct + '%)');

        set('fin-kpi-pending', c.formatVnd(pending));
        set('fin-kpi-pending-sub', 'Phiếu chờ xác nhận: ' + c.formatNumber(openCount) + ' (' + c.formatVnd(openAmount) + ')');

        const netDisc = overage - shortage;
        const badgeEl = document.getElementById('fin-kpi-fourth-badge');
        if (isHubAccountant) {
            set('fin-kpi-fourth', c.formatNumber(discCount) + ' phiếu');
            set('fin-kpi-fourth-sub', discCount > 0
                ? ('Thiếu ' + c.formatVnd(shortage) + ' · Thừa ' + c.formatVnd(overage))
                : 'Không có chênh lệch kiểm đếm');
            if (badgeEl) {
                badgeEl.className = 'le-badge ' + (discCount > 0 ? 'le-badge-danger' : 'le-badge-success');
                badgeEl.textContent = discCount > 0 ? 'Chênh lệch' : 'Khớp quỹ';
            }
        } else {
            const settled = Number(summaryData.totalSettledToShop || 0);
            const pendingStl = Number(summaryData.pendingSettlementBatchCount || 0);
            const shopDebt = Number(summaryData.totalShopDebtBalance || 0);
            set('fin-kpi-fourth', c.formatVnd(settled));
            set('fin-kpi-fourth-sub', 'Lệch: ' + c.formatNumber(discCount) + ' (' + (netDisc < 0 ? '−' : '+') + c.formatVnd(Math.abs(netDisc)) + ') · Chờ TT: ' + c.formatNumber(pendingStl) + ' · Nợ: ' + c.formatVnd(shopDebt));
            if (badgeEl) {
                badgeEl.className = 'le-badge ' + (discCount > 0 ? 'le-badge-warning' : 'le-badge-success');
                badgeEl.textContent = discCount > 0 ? (discCount + ' lệch quỹ') : 'Đối soát';
            }
        }

        renderHubShipperDutyTable();
        renderCentralHubSummaryTable();
    }

    function renderHubShipperDutyTable() {
        const tbody = document.getElementById('hub-shippers-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const rows = Array.isArray(summaryData?.shipperSummaries) ? summaryData.shipperSummaries : [];
        const countEl = document.getElementById('hub-shipper-count-label');
        if (countEl) countEl.textContent = c.formatNumber(rows.length) + ' shipper tại Hub';

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4 text-muted">Chưa có shipper hoạt động tại Hub này.</td></tr>';
            return;
        }
        tbody.innerHTML = rows.map(function (s) {
            const holding = Number(s.holdingBalance || 0);
            let statusBadge = '<span class="le-badge le-badge-success">Đã sạch quỹ</span>';
            let actionHtml = '<span class="small text-muted">—</span>';
            if (s.hasOpenHandover) {
                statusBadge = '<span class="le-badge le-badge-warning">Chờ xác nhận (' + esc(c.formatVnd(s.openHandoverExpected || 0)) + ')</span>';
                actionHtml = '<button type="button" class="le-btn le-btn-primary" style="min-height:30px;padding:4px 10px;font-size:12px;" data-cod-action="open-confirm-ho" data-id="' + esc(s.openHandoverId) + '">Kiểm đếm &amp; Xác nhận</button>';
            } else if (holding > 0) {
                statusBadge = '<span class="le-badge le-badge-danger">Chờ nộp tiền</span>';
            }
            return '<tr>' +
                '<td><div class="fw-semibold">' + esc(s.shipperFullName || s.shipperUsername) + '</div><div class="small text-muted">@' + esc(s.shipperUsername) + '</div></td>' +
                '<td class="text-end le-tabular">' + esc(c.formatVnd(s.totalCollected)) + '</td>' +
                '<td class="text-end le-tabular">' + esc(c.formatVnd(s.totalRemitted)) + '</td>' +
                '<td class="text-end le-tabular fw-bold" style="color:' + (holding > 0 ? 'var(--le-primary-hover)' : 'var(--le-on-surface)') + ';">' + esc(c.formatVnd(holding)) + '</td>' +
                '<td>' + statusBadge + '</td>' +
                '<td class="text-end">' + actionHtml + '</td>' +
            '</tr>';
        }).join('');
    }

    function renderCentralHubSummaryTable() {
        const tbody = document.getElementById('central-hubs-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const rows = Array.isArray(summaryData?.hubSummaries) ? summaryData.hubSummaries : [];
        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted">Chưa có dữ liệu bàn giao tại các Hub.</td></tr>';
            return;
        }
        const selectedHub = document.getElementById('ho-hub-filter')?.value || '';
        const clearBtn = document.getElementById('btn-clear-hub-drilldown');
        if (clearBtn) clearBtn.classList.toggle('d-none', !selectedHub);

        tbody.innerHTML = rows.map(function (h) {
            const discNet = Number(h.netDiscrepancyAmount || 0);
            const discCnt = Number(h.discrepancyHandoverCount || 0);
            const openCnt = Number(h.openHandoverCount || 0);
            const isSelected = selectedHub && selectedHub === h.hubId;
            return '<tr class="' + (isSelected ? 'le-row-selected' : '') + '">' +
                '<td><div class="fw-semibold">' + esc(h.hubName) + '</div><div class="small text-muted font-monospace">' + esc(h.hubCode) + '</div></td>' +
                '<td class="text-end le-tabular">' + esc(c.formatNumber(h.shipperCount)) + '</td>' +
                '<td class="text-end le-tabular">' + esc(c.formatVnd(h.totalCollected)) + '</td>' +
                '<td class="text-end le-tabular fw-semibold" style="color:var(--le-on-success-container);">' + esc(c.formatVnd(h.totalReceivedAtHub)) + '</td>' +
                '<td class="text-end le-tabular fw-semibold" style="color:' + (Number(h.pendingHandoverAmount) > 0 ? 'var(--le-wine)' : 'var(--le-muted)') + ';">' + esc(c.formatVnd(h.pendingHandoverAmount)) + '</td>' +
                '<td class="text-end le-tabular">' + (openCnt > 0 ? '<span class="le-badge le-badge-warning">' + esc(c.formatNumber(openCnt)) + '</span>' : '<span class="text-muted">0</span>') + '</td>' +
                '<td class="text-end le-tabular">' + (discCnt > 0 ? '<span class="le-badge le-badge-danger">' + esc(c.formatNumber(discCnt)) + ' · ' + esc(c.formatVnd(discNet)) + '</span>' : '<span class="text-muted">0 đ</span>') + '</td>' +
                '<td class="text-end"><button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-cod-action="filter-hub" data-id="' + esc(h.hubId) + '">Lọc phiếu</button></td>' +
            '</tr>';
        }).join('');
    }

    async function loadSummary() {
        setBoxError('fin-summary-error', 'fin-summary-error-text', '');
        const res = await fetchJsonResult('/api/ops/cod/summary');
        if (!res.ok || !res.data) {
            setBoxError('fin-summary-error', 'fin-summary-error-text', res.message || 'Không thể tải tổng hợp tài chính COD.');
            return;
        }
        summaryData = res.data;
        renderSummary();
    }

    async function loadUsersAndHubs() {
        const esc = global.opsCommon.escapeHtml;
        const reqs = [
            fetchJsonResult('/api/ops/users?role=ROLE_SHIPPER'),
            (isCentralAccountant || isAdmin) ? fetchJsonResult('/api/ops/users?role=ROLE_SHOP') : Promise.resolve({ ok: true, data: [] }),
            (isCentralAccountant || isAdmin) ? fetchJsonResult('/api/ops/hubs') : Promise.resolve({ ok: true, data: [] })
        ];
        const [spRes, shRes, hubRes] = await Promise.all(reqs);

        shippers = (spRes.ok && Array.isArray(spRes.data)) ? spRes.data : [];
        shops = (shRes.ok && Array.isArray(shRes.data)) ? shRes.data : [];
        hubs = (hubRes.ok && Array.isArray(hubRes.data)) ? hubRes.data.filter(function (h) { return h.level === 'LOCAL_POST_OFFICE'; }) : [];

        const balSel = document.getElementById('ledger-shipper-balance-select');
        if (balSel) {
            const cur = balSel.value;
            balSel.innerHTML = '<option value="">-- Chọn Shipper để tra cứu số dư động --</option>' +
                shippers.map(function (u) {
                    return '<option value="' + esc(u.id) + '">' + esc((u.fullName || u.username) + ' (@' + u.username + ')') + '</option>';
                }).join('');
            if (cur) balSel.value = cur;
        }

        const shopSel = document.getElementById('stl-create-shop-id');
        if (shopSel) {
            const cur = shopSel.value;
            shopSel.innerHTML = '<option value="">-- Chọn tài khoản Shop --</option>' +
                shops.map(function (u) {
                    return '<option value="' + esc(u.id) + '">' + esc((u.fullName || u.username) + ' (@' + u.username + ')') + '</option>';
                }).join('');
            if (cur) shopSel.value = cur;
        }

        const hubOpts = '<option value="">Tất cả Hub</option>' + hubs.map(function (h) {
            return '<option value="' + esc(h.id) + '">' + esc(h.name + ' (' + h.code + ')') + '</option>';
        }).join('');
        ['ho-hub-filter', 'ledger-hub-filter'].forEach(function (id) {
            const sel = document.getElementById(id);
            if (sel) {
                const cur = sel.value;
                sel.innerHTML = hubOpts;
                if (cur) sel.value = cur;
            }
        });
    }

    async function loadHandovers(targetPage) {
        if (typeof targetPage === 'number') hoPage = Math.max(0, targetPage);
        setBoxError('ho-error-box', 'ho-error-text', '');

        const qs = new URLSearchParams({ page: String(hoPage), size: '20', sort: 'createdAt,desc' });
        const hubId = document.getElementById('ho-hub-filter')?.value || '';
        const status = document.getElementById('ho-status-filter')?.value || '';
        const shiftDate = document.getElementById('ho-date-filter')?.value || '';
        if (hubId) qs.set('hubId', hubId);
        if (status) qs.set('status', status);
        if (shiftDate) qs.set('shiftDate', shiftDate);

        const res = await fetchJsonResult('/api/ops/cod/handovers?' + qs.toString());
        if (!res.ok || !res.data) {
            setBoxError('ho-error-box', 'ho-error-text', res.message || 'Không thể tải danh sách phiếu nộp tiền.');
            handovers = [];
            renderHandovers();
            return;
        }
        handovers = Array.isArray(res.data.content) ? res.data.content : [];
        hoTotalPages = Math.max(1, Number(res.data.totalPages || 1));
        hoTotalElements = Number(res.data.totalElements || handovers.length);
        document.getElementById('tab-handover-count').textContent = global.opsCommon.formatNumber(hoTotalElements);
        renderHandovers();
    }

    function renderHandovers() {
        const tbody = document.getElementById('handovers-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const search = (document.getElementById('ho-search-filter')?.value || '').trim().toLowerCase();

        const filtered = search
            ? handovers.filter(function (h) {
                return (h.shipperUsername || '').toLowerCase().includes(search)
                    || (h.shipperFullName || '').toLowerCase().includes(search)
                    || (h.hubCode || '').toLowerCase().includes(search);
            })
            : handovers;

        const totLbl = document.getElementById('ho-total-label');
        if (totLbl) totLbl.textContent = 'Tổng: ' + c.formatNumber(hoTotalElements) + ' phiếu';

        document.getElementById('ho-page-info').textContent = 'Trang ' + (hoPage + 1) + ' / ' + hoTotalPages;
        document.getElementById('btn-ho-prev').disabled = hoPage <= 0;
        document.getElementById('btn-ho-next').disabled = (hoPage + 1) >= hoTotalPages;

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" class="text-center py-5 text-muted">Không có phiếu nộp tiền nào khớp bộ lọc.</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map(function (h) {
            const meta = HANDOVER_META[h.status] || { label: h.status, cls: 'le-badge-neutral' };
            const expected = Number(h.totalCodExpected || 0);
            const isOpen = h.status === 'OPEN';
            const remitted = !isOpen && h.totalCodRemitted != null ? Number(h.totalCodRemitted) : null;
            const variance = !isOpen && h.discrepancyAmount != null ? Number(h.discrepancyAmount) : null;

            let varianceHtml = '<span class="text-muted">—</span>';
            if (variance !== null) {
                if (variance === 0) varianceHtml = '<span class="text-muted">0 đ</span>';
                else varianceHtml = '<span class="fw-bold" style="color:var(--le-primary-hover);">' + (variance > 0 ? '+' : '−') + esc(c.formatVnd(Math.abs(variance))) + '</span>';
            }

            const confirmBtn = (isOpen && isHubAccountant)
                ? '<button type="button" class="le-btn le-btn-primary" style="min-height:30px;padding:4px 10px;font-size:12px;" data-cod-action="open-confirm-ho" data-id="' + esc(h.id) + '">Xác nhận</button>'
                : '';

            const confirmedBy = h.receivedByStaffUsername
                ? ('<div>' + esc(h.receivedByStaffFullName || h.receivedByStaffUsername) + '</div><div class="text-muted" style="font-size:11px;">' + esc(c.formatDateTime(h.confirmedAt)) + '</div>')
                : '<span class="text-muted">—</span>';

            return '<tr>' +
                '<td class="le-tabular small">' + esc(h.shiftDate || '—') + '</td>' +
                '<td><div class="fw-semibold">' + esc(h.shipperFullName || h.shipperUsername || '—') + '</div><div class="small text-muted">@' + esc(h.shipperUsername || '') + '</div></td>' +
                '<td class="small"><span class="font-monospace fw-semibold">' + esc(h.hubCode || '—') + '</span></td>' +
                '<td class="text-end le-tabular fw-semibold">' + esc(c.formatVnd(expected)) + '</td>' +
                '<td class="text-end le-tabular">' + (remitted != null ? esc(c.formatVnd(remitted)) : '<span class="text-muted">—</span>') + '</td>' +
                '<td class="text-end le-tabular">' + varianceHtml + '</td>' +
                '<td><span class="le-badge ' + meta.cls + '">' + esc(meta.label) + '</span></td>' +
                '<td class="small">' + confirmedBy + '</td>' +
                '<td class="text-end"><div class="d-inline-flex gap-1">' +
                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-cod-action="view-ho" data-id="' + esc(h.id) + '">Chi tiết</button>' +
                    confirmBtn +
                '</div></td>' +
            '</tr>';
        }).join('');
    }

    async function openHandoverDetailModal(id) {
        const body = document.getElementById('hod-body');
        const sub = document.getElementById('hod-subtitle');
        const footer = document.getElementById('hod-footer');
        if (!body || !footer) return;

        sub.textContent = 'Đang tải...';
        body.innerHTML = '<div class="text-center py-4 text-muted">Đang tải chi tiết phiếu nộp tiền...</div>';
        footer.innerHTML = '<button type="button" class="le-btn le-btn-tertiary" data-bs-dismiss="modal">Đóng</button>';
        handoverDetailModal?.show();

        const res = await fetchJsonResult('/api/ops/cod/handovers/' + encodeURIComponent(id));
        if (!res.ok || !res.data) {
            body.innerHTML = '<div class="alert alert-danger mb-0">' + global.opsCommon.escapeHtml(res.message || 'Không thể tải chi tiết phiếu.') + '</div>';
            return;
        }
        const d = res.data;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const meta = HANDOVER_META[d.status] || { label: d.status, cls: 'le-badge-neutral' };
        sub.textContent = 'Shipper: ' + (d.shipperFullName || d.shipperUsername) + ' · Hub ' + d.hubCode + ' · Ngày ' + d.shiftDate;

        const isOpen = d.status === 'OPEN';
        const items = Array.isArray(d.items) ? d.items : [];
        const rowsHtml = items.map(function (it) {
            const txMeta = TX_META[it.txType] || { label: it.txType, cls: 'le-badge-neutral' };
            return '<tr>' +
                '<td class="font-monospace fw-semibold">' + esc(it.trackingCode) + '</td>' +
                '<td><span class="le-badge ' + txMeta.cls + '">' + esc(txMeta.label) + '</span></td>' +
                '<td class="text-end le-tabular">' + esc(c.formatVnd(it.goodsCodAmount)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(it.shippingFeeCollected)) + '</td>' +
                '<td class="text-end le-tabular fw-bold">' + esc(c.formatVnd(it.amount)) + '</td>' +
                '<td class="small text-muted">' + esc(it.reason || '—') + '</td>' +
            '</tr>';
        }).join('');

        const discAlert = d.status === 'DISCREPANCY'
            ? '<div class="alert alert-danger py-2 px-3 small mb-3">' +
                '<strong>Chênh lệch kiểm đếm (' + (Number(d.discrepancyAmount) < 0 ? 'Thiếu ' : 'Thừa ') + esc(c.formatVnd(Math.abs(Number(d.discrepancyAmount || 0)))) + '):</strong> ' +
                esc(d.discrepancyReason || '—') +
              '</div>'
            : '';

        body.innerHTML =
            '<div class="d-flex justify-content-between align-items-center mb-3">' +
                '<span class="small text-muted">Tạo lúc: <strong class="le-tabular text-dark">' + esc(c.formatDateTime(d.createdAt)) + '</strong></span>' +
                '<span class="le-badge ' + meta.cls + '">' + esc(meta.label) + '</span>' +
            '</div>' +
            discAlert +
            '<div class="row g-2 mb-3 small">' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">COD dự kiến</div><div class="fw-bold le-tabular">' + esc(c.formatVnd(d.totalCodExpected)) + '</div></div></div>' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">Thực nhận</div><div class="fw-bold le-tabular">' + (isOpen ? 'Chờ kiểm đếm' : esc(c.formatVnd(d.totalCodRemitted))) + '</div></div></div>' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">Người xác nhận</div><div class="fw-semibold">' + esc(d.receivedByStaffFullName || d.receivedByStaffUsername || 'Chưa xác nhận') + '</div></div></div>' +
                '<div class="col-6 col-md-3"><div class="le-metric-box p-2"><div class="text-muted">Thời gian XN</div><div class="fw-semibold le-tabular">' + esc(d.confirmedAt ? c.formatDateTime(d.confirmedAt) : '—') + '</div></div></div>' +
            '</div>' +
            '<div class="table-responsive"><table class="table table-sm le-table mb-0"><thead><tr><th>Mã vận đơn</th><th>Loại bút toán</th><th class="text-end">Tiền hàng</th><th class="text-end">Cước thu hộ</th><th class="text-end">Tổng ghi sổ</th><th>Ghi chú</th></tr></thead><tbody>' +
            (rowsHtml || '<tr><td colspan="6" class="text-center py-3 text-muted">Không có bút toán chi tiết.</td></tr>') +
            '</tbody></table></div>';

        if (isOpen && isHubAccountant) {
            footer.innerHTML =
                '<button type="button" class="le-btn le-btn-tertiary" data-bs-dismiss="modal">Đóng</button>' +
                '<button type="button" class="le-btn le-btn-primary" data-cod-action="switch-to-confirm-ho" data-id="' + esc(d.id) + '">Kiểm đếm &amp; Xác nhận</button>';
        }
    }

    async function openConfirmHandoverModal(id) {
        if (!isHubAccountant) {
            showAlert('danger', 'Chỉ Thu ngân tại Hub mới được phép xác nhận nhận tiền mặt.');
            return;
        }
        const errBox = document.getElementById('ch-form-error');
        errBox?.classList.add('d-none');
        document.getElementById('ch-remitted')?.classList.remove('is-invalid');
        document.getElementById('ch-discrepancy-reason')?.classList.remove('is-invalid');
        document.getElementById('ch-ack-error')?.classList.add('d-none');

        const local = handovers.find(function (x) { return x.id === id; });
        const c = global.opsCommon;

        document.getElementById('ch-id').value = id;
        document.getElementById('ch-version').value = String(local?.version ?? 0);
        document.getElementById('ch-expected-raw').value = String(local?.totalCodExpected ?? 0);
        document.getElementById('ch-subtitle').textContent = local
            ? ('Shipper: ' + (local.shipperFullName || local.shipperUsername) + ' · Hub ' + local.hubCode + ' · Ngày ' + local.shiftDate)
            : 'Đang tải thông tin phiếu...';
        document.getElementById('ch-expected-display').textContent = c.formatVnd(local?.totalCodExpected || 0);
        document.getElementById('ch-remitted').value = Number(local?.totalCodExpected || 0);
        document.getElementById('ch-failed-returned').value = '0';
        document.getElementById('ch-discrepancy-reason').value = '';
        document.getElementById('ch-confirm-ack').checked = false;
        document.getElementById('ch-items-preview').innerHTML = '<div class="text-muted">Đang tải danh sách vận đơn...</div>';
        updateVariancePreview();
        confirmModal?.show();

        const res = await fetchJsonResult('/api/ops/cod/handovers/' + encodeURIComponent(id));
        if (!res.ok || !res.data) {
            document.getElementById('ch-items-preview').innerHTML = '<div class="text-danger">Không thể tải chi tiết vận đơn.</div>';
            return;
        }
        const d = res.data;
        document.getElementById('ch-version').value = String(d.version ?? 0);
        document.getElementById('ch-expected-raw').value = String(d.totalCodExpected ?? 0);
        document.getElementById('ch-subtitle').textContent = 'Shipper: ' + (d.shipperFullName || d.shipperUsername) + ' · Hub ' + d.hubCode + ' · Ngày ' + d.shiftDate;
        document.getElementById('ch-expected-display').textContent = c.formatVnd(d.totalCodExpected || 0);
        document.getElementById('ch-remitted').value = Number(d.totalCodExpected || 0);

        const items = Array.isArray(d.items) ? d.items.filter(function (i) { return i.txType !== 'ADJUSTMENT'; }) : [];
        document.getElementById('ch-order-count').textContent = c.formatNumber(items.length) + ' đơn';
        const esc = c.escapeHtml;
        document.getElementById('ch-items-preview').innerHTML = items.length > 0
            ? items.map(function (it) {
                return '<div class="d-flex justify-content-between py-1 border-bottom">' +
                    '<span class="font-monospace fw-semibold">' + esc(it.trackingCode) + '</span>' +
                    '<span class="le-tabular fw-semibold">' + esc(c.formatVnd(it.amount)) + '</span>' +
                '</div>';
            }).join('')
            : '<div class="text-muted">Phiếu 0 đ (không có vận đơn COD).</div>';

        updateVariancePreview();
    }

    function updateVariancePreview() {
        const expected = Number(document.getElementById('ch-expected-raw')?.value || 0);
        const remittedRaw = document.getElementById('ch-remitted')?.value;
        const remitted = remittedRaw === '' ? NaN : Number(remittedRaw);
        const el = document.getElementById('ch-variance-display');
        const box = document.getElementById('ch-variance-box');
        const discBox = document.getElementById('ch-discrepancy-box');

        if (isNaN(remitted) || remitted < 0) {
            if (el) el.textContent = '—';
            discBox?.classList.add('d-none');
            return;
        }
        const diff = remitted - expected;
        if (el) {
            el.textContent = diff === 0
                ? '0 đ (Khớp quỹ)'
                : ((diff > 0 ? 'Thừa +' : 'Thiếu −') + global.opsCommon.formatVnd(Math.abs(diff)));
        }
        if (box) {
            box.classList.toggle('is-rose', diff !== 0);
            box.classList.toggle('is-success', diff === 0);
        }
        if (discBox) {
            discBox.classList.toggle('d-none', diff === 0);
        }
    }

    async function handleConfirmHandoverSubmit(e) {
        e.preventDefault();
        const errBox = document.getElementById('ch-form-error');
        const remittedInput = document.getElementById('ch-remitted');
        const reasonInput = document.getElementById('ch-discrepancy-reason');
        const ackInput = document.getElementById('ch-confirm-ack');
        const ackErr = document.getElementById('ch-ack-error');

        errBox?.classList.add('d-none');
        remittedInput?.classList.remove('is-invalid');
        reasonInput?.classList.remove('is-invalid');
        ackErr?.classList.add('d-none');

        const expected = Number(document.getElementById('ch-expected-raw').value || 0);
        const remitted = Number(remittedInput.value);
        const reason = (reasonInput.value || '').trim();

        if (remittedInput.value === '' || isNaN(remitted) || remitted < 0) {
            remittedInput.classList.add('is-invalid');
            errBox.textContent = 'Vui lòng nhập số tiền mặt thực nhận hợp lệ (>= 0).';
            errBox.classList.remove('d-none');
            errBox.focus();
            return;
        }

        const hasDiscrepancy = remitted !== expected;
        if (hasDiscrepancy && reason.length < 3) {
            reasonInput.classList.add('is-invalid');
            errBox.textContent = 'Số tiền thực nhận khác dự kiến — bắt buộc nhập lý do chênh lệch (tối thiểu 3 ký tự).';
            errBox.classList.remove('d-none');
            errBox.focus();
            return;
        }

        if (!ackInput.checked) {
            ackErr?.classList.remove('d-none');
            errBox.textContent = 'Vui lòng tích xác nhận kiểm đếm tiền mặt trước khi gửi.';
            errBox.classList.remove('d-none');
            errBox.focus();
            return;
        }

        const id = document.getElementById('ch-id').value;
        const payload = {
            totalCodRemitted: remitted,
            version: Number(document.getElementById('ch-version').value),
            totalFailedParcelsReturned: Number(document.getElementById('ch-failed-returned').value || 0),
            discrepancyReason: hasDiscrepancy ? reason : null
        };

        const btn = document.getElementById('btn-confirm-handover-submit');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/cod/handovers/' + encodeURIComponent(id) + '/confirm', {
                method: 'POST',
                body: payload
            });
            if (!res.ok) {
                errBox.textContent = await extractMsg(res, 'Không thể xác nhận phiếu nộp tiền.');
                errBox.classList.remove('d-none');
                errBox.focus();
                return;
            }
            confirmModal?.hide();
            showAlert('success', hasDiscrepancy
                ? 'Đã ghi nhận phiếu nộp tiền có chênh lệch và tạo bút toán điều chỉnh trên Sổ cái COD.'
                : 'Đã xác nhận nhận đủ tiền mặt tại Hub và ghi Sổ cái COD.');
            await refreshAllCodData();
        } catch (_) {
            errBox.textContent = 'Lỗi kết nối máy chủ.';
            errBox.classList.remove('d-none');
            errBox.focus();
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
        const res = await fetchJsonResult('/api/ops/cod/shippers/' + encodeURIComponent(shipperId) + '/balance');
        if (!res.ok || !res.data) {
            showAlert('danger', res.message || 'Không thể tra cứu số dư shipper.');
            return;
        }
        const c = global.opsCommon;
        document.getElementById('sb-collected').textContent = c.formatVnd(res.data.totalCollected);
        document.getElementById('sb-remitted').textContent = c.formatVnd(res.data.totalRemitted);
        document.getElementById('sb-holding').textContent = c.formatVnd(res.data.holdingBalance);
        card?.classList.remove('d-none');
    }

    async function loadLedger(targetPage) {
        if (typeof targetPage === 'number') ledgerPage = Math.max(0, targetPage);
        setBoxError('ledger-error-box', 'ledger-error-text', '');

        const qs = new URLSearchParams({ page: String(ledgerPage), size: '25', sort: 'createdAt,desc' });
        const hubId = document.getElementById('ledger-hub-filter')?.value || '';
        const txType = document.getElementById('ledger-tx-type')?.value || '';
        const fromDate = document.getElementById('ledger-from-date')?.value || '';
        const toDate = document.getElementById('ledger-to-date')?.value || '';
        if (hubId) qs.set('hubId', hubId);
        if (txType) qs.set('txType', txType);
        if (fromDate) qs.set('fromDate', fromDate);
        if (toDate) qs.set('toDate', toDate);

        const res = await fetchJsonResult('/api/ops/cod/ledger?' + qs.toString());
        if (!res.ok || !res.data) {
            setBoxError('ledger-error-box', 'ledger-error-text', res.message || 'Không thể tải Sổ cái COD.');
            ledgerRows = [];
            renderLedger();
            return;
        }
        ledgerRows = Array.isArray(res.data.content) ? res.data.content : [];
        ledgerTotalPages = Math.max(1, Number(res.data.totalPages || 1));
        ledgerTotalElements = Number(res.data.totalElements || ledgerRows.length);
        document.getElementById('tab-ledger-count').textContent = global.opsCommon.formatNumber(ledgerTotalElements);
        renderLedger();
    }

    function renderLedger() {
        const tbody = document.getElementById('cod-ledger-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;

        document.getElementById('ledger-page-info').textContent = 'Trang ' + (ledgerPage + 1) + ' / ' + ledgerTotalPages + ' (' + c.formatNumber(ledgerTotalElements) + ' bút toán)';
        document.getElementById('btn-ledger-prev').disabled = ledgerPage <= 0;
        document.getElementById('btn-ledger-next').disabled = (ledgerPage + 1) >= ledgerTotalPages;

        if (ledgerRows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-5 text-muted">Chưa có bút toán nào trong Sổ cái COD khớp bộ lọc.</td></tr>';
            return;
        }
        tbody.innerHTML = ledgerRows.map(function (tx) {
            const meta = TX_META[tx.txType] || { label: tx.txType, cls: 'le-badge-neutral' };
            const dirLabel = tx.direction ? (' (' + (tx.direction === 'DECREASE' ? '−' : '+') + ')') : '';
            return '<tr>' +
                '<td class="small le-tabular text-muted">' + esc(c.formatDateTime(tx.createdAt)) + '</td>' +
                '<td><a href="/ops/shipments/' + encodeURIComponent(tx.trackingCode) + '" class="fw-bold font-monospace text-decoration-none" style="color:var(--le-primary-hover);">' + esc(tx.trackingCode) + '</a></td>' +
                '<td><span class="le-badge ' + meta.cls + '">' + esc(meta.label + dirLabel) + '</span></td>' +
                '<td class="text-end le-tabular fw-semibold">' + esc(c.formatVnd(tx.amount)) + '</td>' +
                '<td class="text-end le-tabular text-muted">' + esc(c.formatVnd(tx.shippingFeeCollected)) + '</td>' +
                '<td class="text-end le-tabular fw-bold" style="color:var(--le-wine);">' + esc(c.formatVnd(tx.goodsCodAmount)) + '</td>' +
                '<td class="small text-muted">' + esc(tx.reason || '—') + '</td>' +
            '</tr>';
        }).join('');
    }

    function exportLedgerCsv() {
        const rows = ledgerRows.map(function (tx) {
            return [tx.createdAt, tx.trackingCode, tx.txType, tx.direction || '', tx.amount, tx.shippingFeeCollected, tx.goodsCodAmount, tx.reason || ''];
        });
        const lines = ['CreatedAt,TrackingCode,TxType,Direction,Amount,ShippingFeeCollected,GoodsCodAmount,Reason'].concat(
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

    async function loadSettlements(targetPage) {
        if (!isCentralAccountant && !isAdmin) return;
        if (typeof targetPage === 'number') stlPage = Math.max(0, targetPage);
        setBoxError('stl-error-box', 'stl-error-text', '');

        const qs = new URLSearchParams({ page: String(stlPage), size: '20', sort: 'createdAt,desc' });
        const status = document.getElementById('stl-status-filter')?.value || '';
        if (status) qs.set('status', status);

        const res = await fetchJsonResult('/api/ops/cod/settlements?' + qs.toString());
        if (!res.ok || !res.data) {
            setBoxError('stl-error-box', 'stl-error-text', res.message || 'Không thể tải danh sách lô đối soát.');
            settlements = [];
            renderSettlements();
            return;
        }
        settlements = Array.isArray(res.data.content) ? res.data.content : [];
        stlTotalPages = Math.max(1, Number(res.data.totalPages || 1));
        stlTotalElements = Number(res.data.totalElements || settlements.length);
        const tabCnt = document.getElementById('tab-settlement-count');
        if (tabCnt) tabCnt.textContent = global.opsCommon.formatNumber(stlTotalElements);
        renderSettlements();
    }

    function renderSettlements() {
        const tbody = document.getElementById('settlements-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const q = (document.getElementById('stl-search-filter')?.value || '').trim().toLowerCase();

        const filtered = q
            ? settlements.filter(function (b) {
                return (b.code || '').toLowerCase().includes(q) || (b.shopUsername || '').toLowerCase().includes(q);
            })
            : settlements;

        const pageInfo = document.getElementById('stl-page-info');
        if (pageInfo) pageInfo.textContent = 'Trang ' + (stlPage + 1) + ' / ' + stlTotalPages + ' (' + c.formatNumber(stlTotalElements) + ' lô)';
        const prevBtn = document.getElementById('btn-stl-prev');
        const nextBtn = document.getElementById('btn-stl-next');
        if (prevBtn) prevBtn.disabled = stlPage <= 0;
        if (nextBtn) nextBtn.disabled = (stlPage + 1) >= stlTotalPages;

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" class="text-center py-5 text-muted">Chưa có lô đối soát nào phù hợp.</td></tr>';
            return;
        }
        tbody.innerHTML = filtered.map(function (b) {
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
                '<td class="text-end"><button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-cod-action="view-stl" data-id="' + esc(b.id) + '">Chi tiết</button></td>' +
            '</tr>';
        }).join('');
    }

    async function handleCreateSettlement() {
        if (!isCentralAccountant) return;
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
            await refreshAllCodData();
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
        pendingSettlementAction = null;
        body.innerHTML = '<div class="text-center py-4 text-muted">Đang tải chi tiết lô đối soát...</div>';
        footer.innerHTML = '<button type="button" class="le-btn le-btn-tertiary" data-bs-dismiss="modal">Đóng</button>';
        settlementDetailModal?.show();

        const res = await fetchJsonResult('/api/ops/cod/settlements/' + encodeURIComponent(batchId));
        if (!res.ok || !res.data) {
            body.innerHTML = '<div class="alert alert-danger mb-0">' + global.opsCommon.escapeHtml(res.message || 'Không thể tải chi tiết lô đối soát.') + '</div>';
            return;
        }
        const b = res.data;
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
        const payRefSection = (isCentralAccountant && b.status === 'CONFIRMED')
            ? '<div class="mt-3 p-3 rounded border bg-light">' +
                '<label for="sd-payment-ref" class="form-label small fw-semibold mb-1">' +
                    'Mã giao dịch chuyển khoản ngân hàng' + (net > 0 ? ' <span class="text-danger">*</span>' : ' (không bắt buộc)') +
                '</label>' +
                '<input type="text" id="sd-payment-ref" class="form-control form-control-sm font-monospace" maxlength="100" ' +
                    'placeholder="VD: VCB-FT261206001234" aria-describedby="sd-pay-error">' +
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
            payRefSection +
            '<div id="sd-confirm-bar" class="mt-3 p-3 rounded border d-none" style="background:var(--le-warning-container);border-color:var(--le-warning-border) !important;" role="alert">' +
                '<div class="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-2 small">' +
                    '<span id="sd-confirm-text" class="fw-semibold"></span>' +
                    '<div class="d-flex gap-2 flex-shrink-0">' +
                        '<button type="button" class="btn btn-sm btn-outline-secondary" data-cod-action="abort-stl-confirm">Quay lại</button>' +
                        '<button type="button" class="le-btn le-btn-primary" style="min-height:32px;padding:4px 12px;font-size:12px;" data-cod-action="commit-stl-confirm">Xác nhận thực hiện</button>' +
                    '</div>' +
                '</div>' +
            '</div>';

        const btns = ['<button type="button" class="le-btn le-btn-tertiary" data-bs-dismiss="modal">Đóng</button>'];
        if (isCentralAccountant) {
            if (b.status === 'DRAFT') {
                btns.push('<button type="button" class="le-btn le-btn-tertiary text-danger" data-cod-action="ask-stl" data-stl-op="cancel-stl" data-id="' + esc(b.id) + '" data-code="' + esc(b.code) + '">Hủy nháp</button>');
                btns.push('<button type="button" class="le-btn le-btn-primary" data-cod-action="ask-stl" data-stl-op="confirm-stl" data-id="' + esc(b.id) + '" data-code="' + esc(b.code) + '">Chốt lô đối soát</button>');
            } else if (b.status === 'CONFIRMED') {
                btns.push('<button type="button" class="le-btn le-btn-primary" data-cod-action="ask-stl" data-stl-op="pay-stl" data-id="' + esc(b.id) + '" data-code="' + esc(b.code) + '" data-net-payout="' + esc(String(net)) + '">Xác nhận đã thanh toán</button>');
            }
        }
        footer.innerHTML = btns.join('');
    }

    function promptSettlementConfirmation(btn) {
        const op = btn.getAttribute('data-stl-op');
        const id = btn.getAttribute('data-id');
        const code = btn.getAttribute('data-code') || '';
        const netPayout = Number(btn.getAttribute('data-net-payout') || 0);

        if (op === 'pay-stl') {
            const refInput = document.getElementById('sd-payment-ref');
            const errEl = document.getElementById('sd-pay-error');
            const ref = (refInput?.value || '').trim();
            errEl?.classList.add('d-none');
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
        }

        const prompts = {
            'cancel-stl': 'Xác nhận hủy lô nháp ' + code + '? Các vận đơn trong lô sẽ trở về hàng đợi chưa đối soát.',
            'confirm-stl': 'Xác nhận chốt lô đối soát ' + code + '? Sau khi chốt, danh sách đơn trong lô sẽ bị khóa vĩnh viễn.',
            'pay-stl': 'Xác nhận đã thanh toán lô ' + code + ' và ghi bút toán SETTLED_TO_SHOP vào Sổ cái COD bất biến?'
        };
        pendingSettlementAction = { op: op, id: id, netPayout: netPayout };
        document.getElementById('sd-confirm-text').textContent = prompts[op] || 'Xác nhận thực hiện thao tác?';
        document.getElementById('sd-confirm-bar')?.classList.remove('d-none');
    }

    async function commitSettlementConfirmation(btn) {
        if (!pendingSettlementAction) return;
        const { op, id } = pendingSettlementAction;
        const map = {
            'cancel-stl': { url: '/api/ops/cod/settlements/' + encodeURIComponent(id), method: 'DELETE', okMsg: 'Đã hủy lô đối soát nháp.' },
            'confirm-stl': { url: '/api/ops/cod/settlements/' + encodeURIComponent(id) + '/confirm', method: 'POST', okMsg: 'Đã chốt lô đối soát.' },
            'pay-stl': { url: '/api/ops/cod/settlements/' + encodeURIComponent(id) + '/pay', method: 'POST', okMsg: 'Đã thanh toán và ghi nhận quyết toán Shop vào Sổ cái COD.' }
        };
        const cfg = map[op];
        if (!cfg) return;

        const fetchOpts = { method: cfg.method };
        if (op === 'pay-stl') {
            const ref = (document.getElementById('sd-payment-ref')?.value || '').trim();
            fetchOpts.body = ref ? { paymentReference: ref } : {};
        }

        if (btn) btn.disabled = true;
        try {
            const res = await global.apiFetch(cfg.url, fetchOpts);
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Thao tác đối soát thất bại.'));
                return;
            }
            settlementDetailModal?.hide();
            showAlert('success', cfg.okMsg);
            await refreshAllCodData();
        } catch (_) {
            showAlert('danger', 'Lỗi kết nối máy chủ.');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function refreshAllCodData() {
        await Promise.all([
            loadUsersAndHubs(),
            loadSummary(),
            loadHandovers(),
            loadLedger(),
            loadSettlements()
        ]);
        refreshIcons();
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        isAdmin = mainEl?.getAttribute('data-is-admin') === 'true';
        isHubAccountant = mainEl?.getAttribute('data-is-hub-accountant') === 'true';
        isCentralAccountant = mainEl?.getAttribute('data-is-central-accountant') === 'true';
        scopedHubId = mainEl?.getAttribute('data-staff-hub-id') || '';

        if (global.bootstrap) {
            const m1 = document.getElementById('confirmHandoverModal');
            const m2 = document.getElementById('handoverDetailModal');
            const m3 = document.getElementById('settlementDetailModal');
            if (m1) confirmModal = new global.bootstrap.Modal(m1);
            if (m2) handoverDetailModal = new global.bootstrap.Modal(m2);
            if (m3) settlementDetailModal = new global.bootstrap.Modal(m3);
        }

        document.getElementById('btn-retry-summary')?.addEventListener('click', loadSummary);
        document.getElementById('btn-ho-filter')?.addEventListener('click', function () { loadHandovers(0); });
        document.getElementById('btn-ho-retry')?.addEventListener('click', function () { loadHandovers(hoPage); });
        document.getElementById('btn-ho-reset')?.addEventListener('click', function () {
            const hubEl = document.getElementById('ho-hub-filter');
            if (hubEl) hubEl.value = '';
            document.getElementById('ho-status-filter').value = '';
            document.getElementById('ho-date-filter').value = '';
            document.getElementById('ho-search-filter').value = '';
            renderCentralHubSummaryTable();
            loadHandovers(0);
        });
        document.getElementById('ho-search-filter')?.addEventListener('input', renderHandovers);
        document.getElementById('btn-ho-prev')?.addEventListener('click', function () { loadHandovers(hoPage - 1); });
        document.getElementById('btn-ho-next')?.addEventListener('click', function () { loadHandovers(hoPage + 1); });
        document.getElementById('btn-clear-hub-drilldown')?.addEventListener('click', function () {
            const hubEl = document.getElementById('ho-hub-filter');
            if (hubEl) hubEl.value = '';
            renderCentralHubSummaryTable();
            loadHandovers(0);
        });

        document.getElementById('ch-remitted')?.addEventListener('input', updateVariancePreview);
        document.getElementById('confirm-handover-form')?.addEventListener('submit', handleConfirmHandoverSubmit);

        document.getElementById('ledger-shipper-balance-select')?.addEventListener('change', function (e) {
            loadShipperBalance(e.target.value);
        });
        document.getElementById('btn-ledger-filter')?.addEventListener('click', function () { loadLedger(0); });
        document.getElementById('btn-ledger-retry')?.addEventListener('click', function () { loadLedger(ledgerPage); });
        document.getElementById('btn-ledger-prev')?.addEventListener('click', function () { loadLedger(ledgerPage - 1); });
        document.getElementById('btn-ledger-next')?.addEventListener('click', function () { loadLedger(ledgerPage + 1); });
        document.getElementById('btn-export-cod-csv')?.addEventListener('click', exportLedgerCsv);

        document.getElementById('stl-status-filter')?.addEventListener('change', function () { loadSettlements(0); });
        document.getElementById('stl-search-filter')?.addEventListener('input', renderSettlements);
        document.getElementById('btn-stl-retry')?.addEventListener('click', function () { loadSettlements(stlPage); });
        document.getElementById('btn-stl-prev')?.addEventListener('click', function () { loadSettlements(stlPage - 1); });
        document.getElementById('btn-stl-next')?.addEventListener('click', function () { loadSettlements(stlPage + 1); });
        document.getElementById('btn-create-settlement')?.addEventListener('click', handleCreateSettlement);

        document.addEventListener('finance:refresh', refreshAllCodData);
        document.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-cod-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-cod-action');
            const id = btn.getAttribute('data-id');
            if (action === 'open-confirm-ho') {
                openConfirmHandoverModal(id);
            } else if (action === 'view-ho') {
                openHandoverDetailModal(id);
            } else if (action === 'switch-to-confirm-ho') {
                handoverDetailModal?.hide();
                openConfirmHandoverModal(id);
            } else if (action === 'filter-hub') {
                const hubEl = document.getElementById('ho-hub-filter');
                if (hubEl) hubEl.value = id;
                renderCentralHubSummaryTable();
                loadHandovers(0);
            } else if (action === 'view-stl') {
                openSettlementDetail(id);
            } else if (action === 'ask-stl') {
                promptSettlementConfirmation(btn);
            } else if (action === 'abort-stl-confirm') {
                pendingSettlementAction = null;
                document.getElementById('sd-confirm-bar')?.classList.add('d-none');
            } else if (action === 'commit-stl-confirm') {
                commitSettlementConfirmation(btn);
            }
        });

        refreshAllCodData();
    });
})(window);

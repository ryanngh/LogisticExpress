(function (global) {
    'use strict';

    const sc = global.shipperCommon;
    const root = document.getElementById('shipper-cod-root');
    if (!root || !sc) return;

    const HANDOVER_META = {
        OPEN: { label: 'Chờ xác nhận', cls: 'le-badge-warning' },
        CONFIRMED: { label: 'Đã nhận tiền', cls: 'le-badge-success' },
        DISCREPANCY: { label: 'Chênh lệch', cls: 'le-badge-danger' }
    };

    const state = {
        activeTab: root.dataset.initialTab || 'handovers',
        ledgerTxFilter: '',
        loading: true,
        loadError: '',
        balance: { totalCollected: 0, totalRemitted: 0, holdingBalance: 0, hasOpenHandover: false },
        handovers: [],
        ledgerItems: [],
        unreturnedCodes: []
    };

    function renderLoadingList() {
        const container = document.getElementById('cod-list-container');
        if (!container) return;
        container.innerHTML =
            '<div class="le-ship-card p-3">' +
            '<div class="le-skeleton mb-2" style="height:16px;width:45%;"></div>' +
            '<div class="le-skeleton mb-2" style="height:14px;width:75%;"></div>' +
            '<div class="le-skeleton" style="height:12px;width:60%;"></div>' +
            '</div>' +
            '<div class="le-ship-card p-3">' +
            '<div class="le-skeleton mb-2" style="height:16px;width:52%;"></div>' +
            '<div class="le-skeleton" style="height:14px;width:68%;"></div>' +
            '</div>';
    }

    async function loadCodWorkspace() {
        state.loading = true;
        state.loadError = '';
        const errBanner = document.getElementById('cod-error-banner');
        if (errBanner) errBanner.hidden = true;
        renderLoadingList();

        try {
            const txParam = state.ledgerTxFilter ? ('&txType=' + encodeURIComponent(state.ledgerTxFilter)) : '';
            const [balRes, handoversRes, ledgerRes, tasksRes] = await Promise.all([
                global.apiFetch('/api/shipper/cod/balance'),
                global.apiFetch('/api/shipper/cod/handovers?size=30&sort=createdAt,desc'),
                global.apiFetch('/api/shipper/cod/ledger?size=40&sort=createdAt,desc' + txParam),
                global.apiFetch('/api/shipper/tasks')
            ]);

            if (!balRes.ok || !handoversRes.ok || !ledgerRes.ok) {
                throw new Error('Máy chủ không phản hồi dữ liệu Ví COD.');
            }

            state.balance = await balRes.json();
            const hoPage = await handoversRes.json();
            state.handovers = Array.isArray(hoPage.content) ? hoPage.content : [];
            const ledgerPage = await ledgerRes.json();
            state.ledgerItems = Array.isArray(ledgerPage.content) ? ledgerPage.content : [];

            if (tasksRes && tasksRes.ok) {
                const t = await tasksRes.json();
                const codes = [];
                (t.routes || []).forEach(function (r) {
                    if (r.status === 'HANDED_OVER') return;
                    (r.stops || []).forEach(function (s) {
                        const st = s.shipmentStatus;
                        if (st === 'OUT_FOR_DELIVERY' || st === 'DELIVERY_FAILED' || st === 'ON_HOLD_FOR_RETURN' || st === 'RETURN_INITIATED') {
                            if (!codes.includes(s.trackingCode)) codes.push(s.trackingCode);
                        }
                    });
                });
                state.unreturnedCodes = codes;
            }
        } catch (err) {
            state.loadError = (err && err.message) ? err.message : 'Không thể tải dữ liệu Ví COD.';
            if (errBanner) {
                errBanner.hidden = false;
                document.getElementById('cod-error-text').textContent = state.loadError;
            }
            sc.showToast(state.loadError, 'error');
        } finally {
            state.loading = false;
        }

        renderHeroAndChecklist();
        renderActiveList();
        sc.refreshBottomNavIndicators();
    }

    function renderHeroAndChecklist() {
        const holding = Number(state.balance.holdingBalance || 0);
        document.getElementById('cod-holding-amount').textContent = sc.formatVnd(holding);
        document.getElementById('cod-total-collected').textContent = sc.formatVnd(state.balance.totalCollected || 0);
        document.getElementById('cod-total-remitted').textContent = sc.formatVnd(state.balance.totalRemitted || 0);
        document.getElementById('modal-expected-cod').textContent = sc.formatVnd(holding);

        const heroBadge = document.getElementById('cod-hero-badge');
        if (state.balance.hasOpenHandover) {
            heroBadge.textContent = 'Chờ xác nhận';
            heroBadge.style.background = '#FEF3C7';
            heroBadge.style.color = '#92400E';
        } else if (holding > 0) {
            heroBadge.textContent = 'Chờ nộp tiền';
            heroBadge.style.background = 'rgba(255,255,255,0.22)';
            heroBadge.style.color = '#FFFFFF';
        } else {
            heroBadge.textContent = 'Đã sạch quỹ';
            heroBadge.style.background = '#DCFCE7';
            heroBadge.style.color = '#166534';
        }

        const openTicket = state.handovers.find(function (h) { return h.status === 'OPEN'; });
        const ticketSection = document.getElementById('open-handover-ticket');
        const openBtn = document.getElementById('btn-open-handover-sheet');
        const openBtnLbl = document.getElementById('btn-open-handover-label');

        if (openTicket) {
            ticketSection.hidden = false;
            ticketSection.dataset.openHandoverId = openTicket.id;
            document.getElementById('open-ticket-date').textContent = 'Ca ngày ' + (openTicket.shiftDate || '—');
            document.getElementById('open-ticket-hub').textContent =
                (openTicket.hubName ? openTicket.hubName + ' (' + openTicket.hubCode + ')' : (openTicket.hubCode || root.dataset.hubCode || 'Bưu cục'));
            document.getElementById('open-ticket-expected').textContent = sc.formatVnd(openTicket.totalCodExpected || 0);
            openBtn.disabled = true;
            openBtnLbl.textContent = 'Đang có phiếu chờ thu ngân Hub xác nhận';
        } else if (holding <= 0) {
            ticketSection.hidden = true;
            ticketSection.dataset.openHandoverId = '';
            openBtn.disabled = true;
            openBtnLbl.textContent = 'Không có đơn COD chờ nộp tiền';
        } else {
            ticketSection.hidden = true;
            ticketSection.dataset.openHandoverId = '';
            openBtn.disabled = false;
            openBtnLbl.textContent = 'Tạo phiếu nộp tiền COD (' + sc.formatVnd(holding) + ')';
        }

        const f9Badge = document.getElementById('f9-parcel-badge');
        const f9Desc = document.getElementById('f9-parcel-desc');
        const f9Codes = document.getElementById('f9-parcel-codes');

        if (state.unreturnedCodes.length > 0) {
            f9Badge.className = 'le-ship-badge le-badge-warning le-tabular';
            f9Badge.textContent = state.unreturnedCodes.length + ' kiện cần trả kho';
            f9Desc.textContent = 'Đưa các mã vận đơn dưới đây cho nhân viên kho quét trả kho:';
            f9Codes.hidden = false;
            f9Codes.innerHTML = state.unreturnedCodes.map(function (c) {
                return '<button type="button" class="le-ship-badge le-badge-neutral le-tabular border" style="cursor:pointer;" data-copy-f9="' + sc.escapeHtml(c) + '">' +
                    sc.escapeHtml(c) + ' <i data-lucide="copy" style="width:11px;height:11px;"></i></button>';
            }).join('');
            f9Codes.querySelectorAll('[data-copy-f9]').forEach(function (b) {
                b.addEventListener('click', function () {
                    sc.copyText(b.dataset.copyF9);
                });
            });
        } else {
            f9Badge.className = 'le-ship-badge le-badge-success';
            f9Badge.textContent = '0 kiện tồn';
            f9Desc.textContent = 'Không có kiện tồn chưa xử lý trên tuyến hôm nay.';
            f9Codes.hidden = true;
        }
        sc.renderLucide();
    }

    function renderActiveList() {
        document.querySelectorAll('[data-cod-tab]').forEach(function (btn) {
            btn.classList.toggle('is-active', btn.dataset.codTab === state.activeTab);
        });

        const filterBar = document.getElementById('ledger-filter-bar');
        if (filterBar) filterBar.hidden = state.activeTab !== 'ledger';

        const container = document.getElementById('cod-list-container');
        if (!container) return;

        if (state.activeTab === 'handovers') {
            if (state.handovers.length === 0) {
                container.innerHTML = '<div class="le-ship-empty py-4">' +
                    '<p class="fw-bold mb-1" style="font-size:14px;">Chưa có phiếu nộp tiền nào</p>' +
                    '<p class="mb-0" style="font-size:12px;color:var(--le-muted);">Các phiếu bàn giao tiền mặt COD tại Hub sẽ hiển thị tại đây.</p>' +
                    '</div>';
                return;
            }
            container.innerHTML = state.handovers.map(function (h) {
                const meta = HANDOVER_META[h.status] || { label: h.status, cls: 'le-badge-neutral' };
                const isOpen = h.status === 'OPEN';
                const isDiscrepancy = h.status === 'DISCREPANCY';
                const expected = Number(h.totalCodExpected || 0);
                const remitted = h.totalCodRemitted != null ? Number(h.totalCodRemitted) : null;
                const diff = h.discrepancyAmount != null ? Number(h.discrepancyAmount) : null;

                let diffLine = '';
                if (isDiscrepancy && diff !== null) {
                    const diffPrefix = diff < 0 ? 'Thiếu ' : 'Thừa ';
                    const recStatusLabel = h.recoveryStatus === 'RECOVERED'
                        ? 'Đã thu bù'
                        : (h.recoveryStatus === 'PENDING_RECOVERY' ? 'Chờ thu hồi' : '');
                    const recInfo = (diff < 0 && recStatusLabel)
                        ? ('<div class="mt-1">Trạng thái: <strong>' + recStatusLabel + '</strong> · Đã thu bù: ' + sc.formatVnd(h.recoveredAmount || 0) + ' · Còn thiếu: ' + sc.formatVnd(h.remainingShortageAmount || 0) + '</div>')
                        : '';
                    diffLine = '<div class="mt-2 p-2 rounded-3" style="background:var(--le-rose-soft);border:1px solid var(--le-rose-line);font-size:12px;">' +
                        '<div class="d-flex justify-content-between align-items-center">' +
                        '<span class="fw-semibold" style="color:var(--le-primary-hover);">Chênh lệch kiểm đếm</span>' +
                        '<strong class="le-tabular" style="color:var(--le-primary-hover);">' + diffPrefix + sc.formatVnd(Math.abs(diff)) + '</strong>' +
                        '</div>' +
                        recInfo +
                        (h.discrepancyReason ? ('<div class="mt-1 text-muted">Lý do: ' + sc.escapeHtml(h.discrepancyReason) + '</div>') : '') +
                        '</div>';
                }

                const receivedDisplay = isOpen
                    ? '<span class="text-muted">Chờ kiểm đếm</span>'
                    : '<strong class="le-tabular" style="color:' + (isDiscrepancy ? 'var(--le-primary-hover)' : 'var(--le-success)') + ';">' + sc.formatVnd(remitted) + '</strong>';

                const confirmedInfo = h.receivedByStaffUsername
                    ? ('<span>Thu ngân: ' + sc.escapeHtml(h.receivedByStaffFullName || h.receivedByStaffUsername) +
                       (h.confirmedAt ? (' · ' + sc.escapeHtml(sc.formatDateTime(h.confirmedAt))) : '') + '</span>')
                    : '<span>Chưa xác nhận</span>';

                return '<article class="le-ship-card">' +
                    '<div class="d-flex align-items-center justify-content-between gap-2 mb-2">' +
                    '<div class="fw-bold le-tabular" style="font-size:14px;">Ca ' + sc.escapeHtml(h.shiftDate || '—') + ' · ' + sc.escapeHtml(h.hubCode || '') + '</div>' +
                    '<span class="le-ship-badge ' + meta.cls + '">' + sc.escapeHtml(meta.label) + '</span>' +
                    '</div>' +
                    '<div class="d-flex justify-content-between" style="font-size:12.5px;color:var(--le-ink-body);">' +
                    '<span>COD dự kiến: <strong class="le-tabular text-dark">' + sc.formatVnd(expected) + '</strong></span>' +
                    '<span>Thực nhận: ' + receivedDisplay + '</span>' +
                    '</div>' +
                    diffLine +
                    '<div class="mt-2 pt-2 border-top d-flex align-items-center justify-content-between gap-2" style="font-size:11.5px;color:var(--le-muted);">' +
                    confirmedInfo +
                    '<button type="button" class="le-ship-btn le-ship-btn-outline" style="min-height:32px;padding:4px 10px;font-size:12px;" data-ho-detail="' + sc.escapeHtml(h.id) + '">Chi tiết</button>' +
                    '</div>' +
                    '</article>';
            }).join('');
        } else {
            if (state.ledgerItems.length === 0) {
                container.innerHTML = '<div class="le-ship-empty py-4">' +
                    '<p class="fw-bold mb-1" style="font-size:14px;">Chưa phát sinh bút toán COD</p>' +
                    '<p class="mb-0" style="font-size:12px;color:var(--le-muted);">Mỗi đơn giao thành công có thu tiền sẽ ghi 1 dòng bất biến vào sổ cái.</p>' +
                    '</div>';
                return;
            }
            container.innerHTML = state.ledgerItems.map(function (tx) {
                const meta = sc.COD_TX_META[tx.txType] || { label: tx.txType, cls: 'le-badge-neutral', sign: '' };
                let amountColor = 'var(--le-primary-hover)';
                let sign = meta.sign;
                if (tx.txType === 'REMITTED_TO_HUB') amountColor = 'var(--le-success)';
                if (tx.txType === 'ADJUSTMENT' || tx.txType === 'REVERSAL') {
                    amountColor = tx.direction === 'DECREASE' ? 'var(--le-primary-hover)' : 'var(--le-info)';
                    sign = tx.direction === 'DECREASE' ? '−' : '+';
                }
                return '<article class="le-ship-card p-3">' +
                    '<div class="d-flex align-items-center justify-content-between gap-2 mb-1">' +
                    '<span class="fw-bold le-tabular" style="font-size:13.5px;">' + sc.escapeHtml(tx.trackingCode || '—') + '</span>' +
                    '<span class="le-ship-badge ' + meta.cls + '">' + sc.escapeHtml(meta.label) + '</span>' +
                    '</div>' +
                    '<div class="d-flex align-items-baseline justify-content-between gap-2">' +
                    '<span style="font-size:11.5px;color:var(--le-muted);">' +
                    (tx.txType === 'ADJUSTMENT'
                        ? ('Điều chỉnh: ' + sc.escapeHtml(tx.reason || 'Chênh lệch kiểm đếm'))
                        : ('Tiền hàng: ' + sc.formatVnd(tx.goodsCodAmount) +
                           (Number(tx.shippingFeeCollected || 0) > 0 ? (' · Cước thu hộ: ' + sc.formatVnd(tx.shippingFeeCollected)) : ''))) +
                    '</span>' +
                    '<span class="fw-bold le-tabular" style="font-size:15px;color:' + amountColor + ';">' +
                    sign + sc.formatVnd(tx.amount) +
                    '</span>' +
                    '</div>' +
                    '<div style="font-size:11px;color:var(--le-muted);margin-top:3px;">' + sc.escapeHtml(sc.formatDateTime(tx.createdAt)) + '</div>' +
                    '</article>';
            }).join('');
        }
        sc.renderLucide();
    }

    async function openHandoverDetailSheet(handoverId) {
        if (!handoverId) return;
        const sheet = document.getElementById('sheet-handover-detail');
        const body = document.getElementById('sheet-ho-detail-body');
        const sub = document.getElementById('sheet-ho-detail-sub');
        if (!sheet || !body) return;

        sub.textContent = 'Đang tải...';
        body.innerHTML = '<div class="text-center py-4 text-muted small">Đang tải chi tiết phiếu nộp tiền...</div>';
        sheet.hidden = false;

        try {
            const res = await global.apiFetch('/api/shipper/cod/handovers/' + encodeURIComponent(handoverId));
            if (!res.ok) {
                body.innerHTML = '<div class="le-ship-lock-banner" role="alert">Không thể tải chi tiết phiếu nộp tiền.</div>';
                return;
            }
            const d = await res.json();
            const meta = HANDOVER_META[d.status] || { label: d.status, cls: 'le-badge-neutral' };
            sub.textContent = 'Ca ' + (d.shiftDate || '—') + ' · ' + (d.hubName || d.hubCode || 'Hub');

            const isOpen = d.status === 'OPEN';
            const isDisc = d.status === 'DISCREPANCY';
            const diff = d.discrepancyAmount != null ? Number(d.discrepancyAmount) : null;
            const items = Array.isArray(d.items) ? d.items.filter(function (i) { return i.txType !== 'ADJUSTMENT'; }) : [];

            const itemRows = items.map(function (it) {
                return '<div class="d-flex justify-content-between align-items-center py-2 border-bottom" style="font-size:12.5px;">' +
                    '<div>' +
                    '<div class="fw-bold font-monospace">' + sc.escapeHtml(it.trackingCode) + '</div>' +
                    '<div style="font-size:11px;color:var(--le-muted);">Tiền hàng: ' + sc.formatVnd(it.goodsCodAmount) +
                    (Number(it.shippingFeeCollected || 0) > 0 ? (' · Cước: ' + sc.formatVnd(it.shippingFeeCollected)) : '') + '</div>' +
                    '</div>' +
                    '<strong class="le-tabular">' + sc.formatVnd(it.amount) + '</strong>' +
                    '</div>';
            }).join('');

            body.innerHTML =
                '<div class="d-flex align-items-center justify-content-between">' +
                    '<span class="small text-muted">Trạng thái phiếu</span>' +
                    '<span class="le-ship-badge ' + meta.cls + '">' + sc.escapeHtml(meta.label) + '</span>' +
                '</div>' +
                '<div class="row g-2">' +
                    '<div class="col-6"><div class="p-2 rounded-3 border bg-light">' +
                        '<div style="font-size:11px;color:var(--le-muted);">COD dự kiến</div>' +
                        '<div class="fw-bold le-tabular">' + sc.formatVnd(d.totalCodExpected) + '</div>' +
                    '</div></div>' +
                    '<div class="col-6"><div class="p-2 rounded-3 border bg-light">' +
                        '<div style="font-size:11px;color:var(--le-muted);">Thực nhận tại Hub</div>' +
                        '<div class="fw-bold le-tabular">' + (isOpen ? 'Chờ kiểm đếm' : sc.formatVnd(d.totalCodRemitted)) + '</div>' +
                    '</div></div>' +
                '</div>' +
                (isDisc && diff !== null
                    ? ('<div class="p-2 rounded-3" style="background:var(--le-rose-soft);border:1px solid var(--le-rose-line);font-size:12.5px;">' +
                        '<div class="d-flex justify-content-between fw-bold" style="color:var(--le-primary-hover);">' +
                        '<span>Chênh lệch (' + (diff < 0 ? 'Thiếu' : 'Thừa') + ')</span>' +
                        '<span class="le-tabular">' + sc.formatVnd(Math.abs(diff)) + '</span>' +
                        '</div>' +
                        (diff < 0
                            ? ('<div class="mt-1 small">Đã thu bù: <strong>' + sc.formatVnd(d.recoveredAmount || 0) + '</strong> · Còn thiếu: <strong>' + sc.formatVnd(d.remainingShortageAmount || 0) + '</strong></div>')
                            : '') +
                        '<div class="mt-1 small">Lý do: ' + sc.escapeHtml(d.discrepancyReason || '—') + '</div>' +
                       '</div>')
                    : '') +
                (Array.isArray(d.recoveries) && d.recoveries.length > 0
                    ? ('<div class="p-2 rounded-3 border small" style="background:var(--le-surface-alt);">' +
                        '<div class="fw-bold mb-1">Lịch sử thu bù (' + d.recoveries.length + ')</div>' +
                        d.recoveries.map(function (r) {
                            return '<div class="d-flex justify-content-between py-1 border-top">' +
                                '<span>' + sc.escapeHtml(sc.formatDateTime(r.createdAt)) + (r.note ? (' · ' + sc.escapeHtml(r.note)) : '') + '</span>' +
                                '<strong class="le-tabular" style="color:var(--le-success);">' + sc.formatVnd(r.amount) + '</strong>' +
                                '</div>';
                        }).join('') +
                       '</div>')
                    : '') +
                '<div class="p-2 rounded-3 border small" style="background:var(--le-surface-alt);">' +
                    '<div class="d-flex justify-content-between"><span class="text-muted">Hub nhận tiền:</span><strong>' + sc.escapeHtml((d.hubName || '') + ' (' + (d.hubCode || '') + ')') + '</strong></div>' +
                    '<div class="d-flex justify-content-between mt-1"><span class="text-muted">Người xác nhận:</span><span>' + sc.escapeHtml(d.receivedByStaffFullName || d.receivedByStaffUsername || 'Chưa xác nhận') + '</span></div>' +
                    '<div class="d-flex justify-content-between mt-1"><span class="text-muted">Thời gian xác nhận:</span><span class="le-tabular">' + sc.escapeHtml(d.confirmedAt ? sc.formatDateTime(d.confirmedAt) : '—') + '</span></div>' +
                '</div>' +
                '<div>' +
                    '<div class="fw-bold small mb-1">Danh sách vận đơn COD trong phiếu (' + items.length + ')</div>' +
                    (itemRows || '<div class="text-muted small py-2">Không có đơn COD phát sinh trong phiếu này.</div>') +
                '</div>';
        } catch (_) {
            body.innerHTML = '<div class="le-ship-lock-banner" role="alert">Lỗi kết nối khi tải chi tiết phiếu.</div>';
        }
    }

    async function submitOpenShiftHandover() {
        const btn = document.getElementById('btn-confirm-open-handover');
        btn.disabled = true;
        try {
            const res = await sc.apiMutation('/api/shipper/cod/handovers/open', {
                method: 'POST',
                body: {}
            });
            if (!res.ok) {
                const err = await sc.parseApiError(res);
                sc.showToast(err.message, 'error');
                return;
            }
            document.getElementById('sheet-confirm-handover').hidden = true;
            sc.showToast('Đã tạo phiếu nộp tiền COD (Chờ xác nhận)');
            await loadCodWorkspace();
        } finally {
            btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        loadCodWorkspace();

        document.querySelectorAll('[data-shipper-refresh]').forEach(function (btn) {
            btn.addEventListener('click', loadCodWorkspace);
        });
        document.getElementById('btn-cod-retry')?.addEventListener('click', loadCodWorkspace);

        document.querySelectorAll('[data-cod-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.activeTab = btn.dataset.codTab;
                renderActiveList();
            });
        });

        document.querySelectorAll('[data-ledger-tx]').forEach(function (chip) {
            chip.addEventListener('click', function () {
                state.ledgerTxFilter = chip.dataset.ledgerTx || '';
                document.querySelectorAll('[data-ledger-tx]').forEach(function (c) {
                    c.classList.toggle('is-active', c === chip);
                });
                loadCodWorkspace();
            });
        });

        const sheet = document.getElementById('sheet-confirm-handover');
        document.getElementById('btn-open-handover-sheet')?.addEventListener('click', function () {
            if (state.balance.hasOpenHandover || Number(state.balance.holdingBalance || 0) <= 0) return;
            if (sheet) sheet.hidden = false;
        });
        document.getElementById('btn-close-handover-sheet')?.addEventListener('click', function () {
            if (sheet) sheet.hidden = true;
        });
        document.getElementById('btn-cancel-handover-sheet')?.addEventListener('click', function () {
            if (sheet) sheet.hidden = true;
        });
        sheet?.addEventListener('click', function (e) {
            if (e.target === sheet) sheet.hidden = true;
        });

        const detailSheet = document.getElementById('sheet-handover-detail');
        document.getElementById('btn-close-ho-detail')?.addEventListener('click', function () {
            if (detailSheet) detailSheet.hidden = true;
        });
        document.getElementById('btn-done-ho-detail')?.addEventListener('click', function () {
            if (detailSheet) detailSheet.hidden = true;
        });
        detailSheet?.addEventListener('click', function (e) {
            if (e.target === detailSheet) detailSheet.hidden = true;
        });

        document.getElementById('btn-view-open-ticket')?.addEventListener('click', function () {
            const id = document.getElementById('open-handover-ticket')?.dataset.openHandoverId;
            if (id) openHandoverDetailSheet(id);
        });

        document.getElementById('cod-list-container')?.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-ho-detail]');
            if (!btn) return;
            openHandoverDetailSheet(btn.getAttribute('data-ho-detail'));
        });

        document.getElementById('btn-confirm-open-handover')?.addEventListener('click', submitOpenShiftHandover);
    });
})(window);

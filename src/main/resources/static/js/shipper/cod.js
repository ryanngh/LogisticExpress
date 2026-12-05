(function (global) {
    'use strict';

    const sc = global.shipperCommon;
    const root = document.getElementById('shipper-cod-root');
    if (!root || !sc) return;

    const state = {
        activeTab: root.dataset.initialTab || 'handovers',
        ledgerTxFilter: '',
        balance: { totalCollected: 0, totalRemitted: 0, holdingBalance: 0, hasOpenHandover: false },
        handovers: [],
        ledgerItems: [],
        unreturnedCodes: []
    };

    async function loadCodWorkspace() {
        try {
            const txParam = state.ledgerTxFilter ? ('&txType=' + encodeURIComponent(state.ledgerTxFilter)) : '';
            const [balRes, handoversRes, ledgerRes, tasksRes] = await Promise.all([
                global.apiFetch('/api/shipper/cod/balance'),
                global.apiFetch('/api/shipper/cod/handovers?size=20'),
                global.apiFetch('/api/shipper/cod/ledger?size=30' + txParam),
                global.apiFetch('/api/shipper/tasks')
            ]);

            if (balRes && balRes.ok) {
                state.balance = await balRes.json();
            }
            if (handoversRes && handoversRes.ok) {
                const page = await handoversRes.json();
                state.handovers = Array.isArray(page.content) ? page.content : [];
            }
            if (ledgerRes && ledgerRes.ok) {
                const page = await ledgerRes.json();
                state.ledgerItems = Array.isArray(page.content) ? page.content : [];
            }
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
        } catch (_) {
            sc.showToast('Không thể tải dữ liệu Ví COD', 'error');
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
            heroBadge.textContent = 'Đang mở phiếu nộp quỹ';
            heroBadge.style.background = '#FEF3C7';
            heroBadge.style.color = '#92400E';
        } else if (holding > 0) {
            heroBadge.textContent = 'Cần nộp cuối ca';
            heroBadge.style.background = 'rgba(255,255,255,0.2)';
            heroBadge.style.color = '#FFFFFF';
        } else {
            heroBadge.textContent = 'Đã sạch quỹ (0 đ)';
            heroBadge.style.background = '#DCFCE7';
            heroBadge.style.color = '#166534';
        }

        // Active OPEN handover ticket
        const openTicket = state.handovers.find(function (h) { return h.status === 'OPEN'; });
        const ticketSection = document.getElementById('open-handover-ticket');
        const openBtn = document.getElementById('btn-open-handover-sheet');
        const openBtnLbl = document.getElementById('btn-open-handover-label');

        if (openTicket) {
            ticketSection.hidden = false;
            document.getElementById('open-ticket-date').textContent = 'Ca ngày ' + (openTicket.shiftDate || '—');
            document.getElementById('open-ticket-hub').textContent = openTicket.hubCode || root.dataset.hubCode || 'Bưu cục';
            document.getElementById('open-ticket-expected').textContent = sc.formatVnd(openTicket.totalCodExpected || 0);
            openBtn.disabled = true;
            openBtnLbl.textContent = 'Đang có phiếu bàn giao OPEN chờ xác nhận';
        } else {
            ticketSection.hidden = true;
            openBtn.disabled = false;
            openBtnLbl.textContent = 'Mở phiếu bàn giao ca & nộp COD (' + sc.formatVnd(holding) + ')';
        }

        // Step 1 F9 parcel return summary
        const f9Badge = document.getElementById('f9-parcel-badge');
        const f9Desc = document.getElementById('f9-parcel-desc');
        const f9Codes = document.getElementById('f9-parcel-codes');

        if (state.unreturnedCodes.length > 0) {
            f9Badge.className = 'le-ship-badge le-badge-warning le-tabular';
            f9Badge.textContent = state.unreturnedCodes.length + ' kiện cần trả kho';
            f9Desc.textContent = 'Đưa các mã vận đơn dưới đây cho Nhân viên kho vận quét đóng ca (F9):';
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
                    '<p class="fw-bold mb-1" style="font-size:14px;">Chưa có phiếu bàn giao ca nào</p>' +
                    '<p class="mb-0" style="font-size:12px;color:var(--le-muted);">Lịch sử các lần đóng ca nộp tiền mặt tại Bưu cục sẽ hiển thị tại đây.</p>' +
                    '</div>';
                return;
            }
            container.innerHTML = state.handovers.map(function (h) {
                const isOpen = h.status === 'OPEN';
                const badge = isOpen
                    ? '<span class="le-ship-badge le-badge-warning">OPEN · Chờ xác nhận</span>'
                    : '<span class="le-ship-badge le-badge-success">CONFIRMED · Đã nộp quỹ</span>';
                return '<article class="le-ship-card">' +
                    '<div class="d-flex align-items-center justify-content-between gap-2 mb-2">' +
                    '<div class="fw-bold le-tabular" style="font-size:14px;">Ca ' + sc.escapeHtml(h.shiftDate || '—') + ' · ' + sc.escapeHtml(h.hubCode || '') + '</div>' +
                    badge +
                    '</div>' +
                    '<div class="d-flex justify-content-between" style="font-size:12.5px;color:var(--le-ink-body);">' +
                    '<span>Dự kiến nộp: <strong class="le-tabular text-dark">' + sc.formatVnd(h.totalCodExpected) + '</strong></span>' +
                    '<span>Thực nộp: <strong class="le-tabular" style="color:var(--le-success);">' + sc.formatVnd(h.totalCodRemitted) + '</strong></span>' +
                    '</div>' +
                    '<div class="mt-1 d-flex justify-content-between" style="font-size:11.5px;color:var(--le-muted);">' +
                    '<span>Tạo lúc: ' + sc.escapeHtml(sc.formatDateTime(h.createdAt)) + '</span>' +
                    (h.receivedByStaffUsername ? ('<span>Thu ngân: ' + sc.escapeHtml(h.receivedByStaffUsername) + '</span>') : '') +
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
                const amountColor = tx.txType === 'REMITTED_TO_HUB' ? 'var(--le-success)' : 'var(--le-primary-hover)';
                return '<article class="le-ship-card p-3">' +
                    '<div class="d-flex align-items-center justify-content-between gap-2 mb-1">' +
                    '<span class="fw-bold le-tabular" style="font-size:13.5px;">' + sc.escapeHtml(tx.trackingCode || '—') + '</span>' +
                    '<span class="le-ship-badge ' + meta.cls + '">' + sc.escapeHtml(meta.label) + '</span>' +
                    '</div>' +
                    '<div class="d-flex align-items-baseline justify-content-between gap-2">' +
                    '<span style="font-size:11.5px;color:var(--le-muted);">' +
                    'Tiền hàng: ' + sc.formatVnd(tx.goodsCodAmount) +
                    (Number(tx.shippingFeeCollected || 0) > 0 ? (' · Cước thu hộ: ' + sc.formatVnd(tx.shippingFeeCollected)) : '') +
                    '</span>' +
                    '<span class="fw-bold le-tabular" style="font-size:15px;color:' + amountColor + ';">' +
                    meta.sign + sc.formatVnd(tx.amount) +
                    '</span>' +
                    '</div>' +
                    '<div style="font-size:11px;color:var(--le-muted);margin-top:3px;">' + sc.escapeHtml(sc.formatDateTime(tx.createdAt)) + '</div>' +
                    '</article>';
            }).join('');
        }
        sc.renderLucide();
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
            sc.showToast('Đã khởi tạo phiếu bàn giao COD (OPEN) thành công');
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

        document.getElementById('btn-confirm-open-handover')?.addEventListener('click', submitOpenShiftHandover);
    });
})(window);

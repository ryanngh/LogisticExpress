(function (global) {
    'use strict';

    const common = global.shopCommon;

    const state = {
        activeTab: 'overview',
        summaryData: null,
        profileData: null,
        recentBatches: [],
        selectedPayoutBatchId: null,
        batchesLoaded: false,
        ledgerLoaded: false,
        batchPage: 0,
        batchStatusFilter: '',
        ledgerPage: 0,
        activeStep: null
    };

    function maskAccountNo(acc) {
        if (!acc) return '';
        const clean = String(acc).trim();
        if (clean.length <= 4) return clean;
        return '**** ' + clean.slice(-4);
    }

    function formatBankLine(prof) {
        if (!prof || !prof.bankName || !prof.bankAccountNo || !prof.bankAccountHolder) {
            return null;
        }
        return prof.bankName + ' · ' + maskAccountNo(prof.bankAccountNo) + ' · ' + prof.bankAccountHolder;
    }

    function shortTxCode(uuid) {
        if (!uuid) return '—';
        const clean = String(uuid).replace(/-/g, '').toUpperCase();
        return 'GD-' + clean.slice(0, 8);
    }

    function renderSkeletonRows(colCount, rowCount) {
        const rows = [];
        for (let r = 0; r < (rowCount || 4); r++) {
            const cells = [];
            for (let c = 0; c < colCount; c++) {
                const width = c === 0 ? 96 : (c === colCount - 1 ? 80 : 110);
                cells.push('<td><span class="le-cod-skeleton" style="width:' + width + 'px;height:14px;"></span></td>');
            }
            rows.push('<tr>' + cells.join('') + '</tr>');
        }
        return rows.join('');
    }

    function renderTableEmptyRow(colCount, icon, title, desc, actionBtnHtml) {
        return '<tr><td colspan="' + colCount + '" class="p-0">'
            + '<div class="le-cod-empty">'
            +   '<span class="le-cod-empty-icon" aria-hidden="true"><i data-lucide="' + common.escapeHtml(icon || 'inbox') + '" style="width:22px;height:22px;"></i></span>'
            +   '<p class="fw-semibold mb-0" style="font-size:14px;color:var(--le-on-surface);">' + common.escapeHtml(title) + '</p>'
            +   '<p class="mb-0" style="font-size:13px;color:var(--le-ink-nav);max-width:480px;">' + common.escapeHtml(desc) + '</p>'
            +   (actionBtnHtml ? '<div class="mt-1">' + actionBtnHtml + '</div>' : '')
            + '</div>'
            + '</td></tr>';
    }

    function renderPager(containerId, pageObj, onSelect) {
        const container = document.getElementById(containerId);
        if (!container) return;
        const totalPages = pageObj && pageObj.totalPages ? pageObj.totalPages : 0;
        const num = pageObj && pageObj.number ? pageObj.number : 0;
        if (totalPages <= 1) {
            container.innerHTML = '';
            return;
        }
        const btns = [];
        btns.push('<button type="button" data-p="' + (num - 1) + '" ' + (num <= 0 ? 'disabled' : '') + ' class="le-shop-btn le-shop-btn-outline" style="min-height:30px;padding:4px 10px;">Trước</button>');
        const start = Math.max(0, Math.min(num - 2, totalPages - 5));
        const end = Math.min(totalPages, start + 5);
        for (let i = start; i < end; i++) {
            btns.push('<button type="button" data-p="' + i + '" class="le-shop-btn ' + (i === num ? 'le-shop-btn-dark' : 'le-shop-btn-outline') + '" style="min-height:30px;padding:4px 10px;">' + (i + 1) + '</button>');
        }
        btns.push('<button type="button" data-p="' + (num + 1) + '" ' + (num >= totalPages - 1 ? 'disabled' : '') + ' class="le-shop-btn le-shop-btn-outline" style="min-height:30px;padding:4px 10px;">Sau</button>');
        container.innerHTML = btns.join('');
        container.querySelectorAll('[data-p]').forEach(function (b) {
            b.addEventListener('click', function () {
                if (!b.disabled) onSelect(Number(b.getAttribute('data-p')));
            });
        });
    }

    function renderSummaryCards(s) {
        const holding = Number(s.pendingRemittanceGoodsCod || 0);
        const awaiting = Number(s.awaitingSettlementGoodsCod || 0);
        const settled = Number(s.totalGoodsCodSettled || 0);
        const remitted = Number(s.totalGoodsCodRemitted || 0);
        const debt = Number(s.currentDebtBalance || 0);

        document.getElementById('kpi-val-holding').textContent = common.formatVnd(holding);
        document.getElementById('kpi-val-awaiting').textContent = common.formatVnd(awaiting);
        document.getElementById('kpi-val-settled').textContent = common.formatVnd(settled);

        const awaitingPill = document.getElementById('cod-awaiting-pill');
        if (awaitingPill) awaitingPill.classList.toggle('d-none', awaiting <= 0);

        const debtCard = document.getElementById('kpi-card-debt');
        const debtVal = document.getElementById('kpi-val-debt');
        const debtNote = document.getElementById('kpi-note-debt');
        const debtBadge = document.getElementById('kpi-debt-badge');
        const debtIcon = document.getElementById('kpi-debt-icon');

        debtVal.textContent = common.formatVnd(debt);
        if (debt > 0) {
            debtCard.classList.remove('is-neutral');
            debtCard.classList.add('is-danger-alert');
            debtBadge.classList.remove('d-none');
            debtNote.textContent = 'Tự động cấn trừ kỳ tới';
            if (debtIcon) debtIcon.setAttribute('data-lucide', 'alert-triangle');
        } else {
            debtCard.classList.remove('is-danger-alert');
            debtCard.classList.add('is-neutral');
            debtBadge.classList.add('d-none');
            debtNote.textContent = 'Không có công nợ';
            if (debtIcon) debtIcon.setAttribute('data-lucide', 'scale');
        }

        // Sync live step amounts in the 4-stage flow stepper
        document.getElementById('step1-amount').textContent = common.formatVnd(holding) + ' đang giữ';
        document.getElementById('step2-amount').textContent = common.formatVnd(remitted) + ' đã nhận quỹ';
        document.getElementById('step3-amount').textContent = common.formatVnd(awaiting) + ' chờ thanh toán';
        document.getElementById('step4-amount').textContent = common.formatVnd(settled) + ' đã thanh toán';
    }

    function renderBankBanner(prof) {
        const pill = document.getElementById('cod-bank-status-pill');
        const textEl = document.getElementById('cod-bank-summary');
        const bankLine = formatBankLine(prof);

        if (bankLine) {
            pill.className = 'le-shop-badge le-badge-success';
            pill.textContent = 'Đã thiết lập';
            textEl.textContent = bankLine;
            textEl.style.color = 'var(--le-on-surface)';
        } else {
            pill.className = 'le-shop-badge le-badge-warning';
            pill.textContent = 'Chưa cập nhật';
            textEl.textContent = 'Vui lòng cập nhật tài khoản ngân hàng để nhận thanh toán khi số tiền thực nhận > 0 đ.';
            textEl.style.color = 'var(--le-on-warning-container)';
        }

        const payoutBankEl = document.getElementById('payout-bank-info');
        if (payoutBankEl) {
            payoutBankEl.textContent = bankLine || 'Chưa cập nhật tài khoản ngân hàng';
        }
    }

    async function loadSummaryAndBank() {
        const sumErr = document.getElementById('cod-summary-error');
        sumErr.hidden = true;

        const [sumRes, profRes] = await Promise.allSettled([
            global.apiFetch('/api/shop/cod/summary'),
            global.apiFetch('/api/shop/profile')
        ]);

        if (sumRes.status === 'fulfilled' && sumRes.value.ok) {
            state.summaryData = await sumRes.value.json();
            renderSummaryCards(state.summaryData);
        } else {
            sumErr.hidden = false;
            let msg = 'Không thể tải số liệu tổng quan COD.';
            if (sumRes.status === 'fulfilled') {
                const err = await common.parseApiError(sumRes.value);
                msg = err.message || msg;
            }
            document.getElementById('cod-summary-error-msg').textContent = msg;
            document.getElementById('kpi-val-holding').textContent = '—';
            document.getElementById('kpi-val-awaiting').textContent = '—';
            document.getElementById('kpi-val-settled').textContent = '—';
            document.getElementById('kpi-val-debt').textContent = '—';
        }

        if (profRes.status === 'fulfilled' && profRes.value.ok) {
            state.profileData = await profRes.value.json();
            renderBankBanner(state.profileData);
        } else {
            document.getElementById('cod-bank-status-pill').className = 'le-shop-badge le-badge-neutral';
            document.getElementById('cod-bank-status-pill').textContent = 'Không tải được';
            document.getElementById('cod-bank-summary').textContent = 'Không lấy được thông tin tài khoản ngân hàng.';
        }

        common.renderLucide();
    }

    function renderOverviewPayoutSection() {
        const loadingEl = document.getElementById('cod-payout-loading');
        const emptyEl = document.getElementById('cod-payout-empty');
        const contentEl = document.getElementById('cod-payout-content');
        const selectWrap = document.getElementById('cod-payout-select-wrap');
        const selectEl = document.getElementById('cod-payout-batch-select');

        loadingEl.hidden = true;

        if (!state.recentBatches.length) {
            selectWrap.hidden = true;
            contentEl.hidden = true;
            emptyEl.hidden = false;
            common.renderLucide();
            return;
        }

        emptyEl.hidden = true;
        contentEl.hidden = false;

        if (state.recentBatches.length > 1) {
            selectWrap.hidden = false;
            selectEl.innerHTML = state.recentBatches.map(function (b) {
                const statusMeta = common.SETTLEMENT_STATUS_META[b.status] || { label: b.status };
                return '<option value="' + common.escapeHtml(b.id) + '">'
                    + common.escapeHtml(b.code + ' · ' + statusMeta.label)
                    + '</option>';
            }).join('');
            if (!state.selectedPayoutBatchId || !state.recentBatches.some(function (x) { return x.id === state.selectedPayoutBatchId; })) {
                state.selectedPayoutBatchId = state.recentBatches[0].id;
            }
            selectEl.value = state.selectedPayoutBatchId;
        } else {
            selectWrap.hidden = true;
            state.selectedPayoutBatchId = state.recentBatches[0].id;
        }

        const batch = state.recentBatches.find(function (b) { return b.id === state.selectedPayoutBatchId; }) || state.recentBatches[0];

        document.getElementById('payout-batch-code').textContent = batch.code;
        document.getElementById('payout-batch-status').innerHTML = common.renderSettlementStatusBadge(batch.status);
        document.getElementById('payout-batch-date').textContent = batch.paidAt
            ? ('Thanh toán lúc ' + common.formatDateTime(batch.paidAt))
            : ('Tạo phiên lúc ' + common.formatDateTime(batch.createdAt));

        // Exact backend-calculated fields only (no frontend math)
        document.getElementById('payout-gross-cod').textContent = common.formatVnd(batch.totalCodCollected || 0);
        const shipDed = Number(batch.totalShippingFeeDeducted || 0);
        const retDed = Number(batch.totalReturnFeeDeducted || 0);
        const prevDebt = Number(batch.previousDebtDeducted || 0);
        document.getElementById('payout-ship-fee').textContent = shipDed > 0 ? ('−' + common.formatVnd(shipDed)) : '0 đ';
        document.getElementById('payout-return-fee').textContent = retDed > 0 ? ('−' + common.formatVnd(retDed)) : '0 đ';
        document.getElementById('payout-prev-debt').textContent = prevDebt > 0 ? ('−' + common.formatVnd(prevDebt)) : '0 đ';

        const net = Number(batch.netPayoutAmount || 0);
        const netBox = document.getElementById('payout-net-box');
        const netAmtEl = document.getElementById('payout-net-amount');
        const netPill = document.getElementById('payout-net-pill');
        const netCaption = document.getElementById('payout-net-caption');

        if (net > 0) {
            netBox.className = 'le-cod-net-box is-positive';
            netAmtEl.style.color = 'var(--le-on-success-container)';
            netAmtEl.textContent = common.formatVnd(net);
            netPill.className = 'le-shop-badge le-badge-success';
            netPill.textContent = batch.status === 'PAID' ? 'Đã thanh toán' : 'Dự kiến thực nhận';
            netCaption.textContent = 'Số tiền thực nhận sau khi khấu trừ cước vận chuyển, phí hoàn hàng và công nợ kỳ trước.';
        } else if (net < 0) {
            netBox.className = 'le-cod-net-box is-negative';
            netAmtEl.style.color = 'var(--le-primary-hover)';
            netAmtEl.textContent = '−' + common.formatVnd(Math.abs(net));
            netPill.className = 'le-shop-badge le-badge-danger';
            netPill.textContent = 'Chuyển thành công nợ';
            netCaption.textContent = 'Tổng khoản khấu trừ lớn hơn tiền hàng COD nên phần chênh lệch được ghi nhận vào công nợ.';
        } else {
            netBox.className = 'le-cod-net-box is-zero';
            netAmtEl.style.color = 'var(--le-on-surface)';
            netAmtEl.textContent = '0 đ';
            netPill.className = 'le-shop-badge le-badge-neutral';
            netPill.textContent = 'Cân bằng 0 đ';
            netCaption.textContent = 'Tổng tiền hàng COD và các khoản khấu trừ trong phiên này cân bằng.';
        }

        const bankLine = formatBankLine(state.profileData);
        document.getElementById('payout-bank-info').textContent = bankLine || 'Chưa cập nhật tài khoản ngân hàng';

        const detailBtn = document.getElementById('payout-open-detail-btn');
        detailBtn.onclick = function () {
            openBatchDrawer(batch.id);
        };

        common.renderLucide();
    }

    async function loadOverviewBatches() {
        const loadingEl = document.getElementById('cod-payout-loading');
        const errorEl = document.getElementById('cod-payout-error');
        const emptyEl = document.getElementById('cod-payout-empty');
        const contentEl = document.getElementById('cod-payout-content');

        errorEl.hidden = true;
        emptyEl.hidden = true;
        contentEl.hidden = true;
        loadingEl.hidden = false;

        try {
            const res = await global.apiFetch('/api/shop/cod/settlements?page=0&size=20');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const page = await res.json();
            state.recentBatches = page.content || [];
            const totalCount = page.totalElements || 0;
            document.getElementById('cod-tab-batch-count').textContent = String(totalCount);

            renderOverviewPayoutSection();
        } catch (_) {
            loadingEl.hidden = true;
            errorEl.hidden = false;
            document.getElementById('cod-payout-error-msg').textContent = 'Không thể tải dữ liệu phiên thanh toán COD.';
            common.renderLucide();
        }
    }

    async function loadBatchesTable() {
        const tbody = document.getElementById('cod-batches-tbody');
        const errorEl = document.getElementById('cod-batches-error');
        errorEl.hidden = true;
        tbody.innerHTML = renderSkeletonRows(9, 4);

        const qs = new URLSearchParams();
        if (state.batchStatusFilter) qs.set('status', state.batchStatusFilter);
        qs.set('page', String(state.batchPage));
        qs.set('size', '20');

        try {
            const res = await global.apiFetch('/api/shop/cod/settlements?' + qs.toString());
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const page = await res.json();
            state.batchesLoaded = true;

            const total = page.totalElements || 0;
            if (!state.batchStatusFilter) {
                document.getElementById('cod-tab-batch-count').textContent = String(total);
            }
            document.getElementById('cod-batches-summary-count').textContent = total + ' phiên đối soát';
            document.getElementById('cod-batches-range').textContent = 'Hiển thị ' + (page.content ? page.content.length : 0) + ' / ' + total + ' phiên đối soát';

            if (!page.content || !page.content.length) {
                const resetBtn = state.batchStatusFilter
                    ? '<button type="button" id="batches-reset-filter-btn" class="le-shop-btn le-shop-btn-outline">Xem tất cả phiên</button>'
                    : '';
                const emptyTitle = state.batchStatusFilter
                    ? 'Không có phiên đối soát ở trạng thái đã chọn'
                    : 'Chưa có phiên đối soát COD nào';
                const emptyDesc = state.batchStatusFilter
                    ? 'Thử chuyển sang bộ lọc "Tất cả" để xem toàn bộ lịch sử đối soát.'
                    : 'Hệ thống sẽ hiển thị lịch sử từng phiên đối soát, các khoản cấn trừ và số tiền thực nhận ngay khi có phiên được tạo.';
                tbody.innerHTML = renderTableEmptyRow(9, 'receipt-text', emptyTitle, emptyDesc, resetBtn);
                renderPager('cod-batches-pager', page, function () {});
                const resetEl = document.getElementById('batches-reset-filter-btn');
                if (resetEl) {
                    resetEl.addEventListener('click', function () {
                        setBatchStatusFilter('');
                    });
                }
                common.renderLucide();
                return;
            }

            tbody.innerHTML = page.content.map(function (b) {
                const net = Number(b.netPayoutAmount || 0);
                let netHtml;
                if (net > 0) {
                    netHtml = '<span class="fw-bold" style="color:var(--le-on-success-container);">' + common.formatVnd(net) + '</span>';
                } else if (net < 0) {
                    netHtml = '<div><p class="fw-bold mb-1" style="color:var(--le-primary-hover);">−' + common.formatVnd(Math.abs(net)) + '</p><span class="le-shop-badge le-badge-danger">Chuyển công nợ</span></div>';
                } else {
                    netHtml = '<span class="fw-bold" style="color:var(--le-on-surface);">0 đ</span>';
                }

                const shipDed = Number(b.totalShippingFeeDeducted || 0);
                const retDed = Number(b.totalReturnFeeDeducted || 0);
                const prevDebt = Number(b.previousDebtDeducted || 0);

                return '<tr>'
                    + '<td class="text-nowrap"><button type="button" data-open-batch="' + common.escapeHtml(b.id) + '" class="btn btn-link p-0 fw-bold text-decoration-none le-tabular" style="color:var(--le-on-surface);font-size:13px;">' + common.escapeHtml(b.code) + '</button></td>'
                    + '<td class="text-nowrap" style="color:var(--le-ink-nav);">'
                    +   '<div>' + common.escapeHtml(common.formatDateTime(b.createdAt)) + '</div>'
                    +   (b.paidAt ? '<div style="font-size:11px;color:var(--le-muted);">Tất toán: ' + common.escapeHtml(common.formatShortDateTime(b.paidAt)) + '</div>' : '')
                    + '</td>'
                    + '<td class="text-end text-nowrap fw-semibold">' + common.formatVnd(b.totalCodCollected || 0) + '</td>'
                    + '<td class="text-end text-nowrap" style="color:var(--le-ink-nav);">' + (shipDed > 0 ? '−' + common.formatVnd(shipDed) : '0 đ') + '</td>'
                    + '<td class="text-end text-nowrap" style="color:var(--le-ink-nav);">' + (retDed > 0 ? '−' + common.formatVnd(retDed) : '0 đ') + '</td>'
                    + '<td class="text-end text-nowrap" style="color:var(--le-ink-nav);">' + (prevDebt > 0 ? '−' + common.formatVnd(prevDebt) : '0 đ') + '</td>'
                    + '<td class="text-end text-nowrap">' + netHtml + '</td>'
                    + '<td class="text-nowrap">' + common.renderSettlementStatusBadge(b.status) + '</td>'
                    + '<td class="text-end text-nowrap">'
                    +   '<button type="button" data-open-batch="' + common.escapeHtml(b.id) + '" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 10px;">Xem chi tiết</button>'
                    + '</td>'
                    + '</tr>';
            }).join('');

            tbody.querySelectorAll('[data-open-batch]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    openBatchDrawer(btn.getAttribute('data-open-batch'));
                });
            });

            renderPager('cod-batches-pager', page, function (nextP) {
                state.batchPage = nextP;
                loadBatchesTable();
            });
            common.renderLucide();
        } catch (_) {
            errorEl.hidden = false;
            document.getElementById('cod-batches-error-msg').textContent = 'Không thể tải danh sách phiên đối soát. Vui lòng thử lại.';
            tbody.innerHTML = renderTableEmptyRow(9, 'alert-circle', 'Tải dữ liệu thất bại', 'Đã xảy ra lỗi khi kết nối máy chủ.', '');
            common.renderLucide();
        }
    }

    function formatLedgerReference(tx) {
        const parts = [];
        if (tx.settlementBatchId) {
            parts.push('<button type="button" data-open-batch="' + common.escapeHtml(tx.settlementBatchId) + '" class="le-shop-btn le-shop-btn-outline" style="min-height:28px;padding:2px 8px;font-size:11px;">Xem phiên đối soát</button>');
        } else if (tx.shiftHandoverId) {
            parts.push('<span class="le-shop-badge le-badge-teal">Phiếu nộp quỹ</span>');
        }
        if (tx.reason) {
            parts.push('<span style="font-size:12px;color:var(--le-ink-nav);">' + common.escapeHtml(tx.reason) + '</span>');
        }
        if (!parts.length) {
            return '<span style="color:var(--le-muted);">—</span>';
        }
        return '<div class="d-flex flex-wrap align-items-center gap-2">' + parts.join('') + '</div>';
    }

    async function loadLedgerTable() {
        const tbody = document.getElementById('cod-ledger-tbody');
        const errorEl = document.getElementById('cod-ledger-error');
        errorEl.hidden = true;
        tbody.innerHTML = renderSkeletonRows(7, 5);

        const trackingRaw = document.getElementById('ledger-tracking-input').value.trim().toUpperCase();
        const txType = document.getElementById('ledger-tx-type').value;
        const fromDate = document.getElementById('ledger-from-date').value;
        const toDate = document.getElementById('ledger-to-date').value;
        const hasFilters = Boolean(trackingRaw || txType || fromDate || toDate);

        try {
            const qs = new URLSearchParams();
            if (trackingRaw) {
                const shipRes = await global.apiFetch('/api/shop/shipments/code/' + encodeURIComponent(trackingRaw));
                if (shipRes.status === 404) {
                    state.ledgerLoaded = true;
                    document.getElementById('cod-ledger-range').textContent = '0 giao dịch';
                    renderPager('cod-ledger-pager', { totalPages: 0 }, function () {});
                    tbody.innerHTML = renderTableEmptyRow(
                        7,
                        'search-x',
                        'Không tìm thấy vận đơn ' + trackingRaw,
                        'Vui lòng kiểm tra lại đúng mã vận đơn của Shop hoặc xóa bộ lọc để xem toàn bộ sổ giao dịch.',
                        '<button type="button" id="ledger-empty-reset-btn" class="le-shop-btn le-shop-btn-outline">Xóa bộ lọc</button>'
                    );
                    const emptyBtn = document.getElementById('ledger-empty-reset-btn');
                    if (emptyBtn) emptyBtn.addEventListener('click', resetLedgerFilters);
                    common.renderLucide();
                    return;
                }
                if (!shipRes.ok) throw new Error('HTTP ' + shipRes.status);
                const detail = await shipRes.json();
                if (!detail || !detail.shipment || !detail.shipment.id) {
                    throw new Error('SHIPMENT_INVALID');
                }
                qs.set('shipmentId', detail.shipment.id);
            }

            if (txType) qs.set('txType', txType);
            if (fromDate) qs.set('fromDate', fromDate);
            if (toDate) qs.set('toDate', toDate);
            qs.set('page', String(state.ledgerPage));
            qs.set('size', '20');

            const res = await global.apiFetch('/api/shop/cod/ledger?' + qs.toString());
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const page = await res.json();
            state.ledgerLoaded = true;

            const total = page.totalElements || 0;
            document.getElementById('cod-ledger-range').textContent = 'Tổng ' + total + ' giao dịch';

            if (!page.content || !page.content.length) {
                const btnHtml = hasFilters
                    ? '<button type="button" id="ledger-empty-reset-btn" class="le-shop-btn le-shop-btn-outline">Đặt lại bộ lọc</button>'
                    : '';
                tbody.innerHTML = renderTableEmptyRow(
                    7,
                    'book-open',
                    hasFilters ? 'Không tìm thấy giao dịch phù hợp' : 'Chưa phát sinh giao dịch COD nào',
                    hasFilters
                        ? 'Thử mở rộng khoảng ngày hoặc đặt lại bộ lọc để xem các giao dịch khác.'
                        : 'Các giao dịch thu hộ, nộp quỹ bưu cục và thanh toán cho Shop sẽ được tự động ghi nhận tại đây.',
                    btnHtml
                );
                const emptyBtn = document.getElementById('ledger-empty-reset-btn');
                if (emptyBtn) emptyBtn.addEventListener('click', resetLedgerFilters);
                renderPager('cod-ledger-pager', page, function () {});
                common.renderLucide();
                return;
            }

            tbody.innerHTML = page.content.map(function (tx) {
                const txLabel = common.COD_TX_TYPE_LABELS[tx.txType] || 'Giao dịch COD';
                const badgeCls = (common.COD_TX_TYPE_BADGE_CLS && common.COD_TX_TYPE_BADGE_CLS[tx.txType]) || 'le-badge-neutral';
                const dirLabel = (tx.direction && common.COD_DIRECTION_LABELS && common.COD_DIRECTION_LABELS[tx.direction])
                    ? ' · ' + common.COD_DIRECTION_LABELS[tx.direction]
                    : '';
                const codeShort = shortTxCode(tx.id);

                const subMoneyParts = [];
                if (Number(tx.goodsCodAmount || 0) !== Number(tx.amount || 0)) {
                    subMoneyParts.push('Tiền hàng: ' + common.formatVnd(tx.goodsCodAmount || 0));
                }
                if (Number(tx.shippingFeeCollected || 0) > 0) {
                    subMoneyParts.push('Cước thu hộ: ' + common.formatVnd(tx.shippingFeeCollected));
                }
                const subMoneyHtml = subMoneyParts.length
                    ? '<div style="font-size:11px;color:var(--le-muted);">' + common.escapeHtml(subMoneyParts.join(' · ')) + '</div>'
                    : '';

                return '<tr>'
                    + '<td class="text-nowrap">'
                    +   '<div class="d-inline-flex align-items-center gap-1">'
                    +     '<span class="fw-semibold" style="color:var(--le-on-surface);" title="' + common.escapeHtml(tx.id) + '">' + common.escapeHtml(codeShort) + '</span>'
                    +     '<button type="button" data-copy-tx="' + common.escapeHtml(tx.id) + '" class="le-shop-icon-btn" style="width:24px;height:24px;" title="Sao chép mã giao dịch" aria-label="Sao chép mã giao dịch">'
                    +       '<i data-lucide="copy" style="width:12px;height:12px;" aria-hidden="true"></i>'
                    +     '</button>'
                    +   '</div>'
                    + '</td>'
                    + '<td class="text-nowrap fw-semibold">'
                    +   '<a href="/shop/shipments/' + encodeURIComponent(tx.trackingCode) + '" class="text-decoration-none" style="color:var(--le-primary-hover);">'
                    +     common.escapeHtml(tx.trackingCode)
                    +   '</a>'
                    + '</td>'
                    + '<td class="text-nowrap">'
                    +   '<span class="le-shop-badge ' + badgeCls + '">' + common.escapeHtml(txLabel + dirLabel) + '</span>'
                    + '</td>'
                    + '<td class="text-end text-nowrap">'
                    +   '<div class="fw-bold" style="color:var(--le-on-surface);">' + common.formatVnd(tx.amount || 0) + '</div>'
                    +   subMoneyHtml
                    + '</td>'
                    + '<td class="text-nowrap" style="color:var(--le-ink-nav);">' + common.escapeHtml(common.formatDateTime(tx.createdAt)) + '</td>'
                    + '<td class="text-nowrap"><span class="le-shop-badge le-badge-neutral">Đã ghi nhận</span></td>'
                    + '<td>' + formatLedgerReference(tx) + '</td>'
                    + '</tr>';
            }).join('');

            tbody.querySelectorAll('[data-copy-tx]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    common.copyText(btn.getAttribute('data-copy-tx'), 'Đã sao chép mã giao dịch');
                });
            });
            tbody.querySelectorAll('[data-open-batch]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    openBatchDrawer(btn.getAttribute('data-open-batch'));
                });
            });

            renderPager('cod-ledger-pager', page, function (nextP) {
                state.ledgerPage = nextP;
                loadLedgerTable();
            });
            common.renderLucide();
        } catch (_) {
            errorEl.hidden = false;
            document.getElementById('cod-ledger-error-msg').textContent = 'Không thể tải sổ giao dịch COD. Vui lòng thử lại.';
            tbody.innerHTML = renderTableEmptyRow(7, 'alert-circle', 'Tải dữ liệu thất bại', 'Đã xảy ra lỗi khi truy vấn sổ giao dịch.', '');
            common.renderLucide();
        }
    }

    function resetLedgerFilters() {
        document.getElementById('ledger-tracking-input').value = '';
        document.getElementById('ledger-tx-type').value = '';
        document.getElementById('ledger-from-date').value = '';
        document.getElementById('ledger-to-date').value = '';
        state.ledgerPage = 0;
        loadLedgerTable();
    }

    async function openStepPanel(stepNum, forceOpen) {
        const panel = document.getElementById('cod-step-panel');
        const titleEl = document.getElementById('cod-step-panel-title');
        const badgeEl = document.getElementById('cod-step-panel-badge');
        const bodyEl = document.getElementById('cod-step-panel-body');

        if (!forceOpen && state.activeStep === stepNum && !panel.hidden) {
            closeStepPanel();
            return;
        }

        state.activeStep = stepNum;
        document.querySelectorAll('[data-flow-step]').forEach(function (btn) {
            const isAct = Number(btn.getAttribute('data-flow-step')) === stepNum;
            btn.classList.toggle('is-active', isAct);
            btn.setAttribute('aria-expanded', isAct ? 'true' : 'false');
        });

        panel.hidden = false;
        bodyEl.innerHTML = '<div class="le-cod-skeleton w-100" style="height:120px;"></div>';

        const s = state.summaryData || {};

        if (stepNum === 1) {
            titleEl.textContent = 'Bước 1 · Shipper thu tiền hộ từ người nhận';
            badgeEl.className = 'le-shop-badge le-badge-warning le-tabular';
            badgeEl.textContent = 'Đang giữ: ' + common.formatVnd(s.pendingRemittanceGoodsCod || 0);

            try {
                const res = await global.apiFetch('/api/shop/cod/ledger?txType=COLLECTED_FROM_RECEIVER&page=0&size=8');
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const page = await res.json();
                const txs = page.content || [];

                const gapNote = '<div class="le-cod-info-note">'
                    + '<i data-lucide="info" style="width:15px;height:15px;flex-shrink:0;margin-top:2px;" aria-hidden="true"></i>'
                    + '<span>Danh sách các giao dịch <strong>Shipper đã thu tiền hộ</strong> mới nhất được ghi nhận trong sổ cái COD. Khi Shipper mở phiên nộp quỹ và Kế toán xác nhận, khoản tiền sẽ chuyển sang Bước 2.</span>'
                    + '</div>';

                const tableHtml = txs.length
                    ? '<div class="table-responsive"><table class="le-shop-table le-tabular"><thead><tr>'
                      + '<th>Mã vận đơn</th><th>Thời gian thu tiền</th><th class="text-end">Tiền hàng COD</th><th class="text-end">Tổng tiền Shipper thu</th>'
                      + '</tr></thead><tbody>'
                      + txs.map(function (tx) {
                          return '<tr>'
                              + '<td class="fw-semibold"><a href="/shop/shipments/' + encodeURIComponent(tx.trackingCode) + '" class="text-decoration-none" style="color:var(--le-primary-hover);">' + common.escapeHtml(tx.trackingCode) + '</a></td>'
                              + '<td style="color:var(--le-ink-nav);">' + common.escapeHtml(common.formatDateTime(tx.createdAt)) + '</td>'
                              + '<td class="text-end fw-semibold">' + common.formatVnd(tx.goodsCodAmount || 0) + '</td>'
                              + '<td class="text-end">' + common.formatVnd(tx.amount || 0) + '</td>'
                              + '</tr>';
                      }).join('')
                      + '</tbody></table></div>'
                    : '<p class="mb-0 text-center py-3" style="font-size:13px;color:var(--le-muted);">Chưa ghi nhận giao dịch Shipper thu tiền hộ nào.</p>';

                bodyEl.innerHTML = gapNote + tableHtml
                    + '<div class="d-flex justify-content-end"><button type="button" id="step-goto-ledger-1" class="le-shop-btn le-shop-btn-outline">Xem toàn bộ giao dịch thu hộ →</button></div>';
                document.getElementById('step-goto-ledger-1').addEventListener('click', function () {
                    document.getElementById('ledger-tx-type').value = 'COLLECTED_FROM_RECEIVER';
                    state.ledgerPage = 0;
                    switchTab('ledger', true);
                });
            } catch (_) {
                bodyEl.innerHTML = '<div class="le-cod-error-box"><span>Không tải được danh sách giao dịch thu hộ.</span></div>';
            }
        } else if (stepNum === 2) {
            titleEl.textContent = 'Bước 2 · Bưu cục đã xác nhận nhận quỹ từ Shipper';
            badgeEl.className = 'le-shop-badge le-badge-teal le-tabular';
            badgeEl.textContent = 'Đã nhận quỹ: ' + common.formatVnd(s.totalGoodsCodRemitted || 0);

            try {
                const res = await global.apiFetch('/api/shop/cod/ledger?txType=REMITTED_TO_HUB&page=0&size=8');
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const page = await res.json();
                const txs = page.content || [];

                const tableHtml = txs.length
                    ? '<div class="table-responsive"><table class="le-shop-table le-tabular"><thead><tr>'
                      + '<th>Mã vận đơn</th><th>Thời gian bưu cục xác nhận</th><th class="text-end">Tiền hàng COD</th><th>Trạng thái</th>'
                      + '</tr></thead><tbody>'
                      + txs.map(function (tx) {
                          return '<tr>'
                              + '<td class="fw-semibold"><a href="/shop/shipments/' + encodeURIComponent(tx.trackingCode) + '" class="text-decoration-none" style="color:var(--le-primary-hover);">' + common.escapeHtml(tx.trackingCode) + '</a></td>'
                              + '<td style="color:var(--le-ink-nav);">' + common.escapeHtml(common.formatDateTime(tx.createdAt)) + '</td>'
                              + '<td class="text-end fw-semibold">' + common.formatVnd(tx.goodsCodAmount || 0) + '</td>'
                              + '<td><span class="le-shop-badge le-badge-teal">Bưu cục đã nhận quỹ</span></td>'
                              + '</tr>';
                      }).join('')
                      + '</tbody></table></div>'
                    : '<p class="mb-0 text-center py-3" style="font-size:13px;color:var(--le-muted);">Chưa có giao dịch bưu cục xác nhận nhận quỹ nào.</p>';

                bodyEl.innerHTML = tableHtml
                    + '<div class="d-flex justify-content-end"><button type="button" id="step-goto-ledger-2" class="le-shop-btn le-shop-btn-outline">Xem toàn bộ giao dịch nộp quỹ →</button></div>';
                document.getElementById('step-goto-ledger-2').addEventListener('click', function () {
                    document.getElementById('ledger-tx-type').value = 'REMITTED_TO_HUB';
                    state.ledgerPage = 0;
                    switchTab('ledger', true);
                });
            } catch (_) {
                bodyEl.innerHTML = '<div class="le-cod-error-box"><span>Không tải được dữ liệu bưu cục tiếp nhận.</span></div>';
            }
        } else if (stepNum === 3) {
            titleEl.textContent = 'Bước 3 · Chờ đối soát & thanh toán cho Shop';
            badgeEl.className = 'le-shop-badge le-badge-info le-tabular';
            badgeEl.textContent = 'Chờ thanh toán: ' + common.formatVnd(s.awaitingSettlementGoodsCod || 0);

            const openBatches = state.recentBatches.filter(function (b) {
                return b.status === 'DRAFT' || b.status === 'CONFIRMED';
            });

            const gapNote = '<div class="le-cod-info-note">'
                + '<i data-lucide="info" style="width:15px;height:15px;flex-shrink:0;margin-top:2px;" aria-hidden="true"></i>'
                + '<span>Tổng số tiền chờ thanh toán hiện là <strong>' + common.escapeHtml(common.formatVnd(s.awaitingSettlementGoodsCod || 0)) + '</strong> (bao gồm các đơn đã nộp quỹ về bưu cục và đang đợi chốt phiên thanh toán). Bên dưới là các phiên đối soát đang xử lý nếu có.</span>'
                + '</div>';

            const batchListHtml = openBatches.length
                ? '<div class="table-responsive"><table class="le-shop-table le-tabular"><thead><tr>'
                  + '<th>Mã phiên</th><th>Ngày tạo</th><th class="text-end">Tổng COD hàng</th><th class="text-end">Thực nhận dự kiến</th><th>Trạng thái</th><th class="text-end">Thao tác</th>'
                  + '</tr></thead><tbody>'
                  + openBatches.map(function (b) {
                      return '<tr>'
                          + '<td class="fw-bold">' + common.escapeHtml(b.code) + '</td>'
                          + '<td style="color:var(--le-ink-nav);">' + common.escapeHtml(common.formatDateTime(b.createdAt)) + '</td>'
                          + '<td class="text-end fw-semibold">' + common.formatVnd(b.totalCodCollected || 0) + '</td>'
                          + '<td class="text-end fw-bold">' + common.formatVnd(b.netPayoutAmount || 0) + '</td>'
                          + '<td>' + common.renderSettlementStatusBadge(b.status) + '</td>'
                          + '<td class="text-end"><button type="button" data-open-batch="' + common.escapeHtml(b.id) + '" class="le-shop-btn le-shop-btn-outline" style="min-height:30px;padding:4px 10px;">Xem bảng kê</button></td>'
                          + '</tr>';
                  }).join('')
                  + '</tbody></table></div>'
                : '<p class="mb-0 text-center py-2" style="font-size:13px;color:var(--le-muted);">Hiện chưa có phiên đối soát nháp hoặc chờ thanh toán nào được tạo.</p>';

            bodyEl.innerHTML = gapNote + batchListHtml
                + '<div class="d-flex justify-content-end gap-2">'
                +   '<button type="button" id="step-goto-ledger-3" class="le-shop-btn le-shop-btn-outline">Xem giao dịch đã nộp quỹ</button>'
                +   '<button type="button" id="step-goto-settlements-3" class="le-shop-btn le-shop-btn-dark">Mở Lịch sử thanh toán →</button>'
                + '</div>';

            bodyEl.querySelectorAll('[data-open-batch]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    openBatchDrawer(btn.getAttribute('data-open-batch'));
                });
            });
            document.getElementById('step-goto-ledger-3').addEventListener('click', function () {
                document.getElementById('ledger-tx-type').value = 'REMITTED_TO_HUB';
                state.ledgerPage = 0;
                switchTab('ledger', true);
            });
            document.getElementById('step-goto-settlements-3').addEventListener('click', function () {
                switchTab('settlements');
            });
        } else if (stepNum === 4) {
            titleEl.textContent = 'Bước 4 · Các phiên đã hoàn tất thanh toán';
            badgeEl.className = 'le-shop-badge le-badge-success le-tabular';
            badgeEl.textContent = 'Đã thanh toán: ' + common.formatVnd(s.totalGoodsCodSettled || 0);

            try {
                const res = await global.apiFetch('/api/shop/cod/settlements?status=PAID&page=0&size=5');
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const page = await res.json();
                const paidBatches = page.content || [];

                const tableHtml = paidBatches.length
                    ? '<div class="table-responsive"><table class="le-shop-table le-tabular"><thead><tr>'
                      + '<th>Mã phiên</th><th>Ngày thanh toán</th><th class="text-end">Tổng COD hàng</th><th class="text-end">Thực nhận</th><th class="text-end">Thao tác</th>'
                      + '</tr></thead><tbody>'
                      + paidBatches.map(function (b) {
                          return '<tr>'
                              + '<td class="fw-bold">' + common.escapeHtml(b.code) + '</td>'
                              + '<td style="color:var(--le-ink-nav);">' + common.escapeHtml(common.formatDateTime(b.paidAt || b.createdAt)) + '</td>'
                              + '<td class="text-end">' + common.formatVnd(b.totalCodCollected || 0) + '</td>'
                              + '<td class="text-end fw-bold" style="color:var(--le-on-success-container);">' + common.formatVnd(b.netPayoutAmount || 0) + '</td>'
                              + '<td class="text-end"><button type="button" data-open-batch="' + common.escapeHtml(b.id) + '" class="le-shop-btn le-shop-btn-outline" style="min-height:30px;padding:4px 10px;">Xem chi tiết</button></td>'
                              + '</tr>';
                      }).join('')
                      + '</tbody></table></div>'
                    : '<p class="mb-0 text-center py-3" style="font-size:13px;color:var(--le-muted);">Chưa có phiên đối soát nào ở trạng thái Đã thanh toán.</p>';

                bodyEl.innerHTML = tableHtml
                    + '<div class="d-flex justify-content-end"><button type="button" id="step-goto-paid-4" class="le-shop-btn le-shop-btn-dark">Xem tất cả phiên đã thanh toán →</button></div>';

                bodyEl.querySelectorAll('[data-open-batch]').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        openBatchDrawer(btn.getAttribute('data-open-batch'));
                    });
                });
                document.getElementById('step-goto-paid-4').addEventListener('click', function () {
                    setBatchStatusFilter('PAID', true);
                    switchTab('settlements', true);
                });
            } catch (_) {
                bodyEl.innerHTML = '<div class="le-cod-error-box"><span>Không tải được danh sách phiên đã thanh toán.</span></div>';
            }
        }

        common.renderLucide();
    }

    function closeStepPanel() {
        state.activeStep = null;
        document.getElementById('cod-step-panel').hidden = true;
        document.querySelectorAll('[data-flow-step]').forEach(function (btn) {
            btn.classList.remove('is-active');
            btn.setAttribute('aria-expanded', 'false');
        });
    }

    async function openBatchDrawer(batchId) {
        const drawer = document.getElementById('cod-batch-drawer');
        const codeEl = document.getElementById('drawer-batch-code');
        const statusEl = document.getElementById('drawer-batch-status');
        const metaEl = document.getElementById('drawer-batch-meta');
        const fullLink = document.getElementById('drawer-batch-full-link');
        const bodyEl = document.getElementById('drawer-batch-body');

        drawer.hidden = false;
        codeEl.textContent = 'Đang tải phiên đối soát...';
        statusEl.innerHTML = '';
        metaEl.textContent = '—';
        fullLink.setAttribute('href', '/shop/cod/' + encodeURIComponent(batchId));
        bodyEl.innerHTML = '<div class="le-cod-skeleton w-100" style="height:180px;"></div>'
            + '<div class="le-cod-skeleton w-100" style="height:220px;"></div>';
        common.renderLucide();

        try {
            const res = await global.apiFetch('/api/shop/cod/settlements/' + encodeURIComponent(batchId));
            if (!res.ok) {
                const err = await common.parseApiError(res);
                throw new Error(err.message || ('HTTP ' + res.status));
            }
            const b = await res.json();

            codeEl.textContent = b.code;
            statusEl.innerHTML = common.renderSettlementStatusBadge(b.status);
            metaEl.textContent = b.paidAt
                ? ('Tạo: ' + common.formatShortDateTime(b.createdAt) + ' · Thanh toán: ' + common.formatDateTime(b.paidAt))
                : ('Tạo lúc: ' + common.formatDateTime(b.createdAt));

            const shipDed = Number(b.totalShippingFeeDeducted || 0);
            const retDed = Number(b.totalReturnFeeDeducted || 0);
            const prevDebt = Number(b.previousDebtDeducted || 0);
            const net = Number(b.netPayoutAmount || 0);
            const netColor = net > 0 ? 'var(--le-on-success-container)' : (net < 0 ? 'var(--le-primary-hover)' : 'var(--le-on-surface)');
            const netText = (net < 0 ? '−' : '') + common.formatVnd(Math.abs(net));
            const bankLine = formatBankLine(state.profileData) || 'Chưa cập nhật tài khoản ngân hàng';

            const breakdownCard = '<section class="le-shop-card p-4 d-flex flex-column gap-3">'
                + '<h3 class="mb-0 fw-bold" style="font-size:14px;color:var(--le-on-surface);">Chi tiết khấu trừ &amp; Thực nhận</h3>'
                + '<div class="le-cod-breakdown-list le-tabular">'
                +   '<div class="le-cod-breakdown-row"><span>Tổng tiền hàng COD</span><strong>' + common.formatVnd(b.totalCodCollected || 0) + '</strong></div>'
                +   '<div class="le-cod-breakdown-row"><span style="color:var(--le-ink-nav);">Cước vận chuyển bị khấu trừ</span><span>' + (shipDed > 0 ? '−' + common.formatVnd(shipDed) : '0 đ') + '</span></div>'
                +   '<div class="le-cod-breakdown-row"><span style="color:var(--le-ink-nav);">Phí hoàn hàng</span><span>' + (retDed > 0 ? '−' + common.formatVnd(retDed) : '0 đ') + '</span></div>'
                +   '<div class="le-cod-breakdown-row"><span style="color:var(--le-ink-nav);">Nợ kỳ trước được khấu trừ</span><span>' + (prevDebt > 0 ? '−' + common.formatVnd(prevDebt) : '0 đ') + '</span></div>'
                +   '<div class="le-cod-breakdown-row pt-3"><span class="fw-bold" style="font-size:14px;color:var(--le-on-surface);">Số tiền thực nhận</span><strong style="font-size:22px;color:' + netColor + ';">' + netText + '</strong></div>'
                + '</div>'
                + '<div class="le-cod-info-note">'
                +   '<i data-lucide="landmark" style="width:15px;height:15px;flex-shrink:0;margin-top:2px;" aria-hidden="true"></i>'
                +   '<div class="d-flex flex-column gap-1">'
                +     '<span><strong>Tài khoản nhận:</strong> ' + common.escapeHtml(bankLine) + '</span>'
                +     '<span>Trạng thái <em>Đã thanh toán</em> xác nhận phiên đối soát hoàn tất trên hệ thống; tiền về tài khoản phụ thuộc vào xác nhận chuyển khoản của ngân hàng.</span>'
                +   '</div>'
                + '</div>'
                + '</section>';

            const items = b.items || [];
            const itemsSection = '<section class="le-shop-card">'
                + '<div class="px-4 py-3 border-bottom d-flex align-items-center justify-content-between" style="border-color:var(--le-outline) !important;">'
                +   '<h3 class="mb-0 fw-bold" style="font-size:14px;color:var(--le-on-surface);">Bảng kê vận đơn trong phiên</h3>'
                +   '<span class="le-shop-badge le-badge-neutral le-tabular">' + items.length + ' đơn hàng</span>'
                + '</div>'
                + (items.length
                    ? '<div class="table-responsive"><table class="le-shop-table le-tabular"><thead><tr>'
                      + '<th>Mã vận đơn</th><th>Trạng thái đơn</th><th>Bên trả phí</th><th class="text-end">COD hàng</th><th class="text-end">Cước trừ</th><th class="text-end">Phí hoàn</th><th class="text-end">Tác động</th>'
                      + '</tr></thead><tbody>'
                      + items.map(function (it) {
                          const cod = Number(it.codAmount || 0);
                          const sd = Number(it.shippingFeeDeducted || 0);
                          const rd = Number(it.returnFeeDeducted || 0);
                          const impact = cod - sd - rd;
                          const payer = it.feePayer === 'RECEIVER' ? 'Người nhận trả' : 'Shop trả';
                          return '<tr>'
                              + '<td class="fw-semibold text-nowrap"><a href="/shop/shipments/' + encodeURIComponent(it.trackingCode) + '" class="text-decoration-none" style="color:var(--le-primary-hover);">' + common.escapeHtml(it.trackingCode) + '</a></td>'
                              + '<td class="text-nowrap">' + common.renderStatusBadge(it.shipmentStatus) + '</td>'
                              + '<td class="text-nowrap">' + common.escapeHtml(payer) + '</td>'
                              + '<td class="text-end text-nowrap">' + common.formatVnd(cod) + '</td>'
                              + '<td class="text-end text-nowrap">' + (sd > 0 ? '−' + common.formatVnd(sd) : '0 đ') + '</td>'
                              + '<td class="text-end text-nowrap">' + (rd > 0 ? '−' + common.formatVnd(rd) : '0 đ') + '</td>'
                              + '<td class="text-end text-nowrap fw-bold" style="color:' + (impact >= 0 ? 'var(--le-on-success-container)' : 'var(--le-primary-hover)') + ';">'
                              +   (impact >= 0 ? '+' : '−') + common.formatVnd(Math.abs(impact))
                              + '</td>'
                              + '</tr>';
                      }).join('')
                      + '</tbody></table></div>'
                    : '<div class="p-4 text-center" style="font-size:13px;color:var(--le-muted);">Phiên đối soát này chưa có vận đơn nào.</div>')
                + '</section>';

            bodyEl.innerHTML = breakdownCard + itemsSection;
            common.renderLucide();
        } catch (err) {
            bodyEl.innerHTML = '<div class="le-cod-error-box">'
                + '<span>' + common.escapeHtml(err && err.message ? err.message : 'Không tải được chi tiết phiên đối soát.') + '</span>'
                + '<button type="button" id="drawer-retry-btn" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;">Thử lại</button>'
                + '</div>';
            const retry = document.getElementById('drawer-retry-btn');
            if (retry) retry.addEventListener('click', function () { openBatchDrawer(batchId); });
            common.renderLucide();
        }
    }

    function closeBatchDrawer() {
        document.getElementById('cod-batch-drawer').hidden = true;
    }

    function setBatchStatusFilter(status, skipReload) {
        state.batchStatusFilter = status || '';
        state.batchPage = 0;
        document.querySelectorAll('[data-batch-status]').forEach(function (pill) {
            pill.classList.toggle('is-active', (pill.getAttribute('data-batch-status') || '') === state.batchStatusFilter);
        });
        if (!skipReload) {
            loadBatchesTable();
        }
    }

    function switchTab(tab, forceReload) {
        const normalized = (tab === 'settlements' || tab === 'ledger') ? tab : 'overview';
        state.activeTab = normalized;

        document.querySelectorAll('[data-cod-tab]').forEach(function (btn) {
            const isAct = btn.getAttribute('data-cod-tab') === normalized;
            btn.classList.toggle('is-active', isAct);
            btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });

        document.getElementById('cod-panel-overview').hidden = normalized !== 'overview';
        document.getElementById('cod-panel-settlements').hidden = normalized !== 'settlements';
        document.getElementById('cod-panel-ledger').hidden = normalized !== 'ledger';

        try {
            const url = new URL(window.location.href);
            if (normalized === 'overview') {
                url.searchParams.delete('tab');
            } else {
                url.searchParams.set('tab', normalized);
            }
            window.history.replaceState({}, '', url.toString());
        } catch (_) {
            // Ignore URL sync failure on restricted origins
        }

        if (normalized === 'settlements' && (!state.batchesLoaded || forceReload)) {
            loadBatchesTable();
        } else if (normalized === 'ledger' && (!state.ledgerLoaded || forceReload)) {
            loadLedgerTable();
        }
    }

    function resolveInitialTab() {
        try {
            const queryTab = new URLSearchParams(window.location.search).get('tab');
            if (queryTab === 'settlements' || queryTab === 'ledger' || queryTab === 'overview') {
                return queryTab;
            }
        } catch (_) {
            // Fallback to server attribute
        }
        const mainEl = document.getElementById('main-content');
        const serverTab = mainEl ? mainEl.getAttribute('data-initial-cod-tab') : '';
        if (serverTab === 'ledger') return 'ledger';
        return 'overview';
    }

    document.addEventListener('DOMContentLoaded', function () {
        // Tab triggers
        document.querySelectorAll('[data-cod-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchTab(btn.getAttribute('data-cod-tab'));
            });
        });

        // Overview refresh & retries
        document.getElementById('cod-refresh-btn').addEventListener('click', async function () {
            const btn = this;
            btn.disabled = true;
            await Promise.all([loadSummaryAndBank(), loadOverviewBatches()]);
            if (state.activeTab === 'settlements') await loadBatchesTable();
            if (state.activeTab === 'ledger') await loadLedgerTable();
            if (state.activeStep && !document.getElementById('cod-step-panel').hidden) {
                await openStepPanel(state.activeStep, true);
            }
            btn.disabled = false;
            common.showToast('Đã cập nhật dữ liệu COD');
        });
        document.getElementById('cod-summary-retry-btn').addEventListener('click', loadSummaryAndBank);
        document.getElementById('cod-payout-retry-btn').addEventListener('click', loadOverviewBatches);
        document.getElementById('cod-batches-retry-btn').addEventListener('click', loadBatchesTable);
        document.getElementById('cod-ledger-retry-btn').addEventListener('click', loadLedgerTable);

        // Payout switcher & CTA
        document.getElementById('cod-payout-batch-select').addEventListener('change', function () {
            state.selectedPayoutBatchId = this.value;
            renderOverviewPayoutSection();
        });
        document.getElementById('cod-go-settlements-btn').addEventListener('click', function () {
            switchTab('settlements');
        });

        // Flow stepper & KPI deep-links
        document.querySelectorAll('[data-flow-step]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openStepPanel(Number(btn.getAttribute('data-flow-step')));
            });
        });
        document.querySelectorAll('[data-open-step]').forEach(function (card) {
            card.addEventListener('click', function () {
                const step = Number(card.getAttribute('data-open-step'));
                openStepPanel(step, true);
                const panel = document.getElementById('cod-step-panel');
                if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            });
        });
        document.getElementById('cod-step-panel-close').addEventListener('click', closeStepPanel);

        // Tab 2 status pills
        document.querySelectorAll('[data-batch-status]').forEach(function (pill) {
            pill.addEventListener('click', function () {
                setBatchStatusFilter(pill.getAttribute('data-batch-status'));
            });
        });

        // Tab 3 filter form
        document.getElementById('cod-ledger-filter').addEventListener('submit', function (e) {
            e.preventDefault();
            state.ledgerPage = 0;
            loadLedgerTable();
        });
        document.getElementById('ledger-reset-btn').addEventListener('click', resetLedgerFilters);
        document.getElementById('ledger-export-csv-btn')?.addEventListener('click', function () {
            const qs = new URLSearchParams();
            const txType = document.getElementById('ledger-tx-type')?.value || '';
            const fromDate = document.getElementById('ledger-from-date')?.value || '';
            const toDate = document.getElementById('ledger-to-date')?.value || '';
            if (txType) qs.set('txType', txType);
            if (fromDate) qs.set('fromDate', fromDate);
            if (toDate) qs.set('toDate', toDate);
            const q = qs.toString();
            global.location.href = '/api/shop/cod/ledger/export-csv' + (q ? ('?' + q) : '');
        });

        // Slide-over drawer close triggers
        const drawer = document.getElementById('cod-batch-drawer');
        document.getElementById('drawer-batch-close').addEventListener('click', closeBatchDrawer);
        drawer.addEventListener('click', function (e) {
            if (e.target === drawer) closeBatchDrawer();
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !drawer.hidden) closeBatchDrawer();
        });

        // Initial data bootstrap
        loadSummaryAndBank();
        loadOverviewBatches();
        switchTab(resolveInitialTab());
    });
})(window);

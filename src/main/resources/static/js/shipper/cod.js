(function (global) {
    'use strict';

    const common = global.shipperCommon;
    const PAGE_SIZE = 15;

    const state = {
        balance: null,
        page: 0,
        totalPages: 1,
        totalElements: 0,
        handovers: [],
        openHandoverId: null
    };

    function renderBalance() {
        const b = state.balance;
        if (!b) return;

        const holding = Number(b.holdingBalance || 0);
        const collected = Number(b.totalCollected || 0);
        const remitted = Number(b.totalRemitted || 0);

        document.getElementById('cod-holding-balance').textContent = common.formatVnd(holding);
        document.getElementById('cod-total-collected').textContent = common.formatVnd(collected);
        document.getElementById('cod-total-remitted').textContent = common.formatVnd(remitted);

        const pill = document.getElementById('cod-shift-status-pill');
        const openCard = document.getElementById('cod-open-handover-card');
        const createCard = document.getElementById('cod-create-handover-card');

        if (b.hasOpenHandover) {
            pill.textContent = 'Đang chờ Hub xác nhận';
            pill.style.background = '#FEF3C7';
            pill.style.color = '#92400E';
            openCard.classList.remove('d-none');
            createCard.classList.add('d-none');
        } else {
            pill.textContent = holding > 0 ? 'Sẵn sàng đóng ca' : 'Đã đối soát sạch quỹ';
            pill.style.background = 'rgba(255,255,255,0.18)';
            pill.style.color = '#FFFFFF';
            openCard.classList.add('d-none');
            createCard.classList.remove('d-none');
        }
    }

    function renderHandovers() {
        const loadingEl = document.getElementById('handover-loading');
        const emptyEl = document.getElementById('handover-empty');
        const listEl = document.getElementById('handover-list');
        const pagEl = document.getElementById('handover-pagination');

        loadingEl.classList.add('d-none');
        document.getElementById('handover-total-count').textContent = `${state.totalElements} phiên`;

        const openItem = state.handovers.find((h) => h.status === 'OPEN');
        state.openHandoverId = openItem ? openItem.id : null;
        const viewOpenBtn = document.getElementById('btn-view-open-handover');
        if (viewOpenBtn) {
            viewOpenBtn.classList.toggle('d-none', !state.openHandoverId);
        }

        if (!state.handovers.length) {
            emptyEl.classList.remove('d-none');
            listEl.classList.add('d-none');
            pagEl.classList.add('d-none');
            common.refreshIcons();
            return;
        }

        emptyEl.classList.add('d-none');
        listEl.classList.remove('d-none');

        listEl.innerHTML = state.handovers.map((h) => {
            const meta = common.HANDOVER_STATUS_META[h.status] || { label: h.status, cls: 'le-sh-badge-neutral' };
            const expected = Number(h.totalCodExpected || 0);
            const remitted = h.totalCodRemitted != null ? Number(h.totalCodRemitted) : null;
            const remittedStr = h.status === 'OPEN'
                ? '<span class="text-warning fw-semibold">Chờ kiểm đếm</span>'
                : `<strong class="le-tabular">${common.formatVnd(remitted || 0)}</strong>`;
            const staffStr = h.receivedByStaffUsername
                ? `NV nhận: ${common.escapeHtml(h.receivedByStaffUsername)}`
                : 'Chưa có nhân viên Hub xác nhận';

            return `
                <button type="button" data-ho-id="${common.escapeHtml(h.id)}"
                        class="w-100 p-3 bg-transparent border-0 text-start d-flex flex-column gap-2"
                        style="cursor:pointer;transition:background-color 150ms ease;">
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                        <div class="d-flex align-items-center gap-2">
                            <span class="fw-bold le-tabular" style="font-size:14.5px;color:var(--le-on-surface);">
                                Ca ngày ${common.escapeHtml(common.formatDateOnly(h.shiftDate))}
                            </span>
                            ${h.hubCode ? `<span class="le-sh-badge le-sh-badge-neutral">${common.escapeHtml(h.hubCode)}</span>` : ''}
                        </div>
                        <span class="le-sh-badge ${meta.cls}">${common.escapeHtml(meta.label)}</span>
                    </div>

                    <div class="row g-2" style="font-size:12.5px;color:var(--le-ink-nav);">
                        <div class="col-6 col-sm-4">
                            <div>COD dự kiến</div>
                            <strong class="le-tabular text-dark" style="font-size:13.5px;">${common.formatVnd(expected)}</strong>
                        </div>
                        <div class="col-6 col-sm-4">
                            <div>Thực nộp Hub</div>
                            <div style="font-size:13.5px;">${remittedStr}</div>
                        </div>
                        <div class="col-12 col-sm-4">
                            <div>Kiện hoàn về Hub</div>
                            <strong class="le-tabular text-dark" style="font-size:13.5px;">${h.totalFailedParcelsReturned != null ? h.totalFailedParcelsReturned : 0} kiện</strong>
                        </div>
                    </div>

                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2" style="font-size:11.5px;color:var(--le-muted);">
                        <span>${staffStr} · Tạo lúc ${common.escapeHtml(common.formatDateTime(h.createdAt))}</span>
                        <span class="fw-semibold" style="color:var(--le-primary);">Chi tiết →</span>
                    </div>
                </button>
            `;
        }).join('');

        listEl.querySelectorAll('[data-ho-id]').forEach((btn) => {
            btn.addEventListener('click', () => openHandoverDetail(btn.getAttribute('data-ho-id')));
        });

        if (state.totalPages > 1) {
            pagEl.classList.remove('d-none');
            document.getElementById('ho-page-info').textContent = `Trang ${state.page + 1} / ${state.totalPages}`;
            document.getElementById('btn-ho-prev').disabled = state.page <= 0;
            document.getElementById('btn-ho-next').disabled = state.page >= state.totalPages - 1;
        } else {
            pagEl.classList.add('d-none');
        }

        common.refreshIcons();
    }

    async function openHandoverDetail(id) {
        if (!id) return;
        const bodyEl = document.getElementById('detail-ho-body');
        const subEl = document.getElementById('detail-ho-subtitle');
        subEl.textContent = 'Đang tải thông tin...';
        bodyEl.innerHTML = '<div class="text-center py-4"><div class="spinner-border spinner-border-sm text-danger" role="status"></div></div>';

        const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('handoverDetailModal'));
        modal.show();

        try {
            const resp = await global.apiFetch(`/api/shipper/cod/handovers/${encodeURIComponent(id)}`);
            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Không tải được chi tiết phiếu đóng ca.');
                bodyEl.innerHTML = `<div class="text-danger text-center py-3">${common.escapeHtml(msg)}</div>`;
                return;
            }
            const h = await resp.json();
            const meta = common.HANDOVER_STATUS_META[h.status] || { label: h.status, cls: 'le-sh-badge-neutral' };
            const expected = Number(h.totalCodExpected || 0);
            const remitted = Number(h.totalCodRemitted || 0);
            const diff = remitted - expected;

            subEl.textContent = `Ca ngày ${common.formatDateOnly(h.shiftDate)} · Hub ${h.hubCode || '—'}`;

            let diffHtml = '<span class="text-muted">Chờ Hub xác nhận</span>';
            if (h.status !== 'OPEN') {
                if (diff === 0) {
                    diffHtml = '<span class="fw-bold text-success">0 đ (Khớp đủ)</span>';
                } else if (diff < 0) {
                    diffHtml = `<span class="fw-bold text-danger">${common.formatVnd(diff)} (Thiếu quỹ)</span>`;
                } else {
                    diffHtml = `<span class="fw-bold text-primary">+${common.formatVnd(diff)} (Dư quỹ)</span>`;
                }
            }

            bodyEl.innerHTML = `
                <div class="d-flex align-items-center justify-content-between mb-3">
                    <span class="text-muted" style="font-size:12.5px;">Trạng thái phiếu</span>
                    <span class="le-sh-badge ${meta.cls}">${common.escapeHtml(meta.label)}</span>
                </div>

                <div class="p-3 rounded-3 mb-3 d-flex flex-column gap-2" style="background:var(--le-surface-alt);border:1px solid var(--le-outline);font-size:13.5px;">
                    <div class="d-flex justify-content-between">
                        <span class="text-muted">COD dự kiến thu</span>
                        <strong class="le-tabular">${common.formatVnd(expected)}</strong>
                    </div>
                    <div class="d-flex justify-content-between">
                        <span class="text-muted">Thực nộp tại Hub</span>
                        <strong class="le-tabular">${h.status === 'OPEN' ? '—' : common.formatVnd(remitted)}</strong>
                    </div>
                    <div class="d-flex justify-content-between pt-2 border-top">
                        <span class="text-muted">Chênh lệch đối soát</span>
                        <span class="le-tabular">${diffHtml}</span>
                    </div>
                </div>

                <div class="d-flex flex-column gap-2" style="font-size:13px;color:var(--le-ink-nav);">
                    <div class="d-flex justify-content-between">
                        <span class="text-muted">Kiện thất bại trả về Hub</span>
                        <strong class="text-dark le-tabular">${h.totalFailedParcelsReturned != null ? h.totalFailedParcelsReturned : 0} kiện</strong>
                    </div>
                    <div class="d-flex justify-content-between">
                        <span class="text-muted">Hub tiếp nhận</span>
                        <strong class="text-dark">${common.escapeHtml(h.hubCode || '—')}</strong>
                    </div>
                    <div class="d-flex justify-content-between">
                        <span class="text-muted">Nhân viên Hub xác nhận</span>
                        <strong class="text-dark">${common.escapeHtml(h.receivedByStaffUsername || 'Chưa xác nhận')}</strong>
                    </div>
                    <div class="d-flex justify-content-between">
                        <span class="text-muted">Thời điểm tạo phiếu</span>
                        <span class="le-tabular text-dark">${common.escapeHtml(common.formatDateTime(h.createdAt))}</span>
                    </div>
                </div>
            `;
        } catch (_) {
            bodyEl.innerHTML = '<div class="text-danger text-center py-3">Lỗi kết nối khi tải chi tiết phiếu.</div>';
        }
    }

    async function submitOpenHandover() {
        const shiftDate = document.getElementById('cod-shift-date').value || common.formatTodayIso();
        const btn = document.getElementById('btn-confirm-open-handover');
        btn.disabled = true;

        try {
            const resp = await global.apiFetch('/api/shipper/cod/handovers/open', {
                method: 'POST',
                body: JSON.stringify({
                    hubId: null,
                    shiftDate: shiftDate
                })
            });

            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Không thể mở phiên đóng ca.');
                common.showToast(msg, 'error');
                return;
            }

            const created = await resp.json();
            bootstrap.Modal.getOrCreateInstance(document.getElementById('confirmOpenHandoverModal')).hide();
            common.showToast('Đã tạo phiếu đóng ca thành công! Vui lòng bàn giao tại Hub.');
            state.page = 0;
            await loadCodData();
            await common.hydrateShipperShell();
            if (created && created.id) {
                openHandoverDetail(created.id);
            }
        } catch (_) {
            common.showToast('Lỗi kết nối khi tạo phiếu đóng ca.', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function loadCodData() {
        document.getElementById('handover-loading').classList.remove('d-none');
        document.getElementById('handover-empty').classList.add('d-none');
        document.getElementById('handover-list').classList.add('d-none');

        try {
            const [balResp, listResp] = await Promise.all([
                global.apiFetch('/api/shipper/cod/balance'),
                global.apiFetch(`/api/shipper/cod/handovers?page=${state.page}&size=${PAGE_SIZE}`)
            ]);

            if (balResp.ok) {
                state.balance = await balResp.json();
                renderBalance();
            }

            if (listResp.ok) {
                const pageData = await listResp.json();
                state.handovers = Array.isArray(pageData.content) ? pageData.content : [];
                state.totalPages = Math.max(Number(pageData.totalPages || 1), 1);
                state.totalElements = Number(pageData.totalElements || state.handovers.length);
                renderHandovers();
            } else {
                document.getElementById('handover-loading').classList.add('d-none');
                common.showToast('Không tải được lịch sử đóng ca.', 'error');
            }
        } catch (_) {
            document.getElementById('handover-loading').classList.add('d-none');
            common.showToast('Lỗi kết nối khi tải dữ liệu COD.', 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const shiftDateInput = document.getElementById('cod-shift-date');
        if (shiftDateInput) {
            shiftDateInput.value = common.formatTodayIso();
        }

        document.getElementById('btn-cod-refresh').addEventListener('click', () => {
            loadCodData();
            common.hydrateShipperShell();
        });

        document.getElementById('btn-open-handover-modal').addEventListener('click', () => {
            const shiftDate = shiftDateInput ? (shiftDateInput.value || common.formatTodayIso()) : common.formatTodayIso();
            const holding = state.balance ? Number(state.balance.holdingBalance || 0) : 0;
            document.getElementById('modal-open-expected-cod').textContent = common.formatVnd(holding);
            document.getElementById('modal-open-shift-date').textContent = common.formatDateOnly(shiftDate);
            bootstrap.Modal.getOrCreateInstance(document.getElementById('confirmOpenHandoverModal')).show();
        });

        document.getElementById('btn-confirm-open-handover').addEventListener('click', submitOpenHandover);

        document.getElementById('btn-view-open-handover').addEventListener('click', () => {
            if (state.openHandoverId) {
                openHandoverDetail(state.openHandoverId);
            }
        });

        document.getElementById('btn-ho-prev').addEventListener('click', () => {
            if (state.page > 0) {
                state.page -= 1;
                loadCodData();
            }
        });

        document.getElementById('btn-ho-next').addEventListener('click', () => {
            if (state.page < state.totalPages - 1) {
                state.page += 1;
                loadCodData();
            }
        });

        loadCodData();
    });
})(window);

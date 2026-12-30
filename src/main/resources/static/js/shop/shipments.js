(function (global) {
    'use strict';

    const COD_ADJUSTABLE_STATUSES = new Set([
        'CREATED', 'PICKUP_ASSIGNED', 'PICKED_UP', 'AT_ORIGIN_HUB', 'IN_LINEHAUL', 'AT_DEST_HUB'
    ]);
    const COD_DECREASE_ONLY_STATUSES = new Set(['IN_LINEHAUL', 'AT_DEST_HUB']);
    const EDIT_CANCEL_STATUSES = new Set(['CREATED', 'PICKUP_ASSIGNED']);
    const SHOP_RETURNABLE_STATUSES = new Set(['ON_HOLD_FOR_RETURN', 'AT_DEST_HUB', 'DELIVERY_FAILED']);
    const RESCHEDULE_STATUSES = new Set(['AT_ORIGIN_HUB', 'IN_LINEHAUL', 'AT_DEST_HUB']);

    let activeScope = 'outgoing';
    let activeTab = 'all';
    let currentPage = 0;
    const PAGE_SIZE = 20;
    let currentDetail = null;
    let provincesCache = null;

    function formatMinuteOfDay(min) {
        if (min == null || isNaN(min)) return '—';
        const total = Math.max(0, Math.round(Number(min)));
        const h = Math.floor(total / 60) % 24;
        const m = total % 60;
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }

    function buildFilterParams() {
        const trackingCode = (document.getElementById('filter-tracking-code').value || '').trim();
        const status = document.getElementById('filter-status').value || '';
        const fromDate = document.getElementById('filter-from-date').value || '';
        const toDate = document.getElementById('filter-to-date').value || '';
        return { trackingCode, status, fromDate, toDate };
    }

    function toQueryString(params, overrides) {
        const merged = Object.assign({}, params, overrides || {});
        const qs = new URLSearchParams();
        if (merged.status) qs.set('status', merged.status);
        if (merged.trackingCode) qs.set('trackingCode', merged.trackingCode);
        if (merged.fromDate) qs.set('fromDate', merged.fromDate);
        if (merged.toDate) qs.set('toDate', merged.toDate);
        qs.set('page', String(merged.page != null ? merged.page : 0));
        qs.set('size', String(merged.size != null ? merged.size : PAGE_SIZE));
        return qs.toString();
    }

    async function fetchPage(query) {
        const base = activeScope === 'incoming' ? '/api/shop/shipments/incoming?' : '/api/shop/shipments?';
        const res = await global.apiFetch(base + query);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
    }

    async function refreshTabCounts() {
        try {
            const [allP, createdP, assignedP, linehaulP, deliveringP, failedP, holdP, deliveredP, retInitP, retTransitP, returnedP, cancelledP] =
                await Promise.all([
                    fetchPage('size=1'),
                    fetchPage('status=CREATED&size=1'),
                    fetchPage('status=PICKUP_ASSIGNED&size=1'),
                    fetchPage('status=IN_LINEHAUL&size=1'),
                    fetchPage('status=OUT_FOR_DELIVERY&size=1'),
                    fetchPage('status=DELIVERY_FAILED&size=1'),
                    fetchPage('status=ON_HOLD_FOR_RETURN&size=1'),
                    fetchPage('status=DELIVERED&size=1'),
                    fetchPage('status=RETURN_INITIATED&size=1'),
                    fetchPage('status=IN_RETURN_TRANSIT&size=1'),
                    fetchPage('status=RETURNED&size=1'),
                    fetchPage('status=CANCELLED&size=1')
                ]);

            const setCount = function (key, val) {
                const el = document.querySelector('[data-tab-count="' + key + '"]');
                if (el) el.textContent = '(' + (val || 0) + ')';
            };
            setCount('all', allP.totalElements);
            setCount('pickup', (createdP.totalElements || 0) + (assignedP.totalElements || 0));
            setCount('linehaul', linehaulP.totalElements);
            setCount('delivering', (deliveringP.totalElements || 0) + (failedP.totalElements || 0));
            setCount('delivered', deliveredP.totalElements);
            setCount('return_cancel', (retInitP.totalElements || 0) + (retTransitP.totalElements || 0) + (returnedP.totalElements || 0) + (cancelledP.totalElements || 0));

            const rescueCount = holdP.totalElements || 0;
            const pill = document.getElementById('tab-rescue-pill');
            if (pill) {
                pill.textContent = String(rescueCount);
                pill.classList.toggle('d-none', rescueCount === 0);
            }
        } catch (_) {
            // Non-blocking tab counter refresh
        }
    }

    function formatRescueHms(sec) {
        const clamped = Math.max(0, Math.floor(sec));
        const h = Math.floor(clamped / 3600);
        const m = Math.floor((clamped % 3600) / 60);
        const s = clamped % 60;
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    function refreshRescueCountdowns() {
        document.querySelectorAll('[data-rescue-deadline]').forEach(function (el) {
            const dlStr = el.getAttribute('data-rescue-deadline') || '';
            if (!dlStr) return;
            const dlMs = Date.parse(dlStr);
            if (isNaN(dlMs)) return;
            let offsetMs = Number(el.getAttribute('data-offset-ms'));
            if (!el.hasAttribute('data-offset-ms')) {
                const srvStr = el.getAttribute('data-server-time') || '';
                const srvMs = srvStr ? Date.parse(srvStr) : Date.now();
                offsetMs = (isNaN(srvMs) ? Date.now() : srvMs) - Date.now();
                el.setAttribute('data-offset-ms', String(offsetMs));
            }
            const remSec = Math.floor((dlMs - (Date.now() + offsetMs)) / 1000);
            const expired = remSec <= 0;
            const warn = !expired && remSec <= 4 * 3600;
            el.textContent = expired ? 'Hết hạn' : formatRescueHms(remSec);
            if (el.id === 'shop-rescue-countdown') {
                el.textContent = expired ? '00:00:00' : formatRescueHms(remSec);
                const badge = document.getElementById('shop-rescue-status-badge');
                if (badge) {
                    badge.className = 'le-shop-badge ' + (expired ? 'le-badge-danger' : (warn ? 'le-badge-warning' : 'le-badge-info'));
                    badge.textContent = expired ? 'Đã hết hạn' : (warn ? 'Sắp hết hạn' : 'Đang trong thời hạn');
                }
                if (expired) {
                    document.querySelectorAll('input[name="rescue_option"][value="retry"], input[name="rescue_option"][value="modify"]').forEach(function (r) {
                        r.disabled = true;
                        if (r.checked) {
                            const ret = document.querySelector('input[name="rescue_option"][value="return"]');
                            if (ret) { ret.checked = true; ret.dispatchEvent(new Event('change')); }
                        }
                    });
                }
            }
        });
    }

    function getProgressText(s) {
        switch (s.currentStatus) {
            case 'CANCELLED':
                return '<span style="color:var(--le-muted);">Đã hủy</span>';
            case 'DELIVERED':
                return '<span style="color:var(--le-on-success-container);">Hoàn tất</span>';
            case 'RETURNED':
                return '<span style="color:var(--le-muted);">Đã hoàn Shop</span>';
            case 'RETURN_INITIATED':
            case 'IN_RETURN_TRANSIT':
                return 'Đang hoàn hàng';
            case 'ON_HOLD_FOR_RETURN': {
                const baseTxt = 'Cứu ' + (s.rescueCount || 0) + '/1';
                if (s.rescueDeadline) {
                    return '<span class="fw-semibold" style="color:var(--le-primary-hover);">' + baseTxt + '</span>'
                        + ' <span class="le-shop-badge le-badge-danger le-tabular ms-1" data-rescue-deadline="' + s.rescueDeadline + '" data-server-time="' + (s.serverTime || '') + '" style="font-size:10px;">—</span>';
                }
                return '<span class="fw-semibold" style="color:var(--le-primary-hover);">' + baseTxt + '</span>';
            }
            case 'CREATED':
            case 'PICKUP_ASSIGNED':
            case 'PICKED_UP':
                return 'Lấy ' + (s.pickupAttemptCount || 0) + '/3';
            case 'AT_ORIGIN_HUB':
            case 'IN_LINEHAUL':
            case 'AT_DEST_HUB':
                return 'Đang luân chuyển';
            default:
                return 'Giao ' + (s.attemptCount || 0) + '/3';
        }
    }

    function syncScopeHeaders() {
        const hdr = document.getElementById('col-counterparty-header');
        if (hdr) {
            hdr.textContent = activeScope === 'incoming' ? 'Người gửi & Khu vực' : 'Người nhận & Khu vực';
        }
    }

    function renderRows(shipments, isRescueTab) {
        const tbody = document.getElementById('shipments-tbody');
        const tableCard = document.getElementById('shipments-table-card');
        const emptyCard = document.getElementById('shipments-empty-card');
        const emptyTitle = document.getElementById('shipments-empty-title');
        const emptyDesc = document.getElementById('shipments-empty-desc');
        const clearBtn = document.getElementById('btn-empty-clear-filters');

        if (!shipments || !shipments.length) {
            tableCard.classList.add('d-none');
            emptyCard.classList.remove('d-none');
            const f = buildFilterParams();
            const hasActiveFilter = Boolean(f.trackingCode || f.status || f.fromDate || f.toDate);
            if (hasActiveFilter) {
                if (emptyTitle) emptyTitle.textContent = 'Không tìm thấy vận đơn phù hợp';
                emptyDesc.textContent = f.trackingCode
                    ? ('Không có vận đơn nào khớp với mã "' + f.trackingCode + '" theo bộ lọc hiện tại.')
                    : 'Không có vận đơn nào khớp với bộ lọc hiện tại.';
                if (clearBtn) clearBtn.classList.remove('d-none');
            } else if (activeTab === 'rescue') {
                if (emptyTitle) emptyTitle.textContent = 'Hiện không có vận đơn nào cần cứu đơn';
                emptyDesc.textContent = 'Tất cả vận đơn của bạn đang vận hành bình thường. Các đơn chờ hoàn cần quyết định trong 24 giờ sẽ xuất hiện tại đây.';
                if (clearBtn) clearBtn.classList.add('d-none');
            } else if (activeScope === 'incoming') {
                if (emptyTitle) emptyTitle.textContent = 'Chưa có đơn hàng nào gửi đến bạn';
                emptyDesc.textContent = 'Các vận đơn có số điện thoại người nhận khớp với tài khoản của bạn sẽ hiển thị tại đây.';
                if (clearBtn) clearBtn.classList.add('d-none');
            } else {
                if (emptyTitle) emptyTitle.textContent = 'Chưa có vận đơn nào trong mục này';
                emptyDesc.textContent = 'Bạn có thể tạo vận đơn mới hoặc chuyển sang tab trạng thái khác để theo dõi.';
                if (clearBtn) clearBtn.classList.add('d-none');
            }
            global.shopCommon.renderLucide();
            return;
        }

        tableCard.classList.remove('d-none');
        emptyCard.classList.add('d-none');

        tbody.innerHTML = shipments.map(function (s) {
            const area = global.shopCommon.formatProvinceWard(s.deliveryAddress);
            const payerText = s.feePayer === 'RECEIVER' ? 'Khách trả' : 'Shop trả';
            const isIncoming = activeScope === 'incoming';
            const isHold = !isIncoming && s.currentStatus === 'ON_HOLD_FOR_RETURN';
            const rowCls = isRescueTab ? 'le-shop-row-rescue' : '';
            const extraStatus = s.currentStatus === 'DELIVERY_FAILED' && s.attemptCount ? '(' + s.attemptCount + '/3)' : '';

            const actionBtn = isHold
                ? '<button type="button" data-open-detail="' + global.shopCommon.escapeHtml(s.trackingCode) + '" class="le-shop-btn le-shop-btn-primary" style="min-height:32px;padding:4px 10px;">Cứu đơn</button>'
                : '<button type="button" data-open-detail="' + global.shopCommon.escapeHtml(s.trackingCode) + '" class="le-shop-btn le-shop-btn-outline" style="min-height:32px;padding:4px 10px;">Chi tiết</button>';

            const counterpartyLine = isIncoming
                ? '<p class="fw-medium mb-0" style="color:var(--le-on-surface);">Từ: ' + global.shopCommon.escapeHtml(s.senderName || '—')
                    + ' <span class="fw-normal le-tabular" style="color:var(--le-ink-nav);"> · ' + global.shopCommon.escapeHtml(s.senderPhone || '—') + '</span></p>'
                : '<p class="fw-medium mb-0" style="color:var(--le-on-surface);">' + global.shopCommon.escapeHtml(s.receiverName || '—')
                    + ' <span class="fw-normal le-tabular" style="color:var(--le-ink-nav);"> · ' + global.shopCommon.escapeHtml(s.receiverPhone || '—') + '</span></p>';

            const printBtnHtml = isIncoming
                ? ''
                : '    <button type="button" data-print-label="' + global.shopCommon.escapeHtml(s.trackingCode) + '" class="le-shop-icon-btn border" style="border-color:var(--le-outline-strong) !important;width:32px;height:32px;" aria-label="In nhãn vận đơn ' + global.shopCommon.escapeHtml(s.trackingCode) + '">'
                    + '      <i data-lucide="printer" style="width:15px;height:15px;" aria-hidden="true"></i>'
                    + '    </button>';

            return '<tr class="' + rowCls + '">'
                + '<td class="text-nowrap">'
                + '  <p class="fw-semibold mb-0 le-tabular" style="color:var(--le-on-surface);">' + global.shopCommon.escapeHtml(s.trackingCode) + '</p>'
                + '  <div class="d-flex align-items-center gap-1 mt-1" style="font-size:11.5px;">'
                + '    <span class="rounded px-1 py-0.5" style="background:var(--le-surface-subtle);font-size:11px;color:var(--le-ink-label);">' + global.shopCommon.escapeHtml(s.serviceTypeName || s.serviceTypeCode || '—') + '</span>'
                + '    <span class="le-tabular" style="color:var(--le-muted);">' + global.shopCommon.escapeHtml(global.shopCommon.formatShortDateTime(s.createdAt)) + '</span>'
                + '  </div>'
                + '</td>'
                + '<td style="min-width:170px;max-width:250px;">'
                +      counterpartyLine
                + '  <p class="mb-0 mt-0.5" style="font-size:12px;color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(area) + '</p>'
                + '</td>'
                + '<td class="text-nowrap">' + global.shopCommon.renderStatusBadge(s.currentStatus, extraStatus) + '</td>'
                + '<td class="text-nowrap le-tabular">'
                + '  <p class="fw-semibold mb-0" style="color:var(--le-on-surface);">COD: ' + global.shopCommon.formatVnd(s.codAmount || 0) + '</p>'
                + '  <p class="mb-0 mt-0.5" style="font-size:12px;color:var(--le-ink-nav);">Cước ' + global.shopCommon.formatVnd(s.shippingFee || 0) + ' · ' + payerText + '</p>'
                + '</td>'
                + '<td class="text-nowrap le-tabular" style="font-size:12.5px;color:var(--le-ink-label);">' + getProgressText(s) + '</td>'
                + '<td class="text-end text-nowrap">'
                + '  <div class="d-inline-flex align-items-center gap-1">'
                +      actionBtn
                +      printBtnHtml
                + '  </div>'
                + '</td>'
                + '</tr>';
        }).join('');

        refreshRescueCountdowns();
        if (!global.__shopRescueTicker) {
            global.__shopRescueTicker = setInterval(refreshRescueCountdowns, 1000);
        }

        tbody.querySelectorAll('[data-open-detail]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openDetailDrawer(btn.getAttribute('data-open-detail'));
            });
        });

        tbody.querySelectorAll('[data-print-label]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                global.shopCommon.openA6LabelModal(btn.getAttribute('data-print-label'));
            });
        });

        global.shopCommon.renderLucide();
    }

    function renderPagination(pageObj, customTotal) {
        const infoEl = document.getElementById('shipments-range-info');
        const navEl = document.getElementById('shipments-pagination-nav');
        if (!infoEl || !navEl) return;

        if (!pageObj) {
            infoEl.textContent = 'Hiển thị ' + (customTotal || 0) + ' vận đơn (nhóm nhiều trạng thái)';
            navEl.innerHTML = '';
            return;
        }

        const total = pageObj.totalElements || 0;
        const size = pageObj.size || PAGE_SIZE;
        const num = pageObj.number || 0;
        const count = (pageObj.content && pageObj.content.length) || 0;
        const start = total === 0 ? 0 : (num * size + 1);
        const end = total === 0 ? 0 : (num * size + count);
        infoEl.textContent = 'Hiển thị ' + start + '–' + end + ' / ' + total + ' vận đơn';

        const totalPages = pageObj.totalPages || 0;
        if (totalPages <= 1) {
            navEl.innerHTML = '';
            return;
        }

        const buttons = [];
        buttons.push('<button type="button" data-page="' + (num - 1) + '" ' + (num <= 0 ? 'disabled' : '') + ' class="le-shop-btn le-shop-btn-outline" style="min-height:30px;padding:4px 10px;">Trước</button>');
        const maxShow = Math.min(totalPages, 5);
        for (let p = 0; p < maxShow; p++) {
            const cls = p === num ? 'le-shop-btn-dark' : 'le-shop-btn-outline';
            buttons.push('<button type="button" data-page="' + p + '" class="le-shop-btn ' + cls + ' le-tabular" style="min-height:30px;padding:4px 10px;">' + (p + 1) + '</button>');
        }
        buttons.push('<button type="button" data-page="' + (num + 1) + '" ' + (num >= totalPages - 1 ? 'disabled' : '') + ' class="le-shop-btn le-shop-btn-outline" style="min-height:30px;padding:4px 10px;">Sau</button>');
        navEl.innerHTML = buttons.join('');

        navEl.querySelectorAll('[data-page]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (btn.disabled) return;
                currentPage = Number(btn.getAttribute('data-page')) || 0;
                loadShipments();
            });
        });
    }

    async function loadShipments() {
        const tbody = document.getElementById('shipments-tbody');
        tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4" style="color:var(--le-muted);">'
            + '<span class="spinner-border spinner-border-sm text-danger me-2" role="status" aria-hidden="true"></span>Đang tải...</td></tr>';

        const rescueBanner = document.getElementById('rescue-rule-banner');
        if (rescueBanner) {
            const showRescue = activeScope === 'outgoing' && activeTab === 'rescue';
            rescueBanner.classList.toggle('d-none', !showRescue);
            rescueBanner.classList.toggle('d-flex', showRescue);
        }

        const filters = buildFilterParams();

        try {
            if (filters.status) {
                const page = await fetchPage(toQueryString(filters, { page: currentPage }));
                renderRows(page.content, activeTab === 'rescue');
                renderPagination(page);
                return;
            }

            if (activeTab === 'all') {
                const page = await fetchPage(toQueryString(filters, { page: currentPage }));
                renderRows(page.content, false);
                renderPagination(page);
            } else if (activeTab === 'linehaul') {
                const page = await fetchPage(toQueryString(filters, { status: 'IN_LINEHAUL', page: currentPage }));
                renderRows(page.content, false);
                renderPagination(page);
            } else if (activeTab === 'delivering') {
                const [p1, p2] = await Promise.all([
                    fetchPage(toQueryString(filters, { status: 'OUT_FOR_DELIVERY', page: 0, size: 50 })),
                    fetchPage(toQueryString(filters, { status: 'DELIVERY_FAILED', page: 0, size: 50 }))
                ]);
                const merged = [].concat(p1.content || [], p2.content || [])
                    .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
                renderRows(merged, false);
                renderPagination(null, merged.length);
            } else if (activeTab === 'rescue') {
                const page = await fetchPage(toQueryString(filters, { status: 'ON_HOLD_FOR_RETURN', page: currentPage }));
                renderRows(page.content, true);
                renderPagination(page);
            } else if (activeTab === 'delivered') {
                const page = await fetchPage(toQueryString(filters, { status: 'DELIVERED', page: currentPage }));
                renderRows(page.content, false);
                renderPagination(page);
            } else if (activeTab === 'pickup') {
                const [p1, p2] = await Promise.all([
                    fetchPage(toQueryString(filters, { status: 'CREATED', page: 0, size: 50 })),
                    fetchPage(toQueryString(filters, { status: 'PICKUP_ASSIGNED', page: 0, size: 50 }))
                ]);
                const merged = [].concat(p1.content || [], p2.content || [])
                    .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
                renderRows(merged, false);
                renderPagination(null, merged.length);
            } else if (activeTab === 'return_cancel') {
                const [p1, p2, p3, p4] = await Promise.all([
                    fetchPage(toQueryString(filters, { status: 'RETURN_INITIATED', page: 0, size: 30 })),
                    fetchPage(toQueryString(filters, { status: 'IN_RETURN_TRANSIT', page: 0, size: 30 })),
                    fetchPage(toQueryString(filters, { status: 'RETURNED', page: 0, size: 30 })),
                    fetchPage(toQueryString(filters, { status: 'CANCELLED', page: 0, size: 30 }))
                ]);
                const merged = [].concat(p1.content || [], p2.content || [], p3.content || [], p4.content || [])
                    .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
                renderRows(merged, false);
                renderPagination(null, merged.length);
            }
        } catch (err) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4 text-danger">Không thể tải danh sách vận đơn.</td></tr>';
        }
    }

    function parseReweighEvent(events) {
        if (!events || !events.length) return null;
        for (let i = events.length - 1; i >= 0; i--) {
            const ev = events[i];
            if (ev && ev.note && ev.note.indexOf('Actual reweigh:') !== -1) {
                const m = ev.note.match(/Actual reweigh:\s*(\d+)g\s*->\s*(\d+)g\s*\(delta\s*([+-]?\d+)g\);\s*shipping fee\s*([\d.]+)\s*->\s*([\d.]+)\s*\(delta\s*([+-]?[\d.]+)\)/i);
                if (m) {
                    return {
                        hubName: ev.hubName || 'Bưu cục gốc',
                        oldWeight: Number(m[1]),
                        newWeight: Number(m[2]),
                        deltaWeight: Number(m[3]),
                        oldFee: Number(m[4]),
                        newFee: Number(m[5]),
                        deltaFee: Number(m[6])
                    };
                }
            }
        }
        return null;
    }

    async function ensureProvincesLoaded() {
        if (provincesCache) return provincesCache;
        const res = await global.apiFetch('/api/public/provinces');
        if (!res.ok) return [];
        provincesCache = await res.json();
        return provincesCache;
    }

    async function loadWardsIntoSelect(provinceCode, selectEl, selectedWardCode) {
        if (!selectEl) return;
        selectEl.innerHTML = '<option value="">Đang tải...</option>';
        if (!provinceCode) {
            selectEl.innerHTML = '<option value="">— Chọn Phường/Xã —</option>';
            return;
        }
        const res = await global.apiFetch('/api/public/provinces/' + encodeURIComponent(provinceCode) + '/wards');
        if (!res.ok) {
            selectEl.innerHTML = '<option value="">Không tải được Phường/Xã</option>';
            return;
        }
        const wards = await res.json();
        selectEl.innerHTML = '<option value="">— Chọn Phường/Xã —</option>' + wards.map(function (w) {
            const sel = w.code === selectedWardCode ? ' selected' : '';
            return '<option value="' + global.shopCommon.escapeHtml(w.code) + '"' + sel + '>' + global.shopCommon.escapeHtml(w.name) + '</option>';
        }).join('');
    }

    function buildDrawerHtml(detail) {
        const s = detail.shipment;
        const events = (detail.events || []).slice().reverse();
        const isIncoming = activeScope === 'incoming';
        const canEditCancel = !isIncoming && EDIT_CANCEL_STATUSES.has(s.currentStatus);
        const canAdjustCod = !isIncoming && COD_ADJUSTABLE_STATUSES.has(s.currentStatus);
        const canRedeliver = !isIncoming && s.currentStatus === 'DELIVERY_FAILED' && (s.attemptCount || 0) < 3;
        const alreadyRequestedRedelivery = canRedeliver && events.length > 0 && events[0].reasonCode === 'SHOP_REDELIVERY_REQUESTED';
        const isRescue = !isIncoming && s.currentStatus === 'ON_HOLD_FOR_RETURN';
        const canReschedule = isIncoming && RESCHEDULE_STATUSES.has(s.currentStatus);
        const isOutForDelivery = s.currentStatus === 'OUT_FOR_DELIVERY';
        const isDelivered = s.currentStatus === 'DELIVERED';
        const reweigh = parseReweighEvent(detail.events || []);

        const parts = [];

        if (isIncoming) {
            parts.push(
                '<div class="px-4 py-2 border-bottom d-flex flex-wrap align-items-center justify-content-between gap-2" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;">'
                + '<span class="le-shop-badge le-badge-neutral">Đơn gửi đến tôi · Chế độ người nhận (chỉ xem)</span>'
                + (s.deliveryTimeWindowStart != null && s.deliveryTimeWindowEnd != null
                    ? '<span class="le-tabular" style="font-size:12px;color:var(--le-ink-nav);">Khung giờ hẹn: '
                        + formatMinuteOfDay(s.deliveryTimeWindowStart) + '–' + formatMinuteOfDay(s.deliveryTimeWindowEnd)
                        + (s.scheduledDeliveryDate ? ' (' + global.shopCommon.escapeHtml(s.scheduledDeliveryDate) + ')' : '')
                        + '</span>'
                    : '')
                + '</div>'
            );
        }

        // Contextual Action Bar
        if (canEditCancel || canAdjustCod || isDelivered) {
            parts.push('<div class="px-4 py-3 border-bottom d-flex flex-wrap align-items-center justify-content-between gap-2" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;">');
            parts.push('<div class="d-flex flex-wrap align-items-center gap-2">');
            if (canEditCancel) {
                parts.push('<button type="button" id="btn-drawer-edit" class="le-shop-btn le-shop-btn-outline" style="min-height:34px;padding:6px 12px;"><i data-lucide="pencil" style="width:14px;height:14px;" aria-hidden="true"></i><span>Sửa đơn hàng</span></button>');
            }
            if (canAdjustCod) {
                parts.push('<button type="button" id="btn-drawer-cod" class="le-shop-btn le-shop-btn-outline" style="min-height:34px;padding:6px 12px;"><i data-lucide="banknote" style="width:14px;height:14px;" aria-hidden="true"></i><span>Đổi tiền COD</span></button>');
            }
            if (canEditCancel) {
                parts.push('<button type="button" id="btn-drawer-cancel" class="le-shop-btn le-shop-btn-danger-outline" style="min-height:34px;padding:6px 12px;"><i data-lucide="trash-2" style="width:14px;height:14px;" aria-hidden="true"></i><span>Hủy vận đơn</span></button>');
            }
            parts.push('</div>');
            if (isDelivered) {
                parts.push('<a href="/shop/cod" class="fw-semibold text-decoration-none" style="font-size:12px;color:var(--le-primary-hover);">Xem đối soát COD →</a>');
            }
            parts.push('</div>');
        }

        // Inline Adjust COD Form (hidden by default)
        if (canAdjustCod) {
            const codDecreaseOnly = COD_DECREASE_ONLY_STATUSES.has(s.currentStatus);
            const currentCodInt = Math.round(Number(s.codAmount || 0));
            const codMaxAttr = codDecreaseOnly ? currentCodInt : 50000000;
            const codPolicyNote = codDecreaseOnly
                ? '<p class="mb-0 mt-1 small fw-medium" style="color:var(--le-on-warning-container);">Đơn đã rời bưu cục gốc — chỉ được phép giảm tiền COD (tối đa ' + global.shopCommon.formatVnd(currentCodInt) + ').</p>'
                : '';
            parts.push(
                '<div id="drawer-cod-panel" class="px-4 py-3 border-bottom" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;" hidden>'
                + '<div class="d-flex flex-wrap align-items-end gap-2">'
                + '  <div class="flex-grow-1" style="min-width:200px;">'
                + '    <div class="d-flex align-items-center justify-content-between gap-2 mb-1">'
                + '      <label for="drawer-new-cod" class="le-shop-label mb-0">Tiền thu hộ COD mới (VND)</label>'
                + '      <span class="le-tabular text-decoration-line-through" style="font-size:12px;color:var(--le-muted);">' + global.shopCommon.formatVnd(s.codAmount || 0) + '</span>'
                + '    </div>'
                + '    <input id="drawer-new-cod" type="number" min="0" max="' + codMaxAttr + '" step="1" value="' + currentCodInt + '" class="le-shop-input le-tabular fw-semibold">'
                + '  </div>'
                + '  <div class="d-flex align-items-center gap-2">'
                + '    <button type="button" id="btn-cod-cancel" class="le-shop-btn le-shop-btn-outline">Hủy</button>'
                + '    <button type="button" id="btn-cod-save" class="le-shop-btn le-shop-btn-primary">Lưu COD mới</button>'
                + '  </div>'
                + '</div>'
                + codPolicyNote
                + '<div id="drawer-cod-error" class="invalid-feedback d-block d-none mt-1" role="alert"></div>'
                + '<p id="drawer-cod-preview" class="mb-0 mt-2 le-tabular" style="font-size:13px;color:var(--le-ink-label);"></p>'
                + '</div>'
            );
        }

        // Inline Edit Shipment Form (hidden by default, B5 < PICKED_UP)
        if (canEditCancel) {
            parts.push(
                '<div id="drawer-edit-panel" class="p-4 border-bottom" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;" hidden>'
                + '<h3 class="fw-bold mb-3" style="font-size:14px;color:var(--le-on-surface);">Sửa thông tin vận đơn</h3>'
                + '<div class="row g-3">'
                + '  <div class="col-12 col-sm-6"><label for="edit-recv-name" class="le-shop-label">Tên người nhận</label><input id="edit-recv-name" type="text" class="le-shop-input" value="' + global.shopCommon.escapeHtml(s.receiverName || '') + '"></div>'
                + '  <div class="col-12 col-sm-6"><label for="edit-recv-phone" class="le-shop-label">SĐT người nhận</label><input id="edit-recv-phone" type="text" class="le-shop-input le-tabular" value="' + global.shopCommon.escapeHtml(s.receiverPhone || '') + '"></div>'
                + '  <div class="col-12 col-sm-6"><label for="edit-province" class="le-shop-label">Tỉnh / Thành phố</label><select id="edit-province" class="le-shop-select"></select></div>'
                + '  <div class="col-12 col-sm-6"><label for="edit-ward" class="le-shop-label">Phường / Xã</label><select id="edit-ward" class="le-shop-select"></select></div>'
                + '  <div class="col-12"><label for="edit-street" class="le-shop-label">Số nhà, tên đường</label><input id="edit-street" type="text" class="le-shop-input" value="' + global.shopCommon.escapeHtml((s.deliveryAddress && s.deliveryAddress.streetDetail) || '') + '"></div>'
                + '  <div class="col-6 col-sm-3"><label for="edit-weight" class="le-shop-label">KL thực (g)</label><input id="edit-weight" type="number" min="1" class="le-shop-input le-tabular" value="' + (s.actualWeightGram || 500) + '"></div>'
                + '  <div class="col-6 col-sm-3"><label for="edit-cod" class="le-shop-label">COD (đ)</label><input id="edit-cod" type="number" min="0" class="le-shop-input le-tabular" value="' + Math.round(Number(s.codAmount || 0)) + '"></div>'
                + '  <div class="col-6 col-sm-3"><label for="edit-declared" class="le-shop-label">Khai giá (đ)</label><input id="edit-declared" type="number" min="0" class="le-shop-input le-tabular" value="' + Math.round(Number(s.declaredValue || 0)) + '"></div>'
                + '  <div class="col-6 col-sm-3"><label for="edit-payer" class="le-shop-label">Bên trả phí</label>'
                + '    <select id="edit-payer" class="le-shop-select">'
                + '      <option value="SENDER"' + (s.feePayer === 'SENDER' ? ' selected' : '') + '>Shop trả</option>'
                + '      <option value="RECEIVER"' + (s.feePayer === 'RECEIVER' ? ' selected' : '') + '>Người nhận trả</option>'
                + '    </select>'
                + '  </div>'
                + '</div>'
                + '<div class="d-flex justify-content-end gap-2 mt-3">'
                + '  <button type="button" id="btn-edit-close" class="le-shop-btn le-shop-btn-outline">Đóng</button>'
                + '  <button type="button" id="btn-edit-save" class="le-shop-btn le-shop-btn-primary">Lưu thay đổi</button>'
                + '</div>'
                + '</div>'
            );

            parts.push(
                '<section id="drawer-cancel-panel" class="p-4 border-bottom" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;" hidden>'
                + '<div class="rounded-3 border p-3 d-flex flex-column gap-3" style="background:var(--le-surface);border-color:var(--le-rose-line) !important;">'
                + '  <div class="d-flex align-items-center justify-content-between">'
                + '    <div class="d-flex align-items-center gap-2">'
                + '      <i data-lucide="alert-circle" style="width:16px;height:16px;color:var(--le-primary);" aria-hidden="true"></i>'
                + '      <h3 class="fw-bold mb-0" style="font-size:14px;color:var(--le-on-surface);">Xác nhận hủy vận đơn <span class="le-tabular">' + global.shopCommon.escapeHtml(s.trackingCode) + '</span></h3>'
                + '    </div>'
                + '    <button type="button" id="btn-cancel-close-x" class="le-shop-icon-btn" aria-label="Đóng xác nhận hủy"><i data-lucide="x" style="width:15px;height:15px;" aria-hidden="true"></i></button>'
                + '  </div>'
                + '  <div>'
                + '    <label for="drawer-cancel-reason" class="le-shop-label">Lý do hủy <span class="text-danger">*</span></label>'
                + '    <textarea id="drawer-cancel-reason" rows="2" class="le-shop-textarea" placeholder="Nhập lý do hủy đơn..."></textarea>'
                + '  </div>'
                + '  <div class="d-flex justify-content-end gap-2">'
                + '    <button type="button" id="btn-cancel-close" class="le-shop-btn le-shop-btn-outline">Đóng</button>'
                + '    <button type="button" id="btn-cancel-confirm" class="le-shop-btn le-shop-btn-primary">Xác nhận hủy đơn</button>'
                + '  </div>'
                + '</div>'
                + '</section>'
            );
        }

        // C3 Reschedule Panel for Incoming Recipient (B9 + C3)
        if (canReschedule) {
            const savedWin = (s.deliveryTimeWindowStart != null && s.deliveryTimeWindowEnd != null)
                ? (s.deliveryTimeWindowStart + '-' + s.deliveryTimeWindowEnd)
                : '';
            const presetWindows = [
                ['480-720', 'Sáng (08:00 – 12:00)'],
                ['720-960', 'Chiều (12:00 – 16:00)'],
                ['840-1080', 'Cuối chiều (14:00 – 18:00)'],
                ['480-1080', 'Cả ngày (08:00 – 18:00)']
            ];
            let hasMatchedPreset = false;
            const winOptions = presetWindows.map(function (pair) {
                const isSel = pair[0] === savedWin;
                if (isSel) hasMatchedPreset = true;
                return '<option value="' + pair[0] + '"' + (isSel ? ' selected' : '') + '>' + pair[1] + '</option>';
            });
            if (savedWin && !hasMatchedPreset) {
                winOptions.unshift('<option value="' + global.shopCommon.escapeHtml(savedWin) + '" selected>Đã chọn (' + formatMinuteOfDay(s.deliveryTimeWindowStart) + ' – ' + formatMinuteOfDay(s.deliveryTimeWindowEnd) + ')</option>');
            }
            const curSchedText = savedWin
                ? ('Lịch hiện tại: ' + (s.scheduledDeliveryDate ? (s.scheduledDeliveryDate + ' · ') : '') +
                    (presetWindows.find(function (p) { return p[0] === savedWin; })?.[1] || savedWin))
                : '';

            parts.push(
                '<section class="p-4 border-bottom" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;">'
                + '<form id="drawer-reschedule-form" class="rounded-3 border bg-white p-3 d-flex flex-column gap-3" style="border-color:var(--le-outline) !important;">'
                + '  <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">'
                + '    <div class="d-flex align-items-center gap-2">'
                + '      <i data-lucide="calendar-clock" style="width:16px;height:16px;color:var(--le-primary);" aria-hidden="true"></i>'
                + '      <h3 class="fw-bold mb-0" style="font-size:14px;color:var(--le-on-surface);">Đổi khung giờ giao hàng</h3>'
                + '    </div>'
                + '    <span class="le-shop-badge le-badge-info">Người nhận chủ động</span>'
                + '  </div>'
                + (curSchedText ? '<div class="small fw-medium le-tabular" style="color:var(--le-on-success-container);">' + global.shopCommon.escapeHtml(curSchedText) + '</div>' : '')
                + '  <div class="row g-2">'
                + '    <div class="col-12 col-sm-6">'
                + '      <label for="reschedule-window" class="le-shop-label">Khung giờ mong muốn</label>'
                + '      <select id="reschedule-window" class="le-shop-select">' + winOptions.join('') + '</select>'
                + '    </div>'
                + '    <div class="col-12 col-sm-6">'
                + '      <label for="reschedule-date" class="le-shop-label">Ngày hẹn giao (tuỳ chọn)</label>'
                + '      <input id="reschedule-date" type="date" min="' + new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()) + '" class="le-shop-input le-tabular" value="' + global.shopCommon.escapeHtml(s.scheduledDeliveryDate || '') + '">'
                + '    </div>'
                + '    <div class="col-12">'
                + '      <label for="reschedule-note" class="le-shop-label">Ghi chú cho Shipper (tuỳ chọn)</label>'
                + '      <input id="reschedule-note" type="text" class="le-shop-input" placeholder="VD: Gọi trước 15 phút khi đến sảnh">'
                + '    </div>'
                + '  </div>'
                + '  <div class="d-flex justify-content-end">'
                + '    <button type="submit" id="btn-reschedule-submit" class="le-shop-btn le-shop-btn-primary">Cập nhật lịch hẹn giao</button>'
                + '  </div>'
                + '</form>'
                + '</section>'
            );
        }

        // H4 Rescue Panel (05D)
        if (isRescue) {
            const alreadyRescued = (s.rescueCount || 0) >= 1;
            const onHoldStr = s.onHoldAt ? global.shopCommon.formatDateTime(s.onHoldAt) : '—';
            const deadlineStr = s.rescueDeadline ? global.shopCommon.formatDateTime(s.rescueDeadline) : '—';
            const serverMs = s.serverTime ? Date.parse(s.serverTime) : Date.now();
            const deadlineMs = s.rescueDeadline ? Date.parse(s.rescueDeadline) : NaN;
            const isExpiredNow = !isNaN(deadlineMs) && deadlineMs <= serverMs;
            const disableRedelivery = alreadyRescued || isExpiredNow;
            parts.push(
                '<div class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
                + '<div class="rounded-3 border p-4 d-flex flex-column gap-3" style="background:var(--le-rose-soft);border-color:var(--le-rose-line) !important;">'
                + '  <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">'
                + '    <div>'
                + '      <div class="d-flex align-items-center gap-2">'
                + '        <i data-lucide="life-buoy" style="width:16px;height:16px;color:var(--le-primary);" aria-hidden="true"></i>'
                + '        <h3 class="fw-bold mb-0" style="font-size:15px;color:var(--le-wine);">Cứu đơn trước khi hoàn <span class="le-tabular">(Lượt cứu: ' + (s.rescueCount || 0) + '/1)</span></h3>'
                + '      </div>'
                + '      <p class="mb-0 mt-1 le-tabular" style="font-size:11.5px;color:var(--le-ink-nav);">Bắt đầu chờ: <strong>' + onHoldStr + '</strong> · Hạn 24h: <strong>' + deadlineStr + '</strong></p>'
                + '    </div>'
                + '    <div class="text-end">'
                + '      <span id="shop-rescue-status-badge" class="le-shop-badge le-badge-danger">' + (isExpiredNow ? 'Đã hết hạn' : 'Đang trong thời hạn') + '</span>'
                + '      <div id="shop-rescue-countdown" class="font-monospace fw-bold le-tabular mt-1" style="font-size:16px;color:var(--le-wine);" data-rescue-deadline="' + (s.rescueDeadline || '') + '" data-server-time="' + (s.serverTime || '') + '">--:--:--</div>'
                + '    </div>'
                + '  </div>'
                + (isExpiredNow ? '  <div class="alert alert-danger py-2 px-3 small mb-0">Đã hết thời hạn 24 giờ cứu đơn. Chỉ còn có thể xác nhận hoàn hàng về Shop.</div>' : '')
                + '  <div class="d-flex flex-column gap-2" role="radiogroup" aria-label="Chọn phương án cứu đơn">'
                + '    <label data-rescue-card="retry" class="rounded-3 border bg-white p-3 d-flex align-items-start gap-2" style="border-color:var(--le-outline) !important;cursor:pointer;">'
                + '      <input type="radio" name="rescue_option" value="retry" class="form-check-input mt-1"' + (disableRedelivery ? ' disabled' : '') + '>'
                + '      <div><p class="fw-semibold mb-0" style="font-size:13px;">Giao lại lần cuối (giữ nguyên thông tin)</p>'
                + '      <p class="mb-0 mt-1" style="font-size:12px;color:var(--le-ink-nav);">Chuyển đơn chờ hoàn về bưu cục đích để giao lại 1 lần cuối.</p></div>'
                + '    </label>'
                + '    <label data-rescue-card="modify" class="rounded-3 border bg-white p-3 d-flex align-items-start gap-2" style="border-color:var(--le-outline) !important;cursor:pointer;">'
                + '      <input type="radio" name="rescue_option" value="modify" class="form-check-input mt-1"' + (disableRedelivery ? ' disabled' : '') + '>'
                + '      <div class="flex-grow-1"><p class="fw-semibold mb-0" style="font-size:13px;">Giảm tiền thu hộ COD &amp; Giao lại lần cuối</p>'
                + '      <p class="mb-0 mt-1" style="font-size:12px;color:var(--le-ink-nav);">Điều chỉnh mức COD mới rồi chuyển đơn về bưu cục đích giao lại.</p>'
                + '      <div id="rescue-modify-fields" class="mt-2 d-none">'
                + '        <label for="rescue-new-cod" class="le-shop-label">COD mới (VND)</label>'
                + '        <input id="rescue-new-cod" type="number" min="0" step="1000" class="le-shop-input le-tabular" value="' + Math.round(Number(s.codAmount || 0)) + '">'
                + '      </div></div>'
                + '    </label>'
                + '    <label data-rescue-card="return" class="rounded-3 border bg-white p-3 d-flex align-items-start gap-2" style="border-color:var(--le-on-surface) !important;cursor:pointer;">'
                + '      <input type="radio" name="rescue_option" value="return" checked class="form-check-input mt-1">'
                + '      <div><p class="fw-semibold mb-0" style="font-size:13px;">Xác nhận hoàn hàng về Shop ngay</p>'
                + '      <p class="mb-0 mt-1 le-tabular" style="font-size:12px;color:var(--le-ink-nav);">Phí hoàn dự kiến: ' + global.shopCommon.formatVnd(s.returnFee || 0) + '</p></div>'
                + '    </label>'
                + '  </div>'
                + '  <div>'
                + '    <label for="rescue-reason" class="le-shop-label">Ghi chú cứu đơn (tuỳ chọn)</label>'
                + '    <input id="rescue-reason" type="text" class="le-shop-input" placeholder="VD: Khách đồng ý nhận khi giảm COD">'
                + '  </div>'
                + '  <button type="button" id="btn-rescue-submit" class="le-shop-btn le-shop-btn-primary w-100">Xác nhận hoàn hàng về Shop</button>'
                + '</div>'
                + '</div>'
            );
        }

        // Redelivery Request Panel (05C)
        if (canRedeliver) {
            const remaining = Math.max(0, 3 - (s.attemptCount || 0));
            parts.push(
                '<div class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
                + '<div class="rounded-3 border p-3 d-flex flex-column gap-3" style="background:var(--le-warning-container);border-color:var(--le-warning-border) !important;">'
                + '  <div class="d-flex align-items-start gap-2">'
                + '    <i data-lucide="alert-triangle" style="width:16px;height:16px;color:var(--le-warning);margin-top:2px;flex-shrink:0;" aria-hidden="true"></i>'
                + '    <div>'
                + '      <p class="fw-bold mb-1" style="font-size:14px;color:var(--le-on-warning-container);">Giao không thành công (Lần ' + (s.attemptCount || 0) + '/3)</p>'
                + '      <p class="mb-0" style="font-size:13px;color:var(--le-on-warning-container);">Còn <strong class="le-tabular">' + remaining + ' lượt</strong> giao lại. Gửi yêu cầu để bưu cục ưu tiên sắp lịch giao lại.</p>'
                + '    </div>'
                + '  </div>'
                + '  <div class="d-flex flex-wrap align-items-center gap-2">'
                + (alreadyRequestedRedelivery
                    ? '    <span class="small fw-semibold" style="color:var(--le-on-warning-container);">Đã gửi yêu cầu giao lại — đang chờ bưu cục nhận lại kiện cuối ca để điều phối.</span>'
                    : '    <input id="redeliver-note" type="text" class="le-shop-input flex-grow-1" style="min-width:220px;" placeholder="Ghi chú cho bưu cục / Shipper (VD: Khách hẹn giao sau 14h)">'
                      + '    <button type="button" id="btn-redeliver-submit" class="le-shop-btn le-shop-btn-primary">Gửi yêu cầu giao lại</button>')
                + '  </div>'
                + '</div>'
                + '</div>'
            );
        }

        // D4 Reweigh Discrepancy Strip (05B)
        if (reweigh) {
            parts.push(
                '<div class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
                + '<div class="rounded-3 border p-3" style="background:var(--le-warning-container);border-color:var(--le-warning-border) !important;">'
                + '  <div class="d-flex align-items-center gap-2 mb-2">'
                + '    <i data-lucide="scale" style="width:16px;height:16px;color:var(--le-warning);" aria-hidden="true"></i>'
                + '    <span class="fw-semibold" style="font-size:13px;color:var(--le-on-warning-container);">Bưu cục đã cân đo thực tế &amp; điều chỉnh cước</span>'
                + '  </div>'
                + '  <div class="row g-2 le-tabular" style="font-size:13px;">'
                + '    <div class="col-12 col-sm-4"><p class="mb-0" style="color:var(--le-on-warning-container);">Khai báo ban đầu</p><p class="fw-medium mb-0">' + global.shopCommon.formatNumber(reweigh.oldWeight) + 'g · ' + global.shopCommon.formatVnd(reweigh.oldFee) + '</p></div>'
                + '    <div class="col-12 col-sm-4"><p class="mb-0" style="color:var(--le-on-warning-container);">Thực tế tại ' + global.shopCommon.escapeHtml(reweigh.hubName) + '</p><p class="fw-medium mb-0">' + global.shopCommon.formatNumber(reweigh.newWeight) + 'g · ' + global.shopCommon.formatVnd(reweigh.newFee) + '</p></div>'
                + '    <div class="col-12 col-sm-4"><p class="mb-0" style="color:var(--le-on-warning-container);">Chênh lệch</p><p class="fw-bold mb-0" style="color:var(--le-on-warning-container);">' + (reweigh.deltaWeight >= 0 ? '+' : '') + global.shopCommon.formatNumber(reweigh.deltaWeight) + 'g · ' + (reweigh.deltaFee >= 0 ? '+' : '') + global.shopCommon.formatVnd(reweigh.deltaFee) + '</p></div>'
                + '  </div>'
                + '</div>'
                + '</div>'
            );
        }

        // Live Shipper GPS Section (when OUT_FOR_DELIVERY)
        if (isOutForDelivery) {
            parts.push(
                '<section id="drawer-live-gps" class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
                + '<div class="d-flex align-items-center justify-content-between mb-2">'
                + '  <div class="d-flex align-items-center gap-2">'
                + '    <i data-lucide="navigation" style="width:16px;height:16px;color:var(--le-primary);" aria-hidden="true"></i>'
                + '    <h3 class="fw-bold mb-0" style="font-size:15px;color:var(--le-on-surface);">Vị trí Shipper đang giao</h3>'
                + '  </div>'
                + '  <button type="button" id="btn-refresh-live-gps" class="le-shop-btn le-shop-btn-outline" style="min-height:28px;padding:3px 10px;font-size:12px;">Cập nhật GPS</button>'
                + '</div>'
                + '<div id="live-gps-content" class="rounded-3 border p-3" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;font-size:13px;color:var(--le-ink-nav);">'
                + '  Đang kiểm tra tín hiệu GPS của Shipper...'
                + '</div>'
                + '</section>'
            );
        }

        // e-POD Section
        if (isDelivered) {
            const podUrl = detail.podImageUrl;
            const podSig = detail.podReceiverSignature || '';
            const hasSigImg = /^data:image\/(png|jpeg|webp);base64,/i.test(podSig);
            const podImageBox = podUrl
                ? '<a href="' + global.shopCommon.escapeHtml(podUrl) + '" target="_blank" rel="noopener" class="d-block rounded-3 border overflow-hidden bg-white text-decoration-none" style="border-color:var(--le-outline) !important;">'
                    + '<img src="' + global.shopCommon.escapeHtml(podUrl) + '" alt="Ảnh chứng từ giao hàng e-POD" style="width:100%;max-height:200px;object-fit:cover;display:block;" onerror="this.style.display=\'none\';this.nextElementSibling.classList.remove(\'d-none\');">'
                    + '<div class="d-none p-3 text-center" style="font-size:12px;color:var(--le-muted);">Không thể tải ảnh chứng từ e-POD từ máy chủ.</div>'
                    + '<div class="px-3 py-2 border-top d-flex align-items-center justify-content-between" style="border-color:var(--le-outline) !important;font-size:12px;color:var(--le-ink-label);"><span>Nhấn để xem ảnh gốc</span><i data-lucide="external-link" style="width:13px;height:13px;" aria-hidden="true"></i></div>'
                    + '</a>'
                : '<div class="rounded-3 border p-4 text-center" style="background:var(--le-surface-alt);border-color:var(--le-outline) !important;min-height:130px;display:flex;flex-direction:column;justify-content:center;align-items:center;">'
                    + '  <i data-lucide="camera" style="width:20px;height:20px;color:var(--le-muted);" aria-hidden="true"></i>'
                    + '  <p class="mb-0 mt-2" style="font-size:12px;color:var(--le-muted);">Chưa có ảnh chứng từ e-POD cho vận đơn này.</p>'
                    + '</div>';
            const podSigBox = hasSigImg
                ? '<div class="rounded-3 border overflow-hidden bg-white" style="border-color:var(--le-outline) !important;">'
                    + '<div class="p-2 d-flex align-items-center justify-content-center" style="min-height:158px;background:#fff;">'
                    + '  <img src="' + global.shopCommon.escapeHtml(podSig) + '" alt="Chữ ký người nhận e-POD" style="max-width:100%;max-height:142px;object-fit:contain;display:block;">'
                    + '</div>'
                    + '<div class="px-3 py-2 border-top d-flex align-items-center justify-content-between" style="border-color:var(--le-outline) !important;font-size:12px;color:var(--le-ink-label);">'
                    + '  <span class="fw-medium">Người nhận: ' + global.shopCommon.escapeHtml(s.receiverName || '—') + '</span>'
                    + '  <i data-lucide="check-circle-2" style="width:14px;height:14px;color:var(--le-success);" aria-hidden="true"></i>'
                    + '</div>'
                    + '</div>'
                : '<div class="rounded-3 border p-4 text-center" style="background:var(--le-surface);border-color:var(--le-outline) !important;min-height:130px;display:flex;flex-direction:column;justify-content:center;align-items:center;">'
                    + '  <i data-lucide="check-circle-2" style="width:22px;height:22px;color:var(--le-success);" aria-hidden="true"></i>'
                    + '  <p class="mb-0 mt-2 fw-semibold" style="font-size:13px;color:var(--le-on-surface);">Người nhận: ' + global.shopCommon.escapeHtml(s.receiverName || '—') + '</p>'
                    + '  <p class="mb-0 mt-1" style="font-size:12px;color:var(--le-muted);">' + (podUrl ? 'Đã lưu trữ ảnh e-POD hợp lệ.' : 'Chữ ký e-POD không bắt buộc.') + '</p>'
                    + '</div>';

            parts.push(
                '<section class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
                + '<div class="d-flex align-items-center justify-content-between mb-3">'
                + '  <h3 class="fw-bold mb-0" style="font-size:15px;color:var(--le-on-surface);">Chứng từ giao hàng điện tử (e-POD)</h3>'
                + '  <span class="le-tabular" style="font-size:13px;color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(global.shopCommon.formatDateTime(s.deliveredAt)) + '</span>'
                + '</div>'
                + '<div class="row g-3 mb-3">'
                + '  <div class="col-12 col-sm-6">'
                + '    <p class="fw-semibold mb-2" style="font-size:12px;color:var(--le-ink-label);">Ảnh xác nhận giao hàng</p>'
                +      podImageBox
                + '  </div>'
                + '  <div class="col-12 col-sm-6">'
                + '    <p class="fw-semibold mb-2" style="font-size:12px;color:var(--le-ink-label);">Chữ ký người nhận</p>'
                +      podSigBox
                + '  </div>'
                + '</div>'
                + '<div class="rounded-2 border px-3 py-2 d-flex align-items-center justify-content-between" style="background:var(--le-success-container);border-color:var(--le-success-border) !important;color:var(--le-on-success-container);font-size:13px;">'
                + '  <span class="fw-medium">Số tiền thu hộ theo đơn</span>'
                + '  <span class="fw-bold le-tabular">' + global.shopCommon.formatVnd(s.amountToCollect || 0) + '</span>'
                + '</div>'
                + '</section>'
            );
        }

        // Sender & Receiver
        parts.push(
            '<section class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
            + '<div class="d-flex align-items-center justify-content-between mb-3">'
            + '  <h3 class="fw-bold mb-0" style="font-size:15px;color:var(--le-on-surface);">Thông tin Gửi &amp; Nhận</h3>'
            + '  <span class="le-tabular" style="font-size:12px;color:var(--le-ink-nav);">Lần lấy: ' + (s.pickupAttemptCount || 0) + '/3 · Lần giao: ' + (s.attemptCount || 0) + '/3</span>'
            + '</div>'
            + '<div class="row g-3" style="font-size:13px;">'
            + '  <div class="col-12 col-sm-6">'
            + '    <p class="text-uppercase fw-semibold mb-1" style="font-size:11px;letter-spacing:0.06em;color:var(--le-muted);">Người gửi</p>'
            + '    <p class="fw-semibold mb-1">' + global.shopCommon.escapeHtml(s.senderName || '—') + ' · <span class="fw-normal le-tabular">' + global.shopCommon.escapeHtml(s.senderPhone || '—') + '</span></p>'
            + '    <p class="mb-0" style="color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(global.shopCommon.formatFullAddress(s.pickupAddress)) + '</p>'
            + '  </div>'
            + '  <div class="col-12 col-sm-6">'
            + '    <p class="text-uppercase fw-semibold mb-1" style="font-size:11px;letter-spacing:0.06em;color:var(--le-muted);">Người nhận</p>'
            + '    <p class="fw-semibold mb-1">' + global.shopCommon.escapeHtml(s.receiverName || '—') + ' · <span class="fw-normal le-tabular">' + global.shopCommon.escapeHtml(s.receiverPhone || '—') + '</span></p>'
            + '    <p class="mb-0" style="color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(global.shopCommon.formatFullAddress(s.deliveryAddress)) + '</p>'
            + '  </div>'
            + '</div>'
            + '</section>'
        );

        // Package & Pricing
        const payerText = global.shopCommon.FEE_PAYER_LABELS[s.feePayer] || s.feePayer || '—';
        parts.push(
            '<section class="p-4 border-bottom" style="border-color:var(--le-outline) !important;">'
            + '<h3 class="fw-bold mb-3" style="font-size:15px;color:var(--le-on-surface);">Kiện hàng &amp; Cước phí</h3>'
            + '<dl class="row g-2 mb-0 le-tabular" style="font-size:13px;">'
            + '  <div class="col-12 col-sm-6 d-flex justify-content-between py-1 border-bottom" style="border-color:var(--le-outline) !important;"><dt class="fw-normal" style="color:var(--le-ink-nav);">Dịch vụ</dt><dd class="fw-medium mb-0">' + global.shopCommon.escapeHtml(s.serviceTypeName || s.serviceTypeCode || '—') + '</dd></div>'
            + '  <div class="col-12 col-sm-6 d-flex justify-content-between py-1 border-bottom" style="border-color:var(--le-outline) !important;"><dt class="fw-normal" style="color:var(--le-ink-nav);">Giá trị khai báo</dt><dd class="fw-medium mb-0">' + global.shopCommon.formatVnd(s.declaredValue || 0) + '</dd></div>'
            + '  <div class="col-12 d-flex justify-content-between py-1 border-bottom" style="border-color:var(--le-outline) !important;"><dt class="fw-normal" style="color:var(--le-ink-nav);">Khối lượng</dt><dd class="fw-medium mb-0">Thực ' + global.shopCommon.formatNumber(s.actualWeightGram || 0) + 'g · Tính cước ' + global.shopCommon.formatNumber(s.chargeableWeightGram || 0) + 'g</dd></div>'
            + '  <div class="col-12 col-sm-6 d-flex justify-content-between py-1 border-bottom" style="border-color:var(--le-outline) !important;"><dt class="fw-normal" style="color:var(--le-ink-nav);">Tiền thu hộ (COD)</dt><dd class="fw-medium mb-0">' + global.shopCommon.formatVnd(s.codAmount || 0) + '</dd></div>'
            + '  <div class="col-12 col-sm-6 d-flex justify-content-between py-1 border-bottom" style="border-color:var(--le-outline) !important;"><dt class="fw-normal" style="color:var(--le-ink-nav);">Cước vận chuyển</dt><dd class="fw-medium mb-0">' + global.shopCommon.formatVnd(s.shippingFee || 0) + ' (' + payerText + ')</dd></div>'
            + '  <div class="col-12 d-flex justify-content-between pt-2"><dt class="fw-semibold">Shipper thu tại cửa</dt><dd class="fw-bold mb-0">' + global.shopCommon.formatVnd(s.amountToCollect || 0) + '</dd></div>'
            + '</dl>'
            + '</section>'
        );

        // Timeline
        parts.push('<section class="p-4"><h3 class="fw-bold mb-3" style="font-size:15px;color:var(--le-on-surface);">Hành trình vận đơn</h3>');
        if (!events.length) {
            parts.push('<p class="mb-0" style="font-size:13px;color:var(--le-muted);">Chưa có sự kiện hành trình.</p>');
        } else {
            parts.push('<ol class="le-shop-timeline" style="font-size:13px;">');
            events.forEach(function (ev, idx) {
                const meta = global.shopCommon.STATUS_META[ev.status] || { label: ev.status, dot: '' };
                const dotCls = idx === 0 && meta.dot ? meta.dot : '';
                parts.push(
                    '<li class="le-shop-timeline-item">'
                    + '<span class="le-shop-timeline-dot ' + dotCls + '"></span>'
                    + '<p class="mb-0 le-tabular" style="font-size:12px;color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(global.shopCommon.formatDateTime(ev.occurredAt)) + '</p>'
                    + '<p class="mb-0 mt-0.5 fw-semibold" style="color:var(--le-on-surface);">' + global.shopCommon.escapeHtml(meta.label) + (ev.hubName ? ' · ' + global.shopCommon.escapeHtml(ev.hubName) : '') + '</p>'
                    + (ev.note ? '<p class="mb-0 mt-0.5" style="color:var(--le-ink-nav);">' + global.shopCommon.escapeHtml(ev.note) + '</p>' : '')
                    + '</li>'
                );
            });
            parts.push('</ol>');
        }
        parts.push('</section>');

        return parts.join('');
    }

    function wireDrawerEvents(detail) {
        const s = detail.shipment;

        // Adjust COD
        const btnCod = document.getElementById('btn-drawer-cod');
        const codPanel = document.getElementById('drawer-cod-panel');
        if (btnCod && codPanel) {
            const newCodInput = document.getElementById('drawer-new-cod');
            const codPreview = document.getElementById('drawer-cod-preview');
            const codErrEl = document.getElementById('drawer-cod-error');
            const setCodErr = function (msg) {
                if (!codErrEl) return;
                if (!msg) {
                    codErrEl.textContent = '';
                    codErrEl.classList.add('d-none');
                    newCodInput.classList.remove('is-invalid');
                } else {
                    codErrEl.textContent = msg;
                    codErrEl.classList.remove('d-none');
                    newCodInput.classList.add('is-invalid');
                }
            };
            const updateCodPreview = function () {
                setCodErr('');
                const raw = (newCodInput.value || '').trim();
                const validInt = /^\d+$/.test(raw);
                const codVal = validInt ? Number(raw) : 0;
                const fee = Number(s.shippingFee || 0);
                const collect = s.feePayer === 'RECEIVER' ? codVal + fee : codVal;
                codPreview.innerHTML = 'Shipper thu tại cửa mới: <strong style="color:var(--le-on-surface);">'
                    + global.shopCommon.formatVnd(collect) + '</strong>';
            };
            updateCodPreview();
            newCodInput.addEventListener('input', updateCodPreview);

            btnCod.addEventListener('click', function () {
                codPanel.hidden = !codPanel.hidden;
                setCodErr('');
            });
            document.getElementById('btn-cod-cancel').addEventListener('click', function () {
                codPanel.hidden = true;
                setCodErr('');
            });
            document.getElementById('btn-cod-save').addEventListener('click', async function () {
                const rawCod = (newCodInput.value || '').trim();
                if (!/^\d+$/.test(rawCod)) {
                    setCodErr('Tiền thu hộ COD phải là số nguyên không âm (VNĐ).');
                    return;
                }
                const parsedCod = Number(rawCod);
                const currentCod = Math.round(Number(s.codAmount || 0));
                if (parsedCod > 50000000) {
                    setCodErr('Tiền thu hộ COD không được vượt quá 50.000.000 đ.');
                    return;
                }
                if (COD_DECREASE_ONLY_STATUSES.has(s.currentStatus) && parsedCod > currentCod) {
                    setCodErr('Đơn đã rời bưu cục gốc — chỉ được phép giảm tiền COD (tối đa ' + global.shopCommon.formatVnd(currentCod) + ').');
                    return;
                }
                setCodErr('');
                const saveBtn = this;
                saveBtn.disabled = true;
                try {
                    const res = await global.shopCommon.apiMutation('/api/shop/shipments/' + s.id + '/requests', {
                        method: 'POST',
                        body: {
                            actionType: 'ADJUST_COD',
                            newCodAmount: parsedCod,
                            reason: 'Shop adjusted COD from detail drawer'
                        }
                    });
                    if (!res.ok) {
                        const err = await global.shopCommon.parseApiError(res);
                        setCodErr(err.message);
                        global.shopCommon.showToast(err.message, 'error');
                        return;
                    }
                    global.shopCommon.showToast('Đã cập nhật tiền thu hộ COD.');
                    await openDetailDrawer(s.trackingCode);
                    await loadShipments();
                } finally {
                    saveBtn.disabled = false;
                }
            });
        }

        // Cancel Shipment
        const btnCancel = document.getElementById('btn-drawer-cancel');
        const cancelPanel = document.getElementById('drawer-cancel-panel');
        if (btnCancel && cancelPanel) {
            btnCancel.addEventListener('click', function () {
                cancelPanel.hidden = false;
                document.getElementById('drawer-cancel-reason').focus();
            });
            document.getElementById('btn-cancel-close').addEventListener('click', function () { cancelPanel.hidden = true; });
            document.getElementById('btn-cancel-close-x').addEventListener('click', function () { cancelPanel.hidden = true; });
            document.getElementById('btn-cancel-confirm').addEventListener('click', async function () {
                const reason = (document.getElementById('drawer-cancel-reason').value || '').trim();
                if (!reason) {
                    global.shopCommon.showToast('Vui lòng nhập lý do hủy vận đơn.', 'error');
                    return;
                }
                const confirmBtn = this;
                confirmBtn.disabled = true;
                try {
                    const res = await global.shopCommon.apiMutation('/api/shop/shipments/' + s.id + '/cancel', {
                        method: 'POST',
                        body: { reason: reason }
                    });
                    if (!res.ok) {
                        const err = await global.shopCommon.parseApiError(res);
                        global.shopCommon.showToast(err.message, 'error');
                        return;
                    }
                    global.shopCommon.showToast('Đã hủy vận đơn ' + s.trackingCode);
                    await openDetailDrawer(s.trackingCode);
                    await loadShipments();
                    await refreshTabCounts();
                } finally {
                    confirmBtn.disabled = false;
                }
            });
        }

        // Inline Edit Shipment (< PICKED_UP)
        const btnEdit = document.getElementById('btn-drawer-edit');
        const editPanel = document.getElementById('drawer-edit-panel');
        if (btnEdit && editPanel) {
            const provEl = document.getElementById('edit-province');
            const wardEl = document.getElementById('edit-ward');

            btnEdit.addEventListener('click', async function () {
                editPanel.hidden = !editPanel.hidden;
                if (!editPanel.hidden && provEl.options.length === 0) {
                    const provs = await ensureProvincesLoaded();
                    const curProv = s.deliveryAddress && s.deliveryAddress.provinceCode;
                    const curWard = s.deliveryAddress && s.deliveryAddress.wardCode;
                    provEl.innerHTML = provs.map(function (p) {
                        return '<option value="' + global.shopCommon.escapeHtml(p.code) + '"' + (p.code === curProv ? ' selected' : '') + '>' + global.shopCommon.escapeHtml(p.name) + '</option>';
                    }).join('');
                    await loadWardsIntoSelect(provEl.value, wardEl, curWard);
                }
            });

            provEl.addEventListener('change', function () {
                loadWardsIntoSelect(provEl.value, wardEl, '');
            });

            document.getElementById('btn-edit-close').addEventListener('click', function () { editPanel.hidden = true; });
            document.getElementById('btn-edit-save').addEventListener('click', async function () {
                const saveBtn = this;
                saveBtn.disabled = true;
                try {
                    const payload = {
                        receiverName: document.getElementById('edit-recv-name').value.trim(),
                        receiverPhone: document.getElementById('edit-recv-phone').value.trim(),
                        deliveryAddress: {
                            provinceCode: provEl.value,
                            wardCode: wardEl.value,
                            streetDetail: document.getElementById('edit-street').value.trim()
                        },
                        actualWeightGram: Number(document.getElementById('edit-weight').value) || 1,
                        lengthCm: s.lengthCm || null,
                        widthCm: s.widthCm || null,
                        heightCm: s.heightCm || null,
                        declaredValue: Number(document.getElementById('edit-declared').value) || 0,
                        codAmount: Number(document.getElementById('edit-cod').value) || 0,
                        feePayer: document.getElementById('edit-payer').value
                    };
                    const res = await global.shopCommon.apiMutation('/api/shop/shipments/' + s.id, {
                        method: 'PUT',
                        body: payload
                    });
                    if (!res.ok) {
                        const err = await global.shopCommon.parseApiError(res);
                        global.shopCommon.showToast(err.message, 'error');
                        return;
                    }
                    global.shopCommon.showToast('Đã cập nhật thông tin vận đơn.');
                    await openDetailDrawer(s.trackingCode);
                    await loadShipments();
                } finally {
                    saveBtn.disabled = false;
                }
            });
        }

        // Redeliver button
        const btnRedeliver = document.getElementById('btn-redeliver-submit');
        if (btnRedeliver) {
            btnRedeliver.addEventListener('click', async function () {
                btnRedeliver.disabled = true;
                try {
                    const note = (document.getElementById('redeliver-note').value || '').trim();
                    const res = await global.shopCommon.apiMutation('/api/shop/shipments/' + s.id + '/requests', {
                        method: 'POST',
                        body: { actionType: 'REDELIVER', reason: note || null }
                    });
                    if (!res.ok) {
                        const err = await global.shopCommon.parseApiError(res);
                        global.shopCommon.showToast(err.message, 'error');
                        return;
                    }
                    global.shopCommon.showToast('Đã gửi yêu cầu giao lại.');
                    await openDetailDrawer(s.trackingCode);
                } finally {
                    btnRedeliver.disabled = false;
                }
            });
        }

        refreshRescueCountdowns();
        if (!global.__shopRescueTicker) {
            global.__shopRescueTicker = setInterval(refreshRescueCountdowns, 1000);
        }

        // Rescue radios & H4 rescue endpoint
        const btnRescue = document.getElementById('btn-rescue-submit');
        if (btnRescue) {
            const modifyFields = document.getElementById('rescue-modify-fields');
            const radios = document.querySelectorAll('input[name="rescue_option"]');
            radios.forEach(function (r) {
                r.addEventListener('change', function () {
                    const val = r.value;
                    document.querySelectorAll('[data-rescue-card]').forEach(function (card) {
                        card.style.setProperty('border-color', card.getAttribute('data-rescue-card') === val ? 'var(--le-on-surface)' : 'var(--le-outline)', 'important');
                    });
                    if (modifyFields) {
                        modifyFields.classList.toggle('d-none', val !== 'modify');
                    }
                    if (val === 'return') {
                        btnRescue.textContent = 'Xác nhận hoàn hàng về Shop';
                    } else if (val === 'modify') {
                        btnRescue.textContent = 'Cập nhật COD & Giao lại lần cuối';
                    } else {
                        btnRescue.textContent = 'Yêu cầu giao lại lần cuối';
                    }
                });
            });
            btnRescue.addEventListener('click', async function () {
                const checked = document.querySelector('input[name="rescue_option"]:checked');
                const val = checked ? checked.value : 'return';
                const reasonInput = document.getElementById('rescue-reason');
                const reason = reasonInput ? reasonInput.value.trim() : '';
                const payload = {
                    actionType: val === 'return' ? 'CONFIRM_RETURN' : 'REDELIVER_FINAL',
                    newDeliveryAddressId: null,
                    newCodAmount: null,
                    reason: reason || (val === 'return' ? 'Shop confirmed return from rescue queue' : 'Shop requested final redelivery')
                };
                if (val === 'modify') {
                    const codInput = document.getElementById('rescue-new-cod');
                    const parsedCod = codInput ? Number(codInput.value) : NaN;
                    if (!Number.isFinite(parsedCod) || parsedCod < 0) {
                        global.shopCommon.showToast('Số tiền COD mới không hợp lệ', 'error');
                        return;
                    }
                    payload.newCodAmount = parsedCod;
                }

                btnRescue.disabled = true;
                try {
                    const res = await global.shopCommon.apiMutation('/api/shop/shipments/' + s.id + '/rescue', {
                        method: 'POST',
                        body: payload
                    });
                    if (!res.ok) {
                        const err = await global.shopCommon.parseApiError(res);
                        global.shopCommon.showToast(err.message, 'error');
                        return;
                    }
                    global.shopCommon.showToast(
                        val === 'return' ? 'Đã xác nhận hoàn hàng về Shop' : 'Đã gửi lệnh cứu đơn giao lại lần cuối'
                    );
                    await openDetailDrawer(s.trackingCode);
                    await loadShipments();
                    await refreshTabCounts();
                    await global.shopCommon.refreshSidebarRescueBadge();
                } finally {
                    btnRescue.disabled = false;
                }
            });
        }

        // C3 Reschedule form (incoming recipient)
        const rescheduleForm = document.getElementById('drawer-reschedule-form');
        if (rescheduleForm) {
            rescheduleForm.addEventListener('submit', async function (e) {
                e.preventDefault();
                const winVal = (document.getElementById('reschedule-window')?.value || '480-720').split('-');
                const startMin = Number(winVal[0]);
                const endMin = Number(winVal[1]);
                const dateVal = document.getElementById('reschedule-date')?.value || null;
                const todayVn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
                if (dateVal && dateVal < todayVn) {
                    global.shopCommon.showToast('Ngày hẹn giao hàng không được nhỏ hơn ngày hiện tại.', 'error');
                    return;
                }
                const noteVal = document.getElementById('reschedule-note')?.value?.trim() || null;
                const submitBtn = document.getElementById('btn-reschedule-submit');
                if (submitBtn) submitBtn.disabled = true;
                try {
                    const res = await global.shopCommon.apiMutation('/api/shop/shipments/' + s.id + '/reschedule', {
                        method: 'POST',
                        body: {
                            deliveryTimeWindowStart: startMin,
                            deliveryTimeWindowEnd: endMin,
                            scheduledDeliveryDate: dateVal || null,
                            note: noteVal
                        }
                    });
                    if (!res.ok) {
                        const err = await global.shopCommon.parseApiError(res);
                        global.shopCommon.showToast(err.message, 'error');
                        return;
                    }
                    global.shopCommon.showToast('Đã cập nhật khung giờ nhận hàng');
                    await openDetailDrawer(s.trackingCode);
                } finally {
                    if (submitBtn) submitBtn.disabled = false;
                }
            });
        }

        // Live GPS loader (OUT_FOR_DELIVERY)
        async function loadLiveGps() {
            const box = document.getElementById('live-gps-content');
            if (!box) return;
            box.textContent = 'Đang tải toạ độ Shipper...';
            try {
                const res = await global.apiFetch('/api/tracking/' + encodeURIComponent(s.trackingCode) + '/gps');
                if (!res.ok) {
                    box.textContent = 'Không thể lấy tín hiệu GPS lúc này.';
                    return;
                }
                const gps = await res.json();
                if (!gps || !gps.active || gps.lat == null || gps.lng == null) {
                    box.textContent = 'Tuyến giao hiện chưa kích hoạt phát toạ độ GPS trực tuyến.';
                    return;
                }
                box.innerHTML =
                    '<div class="d-flex flex-wrap justify-content-between gap-2 le-tabular">'
                    + '  <span><strong style="color:var(--le-on-surface);">Toạ độ Shipper:</strong> '
                    +      Number(gps.lat).toFixed(5) + ', ' + Number(gps.lng).toFixed(5) + '</span>'
                    + '  <span>Cập nhật: ' + global.shopCommon.escapeHtml(global.shopCommon.formatDateTime(gps.updatedAt)) + '</span>'
                    + '</div>'
                    + (gps.destinationLat != null && gps.destinationLng != null
                        ? '<div class="mt-1 le-tabular" style="font-size:12px;">Điểm giao dự kiến: '
                            + Number(gps.destinationLat).toFixed(5) + ', ' + Number(gps.destinationLng).toFixed(5) + '</div>'
                        : '');
            } catch (_) {
                box.textContent = 'Lỗi kết nối khi đọc vị trí GPS.';
            }
        }
        const refreshGpsBtn = document.getElementById('btn-refresh-live-gps');
        if (refreshGpsBtn) {
            refreshGpsBtn.addEventListener('click', loadLiveGps);
            loadLiveGps();
        }
    }

    async function openDetailDrawer(trackingCode) {
        const drawer = document.getElementById('shipment-detail-drawer');
        const body = document.getElementById('drawer-body-content');
        const titleEl = document.getElementById('drawer-tracking-title');
        const badgeEl = document.getElementById('drawer-status-badge');
        if (!drawer || !body) return;

        const printBtn = document.getElementById('drawer-print-a6');
        if (printBtn) {
            printBtn.classList.toggle('d-none', activeScope === 'incoming');
        }
        drawer.hidden = false;
        titleEl.textContent = trackingCode;
        badgeEl.innerHTML = '';
        body.innerHTML = '<div class="p-5 text-center" style="color:var(--le-muted);">'
            + '<span class="spinner-border spinner-border-sm text-danger me-2" role="status" aria-hidden="true"></span>Đang tải chi tiết vận đơn...</div>';

        try {
            const res = await global.apiFetch('/api/shop/shipments/code/' + encodeURIComponent(trackingCode));
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                body.innerHTML = '<div class="p-4"><div class="alert alert-danger mb-0">' + global.shopCommon.escapeHtml(err.message) + '</div></div>';
                return;
            }
            currentDetail = await res.json();
            const s = currentDetail.shipment;
            titleEl.textContent = s.trackingCode;
            badgeEl.innerHTML = global.shopCommon.renderStatusBadge(s.currentStatus);
            body.innerHTML = buildDrawerHtml(currentDetail);
            wireDrawerEvents(currentDetail);
            global.shopCommon.renderLucide();
        } catch (_) {
            body.innerHTML = '<div class="p-4"><div class="alert alert-danger mb-0">Không thể tải chi tiết vận đơn.</div></div>';
        }
    }

    function closeDetailDrawer() {
        const drawer = document.getElementById('shipment-detail-drawer');
        if (drawer) drawer.hidden = true;
        currentDetail = null;
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        const initialTab = mainEl ? (mainEl.getAttribute('data-initial-tab') || '') : '';
        const initialStatus = mainEl ? (mainEl.getAttribute('data-initial-status') || '') : '';
        const initialCode = mainEl ? (mainEl.getAttribute('data-initial-code') || '') : '';
        const initialOpen = mainEl ? (mainEl.getAttribute('data-initial-open') || '') : '';

        if (initialTab) activeTab = initialTab;
        if (initialStatus) document.getElementById('filter-status').value = initialStatus;
        if (initialCode) document.getElementById('filter-tracking-code').value = initialCode;

        document.querySelectorAll('[data-scope]').forEach(function (scopeBtn) {
            scopeBtn.addEventListener('click', function () {
                const nextScope = scopeBtn.getAttribute('data-scope') || 'outgoing';
                if (nextScope === activeScope) return;
                activeScope = nextScope;
                activeTab = 'all';
                currentPage = 0;
                document.getElementById('filter-status').value = '';
                document.querySelectorAll('[data-scope]').forEach(function (b) {
                    const active = b === scopeBtn;
                    b.classList.toggle('le-shop-btn-primary', active);
                    b.classList.toggle('le-shop-btn-outline', !active);
                    b.classList.toggle('border-0', !active);
                    b.setAttribute('aria-selected', active ? 'true' : 'false');
                });
                const rescueTabBtn = document.querySelector('[data-tab="rescue"]');
                if (rescueTabBtn) {
                    rescueTabBtn.classList.toggle('d-none', activeScope === 'incoming');
                }
                document.querySelectorAll('[data-tab]').forEach(function (b) {
                    const isAll = b.getAttribute('data-tab') === 'all';
                    b.classList.toggle('is-active', isAll);
                    b.setAttribute('aria-selected', isAll ? 'true' : 'false');
                });
                refreshTabCounts();
                syncScopeHeaders();
                loadShipments();
            });
        });

        document.querySelectorAll('[data-tab]').forEach(function (tabBtn) {
            const tabKey = tabBtn.getAttribute('data-tab');
            tabBtn.classList.toggle('is-active', tabKey === activeTab);
            tabBtn.setAttribute('aria-selected', tabKey === activeTab ? 'true' : 'false');

            tabBtn.addEventListener('click', function () {
                activeTab = tabKey;
                currentPage = 0;
                document.getElementById('filter-status').value = '';
                document.querySelectorAll('[data-tab]').forEach(function (b) {
                    const active = b === tabBtn;
                    b.classList.toggle('is-active', active);
                    b.setAttribute('aria-selected', active ? 'true' : 'false');
                });
                loadShipments();
            });
        });

        document.getElementById('shipments-filter-form').addEventListener('submit', function (e) {
            e.preventDefault();
            currentPage = 0;
            loadShipments();
        });

        const clearAllFilters = function () {
            document.getElementById('filter-tracking-code').value = '';
            document.getElementById('filter-status').value = '';
            document.getElementById('filter-from-date').value = '';
            document.getElementById('filter-to-date').value = '';
            activeTab = 'all';
            currentPage = 0;
            document.querySelectorAll('[data-tab]').forEach(function (b) {
                const isAll = b.getAttribute('data-tab') === 'all';
                b.classList.toggle('is-active', isAll);
                b.setAttribute('aria-selected', isAll ? 'true' : 'false');
            });
            loadShipments();
        };

        document.getElementById('btn-reset-filters').addEventListener('click', clearAllFilters);
        document.getElementById('btn-empty-clear-filters').addEventListener('click', clearAllFilters);

        document.getElementById('drawer-close-btn').addEventListener('click', closeDetailDrawer);
        document.getElementById('shipment-detail-drawer').addEventListener('click', function (e) {
            if (e.target.id === 'shipment-detail-drawer') closeDetailDrawer();
        });
        document.addEventListener('keydown', function (e) {
            const drawer = document.getElementById('shipment-detail-drawer');
            if (e.key === 'Escape' && drawer && !drawer.hidden) closeDetailDrawer();
        });

        document.getElementById('drawer-copy-code').addEventListener('click', function () {
            const code = document.getElementById('drawer-tracking-title').textContent.trim();
            if (code && code !== '—') global.shopCommon.copyText(code, 'Đã sao chép mã ' + code);
        });
        document.getElementById('drawer-print-a6').addEventListener('click', function () {
            if (currentDetail) global.shopCommon.openA6LabelModal(currentDetail);
        });

        refreshTabCounts();
        syncScopeHeaders();
        loadShipments();

        if (initialOpen) {
            openDetailDrawer(initialOpen);
        }
    });
})(window);

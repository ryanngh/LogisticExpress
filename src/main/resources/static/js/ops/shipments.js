(function (global) {
    'use strict';

    const WAITING_PICKUP = new Set(['CREATED', 'PICKUP_ASSIGNED']);
    const IN_TRANSIT_STAGE = new Set(['AT_ORIGIN_HUB', 'IN_LINEHAUL', 'AT_DEST_HUB']);
    const DELIVERING_STAGE = new Set(['OUT_FOR_DELIVERY']);
    const PROBLEM_STAGE = new Set(['DELIVERY_FAILED', 'REFUSED', 'ON_HOLD_FOR_RETURN']);
    const RETURN_STAGE = new Set(['ON_HOLD_FOR_RETURN', 'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'RETURNED']);
    const TERMINAL_STAGE = new Set(['DELIVERED', 'RETURNED', 'CANCELLED']);
    const EXTRA_STATUSES = new Set([
        'AT_ORIGIN_HUB', 'AT_DEST_HUB', 'REFUSED', 'ON_HOLD_FOR_RETURN',
        'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'CANCELLED'
    ]);
    const HIGH_COD_THRESHOLD = 5000000;
    const OVERDUE_MS = 48 * 60 * 60 * 1000;

    let currentItems = [];
    let currentPage = 0;
    let pageSize = 20;
    let totalPages = 0;
    let totalElements = 0;

    let canAssign = false;
    let canIntake = false;
    let isAdmin = false;
    let isHubScoped = false;
    let staffHubId = '';
    let hubsLoaded = false;

    let assignPickupModalInstance = null;
    let intakeModalInstance = null;
    let tooltipInstances = [];

    function refreshIcons() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }
    }

    function initTooltips() {
        tooltipInstances.forEach(function (t) {
            try { t.dispose(); } catch (_) { /* ignore */ }
        });
        tooltipInstances = [];
        if (!global.bootstrap || !global.bootstrap.Tooltip) return;
        document.querySelectorAll('[data-ship-tooltip]:not([data-bs-toggle])').forEach(function (el) {
            tooltipInstances.push(new global.bootstrap.Tooltip(el, {
                trigger: 'hover focus',
                placement: 'top'
            }));
        });
    }

    function showPageAlert(type, message) {
        global.opsCommon.showToast(message, type);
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

    function formatShortAddress(addr) {
        if (!addr) return '—';
        return [addr.wardName, addr.provinceName].filter(Boolean).join(', ') || addr.rawText || '—';
    }

    function formatFullAddress(addr) {
        if (!addr) return '—';
        return [addr.streetDetail, addr.wardName, addr.provinceName].filter(Boolean).join(', ') || addr.rawText || '—';
    }

    function formatDateTimeCompact(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            if (isNaN(d.getTime())) return String(iso);
            const timePart = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
            const datePart = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
            return timePart + ' · ' + datePart;
        } catch (_) {
            return String(iso);
        }
    }

    function formatRelativeTime(iso) {
        if (!iso) return '';
        const ts = new Date(iso).getTime();
        if (isNaN(ts)) return '';
        const diffMs = Date.now() - ts;
        if (diffMs < 60000) return 'Vừa xong';
        const mins = Math.floor(diffMs / 60000);
        if (mins < 60) return mins + ' phút trước';
        const hours = Math.floor(mins / 60);
        if (hours < 24) return hours + ' giờ trước';
        const days = Math.floor(hours / 24);
        return days + ' ngày trước';
    }

    function classifyLocation(s) {
        const st = s.currentStatus;
        if (st === 'PICKUP_ASSIGNED' || st === 'PICKED_UP' || st === 'OUT_FOR_DELIVERY' || st === 'IN_RETURN_TRANSIT') {
            return 'SHIPPER';
        }
        if (s.currentHubId) {
            if ((s.destHubId && s.currentHubId === s.destHubId) || st === 'AT_DEST_HUB') {
                return 'DEST_HUB';
            }
            if ((s.originHubId && s.currentHubId === s.originHubId) || st === 'AT_ORIGIN_HUB') {
                return 'ORIGIN_HUB';
            }
            return 'TRANSIT_HUB';
        }
        if (st === 'IN_LINEHAUL') return 'TRANSIT_HUB';
        if (st === 'AT_ORIGIN_HUB') return 'ORIGIN_HUB';
        if (st === 'AT_DEST_HUB') return 'DEST_HUB';
        return 'OTHER';
    }

    function describeShipmentState(s) {
        const st = s.currentStatus;
        let orderLabel = st || 'Không rõ';
        let orderCls = 'le-badge-neutral';
        let locationLabel = 'Chưa xác định';
        let locationPillCls = '';
        let deliveryLabel = 'Chưa giao';

        switch (st) {
            case 'CREATED':
                orderLabel = 'Mới tạo';
                orderCls = 'le-badge-neutral';
                locationLabel = 'Chờ lấy tại Shop';
                deliveryLabel = 'Chưa giao';
                break;
            case 'PICKUP_ASSIGNED':
                orderLabel = 'Chờ lấy hàng';
                orderCls = 'le-badge-info';
                locationLabel = 'Đang ở Shipper (đi lấy)';
                locationPillCls = 'is-shipper';
                deliveryLabel = 'Chưa giao';
                break;
            case 'PICKED_UP':
                orderLabel = 'Đã lấy hàng';
                orderCls = 'le-badge-info';
                locationLabel = 'Đang ở Shipper';
                locationPillCls = 'is-shipper';
                deliveryLabel = 'Chưa giao';
                break;
            case 'AT_ORIGIN_HUB':
                orderLabel = 'Tại Hub gốc';
                orderCls = 'le-badge-teal';
                locationLabel = s.currentHubName || s.originHubName || 'Hub gốc';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Chưa giao';
                break;
            case 'IN_LINEHAUL':
                orderLabel = 'Đang trung chuyển';
                orderCls = 'le-badge-info';
                locationLabel = s.currentHubName || 'Hub trung chuyển';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Chưa giao';
                break;
            case 'AT_DEST_HUB':
                orderLabel = 'Tại Hub đích';
                orderCls = 'le-badge-teal';
                locationLabel = s.currentHubName || s.destHubName || 'Hub đích';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Chưa giao';
                break;
            case 'OUT_FOR_DELIVERY':
                orderLabel = 'Đang giao hàng';
                orderCls = 'le-badge-warning';
                locationLabel = 'Đang ở Shipper';
                locationPillCls = 'is-shipper';
                deliveryLabel = 'Đang giao';
                break;
            case 'DELIVERED':
                orderLabel = 'Giao thành công';
                orderCls = 'le-badge-success';
                locationLabel = 'Đã giao người nhận';
                locationPillCls = 'is-done';
                deliveryLabel = 'Giao thành công';
                break;
            case 'DELIVERY_FAILED':
                orderLabel = 'Giao thất bại';
                orderCls = 'le-badge-danger';
                locationLabel = s.currentHubName || s.destHubName || 'Hub đích';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Giao thất bại';
                break;
            case 'REFUSED':
                orderLabel = 'Khách từ chối';
                orderCls = 'le-badge-danger';
                locationLabel = s.currentHubName || s.destHubName || 'Hub đích';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Giao thất bại';
                break;
            case 'ON_HOLD_FOR_RETURN':
                orderLabel = 'Chờ cứu đơn';
                orderCls = 'le-badge-warning';
                locationLabel = s.currentHubName || s.destHubName || 'Hub đích';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Hoàn hàng';
                break;
            case 'RETURN_INITIATED':
                orderLabel = 'Bắt đầu hoàn';
                orderCls = 'le-badge-warning';
                locationLabel = s.currentHubName || s.destHubName || 'Hub đích';
                locationPillCls = 'is-at-hub';
                deliveryLabel = 'Hoàn hàng';
                break;
            case 'IN_RETURN_TRANSIT':
                orderLabel = 'Đang hoàn hàng';
                orderCls = 'le-badge-warning';
                locationLabel = s.currentHubName || 'Đang ở Shipper hoàn';
                locationPillCls = 'is-shipper';
                deliveryLabel = 'Hoàn hàng';
                break;
            case 'RETURNED':
                orderLabel = 'Đã hoàn Shop';
                orderCls = 'le-badge-neutral';
                locationLabel = 'Đã trả về Shop';
                deliveryLabel = 'Đã hoàn';
                break;
            case 'CANCELLED':
                orderLabel = 'Đã hủy';
                orderCls = 'le-badge-neutral';
                locationLabel = 'Đã hủy đơn';
                deliveryLabel = 'Đã hủy';
                break;
        }

        return {
            orderLabel: orderLabel,
            orderCls: orderCls,
            locationLabel: locationLabel,
            locationPillCls: locationPillCls,
            deliveryLabel: deliveryLabel
        };
    }

    function getVisibleItems() {
        const locFilter = document.getElementById('f-location')?.value || '';
        const noteEl = document.getElementById('location-filter-note');
        const noteTextEl = document.getElementById('location-filter-note-text');

        if (!locFilter) {
            if (noteEl) noteEl.classList.add('d-none');
            return currentItems;
        }

        const filtered = currentItems.filter(function (s) {
            return classifyLocation(s) === locFilter;
        });

        if (noteEl && noteTextEl) {
            noteTextEl.textContent = 'Đang lọc vị trí hiện tại trên trang này (' + filtered.length + '/' + currentItems.length + ' đơn). API tìm kiếm chưa hỗ trợ lọc vị trí trên toàn bộ cơ sở dữ liệu.';
            noteEl.classList.remove('d-none');
        }
        return filtered;
    }

    function syncStatusPills(statusVal) {
        const val = statusVal || '';
        document.querySelectorAll('[data-status-pill]').forEach(function (btn) {
            btn.classList.toggle('is-active', btn.getAttribute('data-status-pill') === val);
        });

        const extraBtn = document.getElementById('btn-extra-status-dropdown');
        if (extraBtn) {
            const isExtra = EXTRA_STATUSES.has(val);
            extraBtn.classList.toggle('is-active', isExtra);
            if (isExtra) {
                const matched = document.querySelector('[data-extra-status="' + val + '"]');
                extraBtn.textContent = matched ? matched.textContent : 'Thêm trạng thái';
            } else {
                extraBtn.textContent = 'Thêm trạng thái';
            }
        }
    }

    function updateKpis(visibleItems) {
        const c = global.opsCommon;
        const items = Array.isArray(visibleItems) ? visibleItems : currentItems;
        const locActive = Boolean(document.getElementById('f-location')?.value);

        let createdCount = 0;
        let assignedPickupCount = 0;
        let pickedUpCount = 0;
        let inTransitCount = 0;
        let deliveringCount = 0;
        let totalCod = 0;
        let totalFee = 0;

        items.forEach(function (s) {
            const st = s.currentStatus;
            if (st === 'CREATED') createdCount++;
            else if (st === 'PICKUP_ASSIGNED') assignedPickupCount++;
            else if (st === 'PICKED_UP') pickedUpCount++;
            else if (IN_TRANSIT_STAGE.has(st)) inTransitCount++;
            else if (DELIVERING_STAGE.has(st)) deliveringCount++;

            if (st !== 'CANCELLED' && st !== 'RETURNED') {
                totalCod += Number(s.codAmount || 0);
            }
            totalFee += Number(s.shippingFee || 0);
        });

        const waitingPickup = createdCount + assignedPickupCount;
        const transitAndDelivering = inTransitCount + deliveringCount;

        const set = function (id, txt) {
            const el = document.getElementById(id);
            if (el) el.textContent = txt;
        };

        set('stat-ship-total', c.formatNumber(locActive ? items.length : totalElements));
        set('stat-ship-page-hint', locActive
            ? ('Lọc vị trí: ' + items.length + '/' + currentItems.length + ' đơn (Trang ' + (totalPages > 0 ? (currentPage + 1) : 0) + '/' + totalPages + ')')
            : ('Trang ' + (totalPages > 0 ? (currentPage + 1) : 0) + ' / ' + totalPages));

        set('stat-ship-pickup', c.formatNumber(waitingPickup));
        set('stat-ship-pickup-sub', 'Mới tạo: ' + createdCount + ' · Đã gán: ' + assignedPickupCount + ' (trang này)');

        set('stat-ship-pickedup', c.formatNumber(pickedUpCount));
        set('stat-ship-pickedup-sub', 'Shipper đã lấy · Chờ quét nhập Hub gốc');

        set('stat-ship-transit', c.formatNumber(transitAndDelivering));
        set('stat-ship-transit-sub', 'Vận chuyển: ' + inTransitCount + ' · Đang giao: ' + deliveringCount + ' (trang này)');

        set('stat-ship-cod', c.formatVnd(totalCod));
        set('stat-ship-fee', 'Tổng tiền COD của các vận đơn trong danh sách · Cước: ' + c.formatVnd(totalFee));
    }

    function copyTrackingCode(code, triggerBtn) {
        if (!code) return;
        const applyFeedback = function () {
            if (triggerBtn) {
                triggerBtn.classList.add('is-copied');
                triggerBtn.innerHTML = '<i data-lucide="check" style="width:13px;height:13px;" aria-hidden="true"></i>';
                refreshIcons();
                global.setTimeout(function () {
                    triggerBtn.classList.remove('is-copied');
                    triggerBtn.innerHTML = '<i data-lucide="copy" style="width:13px;height:13px;" aria-hidden="true"></i>';
                    refreshIcons();
                }, 1500);
            } else {
                showPageAlert('success', 'Đã sao chép mã vận đơn ' + code + ' vào bộ nhớ tạm.');
            }
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(code).then(applyFeedback).catch(function () {
                fallbackCopyText(code);
                applyFeedback();
            });
        } else {
            fallbackCopyText(code);
            applyFeedback();
        }
    }

    function fallbackCopyText(text) {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
        } catch (_) { /* ignore */ }
    }

    function renderTable() {
        const tbody = document.getElementById('shipments-table-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const items = getVisibleItems();
        updateKpis(items);

        if (!items || items.length === 0) {
            const hasFilter = Boolean(
                document.getElementById('f-tracking-code')?.value.trim() ||
                document.getElementById('f-status')?.value ||
                document.getElementById('f-location')?.value ||
                document.getElementById('f-from-date')?.value ||
                document.getElementById('f-to-date')?.value
            );
            tbody.innerHTML =
                '<tr><td colspan="8" class="text-center py-5">' +
                '<div class="fw-semibold mb-1">' + (hasFilter ? 'Không tìm thấy vận đơn phù hợp' : 'Chưa có vận đơn nào trong hệ thống') + '</div>' +
                '<div class="small text-muted mb-3">' + (hasFilter ? 'Thử thay đổi mã vận đơn, trạng thái, vị trí hoặc khoảng thời gian tìm kiếm.' : 'Vận đơn do Shop tạo mới sẽ tự động xuất hiện tại đây.') + '</div>' +
                (hasFilter ? '<button type="button" class="le-btn le-btn-tertiary" data-action="clear-filters">Xóa toàn bộ bộ lọc</button>' : '') +
                '</td></tr>';
            initTooltips();
            return;
        }

        const nowMs = Date.now();
        tbody.innerHTML = items.map(function (s) {
            const detailUrl = '/ops/shipments/' + encodeURIComponent(s.trackingCode);
            const historyUrl = detailUrl + '?tab=events';
            const feePayerLabel = s.feePayer === 'RECEIVER' ? 'Người nhận trả cước' : 'Shop trả cước';
            const weightText = s.chargeableWeightGram ? (c.formatNumber(s.chargeableWeightGram) + ' g') : '—';
            const stateMeta = describeShipmentState(s);

            const actions = Array.isArray(s.allowedActions) ? s.allowedActions : [];
            const showAssign = canAssign && actions.includes('ASSIGN_PICKUP');
            const showIntake = canIntake && actions.includes('RECEIVE_AT_ORIGIN');

            // Primary inline action button (max 1 contextual action + detail + more dropdown)
            let quickOpBtn = '';
            if (showAssign) {
                quickOpBtn = '<button type="button" class="le-btn-icon" data-action="assign-pickup" data-id="' + esc(s.id) + '" ' +
                    'data-ship-tooltip="1" title="Điều phối Shipper" aria-label="Điều phối Shipper">' +
                    '<i data-lucide="user-check" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                '</button>';
            } else if (showIntake) {
                quickOpBtn = '<button type="button" class="le-btn-icon" data-action="intake" data-id="' + esc(s.id) + '" ' +
                    'data-ship-tooltip="1" title="Tiếp nhận hàng từ khách" aria-label="Tiếp nhận hàng từ khách">' +
                    '<i data-lucide="package-check" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                '</button>';
            }

            // Secondary menu items inside '...'
            const extraMenuItems = [
                '<li><a class="dropdown-item" href="' + detailUrl + '"><i data-lucide="eye" style="width:14px;height:14px;" aria-hidden="true"></i><span>Xem chi tiết</span></a></li>',
                '<li><a class="dropdown-item" href="' + historyUrl + '"><i data-lucide="history" style="width:14px;height:14px;" aria-hidden="true"></i><span>Xem lịch sử vận đơn</span></a></li>',
                '<li><button type="button" class="dropdown-item" data-action="copy-code" data-code="' + esc(s.trackingCode) + '"><i data-lucide="copy" style="width:14px;height:14px;" aria-hidden="true"></i><span>Sao chép mã vận đơn</span></button></li>'
            ];
            if (showAssign) {
                extraMenuItems.push('<li><hr class="dropdown-divider my-1"></li>');
                extraMenuItems.push('<li><button type="button" class="dropdown-item" data-action="assign-pickup" data-id="' + esc(s.id) + '"><i data-lucide="user-check" style="width:14px;height:14px;" aria-hidden="true"></i><span>Điều phối Shipper</span></button></li>');
            }
            if (showIntake) {
                if (!showAssign) extraMenuItems.push('<li><hr class="dropdown-divider my-1"></li>');
                extraMenuItems.push('<li><button type="button" class="dropdown-item" data-action="intake" data-id="' + esc(s.id) + '"><i data-lucide="package-check" style="width:14px;height:14px;" aria-hidden="true"></i><span>Tiếp nhận hàng từ khách</span></button></li>');
            }

            // COD emphasis rule: neutral when 0; dark normal when >0; highlight red/wine only for large COD (>= 5tr) or problem/return orders
            const codVal = Number(s.codAmount || 0);
            const isCodAlert = codVal > 0 && (codVal >= HIGH_COD_THRESHOLD || PROBLEM_STAGE.has(s.currentStatus));
            const codColor = codVal <= 0
                ? 'var(--le-muted)'
                : (isCodAlert ? 'var(--le-primary-hover)' : 'var(--le-on-surface)');

            const isOverdueOpen = !TERMINAL_STAGE.has(s.currentStatus) && s.createdAt && (nowMs - new Date(s.createdAt).getTime()) > OVERDUE_MS;
            const relAge = formatRelativeTime(s.createdAt);

            return '<tr>' +
                // 1. Mã vận đơn & Dịch vụ
                '<td><input type="checkbox" class="form-check-input ship-row-chk" value="' + esc(s.trackingCode) + '" aria-label="Chọn vận đơn ' + esc(s.trackingCode) + '"></td>' +
                '<td>' +
                    '<div class="le-ship-code-row">' +
                        '<a href="' + detailUrl + '" class="fw-bold font-monospace text-decoration-none" style="color:var(--le-primary-hover);">' +
                            esc(s.trackingCode) +
                        '</a>' +
                        '<button type="button" class="le-copy-inline-btn" data-action="copy-code" data-code="' + esc(s.trackingCode) + '" ' +
                                'data-ship-tooltip="1" title="Sao chép mã vận đơn" aria-label="Sao chép mã vận đơn ' + esc(s.trackingCode) + '">' +
                            '<i data-lucide="copy" style="width:13px;height:13px;" aria-hidden="true"></i>' +
                        '</button>' +
                    '</div>' +
                    '<div class="small text-muted mt-1">' + esc(s.serviceTypeName || s.serviceTypeCode || '—') + ' · <span class="le-tabular">' + esc(weightText) + '</span></div>' +
                '</td>' +
                // 2. Người gửi – Người nhận (2 block rõ ràng)
                '<td>' +
                    '<div class="le-party-block">' +
                        '<div class="le-party-label">Người gửi</div>' +
                        '<div class="small"><span class="fw-semibold">' + esc(s.senderName || '—') + '</span> · <span class="text-muted le-tabular">' + esc(s.senderPhone || '—') + '</span></div>' +
                    '</div>' +
                    '<div class="le-party-block">' +
                        '<div class="le-party-label">Người nhận</div>' +
                        '<div class="small"><span class="fw-semibold">' + esc(s.receiverName || '—') + '</span> · <span class="text-muted le-tabular">' + esc(s.receiverPhone || '—') + '</span></div>' +
                        '<div class="small text-muted text-truncate" style="max-width:250px;" title="' + esc(formatFullAddress(s.deliveryAddress)) + '">' +
                            esc(formatShortAddress(s.deliveryAddress)) +
                        '</div>' +
                    '</div>' +
                '</td>' +
                // 3. Tuyến Hub (nhấn mạnh Vị trí hiện tại)
                '<td>' +
                    '<div class="small text-muted">Hub gốc: <span class="text-dark">' + esc(s.originHubName || 'Chưa rõ') + '</span></div>' +
                    '<div class="small text-muted">Hub đích: <span class="text-dark">' + esc(s.destHubName || 'Chưa rõ') + '</span></div>' +
                    '<div class="le-hub-current-pill ' + stateMeta.locationPillCls + '">' +
                        '<i data-lucide="map-pin" style="width:11px;height:11px;" aria-hidden="true"></i>' +
                        '<span>Hiện tại: ' + esc(stateMeta.locationLabel) + '</span>' +
                    '</div>' +
                '</td>' +
                // 4. Trạng thái (Tách Trạng thái vận đơn / Vị trí / Giao hàng)
                '<td>' +
                    '<div class="le-status-stack">' +
                        '<span class="le-badge ' + stateMeta.orderCls + '">' + esc(stateMeta.orderLabel) + '</span>' +
                        (s.currentStatus === 'ON_HOLD_FOR_RETURN' && s.rescueDeadline
                            ? '<div class="mt-1"><span class="le-badge le-badge-danger le-tabular" style="font-size:10.5px;" data-rescue-deadline="' + esc(s.rescueDeadline) + '" data-server-time="' + esc(s.serverTime || '') + '">Cứu đơn: --:--:--</span></div>'
                            : '') +
                        '<div class="le-status-meta">Vị trí: <strong class="text-dark">' + esc(stateMeta.locationLabel) + '</strong></div>' +
                        '<div class="le-status-meta">Giao hàng: ' + esc(stateMeta.deliveryLabel) + '</div>' +
                    '</div>' +
                '</td>' +
                // 5. COD & Cước phí
                '<td class="text-end le-tabular">' +
                    '<div class="fw-bold" style="color:' + codColor + ';">' + esc(c.formatVnd(codVal)) + '</div>' +
                    '<div style="font-size:11px;color:var(--le-muted);">COD thu hộ</div>' +
                    '<div class="small text-muted mt-1">Cước vận chuyển: <span class="text-dark fw-semibold">' + esc(c.formatVnd(s.shippingFee)) + '</span></div>' +
                    '<div style="font-size:11px;color:var(--le-muted);">' + esc(feePayerLabel) + '</div>' +
                '</td>' +
                // 6. Thời gian tạo + Cảnh báo SLA theo serverTime
                '<td class="small le-tabular">' +
                    '<div class="fw-semibold text-dark">' + esc(formatDateTimeCompact(s.createdAt)) + '</div>' +
                    (relAge ? '<div class="text-muted mt-1" style="font-size:11px;">' + esc(relAge) + '</div>' : '') +
                    renderSlaBadgeHtml(s, esc) +
                '</td>' +
                // 7. Thao tác (tooltip rõ ràng + menu ...)
                '<td class="text-end">' +
                    '<div class="d-inline-flex align-items-center gap-1">' +
                        quickOpBtn +
                        '<a href="' + detailUrl + '" class="le-btn-icon" data-ship-tooltip="1" title="Xem chi tiết" aria-label="Xem chi tiết vận đơn">' +
                            '<i data-lucide="eye" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                        '</a>' +
                        '<div class="dropdown">' +
                            '<button type="button" class="le-btn-icon" data-bs-toggle="dropdown" aria-expanded="false" ' +
                                    'title="Thao tác khác" aria-label="Thao tác khác">' +
                                '<i data-lucide="more-vertical" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                            '</button>' +
                            '<ul class="dropdown-menu dropdown-menu-end le-dropdown-menu-compact">' +
                                extraMenuItems.join('') +
                            '</ul>' +
                        '</div>' +
                    '</div>' +
                '</td>' +
            '</tr>';
        }).join('');

        refreshIcons();
        initTooltips();
        tickOpsRescueBadges();
        syncBatchPrintSelection();
    }

    function syncBatchPrintSelection() {
        const checked = document.querySelectorAll('.ship-row-chk:checked');
        const btn = document.getElementById('btn-batch-print-a6');
        const cnt = document.getElementById('batch-a6-count');
        if (cnt) cnt.textContent = String(checked.length);
        if (btn) btn.classList.toggle('d-none', checked.length === 0);
    }

    function buildA6LabelHtml(detail, esc, c) {
        const s = detail.shipment || {};
        const origin = s.originHubName || (s.pickupAddress && s.pickupAddress.provinceName) || 'Gốc';
        const dest = s.destHubName || (s.deliveryAddress && s.deliveryAddress.provinceName) || 'Đích';
        const payer = s.feePayer === 'RECEIVER' ? 'NN trả cước' : 'Shop trả cước';
        const barcode = detail.barcodeBase64 ? ('<img src="data:image/png;base64,' + detail.barcodeBase64 + '" alt="Barcode" class="le-a6-barcode-img mx-auto">') : '';
        const qr = detail.qrCodeBase64 ? ('<img src="data:image/png;base64,' + detail.qrCodeBase64 + '" alt="QR Code" class="le-a6-qr-img">') : '';
        return '<div class="le-a6-sheet">' +
            '<div class="d-flex justify-content-between align-items-center pb-1 mb-1" style="border-bottom:1.5px solid #000;">' +
                '<div><div class="fw-bold" style="font-size:13px;">UTE EXPRESS</div><div style="font-size:10px;text-transform:uppercase;">' + esc(s.serviceTypeName || s.serviceTypeCode || 'TIÊU CHUẨN') + '</div></div>' +
                '<div class="text-end"><div class="fw-bold font-monospace" style="font-size:11px;">' + esc(s.trackingCode) + '</div></div>' +
            '</div>' +
            '<div class="text-center py-1">' + barcode + '<div class="fw-bold font-monospace mt-1" style="font-size:12px;">' + esc(s.trackingCode) + '</div></div>' +
            '<div class="text-center py-1 my-1 fw-bold" style="border-top:1.5px solid #000;border-bottom:1.5px solid #000;font-size:12px;">' + esc(origin) + ' &rarr; ' + esc(dest) + '</div>' +
            '<div style="font-size:10.5px;">' +
                '<div class="pb-1 mb-1" style="border-bottom:1px solid #000;"><strong>TỪ:</strong> ' + esc(s.senderName || '—') + ' · ' + esc(s.senderPhone || '—') + '<div>' + esc(formatFullAddress(s.pickupAddress)) + '</div></div>' +
                '<div class="pb-1 mb-1" style="border-bottom:1px solid #000;"><strong>ĐẾN:</strong> ' + esc(s.receiverName || '—') + ' · ' + esc(s.receiverPhone || '—') + '<div>' + esc(formatFullAddress(s.deliveryAddress)) + '</div></div>' +
            '</div>' +
            '<div class="d-flex justify-content-between align-items-center gap-2 pt-1">' +
                '<div style="font-size:10px;"><div class="fw-bold text-uppercase" style="font-size:9px;">Thu hộ COD: ' + esc(c.formatVnd(s.codAmount || 0)) + '</div>' +
                '<div class="fw-bold" style="font-size:16px;line-height:1.15;">' + esc(c.formatVnd(s.amountToCollect || 0)) + '</div>' +
                '<div style="font-size:9.5px;">KL: ' + esc(c.formatNumber(s.chargeableWeightGram || 0)) + ' g · ' + esc(payer) + '</div></div>' +
                qr +
            '</div>' +
        '</div>';
    }

    let opsBatchA6Modal = null;
    async function openBatchPrintA6Modal() {
        const codes = Array.from(document.querySelectorAll('.ship-row-chk:checked')).map(function (el) { return el.value; }).filter(Boolean);
        if (codes.length === 0) return;
        const btn = document.getElementById('btn-batch-print-a6');
        if (btn) btn.disabled = true;
        try {
            const details = await Promise.all(codes.map(async function (code) {
                const res = await global.apiFetch('/api/ops/shipments/code/' + encodeURIComponent(code));
                return res.ok ? await res.json() : null;
            }));
            const valid = details.filter(Boolean);
            if (valid.length === 0) {
                showPageAlert('danger', 'Không tải được dữ liệu tem cho các đơn đã chọn.');
                return;
            }
            const esc = global.opsCommon.escapeHtml;
            const html = valid.map(function (d) { return buildA6LabelHtml(d, esc, global.opsCommon); }).join('');
            const printRoot = document.getElementById('batch-a6-print-root');
            const preview = document.getElementById('ops-batch-a6-preview');
            if (printRoot) printRoot.innerHTML = html;
            if (preview) preview.innerHTML = html;
            if (!opsBatchA6Modal && global.bootstrap) {
                const el = document.getElementById('opsBatchA6Modal');
                if (el) opsBatchA6Modal = new global.bootstrap.Modal(el);
            }
            opsBatchA6Modal?.show();
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    function formatOpsHms(sec) {
        const clamped = Math.max(0, Math.floor(sec));
        const h = Math.floor(clamped / 3600);
        const m = Math.floor((clamped % 3600) / 60);
        const s = clamped % 60;
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    function formatSlaRemaining(sec) {
        if (sec == null || isNaN(sec)) return '';
        const abs = Math.abs(Math.floor(sec));
        const d = Math.floor(abs / 86400);
        const h = Math.floor((abs % 86400) / 3600);
        const m = Math.floor((abs % 3600) / 60);
        if (d > 0) return d + 'n ' + h + 'g';
        if (h > 0) return h + 'g ' + m + 'p';
        return Math.max(1, m) + 'p';
    }

    function computeSlaMeta(status, deadlineIso, serverOffsetMs) {
        if (status === 'CANCELLED') return { key: 'CANCELLED', label: 'Đã hủy', cls: 'le-badge-neutral', remText: '' };
        if (status === 'DELIVERED' || status === 'RETURNED') return { key: 'COMPLETED', label: 'Đã xử lý', cls: 'le-badge-neutral', remText: '' };
        if (!deadlineIso) return { key: 'ON_TRACK', label: 'Đúng SLA', cls: 'le-badge-success', remText: '' };
        const dlMs = Date.parse(deadlineIso);
        if (isNaN(dlMs)) return { key: 'ON_TRACK', label: 'Đúng SLA', cls: 'le-badge-success', remText: '' };
        const remSec = Math.floor((dlMs - (Date.now() + serverOffsetMs)) / 1000);
        if (remSec <= 0) return { key: 'OVERDUE', label: 'Quá hạn SLA', cls: 'le-badge-danger', remText: 'Trễ ' + formatSlaRemaining(remSec) };
        if (remSec <= 4 * 3600) return { key: 'AT_RISK', label: 'Sắp trễ SLA', cls: 'le-badge-warning', remText: 'Còn ' + formatSlaRemaining(remSec) };
        return { key: 'ON_TRACK', label: 'Đúng SLA', cls: 'le-badge-success', remText: 'Còn ' + formatSlaRemaining(remSec) };
    }

    function renderSlaBadgeHtml(s, esc) {
        const srvMs = s.serverTime ? Date.parse(s.serverTime) : Date.now();
        const offsetMs = (isNaN(srvMs) ? Date.now() : srvMs) - Date.now();
        const meta = computeSlaMeta(s.currentStatus, s.slaDeadline, offsetMs);
        const dlText = s.slaDeadline ? ('Hạn SLA: ' + formatDateTimeCompact(s.slaDeadline)) : 'Chưa gắn hạn SLA';
        return '<div class="mt-1">' +
            '<span class="le-badge ' + meta.cls + ' le-tabular" style="font-size:10.5px;" ' +
            'data-sla-status="' + esc(s.currentStatus || '') + '" ' +
            'data-sla-deadline="' + esc(s.slaDeadline || '') + '" ' +
            'data-sla-offset-ms="' + String(offsetMs) + '" ' +
            'data-ship-tooltip="1" title="' + esc(dlText) + '">' +
            esc(meta.label) + (meta.remText ? (' · ' + esc(meta.remText)) : '') +
            '</span></div>';
    }

    function tickOpsSlaBadges() {
        document.querySelectorAll('[data-sla-deadline]').forEach(function (el) {
            const st = el.getAttribute('data-sla-status') || '';
            const dl = el.getAttribute('data-sla-deadline') || '';
            const offsetMs = Number(el.getAttribute('data-sla-offset-ms') || 0);
            const meta = computeSlaMeta(st, dl, offsetMs);
            el.className = 'le-badge ' + meta.cls + ' le-tabular';
            el.textContent = meta.label + (meta.remText ? (' · ' + meta.remText) : '');
        });
    }

    function tickOpsRescueBadges() {
        document.querySelectorAll('[data-rescue-deadline]').forEach(function (el) {
            const dlStr = el.getAttribute('data-rescue-deadline') || '';
            const dlMs = dlStr ? Date.parse(dlStr) : NaN;
            if (isNaN(dlMs)) return;
            let offsetMs = Number(el.getAttribute('data-offset-ms'));
            if (!el.hasAttribute('data-offset-ms')) {
                const srvStr = el.getAttribute('data-server-time') || '';
                const srvMs = srvStr ? Date.parse(srvStr) : Date.now();
                offsetMs = (isNaN(srvMs) ? Date.now() : srvMs) - Date.now();
                el.setAttribute('data-offset-ms', String(offsetMs));
            }
            const remSec = Math.floor((dlMs - (Date.now() + offsetMs)) / 1000);
            if (remSec <= 0) {
                el.className = 'le-badge le-badge-danger le-tabular';
                el.textContent = 'Cứu đơn: Hết hạn';
            } else if (remSec <= 4 * 3600) {
                el.className = 'le-badge le-badge-warning le-tabular';
                el.textContent = 'Cứu đơn: ' + formatOpsHms(remSec);
            } else {
                el.className = 'le-badge le-badge-info le-tabular';
                el.textContent = 'Cứu đơn: ' + formatOpsHms(remSec);
            }
        });
    }

    function renderPagination() {
        const infoEl = document.getElementById('shipments-pagination-info');
        const ul = document.getElementById('shipments-pagination');
        if (!infoEl || !ul) return;

        if (totalElements === 0) {
            infoEl.textContent = 'Hiển thị 0 vận đơn';
            ul.innerHTML = '';
            return;
        }

        const start = currentPage * pageSize + 1;
        const end = Math.min(totalElements, start + currentItems.length - 1);
        infoEl.textContent = 'Đang xem ' + start + '–' + end + ' trên tổng ' + global.opsCommon.formatNumber(totalElements) + ' vận đơn';

        const maxButtons = 5;
        let from = Math.max(0, currentPage - 2);
        let to = Math.min(totalPages - 1, from + maxButtons - 1);
        if (to - from < maxButtons - 1) {
            from = Math.max(0, to - maxButtons + 1);
        }

        let html = '<li class="page-item' + (currentPage <= 0 ? ' disabled' : '') + '">' +
            '<button type="button" class="page-link" data-page="' + (currentPage - 1) + '">&laquo;</button></li>';

        for (let p = from; p <= to; p++) {
            html += '<li class="page-item' + (p === currentPage ? ' active' : '') + '">' +
                '<button type="button" class="page-link" data-page="' + p + '">' + (p + 1) + '</button></li>';
        }

        html += '<li class="page-item' + (currentPage >= totalPages - 1 ? ' disabled' : '') + '">' +
            '<button type="button" class="page-link" data-page="' + (currentPage + 1) + '">&raquo;</button></li>';

        ul.innerHTML = html;
    }

    async function loadShipments(pageIdx) {
        if (typeof pageIdx === 'number') {
            currentPage = Math.max(0, pageIdx);
        }

        const tbody = document.getElementById('shipments-table-body');
        if (tbody) {
            tbody.innerHTML =
                '<tr><td colspan="8" class="py-4"><div class="d-flex flex-column gap-2">' +
                '<div class="le-skeleton" style="height:24px;width:100%;"></div>' +
                '<div class="le-skeleton" style="height:24px;width:95%;"></div>' +
                '<div class="le-skeleton" style="height:24px;width:90%;"></div>' +
                '</div></td></tr>';
        }

        const params = new URLSearchParams();
        params.set('page', String(currentPage));
        params.set('size', String(pageSize));
        params.set('sort', 'createdAt,desc');

        const trackingCode = (document.getElementById('f-tracking-code')?.value || '').trim();
        const status = document.getElementById('f-status')?.value || '';
        const slaStatus = document.getElementById('f-sla-status')?.value || '';
        const fromDate = document.getElementById('f-from-date')?.value || '';
        const toDate = document.getElementById('f-to-date')?.value || '';

        if (trackingCode) params.set('trackingCode', trackingCode);
        if (status) params.set('status', status);
        if (slaStatus) params.set('slaStatus', slaStatus);
        if (fromDate) params.set('fromDate', fromDate);
        if (toDate) params.set('toDate', toDate);

        syncStatusPills(status);

        try {
            const res = await global.apiFetch('/api/ops/shipments?' + params.toString());
            if (!res.ok) {
                showPageAlert('danger', await extractErrorMessage(res, 'Không thể tải danh sách vận đơn.'));
                currentItems = [];
                totalElements = 0;
                totalPages = 0;
                renderTable();
                renderPagination();
                return;
            }
            const data = await res.json();
            const meta = data.page || data;
            currentItems = Array.isArray(data.content) ? data.content : [];
            totalElements = Number(meta.totalElements != null ? meta.totalElements : currentItems.length);
            totalPages = Number(meta.totalPages != null ? meta.totalPages : (currentItems.length > 0 ? 1 : 0));
            currentPage = Number(meta.number != null ? meta.number : currentPage);

            renderTable();
            renderPagination();
        } catch (_) {
            showPageAlert('danger', 'Lỗi kết nối máy chủ khi tải danh sách vận đơn.');
        }
    }

    async function ensureHubsForIntake() {
        if (hubsLoaded) return;
        try {
            const res = await global.apiFetch('/api/ops/hubs');
            if (!res.ok) return;
            const hubs = await res.json();
            const esc = global.opsCommon.escapeHtml;
            const select = document.getElementById('in-hub-id');
            if (select && Array.isArray(hubs)) {
                if (isHubScoped && staffHubId) {
                    const scoped = hubs.filter(function (h) { return h.id === staffHubId; });
                    select.innerHTML = scoped.map(function (h) {
                        return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
                    }).join('') || '<option value="' + esc(staffHubId) + '">Bưu cục trực thuộc</option>';
                    select.value = staffHubId;
                    select.disabled = true;
                } else {
                    select.innerHTML = '<option value="">-- Tự động theo Hub mặc định của nhân viên / đơn --</option>' +
                        hubs.map(function (h) {
                            return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
                        }).join('');
                    select.disabled = false;
                }
                hubsLoaded = true;
            }
        } catch (_) { /* ignore */ }
    }

    async function openAssignPickupModal(shipmentId) {
        const s = currentItems.find(function (x) { return x.id === shipmentId; });
        if (!s) return;

        setBoxError('ap-form-error', '');
        document.getElementById('ap-shipment-id').value = s.id;
        document.getElementById('ap-tracking-label').textContent = s.trackingCode;
        document.getElementById('ap-origin-hub').textContent = s.originHubName || 'Chưa xác định';
        document.getElementById('ap-pickup-address').textContent = formatFullAddress(s.pickupAddress);
        document.getElementById('ap-note').value = '';

        const select = document.getElementById('ap-shipper-id');
        select.innerHTML = '<option value="">-- Đang tải danh sách Shipper... --</option>';
        assignPickupModalInstance?.show();

        try {
            const q = new URLSearchParams({ role: 'ROLE_SHIPPER' });
            if (s.originHubId) q.set('hubId', s.originHubId);
            const res = await global.apiFetch('/api/ops/users?' + q.toString());
            if (!res.ok) {
                select.innerHTML = '<option value="">Không tải được danh sách Shipper</option>';
                setBoxError('ap-form-error', await extractErrorMessage(res, 'Không thể tải danh sách Shipper.'));
                return;
            }
            const staff = await res.json();
            const activeShippers = (Array.isArray(staff) ? staff : []).filter(function (u) {
                return u.status == null || u.status === 'ACTIVE';
            });
            const esc = global.opsCommon.escapeHtml;
            if (activeShippers.length === 0) {
                select.innerHTML = '<option value="">Không có Shipper đang hoạt động tại Hub gốc này</option>';
                setBoxError('ap-form-error', 'Chưa có tài khoản Shipper hoạt động thuộc Hub gốc. Hãy gán Hub cho Shipper tại mục Người dùng & Nhân sự.');
                return;
            }
            select.innerHTML = '<option value="">-- Chọn Shipper nhận lấy hàng --</option>' +
                activeShippers.map(function (u) {
                    const plate = u.staffProfile?.vehiclePlate ? ' · ' + u.staffProfile.vehiclePlate : '';
                    const code = u.staffProfile?.employeeCode ? ' (' + u.staffProfile.employeeCode + ')' : '';
                    return '<option value="' + esc(u.id) + '">' + esc(u.fullName || u.username) + esc(code) + esc(plate) + '</option>';
                }).join('');
        } catch (_) {
            setBoxError('ap-form-error', 'Lỗi kết nối khi tải danh sách Shipper.');
        }
    }

    async function handleAssignPickupSubmit(e) {
        e.preventDefault();
        setBoxError('ap-form-error', '');
        const shipmentId = document.getElementById('ap-shipment-id').value;
        const shipperId = document.getElementById('ap-shipper-id').value;
        const note = (document.getElementById('ap-note').value || '').trim();

        if (!shipperId) {
            setBoxError('ap-form-error', 'Vui lòng chọn một Shipper.');
            return;
        }

        const btn = document.getElementById('btn-submit-assign-pickup');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/shipments/' + encodeURIComponent(shipmentId) + '/assign-pickup', {
                method: 'POST',
                body: { shipperId: shipperId, note: note || null }
            });
            if (!res.ok) {
                setBoxError('ap-form-error', await extractErrorMessage(res, 'Không thể điều phối Shipper lấy hàng.'));
                return;
            }
            const updated = await res.json();
            assignPickupModalInstance?.hide();
            showPageAlert('success', 'Đã điều phối Shipper lấy hàng cho vận đơn ' + updated.trackingCode + '.');
            loadShipments(currentPage);
        } catch (_) {
            setBoxError('ap-form-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
        }
    }

    async function openIntakeModal(shipment) {
        setBoxError('intake-form-error', '');
        await ensureHubsForIntake();
        document.getElementById('in-tracking-code').value = shipment ? shipment.trackingCode : '';
        const hubSel = document.getElementById('in-hub-id');
        if (hubSel) {
            if (isHubScoped && staffHubId) {
                hubSel.value = staffHubId;
                hubSel.disabled = true;
            } else {
                hubSel.value = shipment && shipment.originHubId ? shipment.originHubId : '';
                hubSel.disabled = false;
            }
        }
        document.getElementById('in-note').value = '';
        intakeModalInstance?.show();
    }

    async function handleIntakeSubmit(e) {
        e.preventDefault();
        setBoxError('intake-form-error', '');
        const trackingCode = (document.getElementById('in-tracking-code').value || '').trim().toUpperCase();
        const hubId = document.getElementById('in-hub-id').value || null;
        const note = (document.getElementById('in-note').value || '').trim();

        if (!trackingCode) {
            setBoxError('intake-form-error', 'Vui lòng nhập hoặc quét mã vận đơn.');
            return;
        }

        const btn = document.getElementById('btn-submit-intake');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/shipments/intake', {
                method: 'POST',
                body: { trackingCode: trackingCode, hubId: hubId, note: note || null }
            });
            if (!res.ok) {
                setBoxError('intake-form-error', await extractErrorMessage(res, 'Không thể tiếp nhận vận đơn tại Hub.'));
                return;
            }
            const updated = await res.json();
            intakeModalInstance?.hide();
            showPageAlert('success', 'Đã tiếp nhận vận đơn ' + updated.trackingCode + ' vào ' + (updated.currentHubName || 'Hub gốc') + '.');
            loadShipments(currentPage);
        } catch (_) {
            setBoxError('intake-form-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
        }
    }

    function exportShipmentsCsv() {
        const items = getVisibleItems();
        const header = ['Ma van don', 'Trang thai', 'Vi tri hien tai', 'Dich vu', 'Nguoi gui', 'SDT gui', 'Nguoi nhan', 'SDT nhan', 'Hub goc', 'Hub dich', 'Khoi luong (g)', 'COD (VND)', 'Cuoc phi (VND)', 'Ben tra cuoc', 'Thoi gian tao'];
        const lines = [header.join(',')];

        items.forEach(function (s) {
            const meta = describeShipmentState(s);
            const cols = [
                s.trackingCode || '',
                meta.orderLabel,
                meta.locationLabel,
                s.serviceTypeName || s.serviceTypeCode || '',
                s.senderName || '',
                s.senderPhone || '',
                s.receiverName || '',
                s.receiverPhone || '',
                s.originHubName || '',
                s.destHubName || '',
                s.chargeableWeightGram != null ? s.chargeableWeightGram : '',
                s.codAmount != null ? s.codAmount : '',
                s.shippingFee != null ? s.shippingFee : '',
                s.feePayer === 'RECEIVER' ? 'Người nhận trả cước' : 'Shop trả cước',
                s.createdAt || ''
            ].map(function (v) {
                return '"' + String(v).replace(/"/g, '""') + '"';
            });
            lines.push(cols.join(','));
        });

        const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-van-don-trang-' + (currentPage + 1) + '.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    function resetFilters() {
        document.getElementById('f-tracking-code').value = '';
        document.getElementById('f-status').value = '';
        document.getElementById('f-location').value = '';
        const slaSel = document.getElementById('f-sla-status');
        if (slaSel) slaSel.value = '';
        document.getElementById('f-from-date').value = '';
        document.getElementById('f-to-date').value = '';
        loadShipments(0);
    }

    function bindEvents() {
        document.getElementById('shipments-filter-form')?.addEventListener('submit', function (e) {
            e.preventDefault();
            loadShipments(0);
        });
        document.getElementById('btn-refresh-shipments')?.addEventListener('click', function () {
            loadShipments(currentPage);
        });
        document.getElementById('btn-export-shipments-csv')?.addEventListener('click', exportShipmentsCsv);
        document.getElementById('btn-batch-print-a6')?.addEventListener('click', openBatchPrintA6Modal);
        document.getElementById('btn-ops-batch-a6-print-now')?.addEventListener('click', function () {
            document.body.classList.remove('le-print-a4');
            document.body.classList.add('le-print-a6');
            global.print();
            setTimeout(function () { document.body.classList.remove('le-print-a6'); }, 500);
        });
        document.getElementById('ship-check-all')?.addEventListener('change', function (e) {
            document.querySelectorAll('.ship-row-chk').forEach(function (chk) { chk.checked = e.target.checked; });
            syncBatchPrintSelection();
        });
        document.getElementById('shipments-table-body')?.addEventListener('change', function (e) {
            if (e.target && e.target.classList.contains('ship-row-chk')) syncBatchPrintSelection();
        });
        document.getElementById('btn-reset-shipment-filters')?.addEventListener('click', resetFilters);
        document.getElementById('btn-open-quick-intake')?.addEventListener('click', function () {
            openIntakeModal(null);
        });

        document.getElementById('f-status')?.addEventListener('change', function () {
            loadShipments(0);
        });
        document.getElementById('f-sla-status')?.addEventListener('change', function (e) {
            try {
                const url = new URL(global.location.href);
                if (e.target.value) url.searchParams.set('slaStatus', e.target.value);
                else url.searchParams.delete('slaStatus');
                global.history.replaceState({}, '', url.toString());
            } catch (_) { /* ignore */ }
            loadShipments(0);
        });
        document.getElementById('f-location')?.addEventListener('change', function () {
            renderTable();
        });
        document.getElementById('f-page-size')?.addEventListener('change', function (e) {
            pageSize = Number(e.target.value) || 20;
            loadShipments(0);
        });

        document.querySelectorAll('[data-status-pill]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const statusVal = btn.getAttribute('data-status-pill') || '';
                const select = document.getElementById('f-status');
                if (select) select.value = statusVal;
                loadShipments(0);
            });
        });

        document.querySelectorAll('[data-extra-status]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const statusVal = btn.getAttribute('data-extra-status') || '';
                const select = document.getElementById('f-status');
                if (select) select.value = statusVal;
                loadShipments(0);
            });
        });

        document.getElementById('shipments-pagination')?.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-page]');
            if (!btn || btn.closest('.disabled') || btn.closest('.active')) return;
            const targetPage = Number(btn.getAttribute('data-page'));
            if (!isNaN(targetPage) && targetPage >= 0 && targetPage < totalPages) {
                loadShipments(targetPage);
            }
        });

        document.getElementById('assign-pickup-form')?.addEventListener('submit', handleAssignPickupSubmit);
        document.getElementById('intake-form')?.addEventListener('submit', handleIntakeSubmit);

        document.getElementById('shipments-table-body')?.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-action');
            const id = btn.getAttribute('data-id');
            if (action === 'assign-pickup' && id) {
                openAssignPickupModal(id);
            } else if (action === 'intake' && id) {
                const s = currentItems.find(function (x) { return x.id === id; });
                openIntakeModal(s || null);
            } else if (action === 'copy-code') {
                const code = btn.getAttribute('data-code');
                const inlineCopyBtn = btn.classList.contains('le-copy-inline-btn') ? btn : null;
                copyTrackingCode(code, inlineCopyBtn);
            } else if (action === 'clear-filters') {
                resetFilters();
            }
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        canAssign = mainEl?.getAttribute('data-can-assign') === 'true';
        canIntake = mainEl?.getAttribute('data-can-intake') === 'true';
        isAdmin = mainEl?.getAttribute('data-is-admin') === 'true';
        staffHubId = (mainEl?.getAttribute('data-staff-hub-id') || '').trim();
        isHubScoped = !isAdmin && !!staffHubId;

        if (global.bootstrap) {
            const m1 = document.getElementById('assignPickupModal');
            const m2 = document.getElementById('intakeModal');
            if (m1) assignPickupModalInstance = new global.bootstrap.Modal(m1);
            if (m2) intakeModalInstance = new global.bootstrap.Modal(m2);
        }

        const urlParams = new URLSearchParams(global.location.search);
        if (urlParams.get('status')) {
            const sel = document.getElementById('f-status');
            if (sel) sel.value = urlParams.get('status');
        }
        if (urlParams.get('slaStatus')) {
            const slaSel = document.getElementById('f-sla-status');
            if (slaSel) slaSel.value = urlParams.get('slaStatus').toUpperCase();
        }
        if (urlParams.get('trackingCode')) {
            const inp = document.getElementById('f-tracking-code');
            if (inp) inp.value = urlParams.get('trackingCode');
        }

        bindEvents();
        loadShipments(0);
        setInterval(tickOpsRescueBadges, 1000);
        setInterval(tickOpsSlaBadges, 30000);
    });
})(window);

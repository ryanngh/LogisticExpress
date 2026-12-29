(function (global) {
    'use strict';

    const sc = global.shipperCommon;
    const root = document.getElementById('shipper-tasks-root');
    if (!root || !sc) return;

    const FAIL_REASON_CODES = [
        'RECEIVER_ABSENT',
        'CUSTOMER_UNREACHABLE',
        'RESCHEDULE_REQUESTED',
        'WRONG_ADDRESS',
        'WRONG_PHONE',
        'OTHER'
    ];

    const REFUSE_REASON_CODES = [
        'RECEIVER_REFUSED',
        'COD_DISPUTE',
        'DAMAGED_PACKAGE',
        'INCOMPLETE_ORDER',
        'OTHER'
    ];

    const state = {
        activeTab: root.dataset.initialTab || 'delivery',
        statusFilter: 'active',
        routeDate: root.dataset.initialDate || root.dataset.todayIso || '',
        todayIso: root.dataset.todayIso || '',
        initialOpenCode: (root.dataset.initialOpen || '').trim(),
        searchQuery: '',
        routes: [],
        allStops: [],
        pickupTasks: [],
        returnTasks: [],
        balance: { holdingBalance: 0, hasOpenHandover: false },
        selectedStop: null,
        selectedShipment: null,
        podFile: null,
        podPreviewUrl: null,
        exceptionMode: 'fail',
        pickupMode: 'success',
        sigHasInk: false
    };

    function isStopActive(stop) {
        return (stop.stopStatus === 'PENDING' || stop.stopStatus === 'ARRIVED') &&
            (stop.shipmentStatus === 'OUT_FOR_DELIVERY' || stop.shipmentStatus === 'AT_DEST_HUB');
    }

    function isPickupActive(item) {
        return item.currentStatus === 'PICKUP_ASSIGNED';
    }

    function isReturnActive(item) {
        return item.currentStatus === 'IN_RETURN_TRANSIT';
    }

    function matchesQuery(fields, q) {
        if (!q) return true;
        const needle = q.toLowerCase();
        return fields.some(function (f) {
            return f && String(f).toLowerCase().includes(needle);
        });
    }

    async function loadAllData() {
        const loadingEl = document.getElementById('tasks-loading');
        const listEl = document.getElementById('tasks-list-container');
        if (loadingEl) loadingEl.hidden = false;
        if (listEl) listEl.hidden = true;

        try {
            const dateParam = state.routeDate ? ('?date=' + encodeURIComponent(state.routeDate)) : '';
            const [tasksRes, balRes] = await Promise.all([
                global.apiFetch('/api/shipper/tasks' + dateParam, { cache: 'no-store' }),
                global.apiFetch('/api/shipper/cod/balance', { cache: 'no-store' })
            ]);

            if (tasksRes && tasksRes.ok) {
                const data = await tasksRes.json();
                state.routes = Array.isArray(data.routes) ? data.routes : [];
                // Deduplicate pickupTasks and returnTasks by id to prevent double counting in tab badges
                const seenPickups = new Set();
                state.pickupTasks = (Array.isArray(data.pickupTasks) ? data.pickupTasks : []).filter(function (p) {
                    if (!p || !p.id || seenPickups.has(p.id)) return false;
                    seenPickups.add(p.id);
                    return true;
                });
                const seenReturns = new Set();
                state.returnTasks = (Array.isArray(data.returnTasks) ? data.returnTasks : []).filter(function (r) {
                    if (!r || !r.id || seenReturns.has(r.id)) return false;
                    seenReturns.add(r.id);
                    return true;
                });

                const flattened = [];
                state.routes.forEach(function (route) {
                    (route.stops || []).forEach(function (stop) {
                        flattened.push(Object.assign({}, stop, {
                            routeStatus: route.status,
                            hubCode: route.hubCode,
                            optimizedDistanceKm: route.optimizedDistanceKm
                        }));
                    });
                });
                flattened.sort(function (a, b) {
                    return (a.stopSequence || 0) - (b.stopSequence || 0);
                });
                state.allStops = flattened;
            } else if (tasksRes) {
                const err = await sc.parseApiError(tasksRes);
                sc.showToast(err.message, 'error');
            }

            if (balRes && balRes.ok) {
                state.balance = await balRes.json();
            }
        } catch (_) {
            sc.showToast('Không thể kết nối máy chủ để tải nhiệm vụ', 'error');
        } finally {
            if (loadingEl) loadingEl.hidden = true;
            if (listEl) listEl.hidden = false;
            renderSummary();
            renderTasks();
            sc.refreshBottomNavIndicators();

            if (state.initialOpenCode) {
                const code = state.initialOpenCode;
                state.initialOpenCode = '';
                handleQuickCodeJump(code);
            }
        }
    }

    function renderSummary() {
        const lockAlert = document.getElementById('open-handover-alert');
        if (lockAlert) {
            lockAlert.hidden = !state.balance.hasOpenHandover;
        }

        const codEl = document.getElementById('summary-holding-cod');
        if (codEl) {
            codEl.textContent = sc.formatVnd(state.balance.holdingBalance || 0);
        }

        const resetTodayBtn = document.getElementById('btn-reset-today');
        if (resetTodayBtn) {
            resetTodayBtn.hidden = !state.todayIso || state.routeDate === state.todayIso;
        }

        const totalStops = state.allStops.length;
        const doneStops = state.allStops.filter(function (s) { return !isStopActive(s); }).length;
        const deliveredStops = state.allStops.filter(function (s) { return s.stopStatus === 'DELIVERED'; }).length;
        const pendingStops = totalStops - doneStops;
        const pendingPickups = state.pickupTasks.filter(isPickupActive).length;
        const pendingReturns = state.returnTasks.filter(isReturnActive).length;

        let totalKm = 0;
        state.routes.forEach(function (r) {
            totalKm += Number(r.optimizedDistanceKm || 0);
        });

        const pct = totalStops > 0 ? Math.round((doneStops / totalStops) * 100) : 0;
        const progText = document.getElementById('summary-progress-text');
        const kmText = document.getElementById('summary-route-km');
        const fillEl = document.getElementById('summary-progress-fill');

        if (progText) progText.textContent = 'Tiến độ tuyến: ' + doneStops + '/' + totalStops + ' điểm dừng (' + pct + '%)';
        if (kmText) kmText.textContent = totalKm > 0 ? (totalKm.toFixed(1) + ' km · VRPTW') : (state.routes.length + ' tuyến');
        if (fillEl) fillEl.style.width = pct + '%';

        document.getElementById('stat-pending-delivery').textContent = String(pendingStops);
        document.getElementById('stat-done-delivery').textContent = String(deliveredStops);
        document.getElementById('stat-pending-pickup').textContent = String(pendingPickups);
        document.getElementById('stat-pending-return').textContent = String(pendingReturns);

        document.getElementById('tab-count-delivery').textContent = String(pendingStops);
        document.getElementById('tab-count-pickup').textContent = String(pendingPickups);
        document.getElementById('tab-count-return').textContent = String(pendingReturns);
    }

    function getSourceItemsForTab() {
        if (state.activeTab === 'pickup') return state.pickupTasks;
        if (state.activeTab === 'return') return state.returnTasks;
        return state.allStops;
    }

    function isItemActiveForCurrentTab(item) {
        if (state.activeTab === 'pickup') return isPickupActive(item);
        if (state.activeTab === 'return') return isReturnActive(item);
        return isStopActive(item);
    }

    function matchesSearchForCurrentTab(item) {
        if (!state.searchQuery) return true;
        if (state.activeTab === 'delivery') {
            return matchesQuery([
                item.trackingCode,
                item.receiverName,
                item.receiverPhone,
                sc.formatFullAddress(item.deliveryAddress)
            ], state.searchQuery);
        }
        return matchesQuery([
            item.trackingCode,
            item.senderName,
            item.senderPhone,
            item.receiverName,
            sc.formatFullAddress(item.pickupAddress),
            sc.formatFullAddress(item.deliveryAddress)
        ], state.searchQuery);
    }

    function renderTasks() {
        const container = document.getElementById('tasks-list-container');
        if (!container) return;

        // Sync tab buttons
        document.querySelectorAll('[data-task-tab]').forEach(function (btn) {
            const active = btn.dataset.taskTab === state.activeTab;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });

        const searched = getSourceItemsForTab().filter(matchesSearchForCurrentTab);
        const activeItems = searched.filter(isItemActiveForCurrentTab);
        const doneItems = searched.filter(function (i) { return !isItemActiveForCurrentTab(i); });

        document.getElementById('chip-count-active').textContent = String(activeItems.length);
        document.getElementById('chip-count-done').textContent = String(doneItems.length);
        document.getElementById('chip-count-all').textContent = String(searched.length);

        document.querySelectorAll('[data-status-filter]').forEach(function (chip) {
            chip.classList.toggle('is-active', chip.dataset.statusFilter === state.statusFilter);
        });

        let visible = searched;
        if (state.statusFilter === 'active') visible = activeItems;
        if (state.statusFilter === 'done') visible = doneItems;

        if (visible.length === 0) {
            container.innerHTML = renderEmptyState(activeItems.length, doneItems.length);
            container.querySelector('[data-switch-done]')?.addEventListener('click', function () {
                state.statusFilter = 'done';
                renderTasks();
            });
            sc.renderLucide();
            return;
        }

        if (state.activeTab === 'delivery') {
            const firstNextStop = activeItems.find(function (s) { return s.shipmentStatus === 'OUT_FOR_DELIVERY'; });
            const nextStopId = firstNextStop ? firstNextStop.id : null;
            container.innerHTML = visible.map(function (stop) {
                return renderDeliveryStopCard(stop, stop.id === nextStopId);
            }).join('');
        } else if (state.activeTab === 'pickup') {
            container.innerHTML = visible.map(renderPickupCard).join('');
        } else {
            container.innerHTML = visible.map(renderReturnCard).join('');
        }

        bindCardActions(container);
        sc.renderLucide();
    }

    function renderEmptyState(activeCount, doneCount) {
        const titles = {
            delivery: state.statusFilter === 'active' ? 'Không còn điểm giao nào đang chờ' : 'Chưa có tuyến giao hàng trong ngày',
            pickup: state.statusFilter === 'active' ? 'Không có đơn cần lấy từ Shop' : 'Chưa có đơn lấy hàng nào được gán',
            return: 'Không có kiện hàng cần hoàn trả về Shop'
        };
        const switchHint = (state.statusFilter === 'active' && doneCount > 0)
            ? '<button type="button" class="le-ship-btn le-ship-btn-outline mt-3" data-switch-done>Xem ' + doneCount + ' đơn đã xử lý</button>'
            : '';

        return '<div class="le-ship-empty">' +
            '<div class="mx-auto mb-2 d-grid" style="width:48px;height:48px;border-radius:14px;background:var(--le-surface-subtle);place-items:center;color:var(--le-muted);">' +
            '<i data-lucide="package-open" style="width:24px;height:24px;" aria-hidden="true"></i>' +
            '</div>' +
            '<p class="fw-bold mb-1" style="font-size:15px;">' + sc.escapeHtml(titles[state.activeTab] || 'Danh sách trống') + '</p>' +
            '<p class="mb-0" style="font-size:12.5px;color:var(--le-muted);">' +
            (state.searchQuery ? 'Không tìm thấy vận đơn khớp từ khóa vừa nhập.' : 'Kéo mới hoặc kiểm tra tab khác khi Điều phối viên phân tuyến.') +
            '</p>' +
            switchHint +
            '</div>';
    }

    function renderDeliveryStopCard(stop, isNext) {
        const esc = sc.escapeHtml;
        const canExecute = (stop.stopStatus === 'PENDING' || stop.stopStatus === 'ARRIVED') && stop.shipmentStatus === 'OUT_FOR_DELIVERY';
        const isPlannedOnly = stop.routeStatus === 'PLANNED' && stop.shipmentStatus === 'AT_DEST_HUB';
        const isDone = !isStopActive(stop);

        const seqCls = stop.stopStatus === 'DELIVERED' ? ' is-done' : ((stop.stopStatus === 'FAILED' || stop.stopStatus === 'REFUSED') ? ' is-failed' : '');
        const cardCls = isNext ? ' is-next-stop' : (isDone ? ' is-completed' : '');

        const etaClock = sc.minutesToClock(stop.plannedEtaMinutes);
        const twLabel = sc.formatTimeWindow(stop.timeWindowStartMin, stop.timeWindowEndMin);
        const isExpress = stop.serviceTypeCode === 'EXPRESS';
        const cod = Number(stop.expectedCodAmount || 0);
        const masked = sc.isMaskedPhone(stop.receiverPhone);
        const mapsUrl = sc.buildGoogleMapsUrl(stop.deliveryAddress);

        let badgesHtml = '';
        if (isNext) {
            badgesHtml += '<span class="le-ship-badge le-badge-danger">Điểm tiếp theo</span>';
        }
        if (isExpress) {
            badgesHtml += '<span class="le-ship-badge le-badge-express">HỎA TỐC</span>';
        }
        if (etaClock && canExecute) {
            badgesHtml += '<span class="le-ship-badge le-badge-neutral le-tabular">ETA ' + esc(etaClock) + '</span>';
        }
        if (twLabel) {
            badgesHtml += '<span class="le-ship-badge le-badge-info le-tabular">Hẹn ' + esc(twLabel) + '</span>';
        }
        if (Number(stop.rescueCount || 0) > 0) {
            badgesHtml += '<span class="le-ship-badge le-badge-warning">Đơn cứu H4</span>';
        } else if (Number(stop.attemptCount || 0) > 0 && canExecute) {
            badgesHtml += '<span class="le-ship-badge le-badge-warning le-tabular">Giao lại (' + (Number(stop.attemptCount) + 1) + '/3)</span>';
        }

        const codBoxHtml = cod > 0
            ? '<div class="le-ship-cod-box mt-2">' +
              '<div>' +
              '<div style="font-size:11px;font-weight:700;color:var(--le-ink-label);text-transform:uppercase;">Thu tiền người nhận</div>' +
              '<div style="font-size:11px;color:var(--le-muted);">' +
              (stop.feePayer === 'RECEIVER' ? ('Gồm cước ' + sc.formatVnd(stop.shippingFee)) : 'Shop đã trả cước') +
              '</div>' +
              '</div>' +
              '<div class="le-ship-cod-amount">' + sc.formatVnd(cod) + '</div>' +
              '</div>'
            : '<div class="le-ship-cod-box is-prepaid mt-2">' +
              '<span style="font-size:12px;font-weight:600;color:var(--le-on-success-container);">Không thu tiền mặt (0 đ)</span>' +
              '<span class="le-ship-cod-amount">Đã thanh toán</span>' +
              '</div>';

        let actionRowHtml = '';
        if (canExecute) {
            const callBtn = !masked
                ? '<a href="tel:' + esc(stop.receiverPhone) + '" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" aria-label="Gọi người nhận">' +
                  '<i data-lucide="phone-call" style="width:18px;height:18px;color:var(--le-success);" aria-hidden="true"></i></a>'
                : '<button type="button" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" disabled title="SĐT đã che theo K1">' +
                  '<i data-lucide="phone-off" style="width:17px;height:17px;" aria-hidden="true"></i></button>';

            actionRowHtml =
                '<div class="le-ship-actions">' +
                callBtn +
                '<a href="' + esc(mapsUrl) + '" target="_blank" rel="noopener" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" aria-label="Mở chỉ đường Google Maps">' +
                '<i data-lucide="navigation" style="width:18px;height:18px;color:var(--le-info);" aria-hidden="true"></i></a>' +
                '<button type="button" class="le-ship-btn le-ship-btn-danger-soft" data-open-exception="' + esc(stop.id) + '">Thất bại</button>' +
                '<button type="button" class="le-ship-btn le-ship-btn-primary flex-grow-1" data-open-deliver="' + esc(stop.id) + '"' +
                (state.balance.hasOpenHandover ? ' disabled' : '') + '>' +
                '<i data-lucide="check-circle-2" style="width:17px;height:17px;" aria-hidden="true"></i>' +
                '<span>Giao xong</span>' +
                '</button>' +
                '</div>';
        } else if (isPlannedOnly) {
            actionRowHtml =
                '<div class="mt-2 p-2 rounded-3 d-flex align-items-center gap-2" style="background:var(--le-info-container);color:var(--le-on-info-container);font-size:12px;font-weight:600;">' +
                '<i data-lucide="clock" style="width:15px;height:15px;flex-shrink:0;" aria-hidden="true"></i>' +
                '<span>Tuyến đang ở trạng thái PLANNED — chờ Điều phối viên bấm "Xuất tuyến".</span>' +
                '</div>';
        } else {
            const hasPod = Boolean(stop.podImageUrl || stop.podReceiverSignature);
            const reasonNote = stop.failureReasonCode
                ? ('Lý do: ' + esc(sc.FAILURE_REASONS[stop.failureReasonCode] || stop.failureReasonCode))
                : (stop.actualArrivalAt ? ('Hoàn tất lúc ' + esc(sc.formatDateTime(stop.actualArrivalAt))) : '');
            actionRowHtml =
                '<div class="d-flex align-items-center justify-content-between gap-2 mt-2 pt-2 border-top" style="border-color:var(--le-outline) !important;font-size:12px;">' +
                '<span style="color:var(--le-muted);">' + reasonNote + '</span>' +
                (hasPod
                    ? '<button type="button" class="btn btn-link btn-sm p-0 fw-bold text-decoration-none" style="color:var(--le-primary);font-size:12px;" data-view-pod="' + esc(stop.id) + '">Xem e-POD</button>'
                    : '<span class="le-ship-badge le-badge-neutral"><i data-lucide="shield-check" style="width:12px;height:12px;" aria-hidden="true"></i> Đã che PII</span>') +
                '</div>';
        }

        return '<article class="le-ship-card' + cardCls + '" id="card-stop-' + esc(stop.id) + '">' +
            '<div class="d-flex align-items-center justify-content-between gap-2 mb-2">' +
            '<div class="d-flex align-items-center gap-2 min-w-0">' +
            '<span class="le-ship-seq-badge' + seqCls + '">' + esc(stop.stopSequence || '•') + '</span>' +
            '<button type="button" class="btn btn-link p-0 text-decoration-none fw-bold le-tabular d-inline-flex align-items-center gap-1" ' +
            'style="font-size:14px;color:var(--le-on-surface);" data-copy-code="' + esc(stop.trackingCode) + '">' +
            '<span>' + esc(stop.trackingCode) + '</span>' +
            '<i data-lucide="copy" style="width:13px;height:13px;color:var(--le-muted);" aria-hidden="true"></i>' +
            '</button>' +
            '</div>' +
            sc.renderStopBadge(stop.stopStatus) +
            '</div>' +

            (badgesHtml ? '<div class="d-flex flex-wrap gap-1 mb-2">' + badgesHtml + '</div>' : '') +

            '<div class="d-flex align-items-baseline justify-content-between gap-2">' +
            '<div class="fw-bold" style="font-size:15px;">' + esc(stop.receiverName || '—') + '</div>' +
            '<div class="le-tabular fw-semibold" style="font-size:13px;color:var(--le-ink-nav);">' + esc(stop.receiverPhone || '—') + '</div>' +
            '</div>' +

            '<div class="d-flex align-items-start justify-content-between gap-2 mt-1">' +
            '<p class="mb-0" style="font-size:13px;line-height:1.4;color:var(--le-ink-body);">' +
            esc(sc.formatFullAddress(stop.deliveryAddress)) +
            '</p>' +
            '<div class="d-flex align-items-center gap-1 flex-shrink-0">' +
            '<button type="button" class="le-btn-icon" data-toggle-pin-map="del-' + esc(stop.id) + '" ' +
            'data-pin-lat="' + esc(stop.deliveryAddress?.lat ?? '') + '" data-pin-lng="' + esc(stop.deliveryAddress?.lng ?? '') + '" ' +
            'data-pin-title="' + esc(stop.trackingCode) + '" data-pin-sub="' + esc(sc.formatFullAddress(stop.deliveryAddress)) + '" ' +
            'aria-label="Xem bản đồ tại chỗ" title="Xem bản đồ tại chỗ">' +
            '<i data-lucide="map" style="width:15px;height:15px;" aria-hidden="true"></i>' +
            '</button>' +
            '<a href="/shipper/map?focus=' + encodeURIComponent(stop.trackingCode) + '" class="le-btn-icon" aria-label="Xem trên bản đồ lộ trình" title="Xem trên bản đồ lộ trình">' +
            '<i data-lucide="map-pin" style="width:16px;height:16px;" aria-hidden="true"></i>' +
            '</a>' +
            '</div>' +
            '</div>' +
            '<div id="inline-pin-del-' + esc(stop.id) + '" class="mt-2 rounded border overflow-hidden d-none" style="height:180px;background:#F8FAFC;"></div>' +

            '<div class="mt-1" style="font-size:11.5px;color:var(--le-muted);">' +
            'Khối lượng: <strong class="le-tabular">' + esc(sc.formatWeight(stop.actualWeightGram)) + '</strong>' +
            '</div>' +

            codBoxHtml +
            actionRowHtml +
            '</article>';
    }

    function renderPickupCard(item) {
        const esc = sc.escapeHtml;
        const active = isPickupActive(item);
        const masked = sc.isMaskedPhone(item.senderPhone);
        const mapsUrl = sc.buildGoogleMapsUrl(item.pickupAddress);

        const actions = active
            ? '<div class="le-ship-actions">' +
              (!masked
                  ? '<a href="tel:' + esc(item.senderPhone) + '" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" aria-label="Gọi Shop">' +
                    '<i data-lucide="phone-call" style="width:18px;height:18px;color:var(--le-success);" aria-hidden="true"></i></a>'
                  : '') +
              '<a href="' + esc(mapsUrl) + '" target="_blank" rel="noopener" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" aria-label="Chỉ đường đến Shop">' +
              '<i data-lucide="navigation" style="width:18px;height:18px;color:var(--le-info);" aria-hidden="true"></i></a>' +
              '<button type="button" class="le-ship-btn le-ship-btn-danger-soft" data-open-pickup-fail="' + esc(item.id) + '">Lấy lỗi</button>' +
              '<button type="button" class="le-ship-btn le-ship-btn-primary flex-grow-1" data-open-pickup-ok="' + esc(item.id) + '">' +
              '<i data-lucide="package-check" style="width:17px;height:17px;" aria-hidden="true"></i>' +
              '<span>Xác nhận lấy</span>' +
              '</button>' +
              '</div>'
            : '<div class="mt-2 p-2 rounded-3 d-flex align-items-center justify-content-between gap-2" style="background:var(--le-teal-container);color:var(--le-on-teal-container);font-size:12px;font-weight:600;">' +
              '<span>Đã nhận hàng — Mang về Bưu cục gốc để quét nhập kho</span>' +
              '</div>';

        return '<article class="le-ship-card' + (!active ? ' is-completed' : '') + '">' +
            '<div class="d-flex align-items-center justify-content-between gap-2 mb-2">' +
            '<button type="button" class="btn btn-link p-0 text-decoration-none fw-bold le-tabular d-inline-flex align-items-center gap-1" ' +
            'style="font-size:14px;color:var(--le-on-surface);" data-copy-code="' + esc(item.trackingCode) + '">' +
            '<span>' + esc(item.trackingCode) + '</span>' +
            '<i data-lucide="copy" style="width:13px;height:13px;color:var(--le-muted);" aria-hidden="true"></i>' +
            '</button>' +
            sc.renderStatusBadge(item.currentStatus) +
            '</div>' +

            '<div class="d-flex flex-wrap gap-1 mb-2">' +
            '<span class="le-ship-badge ' + (item.serviceTypeCode === 'EXPRESS' ? 'le-badge-express' : 'le-badge-neutral') + '">' +
            esc(item.serviceTypeName || item.serviceTypeCode || 'STANDARD') + '</span>' +
            '<span class="le-ship-badge le-badge-neutral le-tabular">KL khai báo: ' + esc(sc.formatWeight(item.actualWeightGram)) + '</span>' +
            (Number(item.pickupAttemptCount || 0) > 0
                ? '<span class="le-ship-badge le-badge-warning le-tabular">Lần lấy ' + (Number(item.pickupAttemptCount) + 1) + '/3</span>'
                : '') +
            '</div>' +

            '<div class="d-flex align-items-baseline justify-content-between gap-2">' +
            '<div class="fw-bold" style="font-size:15px;">Shop: ' + esc(item.senderName || '—') + '</div>' +
            '<div class="le-tabular fw-semibold" style="font-size:13px;color:var(--le-ink-nav);">' + esc(item.senderPhone || '—') + '</div>' +
            '</div>' +
            '<div class="d-flex align-items-start justify-content-between gap-2 mt-1">' +
            '<p class="mb-0" style="font-size:13px;line-height:1.4;color:var(--le-ink-body);">' +
            esc(sc.formatFullAddress(item.pickupAddress)) +
            '</p>' +
            '<button type="button" class="le-btn-icon flex-shrink-0" data-toggle-pin-map="pk-' + esc(item.id) + '" ' +
            'data-pin-lat="' + esc(item.pickupAddress?.lat ?? '') + '" data-pin-lng="' + esc(item.pickupAddress?.lng ?? '') + '" ' +
            'data-pin-title="Lấy hàng · ' + esc(item.trackingCode) + '" data-pin-sub="' + esc(sc.formatFullAddress(item.pickupAddress)) + '" ' +
            'aria-label="Xem bản đồ tại chỗ" title="Xem bản đồ tại chỗ">' +
            '<i data-lucide="map" style="width:15px;height:15px;" aria-hidden="true"></i>' +
            '</button>' +
            '</div>' +
            '<div id="inline-pin-pk-' + esc(item.id) + '" class="mt-2 rounded border overflow-hidden d-none" style="height:180px;background:#F8FAFC;"></div>' +
            actions +
            '</article>';
    }

    function renderReturnCard(item) {
        const esc = sc.escapeHtml;
        const masked = sc.isMaskedPhone(item.senderPhone);
        const mapsUrl = sc.buildGoogleMapsUrl(item.pickupAddress);

        return '<article class="le-ship-card">' +
            '<div class="d-flex align-items-center justify-content-between gap-2 mb-2">' +
            '<button type="button" class="btn btn-link p-0 text-decoration-none fw-bold le-tabular d-inline-flex align-items-center gap-1" ' +
            'style="font-size:14px;color:var(--le-on-surface);" data-copy-code="' + esc(item.trackingCode) + '">' +
            '<span>' + esc(item.trackingCode) + '</span>' +
            '<i data-lucide="copy" style="width:13px;height:13px;color:var(--le-muted);" aria-hidden="true"></i>' +
            '</button>' +
            sc.renderStatusBadge(item.currentStatus) +
            '</div>' +
            '<div class="d-flex align-items-baseline justify-content-between gap-2">' +
            '<div class="fw-bold" style="font-size:15px;">Hoàn về: ' + esc(item.senderName || '—') + '</div>' +
            '<div class="le-tabular fw-semibold" style="font-size:13px;color:var(--le-ink-nav);">' + esc(item.senderPhone || '—') + '</div>' +
            '</div>' +
            '<div class="d-flex align-items-start justify-content-between gap-2 mt-1 mb-2">' +
            '<p class="mb-0" style="font-size:13px;line-height:1.4;color:var(--le-ink-body);">' +
            esc(sc.formatFullAddress(item.pickupAddress)) +
            '</p>' +
            '<button type="button" class="le-btn-icon flex-shrink-0" data-toggle-pin-map="ret-' + esc(item.id) + '" ' +
            'data-pin-lat="' + esc(item.pickupAddress?.lat ?? '') + '" data-pin-lng="' + esc(item.pickupAddress?.lng ?? '') + '" ' +
            'data-pin-title="Trả hoàn · ' + esc(item.trackingCode) + '" data-pin-sub="' + esc(sc.formatFullAddress(item.pickupAddress)) + '" ' +
            'aria-label="Xem bản đồ tại chỗ" title="Xem bản đồ tại chỗ">' +
            '<i data-lucide="map" style="width:15px;height:15px;" aria-hidden="true"></i>' +
            '</button>' +
            '</div>' +
            '<div id="inline-pin-ret-' + esc(item.id) + '" class="mb-2 rounded border overflow-hidden d-none" style="height:180px;background:#F8FAFC;"></div>' +
            '<div class="le-ship-actions">' +
            (!masked
                ? '<a href="tel:' + esc(item.senderPhone) + '" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" aria-label="Gọi Shop nhận hoàn">' +
                  '<i data-lucide="phone-call" style="width:18px;height:18px;color:var(--le-success);" aria-hidden="true"></i></a>'
                : '') +
            '<a href="' + esc(mapsUrl) + '" target="_blank" rel="noopener" class="le-ship-btn le-ship-btn-outline le-ship-btn-icon-sq" aria-label="Chỉ đường trả hoàn">' +
            '<i data-lucide="navigation" style="width:18px;height:18px;color:var(--le-info);" aria-hidden="true"></i></a>' +
            '<button type="button" class="le-ship-btn le-ship-btn-primary flex-grow-1" data-open-return="' + esc(item.id) + '">' +
            '<i data-lucide="corner-up-left" style="width:17px;height:17px;" aria-hidden="true"></i>' +
            '<span>Xác nhận trả Shop</span>' +
            '</button>' +
            '</div>' +
            '</article>';
    }

    function bindCardActions(container) {
        container.querySelectorAll('[data-copy-code]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                sc.copyText(btn.dataset.copyCode);
            });
        });

        container.querySelectorAll('[data-open-deliver]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const stop = state.allStops.find(function (s) { return s.id === btn.dataset.openDeliver; });
                if (stop) openDeliverSheet(stop);
            });
        });

        container.querySelectorAll('[data-open-exception]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const stop = state.allStops.find(function (s) { return s.id === btn.dataset.openException; });
                if (stop) openExceptionSheet(stop, 'fail');
            });
        });

        container.querySelectorAll('[data-view-pod]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const stop = state.allStops.find(function (s) { return s.id === btn.dataset.viewPod; });
                if (stop) openPodViewer(stop);
            });
        });

        container.querySelectorAll('[data-open-pickup-ok]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const item = state.pickupTasks.find(function (p) { return p.id === btn.dataset.openPickupOk; });
                if (item) openPickupSheet(item, 'success');
            });
        });

        container.querySelectorAll('[data-open-pickup-fail]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const item = state.pickupTasks.find(function (p) { return p.id === btn.dataset.openPickupFail; });
                if (item) openPickupSheet(item, 'fail');
            });
        });

        container.querySelectorAll('[data-open-return]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const item = state.returnTasks.find(function (r) { return r.id === btn.dataset.openReturn; });
                if (item) openReturnSheet(item);
            });
        });

        container.querySelectorAll('[data-toggle-pin-map]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
                const key = btn.getAttribute('data-toggle-pin-map');
                const box = document.getElementById('inline-pin-' + key);
                if (!box) return;
                const willOpen = box.classList.contains('d-none');
                box.classList.toggle('d-none', !willOpen);
                if (willOpen && !box.dataset.rendered && global.leMap) {
                    box.dataset.rendered = '1';
                    const latRaw = btn.getAttribute('data-pin-lat');
                    const lngRaw = btn.getAttribute('data-pin-lng');
                    const latVal = latRaw ? Number(latRaw) : null;
                    const lngVal = lngRaw ? Number(lngRaw) : null;
                    const sub = btn.getAttribute('data-pin-sub') || '';
                    await global.leMap.renderPinMap(box, {
                        lat: latVal,
                        lng: lngVal,
                        title: btn.getAttribute('data-pin-title') || 'Vị trí điểm dừng',
                        subtitle: sub,
                        externalUrl: global.leMap.buildGoogleMapsPinUrl(latVal, lngVal, sub),
                        zoom: 15,
                        openPopup: false
                    });
                }
            });
        });
    }

    // ================= SIGNATURE PAD =================
    function initSignaturePad() {
        const canvas = document.getElementById('deliver-sig-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        let drawing = false;

        function getPoint(ev) {
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            return {
                x: (ev.clientX - rect.left) * scaleX,
                y: (ev.clientY - rect.top) * scaleY
            };
        }

        canvas.addEventListener('pointerdown', function (ev) {
            ev.preventDefault();
            canvas.setPointerCapture(ev.pointerId);
            drawing = true;
            state.sigHasInk = true;
            const pt = getPoint(ev);
            ctx.lineWidth = 2.2;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = '#0F172A';
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
        });

        canvas.addEventListener('pointermove', function (ev) {
            if (!drawing) return;
            ev.preventDefault();
            const pt = getPoint(ev);
            ctx.lineTo(pt.x, pt.y);
            ctx.stroke();
        });

        function stopDraw() {
            drawing = false;
        }
        canvas.addEventListener('pointerup', stopDraw);
        canvas.addEventListener('pointercancel', stopDraw);
    }

    function clearSignaturePad() {
        const canvas = document.getElementById('deliver-sig-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        state.sigHasInk = false;
    }

    // ================= SHEET CONTROLLERS =================
    function resetPodPreview() {
        if (state.podPreviewUrl) {
            URL.revokeObjectURL(state.podPreviewUrl);
            state.podPreviewUrl = null;
        }
        state.podFile = null;
        const wrap = document.getElementById('deliver-pod-preview-wrap');
        const input = document.getElementById('deliver-pod-file');
        const btnLbl = document.getElementById('deliver-pod-btn-label');
        if (wrap) wrap.hidden = true;
        if (input) input.value = '';
        if (btnLbl) btnLbl.textContent = 'Chụp ảnh kiện hàng / người nhận';
    }

    function openDeliverSheet(stop) {
        if (state.balance.hasOpenHandover) {
            sc.showToast('Bạn đang mở phiếu bàn giao COD nên tạm khóa giao đơn mới', 'error');
            return;
        }
        state.selectedStop = stop;
        resetPodPreview();
        clearSignaturePad();

        document.getElementById('deliver-sheet-sub').textContent =
            '#' + (stop.stopSequence || '•') + ' · ' + stop.trackingCode + ' · ' + (stop.receiverName || '');

        const cod = Number(stop.expectedCodAmount || 0);
        const codPanel = document.getElementById('deliver-cod-panel');
        const codAmountEl = document.getElementById('deliver-cod-amount');
        const breakdownEl = document.getElementById('deliver-cod-breakdown');
        const confirmWrap = document.getElementById('deliver-cod-confirm-wrap');
        const checkbox = document.getElementById('deliver-cod-checkbox');
        const noteInput = document.getElementById('deliver-note-input');

        if (noteInput) noteInput.value = '';
        codPanel.classList.toggle('is-prepaid', cod <= 0);
        codAmountEl.textContent = sc.formatVnd(cod);

        if (cod > 0) {
            breakdownEl.textContent = stop.feePayer === 'RECEIVER'
                ? ('Tiền hàng COD: ' + sc.formatVnd(stop.codAmount) + ' + Cước người nhận trả: ' + sc.formatVnd(stop.shippingFee))
                : ('Tiền hàng COD: ' + sc.formatVnd(stop.codAmount) + ' (Shop trả cước)');
            confirmWrap.hidden = false;
            checkbox.checked = false;
        } else {
            breakdownEl.textContent = 'Đơn trả trước — không thu tiền mặt người nhận.';
            confirmWrap.hidden = true;
            checkbox.checked = true;
        }

        document.getElementById('sheet-deliver').hidden = false;
        sc.renderLucide();
    }

    async function submitDelivery() {
        const stop = state.selectedStop;
        if (!stop) return;

        const cod = Number(stop.expectedCodAmount || 0);
        const checkbox = document.getElementById('deliver-cod-checkbox');
        if (cod > 0 && (!checkbox || !checkbox.checked)) {
            sc.showToast('Vui lòng tích xác nhận đã thu đủ ' + sc.formatVnd(cod) + ' từ người nhận', 'error');
            return;
        }

        const btn = document.getElementById('btn-submit-deliver');
        btn.disabled = true;
        const origHtml = btn.innerHTML;
        btn.innerHTML = '<i data-lucide="loader-2" class="le-spin" style="width:17px;height:17px;"></i><span>Đang xử lý...</span>';
        sc.renderLucide();

        try {
            let uploadedPodUrl = stop.podImageUrl || null;
            if (state.podFile) {
                const compressed = await sc.compressPodImage(state.podFile);
                const fd = new FormData();
                fd.append('file', compressed);
                const upRes = await sc.apiMutation('/api/shipper/stops/' + encodeURIComponent(stop.id) + '/pod', {
                    method: 'POST',
                    body: fd
                });
                if (!upRes.ok) {
                    const upErr = await sc.parseApiError(upRes);
                    sc.showToast(upErr.message, 'error');
                    return;
                }
                const upData = await upRes.json();
                uploadedPodUrl = upData.podImageUrl || null;
            }

            const canvas = document.getElementById('deliver-sig-canvas');
            const signatureData = (state.sigHasInk && canvas) ? canvas.toDataURL('image/png') : null;
            const gps = await sc.captureOptionalGps();
            const note = (document.getElementById('deliver-note-input')?.value || '').trim();

            const res = await sc.apiMutation('/api/shipper/stops/' + encodeURIComponent(stop.id) + '/deliver', {
                method: 'POST',
                body: {
                    podImageUrl: uploadedPodUrl,
                    podReceiverSignature: signatureData,
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                }
            });

            if (!res.ok) {
                const err = await sc.parseApiError(res);
                sc.showToast(err.message, 'error');
                return;
            }

            document.getElementById('sheet-deliver').hidden = true;
            sc.showToast('Đã giao thành công đơn ' + stop.trackingCode);
            await loadAllData();
        } finally {
            btn.disabled = false;
            btn.innerHTML = origHtml;
            sc.renderLucide();
        }
    }

    function openExceptionSheet(stop, mode) {
        state.selectedStop = stop;
        document.getElementById('exception-sheet-sub').textContent =
            '#' + (stop.stopSequence || '•') + ' · ' + stop.trackingCode + ' · ' + (stop.receiverName || '');
        document.getElementById('exception-note-input').value = '';
        switchExceptionMode(mode || 'fail');
        document.getElementById('sheet-exception').hidden = false;
        sc.renderLucide();
    }

    function switchExceptionMode(mode) {
        state.exceptionMode = mode === 'refuse' ? 'refuse' : 'fail';
        document.querySelectorAll('[data-exc-mode]').forEach(function (tab) {
            tab.classList.toggle('is-active', tab.dataset.excMode === state.exceptionMode);
        });

        const stop = state.selectedStop;
        const banner = document.getElementById('exception-rule-banner');
        const btnLbl = document.getElementById('btn-submit-exception-label');
        const codes = state.exceptionMode === 'refuse' ? REFUSE_REASON_CODES : FAIL_REASON_CODES;

        if (state.exceptionMode === 'fail') {
            const nextAttempt = Number(stop?.attemptCount || 0) + 1;
            const rescueCount = Number(stop?.rescueCount || 0);
            banner.textContent = (nextAttempt >= 3 || rescueCount >= 1)
                ? ('Lần giao thất bại thứ ' + nextAttempt + '/3 — đơn sẽ tự động chuyển sang Chờ hoàn / Hoàn hàng.')
                : ('Lần giao thất bại thứ ' + nextAttempt + '/3 — cuối ca cần quét trả kiện về Bưu cục để hẹn giao lại.');
            btnLbl.textContent = 'Xác nhận giao thất bại';
        } else {
            const rescueCount = Number(stop?.rescueCount || 0);
            banner.textContent = rescueCount >= 1
                ? 'Đơn đã qua cứu đơn — từ chối nhận sẽ chuyển thẳng sang Hoàn hàng.'
                : 'Khách từ chối nhận — đơn sẽ chuyển sang Chờ hoàn 24h để Shop có thể Cứu đơn.';
            btnLbl.textContent = 'Xác nhận khách từ chối';
        }

        const listEl = document.getElementById('exception-reason-list');
        listEl.innerHTML = codes.map(function (code, idx) {
            return '<label class="le-ship-reason-option">' +
                '<input type="radio" name="exc-reason-radio" class="form-check-input m-0" value="' + sc.escapeHtml(code) + '"' +
                (idx === 0 ? ' checked' : '') + '>' +
                '<span>' + sc.escapeHtml(sc.FAILURE_REASONS[code] || code) + '</span>' +
                '</label>';
        }).join('');
    }

    async function submitException() {
        const stop = state.selectedStop;
        if (!stop) return;
        const checked = document.querySelector('input[name="exc-reason-radio"]:checked');
        const reasonCode = checked ? checked.value : (state.exceptionMode === 'refuse' ? 'RECEIVER_REFUSED' : 'RECEIVER_ABSENT');
        const note = (document.getElementById('exception-note-input')?.value || '').trim();

        const btn = document.getElementById('btn-submit-exception');
        btn.disabled = true;
        try {
            const gps = await sc.captureOptionalGps();
            const endpoint = state.exceptionMode === 'refuse'
                ? '/api/shipper/stops/' + encodeURIComponent(stop.id) + '/refuse'
                : '/api/shipper/stops/' + encodeURIComponent(stop.id) + '/fail';

            const res = await sc.apiMutation(endpoint, {
                method: 'POST',
                body: {
                    reasonCode: reasonCode,
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                }
            });

            if (!res.ok) {
                const err = await sc.parseApiError(res);
                sc.showToast(err.message, 'error');
                return;
            }

            document.getElementById('sheet-exception').hidden = true;
            sc.showToast('Đã ghi nhận trạng thái đơn ' + stop.trackingCode);
            await loadAllData();
        } finally {
            btn.disabled = false;
        }
    }

    function openPickupSheet(shipment, mode) {
        state.selectedShipment = shipment;
        document.getElementById('pickup-sheet-sub').textContent =
            shipment.trackingCode + ' · Shop ' + (shipment.senderName || '');
        document.getElementById('pickup-note-input').value = '';
        switchPickupMode(mode || 'success');
        document.getElementById('sheet-pickup').hidden = false;
        sc.renderLucide();
    }

    function switchPickupMode(mode) {
        state.pickupMode = mode === 'fail' ? 'fail' : 'success';
        document.querySelectorAll('[data-pickup-mode]').forEach(function (tab) {
            tab.classList.toggle('is-active', tab.dataset.pickupMode === state.pickupMode);
        });

        const failWrap = document.getElementById('pickup-fail-reasons-wrap');
        const warnEl = document.getElementById('pickup-attempt-warning');
        const btn = document.getElementById('btn-submit-pickup');
        const btnLbl = document.getElementById('btn-submit-pickup-label');

        if (state.pickupMode === 'fail') {
            failWrap.hidden = false;
            const nextTry = Number(state.selectedShipment?.pickupAttemptCount || 0) + 1;
            warnEl.textContent = nextTry >= 3
                ? 'Lần lấy thất bại thứ 3/3 — vận đơn sẽ tự động chuyển sang ĐÃ HỦY (CANCELLED).'
                : ('Lần lấy thất bại thứ ' + nextTry + '/3.');
            btn.className = 'le-ship-btn le-ship-btn-primary flex-grow-1';
            btnLbl.textContent = 'Xác nhận lấy thất bại';
        } else {
            failWrap.hidden = true;
            btn.className = 'le-ship-btn le-ship-btn-success flex-grow-1';
            btnLbl.textContent = 'Xác nhận đã lấy hàng';
        }
    }

    async function submitPickup() {
        const s = state.selectedShipment;
        if (!s) return;

        const isSuccess = state.pickupMode === 'success';
        const reasonCode = isSuccess ? null : (document.getElementById('pickup-reason-select')?.value || 'OTHER');
        const note = (document.getElementById('pickup-note-input')?.value || '').trim();

        const btn = document.getElementById('btn-submit-pickup');
        btn.disabled = true;
        try {
            const gps = await sc.captureOptionalGps();
            const res = await sc.apiMutation('/api/shipper/shipments/' + encodeURIComponent(s.id) + '/pickup', {
                method: 'POST',
                body: {
                    success: isSuccess,
                    reasonCode: reasonCode,
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                }
            });

            if (!res.ok) {
                const err = await sc.parseApiError(res);
                sc.showToast(err.message, 'error');
                return;
            }

            const updatedPickup = await res.json().catch(function () { return null; });
            if (updatedPickup && updatedPickup.id) {
                state.pickupTasks = state.pickupTasks.map(function (item) {
                    return item.id === updatedPickup.id ? updatedPickup : item;
                });
                renderSummary();
                renderTasks();
            }
            document.getElementById('sheet-pickup').hidden = true;
            sc.showToast(isSuccess ? ('Đã lấy hàng đơn ' + s.trackingCode) : ('Đã báo lấy thất bại ' + s.trackingCode));
            await loadAllData();
        } finally {
            btn.disabled = false;
        }
    }

    function openReturnSheet(shipment) {
        state.selectedShipment = shipment;
        document.getElementById('return-sheet-sub').textContent = shipment.trackingCode;
        document.getElementById('return-shop-line').textContent =
            'Người nhận hoàn: ' + (shipment.senderName || '—') + ' · ' + (shipment.senderPhone || '—');
        document.getElementById('return-addr-line').textContent = sc.formatFullAddress(shipment.pickupAddress);
        document.getElementById('return-note-input').value = '';
        document.getElementById('sheet-return').hidden = false;
        sc.renderLucide();
    }

    async function submitReturnComplete() {
        const s = state.selectedShipment;
        if (!s) return;
        const note = (document.getElementById('return-note-input')?.value || '').trim();
        const btn = document.getElementById('btn-submit-return');
        btn.disabled = true;

        try {
            const gps = await sc.captureOptionalGps();
            const res = await sc.apiMutation('/api/shipper/shipments/' + encodeURIComponent(s.id) + '/return-complete', {
                method: 'POST',
                body: {
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                }
            });
            if (!res.ok) {
                const err = await sc.parseApiError(res);
                sc.showToast(err.message, 'error');
                return;
            }
            document.getElementById('sheet-return').hidden = true;
            sc.showToast('Đã hoàn trả đơn ' + s.trackingCode + ' về Shop');
            await loadAllData();
        } finally {
            btn.disabled = false;
        }
    }

    function openPodViewer(stop) {
        const body = document.getElementById('pod-viewer-body');
        if (!body) return;
        let html = '<div class="le-tabular fw-bold" style="font-size:14px;">Mã đơn: ' + sc.escapeHtml(stop.trackingCode) + '</div>';
        if (stop.podImageUrl) {
            html += '<div><div class="fw-semibold mb-1" style="font-size:12.5px;">Ảnh hiện trường giao hàng:</div>' +
                '<img src="' + sc.escapeHtml(stop.podImageUrl) + '" alt="Ảnh chứng từ giao hàng" class="w-100 rounded-3 border"></div>';
        }
        if (stop.podReceiverSignature) {
            html += '<div><div class="fw-semibold mb-1" style="font-size:12.5px;">Chữ ký xác nhận:</div>' +
                '<img src="' + sc.escapeHtml(stop.podReceiverSignature) + '" alt="Chữ ký người nhận" class="w-100 rounded-3 border bg-white p-2" style="max-height:140px;object-fit:contain;"></div>';
        }
        body.innerHTML = html;
        document.getElementById('sheet-pod-view').hidden = false;
    }

    // ================= QUICK SCAN / CODE JUMP =================
    function handleQuickCodeJump(rawCode) {
        const needle = (rawCode || '').trim().toUpperCase();
        if (!needle) return;

        const matchCode = function (tc) {
            if (!tc) return false;
            const upper = tc.toUpperCase();
            return upper === needle || (needle.length >= 4 && upper.endsWith(needle));
        };

        const foundStop = state.allStops.find(function (s) { return matchCode(s.trackingCode); });
        if (foundStop) {
            state.activeTab = 'delivery';
            state.statusFilter = isStopActive(foundStop) ? 'active' : 'all';
            renderTasks();
            if (foundStop.shipmentStatus === 'OUT_FOR_DELIVERY' && (foundStop.stopStatus === 'PENDING' || foundStop.stopStatus === 'ARRIVED')) {
                openDeliverSheet(foundStop);
            } else {
                sc.showToast('Đã tìm thấy đơn giao ' + foundStop.trackingCode);
            }
            return;
        }

        const foundPickup = state.pickupTasks.find(function (p) { return matchCode(p.trackingCode); });
        if (foundPickup) {
            state.activeTab = 'pickup';
            state.statusFilter = isPickupActive(foundPickup) ? 'active' : 'all';
            renderTasks();
            if (isPickupActive(foundPickup)) {
                openPickupSheet(foundPickup, 'success');
            } else {
                sc.showToast('Đã tìm thấy đơn lấy ' + foundPickup.trackingCode);
            }
            return;
        }

        const foundReturn = state.returnTasks.find(function (r) { return matchCode(r.trackingCode); });
        if (foundReturn) {
            state.activeTab = 'return';
            state.statusFilter = 'all';
            renderTasks();
            openReturnSheet(foundReturn);
            return;
        }

        sc.showToast('Không tìm thấy mã "' + needle + '" trong danh sách việc của bạn', 'error');
    }

    global.shipperScanHandler = handleQuickCodeJump;

    // ================= EVENT LISTENERS =================
    function initEvents() {
        initSignaturePad();

        document.querySelectorAll('[data-shipper-refresh]').forEach(function (btn) {
            btn.addEventListener('click', loadAllData);
        });

        document.getElementById('task-date-input')?.addEventListener('change', function (e) {
            state.routeDate = e.target.value || state.todayIso;
            loadAllData();
        });

        document.getElementById('btn-reset-today')?.addEventListener('click', function () {
            state.routeDate = state.todayIso;
            const dateInput = document.getElementById('task-date-input');
            if (dateInput) dateInput.value = state.todayIso;
            loadAllData();
        });

        const searchInput = document.getElementById('task-search-input');
        const clearBtn = document.getElementById('btn-clear-search');
        searchInput?.addEventListener('input', function () {
            state.searchQuery = (searchInput.value || '').trim();
            if (clearBtn) clearBtn.hidden = !state.searchQuery;
            renderTasks();
        });

        clearBtn?.addEventListener('click', function () {
            if (searchInput) searchInput.value = '';
            state.searchQuery = '';
            clearBtn.hidden = true;
            renderTasks();
        });

        document.querySelectorAll('[data-task-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.activeTab = btn.dataset.taskTab;
                renderTasks();
            });
        });

        document.querySelectorAll('[data-status-filter]').forEach(function (chip) {
            chip.addEventListener('click', function () {
                state.statusFilter = chip.dataset.statusFilter;
                renderTasks();
            });
        });

        // Sheet close handlers
        document.querySelectorAll('[data-close-sheet]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const target = document.getElementById(btn.dataset.closeSheet);
                if (target) target.hidden = true;
            });
        });

        ['sheet-deliver', 'sheet-exception', 'sheet-pickup', 'sheet-return', 'sheet-pod-view'].forEach(function (id) {
            const backdrop = document.getElementById(id);
            backdrop?.addEventListener('click', function (e) {
                if (e.target === backdrop) backdrop.hidden = true;
            });
        });

        // Deliver sheet controls
        document.getElementById('deliver-pod-file')?.addEventListener('change', function (e) {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (state.podPreviewUrl) URL.revokeObjectURL(state.podPreviewUrl);
            state.podFile = file;
            state.podPreviewUrl = URL.createObjectURL(file);
            document.getElementById('deliver-pod-preview').src = state.podPreviewUrl;
            document.getElementById('deliver-pod-preview-wrap').hidden = false;
            document.getElementById('deliver-pod-btn-label').textContent = 'Đổi ảnh chứng từ khác';
        });

        document.getElementById('btn-remove-pod-photo')?.addEventListener('click', resetPodPreview);
        document.getElementById('btn-clear-signature')?.addEventListener('click', clearSignaturePad);

        document.querySelectorAll('[data-quick-note]').forEach(function (chip) {
            chip.addEventListener('click', function () {
                const input = document.getElementById('deliver-note-input');
                if (input) input.value = chip.dataset.quickNote || '';
            });
        });

        document.getElementById('btn-submit-deliver')?.addEventListener('click', submitDelivery);

        // Exception sheet controls
        document.querySelectorAll('[data-exc-mode]').forEach(function (tab) {
            tab.addEventListener('click', function () {
                switchExceptionMode(tab.dataset.excMode);
            });
        });
        document.getElementById('btn-submit-exception')?.addEventListener('click', submitException);

        // Pickup sheet controls
        document.querySelectorAll('[data-pickup-mode]').forEach(function (tab) {
            tab.addEventListener('click', function () {
                switchPickupMode(tab.dataset.pickupMode);
            });
        });
        document.getElementById('btn-submit-pickup')?.addEventListener('click', submitPickup);

        // Return sheet controls
        document.getElementById('btn-submit-return')?.addEventListener('click', submitReturnComplete);
    }

    document.addEventListener('DOMContentLoaded', function () {
        initEvents();
        loadAllData();
    });
})(window);

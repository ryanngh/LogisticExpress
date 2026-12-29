(function (global) {
    'use strict';

    const ROUTE_COLORS = ['#DC2626', '#15803D', '#2563EB', '#D97706', '#7C3AED', '#0D9488', '#DB2777', '#0891B2'];
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    const ROUTE_STATUS_META = {
        PLANNED: { label: 'Chờ xuất tuyến', cls: 'le-badge-warning' },
        IN_PROGRESS: { label: 'Đang giao', cls: 'le-badge-info' },
        COMPLETED: { label: 'Đã hoàn thành', cls: 'le-badge-success' },
        HANDED_OVER: { label: 'Đã đóng ca', cls: 'le-badge-neutral' },
        CANCELLED: { label: 'Đã hủy tuyến', cls: 'le-badge-danger' }
    };

    const SOLVER_UI_STATES = {
        NOT_OPTIMIZED: { badge: 'Chưa tối ưu', cls: 'le-badge-neutral', spin: false },
        PREPARING: { badge: 'Đang chuẩn bị dữ liệu', cls: 'le-badge-info', spin: true },
        OPTIMIZING: { badge: 'Đang tối ưu VRPTW', cls: 'le-badge-info', spin: true },
        SUCCESS: { badge: 'Đã tối ưu thành công', cls: 'le-badge-success', spin: false },
        PARTIAL: { badge: 'Tối ưu một phần', cls: 'le-badge-warning', spin: false },
        INFEASIBLE: { badge: 'Không khả thi', cls: 'le-badge-danger', spin: false },
        FAILED: { badge: 'Tối ưu thất bại', cls: 'le-badge-danger', spin: false }
    };

    let mapCtrl = null;
    let manualDispatchModal = null;
    let manualAtDestShipments = [];
    let allHubs = [];
    let activeShippers = [];
    let shipperLoadMap = new Map();
    let currentRoutes = [];
    let currentBounds = [];
    let selectedRouteKey = null;
    const routeVisibility = new Map();

    function getMainMeta() {
        const main = document.getElementById('main-content');
        return {
            isAdmin: main?.getAttribute('data-is-admin') === 'true',
            hasHub: main?.getAttribute('data-has-hub') === 'true',
            staffHubId: (main?.getAttribute('data-staff-hub-id') || '').trim()
        };
    }

    function getLocalDateIso() {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    function getRouteId(r) {
        if (!r) return '';
        const trimmed = String(r.routeId || r.id || '').trim();
        return UUID_RE.test(trimmed) ? trimmed : '';
    }

    function getRouteKey(r, idx) {
        return getRouteId(r) || ('route-' + idx);
    }

    function getSelectedHubId() {
        const sel = document.getElementById('vrptw-hub-filter');
        const val = sel ? (sel.value || '').trim() : '';
        if (val) return val;
        const meta = getMainMeta();
        if (!meta.isAdmin && meta.staffHubId) return meta.staffHubId;
        return '';
    }

    function requiresHubSelection() {
        const meta = getMainMeta();
        return meta.isAdmin && !meta.hasHub && !getSelectedHubId();
    }

    async function ensureMap() {
        if (mapCtrl || !global.leMap) return mapCtrl;
        const container = document.getElementById('vrptw-map');
        if (!container) return null;
        mapCtrl = await global.leMap.createMap(container, { center: [10.7769, 106.7009], zoom: 12 });
        return mapCtrl;
    }

    function setText(id, text) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    function setSolverStatus(stateKey, text, metaText) {
        const meta = SOLVER_UI_STATES[stateKey] || SOLVER_UI_STATES.NOT_OPTIMIZED;
        const badge = document.getElementById('vrptw-status-badge');
        const textEl = document.getElementById('vrptw-status-text');
        const metaEl = document.getElementById('vrptw-status-meta');
        const spinner = document.getElementById('vrptw-status-spinner');
        if (badge) {
            badge.className = 'le-badge ' + meta.cls;
            badge.textContent = meta.badge;
        }
        if (textEl) textEl.textContent = text || '';
        if (metaEl) metaEl.textContent = metaText || '';
        if (spinner) spinner.classList.toggle('d-none', !meta.spin);
    }

    function resetMetrics() {
        setText('vrptw-m-total', '—');
        setText('vrptw-m-assigned', '—');
        setText('vrptw-m-assigned-sub', 'Đã gán vào lộ trình');
        setText('vrptw-m-unassigned', '—');
        setText('vrptw-m-vehicles', '—');
        setText('vrptw-m-routes', '—');
        setText('vrptw-m-distance', '—');
        setText('vrptw-m-savings', 'Chưa có dữ liệu so sánh');
        setText('vrptw-m-duration', '—');
        setText('vrptw-m-violations', '—');
        setText('vrptw-m-violations-sub', 'Vi phạm khung giờ / quá tải / thiếu GPS');
    }

    function renderMetrics(batch, liveRoutesFallback) {
        if (!batch) {
            resetMetrics();
            if (Array.isArray(liveRoutesFallback) && liveRoutesFallback.length > 0) {
                const totalParcels = liveRoutesFallback.reduce(function (a, r) { return a + (r.totalParcels || (r.stops ? r.stops.length : 0)); }, 0);
                setText('vrptw-m-total', String(totalParcels));
                setText('vrptw-m-assigned', String(totalParcels));
                setText('vrptw-m-unassigned', '0');
                setText('vrptw-m-vehicles', String(liveRoutesFallback.length));
                setText('vrptw-m-routes', String(liveRoutesFallback.length));
                setSolverStatus('SUCCESS', 'Đang hiển thị các tuyến giao hàng thủ công đã tạo trong ngày.', '');
            } else {
                setSolverStatus('NOT_OPTIMIZED', 'Chọn Bưu cục phát hàng và nhấn "Chạy tối ưu VRPTW" để hệ thống lập lộ trình cho các đơn đã về kho (AT_DEST_HUB).', '');
            }
            return;
        }

        const assigned = Number(batch.assignedOrders ?? 0);
        const unassigned = Number(batch.unassignedOrders ?? 0);
        const total = Number(batch.totalCandidateOrders ?? (assigned + unassigned));
        const routesCount = Number(batch.routesCount ?? (Array.isArray(batch.routes) ? batch.routes.length : 0));
        const twViolations = Number(batch.timeWindowViolations ?? 0);
        const totalConstraintsUnmet = twViolations + unassigned;

        setText('vrptw-m-total', String(total));
        setText('vrptw-m-assigned', String(assigned));
        setText('vrptw-m-assigned-sub', total > 0 ? ('Đạt ' + Math.round((assigned / total) * 100) + '% tổng đơn') : 'Đã gán vào lộ trình');
        setText('vrptw-m-unassigned', String(unassigned));
        const unEl = document.getElementById('vrptw-m-unassigned');
        if (unEl) unEl.style.color = unassigned > 0 ? 'var(--le-primary-hover)' : 'var(--le-on-surface)';

        setText('vrptw-m-vehicles', String(batch.vehiclesUsed ?? 0));
        setText('vrptw-m-routes', String(routesCount));
        setText('vrptw-m-distance', (batch.baselineDistanceKm ?? 0) + ' → ' + (batch.optimizedDistanceKm ?? 0) + ' km');
        setText('vrptw-m-savings', 'Tiết kiệm: ' + (batch.savingsPercent ?? 0) + '% quãng đường');
        setText('vrptw-m-duration', (batch.totalDurationMinutes ?? 0) + ' phút');
        setText('vrptw-m-violations', String(totalConstraintsUnmet));
        setText('vrptw-m-violations-sub', 'Khung giờ: ' + twViolations + ' · Đơn rớt: ' + unassigned);

        const st = (batch.solverStatus || '').toUpperCase();
        const metaInfo = (batch.hubCode || '') + ' · ' + (batch.routeDate || '') + (batch.shiftStartTime ? (' · Xuất phát ' + batch.shiftStartTime) : '');
        if (st === 'INFEASIBLE' || (assigned === 0 && total > 0)) {
            setSolverStatus('INFEASIBLE', 'Không tìm được phương án khả thi cho các đơn hiện có. Hãy kiểm tra tải trọng xe, khung giờ giao hoặc tọa độ GPS.', metaInfo);
        } else if (st === 'PARTIAL' || unassigned > 0) {
            setSolverStatus('PARTIAL', 'Tối ưu một phần: đã phân bổ ' + assigned + '/' + total + ' đơn. Còn ' + unassigned + ' đơn không thỏa mãn ràng buộc.', metaInfo);
        } else if (st === 'FAILED') {
            setSolverStatus('FAILED', 'Không thể lập lộ trình. Vui lòng kiểm tra lại dữ liệu đơn hàng.', metaInfo);
        } else {
            setSolverStatus('SUCCESS', 'Đã tối ưu thành công ' + assigned + '/' + total + ' đơn vào ' + routesCount + ' tuyến. Kiểm tra lộ trình và bấm "Xuất tuyến" để giao Shipper.', metaInfo);
        }
    }

    function renderClusters(clusters) {
        const box = document.getElementById('vrptw-clusters-box');
        if (!box) return;
        const esc = global.opsCommon.escapeHtml;
        if (!clusters || clusters.length === 0) {
            box.innerHTML = '<span class="text-muted">Chưa có đơn hàng ở trạng thái sẵn sàng giao phát (AT_DEST_HUB) tại bưu cục này.</span>';
            return;
        }
        box.innerHTML = '<div class="d-flex flex-wrap gap-1">' + clusters.map(function (c) {
            return '<span class="badge bg-light text-dark border le-tabular">' + esc(c.wardName || c.wardCode) +
                ': ' + c.shipmentCount + ' đơn (' + (c.totalWeightGram / 1000).toFixed(1) + ' kg)</span>';
        }).join('') + '</div>';
    }

    function renderUnassignedAndWarnings(batch) {
        const box = document.getElementById('vrptw-unassigned-box');
        const warnList = document.getElementById('vrptw-warnings-list');
        const itemList = document.getElementById('vrptw-unassigned-list');
        if (!box || !warnList || !itemList) return;

        const warnings = (batch && Array.isArray(batch.constraintWarnings)) ? batch.constraintWarnings : [];
        const unassigned = (batch && Array.isArray(batch.unassignedShipments)) ? batch.unassignedShipments : [];
        if (warnings.length === 0 && unassigned.length === 0) {
            box.classList.add('d-none');
            warnList.innerHTML = '';
            itemList.innerHTML = '';
            return;
        }
        box.classList.remove('d-none');
        const esc = global.opsCommon.escapeHtml;
        warnList.innerHTML = warnings.map(function (w) {
            return '<div class="p-2 rounded border bg-warning-subtle text-dark">' + esc(w) + '</div>';
        }).join('');
        itemList.innerHTML = unassigned.map(function (u) {
            return '<div class="p-2 rounded border bg-light small">' +
                '<div class="d-flex justify-content-between align-items-center gap-2">' +
                '<a href="/ops/shipments/' + encodeURIComponent(u.trackingCode) + '" class="fw-bold font-monospace text-decoration-none" style="color:var(--le-primary);">' + esc(u.trackingCode) + '</a>' +
                '<span class="le-badge le-badge-danger">' + esc(u.reasonCode) + '</span>' +
                '</div>' +
                '<div class="text-muted le-tabular">' + (u.weightGram || 0) + 'g · ' + esc(u.wardName || '—') + ' · Hẹn: ' + esc(u.timeWindowLabel || 'Cả ca') + '</div>' +
                '<div class="text-danger mt-1">' + esc(u.reasonMessage) + '</div>' +
                '</div>';
        }).join('');
    }

    function showFleetAlert(type, message) {
        global.opsCommon.showToast(message, type);
    }

    function clearMapLayers() {
        if (mapCtrl) mapCtrl.clearAll();
        currentBounds = [];
    }

    async function renderMapAndRoutes(batch, liveRoutesFallback) {
        const esc = global.opsCommon.escapeHtml;
        const map = await ensureMap();
        const routes = (batch && Array.isArray(batch.routes) && batch.routes.length > 0)
            ? batch.routes
            : (Array.isArray(liveRoutesFallback) ? liveRoutesFallback : []);

        currentRoutes = routes;
        currentBounds = [];
        if (selectedRouteKey && !routes.some(function (r, idx) { return getRouteKey(r, idx) === selectedRouteKey; })) {
            selectedRouteKey = null;
        }
        if (!selectedRouteKey && routes.length > 0) {
            selectedRouteKey = getRouteKey(routes[0], 0);
        }

        const firstLive = routes[0];
        const hubLat = Number((batch && batch.hubLat) || (firstLive && firstLive.hubLat) || 10.7769);
        const hubLng = Number((batch && batch.hubLng) || (firstLive && firstLive.hubLng) || 106.7009);
        const hubCode = (batch && batch.hubCode) || (firstLive && firstLive.hubCode) || 'HUB';
        const hubName = (batch && batch.hubName) || (firstLive && firstLive.hubName) || hubCode;
        const shiftStartStr = (batch && batch.shiftStartTime) || '08:00';

        if (map) {
            map.clearAll();
            if (routes.length > 0 || batch) {
                currentBounds.push([hubLat, hubLng]);
                map.addMarker({
                    id: 'depot-hub',
                    groupId: '__depot__',
                    lat: hubLat,
                    lng: hubLng,
                    label: 'HUB ' + hubCode,
                    color: '#111827',
                    shape: 'depot',
                    popupHtml: '<strong>Điểm xuất phát &amp; kết thúc: ' + esc(hubName) + '</strong><br><span class="font-monospace small">' + esc(hubCode) + '</span>'
                });
            }

            routes.forEach(function (route, idx) {
                const routeKey = getRouteKey(route, idx);
                if (!routeVisibility.has(routeKey)) routeVisibility.set(routeKey, true);
                const visible = routeVisibility.get(routeKey);
                const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
                const latLngs = [[hubLat, hubLng]];

                (route.stops || []).forEach(function (stop) {
                    const latVal = stop.lat != null ? Number(stop.lat) : (stop.deliveryAddress && stop.deliveryAddress.lat != null ? Number(stop.deliveryAddress.lat) : null);
                    const lngVal = stop.lng != null ? Number(stop.lng) : (stop.deliveryAddress && stop.deliveryAddress.lng != null ? Number(stop.deliveryAddress.lng) : null);
                    if (latVal == null || lngVal == null || isNaN(latVal) || isNaN(lngVal)) return;

                    const pt = [latVal, lngVal];
                    latLngs.push(pt);
                    currentBounds.push(pt);

                    const addrSum = stop.addressSummary || (stop.deliveryAddress && stop.deliveryAddress.streetDetail) || '';
                    const fullAddrQuery = [addrSum, stop.wardName, stop.provinceName || (stop.deliveryAddress && stop.deliveryAddress.provinceName)].filter(Boolean).join(', ');
                    const gmapsUrl = global.leMap.buildGoogleMapsPinUrl(latVal, lngVal, fullAddrQuery || addrSum);
                    const popup = '<div style="min-width:210px;font-family:Inter,sans-serif;">' +
                        '<div class="fw-bold" style="color:' + color + ';">#' + stop.stopSequence + ' · ' + esc(stop.trackingCode) + '</div>' +
                        (stop.receiverName ? '<div class="small fw-semibold">' + esc(stop.receiverName) + '</div>' : '') +
                        '<div class="small text-muted">' + esc(addrSum) + (stop.wardName ? (' · ' + esc(stop.wardName)) : '') + '</div>' +
                        '<div class="small mt-1 le-tabular">ETA: <strong>' + esc(stop.etaLabel || '--:--') + '</strong>' +
                        (stop.timeWindowLabel ? (' · Hẹn: ' + esc(stop.timeWindowLabel)) : '') + '</div>' +
                        '<div class="small text-muted">' + esc(stop.serviceTypeCode || '—') + ' · ' + (stop.weightGram || stop.actualWeightGram || 0) + 'g</div>' +
                        '<div class="mt-1"><a href="' + esc(gmapsUrl) + '" target="_blank" rel="noopener" style="font-size:11.5px;font-weight:600;color:#2563EB;">Mở Google Maps &nearr;</a></div>' +
                        '</div>';

                    map.addMarker({
                        id: 'stop-' + routeKey + '-' + stop.stopSequence,
                        groupId: routeKey,
                        lat: latVal,
                        lng: lngVal,
                        label: String(stop.stopSequence),
                        color: color,
                        size: 26,
                        popupHtml: popup
                    });
                });

                latLngs.push([hubLat, hubLng]);
                if (latLngs.length >= 2) {
                    map.addPolyline({
                        groupId: routeKey,
                        points: latLngs,
                        color: color,
                        weight: 4,
                        opacity: 0.88,
                        dashed: route.status === 'PLANNED'
                    });
                }
                map.setGroupVisible(routeKey, visible);
            });

            if (selectedRouteKey) {
                map.highlightGroup(selectedRouteKey);
            }
            if (currentBounds.length > 0) {
                map.fitBounds(currentBounds, 36);
            }
        }

        const routesBox = document.getElementById('vrptw-routes-box');
        if (!routesBox) return;
        if (routes.length === 0) {
            routesBox.innerHTML = '<div class="text-muted small py-2">Chưa có tuyến giao hàng nào được tạo cho Hub và ngày đã chọn.</div>';
            return;
        }

        routesBox.innerHTML = routes.map(function (r, idx) {
            const routeId = getRouteId(r);
            const routeKey = getRouteKey(r, idx);
            const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
            const isSelected = selectedRouteKey === routeKey;
            const isVisible = routeVisibility.get(routeKey) !== false;
            const stMeta = ROUTE_STATUS_META[r.status] || { label: r.status || '—', cls: 'le-badge-neutral' };

            let actionHeaderHtml = '<span class="le-badge ' + stMeta.cls + '">' + esc(stMeta.label) + '</span>';
            if (r.status === 'PLANNED' && routeId) {
                actionHeaderHtml = '<div class="d-flex align-items-center gap-1">' +
                    '<span class="le-badge ' + stMeta.cls + '">Chờ xuất tuyến</span>' +
                    '<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:3px 10px;font-size:12px;" data-start-route="' + esc(routeId) + '">Xuất tuyến</button>' +
                    '<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2" style="min-height:28px;font-size:12px;" data-cancel-route="' + esc(routeId) + '">Hủy tuyến</button>' +
                    '</div>';
            }

            const canSim = (r.status === 'PLANNED' || r.status === 'IN_PROGRESS') && !!routeId;
            const simControls = canSim
                ? '<div class="d-flex flex-wrap align-items-center gap-1 mt-2">' +
                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-sim-action="start" data-sim-route="' + esc(routeId) + '">Bật mô phỏng GPS</button>' +
                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-sim-action="stop" data-sim-route="' + esc(routeId) + '">Dừng GPS</button>' +
                    '<span class="small text-muted ms-1" id="sim-status-' + esc(routeId) + '"></span>' +
                  '</div>'
                : '';

            const isManualRoute = !r.optimizationBatchId && (r.optimizedDistanceKm == null || Number(r.optimizedDistanceKm) === 0);
            const kmText = isManualRoute
                ? 'Tuyến thủ công'
                : (r.optimizedDistanceKm != null ? (r.optimizedDistanceKm + ' km') : 'Tuyến thủ công');
            const durText = r.durationMinutes != null ? (' · ' + r.durationMinutes + ' phút') : '';
            const maxWKg = r.maxWeightGram ? (' / ' + (r.maxWeightGram / 1000).toFixed(0) + ' kg') : '';

            const stopsListHtml = isSelected
                ? '<div class="mt-2 pt-2 border-top d-flex flex-column gap-1">' +
                    '<div class="d-flex justify-content-between align-items-center small px-2 py-1 rounded bg-light">' +
                    '<span class="fw-semibold"><span class="badge text-bg-dark me-1">XP</span>Xuất phát: ' + esc(r.startHubCode || hubCode) + '</span>' +
                    '<span class="font-monospace le-tabular text-muted">' + esc(shiftStartStr) + '</span>' +
                    '</div>' +
                    (r.stops || []).map(function (s) {
                        const addrSum = s.addressSummary || (s.deliveryAddress && s.deliveryAddress.streetDetail) || '—';
                        return '<button type="button" class="btn btn-light btn-sm text-start border d-flex justify-content-between align-items-start gap-2 py-1 px-2" data-focus-stop="stop-' + esc(routeKey) + '-' + s.stopSequence + '">' +
                            '<span class="d-flex align-items-start gap-2 min-w-0">' +
                            '<span class="badge rounded-pill text-white flex-shrink-0 le-tabular" style="background:' + color + ';">' + s.stopSequence + '</span>' +
                            '<span class="min-w-0">' +
                            '<span class="fw-semibold font-monospace d-block text-truncate">' + esc(s.trackingCode) + (s.receiverName ? (' · ' + esc(s.receiverName)) : '') + '</span>' +
                            '<span class="small text-muted d-block text-truncate">' + esc(addrSum) + '</span>' +
                            '</span>' +
                            '</span>' +
                            '<span class="text-end flex-shrink-0 le-tabular small">' +
                            '<strong class="d-block">' + esc(s.etaLabel || '--:--') + '</strong>' +
                            '<span class="text-muted" style="font-size:10.5px;">' + (s.weightGram || s.actualWeightGram || 0) + 'g</span>' +
                            '</span>' +
                            '</button>';
                    }).join('') +
                    '<div class="d-flex justify-content-between align-items-center small px-2 py-1 rounded bg-light">' +
                    '<span class="fw-semibold"><span class="badge text-bg-dark me-1">KT</span>Về kho: ' + esc(r.startHubCode || hubCode) + '</span>' +
                    '<span class="font-monospace le-tabular text-muted">' + esc(r.returnEtaLabel || '--:--') + '</span>' +
                    '</div>' +
                  '</div>'
                : '<div class="small text-muted mt-1">' +
                    (r.stops || []).map(function (s) { return s.stopSequence + '. ' + esc(s.trackingCode); }).join(' → ') +
                  '</div>';

            return '<div class="border rounded p-2' + (isSelected ? ' bg-white shadow-sm' : '') + '" style="border-left:4px solid ' + color + ' !important;cursor:pointer;" data-select-route="' + esc(routeKey) + '">' +
                '<div class="d-flex justify-content-between align-items-center gap-2 mb-1">' +
                '<div class="d-flex align-items-center gap-2 min-w-0">' +
                '<input type="checkbox" class="form-check-input mt-0" data-toggle-route="' + esc(routeKey) + '"' + (isVisible ? ' checked' : '') + ' title="Hiện/ẩn tuyến trên bản đồ" aria-label="Hiện/ẩn tuyến">' +
                '<strong class="small text-truncate">' + esc(r.shipperFullName || r.shipperUsername || 'Shipper') + (r.vehiclePlate ? (' · ' + esc(r.vehiclePlate)) : '') + '</strong>' +
                '</div>' +
                actionHeaderHtml +
                '</div>' +
                '<div class="small text-muted le-tabular">' + (r.totalParcels ?? (r.stops ? r.stops.length : 0)) + ' đơn · ' +
                ((r.totalWeightGram || 0) / 1000).toFixed(1) + ' kg' + maxWKg + ' · ' + esc(kmText) + esc(durText) + '</div>' +
                stopsListHtml +
                simControls +
                '</div>';
        }).join('');

        routesBox.querySelectorAll('[data-toggle-route]').forEach(function (chk) {
            chk.addEventListener('click', function (e) { e.stopPropagation(); });
            chk.addEventListener('change', function () {
                const key = chk.getAttribute('data-toggle-route');
                routeVisibility.set(key, chk.checked);
                if (mapCtrl) mapCtrl.setGroupVisible(key, chk.checked);
            });
        });

        routesBox.querySelectorAll('[data-select-route]').forEach(function (card) {
            card.addEventListener('click', function (e) {
                if (e.target.closest('button, input, a')) return;
                const key = card.getAttribute('data-select-route');
                selectedRouteKey = (selectedRouteKey === key) ? null : key;
                if (mapCtrl) mapCtrl.highlightGroup(selectedRouteKey);
                renderMapAndRoutes(batch, liveRoutesFallback);
            });
        });

        routesBox.querySelectorAll('[data-focus-stop]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                if (mapCtrl) mapCtrl.focusMarker(btn.getAttribute('data-focus-stop'), 15);
            });
        });

        routesBox.querySelectorAll('[data-start-route]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                startPlannedRoute(btn.getAttribute('data-start-route'), btn);
            });
        });

        routesBox.querySelectorAll('[data-cancel-route]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                cancelPlannedRoute(btn.getAttribute('data-cancel-route'), btn);
            });
        });

        routesBox.querySelectorAll('[data-sim-action]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                toggleSimulation(btn.getAttribute('data-sim-route'), btn.getAttribute('data-sim-action'), btn);
            });
        });
    }

    async function loadPreview() {
        const hubId = getSelectedHubId();
        const pickerToggle = document.getElementById('btn-toggle-shipper-picker');
        const pickerBox = document.getElementById('vrptw-shipper-checkboxes');
        const missingWrap = document.getElementById('vrptw-in-missing-coord-wrap');
        if (!hubId && requiresHubSelection()) {
            setText('vrptw-in-orders', '—');
            setText('vrptw-in-vehicles', '—');
            setText('vrptw-in-capacity', '—');
            if (missingWrap) missingWrap.classList.add('d-none');
            if (pickerToggle) pickerToggle.classList.add('d-none');
            return;
        }
        try {
            const q = hubId ? ('?hubId=' + encodeURIComponent(hubId)) : '';
            const res = await global.apiFetch('/api/ops/dispatch/vrptw-preview' + q);
            if (!res.ok) return;
            const prev = await res.json();
            setText('vrptw-in-orders', (prev.totalCandidateOrders ?? 0) + ' đơn');
            setText('vrptw-in-vehicles', (prev.activeShippersCount ?? 0) + ' xe');
            setText('vrptw-in-capacity', ((prev.totalMaxWeightGram || 0) / 1000).toFixed(0) + ' kg / ' + (prev.totalMaxOrdersCapacity || 0) + ' đơn');
            if (missingWrap) {
                const miss = prev.missingCoordinateOrders || 0;
                missingWrap.classList.toggle('d-none', miss <= 0);
                setText('vrptw-in-missing-coord', miss + ' đơn thiếu tọa độ GPS');
            }
            const shippers = Array.isArray(prev.shippers) ? prev.shippers : [];
            if (pickerToggle && pickerBox) {
                pickerToggle.classList.toggle('d-none', shippers.length === 0);
                const esc = global.opsCommon.escapeHtml;
                pickerBox.innerHTML = shippers.map(function (sp) {
                    return '<label class="badge bg-white text-dark border d-inline-flex align-items-center gap-1 py-1 px-2" style="cursor:pointer;">' +
                        '<input type="checkbox" class="form-check-input mt-0 vrptw-shipper-chk" value="' + esc(sp.shipperId) + '" checked>' +
                        '<span>' + esc(sp.fullName || sp.username) + ' (' + ((sp.maxWeightGram || 0) / 1000).toFixed(0) + 'kg)</span>' +
                        '</label>';
                }).join('');
            }
        } catch (_) { /* ignore preview errors */ }
    }

    async function loadClusters() {
        if (requiresHubSelection()) {
            const box = document.getElementById('vrptw-clusters-box');
            if (box) box.innerHTML = '<span class="text-muted">Vui lòng chọn một Bưu cục phát hàng cụ thể trước khi gom cụm Phường/Xã.</span>';
            showFleetAlert('warning', 'Tài khoản Quản trị chưa gắn Hub cố định. Vui lòng chọn Bưu cục phát hàng trước khi gom cụm.');
            return;
        }
        const hubId = getSelectedHubId();
        const query = hubId ? '?hubId=' + encodeURIComponent(hubId) : '';
        const res = await global.apiFetch('/api/ops/dispatch/clusters' + query);
        if (!res.ok) {
            const err = await res.json().catch(function () { return {}; });
            showFleetAlert('warning', err.message || 'Không thể tải cụm Phường/Xã.');
            return;
        }
        const data = await res.json();
        renderClusters(data);
    }

    async function loadLatestBatch() {
        if (requiresHubSelection()) {
            resetMetrics();
            clearMapLayers();
            renderUnassignedAndWarnings(null);
            setSolverStatus('NOT_OPTIMIZED', 'Chọn một Bưu cục phát hàng cụ thể ở bộ lọc phía trên để xem tuyến hoặc chạy tối ưu VRPTW.', '');
            const cBox = document.getElementById('vrptw-clusters-box');
            const rBox = document.getElementById('vrptw-routes-box');
            if (cBox) cBox.innerHTML = '<span class="text-muted">Chọn Bưu cục phát hàng để xem các đơn sẵn sàng gom cụm hoặc tối ưu tuyến.</span>';
            if (rBox) rBox.innerHTML = '<div class="le-empty-state" style="min-height:130px;padding:20px;"><p class="le-empty-state-title mb-1">Chưa chọn Bưu cục phát hàng</p><p class="le-empty-state-desc mb-0">Vui lòng chọn Bưu cục phát hàng ở bộ lọc phía trên để xem tuyến VRPTW đã lưu hoặc tạo tuyến mới.</p></div>';
            loadPreview();
            return;
        }

        const hubId = getSelectedHubId();
        const routeDate = document.getElementById('vrptw-route-date')?.value || '';
        const qs = new URLSearchParams();
        if (hubId) qs.set('hubId', hubId);
        if (routeDate) qs.set('routeDate', routeDate);
        const qStr = qs.toString() ? ('?' + qs.toString()) : '';

        loadPreview();

        try {
            const [batchesRes, routesRes, clustersRes] = await Promise.all([
                global.apiFetch('/api/ops/dispatch/batches' + qStr),
                global.apiFetch('/api/ops/dispatch/routes' + qStr),
                global.apiFetch('/api/ops/dispatch/clusters' + (hubId ? ('?hubId=' + encodeURIComponent(hubId)) : ''))
            ]);

            const batches = (batchesRes && batchesRes.ok) ? await batchesRes.json() : [];
            const liveRoutes = (routesRes && routesRes.ok) ? await routesRes.json() : [];
            const clusters = (clustersRes && clustersRes.ok) ? await clustersRes.json() : null;

            let hydratedBatch = null;
            if (Array.isArray(batches) && batches.length > 0 && batches[0] && UUID_RE.test(String(batches[0].id || ''))) {
                const detailRes = await global.apiFetch('/api/ops/dispatch/batches/' + encodeURIComponent(batches[0].id));
                hydratedBatch = (detailRes && detailRes.ok) ? await detailRes.json() : batches[0];
            }

            if (hydratedBatch && Array.isArray(liveRoutes) && liveRoutes.length > 0) {
                const liveById = {};
                liveRoutes.forEach(function (lr) {
                    const lid = getRouteId(lr);
                    if (lid) liveById[lid] = lr;
                });
                const seenIds = new Set();
                hydratedBatch.routes = (hydratedBatch.routes || []).map(function (br) {
                    const bid = getRouteId(br);
                    if (bid) seenIds.add(bid);
                    const live = bid ? liveById[bid] : null;
                    return live ? Object.assign({}, br, { status: live.status }) : br;
                });
                liveRoutes.forEach(function (lr) {
                    const lid = getRouteId(lr);
                    if (lid && !seenIds.has(lid)) {
                        hydratedBatch.routes.push(lr);
                    }
                });
            }

            renderMetrics(hydratedBatch, liveRoutes);
            renderUnassignedAndWarnings(hydratedBatch);
            if (Array.isArray(clusters)) {
                renderClusters(clusters);
            } else if (hydratedBatch && Array.isArray(hydratedBatch.clusters)) {
                renderClusters(hydratedBatch.clusters);
            }
            await renderMapAndRoutes(hydratedBatch, liveRoutes);
        } catch (_) {
            setSolverStatus('FAILED', 'Không thể tải dữ liệu tối ưu từ máy chủ.', '');
        }
    }

    async function runOptimize() {
        if (requiresHubSelection()) {
            showFleetAlert('warning', 'Vui lòng chọn Bưu cục phát hàng trước khi chạy tối ưu tuyến VRPTW.');
            return;
        }
        const hubId = getSelectedHubId() || null;
        const routeDate = document.getElementById('vrptw-route-date')?.value || null;
        const shiftStartTime = document.getElementById('vrptw-shift-start')?.value || '08:00';
        const shipperChks = Array.from(document.querySelectorAll('.vrptw-shipper-chk'));
        const selectedShipperIds = shipperChks.length > 0
            ? shipperChks.filter(function (c) { return c.checked; }).map(function (c) { return c.value; })
            : null;
        if (selectedShipperIds && selectedShipperIds.length === 0) {
            showFleetAlert('warning', 'Vui lòng chọn ít nhất 1 Shipper tham gia giải VRPTW.');
            return;
        }

        const btn = document.getElementById('btn-vrptw-optimize');
        if (btn) btn.disabled = true;

        setSolverStatus('PREPARING', 'Đang kiểm tra tọa độ GPS, khung giờ giao hàng và tải trọng đội xe...', '');
        try {
            await new Promise(function (r) { setTimeout(r, 120); });
            setSolverStatus('OPTIMIZING', 'Đang tính toán lộ trình tối ưu theo khung giờ và tải trọng...', 'Vui lòng chờ giây lát');
            const res = await global.apiFetch('/api/ops/dispatch/optimize', {
                method: 'POST',
                body: {
                    hubId: hubId,
                    routeDate: routeDate,
                    shiftStartTime: shiftStartTime,
                    shipperIds: selectedShipperIds
                }
            });
            const data = await res.json().catch(function () { return {}; });
            if (!res.ok) {
                const errMsg = data.message || 'Không thể chạy tối ưu tuyến.';
                setSolverStatus('FAILED', errMsg, data.errorCode || '');
                showFleetAlert('danger', errMsg);
                return;
            }
            routeVisibility.clear();
            selectedRouteKey = null;
            renderMetrics(data, []);
            renderClusters(data.clusters);
            renderUnassignedAndWarnings(data);
            await renderMapAndRoutes(data, []);
            await loadPreview();
            showFleetAlert(
                data.unassignedOrders > 0 ? 'warning' : 'success',
                'Hoàn tất tối ưu tuyến: ' + (data.assignedOrders ?? 0) + ' đơn phân bổ, '
                + (data.unassignedOrders ?? 0) + ' đơn chưa phân bổ, tiết kiệm ' + (data.savingsPercent ?? 0) + '%.'
            );
        } catch (_) {
            setSolverStatus('FAILED', 'Không thể kết nối khi chạy tối ưu tuyến.', '');
            showFleetAlert('danger', 'Không thể kết nối khi chạy tối ưu tuyến.');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function startPlannedRoute(routeId, btn) {
        const cleanId = routeId ? String(routeId).trim() : '';
        if (!cleanId || !UUID_RE.test(cleanId)) {
            showFleetAlert('warning', 'Mã tuyến giao hàng không hợp lệ hoặc chưa được lưu.');
            return;
        }
        if (btn) btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/dispatch/routes/' + encodeURIComponent(cleanId) + '/start', {
                method: 'POST'
            });
            if (res.ok) {
                showFleetAlert('success', 'Đã xuất tuyến thành công. Các vận đơn đã chuyển sang OUT_FOR_DELIVERY và đồng bộ sang ứng dụng Shipper.');
                await loadLatestBatch();
                document.dispatchEvent(new CustomEvent('dispatch:route-updated'));
            } else {
                const err = await res.json().catch(function () { return {}; });
                showFleetAlert('danger', err.message || 'Không thể xuất tuyến giao hàng.');
            }
        } catch (_) {
            showFleetAlert('danger', 'Lỗi kết nối máy chủ khi xuất tuyến.');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    let cancelRouteModal = null;

    function openCancelPlannedRouteModal(routeId) {
        const cleanId = routeId ? String(routeId).trim() : '';
        if (!cleanId || !UUID_RE.test(cleanId)) {
            showFleetAlert('warning', 'Mã tuyến giao hàng không hợp lệ.');
            return;
        }
        const route = currentRoutes.find(function (r, idx) { return getRouteId(r) === cleanId || getRouteKey(r, idx) === cleanId; });
        const parcels = route ? (route.totalParcels ?? (Array.isArray(route.stops) ? route.stops.length : 0)) : 0;
        const label = route ? ((route.shipperFullName || route.shipperUsername || 'Shipper') + (route.vehiclePlate ? (' · ' + route.vehiclePlate) : '')) : cleanId.slice(0, 8);
        document.getElementById('cr-route-id').value = cleanId;
        const errEl = document.getElementById('cr-error');
        if (errEl) { errEl.classList.add('d-none'); errEl.textContent = ''; }
        setText('cr-subtitle', route && route.startHubCode
            ? ('Hub ' + route.startHubCode + (route.routeDate ? (' · ' + route.routeDate) : ''))
            : 'Tuyến PLANNED chưa xuất');
        setText('cr-route-label', label);
        setText('cr-parcel-count', String(parcels));
        if (!cancelRouteModal && global.bootstrap) {
            const el = document.getElementById('cancelRouteConfirmModal');
            if (el) cancelRouteModal = new global.bootstrap.Modal(el);
        }
        if (cancelRouteModal) cancelRouteModal.show();
    }

    async function confirmCancelPlannedRoute() {
        const cleanId = (document.getElementById('cr-route-id')?.value || '').trim();
        if (!cleanId || !UUID_RE.test(cleanId)) return;
        const btn = document.getElementById('btn-confirm-cancel-route');
        const spinner = document.getElementById('cr-spinner');
        const errEl = document.getElementById('cr-error');
        if (errEl) errEl.classList.add('d-none');
        if (btn) btn.disabled = true;
        if (spinner) spinner.classList.remove('d-none');
        try {
            const res = await global.apiFetch('/api/ops/dispatch/routes/' + encodeURIComponent(cleanId) + '/cancel', {
                method: 'POST'
            });
            if (res.ok) {
                cancelRouteModal?.hide();
                showFleetAlert('success', 'Đã hủy tuyến PLANNED và giải phóng toàn bộ đơn hàng về kho AT_DEST_HUB.');
                await loadLatestBatch();
                await loadPreview();
                document.dispatchEvent(new CustomEvent('dispatch:route-updated'));
            } else {
                const err = await res.json().catch(function () { return {}; });
                const msg = err.message || 'Không thể hủy tuyến PLANNED.';
                if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
                else showFleetAlert('danger', msg);
            }
        } catch (_) {
            const msg = 'Lỗi kết nối máy chủ khi hủy tuyến.';
            if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
            else showFleetAlert('danger', msg);
        } finally {
            if (btn) btn.disabled = false;
            if (spinner) spinner.classList.add('d-none');
        }
    }

    function cancelPlannedRoute(routeId) {
        openCancelPlannedRouteModal(routeId);
    }

    async function toggleSimulation(routeId, action, btn) {
        const cleanId = routeId ? String(routeId).trim() : '';
        if (!cleanId || !UUID_RE.test(cleanId)) {
            showFleetAlert('warning', 'Không xác định được mã tuyến hợp lệ để điều khiển mô phỏng GPS.');
            return;
        }
        if (btn) btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/dispatch/routes/' + encodeURIComponent(cleanId) + '/simulate/' + encodeURIComponent(action), {
                method: 'POST'
            });
            const data = await res.json().catch(function () { return {}; });
            if (!res.ok) {
                showFleetAlert('warning', data.message || 'Không thể điều khiển mô phỏng GPS.');
                return;
            }
            const label = document.getElementById('sim-status-' + cleanId);
            if (label) {
                label.textContent = data.running ? ('Đang chạy (' + data.stepIndex + '/' + data.totalSteps + ')') : 'Đã dừng';
            }
            showFleetAlert('info', data.running ? 'Đã bật mô phỏng GPS tuyến giao hàng.' : 'Đã dừng mô phỏng GPS tuyến giao hàng.');
        } catch (_) {
            showFleetAlert('danger', 'Lỗi kết nối máy chủ khi điều khiển mô phỏng GPS.');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    /* ==================== MANUAL DELIVERY ROUTE MODAL ==================== */
    async function openManualDispatchModal() {
        const errEl = document.getElementById('md-form-error');
        if (errEl) errEl.classList.add('d-none');

        const meta = getMainMeta();
        const isScoped = !meta.isAdmin && !!meta.staffHubId;
        const hubQuery = isScoped ? ('&hubId=' + encodeURIComponent(meta.staffHubId)) : '';

        const [hubRes, spRes, shipRes] = await Promise.all([
            global.apiFetch('/api/ops/hubs'),
            global.apiFetch('/api/ops/users?role=ROLE_SHIPPER' + (isScoped ? ('&hubId=' + encodeURIComponent(meta.staffHubId)) : '')),
            global.apiFetch('/api/ops/shipments?status=AT_DEST_HUB&size=100' + hubQuery)
        ]);
        allHubs = hubRes && hubRes.ok ? await hubRes.json() : [];
        activeShippers = spRes && spRes.ok ? await spRes.json() : [];
        const shipPage = shipRes && shipRes.ok ? await shipRes.json() : { content: [] };
        manualAtDestShipments = Array.isArray(shipPage.content) ? shipPage.content : [];

        const esc = global.opsCommon.escapeHtml;
        const hubSel = document.getElementById('md-hub-id');
        if (hubSel) {
            const preferredHub = getSelectedHubId();
            const modalHubs = isScoped
                ? allHubs.filter(function (h) { return h.id === meta.staffHubId; })
                : allHubs;
            hubSel.innerHTML = (isScoped ? '' : '<option value="">-- Chọn Bưu cục phát hàng --</option>') +
                modalHubs.map(function (h) {
                    return '<option value="' + esc(h.id) + '">' + esc(h.code + ' — ' + h.name) + '</option>';
                }).join('');
            if (isScoped) {
                hubSel.value = meta.staffHubId;
                hubSel.disabled = true;
            } else {
                hubSel.disabled = false;
                if (preferredHub) hubSel.value = preferredHub;
            }
        }

        const dateEl = document.getElementById('md-route-date');
        if (dateEl) {
            dateEl.value = document.getElementById('vrptw-route-date')?.value || getLocalDateIso();
        }
        const noteEl = document.getElementById('md-note');
        if (noteEl) noteEl.value = '';

        refreshManualDispatchLists();
        await fetchShipperLoads();
        updateManualCapacityWarning();

        if (!manualDispatchModal && global.bootstrap) {
            const modalEl = document.getElementById('manualDispatchModal');
            if (modalEl) manualDispatchModal = new global.bootstrap.Modal(modalEl);
        }
        if (manualDispatchModal) manualDispatchModal.show();
    }

    function refreshManualDispatchLists() {
        const esc = global.opsCommon.escapeHtml;
        const hubId = document.getElementById('md-hub-id')?.value || '';
        const spSel = document.getElementById('md-shipper-id');
        const listBox = document.getElementById('md-shipments-list');

        const filteredShippers = activeShippers.filter(function (s) {
            if (s.status != null && s.status !== 'ACTIVE') return false;
            if (!hubId) return true;
            const sHub = s.hubId || (s.staffProfile && s.staffProfile.hubId);
            return sHub === hubId;
        });
        if (spSel) {
            spSel.innerHTML = '<option value="">-- Chọn Shipper giao hàng --</option>' +
                filteredShippers.map(function (s) {
                    const plate = s.staffProfile && s.staffProfile.vehiclePlate ? (' · ' + s.staffProfile.vehiclePlate) : '';
                    return '<option value="' + esc(s.id) + '">' + esc((s.fullName || s.username) + ' (@' + s.username + ')' + plate) + '</option>';
                }).join('');
        }

        const filteredShipments = manualAtDestShipments.filter(function (sh) {
            if (!hubId) return true;
            return sh.currentHubId === hubId || sh.destHubId === hubId;
        });
        if (listBox) {
            if (filteredShipments.length === 0) {
                listBox.innerHTML = '<div class="text-muted small py-3 text-center">Không có đơn ở trạng thái AT_DEST_HUB thuộc Hub đã chọn.</div>';
            } else {
                listBox.innerHTML = filteredShipments.map(function (sh) {
                    const addr = sh.deliveryAddress ? [sh.deliveryAddress.wardName, sh.deliveryAddress.provinceName].filter(Boolean).join(', ') : '';
                    return '<label class="le-ward-picker-item">' +
                        '<span class="d-flex align-items-center gap-2 min-w-0">' +
                            '<input type="checkbox" class="form-check-input mt-0 md-ship-chk" value="' + esc(sh.id) + '">' +
                            '<span class="min-w-0"><span class="fw-semibold font-monospace">' + esc(sh.trackingCode) + '</span>' +
                            '<span class="d-block small text-muted text-truncate">' + esc((sh.receiverName || '—') + (addr ? ' · ' + addr : '')) + '</span></span>' +
                        '</span>' +
                        '<span class="small le-tabular text-muted flex-shrink-0">' + (sh.chargeableWeightGram || sh.actualWeightGram || 0) + 'g</span>' +
                    '</label>';
                }).join('');
            }
        }
    }

    async function fetchShipperLoads() {
        shipperLoadMap = new Map();
        const hubId = document.getElementById('md-hub-id')?.value || '';
        const routeDate = document.getElementById('md-route-date')?.value || getLocalDateIso();
        if (!hubId) return;
        try {
            const qs = new URLSearchParams({ hubId: hubId, routeDate: routeDate });
            const res = await global.apiFetch('/api/ops/dispatch/shippers/load?' + qs.toString());
            if (!res.ok) return;
            const list = await res.json();
            if (Array.isArray(list)) {
                list.forEach(function (item) { shipperLoadMap.set(item.shipperId, item); });
            }
        } catch (_) { /* ignore load preview error; backend validates on submit */ }
    }

    function applyLoadBar(barId, wrapId, pct) {
        const bar = document.getElementById(barId);
        const wrap = document.getElementById(wrapId);
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (bar) {
            bar.style.width = clamped + '%';
            bar.classList.remove('bg-success', 'bg-warning', 'bg-danger');
            bar.classList.add(pct > 100 ? 'bg-danger' : (pct >= 80 ? 'bg-warning' : 'bg-success'));
        }
        if (wrap) wrap.setAttribute('aria-valuenow', String(clamped));
    }

    function updateManualCapacityWarning() {
        const panel = document.getElementById('md-shipper-load-panel');
        const statusBadge = document.getElementById('md-load-status-badge');
        const openAlert = document.getElementById('md-load-open-handover-alert');
        const weightText = document.getElementById('md-load-weight-text');
        const ordersText = document.getElementById('md-load-orders-text');
        const warnBox = document.getElementById('md-capacity-warning');
        const warnText = document.getElementById('md-capacity-warning-text');
        const forceChk = document.getElementById('md-force-override');
        if (!warnBox || !warnText) return;

        const shipperId = document.getElementById('md-shipper-id')?.value || '';
        const shipper = activeShippers.find(function (s) { return s.id === shipperId; });
        const selectedIds = new Set(Array.from(document.querySelectorAll('.md-ship-chk:checked')).map(function (c) { return c.value; }));
        if (!shipper) {
            if (panel) panel.classList.add('d-none');
            warnBox.classList.add('d-none');
            if (forceChk) forceChk.checked = false;
            return;
        }

        const load = shipperLoadMap.get(shipperId) || {
            currentOrders: 0,
            maxOrdersPerShift: Number(shipper.staffProfile?.maxOrdersPerShift || 0),
            currentWeightGram: 0,
            maxCapacityGram: Number(shipper.staffProfile?.maxCapacityGram || 0),
            hasOpenHandover: false
        };
        const maxCap = Number(load.maxCapacityGram || shipper.staffProfile?.maxCapacityGram || 0);
        const maxOrders = Number(load.maxOrdersPerShift || shipper.staffProfile?.maxOrdersPerShift || 0);
        const curWeight = Number(load.currentWeightGram || 0);
        const curOrders = Number(load.currentOrders || 0);
        let addWeight = 0;
        manualAtDestShipments.forEach(function (sh) {
            if (selectedIds.has(sh.id)) {
                addWeight += Number(sh.chargeableWeightGram || sh.actualWeightGram || 0);
            }
        });
        const projWeight = curWeight + addWeight;
        const projOrders = curOrders + selectedIds.size;
        const weightPct = maxCap > 0 ? Math.round((projWeight / maxCap) * 100) : 0;
        const weightRemPct = maxCap > 0 ? Math.max(0, 100 - weightPct) : 100;
        const ordersPct = maxOrders > 0 ? Math.round((projOrders / maxOrders) * 100) : 0;
        const ordersRemPct = maxOrders > 0 ? Math.max(0, 100 - ordersPct) : 100;

        if (panel) panel.classList.remove('d-none');
        if (weightText) {
            weightText.textContent = (projWeight / 1000).toFixed(1) + ' / ' + (maxCap > 0 ? (maxCap / 1000).toFixed(1) + ' kg' : '—')
                + (maxCap > 0 ? (' (' + weightPct + '% · còn ' + weightRemPct + '%)') : '');
        }
        if (ordersText) {
            ordersText.textContent = projOrders + ' / ' + (maxOrders > 0 ? maxOrders + ' đơn' : '—')
                + (maxOrders > 0 ? (' (' + ordersPct + '% · còn ' + ordersRemPct + '%)') : '');
        }
        applyLoadBar('md-load-weight-bar', 'md-load-weight-bar-wrap', weightPct);
        applyLoadBar('md-load-orders-bar', 'md-load-orders-bar-wrap', ordersPct);

        const overWeight = maxCap > 0 && projWeight > maxCap;
        const overOrders = maxOrders > 0 && projOrders > maxOrders;
        const nearLimit = (maxCap > 0 && weightPct >= 80) || (maxOrders > 0 && ordersPct >= 80);
        if (openAlert) openAlert.classList.toggle('d-none', !load.hasOpenHandover);

        if (statusBadge) {
            if (load.hasOpenHandover) {
                statusBadge.className = 'le-badge le-badge-danger';
                statusBadge.textContent = 'Đang có phiếu nộp quỹ OPEN';
            } else if (overWeight || overOrders) {
                statusBadge.className = 'le-badge le-badge-danger';
                statusBadge.textContent = 'Vượt định mức ca';
            } else if (nearLimit) {
                statusBadge.className = 'le-badge le-badge-warning';
                statusBadge.textContent = 'Gần đầy tải (≥80%)';
            } else {
                statusBadge.className = 'le-badge le-badge-success';
                statusBadge.textContent = 'Đủ điều kiện nhận đơn';
            }
        }

        const msgs = [];
        if (overWeight) {
            msgs.push('tải trọng dự kiến ' + (projWeight / 1000).toFixed(1) + ' kg (đang mang ' + (curWeight / 1000).toFixed(1) + ' kg) vượt giới hạn ' + (maxCap / 1000).toFixed(1) + ' kg');
        }
        if (overOrders) {
            msgs.push('số đơn dự kiến ' + projOrders + ' (đang mang ' + curOrders + ') vượt giới hạn ' + maxOrders + ' đơn/ca');
        }
        if (msgs.length > 0) {
            warnText.textContent = 'Cảnh báo vượt định mức: ' + msgs.join(' và ') + '.';
            warnBox.classList.remove('d-none');
        } else {
            warnBox.classList.add('d-none');
            if (forceChk) forceChk.checked = false;
        }
    }

    async function handleManualDispatchSubmit(e) {
        e.preventDefault();
        const errEl = document.getElementById('md-form-error');
        if (errEl) errEl.classList.add('d-none');

        const hubId = document.getElementById('md-hub-id')?.value || '';
        const shipperId = document.getElementById('md-shipper-id')?.value || '';
        const routeDate = document.getElementById('md-route-date')?.value || getLocalDateIso();
        const note = (document.getElementById('md-note')?.value || '').trim();
        const forceOverride = Boolean(document.getElementById('md-force-override')?.checked);
        const shipmentIds = Array.from(document.querySelectorAll('.md-ship-chk:checked')).map(function (chk) {
            return chk.value;
        });

        if (!hubId || !shipperId || shipmentIds.length === 0) {
            if (errEl) {
                errEl.textContent = 'Vui lòng chọn Hub giao, Shipper và ít nhất 1 vận đơn AT_DEST_HUB.';
                errEl.classList.remove('d-none');
            }
            return;
        }

        const btn = document.getElementById('btn-confirm-manual-dispatch');
        if (btn) btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/dispatch/routes', {
                method: 'POST',
                body: {
                    hubId: hubId,
                    shipperId: shipperId,
                    routeDate: routeDate,
                    shipmentIds: shipmentIds,
                    note: note || null,
                    forceOverrideCapacity: forceOverride
                }
            });
            const data = await res.json().catch(function () { return {}; });
            if (!res.ok) {
                if (data.errorCode === 'CAPACITY_LIMIT_EXCEEDED' || data.code === 'CAPACITY_LIMIT_EXCEEDED') {
                    const warnBox = document.getElementById('md-capacity-warning');
                    const warnText = document.getElementById('md-capacity-warning-text');
                    if (warnBox && warnText) {
                        warnText.textContent = data.message;
                        warnBox.classList.remove('d-none');
                    }
                }
                if (errEl) {
                    errEl.textContent = data.message || 'Không thể giao tuyến thủ công.';
                    errEl.classList.remove('d-none');
                }
                return;
            }
            if (manualDispatchModal) manualDispatchModal.hide();
            const vrpHub = document.getElementById('vrptw-hub-filter');
            if (vrpHub && !vrpHub.value) vrpHub.value = hubId;
            showFleetAlert('success', 'Đã tạo tuyến giao cho ' + shipmentIds.length + ' đơn hàng.');
            await loadLatestBatch();
            document.dispatchEvent(new CustomEvent('dispatch:route-updated'));
        } catch (_) {
            if (errEl) {
                errEl.textContent = 'Không thể kết nối khi tạo tuyến giao.';
                errEl.classList.remove('d-none');
            }
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const dateInput = document.getElementById('vrptw-route-date');
        if (dateInput && !dateInput.value) {
            dateInput.value = getLocalDateIso();
        }
        document.getElementById('btn-vrptw-clusters')?.addEventListener('click', loadClusters);
        document.getElementById('btn-vrptw-optimize')?.addEventListener('click', runOptimize);
        document.getElementById('vrptw-hub-filter')?.addEventListener('change', loadLatestBatch);
        document.getElementById('vrptw-route-date')?.addEventListener('change', loadLatestBatch);

        document.getElementById('btn-toggle-shipper-picker')?.addEventListener('click', function () {
            document.getElementById('vrptw-shipper-picker')?.classList.toggle('d-none');
        });
        document.getElementById('btn-vrptw-show-all')?.addEventListener('click', function () {
            currentRoutes.forEach(function (r, idx) {
                const key = getRouteKey(r, idx);
                routeVisibility.set(key, true);
                if (mapCtrl) mapCtrl.setGroupVisible(key, true);
            });
            document.querySelectorAll('[data-toggle-route]').forEach(function (chk) { chk.checked = true; });
        });
        document.getElementById('btn-vrptw-hide-all')?.addEventListener('click', function () {
            currentRoutes.forEach(function (r, idx) {
                const key = getRouteKey(r, idx);
                routeVisibility.set(key, false);
                if (mapCtrl) mapCtrl.setGroupVisible(key, false);
            });
            document.querySelectorAll('[data-toggle-route]').forEach(function (chk) { chk.checked = false; });
        });
        document.getElementById('btn-vrptw-fit-map')?.addEventListener('click', function () {
            if (mapCtrl && currentBounds.length > 0) mapCtrl.fitBounds(currentBounds, 36);
        });
        document.getElementById('btn-vrptw-regeocode-stale')?.addEventListener('click', async function () {
            const btn = this;
            btn.disabled = true;
            try {
                const res = await global.apiFetch('/api/ops/addresses/regeocode-stale', { method: 'POST' });
                if (!res.ok) {
                    showFleetAlert('danger', 'Không thể định vị lại tọa độ GPS.');
                    return;
                }
                const data = await res.json();
                const updated = Number(data && data.updated || 0);
                const scanned = Number(data && data.scanned || 0);
                if (updated > 0) {
                    showFleetAlert('success', 'Đã cập nhật tọa độ chính xác cho ' + updated + '/' + scanned + ' địa chỉ.');
                    await loadLatestBatch();
                } else {
                    showFleetAlert('info', 'Tất cả địa chỉ đã có tọa độ hoặc chưa tìm được tọa độ chi tiết hơn.');
                }
            } catch (_) {
                showFleetAlert('danger', 'Lỗi kết nối máy chủ khi định vị lại GPS.');
            } finally {
                btn.disabled = false;
            }
        });

        document.getElementById('btn-confirm-cancel-route')?.addEventListener('click', confirmCancelPlannedRoute);
        document.getElementById('btn-open-manual-dispatch')?.addEventListener('click', openManualDispatchModal);
        document.getElementById('md-hub-id')?.addEventListener('change', async function () {
            refreshManualDispatchLists();
            await fetchShipperLoads();
            updateManualCapacityWarning();
        });
        document.getElementById('md-route-date')?.addEventListener('change', async function () {
            await fetchShipperLoads();
            updateManualCapacityWarning();
        });
        document.getElementById('md-shipper-id')?.addEventListener('change', updateManualCapacityWarning);
        document.getElementById('md-shipments-list')?.addEventListener('change', function (e) {
            if (e.target && e.target.classList.contains('md-ship-chk')) updateManualCapacityWarning();
        });
        document.getElementById('manual-dispatch-form')?.addEventListener('submit', handleManualDispatchSubmit);

        document.addEventListener('fleet:tab-changed', async function (ev) {
            if (ev.detail === 'panel-vrptw') {
                await ensureMap();
                if (mapCtrl) {
                    setTimeout(function () { mapCtrl.resize(); }, 100);
                }
                loadLatestBatch();
            }
        });
    });
})(window);

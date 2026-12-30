(function (global) {
    'use strict';

    const sc = global.shipperCommon;
    const root = document.getElementById('shipper-map-root');
    if (!root || !sc) return;

    const DEFAULT_CENTER = [10.7769, 106.7009];
    let mapCtrl = null;
    let allBounds = [];
    const markerByCode = new Map();

    const state = {
        routeDate: root.dataset.initialDate || '',
        focusCode: (root.dataset.focusCode || '').trim().toUpperCase(),
        routes: []
    };

    async function initMap() {
        if (mapCtrl || !global.leMap) return mapCtrl;
        const container = document.getElementById('shipper-map-canvas');
        if (!container) return null;
        mapCtrl = await global.leMap.createMap(container, { center: DEFAULT_CENTER, zoom: 13 });
        return mapCtrl;
    }

    function resolveStopCoord(stop) {
        const addr = stop.deliveryAddress;
        if (addr && addr.lat != null && addr.lng != null) {
            return [Number(addr.lat), Number(addr.lng)];
        }
        return null;
    }

    function markerColorForStop(stop, isNext) {
        if (isNext) return '#DC2626';
        if (stop.stopStatus === 'DELIVERED') return '#15803D';
        if (stop.stopStatus === 'FAILED' || stop.stopStatus === 'REFUSED') return '#D97706';
        if (stop.stopStatus === 'SKIPPED') return '#64748B';
        return '#1E293B';
    }

    async function loadRouteMap() {
        await initMap();
        try {
            const q = state.routeDate ? ('?date=' + encodeURIComponent(state.routeDate)) : '';
            const res = await global.apiFetch('/api/shipper/tasks' + q);
            if (!res.ok) {
                const err = await sc.parseApiError(res);
                sc.showToast(err.message, 'error');
                return;
            }
            const data = await res.json();
            state.routes = Array.isArray(data.routes) ? data.routes : [];
            renderMapLayers();
            await loadSimulatedOrLiveShipperPin();
        } catch (_) {
            sc.showToast('Không thể tải dữ liệu bản đồ lộ trình', 'error');
        }
    }

    function renderMapLayers() {
        const metaEl = document.getElementById('map-route-meta');
        const listEl = document.getElementById('map-stops-list');
        markerByCode.clear();
        allBounds = [];
        if (mapCtrl) mapCtrl.clearAll();

        if (state.routes.length === 0) {
            if (metaEl) metaEl.textContent = 'Chưa có tuyến phân công cho ngày đã chọn';
            if (listEl) {
                listEl.innerHTML = '<div class="le-ship-empty py-4">' +
                    '<p class="fw-bold mb-1" style="font-size:14px;">Chưa có lộ trình giao hàng</p>' +
                    '<p class="mb-0" style="font-size:12px;color:var(--le-muted);">Khi Điều phối chạy tối ưu VRPTW hoặc gán tuyến, thứ tự điểm dừng sẽ hiển thị tại đây.</p>' +
                    '</div>';
            }
            return;
        }

        let totalStops = 0;
        let totalKm = 0;
        const allStopCards = [];

        state.routes.forEach(function (route, routeIdx) {
            const hasHubCoord = route.hubLat != null && route.hubLng != null;
            const hubLat = hasHubCoord ? Number(route.hubLat) : DEFAULT_CENTER[0];
            const hubLng = hasHubCoord ? Number(route.hubLng) : DEFAULT_CENTER[1];
            totalKm += Number(route.optimizedDistanceKm || 0);
            const groupId = 'route-' + (route.id || routeIdx);

            if (mapCtrl && hasHubCoord) {
                allBounds.push([hubLat, hubLng]);
                mapCtrl.addMarker({
                    id: 'hub-' + routeIdx,
                    groupId: groupId,
                    lat: hubLat,
                    lng: hubLng,
                    label: route.hubCode || 'HUB',
                    color: '#111827',
                    shape: 'depot',
                    popupHtml: '<b>' + sc.escapeHtml(route.hubName || route.hubCode || 'Bưu cục xuất phát') + '</b><br>Điểm xuất phát &amp; đóng ca (Hub → ... → Hub)'
                });
            }

            const stops = (route.stops || []).slice().sort(function (a, b) {
                return (a.stopSequence || 0) - (b.stopSequence || 0);
            });
            const firstActive = stops.find(function (s) {
                return (s.stopStatus === 'PENDING' || s.stopStatus === 'ARRIVED') && s.shipmentStatus === 'OUT_FOR_DELIVERY';
            });

            const polyCoords = hasHubCoord ? [[hubLat, hubLng]] : [];
            stops.forEach(function (stop, idx) {
                totalStops++;
                const isNext = Boolean(firstActive && firstActive.id === stop.id);
                const pt = resolveStopCoord(stop);
                const missingCoord = !pt;

                if (pt) {
                    polyCoords.push(pt);
                    allBounds.push(pt);
                }

                if (mapCtrl && pt) {
                    const bg = markerColorForStop(stop, isNext);
                    const eta = sc.minutesToClock(stop.plannedEtaMinutes);
                    const mapsUrl = sc.buildGoogleMapsUrl(stop.deliveryAddress);
                    const popupHtml = '<div style="min-width:190px;font-family:Inter,sans-serif;">' +
                        '<div style="font-weight:800;font-size:13px;">#' + sc.escapeHtml(stop.stopSequence || (idx + 1)) + ' · ' + sc.escapeHtml(stop.trackingCode) + '</div>' +
                        '<div style="font-size:12px;margin-top:2px;">' + sc.escapeHtml(stop.receiverName || '—') + '</div>' +
                        '<div style="font-size:11.5px;color:#526075;margin-top:2px;">' + sc.escapeHtml(sc.formatFullAddress(stop.deliveryAddress)) + '</div>' +
                        '<div style="font-size:12px;font-weight:700;color:#B91C1C;margin-top:4px;">Thu: ' + sc.escapeHtml(sc.formatVnd(stop.expectedCodAmount || 0)) +
                        (eta ? (' · ETA ' + sc.escapeHtml(eta)) : '') + '</div>' +
                        '<div style="margin-top:6px;"><a href="' + sc.escapeHtml(mapsUrl) + '" target="_blank" rel="noopener" style="font-size:11.5px;font-weight:600;color:#2563EB;">Mở Google Maps &nearr;</a></div>' +
                        '</div>';
                    mapCtrl.addMarker({
                        id: stop.trackingCode.toUpperCase(),
                        groupId: groupId,
                        lat: pt[0],
                        lng: pt[1],
                        label: String(stop.stopSequence || (idx + 1)),
                        color: bg,
                        size: 28,
                        popupHtml: popupHtml
                    });
                    markerByCode.set(stop.trackingCode.toUpperCase(), { latLng: pt });
                }

                allStopCards.push(renderCompactStopRow(stop, isNext, missingCoord));
            });

            if (hasHubCoord) polyCoords.push([hubLat, hubLng]);
            if (mapCtrl && polyCoords.length >= 2) {
                mapCtrl.addPolyline({
                    groupId: groupId,
                    points: polyCoords,
                    color: '#DC2626',
                    weight: 4,
                    opacity: 0.85,
                    dashed: route.status === 'PLANNED'
                });
            }
        });

        if (metaEl) {
            metaEl.textContent = totalStops + ' điểm dừng · Quãng đường tối ưu ' + totalKm.toFixed(1) + ' km (Tuyến khép kín Hub)';
        }
        if (listEl) {
            listEl.innerHTML = allStopCards.join('');
            listEl.querySelectorAll('[data-pan-code]').forEach(function (el) {
                el.addEventListener('click', function () {
                    focusMarkerByCode(el.dataset.panCode);
                });
            });
            sc.renderLucide();
        }

        if (state.focusCode && markerByCode.has(state.focusCode)) {
            focusMarkerByCode(state.focusCode);
            state.focusCode = '';
        } else if (mapCtrl && allBounds.length > 0) {
            mapCtrl.fitBounds(allBounds, 32);
        }
    }

    function renderCompactStopRow(stop, isNext, missingCoord) {
        const esc = sc.escapeHtml;
        const eta = sc.minutesToClock(stop.plannedEtaMinutes);
        const mapsUrl = sc.buildGoogleMapsUrl(stop.deliveryAddress);
        const canDeliver = (stop.stopStatus === 'PENDING' || stop.stopStatus === 'ARRIVED') && stop.shipmentStatus === 'OUT_FOR_DELIVERY';

        return '<div class="le-ship-card p-2' + (isNext ? ' is-next-stop' : '') + '">' +
            '<div class="d-flex align-items-center justify-content-between gap-2">' +
            '<button type="button" class="btn p-0 text-start d-flex align-items-center gap-2 min-w-0 flex-grow-1 border-0 bg-transparent" data-pan-code="' + esc(stop.trackingCode) + '">' +
            '<span class="le-ship-seq-badge' + (stop.stopStatus === 'DELIVERED' ? ' is-done' : '') + '">' + esc(stop.stopSequence) + '</span>' +
            '<div class="min-w-0">' +
            '<div class="fw-bold text-truncate le-tabular d-flex align-items-center gap-1" style="font-size:13px;color:var(--le-on-surface);">' +
            '<span>' + esc(stop.trackingCode) + (eta ? (' · ETA ' + esc(eta)) : '') + '</span>' +
            (missingCoord ? '<span class="le-ship-badge le-badge-warning">Chưa định vị GPS</span>' : '') +
            '</div>' +
            '<div class="text-truncate" style="font-size:12px;color:var(--le-ink-body);">' +
            esc(stop.receiverName || '—') + ' · ' + esc(sc.formatFullAddress(stop.deliveryAddress)) +
            '</div>' +
            '</div>' +
            '</button>' +
            '<div class="d-flex align-items-center gap-1 flex-shrink-0">' +
            '<a href="' + esc(mapsUrl) + '" target="_blank" rel="noopener" class="le-btn-icon" aria-label="Mở Google Maps">' +
            '<i data-lucide="navigation" style="width:15px;height:15px;color:var(--le-info);" aria-hidden="true"></i></a>' +
            (canDeliver
                ? '<a href="/shipper/tasks?open=' + encodeURIComponent(stop.trackingCode) + '" class="le-ship-btn le-ship-btn-primary" style="min-height:36px;padding:6px 10px;font-size:12px;">Giao</a>'
                : sc.renderStopBadge(stop.stopStatus)) +
            '</div>' +
            '</div>' +
            '</div>';
    }

    function focusMarkerByCode(code) {
        if (!mapCtrl || !code) return;
        const key = code.toUpperCase();
        if (!markerByCode.has(key)) {
            sc.showToast('Điểm giao này chưa có tọa độ GPS để định vị trên bản đồ', 'error');
            return;
        }
        mapCtrl.focusMarker(key, 16);
    }

    async function loadSimulatedOrLiveShipperPin() {
        if (!mapCtrl) return;
        let activeCode = null;
        state.routes.forEach(function (r) {
            (r.stops || []).forEach(function (s) {
                if (!activeCode && s.shipmentStatus === 'OUT_FOR_DELIVERY') {
                    activeCode = s.trackingCode;
                }
            });
        });
        if (!activeCode) return;

        try {
            const res = await global.apiFetch('/api/tracking/' + encodeURIComponent(activeCode) + '/gps');
            if (!res.ok) return;
            const gps = await res.json();
            if (gps && gps.lat != null && gps.lng != null) {
                placeShipperPin([Number(gps.lat), Number(gps.lng)], 'Vị trí xe Shipper (Live GPS)');
            }
        } catch (_) {
            // Optional live GPS overlay
        }
    }

    function placeShipperPin(latLng, label) {
        if (!mapCtrl) return;
        mapCtrl.clearGroup('shipper-live');
        mapCtrl.addMarker({
            id: 'shipper-live-pin',
            groupId: 'shipper-live',
            lat: latLng[0],
            lng: latLng[1],
            shape: 'live',
            popupHtml: '<b>' + sc.escapeHtml(label) + '</b>'
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        loadRouteMap();

        document.querySelectorAll('[data-shipper-refresh]').forEach(function (btn) {
            btn.addEventListener('click', loadRouteMap);
        });

        document.getElementById('map-date-input')?.addEventListener('change', function (e) {
            state.routeDate = e.target.value || '';
            loadRouteMap();
        });

        document.getElementById('btn-map-fit-all')?.addEventListener('click', function () {
            if (mapCtrl && allBounds.length > 0) {
                mapCtrl.fitBounds(allBounds, 32);
            }
        });

        document.getElementById('btn-map-my-gps')?.addEventListener('click', async function () {
            const gps = await sc.captureOptionalGps();
            if (gps.lat != null && gps.lng != null && mapCtrl) {
                const pt = [gps.lat, gps.lng];
                placeShipperPin(pt, 'Vị trí GPS thiết bị hiện tại');
                mapCtrl.fitBounds([pt], 32);
            } else {
                sc.showToast('Không lấy được vị trí GPS từ trình duyệt', 'error');
            }
        });
    });
})(window);

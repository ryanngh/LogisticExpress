(function (global) {
    'use strict';

    const sc = global.shipperCommon;
    const root = document.getElementById('shipper-map-root');
    if (!root || !sc) return;

    const DEFAULT_CENTER = [10.7769, 106.7009];
    let map = null;
    let routeLayer = null;
    let gpsMarker = null;
    let allBounds = [];
    const markerByCode = new Map();

    const state = {
        routeDate: root.dataset.initialDate || '',
        focusCode: (root.dataset.focusCode || '').trim().toUpperCase(),
        routes: []
    };

    function initMap() {
        if (map || typeof L === 'undefined') return map;
        map = L.map('shipper-leaflet-map', { zoomControl: false }).setView(DEFAULT_CENTER, 13);
        L.control.zoom({ position: 'topleft' }).addTo(map);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap'
        }).addTo(map);
        routeLayer = L.layerGroup().addTo(map);
        return map;
    }

    function resolveStopCoord(stop, hubLat, hubLng, idx) {
        const addr = stop.deliveryAddress;
        if (addr && addr.lat != null && addr.lng != null) {
            return [Number(addr.lat), Number(addr.lng)];
        }
        // Deterministic slight offset around hub only when address has no lat/lng
        const angle = (idx * 55) * (Math.PI / 180);
        return [hubLat + 0.006 * Math.cos(angle), hubLng + 0.006 * Math.sin(angle)];
    }

    function markerColorForStop(stop, isNext) {
        if (isNext) return '#DC2626';
        if (stop.stopStatus === 'DELIVERED') return '#15803D';
        if (stop.stopStatus === 'FAILED' || stop.stopStatus === 'REFUSED') return '#D97706';
        if (stop.stopStatus === 'SKIPPED') return '#64748B';
        return '#1E293B';
    }

    async function loadRouteMap() {
        initMap();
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
        if (routeLayer) routeLayer.clearLayers();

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

        state.routes.forEach(function (route) {
            const hubLat = route.hubLat != null ? Number(route.hubLat) : DEFAULT_CENTER[0];
            const hubLng = route.hubLng != null ? Number(route.hubLng) : DEFAULT_CENTER[1];
            totalKm += Number(route.optimizedDistanceKm || 0);

            if (map && routeLayer) {
                allBounds.push([hubLat, hubLng]);
                const hubIcon = L.divIcon({
                    className: 'shipper-hub-pin',
                    html: '<div style="background:#7F1D1D;color:#fff;padding:4px 9px;border-radius:999px;font-weight:800;font-size:11px;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.22);white-space:nowrap;">' +
                        sc.escapeHtml(route.hubCode || 'HUB') + '</div>'
                });
                L.marker([hubLat, hubLng], { icon: hubIcon })
                    .bindPopup('<b>' + sc.escapeHtml(route.hubName || route.hubCode || 'Bưu cục xuất phát') + '</b><br>Điểm xuất phát & đóng ca (Hub → ... → Hub)')
                    .addTo(routeLayer);
            }

            const stops = (route.stops || []).slice().sort(function (a, b) {
                return (a.stopSequence || 0) - (b.stopSequence || 0);
            });
            const firstActive = stops.find(function (s) {
                return (s.stopStatus === 'PENDING' || s.stopStatus === 'ARRIVED') && s.shipmentStatus === 'OUT_FOR_DELIVERY';
            });

            const polyCoords = [[hubLat, hubLng]];
            stops.forEach(function (stop, idx) {
                totalStops++;
                const isNext = Boolean(firstActive && firstActive.id === stop.id);
                const pt = resolveStopCoord(stop, hubLat, hubLng, idx + 1);
                polyCoords.push(pt);
                allBounds.push(pt);

                if (map && routeLayer) {
                    const bg = markerColorForStop(stop, isNext);
                    const ring = isNext ? 'box-shadow:0 0 0 5px rgba(220,38,38,0.28);' : 'box-shadow:0 2px 6px rgba(0,0,0,0.24);';
                    const icon = L.divIcon({
                        className: 'shipper-stop-pin',
                        html: '<div style="background:' + bg + ';color:#fff;width:28px;height:28px;line-height:24px;text-align:center;border-radius:50%;font-weight:800;font-size:12px;border:2px solid #fff;' + ring + '">' +
                            sc.escapeHtml(stop.stopSequence || (idx + 1)) + '</div>'
                    });
                    const eta = sc.minutesToClock(stop.plannedEtaMinutes);
                    const popupHtml = '<div style="min-width:190px;font-family:Inter,sans-serif;">' +
                        '<div style="font-weight:800;font-size:13px;">#' + sc.escapeHtml(stop.stopSequence) + ' · ' + sc.escapeHtml(stop.trackingCode) + '</div>' +
                        '<div style="font-size:12px;margin-top:2px;">' + sc.escapeHtml(stop.receiverName || '—') + '</div>' +
                        '<div style="font-size:11.5px;color:#526075;margin-top:2px;">' + sc.escapeHtml(sc.formatFullAddress(stop.deliveryAddress)) + '</div>' +
                        '<div style="font-size:12px;font-weight:700;color:#B91C1C;margin-top:4px;">Thu: ' + sc.escapeHtml(sc.formatVnd(stop.expectedCodAmount || 0)) +
                        (eta ? (' · ETA ' + sc.escapeHtml(eta)) : '') + '</div>' +
                        '</div>';
                    const m = L.marker(pt, { icon: icon }).bindPopup(popupHtml).addTo(routeLayer);
                    markerByCode.set(stop.trackingCode.toUpperCase(), { marker: m, latLng: pt });
                }

                allStopCards.push(renderCompactStopRow(stop, isNext, pt));
            });

            polyCoords.push([hubLat, hubLng]);
            if (map && routeLayer && polyCoords.length > 2) {
                L.polyline(polyCoords, {
                    color: '#DC2626',
                    weight: 4,
                    opacity: 0.82,
                    dashArray: route.status === 'PLANNED' ? '7, 7' : null
                }).addTo(routeLayer);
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
        } else if (map && allBounds.length > 0) {
            map.fitBounds(allBounds, { padding: [32, 32] });
        }
    }

    function renderCompactStopRow(stop, isNext) {
        const esc = sc.escapeHtml;
        const eta = sc.minutesToClock(stop.plannedEtaMinutes);
        const mapsUrl = sc.buildGoogleMapsUrl(stop.deliveryAddress);
        const canDeliver = (stop.stopStatus === 'PENDING' || stop.stopStatus === 'ARRIVED') && stop.shipmentStatus === 'OUT_FOR_DELIVERY';

        return '<div class="le-ship-card p-2' + (isNext ? ' is-next-stop' : '') + '">' +
            '<div class="d-flex align-items-center justify-content-between gap-2">' +
            '<button type="button" class="btn p-0 text-start d-flex align-items-center gap-2 min-w-0 flex-grow-1 border-0 bg-transparent" data-pan-code="' + esc(stop.trackingCode) + '">' +
            '<span class="le-ship-seq-badge' + (stop.stopStatus === 'DELIVERED' ? ' is-done' : '') + '">' + esc(stop.stopSequence) + '</span>' +
            '<div class="min-w-0">' +
            '<div class="fw-bold text-truncate le-tabular" style="font-size:13px;color:var(--le-on-surface);">' +
            esc(stop.trackingCode) + (eta ? (' · ETA ' + esc(eta)) : '') +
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
        if (!map || !code) return;
        const entry = markerByCode.get(code.toUpperCase());
        if (!entry) return;
        map.setView(entry.latLng, 16, { animate: true });
        entry.marker.openPopup();
    }

    async function loadSimulatedOrLiveShipperPin() {
        if (!map || !routeLayer) return;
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
        if (!map) return;
        if (gpsMarker) {
            map.removeLayer(gpsMarker);
        }
        const icon = L.divIcon({
            className: 'shipper-live-pin',
            html: '<div style="background:#2563EB;color:#fff;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;border:3px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,0.25);font-weight:800;font-size:12px;">TX</div>'
        });
        gpsMarker = L.marker(latLng, { icon: icon }).bindPopup('<b>' + sc.escapeHtml(label) + '</b>').addTo(map);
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
            if (map && allBounds.length > 0) {
                map.fitBounds(allBounds, { padding: [32, 32] });
            }
        });

        document.getElementById('btn-map-my-gps')?.addEventListener('click', async function () {
            const gps = await sc.captureOptionalGps();
            if (gps.lat != null && gps.lng != null && map) {
                const pt = [gps.lat, gps.lng];
                placeShipperPin(pt, 'Vị trí GPS thiết bị hiện tại');
                map.setView(pt, 16);
            } else {
                sc.showToast('Không lấy được vị trí GPS từ trình duyệt', 'error');
            }
        });
    });
})(window);

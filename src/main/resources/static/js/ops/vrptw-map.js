(function (global) {
    'use strict';

    const ROUTE_COLORS = ['#0d6efd', '#198754', '#dc3545', '#fd7e14', '#6f42c1', '#20c997', '#d63384', '#0dcaf0'];
    let mapInstance = null;
    let routeLayerGroup = null;

    function ensureMap() {
        if (mapInstance || typeof L === 'undefined') {
            return mapInstance;
        }
        const container = document.getElementById('vrptw-map');
        if (!container) return null;

        mapInstance = L.map('vrptw-map').setView([10.7769, 106.7009], 12);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap'
        }).addTo(mapInstance);
        routeLayerGroup = L.layerGroup().addTo(mapInstance);
        return mapInstance;
    }

    function setText(id, text) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    function renderMetrics(batch) {
        setText('vrptw-m-assigned', String(batch.assignedOrders ?? 0));
        setText('vrptw-m-unassigned', String(batch.unassignedOrders ?? 0));
        setText('vrptw-m-distance', (batch.baselineDistanceKm ?? 0) + ' -> ' + (batch.optimizedDistanceKm ?? 0) + ' km');
        setText('vrptw-m-savings', 'Tiết kiệm: ' + (batch.savingsPercent ?? 0) + '%');
        setText('vrptw-m-vehicles', String(batch.vehiclesUsed ?? 0));
        setText('vrptw-m-duration', (batch.totalDurationMinutes ?? 0) + ' phút');
        setText('vrptw-m-violations', String(batch.timeWindowViolations ?? 0));
    }

    function renderClusters(clusters) {
        const box = document.getElementById('vrptw-clusters-box');
        if (!box) return;
        const esc = global.opsCommon.escapeHtml;
        if (!clusters || clusters.length === 0) {
            box.innerHTML = '<span class="text-muted">Không có đơn AT_DEST_HUB nào cần gom cụm.</span>';
            return;
        }
        box.innerHTML = '<div class="d-flex flex-wrap gap-1">' + clusters.map(function (c) {
            return '<span class="badge bg-light text-dark border">' + esc(c.wardName || c.wardCode) +
                ': ' + c.shipmentCount + ' đơn (' + (c.totalWeightGram / 1000).toFixed(1) + ' kg)</span>';
        }).join('') + '</div>';
    }

    function renderMapAndRoutes(batch) {
        const esc = global.opsCommon.escapeHtml;
        const map = ensureMap();
        if (map && routeLayerGroup) {
            routeLayerGroup.clearLayers();
            const bounds = [];
            const hubLat = Number(batch.hubLat || 10.7769);
            const hubLng = Number(batch.hubLng || 106.7009);
            bounds.push([hubLat, hubLng]);

            const hubIcon = L.divIcon({
                className: 'vrptw-hub-marker',
                html: '<div style="background:#111827;color:#fff;padding:4px 8px;border-radius:12px;font-weight:700;font-size:11px;white-space:nowrap;">HUB ' + esc(batch.hubCode || '') + '</div>'
            });
            L.marker([hubLat, hubLng], { icon: hubIcon }).addTo(routeLayerGroup);

            (batch.routes || []).forEach(function (route, idx) {
                const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
                const latLngs = [[hubLat, hubLng]];
                (route.stops || []).forEach(function (stop) {
                    const pt = [Number(stop.lat), Number(stop.lng)];
                    latLngs.push(pt);
                    bounds.push(pt);

                    const markerIcon = L.divIcon({
                        className: 'vrptw-stop-marker',
                        html: '<div style="background:' + color + ';color:#fff;width:24px;height:24px;line-height:24px;text-align:center;border-radius:50%;font-weight:700;font-size:11px;border:2px solid #fff;">' + stop.stopSequence + '</div>'
                    });
                    const popup = '<b>#' + stop.stopSequence + ' ' + esc(stop.trackingCode) + '</b><br>' +
                        'ETA: ' + esc(stop.etaLabel || '--:--') + ' (' + stop.plannedEtaMinutes + 'p)<br>' +
                        'Dịch vụ: ' + esc(stop.serviceTypeCode) + ' | ' + stop.weightGram + 'g<br>' +
                        esc(stop.addressSummary || '');
                    L.marker(pt, { icon: markerIcon }).bindPopup(popup).addTo(routeLayerGroup);
                });
                latLngs.push([hubLat, hubLng]);
                L.polyline(latLngs, { color: color, weight: 4, opacity: 0.85 }).addTo(routeLayerGroup);
            });

            if (bounds.length > 0) {
                map.fitBounds(bounds, { padding: [30, 30] });
            }
        }

        const routesBox = document.getElementById('vrptw-routes-box');
        if (!routesBox) return;
        const routes = batch.routes || [];
        if (routes.length === 0) {
            routesBox.innerHTML = '<div class="text-muted small">Không có tuyến nào được tạo.</div>';
            return;
        }
        routesBox.innerHTML = routes.map(function (r, idx) {
            const color = ROUTE_COLORS[idx % ROUTE_COLORS.length];
            const startBtn = r.status === 'PLANNED'
                ? '<button type="button" class="le-btn le-btn-primary btn-sm py-1 px-2" data-start-route="' + esc(r.id) + '">Xuất tuyến</button>'
                : '<span class="badge bg-success">' + esc(r.status) + '</span>';
            const stopText = (r.stops || []).map(function (s) {
                return s.stopSequence + '. ' + esc(s.trackingCode) + ' (' + esc(s.etaLabel) + ')';
            }).join(' → ');
            return '<div class="border rounded p-2" style="border-left:4px solid ' + color + ' !important;">' +
                '<div class="d-flex justify-content-between align-items-center mb-1">' +
                '<strong class="small">' + esc(r.shipperFullName || r.shipperUsername) + '</strong>' +
                startBtn +
                '</div>' +
                '<div class="small text-muted mb-1">' + r.totalParcels + ' đơn · ' + (r.totalWeightGram / 1000).toFixed(1) + ' kg · ' + r.optimizedDistanceKm + ' km · ' + r.durationMinutes + ' phút</div>' +
                '<div class="small">' + stopText + '</div>' +
                '</div>';
        }).join('');

        routesBox.querySelectorAll('[data-start-route]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                startPlannedRoute(btn.getAttribute('data-start-route'), btn);
            });
        });
    }

    async function loadClusters() {
        const hubId = document.getElementById('vrptw-hub-filter')?.value || '';
        const query = hubId ? '?hubId=' + encodeURIComponent(hubId) : '';
        const res = await global.leHttp.request('/api/ops/dispatch/clusters' + query);
        if (!res.ok) return;
        const data = await res.json();
        renderClusters(data);
    }

    async function runOptimize() {
        const hubId = document.getElementById('vrptw-hub-filter')?.value || null;
        const routeDate = document.getElementById('vrptw-route-date')?.value || null;
        const shiftStartTime = document.getElementById('vrptw-shift-start')?.value || '08:00';
        const btn = document.getElementById('btn-vrptw-optimize');
        if (btn) btn.disabled = true;
        try {
            const res = await global.leHttp.request('/api/ops/dispatch/optimize', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hubId: hubId || null, routeDate: routeDate || null, shiftStartTime: shiftStartTime })
            });
            const data = await res.json();
            if (!res.ok) {
                alert(data.message || 'Không thể chạy tối ưu VRPTW');
                return;
            }
            renderMetrics(data);
            renderClusters(data.clusters);
            renderMapAndRoutes(data);
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function startPlannedRoute(routeId, btn) {
        if (btn) btn.disabled = true;
        const res = await global.leHttp.request('/api/ops/dispatch/routes/' + encodeURIComponent(routeId) + '/start', {
            method: 'POST'
        });
        if (res.ok) {
            if (btn) {
                btn.outerHTML = '<span class="badge bg-success">IN_PROGRESS</span>';
            }
        } else {
            if (btn) btn.disabled = false;
            const err = await res.json().catch(function () { return {}; });
            alert(err.message || 'Không thể xuất tuyến');
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const dateInput = document.getElementById('vrptw-route-date');
        if (dateInput && !dateInput.value) {
            dateInput.value = new Date().toISOString().slice(0, 10);
        }
        document.getElementById('btn-vrptw-clusters')?.addEventListener('click', loadClusters);
        document.getElementById('btn-vrptw-optimize')?.addEventListener('click', runOptimize);
        document.addEventListener('fleet:tab-changed', function (ev) {
            if (ev.detail === 'panel-vrptw') {
                const map = ensureMap();
                if (map) {
                    setTimeout(function () { map.invalidateSize(); }, 100);
                }
            }
        });
    });
})(window);

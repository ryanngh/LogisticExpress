(function (global) {
    'use strict';

    const DEFAULT_CENTER = [10.7769, 106.7009];
    const MINIMAL_TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
    const MINIMAL_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ';
    const STREET_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const STREET_ATTRIBUTION = '&copy; OpenStreetMap contributors';
    // ponytail: public OSRM router with client cache; swap to self-hosted OSRM URL if rate-limited at scale
    const OSRM_BASE_URL = 'https://router.project-osrm.org';
    const ROAD_CACHE_PREFIX = 'le_osrm_v1:';
    const ROAD_MAX_CONCURRENT = 2;
    const roadMemCache = new Map();
    const roadInflight = new Map();
    const roadQueue = [];
    let roadActiveCount = 0;
    let googleMapsPromise = null;
    let mapLibrePromise = null;
    let leafletPromise = null;

    function normalizeWaypoints(points) {
        const clean = [];
        (points || []).forEach(function (pt) {
            if (!Array.isArray(pt) || pt.length < 2) return;
            const lat = Number(pt[0]);
            const lng = Number(pt[1]);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            const prev = clean[clean.length - 1];
            if (prev && Math.abs(prev[0] - lat) < 1e-5 && Math.abs(prev[1] - lng) < 1e-5) return;
            clean.push([lat, lng]);
        });
        return clean;
    }

    function roadCacheKey(waypoints) {
        return waypoints.map(function (pt) {
            return pt[0].toFixed(5) + ',' + pt[1].toFixed(5);
        }).join(';');
    }

    function getCachedRoad(key) {
        if (roadMemCache.has(key)) return roadMemCache.get(key);
        try {
            const raw = global.sessionStorage && global.sessionStorage.getItem(ROAD_CACHE_PREFIX + key);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length >= 2) {
                    roadMemCache.set(key, parsed);
                    return parsed;
                }
            }
        } catch (_) {}
        return null;
    }

    function setCachedRoad(key, latLngs) {
        roadMemCache.set(key, latLngs);
        try {
            if (global.sessionStorage && latLngs.length <= 2000) {
                global.sessionStorage.setItem(ROAD_CACHE_PREFIX + key, JSON.stringify(latLngs));
            }
        } catch (_) {}
    }

    function drainRoadQueue() {
        while (roadActiveCount < ROAD_MAX_CONCURRENT && roadQueue.length > 0) {
            const job = roadQueue.shift();
            roadActiveCount++;
            Promise.resolve()
                .then(job.taskFn)
                .then(function (res) { job.resolve(res); })
                .catch(function () { job.resolve(null); })
                .finally(function () {
                    roadActiveCount--;
                    drainRoadQueue();
                });
        }
    }

    function fetchOsrmChunk(chunk) {
        const coordsStr = chunk.map(function (pt) {
            return pt[1].toFixed(6) + ',' + pt[0].toFixed(6);
        }).join(';');
        let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
        chunk.forEach(function (pt) {
            if (pt[0] < minLat) minLat = pt[0];
            if (pt[0] > maxLat) maxLat = pt[0];
            if (pt[1] < minLng) minLng = pt[1];
            if (pt[1] > maxLng) maxLng = pt[1];
        });
        const overview = (Math.max(maxLat - minLat, maxLng - minLng) >= 0.5) ? 'simplified' : 'full';
        const url = OSRM_BASE_URL + '/route/v1/driving/' + coordsStr + '?overview=' + overview + '&geometries=geojson';

        return new Promise(function (resolve) {
            roadQueue.push({
                resolve: resolve,
                taskFn: async function () {
                    const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
                    const timer = abortCtrl ? setTimeout(function () { abortCtrl.abort(); }, 6000) : null;
                    try {
                        const res = await fetch(url, abortCtrl ? { signal: abortCtrl.signal } : undefined);
                        if (!res.ok) return null;
                        const data = await res.json();
                        const geom = data && data.routes && data.routes[0] && data.routes[0].geometry;
                        if (!geom || !Array.isArray(geom.coordinates) || geom.coordinates.length < 2) return null;
                        return geom.coordinates.map(function (c) {
                            return [Number(c[1]), Number(c[0])];
                        });
                    } catch (_) {
                        return null;
                    } finally {
                        if (timer) clearTimeout(timer);
                    }
                }
            });
            drainRoadQueue();
        });
    }

    function resolveRoadPoints(rawPoints) {
        const waypoints = normalizeWaypoints(rawPoints);
        if (waypoints.length < 2) return Promise.resolve(null);
        const key = roadCacheKey(waypoints);
        const cached = getCachedRoad(key);
        if (cached) return Promise.resolve(cached);
        if (roadInflight.has(key)) return roadInflight.get(key);

        const promise = (async function () {
            const CHUNK = 25;
            let merged = [];
            for (let i = 0; i < waypoints.length - 1; i += (CHUNK - 1)) {
                const slice = waypoints.slice(i, Math.min(waypoints.length, i + CHUNK));
                const seg = await fetchOsrmChunk(slice);
                if (!seg) return null;
                merged = merged.length === 0 ? seg : merged.concat(seg.slice(1));
            }
            if (merged.length >= 2) {
                setCachedRoad(key, merged);
                return merged;
            }
            return null;
        })().finally(function () {
            roadInflight.delete(key);
        });

        roadInflight.set(key, promise);
        return promise;
    }

    function readMeta(name) {
        return (document.querySelector('meta[name="' + name + '"]')?.getAttribute('content') || '').trim();
    }

    function getProviderConfig() {
        const preferred = (readMeta('le-map-provider') || 'carto').toLowerCase();
        const googleKey = readMeta('le-google-maps-key');
        const goongKey = readMeta('le-goong-map-key');
        if (preferred === 'carto' || preferred === 'leaflet') {
            return { mode: 'carto_leaflet', key: '' };
        }
        if (preferred === 'goong' && goongKey) {
            return { mode: 'goong', key: goongKey };
        }
        if (preferred === 'google' && googleKey) {
            return { mode: 'google', key: googleKey };
        }
        if (googleKey) {
            return { mode: 'google', key: googleKey };
        }
        if (goongKey) {
            return { mode: 'goong', key: goongKey };
        }
        return { mode: 'carto_leaflet', key: '' };
    }

    function escapeHtml(str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function resolveEl(target) {
        return typeof target === 'string' ? document.getElementById(target) : target;
    }

    function buildGoogleMapsPinUrl(lat, lng, fallbackQuery) {
        const query = fallbackQuery ? String(fallbackQuery).trim() : '';
        if (query && query.indexOf(',') !== -1) {
            return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
        }
        if (lat != null && lng != null && !isNaN(Number(lat)) && !isNaN(Number(lng))) {
            return 'https://www.google.com/maps?q=' + encodeURIComponent(Number(lat) + ',' + Number(lng)) + '&hl=vi';
        }
        if (query) {
            return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
        }
        return 'https://www.google.com/maps';
    }

    function buildGoogleMapsDirUrl(lat, lng, fallbackQuery) {
        const query = fallbackQuery ? String(fallbackQuery).trim() : '';
        if (query && query.indexOf(',') !== -1) {
            return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(query);
        }
        if (lat != null && lng != null && !isNaN(Number(lat)) && !isNaN(Number(lng))) {
            return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(Number(lat) + ',' + Number(lng));
        }
        if (query) {
            return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
        }
        return 'https://www.google.com/maps';
    }

    function loadGoogleMapsSdk(apiKey) {
        if (global.google && global.google.maps && global.google.maps.Map) {
            return Promise.resolve(global.google.maps);
        }
        if (googleMapsPromise) return googleMapsPromise;
        googleMapsPromise = new Promise(function (resolve, reject) {
            const cbName = '__leInitGoogleMaps_' + Date.now();
            global[cbName] = function () {
                delete global[cbName];
                resolve(global.google.maps);
            };
            const script = document.createElement('script');
            script.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(apiKey)
                + '&region=VN&language=vi&v=weekly&callback=' + cbName;
            script.async = true;
            script.defer = true;
            script.onerror = function () {
                delete global[cbName];
                googleMapsPromise = null;
                reject(new Error('Không thể tải Google Maps JavaScript API'));
            };
            document.head.appendChild(script);
        });
        return googleMapsPromise;
    }

    function loadMapLibreSdk() {
        if (global.maplibregl) {
            return Promise.resolve(global.maplibregl);
        }
        if (mapLibrePromise) return mapLibrePromise;
        mapLibrePromise = new Promise(function (resolve, reject) {
            if (!document.querySelector('link[data-le-maplibre-css]')) {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
                css.setAttribute('data-le-maplibre-css', '1');
                document.head.appendChild(css);
            }
            const script = document.createElement('script');
            script.src = 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
            script.async = true;
            script.onload = function () { resolve(global.maplibregl); };
            script.onerror = function () {
                mapLibrePromise = null;
                reject(new Error('Không thể tải bản đồ nền.'));
            };
            document.head.appendChild(script);
        });
        return mapLibrePromise;
    }

    function loadLeafletSdk() {
        if (global.L && typeof global.L.map === 'function') {
            return Promise.resolve(global.L);
        }
        if (leafletPromise) return leafletPromise;
        leafletPromise = new Promise(function (resolve, reject) {
            if (!document.querySelector('link[data-le-leaflet-css]')) {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
                css.setAttribute('data-le-leaflet-css', '1');
                document.head.appendChild(css);
            }
            const script = document.createElement('script');
            script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
            script.async = true;
            script.onload = function () {
                if (global.L && typeof global.L.map === 'function') {
                    resolve(global.L);
                } else {
                    leafletPromise = null;
                    reject(new Error('Leaflet không khả dụng.'));
                }
            };
            script.onerror = function () {
                leafletPromise = null;
                reject(new Error('Không thể tải thư viện bản đồ Leaflet.'));
            };
            document.head.appendChild(script);
        });
        return leafletPromise;
    }

    function createLeafletCartoController(L, container, options) {
        container.innerHTML = '';
        const opts = options || {};
        const center = opts.center || DEFAULT_CENTER;
        const minZoom = opts.minZoom != null ? Number(opts.minZoom) : 4;
        const maxZoom = opts.maxZoom != null ? Number(opts.maxZoom) : 19;
        const initialZoom = Math.max(minZoom, Math.min(maxZoom, Number(opts.zoom != null ? opts.zoom : 12)));
        const map = L.map(container, {
            center: [Number(center[0]), Number(center[1])],
            zoom: initialZoom,
            minZoom: minZoom,
            maxZoom: maxZoom,
            zoomSnap: opts.zoomSnap != null ? Number(opts.zoomSnap) : 0.25,
            zoomDelta: opts.zoomDelta != null ? Number(opts.zoomDelta) : 0.5,
            wheelPxPerZoomLevel: 60,
            wheelDebounceTime: 20,
            zoomControl: true
        });

        const useMinimalTiles = opts.tileStyle === 'minimal';
        L.tileLayer(useMinimalTiles ? MINIMAL_TILE_URL : STREET_TILE_URL, {
            attribution: useMinimalTiles ? MINIMAL_ATTRIBUTION : STREET_ATTRIBUTION,
            minZoom: minZoom,
            maxNativeZoom: useMinimalTiles ? 16 : 19,
            maxZoom: maxZoom
        }).addTo(map);

        const groups = new Map();
        const markersById = new Map();
        let activeHighlight = null;

        function ensureGroup(groupId) {
            const key = groupId || '__default__';
            if (!groups.has(key)) {
                groups.set(key, { visible: true, markers: [], polylines: [] });
            }
            return groups.get(key);
        }

        function buildLeafletIcon(opts) {
            const color = opts.color || '#DC2626';
            const label = opts.label != null ? String(opts.label) : '';
            if (opts.shape === 'depot') {
                const text = label || 'HUB';
                const w = Math.max(54, text.length * 7 + 18);
                return L.divIcon({
                    className: 'le-leaflet-pin',
                    html: '<div style="background:' + escapeHtml(color) + ';color:#fff;padding:3px 9px;border-radius:999px;font-weight:700;font-size:11px;border:2px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,0.28);white-space:nowrap;font-family:Inter,sans-serif;text-align:center;">' + escapeHtml(text) + '</div>',
                    iconSize: [w, 26],
                    iconAnchor: [w / 2, 13],
                    popupAnchor: [0, -14]
                });
            }
            if (opts.shape === 'live') {
                return L.divIcon({
                    className: 'le-leaflet-pin',
                    html: '<div style="background:#2563EB;color:#fff;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;border:2.5px solid #fff;box-shadow:0 0 0 5px rgba(37,99,235,0.22);font-weight:800;font-size:10px;font-family:Inter,sans-serif;">TX</div>',
                    iconSize: [28, 28],
                    iconAnchor: [14, 14],
                    popupAnchor: [0, -14]
                });
            }
            const size = opts.size || (label ? 26 : 14);
            return L.divIcon({
                className: 'le-leaflet-pin',
                html: '<div style="background:' + escapeHtml(color) + ';color:#fff;width:' + size + 'px;height:' + size + 'px;line-height:' + (size - 4) + 'px;text-align:center;border-radius:50%;font-weight:700;font-size:11px;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.28);font-family:Inter,sans-serif;">' + escapeHtml(label) + '</div>',
                iconSize: [size, size],
                iconAnchor: [size / 2, size / 2],
                popupAnchor: [0, -(size / 2)]
            });
        }

        const ctrl = {
            mode: 'carto_leaflet',
            addMarker: function (opts) {
                const group = ensureGroup(opts.groupId);
                const zOffset = opts.shape === 'depot' ? 200 : (opts.shape === 'live' ? 300 : 100);
                const marker = L.marker([Number(opts.lat), Number(opts.lng)], {
                    icon: buildLeafletIcon(opts),
                    title: opts.title || '',
                    zIndexOffset: zOffset,
                    draggable: !!opts.draggable
                });
                if (opts.draggable && typeof opts.onDragEnd === 'function') {
                    marker.on('dragend', function () {
                        const pos = marker.getLatLng();
                        opts.onDragEnd(pos.lat, pos.lng);
                    });
                }
                if (opts.popupHtml) {
                    marker.bindPopup(opts.popupHtml, { maxWidth: 280 });
                }
                if (opts.tooltip) {
                    const tipOffsetY = -(opts.shape === 'depot' ? 14 : (opts.size ? opts.size / 2 : 8));
                    marker.bindTooltip(opts.tooltip, {
                        direction: 'top',
                        offset: [0, tipOffsetY],
                        className: 'le-map-tooltip'
                    });
                }
                if (typeof opts.onClick === 'function') {
                    marker.on('click', opts.onClick);
                }
                if (group.visible) {
                    marker.addTo(map);
                }
                const entry = { marker: marker, opts: opts, groupId: opts.groupId || '__default__' };
                group.markers.push(entry);
                if (opts.id) markersById.set(String(opts.id), entry);
                return entry;
            },
            addPolyline: function (opts) {
                const group = ensureGroup(opts.groupId);
                const rawLatLngs = (opts.points || []).map(function (pt) {
                    return [Number(pt[0]), Number(pt[1])];
                });
                const useRoad = opts.road !== false;
                const waypoints = useRoad ? normalizeWaypoints(rawLatLngs) : [];
                const cachedRoad = waypoints.length >= 2 ? getCachedRoad(roadCacheKey(waypoints)) : null;
                const initialLatLngs = cachedRoad || rawLatLngs;
                const isPending = useRoad && !cachedRoad && waypoints.length >= 2;
                const baseWeight = opts.weight || 4;
                const baseOpacity = opts.opacity != null ? opts.opacity : 0.88;
                const finalDash = opts.dashArray || (opts.dashed ? '8 6' : null);

                const casing = L.polyline(initialLatLngs, {
                    color: '#FFFFFF',
                    weight: baseWeight + 3,
                    opacity: isPending ? 0.5 : 0.92,
                    lineCap: 'round',
                    lineJoin: 'round',
                    interactive: false
                });
                const polyline = L.polyline(initialLatLngs, {
                    color: opts.color || '#DC2626',
                    weight: baseWeight,
                    opacity: isPending ? Math.min(0.45, baseOpacity) : baseOpacity,
                    dashArray: isPending ? '4 6' : finalDash,
                    lineCap: 'round',
                    lineJoin: 'round',
                    interactive: opts.interactive != null ? !!opts.interactive : !!opts.tooltip
                });
                if (opts.tooltip) {
                    polyline.bindTooltip(opts.tooltip, { sticky: true, className: 'le-map-tooltip' });
                }
                if (group.visible) {
                    casing.addTo(map);
                    polyline.addTo(map);
                }
                const entry = {
                    polyline: polyline,
                    casing: casing,
                    opts: opts,
                    groupId: opts.groupId || '__default__',
                    finalDash: finalDash,
                    pending: isPending,
                    disposed: false
                };
                group.polylines.push(entry);

                if (isPending) {
                    resolveRoadPoints(rawLatLngs).then(function (roadPts) {
                        if (entry.disposed) return;
                        entry.pending = false;
                        if (roadPts && roadPts.length >= 2) {
                            entry.casing.setLatLngs(roadPts);
                            entry.polyline.setLatLngs(roadPts);
                        }
                        entry.polyline.setStyle({ dashArray: entry.finalDash });
                        ctrl.highlightGroup(activeHighlight);
                    });
                }
                return entry;
            },
            setGroupVisible: function (groupId, visible) {
                const group = groups.get(groupId || '__default__');
                if (!group) return;
                group.visible = !!visible;
                group.markers.forEach(function (m) {
                    if (group.visible) m.marker.addTo(map);
                    else map.removeLayer(m.marker);
                });
                group.polylines.forEach(function (p) {
                    if (group.visible) {
                        if (p.casing) p.casing.addTo(map);
                        p.polyline.addTo(map);
                    } else {
                        if (p.casing) map.removeLayer(p.casing);
                        map.removeLayer(p.polyline);
                    }
                });
            },
            highlightGroup: function (groupId) {
                activeHighlight = groupId || null;
                groups.forEach(function (g, key) {
                    const isMatch = !activeHighlight || key === activeHighlight || key === '__depot__';
                    g.markers.forEach(function (m) {
                        m.marker.setOpacity(isMatch ? 1 : 0.28);
                        m.marker.setZIndexOffset(key === activeHighlight ? 250 : (m.opts.shape === 'depot' ? 200 : 100));
                    });
                    g.polylines.forEach(function (p) {
                        const baseWeight = p.opts.weight || 4;
                        const baseOpacity = p.opts.opacity != null ? p.opts.opacity : 0.88;
                        const effWeight = (activeHighlight && key === activeHighlight) ? baseWeight + 1.5 : baseWeight;
                        const effOpacity = p.pending
                            ? (isMatch ? Math.min(0.45, baseOpacity) : 0.12)
                            : (!activeHighlight ? baseOpacity : (isMatch ? Math.min(1, baseOpacity + 0.14) : 0.15));
                        if (p.casing) {
                            p.casing.setStyle({
                                weight: effWeight + 3,
                                opacity: isMatch ? (p.pending ? 0.5 : 0.92) : 0.18
                            });
                        }
                        p.polyline.setStyle({
                            opacity: effOpacity,
                            weight: effWeight
                        });
                        if (key === activeHighlight && map.hasLayer(p.polyline)) {
                            if (p.casing && map.hasLayer(p.casing)) p.casing.bringToFront();
                            p.polyline.bringToFront();
                        }
                    });
                });
            },
            clearGroup: function (groupId) {
                const key = groupId || '__default__';
                const group = groups.get(key);
                if (!group) return;
                group.markers.forEach(function (m) {
                    map.removeLayer(m.marker);
                    if (m.opts.id) markersById.delete(String(m.opts.id));
                });
                group.polylines.forEach(function (p) {
                    p.disposed = true;
                    if (p.casing) map.removeLayer(p.casing);
                    map.removeLayer(p.polyline);
                });
                groups.delete(key);
            },
            clearAll: function () {
                map.closePopup();
                Array.from(groups.keys()).forEach(function (k) { ctrl.clearGroup(k); });
                markersById.clear();
            },
            fitBounds: function (points, padding, extraOpts) {
                if (!points || points.length === 0) return;
                if (points.length === 1) {
                    const targetZoom = Math.max(minZoom, Math.min(maxZoom, (extraOpts && extraOpts.singleZoom) || 14));
                    map.setView([Number(points[0][0]), Number(points[0][1])], targetZoom);
                    return;
                }
                const bounds = L.latLngBounds(points.map(function (pt) {
                    return [Number(pt[0]), Number(pt[1])];
                }));
                const pad = Array.isArray(padding) ? padding : [padding || 36, padding || 36];
                map.fitBounds(bounds, {
                    padding: pad,
                    maxZoom: (extraOpts && extraOpts.maxZoom != null) ? Number(extraOpts.maxZoom) : 17,
                    animate: extraOpts && extraOpts.animate === false ? false : true
                });
            },
            focusMarker: function (id, zoom) {
                const entry = markersById.get(String(id));
                if (!entry) return;
                const pos = entry.marker.getLatLng();
                map.setView(pos, zoom != null ? Math.max(minZoom, Math.min(maxZoom, Number(zoom))) : map.getZoom(), { animate: true });
                if (entry.opts.popupHtml) {
                    entry.marker.openPopup();
                }
            },
            getZoom: function () {
                return map.getZoom();
            },
            onZoom: function (fn) {
                if (typeof fn === 'function') {
                    map.on('zoomend', function () { fn(map.getZoom()); });
                }
            },
            onMapClick: function (fn) {
                if (typeof fn === 'function') {
                    map.on('click', function (e) { fn(e.latlng.lat, e.latlng.lng); });
                }
            },
            setView: function (lat, lng, zoom) {
                const targetZoom = zoom != null ? Math.max(minZoom, Math.min(maxZoom, Number(zoom))) : map.getZoom();
                map.setView([Number(lat), Number(lng)], targetZoom, { animate: true });
            },
            resize: function () {
                map.invalidateSize();
            },
            destroy: function () {
                ctrl.clearAll();
                map.remove();
                container.innerHTML = '';
            }
        };
        return ctrl;
    }

    function buildMarkerSvgDataUrl(opts) {
        const color = opts.color || '#DC2626';
        const label = String(opts.label || '');
        if (opts.shape === 'depot') {
            const text = label || 'HUB';
            const w = Math.max(46, text.length * 7 + 16);
            const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="26" viewBox="0 0 ' + w + ' 26">'
                + '<rect x="1" y="1" width="' + (w - 2) + '" height="24" rx="12" fill="' + escapeHtml(color) + '" stroke="#ffffff" stroke-width="2"/>'
                + '<text x="' + (w / 2) + '" y="16.5" text-anchor="middle" fill="#ffffff" font-family="Inter,Arial,sans-serif" font-size="11" font-weight="700">' + escapeHtml(text) + '</text>'
                + '</svg>';
            return { url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg), w: w, h: 26, anchorX: w / 2, anchorY: 13 };
        }
        if (opts.shape === 'live') {
            const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'
                + '<circle cx="16" cy="16" r="14" fill="rgba(37,99,235,0.22)"/>'
                + '<circle cx="16" cy="16" r="10" fill="#2563EB" stroke="#ffffff" stroke-width="2.5"/>'
                + '<text x="16" y="19.5" text-anchor="middle" fill="#ffffff" font-family="Inter,Arial,sans-serif" font-size="9" font-weight="800">TX</text>'
                + '</svg>';
            return { url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg), w: 32, h: 32, anchorX: 16, anchorY: 16 };
        }
        const size = opts.size || (label ? 28 : 16);
        const r = (size / 2) - 2;
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">'
            + '<circle cx="' + (size / 2) + '" cy="' + (size / 2) + '" r="' + r + '" fill="' + escapeHtml(color) + '" stroke="#ffffff" stroke-width="2"/>'
            + (label ? '<text x="' + (size / 2) + '" y="' + (size / 2 + 3.5) + '" text-anchor="middle" fill="#ffffff" font-family="Inter,Arial,sans-serif" font-size="11" font-weight="700">' + escapeHtml(label) + '</text>' : '')
            + '</svg>';
        return { url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg), w: size, h: size, anchorX: size / 2, anchorY: size / 2 };
    }

    function createPinDomElement(opts) {
        const el = document.createElement('div');
        el.style.cursor = 'pointer';
        const color = opts.color || '#DC2626';
        const label = opts.label != null ? String(opts.label) : '';
        if (opts.shape === 'depot') {
            el.style.cssText = 'cursor:pointer;background:' + color + ';color:#fff;padding:3px 9px;border-radius:999px;font-weight:700;font-size:11px;border:2px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,0.28);white-space:nowrap;font-family:Inter,sans-serif;';
            el.textContent = label || 'HUB';
            return el;
        }
        if (opts.shape === 'live') {
            el.style.cssText = 'cursor:pointer;background:#2563EB;color:#fff;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;border:2.5px solid #fff;box-shadow:0 0 0 5px rgba(37,99,235,0.22);font-weight:800;font-size:10px;font-family:Inter,sans-serif;';
            el.textContent = 'TX';
            return el;
        }
        const size = opts.size || (label ? 26 : 14);
        el.style.cssText = 'cursor:pointer;background:' + color + ';color:#fff;width:' + size + 'px;height:' + size + 'px;line-height:' + (size - 4) + 'px;text-align:center;border-radius:50%;font-weight:700;font-size:11px;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.28);font-family:Inter,sans-serif;';
        if (label) el.textContent = label;
        return el;
    }

    function createGoogleController(gmaps, container, options) {
        const center = options.center || DEFAULT_CENTER;
        const map = new gmaps.Map(container, {
            center: { lat: Number(center[0]), lng: Number(center[1]) },
            zoom: options.zoom || 12,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true
        });
        const infoWindow = new gmaps.InfoWindow();
        const groups = new Map();
        const markersById = new Map();
        let activeHighlight = null;

        function ensureGroup(groupId) {
            const key = groupId || '__default__';
            if (!groups.has(key)) {
                groups.set(key, { visible: true, markers: [], polylines: [] });
            }
            return groups.get(key);
        }

        const ctrl = {
            mode: 'google',
            addMarker: function (opts) {
                const group = ensureGroup(opts.groupId);
                const iconMeta = buildMarkerSvgDataUrl(opts);
                const marker = new gmaps.Marker({
                    position: { lat: Number(opts.lat), lng: Number(opts.lng) },
                    map: group.visible ? map : null,
                    title: opts.title || '',
                    draggable: !!opts.draggable,
                    icon: {
                        url: iconMeta.url,
                        scaledSize: new gmaps.Size(iconMeta.w, iconMeta.h),
                        anchor: new gmaps.Point(iconMeta.anchorX, iconMeta.anchorY)
                    },
                    zIndex: opts.shape === 'depot' ? 200 : (opts.shape === 'live' ? 300 : 100)
                });
                if (opts.draggable && typeof opts.onDragEnd === 'function') {
                    marker.addListener('dragend', function () {
                        const pos = marker.getPosition();
                        opts.onDragEnd(pos.lat(), pos.lng());
                    });
                }
                const entry = { marker: marker, opts: opts, groupId: opts.groupId || '__default__' };
                group.markers.push(entry);
                if (opts.id) markersById.set(String(opts.id), entry);
                if (opts.popupHtml || typeof opts.onClick === 'function') {
                    marker.addListener('click', function () {
                        if (typeof opts.onClick === 'function') opts.onClick();
                        if (opts.popupHtml) {
                            infoWindow.setContent(opts.popupHtml);
                            infoWindow.open(map, marker);
                        }
                    });
                }
                return entry;
            },
            addPolyline: function (opts) {
                const group = ensureGroup(opts.groupId);
                const rawPts = (opts.points || []).map(function (pt) { return [Number(pt[0]), Number(pt[1])]; });
                const useRoad = opts.road !== false;
                const waypoints = useRoad ? normalizeWaypoints(rawPts) : [];
                const cachedRoad = waypoints.length >= 2 ? getCachedRoad(roadCacheKey(waypoints)) : null;
                const path = (cachedRoad || rawPts).map(function (pt) {
                    return { lat: pt[0], lng: pt[1] };
                });
                const polyOpts = {
                    path: path,
                    geodesic: true,
                    strokeColor: opts.color || '#DC2626',
                    strokeOpacity: opts.dashed ? 0 : (opts.opacity != null ? opts.opacity : 0.88),
                    strokeWeight: opts.weight || 4,
                    map: group.visible ? map : null
                };
                if (opts.dashed) {
                    polyOpts.icons = [{
                        icon: { path: 'M 0,-1 0,1', strokeOpacity: opts.opacity != null ? opts.opacity : 0.78, scale: 3 },
                        offset: '0',
                        repeat: '14px'
                    }];
                }
                const polyline = new gmaps.Polyline(polyOpts);
                const entry = { polyline: polyline, opts: opts, groupId: opts.groupId || '__default__', disposed: false };
                group.polylines.push(entry);
                if (useRoad && !cachedRoad && waypoints.length >= 2) {
                    resolveRoadPoints(rawPts).then(function (roadPts) {
                        if (entry.disposed || !roadPts) return;
                        entry.polyline.setPath(roadPts.map(function (pt) { return { lat: pt[0], lng: pt[1] }; }));
                    });
                }
                return entry;
            },
            setGroupVisible: function (groupId, visible) {
                const group = groups.get(groupId || '__default__');
                if (!group) return;
                group.visible = !!visible;
                group.markers.forEach(function (m) { m.marker.setMap(visible ? map : null); });
                group.polylines.forEach(function (p) { p.polyline.setMap(visible ? map : null); });
            },
            highlightGroup: function (groupId) {
                activeHighlight = groupId || null;
                groups.forEach(function (g, key) {
                    const isBase = key === '__depot__' || key === '__default__';
                    const isMatch = !activeHighlight || key === activeHighlight || isBase;
                    g.markers.forEach(function (m) {
                        m.marker.setOpacity(isMatch ? 1 : 0.32);
                        m.marker.setZIndex(key === activeHighlight ? 250 : (m.opts.shape === 'depot' ? 200 : 100));
                    });
                    g.polylines.forEach(function (p) {
                        const baseWeight = p.opts.weight || 4;
                        p.polyline.setOptions({
                            strokeOpacity: p.opts.dashed ? 0 : (isMatch ? 0.95 : 0.2),
                            strokeWeight: key === activeHighlight ? baseWeight + 2 : baseWeight,
                            zIndex: key === activeHighlight ? 50 : 10
                        });
                    });
                });
            },
            clearGroup: function (groupId) {
                const key = groupId || '__default__';
                const group = groups.get(key);
                if (!group) return;
                group.markers.forEach(function (m) {
                    m.marker.setMap(null);
                    if (m.opts.id) markersById.delete(String(m.opts.id));
                });
                group.polylines.forEach(function (p) {
                    p.disposed = true;
                    p.polyline.setMap(null);
                });
                groups.delete(key);
            },
            clearAll: function () {
                infoWindow.close();
                Array.from(groups.keys()).forEach(function (k) { ctrl.clearGroup(k); });
                markersById.clear();
            },
            fitBounds: function (points, padding, extraOpts) {
                if (!points || points.length === 0) return;
                if (points.length === 1) {
                    map.setCenter({ lat: Number(points[0][0]), lng: Number(points[0][1]) });
                    map.setZoom((extraOpts && extraOpts.singleZoom) || 14);
                    return;
                }
                const bounds = new gmaps.LatLngBounds();
                points.forEach(function (pt) {
                    bounds.extend({ lat: Number(pt[0]), lng: Number(pt[1]) });
                });
                map.fitBounds(bounds, padding || 36);
            },
            focusMarker: function (id, zoom) {
                const entry = markersById.get(String(id));
                if (!entry) return;
                map.panTo(entry.marker.getPosition());
                if (zoom) map.setZoom(zoom);
                if (entry.opts.popupHtml) {
                    infoWindow.setContent(entry.opts.popupHtml);
                    infoWindow.open(map, entry.marker);
                }
            },
            getZoom: function () {
                return map.getZoom();
            },
            onZoom: function (fn) {
                if (typeof fn === 'function') {
                    map.addListener('zoom_changed', function () { fn(map.getZoom()); });
                }
            },
            onMapClick: function (fn) {
                if (typeof fn === 'function') {
                    map.addListener('click', function (e) {
                        if (e && e.latLng) fn(e.latLng.lat(), e.latLng.lng());
                    });
                }
            },
            setView: function (lat, lng, zoom) {
                map.panTo({ lat: Number(lat), lng: Number(lng) });
                if (zoom != null) map.setZoom(Number(zoom));
            },
            resize: function () {
                gmaps.event.trigger(map, 'resize');
            },
            destroy: function () {
                ctrl.clearAll();
                container.innerHTML = '';
            }
        };
        return ctrl;
    }

    function createGoongController(maplibregl, apiKey, container, options) {
        const center = options.center || DEFAULT_CENTER;
        const map = new maplibregl.Map({
            container: container,
            style: 'https://tiles.goong.io/assets/goong_map_web.json?api_key=' + encodeURIComponent(apiKey),
            center: [Number(center[1]), Number(center[0])],
            zoom: options.zoom || 12
        });
        map.addControl(new maplibregl.NavigationControl(), 'top-left');

        const groups = new Map();
        const markersById = new Map();
        let activePopup = null;
        let lineCounter = 0;
        let styleReady = false;
        const pendingLines = [];

        map.on('load', function () {
            styleReady = true;
            pendingLines.splice(0).forEach(function (fn) { fn(); });
        });

        function ensureGroup(groupId) {
            const key = groupId || '__default__';
            if (!groups.has(key)) {
                groups.set(key, { visible: true, markers: [], lineLayers: [] });
            }
            return groups.get(key);
        }

        function attachLineLayer(entry) {
            const geojson = {
                type: 'Feature',
                geometry: {
                    type: 'LineString',
                    coordinates: (entry.opts.points || []).map(function (pt) { return [Number(pt[1]), Number(pt[0])]; })
                }
            };
            if (!map.getSource(entry.sourceId)) {
                map.addSource(entry.sourceId, { type: 'geojson', data: geojson });
            }
            const paint = {
                'line-color': entry.opts.color || '#DC2626',
                'line-width': entry.opts.weight || 4,
                'line-opacity': entry.opts.opacity != null ? entry.opts.opacity : 0.88
            };
            if (entry.opts.dashed) paint['line-dasharray'] = [2, 2];
            if (!map.getLayer(entry.layerId)) {
                map.addLayer({
                    id: entry.layerId,
                    type: 'line',
                    source: entry.sourceId,
                    layout: {
                        'line-join': 'round',
                        'line-cap': 'round',
                        'visibility': entry.group.visible ? 'visible' : 'none'
                    },
                    paint: paint
                });
            }
        }

        const ctrl = {
            mode: 'goong',
            addMarker: function (opts) {
                const group = ensureGroup(opts.groupId);
                const dom = createPinDomElement(opts);
                const marker = new maplibregl.Marker({ element: dom, draggable: !!opts.draggable })
                    .setLngLat([Number(opts.lng), Number(opts.lat)]);
                if (opts.draggable && typeof opts.onDragEnd === 'function') {
                    marker.on('dragend', function () {
                        const pos = marker.getLngLat();
                        opts.onDragEnd(pos.lat, pos.lng);
                    });
                }
                if (group.visible) marker.addTo(map);
                const entry = { marker: marker, dom: dom, opts: opts, groupId: opts.groupId || '__default__' };
                group.markers.push(entry);
                if (opts.id) markersById.set(String(opts.id), entry);
                if (opts.popupHtml || typeof opts.onClick === 'function') {
                    dom.addEventListener('click', function (ev) {
                        ev.stopPropagation();
                        if (typeof opts.onClick === 'function') opts.onClick();
                        if (opts.popupHtml) {
                            if (activePopup) activePopup.remove();
                            activePopup = new maplibregl.Popup({ offset: 14 }).setLngLat([Number(opts.lng), Number(opts.lat)]).setHTML(opts.popupHtml).addTo(map);
                        }
                    });
                }
                return entry;
            },
            addPolyline: function (opts) {
                const group = ensureGroup(opts.groupId);
                const uid = 'le-line-' + (++lineCounter);
                const rawPts = (opts.points || []).map(function (pt) { return [Number(pt[0]), Number(pt[1])]; });
                const useRoad = opts.road !== false;
                const waypoints = useRoad ? normalizeWaypoints(rawPts) : [];
                const cachedRoad = waypoints.length >= 2 ? getCachedRoad(roadCacheKey(waypoints)) : null;
                const lineOpts = cachedRoad ? Object.assign({}, opts, { points: cachedRoad }) : opts;
                const entry = { sourceId: uid + '-src', layerId: uid + '-lyr', opts: lineOpts, group: group, disposed: false };
                group.lineLayers.push(entry);
                if (styleReady) attachLineLayer(entry);
                else pendingLines.push(function () { if (!entry.disposed) attachLineLayer(entry); });
                if (useRoad && !cachedRoad && waypoints.length >= 2) {
                    resolveRoadPoints(rawPts).then(function (roadPts) {
                        if (entry.disposed || !roadPts) return;
                        entry.opts = Object.assign({}, entry.opts, { points: roadPts });
                        if (styleReady && map.getSource(entry.sourceId)) {
                            map.getSource(entry.sourceId).setData({
                                type: 'Feature',
                                geometry: {
                                    type: 'LineString',
                                    coordinates: roadPts.map(function (pt) { return [Number(pt[1]), Number(pt[0])]; })
                                }
                            });
                        }
                    });
                }
                return entry;
            },
            setGroupVisible: function (groupId, visible) {
                const group = groups.get(groupId || '__default__');
                if (!group) return;
                group.visible = !!visible;
                group.markers.forEach(function (m) {
                    if (visible) m.marker.addTo(map);
                    else m.marker.remove();
                });
                group.lineLayers.forEach(function (l) {
                    if (styleReady && map.getLayer(l.layerId)) {
                        map.setLayoutProperty(l.layerId, 'visibility', visible ? 'visible' : 'none');
                    }
                });
            },
            highlightGroup: function (groupId) {
                groups.forEach(function (g, key) {
                    const isBase = key === '__depot__' || key === '__default__';
                    const isMatch = !groupId || key === groupId || isBase;
                    g.markers.forEach(function (m) { m.dom.style.opacity = isMatch ? '1' : '0.32'; });
                    g.lineLayers.forEach(function (l) {
                        if (styleReady && map.getLayer(l.layerId)) {
                            map.setPaintProperty(l.layerId, 'line-opacity', isMatch ? 0.95 : 0.2);
                            map.setPaintProperty(l.layerId, 'line-width', key === groupId ? ((l.opts.weight || 4) + 2) : (l.opts.weight || 4));
                        }
                    });
                });
            },
            clearGroup: function (groupId) {
                const key = groupId || '__default__';
                const group = groups.get(key);
                if (!group) return;
                group.markers.forEach(function (m) {
                    m.marker.remove();
                    if (m.opts.id) markersById.delete(String(m.opts.id));
                });
                group.lineLayers.forEach(function (l) {
                    l.disposed = true;
                    if (styleReady && map.getLayer(l.layerId)) map.removeLayer(l.layerId);
                    if (styleReady && map.getSource(l.sourceId)) map.removeSource(l.sourceId);
                });
                groups.delete(key);
            },
            clearAll: function () {
                if (activePopup) activePopup.remove();
                Array.from(groups.keys()).forEach(function (k) { ctrl.clearGroup(k); });
                markersById.clear();
            },
            fitBounds: function (points, padding, extraOpts) {
                if (!points || points.length === 0) return;
                if (points.length === 1) {
                    map.flyTo({ center: [Number(points[0][1]), Number(points[0][0])], zoom: (extraOpts && extraOpts.singleZoom) || 14 });
                    return;
                }
                const bounds = new maplibregl.LngLatBounds();
                points.forEach(function (pt) { bounds.extend([Number(pt[1]), Number(pt[0])]); });
                map.fitBounds(bounds, {
                    padding: padding || 36,
                    maxZoom: (extraOpts && extraOpts.maxZoom != null) ? Number(extraOpts.maxZoom) : 14
                });
            },
            focusMarker: function (id, zoom) {
                const entry = markersById.get(String(id));
                if (!entry) return;
                map.flyTo({ center: [Number(entry.opts.lng), Number(entry.opts.lat)], zoom: zoom || 15 });
                if (entry.opts.popupHtml) {
                    if (activePopup) activePopup.remove();
                    activePopup = new maplibregl.Popup({ offset: 14 })
                        .setLngLat([Number(entry.opts.lng), Number(entry.opts.lat)])
                        .setHTML(entry.opts.popupHtml)
                        .addTo(map);
                }
            },
            getZoom: function () {
                return map.getZoom();
            },
            onZoom: function (fn) {
                if (typeof fn === 'function') {
                    map.on('zoomend', function () { fn(map.getZoom()); });
                }
            },
            onMapClick: function (fn) {
                if (typeof fn === 'function') {
                    map.on('click', function (e) {
                        if (e && e.lngLat) fn(e.lngLat.lat, e.lngLat.lng);
                    });
                }
            },
            setView: function (lat, lng, zoom) {
                const flyOpts = { center: [Number(lng), Number(lat)] };
                if (zoom != null) flyOpts.zoom = Number(zoom);
                map.flyTo(flyOpts);
            },
            resize: function () { map.resize(); },
            destroy: function () {
                ctrl.clearAll();
                map.remove();
            }
        };
        return ctrl;
    }

    /**
     * Interactive SVG schematic fallback when GOOGLE_MAPS_API_KEY / GOONG_MAPTILES_KEY is not configured yet.
     * Supports numbered stops, depot pins, route toggles, highlighting, and popups without using OSM.
     */
    function createSchematicController(container) {
        const groups = new Map();
        const markersById = new Map();
        let activeHighlight = null;
        let selectedMarkerId = null;

        container.innerHTML = '';
        container.style.position = 'relative';
        container.style.background = '#F8FAFC';
        container.style.overflow = 'hidden';

        const banner = document.createElement('div');
        banner.style.cssText = 'position:absolute;top:10px;left:10px;right:10px;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-radius:8px;background:rgba(255,255,255,0.95);border:1px solid #CBD5E1;font-size:12px;color:#334155;box-shadow:0 2px 6px rgba(15,23,42,0.06);';
        banner.innerHTML = '<span>Sơ đồ tọa độ tuyến giao</span>';
        container.appendChild(banner);

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 800 460');
        svg.style.cssText = 'width:100%;height:100%;display:block;';
        container.appendChild(svg);

        const popupCard = document.createElement('div');
        popupCard.hidden = true;
        popupCard.style.cssText = 'position:absolute;left:12px;bottom:12px;max-width:300px;z-index:6;padding:10px 12px;border-radius:10px;background:#ffffff;border:1px solid #CBD5E1;box-shadow:0 8px 20px rgba(15,23,42,0.12);font-size:12px;';
        container.appendChild(popupCard);

        function ensureGroup(groupId) {
            const key = groupId || '__default__';
            if (!groups.has(key)) {
                groups.set(key, { visible: true, markers: [], polylines: [] });
            }
            return groups.get(key);
        }

        function redraw() {
            const pts = [];
            groups.forEach(function (g) {
                if (!g.visible) return;
                g.markers.forEach(function (m) { pts.push([Number(m.opts.lat), Number(m.opts.lng)]); });
                g.polylines.forEach(function (p) {
                    (p.opts.points || []).forEach(function (pt) { pts.push([Number(pt[0]), Number(pt[1])]); });
                });
            });

            if (pts.length === 0) {
                svg.innerHTML = '<text x="400" y="240" text-anchor="middle" fill="#64748B" font-family="Inter,sans-serif" font-size="13">Chưa có tọa độ điểm dừng để hiển thị</text>';
                return;
            }

            let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
            pts.forEach(function (p) {
                if (p[0] < minLat) minLat = p[0];
                if (p[0] > maxLat) maxLat = p[0];
                if (p[1] < minLng) minLng = p[1];
                if (p[1] > maxLng) maxLng = p[1];
            });
            const latSpan = Math.max(0.008, maxLat - minLat);
            const lngSpan = Math.max(0.008, maxLng - minLng);

            function proj(lat, lng) {
                const x = 70 + ((lng - minLng) / lngSpan) * 660;
                const y = 400 - ((lat - minLat) / latSpan) * 300;
                return [Number(x.toFixed(1)), Number(y.toFixed(1))];
            }

            let html = '<defs><pattern id="leGrid" width="40" height="40" patternUnits="userSpaceOnUse">'
                + '<path d="M 40 0 L 0 0 0 40" fill="none" stroke="#E2E8F0" stroke-width="1"/></pattern></defs>'
                + '<rect width="800" height="460" fill="url(#leGrid)"/>';

            groups.forEach(function (g, key) {
                if (!g.visible) return;
                const isBase = key === '__depot__' || key === '__default__';
                const isMatch = !activeHighlight || key === activeHighlight || isBase;
                g.polylines.forEach(function (p) {
                    const polyPts = (p.opts.points || []).map(function (pt) {
                        const xy = proj(Number(pt[0]), Number(pt[1]));
                        return xy[0] + ',' + xy[1];
                    }).join(' ');
                    if (!polyPts) return;
                    const w = key === activeHighlight ? (p.opts.weight || 4) + 2 : (p.opts.weight || 3);
                    const op = isMatch ? (p.opts.opacity != null ? p.opts.opacity : 0.88) : 0.2;
                    const dash = p.opts.dashed ? ' stroke-dasharray="6,6"' : '';
                    html += '<polyline points="' + polyPts + '" fill="none" stroke="' + escapeHtml(p.opts.color || '#DC2626')
                        + '" stroke-width="' + w + '" stroke-opacity="' + op + '" stroke-linecap="round" stroke-linejoin="round"' + dash + '/>';
                });
            });

            groups.forEach(function (g, key) {
                if (!g.visible) return;
                const isBase = key === '__depot__' || key === '__default__';
                const isMatch = !activeHighlight || key === activeHighlight || isBase;
                const op = isMatch ? 1 : 0.3;
                g.markers.forEach(function (m) {
                    const xy = proj(Number(m.opts.lat), Number(m.opts.lng));
                    const color = m.opts.color || '#DC2626';
                    const idAttr = m.opts.id ? ' data-sch-marker="' + escapeHtml(m.opts.id) + '"' : '';
                    if (m.opts.shape === 'depot') {
                        const lbl = String(m.opts.label || 'HUB');
                        const bw = Math.max(54, lbl.length * 7 + 18);
                        html += '<g style="cursor:pointer;opacity:' + op + '"' + idAttr + '>'
                            + '<rect x="' + (xy[0] - bw / 2) + '" y="' + (xy[1] - 13) + '" width="' + bw + '" height="26" rx="13" fill="' + escapeHtml(color) + '" stroke="#ffffff" stroke-width="2"/>'
                            + '<text x="' + xy[0] + '" y="' + (xy[1] + 4) + '" text-anchor="middle" fill="#ffffff" font-family="Inter,sans-serif" font-size="11" font-weight="700">' + escapeHtml(lbl) + '</text>'
                            + '</g>';
                    } else {
                        const lbl = m.opts.label != null ? String(m.opts.label) : '';
                        const r = lbl ? 13 : 7;
                        const isSel = selectedMarkerId && String(m.opts.id) === String(selectedMarkerId);
                        html += '<g style="cursor:pointer;opacity:' + op + '"' + idAttr + '>'
                            + (isSel ? '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="' + (r + 5) + '" fill="rgba(220,38,38,0.2)"/>' : '')
                            + '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="' + r + '" fill="' + escapeHtml(color) + '" stroke="#ffffff" stroke-width="2"/>'
                            + (lbl ? '<text x="' + xy[0] + '" y="' + (xy[1] + 4) + '" text-anchor="middle" fill="#ffffff" font-family="Inter,sans-serif" font-size="11" font-weight="700">' + escapeHtml(lbl) + '</text>' : '')
                            + '</g>';
                    }
                });
            });

            svg.innerHTML = html;
            svg.querySelectorAll('[data-sch-marker]').forEach(function (el) {
                el.addEventListener('click', function () {
                    const id = el.getAttribute('data-sch-marker');
                    ctrl.focusMarker(id);
                });
            });
        }

        const ctrl = {
            mode: 'embed_only',
            addMarker: function (opts) {
                const group = ensureGroup(opts.groupId);
                const entry = { opts: opts, groupId: opts.groupId || '__default__' };
                group.markers.push(entry);
                if (opts.id) markersById.set(String(opts.id), entry);
                redraw();
                return entry;
            },
            addPolyline: function (opts) {
                const group = ensureGroup(opts.groupId);
                const entry = { opts: opts, groupId: opts.groupId || '__default__' };
                group.polylines.push(entry);
                redraw();
                return entry;
            },
            setGroupVisible: function (groupId, visible) {
                const group = groups.get(groupId || '__default__');
                if (!group) return;
                group.visible = !!visible;
                redraw();
            },
            highlightGroup: function (groupId) {
                activeHighlight = groupId || null;
                redraw();
            },
            clearGroup: function (groupId) {
                const key = groupId || '__default__';
                const group = groups.get(key);
                if (!group) return;
                group.markers.forEach(function (m) {
                    if (m.opts.id) markersById.delete(String(m.opts.id));
                });
                groups.delete(key);
                redraw();
            },
            clearAll: function () {
                groups.clear();
                markersById.clear();
                popupCard.hidden = true;
                redraw();
            },
            fitBounds: function () { redraw(); },
            focusMarker: function (id) {
                const entry = markersById.get(String(id));
                if (!entry) return;
                if (typeof entry.opts.onClick === 'function') {
                    entry.opts.onClick();
                }
                selectedMarkerId = id;
                redraw();
                if (entry.opts.popupHtml) {
                    popupCard.innerHTML = '<div class="d-flex justify-content-between align-items-start gap-2">'
                        + '<div>' + entry.opts.popupHtml + '</div>'
                        + '<button type="button" class="btn-close" style="font-size:10px;" aria-label="Đóng"></button>'
                        + '</div>';
                    popupCard.hidden = false;
                    popupCard.querySelector('.btn-close')?.addEventListener('click', function () {
                        popupCard.hidden = true;
                        selectedMarkerId = null;
                        redraw();
                    });
                }
            },
            getZoom: function () { return 6; },
            onZoom: function () {},
            onMapClick: function () {},
            setView: function () { redraw(); },
            resize: function () { redraw(); },
            destroy: function () {
                groups.clear();
                markersById.clear();
                container.innerHTML = '';
            }
        };
        return ctrl;
    }

    async function createMap(target, options) {
        const container = resolveEl(target);
        if (!container) return null;
        const opts = options || {};
        const cfg = getProviderConfig();
        if (cfg.mode === 'google') {
            try {
                const gmaps = await loadGoogleMapsSdk(cfg.key);
                return createGoogleController(gmaps, container, opts);
            } catch (err) {
                console.warn('Google Maps SDK fallback to Leaflet CARTO:', err);
            }
        } else if (cfg.mode === 'goong') {
            try {
                const ml = await loadMapLibreSdk();
                return createGoongController(ml, cfg.key, container, opts);
            } catch (err) {
                console.warn('Goong MapLibre fallback to Leaflet CARTO:', err);
            }
        }
        try {
            const L = await loadLeafletSdk();
            return createLeafletCartoController(L, container, opts);
        } catch (err) {
            console.warn('Leaflet CARTO fallback to schematic:', err);
            return createSchematicController(container);
        }
    }

    async function renderPinMap(target, opts) {
        const container = resolveEl(target);
        if (!container) return null;
        const lat = opts && opts.lat != null ? Number(opts.lat) : null;
        const lng = opts && opts.lng != null ? Number(opts.lng) : null;
        if (lat == null || lng == null || isNaN(lat) || isNaN(lng)) {
            container.innerHTML = '<div class="d-flex flex-column align-items-center justify-content-center h-100 p-3 text-center bg-light text-muted" style="min-height:160px;">'
                + '<div class="fw-semibold small mb-1" style="color:#0F172A;">Chưa định vị tọa độ GPS</div>'
                + '<div class="small">Địa chỉ này chưa có vĩ độ/kinh độ hợp lệ để hiển thị ghim bản đồ.</div>'
                + '</div>';
            return null;
        }

        const externalUrl = opts.externalUrl || buildGoogleMapsPinUrl(lat, lng, opts.subtitle || opts.title);
        const cfg = getProviderConfig();
        if (cfg.mode === 'google' || cfg.mode === 'goong' || cfg.mode === 'carto_leaflet') {
            const ctrl = await createMap(container, { center: [lat, lng], zoom: opts.zoom || 15, tileStyle: opts.tileStyle });
            if (ctrl && ctrl.mode !== 'embed_only') {
                const defaultPopup = '<strong>' + escapeHtml(opts.title || 'Vị trí đã chọn') + '</strong>'
                    + (opts.subtitle ? '<br><span style="color:#475569;font-size:12px;">' + escapeHtml(opts.subtitle) + '</span>' : '')
                    + '<div style="margin-top:4px;"><a href="' + escapeHtml(externalUrl) + '" target="_blank" rel="noopener" style="color:#2563EB;font-weight:600;font-size:12px;text-decoration:none;">Mở Google Maps &nearr;</a></div>';
                ctrl.addMarker({
                    id: 'pin',
                    lat: lat,
                    lng: lng,
                    label: opts.label || '',
                    title: opts.title || '',
                    color: opts.color || '#DC2626',
                    shape: opts.shape || 'circle',
                    size: 24,
                    draggable: !!opts.draggable,
                    onDragEnd: opts.onDragEnd,
                    popupHtml: opts.popupHtml || defaultPopup
                });
                if (opts.openPopup !== false) {
                    ctrl.focusMarker('pin', opts.zoom || 15);
                }
                return ctrl;
            }
        }

        // Fallback public embed with Google Maps external link if map SDK cannot load
        const zoom = opts.zoom || 16;
        const embedUrl = 'https://maps.google.com/maps?q=' + encodeURIComponent(lat + ',' + lng)
            + '&hl=vi&gl=VN&z=' + zoom + '&output=embed';

        container.innerHTML = '<div style="position:relative;width:100%;height:100%;min-height:180px;background:#F1F5F9;">'
            + '<iframe title="' + escapeHtml(opts.title || 'Bản đồ vị trí') + '" src="' + embedUrl + '" '
            + 'style="width:100%;height:100%;border:0;display:block;" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>'
            + '<div style="position:absolute;left:8px;bottom:8px;z-index:2;background:rgba(255,255,255,0.95);border:1px solid #CBD5E1;border-radius:8px;padding:4px 8px;font-size:11px;display:flex;align-items:center;gap:8px;box-shadow:0 2px 6px rgba(15,23,42,0.1);">'
            + '<span class="font-monospace fw-semibold">' + lat.toFixed(5) + ', ' + lng.toFixed(5) + '</span>'
            + '<a href="' + escapeHtml(externalUrl) + '" target="_blank" rel="noopener" style="color:#DC2626;font-weight:600;text-decoration:none;">Google Maps &nearr;</a>'
            + '</div>'
            + '</div>';
        return {
            mode: 'embed_only',
            resize: function () {},
            destroy: function () { container.innerHTML = ''; }
        };
    }

    global.leMap = {
        getProviderConfig: getProviderConfig,
        createMap: createMap,
        renderPinMap: renderPinMap,
        buildGoogleMapsPinUrl: buildGoogleMapsPinUrl,
        buildGoogleMapsDirUrl: buildGoogleMapsDirUrl
    };
})(window);

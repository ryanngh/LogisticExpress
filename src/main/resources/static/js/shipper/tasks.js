(() => {
    const {
        STOP_STATUS_META,
        ROUTE_STATUS_META,
        FAILURE_REASON_LABELS,
        escapeHtml,
        formatNumber,
        formatVnd,
        formatDateOnly,
        formatTodayIso,
        formatTimeWindow,
        formatAddress,
        buildMapsUrl,
        buildTelHref,
        refreshIcons,
        showToast,
        extractError,
        getCurrentGps,
        updateShellCounters,
        hydrateShipperShell
    } = window.shipperCommon;

    const PICKUP_FAIL_REASONS = [
        'CUSTOMER_UNREACHABLE',
        'RECEIVER_ABSENT',
        'INCOMPLETE_ORDER',
        'WRONG_ADDRESS',
        'RESCHEDULE_REQUESTED',
        'OTHER'
    ];

    const state = {
        date: formatTodayIso(),
        activeTab: 'stops',
        stopFilter: 'all',
        query: '',
        routes: [],
        pickups: [],
        returns: [],
        balance: null,
        map: null,
        mapLayer: null
    };

    const dateInput = document.getElementById('sh-route-date');
    const searchInput = document.getElementById('sh-search-input');

    function matchesQuery(fields) {
        const q = state.query.trim().toLowerCase();
        if (!q) return true;
        return fields.filter(Boolean).join(' ').toLowerCase().includes(q);
    }

    async function loadAllTasks() {
        const stopsBox = document.getElementById('stops-list-container');
        stopsBox.innerHTML = '<div class="le-sh-card p-5 text-center text-muted small">Đang tải lộ trình giao hàng...</div>';

        try {
            const [tasksResp, pickupsResp, shell] = await Promise.all([
                window.apiFetch('/api/shipper/tasks?date=' + encodeURIComponent(state.date)),
                window.apiFetch('/api/shipper/pickups').catch(() => null),
                hydrateShipperShell()
            ]);

            if (!tasksResp.ok) {
                throw new Error(await extractError(tasksResp, 'Không thể tải danh sách công việc Shipper.'));
            }

            const tasksData = await tasksResp.json();
            state.routes = Array.isArray(tasksData.routes) ? tasksData.routes : [];
            state.returns = Array.isArray(tasksData.returnTasks) ? tasksData.returnTasks : [];
            state.pickups = pickupsResp && pickupsResp.ok ? (await pickupsResp.json().catch(() => [])) : [];
            state.balance = shell && shell.balance ? shell.balance : null;

            renderSummary();
            renderStopsTab();
            renderPickupsTab();
            renderReturnsTab();
            if (state.activeTab === 'map') {
                renderRouteMap();
            }
            refreshIcons();
        } catch (err) {
            stopsBox.innerHTML = `<div class="le-sh-card p-4 text-center text-danger small">${escapeHtml(err.message || 'Lỗi tải dữ liệu.')}</div>`;
        }
    }

    function renderSummary() {
        const allStops = state.routes.flatMap((r) => r.stops || []);
        const totalStops = allStops.length;
        const doneStops = allStops.filter((s) => s.stopStatus === 'DELIVERED').length;
        const pendingStops = allStops.filter((s) => s.stopStatus === 'PENDING' || s.stopStatus === 'ARRIVED').length;
        const pendingPickups = state.pickups.filter((p) => p.currentStatus === 'PICKUP_ASSIGNED').length;
        const totalExpectedCod = allStops
            .filter((s) => s.stopStatus !== 'FAILED' && s.stopStatus !== 'REFUSED' && s.stopStatus !== 'SKIPPED')
            .reduce((sum, s) => sum + Number(s.expectedCodAmount || 0), 0);

        const pct = totalStops > 0 ? Math.round((doneStops / totalStops) * 100) : 0;

        document.getElementById('sh-date-subtitle').textContent = `Ngày ${formatDateOnly(state.date)} · ${state.routes.length} tuyến giao`;
        document.getElementById('hero-progress-text').textContent = `${doneStops} / ${totalStops}`;
        document.getElementById('hero-progress-bar').style.width = `${pct}%`;
        document.getElementById('hero-expected-cod').textContent = formatVnd(totalExpectedCod);
        document.getElementById('hero-holding-cod').textContent = formatVnd(state.balance ? state.balance.holdingBalance : 0);
        document.getElementById('hero-pickup-return').textContent = `${pendingPickups} / ${state.returns.length}`;

        document.getElementById('cnt-tab-stops').textContent = String(totalStops);
        document.getElementById('cnt-tab-pickups').textContent = String(state.pickups.length);
        document.getElementById('cnt-tab-returns').textContent = String(state.returns.length);

        const openHandoverAlert = document.getElementById('sh-open-handover-alert');
        if (openHandoverAlert) {
            openHandoverAlert.classList.toggle('d-none', !(state.balance && state.balance.hasOpenHandover));
        }

        updateShellCounters(pendingStops, pendingPickups);
    }

    function renderStopsTab() {
        const container = document.getElementById('stops-list-container');
        if (state.routes.length === 0) {
            container.innerHTML = `
                <div class="le-sh-card p-5 text-center">
                    <div class="mx-auto mb-3 d-inline-grid" style="width:48px;height:48px;place-items:center;border-radius:12px;background:var(--le-surface-subtle);color:var(--le-muted);">
                        <i data-lucide="calendar-check" style="width:22px;height:22px;"></i>
                    </div>
                    <div class="fw-bold" style="font-size:16px;">Chưa có tuyến giao hàng</div>
                    <p class="text-muted small mt-1 mb-0">Ngày ${escapeHtml(formatDateOnly(state.date))} chưa có tuyến nào được điều phối cho bạn.</p>
                </div>
            `;
            return;
        }

        let foundNext = false;
        let renderedCount = 0;

        const html = state.routes.map((route) => {
            const rMeta = ROUTE_STATUS_META[route.status] || { label: route.status, cls: 'le-sh-badge-neutral' };
            const filteredStops = (route.stops || []).filter((stop) => {
                const st = stop.stopStatus;
                if (state.stopFilter === 'active' && st !== 'PENDING' && st !== 'ARRIVED') return false;
                if (state.stopFilter === 'delivered' && st !== 'DELIVERED') return false;
                if (state.stopFilter === 'issue' && st !== 'FAILED' && st !== 'REFUSED') return false;
                return matchesQuery([
                    stop.trackingCode,
                    stop.receiverName,
                    stop.receiverPhone,
                    formatAddress(stop.deliveryAddress)
                ]);
            });

            if (filteredStops.length === 0) return '';
            renderedCount += filteredStops.length;

            const weightKg = ((Number(route.totalWeightGram || 0)) / 1000).toFixed(1).replace('.', ',');
            const distKm = Number(route.optimizedDistanceKm || 0).toFixed(1).replace('.', ',');

            const stopCards = filteredStops.map((stop) => {
                const meta = STOP_STATUS_META[stop.stopStatus] || { label: stop.stopStatus, cls: 'le-sh-badge-neutral', seqCls: '' };
                const isActive = stop.stopStatus === 'PENDING' || stop.stopStatus === 'ARRIVED';
                const isNext = isActive && !foundNext;
                if (isNext) foundNext = true;

                const tw = formatTimeWindow(stop.timeWindowStartMin, stop.timeWindowEndMin);
                const addr = formatAddress(stop.deliveryAddress);
                const mapsUrl = buildMapsUrl(stop.deliveryAddress);
                const telHref = buildTelHref(stop.receiverPhone);
                const codVal = Number(stop.expectedCodAmount || 0);

                return `
                    <article class="le-sh-stop-card ${isNext ? 'is-next' : ''} ${!isActive ? 'is-done' : ''}">
                        <div class="d-flex align-items-start gap-3">
                            <span class="le-sh-seq-circle ${meta.seqCls}">#${stop.stopSequence || '•'}</span>

                            <div class="flex-grow-1 min-w-0">
                                <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                                    <div class="d-flex flex-wrap align-items-center gap-2">
                                        <a href="/shipper/stops/${encodeURIComponent(stop.id)}" class="fw-bold le-tabular text-decoration-none"
                                           style="font-size:15px;color:var(--le-on-surface);">
                                            ${escapeHtml(stop.trackingCode)}
                                        </a>
                                        <span class="le-sh-badge ${meta.cls}">${escapeHtml(meta.label)}</span>
                                    </div>
                                    ${tw ? `<span class="le-sh-badge le-sh-badge-neutral le-tabular"><i data-lucide="clock" style="width:12px;height:12px;"></i>${escapeHtml(tw)}</span>` : ''}
                                </div>

                                <div class="mt-2 fw-semibold" style="font-size:14px;color:var(--le-on-surface);">
                                    ${escapeHtml(stop.receiverName || 'Người nhận')}
                                    <span class="fw-normal le-tabular" style="color:var(--le-ink-nav);">· ${escapeHtml(stop.receiverPhone || 'Đã ẩn SĐT')}</span>
                                </div>
                                <div class="mt-1 d-flex align-items-start gap-1" style="font-size:13px;color:var(--le-ink-nav);">
                                    <i data-lucide="map-pin" style="width:14px;height:14px;flex-shrink:0;margin-top:3px;color:var(--le-muted);"></i>
                                    <span>${escapeHtml(addr)}</span>
                                </div>

                                <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3 pt-2 border-top">
                                    <div class="d-flex flex-wrap align-items-center gap-2">
                                        <span class="le-sh-cod-pill ${codVal <= 0 ? 'is-zero' : ''}">
                                            <i data-lucide="banknote" style="width:14px;height:14px;"></i>
                                            <span>${codVal > 0 ? 'Thu: ' + formatVnd(codVal) : '0 đ (Đã trả trước)'}</span>
                                        </span>
                                        ${stop.attemptCount ? `<span class="small le-tabular text-muted">Lần ${stop.attemptCount}/3</span>` : ''}
                                    </div>

                                    <div class="d-flex flex-wrap align-items-center gap-2">
                                        ${telHref
                                            ? `<a href="${escapeHtml(telHref)}" class="le-sh-btn le-sh-btn-outline le-sh-btn-sm" aria-label="Gọi người nhận">
                                                   <i data-lucide="phone" style="width:14px;height:14px;color:var(--le-success);"></i><span>Gọi</span>
                                               </a>`
                                            : ''}
                                        <a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" class="le-sh-btn le-sh-btn-outline le-sh-btn-sm">
                                            <i data-lucide="navigation-2" style="width:14px;height:14px;color:var(--le-info);"></i><span>Chỉ đường</span>
                                        </a>
                                        <a href="/shipper/stops/${encodeURIComponent(stop.id)}"
                                           class="le-sh-btn le-sh-btn-sm ${isActive ? 'le-sh-btn-primary' : 'le-sh-btn-outline'}">
                                            <span>${isActive ? 'Xử lý giao' : 'Xem e-POD'}</span>
                                            <i data-lucide="chevron-right" style="width:15px;height:15px;"></i>
                                        </a>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </article>
                `;
            }).join('');

            return `
                <div class="d-flex flex-column gap-2">
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 px-1">
                        <div class="d-flex align-items-center gap-2">
                            <span class="fw-bold" style="font-size:13.5px;color:var(--le-on-surface);">Tuyến Hub ${escapeHtml(route.hubCode || '—')}</span>
                            <span class="le-sh-badge ${rMeta.cls}">${escapeHtml(rMeta.label)}</span>
                        </div>
                        <div class="small le-tabular" style="color:var(--le-muted);">
                            ${route.totalParcels || filteredStops.length} kiện · ${weightKg} kg · ~${distKm} km
                        </div>
                    </div>
                    ${stopCards}
                </div>
            `;
        }).join('');

        if (renderedCount === 0) {
            container.innerHTML = '<div class="le-sh-card p-5 text-center text-muted small">Không có điểm dừng nào khớp với bộ lọc hiện tại.</div>';
            return;
        }
        container.innerHTML = html;
    }

    function renderPickupsTab() {
        const container = document.getElementById('pickups-list-container');
        const filtered = state.pickups.filter((p) => matchesQuery([
            p.trackingCode,
            p.senderName,
            p.senderPhone,
            formatAddress(p.pickupAddress)
        ]));

        if (filtered.length === 0) {
            container.innerHTML = `
                <div class="le-sh-card p-5 text-center">
                    <div class="mx-auto mb-3 d-inline-grid" style="width:48px;height:48px;place-items:center;border-radius:12px;background:var(--le-surface-subtle);color:var(--le-muted);">
                        <i data-lucide="package-check" style="width:22px;height:22px;"></i>
                    </div>
                    <div class="fw-bold" style="font-size:16px;">Không có đơn cần lấy</div>
                    <p class="text-muted small mt-1 mb-0">Khi điều phối gán đơn lấy hàng mới, đơn sẽ hiển thị ngay tại đây.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = filtered.map((p) => {
            const isPending = p.currentStatus === 'PICKUP_ASSIGNED';
            const addr = formatAddress(p.pickupAddress);
            const telHref = buildTelHref(p.senderPhone);
            const mapsUrl = buildMapsUrl(p.pickupAddress);

            return `
                <article class="le-sh-stop-card ${isPending ? 'is-next' : 'is-done'}">
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                        <div class="d-flex flex-wrap align-items-center gap-2">
                            <span class="fw-bold le-tabular" style="font-size:15px;">${escapeHtml(p.trackingCode)}</span>
                            <span class="le-sh-badge ${isPending ? 'le-sh-badge-info' : 'le-sh-badge-success'}">
                                ${isPending ? 'Chờ lấy hàng' : 'Đã lấy hàng'}
                            </span>
                            <span class="le-sh-badge le-sh-badge-neutral">${escapeHtml(p.serviceTypeName || p.serviceTypeCode || 'STANDARD')}</span>
                        </div>
                        <span class="small le-tabular text-muted">${formatNumber(p.chargeableWeightGram || p.actualWeightGram)} g · Lấy ${p.pickupAttemptCount || 0}/3</span>
                    </div>

                    <div class="mt-2 fw-semibold" style="font-size:14px;">
                        Shop: ${escapeHtml(p.senderName || '—')}
                        <span class="fw-normal le-tabular" style="color:var(--le-ink-nav);">· ${escapeHtml(p.senderPhone || '')}</span>
                    </div>
                    <div class="mt-1 d-flex align-items-start gap-1" style="font-size:13px;color:var(--le-ink-nav);">
                        <i data-lucide="map-pin" style="width:14px;height:14px;flex-shrink:0;margin-top:3px;color:var(--le-muted);"></i>
                        <span>${escapeHtml(addr)}</span>
                    </div>

                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3 pt-2 border-top">
                        <div class="d-flex gap-2">
                            ${telHref
                                ? `<a href="${escapeHtml(telHref)}" class="le-sh-btn le-sh-btn-outline le-sh-btn-sm">
                                       <i data-lucide="phone" style="width:14px;height:14px;color:var(--le-success);"></i><span>Gọi Shop</span>
                                   </a>`
                                : ''}
                            <a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" class="le-sh-btn le-sh-btn-outline le-sh-btn-sm">
                                <i data-lucide="navigation-2" style="width:14px;height:14px;color:var(--le-info);"></i><span>Chỉ đường</span>
                            </a>
                        </div>

                        ${isPending
                            ? `<div class="d-flex flex-wrap gap-2">
                                   <button type="button" data-pickup-fail="${escapeHtml(p.id)}" data-code="${escapeHtml(p.trackingCode)}" class="le-sh-btn le-sh-btn-rose le-sh-btn-sm">
                                       Lấy thất bại
                                   </button>
                                   <button type="button" data-pickup-ok="${escapeHtml(p.id)}" data-code="${escapeHtml(p.trackingCode)}" class="le-sh-btn le-sh-btn-success le-sh-btn-sm">
                                       <i data-lucide="check-circle-2" style="width:15px;height:15px;"></i><span>Đã lấy hàng</span>
                                   </button>
                               </div>`
                            : '<span class="small fw-semibold" style="color:var(--le-success);">✓ Đã xác nhận lấy kiện</span>'}
                    </div>
                </article>
            `;
        }).join('');
    }

    function renderReturnsTab() {
        const container = document.getElementById('returns-list-container');
        const filtered = state.returns.filter((r) => matchesQuery([
            r.trackingCode,
            r.senderName,
            r.senderPhone,
            formatAddress(r.pickupAddress)
        ]));

        if (filtered.length === 0) {
            container.innerHTML = `
                <div class="le-sh-card p-5 text-center">
                    <div class="mx-auto mb-3 d-inline-grid" style="width:48px;height:48px;place-items:center;border-radius:12px;background:var(--le-surface-subtle);color:var(--le-muted);">
                        <i data-lucide="rotate-ccw" style="width:22px;height:22px;"></i>
                    </div>
                    <div class="fw-bold" style="font-size:16px;">Không có đơn trả hoàn</div>
                    <p class="text-muted small mt-1 mb-0">Các đơn hoàn đang gán bạn trả về Shop sẽ xuất hiện tại đây.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = filtered.map((r) => {
            const addr = formatAddress(r.pickupAddress);
            const telHref = buildTelHref(r.senderPhone);
            const mapsUrl = buildMapsUrl(r.pickupAddress);

            return `
                <article class="le-sh-stop-card is-next">
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                        <div class="d-flex flex-wrap align-items-center gap-2">
                            <span class="fw-bold le-tabular" style="font-size:15px;">${escapeHtml(r.trackingCode)}</span>
                            <span class="le-sh-badge le-sh-badge-warning">Đang trả hoàn Shop</span>
                        </div>
                        <span class="small le-tabular text-muted">Phí hoàn: ${formatVnd(r.returnFee)}</span>
                    </div>

                    <div class="mt-2 fw-semibold" style="font-size:14px;">
                        Trả về Shop: ${escapeHtml(r.senderName || '—')}
                        <span class="fw-normal le-tabular" style="color:var(--le-ink-nav);">· ${escapeHtml(r.senderPhone || '')}</span>
                    </div>
                    <div class="mt-1 d-flex align-items-start gap-1" style="font-size:13px;color:var(--le-ink-nav);">
                        <i data-lucide="map-pin" style="width:14px;height:14px;flex-shrink:0;margin-top:3px;color:var(--le-muted);"></i>
                        <span>${escapeHtml(addr)}</span>
                    </div>

                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3 pt-2 border-top">
                        <div class="d-flex gap-2">
                            ${telHref
                                ? `<a href="${escapeHtml(telHref)}" class="le-sh-btn le-sh-btn-outline le-sh-btn-sm">
                                       <i data-lucide="phone" style="width:14px;height:14px;color:var(--le-success);"></i><span>Gọi Shop</span>
                                   </a>`
                                : ''}
                            <a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" class="le-sh-btn le-sh-btn-outline le-sh-btn-sm">
                                <i data-lucide="navigation-2" style="width:14px;height:14px;color:var(--le-info);"></i><span>Chỉ đường</span>
                            </a>
                        </div>
                        <button type="button" data-return-complete="${escapeHtml(r.id)}" data-code="${escapeHtml(r.trackingCode)}"
                                class="le-sh-btn le-sh-btn-primary le-sh-btn-sm">
                            <i data-lucide="check-check" style="width:15px;height:15px;"></i><span>Xác nhận đã trả Shop</span>
                        </button>
                    </div>
                </article>
            `;
        }).join('');
    }

    function renderRouteMap() {
        if (typeof L === 'undefined') return;
        const container = document.getElementById('shipper-route-map');
        if (!container) return;

        if (!state.map) {
            state.map = L.map('shipper-route-map').setView([10.7769, 106.7009], 12);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19,
                attribution: '&copy; OpenStreetMap'
            }).addTo(state.map);
            state.mapLayer = L.layerGroup().addTo(state.map);
        }

        state.mapLayer.clearLayers();
        const bounds = [];

        state.routes.forEach((route) => {
            const latLngs = [];
            (route.stops || []).forEach((stop) => {
                const addr = stop.deliveryAddress;
                if (!addr || addr.lat == null || addr.lng == null) return;
                const pt = [Number(addr.lat), Number(addr.lng)];
                latLngs.push(pt);
                bounds.push(pt);

                const color = stop.stopStatus === 'DELIVERED'
                    ? '#15803D'
                    : (stop.stopStatus === 'FAILED' || stop.stopStatus === 'REFUSED')
                        ? '#D97706'
                        : '#DC2626';

                const icon = L.divIcon({
                    className: 'sh-map-pin',
                    html: `<div style="background:${color};color:#fff;width:28px;height:28px;line-height:24px;text-align:center;border-radius:50%;font-weight:800;font-size:12px;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);">${stop.stopSequence || ''}</div>`,
                    iconSize: [28, 28],
                    iconAnchor: [14, 14]
                });

                const popup = `
                    <div style="min-width:190px;font-family:Inter,sans-serif;font-size:12.5px;">
                        <div style="font-weight:700;">#${stop.stopSequence} · ${escapeHtml(stop.trackingCode)}</div>
                        <div style="margin-top:3px;">${escapeHtml(stop.receiverName || '')}</div>
                        <div style="color:#475569;margin-top:2px;">${escapeHtml(formatAddress(addr))}</div>
                        <div style="font-weight:700;color:#7F1D1D;margin-top:4px;">Thu: ${formatVnd(stop.expectedCodAmount)}</div>
                        <a href="/shipper/stops/${encodeURIComponent(stop.id)}" style="display:inline-block;margin-top:6px;color:#DC2626;font-weight:700;text-decoration:none;">Mở điểm dừng →</a>
                    </div>
                `;
                L.marker(pt, { icon }).bindPopup(popup).addTo(state.mapLayer);
            });

            if (latLngs.length >= 2) {
                L.polyline(latLngs, { color: '#DC2626', weight: 4, opacity: 0.8 }).addTo(state.mapLayer);
            }
        });

        const emptyHint = document.getElementById('map-empty-hint');
        if (bounds.length > 0) {
            emptyHint?.classList.add('d-none');
            state.map.fitBounds(bounds, { padding: [36, 36] });
        } else {
            emptyHint?.classList.remove('d-none');
        }
        setTimeout(() => state.map.invalidateSize(), 120);
    }

    function switchTab(tabKey) {
        state.activeTab = ['stops', 'pickups', 'returns', 'map'].includes(tabKey) ? tabKey : 'stops';
        document.querySelectorAll('#sh-task-tabs .le-sh-tab').forEach((btn) => {
            const active = btn.getAttribute('data-sh-tab') === state.activeTab;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        ['stops', 'pickups', 'returns', 'map'].forEach((k) => {
            document.getElementById('panel-' + k)?.classList.toggle('d-none', k !== state.activeTab);
        });
        if (state.activeTab === 'map') {
            renderRouteMap();
        }
        refreshIcons();
    }

    // Populate Pickup Fail Reasons Modal
    function initPickupFailReasons() {
        const box = document.getElementById('pf-reasons-list');
        if (!box) return;
        box.innerHTML = PICKUP_FAIL_REASONS.map((code, idx) => `
            <label class="le-sh-reason-card">
                <input type="radio" name="pf_reason" value="${code}" ${idx === 0 ? 'checked' : ''}>
                <span>${escapeHtml(FAILURE_REASON_LABELS[code] || code)}</span>
            </label>
        `).join('');
    }

    // Event Wiring
    document.getElementById('sh-task-tabs')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-sh-tab]');
        if (btn) switchTab(btn.getAttribute('data-sh-tab'));
    });

    document.getElementById('stop-filter-pills')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-stop-filter]');
        if (!btn) return;
        state.stopFilter = btn.getAttribute('data-stop-filter') || 'all';
        document.querySelectorAll('#stop-filter-pills [data-stop-filter]').forEach((b) => {
            const active = b === btn;
            b.className = `le-sh-btn le-sh-btn-sm ${active ? 'le-sh-btn-dark' : 'le-sh-btn-outline'}`;
        });
        renderStopsTab();
        refreshIcons();
    });

    searchInput?.addEventListener('input', () => {
        state.query = searchInput.value;
        renderStopsTab();
        renderPickupsTab();
        renderReturnsTab();
        refreshIcons();
    });

    dateInput?.addEventListener('change', () => {
        state.date = dateInput.value || formatTodayIso();
        loadAllTasks();
    });

    document.getElementById('btn-sh-refresh')?.addEventListener('click', loadAllTasks);

    // Pickup Success / Pickup Fail / Complete Return clicks
    document.addEventListener('click', async (e) => {
        const okBtn = e.target.closest('[data-pickup-ok]');
        if (okBtn) {
            const id = okBtn.getAttribute('data-pickup-ok');
            const code = okBtn.getAttribute('data-code');
            okBtn.disabled = true;
            try {
                const gps = await getCurrentGps(2200);
                const resp = await window.apiFetch('/api/shipper/shipments/' + encodeURIComponent(id) + '/pickup', {
                    method: 'POST',
                    body: { success: true, note: 'Shipper xác nhận đã lấy hàng tại Shop', lat: gps.lat, lng: gps.lng }
                });
                if (!resp.ok) throw new Error(await extractError(resp, 'Không thể xác nhận lấy hàng.'));
                showToast(`Đã xác nhận lấy đơn ${code}.`);
                await loadAllTasks();
            } catch (err) {
                showToast(err.message || 'Lỗi xác nhận lấy hàng.', 'error');
                okBtn.disabled = false;
            }
            return;
        }

        const failBtn = e.target.closest('[data-pickup-fail]');
        if (failBtn) {
            document.getElementById('pf-shipment-id').value = failBtn.getAttribute('data-pickup-fail');
            document.getElementById('pf-code').textContent = failBtn.getAttribute('data-code');
            document.getElementById('pf-note').value = '';
            bootstrap.Modal.getOrCreateInstance(document.getElementById('pickupFailModal')).show();
            return;
        }

        const retBtn = e.target.closest('[data-return-complete]');
        if (retBtn) {
            document.getElementById('cr-shipment-id').value = retBtn.getAttribute('data-return-complete');
            document.getElementById('cr-code').textContent = retBtn.getAttribute('data-code');
            document.getElementById('cr-note').value = '';
            bootstrap.Modal.getOrCreateInstance(document.getElementById('completeReturnModal')).show();
        }
    });

    document.getElementById('pickup-fail-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = document.getElementById('pf-shipment-id').value;
        const reasonEl = document.querySelector('input[name="pf_reason"]:checked');
        const reasonCode = reasonEl ? reasonEl.value : 'OTHER';
        const note = document.getElementById('pf-note').value.trim() || null;
        const btn = document.getElementById('pf-submit-btn');
        btn.disabled = true;
        try {
            const gps = await getCurrentGps(2200);
            const resp = await window.apiFetch('/api/shipper/shipments/' + encodeURIComponent(id) + '/pickup', {
                method: 'POST',
                body: { success: false, reasonCode, note, lat: gps.lat, lng: gps.lng }
            });
            if (!resp.ok) throw new Error(await extractError(resp, 'Không thể ghi nhận lấy hàng thất bại.'));
            bootstrap.Modal.getOrCreateInstance(document.getElementById('pickupFailModal')).hide();
            showToast('Đã ghi nhận kết quả lấy hàng thất bại.');
            await loadAllTasks();
        } catch (err) {
            showToast(err.message || 'Lỗi gửi báo cáo lấy thất bại.', 'error');
        } finally {
            btn.disabled = false;
        }
    });

    document.getElementById('complete-return-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = document.getElementById('cr-shipment-id').value;
        const note = document.getElementById('cr-note').value.trim() || 'Đã bàn giao lại hàng hoàn cho Shop';
        const btn = document.getElementById('cr-submit-btn');
        btn.disabled = true;
        try {
            const gps = await getCurrentGps(2200);
            const resp = await window.apiFetch('/api/shipper/shipments/' + encodeURIComponent(id) + '/return-complete', {
                method: 'POST',
                body: { note, lat: gps.lat, lng: gps.lng }
            });
            if (!resp.ok) throw new Error(await extractError(resp, 'Không thể xác nhận hoàn tất trả hàng.'));
            bootstrap.Modal.getOrCreateInstance(document.getElementById('completeReturnModal')).hide();
            showToast('Đã xác nhận trả hàng hoàn về Shop thành công.');
            await loadAllTasks();
        } catch (err) {
            showToast(err.message || 'Lỗi xác nhận trả hoàn.', 'error');
        } finally {
            btn.disabled = false;
        }
    });

    document.addEventListener('DOMContentLoaded', () => {
        dateInput.value = state.date;
        initPickupFailReasons();
        const urlTab = new URLSearchParams(window.location.search).get('tab');
        if (urlTab) switchTab(urlTab);
        loadAllTasks();
    });
})();

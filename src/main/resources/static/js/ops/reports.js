(function (global) {
    'use strict';

    const TERMINAL_FAILED = new Set([
        'DELIVERY_FAILED', 'REFUSED', 'ON_HOLD_FOR_RETURN',
        'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'RETURNED', 'CANCELLED'
    ]);

    const state = {
        shipments: [],
        hubs: [],
        serviceTypes: [],
        analytics: null,
        activeRange: '30d',
        activeTab: 'panel-sla'
    };

    function setText(id, val) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    async function safeJson(url) {
        try {
            const res = await global.apiFetch(url, { method: 'GET' });
            if (!res || !res.ok) return null;
            return await res.json();
        } catch (_) {
            return null;
        }
    }

    function formatPct(num) {
        return Number(num || 0).toFixed(1).replace('.', ',') + '%';
    }

    function formatIsoDate(d) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return y + '-' + m + '-' + day;
    }

    function applyPresetDates(range) {
        const fromInput = document.getElementById('rep-from-date');
        const toInput = document.getElementById('rep-to-date');
        if (!fromInput || !toInput) return;

        if (range === 'all') {
            fromInput.value = '';
            toInput.value = '';
            return;
        }
        const now = new Date();
        const days = range === '7d' ? 7 : (range === '90d' ? 90 : 30);
        const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
        fromInput.value = formatIsoDate(start);
        toInput.value = formatIsoDate(now);
    }

    function getFilteredShipments() {
        const svcCode = document.getElementById('rep-service-filter').value;
        if (!svcCode) return state.shipments;
        return state.shipments.filter(function (s) {
            return s.serviceTypeCode === svcCode;
        });
    }

    function populateServiceFilter() {
        const sel = document.getElementById('rep-service-filter');
        if (!sel) return;
        const prev = sel.value;
        const esc = global.opsCommon.escapeHtml;
        sel.innerHTML = '<option value="">Tất cả gói dịch vụ</option>' + state.serviceTypes.map(function (st) {
            return '<option value="' + esc(st.code) + '">' + esc(st.name) + ' (' + esc(st.code) + ')</option>';
        }).join('');
        if (prev) sel.value = prev;
    }

    function renderSummaryAndKpis(items) {
        const c = global.opsCommon;
        let total = items.length;
        let activeTotal = 0;
        let delivered = 0;
        let failedOrReturn = 0;
        let inProgress = 0;
        let exceptions = 0;
        let revenue = 0;
        let baseFee = 0;
        let insFee = 0;
        let returnFee = 0;
        let totalCod = 0;
        let deliveredCod = 0;
        let totalWeight = 0;
        let durHoursSum = 0;
        let durCount = 0;
        let senderPays = 0;
        let receiverPays = 0;

        items.forEach(function (s) {
            const st = s.currentStatus;
            if (st === 'DELIVERED') {
                delivered++;
                deliveredCod += Number(s.codAmount || 0);
            } else if (TERMINAL_FAILED.has(st)) {
                failedOrReturn++;
            } else {
                inProgress++;
            }

            if ((s.attemptCount && s.attemptCount > 1) || (s.rescueCount && s.rescueCount > 0) || (s.pickupAttemptCount && s.pickupAttemptCount > 1)) {
                exceptions++;
            }

            if (st !== 'CANCELLED') {
                activeTotal++;
                revenue += Number(s.shippingFee || 0);
                baseFee += Number(s.baseFee || 0);
                insFee += Number(s.insuranceFee || 0);
                totalCod += Number(s.codAmount || 0);
            }
            if (st === 'RETURNED') {
                const rf = Number(s.returnFee || 0);
                returnFee += rf;
                revenue += rf;
            }
            totalWeight += Number(s.chargeableWeightGram || s.actualWeightGram || 0);

            if (s.feePayer === 'RECEIVER') receiverPays++;
            else senderPays++;

            if (st === 'DELIVERED' && s.createdAt && s.deliveredAt) {
                const h = (new Date(s.deliveredAt).getTime() - new Date(s.createdAt).getTime()) / 3600000;
                if (h >= 0 && h < 720) {
                    durHoursSum += h;
                    durCount++;
                }
            }
        });

        const finished = delivered + failedOrReturn;
        const successRate = finished > 0 ? (delivered / finished) * 100 : 0;
        const returnRate = activeTotal > 0 ? (failedOrReturn / activeTotal) * 100 : 0;
        const avgFee = activeTotal > 0 ? Math.round(revenue / activeTotal) : 0;
        const avgWeight = total > 0 ? Math.round(totalWeight / total) : 0;
        const avgHours = durCount > 0 ? (durHoursSum / durCount).toFixed(1).replace('.', ',') + ' giờ' : '—';

        const svcFilter = document.getElementById('rep-service-filter')?.value || '';
        const kpi = (!svcFilter && state.analytics && state.analytics.kpi) ? state.analytics.kpi : null;
        const displayRevenue = kpi ? Number(kpi.totalShippingRevenue || 0) : revenue;

        setText('rep-strip-success', formatPct(successRate));
        setText('rep-strip-avg-hours', (kpi && Number(kpi.avgDeliveryHours || 0) > 0)
            ? Number(kpi.avgDeliveryHours).toFixed(1).replace('.', ',') + ' giờ'
            : avgHours);
        setText('rep-strip-return-rate', formatPct(kpi ? kpi.returnRate : returnRate));
        setText('rep-strip-avg-fee', c.formatVnd(kpi && Number(kpi.avgCostPerOrder || 0) > 0 ? kpi.avgCostPerOrder : avgFee));
        setText('rep-strip-first-attempt', kpi ? formatPct(kpi.firstAttemptSuccessRate) : formatPct(successRate));
        if (kpi && Number(kpi.optimizationBatchCount || 0) > 0) {
            setText('rep-strip-vrptw',
                kpi.optimizationBatchCount + ' lô · tiết kiệm '
                + Number(kpi.distanceSavedKm || 0).toFixed(1).replace('.', ',') + ' km ('
                + Number(kpi.distanceSavedPercent || 0).toFixed(1).replace('.', ',') + '%)');
        } else {
            setText('rep-strip-vrptw', kpi ? 'Chưa có lô tối ưu' : 'Theo gói đã lọc');
        }

        const rangeLabels = { '7d': '7 ngày', '30d': '30 ngày', '90d': '90 ngày', all: 'Toàn thời gian', custom: 'Tùy chọn' };
        setText('rep-kpi-range-badge', rangeLabels[state.activeRange] || 'Báo cáo');
        setText('rep-kpi-total', c.formatNumber(total));
        setText('rep-kpi-total-sub', 'Đã giao: ' + c.formatNumber(delivered) + ' · Đang xử lý: ' + c.formatNumber(inProgress));
        setText('rep-kpi-revenue', c.formatVnd(displayRevenue));
        setText('rep-kpi-ins-sub', 'Bảo hiểm / khai giá: ' + c.formatVnd(insFee));
        setText('rep-kpi-cod', c.formatVnd(totalCod));
        setText('rep-kpi-cod-sub', 'COD đã giao thành công: ' + c.formatVnd(deliveredCod));
        setText('rep-kpi-exceptions', c.formatNumber(exceptions));
        setText('rep-kpi-weight-sub', 'KL quy đổi TB: ' + c.formatNumber(avgWeight) + ' g');

        setText('rep-fin-base', c.formatVnd(baseFee));
        setText('rep-fin-ins', c.formatVnd(insFee));
        setText('rep-fin-return', c.formatVnd(returnFee));
        const senderPct = total > 0 ? Math.round((senderPays / total) * 100) : 0;
        const recvPct = total > 0 ? (100 - senderPct) : 0;
        setText('rep-fin-payer', senderPct + '% Shop / ' + recvPct + '% Nhận');
    }

    function renderDailyTrendChart(items) {
        const container = document.getElementById('chart-rep-trend');
        if (!container) return;

        const dayMap = {};
        items.forEach(function (s) {
            if (!s.createdAt) return;
            const d = new Date(s.createdAt);
            if (isNaN(d.getTime())) return;
            const key = formatIsoDate(d);
            if (!dayMap[key]) {
                dayMap[key] = {
                    key: key,
                    label: String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'),
                    created: 0,
                    delivered: 0
                };
            }
            dayMap[key].created++;
            if (s.currentStatus === 'DELIVERED') dayMap[key].delivered++;
        });

        const buckets = Object.values(dayMap)
            .sort(function (a, b) { return a.key.localeCompare(b.key); })
            .slice(-10);

        if (buckets.length === 0) {
            container.innerHTML = '<div class="text-center py-5 text-muted small">Chưa có dữ liệu vận đơn trong khoảng thời gian đã chọn.</div>';
            return;
        }

        const maxVal = Math.max.apply(null, buckets.map(function (b) { return b.created; }).concat([1]));
        const left = 30;
        const right = 540;
        const baseY = 152;
        const maxH = 122;
        const slotW = (right - left) / buckets.length;
        const barW = Math.min(20, Math.max(10, Math.floor(slotW * 0.34)));

        const barsSvg = buckets.map(function (b, idx) {
            const centerX = left + slotW * idx + slotW / 2;
            const h1 = b.created > 0 ? Math.max(8, Math.round((b.created / maxVal) * maxH)) : 3;
            const h2 = b.delivered > 0 ? Math.max(8, Math.round((b.delivered / maxVal) * maxH)) : 0;
            const x1 = (centerX - barW - 1.5).toFixed(1);
            const x2 = (centerX + 1.5).toFixed(1);

            return '<g class="le-svg-bar">' +
                '<title>' + b.label + ': ' + b.created + ' tạo mới, ' + b.delivered + ' đã giao</title>' +
                '<rect x="' + x1 + '" y="' + (baseY - h1) + '" width="' + barW + '" height="' + h1 + '" rx="4" fill="#DC2626"></rect>' +
                (h2 > 0 ? '<rect x="' + x2 + '" y="' + (baseY - h2) + '" width="' + barW + '" height="' + h2 + '" rx="4" fill="#15803D"></rect>' : '') +
                '<text x="' + centerX.toFixed(1) + '" y="172" text-anchor="middle" fill="#64748B" font-size="11" font-family="Inter, sans-serif">' + b.label + '</text>' +
            '</g>';
        }).join('');

        container.innerHTML =
            '<svg viewBox="0 0 560 185" class="le-svg-chart" style="height:192px;" role="img" aria-label="Biểu đồ xu hướng sản lượng theo ngày">' +
                '<line x1="30" y1="30" x2="540" y2="30" stroke="#E2E8F0" stroke-dasharray="3 3"></line>' +
                '<line x1="30" y1="91" x2="540" y2="91" stroke="#E2E8F0" stroke-dasharray="3 3"></line>' +
                '<line x1="30" y1="152" x2="540" y2="152" stroke="#CBD5E1"></line>' +
                barsSvg +
            '</svg>';
    }

    function renderServiceBreakdown(items) {
        const container = document.getElementById('rep-service-breakdown');
        if (!container) return;

        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const map = {};

        state.serviceTypes.forEach(function (st) {
            map[st.code] = {
                code: st.code,
                name: st.name,
                slaHours: st.slaHours || 48,
                count: 0,
                delivered: 0,
                slaMet: 0,
                revenue: 0
            };
        });

        items.forEach(function (s) {
            const code = s.serviceTypeCode || 'STANDARD';
            if (!map[code]) {
                map[code] = { code: code, name: s.serviceTypeName || code, slaHours: 48, count: 0, delivered: 0, slaMet: 0, revenue: 0 };
            }
            const bucket = map[code];
            bucket.count++;
            if (s.currentStatus !== 'CANCELLED') {
                bucket.revenue += Number(s.shippingFee || 0);
            }
            if (s.currentStatus === 'RETURNED') {
                bucket.revenue += Number(s.returnFee || 0);
            }
            if (s.currentStatus === 'DELIVERED') {
                bucket.delivered++;
                if (s.createdAt && s.deliveredAt) {
                    const h = (new Date(s.deliveredAt).getTime() - new Date(s.createdAt).getTime()) / 3600000;
                    if (h <= bucket.slaHours) bucket.slaMet++;
                } else {
                    bucket.slaMet++;
                }
            }
        });

        const rows = Object.values(map);
        if (rows.length === 0) {
            container.innerHTML = '<div class="text-muted small text-center py-4">Chưa có dữ liệu gói dịch vụ.</div>';
            return;
        }

        container.innerHTML = rows.map(function (r) {
            const slaPct = r.delivered > 0 ? Math.round((r.slaMet / r.delivered) * 100) : 0;
            return '<div class="le-metric-box p-3">' +
                '<div class="d-flex justify-content-between align-items-center mb-1">' +
                    '<div>' +
                        '<span class="fw-bold" style="font-size:14px;">' + esc(r.name) + '</span> ' +
                        '<span class="le-pill le-pill-neutral font-monospace">' + esc(r.code) + '</span>' +
                    '</div>' +
                    '<span class="small fw-semibold le-tabular">' + c.formatNumber(r.count) + ' đơn</span>' +
                '</div>' +
                '<div class="d-flex justify-content-between small text-muted mb-2">' +
                    '<span>Doanh thu: <strong style="color:var(--le-on-surface);">' + c.formatVnd(r.revenue) + '</strong></span>' +
                    '<span>Đạt SLA (&le;' + r.slaHours + 'h): <strong style="color:var(--le-on-success-container);">' + (r.delivered > 0 ? slaPct + '%' : '—') + '</strong></span>' +
                '</div>' +
                '<div class="le-progress" style="height:7px;">' +
                    '<div class="le-progress-bar" style="width:' + slaPct + '%;"></div>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    function renderStatusDistribution(items) {
        const container = document.getElementById('rep-status-distribution');
        if (!container) return;

        const c = global.opsCommon;
        const counts = {};
        Object.keys(c.STATUS_MAP).forEach(function (k) { counts[k] = 0; });
        items.forEach(function (s) {
            const st = s.currentStatus;
            counts[st] = (counts[st] || 0) + 1;
        });

        const total = Math.max(1, items.length);
        const entries = Object.keys(counts)
            .map(function (k) { return { status: k, count: counts[k] }; })
            .sort(function (a, b) { return b.count - a.count; });

        container.innerHTML = entries.map(function (e) {
            const pct = Math.round((e.count / total) * 100);
            return '<div class="col-12 col-md-6 col-xl-4">' +
                '<div class="le-ops-list-item flex-column align-items-stretch gap-1">' +
                    '<div class="d-flex justify-content-between align-items-center">' +
                        c.renderStatusBadge(e.status) +
                        '<span class="small fw-bold le-tabular">' + c.formatNumber(e.count) + ' <span class="text-muted fw-normal">(' + pct + '%)</span></span>' +
                    '</div>' +
                    '<div class="le-progress" style="height:6px;">' +
                        '<div class="le-progress-bar" style="width:' + pct + '%;"></div>' +
                    '</div>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    function renderHubPerformanceTable(items) {
        const tbody = document.getElementById('rep-hub-table-body');
        if (!tbody) return;

        setText('tab-hub-perf-count', String(state.hubs.length));
        setText('rep-hub-summary-label', state.hubs.length + ' Hub đang theo dõi');

        if (state.hubs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted">Chưa có dữ liệu Hub.</td></tr>';
            return;
        }

        const stats = {};
        state.hubs.forEach(function (h) {
            stats[h.id] = {
                hub: h,
                originCount: 0,
                destCount: 0,
                backlog: 0,
                delivered: 0,
                finished: 0,
                revenue: 0,
                cod: 0
            };
        });

        items.forEach(function (s) {
            const st = s.currentStatus;
            const isDel = st === 'DELIVERED';
            const isFail = TERMINAL_FAILED.has(st);

            if (s.originHubId && stats[s.originHubId]) {
                const o = stats[s.originHubId];
                o.originCount++;
                if (st !== 'CANCELLED') {
                    o.revenue += Number(s.shippingFee || 0);
                    o.cod += Number(s.codAmount || 0);
                }
                if (st === 'RETURNED') {
                    o.revenue += Number(s.returnFee || 0);
                }
            }
            if (s.destHubId && stats[s.destHubId]) {
                const d = stats[s.destHubId];
                d.destCount++;
                if (isDel) { d.delivered++; d.finished++; }
                else if (isFail) { d.finished++; }
            }
            const curId = s.currentHubId || s.originHubId;
            if (curId && stats[curId] && !isDel && !isFail) {
                stats[curId].backlog++;
            }
        });

        const ranked = Object.values(stats).sort(function (a, b) {
            return (b.originCount + b.destCount) - (a.originCount + a.destCount);
        });

        const c = global.opsCommon;
        const esc = c.escapeHtml;

        tbody.innerHTML = ranked.map(function (r) {
            const rate = r.finished > 0 ? Math.round((r.delivered / r.finished) * 100) : 0;
            return '<tr>' +
                '<td>' +
                    '<div class="fw-semibold">' + esc(r.hub.name) + '</div>' +
                    '<div class="small text-muted font-monospace">' + esc(r.hub.code) + '</div>' +
                '</td>' +
                '<td><span class="le-badge le-badge-neutral">' + esc(r.hub.level || 'HUB') + '</span></td>' +
                '<td class="text-end le-tabular fw-semibold">' + c.formatNumber(r.originCount) + '</td>' +
                '<td class="text-end le-tabular">' + c.formatNumber(r.destCount) + '</td>' +
                '<td class="text-end le-tabular">' +
                    (r.backlog > 0 ? '<span class="le-pill le-pill-rose">' + c.formatNumber(r.backlog) + '</span>' : '<span class="text-muted">0</span>') +
                '</td>' +
                '<td>' +
                    '<div class="d-flex justify-content-between small mb-1">' +
                        '<span class="le-tabular fw-semibold">' + (r.finished > 0 ? rate + '%' : '—') + '</span>' +
                        '<span class="text-muted le-tabular">' + r.delivered + '/' + r.finished + '</span>' +
                    '</div>' +
                    '<div class="le-progress" style="height:6px;"><div class="le-progress-bar" style="width:' + rate + '%;"></div></div>' +
                '</td>' +
                '<td class="text-end le-tabular fw-semibold">' + c.formatVnd(r.revenue) + '</td>' +
                '<td class="text-end le-tabular">' + c.formatVnd(r.cod) + '</td>' +
            '</tr>';
        }).join('');
    }

    function renderTopRoutesTable(items) {
        const tbody = document.getElementById('rep-routes-table-body');
        if (!tbody) return;

        const routeMap = {};
        items.forEach(function (s) {
            const fromProv = (s.pickupAddress && s.pickupAddress.provinceName) || s.originHubName || 'Chưa rõ';
            const toProv = (s.deliveryAddress && s.deliveryAddress.provinceName) || s.destHubName || 'Chưa rõ';
            const key = fromProv + ' → ' + toProv;
            if (!routeMap[key]) {
                routeMap[key] = { route: key, count: 0, delivered: 0, weightSum: 0, revenue: 0, cod: 0 };
            }
            const r = routeMap[key];
            r.count++;
            if (s.currentStatus === 'DELIVERED') r.delivered++;
            r.weightSum += Number(s.chargeableWeightGram || s.actualWeightGram || 0);
            if (s.currentStatus !== 'CANCELLED') {
                r.revenue += Number(s.shippingFee || 0);
                r.cod += Number(s.codAmount || 0);
            }
            if (s.currentStatus === 'RETURNED') {
                r.revenue += Number(s.returnFee || 0);
            }
        });

        const top = Object.values(routeMap).sort(function (a, b) {
            return b.count - a.count || b.revenue - a.revenue;
        }).slice(0, 12);

        if (top.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted">Chưa có dữ liệu tuyến vận chuyển trong kỳ này.</td></tr>';
            return;
        }

        const c = global.opsCommon;
        const esc = c.escapeHtml;
        tbody.innerHTML = top.map(function (r, idx) {
            const avgW = r.count > 0 ? Math.round(r.weightSum / r.count) : 0;
            const rate = r.count > 0 ? Math.round((r.delivered / r.count) * 100) : 0;
            return '<tr>' +
                '<td class="le-tabular fw-bold text-muted">' + (idx + 1) + '</td>' +
                '<td class="fw-semibold">' + esc(r.route) + '</td>' +
                '<td class="text-end le-tabular fw-bold">' + c.formatNumber(r.count) + '</td>' +
                '<td class="text-end le-tabular"><span class="le-pill le-pill-success">' + r.delivered + ' (' + rate + '%)</span></td>' +
                '<td class="text-end le-tabular">' + c.formatNumber(avgW) + ' g</td>' +
                '<td class="text-end le-tabular fw-semibold">' + c.formatVnd(r.revenue) + '</td>' +
                '<td class="text-end le-tabular">' + c.formatVnd(r.cod) + '</td>' +
            '</tr>';
        }).join('');
    }

    function renderAllReports() {
        const items = getFilteredShipments();
        renderSummaryAndKpis(items);
        renderDailyTrendChart(items);
        renderServiceBreakdown(items);
        renderStatusDistribution(items);
        renderHubPerformanceTable(items);
        renderTopRoutesTable(items);
    }

    function formatVnDateFromIso(isoDate) {
        if (!isoDate) return '';
        const parts = String(isoDate).split('-');
        if (parts.length !== 3) return isoDate;
        return parts[2] + '/' + parts[1] + '/' + parts[0];
    }

    function buildReportPrintChartSvg(items) {
        const dayMap = {};
        items.forEach(function (s) {
            if (!s.createdAt) return;
            const d = new Date(s.createdAt);
            if (isNaN(d.getTime())) return;
            const key = formatIsoDate(d);
            if (!dayMap[key]) {
                dayMap[key] = {
                    key: key,
                    label: String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'),
                    created: 0,
                    delivered: 0
                };
            }
            dayMap[key].created++;
            if (s.currentStatus === 'DELIVERED') dayMap[key].delivered++;
        });

        const buckets = Object.values(dayMap)
            .sort(function (a, b) { return a.key.localeCompare(b.key); })
            .slice(-10);

        if (buckets.length === 0) {
            return '<div style="text-align:center;padding:28px 0;color:#64748B;font-size:9.5px;">Chưa có dữ liệu vận đơn trong kỳ báo cáo.</div>';
        }

        const maxVal = Math.max.apply(null, buckets.map(function (b) { return b.created; }).concat([1]));
        const left = 26;
        const right = 398;
        const topY = 16;
        const baseY = 98;
        const maxH = baseY - topY;
        const slotW = (right - left) / buckets.length;
        const barW = Math.min(18, Math.max(8, Math.floor(slotW * 0.28)));
        const midVal = Math.ceil(maxVal / 2);

        const barsSvg = buckets.map(function (b, idx) {
            const cx = left + slotW * idx + slotW / 2;
            const h1 = b.created > 0 ? Math.max(6, Math.round((b.created / maxVal) * maxH)) : 0;
            const h2 = b.delivered > 0 ? Math.max(6, Math.round((b.delivered / maxVal) * maxH)) : 0;
            const x1 = (cx - barW - 1.5).toFixed(1);
            const x2 = (cx + 1.5).toFixed(1);
            return '<g>' +
                (h1 > 0 ? '<rect x="' + x1 + '" y="' + (baseY - h1) + '" width="' + barW + '" height="' + h1 + '" rx="2" fill="#DC2626"></rect>' +
                    '<text x="' + (cx - barW / 2 - 1.5).toFixed(1) + '" y="' + (baseY - h1 - 3) + '" text-anchor="middle" fill="#991B1B" font-size="8" font-weight="700">' + b.created + '</text>' : '') +
                (h2 > 0 ? '<rect x="' + x2 + '" y="' + (baseY - h2) + '" width="' + barW + '" height="' + h2 + '" rx="2" fill="#15803D"></rect>' +
                    '<text x="' + (cx + barW / 2 + 1.5).toFixed(1) + '" y="' + (baseY - h2 - 3) + '" text-anchor="middle" fill="#166534" font-size="8" font-weight="700">' + b.delivered + '</text>' : '') +
                '<text x="' + cx.toFixed(1) + '" y="111" text-anchor="middle" fill="#475569" font-size="8.5" font-weight="600">' + b.label + '</text>' +
            '</g>';
        }).join('');

        return '<svg viewBox="0 0 412 118" style="width:100%;height:auto;display:block;" role="img" aria-label="Biểu đồ sản lượng theo ngày">' +
            '<line x1="' + left + '" y1="' + topY + '" x2="' + right + '" y2="' + topY + '" stroke="#E2E8F0" stroke-dasharray="2 2"></line>' +
            '<text x="' + (left - 5) + '" y="' + (topY + 3) + '" text-anchor="end" fill="#64748B" font-size="7.5">' + maxVal + '</text>' +
            '<line x1="' + left + '" y1="' + ((topY + baseY) / 2) + '" x2="' + right + '" y2="' + ((topY + baseY) / 2) + '" stroke="#E2E8F0" stroke-dasharray="2 2"></line>' +
            '<text x="' + (left - 5) + '" y="' + (((topY + baseY) / 2) + 3) + '" text-anchor="end" fill="#64748B" font-size="7.5">' + midVal + '</text>' +
            '<line x1="' + left + '" y1="' + baseY + '" x2="' + right + '" y2="' + baseY + '" stroke="#94A3B8" stroke-width="1"></line>' +
            '<text x="' + (left - 5) + '" y="' + (baseY + 3) + '" text-anchor="end" fill="#64748B" font-size="7.5">0</text>' +
            barsSvg +
        '</svg>';
    }

    function buildReportPrintHtml(items) {
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        const mainEl = document.getElementById('main-content');
        const printedBy = mainEl ? (mainEl.getAttribute('data-printed-by') || 'Quản trị viên') : 'Quản trị viên';
        const scopeLabel = mainEl ? (mainEl.getAttribute('data-scope-label') || 'Toàn hệ thống') : 'Toàn hệ thống';
        const fromVal = document.getElementById('rep-from-date')?.value || '';
        const toVal = document.getElementById('rep-to-date')?.value || '';
        const svcSel = document.getElementById('rep-service-filter');
        const svcCode = svcSel?.value || '';
        const svcLabel = (svcCode && svcSel?.options?.[svcSel.selectedIndex])
            ? svcSel.options[svcSel.selectedIndex].text
            : 'Tất cả gói dịch vụ';
        const rangeLabels = { '7d': '7 ngày gần nhất', '30d': '30 ngày gần nhất', '90d': '90 ngày gần nhất', all: 'Toàn thời gian', custom: 'Tùy chọn' };
        const periodText = (fromVal || toVal)
            ? ('Từ ' + (fromVal ? formatVnDateFromIso(fromVal) : 'đầu kỳ') + ' đến ' + (toVal ? formatVnDateFromIso(toVal) : 'hiện tại'))
            : 'Toàn thời gian ghi nhận';
        const printedAt = c.formatDateTime(new Date().toISOString());

        // Aggregate core KPIs
        let total = items.length;
        let activeTotal = 0;
        let delivered = 0;
        let failedOrReturn = 0;
        let inProgress = 0;
        let exceptions = 0;
        let revenue = 0;
        let baseFee = 0;
        let insFee = 0;
        let returnFee = 0;
        let totalCod = 0;
        let deliveredCod = 0;
        let totalWeight = 0;
        let durHoursSum = 0;
        let durCount = 0;
        let senderPays = 0;
        let receiverPays = 0;

        items.forEach(function (s) {
            const st = s.currentStatus;
            if (st === 'DELIVERED') {
                delivered++;
                deliveredCod += Number(s.codAmount || 0);
            } else if (TERMINAL_FAILED.has(st)) {
                failedOrReturn++;
            } else {
                inProgress++;
            }
            if ((s.attemptCount && s.attemptCount > 1) || (s.rescueCount && s.rescueCount > 0) || (s.pickupAttemptCount && s.pickupAttemptCount > 1)) {
                exceptions++;
            }
            if (st !== 'CANCELLED') {
                activeTotal++;
                revenue += Number(s.shippingFee || 0);
                baseFee += Number(s.baseFee || 0);
                insFee += Number(s.insuranceFee || 0);
                totalCod += Number(s.codAmount || 0);
            }
            if (st === 'RETURNED') {
                const rf = Number(s.returnFee || 0);
                returnFee += rf;
                revenue += rf;
            }
            totalWeight += Number(s.chargeableWeightGram || s.actualWeightGram || 0);
            if (s.feePayer === 'RECEIVER') receiverPays++;
            else senderPays++;
            if (st === 'DELIVERED' && s.createdAt && s.deliveredAt) {
                const h = (new Date(s.deliveredAt).getTime() - new Date(s.createdAt).getTime()) / 3600000;
                if (h >= 0 && h < 720) { durHoursSum += h; durCount++; }
            }
        });

        const finished = delivered + failedOrReturn;
        const successRate = finished > 0 ? (delivered / finished) * 100 : 0;
        const returnRate = activeTotal > 0 ? (failedOrReturn / activeTotal) * 100 : 0;
        const avgFee = activeTotal > 0 ? Math.round(revenue / activeTotal) : 0;
        const avgWeight = total > 0 ? Math.round(totalWeight / total) : 0;
        const avgHoursFallback = durCount > 0 ? (durHoursSum / durCount).toFixed(1).replace('.', ',') + ' giờ' : '—';
        const kpi = (!svcCode && state.analytics && state.analytics.kpi) ? state.analytics.kpi : null;
        const displayRevenue = kpi ? Number(kpi.totalShippingRevenue || 0) : revenue;
        const displayAvgHours = (kpi && Number(kpi.avgDeliveryHours || 0) > 0)
            ? Number(kpi.avgDeliveryHours).toFixed(1).replace('.', ',') + ' giờ'
            : avgHoursFallback;
        const displayReturnRate = formatPct(kpi ? kpi.returnRate : returnRate);
        const displayAvgFee = c.formatVnd(kpi && Number(kpi.avgCostPerOrder || 0) > 0 ? kpi.avgCostPerOrder : avgFee);
        const displayFirstAttempt = kpi ? formatPct(kpi.firstAttemptSuccessRate) : formatPct(successRate);
        const vrptwText = (kpi && Number(kpi.optimizationBatchCount || 0) > 0)
            ? (kpi.optimizationBatchCount + ' lô tối ưu · tiết kiệm '
                + Number(kpi.distanceSavedKm || 0).toFixed(1).replace('.', ',') + ' km ('
                + Number(kpi.distanceSavedPercent || 0).toFixed(1).replace('.', ',') + '%)')
            : (kpi ? 'Chưa có lô tối ưu trong kỳ' : 'Lọc theo gói dịch vụ');
        const senderPct = total > 0 ? Math.round((senderPays / total) * 100) : 0;
        const recvPct = total > 0 ? (100 - senderPct) : 0;

        // Service type breakdown
        const svcMap = {};
        state.serviceTypes.forEach(function (st) {
            svcMap[st.code] = { code: st.code, name: st.name, slaHours: st.slaHours || 48, count: 0, delivered: 0, slaMet: 0, revenue: 0 };
        });
        items.forEach(function (s) {
            const code = s.serviceTypeCode || 'STANDARD';
            if (!svcMap[code]) {
                svcMap[code] = { code: code, name: s.serviceTypeName || code, slaHours: 48, count: 0, delivered: 0, slaMet: 0, revenue: 0 };
            }
            const b = svcMap[code];
            b.count++;
            if (s.currentStatus !== 'CANCELLED') b.revenue += Number(s.shippingFee || 0);
            if (s.currentStatus === 'RETURNED') b.revenue += Number(s.returnFee || 0);
            if (s.currentStatus === 'DELIVERED') {
                b.delivered++;
                if (s.createdAt && s.deliveredAt) {
                    const h = (new Date(s.deliveredAt).getTime() - new Date(s.createdAt).getTime()) / 3600000;
                    if (h <= b.slaHours) b.slaMet++;
                } else {
                    b.slaMet++;
                }
            }
        });
        const svcRows = Object.values(svcMap).map(function (r) {
            const slaPct = r.delivered > 0 ? Math.round((r.slaMet / r.delivered) * 100) : null;
            return '<tr>' +
                '<td><strong>' + esc(r.name) + '</strong><div class="le-rp-mono">' + esc(r.code) + ' · ≤' + r.slaHours + 'h</div></td>' +
                '<td class="le-rp-num"><strong>' + c.formatNumber(r.count) + '</strong></td>' +
                '<td class="le-rp-num">' + c.formatVnd(r.revenue) + '</td>' +
                '<td class="le-rp-num" style="color:' + (slaPct !== null && slaPct >= 90 ? '#15803D' : '#0F172A') + ';font-weight:700;">' + (slaPct !== null ? (slaPct + '%') : '—') + '</td>' +
            '</tr>';
        }).join('') || '<tr><td colspan="4" class="le-rp-center">Chưa có dữ liệu dịch vụ.</td></tr>';

        // Status distribution
        const stCounts = {};
        Object.keys(c.STATUS_MAP).forEach(function (k) { stCounts[k] = 0; });
        items.forEach(function (s) { stCounts[s.currentStatus] = (stCounts[s.currentStatus] || 0) + 1; });
        const denom = Math.max(1, total);
        const stEntries = Object.keys(stCounts)
            .map(function (k) { return { status: k, label: (c.STATUS_MAP[k] && c.STATUS_MAP[k].label) || k, count: stCounts[k] }; })
            .sort(function (a, b) { return b.count - a.count; });
        const nonZeroStatuses = stEntries.filter(function (e) { return e.count > 0; });
        const zeroStatuses = stEntries.filter(function (e) { return e.count === 0; });
        const statusGridHtml = nonZeroStatuses.length > 0
            ? '<div class="le-rp-status-grid">' + nonZeroStatuses.map(function (e) {
                const pct = Math.round((e.count / denom) * 100);
                const isGreen = e.status === 'DELIVERED';
                return '<div class="le-rp-status-item">' +
                    '<div class="le-rp-status-top"><strong>' + esc(e.label) + '</strong><span class="le-tabular"><strong>' + c.formatNumber(e.count) + '</strong> (' + pct + '%)</span></div>' +
                    '<div class="le-rp-bar-track"><div class="le-rp-bar-fill' + (isGreen ? ' is-green' : '') + '" style="width:' + pct + '%;"></div></div>' +
                '</div>';
            }).join('') + '</div>'
            : '<div style="font-size:9.5px;color:#64748B;">Chưa có vận đơn nào trong kỳ báo cáo.</div>';
        const zeroNoteHtml = zeroStatuses.length > 0
            ? '<div class="le-rp-zero-note"><strong>Trạng thái 0 đơn:</strong> ' + zeroStatuses.map(function (e) { return esc(e.label); }).join(' · ') + '</div>'
            : '';

        // Hub performance
        const hubStats = {};
        state.hubs.forEach(function (h) {
            hubStats[h.id] = { hub: h, originCount: 0, destCount: 0, backlog: 0, delivered: 0, finished: 0, revenue: 0, cod: 0 };
        });
        items.forEach(function (s) {
            const st = s.currentStatus;
            const isDel = st === 'DELIVERED';
            const isFail = TERMINAL_FAILED.has(st);
            if (s.originHubId && hubStats[s.originHubId]) {
                const o = hubStats[s.originHubId];
                o.originCount++;
                if (st !== 'CANCELLED') { o.revenue += Number(s.shippingFee || 0); o.cod += Number(s.codAmount || 0); }
                if (st === 'RETURNED') o.revenue += Number(s.returnFee || 0);
            }
            if (s.destHubId && hubStats[s.destHubId]) {
                const d = hubStats[s.destHubId];
                d.destCount++;
                if (isDel) { d.delivered++; d.finished++; }
                else if (isFail) d.finished++;
            }
            const curId = s.currentHubId || s.originHubId;
            if (curId && hubStats[curId] && !isDel && !isFail) hubStats[curId].backlog++;
        });
        const hubRows = Object.values(hubStats)
            .sort(function (a, b) { return (b.originCount + b.destCount) - (a.originCount + a.destCount); })
            .map(function (r) {
                const rate = r.finished > 0 ? Math.round((r.delivered / r.finished) * 100) + '% (' + r.delivered + '/' + r.finished + ')' : '—';
                return '<tr>' +
                    '<td><strong>' + esc(r.hub.name) + '</strong> <span class="le-rp-mono">(' + esc(r.hub.code) + ')</span></td>' +
                    '<td class="le-rp-center">' + esc(r.hub.level || 'HUB') + '</td>' +
                    '<td class="le-rp-num">' + c.formatNumber(r.originCount) + '</td>' +
                    '<td class="le-rp-num">' + c.formatNumber(r.destCount) + '</td>' +
                    '<td class="le-rp-num">' + c.formatNumber(r.backlog) + '</td>' +
                    '<td class="le-rp-num">' + rate + '</td>' +
                    '<td class="le-rp-num"><strong>' + c.formatVnd(r.revenue) + '</strong></td>' +
                    '<td class="le-rp-num">' + c.formatVnd(r.cod) + '</td>' +
                '</tr>';
            }).join('') || '<tr><td colspan="8" class="le-rp-center">Chưa có dữ liệu Hub.</td></tr>';

        // Top routes
        const routeMap = {};
        items.forEach(function (s) {
            const fromProv = (s.pickupAddress && s.pickupAddress.provinceName) || s.originHubName || 'Chưa rõ';
            const toProv = (s.deliveryAddress && s.deliveryAddress.provinceName) || s.destHubName || 'Chưa rõ';
            const key = fromProv + ' → ' + toProv;
            if (!routeMap[key]) routeMap[key] = { route: key, count: 0, delivered: 0, weightSum: 0, revenue: 0, cod: 0 };
            const r = routeMap[key];
            r.count++;
            if (s.currentStatus === 'DELIVERED') r.delivered++;
            r.weightSum += Number(s.chargeableWeightGram || s.actualWeightGram || 0);
            if (s.currentStatus !== 'CANCELLED') { r.revenue += Number(s.shippingFee || 0); r.cod += Number(s.codAmount || 0); }
            if (s.currentStatus === 'RETURNED') r.revenue += Number(s.returnFee || 0);
        });
        const routeRows = Object.values(routeMap)
            .sort(function (a, b) { return b.count - a.count || b.revenue - a.revenue; })
            .slice(0, 12)
            .map(function (r, idx) {
                const avgW = r.count > 0 ? Math.round(r.weightSum / r.count) : 0;
                const rate = r.count > 0 ? Math.round((r.delivered / r.count) * 100) : 0;
                return '<tr>' +
                    '<td class="le-rp-center">' + (idx + 1) + '</td>' +
                    '<td><strong>' + esc(r.route) + '</strong></td>' +
                    '<td class="le-rp-num"><strong>' + c.formatNumber(r.count) + '</strong></td>' +
                    '<td class="le-rp-num">' + r.delivered + ' (' + rate + '%)</td>' +
                    '<td class="le-rp-num">' + c.formatNumber(avgW) + ' g</td>' +
                    '<td class="le-rp-num"><strong>' + c.formatVnd(r.revenue) + '</strong></td>' +
                    '<td class="le-rp-num">' + c.formatVnd(r.cod) + '</td>' +
                '</tr>';
            }).join('') || '<tr><td colspan="7" class="le-rp-center">Chưa có dữ liệu tuyến vận chuyển.</td></tr>';

        return '' +
            '<div class="le-rp-masthead">' +
                '<div class="le-rp-brand">' +
                    '<div class="le-rp-brand-mark">UE</div>' +
                    '<div>' +
                        '<div class="le-rp-brand-name">UTE EXPRESS</div>' +
                        '<div class="le-rp-brand-sub">Hệ thống Quản lý Chuyển phát Nhanh &amp; Đối soát COD</div>' +
                    '</div>' +
                '</div>' +
                '<div class="le-rp-meta">' +
                    '<div class="le-rp-meta-row"><span>Kỳ báo cáo:</span><strong>' + esc(rangeLabels[state.activeRange] || 'Tùy chọn') + '</strong></div>' +
                    '<div class="le-rp-meta-row"><span>Phạm vi:</span><strong>' + esc(scopeLabel) + '</strong></div>' +
                    '<div class="le-rp-meta-row"><span>Dịch vụ:</span><strong>' + esc(svcLabel) + '</strong></div>' +
                    '<div class="le-rp-meta-row"><span>Người lập:</span><strong>' + esc(printedBy) + '</strong></div>' +
                    '<div class="le-rp-meta-row"><span>Thời điểm xuất:</span><strong>' + esc(printedAt) + '</strong></div>' +
                '</div>' +
            '</div>' +

            '<div class="le-rp-title-block">' +
                '<h1 class="le-rp-title">Báo cáo phân tích vận hành &amp; hiệu suất</h1>' +
                '<div class="le-rp-subtitle">' + esc(periodText) + ' · Tổng hợp toàn bộ chỉ số SLA, dịch vụ, Hub và tuyến trọng điểm</div>' +
            '</div>' +

            '<section class="le-rp-section">' +
                '<h2 class="le-rp-section-title">1. Tóm tắt điều hành<span>Executive Summary</span></h2>' +
                '<div class="le-rp-kpi-grid">' +
                    '<div class="le-rp-kpi-cell is-success">' +
                        '<div class="le-rp-kpi-label">Giao thành công</div>' +
                        '<div class="le-rp-kpi-val is-green">' + esc(formatPct(successRate)) + '</div>' +
                        '<div class="le-rp-kpi-sub">Lần đầu: <strong>' + esc(displayFirstAttempt) + '</strong></div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-neutral">' +
                        '<div class="le-rp-kpi-label">Toàn trình TB</div>' +
                        '<div class="le-rp-kpi-val">' + esc(displayAvgHours) + '</div>' +
                        '<div class="le-rp-kpi-sub">Từ tạo đến giao thành công</div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-primary">' +
                        '<div class="le-rp-kpi-label">Hoàn / Hủy</div>' +
                        '<div class="le-rp-kpi-val">' + esc(displayReturnRate) + '</div>' +
                        '<div class="le-rp-kpi-sub">Giao lại / cứu đơn: <strong>' + c.formatNumber(exceptions) + '</strong></div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-neutral">' +
                        '<div class="le-rp-kpi-label">Cước TB / đơn</div>' +
                        '<div class="le-rp-kpi-val">' + esc(displayAvgFee) + '</div>' +
                        '<div class="le-rp-kpi-sub">KL quy đổi TB: <strong>' + c.formatNumber(avgWeight) + ' g</strong></div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-tinted">' +
                        '<div class="le-rp-kpi-label">Sản lượng đơn</div>' +
                        '<div class="le-rp-kpi-val">' + c.formatNumber(total) + '</div>' +
                        '<div class="le-rp-kpi-sub">Đã giao: ' + c.formatNumber(delivered) + ' · Đang XL: ' + c.formatNumber(inProgress) + '</div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-tinted">' +
                        '<div class="le-rp-kpi-label">Doanh thu cước</div>' +
                        '<div class="le-rp-kpi-val is-green">' + esc(c.formatVnd(displayRevenue)) + '</div>' +
                        '<div class="le-rp-kpi-sub">BH khai giá: ' + esc(c.formatVnd(insFee)) + '</div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-tinted">' +
                        '<div class="le-rp-kpi-label">Giá trị COD</div>' +
                        '<div class="le-rp-kpi-val is-red">' + esc(c.formatVnd(totalCod)) + '</div>' +
                        '<div class="le-rp-kpi-sub">Đã giao TC: ' + esc(c.formatVnd(deliveredCod)) + '</div>' +
                    '</div>' +
                    '<div class="le-rp-kpi-cell is-tinted">' +
                        '<div class="le-rp-kpi-label">Tỷ lệ trả cước</div>' +
                        '<div class="le-rp-kpi-val" style="font-size:11.5px;padding-top:2px;">' + senderPct + '% Shop / ' + recvPct + '% Nhận</div>' +
                        '<div class="le-rp-kpi-sub">Phí hoàn: ' + esc(c.formatVnd(returnFee)) + '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="le-rp-vrptw-bar">' +
                    '<span><strong>Tối ưu tuyến VRPTW:</strong> ' + esc(vrptwText) + '</span>' +
                    '<span>Số Hub theo dõi: <strong>' + c.formatNumber(state.hubs.length) + '</strong></span>' +
                '</div>' +
            '</section>' +

            '<section class="le-rp-section">' +
                '<h2 class="le-rp-section-title">2. Xu hướng sản lượng &amp; hiệu suất dịch vụ<span>Daily Volume &amp; Service SLA</span></h2>' +
                '<div class="le-rp-two-col">' +
                    '<div class="le-rp-chart-box">' +
                        '<div class="le-rp-chart-head">' +
                            '<span>Sản lượng theo ngày</span>' +
                            '<span class="le-rp-legend">' +
                                '<span class="le-rp-legend-item"><svg width="8" height="8"><rect width="8" height="8" rx="1.5" fill="#DC2626"/></svg>Tạo mới</span>' +
                                '<span class="le-rp-legend-item"><svg width="8" height="8"><rect width="8" height="8" rx="1.5" fill="#15803D"/></svg>Đã giao</span>' +
                            '</span>' +
                        '</div>' +
                        buildReportPrintChartSvg(items) +
                    '</div>' +
                    '<div>' +
                        '<table class="le-rp-table">' +
                            '<thead><tr><th>Gói dịch vụ</th><th class="le-rp-num">Đơn</th><th class="le-rp-num">Doanh thu</th><th class="le-rp-num">Đạt SLA</th></tr></thead>' +
                            '<tbody>' + svcRows + '</tbody>' +
                        '</table>' +
                    '</div>' +
                '</div>' +
            '</section>' +

            '<section class="le-rp-section">' +
                '<h2 class="le-rp-section-title">3. Phân bổ trạng thái vận đơn<span>Status Distribution</span></h2>' +
                statusGridHtml +
                zeroNoteHtml +
            '</section>' +

            '<section class="le-rp-section">' +
                '<h2 class="le-rp-section-title">4. Cơ cấu tài chính<span>Financial Breakdown</span></h2>' +
                '<div class="le-rp-fin-grid">' +
                    '<div class="le-rp-fin-box"><div class="label">Cước vận chuyển cơ bản</div><div class="val">' + esc(c.formatVnd(baseFee)) + '</div></div>' +
                    '<div class="le-rp-fin-box"><div class="label">Phí bảo hiểm khai giá</div><div class="val">' + esc(c.formatVnd(insFee)) + '</div></div>' +
                    '<div class="le-rp-fin-box"><div class="label">Phí hoàn hàng</div><div class="val" style="color:#991B1B;">' + esc(c.formatVnd(returnFee)) + '</div></div>' +
                    '<div class="le-rp-fin-box"><div class="label">Người trả cước (Shop / Nhận)</div><div class="val" style="color:#15803D;">' + senderPct + '% / ' + recvPct + '%</div></div>' +
                '</div>' +
            '</section>' +

            '<section class="le-rp-section">' +
                '<h2 class="le-rp-section-title">5. Hiệu suất theo Hub / Bưu cục<span>' + c.formatNumber(state.hubs.length) + ' Hub</span></h2>' +
                '<table class="le-rp-table">' +
                    '<thead><tr><th>Hub / Bưu cục</th><th class="le-rp-center">Cấp</th><th class="le-rp-num">Xuất</th><th class="le-rp-num">Đến</th><th class="le-rp-num">Tồn</th><th class="le-rp-num">Giao TC</th><th class="le-rp-num">Doanh thu</th><th class="le-rp-num">Tổng COD</th></tr></thead>' +
                    '<tbody>' + hubRows + '</tbody>' +
                '</table>' +
            '</section>' +

            '<section class="le-rp-section">' +
                '<h2 class="le-rp-section-title">6. Tuyến vận chuyển trọng điểm<span>Top 12 Routes</span></h2>' +
                '<table class="le-rp-table">' +
                    '<thead><tr><th class="le-rp-center" style="width:28px;">#</th><th>Tuyến vận chuyển</th><th class="le-rp-num">Số đơn</th><th class="le-rp-num">Giao TC</th><th class="le-rp-num">KL TB</th><th class="le-rp-num">Tổng cước</th><th class="le-rp-num">Tổng COD</th></tr></thead>' +
                    '<tbody>' + routeRows + '</tbody>' +
                '</table>' +
            '</section>' +

            '<section class="le-rp-section">' +
                '<div class="le-rp-sign">' +
                    '<div><strong>Người lập báo cáo</strong><div style="font-size:8.5px;color:#64748B;">(Ký, ghi rõ họ tên)</div><div class="le-rp-sign-space"></div><div>' + esc(printedBy) + '</div></div>' +
                    '<div><strong>Lãnh đạo phê duyệt</strong><div style="font-size:8.5px;color:#64748B;">(Ký, đóng dấu &amp; ghi rõ họ tên)</div><div class="le-rp-sign-space"></div><div>........................................</div></div>' +
                '</div>' +
                '<div class="le-rp-footer">' +
                    '<span>UTE Express — Báo cáo kết xuất tự động từ hệ thống quản trị vận hành</span>' +
                    '<span>In lúc: ' + esc(printedAt) + '</span>' +
                '</div>' +
            '</section>';
    }

    function printExecutiveReport() {
        const sheet = document.getElementById('report-print-sheet');
        if (!sheet) {
            global.print();
            return;
        }
        sheet.innerHTML = buildReportPrintHtml(getFilteredShipments());
        sheet.classList.add('is-active-print');
        document.body.classList.remove('le-print-a6');
        document.body.classList.add('le-print-a4');

        let cleaned = false;
        function cleanup() {
            if (cleaned) return;
            cleaned = true;
            document.body.classList.remove('le-print-a4');
            sheet.classList.remove('is-active-print');
            global.removeEventListener('afterprint', cleanup);
        }
        global.addEventListener('afterprint', cleanup);
        global.print();
        setTimeout(cleanup, 1000);
    }

    function exportAnalyticsCsv() {
        const items = getFilteredShipments();
        const headers = ['Ma van don', 'Dich vu', 'Trang thai', 'Hub goc', 'Hub dich', 'Tinh gui', 'Tinh nhan', 'KL tinh cuoc (g)', 'Cuoc phi', 'Bao hiem', 'COD', 'Nguoi tra cuoc', 'Ngay tao', 'Ngay giao'];
        const rows = items.map(function (s) {
            return [
                s.trackingCode || '',
                s.serviceTypeCode || '',
                s.currentStatus || '',
                s.originHubName || '',
                s.destHubName || '',
                (s.pickupAddress && s.pickupAddress.provinceName) || '',
                (s.deliveryAddress && s.deliveryAddress.provinceName) || '',
                s.chargeableWeightGram || s.actualWeightGram || 0,
                s.shippingFee || 0,
                s.insuranceFee || 0,
                s.codAmount || 0,
                s.feePayer || '',
                s.createdAt || '',
                s.deliveredAt || ''
            ].map(function (cell) {
                return '"' + String(cell).replace(/"/g, '""') + '"';
            }).join(',');
        });
        const csv = '\uFEFF' + [headers.join(',')].concat(rows).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-report-' + state.activeRange + '.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function switchTab(targetId) {
        state.activeTab = targetId;
        document.querySelectorAll('[data-rep-tab]').forEach(function (btn) {
            const active = btn.getAttribute('data-rep-tab') === targetId;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        ['panel-sla', 'panel-hub-perf', 'panel-routes'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.classList.toggle('d-none', id !== targetId);
        });
    }

    async function loadReportData() {
        const fromDate = document.getElementById('rep-from-date').value;
        const toDate = document.getElementById('rep-to-date').value;
        const params = new URLSearchParams({ size: '200' });
        if (fromDate) params.set('fromDate', fromDate);
        if (toDate) params.set('toDate', toDate);

        const anaParams = new URLSearchParams();
        if (fromDate) anaParams.set('fromDate', fromDate);
        if (toDate) anaParams.set('toDate', toDate);
        const anaQs = anaParams.toString() ? ('?' + anaParams.toString()) : '';

        const [shipPage, hubs, serviceTypes, analyticsRes] = await Promise.all([
            safeJson('/api/ops/shipments?' + params.toString()),
            safeJson('/api/ops/hubs'),
            safeJson('/api/ops/service-types'),
            safeJson('/api/ops/analytics/overview' + anaQs)
        ]);

        state.shipments = (shipPage && Array.isArray(shipPage.content)) ? shipPage.content : [];
        state.hubs = Array.isArray(hubs) ? hubs : [];
        state.serviceTypes = Array.isArray(serviceTypes) ? serviceTypes : [];
        state.analytics = analyticsRes || null;

        populateServiceFilter();
        renderAllReports();
    }

    document.addEventListener('DOMContentLoaded', function () {
        applyPresetDates('30d');

        document.querySelectorAll('[data-rep-range]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                document.querySelectorAll('[data-rep-range]').forEach(function (b) { b.classList.remove('is-active'); });
                btn.classList.add('is-active');
                state.activeRange = btn.getAttribute('data-rep-range') || '30d';
                applyPresetDates(state.activeRange);
                loadReportData();
            });
        });

        document.querySelectorAll('[data-rep-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchTab(btn.getAttribute('data-rep-tab'));
            });
        });

        const applyBtn = document.getElementById('btn-apply-rep-filter');
        if (applyBtn) {
            applyBtn.addEventListener('click', function () {
                state.activeRange = 'custom';
                document.querySelectorAll('[data-rep-range]').forEach(function (b) { b.classList.remove('is-active'); });
                loadReportData();
            });
        }

        const resetBtn = document.getElementById('btn-reset-rep-filter');
        if (resetBtn) {
            resetBtn.addEventListener('click', function () {
                state.activeRange = '30d';
                document.querySelectorAll('[data-rep-range]').forEach(function (b) {
                    b.classList.toggle('is-active', b.getAttribute('data-rep-range') === '30d');
                });
                document.getElementById('rep-service-filter').value = '';
                applyPresetDates('30d');
                loadReportData();
            });
        }

        const svcSel = document.getElementById('rep-service-filter');
        if (svcSel) svcSel.addEventListener('change', renderAllReports);

        const csvBtn = document.getElementById('btn-export-analytics-csv');
        if (csvBtn) csvBtn.addEventListener('click', exportAnalyticsCsv);

        const printBtn = document.getElementById('btn-print-report');
        if (printBtn) printBtn.addEventListener('click', printExecutiveReport);

        loadReportData();
    });
})(window);

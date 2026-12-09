(function (global) {
    'use strict';

    const VN_TZ = 'Asia/Ho_Chi_Minh';
    const OVERDUE_DELIVERY_MS = 48 * 60 * 60 * 1000;
    const OVERDUE_PICKUP_MS = 24 * 60 * 60 * 1000;

    const NORTH_KEYWORDS = [
        'ha noi', 'hà nội', 'hai phong', 'hải phòng', 'quang ninh', 'quảng ninh',
        'bac ninh', 'bắc ninh', 'hung yen', 'hưng yên', 'hai duong', 'hải dương',
        'thai nguyen', 'thái nguyên', 'nam dinh', 'nam định', 'ninh binh', 'ninh bình',
        'thanh hoa', 'thanh hóa', 'nghe an', 'nghệ an', 'hn-', 'mb-'
    ];
    const CENTRAL_KEYWORDS = [
        'da nang', 'đà nẵng', 'hue', 'huế', 'quang nam', 'quảng nam',
        'khanh hoa', 'khánh hòa', 'nha trang', 'binh dinh', 'bình định',
        'quy nhon', 'gia lai', 'dak lak', 'đắk lắk', 'lam dong', 'lâm đồng', 'dn-', 'mt-'
    ];

    const OPEN_STATUSES = new Set([
        'CREATED', 'PICKUP_ASSIGNED', 'PICKED_UP',
        'AT_ORIGIN_HUB', 'IN_LINEHAUL', 'AT_DEST_HUB', 'OUT_FOR_DELIVERY'
    ]);
    const FAILED_OR_RETURN_STATUSES = new Set([
        'DELIVERY_FAILED', 'REFUSED', 'ON_HOLD_FOR_RETURN',
        'RETURN_INITIATED', 'IN_RETURN_TRANSIT', 'RETURNED'
    ]);

    const state = {
        activeRange: 'realtime',
        chartMode: 'day',
        fromDate: '',
        toDate: '',
        analytics: null,
        weeklyAnalytics: null,
        monthlyAnalytics: null,
        shipments: [],
        totalShipmentsInRange: 0,
        hubs: [],
        staff: [],
        staffForbidden: false,
        shopUsers: [],
        shopUsersForbidden: false,
        codLedger: [],
        codLedgerTotal: 0,
        codLedgerForbidden: false,
        codLedgerError: false,
        provinceRegionMap: {},
        activities: [],
        analyticsError: false,
        shipmentsError: false,
        loadError: null,
        stompClient: null,
        realtimeConnected: false,
        realtimeEventCount: 0,
        seenEventIds: new Set(),
        fallbackTimer: null,
        refreshDebounceTimer: null
    };

    function refreshIcons() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }
    }

    function setText(id, value) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    }

    function getVnDateParts(date) {
        const fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: VN_TZ,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        return fmt.format(date); // YYYY-MM-DD
    }

    function addDaysIso(isoDate, deltaDays) {
        const parts = isoDate.split('-').map(Number);
        const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dt.getUTCDate()).padStart(2, '0');
        return y + '-' + m + '-' + d;
    }

    function formatDisplayDate(isoDate) {
        if (!isoDate) return '';
        const p = isoDate.split('-');
        return p.length === 3 ? (p[2] + '/' + p[1] + '/' + p[0]) : isoDate;
    }

    function getQuarterInfo(isoDate) {
        const refIso = isoDate || getVnDateParts(new Date());
        const parts = refIso.split('-').map(Number);
        const year = parts[0];
        const month = parts[1];
        const quarter = Math.floor((month - 1) / 3) + 1;
        const startMonth = String((quarter - 1) * 3 + 1).padStart(2, '0');
        return {
            quarter: quarter,
            year: year,
            fromDate: year + '-' + startMonth + '-01',
            toDate: refIso
        };
    }

    function computeDateBounds(range) {
        const todayIso = getVnDateParts(new Date());
        if (range === 'today') {
            return { fromDate: todayIso, toDate: todayIso };
        }
        if (range === '7d') {
            return { fromDate: addDaysIso(todayIso, -6), toDate: todayIso };
        }
        if (range === '30d') {
            return { fromDate: addDaysIso(todayIso, -29), toDate: todayIso };
        }
        const q = getQuarterInfo(todayIso);
        return { fromDate: q.fromDate, toDate: q.toDate };
    }

    async function fetchEndpoint(url) {
        try {
            const res = await global.apiFetch(url, { method: 'GET' });
            if (!res) {
                return { ok: false, status: 0, data: null };
            }
            if (res.status === 401 || res.status === 403) {
                return { ok: false, status: res.status, data: null };
            }
            if (!res.ok) {
                return { ok: false, status: res.status, data: null };
            }
            const data = await res.json();
            return { ok: true, status: res.status, data: data };
        } catch (_) {
            return { ok: false, status: 0, data: null };
        }
    }

    function formatCompactVnd(amount) {
        const n = Number(amount || 0);
        if (n >= 1e9) {
            return (n / 1e9).toFixed(2).replace('.', ',') + ' tỷ đ';
        }
        if (n >= 1e6) {
            return (n / 1e6).toFixed(1).replace('.', ',') + ' tr đ';
        }
        return global.opsCommon.formatVnd(n);
    }

    function formatPercent(value) {
        if (value == null || isNaN(Number(value))) return '—';
        return Number(value).toFixed(1).replace('.', ',') + '%';
    }

    function formatShortTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            if (isNaN(d.getTime())) return '—';
            const todayIso = getVnDateParts(new Date());
            const itemIso = getVnDateParts(d);
            const timePart = d.toLocaleTimeString('vi-VN', {
                timeZone: VN_TZ,
                hour: '2-digit',
                minute: '2-digit'
            });
            if (itemIso === todayIso) {
                return timePart;
            }
            const datePart = d.toLocaleDateString('vi-VN', {
                timeZone: VN_TZ,
                day: '2-digit',
                month: '2-digit'
            });
            return datePart + ' ' + timePart;
        } catch (_) {
            return '—';
        }
    }

    function renderEmptyState(iconName, title, desc) {
        const esc = global.opsCommon.escapeHtml;
        return '<div class="le-empty-state">' +
            '<span class="le-empty-state-icon"><i data-lucide="' + esc(iconName) + '" style="width:18px;height:18px;" aria-hidden="true"></i></span>' +
            '<div class="le-empty-state-title">' + esc(title) + '</div>' +
            (desc ? '<div class="le-empty-state-desc">' + esc(desc) + '</div>' : '') +
        '</div>';
    }

    function showErrorBanner(message) {
        if (!message) return;
        global.opsCommon.showToast(message, 'error', {
            actionLabel: 'Thử lại',
            onAction: function () { loadDashboard(); }
        });
    }

    function setLoadingState() {
        showErrorBanner(null);
        const barSkel = '<div class="le-skeleton" style="height:176px;width:100%;"></div>';
        const chartOv = document.getElementById('chart-shipment-overview');
        const chartRev = document.getElementById('chart-revenue-analytics');
        const chartPerf = document.getElementById('chart-delivery-performance');
        const hubList = document.getElementById('ops-hub-list');
        if (chartOv) chartOv.innerHTML = barSkel;
        if (chartRev) chartRev.innerHTML = '<div class="le-skeleton" style="height:160px;width:100%;"></div>';
        if (chartPerf) chartPerf.innerHTML = '<div class="le-skeleton" style="height:56px;width:100%;"></div><div class="le-skeleton" style="height:56px;width:100%;"></div><div class="le-skeleton" style="height:56px;width:100%;"></div>';
        if (hubList) hubList.innerHTML = '<div class="le-skeleton" style="height:52px;width:100%;"></div><div class="le-skeleton" style="height:52px;width:100%;"></div>';
    }

    function deriveStatusGroups() {
        const sc = (state.analytics && state.analytics.statusCounts) || null;
        if (sc) {
            const created = Number(sc.CREATED || 0);
            const pickupAssigned = Number(sc.PICKUP_ASSIGNED || 0);
            const pickedUp = Number(sc.PICKED_UP || 0);
            const pending = created + pickupAssigned + pickedUp;

            const transit = Number(sc.AT_ORIGIN_HUB || 0)
                + Number(sc.IN_LINEHAUL || 0)
                + Number(sc.AT_DEST_HUB || 0);

            const delivering = Number(sc.OUT_FOR_DELIVERY || 0);
            const delivered = Number(sc.DELIVERED || 0);

            const deliveryFailed = Number(sc.DELIVERY_FAILED || 0);
            const refused = Number(sc.REFUSED || 0);
            const onHold = Number(sc.ON_HOLD_FOR_RETURN || 0);
            const returning = onHold
                + Number(sc.RETURN_INITIATED || 0)
                + Number(sc.IN_RETURN_TRANSIT || 0)
                + Number(sc.RETURNED || 0);
            const failed = deliveryFailed + refused + returning;
            const cancelled = Number(sc.CANCELLED || 0);
            const total = state.analytics.kpi ? Number(state.analytics.kpi.totalShipments || 0) : (pending + transit + delivering + delivered + failed + cancelled);

            return {
                total: total,
                created: created,
                pickupAssigned: pickupAssigned,
                pending: pending,
                transit: transit,
                delivering: delivering,
                delivered: delivered,
                deliveryFailed: deliveryFailed,
                refused: refused,
                onHold: onHold,
                failed: failed,
                cancelled: cancelled
            };
        }

        // Fallback if analytics endpoint failed but shipments page succeeded
        const counts = {
            total: state.totalShipmentsInRange,
            created: 0, pickupAssigned: 0, pending: 0, transit: 0,
            delivering: 0, delivered: 0, deliveryFailed: 0, refused: 0,
            onHold: 0, failed: 0, cancelled: 0
        };
        state.shipments.forEach(function (s) {
            const st = s.currentStatus;
            if (st === 'CREATED') { counts.created++; counts.pending++; }
            else if (st === 'PICKUP_ASSIGNED') { counts.pickupAssigned++; counts.pending++; }
            else if (st === 'PICKED_UP') { counts.pending++; }
            else if (st === 'AT_ORIGIN_HUB' || st === 'IN_LINEHAUL' || st === 'AT_DEST_HUB') { counts.transit++; }
            else if (st === 'OUT_FOR_DELIVERY') { counts.delivering++; }
            else if (st === 'DELIVERED') { counts.delivered++; }
            else if (st === 'DELIVERY_FAILED') { counts.deliveryFailed++; counts.failed++; }
            else if (st === 'REFUSED') { counts.refused++; counts.failed++; }
            else if (st === 'ON_HOLD_FOR_RETURN') { counts.onHold++; counts.failed++; }
            else if (st === 'RETURN_INITIATED' || st === 'IN_RETURN_TRANSIT' || st === 'RETURNED') { counts.failed++; }
            else if (st === 'CANCELLED') { counts.cancelled++; }
        });
        return counts;
    }

    function computePendingCodFromLedger() {
        if (state.codLedgerForbidden) {
            return { available: false, reason: 'Chỉ hiển thị với Quản trị viên hoặc Kế toán', amount: 0, truncated: false };
        }
        if (state.codLedgerError) {
            return { available: false, reason: 'Không tải được sổ cái COD', amount: 0, truncated: false };
        }
        let collected = 0;
        let settled = 0;
        state.codLedger.forEach(function (tx) {
            const g = Number(tx.goodsCodAmount || 0);
            if (tx.txType === 'COLLECTED_FROM_RECEIVER') {
                collected += g;
            } else if (tx.txType === 'SETTLED_TO_SHOP') {
                settled += g;
            } else if (tx.txType === 'ADJUSTMENT' || tx.txType === 'REVERSAL') {
                if (tx.direction === 'INCREASE') collected += g;
                else if (tx.direction === 'DECREASE') collected -= g;
            }
        });
        return {
            available: true,
            amount: Math.max(0, collected - settled),
            truncated: state.codLedgerTotal > state.codLedger.length,
            totalCount: state.codLedgerTotal
        };
    }

    function classifyRegion(deliveryAddress, hubName) {
        const provCode = deliveryAddress && deliveryAddress.provinceCode ? deliveryAddress.provinceCode : null;
        if (provCode && state.provinceRegionMap[provCode]) {
            return state.provinceRegionMap[provCode]; // NORTH | CENTRAL | SOUTH
        }
        const text = [
            deliveryAddress && deliveryAddress.provinceName,
            hubName
        ].filter(Boolean).join(' ').toLowerCase();
        if (NORTH_KEYWORDS.some(function (k) { return text.includes(k); })) return 'NORTH';
        if (CENTRAL_KEYWORDS.some(function (k) { return text.includes(k); })) return 'CENTRAL';
        return text ? 'SOUTH' : null;
    }

    function updateRangeBadge() {
        const labelEl = document.getElementById('dashboard-range-label');
        if (!labelEl) return;
        if (state.activeRange === 'realtime') {
            const q = getQuarterInfo(state.toDate);
            labelEl.textContent = 'Realtime · Quý ' + q.quarter + '/' + q.year;
        } else if (state.activeRange === 'today') {
            labelEl.textContent = 'Hôm nay · ' + formatDisplayDate(state.toDate);
        } else {
            labelEl.textContent = formatDisplayDate(state.fromDate) + ' – ' + formatDisplayDate(state.toDate);
        }
    }

    function renderKpisAndEfficiency() {
        const c = global.opsCommon;
        const g = deriveStatusGroups();
        const kpi = (state.analytics && state.analytics.kpi) || null;
        const nowMs = Date.now();

        let overdueAllOpen = 0;
        let overdueActiveWithoutFailed = 0;
        let pickupOverdue = 0;

        state.shipments.forEach(function (s) {
            if (!s.createdAt) return;
            const ageMs = nowMs - new Date(s.createdAt).getTime();
            if (isNaN(ageMs)) return;
            const st = s.currentStatus;
            const isOpen = OPEN_STATUSES.has(st);
            const isFailOrHold = st === 'DELIVERY_FAILED' || st === 'REFUSED' || st === 'ON_HOLD_FOR_RETURN';
            if ((isOpen || isFailOrHold) && ageMs > OVERDUE_DELIVERY_MS) {
                overdueAllOpen++;
            }
            if (isOpen && ageMs > OVERDUE_DELIVERY_MS) {
                overdueActiveWithoutFailed++;
            }
            if ((st === 'CREATED' || st === 'PICKUP_ASSIGNED') && ageMs > OVERDUE_PICKUP_MS) {
                pickupOverdue++;
            }
        });

        const finished = g.delivered + g.failed;
        const successRate = finished > 0 ? (g.delivered / finished) * 100 : null;
        const failRate = finished > 0 ? (g.failed / finished) * 100 : null;

        const shipperCount = state.staff.filter(function (u) {
            return Array.isArray(u.roles) && u.roles.includes('ROLE_SHIPPER');
        }).length;

        const qInfo = getQuarterInfo(state.toDate);
        const rangeText = state.activeRange === 'realtime'
            ? ('Quý ' + qInfo.quarter + '/' + qInfo.year)
            : (state.activeRange === 'today' ? 'Hôm nay' : (state.activeRange === '7d' ? '7 ngày' : '30 ngày'));
        setText('kpi-total-badge', rangeText);
        setText('kpi-total-shipments', c.formatNumber(g.total));
        setText('kpi-pending-shipments', c.formatNumber(g.pending));
        setText('kpi-transit-shipments', c.formatNumber(g.transit));
        setText('kpi-delivering-shipments', c.formatNumber(g.delivering));
        setText('kpi-delivered-shipments', c.formatNumber(g.delivered));
        setText('kpi-failed-shipments', c.formatNumber(g.failed));

        setText('kpi-hub-badge', state.hubs.length + ' Hub');
        setText('kpi-shipper-badge', state.staffForbidden ? 'Chờ giao' : (shipperCount + ' Shipper'));
        setText('kpi-success-rate', successRate != null ? formatPercent(successRate) : '—');
        setText('kpi-fail-rate', failRate != null ? formatPercent(failRate) : '—');

        const failPill = document.getElementById('kpi-fail-rate');
        if (failPill) {
            failPill.className = 'le-pill le-tabular ' + (g.failed > 0 ? 'le-pill-rose' : 'le-pill-neutral');
        }
        const failVal = document.getElementById('kpi-failed-shipments');
        if (failVal) {
            failVal.style.color = g.failed > 0 ? 'var(--le-primary-hover)' : 'var(--le-on-surface)';
        }

        // Action Needed KPI
        const actionNeededCount = g.deliveryFailed + g.refused + g.onHold + overdueActiveWithoutFailed;
        setText('kpi-action-needed', c.formatNumber(actionNeededCount));
        const actionCard = document.getElementById('kpi-action-card');
        const actionBadge = document.getElementById('kpi-action-badge');
        const actionVal = document.getElementById('kpi-action-needed');
        const actionSub = document.getElementById('kpi-action-sub');
        if (actionCard && actionBadge && actionVal && actionSub) {
            actionCard.classList.remove('is-alert-active', 'is-warning-active');
            if (actionNeededCount > 0) {
                actionCard.classList.add('is-alert-active');
                actionBadge.className = 'le-pill le-pill-rose';
                actionBadge.textContent = 'Cần xử lý';
                actionVal.style.color = 'var(--le-primary-hover)';
                actionSub.textContent = 'Thất bại: ' + (g.deliveryFailed + g.refused) + ' · Giữ hoàn: ' + g.onHold + ' · Quá hạn: ' + overdueActiveWithoutFailed;
            } else {
                actionBadge.className = 'le-pill le-pill-success';
                actionBadge.textContent = 'Ổn định';
                actionVal.style.color = 'var(--le-on-surface)';
                actionSub.textContent = 'Không có đơn lỗi hoặc quá hạn cần can thiệp';
            }
        }

        // Finance KPIs
        let shippingRevenue = kpi ? Number(kpi.totalShippingRevenue || 0) : 0;
        let baseFeeSum = 0;
        let insFeeSum = 0;
        state.shipments.forEach(function (s) {
            baseFeeSum += Number(s.baseFee || 0);
            insFeeSum += Number(s.insuranceFee || 0);
            if (!kpi) shippingRevenue += Number(s.shippingFee || 0);
        });
        setText('kpi-total-revenue', formatCompactVnd(shippingRevenue));
        if (state.shipments.length > 0) {
            setText('kpi-revenue-sub', 'Cước cơ bản: ' + formatCompactVnd(baseFeeSum) + ' · Bảo hiểm: ' + formatCompactVnd(insFeeSum) + ' (không gồm COD)');
        } else {
            setText('kpi-revenue-sub', 'Tổng cước vận chuyển và bảo hiểm (không gồm COD)');
        }

        const codInfo = computePendingCodFromLedger();
        const codValEl = document.getElementById('kpi-total-cod');
        const codBadgeEl = document.getElementById('kpi-cod-badge');
        if (codInfo.available) {
            setText('kpi-total-cod', formatCompactVnd(codInfo.amount));
            if (codValEl) codValEl.style.color = codInfo.amount > 0 ? 'var(--le-wine)' : 'var(--le-on-surface)';
            if (codBadgeEl) {
                codBadgeEl.className = 'le-pill le-tabular ' + (codInfo.amount > 0 ? 'le-pill-warning' : 'le-pill-neutral');
                codBadgeEl.textContent = codInfo.amount > 0 ? 'Chờ quyết toán' : 'Đã cân đối';
            }
            setText('kpi-cod-sub', codInfo.truncated
                ? 'Tính trên 200 giao dịch sổ cái COD gần nhất (cần API tổng hợp COD)'
                : 'Tiền hàng COD đã thu hộ chưa quyết toán cho Shop');
        } else {
            setText('kpi-total-cod', '—');
            if (codValEl) codValEl.style.color = 'var(--le-muted)';
            if (codBadgeEl) {
                codBadgeEl.className = 'le-pill le-pill-neutral';
                codBadgeEl.textContent = 'Hạn chế';
            }
            setText('kpi-cod-sub', codInfo.reason);
        }

        // Neutral Operational Efficiency Strip
        const successStripEl = document.getElementById('strip-success-rate');
        const avgStripEl = document.getElementById('strip-avg-delivery');
        const healthBadgeEl = document.getElementById('perf-health-badge');
        let hasWarning = false;
        let hasDanger = false;

        if (successRate != null) {
            setText('strip-success-rate', formatPercent(successRate));
            const firstAttempt = kpi ? Number(kpi.firstAttemptSuccessRate || 0) : null;
            setText('strip-success-note', firstAttempt != null
                ? 'Giao thành công lần đầu: ' + formatPercent(firstAttempt)
                : 'Trên tổng ' + c.formatNumber(finished) + ' đơn có kết quả');
            if (successStripEl) {
                successStripEl.className = 'le-ops-perf-value le-tabular';
                if (successRate < 70) {
                    successStripEl.classList.add('is-danger');
                    hasDanger = true;
                } else if (successRate < 85) {
                    successStripEl.classList.add('is-warning');
                    hasWarning = true;
                } else {
                    successStripEl.classList.add('is-good');
                }
            }
        } else {
            setText('strip-success-rate', '—');
            setText('strip-success-note', 'Chưa có đơn hoàn tất trong kỳ');
            if (successStripEl) successStripEl.className = 'le-ops-perf-value le-tabular';
        }

        const avgHours = kpi ? Number(kpi.avgDeliveryHours || 0) : 0;
        if (g.delivered > 0 && avgHours > 0) {
            setText('strip-avg-delivery', avgHours.toFixed(1).replace('.', ',') + ' giờ');
            if (avgStripEl) {
                avgStripEl.className = 'le-ops-perf-value le-tabular';
                if (avgHours > 48) {
                    avgStripEl.classList.add('is-warning');
                    hasWarning = true;
                }
            }
            setText('strip-avg-note', avgHours > 48 ? 'Vượt ngưỡng cam kết chuẩn 48 giờ' : 'Trong ngưỡng cam kết chuẩn 48 giờ');
        } else {
            setText('strip-avg-delivery', '—');
            if (avgStripEl) avgStripEl.className = 'le-ops-perf-value le-tabular';
            setText('strip-avg-note', 'Chưa có dữ liệu giao thành công');
        }

        if (!state.shopUsersForbidden) {
            const activeShops = state.shopUsers.filter(function (u) { return u.status === 'ACTIVE'; }).length;
            setText('strip-active-shops', c.formatNumber(activeShops));
            setText('strip-shops-note', 'Trên tổng ' + c.formatNumber(state.shopUsers.length) + ' tài khoản Shop');
        } else {
            const distinctShops = new Set(state.shipments.map(function (s) { return s.shopId; }).filter(Boolean));
            setText('strip-active-shops', c.formatNumber(distinctShops.size));
            setText('strip-shops-note', 'Shop có phát sinh đơn trong kỳ');
        }

        const regionalHubs = state.hubs.filter(function (h) { return h.level === 'REGIONAL_HUB'; }).length;
        const localOffices = state.hubs.length - regionalHubs;
        setText('strip-hub-count', c.formatNumber(state.hubs.length));
        setText('strip-hub-note', state.hubs.length > 0
            ? (regionalHubs + ' Hub vùng · ' + localOffices + ' Bưu cục')
            : 'Chưa cấu hình Hub');

        if (healthBadgeEl) {
            if (hasDanger) {
                healthBadgeEl.className = 'le-pill le-pill-rose';
                healthBadgeEl.textContent = 'Cảnh báo hiệu suất';
            } else if (hasWarning) {
                healthBadgeEl.className = 'le-pill le-pill-warning';
                healthBadgeEl.textContent = 'Cần theo dõi';
            } else if (g.total === 0) {
                healthBadgeEl.className = 'le-pill le-pill-neutral';
                healthBadgeEl.textContent = 'Chưa có phát sinh';
            } else {
                healthBadgeEl.className = 'le-pill le-pill-success';
                healthBadgeEl.textContent = 'Vận hành ổn định';
            }
        }

        const batchCount = kpi ? Number(kpi.optimizationBatchCount || 0) : 0;
        const savedKm = kpi ? Number(kpi.distanceSavedKm || 0) : 0;
        const savedPct = kpi ? Number(kpi.distanceSavedPercent || 0) : 0;
        const twViolations = kpi ? Number(kpi.totalTimeWindowViolations || 0) : 0;
        setText('vrptw-batch-count', c.formatNumber(batchCount));
        setText('vrptw-tw-violations', c.formatNumber(twViolations));
        if (batchCount > 0) {
            setText('vrptw-distance-saved', savedKm.toFixed(1).replace('.', ',') + ' km (' + savedPct.toFixed(1).replace('.', ',') + '%)');
            setText('vrptw-summary-text', 'Hiệu quả tối ưu tuyến giao trong kỳ đã chọn');
        } else {
            setText('vrptw-distance-saved', '—');
            setText('vrptw-summary-text', 'Chưa có đợt tối ưu tuyến nào trong kỳ này');
        }

        // Alert cards 2 & 3 counts
        updateAlertRow('row-alert-overdue', 'alert-overdue-count', overdueAllOpen, 'danger');
        updateAlertRow('row-alert-failed', 'alert-failed-count', g.deliveryFailed, 'danger');
        updateAlertRow('row-alert-refused', 'alert-refused-count', g.refused, 'warning');
        updateAlertRow('row-alert-hold', 'alert-return-count', g.onHold, 'danger');
        updateAlertRow('row-alert-created', 'alert-created-count', g.created, 'warning');
        updateAlertRow('row-alert-pickup-overdue', 'alert-pickup-overdue-count', pickupOverdue, 'danger');
    }

    function updateAlertRow(rowId, countId, count, severity) {
        const row = document.getElementById(rowId);
        const cntEl = document.getElementById(countId);
        if (cntEl) cntEl.textContent = global.opsCommon.formatNumber(count);
        if (!row || !cntEl) return;
        row.classList.remove('is-alert', 'is-warning');
        if (count > 0) {
            row.classList.add(severity === 'warning' ? 'is-warning' : 'is-alert');
            cntEl.style.color = severity === 'warning' ? 'var(--le-on-warning-container)' : 'var(--le-primary-hover)';
        } else {
            cntEl.style.color = 'var(--le-muted)';
        }
    }

    function buildDailyBuckets(dailyVolumes, fromDate, toDate) {
        const map = {};
        (dailyVolumes || []).forEach(function (pt) {
            map[pt.date] = Number(pt.total || 0);
        });
        const buckets = [];
        let cur = fromDate;
        let guard = 0;
        while (cur <= toDate && guard < 45) {
            const parts = cur.split('-');
            buckets.push({
                key: cur,
                label: parts[2] + '/' + parts[1],
                count: map[cur] || 0
            });
            cur = addDaysIso(cur, 1);
            guard++;
        }
        return buckets;
    }

    function buildWeeklyBuckets(dailyVolumes) {
        const todayIso = getVnDateParts(new Date());
        const buckets = [];
        for (let w = 3; w >= 0; w--) {
            const endIso = addDaysIso(todayIso, -(w * 7));
            const startIso = addDaysIso(endIso, -6);
            buckets.push({
                startIso: startIso,
                endIso: endIso,
                label: startIso.slice(8, 10) + '/' + startIso.slice(5, 7) + '–' + endIso.slice(8, 10) + '/' + endIso.slice(5, 7),
                count: 0
            });
        }
        (dailyVolumes || []).forEach(function (pt) {
            const found = buckets.find(function (b) {
                return pt.date >= b.startIso && pt.date <= b.endIso;
            });
            if (found) found.count += Number(pt.total || 0);
        });
        return buckets;
    }

    function buildMonthlyBuckets(dailyVolumes) {
        const todayIso = getVnDateParts(new Date());
        const y = Number(todayIso.slice(0, 4));
        const m = Number(todayIso.slice(5, 7)) - 1;
        const buckets = [];
        for (let i = 5; i >= 0; i--) {
            const dt = new Date(Date.UTC(y, m - i, 1));
            const ym = dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0');
            buckets.push({
                ym: ym,
                label: 'T' + (dt.getUTCMonth() + 1) + '/' + String(dt.getUTCFullYear()).slice(-2),
                count: 0
            });
        }
        (dailyVolumes || []).forEach(function (pt) {
            const ym = String(pt.date || '').slice(0, 7);
            const found = buckets.find(function (b) { return b.ym === ym; });
            if (found) found.count += Number(pt.total || 0);
        });
        return buckets;
    }

    async function renderShipmentOverviewChart() {
        const container = document.getElementById('chart-shipment-overview');
        if (!container) return;

        const subtitleEl = document.getElementById('chart-overview-subtitle');
        const mode = state.chartMode;
        let buckets = [];

        if (mode === 'day') {
            if (subtitleEl) subtitleEl.textContent = 'Số lượng vận đơn được tạo theo ngày trong khoảng đã chọn';
            if (state.analyticsError) {
                container.innerHTML = renderEmptyState(
                    'alert-circle',
                    'Không thể tải biểu đồ sản lượng vận đơn.',
                    'Vui lòng nhấn Làm mới hoặc Thử lại để kết nối lại máy chủ.'
                );
                refreshIcons();
                return;
            }
            const dv = (state.analytics && state.analytics.dailyVolumes) || [];
            buckets = buildDailyBuckets(dv, state.fromDate, state.toDate);
            if (buckets.length > 14) {
                buckets = buckets.slice(-14);
            }
        } else if (mode === 'week') {
            if (subtitleEl) subtitleEl.textContent = 'Số lượng vận đơn được tạo theo 4 tuần gần nhất';
            if (!state.weeklyAnalytics) {
                const todayIso = getVnDateParts(new Date());
                const res = await fetchEndpoint('/api/ops/analytics/overview?fromDate=' + addDaysIso(todayIso, -27) + '&toDate=' + todayIso);
                if (!res.ok) {
                    container.innerHTML = renderEmptyState(
                        'alert-circle',
                        'Không thể tải dữ liệu sản lượng theo tuần.',
                        'Vui lòng thử lại sau ít phút.'
                    );
                    refreshIcons();
                    return;
                }
                state.weeklyAnalytics = res.data;
            }
            buckets = buildWeeklyBuckets(state.weeklyAnalytics.dailyVolumes || []);
        } else {
            if (subtitleEl) subtitleEl.textContent = 'Số lượng vận đơn được tạo theo 6 tháng gần nhất';
            if (!state.monthlyAnalytics) {
                const todayIso = getVnDateParts(new Date());
                const y = Number(todayIso.slice(0, 4));
                const m = Number(todayIso.slice(5, 7)) - 1;
                const firstDt = new Date(Date.UTC(y, m - 5, 1));
                const fromIso = firstDt.getUTCFullYear() + '-' + String(firstDt.getUTCMonth() + 1).padStart(2, '0') + '-01';
                const res = await fetchEndpoint('/api/ops/analytics/overview?fromDate=' + fromIso + '&toDate=' + todayIso);
                if (!res.ok) {
                    container.innerHTML = renderEmptyState(
                        'alert-circle',
                        'Không thể tải dữ liệu sản lượng theo tháng.',
                        'Vui lòng thử lại sau ít phút.'
                    );
                    refreshIcons();
                    return;
                }
                state.monthlyAnalytics = res.data;
            }
            buckets = buildMonthlyBuckets(state.monthlyAnalytics.dailyVolumes || []);
        }

        const totalInBuckets = buckets.reduce(function (acc, b) { return acc + b.count; }, 0);
        if (totalInBuckets === 0) {
            container.innerHTML = renderEmptyState(
                'bar-chart-2',
                'Chưa có dữ liệu vận đơn trong khoảng thời gian này.',
                'Thử chọn khoảng 7 ngày hoặc 30 ngày để xem xu hướng sản lượng.'
            );
            refreshIcons();
            return;
        }

        const counts = buckets.map(function (b) { return b.count; });
        const maxVal = Math.max.apply(null, counts.concat([1]));
        const maxCount = Math.max.apply(null, counts);

        const chartLeft = 30;
        const chartRight = 468;
        const baseY = 140;
        const maxBarH = 110;
        const slotW = (chartRight - chartLeft) / buckets.length;
        const barW = Math.min(36, Math.max(12, Math.floor(slotW * 0.56)));
        const stepLabel = buckets.length > 10 ? 2 : 1;

        const barsSvg = buckets.map(function (b, idx) {
            const centerX = chartLeft + slotW * idx + slotW / 2;
            const x = (centerX - barW / 2).toFixed(1);
            const h = b.count > 0 ? Math.max(8, Math.round((b.count / maxVal) * maxBarH)) : 3;
            const y = baseY - h;
            const isPeak = b.count > 0 && b.count === maxCount;
            const fill = b.count === 0 ? '#E2E8F0' : (isPeak ? '#DC2626' : '#FCA5A5');
            const showTick = (idx % stepLabel === 0) || (idx === buckets.length - 1);

            return '<g class="le-svg-bar">' +
                '<title>' + global.opsCommon.escapeHtml(b.label) + ': ' + global.opsCommon.formatNumber(b.count) + ' vận đơn</title>' +
                '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="4" fill="' + fill + '"></rect>' +
                (b.count > 0 && buckets.length <= 10
                    ? '<text x="' + centerX.toFixed(1) + '" y="' + Math.max(14, y - 5) + '" text-anchor="middle" fill="#334155" font-size="10" font-weight="600" font-family="Inter, sans-serif">' + b.count + '</text>'
                    : '') +
                (showTick
                    ? '<text x="' + centerX.toFixed(1) + '" y="158" text-anchor="middle" fill="' + (isPeak ? '#172033' : '#64748B') + '" font-weight="' + (isPeak ? '700' : '400') + '" font-size="10" font-family="Inter, sans-serif">' +
                          global.opsCommon.escapeHtml(b.label) +
                      '</text>'
                    : '') +
            '</g>';
        }).join('');

        container.innerHTML =
            '<svg viewBox="0 0 480 170" class="le-svg-chart" style="height:176px;" role="img" aria-label="Biểu đồ cột sản lượng vận đơn">' +
                '<line x1="28" y1="26" x2="468" y2="26" stroke="#E2E8F0" stroke-dasharray="3 3"></line>' +
                '<line x1="28" y1="83" x2="468" y2="83" stroke="#E2E8F0" stroke-dasharray="3 3"></line>' +
                '<line x1="28" y1="140" x2="468" y2="140" stroke="#CBD5E1"></line>' +
                barsSvg +
            '</svg>';
    }

    function renderShipmentStatusDonut() {
        const container = document.getElementById('chart-shipment-status');
        if (!container) return;

        if (state.analyticsError && state.shipmentsError) {
            container.innerHTML = renderEmptyState(
                'alert-circle',
                'Không thể tải phân bố trạng thái vận đơn.',
                'Vui lòng nhấn Thử lại để kết nối lại máy chủ.'
            );
            refreshIcons();
            return;
        }

        const g = deriveStatusGroups();
        const total = g.pending + g.transit + g.delivering + g.delivered + g.failed + g.cancelled;

        if (total === 0) {
            container.innerHTML = renderEmptyState(
                'pie-chart',
                'Chưa có dữ liệu vận đơn trong khoảng thời gian này.',
                'Phân bố trạng thái sẽ tự động hiển thị khi có vận đơn phát sinh.'
            );
            refreshIcons();
            return;
        }

        const slices = [
            { label: 'Giao thành công', count: g.delivered, color: '#15803D' },
            { label: 'Đang giao hàng', count: g.delivering, color: '#D97706' },
            { label: 'Đang vận chuyển', count: g.transit, color: '#7F1D1D' },
            { label: 'Chờ lấy hàng', count: g.pending, color: '#64748B' },
            { label: 'Giao thất bại', count: g.failed, color: '#DC2626' }
        ];
        if (g.cancelled > 0) {
            slices.push({ label: 'Đã hủy', count: g.cancelled, color: '#CBD5E1' });
        }

        const circumference = 2 * Math.PI * 52;
        let offset = 0;
        const circlesSvg = slices.map(function (sl) {
            const pct = (sl.count / total) * 100;
            const len = (pct / 100) * circumference;
            if (len <= 0) return '';
            const svg = '<circle cx="70" cy="70" r="52" fill="none" stroke="' + sl.color + '" stroke-width="18" ' +
                'stroke-dasharray="' + len.toFixed(2) + ' ' + circumference.toFixed(2) + '" ' +
                'stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 70 70)"></circle>';
            offset += len;
            return svg;
        }).join('');

        const legendHtml = slices.map(function (sl) {
            const pct = (sl.count / total) * 100;
            return '<div class="d-flex align-items-center justify-content-between gap-2">' +
                '<span class="d-flex align-items-center gap-2" style="font-size:13px;color:var(--le-ink-body);">' +
                    '<span class="le-donut-legend-dot" style="background:' + sl.color + ';"></span>' +
                    global.opsCommon.escapeHtml(sl.label) +
                '</span>' +
                '<span class="le-tabular" style="font-size:12px;font-weight:600;color:var(--le-on-surface);">' +
                    formatPercent(pct) + ' <span class="text-muted fw-normal">(' + global.opsCommon.formatNumber(sl.count) + ')</span>' +
                '</span>' +
            '</div>';
        }).join('');

        container.innerHTML =
            '<div class="le-donut-layout">' +
                '<svg viewBox="0 0 140 140" style="width:144px;height:144px;flex-shrink:0;" role="img" aria-label="Biểu đồ tròn phân bố trạng thái vận đơn">' +
                    '<circle cx="70" cy="70" r="52" fill="none" stroke="#E2E8F0" stroke-width="18"></circle>' +
                    circlesSvg +
                    '<text x="70" y="66" text-anchor="middle" fill="#172033" font-size="18" font-weight="800" font-family="Inter, sans-serif">' + global.opsCommon.formatNumber(total) + '</text>' +
                    '<text x="70" y="83" text-anchor="middle" fill="#64748B" font-size="10" font-family="Inter, sans-serif">Tổng đơn</text>' +
                '</svg>' +
                '<div class="w-100 d-flex flex-column" style="gap:9px;">' + legendHtml + '</div>' +
            '</div>';
    }

    function renderRevenueAnalyticsChart() {
        const container = document.getElementById('chart-revenue-analytics');
        if (!container) return;

        if (state.shipmentsError && state.analyticsError) {
            setText('chart-revenue-badge', 'Lỗi tải dữ liệu');
            container.innerHTML = renderEmptyState(
                'alert-circle',
                'Không thể tải dữ liệu phân tích doanh thu.',
                'Vui lòng nhấn Thử lại để kết nối lại máy chủ.'
            );
            refreshIcons();
            return;
        }

        const c = global.opsCommon;
        const kpi = (state.analytics && state.analytics.kpi) || null;
        const totalRevenue = kpi ? Number(kpi.totalShippingRevenue || 0) : state.shipments.reduce(function (acc, s) {
            return acc + Number(s.shippingFee || 0);
        }, 0);

        if (state.shipments.length === 0 && totalRevenue === 0) {
            setText('chart-revenue-badge', 'Không có doanh thu');
            container.innerHTML = renderEmptyState(
                'trending-up',
                'Chưa có dữ liệu doanh thu trong khoảng thời gian này.',
                'Doanh thu chỉ tính trên cước vận chuyển và phí dịch vụ, không gồm COD thu hộ.'
            );
            refreshIcons();
            return;
        }

        let baseSum = 0;
        let insSum = 0;
        const dayMap = {};
        state.shipments.forEach(function (s) {
            const fee = Number(s.shippingFee || 0);
            baseSum += Number(s.baseFee || 0);
            insSum += Number(s.insuranceFee || 0);
            if (s.createdAt) {
                const isoDay = getVnDateParts(new Date(s.createdAt));
                dayMap[isoDay] = (dayMap[isoDay] || 0) + fee;
            }
        });

        setText('chart-revenue-badge', formatCompactVnd(totalRevenue));

        // Build continuous daily series over active range
        const points = [];
        let cur = state.fromDate;
        let guard = 0;
        while (cur <= state.toDate && guard < 45) {
            const parts = cur.split('-');
            points.push({
                key: cur,
                label: parts[2] + '/' + parts[1],
                revenue: dayMap[cur] || 0
            });
            cur = addDaysIso(cur, 1);
            guard++;
        }

        const footerHtml =
            '<div class="d-flex flex-wrap justify-content-between gap-2 pt-2 mt-2 border-top" style="font-size:12px;color:var(--le-ink-body);">' +
                '<span>Cước cơ bản: <strong class="le-tabular text-dark">' + c.formatVnd(baseSum) + '</strong></span>' +
                '<span>Phí bảo hiểm / khai giá: <strong class="le-tabular text-dark">' + c.formatVnd(insSum) + '</strong></span>' +
            '</div>';

        // If single day (Hôm nay), show clean composition breakdown bar instead of a 1-dot line
        if (points.length <= 1) {
            const totalSample = Math.max(1, baseSum + insSum);
            const basePct = Math.round((baseSum / totalSample) * 100);
            const insPct = 100 - basePct;
            container.innerHTML =
                '<div class="d-flex flex-column gap-3 py-2">' +
                    '<div class="le-metric-box">' +
                        '<div class="d-flex justify-content-between align-items-center mb-1">' +
                            '<span class="small fw-semibold">Cước vận chuyển cơ bản</span>' +
                            '<span class="le-tabular fw-bold">' + c.formatVnd(baseSum) + ' (' + basePct + '%)</span>' +
                        '</div>' +
                        '<div class="le-progress" style="height:8px;background:var(--le-surface-subtle);">' +
                            '<div class="le-progress-bar" style="width:' + basePct + '%;background:var(--le-primary);"></div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="le-metric-box">' +
                        '<div class="d-flex justify-content-between align-items-center mb-1">' +
                            '<span class="small fw-semibold">Phí bảo hiểm / khai giá</span>' +
                            '<span class="le-tabular fw-bold">' + c.formatVnd(insSum) + ' (' + insPct + '%)</span>' +
                        '</div>' +
                        '<div class="le-progress" style="height:8px;background:var(--le-surface-subtle);">' +
                            '<div class="le-progress-bar" style="width:' + insPct + '%;background:var(--le-success);"></div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="small text-muted">Tổng hợp trong ngày ' + formatDisplayDate(state.toDate) + ' · Không bao gồm tiền COD thu hộ.</div>' +
                '</div>';
            return;
        }

        const displayPts = points.length > 14 ? points.slice(-14) : points;
        const maxRev = Math.max.apply(null, displayPts.map(function (p) { return p.revenue; }).concat([1]));
        const leftX = 28;
        const rightX = 462;
        const baseY = 114;
        const topY = 22;
        const stepX = (rightX - leftX) / Math.max(1, displayPts.length - 1);

        const coords = displayPts.map(function (p, idx) {
            const x = Math.round(leftX + idx * stepX);
            const y = p.revenue > 0 ? Math.round(baseY - (p.revenue / maxRev) * (baseY - topY)) : baseY;
            return { x: x, y: y, label: p.label, revenue: p.revenue, isLast: idx === displayPts.length - 1 };
        });

        const linePoints = coords.map(function (p) { return p.x + ',' + p.y; }).join(' ');
        const polyPoints = coords[0].x + ',' + baseY + ' ' + linePoints + ' ' + coords[coords.length - 1].x + ',' + baseY;
        const tickStep = coords.length > 8 ? 2 : 1;

        const labelsSvg = coords.map(function (p, idx) {
            if (idx % tickStep !== 0 && !p.isLast) return '';
            return '<text x="' + p.x + '" y="134" text-anchor="middle" fill="' + (p.isLast ? '#172033' : '#64748B') + '" font-weight="' + (p.isLast ? '700' : '400') + '" font-size="10" font-family="Inter, sans-serif">' + p.label + '</text>';
        }).join('');

        const dotsSvg = coords.map(function (p) {
            return '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (p.isLast ? '4.5' : '3') + '" fill="' + (p.isLast ? '#DC2626' : '#FFFFFF') + '" stroke="#DC2626" stroke-width="2">' +
                '<title>' + p.label + ': ' + c.formatVnd(p.revenue) + '</title>' +
            '</circle>';
        }).join('');

        container.innerHTML =
            '<svg viewBox="0 0 480 144" class="le-svg-chart" style="height:148px;" role="img" aria-label="Biểu đồ doanh thu cước theo ngày">' +
                '<line x1="20" y1="22" x2="466" y2="22" stroke="#E2E8F0" stroke-dasharray="3 3"></line>' +
                '<line x1="20" y1="68" x2="466" y2="68" stroke="#E2E8F0" stroke-dasharray="3 3"></line>' +
                '<line x1="20" y1="114" x2="466" y2="114" stroke="#CBD5E1"></line>' +
                '<polygon points="' + polyPoints + '" fill="#FEF2F2"></polygon>' +
                '<polyline points="' + linePoints + '" fill="none" stroke="#DC2626" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></polyline>' +
                dotsSvg +
                labelsSvg +
            '</svg>' +
            footerHtml;
    }

    function renderDeliveryPerformance() {
        const container = document.getElementById('chart-delivery-performance');
        if (!container) return;

        if (state.shipmentsError) {
            container.innerHTML = renderEmptyState(
                'alert-circle',
                'Không thể tải hiệu suất giao hàng theo khu vực.',
                'Vui lòng nhấn Thử lại để tải lại danh sách vận đơn.'
            );
            refreshIcons();
            return;
        }

        const c = global.opsCommon;
        if (state.shipments.length === 0) {
            container.innerHTML = renderEmptyState(
                'map-pin',
                'Chưa có dữ liệu giao hàng theo khu vực.',
                'Hiệu suất Miền Bắc, Miền Trung và Miền Nam sẽ hiển thị khi có vận đơn trong kỳ.'
            );
            refreshIcons();
            return;
        }

        const regions = {
            NORTH: { key: 'NORTH', name: 'Miền Bắc', total: 0, delivered: 0, failed: 0, durSum: 0, durCount: 0 },
            CENTRAL: { key: 'CENTRAL', name: 'Miền Trung', total: 0, delivered: 0, failed: 0, durSum: 0, durCount: 0 },
            SOUTH: { key: 'SOUTH', name: 'Miền Nam', total: 0, delivered: 0, failed: 0, durSum: 0, durCount: 0 }
        };

        state.shipments.forEach(function (s) {
            const regionKey = classifyRegion(s.deliveryAddress || s.pickupAddress, s.destHubName || s.originHubName);
            if (!regionKey || !regions[regionKey]) return;
            const r = regions[regionKey];
            r.total++;
            const st = s.currentStatus;
            if (st === 'DELIVERED') {
                r.delivered++;
                if (s.createdAt && s.deliveredAt) {
                    const hrs = (new Date(s.deliveredAt).getTime() - new Date(s.createdAt).getTime()) / 3600000;
                    if (hrs >= 0 && hrs < 720) {
                        r.durSum += hrs;
                        r.durCount++;
                    }
                }
            } else if (FAILED_OR_RETURN_STATUSES.has(st)) {
                r.failed++;
            }
        });

        const ordered = [regions.NORTH, regions.CENTRAL, regions.SOUTH];
        container.innerHTML = ordered.map(function (r) {
            const finished = r.delivered + r.failed;
            if (r.total === 0) {
                return '<div class="le-region-item">' +
                    '<div class="d-flex justify-content-between align-items-center">' +
                        '<span class="fw-semibold" style="font-size:13px;color:var(--le-on-surface);">' + r.name + '</span>' +
                        '<span class="small text-muted">Chưa có dữ liệu</span>' +
                    '</div>' +
                '</div>';
            }

            const successRate = finished > 0 ? (r.delivered / finished) * 100 : null;
            const failRate = finished > 0 ? (r.failed / finished) * 100 : null;
            const avgText = r.durCount > 0 ? (r.durSum / r.durCount).toFixed(1).replace('.', ',') + ' giờ' : '—';
            const barWidth = successRate != null ? Math.round(successRate) : 0;

            return '<div class="le-region-item">' +
                '<div class="d-flex justify-content-between align-items-center gap-2">' +
                    '<span class="fw-semibold" style="font-size:13px;color:var(--le-on-surface);">' + r.name + '</span>' +
                    '<span class="le-pill le-pill-neutral le-tabular">' + c.formatNumber(r.total) + ' vận đơn</span>' +
                '</div>' +
                '<div class="le-region-metrics le-tabular">' +
                    '<span>Thành công: <strong style="color:var(--le-on-success-container);">' + (successRate != null ? formatPercent(successRate) : 'Chưa có kết quả') + '</strong></span>' +
                    '<span>Thất bại: <strong style="color:' + (failRate > 0 ? 'var(--le-primary-hover)' : 'var(--le-ink-label)') + ';">' + (failRate != null ? formatPercent(failRate) : '—') + '</strong></span>' +
                    '<span>TG giao TB: <strong class="text-dark">' + avgText + '</strong></span>' +
                '</div>' +
                (finished > 0
                    ? '<div class="le-progress" style="height:7px;"><div class="le-progress-bar" style="width:' + barWidth + '%;"></div></div>'
                    : '<div class="small text-muted">Các đơn trong khu vực đang trong quá trình luân chuyển.</div>') +
            '</div>';
        }).join('');
    }

    function renderHubAttentionList() {
        const container = document.getElementById('ops-hub-list');
        if (!container) return;

        const c = global.opsCommon;
        const esc = c.escapeHtml;
        if (!Array.isArray(state.hubs) || state.hubs.length === 0) {
            container.innerHTML = renderEmptyState('warehouse', 'Chưa có dữ liệu Hub.', 'Vui lòng kiểm tra cấu hình mạng lưới Hub.');
            refreshIcons();
            return;
        }

        const nowMs = Date.now();
        const hubStats = {};
        state.hubs.forEach(function (h) {
            hubStats[h.id] = { hub: h, backlog: 0, overdue: 0, failed: 0, finished: 0 };
        });

        state.shipments.forEach(function (s) {
            const st = s.currentStatus;
            const curHubId = s.currentHubId || s.originHubId;
            if (curHubId && hubStats[curHubId] && OPEN_STATUSES.has(st)) {
                hubStats[curHubId].backlog++;
                if (s.createdAt && (nowMs - new Date(s.createdAt).getTime()) > OVERDUE_DELIVERY_MS) {
                    hubStats[curHubId].overdue++;
                }
            }
            const destId = s.destHubId || s.currentHubId;
            if (destId && hubStats[destId]) {
                if (st === 'DELIVERED') {
                    hubStats[destId].finished++;
                } else if (FAILED_OR_RETURN_STATUSES.has(st)) {
                    hubStats[destId].finished++;
                    hubStats[destId].failed++;
                }
            }
        });

        const attentionHubs = Object.values(hubStats).filter(function (item) {
            return item.backlog > 0 || item.overdue > 0 || item.failed > 0;
        }).sort(function (a, b) {
            const scoreA = a.overdue * 5 + a.failed * 3 + a.backlog;
            const scoreB = b.overdue * 5 + b.failed * 3 + b.backlog;
            return scoreB - scoreA;
        }).slice(0, 4);

        if (attentionHubs.length === 0) {
            container.innerHTML = renderEmptyState(
                'check-circle-2',
                'Không có Hub cần chú ý.',
                'Không ghi nhận Hub tồn kho quá hạn hoặc phát sinh giao thất bại trong kỳ.'
            );
            refreshIcons();
            return;
        }

        container.innerHTML = attentionHubs.map(function (item) {
            const failRate = item.finished > 0 ? Math.round((item.failed / item.finished) * 100) : 0;
            const isSevere = item.overdue > 0 || failRate >= 25;
            const details = [];
            if (item.backlog > 0) details.push(c.formatNumber(item.backlog) + ' đơn tồn');
            if (item.overdue > 0) details.push(c.formatNumber(item.overdue) + ' quá hạn');
            if (item.failed > 0) details.push('thất bại ' + failRate + '%');

            return '<a href="/ops/hubs" class="le-ops-list-item le-ops-list-link ' + (isSevere ? 'is-alert' : 'is-warning') + '">' +
                '<div class="min-w-0">' +
                    '<div class="text-truncate" style="font-size:12px;font-weight:600;color:var(--le-on-surface);">' + esc(item.hub.name) + '</div>' +
                    '<div style="font-size:11px;color:var(--le-muted);">' + esc(item.hub.code) + ' · ' + esc(details.join(' · ')) + '</div>' +
                '</div>' +
                '<span class="le-pill ' + (isSevere ? 'le-pill-rose' : 'le-pill-warning') + ' le-tabular">' +
                    (item.overdue > 0 ? (c.formatNumber(item.overdue) + ' quá hạn') : (c.formatNumber(item.backlog || item.failed) + ' cần xử lý')) +
                '</span>' +
            '</a>';
        }).join('');
    }

    function buildActivitiesList() {
        const list = [];

        state.shipments.forEach(function (s) {
            const st = s.currentStatus;
            const hubOrReceiver = s.currentHubName || s.originHubName || s.destHubName || s.receiverName || 'Hệ thống';
            const province = (s.deliveryAddress && s.deliveryAddress.provinceName) || s.receiverName || '';
            const ts = (st === 'DELIVERED' && s.deliveredAt) ? s.deliveredAt : s.createdAt;
            let action = 'Cập nhật vận đơn';
            let detail = province || hubOrReceiver;
            let actor = 'Hệ thống';
            let pill = 'le-pill-neutral';
            let category = 'HUB';

            if (st === 'CREATED') {
                action = 'Tạo vận đơn mới';
                detail = province ? ('Giao đến ' + province) : 'Chờ gán lấy hàng';
                actor = 'Shop';
                category = 'CREATED';
            } else if (st === 'PICKUP_ASSIGNED' || st === 'PICKED_UP') {
                action = st === 'PICKUP_ASSIGNED' ? 'Phân công Shipper lấy hàng' : 'Shipper đã lấy hàng';
                detail = s.originHubName || province || 'Đang chuyển về Hub';
                actor = 'Shipper';
                category = 'CREATED';
            } else if (st === 'AT_ORIGIN_HUB' || st === 'IN_LINEHAUL' || st === 'AT_DEST_HUB') {
                action = st === 'IN_LINEHAUL' ? 'Đang trung chuyển tuyến' : 'Hub xác nhận nhận hàng';
                detail = hubOrReceiver;
                actor = 'Nhân viên Hub';
                category = 'HUB';
            } else if (st === 'OUT_FOR_DELIVERY') {
                action = 'Shipper đang giao hàng';
                detail = province || hubOrReceiver;
                actor = 'Shipper';
                pill = 'le-pill-warning';
                category = 'DELIVERY';
            } else if (st === 'DELIVERED') {
                action = 'Shipper cập nhật giao thành công';
                detail = province || 'Đã giao cho người nhận';
                actor = 'Shipper';
                pill = 'le-pill-success';
                category = 'DELIVERY';
            } else if (FAILED_OR_RETURN_STATUSES.has(st)) {
                action = st === 'DELIVERY_FAILED' ? 'Giao thất bại — cần điều phối lại'
                    : (st === 'ON_HOLD_FOR_RETURN' ? 'Chờ cứu đơn / giữ hoàn' : 'Cập nhật hoàn trả hàng');
                detail = province || hubOrReceiver;
                actor = 'Shipper';
                pill = 'le-pill-rose';
                category = 'ISSUE';
            } else if (st === 'CANCELLED') {
                action = 'Hủy vận đơn';
                detail = province || 'Đơn đã hủy';
                actor = 'Shop';
                category = 'ISSUE';
            }

            list.push({
                ts: ts ? new Date(ts).getTime() : 0,
                isoTime: ts,
                action: action,
                trackingCode: s.trackingCode || '—',
                detail: detail,
                actor: actor,
                pill: pill,
                category: category
            });
        });

        // Include real COD ledger events within active date window
        state.codLedger.forEach(function (tx) {
            if (!tx.createdAt) return;
            const dayIso = getVnDateParts(new Date(tx.createdAt));
            if (dayIso < state.fromDate || dayIso > state.toDate) return;

            let action = 'Giao dịch sổ cái COD';
            let actor = 'Kế toán';
            let pill = 'le-pill-neutral';
            if (tx.txType === 'COLLECTED_FROM_RECEIVER') {
                action = 'Shipper thu hộ COD (' + global.opsCommon.formatVnd(tx.amount) + ')';
                actor = 'Shipper';
                pill = 'le-pill-success';
            } else if (tx.txType === 'REMITTED_TO_HUB') {
                action = 'Shipper nộp quỹ COD về Hub (' + global.opsCommon.formatVnd(tx.amount) + ')';
                actor = 'Nhân viên Hub';
                pill = 'le-pill-neutral';
            } else if (tx.txType === 'SETTLED_TO_SHOP') {
                action = 'Kế toán thanh toán phiên COD (' + global.opsCommon.formatVnd(tx.amount) + ')';
                actor = 'Kế toán';
                pill = 'le-pill-success';
            } else if (tx.txType === 'ADJUSTMENT' || tx.txType === 'REVERSAL') {
                action = 'Điều chỉnh / hoàn bút toán COD (' + global.opsCommon.formatVnd(tx.amount) + ')';
                actor = 'Kế toán';
                pill = 'le-pill-warning';
            }

            list.push({
                ts: new Date(tx.createdAt).getTime(),
                isoTime: tx.createdAt,
                action: action,
                trackingCode: tx.trackingCode || '—',
                detail: tx.reason || 'Sổ cái COD',
                actor: actor,
                pill: pill,
                category: 'COD'
            });
        });

        state.activities = list.sort(function (a, b) { return b.ts - a.ts; });
    }

    function renderRecentActivities() {
        const tbody = document.getElementById('recent-shipments-body');
        if (!tbody) return;

        if (state.shipmentsError && (state.codLedgerError || state.codLedgerForbidden)) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-danger">Không thể tải nhật ký hoạt động do lỗi kết nối máy chủ.</td></tr>';
            return;
        }

        const typeFilter = document.getElementById('filter-activity-type')?.value || '';
        const actorFilter = document.getElementById('filter-activity-actor')?.value || '';

        const filtered = state.activities.filter(function (item) {
            if (typeFilter && item.category !== typeFilter) return false;
            if (actorFilter) {
                if (actorFilter === 'Hub' && item.actor !== 'Nhân viên Hub') return false;
                if (actorFilter !== 'Hub' && item.actor !== actorFilter) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">Chưa có hoạt động nào phù hợp trong khoảng thời gian này.</td></tr>';
            return;
        }

        const c = global.opsCommon;
        const esc = c.escapeHtml;
        tbody.innerHTML = filtered.slice(0, 10).map(function (item) {
            const targetLink = item.trackingCode && item.trackingCode !== '—'
                ? '<a href="/ops/shipments/' + encodeURIComponent(item.trackingCode) + '" class="fw-semibold font-monospace text-decoration-none" style="color:var(--le-primary-hover);">' + esc(item.trackingCode) + '</a>'
                : '<span class="fw-semibold">—</span>';
            return '<tr>' +
                '<td class="le-tabular" style="font-size:12px;font-weight:600;color:var(--le-on-surface);">' + esc(formatShortTime(item.isoTime)) + '</td>' +
                '<td style="font-size:13px;color:var(--le-on-surface);">' + esc(item.action) + '</td>' +
                '<td style="font-size:13px;color:var(--le-ink-body);">' + targetLink + ' &middot; ' + esc(item.detail) + '</td>' +
                '<td><span class="le-pill ' + item.pill + '">' + esc(item.actor) + '</span></td>' +
            '</tr>';
        }).join('');
    }

    function renderAll() {
        updateRangeBadge();
        renderKpisAndEfficiency();
        renderShipmentOverviewChart();
        renderShipmentStatusDonut();
        renderRevenueAnalyticsChart();
        renderDeliveryPerformance();
        renderHubAttentionList();
        buildActivitiesList();
        renderRecentActivities();
        refreshIcons();
    }

    function exportDashboardCsv() {
        const headers = ['Ma van don', 'Trang thai', 'Shop / Nguoi gui', 'Nguoi nhan', 'Cuoc van chuyen (VND)', 'COD (VND)', 'Thoi gian tao'];
        const rows = state.shipments.map(function (s) {
            return [
                s.trackingCode || '',
                s.currentStatus || '',
                s.senderName || '',
                s.receiverName || '',
                s.shippingFee || 0,
                s.codAmount || 0,
                s.createdAt || ''
            ].map(function (cell) {
                return '"' + String(cell).replace(/"/g, '""') + '"';
            }).join(',');
        });
        const csv = '\uFEFF' + [headers.join(',')].concat(rows).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'ute-express-dashboard-' + state.fromDate + '-den-' + state.toDate + '.csv';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }

    function formatClockNow() {
        try {
            return new Date().toLocaleTimeString('vi-VN', {
                timeZone: VN_TZ,
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
            });
        } catch (_) {
            return '--:--:--';
        }
    }

    function syncUrlRange(range) {
        if (!global.history || typeof global.history.replaceState !== 'function') return;
        const url = new URL(global.location.href);
        if (range && range !== 'realtime') {
            url.searchParams.set('range', range);
        } else {
            url.searchParams.delete('range');
        }
        global.history.replaceState(null, '', url.toString());
    }

    function updateRealtimeBarVisibility() {
        const bar = document.getElementById('dashboard-realtime-bar');
        if (!bar) return;
        if (state.activeRange === 'realtime') {
            bar.classList.remove('d-none');
        } else {
            bar.classList.add('d-none');
        }
    }

    function setRealtimeStatus(status, label) {
        const btnDot = document.getElementById('realtime-btn-dot');
        const barDot = document.getElementById('realtime-bar-dot');
        const connText = document.getElementById('realtime-conn-text');
        const connBadge = document.getElementById('realtime-conn-badge');
        const bar = document.getElementById('dashboard-realtime-bar');

        [btnDot, barDot].forEach(function (dot) {
            if (!dot) return;
            dot.classList.remove('is-connecting', 'is-connected', 'is-reconnecting', 'is-error');
            if (status && status !== 'idle') {
                dot.classList.add('is-' + status);
            }
        });

        if (connText && label) {
            connText.textContent = label;
        }
        if (connBadge) {
            connBadge.classList.remove('le-pill-neutral', 'le-pill-success', 'le-pill-warning', 'le-pill-danger');
            if (status === 'connected') connBadge.classList.add('le-pill-success');
            else if (status === 'reconnecting' || status === 'connecting') connBadge.classList.add('le-pill-warning');
            else if (status === 'error') connBadge.classList.add('le-pill-danger');
            else connBadge.classList.add('le-pill-neutral');
        }
        if (bar) {
            bar.classList.toggle('is-disconnected', status === 'reconnecting' || status === 'error');
        }
    }

    function updateRealtimeTimestamp() {
        setText('realtime-last-updated', 'Cập nhật: ' + formatClockNow());
    }

    function flashRealtimeKpis() {
        const cards = document.querySelectorAll('.le-kpi-card');
        cards.forEach(function (card) {
            card.classList.add('is-realtime-flash');
        });
        setTimeout(function () {
            cards.forEach(function (card) {
                card.classList.remove('is-realtime-flash');
            });
        }, 650);
    }

    function stopFallbackSync() {
        if (state.fallbackTimer) {
            clearInterval(state.fallbackTimer);
            state.fallbackTimer = null;
        }
    }

    function startFallbackSync() {
        if (state.fallbackTimer || state.activeRange !== 'realtime') return;
        state.fallbackTimer = setInterval(function () {
            if (state.activeRange === 'realtime' && !state.realtimeConnected) {
                loadDashboard({ silent: true });
            }
        }, 15000);
    }

    function handleRealtimeEvent(payload) {
        if (!payload || typeof payload !== 'object') return;
        if (payload.eventId) {
            if (state.seenEventIds.has(payload.eventId)) return;
            if (state.seenEventIds.size >= 500) {
                const recent = Array.from(state.seenEventIds).slice(-250);
                state.seenEventIds = new Set(recent);
            }
            state.seenEventIds.add(payload.eventId);
        }

        state.realtimeEventCount += 1;
        setText('realtime-event-count', state.realtimeEventCount + ' sự kiện mới');

        const summaryParts = [];
        if (payload.trackingCode) summaryParts.push(payload.trackingCode);
        if (payload.summary) summaryParts.push(payload.summary);
        const lastEventEl = document.getElementById('realtime-last-event');
        if (lastEventEl) {
            lastEventEl.textContent = summaryParts.join(' · ') || 'Cập nhật trạng thái vận hành';
            lastEventEl.classList.remove('d-none');
        }

        if (state.refreshDebounceTimer) {
            clearTimeout(state.refreshDebounceTimer);
        }
        state.refreshDebounceTimer = setTimeout(function () {
            state.refreshDebounceTimer = null;
            if (state.activeRange === 'realtime') {
                loadDashboard({ silent: true, fromRealtime: true });
            }
        }, 350);
    }

    function disconnectRealtime() {
        stopFallbackSync();
        if (state.refreshDebounceTimer) {
            clearTimeout(state.refreshDebounceTimer);
            state.refreshDebounceTimer = null;
        }
        state.realtimeConnected = false;
        if (state.stompClient) {
            try {
                state.stompClient.deactivate();
            } catch (_) {
                // ignore cleanup errors
            }
            state.stompClient = null;
        }
        setRealtimeStatus('idle', 'Chưa bật Realtime');
        const lastEventEl = document.getElementById('realtime-last-event');
        if (lastEventEl) {
            lastEventEl.textContent = '';
            lastEventEl.classList.add('d-none');
        }
    }

    function connectRealtime() {
        if (state.activeRange !== 'realtime') return;
        if (state.stompClient && state.stompClient.active) return;

        if (typeof global.SockJS !== 'function' || !global.StompJs || typeof global.StompJs.Client !== 'function') {
            setRealtimeStatus('error', 'Tự động cập nhật mỗi 15 giây');
            startFallbackSync();
            return;
        }

        setRealtimeStatus('connecting', 'Đang kết nối...');
        const client = new global.StompJs.Client({
            webSocketFactory: function () {
                return new global.SockJS('/ws');
            },
            reconnectDelay: 4000,
            heartbeatIncoming: 10000,
            heartbeatOutgoing: 10000,
            onConnect: function () {
                if (state.activeRange !== 'realtime') {
                    client.deactivate();
                    return;
                }
                const wasDisconnected = !state.realtimeConnected;
                state.realtimeConnected = true;
                stopFallbackSync();
                setRealtimeStatus('connected', 'Trực tuyến');
                client.subscribe('/topic/ops/dashboard', function (frame) {
                    if (!frame || !frame.body) return;
                    try {
                        handleRealtimeEvent(JSON.parse(frame.body));
                    } catch (_) {
                        // ignore malformed message
                    }
                });
                if (wasDisconnected) {
                    loadDashboard({ silent: true });
                }
            },
            onStompError: function () {
                state.realtimeConnected = false;
                if (state.activeRange === 'realtime') {
                    setRealtimeStatus('reconnecting', 'Đang kết nối lại...');
                    startFallbackSync();
                }
            },
            onWebSocketClose: function () {
                state.realtimeConnected = false;
                if (state.activeRange === 'realtime') {
                    setRealtimeStatus('reconnecting', 'Đang kết nối lại...');
                    startFallbackSync();
                }
            }
        });

        state.stompClient = client;
        client.activate();
    }

    async function loadDashboard(options) {
        const opts = options || {};
        const bounds = computeDateBounds(state.activeRange);
        state.fromDate = bounds.fromDate;
        state.toDate = bounds.toDate;
        updateRangeBadge();
        if (!opts.silent) {
            setLoadingState();
        }

        const shipParams = new URLSearchParams({
            size: state.activeRange === 'realtime' ? '500' : '200',
            sort: 'createdAt,desc',
            fromDate: state.fromDate,
            toDate: state.toDate
        });

        const mainEl = document.getElementById('main-content');
        const canViewCod = !mainEl || mainEl.getAttribute('data-can-view-cod') !== 'false';
        const isDispatcher = mainEl && mainEl.getAttribute('data-is-dispatcher') === 'true';

        const requests = [
            fetchEndpoint('/api/ops/analytics/overview?fromDate=' + state.fromDate + '&toDate=' + state.toDate),
            fetchEndpoint('/api/ops/shipments?' + shipParams.toString()),
            fetchEndpoint('/api/ops/hubs'),
            fetchEndpoint('/api/ops/users'),
            !isDispatcher
                ? fetchEndpoint('/api/ops/users?role=ROLE_SHOP')
                : Promise.resolve({ ok: false, status: 403, data: null }),
            canViewCod
                ? fetchEndpoint('/api/ops/cod/ledger?size=200&sort=createdAt,desc')
                : Promise.resolve({ ok: false, status: 403, data: null }),
            (!isDispatcher && Object.keys(state.provinceRegionMap).length === 0)
                ? fetchEndpoint('/api/public/provinces')
                : Promise.resolve(null)
        ];

        const results = await Promise.all(requests);
        const analyticsRes = results[0];
        const shipmentsRes = results[1];
        const hubsRes = results[2];
        const staffRes = results[3];
        const shopRes = results[4];
        const codRes = results[5];
        const provRes = results[6];

        if (!analyticsRes.ok && !shipmentsRes.ok) {
            state.analytics = null;
            state.shipments = [];
            showErrorBanner('Không thể tải dữ liệu vận hành. Vui lòng thử lại.');
        } else if (!analyticsRes.ok || !shipmentsRes.ok) {
            global.opsCommon.showToast('Một số chỉ số chưa tải kịp, vui lòng thử lại sau.', 'warning', {
                actionLabel: 'Thử lại',
                onAction: function () { loadDashboard(); }
            });
        }

        state.analyticsError = !analyticsRes.ok;
        state.shipmentsError = !shipmentsRes.ok;
        state.analytics = analyticsRes.ok ? analyticsRes.data : null;
        if (shipmentsRes.ok && shipmentsRes.data) {
            state.shipments = Array.isArray(shipmentsRes.data.content) ? shipmentsRes.data.content : [];
            state.totalShipmentsInRange = typeof shipmentsRes.data.totalElements === 'number'
                ? shipmentsRes.data.totalElements
                : state.shipments.length;
        } else {
            state.shipments = [];
            state.totalShipmentsInRange = 0;
        }

        state.hubs = (hubsRes.ok && Array.isArray(hubsRes.data)) ? hubsRes.data : [];

        state.staffForbidden = !staffRes.ok && (staffRes.status === 401 || staffRes.status === 403);
        state.staff = (staffRes.ok && Array.isArray(staffRes.data)) ? staffRes.data : [];

        state.shopUsersForbidden = !shopRes.ok && (shopRes.status === 401 || shopRes.status === 403);
        state.shopUsers = (shopRes.ok && Array.isArray(shopRes.data)) ? shopRes.data : [];

        state.codLedgerForbidden = !codRes.ok && (codRes.status === 401 || codRes.status === 403);
        state.codLedgerError = !codRes.ok && !state.codLedgerForbidden;
        if (codRes.ok && codRes.data) {
            state.codLedger = Array.isArray(codRes.data.content) ? codRes.data.content : [];
            state.codLedgerTotal = typeof codRes.data.totalElements === 'number' ? codRes.data.totalElements : state.codLedger.length;
        } else {
            state.codLedger = [];
            state.codLedgerTotal = 0;
        }

        if (provRes && provRes.ok && Array.isArray(provRes.data)) {
            const map = {};
            provRes.data.forEach(function (p) {
                if (p.code && p.region) map[p.code] = p.region;
            });
            state.provinceRegionMap = map;
        }

        renderAll();
        if (state.activeRange === 'realtime') {
            updateRealtimeTimestamp();
            if (opts.fromRealtime) {
                flashRealtimeKpis();
            }
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const initialRange = new URLSearchParams(global.location.search).get('range');
        if (initialRange === 'realtime' || initialRange === 'today' || initialRange === '7d' || initialRange === '30d') {
            state.activeRange = initialRange;
            document.querySelectorAll('.le-segment-btn').forEach(function (b) {
                b.classList.toggle('is-active', b.getAttribute('data-range') === initialRange);
            });
        }

        document.querySelectorAll('.le-segment-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const nextRange = btn.getAttribute('data-range') || 'today';
                if (nextRange === state.activeRange) return;
                document.querySelectorAll('.le-segment-btn').forEach(function (b) { b.classList.remove('is-active'); });
                btn.classList.add('is-active');
                state.activeRange = nextRange;
                syncUrlRange(nextRange);
                updateRealtimeBarVisibility();
                if (nextRange === 'realtime') {
                    connectRealtime();
                } else {
                    disconnectRealtime();
                }
                loadDashboard();
            });
        });

        document.querySelectorAll('[data-chart-mode]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                document.querySelectorAll('[data-chart-mode]').forEach(function (b) { b.classList.remove('is-active'); });
                btn.classList.add('is-active');
                state.chartMode = btn.getAttribute('data-chart-mode') || 'day';
                renderShipmentOverviewChart();
            });
        });

        document.getElementById('filter-activity-type')?.addEventListener('change', renderRecentActivities);
        document.getElementById('filter-activity-actor')?.addEventListener('change', renderRecentActivities);

        document.getElementById('btn-refresh-dashboard')?.addEventListener('click', function () {
            state.weeklyAnalytics = null;
            state.monthlyAnalytics = null;
            loadDashboard();
        });
        document.getElementById('btn-export-report')?.addEventListener('click', exportDashboardCsv);

        global.addEventListener('beforeunload', disconnectRealtime);

        updateRealtimeBarVisibility();
        loadDashboard();
        if (state.activeRange === 'realtime') {
            connectRealtime();
        }
    });
})(window);

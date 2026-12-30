(function (global) {
    'use strict';

    const common = global.shopCommon;
    const ONBOARD_DISMISS_KEY = 'le_dash_onboard_dismissed';

    let currentRange = 'today';
    let cachedSettlements = null;
    let cachedHasShipments = false;

    function formatIsoDate(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return y + '-' + m + '-' + d;
    }

    function computeDateParams(range) {
        const now = new Date();
        const toDate = formatIsoDate(now);
        const start = new Date(now);
        if (range === '7d') {
            start.setDate(start.getDate() - 6);
        } else if (range === '30d') {
            start.setDate(start.getDate() - 29);
        }
        return 'fromDate=' + formatIsoDate(start) + '&toDate=' + toDate;
    }

    function formatRelativeTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            const now = new Date();
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            const timeStr = hh + ':' + mm;

            const todayKey = formatIsoDate(now);
            const yesterday = new Date(now);
            yesterday.setDate(yesterday.getDate() - 1);
            const yesterdayKey = formatIsoDate(yesterday);
            const dateKey = formatIsoDate(d);

            if (dateKey === todayKey) return 'Hôm nay · ' + timeStr;
            if (dateKey === yesterdayKey) return 'Hôm qua · ' + timeStr;
            const dd = String(d.getDate()).padStart(2, '0');
            const mo = String(d.getMonth() + 1).padStart(2, '0');
            return dd + '/' + mo + ' · ' + timeStr;
        } catch (_) {
            return String(iso);
        }
    }

    async function fetchShipmentPage(query) {
        const res = await global.apiFetch('/api/shop/shipments?' + query);
        if (!res.ok) throw new Error('Shipment fetch failed: ' + res.status);
        return res.json();
    }

    async function safeJsonFetch(url) {
        try {
            const res = await global.apiFetch(url);
            if (!res.ok) return null;
            return await res.json();
        } catch (_) {
            return null;
        }
    }

    function renderAdaptiveOnboarding(profile, hasFirstShipment) {
        const card = document.getElementById('dash-onboarding-card');
        if (!card) return;

        const hasProfileReady = Boolean(
            profile && profile.shopProfile
            && profile.shopProfile.pickupAddressId
            && profile.shopProfile.bankAccountNo
        );

        // Once Shop completed setup, never occupy space permanently on Dashboard
        if (hasProfileReady && hasFirstShipment) {
            card.hidden = true;
            return;
        }

        let dismissed = false;
        try {
            dismissed = global.sessionStorage && global.sessionStorage.getItem(ONBOARD_DISMISS_KEY) === '1';
        } catch (_) {
            dismissed = false;
        }
        if (dismissed) {
            card.hidden = true;
            return;
        }

        const completedCount = 1 + (hasProfileReady ? 1 : 0) + (hasFirstShipment ? 1 : 0);
        const pct = Math.round((completedCount / 3) * 100);

        document.getElementById('onboard-progress-label').textContent = completedCount + ' / 3 hoàn tất';
        document.getElementById('onboard-progress-bar').style.width = pct + '%';

        const chipProfile = document.getElementById('onboard-chip-profile');
        const chipShipment = document.getElementById('onboard-chip-shipment');
        const nextCta = document.getElementById('onboard-next-cta');

        chipProfile.classList.toggle('is-done', hasProfileReady);
        chipProfile.classList.toggle('is-next', !hasProfileReady);
        chipShipment.classList.toggle('is-done', hasFirstShipment);
        chipShipment.classList.toggle('is-next', hasProfileReady && !hasFirstShipment);

        if (!hasProfileReady) {
            nextCta.textContent = 'Cập nhật hồ sơ →';
            nextCta.setAttribute('href', '/shop/profile');
        } else {
            nextCta.textContent = 'Tạo vận đơn đầu tiên →';
            nextCta.setAttribute('href', '/shop/shipments/new');
        }

        card.hidden = false;
    }

    function renderCodSummaryCard(codSummary) {
        if (!codSummary) return;

        const holding = Number(codSummary.pendingRemittanceGoodsCod || 0);
        const awaiting = Number(codSummary.awaitingSettlementGoodsCod || 0);
        const unpaidTotal = holding + awaiting;
        const settled = Number(codSummary.totalGoodsCodSettled || 0);
        const debt = Number(codSummary.currentDebtBalance || 0);

        const unpaidEl = document.getElementById('cod-unpaid-total');
        if (unpaidEl) unpaidEl.textContent = common.formatVnd(unpaidTotal);
        document.getElementById('cod-pending-remit').textContent = common.formatVnd(holding);
        document.getElementById('cod-awaiting').textContent = common.formatVnd(awaiting);
        document.getElementById('cod-settled').textContent = common.formatVnd(settled);

        const debtEl = document.getElementById('cod-debt');
        const debtSub = document.getElementById('cod-debt-sub');
        const debtBox = document.getElementById('dash-debt-box');

        debtEl.textContent = common.formatVnd(debt);
        if (debt > 0) {
            debtEl.style.color = 'var(--le-primary-hover)';
            if (debtSub) {
                debtSub.textContent = 'Cấn trừ kỳ tới';
                debtSub.style.color = 'var(--le-primary-hover)';
            }
            if (debtBox) {
                debtBox.style.padding = '6px 10px';
                debtBox.style.background = 'var(--le-rose-tint)';
            }
        } else {
            debtEl.style.color = 'var(--le-ink-label)';
            if (debtSub) {
                debtSub.textContent = '';
            }
            if (debtBox) {
                debtBox.style.padding = '';
                debtBox.style.background = '';
            }
        }
    }

    function renderAttentionList(holdPage, failedPage, refusedPage, hasAnyShipments) {
        const container = document.getElementById('attention-list-body');
        const countEl = document.getElementById('attention-list-count');
        const footerLink = document.getElementById('attention-footer-link');
        if (!container) return;

        const items = [].concat(
            (holdPage && holdPage.content) || [],
            (failedPage && failedPage.content) || [],
            (refusedPage && refusedPage.content) || []
        );
        items.sort(function (a, b) {
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });

        const totalAttention = ((holdPage && holdPage.totalElements) || 0)
            + ((failedPage && failedPage.totalElements) || 0)
            + ((refusedPage && refusedPage.totalElements) || 0);

        if (countEl) {
            countEl.textContent = totalAttention + ' đơn';
            countEl.className = 'le-shop-badge le-tabular ' + (totalAttention > 0 ? 'le-badge-danger' : 'le-badge-neutral');
        }

        if (!items.length) {
            if (!hasAnyShipments) {
                container.innerHTML = '<div class="le-cod-empty" style="padding:28px 20px;">'
                    + '<span class="le-cod-empty-icon" aria-hidden="true"><i data-lucide="package-plus" style="width:20px;height:20px;"></i></span>'
                    + '<p class="fw-semibold mb-0" style="font-size:14px;color:var(--le-on-surface);">Chưa có đơn hàng nào cần xử lý</p>'
                    + '<p class="mb-0" style="font-size:13px;color:var(--le-ink-nav);max-width:420px;">Khi tạo vận đơn, các đơn giao thất bại, khách từ chối hoặc chờ cứu 24h sẽ hiển thị ưu tiên tại đây.</p>'
                    + '<div class="d-flex flex-wrap justify-content-center gap-2 mt-1">'
                    +   '<a href="/shop/shipments/new" class="le-shop-btn le-shop-btn-primary">Tạo vận đơn mới</a>'
                    +   '<a href="/shop/quote" class="le-shop-btn le-shop-btn-outline">Ước tính cước</a>'
                    + '</div>'
                    + '</div>';
                if (footerLink) {
                    footerLink.textContent = 'Xem danh sách vận đơn →';
                    footerLink.setAttribute('href', '/shop/shipments');
                }
            } else {
                container.innerHTML = '<div class="le-cod-empty" style="padding:28px 20px;">'
                    + '<span class="le-cod-empty-icon" style="background:var(--le-success-container);color:var(--le-success);" aria-hidden="true"><i data-lucide="check-circle-2" style="width:20px;height:20px;"></i></span>'
                    + '<p class="fw-semibold mb-0" style="font-size:14px;color:var(--le-on-surface);">Không có đơn hàng cần xử lý</p>'
                    + '<p class="mb-0" style="font-size:13px;color:var(--le-ink-nav);">Tất cả đơn hàng hiện không gặp sự cố giao thất bại hoặc chờ hoàn.</p>'
                    + '</div>';
                if (footerLink) {
                    footerLink.textContent = 'Xem tất cả vận đơn →';
                    footerLink.setAttribute('href', '/shop/shipments');
                }
            }
            return;
        }

        if (footerLink) {
            footerLink.textContent = 'Xem đơn cần xử lý →';
            footerLink.setAttribute('href', '/shop/shipments?tab=rescue');
        }

        container.innerHTML = items.slice(0, 5).map(function (s, idx) {
            const borderCls = idx > 0 ? ' border-top' : '';
            const area = common.formatProvinceWard(s.deliveryAddress);
            const actionLabel = s.currentStatus === 'ON_HOLD_FOR_RETURN' ? 'Cứu đơn →' : 'Chi tiết →';
            const badge = common.renderStatusBadge(
                s.currentStatus,
                s.currentStatus === 'DELIVERY_FAILED' && s.attemptCount ? '(' + s.attemptCount + '/3)' : ''
            );
            return '<div class="px-4 py-3 d-flex align-items-center justify-content-between gap-3' + borderCls + '" style="border-color:var(--le-outline) !important;">'
                + '<div class="min-w-0">'
                + '  <div class="d-flex flex-wrap align-items-center gap-2 mb-1">'
                + '    <span class="fw-bold le-tabular" style="font-size:14px;color:var(--le-on-surface);">' + common.escapeHtml(s.trackingCode) + '</span>'
                + badge
                + '  </div>'
                + '  <p class="mb-0 text-truncate" style="font-size:13px;color:var(--le-ink-label);">'
                +      common.escapeHtml(s.receiverName || '—') + ' · ' + common.escapeHtml(area)
                + '  </p>'
                + '  <p class="mb-0 le-tabular" style="font-size:12px;color:var(--le-ink-nav);">Thu hộ: ' + common.formatVnd(s.amountToCollect || 0) + '</p>'
                + '</div>'
                + '<a href="/shop/shipments/' + encodeURIComponent(s.trackingCode) + '" class="fw-semibold text-decoration-none shrink-0" style="font-size:13px;color:var(--le-primary-hover);">'
                +   actionLabel
                + '</a>'
                + '</div>';
        }).join('');
    }

    function buildShipmentActivityItem(s) {
        const ts = s.deliveredAt || s.createdAt;
        let title = 'Cập nhật vận đơn';
        let icon = 'package';
        let iconStyle = 'background:var(--le-surface-subtle);color:var(--le-ink-label);';
        let badgeCls = 'le-badge-neutral';
        let badgeText = (common.STATUS_META[s.currentStatus] && common.STATUS_META[s.currentStatus].label) || 'Đang xử lý';

        if (s.currentStatus === 'DELIVERED') {
            title = 'Đơn hàng đã giao thành công';
            icon = 'check-circle-2';
            iconStyle = 'background:var(--le-success-container);color:var(--le-success);';
            badgeCls = 'le-badge-success';
            badgeText = 'Thành công';
        } else if (s.currentStatus === 'ON_HOLD_FOR_RETURN' || s.currentStatus === 'DELIVERY_FAILED' || s.currentStatus === 'REFUSED') {
            title = 'Đơn hàng cần xử lý';
            icon = 'alert-circle';
            iconStyle = 'background:var(--le-rose);color:var(--le-primary);';
            badgeCls = 'le-badge-danger';
            badgeText = 'Chú ý';
        } else if (s.currentStatus === 'OUT_FOR_DELIVERY' || s.currentStatus === 'IN_LINEHAUL') {
            title = s.currentStatus === 'OUT_FOR_DELIVERY' ? 'Shipper đang giao hàng' : 'Đơn đang trung chuyển';
            icon = 'truck';
            iconStyle = 'background:#EFF6FF;color:#2563EB;';
            badgeCls = 'le-badge-info';
        } else if (s.currentStatus === 'CREATED' || s.currentStatus === 'PICKUP_ASSIGNED') {
            title = s.currentStatus === 'PICKUP_ASSIGNED' ? 'Đã phân công lấy hàng' : 'Đơn hàng mới tạo';
            icon = 'package';
            iconStyle = 'background:#FFFBEB;color:#D97706;';
            badgeCls = 'le-badge-warning';
        }

        return {
            ts: ts,
            href: '/shop/shipments/' + encodeURIComponent(s.trackingCode),
            icon: icon,
            iconStyle: iconStyle,
            title: title,
            subtitle: 'Vận đơn #' + s.trackingCode + ' · ' + formatRelativeTime(ts),
            badgeCls: badgeCls,
            badgeText: badgeText
        };
    }

    function buildSettlementActivityItem(b) {
        const ts = b.paidAt || b.createdAt;
        const stMeta = common.SETTLEMENT_STATUS_META[b.status] || { label: 'Đang đối soát', cls: 'le-badge-neutral' };
        let title = 'Phiên đối soát COD';
        let icon = 'wallet';
        let iconStyle = 'background:var(--le-teal-container);color:var(--le-teal);';

        if (b.status === 'PAID') {
            title = 'Phiên COD đã thanh toán';
            icon = 'circle-check-big';
            iconStyle = 'background:var(--le-success-container);color:var(--le-success);';
        } else if (b.status === 'CONFIRMED') {
            title = 'Phiên đối soát đã xác nhận';
        } else {
            title = 'Phiên đối soát mới tạo';
        }

        return {
            ts: ts,
            href: '/shop/cod/' + encodeURIComponent(b.id),
            icon: icon,
            iconStyle: iconStyle,
            title: title,
            subtitle: 'Phiên ' + b.code + ' · ' + formatRelativeTime(ts),
            badgeCls: stMeta.cls,
            badgeText: stMeta.label
        };
    }

    function renderRecentActivity(recentShipmentsPage, settlementsPage) {
        const listEl = document.getElementById('recent-activity-list');
        if (!listEl) return;

        const activities = [];
        ((recentShipmentsPage && recentShipmentsPage.content) || []).forEach(function (s) {
            activities.push(buildShipmentActivityItem(s));
        });
        ((settlementsPage && settlementsPage.content) || []).forEach(function (b) {
            activities.push(buildSettlementActivityItem(b));
        });

        activities.sort(function (a, b) {
            return new Date(b.ts).getTime() - new Date(a.ts).getTime();
        });

        if (!activities.length) {
            listEl.innerHTML = '<div class="le-cod-empty" style="padding:28px 20px;">'
                + '<span class="le-cod-empty-icon" aria-hidden="true"><i data-lucide="activity" style="width:20px;height:20px;"></i></span>'
                + '<p class="fw-semibold mb-0" style="font-size:14px;color:var(--le-on-surface);">Chưa có hoạt động gần đây</p>'
                + '<p class="mb-0" style="font-size:13px;color:var(--le-ink-nav);">Các cập nhật giao hàng, đơn cần chú ý và phiên thanh toán COD sẽ hiển thị tại đây.</p>'
                + '</div>';
            return;
        }

        listEl.innerHTML = activities.slice(0, 6).map(function (item) {
            return '<a href="' + item.href + '" class="le-dash-activity-item">'
                + '<div class="d-flex align-items-center gap-3 min-w-0">'
                +   '<span class="le-dash-activity-icon" style="' + item.iconStyle + '" aria-hidden="true">'
                +     '<i data-lucide="' + common.escapeHtml(item.icon) + '" style="width:16px;height:16px;"></i>'
                +   '</span>'
                +   '<div class="min-w-0">'
                +     '<p class="mb-0 fw-semibold text-truncate" style="font-size:13px;color:var(--le-on-surface);">' + common.escapeHtml(item.title) + '</p>'
                +     '<p class="mb-0 text-truncate le-tabular" style="font-size:12px;color:var(--le-ink-nav);">' + common.escapeHtml(item.subtitle) + '</p>'
                +   '</div>'
                + '</div>'
                + '<span class="le-shop-badge ' + item.badgeCls + ' shrink-0">' + common.escapeHtml(item.badgeText) + '</span>'
                + '</a>';
        }).join('');
    }

    function applyAttentionCardState(attentionTotal, holdCount, failedCount) {
        const card = document.getElementById('kpi-card-attention');
        const iconWrap = document.getElementById('kpi-attention-icon');
        const badge = document.getElementById('kpi-attention-badge');
        const valEl = document.getElementById('kpi-attention-total');
        const subEl = document.getElementById('kpi-attention-sub');

        valEl.textContent = common.formatNumber(attentionTotal);

        if (attentionTotal > 0) {
            card.classList.add('is-urgent');
            if (iconWrap) iconWrap.className = 'le-dash-kpi-icon is-danger';
            if (badge) badge.classList.remove('d-none');
            subEl.textContent = holdCount + ' chờ cứu 24h · ' + failedCount + ' thất bại';
            subEl.style.color = 'var(--le-wine)';
        } else {
            card.classList.remove('is-urgent');
            if (iconWrap) iconWrap.className = 'le-dash-kpi-icon is-neutral';
            if (badge) badge.classList.add('d-none');
            subEl.textContent = 'Không có sự cố';
            subEl.style.color = 'var(--le-muted)';
        }
    }

    async function loadRangeData() {
        if (!cachedHasShipments) {
            document.getElementById('kpi-pickup-total').textContent = '0';
            document.getElementById('kpi-pickup-sub').textContent = 'Chưa có đơn chờ lấy';
            document.getElementById('kpi-transit-total').textContent = '0';
            document.getElementById('kpi-transit-sub').textContent = 'Chưa có đơn đang giao';
            document.getElementById('kpi-delivered-total').textContent = '0';
            document.getElementById('kpi-delivered-sub').textContent = 'Chưa phát sinh đơn giao';
            applyAttentionCardState(0, 0, 0);
            renderAttentionList(null, null, null, false);
            renderRecentActivity(null, cachedSettlements);
            common.renderLucide();
            return;
        }

        const rangeQuery = computeDateParams(currentRange);
        const [
            createdP, pickupAssignedP, pickedUpP, originHubP, linehaulP, destHubP, outDeliveryP,
            deliveredP, holdP, failedP, refusedP, recentP, settlementsP
        ] = await Promise.all([
            fetchShipmentPage(rangeQuery + '&status=CREATED&size=1'),
            fetchShipmentPage(rangeQuery + '&status=PICKUP_ASSIGNED&size=1'),
            fetchShipmentPage(rangeQuery + '&status=PICKED_UP&size=1'),
            fetchShipmentPage(rangeQuery + '&status=AT_ORIGIN_HUB&size=1'),
            fetchShipmentPage(rangeQuery + '&status=IN_LINEHAUL&size=1'),
            fetchShipmentPage(rangeQuery + '&status=AT_DEST_HUB&size=1'),
            fetchShipmentPage(rangeQuery + '&status=OUT_FOR_DELIVERY&size=1'),
            fetchShipmentPage(rangeQuery + '&status=DELIVERED&size=1'),
            fetchShipmentPage('status=ON_HOLD_FOR_RETURN&size=5'),
            fetchShipmentPage('status=DELIVERY_FAILED&size=5'),
            fetchShipmentPage('status=REFUSED&size=5'),
            fetchShipmentPage('size=5'),
            cachedSettlements ? Promise.resolve(cachedSettlements) : safeJsonFetch('/api/shop/cod/settlements?size=5')
        ]);

        const createdCount = createdP.totalElements || 0;
        const assignedCount = pickupAssignedP.totalElements || 0;
        const pickupTotal = createdCount + assignedCount;

        const transitMiddle = (pickedUpP.totalElements || 0)
            + (originHubP.totalElements || 0)
            + (linehaulP.totalElements || 0)
            + (destHubP.totalElements || 0);
        const outDeliveryCount = outDeliveryP.totalElements || 0;
        const transitTotal = transitMiddle + outDeliveryCount;

        const deliveredCount = deliveredP.totalElements || 0;
        const holdCount = holdP.totalElements || 0;
        const failedCount = (failedP.totalElements || 0) + (refusedP.totalElements || 0);
        const attentionTotal = holdCount + failedCount;

        document.getElementById('kpi-pickup-total').textContent = common.formatNumber(pickupTotal);
        document.getElementById('kpi-pickup-sub').textContent = createdCount + ' mới tạo · ' + assignedCount + ' chờ shipper lấy';
        document.getElementById('kpi-transit-total').textContent = common.formatNumber(transitTotal);
        document.getElementById('kpi-transit-sub').textContent = transitMiddle + ' trung chuyển · ' + outDeliveryCount + ' đang giao';
        document.getElementById('kpi-delivered-total').textContent = common.formatNumber(deliveredCount);
        document.getElementById('kpi-delivered-sub').textContent = 'Trong khoảng thời gian đang chọn';

        const transitCard = document.getElementById('kpi-card-transit');
        if (transitCard) {
            const targetTab = (outDeliveryCount === 0 && transitMiddle > 0) ? 'linehaul' : 'delivering';
            transitCard.setAttribute('href', '/shop/shipments?tab=' + targetTab);
        }

        applyAttentionCardState(attentionTotal, holdCount, failedCount);

        const urgentStrip = document.getElementById('dash-urgent-strip');
        if (urgentStrip) {
            if (holdCount > 0) {
                document.getElementById('urgent-rescue-count').textContent = holdCount + ' vận đơn';
                urgentStrip.classList.remove('d-none');
            } else {
                urgentStrip.classList.add('d-none');
            }
        }

        renderAttentionList(holdP, failedP, refusedP, true);
        renderRecentActivity(recentP, settlementsP);
        common.renderLucide();
    }

    async function initDashboard() {
        const errorEl = document.getElementById('dash-error');
        errorEl.hidden = true;

        try {
            const [profile, codSummary, allShipments, settlementsP] = await Promise.all([
                safeJsonFetch('/api/users/me'),
                safeJsonFetch('/api/shop/cod/summary'),
                fetchShipmentPage('size=1'),
                safeJsonFetch('/api/shop/cod/settlements?size=5')
            ]);

            cachedSettlements = settlementsP;
            cachedHasShipments = (allShipments.totalElements || 0) > 0;

            const shopName = (profile && profile.shopProfile && profile.shopProfile.shopName)
                || (profile && profile.fullName)
                || '';
            if (shopName) {
                const subEl = document.getElementById('dash-welcome-sub');
                if (subEl) {
                    subEl.textContent = 'Xin chào ' + shopName + ' · Theo dõi tình hình vận đơn, việc cần chú ý và dòng tiền COD.';
                }
            }

            renderAdaptiveOnboarding(profile, cachedHasShipments);

            const hasBank = Boolean(profile && profile.shopProfile && profile.shopProfile.bankAccountNo);
            const bankBanner = document.getElementById('dash-bank-warning');
            if (bankBanner) {
                bankBanner.hidden = !(cachedHasShipments && !hasBank);
            }

            renderCodSummaryCard(codSummary);
            await loadRangeData();
        } catch (_) {
            errorEl.hidden = false;
            document.getElementById('dash-error-msg').textContent = 'Không thể tải dữ liệu tổng quan. Vui lòng thử lại.';
            common.renderLucide();
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        document.querySelectorAll('[data-range]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                currentRange = btn.getAttribute('data-range') || 'today';
                document.querySelectorAll('[data-range]').forEach(function (b) {
                    b.classList.toggle('is-active', b === btn);
                });
                loadRangeData();
            });
        });

        const dismissBtn = document.getElementById('onboard-dismiss-btn');
        if (dismissBtn) {
            dismissBtn.addEventListener('click', function () {
                document.getElementById('dash-onboarding-card').hidden = true;
                try {
                    if (global.sessionStorage) global.sessionStorage.setItem(ONBOARD_DISMISS_KEY, '1');
                } catch (_) {
                    // Ignore storage restrictions
                }
            });
        }

        const retryBtn = document.getElementById('dash-retry-btn');
        if (retryBtn) {
            retryBtn.addEventListener('click', function () {
                cachedSettlements = null;
                initDashboard();
            });
        }

        const quickForm = document.getElementById('quick-track-form');
        if (quickForm) {
            quickForm.addEventListener('submit', function (e) {
                e.preventDefault();
                const code = (document.getElementById('quick-track-input').value || '').trim().toUpperCase();
                if (!code) {
                    common.showToast('Vui lòng nhập mã vận đơn cần tìm.', 'error');
                    return;
                }
                global.location.assign('/shop/shipments/' + encodeURIComponent(code));
            });
        }

        initDashboard();
    });
})(window);

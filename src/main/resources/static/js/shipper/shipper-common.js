(function (global) {
    'use strict';

    const STOP_STATUS_META = {
        PENDING:   { label: 'Chờ giao', cls: 'le-sh-badge-info', seqCls: '' },
        ARRIVED:   { label: 'Đã đến điểm', cls: 'le-sh-badge-teal', seqCls: '' },
        DELIVERED: { label: 'Đã giao', cls: 'le-sh-badge-success', seqCls: 'is-delivered' },
        FAILED:    { label: 'Giao thất bại', cls: 'le-sh-badge-warning', seqCls: 'is-failed' },
        REFUSED:   { label: 'Khách từ chối', cls: 'le-sh-badge-danger', seqCls: 'is-refused' },
        SKIPPED:   { label: 'Đã bỏ qua', cls: 'le-sh-badge-neutral', seqCls: '' }
    };

    const ROUTE_STATUS_META = {
        PLANNED:     { label: 'Đã lên tuyến', cls: 'le-sh-badge-neutral' },
        IN_PROGRESS: { label: 'Đang chạy tuyến', cls: 'le-sh-badge-teal' },
        COMPLETED:   { label: 'Hoàn tất tuyến', cls: 'le-sh-badge-success' },
        HANDED_OVER: { label: 'Đã đóng ca', cls: 'le-sh-badge-info' }
    };

    const HANDOVER_STATUS_META = {
        OPEN:        { label: 'Chờ Hub xác nhận', cls: 'le-sh-badge-warning' },
        CONFIRMED:   { label: 'Đã xác nhận nộp đủ', cls: 'le-sh-badge-success' },
        DISCREPANCY: { label: 'Chênh lệch quỹ', cls: 'le-sh-badge-danger' }
    };

    const FAILURE_REASON_LABELS = {
        RECEIVER_ABSENT: 'Người nhận vắng mặt',
        CUSTOMER_UNREACHABLE: 'Không liên lạc được / thuê bao',
        WRONG_ADDRESS: 'Sai địa chỉ giao/lấy hàng',
        WRONG_PHONE: 'Sai số điện thoại',
        RECEIVER_REFUSED: 'Khách từ chối nhận hàng',
        COD_DISPUTE: 'Khiếu nại tiền thu hộ COD',
        RESCHEDULE_REQUESTED: 'Khách hẹn giao lại giờ khác',
        INCOMPLETE_ORDER: 'Đơn hàng chưa đóng gói xong / thiếu kiện',
        DAMAGED_PACKAGE: 'Kiện hàng bị hư hỏng',
        OTHER: 'Lý do khác'
    };

    let toastTimer = null;

    function escapeHtml(str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatNumber(val) {
        if (val == null || isNaN(Number(val))) return '0';
        return Math.round(Number(val)).toLocaleString('vi-VN');
    }

    function formatVnd(amount) {
        if (amount == null || isNaN(Number(amount))) return '0 đ';
        return Math.round(Number(amount)).toLocaleString('vi-VN') + ' đ';
    }

    function formatDateTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const mo = String(d.getMonth() + 1).padStart(2, '0');
            return `${hh}:${mm} · ${dd}/${mo}/${d.getFullYear()}`;
        } catch (_) {
            return String(iso);
        }
    }

    function formatDateOnly(isoDate) {
        if (!isoDate) return '—';
        const parts = String(isoDate).split('-');
        if (parts.length === 3) {
            return `${parts[2]}/${parts[1]}/${parts[0]}`;
        }
        return String(isoDate);
    }

    function formatTodayIso() {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    }

    function formatMinutesToHHmm(mins) {
        if (mins == null || isNaN(Number(mins))) return '';
        const h = Math.floor(Number(mins) / 60);
        const m = Number(mins) % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }

    function formatTimeWindow(startMin, endMin) {
        if (startMin == null && endMin == null) return '';
        const s = formatMinutesToHHmm(startMin);
        const e = formatMinutesToHHmm(endMin);
        if (s && e) return `${s} – ${e}`;
        return s || e;
    }

    function formatAddress(addr) {
        if (!addr) return '—';
        const parts = [addr.streetDetail, addr.wardName, addr.provinceName].filter((x) => x && String(x).trim());
        return parts.length > 0 ? parts.join(', ') : (addr.rawText || '—');
    }

    function buildMapsUrl(addr) {
        if (!addr) return '#';
        if (addr.lat != null && addr.lng != null) {
            return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr.lat + ',' + addr.lng)}`;
        }
        const text = formatAddress(addr);
        return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
    }

    function buildTelHref(phone) {
        if (!phone) return null;
        const clean = String(phone).replace(/[^0-9+]/g, '');
        if (!clean || clean.includes('*') || clean.length < 7) return null;
        return 'tel:' + clean;
    }

    function getInitials(name) {
        if (!name || !String(name).trim()) return 'SH';
        const parts = String(name).trim().split(/\s+/);
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function refreshIcons() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons({ attrs: { 'stroke-width': 1.9 } });
        }
    }

    function showToast(message, type) {
        const toast = document.getElementById('shipperToast');
        const text = document.getElementById('shipperToastText');
        const icon = document.getElementById('shipperToastIcon');
        if (!toast || !text) return;
        text.textContent = message;
        if (icon) {
            const isErr = type === 'error' || type === 'danger';
            icon.setAttribute('data-lucide', isErr ? 'alert-circle' : 'check-circle-2');
            icon.style.color = isErr ? '#FCA5A5' : '#BBF7D0';
            refreshIcons();
        }
        toast.classList.remove('d-none');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.add('d-none'), 3500);
    }

    async function extractError(resp, fallback) {
        try {
            const body = await resp.json();
            if (body && body.message) return body.message;
            if (body && body.error) return body.error;
        } catch (_) {}
        return fallback;
    }

    function getCurrentGps(timeoutMs) {
        return new Promise((resolve) => {
            if (!navigator.geolocation) {
                resolve({ lat: null, lng: null });
                return;
            }
            let settled = false;
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    resolve({ lat: null, lng: null });
                }
            }, timeoutMs || 2800);

            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        resolve({
                            lat: Number(pos.coords.latitude.toFixed(6)),
                            lng: Number(pos.coords.longitude.toFixed(6))
                        });
                    }
                },
                () => {
                    if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        resolve({ lat: null, lng: null });
                    }
                },
                { enableHighAccuracy: true, timeout: timeoutMs || 2800, maximumAge: 30000 }
            );
        });
    }

    function updateShellCounters(pendingStops, pendingPickups) {
        if (pendingStops != null) {
            document.querySelectorAll('[data-sh-pending-badge]').forEach((el) => {
                el.textContent = String(pendingStops);
                el.classList.toggle('d-none', pendingStops <= 0);
            });
        }
        if (pendingPickups != null) {
            document.querySelectorAll('[data-sh-pickup-badge]').forEach((el) => {
                el.textContent = String(pendingPickups);
                el.classList.toggle('d-none', pendingPickups <= 0);
            });
        }
    }

    async function hydrateShipperShell() {
        try {
            const [meResp, balResp] = await Promise.all([
                global.apiFetch('/api/users/me').catch(() => null),
                global.apiFetch('/api/shipper/cod/balance').catch(() => null)
            ]);

            const me = meResp && meResp.ok ? await meResp.json().catch(() => null) : null;
            const balance = balResp && balResp.ok ? await balResp.json().catch(() => null) : null;

            if (me) {
                const name = me.fullName || me.username || 'Shipper';
                const initials = getInitials(name);
                document.querySelectorAll('[data-sh-user-name]').forEach((el) => { el.textContent = name; });
                document.querySelectorAll('[data-sh-initials]').forEach((el) => { el.textContent = initials; });
                if (me.phone) {
                    document.querySelectorAll('[data-sh-user-phone]').forEach((el) => { el.textContent = me.phone; });
                }
            }

            if (balance) {
                const holding = Number(balance.holdingBalance || 0);
                document.querySelectorAll('[data-sh-holding-cod]').forEach((el) => {
                    el.textContent = formatVnd(holding);
                });
                document.querySelectorAll('[data-sh-cod-dot]').forEach((el) => {
                    el.classList.toggle('d-none', holding <= 0 && !balance.hasOpenHandover);
                });
            }

            global.shipperShellState = { me, balance };
            return global.shipperShellState;
        } catch (_) {
            return { me: null, balance: null };
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        refreshIcons();

        document.querySelectorAll('[data-sh-logout]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (typeof global.authLogout === 'function') {
                    global.authLogout('/login?logged_out=1');
                }
            });
        });

        hydrateShipperShell();
    });

    global.shipperCommon = {
        STOP_STATUS_META,
        ROUTE_STATUS_META,
        HANDOVER_STATUS_META,
        FAILURE_REASON_LABELS,
        escapeHtml,
        formatNumber,
        formatVnd,
        formatDateTime,
        formatDateOnly,
        formatTodayIso,
        formatTimeWindow,
        formatAddress,
        buildMapsUrl,
        buildTelHref,
        getInitials,
        refreshIcons,
        showToast,
        extractError,
        getCurrentGps,
        updateShellCounters,
        hydrateShipperShell
    };
})(window);

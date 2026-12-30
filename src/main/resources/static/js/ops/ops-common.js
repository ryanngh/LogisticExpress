(function (global) {
    'use strict';

    const STATUS_MAP = {
        CREATED: { label: 'Mới tạo', cls: 'le-badge-neutral' },
        PICKUP_ASSIGNED: { label: 'Đã gán lấy hàng', cls: 'le-badge-info' },
        PICKED_UP: { label: 'Đã lấy hàng', cls: 'le-badge-info' },
        AT_ORIGIN_HUB: { label: 'Tại Hub gốc', cls: 'le-badge-teal' },
        IN_LINEHAUL: { label: 'Đang trung chuyển', cls: 'le-badge-info' },
        AT_DEST_HUB: { label: 'Tại Hub đích', cls: 'le-badge-teal' },
        OUT_FOR_DELIVERY: { label: 'Đang giao hàng', cls: 'le-badge-warning' },
        DELIVERED: { label: 'Giao thành công', cls: 'le-badge-success' },
        DELIVERY_FAILED: { label: 'Giao thất bại', cls: 'le-badge-danger' },
        REFUSED: { label: 'Khách từ chối', cls: 'le-badge-danger' },
        ON_HOLD_FOR_RETURN: { label: 'Chờ cứu đơn', cls: 'le-badge-warning' },
        RETURN_INITIATED: { label: 'Bắt đầu hoàn', cls: 'le-badge-warning' },
        IN_RETURN_TRANSIT: { label: 'Đang hoàn hàng', cls: 'le-badge-warning' },
        RETURNED: { label: 'Đã hoàn Shop', cls: 'le-badge-neutral' },
        CANCELLED: { label: 'Đã hủy', cls: 'le-badge-neutral' }
    };

    const MANIFEST_STATUS_MAP = {
        OPEN: { label: 'Đang đóng (OPEN)', cls: 'le-badge-neutral' },
        SEALED: { label: 'Đã niêm phong (SEALED)', cls: 'le-badge-info' },
        IN_TRANSIT: { label: 'Đang trung chuyển', cls: 'le-badge-warning' },
        RECEIVED: { label: 'Đã nhận đủ', cls: 'le-badge-success' },
        DISCREPANCY: { label: 'Lệch kiện (DISCREPANCY)', cls: 'le-badge-danger' },
        CANCELLED: { label: 'Đã hủy (CANCELLED)', cls: 'le-badge-neutral' }
    };

    const TRIP_STATUS_MAP = {
        IN_TRANSIT: { label: 'Đang trung chuyển', cls: 'le-badge-warning' },
        ARRIVED: { label: 'Đã cập bến', cls: 'le-badge-success' },
        CANCELLED: { label: 'Đã hủy', cls: 'le-badge-neutral' }
    };

    document.addEventListener('DOMContentLoaded', function () {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }

        document.querySelectorAll('[data-ops-logout]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (typeof global.authLogout === 'function') {
                    global.authLogout('/login?logged_out=1');
                }
            });
        });
    });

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
        return Number(val).toLocaleString('vi-VN');
    }

    function formatVnd(amount) {
        if (amount == null || isNaN(Number(amount))) return '0 đ';
        return Number(amount).toLocaleString('vi-VN') + ' đ';
    }

    function formatDateTime(iso) {
        if (!iso) return '—';
        try {
            return new Date(iso).toLocaleString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric'
            });
        } catch (_) {
            return String(iso);
        }
    }

    function setText(id, value) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    }

    function renderStatusBadge(status) {
        const meta = STATUS_MAP[status] || { label: status || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function renderManifestStatusBadge(status) {
        const meta = MANIFEST_STATUS_MAP[status] || { label: status || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function renderTripStatusBadge(status) {
        const meta = TRIP_STATUS_MAP[status] || { label: status || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function normalizeToastVariant(type) {
        const raw = String(type || 'success').toLowerCase();
        if (raw === 'danger' || raw === 'error') return 'error';
        if (raw === 'warning' || raw === 'warn') return 'warning';
        if (raw === 'info') return 'info';
        return 'success';
    }

    function ensureToastStack() {
        let stack = document.getElementById('le-ops-toast-stack');
        if (!stack && document.body) {
            stack = document.createElement('div');
            stack.id = 'le-ops-toast-stack';
            stack.className = 'le-ops-toast-stack le-no-print';
            stack.setAttribute('aria-live', 'polite');
            document.body.appendChild(stack);
        }
        return stack;
    }

    function dismissToastItem(item) {
        if (!item) return;
        if (item._leToastTimer) {
            clearTimeout(item._leToastTimer);
            item._leToastTimer = null;
        }
        if (item.parentNode) {
            item.parentNode.removeChild(item);
        }
    }

    function showToast(message, variant, options) {
        if (!message) return;
        const stack = ensureToastStack();
        if (!stack) return;

        const norm = normalizeToastVariant(variant);
        const opts = options || {};
        const text = String(message);
        const defaultDuration = (norm === 'error' || norm === 'warning')
            ? (opts.actionLabel ? 10000 : 6000)
            : 4000;
        const duration = typeof opts.durationMs === 'number' ? opts.durationMs : defaultDuration;

        // Deduplicate identical active notifications
        const existing = Array.from(stack.children).find(function (el) {
            return el.getAttribute('data-toast-key') === (norm + '::' + text);
        });
        if (existing) {
            clearTimeout(existing._leToastTimer);
            existing._leToastTimer = setTimeout(function () { dismissToastItem(existing); }, duration);
            return;
        }

        // Cap visible stack at 4 items
        while (stack.children.length >= 4) {
            dismissToastItem(stack.firstElementChild);
        }

        const iconMap = {
            success: 'check-circle-2',
            error: 'alert-circle',
            warning: 'alert-triangle',
            info: 'info'
        };

        const item = document.createElement('div');
        item.className = 'le-ops-toast-item is-' + norm;
        item.setAttribute('role', norm === 'error' ? 'alert' : 'status');
        item.setAttribute('data-toast-key', norm + '::' + text);

        const iconWrap = document.createElement('span');
        iconWrap.className = 'le-ops-toast-icon';
        iconWrap.setAttribute('aria-hidden', 'true');
        iconWrap.innerHTML = '<i data-lucide="' + iconMap[norm] + '" style="width:16px;height:16px;"></i>';

        const msgEl = document.createElement('span');
        msgEl.className = 'le-ops-toast-msg';
        msgEl.textContent = text;

        item.appendChild(iconWrap);
        item.appendChild(msgEl);

        if (opts.actionLabel && typeof opts.onAction === 'function') {
            const actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'le-ops-toast-action';
            actionBtn.textContent = opts.actionLabel;
            actionBtn.addEventListener('click', function () {
                dismissToastItem(item);
                opts.onAction();
            });
            item.appendChild(actionBtn);
        }

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'le-ops-toast-close';
        closeBtn.setAttribute('aria-label', 'Đóng thông báo');
        closeBtn.innerHTML = '<i data-lucide="x" style="width:14px;height:14px;"></i>';
        closeBtn.addEventListener('click', function () { dismissToastItem(item); });
        item.appendChild(closeBtn);

        stack.appendChild(item);
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons({ attrs: { 'stroke-width': 1.75 } });
        }

        if (duration > 0) {
            item._leToastTimer = setTimeout(function () { dismissToastItem(item); }, duration);
        }
    }

    function hideToasts() {
        const stack = document.getElementById('le-ops-toast-stack');
        if (!stack) return;
        Array.from(stack.children).forEach(dismissToastItem);
    }

    global.opsCommon = {
        STATUS_MAP: STATUS_MAP,
        MANIFEST_STATUS_MAP: MANIFEST_STATUS_MAP,
        TRIP_STATUS_MAP: TRIP_STATUS_MAP,
        setText: setText,
        escapeHtml: escapeHtml,
        formatNumber: formatNumber,
        formatVnd: formatVnd,
        formatDateTime: formatDateTime,
        renderStatusBadge: renderStatusBadge,
        renderManifestStatusBadge: renderManifestStatusBadge,
        renderTripStatusBadge: renderTripStatusBadge,
        showToast: showToast,
        hideToasts: hideToasts
    };
})(window);

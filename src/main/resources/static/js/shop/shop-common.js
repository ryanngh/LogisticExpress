(function (global) {
    'use strict';

    const STATUS_META = {
        CREATED: { label: 'Mới tạo', cls: 'le-badge-neutral', dot: '' },
        PICKUP_ASSIGNED: { label: 'Đã phân công lấy', cls: 'le-badge-info', dot: 'is-info' },
        PICKED_UP: { label: 'Đã lấy hàng', cls: 'le-badge-info', dot: 'is-info' },
        AT_ORIGIN_HUB: { label: 'Tại bưu cục gốc', cls: 'le-badge-teal', dot: 'is-teal' },
        IN_LINEHAUL: { label: 'Đang trung chuyển', cls: 'le-badge-info', dot: 'is-info' },
        AT_DEST_HUB: { label: 'Tại bưu cục đích', cls: 'le-badge-teal', dot: 'is-teal' },
        OUT_FOR_DELIVERY: { label: 'Đang giao hàng', cls: 'le-badge-teal', dot: 'is-teal' },
        DELIVERED: { label: 'Đã giao', cls: 'le-badge-success', dot: 'is-success' },
        DELIVERY_FAILED: { label: 'Giao thất bại', cls: 'le-badge-warning', dot: 'is-warning' },
        REFUSED: { label: 'Khách từ chối', cls: 'le-badge-danger', dot: 'is-danger' },
        ON_HOLD_FOR_RETURN: { label: 'Chờ hoàn (Cứu đơn 24h)', cls: 'le-badge-danger', dot: 'is-danger' },
        RETURN_INITIATED: { label: 'Bắt đầu hoàn hàng', cls: 'le-badge-warning', dot: 'is-warning' },
        IN_RETURN_TRANSIT: { label: 'Đang hoàn hàng', cls: 'le-badge-warning', dot: 'is-warning' },
        RETURNED: { label: 'Đã hoàn về Shop', cls: 'le-badge-neutral', dot: '' },
        CANCELLED: { label: 'Đã hủy', cls: 'le-badge-neutral', dot: '' }
    };

    const ZONE_LABELS = {
        INTRA_PROVINCE: 'Nội tỉnh',
        SAME_REGION: 'Nội miền',
        INTER_REGION: 'Liên miền'
    };

    const FEE_PAYER_LABELS = {
        SENDER: 'Shop trả',
        RECEIVER: 'Người nhận trả'
    };

    const SETTLEMENT_STATUS_META = {
        DRAFT: { label: 'Bản nháp', cls: 'le-badge-neutral' },
        CONFIRMED: { label: 'Đã xác nhận', cls: 'le-badge-info' },
        PAID: { label: 'Đã thanh toán', cls: 'le-badge-success' }
    };

    const COD_TX_TYPE_LABELS = {
        COLLECTED_FROM_RECEIVER: 'Shipper thu tiền hộ',
        REMITTED_TO_HUB: 'Bưu cục xác nhận nhận quỹ',
        SETTLED_TO_SHOP: 'Thanh toán về Shop',
        ADJUSTMENT: 'Điều chỉnh số dư',
        REVERSAL: 'Hủy / Đảo giao dịch'
    };

    const COD_TX_TYPE_BADGE_CLS = {
        COLLECTED_FROM_RECEIVER: 'le-badge-warning',
        REMITTED_TO_HUB: 'le-badge-teal',
        SETTLED_TO_SHOP: 'le-badge-success',
        ADJUSTMENT: 'le-badge-info',
        REVERSAL: 'le-badge-danger'
    };

    const COD_DIRECTION_LABELS = {
        INCREASE: 'Tăng (+)',
        DECREASE: 'Giảm (−)'
    };

    let toastTimer = null;
    let readyPromise = null;
    let mutationQueue = Promise.resolve();

    function sortServiceTypes(list) {
        if (!Array.isArray(list)) return [];
        const order = { STANDARD: 0, EXPRESS: 1 };
        return list.slice().sort(function (a, b) {
            const oa = order[a && a.code] != null ? order[a.code] : 99;
            const ob = order[b && b.code] != null ? order[b.code] : 99;
            return oa - ob;
        });
    }

    function apiMutation(url, options) {
        const run = async function () {
            let res = await global.apiFetch(url, options);
            if (res.status === 403) {
                res = await global.apiFetch(url, options);
            }
            return res;
        };
        const next = mutationQueue.then(run, run);
        mutationQueue = next.catch(function () {});
        return next;
    }

    function whenReady() {
        return readyPromise || Promise.resolve();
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

    function formatNumber(val) {
        if (val == null || isNaN(Number(val))) return '0';
        return Math.round(Number(val)).toLocaleString('vi-VN');
    }

    function formatVnd(amount) {
        if (amount == null || isNaN(Number(amount))) return '0 đ';
        return Math.round(Number(amount)).toLocaleString('vi-VN') + ' đ';
    }

    function formatShortVnd(amount) {
        if (amount == null || isNaN(Number(amount))) return '0 đ';
        const n = Number(amount);
        if (Math.abs(n) >= 1000000) {
            const millions = (n / 1000000).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
            return millions + ' tr';
        }
        return formatVnd(n);
    }

    function formatDateTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
            const date = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
            return time + ' · ' + date;
        } catch (_) {
            return String(iso);
        }
    }

    function formatShortDateTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            const day = String(d.getDate()).padStart(2, '0');
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            return day + '/' + month + ' ' + hh + ':' + mm;
        } catch (_) {
            return String(iso);
        }
    }

    function renderStatusBadge(status, extraText) {
        const meta = STATUS_META[status] || { label: status || 'Không rõ', cls: 'le-badge-neutral' };
        const text = extraText ? meta.label + ' ' + extraText : meta.label;
        return '<span class="le-shop-badge ' + meta.cls + '">' + escapeHtml(text) + '</span>';
    }

    function renderSettlementStatusBadge(status) {
        const meta = SETTLEMENT_STATUS_META[status] || { label: status || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-shop-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function formatProvinceWard(addr) {
        if (!addr) return '—';
        const parts = [];
        if (addr.wardName) parts.push(addr.wardName);
        if (addr.provinceName) parts.push(addr.provinceName);
        return parts.length ? parts.join(', ') : '—';
    }

    function formatFullAddress(addr) {
        if (!addr) return '—';
        const parts = [];
        if (addr.streetDetail) parts.push(addr.streetDetail);
        if (addr.wardName) parts.push(addr.wardName);
        if (addr.provinceName) parts.push(addr.provinceName);
        return parts.length ? parts.join(', ') : (addr.rawText || '—');
    }

    function showToast(message, variant) {
        const banner = document.getElementById('shop-toast-banner');
        const textEl = document.getElementById('shop-toast-text');
        const iconEl = document.getElementById('shop-toast-icon');
        if (!banner || !textEl) return;

        textEl.textContent = message;
        if (iconEl) {
            const isErr = variant === 'error';
            iconEl.setAttribute('data-lucide', isErr ? 'alert-circle' : 'check-circle-2');
            iconEl.style.color = isErr ? '#FECACA' : '#BBF7D0';
            if (global.lucide) global.lucide.createIcons({ attrs: { 'stroke-width': 1.85 } });
        }
        banner.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            banner.hidden = true;
        }, 3200);
    }

    async function copyText(text, successMessage) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
            }
            showToast(successMessage || ('Đã sao chép ' + text));
        } catch (_) {
            showToast('Không thể sao chép vào clipboard', 'error');
        }
    }

    async function parseApiError(res) {
        try {
            const data = await res.json();
            return {
                status: res.status,
                code: data.errorCode || data.code || data.error || 'ERROR',
                message: data.message || ('Yêu cầu thất bại (' + res.status + ')'),
                fieldErrors: data.fieldErrors || null
            };
        } catch (_) {
            return {
                status: res.status,
                code: 'ERROR',
                message: 'Yêu cầu thất bại (' + res.status + ')',
                fieldErrors: null
            };
        }
    }

    function renderLucide() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons({ attrs: { 'stroke-width': 1.85 } });
        }
    }

    async function refreshSidebarRescueBadge() {
        const badges = document.querySelectorAll('[data-shop-rescue-badge]');
        if (!badges.length || typeof global.apiFetch !== 'function') return;
        try {
            const res = await global.apiFetch('/api/shop/shipments?status=ON_HOLD_FOR_RETURN&size=1');
            if (!res.ok) return;
            const page = await res.json();
            const count = typeof page.totalElements === 'number' ? page.totalElements : 0;
            badges.forEach(function (el) {
                if (count > 0) {
                    el.textContent = String(count);
                    el.classList.remove('d-none');
                } else {
                    el.classList.add('d-none');
                }
            });
        } catch (_) {
            // Silent fallback so badge fetch never disrupts page load
        }
    }

    async function openA6LabelModal(trackingCodeOrDetail) {
        const modalEl = document.getElementById('shopA6LabelModal');
        if (!modalEl || typeof bootstrap === 'undefined') return;

        let detail = null;
        if (typeof trackingCodeOrDetail === 'string') {
            try {
                const res = await global.apiFetch('/api/shop/shipments/code/' + encodeURIComponent(trackingCodeOrDetail));
                if (!res.ok) {
                    const err = await parseApiError(res);
                    showToast(err.message, 'error');
                    return;
                }
                detail = await res.json();
            } catch (_) {
                showToast('Không tải được thông tin nhãn vận đơn', 'error');
                return;
            }
        } else {
            detail = trackingCodeOrDetail;
        }

        if (!detail || !detail.shipment) return;
        const s = detail.shipment;

        const svcEl = document.getElementById('a6-service-badge');
        const barcodeImg = document.getElementById('a6-barcode-img');
        const qrImg = document.getElementById('a6-qr-img');
        const codeEl = document.getElementById('a6-tracking-code');
        const routeEl = document.getElementById('a6-route-code');
        const senderLineEl = document.getElementById('a6-sender-line');
        const senderAddrEl = document.getElementById('a6-sender-addr');
        const receiverLineEl = document.getElementById('a6-receiver-line');
        const receiverAddrEl = document.getElementById('a6-receiver-addr');
        const amountEl = document.getElementById('a6-amount-collect');
        const weightNoteEl = document.getElementById('a6-weight-note');

        if (svcEl) svcEl.textContent = (s.serviceTypeName || s.serviceTypeCode || 'TIÊU CHUẨN').toUpperCase();
        if (codeEl) codeEl.textContent = s.trackingCode || '—';
        if (routeEl) {
            const origin = s.originHubName || (s.pickupAddress && s.pickupAddress.provinceName) || 'Gốc';
            const dest = s.destHubName || (s.deliveryAddress && s.deliveryAddress.provinceName) || 'Đích';
            routeEl.textContent = origin + ' → ' + dest;
        }
        if (senderLineEl) senderLineEl.textContent = (s.senderName || '—') + ' · ' + (s.senderPhone || '—');
        if (senderAddrEl) senderAddrEl.textContent = formatFullAddress(s.pickupAddress);
        if (receiverLineEl) receiverLineEl.textContent = (s.receiverName || '—') + ' · ' + (s.receiverPhone || '—');
        if (receiverAddrEl) receiverAddrEl.textContent = formatFullAddress(s.deliveryAddress);
        const codEl = document.getElementById('a6-cod-amount');
        if (codEl) codEl.textContent = formatVnd(s.codAmount || 0);
        if (amountEl) amountEl.textContent = formatVnd(s.amountToCollect || 0);
        if (weightNoteEl) {
            const payerText = s.feePayer === 'RECEIVER' ? 'Người nhận trả cước' : 'Shop trả cước';
            weightNoteEl.textContent = 'KL tính cước: ' + formatNumber(s.chargeableWeightGram || 0) + 'g · ' + payerText;
        }
        if (barcodeImg) {
            barcodeImg.src = detail.barcodeBase64 ? ('data:image/png;base64,' + detail.barcodeBase64) : '';
            barcodeImg.style.display = detail.barcodeBase64 ? 'block' : 'none';
        }
        if (qrImg) {
            qrImg.src = detail.qrCodeBase64 ? ('data:image/png;base64,' + detail.qrCodeBase64) : '';
            qrImg.style.display = detail.qrCodeBase64 ? 'block' : 'none';
        }

        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
    }

    function initNotificationsDrawer() {
        const drawer = document.getElementById('shop-notif-drawer');
        if (!drawer) return;

        document.querySelectorAll('[data-open-notifications]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                drawer.hidden = false;
                renderLucide();
            });
        });

        document.querySelectorAll('[data-close-notifications]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                drawer.hidden = true;
            });
        });

        drawer.addEventListener('click', function (e) {
            if (e.target === drawer) {
                drawer.hidden = true;
            }
        });

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !drawer.hidden) {
                drawer.hidden = true;
            }
        });

        drawer.querySelectorAll('[data-notif-filter]').forEach(function (pill) {
            pill.addEventListener('click', function () {
                drawer.querySelectorAll('[data-notif-filter]').forEach(function (p) {
                    p.style.background = 'var(--le-surface-subtle)';
                    p.style.color = 'var(--le-ink-nav)';
                    p.classList.remove('fw-semibold');
                });
                pill.style.background = 'var(--le-on-surface)';
                pill.style.color = 'var(--le-surface)';
                pill.classList.add('fw-semibold');
            });
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        renderLucide();
        initNotificationsDrawer();
        readyPromise = refreshSidebarRescueBadge();

        document.querySelectorAll('[data-shop-logout]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (typeof global.authLogout === 'function') {
                    global.authLogout('/login?logged_out=1');
                }
            });
        });

        const a6ModalEl = document.getElementById('shopA6LabelModal');
        if (a6ModalEl) {
            a6ModalEl.addEventListener('show.bs.modal', function () {
                document.body.classList.remove('le-print-a4');
                document.body.classList.add('le-print-a6');
            });
            a6ModalEl.addEventListener('hidden.bs.modal', function () {
                document.body.classList.remove('le-print-a6');
            });
        }

        const printBtn = document.getElementById('btn-a6-print-now');
        if (printBtn) {
            printBtn.addEventListener('click', function () {
                document.body.classList.remove('le-print-a4');
                document.body.classList.add('le-print-a6');
                global.print();
            });
        }
    });

    global.shopCommon = {
        STATUS_META: STATUS_META,
        ZONE_LABELS: ZONE_LABELS,
        FEE_PAYER_LABELS: FEE_PAYER_LABELS,
        SETTLEMENT_STATUS_META: SETTLEMENT_STATUS_META,
        COD_TX_TYPE_LABELS: COD_TX_TYPE_LABELS,
        COD_TX_TYPE_BADGE_CLS: COD_TX_TYPE_BADGE_CLS,
        COD_DIRECTION_LABELS: COD_DIRECTION_LABELS,
        escapeHtml: escapeHtml,
        formatNumber: formatNumber,
        formatVnd: formatVnd,
        formatShortVnd: formatShortVnd,
        formatDateTime: formatDateTime,
        formatShortDateTime: formatShortDateTime,
        renderStatusBadge: renderStatusBadge,
        renderSettlementStatusBadge: renderSettlementStatusBadge,
        formatProvinceWard: formatProvinceWard,
        formatFullAddress: formatFullAddress,
        showToast: showToast,
        copyText: copyText,
        parseApiError: parseApiError,
        renderLucide: renderLucide,
        refreshSidebarRescueBadge: refreshSidebarRescueBadge,
        openA6LabelModal: openA6LabelModal,
        apiMutation: apiMutation,
        whenReady: whenReady,
        sortServiceTypes: sortServiceTypes
    };
})(window);

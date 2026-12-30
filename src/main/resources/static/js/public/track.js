(() => {
    const mainEl = document.getElementById('main-content');
    const form = document.getElementById('track-form');
    const input = document.getElementById('tracking-code');
    const retryBtn = document.getElementById('track-retry-btn');
    const copyBtn = document.getElementById('copy-code-btn');

    const stateEmpty = document.getElementById('track-state-empty');
    const stateLoading = document.getElementById('track-state-loading');
    const stateNotFound = document.getElementById('track-state-notfound');
    const stateResult = document.getElementById('track-state-result');
    const wsStatusEl = document.getElementById('res-ws-status');

    let stompClient = null;
    let subscribedCode = null;

    const STATUS_META = {
        CREATED: { label: 'Đã tạo đơn', pillClass: 'is-neutral' },
        PICKUP_ASSIGNED: { label: 'Đã gán Shipper lấy hàng', pillClass: 'is-neutral' },
        PICKED_UP: { label: 'Đã lấy hàng', pillClass: 'is-primary' },
        AT_ORIGIN_HUB: { label: 'Đã nhập Hub gốc', pillClass: 'is-primary' },
        IN_LINEHAUL: { label: 'Đang trung chuyển liên Hub', pillClass: 'is-primary' },
        AT_DEST_HUB: { label: 'Đã đến Hub đích', pillClass: 'is-primary' },
        OUT_FOR_DELIVERY: { label: 'Đang giao hàng', pillClass: 'is-primary' },
        DELIVERED: { label: 'Giao thành công', pillClass: 'is-success' },
        DELIVERY_FAILED: { label: 'Giao thất bại', pillClass: 'is-warning' },
        REFUSED: { label: 'Khách từ chối nhận', pillClass: 'is-warning' },
        ON_HOLD_FOR_RETURN: { label: 'Chờ hoàn hàng', pillClass: 'is-warning' },
        RETURN_INITIATED: { label: 'Bắt đầu chuyển hoàn', pillClass: 'is-warning' },
        IN_RETURN_TRANSIT: { label: 'Đang chuyển hoàn', pillClass: 'is-warning' },
        RETURNED: { label: 'Đã hoàn hàng', pillClass: 'is-neutral' },
        CANCELLED: { label: 'Đã hủy đơn', pillClass: 'is-neutral' }
    };

    function refreshIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    function formatDong(val) {
        const num = Number(val || 0);
        return new Intl.NumberFormat('vi-VN').format(Math.round(num)) + ' đ';
    }

    function formatGram(val) {
        if (val == null) return '—';
        return new Intl.NumberFormat('vi-VN').format(Number(val)) + ' gram';
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function showState(name) {
        stateEmpty.classList.toggle('d-none', name !== 'empty');
        stateLoading.classList.toggle('d-none', name !== 'loading');
        stateNotFound.classList.toggle('d-none', name !== 'notfound');
        stateResult.classList.toggle('d-none', name !== 'result');
        if (name !== 'result') {
            disconnectRealtime();
        }
    }

    function setWsBadge(connected, label) {
        if (!wsStatusEl) return;
        if (!label) {
            wsStatusEl.classList.add('d-none');
            return;
        }
        wsStatusEl.classList.remove('d-none', 'is-neutral', 'is-success');
        wsStatusEl.classList.add(connected ? 'is-success' : 'is-neutral');
        wsStatusEl.textContent = label;
    }

    function disconnectRealtime() {
        subscribedCode = null;
        if (stompClient) {
            try {
                stompClient.deactivate();
            } catch (_) {
                // ignore cleanup errors
            }
            stompClient = null;
        }
        setWsBadge(false, '');
    }

    async function refreshResultQuiet(code) {
        try {
            const resp = await fetch('/api/public/track/' + encodeURIComponent(code), {
                headers: { Accept: 'application/json' }
            });
            if (!resp.ok) return;
            const data = await resp.json();
            renderResult(data, true);
        } catch (_) {
            // Keep current view on transient refresh failure
        }
    }

    function connectRealtime(code) {
        if (!code || subscribedCode === code) return;
        disconnectRealtime();
        if (typeof window.SockJS !== 'function' || !window.StompJs || !window.StompJs.Client) {
            return;
        }
        subscribedCode = code;
        try {
            const client = new window.StompJs.Client({
                webSocketFactory: () => new window.SockJS('/ws'),
                reconnectDelay: 5000,
                onConnect: () => {
                    setWsBadge(true, 'Cập nhật trực tiếp');
                    client.subscribe('/topic/tracking/' + code, () => {
                        refreshResultQuiet(code);
                    });
                },
                onStompError: () => {
                    setWsBadge(false, '');
                },
                onWebSocketClose: () => {
                    if (subscribedCode === code) {
                        setWsBadge(false, '');
                    }
                }
            });
            stompClient = client;
            client.activate();
        } catch (_) {
            setWsBadge(false, '');
        }
    }

    function renderResult(data) {
        const isDelivered = data.currentStatus === 'DELIVERED';
        const meta = STATUS_META[data.currentStatus] || { label: data.currentStatus || 'Đang xử lý', pillClass: 'is-neutral' };

        document.getElementById('track-delivered-banner').classList.toggle('d-none', !isDelivered);
        if (isDelivered && data.deliveredAtFormatted) {
            document.getElementById('track-delivered-time').textContent = 'Thời gian hoàn tất: ' + data.deliveredAtFormatted;
        }

        const summaryCard = document.getElementById('track-summary-card');
        summaryCard.classList.toggle('is-delivered', isDelivered);

        document.getElementById('res-service').textContent = data.serviceTypeName || data.serviceTypeCode || 'Tiêu chuẩn';
        const statusPill = document.getElementById('res-status-pill');
        statusPill.className = 'le-status-pill ' + meta.pillClass;
        statusPill.textContent = meta.label;

        document.getElementById('res-code').textContent = data.trackingCode || '—';
        document.getElementById('res-created').textContent = data.createdAtFormatted || '—';
        document.getElementById('res-route').textContent = data.routeSummary || '—';
        document.getElementById('res-origin').textContent = data.originArea || '—';
        document.getElementById('res-dest').textContent = data.destArea || '—';
        document.getElementById('res-recipient').textContent = data.maskedReceiverName || '—';
        document.getElementById('res-phone').textContent = data.maskedReceiverPhone || '—';
        document.getElementById('res-weight').textContent = formatGram(data.weightGram);
        const codEl = document.getElementById('res-cod');
        if (codEl) codEl.textContent = 'Đăng nhập để xem';

        const step4Label = document.getElementById('res-step4-label');
        const step4Sub = document.getElementById('res-step4-sub');
        if (isDelivered) {
            step4Label.textContent = 'Đã giao thành công';
            step4Sub.textContent = data.deliveredAtFormatted || 'Hoàn tất giao hàng';
        } else {
            step4Label.textContent = 'Giao hàng';
            step4Sub.textContent = data.currentStatus === 'OUT_FOR_DELIVERY' ? 'Shipper đang giao tới bạn' : 'Giao chặng cuối';
        }

        const stepIdx = Number(data.stepIndex || 1);
        document.querySelectorAll('#track-stepper .le-step-item').forEach((item) => {
            const s = Number(item.getAttribute('data-step'));
            item.classList.remove('is-done', 'is-current', 'is-pending');
            if (isDelivered || s < stepIdx) {
                item.classList.add('is-done');
            } else if (s === stepIdx) {
                item.classList.add('is-current');
            } else {
                item.classList.add('is-pending');
            }
        });

        const timelineEl = document.getElementById('timeline-list');
        const events = Array.isArray(data.events) ? data.events : [];
        if (events.length === 0) {
            timelineEl.innerHTML = '<li class="is-latest"><span class="le-track-dot"></span><div class="fw-semibold">Chưa có sự kiện hành trình</div></li>';
        } else {
            timelineEl.innerHTML = events.map((ev, idx) => {
                const evMeta = STATUS_META[ev.status] || { label: ev.status || 'Cập nhật trạng thái' };
                const latestClass = idx === 0 ? (isDelivered ? 'is-latest is-delivered' : 'is-latest') : '';
                const titleColor = idx === 0 ? (isDelivered ? 'var(--le-success)' : 'var(--le-primary)') : 'var(--le-on-surface)';
                const loc = ev.location ? `<div class="mt-1" style="font-size:0.8rem;color:var(--le-muted);">${escapeHtml(ev.location)}</div>` : '';
                const note = ev.note ? `<p class="mt-1 mb-0" style="font-size:0.875rem;color:var(--le-ink-body);">${escapeHtml(ev.note)}</p>` : '';
                return `
                    <li class="${latestClass}">
                        <span class="le-track-dot"></span>
                        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
                            <span class="fw-bold" style="font-size:0.925rem;color:${titleColor};">${escapeHtml(evMeta.label)}</span>
                            <span style="font-size:0.78rem;font-variant-numeric:tabular-nums;color:var(--le-muted);">${escapeHtml(ev.occurredAtFormatted || '—')}</span>
                        </div>
                        ${loc}
                        ${note}
                    </li>
                `;
            }).join('');
        }

        showState('result');
        refreshIcons();
        if (data && data.trackingCode && !arguments[1]) {
            connectRealtime(data.trackingCode);
        }
    }

    async function lookupCode(rawCode, pushUrl) {
        const code = (rawCode || '').trim().toUpperCase();
        if (!code) {
            showState('empty');
            return;
        }
        input.value = code;
        if (pushUrl && window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState({}, '', '/track/' + encodeURIComponent(code));
        }

        showState('loading');
        try {
            const resp = await fetch('/api/public/track/' + encodeURIComponent(code), {
                headers: { Accept: 'application/json' }
            });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                document.getElementById('track-notfound-msg').textContent =
                    err.message || ('Không tìm thấy vận đơn với mã ' + code + '. Vui lòng kiểm tra lại.');
                showState('notfound');
                refreshIcons();
                return;
            }
            const data = await resp.json();
            renderResult(data);
        } catch (err) {
            document.getElementById('track-notfound-msg').textContent =
                'Không thể kết nối tới máy chủ tra cứu. Vui lòng thử lại sau giây lát.';
            showState('notfound');
            refreshIcons();
        }
    }

    if (form) {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            lookupCode(input.value, true);
        });
    }

    if (retryBtn) {
        retryBtn.addEventListener('click', () => {
            input.value = '';
            input.focus();
            showState('empty');
        });
    }

    if (copyBtn) {
        copyBtn.addEventListener('click', () => {
            const code = document.getElementById('res-code').textContent;
            if (code && code !== '—' && navigator.clipboard) {
                navigator.clipboard.writeText(code).then(() => {
                    copyBtn.innerHTML = '<i data-lucide="check" style="width:14px;height:14px;color:var(--le-success);"></i>';
                    refreshIcons();
                    setTimeout(() => {
                        copyBtn.innerHTML = '<i data-lucide="copy" style="width:14px;height:14px;"></i>';
                        refreshIcons();
                    }, 1500);
                });
            }
        });
    }

    refreshIcons();
    window.addEventListener('beforeunload', disconnectRealtime);
    const initialCode = mainEl ? (mainEl.getAttribute('data-initial-code') || '').trim() : '';
    if (initialCode) {
        lookupCode(initialCode, false);
    } else {
        showState('empty');
    }
})();

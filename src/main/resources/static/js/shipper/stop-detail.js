(function (global) {
    'use strict';

    const common = global.shipperCommon;
    const MAX_POD_BYTES = 5 * 1024 * 1024;
    const ALLOWED_POD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    const DEFAULT_FAIL_REASONS = [
        'RECEIVER_ABSENT',
        'CUSTOMER_UNREACHABLE',
        'RESCHEDULE_REQUESTED',
        'WRONG_ADDRESS',
        'WRONG_PHONE',
        'COD_DISPUTE',
        'OTHER'
    ];
    const REFUSE_REASONS = [
        'RECEIVER_REFUSED',
        'COD_DISPUTE',
        'DAMAGED_PACKAGE',
        'WRONG_ADDRESS',
        'OTHER'
    ];

    const state = {
        stopId: null,
        stop: null,
        balance: null,
        failureReasons: DEFAULT_FAIL_REASONS.slice(),
        uploadedPodUrl: null,
        isUploadingPod: false,
        gps: { lat: null, lng: null },
        sigPad: null
    };

    function createSignaturePad(canvas, placeholderEl) {
        const ctx = canvas.getContext('2d');
        let drawing = false;
        let hasStroke = false;
        let lastX = 0;
        let lastY = 0;

        function setupCanvas() {
            const rect = canvas.getBoundingClientRect();
            const ratio = Math.max(global.devicePixelRatio || 1, 1);
            const width = Math.max(Math.round(rect.width), 280);
            const height = Math.max(Math.round(rect.height), 170);

            if (canvas.width === width * ratio && canvas.height === height * ratio) {
                return;
            }
            const snapshot = hasStroke ? canvas.toDataURL('image/png') : null;
            canvas.width = width * ratio;
            canvas.height = height * ratio;
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.lineWidth = 2.4;
            ctx.strokeStyle = '#172033';

            if (snapshot) {
                const img = new Image();
                img.onload = function () {
                    ctx.drawImage(img, 0, 0, width, height);
                };
                img.src = snapshot;
            }
        }

        function getPoint(e) {
            const rect = canvas.getBoundingClientRect();
            return {
                x: e.clientX - rect.left,
                y: e.clientY - rect.top
            };
        }

        function onPointerDown(e) {
            e.preventDefault();
            setupCanvas();
            canvas.setPointerCapture(e.pointerId);
            const p = getPoint(e);
            drawing = true;
            lastX = p.x;
            lastY = p.y;
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            ctx.lineTo(lastX + 0.1, lastY + 0.1);
            ctx.stroke();
            if (!hasStroke) {
                hasStroke = true;
                if (placeholderEl) placeholderEl.classList.add('d-none');
            }
        }

        function onPointerMove(e) {
            if (!drawing) return;
            e.preventDefault();
            const p = getPoint(e);
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            lastX = p.x;
            lastY = p.y;
        }

        function onPointerUp(e) {
            if (!drawing) return;
            drawing = false;
            try {
                canvas.releasePointerCapture(e.pointerId);
            } catch (_) {}
        }

        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('pointercancel', onPointerUp);

        global.addEventListener('resize', () => {
            if (canvas.offsetParent !== null) {
                setupCanvas();
            }
        });

        return {
            resize: setupCanvas,
            clear: function () {
                const rect = canvas.getBoundingClientRect();
                ctx.clearRect(0, 0, rect.width || canvas.width, rect.height || canvas.height);
                hasStroke = false;
                if (placeholderEl) placeholderEl.classList.remove('d-none');
            },
            exportDataUrl: function () {
                if (!hasStroke) return null;
                let dataUrl = canvas.toDataURL('image/png');
                if (dataUrl.length > 260000) {
                    dataUrl = canvas.toDataURL('image/jpeg', 0.82);
                }
                return dataUrl.length <= 262144 ? dataUrl : null;
            }
        };
    }

    function isStopActionable(stop) {
        if (!stop) return false;
        const activeStop = stop.stopStatus === 'PENDING' || stop.stopStatus === 'ARRIVED';
        return activeStop && stop.shipmentStatus === 'OUT_FOR_DELIVERY';
    }

    function updateDeliverButtonState() {
        const btn = document.getElementById('btn-confirm-deliver');
        if (!btn) return;
        const lockedByHandover = Boolean(state.balance && state.balance.hasOpenHandover);
        btn.disabled = lockedByHandover || state.isUploadingPod;
    }

    function renderPodPreview(url) {
        const dropzone = document.getElementById('pod-dropzone');
        const emptyEl = document.getElementById('pod-dropzone-empty');
        const imgEl = document.getElementById('pod-preview-img');
        const statusEl = document.getElementById('pod-upload-status');
        const zoomBtn = document.getElementById('btn-pod-zoom-active');

        if (url) {
            dropzone.classList.add('has-image');
            emptyEl.classList.add('d-none');
            imgEl.src = url;
            imgEl.classList.remove('d-none');
            statusEl.className = 'le-sh-badge le-sh-badge-success';
            statusEl.textContent = 'Đã tải ảnh e-POD';
            zoomBtn.classList.remove('d-none');
        } else {
            dropzone.classList.remove('has-image');
            emptyEl.classList.remove('d-none');
            imgEl.removeAttribute('src');
            imgEl.classList.add('d-none');
            statusEl.className = 'le-sh-badge le-sh-badge-neutral';
            statusEl.textContent = 'Chưa chụp ảnh';
            zoomBtn.classList.add('d-none');
        }
    }

    function openLightbox(url) {
        if (!url) return;
        const img = document.getElementById('pod-lightbox-img');
        img.src = url;
        bootstrap.Modal.getOrCreateInstance(document.getElementById('podLightboxModal')).show();
    }

    function renderStop() {
        const stop = state.stop;
        if (!stop) return;

        document.getElementById('stop-loading').classList.add('d-none');
        document.getElementById('stop-error').classList.add('d-none');
        document.getElementById('stop-content').classList.remove('d-none');

        const topCopyBtn = document.getElementById('btn-copy-tracking');
        topCopyBtn.classList.remove('d-none');
        document.getElementById('top-tracking-code').textContent = stop.trackingCode || '—';

        const meta = common.STOP_STATUS_META[stop.stopStatus] || common.STOP_STATUS_META.PENDING;
        const seqCircle = document.getElementById('stop-seq-circle');
        seqCircle.textContent = '#' + (stop.stopSequence != null ? stop.stopSequence : '1');
        seqCircle.className = 'le-sh-seq-circle ' + (meta.seqCls || '');

        document.getElementById('stop-tracking-heading').textContent = stop.trackingCode || '—';

        const statusBadge = document.getElementById('stop-status-badge');
        statusBadge.className = 'le-sh-badge ' + meta.cls;
        statusBadge.textContent = meta.label;

        const metaBits = [];
        const tw = common.formatTimeWindow(stop.timeWindowStartMin, stop.timeWindowEndMin);
        if (tw) {
            metaBits.push(`<span><i data-lucide="clock" style="width:12px;height:12px;"></i> Khung giờ ${common.escapeHtml(tw)}</span>`);
        }
        if (stop.attemptCount != null) {
            metaBits.push(`<span>Lần giao #${Number(stop.attemptCount) + (isStopActionable(stop) ? 1 : 0)}</span>`);
        }
        if (stop.rescueCount > 0) {
            metaBits.push(`<span class="text-warning fw-semibold">Hỗ trợ cứu đơn (${stop.rescueCount})</span>`);
        }
        document.getElementById('stop-meta-line').innerHTML = metaBits.join('<span>·</span>');

        // COD Collection Card
        const expectedCod = Number(stop.expectedCodAmount || 0);
        const codCard = document.getElementById('cod-collect-card');
        const expectedEl = document.getElementById('stop-expected-cod');
        expectedEl.textContent = expectedCod > 0 ? common.formatVnd(expectedCod) : '0 đ (Không thu tiền)';
        if (expectedCod > 0) {
            codCard.style.background = 'var(--le-rose-tint)';
            codCard.style.borderColor = 'var(--le-rose-line)';
            expectedEl.style.color = 'var(--le-primary-hover)';
        } else {
            codCard.style.background = 'var(--le-surface)';
            codCard.style.borderColor = 'var(--le-outline)';
            expectedEl.style.color = 'var(--le-success)';
        }

        document.getElementById('stop-cod-amount').textContent = common.formatVnd(stop.codAmount || 0);
        document.getElementById('stop-shipping-fee').textContent = common.formatVnd(stop.shippingFee || 0);

        const feePayerBadge = document.getElementById('stop-fee-payer-badge');
        if (stop.feePayer === 'RECEIVER') {
            feePayerBadge.className = 'le-sh-badge le-sh-badge-warning';
            feePayerBadge.textContent = 'Người nhận trả cước';
        } else {
            feePayerBadge.className = 'le-sh-badge le-sh-badge-neutral';
            feePayerBadge.textContent = 'Shop trả cước';
        }

        // Receiver Info
        document.getElementById('stop-receiver-name').textContent = stop.receiverName || 'Khách nhận hàng';
        document.getElementById('stop-receiver-phone').textContent = stop.receiverPhone || 'Chưa có SĐT';
        document.getElementById('stop-delivery-address').textContent = common.formatAddress(stop.deliveryAddress);

        const telHref = common.buildTelHref(stop.receiverPhone);
        const callBtn = document.getElementById('btn-call-receiver');
        if (telHref) {
            callBtn.href = telHref;
            callBtn.classList.remove('disabled');
            callBtn.removeAttribute('aria-disabled');
        } else {
            callBtn.href = 'javascript:void(0)';
            callBtn.classList.add('disabled');
            callBtn.setAttribute('aria-disabled', 'true');
        }
        document.getElementById('btn-map-receiver').href = common.buildMapsUrl(stop.deliveryAddress);

        // Sender Info
        document.getElementById('stop-sender-summary').textContent = stop.senderName || '—';
        document.getElementById('stop-sender-name').textContent = stop.senderName || '—';
        document.getElementById('stop-sender-phone').textContent = stop.senderPhone || '—';
        document.getElementById('stop-pickup-address').textContent = common.formatAddress(stop.pickupAddress);

        const actionable = isStopActionable(stop);
        const handoverWarn = document.getElementById('stop-handover-warning');
        const activeSection = document.getElementById('section-active-epod');
        const completedSection = document.getElementById('section-completed-result');
        const stickyBar = document.getElementById('stop-sticky-bar');
        const mainEl = document.getElementById('main-content');

        handoverWarn.classList.toggle('d-none', !(actionable && state.balance && state.balance.hasOpenHandover));

        if (actionable) {
            activeSection.classList.remove('d-none');
            completedSection.classList.add('d-none');
            stickyBar.classList.remove('d-none');
            mainEl.classList.add('has-sticky-actions');

            state.uploadedPodUrl = stop.podImageUrl || state.uploadedPodUrl || null;
            renderPodPreview(state.uploadedPodUrl);

            const deliverLabel = expectedCod > 0
                ? `Xác nhận Giao thành công · Thu ${common.formatVnd(expectedCod)}`
                : 'Xác nhận Giao thành công';
            document.getElementById('btn-confirm-deliver-label').textContent = deliverLabel;

            updateDeliverButtonState();
            if (state.sigPad) {
                requestAnimationFrame(() => state.sigPad.resize());
            }
        } else {
            activeSection.classList.add('d-none');
            completedSection.classList.remove('d-none');
            stickyBar.classList.add('d-none');
            mainEl.classList.remove('has-sticky-actions');

            renderCompletedSummary(stop);
        }

        common.refreshIcons();
    }

    function renderCompletedSummary(stop) {
        const banner = document.getElementById('completed-banner');
        const icon = document.getElementById('completed-banner-icon');
        const title = document.getElementById('completed-banner-title');
        const desc = document.getElementById('completed-banner-desc');

        const arrivedStr = stop.actualArrivalAt ? common.formatDateTime(stop.actualArrivalAt) : null;
        const reasonText = stop.failureReasonCode
            ? (common.FAILURE_REASON_LABELS[stop.failureReasonCode] || stop.failureReasonCode)
            : null;

        if (stop.stopStatus === 'DELIVERED') {
            banner.className = 'le-sh-success-banner d-flex align-items-start gap-2';
            icon.setAttribute('data-lucide', 'check-circle-2');
            title.textContent = 'Đơn hàng đã giao thành công';
            desc.textContent = arrivedStr ? `Thời điểm giao: ${arrivedStr}` : 'Đã cập nhật trạng thái hoàn tất.';
        } else if (stop.stopStatus === 'REFUSED') {
            banner.className = 'le-sh-rose-banner d-flex align-items-start gap-2';
            icon.setAttribute('data-lucide', 'x-circle');
            title.textContent = 'Người nhận từ chối nhận hàng';
            desc.textContent = [reasonText ? `Lý do: ${reasonText}` : null, arrivedStr ? `Lúc ${arrivedStr}` : null]
                .filter(Boolean).join(' · ') || 'Đơn chuyển sang quy trình trả hoàn về Shop.';
        } else if (stop.stopStatus === 'FAILED') {
            banner.className = 'le-sh-warn-banner d-flex align-items-start gap-2';
            icon.setAttribute('data-lucide', 'alert-triangle');
            title.textContent = 'Giao hàng thất bại';
            desc.textContent = [reasonText ? `Lý do: ${reasonText}` : null, arrivedStr ? `Lúc ${arrivedStr}` : null]
                .filter(Boolean).join(' · ') || 'Đơn sẽ được điều phối giao lại hoặc bàn giao về Hub.';
        } else {
            banner.className = 'le-sh-warn-banner d-flex align-items-start gap-2';
            icon.setAttribute('data-lucide', 'info');
            title.textContent = 'Điểm dừng không còn ở trạng thái đang giao';
            desc.textContent = `Trạng thái điểm dừng: ${stop.stopStatus} · Trạng thái đơn: ${stop.shipmentStatus || '—'}`;
        }

        const storedPodCard = document.getElementById('stored-pod-card');
        const storedPodImg = document.getElementById('stored-pod-img');
        if (stop.podImageUrl) {
            storedPodImg.src = stop.podImageUrl;
            storedPodCard.classList.remove('d-none');
        } else {
            storedPodCard.classList.add('d-none');
        }

        const storedSigCard = document.getElementById('stored-sig-card');
        const storedSigBody = document.getElementById('stored-sig-body');
        if (stop.podReceiverSignature) {
            if (String(stop.podReceiverSignature).startsWith('data:image/')) {
                storedSigBody.innerHTML = `<img src="${common.escapeHtml(stop.podReceiverSignature)}" alt="Chữ ký người nhận" style="max-width:100%;max-height:170px;object-fit:contain;">`;
            } else {
                storedSigBody.innerHTML = `<div class="fw-semibold py-2" style="font-size:14px;color:var(--le-on-surface);">${common.escapeHtml(stop.podReceiverSignature)}</div>`;
            }
            storedSigCard.classList.remove('d-none');
        } else {
            storedSigCard.classList.add('d-none');
        }
    }

    function renderReasonRadioCards(containerId, inputName, reasons, defaultCode) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.innerHTML = reasons.map((code) => {
            const label = common.FAILURE_REASON_LABELS[code] || code;
            const checked = code === defaultCode ? ' checked' : '';
            return `
                <label class="le-sh-reason-card">
                    <input type="radio" name="${inputName}" value="${common.escapeHtml(code)}"${checked}>
                    <span>${common.escapeHtml(label)}</span>
                </label>
            `;
        }).join('');
    }

    async function refreshGps() {
        const statusEl = document.getElementById('gps-status-text');
        if (statusEl) statusEl.textContent = 'Đang xác định tọa độ GPS...';
        const coords = await common.getCurrentGps(3500);
        state.gps = coords;
        if (statusEl) {
            if (coords.lat != null && coords.lng != null) {
                statusEl.textContent = `GPS sẵn sàng: ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
            } else {
                statusEl.textContent = 'Không lấy được GPS (vẫn có thể xác nhận giao hàng)';
            }
        }
    }

    async function handlePodFileSelected(file) {
        if (!file) return;
        if (!ALLOWED_POD_TYPES.includes(file.type)) {
            common.showToast('Chỉ chấp nhận ảnh JPG, PNG hoặc WebP.', 'error');
            return;
        }
        if (file.size > MAX_POD_BYTES) {
            common.showToast('Ảnh e-POD vượt quá giới hạn 5MB. Vui lòng chọn ảnh nhẹ hơn.', 'error');
            return;
        }

        const uploadingBar = document.getElementById('pod-uploading-bar');
        state.isUploadingPod = true;
        uploadingBar.classList.remove('d-none');
        updateDeliverButtonState();

        try {
            const fd = new FormData();
            fd.append('file', file);
            const resp = await global.apiFetch(`/api/shipper/stops/${encodeURIComponent(state.stopId)}/pod`, {
                method: 'POST',
                body: fd
            });
            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Tải ảnh e-POD thất bại.');
                common.showToast(msg, 'error');
                return;
            }
            const data = await resp.json();
            state.uploadedPodUrl = data.podImageUrl;
            renderPodPreview(state.uploadedPodUrl);
            common.showToast('Đã tải ảnh bằng chứng e-POD thành công.');
        } catch (_) {
            common.showToast('Lỗi kết nối khi tải ảnh e-POD.', 'error');
        } finally {
            state.isUploadingPod = false;
            uploadingBar.classList.add('d-none');
            updateDeliverButtonState();
            common.refreshIcons();
        }
    }

    async function submitDeliver() {
        if (!state.stop) return;
        const btn = document.getElementById('btn-confirm-deliver');
        btn.disabled = true;

        try {
            const gps = (state.gps.lat != null && state.gps.lng != null)
                ? state.gps
                : await common.getCurrentGps(1500);
            const sigData = state.sigPad ? state.sigPad.exportDataUrl() : null;
            const note = (document.getElementById('deliver-note').value || '').trim();

            const resp = await global.apiFetch(`/api/shipper/stops/${encodeURIComponent(state.stopId)}/deliver`, {
                method: 'POST',
                body: JSON.stringify({
                    podImageUrl: state.uploadedPodUrl || null,
                    podReceiverSignature: sigData || null,
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                })
            });

            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Không thể xác nhận giao hàng.');
                common.showToast(msg, 'error');
                return;
            }

            state.stop = await resp.json();
            common.showToast('Đã xác nhận giao hàng thành công!');
            const shellState = await common.hydrateShipperShell();
            if (shellState && shellState.balance) {
                state.balance = shellState.balance;
            }
            renderStop();
        } catch (_) {
            common.showToast('Lỗi kết nối khi xác nhận giao hàng.', 'error');
        } finally {
            updateDeliverButtonState();
        }
    }

    async function submitFail() {
        const selected = document.querySelector('input[name="failReasonCode"]:checked');
        if (!selected) {
            common.showToast('Vui lòng chọn lý do giao thất bại.', 'error');
            return;
        }
        const btn = document.getElementById('btn-submit-fail');
        btn.disabled = true;

        try {
            const gps = (state.gps.lat != null && state.gps.lng != null)
                ? state.gps
                : await common.getCurrentGps(1500);
            const note = (document.getElementById('fail-stop-note').value || '').trim();

            const resp = await global.apiFetch(`/api/shipper/stops/${encodeURIComponent(state.stopId)}/fail`, {
                method: 'POST',
                body: JSON.stringify({
                    reasonCode: selected.value,
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                })
            });

            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Không thể báo giao thất bại.');
                common.showToast(msg, 'error');
                return;
            }

            state.stop = await resp.json();
            bootstrap.Modal.getOrCreateInstance(document.getElementById('failStopModal')).hide();
            common.showToast('Đã ghi nhận giao hàng thất bại.');
            renderStop();
        } catch (_) {
            common.showToast('Lỗi kết nối khi gửi báo cáo thất bại.', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function submitRefuse() {
        const selected = document.querySelector('input[name="refuseReasonCode"]:checked');
        const btn = document.getElementById('btn-submit-refuse');
        btn.disabled = true;

        try {
            const gps = (state.gps.lat != null && state.gps.lng != null)
                ? state.gps
                : await common.getCurrentGps(1500);
            const note = (document.getElementById('refuse-stop-note').value || '').trim();

            const resp = await global.apiFetch(`/api/shipper/stops/${encodeURIComponent(state.stopId)}/refuse`, {
                method: 'POST',
                body: JSON.stringify({
                    reasonCode: selected ? selected.value : 'RECEIVER_REFUSED',
                    note: note || null,
                    lat: gps.lat,
                    lng: gps.lng
                })
            });

            if (!resp.ok) {
                const msg = await common.extractError(resp, 'Không thể ghi nhận khách từ chối.');
                common.showToast(msg, 'error');
                return;
            }

            state.stop = await resp.json();
            bootstrap.Modal.getOrCreateInstance(document.getElementById('refuseStopModal')).hide();
            common.showToast('Đã ghi nhận khách từ chối nhận hàng.');
            renderStop();
        } catch (_) {
            common.showToast('Lỗi kết nối khi gửi báo cáo từ chối.', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function loadStopDetail() {
        document.getElementById('stop-loading').classList.remove('d-none');
        document.getElementById('stop-error').classList.add('d-none');
        document.getElementById('stop-content').classList.add('d-none');
        document.getElementById('stop-sticky-bar').classList.add('d-none');

        try {
            const [stopResp, balResp, reasonResp] = await Promise.all([
                global.apiFetch(`/api/shipper/stops/${encodeURIComponent(state.stopId)}`),
                global.apiFetch('/api/shipper/cod/balance').catch(() => null),
                global.apiFetch('/api/public/failure-reasons').catch(() => null)
            ]);

            if (!stopResp.ok) {
                const msg = await common.extractError(stopResp, 'Không tìm thấy điểm dừng hoặc bạn không có quyền truy cập.');
                document.getElementById('stop-loading').classList.add('d-none');
                document.getElementById('stop-error').classList.remove('d-none');
                document.getElementById('stop-error-msg').textContent = msg;
                common.refreshIcons();
                return;
            }

            state.stop = await stopResp.json();
            state.balance = balResp && balResp.ok ? await balResp.json().catch(() => null) : null;

            if (reasonResp && reasonResp.ok) {
                const reasons = await reasonResp.json().catch(() => null);
                if (Array.isArray(reasons) && reasons.length > 0) {
                    state.failureReasons = reasons;
                }
            }

            renderReasonRadioCards('fail-reasons-list', 'failReasonCode', state.failureReasons, 'RECEIVER_ABSENT');
            renderReasonRadioCards('refuse-reasons-list', 'refuseReasonCode', REFUSE_REASONS, 'RECEIVER_REFUSED');

            renderStop();
            if (isStopActionable(state.stop)) {
                refreshGps();
            }
        } catch (_) {
            document.getElementById('stop-loading').classList.add('d-none');
            document.getElementById('stop-error').classList.remove('d-none');
            document.getElementById('stop-error-msg').textContent = 'Lỗi kết nối khi tải điểm dừng.';
            common.refreshIcons();
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        state.stopId = mainEl ? mainEl.getAttribute('data-stop-id') : null;

        const sigCanvas = document.getElementById('pod-sig-canvas');
        const sigPlaceholder = document.getElementById('pod-sig-placeholder');
        if (sigCanvas) {
            state.sigPad = createSignaturePad(sigCanvas, sigPlaceholder);
        }

        document.getElementById('btn-stop-refresh').addEventListener('click', loadStopDetail);
        document.getElementById('btn-stop-retry').addEventListener('click', loadStopDetail);

        document.getElementById('btn-copy-tracking').addEventListener('click', function () {
            if (!state.stop || !state.stop.trackingCode) return;
            if (navigator.clipboard) {
                navigator.clipboard.writeText(state.stop.trackingCode)
                    .then(() => common.showToast('Đã sao chép mã vận đơn ' + state.stop.trackingCode))
                    .catch(() => {});
            }
        });

        const cameraInput = document.getElementById('pod-camera-input');
        const galleryInput = document.getElementById('pod-gallery-input');

        document.getElementById('pod-dropzone').addEventListener('click', function () {
            if (state.uploadedPodUrl) {
                openLightbox(state.uploadedPodUrl);
            } else {
                cameraInput.click();
            }
        });
        document.getElementById('pod-dropzone').addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                cameraInput.click();
            }
        });

        document.getElementById('btn-pod-camera').addEventListener('click', () => cameraInput.click());
        document.getElementById('btn-pod-gallery').addEventListener('click', () => galleryInput.click());
        document.getElementById('btn-pod-zoom-active').addEventListener('click', () => openLightbox(state.uploadedPodUrl));

        cameraInput.addEventListener('change', function () {
            if (this.files && this.files[0]) handlePodFileSelected(this.files[0]);
            this.value = '';
        });
        galleryInput.addEventListener('change', function () {
            if (this.files && this.files[0]) handlePodFileSelected(this.files[0]);
            this.value = '';
        });

        document.getElementById('btn-stored-pod-zoom').addEventListener('click', () => {
            if (state.stop && state.stop.podImageUrl) openLightbox(state.stop.podImageUrl);
        });
        document.getElementById('stored-pod-img').addEventListener('click', () => {
            if (state.stop && state.stop.podImageUrl) openLightbox(state.stop.podImageUrl);
        });

        document.getElementById('btn-sig-clear').addEventListener('click', () => {
            if (state.sigPad) state.sigPad.clear();
        });
        document.getElementById('btn-refresh-gps').addEventListener('click', refreshGps);

        document.getElementById('btn-confirm-deliver').addEventListener('click', submitDeliver);
        document.getElementById('btn-open-fail-modal').addEventListener('click', () => {
            document.getElementById('fail-stop-note').value = '';
            bootstrap.Modal.getOrCreateInstance(document.getElementById('failStopModal')).show();
        });
        document.getElementById('btn-open-refuse-modal').addEventListener('click', () => {
            document.getElementById('refuse-stop-note').value = '';
            bootstrap.Modal.getOrCreateInstance(document.getElementById('refuseStopModal')).show();
        });

        document.getElementById('btn-submit-fail').addEventListener('click', submitFail);
        document.getElementById('btn-submit-refuse').addEventListener('click', submitRefuse);

        if (state.stopId) {
            loadStopDetail();
        }
    });
})(window);

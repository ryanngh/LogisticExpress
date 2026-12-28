(function (global) {
    'use strict';

    const STATUS_META = {
        CREATED: { label: 'Mới tạo', cls: 'le-badge-neutral' },
        PICKUP_ASSIGNED: { label: 'Cần lấy hàng', cls: 'le-badge-info' },
        PICKED_UP: { label: 'Đã lấy · Chờ giao Hub', cls: 'le-badge-teal' },
        AT_ORIGIN_HUB: { label: 'Tại bưu cục gốc', cls: 'le-badge-teal' },
        IN_LINEHAUL: { label: 'Đang trung chuyển', cls: 'le-badge-info' },
        AT_DEST_HUB: { label: 'Tại bưu cục đích', cls: 'le-badge-teal' },
        OUT_FOR_DELIVERY: { label: 'Đang đi giao', cls: 'le-badge-danger' },
        DELIVERED: { label: 'Giao thành công', cls: 'le-badge-success' },
        DELIVERY_FAILED: { label: 'Giao thất bại', cls: 'le-badge-warning' },
        REFUSED: { label: 'Khách từ chối', cls: 'le-badge-danger' },
        ON_HOLD_FOR_RETURN: { label: 'Chờ hoàn (Cứu đơn 24h)', cls: 'le-badge-danger' },
        RETURN_INITIATED: { label: 'Chờ xuất hoàn', cls: 'le-badge-warning' },
        IN_RETURN_TRANSIT: { label: 'Cần trả về Shop', cls: 'le-badge-warning' },
        RETURNED: { label: 'Đã hoàn về Shop', cls: 'le-badge-success' },
        CANCELLED: { label: 'Đã hủy', cls: 'le-badge-neutral' }
    };

    const STOP_STATUS_META = {
        PENDING: { label: 'Chờ giao', cls: 'le-badge-danger' },
        ARRIVED: { label: 'Đã đến điểm giao', cls: 'le-badge-info' },
        DELIVERED: { label: 'Đã giao', cls: 'le-badge-success' },
        FAILED: { label: 'Thất bại', cls: 'le-badge-warning' },
        REFUSED: { label: 'Từ chối nhận', cls: 'le-badge-danger' },
        SKIPPED: { label: 'Đã trả kho cuối ca', cls: 'le-badge-neutral' }
    };

    const ROUTE_STATUS_META = {
        PLANNED: { label: 'Chờ xuất tuyến', cls: 'le-badge-info' },
        IN_PROGRESS: { label: 'Đang chạy tuyến', cls: 'le-badge-teal' },
        COMPLETED: { label: 'Hoàn tất điểm dừng', cls: 'le-badge-success' },
        HANDED_OVER: { label: 'Đã bàn giao cuối ca', cls: 'le-badge-neutral' }
    };

    const FAILURE_REASONS = {
        RECEIVER_ABSENT: 'Khách vắng nhà / Chưa nhận được',
        CUSTOMER_UNREACHABLE: 'Không liên lạc được (Thuê bao / Tắt máy)',
        RESCHEDULE_REQUESTED: 'Khách hẹn giao lại ca sau',
        WRONG_ADDRESS: 'Sai địa chỉ giao hàng',
        WRONG_PHONE: 'Sai số điện thoại người nhận',
        RECEIVER_REFUSED: 'Khách từ chối nhận hàng',
        COD_DISPUTE: 'Khách không đồng ý số tiền COD',
        DAMAGED_PACKAGE: 'Kiện hàng móp méo / hư hỏng ngoại quan',
        INCOMPLETE_ORDER: 'Khách báo thiếu hàng / sai mẫu',
        OTHER: 'Lý do phát sinh khác'
    };

    const COD_TX_META = {
        COLLECTED_FROM_RECEIVER: { label: 'Thu COD từ người nhận', cls: 'le-badge-warning', sign: '+' },
        REMITTED_TO_HUB: { label: 'Đã nộp quỹ Bưu cục', cls: 'le-badge-success', sign: '−' },
        SETTLED_TO_SHOP: { label: 'Đối soát trả Shop', cls: 'le-badge-teal', sign: '' },
        ADJUSTMENT: { label: 'Bút toán điều chỉnh', cls: 'le-badge-info', sign: '' },
        REVERSAL: { label: 'Đảo bút toán', cls: 'le-badge-danger', sign: '' }
    };

    const SHIFT_START_MINUTES = 8 * 60; // 08:00 default shift start per AGENTS.md § 4.5

    let toastTimer = null;
    let mutationQueue = Promise.resolve();
    let scannerStream = null;
    let scannerRafId = null;
    let scannerCallback = null;

    function renderLucide() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons({ attrs: { 'stroke-width': 1.9 } });
        }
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

    function formatVnd(amount) {
        if (amount == null || isNaN(Number(amount))) return '0 đ';
        return Math.round(Number(amount)).toLocaleString('vi-VN') + ' đ';
    }

    function formatWeight(gram) {
        if (gram == null || isNaN(Number(gram))) return '—';
        const g = Number(gram);
        if (g >= 1000) {
            return (g / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' kg';
        }
        return Math.round(g).toLocaleString('vi-VN') + ' g';
    }

    function minutesToClock(offsetMin) {
        if (offsetMin == null || isNaN(Number(offsetMin))) return null;
        const total = SHIFT_START_MINUTES + Math.max(0, Math.round(Number(offsetMin)));
        const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
        const mm = String(total % 60).padStart(2, '0');
        return hh + ':' + mm;
    }

    function minuteOfDayToClock(minuteOfDay) {
        if (minuteOfDay == null || isNaN(Number(minuteOfDay))) return null;
        const total = Math.max(0, Math.round(Number(minuteOfDay)));
        const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
        const mm = String(total % 60).padStart(2, '0');
        return hh + ':' + mm;
    }

    function formatTimeWindow(startMin, endMin) {
        if (startMin == null && endMin == null) return null;
        const shiftEndMin = SHIFT_START_MINUTES + 600;
        const s = Number(startMin ?? SHIFT_START_MINUTES);
        const e = Number(endMin ?? shiftEndMin);
        if (s <= SHIFT_START_MINUTES && e >= shiftEndMin) return null; // Full shift default -> no special badge clutter
        return (minuteOfDayToClock(s) || '08:00') + '–' + (minuteOfDayToClock(e) || '18:00');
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

    function formatFullAddress(addr) {
        if (!addr) return '—';
        const parts = [];
        if (addr.streetDetail) parts.push(addr.streetDetail);
        if (addr.wardName) parts.push(addr.wardName);
        if (addr.provinceName) parts.push(addr.provinceName);
        return parts.length ? parts.join(', ') : (addr.rawText || '—');
    }

    function isMaskedPhone(phone) {
        return !phone || String(phone).includes('*');
    }

    function buildGoogleMapsUrl(addr) {
        if (!addr) return 'https://www.google.com/maps';
        if (addr.streetDetail && String(addr.streetDetail).trim()) {
            return 'https://www.google.com/maps/dir/?api=1&destination=' +
                encodeURIComponent(formatFullAddress(addr));
        }
        if (addr.lat != null && addr.lng != null) {
            return 'https://www.google.com/maps/dir/?api=1&destination=' +
                encodeURIComponent(addr.lat + ',' + addr.lng);
        }
        const text = formatFullAddress(addr);
        return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(text);
    }

    function renderStatusBadge(status) {
        const meta = STATUS_META[status] || { label: status || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-ship-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function renderStopBadge(stopStatus) {
        const meta = STOP_STATUS_META[stopStatus] || { label: stopStatus || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-ship-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function renderRouteBadge(routeStatus) {
        const meta = ROUTE_STATUS_META[routeStatus] || { label: routeStatus || 'Không rõ', cls: 'le-badge-neutral' };
        return '<span class="le-ship-badge ' + meta.cls + '">' + escapeHtml(meta.label) + '</span>';
    }

    function showToast(message, variant) {
        const toast = document.getElementById('shipper-toast');
        const textEl = document.getElementById('shipper-toast-text');
        const iconEl = document.getElementById('shipper-toast-icon');
        if (!toast || !textEl) return;

        textEl.textContent = message;
        if (iconEl) {
            const isErr = variant === 'error';
            iconEl.setAttribute('data-lucide', isErr ? 'alert-circle' : 'check-circle-2');
            iconEl.style.color = isErr ? '#FCA5A5' : '#86EFAC';
            renderLucide();
        }
        toast.hidden = false;
        if (!variant && navigator.vibrate) {
            try { navigator.vibrate(12); } catch (_) { /* ignore */ }
        }
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toast.hidden = true;
        }, 3200);
    }

    async function copyText(text, label) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
            }
            showToast(label || ('Đã sao chép ' + text));
        } catch (_) {
            showToast('Không thể sao chép', 'error');
        }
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

    async function parseApiError(res) {
        try {
            const data = await res.json();
            const code = data.errorCode || data.code || 'ERROR';
            if (code === 'SHIFT_HANDOVER_OPEN') {
                return { code: code, message: 'Bạn đang mở phiếu bàn giao COD nên không thể xác nhận giao thêm đơn mới.' };
            }
            if (code === 'SHIFT_HANDOVER_ALREADY_EXISTS') {
                return { code: code, message: 'Phiếu bàn giao ca hôm nay hoặc phiếu đang mở đã tồn tại.' };
            }
            return {
                code: code,
                message: data.message || ('Thao tác thất bại (' + res.status + ')')
            };
        } catch (_) {
            return { code: 'ERROR', message: 'Thao tác thất bại (' + res.status + ')' };
        }
    }

    function captureOptionalGps() {
        return new Promise(function (resolve) {
            if (!navigator.geolocation) {
                resolve({ lat: null, lng: null });
                return;
            }
            let settled = false;
            const timer = setTimeout(function () {
                if (!settled) {
                    settled = true;
                    resolve({ lat: null, lng: null });
                }
            }, 2200);

            navigator.geolocation.getCurrentPosition(
                function (pos) {
                    if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        resolve({
                            lat: Number(pos.coords.latitude.toFixed(6)),
                            lng: Number(pos.coords.longitude.toFixed(6))
                        });
                    }
                },
                function () {
                    if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        resolve({ lat: null, lng: null });
                    }
                },
                { enableHighAccuracy: true, timeout: 2000, maximumAge: 60000 }
            );
        });
    }

    // Compress large mobile camera photos to JPEG < ~1.5MB so 5MB backend limit never fails
    function compressPodImage(file) {
        return new Promise(function (resolve) {
            if (!file || !file.type || !file.type.startsWith('image/') || file.size <= 1200 * 1024) {
                resolve(file);
                return;
            }
            const img = new Image();
            const objUrl = URL.createObjectURL(file);
            img.onload = function () {
                URL.revokeObjectURL(objUrl);
                const maxDim = 1400;
                let w = img.naturalWidth || img.width;
                let h = img.naturalHeight || img.height;
                if (w > maxDim || h > maxDim) {
                    const ratio = Math.min(maxDim / w, maxDim / h);
                    w = Math.round(w * ratio);
                    h = Math.round(h * ratio);
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                canvas.toBlob(function (blob) {
                    if (!blob) {
                        resolve(file);
                        return;
                    }
                    resolve(new File([blob], 'pod-photo.jpg', { type: 'image/jpeg' }));
                }, 'image/jpeg', 0.82);
            };
            img.onerror = function () {
                URL.revokeObjectURL(objUrl);
                resolve(file);
            };
            img.src = objUrl;
        });
    }

    function normalizeScannedCode(raw) {
        if (!raw) return '';
        let clean = String(raw).trim().toUpperCase();
        if (clean.startsWith('TRACK:')) {
            clean = clean.substring(6).trim();
        }
        return clean;
    }

    function stopScannerCamera() {
        if (scannerRafId) {
            cancelAnimationFrame(scannerRafId);
            scannerRafId = null;
        }
        if (scannerStream) {
            scannerStream.getTracks().forEach(function (t) { t.stop(); });
            scannerStream = null;
        }
        const video = document.getElementById('scanner-video');
        const reticle = document.getElementById('scanner-reticle');
        const placeholder = document.getElementById('scanner-placeholder');
        if (video) {
            video.pause();
            video.srcObject = null;
            video.hidden = true;
        }
        if (reticle) reticle.hidden = true;
        if (placeholder) placeholder.hidden = false;
    }

    function closeScannerSheet() {
        stopScannerCamera();
        const sheet = document.getElementById('shipper-scanner-sheet');
        if (sheet) sheet.hidden = true;
    }

    function openScannerSheet(onCode) {
        scannerCallback = typeof onCode === 'function' ? onCode : function (code) {
            global.location.assign('/shipper/tasks?open=' + encodeURIComponent(code));
        };
        const sheet = document.getElementById('shipper-scanner-sheet');
        const input = document.getElementById('scanner-manual-input');
        if (!sheet) return;
        sheet.hidden = false;
        renderLucide();
        if (input) {
            input.value = '';
            setTimeout(function () { input.focus(); }, 80);
        }
    }

    async function startCameraBarcodeScan() {
        const hintEl = document.getElementById('scanner-status-hint');
        const video = document.getElementById('scanner-video');
        const reticle = document.getElementById('scanner-reticle');
        const placeholder = document.getElementById('scanner-placeholder');

        if (!('BarcodeDetector' in global) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            if (hintEl) {
                hintEl.textContent = 'Trình duyệt hiện tại chưa hỗ trợ quét trực tiếp BarcodeDetector — vui lòng gõ mã vận đơn bên dưới.';
            }
            return;
        }

        try {
            const detector = new global.BarcodeDetector({
                formats: ['qr_code', 'code_128', 'code_39', 'ean_13']
            });
            scannerStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false
            });
            video.srcObject = scannerStream;
            video.hidden = false;
            if (reticle) reticle.hidden = false;
            if (placeholder) placeholder.hidden = true;
            await video.play();

            const tick = async function () {
                if (!scannerStream || video.hidden) return;
                try {
                    const codes = await detector.detect(video);
                    if (codes && codes.length > 0 && codes[0].rawValue) {
                        const normalized = normalizeScannedCode(codes[0].rawValue);
                        if (normalized) {
                            const cb = scannerCallback;
                            closeScannerSheet();
                            if (cb) cb(normalized);
                            return;
                        }
                    }
                } catch (_) { /* continue frame scan */ }
                scannerRafId = requestAnimationFrame(tick);
            };
            scannerRafId = requestAnimationFrame(tick);
        } catch (_) {
            stopScannerCamera();
            if (hintEl) {
                hintEl.textContent = 'Không thể truy cập camera. Vui lòng cấp quyền camera hoặc nhập mã thủ công.';
            }
        }
    }

    async function scanFromPhotoFile(file) {
        const hintEl = document.getElementById('scanner-status-hint');
        if (!file || !('BarcodeDetector' in global)) {
            if (hintEl) {
                hintEl.textContent = 'Trình duyệt chưa hỗ trợ giải mã ảnh tự động — vui lòng nhập mã vận đơn bên dưới.';
            }
            return;
        }
        try {
            const bitmap = await createImageBitmap(file);
            const detector = new global.BarcodeDetector({
                formats: ['qr_code', 'code_128', 'code_39', 'ean_13']
            });
            const found = await detector.detect(bitmap);
            if (found && found.length > 0 && found[0].rawValue) {
                const code = normalizeScannedCode(found[0].rawValue);
                const cb = scannerCallback;
                closeScannerSheet();
                if (cb) cb(code);
            } else if (hintEl) {
                hintEl.textContent = 'Không nhận diện được mã trong ảnh. Hãy thử chụp rõ nét hơn hoặc nhập mã bên dưới.';
            }
        } catch (_) {
            if (hintEl) {
                hintEl.textContent = 'Không thể đọc ảnh mã vạch. Vui lòng nhập mã thủ công.';
            }
        }
    }

    async function refreshBottomNavIndicators() {
        if (typeof global.apiFetch !== 'function') return;
        try {
            const [balRes, tasksRes] = await Promise.all([
                global.apiFetch('/api/shipper/cod/balance', { cache: 'no-store' }),
                global.apiFetch('/api/shipper/tasks', { cache: 'no-store' })
            ]);
            if (balRes && balRes.ok) {
                const bal = await balRes.json();
                document.querySelectorAll('[data-nav-open-handover]').forEach(function (el) {
                    el.classList.toggle('d-none', !bal.hasOpenHandover);
                });
            }
            if (tasksRes && tasksRes.ok) {
                const tasks = await tasksRes.json();
                let activeCount = 0;
                (tasks.routes || []).forEach(function (r) {
                    (r.stops || []).forEach(function (s) {
                        if ((s.stopStatus === 'PENDING' || s.stopStatus === 'ARRIVED') && s.shipmentStatus === 'OUT_FOR_DELIVERY') {
                            activeCount++;
                        }
                    });
                });
                (tasks.pickupTasks || []).forEach(function (p) {
                    if (p.currentStatus === 'PICKUP_ASSIGNED') activeCount++;
                });
                (tasks.returnTasks || []).forEach(function (rt) {
                    if (rt.currentStatus === 'IN_RETURN_TRANSIT') activeCount++;
                });
                document.querySelectorAll('[data-nav-active-tasks]').forEach(function (el) {
                    if (activeCount > 0) {
                        el.textContent = String(activeCount);
                        el.classList.remove('d-none');
                    } else {
                        el.classList.add('d-none');
                    }
                });
            }
        } catch (_) {
            // Non-blocking indicator refresh
        }
    }

    function initScannerBindings() {
        const sheet = document.getElementById('shipper-scanner-sheet');
        if (!sheet) return;

        document.querySelectorAll('[data-open-scanner]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (typeof global.shipperScanHandler === 'function') {
                    openScannerSheet(global.shipperScanHandler);
                } else {
                    openScannerSheet(null);
                }
            });
        });

        document.querySelectorAll('[data-close-scanner]').forEach(function (btn) {
            btn.addEventListener('click', closeScannerSheet);
        });

        sheet.addEventListener('click', function (e) {
            if (e.target === sheet) closeScannerSheet();
        });

        document.getElementById('btn-start-camera-scan')?.addEventListener('click', startCameraBarcodeScan);

        document.getElementById('scanner-photo-input')?.addEventListener('change', function (e) {
            const file = e.target.files && e.target.files[0];
            if (file) scanFromPhotoFile(file);
            e.target.value = '';
        });

        document.getElementById('scanner-manual-form')?.addEventListener('submit', function (e) {
            e.preventDefault();
            const input = document.getElementById('scanner-manual-input');
            const code = normalizeScannedCode(input ? input.value : '');
            if (!code) return;
            const cb = scannerCallback;
            closeScannerSheet();
            if (cb) cb(code);
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        renderLucide();
        initScannerBindings();
        refreshBottomNavIndicators();

        document.querySelectorAll('[data-shipper-logout]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (typeof global.authLogout === 'function') {
                    global.authLogout('/login?logged_out=1');
                }
            });
        });

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                closeScannerSheet();
            }
        });
    });

    global.shipperCommon = {
        STATUS_META: STATUS_META,
        STOP_STATUS_META: STOP_STATUS_META,
        ROUTE_STATUS_META: ROUTE_STATUS_META,
        FAILURE_REASONS: FAILURE_REASONS,
        COD_TX_META: COD_TX_META,
        renderLucide: renderLucide,
        escapeHtml: escapeHtml,
        formatVnd: formatVnd,
        formatWeight: formatWeight,
        minutesToClock: minutesToClock,
        minuteOfDayToClock: minuteOfDayToClock,
        formatTimeWindow: formatTimeWindow,
        formatDateTime: formatDateTime,
        formatFullAddress: formatFullAddress,
        isMaskedPhone: isMaskedPhone,
        buildGoogleMapsUrl: buildGoogleMapsUrl,
        renderStatusBadge: renderStatusBadge,
        renderStopBadge: renderStopBadge,
        renderRouteBadge: renderRouteBadge,
        showToast: showToast,
        copyText: copyText,
        apiMutation: apiMutation,
        parseApiError: parseApiError,
        captureOptionalGps: captureOptionalGps,
        compressPodImage: compressPodImage,
        openScannerSheet: openScannerSheet,
        refreshBottomNavIndicators: refreshBottomNavIndicators
    };
})(window);

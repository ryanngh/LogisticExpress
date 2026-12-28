(function (global) {
    'use strict';

    const MF_META = {
        OPEN: { label: 'Đang đóng (OPEN)', cls: 'le-badge-neutral' },
        SEALED: { label: 'Đã niêm phong (SEALED)', cls: 'le-badge-info' },
        IN_TRANSIT: { label: 'Đang trung chuyển', cls: 'le-badge-warning' },
        RECEIVED: { label: 'Đã nhận đủ', cls: 'le-badge-success' },
        DISCREPANCY: { label: 'Lệch kiện (DISCREPANCY)', cls: 'le-badge-danger' },
        CANCELLED: { label: 'Đã hủy (CANCELLED)', cls: 'le-badge-neutral' }
    };

    let hubs = [];
    let hubMap = new Map();
    let sortGroups = [];
    let manifests = [];
    let trips = [];
    let receiveModal = null;
    let resolveMissingModal = null;
    let manifestActionModal = null;
    let pendingManifestAction = null;

    function showAlert(type, msg) {
        global.opsCommon.showToast(msg, type);
    }

    async function extractMsg(res, fallback) {
        try {
            const d = await res.json();
            if (d && d.message) return d.message;
        } catch (_) { /* ignore */ }
        return fallback;
    }

    async function fetchJson(url) {
        try {
            const res = await global.apiFetch(url);
            return res.ok ? await res.json() : null;
        } catch (_) {
            return null;
        }
    }

    function manifestHubLabel(code, name, id) {
        if (code) return code;
        return hubLabel(id);
    }

    function hubLabel(id) {
        const h = hubMap.get(id);
        return h ? h.code : (id ? String(id).slice(0, 8) : '—');
    }

    function getHubMeta() {
        const main = document.getElementById('main-content');
        return {
            isAdmin: main?.getAttribute('data-is-admin') === 'true',
            hasHub: main?.getAttribute('data-has-hub') === 'true',
            staffHubId: (main?.getAttribute('data-staff-hub-id') || '').trim()
        };
    }

    function needsManualHubSelection(selectedHubId) {
        const meta = getHubMeta();
        return meta.isAdmin && !meta.hasHub && !selectedHubId;
    }

    async function loadHubsIfNeeded() {
        const list = await fetchJson('/api/ops/hubs');
        if (!Array.isArray(list)) return;
        hubs = list;
        hubMap = new Map(hubs.map(function (h) { return [h.id, h]; }));
        const sel = document.getElementById('lh-hub-select');
        if (sel) {
            const cur = sel.value;
            const esc = global.opsCommon.escapeHtml;
            const meta = getHubMeta();
            const isScoped = !meta.isAdmin && !!meta.staffHubId;
            if (isScoped) {
                const scopedHubs = hubs.filter(function (h) { return h.id === meta.staffHubId; });
                sel.innerHTML = scopedHubs.map(function (h) {
                    return '<option value="' + esc(h.id) + '">' + esc(h.code + ' — ' + h.name) + '</option>';
                }).join('') || '<option value="' + esc(meta.staffHubId) + '">Bưu cục trực thuộc</option>';
                sel.value = meta.staffHubId;
                sel.disabled = true;
            } else {
                const defaultLabel = (meta.isAdmin && !meta.hasHub)
                    ? '-- Chọn Hub để phân loại / đóng bao --'
                    : '-- Tự động theo Hub nhân sự --';
                sel.innerHTML = '<option value="">' + defaultLabel + '</option>' +
                    hubs.map(function (h) {
                        return '<option value="' + esc(h.id) + '">' + esc(h.code + ' — ' + h.name) + '</option>';
                    }).join('');
                sel.disabled = false;
                if (cur) sel.value = cur;
            }
        }
    }

    async function loadLinehaulAll() {
        await loadHubsIfNeeded();
        const hubId = document.getElementById('lh-hub-select')?.value || '';
        const dir = document.getElementById('lh-manifest-dir')?.value || 'ALL';
        const hubQ = hubId ? ('hubId=' + encodeURIComponent(hubId)) : '';
        const mfQ = [hubQ, 'direction=' + encodeURIComponent(dir)].filter(Boolean).join('&');
        const skipSort = needsManualHubSelection(hubId);

        const [sortRes, mfRes, trRes] = await Promise.all([
            skipSort ? Promise.resolve(null) : fetchJson('/api/ops/hubs/sort' + (hubQ ? ('?' + hubQ) : '')),
            fetchJson('/api/ops/hubs/manifests' + (mfQ ? ('?' + mfQ) : '')),
            fetchJson('/api/ops/hubs/trips' + (hubQ ? ('?' + hubQ) : ''))
        ]);

        sortGroups = Array.isArray(sortRes) ? sortRes : [];
        manifests = Array.isArray(mfRes) ? mfRes : [];
        trips = Array.isArray(trRes) ? trRes : [];
        renderSortGroups(skipSort);
        renderManifests();
        renderTrips();
    }

    function renderSortGroups(missingHubPrompt) {
        const box = document.getElementById('lh-sort-groups');
        if (!box) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        if (missingHubPrompt) {
            box.innerHTML = '<div class="col-12"><div class="le-empty-state" style="min-height:110px;padding:20px;">' +
                '<p class="le-empty-state-title mb-1">Chưa chọn Hub thao tác</p>' +
                '<p class="le-empty-state-desc mb-0">Tài khoản Quản trị chưa gắn Hub cố định. Vui lòng chọn một Hub cụ thể ở ô trên để xem hàng chờ phân loại và đóng bao.</p>' +
                '</div></div>';
            return;
        }
        if (sortGroups.length === 0) {
            box.innerHTML = '<div class="col-12 text-center py-3 text-muted small">Không có kiện hàng nào đang chờ đóng bao tại Hub đã chọn.</div>';
            return;
        }
        box.innerHTML = sortGroups.map(function (g) {
            const codes = (g.shipments || []).map(function (s) {
                return '<label class="form-check form-check-inline small me-2"><input type="checkbox" class="form-check-input lh-sort-cb" data-dest="' + esc(g.destHubId) + '" value="' + esc(s.trackingCode) + '" checked> <span class="font-monospace">' + esc(s.trackingCode) + '</span></label>';
            }).join('');
            return '<div class="col-12 col-md-6">' +
                '<div class="le-metric-box h-100 d-flex flex-column justify-content-between gap-2">' +
                    '<div>' +
                        '<div class="d-flex justify-content-between align-items-center mb-1">' +
                            '<strong class="small">Đích: ' + esc(g.destHubCode + ' — ' + g.destHubName) + '</strong>' +
                            '<span class="le-badge le-badge-info le-tabular">' + g.shipmentCount + ' kiện · ' + (g.totalWeightGram / 1000).toFixed(1) + ' kg</span>' +
                        '</div>' +
                        '<div class="mt-2">' + codes + '</div>' +
                    '</div>' +
                    '<div class="text-end">' +
                        '<button type="button" class="le-btn le-btn-primary" style="min-height:30px;padding:4px 10px;font-size:12px;" data-lh-action="create-manifest" data-dest="' + esc(g.destHubId) + '">Tạo bao Manifest</button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    function renderManifests() {
        const tbody = document.getElementById('lh-manifests-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        if (manifests.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted">Chưa có bao Manifest nào phù hợp.</td></tr>';
            return;
        }
        tbody.innerHTML = manifests.map(function (m) {
            const meta = MF_META[m.status] || { label: m.status, cls: 'le-badge-neutral' };
            const actions = Array.isArray(m.allowedActions) ? m.allowedActions : [];
            const canDispatch = actions.includes('DISPATCH_TRIP');
            const canAddOrSeal = actions.includes('SEAL') || actions.includes('ADD_ITEM');
            const canRemoveItem = actions.includes('REMOVE_ITEM');
            const canCancel = actions.includes('CANCEL_MANIFEST');
            const canReceive = actions.includes('RECEIVE_MANIFEST');
            const canResolveMissing = actions.includes('RESOLVE_MISSING');
            const checkCell = canDispatch
                ? '<input type="checkbox" class="form-check-input lh-sealed-cb" value="' + esc(m.id) + '" data-dest="' + esc(m.destHubId) + '" data-origin="' + esc(m.originHubId) + '">'
                : '';
            const btns = [];
            if (m.status === 'OPEN' && canAddOrSeal) {
                btns.push('<input type="text" class="form-control form-control-sm font-monospace lh-add-item-input" data-id="' + esc(m.id) + '" style="width:120px;min-height:28px;" placeholder="Mã LX...">');
                btns.push('<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-lh-action="add-item" data-id="' + esc(m.id) + '">+ Kiện</button>');
                btns.push('<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-lh-action="seal-manifest" data-id="' + esc(m.id) + '">Niêm phong</button>');
                if (canCancel) {
                    btns.push('<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2" data-lh-action="cancel-manifest" data-id="' + esc(m.id) + '" data-code="' + esc(m.code) + '">Hủy bao</button>');
                }
            } else if (m.status === 'IN_TRANSIT' && canReceive) {
                btns.push('<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-lh-action="open-receive" data-id="' + esc(m.id) + '">Quét nhận bao trung chuyển</button>');
            }
            const itemList = Array.isArray(m.items) ? m.items : [];
            const itemCount = itemList.length;
            const itemChips = (m.status === 'OPEN' && itemList.length > 0 && canRemoveItem)
                ? '<div class="d-flex flex-wrap gap-1 mt-1">' + itemList.map(function (it) {
                    return '<span class="badge text-bg-light border font-monospace fw-normal d-inline-flex align-items-center gap-1">' +
                        esc(it.trackingCode) +
                        '<button type="button" class="btn-close" style="font-size:8px;" aria-label="Gỡ kiện ' + esc(it.trackingCode) + '" data-lh-action="remove-item" data-id="' + esc(m.id) + '" data-shipment-id="' + esc(it.shipmentId) + '" data-code="' + esc(it.trackingCode) + '"></button>' +
                        '</span>';
                }).join('') + '</div>'
                : '';
            const missingItems = (m.status === 'DISCREPANCY' && canResolveMissing)
                ? itemList.filter(function (it) { return it.isMissing; })
                : [];
            if (missingItems.length > 0) {
                missingItems.forEach(function (it) {
                    btns.push('<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2" data-lh-action="open-resolve-missing" data-id="' + esc(m.id) + '" data-shipment-id="' + esc(it.shipmentId) + '" data-code="' + esc(it.trackingCode) + '">Xử lý thiếu ' + esc(it.trackingCode) + '</button>');
                });
            }
            const timeTxt = c.formatDateTime(m.receivedAt || m.sealedAt);
            const originTxt = manifestHubLabel(m.originHubCode, m.originHubName, m.originHubId);
            const destTxt = manifestHubLabel(m.destHubCode, m.destHubName, m.destHubId);
            return '<tr>' +
                '<td>' + checkCell + '</td>' +
                '<td><div class="font-monospace fw-bold">' + esc(m.code) + '</div>' + itemChips + '</td>' +
                '<td class="small">' + esc(originTxt) + ' &rarr; ' + esc(destTxt) + '</td>' +
                '<td class="text-end le-tabular">' + itemCount + '</td>' +
                '<td><span class="le-badge ' + meta.cls + '">' + esc(meta.label) + '</span></td>' +
                '<td class="small le-tabular text-muted">' + esc(timeTxt) + '</td>' +
                '<td class="text-end"><div class="d-inline-flex flex-wrap justify-content-end gap-1">' + (btns.join('') || '<span class="small text-muted">—</span>') + '</div></td>' +
            '</tr>';
        }).join('');
    }

    function renderTrips() {
        const tbody = document.getElementById('lh-trips-body');
        if (!tbody) return;
        const c = global.opsCommon;
        const esc = c.escapeHtml;
        if (trips.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4 text-muted">Chưa có chuyến trung chuyển nào.</td></tr>';
            return;
        }
        tbody.innerHTML = trips.map(function (t) {
            const mfCount = Array.isArray(t.manifestIds) ? t.manifestIds.length : 0;
            const originTxt = manifestHubLabel(t.originHubCode, t.originHubName, t.originHubId);
            const destTxt = manifestHubLabel(t.destHubCode, t.destHubName, t.destHubId);
            return '<tr>' +
                '<td class="font-monospace fw-bold">' + esc(t.code) + '</td>' +
                '<td class="small">' + esc(originTxt) + ' &rarr; ' + esc(destTxt) + '</td>' +
                '<td class="small">' + esc(t.vehiclePlate || '—') + ' · ' + esc(t.driverName || '—') + '</td>' +
                '<td class="text-end le-tabular">' + mfCount + '</td>' +
                '<td>' + c.renderTripStatusBadge(t.status) + '</td>' +
                '<td class="small le-tabular text-muted">' + esc(c.formatDateTime(t.arrivedAt || t.departedAt)) + '</td>' +
            '</tr>';
        }).join('');
    }

    async function handleTransitScan() {
        const input = document.getElementById('lh-transit-code');
        const code = (input?.value || '').trim().toUpperCase();
        if (!code) return;
        const hubId = document.getElementById('lh-hub-select')?.value || null;
        if (needsManualHubSelection(hubId)) {
            showAlert('warning', 'Vui lòng chọn Hub thao tác trước khi quét nhập Hub trung chuyển.');
            return;
        }
        const btn = document.getElementById('btn-lh-transit-scan');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/transit-scan', {
                method: 'POST',
                body: { trackingCode: code, hubId: hubId || null }
            });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Không thể quét nhập Hub trung chuyển.'));
                return;
            }
            input.value = '';
            showAlert('success', 'Đã quét trung chuyển cho vận đơn ' + code + '.');
            await loadLinehaulAll();
        } finally {
            btn.disabled = false;
        }
    }

    async function handleCreateManifest(destHubId, btn) {
        const codes = Array.from(document.querySelectorAll('.lh-sort-cb[data-dest="' + destHubId + '"]:checked')).map(function (cb) {
            return cb.value;
        });
        if (codes.length === 0) {
            showAlert('warning', 'Vui lòng chọn ít nhất 1 mã vận đơn trước khi tạo bao Manifest.');
            return;
        }
        const hubId = document.getElementById('lh-hub-select')?.value || null;
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/manifests', {
                method: 'POST',
                body: { originHubId: hubId || null, destHubId: destHubId, trackingCodes: codes }
            });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Không thể tạo bao Manifest.'));
                return;
            }
            const created = await res.json();
            showAlert('success', 'Đã tạo bao Manifest ' + created.code + '.');
            await loadLinehaulAll();
        } finally {
            btn.disabled = false;
        }
    }

    async function handleSealManifest(id, btn) {
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/manifests/' + encodeURIComponent(id) + '/seal', { method: 'POST' });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Không thể niêm phong bao.'));
                return;
            }
            showAlert('success', 'Đã niêm phong bao Manifest (SEALED).');
            await loadLinehaulAll();
        } finally {
            btn.disabled = false;
        }
    }

    async function handleDispatchTrip() {
        const checked = Array.from(document.querySelectorAll('.lh-sealed-cb:checked'));
        if (checked.length === 0) {
            showAlert('warning', 'Vui lòng chọn ít nhất một bao SEALED để xuất chuyến.');
            return;
        }
        const originHubId = checked[0].getAttribute('data-origin');
        const destHubId = checked[0].getAttribute('data-dest');
        const manifestIds = checked.map(function (c) { return c.value; });
        const btn = document.getElementById('btn-lh-dispatch-trip');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/trips', {
                method: 'POST',
                body: {
                    originHubId: originHubId,
                    destHubId: destHubId,
                    manifestIds: manifestIds,
                    vehiclePlate: (document.getElementById('lh-trip-plate')?.value || '').trim() || null,
                    driverName: (document.getElementById('lh-trip-driver')?.value || '').trim() || null
                }
            });
            if (!res.ok) {
                showAlert('danger', await extractMsg(res, 'Không thể xuất chuyến trung chuyển.'));
                return;
            }
            const trip = await res.json();
            const plateEl = document.getElementById('lh-trip-plate');
            const driverEl = document.getElementById('lh-trip-driver');
            if (plateEl) plateEl.value = '';
            if (driverEl) driverEl.value = '';
            showAlert('success', 'Đã xuất chuyến ' + trip.code + ' gồm ' + manifestIds.length + ' bao hàng.');
            await loadLinehaulAll();
        } finally {
            btn.disabled = false;
        }
    }

    function openReceiveModal(id) {
        const m = manifests.find(function (x) { return x.id === id; });
        if (!m) return;
        const esc = global.opsCommon.escapeHtml;
        document.getElementById('rm-error')?.classList.add('d-none');
        document.getElementById('rm-manifest-id').value = m.id;
        const origTxt = manifestHubLabel(m.originHubCode, m.originHubName, m.originHubId);
        const destTxt = manifestHubLabel(m.destHubCode, m.destHubName, m.destHubId);
        document.getElementById('rm-subtitle').textContent = m.code + ' · ' + origTxt + ' → ' + destTxt;
        document.getElementById('rm-extra-codes').value = '';
        document.getElementById('rm-note').value = '';
        const listEl = document.getElementById('rm-expected-list');
        listEl.innerHTML = (m.items || []).map(function (it) {
            return '<label class="form-check small"><input type="checkbox" class="form-check-input rm-item-cb" value="' + esc(it.trackingCode) + '" checked> <span class="font-monospace">' + esc(it.trackingCode) + '</span></label>';
        }).join('') || '<span class="small text-muted">Bao không có kiện dự kiến.</span>';
        receiveModal?.show();
    }

    async function handleReceiveSubmit(e) {
        e.preventDefault();
        const errBox = document.getElementById('rm-error');
        errBox?.classList.add('d-none');
        const id = document.getElementById('rm-manifest-id').value;
        const checked = Array.from(document.querySelectorAll('.rm-item-cb:checked')).map(function (cb) { return cb.value; });
        const extraRaw = (document.getElementById('rm-extra-codes')?.value || '').split(/[\s,;]+/).map(function (s) {
            return s.trim().toUpperCase();
        }).filter(Boolean);
        const scanned = Array.from(new Set(checked.concat(extraRaw)));

        const btn = document.getElementById('btn-rm-submit');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/manifests/' + encodeURIComponent(id) + '/receive', {
                method: 'POST',
                body: { scannedTrackingCodes: scanned, note: (document.getElementById('rm-note')?.value || '').trim() || null }
            });
            if (!res.ok) {
                errBox.textContent = await extractMsg(res, 'Không thể xác nhận nhận bao.');
                errBox.classList.remove('d-none');
                return;
            }
            const resData = await res.json();
            receiveModal?.hide();
            const missing = (resData.items || []).filter(function (x) { return x.isMissing; }).length;
            const extra = (resData.items || []).filter(function (x) { return x.isExtra; }).length;
            showAlert(resData.status === 'DISCREPANCY' ? 'warning' : 'success',
                'Đã nhận bao ' + resData.code + ' (' + resData.status + ' · Thiếu: ' + missing + ', Thừa: ' + extra + ').');
            await loadLinehaulAll();
        } finally {
            btn.disabled = false;
        }
    }

    function openManifestActionConfirm(opts) {
        pendingManifestAction = opts;
        const errEl = document.getElementById('mac-error');
        if (errEl) { errEl.classList.add('d-none'); errEl.textContent = ''; }
        const titleEl = document.getElementById('manifestActionConfirmTitle');
        const subEl = document.getElementById('mac-subtitle');
        const msgEl = document.getElementById('mac-message');
        const lblEl = document.getElementById('mac-confirm-label');
        if (titleEl) titleEl.textContent = opts.title;
        if (subEl) subEl.textContent = opts.subtitle;
        if (msgEl) msgEl.textContent = opts.message;
        if (lblEl) lblEl.textContent = opts.confirmLabel;
        manifestActionModal?.show();
    }

    async function executeManifestActionConfirm() {
        if (!pendingManifestAction) return;
        const act = pendingManifestAction;
        const btn = document.getElementById('btn-mac-confirm');
        const spinner = document.getElementById('mac-spinner');
        const errEl = document.getElementById('mac-error');
        if (errEl) errEl.classList.add('d-none');
        if (btn) btn.disabled = true;
        if (spinner) spinner.classList.remove('d-none');
        try {
            const res = await global.apiFetch(act.url, { method: act.method });
            if (!res.ok) {
                const msg = await extractMsg(res, act.errFallback);
                if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
                else showAlert('danger', msg);
                return;
            }
            manifestActionModal?.hide();
            pendingManifestAction = null;
            showAlert('success', act.okMsg);
            await loadLinehaulAll();
        } catch (_) {
            const msg = 'Lỗi kết nối máy chủ.';
            if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
        } finally {
            if (btn) btn.disabled = false;
            if (spinner) spinner.classList.add('d-none');
        }
    }

    function handleRemoveItem(manifestId, shipmentId, code) {
        const mf = manifests.find(function (x) { return x.id === manifestId; });
        const mfCode = mf ? mf.code : manifestId.slice(0, 8);
        openManifestActionConfirm({
            title: 'Gỡ kiện khỏi bao OPEN',
            subtitle: 'Bao ' + mfCode + ' · Vận đơn ' + code,
            message: 'Xác nhận gỡ kiện ' + code + ' khỏi bao ' + mfCode + '? Kiện hàng sẽ quay về hàng chờ phân loại tại Hub gốc.',
            confirmLabel: 'Xác nhận gỡ kiện',
            url: '/api/ops/hubs/manifests/' + encodeURIComponent(manifestId) + '/items/' + encodeURIComponent(shipmentId),
            method: 'DELETE',
            okMsg: 'Đã gỡ kiện ' + code + ' khỏi bao ' + mfCode + ' và đưa về hàng chờ phân loại.',
            errFallback: 'Không thể gỡ kiện khỏi bao.'
        });
    }

    function handleCancelManifest(manifestId, code) {
        const mf = manifests.find(function (x) { return x.id === manifestId; });
        const count = mf && Array.isArray(mf.items) ? mf.items.length : 0;
        openManifestActionConfirm({
            title: 'Hủy bao Manifest OPEN',
            subtitle: 'Bao ' + code + ' · ' + count + ' kiện bị ảnh hưởng',
            message: 'Xác nhận hủy bao ' + code + '? Toàn bộ ' + count + ' kiện trong bao sẽ quay về hàng chờ phân loại.',
            confirmLabel: 'Xác nhận hủy bao',
            url: '/api/ops/hubs/manifests/' + encodeURIComponent(manifestId) + '/cancel',
            method: 'POST',
            okMsg: 'Đã hủy bao Manifest ' + code + ' (' + count + ' kiện được giải phóng).',
            errFallback: 'Không thể hủy bao Manifest.'
        });
    }

    function openResolveMissingModal(manifestId, shipmentId, code) {
        const m = manifests.find(function (x) { return x.id === manifestId; });
        if (!m) return;
        const meta = getHubMeta();
        document.getElementById('rsm-error')?.classList.add('d-none');
        document.getElementById('rsm-manifest-id').value = manifestId;
        document.getElementById('rsm-shipment-id').value = shipmentId;
        document.getElementById('rsm-subtitle').textContent = 'Bao ' + m.code + ' · Kiện thiếu: ' + code;
        document.getElementById('rsm-note').value = '';
        const sel = document.getElementById('rsm-action');
        if (sel) {
            const canDest = meta.isAdmin || meta.staffHubId === m.destHubId;
            const canOrigin = meta.isAdmin || meta.staffHubId === m.originHubId;
            const opts = [];
            if (canDest) opts.push('<option value="FOUND_AT_DEST">Tìm thấy tại Hub đích (tiếp nhận về Hub đích)</option>');
            if (canOrigin) opts.push('<option value="FOUND_AT_ORIGIN">Tìm thấy còn sót tại Hub gốc (đưa về chờ đóng bao)</option>');
            if (canOrigin || canDest) opts.push('<option value="RETURN_TO_SHOP">Ngoại lệ thất lạc — chuyển sang hoàn Shop</option>');
            sel.innerHTML = opts.join('');
        }
        resolveMissingModal?.show();
    }

    async function handleResolveMissingSubmit(e) {
        e.preventDefault();
        const errBox = document.getElementById('rsm-error');
        errBox?.classList.add('d-none');
        const manifestId = document.getElementById('rsm-manifest-id').value;
        const shipmentId = document.getElementById('rsm-shipment-id').value;
        const action = document.getElementById('rsm-action').value;
        const note = (document.getElementById('rsm-note')?.value || '').trim() || null;

        const btn = document.getElementById('btn-rsm-submit');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/manifests/' + encodeURIComponent(manifestId) + '/items/' + encodeURIComponent(shipmentId) + '/resolve-missing', {
                method: 'POST',
                body: { action: action, note: note }
            });
            if (!res.ok) {
                errBox.textContent = await extractMsg(res, 'Không thể xử lý kiện báo thiếu.');
                errBox.classList.remove('d-none');
                return;
            }
            resolveMissingModal?.hide();
            showAlert('success', 'Đã xử lý ngoại lệ kiện thiếu và ghi nhận audit log.');
            await loadLinehaulAll();
        } finally {
            btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        if (global.bootstrap) {
            const m = document.getElementById('receiveManifestModal');
            if (m) receiveModal = new global.bootstrap.Modal(m);
            const m2 = document.getElementById('resolveMissingModal');
            if (m2) resolveMissingModal = new global.bootstrap.Modal(m2);
            const m3 = document.getElementById('manifestActionConfirmModal');
            if (m3) manifestActionModal = new global.bootstrap.Modal(m3);
        }
        document.getElementById('btn-mac-confirm')?.addEventListener('click', executeManifestActionConfirm);
        document.getElementById('btn-lh-refresh')?.addEventListener('click', loadLinehaulAll);
        document.getElementById('lh-hub-select')?.addEventListener('change', loadLinehaulAll);
        document.getElementById('lh-manifest-dir')?.addEventListener('change', loadLinehaulAll);
        document.getElementById('btn-lh-transit-scan')?.addEventListener('click', handleTransitScan);
        document.getElementById('btn-lh-dispatch-trip')?.addEventListener('click', handleDispatchTrip);
        document.getElementById('receive-manifest-form')?.addEventListener('submit', handleReceiveSubmit);
        document.getElementById('resolve-missing-form')?.addEventListener('submit', handleResolveMissingSubmit);

        document.addEventListener('hubs:tab-changed', function (ev) {
            if (ev.detail === 'panel-linehaul') {
                loadLinehaulAll();
            }
        });

        document.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-lh-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-lh-action');
            if (action === 'create-manifest') handleCreateManifest(btn.getAttribute('data-dest'), btn);
            else if (action === 'seal-manifest') handleSealManifest(btn.getAttribute('data-id'), btn);
            else if (action === 'cancel-manifest') handleCancelManifest(btn.getAttribute('data-id'), btn.getAttribute('data-code'), btn);
            else if (action === 'remove-item') handleRemoveItem(btn.getAttribute('data-id'), btn.getAttribute('data-shipment-id'), btn.getAttribute('data-code'), btn);
            else if (action === 'open-receive') openReceiveModal(btn.getAttribute('data-id'));
            else if (action === 'open-resolve-missing') openResolveMissingModal(btn.getAttribute('data-id'), btn.getAttribute('data-shipment-id'), btn.getAttribute('data-code'));
            else if (action === 'add-item') {
                const mfId = btn.getAttribute('data-id');
                const input = document.querySelector('.lh-add-item-input[data-id="' + mfId + '"]');
                const code = (input?.value || '').trim().toUpperCase();
                if (!code) {
                    showAlert('warning', 'Vui lòng nhập mã vận đơn cần thêm vào bao.');
                    return;
                }
                btn.disabled = true;
                global.apiFetch('/api/ops/hubs/manifests/' + encodeURIComponent(mfId) + '/items', {
                    method: 'POST', body: { trackingCode: code }
                }).then(async function (res) {
                    if (!res.ok) showAlert('danger', await extractMsg(res, 'Không thể thêm kiện vào bao.'));
                    else { showAlert('success', 'Đã thêm kiện ' + code + ' vào bao.'); loadLinehaulAll(); }
                }).finally(function () { btn.disabled = false; });
            }
        });
        const meta = getHubMeta();
        if (!meta.isAdmin) {
            loadLinehaulAll();
        }
    });
})(window);

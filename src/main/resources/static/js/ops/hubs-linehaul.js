(function (global) {
    'use strict';

    const MF_META = {
        OPEN: { label: 'Đang đóng (OPEN)', cls: 'le-badge-neutral' },
        SEALED: { label: 'Đã niêm phong (SEALED)', cls: 'le-badge-info' },
        IN_TRANSIT: { label: 'Đang trung chuyển', cls: 'le-badge-warning' },
        RECEIVED: { label: 'Đã nhận đủ', cls: 'le-badge-success' },
        DISCREPANCY: { label: 'Lệch kiện (DISCREPANCY)', cls: 'le-badge-danger' }
    };

    let hubs = [];
    let hubMap = new Map();
    let sortGroups = [];
    let manifests = [];
    let trips = [];
    let receiveModal = null;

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
            const canReceive = actions.includes('RECEIVE_MANIFEST');
            const checkCell = canDispatch
                ? '<input type="checkbox" class="form-check-input lh-sealed-cb" value="' + esc(m.id) + '" data-dest="' + esc(m.destHubId) + '" data-origin="' + esc(m.originHubId) + '">'
                : '';
            const btns = [];
            if (m.status === 'OPEN' && canAddOrSeal) {
                btns.push('<input type="text" class="form-control form-control-sm font-monospace lh-add-item-input" data-id="' + esc(m.id) + '" style="width:120px;min-height:28px;" placeholder="Mã LX...">');
                btns.push('<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-lh-action="add-item" data-id="' + esc(m.id) + '">+ Kiện</button>');
                btns.push('<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-lh-action="seal-manifest" data-id="' + esc(m.id) + '">Niêm phong</button>');
            } else if (m.status === 'IN_TRANSIT' && canReceive) {
                btns.push('<button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-lh-action="open-receive" data-id="' + esc(m.id) + '">Quét nhận bao trung chuyển</button>');
            }
            const itemCount = Array.isArray(m.items) ? m.items.length : 0;
            const timeTxt = c.formatDateTime(m.receivedAt || m.sealedAt);
            const originTxt = manifestHubLabel(m.originHubCode, m.originHubName, m.originHubId);
            const destTxt = manifestHubLabel(m.destHubCode, m.destHubName, m.destHubId);
            return '<tr>' +
                '<td>' + checkCell + '</td>' +
                '<td class="font-monospace fw-bold">' + esc(m.code) + '</td>' +
                '<td class="small">' + esc(originTxt) + ' &rarr; ' + esc(destTxt) + '</td>' +
                '<td class="text-end le-tabular">' + itemCount + '</td>' +
                '<td><span class="le-badge ' + meta.cls + '">' + esc(meta.label) + '</span></td>' +
                '<td class="small le-tabular text-muted">' + esc(timeTxt) + '</td>' +
                '<td class="text-end"><div class="d-inline-flex gap-1">' + (btns.join('') || '<span class="small text-muted">—</span>') + '</div></td>' +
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

    document.addEventListener('DOMContentLoaded', function () {
        if (global.bootstrap) {
            const m = document.getElementById('receiveManifestModal');
            if (m) receiveModal = new global.bootstrap.Modal(m);
        }
        document.getElementById('btn-lh-refresh')?.addEventListener('click', loadLinehaulAll);
        document.getElementById('lh-hub-select')?.addEventListener('change', loadLinehaulAll);
        document.getElementById('lh-manifest-dir')?.addEventListener('change', loadLinehaulAll);
        document.getElementById('btn-lh-transit-scan')?.addEventListener('click', handleTransitScan);
        document.getElementById('btn-lh-dispatch-trip')?.addEventListener('click', handleDispatchTrip);
        document.getElementById('receive-manifest-form')?.addEventListener('submit', handleReceiveSubmit);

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
            else if (action === 'open-receive') openReceiveModal(btn.getAttribute('data-id'));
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

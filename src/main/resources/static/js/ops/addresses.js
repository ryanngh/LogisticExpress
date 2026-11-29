(function (global) {
    'use strict';

    const REGION_LABELS = {
        NORTH: { label: 'Miền Bắc', cls: 'le-badge-info' },
        CENTRAL: { label: 'Miền Trung', cls: 'le-badge-warning' },
        SOUTH: { label: 'Miền Nam', cls: 'le-badge-teal' }
    };

    const state = {
        provinces: [],
        hubs: [],
        hubMap: {},
        selectedRegion: '',
        selectedProvince: null,
        wards: [],
        selectedWardCodes: new Set(),
        pendingAssignCodes: [],
        isAdmin: false
    };

    let assignModalInstance = null;

    function showAlert(type, message) {
        const el = document.getElementById('addr-alert');
        if (!el) return;
        el.className = 'alert alert-' + type + ' mb-4';
        el.textContent = message;
        el.classList.remove('d-none');
        global.setTimeout(function () { el.classList.add('d-none'); }, 5000);
    }

    async function safeJson(url) {
        try {
            const res = await global.apiFetch(url, { method: 'GET' });
            if (!res || !res.ok) return null;
            return await res.json();
        } catch (_) {
            return null;
        }
    }

    function populateHubDropdowns() {
        const esc = global.opsCommon.escapeHtml;
        const opts = state.hubs.map(function (h) {
            return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
        }).join('');

        const filterSel = document.getElementById('ward-hub-filter');
        if (filterSel) {
            const prev = filterSel.value;
            filterSel.innerHTML = '<option value="">Tất cả Hub phụ trách</option>' + opts;
            if (prev) filterSel.value = prev;
        }

        const modalSel = document.getElementById('awh-hub-id');
        if (modalSel) {
            modalSel.innerHTML = '<option value="">-- Chọn Hub --</option>' + opts;
        }
    }

    function updateGlobalKpis() {
        const c = global.opsCommon;
        const counts = { NORTH: 0, CENTRAL: 0, SOUTH: 0 };
        state.provinces.forEach(function (p) {
            if (counts[p.region] !== undefined) counts[p.region]++;
        });

        const totalAssignedWards = state.hubs.reduce(function (sum, h) {
            return sum + (Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes.length : 0);
        }, 0);

        document.getElementById('addr-kpi-provinces').textContent = c.formatNumber(state.provinces.length);
        document.getElementById('addr-kpi-regions-sub').textContent =
            'Bắc: ' + counts.NORTH + ' · Trung: ' + counts.CENTRAL + ' · Nam: ' + counts.SOUTH;
        document.getElementById('addr-kpi-hub-count').textContent = state.hubs.length + ' Hub';
        document.getElementById('addr-kpi-global-wards').textContent = c.formatNumber(totalAssignedWards);
    }

    function updateProvinceKpis() {
        const c = global.opsCommon;
        const prov = state.selectedProvince;
        const total = state.wards.length;
        const assigned = state.wards.filter(function (w) { return !!w.assignedHubId; }).length;
        const pct = total > 0 ? Math.round((assigned / total) * 100) : 0;

        document.getElementById('addr-kpi-prov-code').textContent = prov ? prov.code : '--';
        document.getElementById('addr-kpi-wards').textContent = c.formatNumber(total);
        document.getElementById('addr-kpi-prov-name').textContent = prov ? prov.name : 'Chưa chọn Tỉnh/Thành';
        document.getElementById('addr-kpi-coverage').textContent = pct + '%';
        document.getElementById('addr-kpi-coverage-sub').textContent = 'Đã gán: ' + assigned + ' / ' + total + ' Phường/Xã';

        document.getElementById('ward-coverage-bar').style.width = pct + '%';
        document.getElementById('ward-coverage-bar-label').textContent = assigned + ' / ' + total + ' Phường/Xã (' + pct + '%)';
    }

    function renderProvinceList() {
        const container = document.getElementById('province-list');
        const countEl = document.getElementById('prov-list-count');
        if (!container) return;

        const q = (document.getElementById('prov-search').value || '').trim().toLowerCase();
        const filtered = state.provinces.filter(function (p) {
            if (state.selectedRegion && p.region !== state.selectedRegion) return false;
            if (q && !(p.name || '').toLowerCase().includes(q) && !(p.code || '').toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });

        if (countEl) countEl.textContent = filtered.length + ' Tỉnh/Thành';

        if (filtered.length === 0) {
            container.innerHTML = '<div class="text-center py-4 text-muted small">Không tìm thấy Tỉnh/Thành phù hợp.</div>';
            return;
        }

        const esc = global.opsCommon.escapeHtml;
        container.innerHTML = filtered.map(function (p) {
            const active = state.selectedProvince && state.selectedProvince.code === p.code;
            const reg = REGION_LABELS[p.region] || { label: p.region || '—', cls: 'le-badge-neutral' };
            return '<button type="button" class="le-addr-prov-btn' + (active ? ' is-active' : '') + '" data-prov-code="' + esc(p.code) + '">' +
                '<div class="min-w-0 text-start">' +
                    '<div class="fw-semibold text-truncate" style="font-size:13px;">' + esc(p.name) + '</div>' +
                    '<div class="small text-muted font-monospace">Mã: ' + esc(p.code) + '</div>' +
                '</div>' +
                '<span class="le-badge ' + reg.cls + '">' + esc(reg.label) + '</span>' +
            '</button>';
        }).join('');

        container.querySelectorAll('[data-prov-code]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const code = btn.getAttribute('data-prov-code');
                const found = state.provinces.find(function (p) { return p.code === code; });
                if (found) selectProvince(found);
            });
        });
    }

    function getFilteredWards() {
        const q = (document.getElementById('ward-search').value || '').trim().toLowerCase();
        const cov = document.getElementById('ward-coverage-filter').value;
        const hubId = document.getElementById('ward-hub-filter').value;

        return state.wards.filter(function (w) {
            if (cov === 'ASSIGNED' && !w.assignedHubId) return false;
            if (cov === 'UNASSIGNED' && w.assignedHubId) return false;
            if (hubId && w.assignedHubId !== hubId) return false;
            if (q && !(w.name || '').toLowerCase().includes(q) && !(w.code || '').toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
    }

    function updateBulkButton() {
        const btn = document.getElementById('btn-bulk-assign-hub');
        const countEl = document.getElementById('selected-ward-count');
        if (!btn || !countEl) return;
        const size = state.selectedWardCodes.size;
        countEl.textContent = String(size);
        btn.classList.toggle('d-none', size === 0);
    }

    function renderWardTable() {
        const tbody = document.getElementById('ward-table-body');
        if (!tbody) return;

        const rows = getFilteredWards();
        const colSpan = state.isAdmin ? 6 : 5;

        if (!state.selectedProvince) {
            tbody.innerHTML = '<tr><td colspan="' + colSpan + '" class="text-center py-5 text-muted">Vui lòng chọn Tỉnh/Thành phố ở cột bên trái.</td></tr>';
            return;
        }

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="' + colSpan + '" class="text-center py-5 text-muted">Không có Phường/Xã nào khớp điều kiện lọc.</td></tr>';
            return;
        }

        const esc = global.opsCommon.escapeHtml;
        tbody.innerHTML = rows.map(function (w) {
            const hub = w.assignedHubId ? state.hubMap[w.assignedHubId] : null;
            const checked = state.selectedWardCodes.has(w.code) ? ' checked' : '';
            const hasCoords = w.centerLat != null && w.centerLng != null;
            const mapsUrl = hasCoords
                ? 'https://www.google.com/maps?q=' + encodeURIComponent(w.centerLat + ',' + w.centerLng)
                : '';

            const chkCol = state.isAdmin
                ? '<td><input type="checkbox" class="form-check-input" data-ward-chk="' + esc(w.code) + '"' + checked + ' aria-label="Chọn ' + esc(w.name) + '"></td>'
                : '';

            const hubCol = hub
                ? '<span class="le-badge le-badge-teal">' + esc(hub.code) + '</span> ' +
                  '<span class="small">' + esc(hub.name) + '</span>'
                : '<span class="le-badge le-badge-warning">Chưa phủ Hub</span>';

            const coordCol = hasCoords
                ? '<a href="' + mapsUrl + '" target="_blank" rel="noopener" class="small font-monospace text-decoration-none" style="color:var(--le-info);">' +
                    Number(w.centerLat).toFixed(4) + ', ' + Number(w.centerLng).toFixed(4) +
                  '</a>'
                : '<span class="text-muted small">—</span>';

            const actionCol = state.isAdmin
                ? '<button type="button" class="le-btn le-btn-tertiary" style="min-height:30px;padding:3px 10px;font-size:12px;" data-assign-single="' + esc(w.code) + '">' +
                    (hub ? 'Đổi Hub' : 'Gán Hub') +
                  '</button>'
                : (hasCoords
                    ? '<a href="' + mapsUrl + '" target="_blank" rel="noopener" class="small fw-semibold text-decoration-none">Bản đồ</a>'
                    : '<span class="text-muted small">—</span>');

            return '<tr>' +
                chkCol +
                '<td class="font-monospace small text-muted">' + esc(w.code) + '</td>' +
                '<td class="fw-semibold">' + esc(w.name) + '</td>' +
                '<td>' + hubCol + '</td>' +
                '<td>' + coordCol + '</td>' +
                '<td class="text-end">' + actionCol + '</td>' +
            '</tr>';
        }).join('');

        if (state.isAdmin) {
            tbody.querySelectorAll('[data-ward-chk]').forEach(function (chk) {
                chk.addEventListener('change', function () {
                    const code = chk.getAttribute('data-ward-chk');
                    if (chk.checked) state.selectedWardCodes.add(code);
                    else state.selectedWardCodes.delete(code);
                    updateBulkButton();
                });
            });

            tbody.querySelectorAll('[data-assign-single]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    openAssignModal([btn.getAttribute('data-assign-single')]);
                });
            });
        }
    }

    async function selectProvince(prov) {
        state.selectedProvince = prov;
        state.selectedWardCodes.clear();
        updateBulkButton();
        const selectAll = document.getElementById('chk-select-all-wards');
        if (selectAll) selectAll.checked = false;

        renderProvinceList();

        const titleEl = document.getElementById('ward-panel-title');
        const subEl = document.getElementById('ward-panel-subtitle');
        const reg = REGION_LABELS[prov.region] ? REGION_LABELS[prov.region].label : prov.region;
        if (titleEl) titleEl.textContent = 'Phường / Xã thuộc ' + prov.name;
        if (subEl) subEl.textContent = 'Mã tỉnh: ' + prov.code + ' · Khu vực: ' + reg;

        const tbody = document.getElementById('ward-table-body');
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="' + (state.isAdmin ? 6 : 5) + '" class="text-center py-4 text-muted">Đang tải Phường/Xã...</td></tr>';
        }

        const wards = await safeJson('/api/public/provinces/' + encodeURIComponent(prov.code) + '/wards');
        state.wards = Array.isArray(wards) ? wards : [];
        updateProvinceKpis();
        renderWardTable();
    }

    function openAssignModal(codes) {
        if (!Array.isArray(codes) || codes.length === 0) return;
        state.pendingAssignCodes = codes.slice();

        const errEl = document.getElementById('awh-error');
        if (errEl) errEl.classList.add('d-none');

        document.getElementById('awh-count').textContent = String(codes.length);
        const esc = global.opsCommon.escapeHtml;
        const previewEl = document.getElementById('awh-preview-list');
        if (previewEl) {
            previewEl.innerHTML = codes.map(function (code) {
                const w = state.wards.find(function (item) { return item.code === code; });
                return '<span class="le-pill le-pill-neutral me-1 mb-1">' + esc(w ? w.name : code) + '</span>';
            }).join('');
        }

        if (!assignModalInstance && global.bootstrap) {
            assignModalInstance = new global.bootstrap.Modal(document.getElementById('assignWardHubModal'));
        }
        if (assignModalInstance) assignModalInstance.show();
    }

    async function handleAssignSubmit(e) {
        e.preventDefault();
        const errEl = document.getElementById('awh-error');
        if (errEl) errEl.classList.add('d-none');

        const hubId = document.getElementById('awh-hub-id').value;
        if (!hubId) {
            if (errEl) {
                errEl.textContent = 'Vui lòng chọn Hub để phân vùng.';
                errEl.classList.remove('d-none');
            }
            return;
        }

        const targetHub = state.hubMap[hubId];
        const merged = new Set(Array.isArray(targetHub && targetHub.assignedWardCodes) ? targetHub.assignedWardCodes : []);
        state.pendingAssignCodes.forEach(function (code) { merged.add(code); });

        const btn = document.getElementById('btn-confirm-assign-wards');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/hubs/' + encodeURIComponent(hubId) + '/wards', {
                method: 'PUT',
                body: { wardCodes: Array.from(merged) }
            });
            if (!res.ok) {
                let msg = 'Không thể cập nhật phân vùng Hub.';
                try {
                    const data = await res.json();
                    if (data && data.message) msg = data.message;
                } catch (_) { /* ignore */ }
                if (errEl) {
                    errEl.textContent = msg;
                    errEl.classList.remove('d-none');
                }
                return;
            }

            if (assignModalInstance) assignModalInstance.hide();
            state.selectedWardCodes.clear();
            updateBulkButton();
            showAlert('success', 'Đã gán ' + state.pendingAssignCodes.length + ' Phường/Xã vào ' + (targetHub ? targetHub.name : 'Hub') + '.');
            await loadAddressData(state.selectedProvince ? state.selectedProvince.code : null);
        } catch (_) {
            if (errEl) {
                errEl.textContent = 'Lỗi kết nối máy chủ khi cập nhật phân vùng.';
                errEl.classList.remove('d-none');
            }
        } finally {
            btn.disabled = false;
        }
    }

    function exportWardsCsv() {
        const rows = getFilteredWards();
        const provName = state.selectedProvince ? state.selectedProvince.name : '';
        const headers = ['Ma tinh', 'Ten tinh', 'Ma phuong/xa', 'Ten phuong/xa', 'Ma Hub', 'Ten Hub', 'Vi do', 'Kinh do'];
        const csvRows = rows.map(function (w) {
            const hub = w.assignedHubId ? state.hubMap[w.assignedHubId] : null;
            return [
                w.provinceCode || '',
                provName,
                w.code || '',
                w.name || '',
                hub ? hub.code : '',
                hub ? hub.name : 'Chua gan Hub',
                w.centerLat != null ? w.centerLat : '',
                w.centerLng != null ? w.centerLng : ''
            ].map(function (cell) {
                return '"' + String(cell).replace(/"/g, '""') + '"';
            }).join(',');
        });
        const csv = '\uFEFF' + [headers.join(',')].concat(csvRows).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-wards-' + (state.selectedProvince ? state.selectedProvince.code : 'all') + '.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    async function loadAddressData(keepProvinceCode) {
        const [provinces, hubs] = await Promise.all([
            safeJson('/api/public/provinces'),
            safeJson('/api/ops/hubs')
        ]);

        state.provinces = Array.isArray(provinces) ? provinces : [];
        state.hubs = Array.isArray(hubs) ? hubs : [];
        state.hubMap = {};
        state.hubs.forEach(function (h) { state.hubMap[h.id] = h; });

        populateHubDropdowns();
        updateGlobalKpis();
        renderProvinceList();

        if (state.provinces.length > 0) {
            const target = keepProvinceCode
                ? state.provinces.find(function (p) { return p.code === keepProvinceCode; })
                : state.provinces[0];
            await selectProvince(target || state.provinces[0]);
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        const main = document.getElementById('main-content');
        state.isAdmin = main && main.getAttribute('data-is-admin') === 'true';

        document.querySelectorAll('[data-region]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                document.querySelectorAll('[data-region]').forEach(function (b) { b.classList.remove('is-active'); });
                btn.classList.add('is-active');
                state.selectedRegion = btn.getAttribute('data-region') || '';
                renderProvinceList();
            });
        });

        const provSearch = document.getElementById('prov-search');
        if (provSearch) provSearch.addEventListener('input', renderProvinceList);

        ['ward-search', 'ward-coverage-filter', 'ward-hub-filter'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderWardTable);
        });

        const selectAll = document.getElementById('chk-select-all-wards');
        if (selectAll) {
            selectAll.addEventListener('change', function () {
                const visible = getFilteredWards();
                if (selectAll.checked) {
                    visible.forEach(function (w) { state.selectedWardCodes.add(w.code); });
                } else {
                    visible.forEach(function (w) { state.selectedWardCodes.delete(w.code); });
                }
                updateBulkButton();
                renderWardTable();
            });
        }

        const bulkBtn = document.getElementById('btn-bulk-assign-hub');
        if (bulkBtn) {
            bulkBtn.addEventListener('click', function () {
                openAssignModal(Array.from(state.selectedWardCodes));
            });
        }

        const assignForm = document.getElementById('assign-ward-hub-form');
        if (assignForm) assignForm.addEventListener('submit', handleAssignSubmit);

        const refreshBtn = document.getElementById('btn-refresh-addr');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', function () {
                loadAddressData(state.selectedProvince ? state.selectedProvince.code : null);
            });
        }

        const exportBtn = document.getElementById('btn-export-wards-csv');
        if (exportBtn) exportBtn.addEventListener('click', exportWardsCsv);

        loadAddressData(null);
    });
})(window);

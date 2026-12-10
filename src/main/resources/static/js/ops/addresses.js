(function (global) {
    'use strict';

    const REGION_LABELS = {
        NORTH: { label: 'Miền Bắc', cls: 'le-badge-info' },
        CENTRAL: { label: 'Miền Trung', cls: 'le-badge-warning' },
        SOUTH: { label: 'Miền Nam', cls: 'le-badge-teal' }
    };

    const VALID_REGIONS = new Set(['NORTH', 'CENTRAL', 'SOUTH']);
    const MAX_CSV_BYTES = 5 * 1024 * 1024;

    const state = {
        provinces: [],
        hubs: [],
        hubMap: {},
        selectedRegion: '',
        selectedProvince: null,
        wards: [],
        selectedWardCodes: new Set(),
        pendingAssignCodes: [],
        isAdmin: false,
        canManageMappings: false,
        activeTab: 'directory',
        mappings: [],
        reviewQueue: [],
        csvEntityType: 'WARD',
        csvFile: null,
        csvParsed: null,
        createUnitType: 'WARD',
        unitModalMode: 'CREATE',
        editingUnitCode: null,
        mappingPage: 0,
        mappingTotalPages: 1,
        mappingTotalElements: 0
    };

    let assignModalInstance = null;
    let importCsvModalInstance = null;
    let createUnitModalInstance = null;
    let mappingModalInstance = null;
    let verifyQueueModalInstance = null;
    let mappingSearchTimer = null;

    function showAlert(type, message) {
        global.opsCommon.showToast(message, type);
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
        const localHubs = state.hubs.filter(function (h) { return h.level === 'LOCAL_POST_OFFICE'; });
        const opts = localHubs.map(function (h) {
            return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
        }).join('');

        const filterSel = document.getElementById('ward-hub-filter');
        if (filterSel) {
            const prev = filterSel.value;
            filterSel.innerHTML = '<option value="">Tất cả Bưu cục phụ trách</option>' + opts;
            if (prev) filterSel.value = prev;
        }

        const modalSel = document.getElementById('awh-hub-id');
        if (modalSel) {
            modalSel.innerHTML = '<option value="">-- Chọn Bưu cục địa phương --</option>' + opts;
        }

        const createWardHubSel = document.getElementById('cau-ward-hub');
        if (createWardHubSel) {
            const prevHub = createWardHubSel.value;
            createWardHubSel.innerHTML = '<option value="">-- Chưa gán Bưu cục --</option>' + opts;
            if (prevHub) createWardHubSel.value = prevHub;
        }
    }

    function populateProvinceDropdowns() {
        const esc = global.opsCommon.escapeHtml;
        const sel = document.getElementById('cau-ward-province');
        if (!sel) return;
        const prev = sel.value;
        const opts = state.provinces.map(function (p) {
            return '<option value="' + esc(p.code) + '">' + esc(p.name) + ' (' + esc(p.code) + ')</option>';
        }).join('');
        sel.innerHTML = '<option value="">-- Chọn Tỉnh / Thành phố --</option>' + opts;
        if (prev && state.provinces.some(function (p) { return p.code === prev; })) {
            sel.value = prev;
        } else if (state.selectedProvince) {
            sel.value = state.selectedProvince.code;
        }
    }

    function updateGlobalKpis() {
        const c = global.opsCommon;
        const counts = { NORTH: 0, CENTRAL: 0, SOUTH: 0 };
        state.provinces.forEach(function (p) {
            if (counts[p.region] !== undefined) counts[p.region]++;
        });

        const localHubs = state.hubs.filter(function (h) { return h.level === 'LOCAL_POST_OFFICE'; });
        const totalAssignedWards = localHubs.reduce(function (sum, h) {
            return sum + (Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes.length : 0);
        }, 0);

        document.getElementById('addr-kpi-provinces').textContent = c.formatNumber(state.provinces.length);
        document.getElementById('addr-kpi-regions-sub').textContent =
            'Bắc: ' + counts.NORTH + ' · Trung: ' + counts.CENTRAL + ' · Nam: ' + counts.SOUTH;
        document.getElementById('addr-kpi-hub-count').textContent = localHubs.length + ' Bưu cục';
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
                ? '<div class="d-inline-flex align-items-center justify-content-end gap-1">' +
                    '<button type="button" class="le-btn le-btn-tertiary" style="min-height:30px;padding:3px 10px;font-size:12px;" data-edit-ward="' + esc(w.code) + '">Sửa</button>' +
                    '<button type="button" class="le-btn le-btn-tertiary" style="min-height:30px;padding:3px 10px;font-size:12px;" data-assign-single="' + esc(w.code) + '">' +
                      (hub ? 'Đổi Hub' : 'Gán Hub') +
                    '</button>' +
                  '</div>'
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

            tbody.querySelectorAll('[data-edit-ward]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    const code = btn.getAttribute('data-edit-ward');
                    const found = state.wards.find(function (item) { return item.code === code; });
                    if (found) openEditWardModal(found);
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

        const editProvBtn = document.getElementById('btn-edit-selected-province');
        if (editProvBtn) editProvBtn.classList.toggle('d-none', !(state.isAdmin && prov));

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

    /* ==================== CSV IMPORT MODAL ==================== */

    function setCsvModalAlert(type, message) {
        const el = document.getElementById('imp-csv-alert');
        if (!el) return;
        if (!message) {
            el.className = 'alert d-none mb-0 py-2 small';
            el.textContent = '';
            return;
        }
        el.className = 'alert alert-' + type + ' mb-0 py-2 small';
        el.textContent = message;
    }

    function formatBytes(bytes) {
        if (!bytes || bytes < 1024) return (bytes || 0) + ' B';
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
    }

    function parseCsvText(rawText) {
        const text = String(rawText || '').replace(/^\uFEFF/, '');
        const rows = [];
        let row = [];
        let field = '';
        let inQuotes = false;

        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (inQuotes) {
                if (ch === '"') {
                    if (text[i + 1] === '"') {
                        field += '"';
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    field += ch;
                }
            } else if (ch === '"') {
                inQuotes = true;
            } else if (ch === ',') {
                row.push(field.trim());
                field = '';
            } else if (ch === '\r' || ch === '\n') {
                if (ch === '\r' && text[i + 1] === '\n') i++;
                row.push(field.trim());
                if (row.some(function (cell) { return cell !== ''; })) {
                    rows.push(row);
                }
                row = [];
                field = '';
            } else {
                field += ch;
            }
        }
        if (field.length > 0 || row.length > 0) {
            row.push(field.trim());
            if (row.some(function (cell) { return cell !== ''; })) {
                rows.push(row);
            }
        }
        return rows;
    }

    function validateCsvRows(rawRows, entityType) {
        if (!rawRows || rawRows.length < 2) {
            return {
                headerError: 'Tệp CSV cần có ít nhất 1 dòng tiêu đề cột và 1 dòng dữ liệu.',
                items: [],
                total: 0,
                valid: 0,
                invalid: 0
            };
        }

        const headerMap = {};
        rawRows[0].forEach(function (col, idx) {
            headerMap[col.toLowerCase().trim()] = idx;
        });

        const requiredCols = entityType === 'PROVINCE'
            ? ['code', 'name', 'region']
            : ['province_code', 'code', 'name'];
        const missingCols = requiredCols.filter(function (c) { return headerMap[c] === undefined; });

        if (missingCols.length > 0) {
            return {
                headerError: 'Thiếu cột bắt buộc: ' + missingCols.join(', ') + '. Vui lòng tải file mẫu để đối chiếu.',
                items: [],
                total: 0,
                valid: 0,
                invalid: 0
            };
        }

        const seenCodes = new Set();
        const items = [];
        let validCount = 0;
        let invalidCount = 0;

        for (let r = 1; r < rawRows.length; r++) {
            const cells = rawRows[r];
            const errors = [];
            const lineNo = r + 1;

            if (entityType === 'PROVINCE') {
                const code = (cells[headerMap.code] || '').trim();
                const name = (cells[headerMap.name] || '').trim();
                const region = (cells[headerMap.region] || '').trim().toUpperCase();

                if (!code) errors.push('Thiếu mã tỉnh');
                else if (code.length > 20) errors.push('Mã > 20 ký tự');
                else if (seenCodes.has(code)) errors.push('Trùng mã trong tệp');
                else seenCodes.add(code);

                if (!name) errors.push('Thiếu tên tỉnh');
                else if (name.length > 100) errors.push('Tên > 100 ký tự');

                if (!VALID_REGIONS.has(region)) errors.push('Miền phải là NORTH/CENTRAL/SOUTH');

                const isValid = errors.length === 0;
                if (isValid) validCount++; else invalidCount++;
                items.push({ lineNo: lineNo, code: code, name: name, region: region, valid: isValid, errors: errors });
            } else {
                const provinceCode = (cells[headerMap.province_code] || '').trim();
                const code = (cells[headerMap.code] || '').trim();
                const name = (cells[headerMap.name] || '').trim();
                const latRaw = headerMap.center_lat !== undefined ? (cells[headerMap.center_lat] || '').trim() : '';
                const lngRaw = headerMap.center_lng !== undefined ? (cells[headerMap.center_lng] || '').trim() : '';

                if (!provinceCode) errors.push('Thiếu province_code');
                else if (provinceCode.length > 20) errors.push('Mã tỉnh > 20 ký tự');

                if (!code) errors.push('Thiếu mã phường/xã');
                else if (code.length > 20) errors.push('Mã > 20 ký tự');
                else if (seenCodes.has(code)) errors.push('Trùng mã trong tệp');
                else seenCodes.add(code);

                if (!name) errors.push('Thiếu tên phường/xã');
                else if (name.length > 120) errors.push('Tên > 120 ký tự');

                if ((latRaw && !lngRaw) || (!latRaw && lngRaw)) {
                    errors.push('Cần nhập đủ cả Lat và Lng');
                } else if (latRaw && lngRaw) {
                    const lat = Number(latRaw);
                    const lng = Number(lngRaw);
                    if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors.push('Lat ngoài [-90, 90]');
                    if (!Number.isFinite(lng) || lng < -180 || lng > 180) errors.push('Lng ngoài [-180, 180]');
                }

                const isValid = errors.length === 0;
                if (isValid) validCount++; else invalidCount++;
                items.push({
                    lineNo: lineNo,
                    provinceCode: provinceCode,
                    code: code,
                    name: name,
                    coords: latRaw && lngRaw ? (latRaw + ', ' + lngRaw) : '—',
                    valid: isValid,
                    errors: errors
                });
            }
        }

        return {
            headerError: null,
            items: items,
            total: items.length,
            valid: validCount,
            invalid: invalidCount
        };
    }

    function updateCsvEntityUI() {
        const isProv = state.csvEntityType === 'PROVINCE';
        document.querySelectorAll('[data-csv-entity]').forEach(function (btn) {
            const active = btn.getAttribute('data-csv-entity') === state.csvEntityType;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });

        const hint = document.getElementById('imp-csv-schema-hint');
        const note = document.getElementById('imp-csv-schema-note');
        if (hint) {
            hint.textContent = isProv
                ? 'code, name, region'
                : 'province_code, code, name, center_lat, center_lng';
        }
        if (note) {
            note.innerHTML = isProv
                ? 'Giá trị <code>region</code> hợp lệ: <code>NORTH</code>, <code>CENTRAL</code> hoặc <code>SOUTH</code>.'
                : 'Cột <code>center_lat</code>, <code>center_lng</code> có thể để trống; <code>province_code</code> phải khớp mã Tỉnh/Thành hiện có.';
        }

        if (state.csvFile) {
            readAndValidateCsvFile(state.csvFile);
        }
    }

    function clearCsvSelection() {
        state.csvFile = null;
        state.csvParsed = null;
        const input = document.getElementById('imp-csv-file');
        if (input) input.value = '';
        const bar = document.getElementById('imp-csv-file-bar');
        if (bar) bar.classList.add('d-none');
        const preview = document.getElementById('imp-csv-preview-wrap');
        if (preview) preview.classList.add('d-none');
        const footerHint = document.getElementById('imp-csv-footer-hint');
        if (footerHint) footerHint.textContent = 'Chưa chọn tệp dữ liệu.';
        const submitBtn = document.getElementById('btn-confirm-import-csv');
        if (submitBtn) submitBtn.disabled = true;
        setCsvModalAlert(null, '');
    }

    function renderCsvPreview(parsed) {
        const previewWrap = document.getElementById('imp-csv-preview-wrap');
        const headEl = document.getElementById('imp-csv-preview-head');
        const bodyEl = document.getElementById('imp-csv-preview-body');
        const submitBtn = document.getElementById('btn-confirm-import-csv');
        const footerHint = document.getElementById('imp-csv-footer-hint');
        const esc = global.opsCommon.escapeHtml;

        if (!parsed || parsed.headerError) {
            if (previewWrap) previewWrap.classList.add('d-none');
            if (submitBtn) submitBtn.disabled = true;
            setCsvModalAlert('danger', parsed ? parsed.headerError : 'Không thể đọc tệp CSV.');
            if (footerHint) footerHint.textContent = 'Tệp chưa đạt chuẩn định dạng.';
            return;
        }

        setCsvModalAlert(null, '');
        document.getElementById('imp-stat-total').textContent = String(parsed.total);
        document.getElementById('imp-stat-valid').textContent = String(parsed.valid);
        document.getElementById('imp-stat-invalid').textContent = String(parsed.invalid);

        const isProv = state.csvEntityType === 'PROVINCE';
        if (headEl) {
            headEl.innerHTML = isProv
                ? '<tr><th>Dòng</th><th>Mã tỉnh</th><th>Tên Tỉnh / Thành phố</th><th>Miền</th><th>Trạng thái</th></tr>'
                : '<tr><th>Dòng</th><th>Mã tỉnh</th><th>Mã phường/xã</th><th>Tên Phường / Xã</th><th>Tọa độ</th><th>Trạng thái</th></tr>';
        }

        if (bodyEl) {
            const sample = parsed.items.slice(0, 10);
            bodyEl.innerHTML = sample.map(function (it) {
                const statusBadge = it.valid
                    ? '<span class="le-badge le-badge-success">Hợp lệ</span>'
                    : '<span class="le-badge le-badge-danger">' + esc(it.errors.join('; ')) + '</span>';

                if (isProv) {
                    return '<tr>' +
                        '<td class="le-tabular text-muted">' + it.lineNo + '</td>' +
                        '<td class="font-monospace">' + esc(it.code || '—') + '</td>' +
                        '<td class="fw-semibold">' + esc(it.name || '—') + '</td>' +
                        '<td class="font-monospace">' + esc(it.region || '—') + '</td>' +
                        '<td>' + statusBadge + '</td>' +
                    '</tr>';
                }
                return '<tr>' +
                    '<td class="le-tabular text-muted">' + it.lineNo + '</td>' +
                    '<td class="font-monospace">' + esc(it.provinceCode || '—') + '</td>' +
                    '<td class="font-monospace">' + esc(it.code || '—') + '</td>' +
                    '<td class="fw-semibold">' + esc(it.name || '—') + '</td>' +
                    '<td class="font-monospace small text-muted">' + esc(it.coords) + '</td>' +
                    '<td>' + statusBadge + '</td>' +
                '</tr>';
            }).join('');
        }

        if (previewWrap) previewWrap.classList.remove('d-none');
        if (submitBtn) submitBtn.disabled = parsed.valid === 0;
        if (footerHint) {
            footerHint.textContent = parsed.valid > 0
                ? 'Sẵn sàng nhập ' + parsed.valid + ' / ' + parsed.total + ' dòng hợp lệ.'
                : 'Không có dòng hợp lệ nào để nhập.';
        }
    }

    function readAndValidateCsvFile(file) {
        if (!file) return;
        const nameLower = (file.name || '').toLowerCase();
        if (!nameLower.endsWith('.csv') && file.type !== 'text/csv') {
            clearCsvSelection();
            setCsvModalAlert('danger', 'Định dạng tệp không hợp lệ. Vui lòng chọn tệp có phần mở rộng .csv.');
            return;
        }
        if (file.size > MAX_CSV_BYTES) {
            clearCsvSelection();
            setCsvModalAlert('danger', 'Tệp vượt quá giới hạn 5 MB (' + formatBytes(file.size) + ').');
            return;
        }

        state.csvFile = file;
        document.getElementById('imp-csv-file-name').textContent = file.name;
        document.getElementById('imp-csv-file-meta').textContent = formatBytes(file.size) + ' · Đang phân tích...';
        document.getElementById('imp-csv-file-bar').classList.remove('d-none');

        const reader = new FileReader();
        reader.onload = function (ev) {
            const rawRows = parseCsvText(ev.target.result);
            const parsed = validateCsvRows(rawRows, state.csvEntityType);
            state.csvParsed = parsed;
            document.getElementById('imp-csv-file-meta').textContent =
                formatBytes(file.size) + ' · ' + parsed.total + ' dòng dữ liệu';
            renderCsvPreview(parsed);
        };
        reader.onerror = function () {
            setCsvModalAlert('danger', 'Không thể đọc nội dung tệp từ trình duyệt.');
        };
        reader.readAsText(file, 'UTF-8');
    }

    function downloadCsvTemplate() {
        const isProv = state.csvEntityType === 'PROVINCE';
        const lines = isProv
            ? [
                'code,name,region',
                '79,"TP. Hồ Chí Minh",SOUTH',
                '01,"TP. Hà Nội",NORTH',
                '48,"TP. Đà Nẵng",CENTRAL'
            ]
            : [
                'province_code,code,name,center_lat,center_lng',
                '79,26734,"Phường Sài Gòn",10.776900,106.700900',
                '79,26740,"Phường Tân Bình",10.801400,106.652600',
                '01,00166,"Phường Cầu Giấy",21.031300,105.798900'
            ];
        const csv = '\uFEFF' + lines.join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = isProv ? 'mau-tinh-thanh-2cap.csv' : 'mau-phuong-xa-2cap.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function openImportCsvModal() {
        clearCsvSelection();
        state.csvEntityType = 'WARD';
        updateCsvEntityUI();
        if (!importCsvModalInstance && global.bootstrap) {
            importCsvModalInstance = new global.bootstrap.Modal(document.getElementById('importAddressCsvModal'));
        }
        if (importCsvModalInstance) importCsvModalInstance.show();
    }

    async function handleImportCsvSubmit(e) {
        e.preventDefault();
        if (!state.csvFile || !state.csvParsed || state.csvParsed.valid === 0) {
            setCsvModalAlert('danger', 'Vui lòng chọn tệp CSV có ít nhất 1 dòng hợp lệ.');
            return;
        }

        const btn = document.getElementById('btn-confirm-import-csv');
        btn.disabled = true;
        setCsvModalAlert(null, '');

        const formData = new FormData();
        formData.append('file', state.csvFile);
        formData.append('entityType', state.csvEntityType);
        formData.append('upsert', document.getElementById('imp-csv-upsert').checked ? 'true' : 'false');

        try {
            const res = await global.apiFetch('/api/ops/addresses/import-csv', {
                method: 'POST',
                body: formData
            });

            if (res.status === 404 || res.status === 405 || res.status === 501) {
                setCsvModalAlert(
                    'warning',
                    'Đã kiểm tra hợp lệ ' + state.csvParsed.valid + '/' + state.csvParsed.total +
                    ' dòng trên giao diện, nhưng API backend POST /api/ops/addresses/import-csv chưa được triển khai (đã ghi nhận tại ui-public-track-and-quote.md).'
                );
                return;
            }

            if (!res.ok) {
                let msg = 'Không thể nhập dữ liệu địa giới từ tệp CSV.';
                try {
                    const data = await res.json();
                    if (data && data.message) msg = data.message;
                } catch (_) { /* ignore */ }
                setCsvModalAlert('danger', msg);
                return;
            }

            if (importCsvModalInstance) importCsvModalInstance.hide();
            showAlert('success', 'Đã nhập thành công ' + state.csvParsed.valid + ' bản ghi địa giới hành chính từ tệp CSV.');
            await loadAddressData(state.selectedProvince ? state.selectedProvince.code : null);
        } catch (_) {
            setCsvModalAlert('danger', 'Lỗi kết nối máy chủ khi gửi tệp CSV.');
        } finally {
            btn.disabled = !state.csvParsed || state.csvParsed.valid === 0;
        }
    }

    /* ==================== CREATE ADMINISTRATIVE UNIT MODAL ==================== */

    function setCreateUnitAlert(type, message) {
        const el = document.getElementById('cau-alert');
        if (!el) return;
        if (!message) {
            el.className = 'alert d-none mb-0 py-2 small';
            el.textContent = '';
            return;
        }
        el.className = 'alert alert-' + type + ' mb-0 py-2 small';
        el.textContent = message;
    }

    function clearCreateUnitValidation() {
        const form = document.getElementById('create-admin-unit-form');
        if (!form) return;
        form.querySelectorAll('.is-invalid').forEach(function (el) {
            el.classList.remove('is-invalid');
        });
        setCreateUnitAlert(null, '');
    }

    function setFieldError(inputId, errId, message) {
        const input = document.getElementById(inputId);
        const errEl = document.getElementById(errId);
        if (input) input.classList.add('is-invalid');
        if (errEl && message) errEl.textContent = message;
        return input;
    }

    function updateCreateUnitTypeUI(unitType) {
        state.createUnitType = unitType === 'PROVINCE' ? 'PROVINCE' : 'WARD';
        const isProv = state.createUnitType === 'PROVINCE';

        document.querySelectorAll('[data-unit-type]').forEach(function (btn) {
            const active = btn.getAttribute('data-unit-type') === state.createUnitType;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });

        const provFields = document.getElementById('cau-province-fields');
        const wardFields = document.getElementById('cau-ward-fields');
        if (provFields) provFields.classList.toggle('d-none', !isProv);
        if (wardFields) wardFields.classList.toggle('d-none', isProv);

        clearCreateUnitValidation();
    }

    function setUnitCodeReadOnly(isReadOnly) {
        ['cau-prov-code', 'cau-ward-code'].forEach(function (id) {
            const el = document.getElementById(id);
            if (!el) return;
            el.readOnly = isReadOnly;
            el.classList.toggle('bg-light', isReadOnly);
        });
    }

    function openCreateAdminUnitModal() {
        const form = document.getElementById('create-admin-unit-form');
        if (form) form.reset();
        state.unitModalMode = 'CREATE';
        state.editingUnitCode = null;
        setUnitCodeReadOnly(false);
        populateProvinceDropdowns();
        populateHubDropdowns();

        const typeGroup = document.getElementById('cau-unit-type-group');
        if (typeGroup) typeGroup.classList.remove('d-none');

        const titleEl = document.getElementById('createAdminUnitModalTitle');
        const subEl = document.getElementById('createAdminUnitModalSubtitle');
        const submitLbl = document.getElementById('cau-submit-label');
        if (titleEl) titleEl.textContent = 'Thêm đơn vị hành chính';
        if (subEl) subEl.textContent = 'Bổ sung Tỉnh/Thành phố hoặc Phường/Xã vào chuẩn địa giới hành chính 2 cấp.';
        if (submitLbl) submitLbl.textContent = 'Lưu đơn vị hành chính';

        const defaultType = state.provinces.length > 0 ? 'WARD' : 'PROVINCE';
        updateCreateUnitTypeUI(defaultType);

        if (state.selectedProvince) {
            const provSel = document.getElementById('cau-ward-province');
            if (provSel) provSel.value = state.selectedProvince.code;
        }

        if (!createUnitModalInstance && global.bootstrap) {
            createUnitModalInstance = new global.bootstrap.Modal(document.getElementById('createAdminUnitModal'));
        }
        if (createUnitModalInstance) createUnitModalInstance.show();
    }

    function openEditProvinceModal(prov) {
        if (!prov) return;
        const form = document.getElementById('create-admin-unit-form');
        if (form) form.reset();
        state.unitModalMode = 'EDIT';
        state.editingUnitCode = prov.code;
        updateCreateUnitTypeUI('PROVINCE');
        setUnitCodeReadOnly(true);

        const typeGroup = document.getElementById('cau-unit-type-group');
        if (typeGroup) typeGroup.classList.add('d-none');

        const titleEl = document.getElementById('createAdminUnitModalTitle');
        const subEl = document.getElementById('createAdminUnitModalSubtitle');
        const submitLbl = document.getElementById('cau-submit-label');
        if (titleEl) titleEl.textContent = 'Cập nhật Tỉnh / Thành phố';
        if (subEl) subEl.textContent = 'Chỉnh sửa tên hiển thị hoặc khu vực miền của Tỉnh/Thành phố.';
        if (submitLbl) submitLbl.textContent = 'Lưu thay đổi';

        document.getElementById('cau-prov-code').value = prov.code || '';
        document.getElementById('cau-prov-name').value = prov.name || '';
        document.getElementById('cau-prov-region').value = prov.region || '';

        if (!createUnitModalInstance && global.bootstrap) {
            createUnitModalInstance = new global.bootstrap.Modal(document.getElementById('createAdminUnitModal'));
        }
        if (createUnitModalInstance) createUnitModalInstance.show();
    }

    function openEditWardModal(ward) {
        if (!ward) return;
        const form = document.getElementById('create-admin-unit-form');
        if (form) form.reset();
        populateProvinceDropdowns();
        populateHubDropdowns();

        state.unitModalMode = 'EDIT';
        state.editingUnitCode = ward.code;
        updateCreateUnitTypeUI('WARD');
        setUnitCodeReadOnly(true);

        const typeGroup = document.getElementById('cau-unit-type-group');
        if (typeGroup) typeGroup.classList.add('d-none');

        const titleEl = document.getElementById('createAdminUnitModalTitle');
        const subEl = document.getElementById('createAdminUnitModalSubtitle');
        const submitLbl = document.getElementById('cau-submit-label');
        if (titleEl) titleEl.textContent = 'Cập nhật Phường / Xã';
        if (subEl) subEl.textContent = 'Chỉnh sửa tên, Tỉnh/Thành trực thuộc, tọa độ tâm GPS hoặc Hub phụ trách.';
        if (submitLbl) submitLbl.textContent = 'Lưu thay đổi';

        document.getElementById('cau-ward-province').value = ward.provinceCode || (state.selectedProvince ? state.selectedProvince.code : '');
        document.getElementById('cau-ward-code').value = ward.code || '';
        document.getElementById('cau-ward-name').value = ward.name || '';
        document.getElementById('cau-ward-lat').value = ward.centerLat != null ? ward.centerLat : '';
        document.getElementById('cau-ward-lng').value = ward.centerLng != null ? ward.centerLng : '';
        document.getElementById('cau-ward-hub').value = ward.assignedHubId || '';

        if (!createUnitModalInstance && global.bootstrap) {
            createUnitModalInstance = new global.bootstrap.Modal(document.getElementById('createAdminUnitModal'));
        }
        if (createUnitModalInstance) createUnitModalInstance.show();
    }

    async function handleCreateAdminUnitSubmit(e) {
        e.preventDefault();
        clearCreateUnitValidation();

        const isEdit = state.unitModalMode === 'EDIT';
        const isProv = state.createUnitType === 'PROVINCE';
        let firstInvalid = null;
        let endpoint = '';
        let method = isEdit ? 'PUT' : 'POST';
        let payload = null;
        let keepProvinceCode = state.selectedProvince ? state.selectedProvince.code : null;
        let successLabel = '';

        if (isProv) {
            const code = isEdit
                ? state.editingUnitCode
                : (document.getElementById('cau-prov-code').value || '').trim().toUpperCase();
            const name = (document.getElementById('cau-prov-name').value || '').trim();
            const region = (document.getElementById('cau-prov-region').value || '').trim().toUpperCase();

            if (!isEdit) {
                if (!code || code.length > 20) {
                    firstInvalid = firstInvalid || setFieldError('cau-prov-code', 'cau-prov-code-err', 'Vui lòng nhập mã Tỉnh/Thành (1–20 ký tự).');
                } else if (state.provinces.some(function (p) { return (p.code || '').toUpperCase() === code; })) {
                    firstInvalid = firstInvalid || setFieldError('cau-prov-code', 'cau-prov-code-err', 'Mã Tỉnh/Thành "' + code + '" đã tồn tại trong danh mục.');
                }
            }

            if (!name || name.length > 100) {
                firstInvalid = firstInvalid || setFieldError('cau-prov-name', 'cau-prov-name-err', 'Vui lòng nhập tên Tỉnh/Thành phố (1–100 ký tự).');
            }

            if (!VALID_REGIONS.has(region)) {
                firstInvalid = firstInvalid || setFieldError('cau-prov-region', 'cau-prov-region-err', 'Vui lòng chọn khu vực miền (Bắc / Trung / Nam).');
            }

            endpoint = isEdit
                ? '/api/ops/addresses/provinces/' + encodeURIComponent(code)
                : '/api/ops/addresses/provinces';
            payload = isEdit
                ? { name: name, region: region }
                : { code: code, name: name, region: region };
            keepProvinceCode = code;
            successLabel = 'Tỉnh/Thành phố "' + name + '" (' + code + ')';
        } else {
            const provinceCode = (document.getElementById('cau-ward-province').value || '').trim();
            const code = isEdit
                ? state.editingUnitCode
                : (document.getElementById('cau-ward-code').value || '').trim().toUpperCase();
            const name = (document.getElementById('cau-ward-name').value || '').trim();
            const latRaw = (document.getElementById('cau-ward-lat').value || '').trim();
            const lngRaw = (document.getElementById('cau-ward-lng').value || '').trim();
            const hubId = (document.getElementById('cau-ward-hub').value || '').trim();

            if (!provinceCode) {
                firstInvalid = firstInvalid || setFieldError('cau-ward-province', 'cau-ward-province-err', 'Vui lòng chọn Tỉnh/Thành phố trực thuộc.');
            }

            if (!isEdit) {
                if (!code || code.length > 20) {
                    firstInvalid = firstInvalid || setFieldError('cau-ward-code', 'cau-ward-code-err', 'Vui lòng nhập mã Phường/Xã (1–20 ký tự).');
                } else if (state.selectedProvince && state.selectedProvince.code === provinceCode &&
                    state.wards.some(function (w) { return (w.code || '').toUpperCase() === code; })) {
                    firstInvalid = firstInvalid || setFieldError('cau-ward-code', 'cau-ward-code-err', 'Mã Phường/Xã "' + code + '" đã tồn tại trong Tỉnh này.');
                }
            }

            if (!name || name.length > 120) {
                firstInvalid = firstInvalid || setFieldError('cau-ward-name', 'cau-ward-name-err', 'Vui lòng nhập tên Phường/Xã (1–120 ký tự).');
            }

            let centerLat = null;
            let centerLng = null;
            if ((latRaw && !lngRaw) || (!latRaw && lngRaw)) {
                firstInvalid = firstInvalid || setFieldError(latRaw ? 'cau-ward-lng' : 'cau-ward-lat', latRaw ? 'cau-ward-lng-err' : 'cau-ward-lat-err', 'Cần nhập đầy đủ cả Vĩ độ (Lat) và Kinh độ (Lng).');
            } else if (latRaw && lngRaw) {
                centerLat = Number(latRaw);
                centerLng = Number(lngRaw);
                if (!Number.isFinite(centerLat) || centerLat < -90 || centerLat > 90) {
                    firstInvalid = firstInvalid || setFieldError('cau-ward-lat', 'cau-ward-lat-err', 'Vĩ độ phải nằm trong khoảng [-90, 90].');
                }
                if (!Number.isFinite(centerLng) || centerLng < -180 || centerLng > 180) {
                    firstInvalid = firstInvalid || setFieldError('cau-ward-lng', 'cau-ward-lng-err', 'Kinh độ phải nằm trong khoảng [-180, 180].');
                }
            }

            endpoint = isEdit
                ? '/api/ops/addresses/wards/' + encodeURIComponent(code)
                : '/api/ops/addresses/wards';
            payload = isEdit
                ? {
                    provinceCode: provinceCode,
                    name: name,
                    centerLat: centerLat,
                    centerLng: centerLng,
                    assignedHubId: hubId || null
                }
                : {
                    provinceCode: provinceCode,
                    code: code,
                    name: name,
                    centerLat: centerLat,
                    centerLng: centerLng,
                    assignedHubId: hubId || null
                };
            keepProvinceCode = provinceCode;
            successLabel = 'Phường/Xã "' + name + '" (' + code + ')';
        }

        if (firstInvalid) {
            firstInvalid.focus();
            return;
        }

        const btn = document.getElementById('btn-confirm-create-unit');
        btn.disabled = true;
        try {
            const res = await global.apiFetch(endpoint, {
                method: method,
                body: payload
            });

            if (res.status === 404 || res.status === 405 || res.status === 501) {
                setCreateUnitAlert(
                    'warning',
                    isEdit
                        ? 'Không tìm thấy đơn vị hành chính cần cập nhật hoặc API chưa khả dụng.'
                        : 'Tính năng tạo mới trực tiếp hiện chưa được mở trên máy chủ. Vui lòng dùng tính năng Nhập CSV địa giới.'
                );
                return;
            }

            if (!res.ok) {
                let msg = isEdit ? 'Không thể cập nhật đơn vị hành chính.' : 'Không thể lưu đơn vị hành chính mới.';
                try {
                    const data = await res.json();
                    if (data && data.message) msg = data.message;
                } catch (_) { /* ignore */ }
                setCreateUnitAlert('danger', msg);
                return;
            }

            if (createUnitModalInstance) createUnitModalInstance.hide();
            showAlert('success', isEdit
                ? ('Đã cập nhật ' + successLabel + '.')
                : ('Đã thêm mới ' + successLabel + ' vào danh mục địa giới 2 cấp.'));
            await loadAddressData(keepProvinceCode);
        } catch (_) {
            setCreateUnitAlert('danger', 'Lỗi kết nối máy chủ khi lưu đơn vị hành chính.');
        } finally {
            btn.disabled = false;
        }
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
        populateProvinceDropdowns();
        updateGlobalKpis();
        renderProvinceList();

        if (state.provinces.length > 0) {
            const target = keepProvinceCode
                ? state.provinces.find(function (p) { return p.code === keepProvinceCode; })
                : state.provinces[0];
            await selectProvince(target || state.provinces[0]);
        }
    }

    /* ==================== MAPPINGS & MANUAL REVIEW QUEUE ==================== */

    async function fillWardSelect(selectEl, provinceCode, selectedWardCode) {
        if (!selectEl) return;
        const esc = global.opsCommon.escapeHtml;
        if (!provinceCode) {
            selectEl.innerHTML = '<option value="">-- Chọn Phường/Xã --</option>';
            return;
        }
        const wards = await safeJson('/api/public/provinces/' + encodeURIComponent(provinceCode) + '/wards');
        const list = Array.isArray(wards) ? wards : [];
        selectEl.innerHTML = '<option value="">-- Chọn Phường/Xã --</option>' + list.map(function (w) {
            return '<option value="' + esc(w.code) + '">' + esc(w.name) + ' (' + esc(w.code) + ')</option>';
        }).join('');
        if (selectedWardCode) selectEl.value = selectedWardCode;
    }

    function fillProvinceSelect(selectEl, selectedCode) {
        if (!selectEl) return;
        const esc = global.opsCommon.escapeHtml;
        selectEl.innerHTML = '<option value="">-- Chọn Tỉnh/Thành --</option>' + state.provinces.map(function (p) {
            return '<option value="' + esc(p.code) + '">' + esc(p.name) + ' (' + esc(p.code) + ')</option>';
        }).join('');
        if (selectedCode) selectEl.value = selectedCode;
    }

    function switchAddrTab(tabName) {
        state.activeTab = tabName;
        document.querySelectorAll('[data-addr-tab]').forEach(function (btn) {
            const active = btn.getAttribute('data-addr-tab') === tabName;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        ['directory', 'mappings', 'queue'].forEach(function (name) {
            const panel = document.getElementById('tab-panel-' + name);
            if (panel) panel.classList.toggle('d-none', name !== tabName);
        });
        if (tabName === 'mappings') loadMappings();
        if (tabName === 'queue') loadReviewQueue();
    }

    async function refreshQueueCount() {
        if (!state.canManageMappings) return;
        const badge = document.getElementById('addr-queue-tab-badge');
        if (!badge) return;
        const data = await safeJson('/api/ops/addresses/review-queue/count');
        badge.textContent = data && typeof data.count === 'number' ? String(data.count) : '0';
    }

    function updateMappingPaginationUI() {
        const infoEl = document.getElementById('mapping-pagination-info');
        const labelEl = document.getElementById('mapping-page-label');
        const prevBtn = document.getElementById('btn-mapping-prev');
        const nextBtn = document.getElementById('btn-mapping-next');
        const totalPages = Math.max(1, state.mappingTotalPages);
        const current = Math.min(state.mappingPage + 1, totalPages);
        const fmt = global.opsCommon.formatNumber;
        if (infoEl) {
            infoEl.textContent = 'Hiển thị ' + fmt(state.mappings.length) + ' / ' + fmt(state.mappingTotalElements) + ' quy tắc';
        }
        if (labelEl) {
            labelEl.textContent = 'Trang ' + fmt(current) + ' / ' + fmt(totalPages);
        }
        if (prevBtn) prevBtn.disabled = state.mappingPage <= 0;
        if (nextBtn) nextBtn.disabled = state.mappingPage >= totalPages - 1;
    }

    async function loadMappings() {
        const tbody = document.getElementById('mapping-table-body');
        if (!tbody) return;
        const q = (document.getElementById('mapping-search') && document.getElementById('mapping-search').value || '').trim();
        const url = '/api/ops/addresses/mappings?page=' + state.mappingPage + '&size=50' + (q ? '&keyword=' + encodeURIComponent(q) : '');
        const page = await safeJson(url);
        state.mappings = page && Array.isArray(page.content) ? page.content : [];
        state.mappingPage = page && typeof page.number === 'number' ? page.number : 0;
        state.mappingTotalPages = page && typeof page.totalPages === 'number' ? Math.max(1, page.totalPages) : 1;
        state.mappingTotalElements = page && typeof page.totalElements === 'number' ? page.totalElements : state.mappings.length;
        updateMappingPaginationUI();

        if (state.mappings.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">Không có quy tắc ánh xạ nào.</td></tr>';
            return;
        }
        const esc = global.opsCommon.escapeHtml;
        tbody.innerHTML = state.mappings.map(function (m) {
            const actions = state.canManageMappings
                ? '<button type="button" class="le-btn le-btn-tertiary me-1" style="min-height:28px;padding:2px 8px;font-size:12px;" data-edit-map="' + esc(m.id) + '">Sửa</button>' +
                  '<button type="button" class="le-btn le-btn-tertiary text-danger" style="min-height:28px;padding:2px 8px;font-size:12px;" data-del-map="' + esc(m.id) + '">Xóa</button>'
                : '<span class="text-muted small">—</span>';
            return '<tr>' +
                '<td><div class="fw-semibold">' + esc(m.legacyWardName) + '</div><div class="small text-muted">' + esc(m.legacyDistrictName) + ', ' + esc(m.legacyProvinceName) + '</div></td>' +
                '<td class="small text-muted">' + esc(m.aliasKeywords || '—') + '</td>' +
                '<td><span class="le-badge le-badge-teal">' + esc(m.newWardCode) + '</span> <span class="fw-semibold">' + esc(m.newWardName || '') + '</span><div class="small text-muted">' + esc(m.newProvinceName || m.newProvinceCode) + '</div></td>' +
                '<td class="text-end">' + actions + '</td>' +
            '</tr>';
        }).join('');

        tbody.querySelectorAll('[data-edit-map]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const found = state.mappings.find(function (item) { return item.id === btn.getAttribute('data-edit-map'); });
                if (found) openMappingModal(found);
            });
        });
        tbody.querySelectorAll('[data-del-map]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
                const id = btn.getAttribute('data-del-map');
                if (!global.confirm('Xóa quy tắc ánh xạ này?')) return;
                const res = await global.apiFetch('/api/ops/addresses/mappings/' + encodeURIComponent(id), { method: 'DELETE' });
                if (res.ok) {
                    showAlert('success', 'Đã xóa quy tắc ánh xạ.');
                    loadMappings();
                } else {
                    showAlert('danger', 'Không thể xóa quy tắc ánh xạ.');
                }
            });
        });
    }

    async function openMappingModal(existing) {
        const errEl = document.getElementById('map-error');
        if (errEl) errEl.classList.add('d-none');
        document.getElementById('map-id').value = existing ? existing.id : '';
        document.getElementById('mappingModalTitle').textContent = existing ? 'Cập nhật ánh xạ địa giới' : 'Thêm ánh xạ địa giới cũ ↔ mới';
        document.getElementById('map-legacy-province').value = existing ? existing.legacyProvinceName : '';
        document.getElementById('map-legacy-district').value = existing ? existing.legacyDistrictName : '';
        document.getElementById('map-legacy-ward').value = existing ? existing.legacyWardName : '';
        document.getElementById('map-aliases').value = existing && existing.aliasKeywords ? existing.aliasKeywords : '';

        const provSel = document.getElementById('map-new-province');
        const wardSel = document.getElementById('map-new-ward');
        const defaultProv = existing ? existing.newProvinceCode : (state.selectedProvince ? state.selectedProvince.code : '');
        fillProvinceSelect(provSel, defaultProv);
        await fillWardSelect(wardSel, defaultProv, existing ? existing.newWardCode : '');

        if (!mappingModalInstance && global.bootstrap) {
            mappingModalInstance = new global.bootstrap.Modal(document.getElementById('mappingModal'));
        }
        if (mappingModalInstance) mappingModalInstance.show();
    }

    async function handleMappingSubmit(e) {
        e.preventDefault();
        const errEl = document.getElementById('map-error');
        if (errEl) errEl.classList.add('d-none');

        const id = document.getElementById('map-id').value;
        const payload = {
            legacyProvinceName: document.getElementById('map-legacy-province').value.trim(),
            legacyDistrictName: document.getElementById('map-legacy-district').value.trim(),
            legacyWardName: document.getElementById('map-legacy-ward').value.trim(),
            aliasKeywords: document.getElementById('map-aliases').value.trim() || null,
            newProvinceCode: document.getElementById('map-new-province').value,
            newWardCode: document.getElementById('map-new-ward').value
        };
        if (!payload.legacyProvinceName || !payload.legacyDistrictName || !payload.legacyWardName || !payload.newProvinceCode || !payload.newWardCode) {
            if (errEl) {
                errEl.textContent = 'Vui lòng điền đầy đủ thông tin địa giới cũ và mới.';
                errEl.classList.remove('d-none');
            }
            return;
        }
        const url = id ? '/api/ops/addresses/mappings/' + encodeURIComponent(id) : '/api/ops/addresses/mappings';
        const res = await global.apiFetch(url, { method: id ? 'PUT' : 'POST', body: payload });
        if (!res.ok) {
            let msg = 'Không thể lưu ánh xạ.';
            try { const d = await res.json(); if (d && d.message) msg = d.message; } catch (_) {}
            if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
            return;
        }
        if (mappingModalInstance) mappingModalInstance.hide();
        showAlert('success', id ? 'Đã cập nhật quy tắc ánh xạ.' : 'Đã thêm quy tắc ánh xạ mới.');
        loadMappings();
    }

    async function handleNormalizeTest(e) {
        e.preventDefault();
        const rawText = (document.getElementById('norm-test-input').value || '').trim();
        const queueUnverified = !!document.getElementById('norm-test-queue').checked;
        const box = document.getElementById('norm-test-result');
        if (!rawText || !box) return;

        const endpoint = queueUnverified ? '/api/address/normalize-and-save' : '/api/address/normalize';
        const res = await global.apiFetch(endpoint, {
            method: 'POST',
            body: { rawText: rawText, queueUnverified: queueUnverified }
        });
        const data = await res.json().catch(function () { return null; });
        const esc = global.opsCommon.escapeHtml;
        if (!res.ok || !data) {
            box.innerHTML = '<div class="alert alert-danger py-2 small mb-0">' + esc((data && data.message) || 'Chuẩn hóa thất bại.') + '</div>';
            box.classList.remove('d-none');
            return;
        }
        const badgeCls = data.status === 'VERIFIED' ? 'le-badge-success'
            : (data.status === 'SUGGESTED' ? 'le-badge-info' : 'le-badge-warning');
        const candHtml = Array.isArray(data.candidates) && data.candidates.length > 0
            ? '<div class="mt-2 small"><span class="fw-semibold">Ứng viên:</span> ' + data.candidates.map(function (c) {
                return '<span class="le-badge le-badge-neutral me-1">' + esc(c.wardName) + ' (' + esc(c.wardCode) + ' · ' + Number(c.matchScore).toFixed(3) + ')</span>';
            }).join('') + '</div>'
            : '';
        box.innerHTML = '<div class="le-metric-box p-3 small">' +
            '<div class="d-flex flex-wrap align-items-center gap-2 mb-1">' +
                '<span class="le-badge ' + badgeCls + '">' + esc(data.status) + '</span>' +
                '<span class="le-tabular">Điểm: <strong>' + Number(data.matchScore || 0).toFixed(3) + '</strong></span>' +
                (data.ambiguousSplit ? '<span class="le-badge le-badge-danger">Tách 1-nhiều (chặn auto-verify)</span>' : '') +
            '</div>' +
            '<div><span class="text-muted">Chuỗi chuẩn hóa:</span> <code>' + esc(data.normalizedText) + '</code></div>' +
            '<div><span class="text-muted">Kết quả 2 cấp:</span> ' + esc(data.wardName ? (data.wardName + ', ' + data.provinceName) : 'Chưa xác định tự động') + '</div>' +
            candHtml +
        '</div>';
        box.classList.remove('d-none');
        if (queueUnverified) refreshQueueCount();
    }

    async function loadReviewQueue() {
        const tbody = document.getElementById('queue-table-body');
        if (!tbody) return;
        const page = await safeJson('/api/ops/addresses/review-queue?size=50');
        state.reviewQueue = page && Array.isArray(page.content) ? page.content : [];
        refreshQueueCount();
        if (state.reviewQueue.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4 text-muted">Hàng đợi duyệt tay hiện đang trống.</td></tr>';
            return;
        }
        const esc = global.opsCommon.escapeHtml;
        tbody.innerHTML = state.reviewQueue.map(function (item) {
            const legacyInfo = [item.legacyWard, item.legacyDistrict].filter(Boolean).join(', ');
            const suggested = item.wardName ? (item.wardName + ', ' + item.provinceName) : (legacyInfo || '—');
            return '<tr>' +
                '<td><div class="fw-semibold">' + esc(item.rawText) + '</div><div class="small text-muted">' + esc(item.streetDetail || '') + '</div></td>' +
                '<td class="small">' + esc(suggested) + '</td>' +
                '<td class="le-tabular">' + (item.matchScore != null ? Number(item.matchScore).toFixed(3) : '0.000') + '</td>' +
                '<td class="small text-muted">' + esc(global.opsCommon.formatDateTime(item.createdAt)) + '</td>' +
                '<td class="text-end"><button type="button" class="le-btn le-btn-primary" style="min-height:28px;padding:2px 10px;font-size:12px;" data-verify-queue="' + esc(item.id) + '">Duyệt</button></td>' +
            '</tr>';
        }).join('');

        tbody.querySelectorAll('[data-verify-queue]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const found = state.reviewQueue.find(function (q) { return q.id === btn.getAttribute('data-verify-queue'); });
                if (found) openVerifyQueueModal(found);
            });
        });
    }

    async function openVerifyQueueModal(item) {
        const errEl = document.getElementById('vq-error');
        if (errEl) errEl.classList.add('d-none');
        document.getElementById('vq-address-id').value = item.id;
        document.getElementById('vq-raw-text').textContent = item.rawText || '—';
        document.getElementById('vq-street').value = item.streetDetail || '';
        const provSel = document.getElementById('vq-province');
        const wardSel = document.getElementById('vq-ward');
        const defaultProv = item.provinceCode || (state.selectedProvince ? state.selectedProvince.code : '');
        fillProvinceSelect(provSel, defaultProv);
        await fillWardSelect(wardSel, defaultProv, item.wardCode || '');

        if (!verifyQueueModalInstance && global.bootstrap) {
            verifyQueueModalInstance = new global.bootstrap.Modal(document.getElementById('verifyQueueModal'));
        }
        if (verifyQueueModalInstance) verifyQueueModalInstance.show();
    }

    async function handleVerifyQueueSubmit(e) {
        e.preventDefault();
        const errEl = document.getElementById('vq-error');
        if (errEl) errEl.classList.add('d-none');
        const id = document.getElementById('vq-address-id').value;
        const payload = {
            provinceCode: document.getElementById('vq-province').value,
            wardCode: document.getElementById('vq-ward').value,
            streetDetail: document.getElementById('vq-street').value.trim() || null,
            createMapping: !!document.getElementById('vq-create-mapping').checked
        };
        if (!payload.provinceCode || !payload.wardCode) {
            if (errEl) { errEl.textContent = 'Vui lòng chọn Tỉnh/Thành và Phường/Xã mới.'; errEl.classList.remove('d-none'); }
            return;
        }
        const res = await global.apiFetch('/api/ops/addresses/review-queue/' + encodeURIComponent(id) + '/verify', {
            method: 'POST',
            body: payload
        });
        if (!res.ok) {
            let msg = 'Không thể duyệt địa chỉ.';
            try { const d = await res.json(); if (d && d.message) msg = d.message; } catch (_) {}
            if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
            return;
        }
        if (verifyQueueModalInstance) verifyQueueModalInstance.hide();
        showAlert('success', 'Đã xác nhận địa chỉ hợp lệ.');
        loadReviewQueue();
    }

    document.addEventListener('DOMContentLoaded', function () {
        const main = document.getElementById('main-content');
        state.isAdmin = main && main.getAttribute('data-is-admin') === 'true';
        state.canManageMappings = main && main.getAttribute('data-can-manage-mappings') === 'true';

        document.querySelectorAll('[data-addr-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchAddrTab(btn.getAttribute('data-addr-tab'));
            });
        });

        const mapSearch = document.getElementById('mapping-search');
        if (mapSearch) {
            mapSearch.addEventListener('input', function () {
                if (mappingSearchTimer) global.clearTimeout(mappingSearchTimer);
                mappingSearchTimer = global.setTimeout(function () {
                    state.mappingPage = 0;
                    loadMappings();
                }, 250);
            });
        }
        const mapPrevBtn = document.getElementById('btn-mapping-prev');
        if (mapPrevBtn) {
            mapPrevBtn.addEventListener('click', function () {
                if (state.mappingPage > 0) {
                    state.mappingPage--;
                    loadMappings();
                }
            });
        }
        const mapNextBtn = document.getElementById('btn-mapping-next');
        if (mapNextBtn) {
            mapNextBtn.addEventListener('click', function () {
                if (state.mappingPage < state.mappingTotalPages - 1) {
                    state.mappingPage++;
                    loadMappings();
                }
            });
        }
        const openMapBtn = document.getElementById('btn-open-create-mapping');
        if (openMapBtn) openMapBtn.addEventListener('click', function () { openMappingModal(null); });
        const mapProvSel = document.getElementById('map-new-province');
        if (mapProvSel) mapProvSel.addEventListener('change', function () { fillWardSelect(document.getElementById('map-new-ward'), mapProvSel.value, ''); });
        const mapForm = document.getElementById('mapping-form');
        if (mapForm) mapForm.addEventListener('submit', handleMappingSubmit);

        const normForm = document.getElementById('addr-normalize-test-form');
        if (normForm) normForm.addEventListener('submit', handleNormalizeTest);

        const refreshQueueBtn = document.getElementById('btn-refresh-queue');
        if (refreshQueueBtn) refreshQueueBtn.addEventListener('click', loadReviewQueue);
        const vqProvSel = document.getElementById('vq-province');
        if (vqProvSel) vqProvSel.addEventListener('change', function () { fillWardSelect(document.getElementById('vq-ward'), vqProvSel.value, ''); });
        const vqForm = document.getElementById('verify-queue-form');
        if (vqForm) vqForm.addEventListener('submit', handleVerifyQueueSubmit);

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

        // Import CSV modal bindings
        const openImportBtn = document.getElementById('btn-open-import-csv');
        if (openImportBtn) openImportBtn.addEventListener('click', openImportCsvModal);

        document.querySelectorAll('[data-csv-entity]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.csvEntityType = btn.getAttribute('data-csv-entity') || 'WARD';
                updateCsvEntityUI();
            });
        });

        const downloadTplBtn = document.getElementById('btn-download-csv-template');
        if (downloadTplBtn) downloadTplBtn.addEventListener('click', downloadCsvTemplate);

        const csvInput = document.getElementById('imp-csv-file');
        const dropzone = document.getElementById('imp-csv-dropzone');
        if (dropzone && csvInput) {
            dropzone.addEventListener('click', function (ev) {
                if (ev.target !== csvInput) csvInput.click();
            });
            dropzone.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    csvInput.click();
                }
            });
            ['dragenter', 'dragover'].forEach(function (type) {
                dropzone.addEventListener(type, function (ev) {
                    ev.preventDefault();
                    dropzone.classList.add('is-dragover');
                });
            });
            ['dragleave', 'drop'].forEach(function (type) {
                dropzone.addEventListener(type, function (ev) {
                    ev.preventDefault();
                    dropzone.classList.remove('is-dragover');
                });
            });
            dropzone.addEventListener('drop', function (ev) {
                const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
                if (file) readAndValidateCsvFile(file);
            });
            csvInput.addEventListener('change', function () {
                const file = csvInput.files && csvInput.files[0];
                if (file) readAndValidateCsvFile(file);
            });
        }

        const clearCsvBtn = document.getElementById('btn-clear-csv-file');
        if (clearCsvBtn) clearCsvBtn.addEventListener('click', clearCsvSelection);

        const importCsvForm = document.getElementById('import-address-csv-form');
        if (importCsvForm) importCsvForm.addEventListener('submit', handleImportCsvSubmit);

        // Create / Edit Administrative Unit modal bindings
        const openCreateUnitBtn = document.getElementById('btn-open-create-admin-unit');
        if (openCreateUnitBtn) openCreateUnitBtn.addEventListener('click', openCreateAdminUnitModal);

        const editProvBtn = document.getElementById('btn-edit-selected-province');
        if (editProvBtn) {
            editProvBtn.addEventListener('click', function () {
                if (state.selectedProvince) openEditProvinceModal(state.selectedProvince);
            });
        }

        document.querySelectorAll('[data-unit-type]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                updateCreateUnitTypeUI(btn.getAttribute('data-unit-type'));
            });
        });

        const createUnitForm = document.getElementById('create-admin-unit-form');
        if (createUnitForm) createUnitForm.addEventListener('submit', handleCreateAdminUnitSubmit);

        loadAddressData(null);
        refreshQueueCount();
    });
})(window);

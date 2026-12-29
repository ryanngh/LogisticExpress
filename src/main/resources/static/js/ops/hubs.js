(function (global) {
    'use strict';

    const LEVEL_META = {
        REGIONAL_HUB: { label: 'Hub vùng', short: 'Cấp vùng', cls: 'le-badge-info' },
        LOCAL_POST_OFFICE: { label: 'Bưu cục địa phương', short: 'Cấp cơ sở', cls: 'le-badge-teal' }
    };

    let allHubs = [];
    let hubById = new Map();
    let allProvinces = [];
    let provincesLoadError = null;
    let wardsCacheByProvince = new Map();
    let wardMetaByCode = new Map();
    let isAdmin = false;

    let selectedDrawerHubId = null;
    let currentCoverageWards = [];
    let coverageLoadError = null;
    let awSelectedWardCodes = new Set();
    let awCurrentProvinceWards = [];

    let hubCurrentPage = 0;
    let hubPageSize = 20;
    let covCurrentPage = 0;
    let covPageSize = 20;
    let hierarchyCollapsedIds = new Set();
    let activeKpiFilter = 'ALL';

    let hubFormModalInstance = null;
    let assignWardsModalInstance = null;
    let quickAssignWardModalInstance = null;
    let deleteHubModalInstance = null;
    let detailDrawerInstance = null;
    let tooltipInstances = [];

    let networkMap = null;
    let activeMapClusterId = null;
    let lastMapBounds = [];
    let networkMapResizeObserver = null;
    let networkMapFitTimer = null;
    let drawerPinMapCtrl = null;
    let hubPickerMapCtrl = null;
    let hubPickerOpen = false;
    let hubPickerInitSeq = 0;
    let hubsLoadFailed = false;

    function refreshIcons() {
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }
    }

    function initTooltips() {
        tooltipInstances.forEach(function (t) {
            try { t.dispose(); } catch (_) { /* ignore */ }
        });
        tooltipInstances = [];
        if (!global.bootstrap || !global.bootstrap.Tooltip) return;
        document.querySelectorAll('[data-hub-tooltip]:not([data-bs-toggle])').forEach(function (el) {
            tooltipInstances.push(new global.bootstrap.Tooltip(el, {
                trigger: 'hover focus',
                placement: 'top'
            }));
        });
    }

    function showPageAlert(type, message) {
        global.opsCommon.showToast(message, type);
    }

    function hidePageAlert() {
        // Handled automatically by floating toast dismissal
    }

    function setBoxError(id, msg) {
        const el = document.getElementById(id);
        if (!el) return;
        if (!msg) {
            el.classList.add('d-none');
            el.textContent = '';
            return;
        }
        el.textContent = msg;
        el.classList.remove('d-none');
    }

    async function extractErrorMessage(res, fallback) {
        try {
            const data = await res.json();
            if (data && data.message) return data.message;
        } catch (_) { /* ignore */ }
        return fallback;
    }

    function renderLevelBadge(level) {
        const meta = LEVEL_META[level] || { label: level || '—', cls: 'le-badge-neutral' };
        return '<span class="le-badge ' + meta.cls + '">' + global.opsCommon.escapeHtml(meta.label) + '</span>';
    }

    function formatCoord(lat, lng) {
        if (lat == null || lng == null) return '—';
        return Number(lat).toFixed(4) + ', ' + Number(lng).toFixed(4);
    }

    function haversineKm(lat1, lng1, lat2, lng2) {
        if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
        const toRad = function (deg) { return (Number(deg) * Math.PI) / 180; };
        const dLat = toRad(lat2 - lat1);
        const dLng = toRad(lng2 - lng1);
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return 6371 * c;
    }

    function formatWardDisplay(code) {
        const meta = wardMetaByCode.get(code);
        return meta ? (meta.name + ' (' + code + ')') : code;
    }

    function getChildLocalHubs(regionalHubId) {
        return allHubs.filter(function (h) {
            return h.parentHubId === regionalHubId && h.level === 'LOCAL_POST_OFFICE';
        });
    }

    function getRegionalCoverageSummary(regionalHubId) {
        const children = getChildLocalHubs(regionalHubId);
        let wardCount = 0;
        children.forEach(function (child) {
            if (Array.isArray(child.assignedWardCodes)) {
                wardCount += child.assignedWardCodes.length;
            }
        });
        return { childCount: children.length, wardCount: wardCount };
    }

    function renderEmptyBox(iconName, title, desc, actionHtml) {
        return '<div class="le-empty-state">' +
            '<div class="le-empty-state-icon">' +
                '<i data-lucide="' + global.opsCommon.escapeHtml(iconName) + '" style="width:18px;height:18px;" aria-hidden="true"></i>' +
            '</div>' +
            '<div class="le-empty-state-title">' + global.opsCommon.escapeHtml(title) + '</div>' +
            '<div class="le-empty-state-desc">' + global.opsCommon.escapeHtml(desc) + '</div>' +
            (actionHtml ? '<div class="mt-3">' + actionHtml + '</div>' : '') +
        '</div>';
    }

    function showToast(message, variant) {
        global.opsCommon.showToast(message, variant);
    }

    async function copyHubCode(code, btnEl) {
        if (!code) return;
        let copied = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(code);
                copied = true;
            }
        } catch (_) { /* fallback below */ }

        if (!copied) {
            try {
                const ta = document.createElement('textarea');
                ta.value = code;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                copied = document.execCommand('copy');
                ta.remove();
            } catch (_) { /* ignore */ }
        }

        if (btnEl) {
            btnEl.classList.add('is-copied');
            btnEl.innerHTML = '<i data-lucide="check" style="width:13px;height:13px;" aria-hidden="true"></i>';
            refreshIcons();
            setTimeout(function () {
                btnEl.classList.remove('is-copied');
                btnEl.innerHTML = '<i data-lucide="copy" style="width:13px;height:13px;" aria-hidden="true"></i>';
                refreshIcons();
            }, 1400);
        }
        if (copied) {
            showToast('Đã sao chép mã Hub ' + code + '.');
        } else {
            showToast('Không thể sao chép mã Hub vào bộ nhớ tạm.', 'error');
        }
    }

    function switchTab(targetId) {
        const buttons = document.querySelectorAll('[data-hub-tab]');
        buttons.forEach(function (b) {
            const active = b.getAttribute('data-hub-tab') === targetId;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', String(active));
            const panel = document.getElementById(b.getAttribute('data-hub-tab'));
            if (panel) panel.classList.toggle('d-none', !active);
        });

        if (targetId === 'panel-coverage') {
            fetchProvincesIfNeeded();
        } else if (targetId === 'panel-map') {
            renderNetworkMap();
        }
        document.dispatchEvent(new CustomEvent('hubs:tab-changed', { detail: targetId }));
    }

    function syncKpiCardActiveState() {
        document.querySelectorAll('[data-kpi-filter]').forEach(function (btn) {
            const key = btn.getAttribute('data-kpi-filter');
            btn.classList.toggle('is-active', key === activeKpiFilter);
        });
    }

    function updateStats() {
        const c = global.opsCommon;
        const total = allHubs.length;
        let regional = 0;
        let local = 0;
        let totalWards = 0;
        let hubsWithoutWards = 0;
        let orphanLocals = 0;

        allHubs.forEach(function (h) {
            const wc = Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes.length : 0;
            if (h.level === 'REGIONAL_HUB') {
                regional++;
            } else if (h.level === 'LOCAL_POST_OFFICE') {
                local++;
                if (!h.parentHubId || !hubById.has(h.parentHubId)) {
                    orphanLocals++;
                }
                totalWards += wc;
                if (wc === 0) hubsWithoutWards++;
            }
        });

        const setText = function (id, txt) {
            const el = document.getElementById(id);
            if (el) el.textContent = txt;
        };

        setText('stat-total-hubs', c.formatNumber(total));
        setText('stat-hub-breakdown', regional + ' Hub vùng · ' + local + ' Bưu cục');
        setText('stat-regional-hubs', c.formatNumber(regional));
        setText('stat-local-hubs', c.formatNumber(local));
        setText('stat-assigned-wards', c.formatNumber(totalWards));
        setText('tab-hub-count', c.formatNumber(total));

        const orphanBadge = document.getElementById('tab-orphan-badge');
        if (orphanBadge) {
            if (orphanLocals > 0) {
                orphanBadge.textContent = String(orphanLocals);
                orphanBadge.classList.remove('d-none');
            } else {
                orphanBadge.classList.add('d-none');
            }
        }

        const hintEl = document.getElementById('stat-unassigned-hubs-hint');
        const badgeEl = document.getElementById('stat-coverage-badge');
        if (hintEl && badgeEl) {
            if (hubsWithoutWards > 0) {
                hintEl.textContent = hubsWithoutWards + ' bưu cục chưa phân vùng';
                badgeEl.className = 'le-dash-meta is-warning';
                badgeEl.textContent = 'Cần gán';
            } else if (local > 0) {
                hintEl.textContent = 'Đủ phân vùng';
                badgeEl.className = 'le-dash-meta is-good';
                badgeEl.textContent = 'Đầy đủ';
            } else {
                hintEl.textContent = 'Chưa có bưu cục';
                badgeEl.className = 'le-dash-meta';
                badgeEl.textContent = '';
            }
        }
    }

    function populateParentFilterSelect() {
        const esc = global.opsCommon.escapeHtml;
        const filterParent = document.getElementById('filter-hub-parent');
        if (!filterParent) return;
        const current = filterParent.value;
        const regionals = allHubs.filter(function (h) { return h.level === 'REGIONAL_HUB'; });
        filterParent.innerHTML = '<option value="">Tất cả Hub cấp trên</option>' +
            '<option value="__ROOT__">Chỉ Hub gốc (không có cấp trên)</option>' +
            regionals.map(function (h) {
                return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
            }).join('');
        filterParent.value = current;
    }

    function populateFormParentSelect(editingHubId) {
        const esc = global.opsCommon.escapeHtml;
        const select = document.getElementById('hf-parent-id');
        const hintEl = document.getElementById('hf-parent-hint');
        if (!select) return;
        const level = document.getElementById('hf-level')?.value || 'REGIONAL_HUB';
        const currentVal = select.value;

        const candidates = allHubs.filter(function (h) {
            if (editingHubId && h.id === editingHubId) return false;
            return h.level === 'REGIONAL_HUB';
        });

        select.innerHTML = '<option value="">-- Không có Hub cấp trên --</option>' +
            candidates.map(function (h) {
                return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
            }).join('');

        if (currentVal && candidates.some(function (c) { return c.id === currentVal; })) {
            select.value = currentVal;
        }

        if (hintEl) {
            const hasChildren = editingHubId
                ? allHubs.some(function (h) { return h.parentHubId === editingHubId; })
                : false;
            const editingHub = editingHubId ? hubById.get(editingHubId) : null;
            const currentWardCount = editingHub && Array.isArray(editingHub.assignedWardCodes)
                ? editingHub.assignedWardCodes.length
                : 0;
            if (level === 'REGIONAL_HUB' && currentWardCount > 0) {
                hintEl.className = 'form-text text-danger fw-semibold';
                hintEl.textContent = 'Cảnh báo: Điểm này đang có ' + currentWardCount + ' Phường/Xã phụ trách. Cần gỡ phân vùng trước khi chuyển sang Hub vùng.';
            } else if (level === 'LOCAL_POST_OFFICE' && hasChildren) {
                hintEl.className = 'form-text text-danger fw-semibold';
                hintEl.textContent = 'Cảnh báo: Hub này đang có bưu cục con trực thuộc. Cần chuyển bưu cục con trước khi đổi cấp.';
            } else if (level === 'LOCAL_POST_OFFICE') {
                hintEl.className = 'form-text';
                hintEl.textContent = 'Bưu cục địa phương nên trực thuộc một Hub vùng.';
            } else {
                hintEl.className = 'form-text';
                hintEl.textContent = 'Hub vùng có thể đứng độc lập hoặc trực thuộc một Hub vùng tổng.';
            }
        }
    }

    function getFilteredHubs() {
        const q = (document.getElementById('filter-hub-search')?.value || '').trim().toLowerCase();
        const level = document.getElementById('filter-hub-level')?.value || '';
        const parentVal = document.getElementById('filter-hub-parent')?.value || '';
        const wardState = document.getElementById('filter-hub-ward-state')?.value || '';

        return allHubs.filter(function (h) {
            if (level && h.level !== level) return false;
            if (parentVal === '__ROOT__' && h.parentHubId) return false;
            if (parentVal && parentVal !== '__ROOT__' && h.parentHubId !== parentVal) return false;

            const wc = Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes.length : 0;
            if (wardState === 'ASSIGNED' && (h.level !== 'LOCAL_POST_OFFICE' || wc === 0)) return false;
            if (wardState === 'UNASSIGNED' && (h.level !== 'LOCAL_POST_OFFICE' || wc > 0)) return false;

            if (q) {
                const parent = h.parentHubId ? hubById.get(h.parentHubId) : null;
                const wardTexts = Array.isArray(h.assignedWardCodes)
                    ? h.assignedWardCodes.map(function (c) { return formatWardDisplay(c); }).join(' ')
                    : '';
                const haystack = [
                    h.code,
                    h.name,
                    parent ? parent.name : '',
                    parent ? parent.code : '',
                    wardTexts
                ].join(' ').toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    }

    function renderPaginationControls(infoId, ulId, currentPage, size, totalItems, itemLabel) {
        const infoEl = document.getElementById(infoId);
        const ul = document.getElementById(ulId);
        if (!infoEl || !ul) return;

        if (totalItems === 0) {
            infoEl.textContent = 'Hiển thị 0 ' + itemLabel;
            ul.innerHTML = '';
            return;
        }

        const totalPages = Math.max(1, Math.ceil(totalItems / size));
        const safePage = Math.min(Math.max(0, currentPage), totalPages - 1);
        const start = safePage * size + 1;
        const end = Math.min(totalItems, start + size - 1);
        infoEl.textContent = 'Đang xem ' + start + '–' + end + ' trên tổng ' + global.opsCommon.formatNumber(totalItems) + ' ' + itemLabel;

        if (totalPages <= 1) {
            ul.innerHTML = '';
            return;
        }

        const maxButtons = 5;
        let from = Math.max(0, safePage - 2);
        let to = Math.min(totalPages - 1, from + maxButtons - 1);
        if (to - from < maxButtons - 1) {
            from = Math.max(0, to - maxButtons + 1);
        }

        let html = '<li class="page-item' + (safePage <= 0 ? ' disabled' : '') + '">' +
            '<button type="button" class="page-link" data-page="' + (safePage - 1) + '" aria-label="Trang trước">&laquo;</button></li>';

        for (let p = from; p <= to; p++) {
            html += '<li class="page-item' + (p === safePage ? ' active' : '') + '">' +
                '<button type="button" class="page-link" data-page="' + p + '">' + (p + 1) + '</button></li>';
        }

        html += '<li class="page-item' + (safePage >= totalPages - 1 ? ' disabled' : '') + '">' +
            '<button type="button" class="page-link" data-page="' + (safePage + 1) + '" aria-label="Trang sau">&raquo;</button></li>';

        ul.innerHTML = html;
    }

    function renderDirectoryTable() {
        const tbody = document.getElementById('hubs-table-body');
        const countLabel = document.getElementById('hubs-count-label');
        if (!tbody) return;

        const esc = global.opsCommon.escapeHtml;

        if (hubsLoadFailed) {
            if (countLabel) countLabel.textContent = 'Không thể tải danh sách Hub';
            tbody.innerHTML =
                '<tr><td colspan="6" class="p-4">' +
                    renderEmptyBox(
                        'alert-triangle',
                        'Không thể tải danh sách điểm Hub',
                        'Đã xảy ra sự cố kết nối máy chủ. Vui lòng thử tải lại dữ liệu.',
                        '<button type="button" class="le-btn le-btn-primary" data-action="retry-hubs">Thử lại</button>'
                    ) +
                '</td></tr>';
            renderPaginationControls('hubs-pagination-info', 'hubs-pagination', 0, hubPageSize, 0, 'điểm Hub');
            refreshIcons();
            return;
        }

        const filtered = getFilteredHubs();
        const totalPages = Math.max(1, Math.ceil(filtered.length / hubPageSize));
        if (hubCurrentPage >= totalPages) hubCurrentPage = Math.max(0, totalPages - 1);

        if (countLabel) {
            countLabel.textContent = 'Hiển thị ' + filtered.length + ' / ' + allHubs.length + ' điểm Hub';
        }

        if (allHubs.length === 0) {
            tbody.innerHTML =
                '<tr><td colspan="6" class="p-4">' +
                    renderEmptyBox(
                        'warehouse',
                        'Chưa có điểm Hub nào trong hệ thống',
                        'Khởi tạo Hub vùng đầu tiên để thiết lập mạng lưới giao nhận và phân vùng Phường/Xã.',
                        isAdmin ? '<button type="button" class="le-btn le-btn-primary" data-action="empty-create-hub">+ Tạo Hub đầu tiên</button>' : ''
                    ) +
                '</td></tr>';
            renderPaginationControls('hubs-pagination-info', 'hubs-pagination', 0, hubPageSize, 0, 'điểm Hub');
            refreshIcons();
            return;
        }

        if (filtered.length === 0) {
            tbody.innerHTML =
                '<tr><td colspan="6" class="p-4">' +
                    renderEmptyBox(
                        'search-x',
                        'Không tìm thấy Hub phù hợp',
                        'Thử thay đổi từ khóa tìm kiếm hoặc đặt lại bộ lọc để xem toàn bộ mạng lưới Hub.',
                        '<button type="button" class="le-btn le-btn-tertiary" data-action="reset-hub-filters">Đặt lại bộ lọc</button>'
                    ) +
                '</td></tr>';
            renderPaginationControls('hubs-pagination-info', 'hubs-pagination', 0, hubPageSize, 0, 'điểm Hub');
            refreshIcons();
            return;
        }

        const startIdx = hubCurrentPage * hubPageSize;
        const pageRows = filtered.slice(startIdx, startIdx + hubPageSize);

        tbody.innerHTML = pageRows.map(function (h) {
            const parent = h.parentHubId ? hubById.get(h.parentHubId) : null;
            const wardCodes = Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes : [];
            const selectedCls = selectedDrawerHubId === h.id ? ' le-row-selected' : '';
            const isOrphanLocal = h.level === 'LOCAL_POST_OFFICE' && (!h.parentHubId || !parent);

            const isRegional = h.level === 'REGIONAL_HUB';
            const isLocal = h.level === 'LOCAL_POST_OFFICE';

            let wardsHtml;
            if (isRegional) {
                const summary = getRegionalCoverageSummary(h.id);
                wardsHtml = summary.childCount > 0
                    ? '<span class="le-badge le-badge-neutral le-tabular" title="Tổng vùng phục vụ từ các bưu cục trực thuộc">' +
                          summary.childCount + ' bưu cục · ' + summary.wardCount + ' phường</span>'
                    : '<span class="le-badge le-badge-neutral" title="Hub vùng chỉ điều phối trung chuyển, không gán Phường/Xã trực tiếp">Không gán trực tiếp</span>';
            } else if (wardCodes.length > 0) {
                const preview = wardCodes.slice(0, 2).map(function (c) {
                    const meta = wardMetaByCode.get(c);
                    const label = meta ? meta.name : c;
                    const tip = meta ? (meta.name + ' (' + c + ')') : c;
                    return '<span class="badge text-bg-light border" style="font-size:11px;" title="' + esc(tip) + '">' + esc(label) + '</span>';
                }).join(' ');
                const extra = wardCodes.length > 2
                    ? ' <span class="small text-muted fw-semibold">+' + (wardCodes.length - 2) + '</span>'
                    : '';
                wardsHtml = '<div class="d-flex flex-wrap align-items-center gap-1">' +
                    '<span class="le-badge le-badge-success le-tabular">' + wardCodes.length + ' phường</span>' +
                    preview + extra +
                    '</div>';
            } else {
                wardsHtml = '<span class="le-badge le-badge-warning">Chưa phân vùng</span>';
            }

            const parentHtml = parent
                ? '<div class="fw-semibold small">' + esc(parent.name) + '</div>' +
                  '<div class="small text-muted font-monospace">' + esc(parent.code) + '</div>'
                : (isOrphanLocal
                    ? '<span class="le-badge le-badge-warning">Chưa gắn Hub vùng</span>'
                    : '<span class="text-muted small">Cấp gốc</span>');

            const actionMenuItems = [
                '<li><button type="button" class="dropdown-item" data-action="detail" data-id="' + esc(h.id) + '">' +
                    '<i data-lucide="panel-right-open" style="width:14px;height:14px;" aria-hidden="true"></i> Xem chi tiết</button></li>',
                '<li><button type="button" class="dropdown-item" data-action="copy-code" data-code="' + esc(h.code) + '">' +
                    '<i data-lucide="copy" style="width:14px;height:14px;" aria-hidden="true"></i> Sao chép mã Hub</button></li>'
            ];

            if (isAdmin) {
                if (isLocal) {
                    actionMenuItems.push(
                        '<li><button type="button" class="dropdown-item" data-action="wards" data-id="' + esc(h.id) + '">' +
                            '<i data-lucide="map-pinned" style="width:14px;height:14px;" aria-hidden="true"></i> Phân vùng Phường/Xã</button></li>'
                    );
                }
                actionMenuItems.push(
                    '<li><button type="button" class="dropdown-item" data-action="edit" data-id="' + esc(h.id) + '">' +
                        '<i data-lucide="pencil" style="width:14px;height:14px;" aria-hidden="true"></i> Chỉnh sửa Hub</button></li>',
                    '<li><hr class="dropdown-divider my-1"></li>',
                    '<li><button type="button" class="dropdown-item text-danger" data-action="delete" data-id="' + esc(h.id) + '">' +
                        '<i data-lucide="trash-2" style="width:14px;height:14px;" aria-hidden="true"></i> Xóa Hub</button></li>'
                );
            }

            return '<tr class="le-row-clickable' + selectedCls + '" data-row-hub-id="' + esc(h.id) + '">' +
                '<td>' +
                    '<div class="le-ship-code-row">' +
                        '<span class="fw-bold font-monospace" style="color:var(--le-primary-hover);">' + esc(h.code) + '</span>' +
                        '<button type="button" class="le-copy-inline-btn" data-action="copy-code" data-code="' + esc(h.code) + '" ' +
                                'data-hub-tooltip="1" title="Sao chép mã Hub" aria-label="Sao chép mã Hub ' + esc(h.code) + '">' +
                            '<i data-lucide="copy" style="width:13px;height:13px;" aria-hidden="true"></i>' +
                        '</button>' +
                    '</div>' +
                    '<div class="fw-semibold">' + esc(h.name) + '</div>' +
                '</td>' +
                '<td>' + renderLevelBadge(h.level) + '</td>' +
                '<td>' + parentHtml + '</td>' +
                '<td class="font-monospace small le-tabular text-muted">' + esc(formatCoord(h.lat, h.lng)) + '</td>' +
                '<td>' + wardsHtml + '</td>' +
                '<td class="text-end">' +
                    '<div class="d-inline-flex align-items-center gap-1">' +
                        '<button type="button" class="le-btn-icon" data-action="detail" data-id="' + esc(h.id) + '" ' +
                                'data-hub-tooltip="1" title="Xem chi tiết Hub" aria-label="Xem chi tiết Hub">' +
                            '<i data-lucide="panel-right-open" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                        '</button>' +
                        ((isAdmin && isLocal)
                            ? '<button type="button" class="le-btn-icon" data-action="wards" data-id="' + esc(h.id) + '" ' +
                                      'data-hub-tooltip="1" title="Phân vùng Phường/Xã" aria-label="Phân vùng Phường/Xã">' +
                                  '<i data-lucide="map-pinned" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                              '</button>'
                            : '') +
                        '<div class="dropdown">' +
                            '<button type="button" class="le-btn-icon" data-bs-toggle="dropdown" aria-expanded="false" ' +
                                    'title="Thao tác khác" aria-label="Thao tác khác">' +
                                '<i data-lucide="more-vertical" style="width:15px;height:15px;" aria-hidden="true"></i>' +
                            '</button>' +
                            '<ul class="dropdown-menu dropdown-menu-end le-dropdown-menu-compact">' +
                                actionMenuItems.join('') +
                            '</ul>' +
                        '</div>' +
                    '</div>' +
                '</td>' +
            '</tr>';
        }).join('');

        renderPaginationControls('hubs-pagination-info', 'hubs-pagination', hubCurrentPage, hubPageSize, filtered.length, 'điểm Hub');
        refreshIcons();
        initTooltips();
    }

    function renderHierarchyTree() {
        const container = document.getElementById('hub-hierarchy-container');
        const orphanBox = document.getElementById('hierarchy-orphan-container');
        if (!container) return;
        const esc = global.opsCommon.escapeHtml;

        if (hubsLoadFailed) {
            if (orphanBox) orphanBox.classList.add('d-none');
            container.innerHTML = '<div class="le-card p-4">' +
                renderEmptyBox(
                    'alert-triangle',
                    'Không thể tải sơ đồ phân cấp Hub',
                    'Vui lòng thử tải lại dữ liệu mạng lưới.',
                    '<button type="button" class="le-btn le-btn-primary" data-action="retry-hubs">Thử lại</button>'
                ) +
            '</div>';
            refreshIcons();
            return;
        }

        if (allHubs.length === 0) {
            if (orphanBox) orphanBox.classList.add('d-none');
            container.innerHTML = '<div class="le-card p-4">' +
                renderEmptyBox('network', 'Chưa có dữ liệu sơ đồ phân cấp', 'Tạo Hub vùng để bắt đầu thiết lập cây phân cấp mạng lưới.', '') +
            '</div>';
            refreshIcons();
            return;
        }

        const q = (document.getElementById('hierarchy-search')?.value || '').trim().toLowerCase();
        const childrenByParent = new Map();
        const roots = [];
        const orphanLocals = [];

        allHubs.forEach(function (h) {
            if (h.parentHubId && hubById.has(h.parentHubId)) {
                if (!childrenByParent.has(h.parentHubId)) childrenByParent.set(h.parentHubId, []);
                childrenByParent.get(h.parentHubId).push(h);
            } else if (h.level === 'LOCAL_POST_OFFICE') {
                orphanLocals.push(h);
            } else {
                roots.push(h);
            }
        });

        const matchesSearch = function (h) {
            if (!q) return true;
            return ((h.code || '') + ' ' + (h.name || '')).toLowerCase().includes(q);
        };

        const filteredOrphans = orphanLocals.filter(matchesSearch);
        if (orphanBox) {
            if (filteredOrphans.length > 0) {
                orphanBox.classList.remove('d-none');
                orphanBox.innerHTML = '<div class="le-hub-orphan-box">' +
                    '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">' +
                        '<div class="d-flex align-items-center gap-2">' +
                            '<i data-lucide="alert-triangle" style="width:16px;height:16px;color:var(--le-warning);" aria-hidden="true"></i>' +
                            '<strong class="small" style="color:var(--le-on-warning-container);">Bưu cục địa phương chưa gắn Hub vùng cấp trên (' + filteredOrphans.length + ')</strong>' +
                        '</div>' +
                        '<span class="small" style="color:var(--le-on-warning-container);">Cần gán Hub vùng để đảm bảo luồng trung chuyển</span>' +
                    '</div>' +
                    '<div class="d-flex flex-column gap-2">' +
                        filteredOrphans.map(function (o) {
                            const ow = Array.isArray(o.assignedWardCodes) ? o.assignedWardCodes.length : 0;
                            return '<div class="le-ops-list-item bg-white border">' +
                                '<div class="d-flex flex-wrap align-items-center gap-2">' +
                                    renderLevelBadge(o.level) +
                                    '<span class="font-monospace fw-bold small" style="color:var(--le-primary-hover);">' + esc(o.code) + '</span>' +
                                    '<span class="fw-semibold small">' + esc(o.name) + '</span>' +
                                    '<span class="le-badge ' + (ow > 0 ? 'le-badge-success' : 'le-badge-warning') + ' le-tabular">' + ow + ' phường</span>' +
                                '</div>' +
                                '<div class="d-flex align-items-center gap-2">' +
                                    (isAdmin
                                        ? '<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2" data-action="edit" data-id="' + esc(o.id) + '">Gắn Hub cấp trên</button>'
                                        : '') +
                                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-action="detail" data-id="' + esc(o.id) + '">Chi tiết</button>' +
                                '</div>' +
                            '</div>';
                        }).join('') +
                    '</div>' +
                '</div>';
            } else {
                orphanBox.classList.add('d-none');
                orphanBox.innerHTML = '';
            }
        }

        const visibleRoots = roots.filter(function (root) {
            if (!q) return true;
            if (matchesSearch(root)) return true;
            const kids = childrenByParent.get(root.id) || [];
            return kids.some(matchesSearch);
        });

        if (visibleRoots.length === 0 && filteredOrphans.length === 0) {
            container.innerHTML = '<div class="le-card p-4">' +
                renderEmptyBox('search-x', 'Không tìm thấy Hub nào trong sơ đồ', 'Thử nhập từ khóa khác để lọc sơ đồ phân cấp.', '') +
            '</div>';
            refreshIcons();
            return;
        }

        container.innerHTML = visibleRoots.map(function (root) {
            const allKids = childrenByParent.get(root.id) || [];
            const kids = q && !matchesSearch(root) ? allKids.filter(matchesSearch) : allKids;
            const regionWards = allKids.reduce(function (sum, kid) {
                return sum + (Array.isArray(kid.assignedWardCodes) ? kid.assignedWardCodes.length : 0);
            }, 0);
            const isCollapsed = !q && hierarchyCollapsedIds.has(root.id);

            const kidsHtml = isCollapsed
                ? ''
                : (kids.length > 0
                    ? '<div class="le-hub-tree-children">' + kids.map(function (kid) {
                        const kw = Array.isArray(kid.assignedWardCodes) ? kid.assignedWardCodes.length : 0;
                        return '<div class="le-ops-list-item">' +
                            '<div class="d-flex flex-wrap align-items-center gap-2">' +
                                renderLevelBadge(kid.level) +
                                '<span class="font-monospace fw-bold small" style="color:var(--le-primary-hover);">' + esc(kid.code) + '</span>' +
                                '<span class="fw-semibold small">' + esc(kid.name) + '</span>' +
                                '<span class="small text-muted font-monospace">(' + esc(formatCoord(kid.lat, kid.lng)) + ')</span>' +
                            '</div>' +
                            '<div class="d-flex align-items-center gap-2">' +
                                '<span class="le-badge ' + (kw > 0 ? 'le-badge-success' : 'le-badge-warning') + ' le-tabular">' + kw + ' phường</span>' +
                                '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-action="detail" data-id="' + esc(kid.id) + '">Chi tiết</button>' +
                            '</div>' +
                        '</div>';
                    }).join('') + '</div>'
                    : '<div class="small text-muted mt-2 ps-2">Chưa có bưu cục địa phương trực thuộc.</div>');

            return '<div class="le-hub-tree-node">' +
                '<div class="d-flex flex-wrap justify-content-between align-items-center gap-2">' +
                    '<div class="d-flex flex-wrap align-items-center gap-2">' +
                        '<button type="button" class="le-btn-icon" style="width:28px;height:28px;min-height:28px;" ' +
                                'data-action="toggle-tree-node" data-id="' + esc(root.id) + '" ' +
                                'aria-expanded="' + String(!isCollapsed) + '" title="' + (isCollapsed ? 'Mở rộng' : 'Thu gọn') + '">' +
                            '<i data-lucide="' + (isCollapsed ? 'chevron-right' : 'chevron-down') + '" style="width:14px;height:14px;" aria-hidden="true"></i>' +
                        '</button>' +
                        renderLevelBadge(root.level) +
                        '<span class="font-monospace fw-bold" style="color:var(--le-primary-hover);">' + esc(root.code) + '</span>' +
                        '<span class="fw-bold">' + esc(root.name) + '</span>' +
                        '<span class="small text-muted font-monospace">' + esc(formatCoord(root.lat, root.lng)) + '</span>' +
                    '</div>' +
                    '<div class="d-flex align-items-center gap-2">' +
                        '<span class="le-badge le-badge-neutral le-tabular">' + allKids.length + ' bưu cục con</span>' +
                        '<span class="le-badge le-badge-neutral le-tabular" title="Tổng Phường/Xã thuộc bưu cục con">' + regionWards + ' phường (gián tiếp)</span>' +
                        '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-action="detail" data-id="' + esc(root.id) + '">Chi tiết</button>' +
                    '</div>' +
                '</div>' +
                kidsHtml +
            '</div>';
        }).join('');

        refreshIcons();
    }

    function updateMapZoomBadge(zoom) {
        const badge = document.getElementById('map-zoom-badge');
        if (!badge) return;
        const val = zoom != null ? Number(zoom) : (networkMap && typeof networkMap.getZoom === 'function' ? networkMap.getZoom() : null);
        if (val == null || isNaN(val)) {
            badge.textContent = 'Thu phóng —';
            return;
        }
        badge.textContent = 'Thu phóng ' + val.toFixed(1).replace(/\.0$/, '') + 'x';
    }

    function fitNetworkBounds(points, maxZoom) {
        if (!networkMap) return;
        networkMap.resize();
        if (points && points.length > 0) {
            networkMap.fitBounds(points, [48, 48], {
                maxZoom: maxZoom != null ? maxZoom : 12,
                singleZoom: 11
            });
        }
        if (typeof networkMap.getZoom === 'function') {
            updateMapZoomBadge(networkMap.getZoom());
        }
    }

    function syncMapRailSelection() {
        const rail = document.getElementById('hub-map-rail-list');
        if (rail) {
            rail.querySelectorAll('[data-map-cluster]').forEach(function (btn) {
                const isActive = btn.getAttribute('data-map-cluster') === activeMapClusterId;
                btn.classList.toggle('is-active', isActive);
                btn.setAttribute('aria-pressed', String(isActive));
            });
        }
        const resetBtn = document.getElementById('btn-map-show-all');
        if (resetBtn) {
            resetBtn.classList.toggle('d-none', !activeMapClusterId);
        }
    }

    function selectMapCluster(regionalHubId, shouldFit) {
        activeMapClusterId = regionalHubId ? String(regionalHubId) : null;
        syncMapRailSelection();
        if (!networkMap) return;

        networkMap.highlightGroup(activeMapClusterId ? 'cluster-' + activeMapClusterId : null);

        if (!shouldFit) return;
        if (!activeMapClusterId) {
            fitNetworkBounds(lastMapBounds, 12);
            return;
        }

        const clusterPts = [];
        const root = hubById.get(activeMapClusterId);
        if (root && root.lat != null && root.lng != null) {
            clusterPts.push([Number(root.lat), Number(root.lng)]);
        }
        allHubs.forEach(function (h) {
            if (h.parentHubId === activeMapClusterId && h.lat != null && h.lng != null) {
                clusterPts.push([Number(h.lat), Number(h.lng)]);
            }
        });
        if (clusterPts.length === 1) {
            networkMap.resize();
            networkMap.focusMarker(activeMapClusterId, 11);
            updateMapZoomBadge(typeof networkMap.getZoom === 'function' ? networkMap.getZoom() : 11);
        } else if (clusterPts.length > 1) {
            fitNetworkBounds(clusterPts, 12);
        }
    }

    function renderMapFlowRail(visibleHubs, levelFilter) {
        const railList = document.getElementById('hub-map-rail-list');
        const summaryEl = document.getElementById('map-rail-summary');
        if (!railList) return;

        const esc = global.opsCommon.escapeHtml;
        const visibleSet = new Set(visibleHubs.map(function (h) { return h.id; }));

        const regionalHubs = allHubs.filter(function (h) {
            if (h.lat == null || h.lng == null) return false;
            if (h.level !== 'REGIONAL_HUB') return false;
            if (!levelFilter || levelFilter === 'REGIONAL_HUB') return visibleSet.has(h.id);
            return allHubs.some(function (c) { return c.parentHubId === h.id && visibleSet.has(c.id); });
        }).sort(function (a, b) {
            return Number(b.lat) - Number(a.lat);
        });

        const childrenByParent = new Map();
        const orphans = [];
        visibleHubs.forEach(function (h) {
            if (h.level !== 'LOCAL_POST_OFFICE') return;
            if (h.parentHubId && hubById.has(h.parentHubId)) {
                if (!childrenByParent.has(h.parentHubId)) childrenByParent.set(h.parentHubId, []);
                childrenByParent.get(h.parentHubId).push(h);
            } else {
                orphans.push(h);
            }
        });

        const regionalCount = visibleHubs.filter(function (h) { return h.level === 'REGIONAL_HUB'; }).length;
        const localCount = visibleHubs.filter(function (h) { return h.level === 'LOCAL_POST_OFFICE'; }).length;
        if (summaryEl) {
            summaryEl.textContent = regionalCount + ' vùng · ' + localCount + ' bưu cục';
        }

        if (regionalHubs.length === 0 && orphans.length === 0) {
            railList.innerHTML = '<div class="p-3 small text-muted">Không có điểm Hub có tọa độ khớp bộ lọc hiện tại.</div>';
            return;
        }

        let html = regionalHubs.map(function (reg) {
            const kids = (childrenByParent.get(reg.id) || []).slice().sort(function (a, b) {
                return Number(b.lat) - Number(a.lat);
            });
            const isSelected = activeMapClusterId === reg.id;
            const regClickable = !levelFilter || levelFilter === 'REGIONAL_HUB';

            const kidsHtml = kids.length > 0
                ? '<div class="le-hub-map-child-list">' + kids.map(function (kid) {
                    const dist = haversineKm(reg.lat, reg.lng, kid.lat, kid.lng);
                    const distLabel = dist != null ? '~' + Math.round(dist) + ' km' : '—';
                    return '<div class="le-hub-map-child-row">' +
                        '<button type="button" class="le-hub-map-child-btn" data-map-focus-hub="' + esc(kid.id) + '" ' +
                                'data-parent-cluster="' + esc(reg.id) + '" title="Phóng tới ' + esc(kid.name) + '">' +
                            '<span class="le-hub-map-child-dot" aria-hidden="true"></span>' +
                            '<span class="min-w-0 flex-grow-1 text-start">' +
                                '<span class="d-block fw-semibold text-truncate">' + esc(kid.name) + '</span>' +
                                '<span class="d-block font-monospace text-muted" style="font-size:11px;">' + esc(kid.code) + '</span>' +
                            '</span>' +
                            '<span class="le-hub-map-dist le-tabular">' + esc(distLabel) + '</span>' +
                        '</button>' +
                    '</div>';
                }).join('') + '</div>'
                : (levelFilter === 'REGIONAL_HUB'
                    ? ''
                    : '<div class="le-hub-map-child-empty">Chưa có bưu cục con có tọa độ</div>');

            return '<div class="le-hub-map-cluster">' +
                '<div class="le-hub-map-cluster-row">' +
                    '<button type="button" class="le-hub-map-cluster-btn' + (isSelected ? ' is-active' : '') + '" ' +
                            'data-map-cluster="' + esc(reg.id) + '" aria-pressed="' + String(isSelected) + '"' +
                            (regClickable ? '' : ' disabled') + '>' +
                        '<span class="le-hub-map-cluster-dot" aria-hidden="true"></span>' +
                        '<span class="min-w-0 flex-grow-1 text-start">' +
                            '<span class="d-flex align-items-center gap-1">' +
                                '<span class="font-monospace fw-bold" style="font-size:11px;color:var(--le-primary-hover);">' + esc(reg.code) + '</span>' +
                            '</span>' +
                            '<span class="d-block fw-semibold text-truncate" style="font-size:13px;">' + esc(reg.name) + '</span>' +
                        '</span>' +
                        '<span class="le-hub-map-count le-tabular">' + kids.length + '</span>' +
                    '</button>' +
                    '<button type="button" class="le-btn-icon le-hub-map-detail-btn" data-action="detail" data-id="' + esc(reg.id) + '" ' +
                            'title="Mở chi tiết ' + esc(reg.code) + '" aria-label="Mở chi tiết ' + esc(reg.name) + '">' +
                        '<i data-lucide="panel-right-open" style="width:14px;height:14px;" aria-hidden="true"></i>' +
                    '</button>' +
                '</div>' +
                kidsHtml +
            '</div>';
        }).join('');

        if (orphans.length > 0) {
            html += '<div class="le-hub-map-cluster is-orphan">' +
                '<div class="le-hub-map-orphan-head">Chưa gắn Hub vùng (' + orphans.length + ')</div>' +
                '<div class="le-hub-map-child-list">' +
                orphans.map(function (o) {
                    return '<div class="le-hub-map-child-row">' +
                        '<button type="button" class="le-hub-map-child-btn" data-map-focus-hub="' + esc(o.id) + '">' +
                            '<span class="le-hub-map-child-dot" aria-hidden="true"></span>' +
                            '<span class="min-w-0 flex-grow-1 text-start">' +
                                '<span class="d-block fw-semibold text-truncate">' + esc(o.name) + '</span>' +
                                '<span class="d-block font-monospace text-muted" style="font-size:11px;">' + esc(o.code) + '</span>' +
                            '</span>' +
                        '</button>' +
                    '</div>';
                }).join('') +
                '</div></div>';
        }

        railList.innerHTML = html;
        syncMapRailSelection();
        refreshIcons();
    }

    async function renderNetworkMap() {
        const container = document.getElementById('hubs-network-map');
        if (!container) return;

        if (!global.leMap) {
            container.innerHTML = '<div class="p-5 text-center">' +
                renderEmptyBox('map-off', 'Không thể tải bản đồ mạng lưới', 'Module bản đồ chưa sẵn sàng. Bạn vẫn có thể xem tọa độ từng Hub trong danh sách.', '') +
            '</div>';
            refreshIcons();
            return;
        }

        if (!networkMap) {
            networkMap = await global.leMap.createMap(container, {
                center: [16.0, 106.5],
                zoom: 5.5,
                minZoom: 4,
                maxZoom: 18,
                zoomSnap: 0.25,
                zoomDelta: 0.5
            });
            if (networkMap && typeof networkMap.onZoom === 'function') {
                networkMap.onZoom(updateMapZoomBadge);
            }
            if (networkMap && typeof global.ResizeObserver === 'function' && !networkMapResizeObserver) {
                networkMapResizeObserver = new global.ResizeObserver(function () {
                    if (networkMap) {
                        networkMap.resize();
                    }
                });
                networkMapResizeObserver.observe(container);
            }
        }
        if (!networkMap) return;

        networkMap.clearAll();
        const esc = global.opsCommon.escapeHtml;
        const levelFilter = document.getElementById('map-level-filter')?.value || '';

        let regionalCount = 0;
        let localCount = 0;
        const bounds = [];

        const visibleHubs = allHubs.filter(function (h) {
            if (h.lat == null || h.lng == null) return false;
            if (levelFilter && h.level !== levelFilter) return false;
            return true;
        });

        const childCountByRegional = new Map();
        allHubs.forEach(function (h) {
            if (h.parentHubId) {
                childCountByRegional.set(h.parentHubId, (childCountByRegional.get(h.parentHubId) || 0) + 1);
            }
        });

        // 1. Inter-regional Linehaul backbone (North -> South chain)
        if (!levelFilter || levelFilter === 'REGIONAL_HUB') {
            const regionalsSorted = visibleHubs
                .filter(function (h) { return h.level === 'REGIONAL_HUB'; })
                .sort(function (a, b) { return Number(b.lat) - Number(a.lat); });

            for (let i = 0; i < regionalsSorted.length - 1; i++) {
                const a = regionalsSorted[i];
                const b = regionalsSorted[i + 1];
                const dist = haversineKm(a.lat, a.lng, b.lat, b.lng);
                const distText = dist != null ? ' (~' + Math.round(dist) + ' km)' : '';
                networkMap.addPolyline({
                    groupId: 'backbone',
                    points: [[Number(a.lat), Number(a.lng)], [Number(b.lat), Number(b.lng)]],
                    color: '#DC2626',
                    weight: 2.5,
                    opacity: 0.55,
                    tooltip: esc('Tuyến liên vùng: ' + a.code + ' ↔ ' + b.code + distText)
                });
            }
        }

        // 2. Parent-child spoke dashed links
        if (!levelFilter || levelFilter === 'LOCAL_POST_OFFICE') {
            visibleHubs.forEach(function (h) {
                if (h.level !== 'LOCAL_POST_OFFICE' || !h.parentHubId) return;
                const parent = hubById.get(h.parentHubId);
                if (!parent || parent.lat == null || parent.lng == null) return;
                const dist = haversineKm(parent.lat, parent.lng, h.lat, h.lng);
                const distText = dist != null ? ' (~' + Math.round(dist) + ' km)' : '';
                networkMap.addPolyline({
                    groupId: 'cluster-' + parent.id,
                    points: [[Number(parent.lat), Number(parent.lng)], [Number(h.lat), Number(h.lng)]],
                    color: '#64748B',
                    weight: 2,
                    dashArray: '5 6',
                    opacity: 0.78,
                    tooltip: esc(h.code + ' → ' + parent.code + distText)
                });
            });
        }

        // 3. Draw Local Post Offices first, then Regional Hubs on top
        const orderedMarkers = visibleHubs.slice().sort(function (a, b) {
            if (a.level === b.level) return 0;
            return a.level === 'LOCAL_POST_OFFICE' ? -1 : 1;
        });

        orderedMarkers.forEach(function (h) {
            const isRegional = h.level === 'REGIONAL_HUB';
            if (isRegional) regionalCount++;
            else localCount++;

            const pt = [Number(h.lat), Number(h.lng)];
            bounds.push(pt);

            const bg = isRegional ? '#DC2626' : '#0D9488';
            const wardCount = Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes.length : 0;
            const childCount = childCountByRegional.get(h.id) || 0;
            const regionWards = isRegional ? getRegionalCoverageSummary(h.id).wardCount : wardCount;
            const parent = h.parentHubId ? hubById.get(h.parentHubId) : null;
            const gmapsUrl = global.leMap.buildGoogleMapsPinUrl(h.lat, h.lng, h.name);
            const clusterGroup = isRegional
                ? 'cluster-' + h.id
                : (h.parentHubId ? 'cluster-' + h.parentHubId : 'cluster-orphan');

            const popupHtml = '<div style="min-width:210px;font-family:Inter,sans-serif;">' +
                '<div class="fw-bold font-monospace" style="color:' + (isRegional ? '#B91C1C' : '#0F766E') + ';font-size:12px;">' + esc(h.code) + '</div>' +
                '<div class="fw-semibold mb-1" style="font-size:13px;">' + esc(h.name) + '</div>' +
                '<div class="text-muted mb-1" style="font-size:11px;">' + (isRegional ? 'Hub vùng' : 'Bưu cục địa phương') +
                (parent ? ' · Thuộc ' + esc(parent.code) : '') + '</div>' +
                '<div class="mb-2" style="font-size:11px;">' +
                (isRegional
                    ? ('Trực thuộc: <strong>' + childCount + '</strong> bưu cục · Phủ sóng: <strong>' + regionWards + '</strong> Phường/Xã')
                    : ('Phụ trách: <strong>' + wardCount + '</strong> Phường/Xã')) +
                '</div>' +
                '<div class="d-flex gap-1">' +
                '<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 flex-fill" data-action="detail" data-id="' + esc(h.id) + '">Chi tiết Hub</button>' +
                '<a href="' + esc(gmapsUrl) + '" target="_blank" rel="noopener" class="btn btn-sm btn-outline-secondary py-0 px-2">Google Maps</a>' +
                '</div></div>';

            networkMap.addMarker({
                id: h.id,
                groupId: clusterGroup,
                lat: pt[0],
                lng: pt[1],
                shape: isRegional ? 'depot' : 'circle',
                label: isRegional ? h.code : '',
                title: h.code + ' — ' + h.name,
                tooltip: isRegional
                    ? esc(h.name + ' · ' + childCount + ' bưu cục trực thuộc')
                    : esc(h.code + ' — ' + h.name),
                color: bg,
                size: isRegional ? 26 : 14,
                popupHtml: popupHtml,
                onClick: function () {
                    if (isRegional) {
                        selectMapCluster(h.id, false);
                    } else if (h.parentHubId) {
                        selectMapCluster(h.parentHubId, false);
                    }
                }
            });
        });

        const regEl = document.getElementById('map-count-regional');
        const locEl = document.getElementById('map-count-local');
        if (regEl) regEl.textContent = String(regionalCount);
        if (locEl) locEl.textContent = String(localCount);

        lastMapBounds = bounds;
        if (activeMapClusterId && !visibleHubs.some(function (h) {
            return h.id === activeMapClusterId || h.parentHubId === activeMapClusterId;
        })) {
            activeMapClusterId = null;
        }
        renderMapFlowRail(visibleHubs, levelFilter);
        if (activeMapClusterId) {
            networkMap.highlightGroup('cluster-' + activeMapClusterId);
        }

        if (networkMapFitTimer) {
            clearTimeout(networkMapFitTimer);
            networkMapFitTimer = null;
        }
        global.requestAnimationFrame(function () {
            if (activeMapClusterId) {
                selectMapCluster(activeMapClusterId, true);
            } else {
                fitNetworkBounds(bounds, 12);
            }
        });
        networkMapFitTimer = setTimeout(function () {
            networkMapFitTimer = null;
            if (!networkMap) return;
            if (activeMapClusterId) {
                selectMapCluster(activeMapClusterId, true);
            } else {
                fitNetworkBounds(bounds, 12);
            }
        }, 140);
    }

    function openDetailDrawer(hubId) {
        const hub = hubById.get(hubId);
        if (!hub) return;
        selectedDrawerHubId = hubId;
        renderDirectoryTable();

        const esc = global.opsCommon.escapeHtml;
        const meta = LEVEL_META[hub.level] || { label: hub.level, cls: 'le-badge-neutral' };
        const levelEl = document.getElementById('drawer-hub-level');
        if (levelEl) {
            levelEl.className = 'le-badge mb-1 ' + meta.cls;
            levelEl.textContent = meta.label;
        }
        document.getElementById('hubDetailDrawerTitle').textContent = hub.name || '—';
        document.getElementById('drawer-hub-code').textContent = hub.code || '—';

        const parent = hub.parentHubId ? hubById.get(hub.parentHubId) : null;
        document.getElementById('drawer-hub-parent').textContent = parent ? (parent.name + ' (' + parent.code + ')') : 'Không có (Cấp gốc)';

        const wards = Array.isArray(hub.assignedWardCodes) ? hub.assignedWardCodes : [];
        const isRegional = hub.level === 'REGIONAL_HUB';
        const regionalSummary = isRegional ? getRegionalCoverageSummary(hub.id) : null;
        const wardLabelEl = document.getElementById('drawer-hub-ward-label');
        if (wardLabelEl) {
            wardLabelEl.textContent = isRegional ? 'Phường thuộc bưu cục con' : 'Phường/Xã phụ trách';
        }
        document.getElementById('drawer-hub-ward-count').textContent = global.opsCommon.formatNumber(
            isRegional ? regionalSummary.wardCount : wards.length
        );
        document.getElementById('drawer-hub-coords').textContent = formatCoord(hub.lat, hub.lng);

        const mapLink = document.getElementById('drawer-hub-map-link');
        if (mapLink && hub.lat != null && hub.lng != null) {
            mapLink.href = global.leMap
                ? global.leMap.buildGoogleMapsPinUrl(hub.lat, hub.lng, hub.name)
                : ('https://www.google.com/maps?q=' + encodeURIComponent(hub.lat + ',' + hub.lng));
            mapLink.classList.remove('d-none');
        } else if (mapLink) {
            mapLink.classList.add('d-none');
        }

        document.getElementById('drawer-hub-timestamps').textContent =
            'Tạo: ' + global.opsCommon.formatDateTime(hub.createdAt) + ' · Cập nhật: ' + global.opsCommon.formatDateTime(hub.updatedAt);

        renderDrawerPinMap(hub);

        const children = allHubs.filter(function (h) { return h.parentHubId === hub.id; });
        document.getElementById('drawer-children-count').textContent = String(children.length);
        const childListEl = document.getElementById('drawer-children-list');
        if (children.length === 0) {
            childListEl.innerHTML = '<div class="small text-muted">Không có bưu cục con trực thuộc.</div>';
        } else {
            childListEl.innerHTML = children.map(function (c) {
                return '<div class="le-ops-list-item">' +
                    '<div><div class="fw-semibold small">' + esc(c.name) + '</div>' +
                    '<div class="small text-muted font-monospace">' + esc(c.code) + '</div></div>' +
                    '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-action="detail" data-id="' + esc(c.id) + '">Xem</button>' +
                '</div>';
            }).join('');
        }

        const assignWardsBtn = document.getElementById('drawer-btn-assign-wards');
        if (assignWardsBtn) {
            assignWardsBtn.classList.toggle('d-none', isRegional);
        }

        const wardsListEl = document.getElementById('drawer-wards-list');
        if (isRegional) {
            wardsListEl.innerHTML = '<span class="small text-muted">Hub vùng chỉ điều phối trung chuyển liên vùng và quản lý các bưu cục trực thuộc, không phụ trách Phường/Xã trực tiếp.</span>';
        } else if (wards.length === 0) {
            wardsListEl.innerHTML = '<span class="small text-muted">Chưa gán Phường/Xã nào cho Hub này.</span>';
        } else {
            wardsListEl.innerHTML = wards.map(function (code) {
                const label = formatWardDisplay(code);
                return '<span class="badge text-bg-light border me-1 mb-1" title="' + esc(code) + '">' + esc(label) + '</span>';
            }).join(' ');
        }

        if (detailDrawerInstance) {
            detailDrawerInstance.show();
        }
    }

    async function renderDrawerPinMap(hub) {
        const container = document.getElementById('drawer-hub-pin-map');
        if (!container) return;
        if (drawerPinMapCtrl && typeof drawerPinMapCtrl.destroy === 'function') {
            drawerPinMapCtrl.destroy();
            drawerPinMapCtrl = null;
        }
        if (hub.lat == null || hub.lng == null) {
            const esc = global.opsCommon.escapeHtml;
            container.innerHTML = '<div class="d-flex flex-column align-items-center justify-content-center h-100 p-3 text-center">' +
                '<div class="fw-semibold small mb-1">Chưa định vị tọa độ Hub</div>' +
                '<div class="small text-muted mb-2">Vui lòng cập nhật Vĩ độ/Kinh độ để hiển thị ghim bản đồ.</div>' +
                (isAdmin ? '<button type="button" class="btn btn-sm btn-outline-danger" data-action="edit" data-id="' + esc(hub.id) + '">Bổ sung tọa độ</button>' : '') +
                '</div>';
            return;
        }
        if (!global.leMap) return;
        drawerPinMapCtrl = await global.leMap.renderPinMap(container, {
            lat: Number(hub.lat),
            lng: Number(hub.lng),
            title: hub.name,
            subtitle: hub.code,
            externalUrl: global.leMap.buildGoogleMapsPinUrl(hub.lat, hub.lng, hub.addressText || hub.name),
            color: hub.level === 'REGIONAL_HUB' ? '#DC2626' : '#0D9488',
            zoom: 15,
            openPopup: false
        });
    }

    function parseHubFormCoords() {
        const latRaw = (document.getElementById('hf-lat')?.value || '').trim();
        const lngRaw = (document.getElementById('hf-lng')?.value || '').trim();
        if (!latRaw || !lngRaw) return null;
        const lat = Number(latRaw);
        const lng = Number(lngRaw);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            return null;
        }
        return { lat: lat, lng: lng };
    }

    function updatePickerReadout(coords) {
        const readout = document.getElementById('hf-map-coords-readout');
        if (!readout) return;
        readout.textContent = coords ? (coords.lat.toFixed(6) + ', ' + coords.lng.toFixed(6)) : 'Chưa chọn tọa độ';
    }

    function renderPickerPin(lat, lng) {
        if (!hubPickerMapCtrl) return;
        hubPickerMapCtrl.clearGroup('picker');
        const codeVal = (document.getElementById('hf-code')?.value || '').trim().toUpperCase();
        const levelVal = document.getElementById('hf-level')?.value || 'REGIONAL_HUB';
        hubPickerMapCtrl.addMarker({
            id: 'hub-pick',
            groupId: 'picker',
            lat: Number(lat),
            lng: Number(lng),
            shape: 'depot',
            label: codeVal || 'HUB',
            title: 'Vị trí Hub đã chọn (kéo để chỉnh)',
            color: levelVal === 'REGIONAL_HUB' ? '#DC2626' : '#0D9488',
            draggable: true,
            onDragEnd: function (newLat, newLng) {
                applyPickedCoords(newLat, newLng, { pan: false });
            }
        });
    }

    function applyPickedCoords(lat, lng, opts) {
        if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return;
        const latFixed = Number(lat).toFixed(6);
        const lngFixed = Number(lng).toFixed(6);
        const latEl = document.getElementById('hf-lat');
        const lngEl = document.getElementById('hf-lng');
        if (latEl) latEl.value = latFixed;
        if (lngEl) lngEl.value = lngFixed;
        setBoxError('hub-form-error', '');
        const coords = { lat: Number(latFixed), lng: Number(lngFixed) };
        updatePickerReadout(coords);
        if (hubPickerMapCtrl) {
            renderPickerPin(coords.lat, coords.lng);
            if (opts && opts.pan && typeof hubPickerMapCtrl.setView === 'function') {
                hubPickerMapCtrl.setView(coords.lat, coords.lng, opts.zoom || 15);
            }
        }
    }

    function renderExistingHubsOnPicker() {
        if (!hubPickerMapCtrl) return;
        hubPickerMapCtrl.clearGroup('existing');
        const editingId = document.getElementById('hf-id')?.value || '';
        const esc = global.opsCommon.escapeHtml;
        allHubs.forEach(function (h) {
            if (h.id === editingId || h.lat == null || h.lng == null) return;
            hubPickerMapCtrl.addMarker({
                id: 'ref-' + h.id,
                groupId: 'existing',
                lat: Number(h.lat),
                lng: Number(h.lng),
                shape: 'circle',
                size: 10,
                color: '#64748B',
                title: h.code + ' — ' + h.name,
                tooltip: esc(h.code + ' — ' + h.name)
            });
        });
    }

    async function openHubPickerMap() {
        const wrap = document.getElementById('hf-map-picker-wrap');
        const container = document.getElementById('hf-map-picker');
        const toggleBtn = document.getElementById('btn-toggle-hf-map');
        const labelEl = document.getElementById('btn-toggle-hf-map-label');
        if (!wrap || !container) return;

        wrap.classList.remove('d-none');
        hubPickerOpen = true;
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'true');
        if (labelEl) labelEl.textContent = 'Ẩn bản đồ';

        const coords = parseHubFormCoords();
        updatePickerReadout(coords);

        if (hubPickerMapCtrl) {
            renderExistingHubsOnPicker();
            if (coords) {
                renderPickerPin(coords.lat, coords.lng);
                if (typeof hubPickerMapCtrl.setView === 'function') {
                    hubPickerMapCtrl.setView(coords.lat, coords.lng, 15);
                }
            }
            global.requestAnimationFrame(function () {
                if (hubPickerMapCtrl) hubPickerMapCtrl.resize();
            });
            setTimeout(function () {
                if (hubPickerMapCtrl) hubPickerMapCtrl.resize();
            }, 180);
            wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            return;
        }

        if (!global.leMap) {
            setBoxError('hub-form-error', 'Module bản đồ chưa sẵn sàng.');
            return;
        }

        const seq = ++hubPickerInitSeq;
        const center = coords ? [coords.lat, coords.lng] : [16.0, 106.5];
        const zoom = coords ? 15 : 6;
        const ctrl = await global.leMap.createMap(container, {
            center: center,
            zoom: zoom,
            tileStyle: 'street',
            minZoom: 4,
            maxZoom: 19
        });
        if (seq !== hubPickerInitSeq || !hubPickerOpen) {
            if (ctrl && typeof ctrl.destroy === 'function') ctrl.destroy();
            return;
        }
        hubPickerMapCtrl = ctrl;
        if (!hubPickerMapCtrl) return;

        if (typeof hubPickerMapCtrl.onMapClick === 'function') {
            hubPickerMapCtrl.onMapClick(function (lat, lng) {
                applyPickedCoords(lat, lng, { pan: false });
            });
        }

        renderExistingHubsOnPicker();
        const latestCoords = parseHubFormCoords();
        if (latestCoords) {
            renderPickerPin(latestCoords.lat, latestCoords.lng);
            updatePickerReadout(latestCoords);
        }

        global.requestAnimationFrame(function () {
            if (hubPickerMapCtrl) hubPickerMapCtrl.resize();
        });
        setTimeout(function () {
            if (hubPickerMapCtrl) hubPickerMapCtrl.resize();
        }, 180);
        wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function closeHubPickerMap(destroyMap) {
        const wrap = document.getElementById('hf-map-picker-wrap');
        const toggleBtn = document.getElementById('btn-toggle-hf-map');
        const labelEl = document.getElementById('btn-toggle-hf-map-label');
        if (wrap) wrap.classList.add('d-none');
        hubPickerOpen = false;
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
        if (labelEl) labelEl.textContent = 'Chọn trên bản đồ';
        if (destroyMap) {
            hubPickerInitSeq++;
            if (hubPickerMapCtrl && typeof hubPickerMapCtrl.destroy === 'function') {
                hubPickerMapCtrl.destroy();
            }
            hubPickerMapCtrl = null;
        }
    }

    async function prepareHubModalCoordLookup() {
        await fetchProvincesIfNeeded();
        const provEl = document.getElementById('hf-coord-province');
        const wardEl = document.getElementById('hf-coord-ward');
        if (provEl) provEl.value = '';
        if (wardEl) {
            wardEl.innerHTML = '<option value="">-- Chọn Tỉnh trước --</option>';
            wardEl.disabled = true;
        }
    }

    function openCreateHubModal() {
        setBoxError('hub-form-error', '');
        document.getElementById('hubFormModalTitle').textContent = 'Tạo điểm Hub mới';
        document.getElementById('hf-id').value = '';
        document.getElementById('hf-code').value = '';
        document.getElementById('hf-name').value = '';
        document.getElementById('hf-level').value = 'REGIONAL_HUB';
        populateFormParentSelect(null);
        document.getElementById('hf-parent-id').value = '';
        document.getElementById('hf-lat').value = '';
        document.getElementById('hf-lng').value = '';
        closeHubPickerMap(true);
        updatePickerReadout(null);
        prepareHubModalCoordLookup();
        hubFormModalInstance?.show();
    }

    function openEditHubModal(hubId) {
        const hub = hubById.get(hubId);
        if (!hub) return;
        setBoxError('hub-form-error', '');
        document.getElementById('hubFormModalTitle').textContent = 'Cập nhật Hub — ' + hub.code;
        document.getElementById('hf-id').value = hub.id;
        document.getElementById('hf-code').value = hub.code || '';
        document.getElementById('hf-name').value = hub.name || '';
        document.getElementById('hf-level').value = hub.level || 'REGIONAL_HUB';
        populateFormParentSelect(hub.id);
        document.getElementById('hf-parent-id').value = hub.parentHubId || '';
        document.getElementById('hf-lat').value = hub.lat != null ? hub.lat : '';
        document.getElementById('hf-lng').value = hub.lng != null ? hub.lng : '';
        closeHubPickerMap(true);
        updatePickerReadout(parseHubFormCoords());
        prepareHubModalCoordLookup();
        hubFormModalInstance?.show();
    }

    async function handleSaveHub(e) {
        e.preventDefault();
        setBoxError('hub-form-error', '');

        const editingId = document.getElementById('hf-id').value;
        const code = (document.getElementById('hf-code').value || '').trim().toUpperCase();
        const name = (document.getElementById('hf-name').value || '').trim();
        const level = document.getElementById('hf-level').value;
        const parentHubId = document.getElementById('hf-parent-id').value || null;
        const latVal = document.getElementById('hf-lat').value;
        const lngVal = document.getElementById('hf-lng').value;

        if (!code) {
            setBoxError('hub-form-error', 'Vui lòng nhập Mã Hub.');
            document.getElementById('hf-code')?.focus();
            return;
        }
        if (!name) {
            setBoxError('hub-form-error', 'Vui lòng nhập Tên Hub / Bưu cục.');
            document.getElementById('hf-name')?.focus();
            return;
        }
        const lat = Number(latVal);
        const lng = Number(lngVal);
        if (latVal === '' || lngVal === '' || isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            setBoxError('hub-form-error', 'Tọa độ Vĩ độ (-90..90) và Kinh độ (-180..180) không hợp lệ.');
            document.getElementById('hf-lat')?.focus();
            return;
        }

        const existing = editingId ? hubById.get(editingId) : null;
        const payload = {
            code: code,
            name: name,
            level: level,
            parentHubId: parentHubId,
            addressId: existing ? existing.addressId : null,
            lat: lat,
            lng: lng,
            assignedWardCodes: null
        };

        const btn = document.getElementById('btn-save-hub');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang lưu...';
        try {
            const url = editingId ? '/api/ops/hubs/' + encodeURIComponent(editingId) : '/api/ops/hubs';
            const method = editingId ? 'PUT' : 'POST';
            const res = await global.apiFetch(url, { method: method, body: payload });
            if (!res.ok) {
                const msg = await extractErrorMessage(res, 'Không thể lưu thông tin Hub.');
                setBoxError('hub-form-error', msg);
                return;
            }
            const saved = await res.json();
            hubFormModalInstance?.hide();
            await loadHubs();
            if (selectedDrawerHubId && hubById.has(selectedDrawerHubId)) {
                openDetailDrawer(selectedDrawerHubId);
            }
            showPageAlert('success', (editingId ? 'Đã cập nhật Hub ' : 'Đã tạo thành công Hub ') + saved.code + ' — ' + saved.name + '.');
        } catch (_) {
            setBoxError('hub-form-error', 'Lỗi kết nối máy chủ. Vui lòng thử lại.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    function openDeleteHubModal(hubId) {
        const hub = hubById.get(hubId);
        if (!hub) return;
        setBoxError('delete-hub-error', '');
        document.getElementById('del-hub-id').value = hub.id;
        document.getElementById('del-hub-name').textContent = hub.name + ' (' + hub.code + ')';
        deleteHubModalInstance?.show();
    }

    async function handleConfirmDeleteHub() {
        const id = document.getElementById('del-hub-id').value;
        if (!id) return;
        setBoxError('delete-hub-error', '');

        const btn = document.getElementById('btn-confirm-delete-hub');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang xóa...';
        try {
            const res = await global.apiFetch('/api/ops/hubs/' + encodeURIComponent(id), { method: 'DELETE' });
            if (!res.ok) {
                const msg = await extractErrorMessage(res, 'Không thể xóa Hub này.');
                setBoxError('delete-hub-error', msg);
                return;
            }
            deleteHubModalInstance?.hide();
            if (selectedDrawerHubId === id) {
                selectedDrawerHubId = null;
                detailDrawerInstance?.hide();
            }
            wardsCacheByProvince.clear();
            await loadHubs();
            if (document.getElementById('cov-province')?.value) {
                await loadCoverageForProvince();
            }
            showPageAlert('success', 'Đã xóa điểm Hub và giải phóng các Phường/Xã liên kết.');
        } catch (_) {
            setBoxError('delete-hub-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    async function fetchProvincesIfNeeded() {
        if (allProvinces.length > 0) return allProvinces;
        provincesLoadError = null;
        try {
            const res = await global.apiFetch('/api/public/provinces');
            if (!res.ok) {
                provincesLoadError = await extractErrorMessage(res, 'Không thể tải danh sách Tỉnh/Thành phố.');
                return [];
            }
            const data = await res.json();
            allProvinces = Array.isArray(data) ? data : [];
            populateProvinceSelects();
            return allProvinces;
        } catch (_) {
            provincesLoadError = 'Lỗi kết nối máy chủ khi tải danh mục Tỉnh/Thành phố.';
            return [];
        }
    }

    function populateProvinceSelects() {
        const esc = global.opsCommon.escapeHtml;
        const opts = '<option value="">-- Chọn Tỉnh / Thành phố --</option>' +
            allProvinces.map(function (p) {
                return '<option value="' + esc(p.code) + '">' + esc(p.name) + ' (' + esc(p.code) + ')</option>';
            }).join('');

        ['cov-province', 'aw-province', 'hf-coord-province'].forEach(function (id) {
            const el = document.getElementById(id);
            if (!el) return;
            const cur = el.value;
            el.innerHTML = opts;
            if (cur) el.value = cur;
        });
    }

    async function fetchWardsByProvince(provinceCode, forceReload) {
        if (!provinceCode) return { ok: true, wards: [] };
        if (!forceReload && wardsCacheByProvince.has(provinceCode)) {
            return { ok: true, wards: wardsCacheByProvince.get(provinceCode) };
        }
        try {
            const res = await global.apiFetch('/api/public/provinces/' + encodeURIComponent(provinceCode) + '/wards');
            if (!res.ok) {
                const msg = await extractErrorMessage(res, 'Không thể tải danh sách Phường/Xã.');
                return { ok: false, error: msg, wards: [] };
            }
            const data = await res.json();
            const list = Array.isArray(data) ? data : [];
            wardsCacheByProvince.set(provinceCode, list);
            list.forEach(function (w) {
                wardMetaByCode.set(w.code, w);
            });
            return { ok: true, wards: list };
        } catch (_) {
            return { ok: false, error: 'Lỗi kết nối máy chủ khi tải danh sách Phường/Xã.', wards: [] };
        }
    }

    async function loadCoverageForProvince() {
        const provinceCode = document.getElementById('cov-province')?.value || '';
        const tbody = document.getElementById('cov-table-body');
        const progressWrap = document.getElementById('cov-progress-wrap');
        coverageLoadError = null;
        covCurrentPage = 0;

        if (!provinceCode) {
            currentCoverageWards = [];
            document.getElementById('cov-summary').textContent = 'Chọn Tỉnh/Thành phố để tra cứu vùng phục vụ Hub';
            if (progressWrap) progressWrap.classList.add('d-none');
            tbody.innerHTML = '<tr><td colspan="5" class="p-4">' +
                renderEmptyBox('map-pin', 'Chưa chọn Tỉnh / Thành phố', 'Chọn một Tỉnh / Thành phố phía trên để kiểm tra độ phủ Hub trên từng Phường / Xã và gán Hub nhanh.', '') +
                '</td></tr>';
            renderPaginationControls('cov-pagination-info', 'cov-pagination', 0, covPageSize, 0, 'Phường/Xã');
            refreshIcons();
            return;
        }

        tbody.innerHTML = '<tr><td colspan="5" class="py-4"><div class="d-flex flex-column gap-2">' +
            '<div class="le-skeleton" style="height:22px;width:100%;"></div>' +
            '<div class="le-skeleton" style="height:22px;width:94%;"></div>' +
            '<div class="le-skeleton" style="height:22px;width:88%;"></div>' +
            '</div></td></tr>';

        const result = await fetchWardsByProvince(provinceCode, true);
        if (!result.ok) {
            currentCoverageWards = [];
            coverageLoadError = result.error;
        } else {
            currentCoverageWards = result.wards;
        }
        renderCoverageTable();
    }

    function renderCoverageTable() {
        const tbody = document.getElementById('cov-table-body');
        const summaryEl = document.getElementById('cov-summary');
        const progressWrap = document.getElementById('cov-progress-wrap');
        const progressBar = document.getElementById('cov-progress-bar');
        const progressPct = document.getElementById('cov-progress-pct');
        const esc = global.opsCommon.escapeHtml;

        if (coverageLoadError) {
            summaryEl.textContent = 'Không thể tải dữ liệu phân vùng Phường/Xã';
            if (progressWrap) progressWrap.classList.add('d-none');
            tbody.innerHTML = '<tr><td colspan="5" class="p-4">' +
                renderEmptyBox(
                    'alert-triangle',
                    'Lỗi tải danh sách Phường/Xã',
                    coverageLoadError,
                    '<button type="button" class="le-btn le-btn-primary" data-action="retry-coverage">Thử lại</button>'
                ) +
                '</td></tr>';
            renderPaginationControls('cov-pagination-info', 'cov-pagination', 0, covPageSize, 0, 'Phường/Xã');
            refreshIcons();
            return;
        }

        const q = (document.getElementById('cov-search')?.value || '').trim().toLowerCase();
        const filterState = document.getElementById('cov-filter-assigned')?.value || '';

        const total = currentCoverageWards.length;
        const assignedTotal = currentCoverageWards.filter(function (w) { return Boolean(w.assignedHubId); }).length;
        const pct = total > 0 ? Math.round((assignedTotal / total) * 100) : 0;

        if (progressWrap && progressBar && progressPct) {
            progressWrap.classList.remove('d-none');
            progressWrap.classList.add('d-flex');
            progressBar.style.width = pct + '%';
            progressPct.textContent = pct + '%';
        }

        const filtered = currentCoverageWards.filter(function (w) {
            if (filterState === 'ASSIGNED' && !w.assignedHubId) return false;
            if (filterState === 'UNASSIGNED' && w.assignedHubId) return false;
            if (q) {
                const hub = w.assignedHubId ? hubById.get(w.assignedHubId) : null;
                const text = [w.code, w.name, hub ? hub.code : '', hub ? hub.name : ''].join(' ').toLowerCase();
                if (!text.includes(q)) return false;
            }
            return true;
        });

        summaryEl.textContent = 'Đã phủ sóng ' + assignedTotal + '/' + total + ' Phường/Xã (khớp bộ lọc: ' + filtered.length + ')';

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-4">' +
                renderEmptyBox(
                    'search-x',
                    'Không có Phường/Xã nào khớp bộ lọc',
                    'Thay đổi từ khóa tìm kiếm hoặc chọn trạng thái phân vùng khác.',
                    '<button type="button" class="le-btn le-btn-tertiary" data-action="reset-cov-filters">Đặt lại bộ lọc</button>'
                ) +
                '</td></tr>';
            renderPaginationControls('cov-pagination-info', 'cov-pagination', 0, covPageSize, 0, 'Phường/Xã');
            refreshIcons();
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filtered.length / covPageSize));
        if (covCurrentPage >= totalPages) covCurrentPage = Math.max(0, totalPages - 1);
        const startIdx = covCurrentPage * covPageSize;
        const pageRows = filtered.slice(startIdx, startIdx + covPageSize);

        const localHubCount = allHubs.filter(function (h) { return h.level === 'LOCAL_POST_OFFICE'; }).length;

        tbody.innerHTML = pageRows.map(function (w) {
            const hub = w.assignedHubId ? hubById.get(w.assignedHubId) : null;
            const hubCell = hub
                ? '<span class="le-badge le-badge-success">' + esc(hub.code) + ' · ' + esc(hub.name) + '</span>'
                : '<span class="le-badge le-badge-danger">Chưa phân vùng</span>';

            let actionBtn = '<span class="small text-muted">—</span>';
            if (isAdmin) {
                if (hub) {
                    actionBtn = '<div class="d-inline-flex align-items-center gap-1">' +
                        (localHubCount > 0
                            ? '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-action="quick-assign-ward" data-ward="' + esc(w.code) + '">Đổi Hub</button>'
                            : '') +
                        (hub.level === 'LOCAL_POST_OFFICE'
                            ? '<button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" data-action="wards" data-id="' + esc(hub.id) + '">Vùng Hub</button>'
                            : '') +
                    '</div>';
                } else if (localHubCount > 0) {
                    actionBtn = '<button type="button" class="btn btn-outline-danger btn-sm py-0 px-2" data-action="quick-assign-ward" data-ward="' + esc(w.code) + '">Gán Hub</button>';
                }
            }

            return '<tr>' +
                '<td class="font-monospace small fw-semibold">' + esc(w.code) + '</td>' +
                '<td class="fw-semibold">' + esc(w.name) + '</td>' +
                '<td class="font-monospace small text-muted le-tabular">' + esc(formatCoord(w.centerLat, w.centerLng)) + '</td>' +
                '<td>' + hubCell + '</td>' +
                '<td class="text-end">' + actionBtn + '</td>' +
            '</tr>';
        }).join('');

        renderPaginationControls('cov-pagination-info', 'cov-pagination', covCurrentPage, covPageSize, filtered.length, 'Phường/Xã');
        refreshIcons();
    }

    function openQuickAssignWardModal(wardCode) {
        const ward = wardMetaByCode.get(wardCode) || currentCoverageWards.find(function (w) { return w.code === wardCode; });
        if (!ward) return;
        const localHubs = allHubs.filter(function (h) { return h.level === 'LOCAL_POST_OFFICE'; });
        if (localHubs.length === 0) {
            showPageAlert('warning', 'Cần tạo ít nhất một Bưu cục địa phương trước khi phân vùng Phường/Xã.');
            return;
        }

        const esc = global.opsCommon.escapeHtml;
        setBoxError('qaw-form-error', '');
        document.getElementById('qaw-ward-code').value = ward.code;
        document.getElementById('qaw-ward-label').textContent = ward.name + ' (' + ward.code + ')';

        const currentHub = ward.assignedHubId ? hubById.get(ward.assignedHubId) : null;
        const infoEl = document.getElementById('qaw-current-info');
        if (infoEl) {
            infoEl.innerHTML = currentHub
                ? 'Hiện đang thuộc: <strong>' + esc(currentHub.name) + ' (' + esc(currentHub.code) + ')</strong>. Chọn Bưu cục địa phương bên dưới nếu muốn chuyển vùng.'
                : 'Phường/Xã này <strong>chưa có Bưu cục phụ trách</strong>. Chọn một Bưu cục địa phương bên dưới để gán.';
        }

        // Only LOCAL_POST_OFFICE hubs can be assigned wards; sort by nearest distance if coordinates exist
        const sortedHubs = localHubs.slice().sort(function (a, b) {
            const distA = haversineKm(ward.centerLat, ward.centerLng, a.lat, a.lng);
            const distB = haversineKm(ward.centerLat, ward.centerLng, b.lat, b.lng);
            if (distA != null && distB != null && Math.abs(distA - distB) > 0.2) {
                return distA - distB;
            }
            return (a.code || '').localeCompare(b.code || '');
        });

        const select = document.getElementById('qaw-hub-id');
        select.innerHTML = '<option value="">-- Chọn Bưu cục địa phương --</option>' +
            sortedHubs.map(function (h) {
                const dist = haversineKm(ward.centerLat, ward.centerLng, h.lat, h.lng);
                const distLabel = dist != null ? ' · cách ~' + dist.toFixed(1) + ' km' : '';
                return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ' · Bưu cục' + distLabel + ')</option>';
            }).join('');

        if (currentHub && currentHub.level === 'LOCAL_POST_OFFICE') {
            select.value = currentHub.id;
        }
        quickAssignWardModalInstance?.show();
    }

    async function handleQuickAssignWardSubmit(e) {
        e.preventDefault();
        setBoxError('qaw-form-error', '');
        const wardCode = document.getElementById('qaw-ward-code').value;
        const hubId = document.getElementById('qaw-hub-id').value;
        if (!wardCode || !hubId) {
            setBoxError('qaw-form-error', 'Vui lòng chọn điểm Hub phụ trách.');
            return;
        }

        const btn = document.getElementById('btn-save-quick-ward');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang lưu...';
        try {
            const res = await global.apiFetch('/api/ops/hubs/' + encodeURIComponent(hubId) + '/wards', {
                method: 'PUT',
                body: { wardCodes: [wardCode] }
            });
            if (!res.ok) {
                setBoxError('qaw-form-error', await extractErrorMessage(res, 'Không thể gán Hub cho Phường/Xã.'));
                return;
            }
            const targetHub = hubById.get(hubId);
            quickAssignWardModalInstance?.hide();
            wardsCacheByProvince.clear();
            await loadHubs();
            if (document.getElementById('cov-province')?.value) {
                await loadCoverageForProvince();
            }
            showPageAlert('success', 'Đã gán Phường/Xã ' + formatWardDisplay(wardCode) + ' cho Hub ' + (targetHub ? targetHub.code : '') + '.');
        } catch (_) {
            setBoxError('qaw-form-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    async function openAssignWardsModal(hubId, preselectWardCode) {
        const hub = hubById.get(hubId);
        if (!hub) return;
        if (hub.level !== 'LOCAL_POST_OFFICE') {
            showPageAlert('warning', 'Hub vùng không phụ trách Phường/Xã trực tiếp. Vui lòng phân vùng cho từng Bưu cục địa phương.');
            return;
        }
        setBoxError('aw-form-error', '');
        document.getElementById('aw-hub-id').value = hub.id;
        document.getElementById('aw-hub-label').textContent = hub.name + ' (' + hub.code + ')';
        document.getElementById('aw-search').value = '';
        const filterStateEl = document.getElementById('aw-filter-state');
        if (filterStateEl) filterStateEl.value = '';

        awSelectedWardCodes = new Set(Array.isArray(hub.assignedWardCodes) ? hub.assignedWardCodes : []);
        if (preselectWardCode) {
            awSelectedWardCodes.add(preselectWardCode);
        }

        renderSelectedWardChips();
        assignWardsModalInstance?.show();

        await fetchProvincesIfNeeded();
        if (provincesLoadError) {
            setBoxError('aw-form-error', provincesLoadError);
            return;
        }
        const provSelect = document.getElementById('aw-province');
        const covProv = document.getElementById('cov-province')?.value;
        if (covProv && !provSelect.value) {
            provSelect.value = covProv;
        }
        if (provSelect.value) {
            document.getElementById('aw-ward-list').innerHTML = '<div class="p-4 text-center text-muted small">Đang tải danh sách Phường/Xã...</div>';
            const res = await fetchWardsByProvince(provSelect.value, false);
            if (!res.ok) {
                awCurrentProvinceWards = [];
                setBoxError('aw-form-error', res.error);
                document.getElementById('aw-ward-list').innerHTML = '<div class="p-4 text-center text-danger small">' + global.opsCommon.escapeHtml(res.error) + '</div>';
                return;
            }
            awCurrentProvinceWards = res.wards;
            renderWardPickerList();
        } else {
            awCurrentProvinceWards = [];
            document.getElementById('aw-ward-list').innerHTML =
                '<div class="p-4 text-center text-muted small">Chọn Tỉnh/Thành phố để hiển thị danh sách Phường/Xã.</div>';
            const countEl = document.getElementById('aw-list-count-label');
            if (countEl) countEl.textContent = 'Danh sách Phường / Xã';
        }
    }

    function renderWardPickerList() {
        const listEl = document.getElementById('aw-ward-list');
        const countEl = document.getElementById('aw-list-count-label');
        const esc = global.opsCommon.escapeHtml;
        const hubId = document.getElementById('aw-hub-id').value;
        const q = (document.getElementById('aw-search')?.value || '').trim().toLowerCase();
        const stateFilter = document.getElementById('aw-filter-state')?.value || '';

        const visible = awCurrentProvinceWards.filter(function (w) {
            if (stateFilter === 'UNASSIGNED' && w.assignedHubId) return false;
            if (stateFilter === 'CURRENT' && w.assignedHubId !== hubId) return false;
            if (stateFilter === 'OTHER' && (!w.assignedHubId || w.assignedHubId === hubId)) return false;
            if (!q) return true;
            return (w.code + ' ' + w.name).toLowerCase().includes(q);
        });

        if (countEl) {
            countEl.textContent = 'Danh sách Phường / Xã (' + visible.length + '/' + awCurrentProvinceWards.length + ')';
        }

        if (visible.length === 0) {
            listEl.innerHTML = '<div class="p-4 text-center text-muted small">Không có Phường/Xã nào khớp điều kiện lọc.</div>';
            return;
        }

        listEl.innerHTML = visible.map(function (w) {
            const checked = awSelectedWardCodes.has(w.code) ? ' checked' : '';
            const otherHub = w.assignedHubId && w.assignedHubId !== hubId ? hubById.get(w.assignedHubId) : null;
            const isTakenByOther = Boolean(w.assignedHubId && w.assignedHubId !== hubId);
            const otherLabel = otherHub ? (otherHub.code + ' — ' + otherHub.name) : 'bưu cục khác';
            const otherTag = isTakenByOther
                ? '<span class="le-badge le-badge-warning" style="font-size:10px;" title="Phường đã có bưu cục quản lý (' + esc(otherLabel) + ')">Đã thuộc ' + esc(otherHub ? otherHub.code : 'Hub khác') + '</span>'
                : (!w.assignedHubId ? '<span class="le-badge le-badge-neutral" style="font-size:10px;">Chưa gán</span>' : '');

            return '<label class="le-ward-picker-item' + (isTakenByOther ? ' opacity-75' : '') + '"' +
                (isTakenByOther ? ' data-taken-ward="' + esc(w.name) + '" data-taken-hub="' + esc(otherLabel) + '"' : '') + '>' +
                '<span class="d-flex align-items-center gap-2">' +
                    '<input type="checkbox" class="form-check-input mt-0 aw-ward-cb" value="' + esc(w.code) + '"' + checked +
                    (isTakenByOther ? ' disabled' : '') + '>' +
                    '<span><span class="fw-semibold">' + esc(w.name) + '</span> <span class="font-monospace small text-muted">(' + esc(w.code) + ')</span></span>' +
                '</span>' +
                otherTag +
            '</label>';
        }).join('');
    }

    function renderSelectedWardChips() {
        const countEl = document.getElementById('aw-selected-count');
        const chipsEl = document.getElementById('aw-selected-chips');
        const esc = global.opsCommon.escapeHtml;
        const codes = Array.from(awSelectedWardCodes).sort();

        countEl.textContent = String(codes.length);
        if (codes.length === 0) {
            chipsEl.innerHTML = '<span class="small text-muted">Chưa chọn Phường/Xã nào.</span>';
            return;
        }
        chipsEl.innerHTML = codes.map(function (c) {
            return '<span class="badge text-bg-light border d-inline-flex align-items-center gap-1" title="' + esc(c) + '">' +
                esc(formatWardDisplay(c)) +
                '<button type="button" class="btn-close" style="width:8px;height:8px;font-size:8px;" data-remove-ward="' + esc(c) + '" aria-label="Bỏ ' + esc(c) + '"></button>' +
            '</span>';
        }).join('');
    }

    async function handleSaveAssignedWards(e) {
        e.preventDefault();
        setBoxError('aw-form-error', '');
        const hubId = document.getElementById('aw-hub-id').value;
        const hub = hubById.get(hubId);
        if (!hub) return;

        const codes = Array.from(awSelectedWardCodes);
        const btn = document.getElementById('btn-save-wards');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Đang lưu...';

        try {
            // Use PUT /api/ops/hubs/{id} so both additions AND removals of wards are synced cleanly
            const payload = {
                code: hub.code,
                name: hub.name,
                level: hub.level,
                parentHubId: hub.parentHubId || null,
                addressId: hub.addressId || null,
                lat: hub.lat,
                lng: hub.lng,
                assignedWardCodes: codes
            };
            const res = await global.apiFetch('/api/ops/hubs/' + encodeURIComponent(hubId), {
                method: 'PUT',
                body: payload
            });
            if (!res.ok) {
                const msg = await extractErrorMessage(res, 'Không thể cập nhật phân vùng Phường/Xã.');
                setBoxError('aw-form-error', msg);
                return;
            }
            assignWardsModalInstance?.hide();
            wardsCacheByProvince.clear();
            await loadHubs();
            if (document.getElementById('cov-province')?.value) {
                await loadCoverageForProvince();
            }
            if (selectedDrawerHubId === hubId) {
                openDetailDrawer(hubId);
            }
            showPageAlert('success', 'Đã cập nhật ' + codes.length + ' Phường/Xã phụ trách cho Hub ' + hub.code + '.');
        } catch (_) {
            setBoxError('aw-form-error', 'Lỗi kết nối máy chủ.');
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    function exportHubsCsv() {
        const rows = getFilteredHubs();
        if (rows.length === 0) {
            showPageAlert('warning', 'Không có điểm Hub nào phù hợp bộ lọc để xuất CSV.');
            return;
        }
        const header = ['Mã Hub', 'Tên Hub', 'Cấp Hub', 'Mã Hub cấp trên', 'Vĩ độ', 'Kinh độ', 'Số Phường/Xã phụ trách', 'Danh sách mã Phường/Xã'];
        const csvLines = [header.join(',')];

        rows.forEach(function (h) {
            const parent = h.parentHubId ? hubById.get(h.parentHubId) : null;
            const wards = h.level === 'LOCAL_POST_OFFICE' && Array.isArray(h.assignedWardCodes) ? h.assignedWardCodes : [];
            const levelLabel = (LEVEL_META[h.level] && LEVEL_META[h.level].label) || h.level || '';
            const wardNamesText = h.level === 'REGIONAL_HUB'
                ? 'Không áp dụng (Hub vùng)'
                : wards.map(function (c) { return formatWardDisplay(c); }).join('; ');
            const cols = [
                h.code || '',
                h.name || '',
                levelLabel,
                parent ? parent.code : '',
                h.lat != null ? h.lat : '',
                h.lng != null ? h.lng : '',
                wards.length,
                wardNamesText
            ].map(function (v) {
                return '"' + String(v).replace(/"/g, '""') + '"';
            });
            csvLines.push(cols.join(','));
        });

        const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-mang-luoi-hub.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showPageAlert('success', 'Đã xuất ' + rows.length + ' điểm Hub ra tệp CSV.');
    }

    function setRefreshLoading(loading) {
        const btn = document.getElementById('btn-refresh-hubs');
        const icon = document.getElementById('icon-refresh-hubs');
        if (btn) btn.disabled = loading;
        if (icon) icon.classList.toggle('le-spin', loading);
    }

    async function loadHubs() {
        setRefreshLoading(true);
        hubsLoadFailed = false;
        try {
            const res = await global.apiFetch('/api/ops/hubs');
            if (!res.ok) {
                hubsLoadFailed = true;
                showPageAlert('danger', await extractErrorMessage(res, 'Không thể tải danh sách Hub.'));
                renderDirectoryTable();
                renderHierarchyTree();
                return;
            }
            const data = await res.json();
            allHubs = Array.isArray(data) ? data : [];
            allHubs.forEach(function (h) {
                if (!Array.isArray(h.assignedWards)) return;
                h.assignedWards.forEach(function (w) {
                    if (!w || !w.code) return;
                    const prev = wardMetaByCode.get(w.code) || {};
                    wardMetaByCode.set(w.code, Object.assign({}, prev, w));
                });
            });
            hubById = new Map(allHubs.map(function (h) { return [h.id, h]; }));

            updateStats();
            populateParentFilterSelect();
            renderDirectoryTable();
            renderHierarchyTree();

            const mapPanel = document.getElementById('panel-map');
            if (mapPanel && !mapPanel.classList.contains('d-none')) {
                renderNetworkMap();
            }
        } catch (_) {
            hubsLoadFailed = true;
            showPageAlert('danger', 'Không thể kết nối máy chủ để tải dữ liệu Hub.');
            renderDirectoryTable();
            renderHierarchyTree();
        } finally {
            setRefreshLoading(false);
        }
    }

    function resetHubFilters() {
        document.getElementById('filter-hub-search').value = '';
        document.getElementById('filter-hub-level').value = '';
        document.getElementById('filter-hub-parent').value = '';
        document.getElementById('filter-hub-ward-state').value = '';
        activeKpiFilter = 'ALL';
        syncKpiCardActiveState();
        hubCurrentPage = 0;
        renderDirectoryTable();
    }

    function applyKpiFilter(filterKey) {
        activeKpiFilter = filterKey;
        syncKpiCardActiveState();

        const levelEl = document.getElementById('filter-hub-level');
        const parentEl = document.getElementById('filter-hub-parent');
        const wardStateEl = document.getElementById('filter-hub-ward-state');

        if (filterKey === 'ALL') {
            if (levelEl) levelEl.value = '';
            if (parentEl) parentEl.value = '';
            if (wardStateEl) wardStateEl.value = '';
            switchTab('panel-directory');
            hubCurrentPage = 0;
            renderDirectoryTable();
        } else if (filterKey === 'REGIONAL_HUB' || filterKey === 'LOCAL_POST_OFFICE') {
            if (levelEl) levelEl.value = filterKey;
            if (parentEl) parentEl.value = '';
            if (wardStateEl) wardStateEl.value = '';
            switchTab('panel-directory');
            hubCurrentPage = 0;
            renderDirectoryTable();
        } else if (filterKey === 'COVERAGE') {
            const hasUnassigned = allHubs.some(function (h) {
                return h.level === 'LOCAL_POST_OFFICE' && (!Array.isArray(h.assignedWardCodes) || h.assignedWardCodes.length === 0);
            });
            if (hasUnassigned) {
                if (levelEl) levelEl.value = 'LOCAL_POST_OFFICE';
                if (parentEl) parentEl.value = '';
                if (wardStateEl) wardStateEl.value = 'UNASSIGNED';
                switchTab('panel-directory');
                hubCurrentPage = 0;
                renderDirectoryTable();
            } else {
                switchTab('panel-coverage');
            }
        }
    }

    function bindEvents() {
        document.querySelectorAll('[data-hub-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchTab(btn.getAttribute('data-hub-tab'));
            });
        });

        document.querySelectorAll('[data-kpi-filter]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                applyKpiFilter(btn.getAttribute('data-kpi-filter'));
            });
        });

        document.getElementById('btn-refresh-hubs')?.addEventListener('click', function () {
            hidePageAlert();
            wardsCacheByProvince.clear();
            loadHubs();
            if (document.getElementById('cov-province')?.value) {
                loadCoverageForProvince();
            }
        });
        document.getElementById('btn-export-hubs-csv')?.addEventListener('click', exportHubsCsv);
        document.getElementById('btn-open-create-hub')?.addEventListener('click', openCreateHubModal);

        let searchTimer = null;
        document.getElementById('filter-hub-search')?.addEventListener('input', function () {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () {
                hubCurrentPage = 0;
                renderDirectoryTable();
            }, 200);
        });
        ['filter-hub-level', 'filter-hub-parent', 'filter-hub-ward-state'].forEach(function (id) {
            document.getElementById(id)?.addEventListener('change', function () {
                activeKpiFilter = '';
                syncKpiCardActiveState();
                hubCurrentPage = 0;
                renderDirectoryTable();
            });
        });
        document.getElementById('btn-reset-hub-filters')?.addEventListener('click', resetHubFilters);
        document.getElementById('hubs-page-size')?.addEventListener('change', function (e) {
            hubPageSize = Number(e.target.value) || 20;
            hubCurrentPage = 0;
            renderDirectoryTable();
        });
        document.getElementById('hubs-pagination')?.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-page]');
            if (!btn || btn.closest('.disabled') || btn.closest('.active')) return;
            const p = Number(btn.getAttribute('data-page'));
            if (!isNaN(p) && p >= 0) {
                hubCurrentPage = p;
                renderDirectoryTable();
            }
        });

        // Hub form events
        document.getElementById('hf-level')?.addEventListener('change', function () {
            populateFormParentSelect(document.getElementById('hf-id').value || null);
            const coords = parseHubFormCoords();
            if (hubPickerMapCtrl && coords) renderPickerPin(coords.lat, coords.lng);
        });
        document.getElementById('hf-code')?.addEventListener('input', function () {
            const coords = parseHubFormCoords();
            if (hubPickerMapCtrl && coords) renderPickerPin(coords.lat, coords.lng);
        });
        document.getElementById('hf-coord-province')?.addEventListener('change', async function (e) {
            const code = e.target.value;
            const wardEl = document.getElementById('hf-coord-ward');
            if (!wardEl) return;
            if (!code) {
                wardEl.innerHTML = '<option value="">-- Chọn Tỉnh trước --</option>';
                wardEl.disabled = true;
                return;
            }
            wardEl.disabled = true;
            wardEl.innerHTML = '<option value="">Đang tải Phường/Xã...</option>';
            const res = await fetchWardsByProvince(code, false);
            if (!res.ok) {
                wardEl.innerHTML = '<option value="">Không tải được Phường/Xã</option>';
                return;
            }
            const esc = global.opsCommon.escapeHtml;
            wardEl.innerHTML = '<option value="">-- Chọn Phường/Xã để điền tọa độ --</option>' +
                res.wards.map(function (w) {
                    const hasCoord = w.centerLat != null && w.centerLng != null;
                    return '<option value="' + esc(w.code) + '"' + (hasCoord ? '' : ' disabled') + '>' +
                        esc(w.name) + (hasCoord ? '' : ' (chưa có tọa độ)') + '</option>';
                }).join('');
            wardEl.disabled = false;
        });
        document.getElementById('hf-coord-ward')?.addEventListener('change', function (e) {
            const code = e.target.value;
            if (!code) return;
            const w = wardMetaByCode.get(code);
            if (w && w.centerLat != null && w.centerLng != null) {
                applyPickedCoords(Number(w.centerLat), Number(w.centerLng), { pan: true, zoom: 14 });
            }
        });
        document.querySelectorAll('[data-preset-coord]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const parts = btn.getAttribute('data-preset-coord').split(',');
                applyPickedCoords(Number(parts[0]), Number(parts[1]), { pan: true, zoom: 13 });
            });
        });
        let hfCoordTimer = null;
        ['hf-lat', 'hf-lng'].forEach(function (id) {
            document.getElementById(id)?.addEventListener('input', function () {
                clearTimeout(hfCoordTimer);
                hfCoordTimer = setTimeout(function () {
                    const coords = parseHubFormCoords();
                    updatePickerReadout(coords);
                    if (hubPickerMapCtrl && coords) {
                        renderPickerPin(coords.lat, coords.lng);
                        if (typeof hubPickerMapCtrl.setView === 'function') {
                            const curZoom = typeof hubPickerMapCtrl.getZoom === 'function' ? hubPickerMapCtrl.getZoom() : 13;
                            hubPickerMapCtrl.setView(coords.lat, coords.lng, Math.max(curZoom || 13, 13));
                        }
                    }
                }, 250);
            });
        });
        document.getElementById('btn-toggle-hf-map')?.addEventListener('click', function () {
            if (hubPickerOpen) closeHubPickerMap(false);
            else openHubPickerMap();
        });
        document.getElementById('btn-hf-map-locate')?.addEventListener('click', function () {
            setBoxError('hub-form-error', '');
            if (!navigator.geolocation) {
                setBoxError('hub-form-error', 'Trình duyệt không hỗ trợ lấy vị trí hiện tại.');
                return;
            }
            const locBtn = document.getElementById('btn-hf-map-locate');
            if (locBtn) locBtn.disabled = true;
            navigator.geolocation.getCurrentPosition(
                function (pos) {
                    if (locBtn) locBtn.disabled = false;
                    applyPickedCoords(pos.coords.latitude, pos.coords.longitude, { pan: true, zoom: 16 });
                },
                function () {
                    if (locBtn) locBtn.disabled = false;
                    setBoxError('hub-form-error', 'Không thể lấy vị trí hiện tại. Vui lòng nhấp trực tiếp lên bản đồ hoặc cấp quyền vị trí.');
                },
                { enableHighAccuracy: true, timeout: 8000 }
            );
        });
        document.getElementById('hub-form')?.addEventListener('submit', handleSaveHub);
        document.getElementById('btn-confirm-delete-hub')?.addEventListener('click', handleConfirmDeleteHub);

        // Coverage tab events
        document.getElementById('cov-province')?.addEventListener('change', loadCoverageForProvince);
        let covTimer = null;
        document.getElementById('cov-search')?.addEventListener('input', function () {
            clearTimeout(covTimer);
            covTimer = setTimeout(function () {
                covCurrentPage = 0;
                renderCoverageTable();
            }, 200);
        });
        document.getElementById('cov-filter-assigned')?.addEventListener('change', function () {
            covCurrentPage = 0;
            renderCoverageTable();
        });
        document.getElementById('btn-reset-cov-filters')?.addEventListener('click', function () {
            document.getElementById('cov-search').value = '';
            document.getElementById('cov-filter-assigned').value = '';
            covCurrentPage = 0;
            renderCoverageTable();
        });
        document.getElementById('cov-page-size')?.addEventListener('change', function (e) {
            covPageSize = Number(e.target.value) || 20;
            covCurrentPage = 0;
            renderCoverageTable();
        });
        document.getElementById('cov-pagination')?.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-page]');
            if (!btn || btn.closest('.disabled') || btn.closest('.active')) return;
            const p = Number(btn.getAttribute('data-page'));
            if (!isNaN(p) && p >= 0) {
                covCurrentPage = p;
                renderCoverageTable();
            }
        });

        // Hierarchy tab events
        let hierarchyTimer = null;
        document.getElementById('hierarchy-search')?.addEventListener('input', function () {
            clearTimeout(hierarchyTimer);
            hierarchyTimer = setTimeout(renderHierarchyTree, 180);
        });
        document.getElementById('btn-hierarchy-expand-all')?.addEventListener('click', function () {
            hierarchyCollapsedIds.clear();
            renderHierarchyTree();
        });
        document.getElementById('btn-hierarchy-collapse-all')?.addEventListener('click', function () {
            allHubs.forEach(function (h) {
                if (h.level === 'REGIONAL_HUB' || !h.parentHubId) {
                    hierarchyCollapsedIds.add(h.id);
                }
            });
            renderHierarchyTree();
        });

        // Map tab events
        document.getElementById('map-level-filter')?.addEventListener('change', function () {
            activeMapClusterId = null;
            renderNetworkMap();
        });
        document.getElementById('btn-fit-hub-map')?.addEventListener('click', function () {
            if (!networkMap) {
                renderNetworkMap();
                return;
            }
            selectMapCluster(null, true);
        });
        document.getElementById('btn-map-show-all')?.addEventListener('click', function () {
            selectMapCluster(null, true);
        });
        document.getElementById('hub-map-rail-list')?.addEventListener('click', function (e) {
            if (e.target.closest('[data-action]')) return;
            const clusterBtn = e.target.closest('[data-map-cluster]');
            if (clusterBtn && !clusterBtn.disabled) {
                const cid = clusterBtn.getAttribute('data-map-cluster');
                selectMapCluster(activeMapClusterId === cid ? null : cid, true);
                return;
            }
            const focusBtn = e.target.closest('[data-map-focus-hub]');
            if (focusBtn && networkMap) {
                const hid = focusBtn.getAttribute('data-map-focus-hub');
                const parentCluster = focusBtn.getAttribute('data-parent-cluster');
                if (parentCluster) {
                    selectMapCluster(parentCluster, false);
                }
                networkMap.focusMarker(hid, 12);
                updateMapZoomBadge(typeof networkMap.getZoom === 'function' ? networkMap.getZoom() : 12);
            }
        });

        // Assign wards modal events
        document.getElementById('aw-province')?.addEventListener('change', async function (e) {
            setBoxError('aw-form-error', '');
            const code = e.target.value;
            if (!code) {
                awCurrentProvinceWards = [];
                document.getElementById('aw-ward-list').innerHTML =
                    '<div class="p-4 text-center text-muted small">Chọn Tỉnh/Thành phố để hiển thị danh sách Phường/Xã.</div>';
                document.getElementById('aw-list-count-label').textContent = 'Danh sách Phường / Xã';
                return;
            }
            document.getElementById('aw-ward-list').innerHTML = '<div class="p-4 text-center text-muted small">Đang tải...</div>';
            const res = await fetchWardsByProvince(code, false);
            if (!res.ok) {
                awCurrentProvinceWards = [];
                setBoxError('aw-form-error', res.error);
                document.getElementById('aw-ward-list').innerHTML = '<div class="p-4 text-center text-danger small">' + global.opsCommon.escapeHtml(res.error) + '</div>';
                return;
            }
            awCurrentProvinceWards = res.wards;
            renderWardPickerList();
        });
        document.getElementById('aw-search')?.addEventListener('input', renderWardPickerList);
        document.getElementById('aw-filter-state')?.addEventListener('change', renderWardPickerList);
        document.getElementById('aw-ward-list')?.addEventListener('click', function (e) {
            const takenItem = e.target.closest('[data-taken-ward]');
            if (!takenItem) return;
            e.preventDefault();
            const wardName = takenItem.getAttribute('data-taken-ward') || 'Phường/Xã này';
            const hubLabel = takenItem.getAttribute('data-taken-hub') || 'bưu cục khác';
            const msg = wardName + ' đã có bưu cục quản lý (' + hubLabel + '). Vui lòng gỡ khỏi bưu cục hiện tại trước khi phân lại.';
            setBoxError('aw-form-error', msg);
            showPageAlert('warning', msg);
        });
        document.getElementById('aw-ward-list')?.addEventListener('change', function (e) {
            if (!e.target.classList.contains('aw-ward-cb') || e.target.disabled) return;
            setBoxError('aw-form-error', '');
            if (e.target.checked) awSelectedWardCodes.add(e.target.value);
            else awSelectedWardCodes.delete(e.target.value);
            renderSelectedWardChips();
        });
        document.getElementById('btn-aw-select-visible')?.addEventListener('click', function () {
            document.querySelectorAll('#aw-ward-list .aw-ward-cb:not(:disabled)').forEach(function (cb) {
                cb.checked = true;
                awSelectedWardCodes.add(cb.value);
            });
            renderSelectedWardChips();
        });
        document.getElementById('btn-aw-clear-visible')?.addEventListener('click', function () {
            document.querySelectorAll('#aw-ward-list .aw-ward-cb:not(:disabled)').forEach(function (cb) {
                cb.checked = false;
                awSelectedWardCodes.delete(cb.value);
            });
            renderSelectedWardChips();
        });
        document.getElementById('btn-aw-clear-all')?.addEventListener('click', function () {
            awSelectedWardCodes.clear();
            renderWardPickerList();
            renderSelectedWardChips();
        });
        document.getElementById('aw-selected-chips')?.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-remove-ward]');
            if (!btn) return;
            awSelectedWardCodes.delete(btn.getAttribute('data-remove-ward'));
            renderWardPickerList();
            renderSelectedWardChips();
        });
        document.getElementById('assign-wards-form')?.addEventListener('submit', handleSaveAssignedWards);
        document.getElementById('quick-assign-ward-form')?.addEventListener('submit', handleQuickAssignWardSubmit);

        // Drawer action buttons
        document.getElementById('drawer-btn-copy-code')?.addEventListener('click', function () {
            const hub = selectedDrawerHubId ? hubById.get(selectedDrawerHubId) : null;
            if (hub) copyHubCode(hub.code, this);
        });
        document.getElementById('drawer-btn-edit')?.addEventListener('click', function () {
            if (selectedDrawerHubId) openEditHubModal(selectedDrawerHubId);
        });
        document.getElementById('drawer-btn-assign-wards')?.addEventListener('click', function () {
            if (selectedDrawerHubId) openAssignWardsModal(selectedDrawerHubId);
        });
        document.getElementById('drawer-btn-delete')?.addEventListener('click', function () {
            if (selectedDrawerHubId) openDeleteHubModal(selectedDrawerHubId);
        });

        // Delegated actions across directory, coverage, hierarchy, map popup, and drawer
        document.addEventListener('click', function (e) {
            const btn = e.target.closest('[data-action]');
            if (btn) {
                const action = btn.getAttribute('data-action');
                const id = btn.getAttribute('data-id');
                if (action === 'detail' && id) {
                    openDetailDrawer(id);
                } else if (action === 'edit' && id) {
                    openEditHubModal(id);
                } else if (action === 'wards' && id) {
                    openAssignWardsModal(id);
                } else if (action === 'delete' && id) {
                    openDeleteHubModal(id);
                } else if (action === 'copy-code') {
                    const code = btn.getAttribute('data-code');
                    const inlineBtn = btn.classList.contains('le-copy-inline-btn') ? btn : null;
                    copyHubCode(code, inlineBtn);
                } else if (action === 'empty-create-hub') {
                    openCreateHubModal();
                } else if (action === 'reset-hub-filters') {
                    resetHubFilters();
                } else if (action === 'reset-cov-filters') {
                    document.getElementById('cov-search').value = '';
                    document.getElementById('cov-filter-assigned').value = '';
                    covCurrentPage = 0;
                    renderCoverageTable();
                } else if (action === 'retry-hubs') {
                    hidePageAlert();
                    loadHubs();
                } else if (action === 'retry-coverage') {
                    loadCoverageForProvince();
                } else if (action === 'toggle-tree-node' && id) {
                    if (hierarchyCollapsedIds.has(id)) hierarchyCollapsedIds.delete(id);
                    else hierarchyCollapsedIds.add(id);
                    renderHierarchyTree();
                } else if (action === 'quick-assign-ward') {
                    const wardCode = btn.getAttribute('data-ward');
                    if (wardCode) openQuickAssignWardModal(wardCode);
                }
                return;
            }

            const row = e.target.closest('tr[data-row-hub-id]');
            if (row && !e.target.closest('button, a, input, select, .dropdown-menu')) {
                openDetailDrawer(row.getAttribute('data-row-hub-id'));
            }
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        const mainEl = document.getElementById('main-content');
        isAdmin = mainEl?.getAttribute('data-is-admin') === 'true';

        if (global.bootstrap) {
            const m1 = document.getElementById('hubFormModal');
            const m2 = document.getElementById('assignWardsModal');
            const m3 = document.getElementById('quickAssignWardModal');
            const m4 = document.getElementById('deleteHubModal');
            const d1 = document.getElementById('hubDetailDrawer');
            if (m1) {
                hubFormModalInstance = new global.bootstrap.Modal(m1);
                m1.addEventListener('hidden.bs.modal', function () {
                    closeHubPickerMap(true);
                });
            }
            if (m2) assignWardsModalInstance = new global.bootstrap.Modal(m2);
            if (m3) quickAssignWardModalInstance = new global.bootstrap.Modal(m3);
            if (m4) deleteHubModalInstance = new global.bootstrap.Modal(m4);
            if (d1) {
                detailDrawerInstance = new global.bootstrap.Offcanvas(d1);
                d1.addEventListener('shown.bs.offcanvas', function () {
                    if (drawerPinMapCtrl && typeof drawerPinMapCtrl.resize === 'function') {
                        drawerPinMapCtrl.resize();
                    }
                });
            }
        }

        syncKpiCardActiveState();
        bindEvents();
        loadHubs();
        if (!isAdmin) {
            switchTab('panel-linehaul');
        }
    });
})(window);

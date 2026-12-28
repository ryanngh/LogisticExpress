(function (global) {
    'use strict';

    const state = {
        shippers: [],
        hubs: [],
        hubMap: {},
        shipments: [],
        assignedCountByShipper: {},
        canManage: false,
        isHubScoped: false,
        staffHubId: '',
        activeTab: 'panel-drivers'
    };

    let profileModalInstance = null;
    let assignModalInstance = null;

    function showAlert(type, message) {
        global.opsCommon.showToast(message, type);
    }

    function setInlineError(id, msg) {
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
            if (data && data.error) return data.error;
        } catch (_) { /* ignore */ }
        return fallback;
    }

    async function safeJsonWithStatus(url) {
        try {
            const res = await global.apiFetch(url, { method: 'GET' });
            if (!res) return { ok: false, status: 0, data: null };
            if (!res.ok) return { ok: false, status: res.status, data: null };
            return { ok: true, status: res.status, data: await res.json() };
        } catch (_) {
            return { ok: false, status: 0, data: null };
        }
    }

    function formatKg(gram) {
        if (!gram || isNaN(Number(gram))) return '—';
        const kg = Number(gram) / 1000;
        return (Number.isInteger(kg) ? kg.toLocaleString('vi-VN') : kg.toFixed(1).replace('.', ',')) + ' kg';
    }

    function populateHubSelects() {
        const esc = global.opsCommon.escapeHtml;
        const visibleHubs = state.isHubScoped
            ? state.hubs.filter(function (h) { return h.id === state.staffHubId; })
            : state.hubs;
        const options = visibleHubs.map(function (h) {
            return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(h.code) + ')</option>';
        }).join('');

        const defaultLabels = {
            'fleet-hub-filter': 'Tất cả Hub phụ trách',
            'dispatch-hub-filter': 'Tất cả Hub gốc',
            'vrptw-hub-filter': '-- Chọn bưu cục phát hàng --'
        };

        ['fleet-hub-filter', 'dispatch-hub-filter', 'vrptw-hub-filter'].forEach(function (id) {
            const sel = document.getElementById(id);
            if (!sel) return;
            if (state.isHubScoped) {
                sel.innerHTML = options || '<option value="' + esc(state.staffHubId) + '">Bưu cục trực thuộc</option>';
                sel.value = state.staffHubId;
                sel.disabled = true;
                return;
            }
            const prev = sel.value;
            sel.innerHTML = '<option value="">' + (defaultLabels[id] || '-- Chọn Hub --') + '</option>' + options;
            sel.disabled = false;
            if (prev) {
                sel.value = prev;
            }
        });

        const modalHubSel = document.getElementById('fp-hub-id');
        if (modalHubSel) {
            if (state.isHubScoped) {
                modalHubSel.innerHTML = options || '<option value="' + esc(state.staffHubId) + '">Bưu cục trực thuộc</option>';
                modalHubSel.value = state.staffHubId;
                modalHubSel.disabled = true;
            } else {
                modalHubSel.innerHTML = '<option value="">-- Chọn Hub phụ trách --</option>' + options;
                modalHubSel.disabled = false;
            }
        }
    }

    function shipperHubId(s) {
        return (s && (s.hubId || (s.staffProfile && s.staffProfile.hubId))) || null;
    }

    function isShipperActive(s) {
        return s != null && (s.status == null || s.status === 'ACTIVE');
    }

    function computeKpis() {
        const c = global.opsCommon;
        const totalShippers = state.shippers.length;
        const activeShippers = state.shippers.filter(isShipperActive).length;
        const configured = state.shippers.filter(function (s) {
            return shipperHubId(s) && s.staffProfile && s.staffProfile.employeeCode;
        }).length;

        let totalCapGram = 0;
        let totalMaxOrders = 0;
        let vehiclesWithCap = 0;

        state.shippers.forEach(function (s) {
            const p = s.staffProfile;
            if (!p) return;
            if (p.maxCapacityGram && p.maxCapacityGram > 0) {
                totalCapGram += Number(p.maxCapacityGram);
                vehiclesWithCap++;
            }
            if (p.maxOrdersPerShift && p.maxOrdersPerShift > 0) {
                totalMaxOrders += Number(p.maxOrdersPerShift);
            }
        });

        const unassignedCount = state.shipments.filter(function (sh) {
            if (sh.currentStatus !== 'CREATED') return false;
            return !state.isHubScoped || sh.originHubId === state.staffHubId;
        }).length;
        const assignedPickupCount = state.shipments.filter(function (sh) {
            if (sh.currentStatus !== 'PICKUP_ASSIGNED') return false;
            return !state.isHubScoped || sh.originHubId === state.staffHubId;
        }).length;

        const avgKg = vehiclesWithCap > 0 ? Math.round((totalCapGram / vehiclesWithCap) / 1000) : 0;

        c.setText('fleet-kpi-shippers', activeShippers + ' / ' + totalShippers);
        c.setText('fleet-kpi-shippers-sub', 'Đã cấu hình xe: ' + configured + ' Shipper');
        c.setText('fleet-kpi-capacity', formatKg(totalCapGram));
        c.setText('fleet-kpi-capacity-sub', 'Trung bình ' + c.formatNumber(avgKg) + ' kg/xe');
        c.setText('fleet-kpi-max-orders', c.formatNumber(totalMaxOrders) + ' đơn');
        c.setText('fleet-kpi-load-sub', 'Đang gán lấy hàng: ' + c.formatNumber(assignedPickupCount) + ' đơn');
        c.setText('fleet-kpi-unassigned', c.formatNumber(unassignedCount));

        c.setText('tab-driver-count', String(totalShippers));
        c.setText('tab-dispatch-count', String(unassignedCount));
        c.setText('tab-hub-cap-count', String(state.hubs.length));
    }

    function getFilteredShippers() {
        const q = (document.getElementById('fleet-search')?.value || '').trim().toLowerCase();
        const hubId = document.getElementById('fleet-hub-filter')?.value || '';
        const cfg = document.getElementById('fleet-config-filter')?.value || '';

        return state.shippers.filter(function (s) {
            const p = s.staffProfile;
            const sHub = shipperHubId(s);
            if (hubId && sHub !== hubId) return false;
            if (cfg === 'CONFIGURED' && (!p || !sHub || !p.vehiclePlate)) return false;
            if (cfg === 'UNCONFIGURED' && p && sHub && p.vehiclePlate) return false;
            if (cfg === 'ACTIVE' && !isShipperActive(s)) return false;
            if (cfg === 'INACTIVE' && isShipperActive(s)) return false;

            if (q) {
                const hay = [
                    s.fullName, s.username, s.phone, s.email,
                    p && p.employeeCode, p && p.vehiclePlate
                ].filter(Boolean).join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderDriversTable() {
        const tbody = document.getElementById('fleet-table-body');
        const countLabel = document.getElementById('fleet-count-label');
        if (!tbody) return;

        const rows = getFilteredShippers();
        if (countLabel) {
            countLabel.textContent = 'Hiển thị ' + rows.length + ' / ' + state.shippers.length + ' Shipper';
        }

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-5 text-muted">' +
                'Không tìm thấy Shipper phù hợp bộ lọc hiện tại.' +
                '</td></tr>';
            return;
        }

        const esc = global.opsCommon.escapeHtml;
        tbody.innerHTML = rows.map(function (s) {
            const p = s.staffProfile || {};
            const sHub = shipperHubId(s);
            const hub = sHub ? state.hubMap[sHub] : null;
            const load = state.assignedCountByShipper[s.id] || 0;
            const maxOrders = p.maxOrdersPerShift || 0;
            const pct = maxOrders > 0 ? Math.min(100, Math.round((load / maxOrders) * 100)) : 0;
            const initials = (s.fullName || s.username || 'SH').trim().substring(0, 2).toUpperCase();

            const statusBadge = isShipperActive(s)
                ? '<span class="le-badge le-badge-success">Hoạt động</span>'
                : '<span class="le-badge le-badge-danger">' + esc(s.status || 'LOCKED') + '</span>';

            const hubCell = hub
                ? '<div class="fw-semibold" style="font-size:13px;">' + esc(hub.name) + '</div>' +
                  '<div class="small text-muted font-monospace">' + esc(hub.code) + '</div>'
                : '<span class="le-badge le-badge-warning">Chưa gán Hub</span>';

            const plateCell = (p.employeeCode || p.vehiclePlate)
                ? '<div class="fw-semibold font-monospace" style="font-size:12px;">' + esc(p.employeeCode || '—') + '</div>' +
                  '<div class="small text-muted">' + (p.vehiclePlate ? '<span class="le-pill le-pill-neutral font-monospace">' + esc(p.vehiclePlate) + '</span>' : 'Chưa cập nhật biển số') + '</div>'
                : '<span class="text-muted small">Chưa cấu hình</span>';

            const loadBarColor = pct >= 90 ? 'background:var(--le-primary);' : (pct >= 60 ? 'background:var(--le-warning);' : '');
            const loadCell = maxOrders > 0
                ? '<div class="d-flex justify-content-between small mb-1">' +
                    '<span class="le-tabular fw-semibold">' + load + ' / ' + maxOrders + ' đơn</span>' +
                    '<span class="le-tabular text-muted">' + pct + '%</span>' +
                  '</div>' +
                  '<div class="le-progress" style="height:7px;">' +
                    '<div class="le-progress-bar" style="width:' + pct + '%;' + loadBarColor + '"></div>' +
                  '</div>'
                : '<span class="small text-muted">Đang gán: ' + load + ' đơn (Chưa đặt định mức)</span>';

            const actionBtn = state.canManage
                ? '<button type="button" class="le-btn le-btn-tertiary" style="min-height:32px;padding:4px 10px;font-size:12px;" data-edit-fleet="' + esc(s.id) + '">' +
                    'Cấu hình xe' +
                  '</button>'
                : '<span class="text-muted small">Chỉ xem</span>';

            return '<tr>' +
                '<td>' +
                    '<div class="d-flex align-items-center gap-2">' +
                        '<span class="le-ops-avatar" style="width:32px;height:32px;font-size:11px;">' + esc(initials) + '</span>' +
                        '<div class="min-w-0">' +
                            '<div class="fw-semibold text-truncate">' + esc(s.fullName || s.username) + '</div>' +
                            '<div class="small text-muted le-tabular">' + esc(s.phone || s.email || '—') + '</div>' +
                        '</div>' +
                    '</div>' +
                '</td>' +
                '<td>' + plateCell + '</td>' +
                '<td>' + hubCell + '</td>' +
                '<td class="text-end le-tabular fw-semibold">' + formatKg(p.maxCapacityGram) + '</td>' +
                '<td>' + loadCell + '</td>' +
                '<td>' + statusBadge + '</td>' +
                '<td class="text-end">' + actionBtn + '</td>' +
            '</tr>';
        }).join('');

        tbody.querySelectorAll('[data-edit-fleet]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openProfileModal(btn.getAttribute('data-edit-fleet'));
            });
        });
    }

    function renderDispatchQueue() {
        const tbody = document.getElementById('dispatch-table-body');
        const countLabel = document.getElementById('dispatch-count-label');
        if (!tbody) return;

        const q = (document.getElementById('dispatch-search')?.value || '').trim().toLowerCase();
        const hubFilter = document.getElementById('dispatch-hub-filter')?.value || '';

        const pending = state.shipments.filter(function (sh) {
            if (sh.currentStatus !== 'CREATED') return false;
            if (state.isHubScoped && sh.originHubId !== state.staffHubId) return false;
            if (hubFilter && sh.originHubId !== hubFilter) return false;
            if (q) {
                const addr = sh.pickupAddress ? [sh.pickupAddress.streetDetail, sh.pickupAddress.wardName, sh.pickupAddress.provinceName].filter(Boolean).join(' ') : '';
                const hay = [sh.trackingCode, sh.senderName, sh.senderPhone, addr].filter(Boolean).join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        if (countLabel) {
            countLabel.textContent = pending.length + ' đơn chờ gán Shipper';
        }

        if (pending.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center py-5 text-muted">' +
                'Tuyệt vời! Không còn vận đơn mới (CREATED) nào đang chờ điều phối.' +
                '</td></tr>';
            return;
        }

        const c = global.opsCommon;
        const esc = c.escapeHtml;
        tbody.innerHTML = pending.map(function (sh) {
            const addr = sh.pickupAddress
                ? [sh.pickupAddress.streetDetail, sh.pickupAddress.wardName, sh.pickupAddress.provinceName].filter(Boolean).join(', ')
                : '—';
            const weightKg = formatKg(sh.chargeableWeightGram || sh.actualWeightGram);
            const actionBtn = state.canManage
                ? '<button type="button" class="le-btn le-btn-primary" style="min-height:32px;padding:4px 12px;font-size:12px;" data-quick-assign="' + esc(sh.id) + '">' +
                    'Gán Shipper' +
                  '</button>'
                : '<a href="/ops/shipments/' + encodeURIComponent(sh.trackingCode || '') + '" class="small fw-semibold">Xem đơn</a>';

            return '<tr>' +
                '<td>' +
                    '<a href="/ops/shipments/' + encodeURIComponent(sh.trackingCode || '') + '" class="fw-bold font-monospace text-decoration-none" style="color:var(--le-primary-hover);">' + esc(sh.trackingCode) + '</a>' +
                    '<div class="small text-muted">' + esc(sh.serviceTypeCode || 'STANDARD') + '</div>' +
                '</td>' +
                '<td>' +
                    '<div class="fw-semibold">' + esc(sh.senderName || '—') + ' <span class="text-muted fw-normal le-tabular">· ' + esc(sh.senderPhone || '') + '</span></div>' +
                    '<div class="small text-muted text-truncate" style="max-width:300px;" title="' + esc(addr) + '">' + esc(addr) + '</div>' +
                '</td>' +
                '<td>' + (sh.originHubName ? '<span class="le-badge le-badge-teal">' + esc(sh.originHubName) + '</span>' : '<span class="le-badge le-badge-warning">Chưa xác định Hub</span>') + '</td>' +
                '<td class="text-end le-tabular">' +
                    '<div class="fw-semibold">' + weightKg + '</div>' +
                    '<div class="small text-muted">COD: ' + c.formatVnd(sh.codAmount) + '</div>' +
                '</td>' +
                '<td class="small text-muted le-tabular">' + c.formatDateTime(sh.createdAt) + '</td>' +
                '<td class="text-end">' + actionBtn + '</td>' +
            '</tr>';
        }).join('');

        tbody.querySelectorAll('[data-quick-assign]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openQuickAssignModal(btn.getAttribute('data-quick-assign'));
            });
        });
    }

    function renderHubCapacityGrid() {
        const container = document.getElementById('hub-capacity-grid');
        if (!container) return;

        if (state.hubs.length === 0) {
            container.innerHTML = '<div class="col-12"><div class="le-card p-5 text-center text-muted">Chưa có dữ liệu Hub nào trong mạng lưới.</div></div>';
            return;
        }

        const c = global.opsCommon;
        const esc = c.escapeHtml;

        container.innerHTML = state.hubs.map(function (hub) {
            const hubShippers = state.shippers.filter(function (s) {
                return shipperHubId(s) === hub.id;
            });
            const activeCount = hubShippers.filter(isShipperActive).length;
            const totalCap = hubShippers.reduce(function (sum, s) {
                return sum + Number((s.staffProfile && s.staffProfile.maxCapacityGram) || 0);
            }, 0);
            const maxOrders = hubShippers.reduce(function (sum, s) {
                return sum + Number((s.staffProfile && s.staffProfile.maxOrdersPerShift) || 0);
            }, 0);
            const activePickup = hubShippers.reduce(function (sum, s) {
                return sum + (state.assignedCountByShipper[s.id] || 0);
            }, 0);
            const waitingOrders = state.shipments.filter(function (sh) {
                return sh.currentStatus === 'CREATED' && sh.originHubId === hub.id;
            }).length;

            const utilPct = maxOrders > 0 ? Math.min(100, Math.round((activePickup / maxOrders) * 100)) : 0;

            return '<div class="col-12 col-md-6 col-xl-4">' +
                '<div class="le-card p-4 h-100 d-flex flex-column justify-content-between gap-3">' +
                    '<div>' +
                        '<div class="d-flex justify-content-between align-items-start gap-2 mb-2">' +
                            '<div class="min-w-0">' +
                                '<div class="fw-bold text-truncate" style="font-size:15px;">' + esc(hub.name) + '</div>' +
                                '<div class="small text-muted font-monospace">' + esc(hub.code) + ' · ' + esc(hub.level || 'HUB') + '</div>' +
                            '</div>' +
                            '<span class="le-badge ' + (activeCount > 0 ? 'le-badge-success' : 'le-badge-warning') + '">' + activeCount + ' Shipper</span>' +
                        '</div>' +
                        '<div class="row g-2 mt-2">' +
                            '<div class="col-6">' +
                                '<div class="le-metric-box p-2 text-center">' +
                                    '<div class="text-muted" style="font-size:11px;">Tổng tải trọng</div>' +
                                    '<div class="fw-bold le-tabular">' + formatKg(totalCap) + '</div>' +
                                '</div>' +
                            '</div>' +
                            '<div class="col-6">' +
                                '<div class="le-metric-box p-2 text-center">' +
                                    '<div class="text-muted" style="font-size:11px;">Đơn chờ lấy</div>' +
                                    '<div class="fw-bold le-tabular" style="color:var(--le-primary-hover);">' + c.formatNumber(waitingOrders) + '</div>' +
                                '</div>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                    '<div>' +
                        '<div class="d-flex justify-content-between small mb-1">' +
                            '<span class="text-muted">Mức sử dụng năng lực ca</span>' +
                            '<span class="fw-semibold le-tabular">' + activePickup + ' / ' + maxOrders + ' đơn (' + utilPct + '%)</span>' +
                        '</div>' +
                        '<div class="le-progress" style="height:8px;">' +
                            '<div class="le-progress-bar" style="width:' + utilPct + '%;"></div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    function openProfileModal(userId) {
        const shipper = state.shippers.find(function (s) { return s.id === userId; });
        if (!shipper) return;

        const p = shipper.staffProfile || {};
        const setText = global.opsCommon.setText;
        document.getElementById('fp-user-id').value = shipper.id;
        setText('fp-shipper-subtitle', (shipper.fullName || shipper.username) + ' · ' + (shipper.phone || shipper.email || ''));
        document.getElementById('fp-hub-id').value = p.hubId || '';
        document.getElementById('fp-emp-code').value = p.employeeCode || '';
        document.getElementById('fp-plate').value = p.vehiclePlate || '';
        document.getElementById('fp-capacity-kg').value = p.maxCapacityGram ? Math.round(p.maxCapacityGram / 1000) : 50;
        document.getElementById('fp-max-orders').value = p.maxOrdersPerShift || 30;
        setInlineError('fp-form-error', '');

        if (!profileModalInstance && global.bootstrap) {
            profileModalInstance = new global.bootstrap.Modal(document.getElementById('fleetProfileModal'));
        }
        if (profileModalInstance) profileModalInstance.show();
    }

    async function handleSaveProfile(e) {
        e.preventDefault();
        setInlineError('fp-form-error', '');

        const userId = document.getElementById('fp-user-id').value;
        const hubId = document.getElementById('fp-hub-id').value;
        const employeeCode = (document.getElementById('fp-emp-code').value || '').trim();
        const vehiclePlate = (document.getElementById('fp-plate').value || '').trim();
        const capKg = parseInt(document.getElementById('fp-capacity-kg').value, 10);
        const maxOrders = parseInt(document.getElementById('fp-max-orders').value, 10);

        if (!hubId || !employeeCode) {
            setInlineError('fp-form-error', 'Vui lòng chọn Hub trực thuộc và nhập Mã nhân viên.');
            return;
        }

        const payload = {
            hubId: hubId,
            employeeCode: employeeCode,
            vehiclePlate: vehiclePlate || null,
            maxCapacityGram: !isNaN(capKg) && capKg > 0 ? capKg * 1000 : null,
            maxOrdersPerShift: !isNaN(maxOrders) && maxOrders > 0 ? maxOrders : null
        };

        const btn = document.getElementById('btn-save-fleet-profile');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/users/' + encodeURIComponent(userId) + '/staff-profile', {
                method: 'PUT',
                body: payload
            });
            if (!res.ok) {
                setInlineError('fp-form-error', await extractErrorMessage(res, 'Không thể lưu cấu hình phương tiện.'));
                return;
            }
            if (profileModalInstance) profileModalInstance.hide();
            showAlert('success', 'Đã cập nhật cấu hình phương tiện và năng lực cho Shipper.');
            await loadFleetData();
        } catch (_) {
            setInlineError('fp-form-error', 'Lỗi kết nối máy chủ khi lưu cấu hình.');
        } finally {
            btn.disabled = false;
        }
    }

    function openQuickAssignModal(shipmentId) {
        const sh = state.shipments.find(function (item) { return item.id === shipmentId; });
        if (!sh) return;

        const setText = global.opsCommon.setText;
        document.getElementById('qa-shipment-id').value = sh.id;
        setText('qa-shipment-subtitle', sh.trackingCode + ' · Hub gốc: ' + (sh.originHubName || 'Chưa xác định'));
        document.getElementById('qa-note').value = '';
        setInlineError('qa-form-error', '');

        const eligible = state.shippers.filter(function (s) {
            if (!isShipperActive(s)) return false;
            if (!sh.originHubId) return true;
            return shipperHubId(s) === sh.originHubId;
        });

        const esc = global.opsCommon.escapeHtml;
        const sel = document.getElementById('qa-shipper-id');
        if (eligible.length === 0) {
            sel.innerHTML = '<option value="">-- Không có Shipper khả dụng tại Hub này --</option>';
            setText('qa-shipper-hint', 'Hãy gán Hub trực thuộc cho Shipper ở tab Đội ngũ Shipper trước khi điều phối.');
        } else {
            sel.innerHTML = '<option value="">-- Chọn Shipper --</option>' + eligible.map(function (s) {
                const p = s.staffProfile || {};
                const load = state.assignedCountByShipper[s.id] || 0;
                const label = (s.fullName || s.username)
                    + (p.vehiclePlate ? ' [' + p.vehiclePlate + ']' : '')
                    + ' — Đang nhận ' + load + (p.maxOrdersPerShift ? '/' + p.maxOrdersPerShift : '') + ' đơn';
                return '<option value="' + esc(s.id) + '">' + esc(label) + '</option>';
            }).join('');
            setText('qa-shipper-hint', 'Có ' + eligible.length + ' Shipper đang hoạt động thuộc Hub gốc.');
        }

        if (!assignModalInstance && global.bootstrap) {
            assignModalInstance = new global.bootstrap.Modal(document.getElementById('quickAssignModal'));
        }
        if (assignModalInstance) assignModalInstance.show();
    }

    async function handleQuickAssign(e) {
        e.preventDefault();
        setInlineError('qa-form-error', '');

        const shipmentId = document.getElementById('qa-shipment-id').value;
        const shipperId = document.getElementById('qa-shipper-id').value;
        const note = (document.getElementById('qa-note').value || '').trim();

        if (!shipperId) {
            setInlineError('qa-form-error', 'Vui lòng chọn một Shipper để gán lấy hàng.');
            return;
        }

        const btn = document.getElementById('btn-confirm-quick-assign');
        btn.disabled = true;
        try {
            const res = await global.apiFetch('/api/ops/shipments/' + encodeURIComponent(shipmentId) + '/assign-pickup', {
                method: 'POST',
                body: { shipperId: shipperId, note: note || null }
            });
            if (!res.ok) {
                setInlineError('qa-form-error', await extractErrorMessage(res, 'Không thể gán Shipper cho vận đơn này.'));
                return;
            }
            if (assignModalInstance) assignModalInstance.hide();
            showAlert('success', 'Đã điều phối Shipper lấy hàng thành công.');
            await loadFleetData();
        } catch (_) {
            setInlineError('qa-form-error', 'Lỗi kết nối máy chủ khi điều phối.');
        } finally {
            btn.disabled = false;
        }
    }

    function exportFleetCsv() {
        const rows = getFilteredShippers();
        const headers = ['Ho ten', 'Username', 'So dien thoai', 'Ma NV', 'Bien so xe', 'Hub', 'Tai trong (kg)', 'Dinh muc don/ca', 'Don dang lay', 'Trang thai'];
        const csvRows = rows.map(function (s) {
            const p = s.staffProfile || {};
            const hub = p.hubId && state.hubMap[p.hubId] ? state.hubMap[p.hubId].name : '';
            const capKg = p.maxCapacityGram ? (p.maxCapacityGram / 1000) : '';
            return [
                s.fullName || '',
                s.username || '',
                s.phone || '',
                p.employeeCode || '',
                p.vehiclePlate || '',
                hub,
                capKg,
                p.maxOrdersPerShift || '',
                state.assignedCountByShipper[s.id] || 0,
                s.status || ''
            ].map(function (cell) {
                return '"' + String(cell).replace(/"/g, '""') + '"';
            }).join(',');
        });
        const csv = '\uFEFF' + [headers.join(',')].concat(csvRows).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ute-express-fleet.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function switchTab(targetId) {
        state.activeTab = targetId;
        document.querySelectorAll('[data-fleet-tab]').forEach(function (btn) {
            const active = btn.getAttribute('data-fleet-tab') === targetId;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        ['panel-drivers', 'panel-dispatch', 'panel-hub-cap', 'panel-vrptw', 'panel-shift-return'].forEach(function (id) {
            const panel = document.getElementById(id);
            if (panel) panel.classList.toggle('d-none', id !== targetId);
        });
        document.dispatchEvent(new CustomEvent('fleet:tab-changed', { detail: targetId }));
    }

    async function loadFleetData() {
        const hubQuery = state.isHubScoped ? ('&hubId=' + encodeURIComponent(state.staffHubId)) : '';
        const [shippersRes, hubsRes, shipmentsRes] = await Promise.all([
            safeJsonWithStatus('/api/ops/users?role=ROLE_SHIPPER' + hubQuery),
            safeJsonWithStatus('/api/ops/hubs'),
            safeJsonWithStatus('/api/ops/shipments?size=200' + hubQuery)
        ]);

        if (shippersRes.status === 403) {
            showAlert('warning', 'Vai trò hiện tại không có quyền xem danh sách tài khoản Shipper (yêu cầu ADMIN hoặc DISPATCHER).');
        }

        state.shippers = Array.isArray(shippersRes.data) ? shippersRes.data : [];
        state.hubs = Array.isArray(hubsRes.data) ? hubsRes.data : [];
        state.hubMap = {};
        state.hubs.forEach(function (h) { state.hubMap[h.id] = h; });

        state.shipments = (shipmentsRes.data && Array.isArray(shipmentsRes.data.content)) ? shipmentsRes.data.content : [];
        state.assignedCountByShipper = {};
        state.shipments.forEach(function (sh) {
            if (sh.assignedPickupShipperId && (sh.currentStatus === 'PICKUP_ASSIGNED' || sh.currentStatus === 'PICKED_UP')) {
                state.assignedCountByShipper[sh.assignedPickupShipperId] =
                    (state.assignedCountByShipper[sh.assignedPickupShipperId] || 0) + 1;
            }
        });

        populateHubSelects();
        computeKpis();
        renderDriversTable();
        renderDispatchQueue();
        renderHubCapacityGrid();
    }

    document.addEventListener('DOMContentLoaded', function () {
        const main = document.getElementById('main-content');
        state.canManage = main && main.getAttribute('data-can-manage') === 'true';
        state.staffHubId = (main && main.getAttribute('data-staff-hub-id')) || '';
        const isAdmin = main && main.getAttribute('data-is-admin') === 'true';
        state.isHubScoped = !isAdmin && !!state.staffHubId;

        document.querySelectorAll('[data-fleet-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchTab(btn.getAttribute('data-fleet-tab'));
            });
        });

        ['fleet-search', 'fleet-hub-filter', 'fleet-config-filter'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderDriversTable);
        });

        ['dispatch-search', 'dispatch-hub-filter'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', renderDispatchQueue);
        });

        const refreshBtn = document.getElementById('btn-refresh-fleet');
        if (refreshBtn) refreshBtn.addEventListener('click', loadFleetData);

        const exportBtn = document.getElementById('btn-export-fleet-csv');
        if (exportBtn) exportBtn.addEventListener('click', exportFleetCsv);

        const profileForm = document.getElementById('fleet-profile-form');
        if (profileForm) profileForm.addEventListener('submit', handleSaveProfile);

        const assignForm = document.getElementById('quick-assign-form');
        if (assignForm) assignForm.addEventListener('submit', handleQuickAssign);

        document.addEventListener('dispatch:route-updated', loadFleetData);

        loadFleetData();
    });
})(window);

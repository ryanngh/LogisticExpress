(function (global) {
    'use strict';

    async function init() {
        const mainEl = document.getElementById('main-content');
        const batchId = mainEl ? mainEl.getAttribute('data-batch-id') : '';
        const tbody = document.getElementById('batch-items-tbody');
        if (!batchId) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-danger">Thiếu mã phiên đối soát.</td></tr>';
            return;
        }

        try {
            const [res, profRes] = await Promise.all([
                global.apiFetch('/api/shop/cod/settlements/' + encodeURIComponent(batchId)),
                global.apiFetch('/api/shop/profile')
            ]);
            if (!res.ok) {
                const err = await global.shopCommon.parseApiError(res);
                tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-danger">' + global.shopCommon.escapeHtml(err.message) + '</td></tr>';
                return;
            }
            const b = await res.json();
            const prof = profRes.ok ? await profRes.json() : null;

            document.getElementById('batch-breadcrumb-code').textContent = b.code;
            document.getElementById('batch-title').textContent = 'Phiên đối soát ' + b.code;
            document.getElementById('batch-status-badge').innerHTML = global.shopCommon.renderSettlementStatusBadge(b.status);

            const bankSuffix = (prof && prof.bankName && prof.bankAccountNo)
                ? ' · ' + prof.bankName + ' ****' + String(prof.bankAccountNo).slice(-4)
                : '';
            document.getElementById('batch-meta-subtitle').textContent = b.paidAt
                ? ('Thanh toán lúc ' + global.shopCommon.formatDateTime(b.paidAt) + bankSuffix)
                : ('Tạo lúc ' + global.shopCommon.formatDateTime(b.createdAt) + bankSuffix);

            document.getElementById('f-total-cod').textContent = '+' + global.shopCommon.formatVnd(b.totalCodCollected || 0);
            document.getElementById('f-ship-deducted').textContent = '−' + global.shopCommon.formatVnd(b.totalShippingFeeDeducted || 0);
            document.getElementById('f-return-deducted').textContent = '−' + global.shopCommon.formatVnd(b.totalReturnFeeDeducted || 0);
            document.getElementById('f-prev-debt').textContent = '−' + global.shopCommon.formatVnd(b.previousDebtDeducted || 0);

            const net = Number(b.netPayoutAmount || 0);
            const netEl = document.getElementById('f-net-payout');
            netEl.textContent = (net < 0 ? '−' : '') + global.shopCommon.formatVnd(Math.abs(net));
            netEl.style.color = net < 0 ? 'var(--le-primary-hover)' : 'var(--le-on-success-container)';

            const items = b.items || [];
            if (!items.length) {
                tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4" style="color:var(--le-muted);">Phiên đối soát chưa có vận đơn nào.</td></tr>';
                return;
            }

            tbody.innerHTML = items.map(function (it) {
                const cod = Number(it.codAmount || 0);
                const shipDed = Number(it.shippingFeeDeducted || 0);
                const retDed = Number(it.returnFeeDeducted || 0);
                const impact = cod - shipDed - retDed;
                const payerLabel = it.feePayer === 'RECEIVER'
                    ? 'Người nhận trả'
                    : ('Shop trả' + (cod === 0 && it.shipmentStatus === 'DELIVERED' ? ' (COD 0đ)' : ''));
                const shipDedText = (it.feePayer === 'RECEIVER' && it.shipmentStatus === 'DELIVERED' && shipDed === 0)
                    ? '0 đ · Khách đã trả'
                    : (shipDed > 0 ? '−' + global.shopCommon.formatVnd(shipDed) : '0 đ');

                return '<tr>'
                    + '<td class="fw-semibold text-nowrap"><a href="/shop/shipments/' + encodeURIComponent(it.trackingCode) + '" class="text-decoration-none" style="color:var(--le-on-surface);">' + global.shopCommon.escapeHtml(it.trackingCode) + '</a></td>'
                    + '<td class="text-nowrap">' + global.shopCommon.renderStatusBadge(it.shipmentStatus) + '</td>'
                    + '<td class="text-nowrap">' + global.shopCommon.escapeHtml(payerLabel) + '</td>'
                    + '<td class="text-end text-nowrap fw-medium">' + global.shopCommon.formatVnd(cod) + '</td>'
                    + '<td class="text-end text-nowrap">' + global.shopCommon.escapeHtml(shipDedText) + '</td>'
                    + '<td class="text-end text-nowrap">' + (retDed > 0 ? '−' + global.shopCommon.formatVnd(retDed) : '0 đ') + '</td>'
                    + '<td class="text-end text-nowrap fw-bold" style="color:' + (impact >= 0 ? 'var(--le-on-success-container)' : 'var(--le-primary-hover)') + ';">'
                    +   (impact >= 0 ? '+' : '−') + global.shopCommon.formatVnd(Math.abs(impact))
                    + '</td>'
                    + '</tr>';
            }).join('');
        } catch (_) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-danger">Lỗi tải chi tiết phiên đối soát.</td></tr>';
        }
    }

    document.addEventListener('DOMContentLoaded', init);
})(window);

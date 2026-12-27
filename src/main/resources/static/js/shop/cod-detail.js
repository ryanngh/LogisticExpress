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

            const csvLink = document.getElementById('btn-shop-export-stl-csv');
            if (csvLink) csvLink.href = '/api/shop/cod/settlements/' + encodeURIComponent(b.id) + '/export-csv';
            document.getElementById('btn-shop-print-stl')?.addEventListener('click', function () {
                const sheet = document.getElementById('shop-settlement-print-sheet');
                if (!sheet) return;
                const sc = global.shopCommon;
                const esc = sc.escapeHtml;
                const fmtDeduct = function (v) {
                    const n = Number(v || 0);
                    return n > 0 ? ('−' + sc.formatVnd(n)) : sc.formatVnd(0);
                };
                const statusLabelMap = { DELIVERED: 'Đã giao', RETURNED: 'Hoàn hàng' };
                const rowsHtml = (b.items || []).map(function (it, idx) {
                    const payer = it.feePayer === 'RECEIVER' ? 'Người nhận trả' : 'Shop trả';
                    const stText = statusLabelMap[it.shipmentStatus] || it.shipmentStatus;
                    return '<tr><td style="text-align:center;">' + (idx + 1) + '</td>' +
                        '<td style="font-family:monospace;font-weight:700;">' + esc(it.trackingCode) + '</td>' +
                        '<td>' + esc(stText) + '</td><td>' + esc(payer) + '</td>' +
                        '<td style="text-align:right;">' + esc(sc.formatVnd(it.codAmount)) + '</td>' +
                        '<td style="text-align:right;">' + esc(sc.formatVnd(it.shippingFeeDeducted)) + '</td>' +
                        '<td style="text-align:right;">' + esc(sc.formatVnd(it.returnFeeDeducted)) + '</td></tr>';
                }).join('') || '<tr><td colspan="7" style="text-align:center;">Không có vận đơn trong lô.</td></tr>';
                sheet.innerHTML =
                    '<div style="display:flex;justify-content:space-between;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px;">' +
                        '<div><div style="font-size:18px;font-weight:700;">UTE EXPRESS</div><div style="font-size:11px;">Bảng kê đối soát công nợ Shop</div></div>' +
                        '<div style="text-align:right;font-size:11px;">Mã lô: <strong>' + esc(b.code) + '</strong><div>Ngày in: ' + esc(sc.formatDateTime(new Date().toISOString())) + '</div></div>' +
                    '</div>' +
                    '<h1 style="font-size:17px;font-weight:700;text-align:center;margin:8px 0 12px;text-transform:uppercase;">Bảng kê đối soát Shop</h1>' +
                    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;font-size:12px;margin-bottom:12px;">' +
                        '<div><strong>Shop:</strong> ' + esc(b.shopName || b.shopUsername || (prof && prof.shopName) || '—') + '</div>' +
                        '<div><strong>Ngày lập lô:</strong> ' + esc(sc.formatDateTime(b.createdAt)) + '</div>' +
                        '<div><strong>Mã giao dịch CK:</strong> ' + esc(b.paymentReference || 'Chưa thanh toán') + '</div>' +
                        '<div><strong>Ngân hàng:</strong> ' + esc(b.bankName || (prof && prof.bankName) || 'Chưa cập nhật') + ' · ' + esc(b.bankAccountNo || (prof && prof.bankAccountNo) || '') + '</div>' +
                    '</div>' +
                    '<table><thead><tr><th style="width:34px;text-align:center;">STT</th><th>Mã vận đơn</th><th>Trạng thái</th><th>Trả cước</th><th style="text-align:right;">COD</th><th style="text-align:right;">Phí ship</th><th style="text-align:right;">Phí hoàn</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
                    '<div style="margin-top:12px;display:flex;justify-content:flex-end;break-inside:avoid;page-break-inside:avoid;">' +
                        '<table style="width:320px;font-size:12px;">' +
                            '<tr><td>Tổng tiền hàng COD</td><td style="text-align:right;font-weight:700;">' + esc(sc.formatVnd(b.totalCodCollected)) + '</td></tr>' +
                            '<tr><td>Khấu trừ phí vận chuyển</td><td style="text-align:right;">' + esc(fmtDeduct(b.totalShippingFeeDeducted)) + '</td></tr>' +
                            '<tr><td>Khấu trừ phí hoàn</td><td style="text-align:right;">' + esc(fmtDeduct(b.totalReturnFeeDeducted)) + '</td></tr>' +
                            '<tr><td>Điều chỉnh</td><td style="text-align:right;">0 đ</td></tr>' +
                            '<tr><td>Công nợ cũ cấn trừ</td><td style="text-align:right;">' + esc(fmtDeduct(b.previousDebtDeducted)) + '</td></tr>' +
                            '<tr><td style="font-weight:700;font-size:13px;">Số tiền thực chuyển</td><td style="text-align:right;font-weight:700;font-size:13px;">' + esc(sc.formatVnd(b.netPayoutAmount)) + '</td></tr>' +
                        '</table>' +
                    '</div>';
                document.body.classList.add('le-print-a4');
                global.addEventListener('afterprint', function () {
                    document.body.classList.remove('le-print-a4');
                }, { once: true });
                global.print();
            });

            document.getElementById('batch-breadcrumb-code').textContent = b.code;
            document.getElementById('batch-title').textContent = 'Phiên đối soát ' + b.code;
            document.getElementById('batch-status-badge').innerHTML = global.shopCommon.renderSettlementStatusBadge(b.status);

            const bankSuffix = (prof && prof.bankName && prof.bankAccountNo)
                ? ' · ' + prof.bankName + ' ****' + String(prof.bankAccountNo).slice(-4)
                : '';
            const refSuffix = b.paymentReference ? (' · Mã CK: ' + b.paymentReference) : '';
            document.getElementById('batch-meta-subtitle').textContent = b.paidAt
                ? ('Thanh toán lúc ' + global.shopCommon.formatDateTime(b.paidAt) + bankSuffix + refSuffix)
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

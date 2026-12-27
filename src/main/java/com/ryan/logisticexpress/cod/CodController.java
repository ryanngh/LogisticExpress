package com.ryan.logisticexpress.cod;

import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.service.CodLedgerService;
import com.ryan.logisticexpress.cod.service.SettlementService;
import com.ryan.logisticexpress.common.csv.CsvExportHelper;
import com.ryan.logisticexpress.security.CustomUserDetails;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class CodController {

    private final CodLedgerService codLedgerService;
    private final SettlementService settlementService;

    @PostMapping("/api/shipper/cod/handovers/open")
    @PreAuthorize("hasRole('SHIPPER')")
    public ResponseEntity<ShiftHandoverResponse> openShiftHandover(
            @RequestBody(required = false) OpenShiftHandoverRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(codLedgerService.openShiftHandover(request, user.getId()));
    }

    @GetMapping("/api/shipper/cod/handovers")
    @PreAuthorize("hasRole('SHIPPER')")
    public ResponseEntity<Page<ShiftHandoverResponse>> listMyHandovers(
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.listHandoversForShipper(user.getId(), pageable));
    }

    @GetMapping("/api/shipper/cod/handovers/{id}")
    @PreAuthorize("hasRole('SHIPPER')")
    public ResponseEntity<ShiftHandoverDetailResponse> getMyHandover(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.getHandoverDetailById(id, user.getId(), false));
    }

    @GetMapping("/api/shipper/cod/balance")
    @PreAuthorize("hasRole('SHIPPER')")
    public ResponseEntity<ShipperBalanceResponse> getMyShipperBalance(
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.getShipperBalance(user.getId(), user.getId(), false));
    }

    @GetMapping("/api/shipper/cod/ledger")
    @PreAuthorize("hasRole('SHIPPER')")
    public ResponseEntity<Page<CodTransactionResponse>> searchMyShipperLedger(
            @RequestParam(required = false) UUID shipmentId,
            @RequestParam(required = false) CodTxType txType,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(
                codLedgerService.searchLedger(null, user.getId(), shipmentId, txType, fromDate, toDate, pageable)
        );
    }

    @GetMapping("/api/ops/cod/summary")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<CodFinanceSummaryResponse> getOpsFinanceSummary(
            @RequestParam(required = false) UUID hubId,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.getFinanceSummary(hubId, user.getId()));
    }

    @GetMapping("/api/ops/cod/handovers")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<Page<ShiftHandoverResponse>> listOpsHandovers(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) UUID shipperId,
            @RequestParam(required = false) ShiftHandoverStatus status,
            @RequestParam(required = false) String recoveryFilter,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate shiftDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(
                codLedgerService.listHandoversForOps(hubId, shipperId, status, recoveryFilter, shiftDate, user.getId(), pageable)
        );
    }

    @GetMapping("/api/ops/cod/handovers/{id}")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<ShiftHandoverDetailResponse> getOpsHandover(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.getHandoverDetailById(id, user.getId(), true));
    }

    @PostMapping("/api/ops/cod/handovers/{id}/confirm")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<ShiftHandoverResponse> confirmShiftHandover(
            @PathVariable UUID id,
            @Valid @RequestBody ConfirmShiftHandoverRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.confirmShiftHandover(id, request, user.getId()));
    }

    @PostMapping("/api/ops/cod/handovers/{id}/recover")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<ShiftHandoverDetailResponse> recoverShiftShortage(
            @PathVariable UUID id,
            @Valid @RequestBody RecoverShortageRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.recoverShiftShortage(id, request, user.getId()));
    }

    @GetMapping("/api/ops/cod/shippers/{shipperId}/balance")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<ShipperBalanceResponse> getShipperBalanceForOps(
            @PathVariable UUID shipperId,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.getShipperBalance(shipperId, user.getId(), true));
    }

    @GetMapping("/api/ops/cod/ledger")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<Page<CodTransactionResponse>> searchOpsLedger(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) UUID shopId,
            @RequestParam(required = false) UUID shipperId,
            @RequestParam(required = false) UUID shipmentId,
            @RequestParam(required = false) CodTxType txType,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(
                codLedgerService.searchLedgerForOps(
                        hubId, shopId, shipperId, shipmentId, txType, fromDate, toDate, user.getId(), pageable
                )
        );
    }

    @GetMapping("/api/shop/cod/summary")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<ShopCodSummaryResponse> getMyShopCodSummary(
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(codLedgerService.getShopCodSummary(user.getId()));
    }

    @GetMapping("/api/shop/cod/ledger")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<Page<CodTransactionResponse>> searchMyShopLedger(
            @RequestParam(required = false) UUID shipmentId,
            @RequestParam(required = false) CodTxType txType,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(
                codLedgerService.searchLedger(user.getId(), null, shipmentId, txType, fromDate, toDate, pageable)
        );
    }

    @GetMapping("/api/shop/cod/settlements")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<Page<SettlementBatchResponse>> listMySettlements(
            @RequestParam(required = false) SettlementStatus status,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.listBatches(user.getId(), status, pageable));
    }

    @GetMapping("/api/shop/cod/settlements/{id}")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<SettlementBatchDetailResponse> getMySettlementDetail(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.getBatchDetail(id, user.getId(), false));
    }

    @GetMapping("/api/ops/cod/settlements/pending-shops")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<List<PendingSettlementShopRow>> listPendingSettlementShops(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.listPendingShops(fromDate, toDate, user.getId()));
    }

    @GetMapping("/api/ops/cod/settlements/preview")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<SettlementPreviewResponse> previewSettlementBatch(
            @RequestParam UUID shopId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.previewDraftBatch(shopId, fromDate, toDate, user.getId()));
    }

    @PostMapping("/api/ops/cod/settlements")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<SettlementBatchDetailResponse> createSettlementBatch(
            @Valid @RequestBody CreateSettlementBatchRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(settlementService.createDraftBatch(request, user.getId()));
    }

    @GetMapping("/api/ops/cod/settlements/{id}/export-csv")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<byte[]> exportOpsSettlementCsv(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        SettlementBatchDetailResponse detail = settlementService.getBatchDetail(id, user.getId(), true);
        return buildSettlementCsvResponse(detail);
    }

    @GetMapping("/api/shop/cod/settlements/{id}/export-csv")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<byte[]> exportShopSettlementCsv(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        SettlementBatchDetailResponse detail = settlementService.getBatchDetail(id, user.getId(), false);
        return buildSettlementCsvResponse(detail);
    }

    @GetMapping("/api/ops/cod/ledger/export-csv")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<byte[]> exportOpsLedgerCsv(
            @RequestParam(required = false) UUID hubId,
            @RequestParam(required = false) UUID shopId,
            @RequestParam(required = false) UUID shipperId,
            @RequestParam(required = false) UUID shipmentId,
            @RequestParam(required = false) CodTxType txType,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        List<CodTransactionResponse> rows = codLedgerService.searchLedgerForOps(
                hubId, shopId, shipperId, shipmentId, txType, fromDate, toDate, user.getId(),
                org.springframework.data.domain.PageRequest.of(0, 5000, Sort.by(Sort.Direction.DESC, "createdAt"))
        ).getContent();
        return buildLedgerCsvResponse(rows, true);
    }

    @GetMapping("/api/shop/cod/ledger/export-csv")
    @PreAuthorize("hasRole('SHOP')")
    public ResponseEntity<byte[]> exportShopLedgerCsv(
            @RequestParam(required = false) UUID shipmentId,
            @RequestParam(required = false) CodTxType txType,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fromDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate toDate,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        List<CodTransactionResponse> rows = codLedgerService.searchLedger(
                user.getId(), null, shipmentId, txType, fromDate, toDate,
                org.springframework.data.domain.PageRequest.of(0, 5000, Sort.by(Sort.Direction.DESC, "createdAt"))
        ).getContent();
        return buildLedgerCsvResponse(rows, false);
    }

    private ResponseEntity<byte[]> buildSettlementCsvResponse(SettlementBatchDetailResponse detail) {
        String dateTag = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).format(DateTimeFormatter.BASIC_ISO_DATE);
        String filename = "bang-ke-doi-soat-" + detail.code() + "-" + dateTag + ".csv";
        return CsvExportHelper.csvResponse(filename, writer -> {
            CsvExportHelper.writeRow(writer, List.of(
                    "Mã lô", "Mã vận đơn", "Trạng thái đơn", "Bên trả cước",
                    "COD", "Phí vận chuyển", "Phí hoàn", "Điều chỉnh", "Công nợ cũ", "Net payout lô", "Mã CK"
            ));
            for (SettlementBatchItemResponse it : detail.items()) {
                CsvExportHelper.writeRow(writer, List.of(
                        detail.code(),
                        it.trackingCode(),
                        it.shipmentStatus(),
                        it.feePayer(),
                        it.codAmount(),
                        it.shippingFeeDeducted(),
                        it.returnFeeDeducted(),
                        "0.00",
                        detail.previousDebtDeducted(),
                        detail.netPayoutAmount(),
                        detail.paymentReference() != null ? detail.paymentReference() : ""
                ));
            }
            if (detail.items().isEmpty()) {
                CsvExportHelper.writeRow(writer, List.of(
                        detail.code(), "", "", "", detail.totalCodCollected(),
                        detail.totalShippingFeeDeducted(), detail.totalReturnFeeDeducted(),
                        "0.00", detail.previousDebtDeducted(), detail.netPayoutAmount(),
                        detail.paymentReference() != null ? detail.paymentReference() : ""
                ));
            }
        });
    }

    private ResponseEntity<byte[]> buildLedgerCsvResponse(List<CodTransactionResponse> rows, boolean includeShipperId) {
        String dateTag = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).format(DateTimeFormatter.BASIC_ISO_DATE);
        String filename = "so-cai-cod-" + dateTag + ".csv";
        return CsvExportHelper.csvResponse(filename, writer -> {
            if (includeShipperId) {
                CsvExportHelper.writeRow(writer, List.of(
                        "Transaction ID", "Shipment ID", "Tracking Code", "Shop ID", "Shipper ID",
                        "Transaction Type", "Amount", "Shipping Fee Collected", "Goods COD", "Direction",
                        "Reason", "Created At", "Reference ID"
                ));
            } else {
                CsvExportHelper.writeRow(writer, List.of(
                        "Transaction ID", "Shipment ID", "Tracking Code", "Shop ID",
                        "Transaction Type", "Amount", "Shipping Fee Collected", "Goods COD", "Direction",
                        "Reason", "Created At", "Reference ID"
                ));
            }
            for (CodTransactionResponse r : rows) {
                String refId = r.settlementBatchId() != null ? r.settlementBatchId().toString()
                        : (r.shiftHandoverId() != null ? r.shiftHandoverId().toString()
                        : (r.relatedTxId() != null ? r.relatedTxId().toString() : ""));
                if (includeShipperId) {
                    CsvExportHelper.writeRow(writer, List.of(
                            r.id(), r.shipmentId(), r.trackingCode(), r.shopId(),
                            r.shipperId() != null ? r.shipperId() : "",
                            r.txType(), r.amount(), r.shippingFeeCollected(), r.goodsCodAmount(),
                            r.direction() != null ? r.direction() : "",
                            r.reason() != null ? r.reason() : "",
                            r.createdAt(), refId
                    ));
                } else {
                    CsvExportHelper.writeRow(writer, List.of(
                            r.id(), r.shipmentId(), r.trackingCode(), r.shopId(),
                            r.txType(), r.amount(), r.shippingFeeCollected(), r.goodsCodAmount(),
                            r.direction() != null ? r.direction() : "",
                            r.reason() != null ? r.reason() : "",
                            r.createdAt(), refId
                    ));
                }
            }
        });
    }

    @GetMapping("/api/ops/cod/settlements")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<Page<SettlementBatchResponse>> listOpsSettlements(
            @RequestParam(required = false) UUID shopId,
            @RequestParam(required = false) SettlementStatus status,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.listBatchesForOps(shopId, status, user.getId(), pageable));
    }

    @GetMapping("/api/ops/cod/settlements/{id}")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public ResponseEntity<SettlementBatchDetailResponse> getOpsSettlementDetail(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.getBatchDetail(id, user.getId(), true));
    }

    @DeleteMapping("/api/ops/cod/settlements/{id}")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<Void> cancelDraftSettlementBatch(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        settlementService.cancelDraftBatch(id, user.getId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/ops/cod/settlements/{id}/confirm")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<SettlementBatchDetailResponse> confirmSettlementBatch(
            @PathVariable UUID id,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.confirmBatch(id, user.getId()));
    }

    @PostMapping("/api/ops/cod/settlements/{id}/pay")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<SettlementBatchDetailResponse> paySettlementBatch(
            @PathVariable UUID id,
            @Valid @RequestBody(required = false) PaySettlementBatchRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(settlementService.payBatch(
                id, user.getId(), request != null ? request.paymentReference() : null));
    }
}

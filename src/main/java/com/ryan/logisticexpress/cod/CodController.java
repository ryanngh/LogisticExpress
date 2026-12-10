package com.ryan.logisticexpress.cod;

import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.service.CodLedgerService;
import com.ryan.logisticexpress.cod.service.SettlementService;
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
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate shiftDate,
            @PageableDefault(size = 20, sort = "createdAt", direction = Sort.Direction.DESC) Pageable pageable,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.ok(
                codLedgerService.listHandoversForOps(hubId, shipperId, status, shiftDate, user.getId(), pageable)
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

    @PostMapping("/api/ops/cod/settlements")
    @PreAuthorize("hasRole('ACCOUNTANT')")
    public ResponseEntity<SettlementBatchDetailResponse> createSettlementBatch(
            @Valid @RequestBody CreateSettlementBatchRequest request,
            @AuthenticationPrincipal CustomUserDetails user
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(settlementService.createDraftBatch(request.shopId(), user.getId()));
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

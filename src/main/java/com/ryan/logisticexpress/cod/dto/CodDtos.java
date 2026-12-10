package com.ryan.logisticexpress.cod.dto;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.SettlementBatch;
import com.ryan.logisticexpress.cod.entity.SettlementBatchItem;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.enums.CodTxDirection;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class CodDtos {

    private CodDtos() {
    }

    public record OpenShiftHandoverRequest(
            UUID hubId,
            LocalDate shiftDate
    ) {
    }

    public record ConfirmShiftHandoverRequest(
            @JsonAlias("receivedAmount")
            @NotNull(message = "Total COD remitted is required")
            @DecimalMin(value = "0.00", message = "Total COD remitted must be >= 0")
            BigDecimal totalCodRemitted,

            @NotNull(message = "Version is required for optimistic locking")
            @Min(value = 0, message = "Version must be >= 0")
            Long version,

            @Min(value = 0, message = "Failed parcels returned must be >= 0")
            Integer totalFailedParcelsReturned,

            @Size(max = 500, message = "Discrepancy reason must be at most 500 characters")
            String discrepancyReason
    ) {
        public ConfirmShiftHandoverRequest(
                BigDecimal totalCodRemitted,
                Long version,
                Integer totalFailedParcelsReturned
        ) {
            this(totalCodRemitted, version, totalFailedParcelsReturned, null);
        }
    }

    public record CreateSettlementBatchRequest(
            @NotNull(message = "Shop ID is required")
            UUID shopId
    ) {
    }

    public record PaySettlementBatchRequest(
            @Size(max = 100, message = "Payment reference must be at most 100 characters")
            String paymentReference
    ) {
    }

    public record ShiftHandoverResponse(
            UUID id,
            UUID shipperId,
            String shipperUsername,
            String shipperFullName,
            UUID hubId,
            String hubCode,
            String hubName,
            UUID receivedByStaffId,
            String receivedByStaffUsername,
            String receivedByStaffFullName,
            LocalDate shiftDate,
            BigDecimal totalCodExpected,
            BigDecimal totalCodRemitted,
            BigDecimal discrepancyAmount,
            String discrepancyReason,
            Integer totalFailedParcelsReturned,
            ShiftHandoverStatus status,
            Long version,
            Instant createdAt,
            Instant confirmedAt
    ) {
        public static ShiftHandoverResponse from(ShiftHandover h) {
            BigDecimal expected = moneyOrZero(h.getTotalCodExpected());
            BigDecimal remitted = moneyOrZero(h.getTotalCodRemitted());
            BigDecimal discrepancy = h.getStatus() == ShiftHandoverStatus.OPEN
                    ? null
                    : remitted.subtract(expected).setScale(2, RoundingMode.HALF_UP);
            String shipperName = h.getShipper().getProfile() != null
                    ? h.getShipper().getProfile().getFullName()
                    : h.getShipper().getUsername();
            String receiverName = h.getReceivedByStaff() != null
                    ? (h.getReceivedByStaff().getProfile() != null
                        ? h.getReceivedByStaff().getProfile().getFullName()
                        : h.getReceivedByStaff().getUsername())
                    : null;
            return new ShiftHandoverResponse(
                    h.getId(),
                    h.getShipper().getId(),
                    h.getShipper().getUsername(),
                    shipperName,
                    h.getHub().getId(),
                    h.getHub().getCode(),
                    h.getHub().getName(),
                    h.getReceivedByStaff() != null ? h.getReceivedByStaff().getId() : null,
                    h.getReceivedByStaff() != null ? h.getReceivedByStaff().getUsername() : null,
                    receiverName,
                    h.getShiftDate(),
                    expected,
                    h.getStatus() == ShiftHandoverStatus.OPEN ? null : remitted,
                    discrepancy,
                    h.getDiscrepancyReason(),
                    h.getTotalFailedParcelsReturned(),
                    h.getStatus(),
                    h.getVersion(),
                    h.getCreatedAt(),
                    h.getConfirmedAt()
            );
        }

        private static BigDecimal moneyOrZero(BigDecimal v) {
            return (v != null ? v : BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
        }
    }

    public record ShiftHandoverDetailResponse(
            UUID id,
            UUID shipperId,
            String shipperUsername,
            String shipperFullName,
            UUID hubId,
            String hubCode,
            String hubName,
            UUID receivedByStaffId,
            String receivedByStaffUsername,
            String receivedByStaffFullName,
            LocalDate shiftDate,
            BigDecimal totalCodExpected,
            BigDecimal totalCodRemitted,
            BigDecimal discrepancyAmount,
            String discrepancyReason,
            Integer totalFailedParcelsReturned,
            ShiftHandoverStatus status,
            Long version,
            Instant createdAt,
            Instant confirmedAt,
            List<CodTransactionResponse> items
    ) {
        public static ShiftHandoverDetailResponse from(ShiftHandover h, List<CodTransaction> transactions) {
            ShiftHandoverResponse base = ShiftHandoverResponse.from(h);
            return new ShiftHandoverDetailResponse(
                    base.id(),
                    base.shipperId(),
                    base.shipperUsername(),
                    base.shipperFullName(),
                    base.hubId(),
                    base.hubCode(),
                    base.hubName(),
                    base.receivedByStaffId(),
                    base.receivedByStaffUsername(),
                    base.receivedByStaffFullName(),
                    base.shiftDate(),
                    base.totalCodExpected(),
                    base.totalCodRemitted(),
                    base.discrepancyAmount(),
                    base.discrepancyReason(),
                    base.totalFailedParcelsReturned(),
                    base.status(),
                    base.version(),
                    base.createdAt(),
                    base.confirmedAt(),
                    transactions.stream().map(CodTransactionResponse::from).toList()
            );
        }
    }

    public record CodTransactionResponse(
            UUID id,
            UUID shipmentId,
            String trackingCode,
            UUID shopId,
            UUID shipperId,
            CodTxType txType,
            BigDecimal amount,
            BigDecimal shippingFeeCollected,
            BigDecimal goodsCodAmount,
            CodTxDirection direction,
            UUID shiftHandoverId,
            UUID settlementBatchId,
            UUID actorId,
            String reason,
            UUID relatedTxId,
            Instant createdAt
    ) {
        public static CodTransactionResponse from(CodTransaction tx) {
            return new CodTransactionResponse(
                    tx.getId(),
                    tx.getShipment().getId(),
                    tx.getShipment().getTrackingCode(),
                    tx.getShop().getId(),
                    tx.getShipper() != null ? tx.getShipper().getId() : null,
                    tx.getTxType(),
                    tx.getAmount(),
                    tx.getShippingFeeCollected(),
                    tx.getGoodsCodAmount(),
                    tx.getDirection(),
                    tx.getShiftHandover() != null ? tx.getShiftHandover().getId() : null,
                    tx.getSettlementBatch() != null ? tx.getSettlementBatch().getId() : null,
                    tx.getActor() != null ? tx.getActor().getId() : null,
                    tx.getReason(),
                    tx.getRelatedTx() != null ? tx.getRelatedTx().getId() : null,
                    tx.getCreatedAt()
            );
        }
    }

    public record ShipperBalanceResponse(
            UUID shipperId,
            String shipperUsername,
            BigDecimal totalCollected,
            BigDecimal totalRemitted,
            BigDecimal holdingBalance,
            boolean hasOpenHandover
    ) {
    }

    public record ShopCodSummaryResponse(
            UUID shopId,
            BigDecimal totalGoodsCodCollected,
            BigDecimal totalGoodsCodRemitted,
            BigDecimal totalGoodsCodSettled,
            BigDecimal pendingRemittanceGoodsCod,
            BigDecimal awaitingSettlementGoodsCod,
            BigDecimal currentDebtBalance
    ) {
    }

    public record HubCodSummaryRow(
            UUID hubId,
            String hubCode,
            String hubName,
            long shipperCount,
            BigDecimal totalCollected,
            BigDecimal totalRemittedExpected,
            BigDecimal totalReceivedAtHub,
            BigDecimal pendingHandoverAmount,
            long openHandoverCount,
            long discrepancyHandoverCount,
            BigDecimal netDiscrepancyAmount
    ) {
    }

    public record ShipperCodSummaryRow(
            UUID shipperId,
            String shipperUsername,
            String shipperFullName,
            UUID hubId,
            String hubCode,
            BigDecimal totalCollected,
            BigDecimal totalRemitted,
            BigDecimal holdingBalance,
            boolean hasOpenHandover,
            UUID openHandoverId,
            BigDecimal openHandoverExpected
    ) {
    }

    public record CodFinanceSummaryResponse(
            String scope,
            UUID scopedHubId,
            BigDecimal totalCodCollected,
            BigDecimal totalCodRemittedExpected,
            BigDecimal totalCashReceivedAtHub,
            BigDecimal totalPendingHandover,
            long openHandoverCount,
            BigDecimal openHandoverAmount,
            long confirmedHandoverCount,
            long discrepancyHandoverCount,
            BigDecimal discrepancyShortageAmount,
            BigDecimal discrepancyOverageAmount,
            BigDecimal totalSettledToShop,
            long pendingSettlementBatchCount,
            BigDecimal totalShopDebtBalance,
            List<HubCodSummaryRow> hubSummaries,
            List<ShipperCodSummaryRow> shipperSummaries
    ) {
    }

    public record SettlementBatchItemResponse(
            UUID id,
            UUID shipmentId,
            String trackingCode,
            ShipmentStatus shipmentStatus,
            FeePayer feePayer,
            BigDecimal codAmount,
            BigDecimal shippingFeeDeducted,
            BigDecimal returnFeeDeducted,
            Instant createdAt
    ) {
        public static SettlementBatchItemResponse from(SettlementBatchItem item) {
            return new SettlementBatchItemResponse(
                    item.getId(),
                    item.getShipment().getId(),
                    item.getShipment().getTrackingCode(),
                    item.getShipment().getCurrentStatus(),
                    item.getShipment().getFeePayer(),
                    item.getCodAmount(),
                    item.getShippingFeeDeducted(),
                    item.getReturnFeeDeducted(),
                    item.getCreatedAt()
            );
        }
    }

    public record SettlementBatchResponse(
            UUID id,
            String code,
            UUID shopId,
            String shopUsername,
            BigDecimal totalCodCollected,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal previousDebtDeducted,
            BigDecimal netPayoutAmount,
            SettlementStatus status,
            UUID createdBy,
            Long version,
            Instant createdAt,
            Instant paidAt
    ) {
        public static SettlementBatchResponse from(SettlementBatch b) {
            return new SettlementBatchResponse(
                    b.getId(),
                    b.getCode(),
                    b.getShop().getId(),
                    b.getShop().getUsername(),
                    b.getTotalCodCollected(),
                    b.getTotalShippingFeeDeducted(),
                    b.getTotalReturnFeeDeducted(),
                    b.getPreviousDebtDeducted(),
                    b.getNetPayoutAmount(),
                    b.getStatus(),
                    b.getCreatedBy().getId(),
                    b.getVersion(),
                    b.getCreatedAt(),
                    b.getPaidAt()
            );
        }
    }

    public record SettlementBatchDetailResponse(
            UUID id,
            String code,
            UUID shopId,
            String shopUsername,
            BigDecimal totalCodCollected,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal previousDebtDeducted,
            BigDecimal netPayoutAmount,
            SettlementStatus status,
            UUID createdBy,
            Long version,
            Instant createdAt,
            Instant paidAt,
            List<SettlementBatchItemResponse> items
    ) {
        public static SettlementBatchDetailResponse from(SettlementBatch b, List<SettlementBatchItem> items) {
            return new SettlementBatchDetailResponse(
                    b.getId(),
                    b.getCode(),
                    b.getShop().getId(),
                    b.getShop().getUsername(),
                    b.getTotalCodCollected(),
                    b.getTotalShippingFeeDeducted(),
                    b.getTotalReturnFeeDeducted(),
                    b.getPreviousDebtDeducted(),
                    b.getNetPayoutAmount(),
                    b.getStatus(),
                    b.getCreatedBy().getId(),
                    b.getVersion(),
                    b.getCreatedAt(),
                    b.getPaidAt(),
                    items.stream().map(SettlementBatchItemResponse::from).toList()
            );
        }
    }
}

package com.ryan.logisticexpress.cod.dto;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.SettlementBatch;
import com.ryan.logisticexpress.cod.entity.SettlementBatchItem;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.entity.ShiftHandoverRecovery;
import com.ryan.logisticexpress.cod.enums.CodTxDirection;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.user.entity.User;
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
            UUID shopId,
            LocalDate fromDate,
            LocalDate toDate,
            Integer expectedEligibleCount,
            BigDecimal expectedNetPayout
    ) {
        public CreateSettlementBatchRequest(UUID shopId) {
            this(shopId, null, null, null, null);
        }
    }

    public record EligibleShipmentPreview(
            UUID shipmentId,
            String trackingCode,
            ShipmentStatus shipmentStatus,
            FeePayer feePayer,
            BigDecimal codAmount,
            BigDecimal shippingFeeDeducted,
            BigDecimal returnFeeDeducted,
            Instant createdAt
    ) {
    }

    public record ExcludedShipmentPreview(
            UUID shipmentId,
            String trackingCode,
            ShipmentStatus shipmentStatus,
            BigDecimal codAmount,
            String reason
    ) {
    }

    public record PendingSettlementShopRow(
            UUID shopId,
            String shopUsername,
            String shopName,
            int eligibleCount,
            BigDecimal totalCodCollected,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal previousDebtBalance,
            BigDecimal estimatedNetPayout,
            boolean missingBankAccount,
            UUID activeBatchId,
            String activeBatchCode,
            SettlementStatus activeBatchStatus
    ) {
    }

    public record SettlementPreviewResponse(
            UUID shopId,
            String shopUsername,
            String shopName,
            String bankName,
            String bankAccountNo,
            String bankAccountHolder,
            LocalDate fromDate,
            LocalDate toDate,
            int eligibleCount,
            int excludedCount,
            BigDecimal totalCodCollected,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal totalAdjustment,
            BigDecimal previousDebtDeducted,
            BigDecimal netPayoutAmount,
            boolean eligibleForPayout,
            List<String> warnings,
            List<EligibleShipmentPreview> eligibleItems,
            List<ExcludedShipmentPreview> excludedItems
    ) {
    }

    public record PaySettlementBatchRequest(
            @Size(max = 100, message = "Payment reference must be at most 100 characters")
            String paymentReference
    ) {
    }

    public record RecoverShortageRequest(
            @NotNull(message = "Số tiền thu bù là bắt buộc")
            @DecimalMin(value = "0.01", message = "Số tiền thu bù phải > 0")
            BigDecimal amount,

            @Size(max = 500, message = "Ghi chú tối đa 500 ký tự")
            String note,

            @Size(max = 100, message = "Idempotency key tối đa 100 ký tự")
            String idempotencyKey
    ) {
    }

    public record ShiftHandoverRecoveryResponse(
            UUID id,
            UUID shiftHandoverId,
            UUID shipperId,
            UUID hubId,
            BigDecimal amount,
            UUID receivedByStaffId,
            String receivedByStaffUsername,
            String receivedByStaffFullName,
            String note,
            Instant createdAt
    ) {
        public static ShiftHandoverRecoveryResponse from(ShiftHandoverRecovery r) {
            User staff = r.getReceivedByStaff();
            String staffName = staff != null
                    ? (staff.getProfile() != null ? staff.getProfile().getFullName() : staff.getUsername())
                    : null;
            return new ShiftHandoverRecoveryResponse(
                    r.getId(),
                    r.getShiftHandover().getId(),
                    r.getShipper().getId(),
                    r.getHub().getId(),
                    r.getAmount(),
                    staff != null ? staff.getId() : null,
                    staff != null ? staff.getUsername() : null,
                    staffName,
                    r.getNote(),
                    r.getCreatedAt()
            );
        }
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
            BigDecimal recoveredAmount,
            BigDecimal remainingShortageAmount,
            ShortageRecoveryStatus recoveryStatus,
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
            BigDecimal recovered = moneyOrZero(h.getRecoveredAmount());
            BigDecimal remainingShortage = moneyOrZero(h.getRemainingShortageAmount());
            ShortageRecoveryStatus recStatus = h.getRecoveryStatus() != null
                    ? h.getRecoveryStatus()
                    : ShortageRecoveryStatus.NONE;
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
                    recovered,
                    remainingShortage,
                    recStatus,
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
            BigDecimal recoveredAmount,
            BigDecimal remainingShortageAmount,
            ShortageRecoveryStatus recoveryStatus,
            BigDecimal discrepancyAmount,
            String discrepancyReason,
            Integer totalFailedParcelsReturned,
            ShiftHandoverStatus status,
            Long version,
            Instant createdAt,
            Instant confirmedAt,
            List<CodTransactionResponse> items,
            List<ShiftHandoverRecoveryResponse> recoveries
    ) {
        public static ShiftHandoverDetailResponse from(ShiftHandover h, List<CodTransaction> transactions) {
            return from(h, transactions, List.of());
        }

        public static ShiftHandoverDetailResponse from(
                ShiftHandover h,
                List<CodTransaction> transactions,
                List<ShiftHandoverRecovery> recoveries
        ) {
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
                    base.recoveredAmount(),
                    base.remainingShortageAmount(),
                    base.recoveryStatus(),
                    base.discrepancyAmount(),
                    base.discrepancyReason(),
                    base.totalFailedParcelsReturned(),
                    base.status(),
                    base.version(),
                    base.createdAt(),
                    base.confirmedAt(),
                    transactions.stream().map(CodTransactionResponse::from).toList(),
                    recoveries != null ? recoveries.stream().map(ShiftHandoverRecoveryResponse::from).toList() : List.of()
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
            BigDecimal unremittedBalance,
            BigDecimal outstandingShortage,
            BigDecimal overageAmount,
            boolean hasOpenHandover
    ) {
        public ShipperBalanceResponse(
                UUID shipperId,
                String shipperUsername,
                BigDecimal totalCollected,
                BigDecimal totalRemitted,
                BigDecimal holdingBalance,
                boolean hasOpenHandover
        ) {
            this(shipperId, shipperUsername, totalCollected, totalRemitted, holdingBalance,
                    holdingBalance, BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP),
                    BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP), hasOpenHandover);
        }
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
            BigDecimal unremittedBalance,
            BigDecimal outstandingShortage,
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
            BigDecimal totalGoodsCodSettled,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal totalNetPayoutPaidToShop,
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
            String createdByUsername,
            UUID confirmedBy,
            String confirmedByUsername,
            Instant confirmedAt,
            UUID paidBy,
            String paidByUsername,
            Long version,
            Instant createdAt,
            Instant paidAt,
            String paymentReference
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
                    b.getCreatedBy() != null ? b.getCreatedBy().getId() : null,
                    b.getCreatedBy() != null ? b.getCreatedBy().getUsername() : null,
                    b.getConfirmedBy() != null ? b.getConfirmedBy().getId() : null,
                    b.getConfirmedBy() != null ? b.getConfirmedBy().getUsername() : null,
                    b.getConfirmedAt(),
                    b.getPaidBy() != null ? b.getPaidBy().getId() : null,
                    b.getPaidBy() != null ? b.getPaidBy().getUsername() : null,
                    b.getVersion(),
                    b.getCreatedAt(),
                    b.getPaidAt(),
                    b.getPaymentReference()
            );
        }
    }

    public record SettlementBatchDetailResponse(
            UUID id,
            String code,
            UUID shopId,
            String shopUsername,
            String shopName,
            String bankName,
            String bankAccountNo,
            String bankAccountHolder,
            BigDecimal totalCodCollected,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal previousDebtDeducted,
            BigDecimal netPayoutAmount,
            SettlementStatus status,
            UUID createdBy,
            String createdByUsername,
            UUID confirmedBy,
            String confirmedByUsername,
            Instant confirmedAt,
            UUID paidBy,
            String paidByUsername,
            Long version,
            Instant createdAt,
            Instant paidAt,
            String paymentReference,
            List<SettlementBatchItemResponse> items
    ) {
        public static SettlementBatchDetailResponse from(SettlementBatch b, List<SettlementBatchItem> items) {
            var sp = b.getShop() != null ? b.getShop().getShopProfile() : null;
            return new SettlementBatchDetailResponse(
                    b.getId(),
                    b.getCode(),
                    b.getShop().getId(),
                    b.getShop().getUsername(),
                    sp != null ? sp.getShopName() : b.getShop().getUsername(),
                    sp != null ? sp.getBankName() : null,
                    sp != null ? sp.getBankAccountNo() : null,
                    sp != null ? sp.getBankAccountHolder() : null,
                    b.getTotalCodCollected(),
                    b.getTotalShippingFeeDeducted(),
                    b.getTotalReturnFeeDeducted(),
                    b.getPreviousDebtDeducted(),
                    b.getNetPayoutAmount(),
                    b.getStatus(),
                    b.getCreatedBy() != null ? b.getCreatedBy().getId() : null,
                    b.getCreatedBy() != null ? b.getCreatedBy().getUsername() : null,
                    b.getConfirmedBy() != null ? b.getConfirmedBy().getId() : null,
                    b.getConfirmedBy() != null ? b.getConfirmedBy().getUsername() : null,
                    b.getConfirmedAt(),
                    b.getPaidBy() != null ? b.getPaidBy().getId() : null,
                    b.getPaidBy() != null ? b.getPaidBy().getUsername() : null,
                    b.getVersion(),
                    b.getCreatedAt(),
                    b.getPaidAt(),
                    b.getPaymentReference(),
                    items.stream().map(SettlementBatchItemResponse::from).toList()
            );
        }
    }
}

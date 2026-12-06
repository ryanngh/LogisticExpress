package com.ryan.logisticexpress.cod.service;

import com.ryan.logisticexpress.analytics.service.OpsDashboardRealtimePublisher;
import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRepository;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.service.UserService;
import jakarta.persistence.criteria.Predicate;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
public class CodLedgerService {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final BigDecimal ZERO_MONEY = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);

    private final CodTransactionRepository codTransactionRepository;
    private final ShiftHandoverRepository shiftHandoverRepository;
    private final UserService userService;
    private final HubOperationService hubOperationService;
    private final TransactionTemplate transactionTemplate;
    private final OpsDashboardRealtimePublisher realtimePublisher;

    public CodLedgerService(
            CodTransactionRepository codTransactionRepository,
            ShiftHandoverRepository shiftHandoverRepository,
            UserService userService,
            HubOperationService hubOperationService,
            TransactionTemplate transactionTemplate
    ) {
        this(codTransactionRepository, shiftHandoverRepository, userService, hubOperationService, transactionTemplate, null);
    }

    @Autowired
    public CodLedgerService(
            CodTransactionRepository codTransactionRepository,
            ShiftHandoverRepository shiftHandoverRepository,
            UserService userService,
            HubOperationService hubOperationService,
            TransactionTemplate transactionTemplate,
            @Autowired(required = false) OpsDashboardRealtimePublisher realtimePublisher
    ) {
        this.codTransactionRepository = codTransactionRepository;
        this.shiftHandoverRepository = shiftHandoverRepository;
        this.userService = userService;
        this.hubOperationService = hubOperationService;
        this.transactionTemplate = transactionTemplate;
        this.realtimePublisher = realtimePublisher;
    }

    @Transactional(readOnly = true)
    public void assertNoOpenShiftHandover(UUID shipperId) {
        if (shiftHandoverRepository.existsByShipperIdAndStatus(shipperId, ShiftHandoverStatus.OPEN)) {
            throw new ConflictException(
                    "SHIFT_HANDOVER_OPEN",
                    "Cannot confirm new delivery while an open shift handover exists for this shipper"
            );
        }
    }

    @Transactional
    public CodTransaction recordCollectedOnDelivery(Shipment deliveredShipment, User shipper) {
        if (deliveredShipment.getAmountToCollect() == null
                || deliveredShipment.getAmountToCollect().compareTo(BigDecimal.ZERO) <= 0) {
            return null;
        }

        BigDecimal amount = money(deliveredShipment.getAmountToCollect());
        BigDecimal shippingFeeCollected = deliveredShipment.getFeePayer() == FeePayer.RECEIVER
                ? money(deliveredShipment.getShippingFee())
                : ZERO_MONEY;

        CodTransaction tx = CodTransaction.builder()
                .shipment(deliveredShipment)
                .shop(deliveredShipment.getShop())
                .shipper(shipper)
                .txType(CodTxType.COLLECTED_FROM_RECEIVER)
                .amount(amount)
                .shippingFeeCollected(shippingFeeCollected)
                .direction(null)
                .shiftHandover(null)
                .settlementBatch(null)
                .actor(shipper)
                .build();

        CodTransaction savedTx = codTransactionRepository.saveAndFlush(tx);
        if (realtimePublisher != null) {
            realtimePublisher.publishCodUpdated(
                    "COD_COLLECTED",
                    deliveredShipment.getTrackingCode(),
                    deliveredShipment.getDestHub() != null ? deliveredShipment.getDestHub().getId() : null,
                    amount,
                    "ROLE_SHIPPER",
                    "Shipper thu hộ COD đơn " + deliveredShipment.getTrackingCode()
            );
        }
        return savedTx;
    }

    public ShiftHandoverResponse openShiftHandover(OpenShiftHandoverRequest request, UUID shipperUserId) {
        try {
            return transactionTemplate.execute(status -> openShiftHandoverInTx(request, shipperUserId));
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException(
                    "SHIFT_HANDOVER_ALREADY_EXISTS",
                    "An open shift handover or a handover for this shift date already exists"
            );
        }
    }

    private ShiftHandoverResponse openShiftHandoverInTx(OpenShiftHandoverRequest request, UUID shipperUserId) {
        User shipper = userService.getUserEntityById(shipperUserId);
        if (!shipper.hasRole(Role.ROLE_SHIPPER)) {
            throw new ForbiddenException("NOT_A_SHIPPER", "Only shippers can open a shift handover");
        }

        Hub hub = resolveShipperHub(shipper, request != null ? request.hubId() : null);
        LocalDate shiftDate = (request != null && request.shiftDate() != null)
                ? request.shiftDate()
                : LocalDate.now(VN_ZONE);

        List<CodTransaction> unremitted = codTransactionRepository.findUnremittedCollectedByShipperId(
                shipperUserId,
                CodTxType.COLLECTED_FROM_RECEIVER,
                CodTxType.REMITTED_TO_HUB,
                ShipmentStatus.DELIVERED
        );
        BigDecimal totalExpected = sumAmounts(unremitted);

        ShiftHandover handover = ShiftHandover.builder()
                .shipper(shipper)
                .hub(hub)
                .receivedByStaff(null)
                .shiftDate(shiftDate)
                .totalCodExpected(totalExpected)
                .totalCodRemitted(ZERO_MONEY)
                .totalFailedParcelsReturned(0)
                .status(ShiftHandoverStatus.OPEN)
                .build();

        ShiftHandover saved = shiftHandoverRepository.saveAndFlush(handover);
        return ShiftHandoverResponse.from(saved);
    }

    public ShiftHandoverResponse confirmShiftHandover(
            UUID handoverId,
            ConfirmShiftHandoverRequest request,
            UUID staffUserId
    ) {
        BigDecimal remitted = money(request.totalCodRemitted());
        try {
            return transactionTemplate.execute(status -> confirmShiftHandoverInTx(handoverId, request, remitted, staffUserId));
        } catch (DataIntegrityViolationException ex) {
            ShiftHandoverResponse replayed = findConfirmedReplay(handoverId, remitted);
            if (replayed != null) {
                return replayed;
            }
            throw new ConflictException(
                    "SHIFT_HANDOVER_CONFLICT",
                    "Shift handover confirmation conflicted with a concurrent operation"
            );
        }
    }

    private ShiftHandoverResponse confirmShiftHandoverInTx(
            UUID handoverId,
            ConfirmShiftHandoverRequest request,
            BigDecimal remitted,
            UUID staffUserId
    ) {
        ShiftHandover handover = shiftHandoverRepository.findWithDetailsById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));
        User staff = userService.getUserEntityById(staffUserId);
        assertHandoverStaffAccess(staff, handover.getHub());

        if (handover.getStatus() == ShiftHandoverStatus.CONFIRMED) {
            if (money(handover.getTotalCodRemitted()).compareTo(remitted) == 0) {
                return ShiftHandoverResponse.from(handover);
            }
            throw new ConflictException(
                    "SHIFT_HANDOVER_ALREADY_CONFIRMED",
                    "Shift handover was already confirmed with a different remitted amount"
            );
        }

        List<CodTransaction> unremitted = codTransactionRepository.findUnremittedCollectedByShipperId(
                handover.getShipper().getId(),
                CodTxType.COLLECTED_FROM_RECEIVER,
                CodTxType.REMITTED_TO_HUB,
                ShipmentStatus.DELIVERED
        );
        BigDecimal recalculatedExpected = sumAmounts(unremitted);
        if (recalculatedExpected.compareTo(money(handover.getTotalCodExpected())) != 0) {
            throw new ConflictException(
                    "EXPECTED_COD_CHANGED",
                    "Expected COD total changed since shift handover was opened"
            );
        }
        if (remitted.compareTo(recalculatedExpected) != 0) {
            throw new BadRequestException(
                    "COD_REMITTED_MISMATCH",
                    "Remitted COD amount (" + remitted + ") must equal expected COD amount (" + recalculatedExpected + ")"
            );
        }

        int failedReturned = request.totalFailedParcelsReturned() != null
                ? request.totalFailedParcelsReturned()
                : 0;

        int affected = shiftHandoverRepository.confirmOpenHandover(
                handover.getId(),
                ShiftHandoverStatus.OPEN,
                ShiftHandoverStatus.CONFIRMED,
                request.version(),
                remitted,
                failedReturned,
                staff
        );

        if (affected != 1) {
            ShiftHandover latest = shiftHandoverRepository.findWithDetailsById(handoverId)
                    .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));
            if (latest.getStatus() == ShiftHandoverStatus.CONFIRMED
                    && money(latest.getTotalCodRemitted()).compareTo(remitted) == 0) {
                return ShiftHandoverResponse.from(latest);
            }
            throw new ConflictException(
                    "SHIFT_HANDOVER_CONFLICT",
                    "Shift handover was modified concurrently or version does not match"
            );
        }

        ShiftHandover confirmed = shiftHandoverRepository.findWithDetailsById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));

        if (!unremitted.isEmpty()) {
            List<CodTransaction> remittedTxs = unremitted.stream()
                    .map(collected -> CodTransaction.builder()
                            .shipment(collected.getShipment())
                            .shop(collected.getShop())
                            .shipper(confirmed.getShipper())
                            .txType(CodTxType.REMITTED_TO_HUB)
                            .amount(money(collected.getAmount()))
                            .shippingFeeCollected(money(collected.getShippingFeeCollected()))
                            .direction(null)
                            .shiftHandover(confirmed)
                            .settlementBatch(null)
                            .actor(confirmed.getReceivedByStaff())
                            .build())
                    .toList();
            codTransactionRepository.saveAllAndFlush(remittedTxs);
        }

        if (realtimePublisher != null) {
            realtimePublisher.publishCodUpdated(
                    "COD_REMITTED",
                    null,
                    confirmed.getHub() != null ? confirmed.getHub().getId() : null,
                    remitted,
                    "ROLE_ACCOUNTANT",
                    "Xác nhận nộp quỹ COD cuối ca (" + remitted + " đ)"
            );
        }

        return ShiftHandoverResponse.from(confirmed);
    }

    private ShiftHandoverResponse findConfirmedReplay(UUID handoverId, BigDecimal remitted) {
        return transactionTemplate.execute(status -> shiftHandoverRepository.findWithDetailsById(handoverId)
                .filter(h -> h.getStatus() == ShiftHandoverStatus.CONFIRMED
                        && money(h.getTotalCodRemitted()).compareTo(remitted) == 0)
                .map(ShiftHandoverResponse::from)
                .orElse(null));
    }

    @Transactional(readOnly = true)
    public ShiftHandoverResponse getHandoverById(UUID handoverId, UUID actorUserId, boolean isOps) {
        ShiftHandover handover = shiftHandoverRepository.findWithDetailsById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));
        if (!isOps) {
            if (!handover.getShipper().getId().equals(actorUserId)) {
                throw new ForbiddenException("ACCESS_DENIED", "You do not have permission to view this shift handover");
            }
        } else {
            User actor = userService.getUserEntityById(actorUserId);
            assertHandoverViewAccess(actor, handover.getHub());
        }
        return ShiftHandoverResponse.from(handover);
    }

    @Transactional(readOnly = true)
    public Page<ShiftHandoverResponse> listHandoversForShipper(UUID shipperUserId, Pageable pageable) {
        Specification<ShiftHandover> spec = (root, query, cb) -> cb.equal(root.get("shipper").get("id"), shipperUserId);
        return shiftHandoverRepository.findAll(spec, pageable).map(ShiftHandoverResponse::from);
    }

    @Transactional(readOnly = true)
    public Page<ShiftHandoverResponse> listHandoversForOps(
            UUID hubId,
            UUID shipperId,
            ShiftHandoverStatus status,
            LocalDate shiftDate,
            UUID actorUserId,
            Pageable pageable
    ) {
        User actor = userService.getUserEntityById(actorUserId);
        UUID effectiveHubId = resolveReadableHubFilter(actor, hubId);

        Specification<ShiftHandover> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            if (effectiveHubId != null) {
                predicates.add(cb.equal(root.get("hub").get("id"), effectiveHubId));
            }
            if (shipperId != null) {
                predicates.add(cb.equal(root.get("shipper").get("id"), shipperId));
            }
            if (status != null) {
                predicates.add(cb.equal(root.get("status"), status));
            }
            if (shiftDate != null) {
                predicates.add(cb.equal(root.get("shiftDate"), shiftDate));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };

        return shiftHandoverRepository.findAll(spec, pageable).map(ShiftHandoverResponse::from);
    }

    @Transactional(readOnly = true)
    public ShipperBalanceResponse getShipperBalance(UUID shipperId, UUID actorUserId, boolean isOps) {
        if (!isOps && !shipperId.equals(actorUserId)) {
            throw new ForbiddenException("ACCESS_DENIED", "Shippers can only view their own COD balance");
        }
        User shipper = userService.getUserEntityById(shipperId);
        if (!shipper.hasRole(Role.ROLE_SHIPPER)) {
            throw new BadRequestException("INVALID_SHIPPER", "Target user is not a shipper");
        }
        if (isOps && shipper.getStaffProfile() != null && shipper.getStaffProfile().getHubId() != null) {
            User actor = userService.getUserEntityById(actorUserId);
            Hub shipperHub = hubOperationService.getHubOrThrow(shipper.getStaffProfile().getHubId());
            assertHandoverViewAccess(actor, shipperHub);
        }

        BigDecimal totalCollected = money(codTransactionRepository.sumAmountByShipperIdAndTxType(
                shipperId, CodTxType.COLLECTED_FROM_RECEIVER));
        BigDecimal totalRemitted = money(codTransactionRepository.sumAmountByShipperIdAndTxType(
                shipperId, CodTxType.REMITTED_TO_HUB));
        BigDecimal holdingBalance = money(totalCollected.subtract(totalRemitted));
        boolean hasOpen = shiftHandoverRepository.existsByShipperIdAndStatus(shipperId, ShiftHandoverStatus.OPEN);

        return new ShipperBalanceResponse(
                shipper.getId(),
                shipper.getUsername(),
                totalCollected,
                totalRemitted,
                holdingBalance,
                hasOpen
        );
    }

    @Transactional(readOnly = true)
    public ShopCodSummaryResponse getShopCodSummary(UUID shopUserId) {
        ShopProfile profile = userService.getShopProfileEntityOrThrow(shopUserId);
        BigDecimal collected = money(codTransactionRepository.sumGoodsCodByShopIdAndTxType(
                shopUserId, CodTxType.COLLECTED_FROM_RECEIVER));
        BigDecimal remitted = money(codTransactionRepository.sumGoodsCodByShopIdAndTxType(
                shopUserId, CodTxType.REMITTED_TO_HUB));
        BigDecimal settled = money(codTransactionRepository.sumGoodsCodByShopIdAndTxType(
                shopUserId, CodTxType.SETTLED_TO_SHOP));

        BigDecimal pendingRemittance = money(collected.subtract(remitted));
        BigDecimal awaitingSettlement = money(remitted.subtract(settled));

        return new ShopCodSummaryResponse(
                shopUserId,
                collected,
                remitted,
                settled,
                pendingRemittance,
                awaitingSettlement,
                money(profile.getDebtBalance())
        );
    }

    @Transactional(readOnly = true)
    public Page<CodTransactionResponse> searchLedger(
            UUID shopId,
            UUID shipperId,
            UUID shipmentId,
            CodTxType txType,
            LocalDate fromDate,
            LocalDate toDate,
            Pageable pageable
    ) {
        Specification<CodTransaction> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            if (shopId != null) {
                predicates.add(cb.equal(root.get("shop").get("id"), shopId));
            }
            if (shipperId != null) {
                predicates.add(cb.equal(root.get("shipper").get("id"), shipperId));
            }
            if (shipmentId != null) {
                predicates.add(cb.equal(root.get("shipment").get("id"), shipmentId));
            }
            if (txType != null) {
                predicates.add(cb.equal(root.get("txType"), txType));
            }
            if (fromDate != null) {
                Instant start = fromDate.atStartOfDay(VN_ZONE).toInstant();
                predicates.add(cb.greaterThanOrEqualTo(root.get("createdAt"), start));
            }
            if (toDate != null) {
                Instant endExclusive = toDate.plusDays(1).atStartOfDay(VN_ZONE).toInstant();
                predicates.add(cb.lessThan(root.get("createdAt"), endExclusive));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };

        return codTransactionRepository.findAll(spec, pageable).map(CodTransactionResponse::from);
    }

    private Hub resolveShipperHub(User shipper, UUID requestedHubId) {
        UUID assignedHubId = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getHubId() : null;
        if (assignedHubId != null) {
            if (requestedHubId != null && !assignedHubId.equals(requestedHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "Shipper can only open handover at their assigned hub");
            }
            return hubOperationService.getHubOrThrow(assignedHubId);
        }
        if (requestedHubId == null) {
            throw new BadRequestException("MISSING_HUB", "Hub ID is required to open shift handover");
        }
        return hubOperationService.getHubOrThrow(requestedHubId);
    }

    private void assertHandoverStaffAccess(User staff, Hub handoverHub) {
        if (!staff.hasRole(Role.ROLE_ACCOUNTANT)) {
            throw new ForbiddenException("SOD_ACCOUNTANT_REQUIRED", "Only ACCOUNTANT can confirm COD shift handovers");
        }
    }

    private void assertHandoverViewAccess(User actor, Hub targetHub) {
        if (actor.hasRole(Role.ROLE_ADMIN) || actor.hasRole(Role.ROLE_ACCOUNTANT)) {
            return;
        }
        if (actor.getStaffProfile() == null || !targetHub.getId().equals(actor.getStaffProfile().getHubId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to hub " + targetHub.getCode());
        }
    }

    private UUID resolveReadableHubFilter(User actor, UUID requestedHubId) {
        if (actor.hasRole(Role.ROLE_ADMIN) || actor.hasRole(Role.ROLE_ACCOUNTANT)) {
            return requestedHubId;
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId == null) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Staff is not assigned to any hub");
        }
        if (requestedHubId != null && !requestedHubId.equals(staffHubId)) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Staff can only query handovers at their assigned hub");
        }
        return staffHubId;
    }

    private BigDecimal sumAmounts(List<CodTransaction> transactions) {
        BigDecimal total = ZERO_MONEY;
        for (CodTransaction tx : transactions) {
            total = total.add(money(tx.getAmount()));
        }
        return money(total);
    }

    private BigDecimal money(BigDecimal value) {
        return (value != null ? value : BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
    }
}

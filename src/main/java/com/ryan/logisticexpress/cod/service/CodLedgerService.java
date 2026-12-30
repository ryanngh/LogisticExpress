package com.ryan.logisticexpress.cod.service;

import com.ryan.logisticexpress.analytics.service.OpsDashboardRealtimePublisher;
import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.entity.ShiftHandoverItem;
import com.ryan.logisticexpress.cod.entity.ShiftHandoverRecovery;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverItemRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRecoveryRepository;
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
import jakarta.persistence.criteria.Join;
import jakarta.persistence.criteria.JoinType;
import jakarta.persistence.criteria.Predicate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.jdbc.core.JdbcTemplate;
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
    private final ShiftHandoverRecoveryRepository shiftHandoverRecoveryRepository;
    private final ShiftHandoverItemRepository shiftHandoverItemRepository;
    private final UserService userService;
    private final HubOperationService hubOperationService;
    private final TransactionTemplate transactionTemplate;
    private final OpsDashboardRealtimePublisher realtimePublisher;
    private final JdbcTemplate jdbcTemplate;

    public CodLedgerService(
            CodTransactionRepository codTransactionRepository,
            ShiftHandoverRepository shiftHandoverRepository,
            UserService userService,
            HubOperationService hubOperationService,
            TransactionTemplate transactionTemplate
    ) {
        this(codTransactionRepository, shiftHandoverRepository, null, null, userService, hubOperationService, transactionTemplate, null, null);
    }

    public CodLedgerService(
            CodTransactionRepository codTransactionRepository,
            ShiftHandoverRepository shiftHandoverRepository,
            ShiftHandoverRecoveryRepository shiftHandoverRecoveryRepository,
            UserService userService,
            HubOperationService hubOperationService,
            TransactionTemplate transactionTemplate,
            OpsDashboardRealtimePublisher realtimePublisher,
            JdbcTemplate jdbcTemplate
    ) {
        this(codTransactionRepository, shiftHandoverRepository, shiftHandoverRecoveryRepository, null,
                userService, hubOperationService, transactionTemplate, realtimePublisher, jdbcTemplate);
    }

    @Autowired
    public CodLedgerService(
            CodTransactionRepository codTransactionRepository,
            ShiftHandoverRepository shiftHandoverRepository,
            @Autowired(required = false) ShiftHandoverRecoveryRepository shiftHandoverRecoveryRepository,
            @Autowired(required = false) ShiftHandoverItemRepository shiftHandoverItemRepository,
            UserService userService,
            HubOperationService hubOperationService,
            TransactionTemplate transactionTemplate,
            @Autowired(required = false) OpsDashboardRealtimePublisher realtimePublisher,
            @Autowired(required = false) JdbcTemplate jdbcTemplate
    ) {
        this.codTransactionRepository = codTransactionRepository;
        this.shiftHandoverRepository = shiftHandoverRepository;
        this.shiftHandoverRecoveryRepository = shiftHandoverRecoveryRepository;
        this.shiftHandoverItemRepository = shiftHandoverItemRepository;
        this.userService = userService;
        this.hubOperationService = hubOperationService;
        this.transactionTemplate = transactionTemplate;
        this.realtimePublisher = realtimePublisher;
        this.jdbcTemplate = jdbcTemplate;
    }

    @Transactional(readOnly = true)
    public boolean hasOpenShiftHandover(UUID shipperId) {
        return shiftHandoverRepository.existsByShipperIdAndStatus(shipperId, ShiftHandoverStatus.OPEN);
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
                    "Đang có phiếu bàn giao tiền mặt ở trạng thái chờ xác nhận"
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

        List<CodTransaction> unremitted = shiftHandoverItemRepository != null
                ? codTransactionRepository.findUnboundCollectedByShipperId(
                        shipperUserId,
                        CodTxType.COLLECTED_FROM_RECEIVER,
                        CodTxType.REMITTED_TO_HUB,
                        ShipmentStatus.DELIVERED
                )
                : codTransactionRepository.findUnremittedCollectedByShipperId(
                        shipperUserId,
                        CodTxType.COLLECTED_FROM_RECEIVER,
                        CodTxType.REMITTED_TO_HUB,
                        ShipmentStatus.DELIVERED
                );
        BigDecimal totalExpected = sumAmounts(unremitted);
        if (unremitted.isEmpty() || totalExpected.compareTo(BigDecimal.ZERO) <= 0) {
            throw new BadRequestException(
                    "NO_UNREMITTED_COD",
                    "Không có đơn hàng COD nào chờ nộp tiền để tạo phiếu"
            );
        }

        ShiftHandover handover = ShiftHandover.builder()
                .shipper(shipper)
                .hub(hub)
                .receivedByStaff(null)
                .shiftDate(shiftDate)
                .totalCodExpected(totalExpected)
                .totalCodRemitted(ZERO_MONEY)
                .totalFailedParcelsReturned(0)
                .status(ShiftHandoverStatus.OPEN)
                .confirmedAt(null)
                .discrepancyReason(null)
                .build();

        ShiftHandover saved = shiftHandoverRepository.saveAndFlush(handover);
        if (shiftHandoverItemRepository != null) {
            List<ShiftHandoverItem> items = unremitted.stream()
                    .map(collected -> ShiftHandoverItem.builder()
                            .shiftHandover(saved)
                            .shipment(collected.getShipment())
                            .collectedTx(collected)
                            .build())
                    .toList();
            shiftHandoverItemRepository.saveAllAndFlush(items);
        }
        return ShiftHandoverResponse.from(saved);
    }

    public ShiftHandoverResponse confirmShiftHandover(
            UUID handoverId,
            ConfirmShiftHandoverRequest request,
            UUID staffUserId
    ) {
        if (request == null || request.totalCodRemitted() == null
                || request.totalCodRemitted().compareTo(BigDecimal.ZERO) < 0) {
            throw new BadRequestException("INVALID_REMITTED_AMOUNT", "Số tiền thực nhận phải >= 0");
        }
        BigDecimal remitted = money(request.totalCodRemitted());
        try {
            return transactionTemplate.execute(status -> confirmShiftHandoverInTx(handoverId, request, remitted, staffUserId));
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException(
                    "SHIFT_HANDOVER_CONFLICT",
                    "Xác nhận bàn giao tiền mặt bị xung đột đồng thời hoặc đã được xử lý"
            );
        }
    }

    private ShiftHandoverResponse confirmShiftHandoverInTx(
            UUID handoverId,
            ConfirmShiftHandoverRequest request,
            BigDecimal remitted,
            UUID staffUserId
    ) {
        User staff = userService.getUserEntityById(staffUserId);
        UserService.FinanceAccess access = UserService.requireHubFinanceAccess(staff);

        ShiftHandover handover = shiftHandoverRepository.findWithDetailsById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));

        if (handover.getShipper().getId().equals(staffUserId)) {
            throw new ForbiddenException("SELF_CONFIRMATION_FORBIDDEN", "Shipper không được tự xác nhận phiếu nộp tiền của mình");
        }

        if (!access.hubId().equals(handover.getHub().getId())) {
            throw new ForbiddenException(
                    "HUB_ACCESS_DENIED",
                    "Thu ngân Hub không được xác nhận phiếu nộp tiền của Hub khác"
            );
        }

        if (handover.getStatus() != ShiftHandoverStatus.OPEN) {
            throw new ConflictException(
                    "SHIFT_HANDOVER_ALREADY_CONFIRMED",
                    "Phiếu bàn giao tiền mặt này đã được xác nhận trước đó"
            );
        }

        List<CodTransaction> unremitted = shiftHandoverItemRepository != null
                ? shiftHandoverItemRepository.findCollectedTransactionsByHandoverId(handoverId)
                : List.of();
        boolean fallbackUnbound = unremitted.isEmpty();
        if (fallbackUnbound) {
            unremitted = shiftHandoverItemRepository != null
                    ? codTransactionRepository.findUnboundCollectedByShipperId(
                            handover.getShipper().getId(),
                            CodTxType.COLLECTED_FROM_RECEIVER,
                            CodTxType.REMITTED_TO_HUB,
                            ShipmentStatus.DELIVERED
                    )
                    : codTransactionRepository.findUnremittedCollectedByShipperId(
                            handover.getShipper().getId(),
                            CodTxType.COLLECTED_FROM_RECEIVER,
                            CodTxType.REMITTED_TO_HUB,
                            ShipmentStatus.DELIVERED
                    );
        }
        boolean allDelivered = unremitted.stream()
                .allMatch(tx -> tx.getShipment() != null && tx.getShipment().getCurrentStatus() == ShipmentStatus.DELIVERED);
        BigDecimal recalculatedExpected = sumAmounts(unremitted);
        if (!allDelivered || recalculatedExpected.compareTo(money(handover.getTotalCodExpected())) != 0) {
            throw new ConflictException(
                    "EXPECTED_COD_CHANGED",
                    "Số tiền COD dự kiến đã thay đổi từ lúc mở phiếu"
            );
        }

        BigDecimal diff = money(remitted.subtract(recalculatedExpected));
        ShiftHandoverStatus targetStatus;
        String cleanReason;
        if (diff.compareTo(BigDecimal.ZERO) == 0) {
            targetStatus = ShiftHandoverStatus.CONFIRMED;
            cleanReason = null;
        } else {
            String rawReason = request.discrepancyReason();
            if (rawReason == null || rawReason.trim().length() < 3) {
                throw new BadRequestException(
                        "DISCREPANCY_REASON_REQUIRED",
                        "Bắt buộc nhập lý do chênh lệch (tối thiểu 3 ký tự) khi tiền thực nhận khác tiền dự kiến"
                );
            }
            targetStatus = ShiftHandoverStatus.DISCREPANCY;
            cleanReason = rawReason.trim();
        }

        int failedReturned = request.totalFailedParcelsReturned() != null
                ? request.totalFailedParcelsReturned()
                : 0;
        Instant confirmedAt = Instant.now();
        ShortageRecoveryStatus recoveryStatus = diff.compareTo(BigDecimal.ZERO) < 0
                ? ShortageRecoveryStatus.PENDING_RECOVERY
                : ShortageRecoveryStatus.NONE;

        int affected = shiftHandoverRepository.confirmOpenHandover(
                handover.getId(),
                ShiftHandoverStatus.OPEN,
                targetStatus,
                request.version(),
                remitted,
                failedReturned,
                staff,
                confirmedAt,
                cleanReason,
                recoveryStatus
        );

        if (affected != 1) {
            throw new ConflictException(
                    "SHIFT_HANDOVER_ALREADY_CONFIRMED",
                    "Phiếu bàn giao tiền mặt đã được xác nhận hoặc thay đổi đồng thời"
            );
        }

        ShiftHandover confirmed = shiftHandoverRepository.findWithDetailsById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));

        if (fallbackUnbound && shiftHandoverItemRepository != null && !unremitted.isEmpty()) {
            List<ShiftHandoverItem> boundItems = unremitted.stream()
                    .map(collected -> ShiftHandoverItem.builder()
                            .shiftHandover(confirmed)
                            .shipment(collected.getShipment())
                            .collectedTx(collected)
                            .build())
                    .toList();
            shiftHandoverItemRepository.saveAllAndFlush(boundItems);
        }

        // PA A: Only post REMITTED_TO_HUB when full cash is received (diff >= 0).
        // When short (diff < 0), items stay locked in shift_handover_items and REMITTED_TO_HUB is deferred until RECOVERED.
        if (!unremitted.isEmpty() && diff.compareTo(BigDecimal.ZERO) >= 0) {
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
            String note = targetStatus == ShiftHandoverStatus.DISCREPANCY
                    ? "Xác nhận nộp quỹ COD có chênh lệch (" + remitted + " đ / dự kiến " + recalculatedExpected + " đ)"
                    : "Xác nhận nộp quỹ COD cuối ca (" + remitted + " đ)";
            realtimePublisher.publishCodUpdated(
                    targetStatus == ShiftHandoverStatus.DISCREPANCY ? "COD_DISCREPANCY" : "COD_REMITTED",
                    null,
                    confirmed.getHub() != null ? confirmed.getHub().getId() : null,
                    remitted,
                    "ROLE_ACCOUNTANT",
                    note
            );
        }

        return ShiftHandoverResponse.from(confirmed);
    }

    public ShiftHandoverDetailResponse recoverShiftShortage(
            UUID handoverId,
            RecoverShortageRequest request,
            UUID staffUserId
    ) {
        if (request == null || request.amount() == null || request.amount().compareTo(BigDecimal.ZERO) <= 0) {
            throw new BadRequestException("INVALID_RECOVERY_AMOUNT", "Số tiền thu bù phải > 0");
        }
        BigDecimal amount = money(request.amount());
        try {
            return transactionTemplate.execute(status -> recoverShiftShortageInTx(handoverId, request, amount, staffUserId));
        } catch (DataIntegrityViolationException ex) {
            String idemKey = normalizeKey(request.idempotencyKey());
            if (idemKey != null && shiftHandoverRecoveryRepository != null
                    && shiftHandoverRecoveryRepository.findByShiftHandoverIdAndIdempotencyKey(handoverId, idemKey).isPresent()) {
                return getHandoverDetailById(handoverId, staffUserId, true);
            }
            throw new ConflictException(
                    "SHORTAGE_RECOVERY_CONFLICT",
                    "Xung đột đồng thời khi ghi nhận thu bù thiếu hụt. Vui lòng kiểm tra lại số tiền còn thiếu."
            );
        }
    }

    private ShiftHandoverDetailResponse recoverShiftShortageInTx(
            UUID handoverId,
            RecoverShortageRequest request,
            BigDecimal amount,
            UUID staffUserId
    ) {
        User staff = userService.getUserEntityById(staffUserId);
        UserService.FinanceAccess access = UserService.requireHubFinanceAccess(staff);

        ShiftHandover handover = shiftHandoverRepository.findForUpdateById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));

        if (handover.getShipper().getId().equals(staffUserId)) {
            throw new ForbiddenException("SELF_CONFIRMATION_FORBIDDEN", "Shipper không được tự xác nhận thu bù tiền mặt của mình");
        }
        if (!access.hubId().equals(handover.getHub().getId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Thu ngân Hub không được thu bù thiếu hụt cho Hub khác");
        }
        if (handover.getStatus() != ShiftHandoverStatus.DISCREPANCY
                || handover.getInitialShortageAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw new ConflictException("NO_SHORTAGE_TO_RECOVER", "Phiếu bàn giao này không có khoản thiếu hụt cần thu hồi");
        }

        String idemKey = normalizeKey(request.idempotencyKey());
        if (idemKey != null && shiftHandoverRecoveryRepository != null
                && shiftHandoverRecoveryRepository.findByShiftHandoverIdAndIdempotencyKey(handoverId, idemKey).isPresent()) {
            ShiftHandover reloaded = shiftHandoverRepository.findWithDetailsById(handoverId).orElse(handover);
            return buildHandoverDetail(reloaded);
        }

        BigDecimal remaining = money(handover.getRemainingShortageAmount());
        if (remaining.compareTo(BigDecimal.ZERO) <= 0 || handover.getRecoveryStatus() == ShortageRecoveryStatus.RECOVERED) {
            throw new ConflictException("SHORTAGE_ALREADY_RECOVERED", "Khoản thiếu hụt của phiếu này đã được thu bù đầy đủ");
        }
        if (amount.compareTo(remaining) > 0) {
            throw new BadRequestException(
                    "RECOVERY_EXCEEDS_SHORTAGE",
                    "Số tiền thu bù (" + amount + " đ) vượt quá số tiền còn thiếu (" + remaining + " đ)"
            );
        }

        String cleanNote = (request.note() != null && !request.note().isBlank()) ? request.note().trim() : null;
        if (shiftHandoverRecoveryRepository != null) {
            ShiftHandoverRecovery recovery = ShiftHandoverRecovery.builder()
                    .shiftHandover(handover)
                    .shipper(handover.getShipper())
                    .hub(handover.getHub())
                    .amount(amount)
                    .receivedByStaff(staff)
                    .note(cleanNote)
                    .idempotencyKey(idemKey)
                    .build();
            shiftHandoverRecoveryRepository.saveAndFlush(recovery);
        }

        handover.applyRecovery(amount);
        shiftHandoverRepository.saveAndFlush(handover);

        if (handover.getRecoveryStatus() == ShortageRecoveryStatus.RECOVERED && shiftHandoverItemRepository != null) {
            List<CodTransaction> pendingRemit = shiftHandoverItemRepository
                    .findUnremittedCollectedTransactionsByHandoverId(handover.getId());
            if (!pendingRemit.isEmpty()) {
                List<CodTransaction> remittedTxs = pendingRemit.stream()
                        .map(collected -> CodTransaction.builder()
                                .shipment(collected.getShipment())
                                .shop(collected.getShop())
                                .shipper(handover.getShipper())
                                .txType(CodTxType.REMITTED_TO_HUB)
                                .amount(money(collected.getAmount()))
                                .shippingFeeCollected(money(collected.getShippingFeeCollected()))
                                .direction(null)
                                .shiftHandover(handover)
                                .settlementBatch(null)
                                .actor(staff)
                                .build())
                        .toList();
                codTransactionRepository.saveAllAndFlush(remittedTxs);
            }
        }

        if (realtimePublisher != null) {
            realtimePublisher.publishCodUpdated(
                    "COD_SHORTAGE_RECOVERED",
                    null,
                    handover.getHub() != null ? handover.getHub().getId() : null,
                    amount,
                    "ROLE_ACCOUNTANT",
                    "Thu bù thiếu hụt COD ca " + handover.getShiftDate() + " (" + amount + " đ)"
            );
        }

        ShiftHandover reloaded = shiftHandoverRepository.findWithDetailsById(handoverId).orElse(handover);
        return buildHandoverDetail(reloaded);
    }

    private ShiftHandoverDetailResponse buildHandoverDetail(ShiftHandover handover) {
        List<CodTransaction> items = codTransactionRepository.findByShiftHandoverIdOrderByCreatedAtAsc(handover.getId());
        if (items.isEmpty() && shiftHandoverItemRepository != null) {
            items = shiftHandoverItemRepository.findCollectedTransactionsByHandoverId(handover.getId());
        }
        if (items.isEmpty() && handover.getStatus() == ShiftHandoverStatus.OPEN) {
            items = codTransactionRepository.findUnremittedCollectedByShipperId(
                    handover.getShipper().getId(),
                    CodTxType.COLLECTED_FROM_RECEIVER,
                    CodTxType.REMITTED_TO_HUB,
                    ShipmentStatus.DELIVERED
            );
        }
        List<ShiftHandoverRecovery> recoveries = shiftHandoverRecoveryRepository != null
                ? shiftHandoverRecoveryRepository.findByShiftHandoverIdOrderByCreatedAtAsc(handover.getId())
                : List.of();
        return ShiftHandoverDetailResponse.from(handover, items, recoveries);
    }

    private String normalizeKey(String key) {
        return (key != null && !key.isBlank()) ? key.trim() : null;
    }

    @Transactional(readOnly = true)
    public ShiftHandoverDetailResponse getHandoverDetailById(UUID handoverId, UUID actorUserId, boolean isOps) {
        OpsFinanceScope opsScope = null;
        if (isOps) {
            User actor = userService.getUserEntityById(actorUserId);
            opsScope = resolveOpsHubFilter(actor, null);
        }
        ShiftHandover handover = shiftHandoverRepository.findWithDetailsById(handoverId)
                .orElseThrow(() -> new ResourceNotFoundException("SHIFT_HANDOVER_NOT_FOUND", "Shift handover not found: " + handoverId));
        if (!isOps) {
            if (!handover.getShipper().getId().equals(actorUserId)) {
                throw new ForbiddenException("ACCESS_DENIED", "You do not have permission to view this shift handover");
            }
        } else if (opsScope.effectiveHubId() != null
                && (handover.getHub() == null || !opsScope.effectiveHubId().equals(handover.getHub().getId()))) {
            String code = handover.getHub() != null ? handover.getHub().getCode() : "UNKNOWN";
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Thu ngân Hub không được xem dữ liệu của Hub " + code);
        }

        return buildHandoverDetail(handover);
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
        return listHandoversForOps(hubId, shipperId, status, null, shiftDate, actorUserId, pageable);
    }

    @Transactional(readOnly = true)
    public Page<ShiftHandoverResponse> listHandoversForOps(
            UUID hubId,
            UUID shipperId,
            ShiftHandoverStatus status,
            String recoveryFilter,
            LocalDate shiftDate,
            UUID actorUserId,
            Pageable pageable
    ) {
        User actor = userService.getUserEntityById(actorUserId);
        OpsFinanceScope resolved = resolveOpsHubFilter(actor, hubId);
        if (resolved.isHubAccountant() && shipperId != null) {
            assertShipperInHub(shipperId, resolved.effectiveHubId());
        }
        UUID effectiveHubId = resolved.effectiveHubId();
        String normFilter = recoveryFilter != null ? recoveryFilter.trim().toUpperCase(java.util.Locale.ROOT) : "";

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
            if ("PENDING_RECOVERY".equals(normFilter)) {
                predicates.add(cb.equal(root.get("status"), ShiftHandoverStatus.DISCREPANCY));
                predicates.add(cb.equal(root.get("recoveryStatus"), ShortageRecoveryStatus.PENDING_RECOVERY));
                predicates.add(cb.equal(root.get("recoveredAmount"), BigDecimal.ZERO));
            } else if ("PARTIAL_RECOVERY".equals(normFilter)) {
                predicates.add(cb.equal(root.get("status"), ShiftHandoverStatus.DISCREPANCY));
                predicates.add(cb.equal(root.get("recoveryStatus"), ShortageRecoveryStatus.PENDING_RECOVERY));
                predicates.add(cb.greaterThan(root.get("recoveredAmount"), BigDecimal.ZERO));
            } else if ("RECOVERED".equals(normFilter)) {
                predicates.add(cb.equal(root.get("status"), ShiftHandoverStatus.DISCREPANCY));
                predicates.add(cb.equal(root.get("recoveryStatus"), ShortageRecoveryStatus.RECOVERED));
            } else if ("OVERAGE".equals(normFilter)) {
                predicates.add(cb.equal(root.get("status"), ShiftHandoverStatus.DISCREPANCY));
                predicates.add(cb.greaterThan(root.get("totalCodRemitted"), root.get("totalCodExpected")));
            } else if ("ANY_DISCREPANCY".equals(normFilter)) {
                predicates.add(cb.equal(root.get("status"), ShiftHandoverStatus.DISCREPANCY));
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
        OpsFinanceScope opsScope = null;
        if (isOps) {
            User actor = userService.getUserEntityById(actorUserId);
            opsScope = resolveOpsHubFilter(actor, null);
        }
        User shipper = userService.getUserEntityById(shipperId);
        if (!shipper.hasRole(Role.ROLE_SHIPPER)) {
            throw new BadRequestException("INVALID_SHIPPER", "Target user is not a shipper");
        }
        if (isOps && opsScope.effectiveHubId() != null) {
            UUID shipperHubId = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getHubId() : null;
            if (!opsScope.effectiveHubId().equals(shipperHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "Thu ngân Hub không được xem công nợ shipper của Hub khác");
            }
        }

        BigDecimal totalCollected = money(codTransactionRepository.sumAmountByShipperIdAndTxType(
                shipperId, CodTxType.COLLECTED_FROM_RECEIVER));
        BigDecimal ledgerRemitted = money(codTransactionRepository.sumAmountByShipperIdAndTxType(
                shipperId, CodTxType.REMITTED_TO_HUB));
        BigDecimal deferredDiscrepancy = shiftHandoverItemRepository != null
                ? money(shiftHandoverItemRepository.sumDeferredDiscrepancyExpectedByShipperId(shipperId))
                : ZERO_MONEY;
        BigDecimal totalRemittedExpected = money(ledgerRemitted.add(deferredDiscrepancy));
        BigDecimal unremittedBalance = money(totalCollected.subtract(totalRemittedExpected));
        BigDecimal outstandingShortage = money(shiftHandoverRepository.sumOutstandingShortageByShipperId(shipperId));
        BigDecimal overageAmount = money(shiftHandoverRepository.sumOverageByShipperId(shipperId));
        BigDecimal actualRemitted = money(totalRemittedExpected.subtract(outstandingShortage).add(overageAmount));
        if (actualRemitted.compareTo(BigDecimal.ZERO) < 0) {
            actualRemitted = ZERO_MONEY;
        }
        BigDecimal holdingBalance = money(unremittedBalance.add(outstandingShortage));
        boolean hasOpen = shiftHandoverRepository.existsByShipperIdAndStatus(shipperId, ShiftHandoverStatus.OPEN);

        return new ShipperBalanceResponse(
                shipper.getId(),
                shipper.getUsername(),
                totalCollected,
                actualRemitted,
                holdingBalance,
                unremittedBalance,
                outstandingShortage,
                overageAmount,
                hasOpen
        );
    }

    @Transactional(readOnly = true)
    public ShopCodSummaryResponse getShopCodSummary(UUID shopUserId) {
        ShopProfile profile = userService.getShopProfileEntityOrThrow(shopUserId);
        BigDecimal collected = money(codTransactionRepository.sumGoodsCodByShopIdAndTxType(
                shopUserId, CodTxType.COLLECTED_FROM_RECEIVER));
        BigDecimal remitted = shiftHandoverItemRepository != null
                ? money(codTransactionRepository.sumFullyRemittedGoodsCodByShopId(
                        shopUserId, CodTxType.REMITTED_TO_HUB, CodTxType.SETTLED_TO_SHOP, BigDecimal.ZERO))
                : money(codTransactionRepository.sumGoodsCodByShopIdAndTxType(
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
    public Page<CodTransactionResponse> searchLedgerForOps(
            UUID hubId,
            UUID shopId,
            UUID shipperId,
            UUID shipmentId,
            CodTxType txType,
            LocalDate fromDate,
            LocalDate toDate,
            UUID actorUserId,
            Pageable pageable
    ) {
        User actor = userService.getUserEntityById(actorUserId);
        OpsFinanceScope resolved = resolveOpsHubFilter(actor, hubId);
        if (resolved.isHubAccountant() && shipperId != null) {
            assertShipperInHub(shipperId, resolved.effectiveHubId());
        }
        return searchLedgerInternal(
                resolved.effectiveHubId(),
                resolved.isHubAccountant(),
                shopId,
                shipperId,
                shipmentId,
                txType,
                fromDate,
                toDate,
                pageable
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
        return searchLedgerInternal(null, false, shopId, shipperId, shipmentId, txType, fromDate, toDate, pageable);
    }

    private Page<CodTransactionResponse> searchLedgerInternal(
            UUID hubId,
            boolean excludeShopSettlement,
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
            if (excludeShopSettlement) {
                predicates.add(cb.notEqual(root.get("txType"), CodTxType.SETTLED_TO_SHOP));
            }
            if (hubId != null) {
                Join<CodTransaction, ShiftHandover> hoJoin = root.join("shiftHandover", JoinType.LEFT);
                Join<CodTransaction, Shipment> shipJoin = root.join("shipment", JoinType.INNER);
                predicates.add(cb.or(
                        cb.equal(hoJoin.get("hub").get("id"), hubId),
                        cb.and(cb.isNull(hoJoin.get("id")), cb.equal(shipJoin.get("destHub").get("id"), hubId))
                ));
            }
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

    @Transactional(readOnly = true)
    public CodFinanceSummaryResponse getFinanceSummary(UUID requestedHubId, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        OpsFinanceScope resolved = resolveOpsHubFilter(actor, requestedHubId);
        UUID effectiveHubId = resolved.effectiveHubId();

        if (jdbcTemplate == null) {
            return new CodFinanceSummaryResponse(
                    resolved.scopeLabel(),
                    effectiveHubId,
                    ZERO_MONEY, ZERO_MONEY, ZERO_MONEY, ZERO_MONEY,
                    0L, ZERO_MONEY, 0L, 0L, ZERO_MONEY, ZERO_MONEY,
                    ZERO_MONEY, ZERO_MONEY, ZERO_MONEY, ZERO_MONEY, ZERO_MONEY,
                    0L, ZERO_MONEY,
                    List.of(), List.of()
            );
        }

        List<Object> txArgs = new ArrayList<>();
        String txHubWhere = "";
        if (effectiveHubId != null) {
            txHubWhere = " AND COALESCE(sh.hub_id, sp.hub_id, s.dest_hub_id) = ? ";
            txArgs.add(effectiveHubId);
        }

        BigDecimal[] txTotals = jdbcTemplate.queryForObject("""
                SELECT COALESCE(SUM(CASE WHEN t.tx_type = 'COLLECTED_FROM_RECEIVER' THEN t.amount ELSE 0 END), 0) AS collected,
                       COALESCE(SUM(CASE WHEN t.tx_type = 'REMITTED_TO_HUB' THEN t.amount ELSE 0 END), 0) AS remitted_expected
                FROM cod_transactions t
                JOIN shipments s ON s.id = t.shipment_id
                LEFT JOIN shift_handovers sh ON sh.id = t.shift_handover_id
                LEFT JOIN staff_profiles sp ON sp.user_id = t.shipper_id
                WHERE t.tx_type IN ('COLLECTED_FROM_RECEIVER', 'REMITTED_TO_HUB')
                """ + txHubWhere,
                (rs, rowNum) -> new BigDecimal[]{
                        money(rs.getBigDecimal("collected")),
                        money(rs.getBigDecimal("remitted_expected"))
                },
                txArgs.toArray()
        );
        BigDecimal totalCollected = txTotals != null ? txTotals[0] : ZERO_MONEY;
        BigDecimal ledgerRemittedExpected = txTotals != null ? txTotals[1] : ZERO_MONEY;

        List<Object> defArgs = new ArrayList<>();
        String defHubWhere = "";
        if (effectiveHubId != null) {
            defHubWhere = " AND sh.hub_id = ? ";
            defArgs.add(effectiveHubId);
        }
        BigDecimal deferredDiscrepancyExpected = money(jdbcTemplate.queryForObject("""
                SELECT COALESCE(SUM(c.amount), 0)
                FROM shift_handover_items shi
                JOIN shift_handovers sh ON sh.id = shi.shift_handover_id
                JOIN cod_transactions c ON c.id = shi.collected_tx_id
                WHERE sh.status = 'DISCREPANCY'
                  AND NOT EXISTS (
                      SELECT 1 FROM cod_transactions r
                      WHERE r.shipment_id = shi.shipment_id
                        AND r.tx_type = 'REMITTED_TO_HUB'
                  )
                """ + defHubWhere,
                BigDecimal.class,
                defArgs.toArray()
        ));
        BigDecimal totalRemittedExpected = money(ledgerRemittedExpected.add(deferredDiscrepancyExpected));
        BigDecimal totalPendingHandover = money(totalCollected.subtract(totalRemittedExpected));

        List<Object> hoArgs = new ArrayList<>();
        String hoHubWhere = "";
        if (effectiveHubId != null) {
            hoHubWhere = " WHERE sh.hub_id = ? ";
            hoArgs.add(effectiveHubId);
        }

        HandoverAggregate hoAgg = jdbcTemplate.queryForObject("""
                SELECT COUNT(*) FILTER (WHERE sh.status = 'OPEN') AS open_cnt,
                       COALESCE(SUM(sh.total_cod_expected) FILTER (WHERE sh.status = 'OPEN'), 0) AS open_amt,
                       COUNT(*) FILTER (WHERE sh.status = 'CONFIRMED') AS conf_cnt,
                       COUNT(*) FILTER (WHERE sh.status = 'DISCREPANCY') AS disc_cnt,
                       COALESCE(SUM(sh.total_cod_remitted + sh.recovered_amount) FILTER (WHERE sh.status IN ('CONFIRMED', 'DISCREPANCY')), 0) AS cash_received,
                       COALESCE(SUM(GREATEST(sh.total_cod_expected - sh.total_cod_remitted - sh.recovered_amount, 0)) FILTER (WHERE sh.status = 'DISCREPANCY'), 0) AS shortage_amt,
                       COALESCE(SUM(GREATEST(sh.total_cod_remitted - sh.total_cod_expected, 0)) FILTER (WHERE sh.status = 'DISCREPANCY'), 0) AS overage_amt
                FROM shift_handovers sh
                """ + hoHubWhere,
                (rs, rowNum) -> new HandoverAggregate(
                        rs.getLong("open_cnt"),
                        money(rs.getBigDecimal("open_amt")),
                        rs.getLong("conf_cnt"),
                        rs.getLong("disc_cnt"),
                        money(rs.getBigDecimal("cash_received")),
                        money(rs.getBigDecimal("shortage_amt")),
                        money(rs.getBigDecimal("overage_amt"))
                ),
                hoArgs.toArray()
        );

        BigDecimal remainingShortageTotal = hoAgg != null ? hoAgg.shortageAmount() : ZERO_MONEY;
        BigDecimal totalPendingHandoverWithShortage = money(totalPendingHandover.add(remainingShortageTotal));

        BigDecimal totalGoodsCodSettled = ZERO_MONEY;
        BigDecimal totalShippingFeeDeducted = ZERO_MONEY;
        BigDecimal totalReturnFeeDeducted = ZERO_MONEY;
        BigDecimal totalNetPayoutPaidToShop = ZERO_MONEY;
        long pendingSettlementBatchCount = 0L;
        BigDecimal totalShopDebtBalance = ZERO_MONEY;
        if (!resolved.isHubAccountant()) {
            BigDecimal[] paidTotals = jdbcTemplate.queryForObject("""
                    SELECT COALESCE(SUM(total_cod_collected), 0) AS goods_cod,
                           COALESCE(SUM(total_shipping_fee_deducted), 0) AS ship_fee,
                           COALESCE(SUM(total_return_fee_deducted), 0) AS return_fee,
                           COALESCE(SUM(CASE WHEN net_payout_amount > 0 THEN net_payout_amount ELSE 0 END), 0) AS net_paid
                    FROM settlement_batches
                    WHERE status = 'PAID'
                    """,
                    (rs, rowNum) -> new BigDecimal[]{
                            money(rs.getBigDecimal("goods_cod")),
                            money(rs.getBigDecimal("ship_fee")),
                            money(rs.getBigDecimal("return_fee")),
                            money(rs.getBigDecimal("net_paid"))
                    }
            );
            if (paidTotals != null) {
                totalGoodsCodSettled = paidTotals[0];
                totalShippingFeeDeducted = paidTotals[1];
                totalReturnFeeDeducted = paidTotals[2];
                totalNetPayoutPaidToShop = paidTotals[3];
            }
            Long pendingStl = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM settlement_batches WHERE status IN ('DRAFT', 'CONFIRMED')",
                    Long.class
            );
            pendingSettlementBatchCount = pendingStl != null ? pendingStl : 0L;
            totalShopDebtBalance = money(jdbcTemplate.queryForObject(
                    "SELECT COALESCE(SUM(debt_balance), 0) FROM shop_profiles",
                    BigDecimal.class
            ));
        }

        List<ShipperCodSummaryRow> shipperSummaries = queryShipperSummaries(effectiveHubId);
        List<HubCodSummaryRow> hubSummaries = queryHubSummaries(effectiveHubId);

        return new CodFinanceSummaryResponse(
                resolved.scopeLabel(),
                effectiveHubId,
                totalCollected,
                totalRemittedExpected,
                hoAgg != null ? hoAgg.cashReceived() : ZERO_MONEY,
                totalPendingHandoverWithShortage,
                hoAgg != null ? hoAgg.openCount() : 0L,
                hoAgg != null ? hoAgg.openAmount() : ZERO_MONEY,
                hoAgg != null ? hoAgg.confirmedCount() : 0L,
                hoAgg != null ? hoAgg.discrepancyCount() : 0L,
                remainingShortageTotal,
                hoAgg != null ? hoAgg.overageAmount() : ZERO_MONEY,
                totalNetPayoutPaidToShop,
                totalGoodsCodSettled,
                totalShippingFeeDeducted,
                totalReturnFeeDeducted,
                totalNetPayoutPaidToShop,
                pendingSettlementBatchCount,
                totalShopDebtBalance,
                hubSummaries,
                shipperSummaries
        );
    }

    private List<ShipperCodSummaryRow> queryShipperSummaries(UUID hubIdFilter) {
        List<Object> args = new ArrayList<>();
        String where = "";
        if (hubIdFilter != null) {
            where = " AND sp.hub_id = ? ";
            args.add(hubIdFilter);
        }
        return jdbcTemplate.query("""
                SELECT u.id AS shipper_id,
                       u.username AS shipper_username,
                       COALESCE(up.full_name, u.username) AS shipper_full_name,
                       h.id AS hub_id,
                       h.code AS hub_code,
                       COALESCE(tx.collected, 0) AS total_collected,
                       (COALESCE(tx.remitted, 0) + COALESCE(def.deferred_expected, 0)) AS total_remitted_expected,
                       COALESCE(ho.outstanding_shortage, 0) AS outstanding_shortage,
                       COALESCE(ho.overage_amount, 0) AS overage_amount,
                       oh.id AS open_handover_id,
                       oh.total_cod_expected AS open_handover_expected
                FROM users u
                JOIN user_app_roles r ON r.user_id = u.id AND r.role = 'ROLE_SHIPPER'
                JOIN staff_profiles sp ON sp.user_id = u.id
                JOIN hubs h ON h.id = sp.hub_id
                LEFT JOIN user_profile up ON up.user_id = u.id
                LEFT JOIN (
                    SELECT t.shipper_id,
                           SUM(CASE WHEN t.tx_type = 'COLLECTED_FROM_RECEIVER' THEN t.amount ELSE 0 END) AS collected,
                           SUM(CASE WHEN t.tx_type = 'REMITTED_TO_HUB' THEN t.amount ELSE 0 END) AS remitted
                    FROM cod_transactions t
                    WHERE t.tx_type IN ('COLLECTED_FROM_RECEIVER', 'REMITTED_TO_HUB')
                    GROUP BY t.shipper_id
                ) tx ON tx.shipper_id = u.id
                LEFT JOIN (
                    SELECT sh.shipper_id,
                           SUM(c.amount) AS deferred_expected
                    FROM shift_handover_items shi
                    JOIN shift_handovers sh ON sh.id = shi.shift_handover_id
                    JOIN cod_transactions c ON c.id = shi.collected_tx_id
                    WHERE sh.status = 'DISCREPANCY'
                      AND NOT EXISTS (
                          SELECT 1 FROM cod_transactions r
                          WHERE r.shipment_id = shi.shipment_id
                            AND r.tx_type = 'REMITTED_TO_HUB'
                      )
                    GROUP BY sh.shipper_id
                ) def ON def.shipper_id = u.id
                LEFT JOIN (
                    SELECT sh.shipper_id,
                           SUM(GREATEST(sh.total_cod_expected - sh.total_cod_remitted - sh.recovered_amount, 0)) AS outstanding_shortage,
                           SUM(GREATEST(sh.total_cod_remitted - sh.total_cod_expected, 0)) AS overage_amount
                    FROM shift_handovers sh
                    WHERE sh.status = 'DISCREPANCY'
                    GROUP BY sh.shipper_id
                ) ho ON ho.shipper_id = u.id
                LEFT JOIN shift_handovers oh ON oh.shipper_id = u.id AND oh.status = 'OPEN'
                WHERE u.status = 'ACTIVE'
                """ + where + " ORDER BY (COALESCE(tx.collected, 0) - COALESCE(tx.remitted, 0) - COALESCE(def.deferred_expected, 0) + COALESCE(ho.outstanding_shortage, 0)) DESC, u.username ASC",
                (rs, rowNum) -> {
                    BigDecimal col = money(rs.getBigDecimal("total_collected"));
                    BigDecimal remExp = money(rs.getBigDecimal("total_remitted_expected"));
                    BigDecimal shortage = money(rs.getBigDecimal("outstanding_shortage"));
                    BigDecimal overage = money(rs.getBigDecimal("overage_amount"));
                    BigDecimal unremitted = money(col.subtract(remExp));
                    BigDecimal actualRemitted = money(remExp.subtract(shortage).add(overage));
                    if (actualRemitted.compareTo(BigDecimal.ZERO) < 0) actualRemitted = ZERO_MONEY;
                    BigDecimal holding = money(unremitted.add(shortage));
                    String openIdStr = rs.getString("open_handover_id");
                    UUID openId = openIdStr != null ? UUID.fromString(openIdStr) : null;
                    BigDecimal openExp = rs.getBigDecimal("open_handover_expected") != null
                            ? money(rs.getBigDecimal("open_handover_expected"))
                            : null;
                    return new ShipperCodSummaryRow(
                            UUID.fromString(rs.getString("shipper_id")),
                            rs.getString("shipper_username"),
                            rs.getString("shipper_full_name"),
                            UUID.fromString(rs.getString("hub_id")),
                            rs.getString("hub_code"),
                            col,
                            actualRemitted,
                            holding,
                            unremitted,
                            shortage,
                            openId != null,
                            openId,
                            openExp
                    );
                },
                args.toArray()
        );
    }

    private List<HubCodSummaryRow> queryHubSummaries(UUID hubIdFilter) {
        List<Object> args = new ArrayList<>();
        String where = " WHERE h.level = 'LOCAL_POST_OFFICE' ";
        if (hubIdFilter != null) {
            where += " AND h.id = ? ";
            args.add(hubIdFilter);
        }
        return jdbcTemplate.query("""
                SELECT h.id AS hub_id,
                       h.code AS hub_code,
                       h.name AS hub_name,
                       COALESCE(sc.shipper_cnt, 0) AS shipper_cnt,
                       COALESCE(tx.collected, 0) AS collected,
                       (COALESCE(tx.remitted_expected, 0) + COALESCE(def.deferred_expected, 0)) AS remitted_expected,
                       COALESCE(ho.cash_received, 0) AS cash_received,
                       COALESCE(ho.open_cnt, 0) AS open_cnt,
                       COALESCE(ho.disc_cnt, 0) AS disc_cnt,
                       COALESCE(ho.net_disc, 0) AS net_disc,
                       COALESCE(ho.remaining_shortage, 0) AS remaining_shortage
                FROM hubs h
                LEFT JOIN (
                    SELECT sp.hub_id, COUNT(DISTINCT u.id) AS shipper_cnt
                    FROM staff_profiles sp
                    JOIN users u ON u.id = sp.user_id AND u.status = 'ACTIVE'
                    JOIN user_app_roles r ON r.user_id = u.id AND r.role = 'ROLE_SHIPPER'
                    GROUP BY sp.hub_id
                ) sc ON sc.hub_id = h.id
                LEFT JOIN (
                    SELECT COALESCE(sh.hub_id, sp.hub_id, s.dest_hub_id) AS hub_id,
                           SUM(CASE WHEN t.tx_type = 'COLLECTED_FROM_RECEIVER' THEN t.amount ELSE 0 END) AS collected,
                           SUM(CASE WHEN t.tx_type = 'REMITTED_TO_HUB' THEN t.amount ELSE 0 END) AS remitted_expected
                    FROM cod_transactions t
                    JOIN shipments s ON s.id = t.shipment_id
                    LEFT JOIN shift_handovers sh ON sh.id = t.shift_handover_id
                    LEFT JOIN staff_profiles sp ON sp.user_id = t.shipper_id
                    WHERE t.tx_type IN ('COLLECTED_FROM_RECEIVER', 'REMITTED_TO_HUB')
                    GROUP BY COALESCE(sh.hub_id, sp.hub_id, s.dest_hub_id)
                ) tx ON tx.hub_id = h.id
                LEFT JOIN (
                    SELECT sh.hub_id,
                           SUM(c.amount) AS deferred_expected
                    FROM shift_handover_items shi
                    JOIN shift_handovers sh ON sh.id = shi.shift_handover_id
                    JOIN cod_transactions c ON c.id = shi.collected_tx_id
                    WHERE sh.status = 'DISCREPANCY'
                      AND NOT EXISTS (
                          SELECT 1 FROM cod_transactions r
                          WHERE r.shipment_id = shi.shipment_id
                            AND r.tx_type = 'REMITTED_TO_HUB'
                      )
                    GROUP BY sh.hub_id
                ) def ON def.hub_id = h.id
                LEFT JOIN (
                    SELECT sh.hub_id,
                           SUM(CASE WHEN sh.status IN ('CONFIRMED', 'DISCREPANCY') THEN sh.total_cod_remitted + sh.recovered_amount ELSE 0 END) AS cash_received,
                           COUNT(*) FILTER (WHERE sh.status = 'OPEN') AS open_cnt,
                           COUNT(*) FILTER (WHERE sh.status = 'DISCREPANCY') AS disc_cnt,
                           SUM(CASE WHEN sh.status = 'DISCREPANCY' THEN ((sh.total_cod_remitted + sh.recovered_amount) - sh.total_cod_expected) ELSE 0 END) AS net_disc,
                           SUM(CASE WHEN sh.status = 'DISCREPANCY' THEN GREATEST(sh.total_cod_expected - sh.total_cod_remitted - sh.recovered_amount, 0) ELSE 0 END) AS remaining_shortage
                    FROM shift_handovers sh
                    GROUP BY sh.hub_id
                ) ho ON ho.hub_id = h.id
                """ + where + """
                AND (COALESCE(sc.shipper_cnt, 0) > 0 OR COALESCE(tx.collected, 0) > 0 OR COALESCE(def.deferred_expected, 0) > 0 OR COALESCE(ho.open_cnt, 0) > 0 OR COALESCE(ho.cash_received, 0) > 0)
                ORDER BY h.code ASC
                """,
                (rs, rowNum) -> {
                    BigDecimal col = money(rs.getBigDecimal("collected"));
                    BigDecimal remExp = money(rs.getBigDecimal("remitted_expected"));
                    BigDecimal remainingShortage = money(rs.getBigDecimal("remaining_shortage"));
                    return new HubCodSummaryRow(
                            UUID.fromString(rs.getString("hub_id")),
                            rs.getString("hub_code"),
                            rs.getString("hub_name"),
                            rs.getLong("shipper_cnt"),
                            col,
                            remExp,
                            money(rs.getBigDecimal("cash_received")),
                            money(col.subtract(remExp).add(remainingShortage)),
                            rs.getLong("open_cnt"),
                            rs.getLong("disc_cnt"),
                            money(rs.getBigDecimal("net_disc"))
                    );
                },
                args.toArray()
        );
    }

    private Hub resolveShipperHub(User shipper, UUID requestedHubId) {
        UUID assignedHubId = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getHubId() : null;
        if (assignedHubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Shipper chưa được gán Bưu cục phụ trách");
        }
        if (requestedHubId != null && !assignedHubId.equals(requestedHubId)) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Shipper chỉ được tạo phiếu nộp tiền tại Bưu cục được phân công");
        }
        return hubOperationService.getHubOrThrow(assignedHubId);
    }

    private void assertShipperInHub(UUID shipperId, UUID hubId) {
        User shipper = userService.getUserEntityById(shipperId);
        UUID shipperHubId = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getHubId() : null;
        if (shipperHubId == null || !hubId.equals(shipperHubId)) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Thu ngân Hub không được truy vấn dữ liệu shipper của Hub khác");
        }
    }

    private OpsFinanceScope resolveOpsHubFilter(User actor, UUID requestedHubId) {
        if (actor == null) {
            throw new ForbiddenException("UNAUTHORIZED", "User is unauthenticated");
        }
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return new OpsFinanceScope("ADMIN", requestedHubId, false);
        }
        UserService.FinanceAccess access = UserService.requireFinanceAccess(actor);
        if (access.isCentral()) {
            return new OpsFinanceScope("CENTRAL", requestedHubId, false);
        }
        if (requestedHubId != null && !requestedHubId.equals(access.hubId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Thu ngân Hub chỉ được truy vấn dữ liệu tại Hub được phân công");
        }
        return new OpsFinanceScope("HUB", access.hubId(), true);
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

    private record OpsFinanceScope(String scopeLabel, UUID effectiveHubId, boolean isHubAccountant) {
    }

    private record HandoverAggregate(
            long openCount,
            BigDecimal openAmount,
            long confirmedCount,
            long discrepancyCount,
            BigDecimal cashReceived,
            BigDecimal shortageAmount,
            BigDecimal overageAmount
    ) {
    }
}

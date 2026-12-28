package com.ryan.logisticexpress.cod.service;

import com.ryan.logisticexpress.analytics.service.OpsDashboardRealtimePublisher;
import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.SettlementBatch;
import com.ryan.logisticexpress.cod.entity.SettlementBatchItem;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchItemRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchRepository;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.service.UserService;
import jakarta.persistence.criteria.Predicate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
@Slf4j
public class SettlementService {

    private static final String CODE_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter DATE_PREFIX = DateTimeFormatter.ofPattern("yyMMdd");
    private static final BigDecimal ZERO_MONEY = BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP);

    private final SettlementBatchRepository settlementBatchRepository;
    private final SettlementBatchItemRepository settlementBatchItemRepository;
    private final CodTransactionRepository codTransactionRepository;
    private final UserService userService;
    private final TransactionTemplate transactionTemplate;
    private final OpsDashboardRealtimePublisher realtimePublisher;

    public SettlementService(
            SettlementBatchRepository settlementBatchRepository,
            SettlementBatchItemRepository settlementBatchItemRepository,
            CodTransactionRepository codTransactionRepository,
            UserService userService,
            TransactionTemplate transactionTemplate
    ) {
        this(settlementBatchRepository, settlementBatchItemRepository, codTransactionRepository, userService, transactionTemplate, null);
    }

    @Autowired
    public SettlementService(
            SettlementBatchRepository settlementBatchRepository,
            SettlementBatchItemRepository settlementBatchItemRepository,
            CodTransactionRepository codTransactionRepository,
            UserService userService,
            TransactionTemplate transactionTemplate,
            @Autowired(required = false) OpsDashboardRealtimePublisher realtimePublisher
    ) {
        this.settlementBatchRepository = settlementBatchRepository;
        this.settlementBatchItemRepository = settlementBatchItemRepository;
        this.codTransactionRepository = codTransactionRepository;
        this.userService = userService;
        this.transactionTemplate = transactionTemplate;
        this.realtimePublisher = realtimePublisher;
    }

    private record ComputedBatch(
            List<ComputedItem> eligibleItems,
            List<ExcludedShipmentPreview> excludedItems,
            BigDecimal totalCodCollected,
            BigDecimal totalShippingFeeDeducted,
            BigDecimal totalReturnFeeDeducted,
            BigDecimal previousDebt,
            BigDecimal netPayout
    ) {
    }

    private ComputedBatch computeSettlement(
            UUID shopId,
            ShopProfile shopProfile,
            LocalDate fromDate,
            LocalDate toDate,
            boolean collectExcluded
    ) {
        Instant fromInclusive = fromDate != null ? fromDate.atStartOfDay(VN_ZONE).toInstant() : null;
        Instant toExclusive = toDate != null ? toDate.plusDays(1).atStartOfDay(VN_ZONE).toInstant() : null;

        List<Shipment> eligible;
        List<ExcludedShipmentPreview> excluded = new ArrayList<>();

        if (collectExcluded) {
            List<Shipment> allShopShipments = settlementBatchItemRepository.findAllNonCancelledShipmentsByShopId(
                    shopId, ShipmentStatus.CANCELLED);
            Set<UUID> batchedIds = new HashSet<>(settlementBatchItemRepository.findAlreadyBatchedShipmentIdsByShopId(shopId));
            Set<UUID> fullyRemittedIds = new HashSet<>(settlementBatchItemRepository.findFullyRemittedShipmentIdsByShopId(
                    shopId, CodTxType.REMITTED_TO_HUB, BigDecimal.ZERO));
            Set<UUID> shortageBlockedIds = new HashSet<>(settlementBatchItemRepository.findShortageBlockedShipmentIdsByShopId(
                    shopId, CodTxType.REMITTED_TO_HUB, BigDecimal.ZERO));
            eligible = new ArrayList<>();
            for (Shipment s : allShopShipments) {
                Instant created = s.getCreatedAt();
                boolean inDateRange = (fromInclusive == null || (created != null && !created.isBefore(fromInclusive)))
                        && (toExclusive == null || (created != null && created.isBefore(toExclusive)));
                if (batchedIds.contains(s.getId())) {
                    excluded.add(new ExcludedShipmentPreview(s.getId(), s.getTrackingCode(), s.getCurrentStatus(),
                            money(s.getCodAmount()), "Đã nằm trong lô đối soát khác"));
                } else if (!inDateRange) {
                    excluded.add(new ExcludedShipmentPreview(s.getId(), s.getTrackingCode(), s.getCurrentStatus(),
                            money(s.getCodAmount()), "Ngoài khoảng ngày đối soát đã chọn"));
                } else if (s.getCurrentStatus() == ShipmentStatus.RETURNED) {
                    eligible.add(s);
                } else if (s.getCurrentStatus() == ShipmentStatus.DELIVERED) {
                    if (money(s.getAmountToCollect()).compareTo(BigDecimal.ZERO) == 0 || fullyRemittedIds.contains(s.getId())) {
                        eligible.add(s);
                    } else if (shortageBlockedIds.contains(s.getId())) {
                        excluded.add(new ExcludedShipmentPreview(s.getId(), s.getTrackingCode(), s.getCurrentStatus(),
                                money(s.getCodAmount()), "Phiếu bàn giao COD đang thiếu hụt chờ thu bù hoàn tất về Hub"));
                    } else {
                        excluded.add(new ExcludedShipmentPreview(s.getId(), s.getTrackingCode(), s.getCurrentStatus(),
                                money(s.getCodAmount()), "Shipper chưa nộp tiền COD về Hub (chưa có REMITTED_TO_HUB)"));
                    }
                } else {
                    excluded.add(new ExcludedShipmentPreview(s.getId(), s.getTrackingCode(), s.getCurrentStatus(),
                            money(s.getCodAmount()), "Chưa hoàn tất giao/hoàn (" + s.getCurrentStatus().name() + ")"));
                }
            }
        } else {
            eligible = settlementBatchItemRepository.findEligibleShipmentsForSettlement(
                    shopId,
                    ShipmentStatus.DELIVERED,
                    ShipmentStatus.RETURNED,
                    CodTxType.REMITTED_TO_HUB,
                    BigDecimal.ZERO
            ).stream().filter(s -> {
                Instant created = s.getCreatedAt();
                boolean inFrom = fromInclusive == null || (created != null && !created.isBefore(fromInclusive));
                boolean inTo = toExclusive == null || (created != null && created.isBefore(toExclusive));
                return inFrom && inTo;
            }).toList();
        }

        BigDecimal totalCodCollected = ZERO_MONEY;
        BigDecimal totalShippingFeeDeducted = ZERO_MONEY;
        BigDecimal totalReturnFeeDeducted = ZERO_MONEY;
        List<ComputedItem> computedItems = new ArrayList<>(eligible.size());
        for (Shipment shipment : eligible) {
            ComputedItem item = computeItem(shipment);
            totalCodCollected = totalCodCollected.add(item.codAmount());
            totalShippingFeeDeducted = totalShippingFeeDeducted.add(item.shippingFeeDeducted());
            totalReturnFeeDeducted = totalReturnFeeDeducted.add(item.returnFeeDeducted());
            computedItems.add(item);
        }

        totalCodCollected = money(totalCodCollected);
        totalShippingFeeDeducted = money(totalShippingFeeDeducted);
        totalReturnFeeDeducted = money(totalReturnFeeDeducted);
        BigDecimal previousDebt = money(shopProfile.getDebtBalance());
        BigDecimal netPayout = money(totalCodCollected
                .subtract(totalShippingFeeDeducted)
                .subtract(totalReturnFeeDeducted)
                .subtract(previousDebt));

        return new ComputedBatch(computedItems, excluded, totalCodCollected, totalShippingFeeDeducted,
                totalReturnFeeDeducted, previousDebt, netPayout);
    }

    private ComputedItem computeItem(Shipment shipment) {
        if (shipment.getCurrentStatus() == ShipmentStatus.DELIVERED) {
            BigDecimal itemCod = money(shipment.getCodAmount());
            BigDecimal itemShippingFeeDeducted = shipment.getFeePayer() == FeePayer.SENDER
                    ? money(shipment.getShippingFee())
                    : ZERO_MONEY;
            return new ComputedItem(shipment, itemCod, itemShippingFeeDeducted, ZERO_MONEY);
        }
        return new ComputedItem(shipment, ZERO_MONEY, money(shipment.getShippingFee()), money(shipment.getReturnFee()));
    }

    @Transactional(readOnly = true)
    public List<PendingSettlementShopRow> listPendingShops(
            LocalDate fromDate,
            LocalDate toDate,
            UUID actorUserId
    ) {
        assertCentralOrAdminRead(actorUserId);
        if (fromDate != null && toDate != null && fromDate.isAfter(toDate)) {
            return List.of();
        }
        Instant fromInclusive = fromDate != null ? fromDate.atStartOfDay(VN_ZONE).toInstant() : null;
        Instant toExclusive = toDate != null ? toDate.plusDays(1).atStartOfDay(VN_ZONE).toInstant() : null;

        // ponytail: filters date and aggregates in Java; push to SQL GROUP BY if unbatched eligible shipments reach tens of thousands
        List<Shipment> eligible = settlementBatchItemRepository.findAllEligibleShipmentsForSettlement(
                ShipmentStatus.DELIVERED,
                ShipmentStatus.RETURNED,
                CodTxType.REMITTED_TO_HUB,
                BigDecimal.ZERO
        ).stream().filter(s -> {
            Instant created = s.getCreatedAt();
            boolean inFrom = fromInclusive == null || (created != null && !created.isBefore(fromInclusive));
            boolean inTo = toExclusive == null || (created != null && created.isBefore(toExclusive));
            return inFrom && inTo;
        }).toList();

        if (eligible.isEmpty()) {
            return List.of();
        }

        Map<UUID, SettlementBatch> activeBatchByShop = new HashMap<>();
        for (SettlementBatch batch : settlementBatchRepository.findByStatusIn(
                List.of(SettlementStatus.DRAFT, SettlementStatus.CONFIRMED))) {
            activeBatchByShop.putIfAbsent(batch.getShop().getId(), batch);
        }

        Map<UUID, List<Shipment>> byShop = new LinkedHashMap<>();
        for (Shipment s : eligible) {
            byShop.computeIfAbsent(s.getShop().getId(), k -> new ArrayList<>()).add(s);
        }

        List<PendingSettlementShopRow> rows = new ArrayList<>(byShop.size());
        for (Map.Entry<UUID, List<Shipment>> entry : byShop.entrySet()) {
            List<Shipment> shopShipments = entry.getValue();
            User shop = shopShipments.getFirst().getShop();
            ShopProfile sp = shop.getShopProfile();

            BigDecimal totalCod = ZERO_MONEY;
            BigDecimal totalShip = ZERO_MONEY;
            BigDecimal totalReturn = ZERO_MONEY;
            for (Shipment s : shopShipments) {
                ComputedItem item = computeItem(s);
                totalCod = totalCod.add(item.codAmount());
                totalShip = totalShip.add(item.shippingFeeDeducted());
                totalReturn = totalReturn.add(item.returnFeeDeducted());
            }
            totalCod = money(totalCod);
            totalShip = money(totalShip);
            totalReturn = money(totalReturn);

            BigDecimal previousDebt = sp != null ? money(sp.getDebtBalance()) : ZERO_MONEY;
            BigDecimal estimatedNetPayout = money(totalCod.subtract(totalShip).subtract(totalReturn).subtract(previousDebt));
            boolean missingBankAccount = sp == null
                    || sp.getBankAccountNo() == null
                    || sp.getBankAccountNo().isBlank();
            SettlementBatch activeBatch = activeBatchByShop.get(shop.getId());

            rows.add(new PendingSettlementShopRow(
                    shop.getId(),
                    shop.getUsername(),
                    sp != null ? sp.getShopName() : shop.getUsername(),
                    shopShipments.size(),
                    totalCod,
                    totalShip,
                    totalReturn,
                    previousDebt,
                    estimatedNetPayout,
                    missingBankAccount,
                    activeBatch != null ? activeBatch.getId() : null,
                    activeBatch != null ? activeBatch.getCode() : null,
                    activeBatch != null ? activeBatch.getStatus() : null
            ));
        }

        rows.sort(Comparator
                .comparing(PendingSettlementShopRow::estimatedNetPayout, Comparator.reverseOrder())
                .thenComparing(PendingSettlementShopRow::totalCodCollected, Comparator.reverseOrder())
                .thenComparing(Comparator.comparingInt(PendingSettlementShopRow::eligibleCount).reversed()));
        return rows;
    }

    @Transactional(readOnly = true)
    public SettlementPreviewResponse previewDraftBatch(
            UUID shopId,
            LocalDate fromDate,
            LocalDate toDate,
            UUID actorUserId
    ) {
        User actor = userService.getUserEntityById(actorUserId);
        if (!actor.hasRole(Role.ROLE_ADMIN)) {
            UserService.requireCentralFinanceAccess(actor);
        }
        User shop = userService.getUserEntityById(shopId);
        if (!shop.hasRole(Role.ROLE_SHOP)) {
            throw new BadRequestException("INVALID_SHOP", "Target user does not have shop role");
        }
        ShopProfile sp = shop.getShopProfile();
        if (sp == null) {
            throw new BadRequestException("SHOP_PROFILE_MISSING", "Shop chưa có hồ sơ cấu hình");
        }

        ComputedBatch cb = computeSettlement(shopId, sp, fromDate, toDate, true);
        List<String> warnings = new ArrayList<>();
        boolean missingBankAcc = sp.getBankAccountNo() == null || sp.getBankAccountNo().isBlank();
        boolean missingBankMeta = sp.getBankName() == null || sp.getBankName().isBlank()
                || sp.getBankAccountHolder() == null || sp.getBankAccountHolder().isBlank();
        if (missingBankAcc) {
            warnings.add("Shop chưa cập nhật số tài khoản ngân hàng — không thể thanh toán nếu thực chuyển > 0.");
        } else if (missingBankMeta) {
            warnings.add("Shop còn thiếu tên ngân hàng hoặc tên chủ tài khoản.");
        }
        if (cb.eligibleItems().isEmpty()) {
            warnings.add("Không có vận đơn đủ điều kiện đối soát trong khoảng đã chọn.");
        }
        if (settlementBatchRepository.findByShopIdAndStatusIn(shopId, List.of(SettlementStatus.DRAFT, SettlementStatus.CONFIRMED)).isPresent()) {
            warnings.add("Shop đang có một lô đối soát DRAFT/CONFIRMED chưa hoàn tất.");
        }
        if (cb.previousDebt().compareTo(BigDecimal.ZERO) > 0) {
            warnings.add("Shop có công nợ cũ " + cb.previousDebt() + " đ sẽ được cấn trừ vào lô này.");
        }
        if (cb.netPayout().compareTo(BigDecimal.ZERO) < 0) {
            warnings.add("Thực chuyển âm (" + cb.netPayout() + " đ) — khoản chênh sẽ ghi tăng công nợ Shop sau khi thanh toán.");
        }
        boolean eligibleForPayout = !cb.eligibleItems().isEmpty()
                && (cb.netPayout().compareTo(BigDecimal.ZERO) <= 0 || !missingBankAcc);

        List<EligibleShipmentPreview> eligiblePreviews = cb.eligibleItems().stream()
                .map(ci -> new EligibleShipmentPreview(
                        ci.shipment().getId(),
                        ci.shipment().getTrackingCode(),
                        ci.shipment().getCurrentStatus(),
                        ci.shipment().getFeePayer(),
                        ci.codAmount(),
                        ci.shippingFeeDeducted(),
                        ci.returnFeeDeducted(),
                        ci.shipment().getCreatedAt()
                ))
                .toList();

        return new SettlementPreviewResponse(
                shop.getId(),
                shop.getUsername(),
                sp.getShopName(),
                sp.getBankName(),
                sp.getBankAccountNo(),
                sp.getBankAccountHolder(),
                fromDate,
                toDate,
                cb.eligibleItems().size(),
                cb.excludedItems().size(),
                cb.totalCodCollected(),
                cb.totalShippingFeeDeducted(),
                cb.totalReturnFeeDeducted(),
                ZERO_MONEY,
                cb.previousDebt(),
                cb.netPayout(),
                eligibleForPayout,
                warnings,
                eligiblePreviews,
                cb.excludedItems()
        );
    }

    public SettlementBatchDetailResponse createDraftBatch(UUID shopId, UUID actorUserId) {
        return createDraftBatch(new CreateSettlementBatchRequest(shopId), actorUserId);
    }

    public SettlementBatchDetailResponse createDraftBatch(CreateSettlementBatchRequest request, UUID actorUserId) {
        try {
            return transactionTemplate.execute(status -> createDraftBatchInTx(request, actorUserId));
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException(
                    "SETTLEMENT_BATCH_CONFLICT",
                    "An active settlement batch already exists for this shop or a shipment is already assigned to a batch"
            );
        }
    }

    private SettlementBatchDetailResponse createDraftBatchInTx(CreateSettlementBatchRequest request, UUID actorUserId) {
        UUID shopId = request.shopId();
        User actor = userService.getUserEntityById(actorUserId);
        UserService.requireCentralFinanceAccess(actor);
        User shop = userService.getUserEntityById(shopId);
        if (!shop.hasRole(Role.ROLE_SHOP)) {
            throw new BadRequestException("INVALID_SHOP", "Target user does not have shop role");
        }

        // Lock shop_profiles row before aggregating eligible shipments and previous debt
        ShopProfile shopProfile = userService.getShopProfileForUpdateOrThrow(shopId);

        ComputedBatch cb = computeSettlement(shopId, shopProfile, request.fromDate(), request.toDate(), false);
        if (cb.eligibleItems().isEmpty()) {
            throw new BadRequestException(
                    "NO_ELIGIBLE_SHIPMENTS",
                    "No eligible delivered or returned shipments available for settlement"
            );
        }
        if (request.expectedEligibleCount() != null && cb.eligibleItems().size() != request.expectedEligibleCount()) {
            throw new ConflictException(
                    "PREVIEW_STALE",
                    "Số lượng đơn đủ điều kiện đã thay đổi sau khi xem trước (dự kiến "
                            + request.expectedEligibleCount() + ", hiện tại " + cb.eligibleItems().size() + "). Vui lòng xem trước lại."
            );
        }
        if (request.expectedNetPayout() != null && cb.netPayout().compareTo(money(request.expectedNetPayout())) != 0) {
            throw new ConflictException(
                    "PREVIEW_STALE",
                    "Số tiền thực chuyển dự kiến đã thay đổi sau khi xem trước. Vui lòng xem trước lại trước khi tạo lô."
            );
        }

        List<ComputedItem> computedItems = cb.eligibleItems();
        BigDecimal totalCodCollected = cb.totalCodCollected();
        BigDecimal totalShippingFeeDeducted = cb.totalShippingFeeDeducted();
        BigDecimal totalReturnFeeDeducted = cb.totalReturnFeeDeducted();
        BigDecimal previousDebt = cb.previousDebt();
        BigDecimal netPayout = cb.netPayout();

        SettlementBatch batch = SettlementBatch.builder()
                .code(generateUniqueBatchCode())
                .shop(shop)
                .totalCodCollected(totalCodCollected)
                .totalShippingFeeDeducted(totalShippingFeeDeducted)
                .totalReturnFeeDeducted(totalReturnFeeDeducted)
                .previousDebtDeducted(previousDebt)
                .netPayoutAmount(netPayout)
                .status(SettlementStatus.DRAFT)
                .createdBy(actor)
                .paidAt(null)
                .build();

        SettlementBatch savedBatch = settlementBatchRepository.saveAndFlush(batch);

        List<SettlementBatchItem> items = computedItems.stream()
                .map(ci -> SettlementBatchItem.builder()
                        .settlementBatch(savedBatch)
                        .shipment(ci.shipment())
                        .codAmount(ci.codAmount())
                        .shippingFeeDeducted(ci.shippingFeeDeducted())
                        .returnFeeDeducted(ci.returnFeeDeducted())
                        .build())
                .toList();
        List<SettlementBatchItem> savedItems = settlementBatchItemRepository.saveAllAndFlush(items);

        return SettlementBatchDetailResponse.from(savedBatch, savedItems);
    }

    @Transactional
    public void cancelDraftBatch(UUID batchId, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        UserService.requireCentralFinanceAccess(actor);
        cancelDraftBatch(batchId);
    }

    @Transactional
    public void cancelDraftBatch(UUID batchId) {
        SettlementBatch batch = getBatchWithDetailsOrThrow(batchId);
        if (batch.getStatus() != SettlementStatus.DRAFT) {
            throw new ConflictException(
                    "SETTLEMENT_NOT_DRAFT",
                    "Only DRAFT settlement batches can be cancelled"
            );
        }

        // Delete child items first so the BEFORE DELETE trigger still sees parent status = DRAFT
        settlementBatchItemRepository.deleteAllBySettlementBatchId(batchId);
        settlementBatchRepository.delete(batch);
        settlementBatchRepository.flush();
    }

    public SettlementBatchDetailResponse confirmBatch(UUID batchId, UUID actorUserId) {
        try {
            return transactionTemplate.execute(status -> confirmBatchInTx(batchId, actorUserId));
        } catch (ObjectOptimisticLockingFailureException ex) {
            SettlementBatchDetailResponse replayed = findBatchInStatus(batchId, SettlementStatus.CONFIRMED);
            if (replayed != null) {
                return replayed;
            }
            throw new ConflictException("CONCURRENT_SETTLEMENT_UPDATE", "Settlement batch was updated concurrently");
        }
    }

    private SettlementBatchDetailResponse confirmBatchInTx(UUID batchId, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        UserService.requireCentralFinanceAccess(actor);

        SettlementBatch batch = getBatchWithDetailsOrThrow(batchId);
        List<SettlementBatchItem> items = settlementBatchItemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId);
        if (batch.getCreatedBy() != null && batch.getCreatedBy().getId().equals(actor.getId())) {
            throw new ForbiddenException(
                    "MAKER_CHECKER_VIOLATION",
                    "Người lập lô đối soát (Maker) không được tự chốt lô. Vui lòng chuyển Kế toán Trung tâm khác (Checker) phê duyệt."
            );
        }
        if (batch.getStatus() == SettlementStatus.CONFIRMED) {
            return SettlementBatchDetailResponse.from(batch, items);
        }
        if (batch.getStatus() != SettlementStatus.DRAFT) {
            throw new ConflictException(
                    "INVALID_SETTLEMENT_STATUS",
                    "Only DRAFT settlement batches can be confirmed (current: " + batch.getStatus() + ")"
            );
        }

        batch.confirm(actor, Instant.now());
        SettlementBatch saved = settlementBatchRepository.saveAndFlush(batch);
        return SettlementBatchDetailResponse.from(saved, items);
    }

    public SettlementBatchDetailResponse payBatch(UUID batchId, UUID actorUserId) {
        return payBatch(batchId, actorUserId, null);
    }

    public SettlementBatchDetailResponse payBatch(UUID batchId, UUID actorUserId, String paymentReference) {
        try {
            return transactionTemplate.execute(status -> payBatchInTx(batchId, actorUserId, paymentReference));
        } catch (ObjectOptimisticLockingFailureException | DataIntegrityViolationException ex) {
            SettlementBatchDetailResponse replayed = findBatchInStatus(batchId, SettlementStatus.PAID);
            if (replayed != null) {
                return replayed;
            }
            throw new ConflictException("CONCURRENT_SETTLEMENT_UPDATE", "Settlement batch payment conflicted concurrently");
        }
    }

    private SettlementBatchDetailResponse payBatchInTx(UUID batchId, UUID actorUserId, String paymentReference) {
        User actor = userService.getUserEntityById(actorUserId);
        UserService.requireCentralFinanceAccess(actor);

        SettlementBatch batch = getBatchWithDetailsOrThrow(batchId);
        List<SettlementBatchItem> items = settlementBatchItemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId);
        if (batch.getCreatedBy() != null && batch.getCreatedBy().getId().equals(actor.getId())) {
            throw new ForbiddenException(
                    "MAKER_CHECKER_VIOLATION",
                    "Người lập lô đối soát (Maker) không được tự xác nhận thanh toán lô. Vui lòng chuyển Kế toán Trung tâm khác (Checker) thực hiện."
            );
        }
        if (batch.getStatus() == SettlementStatus.PAID) {
            return SettlementBatchDetailResponse.from(batch, items);
        }
        if (batch.getStatus() != SettlementStatus.CONFIRMED) {
            throw new ConflictException(
                    "INVALID_SETTLEMENT_STATUS",
                    "Settlement batch must be CONFIRMED before payment (current: " + batch.getStatus() + ")"
            );
        }

        List<String> unresolvedCodes = settlementBatchItemRepository.findUnresolvedShortageTrackingCodesInBatch(
                batchId, ShipmentStatus.DELIVERED, CodTxType.REMITTED_TO_HUB, BigDecimal.ZERO);
        if (unresolvedCodes != null && !unresolvedCodes.isEmpty()) {
            throw new ConflictException(
                    "HANDOVER_SHORTAGE_UNRESOLVED",
                    "Không thể thanh toán lô đối soát vì còn vận đơn thuộc phiếu bàn giao COD chưa thu đủ về Hub: "
                            + String.join(", ", unresolvedCodes)
            );
        }

        ShopProfile shopProfile = userService.getShopProfileForUpdateOrThrow(batch.getShop().getId());

        if (money(shopProfile.getDebtBalance()).compareTo(money(batch.getPreviousDebtDeducted())) != 0) {
            throw new ConflictException(
                    "SHOP_DEBT_CHANGED",
                    "Shop debt balance changed after this settlement batch was created"
            );
        }

        String ref = (paymentReference != null && !paymentReference.isBlank()) ? paymentReference.trim() : null;
        BigDecimal netPayout = money(batch.getNetPayoutAmount());
        if (netPayout.compareTo(BigDecimal.ZERO) > 0) {
            if (shopProfile.getBankAccountNo() == null || shopProfile.getBankAccountNo().isBlank()) {
                throw new BadRequestException(
                        "MISSING_BANK_ACCOUNT",
                        "Shop bank account must be configured before paying out positive net payout"
                );
            }
            shopProfile.setDebtBalance(ZERO_MONEY);
            userService.saveShopProfile(shopProfile);
            // shortcut: simulated payout transfer; integrate real bank gateway when external payout is added
            log.info("Simulated payout executed for batch={} shopId={} netPayout={} paymentRef={}",
                    batch.getCode(), batch.getShop().getId(), netPayout, ref);
        } else {
            BigDecimal newDebt = money(netPayout.abs());
            shopProfile.setDebtBalance(newDebt);
            userService.saveShopProfile(shopProfile);
        }

        batch.markPaid(actor, Instant.now(), ref);
        SettlementBatch paidBatch = settlementBatchRepository.saveAndFlush(batch);

        String txReason = ref != null ? "CK: " + ref : null;
        List<CodTransaction> settledTxs = items.stream()
                .filter(item -> item.getShipment().getCurrentStatus() == ShipmentStatus.DELIVERED
                        && item.getCodAmount().compareTo(BigDecimal.ZERO) > 0)
                .map(item -> CodTransaction.builder()
                        .shipment(item.getShipment())
                        .shop(paidBatch.getShop())
                        .shipper(null)
                        .txType(CodTxType.SETTLED_TO_SHOP)
                        .amount(money(item.getCodAmount()))
                        .shippingFeeCollected(ZERO_MONEY)
                        .direction(null)
                        .shiftHandover(null)
                        .settlementBatch(paidBatch)
                        .actor(actor)
                        .reason(txReason)
                        .build())
                .toList();
        if (!settledTxs.isEmpty()) {
            codTransactionRepository.saveAllAndFlush(settledTxs);
        }

        if (realtimePublisher != null) {
            realtimePublisher.publishCodUpdated(
                    "COD_SETTLED",
                    paidBatch.getCode(),
                    null,
                    netPayout,
                    "ROLE_ACCOUNTANT",
                    "Thanh toán phiên đối soát " + paidBatch.getCode()
            );
        }

        return SettlementBatchDetailResponse.from(paidBatch, items);
    }

    @Transactional(readOnly = true)
    public SettlementBatchDetailResponse getBatchDetail(UUID batchId, UUID actorUserId, boolean isOps) {
        if (isOps) {
            assertCentralOrAdminRead(actorUserId);
        }
        SettlementBatch batch = getBatchWithDetailsOrThrow(batchId);
        if (!isOps && !batch.getShop().getId().equals(actorUserId)) {
            throw new ForbiddenException("ACCESS_DENIED", "You do not have permission to view this settlement batch");
        }
        List<SettlementBatchItem> items = settlementBatchItemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId);
        return SettlementBatchDetailResponse.from(batch, items);
    }

    @Transactional(readOnly = true)
    public Page<SettlementBatchResponse> listBatchesForOps(
            UUID shopId,
            SettlementStatus status,
            UUID actorUserId,
            Pageable pageable
    ) {
        assertCentralOrAdminRead(actorUserId);
        return listBatches(shopId, status, pageable);
    }

    private void assertCentralOrAdminRead(UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        if (!actor.hasRole(Role.ROLE_ADMIN)) {
            UserService.requireCentralFinanceAccess(actor);
        }
    }

    @Transactional(readOnly = true)
    public Page<SettlementBatchResponse> listBatches(UUID shopId, SettlementStatus status, Pageable pageable) {
        Specification<SettlementBatch> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            if (shopId != null) {
                predicates.add(cb.equal(root.get("shop").get("id"), shopId));
            }
            if (status != null) {
                predicates.add(cb.equal(root.get("status"), status));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };
        return settlementBatchRepository.findAll(spec, pageable).map(SettlementBatchResponse::from);
    }

    private SettlementBatchDetailResponse findBatchInStatus(UUID batchId, SettlementStatus expectedStatus) {
        return transactionTemplate.execute(status -> settlementBatchRepository.findWithDetailsById(batchId)
                .filter(b -> b.getStatus() == expectedStatus)
                .map(b -> SettlementBatchDetailResponse.from(
                        b, settlementBatchItemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId)))
                .orElse(null));
    }

    private SettlementBatch getBatchWithDetailsOrThrow(UUID batchId) {
        return settlementBatchRepository.findWithDetailsById(batchId)
                .orElseThrow(() -> new ResourceNotFoundException("SETTLEMENT_BATCH_NOT_FOUND", "Settlement batch not found: " + batchId));
    }

    private String generateUniqueBatchCode() {
        String datePrefix = DATE_PREFIX.format(LocalDate.now(VN_ZONE));
        for (int i = 0; i < 10; i++) {
            StringBuilder sb = new StringBuilder("SB").append(datePrefix);
            for (int j = 0; j < 6; j++) {
                sb.append(CODE_CHARS.charAt(RANDOM.nextInt(CODE_CHARS.length())));
            }
            String code = sb.toString();
            if (!settlementBatchRepository.existsByCode(code)) {
                return code;
            }
        }
        return "SB" + datePrefix + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();
    }

    private BigDecimal money(BigDecimal value) {
        return (value != null ? value : BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
    }

    private record ComputedItem(
            Shipment shipment,
            BigDecimal codAmount,
            BigDecimal shippingFeeDeducted,
            BigDecimal returnFeeDeducted
    ) {
    }
}

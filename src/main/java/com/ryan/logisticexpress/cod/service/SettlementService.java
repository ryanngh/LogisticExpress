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
import java.util.List;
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

    public SettlementBatchDetailResponse createDraftBatch(UUID shopId, UUID actorUserId) {
        try {
            return transactionTemplate.execute(status -> createDraftBatchInTx(shopId, actorUserId));
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException(
                    "SETTLEMENT_BATCH_CONFLICT",
                    "An active settlement batch already exists for this shop or a shipment is already assigned to a batch"
            );
        }
    }

    private SettlementBatchDetailResponse createDraftBatchInTx(UUID shopId, UUID actorUserId) {
        User actor = userService.getUserEntityById(actorUserId);
        UserService.requireCentralFinanceAccess(actor);
        User shop = userService.getUserEntityById(shopId);
        if (!shop.hasRole(Role.ROLE_SHOP)) {
            throw new BadRequestException("INVALID_SHOP", "Target user does not have shop role");
        }

        // Lock shop_profiles row before aggregating eligible shipments and previous debt
        ShopProfile shopProfile = userService.getShopProfileForUpdateOrThrow(shopId);

        List<Shipment> eligible = settlementBatchItemRepository.findEligibleShipmentsForSettlement(
                shopId,
                ShipmentStatus.DELIVERED,
                ShipmentStatus.RETURNED,
                CodTxType.REMITTED_TO_HUB,
                BigDecimal.ZERO
        );
        if (eligible.isEmpty()) {
            throw new BadRequestException(
                    "NO_ELIGIBLE_SHIPMENTS",
                    "No eligible delivered or returned shipments available for settlement"
            );
        }

        BigDecimal totalCodCollected = ZERO_MONEY;
        BigDecimal totalShippingFeeDeducted = ZERO_MONEY;
        BigDecimal totalReturnFeeDeducted = ZERO_MONEY;

        List<ComputedItem> computedItems = new ArrayList<>(eligible.size());
        for (Shipment shipment : eligible) {
            BigDecimal itemCod;
            BigDecimal itemShippingFeeDeducted;
            BigDecimal itemReturnFeeDeducted;

            if (shipment.getCurrentStatus() == ShipmentStatus.DELIVERED) {
                itemCod = money(shipment.getCodAmount());
                itemShippingFeeDeducted = shipment.getFeePayer() == FeePayer.SENDER
                        ? money(shipment.getShippingFee())
                        : ZERO_MONEY;
                itemReturnFeeDeducted = ZERO_MONEY;
            } else {
                itemCod = ZERO_MONEY;
                itemShippingFeeDeducted = money(shipment.getShippingFee());
                itemReturnFeeDeducted = money(shipment.getReturnFee());
            }

            totalCodCollected = totalCodCollected.add(itemCod);
            totalShippingFeeDeducted = totalShippingFeeDeducted.add(itemShippingFeeDeducted);
            totalReturnFeeDeducted = totalReturnFeeDeducted.add(itemReturnFeeDeducted);
            computedItems.add(new ComputedItem(shipment, itemCod, itemShippingFeeDeducted, itemReturnFeeDeducted));
        }

        totalCodCollected = money(totalCodCollected);
        totalShippingFeeDeducted = money(totalShippingFeeDeducted);
        totalReturnFeeDeducted = money(totalReturnFeeDeducted);
        BigDecimal previousDebt = money(shopProfile.getDebtBalance());
        BigDecimal netPayout = money(totalCodCollected
                .subtract(totalShippingFeeDeducted)
                .subtract(totalReturnFeeDeducted)
                .subtract(previousDebt));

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
        User actor = userService.getUserEntityById(actorUserId);
        UserService.requireCentralFinanceAccess(actor);
        return confirmBatch(batchId);
    }

    public SettlementBatchDetailResponse confirmBatch(UUID batchId) {
        try {
            return transactionTemplate.execute(status -> confirmBatchInTx(batchId));
        } catch (ObjectOptimisticLockingFailureException ex) {
            SettlementBatchDetailResponse replayed = findBatchInStatus(batchId, SettlementStatus.CONFIRMED);
            if (replayed != null) {
                return replayed;
            }
            throw new ConflictException("CONCURRENT_SETTLEMENT_UPDATE", "Settlement batch was updated concurrently");
        }
    }

    private SettlementBatchDetailResponse confirmBatchInTx(UUID batchId) {
        SettlementBatch batch = getBatchWithDetailsOrThrow(batchId);
        List<SettlementBatchItem> items = settlementBatchItemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId);
        if (batch.getStatus() == SettlementStatus.CONFIRMED) {
            return SettlementBatchDetailResponse.from(batch, items);
        }
        if (batch.getStatus() != SettlementStatus.DRAFT) {
            throw new ConflictException(
                    "INVALID_SETTLEMENT_STATUS",
                    "Only DRAFT settlement batches can be confirmed (current: " + batch.getStatus() + ")"
            );
        }

        batch.confirm();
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
        if (batch.getStatus() == SettlementStatus.PAID) {
            return SettlementBatchDetailResponse.from(batch, items);
        }
        if (batch.getStatus() != SettlementStatus.CONFIRMED) {
            throw new ConflictException(
                    "INVALID_SETTLEMENT_STATUS",
                    "Settlement batch must be CONFIRMED before payment (current: " + batch.getStatus() + ")"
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

        batch.markPaid(Instant.now());
        SettlementBatch paidBatch = settlementBatchRepository.saveAndFlush(batch);

        // ponytail: persist bank ref on cod_transactions.reason without schema migration; add column on settlement_batches if 0-COD batches need persisted bank refs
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

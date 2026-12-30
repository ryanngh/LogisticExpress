package com.ryan.logisticexpress.cod;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.Province;
import com.ryan.logisticexpress.address.entity.Ward;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.enums.Region;
import com.ryan.logisticexpress.address.repository.AddressRepository;
import com.ryan.logisticexpress.address.repository.ProvinceRepository;
import com.ryan.logisticexpress.address.repository.WardRepository;
import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRecoveryRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchItemRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchRepository;
import com.ryan.logisticexpress.cod.service.CodLedgerService;
import com.ryan.logisticexpress.cod.service.SettlementService;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.AssignRouteRequest;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.DeliverStopRequest;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.DispatchRouteResponse;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.repository.HubRepository;
import com.ryan.logisticexpress.pricing.dto.CreateRateCardRequest;
import com.ryan.logisticexpress.pricing.dto.RateCardResponse;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.repository.RateCardRepository;
import com.ryan.logisticexpress.pricing.repository.ServiceTypeRepository;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.CompleteReturnRequest;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.FinanceScope;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.repository.ShopProfileRepository;
import com.ryan.logisticexpress.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class CodAndSettlementIntegrationTest {

    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private ProvinceRepository provinceRepository;
    @Autowired
    private WardRepository wardRepository;
    @Autowired
    private AddressRepository addressRepository;
    @Autowired
    private HubRepository hubRepository;
    @Autowired
    private ServiceTypeRepository serviceTypeRepository;
    @Autowired
    private RateCardRepository rateCardRepository;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private ShopProfileRepository shopProfileRepository;
    @Autowired
    private ShipmentRepository shipmentRepository;
    @Autowired
    private CodTransactionRepository codTransactionRepository;
    @Autowired
    private ShiftHandoverRepository shiftHandoverRepository;
    @Autowired
    private ShiftHandoverRecoveryRepository shiftHandoverRecoveryRepository;
    @Autowired
    private SettlementBatchRepository settlementBatchRepository;
    @Autowired
    private SettlementBatchItemRepository settlementBatchItemRepository;
    @Autowired
    private DispatchService dispatchService;
    @Autowired
    private ShipmentService shipmentService;
    @Autowired
    private CodLedgerService codLedgerService;
    @Autowired
    private SettlementService settlementService;
    @Autowired
    private PricingEngineService pricingEngineService;

    @Test
    void dbTriggersAndConstraints_enforceImmutabilityAndLedgerRules() {
        Fixture f = createFixture();
        Shipment s1 = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.RECEIVER,
                new BigDecimal("400000.00"), new BigDecimal("35000.00"), new BigDecimal("435000.00"));

        DispatchRouteResponse route = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(s1.getId()), f.hub.getId(), LocalDate.of(2026, 11, 20), "test"),
                f.dispatcher.getId()
        );
        UUID stopId = route.stops().get(0).id();
        dispatchService.confirmDelivery(stopId, new DeliverStopRequest(null, null, "delivered", null, null), f.shipper.getId());

        List<CodTransaction> txs = codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(s1.getId());
        assertEquals(1, txs.size());
        UUID collectedTxId = txs.get(0).getId();

        // 1. cod_transactions trigger blocks UPDATE and DELETE
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE cod_transactions SET amount = 1 WHERE id = ?", collectedTxId));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("DELETE FROM cod_transactions WHERE id = ?", collectedTxId));

        // 2. Partial unique index blocks duplicate COLLECTED_FROM_RECEIVER
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("""
                        INSERT INTO cod_transactions (shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected)
                        VALUES (?, ?, ?, 'COLLECTED_FROM_RECEIVER', 435000.00, 35000.00)
                        """, s1.getId(), f.shop.getId(), f.shipper.getId()));

        // 3. CHECK constraints: amount > 0, shipping_fee_collected <= amount, direction by tx_type, FK by tx_type
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("""
                        INSERT INTO cod_transactions (shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected, direction, actor_id, reason, related_tx_id)
                        VALUES (?, ?, ?, 'ADJUSTMENT', 0.00, 0.00, 'INCREASE', ?, 'zero amount', ?)
                        """, s1.getId(), f.shop.getId(), f.shipper.getId(), f.accountant.getId(), collectedTxId));

        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("""
                        INSERT INTO cod_transactions (shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected, direction, actor_id, reason, related_tx_id)
                        VALUES (?, ?, ?, 'ADJUSTMENT', 10000.00, 20000.00, 'INCREASE', ?, 'fee > amount', ?)
                        """, s1.getId(), f.shop.getId(), f.shipper.getId(), f.accountant.getId(), collectedTxId));

        // Core type with non-null direction must fail
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("""
                        INSERT INTO cod_transactions (shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected, direction, shift_handover_id)
                        VALUES (?, ?, ?, 'REMITTED_TO_HUB', 10000.00, 0.00, 'INCREASE', NULL)
                        """, s1.getId(), f.shop.getId(), f.shipper.getId()));

        // ADJUSTMENT with NULL direction must fail
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("""
                        INSERT INTO cod_transactions (shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected, direction, actor_id, reason, related_tx_id)
                        VALUES (?, ?, ?, 'ADJUSTMENT', 10000.00, 0.00, NULL, ?, 'missing direction', ?)
                        """, s1.getId(), f.shop.getId(), f.shipper.getId(), f.accountant.getId(), collectedTxId));

        // Valid ADJUSTMENT with direction, actor_id, reason, related_tx_id succeeds
        int insertedAdj = jdbcTemplate.update("""
                INSERT INTO cod_transactions (shipment_id, shop_id, shipper_id, tx_type, amount, shipping_fee_collected, direction, actor_id, reason, related_tx_id)
                VALUES (?, ?, ?, 'ADJUSTMENT', 5000.00, 0.00, 'DECREASE', ?, 'reconciliation correction', ?)
                """, s1.getId(), f.shop.getId(), f.shipper.getId(), f.accountant.getId(), collectedTxId);
        assertEquals(1, insertedAdj);

        // A1/A2/A3 + trigger/constraint tests
        // Note: hubCashier has ROLE_ACCOUNTANT + FinanceScope.HUB; accountant has FinanceScope.CENTRAL.
        // 4. Close handover -> create DRAFT -> cancel DRAFT frees UNIQUE(shipment_id) -> recreate -> CONFIRM locks items via trigger
        ShiftHandoverResponse handover = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 11, 20)), f.shipper.getId());
        codLedgerService.confirmShiftHandover(
                handover.id(),
                new ConfirmShiftHandoverRequest(new BigDecimal("435000.00"), handover.version(), 0),
                f.hubCashier.getId()
        );

        SettlementBatchDetailResponse draft = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        settlementService.cancelDraftBatch(draft.id());
        assertTrue(settlementBatchRepository.findById(draft.id()).isEmpty());

        SettlementBatchDetailResponse recreated = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        settlementService.confirmBatch(recreated.id());
        UUID itemId = recreated.items().get(0).id();

        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE settlement_batch_items SET cod_amount = 0 WHERE id = ?", itemId));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("DELETE FROM settlement_batch_items WHERE id = ?", itemId));

        // 5. rate_cards trigger blocks UPDATE on immutable columns but allows is_active
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE rate_cards SET base_price = 99999.00 WHERE id = ?", f.rateCard.getId()));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE rate_cards SET effective_from = now() + interval '1 day' WHERE id = ?", f.rateCard.getId()));

        RateCardResponse newCard = pricingEngineService.createRateCard(new CreateRateCardRequest(
                f.serviceType.getId(), ZoneType.INTRA_PROVINCE, 1000,
                new BigDecimal("25000.00"), 500, new BigDecimal("5000.00"), new BigDecimal("0.50"), true
        ));
        assertTrue(newCard.isActive());
        assertFalse(rateCardRepository.findById(f.rateCard.getId()).orElseThrow().getIsActive());
    }

    @Test
    void endToEndCodSettlement_handlesSenderPrepaidReceiverReturnedDebtAndBankCheck() {
        Fixture f = createFixture();
        // 1. DELIVERED SENDER COD 500k + ship 30k
        Shipment sSenderCod = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), new BigDecimal("500000.00"));
        // 2. DELIVERED SENDER prepaid COD 0 + ship 20k
        Shipment sPrepaid = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("20000.00"), BigDecimal.ZERO);
        // 3. DELIVERED RECEIVER COD 400k + ship 35k -> amount_to_collect 435k
        Shipment sReceiver = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.RECEIVER,
                new BigDecimal("400000.00"), new BigDecimal("35000.00"), new BigDecimal("435000.00"));
        // 4. Extra OUT_FOR_DELIVERY parcel to verify open handover blocks new deliveries
        Shipment sBlocked = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("100000.00"));
        // 5. RETURNED parcel: base_fee = 20k, return_fee_ratio = 0.50 -> return_fee = 10k, shipping_fee = 20k
        Shipment sReturn = saveShipment(f, ShipmentStatus.IN_RETURN_TRANSIT, FeePayer.RECEIVER,
                new BigDecimal("250000.00"), new BigDecimal("20000.00"), new BigDecimal("270000.00"));

        shipmentService.completeReturnEntity(sReturn.getId(), new CompleteReturnRequest("returned", null, null), f.dispatcher.getId());
        Shipment returnedLoaded = shipmentRepository.findById(sReturn.getId()).orElseThrow();
        assertEquals(new BigDecimal("10000.00"), returnedLoaded.getReturnFee());

        DispatchRouteResponse route = dispatchService.assignManualRoute(
                new AssignRouteRequest(
                        f.shipper.getId(),
                        List.of(sSenderCod.getId(), sPrepaid.getId(), sReceiver.getId(), sBlocked.getId()),
                        f.hub.getId(),
                        LocalDate.of(2026, 11, 21),
                        "route"
                ),
                f.dispatcher.getId()
        );

        UUID blockedStopId = null;
        for (var stop : route.stops()) {
            if (stop.shipmentId().equals(sBlocked.getId())) {
                blockedStopId = stop.id();
                continue;
            }
            dispatchService.confirmDelivery(stop.id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        }
        assertNotNull(blockedStopId);

        // Prepaid order has 0 COD ledger rows
        assertTrue(codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(sPrepaid.getId()).isEmpty());
        // Shipper holding balance = 500k + 435k = 935k
        assertEquals(new BigDecimal("935000.00"),
                codLedgerService.getShipperBalance(f.shipper.getId(), f.shipper.getId(), false).holdingBalance());

        // Open shift handover -> blocks new deliveries
        ShiftHandoverResponse opened = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 11, 21)), f.shipper.getId());
        assertEquals(new BigDecimal("935000.00"), opened.totalCodExpected());

        UUID finalBlockedStopId = blockedStopId;
        ConflictException openBlock = assertThrows(ConflictException.class, () ->
                dispatchService.confirmDelivery(finalBlockedStopId, new DeliverStopRequest(null, null, "late", null, null), f.shipper.getId()));
        assertEquals("SHIFT_HANDOVER_OPEN", openBlock.getErrorCode());

        // Confirm shift handover -> inserts REMITTED_TO_HUB and zeroes shipper holding balance
        ShiftHandoverResponse confirmed = codLedgerService.confirmShiftHandover(
                opened.id(),
                new ConfirmShiftHandoverRequest(new BigDecimal("935000.00"), opened.version(), 0),
                f.hubCashier.getId()
        );
        assertEquals(ShiftHandoverStatus.CONFIRMED, confirmed.status());
        assertEquals(new BigDecimal("0.00"),
                codLedgerService.getShipperBalance(f.shipper.getId(), f.shipper.getId(), false).holdingBalance());

        // Create DRAFT settlement batch -> confirm -> check bank account required for Net Payout > 0
        SettlementBatchDetailResponse draft = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        // COD = 500k + 0 + 400k + 0 = 900k (RECEIVER 35k shipping NOT included)
        assertEquals(new BigDecimal("900000.00"), draft.totalCodCollected());
        // Shipping deducted = 30k (sender) + 20k (prepaid) + 0 (receiver delivered) + 20k (returned) = 70k
        assertEquals(new BigDecimal("70000.00"), draft.totalShippingFeeDeducted());
        assertEquals(new BigDecimal("10000.00"), draft.totalReturnFeeDeducted());
        assertEquals(new BigDecimal("820000.00"), draft.netPayoutAmount());

        settlementService.confirmBatch(draft.id());
        BadRequestException missingBank = assertThrows(BadRequestException.class,
                () -> settlementService.payBatch(draft.id(), f.accountant.getId()));
        assertEquals("MISSING_BANK_ACCOUNT", missingBank.getErrorCode());

        // Configure shop bank account and pay
        ShopProfile profile = shopProfileRepository.findById(f.shop.getId()).orElseThrow();
        profile.setBankName("Vietcombank");
        profile.setBankAccountNo("0123456789");
        profile.setBankAccountHolder("SHOP TEST");
        shopProfileRepository.saveAndFlush(profile);

        SettlementBatchDetailResponse paid = settlementService.payBatch(draft.id(), f.accountant.getId());
        assertEquals(SettlementStatus.PAID, paid.status());
        assertNotNull(paid.paidAt());

        // SETTLED_TO_SHOP.amount == gross cod_amount (500k and 400k), NOT net_payout_amount (820k)
        List<CodTransaction> senderTxs = codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(sSenderCod.getId());
        CodTransaction settledSender = senderTxs.stream()
                .filter(t -> t.getTxType() == CodTxType.SETTLED_TO_SHOP).findFirst().orElseThrow();
        assertEquals(new BigDecimal("500000.00"), settledSender.getAmount());
        assertEquals(new BigDecimal("0.00"), settledSender.getShippingFeeCollected());

        List<CodTransaction> receiverTxs = codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(sReceiver.getId());
        CodTransaction settledReceiver = receiverTxs.stream()
                .filter(t -> t.getTxType() == CodTxType.SETTLED_TO_SHOP).findFirst().orElseThrow();
        assertEquals(new BigDecimal("400000.00"), settledReceiver.getAmount());
        assertEquals(new BigDecimal("0.00"), settledReceiver.getShippingFeeCollected());

        // Cycle 2: negative Net Payout carries debt into shop_profiles.debt_balance
        Shipment sReturn2 = saveShipment(f, ShipmentStatus.IN_RETURN_TRANSIT, FeePayer.SENDER,
                new BigDecimal("150000.00"), new BigDecimal("20000.00"), new BigDecimal("150000.00"));
        shipmentService.completeReturnEntity(sReturn2.getId(), new CompleteReturnRequest("returned 2", null, null), f.dispatcher.getId());

        SettlementBatchDetailResponse batch2 = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        assertEquals(new BigDecimal("-30000.00"), batch2.netPayoutAmount());
        settlementService.confirmBatch(batch2.id());
        SettlementBatchDetailResponse paid2 = settlementService.payBatch(batch2.id(), f.accountant.getId());
        assertEquals(SettlementStatus.PAID, paid2.status());
        assertEquals(new BigDecimal("30000.00"),
                shopProfileRepository.findById(f.shop.getId()).orElseThrow().getDebtBalance());

        // Cycle 3: positive COD deducts previous 30k debt and clears debt_balance to 0
        Shipment sCycle3 = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("100000.00"));
        DispatchRouteResponse route3 = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(sCycle3.getId()), f.hub.getId(), LocalDate.of(2026, 11, 22), "r3"),
                f.dispatcher.getId()
        );
        dispatchService.confirmDelivery(route3.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        ShiftHandoverResponse h3 = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 11, 22)), f.shipper.getId());
        codLedgerService.confirmShiftHandover(h3.id(),
                new ConfirmShiftHandoverRequest(new BigDecimal("100000.00"), h3.version(), 0), f.hubCashier.getId());

        SettlementBatchDetailResponse batch3 = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        assertEquals(new BigDecimal("30000.00"), batch3.previousDebtDeducted());
        assertEquals(new BigDecimal("50000.00"), batch3.netPayoutAmount());
        settlementService.confirmBatch(batch3.id());
        settlementService.payBatch(batch3.id(), f.accountant.getId());
        assertEquals(new BigDecimal("0.00"),
                shopProfileRepository.findById(f.shop.getId()).orElseThrow().getDebtBalance());
    }

    @Test
    void concurrency_handoverConfirmSettlementCreationAndDebtOptimisticLock() throws Exception {
        Fixture f = createFixture();
        Shipment s1 = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("300000.00"), new BigDecimal("25000.00"), new BigDecimal("300000.00"));
        DispatchRouteResponse route = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(s1.getId()), f.hub.getId(), LocalDate.of(2026, 11, 23), "conc"),
                f.dispatcher.getId()
        );
        dispatchService.confirmDelivery(route.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        ShiftHandoverResponse opened = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 11, 23)), f.shipper.getId());

        // 1. Concurrent confirmShiftHandover -> exactly 1 succeeds, 1 throws ConflictException, only 1 REMITTED_TO_HUB created
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch startConfirm = new CountDownLatch(1);
            AtomicInteger confirmedCount = new AtomicInteger();
            AtomicInteger confirmConflicts = new AtomicInteger();
            Runnable confirmTask = () -> {
                try {
                    startConfirm.await();
                    ShiftHandoverResponse res = codLedgerService.confirmShiftHandover(
                            opened.id(),
                            new ConfirmShiftHandoverRequest(new BigDecimal("300000.00"), opened.version(), 0),
                            f.hubCashier.getId()
                    );
                    if (res.status() == ShiftHandoverStatus.CONFIRMED) {
                        confirmedCount.incrementAndGet();
                    }
                } catch (ConflictException ex) {
                    confirmConflicts.incrementAndGet();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
            };
            Future<?> c1 = pool.submit(confirmTask);
            Future<?> c2 = pool.submit(confirmTask);
            startConfirm.countDown();

            c1.get(15, TimeUnit.SECONDS);
            c2.get(15, TimeUnit.SECONDS);
            assertEquals(1, confirmedCount.get());
            assertEquals(1, confirmConflicts.get());

            long remittedCount = codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(s1.getId()).stream()
                    .filter(t -> t.getTxType() == CodTxType.REMITTED_TO_HUB)
                    .count();
            assertEquals(1, remittedCount);

            // 2. Concurrent createDraftBatch for same shop -> exactly 1 succeeds, 1 throws ConflictException
            CountDownLatch startBatch = new CountDownLatch(1);
            AtomicInteger created = new AtomicInteger();
            AtomicInteger conflicts = new AtomicInteger();
            Runnable createTask = () -> {
                try {
                    startBatch.await();
                    settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
                    created.incrementAndGet();
                } catch (ConflictException | BadRequestException ex) {
                    conflicts.incrementAndGet();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
            };
            Future<?> b1 = pool.submit(createTask);
            Future<?> b2 = pool.submit(createTask);
            startBatch.countDown();
            b1.get(15, TimeUnit.SECONDS);
            b2.get(15, TimeUnit.SECONDS);

            assertEquals(1, created.get());
            assertEquals(1, conflicts.get());
            assertEquals(1, settlementBatchItemRepository.findAll().stream()
                    .filter(i -> i.getShipment().getId().equals(s1.getId())).count());
        } finally {
            pool.shutdownNow();
        }

        // 3. Optimistic lock on shop_profiles.debt_balance (@Version)
        ShopProfile stale = shopProfileRepository.findById(f.shop.getId()).orElseThrow();
        ShopProfile fresh = shopProfileRepository.findById(f.shop.getId()).orElseThrow();
        fresh.setDebtBalance(new BigDecimal("15000.00"));
        shopProfileRepository.saveAndFlush(fresh);

        stale.setDebtBalance(new BigDecimal("25000.00"));
        assertThrows(ObjectOptimisticLockingFailureException.class, () -> shopProfileRepository.saveAndFlush(stale));
    }

    @Test
    void a1_a2_shiftHandoverDiscrepancyAndRecovery_noShopAdjustment_appendOnly_andConcurrentSafe() throws Exception {
        Fixture f = createFixture();
        Shipment s1 = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("300000.00"), new BigDecimal("20000.00"), new BigDecimal("300000.00"));
        Shipment s2 = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("200000.00"), new BigDecimal("20000.00"), new BigDecimal("200000.00"));
        DispatchRouteResponse r1 = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(s1.getId(), s2.getId()), f.hub.getId(), LocalDate.of(2026, 12, 1), "a1a2"),
                f.dispatcher.getId()
        );
        for (var st : r1.stops()) {
            dispatchService.confirmDelivery(st.id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        }

        // Partial shortage: expected 500k, remitted 350k (shortage 150k)
        ShiftHandoverResponse hShort = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 12, 1)), f.shipper.getId());
        ShiftHandoverResponse hShortConfirmed = codLedgerService.confirmShiftHandover(
                hShort.id(),
                new ConfirmShiftHandoverRequest(new BigDecimal("350000.00"), hShort.version(), 0, "Thiếu tiền mặt cuối ca"),
                f.hubCashier.getId()
        );
        assertEquals(ShiftHandoverStatus.DISCREPANCY, hShortConfirmed.status());
        assertEquals(ShortageRecoveryStatus.PENDING_RECOVERY, hShortConfirmed.recoveryStatus());
        assertEquals(new BigDecimal("150000.00"), hShortConfirmed.remainingShortageAmount());

        // A1: ZERO ADJUSTMENT rows attached to any Shop
        long adjCount = codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(s1.getId()).stream()
                .filter(t -> t.getTxType() == CodTxType.ADJUSTMENT).count()
                + codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(s2.getId()).stream()
                .filter(t -> t.getTxType() == CodTxType.ADJUSTMENT).count();
        assertEquals(0, adjCount);

        // A2: holdingBalance still holds unrecovered shortage 150k, totalRemitted is actual cash 350k
        ShipperBalanceResponse bal1 = codLedgerService.getShipperBalance(f.shipper.getId(), f.shipper.getId(), false);
        assertEquals(new BigDecimal("500000.00"), bal1.totalCollected());
        assertEquals(new BigDecimal("350000.00"), bal1.totalRemitted());
        assertEquals(new BigDecimal("150000.00"), bal1.outstandingShortage());
        assertEquals(new BigDecimal("150000.00"), bal1.holdingBalance());

        // Recovery #1 (50k) + idempotent replay
        ShiftHandoverDetailResponse rec1 = codLedgerService.recoverShiftShortage(
                hShort.id(), new RecoverShortageRequest(new BigDecimal("50000.00"), "Thu bù đợt 1", "IDEM-1"), f.hubCashier.getId());
        assertEquals(ShortageRecoveryStatus.PENDING_RECOVERY, rec1.recoveryStatus());
        assertEquals(new BigDecimal("50000.00"), rec1.recoveredAmount());
        assertEquals(new BigDecimal("100000.00"), rec1.remainingShortageAmount());
        assertEquals(1, rec1.recoveries().size());

        ShiftHandoverDetailResponse rec1Replay = codLedgerService.recoverShiftShortage(
                hShort.id(), new RecoverShortageRequest(new BigDecimal("50000.00"), "replay", "IDEM-1"), f.hubCashier.getId());
        assertEquals(1, rec1Replay.recoveries().size());
        assertEquals(new BigDecimal("50000.00"), rec1Replay.recoveredAmount());

        // Over-recovery rejected (120k > 100k remaining)
        BadRequestException overEx = assertThrows(BadRequestException.class, () ->
                codLedgerService.recoverShiftShortage(
                        hShort.id(), new RecoverShortageRequest(new BigDecimal("120000.00"), "vượt mức", "IDEM-OVER"), f.hubCashier.getId()));
        assertEquals("RECOVERY_EXCEEDS_SHORTAGE", overEx.getErrorCode());

        // Append-only trigger blocks UPDATE and DELETE on shift_handover_recoveries
        UUID recId = rec1.recoveries().get(0).id();
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("UPDATE shift_handover_recoveries SET amount = 1 WHERE id = ?", recId));
        assertThrows(DataAccessException.class, () ->
                jdbcTemplate.update("DELETE FROM shift_handover_recoveries WHERE id = ?", recId));

        // Concurrent recoveries of 100k each (only 100k left) -> exactly 1 succeeds, 1 fails
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch latch = new CountDownLatch(1);
            AtomicInteger ok = new AtomicInteger();
            AtomicInteger rejected = new AtomicInteger();
            for (int i = 0; i < 2; i++) {
                final int idx = i;
                pool.submit(() -> {
                    try {
                        latch.await();
                        codLedgerService.recoverShiftShortage(
                                hShort.id(),
                                new RecoverShortageRequest(new BigDecimal("100000.00"), "concurrent " + idx, "CONC-" + idx),
                                f.hubCashier.getId()
                        );
                        ok.incrementAndGet();
                    } catch (BadRequestException | ConflictException ex) {
                        rejected.incrementAndGet();
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                    }
                });
            }
            latch.countDown();
            pool.shutdown();
            assertTrue(pool.awaitTermination(15, TimeUnit.SECONDS));
            assertEquals(1, ok.get());
            assertEquals(1, rejected.get());
        } finally {
            pool.shutdownNow();
        }

        // Fully recovered -> balance 0
        ShipperBalanceResponse balDone = codLedgerService.getShipperBalance(f.shipper.getId(), f.shipper.getId(), false);
        assertEquals(new BigDecimal("0.00"), balDone.outstandingShortage());
        assertEquals(new BigDecimal("0.00"), balDone.holdingBalance());
        assertEquals(new BigDecimal("500000.00"), balDone.totalRemitted());
        assertEquals(ShortageRecoveryStatus.RECOVERED, shiftHandoverRepository.findById(hShort.id()).orElseThrow().getRecoveryStatus());

        // Full shortage (0 remitted) + Overage (remitted > expected)
        Shipment sFull = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("100000.00"));
        DispatchRouteResponse r2 = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(sFull.getId()), f.hub.getId(), LocalDate.of(2026, 12, 2), "fullshort"),
                f.dispatcher.getId()
        );
        dispatchService.confirmDelivery(r2.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        ShiftHandoverResponse hFull = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 12, 2)), f.shipper.getId());
        ShiftHandoverResponse hFullDone = codLedgerService.confirmShiftHandover(
                hFull.id(), new ConfirmShiftHandoverRequest(BigDecimal.ZERO, hFull.version(), 0, "Chưa nộp tiền"), f.hubCashier.getId());
        assertEquals(ShortageRecoveryStatus.PENDING_RECOVERY, hFullDone.recoveryStatus());
        assertEquals(new BigDecimal("100000.00"), hFullDone.remainingShortageAmount());

        Shipment sOver = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("80000.00"), new BigDecimal("20000.00"), new BigDecimal("80000.00"));
        DispatchRouteResponse r3 = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(sOver.getId()), f.hub.getId(), LocalDate.of(2026, 12, 3), "over"),
                f.dispatcher.getId()
        );
        dispatchService.confirmDelivery(r3.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        ShiftHandoverResponse hOver = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 12, 3)), f.shipper.getId());
        ShiftHandoverResponse hOverDone = codLedgerService.confirmShiftHandover(
                hOver.id(), new ConfirmShiftHandoverRequest(new BigDecimal("95000.00"), hOver.version(), 0, "Shipper nộp thừa"), f.hubCashier.getId());
        assertEquals(ShiftHandoverStatus.DISCREPANCY, hOverDone.status());
        assertEquals(ShortageRecoveryStatus.NONE, hOverDone.recoveryStatus());
        ShipperBalanceResponse balOver = codLedgerService.getShipperBalance(f.shipper.getId(), f.shipper.getId(), false);
        assertEquals(new BigDecimal("15000.00"), balOver.overageAmount());
        assertEquals(new BigDecimal("100000.00"), balOver.outstandingShortage());
        assertTrue(codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(sOver.getId()).stream()
                .noneMatch(t -> t.getTxType() == CodTxType.ADJUSTMENT));
    }

    @Test
    void a3_a6_settlementPaymentReferenceForReturnedOnlyAndFinanceSummaryBreakdown() {
        Fixture f = createFixture();
        ShopProfile profile = shopProfileRepository.findById(f.shop.getId()).orElseThrow();
        profile.setBankName("VCB");
        profile.setBankAccountNo("999888777");
        profile.setBankAccountHolder("SHOP REF TEST");
        shopProfileRepository.saveAndFlush(profile);

        // Snapshot baseline summary (earlier tests also share DB)
        CodFinanceSummaryResponse before = codLedgerService.getFinanceSummary(null, f.accountant.getId());

        // 1. RETURNED-only batch (0 COD, 0 SETTLED_TO_SHOP) -> paymentReference MUST still persist
        Shipment sRet = saveShipment(f, ShipmentStatus.IN_RETURN_TRANSIT, FeePayer.SENDER,
                new BigDecimal("200000.00"), new BigDecimal("20000.00"), new BigDecimal("200000.00"));
        shipmentService.completeReturnEntity(sRet.getId(), new CompleteReturnRequest("returned only", null, null), f.dispatcher.getId());
        SettlementBatchDetailResponse retBatch = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        settlementService.confirmBatch(retBatch.id());
        SettlementBatchDetailResponse retPaid = settlementService.payBatch(retBatch.id(), f.accountant.getId(), "VCB-RET-001");
        assertEquals("VCB-RET-001", retPaid.paymentReference());
        assertEquals("VCB-RET-001", settlementBatchRepository.findById(retBatch.id()).orElseThrow().getPaymentReference());
        assertTrue(codTransactionRepository.findByShipmentIdOrderByCreatedAtAsc(sRet.getId()).isEmpty());

        // 2. COD-only batch + previous debt 30k deducted
        Shipment sCod = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), new BigDecimal("500000.00"));
        DispatchRouteResponse rCod = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(sCod.getId()), f.hub.getId(), LocalDate.of(2026, 12, 4), "cod"),
                f.dispatcher.getId()
        );
        dispatchService.confirmDelivery(rCod.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        ShiftHandoverResponse hCod = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 12, 4)), f.shipper.getId());
        codLedgerService.confirmShiftHandover(hCod.id(), new ConfirmShiftHandoverRequest(new BigDecimal("500000.00"), hCod.version(), 0), f.hubCashier.getId());

        SettlementBatchDetailResponse codBatch = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        settlementService.confirmBatch(codBatch.id());
        SettlementBatchDetailResponse codPaid = settlementService.payBatch(codBatch.id(), f.accountant.getId(), "VCB-COD-002");
        assertEquals("VCB-COD-002", codPaid.paymentReference());
        assertEquals(new BigDecimal("440000.00"), codPaid.netPayoutAmount()); // 500k - 30k ship - 30k prev debt

        // 3. Mixed batch (COD + RETURNED)
        Shipment sMixDel = saveShipment(f, ShipmentStatus.AT_DEST_HUB, FeePayer.SENDER,
                new BigDecimal("300000.00"), new BigDecimal("25000.00"), new BigDecimal("300000.00"));
        Shipment sMixRet = saveShipment(f, ShipmentStatus.IN_RETURN_TRANSIT, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("100000.00"));
        shipmentService.completeReturnEntity(sMixRet.getId(), new CompleteReturnRequest("ret mix", null, null), f.dispatcher.getId());
        DispatchRouteResponse rMix = dispatchService.assignManualRoute(
                new AssignRouteRequest(f.shipper.getId(), List.of(sMixDel.getId()), f.hub.getId(), LocalDate.of(2026, 12, 5), "mix"),
                f.dispatcher.getId()
        );
        dispatchService.confirmDelivery(rMix.stops().get(0).id(), new DeliverStopRequest(null, null, "ok", null, null), f.shipper.getId());
        ShiftHandoverResponse hMix = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(f.hub.getId(), LocalDate.of(2026, 12, 5)), f.shipper.getId());
        codLedgerService.confirmShiftHandover(hMix.id(), new ConfirmShiftHandoverRequest(new BigDecimal("300000.00"), hMix.version(), 0), f.hubCashier.getId());

        SettlementBatchDetailResponse mixBatch = settlementService.createDraftBatch(f.shop.getId(), f.accountant.getId());
        settlementService.confirmBatch(mixBatch.id());
        SettlementBatchDetailResponse mixPaid = settlementService.payBatch(mixBatch.id(), f.accountant.getId(), "VCB-MIX-003");
        assertEquals("VCB-MIX-003", mixPaid.paymentReference());
        assertEquals(new BigDecimal("245000.00"), mixPaid.netPayoutAmount()); // 300k - 25k - 20k - 10k

        // A6: verify finance summary separates goods COD, shipping fee, return fee, net payout paid
        CodFinanceSummaryResponse after = codLedgerService.getFinanceSummary(null, f.accountant.getId());
        assertEquals(new BigDecimal("800000.00"), after.totalGoodsCodSettled().subtract(before.totalGoodsCodSettled()));
        assertEquals(new BigDecimal("95000.00"), after.totalShippingFeeDeducted().subtract(before.totalShippingFeeDeducted())); // 20k+30k+25k+20k
        assertEquals(new BigDecimal("20000.00"), after.totalReturnFeeDeducted().subtract(before.totalReturnFeeDeducted())); // 10k+10k
        assertEquals(new BigDecimal("685000.00"), after.totalNetPayoutPaidToShop().subtract(before.totalNetPayoutPaidToShop())); // 440k+245k
        assertEquals(after.totalNetPayoutPaidToShop(), after.totalSettledToShop());
    }

    private Fixture createFixture() {
        String tag = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        Province province = provinceRepository.saveAndFlush(Province.builder()
                .code("P" + tag)
                .name("Province " + tag)
                .region(Region.SOUTH)
                .build());
        Ward ward = wardRepository.saveAndFlush(Ward.builder()
                .code("W" + tag)
                .province(province)
                .name("Ward " + tag)
                .centerLat(new BigDecimal("10.776889"))
                .centerLng(new BigDecimal("106.700806"))
                .build());
        Address address = addressRepository.saveAndFlush(Address.builder()
                .rawText("123 Main St, Ward " + tag)
                .streetDetail("123 Main St")
                .province(province)
                .ward(ward)
                .lat(new BigDecimal("10.776889"))
                .lng(new BigDecimal("106.700806"))
                .matchScore(new BigDecimal("1.000"))
                .normalizationStatus(NormalizationStatus.VERIFIED)
                .build());
        Hub hub = hubRepository.saveAndFlush(Hub.builder()
                .code("HUB_" + tag.toUpperCase())
                .name("Hub " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE)
                .addressId(address.getId())
                .lat(new BigDecimal("10.776889"))
                .lng(new BigDecimal("106.700806"))
                .build());
        ServiceType st = serviceTypeRepository.findByCode("STANDARD")
                .orElseGet(() -> serviceTypeRepository.saveAndFlush(ServiceType.builder()
                        .code("STANDARD")
                        .name("Standard")
                        .volumetricDivisor(6000)
                        .slaHours(48)
                        .build()));
        RateCardResponse createdRc = pricingEngineService.createRateCard(new CreateRateCardRequest(
                st.getId(),
                ZoneType.INTRA_PROVINCE,
                1000,
                new BigDecimal("20000.00"),
                500,
                new BigDecimal("5000.00"),
                new BigDecimal("0.50"),
                true
        ));
        RateCard rc = rateCardRepository.findById(createdRc.id()).orElseThrow();

        User shop = User.builder()
                .username("shop_" + tag)
                .email("shop_" + tag + "@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_SHOP))
                .build();
        shop.setShopProfile(ShopProfile.builder()
                .user(shop)
                .shopName("Shop " + tag)
                .debtBalance(BigDecimal.ZERO)
                .build());
        shop = userRepository.saveAndFlush(shop);

        User shipper = saveStaffUser("shp_" + tag, Role.ROLE_SHIPPER, hub.getId(), "S" + tag, null);
        User hubCashier = saveStaffUser("csh_" + tag, Role.ROLE_ACCOUNTANT, hub.getId(), "C" + tag, FinanceScope.HUB);
        User dispatcher = saveStaffUser("dsp_" + tag, Role.ROLE_DISPATCHER, hub.getId(), "D" + tag, null);
        User accountant = saveStaffUser("acc_" + tag, Role.ROLE_ACCOUNTANT, null, "A" + tag, FinanceScope.CENTRAL);

        return new Fixture(hub, address, st, rc, shop, shipper, hubCashier, dispatcher, accountant);
    }

    private User saveStaffUser(String username, Role role, UUID hubId, String empCode, FinanceScope financeScope) {
        User user = User.builder()
                .username(username)
                .email(username + "@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(role))
                .build();
        StaffProfile sp = StaffProfile.builder()
                .user(user)
                .hubId(hubId)
                .financeScope(financeScope)
                .employeeCode(empCode.toUpperCase())
                .build();
        user.setStaffProfile(sp);
        return userRepository.saveAndFlush(user);
    }

    private Shipment saveShipment(
            Fixture f,
            ShipmentStatus status,
            FeePayer feePayer,
            BigDecimal codAmount,
            BigDecimal shippingFee,
            BigDecimal amountToCollect
    ) {
        String code = "LE261129" + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();
        return shipmentRepository.saveAndFlush(Shipment.builder()
                .trackingCode(code)
                .shop(f.shop)
                .serviceType(f.serviceType)
                .rateCard(f.rateCard)
                .currentStatus(status)
                .originHub(f.hub)
                .destHub(f.hub)
                .currentHub(f.hub)
                .senderName("Sender")
                .senderPhone("0901234567")
                .pickupAddress(f.address)
                .receiverName("Receiver")
                .receiverPhone("0907654321")
                .deliveryAddress(f.address)
                .actualWeightGram(1000)
                .chargeableWeightGram(1000)
                .declaredValue(BigDecimal.ZERO)
                .codAmount(codAmount)
                .baseFee(shippingFee)
                .shippingFee(shippingFee)
                .insuranceFee(BigDecimal.ZERO)
                .returnFee(BigDecimal.ZERO)
                .feePayer(feePayer)
                .amountToCollect(amountToCollect)
                .build());
    }

    private record Fixture(
            Hub hub,
            Address address,
            ServiceType serviceType,
            RateCard rateCard,
            User shop,
            User shipper,
            User hubCashier,
            User dispatcher,
            User accountant
    ) {
    }
}

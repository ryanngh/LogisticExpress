package com.ryan.logisticexpress.cod;

import com.ryan.logisticexpress.cod.dto.CodDtos.*;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRecoveryRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRepository;
import com.ryan.logisticexpress.cod.service.CodLedgerService;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.dispatch.dto.DispatchDtos.DeliverStopRequest;
import com.ryan.logisticexpress.dispatch.entity.DeliveryStop;
import com.ryan.logisticexpress.dispatch.entity.DispatchRoute;
import com.ryan.logisticexpress.dispatch.enums.RouteStatus;
import com.ryan.logisticexpress.dispatch.enums.StopStatus;
import com.ryan.logisticexpress.dispatch.repository.DeliveryStopRepository;
import com.ryan.logisticexpress.dispatch.repository.DispatchRouteRepository;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.privacy.service.PhoneMaskingService;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.shipment.service.ShipmentStateMachine;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.FinanceScope;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.service.UserService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class CodLedgerServiceTest {

    private CodTransactionRepository codTransactionRepository;
    private ShiftHandoverRepository shiftHandoverRepository;
    private ShiftHandoverRecoveryRepository shiftHandoverRecoveryRepository;
    private UserService userService;
    private HubOperationService hubOperationService;
    private TransactionTemplate transactionTemplate;
    private CodLedgerService codLedgerService;

    private Hub hub;
    private Hub otherHub;
    private User shop;
    private User shipper;
    private User hubStaff;
    private User otherHubStaff;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        codTransactionRepository = mock(CodTransactionRepository.class);
        shiftHandoverRepository = mock(ShiftHandoverRepository.class);
        shiftHandoverRecoveryRepository = mock(ShiftHandoverRecoveryRepository.class);
        userService = mock(UserService.class);
        hubOperationService = mock(HubOperationService.class);
        transactionTemplate = mock(TransactionTemplate.class);
        when(transactionTemplate.execute(any())).thenAnswer(invocation -> {
            TransactionCallback<?> cb = invocation.getArgument(0);
            return cb.doInTransaction(mock(TransactionStatus.class));
        });

        codLedgerService = new CodLedgerService(
                codTransactionRepository,
                shiftHandoverRepository,
                shiftHandoverRecoveryRepository,
                userService,
                hubOperationService,
                transactionTemplate,
                null,
                null
        );

        hub = Hub.builder()
                .id(UUID.randomUUID())
                .code("HUB-HCM-01")
                .name("HCM Hub")
                .level(HubLevel.LOCAL_POST_OFFICE)
                .lat(new BigDecimal("10.776889"))
                .lng(new BigDecimal("106.700806"))
                .build();
        otherHub = Hub.builder()
                .id(UUID.randomUUID())
                .code("HUB-HN-01")
                .name("HN Hub")
                .level(HubLevel.LOCAL_POST_OFFICE)
                .lat(new BigDecimal("21.028511"))
                .lng(new BigDecimal("105.804817"))
                .build();

        shop = User.builder()
                .id(UUID.randomUUID())
                .username("shop_fashion")
                .email("shop@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_SHOP))
                .build();

        UUID shipperId = UUID.randomUUID();
        shipper = User.builder()
                .id(shipperId)
                .username("shipper_01")
                .email("shipper01@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_SHIPPER))
                .build();
        shipper.setStaffProfile(StaffProfile.builder()
                .userId(shipperId)
                .hubId(hub.getId())
                .employeeCode("EMP-SHP-01")
                .build());

        UUID staffId = UUID.randomUUID();
        hubStaff = User.builder()
                .id(staffId)
                .username("hub_staff_hcm")
                .email("staff@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_ACCOUNTANT))
                .build();
        hubStaff.setStaffProfile(StaffProfile.builder()
                .userId(staffId)
                .hubId(hub.getId())
                .financeScope(FinanceScope.HUB)
                .employeeCode("EMP-HUB-01")
                .build());

        UUID otherStaffId = UUID.randomUUID();
        otherHubStaff = User.builder()
                .id(otherStaffId)
                .username("hub_staff_hn")
                .email("staffhn@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_ACCOUNTANT))
                .build();
        otherHubStaff.setStaffProfile(StaffProfile.builder()
                .userId(otherStaffId)
                .hubId(otherHub.getId())
                .financeScope(FinanceScope.HUB)
                .employeeCode("EMP-HUB-02")
                .build());
    }

    @Test
    void recordCollectedOnDelivery_senderPaysWithCod_recordsZeroShippingFeeCollected() {
        Shipment shipment = buildShipment("LE261129AAA001", FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), new BigDecimal("500000.00"));
        when(codTransactionRepository.saveAndFlush(any(CodTransaction.class)))
                .thenAnswer(inv -> inv.getArgument(0));

        CodTransaction tx = codLedgerService.recordCollectedOnDelivery(shipment, shipper);

        assertNotNull(tx);
        assertEquals(CodTxType.COLLECTED_FROM_RECEIVER, tx.getTxType());
        assertEquals(new BigDecimal("500000.00"), tx.getAmount());
        assertEquals(new BigDecimal("0.00"), tx.getShippingFeeCollected());
        assertEquals(new BigDecimal("500000.00"), tx.getGoodsCodAmount());
        assertNull(tx.getDirection());
        assertNull(tx.getShiftHandover());
        assertNull(tx.getSettlementBatch());
    }

    @Test
    void recordCollectedOnDelivery_senderPaysZeroCod_skipsInsert() {
        Shipment prepaid = buildShipment("LE261129AAA002", FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), BigDecimal.ZERO);

        CodTransaction tx = codLedgerService.recordCollectedOnDelivery(prepaid, shipper);

        assertNull(tx);
        verify(codTransactionRepository, never()).saveAndFlush(any());
    }

    @Test
    void recordCollectedOnDelivery_receiverPays_recordsShippingFeeCollectedSeparately() {
        Shipment shipment = buildShipment("LE261129AAA003", FeePayer.RECEIVER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), new BigDecimal("530000.00"));
        when(codTransactionRepository.saveAndFlush(any(CodTransaction.class)))
                .thenAnswer(inv -> inv.getArgument(0));

        CodTransaction tx = codLedgerService.recordCollectedOnDelivery(shipment, shipper);

        assertNotNull(tx);
        assertEquals(new BigDecimal("530000.00"), tx.getAmount());
        assertEquals(new BigDecimal("30000.00"), tx.getShippingFeeCollected());
        assertEquals(new BigDecimal("500000.00"), tx.getGoodsCodAmount());
        assertNull(tx.getDirection());
    }

    @Test
    void dispatchConfirmDelivery_blocksWhenShipperHasOpenHandover() {
        DispatchRouteRepository routeRepo = mock(DispatchRouteRepository.class);
        DeliveryStopRepository stopRepo = mock(DeliveryStopRepository.class);
        ShipmentService shipmentService = mock(ShipmentService.class);
        ShipmentStateMachine stateMachine = mock(ShipmentStateMachine.class);
        PhoneMaskingService maskingService = mock(PhoneMaskingService.class);

        DispatchService dispatchService = new DispatchService(
                routeRepo,
                stopRepo,
                shipmentService,
                stateMachine,
                hubOperationService,
                userService,
                maskingService,
                codLedgerService,
                transactionTemplate,
                "uploads/pod"
        );

        Shipment shipment = buildShipment("LE261129AAA004", FeePayer.SENDER,
                new BigDecimal("200000.00"), new BigDecimal("20000.00"), new BigDecimal("200000.00"));
        shipment.transitionToStatus(ShipmentStatus.OUT_FOR_DELIVERY);
        shipment.assignDeliveryShipper(shipper);

        DispatchRoute route = DispatchRoute.builder()
                .id(UUID.randomUUID())
                .hub(hub)
                .shipper(shipper)
                .routeDate(LocalDate.now())
                .status(RouteStatus.IN_PROGRESS)
                .build();
        DeliveryStop stop = DeliveryStop.builder()
                .id(UUID.randomUUID())
                .route(route)
                .shipment(shipment)
                .stopSequence(1)
                .stopStatus(StopStatus.PENDING)
                .build();

        when(stopRepo.findById(stop.getId())).thenReturn(Optional.of(stop));
        when(shiftHandoverRepository.existsByShipperIdAndStatus(shipper.getId(), ShiftHandoverStatus.OPEN))
                .thenReturn(true);

        ConflictException ex = assertThrows(ConflictException.class,
                () -> dispatchService.confirmDelivery(stop.getId(), new DeliverStopRequest(null, null, "ok", null, null), shipper.getId()));
        assertEquals("SHIFT_HANDOVER_OPEN", ex.getErrorCode());
        verify(stateMachine, never()).validateAndTransition(any(), any(), any(), any(), any(), any(), any(), any());
        verify(codTransactionRepository, never()).saveAndFlush(any());
    }

    @Test
    void dispatchConfirmDelivery_insertsCollectedLedgerInSameTransaction() {
        DispatchRouteRepository routeRepo = mock(DispatchRouteRepository.class);
        DeliveryStopRepository stopRepo = mock(DeliveryStopRepository.class);
        ShipmentService shipmentService = mock(ShipmentService.class);
        ShipmentStateMachine stateMachine = mock(ShipmentStateMachine.class);
        PhoneMaskingService maskingService = mock(PhoneMaskingService.class);

        DispatchService dispatchService = new DispatchService(
                routeRepo,
                stopRepo,
                shipmentService,
                stateMachine,
                hubOperationService,
                userService,
                maskingService,
                codLedgerService,
                transactionTemplate,
                "uploads/pod"
        );

        Shipment shipment = buildShipment("LE261129AAA005", FeePayer.RECEIVER,
                new BigDecimal("300000.00"), new BigDecimal("25000.00"), new BigDecimal("325000.00"));
        shipment.transitionToStatus(ShipmentStatus.OUT_FOR_DELIVERY);
        shipment.assignDeliveryShipper(shipper);

        DispatchRoute route = DispatchRoute.builder()
                .id(UUID.randomUUID())
                .hub(hub)
                .shipper(shipper)
                .routeDate(LocalDate.now())
                .status(RouteStatus.IN_PROGRESS)
                .build();
        DeliveryStop stop = DeliveryStop.builder()
                .id(UUID.randomUUID())
                .route(route)
                .shipment(shipment)
                .stopSequence(1)
                .stopStatus(StopStatus.PENDING)
                .build();

        when(stopRepo.findById(stop.getId())).thenReturn(Optional.of(stop));
        when(shiftHandoverRepository.existsByShipperIdAndStatus(shipper.getId(), ShiftHandoverStatus.OPEN))
                .thenReturn(false);
        when(userService.getUserEntityById(shipper.getId())).thenReturn(shipper);
        when(stateMachine.validateAndTransition(eq(shipment), eq(ShipmentStatus.DELIVERED), eq(shipper), any(), any(), any(), any(), any()))
                .thenAnswer(inv -> {
                    shipment.transitionToStatus(ShipmentStatus.DELIVERED);
                    return shipment;
                });
        when(codTransactionRepository.saveAndFlush(any(CodTransaction.class)))
                .thenAnswer(inv -> inv.getArgument(0));
        when(stopRepo.saveAndFlush(any(DeliveryStop.class))).thenAnswer(inv -> inv.getArgument(0));
        when(stopRepo.existsByRouteIdAndStopStatusIn(eq(route.getId()), any())).thenReturn(false);
        when(maskingService.maskForShipper(eq(shipment), eq(shipper.getId())))
                .thenReturn(mock(ShipmentResponse.class));

        dispatchService.confirmDelivery(stop.getId(), new DeliverStopRequest(null, null, "delivered", null, null), shipper.getId());

        ArgumentCaptor<CodTransaction> captor = ArgumentCaptor.forClass(CodTransaction.class);
        verify(codTransactionRepository).saveAndFlush(captor.capture());
        CodTransaction saved = captor.getValue();
        assertEquals(CodTxType.COLLECTED_FROM_RECEIVER, saved.getTxType());
        assertEquals(new BigDecimal("325000.00"), saved.getAmount());
        assertEquals(new BigDecimal("25000.00"), saved.getShippingFeeCollected());
    }

    @Test
    @SuppressWarnings("unchecked")
    void shiftHandoverLifecycle_openAndConfirm_insertsRemittedTransactions() {
        Shipment s1 = buildShipment("LE261129AAA010", FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), new BigDecimal("500000.00"));
        Shipment s2 = buildShipment("LE261129AAA011", FeePayer.RECEIVER,
                new BigDecimal("200000.00"), new BigDecimal("20000.00"), new BigDecimal("220000.00"));

        CodTransaction c1 = CodTransaction.builder()
                .id(UUID.randomUUID()).shipment(s1).shop(shop).shipper(shipper)
                .txType(CodTxType.COLLECTED_FROM_RECEIVER)
                .amount(new BigDecimal("500000.00"))
                .shippingFeeCollected(BigDecimal.ZERO)
                .build();
        CodTransaction c2 = CodTransaction.builder()
                .id(UUID.randomUUID()).shipment(s2).shop(shop).shipper(shipper)
                .txType(CodTxType.COLLECTED_FROM_RECEIVER)
                .amount(new BigDecimal("220000.00"))
                .shippingFeeCollected(new BigDecimal("20000.00"))
                .build();

        when(userService.getUserEntityById(shipper.getId())).thenReturn(shipper);
        when(hubOperationService.getHubOrThrow(hub.getId())).thenReturn(hub);
        when(codTransactionRepository.findUnremittedCollectedByShipperId(
                shipper.getId(), CodTxType.COLLECTED_FROM_RECEIVER, CodTxType.REMITTED_TO_HUB, ShipmentStatus.DELIVERED))
                .thenReturn(List.of(c1, c2));

        UUID handoverId = UUID.randomUUID();
        when(shiftHandoverRepository.saveAndFlush(any(ShiftHandover.class))).thenAnswer(inv -> {
            ShiftHandover input = inv.getArgument(0);
            return ShiftHandover.builder()
                    .id(handoverId)
                    .shipper(input.getShipper())
                    .hub(input.getHub())
                    .shiftDate(input.getShiftDate())
                    .totalCodExpected(input.getTotalCodExpected())
                    .totalCodRemitted(input.getTotalCodRemitted())
                    .totalFailedParcelsReturned(input.getTotalFailedParcelsReturned())
                    .status(ShiftHandoverStatus.OPEN)
                    .version(0L)
                    .createdAt(Instant.now())
                    .build();
        });

        ShiftHandoverResponse opened = codLedgerService.openShiftHandover(
                new OpenShiftHandoverRequest(null, LocalDate.of(2026, 11, 29)), shipper.getId());
        assertEquals(ShiftHandoverStatus.OPEN, opened.status());
        assertEquals(new BigDecimal("720000.00"), opened.totalCodExpected());

        ShiftHandover openEntity = ShiftHandover.builder()
                .id(handoverId)
                .shipper(shipper)
                .hub(hub)
                .shiftDate(LocalDate.of(2026, 11, 29))
                .totalCodExpected(new BigDecimal("720000.00"))
                .totalCodRemitted(BigDecimal.ZERO)
                .status(ShiftHandoverStatus.OPEN)
                .version(0L)
                .createdAt(Instant.now())
                .build();
        ShiftHandover confirmedEntity = ShiftHandover.builder()
                .id(handoverId)
                .shipper(shipper)
                .hub(hub)
                .receivedByStaff(hubStaff)
                .shiftDate(LocalDate.of(2026, 11, 29))
                .totalCodExpected(new BigDecimal("720000.00"))
                .totalCodRemitted(new BigDecimal("720000.00"))
                .totalFailedParcelsReturned(1)
                .status(ShiftHandoverStatus.CONFIRMED)
                .version(1L)
                .createdAt(Instant.now())
                .build();

        when(userService.getUserEntityById(hubStaff.getId())).thenReturn(hubStaff);
        when(shiftHandoverRepository.findWithDetailsById(handoverId))
                .thenReturn(Optional.of(openEntity))
                .thenReturn(Optional.of(confirmedEntity));
        when(shiftHandoverRepository.confirmOpenHandover(
                eq(handoverId), eq(ShiftHandoverStatus.OPEN), eq(ShiftHandoverStatus.CONFIRMED),
                eq(0L), eq(new BigDecimal("720000.00")), eq(1), eq(hubStaff), any(Instant.class), isNull(), eq(ShortageRecoveryStatus.NONE)))
                .thenReturn(1);
        when(codTransactionRepository.saveAllAndFlush(anyList())).thenAnswer(inv -> inv.getArgument(0));

        ShiftHandoverResponse confirmed = codLedgerService.confirmShiftHandover(
                handoverId,
                new ConfirmShiftHandoverRequest(new BigDecimal("720000.00"), 0L, 1),
                hubStaff.getId()
        );

        assertEquals(ShiftHandoverStatus.CONFIRMED, confirmed.status());
        assertEquals(1L, confirmed.version());
        assertEquals(hubStaff.getId(), confirmed.receivedByStaffId());

        ArgumentCaptor<List<CodTransaction>> captor = ArgumentCaptor.forClass(List.class);
        verify(codTransactionRepository).saveAllAndFlush(captor.capture());
        List<CodTransaction> remittedTxs = captor.getValue();
        assertEquals(2, remittedTxs.size());
        assertEquals(CodTxType.REMITTED_TO_HUB, remittedTxs.get(0).getTxType());
        assertEquals(new BigDecimal("500000.00"), remittedTxs.get(0).getAmount());
        assertEquals(new BigDecimal("0.00"), remittedTxs.get(0).getShippingFeeCollected());
        assertEquals(handoverId, remittedTxs.get(0).getShiftHandover().getId());
        assertNull(remittedTxs.get(0).getDirection());
        assertEquals(new BigDecimal("220000.00"), remittedTxs.get(1).getAmount());
        assertEquals(new BigDecimal("20000.00"), remittedTxs.get(1).getShippingFeeCollected());
    }

    @Test
    void confirmShiftHandover_rejectsShortRemittanceAndExpectedDriftAndWrongHub() {
        UUID handoverId = UUID.randomUUID();
        ShiftHandover openEntity = ShiftHandover.builder()
                .id(handoverId)
                .shipper(shipper)
                .hub(hub)
                .shiftDate(LocalDate.of(2026, 11, 29))
                .totalCodExpected(new BigDecimal("500000.00"))
                .totalCodRemitted(BigDecimal.ZERO)
                .status(ShiftHandoverStatus.OPEN)
                .version(0L)
                .createdAt(Instant.now())
                .build();

        Shipment s1 = buildShipment("LE261129AAA012", FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), new BigDecimal("500000.00"));
        CodTransaction c1 = CodTransaction.builder()
                .id(UUID.randomUUID()).shipment(s1).shop(shop).shipper(shipper)
                .txType(CodTxType.COLLECTED_FROM_RECEIVER)
                .amount(new BigDecimal("500000.00"))
                .shippingFeeCollected(BigDecimal.ZERO)
                .build();

        when(shiftHandoverRepository.findWithDetailsById(handoverId)).thenReturn(Optional.of(openEntity));
        when(userService.getUserEntityById(hubStaff.getId())).thenReturn(hubStaff);
        when(userService.getUserEntityById(otherHubStaff.getId())).thenReturn(otherHubStaff);
        when(codTransactionRepository.findUnremittedCollectedByShipperId(
                shipper.getId(), CodTxType.COLLECTED_FROM_RECEIVER, CodTxType.REMITTED_TO_HUB, ShipmentStatus.DELIVERED))
                .thenReturn(List.of(c1));

        // 1. Staff from another hub is forbidden
        assertThrows(ForbiddenException.class, () -> codLedgerService.confirmShiftHandover(
                handoverId, new ConfirmShiftHandoverRequest(new BigDecimal("500000.00"), 0L, 0), otherHubStaff.getId()));

        // 2. Short remittance without discrepancy reason is rejected
        BadRequestException missingReason = assertThrows(BadRequestException.class, () -> codLedgerService.confirmShiftHandover(
                handoverId, new ConfirmShiftHandoverRequest(new BigDecimal("400000.00"), 0L, 0), hubStaff.getId()));
        assertEquals("DISCREPANCY_REASON_REQUIRED", missingReason.getErrorCode());

        // 3. Recalculated expected drift returns 409 Conflict
        when(codTransactionRepository.findUnremittedCollectedByShipperId(
                shipper.getId(), CodTxType.COLLECTED_FROM_RECEIVER, CodTxType.REMITTED_TO_HUB, ShipmentStatus.DELIVERED))
                .thenReturn(List.of());
        ConflictException drift = assertThrows(ConflictException.class, () -> codLedgerService.confirmShiftHandover(
                handoverId, new ConfirmShiftHandoverRequest(new BigDecimal("500000.00"), 0L, 0), hubStaff.getId()));
        assertEquals("EXPECTED_COD_CHANGED", drift.getErrorCode());
    }

    @Test
    void getShipperBalance_computesDynamicHoldingBalanceFromLedger() {
        when(userService.getUserEntityById(shipper.getId())).thenReturn(shipper);
        when(codTransactionRepository.sumAmountByShipperIdAndTxType(shipper.getId(), CodTxType.COLLECTED_FROM_RECEIVER))
                .thenReturn(new BigDecimal("1250000.00"));
        when(codTransactionRepository.sumAmountByShipperIdAndTxType(shipper.getId(), CodTxType.REMITTED_TO_HUB))
                .thenReturn(new BigDecimal("500000.00"));
        when(shiftHandoverRepository.existsByShipperIdAndStatus(shipper.getId(), ShiftHandoverStatus.OPEN))
                .thenReturn(false);
        when(shiftHandoverRepository.sumOutstandingShortageByShipperId(shipper.getId()))
                .thenReturn(new BigDecimal("100000.00"));
        when(shiftHandoverRepository.sumOverageByShipperId(shipper.getId()))
                .thenReturn(BigDecimal.ZERO);

        ShipperBalanceResponse balance = codLedgerService.getShipperBalance(shipper.getId(), shipper.getId(), false);

        assertEquals(new BigDecimal("1250000.00"), balance.totalCollected());
        assertEquals(new BigDecimal("400000.00"), balance.totalRemitted());
        assertEquals(new BigDecimal("750000.00"), balance.unremittedBalance());
        assertEquals(new BigDecimal("100000.00"), balance.outstandingShortage());
        assertEquals(new BigDecimal("850000.00"), balance.holdingBalance());
        assertFalse(balance.hasOpenHandover());

        // Another shipper cannot inspect this balance
        assertThrows(ForbiddenException.class,
                () -> codLedgerService.getShipperBalance(shipper.getId(), UUID.randomUUID(), false));
    }

    private Shipment buildShipment(
            String trackingCode,
            FeePayer feePayer,
            BigDecimal codAmount,
            BigDecimal shippingFee,
            BigDecimal amountToCollect
    ) {
        return Shipment.builder()
                .id(UUID.randomUUID())
                .trackingCode(trackingCode)
                .shop(shop)
                .currentStatus(ShipmentStatus.DELIVERED)
                .currentHub(hub)
                .destHub(hub)
                .senderName("Shop A")
                .senderPhone("0901234567")
                .receiverName("Buyer B")
                .receiverPhone("0909876543")
                .actualWeightGram(1000)
                .chargeableWeightGram(1000)
                .codAmount(codAmount)
                .baseFee(shippingFee)
                .shippingFee(shippingFee)
                .returnFee(BigDecimal.ZERO)
                .feePayer(feePayer)
                .amountToCollect(amountToCollect)
                .build();
    }
}

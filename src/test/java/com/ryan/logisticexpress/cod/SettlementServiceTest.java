package com.ryan.logisticexpress.cod;

import com.ryan.logisticexpress.cod.dto.CodDtos.PaySettlementBatchRequest;
import com.ryan.logisticexpress.cod.dto.CodDtos.SettlementBatchDetailResponse;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.SettlementBatch;
import com.ryan.logisticexpress.cod.entity.SettlementBatchItem;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchItemRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchRepository;
import com.ryan.logisticexpress.cod.service.SettlementService;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.FinanceScope;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.service.UserService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.*;

class SettlementServiceTest {

    private SettlementBatchRepository batchRepository;
    private SettlementBatchItemRepository itemRepository;
    private CodTransactionRepository codTransactionRepository;
    private UserService userService;
    private TransactionTemplate transactionTemplate;
    private SettlementService settlementService;

    private User accountant;
    private User shop;
    private ShopProfile shopProfile;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        batchRepository = mock(SettlementBatchRepository.class);
        itemRepository = mock(SettlementBatchItemRepository.class);
        codTransactionRepository = mock(CodTransactionRepository.class);
        userService = mock(UserService.class);
        transactionTemplate = mock(TransactionTemplate.class);
        when(transactionTemplate.execute(any())).thenAnswer(invocation -> {
            TransactionCallback<?> cb = invocation.getArgument(0);
            return cb.doInTransaction(mock(TransactionStatus.class));
        });

        settlementService = new SettlementService(
                batchRepository,
                itemRepository,
                codTransactionRepository,
                userService,
                transactionTemplate
        );

        accountant = User.builder()
                .id(UUID.randomUUID())
                .username("accountant")
                .email("acc@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_ACCOUNTANT))
                .build();
        accountant.setStaffProfile(StaffProfile.builder()
                .userId(accountant.getId())
                .user(accountant)
                .financeScope(FinanceScope.CENTRAL)
                .employeeCode("EMP-ACC-CENTRAL")
                .build());

        shop = User.builder()
                .id(UUID.randomUUID())
                .username("shop_fashion")
                .email("shop@express.vn")
                .status(Status.ACTIVE)
                .roles(Set.of(Role.ROLE_SHOP))
                .build();

        shopProfile = ShopProfile.builder()
                .userId(shop.getId())
                .user(shop)
                .shopName("Fashion Shop")
                .bankName("Vietcombank")
                .bankAccountNo("0123456789")
                .bankAccountHolder("NGUYEN VAN A")
                .debtBalance(new BigDecimal("100000.00"))
                .version(0L)
                .build();
    }

    @Test
    void createDraftBatch_handlesSenderPrepaidReceiverAndReturnedWithoutOverpayingReceiverShippingFee() {
        // 1. DELIVERED + SENDER pays + COD 500k + ship 30k
        Shipment sSenderCod = buildShipment("LE261129S00001", ShipmentStatus.DELIVERED, FeePayer.SENDER,
                new BigDecimal("500000.00"), new BigDecimal("30000.00"), BigDecimal.ZERO, new BigDecimal("500000.00"));
        // 2. DELIVERED + SENDER pays + COD 0 (prepaid) + ship 25k
        Shipment sSenderPrepaid = buildShipment("LE261129S00002", ShipmentStatus.DELIVERED, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), BigDecimal.ZERO, BigDecimal.ZERO);
        // 3. DELIVERED + RECEIVER pays + COD 400k + ship 35k (amountToCollect = 435k; shipping fee belongs to carrier, NOT shop)
        Shipment sReceiverCod = buildShipment("LE261129S00003", ShipmentStatus.DELIVERED, FeePayer.RECEIVER,
                new BigDecimal("400000.00"), new BigDecimal("35000.00"), BigDecimal.ZERO, new BigDecimal("435000.00"));
        // 4. RETURNED + RECEIVER pays + base 20k + ship 20k + returnFee 10k (50%)
        Shipment sReturned = buildShipment("LE261129S00004", ShipmentStatus.RETURNED, FeePayer.RECEIVER,
                new BigDecimal("300000.00"), new BigDecimal("20000.00"), new BigDecimal("10000.00"), new BigDecimal("320000.00"));

        when(userService.getUserEntityById(accountant.getId())).thenReturn(accountant);
        when(userService.getUserEntityById(shop.getId())).thenReturn(shop);
        when(userService.getShopProfileForUpdateOrThrow(shop.getId())).thenReturn(shopProfile);
        when(itemRepository.findEligibleShipmentsForSettlement(
                shop.getId(), ShipmentStatus.DELIVERED, ShipmentStatus.RETURNED, CodTxType.REMITTED_TO_HUB, BigDecimal.ZERO))
                .thenReturn(List.of(sSenderCod, sSenderPrepaid, sReceiverCod, sReturned));
        when(batchRepository.existsByCode(anyString())).thenReturn(false);
        when(batchRepository.saveAndFlush(any(SettlementBatch.class))).thenAnswer(inv -> inv.getArgument(0));
        when(itemRepository.saveAllAndFlush(anyList())).thenAnswer(inv -> inv.getArgument(0));

        SettlementBatchDetailResponse detail = settlementService.createDraftBatch(shop.getId(), accountant.getId());

        assertEquals(SettlementStatus.DRAFT, detail.status());
        // Total COD = 500k + 0 + 400k + 0 = 900k (NOT 935k!)
        assertEquals(new BigDecimal("900000.00"), detail.totalCodCollected());
        // Shipping deducted = 30k (sender) + 25k (prepaid) + 0 (receiver delivered) + 20k (returned) = 75k
        assertEquals(new BigDecimal("75000.00"), detail.totalShippingFeeDeducted());
        // Return fee deducted = 10k
        assertEquals(new BigDecimal("10000.00"), detail.totalReturnFeeDeducted());
        // Previous debt = 100k
        assertEquals(new BigDecimal("100000.00"), detail.previousDebtDeducted());
        // Net payout = 900k - 75k - 10k - 100k = 715k
        assertEquals(new BigDecimal("715000.00"), detail.netPayoutAmount());

        // Verify RECEIVER delivered item stores goods COD only and 0 shipping fee deducted
        var receiverItem = detail.items().get(2);
        assertEquals(new BigDecimal("400000.00"), receiverItem.codAmount());
        assertEquals(new BigDecimal("0.00"), receiverItem.shippingFeeDeducted());
        assertEquals(new BigDecimal("0.00"), receiverItem.returnFeeDeducted());
    }

    @Test
    @SuppressWarnings("unchecked")
    void payBatch_positiveNetPayout_requiresBankAccountAndRecordsGrossCodAsSettledToShop() {
        // Example: COD 1,000,000 - shipping 100,000 - previous debt 200,000 => net_payout = 700,000
        // SETTLED_TO_SHOP.amount MUST be 1,000,000 (gross goods COD), NOT 700,000
        Shipment sDelivered = buildShipment("LE261129P00001", ShipmentStatus.DELIVERED, FeePayer.SENDER,
                new BigDecimal("1000000.00"), new BigDecimal("100000.00"), BigDecimal.ZERO, new BigDecimal("1000000.00"));
        Shipment sPrepaid = buildShipment("LE261129P00002", ShipmentStatus.DELIVERED, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("0.00"), BigDecimal.ZERO, BigDecimal.ZERO);

        UUID batchId = UUID.randomUUID();
        SettlementBatch batch = SettlementBatch.builder()
                .id(batchId)
                .code("SB261129000001")
                .shop(shop)
                .totalCodCollected(new BigDecimal("1000000.00"))
                .totalShippingFeeDeducted(new BigDecimal("100000.00"))
                .totalReturnFeeDeducted(BigDecimal.ZERO)
                .previousDebtDeducted(new BigDecimal("200000.00"))
                .netPayoutAmount(new BigDecimal("700000.00"))
                .status(SettlementStatus.CONFIRMED)
                .createdBy(accountant)
                .version(1L)
                .createdAt(Instant.now())
                .build();

        SettlementBatchItem item1 = SettlementBatchItem.builder()
                .id(UUID.randomUUID()).settlementBatch(batch).shipment(sDelivered)
                .codAmount(new BigDecimal("1000000.00"))
                .shippingFeeDeducted(new BigDecimal("100000.00"))
                .returnFeeDeducted(BigDecimal.ZERO)
                .build();
        SettlementBatchItem item2 = SettlementBatchItem.builder()
                .id(UUID.randomUUID()).settlementBatch(batch).shipment(sPrepaid)
                .codAmount(BigDecimal.ZERO)
                .shippingFeeDeducted(BigDecimal.ZERO)
                .returnFeeDeducted(BigDecimal.ZERO)
                .build();

        ShopProfile profileWithoutBank = ShopProfile.builder()
                .userId(shop.getId())
                .user(shop)
                .shopName("Fashion Shop")
                .debtBalance(new BigDecimal("200000.00"))
                .version(0L)
                .build();

        when(batchRepository.findWithDetailsById(batchId)).thenReturn(Optional.of(batch));
        when(itemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId)).thenReturn(List.of(item1, item2));
        when(userService.getUserEntityById(accountant.getId())).thenReturn(accountant);
        when(userService.getShopProfileForUpdateOrThrow(shop.getId())).thenReturn(profileWithoutBank);

        // Missing bank account fails for Net Payout > 0
        BadRequestException missingBank = assertThrows(BadRequestException.class,
                () -> settlementService.payBatch(batchId, accountant.getId()));
        assertEquals("MISSING_BANK_ACCOUNT", missingBank.getErrorCode());

        // With bank account configured, payment succeeds
        profileWithoutBank.setBankName("VCB");
        profileWithoutBank.setBankAccountNo("0123456789");
        profileWithoutBank.setBankAccountHolder("SHOP FASHION");
        when(batchRepository.saveAndFlush(any(SettlementBatch.class))).thenAnswer(inv -> inv.getArgument(0));
        when(codTransactionRepository.saveAllAndFlush(anyList())).thenAnswer(inv -> inv.getArgument(0));

        SettlementBatchDetailResponse paid = settlementService.payBatch(batchId, accountant.getId());

        assertEquals(SettlementStatus.PAID, paid.status());
        assertNotNull(paid.paidAt());
        assertEquals(new BigDecimal("0.00"), profileWithoutBank.getDebtBalance());

        ArgumentCaptor<List<CodTransaction>> captor = ArgumentCaptor.forClass(List.class);
        verify(codTransactionRepository).saveAllAndFlush(captor.capture());
        List<CodTransaction> settledTxs = captor.getValue();
        // Only sDelivered (cod > 0) produces SETTLED_TO_SHOP; prepaid (cod = 0) does not
        assertEquals(1, settledTxs.size());
        CodTransaction settled = settledTxs.get(0);
        assertEquals(CodTxType.SETTLED_TO_SHOP, settled.getTxType());
        assertEquals(new BigDecimal("1000000.00"), settled.getAmount());
        assertEquals(new BigDecimal("0.00"), settled.getShippingFeeCollected());
        assertNull(settled.getDirection());
        assertNull(settled.getShipper());
        assertEquals(batchId, settled.getSettlementBatch().getId());
    }

    @Test
    @SuppressWarnings("unchecked")
    void payBatch_nonPositiveNetPayout_updatesDebtBalanceWithoutBankCheckAndRecordsSettledToShop() {
        Shipment sDelivered = buildShipment("LE261129N00001", ShipmentStatus.DELIVERED, FeePayer.SENDER,
                new BigDecimal("100000.00"), new BigDecimal("30000.00"), BigDecimal.ZERO, new BigDecimal("100000.00"));
        Shipment sReturned = buildShipment("LE261129N00002", ShipmentStatus.RETURNED, FeePayer.SENDER,
                new BigDecimal("200000.00"), new BigDecimal("30000.00"), new BigDecimal("15000.00"), new BigDecimal("200000.00"));

        UUID batchId = UUID.randomUUID();
        SettlementBatch batch = SettlementBatch.builder()
                .id(batchId)
                .code("SB261129000002")
                .shop(shop)
                .totalCodCollected(new BigDecimal("100000.00"))
                .totalShippingFeeDeducted(new BigDecimal("60000.00"))
                .totalReturnFeeDeducted(new BigDecimal("15000.00"))
                .previousDebtDeducted(new BigDecimal("100000.00"))
                .netPayoutAmount(new BigDecimal("-75000.00"))
                .status(SettlementStatus.CONFIRMED)
                .createdBy(accountant)
                .version(1L)
                .createdAt(Instant.now())
                .build();

        SettlementBatchItem itemDelivered = SettlementBatchItem.builder()
                .id(UUID.randomUUID()).settlementBatch(batch).shipment(sDelivered)
                .codAmount(new BigDecimal("100000.00"))
                .shippingFeeDeducted(new BigDecimal("30000.00"))
                .returnFeeDeducted(BigDecimal.ZERO)
                .build();
        SettlementBatchItem itemReturned = SettlementBatchItem.builder()
                .id(UUID.randomUUID()).settlementBatch(batch).shipment(sReturned)
                .codAmount(BigDecimal.ZERO)
                .shippingFeeDeducted(new BigDecimal("30000.00"))
                .returnFeeDeducted(new BigDecimal("15000.00"))
                .build();

        // Shop has NO bank account configured, yet Net Payout <= 0 must still succeed
        ShopProfile profileNoBank = ShopProfile.builder()
                .userId(shop.getId())
                .user(shop)
                .shopName("Fashion Shop")
                .debtBalance(new BigDecimal("100000.00"))
                .version(0L)
                .build();

        when(batchRepository.findWithDetailsById(batchId)).thenReturn(Optional.of(batch));
        when(itemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId))
                .thenReturn(List.of(itemDelivered, itemReturned));
        when(userService.getUserEntityById(accountant.getId())).thenReturn(accountant);
        when(userService.getShopProfileForUpdateOrThrow(shop.getId())).thenReturn(profileNoBank);
        when(batchRepository.saveAndFlush(any(SettlementBatch.class))).thenAnswer(inv -> inv.getArgument(0));
        when(codTransactionRepository.saveAllAndFlush(anyList())).thenAnswer(inv -> inv.getArgument(0));

        SettlementBatchDetailResponse paid = settlementService.payBatch(batchId, accountant.getId());

        assertEquals(SettlementStatus.PAID, paid.status());
        assertNotNull(paid.paidAt());
        assertEquals(new BigDecimal("75000.00"), profileNoBank.getDebtBalance());
        verify(userService).saveShopProfile(profileNoBank);

        ArgumentCaptor<List<CodTransaction>> captor = ArgumentCaptor.forClass(List.class);
        verify(codTransactionRepository).saveAllAndFlush(captor.capture());
        List<CodTransaction> settledTxs = captor.getValue();
        assertEquals(1, settledTxs.size());
        assertEquals(new BigDecimal("100000.00"), settledTxs.get(0).getAmount());
        assertEquals(sDelivered.getId(), settledTxs.get(0).getShipment().getId());
    }

    @Test
    void cancelDraftBatch_deletesItemsBeforeBatchAndRejectsNonDraft() {
        UUID draftId = UUID.randomUUID();
        SettlementBatch draft = SettlementBatch.builder()
                .id(draftId)
                .code("SB261129DRAFT1")
                .shop(shop)
                .status(SettlementStatus.DRAFT)
                .createdBy(accountant)
                .build();
        when(batchRepository.findWithDetailsById(draftId)).thenReturn(Optional.of(draft));

        settlementService.cancelDraftBatch(draftId);

        InOrder inOrder = inOrder(itemRepository, batchRepository);
        inOrder.verify(itemRepository).deleteAllBySettlementBatchId(draftId);
        inOrder.verify(batchRepository).delete(draft);
        inOrder.verify(batchRepository).flush();

        UUID confirmedId = UUID.randomUUID();
        SettlementBatch confirmed = SettlementBatch.builder()
                .id(confirmedId)
                .code("SB261129CONF01")
                .shop(shop)
                .status(SettlementStatus.CONFIRMED)
                .createdBy(accountant)
                .build();
        when(batchRepository.findWithDetailsById(confirmedId)).thenReturn(Optional.of(confirmed));

        assertThrows(ConflictException.class, () -> settlementService.cancelDraftBatch(confirmedId));
    }

    @Test
    void getBatchDetail_enforcesShopOwnership() {
        UUID batchId = UUID.randomUUID();
        SettlementBatch batch = SettlementBatch.builder()
                .id(batchId)
                .code("SB261129OWN001")
                .shop(shop)
                .status(SettlementStatus.CONFIRMED)
                .createdBy(accountant)
                .build();
        when(batchRepository.findWithDetailsById(batchId)).thenReturn(Optional.of(batch));

        assertThrows(ForbiddenException.class,
                () -> settlementService.getBatchDetail(batchId, UUID.randomUUID(), false));
    }

    @Test
    void payBatch_returnedOnlyWithZeroCod_persistsPaymentReferenceWithoutSettledToShopRow() {
        Shipment sReturned = buildShipment("LE261129R00001", ShipmentStatus.RETURNED, FeePayer.SENDER,
                BigDecimal.ZERO, new BigDecimal("25000.00"), new BigDecimal("12500.00"), BigDecimal.ZERO);
        UUID batchId = UUID.randomUUID();
        SettlementBatch batch = SettlementBatch.builder()
                .id(batchId)
                .code("SB261129RET001")
                .shop(shop)
                .totalCodCollected(BigDecimal.ZERO)
                .totalShippingFeeDeducted(new BigDecimal("25000.00"))
                .totalReturnFeeDeducted(new BigDecimal("12500.00"))
                .previousDebtDeducted(BigDecimal.ZERO)
                .netPayoutAmount(new BigDecimal("-37500.00"))
                .status(SettlementStatus.CONFIRMED)
                .createdBy(accountant)
                .version(1L)
                .createdAt(Instant.now())
                .build();
        SettlementBatchItem item = SettlementBatchItem.builder()
                .id(UUID.randomUUID()).settlementBatch(batch).shipment(sReturned)
                .codAmount(BigDecimal.ZERO)
                .shippingFeeDeducted(new BigDecimal("25000.00"))
                .returnFeeDeducted(new BigDecimal("12500.00"))
                .build();

        shopProfile.setDebtBalance(BigDecimal.ZERO);
        when(batchRepository.findWithDetailsById(batchId)).thenReturn(Optional.of(batch));
        when(itemRepository.findBySettlementBatchIdOrderByCreatedAtAsc(batchId)).thenReturn(List.of(item));
        when(userService.getUserEntityById(accountant.getId())).thenReturn(accountant);
        when(userService.getShopProfileForUpdateOrThrow(shop.getId())).thenReturn(shopProfile);
        when(batchRepository.saveAndFlush(any(SettlementBatch.class))).thenAnswer(inv -> inv.getArgument(0));

        SettlementBatchDetailResponse paid = settlementService.payBatch(
                batchId, accountant.getId(), "MB-BANK-RET-999");

        assertEquals(SettlementStatus.PAID, paid.status());
        assertEquals("MB-BANK-RET-999", paid.paymentReference());
        assertEquals("MB-BANK-RET-999", batch.getPaymentReference());
        verify(codTransactionRepository, never()).saveAllAndFlush(anyList());
    }

    private Shipment buildShipment(
            String trackingCode,
            ShipmentStatus status,
            FeePayer feePayer,
            BigDecimal codAmount,
            BigDecimal shippingFee,
            BigDecimal returnFee,
            BigDecimal amountToCollect
    ) {
        return Shipment.builder()
                .id(UUID.randomUUID())
                .trackingCode(trackingCode)
                .shop(shop)
                .currentStatus(status)
                .senderName("Shop A")
                .senderPhone("0901234567")
                .receiverName("Buyer B")
                .receiverPhone("0909876543")
                .actualWeightGram(1000)
                .chargeableWeightGram(1000)
                .codAmount(codAmount)
                .baseFee(shippingFee)
                .shippingFee(shippingFee)
                .returnFee(returnFee)
                .feePayer(feePayer)
                .amountToCollect(amountToCollect)
                .build();
    }
}

package com.ryan.logisticexpress.hardening;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.entity.Province;
import com.ryan.logisticexpress.address.entity.Ward;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.enums.Region;
import com.ryan.logisticexpress.address.repository.AddressRepository;
import com.ryan.logisticexpress.address.repository.ProvinceRepository;
import com.ryan.logisticexpress.address.repository.WardRepository;
import com.ryan.logisticexpress.cod.CodController;
import com.ryan.logisticexpress.cod.dto.CodDtos.CreateSettlementBatchRequest;
import com.ryan.logisticexpress.cod.dto.CodDtos.SettlementBatchDetailResponse;
import com.ryan.logisticexpress.cod.dto.CodDtos.SettlementPreviewResponse;
import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.repository.CodTransactionRepository;
import com.ryan.logisticexpress.cod.repository.SettlementBatchRepository;
import com.ryan.logisticexpress.cod.repository.ShiftHandoverRepository;
import com.ryan.logisticexpress.cod.service.SettlementService;
import com.ryan.logisticexpress.common.csv.CsvExportHelper;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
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
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.FinanceScope;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class Phase2Group3IntegrationTest {

    @Autowired private ProvinceRepository provinceRepository;
    @Autowired private WardRepository wardRepository;
    @Autowired private AddressRepository addressRepository;
    @Autowired private HubRepository hubRepository;
    @Autowired private ServiceTypeRepository serviceTypeRepository;
    @Autowired private RateCardRepository rateCardRepository;
    @Autowired private PricingEngineService pricingEngineService;
    @Autowired private UserRepository userRepository;
    @Autowired private ShipmentRepository shipmentRepository;
    @Autowired private CodTransactionRepository codTransactionRepository;
    @Autowired private ShiftHandoverRepository shiftHandoverRepository;
    @Autowired private SettlementBatchRepository settlementBatchRepository;
    @Autowired private SettlementService settlementService;
    @Autowired private CodController codController;

    @Test
    void b4_settlementPreview_noWritesMatchesCreateDetectsStaleAndWarnsMissingBank() {
        Fixture f = createFixture("p2b4", false);

        // Eligible DELIVERED with REMITTED_TO_HUB
        Shipment eligibleDel = saveShipment(f, ShipmentStatus.DELIVERED, new BigDecimal("300000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO);
        ShiftHandover handover = shiftHandoverRepository.saveAndFlush(ShiftHandover.builder()
                .shipper(f.shipper).hub(f.hub).shiftDate(LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")))
                .receivedByStaff(f.hubAcc).confirmedAt(Instant.now())
                .totalCodExpected(new BigDecimal("300000.00")).totalCodRemitted(new BigDecimal("300000.00"))
                .status(ShiftHandoverStatus.CONFIRMED).build());
        codTransactionRepository.saveAndFlush(CodTransaction.builder()
                .shipment(eligibleDel).shop(f.shop).shipper(f.shipper).actor(f.hubAcc)
                .shiftHandover(handover)
                .txType(CodTxType.REMITTED_TO_HUB).amount(new BigDecimal("300000.00"))
                .shippingFeeCollected(BigDecimal.ZERO).build());
        // Eligible RETURNED
        saveShipment(f, ShipmentStatus.RETURNED, new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("10000.00"));
        // Excluded: DELIVERED without REMITTED_TO_HUB
        Shipment unremitted = saveShipment(f, ShipmentStatus.DELIVERED, new BigDecimal("150000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO);
        // Excluded: in progress
        saveShipment(f, ShipmentStatus.OUT_FOR_DELIVERY, new BigDecimal("120000.00"), new BigDecimal("20000.00"), BigDecimal.ZERO);

        long batchesBefore = settlementBatchRepository.count();
        long txBefore = codTransactionRepository.count();

        SettlementPreviewResponse preview = settlementService.previewDraftBatch(f.shop.getId(), null, null, f.centralAcc.getId());
        assertEquals(batchesBefore, settlementBatchRepository.count());
        assertEquals(txBefore, codTransactionRepository.count());
        assertEquals(2, preview.eligibleCount());
        assertEquals(2, preview.excludedCount());
        assertEquals(0, new BigDecimal("300000.00").compareTo(preview.totalCodCollected()));
        assertEquals(0, new BigDecimal("40000.00").compareTo(preview.totalShippingFeeDeducted()));
        assertEquals(0, new BigDecimal("10000.00").compareTo(preview.totalReturnFeeDeducted()));
        assertEquals(0, new BigDecimal("250000.00").compareTo(preview.netPayoutAmount()));
        assertFalse(preview.eligibleForPayout());
        assertTrue(preview.warnings().stream().anyMatch(w -> w.contains("số tài khoản ngân hàng")));
        assertTrue(preview.excludedItems().stream()
                .anyMatch(e -> e.shipmentId().equals(unremitted.getId()) && e.reason().contains("REMITTED_TO_HUB")));

        // Stale check rejects wrong expectedNetPayout with PREVIEW_STALE
        ConflictException stale = assertThrows(ConflictException.class, () ->
                settlementService.createDraftBatch(new CreateSettlementBatchRequest(
                        f.shop.getId(), null, null, preview.eligibleCount(), new BigDecimal("999.00")), f.centralAcc.getId()));
        assertEquals("PREVIEW_STALE", stale.getErrorCode());

        // Matching create matches preview totals 100%
        SettlementBatchDetailResponse created = settlementService.createDraftBatch(new CreateSettlementBatchRequest(
                f.shop.getId(), null, null, preview.eligibleCount(), preview.netPayoutAmount()), f.centralAcc.getId());
        assertEquals(0, preview.totalCodCollected().compareTo(created.totalCodCollected()));
        assertEquals(0, preview.totalShippingFeeDeducted().compareTo(created.totalShippingFeeDeducted()));
        assertEquals(0, preview.totalReturnFeeDeducted().compareTo(created.totalReturnFeeDeducted()));
        assertEquals(0, preview.netPayoutAmount().compareTo(created.netPayoutAmount()));
        assertEquals(preview.eligibleCount(), created.items().size());

        // Concurrent create test on another shop
        Fixture f2 = createFixture("p2b4c", true);
        saveShipment(f2, ShipmentStatus.RETURNED, new BigDecimal("50000.00"), new BigDecimal("20000.00"), new BigDecimal("10000.00"));
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger ok = new AtomicInteger(0);
        AtomicInteger conflict = new AtomicInteger(0);
        try {
            Runnable task = () -> {
                ready.countDown();
                try {
                    start.await();
                    settlementService.createDraftBatch(f2.shop.getId(), f2.centralAcc.getId());
                    ok.incrementAndGet();
                } catch (ConflictException | com.ryan.logisticexpress.common.exception.BadRequestException ex) {
                    conflict.incrementAndGet();
                } catch (Exception ex) {
                    fail("Unexpected exception: " + ex);
                }
            };
            Future<?> a = pool.submit(task);
            Future<?> b = pool.submit(task);
            ready.await();
            start.countDown();
            a.get();
            b.get();
        } catch (Exception e) {
            fail("Unexpected concurrent error: " + e.getMessage());
        } finally {
            pool.shutdownNow();
        }
        assertEquals(1, ok.get());
        assertEquals(1, conflict.get());
    }

    @Test
    void b1_csvExport_writesUtf8BomEscapesRfc4180HandlesReturnedOnlyAndEnforcesScope() throws Exception {
        // Direct RFC-4180 escaping check
        assertEquals("\"Xin chào, \"\"Shop\"\"\nDòng 2\"", CsvExportHelper.escapeField("Xin chào, \"Shop\"\nDòng 2"));

        Fixture f = createFixture("p2b1", true);
        Fixture other = createFixture("p2b1o", true);
        Shipment retOnly = saveShipment(f, ShipmentStatus.RETURNED, new BigDecimal("100000.00"), new BigDecimal("20000.00"), new BigDecimal("10000.00"));
        codTransactionRepository.saveAndFlush(CodTransaction.builder()
                .shipment(retOnly).shop(f.shop).shipper(f.shipper).actor(f.centralAcc)
                .txType(CodTxType.COLLECTED_FROM_RECEIVER).amount(new BigDecimal("100000.00"))
                .shippingFeeCollected(BigDecimal.ZERO)
                .reason("Thu hộ, ghi chú \"tiếng Việt\"\ndòng 2").build());

        SettlementBatchDetailResponse batch = settlementService.createDraftBatch(f.shop.getId(), f.centralAcc.getId());

        try {
            CustomUserDetails centralDetails = userDetails(f.centralAcc, "ROLE_ACCOUNTANT");
            setAuth(centralDetails);
            ResponseEntity<byte[]> opsStlRes = codController.exportOpsSettlementCsv(
                    batch.id(), centralDetails);
            byte[] opsStlBytes = opsStlRes.getBody();
            assertNotNull(opsStlBytes);
            assertUtf8Bom(opsStlBytes);
            String opsStlCsv = new String(opsStlBytes, 3, opsStlBytes.length - 3, StandardCharsets.UTF_8);
            assertTrue(opsStlCsv.contains(batch.code()));
            assertTrue(opsStlCsv.contains(retOnly.getTrackingCode()));
            assertTrue(opsStlCsv.contains("10000.00"));

            // Shop ledger export omits Shipper ID column & preserves escaped Vietnamese reason
            CustomUserDetails shopDetails = userDetails(f.shop, "ROLE_SHOP");
            setAuth(shopDetails);
            ResponseEntity<byte[]> shopLedgerRes = codController.exportShopLedgerCsv(
                    null, null, null, null, shopDetails);
            byte[] shopLedgerBytes = shopLedgerRes.getBody();
            assertNotNull(shopLedgerBytes);
            assertUtf8Bom(shopLedgerBytes);
            String shopLedgerCsv = new String(shopLedgerBytes, 3, shopLedgerBytes.length - 3, StandardCharsets.UTF_8);
            assertFalse(shopLedgerCsv.startsWith("Transaction ID,Shipment ID,Tracking Code,Shop ID,Shipper ID"));
            assertTrue(shopLedgerCsv.contains("\"Thu hộ, ghi chú \"\"tiếng Việt\"\"\ndòng 2\""));

            // Ops ledger export includes Shipper ID
            setAuth(centralDetails);
            ResponseEntity<byte[]> opsLedgerRes = codController.exportOpsLedgerCsv(
                    null, f.shop.getId(), null, null, null, null, null, centralDetails);
            byte[] opsLedgerBytes = opsLedgerRes.getBody();
            assertNotNull(opsLedgerBytes);
            String opsLedgerCsv = new String(opsLedgerBytes, 3, opsLedgerBytes.length - 3, StandardCharsets.UTF_8);
            assertTrue(opsLedgerCsv.contains("Shipper ID"));
            assertTrue(opsLedgerCsv.contains(f.shipper.getId().toString()));

            // Cross-shop access blocked
            CustomUserDetails otherShopDetails = userDetails(other.shop, "ROLE_SHOP");
            setAuth(otherShopDetails);
            assertThrows(ForbiddenException.class, () ->
                    codController.exportShopSettlementCsv(batch.id(), otherShopDetails));

            // Hub accountant blocked from central settlement export
            CustomUserDetails hubAccDetails = userDetails(f.hubAcc, "ROLE_ACCOUNTANT");
            setAuth(hubAccDetails);
            assertThrows(ForbiddenException.class, () ->
                    codController.exportOpsSettlementCsv(batch.id(), hubAccDetails));
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    private void setAuth(CustomUserDetails details) {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(details, null, details.getAuthorities())
        );
    }

    private void assertUtf8Bom(byte[] bytes) {
        assertTrue(bytes.length >= 3);
        assertEquals((byte) 0xEF, bytes[0]);
        assertEquals((byte) 0xBB, bytes[1]);
        assertEquals((byte) 0xBF, bytes[2]);
    }

    private Fixture createFixture(String baseTag, boolean withBank) {
        String tag = baseTag + UUID.randomUUID().toString().replace("-", "").substring(0, 4);
        String pCode = "P" + tag.substring(tag.length() - 4).toUpperCase();
        Province p = provinceRepository.saveAndFlush(Province.builder().code(pCode).name("Prov " + tag).region(Region.SOUTH).build());
        Ward w = wardRepository.saveAndFlush(Ward.builder().code("W" + pCode).province(p).name("Ward " + tag).build());
        Address addr = addressRepository.saveAndFlush(Address.builder().rawText("1 St").streetDetail("1 St")
                .province(p).ward(w).lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806"))
                .matchScore(new BigDecimal("1.000")).normalizationStatus(NormalizationStatus.VERIFIED).build());
        Hub hub = hubRepository.saveAndFlush(Hub.builder().code("H_" + tag.toUpperCase()).name("Hub " + tag)
                .level(HubLevel.LOCAL_POST_OFFICE).addressId(addr.getId())
                .lat(new BigDecimal("10.776889")).lng(new BigDecimal("106.700806")).build());
        ServiceType st = serviceTypeRepository.findByCode("STANDARD")
                .orElseGet(() -> serviceTypeRepository.saveAndFlush(ServiceType.builder()
                        .code("STANDARD").name("Standard").volumetricDivisor(6000).slaHours(48).build()));
        RateCardResponse rcRes = pricingEngineService.createRateCard(new CreateRateCardRequest(
                st.getId(), ZoneType.INTRA_PROVINCE, 1000, new BigDecimal("20000.00"), 500, new BigDecimal("5000.00"), new BigDecimal("0.50"), true
        ));
        RateCard rc = rateCardRepository.findById(rcRes.id()).orElseThrow();
        User shop = User.builder().username("shp_" + tag).email("shp_" + tag + "@express.vn").status(Status.ACTIVE).roles(Set.of(Role.ROLE_SHOP)).build();
        shop.setShopProfile(ShopProfile.builder().user(shop).shopName("Shop " + tag)
                .bankName(withBank ? "VCB" : null)
                .bankAccountNo(withBank ? "0123456789" : null)
                .bankAccountHolder(withBank ? "SHOP OWNER" : null)
                .debtBalance(BigDecimal.ZERO).build());
        shop = userRepository.saveAndFlush(shop);
        User central = saveStaff("ct_" + tag, Role.ROLE_ACCOUNTANT, null, FinanceScope.CENTRAL, "CT" + tag);
        User hubAcc = saveStaff("hb_" + tag, Role.ROLE_ACCOUNTANT, hub.getId(), FinanceScope.HUB, "HB" + tag);
        User shipper = saveStaff("sp_" + tag, Role.ROLE_SHIPPER, hub.getId(), null, "SP" + tag);
        return new Fixture(hub, addr, st, rc, shop, central, hubAcc, shipper);
    }

    private User saveStaff(String username, Role role, UUID hubId, FinanceScope finScope, String empCode) {
        User u = User.builder().username(username).email(username + "@express.vn").status(Status.ACTIVE).roles(Set.of(role)).build();
        u.setStaffProfile(StaffProfile.builder().user(u).hubId(hubId).financeScope(finScope).employeeCode(empCode.toUpperCase())
                .maxCapacityGram(50000).maxOrdersPerShift(35).build());
        return userRepository.saveAndFlush(u);
    }

    private Shipment saveShipment(Fixture f, ShipmentStatus status, BigDecimal cod, BigDecimal shipFee, BigDecimal retFee) {
        String code = "S3" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase();
        return shipmentRepository.saveAndFlush(Shipment.builder()
                .trackingCode(code).shop(f.shop).serviceType(f.serviceType).rateCard(f.rateCard)
                .currentStatus(status).originHub(f.hub).destHub(f.hub).currentHub(f.hub)
                .senderName("Sender").senderPhone("0901234567").pickupAddress(f.addr)
                .receiverName("Receiver").receiverPhone("0909876543").deliveryAddress(f.addr)
                .actualWeightGram(1000).chargeableWeightGram(1000)
                .declaredValue(BigDecimal.ZERO).codAmount(cod)
                .baseFee(shipFee).shippingFee(shipFee).insuranceFee(BigDecimal.ZERO).returnFee(retFee)
                .feePayer(FeePayer.SENDER).amountToCollect(cod)
                .build());
    }

    private CustomUserDetails userDetails(User u, String role) {
        return new CustomUserDetails(u.getId(), u.getUsername(), u.getEmail(), "", Status.ACTIVE, 0, false,
                Set.of(new SimpleGrantedAuthority(role)));
    }

    private record Fixture(Hub hub, Address addr, ServiceType serviceType, RateCard rateCard,
                           User shop, User centralAcc, User hubAcc, User shipper) {
    }
}

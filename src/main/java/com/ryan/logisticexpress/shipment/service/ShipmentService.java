package com.ryan.logisticexpress.shipment.service;

import com.ryan.logisticexpress.address.dto.CreateVerifiedAddressRequest;
import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.analytics.service.OpsDashboardRealtimePublisher;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.outbox.OutboxPublisherService;
import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.hub.service.HubScopeService;
import com.ryan.logisticexpress.pricing.entity.RateCard;
import com.ryan.logisticexpress.pricing.entity.ServiceType;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.pricing.enums.ZoneType;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import com.ryan.logisticexpress.privacy.service.PhoneMaskingService;
import com.ryan.logisticexpress.privacy.service.PrivacyAuditService;
import com.ryan.logisticexpress.shipment.dto.*;
import com.ryan.logisticexpress.shipment.dto.PickupIntakeDtos.*;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.*;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.entity.TrackingEvent;
import com.ryan.logisticexpress.shipment.enums.FailureReasonCode;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.exceptions.InvalidShipmentStateTransitionException;
import com.ryan.logisticexpress.shipment.exceptions.ShipmentNotFoundException;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.shipment.repository.TrackingEventRepository;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.service.UserService;
import jakarta.persistence.criteria.JoinType;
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
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Collection;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class ShipmentService {

    private static final String CODE_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter DATE_PREFIX_FORMAT = DateTimeFormatter.ofPattern("yyMMdd");
    private static final Set<ShipmentStatus> COD_ADJUSTABLE_STATUSES = EnumSet.of(
            ShipmentStatus.CREATED,
            ShipmentStatus.PICKUP_ASSIGNED,
            ShipmentStatus.PICKED_UP,
            ShipmentStatus.AT_ORIGIN_HUB,
            ShipmentStatus.IN_LINEHAUL,
            ShipmentStatus.AT_DEST_HUB
    );
    private static final Set<ShipmentStatus> COD_DECREASE_ONLY_STATUSES = EnumSet.of(
            ShipmentStatus.IN_LINEHAUL,
            ShipmentStatus.AT_DEST_HUB
    );
    // ponytail: [NEEDS_CONFIRMATION] early shop return permitted from AT_DEST_HUB and DELIVERY_FAILED in addition to ON_HOLD_FOR_RETURN; tighten or expand when return policy is finalized
    // ponytail: [NEEDS_CONFIRMATION] early shop return permitted from AT_DEST_HUB and DELIVERY_FAILED in addition to ON_HOLD_FOR_RETURN; tighten or expand when return policy is finalized
    private static final Set<ShipmentStatus> SHOP_RETURNABLE_STATUSES = EnumSet.of(
            ShipmentStatus.ON_HOLD_FOR_RETURN,
            ShipmentStatus.AT_DEST_HUB,
            ShipmentStatus.DELIVERY_FAILED
    );
    private static final Set<ShipmentStatus> RESCHEDULABLE_STATUSES = EnumSet.of(
            ShipmentStatus.AT_ORIGIN_HUB,
            ShipmentStatus.IN_LINEHAUL,
            ShipmentStatus.AT_DEST_HUB
    );
    private static final int MIN_MINUTE_OF_DAY = 0;
    private static final int MAX_MINUTE_OF_DAY = 1439;
    private static final ShipmentLimitsProperties DEFAULT_LIMITS = new ShipmentLimitsProperties();

    @Autowired(required = false)
    private ShipmentLimitsProperties shipmentLimitsProperties;

    private ShipmentLimitsProperties limits() {
        return shipmentLimitsProperties != null ? shipmentLimitsProperties : DEFAULT_LIMITS;
    }

    private final ShipmentRepository shipmentRepository;
    private final TrackingEventRepository trackingEventRepository;
    private final ShipmentStateMachine shipmentStateMachine;
    private final BarcodeService barcodeService;
    private final PricingEngineService pricingEngineService;
    private final AddressService addressService;
    private final HubOperationService hubOperationService;
    private final UserService userService;
    private final TransactionTemplate transactionTemplate;
    private final PhoneMaskingService phoneMaskingService;
    private final PrivacyAuditService privacyAuditService;
    private final OutboxPublisherService outboxPublisherService;
    private final OpsDashboardRealtimePublisher realtimePublisher;

    @Autowired(required = false)
    private HubScopeService hubScopeService;

    public ShipmentService(
            ShipmentRepository shipmentRepository,
            TrackingEventRepository trackingEventRepository,
            ShipmentStateMachine shipmentStateMachine,
            BarcodeService barcodeService,
            PricingEngineService pricingEngineService,
            AddressService addressService,
            HubOperationService hubOperationService,
            UserService userService,
            TransactionTemplate transactionTemplate
    ) {
        this(
                shipmentRepository,
                trackingEventRepository,
                shipmentStateMachine,
                barcodeService,
                pricingEngineService,
                addressService,
                hubOperationService,
                userService,
                transactionTemplate,
                null,
                null,
                null,
                null
        );
    }

    public ShipmentService(
            ShipmentRepository shipmentRepository,
            TrackingEventRepository trackingEventRepository,
            ShipmentStateMachine shipmentStateMachine,
            BarcodeService barcodeService,
            PricingEngineService pricingEngineService,
            AddressService addressService,
            HubOperationService hubOperationService,
            UserService userService,
            TransactionTemplate transactionTemplate,
            PhoneMaskingService phoneMaskingService,
            PrivacyAuditService privacyAuditService,
            OutboxPublisherService outboxPublisherService
    ) {
        this(
                shipmentRepository,
                trackingEventRepository,
                shipmentStateMachine,
                barcodeService,
                pricingEngineService,
                addressService,
                hubOperationService,
                userService,
                transactionTemplate,
                phoneMaskingService,
                privacyAuditService,
                outboxPublisherService,
                null
        );
    }

    @Autowired
    public ShipmentService(
            ShipmentRepository shipmentRepository,
            TrackingEventRepository trackingEventRepository,
            ShipmentStateMachine shipmentStateMachine,
            BarcodeService barcodeService,
            PricingEngineService pricingEngineService,
            AddressService addressService,
            HubOperationService hubOperationService,
            UserService userService,
            TransactionTemplate transactionTemplate,
            @Autowired(required = false) PhoneMaskingService phoneMaskingService,
            @Autowired(required = false) PrivacyAuditService privacyAuditService,
            @Autowired(required = false) OutboxPublisherService outboxPublisherService,
            @Autowired(required = false) OpsDashboardRealtimePublisher realtimePublisher
    ) {
        this.shipmentRepository = shipmentRepository;
        this.trackingEventRepository = trackingEventRepository;
        this.shipmentStateMachine = shipmentStateMachine;
        this.barcodeService = barcodeService;
        this.pricingEngineService = pricingEngineService;
        this.addressService = addressService;
        this.hubOperationService = hubOperationService;
        this.userService = userService;
        this.transactionTemplate = transactionTemplate;
        this.phoneMaskingService = phoneMaskingService;
        this.privacyAuditService = privacyAuditService;
        this.outboxPublisherService = outboxPublisherService;
        this.realtimePublisher = realtimePublisher;
    }

    public ShipmentResponse createShipment(CreateShipmentRequest request, UUID shopUserId) {
        ShipmentLimitsProperties cfg = limits();
        cfg.validateVnPhone(request.senderPhone(), "Số điện thoại người gửi");
        cfg.validateVnPhone(request.receiverPhone(), "Số điện thoại người nhận");
        cfg.validateWeightAndDimensions(
                request.actualWeightGram(),
                request.lengthCm(),
                request.widthCm(),
                request.heightCm()
        );
        cfg.validateDeclaredValue(request.declaredValue());
        cfg.validateCodAmount(request.codAmount());
        if (request.scheduledDeliveryDate() != null
                && request.scheduledDeliveryDate().isBefore(LocalDate.now(VN_ZONE))) {
            throw new BadRequestException(
                    "PAST_DELIVERY_DATE",
                    "Ngày hẹn giao hàng không được nhỏ hơn ngày hiện tại"
            );
        }
        validateDeliveryTimeWindow(request.deliveryTimeWindowStart(), request.deliveryTimeWindowEnd());

        String idempotencyKey = (request.idempotencyKey() != null && !request.idempotencyKey().isBlank())
                ? request.idempotencyKey().trim()
                : null;

        try {
            return transactionTemplate.execute(status -> createShipmentInTx(request, shopUserId, idempotencyKey));
        } catch (DataIntegrityViolationException ex) {
            if (idempotencyKey != null) {
                ShipmentResponse existing = transactionTemplate.execute(status ->
                        shipmentRepository.findByShopIdAndIdempotencyKey(shopUserId, idempotencyKey)
                                .map(ShipmentResponse::from)
                                .orElse(null)
                );
                if (existing != null) {
                    return existing;
                }
            }
            throw ex;
        }
    }

    private ShipmentResponse createShipmentInTx(CreateShipmentRequest request, UUID shopUserId, String idempotencyKey) {
        User shop = userService.getUserEntityById(shopUserId);
        if (!shop.hasRole(Role.ROLE_SHOP)) {
            throw new ForbiddenException("NOT_A_SHOP", "Only shop accounts can create shipments");
        }

        if (idempotencyKey != null) {
            Optional<Shipment> existing = shipmentRepository.findByShopIdAndIdempotencyKey(shop.getId(), idempotencyKey);
            if (existing.isPresent()) {
                return ShipmentResponse.from(existing.get());
            }
        }

        Address pickupAddress = resolveAddress(request.pickupAddressId(), request.pickupAddress(), shopUserId, "Pickup");
        Address deliveryAddress = resolveAddress(request.deliveryAddressId(), request.deliveryAddress(), shopUserId, "Delivery");

        Hub originHub = resolveHubFromAddress(pickupAddress, "lấy hàng");
        Hub destHub = resolveHubFromAddress(deliveryAddress, "giao hàng");

        ServiceType serviceType = pricingEngineService.getServiceTypeEntityByCode(request.serviceTypeCode());
        ZoneType zoneType = pricingEngineService.determineZoneType(
                pickupAddress.getProvince().getRegion(),
                pickupAddress.getProvince().getCode(),
                deliveryAddress.getProvince().getRegion(),
                deliveryAddress.getProvince().getCode()
        );

        RateCard rateCard = pricingEngineService.findActiveRateCard(serviceType.getId(), zoneType);

        int volumetric = pricingEngineService.calculateVolumetricWeight(
                request.lengthCm(),
                request.widthCm(),
                request.heightCm(),
                serviceType.getVolumetricDivisor()
        );
        int chargeableWeight = pricingEngineService.determineChargeableWeight(request.actualWeightGram(), volumetric);
        limits().validateChargeableWeight(request.actualWeightGram(), volumetric, chargeableWeight);

        BigDecimal baseFee = pricingEngineService.calculateBaseFee(rateCard, chargeableWeight);
        BigDecimal declaredValue = ShipmentLimitsProperties.toNormalizedVnd(request.declaredValue());
        BigDecimal insuranceFee = pricingEngineService.calculateInsuranceFee(declaredValue);
        BigDecimal shippingFee = pricingEngineService.calculateShippingFee(baseFee, insuranceFee);
        BigDecimal returnFee = pricingEngineService.calculateReturnFee(baseFee, rateCard.getReturnFeeRatio());
        BigDecimal codAmount = ShipmentLimitsProperties.toNormalizedVnd(request.codAmount());
        FeePayer feePayer = request.feePayer();
        BigDecimal amountToCollect = pricingEngineService.calculateAmountToCollect(codAmount, shippingFee, feePayer);

        Instant slaDeadline = serviceType.getSlaHours() != null && serviceType.getSlaHours() > 0
                ? Instant.now().plus(Duration.ofHours(serviceType.getSlaHours()))
                : null;

        String trackingCode = generateUniqueTrackingCode();

        Shipment shipment = Shipment.builder()
                .trackingCode(trackingCode)
                .shop(shop)
                .serviceType(serviceType)
                .rateCard(rateCard)
                .currentStatus(ShipmentStatus.CREATED)
                .originHub(originHub)
                .destHub(destHub)
                .currentHub(null)
                .senderName(request.senderName().trim())
                .senderPhone(request.senderPhone().trim())
                .pickupAddress(pickupAddress)
                .receiverName(request.receiverName().trim())
                .receiverPhone(request.receiverPhone().trim())
                .deliveryAddress(deliveryAddress)
                .actualWeightGram(request.actualWeightGram())
                .lengthCm(request.lengthCm())
                .widthCm(request.widthCm())
                .heightCm(request.heightCm())
                .chargeableWeightGram(chargeableWeight)
                .declaredValue(declaredValue)
                .codAmount(codAmount)
                .baseFee(baseFee)
                .shippingFee(shippingFee)
                .insuranceFee(insuranceFee)
                .returnFee(returnFee)
                .feePayer(feePayer)
                .amountToCollect(amountToCollect)
                .deliveryTimeWindowStart(request.deliveryTimeWindowStart())
                .deliveryTimeWindowEnd(request.deliveryTimeWindowEnd())
                .scheduledDeliveryDate(request.scheduledDeliveryDate())
                .pickupAttemptCount(0)
                .attemptCount(0)
                .rescueCount(0)
                .slaDeadline(slaDeadline)
                .idempotencyKey(idempotencyKey)
                .createdAt(Instant.now())
                .build();

        Shipment saved = shipmentRepository.saveAndFlush(shipment);

        TrackingEvent initialEvent = TrackingEvent.builder()
                .shipment(saved)
                .status(ShipmentStatus.CREATED)
                .actor(shop)
                .hub(originHub)
                .note("Shipment created")
                .occurredAt(Instant.now())
                .build();
        trackingEventRepository.save(initialEvent);
        if (outboxPublisherService != null) {
            outboxPublisherService.publishShipmentStatusEvent(
                    saved,
                    ShipmentStatus.CREATED,
                    null,
                    originHub != null ? originHub.getId() : null,
                    initialEvent.getOccurredAt()
            );
        }
        if (realtimePublisher != null) {
            realtimePublisher.publishShipmentCreated(
                    saved.getTrackingCode(),
                    originHub != null ? originHub.getId() : null,
                    "ROLE_SHOP"
            );
        }

        return ShipmentResponse.from(saved);
    }

    @Transactional(readOnly = true)
    public Page<ShipmentResponse> searchOpsShipments(
            UUID actorUserId,
            UUID requestedHubId,
            UUID shopId,
            ShipmentStatus status,
            String trackingCode,
            LocalDate fromDate,
            LocalDate toDate,
            Pageable pageable
    ) {
        return searchOpsShipments(actorUserId, requestedHubId, shopId, status, null, trackingCode, fromDate, toDate, pageable);
    }

    public Page<ShipmentResponse> searchOpsShipments(
            UUID actorUserId,
            UUID requestedHubId,
            UUID shopId,
            ShipmentStatus status,
            String slaStatus,
            String trackingCode,
            LocalDate fromDate,
            LocalDate toDate,
            Pageable pageable
    ) {
        User actor = actorUserId != null ? userService.getUserEntityById(actorUserId) : null;
        Set<UUID> viewableHubIds;
        if (hubScopeService != null) {
            if (actor == null) {
                throw new ForbiddenException("UNAUTHORIZED", "User is unauthenticated");
            }
            viewableHubIds = hubScopeService.resolveViewableHubIds(actor, requestedHubId);
        } else {
            Set<UUID> scoped = userService.resolveViewableHubIdsForActor(actorUserId).orElse(null);
            if (scoped != null) {
                if (requestedHubId != null && !scoped.contains(requestedHubId)) {
                    throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
                }
                viewableHubIds = requestedHubId != null ? Set.of(requestedHubId) : scoped;
            } else {
                viewableHubIds = requestedHubId != null ? Set.of(requestedHubId) : null;
            }
        }

        Specification<Shipment> spec = buildFilterSpecification(status, trackingCode, fromDate, toDate);
        if (slaStatus != null && !slaStatus.isBlank()) {
            String normSla = slaStatus.trim().toUpperCase(java.util.Locale.ROOT);
            Instant now = Instant.now();
            Instant atRiskThreshold = now.plusSeconds(ShipmentResponse.SLA_AT_RISK_SECONDS);
            List<ShipmentStatus> terminal = List.of(ShipmentStatus.DELIVERED, ShipmentStatus.RETURNED, ShipmentStatus.CANCELLED);
            if ("OVERDUE".equals(normSla)) {
                spec = spec.and((root, query, cb) -> cb.and(
                        cb.not(root.get("currentStatus").in(terminal)),
                        cb.isNotNull(root.get("slaDeadline")),
                        cb.lessThanOrEqualTo(root.get("slaDeadline"), now)
                ));
            } else if ("AT_RISK".equals(normSla)) {
                spec = spec.and((root, query, cb) -> cb.and(
                        cb.not(root.get("currentStatus").in(terminal)),
                        cb.isNotNull(root.get("slaDeadline")),
                        cb.greaterThan(root.get("slaDeadline"), now),
                        cb.lessThanOrEqualTo(root.get("slaDeadline"), atRiskThreshold)
                ));
            } else if ("ON_TRACK".equals(normSla)) {
                spec = spec.and((root, query, cb) -> cb.and(
                        cb.not(root.get("currentStatus").in(terminal)),
                        cb.or(
                                cb.isNull(root.get("slaDeadline")),
                                cb.greaterThan(root.get("slaDeadline"), atRiskThreshold)
                        )
                ));
            }
        }
        if (shopId != null) {
            spec = spec.and((root, query, cb) -> cb.equal(root.get("shop").get("id"), shopId));
        }
        if (viewableHubIds != null) {
            Set<UUID> hubIdsFilter = viewableHubIds;
            spec = spec.and((root, query, cb) -> {
                var originJoin = root.join("originHub", JoinType.LEFT);
                var destJoin = root.join("destHub", JoinType.LEFT);
                var currentJoin = root.join("currentHub", JoinType.LEFT);
                return cb.or(
                        originJoin.get("id").in(hubIdsFilter),
                        destJoin.get("id").in(hubIdsFilter),
                        currentJoin.get("id").in(hubIdsFilter)
                );
            });
        }
        return shipmentRepository.findAll(spec, pageable).map(s -> {
            List<String> actions = (hubScopeService != null && actor != null)
                    ? hubScopeService.computeShipmentAllowedActions(actor, s)
                    : List.of();
            return ShipmentResponse.from(s, actions);
        });
    }

    @Transactional(readOnly = true)
    public Page<ShipmentResponse> searchShipments(
            UUID shopId,
            ShipmentStatus status,
            String trackingCode,
            LocalDate fromDate,
            LocalDate toDate,
            Pageable pageable
    ) {
        Specification<Shipment> spec = buildFilterSpecification(status, trackingCode, fromDate, toDate);
        if (shopId != null) {
            spec = spec.and((root, query, cb) -> cb.equal(root.get("shop").get("id"), shopId));
        }
        return shipmentRepository.findAll(spec, pageable).map(ShipmentResponse::from);
    }

    @Transactional(readOnly = true)
    public Page<ShipmentResponse> searchIncomingShipments(
            UUID receiverUserId,
            ShipmentStatus status,
            String trackingCode,
            LocalDate fromDate,
            LocalDate toDate,
            Pageable pageable
    ) {
        User receiver = userService.getUserEntityById(receiverUserId);
        String rawPhone = receiver.getProfile() != null ? receiver.getProfile().getPhone() : null;
        String normalized = PhoneMaskingService.normalizePhone(rawPhone);
        if (normalized == null) {
            return Page.empty(pageable);
        }
        Set<String> phoneVariants = phoneVariants(normalized);
        Specification<Shipment> spec = buildFilterSpecification(status, trackingCode, fromDate, toDate)
                .and((root, query, cb) -> root.get("receiverPhone").in(phoneVariants));
        return shipmentRepository.findAll(spec, pageable).map(this::maskSenderForReceiver);
    }

    private Specification<Shipment> buildFilterSpecification(
            ShipmentStatus status,
            String trackingCode,
            LocalDate fromDate,
            LocalDate toDate
    ) {
        Specification<Shipment> spec = (root, query, cb) -> cb.conjunction();
        if (status != null) {
            spec = spec.and((root, query, cb) -> cb.equal(root.get("currentStatus"), status));
        }
        if (trackingCode != null && !trackingCode.isBlank()) {
            String clean = trackingCode.trim().toUpperCase();
            String escaped = escapeLike(clean);
            spec = spec.and((root, query, cb) -> cb.like(cb.upper(root.get("trackingCode")), "%" + escaped + "%", '\\'));
        }
        if (fromDate != null) {
            Instant from = fromDate.atStartOfDay(VN_ZONE).toInstant();
            spec = spec.and((root, query, cb) -> cb.greaterThanOrEqualTo(root.get("createdAt"), from));
        }
        if (toDate != null) {
            Instant to = toDate.plusDays(1).atStartOfDay(VN_ZONE).toInstant();
            spec = spec.and((root, query, cb) -> cb.lessThan(root.get("createdAt"), to));
        }
        return spec;
    }

    @Transactional(readOnly = true)
    public Shipment getShipmentOrThrow(UUID id) {
        return shipmentRepository.findById(id)
                .orElseThrow(() -> new ShipmentNotFoundException(id.toString()));
    }

    @Transactional(readOnly = true)
    public Shipment getShipmentByTrackingCodeOrThrow(String trackingCode) {
        return shipmentRepository.findByTrackingCode(trackingCode.trim().toUpperCase())
                .orElseThrow(() -> new ShipmentNotFoundException(trackingCode));
    }

    @Transactional
    public Shipment getShipmentForUpdateOrThrow(UUID id) {
        return shipmentRepository.findByIdForUpdate(id)
                .orElseThrow(() -> new ShipmentNotFoundException(id.toString()));
    }

    @Transactional
    public Shipment getShipmentByTrackingCodeForUpdateOrThrow(String trackingCode) {
        return shipmentRepository.findByTrackingCodeForUpdate(trackingCode.trim().toUpperCase())
                .orElseThrow(() -> new ShipmentNotFoundException(trackingCode));
    }

    @Transactional(readOnly = true)
    public List<Shipment> findShipmentsByDeliveryShipperAndStatuses(UUID shipperId, Collection<ShipmentStatus> statuses) {
        return shipmentRepository.findByAssignedDeliveryShipperIdAndCurrentStatusIn(shipperId, statuses);
    }

    @Transactional(readOnly = true)
    public List<Shipment> findShipmentsByPickupShipperAndStatuses(UUID shipperId, Collection<ShipmentStatus> statuses) {
        return shipmentRepository.findByAssignedPickupShipperIdAndCurrentStatusInOrderByCreatedAtDesc(shipperId, statuses);
    }

    @Transactional(readOnly = true)
    public List<Shipment> findSortableShipmentsAtHub(UUID hubId) {
        return shipmentRepository.findByCurrentHubIdAndCurrentStatusInAndDestHubIdNot(
                hubId,
                List.of(ShipmentStatus.AT_ORIGIN_HUB, ShipmentStatus.IN_LINEHAUL),
                hubId
        );
    }

    @Transactional
    public ShipmentResponse getShipmentById(UUID shipmentId, UUID currentUserId, boolean isOps) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        boolean isShopOwner = currentUserId != null && shipment.getShop().getId().equals(currentUserId);
        boolean isReceiverOwner = !isOps && !isShopOwner && isReceiverOwner(shipment, currentUserId);
        if (!isOps && !isShopOwner && !isReceiverOwner) {
            throw new ForbiddenException("ACCESS_DENIED", "You do not own this shipment");
        }
        User opsActor = null;
        if (isOps) {
            opsActor = currentUserId != null ? userService.getUserEntityById(currentUserId) : null;
            assertCanViewShipmentForOps(opsActor, shipment);
        }
        if (isOps && currentUserId != null && privacyAuditService != null) {
            privacyAuditService.recordFullPiiReveal(currentUserId, shipment.getId(), true, true, "OPS_VIEW_SHIPMENT", null);
        }
        if (isReceiverOwner) {
            return maskSenderForReceiver(shipment);
        }
        List<String> actions = (isOps && hubScopeService != null && opsActor != null)
                ? hubScopeService.computeShipmentAllowedActions(opsActor, shipment)
                : List.of();
        return ShipmentResponse.from(shipment, actions);
    }

    @Transactional
    public ShipmentResponse updateShipment(
            UUID shipmentId,
            UpdateShipmentRequest request,
            UUID actorUserId,
            boolean isOps
    ) {
        Shipment shipment = getShipmentOrThrow(shipmentId);

        if (!isOps && !shipment.getShop().getId().equals(actorUserId)) {
            throw new ForbiddenException("ACCESS_DENIED", "You do not own this shipment");
        }

        if (shipment.getCurrentStatus() != ShipmentStatus.CREATED
                && shipment.getCurrentStatus() != ShipmentStatus.PICKUP_ASSIGNED) {
            throw new InvalidShipmentStateTransitionException("Cannot update shipment once picked up");
        }

        ShipmentLimitsProperties cfg = limits();
        cfg.validateVnPhone(request.receiverPhone(), "Số điện thoại người nhận");
        cfg.validateWeightAndDimensions(
                request.actualWeightGram(),
                request.lengthCm(),
                request.widthCm(),
                request.heightCm()
        );
        cfg.validateDeclaredValue(request.declaredValue());
        cfg.validateCodAmount(request.codAmount());

        Address deliveryAddress = shipment.getDeliveryAddress();
        if (request.deliveryAddressId() != null || request.deliveryAddress() != null) {
            deliveryAddress = resolveAddress(request.deliveryAddressId(), request.deliveryAddress(), actorUserId, "Delivery");
        }

        Hub destHub = resolveHubFromAddress(deliveryAddress, "giao hàng");

        ZoneType zoneType = pricingEngineService.determineZoneType(
                shipment.getPickupAddress().getProvince().getRegion(),
                shipment.getPickupAddress().getProvince().getCode(),
                deliveryAddress.getProvince().getRegion(),
                deliveryAddress.getProvince().getCode()
        );

        RateCard rateCard = pricingEngineService.findActiveRateCard(shipment.getServiceType().getId(), zoneType);

        int volumetric = pricingEngineService.calculateVolumetricWeight(
                request.lengthCm(),
                request.widthCm(),
                request.heightCm(),
                shipment.getServiceType().getVolumetricDivisor()
        );
        int chargeableWeight = pricingEngineService.determineChargeableWeight(request.actualWeightGram(), volumetric);
        cfg.validateChargeableWeight(request.actualWeightGram(), volumetric, chargeableWeight);

        BigDecimal baseFee = pricingEngineService.calculateBaseFee(rateCard, chargeableWeight);
        BigDecimal declaredValue = ShipmentLimitsProperties.toNormalizedVnd(request.declaredValue());
        BigDecimal insuranceFee = pricingEngineService.calculateInsuranceFee(declaredValue);
        BigDecimal shippingFee = pricingEngineService.calculateShippingFee(baseFee, insuranceFee);
        BigDecimal returnFee = pricingEngineService.calculateReturnFee(baseFee, rateCard.getReturnFeeRatio());
        BigDecimal codAmount = ShipmentLimitsProperties.toNormalizedVnd(request.codAmount());
        FeePayer feePayer = request.feePayer();
        BigDecimal amountToCollect = pricingEngineService.calculateAmountToCollect(codAmount, shippingFee, feePayer);

        shipment.updateEditableDetails(
                request.receiverName().trim(),
                request.receiverPhone().trim(),
                deliveryAddress,
                destHub,
                request.actualWeightGram(),
                request.lengthCm(),
                request.widthCm(),
                request.heightCm(),
                chargeableWeight,
                declaredValue,
                codAmount,
                rateCard,
                baseFee,
                shippingFee,
                insuranceFee,
                returnFee,
                feePayer,
                amountToCollect
        );

        return ShipmentResponse.from(shipmentRepository.save(shipment));
    }

    @Transactional
    public ShipmentResponse cancelShipment(UUID shipmentId, String reason, UUID actorUserId, boolean isOps) {
        Shipment shipment = getShipmentOrThrow(shipmentId);

        if (!isOps && !shipment.getShop().getId().equals(actorUserId)) {
            throw new ForbiddenException("ACCESS_DENIED", "You do not own this shipment");
        }

        if (shipment.getCurrentStatus() != ShipmentStatus.CREATED
                && shipment.getCurrentStatus() != ShipmentStatus.PICKUP_ASSIGNED) {
            throw new InvalidShipmentStateTransitionException("Cannot cancel shipment once picked up");
        }

        User actor = userService.getUserEntityById(actorUserId);
        Shipment cancelled = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.CANCELLED,
                actor,
                "CANCELLED",
                reason,
                shipment.getCurrentHub(),
                null,
                null
        );

        return ShipmentResponse.from(cancelled);
    }

    @Transactional
    public ShipmentDetailResponse getShipmentDetail(String trackingCode, UUID currentUserId, boolean isOps) {
        Shipment shipment = getShipmentByTrackingCodeOrThrow(trackingCode);
        boolean isShopOwner = currentUserId != null && shipment.getShop().getId().equals(currentUserId);
        boolean isReceiverOwner = !isOps && !isShopOwner && isReceiverOwner(shipment, currentUserId);

        if (!isOps && !isShopOwner && !isReceiverOwner) {
            throw new ForbiddenException("ACCESS_DENIED", "You do not have permission to view this shipment");
        }
        User opsActor = null;
        if (isOps) {
            opsActor = currentUserId != null ? userService.getUserEntityById(currentUserId) : null;
            assertCanViewShipmentForOps(opsActor, shipment);
        }
        if (isOps && currentUserId != null && privacyAuditService != null) {
            privacyAuditService.recordFullPiiReveal(currentUserId, shipment.getId(), true, true, "OPS_VIEW_SHIPMENT", null);
        }

        String barcode = barcodeService.generateBarcodeBase64(shipment.getTrackingCode(), 300, 75);
        String qr = barcodeService.generateQrCodeBase64("TRACK:" + shipment.getTrackingCode(), 160, 160);

        List<TrackingEventResponse> events = trackingEventRepository
                .findByShipmentIdOrderByOccurredAtAsc(shipment.getId()).stream()
                .map(TrackingEventResponse::from)
                .toList();

        List<String> actions = (isOps && hubScopeService != null && opsActor != null)
                ? hubScopeService.computeShipmentAllowedActions(opsActor, shipment)
                : List.of();
        ShipmentResponse dto = isReceiverOwner ? maskSenderForReceiver(shipment) : ShipmentResponse.from(shipment, actions);
        return new ShipmentDetailResponse(dto, events, barcode, qr);
    }

    @Transactional(readOnly = true)
    public ShipmentDetailResponse getPublicShipmentDetail(String trackingCode) {
        Shipment shipment = getShipmentByTrackingCodeOrThrow(trackingCode);
        List<TrackingEventResponse> events = trackingEventRepository
                .findByShipmentIdOrderByOccurredAtAsc(shipment.getId()).stream()
                .map(TrackingEventResponse::from)
                .toList();
        return new ShipmentDetailResponse(ShipmentResponse.from(shipment), events, null, null);
    }

    @Transactional
    public ShipmentResponse assignPickupShipper(UUID shipmentId, AssignPickupRequest request, UUID actorUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        if (shipment.getCurrentStatus() != ShipmentStatus.CREATED) {
            throw new InvalidShipmentStateTransitionException(shipment.getCurrentStatus(), ShipmentStatus.PICKUP_ASSIGNED);
        }

        User actor = userService.getUserEntityById(actorUserId);
        assertHubAccess(actor, shipment.getOriginHub());

        User shipper = userService.getUserEntityById(request.shipperId());
        if (!shipper.hasRole(Role.ROLE_SHIPPER) || shipper.getStatus() != Status.ACTIVE) {
            throw new BadRequestException("INVALID_SHIPPER", "Assigned user must be an active shipper");
        }
        UUID shipperHubId = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getHubId() : null;
        if (shipperHubId == null) {
            throw new BadRequestException("SHIPPER_HUB_NOT_ASSIGNED", "Shipper chưa được gán bưu cục trực thuộc.");
        }
        if (shipment.getOriginHub() == null || !shipment.getOriginHub().getId().equals(shipperHubId)) {
            throw new BadRequestException("SHIPPER_HUB_MISMATCH", "Shipper chỉ được lấy hàng thuộc bưu cục trực thuộc của mình.");
        }

        shipment.assignPickupShipper(shipper);
        String note = hasText(request.note()) ? request.note().trim() : "Pickup shipper assigned";
        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.PICKUP_ASSIGNED,
                actor,
                "PICKUP_ASSIGNED",
                note,
                shipment.getOriginHub(),
                null,
                null
        );
        return ShipmentResponse.from(updated);
    }

    @Transactional
    public ShipmentResponse recordPickupResult(UUID shipmentId, PickupResultRequest request, UUID shipperUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        if (shipment.getAssignedPickupShipper() == null
                || !shipment.getAssignedPickupShipper().getId().equals(shipperUserId)) {
            throw new ForbiddenException("NOT_ASSIGNED_SHIPPER", "Shipment is not assigned to this shipper for pickup");
        }

        User shipper = userService.getUserEntityById(shipperUserId);
        if (Boolean.TRUE.equals(request.success())) {
            String note = hasText(request.note()) ? request.note().trim() : "Package picked up by shipper";
            Shipment updated = shipmentStateMachine.validateAndTransition(
                    shipment,
                    ShipmentStatus.PICKED_UP,
                    shipper,
                    "PICKED_UP",
                    note,
                    shipment.getOriginHub(),
                    request.lat(),
                    request.lng()
            );
            return maskShipmentForShipper(updated, shipperUserId);
        }

        String reasonCode = request.reasonCode() != null ? request.reasonCode().name() : FailureReasonCode.OTHER.name();
        String note = hasText(request.note()) ? request.note().trim() : "Pickup failed (" + reasonCode + ")";
        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.PICKUP_ASSIGNED,
                shipper,
                reasonCode,
                note,
                shipment.getOriginHub(),
                request.lat(),
                request.lng()
        );
        return maskShipmentForShipper(updated, shipperUserId);
    }

    private ShipmentResponse maskShipmentForShipper(Shipment shipment, UUID shipperUserId) {
        return phoneMaskingService != null
                ? phoneMaskingService.maskForShipper(shipment, shipperUserId)
                : ShipmentResponse.from(shipment);
    }

    @Transactional
    public ShipmentResponse intakeAtOriginHub(IntakeShipmentRequest request, UUID actorUserId) {
        Shipment shipment = getShipmentByTrackingCodeOrThrow(request.trackingCode());
        User actor = userService.getUserEntityById(actorUserId);

        Hub intakeHub = resolveIntakeHub(actor, request.hubId(), shipment.getOriginHub());
        if (shipment.getOriginHub() != null && !shipment.getOriginHub().getId().equals(intakeHub.getId())) {
            throw new ForbiddenException("WRONG_ORIGIN_HUB", "Shipment must be received at its origin hub");
        }

        boolean sameHub = shipment.getDestHub() != null && intakeHub.getId().equals(shipment.getDestHub().getId());
        ShipmentStatus targetStatus = sameHub ? ShipmentStatus.AT_DEST_HUB : ShipmentStatus.AT_ORIGIN_HUB;

        // Idempotent replay: already received at this origin hub
        if (shipment.getCurrentStatus() == targetStatus
                && shipment.getCurrentHub() != null
                && shipment.getCurrentHub().getId().equals(intakeHub.getId())) {
            return ShipmentResponse.from(shipment);
        }

        if (shipment.getCurrentStatus() != ShipmentStatus.CREATED
                && shipment.getCurrentStatus() != ShipmentStatus.PICKED_UP) {
            throw new InvalidShipmentStateTransitionException(shipment.getCurrentStatus(), targetStatus);
        }

        shipment.updateCurrentHub(intakeHub);
        String note = hasText(request.note())
                ? request.note().trim()
                : (sameHub ? "Received at origin hub (same as destination hub)" : "Received at origin hub");
        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                targetStatus,
                actor,
                "HUB_INTAKE",
                note,
                intakeHub,
                null,
                null
        );
        return ShipmentResponse.from(updated);
    }

    @Transactional
    public ReweighShipmentResponse reweighAtHub(UUID shipmentId, ReweighShipmentRequest request, UUID actorUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        boolean atOriginHub = shipment.getCurrentStatus() == ShipmentStatus.AT_ORIGIN_HUB;
        boolean sameHubAtDest = shipment.getCurrentStatus() == ShipmentStatus.AT_DEST_HUB
                && shipment.getOriginHub() != null
                && shipment.getCurrentHub() != null
                && shipment.getOriginHub().getId().equals(shipment.getCurrentHub().getId());
        if (!atOriginHub && !sameHubAtDest) {
            throw new InvalidShipmentStateTransitionException("Shipment can only be reweighed at origin hub");
        }

        User actor = userService.getUserEntityById(actorUserId);
        Hub activeHub = shipment.getCurrentHub() != null ? shipment.getCurrentHub() : shipment.getOriginHub();
        assertHubAccess(actor, activeHub);

        ShipmentLimitsProperties cfg = limits();
        cfg.validateWeightAndDimensions(
                request.actualWeightGram(),
                request.lengthCm(),
                request.widthCm(),
                request.heightCm()
        );

        int oldChargeable = shipment.getChargeableWeightGram();
        BigDecimal oldShippingFee = shipment.getShippingFee();
        BigDecimal oldAmountToCollect = shipment.getAmountToCollect();

        int volumetric = pricingEngineService.calculateVolumetricWeight(
                request.lengthCm(),
                request.widthCm(),
                request.heightCm(),
                shipment.getServiceType().getVolumetricDivisor()
        );
        int newChargeable = pricingEngineService.determineChargeableWeight(request.actualWeightGram(), volumetric);
        cfg.validateChargeableWeight(request.actualWeightGram(), volumetric, newChargeable);
        BigDecimal newBaseFee = pricingEngineService.calculateBaseFee(shipment.getRateCard(), newChargeable);
        BigDecimal newShippingFee = pricingEngineService.calculateShippingFee(newBaseFee, shipment.getInsuranceFee());
        BigDecimal newReturnFee = pricingEngineService.calculateReturnFee(newBaseFee, shipment.getRateCard().getReturnFeeRatio());
        // ponytail: [NEEDS_CONFIRMATION] auto-updates amountToCollect when feePayer == RECEIVER and fee increases; add shop confirmation flow if business requires holding/charging shop instead
        BigDecimal newAmountToCollect = pricingEngineService.calculateAmountToCollect(
                shipment.getCodAmount(),
                newShippingFee,
                shipment.getFeePayer()
        );

        int weightDelta = newChargeable - oldChargeable;
        BigDecimal feeDelta = newShippingFee.subtract(oldShippingFee);

        shipment.applyReweigh(
                request.actualWeightGram(),
                request.lengthCm(),
                request.widthCm(),
                request.heightCm(),
                newChargeable,
                newBaseFee,
                newShippingFee,
                newReturnFee,
                newAmountToCollect
        );
        Shipment saved = shipmentRepository.save(shipment);

        boolean changed = weightDelta != 0 || feeDelta.signum() != 0;
        String baseNote = String.format(
                "Actual reweigh: %dg -> %dg (delta %+dg); shipping fee %s -> %s (delta %s)",
                oldChargeable, newChargeable, weightDelta, oldShippingFee, newShippingFee, feeDelta
        );
        String fullNote = hasText(request.note()) ? baseNote + " | " + request.note().trim() : baseNote;
        trackingEventRepository.save(TrackingEvent.builder()
                .shipment(saved)
                .status(saved.getCurrentStatus())
                .actor(actor)
                .hub(activeHub)
                .reasonCode(changed ? "REWEIGH_ADJUSTED" : "REWEIGH_CONFIRMED")
                .note(fullNote)
                .occurredAt(Instant.now())
                .build());

        return new ReweighShipmentResponse(
                ShipmentResponse.from(saved),
                oldChargeable,
                newChargeable,
                weightDelta,
                oldShippingFee,
                newShippingFee,
                feeDelta,
                oldAmountToCollect,
                newAmountToCollect
        );
    }

    @Transactional
    public ShipmentResponse handleShopAction(UUID shipmentId, ShopShipmentActionRequest request, UUID shopUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        if (!shipment.getShop().getId().equals(shopUserId)) {
            throw new ForbiddenException("ACCESS_DENIED", "You do not own this shipment");
        }
        User shop = userService.getUserEntityById(shopUserId);
        String reason = hasText(request.reason()) ? request.reason().trim() : null;

        return switch (request.actionType()) {
            case REDELIVER -> requestShopRedelivery(shipment, shop, reason);
            case RETURN -> requestShopReturn(shipment, shop, reason);
            case ADJUST_COD -> adjustShopCod(shipment, shop, request.newCodAmount(), reason);
        };
    }

    private ShipmentResponse requestShopRedelivery(Shipment shipment, User shop, String reason) {
        ShipmentStatus status = shipment.getCurrentStatus();
        boolean validStatus = status == ShipmentStatus.DELIVERY_FAILED
                || (status == ShipmentStatus.AT_DEST_HUB && shipment.getAttemptCount() > 0);
        if (!validStatus || shipment.getAttemptCount() >= ShipmentStateMachine.MAX_DELIVERY_ATTEMPTS) {
            throw new InvalidShipmentStateTransitionException(
                    "Redelivery request requires failed delivery with attempts below " + ShipmentStateMachine.MAX_DELIVERY_ATTEMPTS);
        }

        String note = reason != null ? "Shop requested redelivery: " + reason : "Shop requested redelivery";
        trackingEventRepository.save(TrackingEvent.builder()
                .shipment(shipment)
                .status(status)
                .actor(shop)
                .hub(shipment.getCurrentHub())
                .reasonCode("SHOP_REDELIVERY_REQUESTED")
                .note(note)
                .occurredAt(Instant.now())
                .build());
        return ShipmentResponse.from(shipment);
    }

    private ShipmentResponse requestShopReturn(Shipment shipment, User shop, String reason) {
        if (!SHOP_RETURNABLE_STATUSES.contains(shipment.getCurrentStatus())) {
            throw new InvalidShipmentStateTransitionException(shipment.getCurrentStatus(), ShipmentStatus.RETURN_INITIATED);
        }
        String note = reason != null ? "Shop requested return: " + reason : "Shop requested return";
        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.RETURN_INITIATED,
                shop,
                "SHOP_RETURN_REQUESTED",
                note,
                shipment.getCurrentHub(),
                null,
                null
        );
        return ShipmentResponse.from(updated);
    }

    private ShipmentResponse adjustShopCod(Shipment shipment, User shop, BigDecimal newCodAmount, String reason) {
        if (!COD_ADJUSTABLE_STATUSES.contains(shipment.getCurrentStatus())) {
            throw new InvalidShipmentStateTransitionException(
                    "COD adjustment is not allowed in status " + shipment.getCurrentStatus());
        }
        if (newCodAmount == null) {
            throw new BadRequestException("INVALID_COD_AMOUNT", "New COD amount must be non-negative");
        }
        limits().validateCodAmount(newCodAmount);

        BigDecimal oldCod = shipment.getCodAmount();
        BigDecimal normalizedCod = ShipmentLimitsProperties.toNormalizedVnd(newCodAmount);
        if (COD_DECREASE_ONLY_STATUSES.contains(shipment.getCurrentStatus())
                && normalizedCod.compareTo(oldCod) > 0) {
            throw new BadRequestException(
                    "COD_INCREASE_NOT_ALLOWED",
                    "Đơn hàng đã rời bưu cục gốc (" + shipment.getCurrentStatus()
                            + "), chỉ được phép giảm tiền thu hộ COD (tối đa "
                            + oldCod.setScale(0, RoundingMode.DOWN).toPlainString() + " đ)."
            );
        }
        BigDecimal newAmountToCollect = pricingEngineService.calculateAmountToCollect(
                normalizedCod,
                shipment.getShippingFee(),
                shipment.getFeePayer()
        );
        shipment.updateCodAmount(normalizedCod, newAmountToCollect);
        Shipment saved = shipmentRepository.save(shipment);

        String baseNote = String.format("Shop adjusted COD: %s -> %s (amountToCollect: %s)",
                oldCod, normalizedCod, newAmountToCollect);
        String note = reason != null ? baseNote + " | " + reason : baseNote;
        trackingEventRepository.save(TrackingEvent.builder()
                .shipment(saved)
                .status(saved.getCurrentStatus())
                .actor(shop)
                .hub(saved.getCurrentHub())
                .reasonCode("COD_ADJUSTED")
                .note(note)
                .occurredAt(Instant.now())
                .build());
        return ShipmentResponse.from(saved);
    }

    @Transactional
    public ShipmentResponse rescheduleDelivery(
            UUID shipmentId,
            RescheduleDeliveryRequest request,
            UUID receiverUserId
    ) {
        Shipment shipment = getShipmentForUpdateOrThrow(shipmentId);
        if (!isReceiverOwner(shipment, receiverUserId)) {
            throw new ForbiddenException(
                    "NOT_RECEIVER",
                    "Only the authenticated recipient matching the receiver phone can reschedule delivery"
            );
        }
        if (!RESCHEDULABLE_STATUSES.contains(shipment.getCurrentStatus())) {
            throw new InvalidShipmentStateTransitionException(
                    "Delivery reschedule is only allowed when shipment is AT_ORIGIN_HUB, IN_LINEHAUL, or AT_DEST_HUB");
        }
        int start = request.deliveryTimeWindowStart();
        int end = request.deliveryTimeWindowEnd();
        validateDeliveryTimeWindow(start, end);
        if (request.scheduledDeliveryDate() != null
                && request.scheduledDeliveryDate().isBefore(LocalDate.now(VN_ZONE))) {
            throw new BadRequestException(
                    "PAST_DELIVERY_DATE",
                    "Ngày hẹn giao hàng không được nhỏ hơn ngày hiện tại"
            );
        }

        shipment.updateDeliverySchedule(start, end, request.scheduledDeliveryDate());
        Shipment saved = shipmentRepository.save(shipment);

        User actor = userService.getUserEntityById(receiverUserId);
        String windowLabel = formatMinuteOfDay(start) + "-" + formatMinuteOfDay(end);
        String note = hasText(request.note())
                ? "Recipient rescheduled delivery window to " + windowLabel + " | " + request.note().trim()
                : "Recipient rescheduled delivery window to " + windowLabel;
        Instant now = Instant.now();
        trackingEventRepository.save(TrackingEvent.builder()
                .shipment(saved)
                .status(saved.getCurrentStatus())
                .actor(actor)
                .hub(saved.getCurrentHub())
                .reasonCode("DELIVERY_RESCHEDULED")
                .note(note)
                .occurredAt(now)
                .build());
        if (outboxPublisherService != null) {
            outboxPublisherService.publishShipmentStatusEvent(
                    saved,
                    saved.getCurrentStatus(),
                    "DELIVERY_RESCHEDULED",
                    saved.getCurrentHub() != null ? saved.getCurrentHub().getId() : null,
                    now
            );
        }
        return maskSenderForReceiver(saved);
    }

    @Transactional
    public void recordAuditTrackingEvent(
            Shipment shipment,
            User actor,
            Hub hub,
            String reasonCode,
            String note
    ) {
        if (shipment == null) {
            return;
        }
        trackingEventRepository.saveAndFlush(TrackingEvent.builder()
                .shipment(shipment)
                .status(shipment.getCurrentStatus())
                .actor(actor)
                .hub(hub != null ? hub : shipment.getCurrentHub())
                .reasonCode(reasonCode)
                .note(note)
                .occurredAt(Instant.now())
                .build());
    }

    private boolean isReceiverOwner(Shipment shipment, UUID userId) {
        if (shipment == null || userId == null) {
            return false;
        }
        String receiverPhone = PhoneMaskingService.normalizePhone(shipment.getReceiverPhone());
        if (receiverPhone == null) {
            return false;
        }
        User user = userService.getUserEntityById(userId);
        String actorPhone = user.getProfile() != null ? PhoneMaskingService.normalizePhone(user.getProfile().getPhone()) : null;
        return receiverPhone.equals(actorPhone);
    }

    private Set<String> phoneVariants(String normalizedPhone) {
        Set<String> variants = new java.util.LinkedHashSet<>();
        variants.add(normalizedPhone);
        if (normalizedPhone.startsWith("0") && normalizedPhone.length() > 1) {
            String suffix = normalizedPhone.substring(1);
            variants.add("+84" + suffix);
            variants.add("84" + suffix);
        }
        return variants;
    }

    private ShipmentResponse maskSenderForReceiver(Shipment shipment) {
        ShipmentResponse raw = ShipmentResponse.from(shipment);
        if (phoneMaskingService == null) {
            return raw;
        }
        return new ShipmentResponse(
                raw.id(),
                raw.trackingCode(),
                raw.shopId(),
                raw.serviceTypeCode(),
                raw.serviceTypeName(),
                raw.currentStatus(),
                raw.originHubId(),
                raw.originHubName(),
                raw.destHubId(),
                raw.destHubName(),
                raw.currentHubId(),
                raw.currentHubName(),
                null,
                phoneMaskingService.maskName(raw.senderName()),
                phoneMaskingService.maskPhone(raw.senderPhone()),
                phoneMaskingService.maskAddress(raw.pickupAddress()),
                raw.receiverName(),
                raw.receiverPhone(),
                raw.deliveryAddress(),
                raw.actualWeightGram(),
                raw.lengthCm(),
                raw.widthCm(),
                raw.heightCm(),
                raw.chargeableWeightGram(),
                raw.declaredValue(),
                raw.codAmount(),
                raw.baseFee(),
                raw.shippingFee(),
                raw.insuranceFee(),
                raw.returnFee(),
                raw.feePayer(),
                raw.amountToCollect(),
                raw.deliveryTimeWindowStart(),
                raw.deliveryTimeWindowEnd(),
                raw.scheduledDeliveryDate(),
                raw.pickupAttemptCount(),
                raw.attemptCount(),
                raw.rescueCount(),
                raw.createdAt(),
                raw.deliveredAt(),
                raw.slaDeadline(),
                raw.slaStatus(),
                raw.slaRemainingSeconds(),
                raw.onHoldAt(),
                raw.rescueDeadline(),
                raw.serverTime(),
                raw.allowedActions()
        );
    }

    private void validateDeliveryTimeWindow(Integer start, Integer end) {
        if (start == null && end == null) {
            return;
        }
        if (start == null || end == null || start < MIN_MINUTE_OF_DAY || end > MAX_MINUTE_OF_DAY || start >= end) {
            throw new BadRequestException(
                    "INVALID_TIME_WINDOW",
                    "Delivery time window must satisfy 0 <= start < end <= 1439"
            );
        }
    }

    private String formatMinuteOfDay(int minuteOfDay) {
        return String.format("%02d:%02d", (minuteOfDay / 60) % 24, minuteOfDay % 60);
    }

    @Transactional
    public ShipmentResponse initiateReturn(UUID shipmentId, String reason, UUID actorUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        if (shipment.getCurrentStatus() != ShipmentStatus.ON_HOLD_FOR_RETURN) {
            throw new InvalidShipmentStateTransitionException(shipment.getCurrentStatus(), ShipmentStatus.RETURN_INITIATED);
        }
        User actor = userService.getUserEntityById(actorUserId);
        Hub activeHub = shipment.getCurrentHub() != null ? shipment.getCurrentHub() : shipment.getDestHub();
        assertHubAccess(actor, activeHub);

        String note = hasText(reason) ? reason.trim() : "Return initiated";
        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.RETURN_INITIATED,
                actor,
                "RETURN_INITIATED",
                note,
                activeHub,
                null,
                null
        );
        return ShipmentResponse.from(updated);
    }

    @Transactional
    public ShipmentResponse advanceReturnTransit(UUID shipmentId, ReturnTransitRequest request, UUID actorUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        if (shipment.getCurrentStatus() != ShipmentStatus.RETURN_INITIATED
                && shipment.getCurrentStatus() != ShipmentStatus.IN_RETURN_TRANSIT) {
            throw new InvalidShipmentStateTransitionException(shipment.getCurrentStatus(), ShipmentStatus.IN_RETURN_TRANSIT);
        }

        User actor = userService.getUserEntityById(actorUserId);
        Hub targetHub = resolveReturnTransitHub(actor, request != null ? request.hubId() : null, shipment);
        assertHubAccess(actor, targetHub);

        if (targetHub != null) {
            shipment.updateCurrentHub(targetHub);
        }

        if (request != null && request.shipperId() != null) {
            User shipper = userService.getUserEntityById(request.shipperId());
            if (!shipper.hasRole(Role.ROLE_SHIPPER) || shipper.getStatus() != Status.ACTIVE) {
                throw new BadRequestException("INVALID_SHIPPER", "Assigned user must be an active shipper");
            }
            UUID shipperHubId = shipper.getStaffProfile() != null ? shipper.getStaffProfile().getHubId() : null;
            if (shipperHubId == null) {
                throw new BadRequestException("SHIPPER_HUB_NOT_ASSIGNED", "Shipper chưa được gán bưu cục trực thuộc.");
            }
            if (targetHub != null && !targetHub.getId().equals(shipperHubId)) {
                throw new BadRequestException("SHIPPER_HUB_MISMATCH", "Return shipper does not belong to active hub");
            }
            // ponytail: [NEEDS_CONFIRMATION] reuses assigned_delivery_shipper_id for return transit; add dedicated return shipper column via migration if separate history is needed
            shipment.assignDeliveryShipper(shipper);
        }

        String note = (request != null && hasText(request.note()))
                ? request.note().trim()
                : (targetHub != null ? "Return in transit at hub " + targetHub.getCode() : "Return in transit");
        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.IN_RETURN_TRANSIT,
                actor,
                "RETURN_TRANSIT",
                note,
                targetHub,
                null,
                null
        );
        return ShipmentResponse.from(updated);
    }

    @Transactional
    public ShipmentResponse completeReturn(UUID shipmentId, CompleteReturnRequest request, UUID actorUserId) {
        return ShipmentResponse.from(completeReturnEntity(shipmentId, request, actorUserId));
    }

    @Transactional
    public ShipmentResponse completeReturnForShipper(UUID shipmentId, CompleteReturnRequest request, UUID shipperUserId) {
        Shipment returned = completeReturnEntity(shipmentId, request, shipperUserId);
        return phoneMaskingService != null
                ? phoneMaskingService.maskForShipper(returned, shipperUserId)
                : ShipmentResponse.from(returned);
    }

    @Transactional
    public Shipment completeReturnEntity(UUID shipmentId, CompleteReturnRequest request, UUID actorUserId) {
        Shipment shipment = getShipmentOrThrow(shipmentId);
        if (shipment.getCurrentStatus() != ShipmentStatus.IN_RETURN_TRANSIT) {
            throw new InvalidShipmentStateTransitionException(shipment.getCurrentStatus(), ShipmentStatus.RETURNED);
        }

        User actor = userService.getUserEntityById(actorUserId);
        if (actor.hasRole(Role.ROLE_SHIPPER) && !actor.hasRole(Role.ROLE_ADMIN)) {
            if (shipment.getAssignedDeliveryShipper() == null
                    || !shipment.getAssignedDeliveryShipper().getId().equals(actorUserId)) {
                throw new ForbiddenException("NOT_ASSIGNED_SHIPPER", "Shipment is not assigned to this shipper for return");
            }
        } else {
            assertHubAccess(actor, shipment.getOriginHub());
        }

        BigDecimal returnFee = pricingEngineService.calculateReturnFee(
                shipment.getBaseFee(),
                shipment.getRateCard().getReturnFeeRatio()
        );
        shipment.applyReturnFee(returnFee);
        if (shipment.getOriginHub() != null) {
            shipment.updateCurrentHub(shipment.getOriginHub());
        }

        String note = (request != null && hasText(request.note()))
                ? request.note().trim()
                : "Returned to shop (return fee: " + returnFee + ")";
        return shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.RETURNED,
                actor,
                "RETURNED",
                note,
                shipment.getOriginHub(),
                request != null ? request.lat() : null,
                request != null ? request.lng() : null
        );
    }

    private Hub resolveReturnTransitHub(User actor, UUID requestedHubId, Shipment shipment) {
        if (requestedHubId != null) {
            return hubOperationService.getHubOrThrow(requestedHubId);
        }
        if (actor.getStaffProfile() != null && actor.getStaffProfile().getHubId() != null) {
            return hubOperationService.getHubOrThrow(actor.getStaffProfile().getHubId());
        }
        return shipment.getCurrentHub() != null ? shipment.getCurrentHub() : shipment.getOriginHub();
    }

    private void assertCanViewShipmentForOps(User actor, Shipment shipment) {
        if (actor == null) {
            throw new ForbiddenException("UNAUTHORIZED", "User is unauthenticated");
        }
        if (hubScopeService != null) {
            hubScopeService.assertCanViewShipment(actor, shipment);
            return;
        }
        if (actor.hasRole(Role.ROLE_ADMIN) || actor.hasRole(Role.ROLE_ACCOUNTANT)) {
            return;
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        UUID originId = shipment.getOriginHub() != null ? shipment.getOriginHub().getId() : null;
        UUID destId = shipment.getDestHub() != null ? shipment.getDestHub().getId() : null;
        UUID currentId = shipment.getCurrentHub() != null ? shipment.getCurrentHub().getId() : null;
        if (!staffHubId.equals(originId) && !staffHubId.equals(destId) && !staffHubId.equals(currentId)) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Đơn hàng không thuộc phạm vi Hub của bạn.");
        }
    }

    private void assertHubAccess(User actor, Hub requiredHub) {
        if (hubScopeService != null) {
            hubScopeService.assertCanOperateLocalHub(actor, requiredHub);
            return;
        }
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return;
        }
        if (actor.getStaffProfile() == null || actor.getStaffProfile().getHubId() == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        if (requiredHub == null || !requiredHub.getId().equals(actor.getStaffProfile().getHubId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
        }
        if (requiredHub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
            throw new ForbiddenException("LOCAL_HUB_REQUIRED", "Chức năng giao nhận chặng đầu/cuối chỉ áp dụng cho Bưu cục địa phương.");
        }
    }

    private Hub resolveIntakeHub(User actor, UUID requestedHubId, Hub originHub) {
        if (hubScopeService != null) {
            return hubScopeService.resolveOperableLocalHub(actor, requestedHubId != null ? requestedHubId : (originHub != null ? originHub.getId() : null));
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (!actor.hasRole(Role.ROLE_ADMIN)) {
            if (staffHubId == null) {
                throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
            }
            if (requestedHubId != null && !requestedHubId.equals(staffHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "Hub staff can only receive shipments at their assigned hub");
            }
            Hub assigned = hubOperationService.getHubOrThrow(staffHubId);
            if (assigned.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
                throw new ForbiddenException("LOCAL_HUB_REQUIRED", "Chức năng tiếp nhận hàng từ khách chỉ áp dụng cho Bưu cục địa phương.");
            }
            return assigned;
        }
        UUID targetHubId = requestedHubId != null ? requestedHubId
                : (staffHubId != null ? staffHubId : (originHub != null ? originHub.getId() : null));
        if (targetHubId == null) {
            throw new BadRequestException("MISSING_HUB", "Hub ID is required for intake");
        }
        return hubOperationService.getHubOrThrow(targetHubId);
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private Hub resolveHubFromAddress(Address address, String serviceLabel) {
        if (address.getWard() == null || address.getWard().getAssignedHubId() == null) {
            String wardName = address.getWard() != null ? address.getWard().getName() : "chưa xác định";
            throw new BadRequestException(
                    "AREA_NOT_SUPPORTED",
                    "Hệ thống hiện không hỗ trợ " + serviceLabel + " ở khu vực này (" + wardName + ")."
            );
        }
        return hubOperationService.getHubOrThrow(address.getWard().getAssignedHubId());
    }

    private Address resolveAddress(
            UUID addressId,
            CreateVerifiedAddressRequest request,
            UUID verifiedByUserId,
            String label
    ) {
        Address addr;
        if (addressId != null) {
            addr = addressService.getAddressOrThrow(addressId);
        } else if (request != null) {
            addr = addressService.createVerifiedAddressSnapshot(request, verifiedByUserId);
        } else {
            throw new BadRequestException("MISSING_ADDRESS", label + " address is required");
        }

        if (addr.getNormalizationStatus() != NormalizationStatus.VERIFIED) {
            throw new BadRequestException("ADDRESS_NOT_VERIFIED", label + " address must have status VERIFIED");
        }
        if (addr.getProvince() == null || addr.getWard() == null) {
            throw new BadRequestException("ADDRESS_INCOMPLETE", label + " address must specify province and ward");
        }
        return addr;
    }

    @Transactional(readOnly = true)
    public Optional<Shipment> findEntityByTrackingCode(String trackingCode) {
        if (!hasText(trackingCode)) {
            return Optional.empty();
        }
        return shipmentRepository.findByTrackingCode(trackingCode.trim().toUpperCase());
    }

    @Transactional(readOnly = true)
    public Map<UUID, String> findTrackingCodesByIds(Collection<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return Map.of();
        }
        Map<UUID, String> result = new java.util.HashMap<>();
        for (Shipment s : shipmentRepository.findAllById(ids)) {
            result.put(s.getId(), s.getTrackingCode());
        }
        return result;
    }

    @Transactional(readOnly = true)
    public List<Shipment> findOutForDeliveryShipmentsByShipper(UUID shipperId) {
        if (shipperId == null) {
            return List.of();
        }
        return shipmentRepository.findByAssignedDeliveryShipperIdAndCurrentStatusIn(
                shipperId,
                List.of(ShipmentStatus.OUT_FOR_DELIVERY)
        );
    }

    private static String escapeLike(String raw) {
        return raw.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private String generateUniqueTrackingCode() {
        String datePrefix = DATE_PREFIX_FORMAT.format(LocalDate.now(VN_ZONE));
        for (int i = 0; i < 10; i++) {
            StringBuilder sb = new StringBuilder("LE").append(datePrefix);
            for (int j = 0; j < 6; j++) {
                sb.append(CODE_CHARS.charAt(RANDOM.nextInt(CODE_CHARS.length())));
            }
            String code = sb.toString();
            if (!shipmentRepository.existsByTrackingCode(code)) {
                return code;
            }
        }
        return "UTE" + datePrefix + UUID.randomUUID().toString().replace("-", "").substring(0, 6).toUpperCase();
    }
}

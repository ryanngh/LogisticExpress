package com.ryan.logisticexpress.shipment.service;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubScopeService;
import com.ryan.logisticexpress.pricing.service.PricingEngineService;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.RescueActionType;
import com.ryan.logisticexpress.shipment.dto.ShopActionDtos.RescueShipmentRequest;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.exceptions.InvalidShipmentStateTransitionException;
import com.ryan.logisticexpress.shipment.exceptions.ShipmentNotFoundException;
import com.ryan.logisticexpress.shipment.repository.ShipmentRepository;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.service.UserService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class ShipmentRescueService {

    private static final Duration RESCUE_WINDOW = Duration.ofHours(24);
    private static final ShipmentLimitsProperties DEFAULT_LIMITS = new ShipmentLimitsProperties();

    private final ShipmentRepository shipmentRepository;
    private final ShipmentStateMachine shipmentStateMachine;
    private final AddressService addressService;
    private final PricingEngineService pricingEngineService;
    private final UserService userService;
    private final TransactionTemplate transactionTemplate;

    @Autowired(required = false)
    private HubScopeService hubScopeService;

    @Autowired(required = false)
    private ShipmentLimitsProperties shipmentLimitsProperties;

    private ShipmentLimitsProperties limits() {
        return shipmentLimitsProperties != null ? shipmentLimitsProperties : DEFAULT_LIMITS;
    }

    @Transactional
    public ShipmentResponse rescueShipment(
            UUID shipmentId,
            RescueShipmentRequest request,
            UUID actorUserId,
            boolean isOps
    ) {
        Shipment shipment = shipmentRepository.findByIdForUpdate(shipmentId)
                .orElseThrow(() -> new ShipmentNotFoundException("Shipment not found: " + shipmentId));
        User actor = userService.getUserEntityById(actorUserId);

        if (!isOps) {
            if (!shipment.getShop().getId().equals(actorUserId)) {
                throw new ForbiddenException("ACCESS_DENIED", "You do not own this shipment");
            }
        } else if (!actor.hasRole(Role.ROLE_ADMIN)) {
            Hub activeHub = shipment.getCurrentHub() != null ? shipment.getCurrentHub() : shipment.getDestHub();
            if (hubScopeService != null) {
                hubScopeService.assertCanOperateLocalHub(actor, activeHub);
            } else {
                UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
                if (staffHubId == null) {
                    throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
                }
                if (activeHub == null || !staffHubId.equals(activeHub.getId())) {
                    throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
                }
                if (activeHub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
                    throw new ForbiddenException("LOCAL_HUB_REQUIRED", "Chức năng cứu đơn chỉ áp dụng cho Bưu cục địa phương.");
                }
            }
        }

        if (shipment.getCurrentStatus() != ShipmentStatus.ON_HOLD_FOR_RETURN) {
            throw new InvalidShipmentStateTransitionException(
                    "Rescue action is only allowed when shipment is ON_HOLD_FOR_RETURN");
        }

        Hub activeHub = shipment.getDestHub() != null ? shipment.getDestHub() : shipment.getCurrentHub();
        String reason = request.reason() != null && !request.reason().isBlank() ? request.reason().trim() : null;

        if (request.actionType() == RescueActionType.CONFIRM_RETURN) {
            String note = reason != null ? "Return confirmed during rescue: " + reason : "Return confirmed during rescue";
            Shipment updated = shipmentStateMachine.validateAndTransition(
                    shipment,
                    ShipmentStatus.RETURN_INITIATED,
                    actor,
                    "RESCUE_RETURN_CONFIRMED",
                    note,
                    activeHub,
                    null,
                    null
            );
            return ShipmentResponse.from(updated);
        }

        if (shipment.getRescueCount() >= ShipmentStateMachine.MAX_RESCUE_COUNT) {
            throw new InvalidShipmentStateTransitionException("Shipment rescue limit already reached");
        }

        Instant now = Instant.now();
        Instant deadline = shipment.getRescueDeadline();
        if (deadline != null && !now.isBefore(deadline)) {
            throw new ConflictException(
                    "RESCUE_WINDOW_EXPIRED",
                    "Thời hạn 24 giờ cứu đơn đã hết. Vui lòng xác nhận hoàn hàng."
            );
        }

        StringBuilder noteBuilder = new StringBuilder("Rescue final redelivery");

        if (request.newDeliveryAddressId() != null) {
            Address newAddress = addressService.getAddressOrThrow(request.newDeliveryAddressId());
            if (newAddress.getNormalizationStatus() != NormalizationStatus.VERIFIED) {
                throw new BadRequestException("ADDRESS_NOT_VERIFIED", "Rescue delivery address must be VERIFIED");
            }
            UUID newHubId = newAddress.getWard() != null ? newAddress.getWard().getAssignedHubId() : null;
            // ponytail: [NEEDS_CONFIRMATION] restricts rescue address change to same destHub; cross-hub transfer requires linehaul re-routing
            if (shipment.getDestHub() != null && !shipment.getDestHub().getId().equals(newHubId)) {
                throw new BadRequestException(
                        "RESCUE_CROSS_HUB_NOT_ALLOWED",
                        "Rescue address change is restricted to the same destination hub"
                );
            }
            shipment.updateDeliveryAddress(newAddress);
            noteBuilder.append(" | address updated");
        }

        if (request.newCodAmount() != null) {
            limits().validateCodAmount(request.newCodAmount());
            BigDecimal normalizedCod = ShipmentLimitsProperties.toNormalizedVnd(request.newCodAmount());
            if (normalizedCod.compareTo(BigDecimal.ZERO) < 0
                    || normalizedCod.compareTo(shipment.getCodAmount()) > 0) {
                throw new BadRequestException(
                        "INVALID_COD_REDUCTION",
                        "Rescue COD amount must be between 0 and current COD amount"
                );
            }
            BigDecimal newAmountToCollect = pricingEngineService.calculateAmountToCollect(
                    normalizedCod,
                    shipment.getShippingFee(),
                    shipment.getFeePayer()
            );
            noteBuilder.append(String.format(" | COD %s -> %s", shipment.getCodAmount(), normalizedCod));
            shipment.updateCodAmount(normalizedCod, newAmountToCollect);
        }

        if (reason != null) {
            noteBuilder.append(" | ").append(reason);
        }

        shipment.assignDeliveryShipper(null);
        if (shipment.getCurrentHub() == null && activeHub != null) {
            shipment.updateCurrentHub(activeHub);
        }

        Shipment updated = shipmentStateMachine.validateAndTransition(
                shipment,
                ShipmentStatus.AT_DEST_HUB,
                actor,
                "RESCUE_REDELIVERY",
                noteBuilder.toString(),
                activeHub,
                null,
                null
        );
        return ShipmentResponse.from(updated);
    }

    @Scheduled(fixedDelayString = "${app.rescue.auto-return-check-ms}")
    public void autoReturnExpiredOnHoldShipments() {
        autoReturnExpiredBefore(Instant.now().minus(RESCUE_WINDOW));
    }

    public int autoReturnExpiredBefore(Instant legacyCutoff) {
        List<UUID> expiredIds = shipmentRepository.findExpiredOnHoldShipmentIds(
                ShipmentStatus.ON_HOLD_FOR_RETURN,
                legacyCutoff.plus(RESCUE_WINDOW),
                legacyCutoff
        );
        int transitioned = 0;
        for (UUID id : expiredIds) {
            Boolean done = transactionTemplate.execute(status -> {
                Shipment shipment = shipmentRepository.findByIdForUpdate(id).orElse(null);
                if (shipment == null || shipment.getCurrentStatus() != ShipmentStatus.ON_HOLD_FOR_RETURN) {
                    return false;
                }
                Hub activeHub = shipment.getCurrentHub() != null ? shipment.getCurrentHub() : shipment.getDestHub();
                shipmentStateMachine.validateAndTransition(
                        shipment,
                        ShipmentStatus.RETURN_INITIATED,
                        null,
                        "AUTO_RETURN_24H",
                        "24h rescue window expired — auto-initiated return",
                        activeHub,
                        null,
                        null
                );
                return true;
            });
            if (Boolean.TRUE.equals(done)) {
                transitioned++;
            }
        }
        if (transitioned > 0) {
            log.info("Auto-initiated return for {} expired ON_HOLD_FOR_RETURN shipments", transitioned);
        }
        return transitioned;
    }
}

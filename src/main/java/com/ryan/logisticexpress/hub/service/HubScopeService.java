package com.ryan.logisticexpress.hub.service;

import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.entity.Manifest;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.enums.ManifestStatus;
import com.ryan.logisticexpress.hub.repository.HubRepository;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.service.UserService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Single source of truth for fail-closed hub scoping (view vs operate)
 * and UI allowedActions calculation across internal Ops modules.
 */
@Service
@RequiredArgsConstructor
public class HubScopeService {

    private static final int MAX_RESCUE_COUNT = 1;

    private final HubRepository hubRepository;
    private final UserService userService;

    public boolean isAdmin(User actor) {
        return actor != null && actor.hasRole(Role.ROLE_ADMIN);
    }

    public boolean isGlobalReadRole(User actor) {
        if (isAdmin(actor)) {
            return true;
        }
        if (actor != null && actor.hasRole(Role.ROLE_ACCOUNTANT) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            return UserService.requireFinanceAccess(actor).isCentral();
        }
        return false;
    }

    @Transactional(readOnly = true)
    public User getActorOrThrow(UUID actorUserId) {
        if (actorUserId == null) {
            throw new ForbiddenException("UNAUTHORIZED", "Phiên đăng nhập không hợp lệ.");
        }
        return userService.getUserEntityById(actorUserId);
    }

    @Transactional(readOnly = true)
    public Hub requireAssignedHub(User actor) {
        if (actor == null) {
            throw new ForbiddenException("UNAUTHORIZED", "Phiên đăng nhập không hợp lệ.");
        }
        UUID hubId = actor.getStaffProfile() != null
                ? actor.getStaffProfile().getHubId()
                : userService.findStaffHubId(actor.getId()).orElse(null);
        if (hubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        return hubRepository.findById(hubId)
                .orElseThrow(() -> new ResourceNotFoundException("HUB_NOT_FOUND", "Hub not found: " + hubId));
    }

    /**
     * Hub IDs where the actor may perform physical/operational mutations.
     * Returns null for ROLE_ADMIN (unrestricted).
     */
    @Transactional(readOnly = true)
    public Set<UUID> operableHubIds(User actor) {
        if (isAdmin(actor)) {
            return null;
        }
        if (actor != null && actor.hasRole(Role.ROLE_ACCOUNTANT) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            return Set.of();
        }
        return Set.of(requireAssignedHub(actor).getId());
    }

    /**
     * Hub IDs visible for read/monitoring queries.
     * Returns null for ADMIN / ACCOUNTANT; REGIONAL_HUB dispatchers see own hub + child local post offices.
     */
    @Transactional(readOnly = true)
    public Set<UUID> viewableHubIds(User actor) {
        if (isAdmin(actor)) {
            return null;
        }
        if (actor != null && actor.hasRole(Role.ROLE_ACCOUNTANT) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            UserService.FinanceAccess fa = UserService.requireFinanceAccess(actor);
            return fa.isCentral() ? null : Set.of(fa.hubId());
        }
        Hub hub = requireAssignedHub(actor);
        Set<UUID> ids = new LinkedHashSet<>();
        ids.add(hub.getId());
        if (hub.getLevel() == HubLevel.REGIONAL_HUB) {
            ids.addAll(hubRepository.findIdsByParentHubId(hub.getId()));
        }
        return Set.copyOf(ids);
    }

    @Transactional(readOnly = true)
    public Set<UUID> resolveViewableHubIds(User actor, UUID requestedHubId) {
        Set<UUID> viewable = viewableHubIds(actor);
        if (viewable == null) {
            return requestedHubId != null ? Set.of(requestedHubId) : null;
        }
        if (requestedHubId != null) {
            if (!viewable.contains(requestedHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
            }
            return Set.of(requestedHubId);
        }
        return viewable;
    }

    @Transactional(readOnly = true)
    public Hub resolveOperableHub(User actor, UUID requestedHubId) {
        if (isAdmin(actor)) {
            UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
            UUID targetHubId = requestedHubId != null ? requestedHubId : staffHubId;
            if (targetHubId == null) {
                throw new BadRequestException("MISSING_HUB", "Hub ID is required");
            }
            return hubRepository.findById(targetHubId)
                    .orElseThrow(() -> new ResourceNotFoundException("HUB_NOT_FOUND", "Hub not found: " + targetHubId));
        }
        Hub assigned = requireAssignedHub(actor);
        if (requestedHubId != null && !requestedHubId.equals(assigned.getId())) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Staff can only operate at their assigned hub");
        }
        return assigned;
    }

    @Transactional(readOnly = true)
    public Hub resolveOperableLocalHub(User actor, UUID requestedHubId) {
        Hub hub = resolveOperableHub(actor, requestedHubId);
        if (!isAdmin(actor) && hub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
            throw new ForbiddenException(
                    "LOCAL_HUB_REQUIRED",
                    "Chức năng giao nhận chặng đầu/cuối chỉ áp dụng cho Bưu cục địa phương."
            );
        }
        return hub;
    }

    @Transactional(readOnly = true)
    public void assertCanOperateHub(User actor, Hub requiredHub) {
        if (isAdmin(actor)) {
            return;
        }
        Hub assigned = requireAssignedHub(actor);
        if (requiredHub == null || !assigned.getId().equals(requiredHub.getId())) {
            String code = requiredHub != null ? requiredHub.getCode() : "UNKNOWN";
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to hub " + code);
        }
    }

    @Transactional(readOnly = true)
    public void assertCanOperateLocalHub(User actor, Hub requiredHub) {
        assertCanOperateHub(actor, requiredHub);
        if (!isAdmin(actor) && requiredHub != null && requiredHub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
            throw new ForbiddenException(
                    "LOCAL_HUB_REQUIRED",
                    "Chức năng giao nhận chặng đầu/cuối chỉ áp dụng cho Bưu cục địa phương."
            );
        }
    }

    @Transactional(readOnly = true)
    public void assertCanViewHubId(User actor, UUID hubId) {
        Set<UUID> viewable = viewableHubIds(actor);
        if (viewable == null) {
            return;
        }
        if (hubId == null || !viewable.contains(hubId)) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
        }
    }

    @Transactional(readOnly = true)
    public boolean canViewShipment(User actor, Shipment shipment) {
        if (shipment == null) {
            return true;
        }
        Set<UUID> viewable = viewableHubIds(actor);
        if (viewable == null) {
            return true;
        }
        UUID originId = shipment.getOriginHub() != null ? shipment.getOriginHub().getId() : null;
        UUID destId = shipment.getDestHub() != null ? shipment.getDestHub().getId() : null;
        UUID currentId = shipment.getCurrentHub() != null ? shipment.getCurrentHub().getId() : null;
        return (originId != null && viewable.contains(originId))
                || (destId != null && viewable.contains(destId))
                || (currentId != null && viewable.contains(currentId));
    }

    @Transactional(readOnly = true)
    public void assertCanViewShipment(User actor, Shipment shipment) {
        if (!canViewShipment(actor, shipment)) {
            throw new ForbiddenException("HUB_ACCESS_DENIED", "Đơn hàng không thuộc phạm vi Hub của bạn.");
        }
    }

    @Transactional(readOnly = true)
    public List<String> computeShipmentAllowedActions(User actor, Shipment shipment) {
        if (actor == null || shipment == null) {
            return List.of();
        }
        if (!isAdmin(actor) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            return List.of();
        }
        Hub operableHub = isAdmin(actor) ? null : requireAssignedHub(actor);
        if (!isAdmin(actor) && operableHub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
            return List.of();
        }

        ShipmentStatus st = shipment.getCurrentStatus();
        UUID originId = shipment.getOriginHub() != null ? shipment.getOriginHub().getId() : null;
        UUID destId = shipment.getDestHub() != null ? shipment.getDestHub().getId() : null;
        UUID currentId = shipment.getCurrentHub() != null ? shipment.getCurrentHub().getId() : null;

        List<String> actions = new ArrayList<>();
        if (st == ShipmentStatus.CREATED && originId != null && canOperateLocalHubId(actor, operableHub, originId)) {
            actions.add("ASSIGN_PICKUP");
        }
        if ((st == ShipmentStatus.CREATED || st == ShipmentStatus.PICKED_UP)
                && originId != null
                && canOperateLocalHubId(actor, operableHub, originId)) {
            actions.add("RECEIVE_AT_ORIGIN");
        }
        boolean canReweighState = st == ShipmentStatus.AT_ORIGIN_HUB
                || (st == ShipmentStatus.AT_DEST_HUB && originId != null && originId.equals(currentId));
        UUID reweighHubId = currentId != null ? currentId : originId;
        if (canReweighState && reweighHubId != null && canOperateLocalHubId(actor, operableHub, reweighHubId)) {
            actions.add("REWEIGH");
        }
        if (st == ShipmentStatus.AT_DEST_HUB
                && currentId != null
                && destId != null
                && currentId.equals(destId)
                && canOperateLocalHubId(actor, operableHub, currentId)) {
            actions.add("DISPATCH_DELIVERY");
        }
        UUID holdHubId = currentId != null ? currentId : destId;
        if (st == ShipmentStatus.ON_HOLD_FOR_RETURN
                && holdHubId != null
                && canOperateLocalHubId(actor, operableHub, holdHubId)) {
            if (shipment.getRescueCount() < MAX_RESCUE_COUNT) {
                actions.add("RESCUE");
            }
            actions.add("INITIATE_RETURN");
        }
        UUID returnTransitHubId = currentId != null ? currentId : originId;
        if ((st == ShipmentStatus.RETURN_INITIATED || st == ShipmentStatus.IN_RETURN_TRANSIT)
                && returnTransitHubId != null
                && canOperateLocalHubId(actor, operableHub, returnTransitHubId)) {
            actions.add("ADVANCE_RETURN_TRANSIT");
        }
        if (st == ShipmentStatus.IN_RETURN_TRANSIT
                && originId != null
                && canOperateLocalHubId(actor, operableHub, originId)) {
            actions.add("COMPLETE_RETURN");
        }
        return List.copyOf(actions);
    }

    @Transactional(readOnly = true)
    public List<String> computeManifestAllowedActions(User actor, Manifest manifest) {
        if (actor == null || manifest == null) {
            return List.of();
        }
        if (!isAdmin(actor) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            return List.of();
        }
        Hub operableHub = isAdmin(actor) ? null : requireAssignedHub(actor);
        UUID originId = manifest.getOriginHub() != null ? manifest.getOriginHub().getId() : null;
        UUID destId = manifest.getDestHub() != null ? manifest.getDestHub().getId() : null;
        boolean canOperateOrigin = isAdmin(actor) || (originId != null && originId.equals(operableHub.getId()));
        boolean canOperateDest = isAdmin(actor) || (destId != null && destId.equals(operableHub.getId()));

        List<String> actions = new ArrayList<>();
        if (manifest.getStatus() == ManifestStatus.OPEN && canOperateOrigin) {
            actions.add("ADD_ITEM");
            actions.add("REMOVE_ITEM");
            actions.add("SEAL");
            actions.add("CANCEL_MANIFEST");
        }
        if (manifest.getStatus() == ManifestStatus.SEALED && manifest.getTrip() == null && canOperateOrigin) {
            actions.add("DISPATCH_TRIP");
        }
        if (manifest.getStatus() == ManifestStatus.IN_TRANSIT && canOperateDest) {
            actions.add("RECEIVE_MANIFEST");
        }
        if (manifest.getStatus() == ManifestStatus.DISCREPANCY && (canOperateOrigin || canOperateDest)) {
            actions.add("RESOLVE_MISSING");
        }
        return List.copyOf(actions);
    }

    private boolean canOperateLocalHubId(User actor, Hub operableHub, UUID targetHubId) {
        if (isAdmin(actor)) {
            return true;
        }
        return operableHub != null
                && operableHub.getLevel() == HubLevel.LOCAL_POST_OFFICE
                && operableHub.getId().equals(targetHubId);
    }
}

package com.ryan.logisticexpress.ops;

import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.dispatch.service.DispatchService;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.pricing.enums.FeePayer;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.dto.ShipmentDetailResponse;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.dto.TrackingEventResponse;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.exceptions.ShipmentNotFoundException;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.user.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;

import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Controller
@RequestMapping("/ops")
@RequiredArgsConstructor
public class OpsPageController {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter VN_DATE_TIME = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm")
            .withZone(VN_ZONE);
    private static final Set<ShipmentStatus> FAILURE_OR_RETURN_STATUSES = EnumSet.of(
            ShipmentStatus.DELIVERY_FAILED,
            ShipmentStatus.REFUSED,
            ShipmentStatus.ON_HOLD_FOR_RETURN,
            ShipmentStatus.RETURN_INITIATED,
            ShipmentStatus.IN_RETURN_TRANSIT,
            ShipmentStatus.RETURNED,
            ShipmentStatus.CANCELLED
    );

    private static final ShipmentLimitsProperties DEFAULT_LIMITS = new ShipmentLimitsProperties();

    private final ShipmentService shipmentService;
    private final DispatchService dispatchService;
    private final UserService userService;

    @Autowired(required = false)
    private ShipmentLimitsProperties shipmentLimitsProperties;

    @Autowired(required = false)
    private AddressService addressService;

    private ShipmentLimitsProperties limits() {
        return shipmentLimitsProperties != null ? shipmentLimitsProperties : DEFAULT_LIMITS;
    }
    private final HubOperationService hubOperationService;

    @GetMapping({"", "/", "/dashboard"})
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public String dashboard(Authentication auth, Model model) {
        return renderOpsPage("dashboard", "ops/dashboard", auth, model, true);
    }

    @GetMapping("/shipments")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public String shipments(Authentication auth, Model model) {
        return renderOpsPage("shipments", "ops/shipments", auth, model, true);
    }

    @GetMapping("/shipments/{trackingCode}")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public String shipmentDetail(@PathVariable String trackingCode, Authentication auth, Model model) {
        String cleanCode = trackingCode != null ? trackingCode.trim().toUpperCase() : "";
        model.addAttribute("trackingCode", cleanCode);

        UUID currentUserId = null;
        if (auth != null && auth.getPrincipal() instanceof CustomUserDetails user) {
            currentUserId = user.getId();
        }

        try {
            ShipmentDetailResponse detail = shipmentService.getShipmentDetail(cleanCode, currentUserId, true);
            ShipmentResponse shipment = detail.shipment();

            List<TrackingEventResponse> eventsDesc = new ArrayList<>(detail.events());
            Collections.reverse(eventsDesc);

            Map<UUID, String> eventTimes = new LinkedHashMap<>();
            for (TrackingEventResponse ev : eventsDesc) {
                eventTimes.put(ev.id(), formatVnTime(ev.occurredAt()));
            }

            List<String> allowedActions = shipment.allowedActions() != null ? shipment.allowedActions() : List.of();
            boolean canReweigh = allowedActions.contains("REWEIGH");

            BigDecimal cod = safeAmount(shipment.codAmount());
            BigDecimal shippingFee = safeAmount(shipment.shippingFee());
            BigDecimal returnFee = safeAmount(shipment.returnFee());
            BigDecimal netPayout;
            String netPayoutFormula;
            if (shipment.currentStatus() == ShipmentStatus.CANCELLED) {
                netPayout = BigDecimal.ZERO;
                netPayoutFormula = "Đơn đã hủy";
            } else if (shipment.currentStatus() == ShipmentStatus.RETURNED) {
                netPayout = shippingFee.add(returnFee).negate();
                netPayoutFormula = "−(cước + phí hoàn)";
            } else if (shipment.feePayer() == FeePayer.RECEIVER) {
                netPayout = cod;
                netPayoutFormula = "= COD";
            } else {
                netPayout = cod.subtract(shippingFee);
                netPayoutFormula = "COD − cước";
            }
            boolean isNegativeNet = netPayout.signum() < 0;

            model.addAttribute("notFound", false);
            model.addAttribute("shipment", shipment);
            model.addAttribute("allowedActions", allowedActions);
            model.addAttribute("canAssignPickupAction", allowedActions.contains("ASSIGN_PICKUP"));
            model.addAttribute("canIntakeAction", allowedActions.contains("RECEIVE_AT_ORIGIN"));
            model.addAttribute("events", eventsDesc);
            model.addAttribute("eventTimes", eventTimes);
            model.addAttribute("barcodeBase64", detail.barcodeBase64());
            model.addAttribute("qrCodeBase64", detail.qrCodeBase64());
            model.addAttribute("canReweigh", canReweigh);
            model.addAttribute("isFailureOrReturn", FAILURE_OR_RETURN_STATUSES.contains(shipment.currentStatus()));
            boolean isDelivered = shipment.currentStatus() == ShipmentStatus.DELIVERED;
            String podImageUrl = isDelivered ? dispatchService.findDeliveredPodImageUrl(shipment.id()) : null;
            String podSignature = isDelivered ? dispatchService.findDeliveredPodReceiverSignature(shipment.id()) : null;
            model.addAttribute("podImageUrl", podImageUrl);
            model.addAttribute("podReceiverSignature", podSignature);

            model.addAttribute("createdAtFormatted", formatVnTime(shipment.createdAt()));
            model.addAttribute("deliveredAtFormatted", formatVnTime(shipment.deliveredAt()));
            model.addAttribute("onHoldAtFormatted", formatVnTime(shipment.onHoldAt()));
            model.addAttribute("rescueDeadlineFormatted", formatVnTime(shipment.rescueDeadline()));
            model.addAttribute("slaDeadlineFormatted", formatVnTime(shipment.slaDeadline()));
            boolean isAdminOrDispatcher = auth != null && auth.getAuthorities().stream()
                    .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ROLE_DISPATCHER".equals(a.getAuthority()));
            model.addAttribute("canRescueOps", shipment.currentStatus() == ShipmentStatus.ON_HOLD_FOR_RETURN && isAdminOrDispatcher);
            model.addAttribute("pickupAddressText", formatAddress(shipment.pickupAddress()));
            model.addAttribute("deliveryAddressText", formatAddress(shipment.deliveryAddress()));
            BigDecimal[] pickupWardCenter = (addressService != null && shipment.pickupAddress() != null)
                    ? addressService.getWardCenter(shipment.pickupAddress().wardCode()) : null;
            BigDecimal[] deliveryWardCenter = (addressService != null && shipment.deliveryAddress() != null)
                    ? addressService.getWardCenter(shipment.deliveryAddress().wardCode()) : null;
            model.addAttribute("pickupWardLat", pickupWardCenter != null ? pickupWardCenter[0] : null);
            model.addAttribute("pickupWardLng", pickupWardCenter != null ? pickupWardCenter[1] : null);
            model.addAttribute("deliveryWardLat", deliveryWardCenter != null ? deliveryWardCenter[0] : null);
            model.addAttribute("deliveryWardLng", deliveryWardCenter != null ? deliveryWardCenter[1] : null);

            model.addAttribute("declaredValueFormatted", formatVnd(shipment.declaredValue()));
            model.addAttribute("codFormatted", formatVnd(cod));
            model.addAttribute("baseFeeFormatted", formatVnd(shipment.baseFee()));
            model.addAttribute("shippingFeeFormatted", formatVnd(shippingFee));
            model.addAttribute("insuranceFeeFormatted", formatVnd(shipment.insuranceFee()));
            model.addAttribute("returnFeeFormatted", formatVnd(shipment.returnFee()));
            model.addAttribute("amountToCollectFormatted", formatVnd(shipment.amountToCollect()));
            model.addAttribute("netPayoutFormatted", formatVnd(netPayout));
            model.addAttribute("isNegativeNet", isNegativeNet);
            model.addAttribute("netPayoutFormula", netPayoutFormula);
        } catch (ShipmentNotFoundException ex) {
            model.addAttribute("notFound", true);
            model.addAttribute("shipment", null);
            model.addAttribute("allowedActions", List.of());
            model.addAttribute("canAssignPickupAction", false);
            model.addAttribute("canIntakeAction", false);
            model.addAttribute("events", List.of());
            model.addAttribute("eventTimes", Map.of());
            model.addAttribute("canReweigh", false);
            model.addAttribute("isFailureOrReturn", false);
            model.addAttribute("podImageUrl", null);
            model.addAttribute("podReceiverSignature", null);
        }

        return renderOpsPage("shipments", "ops/shipment-detail", auth, model, true);
    }

    @GetMapping("/hubs")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public String hubs(Authentication auth, Model model) {
        return renderOpsPage("hubs", "ops/hubs", auth, model, true);
    }

    @GetMapping("/users")
    @PreAuthorize("hasRole('ADMIN')")
    public String users(Authentication auth, Model model) {
        return renderOpsPage("users", "ops/users", auth, model, false);
    }

    @GetMapping("/fleet")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER')")
    public String fleet(Authentication auth, Model model) {
        String view = renderOpsPage("fleet", "ops/fleet", auth, model, true);
        if (Boolean.TRUE.equals(model.getAttribute("isRegionalDispatcher"))) {
            throw new ForbiddenException(
                    "LOCAL_HUB_REQUIRED",
                    "Điều phối Hub vùng chỉ vận hành Trung chuyển Linehaul và giám sát bưu cục con, không quản lý đội xe giao lẻ."
            );
        }
        return view;
    }

    @GetMapping("/addresses")
    @PreAuthorize("hasRole('ADMIN')")
    public String addresses(Authentication auth, Model model) {
        return renderOpsPage("addresses", "ops/addresses", auth, model, false);
    }

    @GetMapping("/finance")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public String finance(Authentication auth, Model model) {
        model.addAttribute("shipmentLimits", limits());
        return renderOpsPage("finance", "ops/finance", auth, model, true);
    }

    @GetMapping("/reports")
    @PreAuthorize("hasAnyRole('ADMIN', 'ACCOUNTANT')")
    public String reports(Authentication auth, Model model) {
        return renderOpsPage("reports", "ops/reports", auth, model, true);
    }

    @GetMapping("/settings")
    @PreAuthorize("hasRole('ADMIN')")
    public String settings(Authentication auth, Model model) {
        return renderOpsPage("settings", "ops/settings", auth, model, false);
    }

    @RequestMapping("/403")
    @PreAuthorize("hasAnyRole('ADMIN', 'DISPATCHER', 'ACCOUNTANT')")
    public String error403(Authentication auth, Model model, HttpServletRequest request, HttpServletResponse response) {
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        Object msg = request.getAttribute("ops403Message");
        model.addAttribute("ops403Message", msg != null ? msg.toString() : "Bạn không có quyền truy cập trang hoặc dữ liệu này.");
        return renderOpsPage("", "ops/403", auth, model, false);
    }

    private String renderOpsPage(String activeNav, String viewName, Authentication auth, Model model, boolean enforceDispatcherHub) {
        model.addAttribute("activeNav", activeNav);
        model.addAttribute("isAuthenticated", true);
        List<String> roles = List.of();
        UUID staffHubId = null;
        String currentUserId = "";
        if (auth != null && auth.getPrincipal() instanceof CustomUserDetails user) {
            currentUserId = user.getId().toString();
            model.addAttribute("currentUsername", user.getUsername());
            model.addAttribute("currentEmail", user.getEmail());
            roles = auth.getAuthorities().stream()
                    .map(a -> a.getAuthority().replace("ROLE_", ""))
                    .toList();
            staffHubId = userService.findStaffHubId(user.getId()).orElse(null);
        }
        model.addAttribute("currentUserId", currentUserId);
        boolean isAdmin = roles.contains("ADMIN");
        boolean isDispatcher = roles.contains("DISPATCHER");
        boolean isAccountant = roles.contains("ACCOUNTANT");

        String financeScope = "";
        boolean isHubAccountant = false;
        boolean isCentralAccountant = false;

        if (!isAdmin && isAccountant && auth != null && auth.getPrincipal() instanceof CustomUserDetails accUser) {
            if (enforceDispatcherHub) {
                UserService.FinanceAccess fa = userService.resolveFinanceAccess(accUser.getId());
                financeScope = fa.scope().name();
                isHubAccountant = fa.isHub();
                isCentralAccountant = fa.isCentral();
                staffHubId = fa.hubId();
            } else {
                try {
                    UserService.FinanceAccess fa = userService.resolveFinanceAccess(accUser.getId());
                    financeScope = fa.scope().name();
                    isHubAccountant = fa.isHub();
                    isCentralAccountant = fa.isCentral();
                    staffHubId = fa.hubId();
                } catch (RuntimeException ignored) {
                    // Fail-closed indicator only on /ops/403
                }
            }
        }

        if (enforceDispatcherHub && isDispatcher && !isAdmin && staffHubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }

        String staffHubCode = "";
        String staffHubName = "";
        String staffHubLabel = "";
        String staffHubLevel = "";
        if (staffHubId != null) {
            try {
                Hub staffHub = hubOperationService.getHubOrThrow(staffHubId);
                staffHubCode = staffHub.getCode() != null ? staffHub.getCode() : "";
                staffHubName = staffHub.getName() != null ? staffHub.getName() : "";
                staffHubLevel = staffHub.getLevel() != null ? staffHub.getLevel().name() : "";
                staffHubLabel = (!staffHubName.isBlank() && !staffHubCode.isBlank())
                        ? staffHubName + " (" + staffHubCode + ")"
                        : (!staffHubName.isBlank() ? staffHubName : staffHubCode);
            } catch (RuntimeException ex) {
                if (enforceDispatcherHub && !isAdmin && (isDispatcher || isHubAccountant)) {
                    throw new ForbiddenException("HUB_NOT_FOUND", "Không tìm thấy Hub được gán cho tài khoản.");
                }
            }
        }

        boolean isHubScopedDispatcher = isDispatcher && !isAdmin && staffHubId != null;
        boolean isRegionalDispatcher = isHubScopedDispatcher && HubLevel.REGIONAL_HUB.name().equals(staffHubLevel);
        boolean isLocalDispatcher = isHubScopedDispatcher && HubLevel.LOCAL_POST_OFFICE.name().equals(staffHubLevel);
        boolean hasAssignedOpsScope = isAdmin
                || (isDispatcher && staffHubId != null)
                || (isAccountant && (isCentralAccountant || (isHubAccountant && staffHubId != null)));

        String opsLandingUrl;
        if (!hasAssignedOpsScope) {
            opsLandingUrl = "/";
        } else if (isAdmin) {
            opsLandingUrl = "/ops/dashboard";
        } else if (isAccountant) {
            opsLandingUrl = "/ops/finance";
        } else if (isRegionalDispatcher) {
            opsLandingUrl = "/ops/hubs";
        } else if (isLocalDispatcher) {
            opsLandingUrl = "/ops/fleet";
        } else {
            opsLandingUrl = "/";
        }

        String dashboardHeading;
        String dashboardSubtitle;
        if (isAdmin) {
            dashboardHeading = "Trung tâm điều hành Quản trị";
            dashboardSubtitle = "Giám sát vận hành toàn trình, hiệu suất khu vực, dòng tiền COD và các vấn đề cần xử lý tức thời.";
        } else if (isHubAccountant) {
            dashboardHeading = "Trung tâm Thu ngân & COD tại Hub";
            dashboardSubtitle = "Kiểm đếm tiền mặt, xác nhận phiếu bàn giao Shipper và đối chiếu sổ cái COD trong phạm vi Hub phụ trách.";
        } else if (isAccountant) {
            dashboardHeading = "Trung tâm Tài chính & Đối soát COD";
            dashboardSubtitle = "Giám sát bàn giao tiền mặt toàn hệ thống, chênh lệch COD và quản lý đối soát thanh toán Shop.";
        } else if (isRegionalDispatcher) {
            dashboardHeading = "Trung tâm điều phối Hub vùng";
            dashboardSubtitle = "Giám sát luân chuyển liên vùng, nhận/đóng bao Linehaul và theo dõi bưu cục trực thuộc.";
        } else if (isDispatcher) {
            dashboardHeading = "Trung tâm điều phối bưu cục";
            dashboardSubtitle = "Theo dõi sản lượng vận đơn tại bưu cục, điều phối lấy/giao VRPTW và trung chuyển Linehaul.";
        } else {
            dashboardHeading = "Trung tâm điều hành";
            dashboardSubtitle = "Tổng quan vận hành và theo dõi chỉ số hệ thống Logistic Express.";
        }

        model.addAttribute("currentRoles", roles);
        model.addAttribute("isAdminRole", isAdmin);
        model.addAttribute("isDispatcherRole", isDispatcher);
        model.addAttribute("isAccountantRole", isAccountant);
        model.addAttribute("financeScope", financeScope);
        model.addAttribute("isHubAccountant", isHubAccountant);
        model.addAttribute("isCentralAccountant", isCentralAccountant);
        model.addAttribute("isHubScopedDispatcher", isHubScopedDispatcher);
        model.addAttribute("isRegionalDispatcher", isRegionalDispatcher);
        model.addAttribute("isLocalDispatcher", isLocalDispatcher);
        model.addAttribute("hasAssignedOpsScope", hasAssignedOpsScope);
        model.addAttribute("hasStaffHub", staffHubId != null);
        model.addAttribute("staffHubId", staffHubId != null ? staffHubId.toString() : "");
        model.addAttribute("staffHubCode", staffHubCode);
        model.addAttribute("staffHubName", staffHubName);
        model.addAttribute("staffHubLabel", staffHubLabel);
        model.addAttribute("staffHubLevel", staffHubLevel);
        model.addAttribute("opsLandingUrl", opsLandingUrl);
        model.addAttribute("dashboardHeading", dashboardHeading);
        model.addAttribute("dashboardPageTitle", "UTE EXPRESS — " + dashboardHeading);
        model.addAttribute("dashboardSubtitle", dashboardSubtitle);
        return viewName;
    }

    private String formatVnTime(Instant instant) {
        return instant != null ? VN_DATE_TIME.format(instant) : "—";
    }

    private BigDecimal safeAmount(BigDecimal value) {
        return value != null ? value : BigDecimal.ZERO;
    }

    private String formatVnd(BigDecimal amount) {
        DecimalFormatSymbols symbols = new DecimalFormatSymbols(Locale.forLanguageTag("vi-VN"));
        symbols.setGroupingSeparator('.');
        DecimalFormat df = new DecimalFormat("#,##0", symbols);
        return df.format(safeAmount(amount)) + " đ";
    }

    private String formatAddress(AddressResponse addr) {
        if (addr == null) {
            return "—";
        }
        List<String> parts = new ArrayList<>();
        if (addr.streetDetail() != null && !addr.streetDetail().isBlank()) parts.add(addr.streetDetail().trim());
        if (addr.wardName() != null && !addr.wardName().isBlank()) parts.add(addr.wardName().trim());
        if (addr.provinceName() != null && !addr.provinceName().isBlank()) parts.add(addr.provinceName().trim());
        if (!parts.isEmpty()) {
            return String.join(", ", parts);
        }
        return addr.rawText() != null && !addr.rawText().isBlank() ? addr.rawText() : "—";
    }
}

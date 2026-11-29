package com.ryan.logisticexpress.publicweb;

import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.auth.service.AuthService;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.shipment.dto.ShipmentDetailResponse;
import com.ryan.logisticexpress.shipment.dto.ShipmentResponse;
import com.ryan.logisticexpress.shipment.dto.TrackingEventResponse;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import com.ryan.logisticexpress.shipment.exceptions.ShipmentNotFoundException;
import com.ryan.logisticexpress.shipment.service.ShipmentService;
import com.ryan.logisticexpress.user.enums.Role;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.ResponseBody;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

@Controller
@RequiredArgsConstructor
public class PublicPageController {

    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter VN_DATE_TIME = DateTimeFormatter.ofPattern("dd/MM/yyyy · HH:mm")
            .withZone(VN_ZONE);

    private final ShipmentService shipmentService;
    private final AuthService authService;

    @GetMapping("/track")
    public String trackPage(Authentication authentication, Model model) {
        populateHeaderAuth(authentication, model);
        model.addAttribute("initialCode", "");
        model.addAttribute("activePublicNav", "track");
        return "public/track";
    }

    @GetMapping("/track/quote")
    public String quotePage(Authentication authentication, Model model) {
        populateHeaderAuth(authentication, model);
        model.addAttribute("activePublicNav", "quote");
        return "public/quote";
    }

    @GetMapping("/track/{trackingCode}")
    public String trackWithCode(@PathVariable String trackingCode, Authentication authentication, Model model) {
        populateHeaderAuth(authentication, model);
        String cleanCode = StringUtils.hasText(trackingCode) ? trackingCode.trim().toUpperCase() : "";
        model.addAttribute("initialCode", cleanCode);
        model.addAttribute("activePublicNav", "track");
        return "public/track";
    }

    @GetMapping("/api/public/track/{trackingCode}")
    @ResponseBody
    public ResponseEntity<?> lookupPublicTracking(@PathVariable String trackingCode) {
        String cleanCode = StringUtils.hasText(trackingCode) ? trackingCode.trim().toUpperCase() : "";
        if (!StringUtils.hasText(cleanCode)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "code", "INVALID_TRACKING_CODE",
                    "message", "Vui lòng nhập mã vận đơn hợp lệ."
            ));
        }

        try {
            ShipmentDetailResponse detail = shipmentService.getShipmentDetail(cleanCode, null, true);
            ShipmentResponse s = detail.shipment();

            List<TrackingEventResponse> eventsDesc = new ArrayList<>(detail.events());
            Collections.reverse(eventsDesc);

            List<PublicTrackingEvent> publicEvents = eventsDesc.stream()
                    .map(ev -> new PublicTrackingEvent(
                            ev.status() != null ? ev.status().name() : "",
                            ev.hubName(),
                            ev.note(),
                            ev.occurredAt() != null ? VN_DATE_TIME.format(ev.occurredAt()) : "—",
                            ev.occurredAt()
                    ))
                    .toList();

            PublicTrackingPayload payload = new PublicTrackingPayload(
                    s.trackingCode(),
                    s.serviceTypeCode(),
                    s.serviceTypeName(),
                    s.currentStatus() != null ? s.currentStatus().name() : "",
                    resolveStepIndex(s.currentStatus()),
                    formatRouteSummary(s.pickupAddress(), s.deliveryAddress()),
                    formatProvinceWard(s.pickupAddress()),
                    formatProvinceWard(s.deliveryAddress()),
                    maskName(s.receiverName()),
                    maskPhone(s.receiverPhone()),
                    s.chargeableWeightGram() != null ? s.chargeableWeightGram() : s.actualWeightGram(),
                    s.codAmount() != null ? s.codAmount() : BigDecimal.ZERO,
                    s.amountToCollect() != null ? s.amountToCollect() : BigDecimal.ZERO,
                    s.createdAt() != null ? VN_DATE_TIME.format(s.createdAt()) : "—",
                    s.deliveredAt() != null ? VN_DATE_TIME.format(s.deliveredAt()) : null,
                    publicEvents
            );
            return ResponseEntity.ok(payload);
        } catch (ShipmentNotFoundException ex) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "code", "SHIPMENT_NOT_FOUND",
                    "message", "Không tìm thấy vận đơn với mã " + cleanCode
            ));
        }
    }

    private void populateHeaderAuth(Authentication authentication, Model model) {
        boolean authenticated = authentication != null
                && authentication.isAuthenticated()
                && authentication.getPrincipal() instanceof CustomUserDetails;
        model.addAttribute("isAuthenticated", authenticated);
        if (authenticated) {
            model.addAttribute("currentUsername", authentication.getName());
            Set<Role> roles = authentication.getAuthorities().stream()
                    .map(GrantedAuthority::getAuthority)
                    .map(auth -> {
                        try {
                            return Role.valueOf(auth);
                        } catch (IllegalArgumentException ex) {
                            return null;
                        }
                    })
                    .filter(role -> role != null)
                    .collect(Collectors.toSet());
            model.addAttribute("dashboardUrl", authService.determineRedirectUrl(roles));
        }
    }

    private int resolveStepIndex(ShipmentStatus status) {
        if (status == null) {
            return 1;
        }
        return switch (status) {
            case CREATED, PICKUP_ASSIGNED -> 1;
            case PICKED_UP -> 2;
            case AT_ORIGIN_HUB, IN_LINEHAUL, AT_DEST_HUB -> 3;
            case OUT_FOR_DELIVERY, DELIVERED -> 4;
            default -> 3;
        };
    }

    private String formatRouteSummary(AddressResponse pickup, AddressResponse delivery) {
        String from = pickup != null && StringUtils.hasText(pickup.provinceName()) ? pickup.provinceName() : "—";
        String to = delivery != null && StringUtils.hasText(delivery.provinceName()) ? delivery.provinceName() : "—";
        if (from.equals(to) && !"—".equals(from)) {
            return "Nội tỉnh · " + from;
        }
        return from + " → " + to;
    }

    private String formatProvinceWard(AddressResponse addr) {
        if (addr == null) {
            return "—";
        }
        List<String> parts = new ArrayList<>();
        if (StringUtils.hasText(addr.wardName())) {
            parts.add(addr.wardName());
        }
        if (StringUtils.hasText(addr.provinceName())) {
            parts.add(addr.provinceName());
        }
        return parts.isEmpty() ? "—" : String.join(", ", parts);
    }

    // Mask PII according to personal data protection policy
    private String maskName(String name) {
        if (!StringUtils.hasText(name)) {
            return "—";
        }
        String[] words = name.trim().split("\\s+");
        List<String> masked = new ArrayList<>(words.length);
        for (String w : words) {
            if (w.length() <= 1) {
                masked.add(w + "*");
            } else {
                masked.add(w.charAt(0) + "***");
            }
        }
        return String.join(" ", masked);
    }

    private String maskPhone(String phone) {
        if (!StringUtils.hasText(phone)) {
            return "—";
        }
        String digits = phone.replaceAll("\\s+", "");
        if (digits.length() <= 5) {
            return "***";
        }
        return digits.substring(0, 2) + "** *** " + digits.substring(digits.length() - 3);
    }

    public record PublicTrackingPayload(
            String trackingCode,
            String serviceTypeCode,
            String serviceTypeName,
            String currentStatus,
            int stepIndex,
            String routeSummary,
            String originArea,
            String destArea,
            String maskedReceiverName,
            String maskedReceiverPhone,
            Integer weightGram,
            BigDecimal codAmount,
            BigDecimal amountToCollect,
            String createdAtFormatted,
            String deliveredAtFormatted,
            List<PublicTrackingEvent> events
    ) {}

    public record PublicTrackingEvent(
            String status,
            String location,
            String note,
            String occurredAtFormatted,
            Instant occurredAt
    ) {}
}

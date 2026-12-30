package com.ryan.logisticexpress.shop;

import com.ryan.logisticexpress.config.ShipmentLimitsProperties;
import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.user.dto.UserProfileResponse;
import com.ryan.logisticexpress.user.service.UserService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;

import java.util.UUID;

@Controller
@RequestMapping("/shop")
@RequiredArgsConstructor
@Slf4j
public class ShopPageController {

    private static final ShipmentLimitsProperties DEFAULT_LIMITS = new ShipmentLimitsProperties();

    private final UserService userService;

    @Autowired(required = false)
    private ShipmentLimitsProperties shipmentLimitsProperties;

    private ShipmentLimitsProperties limits() {
        return shipmentLimitsProperties != null ? shipmentLimitsProperties : DEFAULT_LIMITS;
    }

    @GetMapping({"", "/", "/dashboard"})
    public String dashboard(Authentication auth, Model model) {
        return renderShopPage("dashboard", "shop/dashboard", auth, model);
    }

    @GetMapping("/shipments")
    public String shipments(
            @RequestParam(required = false) String tab,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String trackingCode,
            @RequestParam(required = false) String open,
            Authentication auth,
            Model model
    ) {
        model.addAttribute("initialTab", tab != null ? tab.trim() : "");
        model.addAttribute("initialStatus", status != null ? status.trim().toUpperCase() : "");
        model.addAttribute("initialTrackingCode", trackingCode != null ? trackingCode.trim() : "");
        model.addAttribute("initialOpenTrackingCode", open != null ? open.trim().toUpperCase() : "");
        return renderShopPage("shipments", "shop/shipments", auth, model);
    }

    @GetMapping("/shipments/new")
    public String createShipment(Authentication auth, Model model) {
        model.addAttribute("shipmentLimits", limits());
        return renderShopPage("create", "shop/create-shipment", auth, model);
    }

    @GetMapping("/shipments/{trackingCode}")
    public String shipmentDetail(@PathVariable String trackingCode, Authentication auth, Model model) {
        String cleanCode = trackingCode != null ? trackingCode.trim().toUpperCase() : "";
        model.addAttribute("initialTab", "");
        model.addAttribute("initialStatus", "");
        model.addAttribute("initialTrackingCode", "");
        model.addAttribute("initialOpenTrackingCode", cleanCode);
        return renderShopPage("shipments", "shop/shipments", auth, model);
    }

    @GetMapping("/quote")
    public String quote(Authentication auth, Model model) {
        model.addAttribute("shipmentLimits", limits());
        return renderShopPage("quote", "shop/quote", auth, model);
    }

    @GetMapping("/cod")
    public String cod(
            @RequestParam(required = false) String tab,
            Authentication auth,
            Model model
    ) {
        model.addAttribute("initialCodTab", tab != null ? tab.trim() : "settlements");
        return renderShopPage("cod", "shop/cod", auth, model);
    }

    @GetMapping("/cod/{batchId}")
    public String codDetail(@PathVariable String batchId, Authentication auth, Model model) {
        model.addAttribute("batchId", batchId != null ? batchId.trim() : "");
        return renderShopPage("cod", "shop/cod-detail", auth, model);
    }

    @GetMapping("/profile")
    public String profile(Authentication auth, Model model) {
        return renderShopPage("profile", "shop/profile", auth, model);
    }

    private String renderShopPage(String activeNav, String viewName, Authentication auth, Model model) {
        String username = auth != null ? auth.getName() : "shop";
        String displayName = username;
        String phone = "";

        if (auth != null && auth.getPrincipal() instanceof CustomUserDetails userDetails) {
            UUID userId = userDetails.getId();
            if (userId != null) {
                try {
                    UserProfileResponse profile = userService.getMyProfile(userId);
                    if (profile != null) {
                        if (profile.shopProfile() != null && StringUtils.hasText(profile.shopProfile().shopName())) {
                            displayName = profile.shopProfile().shopName();
                        } else if (StringUtils.hasText(profile.fullName())) {
                            displayName = profile.fullName();
                        }
                        if (StringUtils.hasText(profile.phone())) {
                            phone = profile.phone();
                        }
                    }
                } catch (Exception ex) {
                    log.debug("Fallback shop sidebar identity for user {}: {}", username, ex.getMessage());
                }
            }
        }

        model.addAttribute("isAuthenticated", auth != null && auth.isAuthenticated());
        model.addAttribute("currentUsername", username);
        model.addAttribute("shopDisplayName", displayName);
        model.addAttribute("shopPhone", phone);
        model.addAttribute("shopInitials", computeInitials(displayName));
        model.addAttribute("activeNav", activeNav);
        return viewName;
    }

    private static String computeInitials(String name) {
        if (!StringUtils.hasText(name)) {
            return "SH";
        }
        String[] parts = name.trim().split("\\s+");
        if (parts.length == 1) {
            String single = parts[0].replaceAll("[^\\p{L}\\p{N}]", "");
            return single.length() >= 2
                    ? single.substring(0, 2).toUpperCase()
                    : (single.isEmpty() ? "SH" : single.toUpperCase());
        }
        char first = parts[0].charAt(0);
        char last = parts[parts.length - 1].charAt(0);
        return ("" + first + last).toUpperCase();
    }
}

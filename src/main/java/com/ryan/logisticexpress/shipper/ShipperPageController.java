package com.ryan.logisticexpress.shipper;

import com.ryan.logisticexpress.security.CustomUserDetails;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;

import java.util.UUID;

@Controller
@RequestMapping("/shipper")
public class ShipperPageController {

    @GetMapping({"", "/", "/tasks"})
    public String tasks(Authentication auth, Model model) {
        return renderShipperPage("tasks", "shipper/tasks", auth, model);
    }

    @GetMapping("/stops/{stopId}")
    public String stopDetail(@PathVariable UUID stopId, Authentication auth, Model model) {
        model.addAttribute("stopId", stopId.toString());
        return renderShipperPage("tasks", "shipper/stop-detail", auth, model);
    }

    @GetMapping("/cod")
    public String cod(Authentication auth, Model model) {
        return renderShipperPage("cod", "shipper/cod", auth, model);
    }

    @GetMapping("/profile")
    public String profile(Authentication auth, Model model) {
        return renderShipperPage("profile", "shipper/profile", auth, model);
    }

    private String renderShipperPage(String activeNav, String viewName, Authentication auth, Model model) {
        model.addAttribute("activeNav", activeNav);
        model.addAttribute("isAuthenticated", true);
        if (auth != null && auth.getPrincipal() instanceof CustomUserDetails user) {
            model.addAttribute("currentUsername", user.getUsername());
            model.addAttribute("currentEmail", user.getEmail());
        }
        return viewName;
    }
}

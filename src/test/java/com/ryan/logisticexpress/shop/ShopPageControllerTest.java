package com.ryan.logisticexpress.shop;

import com.ryan.logisticexpress.security.CustomUserDetails;
import com.ryan.logisticexpress.user.dto.ShopProfileResponse;
import com.ryan.logisticexpress.user.dto.UserProfileResponse;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.service.UserService;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.ui.Model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

class ShopPageControllerTest {

    private final UserService userService = Mockito.mock(UserService.class);
    private final ShopPageController controller = new ShopPageController(userService);

    private Authentication shopAuth(UUID userId) {
        CustomUserDetails details = new CustomUserDetails(
                userId,
                "shop",
                "shop@logisticexpress.vn",
                "",
                Status.ACTIVE,
                0,
                false,
                Set.of(new SimpleGrantedAuthority("ROLE_SHOP"))
        );
        return new UsernamePasswordAuthenticationToken(details, null, details.getAuthorities());
    }

    @Test
    void dashboard_populatesShopIdentityAndActiveNav() {
        UUID userId = UUID.randomUUID();
        ShopProfileResponse sp = new ShopProfileResponse(userId, "Minh Anh Fashion", null, null, null, null, BigDecimal.ZERO);
        UserProfileResponse profile = new UserProfileResponse(
                userId, "shop", "shop@logisticexpress.vn", Status.ACTIVE, Set.of(Role.ROLE_SHOP),
                "Nguyễn Minh Anh", "0909123456", null, sp, Instant.now(), Instant.now()
        );
        when(userService.getMyProfile(userId)).thenReturn(profile);

        Model model = new ExtendedModelMap();
        String view = controller.dashboard(shopAuth(userId), model);

        assertEquals("shop/dashboard", view);
        assertEquals("dashboard", model.getAttribute("activeNav"));
        assertEquals("Minh Anh Fashion", model.getAttribute("shopDisplayName"));
        assertEquals("0909123456", model.getAttribute("shopPhone"));
        assertEquals("MF", model.getAttribute("shopInitials"));
        assertEquals(Boolean.TRUE, model.getAttribute("isAuthenticated"));
    }

    @Test
    void allShopRoutes_returnExpectedTemplatesAndAttributes() {
        UUID userId = UUID.randomUUID();
        when(userService.getMyProfile(userId)).thenThrow(new RuntimeException("Fallback check"));
        Authentication auth = shopAuth(userId);

        Model mShip = new ExtendedModelMap();
        assertEquals("shop/shipments", controller.shipments("rescue", "on_hold_for_return", "LE26", "LE2611", auth, mShip));
        assertEquals("shipments", mShip.getAttribute("activeNav"));
        assertEquals("rescue", mShip.getAttribute("initialTab"));
        assertEquals("ON_HOLD_FOR_RETURN", mShip.getAttribute("initialStatus"));
        assertEquals("LE2611", mShip.getAttribute("initialOpenTrackingCode"));
        assertEquals("SH", mShip.getAttribute("shopInitials"));

        Model mDetail = new ExtendedModelMap();
        assertEquals("shop/shipments", controller.shipmentDetail("le261124abc", auth, mDetail));
        assertEquals("LE261124ABC", mDetail.getAttribute("initialOpenTrackingCode"));

        Model mCreate = new ExtendedModelMap();
        assertEquals("shop/create-shipment", controller.createShipment(auth, mCreate));
        assertEquals("create", mCreate.getAttribute("activeNav"));

        Model mQuote = new ExtendedModelMap();
        assertEquals("shop/quote", controller.quote(auth, mQuote));
        assertEquals("quote", mQuote.getAttribute("activeNav"));

        Model mCod = new ExtendedModelMap();
        assertEquals("shop/cod", controller.cod("ledger", auth, mCod));
        assertEquals("cod", mCod.getAttribute("activeNav"));
        assertEquals("ledger", mCod.getAttribute("initialCodTab"));

        Model mCodDetail = new ExtendedModelMap();
        assertEquals("shop/cod-detail", controller.codDetail("batch-1", auth, mCodDetail));
        assertEquals("batch-1", mCodDetail.getAttribute("batchId"));

        Model mProfile = new ExtendedModelMap();
        assertEquals("shop/profile", controller.profile(auth, mProfile));
        assertEquals("profile", mProfile.getAttribute("activeNav"));
    }
}

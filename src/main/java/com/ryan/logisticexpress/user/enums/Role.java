package com.ryan.logisticexpress.user.enums;

import java.util.EnumSet;
import java.util.Set;

public enum Role {
    ROLE_ADMIN,
    /** Legacy out-of-scope role retained only for V2 DB row compatibility. */
    ROLE_MANAGER,
    ROLE_DISPATCHER,
    /** Legacy out-of-scope role retained only for V2 DB row compatibility. */
    ROLE_HUB_STAFF,
    ROLE_SHIPPER,
    ROLE_ACCOUNTANT,
    /** Legacy out-of-scope role retained only for V2 DB row compatibility. */
    ROLE_CSKH,
    ROLE_SHOP;

    public static final Set<Role> OFFICIAL_ROLES = EnumSet.of(
            ROLE_ADMIN,
            ROLE_DISPATCHER,
            ROLE_ACCOUNTANT,
            ROLE_SHIPPER,
            ROLE_SHOP
    );

    public boolean isOfficial() {
        return OFFICIAL_ROLES.contains(this);
    }
}

package com.ryan.logisticexpress.user.dto;

import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.enums.FinanceScope;

import java.util.UUID;

public record StaffProfileResponse(
        UUID userId,
        UUID hubId,
        String employeeCode,
        String vehiclePlate,
        Integer maxCapacityGram,
        Integer maxOrdersPerShift,
        FinanceScope financeScope
) {
    public static StaffProfileResponse from(StaffProfile entity) {
        return from(entity, true);
    }

    public static StaffProfileResponse from(StaffProfile entity, boolean includeVehicleSpecs) {
        if (entity == null) {
            return null;
        }
        return new StaffProfileResponse(
                entity.getUserId(),
                entity.getHubId(),
                entity.getEmployeeCode(),
                includeVehicleSpecs ? entity.getVehiclePlate() : null,
                includeVehicleSpecs ? entity.getMaxCapacityGram() : null,
                includeVehicleSpecs ? entity.getMaxOrdersPerShift() : null,
                entity.getFinanceScope()
        );
    }
}

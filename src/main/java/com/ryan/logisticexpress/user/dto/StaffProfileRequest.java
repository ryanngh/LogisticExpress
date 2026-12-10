package com.ryan.logisticexpress.user.dto;

import com.ryan.logisticexpress.user.enums.FinanceScope;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.UUID;

public record StaffProfileRequest(
        UUID hubId,

        @NotBlank(message = "Employee code cannot be blank")
        @Size(max = 20, message = "Employee code must not exceed 20 characters")
        String employeeCode,

        @Size(max = 20, message = "Vehicle plate must not exceed 20 characters")
        String vehiclePlate,

        @Min(value = 1, message = "Max capacity gram must be positive")
        Integer maxCapacityGram,

        @Min(value = 1, message = "Max orders per shift must be positive")
        Integer maxOrdersPerShift,

        FinanceScope financeScope
) {
    public StaffProfileRequest(
            UUID hubId,
            String employeeCode,
            String vehiclePlate,
            Integer maxCapacityGram,
            Integer maxOrdersPerShift
    ) {
        this(hubId, employeeCode, vehiclePlate, maxCapacityGram, maxOrdersPerShift, null);
    }
}

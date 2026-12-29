package com.ryan.logisticexpress.user.dto;

import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;

import java.util.UUID;

public record StaffDirectoryResponse(
        UUID id,
        String username,
        String fullName,
        UUID hubId,
        Status status,
        StaffProfileResponse staffProfile
) {
    public static StaffDirectoryResponse from(User user) {
        String fullName = user.getProfile() != null ? user.getProfile().getFullName() : null;
        UUID hubId = user.getStaffProfile() != null ? user.getStaffProfile().getHubId() : null;
        return new StaffDirectoryResponse(
                user.getId(),
                user.getUsername(),
                fullName,
                hubId,
                user.getStatus(),
                StaffProfileResponse.from(user.getStaffProfile(), user.hasRole(Role.ROLE_SHIPPER))
        );
    }
}

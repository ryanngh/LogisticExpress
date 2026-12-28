package com.ryan.logisticexpress.user.dto;

import com.ryan.logisticexpress.user.entity.User;

import java.util.UUID;

public record StaffDirectoryResponse(
        UUID id,
        String username,
        String fullName,
        UUID hubId
) {
    public static StaffDirectoryResponse from(User user) {
        String fullName = user.getProfile() != null ? user.getProfile().getFullName() : null;
        UUID hubId = user.getStaffProfile() != null ? user.getStaffProfile().getHubId() : null;
        return new StaffDirectoryResponse(user.getId(), user.getUsername(), fullName, hubId);
    }
}

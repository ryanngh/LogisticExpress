package com.ryan.logisticexpress.user.repository;

import com.ryan.logisticexpress.user.entity.ShopProfile;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

public interface ShopProfileRepository extends JpaRepository<ShopProfile, UUID> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT sp FROM ShopProfile sp WHERE sp.userId = :userId")
    Optional<ShopProfile> findByUserIdForUpdate(@Param("userId") UUID userId);
}

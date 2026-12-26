package com.ryan.logisticexpress.cod.repository;

import com.ryan.logisticexpress.cod.entity.ShiftHandover;
import com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus;
import com.ryan.logisticexpress.cod.enums.ShortageRecoveryStatus;
import com.ryan.logisticexpress.user.entity.User;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface ShiftHandoverRepository
        extends JpaRepository<ShiftHandover, UUID>, JpaSpecificationExecutor<ShiftHandover> {

    boolean existsByShipperIdAndStatus(UUID shipperId, ShiftHandoverStatus status);

    Optional<ShiftHandover> findByShipperIdAndStatus(UUID shipperId, ShiftHandoverStatus status);

    @EntityGraph(attributePaths = {"shipper", "shipper.profile", "hub", "receivedByStaff", "receivedByStaff.profile"})
    Optional<ShiftHandover> findWithDetailsById(UUID id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT sh FROM ShiftHandover sh WHERE sh.id = :id")
    Optional<ShiftHandover> findForUpdateById(@Param("id") UUID id);

    @Query("""
            SELECT COALESCE(SUM(
                CASE WHEN (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) > 0
                     THEN (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount)
                     ELSE 0 END
            ), 0)
            FROM ShiftHandover sh
            WHERE sh.shipper.id = :shipperId
              AND sh.status = 'DISCREPANCY'
            """)
    BigDecimal sumOutstandingShortageByShipperId(@Param("shipperId") UUID shipperId);

    @Query("""
            SELECT COALESCE(SUM(
                CASE WHEN (sh.totalCodRemitted - sh.totalCodExpected) > 0
                     THEN (sh.totalCodRemitted - sh.totalCodExpected)
                     ELSE 0 END
            ), 0)
            FROM ShiftHandover sh
            WHERE sh.shipper.id = :shipperId
              AND sh.status = 'DISCREPANCY'
            """)
    BigDecimal sumOverageByShipperId(@Param("shipperId") UUID shipperId);

    @Override
    @EntityGraph(attributePaths = {"shipper", "shipper.profile", "hub", "receivedByStaff", "receivedByStaff.profile"})
    Page<ShiftHandover> findAll(Specification<ShiftHandover> spec, Pageable pageable);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE ShiftHandover sh
            SET sh.status = :targetStatus,
                sh.totalCodRemitted = :totalCodRemitted,
                sh.totalFailedParcelsReturned = :totalFailedParcelsReturned,
                sh.receivedByStaff = :receivedByStaff,
                sh.confirmedAt = :confirmedAt,
                sh.discrepancyReason = :discrepancyReason,
                sh.recoveryStatus = :recoveryStatus,
                sh.version = sh.version + 1
            WHERE sh.id = :id
              AND sh.status = :openStatus
              AND sh.version = :expectedVersion
            """)
    int confirmOpenHandover(
            @Param("id") UUID id,
            @Param("openStatus") ShiftHandoverStatus openStatus,
            @Param("targetStatus") ShiftHandoverStatus targetStatus,
            @Param("expectedVersion") Long expectedVersion,
            @Param("totalCodRemitted") BigDecimal totalCodRemitted,
            @Param("totalFailedParcelsReturned") Integer totalFailedParcelsReturned,
            @Param("receivedByStaff") User receivedByStaff,
            @Param("confirmedAt") Instant confirmedAt,
            @Param("discrepancyReason") String discrepancyReason,
            @Param("recoveryStatus") ShortageRecoveryStatus recoveryStatus
    );
}

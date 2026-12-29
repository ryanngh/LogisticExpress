package com.ryan.logisticexpress.address.repository;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.UUID;

public interface AddressRepository extends JpaRepository<Address, UUID> {
    Page<Address> findByNormalizationStatusOrderByCreatedAtDesc(NormalizationStatus status, Pageable pageable);

    long countByNormalizationStatus(NormalizationStatus status);

    @Query("""
            SELECT a FROM Address a
            JOIN FETCH a.ward w
            JOIN FETCH a.province p
            WHERE a.streetDetail IS NOT NULL AND TRIM(a.streetDetail) <> ''
              AND (
                a.lat IS NULL OR a.lng IS NULL
                OR (w.centerLat IS NOT NULL AND w.centerLng IS NOT NULL
                    AND ABS(a.lat - w.centerLat) < 0.00001
                    AND ABS(a.lng - w.centerLng) < 0.00001)
              )
            ORDER BY a.updatedAt DESC
            """)
    List<Address> findStaleOrMissingCoordinates(Pageable pageable);
}

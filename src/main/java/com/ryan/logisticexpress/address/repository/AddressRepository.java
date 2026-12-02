package com.ryan.logisticexpress.address.repository;

import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.enums.NormalizationStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.UUID;

public interface AddressRepository extends JpaRepository<Address, UUID> {
    Page<Address> findByNormalizationStatusOrderByCreatedAtDesc(NormalizationStatus status, Pageable pageable);

    long countByNormalizationStatus(NormalizationStatus status);
}

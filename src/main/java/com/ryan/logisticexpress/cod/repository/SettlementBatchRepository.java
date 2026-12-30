package com.ryan.logisticexpress.cod.repository;

import com.ryan.logisticexpress.cod.entity.SettlementBatch;
import com.ryan.logisticexpress.cod.enums.SettlementStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface SettlementBatchRepository
        extends JpaRepository<SettlementBatch, UUID>, JpaSpecificationExecutor<SettlementBatch> {

    boolean existsByCode(String code);

    Optional<SettlementBatch> findByShopIdAndStatusIn(UUID shopId, Collection<SettlementStatus> statuses);

    @EntityGraph(attributePaths = {"shop"})
    List<SettlementBatch> findByStatusIn(Collection<SettlementStatus> statuses);

    @EntityGraph(attributePaths = {"shop", "createdBy", "confirmedBy", "paidBy"})
    Optional<SettlementBatch> findWithDetailsById(UUID id);

    @Override
    @EntityGraph(attributePaths = {"shop", "createdBy", "confirmedBy", "paidBy"})
    Page<SettlementBatch> findAll(Specification<SettlementBatch> spec, Pageable pageable);
}

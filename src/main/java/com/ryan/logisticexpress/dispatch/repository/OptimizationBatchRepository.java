package com.ryan.logisticexpress.dispatch.repository;

import com.ryan.logisticexpress.dispatch.entity.OptimizationBatch;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@Repository
public interface OptimizationBatchRepository extends JpaRepository<OptimizationBatch, UUID> {

    List<OptimizationBatch> findByHubIdAndRouteDateOrderByCreatedAtDesc(UUID hubId, LocalDate routeDate);

    List<OptimizationBatch> findTop10ByHubIdOrderByCreatedAtDesc(UUID hubId);
}

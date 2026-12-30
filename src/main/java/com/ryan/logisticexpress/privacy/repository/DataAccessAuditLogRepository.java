package com.ryan.logisticexpress.privacy.repository;

import com.ryan.logisticexpress.privacy.entity.DataAccessAuditLog;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface DataAccessAuditLogRepository extends JpaRepository<DataAccessAuditLog, UUID> {

    Page<DataAccessAuditLog> findByShipmentIdOrderByAccessedAtDesc(UUID shipmentId, Pageable pageable);

    Page<DataAccessAuditLog> findByActorUserIdOrderByAccessedAtDesc(UUID actorUserId, Pageable pageable);

    Page<DataAccessAuditLog> findByShipmentIdAndActorUserIdOrderByAccessedAtDesc(
            UUID shipmentId,
            UUID actorUserId,
            Pageable pageable
    );

    Page<DataAccessAuditLog> findAllByOrderByAccessedAtDesc(Pageable pageable);

    List<DataAccessAuditLog> findByShipmentIdAndActorUserId(UUID shipmentId, UUID actorUserId);
}

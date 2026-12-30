package com.ryan.logisticexpress.shipment.repository;

import com.ryan.logisticexpress.shipment.entity.TrackingEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface TrackingEventRepository extends JpaRepository<TrackingEvent, UUID> {

    @Query("SELECT e FROM TrackingEvent e WHERE e.shipment.id = :shipmentId ORDER BY e.occurredAt ASC, e.eventSeq ASC")
    List<TrackingEvent> findByShipmentIdOrderByOccurredAtAsc(@Param("shipmentId") UUID shipmentId);

    @Query("SELECT e FROM TrackingEvent e WHERE e.shipment.trackingCode = :trackingCode ORDER BY e.occurredAt ASC, e.eventSeq ASC")
    List<TrackingEvent> findByShipment_TrackingCodeOrderByOccurredAtAsc(@Param("trackingCode") String trackingCode);
}

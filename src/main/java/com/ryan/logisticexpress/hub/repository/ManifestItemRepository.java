package com.ryan.logisticexpress.hub.repository;

import com.ryan.logisticexpress.hub.entity.ManifestItem;
import com.ryan.logisticexpress.hub.enums.ManifestStatus;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Repository
public interface ManifestItemRepository extends JpaRepository<ManifestItem, UUID> {

    List<ManifestItem> findByManifestId(UUID manifestId);

    @EntityGraph(attributePaths = {"shipment", "manifest"})
    List<ManifestItem> findByManifestIdIn(Collection<UUID> manifestIds);

    Optional<ManifestItem> findByManifestIdAndShipmentId(UUID manifestId, UUID shipmentId);

    boolean existsByShipmentIdAndManifestStatusIn(UUID shipmentId, Collection<ManifestStatus> statuses);

    @Query("SELECT DISTINCT mi.shipment.id FROM ManifestItem mi " +
           "WHERE mi.shipment.id IN :shipmentIds AND mi.manifest.status IN :statuses")
    Set<UUID> findShipmentIdsInManifestStatuses(
            @Param("shipmentIds") Collection<UUID> shipmentIds,
            @Param("statuses") Collection<ManifestStatus> statuses
    );
}

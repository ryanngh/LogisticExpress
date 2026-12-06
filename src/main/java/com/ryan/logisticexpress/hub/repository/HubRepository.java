package com.ryan.logisticexpress.hub.repository;

import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface HubRepository extends JpaRepository<Hub, UUID> {
    Optional<Hub> findByCode(String code);
    boolean existsByCode(String code);
    List<Hub> findByLevelOrderByCodeAsc(HubLevel level);
    List<Hub> findAllByOrderByCodeAsc();
    List<Hub> findByIdInOrderByCodeAsc(Collection<UUID> ids);
    List<Hub> findByIdInAndLevelOrderByCodeAsc(Collection<UUID> ids, HubLevel level);
    List<Hub> findByParentHub_IdOrderByCodeAsc(UUID parentHubId);

    @Query("SELECT h.id FROM Hub h WHERE h.parentHub.id = :parentHubId")
    List<UUID> findIdsByParentHubId(@Param("parentHubId") UUID parentHubId);

    boolean existsByParentHub_Id(UUID parentHubId);
}

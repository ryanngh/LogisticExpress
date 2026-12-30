package com.ryan.logisticexpress.cod.repository;

import com.ryan.logisticexpress.cod.entity.ShiftHandoverRecovery;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface ShiftHandoverRecoveryRepository extends JpaRepository<ShiftHandoverRecovery, UUID> {

    @EntityGraph(attributePaths = {"receivedByStaff", "receivedByStaff.profile", "hub"})
    List<ShiftHandoverRecovery> findByShiftHandoverIdOrderByCreatedAtAsc(UUID shiftHandoverId);

    Optional<ShiftHandoverRecovery> findByShiftHandoverIdAndIdempotencyKey(UUID shiftHandoverId, String idempotencyKey);
}

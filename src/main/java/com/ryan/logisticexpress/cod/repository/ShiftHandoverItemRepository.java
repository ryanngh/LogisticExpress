package com.ryan.logisticexpress.cod.repository;

import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.entity.ShiftHandoverItem;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@Repository
public interface ShiftHandoverItemRepository extends JpaRepository<ShiftHandoverItem, UUID> {

    @Query("""
            SELECT c FROM ShiftHandoverItem shi
            JOIN shi.collectedTx c
            JOIN FETCH c.shipment
            JOIN FETCH c.shop
            JOIN FETCH c.shipper
            WHERE shi.shiftHandover.id = :handoverId
            ORDER BY shi.createdAt ASC
            """)
    List<CodTransaction> findCollectedTransactionsByHandoverId(@Param("handoverId") UUID handoverId);

    @Query("""
            SELECT c FROM ShiftHandoverItem shi
            JOIN shi.collectedTx c
            JOIN FETCH c.shipment
            JOIN FETCH c.shop
            JOIN FETCH c.shipper
            WHERE shi.shiftHandover.id = :handoverId
              AND NOT EXISTS (
                  SELECT 1 FROM CodTransaction r
                  WHERE r.shipment.id = c.shipment.id
                    AND r.txType = com.ryan.logisticexpress.cod.enums.CodTxType.REMITTED_TO_HUB
              )
            ORDER BY shi.createdAt ASC
            """)
    List<CodTransaction> findUnremittedCollectedTransactionsByHandoverId(@Param("handoverId") UUID handoverId);

    @Query("""
            SELECT COALESCE(SUM(c.amount), 0)
            FROM ShiftHandoverItem shi
            JOIN shi.shiftHandover sh
            JOIN shi.collectedTx c
            WHERE sh.shipper.id = :shipperId
              AND sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
              AND NOT EXISTS (
                  SELECT 1 FROM CodTransaction r
                  WHERE r.shipment.id = shi.shipment.id
                    AND r.txType = com.ryan.logisticexpress.cod.enums.CodTxType.REMITTED_TO_HUB
              )
            """)
    BigDecimal sumDeferredDiscrepancyExpectedByShipperId(@Param("shipperId") UUID shipperId);
}

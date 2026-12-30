package com.ryan.logisticexpress.cod.repository;

import com.ryan.logisticexpress.cod.entity.SettlementBatchItem;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.shipment.entity.Shipment;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@Repository
public interface SettlementBatchItemRepository extends JpaRepository<SettlementBatchItem, UUID> {

    @EntityGraph(attributePaths = {"shipment"})
    List<SettlementBatchItem> findBySettlementBatchIdOrderByCreatedAtAsc(UUID settlementBatchId);

    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM SettlementBatchItem i WHERE i.settlementBatch.id = :batchId")
    int deleteAllBySettlementBatchId(@Param("batchId") UUID batchId);

    @Query("""
            SELECT s FROM Shipment s
            WHERE s.shop.id = :shopId
              AND NOT EXISTS (
                  SELECT 1 FROM SettlementBatchItem i
                  WHERE i.shipment.id = s.id
              )
              AND (
                  (s.currentStatus = :deliveredStatus
                      AND (s.amountToCollect = :zero
                           OR EXISTS (
                               SELECT 1 FROM CodTransaction t
                               JOIN t.shiftHandover sh
                               WHERE t.shipment.id = s.id
                                 AND t.txType = :remittedType
                                 AND (
                                     sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.CONFIRMED
                                     OR (sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                                         AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) <= :zero)
                                 )
                           )))
                  OR s.currentStatus = :returnedStatus
              )
            ORDER BY s.createdAt ASC
            """)
    List<Shipment> findEligibleShipmentsForSettlement(
            @Param("shopId") UUID shopId,
            @Param("deliveredStatus") ShipmentStatus deliveredStatus,
            @Param("returnedStatus") ShipmentStatus returnedStatus,
            @Param("remittedType") CodTxType remittedType,
            @Param("zero") BigDecimal zero
    );

    @Query("""
            SELECT s FROM Shipment s
            JOIN FETCH s.shop sh
            LEFT JOIN FETCH sh.shopProfile
            WHERE NOT EXISTS (
                SELECT 1 FROM SettlementBatchItem i
                WHERE i.shipment.id = s.id
            )
            AND (
                (s.currentStatus = :deliveredStatus
                    AND (s.amountToCollect = :zero
                         OR EXISTS (
                             SELECT 1 FROM CodTransaction t
                             JOIN t.shiftHandover sh
                             WHERE t.shipment.id = s.id
                               AND t.txType = :remittedType
                               AND (
                                   sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.CONFIRMED
                                   OR (sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                                       AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) <= :zero)
                               )
                         )))
                OR s.currentStatus = :returnedStatus
            )
            ORDER BY s.createdAt ASC
            """)
    List<Shipment> findAllEligibleShipmentsForSettlement(
            @Param("deliveredStatus") ShipmentStatus deliveredStatus,
            @Param("returnedStatus") ShipmentStatus returnedStatus,
            @Param("remittedType") CodTxType remittedType,
            @Param("zero") BigDecimal zero
    );

    @Query("""
            SELECT s FROM Shipment s
            WHERE s.shop.id = :shopId
              AND s.currentStatus <> :cancelledStatus
            ORDER BY s.createdAt ASC
            """)
    List<Shipment> findAllNonCancelledShipmentsByShopId(
            @Param("shopId") UUID shopId,
            @Param("cancelledStatus") ShipmentStatus cancelledStatus
    );

    @Query("SELECT i.shipment.id FROM SettlementBatchItem i WHERE i.settlementBatch.shop.id = :shopId")
    List<UUID> findAlreadyBatchedShipmentIdsByShopId(@Param("shopId") UUID shopId);

    @Query("""
            SELECT DISTINCT t.shipment.id FROM CodTransaction t
            WHERE t.shop.id = :shopId AND t.txType = :remittedType
            """)
    List<UUID> findRemittedShipmentIdsByShopId(
            @Param("shopId") UUID shopId,
            @Param("remittedType") CodTxType remittedType
    );

    @Query("""
            SELECT DISTINCT t.shipment.id FROM CodTransaction t
            JOIN t.shiftHandover sh
            WHERE t.shop.id = :shopId
              AND t.txType = :remittedType
              AND (
                  sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.CONFIRMED
                  OR (sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                      AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) <= :zero)
              )
            """)
    List<UUID> findFullyRemittedShipmentIdsByShopId(
            @Param("shopId") UUID shopId,
            @Param("remittedType") CodTxType remittedType,
            @Param("zero") BigDecimal zero
    );

    @Query("""
            SELECT DISTINCT s.id FROM Shipment s
            WHERE s.shop.id = :shopId
              AND (
                  EXISTS (
                      SELECT 1 FROM ShiftHandoverItem shi
                      JOIN shi.shiftHandover sh
                      WHERE shi.shipment.id = s.id
                        AND sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                        AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) > :zero
                  )
                  OR EXISTS (
                      SELECT 1 FROM CodTransaction t
                      JOIN t.shiftHandover sh
                      WHERE t.shipment.id = s.id
                        AND t.txType = :remittedType
                        AND sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                        AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) > :zero
                  )
              )
            """)
    List<UUID> findShortageBlockedShipmentIdsByShopId(
            @Param("shopId") UUID shopId,
            @Param("remittedType") CodTxType remittedType,
            @Param("zero") BigDecimal zero
    );

    @Query("""
            SELECT s.trackingCode FROM SettlementBatchItem i
            JOIN i.shipment s
            WHERE i.settlementBatch.id = :batchId
              AND s.currentStatus = :deliveredStatus
              AND s.amountToCollect > :zero
              AND NOT EXISTS (
                  SELECT 1 FROM CodTransaction t
                  JOIN t.shiftHandover sh
                  WHERE t.shipment.id = s.id
                    AND t.txType = :remittedType
                    AND (
                        sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.CONFIRMED
                        OR (sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                            AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) <= :zero)
                    )
              )
            ORDER BY s.trackingCode ASC
            """)
    List<String> findUnresolvedShortageTrackingCodesInBatch(
            @Param("batchId") UUID batchId,
            @Param("deliveredStatus") ShipmentStatus deliveredStatus,
            @Param("remittedType") CodTxType remittedType,
            @Param("zero") BigDecimal zero
    );
}

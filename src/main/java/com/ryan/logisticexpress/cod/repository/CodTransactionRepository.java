package com.ryan.logisticexpress.cod.repository;

import com.ryan.logisticexpress.cod.entity.CodTransaction;
import com.ryan.logisticexpress.cod.enums.CodTxType;
import com.ryan.logisticexpress.shipment.enums.ShipmentStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@Repository
public interface CodTransactionRepository
        extends JpaRepository<CodTransaction, UUID>, JpaSpecificationExecutor<CodTransaction> {

    @Override
    @EntityGraph(attributePaths = {"shipment", "shop", "shipper", "shiftHandover", "settlementBatch", "actor"})
    Page<CodTransaction> findAll(Specification<CodTransaction> spec, Pageable pageable);

    @Query("""
            SELECT t FROM CodTransaction t
            JOIN FETCH t.shipment s
            JOIN FETCH t.shop
            JOIN FETCH t.shipper
            WHERE t.shipper.id = :shipperId
              AND t.txType = :collectedType
              AND s.currentStatus = :deliveredStatus
              AND NOT EXISTS (
                  SELECT 1 FROM CodTransaction r
                  WHERE r.shipment.id = s.id
                    AND r.txType = :remittedType
              )
            ORDER BY t.createdAt ASC
            """)
    List<CodTransaction> findUnremittedCollectedByShipperId(
            @Param("shipperId") UUID shipperId,
            @Param("collectedType") CodTxType collectedType,
            @Param("remittedType") CodTxType remittedType,
            @Param("deliveredStatus") ShipmentStatus deliveredStatus
    );

    @Query("""
            SELECT t FROM CodTransaction t
            JOIN FETCH t.shipment s
            JOIN FETCH t.shop
            JOIN FETCH t.shipper
            WHERE t.shipper.id = :shipperId
              AND t.txType = :collectedType
              AND s.currentStatus = :deliveredStatus
              AND NOT EXISTS (
                  SELECT 1 FROM CodTransaction r
                  WHERE r.shipment.id = s.id
                    AND r.txType = :remittedType
              )
              AND NOT EXISTS (
                  SELECT 1 FROM ShiftHandoverItem shi
                  WHERE shi.shipment.id = s.id
              )
            ORDER BY t.createdAt ASC
            """)
    List<CodTransaction> findUnboundCollectedByShipperId(
            @Param("shipperId") UUID shipperId,
            @Param("collectedType") CodTxType collectedType,
            @Param("remittedType") CodTxType remittedType,
            @Param("deliveredStatus") ShipmentStatus deliveredStatus
    );

    @Query("""
            SELECT COALESCE(SUM(t.amount - t.shippingFeeCollected), 0)
            FROM CodTransaction t
            LEFT JOIN t.shiftHandover sh
            WHERE t.shop.id = :shopId
              AND t.txType = :remittedType
              AND (
                  sh IS NULL
                  OR sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.CONFIRMED
                  OR (sh.status = com.ryan.logisticexpress.cod.enums.ShiftHandoverStatus.DISCREPANCY
                      AND (sh.totalCodExpected - sh.totalCodRemitted - sh.recoveredAmount) <= :zero)
                  OR EXISTS (
                      SELECT 1 FROM CodTransaction st
                      WHERE st.shipment.id = t.shipment.id
                        AND st.txType = :settledType
                  )
              )
            """)
    BigDecimal sumFullyRemittedGoodsCodByShopId(
            @Param("shopId") UUID shopId,
            @Param("remittedType") CodTxType remittedType,
            @Param("settledType") CodTxType settledType,
            @Param("zero") BigDecimal zero
    );

    @Query("""
            SELECT COALESCE(SUM(t.amount), 0)
            FROM CodTransaction t
            WHERE t.shipper.id = :shipperId
              AND t.txType = :txType
            """)
    BigDecimal sumAmountByShipperIdAndTxType(
            @Param("shipperId") UUID shipperId,
            @Param("txType") CodTxType txType
    );

    @Query("""
            SELECT COALESCE(SUM(t.amount - t.shippingFeeCollected), 0)
            FROM CodTransaction t
            WHERE t.shop.id = :shopId
              AND t.txType = :txType
            """)
    BigDecimal sumGoodsCodByShopIdAndTxType(
            @Param("shopId") UUID shopId,
            @Param("txType") CodTxType txType
    );

    @EntityGraph(attributePaths = {"shipment", "shop", "shipper", "shiftHandover", "settlementBatch", "actor"})
    List<CodTransaction> findByShiftHandoverIdOrderByCreatedAtAsc(UUID shiftHandoverId);

    List<CodTransaction> findByShipmentIdOrderByCreatedAtAsc(UUID shipmentId);
}

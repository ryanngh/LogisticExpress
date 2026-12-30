package com.ryan.logisticexpress.address.repository;

import com.ryan.logisticexpress.address.entity.Ward;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface WardRepository extends JpaRepository<Ward, String> {

    interface WardMatchProjection {
        String getCode();

        String getProvinceCode();

        String getName();

        Double getScore();
    }

    List<Ward> findByProvince_CodeOrderByCodeAsc(String provinceCode);

    @Query("SELECT w FROM Ward w JOIN FETCH w.province WHERE w.assignedHubId = :assignedHubId ORDER BY w.code ASC")
    List<Ward> findByAssignedHubIdOrderByCodeAsc(@Param("assignedHubId") UUID assignedHubId);

    @Query("SELECT w FROM Ward w JOIN FETCH w.province WHERE w.assignedHubId IN :assignedHubIds ORDER BY w.code ASC")
    List<Ward> findByAssignedHubIdInOrderByCodeAsc(@Param("assignedHubIds") Collection<UUID> assignedHubIds);

    @Query(value = """
            SELECT w.code AS code,
                   w.province_code AS provinceCode,
                   w.name AS name,
                   CAST(GREATEST(
                       similarity(immutable_unaccent(lower(w.name)), immutable_unaccent(:fullQuery)),
                       similarity(
                           immutable_unaccent(lower(regexp_replace(w.name, '^(phường|xã|thị trấn)\\s*', '', 'i'))),
                           immutable_unaccent(:coreQuery)
                       )
                   ) AS double precision) AS score
            FROM wards w
            WHERE (:provinceCode = '' OR w.province_code = :provinceCode)
              AND GREATEST(
                      similarity(immutable_unaccent(lower(w.name)), immutable_unaccent(:fullQuery)),
                      similarity(
                          immutable_unaccent(lower(regexp_replace(w.name, '^(phường|xã|thị trấn)\\s*', '', 'i'))),
                          immutable_unaccent(:coreQuery)
                      )
                  ) >= :minScore
            ORDER BY score DESC, w.code ASC
            LIMIT 10
            """, nativeQuery = true)
    List<WardMatchProjection> findBestMatches(
            @Param("provinceCode") String provinceCode,
            @Param("fullQuery") String fullQuery,
            @Param("coreQuery") String coreQuery,
            @Param("minScore") double minScore
    );
}

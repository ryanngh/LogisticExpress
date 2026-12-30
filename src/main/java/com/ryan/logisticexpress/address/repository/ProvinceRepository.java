package com.ryan.logisticexpress.address.repository;

import com.ryan.logisticexpress.address.entity.Province;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface ProvinceRepository extends JpaRepository<Province, String> {

    interface ProvinceMatchProjection {
        String getCode();

        String getName();

        Double getScore();
    }

    List<Province> findAllByOrderByCodeAsc();

    @Query(value = """
            SELECT p.code AS code,
                   p.name AS name,
                   CAST(GREATEST(
                       similarity(immutable_unaccent(lower(p.name)), immutable_unaccent(:fullQuery)),
                       similarity(
                           immutable_unaccent(lower(regexp_replace(p.name, '^(tp\\.?|thành phố|tỉnh)\\s*', '', 'i'))),
                           immutable_unaccent(:coreQuery)
                       )
                   ) AS double precision) AS score
            FROM provinces p
            WHERE GREATEST(
                      similarity(immutable_unaccent(lower(p.name)), immutable_unaccent(:fullQuery)),
                      similarity(
                          immutable_unaccent(lower(regexp_replace(p.name, '^(tp\\.?|thành phố|tỉnh)\\s*', '', 'i'))),
                          immutable_unaccent(:coreQuery)
                      )
                  ) >= :minScore
            ORDER BY score DESC, p.code ASC
            LIMIT 5
            """, nativeQuery = true)
    List<ProvinceMatchProjection> findBestMatches(
            @Param("fullQuery") String fullQuery,
            @Param("coreQuery") String coreQuery,
            @Param("minScore") double minScore
    );
}

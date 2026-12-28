package com.ryan.logisticexpress.address.repository;

import com.ryan.logisticexpress.address.entity.AdministrativeMapping;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

public interface AdministrativeMappingRepository extends JpaRepository<AdministrativeMapping, UUID> {

    interface MappingMatchProjection {
        UUID getId();

        String getLegacyProvinceName();

        String getLegacyDistrictName();

        String getLegacyWardName();

        String getNewProvinceCode();

        String getNewWardCode();

        Double getScore();
    }

    boolean existsByLegacyProvinceNameIgnoreCaseAndLegacyDistrictNameIgnoreCaseAndLegacyWardNameIgnoreCaseAndNewWard_Code(
            String legacyProvinceName,
            String legacyDistrictName,
            String legacyWardName,
            String newWardCode
    );

    @Query(value = """
            SELECT m FROM AdministrativeMapping m
            JOIN FETCH m.newProvince p
            JOIN FETCH m.newWard w
            WHERE (:provinceCode = '' OR p.code = :provinceCode)
              AND (:wardCode = '' OR w.code = :wardCode)
              AND (
                  :keyword = ''
                  OR LOWER(m.legacyProvinceName) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(m.legacyDistrictName) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(m.legacyWardName) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(COALESCE(m.aliasKeywords, '')) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(w.name) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
              )
            """,
            countQuery = """
            SELECT COUNT(m) FROM AdministrativeMapping m
            JOIN m.newProvince p
            JOIN m.newWard w
            WHERE (:provinceCode = '' OR p.code = :provinceCode)
              AND (:wardCode = '' OR w.code = :wardCode)
              AND (
                  :keyword = ''
                  OR LOWER(m.legacyProvinceName) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(m.legacyDistrictName) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(m.legacyWardName) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(COALESCE(m.aliasKeywords, '')) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
                  OR LOWER(w.name) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '\\'
              )
            """)
    Page<AdministrativeMapping> searchMappings(
            @Param("keyword") String keyword,
            @Param("provinceCode") String provinceCode,
            @Param("wardCode") String wardCode,
            Pageable pageable
    );

    @Query(value = """
            WITH scored AS (
                SELECT m.id,
                       m.legacy_province_name,
                       m.legacy_district_name,
                       m.legacy_ward_name,
                       m.new_province_code,
                       m.new_ward_code,
                       GREATEST(
                           CASE WHEN :wardQuery <> '' THEN
                               GREATEST(
                                   similarity(immutable_unaccent(lower(m.legacy_ward_name)), immutable_unaccent(:wardQuery)),
                                   similarity(
                                       immutable_unaccent(lower(regexp_replace(m.legacy_ward_name, '^(phường|xã|thị trấn)\\s*', '', 'i'))),
                                       immutable_unaccent(:wardCore)
                                   ),
                                   COALESCE((
                                       SELECT MAX(similarity(immutable_unaccent(lower(btrim(a))), immutable_unaccent(:wardQuery)))
                                       FROM unnest(string_to_array(COALESCE(m.alias_keywords, ''), ',')) a
                                       WHERE btrim(a) <> ''
                                   ), 0.0)
                               )
                           ELSE 0.0 END,
                           0.0
                       ) AS ward_sim,
                       CASE WHEN :districtQuery <> '' THEN
                           GREATEST(
                               similarity(immutable_unaccent(lower(m.legacy_district_name)), immutable_unaccent(:districtQuery)),
                               similarity(
                                   immutable_unaccent(lower(regexp_replace(m.legacy_district_name, '^(quận|huyện|thị xã|thành phố)\\s*', '', 'i'))),
                                   immutable_unaccent(:districtCore)
                               )
                           )
                       ELSE 0.0 END AS district_sim,
                       CASE WHEN :provinceQuery <> '' THEN
                           GREATEST(
                               similarity(immutable_unaccent(lower(m.legacy_province_name)), immutable_unaccent(:provinceQuery)),
                               similarity(
                                   immutable_unaccent(lower(regexp_replace(m.legacy_province_name, '^(tp\\.?|thành phố|tỉnh)\\s*', '', 'i'))),
                                   immutable_unaccent(:provinceCore)
                               )
                           )
                       ELSE 0.0 END AS province_sim,
                       similarity(
                           immutable_unaccent(
                               m.legacy_province_name || ' ' || m.legacy_district_name || ' ' || m.legacy_ward_name || ' ' ||
                               COALESCE(m.alias_keywords, '')
                           ),
                           immutable_unaccent(:fullText)
                       ) AS combined_sim
                FROM administrative_mappings m
            ),
            final_scored AS (
                SELECT id,
                       legacy_province_name,
                       legacy_district_name,
                       legacy_ward_name,
                       new_province_code,
                       new_ward_code,
                       CAST(
                           CASE
                               WHEN :wardQuery <> '' AND :districtQuery <> '' AND :provinceQuery <> ''
                                   THEN (0.55 * ward_sim + 0.25 * district_sim + 0.20 * province_sim)
                               WHEN :wardQuery <> '' AND :districtQuery <> ''
                                   THEN (0.65 * ward_sim + 0.35 * district_sim)
                               WHEN :wardQuery <> '' AND :provinceQuery <> ''
                                   THEN (0.70 * ward_sim + 0.30 * province_sim)
                               WHEN :wardQuery <> ''
                                   THEN GREATEST(ward_sim, combined_sim)
                               ELSE combined_sim
                           END AS double precision
                       ) AS score
                FROM scored
            )
            SELECT id,
                   legacy_province_name AS legacyProvinceName,
                   legacy_district_name AS legacyDistrictName,
                   legacy_ward_name AS legacyWardName,
                   new_province_code AS newProvinceCode,
                   new_ward_code AS newWardCode,
                   score
            FROM final_scored
            WHERE score >= :minScore
            ORDER BY score DESC, new_ward_code ASC
            LIMIT 10
            """, nativeQuery = true)
    List<MappingMatchProjection> findBestMatches(
            @Param("fullText") String fullText,
            @Param("provinceQuery") String provinceQuery,
            @Param("provinceCore") String provinceCore,
            @Param("districtQuery") String districtQuery,
            @Param("districtCore") String districtCore,
            @Param("wardQuery") String wardQuery,
            @Param("wardCore") String wardCore,
            @Param("minScore") double minScore
    );
}

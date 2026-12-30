package com.ryan.logisticexpress.address.entity;

import jakarta.persistence.*;
import lombok.*;

import java.util.UUID;

@Entity
@Table(name = "administrative_mappings")
@Getter
@Setter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
@Builder
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class AdministrativeMapping {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    @EqualsAndHashCode.Include
    private UUID id;

    @Column(name = "legacy_province_name", nullable = false, length = 100)
    private String legacyProvinceName;

    @Column(name = "legacy_district_name", nullable = false, length = 100)
    private String legacyDistrictName;

    @Column(name = "legacy_ward_name", nullable = false, length = 120)
    private String legacyWardName;

    @Column(name = "alias_keywords", columnDefinition = "TEXT")
    private String aliasKeywords;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "new_province_code", nullable = false)
    private Province newProvince;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "new_ward_code", nullable = false)
    private Ward newWard;
}

#!/usr/bin/env node
/**
 * Generates Flyway migration V9__seed_vietnam_administrative_data.sql containing:
 *  - 34 2-tier provinces (mapped to NORTH / CENTRAL / SOUTH)
 *  - 3,321 wards with interior GPS coordinates (center_lat, center_lng) computed from GeoJSON
 *  - Reconciliation of the 14 legacy demo ward codes to official GSO ward codes
 *  - ~10,599 legacy 3-tier -> 2-tier administrative_mappings
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_SQL_PATH = path.join(
    ROOT_DIR,
    'src',
    'main',
    'resources',
    'db',
    'migration',
    'V9__seed_vietnam_administrative_data.sql'
);

const URLS = {
    vnUnits: 'https://raw.githubusercontent.com/thanglequoc/vietnamese-provinces-database/master/json/full_json_generated_data_vn_units.json',
    wardsGeoJsonZip: 'https://raw.githubusercontent.com/thanglequoc/vietnamese-provinces-database/master/json/vn_provinces_wards_geojson.zip',
    splits: 'https://raw.githubusercontent.com/dvhcvn/20250701/main/mapping/splits.json',
    legacyDvhcvn: 'https://raw.githubusercontent.com/daohoangson/dvhcvn/master/data/dvhcvn.json'
};

const PROVINCE_REGION_MAP = new Map([
    // NORTH (15)
    ['01', 'NORTH'], ['04', 'NORTH'], ['08', 'NORTH'], ['11', 'NORTH'], ['12', 'NORTH'],
    ['14', 'NORTH'], ['15', 'NORTH'], ['19', 'NORTH'], ['20', 'NORTH'], ['22', 'NORTH'],
    ['24', 'NORTH'], ['25', 'NORTH'], ['31', 'NORTH'], ['33', 'NORTH'], ['37', 'NORTH'],
    // CENTRAL (11)
    ['38', 'CENTRAL'], ['40', 'CENTRAL'], ['42', 'CENTRAL'], ['44', 'CENTRAL'], ['46', 'CENTRAL'],
    ['48', 'CENTRAL'], ['51', 'CENTRAL'], ['52', 'CENTRAL'], ['56', 'CENTRAL'], ['66', 'CENTRAL'],
    ['68', 'CENTRAL'],
    // SOUTH (8)
    ['75', 'SOUTH'], ['79', 'SOUTH'], ['80', 'SOUTH'], ['82', 'SOUTH'], ['86', 'SOUTH'],
    ['91', 'SOUTH'], ['92', 'SOUTH'], ['96', 'SOUTH']
]);

const DEMO_WARD_RECONCILIATION = [
    ['01001', '00070'], // Phường Hoàn Kiếm
    ['01002', '00166'], // Phường Cầu Giấy
    ['01003', '00160'], // Phường Nghĩa Đô
    ['48001', '20242'], // Phường Hải Châu
    ['48002', '20263'], // Phường Sơn Trà
    ['68001', '24781'], // Phường Xuân Hương - Đà Lạt
    ['79001', '26740'], // Phường Sài Gòn
    ['79002', '26743'], // Phường Bến Thành
    ['79003', '26737'], // Phường Tân Định
    ['79004', '27139'], // Phường Xuân Hòa -> Phường Xuân Hoà
    ['79005', '26824'], // Phường Thủ Đức
    ['79006', '26809'], // Phường Hiệp Bình
    ['79007', '26800'], // Phường Linh Xuân
    ['92001', '31135']  // Phường Ninh Kiều
];

const FETCH_HEADERS = { 'User-Agent': 'LogisticExpress-SeedGenerator/1.0' };

async function fetchJson(url) {
    const res = await fetch(url, { headers: FETCH_HEADERS });
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return res.json();
}

async function downloadFile(url, destPath) {
    const res = await fetch(url, { headers: FETCH_HEADERS });
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} downloading ${url}`);
    }
    const arrayBuffer = await res.arrayBuffer();
    fs.writeFileSync(destPath, Buffer.from(arrayBuffer));
}

function extractZip(zipPath, destDir) {
    if (process.platform === 'win32') {
        try {
            execFileSync('tar', ['-xf', zipPath, '-C', destDir], { stdio: 'pipe' });
            return;
        } catch {
            execFileSync(
                'powershell.exe',
                ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`],
                { stdio: 'pipe' }
            );
            return;
        }
    }
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', destDir], { stdio: 'pipe' });
}

function walkWardGeoJsonFiles(dir, results = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkWardGeoJsonFiles(fullPath, results);
        } else if (
            entry.isFile() &&
            entry.name.endsWith('.geojson') &&
            path.basename(path.dirname(fullPath)).toLowerCase() === 'wards'
        ) {
            results.push(fullPath);
        }
    }
    return results;
}

// --- Geometry helpers (GeoJSON coordinates are [lng, lat]) ---

function signedRingArea(ring) {
    let area = 0;
    for (let i = 0, n = ring.length - 1; i < n; i++) {
        const [x0, y0] = ring[i];
        const [x1, y1] = ring[i + 1];
        area += x0 * y1 - x1 * y0;
    }
    return area / 2;
}

function ringCentroid(ring) {
    const signedArea = signedRingArea(ring);
    if (Math.abs(signedArea) < 1e-14) {
        return null;
    }
    let cx = 0;
    let cy = 0;
    for (let i = 0, n = ring.length - 1; i < n; i++) {
        const [x0, y0] = ring[i];
        const [x1, y1] = ring[i + 1];
        const cross = x0 * y1 - x1 * y0;
        cx += (x0 + x1) * cross;
        cy += (y0 + y1) * cross;
    }
    const factor = 1 / (6 * signedArea);
    return [cx * factor, cy * factor];
}

function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        const intersects = ((yi > y) !== (yj > y)) &&
            (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
        if (intersects) {
            inside = !inside;
        }
    }
    return inside;
}

function pointInPolygonRings(x, y, rings) {
    if (!rings.length || !pointInRing(x, y, rings[0])) {
        return false;
    }
    for (let h = 1; h < rings.length; h++) {
        if (pointInRing(x, y, rings[h])) {
            return false;
        }
    }
    return true;
}

function horizontalScanlineInteriorPoint(rings) {
    const outer = rings[0];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of outer) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY) || maxY <= minY) {
        return null;
    }

    let bestMid = null;
    let bestSpan = -1;
    const steps = 11;
    for (let s = 1; s < steps; s++) {
        const y = minY + ((maxY - minY) * s) / steps;
        const xs = [];
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const [x1, y1] = ring[i];
                const [x2, y2] = ring[j];
                if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
                    const x = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1);
                    xs.push(x);
                }
            }
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
            const span = xs[k + 1] - xs[k];
            const midX = (xs[k] + xs[k + 1]) / 2;
            if (span > bestSpan && pointInPolygonRings(midX, y, rings)) {
                bestSpan = span;
                bestMid = [midX, y];
            }
        }
    }
    return bestMid;
}

function pickPrimaryPolygonRings(geometry) {
    if (!geometry) return null;
    if (geometry.type === 'Polygon') {
        return geometry.coordinates;
    }
    if (geometry.type === 'MultiPolygon') {
        let bestRings = null;
        let maxArea = -1;
        for (const poly of geometry.coordinates) {
            if (!poly.length || !poly[0].length) continue;
            const area = Math.abs(signedRingArea(poly[0]));
            if (area > maxArea) {
                maxArea = area;
                bestRings = poly;
            }
        }
        return bestRings;
    }
    return null;
}

function computeInteriorPointFromGeoJson(geo) {
    const feature = Array.isArray(geo?.features) ? geo.features[0] : null;
    const rings = pickPrimaryPolygonRings(feature?.geometry);
    if (rings && rings.length > 0 && rings[0].length >= 4) {
        const centroid = ringCentroid(rings[0]);
        if (centroid && pointInPolygonRings(centroid[0], centroid[1], rings)) {
            return { lng: centroid[0], lat: centroid[1], usedFallback: false };
        }
        const scanPt = horizontalScanlineInteriorPoint(rings);
        if (scanPt) {
            return { lng: scanPt[0], lat: scanPt[1], usedFallback: false };
        }
    }
    const bbox = feature?.bbox || geo?.bbox;
    if (Array.isArray(bbox) && bbox.length >= 4) {
        return {
            lng: (bbox[0] + bbox[2]) / 2,
            lat: (bbox[1] + bbox[3]) / 2,
            usedFallback: true
        };
    }
    return null;
}

function round6(num) {
    return Number(num).toFixed(6);
}

function isWithinVietnamBounds(lat, lng) {
    return lat >= 7.0 && lat <= 25.0 && lng >= 101.0 && lng <= 118.0;
}

// --- Text & SQL helpers ---

function cleanSpaces(str) {
    return String(str ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

function normalizeForMatch(str) {
    return cleanSpaces(str)
        .toLowerCase()
        .replace(/đ/g, 'd')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .normalize('NFC');
}

function sqlStr(val) {
    if (val === null || val === undefined) return 'NULL';
    return `'${String(val).replace(/'/g, "''")}'`;
}

function chunkArray(arr, size) {
    const chunks = [];
    for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
    }
    return chunks;
}

async function main() {
    console.log('1/5 Fetching official 2-tier provinces & wards JSON...');
    const vnUnits = await fetchJson(URLS.vnUnits);
    if (!Array.isArray(vnUnits) || vnUnits.length !== 34) {
        throw new Error(`Expected 34 provinces, got ${vnUnits?.length}`);
    }

    const provinces = [];
    const wards = [];
    const wardByCode = new Map();
    const wardByProvNormName = new Map();

    for (const p of vnUnits) {
        const code = cleanSpaces(p.Code);
        const name = cleanSpaces(p.FullName);
        const region = PROVINCE_REGION_MAP.get(code);
        if (!region) {
            throw new Error(`Missing region mapping for province code ${code} (${name})`);
        }
        provinces.push({ code, name, region });

        for (const w of p.Wards || []) {
            const wCode = cleanSpaces(w.Code);
            const wName = cleanSpaces(w.FullName);
            const wardObj = { code: wCode, provinceCode: code, name: wName };
            wards.push(wardObj);
            wardByCode.set(wCode, wardObj);
            wardByProvNormName.set(`${code}|${normalizeForMatch(wName)}`, wardObj);
        }
    }
    console.log(`    Loaded ${provinces.length} provinces, ${wards.length} wards.`);

    console.log('2/5 Downloading and processing ward GeoJSON boundaries for GPS centroids...');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-geojson-'));
    const wardGps = new Map();
    let bboxFallbackCount = 0;

    try {
        const zipPath = path.join(tmpDir, 'wards_geojson.zip');
        const extractDir = path.join(tmpDir, 'extracted');
        fs.mkdirSync(extractDir, { recursive: true });

        await downloadFile(URLS.wardsGeoJsonZip, zipPath);
        extractZip(zipPath, extractDir);

        const geoFiles = walkWardGeoJsonFiles(extractDir);
        console.log(`    Found ${geoFiles.length} ward GeoJSON files.`);

        for (const filePath of geoFiles) {
            const geo = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            const featureId = geo?.features?.[0]?.id;
            const filePrefix = path.basename(filePath).split('_')[0];
            const wCode = cleanSpaces(featureId || filePrefix);

            const pt = computeInteriorPointFromGeoJson(geo);
            if (!pt || !isWithinVietnamBounds(pt.lat, pt.lng)) {
                throw new Error(`Invalid GPS for ward ${wCode} from ${filePath}: ${JSON.stringify(pt)}`);
            }
            if (pt.usedFallback) bboxFallbackCount++;
            wardGps.set(wCode, { lat: round6(pt.lat), lng: round6(pt.lng) });
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const missingGps = wards.filter(w => !wardGps.has(w.code));
    if (missingGps.length > 0) {
        throw new Error(`Missing GPS for ${missingGps.length} wards, first: ${missingGps[0].code} ${missingGps[0].name}`);
    }
    console.log(`    Computed GPS for all ${wards.length} wards (bbox fallback count: ${bboxFallbackCount}).`);

    console.log('3/5 Fetching legacy 3-tier hierarchy and 2-tier split mappings...');
    const [splitsJson, legacyDvhc] = await Promise.all([
        fetchJson(URLS.splits),
        fetchJson(URLS.legacyDvhcvn)
    ]);

    const oldWardLookup = new Map();
    for (const p of legacyDvhc.data || []) {
        const pName = cleanSpaces(p.name);
        for (const d of p.level2s || []) {
            const dName = cleanSpaces(d.name);
            for (const w of d.level3s || []) {
                oldWardLookup.set(cleanSpaces(w.level3_id), {
                    legacyProvinceName: pName,
                    legacyDistrictName: dName,
                    legacyWardName: cleanSpaces(w.name)
                });
            }
        }
    }

    const dedupMap = new Map();
    let fallbackResolvedCount = 0;
    const unresolved = [];

    for (const oldProv of splitsJson.data || []) {
        const candidateProvCodes = (oldProv.splits || []).map(s => cleanSpaces(s.new_id));
        const fallbackProvName = cleanSpaces(oldProv.name);

        for (const l3 of oldProv.level3s || []) {
            const oldWardId = cleanSpaces(l3.level3_id);
            const oldInfo = oldWardLookup.get(oldWardId) || {
                legacyProvinceName: fallbackProvName,
                legacyDistrictName: '',
                legacyWardName: cleanSpaces(l3.name)
            };

            for (const sp of l3.splits || []) {
                const spId = cleanSpaces(sp.new_id);
                const spName = cleanSpaces(sp.name);
                let targetWard = wardByCode.get(spId);

                if (!targetWard) {
                    const normTarget = normalizeForMatch(spName);
                    for (const candProvCode of candidateProvCodes) {
                        const hit = wardByProvNormName.get(`${candProvCode}|${normTarget}`);
                        if (hit) {
                            targetWard = hit;
                            fallbackResolvedCount++;
                            break;
                        }
                    }
                }

                if (!targetWard) {
                    unresolved.push({ oldWardId, oldInfo, spId, spName, candidateProvCodes });
                    continue;
                }

                const dedupKey = [
                    oldInfo.legacyProvinceName.toLowerCase(),
                    oldInfo.legacyDistrictName.toLowerCase(),
                    oldInfo.legacyWardName.toLowerCase(),
                    targetWard.code
                ].join('|');

                if (!dedupMap.has(dedupKey)) {
                    dedupMap.set(dedupKey, {
                        legacyProvinceName: oldInfo.legacyProvinceName,
                        legacyDistrictName: oldInfo.legacyDistrictName,
                        legacyWardName: oldInfo.legacyWardName,
                        newProvinceCode: targetWard.provinceCode,
                        newWardCode: targetWard.code
                    });
                }
            }
        }
    }

    if (unresolved.length > 0) {
        throw new Error(`Unresolved mappings (${unresolved.length}), sample: ${JSON.stringify(unresolved[0])}`);
    }
    const mappings = Array.from(dedupMap.values());
    console.log(`    Resolved ${mappings.length} unique mappings (name-fallback resolved: ${fallbackResolvedCount}, unresolved: 0).`);

    console.log('4/5 Building Flyway SQL migration...');
    const lines = [];
    lines.push('-- V9__seed_vietnam_administrative_data.sql');
    lines.push('-- Auto-generated by scripts/generate-vn-admin-seed.mjs');
    lines.push(`-- Sources: thanglequoc/vietnamese-provinces-database (${provinces.length} provinces, ${wards.length} wards + GeoJSON GPS), dvhcvn/20250701 + daohoangson/dvhcvn (${mappings.length} legacy 3-tier -> 2-tier mappings)`);
    lines.push('');

    lines.push('-- 1. Upsert 34 official provinces');
    lines.push('INSERT INTO provinces (code, name, region, is_active) VALUES');
    lines.push(
        provinces
            .map(p => `    (${sqlStr(p.code)}, ${sqlStr(p.name)}, ${sqlStr(p.region)}, TRUE)`)
            .join(',\n')
    );
    lines.push('ON CONFLICT (code) DO UPDATE');
    lines.push('SET name = EXCLUDED.name,');
    lines.push('    region = EXCLUDED.region,');
    lines.push('    is_active = TRUE;');
    lines.push('');

    lines.push(`-- 2. Upsert ${wards.length} official wards with GeoJSON interior GPS (preserving assigned_hub_id)`);
    for (const batch of chunkArray(wards, 200)) {
        lines.push('INSERT INTO wards (code, province_code, name, center_lat, center_lng) VALUES');
        lines.push(
            batch
                .map(w => {
                    const gps = wardGps.get(w.code);
                    return `    (${sqlStr(w.code)}, ${sqlStr(w.provinceCode)}, ${sqlStr(w.name)}, ${gps.lat}, ${gps.lng})`;
                })
                .join(',\n')
        );
        lines.push('ON CONFLICT (code) DO UPDATE');
        lines.push('SET province_code = EXCLUDED.province_code,');
        lines.push('    name = EXCLUDED.name,');
        lines.push('    center_lat = COALESCE(EXCLUDED.center_lat, wards.center_lat),');
        lines.push('    center_lng = COALESCE(EXCLUDED.center_lng, wards.center_lng);');
        lines.push('');
    }

    lines.push('-- 3. Reconcile legacy synthetic demo ward codes to official GSO ward codes (no-op on clean DB)');
    lines.push('DO $$');
    lines.push('DECLARE');
    lines.push('    rec RECORD;');
    lines.push('BEGIN');
    lines.push('    FOR rec IN');
    lines.push('        SELECT * FROM (VALUES');
    lines.push(
        DEMO_WARD_RECONCILIATION
            .map(([oldCode, newCode]) => `            (${sqlStr(oldCode)}, ${sqlStr(newCode)})`)
            .join(',\n')
    );
    lines.push('        ) AS t(old_code, new_code)');
    lines.push('    LOOP');
    lines.push('        IF EXISTS (SELECT 1 FROM wards WHERE code = rec.old_code)');
    lines.push('           AND EXISTS (SELECT 1 FROM wards WHERE code = rec.new_code) THEN');
    lines.push('            UPDATE wards dst');
    lines.push('            SET assigned_hub_id = src.assigned_hub_id');
    lines.push('            FROM wards src');
    lines.push('            WHERE dst.code = rec.new_code');
    lines.push('              AND src.code = rec.old_code');
    lines.push('              AND dst.assigned_hub_id IS NULL');
    lines.push('              AND src.assigned_hub_id IS NOT NULL;');
    lines.push('');
    lines.push('            UPDATE addresses');
    lines.push('            SET ward_code = rec.new_code');
    lines.push('            WHERE ward_code = rec.old_code;');
    lines.push('');
    lines.push('            UPDATE administrative_mappings');
    lines.push('            SET new_ward_code = rec.new_code');
    lines.push('            WHERE new_ward_code = rec.old_code;');
    lines.push('');
    lines.push('            DELETE FROM wards WHERE code = rec.old_code;');
    lines.push('        END IF;');
    lines.push('    END LOOP;');
    lines.push('END $$;');
    lines.push('');

    lines.push(`-- 4. Seed ${mappings.length} legacy 3-tier -> 2-tier administrative_mappings idempotently`);
    lines.push('CREATE TEMP TABLE tmp_vn_admin_mappings (');
    lines.push('    legacy_province_name VARCHAR(100) NOT NULL,');
    lines.push('    legacy_district_name VARCHAR(100) NOT NULL,');
    lines.push('    legacy_ward_name     VARCHAR(120) NOT NULL,');
    lines.push('    new_province_code    VARCHAR(20)  NOT NULL,');
    lines.push('    new_ward_code        VARCHAR(20)  NOT NULL');
    lines.push(') ON COMMIT DROP;');
    lines.push('');

    for (const batch of chunkArray(mappings, 500)) {
        lines.push('INSERT INTO tmp_vn_admin_mappings (legacy_province_name, legacy_district_name, legacy_ward_name, new_province_code, new_ward_code) VALUES');
        lines.push(
            batch
                .map(m => `    (${sqlStr(m.legacyProvinceName)}, ${sqlStr(m.legacyDistrictName)}, ${sqlStr(m.legacyWardName)}, ${sqlStr(m.newProvinceCode)}, ${sqlStr(m.newWardCode)})`)
                .join(',\n')
        );
        lines.push(';');
    }
    lines.push('');
    lines.push('INSERT INTO administrative_mappings (');
    lines.push('    legacy_province_name,');
    lines.push('    legacy_district_name,');
    lines.push('    legacy_ward_name,');
    lines.push('    new_province_code,');
    lines.push('    new_ward_code');
    lines.push(')');
    lines.push('SELECT t.legacy_province_name,');
    lines.push('       t.legacy_district_name,');
    lines.push('       t.legacy_ward_name,');
    lines.push('       t.new_province_code,');
    lines.push('       t.new_ward_code');
    lines.push('FROM tmp_vn_admin_mappings t');
    lines.push('WHERE NOT EXISTS (');
    lines.push('    SELECT 1');
    lines.push('    FROM administrative_mappings m');
    lines.push('    WHERE lower(m.legacy_province_name) = lower(t.legacy_province_name)');
    lines.push('      AND lower(m.legacy_district_name) = lower(t.legacy_district_name)');
    lines.push('      AND lower(m.legacy_ward_name) = lower(t.legacy_ward_name)');
    lines.push('      AND m.new_ward_code = t.new_ward_code');
    lines.push(');');
    lines.push('');

    fs.mkdirSync(path.dirname(OUTPUT_SQL_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_SQL_PATH, lines.join('\n'), 'utf8');

    const sizeMb = (fs.statSync(OUTPUT_SQL_PATH).size / (1024 * 1024)).toFixed(2);
    console.log(`5/5 Wrote ${OUTPUT_SQL_PATH} (${sizeMb} MB).`);
}

main().catch(err => {
    console.error('Seed generation failed:', err);
    process.exit(1);
});

-- =====================================================================
-- ClickHouse H3 Functions — guided tour
--
-- Each block runs a single function (or a small group) and prints a
-- one-line description so you can paste them into clickhouse-client and
-- see what each does.  Reference docs:
--   https://clickhouse.com/docs/sql-reference/functions/geo/h3
--
-- Prereq: run schema/init.sql first so h3_demo.points_of_interest exists.
-- Run with:
--   clickhouse-client --multiquery < schema/h3_functions_demo.sql
-- =====================================================================

USE h3_demo;

SELECT '--- 1. geoToH3 — encode a (lng, lat) point as an H3 index ---' AS demo;
SELECT geoToH3(-0.1276, 51.5074, 8) AS london_r8;

SELECT '--- 2. h3ToGeo — decode an H3 index back to its centre point ---' AS demo;
SELECT h3ToGeo(geoToH3(-0.1276, 51.5074, 8)) AS centre_lng_lat;

SELECT '--- 3. h3ToGeoBoundary — get the hexagon vertices (drawing a polygon) ---' AS demo;
SELECT h3ToGeoBoundary(geoToH3(-0.1276, 51.5074, 8)) AS hex_vertices;

SELECT '--- 4. h3GetResolution — read the resolution of any cell (0–15) ---' AS demo;
SELECT
    h3GetResolution(geoToH3(-0.1276, 51.5074, 6))  AS r6,
    h3GetResolution(geoToH3(-0.1276, 51.5074, 9))  AS r9,
    h3GetResolution(geoToH3(-0.1276, 51.5074, 12)) AS r12;

SELECT '--- 5. h3IsValid — check if a UInt64 is a valid H3 index ---' AS demo;
SELECT
    h3IsValid(geoToH3(-0.1276, 51.5074, 8)) AS valid_cell,
    h3IsValid(12345)                         AS bogus_value;

SELECT '--- 6. h3HexAreaM2 / h3HexAreaKm2 — average cell area at a resolution ---' AS demo;
SELECT
    res,
    h3HexAreaKm2(res) AS km2_per_cell
FROM (SELECT arrayJoin([4, 5, 6, 7, 8, 9, 10, 11, 12]) AS res);

SELECT '--- 7. h3EdgeLengthM — average hexagon edge length in metres ---' AS demo;
SELECT
    res,
    h3EdgeLengthM(res) AS edge_m
FROM (SELECT arrayJoin([6, 7, 8, 9, 10]) AS res);

SELECT '--- 8. h3kRing — every cell within k steps of the centre cell ---' AS demo;
SELECT
    length(h3kRing(geoToH3(-0.1276, 51.5074, 9), 0)) AS k0_cells,
    length(h3kRing(geoToH3(-0.1276, 51.5074, 9), 1)) AS k1_cells,
    length(h3kRing(geoToH3(-0.1276, 51.5074, 9), 2)) AS k2_cells,
    length(h3kRing(geoToH3(-0.1276, 51.5074, 9), 3)) AS k3_cells;

SELECT '--- 9. h3HexRing — cells exactly k steps away (the ring, not the disk) ---' AS demo;
SELECT length(h3HexRing(geoToH3(-0.1276, 51.5074, 9), 2)) AS ring_at_k2;

SELECT '--- 10. h3ToParent — coarser ancestor cell at lower resolution ---' AS demo;
WITH geoToH3(-0.1276, 51.5074, 9) AS cell
SELECT
    cell                       AS r9_cell,
    h3ToParent(cell, 7)        AS r7_parent,
    h3ToParent(cell, 5)        AS r5_parent;

SELECT '--- 11. h3ToChildren — finer descendant cells at higher resolution ---' AS demo;
SELECT length(h3ToChildren(geoToH3(-0.1276, 51.5074, 7), 9)) AS r7_to_r9_children;

SELECT '--- 12. h3IndexesAreNeighbors — are two cells edge-adjacent? ---' AS demo;
WITH
    geoToH3(-0.1276, 51.5074, 9)             AS a,
    h3kRing(a, 1)[2]                          AS b,
    h3kRing(a, 5)[10]                         AS c
SELECT
    h3IndexesAreNeighbors(a, b) AS a_b_neighbours,
    h3IndexesAreNeighbors(a, c) AS a_c_neighbours;

SELECT '--- 13. h3Distance — grid distance between two cells (same resolution) ---' AS demo;
SELECT h3Distance(
    geoToH3(-0.1276, 51.5074, 9),
    geoToH3(-0.1100, 51.5200, 9)
) AS grid_steps;

SELECT '--- 14. h3GetBaseCell — which of the 122 base cells does this belong to? ---' AS demo;
SELECT h3GetBaseCell(geoToH3(-0.1276, 51.5074, 8)) AS base_cell;

SELECT '--- 15. h3IsPentagon — 12 cells per resolution are pentagons (the rest are hexagons) ---' AS demo;
SELECT
    h3IsPentagon(geoToH3(-0.1276, 51.5074, 8)) AS london_is_pentagon,
    -- pentagon cell near Iceland at res 4 (well-known location):
    h3IsPentagon(toUInt64(594786321193107455)) AS known_pentagon;

SELECT '--- 16. h3IsResClassIII — class III resolutions are rotated relative to class II ---' AS demo;
SELECT
    res,
    h3IsResClassIII(geoToH3(-0.1276, 51.5074, res)) AS class_iii
FROM (SELECT arrayJoin([6, 7, 8, 9, 10]) AS res);

SELECT '--- 17. h3NumHexagons — total cell count at a given resolution ---' AS demo;
SELECT
    res,
    h3NumHexagons(res) AS total_cells
FROM (SELECT arrayJoin([0, 4, 8, 12, 15]) AS res);

SELECT '--- 18. stringToH3 / h3ToString — convert between the canonical hex string and UInt64 ---' AS demo;
SELECT
    h3ToString(geoToH3(-0.1276, 51.5074, 8))           AS as_string,
    stringToH3(h3ToString(geoToH3(-0.1276, 51.5074, 8))) AS round_trip;

-- =====================================================================
-- Real-world aggregation queries against the seeded data
-- =====================================================================

SELECT '--- 19. Top hexagon cells by POI count (heatmap source) ---' AS demo;
SELECT
    h3_r8 AS cell,
    h3ToString(h3_r8) AS cell_str,
    count() AS poi_count,
    avg(rating) AS avg_rating
FROM points_of_interest
WHERE city = 'London'
GROUP BY cell
ORDER BY poi_count DESC
LIMIT 5;

SELECT '--- 20. Roll up child cells (r9) into parents (r7) without recomputing ---' AS demo;
SELECT
    h3ToParent(h3_r9, 7) AS r7_parent,
    uniqExact(h3_r9)     AS child_cells_used,
    count()              AS pois_in_parent
FROM points_of_interest
WHERE city = 'New York'
GROUP BY r7_parent
ORDER BY pois_in_parent DESC
LIMIT 5;

SELECT '--- 21. Find POIs near a point using k-ring instead of geo-distance ---' AS demo;
WITH
    geoToH3(-0.1276, 51.5074, 9) AS me,
    h3kRing(me, 2)               AS nearby_cells
SELECT
    category,
    count() AS poi_count
FROM points_of_interest
WHERE h3_r9 IN nearby_cells
GROUP BY category
ORDER BY poi_count DESC;

SELECT '--- 22. Compare cell density across cities at the same resolution ---' AS demo;
SELECT
    city,
    uniqExact(h3_r8)                            AS r8_cells_used,
    count()                                     AS total_pois,
    round(count() / uniqExact(h3_r8), 2)        AS pois_per_cell
FROM points_of_interest
GROUP BY city
ORDER BY pois_per_cell DESC;

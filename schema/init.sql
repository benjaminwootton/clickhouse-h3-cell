-- =====================================================================
-- ClickHouse H3 Demo — schema & test data
--
-- Creates a database `h3_demo` with a `points_of_interest` table
-- containing ~30,000 randomly-distributed POIs across several cities.
-- Pre-computes H3 cell IDs at multiple resolutions so queries are fast.
--
-- Run with:
--   clickhouse-client --multiquery < schema/init.sql
-- =====================================================================

CREATE DATABASE IF NOT EXISTS h3_demo;

DROP TABLE IF EXISTS h3_demo.points_of_interest;

CREATE TABLE h3_demo.points_of_interest
(
    id          UInt64,
    city        LowCardinality(String),
    category    LowCardinality(String),
    name        String,
    lat         Float64,
    lng         Float64,
    rating      Float32,
    created_at  DateTime DEFAULT now(),
    -- pre-computed H3 indexes at common resolutions for fast aggregation
    h3_r6       UInt64 MATERIALIZED geoToH3(lng, lat, 6),
    h3_r7       UInt64 MATERIALIZED geoToH3(lng, lat, 7),
    h3_r8       UInt64 MATERIALIZED geoToH3(lng, lat, 8),
    h3_r9       UInt64 MATERIALIZED geoToH3(lng, lat, 9),
    h3_r10      UInt64 MATERIALIZED geoToH3(lng, lat, 10)
)
ENGINE = MergeTree
ORDER BY (city, category, id);

-- =====================================================================
-- Seed data: spread points around several cities with realistic
-- clustering (gaussian noise around a centre).
-- =====================================================================

INSERT INTO h3_demo.points_of_interest (id, city, category, name, lat, lng, rating)
SELECT
    rowNumberInAllBlocks() AS id,
    city,
    category,
    concat(category, ' #', toString(rowNumberInAllBlocks())) AS name,
    -- spread roughly ±0.08 deg (~9km) around the city centre.
    -- NB: pass a distinct tag arg to each randNormal so ClickHouse
    -- doesn't dedupe them via common-subexpression elimination.
    centre_lat + (randNormal(0, 1, 1) * 0.025) AS lat,
    centre_lng + (randNormal(0, 1, 2) * 0.035) AS lng,
    round(rand() % 50 / 10.0, 1) AS rating
FROM
(
    SELECT
        arrayJoin([
            ('London',    51.5074,  -0.1276),
            ('New York',  40.7128, -74.0060),
            ('Tokyo',     35.6762, 139.6503),
            ('Sydney',   -33.8688, 151.2093),
            ('Paris',     48.8566,   2.3522),
            ('Berlin',    52.5200,  13.4050),
            ('Singapore',  1.3521, 103.8198),
            ('San Francisco', 37.7749, -122.4194)
        ]) AS c,
        c.1 AS city,
        c.2 AS centre_lat,
        c.3 AS centre_lng,
        arrayJoin(['restaurant', 'cafe', 'shop', 'hotel', 'transit', 'park', 'museum']) AS category
) AS cities
CROSS JOIN numbers(550) AS n
SETTINGS join_use_nulls = 0;

-- Quick sanity check
SELECT
    city,
    count() AS poi_count,
    uniqExact(h3_r8) AS unique_r8_cells,
    round(avg(rating), 2) AS avg_rating
FROM h3_demo.points_of_interest
GROUP BY city
ORDER BY city;

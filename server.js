require('dotenv').config();
const express = require('express');
const path = require('path');
const { createClient } = require('@clickhouse/client');

const app = express();
const port = process.env.PORT || 3000;

const clickhouse = createClient({
    url: process.env.CLICKHOUSE_URL || 'http://localhost:8123',
    username: process.env.CLICKHOUSE_USER || 'default',
    password: process.env.CLICKHOUSE_PASSWORD || '',
    database: process.env.CLICKHOUSE_DATABASE || 'h3_demo',
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const CITIES = {
    london: { lat: 51.5074, lng: -0.1276 },
    'new-york': { lat: 40.7128, lng: -74.0060 },
    tokyo: { lat: 35.6762, lng: 139.6503 },
    sydney: { lat: -33.8688, lng: 151.2093 },
    paris: { lat: 48.8566, lng: 2.3522 },
    berlin: { lat: 52.52, lng: 13.405 },
    singapore: { lat: 1.3521, lng: 103.8198 },
    'san-francisco': { lat: 37.7749, lng: -122.4194 },
};

async function runQuery(query, query_params = {}) {
    const result = await clickhouse.query({
        query,
        query_params,
        format: 'JSONEachRow',
    });
    return await result.json();
}

// ---------------------------------------------------------------------
// /api/cities — list available cities with centre coords
// ---------------------------------------------------------------------
app.get('/api/cities', async (req, res) => {
    try {
        const rows = await runQuery(`
            SELECT city, avg(lat) AS lat, avg(lng) AS lng, count() AS poi_count
            FROM points_of_interest
            GROUP BY city
            ORDER BY city
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------------------------------------------------------------------
// /api/cells — aggregate POIs per H3 cell at the requested resolution.
// Returns hexagon boundary coords so the client can draw polygons.
// ---------------------------------------------------------------------
app.get('/api/cells', async (req, res) => {
    try {
        const resolution = Math.min(12, Math.max(4, parseInt(req.query.res, 10) || 8));
        const city = req.query.city || 'London';
        const category = req.query.category || 'all';

        const categoryFilter = category === 'all' ? '' : 'AND category = {category:String}';

        const rows = await runQuery(
            `
            SELECT
                toString(geoToH3(lng, lat, {res:UInt8})) AS cell_id,
                count() AS poi_count,
                round(avg(rating), 2) AS avg_rating,
                h3ToGeoBoundary(geoToH3(lng, lat, {res:UInt8})) AS boundary,
                h3ToGeo(geoToH3(lng, lat, {res:UInt8})) AS center,
                h3GetResolution(geoToH3(lng, lat, {res:UInt8})) AS resolution,
                round(h3HexAreaKm2({res:UInt8}), 4) AS area_km2
            FROM points_of_interest
            WHERE city = {city:String}
              ${categoryFilter}
            GROUP BY cell_id, boundary, center, resolution, area_km2
            ORDER BY poi_count DESC
            LIMIT 500
            `,
            { res: resolution, city, category }
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------------------------------------------------------------------
// /api/cell/:cellId — drill-in: stats, neighbours (k-ring), parent.
// ---------------------------------------------------------------------
app.get('/api/cell/:cellId', async (req, res) => {
    try {
        const k = Math.min(6, Math.max(0, parseInt(req.query.k, 10) || 1));

        const [cell] = await runQuery(
            `
            WITH stringToH3({cellId:String}) AS c
            SELECT
                h3ToString(c) AS cell_id,
                h3GetResolution(c) AS resolution,
                h3IsPentagon(c) AS is_pentagon,
                h3IsResClassIII(c) AS class_iii,
                h3GetBaseCell(c) AS base_cell,
                round(h3HexAreaKm2(h3GetResolution(c)), 4) AS area_km2,
                round(h3EdgeLengthM(h3GetResolution(c)), 2) AS edge_m,
                h3ToGeo(c) AS center,
                h3ToGeoBoundary(c) AS boundary,
                if(h3GetResolution(c) > 0, h3ToString(h3ToParent(c, h3GetResolution(c) - 1)), '') AS parent_id,
                if(h3GetResolution(c) > 0, h3ToGeoBoundary(h3ToParent(c, h3GetResolution(c) - 1)), []) AS parent_boundary
            `,
            { cellId: req.params.cellId }
        );

        if (!cell) return res.status(404).json({ error: 'Cell not found' });

        const neighbourRows = await runQuery(
            `
            WITH stringToH3({cellId:String}) AS c,
                 arrayDistinct(h3kRing(c, {k:UInt8})) AS ring
            SELECT
                h3ToString(arrayJoin(ring)) AS cell_id,
                h3ToGeoBoundary(arrayJoin(ring)) AS boundary,
                h3Distance(c, arrayJoin(ring)) AS distance_from_center
            `,
            { cellId: req.params.cellId, k }
        );

        const counts = await runQuery(
            `
            WITH stringToH3({cellId:String}) AS c,
                 h3GetResolution(c) AS res,
                 arrayDistinct(h3kRing(c, {k:UInt8})) AS ring
            SELECT
                h3ToString(geoToH3(lng, lat, res)) AS cell_id,
                count() AS poi_count,
                round(avg(rating), 2) AS avg_rating,
                groupArray(category)[1:5] AS sample_categories
            FROM points_of_interest
            WHERE has(ring, geoToH3(lng, lat, res))
            GROUP BY cell_id
            `,
            { cellId: req.params.cellId, k }
        );

        const countByCell = Object.fromEntries(counts.map(r => [r.cell_id, r]));
        const neighbours = neighbourRows.map(n => ({
            ...n,
            poi_count: countByCell[n.cell_id]?.poi_count || 0,
            avg_rating: countByCell[n.cell_id]?.avg_rating || null,
        }));

        res.json({ cell, neighbours, k });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------------------------------------------------------------------
// /api/lookup — click anywhere on the map: get the cell that contains
// that point, plus a few sample POIs from inside that cell.
// ---------------------------------------------------------------------
app.get('/api/lookup', async (req, res) => {
    try {
        const lat = parseFloat(req.query.lat);
        const lng = parseFloat(req.query.lng);
        const resolution = Math.min(12, Math.max(4, parseInt(req.query.res, 10) || 8));
        if (isNaN(lat) || isNaN(lng)) return res.status(400).json({ error: 'lat/lng required' });

        const [row] = await runQuery(
            `
            WITH geoToH3({lng:Float64}, {lat:Float64}, {res:UInt8}) AS c
            SELECT
                h3ToString(c) AS cell_id,
                h3GetResolution(c) AS resolution,
                h3ToGeoBoundary(c) AS boundary,
                h3ToGeo(c) AS center,
                round(h3HexAreaKm2({res:UInt8}), 4) AS area_km2
            `,
            { lat, lng, res: resolution }
        );

        const samples = await runQuery(
            `
            SELECT name, category, rating, lat, lng
            FROM points_of_interest
            WHERE geoToH3(lng, lat, {res:UInt8}) = geoToH3({lng:Float64}, {lat:Float64}, {res:UInt8})
            ORDER BY rating DESC
            LIMIT 8
            `,
            { lat, lng, res: resolution }
        );

        res.json({ cell: row, samples });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ---------------------------------------------------------------------
// /api/resolution-info — area, edge length, total cells for a resolution.
// Useful for showing a "resolution detail card" in the UI.
// ---------------------------------------------------------------------
app.get('/api/resolution-info', async (req, res) => {
    try {
        const resolution = Math.min(15, Math.max(0, parseInt(req.query.res, 10) || 8));
        const [row] = await runQuery(
            `
            SELECT
                {res:UInt8} AS resolution,
                round(h3HexAreaKm2({res:UInt8}), 6) AS area_km2,
                round(h3EdgeLengthM({res:UInt8}), 2) AS edge_m,
                h3NumHexagons({res:UInt8}) AS total_cells_on_earth
            `,
            { res: resolution }
        );
        res.json(row);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.listen(port, () => {
    console.log(`H3 demo server listening on http://localhost:${port}`);
});

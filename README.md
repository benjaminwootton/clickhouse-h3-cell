# clickhouse-h3-cell

An interactive web app demonstrating ClickHouse's built-in [H3 hexagonal grid](https://h3geo.org/) functions on a live map. All H3 geometry — cell IDs, hex boundaries, neighbours, parent/child relationships, areas — is computed **server-side in ClickHouse**, not in a JS library. The frontend just draws what the database returns.

![screenshot](docs/screenshot.png)

## What it shows

Pick a city, pick a category, pick an H3 resolution between 5 and 11, and the app aggregates ~30,000 seeded points-of-interest into hex cells and colours them by density. Click a cell to drill in: you see the cell's parent (dashed yellow outline) and its k-ring of neighbours (translucent orange), plus the cell's metadata — resolution, area, edge length, base cell, whether it's a pentagon, and whether it's a Class III rotated resolution. Drag the k-ring slider to grow the ring. Click anywhere on the map to look up which cell contains that point.

ClickHouse H3 functions exercised by the app:

| Function | Used for |
| --- | --- |
| `geoToH3(lng, lat, res)` | Encoding POI coords as cells (materialised at insert) |
| `h3ToGeoBoundary(cell)` | Drawing every hexagon polygon |
| `h3ToGeo(cell)` | Cell centres |
| `h3GetResolution(cell)` | Sidebar metadata |
| `h3HexAreaKm2(res)` / `h3EdgeLengthM(res)` | Resolution info card |
| `h3NumHexagons(res)` | Total cells on Earth at chosen resolution |
| `h3kRing(cell, k)` | Highlighting neighbours when a cell is clicked |
| `h3ToParent(cell, res-1)` | Dashed parent outline |
| `h3Distance(a, b)` | Distance label on each neighbour |
| `h3GetBaseCell(cell)` | Sidebar metadata |
| `h3IsPentagon(cell)` / `h3IsResClassIII(cell)` | Sidebar metadata |
| `h3ToString(cell)` / `stringToH3(str)` | Round-tripping cell IDs over HTTP |

A complete reference tour of every function lives in [`schema/h3_functions_demo.sql`](schema/h3_functions_demo.sql).

## Quick start

You need a running ClickHouse 22.1+ on localhost and Node 18+.

```bash
# 1. Seed the database (creates h3_demo.points_of_interest with ~30k rows)
clickhouse-client --multiquery < schema/init.sql

# 2. (Optional) Walk through every H3 function with worked examples
clickhouse-client --multiquery < schema/h3_functions_demo.sql

# 3. Configure credentials
cp .env.example .env   # then edit if your CH isn't on default localhost

# 4. Install and run
npm install
npm start
# open http://localhost:3000
```

## Project layout

```
.
├── .env.example          # CLICKHOUSE_URL, USER, PASSWORD, DATABASE
├── schema/
│   ├── init.sql          # Schema + 30k-row seed using randNormal clustering
│   └── h3_functions_demo.sql  # Worked example of every major H3 function
├── server.js             # Express + @clickhouse/client backend
└── public/
    ├── index.html        # Sidebar UI + Leaflet map container
    ├── app.js            # Polygon rendering, click handlers, sliders
    └── style.css
```

## API

| Endpoint | Returns |
| --- | --- |
| `GET /api/cities` | All seeded cities with centre coords and POI counts |
| `GET /api/cells?city=&category=&res=` | Hex cells with `boundary`, `poi_count`, `avg_rating` |
| `GET /api/cell/:cellId?k=` | Cell metadata + k-ring neighbours + parent boundary |
| `GET /api/lookup?lat=&lng=&res=` | Cell containing the given point + sample POIs |
| `GET /api/resolution-info?res=` | Avg area, edge length, total cells on Earth |

## Notes

- POIs cluster around 8 city centres using `randNormal(0, 1, tag) * σ` per axis. **The `tag` argument matters** — without distinct tags, ClickHouse will eliminate the common sub-expression and both axes receive the same offset, collapsing the cluster to a diagonal line.
- H3 indexes are materialised columns (`h3_r6` … `h3_r10`) so aggregation queries don't recompute `geoToH3` per row.
- The map basemap is CARTO Dark Matter; H3 boundaries are drawn as Leaflet polygons (no `h3-js` dependency on the client).

## License

MIT

// ---------------------------------------------------------------------
// ClickHouse H3 Explorer — frontend
// ---------------------------------------------------------------------
// All H3 geometry comes from the ClickHouse server; this file just
// draws polygons returned by the API onto a Leaflet map.
// ---------------------------------------------------------------------

const map = L.map('map', { zoomControl: true, preferCanvas: true }).setView([51.5074, -0.1276], 12);

L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: '© OpenStreetMap, © CARTO | H3 via ClickHouse',
    subdomains: 'abcd',
    maxZoom: 19,
}).addTo(map);

const cellLayer = L.layerGroup().addTo(map);
const neighbourLayer = L.layerGroup().addTo(map);
const parentLayer = L.layerGroup().addTo(map);

const els = {
    city: document.getElementById('city'),
    category: document.getElementById('category'),
    resolution: document.getElementById('resolution'),
    resValue: document.getElementById('res-value'),
    resInfo: document.getElementById('res-info'),
    kring: document.getElementById('kring'),
    kValue: document.getElementById('k-value'),
    cellCount: document.getElementById('cell-count'),
    cellInfo: document.getElementById('cell-info'),
};

let selectedCellId = null;

// ClickHouse Tuple(Float64, Float64) values come back as arrays, objects,
// or "(a,b)" strings depending on driver/format. Tuple field order is
// always (lng, lat) for h3ToGeo / h3ToGeoBoundary even though the named
// keys can be misleading — use positional order, not key names.
function parseTuple(t) {
    if (Array.isArray(t)) return t.map(Number);
    if (t && typeof t === 'object') return Object.values(t).map(Number);
    return String(t).replace(/[()]/g, '').split(',').map(Number);
}

// boundary -> array of [lat, lng] in Leaflet order.
function boundaryToLatLngs(boundary) {
    const points = Array.isArray(boundary)
        ? boundary
        : (String(boundary).match(/\(-?\d+\.?\d*,-?\d+\.?\d*\)/g) || []);
    return points.map(pt => {
        const [lng, lat] = parseTuple(pt);
        return [lat, lng];
    });
}

function densityColor(t) {
    // dark-blue -> mid-blue -> gold -> orange -> red
    const stops = [
        [0.00, [44, 53, 80]],
        [0.25, [77, 108, 176]],
        [0.50, [176, 154, 58]],
        [0.75, [255, 122, 89]],
        [1.00, [255, 51, 68]],
    ];
    for (let i = 1; i < stops.length; i++) {
        if (t <= stops[i][0]) {
            const [t0, c0] = stops[i - 1];
            const [t1, c1] = stops[i];
            const r = (t - t0) / (t1 - t0);
            const mix = c0.map((v, idx) => Math.round(v + (c1[idx] - v) * r));
            return `rgb(${mix.join(',')})`;
        }
    }
    return `rgb(${stops[stops.length - 1][1].join(',')})`;
}

async function loadCities() {
    const cities = await fetch('/api/cities').then(r => r.json());
    els.city.innerHTML = cities
        .map(c => `<option value="${c.city}" data-lat="${c.lat}" data-lng="${c.lng}">${c.city} (${c.poi_count})</option>`)
        .join('');
    els.city.value = 'London';
}

async function loadResolutionInfo(res) {
    const info = await fetch(`/api/resolution-info?res=${res}`).then(r => r.json());
    els.resInfo.innerHTML =
        `avg cell area <strong>${info.area_km2.toLocaleString()} km²</strong><br>` +
        `edge length <strong>${info.edge_m.toLocaleString()} m</strong> · ` +
        `<strong>${Number(info.total_cells_on_earth).toLocaleString()}</strong> cells on Earth`;
}

async function loadCells() {
    const city = els.city.value;
    const category = els.category.value;
    const res = els.resolution.value;
    const cells = await fetch(`/api/cells?city=${encodeURIComponent(city)}&category=${category}&res=${res}`)
        .then(r => r.json());

    cellLayer.clearLayers();
    neighbourLayer.clearLayers();
    parentLayer.clearLayers();
    els.cellCount.textContent = cells.length;

    if (!cells.length) return;
    const counts = cells.map(c => Number(c.poi_count));
    const maxCount = Math.max(...counts);

    for (const cell of cells) {
        const latlngs = boundaryToLatLngs(cell.boundary);
        if (!latlngs.length) continue;
        const t = Number(cell.poi_count) / maxCount;
        const polygon = L.polygon(latlngs, {
            color: '#0a0d14',
            weight: 0.5,
            fillColor: densityColor(t),
            fillOpacity: 0.72,
        });
        polygon.bindPopup(
            `<strong>${cell.poi_count}</strong> POIs<br>` +
            `avg rating ${cell.avg_rating}<br>` +
            `res ${cell.resolution} · ${cell.area_km2} km²<br>` +
            `<code style="font-size:10px">${cell.cell_id}</code>`
        );
        polygon.on('click', () => selectCell(cell.cell_id));
        polygon.addTo(cellLayer);
    }

    const selected = els.city.options[els.city.selectedIndex];
    if (selected && !selectedCellId) {
        map.setView([Number(selected.dataset.lat), Number(selected.dataset.lng)], 12);
    }
}

async function selectCell(cellId) {
    selectedCellId = cellId;
    const k = els.kring.value;
    const data = await fetch(`/api/cell/${cellId}?k=${k}`).then(r => r.json());
    if (data.error) return;

    neighbourLayer.clearLayers();
    parentLayer.clearLayers();

    // parent outline
    if (data.cell.parent_boundary && data.cell.parent_boundary.length) {
        const parentLatLngs = boundaryToLatLngs(data.cell.parent_boundary);
        L.polygon(parentLatLngs, {
            color: '#ffcc33',
            weight: 3,
            dashArray: '6 6',
            fill: false,
        }).bindTooltip(`parent cell · res ${data.cell.resolution - 1}`).addTo(parentLayer);
    }

    // neighbour ring
    for (const n of data.neighbours) {
        if (n.cell_id === data.cell.cell_id) continue;
        const latlngs = boundaryToLatLngs(n.boundary);
        L.polygon(latlngs, {
            color: '#ff7a59',
            weight: 1.5,
            fillColor: '#ff7a59',
            fillOpacity: 0.18,
        }).bindTooltip(`k=${n.distance_from_center} · ${n.poi_count} POIs`).addTo(neighbourLayer);
    }

    // selected cell highlight
    const selLatLngs = boundaryToLatLngs(data.cell.boundary);
    L.polygon(selLatLngs, {
        color: '#ffcc33',
        weight: 3,
        fillColor: '#ffcc33',
        fillOpacity: 0.25,
    }).addTo(neighbourLayer);

    renderCellInfo(data);
}

function renderCellInfo(data) {
    const c = data.cell;
    const [lng, lat] = parseTuple(c.center);
    els.cellInfo.innerHTML = `
        <h3>Selected cell</h3>
        <dl>
            <dt>ID</dt><dd><code>${c.cell_id}</code></dd>
            <dt>Resolution</dt><dd>${c.resolution}</dd>
            <dt>Area</dt><dd>${c.area_km2} km²</dd>
            <dt>Edge length</dt><dd>${c.edge_m} m</dd>
            <dt>Centre</dt><dd>${lat.toFixed(5)}, ${lng.toFixed(5)}</dd>
            <dt>Base cell</dt><dd>${c.base_cell}</dd>
            <dt>Pentagon?</dt><dd>${c.is_pentagon ? 'yes' : 'no'}</dd>
            <dt>Class III?</dt><dd>${c.class_iii ? 'yes' : 'no'}</dd>
            <dt>Parent</dt><dd><code>${c.parent_id || '—'}</code></dd>
            <dt>k-ring</dt><dd>${data.k} (${data.neighbours.length} cells)</dd>
        </dl>
        <ul>
            <li><code>h3kRing</code> draws the orange neighbours</li>
            <li><code>h3ToParent</code> draws the dashed yellow outline</li>
        </ul>
    `;
}

async function lookupClick(latlng) {
    const res = els.resolution.value;
    const data = await fetch(`/api/lookup?lat=${latlng.lat}&lng=${latlng.lng}&res=${res}`)
        .then(r => r.json());
    if (data.cell?.cell_id) selectCell(data.cell.cell_id);
}

// --- wire up events ---
els.city.addEventListener('change', () => {
    const opt = els.city.options[els.city.selectedIndex];
    map.setView([Number(opt.dataset.lat), Number(opt.dataset.lng)], 12);
    selectedCellId = null;
    loadCells();
});

els.category.addEventListener('change', loadCells);

els.resolution.addEventListener('input', () => {
    els.resValue.textContent = els.resolution.value;
    loadResolutionInfo(els.resolution.value);
});
els.resolution.addEventListener('change', () => {
    selectedCellId = null;
    loadCells();
});

els.kring.addEventListener('input', () => {
    els.kValue.textContent = els.kring.value;
});
els.kring.addEventListener('change', () => {
    if (selectedCellId) selectCell(selectedCellId);
});

map.on('click', e => lookupClick(e.latlng));

// --- boot ---
(async () => {
    await loadCities();
    await loadResolutionInfo(els.resolution.value);
    await loadCells();
})();

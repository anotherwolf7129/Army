// Run with: npm test
// Fixtures are a synthetic hill at made-up coordinates, written by Python's
// tifffile in several encodings. See test/fixtures/README.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../terrain.js');

const dir = path.join(__dirname, 'fixtures');
const expected = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
const load = (name) => {
  const b = fs.readFileSync(path.join(dir, name));
  return T.readElevation(name, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

function sum(dem) {
  let s = 0;
  for (const v of dem.data) if (Number.isFinite(v)) s += v;
  return s;
}

function checkGeo(dem) {
  const { d, lon_w: lonW, lat_n: latN, width, height } = expected;
  assert.equal(dem.width, width);
  assert.equal(dem.height, height);
  close(dem.bounds.west, lonW, 1e-9, 'west');
  close(dem.bounds.north, latN, 1e-9, 'north');
  close(dem.bounds.east, lonW + width * d, 1e-9, 'east');
  close(dem.bounds.south, latN - height * d, 1e-9, 'south');
  assert.ok(Number.isNaN(dem.data[0]), 'nodata pixel becomes NaN');
  assert.equal(dem.missing, 1);
}

for (const name of ['plain-f32.tif', 'deflate-pred3-tiled.tif', 'point-f32.tif']) {
  test(`reads ${name}`, async () => {
    const dem = await load(name);
    checkGeo(dem);
    close(sum(dem), expected.sum_f32, 1e-3, 'sum');
    close(dem.max, expected.max, 1e-4, 'max');
    const p = expected.peak;
    close(dem.data[p.row * dem.width + p.col], p.z, 1e-4, 'peak');
  });
}

for (const name of ['lzw-pred2-int16.tif', 'deflate-bigendian-int16.tif']) {
  test(`reads ${name}`, async () => {
    const dem = await load(name);
    checkGeo(dem);
    assert.equal(sum(dem), expected.sum_i16);
  });
}

test('reads an ESRI ASCII grid', async () => {
  const dem = await load('hill.asc');
  checkGeo(dem);
  close(sum(dem), expected.sum_f32, 0.2, 'sum');
});

test('refuses projected rasters with a fix', async () => {
  await assert.rejects(load('projected.tif'), /gdalwarp -t_srs EPSG:4326/);
});

test('refuses files that are not elevation data', async () => {
  await assert.rejects(T.readGeoTIFF(new ArrayBuffer(16)), /Not a TIFF/);
  assert.throws(() => T.readAsciiGrid('hello'), /Not an ESRI ASCII grid/);
});

test('bilinear sample hits pixel centres and blends between them', async () => {
  const dem = await load('plain-f32.tif');
  const p = expected.peak;
  const lat = dem.lat0 - p.row * dem.dLat;
  const lon = dem.lon0 + p.col * dem.dLon;
  close(T.sample(dem, lat, lon), p.z, 1e-4, 'centre');
  const a = dem.data[p.row * dem.width + p.col];
  const b = dem.data[p.row * dem.width + p.col + 1];
  close(T.sample(dem, lat, lon + dem.dLon / 2), (a + b) / 2, 1e-4, 'half way');
  assert.ok(Number.isNaN(T.sample(dem, lat, dem.bounds.east + 0.01)), 'outside is NaN');
});

test('local frame round trips and has the right scale', () => {
  const f = T.makeFrame(37.5, 127.0, 8000);
  const c = f.toLocal(37.5, 127.0);
  close(c.x, 4000, 1e-9, 'centre x');
  close(c.y, 4000, 1e-9, 'centre y');
  const p = f.toLatLon(1234, 6789);
  const back = f.toLocal(p.lat, p.lon);
  close(back.x, 1234, 1e-6, 'x');
  close(back.y, 6789, 1e-6, 'y');
  // One degree of latitude is about 111.2 km.
  close(f.toLocal(38.5, 127.0).y - c.y, 111195, 5, 'degree of latitude');
  // A degree of longitude shrinks with cos(latitude).
  close(f.toLocal(37.5, 128.0).x - c.x, 111195 * Math.cos((37.5 * Math.PI) / 180), 5, 'degree of longitude');
});

test('grid elevation and hillshade over the hill', async () => {
  const dem = await load('deflate-pred3-tiled.tif');
  const f = T.makeFrame(dem.center.lat, dem.center.lon, 1200);
  const g = T.gridElevation(dem, f, 24);
  assert.equal(g.z.length, 24 * 24);
  let max = -Infinity;
  for (const v of g.z) if (v > max) max = v;
  assert.ok(max > 450 && max <= expected.max + 1e-3, `grid max ${max}`);
  const h = T.hillshade(g);
  for (const v of h) assert.ok(Number.isNaN(v) || (v >= 0 && v <= 1));
  // Flat ground at 45 degree sun gives sin(45°).
  const flat = T.hillshade({ n: 3, cell: 10, z: new Float32Array(9).fill(50) });
  close(flat[4], Math.SQRT1_2, 1e-6, 'flat shade');
});

test('LZW decoder handles the KwKwK case', () => {
  // Codes 256 (clear), 65 'A', 258 (not yet defined: AA), 257 (end), 9 bits each.
  const codes = [256, 65, 258, 257];
  const bits = codes.map((c) => c.toString(2).padStart(9, '0')).join('').padEnd(40, '0');
  const bytes = new Uint8Array(5);
  for (let i = 0; i < 5; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  assert.deepEqual(Array.from(T.lzwDecode(bytes, 3)), [65, 65, 65]);
});

test('synthetic example terrain is centred, sized and shaped as described', () => {
  const dem = T.syntheticDem({ centerLat: 0, centerLon: 0, size: 12000 });
  close(dem.center.lat, 0, 1e-3, 'centre lat');
  close(dem.center.lon, 0, 1e-3, 'centre lon');
  const f = T.makeFrame(0, 0, 12000);
  const ne = f.toLocal(dem.bounds.north, dem.bounds.east);
  assert.ok(ne.x > 11900 && ne.y > 11900, 'covers the requested size');
  const ll = (ex, ny) => f.toLatLon(6000 + ex, 6000 + ny);
  const valley = ll(0, 0);
  const ridge = ll(0, 2500);
  close(T.sample(dem, valley.lat, valley.lon), 120, 1, 'valley floor');
  close(T.sample(dem, ridge.lat, ridge.lon), 570, 2, 'ridge top');
});

test('downsample, pack and unpack keep positions and heights', () => {
  // A 6 x 6 plane rising 10 m per cell eastwards, 1/3600 degree cells.
  const d = 1 / 3600;
  const w = 6;
  const data = new Float32Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) data[j * w + i] = 100 + 10 * i;
  const dem = T.finish({ width: w, height: w, data, nodata: null, lon0: 127 + d / 2, lat0: 38 - d / 2, dLon: d, dLat: d, notes: [] });
  const small = T.downsample(dem, 3);
  assert.equal(small.width, 2);
  assert.ok(Math.abs(small.data[0] - 110) < 1e-6 && Math.abs(small.data[1] - 140) < 1e-6);
  const { meta, data: packed } = T.packGrid(small);
  const back = T.unpackGrid(meta, packed);
  // Same height at the same place, from the full and the reduced grid.
  const lat = 38 - 2.5 * d;
  const lon = 127 + 1.5 * d;
  assert.ok(Math.abs(T.sample(dem, lat, lon) - T.sample(back, lat, lon)) < 1);
  assert.deepEqual([back.bounds.west, back.bounds.north].map((v) => +v.toFixed(9)), [127, 38]);
});

test('tiles covering a map and their Copernicus names', () => {
  const f = T.makeFrame(37.9995, 126.9995, 4000);
  assert.deepEqual(T.tilesCovering(f), [{ lat: 37, lon: 126 }, { lat: 37, lon: 127 }, { lat: 38, lon: 126 }, { lat: 38, lon: 127 }]);
  assert.equal(T.copernicusName(37, 126), 'Copernicus_DSM_COG_10_N37_00_E126_00_DEM');
  assert.equal(T.copernicusName(-3, -60), 'Copernicus_DSM_COG_10_S03_00_W060_00_DEM');
});

test('merged neighbouring tiles read the same as each tile alone', () => {
  const make = (south, west, f) => {
    const n = 30;
    const d = 1 / n;
    const data = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[j * n + i] = f(south + 1 - (j + 0.5) * d, west + (i + 0.5) * d);
    return T.finish({ width: n, height: n, data, nodata: null, lon0: west + d / 2, lat0: south + 1 - d / 2, dLon: d, dLat: d, notes: [] });
  };
  const f = (lat, lon) => 50 * lat + 20 * lon;
  const a = make(37, 126, f);
  const b = make(37, 127, f);
  const sea = T.seaTile(38, 126, 30);
  const m = T.mergeElevation([a, b, sea]);
  for (const [lat, lon] of [[37.5, 126.5], [37.5, 127.5], [37.2, 126.99]]) assert.ok(Math.abs(T.sample(m, lat, lon) - f(lat, lon)) < 1, `${lat},${lon}`);
  assert.equal(T.sample(m, 38.5, 126.5), 0);
});

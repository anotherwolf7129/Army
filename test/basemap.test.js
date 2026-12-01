'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../basemap.js');
const T = require('../terrain.js');

test('tile coordinates round trip', () => {
  for (const [lat, lon] of [[37.5665, 126.978], [0, 0], [-33.9, 151.2], [64.1, -21.9]]) {
    for (const z of [3, 12, 17]) {
      assert.ok(Math.abs(B.tileLat(B.tileY(lat, z), z) - lat) < 1e-9);
      assert.ok(Math.abs(B.tileLon(B.tileX(lon, z), z) - lon) < 1e-9);
    }
  }
  // Seoul City Hall at zoom 12 is in tile x 3492, y 1586 (OpenStreetMap numbering).
  assert.equal(Math.floor(B.tileX(126.978, 12)), 3492);
  assert.equal(Math.floor(B.tileY(37.5665, 12)), 1586);
});

test('zoom matches the screen: about one tile pixel per screen pixel', () => {
  // 8 km over 760 px is 10.5 m per pixel. At 37.5° that needs zoom 14 (7.6 m/px)
  // rather than 13 (15.2 m/px, blurry).
  assert.equal(B.chooseZoom(37.5, 8000 / 760), 14);
  assert.equal(B.chooseZoom(37.5, 16000 / 760), 13);
  assert.equal(B.chooseZoom(37.5, 0.01, 19), 19);
});

test('tiles cover the whole map with no gaps', () => {
  for (const size of [4000, 8000, 16000]) {
    const frame = T.makeFrame(37.5665, 126.978, size);
    const css = 760;
    const { tiles, zoom } = B.tilesFor('osm', frame, css);
    assert.ok(tiles.length > 0 && tiles.length <= 64, `${tiles.length} tiles`);
    assert.ok(Number.isInteger(zoom));
    for (const t of tiles) assert.match(t.url, /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
    // Sample points across the map: each must fall inside some tile.
    for (let i = 0; i <= 20; i++) {
      for (let j = 0; j <= 20; j++) {
        const x = (i / 20) * css;
        const y = (j / 20) * css;
        const hit = tiles.some((t) => x >= t.left - 0.5 && x <= t.left + t.width + 0.5 && y >= t.top - 0.5 && y <= t.top + t.height + 0.5);
        assert.ok(hit, `point ${x},${y} uncovered at size ${size}`);
      }
    }
    // Neighbouring tiles meet: widths agree with their spacing to a fraction of a pixel.
    const row = tiles.filter((t) => Math.abs(t.top - tiles[0].top) < 1e-6).sort((a, b) => a.left - b.left);
    for (let k = 1; k < row.length; k++) assert.ok(Math.abs(row[k - 1].left + row[k - 1].width - row[k].left) < 0.05);
  }
});

test('keyed providers wait for a key and put it in the address', () => {
  const frame = T.makeFrame(37.5665, 126.978, 8000);
  assert.equal(B.tilesFor('vworld', frame, 760).missingKey, true);
  const { tiles } = B.tilesFor('vworldSat', frame, 760, { key: 'ABC' });
  assert.match(tiles[0].url, /^https:\/\/api\.vworld\.kr\/req\/wmts\/1\.0\.0\/ABC\/Satellite\/\d+\/\d+\/\d+\.jpeg$/);
});

test('OpenStreetMap search results are read', async () => {
  const fake = async (url) => {
    assert.match(url, /nominatim\.openstreetmap\.org\/search\?format=jsonv2/);
    assert.match(url, /q=%EC%84%9C%EC%9A%B8%EC%8B%9C%EC%B2%AD/); // 서울시청
    return { ok: true, json: async () => [{ display_name: '서울특별시청', lat: '37.5663', lon: '126.9779' }, { display_name: 'bad', lat: 'x', lon: '1' }] };
  };
  const r = await B.searchPlaces('osm', '서울시청', { fetchImpl: fake });
  assert.deepEqual(r, [{ name: '서울특별시청', lat: 37.5663, lon: 126.9779 }]);
  assert.deepEqual(await B.searchPlaces('osm', '  '), []);
});

test('exact place names come before shops that carry the name', () => {
  // Order as VWorld returned it for 강릉역 on 2026-12-01.
  const r = B.rankResults(
    [
      { name: '강릉역 옹막, 강원 강릉시 중기2길 9 1층', lat: 37.7631, lon: 128.8992 },
      { name: '워시프렌즈 셀프빨래방 강릉역 포남점, 강원 강릉시 강릉대로 337-5', lat: 37.7663, lon: 128.9061 },
      { name: '강릉역, 강원특별자치도 강릉시 교동 118-5', lat: 37.7626, lon: 128.9025 },
      { name: '강릉역, 강원특별자치도 강릉시 용지로 176', lat: 37.76399, lon: 128.89997 },
      { name: '강릉역, 강원특별자치도 강릉시 용지로 176', lat: 37.76399, lon: 128.89997 },
    ],
    '강릉역',
  );
  assert.deepEqual(r.map((x) => x.name.split(',')[0]), ['강릉역', '강릉역', '강릉역 옹막', '워시프렌즈 셀프빨래방 강릉역 포남점']);
});

test('large windows on high density screens still get a map', () => {
  // Reported: a 600 px map on a Retina screen asked for about 100 tiles,
  // went over the limit and showed no map at all.
  for (const size of [4000, 8000, 16000]) {
    for (const [css, ratio] of [[600, 2], [760, 2], [1200, 2], [366, 3]]) {
      const frame = T.makeFrame(37.5663, 126.9779, size);
      const { tiles, zoom } = B.tilesFor('osm', frame, css, { pixelRatio: ratio });
      assert.ok(tiles.length > 0 && tiles.length <= 64, `${size} m, ${css} px x${ratio}: ${tiles.length} tiles`);
      // Still covers the whole map.
      const minLeft = Math.min(...tiles.map((t) => t.left));
      const maxRight = Math.max(...tiles.map((t) => t.left + t.width));
      assert.ok(minLeft <= 0.5 && maxRight >= css - 0.5, `coverage at zoom ${zoom}`);
    }
  }
});

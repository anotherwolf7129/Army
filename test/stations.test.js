'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../stations.js');
const Wind = require('../wind.js');

const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f));

test('times parse in the clock they are written in', () => {
  const a = S.parseTime('2026-11-30 14:05');
  assert.equal(S.parseTime('202611301405'), a);
  assert.equal(S.parseTime('2026/11/30 14:05:00'), a);
  assert.equal(S.formatTime(a), '2026-11-30 14:05');
  assert.ok(Number.isNaN(S.parseTime('soon')));
});

test('EUC-KR files with Korean KMA headers are read, gust columns ignored', () => {
  const obs = S.parseTable(S.decodeText(fx('stations_obs_euckr.csv')), 'obs');
  assert.equal(obs.hasWind, true);
  assert.equal(obs.observations.length, 45); // 46 rows, one missing value (-99) skipped
  assert.equal(obs.observations[0].windFrom, 270); // 풍향, not 최대순간풍향
  assert.equal(obs.observations[0].windSpeed, 3);
  assert.match(obs.notes.join(' '), /1 row/);
  const sites = S.parseTable(S.decodeText(fx('stations_sites_euckr.csv')), 'sites');
  assert.equal(sites.sites.length, 4);
});

test('station position follows the relocation history', () => {
  const sites = S.parseTable(S.decodeText(fx('stations_sites_euckr.csv'))).sites;
  assert.equal(S.siteAt(sites, '901', S.parseTime('2015-06-01')).lat, 0.1);
  assert.equal(S.siteAt(sites, '901', S.parseTime('2026-11-30 14:00')).lon, -0.03);
  assert.equal(S.siteAt(sites, '999', 0), null);
});

test('winds are averaged over the window before the report time', () => {
  const data = S.combine([
    S.parseTable(S.decodeText(fx('stations_obs_euckr.csv'))),
    S.parseTable(S.decodeText(fx('stations_sites_euckr.csv'))),
  ]);
  const { stations, missing } = S.stationWinds(data, { time: S.parseTime('2026-11-30 14:12'), window: 10 });
  assert.deepEqual(missing, []);
  assert.equal(stations.length, 3);
  const s1 = stations.find((s) => s.id === '901');
  assert.equal(s1.count, 10); // 14:03 to 14:12
  assert.ok(Math.abs(s1.windFrom - 270) < 1e-9);
  assert.ok(Math.abs(s1.windSpeed - 3) < 1e-9);
  assert.equal(s1.lon, -0.03);
});

test('a wind that swings around keeps its speed but shows low steadiness', () => {
  const text = 'stn,time,wd,ws,lat,lon\n1,202601010000,0,2,0,0\n1,202601010001,180,2,0,0\n';
  const { stations } = S.stationWinds(S.combine([S.parseTable(text)]), { time: S.parseTime('202601010001'), window: 10 });
  assert.equal(stations[0].windSpeed, 2);
  assert.ok(stations[0].steadiness < 1e-9);
});

test('interpolation matches each station at its own cell and stays between them', () => {
  const st = [
    { x: 500, y: 500, windFrom: 270, windSpeed: 4 },
    { x: 7500, y: 7500, windFrom: 180, windSpeed: 2 },
  ].map((s) => {
    const phi = ((s.windFrom + 180) * Math.PI) / 180;
    return { ...s, u: s.windSpeed * Math.sin(phi), v: s.windSpeed * Math.cos(phi) };
  });
  const n = 16;
  const cell = 500;
  const g = S.interpolate(st, n, cell);
  const k0 = 0 * n + 0; // cell centre (250, 250), nearest the first station
  assert.ok(g.u[k0] > 3.5 && Math.abs(g.v[k0]) < 0.6, 'west wind blows east near station 1');
  const k1 = (n - 1) * n + (n - 1);
  assert.ok(g.v[k1] > 1.5 && Math.abs(g.u[k1]) < 0.6, 'south wind blows north near station 2');
  const mid = S.windAtPoint(st, 4000, 4000);
  assert.ok(mid.windFrom > 180 && mid.windFrom < 270);
  assert.ok(mid.windSpeed > 2 && mid.windSpeed < 4);
});

test('a uniform station field gives the same wind as one typed wind', () => {
  const n = 24;
  const cell = 8000 / n;
  const z = new Float64Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z[j * n + i] = 300 * Math.exp(-(((i - 12) ** 2 + (j - 12) ** 2) / 20));
  const phi = ((250 + 180) * Math.PI) / 180;
  const base = { u: new Float64Array(n * n).fill(3 * Math.sin(phi)), v: new Float64Array(n * n).fill(3 * Math.cos(phi)) };
  for (const off of [0, 12]) {
    const a = Wind.solveWind({ z, n, cell, depth: 300, windFrom: 250 + off, windSpeed: 3 });
    const b = Wind.solveWind({ z, n, cell, depth: 300, base, rotate: off });
    for (let k = 0; k < n * n; k++) {
      assert.ok(Math.abs(a.u[k] - b.u[k]) < 1e-9 && Math.abs(a.v[k] - b.v[k]) < 1e-9, `offset ${off} cell ${k}`);
    }
  }
});

test('a varying station field is made mass consistent on flat ground', () => {
  const n = 32;
  const cell = 250;
  const base = { u: new Float64Array(n * n), v: new Float64Array(n * n) };
  // Converging winds: from the west on the left half, from the east on the right.
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) base.u[j * n + i] = i < n / 2 ? 3 : -3;
  const f = Wind.solveWind({ n, cell, depth: 500, base });
  assert.ok(f.divMax < 1e-4, `divMax ${f.divMax}`);
  // The air that meets in the middle has to go somewhere: north or south.
  const near = (n / 2) * n + n / 2 - 2; // just west of where the winds meet
  assert.ok(Math.abs(f.u[near]) < 1, `u ${f.u[near]}`);
  assert.ok(f.v[3 * n + n / 2 - 2] < -2 && f.v[(n - 3) * n + n / 2 - 2] > 2, 'it leaves to the south and the north');
  const tr = Wind.terrainTransport({ windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open' }, { n, cell }, { depth: 500, base });
  assert.equal(tr.kind, 'stations');
  assert.ok(tr.source({ x: 1000, y: 4000, q: 100 }, 0).at({ x: 2500, y: 4000 }) > 0);
});

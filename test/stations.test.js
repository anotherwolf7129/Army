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
  assert.match(obs.notes.join(' '), /1 reading/);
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

// Real KMA API Hub output, 30 Nov 2022 08:51 to 09:00 KST, five public stations
// in central Seoul. Copied unchanged (checked by SHA-256 against the API).
const kma = (f) => S.parseTable(S.decodeText(fx('kma/' + f)), f);

test('real KMA AWS minute data and station list are read', () => {
  const obs = kma('aws_min_202211300900.txt');
  assert.equal(obs.observations.length, 50);
  const first = obs.observations[0];
  assert.deepEqual([first.id, first.time, first.windFrom, first.windSpeed], ['108', S.parseTime('202211300851'), 262.3, 2.5]);
  const sites = kma('stn_inf_aws_20221130.txt').sites;
  assert.equal(sites.length, 5);
  const seoul = sites.find((s) => s.id === '108');
  assert.equal(seoul.lat, 37.57142);
  assert.equal(seoul.lon, 126.9658);
  assert.equal(seoul.name, '서울');
});

test('our 10 minute wind matches KMA own 10 minute wind and the hourly report', () => {
  const data = S.combine([kma('aws_min_202211300900.txt'), kma('stn_inf_aws_20221130.txt')]);
  const { stations } = S.stationWinds(data, { time: S.parseTime('202211300900'), window: 10 });
  assert.equal(stations.length, 5);
  const seoul = stations.find((s) => s.id === '108');
  assert.equal(seoul.count, 10);
  // KMA's own 10 minute mean at 09:00 in the same file: WD10 280.1, WS10 4.1.
  assert.ok(Math.abs(seoul.windFrom - 280.1) < 5, `direction ${seoul.windFrom}`);
  assert.ok(Math.abs(seoul.windSpeed - 4.1) < 0.1, `speed ${seoul.windSpeed}`);
  // The synoptic hourly report for the same station and time: 27 (tens of degrees), 4.1 m/s.
  const hr = kma('asos_hr_202211300900_108.txt');
  assert.equal(hr.observations.length, 1);
  assert.equal(hr.observations[0].windFrom, 270);
  assert.equal(hr.observations[0].windSpeed, 4.1);
  assert.ok(Math.abs(seoul.windFrom - 270) < 20);
});

test('a KMA direction of 360 means calm', () => {
  const text = '# YYMMDDHHMI STN WD1 WS1\n202211300900 1 360.0 0.3\n202211300900 2 0.0 3.0\n';
  const o = S.parseTable(text).observations;
  assert.equal(o[0].windSpeed, 0);
  assert.equal(o[1].windFrom, 0);
  assert.equal(o[1].windSpeed, 3);
});

test('station height is read from the KMA list and passed through', () => {
  const data = S.combine([kma('aws_min_202211300900.txt'), kma('stn_inf_aws_20221130.txt')]);
  const { stations } = S.stationWinds(data, { time: S.parseTime('202211300900'), window: 10 });
  assert.equal(stations.find((s) => s.id === '419').elev, 267.05);
  assert.equal(stations.find((s) => s.id === '108').elev, 85.67);
});

test('cloud cover and cloud height are read from KMA hourly data', () => {
  const rows = S.parseCloud(S.decodeText(fx('kma/asos_hr_202211300900_108.txt')));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, '108');
  assert.equal(rows[0].cloud, 0); // clear, with a full hour of sunshine (SS 1.0)
  assert.ok(Number.isNaN(rows[0].ceilingM)); // no cloud base given (-9)
  assert.equal(rows[0].windSpeed, 4.1);
  assert.ok(Math.abs(rows[0].radiation - 130.6) < 0.1); // SI 0.47 MJ/m2 over the hour
  // The relay's short form, read by name.
  const short = S.parseCloud('# TM STN WS CA_TOT CH_MIN SI\n202211300900 108 4.1 7 12 1.8\n202211300900 119 2.0 -9 -9 -9\n');
  assert.equal(short[0].radiation, 500);
  assert.ok(Number.isNaN(short[1].radiation));
  assert.deepEqual([short[0].cloud, short[0].ceilingM], [7, 1200]);
  assert.ok(Number.isNaN(short[1].cloud));
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../stability.js');

const utc = (iso) => Date.parse(iso) / 60000; // ISO with offset -> UTC minutes
const SEOUL = [37.5714, 126.9658];

test('sun altitude: equinox noon and midnight', () => {
  // At the March equinox the noon sun stands about 90 - latitude above the horizon.
  const noon = S.solarAltitude(...SEOUL, utc('2026-03-20T12:32:00+09:00'));
  assert.ok(Math.abs(noon - (90 - SEOUL[0])) < 1, `noon ${noon}`);
  assert.ok(S.solarAltitude(...SEOUL, utc('2026-03-21T00:30:00+09:00')) < -40);
  // Summer solstice noon: 90 - 37.57 + 23.44 = 75.9 degrees.
  assert.ok(Math.abs(S.solarAltitude(...SEOUL, utc('2026-06-21T12:32:00+09:00')) - 75.9) < 0.5);
});

test('sunrise and sunset in Seoul on 1 December', () => {
  // Seoul, early December: sunrise about 07:25 KST, sunset about 17:15 KST.
  const t = S.sunTimes(...SEOUL, utc('2026-12-01T03:00:00Z'));
  const kst = (m) => ((m + 540) % 1440 + 1440) % 1440;
  const rise = kst(t.sunrise);
  const set = kst(t.sunset);
  assert.ok(Math.abs(rise - (7 * 60 + 25)) < 12, `sunrise ${Math.floor(rise / 60)}:${Math.round(rise % 60)}`);
  assert.ok(Math.abs(set - (17 * 60 + 15)) < 12, `sunset ${Math.floor(set / 60)}:${Math.round(set % 60)}`);
});

test('Turner night runs from an hour before sunset to an hour after sunrise', () => {
  assert.equal(S.isTurnerNight(...SEOUL, utc('2026-12-01T12:00:00+09:00')), false);
  assert.equal(S.isTurnerNight(...SEOUL, utc('2026-12-01T16:45:00+09:00')), true); // within an hour of sunset
  assert.equal(S.isTurnerNight(...SEOUL, utc('2026-12-01T08:00:00+09:00')), true); // within an hour of sunrise
  assert.equal(S.isTurnerNight(...SEOUL, utc('2026-12-01T09:00:00+09:00')), false);
  assert.equal(S.isTurnerNight(...SEOUL, utc('2026-12-01T23:00:00+09:00')), true);
});

test('Table 6-4 corners and edges', () => {
  assert.equal(S.turnerClassNumber(0.5, 4), 1);
  assert.equal(S.turnerClassNumber(0.5, -2), 7);
  assert.equal(S.turnerClassNumber(6.5, 4), 3);
  assert.equal(S.turnerClassNumber(6.5, -2), 4);
  assert.equal(S.turnerClassNumber(2.0, -1), 5); // 4-5 knots
  assert.equal(S.turnerClassNumber(5.0, -2), 5); // 10 knots
  assert.equal(S.turnerClassNumber(5.7, -2), 4); // 11 knots
});

test('Table 6-6 net radiation index', () => {
  assert.equal(S.netRadiationIndex({ night: false, altitude: 40, cloud: 10, ceilingM: 1000 }).nri, 0);
  assert.equal(S.netRadiationIndex({ night: true, altitude: -30, cloud: 10, ceilingM: 1000 }).nri, 0);
  assert.equal(S.netRadiationIndex({ night: true, altitude: -30, cloud: 4, ceilingM: NaN }).nri, -2);
  assert.equal(S.netRadiationIndex({ night: true, altitude: -30, cloud: 5, ceilingM: 3000 }).nri, -1);
  assert.equal(S.netRadiationIndex({ night: false, altitude: 65, cloud: 5, ceilingM: 1000 }).nri, 4);
  assert.equal(S.netRadiationIndex({ night: false, altitude: 40, cloud: 6, ceilingM: 1500 }).nri, 1); // 3 - 2
  assert.equal(S.netRadiationIndex({ night: false, altitude: 40, cloud: 6, ceilingM: 3000 }).nri, 2); // 3 - 1
  assert.equal(S.netRadiationIndex({ night: false, altitude: 40, cloud: 10, ceilingM: 3000 }).nri, 1); // 3 - 1 - 1
  assert.equal(S.netRadiationIndex({ night: false, altitude: 20, cloud: 9, ceilingM: 1000 }).nri, 1); // 2 - 2 -> floor 1
  assert.equal(S.netRadiationIndex({ night: false, altitude: 40, cloud: 8, ceilingM: 6000 }).nri, 3); // high cloud, no change
});

test('whole method: clear calm night is G, used as F; sunny light wind is A; overcast is D', () => {
  const night = S.turner({ lat: SEOUL[0], lon: SEOUL[1], utcMinutes: utc('2026-12-01T02:00:00+09:00'), windMs: 0.5, cloud: 0, ceilingM: NaN });
  assert.equal(night.turner, 'G');
  assert.equal(night.cls, 'F');
  const sunny = S.turner({ lat: SEOUL[0], lon: SEOUL[1], utcMinutes: utc('2026-06-21T12:30:00+09:00'), windMs: 1.5, cloud: 2, ceilingM: NaN });
  assert.equal(sunny.cls, 'A');
  const grey = S.turner({ lat: SEOUL[0], lon: SEOUL[1], utcMinutes: utc('2026-06-21T12:30:00+09:00'), windMs: 1.5, cloud: 10, ceilingM: 800 });
  assert.equal(grey.cls, 'D');
  assert.equal(S.turner({ lat: 0, lon: 0, utcMinutes: 0, windMs: 2, cloud: -9, ceilingM: NaN }), null);
});

test('SRDT by day from measured sunlight (Table 6-7)', () => {
  assert.equal(S.srdtDay(1.5, 950), 'A');
  assert.equal(S.srdtDay(2.5, 800), 'B');
  assert.equal(S.srdtDay(4, 500), 'C');
  assert.equal(S.srdtDay(5.5, 700), 'C');
  assert.equal(S.srdtDay(7, 950), 'C-D');
  assert.equal(S.srdtDay(1, 100), 'D');
  // Seoul, 30 Nov 2022 09:00 KST: 0.47 MJ/m2 over the hour is 131 W/m2, so D.
  const m = S.measured({ lat: SEOUL[0], lon: SEOUL[1], utcMinutes: utc('2022-11-30T09:00:00+09:00'), windMs: 3.3, cloud: 0, ceilingM: NaN, radiationWm2: 130.6 });
  assert.equal(m.method, 'SRDT');
  assert.equal(m.cls, 'D');
  // At night the sunlight is ignored and Turner's cloud rule is used.
  const n = S.measured({ lat: SEOUL[0], lon: SEOUL[1], utcMinutes: utc('2022-11-30T23:00:00+09:00'), windMs: 1, cloud: 0, ceilingM: NaN, radiationWm2: 0 });
  assert.equal(n.method, 'Turner');
  assert.equal(n.cls, 'F');
});

/*
 * stability.js
 *
 * Air stability (Pasquill-Gifford class) from measured weather, by Turner's
 * method as set out in US EPA, Meteorological Monitoring Guidance for
 * Regulatory Modeling Applications, EPA-454/R-99-005 (2000), section 6.4.1,
 * Tables 6-4 to 6-6. Inputs are wind speed, total cloud cover in tenths, the
 * height of the lowest cloud, and the sun's altitude from the time and place.
 *
 * By day, when measured solar radiation is available, the solar radiation /
 * delta-T (SRDT) method of the same document (section 6.4.2, Table 6-7) is
 * used instead: it reads the class from measured radiation and wind, so it
 * does not have to guess the sunlight from the sun's angle and the clouds.
 * At night SRDT needs a vertical temperature difference, which weather
 * stations do not report, so Turner's cloud rule is used.
 *
 * Sun position: NOAA Global Monitoring Laboratory, "General Solar Position
 * Calculations" (fractional year, equation of time, declination, hour angle,
 * and 90.833 degrees for sunrise and sunset).
 *
 * No dependencies. Loads as a plain <script> (window.Stability) or with
 * require() in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Stability = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RAD = Math.PI / 180;

  // ---------------------------------------------------------------------------
  // Sun position (NOAA GML general solar position equations)
  // ---------------------------------------------------------------------------

  // `utcMinutes` is minutes since 1970-01-01 00:00 UTC. Longitude east positive.
  function sunParams(utcMinutes) {
    const d = new Date(utcMinutes * 60000);
    const start = Date.UTC(d.getUTCFullYear(), 0, 1);
    const dayOfYear = Math.floor((d.getTime() - start) / 86400000) + 1;
    const leap = (d.getUTCFullYear() % 4 === 0 && d.getUTCFullYear() % 100 !== 0) || d.getUTCFullYear() % 400 === 0;
    const hour = d.getUTCHours() + d.getUTCMinutes() / 60;
    const g = ((2 * Math.PI) / (leap ? 366 : 365)) * (dayOfYear - 1 + (hour - 12) / 24);
    const eqtime =
      229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const decl =
      0.006918 -
      0.399912 * Math.cos(g) +
      0.070257 * Math.sin(g) -
      0.006758 * Math.cos(2 * g) +
      0.000907 * Math.sin(2 * g) -
      0.002697 * Math.cos(3 * g) +
      0.00148 * Math.sin(3 * g);
    return { eqtime, decl, minuteOfDay: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 };
  }

  // Sun altitude above the horizon in degrees (no refraction).
  function solarAltitude(lat, lon, utcMinutes) {
    const { eqtime, decl, minuteOfDay } = sunParams(utcMinutes);
    const tst = minuteOfDay + eqtime + 4 * lon; // true solar time, minutes
    const ha = tst / 4 - 180;
    const cosZ = Math.sin(lat * RAD) * Math.sin(decl) + Math.cos(lat * RAD) * Math.cos(decl) * Math.cos(ha * RAD);
    return 90 - Math.acos(Math.max(-1, Math.min(1, cosZ))) / RAD;
  }

  // Sunrise and sunset for the UTC day containing `utcMinutes`, as minutes
  // since 1970 UTC. null in polar day or night.
  function sunTimes(lat, lon, utcMinutes) {
    const dayStart = Math.floor(utcMinutes / 1440) * 1440;
    const { eqtime, decl } = sunParams(dayStart + 720);
    const c = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl)) - Math.tan(lat * RAD) * Math.tan(decl);
    if (c < -1 || c > 1) return null;
    const H = Math.acos(c) / RAD;
    return {
      sunrise: dayStart + 720 - 4 * (lon + H) - eqtime,
      sunset: dayStart + 720 - 4 * (lon - H) - eqtime,
    };
  }

  // Turner counts as night from one hour before sunset to one hour after
  // sunrise. Checks the day before and after too, since in Korea sunrise
  // falls on the previous UTC day.
  function isTurnerNight(lat, lon, utcMinutes) {
    const alt = solarAltitude(lat, lon, utcMinutes);
    for (const day of [-1440, 0, 1440]) {
      const t = sunTimes(lat, lon, utcMinutes + day);
      if (!t) return alt < 0;
      if (utcMinutes >= t.sunrise + 60 && utcMinutes <= t.sunset - 60) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Turner's method (EPA-454/R-99-005, Tables 6-4, 6-5, 6-6)
  // ---------------------------------------------------------------------------

  // Table 6-4. Rows by wind speed (upper bound in m/s of each row), columns by
  // net radiation index 4, 3, 2, 1, 0, -1, -2. Class 1 = A ... 7 = G.
  const TURNER_TABLE = [
    { maxMs: 0.75, row: [1, 1, 2, 3, 4, 6, 7] }, // 0-1 knots
    { maxMs: 1.85, row: [1, 2, 2, 3, 4, 6, 7] }, // 2-3 knots
    { maxMs: 2.85, row: [1, 2, 3, 4, 4, 5, 6] }, // 4-5 knots
    { maxMs: 3.35, row: [2, 2, 3, 4, 4, 5, 6] }, // 6 knots
    { maxMs: 3.85, row: [2, 2, 3, 4, 4, 4, 5] }, // 7 knots
    { maxMs: 4.85, row: [2, 3, 3, 4, 4, 4, 5] }, // 8-9 knots
    { maxMs: 5.45, row: [3, 3, 4, 4, 4, 4, 5] }, // 10 knots
    { maxMs: 5.95, row: [3, 3, 4, 4, 4, 4, 4] }, // 11 knots
    { maxMs: Infinity, row: [3, 4, 4, 4, 4, 4, 4] }, // 12 knots and over
  ];
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const FT = 0.3048;
  const CEIL_LOW = 7000 * FT; // 2133.6 m
  const CEIL_MID = 16000 * FT; // 4876.8 m

  // Table 6-5.
  function insolationClass(altitudeDeg) {
    if (altitudeDeg > 60) return 4;
    if (altitudeDeg > 35) return 3;
    if (altitudeDeg > 15) return 2;
    return 1;
  }

  // Table 6-6. cloud: total cloud cover in tenths (0-10). ceilingM: height of
  // the lowest cloud in metres, or Infinity / NaN when there is none.
  function netRadiationIndex({ night, altitude, cloud, ceilingM }) {
    const ceil = Number.isFinite(ceilingM) ? ceilingM : Infinity;
    if (cloud >= 10 && ceil < CEIL_LOW) return { nri: 0, why: 'overcast with low cloud' };
    if (night) return cloud <= 4 ? { nri: -2, why: 'night, cloud 4/10 or less' } : { nri: -1, why: 'night, cloud over 4/10' };
    const ins = insolationClass(altitude);
    if (cloud <= 5) return { nri: ins, why: `sun ${Math.round(altitude)}° up, insolation class ${ins}` };
    let n = ins;
    if (ceil < CEIL_LOW) n -= 2;
    else if (ceil < CEIL_MID) n -= 1;
    if (cloud >= 10) n -= 1;
    n = Math.max(1, n);
    return { nri: n, why: `sun ${Math.round(altitude)}° up, insolation class ${ins} lowered for cloud` };
  }

  function turnerClassNumber(windMs, nri) {
    const col = 4 - nri; // nri 4 -> 0, -2 -> 6
    for (const r of TURNER_TABLE) if (windMs <= r.maxMs) return r.row[col];
    return TURNER_TABLE[TURNER_TABLE.length - 1].row[col];
  }

  // Everything together. Returns the letter class the plume model uses (G is
  // treated as F, as EPA does for regulatory modelling) and the steps taken.
  function turner({ lat, lon, utcMinutes, windMs, cloud, ceilingM }) {
    if (!Number.isFinite(cloud) || cloud < 0 || cloud > 10) return null;
    if (!Number.isFinite(windMs) || windMs < 0) return null;
    const altitude = solarAltitude(lat, lon, utcMinutes);
    const night = isTurnerNight(lat, lon, utcMinutes);
    const { nri, why } = netRadiationIndex({ night, altitude, cloud, ceilingM });
    const number = turnerClassNumber(windMs, nri);
    const letter = LETTERS[number - 1];
    return { cls: letter === 'G' ? 'F' : letter, turner: letter, number, nri, night, altitude, why };
  }

  // ---------------------------------------------------------------------------
  // SRDT daytime (EPA-454/R-99-005, Table 6-7)
  // ---------------------------------------------------------------------------

  // Rows by wind speed at about 10 m (< 2, 2-3, 3-5, 5-6, >= 6 m/s), columns by
  // solar radiation (>= 925, 675-925, 175-675, < 175 W/m2).
  const SRDT_DAY = [
    { maxMs: 2, row: ['A', 'A', 'B', 'D'] },
    { maxMs: 3, row: ['A', 'B', 'C', 'D'] },
    { maxMs: 5, row: ['B', 'B', 'C', 'D'] },
    { maxMs: 6, row: ['C', 'C', 'D', 'D'] },
    { maxMs: Infinity, row: ['C-D', 'D', 'D', 'D'] },
  ];

  function srdtDay(windMs, radiationWm2) {
    const col = radiationWm2 >= 925 ? 0 : radiationWm2 >= 675 ? 1 : radiationWm2 >= 175 ? 2 : 3;
    for (const r of SRDT_DAY) if (windMs < r.maxMs) return r.row[col];
    return SRDT_DAY[SRDT_DAY.length - 1].row[col];
  }

  // Best available: SRDT when the sun is up and radiation was measured,
  // otherwise Turner from cloud. radiationWm2 may be NaN.
  function measured({ lat, lon, utcMinutes, windMs, cloud, ceilingM, radiationWm2 }) {
    const altitude = solarAltitude(lat, lon, utcMinutes);
    if (altitude > 0 && Number.isFinite(radiationWm2) && radiationWm2 >= 0 && Number.isFinite(windMs)) {
      const cls = srdtDay(windMs, radiationWm2);
      return { cls, method: 'SRDT', altitude, night: false, why: `measured sunlight ${Math.round(radiationWm2)} W/m²` };
    }
    const t = turner({ lat, lon, utcMinutes, windMs, cloud, ceilingM });
    return t ? { ...t, method: 'Turner' } : null;
  }

  return { srdtDay, measured, SRDT_DAY, solarAltitude, sunTimes, isTurnerNight, insolationClass, netRadiationIndex, turnerClassNumber, turner, TURNER_TABLE };
});

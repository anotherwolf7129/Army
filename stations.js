/*
 * stations.js
 *
 * Wind from weather stations. Reads station observation files and station
 * lists, picks the observations for the time of the reports, averages them,
 * and spreads them over the map as a starting wind for wind.js.
 *
 * Built for Korea Meteorological Administration automatic weather station
 * (AWS) data, but any table with the right columns works:
 *
 *   station id, time, wind direction (degrees, from), wind speed (m/s)
 *   and, in the same file or a separate station list, latitude and longitude
 *
 * Column names are matched loosely, in Korean or English (지점, 일시, 풍향,
 * 풍속, 위도, 경도 or stn, time, wd, ws, lat, lon). Comma, tab and space
 * separated files are read, in UTF-8 or EUC-KR (the encoding of files
 * downloaded from the KMA data portal). A station list may hold several rows
 * for one station number with start and end dates, because KMA reuses a
 * number after a station moves. The row valid at the report time is used.
 *
 * KMA API Hub text output is read as it comes: AWS minute data
 * (nph-aws2_min, columns YYMMDDHHMI STN WD1 WS1 ...), the station list
 * (stn_inf.php, STN LON LAT ...) and synoptic hourly data (kma_sfctm2.php,
 * whose wind direction is in tens of degrees, 36 = north). In KMA data a
 * direction of 360 means calm, not north, and values of -50 or below mean
 * missing.
 *
 * Times are compared as written, with no time zone conversion, so the files
 * and the report time must use the same clock (KST for KMA data).
 *
 * No dependencies. Loads as a plain <script> (window.Stations) or with
 * require() in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Stations = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Reading files
  // ---------------------------------------------------------------------------

  // Bytes to text. UTF-8 if it decodes cleanly, otherwise EUC-KR.
  function decodeText(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
    } catch (e) {
      return new TextDecoder('euc-kr').decode(bytes);
    }
  }

  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '').replace(/\(.*?\)/g, '').replace(/[^0-9a-z가-힣_]/g, '');

  // For each field, names that count as an exact match, and Korean prefixes.
  // Gust columns (최대순간풍향, 최대순간풍속) must not be taken for the mean wind.
  const FIELDS = {
    id: ['지점', '지점번호', 'stn', 'stnid', 'stn_id', 'station', 'stationid', 'station_id', 'id', 'awsid'],
    name: ['지점명', 'stnnm', 'stn_ko', 'name', 'stationname'],
    time: ['일시', '관측시각', '관측일시', 'tm', 'time', 'datetime', 'date', 'obs_time', 'awsdt', 'yymmddhhmi', 'yyyymmddhhmi'],
    wd: ['풍향', '평균풍향', 'wd', 'wd10', 'wd1', 'wind_dir', 'winddir', 'winddirection', 'wind_direction', 'direction'],
    ws: ['풍속', '평균풍속', 'ws', 'ws10', 'ws1', 'wind_speed', 'windspeed', 'speed'],
    lat: ['위도', 'lat', 'latitude', 'lat_deg'],
    lon: ['경도', 'lon', 'lng', 'long', 'longitude', 'lon_deg'],
    elev: ['노장해발고도', '해발고도', '고도', 'ht', 'height', 'elevation', 'alt', 'altitude'],
    start: ['시작일', '시작일시', 'start', 'startdate', 'start_date', 'from'],
    end: ['종료일', '종료일시', 'end', 'enddate', 'end_date', 'to'],
  };

  function findColumns(header) {
    const names = header.map(norm);
    const cols = {};
    for (const [field, keys] of Object.entries(FIELDS)) {
      const i = names.findIndex((n) => keys.includes(n));
      if (i >= 0) cols[field] = i;
    }
    return cols;
  }

  function splitLine(line, sep) {
    if (sep === ',') {
      const out = [];
      let cur = '';
      let q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else if (ch === '"') q = false;
          else cur += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') {
          out.push(cur.trim());
          cur = '';
        } else cur += ch;
      }
      out.push(cur.trim());
      return out;
    }
    return line.trim().split(sep === '\t' ? '\t' : /\s+/).map((v) => v.trim());
  }

  // Times to minutes since 1970 in the clock they were written in. Accepts
  // 2026-11-30 14:05, 2026/11/30 14:05:00, 202611301405, 20261130 and similar.
  function parseTime(v) {
    if (v === undefined || v === null) return NaN;
    const s = String(v).trim();
    if (!s) return NaN;
    let m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?$/);
    if (!m) m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/);
    if (!m) return NaN;
    const [, y, mo, d, h = '0', mi = '0'] = m;
    return Date.UTC(+y, +mo - 1, +d, +h, +mi) / 60000;
  }

  function formatTime(min) {
    if (!Number.isFinite(min)) return '';
    const d = new Date(min * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }

  const num = (v) => {
    if (v === undefined || v === null || String(v).trim() === '') return NaN;
    const x = Number(String(v).trim());
    return Number.isFinite(x) ? x : NaN;
  };

  // Parse one table. Returns { observations, sites, notes }. Header is the
  // first line (a leading # is allowed) whose columns include an id and
  // either a wind or a position.
  function parseTable(text, fileName = '') {
    const lines = text.split(/\r?\n/);
    const notes = [];
    let headerAt = -1;
    let sep = ',';
    let cols = null;
    for (let i = 0; i < Math.min(lines.length, 60); i++) {
      const raw = lines[i].replace(/^#\s*/, '');
      if (!raw.trim()) continue;
      for (const s of [',', '\t', ' ']) {
        const c = findColumns(splitLine(raw, s));
        const useful = c.id !== undefined && ((c.wd !== undefined && c.ws !== undefined) || (c.lat !== undefined && c.lon !== undefined));
        if (useful) {
          headerAt = i;
          sep = s;
          cols = c;
          break;
        }
      }
      if (cols) break;
    }
    if (!cols) {
      throw new Error(
        `${fileName || 'File'}: no header with a station column and either wind (direction and speed) or position (latitude and longitude) was found.`,
      );
    }
    const observations = [];
    const sites = [];
    const hasWind = cols.wd !== undefined && cols.ws !== undefined;
    // KMA synoptic hourly files (kma_sfctm2.php) give direction in tens of
    // degrees. They are the files with gust columns (GST) beside WD and WS.
    const headerNames = splitLine(lines[headerAt].replace(/^#\s*/, ''), sep).map(norm);
    const dirScale = hasWind && headerNames[cols.wd] === 'wd' && headerNames.includes('gst') ? 10 : 1;
    if (dirScale === 10) notes.push('Read as KMA hourly data, wind direction in tens of degrees.');
    const hasPos = cols.lat !== undefined && cols.lon !== undefined;
    let bad = 0;
    for (let i = headerAt + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const f = splitLine(line, sep);
      const id = (f[cols.id] || '').trim();
      if (!id) continue;
      const name = cols.name !== undefined ? f[cols.name] : '';
      const lat = hasPos ? num(f[cols.lat]) : NaN;
      const lon = hasPos ? num(f[cols.lon]) : NaN;
      if (hasPos && Number.isFinite(lat) && Number.isFinite(lon)) {
        sites.push({
          id,
          name,
          lat,
          lon,
          elev: cols.elev !== undefined ? num(f[cols.elev]) : NaN,
          start: cols.start !== undefined ? parseTime(f[cols.start]) : NaN,
          end: cols.end !== undefined ? parseTime(f[cols.end]) : NaN,
        });
      }
      if (hasWind) {
        const time = cols.time !== undefined ? parseTime(f[cols.time]) : NaN;
        const wdRaw = num(f[cols.wd]);
        let ws = num(f[cols.ws]);
        // KMA marks missing values with large negatives such as -9 or -99.9.
        if (!Number.isFinite(wdRaw) || !Number.isFinite(ws) || ws < 0 || ws > 75 || wdRaw < 0 || wdRaw * dirScale > 360) {
          bad++;
          continue;
        }
        const wd = wdRaw * dirScale;
        // KMA writes 360 for calm (north is 0). Calm hourly reports are 0 with no speed.
        if (dirScale === 1 && wd === 360) ws = 0;
        observations.push({ id, name, time, windFrom: wd % 360, windSpeed: ws, lat, lon });
      }
    }
    if (bad) notes.push(`${bad} reading${bad === 1 ? '' : 's'} with no wind (missing, or a station without a wind sensor) skipped.`);
    if (hasWind && cols.time === undefined) notes.push('No time column, so every row is treated as current.');
    return { observations, sites, notes, hasWind, hasPos };
  }

  // Combine any number of parsed tables.
  function combine(tables) {
    const observations = [];
    const sites = [];
    const notes = [];
    for (const t of tables) {
      observations.push(...t.observations);
      sites.push(...t.sites);
      notes.push(...t.notes);
    }
    return { observations, sites, notes };
  }

  // ---------------------------------------------------------------------------
  // Choosing and averaging
  // ---------------------------------------------------------------------------

  // Where a station was at a given time.
  function siteAt(sites, id, time) {
    const rows = sites.filter((s) => s.id === id);
    if (!rows.length) return null;
    if (!Number.isFinite(time)) return rows[rows.length - 1];
    const valid = rows.filter((s) => (!Number.isFinite(s.start) || s.start <= time) && (!Number.isFinite(s.end) || time <= s.end + 1439));
    return valid.length ? valid[valid.length - 1] : null;
  }

  // Wind at each station for the time of the reports: the vector average of
  // observations in the `window` minutes up to `time`. Without a time, every
  // observation of the station is averaged.
  function stationWinds(data, { time = NaN, window = 10 } = {}) {
    const byId = new Map();
    for (const o of data.observations) {
      if (Number.isFinite(time) && Number.isFinite(o.time) && (o.time > time || o.time <= time - window)) continue;
      if (!byId.has(o.id)) byId.set(o.id, []);
      byId.get(o.id).push(o);
    }
    const out = [];
    const missing = [];
    for (const [id, obs] of byId) {
      let u = 0;
      let v = 0;
      let speed = 0;
      for (const o of obs) {
        const phi = ((o.windFrom + 180) * Math.PI) / 180;
        u += o.windSpeed * Math.sin(phi);
        v += o.windSpeed * Math.cos(phi);
        speed += o.windSpeed;
      }
      u /= obs.length;
      v /= obs.length;
      speed /= obs.length;
      const first = obs[0];
      let lat = first.lat;
      let lon = first.lon;
      let name = first.name;
      const s = siteAt(data.sites, id, Number.isFinite(time) ? time : first.time);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        if (!s) {
          missing.push(id);
          continue;
        }
        lat = s.lat;
        lon = s.lon;
      }
      if (s) name = name || s.name;
      const elev = s ? s.elev : NaN;
      // Direction from the vector mean, speed as the mean of speeds, so that
      // shifting light wind is not mistaken for calm.
      const vecSpeed = Math.hypot(u, v);
      const windFrom = vecSpeed > 0 ? ((Math.atan2(u, v) * 180) / Math.PI + 180 + 360) % 360 : 0;
      out.push({
        id,
        name,
        lat,
        lon,
        elev,
        count: obs.length,
        windFrom,
        windSpeed: speed,
        // 1 when every observation pointed the same way, near 0 when the wind swung around.
        steadiness: speed > 0 ? vecSpeed / speed : 0,
        u,
        v,
      });
    }
    out.sort((a, b) => (a.id < b.id ? -1 : 1));
    return { stations: out, missing };
  }

  // ---------------------------------------------------------------------------
  // Spreading over the map
  // ---------------------------------------------------------------------------

  // Inverse distance weighting of the wind vectors onto an n × n grid of
  // cells of `cell` metres (row 0 south). Stations carry local x, y in
  // metres. Each wind keeps its full speed: the vector average sets the
  // direction and the mean speed sets the strength, so two stations blowing
  // opposite ways do not cancel to calm.
  function interpolate(stations, n, cell, { power = 2, minDistance = cell } = {}) {
    const N = n * n;
    const u = new Float64Array(N);
    const v = new Float64Array(N);
    const near = new Float64Array(N); // distance to the nearest station, metres
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) * cell;
        const y = (j + 0.5) * cell;
        let su = 0;
        let sv = 0;
        let sw = 0;
        let ss = 0;
        let dmin = Infinity;
        for (const s of stations) {
          const d = Math.max(minDistance, Math.hypot(s.x - x, s.y - y));
          dmin = Math.min(dmin, Math.hypot(s.x - x, s.y - y));
          const w = 1 / Math.pow(d, power);
          su += w * s.u;
          sv += w * s.v;
          ss += w * s.windSpeed;
          sw += w;
        }
        const k = j * n + i;
        const mu = su / sw;
        const mv = sv / sw;
        const m = Math.hypot(mu, mv);
        const sp = ss / sw;
        u[k] = m > 1e-9 ? (mu / m) * sp : 0;
        v[k] = m > 1e-9 ? (mv / m) * sp : 0;
        near[k] = dmin;
      }
    }
    return { u, v, near };
  }

  // Wind at one point from the stations, the same way.
  function windAtPoint(stations, x, y, { power = 2, minDistance = 1 } = {}) {
    let su = 0;
    let sv = 0;
    let ss = 0;
    let sw = 0;
    for (const s of stations) {
      const d = Math.max(minDistance, Math.hypot(s.x - x, s.y - y));
      const w = 1 / Math.pow(d, power);
      su += w * s.u;
      sv += w * s.v;
      ss += w * s.windSpeed;
      sw += w;
    }
    const mu = su / sw;
    const mv = sv / sw;
    const windFrom = Math.hypot(mu, mv) > 1e-9 ? ((Math.atan2(mu, mv) * 180) / Math.PI + 180 + 360) % 360 : 0;
    return { windFrom, windSpeed: ss / sw };
  }

  // ---------------------------------------------------------------------------
  // Cloud from KMA synoptic hourly data
  // ---------------------------------------------------------------------------

  // KMA synoptic (ASOS) hourly text from kma_sfctm2.php has 46 columns in a
  // fixed order (TM STN WD WS ... WW CA_TOT CA_MID CH_MIN CT ...). Names repeat
  // in its header (three GST, four RN), so columns are taken by position.
  // CA_TOT is total cloud in tenths, CH_MIN the lowest cloud base in hundreds
  // of metres. Negative values mean not observed. The relay sends a short
  // form with a header "TM STN WS CA_TOT CH_MIN", which is read by name.
  // SI is solar radiation over the hour ending at TM, in MJ/m2.
  const ASOS_COLS = { time: 0, id: 1, ws: 3, cloud: 25, cloudMid: 26, ceiling: 27, si: 34 };

  function parseCloud(text) {
    const lines = text.split(/\r?\n/);
    let named = null;
    const out = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) {
        const h = line.replace(/^#\s*/, '').split(/\s+/).map(norm);
        if (h.includes('ca_tot') && h.includes('ch_min')) named = { time: 0, id: h.indexOf('stn'), ws: h.indexOf('ws'), cloud: h.indexOf('ca_tot'), ceiling: h.indexOf('ch_min'), si: h.indexOf('si') };
        continue;
      }
      const f = line.split(/\s+/);
      const c = named || (f.length === 46 ? ASOS_COLS : null);
      if (!c || !/^\d{12}$/.test(f[c.time])) continue;
      const cloud = num(f[c.cloud]);
      const ceil = num(f[c.ceiling]);
      const ws = num(f[c.ws]);
      const si = c.si >= 0 ? num(f[c.si]) : NaN;
      out.push({
        id: f[c.id],
        time: parseTime(f[c.time]),
        cloud: Number.isFinite(cloud) && cloud >= 0 && cloud <= 10 ? cloud : NaN,
        ceilingM: Number.isFinite(ceil) && ceil >= 0 ? ceil * 100 : NaN,
        windSpeed: Number.isFinite(ws) && ws >= 0 ? ws : NaN,
        // Mean solar radiation over the hour, W/m2.
        radiation: Number.isFinite(si) && si >= 0 ? (si * 1e6) / 3600 : NaN,
      });
    }
    return out;
  }

  return {
    parseCloud,
    decodeText,
    parseTime,
    formatTime,
    parseTable,
    combine,
    siteAt,
    stationWinds,
    interpolate,
    windAtPoint,
    FIELDS,
  };
});

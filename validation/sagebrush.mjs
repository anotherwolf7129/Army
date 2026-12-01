#!/usr/bin/env node
// Validation against Project Sagebrush Phase 1 (NOAA ARL Field Research
// Division, October 2013, Idaho National Laboratory). Five continuous SF6
// releases with known position and rate, sampled by bag samplers on arcs.
//
// Two checks:
//  1. Forward. Put the known source into the plume model and compare its
//     predictions with the measured bags. This tests the model error the
//     inversion assumes (MODEL_ERROR_LN, a factor of about two).
//  2. Backtrack. Hide the source, hand infer() some of the measurements as
//     detector reports, and see how far the answer lands from the truth,
//     whether the 90% region contains it, and how close the release rate is.
//
// Usage: node validation/sagebrush.mjs [--quick] [--stability solar|sigma|both]
//          [--model-error 0.7] [--json out.json]

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const P = require(join(here, '..', 'plume-core.js'));
const Stab = require(join(here, '..', 'stability.js'));

// Release point, Idaho National Laboratory Grid 3, approximate. Only used for
// the sun's altitude, where a tenth of a degree makes no difference.
const SITE = { lat: 43.59, lon: -112.94, utcOffsetHours: -7 }; // MST

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const M_SF6 = 146.06; // g/mol
const R_GAS = 8.314462; // J/(mol K)
const IN_HG = 3386.389; // Pa
export const BACKGROUND_PPT = 8; // ambient SF6 at the site, roughly 6 to 8 pptv
const RELEASE_HEIGHT = 1.5; // m above ground

export function loadSagebrush(path = join(here, 'data', 'psb1.txt')) {
  const iops = [];
  let cur = null;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const tag = line[0];
    if (tag === 'R') {
      const [, iop, date, rate, start, end] = line.split(/\s+/);
      cur = { iop: +iop, date, rate: +rate, start, end, samplers: [], periods: [] };
      iops.push(cur);
    } else if (tag === 'S') {
      cur.samplers = line
        .slice(2)
        .split(';')
        .map((s) => s.trim().split(/\s+/).map(Number))
        .map(([dist, angle]) => ({ dist, angle }));
    } else if (tag === 'P') {
      const [head, tail] = line.split('|');
      const h = head.trim().split(/\s+/);
      const [start, ws2, wd2, sig2, ws10, wd10, sig10, t2, t10, solar, bp] = [h[1], ...h.slice(2).map(Number)];
      const ppt = tail
        .trim()
        .split(/\s+/)
        .map((v) => (v === 'x' ? null : Number(v)));
      if (ppt.length !== cur.samplers.length) {
        throw new Error(`IOP${cur.iop} ${start}: ${ppt.length} values for ${cur.samplers.length} samplers`);
      }
      cur.periods.push({ start, ws2, wd2, sig2, ws10, wd10, sig10, t2, t10, solar, bp, ppt });
    }
  }
  return iops;
}

// pptv (by volume) to mg/m^3 at the measured pressure and temperature.
export function pptToMg(ppt, bpInHg, tC) {
  const molPerM3 = (bpInHg * IN_HG) / (R_GAS * (tC + 273.15));
  return ppt * 1e-12 * molPerM3 * M_SF6 * 1000;
}

// Stability from the Pasquill table (what someone in the field would use)
// with daytime insolation judged from measured solar radiation.
// Thresholds follow the usual reading of Turner's insolation classes.
export function stabilityFromSolar(ws10, solar) {
  const condition = solar > 600 ? 'strong' : solar > 300 ? 'moderate' : solar > 50 ? 'slight' : 'nightClear';
  return P.suggestStability({ windSpeed: ws10, condition }).cls;
}

// Stability from the standard deviation of wind direction at 10 m, using the
// daytime sigma-theta ranges in EPA-454/R-99-005 (Meteorological Monitoring
// Guidance for Regulatory Modeling Applications, 2000). No roughness
// adjustment, since the desert shrub site is close to the reference roughness.
export function stabilityFromSigmaTheta(sig) {
  if (sig >= 22.5) return 'A';
  if (sig >= 17.5) return 'B';
  if (sig >= 12.5) return 'C';
  if (sig >= 7.5) return 'D';
  if (sig >= 3.8) return 'E';
  return 'F';
}

// Wind direction uncertainty. 'fixed' is the page's default of 10 degrees.
// 'light' is the page's rule (P.lightWindDirSigma).
export function dirSigmaFor(ws, rule) {
  return rule === 'light' ? P.lightWindDirSigma(ws, 10) : 10;
}

// Local clock minutes since 1970 from a date like 20131002 and a time like 1430.
function Stations_time(date, hhmm) {
  return Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), +hhmm.slice(0, 2), +hhmm.slice(2, 4)) / 60000;
}

// Domain coordinates. The release point is placed off the grid lines so the
// grid cannot land on it by construction.
const DOMAIN = 8000;
const SOURCE = { x: 2611, y: 2587 };

function samplerXY(s) {
  const a = (s.angle * Math.PI) / 180; // compass bearing from the release
  return { x: SOURCE.x + s.dist * Math.sin(a), y: SOURCE.y + s.dist * Math.cos(a) };
}

// One case is a single 10 minute bag period with that period's weather.
export function buildCases(iops, { stability = 'solar', height = 10, terrain = 'open', meander, dirRule = 'light' } = {}) {
  const cases = [];
  for (const iop of iops) {
    const pts = iop.samplers.map(samplerXY);
    for (const per of iop.periods) {
      // Fall back to the 2 m sensor when the 10 m one has no record.
      const use2 = height === 2 || !Number.isFinite(per.ws10) || !Number.isFinite(per.wd10);
      const ws = use2 ? per.ws2 : per.ws10;
      const wd = use2 ? per.wd2 : per.wd10;
      if (!Number.isFinite(ws) || !Number.isFinite(wd)) continue;
      const sig = Number.isFinite(per.sig10) ? per.sig10 : per.sig2;
      let cls;
      if (stability === 'sigma') cls = stabilityFromSigmaTheta(sig);
      else if (stability === 'turner') {
        // Turner's method with clear sky assumed: these are dry October
        // afternoons, and the files hold no cloud observations. An assumption.
        const t = Stations_time(iop.date, per.start);
        cls = Stab.turner({ lat: SITE.lat, lon: SITE.lon, utcMinutes: t - SITE.utcOffsetHours * 60, windMs: ws, cloud: 0, ceilingM: NaN }).cls;
      } else if (stability === 'srdt') {
        // EPA SRDT by day from the measured solar radiation and 10 m wind.
        const t = Stations_time(iop.date, per.start);
        cls = Stab.measured({ lat: SITE.lat, lon: SITE.lon, utcMinutes: t - SITE.utcOffsetHours * 60, windMs: ws, cloud: 0, ceilingM: NaN, radiationWm2: per.solar }).cls;
      } else cls = stabilityFromSolar(ws, per.solar);
      const met = {
        windFrom: wd,
        windSpeed: ws,
        stability: cls,
        terrain,
        releaseHeight: RELEASE_HEIGHT,
        windDirSigma: dirSigmaFor(ws, dirRule),
        meander,
      };
      const obs = [];
      per.ppt.forEach((v, i) => {
        if (v === null) return;
        const net = Math.max(0, v - BACKGROUND_PPT);
        obs.push({ ...pts[i], ...iop.samplers[i], ppt: v, mg: pptToMg(net, per.bp, per.t2) });
      });
      cases.push({ id: `IOP${iop.iop} ${per.start}`, iop: iop.iop, q: iop.rate, met, obs, lightWind: ws < 2 });
    }
  }
  return cases;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1));
};
const pct = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

// Forward check. Paired comparison where the measurement is clearly above
// background (net 20 pptv or more), as is usual for tracer evaluation
// (Chang and Hanna 2004, Meteorol. Atmos. Phys. 87:167). FAC2 is the
// fraction within a factor of two, and the spread of ln(pred/obs) is what the
// inversion's model error should match. Also compares the arc maxima, which
// ignore errors in plume direction.
export function forwardCheck(cases) {
  const lnr = [];
  const arcLnr = [];
  let fac2 = 0;
  let missed = 0; // measured plume where the model gives under 1% of it
  for (const c of cases) {
    const src = { x: SOURCE.x, y: SOURCE.y, q: c.q };
    const tr = P.flatTransport(c.met).source(src, 0);
    const arcs = new Map();
    for (const o of c.obs) {
      const net = o.ppt - BACKGROUND_PPT;
      const a = arcs.get(o.dist) || { n: 0, obs: 0, net: 0 };
      a.n++;
      if (o.mg > a.obs) a.obs = o.mg;
      if (net > a.net) a.net = net;
      arcs.set(o.dist, a);
      if (net < 20) continue;
      const pred = tr.at(o);
      if (pred < 0.01 * o.mg) {
        missed++;
        continue;
      }
      const r = Math.log(pred / o.mg);
      lnr.push(r);
      if (Math.abs(r) <= Math.LN2) fac2++;
    }
    // Arc maximum against the model's centre line at that distance. This
    // ignores where the plume went and tests only how strong it is.
    for (const [dist, a] of arcs) {
      if (a.n < 10 || a.net < 20) continue;
      const pred = tr.at(tr.centerline(dist));
      arcLnr.push(Math.log(pred / a.obs));
    }
  }
  const n = lnr.length + missed;
  return {
    pairs: n,
    fac2: fac2 / n,
    missedPlume: missed / n,
    geoBias: Math.exp(median(lnr)),
    sdLnRatio: sd(lnr),
    arcs: arcLnr.length,
    arcFac2: arcLnr.filter((r) => Math.abs(r) <= Math.LN2).length / arcLnr.length,
    arcGeoBias: Math.exp(mean(arcLnr)),
    arcSdLn: sd(arcLnr),
  };
}

// ---------------------------------------------------------------------------
// Backtracking
// ---------------------------------------------------------------------------

// A sensor floor matched to the bag samplers: 10 pptv, about 5e-5 mg/m^3.
// The page's default floor (0.01 mg/m^3) is set for field detectors and would
// hide most of this tracer, which is released at a small fraction of a real
// incident's rate.
const BAG_FLOOR = 5e-5;
const ALARM_PPT = 50; // net pptv, binary threshold for the alarm scenario

// With --timing on, every report is stamped with the middle of its bag
// period (t = 300 s) and the release start and duration are left unknown:
// eight starts over the page's default window (P.defaultLookback, at least
// an hour), durations of 1, 5 and 20 minutes or still going. The true
// release began 30 minutes or more before each period.
const TIMING = { starts: 8, durations: [60, 300, 1200, Infinity] };

function inferCase(c, reports, opts) {
  const sensor = { floor: BAG_FLOOR, ...(opts.sensor || {}) };
  if (opts.timing) reports = reports.map((r) => ({ ...r, t: 300 }));
  const res = P.infer(reports, c.met, {
    domain: DOMAIN,
    grid: opts.grid,
    nQ: opts.timing ? Math.round((opts.nQ * 4) / 5) : opts.nQ,
    release: opts.timing ? { ...P.releaseStarts(300, P.defaultLookback(DOMAIN, c.met.windSpeed), TIMING.starts), durations: TIMING.durations } : undefined,
    nDir: P.dirSteps(c.met.windDirSigma),
    sensor,
    modelErrorLn: opts.modelErrorLn,
  });
  const i = Math.floor(SOURCE.y / res.cell) * res.n + Math.floor(SOURCE.x / res.cell);
  const miss = Math.hypot(res.best.x - SOURCE.x, res.best.y - SOURCE.y);
  return {
    miss,
    in90: res.posterior[i] >= res.levels[0.9].threshold,
    in50: res.posterior[i] >= res.levels[0.5].threshold,
    area90: res.levels[0.9].areaKm2,
    qRatio: res.q.median / c.q,
    qIn90: res.q.p05 <= c.q && c.q <= res.q.p95,
  };
}

function pick(arr, k, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, k);
}

// Scenarios:
//  all      every working sampler reports its concentration (best case)
//  read8    one sampler in the plume plus 7 others at random, concentrations
//  alarm8   the same eight as binary detectors at 50 pptv net, the first
//           one a confirmed alarm (how an incident actually starts)
export function backtrack(cases, { draws = 4, grid = 64, nQ = 30, seed = 7, modelErrorLn, timing = false } = {}) {
  const rng = P.mulberry32(seed);
  const out = { all: [], read8: [], alarm8: [] };
  for (const c of cases) {
    const hot = c.obs.filter((o) => o.ppt - BACKGROUND_PPT >= ALARM_PPT);
    if (!hot.length) continue;
    out.all.push({ id: c.id, iop: c.iop, light: c.lightWind, ...inferCase(c, c.obs.map((o) => ({ x: o.x, y: o.y, kind: 'reading', value: o.mg })), { grid, nQ, modelErrorLn, timing }) });
    for (let d = 0; d < draws; d++) {
      const first = hot[Math.floor(rng() * hot.length)];
      const others = pick(c.obs.filter((o) => o !== first), 7, rng);
      const chosen = [first, ...others];
      const readings = chosen.map((o) => ({ x: o.x, y: o.y, kind: 'reading', value: o.mg }));
      out.read8.push({ id: c.id, iop: c.iop, light: c.lightWind, ...inferCase(c, readings, { grid, nQ, modelErrorLn, timing }) });
      const t = pptToMg(ALARM_PPT, 25.2, 10);
      const alarms = chosen.map((o, k) => ({
        x: o.x,
        y: o.y,
        kind: 'binary',
        threshold: t,
        detected: k === 0 ? true : o.mg >= t,
        ...(k === 0 ? { confirmed: true } : {}),
      }));
      out.alarm8.push({ id: c.id, iop: c.iop, light: c.lightWind, ...inferCase(c, alarms, { grid, nQ, modelErrorLn, timing }) });
    }
  }
  return out;
}

export function summarize(rows) {
  const miss = rows.map((r) => r.miss);
  return {
    cases: rows.length,
    medianMissM: median(miss),
    p90MissM: pct(miss, 0.9),
    within500m: rows.filter((r) => r.miss <= 500).length / rows.length,
    coverage90: rows.filter((r) => r.in90).length / rows.length,
    coverage50: rows.filter((r) => r.in50).length / rows.length,
    medianArea90Km2: median(rows.map((r) => r.area90)),
    medianRateRatio: median(rows.map((r) => r.qRatio)),
    rateIn90: rows.filter((r) => r.qIn90).length / rows.length,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const fmt = (v, d = 2) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(d)) : String(v));

function table(title, obj) {
  console.log(`\n${title}`);
  for (const [k, v] of Object.entries(obj)) console.log(`  ${k.padEnd(18)} ${fmt(v)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const quick = process.argv.includes('--quick');
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : dflt;
  };
  const jsonOut = arg('--json');
  const stabs = { solar: ['solar'], sigma: ['sigma'], turner: ['turner'], srdt: ['srdt'], both: ['solar', 'sigma'], all: ['solar', 'sigma', 'turner', 'srdt'] }[arg('--stability', 'both')];
  const me = arg('--model-error');
  const modelErrorLn = me === undefined ? undefined : Number(me);
  const iops = loadSagebrush();
  const report = {
    dataset: 'Project Sagebrush Phase 1 (NOAA ARL FRD, 2013)',
    modelErrorLn: modelErrorLn ?? P.MODEL_ERROR_LN,
    runs: {},
  };

  for (const stab of stabs) {
    const cases = buildCases(iops, { stability: stab, terrain: arg('--ground', 'open'), meander: { on: true, off: false, auto: undefined }[arg('--meander', 'auto')], dirRule: arg('--dir', 'light') });
    const steady = cases.filter((c) => !c.lightWind);
    const run = {
      cases: cases.length,
      lightWindCases: cases.length - steady.length,
      forward: { steady: forwardCheck(steady), lightWind: forwardCheck(cases.filter((c) => c.lightWind)) },
    };
    const label = { solar: 'Pasquill table from solar radiation', sigma: 'sigma theta', turner: "Turner's method, clear sky assumed", srdt: 'EPA SRDT from measured solar radiation' }[stab];
    table(`Forward, ${label}, wind 2 m/s or more`, run.forward.steady);
    table(`Forward, ${label}, wind under 2 m/s`, run.forward.lightWind);
    {
      const bt = backtrack(cases, { draws: quick ? 1 : 4, grid: quick ? 48 : 64, modelErrorLn, timing: arg('--timing', 'off') === 'on' });
      run.backtrack = {};
      for (const [name, rows] of Object.entries(bt)) {
        const groups = { steady: rows.filter((r) => !r.light), lightWind: rows.filter((r) => r.light) };
        for (const iop of [1, 2, 3, 4, 5]) groups['IOP' + iop] = rows.filter((r) => r.iop === iop);
        run.backtrack[name] = {};
        for (const [g, rs] of Object.entries(groups)) if (rs.length) run.backtrack[name][g] = summarize(rs);
        table(`Backtrack ${name}, ${label}, wind 2 m/s or more`, run.backtrack[name].steady);
        if (run.backtrack[name].lightWind) table(`Backtrack ${name}, ${label}, wind under 2 m/s`, run.backtrack[name].lightWind);
      }
    }
    report.runs[stab] = run;
  }
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
}

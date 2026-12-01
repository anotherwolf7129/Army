#!/usr/bin/env node
// Simulated check of release timing. No public tracer trial with short
// releases and timed detector reports has been loaded yet, so this uses the
// model's own plume to make the truth, which tests the method and its
// bookkeeping but not the physics.
//
// Each case hides a release on an 8 km map (wind 3 m/s, neutral air, 10
// degree wind error drawn at random), finds the first alarm, and adds seven
// more reports in one of two situations:
//
//   early  three detectors further down the plume and four at random, all
//          read within 2 minutes of the first alarm, before the cloud has
//          reached most of them
//   late   four detectors on the cloud's path, nearer the source than the
//          first alarm or just past it, and three at random, read 10 to 30
//          minutes after the first alarm
//
// Releases last 1, 5 or 20 minutes or are still going. Each is solved with
// the steady model (times ignored) and with the start and duration left
// unknown, as the page does by default.
//
// Usage: node validation/timing.mjs [--cases 30] [--json out.json]
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const P = require(join(here, '..', 'plume-core.js'));

const DOMAIN = 8000;
const MET = { windFrom: 250, windSpeed: 3, stability: 'D', terrain: 'urban', releaseHeight: 0, windDirSigma: 10 };
const DURATIONS = [60, 300, 1200, Infinity];
const LOOKBACK = 3600;
const STARTS = 8;

function makeCase(seed, duration, situation, kind) {
  const rng = P.mulberry32(seed);
  const sc = P.makeScenario({ domain: DOMAIN, met: MET, q: 300, rng, margin: 0.2 });
  sc.release = { start: 0, end: duration };
  const first = P.firstAlarm(sc, MET, 0.1, rng, { domain: DOMAIN });
  if (!first) return null;
  const v = P.windUnitVectors(P.trueMet(sc, MET).windFrom);
  const d0 = (first.x - sc.source.x) * v.dx + (first.y - sc.source.y) * v.dy;
  const reports = [P.simulateReport(sc, MET, first, kind, { threshold: 0.1, confirmed: kind === 'binary' }, rng)];
  const along = situation === 'early' ? [1.6, 2.2, 3] : [0.5, 0.8, 1.3, 1.8];
  const when = () => (situation === 'early' ? first.t + rng() * 120 : first.t + 600 + rng() * 1200);
  for (const f of along) {
    const p = { x: sc.source.x + f * d0 * v.dx, y: sc.source.y + f * d0 * v.dy, t: when() };
    if (p.x > 0 && p.y > 0 && p.x < DOMAIN && p.y < DOMAIN) reports.push(P.simulateReport(sc, MET, p, kind, { threshold: 0.1 }, rng));
  }
  while (reports.length < 8) reports.push(P.simulateReport(sc, MET, { x: rng() * DOMAIN, y: rng() * DOMAIN, t: when() }, kind, { threshold: 0.1 }, rng));
  return { sc, first, reports };
}

function score(c, res) {
  const i = Math.floor(c.sc.source.y / res.cell) * res.n + Math.floor(c.sc.source.x / res.cell);
  const out = {
    miss: Math.hypot(res.best.x - c.sc.source.x, res.best.y - c.sc.source.y),
    in90: res.posterior[i] >= res.levels[0.9].threshold,
    area90: res.levels[0.9].areaKm2,
  };
  const tm = res.timing;
  if (tm) {
    // The start range shown on the page: 5th to 95th percentile, widened by
    // half a grid step on each side.
    const half = (tm.starts[1] - tm.starts[0]) / 2;
    out.startIn = tm.start.p05 - half <= c.sc.release.start && c.sc.release.start <= tm.start.p95 + half;
    // Still releasing at the latest report time? The page says so above 80%,
    // says it stopped below 20%, and says it cannot tell in between.
    const going = c.sc.release.end > res.now;
    const call = tm.stillGoing >= 0.8 ? true : tm.stillGoing <= 0.2 ? false : null;
    out.callRight = call !== null && call === going;
    out.callWrong = call !== null && call !== going;
  }
  return out;
}

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
function summarize(rows) {
  const s = {
    cases: rows.length,
    medianMissM: Math.round(median(rows.map((r) => r.miss))),
    coverage90: rows.filter((r) => r.in90).length / rows.length,
    medianArea90Km2: +median(rows.map((r) => r.area90)).toFixed(1),
  };
  if (rows[0] && rows[0].startIn !== undefined) {
    s.startCoverage90 = rows.filter((r) => r.startIn).length / rows.length;
    s.stillReleasingRight = rows.filter((r) => r.callRight).length / rows.length;
    s.stillReleasingWrong = rows.filter((r) => r.callWrong).length / rows.length;
  }
  return s;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : dflt;
  };
  const nCases = +arg('--cases', 30);
  const report = { note: 'Simulated truth from the model itself. Tests method, not physics.', met: MET, runs: {} };
  for (const situation of ['early', 'late']) {
    for (const duration of DURATIONS) {
      for (const kind of ['reading', 'binary']) {
        const rows = { steady: [], timed: [] };
        for (let seed = 1; rows.steady.length < nCases && seed < nCases * 3; seed++) {
          const c = makeCase(seed, duration, situation, kind);
          if (!c) continue;
          const base = { domain: DOMAIN, grid: 64, nDir: 7 };
          rows.steady.push(score(c, P.infer(c.reports, MET, { ...base, nQ: 30 })));
          rows.timed.push(score(c, P.infer(c.reports, MET, { ...base, nQ: 24, release: { ...P.releaseStarts(c.first.t, LOOKBACK, STARTS), durations: DURATIONS } })));
        }
        const key = `${situation} ${duration === Infinity ? 'still going' : duration / 60 + ' min'} ${kind}`;
        report.runs[key] = { steady: summarize(rows.steady), timed: summarize(rows.timed) };
        const f = (s) => `miss ${s.medianMissM} m, 90% holds ${Math.round(s.coverage90 * 100)}%, area ${s.medianArea90Km2} km²`;
        console.log(`${key.padEnd(30)} steady: ${f(report.runs[key].steady)}`);
        const t = report.runs[key].timed;
        console.log(`${''.padEnd(30)} timed:  ${f(t)}, start range holds ${Math.round(t.startCoverage90 * 100)}%, still releasing: right ${Math.round(t.stillReleasingRight * 100)}%, wrong ${Math.round(t.stillReleasingWrong * 100)}%`);
      }
    }
  }
  const out = arg('--json');
  if (out) writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
}

/*
 * plume-core.js
 *
 * Forward Gaussian plume model and Bayesian source estimation for a
 * training simulator. Synthetic scenarios only. Not a hazard prediction tool.
 *
 * Loads as a plain <script> in the browser (window.PlumeCore) and with
 * require() in Node for the tests. No dependencies.
 *
 * Coordinates are metres on a flat square map. x points east, y points north.
 * Wind direction is the meteorological convention, the direction the wind
 * blows FROM, in degrees clockwise from north.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlumeCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Published numbers
  // ---------------------------------------------------------------------------

  // Briggs (1973) dispersion formulas, as tabulated in Hanna, Briggs and
  // Hosker, Handbook on Atmospheric Diffusion, DOE/TIC-11223 (1982),
  // Table 4.5, page 30. Each entry is [a, b, p] meaning a*x*(1 + b*x)^p,
  // with x the downwind distance in metres. Valid for 100 m < x < 10 km.
  const BRIGGS = {
    open: {
      A: { y: [0.22, 1e-4, -0.5], z: [0.20, 0, 0] },
      B: { y: [0.16, 1e-4, -0.5], z: [0.12, 0, 0] },
      C: { y: [0.11, 1e-4, -0.5], z: [0.08, 2e-4, -0.5] },
      D: { y: [0.08, 1e-4, -0.5], z: [0.06, 1.5e-3, -0.5] },
      E: { y: [0.06, 1e-4, -0.5], z: [0.03, 3e-4, -1] },
      F: { y: [0.04, 1e-4, -0.5], z: [0.016, 3e-4, -1] },
    },
    urban: {
      AB: { y: [0.32, 4e-4, -0.5], z: [0.24, 1e-3, 0.5] },
      C: { y: [0.22, 4e-4, -0.5], z: [0.20, 0, 0] },
      D: { y: [0.16, 4e-4, -0.5], z: [0.14, 3e-4, -0.5] },
      EF: { y: [0.11, 4e-4, -0.5], z: [0.08, 1.5e-3, -0.5] },
    },
  };

  const VALID_X = { min: 100, max: 10000 };

  // Pasquill turbulence types from surface wind, daytime insolation and
  // nighttime cloud. Hanna, Briggs and Hosker (1982), Table 4.1, page 28.
  // Rows are wind speed bins <2, 2-3, 3-5, 5-6, >6 m/s.
  const PASQUILL_TABLE = {
    strong: ['A', 'A-B', 'B', 'C', 'C'],
    moderate: ['A-B', 'B', 'B-C', 'C-D', 'D'],
    slight: ['B', 'C', 'C', 'D', 'D'],
    nightCloudy: ['F', 'E', 'D', 'D', 'D'], // thin overcast or >= 4/8 low cloud
    nightClear: ['F', 'F', 'E', 'D', 'D'], // <= 3/8 cloud
  };
  // The <2 m/s night entries are blank in the original table. This code uses F
  // (most stable) for both, which is an assumption and is flagged in the UI.

  const STABILITY_CLASSES = ['A', 'A-B', 'B', 'B-C', 'C', 'C-D', 'D', 'E', 'F'];

  const STABILITY_LABELS = {
    A: 'A, very unstable (strong sun, light wind)',
    'A-B': 'A-B',
    B: 'B, unstable',
    'B-C': 'B-C',
    C: 'C, slightly unstable',
    'C-D': 'C-D',
    D: 'D, neutral (overcast or windy)',
    E: 'E, slightly stable (night)',
    F: 'F, stable (clear night, light wind)',
  };

  function suggestStability({ windSpeed, condition }) {
    // condition: 'strong' | 'moderate' | 'slight' | 'nightCloudy' | 'nightClear' | 'overcast'
    if (condition === 'overcast') return { cls: 'D', assumed: false };
    const row = PASQUILL_TABLE[condition];
    if (!row) throw new Error('Unknown condition ' + condition);
    const u = windSpeed;
    const i = u < 2 ? 0 : u < 3 ? 1 : u < 5 ? 2 : u < 6 ? 3 : 4;
    const assumed = i === 0 && (condition === 'nightCloudy' || condition === 'nightClear');
    return { cls: row[i], assumed };
  }

  // ---------------------------------------------------------------------------
  // Dispersion coefficients
  // ---------------------------------------------------------------------------

  function briggs(coef, x) {
    const [a, b, p] = coef;
    return a * x * Math.pow(1 + b * x, p);
  }

  function urbanKey(c) {
    if (c === 'A' || c === 'B') return ['AB'];
    if (c === 'E' || c === 'F') return ['EF'];
    return [c];
  }

  // Returns {y(x), z(x)} for a stability class such as 'D' or 'B-C'.
  // Split classes average the two neighbouring curves.
  function sigmaFunctions(stability, terrain) {
    const table = BRIGGS[terrain === 'urban' ? 'urban' : 'open'];
    let keys = stability.split('-');
    if (terrain === 'urban') {
      keys = [...new Set(keys.flatMap(urbanKey))];
    }
    const entries = keys.map((k) => {
      const e = table[k];
      if (!e) throw new Error('Unknown stability ' + stability);
      return e;
    });
    const n = entries.length;
    return {
      y: (x) => entries.reduce((s, e) => s + briggs(e.y, x), 0) / n,
      z: (x) => entries.reduce((s, e) => s + briggs(e.z, x), 0) / n,
    };
  }

  // ---------------------------------------------------------------------------
  // Forward model
  // ---------------------------------------------------------------------------

  const MIN_WIND = 1.0; // Gaussian plume is not meaningful in calm air
  // Below this mean wind the estimate failed in field data: against Project
  // Sagebrush Phase 1 it landed 2 to 4 km from the true source and its 90% area
  // almost never held it (validation/README.md). The page warns below it.
  const LIGHT_WIND = 2.0;
  const MIN_X = 10; // metres. Below this the concentration is treated as 0.

  function windUnitVectors(windFromDeg) {
    const phi = ((windFromDeg + 180) * Math.PI) / 180; // direction the plume travels
    return {
      dx: Math.sin(phi),
      dy: Math.cos(phi), // downwind (east, north)
      cx: Math.cos(phi),
      cy: -Math.sin(phi), // crosswind
    };
  }

  // Ground level concentration in mg/m^3 at (px, py) from a continuous point
  // source at (sx, sy) of strength Q g/s and height H m. Steady state with
  // full ground reflection:
  //   C = Q / (pi u sy sz) * exp(-y^2 / 2 sy^2) * exp(-H^2 / 2 sz^2)
  function concentrationAt(src, p, met, sig, vec) {
    sig = sig || sigmaFunctions(met.stability, met.terrain);
    vec = vec || windUnitVectors(met.windFrom);
    const rx = p.x - src.x;
    const ry = p.y - src.y;
    const down = rx * vec.dx + ry * vec.dy;
    const cross = rx * vec.cx + ry * vec.cy;
    return plumeValue(src.q, down, cross, met.windSpeed, sig, met.releaseHeight || 0);
  }

  // The plume formula in its own coordinates: distance along the plume's
  // centre line, distance across it, and the mean wind speed along the way.
  // Shared by the straight plume here and the curved one in wind.js.
  function plumeValue(q, down, cross, u, sig, H) {
    if (!(down > MIN_X)) return 0;
    const sy = sig.y(down);
    const sz = sig.z(down);
    const c =
      (q / (Math.PI * Math.max(u, MIN_WIND) * sy * sz)) *
      Math.exp(-(cross * cross) / (2 * sy * sy)) *
      Math.exp(-(H * H) / (2 * sz * sz));
    return c * 1000; // g/m^3 -> mg/m^3
  }

  // ---------------------------------------------------------------------------
  // Light wind: plume meander (after AERMOD)
  // ---------------------------------------------------------------------------

  // In light wind there is hardly a downwind: the tracer wanders around the
  // source. AERMOD (US EPA, Cimorelli et al. 2005; EPA low wind white paper)
  // blends the usual plume with a "random" plume spread evenly over the full
  // circle, weighted by the share of horizontal wind energy that is random,
  // 2 sv^2 / (2 sv^2 + u^2) close to the source, where u is the mean wind and
  // sv the crosswind gustiness. sv is taken as 0.5 m/s, the floor it keeps as
  // the wind dies (Hanna 1990) and AERMOD's LOWWIND1 minimum, unless measured.
  const SIGMA_V_MIN = 0.5;

  // The meander is used only below LIGHT_WIND unless met.meander is true.
  // Against Project Sagebrush (validation/README.md) it made the light wind
  // estimates far more honest, but at 2 m/s and above it doubled the alarm
  // search area without catching any more sources. met.meander false turns it
  // off at every speed.
  //
  // Light wind also makes the reported direction unreliable: at Sagebrush the
  // tower wind under 2 m/s was 100 degrees or more off where the tracer went.
  // lightWindDirSigma widens the direction spread from 10 degrees at 2 m/s to
  // 90 degrees (every direction within two spreads) at 0.4 m/s and below.
  function lightWindDirSigma(u, sigma) {
    const s = Number.isFinite(sigma) ? sigma : 10;
    if (!(u < LIGHT_WIND)) return s;
    return Math.max(s, Math.min(90, 10 + 50 * (LIGHT_WIND - Math.max(0, u))));
  }

  // Direction steps for a given spread, so wide spreads are not sampled coarsely.
  function dirSteps(sigma) {
    return sigma > 20 ? 13 : 7;
  }

  function meanderFraction(met) {
    if (met.meander === false) return 0;
    const u = Math.max(0, met.windSpeed || 0);
    if (met.meander !== true && u >= LIGHT_WIND) return 0;
    const sv = Math.max(SIGMA_V_MIN, met.sigmaV || 0);
    return (2 * sv * sv) / (2 * sv * sv + u * u);
  }

  // The random plume at radial distance r from a ground or near ground
  // release, Gaussian in the vertical with ground reflection, carried at the
  // total horizontal wind speed. As in AERMOD's LOWWIND3 option it is kept to
  // the downwind half circle, so it never sends tracer upwind: material is
  // spread over pi r. `along` is the distance along the mean wind (negative
  // upwind).
  function randomPlumeValue(q, r, met, sig, H, along) {
    if (!(r > MIN_X) || !(along > 0)) return 0;
    const sv = Math.max(SIGMA_V_MIN, met.sigmaV || 0);
    const u = Math.sqrt(Math.max(0, met.windSpeed || 0) ** 2 + 2 * sv * sv);
    const sz = sig.z(r);
    const c = (q / (Math.PI * r * u)) * (Math.sqrt(2 / Math.PI) / sz) * Math.exp(-(H * H) / (2 * sz * sz));
    return c * 1000;
  }

  // ---------------------------------------------------------------------------
  // Release timing
  // ---------------------------------------------------------------------------

  // A release that runs from `start` to `end` (seconds on the reports' clock,
  // end may be Infinity for a leak still going) reaches a point after the
  // travel time T. Following Palazzi et al. (1982, Atmospheric Environment
  // 16, 2785), the share of the steady concentration present at time t is
  //   f = Phi((t - start - T) / sT) - Phi((t - end - T) / sT)
  // which is 1 inside a long release and the Gaussian puff for a short one.
  // sT is the spread in arrival time. It holds the along-wind spread of the
  // cloud, taken equal to the crosswind spread as puff models usually do,
  // plus an error in the travel time from the wind speed, taken as 25%
  // (an assumption, checked in validation/README.md), plus rel.jitter, the
  // spacing of the start time grid used by infer().
  const SPEED_ERR = 0.25;

  function timeSpread(T, sx, u) {
    const a = sx / Math.max(u, 0.1);
    const b = SPEED_ERR * T;
    return Math.sqrt(a * a + b * b);
  }

  function releaseFraction(t, rel, T, sT) {
    if (!rel || !Number.isFinite(t)) return 1;
    const s = Math.max(1, Math.sqrt(sT * sT + (rel.jitter || 0) ** 2));
    const a = normCdf((t - rel.start - T) / s);
    const b = Number.isFinite(rel.end) ? normCdf((t - rel.end - T) / s) : 0;
    return a > b ? a - b : 0;
  }

  // Sum of an evaluator's parts at time t.
  function timedValue(parts, t, rel) {
    let c = 0;
    for (const q of parts) if (q.c > 0) c += q.c * releaseFraction(t, rel, q.T, q.sT);
    return c;
  }

  // How far back a release may have started, by default: long enough for the
  // cloud to cross the whole map diagonally at the wind speed, and never
  // less than an hour. In light wind the cloud is slow, and a short window
  // would rule out distant sources that simply took longer to arrive.
  function defaultLookback(domain, windSpeed) {
    return Math.max(3600, (domain * Math.SQRT2) / Math.max(windSpeed, MIN_WIND));
  }

  // Start times for infer(): k evenly spaced times ending at `latest`, going
  // back `lookback` seconds. Each stands for its share of that window, which
  // rel.jitter accounts for.
  function releaseStarts(latest, lookback, k = 12) {
    const step = lookback / k;
    const starts = [];
    for (let i = 0; i < k; i++) starts.push(latest - lookback + step * (i + 0.5));
    return { starts, jitter: step / Math.sqrt(12) };
  }

  // A transport turns a source into concentrations. This one is the straight
  // plume on flat ground. wind.js provides one that follows terrain. Both offer
  //   source(src, offsetDeg) -> { at(p, rel), parts(p), centerline(down) }
  // where offsetDeg turns the reported wind. parts(p) lists the pieces of the
  // steady concentration with their travel times, { c, T, sT }, and at(p, rel)
  // applies a release time window rel = { start, end } at report time p.t.
  // Without rel or p.t, at() is the steady plume.
  function flatTransport(met) {
    const sig = sigmaFunctions(met.stability, met.terrain);
    const H = met.releaseHeight || 0;
    const F = meanderFraction(met);
    const vecs = new Map();
    const vecFor = (off) => {
      let v = vecs.get(off);
      if (!v) {
        v = windUnitVectors(met.windFrom + off);
        vecs.set(off, v);
      }
      return v;
    };
    return {
      kind: 'flat',
      met,
      source(src, off = 0) {
        const v = vecFor(off);
        const u = Math.max(met.windSpeed, MIN_WIND);
        const sv = Math.max(SIGMA_V_MIN, met.sigmaV || 0);
        const uR = Math.sqrt(Math.max(0, met.windSpeed || 0) ** 2 + 2 * sv * sv);
        const parts = (p) => {
          const rx = p.x - src.x;
          const ry = p.y - src.y;
          const down = rx * v.dx + ry * v.dy;
          const coherent = plumeValue(src.q, down, rx * v.cx + ry * v.cy, met.windSpeed, sig, H);
          const T = down > 0 ? down / u : 0;
          const out = [{ c: (1 - F) * coherent, T, sT: down > 0 ? timeSpread(T, sig.y(down), u) : 1 }];
          if (F > 0) {
            const r = Math.hypot(rx, ry);
            const TR = r / uR;
            out.push({ c: F * randomPlumeValue(src.q, r, met, sig, H, down), T: TR, sT: r > 0 ? timeSpread(TR, sig.y(r), uR) : 1 });
          }
          return out;
        };
        return {
          parts,
          at(p, rel) {
            const ps = parts(p);
            if (!rel || !Number.isFinite(p.t)) return ps.length === 1 ? ps[0].c : ps[0].c + ps[1].c;
            return timedValue(ps, p.t, rel);
          },
          centerline(down) {
            return { x: src.x + down * v.dx, y: src.y + down * v.dy, nx: v.cx, ny: v.cy };
          },
        };
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Report likelihoods
  // ---------------------------------------------------------------------------

  // Standard normal CDF via Abramowitz and Stegun 7.1.26 (error < 1.5e-7).
  function normCdf(z) {
    const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
    const y =
      1 -
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
        t *
        Math.exp(-(z * z) / 2);
    return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
  }

  const DEFAULT_SENSOR = {
    sigmaLn: 0.5, // spread of the log reading error (about a factor of 1.65)
    floor: 0.01, // mg/m^3. Readings near zero are compared on log(c + floor).
    pFalseAlarm: 0.02, // binary report says "detected" when nothing is there
    pMiss: 0.05, // binary report says "not detected" when it should detect
  };

  const MODEL_ERROR_LN = 0.7; // about a factor of two
  const POSITION_SIGMA = 100; // metres, uncertainty in where a detector really is

  // Probability a binary detector alarms given true concentration c.
  // A confirmed report (the first alarm of an incident, checked before anyone
  // starts tracking) cannot be a false alarm.
  function detectProbability(c, threshold, sensor, confirmed) {
    const s = sensor.sigmaLn;
    const z = (Math.log(c + 1e-12) - Math.log(threshold)) / s;
    const pfa = confirmed ? 0 : sensor.pFalseAlarm;
    return pfa + (1 - pfa - sensor.pMiss) * normCdf(z);
  }

  // No report is treated as strictly impossible. A confirmed alarm where no
  // plume can reach has probability 0, and if every source cell is like that
  // the whole posterior would be 0/0. Instead it costs a fixed large penalty,
  // and infer() flags the report as not fitting.
  const MIN_PROB = 1e-12;
  const LOG_MIN_PROB = Math.log(MIN_PROB);

  function logLikelihood(report, c, sensor) {
    if (report.kind === 'reading') {
      const d = (Math.log(c + sensor.floor) - Math.log(report.value + sensor.floor)) / sensor.sigmaLn;
      return Math.max(LOG_MIN_PROB, -0.5 * d * d);
    }
    const p = detectProbability(c, report.threshold, sensor, report.confirmed);
    return Math.max(LOG_MIN_PROB, Math.log(report.detected ? p : 1 - p));
  }

  // A report fits badly if, under the single most probable explanation, it
  // had less than a 1 in 1000 chance (alarms) or sits more than 4 spreads
  // from the predicted reading.
  const MISFIT_LOG = { binary: Math.log(1e-3), reading: -0.5 * 4 * 4 };

  // ---------------------------------------------------------------------------
  // Random numbers (seeded so scenarios and tests repeat)
  // ---------------------------------------------------------------------------

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussian(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }

  // ---------------------------------------------------------------------------
  // Synthetic scenario
  // ---------------------------------------------------------------------------

  // The hidden truth. The real wind differs from the reported wind by a random
  // offset, just as a met report never matches the air at the release point.
  function makeScenario({ domain, met, q, rng, margin = 0.15 }) {
    const lo = domain * margin;
    const hi = domain * (1 - margin);
    return {
      source: { x: lo + rng() * (hi - lo), y: lo + rng() * (hi - lo), q },
      windOffset: gaussian(rng) * (met.windDirSigma || 0),
    };
  }

  // The report that starts an incident: a detector somewhere inside the real
  // plume reads at least `factor` times the alarm level. Returns a point, or
  // null if the plume never reaches that level on the map.
  function firstAlarm(scenario, met, threshold, rng, { domain = 8000, factor = 3, tries = 400, transport } = {}) {
    const tr = transport || flatTransport(met);
    const ev = tr.source(scenario.source, scenario.windOffset);
    const sig = sigmaFunctions(met.stability, met.terrain);
    for (let t = 0; t < tries; t++) {
      const down = 300 + rng() * 3700;
      const cl = ev.centerline(down);
      if (!cl) continue;
      const cross = gaussian(rng) * sig.y(down);
      const p = { x: cl.x + cross * cl.nx, y: cl.y + cross * cl.ny };
      if (p.x < 0 || p.y < 0 || p.x > domain || p.y > domain) continue;
      if (ev.at(p) >= factor * threshold) {
        // With a timed release, the alarm sounds when the cloud first gets
        // there at that level, checked every 30 s for up to 3 hours.
        const rel = scenario.release;
        if (rel) {
          const parts = ev.parts(p);
          for (let t = rel.start; t <= rel.start + 3 * 3600; t += 30) {
            if (timedValue(parts, t, rel) >= factor * threshold) return { ...p, t };
          }
          continue;
        }
        return p;
      }
    }
    return null;
  }

  function trueMet(scenario, met) {
    return { ...met, windFrom: met.windFrom + scenario.windOffset };
  }

  // Generate the report a detector at p would send, given the hidden truth.
  function simulateReport(scenario, met, p, kind, opts, rng) {
    const sensor = { ...DEFAULT_SENSOR, ...(opts.sensor || {}) };
    const tr = opts.transport || flatTransport(met);
    const c = tr.source(scenario.source, scenario.windOffset).at(p, scenario.release);
    const t = Number.isFinite(p.t) ? { t: p.t } : {};
    if (kind === 'reading') {
      const noisy = (c + sensor.floor) * Math.exp(sensor.sigmaLn * gaussian(rng)) - sensor.floor;
      return { x: p.x, y: p.y, ...t, kind, value: Math.max(0, noisy) };
    }
    if (opts.confirmed) return { x: p.x, y: p.y, ...t, kind, detected: true, threshold: opts.threshold, confirmed: true };
    const pd = detectProbability(c, opts.threshold, sensor);
    return { x: p.x, y: p.y, ...t, kind, detected: rng() < pd, threshold: opts.threshold };
  }

  // ---------------------------------------------------------------------------
  // Inference
  // ---------------------------------------------------------------------------

  // Grid posterior over source position (x, y), release rate q, wind
  // direction error and, when the reports carry times (p.t, seconds), the
  // release start time. Uniform prior on position and start, log-uniform on
  // q, normal on the wind error. Wind speed, stability and release height are
  // taken as known from the met report.
  //
  // opts.release, used only if some report has a time:
  //   { starts: [seconds], jitter: seconds, durations: [seconds or Infinity] }
  // with starts and jitter from releaseStarts(). Every start is paired with
  // every duration. Infinity is a leak still going; for a finite one, q is
  // its rate while it lasted. A single `duration` may be given instead.
  //
  // Wind error, start and duration together form the "variants". The
  // posterior keeps a weight per (cell, variant) and, when small enough, the
  // full spread over q (see FULL_JOINT_MAX).
  const LL_STEP = 0.05; // ln units between likelihood table entries
  const LL_MIN = Math.log(1e-10);
  const LL_MAX = Math.log(1e7);

  // Log likelihood of one report as a function of ln(concentration), as a
  // table, since the inner loop evaluates it hundreds of millions of times.
  function likelihoodTable(report, sensor) {
    const n = Math.ceil((LL_MAX - LL_MIN) / LL_STEP) + 1;
    const tbl = new Float64Array(n);
    for (let i = 0; i < n; i++) tbl[i] = logLikelihood(report, Math.exp(LL_MIN + i * LL_STEP), sensor);
    return { tbl, zero: logLikelihood(report, 0, sensor), n };
  }

  function lookup(t, lnc) {
    if (!(lnc > LL_MIN)) return t.zero;
    const f = (lnc - LL_MIN) / LL_STEP;
    const i = f | 0;
    if (i >= t.n - 1) return t.tbl[t.n - 1];
    const w = f - i;
    return t.tbl[i] + w * (t.tbl[i + 1] - t.tbl[i]);
  }

  // Above this many (cell, variant, rate) entries the full joint is not
  // kept. Each (cell, variant) then keeps its total weight and the mean and
  // spread of ln(rate), and draws of the rate use a log-normal.
  const FULL_JOINT_MAX = 4e6;

  function infer(reports, met, opts = {}) {
    const domain = opts.domain || 8000;
    const n = opts.grid || 80;
    const nQ = opts.nQ || 36;
    const qMin = opts.qMin || 0.1;
    const qMax = opts.qMax || 1e4;
    const sensor = { ...DEFAULT_SENSOR, ...(opts.sensor || {}) };
    // A Gaussian plume is only good to about a factor of two even with perfect
    // inputs, and the grid cannot put the source exactly where it is. Treat
    // that as extra log error so the posterior does not become overconfident.
    const modelErr = opts.modelErrorLn === undefined ? MODEL_ERROR_LN : opts.modelErrorLn;
    sensor.sigmaLn = Math.sqrt(sensor.sigmaLn ** 2 + modelErr ** 2);
    const dirSigma = met.windDirSigma || 0;
    const nDir = dirSigma > 0 ? opts.nDir || 7 : 1;

    const cell = domain / n;
    const qs = new Float64Array(nQ);
    const lnq = new Float64Array(nQ);
    for (let m = 0; m < nQ; m++) {
      qs[m] = qMin * Math.pow(qMax / qMin, nQ === 1 ? 0 : m / (nQ - 1));
      lnq[m] = Math.log(qs[m]);
    }

    const dirs = [];
    const dirLogPrior = [];
    for (let j = 0; j < nDir; j++) {
      const off = nDir === 1 ? 0 : -2 * dirSigma + (4 * dirSigma * j) / (nDir - 1);
      dirs.push(off);
      dirLogPrior.push(nDir === 1 ? 0 : -0.5 * (off / dirSigma) ** 2);
    }

    // Release windows, only when timing is asked for and reports are timed.
    // Every start is paired with every duration, equally likely beforehand.
    const timed = reports.some((r) => Number.isFinite(r.t));
    const relOpt = opts.release && timed && opts.release.starts && opts.release.starts.length ? opts.release : null;
    const durations = relOpt ? relOpt.durations || [relOpt.duration === undefined ? Infinity : relOpt.duration] : [Infinity];
    const rels = [];
    if (relOpt) {
      for (let k = 0; k < relOpt.starts.length; k++) {
        for (let d = 0; d < durations.length; d++) {
          const t0 = relOpt.starts[k];
          rels.push({ start: t0, end: t0 + durations[d], jitter: relOpt.jitter || 0, startIdx: k, durIdx: d });
        }
      }
    } else rels.push(null);
    const K = rels.length;

    const variants = [];
    for (let j = 0; j < nDir; j++) for (let k = 0; k < K; k++) variants.push({ off: dirs[j], rel: rels[k], dir: j, logPrior: dirLogPrior[j] });
    const V = variants.length;

    const transport = opts.transport || flatTransport(met);
    const R = reports.length;
    const tables = reports.map((r) => likelihoodTable(r, sensor));
    const times = reports.map((r) => r.t);
    const lnk = new Float64Array(R);
    const N = n * n;
    const full = N * V * nQ <= FULL_JOINT_MAX;
    const joint = full ? new Float32Array(N * V * nQ) : null;
    // Per (cell, variant): log of total weight, and moments of ln q.
    const lw = new Float64Array(N * V);
    const muQ = full ? null : new Float32Array(N * V);
    const sdQ = full ? null : new Float32Array(N * V);
    // Rate and amount marginals, accumulated against a moving reference G.
    let G = -Infinity;
    const qAcc = new Float64Array(nQ);
    const AMT_STEP = 0.1;
    const finiteDur = durations.filter(Number.isFinite);
    const amtLo = finiteDur.length ? Math.log(qMin * Math.min(...finiteDur)) : 0;
    const amtBins = finiteDur.length ? Math.ceil((Math.log(qMax * Math.max(...finiteDur)) - amtLo) / AMT_STEP) + 1 : 0;
    const amtAcc = new Float64Array(amtBins);
    const rescale = (L) => {
      if (L <= G) return;
      if (G > -Infinity) {
        const f = Math.exp(G - L);
        for (let m = 0; m < nQ; m++) qAcc[m] *= f;
        for (let b = 0; b < amtBins; b++) amtAcc[b] *= f;
      }
      G = L;
    };
    let best = { ll: -Infinity, i: 0, vi: 0, m: 0 };
    const llq = new Float64Array(nQ);

    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const src = { x: (ix + 0.5) * cell, y: (iy + 0.5) * cell, q: 1 };
        const i = iy * n + ix;
        for (let j = 0; j < nDir; j++) {
          const ev = transport.source(src, dirs[j]);
          const parts = reports.map((r) => ev.parts(r));
          for (let k = 0; k < K; k++) {
            const vi = j * K + k;
            const rel = rels[k];
            for (let r = 0; r < R; r++) {
              const c = rel ? timedValue(parts[r], times[r], rel) : parts[r].reduce((a, q) => a + q.c, 0);
              lnk[r] = c > 0 ? Math.log(c) : -Infinity;
            }
            const prior = dirLogPrior[j];
            let L = -Infinity;
            let mArg = 0;
            for (let m = 0; m < nQ; m++) {
              let ll = prior;
              const lq = lnq[m];
              for (let r = 0; r < R; r++) ll += lookup(tables[r], lnk[r] + lq);
              llq[m] = ll;
              if (ll > L) {
                L = ll;
                mArg = m;
              }
            }
            if (L > best.ll) best = { ll: L, i, vi, m: mArg };
            let S = 0;
            let s1 = 0;
            let s2 = 0;
            for (let m = 0; m < nQ; m++) {
              const w = Math.exp(llq[m] - L);
              llq[m] = w;
              S += w;
              s1 += w * lnq[m];
              s2 += w * lnq[m] * lnq[m];
            }
            const idx = i * V + vi;
            lw[idx] = L + Math.log(S);
            if (full) {
              const base = idx * nQ;
              for (let m = 0; m < nQ; m++) joint[base + m] = llq[m] / S;
            } else {
              const mu = s1 / S;
              muQ[idx] = mu;
              sdQ[idx] = Math.sqrt(Math.max(0, s2 / S - mu * mu));
            }
            // Marginals of rate and, for releases that stopped, amount.
            rescale(L);
            const f = Math.exp(L - G);
            if (f > 1e-30) {
              for (let m = 0; m < nQ; m++) qAcc[m] += f * llq[m];
              if (rel && Number.isFinite(durations[rel.durIdx])) {
                const lnD = Math.log(durations[rel.durIdx]);
                for (let m = 0; m < nQ; m++) {
                  const b = Math.round((lnq[m] + lnD - amtLo) / AMT_STEP);
                  if (b >= 0 && b < amtBins) amtAcc[b] += f * llq[m];
                }
              }
            }
          }
        }
      }
    }

    // Reports that the single best explanation cannot account for.
    const misfit = [];
    {
      const v = variants[best.vi];
      const src = { x: ((best.i % n) + 0.5) * cell, y: (Math.floor(best.i / n) + 0.5) * cell, q: qs[best.m] };
      const ev = transport.source(src, v.off);
      for (let r = 0; r < R; r++) {
        const ll = logLikelihood(reports[r], ev.at(reports[r], v.rel), sensor);
        if (ll < MISFIT_LOG[reports[r].kind === 'reading' ? 'reading' : 'binary']) misfit.push(r);
      }
    }

    // Normalise the (cell, variant) weights and form marginals.
    let maxLw = -Infinity;
    for (let t = 0; t < lw.length; t++) if (lw[t] > maxLw) maxLw = lw[t];
    const vw = new Float32Array(N * V);
    let total = 0;
    for (let t = 0; t < lw.length; t++) {
      const w = Math.exp(lw[t] - maxLw);
      vw[t] = w;
      total += w;
    }
    const pos = new Float64Array(N);
    const nStarts = relOpt ? relOpt.starts.length : 1;
    const startPost = new Float64Array(nStarts);
    const durPost = new Float64Array(durations.length);
    // Chance the release is still running at the latest report time.
    const nowT = timed ? Math.max(...times.filter(Number.isFinite)) : NaN;
    let pGoing = 0;
    for (let i = 0; i < N; i++) {
      let sc = 0;
      for (let vi = 0; vi < V; vi++) {
        const w = vw[i * V + vi] / total;
        vw[i * V + vi] = w;
        sc += w;
        const rel = variants[vi].rel;
        if (rel) {
          startPost[rel.startIdx] += w;
          durPost[rel.durIdx] += w;
          if (rel.end > nowT) pGoing += w;
        }
      }
      pos[i] = sc;
    }
    const cellMass = Float64Array.from(pos);
    let qSum = 0;
    for (let m = 0; m < nQ; m++) qSum += qAcc[m];
    const qPost = qAcc.map((v) => v / qSum);

    // The true source can sit anywhere inside its cell, and detector positions
    // are never exact. Spread the location answer by that much so a very tight
    // estimate does not become overconfident. Sigma is in metres.
    const blur = opts.positionSigma === undefined ? Math.max(cell, POSITION_SIGMA) : opts.positionSigma;
    if (blur > 0) gaussianBlur(pos, n, blur / cell);

    // Most probable cell and credible regions.
    let top = 0;
    for (let i = 1; i < N; i++) if (pos[i] > pos[top]) top = i;
    const order = Array.from(pos.keys()).sort((a, b) => pos[b] - pos[a]);
    const levels = {};
    for (const level of [0.5, 0.9]) {
      let acc = 0;
      let count = 0;
      for (const i of order) {
        acc += pos[i];
        count++;
        if (acc >= level) {
          levels[level] = { threshold: pos[i], cells: count, areaKm2: (count * cell * cell) / 1e6 };
          break;
        }
      }
    }

    // Posterior mean position.
    let mx = 0;
    let my = 0;
    for (let i = 0; i < N; i++) {
      mx += pos[i] * ((i % n) + 0.5) * cell;
      my += pos[i] * (Math.floor(i / n) + 0.5) * cell;
    }

    let timing = null;
    if (relOpt) {
      const starts = relOpt.starts;
      const quant = (p) => {
        let acc = 0;
        for (let k = 0; k < nStarts; k++) {
          acc += startPost[k];
          if (acc >= p) return starts[k];
        }
        return starts[nStarts - 1];
      };
      let amount = null;
      const amtMass = amtAcc.reduce((a, b) => a + b, 0);
      if (amtMass > 0) {
        const q = (p) => {
          let acc = 0;
          for (let b = 0; b < amtBins; b++) {
            acc += amtAcc[b];
            if (acc >= p * amtMass) return Math.exp(amtLo + b * AMT_STEP);
          }
          return Math.exp(amtLo + (amtBins - 1) * AMT_STEP);
        };
        amount = { p05: q(0.05), median: q(0.5), p95: q(0.95) };
      }
      timing = {
        durations,
        durationPosterior: durPost,
        starts,
        jitter: relOpt.jitter || 0,
        posterior: startPost,
        start: { p05: quant(0.05), p50: quant(0.5), p95: quant(0.95) },
        stillGoing: pGoing,
        // Total released (g), counting only the explanations where it has stopped.
        amount,
      };
    }

    return {
      n,
      cell,
      domain,
      sensor,
      posterior: pos,
      cellMass,
      variantWeights: vw,
      joint,
      muQ,
      sdQ,
      qs,
      dirs,
      variants,
      qPosterior: qPost,
      q: quantilesLog(qs, qPost),
      timing,
      now: timed ? Math.max(...times.filter(Number.isFinite)) : null,
      best: { x: ((top % n) + 0.5) * cell, y: (Math.floor(top / n) + 0.5) * cell },
      mean: { x: mx, y: my },
      levels,
      misfit,
      met,
      transport,
    };
  }

  // Draw one (cell, variant, rate) from the posterior: the cell from the
  // unblurred cell weights, the variant within it, then the rate.
  function makeSampler(result) {
    const { cellMass, variantWeights, joint, muQ, sdQ, qs, variants, n, cell } = result;
    const nQ = qs.length;
    const V = variants.length;
    const cdf = new Float64Array(cellMass.length);
    let acc = 0;
    for (let i = 0; i < cellMass.length; i++) {
      acc += cellMass[i];
      cdf[i] = acc;
    }
    const lnLo = Math.log(qs[0]);
    const lnHi = Math.log(qs[nQ - 1]);
    const pickCell = (u) => sampleIndex(cdf, 0, cdf.length, u * acc);
    const within = (i, rng) => {
      let target = rng() * cellMass[i];
      let vi = 0;
      for (; vi < V - 1; vi++) {
        target -= variantWeights[i * V + vi];
        if (target <= 0) break;
      }
      const idx = i * V + vi;
      let q;
      if (joint) {
        let u = rng();
        let m = 0;
        for (; m < nQ - 1; m++) {
          u -= joint[idx * nQ + m];
          if (u <= 0) break;
        }
        q = qs[m];
      } else {
        q = Math.exp(Math.min(lnHi, Math.max(lnLo, muQ[idx] + sdQ[idx] * gaussian(rng))));
      }
      return { src: { x: ((i % n) + 0.5) * cell, y: (Math.floor(i / n) + 0.5) * cell, q }, variant: variants[vi] };
    };
    return { pickCell, within, draw: (rng) => within(pickCell(rng()), rng) };
  }

  // Separable Gaussian blur of an n × n grid in place, keeping its total.
  function gaussianBlur(a, n, sigmaCells) {
    const r = Math.ceil(3 * sigmaCells);
    const w = [];
    let sw = 0;
    for (let k = -r; k <= r; k++) {
      const v = Math.exp(-(k * k) / (2 * sigmaCells * sigmaCells));
      w.push(v);
      sw += v;
    }
    for (let k = 0; k < w.length; k++) w[k] /= sw;
    const tmp = new Float64Array(n * n);
    const pass = (src, dst, horizontal) => {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          let acc = 0;
          let wsum = 0;
          for (let k = -r; k <= r; k++) {
            const ii = horizontal ? i + k : i;
            const jj = horizontal ? j : j + k;
            if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
            const wk = w[k + r];
            acc += wk * src[jj * n + ii];
            wsum += wk;
          }
          dst[j * n + i] = acc / wsum;
        }
      }
    };
    pass(a, tmp, true);
    pass(tmp, a, false);
    let total = 0;
    for (const v of a) total += v;
    if (total > 0) for (let k = 0; k < a.length; k++) a[k] /= total;
  }

  // Quantiles of q on the log grid, interpolated.
  function quantilesLog(qs, p) {
    const out = {};
    for (const [name, level] of [['p05', 0.05], ['median', 0.5], ['p95', 0.95]]) {
      let acc = 0;
      out[name] = qs[qs.length - 1];
      for (let m = 0; m < qs.length; m++) {
        const prev = acc;
        acc += p[m];
        if (acc >= level) {
          const frac = p[m] > 0 ? (level - prev) / p[m] : 0;
          const lo = m > 0 ? Math.log(qs[m - 1]) : Math.log(qs[0]);
          const hi = Math.log(qs[m]);
          out[name] = Math.exp(m > 0 ? lo + frac * (hi - lo) : hi);
          break;
        }
      }
    }
    return out;
  }

  // Probability, per map cell, that concentration exceeds `threshold` mg/m^3,
  // drawing sources from the posterior. This is the downwind warning area that
  // follows from the source estimate. With a timed release, opts.times lists
  // the moments to check (seconds); a cell counts if it is over at any of them.
  function hazardProbability(result, threshold, samples, rng, opts = {}) {
    const { n, cell, transport } = result;
    const sampler = makeSampler(result);
    const times = result.timing ? opts.times || [result.now] : [null];
    const hits = new Float64Array(n * n);
    for (let s = 0; s < samples; s++) {
      const { src, variant } = sampler.draw(rng);
      const ev = transport.source(src, variant.off);
      for (let c = 0; c < n * n; c++) {
        const p = { x: ((c % n) + 0.5) * cell, y: (Math.floor(c / n) + 0.5) * cell };
        if (!variant.rel) {
          if (ev.at(p) > threshold) hits[c] += 1;
          continue;
        }
        const parts = ev.parts(p);
        for (const t of times) {
          if (timedValue(parts, t, variant.rel) > threshold) {
            hits[c] += 1;
            break;
          }
        }
      }
    }
    for (let c = 0; c < hits.length; c++) hits[c] /= samples;
    return hits;
  }

  // ---------------------------------------------------------------------------
  // Where to put the next detector
  // ---------------------------------------------------------------------------

  // Reading outcomes are grouped into these bins (mg/m^3) for scoring.
  const READING_BINS = [0.003, 0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30];

  // Probability of each possible report outcome given true concentration c.
  function outcomeProbs(c, kind, threshold, sensor, out) {
    if (kind === 'binary') {
      const p = detectProbability(c, threshold, sensor);
      out[0] = p;
      out[1] = 1 - p;
      return 2;
    }
    const mu = Math.log(c + sensor.floor);
    let prev = 0;
    for (let b = 0; b < READING_BINS.length; b++) {
      const cdf = normCdf((Math.log(READING_BINS[b] + sensor.floor) - mu) / sensor.sigmaLn);
      out[b] = cdf - prev;
      prev = cdf;
    }
    out[READING_BINS.length] = 1 - prev;
    return READING_BINS.length + 1;
  }

  function entropy(p, k) {
    let h = 0;
    for (let i = 0; i < k; i++) if (p[i] > 1e-12) h -= p[i] * Math.log2(p[i]);
    return h;
  }

  function sampleIndex(cdf, start, end, u) {
    let lo = start;
    let hi = end - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // Score candidate spots by the expected information (bits) a report from
  // there would give about the source LOCATION. Release rate and wind error
  // are averaged out within each sampled location, so a spot that only pins
  // down the rate scores low.
  //
  //   info = H( average outcome ) - average over locations of H( outcome | location )
  //
  // Returns candidates on a coarse grid and the top picks, spread apart.
  function suggestNext(result, opts, rng) {
    const { domain, posterior, sensor, transport } = result;
    // A new report would be taken at opts.t (seconds), by default the latest report time.
    const tNew = result.timing ? (Number.isFinite(opts.t) ? opts.t : result.now) : undefined;
    const kind = opts.kind || 'binary';
    const threshold = opts.threshold || 0.1;
    const nLoc = opts.locations || 150;
    const perLoc = opts.perLocation || 8;
    const g = opts.grid || 24;
    const top = opts.top || 3;
    const minGap = opts.minGap || domain / 8;
    const exclude = opts.exclude || [];
    // Sample locations, then rate, wind and start within each location.
    const sampler = makeSampler(result);
    const samples = []; // [ [ { ev, rel }, ... perLoc ], ... nLoc ]
    for (let s = 0; s < nLoc; s++) {
      const i = sampler.pickCell(rng());
      const inner = [];
      for (let k = 0; k < perLoc; k++) {
        const { src, variant } = sampler.within(i, rng);
        inner.push({ ev: transport.source(src, variant.off), rel: variant.rel });
      }
      samples.push(inner);
    }

    const K = kind === 'binary' ? 2 : READING_BINS.length + 1;
    const pOne = new Float64Array(K);
    const pLoc = new Float64Array(K);
    const pAll = new Float64Array(K);
    const step = domain / g;
    const info = new Float64Array(g * g);
    for (let cy = 0; cy < g; cy++) {
      for (let cx = 0; cx < g; cx++) {
        const p = { x: (cx + 0.5) * step, y: (cy + 0.5) * step, t: tNew };
        pAll.fill(0);
        let hCond = 0;
        for (const inner of samples) {
          pLoc.fill(0);
          for (const { ev, rel } of inner) {
            const c = ev.at(p, rel);
            outcomeProbs(c, kind, threshold, sensor, pOne);
            for (let b = 0; b < K; b++) pLoc[b] += pOne[b] / inner.length;
          }
          hCond += entropy(pLoc, K) / samples.length;
          for (let b = 0; b < K; b++) pAll[b] += pLoc[b] / samples.length;
        }
        info[cy * g + cx] = Math.max(0, entropy(pAll, K) - hCond);
      }
    }

    // Top picks, at least minGap apart and away from existing detectors.
    const order = Array.from(info.keys()).sort((a, b) => info[b] - info[a]);
    const picks = [];
    for (const idx of order) {
      if (picks.length >= top) break;
      const x = ((idx % g) + 0.5) * step;
      const y = (Math.floor(idx / g) + 0.5) * step;
      const far = (q) => Math.hypot(q.x - x, q.y - y) >= minGap;
      const nearDetector = exclude.some((q) => Math.hypot(q.x - x, q.y - y) < step);
      if (!nearDetector && picks.every(far)) picks.push({ x, y, info: info[idx] });
    }
    return { grid: g, step, info, picks };
  }

  return {
    BRIGGS,
    READING_BINS,
    outcomeProbs,
    suggestNext,
    VALID_X,
    PASQUILL_TABLE,
    STABILITY_CLASSES,
    STABILITY_LABELS,
    DEFAULT_SENSOR,
    MODEL_ERROR_LN,
    LIGHT_WIND,
    SPEED_ERR,
    timeSpread,
    releaseFraction,
    timedValue,
    releaseStarts,
    defaultLookback,
    makeSampler,
    lightWindDirSigma,
    dirSteps,
    SIGMA_V_MIN,
    meanderFraction,
    randomPlumeValue,
    suggestStability,
    sigmaFunctions,
    windUnitVectors,
    concentrationAt,
    plumeValue,
    flatTransport,
    MIN_X,
    MIN_WIND,
    detectProbability,
    logLikelihood,
    normCdf,
    mulberry32,
    gaussian,
    makeScenario,
    firstAlarm,
    trueMet,
    simulateReport,
    infer,
    hazardProbability,
  };
});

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
    if (down <= MIN_X) return 0;
    const cross = rx * vec.cx + ry * vec.cy;
    const u = Math.max(met.windSpeed, MIN_WIND);
    const sy = sig.y(down);
    const sz = sig.z(down);
    const H = met.releaseHeight || 0;
    const c =
      (src.q / (Math.PI * u * sy * sz)) *
      Math.exp(-(cross * cross) / (2 * sy * sy)) *
      Math.exp(-(H * H) / (2 * sz * sz));
    return c * 1000; // g/m^3 -> mg/m^3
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

  // Probability a binary detector alarms given true concentration c.
  function detectProbability(c, threshold, sensor) {
    const s = sensor.sigmaLn;
    const z = (Math.log(c + 1e-12) - Math.log(threshold)) / s;
    return sensor.pFalseAlarm + (1 - sensor.pFalseAlarm - sensor.pMiss) * normCdf(z);
  }

  function logLikelihood(report, c, sensor) {
    if (report.kind === 'reading') {
      const d = (Math.log(c + sensor.floor) - Math.log(report.value + sensor.floor)) / sensor.sigmaLn;
      return -0.5 * d * d;
    }
    const p = detectProbability(c, report.threshold, sensor);
    return Math.log(report.detected ? p : 1 - p);
  }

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

  function trueMet(scenario, met) {
    return { ...met, windFrom: met.windFrom + scenario.windOffset };
  }

  // Generate the report a detector at p would send, given the hidden truth.
  function simulateReport(scenario, met, p, kind, opts, rng) {
    const sensor = { ...DEFAULT_SENSOR, ...(opts.sensor || {}) };
    const c = concentrationAt(scenario.source, p, trueMet(scenario, met));
    if (kind === 'reading') {
      const noisy = (c + sensor.floor) * Math.exp(sensor.sigmaLn * gaussian(rng)) - sensor.floor;
      return { x: p.x, y: p.y, kind, value: Math.max(0, noisy) };
    }
    const pd = detectProbability(c, opts.threshold, sensor);
    return { x: p.x, y: p.y, kind, detected: rng() < pd, threshold: opts.threshold };
  }

  // ---------------------------------------------------------------------------
  // Inference
  // ---------------------------------------------------------------------------

  // Grid posterior over source position (x, y), release rate q and wind
  // direction error. Uniform prior on position, log-uniform on q, normal on
  // the wind error. Wind speed, stability and release height are taken as
  // known from the met report.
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
    for (let m = 0; m < nQ; m++) {
      qs[m] = qMin * Math.pow(qMax / qMin, nQ === 1 ? 0 : m / (nQ - 1));
    }

    const dirs = [];
    const dirLogPrior = [];
    for (let j = 0; j < nDir; j++) {
      const off = nDir === 1 ? 0 : -2 * dirSigma + (4 * dirSigma * j) / (nDir - 1);
      dirs.push(off);
      dirLogPrior.push(nDir === 1 ? 0 : -0.5 * (off / dirSigma) ** 2);
    }

    const sig = sigmaFunctions(met.stability, met.terrain);
    const vecs = dirs.map((off) => windUnitVectors(met.windFrom + off));
    const R = reports.length;
    const k = new Float64Array(R);
    const N = n * n;
    const logw = new Float64Array(N * nDir * nQ);
    let maxLog = -Infinity;

    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const src = { x: (ix + 0.5) * cell, y: (iy + 0.5) * cell, q: 1 };
        const i = iy * n + ix;
        for (let j = 0; j < nDir; j++) {
          const m2 = { ...met, windFrom: met.windFrom + dirs[j] };
          for (let r = 0; r < R; r++) {
            k[r] = concentrationAt(src, reports[r], m2, sig, vecs[j]);
          }
          const base = (i * nDir + j) * nQ;
          for (let m = 0; m < nQ; m++) {
            let ll = dirLogPrior[j];
            for (let r = 0; r < R; r++) ll += logLikelihood(reports[r], qs[m] * k[r], sensor);
            logw[base + m] = ll;
            if (ll > maxLog) maxLog = ll;
          }
        }
      }
    }

    // Normalise into joint weights and marginals.
    const w = new Float64Array(logw.length);
    let total = 0;
    for (let t = 0; t < w.length; t++) {
      w[t] = Math.exp(logw[t] - maxLog);
      total += w[t];
    }
    const pos = new Float64Array(N);
    const qPost = new Float64Array(nQ);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let j = 0; j < nDir; j++) {
        const base = (i * nDir + j) * nQ;
        for (let m = 0; m < nQ; m++) {
          const v = w[base + m] / total;
          w[base + m] = v;
          s += v;
          qPost[m] += v;
        }
      }
      pos[i] = s;
    }

    // Most probable cell and credible regions.
    let best = 0;
    for (let i = 1; i < N; i++) if (pos[i] > pos[best]) best = i;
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

    return {
      n,
      cell,
      domain,
      posterior: pos,
      joint: w,
      qs,
      dirs,
      qPosterior: qPost,
      q: quantilesLog(qs, qPost),
      best: { x: ((best % n) + 0.5) * cell, y: (Math.floor(best / n) + 0.5) * cell },
      mean: { x: mx, y: my },
      levels,
      met,
    };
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
  // follows from the source estimate.
  function hazardProbability(result, threshold, samples, rng) {
    const { n, cell, joint, qs, dirs, met } = result;
    const nDir = dirs.length;
    const nQ = qs.length;
    const cdf = new Float64Array(joint.length);
    let acc = 0;
    for (let t = 0; t < joint.length; t++) {
      acc += joint[t];
      cdf[t] = acc;
    }
    const sig = sigmaFunctions(met.stability, met.terrain);
    const hits = new Float64Array(n * n);
    for (let s = 0; s < samples; s++) {
      const u = rng() * acc;
      let lo = 0;
      let hi = cdf.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cdf[mid] < u) lo = mid + 1;
        else hi = mid;
      }
      const m = lo % nQ;
      const j = Math.floor(lo / nQ) % nDir;
      const i = Math.floor(lo / (nQ * nDir));
      const src = { x: ((i % n) + 0.5) * cell, y: (Math.floor(i / n) + 0.5) * cell, q: qs[m] };
      const m2 = { ...met, windFrom: met.windFrom + dirs[j] };
      const vec = windUnitVectors(m2.windFrom);
      for (let c = 0; c < n * n; c++) {
        const p = { x: ((c % n) + 0.5) * cell, y: (Math.floor(c / n) + 0.5) * cell };
        if (concentrationAt(src, p, m2, sig, vec) > threshold) hits[c] += 1;
      }
    }
    for (let c = 0; c < hits.length; c++) hits[c] /= samples;
    return hits;
  }

  return {
    BRIGGS,
    VALID_X,
    PASQUILL_TABLE,
    STABILITY_CLASSES,
    STABILITY_LABELS,
    DEFAULT_SENSOR,
    MODEL_ERROR_LN,
    suggestStability,
    sigmaFunctions,
    windUnitVectors,
    concentrationAt,
    detectProbability,
    logLikelihood,
    normCdf,
    mulberry32,
    gaussian,
    makeScenario,
    trueMet,
    simulateReport,
    infer,
    hazardProbability,
  };
});

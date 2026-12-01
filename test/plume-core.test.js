// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../plume-core.js');

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('Briggs open country values match Table 4.5', () => {
  const d = P.sigmaFunctions('D', 'open');
  close(d.y(1000), 0.08 * 1000 / Math.sqrt(1.1), 1e-9, 'D sigma y');
  close(d.z(1000), 0.06 * 1000 / Math.sqrt(2.5), 1e-9, 'D sigma z');
  const f = P.sigmaFunctions('F', 'open');
  close(f.z(1000), 16 / 1.3, 1e-9, 'F sigma z');
  const a = P.sigmaFunctions('A', 'open');
  close(a.z(500), 100, 1e-9, 'A sigma z');
});

test('Urban classes merge A,B and E,F and split classes average', () => {
  const u = P.sigmaFunctions('B', 'urban');
  close(u.y(1000), 0.32 * 1000 / Math.sqrt(1.4), 1e-9, 'urban AB sigma y');
  close(u.z(1000), 0.24 * 1000 * Math.sqrt(2), 1e-9, 'urban AB sigma z');
  const cd = P.sigmaFunctions('C-D', 'open');
  const c = P.sigmaFunctions('C', 'open');
  const d = P.sigmaFunctions('D', 'open');
  close(cd.y(2000), (c.y(2000) + d.y(2000)) / 2, 1e-9, 'C-D average');
});

test('Stable air spreads less than unstable air', () => {
  const a = P.sigmaFunctions('A', 'open');
  const f = P.sigmaFunctions('F', 'open');
  assert.ok(f.y(2000) < a.y(2000));
  assert.ok(f.z(2000) < a.z(2000));
});

test('Pasquill table lookups', () => {
  assert.equal(P.suggestStability({ windSpeed: 4, condition: 'strong' }).cls, 'B');
  assert.equal(P.suggestStability({ windSpeed: 1, condition: 'strong' }).cls, 'A');
  assert.equal(P.suggestStability({ windSpeed: 7, condition: 'moderate' }).cls, 'D');
  assert.equal(P.suggestStability({ windSpeed: 2.5, condition: 'nightClear' }).cls, 'F');
  assert.equal(P.suggestStability({ windSpeed: 3, condition: 'overcast' }).cls, 'D');
  assert.equal(P.suggestStability({ windSpeed: 1, condition: 'nightClear' }).assumed, true);
  assert.equal(P.suggestStability({ windSpeed: 4, condition: 'nightClear' }).assumed, false);
});

test('A west wind carries the plume east', () => {
  const v = P.windUnitVectors(270);
  close(v.dx, 1, 1e-12, 'east');
  close(v.dy, 0, 1e-12, 'north');
});

test('Plume is zero upwind, symmetric crosswind and matches the formula', () => {
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0 };
  const src = { x: 0, y: 0, q: 100 };
  assert.equal(P.concentrationAt(src, { x: -500, y: 0 }, met), 0);
  const left = P.concentrationAt(src, { x: 1000, y: 80 }, met);
  const right = P.concentrationAt(src, { x: 1000, y: -80 }, met);
  close(left, right, 1e-12, 'symmetry');
  const s = P.sigmaFunctions('D', 'open');
  const expected = (100 / (Math.PI * 3 * s.y(1000) * s.z(1000))) * 1000;
  close(P.concentrationAt(src, { x: 1000, y: 0 }, met), expected, 1e-9, 'centerline mg/m3');
  assert.ok(P.concentrationAt(src, { x: 3000, y: 0 }, met) < P.concentrationAt(src, { x: 1000, y: 0 }, met));
});

test('Normal CDF', () => {
  close(P.normCdf(0), 0.5, 1e-7, 'Phi(0)');
  close(P.normCdf(1.96), 0.975, 1e-3, 'Phi(1.96)');
  close(P.normCdf(-1.96), 0.025, 1e-3, 'Phi(-1.96)');
});

function ringOfDetectors(src, met, radius, count) {
  const v = P.windUnitVectors(met.windFrom);
  const pts = [];
  for (let i = 0; i < count; i++) {
    const t = -0.5 + i / (count - 1);
    const r = radius * (0.6 + 0.4 * (i % 3) / 2);
    pts.push({
      x: src.x + r * v.dx + t * radius * v.cx,
      y: src.y + r * v.dy + t * radius * v.cy,
    });
  }
  return pts;
}

test('Inversion recovers a source from noisy readings', () => {
  const rng = P.mulberry32(7);
  const met = { windFrom: 250, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 0 };
  const scenario = { source: { x: 2500, y: 3500, q: 200 }, windOffset: 0 };
  const reports = ringOfDetectors(scenario.source, met, 2500, 10).map((p) =>
    P.simulateReport(scenario, met, p, 'reading', { sensor: { sigmaLn: 0.3 } }, rng),
  );
  const r = P.infer(reports, met, { domain: 8000, grid: 80, sensor: { sigmaLn: 0.3 } });
  const err = Math.hypot(r.best.x - 2500, r.best.y - 3500);
  assert.ok(err < 400, `best estimate off by ${err.toFixed(0)} m`);
  const cellIdx = Math.floor(3500 / r.cell) * r.n + Math.floor(2500 / r.cell);
  assert.ok(r.posterior[cellIdx] >= r.levels[0.9].threshold, 'truth inside 90% region');
  assert.ok(r.q.median > 200 / 3 && r.q.median < 200 * 3, `q median ${r.q.median}`);
  let sum = 0;
  for (const v of r.posterior) sum += v;
  close(sum, 1, 1e-9, 'posterior sums to 1');
});

test('Inversion works with detect / no detect reports and wind error', () => {
  const rng = P.mulberry32(11);
  const met = { windFrom: 200, windSpeed: 4, stability: 'C', terrain: 'open', releaseHeight: 0, windDirSigma: 8 };
  const scenario = { source: { x: 4000, y: 5000, q: 500 }, windOffset: 5 };
  const pts = [];
  // A grid of detectors over the whole map, like scattered unit reports.
  for (let gx = 500; gx < 8000; gx += 1000) for (let gy = 500; gy < 8000; gy += 1000) pts.push({ x: gx, y: gy });
  const reports = pts.map((p) => P.simulateReport(scenario, met, p, 'binary', { threshold: 0.5 }, rng));
  assert.ok(reports.some((r) => r.detected), 'at least one detection');
  const r = P.infer(reports, met, { domain: 8000, grid: 60 });
  const cellIdx = Math.floor(5000 / r.cell) * r.n + Math.floor(4000 / r.cell);
  assert.ok(r.posterior[cellIdx] >= r.levels[0.9].threshold, 'truth inside 90% region');
  assert.ok(r.levels[0.9].areaKm2 < 64, 'region smaller than the map');
});

test('90% region holds the true source in most random scenarios', () => {
  let inside = 0;
  const N = 20;
  for (let s = 0; s < N; s++) {
    const rng = P.mulberry32(100 + s);
    const met = {
      windFrom: rng() * 360,
      windSpeed: 2 + rng() * 4,
      stability: ['B', 'C', 'D', 'E'][s % 4],
      terrain: 'open',
      releaseHeight: 0,
      windDirSigma: 10,
    };
    const sc = P.makeScenario({ domain: 8000, met, q: 300, rng });
    const pts = [];
    for (let i = 0; i < 10; i++) pts.push({ x: rng() * 8000, y: rng() * 8000 });
    const reports = pts.map((p, i) =>
      P.simulateReport(sc, met, p, i % 2 ? 'reading' : 'binary', { threshold: 0.1 }, rng),
    );
    const r = P.infer(reports, met, { grid: 40 });
    const c = Math.floor(sc.source.y / r.cell) * r.n + Math.floor(sc.source.x / r.cell);
    if (r.posterior[c] >= r.levels[0.9].threshold) inside++;
  }
  assert.ok(inside / N >= 0.75, `coverage ${inside / N}`);
});

test('Hazard probability is a probability and is high near the true plume', () => {
  const rng = P.mulberry32(3);
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 0 };
  const scenario = { source: { x: 2000, y: 4000, q: 300 }, windOffset: 0 };
  const reports = ringOfDetectors(scenario.source, met, 2500, 8).map((p) =>
    P.simulateReport(scenario, met, p, 'reading', { sensor: { sigmaLn: 0.3 } }, rng),
  );
  const r = P.infer(reports, met, { domain: 8000, grid: 40, sensor: { sigmaLn: 0.3 } });
  const h = P.hazardProbability(r, 1.0, 100, rng);
  for (const v of h) assert.ok(v >= 0 && v <= 1);
  const downwind = Math.floor(4000 / r.cell) * r.n + Math.floor(3500 / r.cell);
  const upwind = Math.floor(4000 / r.cell) * r.n + Math.floor(500 / r.cell);
  assert.ok(h[downwind] > 0.4, `downwind ${h[downwind]}`);
  assert.ok(h[upwind] < 0.1, `upwind ${h[upwind]}`);
});

test('Report outcome probabilities sum to 1', () => {
  const out = new Float64Array(16);
  for (const c of [0, 0.004, 0.1, 2, 50]) {
    for (const kind of ['binary', 'reading']) {
      const k = P.outcomeProbs(c, kind, 0.1, P.DEFAULT_SENSOR, out);
      let s = 0;
      for (let i = 0; i < k; i++) {
        assert.ok(out[i] >= -1e-12);
        s += out[i];
      }
      close(s, 1, 1e-9, `${kind} at ${c}`);
    }
  }
});

test('First alarm lands inside the real plume', () => {
  const rng = P.mulberry32(5);
  const met = { windFrom: 120, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 10 };
  const sc = P.makeScenario({ domain: 8000, met, q: 200, rng });
  const a = P.firstAlarm(sc, met, 0.1, rng);
  assert.ok(a, 'found a point');
  assert.ok(P.concentrationAt(sc.source, a, P.trueMet(sc, met)) >= 0.3);
});

// Start from the first alarm plus two random detectors, then add four more
// either at random or at the top hint. Returns the final 90% area in km^2.
function finalArea(kind, strategy, seed) {
  const rng = P.mulberry32(seed);
  const met = {
    windFrom: rng() * 360,
    windSpeed: 2 + rng() * 4,
    stability: ['B', 'C', 'D', 'E'][seed % 4],
    terrain: 'open',
    releaseHeight: 0,
    windDirSigma: 10,
  };
  const sc = P.makeScenario({ domain: 8000, met, q: 300, rng });
  const srng = P.mulberry32(seed * 7 + 1);
  const reports = [P.simulateReport(sc, met, P.firstAlarm(sc, met, 0.1, rng), kind, { threshold: 0.1, confirmed: kind === 'binary' }, srng)];
  for (let i = 0; i < 2; i++) reports.push(P.simulateReport(sc, met, { x: rng() * 8000, y: rng() * 8000 }, kind, { threshold: 0.1 }, srng));
  let r = P.infer(reports, met, { grid: 40 });
  for (let step = 0; step < 4; step++) {
    const p =
      strategy === 'hint'
        ? P.suggestNext(r, { kind, threshold: 0.1, exclude: reports, top: 1, locations: 100 }, P.mulberry32(seed + step)).picks[0]
        : { x: rng() * 8000, y: rng() * 8000 };
    reports.push(P.simulateReport(sc, met, p, kind, { threshold: 0.1 }, srng));
    r = P.infer(reports, met, { grid: 40 });
  }
  return r.levels[0.9].areaKm2;
}

test('Following the hint shrinks the search area faster than random placement', () => {
  const seeds = [300, 301, 302, 303, 304, 305];
  const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  for (const [kind, factor] of [['reading', 0.5], ['binary', 1]]) {
    const random = median(seeds.map((s) => finalArea(kind, 'random', s)));
    const hint = median(seeds.map((s) => finalArea(kind, 'hint', s)));
    assert.ok(hint < random * factor, `${kind}: hint ${hint.toFixed(1)} km² vs random ${random.toFixed(1)} km²`);
  }
});

test('A confirmed alarm rules out the false alarm explanation', () => {
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 0 };
  const alarm = { x: 4000, y: 4000, kind: 'binary', detected: true, threshold: 0.1 };
  const r1 = P.infer([alarm], met, { grid: 32 });
  const r2 = P.infer([{ ...alarm, confirmed: true }], met, { grid: 32 });
  // Cells downwind of the alarm can never send a plume to it.
  const downwind = Math.floor(4000 / r1.cell) * r1.n + Math.floor(7000 / r1.cell);
  assert.ok(r1.posterior[downwind] > 0, 'unconfirmed alarm leaves some weight everywhere');
  assert.ok(r2.posterior[downwind] < r1.posterior[downwind] / 100, 'confirmed alarm removes it');
});

test('light wind threshold matches the field validation', () => {
  // validation/README.md: below 2 m/s the estimate failed against Project Sagebrush.
  assert.equal(P.LIGHT_WIND, 2);
  assert.ok(P.LIGHT_WIND > P.MIN_WIND);
});

test('reports that cannot all be explained give a finite posterior and are flagged', () => {
  // Two confirmed alarms with a steady wind from the west. The second is
  // upwind of every cell that could reach the first, so no single source on
  // the map explains both. Before the fix the posterior was all NaN.
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 0 };
  const reports = [
    { x: 7900, y: 4000, kind: 'binary', detected: true, confirmed: true, threshold: 0.1 },
    { x: 100, y: 7900, kind: 'binary', detected: true, confirmed: true, threshold: 0.1 },
  ];
  const r = P.infer(reports, met, { grid: 32, nQ: 12 });
  let total = 0;
  for (const v of r.posterior) {
    assert.ok(Number.isFinite(v));
    total += v;
  }
  assert.ok(Math.abs(total - 1) < 1e-9);
  assert.ok(r.levels[0.9] && r.levels[0.5]);
  assert.ok(r.misfit.length >= 1, 'at least one report is flagged');
});

test('consistent reports are not flagged', () => {
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 10 };
  const sc = { source: { x: 2000, y: 4000, q: 200 }, windOffset: 0 };
  const rng = P.mulberry32(3);
  const reports = [
    P.simulateReport(sc, met, { x: 4000, y: 4000 }, 'binary', { threshold: 0.1, confirmed: true }, rng),
    P.simulateReport(sc, met, { x: 5000, y: 4100 }, 'reading', {}, rng),
    P.simulateReport(sc, met, { x: 5000, y: 6000 }, 'binary', { threshold: 0.1 }, rng),
  ];
  assert.deepEqual(P.infer(reports, met, { grid: 32, nQ: 12 }).misfit, []);
});

test('meander is used only in light wind unless asked for', () => {
  const base = { windFrom: 270, stability: 'D', terrain: 'open', releaseHeight: 0 };
  assert.equal(P.meanderFraction({ ...base, windSpeed: 3 }), 0);
  assert.ok(P.meanderFraction({ ...base, windSpeed: 3, meander: true }) > 0);
  const f = P.meanderFraction({ ...base, windSpeed: 1 });
  assert.ok(Math.abs(f - 0.5 / 1.5) < 1e-12, 'F = 2sv^2/(2sv^2+u^2) with sv 0.5');
  assert.equal(P.meanderFraction({ ...base, windSpeed: 1, meander: false }), 0);
});

test('random plume reaches crosswind and stays out of the upwind half', () => {
  const met = { windFrom: 270, windSpeed: 0.8, stability: 'E', terrain: 'open', releaseHeight: 0 };
  const src = { x: 4000, y: 4000, q: 100 };
  const at = (m, p) => P.flatTransport(m).source(src).at(p);
  const p = { x: 4300, y: 4600 }; // 300 m downwind, 600 m to the side
  assert.ok(at(met, p) > 10 * at({ ...met, meander: false }, p), 'meander adds tracer well off the centre line');
  assert.equal(at(met, { x: 3400, y: 4000 }), 0, 'nothing upwind');
});

test('light wind widens the direction spread', () => {
  assert.equal(P.lightWindDirSigma(3, 10), 10);
  assert.equal(P.lightWindDirSigma(2, 10), 10);
  assert.equal(P.lightWindDirSigma(1, 10), 60);
  assert.equal(P.lightWindDirSigma(0.2, 10), 90);
  assert.equal(P.lightWindDirSigma(1.9, 25), 25, 'never narrower than the typed spread');
  assert.equal(P.dirSteps(10), 7);
  assert.equal(P.dirSteps(60), 13);
});

test('a release window delivers its whole duration, wherever and whenever it lands', () => {
  for (const [T, sT, D] of [[300, 60, 60], [900, 200, 300], [60, 20, 1200]]) {
    const rel = { start: 1000, end: 1000 + D };
    let sum = 0;
    for (let t = 0; t < 20000; t += 5) sum += P.releaseFraction(t, rel, T, sT) * 5;
    assert.ok(Math.abs(sum - D) / D < 0.01, `T ${T} D ${D}: ${sum}`);
  }
  // A leak still going reaches full strength after the travel time and stays there.
  const leak = { start: 0, end: Infinity };
  assert.ok(P.releaseFraction(60, leak, 600, 60) < 1e-6, 'not there yet');
  assert.ok(P.releaseFraction(1200, leak, 600, 60) > 0.999, 'fully arrived');
  assert.equal(P.releaseFraction(undefined, leak, 600, 60), 1, 'untimed reports see the steady plume');
});

test('a timed evaluator matches the steady one inside a long release', () => {
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0 };
  const ev = P.flatTransport(met).source({ x: 1000, y: 4000, q: 100 });
  const p = { x: 3000, y: 4050 };
  const steady = ev.at(p);
  assert.ok(Math.abs(ev.at({ ...p, t: 3600 }, { start: 0, end: Infinity }) - steady) / steady < 1e-6);
  assert.ok(ev.at({ ...p, t: 60 }, { start: 0, end: Infinity }) < steady * 1e-3, 'cloud still on its way');
});

// A one minute burst. The first alarm is downwind; 15 to 25 minutes later
// three detectors on the same path, which the cloud crossed long before, read nothing.
function burstCase(seed) {
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 10 };
  const sc = { source: { x: 2000, y: 4000, q: 300 }, windOffset: 0, release: { start: 0, end: 60 } };
  const rng = P.mulberry32(seed);
  const first = P.firstAlarm(sc, met, 0.1, rng);
  const reports = [P.simulateReport(sc, met, first, 'reading', {}, rng)];
  for (const d of [400, 900, 1400]) reports.push(P.simulateReport(sc, met, { x: 2000 + d, y: 4000, t: first.t + 900 + rng() * 600 }, 'reading', {}, rng));
  return { met, sc, first, reports };
}

test('a cloud that has already passed is not evidence against the source', () => {
  const { met, sc, first, reports } = burstCase(11);
  assert.ok(reports.slice(1).every((r) => r.value < 0.05), 'the later detectors read nothing');
  const cellOf = (r) => Math.floor(sc.source.y / r.cell) * r.n + Math.floor(sc.source.x / r.cell);
  const steady = P.infer(reports, met, { grid: 40, nQ: 20 });
  const timed = P.infer(reports, met, { grid: 40, nQ: 20, release: { ...P.releaseStarts(first.t, 3600, 8), durations: [60, 300, 1200, Infinity] } });
  assert.ok(timed.posterior[cellOf(timed)] >= timed.levels[0.9].threshold, 'timed: true source inside the 90% area');
  assert.ok(timed.levels[0.9].areaKm2 < steady.levels[0.9].areaKm2, 'timed: tighter than steady');
  assert.ok(timed.timing.stillGoing < 0.5, 'probably stopped');
});

test('reports that keep alarming point to a leak still going', () => {
  const met = { windFrom: 270, windSpeed: 3, stability: 'D', terrain: 'open', releaseHeight: 0, windDirSigma: 10 };
  const sc = { source: { x: 2000, y: 4000, q: 300 }, windOffset: 0, release: { start: 0, end: Infinity } };
  const rng = P.mulberry32(5);
  const first = P.firstAlarm(sc, met, 0.1, rng);
  const reports = [P.simulateReport(sc, met, first, 'reading', {}, rng)];
  for (const dt of [600, 1200, 1800]) reports.push(P.simulateReport(sc, met, { x: first.x, y: first.y, t: first.t + dt }, 'reading', {}, rng));
  const r = P.infer(reports, met, { grid: 32, nQ: 20, release: { ...P.releaseStarts(first.t, 3600, 8), durations: [60, 300, 1200, Infinity] } });
  assert.ok(r.timing.stillGoing > 0.8, `P(still going) ${r.timing.stillGoing}`);
});

test('hazard and hints work with the compact posterior', () => {
  const { met, first, reports } = burstCase(11);
  const r = P.infer(reports, met, { grid: 40, nQ: 20, release: { ...P.releaseStarts(first.t, 3600, 8), durations: [60, 300, 1200, Infinity] } });
  assert.equal(r.joint, null, 'too big for the full joint');
  const h = P.hazardProbability(r, 0.05, 40, P.mulberry32(1), { times: [r.now, r.now + 600] });
  assert.ok(h.every((v) => v >= 0 && v <= 1));
  const s = P.suggestNext(r, { kind: 'reading', top: 2, locations: 30, grid: 12 }, P.mulberry32(2));
  assert.equal(s.picks.length, 2);
});

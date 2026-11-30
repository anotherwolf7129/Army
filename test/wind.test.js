// Run with: npm test
// Synthetic terrain only: flat ground, an isolated hill and a straight valley.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../plume-core.js');
const W = require('../wind.js');

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const deg = (r) => (r * 180) / Math.PI;

// n × n grid over `size` metres, elevation from f(x, y) at cell centres.
function grid(n, size, f) {
  const cell = size / n;
  const z = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z[j * n + i] = f((i + 0.5) * cell, (j + 0.5) * cell);
  return { n, cell, z };
}

// Direction the air moves toward, degrees clockwise from north.
const heading = (u, v) => (deg(Math.atan2(u, v)) + 360) % 360;

test('flat ground leaves the reported wind unchanged', () => {
  const g = grid(48, 8000, () => 120);
  const f = W.solveWind({ ...g, depth: 500, windFrom: 250, windSpeed: 3 });
  for (let k = 0; k < f.u.length; k++) {
    close(f.u[k], 3 * Math.sin((70 * Math.PI) / 180), 1e-9, 'u');
    close(f.v[k], 3 * Math.cos((70 * Math.PI) / 180), 1e-9, 'v');
  }
});

test('the terrain transport reproduces the straight plume on flat ground', () => {
  const met = { windFrom: 200, windSpeed: 4, stability: 'D', terrain: 'open', releaseHeight: 0 };
  const flat = P.flatTransport(met);
  const ter = W.terrainTransport(met, grid(64, 8000, () => 50));
  const rng = P.mulberry32(9);
  let checked = 0;
  for (let t = 0; t < 40; t++) {
    const src = { x: 2000 + rng() * 4000, y: 2000 + rng() * 4000, q: 100 };
    for (let k = 0; k < 20; k++) {
      const p = { x: rng() * 8000, y: rng() * 8000 };
      const a = flat.source(src, 5).at(p);
      const b = ter.source(src, 5).at(p);
      close(b, a, 1e-9 + 1e-9 * a, `at (${p.x.toFixed(0)}, ${p.y.toFixed(0)})`);
      if (a > 0) checked++;
    }
  }
  assert.ok(checked > 50, 'enough points inside plumes');
});

test('the solved wind conserves mass in the layer', () => {
  const g = grid(64, 8000, (x, y) => 100 + 600 * Math.exp(-(((x - 4000) / 900) ** 2 + ((y - 4200) / 700) ** 2)));
  const f = W.solveWind({ ...g, depth: 400, windFrom: 270, windSpeed: 3 });
  assert.ok(f.residual < 1e-6, `solver residual ${f.residual}`);
  assert.ok(f.divMax < 1e-5, `largest relative net flux ${f.divMax}`);
});

test('a shallow layer sends air around a hill, a deep one mostly over it', () => {
  const hill = (x, y) => 100 + 600 * Math.exp(-(((x - 4000) / 700) ** 2 + ((y - 4000) / 700) ** 2));
  const g = grid(80, 8000, hill);
  const closest = (depth) => {
    const f = W.solveWind({ ...g, depth, windFrom: 270, windSpeed: 3 });
    const tr = W.trace(f, 500, 4100); // aimed just north of the summit
    let best = Infinity;
    for (let i = 0; i < tr.x.length; i++) best = Math.min(best, Math.hypot(tr.x[i] - 4000, tr.y[i] - 4000));
    return best;
  };
  const shallow = closest(250); // summit is far above the lid
  const deep = closest(3000);
  assert.ok(deep < 200, `deep layer passes near the summit (${deep.toFixed(0)} m)`);
  assert.ok(shallow > 2.5 * deep && shallow > 400, `shallow layer goes round (${shallow.toFixed(0)} m vs ${deep.toFixed(0)} m)`);
});

test('a valley turns a crossing wind along its axis', () => {
  // East-west valley 1.2 km wide between ridges 500 m higher.
  const valley = (x, y) => 100 + 500 * Math.min(1, Math.max(0, (Math.abs(y - 4000) - 600) / 600));
  const g = grid(80, 8000, valley);
  const f = W.solveWind({ ...g, depth: 200, windFrom: 225, windSpeed: 3 }); // reported: from the south west
  const mid = W.windAt(f, 4000, 4000);
  const h = heading(mid.u, mid.v);
  // Reported heading is 45°. Along the valley is 90°.
  assert.ok(Math.abs(h - 90) < 15, `valley floor wind heads ${h.toFixed(0)}°`);
  const deep = W.solveWind({ ...g, depth: 4000, windFrom: 225, windSpeed: 3 });
  const hd = heading(W.windAt(deep, 4000, 4000).u, W.windAt(deep, 4000, 4000).v);
  assert.ok(Math.abs(hd - 45) < 20, `deep layer keeps closer to the report (${hd.toFixed(0)}°)`);
});

test('the curved plume follows the valley', () => {
  const valley = (x, y) => 100 + 500 * Math.min(1, Math.max(0, (Math.abs(y - 4000) - 600) / 600));
  const met = { windFrom: 225, windSpeed: 3, stability: 'F', terrain: 'open', releaseHeight: 0 };
  const ter = W.terrainTransport(met, grid(80, 8000, valley), { depth: 200 });
  const flat = P.flatTransport(met);
  const src = { x: 1500, y: 4000, q: 100 };
  const inValley = { x: 4500, y: 4000 }; // 3 km down the valley
  const straightLine = { x: 1500 + 3000 * Math.SQRT1_2, y: 4000 + 3000 * Math.SQRT1_2 }; // up over the ridge
  assert.ok(ter.source(src).at(inValley) > 10 * ter.source(src).at(straightLine), 'terrain plume stays in the valley');
  assert.ok(flat.source(src).at(straightLine) > 10 * flat.source(src).at(inValley), 'flat plume would cross the ridge');
});

test('inversion over terrain keeps its calibration', () => {
  // Hilly synthetic map. Truth and model share the terrain wind, so this
  // checks the inversion machinery over curved plumes, not the wind model.
  const hills = (x, y) =>
    100 + 350 * Math.exp(-(((x - 2500) / 900) ** 2 + ((y - 5200) / 1100) ** 2)) + 300 * Math.exp(-(((x - 5600) / 800) ** 2 + ((y - 2600) / 900) ** 2));
  const g = grid(64, 8000, hills);
  let inside = 0;
  const N = 8;
  for (let s = 0; s < N; s++) {
    const rng = P.mulberry32(500 + s);
    const met = { windFrom: rng() * 360, windSpeed: 2 + rng() * 3, stability: ['C', 'D', 'E', 'F'][s % 4], terrain: 'open', releaseHeight: 0, windDirSigma: 8 };
    const tr = W.terrainTransport(met, g);
    const sc = P.makeScenario({ domain: 8000, met, q: 300, rng, margin: 0.25 });
    const srng = P.mulberry32(s * 13 + 1);
    const a = P.firstAlarm(sc, met, 0.1, rng, { transport: tr });
    assert.ok(a, 'first alarm placed');
    const reports = [P.simulateReport(sc, met, a, 'binary', { threshold: 0.1, confirmed: true, transport: tr }, srng)];
    for (let i = 0; i < 8; i++) {
      reports.push(P.simulateReport(sc, met, { x: rng() * 8000, y: rng() * 8000 }, i % 2 ? 'reading' : 'binary', { threshold: 0.1, transport: tr }, srng));
    }
    const r = P.infer(reports, met, { grid: 32, transport: tr });
    const c = Math.floor(sc.source.y / r.cell) * r.n + Math.floor(sc.source.x / r.cell);
    if (r.posterior[c] >= r.levels[0.9].threshold) inside++;
  }
  assert.ok(inside >= 6, `true source inside the 90% area in ${inside} of ${N}`);
});

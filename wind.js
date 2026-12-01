/*
 * wind.js
 *
 * Wind that follows terrain, and a plume that follows the wind.
 *
 * The wind is a mass-consistent field for a shallow layer of air whose top is
 * flat, at the lowest ground on the map plus a mixing depth. Where the ground
 * rises the layer gets thinner. The field is the one closest to the reported
 * wind that still conserves mass in that layer:
 *
 *   minimise  ∫ h |v − v0|²   subject to   ∇·(h v) = 0
 *   which gives  v = v0 + ∇λ,   ∇·(h ∇λ) = −∇·(h v0)
 *
 * This is the same idea as diagnostic models such as WindNinja, reduced to one
 * layer. A shallow layer (a stable night) sends air around ridges and along
 * valleys. A deep layer (a sunny afternoon) lets it pass over them. It is a
 * simplification and has not been validated against measured wind.
 *
 * The plume then follows the streamline from the source. Distance along the
 * streamline and distance across it replace the straight-line downwind and
 * crosswind distances in the Gaussian plume. On flat ground the streamline is
 * straight and the result is exactly the straight plume.
 *
 * No dependencies beyond plume-core.js. Loads as a plain <script>
 * (window.Wind) or with require() in Node.
 */
(function (root, factory) {
  const P = typeof module === 'object' && module.exports ? require('./plume-core.js') : root.PlumeCore;
  const api = factory(P);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Wind = api;
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  // Assumed mixing depth by stability class, in metres. Daytime mixed layers
  // over land are typically one to a few kilometres deep, night-time stable
  // layers a few hundred metres or less. These are rough defaults to be
  // replaced by a measured or forecast value when one is available.
  const DEFAULT_DEPTH = { A: 1500, 'A-B': 1400, B: 1300, 'B-C': 1200, C: 1100, 'C-D': 900, D: 800, E: 400, F: 200 };

  function defaultDepth(stability) {
    return DEFAULT_DEPTH[stability] || 800;
  }

  // Layer thickness over each cell. Cells with no elevation get the full depth.
  // Ground above the lid still gets a thin layer so flow is strongly blocked
  // there but the problem stays well posed.
  function layerThickness(z, depth) {
    let zmin = Infinity;
    for (const v of z) if (Number.isFinite(v) && v < zmin) zmin = v;
    if (!Number.isFinite(zmin)) zmin = 0;
    const lid = zmin + depth;
    const hMin = 0.05 * depth;
    const h = new Float64Array(z.length);
    for (let k = 0; k < z.length; k++) h[k] = Number.isFinite(z[k]) ? Math.max(hMin, lid - z[k]) : depth;
    return { h, zmin, lid };
  }

  // Solve for the adjusted wind on an n × n grid of cells (row 0 south).
  // Boundary: λ = 0 just outside the map, so air may enter and leave freely.
  // The starting wind is either one wind for the whole map (windFrom,
  // windSpeed) or a field `base` = { u, v } per cell, east and north in m/s,
  // for example interpolated from several weather stations. `rotate` turns
  // the starting wind clockwise by that many degrees (the wind error offsets).
  function solveWind({ z, n, cell, depth, windFrom, windSpeed, base, rotate = 0, tol = 1e-8, maxIter = 4000 }) {
    const N = n * n;
    if (!z) z = new Float64Array(N);
    const { h, zmin, lid } = layerThickness(z, depth);
    const U0 = new Float64Array(N);
    const V0 = new Float64Array(N);
    if (base) {
      // Wind "from" turns clockwise, so the vector it blows along turns clockwise too.
      const a = (rotate * Math.PI) / 180;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      for (let k = 0; k < N; k++) {
        U0[k] = base.u[k] * c + base.v[k] * sn;
        V0[k] = -base.u[k] * sn + base.v[k] * c;
      }
    } else {
      const phi = ((windFrom + rotate + 180) * Math.PI) / 180;
      U0.fill(windSpeed * Math.sin(phi));
      V0.fill(windSpeed * Math.cos(phi));
    }
    let meanSpeed = 0;
    for (let k = 0; k < N; k++) meanSpeed += Math.hypot(U0[k], V0[k]) / N;
    // Starting wind on cell faces: the average of the two cells, or the cell's
    // own value on the map edge.
    const ue = (k, i) => (i < n - 1 ? 0.5 * (U0[k] + U0[k + 1]) : U0[k]);
    const uw = (k, i) => (i > 0 ? 0.5 * (U0[k] + U0[k - 1]) : U0[k]);
    const vn = (k, j) => (j < n - 1 ? 0.5 * (V0[k] + V0[k + n]) : V0[k]);
    const vs = (k, j) => (j > 0 ? 0.5 * (V0[k] + V0[k - n]) : V0[k]);

    // Face thickness: east face of each cell (he) and north face (hn).
    // Faces on the map edge use the cell's own thickness.
    const he = new Float64Array(N);
    const hn = new Float64Array(N);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        he[k] = i < n - 1 ? 0.5 * (h[k] + h[k + 1]) : h[k];
        hn[k] = j < n - 1 ? 0.5 * (h[k] + h[k + n]) : h[k];
      }
    }
    const hw = (k, i) => (i > 0 ? he[k - 1] : h[k]);
    const hs = (k, j) => (j > 0 ? hn[k - n] : h[k]);

    // M λ = b with M λ_k = Σ faces h_f (λ_k − λ_neighbour), λ = 0 outside,
    // and b_k = cell · Σ faces h_f (v0 · outward normal).
    const b = new Float64Array(N);
    const diag = new Float64Array(N);
    let bNorm = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        b[k] = cell * (he[k] * ue(k, i) - hw(k, i) * uw(k, i) + hn[k] * vn(k, j) - hs(k, j) * vs(k, j));
        diag[k] = he[k] + hw(k, i) + hn[k] + hs(k, j);
        bNorm += b[k] * b[k];
      }
    }
    const apply = (x, out) => {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const k = j * n + i;
          const e = i < n - 1 ? x[k + 1] : 0;
          const w = i > 0 ? x[k - 1] : 0;
          const no = j < n - 1 ? x[k + n] : 0;
          const so = j > 0 ? x[k - n] : 0;
          out[k] = diag[k] * x[k] - he[k] * e - hw(k, i) * w - hn[k] * no - hs(k, j) * so;
        }
      }
    };

    // Preconditioned conjugate gradient (Jacobi).
    const lam = new Float64Array(N);
    let iterations = 0;
    let rel = 0;
    if (bNorm > 0) {
      const r = Float64Array.from(b);
      const zv = new Float64Array(N);
      const p = new Float64Array(N);
      const Ap = new Float64Array(N);
      for (let k = 0; k < N; k++) zv[k] = r[k] / diag[k];
      p.set(zv);
      let rz = 0;
      for (let k = 0; k < N; k++) rz += r[k] * zv[k];
      const stop = tol * tol * bNorm;
      for (iterations = 0; iterations < maxIter; iterations++) {
        apply(p, Ap);
        let pAp = 0;
        for (let k = 0; k < N; k++) pAp += p[k] * Ap[k];
        const alpha = rz / pAp;
        let rr = 0;
        for (let k = 0; k < N; k++) {
          lam[k] += alpha * p[k];
          r[k] -= alpha * Ap[k];
          rr += r[k] * r[k];
        }
        if (rr < stop) {
          iterations++;
          break;
        }
        for (let k = 0; k < N; k++) zv[k] = r[k] / diag[k];
        let rzNew = 0;
        for (let k = 0; k < N; k++) rzNew += r[k] * zv[k];
        const beta = rzNew / rz;
        rz = rzNew;
        for (let k = 0; k < N; k++) p[k] = zv[k] + beta * p[k];
      }
      let rr = 0;
      for (let k = 0; k < N; k++) rr += r[k] * r[k];
      rel = Math.sqrt(rr / bNorm);
    }

    // Cell-centre velocity, v = v0 + ∇λ, central differences with λ = 0 outside.
    const u = new Float64Array(N);
    const v = new Float64Array(N);
    const L = (i, j) => (i < 0 || j < 0 || i >= n || j >= n ? 0 : lam[j * n + i]);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        u[k] = U0[k] + (L(i + 1, j) - L(i - 1, j)) / (2 * cell);
        v[k] = V0[k] + (L(i, j + 1) - L(i, j - 1)) / (2 * cell);
      }
    }

    // Largest net flux out of any cell, relative to the flux the reported wind
    // carries through one face. Near zero means mass is conserved.
    let divMax = 0;
    const ref = meanSpeed * depth * cell || 1;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const fe = he[k] * (ue(k, i) * cell + (L(i + 1, j) - L(i, j)));
        const fw = hw(k, i) * (uw(k, i) * cell + (L(i, j) - L(i - 1, j)));
        const fn = hn[k] * (vn(k, j) * cell + (L(i, j + 1) - L(i, j)));
        const fs = hs(k, j) * (vs(k, j) * cell + (L(i, j) - L(i, j - 1)));
        divMax = Math.max(divMax, Math.abs(fe - fw + fn - fs) / ref);
      }
    }

    return { n, cell, size: n * cell, u, v, h, zmin, lid, depth, windFrom, windSpeed, meanSpeed, iterations, residual: rel, divMax };
  }

  // Bilinear wind at a point. Outside the map the edge value is used.
  function windAt(f, x, y) {
    const n = f.n;
    const fx = Math.max(0, Math.min(n - 1, x / f.cell - 0.5));
    const fy = Math.max(0, Math.min(n - 1, y / f.cell - 0.5));
    const i0 = Math.min(n - 2, Math.floor(fx));
    const j0 = Math.min(n - 2, Math.floor(fy));
    const ax = fx - i0;
    const ay = fy - j0;
    const k = j0 * n + i0;
    const mix = (a) => (a[k] * (1 - ax) + a[k + 1] * ax) * (1 - ay) + (a[k + n] * (1 - ax) + a[k + n + 1] * ax) * ay;
    return { u: mix(f.u), v: mix(f.v) };
  }

  // Follow the wind from (x0, y0) until it leaves the map. Midpoint (RK2)
  // steps of fixed length. Returns points with arc length s and travel time t.
  function trace(f, x0, y0, { step = f.cell, maxLen = 3 * f.size, minSpeed = 0.05 } = {}) {
    const xs = [x0];
    const ys = [y0];
    const ss = [0];
    const ts = [0];
    let x = x0;
    let y = y0;
    let s = 0;
    let t = 0;
    while (s < maxLen) {
      const a = windAt(f, x, y);
      const sa = Math.hypot(a.u, a.v);
      if (sa < minSpeed) break;
      const mx = x + 0.5 * step * (a.u / sa);
      const my = y + 0.5 * step * (a.v / sa);
      const m = windAt(f, mx, my);
      const sm = Math.hypot(m.u, m.v);
      if (sm < minSpeed) break;
      x += step * (m.u / sm);
      y += step * (m.v / sm);
      s += step;
      t += step / sm;
      xs.push(x);
      ys.push(y);
      ss.push(s);
      ts.push(t);
      if (x < 0 || y < 0 || x > f.size || y > f.size) break;
    }
    return { x: Float64Array.from(xs), y: Float64Array.from(ys), s: Float64Array.from(ss), t: Float64Array.from(ts) };
  }

  // A source whose plume follows the streamline from it.
  function streamSource(f, src, sig, H, met) {
    const tr = trace(f, src.x, src.y);
    const m = tr.x.length;
    const F = met ? P.meanderFraction(met) : 0;
    // Downwind half circle by the wind leaving the source.
    const ux = m > 1 ? tr.x[1] - tr.x[0] : 0;
    const uy = m > 1 ? tr.y[1] - tr.y[0] : 0;
    const sv = Math.max(P.SIGMA_V_MIN, (met && met.sigmaV) || 0);
    const uR = Math.sqrt(Math.max(0, (met && met.windSpeed) || 0) ** 2 + 2 * sv * sv);
    function parts(p) {
      const c = coherentPart(p);
      const out = [{ c: (1 - F) * c.c, T: c.T, sT: c.sT }];
      if (F > 0 && m > 1) {
        const r = Math.hypot(p.x - src.x, p.y - src.y);
        const TR = r / uR;
        out.push({
          c: F * P.randomPlumeValue(src.q, r, met, sig, H, (p.x - src.x) * ux + (p.y - src.y) * uy),
          T: TR,
          sT: r > 0 ? P.timeSpread(TR, sig.y(r), uR) : 1,
        });
      }
      return out;
    }
    return {
      path: tr,
      parts,
      at(p, rel) {
        const ps = parts(p);
        if (!rel || !Number.isFinite(p.t)) return ps.length === 1 ? ps[0].c : ps[0].c + ps[1].c;
        return P.timedValue(ps, p.t, rel);
      },
      coherent: (p) => coherentPart(p).c,
      centerline,
    };
    function coherentPart(p) {
        if (m < 2) return { c: 0, T: 0, sT: 1 };
        let best = Infinity;
        let along = 0;
        let time = 0;
        for (let i = 0; i < m - 1; i++) {
          const ax = tr.x[i];
          const ay = tr.y[i];
          const dx = tr.x[i + 1] - ax;
          const dy = tr.y[i + 1] - ay;
          const L2 = dx * dx + dy * dy;
          let q = ((p.x - ax) * dx + (p.y - ay) * dy) / L2;
          if (q < 0) q = 0; // nothing upwind of the source
          if (q > 1 && i < m - 2) q = 1; // the last segment extends as a ray
          const ex = ax + q * dx - p.x;
          const ey = ay + q * dy - p.y;
          const d2 = ex * ex + ey * ey;
          if (d2 < best) {
            best = d2;
            const L = Math.sqrt(L2);
            along = tr.s[i] + q * L;
            time = tr.t[i] + q * (tr.t[i + 1] - tr.t[i]);
          }
        }
        if (!(time > 0)) return { c: 0, T: 0, sT: 1 };
        const u = along / time;
        return { c: P.plumeValue(src.q, along, Math.sqrt(best), u, sig, H), T: time, sT: P.timeSpread(time, sig.y(along), u) };
    }
    function centerline(down) {
        if (m < 2 || down > tr.s[m - 1]) return null;
        let i = 0;
        while (i < m - 2 && tr.s[i + 1] < down) i++;
        const L = tr.s[i + 1] - tr.s[i];
        const q = (down - tr.s[i]) / L;
        const tx = (tr.x[i + 1] - tr.x[i]) / L;
        const ty = (tr.y[i + 1] - tr.y[i]) / L;
        // Same handedness as the flat plume's crosswind vector.
        return { x: tr.x[i] + q * (tr.x[i + 1] - tr.x[i]), y: tr.y[i] + q * (tr.y[i + 1] - tr.y[i]), nx: ty, ny: -tx };
    }
  }

  // Transport over terrain. grid is { z, n, cell } from Terrain.gridElevation,
  // row 0 south; z may be left out for flat ground. `base` is an optional
  // starting wind field { u, v } on the same grid, such as winds interpolated
  // from weather stations; without it the reported wind is used everywhere.
  // Fields for each wind offset are solved once and kept.
  function terrainTransport(met, grid, { depth, base } = {}) {
    const d = depth || defaultDepth(met.stability);
    const sig = P.sigmaFunctions(met.stability, met.terrain);
    const H = met.releaseHeight || 0;
    const fields = new Map();
    const fieldFor = (off) => {
      const key = off.toFixed(4);
      let f = fields.get(key);
      if (!f) {
        f = base
          ? solveWind({ z: grid.z, n: grid.n, cell: grid.cell, depth: d, base, rotate: off, windFrom: met.windFrom, windSpeed: met.windSpeed })
          : solveWind({ z: grid.z, n: grid.n, cell: grid.cell, depth: d, windFrom: met.windFrom + off, windSpeed: met.windSpeed });
        fields.set(key, f);
      }
      return f;
    };
    return {
      kind: base ? (grid.z ? 'terrain+stations' : 'stations') : 'terrain',
      met,
      depth: d,
      field: fieldFor,
      source(src, off = 0) {
        return streamSource(fieldFor(off), src, sig, H, met);
      },
    };
  }

  return { DEFAULT_DEPTH, defaultDepth, layerThickness, solveWind, windAt, trace, streamSource, terrainTransport };
});

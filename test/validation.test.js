'use strict';
// Fast checks on the Project Sagebrush validation data and helpers.
// The full scoring run is `npm run validate`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const load = () => import('../validation/sagebrush.mjs');

test('Sagebrush data file is unchanged', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'validation', 'data', 'psb1.txt'), 'utf8').replace(/\n$/, '');
  const hash = crypto.createHash('sha256').update(text).digest('hex');
  assert.equal(hash, 'a7c60221db9a72aef738c54c9988beb72e50770fc7167eaeace76248a989b21b');
});

test('Sagebrush data loads with five tests of twelve bags', async () => {
  const { loadSagebrush } = await load();
  const iops = loadSagebrush();
  assert.equal(iops.length, 5);
  for (const iop of iops) {
    assert.equal(iop.samplers.length, 115);
    assert.equal(iop.periods.length, 12);
    for (const p of iop.periods) assert.equal(p.ppt.length, 115);
  }
  assert.deepEqual(
    iops.map((i) => i.rate),
    [10.177, 9.986, 9.93, 1.043, 1.03],
  );
});

test('pptv converts to mg/m^3 with the ideal gas law', async () => {
  const { pptToMg } = await load();
  // 1 ppmv SF6 at 25 C and 1 atm (29.921 inHg) is 146.06 / 24.465 = 5.97 mg/m^3.
  assert.ok(Math.abs(pptToMg(1e6, 29.921, 25) - 5.97) < 0.01);
});

test('forward check runs and the plume points the right way in steady wind', async () => {
  const { loadSagebrush, buildCases, forwardCheck } = await load();
  const cases = buildCases(loadSagebrush()).filter((c) => c.iop === 3);
  const f = forwardCheck(cases);
  assert.ok(f.arcs > 30);
  // Test 3 had steady 8 to 10 m/s wind, so most measured plume should be predicted.
  assert.ok(f.missedPlume < 0.2, `missed ${f.missedPlume}`);
});

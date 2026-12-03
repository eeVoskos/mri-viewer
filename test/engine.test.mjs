// Numerical and geometry checks ported from the original Python suite.
// They verify arithmetic and geometry, not diagnostic accuracy.
import test from "node:test";
import assert from "node:assert/strict";
import {world, index, linkedPlane, regionStats, measurementsCsv, resampleRigid, registrationQc, mutualInformation, buildVolume} from "../app/engine/quantitative.js";
import {componentCandidates, suggestCandidates, validateSettings} from "../app/engine/candidates.js";
import {percentile, edt2d, label3d, gaussian2d} from "../app/engine/ndimage.js";
import {buildStudy} from "../app/engine/study.js";

const geometry = ({shape = [8, 12, 16], spacing = [1, 1, 2], origin = [0, 0, 0], direction = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], thickness} = {}) =>
  ({shape, spacing, origin, direction, thickness: thickness ?? spacing[2]});
const near = (a, b, tol = 1e-5) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const volumeOf = (shape, fn) => {
  const out = new Float32Array(shape[0] * shape[1] * shape[2]);
  for (let z = 0; z < shape[0]; z++) for (let y = 0; y < shape[1]; y++) for (let x = 0; x < shape[2]; x++) out[(z * shape[1] + y) * shape[2] + x] = fn(z, y, x);
  return out;
};

test("oblique world/index round trip", () => {
  const a = 0.37, v = geometry({spacing: [0.8, 1.3, 2.4], origin: [-150, -90, -30], direction: [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]]});
  index(v, world(v, 7.25, 3.5, 2.1)).forEach((value, i) => near(value, [7.25, 3.5, 2.1][i], 1e-10));
});

test("percent change uses phase means over a common mask", () => {
  const reference = new Float32Array(81).fill(100), middle = reference.map(v => v * 1.5), late = reference.map(v => v * 1.2);
  reference[4 * 9 + 4] = 0; late[4 * 9 + 5] = NaN;
  const [r] = regionStats([reference, middle, late], reference, 4, 4, 2, [1, 1], 5, [9, 9]);
  assert.equal(r.drawnCount, 13); assert.equal(r.count, 11); assert.equal(r.areaMm2, 11);
  r.relativePercent.forEach((v, i) => near(v, [0, 50, 20][i]));
});

test("empty signal gate is missing, not zero", () => {
  const pixels = new Float32Array(25);
  const [r] = regionStats([pixels, pixels], pixels, 2, 2, 2, [1, 1], 1, [5, 5]);
  assert.equal(r.count, 0); assert.deepEqual(r.means, [null, null]); assert.deepEqual(r.relativePercent, [null, null]);
});

test("linked slice gap is not interpolated", () => {
  const reference = geometry({shape: [10, 8, 8], spacing: [1, 1, 1]}), source = geometry({shape: [3, 8, 8], spacing: [1, 1, 5], thickness: 2});
  const values = volumeOf(source.shape, z => z * 100);
  let [p, meta] = linkedPlane(reference, source, values, 2);
  assert.equal(meta.covered, false); assert.ok(p.every(Number.isNaN));
  [p, meta] = linkedPlane(reference, source, values, 5);
  assert.equal(meta.covered, true); assert.ok(p.every(v => v === 100));
});

test("linked physical shift and bilinear values", () => {
  const reference = geometry({shape: [3, 5, 5], spacing: [1, 1, 2], origin: [0.5, 0.5, 0]}), source = geometry({shape: [3, 8, 8], spacing: [1, 1, 2]});
  const [p, meta] = linkedPlane(reference, source, volumeOf(source.shape, (z, y, x) => x + 10 * y + 100 * z), 1);
  assert.ok(meta.covered); near(p[2 * 5 + 3], 128.5);
});

test("linked outside volume is missing", () => {
  const [p, meta] = linkedPlane(geometry({shape: [20, 8, 8]}), geometry({shape: [3, 8, 8]}), new Float32Array(3 * 64).fill(1), 15);
  assert.equal(meta.covered, false); assert.ok(p.every(Number.isNaN));
});

test("rigid resampling follows the fixed->moving convention and NaN-fills outside", () => {
  const g = geometry({shape: [16, 20, 24], spacing: [1, 1, 1]});
  const moving = volumeOf(g.shape, (z, y, x) => x + 2 * y + 3 * z);
  const t = {angles: [0, 0, 0], translation: [1.5, -1, 0.5], center: world(g, 11.5, 9.5, 7.5)};
  const out = resampleRigid(moving, g, t);
  near(out[(5 * 20 + 5) * 24 + 5], (5 + 1.5) + 2 * (5 - 1) + 3 * (5 + 0.5), 1e-4);
  assert.ok(Number.isNaN(out[(5 * 20 + 5) * 24 + 23]));
  const qc = registrationQc(t, g, 1, 1.1);
  assert.equal(qc.applied, true); near(qc.maxCornerDisplacementMm, Math.hypot(1.5, 1, 0.5));
  assert.equal(registrationQc({...t, angles: [0.1, 0, 0]}, g, 1, 1.1).applied, false);
  assert.equal(registrationQc(t, g, 1, 0.9).applied, false);
});

test("mutual information is higher for aligned than shuffled volumes", () => {
  const g = geometry({shape: [12, 30, 30]}), a = volumeOf(g.shape, (z, y, x) => 50 + 40 * Math.sin(x / 3) * Math.cos(y / 4) + z);
  const shifted = volumeOf(g.shape, (z, y, x) => a[(z * 30 + y) * 30 + ((x + 7) % 30)]);
  assert.ok(mutualInformation(a, a, g.shape, 0) > mutualInformation(a, shifted, g.shape, 0));
});

test("CSV preserves quantities and unverified context", () => {
  const data = {slice: 3, radiusMm: 5, worldLpsMm: [1, 2, 3], seriesNumbers: [501, 601], elapsedSeconds: [0, 95.25], means: [100, 150], stds: [2, 3],
    relativePercent: [0, 50], count: 12, drawnCount: 13, areaMm2: 8, signalFloor: 10, linked: {adc: {mean: null, count: 0}, t2: {mean: 55, count: 13}}};
  const phases = [{registration: {applied: false}}, {registration: {applied: true}}];
  const parse = csv => { const [head, ...rows] = csv.trim().split("\r\n").map(r => r.split(",")); return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
  let rows = parse(measurementsCsv([["R1", data]], phases, true, false));
  assert.equal(rows.length, 2);
  assert.equal(rows[1].signal_change_percent, "50"); assert.equal(rows[1].seconds_from_reference_acquisition_start, "95.25");
  assert.equal(rows[1].precontrast_reference_confirmed_by_user, "False");
  assert.equal(rows[0].phase_rigid_estimate_applied, "False"); assert.equal(rows[1].phase_rigid_estimate_applied, "True");
  assert.equal(rows[1].adc_mean_stored_units_UNVERIFIED, ""); assert.equal(rows[1].region_origin, "manual");
  rows = parse(measurementsCsv([["R1", {...data, candidateId: "C2", candidateScreenId: "abcdef123456", candidateEdited: true}]], phases, true, false));
  assert.equal(rows[0].region_origin, "experimental_candidate"); assert.equal(rows[0].experimental_candidate_id, "C2");
  assert.equal(rows[0].candidate_screen_id, "abcdef123456"); assert.equal(rows[0].candidate_region_edited, "True");
  assert.throws(() => measurementsCsv([["=1+1", data]], phases, true, false));
});

test("volume builder sorts by position and rejects irregular slices", () => {
  const record = z => ({samples: 1, orientation: [1, 0, 0, 0, 1, 0], position: [0, 0, z * 2], spacing: [0.5, 0.7], rows: 4, columns: 6, frames: 1,
    frameUid: "1.2", seriesNumber: 7, description: "x", thickness: 2, acquisitionTime: "101500.5", center: 0, width: 0});
  const v = buildVolume([record(2), record(0), record(1)]);
  assert.deepEqual(v.spacing, [0.7, 0.5, 2]); assert.deepEqual(v.shape, [3, 4, 6]); assert.equal(v.records[0].position[2], 0); near(v.time, 36900.5);
  assert.throws(() => buildVolume([record(0), record(1), record(3)]), /irregular/);
});

test("ndimage helpers match scipy/numpy conventions", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5); near(percentile([0, 10], 35), 3.5);
  const mask = new Uint8Array(25).fill(1); mask[0] = 0;
  const d = edt2d(mask, 5, 5, [2, 1]);
  near(d[0], 0); near(d[1], 1); near(d[5], 2); near(d[24], Math.hypot(8, 4));
  const blobs = new Uint8Array(2 * 3 * 3); blobs[0] = 1; blobs[9 + 4] = 1; blobs[8] = 1;
  assert.equal(label3d(blobs, [2, 3, 3]).count, 1);
  const flat = gaussian2d(new Float32Array(36).fill(5), 6, 6, 1.2, 0.7);
  flat.forEach(v => near(v, 5));
});

function candidateInputs() {
  const shape = [12, 32, 48], n = 12 * 32 * 48, inBox = (z, y, x, [z0, z1, y0, y1, x0, x1]) => z >= z0 && z < z1 && y >= y0 && y < y1 && x >= x0 && x < x1;
  const A = [2, 6, 5, 12, 5, 12], B = [6, 10, 18, 25, 32, 39];
  const mask = volumeOf(shape, (z, y, x) => inBox(z, y, x, A) || inBox(z, y, x, B) ? 1 : 0);
  const rise = new Float32Array(n).fill(90), late = volumeOf(shape, (z, y, x) => inBox(z, y, x, A) ? -20 : inBox(z, y, x, B) ? 30 : 0);
  const adc = mask.map(m => m ? 600 : 2000);
  return {mask, rise, late, adc, shape, spacing: [1, 1, 2]};
}

test("candidate patterns are descriptive and ordered", () => {
  const {mask, rise, late, adc, shape, spacing} = candidateInputs();
  const [regions, total] = componentCandidates(mask, rise, late, adc, shape, spacing, 1000);
  assert.equal(total, 2);
  assert.deepEqual(regions.map(r => r.latePattern), ["Declining late signal", "Rising late signal"]);
  assert.equal(regions[0].id, "C1"); assert.ok(!("probability" in regions[0]));
  assert.ok(regions[0].adcCoverageFraction >= 0.5); assert.equal(regions[0].bounds.length, 4);
  for (const r of regions) { const i = (r.z * 32 + r.y) * 48 + r.x; assert.ok(mask[i]); assert.ok(adc[i] <= 1000); }
});

test("missing ADC is never low ADC; high ADC fails corroboration", () => {
  const {mask, rise, late, adc, shape, spacing} = candidateInputs();
  assert.deepEqual(componentCandidates(mask, rise, late, adc.map(() => NaN), shape, spacing, 1000), [[], 0]);
  assert.deepEqual(componentCandidates(mask, rise, late, adc.map(() => 2000), shape, spacing, 1000)[0], []);
});

test("single-slice and tiny components are excluded", () => {
  const {rise, late, shape, spacing} = candidateInputs();
  const mask = volumeOf(shape, (z, y, x) => (z === 2 && y >= 4 && y < 12 && x >= 4 && x < 12) || (z >= 8 && z < 10 && y >= 20 && y < 22 && x >= 20 && x < 22) ? 1 : 0);
  assert.deepEqual(componentCandidates(mask, rise, late, mask.map(() => 500), shape, spacing, 1000)[0], []);
});

test("relative ADC is invariant to positive scale", () => {
  const {mask, rise, late, adc, shape, spacing} = candidateInputs();
  const [a] = componentCandidates(mask, rise, late, adc, shape, spacing, 1000), [b] = componentCandidates(mask, rise, late, adc.map(v => v * 1000), shape, spacing, 1e6);
  assert.deepEqual(a.map(r => [r.x, r.y, r.z, r.adcLowFraction]), b.map(r => [r.x, r.y, r.z, r.adcLowFraction]));
});

test("flat signal does not force a candidate", async () => {
  const g = geometry({shape: [8, 30, 50], origin: [-25, 0, 0]}), base = new Float32Array(8 * 1500).fill(100);
  let seed = 12; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const adc = base.map(() => 500 + 1500 * random());
  const result = await suggestCandidates([base, base, base, base, base], g, z => [adc.subarray(z * 1500, (z + 1) * 1500), {covered: true, sourceSlice: z + 1, offsetMm: 0}], {floor: 5});
  assert.deepEqual(result.candidates, []); assert.equal(result.adcUnitsVerified, false); assert.equal(result.baselineVerified, false);
});

test("uniform ADC cannot support a relative comparison", async () => {
  const g = geometry({shape: [8, 40, 60], origin: [-30, 0, 0]}), base = new Float32Array(8 * 2400).fill(100);
  const phase = volumeOf(g.shape, (z, y, x) => y >= 5 && y < 25 && x >= 4 && x < 20 ? 200 : 100);
  const result = await suggestCandidates([base, phase, phase, phase, phase], g, () => [new Float32Array(2400).fill(1000), {covered: true, sourceSlice: 1, offsetMm: 0}], {floor: 5});
  assert.deepEqual(result.candidates, []); assert.equal(result.adcCutoffStored, null);
});

test("candidate settings reject NaN and unsupported ranges", () => {
  for (const p of [[NaN, 35, 0.72, 10], [50, 0, 0.72, 10], [50, 35, 1, 10], [50, 35, 0.72, 0]]) assert.throws(() => validateSettings(...p));
});

test("repeated contrast series get plain, numbered titles", () => {
  const record = (n, description) => ({uid: `u${n}`, seriesNumber: n, description, samples: 1, instance: 1, path: `f${n}`, frames: 1, rows: 2, columns: 2,
    center: 0, width: 0, spacing: [1, 1], orientation: [], position: [], thickness: 1});
  const [study] = buildStudy([record(30, "fl3d_dynaViews_tra"), record(10, "fl3d_dynaViews_tra"), record(20, "fl3d_dynaViews_tra_SUB"), record(5, "t2_tse_tra_W")], 4, 0);
  assert.deepEqual(study.series.map(s => s.title), ["T2 · Water", "Contrast · phase 1 of 2", "Subtraction", "Contrast · phase 2 of 2"]);
});

test("repeated titles are told apart by plane, then by number", () => {
  const record = (n, description, orientation) => ({uid: `u${n}`, seriesNumber: n, description, samples: 1, instance: 1, path: `f${n}`, frames: 1, rows: 2, columns: 2,
    center: 0, width: 0, spacing: [1, 1], orientation, position: [], thickness: 1});
  const [study] = buildStudy([record(1, "t1_high_res_tra", []), record(2, "t1_high_res_cor", []), record(3, "x_mip_sag", []), record(4, "x_mip_sag", [])], 4, 0);
  assert.deepEqual(study.series.map(s => s.title), ["T1 · High resolution · axial", "T1 · High resolution · coronal", "Subtraction · Projection · 1 of 2", "Subtraction · Projection · 2 of 2"]);
});

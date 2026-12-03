// Transparent, unvalidated review suggestions. No diagnostic classification.
import {ValueError, gaussian2d, binaryErosion2d, binaryOpening2d, label3d, edt2d, argmax, median, percentile, percentileSorted, sortedFinite} from "./ndimage.js";
import {world, plane} from "./quantitative.js";

export const CANDIDATE_VERSION = "descriptive-candidates-1";

export function validateSettings(rise, adcPercentile, anterior, floor) {
  if (![rise, adcPercentile, anterior, floor].every(Number.isFinite)) throw new ValueError("Candidate settings must be finite");
  if (!(rise >= 20 && rise <= 200) || !(adcPercentile >= 10 && adcPercentile <= 50) || !(anterior >= 0.45 && anterior <= 0.9) || !(floor > 0 && floor <= 1e6))
    throw new ValueError("Candidate settings are outside their supported ranges");
}

function smoothSignal(values, rows, cols, spacing) {
  const valid = new Float32Array(values.length), filled = new Float32Array(values.length);
  values.forEach((v, i) => { if (Number.isFinite(v)) { valid[i] = 1; filled[i] = v; } });
  const sy = 0.8 / spacing[1], sx = 0.8 / spacing[0];
  const weight = gaussian2d(valid, rows, cols, sy, sx), sum = gaussian2d(filled, rows, cols, sy, sx);
  return sum.map((v, i) => weight[i] > 0 ? v / weight[i] : 0);
}

const roundHalfEven = v => { const r = Math.round(v); return Math.abs(v % 1) === 0.5 && r % 2 ? r - 1 : r; };

// Group 3D enhancement, require physical ADC support, rank descriptively.
export function componentCandidates(mask, early, late, adc, shape, spacing, adcCutoff, minimumVolume = 20) {
  const [nz, ny, nx] = shape, {labels, count} = label3d(mask, shape);
  const voxelVolume = spacing[0] * spacing[1] * spacing[2];
  const counts = new Float64Array(count + 1), adcCounts = new Float64Array(count + 1), lowCounts = new Float64Array(count + 1);
  const boxes = Array.from({length: count + 1}, () => [Infinity, -1, Infinity, -1, Infinity, -1]);
  const validAdc = i => Number.isFinite(adc[i]) && adc[i] > 0, low = i => validAdc(i) && adc[i] <= adcCutoff;
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]; counts[l]++;
    if (validAdc(i)) adcCounts[l]++;
    if (low(i)) lowCounts[l]++;
    if (!l) continue;
    const z = Math.floor(i / (ny * nx)), y = Math.floor(i / nx) % ny, x = i % nx, b = boxes[l];
    b[0] = Math.min(b[0], z); b[1] = Math.max(b[1], z); b[2] = Math.min(b[2], y); b[3] = Math.max(b[3], y); b[4] = Math.min(b[4], x); b[5] = Math.max(b[5], x);
  }
  const results = [];
  for (let l = 1; l <= count; l++) {
    if (!(counts[l] * voxelVolume >= minimumVolume && adcCounts[l] >= counts[l] * 0.5 && lowCounts[l] >= adcCounts[l] * 0.5)) continue;
    const [z0, z1, y0, y1, x0, x1] = boxes[l], bh = y1 - y0 + 1, bw = x1 - x0 + 1;
    const members = [], perSlice = new Map(), supportPerSlice = new Map();
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = (z * ny + y) * nx + x;
      if (labels[i] !== l) continue;
      members.push(i); perSlice.set(z, (perSlice.get(z) ?? 0) + 1);
      if (low(i)) supportPerSlice.set(z, (supportPerSlice.get(z) ?? 0) + 1);
    }
    const zs = [...perSlice.keys()].sort((a, b) => a - b);
    if (zs.length < 2) continue;
    // Pick an interior point on a slice with ADC corroboration, not a hot voxel.
    const supportCounts = Array.from({length: z1 - z0 + 1}, (_, k) => supportPerSlice.get(z0 + k) ?? 0);
    const bestZ = z0 + argmax(supportCounts), support = new Uint8Array(bh * bw);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = (bestZ * ny + y) * nx + x;
      support[(y - y0) * bw + x - x0] = labels[i] === l && low(i) ? 1 : 0;
    }
    const best = argmax(edt2d(support, bh, bw, [spacing[1], spacing[0]]));
    const [z, y, x] = [bestZ, Math.floor(best / bw) + y0, best % bw + x0];
    const sliceArea = perSlice.get(bestZ) * spacing[0] * spacing[1];
    const radius = roundHalfEven(Math.min(8, Math.max(2, Math.sqrt(sliceArea / Math.PI) * 0.5)) * 2) / 2;
    const bounds = zs.map(bz => {
      const b = {z: bz, x0: Infinity, x1: -1, y0: Infinity, y1: -1};
      for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) if (labels[(bz * ny + by) * nx + bx] === l) {
        b.x0 = Math.min(b.x0, bx); b.x1 = Math.max(b.x1, bx); b.y0 = Math.min(b.y0, by); b.y1 = Math.max(b.y1, by);
      }
      return b;
    });
    const lateMedian = median(members.map(i => late[i]));
    results.push({x, y, z, radiusMm: Math.round(radius * 10) / 10, initialRisePercent: median(members.map(i => early[i])),
      lateVsInitialPeakPercent: lateMedian, latePattern: lateMedian < -10 ? "Declining late signal" : lateMedian > 10 ? "Rising late signal" : "Similar late signal",
      adcMedianStored: median(members.filter(validAdc).map(i => adc[i])), adcLowFraction: lowCounts[l] / adcCounts[l],
      adcCoverageFraction: adcCounts[l] / counts[l], volumeMm3: counts[l] * voxelVolume, sliceCount: zs.length, bounds, voxelCount: counts[l]});
  }
  // Ordering is not a risk score or cancer probability.
  const key = c => [c.lateVsInitialPeakPercent, -c.adcLowFraction, -c.initialRisePercent, c.z, c.y, c.x];
  results.sort((a, b) => { const ka = key(a), kb = key(b); for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]; return 0; });
  const kept = [];
  for (const item of results) {
    if (kept.some(c => Math.hypot((item.x - c.x) * spacing[0], (item.y - c.y) * spacing[1], (item.z - c.z) * spacing[2]) < 12)) continue;
    kept.push(item);
  }
  const top = kept.slice(0, 12);
  top.forEach((item, i) => { item.id = `C${i + 1}`; });
  return [top, results.length];
}

// Descriptive signal/ADC screen within an approximate anterior bilateral FOV.
// `phases` are flat volumes on the reference grid; `adcPlane(z)` returns [plane, linkMeta].
export async function suggestCandidates(phases, reference, adcPlane, {rise = 50, adcPercentile = 35, anterior = 0.72, floor = 10, progress} = {}) {
  validateSettings(rise, adcPercentile, anterior, floor);
  if (phases.length < 4) throw new ValueError("At least four dynamic phases are needed for candidate patterns");
  if (!reference.direction.every((row, r) => row.every((v, c) => Math.abs(v - (r === c ? 1 : 0)) <= 0.001)))
    throw new ValueError("Automatic search currently supports the verified axial LPS grid only");
  const shape = reference.shape, [nz, ny, nx] = shape, size = ny * nx, sp = reference.spacing;
  if (phases.some(p => p.length !== nz * size)) throw new ValueError("Candidate phase grids must match");
  const p99 = percentile(phases[0], 99), effectiveFloor = Math.max(floor, 0.15 * p99, 1), minimumDelta = Math.max(0.10 * p99, 1);
  const search = new Uint8Array(size);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) search[y * nx + x] = y <= anterior * (ny - 1) && Math.abs(reference.origin[0] + x * sp[0]) >= 10 ? 1 : 0;
  const earlyMap = new Float32Array(nz * size), lateMap = new Float32Array(nz * size), adcMap = new Float32Array(nz * size).fill(NaN), enhanced = new Uint8Array(nz * size);
  const samplesBySlice = new Map(), adcInfo = [];
  const r = Math.max(1, Math.ceil(2 / Math.min(sp[0], sp[1])));
  const footprint = Array.from({length: 2 * r + 1}, (_, ey) => Array.from({length: 2 * r + 1}, (_, ex) => ((ex - r) * sp[0]) ** 2 + ((ey - r) * sp[1]) ** 2 <= 4));
  const square = [[1, 1, 1], [1, 1, 1], [1, 1, 1]];
  for (let z = 0; z < nz; z++) {
    const raw = phases.map(p => plane(p, shape, z)), smooth = i => smoothSignal(raw[i], ny, nx, sp);
    const base = smooth(0), first = smooth(1), second = smooth(2), last = smooth(phases.length - 1);
    const gate = new Uint8Array(size), initial = new Float32Array(size), late = new Float32Array(size), candidate = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      const peak = Math.max(first[i], second[i]);
      gate[i] = base[i] >= effectiveFloor && raw.every(p => Number.isFinite(p[i])) ? 1 : 0;
      initial[i] = base[i] >= effectiveFloor ? 100 * (peak - base[i]) / base[i] : 0;
      late[i] = peak > 0 ? 100 * (last[i] - peak) / peak : 0;
    }
    const foreground = binaryErosion2d(gate, ny, nx, footprint);
    for (let i = 0; i < size; i++) candidate[i] = foreground[i] && search[i] && initial[i] >= rise && Math.max(first[i], second[i]) - base[i] >= minimumDelta ? 1 : 0;
    enhanced.set(binaryOpening2d(candidate, ny, nx, square), z * size);
    earlyMap.set(initial, z * size); lateMap.set(late, z * size);
    const [adc, info] = adcPlane(z); adcMap.set(adc, z * size); adcInfo[z] = info;
    if (info.covered) {
      const values = [];
      for (let i = 0; i < size; i++) if (enhanced[z * size + i] && Number.isFinite(adc[i]) && adc[i] > 0) values.push(adc[i]);
      const previous = samplesBySlice.get(info.sourceSlice);
      if (values.length && (!previous || Math.abs(info.offsetMm) < previous[0])) samplesBySlice.set(info.sourceSlice, [Math.abs(info.offsetMm), values.filter((_, i) => i % 3 === 0)]);
    }
    if (progress && z % 12 === 0) await progress(`Comparing dynamic phases and ADC · slice ${z + 1}/${nz}`, Math.floor(85 * (z + 1) / nz));
  }
  const common = {version: CANDIDATE_VERSION, settings: {minimumInitialRisePercent: rise, adcStudyPercentile: adcPercentile,
      anteriorFraction: anterior, referenceFloor: floor, effectiveReferenceFloor: effectiveFloor, minimumAbsoluteRise: minimumDelta,
      minimumVolumeMm3: 20, minimumAdcCoverageFraction: 0.5, minimumAdcLowFraction: 0.5},
    baselineVerified: false, adcUnitsVerified: false,
    scope: "Approximate anterior bilateral search; central 20 mm and an eroded low-signal boundary are excluded. Not a breast segmentation.",
    ordering: "Later signal decrease, then relative ADC overlap, then initial rise; no diagnostic risk score.",
    limitations: "Unvalidated heuristic. Normal tissue, vessels and artifacts may be suggested, and abnormalities may be missed. Missing ADC never counts as low ADC. ADC linking has no separate motion/distortion correction."};
  const distribution = [...samplesBySlice.values()].flatMap(entry => entry[1]);
  if (distribution.length < 100)
    return {...common, candidates: [], qualifiedComponents: 0, adcCutoffStored: null, message: "Insufficient positive ADC samples in the search area. No candidates generated."};
  const sorted = sortedFinite(distribution);
  if (percentileSorted(sorted, 95) - percentileSorted(sorted, 5) <= Math.max(1e-6, Math.abs(percentileSorted(sorted, 50)) * 1e-4))
    return {...common, candidates: [], qualifiedComponents: 0, adcCutoffStored: null, message: "ADC has insufficient intensity variation for a relative comparison. No candidates generated."};
  const cutoff = percentileSorted(sorted, adcPercentile);
  if (progress) await progress("Grouping connected signal changes and checking ADC support…", 90);
  const [candidates, qualified] = componentCandidates(enhanced, earlyMap, lateMap, adcMap, shape, sp, cutoff);
  for (const c of candidates) {
    c.worldLpsMm = world(reference, c.x, c.y, c.z);
    c.distinctAdcSliceCount = new Set(c.bounds.filter(b => adcInfo[b.z].covered).map(b => adcInfo[b.z].sourceSlice)).size;
    const i = (c.z * ny + c.y) * nx + c.x;
    c.initialPeakPhase = phases[1][i] >= phases[2][i] ? 1 : 2;
  }
  return {...common, candidates, qualifiedComponents: qualified, adcCutoffStored: cutoff,
    message: `${candidates.length} experimental candidates. Absence of candidates does not establish a normal examination.`};
}

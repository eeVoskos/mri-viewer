// Quantitative review geometry and measurements, in patient LPS coordinates. No diagnosis.
// A volume is {shape:[nz,ny,nx], spacing:[sx,sy,sz], origin:[3], direction:[[3],[3],[3]] (columns = x,y,slice axes), thickness}.
import {ValueError, percentile, sortedFinite, percentileSorted} from "./ndimage.js";

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const column = (m, c) => [m[0][c], m[1][c], m[2][c]];
const close = (a, b, tol) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);

export function dicomSeconds(value) {
  value = String(value ?? "");
  if (value.length < 6) throw new ValueError("Dynamic acquisition times are incomplete");
  return Number(value.slice(0, 2)) * 3600 + Number(value.slice(2, 4)) * 60 + Number(value.slice(4));
}

// Port of quantitative.Volume.__init__: one single-frame grayscale series on a regular orthogonal grid.
export function buildVolume(records) {
  const first = records[0];
  if (first.samples !== 1) throw new ValueError("Quantitative review requires grayscale source images");
  const [ax, ay] = [first.orientation.slice(0, 3), first.orientation.slice(3, 6)];
  if (first.orientation.length !== 6 || Math.abs(dot(ax, ax) - 1) > 1e-4 || Math.abs(dot(ay, ay) - 1) > 1e-4 || Math.abs(dot(ax, ay)) > 1e-4)
    throw new ValueError("Non-orthogonal DICOM image axes");
  const normal = cross(ax, ay);
  const sorted = [...records].sort((a, b) => dot(a.position, normal) - dot(b.position, normal));
  const offsets = sorted.map(r => dot(r.position, normal)), steps = offsets.slice(1).map((v, i) => v - offsets[i]);
  const step = percentile(steps, 50);
  if (steps.length < 1 || Math.min(...steps) <= 0 || !steps.every(s => Math.abs(s - step) <= 0.05))
    throw new ValueError(`Series ${first.seriesNumber}: duplicate or irregular slice positions`);
  const volume = {
    number: first.seriesNumber, description: first.description, frameUid: first.frameUid,
    records: sorted, spacing: [first.spacing[1], first.spacing[0], step],
    direction: [0, 1, 2].map(i => [ax[i], ay[i], normal[i]]), origin: sorted[0].position,
    shape: [sorted.length, first.rows, first.columns],
  };
  for (const r of sorted) {
    if (r.frames !== 1) throw new ValueError("Multi-frame quantitative input is not supported");
    if (r.rows !== first.rows || r.columns !== first.columns || !close(r.orientation, first.orientation, 1e-4) || !close(r.spacing, first.spacing, 1e-4))
      throw new ValueError(`Series ${volume.number}: inconsistent slice geometry`);
    if (r.frameUid !== volume.frameUid) throw new ValueError("Inconsistent frame of reference");
  }
  sorted.forEach((r, i) => {
    if (!close(r.position, volume.origin.map((o, k) => o + i * step * normal[k]), 0.05))
      throw new ValueError("Slice origins do not form a regular orthogonal grid");
  });
  volume.thickness = first.thickness || step;
  volume.time = dicomSeconds(first.acquisitionTime);
  volume.center = first.center; volume.width = first.width;
  return volume;
}

export function world(v, x, y, z) {
  const i = [x * v.spacing[0], y * v.spacing[1], z * v.spacing[2]];
  return v.origin.map((o, r) => o + dot(v.direction[r], i));
}
export function index(v, p) {
  const d = p.map((value, k) => value - v.origin[k]);
  return [0, 1, 2].map(c => dot(column(v.direction, c), d) / v.spacing[c]);
}
export const publicVolume = v => ({seriesNumber: v.number, description: v.description, shape: v.shape, spacing: v.spacing,
  origin: v.origin, direction: v.direction, thickness: v.thickness, center: v.center, width: v.width});

export const plane = (array, shape, z) => array.subarray(z * shape[1] * shape[2], (z + 1) * shape[1] * shape[2]);

// Nearest acquired slab, bilinear within-plane sampling. Never bridge a gap.
export function linkedPlane(reference, source, pixels, z) {
  const [, ny, nx] = reference.shape, [, sy, sx] = source.shape;
  if (Math.abs(dot(column(reference.direction, 2), column(source.direction, 2))) < 0.9999)
    throw new ValueError("Linked slice planes are not parallel; oblique resampling is required");
  const sourceIndex = index(source, world(reference, (nx - 1) / 2, (ny - 1) / 2, z));
  const nearest = Math.floor(sourceIndex[2] + 0.5), offset = (sourceIndex[2] - nearest) * source.spacing[2];
  const meta = {sourceSlice: nearest + 1, offsetMm: offset, sliceThicknessMm: source.thickness, sliceSpacingMm: source.spacing[2],
    covered: nearest >= 0 && nearest < source.shape[0] && Math.abs(offset) <= source.thickness / 2 + 1e-4};
  const out = new Float32Array(ny * nx).fill(NaN);
  if (!meta.covered) return [out, meta];
  const o = index(source, world(reference, 0, 0, z));
  const step = axis => index(source, source.origin.map((v, k) => v + reference.direction[k][axis] * reference.spacing[axis]));
  const xs = step(0), ys = step(1), src = plane(pixels, source.shape, nearest);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const px = o[0] + x * xs[0] + y * ys[0], py = o[1] + x * xs[1] + y * ys[1];
    // scipy map_coordinates(order=1, mode="constant", cval=nan): only [0, n-1] is defined.
    if (!(px >= 0 && px <= sx - 1 && py >= 0 && py <= sy - 1)) continue;
    const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(x0 + 1, sx - 1), y1 = Math.min(y0 + 1, sy - 1), fx = px - x0, fy = py - y0;
    out[y * nx + x] = (src[y0 * sx + x0] * (1 - fx) + src[y0 * sx + x1] * fx) * (1 - fy) + (src[y1 * sx + x0] * (1 - fx) + src[y1 * sx + x1] * fx) * fy;
  }
  return [out, meta];
}

export function regionStats(phases, reference, x, y, radiusMm, spacing, floor, [rows, cols]) {
  const circle = new Uint8Array(rows * cols), common = []; let drawn = 0;
  for (let yy = 0; yy < rows; yy++) for (let xx = 0; xx < cols; xx++) {
    const i = yy * cols + xx;
    if (((xx - x) * spacing[0]) ** 2 + ((yy - y) * spacing[1]) ** 2 > radiusMm ** 2) continue;
    circle[i] = 1; drawn++;
    if (Number.isFinite(reference[i]) && reference[i] >= floor && phases.every(p => Number.isFinite(p[i]))) common.push(i);
  }
  const count = common.length;
  const means = phases.map(p => count ? common.reduce((s, i) => s + p[i], 0) / count : null);
  const stds = phases.map((p, k) => count ? Math.sqrt(common.reduce((s, i) => s + (p[i] - means[k]) ** 2, 0) / count) : null);
  const relativePercent = means.map(v => count && means[0] > 0 ? 100 * (v / means[0] - 1) : null);
  return [{count, drawnCount: drawn, areaMm2: count * spacing[0] * spacing[1], means, stds, relativePercent}, circle];
}

const cell = v => v === null || v === undefined ? "" : v === true ? "True" : v === false ? "False" : String(v);
const csvRow = values => values.map(v => { const s = cell(v); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; }).join(",") + "\r\n";

export function measurementsCsv(records, phases, aligned, confirmed) {
  let out = csvRow(["region","reference_slice_1based","radius_mm","center_lps_x_mm","center_lps_y_mm","center_lps_z_mm",
    "series_number","seconds_from_reference_acquisition_start","mean_signal_au","pixel_sd_au","signal_change_percent",
    "common_valid_pixel_count","in_image_circle_pixel_count","retained_area_mm2","reference_signal_floor","alignment_mode",
    "phase_rigid_estimate_applied","precontrast_reference_confirmed_by_user","adc_mean_stored_units_UNVERIFIED",
    "adc_positive_pixel_count","t2_mean_arbitrary_units","t2_pixel_count","region_origin","experimental_candidate_id","candidate_screen_id","candidate_region_edited"]);
  for (const [label, d] of records) {
    // Region labels are user-visible; reject anything that could become a spreadsheet formula.
    if (!/^R\d{1,6}$/.test(label)) throw new ValueError("Invalid region label");
    phases.forEach((phase, i) => {
      out += csvRow([label, d.slice + 1, d.radiusMm, ...d.worldLpsMm, d.seriesNumbers[i], d.elapsedSeconds[i], d.means[i], d.stds[i],
        d.relativePercent[i], d.count, d.drawnCount, d.areaMm2, d.signalFloor,
        aligned ? "experimental_rigid_estimates_where_accepted" : "dicom_geometry_only",
        Boolean(aligned && phase.registration.applied), Boolean(confirmed), d.linked.adc.mean, d.linked.adc.count, d.linked.t2.mean, d.linked.t2.count,
        d.candidateId ? "experimental_candidate" : "manual", d.candidateId ?? "", d.candidateScreenId ?? "", d.candidateEdited ?? false]);
    });
  }
  return out;
}

// Descriptive QC metric, as in the original: every third voxel, robust ranges, 48-bin histogram MI.
export function mutualInformation(fixed, moving, shape, floor) {
  const a = [], b = [];
  for (let z = 0; z < shape[0]; z += 3) for (let y = 0; y < shape[1]; y += 3) for (let x = 0; x < shape[2]; x += 3) {
    const i = (z * shape[1] + y) * shape[2] + x;
    if (Number.isFinite(fixed[i]) && Number.isFinite(moving[i]) && fixed[i] > floor) { a.push(fixed[i]); b.push(moving[i]); }
  }
  if (a.length < 100) return 0;
  const clip = values => {
    const s = sortedFinite(values), lo = percentileSorted(s, 1), hi = percentileSorted(s, 99);
    return values.map(v => Math.min(hi, Math.max(lo, v)));
  };
  const ca = clip(a), cb = clip(b), bins = 48, hist = new Float64Array(bins * bins);
  const range = v => { let lo = Infinity, hi = -Infinity; for (const x of v) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return [lo, hi === lo ? lo + 1 : hi]; };
  const [alo, ahi] = range(ca), [blo, bhi] = range(cb);
  const bin = (v, lo, hi) => Math.min(bins - 1, Math.floor((v - lo) / (hi - lo) * bins));
  for (let i = 0; i < ca.length; i++) hist[bin(ca[i], alo, ahi) * bins + bin(cb[i], blo, bhi)]++;
  const pa = new Float64Array(bins), pb = new Float64Array(bins);
  hist.forEach((h, i) => { pa[Math.floor(i / bins)] += h / ca.length; pb[i % bins] += h / ca.length; });
  let mi = 0;
  hist.forEach((h, i) => { if (h > 0) { const p = h / ca.length; mi += p * Math.log(p / (pa[Math.floor(i / bins)] * pb[i % bins])); } });
  return mi;
}

// ITK Euler3DTransform (ZXY order, the elastix/ITK default): fixed point p -> R(p - c) + c + t.
export function eulerMatrix([rx, ry, rz]) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  const X = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]], Y = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], Z = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  const mul = (A, B) => A.map(row => [0, 1, 2].map(c => row[0] * B[0][c] + row[1] * B[1][c] + row[2] * B[2][c]));
  return mul(mul(Z, X), Y);
}
export function rigidPoint({angles, translation, center}, p) {
  const R = eulerMatrix(angles), d = p.map((v, k) => v - center[k]);
  return [0, 1, 2].map(k => dot(R[k], d) + center[k] + translation[k]);
}

// Resample `moving` (same grid as `geometry`) through the fixed->moving transform; outside is NaN.
export function resampleRigid(moving, geometry, transform) {
  const [nz, ny, nx] = geometry.shape, out = new Float32Array(nz * ny * nx);
  // The transform is affine in index space, so map the origin and unit steps once.
  const base = index(geometry, rigidPoint(transform, world(geometry, 0, 0, 0)));
  const steps = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => index(geometry, rigidPoint(transform, world(geometry, x, y, z))).map((v, k) => v - base[k]));
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const c = [0, 1, 2].map(k => base[k] + x * steps[0][k] + y * steps[1][k] + z * steps[2][k]);
    const o = (z * ny + y) * nx + x;
    if (!(c[0] >= 0 && c[0] <= nx - 1 && c[1] >= 0 && c[1] <= ny - 1 && c[2] >= 0 && c[2] <= nz - 1)) { out[o] = NaN; continue; }
    const x0 = Math.floor(c[0]), y0 = Math.floor(c[1]), z0 = Math.floor(c[2]);
    const x1 = Math.min(x0 + 1, nx - 1), y1 = Math.min(y0 + 1, ny - 1), z1 = Math.min(z0 + 1, nz - 1);
    const fx = c[0] - x0, fy = c[1] - y0, fz = c[2] - z0, at = (zz, yy, xx) => moving[(zz * ny + yy) * nx + xx];
    const lerpY = zz => (at(zz, y0, x0) * (1 - fx) + at(zz, y0, x1) * fx) * (1 - fy) + (at(zz, y1, x0) * (1 - fx) + at(zz, y1, x1) * fx) * fy;
    out[o] = lerpY(z0) * (1 - fz) + lerpY(z1) * fz;
  }
  return out;
}

// Acceptance checks from the original tool: engineering bounds, not clinical validation.
export function registrationQc(transform, geometry, before, after) {
  const [nz, ny, nx] = geometry.shape, corners = [];
  for (const x of [0, nx - 1]) for (const y of [0, ny - 1]) for (const z of [0, nz - 1]) corners.push(world(geometry, x, y, z));
  const maxMove = Math.max(...corners.map(p => Math.hypot(...rigidPoint(transform, p).map((v, k) => v - p[k]))));
  const angles = transform.angles.map(a => a * 180 / Math.PI);
  const applied = maxMove <= 15 && Math.max(...angles.map(Math.abs)) <= 5 && after >= before;
  return {applied, translationMm: transform.translation, rotationDegrees: angles, maxCornerDisplacementMm: maxMove,
    mutualInformationBefore: before, mutualInformationAfter: after, stop: transform.stop ?? "",
    note: applied ? "Rigid estimate applied; visual review required" : "Estimate rejected by displacement/metric checks; geometry-only view retained"};
}

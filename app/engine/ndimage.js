// Small ports of the numpy/scipy.ndimage routines the review needs. Arrays are flat,
// row-major (last axis fastest), matching numpy's default layout.

export class ValueError extends Error {}

// numpy.percentile with the default linear interpolation. `sorted` must be ascending.
export function percentileSorted(sorted, q) {
  if (!sorted.length) return NaN;
  const pos = (q / 100) * (sorted.length - 1), lo = Math.floor(pos), hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export function sortedFinite(values) {
  const out = values instanceof Float32Array ? new Float32Array(values.length) : new Float64Array(values.length); let n = 0;
  for (const v of values) if (Number.isFinite(v)) out[n++] = v;
  return out.subarray(0, n).sort();
}
export const percentile = (values, q) => percentileSorted(sortedFinite(values), q);

export function median(values) { return percentile(values, 50); }

// scipy.ndimage.gaussian_filter on a 2D plane, mode="nearest", truncate=4.0.
export function gaussian2d(input, rows, cols, sigmaY, sigmaX) {
  const kernel = sigma => {
    const r = Math.floor(4 * sigma + 0.5), k = new Float64Array(2 * r + 1); let sum = 0;
    for (let i = -r; i <= r; i++) sum += (k[i + r] = Math.exp(-0.5 * (i / sigma) ** 2));
    return k.map(v => v / sum);
  };
  const ky = kernel(sigmaY), kx = kernel(sigmaX), ry = (ky.length - 1) / 2, rx = (kx.length - 1) / 2;
  const tmp = new Float64Array(rows * cols), out = new Float32Array(rows * cols);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let s = 0;
    for (let i = -ry; i <= ry; i++) s += ky[i + ry] * input[Math.min(rows - 1, Math.max(0, y + i)) * cols + x];
    tmp[y * cols + x] = s;
  }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let s = 0;
    for (let i = -rx; i <= rx; i++) s += kx[i + rx] * tmp[y * cols + Math.min(cols - 1, Math.max(0, x + i))];
    out[y * cols + x] = s;
  }
  return out;
}

// Binary erosion/dilation with a centred odd-sized footprint; outside the image is false (scipy default).
function footprintOffsets(footprint) {
  const offsets = [], r = (footprint.length - 1) / 2;
  footprint.forEach((row, i) => row.forEach((on, j) => { if (on) offsets.push([i - r, j - r]); }));
  return offsets;
}
export function binaryErosion2d(mask, rows, cols, footprint) {
  const offsets = footprintOffsets(footprint), out = new Uint8Array(rows * cols);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let keep = 1;
    for (const [dy, dx] of offsets) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || yy >= rows || xx < 0 || xx >= cols || !mask[yy * cols + xx]) { keep = 0; break; }
    }
    out[y * cols + x] = keep;
  }
  return out;
}
export function binaryDilation2d(mask, rows, cols, footprint) {
  const offsets = footprintOffsets(footprint), out = new Uint8Array(rows * cols);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    for (const [dy, dx] of offsets) {
      const yy = y - dy, xx = x - dx;
      if (yy >= 0 && yy < rows && xx >= 0 && xx < cols && mask[yy * cols + xx]) { out[y * cols + x] = 1; break; }
    }
  }
  return out;
}
export const binaryOpening2d = (mask, rows, cols, footprint) =>
  binaryDilation2d(binaryErosion2d(mask, rows, cols, footprint), rows, cols, footprint);

// scipy.ndimage.label with a full 3x3x3 structure. Labels follow raster order of first voxel.
export function label3d(mask, [nz, ny, nx]) {
  const labels = new Int32Array(nz * ny * nx), stack = []; let count = 0;
  for (let start = 0; start < labels.length; start++) {
    if (!mask[start] || labels[start]) continue;
    labels[start] = ++count; stack.push(start);
    while (stack.length) {
      const i = stack.pop(), z = Math.floor(i / (ny * nx)), y = Math.floor(i / nx) % ny, x = i % nx;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const zz = z + dz, yy = y + dy, xx = x + dx;
        if (zz < 0 || zz >= nz || yy < 0 || yy >= ny || xx < 0 || xx >= nx) continue;
        const j = (zz * ny + yy) * nx + xx;
        if (mask[j] && !labels[j]) { labels[j] = count; stack.push(j); }
      }
    }
  }
  return {labels, count};
}

// scipy.ndimage.distance_transform_edt for a 2D mask with (rowSpacing, colSpacing) sampling:
// distance from each true pixel to the nearest false pixel. Felzenszwalb–Huttenlocher per axis.
export function edt2d(mask, rows, cols, [sy, sx]) {
  const INF = 1e20, f = new Float64Array(rows * cols);
  for (let i = 0; i < f.length; i++) f[i] = mask[i] ? INF : 0;
  const pass = (n, get, set, w) => {
    const d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), g = new Float64Array(n);
    for (let i = 0; i < n; i++) g[i] = get(i);
    const meet = (q, p) => ((g[q] + (q * w) ** 2) - (g[p] + (p * w) ** 2)) / (2 * w * w * (q - p));
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = meet(q, v[k]);
      while (s <= z[k]) s = meet(q, v[--k]);
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = ((q - v[k]) * w) ** 2 + g[v[k]]; }
    for (let i = 0; i < n; i++) set(i, d[i]);
  };
  for (let y = 0; y < rows; y++) pass(cols, x => f[y * cols + x], (x, v) => { f[y * cols + x] = v; }, sx);
  for (let x = 0; x < cols; x++) pass(rows, y => f[y * cols + x], (y, v) => { f[y * cols + x] = v; }, sy);
  return f.map(Math.sqrt);
}

export function argmax(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

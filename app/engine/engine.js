// Answers the viewer's /api/* requests from the folder the user opened. Everything stays in this worker.
import {readHeader, readPixels} from "./dicom.js";
import {buildStudy} from "./study.js";
import {ValueError, percentile} from "./ndimage.js";
import {buildVolume, dicomSeconds, publicVolume, plane, linkedPlane, regionStats, measurementsCsv, world, mutualInformation, resampleRigid, registrationQc} from "./quantitative.js";
import {suggestCandidates, validateSettings, CANDIDATE_VERSION} from "./candidates.js";

const VERSION = "quant-review-2-elastix";
let study = null, sources = null;
const frameCache = new Map();
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

export async function open(entries, progress) {
  const records = [];
  let nonImage = 0;
  for (let i = 0; i < entries.length; i += 24) {
    for (const r of await Promise.all(entries.slice(i, i + 24).map(e => readHeader(e.file, e.path)))) {
      if (r === "non-image") nonImage++;
      else if (r) records.push(r);
    }
    progress(Math.min(entries.length, i + 24), entries.length, records.length);
  }
  [study, sources] = buildStudy(records, records.length + nonImage, nonImage);
  study.reviewAvailable = reviewAvailable();
  return {series: study.series.length, images: study.imageCount};
}

// ---- Image browser -------------------------------------------------------

async function displayFrame(id, index) {
  const key = `${id}/${index}`;
  if (frameCache.has(key)) { const v = frameCache.get(key); frameCache.delete(key); frameCache.set(key, v); return v; }
  const {record, frame} = sources[id][index];
  const result = await readPixels(record, frame);
  if (!result.color && record.photometric === "MONOCHROME1") {
    let lo = Infinity, hi = -Infinity;
    for (const v of result.pixels) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    result.pixels = result.pixels.map(v => hi + lo - v);
  }
  frameCache.set(key, result);
  while (frameCache.size > 80) frameCache.delete(frameCache.keys().next().value);
  return result;
}

async function thumbnail(id) {
  const series = study.series.find(s => s.id === id), index = Math.floor(series.frames.length / 2), frame = series.frames[index];
  const {pixels, color} = await displayFrame(id, index);
  const rgba = new Uint8ClampedArray(frame.rows * frame.columns * 4);
  let {center, width} = frame;
  if (!color && width < 1) {
    const lo = percentile(pixels, 1), hi = percentile(pixels, 99);
    center = (lo + hi) / 2; width = Math.max(hi - lo, 1);
  }
  for (let i = 0; i < frame.rows * frame.columns; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = color ? pixels[i * 3 + c] : ((pixels[i] - (center - 0.5)) / Math.max(width - 1, 1) + 0.5) * 255;
    rgba[i * 4 + 3] = 255;
  }
  const [sy, sx] = frame.spacing, aspectW = frame.columns * sx / Math.max(sx, sy), aspectH = frame.rows * sy / Math.max(sx, sy);
  const scale = Math.min(1, 112 / aspectW, 88 / aspectH), w = Math.max(1, Math.round(aspectW * scale)), h = Math.max(1, Math.round(aspectH * scale));
  const bitmap = await createImageBitmap(new ImageData(rgba, frame.columns, frame.rows));
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  return canvas.convertToBlob({type: "image/png"});
}

// ---- Quantitative review -------------------------------------------------

const review = {progress: {state: "idle", message: "Ready to prepare quantitative volumes", percent: 0}, manifest: null, arrays: {}, reference: null, volumes: {}, jobs: new Map()};
const update = (message, percent) => { review.progress = {state: "preparing", message, percent}; };

let registrationWorker, registrationId = 0;
const registrationReplies = new Map();
function registerRigid(fixed, moving, geometry) {
  if (!registrationWorker) {
    registrationWorker = new Worker(new URL("./register-worker.js", import.meta.url), {type: "module"});
    registrationWorker.onmessage = ({data}) => { const reply = registrationReplies.get(data.id); registrationReplies.delete(data.id); reply(data); };
    registrationWorker.onerror = event => { for (const reply of registrationReplies.values()) reply({error: event.message || "Registration worker failed to load"}); registrationReplies.clear(); };
  }
  const id = ++registrationId, a = fixed.slice(), b = moving.slice();
  return new Promise((resolve, reject) => {
    registrationReplies.set(id, data => data.error ? reject(new Error(`Rigid registration failed: ${data.error}`)) : resolve(data.transform));
    registrationWorker.postMessage({id, fixed: a, moving: b, geometry: {shape: geometry.shape, spacing: geometry.spacing, origin: geometry.origin, direction: geometry.direction}}, [a.buffer, b.buffer]);
  });
}

async function readVolume(volume, label, percentFrom, percentTo) {
  const [nz, ny, nx] = volume.shape, out = new Float32Array(nz * ny * nx);
  for (let z = 0; z < nz; z++) {
    const {pixels} = await readPixels(volume.records[z], 0);
    out.set(pixels, z * ny * nx);
    if (z % 8 === 0) update(`${label} · slice ${z + 1}/${nz}`, Math.round(percentFrom + (percentTo - percentFrom) * z / nz));
  }
  if (!out.every(Number.isFinite)) throw new ValueError("Source contains non-finite pixel values");
  return out;
}

async function sha(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Series the expert review needs, chosen by one vendor's breast DCE naming (see README).
function reviewInputs() {
  const families = new Map(), links = {};
  for (const series of study.series) {
    if (series.color) continue;
    const records = [...new Set(sources[series.id].map(s => s.record))], first = records[0], name = first.description.toLowerCase();
    if (first.imageType.includes("ORIGINAL") && name.includes("dynaviews") && !name.includes("test")) {
      if (!families.has(name)) families.set(name, []);
      families.get(name).push([dicomSeconds(first.acquisitionTime), records]);
    }
    if (name.endsWith("_adc")) links.adc = records;
    if (name.startsWith("t2_") && name.endsWith("_w")) links.t2 = records;
  }
  return {families, links};
}
function reviewAvailable() {
  try { const {families, links} = reviewInputs(); return Boolean(links.adc && links.t2 && [...families.values()].some(f => f.length >= 3)); }
  catch { return false; }
}

async function prepare() {
  const {families, links} = reviewInputs();
  if (!families.size || !links.adc || !links.t2) throw new ValueError("A dynamic T1 family, ADC map, and water-sensitive T2 series are required");
  const selected = [...families.values()].reduce((best, f) => f.length > best.length ? f : best).sort((a, b) => a[0] - b[0]);
  if (selected.length < 3) throw new ValueError("At least three matching dynamic acquisitions are required");
  const phaseVolumes = selected.map(([, records]) => buildVolume(records)), reference = phaseVolumes[0];
  const same = (a, b, tol) => a.flat().every((v, i) => Math.abs(v - b.flat()[i]) <= tol);
  for (const v of phaseVolumes.slice(1))
    if (v.frameUid !== reference.frameUid || String(v.shape) !== String(reference.shape) || !same(v.spacing, reference.spacing, 1e-4) || !same(v.origin, reference.origin, 0.05) || !same(v.direction, reference.direction, 1e-4))
      throw new ValueError("Dynamic phase grids do not match; geometry must be reviewed");
  review.reference = reference;
  review.volumes = {adc: buildVolume(links.adc), t2: buildVolume(links.t2)};
  for (const v of Object.values(review.volumes)) if (v.frameUid !== reference.frameUid) throw new ValueError("Linked images use a different DICOM frame of reference");
  const allRecords = [...phaseVolumes, ...Object.values(review.volumes)].flatMap(v => v.records);
  const fingerprint = (await sha(VERSION + allRecords.map(r => `${r.path}:${r.file.size}:${r.file.lastModified}`).join(""))).slice(0, 20);
  const arrays = {}, phases = [];
  let fixed, floor;
  const share = 70 / phaseVolumes.length;
  for (const [i, volume] of phaseVolumes.entries()) {
    const pixels = await readVolume(volume, `Decoding phase ${i + 1} of ${phaseVolumes.length}`, 5 + i * share, 5 + (i + 0.4) * share);
    arrays[`phase${i}-original`] = pixels;
    let qc;
    if (i === 0) {
      fixed = pixels;
      floor = Math.max(1, Math.round(percentile(fixed, 99) * 0.05 * 100) / 100);
      qc = {applied: false, translationMm: [0, 0, 0], rotationDegrees: [0, 0, 0], maxCornerDisplacementMm: 0, note: "Reference acquisition", mutualInformationBefore: null, mutualInformationAfter: null};
      arrays[`phase${i}-rigid`] = pixels;
    } else {
      update(`Estimating 3D rigid motion for phase ${i + 1}…`, Math.round(5 + (i + 0.4) * share));
      const transform = await registerRigid(fixed, pixels, reference);
      const corrected = resampleRigid(pixels, reference, transform);
      qc = registrationQc(transform, reference, mutualInformation(fixed, pixels, reference.shape, floor), mutualInformation(fixed, corrected, reference.shape, floor));
      arrays[`phase${i}-rigid`] = qc.applied ? corrected : pixels;
    }
    phases.push({...publicVolume(volume), index: i, label: `Phase ${i + 1}`, elapsedSeconds: Math.round((volume.time - reference.time) * 1000) / 1000, registration: qc});
  }
  const linked = {};
  for (const [name, volume] of Object.entries(review.volumes)) {
    arrays[name] = await readVolume(volume, `Linking ${name.toUpperCase()} in patient coordinates`, 80, 95);
    linked[name] = {...publicVolume(volume), units: name === "adc" ? "Stored rescaled units; physical calibration unverified" : "Arbitrary signal units",
      registration: "DICOM geometry only; motion and diffusion distortion are not corrected"};
  }
  review.arrays = arrays;
  review.manifest = {version: VERSION, fingerprint, reference: publicVolume(reference), phases, linked, signalFloor: floor,
    baselineVerified: false, injectionTimeKnown: false,
    timingNote: "Acquisition start times relative to phase 1; not time since contrast injection",
    registrationNote: "Experimental global rigid DCE correction (elastix); local tissue deformation may remain", adcUnitsVerified: false};
}

function status(retry) {
  if (retry && review.progress.state === "error") review.progress = {state: "idle", message: "Retrying preparation", percent: 0};
  if (review.progress.state === "idle") {
    update("Checking acquisition geometry…", 2);
    prepare().then(() => { review.progress = {state: "ready", message: "Quantitative review ready", percent: 100}; },
      error => { console.error(error); review.progress = {state: "error", message: error.message, percent: 0}; });
  }
  return {...review.progress, ...(review.progress.state === "ready" ? {study: review.manifest} : {})};
}

function validate(z, phase = 0) {
  if (review.progress.state !== "ready") throw new ValueError("Quantitative volumes are not ready");
  if (!(z >= 0 && z < review.reference.shape[0] && Number.isInteger(z)) || !(phase >= 0 && phase < review.manifest.phases.length)) throw new ValueError("Slice or phase is out of range");
}
const linkedAt = (key, z) => linkedPlane(review.reference, review.volumes[key], review.arrays[key], z);

function slice(z, phase, aligned) {
  validate(z, phase);
  const shape = review.reference.shape, size = shape[1] * shape[2], out = new Float32Array(size * 4), meta = {};
  out.set(plane(review.arrays["phase0-original"], shape, z), 0);
  out.set(plane(review.arrays[`phase${phase}-${aligned ? "rigid" : "original"}`], shape, z), size);
  ["adc", "t2"].forEach((key, k) => { const [p, info] = linkedAt(key, z); out.set(p, size * (2 + k)); meta[key] = info; });
  return [out.buffer, meta];
}

function roi(z, x, y, radiusMm, aligned, floor) {
  validate(z);
  const shape = review.reference.shape;
  if (![x, y, radiusMm, floor].every(Number.isFinite) || !(x >= 0 && x < shape[2]) || !(y >= 0 && y < shape[1]) || !(radiusMm >= 1 && radiusMm <= 30) || !(floor > 0 && floor <= 1e7))
    throw new ValueError("Invalid region coordinates, radius, or reference signal floor");
  const mode = aligned ? "rigid" : "original";
  const phases = review.manifest.phases.map((_, i) => plane(review.arrays[`phase${i}-${mode}`], shape, z));
  const [stats, circle] = regionStats(phases, phases[0], x, y, radiusMm, review.reference.spacing, floor, [shape[1], shape[2]]);
  const linked = {};
  for (const key of ["adc", "t2"]) {
    const [p, info] = linkedAt(key, z), values = [];
    for (let i = 0; i < p.length; i++) if (circle[i] && Number.isFinite(p[i]) && (key !== "adc" || p[i] > 0)) values.push(p[i]);
    const mean = values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
    linked[key] = {...info, count: values.length, mean, std: values.length ? Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length) : null,
      units: key === "adc" ? "stored units; unverified" : "arbitrary signal units"};
  }
  return {...stats, x, y, slice: z, radiusMm, signalFloor: floor, worldLpsMm: world(review.reference, x, y, z), aligned, linked,
    elapsedSeconds: review.manifest.phases.map(p => p.elapsedSeconds), seriesNumbers: review.manifest.phases.map(p => p.seriesNumber)};
}

function exportCsv(regions, aligned, floor, confirmed) {
  if (!Array.isArray(regions) || regions.length < 1 || regions.length > 4) throw new ValueError("Export requires one to four circular regions");
  const records = regions.map(region => {
    if (!region || typeof region !== "object") throw new ValueError("Invalid region");
    const data = roi(Number(region.z), Number(region.x), Number(region.y), Number(region.radius), aligned, floor);
    if (region.candidateId) {
      if (!/^C\d{1,3}$/.test(String(region.candidateId)) || !/^[a-f0-9]{12}$/.test(String(region.candidateScreenId ?? ""))) throw new ValueError("Invalid candidate provenance");
      Object.assign(data, {candidateId: region.candidateId, candidateScreenId: region.candidateScreenId, candidateEdited: Boolean(region.candidateEdited)});
    }
    return [String(region.label), data];
  });
  return measurementsCsv(records, review.manifest.phases, aligned, confirmed);
}

let candidateQueue = Promise.resolve();
function candidates(aligned, floor, rise, adcPercentile, anterior, retry) {
  validate(0);
  validateSettings(rise, adcPercentile, anterior, floor);
  const key = JSON.stringify([CANDIDATE_VERSION, aligned, floor, rise, adcPercentile, anterior]), jobs = review.jobs;
  if (retry && jobs.get(key)?.state === "error") jobs.delete(key);
  if (!jobs.has(key)) {
    if ([...jobs.values()].filter(j => j.state === "preparing").length >= 3) throw new ValueError("Candidate screening is busy; retry when the current screens finish");
    jobs.set(key, {state: "preparing", message: "Waiting for the local candidate screen…", percent: 0});
    // One screen at a time, like the original scan lock.
    candidateQueue = candidateQueue.then(async () => {
      try {
        const mode = aligned ? "rigid" : "original";
        const phases = review.manifest.phases.map((_, i) => review.arrays[`phase${i}-${mode}`]);
        const result = await suggestCandidates(phases, review.reference, z => linkedAt("adc", z), {rise, adcPercentile, anterior, floor,
          progress: async (message, percent) => { jobs.set(key, {state: "preparing", message, percent}); await tick(); }});
        result.aligned = aligned;
        result.screenId = (await sha(key + review.manifest.fingerprint)).slice(0, 12);
        jobs.set(key, {state: "ready", message: result.message, percent: 100, result});
        for (const old of [...jobs.keys()]) { if (jobs.size <= 4) break; if (old !== key && jobs.get(old).state !== "preparing") jobs.delete(old); }
      } catch (error) { console.error(error); jobs.set(key, {state: "error", message: error.message, percent: 0}); }
    });
  }
  return jobs.get(key);
}

// ---- Router --------------------------------------------------------------

const json = (body, status = 200) => ({status, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});

export async function handle(url) {
  const {pathname, searchParams: q} = new URL(url, "http://local");
  const flag = (name, fallback = "1") => (q.get(name) ?? fallback) === "1";
  const num = name => { if (!q.has(name)) throw new ValueError(`Missing ${name}`); return Number(q.get(name)); };
  if (!study) return json({error: "No study folder is open"}, 409);
  let match;
  try {
    if (pathname === "/api/study") return json(study);
    if ((match = pathname.match(/^\/api\/frame\/(s\d+)\/(\d+)$/))) {
      const list = sources[match[1]], index = Number(match[2]);
      if (!list || index >= list.length) return json({error: "Not found"}, 404);
      const {pixels} = await displayFrame(match[1], index);
      return {status: 200, headers: {"Content-Type": "application/octet-stream"}, body: pixels.slice().buffer};
    }
    if ((match = pathname.match(/^\/api\/thumbnail\/(s\d+)$/))) {
      if (!sources[match[1]]) return json({error: "Not found"}, 404);
      return {status: 200, headers: {"Content-Type": "image/png"}, body: await thumbnail(match[1])};
    }
    if (pathname === "/api/review") return json(status(q.get("retry") === "1"));
    if ((match = pathname.match(/^\/api\/review\/slice\/(\d+)$/))) {
      const [body, meta] = slice(Number(match[1]), Number(q.get("phase") ?? 1), flag("aligned"));
      return {status: 200, headers: {"Content-Type": "application/octet-stream", "X-Review-Meta": JSON.stringify(meta)}, body};
    }
    if (pathname === "/api/review/roi") return json(roi(num("z"), num("x"), num("y"), num("radius"), flag("aligned"), num("floor")));
    if (pathname === "/api/review/candidates")
      return json(candidates(flag("aligned"), Number(q.get("floor") ?? 10), Number(q.get("rise") ?? 50), Number(q.get("adc") ?? 35), Number(q.get("anterior") ?? 0.72), q.get("retry") === "1"));
    if (pathname === "/api/review/export") {
      if (url.length > 4096) throw new ValueError("Export request is too long");
      const regions = JSON.parse(q.get("regions") ?? "null");
      return {status: 200, headers: {"Content-Type": "text/csv; charset=utf-8"}, body: exportCsv(regions, flag("aligned"), num("floor"), flag("confirmed", "0"))};
    }
    return json({error: "Not found"}, 404);
  } catch (error) {
    if (error instanceof ValueError || error instanceof SyntaxError) return json({error: error.message}, 400);
    console.error(error);
    return json({error: "Unable to decode this image. Check the original DICOM file."}, 500);
  }
}

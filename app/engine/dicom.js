// DICOM Part 10 reading for the engine worker. Uses the dicomParser and OpenJPEG globals
// that worker.js loads with importScripts (both are vendored, never fetched remotely).
import {ValueError} from "./ndimage.js";

const parser = () => self.dicomParser;
const UNCOMPRESSED = new Set(["1.2.840.10008.1.2", "1.2.840.10008.1.2.1"]);
const JPEG2000 = new Set(["1.2.840.10008.1.2.4.90", "1.2.840.10008.1.2.4.91"]);
export const SUPPORTED_SYNTAXES = "uncompressed little-endian or JPEG 2000";

const text = (ds, tag) => (ds.string(tag) ?? "").trim();
const numbers = (ds, tag) => text(ds, tag).split("\\").filter(s => s.trim() !== "").map(Number);
const number = (ds, tag, fallback) => { const v = numbers(ds, tag)[0]; return Number.isFinite(v) ? v : fallback; };

function parse(bytes, untilPixels) {
  return parser().parseDicom(bytes, untilPixels ? {untilTag: "x7fe00010"} : undefined);
}

// Returns a header record, "non-image" for DICOM without pixels, or null for non-DICOM files.
export async function readHeader(file, path) {
  let ds;
  try {
    // Headers sit at the start of the file; fall back to the whole file if they are larger.
    try { ds = parse(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), true); }
    catch { ds = parse(new Uint8Array(await file.arrayBuffer()), true); }
  } catch { return null; }
  const rows = ds.uint16("x00280010"), columns = ds.uint16("x00280011");
  if (!rows || !columns) return "non-image";
  return {
    file, path, uid: text(ds, "x0020000e") || path,
    seriesNumber: number(ds, "x00200011", 0), description: text(ds, "x0008103e"),
    instance: number(ds, "x00200013", 0), rows, columns, samples: ds.uint16("x00280002") || 1,
    photometric: text(ds, "x00280004"), spacing: numbers(ds, "x00280030").length === 2 ? numbers(ds, "x00280030") : [1, 1],
    orientation: numbers(ds, "x00200037"), position: numbers(ds, "x00200032"),
    thickness: number(ds, "x00180050", 0), center: number(ds, "x00281050", 0), width: number(ds, "x00281051", 0),
    slope: number(ds, "x00281053", 1), intercept: number(ds, "x00281052", 0), frames: number(ds, "x00280008", 1) || 1,
    acquisitionTime: text(ds, "x00080032"), imageType: text(ds, "x00080008").split("\\"), frameUid: text(ds, "x00200052"),
  };
}

let openjpeg;
async function decodeJpeg2000(bytes) {
  openjpeg ??= self.OpenJPEGWASM({locateFile: name => new URL(`../vendor/${name}`, self.location.href).href});
  const codec = await openjpeg, decoder = new codec.J2KDecoder();
  try {
    decoder.getEncodedBuffer(bytes.length).set(bytes);
    decoder.decode();
    return decoder.getDecodedBuffer().slice();
  } finally { decoder.delete(); }
}

// Decoded samples for one frame: grayscale as rescaled Float32Array, color as interleaved RGB Uint8Array.
export async function readPixels(record, frameIndex = 0) {
  const bytes = new Uint8Array(await record.file.arrayBuffer()), ds = parse(bytes, false);
  const syntax = text(ds, "x00020010"), element = ds.elements.x7fe00010;
  if (!element) throw new ValueError("This DICOM file has no pixel data");
  const bits = ds.uint16("x00280100"), signed = ds.uint16("x00280103") === 1, samples = record.samples;
  const count = record.rows * record.columns * samples;
  let raw;
  if (element.encapsulatedPixelData) {
    if (!JPEG2000.has(syntax)) throw new ValueError(`Unsupported compression (${syntax}). Supported: ${SUPPORTED_SYNTAXES}.`);
    const p = parser(), fragments = element.fragments.length;
    const frame = record.frames === 1 ? p.readEncapsulatedPixelDataFromFragments(ds, element, 0, fragments)
      : element.basicOffsetTable.length ? p.readEncapsulatedImageFrame(ds, element, frameIndex)
      : fragments === record.frames ? p.readEncapsulatedPixelDataFromFragments(ds, element, frameIndex, 1)
      : (() => { throw new ValueError("Multi-frame JPEG 2000 without an offset table is not supported"); })();
    raw = await decodeJpeg2000(frame);
  } else {
    if (!UNCOMPRESSED.has(syntax)) throw new ValueError(`Unsupported transfer syntax (${syntax}). Supported: ${SUPPORTED_SYNTAXES}.`);
    const size = count * bits / 8, start = element.dataOffset + frameIndex * size;
    raw = bytes.slice(start, start + size);
  }
  if (bits === 16) raw = signed ? new Int16Array(raw.buffer, raw.byteOffset, count) : new Uint16Array(raw.buffer, raw.byteOffset, count);
  else if (bits !== 8) throw new ValueError(`Unsupported bit depth (${bits})`);
  if (raw.length < count) throw new ValueError("Pixel data is shorter than the image size");
  if (samples > 1) {
    if (bits !== 8) throw new ValueError("Only 8-bit color images are supported");
    if (!element.encapsulatedPixelData && ds.uint16("x00280006") === 1) {
      const plane = record.rows * record.columns, rgb = new Uint8Array(count);
      for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = raw[c * plane + i];
      return {pixels: rgb, color: true};
    }
    return {pixels: Uint8Array.from(raw.subarray(0, count)), color: true};
  }
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = raw[i] * record.slope + record.intercept;
  return {pixels: out, color: false};
}

// Copies the browser builds of the runtime libraries into app/vendor so the app never loads code from a CDN.
import {cpSync, mkdirSync, rmSync} from "node:fs";

const files = {
  "dicom-parser/dist/dicomParser.min.js": "dicomParser.min.js",
  "dicom-parser/LICENSE": "LICENSE-dicom-parser",
  "@cornerstonejs/codec-openjpeg/dist/openjpegwasm_decode.js": "openjpegwasm_decode.js",
  "@cornerstonejs/codec-openjpeg/dist/openjpegwasm_decode.wasm": "openjpegwasm_decode.wasm",
  "@itk-wasm/elastix/dist/bundle/index-worker-embedded.min.js": "elastix/index-worker-embedded.min.js",
  "@itk-wasm/elastix/dist/pipelines/elastix.js": "elastix/elastix.js",
  "@itk-wasm/elastix/dist/pipelines/elastix.wasm.zst": "elastix/elastix.wasm.zst",
  "@itk-wasm/elastix/LICENSE": "elastix/LICENSE",
};
const target = new URL("../app/vendor/", import.meta.url);
rmSync(target, {recursive: true, force: true});
mkdirSync(new URL("elastix/", target), {recursive: true});
for (const [from, to] of Object.entries(files)) cpSync(new URL(`../node_modules/${from}`, import.meta.url), new URL(to, target));
console.log(`Copied ${Object.keys(files).length} files to app/vendor/`);

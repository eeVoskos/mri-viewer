# MRI viewer

A private DICOM MRI viewer that runs entirely in your browser. Open the folder from your imaging CD, USB stick or download. The app reads the files locally and never uploads them. It includes an image browser for any study and an experimental quantitative review workspace for breast DCE-MRI.

**This is a personal browsing tool, not a certified diagnostic viewer.** It does not interpret findings. A radiologist must interpret your study.

## Run it

You need Node.js 20 or newer.

```sh
npm install
npm run dev        # local web version at http://localhost:8787
npm run electron   # offline desktop app
npm run deploy     # publish the static site to your Cloudflare account
npm test
```

`npm run vendor` (run automatically by the commands above) copies the browser builds of the libraries into `app/vendor/`. There is no bundler or build step: `app/` is the whole site. Any static file server works, for example `python3 -m http.server -d app`. Serve it from `localhost` or HTTPS so the browser allows the folder picker and workers.

### Privacy

- Study files are read by the browser tab that opened them and stay in memory. Nothing is uploaded or stored, and closing the tab discards everything.
- The Cloudflare Worker serves static files only. Its content security policy (`app/_headers`) allows network requests to the app's own origin only, so the page cannot send data elsewhere.
- The Electron app serves `app/` from disk on a random loopback port (static app files only), blocks every other request, and works without a network connection.
- No analytics, CDNs or external fonts.

## Expected folder format

Choose the **whole study folder**. It usually contains a `DICOMDIR` file and folders such as `DIR000`. Subfolders are searched, and files that are not DICOM are ignored.

- DICOM Part 10 files (with the `DICM` preamble), with any file extension.
- Pixel data: uncompressed little-endian, or JPEG 2000 (lossless or lossy). Other compressions report an error for that image.
- Grayscale (8/16-bit, rescale slope/intercept applied, MONOCHROME1 inverted for display) and 8-bit RGB.
- Single-frame and multi-frame images.

The **analysis** workspace (the quantitative view) additionally needs:

- three or more original (`ImageType` contains `ORIGINAL`) dynamic T1 acquisitions sharing one series description that contains `dynaviews` (not `test`), on identical slice grids;
- an ADC map whose series description ends in `_adc`;
- a water-sensitive T2 series whose description starts with `t2_` and ends in `_w`;
- for candidate suggestions, at least four dynamic phases on an axial LPS grid.

These names follow one vendor's breast protocol. For other studies the viewer hides the Analysis tab; they open in the image viewer only.

## Image browser

- Choose a sequence on the left. Sequences are grouped (Overview, Anatomy, Contrast series, Diffusion, Computed maps) with a one-line plain explanation per group; each card also shows the scanner's original name. Repeated contrast acquisitions are numbered (phase 1 of 5, …).
- Scroll over the image, drag the slice slider, use the arrow keys, or use Previous/Next. Space plays the sequence.
- **Technical details** in the image toolbar shows window/level, pixel spacing, image size and the brightness highlight. It is off by default and the choice is remembered on this device.
- Zoom with the controls or +/−; drag to pan when zoomed. Adjust brightness and contrast for grayscale scans. Auto uses the current image's pixel range; Original restores the scan's window settings. R resets, ? shows shortcuts.
- Save image exports the current image with its display adjustments as a PNG.

The **experimental brightness highlight** colors pixels at or above the selected percentile of the current image's rescaled intensities. It is a brightness filter, **not a detector of suspicious tissue or cancer**. Normal tissue and artifacts may be highlighted, and abnormalities can remain unhighlighted.

Orientation letters come from DICOM patient direction vectors. Pixel spacing preserves the physical aspect ratio. Exported images may contain identifying information already present in the image.

## Analysis (quantitative workspace)

Four panes show the reference acquisition, a selected dynamic phase with an optional signal-change map, linked ADC, and linked water-sensitive T2. Everything is processed in the browser. Preparation decodes every volume and runs motion correction, which can take a few minutes and needs a few GB of memory for a typical study. It is repeated each time you open the study.

### Acquisition checks

All selected phases must have matching dimensions, slice spacing, orientation, origin, and frame of reference. Slice order uses patient coordinates, not filenames or instance numbers. Duplicate, irregular, non-orthogonal or inconsistent slice grids are rejected. Acquisition-start offsets are shown relative to the first phase; they are **not** time since contrast injection. The first acquisition is an **unconfirmed reference**: a user who has verified the protocol can mark it as pre-contrast, which changes labeling only and is recorded in CSV exports.

### Alignment and maps

Global 3D rigid motion correction uses [elastix](https://elastix.dev) via [itk-wasm](https://wasm.itk.org): an Euler transform, Mattes mutual information (48 bins), a three-level pyramid, and a fixed random seed. The estimated transform maps reference points to moving-image points. Corrected images are resampled linearly onto the reference grid, and out-of-volume samples are missing, not zero. Estimates with more than 15 mm maximum corner displacement, more than 5° rotation about any axis, or a lower descriptive mutual-information score are rejected. These bounds are engineering checks and have not been clinically validated. Global rigid correction does not remove local deformation. Use **3D rigid correction** and the **alignment checkerboard** to review alignment before interpreting maps or curves.

- **Percent signal change:** `100 * (selected - reference) / reference` for finite pixels meeting the reference-signal floor (default 5% of the reference 99th percentile, minimum 1). This is a low-signal gate, not a tissue mask.
- **Subtraction:** selected minus reference signal.
- Positive changes are amber and negative changes are cyan. Colors describe signal change and do not classify tissue.

### Regions and curves

Click to place a 2D circular region on the reference grid; drag to set its radius in millimetres. Up to four regions. Curves use the **same common valid pixels in all phases**. Region change is `100 * (phase_mean / reference_mean - 1)`. Pixel SD describes spatial variation, not measurement uncertainty.

ADC and T2 are linked by DICOM frame of reference and geometry. The nearest acquired slice is sampled bilinearly in-plane **only if the reference plane lies within that slice's nominal thickness**. Gaps stay missing. ADC calibration is **unverified** (stored units, no diagnostic cutoff). **Export CSV** saves curves with their context. Regions are session-only.

### Experimental candidate suggestions

After preparation, a heuristic screen suggests locations to review. These are **unvalidated review prompts**, not detected lesions, biopsy targets, malignancy scores or BI-RADS assessments. Normal tissue, vessels and artifacts may qualify, and abnormalities may be missed. An empty list does not establish a normal examination.

1. Smooth each plane (Gaussian σ 0.8 mm). Keep pixels finite in all phases with reference signal at least max(user floor, 15% of the reference 99th percentile, 1). Erode this foreground by 2 mm.
2. Search the anterior 72% of the axial image (adjustable), excluding the central 20 mm in patient x.
3. Require the larger P2–P3 signal to rise at least 50% (20–200%) above phase 1 and by at least 10% of the reference 99th percentile. Apply a 3×3 opening and group 26-connected voxels.
4. Compute a relative ADC cutoff at the 35th percentile (10–50) of positive ADC samples within those regions. This is study-specific, not a calibrated threshold.
5. Keep clusters spanning at least two slices and 20 mm³, with ADC coverage for at least half their voxels and at least half of covered samples at or below the cutoff. Missing ADC never counts as low ADC.
6. Order by later signal decrease, then ADC overlap, then initial rise. Suppress locations within 12 mm of an earlier one; show at most 12.

The thresholds have **not** been optimized or validated against radiologist annotations, pathology or follow-up.

## Project layout

```
app/                 the whole static site
  index.html         folder picker; owns the engine worker
  viewer.html/.js    image browser (loads in an iframe)
  review.html/.js    analysis, the quantitative workspace (loads in an iframe)
  api.js             routes the pages' /api/* requests to the engine
  engine/            Web Worker: DICOM reading, study grouping, review maths, candidates, registration
  _headers           security headers for Cloudflare
electron/main.js     offline desktop shell
scripts/vendor.mjs   copies library browser builds into app/vendor
publishing/          launch copy, images and demo videos (synthetic data; never deployed)
test/                node --test suites (geometry, measurements, candidates, navigation)
```

The tests check arithmetic and geometry, **not clinical diagnostic accuracy**.

## Libraries

- [dicomParser](https://github.com/cornerstonejs/dicomParser) (MIT): DICOM parsing.
- [@cornerstonejs/codec-openjpeg](https://github.com/cornerstonejs/codec-openjpeg) (MIT): JPEG 2000 decoding.
- [@itk-wasm/elastix](https://github.com/InsightSoftwareConsortium/ITKElastix) (Apache-2.0): rigid registration.

## References

Clinical motivation and limitations: [UCLA breast MRI interpretation guidance](https://www.uclahealth.org/departments/radiology/education/breast-imaging-teaching-resources/birads/mri-sequences-and-how-read-breast-mri-and-bi-rads) and the [EUSOBI diffusion MRI consensus](https://pmc.ncbi.nlm.nih.gov/articles/PMC7033067/). No diagnostic performance claim is made.

## License

MIT. See [LICENSE](LICENSE).

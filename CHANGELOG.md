# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- UI rework of the viewer and the Analysis workspace (formerly "Quantitative review"): a header bar with Images / Analysis tabs, flush collapsible sequence list (a drawer on tablets), an image-first layout with a grouped control bar and an "Adjust and details" panel, a single mint primary action with neutral secondary controls, and a dark default theme with a light toggle (`localStorage`).
- Analysis: regions and curve first, pinned phase tiles and slice navigator, plain-language help and headed Methods, folded caveat banner, and "suggestions" wording for experimental candidates.
- Failure states for studies, images and Analysis are calm and offer one recovery action; the first-run "Start here" card explains scrolling and image orientation.
- `viewer.html` and `review.html` are marked `noindex` (they only work inside the shell page).
- New social card (`og-image.png`) drawn from a generated phantom, and a shorter page description that says the app is not a medical device.

### Added
- `publishing/` kit: demo videos, screenshots, social images and launch copy, all made with synthetic data.
- Pre-launch landing page redesign with 2-column hero, privacy guarantee strip, 3-step onboarding, capability showcase cards, collapsible format specs, non-diagnostic disclaimer, and attribution footer (`stheo.dev`, GitHub, `llms.txt`, MIT License).
- Brand identity assets across `index.html`, `viewer.html`, and `review.html`: geometric `favicon.svg` and header `assets/logo.svg`, optimized `assets/hero-visual.webp`, `og-image.png`, PNG favicons/touch icons, and `site.webmanifest`.
- Social Open Graph and Twitter Card metadata with dynamic absolute `og:image` / `twitter:image` URL rewriting in `worker/index.js`.
- Agent Optimization (AGO): `llms.txt` documentation, `robots.txt` with `Content-Signal` permissions, and Cloudflare Markdown-for-Agents `Accept: text/markdown` content negotiation on `/` and `/index.html`.
- Expanded MIME type mappings in `electron/main.js` for `.svg`, `.png`, `.webp`, `.ico`, `.txt`, `.md`, `.webmanifest`, and `.json` assets in offline desktop builds.

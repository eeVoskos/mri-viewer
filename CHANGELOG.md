# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Pre-launch landing page redesign with 2-column hero, privacy guarantee strip, 3-step onboarding, capability showcase cards, collapsible format specs, non-diagnostic disclaimer, and attribution footer (`stheo.dev`, GitHub, `llms.txt`, MIT License).
- Brand identity assets across `index.html`, `viewer.html`, and `review.html`: geometric `favicon.svg` and header `assets/logo.svg`, optimized `assets/hero-visual.webp`, `og-image.png`, PNG favicons/touch icons, and `site.webmanifest`.
- Social Open Graph and Twitter Card metadata with dynamic absolute `og:image` / `twitter:image` URL rewriting in `worker/index.js`.
- Agent Optimization (AGO): `llms.txt` documentation, `robots.txt` with `Content-Signal` permissions, and Cloudflare Markdown-for-Agents `Accept: text/markdown` content negotiation on `/` and `/index.html`.
- Expanded MIME type mappings in `electron/main.js` for `.svg`, `.png`, `.webp`, `.ico`, `.txt`, `.md`, `.webmanifest`, and `.json` assets in offline desktop builds.

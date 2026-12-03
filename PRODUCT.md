# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Patients who received their own MRI study on a CD, USB stick or download and want to look at it privately, without installing medical software. They are non-experts. They may be opening the scans while waiting for, or worried about, results.

## Product Purpose

Let a patient open their own MRI study folder and browse every sequence on their own device, with nothing uploaded. An experimental quantitative review workspace for breast DCE-MRI (signal-change maps, region curves, linked ADC/T2, CSV export and heuristic candidate suggestions) is available for studies that follow one vendor's naming. Success means a patient can open their study and find their way around it without help, and never mistakes the tool for a diagnosis.

## Positioning

The whole viewer, including DICOM decoding, JPEG 2000, motion correction and measurements, runs inside the browser tab or an offline desktop app. The hosted site serves static files only and never receives study data, and a content security policy enforces that. There are no accounts and no install.

## Operating Context

- The user chooses the study folder as it came from the imaging provider (usually `DICOMDIR` plus `DIR000/…`). The app explains the expected format before asking.
- It is hosted as a static Cloudflare Worker, can run locally with any static server, or runs as an offline Electron app.
- Study data is held in memory for the session. Closing the tab discards it, and the quantitative review is recomputed on each open (about a minute for a typical study).

## Capabilities and Constraints

- **Image browser:** works with any DICOM Part 10 study that is uncompressed or JPEG 2000, grayscale or 8-bit RGB, single- or multi-frame.
- **Quantitative review:** experimental and breast DCE-MRI only. It needs three or more original dynamic series containing `dynaviews`, an `_adc` series and a `t2_…_w` series.
- Candidate suggestions are unvalidated review prompts, not detections, scores or BI-RADS assessments.
- ADC units are unverified, and the pre-contrast status of phase 1 is never assumed.

## Brand Commitments

- **Privacy-first:** study data never leaves the device. No analytics, CDNs, external fonts, uploads or server-side processing.
- **Not diagnostic:** never imply detection, diagnosis or risk. Caveats on experimental features stay visible, and "a radiologist must interpret the study" remains true everywhere.
- **Zero install and offline:** a browser tab or an offline desktop app, with no accounts.
- **Calm for anxious users:** the tone stays calm, plain and non-alarming.

## Evidence on Hand

- There is no public demo data. Real patient studies must never be committed or shown.
- There are no testimonials, users, validation studies or performance claims. Do not invent any.

## Product Principles

1. Privacy is the product: any feature that would send study data anywhere is out of scope.
2. Plain language first: explain what an image or a number is before showing more of it.
3. Honest uncertainty: experimental output is labelled as such, and absence of a finding is never presented as reassurance.
4. Calm over clever: nothing flashes, alarms or dramatizes medical imagery.
5. Works with what the patient has: their folder as delivered, in the browser they already use.

## Accessibility & Inclusion

English UI only for now. WCAG 2.2 AA is the baseline: legible text sizes, sufficient contrast on the dark theme, full keyboard operation and screen-reader labels for controls.

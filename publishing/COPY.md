# MRI Viewer: publishing copy

Every count below is the exact number of characters in the block under its heading. Limits come from `PUBLISHING_SPEC.md`.

> **Not a medical device.** MRI Viewer is a personal, 100% local visualization tool with zero server uploads. It does not diagnose, detect or interpret anything. A qualified radiologist must read your study.
>
> **Όχι ιατροτεχνολογικό προϊόν.** Προσωπικό εργαλείο οπτικοποίησης, 100% τοπικό, χωρίς κανένα upload σε server. Δεν κάνει διάγνωση και δεν αντικαθιστά τον ακτινολόγο.

Keep this note, or its short form "Not a medical device", next to every use of these assets.

## Title and links

- **Title:** MRI Viewer
- **Live:** https://mri-viewer.stheo.dev/
- **Vibez:** https://vibez.gr/p/24d1t
- **Source (public, MIT):** https://github.com/eeVoskos/mri-viewer

## Open Graph / meta description (138/155 chars)

```text
Open your DICOM MRI study in the browser. Files are read on your device and never uploaded. A personal viewing tool, not a medical device.
```

## stheo.dev portfolio card

**Eyebrow:** Need-Driven

**Title:** MRI DICOM Viewer

**Body:**

I built this out of personal need. The free and open-source MRI viewers I tried fell short, so I made one that opens the folder from an imaging CD, USB stick or download right in the browser.

You can scrub through slices, compare sequences at the same position, tune brightness and contrast, and zoom in on the area you want to ask your doctor about. Files are read on your own device. Nothing is uploaded, and closing the tab clears everything.

**Not a medical device.** It is a personal, 100% local visualization tool with zero server uploads. It does not diagnose anything. Medical questions belong with a doctor.

**Links:** Live demo · GitHub · Vibez

**Media:** `video/demo-web-720p60.mp4`, with `social/portfolio-card-1280x800.jpg` as poster

**Card alt text:** Synthetic brain phantom slice inside a circular measurement reticle with an orange callout

## Vibez.gr listing (EL)

### Subtitle (103/135 chars)

```text
Άνοιξε τη μαγνητική σου στον browser. Τα αρχεία διαβάζονται στη συσκευή σου και δεν ανεβαίνουν πουθενά.
```

### Λίγα λόγια ακόμα

Το MRI Viewer φτιάχτηκε από προσωπική ανάγκη, όταν οι δωρεάν και open-source DICOM viewers δεν κάλυπταν όσα χρειαζόμουν πριν από ένα ιατρικό ραντεβού.

**Τι κάνει:**

- Ανοίγει ολόκληρο τον φάκελο της εξέτασης από CD, USB ή download, χωρίς εγκατάσταση και χωρίς λογαριασμό.
- Οργανώνει τις ακολουθίες σε ομάδες με απλές εξηγήσεις και μικρογραφίες.
- Σε αφήνει να δεις κάθε τομή, να αλλάξεις ακολουθία μένοντας στο ίδιο σημείο, να ρυθμίσεις φωτεινότητα και αντίθεση και να κάνεις zoom.
- Αποθηκεύει την εικόνα που βλέπεις ως PNG, για να τη δείξεις στον γιατρό σου.
- Έχει και πειραματικό χώρο ανάλυσης για μαγνητική μαστού με σκιαγραφικό (DCE-MRI): ευθυγράμμιση φάσεων, χάρτες μεταβολής σήματος, καμπύλες περιοχών και εξαγωγή CSV.

**Ιδιωτικότητα:** τα αρχεία διαβάζονται μόνο στη μνήμη του browser σου. Δεν ανεβαίνει τίποτα σε server, δεν υπάρχουν analytics και δεν στέλνεται τίποτα σε AI. Κλείνεις την καρτέλα και χάνονται όλα.

**Σημαντικό:** δεν είναι ιατροτεχνολογικό προϊόν. Είναι προσωπικό εργαλείο οπτικοποίησης, 100% τοπικό, χωρίς κανένα upload. Δεν κάνει διάγνωση και δεν αντικαθιστά τον ακτινολόγο.

Το περιβάλλον της εφαρμογής είναι στα αγγλικά. Οι εικόνες και το βίντεο δείχνουν συνθετικά δεδομένα, όχι πραγματικό ασθενή.

### Πώς χτίστηκε

- **Εφαρμογή:** απλή JavaScript, HTML και CSS, χωρίς framework και χωρίς bundler.
- **Ανάγνωση DICOM:** dicomParser και OpenJPEG (WebAssembly) μέσα σε Web Worker.
- **Ευθυγράμμιση εικόνων:** elastix μέσω itk-wasm, επίσης μέσα στον browser.
- **Hosting:** Cloudflare Workers, μόνο για τα στατικά αρχεία. Υπάρχει και offline έκδοση για desktop με Electron.
- **Εργαλεία AI:** Claude Code και OpenClaw για την ανάπτυξη. Η ίδια η εφαρμογή δεν χρησιμοποιεί AI.
- **Κώδικας:** ανοιχτός, με άδεια MIT: https://github.com/eeVoskos/mri-viewer

## X launch thread

### Post 1/4 (268/270 chars), attach `video/demo-1080p60.mp4`

```text
I wanted to look at an MRI before a doctor's visit without uploading it anywhere.

So I built MRI Viewer. Open the study folder and it runs in your browser tab. Nothing leaves your device.

Demo uses synthetic data. Not a medical device.

https://mri-viewer.stheo.dev/
```

### Post 2/4 (245/270 chars), attach `screenshots/03-window-level-contrast.jpg`

```text
Point it at the folder from your imaging CD, USB stick or download.

Scrub through slices, switch sequence without losing your place, tune brightness and contrast, zoom in, save a PNG.

The point: walk into the appointment with better questions.
```

### Post 3/4 (249/270 chars), attach `screenshots/01-landing-local-first.jpg`

```text
How private is it?

Files are parsed in a Web Worker and stay in memory. The server only sends static files, and the page's security policy only allows requests to its own origin. No analytics, no AI.

Open DevTools > Network and check for yourself.
```

### Post 4/4 (262/270 chars)

```text
Plain JavaScript, no framework, no bundler. OpenJPEG and elastix run as WebAssembly in the tab. There's an offline desktop build too.

It shows images and never interprets them. That's your radiologist's job.

MIT licensed: https://github.com/eeVoskos/mri-viewer
```

## Asset notes

- **All scan images here are synthetic.** The study in the video, screenshots and social art was generated from mathematical shapes and seeded noise. No patient or personal DICOM file was used. The "phantom target" is a 12 mm sphere placed in that generated data.
- The brain picture on the landing page (screenshot 01 and the video opening) is the site's existing art, which the site labels as synthetic.
- **The orange callout and reticle are artwork.** They were added in the video edit and the social images. The app has no such tool, so don't list it as a feature.
- **The English and Greek captions belong to the video.** The app interface is in English only.
- The video has no audio track. It was captured frame by frame from the real app, so motion is smoother than a live screen recording. The system folder picker is not shown.
- `social/og-1200x630.jpg` is the same card the live site serves as `/og-image.png`.

"use strict";

const $ = id => document.getElementById(id);
const state = {study:null, series:null, index:0, zoom:1, panX:0, panY:0,
  brightness:0, contrast:0, invert:false, window:null, pixels:null, playing:false,
  timer:null, request:0, cache:new Map(), pending:new Map(), wheel:0,
  signalEnabled:false, signalPercentile:98, sortedPixels:null, showMaps:false,
  technical:(() => { try { return localStorage.getItem("mri.technical") === "1"; } catch { return false; } })()};
const canvas = $("imageCanvas");
const ctx = canvas.getContext("2d", {alpha:false});
const stage = $("imageStage");

function setStatus(text) { $("status").textContent = text; }
function currentFrame() { return state.series?.frames[state.index]; }

async function init() {
  try {
    const response = await fetch("/api/study");
    if (!response.ok) throw new Error("Study unavailable");
    state.study = await response.json();
    $("studySummary").textContent = `${state.study.series.length} sequences · ${state.study.imageCount.toLocaleString()} images, opened on this computer`;
    $("modeNav").hidden = !state.study.reviewAvailable;
    const first = state.study.series.find(series => series.id === state.study.defaultSeries) ?? state.study.series[0];
    state.openGroups = new Set([groupOf(first).key]);
    renderSeries();
    await selectSeries(state.study.defaultSeries);
  } catch (error) {
    $("loading").hidden = true;
    $("imageError").hidden = false;
    $("imageError").querySelector("strong").textContent = "We couldn’t read this study.";
    $("imageError").querySelector("p").textContent = "Your files were never uploaded and nothing on your computer was changed. Go back and choose the study folder again.";
    $("retryButton").textContent = "Choose the folder again";
    document.body.classList.add("study-failed");
    $("search").disabled = true;
    $("modeNav").hidden = false;
    $("reviewLink").setAttribute("aria-disabled", "true");
    $("reviewLink").tabIndex = -1;
    $("sequenceTitle").textContent = "Study not opened";
    $("sequencePlane").replaceChildren();
    $("studySummary").textContent = "No study is loaded.";
    setStatus("Unable to open study");
  }
}

// Plain-language groups for the sequence list; categories come from engine/study.js.
const GROUPS = [
  {name: "Overview", key: "overview", categories: ["Reference"], note: "Positioning scans and pictures saved by the scanner team."},
  {name: "Anatomy", key: "anatomy", categories: ["T1", "T2"], note: "Images of the tissue structure. On T2 images, fluid appears bright."},
  {name: "Contrast series", key: "contrast", categories: ["Dynamic"], note: "T1 images repeated over a few minutes, usually while a contrast agent is given. The test run is a short timing check. Subtractions show what changed."},
  {name: "Diffusion", key: "diffusion", categories: ["Diffusion"], note: "Images sensitive to how freely water moves in tissue. The ADC map is calculated from them."},
  {name: "Computed maps", key: "maps", categories: ["Maps", "Projection"], note: "Summary images the scanner calculated from the contrast series."},
  {name: "Other", key: "other", categories: ["Other"], note: "Sequences this viewer could not classify. Their scanner names are shown."},
];
const groupOf = series => GROUPS.find(g => g.categories.includes(series.category)) ?? GROUPS.at(-1);

function setGroupOpen(section, head, open) {
  section.classList.toggle("collapsed", !open);
  head.setAttribute("aria-expanded", String(open));
}

function renderSeries() {
  if (!state.study) return;
  const term = $("search").value.trim().toLowerCase();
  const list = $("seriesList");
  list.replaceChildren();
  const sections = new Map();
  for (const series of state.study.series) {
    if (!`${series.title} ${series.description} ${series.plane} ${groupOf(series).name} ${series.number}`.toLowerCase().includes(term)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "series-card" + (state.series?.id === series.id ? " selected" : "");
    button.setAttribute("aria-pressed", String(state.series?.id === series.id));
    button.dataset.id = series.id;
    button.title = `${series.description}\nSeries ${series.number} · ${series.frames.length} images${series.color ? " · Color" : ""}`;
    const thumb = document.createElement("span");
    thumb.className = "thumbnail";
    const img = document.createElement("img");
    apiObjectUrl(`/api/thumbnail/${series.id}`).then(src => { img.src = src; }, () => {});
    img.alt = "";
    img.loading = "lazy";
    thumb.append(img);
    const copy = document.createElement("span");
    copy.className = "series-copy";
    const title = document.createElement("strong");
    title.textContent = series.title;
    const meta = document.createElement("span");
    meta.className = "series-meta";
    meta.dataset.g = groupOf(series).name;
    meta.textContent = `${series.plane} · ${series.frames.length} ${series.frames.length === 1 ? "image" : "images"}`;
    const number = document.createElement("span");
    number.className = "technical-only";
    number.textContent = ` · Series ${series.number}`;
    meta.append(number);
    const original = document.createElement("span");
    original.className = "series-original technical-only";
    original.textContent = series.description;
    copy.append(title, original, meta);
    button.append(thumb, copy);
    button.addEventListener("click", () => selectSeries(series.id, {fromUser: true}));
    const group = groupOf(series);
    if (!sections.has(group)) sections.set(group, []);
    sections.get(group).push(button);
  }
  for (const group of GROUPS) {
    if (!sections.has(group)) continue;
    // Computed maps are derived images most patients do not need; keep them one click away.
    const collapsible = group.name === "Computed maps" && !term && !sections.get(group).some(b => b.dataset.id === state.series?.id);
    const section = document.createElement("div");
    section.className = "series-group";
    section.dataset.group = group.key;
    section.setAttribute("role", "group");
    const heading = document.createElement("h2");
    heading.className = "group-title";
    heading.id = `group-${GROUPS.indexOf(group)}`;
    const head = document.createElement("button");
    head.type = "button";
    head.className = "group-head";
    const headName = document.createElement("span");
    headName.textContent = group.name;
    const headCount = document.createElement("span");
    headCount.className = "group-count";
    headCount.textContent = sections.get(group).length;
    head.append(headName, headCount);
    heading.append(head);
    // Only the group being viewed starts open; a search opens every group that matches.
    const open = Boolean(term) || state.openGroups.has(group.key) || sections.get(group).some(b => b.dataset.id === state.series?.id);
    setGroupOpen(section, head, open);
    head.addEventListener("click", () => {
      const next = section.classList.contains("collapsed");
      setGroupOpen(section, head, next);
      next ? state.openGroups.add(group.key) : state.openGroups.delete(group.key);
    });
    const note = document.createElement("p");
    note.textContent = group.note;
    section.setAttribute("aria-labelledby", heading.id);
    // Keep each kind together (all phases, then all subtractions); the sort is stable, so series order breaks ties.
    const cards = sections.get(group).sort((a, b) => a.querySelector("strong").textContent.localeCompare(b.querySelector("strong").textContent, undefined, {numeric: true}));
    if (collapsible) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "group-toggle";
      toggle.setAttribute("aria-expanded", String(state.showMaps));
      toggle.textContent = state.showMaps ? "Hide computed maps" : `Show computed maps (${cards.length})`;
      toggle.addEventListener("click", () => { state.showMaps = !state.showMaps; renderSeries(); });
      section.append(heading, note, toggle, ...(state.showMaps ? cards : []));
    } else section.append(heading, note, ...cards);
    list.append(section);
  }
  if (!list.children.length) {
    const empty = document.createElement("p");
    empty.className = "empty-list";
    empty.textContent = "No matching sequences. Try another search or choose All.";
    list.append(empty);
  }
}

async function selectSeries(id, {fromUser = false} = {}) {
  if (fromUser && drawerMode()) setSidebar(false);
  stopPlayback();
  const previous = state.series;
  state.series = state.study.series.find(series => series.id === id);
  // Same grid (e.g. contrast phases): keep the image, zoom and brightness so the two can be compared.
  const sameGrid = previous && previous.frames.length === state.series.frames.length && previous.plane === state.series.plane && previous.color === state.series.color;
  if (!sameGrid) {
    state.index = Math.floor(state.series.frames.length / 2);
    resetAppearance();
    resetTransform();
  }
  updatePhaseNav();
  // Each sequence starts with an unaltered view; enabling the overlay is explicit.
  state.signalEnabled=false;
  updateSignalUI();
  $("sequenceTitle").textContent = state.series.title;
  $("sequenceTitle").title = state.series.description;
  const groupLabel = document.createElement("span");
  groupLabel.className = "group-label";
  groupLabel.dataset.group = groupOf(state.series).key;
  groupLabel.textContent = groupOf(state.series).name;
  $("sequencePlane").replaceChildren(groupLabel, ` · Series ${state.series.number} · ${state.series.plane}`);
  $("viewChip").textContent = state.series.color ? "Color image" : state.series.plane;
  $("seriesNumber").textContent = `Series ${state.series.number}`;
  $("sliceSlider").max = state.series.frames.length;
  for (const id of ["brightness", "contrast", "invertButton", "autoButton", "originalButton"]) $(id).disabled = state.series.color;
  $("appearanceNote").textContent = state.series.color ? "Original colors preserved" : "Adjust for comfortable viewing";
  $("signalDescription").textContent = state.series.color ? "Available for grayscale sequences. Color maps keep their original colors." : "Colors the brightest pixels in this image. Healthy tissue is often the brightest, so this does not find problems.";
  for (const card of $("seriesList").querySelectorAll(".series-card")) {
    const selected = card.dataset.id === id;
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-pressed", String(selected));
    // On phones the list is a horizontal strip; keep the chosen sequence in view.
    if (selected) {
      const section = card.closest(".series-group");
      if (section?.classList.contains("collapsed")) setGroupOpen(section, section.querySelector(".group-head"), true);
      // On phones the list is a strip below the image: scroll the strip itself, never the page.
      if (window.matchMedia("(max-width: 740px)").matches) {
        const list = $("seriesList");
        list.scrollTo({left: card.offsetLeft - (list.clientWidth - card.offsetWidth) / 2});
      } else card.scrollIntoView({block: "nearest", inline: "nearest"});
    }
  }
  await showFrame();
}

function cachePut(key, pixels) {
  state.cache.delete(key);
  state.cache.set(key, pixels);
  while (state.cache.size > 32) state.cache.delete(state.cache.keys().next().value);
}

async function fetchFrame(series, index) {
  const key = `${series.id}/${index}`;
  if (state.cache.has(key)) return state.cache.get(key);
  if (state.pending.has(key)) return state.pending.get(key);
  const promise = (async () => {
    const response = await fetch(`/api/frame/${key}`);
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "This image could not be decoded.");
    const buffer = await response.arrayBuffer();
    const frame = series.frames[index];
    const expected = frame.rows * frame.columns * (series.color ? 3 : 4);
    if (buffer.byteLength !== expected) throw new Error("Invalid pixel data length");
    const pixels = series.color ? new Uint8Array(buffer) : new Float32Array(buffer);
    cachePut(key, pixels);
    return pixels;
  })();
  state.pending.set(key, promise);
  try { return await promise; }
  finally { state.pending.delete(key); }
}

async function showFrame() {
  if (!state.series) return;
  const ticket = ++state.request;
  const series = state.series, index = state.index;
  state.pixels = null;
  state.sortedPixels = null;
  $("signalToggle").disabled=true;
  $("signalThreshold").disabled=true;
  $("signalStats").textContent="Loading image…";
  canvas.style.opacity = "0";
  $("saveButton").disabled = true;
  $("imageError").hidden = true;
  document.body.classList.remove("frame-failed");
  $("loading").hidden = false;
  $("loading").lastElementChild.textContent = "Loading image…";
  updateSliceUI();
  try {
    const pixels = await fetchFrame(series, index);
    if (ticket !== state.request) return;
    state.pixels = pixels;
    $("signalToggle").disabled=series.color;
    $("signalThreshold").disabled=series.color;
    drawImage();
    $("loading").hidden = true;
    $("saveButton").disabled = false;
    canvas.style.opacity = "1";
    const hidden = state.study.nonImageFiles;
    setStatus(`${series.title}: ${series.frames.length} images` + (hidden ? ` · ${hidden} ${hidden === 1 ? "file" : "files"} in the folder ${hidden === 1 ? "has" : "have"} no images (such as structured reports) and can’t be shown here` : ""));
    for (const nearby of [index+1, index-1]) {
      if (nearby >= 0 && nearby < series.frames.length) fetchFrame(series, nearby).catch(() => {});
    }
  } catch (error) {
    if (ticket !== state.request) return;
    stopPlayback();
    $("loading").hidden = true;
    $("imageError").hidden = false;
    $("imageError").querySelector("p").textContent = "Try again or pick another.";
    document.body.classList.add("frame-failed");
    setStatus("This image could not be shown");
  }
}

function updateSliceUI() {
  const frame = currentFrame();
  $("sliceLabel").replaceChildren(document.createTextNode(`${state.index+1} `));
  const total = document.createElement("span");
  total.textContent = `/ ${state.series.frames.length}`;
  $("sliceLabel").append(total);
  $("sliceSlider").value = state.index + 1;
  $("sliceSlider").setAttribute("aria-valuetext", `Image ${state.index+1} of ${state.series.frames.length}`);
  $("imageNumber").textContent = `Image ${state.index+1} of ${state.series.frames.length}`;
  canvas.setAttribute("aria-label", `${state.series.title}, image ${state.index+1} of ${state.series.frames.length}`);
  $("previousButton").disabled = state.index === 0;
  $("nextButton").disabled = state.index === state.series.frames.length-1;
  $("playButton").disabled = state.series.frames.length < 2;
  $("sequenceDimensions").textContent = `${frame.columns} × ${frame.rows} px`;
  const spacing = frame.spacing;
  $("imageSpacing").textContent = `${spacing[0].toFixed(2)} × ${spacing[1].toFixed(2)} mm${frame.thickness ? ` · ${frame.thickness.toFixed(1)} mm thick` : ""}`;
  const o = frame.orientation;
  $("orientationRight").textContent = o.length === 6 ? direction(o.slice(0,3)) : "";
  $("orientationLeft").textContent = o.length === 6 ? direction(o.slice(0,3).map(v => -v)) : "";
  $("orientationBottom").textContent = o.length === 6 ? direction(o.slice(3,6)) : "";
  $("orientationTop").textContent = o.length === 6 ? direction(o.slice(3,6).map(v => -v)) : "";
}

function direction(vector) {
  const labels = vector.map((v, i) => ({weight:Math.abs(v), label:(i===0 ? ["R","L"] : i===1 ? ["A","P"] : ["F","H"])[v>=0 ? 1 : 0]}));
  return labels.sort((a,b)=>b.weight-a.weight).filter(item=>item.weight>.2).map(item=>item.label).join("");
}

function pixelRange(pixels) {
  let low = Infinity, high = -Infinity;
  for (const pixel of pixels) { if (pixel < low) low = pixel; if (pixel > high) high = pixel; }
  return {center:(low+high)/2, width:Math.max(1,high-low)};
}

function getWindow() {
  const frame = currentFrame();
  const base = state.window || (frame.width >= 1 ? {center:frame.center, width:frame.width} : pixelRange(state.pixels));
  return {center:base.center - state.brightness * base.width / 180, width:Math.max(1,base.width / Math.pow(2,state.contrast/35))};
}

function drawImage() {
  if (!state.pixels) return;
  const frame = currentFrame();
  if (canvas.width !== frame.columns || canvas.height !== frame.rows) {
    canvas.width = frame.columns;
    canvas.height = frame.rows;
  }
  const image = ctx.createImageData(frame.columns, frame.rows);
  const rgba = image.data, pixels = state.pixels;
  if (state.series.color) {
    for (let i=0,j=0;i<pixels.length;i+=3,j+=4) {
      rgba[j]=pixels[i];rgba[j+1]=pixels[i+1];rgba[j+2]=pixels[i+2];rgba[j+3]=255;
    }
    $("windowInfo").textContent = "RGB · Original colors";
  } else {
    const {center,width} = getWindow();
    const divisor = Math.max(1,width-1);
    const signal=state.signalEnabled ? signalCutoff() : null;
    let highlighted=0;
    for (let i=0,j=0;i<pixels.length;i++,j+=4) {
      let value = width <= 1 ? (pixels[i] > center-0.5 ? 255 : 0) : Math.max(0,Math.min(255,((pixels[i]-(center-0.5))/divisor+0.5)*255));
      if (state.invert) value = 255-value;
      rgba[j]=rgba[j+1]=rgba[j+2]=value;rgba[j+3]=255;
      if(signal!==null && pixels[i]>=signal.threshold && signal.max>signal.min){
        // Fixed translucent cool tint keeps the grayscale detail and avoids alarm colors.
        rgba[j]=value*.55+156*.45;
        rgba[j+1]=value*.55+192*.45;
        rgba[j+2]=value*.55+222*.45;
        highlighted++;
      }
    }
    $("windowInfo").textContent = `W ${Math.round(width)} · L ${Math.round(center)}${state.invert ? " · Inverted" : ""}`;
    if(signal){
      $("signalStats").textContent=signal.max>signal.min ? `${(100*highlighted/pixels.length).toFixed(2)}% of pixels colored (brightness ≥ ${Number(signal.threshold.toPrecision(5))}). Recalculated for each image.` : "Every pixel in this image has the same brightness, so nothing is highlighted.";
    }
  }
  ctx.putImageData(image, 0, 0);
  fitCanvas();
}

function fitCanvas() {
  const frame = currentFrame();
  if (!frame) return;
  const physicalWidth = frame.columns * frame.spacing[1];
  const physicalHeight = frame.rows * frame.spacing[0];
  const factor = Math.min(Math.max(1,stage.clientWidth-88)/physicalWidth, Math.max(1,stage.clientHeight-64)/physicalHeight);
  canvas.style.width = `${physicalWidth*factor}px`;
  canvas.style.height = `${physicalHeight*factor}px`;
  canvas.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  $("zoomValue").textContent = `${Math.round(state.zoom*100)}%`;
  stage.classList.toggle("zoomed", state.zoom>1);
}

function resetTransform() {state.zoom=1;state.panX=0;state.panY=0;fitCanvas();}
function zoom(amount) {state.zoom=Math.max(.5,Math.min(5,state.zoom*amount));if(state.zoom<=1){state.panX=0;state.panY=0;}fitCanvas();}
function resetAppearance() {
  state.brightness=0;state.contrast=0;state.invert=false;state.window=null;
  $("brightness").value=0;$("contrast").value=0;
  $("brightnessValue").value="0";$("contrastValue").value="0";
  $("invertButton").setAttribute("aria-pressed","false");
}
$("openAnother").addEventListener("click", event => { event.preventDefault(); $("leaveDialog").showModal(); });
$("stayButton").addEventListener("click", () => $("leaveDialog").close());

// Contrast phases and subtractions are numbered "… N of M" by the engine; step between them in place.
function phaseSibling(delta) {
  const match = state.series?.title.match(/^(Contrast · phase|Subtraction) (\d+) of (\d+)$/);
  if (!match) return null;
  return state.study.series.find(s => s.title === `${match[1]} ${Number(match[2]) + delta} of ${match[3]}`) ?? null;
}
function updatePhaseNav() {
  const previous = phaseSibling(-1), next = phaseSibling(1);
  $("phaseNav").hidden = !previous && !next;
  $("prevPhase").disabled = !previous;
  $("nextPhase").disabled = !next;
}
function stepPhase(delta) { const target = phaseSibling(delta); if (target) selectSeries(target.id); }
// The first button use reveals the keyboard shortcut once; it never shows again on this device.
function phaseTip() {
  if (!matchMedia("(pointer: fine)").matches) return;
  try { if (localStorage.getItem("mri.phaseTip")) return; localStorage.setItem("mri.phaseTip", "1"); } catch { return; }
  $("phaseTip").hidden = false;
}
$("prevPhase").addEventListener("click", () => { stepPhase(-1); phaseTip(); });
$("nextPhase").addEventListener("click", () => { stepPhase(1); phaseTip(); });

const drawerMode = () => window.matchMedia("(min-width: 741px) and (max-width: 1200px)").matches;
function setSidebar(open) {
  document.body.classList.toggle("sidebar-collapsed", !open);
  $("sidebarToggle").setAttribute("aria-expanded", String(open));
  const label = open ? "Hide sequence list" : "Show sequence list";
  $("sidebarToggle").setAttribute("aria-label", label);
  $("sidebarToggle").title = label;
  $("drawerScrim").hidden = !open;
}
// On laptops and tablets the list is a drawer that starts closed so the image gets the width.
if (drawerMode()) setSidebar(false);

function setPanel(open) {
  $("sidePanel").hidden = !open;
  $("panelScrim").hidden = !open;
  $("panelButton").setAttribute("aria-expanded", String(open));
}
$("panelButton").addEventListener("click", () => { const open = $("sidePanel").hidden; setPanel(open); if (open) $("closePanel").focus(); });
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && drawerMode() && !document.body.classList.contains("sidebar-collapsed") && !document.querySelector("dialog[open]")) { closeDrawer(); return; }
  if (event.key === "Escape" && !$("sidePanel").hidden && !document.querySelector("dialog[open]")) { setPanel(false); $("panelButton").focus(); }
});
$("startMore").addEventListener("click", () => $("helpButton").click());
$("panelScrim").addEventListener("click", () => { setPanel(false); $("panelButton").focus(); });
$("closePanel").addEventListener("click", () => { setPanel(false); $("panelButton").focus(); });

$("sidebarToggle").addEventListener("click", () => {
  const open = document.body.classList.contains("sidebar-collapsed");
  setSidebar(open);
  if (open && drawerMode()) $("closeDrawer").focus();
});
function closeDrawer() { setSidebar(false); $("sidebarToggle").focus(); }
$("closeDrawer").addEventListener("click", closeDrawer);
$("drawerScrim").addEventListener("click", closeDrawer);

// First-run hint: shown until dismissed once on this device.
const startSeen = () => { try { return localStorage.getItem("mri.start") === "1"; } catch { return false; } };
$("startCard").hidden = startSeen();
$("startDismiss").addEventListener("click", () => {
  $("startCard").hidden = true;
  try { localStorage.setItem("mri.start", "1"); } catch {}
  stage.focus();
});

function applyTechnical() {
  document.body.classList.toggle("technical", state.technical);
  $("detailsButton").setAttribute("aria-pressed", String(state.technical));
  if (!state.technical && state.signalEnabled) { state.signalEnabled = false; updateSignalUI(); drawImage(); }
}
$("detailsButton").addEventListener("click", () => {
  state.technical = !state.technical;
  try { localStorage.setItem("mri.technical", state.technical ? "1" : "0"); } catch {}
  applyTechnical();
});
applyTechnical();
// Open the panel on load only where it sits beside the image; on phones it is a sheet that starts closed.
if (state.technical && !window.matchMedia("(max-width: 740px)").matches) setPanel(true);

function reset() {resetAppearance();resetTransform();state.signalEnabled=false;updateSignalUI();drawImage();}

function signalCutoff(){
  if(!state.sortedPixels)state.sortedPixels=Float32Array.from(state.pixels).sort();
  const sorted=state.sortedPixels;
  // Nearest-rank percentile of all original rescaled pixel values, including background.
  const rank=Math.max(0,Math.ceil(sorted.length*state.signalPercentile/100)-1);
  return {threshold:sorted[rank],min:sorted[0],max:sorted[sorted.length-1]};
}
function updateSignalUI(){
  $("signalToggle").setAttribute("aria-pressed",String(state.signalEnabled));
  $("signalToggle").textContent=state.signalEnabled ? "Turn off highlight" : "Highlight brightest pixels";
  $("signalSettings").hidden=!state.signalEnabled;
  $("signalBadge").hidden=!state.signalEnabled;
}
$("signalToggle").addEventListener("click",()=>{
  if(!state.pixels||state.series.color)return;
  state.signalEnabled=!state.signalEnabled;updateSignalUI();drawImage();
});
$("signalThreshold").addEventListener("input",event=>{
  state.signalPercentile=Number(event.target.value);
  $("signalThresholdValue").value=`brightest ${Number((100-state.signalPercentile).toFixed(1))}%`;
  drawImage();
});
async function moveTo(index, manual=true) {
  if (!state.series) return;
  if (manual) stopPlayback();
  const target = Math.max(0,Math.min(state.series.frames.length-1,index));
  if (target===state.index) return;
  state.index=target;
  await showFrame();
}
function stopPlayback() {
  state.playing=false;clearTimeout(state.timer);
  $("playIcon").textContent="▶";$("playButton").setAttribute("aria-label","Play sequence");
  $("playButton").setAttribute("aria-pressed","false");
}
async function playbackStep() {
  if (!state.playing) return;
  if (state.index>=state.series.frames.length-1) {stopPlayback();return;}
  const start=performance.now();
  await moveTo(state.index+1,false);
  if(state.playing) state.timer=setTimeout(playbackStep,Math.max(0,1000/Number($("playSpeed").value)-(performance.now()-start)));
}
function togglePlayback() {
  if(!state.series)return;
  if(state.playing){stopPlayback();return;}
  state.playing=true;
  $("playIcon").textContent="Ⅱ";$("playButton").setAttribute("aria-label","Pause sequence");
  $("playButton").setAttribute("aria-pressed","true");
  if(state.index>=state.series.frames.length-1){state.index=-1;}
  playbackStep();
}

$("search").addEventListener("input",renderSeries);
$("sliceSlider").addEventListener("input",event=>moveTo(Number(event.target.value)-1));
$("previousButton").addEventListener("click",()=>moveTo(state.index-1));
$("nextButton").addEventListener("click",()=>moveTo(state.index+1));
$("playButton").addEventListener("click",togglePlayback);
$("zoomIn").addEventListener("click",()=>zoom(1.25));
$("zoomOut").addEventListener("click",()=>zoom(.8));
$("fitButton").addEventListener("click",resetTransform);
$("resetButton").addEventListener("click",reset);
$("originalButton").addEventListener("click",()=>{resetAppearance();drawImage();});
$("invertButton").addEventListener("click",()=>{state.invert=!state.invert;$("invertButton").setAttribute("aria-pressed",String(state.invert));drawImage();});
for(const kind of ["brightness","contrast"]) $(kind).addEventListener("input",event=>{
  state[kind]=Number(event.target.value);$(`${kind}Value`).value=state[kind]>0 ? `+${state[kind]}` : state[kind];drawImage();
});
$("autoButton").addEventListener("click",()=>{if(!state.pixels)return;resetAppearance();state.window=pixelRange(state.pixels);drawImage();});
$("retryButton").addEventListener("click",()=>state.study ? showFrame() : window.top.location.assign("./"));
$("helpButton").addEventListener("click",()=>{stopPlayback();$("helpDialog").showModal();});
$("closeHelp").addEventListener("click",()=>$("helpDialog").close());
$("helpDialog").addEventListener("click",event=>{if(event.target===$("helpDialog")){const r=event.target.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)event.target.close();}});
$("fullscreenButton").addEventListener("click",async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await stage.requestFullscreen();}
  catch{setStatus("Fullscreen unavailable in this browser");}
});
document.addEventListener("fullscreenchange",fitCanvas);
$("saveButton").addEventListener("click",()=>{
  if(!state.pixels)return;
  const frame=currentFrame();
  const output=document.createElement("canvas");
  const sy=frame.spacing[0],sx=frame.spacing[1],smallest=Math.min(sy,sx);
  output.width=Math.round(frame.columns*sx/smallest);
  const imageHeight=Math.round(frame.rows*sy/smallest);
  output.height=imageHeight+(state.signalEnabled ? 40 : 0);
  const exportContext=output.getContext("2d");
  exportContext.drawImage(canvas,0,0,output.width,imageHeight);
  if(state.signalEnabled){
    exportContext.fillStyle="#172025";exportContext.fillRect(0,imageHeight,output.width,40);
    exportContext.fillStyle="#c4d9ea";exportContext.font="10px sans-serif";
    exportContext.fillText("EXPERIMENTAL BRIGHTNESS HIGHLIGHT",8,imageHeight+15);
    exportContext.fillStyle="#e0e6e9";exportContext.fillText("Brightest pixels colored. Not a diagnostic finding.",8,imageHeight+30);
  }
  output.toBlob(blob=>{
    if(!blob)return;
    const link=document.createElement("a");link.href=URL.createObjectURL(blob);
    const name=state.series.title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    link.download=`MRI-${name}-series-${state.series.number}-${state.signalEnabled ? "brightness-highlight-" : ""}image-${state.index+1}.png`;
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  },"image/png");
});
stage.addEventListener("wheel",event=>{
  event.preventDefault();
  if(event.ctrlKey){zoom(event.deltaY<0?1.05:1/1.05);return;}
  if(performance.now()-state.wheel<70)return;
  if(Math.abs(event.deltaY)<2)return;
  state.wheel=performance.now();moveTo(state.index+(event.deltaY>0?1:-1));
},{passive:false});
let drag=null;
stage.addEventListener("pointerdown",event=>{
  if(event.button!==0||drag)return;
  stage.focus();
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,px:state.panX,py:state.panY};
  stage.setPointerCapture(event.pointerId);
  if(state.zoom>1)stage.classList.add("dragging");
});
stage.addEventListener("pointermove",event=>{
  if(!drag||event.pointerId!==drag.id||state.zoom<=1)return;
  state.panX=drag.px+event.clientX-drag.x;state.panY=drag.py+event.clientY-drag.y;fitCanvas();
});
function endDrag(event){
  if(!drag||event.pointerId!==drag.id)return;
  if(state.zoom<=1&&Math.abs(event.clientY-drag.y)>35)moveTo(state.index+(event.clientY<drag.y?1:-1));
  drag=null;stage.classList.remove("dragging");
}
stage.addEventListener("pointerup",endDrag);
const cancelDrag=()=>{drag=null;stage.classList.remove("dragging");};
stage.addEventListener("pointercancel",cancelDrag);
stage.addEventListener("lostpointercapture",cancelDrag);
window.addEventListener("blur",cancelDrag);
document.addEventListener("keydown",event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||document.querySelector("dialog[open]")||["INPUT","SELECT","TEXTAREA"].includes(event.target.tagName))return;
  const key=event.key.toLowerCase();
  // A focused button or link keeps its own activation keys; navigation keys still browse images.
  if(["BUTTON","A"].includes(event.target.tagName)&&(key===" "||key==="enter"))return;
  const actions={"arrowright":()=>moveTo(state.index+1),"arrowdown":()=>moveTo(state.index+1),"arrowleft":()=>moveTo(state.index-1),"arrowup":()=>moveTo(state.index-1),"home":()=>moveTo(0),"end":()=>moveTo(state.series?.frames.length-1)," ":togglePlayback,"+":()=>zoom(1.25),"=":()=>zoom(1.25),"-":()=>zoom(.8),"r":reset,"/":()=>$("search").focus(),"[":()=>stepPhase(-1),"]":()=>stepPhase(1),"?":()=>$("helpDialog").showModal()};
  if(actions[key]){event.preventDefault();actions[key]();}
});
new ResizeObserver(fitCanvas).observe(stage);
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopPlayback();});
init();

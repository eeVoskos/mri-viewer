"use strict";

const $ = id => document.getElementById(id);
const state = {study:null, series:null, index:0, filter:"all", zoom:1, panX:0, panY:0,
  brightness:0, contrast:0, invert:false, window:null, pixels:null, playing:false,
  timer:null, request:0, cache:new Map(), pending:new Map(), wheel:0,
  signalEnabled:false, signalPercentile:98, sortedPixels:null};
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
    $("sequenceCount").textContent = state.study.series.length;
    $("studySummary").textContent = `${state.study.imageCount.toLocaleString()} images · ${state.study.series.length} sequences`;
    renderSeries();
    await selectSeries(state.study.defaultSeries);
  } catch (error) {
    $("loading").hidden = true;
    $("imageError").hidden = false;
    $("imageError").querySelector("strong").textContent = "The study could not be opened.";
    $("imageError").querySelector("p").textContent = "Reload the page and choose the study folder again.";
    $("retryButton").textContent = "Reload viewer";
    setStatus("Unable to open study");
  }
}

function renderSeries() {
  if (!state.study) return;
  const term = $("search").value.trim().toLowerCase();
  const list = $("seriesList");
  list.replaceChildren();
  for (const series of state.study.series) {
    const matchesFilter = state.filter === "all" || series.category === state.filter || (state.filter === "T1" && series.category === "Dynamic");
    if (!matchesFilter || !`${series.title} ${series.description} ${series.plane} ${series.category} ${series.number}`.toLowerCase().includes(term)) continue;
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
    const number = document.createElement("span");
    number.className = "series-no";
    number.textContent = `#${series.number}`;
    meta.append(number, `${series.plane} · ${series.frames.length} img`);
    copy.append(title, meta);
    button.append(thumb, copy);
    button.addEventListener("click", () => selectSeries(series.id));
    list.append(button);
  }
  if (!list.children.length) {
    const empty = document.createElement("p");
    empty.className = "empty-list";
    empty.textContent = "No matching sequences. Try another search or choose All.";
    list.append(empty);
  }
}

async function selectSeries(id) {
  stopPlayback();
  state.series = state.study.series.find(series => series.id === id);
  state.index = Math.floor(state.series.frames.length / 2);
  resetAppearance();
  resetTransform();
  // Each sequence starts with an unaltered view; enabling the overlay is explicit.
  state.signalEnabled=false;
  updateSignalUI();
  $("sequenceTitle").textContent = state.series.title;
  $("sequenceTitle").title = state.series.description;
  $("sequenceCategory").textContent = `${state.series.category.toUpperCase()} / SEQUENCE ${state.series.number}`;
  $("sequencePlane").textContent = state.series.plane;
  $("viewChip").textContent = state.series.color ? "COLOR IMAGE" : state.series.plane.toUpperCase();
  $("seriesNumber").textContent = `Series ${state.series.number}`;
  $("sliceSlider").max = state.series.frames.length;
  $("sliceEnd").textContent = `Image ${state.series.frames.length}`;
  for (const id of ["brightness", "contrast", "invertButton", "autoButton", "originalButton"]) $(id).disabled = state.series.color;
  $("appearanceNote").textContent = state.series.color ? "Original colors preserved" : "Adjust for comfortable viewing";
  $("signalDescription").textContent = state.series.color ? "Available for grayscale sequences. Color maps keep their original colors." : "Explore the brightest pixels in each grayscale image.";
  for (const card of $("seriesList").querySelectorAll(".series-card")) {
    const selected = card.dataset.id === id;
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-pressed", String(selected));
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
    if (!response.ok) throw new Error("Image unavailable");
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
    setStatus(`${series.frames.length} images in this sequence · ${state.study.nonImageFiles} non-image report files excluded`);
    for (const nearby of [index+1, index-1]) {
      if (nearby >= 0 && nearby < series.frames.length) fetchFrame(series, nearby).catch(() => {});
    }
  } catch (error) {
    if (ticket !== state.request) return;
    stopPlayback();
    $("loading").hidden = true;
    $("imageError").hidden = false;
    setStatus("Image unavailable · Choose another slice or retry");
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
        // Fixed translucent amber preserves the underlying grayscale detail.
        rgba[j]=value*.52+255*.48;
        rgba[j+1]=value*.52+180*.48;
        rgba[j+2]=value*.52+60*.48;
        highlighted++;
      }
    }
    $("windowInfo").textContent = `W ${Math.round(width)} · L ${Math.round(center)}${state.invert ? " · Inverted" : ""}`;
    if(signal){
      $("signalStats").textContent=signal.max>signal.min ? `${(100*highlighted/pixels.length).toFixed(2)}% of pixels highlighted · Raw intensity ≥ ${Number(signal.threshold.toPrecision(5))} · Recalculated per slice` : "This image has uniform intensity; no pixels highlighted.";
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
  $("signalToggle").textContent=state.signalEnabled ? "Hide overlay" : "Show overlay";
  $("signalSettings").hidden=!state.signalEnabled;
  $("signalBadge").hidden=!state.signalEnabled;
}
$("signalToggle").addEventListener("click",()=>{
  if(!state.pixels||state.series.color)return;
  state.signalEnabled=!state.signalEnabled;updateSignalUI();drawImage();
});
$("signalThreshold").addEventListener("input",event=>{
  state.signalPercentile=Number(event.target.value);
  $("signalThresholdValue").value=String(state.signalPercentile);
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
for(const filter of document.querySelectorAll(".filter")) filter.addEventListener("click",()=>{
  state.filter=filter.dataset.filter;
  for(const button of document.querySelectorAll(".filter")){
    button.classList.toggle("active",button===filter);button.setAttribute("aria-pressed",String(button===filter));
  }
  renderSeries();
});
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
$("retryButton").addEventListener("click",()=>state.study ? showFrame() : location.reload());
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
    exportContext.fillStyle="#efc184";exportContext.font="10px sans-serif";
    exportContext.fillText("EXPERIMENTAL INTENSITY OVERLAY",8,imageHeight+15);
    exportContext.fillStyle="#e0e6e9";exportContext.fillText("Brightness filter only. Not a diagnostic finding.",8,imageHeight+30);
  }
  output.toBlob(blob=>{
    if(!blob)return;
    const link=document.createElement("a");link.href=URL.createObjectURL(blob);
    link.download=`MRI-series-${state.series.number}-${state.series.color ? "color-" : ""}${state.signalEnabled ? "intensity-overlay-" : ""}image-${state.index+1}.png`;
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
  if(event.button!==0)return;
  stage.focus();
  drag={x:event.clientX,y:event.clientY,px:state.panX,py:state.panY};
  stage.setPointerCapture(event.pointerId);
  if(state.zoom>1)stage.classList.add("dragging");
});
stage.addEventListener("pointermove",event=>{
  if(!drag||state.zoom<=1)return;
  state.panX=drag.px+event.clientX-drag.x;state.panY=drag.py+event.clientY-drag.y;fitCanvas();
});
function endDrag(event){
  if(drag&&state.zoom<=1&&Math.abs(event.clientY-drag.y)>35)moveTo(state.index+(event.clientY<drag.y?1:-1));
  drag=null;stage.classList.remove("dragging");
}
stage.addEventListener("pointerup",endDrag);
stage.addEventListener("pointercancel",()=>{drag=null;stage.classList.remove("dragging");});
document.addEventListener("keydown",event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||document.querySelector("dialog[open]")||["INPUT","SELECT","TEXTAREA","BUTTON"].includes(event.target.tagName))return;
  const key=event.key.toLowerCase();
  const actions={"arrowright":()=>moveTo(state.index+1),"arrowdown":()=>moveTo(state.index+1),"arrowleft":()=>moveTo(state.index-1),"arrowup":()=>moveTo(state.index-1),"home":()=>moveTo(0),"end":()=>moveTo(state.series?.frames.length-1)," ":togglePlayback,"+":()=>zoom(1.25),"=":()=>zoom(1.25),"-":()=>zoom(.8),"r":reset,"/":()=>$("search").focus(),"?":()=>$("helpDialog").showModal()};
  if(actions[key]){event.preventDefault();actions[key]();}
});
new ResizeObserver(fitCanvas).observe(stage);
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopPlayback();});
init();

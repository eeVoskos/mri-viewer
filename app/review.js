"use strict";
const el = id => document.getElementById(id);
const review = {study:null, z:52, phase:1, aligned:true, planes:null, links:null, zoom:1, panX:0, panY:0,
  map:"percent", threshold:20, scale:200, floor:1, confirmed:false, regions:[], active:null,
  radius:5, nextRegion:1, imageTicket:0, regionTicket:0, regionAbort:null, loading:false,
  displayed:null, sliceCache:new Map(), slicePending:new Map()};
const regionColors=["#b9e6d3","#e9b97b","#b8b5ed","#86cde2"];
// Image overlays sit on the near-black stage; curves sit on the page, so they use deeper tones in the light theme.
const deepColors={"#b9e6d3":"#1f7a5c","#e9b97b":"#a85d10","#b8b5ed":"#5a50c0","#86cde2":"#1a7390"};
const curveColor=color=>document.documentElement.dataset.theme==="light"?(deepColors[color]||color):color;
const sugNo=id=>String(id).replace(/\D/g,"");
const paneNames=["reference","phase","adc","t2"];
const stages=Array.from(document.querySelectorAll(".review-stage"));
const canvases=Object.fromEntries(paneNames.map(name=>[name,el(`${name}Canvas`)]));
const contexts=Object.fromEntries(paneNames.map(name=>[name,canvases[name].getContext("2d",{alpha:false})]));
const candidateReview={ticket:0,result:null,selected:null,busy:false,dismissed:new Set(),selectionTicket:0,navigationSignature:""};
function plainError(error){const m=String(error?.message||error||"");return error instanceof TypeError||/undefined|null|reading|is not/.test(m)?"the image data could not be read":m;}
function text(id,value){el(id).textContent=value;}
function fmt(value,digits=1){return value===null||value===undefined||!Number.isFinite(value)?"—":Number(value).toFixed(digits);}
function activeRegion(){return review.regions.find(r=>r.id===review.active);}
function elapsed(seconds){const mins=Math.floor(seconds/60);return `${mins}:${String(Math.round(seconds%60)).padStart(2,"0")}`;}
function imageStatus(message,error=false){text("reviewImageStatus",message);el("reviewImageStatus").classList.toggle("error",error);}
function node(tag,content,className){const n=document.createElement(tag);if(content!==undefined)n.textContent=content;if(className)n.className=className;return n;}

async function prepare(retry=false){
  try{
    const response=await fetch(`/api/review${retry?"?retry=1":""}`);
    if(!response.ok)throw new Error((await response.json().catch(()=>({}))).error||"The study engine is unavailable. Reload the page.");
    const result=await response.json();
    text("progressText",result.message);el("progressBar").value=result.percent;
    if(result.state==="ready"){
      review.study=result.study;
      review.z=Math.floor(review.study.reference.shape[0]/2);
      review.floor=review.study.signalFloor;el("signalFloor").value=review.floor;
      el("reviewSlice").max=review.study.reference.shape[0];
      el("preparing").hidden=true;el("reviewWorkspace").hidden=false;
      text("referenceSeries",`#${review.study.phases[0].seriesNumber}`);
      text("adcSeries",`#${review.study.linked.adc.seriesNumber}`);text("t2Series",`#${review.study.linked.t2.seriesNumber}`);
      renderPhases();renderQuality();renderRegions();drawCurve();setDirections();
      await showSlice();startCandidateScan();return;
    }
    if(result.state==="error")throw new Error(result.message);
    setTimeout(()=>prepare(),1500);
  }catch(error){el("preparingTitle").textContent="Analysis couldn’t start";el("progressBar").hidden=true;text("progressText",plainError(error));el("retryReview").hidden=false;}
}

function renderPhases(){
  const strip=el("phaseStrip");strip.replaceChildren();
  for(const phase of review.study.phases){
    const button=node("button",undefined,"phase-choice");button.type="button";
    button.setAttribute("aria-pressed",String(phase.index===review.phase));
    button.setAttribute("aria-label",`${phase.label}, series ${phase.seriesNumber}, ${fmt(phase.elapsedSeconds,1)} seconds from reference`);
    button.append(node("strong",phase.label),node("span",phase.index===0?"0:00":`+${elapsed(phase.elapsedSeconds)}`,"phase-time"),node("span",`Series ${phase.seriesNumber}`));
    button.addEventListener("click",()=>{candidateReview.selectionTicket++;review.phase=phase.index;renderPhases();showSlice();drawCurve();});strip.append(button);
  }
  const shown=review.displayed||review;
  const phase=review.study.phases[shown.phase];
  text("activePhaseTitle",phase.label);text("activePhaseTime",`+${elapsed(phase.elapsedSeconds)} · #${phase.seriesNumber}`);
  text("phaseCorrectionLabel",shown.phase===0?"Reference":shown.aligned?(phase.registration.applied?"Rigid estimate applied":"Estimate rejected") : "Geometry only");
}

function setDirections(){
  const matrix=review.study.reference.direction;
  const direction=vector=>vector.map((v,i)=>({a:Math.abs(v),s:(i===0?["R","L"]:i===1?["A","P"]:["F","H"])[v>=0?1:0]})).sort((a,b)=>b.a-a.a).filter(v=>v.a>.2).map(v=>v.s).join("");
  const right=matrix.map(row=>row[0]),bottom=matrix.map(row=>row[1]);
  const labels={right:direction(right),left:direction(right.map(v=>-v)),bottom:direction(bottom),top:direction(bottom.map(v=>-v))};
  for(const item of document.querySelectorAll("[data-direction]"))item.textContent=labels[item.dataset.direction];
}

function renderQuality(){
  const table=node("table");const head=node("tr");
  for(const title of ["Phase","Translation x / y / z (mm)","Largest corner shift","MI before → after","Status"])head.append(node("th",title));
  const thead=node("thead");thead.append(head);table.append(thead);
  const body=node("tbody");
  for(const phase of review.study.phases){
    const q=phase.registration,row=node("tr");
    const values=[phase.label,q.translationMm.map(v=>fmt(v,2)).join(" / "),`${fmt(q.maxCornerDisplacementMm,2)} mm`,phase.index===0?"—":`${fmt(q.mutualInformationBefore,3)} → ${fmt(q.mutualInformationAfter,3)}`,phase.index===0?"Reference":q.applied?"Applied · review":"Rejected"];
    for(const value of values)row.append(node("td",value));body.append(row);
  }
  table.append(body);el("qualityTable").replaceChildren(table);
  const count=review.study.phases.slice(1).filter(p=>p.registration.applied).length;
  text("qcSummary",`${count}/${review.study.phases.length-1} estimates applied · inspect visually`);
}

function updateSliceControls(){
  el("reviewSlice").value=review.z+1;
  text("reviewSliceValue",`${review.z+1} / ${review.study.reference.shape[0]}`);
  el("reviewPrevious").disabled=review.z===0;el("reviewNext").disabled=review.z===review.study.reference.shape[0]-1;
  const ref=review.study.reference;
  text("slicePosition",`LPS z ${fmt(ref.origin[2]+ref.direction[2][2]*ref.spacing[2]*review.z)} mm`);
  updateCandidateNavigation();
}

async function loadSlice(snapshot){
  const key=`${snapshot.z}/${snapshot.phase}/${snapshot.aligned?1:0}`;
  if(review.sliceCache.has(key))return review.sliceCache.get(key);
  if(review.slicePending.has(key))return review.slicePending.get(key);
  const request=(async()=>{
    const response=await fetch(`/api/review/slice/${snapshot.z}?phase=${snapshot.phase}&aligned=${snapshot.aligned?1:0}`);
    if(!response.ok){const err=await response.json().catch(()=>({error:"Image request failed"}));throw new Error(err.error);}
    const links=JSON.parse(response.headers.get("X-Review-Meta"));
    const raw=await response.arrayBuffer(),ref=review.study.reference,size=ref.shape[1]*ref.shape[2];
    if(raw.byteLength!==size*4*4)throw new Error("Image data dimensions do not match the reference grid");
    const result={links,planes:Object.fromEntries(paneNames.map((name,i)=>[name,new Float32Array(raw,i*size*4,size)]))};
    review.sliceCache.set(key,result);
    while(review.sliceCache.size>16)review.sliceCache.delete(review.sliceCache.keys().next().value);
    return result;
  })();
  review.slicePending.set(key,request);
  try{return await request;}finally{review.slicePending.delete(key);}
}

function updateFrameBadges(){
  for(const stage of stages){
    stage.setAttribute("aria-busy",String(review.loading));
    stage.querySelector(".pane-frame-badge").textContent=review.displayed?`Slice ${review.displayed.z+1}${review.loading?" · updating…":""}`:"Loading…";
  }
}

async function showSlice(){
  if(!review.study)return;
  const ticket=++review.imageTicket,snapshot={z:review.z,phase:review.phase,aligned:review.aligned};
  review.loading=true;
  updateSliceControls();updateFrameBadges();
  imageStatus(review.displayed?`Loading slice ${review.z+1}; displaying slice ${review.displayed.z+1} until all four images are ready.`:"Loading matching images…");
  // Coalesce slider/trackpad bursts. The last complete frame remains visible.
  await new Promise(resolve=>setTimeout(resolve,35));
  if(ticket!==review.imageTicket)return;
  try{
    const result=await loadSlice(snapshot);
    if(ticket!==review.imageTicket)return;
    // Commit one coherent four-pane frame; never clear or fade the current frame.
    review.planes=result.planes;review.links=result.links;review.displayed=snapshot;review.loading=false;
    renderPhases();updateFrameBadges();updateLinks();drawImages();drawCurve();
    imageStatus("All panes share the reference field of view. ADC/T2 use geometry linking only. Click an image to inspect a region.");
    setTimeout(()=>{
      if(ticket!==review.imageTicket||review.slicePending.size>1)return;
      for(const z of [snapshot.z+1,snapshot.z-1])if(z>=0&&z<review.study.reference.shape[0])loadSlice({...snapshot,z}).catch(()=>{});
    },100);
  }catch(error){
    if(ticket!==review.imageTicket)return;
    review.loading=false;updateFrameBadges();
    imageStatus(`Could not load slice ${snapshot.z+1}: ${plainError(error)}. ${review.displayed?`Still displaying slice ${review.displayed.z+1}.`:""} Change slice or reload to retry.`,true);
  }
}

function updateLinks(){
  for(const key of ["adc","t2"]){
    const info=review.links[key],source=review.study.linked[key];
    const stage=stages.find(s=>s.dataset.pane===key),empty=stage.querySelector(".pane-empty");
    empty.hidden=info.covered;
    const inRange=info.sourceSlice>=1&&info.sourceSlice<=source.shape[0];
    empty.textContent=inRange?`Between acquired ${key.toUpperCase()} slices. No tissue sampled across the gap.`:`Outside ${key.toUpperCase()} acquisition coverage.`;
    text(`${key}LinkInfo`,info.covered?`Slice ${info.sourceSlice} · plane offset ${fmt(info.offsetMm)} mm` : inRange?`Slice gap · offset ${fmt(info.offsetMm)} mm`:"Outside acquired volume");
  }
}

function windowFor(name){
  const source=name==="reference"?review.study.reference:name==="phase"?review.study.phases[review.displayed.phase]:review.study.linked[name];
  if(source.width>=1)return {center:source.center,width:source.width};
  const finite=Array.from(review.planes[name]).filter(Number.isFinite).sort((a,b)=>a-b);
  const low=finite[Math.floor(finite.length*.01)]??0,high=finite[Math.floor(finite.length*.99)]??1;
  return {center:(low+high)/2,width:Math.max(1,high-low)};
}

function drawImages(){
  if(!review.planes)return;
  const {shape}=review.study.reference,rows=shape[1],cols=shape[2];
  const reference=review.planes.reference;
  for(const name of paneNames){
    const c=canvases[name],ctx=contexts[name],pixels=review.planes[name];
    if(c.width!==cols)c.width=cols;
    if(c.height!==rows)c.height=rows;
    const image=ctx.createImageData(cols,rows),out=image.data;
    const w=windowFor(name),baseWindow=windowFor("reference");
    for(let i=0,j=0;i<pixels.length;i++,j+=4){
      const p=pixels[i];
      let value=Number.isFinite(p)?Math.max(0,Math.min(255,((p-w.center)/Math.max(w.width-1,1)+.5)*255)):10;
      out[j]=out[j+1]=out[j+2]=value;out[j+3]=255;
      if(name!=="phase")continue;
      const base=reference[i],valid=Number.isFinite(base)&&Number.isFinite(p)&&base>=review.floor;
      if(review.map==="checker"){
        if((Math.floor((i%cols)/24)+Math.floor(Math.floor(i/cols)/24))%2===0){
          value=Number.isFinite(base)?Math.max(0,Math.min(255,((base-baseWindow.center)/Math.max(baseWindow.width-1,1)+.5)*255)):10;
          out[j]=out[j+1]=out[j+2]=value;
        }
      }else if(valid&&(review.map==="percent"||review.map==="subtraction")){
        const percent=100*(p-base)/base;
        const change=review.map==="percent"?percent:p-base;
        const scale=review.map==="percent"?review.scale:Math.max(1,review.study.reference.width);
        if(Math.abs(percent)>=review.threshold){
          const alpha=Math.min(.8,Math.abs(change)/scale*.75);
          const color=change>=0?[250,185,80]:[80,190,220];
          for(let channel=0;channel<3;channel++)out[j+channel]=value*(1-alpha)+color[channel]*alpha;
        }
      }
    }
    ctx.putImageData(image,0,0);
  }
  fitImages();drawRegionMarks();drawCandidateBounds();updateMapLabels();
  const w=windowFor("reference");text("referenceWindow",`W ${fmt(w.width,0)} · L ${fmt(w.center,0)}`);
}

function updateMapLabels(){
  const labels={percent:review.confirmed?"Enhancement vs verified pre-contrast reference":"Signal change vs unconfirmed reference",subtraction:"Selected signal − reference signal",checker:"Checkerboard · reference / selected phase",none:"Selected phase · grayscale signal"};
  text("phaseImageLabel",labels[review.map]);
  el("mapLegend").hidden=!(["percent","subtraction"].includes(review.map));
  const bound=review.map==="subtraction"?fmt(review.study.reference.width,0):review.scale;
  const unit=review.map==="subtraction"?" AU":"%";
  text("legendLow",`−${bound}${unit}`);text("legendHigh",`+${bound}${unit}`);
  text("mapScaleValue",review.map==="subtraction"?`${bound} AU`:`${review.scale}%`);
  el("mapSettings").hidden=review.map==="none"||review.map==="checker";
  el("mapScale").disabled=review.map==="subtraction";
}

function fitImages(){
  if(!review.study)return;
  const ref=review.study.reference,physicalWidth=ref.shape[2]*ref.spacing[0],physicalHeight=ref.shape[1]*ref.spacing[1];
  for(const stage of stages){
    const factor=Math.min(Math.max(1,stage.clientWidth-36)/physicalWidth,Math.max(1,stage.clientHeight-36)/physicalHeight);
    const c=canvases[stage.dataset.pane];c.style.width=`${physicalWidth*factor}px`;c.style.height=`${physicalHeight*factor}px`;
    c.style.transform=`translate(${review.panX}px,${review.panY}px) scale(${review.zoom})`;
  }
  text("reviewZoomValue",`${Math.round(review.zoom*100)}%`);
}

function drawRegionMarks(){
  if(!review.study)return;
  const spacing=review.study.reference.spacing;
  for(const name of paneNames){
    const ctx=contexts[name],c=canvases[name];
    const ratio=Math.max(.25,parseFloat(c.style.width)/c.width*review.zoom);
    for(const region of review.regions.filter(r=>r.z===review.displayed?.z)){
      ctx.save();ctx.strokeStyle=region.color;ctx.fillStyle=region.color;
      ctx.lineWidth=(region.id===review.active?1.8:1.1)/ratio;
      ctx.setLineDash(region.id===review.active?[]:[4/ratio,3/ratio]);
      ctx.beginPath();ctx.ellipse(region.x,region.y,region.radius/spacing[0],region.radius/spacing[1],0,0,Math.PI*2);ctx.stroke();
      ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(region.x-3/ratio,region.y);ctx.lineTo(region.x+3/ratio,region.y);ctx.moveTo(region.x,region.y-3/ratio);ctx.lineTo(region.x,region.y+3/ratio);ctx.stroke();
      ctx.font=`${9/ratio}px sans-serif`;ctx.fillText(region.label,region.x+region.radius/spacing[0]+4/ratio,region.y-3/ratio);ctx.restore();
    }
  }
}

function renderRegions(){
  const tabs=el("regionTabs");tabs.replaceChildren();
  for(const region of review.regions){
    const button=node("button",`${region.label}${region.candidateId?` · suggestion ${sugNo(region.candidateId)}`:""} · slice ${region.z+1}`,"region-tab");button.type="button";
    button.setAttribute("aria-pressed",String(review.active===region.id));
    button.addEventListener("click",()=>{
      candidateReview.selectionTicket++;
      review.active=region.id;review.radius=region.radius;el("regionRadius").value=region.radius;
      text("regionRadiusValue",`${fmt(region.radius)} mm`);
      if(review.z!==region.z){review.z=region.z;showSlice();}else drawImages();
      renderRegions();drawCurve();renderStats();
    });tabs.append(button);
  }
  const active=activeRegion();
  if(active){review.radius=active.radius;el("regionRadius").value=active.radius;text("regionRadiusValue",`${fmt(active.radius)} mm`);}
  text("regionPrompt",active?`${active.label}${active.candidateId?` · suggestion ${sugNo(active.candidateId)}${active.candidateEdited?" (edited)":""}`:""}: a 2D circle on reference slice ${active.z+1}. Click an image to move it, or choose New region.` : review.regions.length?"Click an image to place a new region. Existing regions keep their original slices.":"Click an image to place your first region. Regions remain on their original slice.");
  el("newRegion").disabled=review.regions.length>=4;
  el("clearRegion").disabled=!active;
  el("exportRegion").disabled=!review.regions.some(r=>r.data)||review.regions.some(r=>r.pending);
}

async function fetchRegions(){
  const ticket=++review.regionTicket;
  if(review.regionAbort)review.regionAbort.abort();
  review.regionAbort=new AbortController();
  const signal=review.regionAbort.signal;
  const snapshots=review.regions.map(r=>({...r}));
  for(const region of review.regions){region.pending=true;region.data=null;region.error=null;}
  text("regionStatus",review.regions.length?"Measuring the same valid pixels across all phases…":"");
  renderRegions();drawCurve();renderStats();
  const results=await Promise.all(snapshots.map(async region=>{
    try{
      const query=new URLSearchParams({z:region.z,x:region.x,y:region.y,radius:region.radius,aligned:review.aligned?1:0,floor:review.floor});
      const response=await fetch(`/api/review/roi?${query}`,{signal});
      const data=await response.json();if(!response.ok)throw new Error(data.error||"Region request failed");
      return {id:region.id,data};
    }catch(error){return {id:region.id,error:error.message};}
  }));
  if(ticket!==review.regionTicket)return;
  for(const result of results){
    const region=review.regions.find(r=>r.id===result.id);if(!region)continue;
    region.pending=false;region.data=result.data||null;region.error=result.error||null;
  }
  text("regionStatus",results.some(r=>r.error)?"A region could not be measured. Move the region or change its radius to retry.":review.regions.length?"Curves use common valid pixels in every phase. Pixel SD describes variation within the region.":"");
  renderRegions();drawCurve();renderStats();
}

function svgNode(tag,attrs,content){const n=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v]of Object.entries(attrs||{}))n.setAttribute(k,String(v));if(content!==undefined)n.textContent=content;return n;}
function drawCurve(){
  const svg=el("regionCurve");svg.replaceChildren();
  const rows=review.regions.filter(r=>r.data&&r.data.count>0);
  const percent=el("curveMode").value==="percent";
  const values=rows.flatMap(r=>(percent?r.data.relativePercent:r.data.means).filter(Number.isFinite));
  el("curveEmpty").hidden=values.length>0;
  if(!values.length){text("curveEmpty",review.regions.some(r=>r.pending)?"Calculating region curves…":review.regions.length?"No valid region pixels meet the current signal and coverage requirements.":"Place a region to compare its signal across phases.");return;}
  const plot={x:44,y:21,w:262,h:139};
  let min=Math.min(0,...values),max=Math.max(0,...values);
  if(max-min<1){max+=.5;min-=.5;}
  const padding=(max-min)*.12;min-=padding;max+=padding;
  const tmax=Math.max(...review.study.phases.map(p=>p.elapsedSeconds));
  const X=t=>plot.x+t/tmax*plot.w,Y=v=>plot.y+(max-v)/(max-min)*plot.h;
  for(let i=0;i<5;i++){
    const value=min+(max-min)*i/4,y=Y(value);
    svg.append(svgNode("line",{x1:plot.x,x2:plot.x+plot.w,y1:y,y2:y,class:"chart-grid"}),svgNode("text",{x:plot.x-6,y:y+3,"text-anchor":"end",class:"chart-axis"},fmt(value,Math.abs(value)<10?1:0)));
  }
  for(const phase of review.study.phases){
    const x=X(phase.elapsedSeconds);
    svg.append(svgNode("text",{x,y:plot.y+plot.h+16,"text-anchor":"middle",class:"chart-axis"},Math.round(phase.elapsedSeconds)));
  }
  svg.append(svgNode("text",{x:plot.x,y:10,class:"chart-axis-label"},percent?(review.confirmed?"Enhancement (%)":"Signal change (%)"):"Mean signal (AU)"),svgNode("text",{x:plot.x+plot.w/2,y:194,"text-anchor":"middle",class:"chart-axis-label"},"Seconds from reference acquisition"));
  for(const region of rows){
    const ys=percent?region.data.relativePercent:region.data.means;
    const points=ys.map((v,i)=>[X(region.data.elapsedSeconds[i]),Y(v)]);
    svg.append(svgNode("polyline",{points:points.map(p=>p.join(",")).join(" "),stroke:curveColor(region.color),class:"chart-line",opacity:review.active===region.id?1:.6}));
    for(let i=0;i<points.length;i++){
      const point=svgNode("circle",{cx:points[i][0],cy:points[i][1],r:i===review.phase?4.5:3.5,fill:curveColor(region.color),class:`chart-point${i===review.phase?" active":""}`});
      point.append(svgNode("title",{},`${region.label}, phase ${i+1}: ${fmt(ys[i])}${percent?"%":" AU"}`));svg.append(point);
    }
  }
}

function renderStats(){
  const target=el("regionStats"),tableTarget=el("measurementTable");target.replaceChildren();tableTarget.replaceChildren();
  const region=activeRegion();if(!region)return;
  const data=region.data;
  if(!data){target.append(node("p",region.error||"Measuring this region…","field-note"));return;}
  const add=(label,value)=>{const row=node("div",undefined,"stats-pair");row.append(node("span",label),node("span",value));target.append(row);};
  if(region.candidateId)add("Region origin",`Suggestion ${sugNo(region.candidateId)}${region.candidateEdited?" · edited":""}`);
  add("Region / reference slice",`${region.label} / ${region.z+1}`);
  add("Radius",`${fmt(region.radius)} mm`);
  add("Retained / drawn pixels",`${data.count} / ${data.drawnCount}`);
  add("Retained area",`${fmt(data.areaMm2)} mm²`);
  add("Centre LPS (mm)",data.worldLpsMm.map(v=>fmt(v)).join(", "));
  add("ADC mean · stored units",`${fmt(data.linked.adc.mean)} (${data.linked.adc.count} px)`);
  add("T2 mean · arbitrary units",`${fmt(data.linked.t2.mean)} (${data.linked.t2.count} px)`);
  if(data.count===0)target.append(node("p","No common valid pixels meet the reference-signal floor. Try moving the region or review the signal gate.","stats-note"));
  for(const key of ["adc","t2"]){if(!data.linked[key].count)target.append(node("p",`${key.toUpperCase()}: no usable samples in this region. Check slice coverage and source image.`,"stats-note"));}
  const ref=review.study.reference;
  if(region.x-region.radius/ref.spacing[0]<0||region.x+region.radius/ref.spacing[0]>ref.shape[2]-1||region.y-region.radius/ref.spacing[1]<0||region.y+region.radius/ref.spacing[1]>ref.shape[1]-1)target.append(node("p","The circular region extends beyond the image boundary; only the in-image part is measured.","stats-note"));
  const table=node("table"),thead=node("thead"),head=node("tr");
  for(const title of ["Phase","Mean AU","Pixel SD",review.confirmed?"Enhancement %":"Change %"])head.append(node("th",title));thead.append(head);table.append(thead);
  const tbody=node("tbody");
  for(let i=0;i<data.means.length;i++){
    const row=node("tr");for(const value of [`P${i+1}`,fmt(data.means[i]),fmt(data.stds[i]),fmt(data.relativePercent[i])])row.append(node("td",value));tbody.append(row);
  }
  table.append(tbody);tableTarget.append(table);
}

function moveSlice(z){if(!review.study)return;const next=Math.max(0,Math.min(review.study.reference.shape[0]-1,z));if(next===review.z)return;candidateReview.selectionTicket++;review.z=next;showSlice();}
function zoom(factor){review.zoom=Math.max(.5,Math.min(5,review.zoom*factor));fitImages();drawImages();}
function setRegionAt(x,y,radius,origin=null){
  if(!origin)candidateReview.selectionTicket++;
  review.regionTicket++;if(review.regionAbort)review.regionAbort.abort();
  let region=activeRegion();
  if(!region){
    if(review.regions.length>=4)return null;
    const index=review.nextRegion++;
    region={id:index,label:`R${index}`,color:regionColors[(index-1)%regionColors.length]};review.regions.push(region);review.active=region.id;
  }
  if(origin){region.candidateId=origin.id;region.candidateScreenId=origin.screenId;region.candidateEdited=false;}
  else if(region.candidateId)region.candidateEdited=true;
  Object.assign(region,{x,y,z:review.z,radius,data:null});review.radius=radius;
  el("regionRadius").value=radius;text("regionRadiusValue",`${fmt(radius)} mm`);
  renderRegions();drawImages();drawCurve();renderStats();return region;
}

let gesture=null,wheelTime=0;
function imagePoint(stage,event){
  const c=canvases[stage.dataset.pane],rect=c.getBoundingClientRect();
  return {x:(event.clientX-rect.left)/rect.width*c.width,y:(event.clientY-rect.top)/rect.height*c.height};
}
for(const stage of stages){
  stage.addEventListener("pointerdown",event=>{
    if(event.button!==0||review.loading||!review.planes||review.displayed.z!==review.z||review.displayed.phase!==review.phase||review.displayed.aligned!==review.aligned)return;
    const point=imagePoint(stage,event),ref=review.study.reference;
    if(point.x<0||point.y<0||point.x>=ref.shape[2]||point.y>=ref.shape[1])return;
    stage.focus();stage.setPointerCapture(event.pointerId);
    gesture={stage,start:point,clientX:event.clientX,clientY:event.clientY,panX:review.panX,panY:review.panY,pan:event.shiftKey,moved:false};
    if(gesture.pan){stage.classList.add("panning");return;}
    if(!setRegionAt(point.x,point.y,review.radius))gesture=null;
  });
  stage.addEventListener("pointermove",event=>{
    if(!gesture||gesture.stage!==stage)return;
    if(gesture.pan){review.panX=gesture.panX+event.clientX-gesture.clientX;review.panY=gesture.panY+event.clientY-gesture.clientY;fitImages();return;}
    const point=imagePoint(stage,event),spacing=review.study.reference.spacing;
    const radius=Math.hypot((point.x-gesture.start.x)*spacing[0],(point.y-gesture.start.y)*spacing[1]);
    if(Math.hypot(event.clientX-gesture.clientX,event.clientY-gesture.clientY)>4){gesture.moved=true;setRegionAt(gesture.start.x,gesture.start.y,Math.max(1,Math.min(30,Math.round(radius*2)/2)));}
  });
  stage.addEventListener("pointerup",()=>{if(!gesture)return;const wasPan=gesture.pan;gesture=null;stage.classList.remove("panning");if(!wasPan)fetchRegions();});
  stage.addEventListener("pointercancel",()=>{if(gesture&&!gesture.pan)fetchRegions();gesture=null;stage.classList.remove("panning");});
  stage.addEventListener("wheel",event=>{
    event.preventDefault();if(event.ctrlKey){zoom(event.deltaY<0?1.05:1/1.05);return;}
    if(performance.now()-wheelTime<90||Math.abs(event.deltaY)<2)return;
    wheelTime=performance.now();moveSlice(review.z+(event.deltaY>0?1:-1));
  },{passive:false});
}

el("mapMode").addEventListener("change",event=>{review.map=event.target.value;drawImages();});
el("changeThreshold").addEventListener("input",event=>{review.threshold=Number(event.target.value);text("changeThresholdValue",`${review.threshold}%`);drawImages();});
el("mapScale").addEventListener("input",event=>{review.scale=Number(event.target.value);text("mapScaleValue",`${review.scale}%`);drawImages();});
el("signalFloor").addEventListener("change",event=>{
  const value=Number(event.target.value);
  if(!Number.isFinite(value)||value<=0||value>1e6){event.target.value=review.floor;return;}
  review.floor=value;drawImages();fetchRegions();invalidateCandidates();
});
el("motionCorrection").addEventListener("change",event=>{review.aligned=event.target.checked;renderPhases();showSlice();fetchRegions();invalidateCandidates();});
el("baselineConfirmed").addEventListener("change",event=>{
  review.confirmed=event.target.checked;
  text("referenceStatus",review.confirmed?"Pre-contrast reference confirmed by you.":"Phase 1 is an unconfirmed reference.");
  el("curveMode").options[0].textContent=review.confirmed?"Enhancement %":"Signal change %";
  drawImages();drawCurve();renderStats();
});
el("regionRadius").addEventListener("input",event=>{review.radius=Number(event.target.value);text("regionRadiusValue",`${fmt(review.radius)} mm`);const region=activeRegion();if(region){review.regionTicket++;if(review.regionAbort)review.regionAbort.abort();region.radius=review.radius;region.data=null;if(region.candidateId)region.candidateEdited=true;drawImages();drawCurve();renderStats();renderRegions();}});
el("regionRadius").addEventListener("change",()=>{if(activeRegion())fetchRegions();});
el("newRegion").addEventListener("click",()=>{candidateReview.selectionTicket++;review.active=null;renderRegions();renderStats();drawImages();drawCurve();});
el("clearRegion").addEventListener("click",()=>{candidateReview.selectionTicket++;review.regions=review.regions.filter(r=>r.id!==review.active);review.active=review.regions.at(-1)?.id||null;renderRegions();drawImages();fetchRegions();});
el("curveMode").addEventListener("change",drawCurve);
el("reviewSlice").addEventListener("input",event=>moveSlice(Number(event.target.value)-1));
el("reviewPrevious").addEventListener("click",()=>moveSlice(review.z-1));
el("reviewNext").addEventListener("click",()=>moveSlice(review.z+1));
el("reviewZoomIn").addEventListener("click",()=>zoom(1.25));el("reviewZoomOut").addEventListener("click",()=>zoom(.8));
el("reviewFit").addEventListener("click",()=>{review.zoom=1;review.panX=review.panY=0;drawImages();});
el("methodsButton").addEventListener("click",()=>el("methodsDialog").showModal());
el("closeMethods").addEventListener("click",()=>el("methodsDialog").close());
el("retryReview").addEventListener("click",()=>{el("retryReview").hidden=true;prepare(true);});
el("exportRegion").addEventListener("click",()=>{
  const regions=review.regions.filter(r=>r.data&&!r.pending).map(r=>({label:r.label,z:r.z,x:r.x,y:r.y,radius:r.radius,candidateId:r.candidateId,candidateScreenId:r.candidateScreenId,candidateEdited:r.candidateEdited}));
  if(!regions.length)return;
  const query=new URLSearchParams({regions:JSON.stringify(regions),aligned:review.aligned?1:0,floor:review.floor,confirmed:review.confirmed?1:0});
  apiObjectUrl(`/api/review/export?${query}`).then(href=>{
    const link=node("a");link.href=href;link.download="MRI-experimental-region-measurements.csv";
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),1000);
  },error=>text("regionStatus",`Export failed: ${error.message}`));
});

function candidateSettings(){
  return {rise:Number(el("candidateRise").value),adc:Number(el("candidateAdc").value),anterior:Number(el("candidateAnterior").value),floor:review.floor,aligned:review.aligned?1:0};
}
function invalidateCandidates(){
  candidateReview.ticket++;candidateReview.selectionTicket++;candidateReview.result=null;candidateReview.selected=null;candidateReview.busy=false;candidateReview.dismissed.clear();
  text("candidateStatus","Criteria or alignment changed. Rescan to generate matching suggestions.");
  el("scanCandidates").disabled=false;el("scanCandidates").textContent="Rescan suggestions";
  el("candidateOutline").checked=false;el("candidateOutline").disabled=true;
  renderCandidates();drawImages();
}
async function startCandidateScan(){
  if(!review.study)return;
  const settings=candidateSettings();
  if(!Number.isFinite(settings.rise)||settings.rise<20||settings.rise>200||!Number.isFinite(settings.adc)||settings.adc<10||settings.adc>50){
    text("candidateStatus","Use a signal-rise threshold between 20–200% and an ADC percentile between 10–50.");return;
  }
  const ticket=++candidateReview.ticket;candidateReview.selectionTicket++;
  candidateReview.busy=true;candidateReview.result=null;candidateReview.selected=null;candidateReview.dismissed.clear();
  el("candidateOutline").disabled=true;el("candidateOutline").checked=false;
  el("scanCandidates").disabled=true;el("scanCandidates").textContent="Screening…";
  renderCandidates();drawImages();
  const query=new URLSearchParams({...settings,retry:1});
  try{
    while(ticket===candidateReview.ticket){
      const response=await fetch(`/api/review/candidates?${query}`);
      const status=await response.json();
      if(!response.ok)throw new Error(status.error||"Local candidate screen unavailable");
      if(ticket!==candidateReview.ticket)return;
      text("candidateStatus",status.state==="preparing"?`${status.message} (${status.percent}%)`:status.message);
      if(status.state==="error")throw new Error(status.message);
      if(status.state==="ready"){
        candidateReview.result=status.result;candidateReview.busy=false;
        el("scanCandidates").disabled=false;el("scanCandidates").textContent="Rescan suggestions";
        const r=status.result,s=r.settings;
        text("candidateThresholdInfo",`ADC ≤ ${fmt(r.adcCutoffStored)} stored units (${s.adcStudyPercentile}th percentile among positive ADC samples in the signal-change search regions). Effective reference floor ${fmt(s.effectiveReferenceFloor)} AU; minimum absolute rise ${fmt(s.minimumAbsoluteRise)} AU. ADC units are unverified. Percentile ties can include additional pixels.`);
        renderCandidates();return;
      }
      await new Promise(resolve=>setTimeout(resolve,800));
    }
  }catch(error){
    if(ticket!==candidateReview.ticket)return;
    candidateReview.busy=false;el("scanCandidates").disabled=false;el("scanCandidates").textContent="Retry suggestions";
    text("candidateStatus",`Suggestions unavailable: ${plainError(error)}`);
  }
}
function renderCandidates(){
  updateCandidateNavigation();
  const list=el("candidateList");list.replaceChildren();
  const result=candidateReview.result;
  el("restoreCandidates").hidden=!candidateReview.dismissed.size;
  if(!result)return;
  for(const c of result.candidates.filter(c=>!candidateReview.dismissed.has(c.id))){
    const card=node("div",undefined,`candidate-card${candidateReview.selected===c.id?" selected":""}`);
    const title=node("div",undefined,"candidate-card-title");
    title.append(node("strong",`Suggestion ${c.id.replace(/\D/g,"")}`),node("span",`Slice ${c.z+1}`));
    card.append(title,node("p",`${c.latePattern} · initial rise ${fmt(c.initialRisePercent,0)}%`,"candidate-facts"));
    const more=node("details",undefined,"candidate-more");
    more.append(node("summary","Details"),node("p",`Late vs initial peak ${fmt(c.lateVsInitialPeakPercent,0)}%. ADC median ${fmt(c.adcMedianStored,0)} stored units; ${fmt(c.adcLowFraction*100,0)}% of covered pixels meet the relative ADC cutoff.`,"candidate-facts"),
      node("p",`${fmt(c.adcCoverageFraction*100,0)}% ADC coverage · ${c.distinctAdcSliceCount} acquired ADC slices · connected signal ${fmt(c.volumeMm3,0)} mm³.`,"candidate-facts"));
    if(c.volumeMm3>10000)more.append(node("p","Broad signal cluster; background enhancement may dominate.","candidate-facts"));
    const actions=node("div",undefined,"candidate-actions");
    const open=node("button","Review","text-button");open.type="button";open.setAttribute("aria-label",`Review suggestion ${c.id.replace(/\D/g,"")}`);open.addEventListener("click",()=>reviewCandidate(c.id));
    const dismiss=node("button","Dismiss","subtle-button");dismiss.type="button";dismiss.setAttribute("aria-label",`Dismiss suggestion ${c.id.replace(/\D/g,"")}`);
    dismiss.addEventListener("click",()=>{candidateReview.dismissed.add(c.id);if(candidateReview.selected===c.id){candidateReview.selected=null;el("candidateOutline").checked=false;el("candidateOutline").disabled=true;}renderCandidates();drawImages();});
    actions.append(open,dismiss);card.append(actions,more);list.append(card);
  }
  if(!result.candidates.length)list.append(node("p","No regions met these engineering criteria. This does not establish that the examination is normal.","field-note"));
  else if(candidateReview.dismissed.size===result.candidates.length)list.append(node("p","All suggestions are hidden. Restore hidden suggestions or rescan to see them again.","field-note"));
}
async function reviewCandidate(id,{scroll=true}={}){
  const result=candidateReview.result,c=result?.candidates.find(c=>c.id===id);if(!c)return;
  const selection=++candidateReview.selectionTicket;
  candidateReview.selected=id;el("candidateOutline").checked=true;el("candidateOutline").disabled=false;
  review.z=c.z;review.phase=c.initialPeakPhase;renderPhases();renderCandidates();
  await showSlice();
  if(selection!==candidateReview.selectionTicket||candidateReview.result!==result||review.loading||review.z!==c.z||review.displayed?.z!==c.z||review.displayed.phase!==c.initialPeakPhase)return;
  const existing=review.regions.find(r=>r.candidateId===id&&r.candidateScreenId===result.screenId&&r.z===c.z);
  if(existing){review.active=existing.id;renderRegions();renderStats();drawCurve();drawImages();}
  else if(review.regions.length<4){review.active=null;setRegionAt(c.x,c.y,c.radiusMm,{id:c.id,screenId:result.screenId});fetchRegions();}
  else{text("candidateStatus",`Showing suggestion ${sugNo(id)}. Four regions are already in use; remove one to add its circular measurements.`);drawImages();}
  if(scroll)stages[0].scrollIntoView({block:"center",behavior:"smooth"});
}

function visibleCandidatesInSliceOrder(){
  return (candidateReview.result?.candidates||[]).filter(c=>!candidateReview.dismissed.has(c.id))
    .slice().sort((a,b)=>a.z-b.z||Number(a.id.slice(1))-Number(b.id.slice(1)));
}

function candidateNeighbors(candidates,z,selectedId){
  const index=candidates.findIndex(c=>c.id===selectedId&&c.z===z);
  if(index!==-1)return {previous:candidates[index-1]?.id||null,next:candidates[index+1]?.id||null,index};
  let previous=null,next=null;
  for(const c of candidates){if(c.z<=z)previous=c.id;if(next===null&&c.z>=z)next=c.id;}
  return {previous,next,index:-1};
}

function updateCandidateNavigation(){
  const ordered=visibleCandidatesInSliceOrder();
  const targets=candidateNeighbors(ordered,review.z,candidateReview.selected);
  el("previousCandidate").disabled=!targets.previous;
  el("nextCandidate").disabled=!targets.next;
  const summary=candidateReview.busy?"Suggestions · screening…":
    targets.index>=0?`Suggestion ${String(candidateReview.selected).replace(/\D/g,"")} · ${targets.index+1}/${ordered.length} in slice order`:
    ordered.length?`${ordered.length} suggestions · slice order`:
    candidateReview.result?"No visible suggestions":"Suggestions · awaiting screen";
  text("candidateNavSummary",summary);
  const rail=el("sliceCandidateMarkers");
  const signature=`${candidateReview.result?.screenId||""}:${review.study?.reference.shape[0]||0}:${ordered.map(c=>`${c.id}@${c.z}`).join("|")}`;
  if(signature!==candidateReview.navigationSignature){
    candidateReview.navigationSignature=signature;rail.replaceChildren();
    const groups=new Map();
    for(const c of ordered){if(!groups.has(c.z))groups.set(c.z,[]);groups.get(c.z).push(c);}
    const positions=Array.from(groups.keys());
    for(const [index,[z,group]] of Array.from(groups.entries()).entries()){
      const marker=node("button",group.length>1?String(group.length):"","slice-candidate-marker");marker.type="button";
      marker.dataset.slice=String(z);
      marker.style.left=`${100*z/Math.max(1,review.study.reference.shape[0]-1)}%`;
      // Narrow crowded hit areas so a nearby slice cannot intercept a marker click.
      const gap=Math.min(index?z-positions[index-1]:Infinity,index<positions.length-1?positions[index+1]-z:Infinity);
      marker.style.width=Number.isFinite(gap)?`min(24px, ${100*gap/Math.max(1,review.study.reference.shape[0]-1)}%)`:"24px";
      const description=`Suggestion ${group.map(c=>sugNo(c.id)).join(", ")} · slice ${z+1}${group.length>1?`. ${group.length} candidates; click again to cycle.`:""}`;
      marker.title=description;marker.setAttribute("aria-label",description);
      marker.addEventListener("click",()=>{
        const currentGroup=visibleCandidatesInSliceOrder().filter(c=>c.z===z);
        if(!currentGroup.length)return;
        const current=currentGroup.findIndex(c=>c.id===candidateReview.selected&&review.z===z);
        reviewCandidate(currentGroup[(current+1)%currentGroup.length].id,{scroll:false});
      });
      rail.append(marker);
    }
  }
  for(const marker of rail.querySelectorAll(".slice-candidate-marker")){
    const z=Number(marker.dataset.slice),selected=ordered.some(c=>c.z===z&&c.id===candidateReview.selected);
    marker.classList.toggle("selected",selected);
    marker.classList.toggle("current-slice",z===review.z);
    marker.setAttribute("aria-pressed",String(selected));
  }
}

function jumpCandidate(direction){
  const targets=candidateNeighbors(visibleCandidatesInSliceOrder(),review.z,candidateReview.selected);
  const target=direction<0?targets.previous:targets.next;
  if(target)reviewCandidate(target,{scroll:false});
}
el("previousCandidate").addEventListener("click",()=>jumpCandidate(-1));
el("nextCandidate").addEventListener("click",()=>jumpCandidate(1));
function drawCandidateBounds(){
  if(!review.displayed||!candidateReview.result||!el("candidateOutline").checked)return;
  const c=candidateReview.result.candidates.find(c=>c.id===candidateReview.selected);
  const bounds=c?.bounds?.find(b=>b.z===review.displayed.z);if(!bounds)return;
  for(const name of paneNames){
    const ctx=contexts[name],canvas=canvases[name];
    const ratio=Math.max(.25,parseFloat(canvas.style.width)/canvas.width*review.zoom);
    ctx.save();ctx.strokeStyle="#a8dbce";ctx.fillStyle="#a8dbce";ctx.lineWidth=1.5/ratio;ctx.setLineDash([5/ratio,4/ratio]);
    ctx.strokeRect(bounds.x0-1,bounds.y0-1,bounds.x1-bounds.x0+3,bounds.y1-bounds.y0+3);
    ctx.font=`${12/ratio}px sans-serif`;ctx.setLineDash([]);
    const label=`Suggestion ${sugNo(c.id)} · experimental`,size=12/ratio,width=ctx.measureText(label).width;
    const lx=Math.max(2/ratio,Math.min(bounds.x0,canvas.width-width-4/ratio)),ly=Math.max(size+2/ratio,bounds.y0-6/ratio);
    ctx.fillStyle="rgba(5,8,9,.82)";ctx.fillRect(lx-3/ratio,ly-size,width+6/ratio,size+4/ratio);
    ctx.fillStyle="#a8dbce";ctx.fillText(label,lx,ly);ctx.restore();
  }
}
el("scanCandidates").addEventListener("click",startCandidateScan);
for(const id of ["candidateRise","candidateAdc","candidateAnterior"])el(id).addEventListener("change",invalidateCandidates);
el("candidateOutline").addEventListener("change",drawImages);
el("restoreCandidates").addEventListener("click",()=>{candidateReview.dismissed.clear();renderCandidates();});
document.addEventListener("keydown",event=>{
  if(!review.study||event.metaKey||event.ctrlKey||event.altKey||document.querySelector("dialog[open]")||["INPUT","SELECT","TEXTAREA","BUTTON"].includes(event.target.tagName))return;
  const actions={ArrowRight:()=>moveSlice(review.z+1),ArrowDown:()=>moveSlice(review.z+1),ArrowLeft:()=>moveSlice(review.z-1),ArrowUp:()=>moveSlice(review.z-1),Home:()=>moveSlice(0),End:()=>moveSlice(review.study.reference.shape[0]-1),"+":()=>zoom(1.25),"-":()=>zoom(.8)};
  if(actions[event.key]){event.preventDefault();actions[event.key]();}
});
for(const stage of stages){
  stage.append(node("span","Loading…","pane-frame-badge"));
  let lastWidth=0,lastHeight=0;
  new ResizeObserver(entries=>{
    const {width,height}=entries[0].contentRect;
    if(Math.abs(width-lastWidth)<.5&&Math.abs(height-lastHeight)<.5)return;
    lastWidth=width;lastHeight=height;
    if(review.planes)requestAnimationFrame(drawImages);
  }).observe(stage);
}
if(typeof MutationObserver!=="undefined")new MutationObserver(()=>{if(review.study)drawCurve();}).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
prepare();

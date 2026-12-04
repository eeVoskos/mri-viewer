import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the production navigation functions with controlled out-of-order I/O.
// Rendering is stubbed here; card sizing and image opacity are checked in-browser.
function harness(){
  class Element{
    constructor(){this.style={};this.children=[];this.attrs={};this.dataset={};this.classList={add(){},remove(){},toggle(){}};this.value='';}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    setAttribute(k,v){this.attrs[k]=v;}
    addEventListener(){}
    querySelector(){return this.children.find(c=>c.className==='pane-frame-badge')||new Element();}
    querySelectorAll(selector){return this.children.filter(c=>c.className===selector.slice(1));}
    getContext(){return {};}
  }
  const nodes=new Map(),stages=['reference','phase','adc','t2'].map(pane=>Object.assign(new Element(),{dataset:{pane}}));
  const document={getElementById(id){if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);},
    querySelectorAll(selector){return selector==='.review-stage'?stages:[];},addEventListener(){},createElement(){return new Element();}};
  const requests=[];
  const context=vm.createContext({document,URLSearchParams,Float32Array,Uint8ClampedArray,ArrayBuffer,Map,Set,console,
    ResizeObserver:class{observe(){}},requestAnimationFrame(){},
    setTimeout(fn,ms){return ms===100?0:setTimeout(fn,ms);},
    fetch(url){return new Promise(resolve=>requests.push({url,resolve}));}});
  const source=readFileSync(new URL('../app/review.js',import.meta.url),'utf8').replace(/\nprepare\(\);\s*$/,'');
  vm.runInContext(source,context);
  vm.runInContext(`
    review.study={reference:{shape:[10,2,3],spacing:[1,1,1],origin:[0,0,0],direction:[[1,0,0],[0,1,0],[0,0,1]]}};
    review.displayed={z:0,phase:1,aligned:true};review.planes={previous:true};
    globalThis.commits=[];
    renderPhases=()=>{};updateLinks=()=>{};drawCurve=()=>{};
    drawImages=()=>commits.push({z:review.displayed.z,values:Object.values(review.planes).map(p=>p[0])});
    globalThis.state=review;globalThis.navigate=(z)=>{review.z=z;return showSlice();};
    globalThis.manualMove=moveSlice;globalThis.openCandidate=reviewCandidate;
    globalThis.neighbors=candidateNeighbors;globalThis.orderedCandidates=visibleCandidatesInSliceOrder;
    globalThis.updateCandidateNav=updateCandidateNavigation;globalThis.candidateState=candidateReview;
    globalThis.jump=jumpCandidate;
    renderCandidates=()=>{};
  `,context);
  function complete(request,value,ok=true){
    request.resolve({ok,headers:{get(){return '{}';}},json:async()=>({error:'Simulated image failure'}),
      arrayBuffer:async()=>new Float32Array(4*2*3).fill(value).buffer});
  }
  return {context,nodes,stages,requests,complete};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,45));

test('a late response cannot replace the newer coherent four-pane frame',async()=>{
  const h=harness();
  const first=h.context.navigate(1);await tick();
  assert.equal(h.context.state.planes.previous,true);
  assert.ok(h.stages.every(s=>s.querySelector().textContent==='Slice 1 · updating…'));
  const last=h.context.navigate(4);await tick();
  assert.equal(h.requests.length,2);
  h.complete(h.requests[1],44);await last;
  assert.equal(h.context.state.displayed.z,4);
  assert.deepEqual(Array.from(h.context.commits[0].values),[44,44,44,44]);
  h.complete(h.requests[0],11);await first;
  assert.equal(h.context.state.displayed.z,4);
  assert.equal(h.context.commits.length,1);
  assert.ok(h.stages.every(s=>s.querySelector().textContent==='Slice 5'));
});

test('a burst of slider requests coalesces to its last requested slice',async()=>{
  const h=harness();
  const pending=[h.context.navigate(1),h.context.navigate(2),h.context.navigate(7)];
  await tick();assert.equal(h.requests.length,1);
  assert.match(h.requests[0].url,/slice\/7\?/);
  h.complete(h.requests[0],77);await Promise.all(pending);
  assert.equal(h.context.state.displayed.z,7);
  assert.equal(h.context.commits.length,1);
});

test('a failed load retains the previous image and identifies its actual slice',async()=>{
  const h=harness();
  const pending=h.context.navigate(2);await tick();
  h.complete(h.requests[0],0,false);await pending;
  assert.equal(h.context.state.planes.previous,true);
  assert.equal(h.context.state.displayed.z,0);
  assert.equal(h.context.commits.length,0);
  assert.match(h.nodes.get('reviewImageStatus').textContent,/Still displaying slice 1/);
  assert.ok(h.stages.every(s=>s.querySelector().textContent==='Slice 1'));
});

test('manual navigation cancels a pending candidate placement on a different slice',async()=>{
  const h=harness();
  vm.runInContext(`candidateReview.result={screenId:'abcdef123456',candidates:[{id:'C1',z:2,x:1,y:1,radiusMm:2,initialPeakPhase:1}]};`,h.context);
  const suggestion=h.context.openCandidate('C1');await tick();
  h.context.manualMove(7);await tick();
  h.complete(h.requests[1],77);await tick();
  h.complete(h.requests[0],22);await suggestion;
  assert.equal(h.context.state.displayed.z,7);
  assert.equal(h.context.state.regions.length,0);
});

test('candidate navigation follows slice order and includes separate candidates on one slice',()=>{
  const h=harness();
  h.context.candidateState.result={screenId:'test',candidates:[{id:'C1',z:9},{id:'C6',z:4},{id:'C3',z:4},{id:'C2',z:0}]};
  const ordered=h.context.orderedCandidates();
  assert.deepEqual(Array.from(ordered,c=>c.id),['C2','C3','C6','C1']);
  assert.equal(h.context.neighbors(ordered,4,'C3').next,'C6');
  assert.equal(h.context.neighbors(ordered,4,'C6').previous,'C3');
  assert.equal(h.context.neighbors(ordered,4,'C6').next,'C1');
  assert.equal(h.context.neighbors(ordered,0,'C2').previous,null);
  assert.equal(h.context.neighbors(ordered,9,'C1').next,null);
});

test('manual slice navigation chooses nearby candidates and skips hidden suggestions',()=>{
  const h=harness();
  h.context.candidateState.result={screenId:'test',candidates:[{id:'C1',z:9},{id:'C2',z:0},{id:'C3',z:4}]};
  h.context.candidateState.dismissed.add('C3');
  const ordered=h.context.orderedCandidates();
  assert.equal(h.context.neighbors(ordered,5,null).previous,'C2');
  assert.equal(h.context.neighbors(ordered,5,null).next,'C1');
  h.context.candidateState.dismissed.add('C1');h.context.candidateState.dismissed.add('C2');
  const empty=h.context.neighbors(h.context.orderedCandidates(),5,null);
  assert.equal(empty.previous,null);assert.equal(empty.next,null);
});

test('slice markers match slice coordinates, group shared slices and clear after invalidation',()=>{
  const h=harness();
  h.context.candidateState.result={screenId:'test',candidates:[{id:'C1',z:9},{id:'C6',z:4},{id:'C3',z:4},{id:'C2',z:0}]};
  h.context.updateCandidateNav();
  const rail=h.nodes.get('sliceCandidateMarkers');
  assert.equal(rail.children.length,3);
  assert.equal(rail.children[0].style.left,'0%');
  assert.equal(rail.children[2].style.left,'100%');
  assert.equal(rail.children[1].textContent,'2');
  assert.match(rail.children[1].attrs['aria-label'],/Suggestion 3, 6.*slice 5/);
  const existing=rail.children[1];
  h.context.candidateState.selected='C3';h.context.state.z=4;h.context.updateCandidateNav();
  assert.equal(rail.children[1],existing,'selection must not rebuild focused marker buttons');
  h.context.candidateState.result=null;h.context.updateCandidateNav();
  assert.equal(rail.children.length,0);
  assert.equal(h.nodes.get('previousCandidate').disabled,true);
  assert.equal(h.nodes.get('nextCandidate').disabled,true);
});

test('quick candidate jumps stay at the controls instead of auto-scrolling the page',()=>{
  const h=harness();
  h.context.candidateState.result={screenId:'test',candidates:[{id:'C1',z:7},{id:'C2',z:3}]};
  h.context.state.z=2;
  vm.runInContext(`reviewCandidate=(id,options)=>{globalThis.lastJump={id,scroll:options.scroll};};`,h.context);
  h.context.jump(1);
  assert.equal(h.context.lastJump.id,'C2');assert.equal(h.context.lastJump.scroll,false);
  h.context.state.z=7;h.context.candidateState.selected='C1';h.context.lastJump=null;
  h.context.jump(1);assert.equal(h.context.lastJump,null,'do not wrap at the last candidate');
});

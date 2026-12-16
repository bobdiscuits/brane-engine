// node tests/night-graph-render.cjs [trusted-prior-vault-map.js]
// Fixed worker positions and a canvas command recorder. The optional comparison
// checks geometry, order, colors, opacity and labels without timing a browser.
'use strict';
const assert=require('node:assert/strict');
const {compileFunction}=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {createHash}=require('node:crypto');

async function exercise(script) {
  const calls=[], messages=[], frames=[], events={};
  let worker, writes=0, reads=0;
  const context=layer=>({
    setTransform(){}, clearRect(){calls.push([layer,'clear']);},
    drawImage(){calls.push([layer,'image',this.globalAlpha]);},
    beginPath(){this.path=[];},
    moveTo(...point){this.path.push(['M',...point]);},
    lineTo(...point){this.path.push(['L',...point]);},
    arc(...point){this.path.push(['A',...point]);},
    stroke(){calls.push([layer,'stroke',this.globalAlpha,this.strokeStyle,this.lineWidth,this.path]);},
    set fillStyle(value){writes++;this.shade=value;},
    fill(){calls.push([layer,'dot',this.globalAlpha,this.shade,this.path]);},
    measureText(text){return {width:text.length*7};},
    strokeText(...args){calls.push([layer,'outline',this.strokeStyle,...args]);},
    fillText(...args){calls.push([layer,'text',this.shade,...args]);}
  });
  const tip={hidden:true,style:{},get offsetWidth(){reads++;return 151;}};
  const canvas={
    style:{},dataset:{},getContext:()=>context('main'),setPointerCapture(){},
    addEventListener:(key,handler)=>events[key]=handler,
    getBoundingClientRect:()=>({left:0,top:0}),
  };
  const panel={querySelector:()=>({})};
  const host={isConnected:true,clientWidth:1000,clientHeight:916,querySelectorAll:()=>[],
    querySelector:key=>({canvas,'.vg-tip':tip,'.vg-help':{textContent:''},'.vg-panel':panel})[key]};
  const finder={nextElementSibling:{},parentElement:{addEventListener(){}}};
  const selectors={'#graph':{},'#graph .vault-stage':host,'#graph .vg-finder input':finder,
    '#graph .vg-settings':{},'#graph .vg-status':{}};
  class Observer { observe(){} disconnect(){} }
  class Worker {
    constructor(){worker=this;}
    postMessage(m){messages.push({...m});}
    terminate(){}
  }
  const files=Array.from({length:256},(_,i)=>({path:'N'+i+(i===255?'.png':'.md')}));
  const env={
    Worker, ResizeObserver:Observer,MutationObserver:Observer,devicePixelRatio:2, files,
    $:key=>selectors[key],$$:()=>[],name:i=>'N'+i,isNote:f=>f.path.endsWith('.md'),
    dispatch:()=>({items:files.map((_,i)=>({
      links:i===0?Array.from({length:253},(_,j)=>j+1):i===1?[2,3]:[],tags:i===0?['tag']:[]
    }))}),
    document:{body:{classList:{add(){},remove(){},contains:()=>true}},hidden:false,
      createElement:()=>({getContext:()=>context('buffer')}),
      addEventListener:(key,handler)=>events[key]=handler,removeEventListener(){}},
    matchMedia:()=>({matches:false}), vaultForces(){}, go:i=>calls.push(['go',i]),
    requestAnimationFrame:f=>frames.push(f),cancelAnimationFrame(){},
    toast:message=>assert.fail(message)
  };
  const run=compileFunction(readFileSync(script,'utf8')+
    '\nlet disposeMap;vaultMap.open();return ()=>disposeMap();',Object.keys(env));
  const dispose=run(...Object.values(env));
  await new Promise(setImmediate);
  const frame=()=>{
    assert.equal(frames.length,1,'one draw scheduled');
    frames.shift()();
  };
  const point=(x=500,y=450)=>({pointerId:1,button:0,pointerType:'mouse',clientX:x,clientY:y});
  const move=(x,y)=>canvas.onpointermove(point(x,y));
  const up=()=>canvas.onpointerup({...point(),type:'pointerup'});
  const xy=new Float32Array(257*2);
  for(let i=1;i<=256;i++) {
    xy[2*i]=i%16*12-90;
    xy[2*i+1]=Math.floor((i-1)/16)*12-90;
  }
  xy[2]=xy[3]=-100;
  xy[4]=xy[5]=100;
  worker.onmessage({currentTarget:worker,data:{xy,done:true}});
  frame();
  const initialWrites=writes;
  const dots=calls.filter(c=>c[1]==='dot');
  assert.equal(dots.length,257,'preserve all individual fills');
  assert.deepEqual(dots.slice(-3).map(c=>c[3]),['#91bfaa','#f4db78','#3dd37d']);
  assert.equal(calls.find(c=>c[1]==='stroke')[5].length,256*2);
  move();frame();
  assert.equal(tip.textContent,'N0 · 254 links');
  canvas.onpointerleave();frame();
  move();frame();
  const repeatedReads=reads;
  canvas.onpointerdown(point());up();frame();
  assert.deepEqual(calls.filter(c=>c[0]==='go'),[['go',0]]);
  // Zoom clips edges on one side while keeping links through the viewport.
  events.wheel({...point(),deltaY:-550,preventDefault(){}});frame();
  const zoomed=calls.filter(c=>c[0]==='buffer' && c[1]==='stroke').at(-1)[5];
  assert.equal(zoomed.length,255*2);
  assert.ok(zoomed.at(-2)[1]<0 && zoomed.at(-1)[1]>host.clientWidth);
  canvas.onkeydown({key:'Home',preventDefault(){}});frame();
  canvas.onpointerdown(point());
  for(let i=1;i<=12;i++) move(500+4*i,450);
  const immediate=messages.slice(1);
  frame();
  for(let i=13;i<=20;i++) move(500+4*i,450);
  up();frame();
  const burst=messages.slice(1);
  assert.equal(frames.length,0);
  assert.equal(calls.filter(c=>c[0]==='go').length,1,'no click after a drag');
  // Hiding a tab must also deliver the last coordinates before release.
  canvas.onpointerdown(point(580,450));
  move(584,450);move(592,450);
  env.document.hidden=true;
  events.visibilitychange();
  const hidden=messages.slice(-3);
  frame();
  assert.deepEqual(messages.slice(-3),hidden,'no delayed hold after release');
  dispose();
  const digest=createHash('sha256').update(JSON.stringify(calls)).digest('hex');
  return {initialWrites,repeatedReads,immediate,burst,hidden,digest};
}

(async()=>{
  const now=await exercise(join(__dirname,'../ui/vault-map.js'));
  assert.equal(now.initialWrites,5,'four consecutive color runs plus the label color');
  assert.equal(now.repeatedReads,1,'revisiting a node reuses the tooltip measurement');
  const hold=x=>({type:'hold',id:0,x,y:0});
  assert.deepEqual(now.immediate,[hold(1)]);
  assert.deepEqual(now.burst,[hold(1),hold(12),hold(20),{type:'release'}]);
  assert.deepEqual(now.hidden,[hold(23),{type:'release'},{type:'visibility',hidden:true}]);
  console.log('PASS ordered fills, repeated hover, immediate drag wake, burst coalescing and release before hide');
  if (process.argv[2]) {
    const old=await exercise(process.argv[2]);
    assert.equal(now.digest,old.digest,'same drawing commands and navigation');
    const counts=r=>({initialWrites:r.initialWrites,tooltipReads:r.repeatedReads,holds:r.burst.length-1});
    console.log(JSON.stringify({prior:counts(old),current:counts(now),digest:now.digest}));
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

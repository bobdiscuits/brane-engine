// Run from anywhere with Node. Optional --bench or --compare <trusted prior ui/forces.js>.
// The scheduler uses a fixed clock. Benchmarks measure Node CPU time for real
// solver callbacks, excluding structured-clone, canvas, display and file work.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {compileFunction}=require('node:vm');
const {createHash}=require('node:crypto');
const source=readFileSync(join(__dirname,'../ui/forces.js'),'utf8');
const vaultHits=compileFunction(readFileSync(join(__dirname,'../ui/vault-map.js'),'utf8')+'\nreturn vaultHits;')();
const original=process.argv.indexOf('--compare');
const prior=original>0 ? readFileSync(process.argv[original+1],'utf8') : null;
const settings={repel:20,length:42,center:.054};

function worker(code=source) {
  let time=0,clock=0,last=null;
  const queue=[];
  const self={
    requestAnimationFrame:f=>queue.push(f),
    postMessage:message=>last=message,
  };
  compileFunction(code+';vaultForces();',['self','setTimeout','performance'])(
    self,f=>queue.push(()=>f()),{now:()=>time+=20});
  function step() {
    const f=queue.shift();
    assert.ok(f,'worker should have scheduled a frame');
    clock+=1000/120;
    const start=performance.now();
    f(clock);
    return performance.now()-start;
  }
  function send(type,m={}) {
    self.onmessage({data:{type,...m}});
    assert.ok(queue.length<=1,'at most one outstanding callback');
  }
  return {send,step,last:()=>last,pending:()=>queue.length};
}

function finish(w) {
  let steps=0;
  while (w.pending() && ++steps<350) w.step();
  assert.equal(w.pending(),0,'settled worker goes to sleep');
  assert.equal(w.last()?.done,true);
  assert.ok(w.last().xy.every(Number.isFinite));
}

function lifecycle() {
  for (const reduced of [false,true]) {
    const w=worker();
    const xy=new Float32Array([0,0,0,0,20,0,40,20]);
    const init={count:4,edges:[[2,3]],settings,reduced};
    w.send('init',{...init,xy,settled:true});
    assert.equal(w.pending(),0,'idle graph restores without work');
    w.send('hold',{id:3,x:200,y:100});
    w.step();
    const {xy:moved,tick}=w.last();
    assert.equal(tick,201,'restored solver actually advanced');
    assert.equal(moved[6],200);
    assert.ok(moved[0]!==0 && moved[1]!==0,'both coincident points participate');
    assert.equal(moved[0],moved[2]);
    assert.notEqual(moved[4],xy[4],'drag moved the hub');
    w.send('release');
    w.send('visibility',{hidden:true});
    w.step();
    assert.equal(w.pending(),0,'hidden page does not keep scheduling');
    assert.equal(w.last().tick,tick);
    w.send('visibility',{hidden:false});
    finish(w);
    w.send('visibility',{hidden:true});
    w.send('visibility',{hidden:false});
    assert.equal(w.pending(),0);
    w.send('tune',{settings:{...settings,length:53}});
    finish(w);

    const first=worker();
    first.send('init',{...init,hidden:true});
    assert.equal(first.pending(),0);
    first.send('visibility',{hidden:false});
    for(let i=0;i<60;i++) first.step();
    assert.equal(!!first.last(),!reduced);
    finish(first);
  }
}

function picking() {
  let seed=192;
  function random() {seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}
  const nodes=Array.from({length:3072},(_,i)=>({
    i,x:random()*900-100,y:random()*780-100,r:random()*12.6
  }));
  const points=[[0,0],[32,32],[31.99,31.99],[700,580],[333,155]];
  for (const [x,y] of points) {
    for (let i=0;i<2;i++) nodes.push({i:nodes.length,x,y,r:12.6});
  }
  const hit=vaultHits(nodes,700,580);
  for(let i=0;i<1600;i++) points.push([random()*700,random()*580]);
  for (const touch of [false,true]) {
    for (const [x,y] of points) {
      let expected=null, best=Infinity;
      for (const n of nodes) {
        const d=(x-n.x)**2+(y-n.y)**2;
        if (d<best && d<Math.max(touch?11:4,n.r+2)**2) { expected=n; best=d; }
      }
      assert.equal(hit(x,y,touch),expected,'match the first nearest in source order');
    }
  }
}

function sample(code,count,fan,steps) {
  const w=worker(code), edges=[];
  for(let i=0;i<count;i++) {
    for(let j=1;j<=fan;j++) edges.push([i,(i+j*j*19)%count]);
  }
  w.send('init',{count,settings,edges});
  const costs=[], hash=createHash('sha256');
  for(let i=0;i<steps;i++) {
    if(i>=12) w.send('hold',{id:2,x:20+i,y:11-Math.cos(i)});
    const ms=w.step();
    if(i>=15) costs.push(ms);
    if(w.last()) hash.update(w.last().xy);
  }
  assert.ok(w.last().xy.every(Number.isFinite));
  costs.sort((a,b)=>a-b);
  const ms=q=>+costs[Math.ceil(costs.length*q)-1].toFixed(3);
  return {nodes:count,edges:edges.length,calls:costs.length,medianMs:ms(.5),p95Ms:ms(.95),
    hash:hash.digest('hex')};
}

function checkFirstUpdate() {
  for (const [count, reduced, expected] of [[2047, false, 55], [2048, false, 20], [2048, true, 0]]) {
    const w = worker();
    w.send('init',{count,settings,reduced,edges:[]});
    for (let i=0;i<(expected || 60);i++) {
      assert.equal(w.last(),null);
      w.step();
    }
    if (reduced) assert.equal(w.last(),null);
    else assert.equal(w.last().tick,expected);
  }
}
checkFirstUpdate();
lifecycle();
picking();
console.log('PASS worker wake, coincident points, pause, resume, reduced motion, sleep and 3,210 pointer comparisons');
if (prior || process.argv.includes('--bench')) {
  for (const args of [[1561,6,125],[6100,3,65]]) {
    const order=process.argv.includes('--reverse') ? ['current','prior'] : ['prior','current'];
    const runs={};
    for (const label of order) {
      const code=label==='prior'?prior:source;
      if (code) runs[label]=sample(code,...args);
    }
    const {prior:a,current:b}=runs;
    if(a) assert.equal(a.hash,b.hash,'worker coordinates match every captured frame');
    console.log(JSON.stringify({prior:a,current:b}));
  }
}

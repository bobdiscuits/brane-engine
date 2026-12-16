// Node 22+, trusted local Signal Archive. Probe the engine, not folder I/O or paint.
// node tests/scale-engine.cjs Brane.html [6100|12200|30500|61000|100000] [sparse|mesh|hub|chain|linkless]
// Run once per process. Do not point at a private collection.
'use strict';
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const total=Number(process.argv[3]||6100),shape=process.argv[4]||'sparse';
assert([6100,12200,30500,61000,100000].includes(total));
assert(['sparse','mesh','hub','chain','linkless'].includes(shape));
const blob=readFileSync(process.argv[2]);
const wasm=blob.readUInt32LE(0)===0x6d736100?blob:
  Buffer.from(blob.toString().match(/(?:atob|decodeBytes)\('(AGFzbQ[A-Za-z0-9+/=]+)'/)[1],'base64');
const engine=new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports;
const stats={node:process.version,wasm:digest(wasm),total,shape,samples:{}};
const clock=()=>performance.now();
const sizes={};
function run(op,args={},record=false){
  const t=clock(),s=JSON.stringify({op,id:0,...args}),t1=clock();
  const input=Buffer.from(s),t2=clock(),ptr=engine.prepare(input.length),t3=clock();
  new Uint8Array(engine.memory.buffer,ptr,input.length).set(input);
  const t4=clock(),out=engine.dispatch(),t5=clock(),len=engine.length();
  sizes[op]=len;
  const result=JSON.parse(Buffer.from(engine.memory.buffer,out,len).toString());
  if(result?.error)throw Error(result.error);
  if(record)stats.loadPartsMs={stringify:t1-t,encode:t2-t1,prepare:t3-t2,copy:t4-t3,dispatch:t5-t4};
  return result;
}
const cases=total===100000?1000:total/61,tickets=total-cases;
const files=Array.from({length:cases},(_,i)=>({path:'Cases/C-'+i+'.md',text:'# Case '+i+'\n\n#case\n'}));
const details='Observed delayed refresh after waking. Retry completed. Check the queue depth. '.repeat(18);
for(let i=0;i<tickets;i++){
  const date=new Date(Date.UTC(2026,6+Math.floor(i%6000/1000),1+i%28)).toISOString().slice(0,10);
  const link=shape==='hub'?'[[Cases/C-0]]':shape==='chain'?(i+1<tickets?'[[Tickets/SIM-'+(i+1)+']]':''):
    shape==='linkless'?'':shape==='mesh'?[1,3,11,101].map(d=>'[[Tickets/SIM-'+((i+d)%tickets)+']]').join(' '):
    '[[Cases/C-'+i%cases+']]';
  files.push({path:'Tickets/SIM-'+i+'.md',
    text:'---\nsource_id: '+(100000+i)+'\ncreated: '+date+'\n---\n# SIM-'+i+'\n\n#state/'+(i%4?'closed':'open')+
      ' #component/queue\n\n'+link+'\n\n'+(shape==='sparse'||shape==='linkless'?details:'Generated record.')});
}
stats.fixture=digest(JSON.stringify(files));
stats.bytes=files.reduce((s,f)=>s+Buffer.byteLength(f.text),0);
const loadStart=clock();
run('load',{files},true);
stats.loadMs=clock()-loadStart;
stats.afterLoadMiB=engine.memory.buffer.byteLength/1048576;
const id=cases,end=total-cases,query='path:Tickets #state/open #component/queue',path=files[id].path;
const samples=stats.samples;
function measure(name,fn,check,n=20,warm=3) {
  const values=samples[name]=[];
  for(let i=0;i<n+warm;i++){
    const a=clock(),r=fn(i),ms=clock()-a;
    if(i>=warm)values.push(ms);
    check(r,i);
  }
}
const expected=tickets/4;
const same=v=>assert.equal(v,true);
const put=text=>run('put',{id,file:{path,text}});
const correct=r=>{assert.equal(r.length,expected);assert.equal(r[0],id);assert.equal(r.at(-1),total-4)};
const trace=()=>run('trace',{id,end});
const checkPath=r=>{
  if(shape==='sparse'||shape==='hub')assert.deepEqual(r.map(h=>h.to),[0,end]);
  if(shape==='linkless')assert.equal(r,null);
  if(shape==='chain')assert.equal(r.length,end-id);
  if(shape==='mesh')assert.equal(r.at(-1).to,end);
};
if(shape==='sparse'){
  // Same interleaving as the earlier benchmark. Validate outside timed calls.
  samples.search=[];samples.trace=[];samples.edit=[];
  for(let i=0;i<23;i++){
    const a=clock(),s=run('search',{query}),b=clock(),r=trace(),c=clock();
    const ok=put(files[id].text+'\nRevision '+i),d=clock();
    correct(s);checkPath(r);same(ok);
    if(i>=3){samples.search.push(b-a);samples.trace.push(c-b);samples.edit.push(d-c)}
  }
} else {
  measure('trace',trace,checkPath,shape==='chain'?3:10,1);
  measure('edit',i=>put(files[id].text+'\nRevision '+i),same);
  measure('search',()=>run('search',{query}),correct);
}
measure('noPath',()=>run('trace',{id,end:cases-1}),r=>assert.equal(r,null),6,1);
measure('rare',()=>run('search',{query:'source_id: '+(100000+tickets-1)}),
  r=>assert.deepEqual(r,[total-1]),6,1);
measure('open',()=>run('search',{query:'state/open'}),correct,6,1);
measure('miss',()=>run('search',{query:'unlikely-ZY16'}),r=>assert.deepEqual(r,[]),6,1);
measure('retarget',i=>put(i%2?files[id].text:'#state/closed\n[[Cases/C-1]]'),(ok,i)=>{
  same(ok);
  if(i%2===0)assert.equal(run('trace',{id,end:1})?.length,1);
},8,2);
measure('alias',i=>put('---\naliases: [Nickname'+i+']\n---\n#state/closed\n[[Cases/C-1]]'),same,5,1);
assert.equal(run('search',{query}).length,expected-1);
if(shape==="mesh"){const r=trace();assert.equal(r.at(-1).to,end);assert.notEqual(r[0].source,id)}
else assert.equal(trace(),null);
assert.equal(run('trace',{id,end:1}).length,1);
// Keep text size constant and reuse the chosen ID; removing a heading
// or changing only length must not be the reason an edit is noticed.
measure('sameBytes',i=>put(files[id].text+'\n'+(i%2?'green':'white')),
  (ok,i)=>{same(ok);assert.deepEqual(run('search',{query:i%2?'green':'white'}),[id])},8,2);
// Move a real reference between missing, unique and ambiguous by changing
// a different source's aliases. Never time the validation reads.
const rename=id+1,bridge=id+2;
const setText=(k,text)=>run('put',{id:k,file:{path:files[k].path,text}});
same(setText(bridge,'[[Projection]]'));
measure('aliasMatch',i=>setText(rename,'---\naliases: ['+(i%2?'Other':'Projection')+']\n---\n'),
  (ok,i)=>{same(ok);const r=run('inspect',{id:bridge});assert.deepEqual(r.links[0].matches,i%2?[]:[rename])},6,2);
// New paths can change unrelated name resolutions. Verify against a real
// link that was unresolved before the first addition.
measure('add',i=>run('put',{id:total+i,file:{path:'Added/'+i+'/Projection.md',text:'new'}}),
  (ok,i)=>{same(ok);assert.deepEqual(run('inspect',{id:bridge}).links[0].matches,
    Array.from({length:i+1},(_,k)=>total+k))},5,0);
stats.endMiB=engine.memory.buffer.byteLength/1048576;
stats.processMaxRssKiB=process.resourceUsage().maxRSS;
stats.ms={};
for(const [name,values] of Object.entries(samples)){
  const sorted=[...values].sort((a,b)=>a-b),m=sorted.length>>1;
  stats.ms[name]={median:sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2,
    p95:sorted[Math.ceil(values.length*.95)-1],max:sorted.at(-1)};
}
console.log(JSON.stringify(stats));

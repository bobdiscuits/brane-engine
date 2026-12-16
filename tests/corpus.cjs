// Node 22+. Run only the checked-in synthetic data and trusted local executables.
// node tests/corpus.cjs candidate.html path/to/brane-store [prior.html [--stress]]
// Each change is applied to the running WASM vault and the SQLite CLI, and
// compared to a cold parser. No generated instructions or HTML are executed.
'use strict';
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function engine(filename) {
  const blob=fs.readFileSync(filename);
  const binary=blob.readUInt32LE(0)===0x6d736100?blob:
    Buffer.from(blob.toString().match(/(?:atob|decodeBytes)\('(AGFzbQ[A-Za-z0-9+/=]+)'/)[1],'base64');
  const wasm=new WebAssembly.Instance(new WebAssembly.Module(binary),{}).exports;
  function call(op,args={}) {
    const bytes=Buffer.from(JSON.stringify({op,id:0,...args}));
    const start=wasm.prepare(bytes.length);
    new Uint8Array(wasm.memory.buffer,start,bytes.length).set(bytes);
    const result=wasm.dispatch();
    const out=JSON.parse(Buffer.from(wasm.memory.buffer,result,wasm.length()).toString());
    assert.equal(out?.error,undefined);
    return out;
  }
  call.hash=digest(binary);
  return call;
}
const [preview,store,reference=preview]=process.argv.slice(2);
const live=engine(preview), cold=engine(reference);
const cli=path.resolve(store);
const data=fs.readFileSync(path.join(__dirname,'corpus.json'));
const tests=JSON.parse(data);
const totals={candidate:live.hash,reference:cold.hash,native:digest(fs.readFileSync(cli)),data:digest(data),
  fixtures:0,edits:0,states:0,queries:0,documents:0,allPairs:0,sqliteTraces:0,history:0,backlinks:0};

function validate({files,edits,queries}) {
  assert(files.length>=2 && files.length<=12 && edits.length<=12 && queries.length<=12);
  for(const f of [...files,...edits]) {
    assert.equal(typeof f.text,'string');
    assert(f.text.length<4096 && !f.text.includes('\0'));
    assert.equal(typeof f.path,'string');
    assert(f.path.length<=100);
    assert.match(f.path,/^(?:[a-z0-9][a-z0-9 _.-]*\/){0,2}[a-z0-9][a-z0-9 _.-]*\.md$/i);
  }
  assert.equal(new Set(files.map(f=>f.path.toLowerCase())).size,files.length);
  for(const e of edits)assert(files.some(f=>f.path===e.path));
  for(const q of queries)assert(typeof q==='string' && q.length<=100 && !q.includes('\0'));
}
function exercise(key, fixture, tmp) {
  validate(fixture);
  const {files,edits,queries}=structuredClone(fixture);
  files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const paths=files.map(f=>f.path);
  const base=path.join(tmp,'set');
  fs.mkdirSync(base);
  const command=(act,...args)=>JSON.parse(execFileSync(cli,[act,'probe.db',...args],{cwd:tmp,timeout:20000}));
  const write=f=>{
    const output=path.join(base,f.path);
    assert(output.startsWith(base+path.sep));
    fs.mkdirSync(path.dirname(output),{recursive:true});
    fs.writeFileSync(output,f.text);
  };
  const route=hops=>hops===null?null:hops.map(h=>({
    ...h,source:paths[h.source],from:paths[h.from],to:paths[h.to]
  }));
  files.forEach(write);
  command('import','set');
  live('load',{files});
  let first;
  for(const [step,changed] of [null,...edits].entries()) {
    if (changed) {
      write(changed);
      const id=paths.indexOf(changed.path);
      files[id]=changed;
      live('put',{id,file:changed});
      command('refresh',changed.path);
      totals.edits++;
    }
    cold('load',{files});
    const context=key+' step '+step;
    assert(command('verify').verified);
    const map=live('mapSlice').items;
    for(const [id,p] of paths.entries()) {
      const expected=cold('inspect',{id});
      assert.deepEqual(live('inspect',{id}),expected,context+' inspect '+p);
      assert.deepEqual(map[id],{tags:expected.tags,links:expected.links.filter(l=>l.matches.length===1).map(l=>l.matches[0])});
      const persisted=command('links',p);
      assert.deepEqual(persisted.links,expected.links.map(l=>({
        target:l.target,line:l.line,quote:l.quote,candidates:l.matches.length,
        path:l.matches.length===1?paths[l.matches[0]]:null
      })),context+' links '+p);
      assert.deepEqual(persisted.backlinks,expected.back.map(b=>({
        source:paths[b.id],line:b.line,quote:b.quote
      })),context+' backlinks '+p);
      totals.backlinks+=expected.back.length;
      totals.documents++;
      for(const [end,destination] of paths.entries()) {
        const expectedPath=cold('trace',{id,end});
        assert.deepEqual(live('trace',{id,end}),expectedPath,context+' trace '+p);
        if(end===(id+step+1)%paths.length) {
          assert.deepEqual(command('trace',p,destination).hops,route(expectedPath),context+' persistent route '+p);
          totals.sqliteTraces++;
        }
        totals.allPairs++;
      }
    }
    if(!step)first=route(cold('trace',{id:0,end:paths.length-1}));
    for(const query of [...queries,'','path:missing']) {
      const matches=cold('search',{query});
      assert.deepEqual(live('search',{query}),matches,context+' memory search '+query);
      const native=command('search',query);
      assert.deepEqual(native.hits.map(h=>h.path),matches.map(k=>paths[k]),context+' stored search '+query);
      assert.equal(native.more,false);
      totals.queries++;
    }
    totals.states++;
  }
  assert.deepEqual(command('trace',paths[0],paths.at(-1),'1').hops,first);
  const indexed=command('trace',paths[0],paths.at(-1),'1','--indexed');
  assert.deepEqual(indexed.hops,first,key+' indexed historical Trace');
  totals.history++;
  totals.fixtures++;
}
for (const [key,fixture] of Object.entries(tests)) {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'brane-replay-'));
  try {exercise(key,fixture,tmp)}
  finally {fs.rmSync(tmp,{force:true,recursive:true})}
}
assert(totals.fixtures>0);
// Replay 256 four-note commits. Each individual mutation is checked against
// an earlier reader, then the SQLite state is compared at transaction cuts.
function batches(tmp) {
  assert.notEqual(live.hash,cold.hash,'Supply an independent prior sample build with --stress');
  const seed=0x725a69d3;
  let rng=seed;
  const pick=n=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)>>>8)%n;
  const choose=list=>list[pick(list.length)];
  const names=['Start','A','B','C','Places/Blue','Places/Other','east/Lamp','west/Lamp',
               'east/Places/Blue','east/Map','south/A','south/map','Cedar','Sage','North Star','Archive/Echo'];
  const paths=names.map(n=>n+'.md').sort();
  const docs=paths.map((p,i)=>({path:p,text:'Initial '+i+'\n[['+paths[(i+1)%paths.length]+']]'}));
  const aliases=['echo','light','tide','a','blue','Ω','lamp','star','North Star','bay'];
  const words=['marble','café','sky','dotted.id','ç','tide','Ω','øster'];
  const queries=['#phase','path:east','path:west lamp','café','#space/ signal','Ω','a','sky','North Star','path:no-such-folder'];
  const links=['[[A]]','[[Lamp]]','[[#local]]','[[Blue]]','[[Places/Blue]]','[here](Places/Blue.md)',
    '[[North%20Star]]','[there](../A.md)','[[east/Lamp.md]]','[caption](../Places/Blue.md#section)',
    '[[star|shared]]','[[Ω]]','[[bay]]','[[tide]]','[[A]] [[A]]','[[A.md]]','[[light]]','[[/C]]',
    '[[Unknown]]','[relative](Lamp.md)','[[blue#word]]','[[west/Lamp.md|light]]','[[echo]]',
    '[[missing]]','[[%41]]','[here](./Places/Blue.md)','[[Places%2FBlue]]'];
  const base=path.join(tmp,'vault');
  function save(file) {
    const filePath=path.join(base,file.path);
    fs.mkdirSync(path.dirname(filePath),{recursive:true});
    fs.writeFileSync(filePath,file.text);
  }
  const command=(op,...args)=>JSON.parse(execFileSync(cli,[op,'sample.db',...args],{cwd:tmp,timeout:30000}));
  const route=hops=>hops===null?null:hops.map(h=>({
    ...h,source:paths[h.source],from:paths[h.from],to:paths[h.to]
  }));
  const r={seed,updates:0,batches:0,allInspections:0,traceQueries:0,searchQueries:0,committedSearches:0,
    committedLinks:0,committedRoutes:0,verifiedRevisions:0,historicalRoutes:0,methods:{},writes:{}};
  const equal=(op,args,key)=>{
    const expected=cold(op,args);
    assert.deepEqual(live(op,args),expected,key+' '+op);
    return expected;
  };
  docs.forEach(save);
  assert.equal(command('import','vault').revision,1);
  live('load',{files:docs});
  cold('load',{files:docs});
  const prior=[];
  const currentAliases=Array(paths.length).fill('');
  for(let batch=0;batch<256;batch++) {
    const selected=new Set();
    while(selected.size<4)selected.add(pick(paths.length));
    const idFrom=pick(paths.length),idTo=pick(paths.length);
    prior.push({rev:batch+1,idFrom,idTo,hops:route(cold('trace',{id:idFrom,end:idTo}))});
    for(const id of selected) {
      const key='seed '+seed+' batch '+batch+' change '+r.updates;
      if(batch%7===2)currentAliases[id]=pick(5)?('---\naliases: ['+choose(aliases)+', '+choose(aliases)+']\n---\n'):'';
      const line=Array.from({length:pick(7)},()=>choose(links)).join(' ');
      const text=currentAliases[id]+('#phase/'+(pick(2)?'open':'closed')+' '+choose(words)+' signal '+r.updates+
        (pick(2)?'\r\n':'\n\n')+line+(pick(3)?'\n':'\n\`[[inside code]]\`\n'));
      const file={path:paths[id],text};
      docs[id]=file;
      save(file);
      assert.equal(live('put',{id,file}),true,key);
      cold('load',{files:docs});
      for(let i=0;i<paths.length;i++){
        equal('inspect',{id:i},key+' '+paths[i]);r.allInspections++;
      }
      for(const query of [choose(queries),choose(words)]){
        equal('search',{query},key+' '+query);r.searchQueries++;
      }
      for(const end of [idFrom,idTo,pick(paths.length)]) {
        equal('trace',{id,end},key);r.traceQueries++;
      }
      r.updates++;
    }
    const report=command('refresh-many',...[...selected].map(i=>paths[i]));
    assert.equal(report.updated,4);assert.equal(report.revision,batch+2);
    r.writes[report.index]=(r.writes[report.index]||0)+1;
    assert.equal(command('verify').verified,true);
    r.verifiedRevisions++;
    const query=choose(queries);
    assert.deepEqual(command('search',query).hits.map(h=>h.path),cold('search',{query}).map(i=>paths[i]));
    r.committedSearches++;
    const id=pick(paths.length), expected=cold('inspect',{id});
    const actual=command('links',paths[id]);
    assert.deepEqual(actual.links,expected.links.map(l=>({target:l.target,line:l.line,quote:l.quote,
      candidates:l.matches.length,path:l.matches.length===1?paths[l.matches[0]]:null})));
    assert.deepEqual(actual.backlinks,expected.back.map(b=>({source:paths[b.id],line:b.line,quote:b.quote})));
    r.committedLinks++;
    assert.deepEqual(command('trace',paths[idFrom],paths[idTo]).hops,route(cold('trace',{id:idFrom,end:idTo})));
    r.committedRoutes++;
    const {rev,idFrom:start,idTo:end,hops}=batch%3===2?choose(prior):prior.at(-1);
    const saved=command('trace',paths[start],paths[end],String(rev),'--indexed');
    assert.deepEqual(saved.hops,hops,'past revision '+rev+' at '+(batch+2));
    r.methods[saved.method]=(r.methods[saved.method]||0)+1;
    r.historicalRoutes++;
    r.batches++;
  }
  assert(r.writes.full>0&&r.writes.incremental>0&&r.methods.replay>0&&r.methods.overlay>0);
  totals.stress=r;
}
if(process.argv.includes('--stress')){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'brane-groups-'));
  try {batches(tmp)}
  finally {fs.rmSync(tmp,{force:true,recursive:true})}
}
console.log(JSON.stringify(totals));

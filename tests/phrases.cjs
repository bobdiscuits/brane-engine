// node tests/phrases.cjs Brane-Preview.html /path/to/the/corresponding/brane-store
// Add --browser with optional --varied tests/dispatches.cjs to check the UI.
// Only use trusted local executables and HTML.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {execFileSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const digest = b => require('node:crypto').createHash('sha256').update(b).digest('hex');
const [pageFile, cli, ...flags] = process.argv.slice(2);
const html = fs.readFileSync(pageFile);
const wasm = Buffer.from(html.toString().match(/decodeBytes\('(AGFzbQ[A-Za-z0-9+/=]+)'/)[1],'base64');
const api = new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports;
function call(op,args){
  const buf = Buffer.from(JSON.stringify({op,...args}));
  const at = api.prepare(buf.length);
  new Uint8Array(api.memory.buffer,at,buf.length).set(buf);
  const out = api.dispatch();
  const r = JSON.parse(Buffer.from(api.memory.buffer,out,api.length()).toString());
  if (r?.error) throw Error(r.error);
  return r;
}
const report = {html:digest(html),wasm:digest(wasm),store:digest(fs.readFileSync(cli)),revisions:0,wasmSearches:0,
  comparedPages:0,readRequests:0,browser:[],varied:[]};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'phrase-test-'));
const db = path.join(tmp,'terms.db'), folder = path.join(tmp,'input');
const index=(op,...args)=>JSON.parse(execFileSync(cli,[op,db,...args.map(String)],{timeout:20000}));
const read=request=>JSON.parse(execFileSync(cli,['read-request'],{
  input:JSON.stringify({database:db,request}),timeout:20000
}));
const initial = [
  ['A.md','Violet trestle, with #red/one\n\nnaïve 東京\npath:lane #literal.'],
  ['B.md','trestle violet #red/one\n\nnaïve separate 東京.'],
  ['C.md','Violet iron trestle #red/two'],
  ['Case files/D.md','Violet  trestle\n\n#red/three'],
  ['Case files/E.md','violet trestle, with #blue\n\nstar ☾ trail'],
  ['F.md','literal "violet remainder\n\npath:hidden and #prefix'],
  ['G.md','literal "violet"x\n\nthree   spaces'],
  ['H.md','first line\nsecond line #blue'],
  ['Z Violet trestle.md','Other text #blue']
];
const many = Array.from({length:85},(_,i)=>['Item'+String(i).padStart(2,'0')+'.md','all ranks more']);
const sorted=arr=>arr.map(([path,text])=>({path,text})).sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path)));
const base=sorted([...initial,...many]);
const states=[base];
for(const changes of [
  [['A.md','violet no longer trestle #red'],['B.md','VIOLET TRESTLE #red'],['Item40.md','a different body']],
  [['B.md',null],['Case files/E.md','almost violet trestle #blue'],['I.md','violet trestle']],
  [['B.md','Violet trestle #red'],['A.md',initial[0][1]],['Item40.md','all ranks more']],
]){
  const m=new Map(states.at(-1).map(f=>[f.path,f.text]));
  for(const [p,t] of changes) t===null?m.delete(p):m.set(p,t);
  states.push(sorted([...m]));
}
// Hand-written expectations for mixed filters, quoting and fallback.
const named = [
  ['"VIOLET trestle"',['Z Violet trestle.md','A.md','Case files/E.md']],
  ['path:"Case files" "violet trestle"',['Case files/E.md']],
  ['path:"CASE FILES" #red',['Case files/D.md']],
  ['"violet  trestle"',['Case files/D.md']],
  ['"violet trestle" #red',['A.md']],
  ['"violet trestle" #blue',['Case files/E.md','Z Violet trestle.md']],
  ['"naïve 東京"',['A.md']],
  ['"STAR ☾ TRAIL"',['Case files/E.md']],
  ['"path:lane" "#literal"',['A.md']],
  ['"violet"x',['G.md']],
  ['"violet',['F.md','G.md']],
  ['"first line second line"',[]],
  ['violet trestle #red',['A.md','B.md','C.md','Case files/D.md']],
  ['"violet trestle" "naïve 東京"',['A.md']],
  ['"three   spaces"',['G.md']],
];
function expected(files,needle){
  const priority = files.filter(f=>f.path.toLowerCase().includes(needle));
  const rest = files.filter(f=>!priority.includes(f)&&f.text.toLowerCase().includes(needle));
  return [...priority,...rest].map(f=>f.path);
}
function prove(){
  fs.mkdirSync(folder);
  for (const [i,files] of states.entries()){
    for (const f of states[i-1]||[]) if (!files.some(a=>a.path===f.path)) fs.unlinkSync(path.join(folder,f.path));
    for(const f of files){
      const x=path.join(folder,f.path);
      fs.mkdirSync(path.dirname(x),{recursive:true});
      fs.writeFileSync(x,f.text);
    }
    index('import',folder);
    assert.equal(index('verify').revision,i+1);
  }
  for (const [i,files] of states.entries()){
    const rev=i+1;
    report.revisions++;
    const specs = i===0?[...named]:[];
    for(const word of ['violet trestle','all ranks','iron trestle','star ☾','naïve 東京','path:lane'])
      specs.push(['"'+word+'"',expected(files,word)]);
    call('load',{files});
    for(const [query,want] of specs){
      const actual=call('search',{query}).map(id=>files[id].path);
      assert.deepEqual(actual,want,JSON.stringify({rev,query,actual,want}));
      report.wasmSearches++;
      for(let offset=0;offset<=want.length+2;offset+=7){
        const full=index('search-at',rev,query,7,offset);
        const fast=index('search-at',rev,query,7,offset,'--indexed');
        assert.deepEqual(full.hits.map(h=>h.path),want.slice(offset,offset+7),JSON.stringify({rev,query,offset,full}));
        assert.equal(full.more,offset+7<want.length);
        assert.deepEqual(full.hits,fast.hits);
        assert.equal(full.more,fast.more);
        if (rev<states.length) assert.equal(fast.method,'historical-overlay');
        report.comparedPages++;
      }
      for(let offset=0;offset<=want.length;offset+=40){
        const r=read({op:'search',query,revision:rev,offset});
        assert.equal(r.view,rev);
        assert.deepEqual(r.hits.map(h=>h.path),want.slice(offset,offset+40));
        assert.equal(r.more,offset+40<want.length);
        report.readRequests++;
      }
    }
  }
  call('load',{files:base});
  for(let i=0;i<32;i++){
    const text=i%2?'violet trestle':'trestle violet';
    call('put',{id:0,file:{path:base[0].path,text}});
    assert.equal(call('search',{query:'"violet trestle"'}).includes(0),!!(i%2));
  }
  report.liveEdits=32;
}
async function browser(){
  const {chromium}=require('playwright');
  const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{
    const page=await b.newPage({offline:true});
    page.setDefaultTimeout(5000);
    const issues=[];
    page.on('pageerror',e=>issues.push(e.message));
    page.on('request',r=>{ if (!/^(file|data|blob):/.test(r.url())) issues.push('External URL'); });
    await page.goto(pathToFileURL(path.resolve(pageFile)).href);
    await page.waitForSelector('#md h1');
    const show=docs=>page.evaluate(rows=>load(rows,'snapshot','Phrase checks'),docs);
    async function check(q,count){
      await page.fill('#q',q);
      await page.waitForFunction(n=>Number(document.querySelector('#count').textContent.replaceAll(',',''))===n,count);
      const rows=await page.locator('#files .note').evaluateAll(els=>els.map(e=>e.title));
      assert.equal(rows.length,count,q);
      return rows;
    }
    await show(base);
    for(const [q,want] of named){
      assert.deepEqual(await check(q,want.length),want,q);
      report.browser.push([q,want.length]);
    }
    if(flags.includes('--varied')){
      const data=JSON.parse(execFileSync(process.execPath,[flags[flags.indexOf('--varied')+1],'--json'],{maxBuffer:8*1024*1024}));
      assert.equal(data.length,1280);
      await show(data);
      for(const [q,count] of [['violet trestle',3],['"violet trestle"',1],['"trestle violet"',1]]){
        const titles=await check(q,count);
        if(q.startsWith('"'))assert.ok(titles[0].includes(q.startsWith('"violet')?'Work-0000':'Work-0001'),titles[0]);
        report.varied.push([q,count]);
      }
    }
    assert.deepEqual(issues,[]);
  }finally{await b.close()}
}
(async()=>{
  try{
    prove();
    if(flags.includes('--browser'))await browser();
    console.log(JSON.stringify({...report,status:'PASS'}));
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});

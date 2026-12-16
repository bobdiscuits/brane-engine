// Synthetic edits in an offline, disposable Brave or Chromium profile.
// node tests/edit-live.cjs current.html [prior.html]
'use strict';
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');

async function run(browser, path, check) {
  const p=await browser.newPage({offline:true,viewport:{width:1320,height:820}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
  await p.goto(pathToFileURL(path).href);
  await p.waitForSelector('#md .bp-card[data-wave=ready]');
  await p.evaluate(()=>{
    const corpus=Array.from({length:6100},(_,id)=>({
      path:'Set/R'+String(id).padStart(4,'0')+'.md',
      text:'# Entry '+id+'\n\n'+'Light rain and clear skies. '.repeat(50)+'\n[[R0003]]\n'
    }));
    load(corpus,'snapshot','Edit test');
    go(0,'edit');
    editor.value+='needle';
  });
  if(check) {
    const results=await p.evaluate(async()=>{
      let calls=0;
      const old=dispatch;
      dispatch=(op,args)=>{if(op==='put')calls++;return old(op,args)};
      const input=(value,props={})=>{
        editor.value=value;
        editor.dispatchEvent(new InputEvent('input',{data:value.slice(-1),bubbles:true,...props}));
      };
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const frames=async()=>{await frame();await frame()};
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      const count=()=>Number($('#count').textContent);
      const query=s=>{q.value=s;q.dispatchEvent(new Event('input'))};
      query('lastonly');
      for(let i=0;i<36;i++)input('burst '+i);
      input('lastonly [[R0002]]');
      const before=calls;
      await frames();
      const after=[calls,count(),details.links[0].matches[0]];
      query('nearzero');
      input('nearzero');
      query('nearzero');
      const early=count();
      await frames();
      const beforeCompose=calls;
      editor.dispatchEvent(new CompositionEvent('compositionstart'));
      input('に[[',{isComposing:true});
      await wait(160);
      const interim=[calls===beforeCompose,dialog.open];
      input('日本語',{isComposing:true});
      editor.dispatchEvent(new CompositionEvent('compositionend',{data:'日本語'}));
      await frames();
      const completed=[calls-beforeCompose,rust('search',{query:'日本語'}).length];
      input('x'.repeat(66000)+'\n[[R0002]]');
      await frame();
      const batched=!!files[0].pending;
      await wait(180);
      const large=!files[0].pending && details.links[0].matches[0]===2;
      input('previous-note-target [[R0001]]');
      go(1,'edit');
      await wait(150);
      const nav=[current,details.links[0].matches[0],rust('search',{query:'previous-note-target'})];
      input('before switch');
      load([{path:'Fresh.md',text:'fresh start'}],'snapshot','Switch check');
      await wait(150);
      const clean=[files.length,files[0].path,details.words,rust('search',{query:'switch'}).length];
      return {before,after,early,interim,completed,batched,large,nav,clean};
    });
    assert.deepEqual(results,{before:0,after:[1,1,2],early:1,interim:[true,false],completed:[1,1],
      batched:true,large:true,nav:[1,3,[0]],clean:[1,'Fresh.md',2,0]});
    assert.deepEqual(errors,[]);
    console.log('PASS one flush per burst, immediate search, composition, long-note batching, navigation and clean switch');
    await p.context().close();
    return;
  }
  const timings=[];
  for(let i=0;i<24;i++){
    const query='needle'+(i%2);
    await p.fill('#q',query);
    assert.equal(await p.locator('#count').innerText(),'0');
    await p.focus('#editor');
    await p.evaluate(first=>editor.setSelectionRange(editor.value.length-(first?0:1),editor.value.length), i===0);
    await p.evaluate(()=>{
      const startEvent=new Promise((resolve,reject)=>{
        function start(e) {
          if(!e.isTrusted) return reject(Error('Untrusted keypress'));
          const t=performance.now();
          const frame=()=>{
            const elapsed=performance.now()-t;
            if(elapsed>1600) return reject(Error('Timed out'));
            if($('#count').textContent==='1' && $('#files .note')?.textContent.includes('R0000'))
              return resolve(elapsed);
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }
        editor.addEventListener('keydown',start,{capture:true,once:true});
      });
      window.latency=startEvent;
    });
    await p.keyboard.press(String(i%2));
    const ms=await p.evaluate(()=>window.latency);
    if(i>=4)timings.push(ms);
  }
  assert.deepEqual(errors,[]);
  const values=[...timings].sort((a,b)=>a-b);
  console.log(JSON.stringify({sha256:createHash('sha256').update(readFileSync(path)).digest('hex'),timings,
    median:(values[9]+values[10])/2,p95:values[18],max:values[19]}));
  await p.context().close();
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    await run(browser,process.argv[2],true);
    if(process.argv[3]) {
      await run(browser,process.argv[3],false);
      await run(browser,process.argv[2],false);
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

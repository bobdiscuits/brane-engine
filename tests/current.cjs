// Offline integration tests for the standalone release. Uses disposable browser profiles.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {readFile} = require('node:fs/promises');
const url = pathToFileURL(process.argv[2] || 'Brane.html').href;

(async()=>{
 const browser = await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
   args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 const errors = [];
 const context = () => browser.newContext({offline:true,viewport:{width:1440,height:860}});
 async function open(ctx) {
   const p = await ctx.newPage();
   p.setDefaultTimeout(4000);
   p.on('request',r=>{if(/^https?:/.test(r.url())) errors.push(r.url())});
   p.on('pageerror',e=>errors.push(e.message));
   await p.goto(url);
   await p.waitForSelector('#md .bp-card[data-wave=ready]');
   return p;
 }
 async function until(test) {
   for(let i=0;i<90;i++){
     if(await test()) return;
     await new Promise(resolve=>setTimeout(resolve,35));
   }
   throw Error('Timeout '+test);
 }
 async function download(p,selector) {
   const [d]=await Promise.all([p.waitForEvent('download'),p.click(selector)]);
   return readFile(await d.path());
 }
 try {
   const ctx=await context();
   let p=await open(ctx);
   const click=s=>p.click(s), mode=m=>click('.modes [data-mode='+m+']');
   await click('[data-do=focus]');
   assert(!await p.isVisible('#left'));
   await p.keyboard.press('Escape');
   assert(await p.isVisible('#left'));
   await p.keyboard.press('Control+p');
   await p.fill('#quick input','Glass Tide.mp3');
   await p.keyboard.press('Enter');
   await p.waitForSelector('#md .bp-seek:enabled');
   assert.equal(await p.innerText('#md h1'),'Glass Tide');
   await click('[data-do=back]');
   await mode('graph');
   assert.equal(await p.locator('.bm-segment').count(),4);
   await click('[data-zoom=in]');
   await click('.bm-direct');
   assert.equal(await p.locator('.network .node:visible').count(),9);
   await mode('read');await mode('graph');
   assert.equal(await p.innerText('[data-zoom=reset]'),'125%');
   assert.equal(await p.locator('.network .node:visible').count(),9);
   await click('.bm-route');
   await click('.bm-sources');
   assert.equal(await p.locator('.evidence').count(),4);
   assert.match((await download(p,'[data-do=outline]')).toString(),/Album · Low Water/);
   await click('[data-cite="0"]');
   await click('[data-do=mapTrail]');
   await click('.bm-sources');
   for (const button of ['brief','outline']) {
     const draft=(await download(p,'[data-do='+button+']')).toString();
     assert.match(draft,/Side B.md · line 10/);
     assert.match(draft,/#t=6.50/);
   }
   console.log('PASS focus, command switching, camera, Direct, route, Trace, outline');

   await click('#files [title="Recordings/Side B.md"]');
   await click('#md .musicLink');
   await p.waitForSelector('#md .bp-seek:enabled');
   await until(async()=>Math.abs(await p.evaluate(()=>playerTime(current))-6.50)<.04);
   await click('#md .bp-mark');
   await p.press('#md .bp-seek','Shift+ArrowRight');
   await p.press('#md .bp-seek','Shift+ArrowRight');
   await click('#md .bp-mark');
   assert.match(await p.innerText('.bp-loop'),/0:06.50.*0:07.00/);
   await click('.bp-play');
   await p.waitForTimeout(820);
   const t=await p.evaluate(()=>playerTime(current));
   assert(t>=6.49 && t<7.05,'loop time '+t);
   await click('.bp-play');
   await click('.bp-stamp');
   const stamp=await p.inputValue('#create input')+'.md';
   await click('#create button');
   await p.keyboard.insertText('Check the sleeve 🎧');
   const note=await p.inputValue('#editor');
   assert.match(note,/#t=6.50,7.00/);
   const zip=await download(p,'#vaultBackup');
   const snap=await open(await context());
   await snap.setInputFiles('#zipPicker',{name:'Lab.zip',mimeType:'application/zip',buffer:zip});
   await snap.click('#files [title="'+stamp+'"]');
   await snap.click('#md .musicLink');
   await snap.waitForSelector('.bp-loop:visible');
   assert.match(await snap.innerText('.bp-loop'),/0:06.50.*0:07.00/);
   const bad=Buffer.from(zip);
   bad[85]^=1;
   await snap.setInputFiles('#zipPicker',{name:'Bad.zip',mimeType:'application/zip',buffer:bad});
   await until(async()=>(await snap.innerText('#toast')).includes('could not be opened'));
   assert.equal(await snap.innerText('#md h1'),'Glass Tide');
   console.log('PASS timestamp, loop boundary, Unicode draft, archive reimport, corrupt ZIP refusal');

   await until(async()=>await p.innerText('#recovery')==='Checkpoint');
   await p.close();
   p=await open(ctx);
   await click('#recovery');
   await click('[data-review="0"]');
   assert.equal(await p.innerText('#recoverPanel pre:first-of-type >> nth=0'),note);
   await click('#copyDraft');
   assert.equal(await p.inputValue('#editor'),note);
   assert.match(await p.evaluate(()=>files[current].path),/^Recovered\//);
   await p.evaluate(()=>editor.setSelectionRange(4,8));
   await mode('read');await mode('edit');
   assert.deepEqual(await p.evaluate(()=>[editor.selectionStart,editor.selectionEnd]),[4,8]);
   await click('#editing [data-do=save]');
   await until(()=>p.evaluate(()=>!changed()));
   const peer=await open(ctx);
   await p.fill('#editor','Independent draft');
   await click('#editing [data-do=save]');
   await peer.click('.modes [data-mode=edit]');
   await peer.fill('#editor','Second tab draft');
   await peer.click('#editing [data-do=save]');
   await peer.waitForSelector('#dialog[open]');
   assert.match(await peer.innerText('#dialog'),/another tab/);
   console.log('PASS interrupted tab, copy recovery, caret, save and multi-tab conflict');

   // Keep real folders out of tests. Only the picker is substituted.
   // file: lacks an OPFS sandbox. Fulfill this test origin in memory, offline.
   const disk = await (await context()).newPage();
   disk.setDefaultTimeout(4000);
   disk.on('pageerror',e=>errors.push(e.message));
   await disk.route('https://brane.test/',r=>r.fulfill({body:readHTML,contentType:'text/html'}));
   const readHTML = await readFile(new URL(url));
   await disk.goto('https://brane.test/');
   await disk.waitForSelector('#md h1');
   await disk.evaluate(async()=>{
     const root = await navigator.storage.getDirectory();
     const dir = await root.getDirectoryHandle('Testing',{create:true});
     window.showDirectoryPicker = async()=>dir;
     window.fixture = await dir.getFileHandle('Alpha.md',{create:true});
     window.writeFixture = async text=>{
       const stream=await window.fixture.createWritable();
       await stream.write(text);await stream.close();
     };
     await writeFixture('Original');
   });
   await disk.click('[data-do=open]');
   await disk.waitForSelector('#files [title="Alpha.md"]');
   await disk.click('.modes [data-mode=edit]');
   for (const text of ['Version one','Version two','Version three','Version four']){
     await disk.fill('#editor',text);
     await until(async()=>await disk.innerText('#recovery')==='Checkpoint');
   }
   await disk.evaluate(()=>writeFixture('Revised externally'));
   await disk.click('#editing [data-do=save]');
   await disk.waitForSelector('#dialog[open]');
   assert.match(await disk.innerText('#dialog'),/disk copy changed/);
   await disk.keyboard.press('Escape');
   await disk.click('#recovery');
   await disk.click('[data-review="0"]');
   await disk.waitForSelector('#recoverPanel select');
   assert.equal(await disk.locator('#recoverPanel option').count(),3);
   await disk.selectOption('#recoverPanel select','2');
   await disk.click('#copyDraft');
   await disk.waitForSelector('#dialog[open]',{state:'hidden'});
   assert.equal(await disk.inputValue('#editor'),'Version two');
   assert.equal(await disk.evaluate(()=>window.fixture.getFile().then(f=>f.text())),'Revised externally');
   assert.equal(await disk.evaluate(()=>files.find(f=>f.path==='Alpha.md').text),'Version four');
   console.log('PASS three-version history, external conflict, original preserved in private storage');

   const denied=await context();
   await denied.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('no','SecurityError')}}));
   const blocked=await open(denied);
   await blocked.click('.modes [data-mode=edit]');
   await blocked.fill('#editor','Keep in memory');
   await until(async()=>await blocked.innerText('#recovery')==='Unavailable');
   assert.equal((await download(blocked,'#editing [data-do=export]')).toString(),'Keep in memory');
   console.log('PASS storage denial with Markdown export');

   p=await open(await context());
   await p.evaluate(()=>load(Array.from({length:5000},(_,i)=>({path:'D/Item '+i+'.md',text:'# Item '+i})),'snapshot','Large'));
   assert(await p.locator('#files .note').count()<100);
   await p.press('#files .note:visible >> nth=0','End');
   await p.keyboard.press('Enter');
   assert.equal(await p.innerText('#md h1'),'Item 4999');
   await p.fill('#q','Item 1234');await p.press('#q','Enter');
   assert.equal(await p.innerText('#md h1'),'Item 1234');
   await p.fill('#q','');await click('.branch');assert.equal(await p.locator('#files .note').count(),0);
   await click('.branch');await p.fill('#q','item');await p.press('#q','ArrowDown');await p.press('#q','ArrowDown');await p.press('#q','Enter');
   assert.equal(await p.innerText('#md h1'),'Item 1');
   console.log('PASS virtual tree last item, collapse and keyboard search');
   await ctx.close();
   const devices=[[320,640],[390,844],[740,560],[981,680],[1201,730],[1380,800],[1512,811],[1728,1100]];
   const look=await context();
   p=await open(look);
   await click('[data-do=theme]');
   const cards=p.locator('.paletteCard');
   assert.equal(await cards.count(),12);
   for(const card of await cards.all()) {
     await card.click();
     assert.equal(await p.getAttribute('body','data-theme'),await card.locator('input').getAttribute('data-palette'));
   }
   await click('#appearancePanel [data-do=close]');
   await p.emulateMedia({ reducedMotion:'reduce' });
   const report=[];
   for (const [width,height] of devices) {
     await p.setViewportSize({width,height});
     for(const view of ['read','edit','graph','trace']){
       await mode(view);
       if(view==='edit' && !await p.isVisible('#editPreview')) await click('#togglePreview');
       const overflow=await p.evaluate(()=>[...document.querySelectorAll('body,main,#toolbar,footer,#reading,.bp-body,.traceinner,#editing,.editbar,.bm-filters')].filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+2).map(e=>e.id||e.className));
       if (overflow.length) report.push({width,view,overflow});
     }
   }
   assert.deepEqual(report,[]);
   assert.deepEqual(errors,[]);
   console.log('PASS 32 viewport/view layouts, 12 palettes, reduced motion, zero page errors or HTTP requests');
 } finally { await browser.close(); }
})().catch(e=>{ console.error(e);process.exitCode=1; });

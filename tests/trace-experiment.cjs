// node tests/trace-experiment.cjs <trusted local HTML> [screenshot directory]
'use strict';
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
   args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 const errors=[];
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1366,height:810},reducedMotion:'reduce'});
  p.setDefaultTimeout(4700);
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(pathToFileURL(process.argv[2]).href);
  const click=s=>p.locator(s).first().click();
  const shot=async name=>{
    if(!process.argv[3])return;
    await p.waitForTimeout(240);
    await p.screenshot({path:process.argv[3]+'/'+name+'.png'});
  };
  await p.waitForSelector('#md .bp-card[data-wave=ready]');
  await shot('reader');
  const text=await p.evaluate(()=>files.map(f=>f.text));
  assert.match(await p.innerText('.rt-invite'),/Side B/);
  await click('.rt-invite');
  await shot('trace');
  assert.equal(await p.locator('.evidence').count(),4);
  assert.match(await p.innerText('.rt-box'),/Shared album · Low Water/);
  await p.locator('#rt-try').press('Enter');
  await shot('alternative');
  assert.match(await p.innerText('.rt-box'),/Shared artist · Mara Vale/);
  assert.equal(await p.locator('#rt-reset:focus').count(),1);
  const exportBody=async id=>{
    const event=p.waitForEvent('download');
    await click('[data-do='+id+']');
    const download=await event;
    return fs.readFileSync(await download.path(),'utf8');
  };
  for(const id of ['outline','brief']){
    const body=await exportBody(id);
    assert.match(body,/Route excludes .*Low Water/);
    assert.match(body,/Artist · Mara Vale/);
    assert.doesNotMatch(body,/> Album · Low Water/);
  }
  await click('[data-do=mapTrail]');
  await shot('alternative-map');
  assert.match(await p.innerText('.bm-trail'),/Without Low Water/);
  assert.match(await p.innerText('.bm-trail'),/Mara Vale/);
  assert.equal(await p.locator('.bm-segment').count(),4);
  await click('.bm-sources');
  await click('#rt-reset');
  assert.match(await p.innerText('.rt-box'),/Shared album/);
  assert.deepEqual(await p.evaluate(()=>files.map(f=>f.text)),text);
  assert.doesNotMatch(await exportBody('brief'),/Route excludes/);
  for(const [width,height] of [[1040,670],[820,760],[390,740],[320,640]]){
    await p.setViewportSize({width,height});
    await shot('mobile-'+width);
    const errors=await p.evaluate(()=>[...document.querySelectorAll('#trace,.traceinner,.rt-box,.rt-choice,.traceinner .row')]
      .filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className));
    assert.deepEqual(errors,[],width+' overflow '+errors.join(','));
  }
  await p.setViewportSize({width:1366,height:810});
  await p.evaluate(()=>{
    const rows=Array.from({length:1200},(_,i)=>({path:'Chain/'+i+'.md',text:''}));
    rows[0].text='[[1]]';rows[1].text='[[1199]]';
    load(rows,'snapshot','Synthetic');
  });
  assert.equal(await p.locator('.rt-invite').count(),0);
  await click('#toolbar [data-mode=trace]');
  assert.equal(await p.locator('#to option').count(),101);
  await click('#rt-try');
  assert.match(await p.innerText('.rt-box'),/No remaining route/);
  assert.equal(await p.locator('#trace [data-do=brief]').count(),0);
  await click('#rt-reset');
  assert.equal(await p.locator('.evidence').count(),2);
  await p.fill('.rt-search','Chain/878.md');
  await p.press('.rt-search','Enter');
  assert.equal(await p.inputValue('#to'),'878');
  assert.match(await p.innerText('#trace'),/No link path/);
  assert.deepEqual(errors,[]);
  console.log('PASS sample album → artist → restore, mapped path, both exports, cut vertex, bounded search, narrow widths and zero network requests.');
 }catch(err){console.log('Errors',errors);throw err}
 finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

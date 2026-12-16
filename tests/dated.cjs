'use strict';
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url'), {resolve}=require('node:path');
const assert=require('node:assert/strict');
const [file,zip,shots]=process.argv.slice(2);
const {privateOutput}=require('./private-output.cjs');
(async()=>{
 const save=shots?await privateOutput(shots):null;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,
   args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 try {
  const p=await browser.newPage({offline:true,viewport:{width:1410,height:1120}});
  const errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Network request');});
  await p.goto(pathToFileURL(resolve(file)).href);
  await p.waitForSelector('#md h1');
  await p.fill('#q','test');
  const snapshot=()=>p.evaluate(()=>[files.map(f=>[f.path,f.text]),current,changed(),$('#q').value]);
  const before=await snapshot();
  for(const phase of ['Verifying files','Reading notes','Building index']){
    await p.evaluate(phase=>{
      window.stopped=false;
      const observe=new MutationObserver(()=>{
        if($('#zipPhase').textContent!==phase)return;
        observe.disconnect();
        if(phase==='Reading notes')$('#zipProgress').dispatchEvent(new Event('cancel',{cancelable:true}));
        else $('#zipCancel').click();
        window.stopped=true;
      });
      observe.observe($('#zipPhase'),{childList:true});
    },phase);
    await p.setInputFiles('#zipPicker',resolve(zip));
    await p.waitForFunction(()=>window.stopped&&!busy&&!$('#zipProgress').open);
    assert.deepEqual(await snapshot(),before);
  }
  await p.setInputFiles('#zipPicker',resolve(zip));
  await p.waitForFunction(()=>files.length===8&&!busy&&files[current].path==='Alerts/T-103.md');
  const input=()=>p.evaluate(()=>files.map(f=>[f.path,f.text]));
  const original=await input();
  await p.click('#toolbar [data-mode="trace"]');
  assert.equal(await p.locator('#to option:checked').evaluate(e=>files[Number(e.value)].path),'Tickets/T-201.md');
  assert.match(await p.innerText('.rt-box'),/Long render/);
  await p.click('#rt-try');
  assert.match(await p.innerText('#trace'),/K8/);
  await p.click('#dt-dated');
  const status=()=>p.getAttribute('.dt-review','data-verdict');
  assert.equal(await status(),'connected');
  assert.match(await p.innerText('.dt-result'),/Orbit/);
  assert.match(await p.innerText('.dt-late'),/day 31/);
  assert.equal(await p.locator('#trace [data-do="outline"]').count(),0);
  assert.equal(await p.locator('[data-source]').count(),4);
  assert(await p.evaluate(()=>Array.from(document.querySelectorAll('.dt-citation')).every(el=>{
    const {source,line}=el.querySelector('[data-source]').dataset;
    return files[source].text.split('\n')[Number(line)-1]===el.querySelector('code').textContent;
  })));
  const shot=async name=>{
    if(!save)return;
    await p.locator('#toast').waitFor({state:'hidden',timeout:11000});
    await save(name+'.png',await p.screenshot());
  };
  await shot('retrospective');
  const day=async n=>{await p.fill('#dt-day',String(n));await p.press('#dt-day','Enter');};
  await day(28);
  assert.equal(await status(),'different');
  assert.match(await p.innerText('.dt-review'),/Terra/);
  assert.doesNotMatch(await p.innerText('.dt-review'),/known=31|K8|corrects=23/);
  await shot('day28');
  await day(27);assert.equal(await status(),'unknown');
  await day(31);assert.equal(await status(),'connected');
  await p.setViewportSize({width:390,height:790});
  assert(await p.locator('#trace').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await shot('phone');
  await p.click('#dt-all');
  assert.match(await p.innerText('#trace'),/K8/);
  await p.click('#rt-reset');
  assert.match(await p.innerText('.rt-box'),/Long render/);
  assert.deepEqual(await input(),original);
  await p.click('#dt-dated');
  await p.locator('.dt-sides article:first-child [data-source]').last().click();
  await p.waitForFunction(()=>mode==='edit'&&files[current].path==='Inventory/Unit K6.md');
  assert.equal(await p.evaluate(()=>editor.value.slice(editor.selectionStart,editor.selectionEnd)),
    '@fact from=23 through=28 known=31 corrects=23 [[Families/Orbit]]');
  assert.deepEqual(errors,[]);
  console.log('PASS dated and unrestricted routes, incident cutoff, late correction, citations, mobile and source opening');
 }catch(e){console.error(e);process.exitCode=1;}finally{await browser.close();}
})();

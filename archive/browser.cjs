// Test the bundled static view in a headless process with the real read-only
// Rust transport. No Apple UI, desktop actions or listening server required.
'use strict';
const { chromium }=require('playwright');
const { pathToFileURL }=require('node:url');
const fs=require('node:fs'), os=require('node:os'),path=require('node:path');
const {spawnSync,spawn}=require('node:child_process'), assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const [app,shots]=process.argv.slice(2);
const resources=path.resolve(app,'Contents/Resources');
const tool=path.resolve(app,'Contents/MacOS/brane-store');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'brane-archive-test-'));
const sample=path.join(tmp,'Demo.db'), wide=path.join(tmp,'Index.db'), vault=path.join(tmp,'vault');
const cases=path.join(tmp,'Cases.db');
const a=(...args)=>{const p=spawnSync(tool,args);assert.equal(p.status,0,String(p.stderr));};
const read=(database,request)=>new Promise((resolve,reject)=>{
  const worker=spawn(tool,['read-request'],{stdio:['pipe','pipe','ignore']});
  const output=[];
  worker.stdout.on('data',b=>output.push(b));
  worker.on('close',s=>s?reject(Error('Read failed')):resolve(Buffer.concat(output).toString()));
  worker.stdin.end(JSON.stringify({database,request}));
});
const make=()=>{
  a('restore',sample,path.join(resources,'Saltglass.jsonl'));
  a('restore',cases,path.join(resources,'Cases.jsonl'));
  fs.mkdirSync(vault);
  for(let i=0;i<90;i++)fs.writeFileSync(path.join(vault,'Volume '+String(i).padStart(2,'0')+'.md'),
    '# Volume '+i+'\n\n[[Main]]\nWaterfall record '+i);
  fs.writeFileSync(path.join(vault,'Main.md'),'# A record\n\n<img src="external" onerror="bad()">\n\n'+
    'Observation.\n'.repeat(346)+'[[Volume 42]] end of long note\n'+'🌙'.repeat(40000)+' sentinel');
  a('import',wide,vault);
  fs.writeFileSync(path.join(vault,'Single.md'),'# Later\n\n[[Main]]\n');
  a('import',wide,vault);
};
(async()=>{
  make();
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const page=await browser.newPage({offline:true,viewport:{width:1270,height:810},deviceScaleFactor:1});
    page.setDefaultTimeout(5000);
    const issues=[];
    let ticket=0, db, delayed=0, requests=0, pauseNextTrace=false;
    page.on('pageerror',e=>issues.push(e.message));
    page.on('request',r=>{if(!r.url().startsWith('file:'))issues.push('External request')});
    page.on('console',m=>{if(m.type()==='error')issues.push(m.text().slice(0,100))});
    await page.exposeFunction('invokeTest',async raw=>{
      const cmd=JSON.parse(raw);
      requests++;
      if(cmd.op==='sample'||cmd.op==='open'||cmd.op==='cases'){
        db=cmd.op==='cases'?cases:cmd.op==='sample'?sample:wide;
        return {ticket:String(++ticket), sample:db!==wide, stats:await read(db,{op:'stats'})};
      }
      assert.equal(cmd.ticket,String(ticket));
      delete cmd.ticket;
      const pause = pauseNextTrace && cmd.op==='trace';
      if(pause)pauseNextTrace=false;
      const text=await read(db,cmd);
      if(pause){delayed++;await delay(600);}
      if(cmd.query==='1911'||cmd.path==='Volume 05.md'&&cmd.op==='show'){
        delayed++;await delay(425);
      }
      return text;
    });
    await page.addInitScript(()=>Object.defineProperty(window,'webkit',{value:{messageHandlers:{archive:{postMessage:m=>window.invokeTest(m)}}}}));
    await page.goto(pathToFileURL(path.join(resources,'Reader.html')).href);
    const ready=()=>page.waitForSelector('body[data-ready=yes]');
    const click=id=>page.click('#'+id);
    const wait=(id,t)=>page.waitForFunction(([id,t])=>document.getElementById(id).textContent.includes(t),[id,t]);
    const has=(id,t)=>page.locator('#'+id).evaluate((e,t)=>e.textContent.includes(t),t);
    const shot=async name=>{
      if(shots){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,name+'.png')});}
    };
    const area=async()=>{
      const spills=await page.evaluate(()=>['body','header','#rail','#time','.reading','.inspector','#side','#document',
          '#results','#page','.filebar','.actions','.docfoot'].filter(selector=>{
            const el=document.querySelector(selector);
            return el.scrollWidth>el.clientWidth+1
          }));
      assert.deepEqual(spills,[]);
    };
    await ready();
    await wait('route','Guide 1954');
    assert.equal(await page.locator('#results button').count(),4);
    await area();await shot('archive');
    for (const [width,height] of [[1512,888],[1060,680],[930,615],[820,550]]){
      await page.setViewportSize({width,height});
      await area();
      if(width===820)await shot('archive-small');
    }
    await page.setViewportSize({width:1270,height:810});
    await page.keyboard.press('[');await ready();
    await wait('route','Guide 1926');
    assert.ok(!await has('route','1954') && !await has('page','1912'));
    assert.equal(await page.locator('#results button').count(),3);
    assert.ok(await page.locator('#nearby').isDisabled());
    await page.locator('#route [data-line]').last().click();
    await wait('filename','Bridge.md');
    await page.waitForSelector('#page [aria-current=location]');
    assert.ok(await has('page','Guide 1926'));
    await page.keyboard.press('Control+f');
    await page.keyboard.type('1911');
    await page.waitForFunction(()=>document.querySelector('#resultStatus').textContent.includes('Searching'));
    await delay(155);
    await page.fill('#search','1912');
    await wait('resultStatus','No matches');
    await delay(480);
    assert.equal(await page.locator('#results button').count(),0);
    await click('next');await ready();await wait('page','1912');
    assert.equal(await page.locator('#results button').count(),1);
    await click('nearby');
    await page.waitForSelector('[data-neighbor]');
    await shot('connections');
    await page.locator('[data-neighbor]').first().click();
    await page.waitForSelector('[data-neighbor]');
    await click('open');await wait('vault','Local database');await ready();
    await wait('filename','Main.md');await wait('page','onerror');
    assert.equal(await page.locator('#page img').count(),0);
    assert.equal(await page.locator('#results button').count(),40);
    await click('later');await click('later');await wait('page','end of long note');
    let tail='';
    for(let part=0;part<3;part++){
      const portion=await page.locator('#page .words').last().textContent();
      assert.ok(portion.length<=32768 && !portion.includes('�'));
      tail+=portion;
      if(part<2)await click('later');
    }
    assert.equal(tail,'🌙'.repeat(40000)+' sentinel');
    assert.ok(await page.locator('#later').isDisabled());
    await click('from');await click('nextPage');
    await wait('pageInfo','41');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await wait('filename','Volume 39.md');
    await click('to');await wait('route','Volume 39');
    await click('nextPage');await wait('pageInfo','81');
    assert.equal(await page.locator('#results button').count(),12);
    await click('prev');await ready();
    assert.ok(!await has('results','Single'));
    await click('latest');await ready();
    await page.locator('[data-path="Volume 05.md"]').click();
    await delay(25);await click('sample');await wait('vault','Saltglass');await ready();await delay(460);
    assert.ok(await has('page','1912') && !await has('page','Waterfall'));
    // A single click can trigger several IO jobs. Force one last UI check after they have settled.
    pauseNextTrace=true;
    await click('prev');
    await page.waitForSelector('[data-path="Opening.md"]');
    await page.locator('[data-path="Opening.md"]').click();
    await wait('filename','Opening.md');
    await ready();await delay(80);
    assert.ok(await has('filename','Opening.md'),'late sample trace overrode a manual selection');
    await click('sample');await ready();
    await click('prev');await ready();
    pauseNextTrace=true;
    await click('next');
    assert.ok(await page.locator('#nearby').isDisabled(),'map activated with stale document');
    await ready();await wait('page','1912');
    await click('cases');await wait('vault','Case archive');await ready();
    await wait('route','Queue saturation');
    assert.equal(await page.locator('#results button').count(),2);
    await area();await shot('cases');
    await page.getByRole('button',{name:/Oct · Split/}).click();
    await ready();await wait('route','No link path');await shot('split');
    await click('prev');await ready();await wait('route','Wake delay');
    await click('latest');await ready();await wait('route','Queue saturation');
    await page.fill('#search','');await wait('pageInfo','1–40');
    assert.equal(await page.locator('#results button').count(),40);
    assert.ok(delayed>=4);assert.ok(await page.locator('#alert').isHidden());
    assert.deepEqual(issues,[]);
    console.log(JSON.stringify({status:'PASS',requests,delayed,dimensions:5,
      tests:['pinned historical citation','keyboard and pagination','stale search','stale database response','manual selection wins','map requires loaded current source',
             'inert markup','long note paging','bounded map','missing later file','switch and reset','40k non-BMP line','case revision split and return']}));
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(tmp,{recursive:true}));

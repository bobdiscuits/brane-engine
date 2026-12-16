// Eight screen sizes × eight views across the twelve palettes. No network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const p=await browser.newPage({offline:true, viewport:{width:1280,height:820},reducedMotion:'reduce'});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{ if (/^https?:/.test(r.url())) errors.push(r.url()); });
    await p.goto(pathToFileURL(process.argv[2]||'Brane.html').href);
    await p.waitForSelector('#openMarket');
    p.setDefaultTimeout(4000);
    const devices=[[320,560],[390,844],[568,320],[740,650],[810,610],[1000,730],[1201,745],[1512,940]];
    const results=[];
    const click=s=>p.locator(s).first().click();
    async function verify(view) {
      const {width,height}=p.viewportSize();
      const overflow=await p.evaluate(()=>{
        const root=document.querySelector('#market');
        const list='#market,.mx-layout,.mx-side,.mx-main,.mx-tab,.mx-profile,.mx-head,.mx-sheet,.mx-box,.mx-actions,.mx-controls,.mx-card,#appPane,.bri,[data-caseboard]';
        if (!root) return ['missing'];
        return [...document.querySelectorAll(list)].filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+2)
          .map(e=>(e.id||e.className)+': '+e.scrollWidth+' > '+e.clientWidth);
      });
      if (overflow.length) results.push({width,height,view,overflow});
    }
    let n=0;
    for (const [width,height] of devices) {
      await p.setViewportSize({width:1280,height:820});
      await click('[data-do=theme]');
      for (let i=0;i<(n<8?2:1);i++) await p.locator('.paletteCard').nth(n++).click();
      await click('#appearancePanel [data-do=close]');
      await click('#openMarket');
      await p.setViewportSize({width,height});
      await verify('catalog');
      for (const [view,ctrl] of [['profiles','[data-mx=profiles]'],['view','[data-mx=new]'],['details','[data-mx=details]']]) {
        await click(ctrl);
        await verify(view);
        await click('[data-mx=back]');
      }
      for (const [app,profile,ready] of [['caseboard','cases','[data-cb-demo]'],['tags','personal','[data-bi-save]'],
        ['inspector','research','[data-bi-search]'],['listening','studio','[data-record]']]) {
        await p.selectOption('#marketProfile',profile);
        await click('[data-launch="'+app+'"]');
        await p.waitForSelector(ready);
        if(app==='caseboard') await click(ready);
        await verify(app);
        await click('[data-mx=back]');
      }
      await click('#marketClose');
    }
    assert.deepEqual(errors,[]);
    if (results.length) throw Error(JSON.stringify(results).slice(0,1400));
    console.log('PASS 64 view/viewport combinations and offline checks');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e.message.slice(0,1450));process.exitCode=1});

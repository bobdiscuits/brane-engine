// Synthetic vault interaction and CPU timings in a temporary, offline profile.
// node tests/night-graph-browser.cjs <trusted-core.html> [--bench <prior-core.html> [--reverse]]
// Use --bench to compare graph startup and verify the same ordered link set.
'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

async function open(browser,file,count,fan) {
  const page=await browser.newPage({offline:true,viewport:{width:1366,height:768}});
  page.setDefaultTimeout(18000);
  const errors=[];
  page.on('request',r=>{if (/^https?:/.test(r.url())) errors.push('Unexpected network request');});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const g=window.graphProbe={messages:0,initializations:0,operations:Object.create(null)};
    window.Worker=class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message',event=>{
          if (!event.data.xy) return;
          g.messages++;
          g.xy=event.data.xy;
          g.first??=performance.now();
          if (event.data.done) g.done=performance.now();
        });
      }
      postMessage(message,...args) {
        if (message.type==='init') {
          g.init=performance.now();
          g.edges=message.edges;
          g.count=message.count;
          g.initializations++;
          g.restored=!!message.settled;
        }
        if (message.type==='hold') g.held=message.id;
        return super.postMessage(message,...args);
      }
    };
  });
  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('#md h1');
  await page.evaluate(({count,fan})=>{
    const note=n=>'Archive/Note'+(n===count-1?'':'-'+n);
    const docs=Array.from({length:count},(_,i)=>{
      const target=n=>'[['+note(n)+']]';
      const links=Array.from({length:fan},(_,k)=>target((i+(k+1)**2*19)%count));
      return {path:note(i)+'.md',
        text:(i<2?'---\naliases: [Twin]\n---\n':'')+
          '# Heading '+i+'\n\n#topic/'+(i%13)+'\n\n'+links.join(' ')+'\n\n'+
          // Include duplicate, self, unresolved and ambiguous links.
          links[0]+' '+target(i)+' [[Missing item]] [[Twin]]\n\n'+
          'A synthetic paragraph for the graph stress test. '.repeat(24)};
    });
    load(docs,'snapshot','Synthetic network');
    const g=window.graphProbe;
    const send=dispatch;
    dispatch=(op,params)=>{
      g.operations[op]=(g.operations[op]||0)+1;
      return send(op,params);
    };
    g.start=performance.now();
    go(0,'graph');
  },{count,fan});
  await page.waitForSelector('canvas[data-settled=true]');
  const stats=await page.evaluate(()=>{
    const g=window.graphProbe;
    return {count:g.count,edges:g.edges,operations:g.operations,initMs:g.init-g.start,
      firstMs:g.first-g.start,settleMs:g.done-g.start};
  });
  assert.equal(stats.count,count+13);
  assert.equal(stats.edges.length,count*(fan+1));
  stats.edgeDigest=createHash('sha256').update(JSON.stringify(stats.edges)).digest('hex');
  stats.edges=stats.edges.length;
  assert.deepEqual(errors,[]);
  return {page,stats,errors};
}

async function interaction(page) {
  const settled=()=>page.waitForSelector('canvas[data-settled=true]');
  await page.fill('.vg-finder input','Note');
  assert.equal(await page.locator('.vg-finder button').first().innerText(),'Archive/Note.md',
    'an exact label after 520 partial matches must still sort first');
  const search=async()=>{
    await page.fill('.vg-finder input','Note-2');
    await page.waitForSelector('.vg-finder button');
    assert.equal(await page.locator('.vg-finder button').count(),8);
    assert.equal(await page.locator('.vg-finder button').first().innerText(),'Archive/Note-2.md');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('.vg-tip')?.textContent.startsWith('Note-2 ·'));
  };
  await search();
  const box=await page.locator('canvas').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2-8;
  await page.mouse.click(x,y);
  await page.waitForSelector('#reading:not([hidden])');
  assert.equal(await page.innerText('#md h1'),'Heading 2');
  await page.click('#toolbar [data-mode=graph]');
  await settled();
  assert.equal(await page.evaluate(()=>graphProbe.restored),true);
  await search();
  await page.mouse.move(x,y);
  await page.evaluate(()=>{graphProbe.original=graphProbe.xy.slice();});
  await page.mouse.down();
  await page.mouse.move(x+120,y-48,{steps:12});
  await page.waitForFunction(()=>{
    const g=graphProbe;
    return g.held===2 && Math.abs(g.xy[4]-g.original[4])>1 &&
      g.edges.some(([i,j])=>i===2 && Math.abs(g.xy[2*j]-g.original[2*j])>.01);
  });
  await page.mouse.up();
  await settled();
  const snapshots=await page.evaluate(()=>graphProbe.messages);
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>graphProbe.messages),snapshots);
  await page.click('.vg-settings');
  await page.uncheck('.vg-panel [name=tags]');
  await settled();
  assert.equal(await page.getAttribute('canvas','data-nodes'),'521');
  assert.equal(await page.getAttribute('canvas','data-edges'),String(521*3));
  await page.click('[data-scope=local]');
  await page.waitForSelector('.network');
  await page.click('[data-scope=vault]');
  await settled();
  await page.click('#toolbar [data-mode=read]');
}

(async()=>{
  const target=process.argv[2];
  if (!target) throw Error('Supply a trusted standalone sample HTML');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const {page,stats,errors}=await open(browser,target,521,3);
    assert.equal(stats.operations.mapSlice,3);
    await interaction(page);
    assert.deepEqual(errors,[]);
    await page.context().close();
    console.log('PASS graph batches, exact finder, restored drag, neighbor movement, idle, filters and navigation');
    if (process.argv[3]==='--bench') {
      const versions=[['prior',process.argv[4]],['current',target]];
      if (process.argv.includes('--reverse')) versions.reverse();
      let digest;
      for (const [label,path] of versions) {
        const result=await open(browser,path,6100,3);
        digest??=result.stats.edgeDigest;
        assert.equal(result.stats.edgeDigest,digest,'same edges in the same order');
        console.log(JSON.stringify({label,...result.stats}));
        await result.page.context().close();
      }
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});

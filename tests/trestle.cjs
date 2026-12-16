// node tests/trestle.cjs preview/Brane.html preview/Trestle.zip [external screenshot directory]
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {privateOutput} = require('./private-output.cjs');
const {docs, details} = require('./dispatches.cjs');
const [html, zip, output] = process.argv.slice(2);

(async()=>{
  const save = output ? await privateOutput(output) : null;
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const p = await browser.newPage({offline:true,viewport:{width:1390,height:850}});
    p.setDefaultTimeout(14000);
    const issues=[];
    p.on('pageerror',e=>issues.push(e.message));
    p.on('request',r=>{if(/^https?:/.test(r.url()))issues.push('Network attempt')});
    await p.goto(pathToFileURL(resolve(html)).href);
    await p.waitForSelector('#md h1');
    await p.setInputFiles('#zipPicker',zip);
    await p.waitForFunction(()=>document.querySelector('#vaultName').textContent==='Trestle');
    assert.ok(await p.evaluate(input=>{
      const expected=new Map(input.map(d=>[d.path,d.text]));
      return files.length===1280 && files.every(f=>expected.get(f.path)===f.text&&expected.delete(f.path))&&!expected.size;
    },docs));
    for (const [q,n] of [['violet trestle',3],['"violet trestle"',1],['"trestle violet"',1],['"violet and cedar trestle"',1]]) {
      await p.fill('#q',q);
      await p.waitForFunction(({n,q})=>document.querySelector('#count').textContent===String(n) &&
        (n!==1||document.querySelector('#files .note')?.title.includes(q.includes('cedar')?'Work-0002':q.startsWith('"trestle')?'Work-0001':'Work-0000')),{n,q});
      assert.equal(await p.locator('#files .note').count(),n);
    }
    await p.fill('#q','');
    await p.waitForFunction(()=>document.querySelector('#count').textContent.replace(/,/g,'')==='1280');
    await p.click('#toolbar [data-mode=graph]');
    const settled=()=>p.waitForSelector('canvas[data-settled=true]');
    await settled();
    const shot=async name=>{
      if(!save) return;
      await p.waitForTimeout(140);
      await save(name+'.png',await p.screenshot());
    };
    const nodes=Number(await p.getAttribute('canvas','data-nodes'));
    const edges=Number(await p.getAttribute('canvas','data-edges'));
    assert.ok(nodes>=1280 && edges>2400);
    if(save) await p.waitForSelector('#toast',{state:'hidden'});
    await shot('trestle');
    await p.fill('.vg-finder input','Axis-00');
    const target=p.locator('.vg-finder button').first();
    await target.waitFor();
    assert.match(await target.innerText(),/Axis-00/);
    await target.click();
    await p.waitForFunction(()=>document.querySelector('.vg-tip')?.textContent.startsWith('Axis-00 ·'));
    const box=await p.locator('canvas').boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2-8;
    await p.mouse.move(x,y);
    await p.waitForFunction(()=>document.querySelector('.vg-tip')?.textContent.includes('Axis-00'));
    await shot('hover');
    await p.mouse.down();
    await p.mouse.move(x+125,y-70,{steps:12});
    await p.waitForSelector('canvas[data-settled=false]');
    assert.match(await p.locator('.vg-tip').textContent(),/Axis-00/);
    await shot('pulled');
    await p.mouse.up();
    await settled();
    await p.click('[data-vzoom=fit]');
    await shot('restored');
    assert.deepEqual(issues,[]);
    console.log(JSON.stringify({status:'PASS',files:docs.length,corpus:details.corpus,nodes,edges,queries:4,drag:true}));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

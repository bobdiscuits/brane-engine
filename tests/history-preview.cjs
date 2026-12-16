// node tests/history-preview.cjs PATH/TO/History.html
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const p=await browser.newPage({offline:true,viewport:{width:1280,height:840}});
    const errors=[];
    p.setDefaultTimeout(5000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(!/^(file|data):/.test(r.url()))errors.push(r.url())});
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    await p.goto(pathToFileURL(resolve(process.argv[2])).href);
    const steps=p.locator('#stops button');
    assert.equal(await steps.count(),6);
    await steps.first().click();
    assert.match(await p.innerText('#cards'),/1911/);
    assert.equal(await p.locator('#compare').isDisabled(),true);
    await p.click('#next');
    await p.click('#compare');
    const editions=await p.innerText('#passages');
    for(const year of [1911,1912])assert.ok(editions.includes(String(year)));
    await p.keyboard.press('Escape');
    await steps.nth(2).click();
    await p.locator('#cards button').filter({hasText:'1910'}).click();
    assert.match(await p.innerText('#diff'),/1910/);
    const fingerprint=await p.textContent('#fingerprint');
    assert.match(fingerprint,/^[a-f0-9]{64}$/);
    await p.click('#diff button');
    assert.match(await p.innerText('#diff'),/1910 to 1911/);
    assert.equal(await p.textContent('#fingerprint'),fingerprint);
    await p.selectOption('#published','1912');
    await p.selectOption('#year','1911');
    assert.equal(await p.locator('#cards button').count(),1);
    await p.click('#prev');
    assert.ok(await p.locator('#empty').isVisible());
    await p.click('#clear');
    await steps.last().click();
    assert.equal(await p.locator('#voices button').count(),2);
    await p.locator('#voices button').first().click();
    await p.locator('#voices button').last().click();
    for(const [selector,name] of [['#json','Saltglass.json'],['a[download="Saltglass.zip"]','Saltglass.zip']]){
      const [d]=await Promise.all([p.waitForEvent('download'),p.click(selector)]);
      assert.equal(d.suggestedFilename(),name);
      const bytes=fs.readFileSync(await d.path());
      if(name.endsWith('json'))assert.equal(JSON.parse(bytes).events.length,6);
      else assert.equal(bytes.readUInt32LE(),0x04034b50);
    }
    for(const width of [820,390,320]) {
      await p.setViewportSize({width,height:720});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS six archive releases, corrected reading, stable page hash, two editions, filters, downloads and offline layout');
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

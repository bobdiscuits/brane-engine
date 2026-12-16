// node tests/cases-preview.cjs PATH/TO/Cases.html [existing external screenshot directory]
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {privateOutput} = require('./private-output.cjs');
const [file, output] = process.argv.slice(2);
(async () => {
  const save = output ? await privateOutput(output) : null;
  const browser = await chromium.launch({
    headless:true,executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const p=await browser.newPage({offline:true,viewport:{width:1260,height:770}});
    const errors=[];
    p.setDefaultTimeout(4000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(!r.url().startsWith('file:')) errors.push(r.url())});
    await p.goto(pathToFileURL(resolve(file)).href);
    assert.match(await p.innerText('#status'),/^September/);
    for (const [i,month] of ['July','August','September','October','November','December'].entries()) {
      const b=p.getByRole('button',{name:month,exact:true});
      await b.click();
      assert.equal(await b.getAttribute('aria-pressed'),'true');
      assert.equal(await p.locator('.month[aria-pressed=true]').count(),1);
      assert.equal(await p.innerText('#size'),((i+1)*1000+100).toLocaleString('en-US')+' notes');
      assert.equal(await p.innerText('#bridge'),i===3?'No route':'2 links');
      if(save&&i>=2&&i<=4)await save('cases-'+month.toLowerCase()+'.png',await p.screenshot({fullPage:true}));
      for(let j=0;j<2;j++) {
        const ticket = p.locator('article').nth(j);
        const label = i>=3+j?'Queue saturation':'Wake delay';
        assert.equal(await ticket.locator('.group').innerText(),label);
        const quote = await ticket.locator('blockquote').innerText();
        await ticket.getByRole('button').click();
        assert.equal(await p.locator('#lines li').count(),10);
        assert.ok((await p.innerText('#lines li:last-child')).includes(label));
        assert.ok((await p.innerText('#lines')).includes(quote.slice(1,-1)));
        assert.ok((await p.innerText('#file')).includes('TS-000'+(j+1)));
        await p.keyboard.press('ArrowLeft');
        assert.equal(await b.getAttribute('aria-pressed'),'true');
        await p.keyboard.press('Escape');
        assert.equal(await p.locator('dialog').isVisible(),false);
      }
    }
    assert.ok(await p.locator('#next').isDisabled());
    await p.keyboard.press('ArrowLeft');
    assert.match(await p.innerText('#status'),/^November/);
    await p.click('#prev');
    assert.match(await p.innerText('#status'),/^October/);
    for(const width of [1024,780,760,430,390,320]) {
      await p.setViewportSize({width,height:740});
      await p.locator('article button').first().click();
      assert.equal(await p.evaluate(()=>document.querySelector('dialog').scrollWidth>document.querySelector('dialog').clientWidth+1),false);
      await p.click('#close');
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      if(save&&width===390)await save('cases-mobile.png',await p.screenshot({fullPage:true}));
    }
    await p.locator('summary').click();
    assert.match(await p.innerText('#digest'),/^[0-9a-f]{64}$/);
    assert.deepEqual(errors,[]);
    console.log('PASS 6 monthly views, 12 source citations, keyboard controls, narrow screens and no requests beyond the file');
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});

// node tests/index-map.cjs <trusted Brane HTML> [existing screenshot directory]
'use strict';
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const example = require('../store/example.brane-map.json');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  try {
    const page = await browser.newPage({offline:true,viewport:{width:1280,height:800}});
    page.setDefaultTimeout(4400);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if (/^https?:/.test(r.url())) errors.push(r.url())});
    const click = s => page.locator(s).first().click();
    const shot = async name => {
      if (!process.argv[3]) return;
      await page.screenshot({animations:'disabled',path:path.join(process.argv[3], name+'.png')});
    };
    await page.goto(pathToFileURL(process.argv[2]).href);
    await page.waitForSelector('#md .bp-card[data-wave=ready]');
    const state = () => page.evaluate(()=>JSON.stringify([files.map(f=>[f.path,f.text]),current,mode,localStorage]));
    const before = await state();
    await click('[data-do=vault]');
    await click('[data-do=indexMap]');
    await page.waitForSelector('#indexMap select:focus');
    assert.equal(await page.locator('.im-dot').count(),4);
    assert.equal(await page.locator('.im-ref').count(),2);
    assert.match(await page.innerText('.im-refs'),/1911/);
    assert.match(await page.innerText('.im-refs'),/1912/);
    await shot('index-example');
    await click('.im-ref');
    assert.equal(await page.innerText('.im-selected strong'),'Guide 1926.md');
    assert.equal(await page.locator('.im-select select:focus').count(),1);
    await click('.im-dot[aria-label="Guide 1954.md"]');
    assert.match(await page.innerText('.im-refs'),/Bridge\.md/);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#indexMap',{state:'detached'});
    assert.equal(before,await state());
    await page.keyboard.press('Control+p');
    await page.fill('#quick input','>index map');
    await page.press('#quick input','Enter');
    await page.waitForSelector('#indexMap select:focus');
    const load = async value=>{
      const input=page.locator('#indexMap input');
      const buffer=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value));
      await input.setInputFiles({name:'map.json',mimeType:'application/json',buffer});
    };
    const map = structuredClone(example);
    map.nodes[1].path = 'R&D/<b>bad</b>.md';
    map.edges[1].quote = '<img src=x onerror=alert(1)> & 珈琲';
    map.edges[2].quote = undefined;
    map.edges.push({...map.edges[2],line:10},{from:3,to:3,line:7});
    map.revision=79;
    await load(map);
    await page.getByText(/Revision 79/).waitFor();
    assert.equal(await page.locator('#indexMap img,#indexMap b').count(),0);
    assert.match(await page.innerText('.im-refs'),/<img src=x/);
    assert.match(await page.innerText('.im-refs'),/Excerpt omitted/);
    assert.match(await page.innerText('.im-refs'),/Self-reference/i);
    assert.equal(await page.locator('.im-ref').count(),4);
    const saved = await page.innerText('.im-content');
    const malformed=[
      null, [], {}, {...map,format:'unreviewed'}, {...map,revision:1.1},
      {...map,root:9}, {...map,truncated:'false'}, {...map,extra:1},
      {...map,nodes:[...map.nodes,map.nodes[0]]},
      {...map,nodes:[...map.nodes,{id:1234,path:'no.md'}]},
      {...map,nodes:[...map.nodes,{id:45,path:'third.md'}],edges:[...map.edges,{from:1,to:45,line:1}]},
      {...map,edges:[...map.edges,{from:3,to:73,line:22}]},
      {...map,edges:[...map.edges,{from:3,to:2,line:0}]},
      {...map,edges:[...map.edges,{from:3,to:2,line:1,quote:'x'.repeat(513)}]},
      {...map,edges:Array(385).fill(map.edges[0])},
      {...map,root:Number.MAX_SAFE_INTEGER+1},
      Buffer.from([0xc0,0x80]), Buffer.alloc(4*1024*1024+1),
      ...['/abs.md','../relative.md','A/.hidden.md','not.md.exe','Opening.md','a:b.md','\ud800.md'].map(
        name=>({...map,nodes:map.nodes.map((n,i)=>i===1?{...n,path:name}:n)})),
    ];
    for (const bad of malformed) {
      await page.evaluate(()=>document.querySelector('.im-error').hidden=true);
      await load(bad);
      await page.waitForSelector('.im-error:not([hidden])');
      assert.equal(saved,await page.innerText('.im-content'));
    }
    const nodes=Array.from({length:96},(_,i)=>({id:i+1,path:'Cases/Group '+(i%5)+'/Report '+(i+1)+'.md'}));
    const edges=Array.from({length:384},(_,i)=>({from:2+(i%95),to:1,line:i+1}));
    await load({...map,nodes,edges,root:1,truncated:true,revision:102});
    await page.getByText(/Revision 102/).waitFor();
    assert.equal(await page.locator('.im-dot').count(),96);
    assert.equal(await page.locator('.im-ref').count(),384);
    assert.match(await page.innerText('.im-meta'),/Partial map/);
    await page.selectOption('#indexMap select','96');
    assert.match(await page.innerText('.im-selected'),/Report 96.md/);
    await shot('index-large');
    await click('.im-demo');
    for(const width of [1024,760,390,320]) {
      await page.setViewportSize({width,height:785});
      assert.equal(await page.evaluate(()=>['#dialog','#dialogBody','#indexMap','.im-area','.im-left','.im-refs'].every(
        s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth+1})),true,'overflow '+width);
      if (width===390) await shot('index-mobile');
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('#indexMap',{state:'detached'});
    assert.equal(before,await state());
    assert.deepEqual(errors,[]);
    console.log('PASS map demo, navigation, command, privacy, 96 nodes, 384 citations, '+malformed.length+' malformed maps, responsive layout');
  } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1});

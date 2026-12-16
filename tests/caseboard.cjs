// Use the ordinary sample build. Everything stays in an offline disposable profile.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');

(async () => {
  const browser = await chromium.launch({
    executablePath:process.env.CHROME_BIN || undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const p = await browser.newPage({offline:true,viewport:{width:1440,height:900}});
    const problems = [];
    p.setDefaultTimeout(14000);
    p.on('pageerror',e => problems.push(e.message));
    p.on('request',r => { if (/^https?:/.test(r.url())) problems.push('HTTP request'); });
    await p.goto(pathToFileURL(process.argv[2] || 'Brane.html').href);
    await p.waitForSelector('#openMarket');
    await p.waitForSelector('#md .bp-card[data-wave=ready]');
    const cards = p.locator('[data-cb-card]');
    const launch = async () => {
      await p.click('#openMarket');
      if (await p.inputValue('#marketProfile') !== 'cases')
        await p.selectOption('#marketProfile','cases');
      await p.locator('#market [data-launch="caseboard"]:visible').first().click();
      await p.waitForSelector('[data-caseboard]');
    };
    const leave = async () => {
      await p.click('#marketClose');
      await p.waitForSelector('[data-caseboard]',{state:'detached'});
    };
    const state = () => p.evaluate(() => ({
      mode, current, kind, unsaved: changed(), content: files.map(f=>[f.path,f.text,f.base])
    }));
    const initial = await state();
    await launch();
    await p.click('[data-cb-demo]');
    assert.equal(await cards.count(),8);
    await p.click('[data-cb-kind="case"]');
    assert.equal(await cards.count(),3);
    await p.focus('[data-cb-card="0"]');
    await p.keyboard.press('Enter');
    await p.waitForSelector('[data-cb-linked="3"]');
    assert.equal(await p.locator('[data-cb-linked]').count(),2);
    await p.click('[data-cb-linked="3"]');
    assert.equal(await p.locator('[data-cb-open]').count(),0);
    await p.keyboard.press('Escape');
    await p.waitForSelector('[data-cb-card="0"]:focus');
    await p.click('[data-cb-kind="all"]');
    await p.click('[data-cb-unlinked]');
    assert.equal(await cards.count(),1);
    await p.click('[data-cb-unlinked]');
    await p.setViewportSize({width:390,height:850});
    await p.fill('[data-cb-search]','SIM-411');
    assert.equal(await cards.count(),1);
    await cards.first().click();
    assert(await p.isVisible('[data-cb-linked="0"]'));
    assert(await p.locator('[data-caseboard]').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
    await p.click('[data-cb-back]');
    await p.click('[data-cb-exit]');
    await p.waitForSelector('[data-cb-demo]');
    await leave();
    assert.equal(await p.evaluate(()=>document.activeElement.id),'showLeft');
    assert.deepEqual(await state(),initial);
    console.log('PASS demo, independent sample state, keyboard, phone and filters');

    await p.setViewportSize({width:1440,height:900});
    await p.evaluate(() => load([
      {path:'Question.md',text:'#case #state/open\n\n[[Question]]'},
      {path:'Report.md',text:'---\r\ntype: "ticket"\r\nstatus: In progress\r\n---\r\n#state/open-pending [[Question]] [[Question]] [[Missing]]\n<img src=x>'},
      {path:'Noise.md',text:'#cases #tickets\n\n[[Question]]'}
    ], 'snapshot','Test'));
    const original = await state();
    await launch();
    assert.equal(await cards.count(),2);
    assert(await p.isVisible('[data-cb-lane="Investigating"] [data-cb-card="1"]'));
    await p.fill('[data-cb-search]','#state/open');
    assert.equal(await cards.count(),1); // The open-pending tag is distinct.
    await p.click('[data-cb-card="0"]');
    assert.equal(await p.locator('[data-cb-linked]').count(),1);
    await p.click('[data-cb-linked="1"]');
    assert.equal(await p.locator('[data-caseboard] img').count(),0);
    await p.click('[data-cb-open="1"]');
    await p.waitForSelector('[data-caseboard]', {state:'detached'});
    assert.deepEqual(await state(),{...original,current:1});
    console.log('PASS type and state parsing, explicit inbound links, literal text and Open note');

    await p.evaluate(()=>load([
      {path:'Cases/C-2.md',text:'# Case'},
      {path:'Tickets/T-11799.md',text:'---\n# Ignored metadata\n---\n~~~\n# Ignored code\n~~~\n\n## Service **report** 11799\n\n[[Cases/C-2]] [[Proof]] [[Proof]] #active'},
      {path:'Tickets/T-2.md',text:'Service report 11799\n====================\n\n#active-later'},
      {path:'Proof.md',text:'# Supporting material'},
      {path:'Tickets/NoTitle.md',text:'Body only'}
    ],'snapshot','Reports'));
    await launch();
    const search=term=>p.fill('[data-cb-search]',term);
    await search('Ignored');
    assert.equal(await cards.count(),0);
    await search('Service report 11799');
    assert.equal(await cards.count(),2);
    await search('#active');
    assert.equal(await cards.count(),1);
    assert.match(await cards.first().innerText(),/Service report 11799/);
    assert.match(await cards.first().innerText(),/T-11799/);
    await cards.first().click();
    assert.match(await p.innerText('[data-caseboard]'),/1 linked record · 1 evidence link/i);
    await p.click('[data-cb-back]');
    await search('NoTitle');
    assert.match(await cards.first().innerText(),/NoTitle/);
    await leave();

    await p.evaluate(() => load(Array.from({length:6100}, (_,i) => ({
      path: i < 100 ? 'Cases/C-'+i+'.md' : 'Tickets/T-'+i+'.md',
      text: i < 100 ? '# Case '+i : '#state/'+(i%4?'closed':'open')+' #component/queue\n\n[[Cases/C-'+i%100+']]'
    })), 'snapshot','Test'));
    await launch();
    assert.equal(await cards.count(),32); // 16 cards each in Intake and Resolved.
    await p.click('[data-cb-card="0"]');
    assert.equal(await p.locator('[data-cb-linked]').count(),16);
    await p.click('[data-cb-back]');
    await p.fill('[data-cb-search]','#state/open #component/queue');
    assert.equal(await cards.count(),16);
    const indexed = await p.locator('[data-cb-count]').textContent();
    assert.equal(indexed.replace(/[^0-9]/g,''),'15006100');
    const lane = p.locator('[data-cb-lane="Intake"]');
    await lane.getByRole('button',{name:'Next page'}).click();
    assert.equal(await cards.first().getAttribute('data-cb-card'),'164');
    await leave();
    // A single 6,000-ticket lane fills 375 pages. Traverse the real controls
    // in-page to avoid thousands of protocol calls. Use keyboard for both ends.
    await p.evaluate(() => load(Array.from({length:6000}, (_,i) => ({
      path:'Tickets/T-'+(i+1)+'.md', text:'#ticket #state/open'
    })), 'snapshot','Test'));
    await launch();
    const traversed = await lane.evaluate(lane => {
      const next = lane.querySelector('[aria-label="Next page"]');
      const seen = new Set();
      for (let page=0;page<374;page++) {
        const batch = lane.querySelectorAll('[data-cb-card]');
        if (batch.length !== 16 || next.disabled) throw Error('Unexpected page size or boundary');
        for (const row of batch) seen.add(Number(row.dataset.cbCard));
        if (page<373) next.click();
      }
      return [seen.size,Math.min(...seen),Math.max(...seen)];
    });
    assert.deepEqual(traversed,[5984,0,5983]);
    const next = lane.getByRole('button',{name:'Next page'});
    const prev = lane.getByRole('button',{name:'Previous page'});
    await next.press('Enter');
    assert(await next.isDisabled());
    assert(await prev.evaluate(el=>document.activeElement===el));
    assert.deepEqual(await cards.evaluateAll(els=>els.map(el=>Number(el.dataset.cbCard))),
      Array.from({length:16},(_,i)=>5984+i));
    await p.keyboard.press('Shift+Tab');
    await p.waitForSelector('[data-cb-card="5999"]:focus');
    await p.keyboard.press('Enter');
    await p.waitForSelector('[data-cb-open="5999"]');
    await p.keyboard.press('Escape');
    await p.waitForSelector('[data-cb-card="5999"]:focus');
    assert(await next.isDisabled());
    await p.keyboard.press('Escape');
    await p.waitForSelector('#openMarket:focus');
    assert.equal(await p.evaluate(()=>changed()),false);
    console.log('PASS all 6,000 tickets across 375 pages, final card and keyboard return');
    await p.evaluate(() => load([{path:'Single.md',text:'plain'}], 'snapshot','Test'));
    await launch();
    assert(await p.isVisible('[data-cb-demo]'));
    assert.equal(await cards.count(),0);
    await leave();
    assert.deepEqual(problems,[]);
    console.log('PASS 6,100 records, bounded pages, tag search, same-name vault isolation and offline checks');
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message.slice(0,800)); process.exitCode=1; });

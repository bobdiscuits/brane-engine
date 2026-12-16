// Offline UI regression for the two read-only index views, with a fresh synthetic vault.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args:['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  try {
    const desktop = {width:1360,height:840};
    const p = await browser.newPage({offline:true,viewport:desktop});
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.on('request', r => { if (/^https?:/.test(r.url())) errors.push('Network request'); });
    await p.goto(pathToFileURL(process.argv[2] || 'Brane.html').href);
    await p.waitForSelector('#openMarket');
    await p.waitForFunction(() => typeof files !== 'undefined' && files.length && !busy);
    const docs = [
      {path:'Notes/Report.md', text:'# Report\r\n\r\nSee [[Missing target]] here.\r\n[[Copy]]\r\n[[Notes/Anchor]]\r\n\r\n#state/open #queue'},
      {path:'East/Copy.md', text:'# Eastern copy\n\n#state/open-pending #queue'},
      {path:'West/Copy.md', text:'---\ntags: [state/open, custom]\n---\n# Western copy'},
      {path:'Notes/Anchor.md', text:'# Anchor'},
      {path:'Notes/Island.md', text:'# Island\n\n[[Notes/Island]]'},
      ...Array.from({length:100}, (_,i) => ({path:'Batch/Note '+i+'.md', text:'Batch #topic/'+i})),
    ];
    await p.evaluate(data => load(data, 'snapshot', 'Testing'), docs);
    const launch = async id => {
      await p.click('#openMarket');
      if (await p.inputValue('#marketProfile') !== 'research')
        await p.selectOption('#marketProfile','research');
      await p.click('#market [data-launch="'+id+'"]');
      await p.waitForSelector('.bri[data-bi-view="'+id+'"]');
    };
    const mobile = async () => {
      await p.setViewportSize({width:375,height:800});
      assert(await p.locator('.bri').evaluate(el => el.scrollWidth <= el.clientWidth+1 && el.clientHeight > 0));
    };
    const original = () => p.evaluate(() => files.map(({path,text}) => ({path,text})));
    const ids = () => p.locator('[data-bi-open]').evaluateAll(nodes => nodes.map(n=>Number(n.dataset.biOpen)));
    const toggle = async tag => {
      await p.fill('[data-bi-search]','#'+tag);
      await p.click('[data-bi-tag="'+tag+'"]');
    };

    await launch('inspector');
    await p.click('[data-bi-kind=broken]');
    assert.deepEqual(await ids(),[0]);
    assert.match(await p.innerText('.bri-entry'),/Notes\/Report\.md · Line 3/);
    assert.equal(await p.textContent('.bri-quote'), 'See [[Missing target]] here.');
    await p.fill('[data-bi-search]','no-such-note');
    assert.deepEqual(await ids(),[]);
    await p.fill('[data-bi-search]','missing');
    assert.deepEqual(await ids(),[0]);
    await p.fill('[data-bi-search]','');
    await p.click('[data-bi-kind=orphans]');
    assert.equal((await ids()).length,16);
    assert((await ids()).includes(4),'A self-link should not connect an isolated note.');
    assert(!(await ids()).some(i=>i===0 || i===3),'Both directions of a resolved link count.');
    await p.click('[aria-label="Next results"]');
    assert(!(await ids()).includes(4));
    await p.click('[data-bi-kind=ambiguous]');
    assert.deepEqual((await ids()).sort(),[0,1,2]);
    assert.match(await p.innerText('.bri-quote'),/\[\[Copy\]\]/);
    await mobile();
    await p.click('[data-bi-open="2"]');
    await p.waitForFunction(()=>files[current].path==='West/Copy.md');
    assert.deepEqual(await original(),docs);
    console.log('PASS source line, missing / ambiguous targets, self-link, orphan paging and candidate navigation');

    await p.setViewportSize(desktop);
    await launch('tags');
    assert.equal((await ids()).length,15);
    assert.equal(await p.locator('[data-bi-tag]').count(),12);
    assert(await p.isDisabled('[data-bi-save]'));
    await toggle('state/open');
    assert.deepEqual(await ids(),[0,2]);
    await toggle('queue');
    assert.deepEqual(await ids(),[0]);
    await mobile();
    await p.click('[data-bi-clear]');
    assert(await p.isDisabled('[data-bi-save]'));
    await toggle('queue');
    await toggle('state/open');
    assert.deepEqual(await ids(),[0]);
    await p.click('[data-bi-save]');
    await p.waitForSelector('#viewName');
    assert.match(await p.inputValue('#viewName'),/queue/);
    await p.click('#marketClose');
    assert.deepEqual(await original(),docs);
    assert.deepEqual(errors,[]);
    console.log('PASS exact nested tag intersection, frontmatter, selection through search, mobile, Save as view and unchanged Markdown');
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e.stack.slice(0,950)); process.exitCode=1; });

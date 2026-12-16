// Run with the normal and --core-only standalone builds. The only folder is
// disposable browser storage. All pages are fulfilled from memory while offline.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {readFile} = require('node:fs/promises');

(async () => {
  const [full, core] = process.argv.slice(2);
  assert(full && core, 'Usage: node tests/recovery-live.cjs Brane.html Core.html');
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const errors = [];
  async function session(file) {
    const ctx = await browser.newContext({offline:true,viewport:{width:1440,height:860}});
    const html = await readFile(file);
    await ctx.route('https://brane.test/', r => r.fulfill({body:html,contentType:'text/html'}));
    ctx.on('request', r => { if (/^https?:/.test(r.url()) && r.url()!=='https://brane.test/') errors.push('unexpected request'); });
    ctx.on('weberror', e => errors.push(e.error().message));
    async function page() {
      const p=await ctx.newPage();
      p.setDefaultTimeout(6000);
      await p.goto('https://brane.test/');
      await p.waitForSelector('#md h1');
      return p;
    }
    return {ctx,page};
  }
  const ready = p => p.waitForFunction(()=>document.querySelector('#recovery').textContent.trim()==='Checkpoint');
  const edit = p => p.click('.modes [data-mode=edit]');
  const save = p => p.click('#editing [data-do=save]');
  async function review(p) {
    await p.click('#recovery');
    await p.click('[data-review="0"]');
    await p.waitForSelector('#compareSource');
  }
  async function closeDialog(p) {
    await p.keyboard.press('Escape');
    await p.waitForSelector('#dialog[open]',{state:'hidden'});
  }
  async function failPane(p) {
    // Cause a controlled error while the optional host is projecting its index.
    await p.evaluate(()=>{
      const original=dispatch;
      dispatch=(op,args)=>{
        if(op==='inspect' && document.querySelector('#appPane')) {
          dispatch=original;
          throw Error('Simulated pane failure');
        }
        return original(op,args);
      };
    });
    await p.click('#openMarket');
    await p.click('#market [data-launch="tags"]');
    await p.waitForSelector('#appPane [role=alert]');
    await p.click('#marketClose');
  }
  async function testPanes() {
    const {ctx,page} = await session(full);
    const p=await page(), peer=await page();
    const draft='Uncommitted 🪴\n\nLine two';
    await edit(p);
    await p.fill('#editor',draft);
    await ready(p);
    await failPane(p);
    assert.equal(await p.inputValue('#editor'),draft);
    assert.deepEqual(await p.evaluate(()=>[changed(), files[current].text]),[true,draft]);
    await review(p);
    assert.equal(await p.locator('#recoverPanel pre').first().textContent(),draft);
    await closeDialog(p);
    await p.click('#openMarket');
    await p.selectOption('#marketProfile','research');
    const stored = tab => tab.evaluate(()=>localStorage.getItem('brane.extensions.v1:'+location.pathname));
    const active = await stored(p);
    assert.equal(JSON.parse(active).active,'research');
    await peer.click('#openMarket');
    await peer.selectOption('#marketProfile','studio');
    assert.equal(await stored(peer),active);
    await peer.waitForSelector('#market .mx-message:not([hidden])');
    const unsupported=' { "version": 900, "unknown": "unchanged" } ';
    await p.evaluate(raw=>localStorage.setItem('brane.extensions.v1:'+location.pathname,raw),unsupported);
    const fresh=await page();
    await fresh.click('#openMarket');
    await fresh.selectOption('#marketProfile','cases');
    assert.equal(await stored(fresh),unsupported);
    await ctx.close();
    console.log('PASS unsaved editor + checkpoint after pane failure, stale tab isolation, unsupported settings byte preservation');
  }
  async function testFolder(file,optional) {
    const {ctx,page} = await session(file);
    let p=await page();
    assert.equal(await p.locator('#brane-extensions').count(),Number(optional));
    const initial='\uFEFFBase\r\nOriginal\r\n';
    const draft='\uFEFFSame\r\nRecovered 🧭\r\n';
    const external='\uFEFFEdit\r\nExternal\r\n';
    assert.equal(Buffer.byteLength(initial),Buffer.byteLength(external));
    async function folder(p,seed) {
      await p.evaluate(async text=>{
        const base=await navigator.storage.getDirectory();
        const dir=await base.getDirectoryHandle('Fixture',{create:true});
        window.showDirectoryPicker=async()=>dir;
        const f=await dir.getFileHandle('Alpha.md',{create:true});
        window.externalWrite=async value=>{
          const writer=await f.createWritable();
          await writer.write(value);
          await writer.close();
        };
        window.diskBytes=async recovered=>{
          const handle=recovered ? await (await dir.getDirectoryHandle('Recovered')).getFileHandle('Alpha.md') : f;
          return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
        };
        if(text) await window.externalWrite(text);
      },seed);
      await p.click('[data-do=open]');
      await p.waitForSelector('#files [title="Alpha.md"]');
    }
    await folder(p,initial);
    await edit(p);
    await p.fill('#editor','Same\nRecovered');
    await ready(p);
    if (optional) await failPane(p);
    assert.equal(await p.inputValue('#editor'),'Same\nRecovered');
    await p.focus('#editor');
    await p.locator('#editor').evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
    await p.keyboard.insertText(' 🧭\n');
    await ready(p);
    assert.deepEqual(await p.evaluate(()=>diskBytes(false)), [...Buffer.from(initial)]);
    await p.close();
    p=await page();
    await folder(p);
    await review(p);
    assert.equal(await p.locator('#recoverPanel pre').first().textContent(),draft);
    assert.deepEqual(await p.evaluate(()=>diskBytes(false)), [...Buffer.from(initial)]);
    await closeDialog(p);
    await p.evaluate(value=>window.externalWrite(value),external);
    await review(p);
    assert.match(await p.innerText('#compare'), /Disk text differs/);
    assert.equal(await p.locator('#recoverPanel pre').last().textContent(),external);
    await p.evaluate(value=>window.externalWrite(value),initial);
    await p.click('#copyDraft');
    await p.waitForFunction(()=>document.querySelector('#compare')?.textContent.includes('changed during review'));
    assert.equal(await p.locator('#recoverPanel pre').last().textContent(),initial);
    assert.equal(await p.evaluate(()=>files.length),1);
    await p.click('#copyDraft');
    await p.waitForFunction(()=>files[current].path==='Recovered/Alpha.md');
    assert.equal(await p.evaluate(()=>files[current].text),draft);
    await p.fill('#editor','One');
    await p.fill('#editor','One\nTwo 🧭\n');
    await save(p);
    await p.waitForFunction(()=>!busy && !changed());
    assert.deepEqual(await p.evaluate(()=>diskBytes(true)), [...Buffer.from('\uFEFFOne\r\nTwo 🧭\r\n')]);
    assert.deepEqual(await p.evaluate(()=>diskBytes(false)), [...Buffer.from(initial)]);
    await p.click('#files [title="Alpha.md"]');
    await edit(p);
    await p.fill('#editor','Local revision\n');
    await p.evaluate(value=>window.externalWrite(value),external);
    await save(p);
    await p.waitForSelector('#dialog[open]');
    assert.match(await p.innerText('#dialog'),/disk copy changed/);
    assert.equal(await p.inputValue('#editor'),'Local revision\n');
    assert.deepEqual(await p.evaluate(()=>diskBytes(false)), [...Buffer.from(external)]);
    await closeDialog(p);
    await p.evaluate(value=>window.externalWrite(value),initial);
    // Hold the writer while a newer edit checkpoints against the old base.
    await p.evaluate(()=>{
      const method=FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable=async function(options) {
        FileSystemFileHandle.prototype.createWritable=method;
        await new Promise(resolve=>{window.continueSave=resolve;});
        return method.call(this,options);
      };
    });
    await save(p);
    await p.waitForFunction(()=>!!window.continueSave);
    await p.fill('#editor','Even newer\n');
    await ready(p);
    await p.evaluate(()=>window.continueSave());
    await p.waitForFunction(()=>!busy && changed());
    await ready(p);
    assert.deepEqual(await p.evaluate(()=>diskBytes(false)),[...Buffer.from('\uFEFFLocal revision\r\n')]);
    await review(p);
    assert.equal(await p.locator('#recoverPanel pre').first().textContent(),'\uFEFFEven newer\r\n');
    assert.match(await p.innerText('#compare'),/Disk text matches the original base/);
    await ctx.close();
    console.log('PASS',optional?'full':'core only','append and restart, unchanged disk, live-review races, copy BOM/CRLF, conflicts, edit during save');
  }
  try {
    await testPanes();
    await testFolder(full,true);
    await testFolder(core,false);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e.stack.slice(0,700)); process.exitCode=1; });

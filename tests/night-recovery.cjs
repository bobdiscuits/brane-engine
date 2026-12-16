// node tests/night-recovery.cjs core.html [full.html]
// Synthetic renderer-loss tests for the local editor. Chromium's Page.crash
// is sent only to a disposable test tab in a browser launched by this test.
// No user profile, actual vault or network. This does not simulate power loss.
'use strict';
const {chromium}=require('playwright');
const {readFile}=require('node:fs/promises');
const {basename}=require('node:path');
const assert=require('node:assert/strict');
const origin='https://brane.test/';
const base='\uFEFFBase\r\nOriginal\r\n';
const diskText=text=>'\uFEFF'+text.replaceAll('\n','\r\n');
const older='First 🪴\n';
const newer='Second 🧭\n';

async function fixture(browser,body,test,...options) {
  const ctx=await browser.newContext({offline:true,viewport:{width:1280,height:800}});
  const errors=[];
  await ctx.route(origin,r=>r.fulfill({contentType:'text/html',body}));
  ctx.on('request',r=>{if (/^https?:/.test(r.url()) && r.url()!==origin) errors.push('network request');});
  ctx.on('weberror',e=>errors.push(e.error().message));
  async function open() {
    const p=await ctx.newPage();
    p.setDefaultTimeout(7000);
    await p.goto(origin);
    await p.waitForSelector('#md > *');
    return p;
  }
  try {
    await test(open,...options);
    assert.deepEqual(errors,[]);
  } finally { await ctx.close(); }
}

async function crash(p) {
  assert.equal(p.url(),origin);
  const channel=await p.context().newCDPSession(p);
  const crashed=p.waitForEvent('crash');
  const interrupted=channel.send('Page.crash').catch(()=>{});
  await crashed;
  await p.close();
  await interrupted;
}

const badge=(p,label)=>p.waitForFunction(x=>document.querySelector('#recovery span').textContent===x,label);
const edit=p=>p.click('.modes [data-mode=edit]');
const save=p=>p.click('#editing [data-do=save]');
const bytes=p=>p.evaluate(async()=>[...new Uint8Array(await (await fixtureFile.getFile()).arrayBuffer())]);
async function type(p,text) {
  await p.fill('#editor',text);
  await p.evaluate(()=>recovery.drain());
}
async function review(p) {
  await p.click('#recovery');
  await p.click('[data-review="0"]');
  await p.waitForSelector('#compare');
  return p.locator('#recoverPanel pre').first().textContent();
}

// Block fingerprinting immediately before the corresponding IndexedDB work.
// The original crypto implementation still computes the hash when released.
async function gate(p) {
  await p.evaluate(()=>{
    const digest=SubtleCrypto.prototype.digest;
    window.gates=[];
    SubtleCrypto.prototype.digest=async function(...args) {
      await new Promise(resolve=>gates.push(resolve));
      return digest.apply(this,args);
    };
  });
}
const waiting=(p,n)=>p.waitForFunction(n=>gates.length===n,n);
const release=(p,i)=>p.evaluate(i=>gates[i](),i);

async function abrupt(open,stage) {
  const p=await open();
  await edit(p);
  const initial=await p.inputValue('#editor');
  if (stage==='acknowledged') {
    await type(p,older);
    await badge(p,'Checkpoint');
  }
  await gate(p);
  if (stage==='overlap') {
    await type(p,older);
    await waiting(p,1);
  }
  await type(p,newer);
  if (stage==='overlap') await release(p,0);
  await waiting(p,stage==='overlap'?2:1);
  const observed=await p.innerText('#recovery');
  assert.equal(await p.inputValue('#editor'),newer);
  await crash(p);
  const r=await open();
  await edit(r);
  assert.equal(await r.inputValue('#editor'),initial,'sample was never saved');
  if (stage==='before-first') {
    await r.click('#recovery');
    await r.waitForSelector('#checkpoints');
    assert.equal(await r.locator('[data-review]').count(),0);
  } else {
    assert.equal(await review(r),older,'only the committed checkpoint survives');
    assert.match(await r.innerText('#compare'),/matches the original base/);
  }
  assert.equal(observed,'Pending','the visible newer draft must not be marked as committed');
  console.log('PASS renderer loss',stage);
}

async function sameText(open) {
  const p=await open();
  await edit(p);
  await gate(p);
  // An equality check alone would incorrectly acknowledge the final A when the
  // first A lands. B can still replace that copy before the third write commits.
  await type(p,older);
  await waiting(p,1);
  await type(p,newer);
  await type(p,older);
  await release(p,0);
  await waiting(p,2);
  assert.equal(await p.innerText('#recovery'),'Pending');
  await release(p,1);
  await waiting(p,3);
  assert.equal(await p.innerText('#recovery'),'Pending');
  await release(p,2);
  await badge(p,'Checkpoint');
  await p.close();
  const r=await open();
  assert.equal(await review(r),older);
  await r.selectOption('#recoverPanel select','1');
  assert.equal(await r.locator('#recoverPanel pre').first().textContent(),newer);
  console.log('PASS queued A-B-A revision identity and stored history');
}

async function saveFirst(open) {
  const p=await open();
  await edit(p);
  await gate(p);
  await type(p,older);
  await waiting(p,1);
  await save(p);
  await p.waitForFunction(()=>!busy && !changed());
  await release(p,0);
  // The recovery panel waits for both the late checkpoint and the removal
  // queued by Save. A stale callback must not leave an empty shelf marked.
  await p.click('#recovery');
  await p.waitForSelector('#checkpoints');
  assert.equal(await p.locator('[data-review]').count(),0);
  assert.equal(await p.innerText('#recovery'),'');
  await p.close();
  const r=await open();
  await edit(r);
  assert.equal(await r.inputValue('#editor'),older);
  console.log('PASS explicit save supersedes a delayed checkpoint callback');
}

async function quota(open) {
  const p=await open();
  await edit(p);
  await type(p,older);
  await badge(p,'Checkpoint');
  await p.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args) {
      if (this.name!=='drafts') return put.apply(this,args);
      IDBObjectStore.prototype.put=put;
      throw new DOMException('Simulated quota exhaustion','QuotaExceededError');
    };
  });
  await type(p,newer);
  await badge(p,'Unavailable');
  assert.match(await p.getAttribute('#recovery','title'),/QuotaExceededError/);
  assert.equal(await p.inputValue('#editor'),newer);
  assert.equal(await p.evaluate(()=>changed()),true);
  const download=p.waitForEvent('download');
  await p.click('#editing [data-do=export]');
  assert.equal(await readFile(await (await download).path(),'utf8'),newer);
  assert.equal(await review(p),older);
  await p.keyboard.press('Escape');
  await type(p,'Storage restored');
  await badge(p,'Checkpoint');
  await p.close();
  const r=await open();
  assert.equal(await review(r),'Storage restored');
  assert.equal(await r.locator('#recoverPanel option').count(),2);
  await r.selectOption('#recoverPanel select','1');
  assert.equal(await r.locator('#recoverPanel pre').first().textContent(),older);
  console.log('PASS injected quota failure, preserved prior draft, export and retry');
}

async function folder(p,seed,second=false) {
  await p.evaluate(async ({initial,second})=>{
    const root=await navigator.storage.getDirectory();
    const dir=await root.getDirectoryHandle('Synthetic',{create:true});
    window.showDirectoryPicker=async()=>dir;
    window.fixtureFile=await dir.getFileHandle('Alpha.md',{create:!!initial});
    if (second) await dir.getFileHandle('Bravo.md',{create:true});
    window.externalWrite=async text=>{
      const out=await fixtureFile.createWritable();
      await out.write(text);
      await out.close();
    };
    if (initial) await externalWrite(initial);
  },{initial:seed,second});
  await p.click('[data-do=open]');
  await p.waitForSelector('#files [title="Alpha.md"]');
}

async function disk(open,stage) {
  const p=await open();
  await folder(p,base,stage==='switch');
  await edit(p);
  await type(p,older);
  await badge(p,'Checkpoint');
  await p.evaluate(stage=>{
    // For conflict, race an external edit between the two base checks.
    // Otherwise pause the real OPFS writer after writing but before close.
    const target=stage==='conflict'?FileSystemFileHandle.prototype:FileSystemWritableFileStream.prototype;
    const key=stage==='conflict'?'createWritable':'write';
    const original=target[key];
    target[key]=async function(...args) {
      target[key]=original;
      if (stage!=='conflict') await original.apply(this,args);
      await new Promise(resolve=>{window.continueSave=resolve;});
      if (stage==='conflict') return original.apply(this,args);
    };
  },stage);
  await save(p);
  await p.waitForFunction(()=>!!window.continueSave);
  if (stage==='switch') {
    await p.click('#files [title="Bravo.md"]');
    await edit(p);
    await type(p,newer);
    await badge(p,'Checkpoint');
    await p.evaluate(()=>window.continueSave());
    await p.waitForFunction(()=>!busy);
    assert.equal(await p.innerText('#recovery'),'Checkpoint');
    assert.equal(await review(p),newer);
    assert.equal(await p.innerText('#recoverPanel h3'),'Bravo.md');
    assert.deepEqual(await bytes(p),[...Buffer.from(diskText(older))]);
    console.log('PASS deferred save keeps the active note’s checkpoint status');
    return;
  }
  await type(p,newer);
  await badge(p,'Checkpoint');
  let expected=base;
  if (stage==='conflict') {
    expected='\uFEFFEdit\r\nExternal\r\n';
    assert.equal(Buffer.byteLength(expected),Buffer.byteLength(base));
    await p.evaluate(text=>externalWrite(text),expected);
    await p.evaluate(()=>window.continueSave());
    await p.waitForSelector('#dialog[open]');
    assert.match(await p.innerText('#dialog'),/disk copy changed/);
    await p.keyboard.press('Escape');
  } else if (stage==='committed') {
    expected=diskText(older);
    await p.evaluate(()=>window.continueSave());
    await p.waitForFunction(()=>!busy && changed());
    await p.evaluate(()=>recovery.drain());
    await badge(p,'Checkpoint');
  }
  assert.equal(await p.inputValue('#editor'),newer);
  assert.deepEqual(await bytes(p),[...Buffer.from(expected)]);
  await crash(p);
  const r=await open();
  await folder(r);
  assert.deepEqual(await bytes(r),[...Buffer.from(expected)]);
  assert.equal(await review(r),diskText(newer));
  assert.equal(await r.locator('#recoverPanel option').count(),2);
  assert.match(await r.innerText('#compare'),stage==='conflict'?/Disk text differs/:/Disk text matches/);
  await r.click('#copyDraft');
  await r.waitForFunction(()=>files[current].path==='Recovered/Alpha.md');
  assert.equal(await r.evaluate(()=>files[current].text),diskText(newer));
  assert.deepEqual(await bytes(r),[...Buffer.from(expected)]);
  console.log('PASS OPFS restart and copy after deferred save',stage);
}

(async()=>{
  const files=process.argv.slice(2);
  assert(files.length,'Supply a trusted standalone sample build');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--disable-crash-reporter','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    for (const file of files) {
      console.log('Testing',basename(file));
      const html=await readFile(file);
      for (const stage of ['before-first','acknowledged','overlap']) await fixture(browser,html,abrupt,stage);
      await fixture(browser,html,sameText);
      await fixture(browser,html,saveFirst);
      await fixture(browser,html,quota);
      for (const stage of ['interrupted','committed','conflict','switch']) await fixture(browser,html,disk,stage);
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e.stack.slice(0,900)); process.exitCode=1;});

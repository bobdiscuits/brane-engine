// Exercise actual ZIP creation, CRC verification and Open ZIP in an isolated page.
// No OS file access. Capture the Blob before a download would start.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const page = await browser.newPage({offline:true});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('Network request'); });
    await page.goto(pathToFileURL(process.argv[2] || 'Brane.html').href);
    await page.waitForSelector('#md .bp-card[data-wave=ready]');
    await page.evaluate(async()=>{
      const long='東京/'+'Folder/'.repeat(40)+'Café.md';
      const docs=[{path:'A.md',text:'first'}, {path:'B.md',text:''},
        {path:long,text:'résumé Δ'}, {path:'Tail.md',text:'z'.repeat(2097151)},
        {path:'Last.md',text:'last'}];
      const original=files, selected=current;
      const url=URL.createObjectURL, click=HTMLAnchorElement.prototype.click;
      let archive;
      try {
        files=docs;
        current=0;
        URL.createObjectURL=blob=>{archive=blob;return url.call(URL,blob);};
        HTMLAnchorElement.prototype.click=()=>{};
        await exportVaultZip();
      } finally {
        files=original;
        current=selected;
        URL.createObjectURL=url;
        HTMLAnchorElement.prototype.click=click;
      }
      const entries=await readBraneZip(archive,async()=>{});
      const {data,skipped}=await scan(entries);
      if(skipped||data.length!==docs.length||!docs.every(d=>data.some(r=>r.path===d.path&&r.text===d.text)))
        throw Error('Mixed-window recovery failed');
      const bytes=new Uint8Array(await archive.arrayBuffer());
      const dir=new DataView(bytes.buffer).getUint32(bytes.length-6,true);
      // First local entry is A.md plus five bytes. First central entry has a four-byte name.
      if(bytes[30]!==65||bytes[39+30]!==66||bytes[dir+50+46]!==66)throw Error('Fixture order');
      for(const [why,modify] of [
        ['case-only collision',b=>{b[39+30]=b[dir+50+46]=97;}],
        ['local path mismatch',b=>{b[30]=90;}],
        ['offset mismatch',b=>{b[dir+50+42]++;}],
        ['first checksum',b=>{b[34]^=1;}],
        ['last checksum',b=>{b[dir-1]^=1;}]
      ]){
        const copy=bytes.slice();
        modify(copy);
        const transfer=new DataTransfer();
        transfer.items.add(new File([copy],'Check.zip'));
        $('#zipPicker').files=transfer.files;
        await $('#zipPicker').onchange({target:$('#zipPicker')});
        if(files!==original||current!==selected||!$('#toast').textContent.includes('could not be opened'))
          throw Error('Missing refusal or changed vault for '+why);
      }
    });
    console.log('PASS mixed windows, empty note, long Unicode path, case collision, local header, offset and CRC checks');
    for (const [count,limit] of [[1,'4 MiB'], [10,null], [11,'40 MiB']]) {
      const result = await page.evaluate(async count => {
        const block = 'é'.repeat(2*1024*1024); // 4 MiB UTF-8, only 2 Mi characters
        const docs = Array.from({length:count}, (_,i)=>({
          path:'T'+i+'.md', text: i===10 ? 'x' : block + (count===1 ? 'x' : '')
        }));
        const original = files, selected = current, before = files[current].text;
        let archive;
        const objectURL = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
        try {
          files = docs;
          current = 0;
          URL.createObjectURL = blob => { archive = blob; return objectURL.call(URL, blob); };
          HTMLAnchorElement.prototype.click = () => {};
          await exportVaultZip();
        } finally {
          files = original;
          current = selected;
          URL.createObjectURL = objectURL;
          HTMLAnchorElement.prototype.click = click;
        }
        const message = $('#toast').textContent;
        if (!archive) throw Error(message);
        const extracted = await readBraneZip(archive);
        if (extracted.length !== docs.length) throw Error('File count changed');
        for (let i=0;i<docs.length;i++) {
          if (extracted[i].path!==docs[i].path || await extracted[i].file.text()!==docs[i].text)
            throw Error('Content changed');
        }
        const dt = new DataTransfer();
        dt.items.add(new File([archive], 'Backup.zip'));
        $('#zipPicker').files = dt.files;
        await $('#zipPicker').onchange({target:$('#zipPicker')});
        return {message, opened:$('#toast').textContent, retained:files===original && files[current].text===before,
          restored:files.length===docs.length && files.every(f=>docs.some(d=>d.path===f.path&&d.text===f.text))};
      }, count);
      console.log(result);
      if (limit) {
        assert(result.retained && result.message.includes(limit) && result.opened.includes(limit));
        assert(!result.message.includes('Use Open ZIP'));
      } else assert(result.restored && result.message.includes('Use Open ZIP'));
    }
    // A corrupt file gets skipped and must not consume valid notes' 40 MiB allowance.
    const scanned = await page.evaluate(async () => {
      const good = new File(['a'.repeat(4*1024*1024)], 'test.md');
      const invalid = new File([Uint8Array.of(255)], 'bad.md');
      const entries = Array.from({length:10}, (_,i) => ({path:'G'+i+'.md',file:good}));
      const {data, skipped} = await scan([{path:'bad.md',file:invalid}, ...entries]);
      return [data.length, skipped];
    });
    assert.deepEqual(scanned,[10,1]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e.message.slice(0,450)); process.exitCode=1; });

// Run the actual browser importer with delayed synthetic files and handles.
const {chromium}=require('playwright'), assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{
    const p=await b.newPage({offline:true}),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
    await p.goto(pathToFileURL(process.argv[2]).href);
    await p.waitForSelector('#md h1');
    const result=await p.evaluate(async()=>{
      const values=Array.from({length:19},(_,i)=>'\uFEFFtest '+i+' 🧭\r\nnext\r');
      let busy=0,max=0;
      const rows=values.map((s,i)=>({path:'notes/'+i+'.md',file:{size:enc.encode(s).length,
        async arrayBuffer(){max=Math.max(max,++busy);await new Promise(r=>setTimeout(r,10-i%10));--busy;return enc.encode(s).buffer}}}));
      const malformed={path:'broken.md',file:new File([Uint8Array.of(255)],'broken.md')};
      const tooBig={path:'huge.md',file:{size:1+intake.noteBytes,arrayBuffer(){throw RangeError('read too much')}}};
      const media={path:'photo.png',file:new File(['asset'],'photo.png')};
      const hidden={path:'.hidden/a.md',file:tooBig.file};
      const {data,skipped}=await scan([...rows,malformed,tooBig,hidden,media]);
      const localMax=max;
      max=0;
      const handles=rows.map(({file,path})=>({path,handle:{async getFile(){return file}}}));
      const f=await scan(handles);
      const handleMax=max;
      const copies = v=>values.every((text,i)=>v.data.find(row=>row.path===rows[i].path)?.text===text);
      const old={...intake},orig=files;
      let count=false,overflow=false,ok=false;
      try{
        intake.files=19;
        const near=await scan([malformed,...rows]);
        ok=near.skipped===1 && near.data.length===19;
        try {await scan([...rows,media])} catch(e){count=e.message.includes('12,000')}
        intake.markdownBytes=rows[0].file.size;
        try {await scan([rows[0],malformed,rows[1]])} catch(e){overflow=e.message.includes('40 MiB')}
      }finally{Object.assign(intake,old)}
      return [localMax,handleMax,copies({data}),copies(f),data.length,skipped,count,overflow,ok,files===orig,busy];
    });
    assert.deepEqual(result,[8,2,true,true,20,2,true,true,true,true,0]);
    const legacy=await b.newPage({offline:true});
    legacy.setDefaultTimeout(12000);
    legacy.on('pageerror',e=>errors.push(e.message));
    await legacy.addInitScript(()=>Object.defineProperty(Uint8Array,'fromBase64',{value:undefined}));
    await legacy.goto(pathToFileURL(process.argv[2]).href);
    await legacy.waitForSelector('#md .bp-card[data-wave=ready]');
    const verify=async page=>page.evaluate(()=>[Array.from(decodeBytes('AP8BgA==')),files.map(f=>f.path),rust('inspect')]);
    assert.deepEqual(await verify(legacy),await verify(p));
    assert.deepEqual(errors,[]);
    console.log('PASS identical sample data and playable audio with fallback byte decoding');
    console.log('PASS bounded reads, exact BOM and mixed newline text, hidden/invalid/large files, read handles, count and byte guards, no partial switch');
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

// Local, synthetic benchmark. No file system handles, servers or real notes.
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const target of process.argv.slice(2)) {
      const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 860 } });
      await page.goto(pathToFileURL(target).href);
      await page.waitForSelector('#md .bp-card[data-wave=ready]');
      const result = await page.evaluate(async () => {
        const n = 5000;
        const docs = Array.from({ length: n }, (_, i) => ({
          path: 'Lab/Note ' + i + '.md',
          text: '# Note ' + i + '\n\n[[Lab/Note ' + ((i+1)%n) + ']] [[Lab/Note ' +
            ((i+37)%n) + ']] [[Lab/Note ' + ((i+101)%n) + ']]',
        }));
        // Include synchronous style/layout. Frame scheduling and rasterization are separate.
        const time = (fn) => {
          const start = performance.now();
          fn();
          document.body.getBoundingClientRect();
          return +(performance.now() - start).toFixed(2);
        };
        const median = async (fn) => {
          const times = [];
          for (let i = 0; i < 11; i++) {
            await new Promise(requestAnimationFrame);
            const elapsed = time(() => fn(i));
            if (i >= 2) times.push(elapsed);
          }
          return times.sort((a,b)=>a-b)[4];
        };
        const loadMs = time(() => load(docs,'snapshot','Lab'));
        const rows = document.querySelectorAll('#files .note').length;
        const navigateMs = await median(i => go(i + 1));
        const filterMs = await median(i => {
          q.value = i % 2 ? 'note' : 'path:Lab';
          list();
        });
        q.value = '';
        go(0, 'graph');
        // The default for large fixtures is now the full-vault canvas.
        // Retain the original bounded SVG workload in both builds.
        document.querySelector('#graph [data-scope=local]')?.click();
        const svg = document.querySelector('#graph .network');
        if (!svg || !svg.getBoundingClientRect().width) throw Error('Local graph failed to open');
        // This measures input handler cost only. The next frame can run a deferred draw.
        const wheelHandlersMs = await median(i=>{
          for(let j=0;j<12;j++) svg.dispatchEvent(new WheelEvent('wheel',{
            clientX:640, clientY:400, deltaY:i%2 ? 2 : -2, cancelable:true }));
        });
        return {notes:n,rows,loadMs,navigateMs,filterMs,wheelHandlersMs};
      });
      console.log(JSON.stringify({build:require('node:path').basename(target),...result}));
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});

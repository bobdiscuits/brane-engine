// Reproducible, synthetic second-half-year workload. No Jira API, files or credentials.
// node tests/case-load.cjs Brane.html    (Playwright and CHROME_BIN as in tests/current.cjs)
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const p = await browser.newPage({offline: true, viewport: {width: 1440, height: 860}});
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.on('request', r => { if (/^https?:/.test(r.url())) errors.push('Network request'); });
    await p.goto(pathToFileURL(process.argv[2] || 'Brane.html').href);
    await p.waitForSelector('#md .bp-card[data-wave=ready]');
    const result = await p.evaluate(async () => {
      const cases = 100, tickets = 6000;
      const docs = Array.from({length:cases}, (_, i) => ({
        path: 'Cases/C-' + i + '.md', text: '# Case ' + i + '\n\n#case\n'
      }));
      const evidence = 'Observed delayed refresh after waking. Retry completed. Check the queue depth. ';
      for (let i = 0; i < tickets; i++) {
        const date = new Date(Date.UTC(2026, 6 + Math.floor(i/1000), 1 + i%28)).toISOString().slice(0,10);
        docs.push({
          path: 'Tickets/SIM-' + i + '.md',
          text: '---\nsource_id: ' + (100000+i) + '\ncreated: ' + date +
            '\n---\n# SIM-' + i + '\n\n#state/' + (i%4 ? 'closed' : 'open') +
            ' #component/queue\n\n[[Cases/C-' + (i%cases) + ']]\n\n' + evidence.repeat(18)
        });
      }
      function measure(fn) {
        const t = performance.now();
        const value = fn();
        return {ms: +(performance.now()-t).toFixed(2), value};
      }
      const bytes = docs.reduce((n,f) => n + enc.encode(f.text).length,0);
      const loadMs = measure(() => load(docs, 'snapshot', 'Synthetic cases')).ms;
      const id = path => files.findIndex(f => f.path === path);
      const a = id('Tickets/SIM-0.md'), b = id('Tickets/SIM-5900.md');
      const query = 'path:Tickets #state/open #component/queue';
      const search = () => rust('search', {query});
      const trace = () => rust('trace', {id: a, end: b});
      const route = trace().map(h => files[h.to].path);
      const hits = search().length;
      const samples = {search: [], trace: [], edit: []};
      for (let i = 0; i < 13; i++) {
        await new Promise(requestAnimationFrame);
        const s = measure(search), t = measure(trace);
        // Mirror flush() without the UI debounce, disk access or rendering.
        const e = measure(() => rust('put', {id:a, file:{
          path:files[a].path, text:files[a].text + '\nRevision ' + i
        }}));
        if (i >= 2) {
          samples.search.push(s.ms);
          samples.trace.push(t.ms);
          samples.edit.push(e.ms);
        }
      }
      const medianMs = Object.fromEntries(Object.entries(samples).map(([k,v]) =>
        [k,v.sort((a,b)=>a-b)[Math.floor(v.length/2)]]));
      rust('put', {id:a, file:{path:files[a].path, text:'#state/closed\n[[Cases/C-1]]'}});
      return {bytes, loaded:files.length, loadMs, medianMs, hits, route,
        afterHits:search().length, oldRoute:trace()};
    });
    console.log(JSON.stringify(result));
    assert.equal(result.loaded, 6100);
    assert.equal(result.hits, 1500);
    assert.deepEqual(result.route, ['Cases/C-0.md','Tickets/SIM-5900.md']);
    assert.equal(result.afterHits, 1499);
    assert.equal(result.oldRoute, null);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e.message.slice(0,500)); process.exitCode=1; });

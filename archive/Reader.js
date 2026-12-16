'use strict';
(() => {
  const el = id => document.getElementById(id);
  const make = (tag, cls, text) => {
    const item = document.createElement(tag);
    if (cls) item.className = cls;
    if (text !== undefined) item.textContent = text;
    return item;
  };
  const fmt = number => number.toLocaleString('en-US');
  const short = path => path.split('/').at(-1).replace(/\.md$/i, '');
  const button = (label, action, cls) => {
    const b = make('button', cls, label);
    b.addEventListener('click', action);
    return b;
  };
  const date = timestamp => {
    const day = new Date(timestamp * 1000);
    if (!Number.isFinite(day.valueOf())) return 'Unknown observation date';
    return day.toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'});
  };
  const human = err => typeof err === 'string' ? err : err.message || 'Unable to read the archive.';
  function status(text = '') {
    el('alert').textContent = text;
    el('alert').hidden = !text;
  }

  // The native layer holds the database reference. A ticket only addresses
  // the current selection. Older replies cannot switch files or revisions.
  const host = envelope => window.webkit.messageHandlers.archive.postMessage(JSON.stringify(envelope));
  let model = null, session = 0, opening = false, timer;
  const generation = {search:0, show:0, trace:0, map:0};
  const obsolete = Symbol('superseded');
  function cancel(key) { generation[key]++; }
  async function ask(op, fields = {}) {
    const turn = session, id = ++generation[op], {revision, ticket} = model;
    const stale = () => session !== turn || generation[op] !== id;
    try {
      const raw = await host({op, revision, ticket, ...fields});
      if (stale()) throw obsolete;
      const data = JSON.parse(raw);
      if (data.view !== revision) throw Error('Revision mismatch. Reopen the database.');
      return data;
    } catch (err) {
      if (stale()) throw obsolete;
      throw err;
    }
  }

  async function openArchive(op) {
    if (opening) return;
    opening = true;
    el('open').disabled = el('sample').disabled = el('cases').disabled = true;
    document.body.setAttribute('aria-busy','true');
    document.querySelector('.workspace').inert = true;
    if (op==='cases') el('cases').textContent='Loading…';
    status();
    try {
      const reply = await host({op});
      const meta = JSON.parse(reply.stats);
      if (!Number.isSafeInteger(meta.revision) || meta.revision < 1)
        throw Error('This database has no readable revisions.');
      const demo = reply.sample, investigation = op==='cases';
      el('sample').setAttribute('aria-pressed',String(op==='sample'));
      el('cases').setAttribute('aria-pressed',String(investigation));
      model = {ticket:reply.ticket, demo, investigation, auto:demo, max:meta.revision, revision:meta.revision,
        path:'', line:0, note:null, from:investigation?'Tickets/TS-0001.md':demo?'Opening.md':'',
        to:investigation?'Tickets/TS-0002.md':demo?'Bridge.md':'',
        mode:'trace', offset:0, edition:0};
      el('vault').textContent = investigation ? 'Case archive' : demo ? 'Saltglass' : 'Local database';
      el('count').textContent = fmt(meta.notes)+' current notes';
      el('revision').max = meta.revision;
      el('search').value = investigation ? '#pair' : '';
      await change(meta.revision);
    } catch (err) {
      if (!human(err).includes('Cancelled')) status(human(err));
    } finally {
      opening = false;
      el('open').disabled = el('sample').disabled = el('cases').disabled = false;
      el('cases').textContent='Cases';
      document.body.setAttribute('aria-busy','false');
      document.querySelector('.workspace').inert = false;
    }
  }

  function clearReader(message) {
    cancel('show');
    model.note = null;
    el('nearby').disabled = true;
    el('page').replaceChildren();
    el('intro').replaceChildren(make('p', 'empty', message));
    el('fileInfo').textContent = el('lineInfo').textContent = '';
    el('from').disabled = el('to').disabled = true;
    el('linePages').hidden = true;
  }
  function updateTabs() {
    const trace = model.mode === 'trace';
    el('trace').setAttribute('aria-pressed', String(trace));
    el('nearby').setAttribute('aria-pressed', String(!trace));
    el('route').hidden = !trace;
    el('map').hidden = trace;
    el('nearby').disabled = model.revision !== model.max || !model.note;
    el('nearby').title = model.revision !== model.max ? 'Return to the latest revision to see Nearby' :
      'Explore up to two links from the open note';
  }
  async function change(revision) {
    if (!model) return;
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > model.max) {
      el('revision').value = model.revision;
      status('Choose a revision between 1 and '+fmt(model.max)+'.');
      return;
    }
    const turn = ++session;
    document.body.dataset.ready = '';
    clearTimeout(timer);
    status();
    model.revision = revision;
    model.offset = 0;
    model.mode = 'trace';
    el('revision').disabled = el('trace').disabled = el('search').disabled = false;
    el('revision').value = revision;
    el('revision').style.width = Math.max(4, String(model.max).length+2)+'ch';
    el('outof').textContent = 'of '+fmt(model.max);
    el('prev').disabled = revision === 1;
    el('next').disabled = el('latest').disabled = revision === model.max;
    el('observed').textContent = 'Reading revision '+fmt(revision);
    el('filename').textContent = 'Source';
    el('filename').removeAttribute('title');
    el('count').hidden = revision !== model.max;
    el('route').replaceChildren();
    el('map').replaceChildren();
    el('sideNote').textContent = '';
    el('side').scrollTop = 0;
    clearReader('Opening this revision…');
    updateTabs();
    const view = model.path && !model.auto ? read(model.path, 0, false, true) : Promise.resolve();
    const results = search(0, !model.path && !model.auto);
    await Promise.all([results, view, trace(model.auto)]);
    if (turn === session && el('alert').hidden) document.body.dataset.ready = 'yes';
  }

  function selected() {
    for (const b of el('results').children)
      b.setAttribute('aria-current', String(b.dataset.path === model.path));
  }

  function prepareSearch() {
    el('resultStatus').textContent = 'Searching…';
    el('pageInfo').textContent = '';
    el('pages').hidden = true;
    el('results').replaceChildren();
    el('method').textContent = 'Revision '+fmt(model.revision);
  }

  async function search(offset = 0, first = false, focus = false) {
    if (!model) return;
    clearTimeout(timer);
    prepareSearch();
    first = first || (!model.path && !model.auto);
    const value = el('search').value;
    if (new TextEncoder().encode(value).byteLength>4096 || value.trim().split(/\s+/).length>64) {
      el('resultStatus').textContent='Query too long';
      status('Use up to 64 terms and 4,096 bytes.');
      return;
    }
    try {
      const r = await ask('search', {query:value, offset});
      model.offset = offset;
      const list = el('results');
      list.scrollTop = 0;
      for (const {path} of r.hits) {
        const b = button('', () => read(path,0,true), 'pick');
        b.dataset.path = path;
        b.title = path;
        b.append(el('filename').previousElementSibling.cloneNode(true));
        const label = make('span','',short(path));
        if (path.includes('/')) label.append(make('small','',path.slice(0,path.lastIndexOf('/'))));
        b.append(label);
        list.append(b);
      }
      selected();
      el('resultStatus').textContent = r.hits.length ? (value ? 'Matches' : 'Notes') : 'No matches';
      el('pageInfo').textContent = r.hits.length ? fmt(offset+1)+'–'+fmt(offset+r.hits.length)+(r.more?' +':'') : '';
      el('pages').hidden = !offset && !r.more;
      el('backPage').disabled = !offset;
      el('nextPage').disabled = !r.more;
      el('method').textContent = ({ 'current-index':'Live index', 'historical-overlay':'Earlier matches restored', 'historical-scan':'Historical scan' }[r.method]) +
          ' · revision '+fmt(r.view);
      el('observed').textContent = 'Imported '+date(r.viewObserved);
      if (focus) list.firstElementChild?.focus();
      if (first) {
        if (r.hits.length) await read(r.hits[0].path,0,false,true);
        else clearReader('No notes match. Change your search or choose a different revision.');
      }
    } catch (err) {
      if (err === obsolete) return;
      el('resultStatus').textContent = 'Search unavailable';
      status(human(err));
    }
  }

  // Limit both visual line count and UTF-16 units. A valid 4 MiB Markdown
  // file might contain a single line. Keep its full text and page through
  // it without splitting a surrogate pair or counting a continuation twice.
  function pagesOf(text) {
    const pages = [];
    let offset = 0, line = 1;
    do {
      const start = offset, first = line;
      while (offset < text.length && offset-start < 32768 && line-first < 160) {
        if (text.charCodeAt(offset++) === 10) line++;
      }
      if (offset<text.length && /[\uD800-\uDBFF]/.test(text[offset-1])) offset--;
      pages.push({start,end:offset,first,last:Math.max(first,line-(text[offset-1]==='\n'?1:0))});
    } while (offset<text.length);
    return pages;
  }

  function linePage(index) {
    if (!model.note) return;
    const {body,pages} = model.note;
    const {start,end,first,last}=pages[index];
    const list = document.createDocumentFragment();
    let number=first;
    const portion=body.slice(start,end);
    const segments=portion.split('\n');
    if (!segments.at(-1))segments.pop();
    for (const raw of segments) {
      const value=raw.replace(/\r$/,'');
      const line = make('div','line'+(!value?' blank':/^#/.test(value)?' heading':''));
      const ln = make('span','ln',String(number));
      ln.setAttribute('aria-hidden','true');
      const words = make('span','words',value);
      line.append(ln,words);
      if (number === model.line) line.setAttribute('aria-current','location');
      list.append(line);
      number++;
    }
    if (!body) list.append(make('p','empty','This note is empty.'));
    model.edition = index;
    el('earlier').disabled = index === 0;
    el('later').disabled = index+1 === pages.length;
    el('linePages').hidden = pages.length<=1;
    const suffix = pages.length>1 ? ' · '+fmt(index+1)+'/'+fmt(pages.length) : '';
    el('lineInfo').textContent = body ? 'Lines '+fmt(first)+'–'+fmt(last)+suffix : 'No lines';
    el('page').replaceChildren(list);
    el('document').scrollTop = 0;
    const match = el('page').querySelector('[aria-current]');
    if (match) {
      el('lineInfo').textContent = 'Cited line '+fmt(model.line)+suffix;
      match.scrollIntoView({block:'nearest'});
    }
  }

  async function read(path, line = 0, focus = false, preserveTour = false) {
    if (!preserveTour) model.auto = false;
    if (focus) status();
    model.path = path;
    model.line = line;
    selected();
    clearReader('Reading…');
    el('filename').textContent = el('filename').title = path;
    el('document').scrollTop = 0;
    updateTabs();
    if (model.mode === 'map') {
      cancel('map');
      el('map').replaceChildren(make('p','','Reading the selected note…'));
    }
    try {
      const doc = await ask('show', {path});
      if (doc.missing) {
        clearReader('This note was not present at this revision. Choose a note from the list.');
        return;
      }
      model.note = doc;
      doc.pages = pagesOf(doc.body);
      updateTabs();
      if (model.mode === 'map') nearby();
      const lead = el('intro');
      lead.replaceChildren();
      if (model.investigation && /TS-000[12]\.md$/.test(path)) {
        investigationIntro(lead);
      } else if (model.demo && line && /^Guide .+\.md$/.test(path)) {
        lead.append(make('div','eyebrow','SALTGLASS  /  FICTIONAL ARCHIVE'),
          make('h1','','When did the bridge open?'),
          make('p','','Two guidebooks give different years. Change the revision to see which source the bridge note cited at the time.'));
      } else {
        lead.append(make('div','eyebrow','SOURCE  /  REVISION '+fmt(model.revision)),
                    make('h1','',short(path)));
      }
      el('from').disabled = el('to').disabled = false;
      el('fileInfo').textContent = 'Text from revision '+fmt(doc.revision)+' · '+date(doc.observed);
      linePage(Math.max(0,doc.pages.findIndex(p=>p.last>=line)));
      if (focus) el('document').focus({preventScroll:true});
    } catch (err) {
      if (err === obsolete) return;
      clearReader('Source unavailable.');
      status(human(err));
    }
  }

  function investigationIntro(lead) {
    lead.append(make('div','eyebrow','FICTIONAL CASES  /  JUL–DEC 2026'),
      make('h1','','Why were these reports grouped together?'),
      make('p','','Follow two tickets through a change of diagnosis. Clear #pair to browse the full collection.'));
    for (const [rev,title] of [[3,'Sep · First theory'],[4,'Oct · Split'],[6,'Dec · Reunited']]) {
      const b=button(title,()=>{model.auto=true;change(rev)});
      b.disabled=rev===model.revision;
      lead.append(b);
    }
  }

  function endpoint(label, middle = false) {
    const row = make('div','node'+(middle?' middle':''),short(label));
    row.title = label;
    return row;
  }
  async function trace(follow = false) {
    const {from,to} = model;
    const before = generation.show;
    const followAllowed = () => follow && model.auto && generation.show === before;
    cancel('trace');
    cancel('map');
    model.mode = 'trace';
    updateTabs();
    const root = el('route');
    root.replaceChildren();
    el('side').scrollTop = 0;
    el('sideNote').textContent = 'Each step cites the document containing the link.';
    if (!from || !to) {
      root.append(make('h2','','Connect two notes'),
        make('p','','Open a note and choose Set start. Open another and choose Set end.'));
      if (from || to) root.append(make('p','endpoints',(from?'Start · ':'End · ')+(from || to)));
      return;
    }
    root.append(make('p','','Finding the route…'));
    try {
      const r = await ask('trace',{from,to});
      root.replaceChildren();
      if (r.largeReplay) {
        root.append(make('h2','','Large historical reconstruction'),
          make('p','','This earlier route requires rebuilding over 100,000 notes or 128 MiB. Use the native CLI on a machine with room for a complete replay.'));
        if (followAllowed()) clearReader('Choose a note to inspect it.');
        return;
      }
      if (r.missing || r.tooLong || r.hops === null) {
        root.append(make('h2','',r.missing?'Endpoint unavailable':r.tooLong?'Long route':'No link path'),
          make('p','',r.missing?'An endpoint was absent in this revision. Set new endpoints.':
            r.tooLong?'This route has more than 256 steps. Use the native CLI.':
            'These notes have no resolved path at this revision.'));
        if (followAllowed()) {
          if (model.investigation && !r.missing && !r.tooLong)
            await read(from,0,false,true);
          else clearReader('Choose a note to inspect it.');
        }
        return;
      }
      root.append(make('div','eyebrow','REVISION '+fmt(r.view)),
        make('h2','',r.hops.length===0?'Same note':fmt(r.hops.length)+(r.hops.length===1?' cited link':' cited links')),
        make('p','endpoints','Select a passage to open the cited line.'),endpoint(from));
      for (const [i, hop] of r.hops.entries()) {
        const node = make('div','cite');
        const b = button('',()=>read(hop.source,hop.line,true,true));
        b.dataset.line=hop.line;
        b.title = hop.source+' · line '+hop.line;
        b.append(make('q','',hop.quote), make('small','',short(hop.source)+' · line '+hop.line+' ↗'));
        node.append(b);
        root.append(node, endpoint(hop.to,i+1<r.hops.length));
      }
      const method = {overlay:'Earlier links reconstructed',replay:'Rebuilt from earlier notes',current:'Current index'};
      el('sideNote').textContent = method[r.method]+' · A connection alone cannot resolve conflicting accounts.';
      if (followAllowed()) {
        const first = r.hops[0];
        await read(first?.source || from,first?.line || 0,false,true);
      }
    } catch (err) {
      if (err === obsolete) return;
      root.replaceChildren(make('h2','','Route unavailable'));
      status(human(err));
    }
  }

  const svg = (tag,values) => {
    const obj = document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(values))obj.setAttribute(key,value);
    return obj;
  };
  function drawMap(r) {
    const root = el('map');
    const nodes = r.nodes, rest = nodes.length-1;
    const pos = new Map();
    const graph=svg('svg',{viewBox:'0 0 280 196',class:'mapview','aria-hidden':'true'});
    for(const [i,n] of nodes.entries()){
      const angle = -Math.PI/2 + 2*Math.PI*(i-1)/Math.max(1,rest);
      const point = i===0?[140,98]:[140+111*Math.cos(angle),98+78*Math.sin(angle)];
      pos.set(n.id,point);
    }
    for(const e of r.edges){
      const [x1,y1]=pos.get(e.from),[x2,y2]=pos.get(e.to);
      graph.append(svg('line',{x1,y1,x2,y2}));
    }
    const label = nodes[0].path;
    root.replaceChildren(make('div','eyebrow','LATEST  /  TWO HOPS'),make('h2','',short(label)),graph,
      make('p','',rest ? 'Choose a note to center the map on it.' : 'No other resolved links nearby.'));
    for(const [i,n] of nodes.entries()){
      const [x,y]=pos.get(n.id);
      const dot=svg('circle',{cx:x,cy:y,r:i?(rest>18?6:10):14,class:i?'':'center'});
      const title=svg('title',{});
      title.textContent = n.path;
      dot.append(title);
      graph.append(dot);
      if(!i)continue;
      if(rest<=18){
        const number=svg('text',{x,y,'pointer-events':'none'});
        number.textContent=String(i);
        graph.append(number);
      }
      const go = ()=>read(n.path,0,true);
      dot.style.cursor='pointer';dot.addEventListener('click',go);
      const entry=button(i+'   '+short(n.path),go,'neighbor');
      entry.dataset.neighbor = String(i);
      entry.append(make('small','',n.path));
      for (const event of ['mouseenter','focus']) entry.addEventListener(event,()=>dot.style.fill='var(--amber)');
      for (const event of ['mouseleave','blur']) entry.addEventListener(event,()=>dot.style.fill='');
      root.append(entry);
    }
    el('sideNote').textContent = nodes.length+' notes · '+r.edges.length+' links'+(r.truncated?' · Partial map':'');
  }
  async function nearby() {
    if (!model.note || model.revision !== model.max) return;
    model.mode = 'map';
    cancel('trace');
    updateTabs();
    el('side').scrollTop = 0;
    el('map').replaceChildren(make('p','','Loading connections…'));
    el('sideNote').textContent = '';
    try { drawMap(await ask('map',{path:model.path})); }
    catch (err) {
      if (err !== obsolete) {
        el('map').replaceChildren(make('p','','Map unavailable.'));
        status(human(err));
      }
    }
  }

  el('open').onclick = () => openArchive('open');
  el('sample').onclick = () => openArchive('sample');
  el('cases').onclick = () => openArchive('cases');
  el('revision').onchange = e => change(e.target.valueAsNumber);
  el('revision').onkeydown = e => { if(e.key==='Enter') e.currentTarget.blur(); };
  el('prev').onclick = () => change(model.revision-1);
  el('next').onclick = () => change(model.revision+1);
  el('latest').onclick = () => change(model.max);
  el('trace').onclick = () => { if (model.mode !== 'trace') trace(); };
  el('nearby').onclick = () => nearby();
  el('from').onclick = el('to').onclick = e => {
    model.auto = false;
    model[e.currentTarget.id] = model.path;
    trace();
  };
  el('search').oninput = () => {
    if (!model) return;
    status();
    cancel('search');
    clearTimeout(timer);
    prepareSearch();
    timer = setTimeout(()=>search(),90);
  };
  el('earlier').onclick = () => {
    linePage(Math.max(0,model.edition-1));
    el('document').focus({preventScroll:true});
  };
  el('later').onclick = () => {
    linePage(model.edition+1);
    el('document').focus({preventScroll:true});
  };
  el('backPage').onclick = () => search(model.offset-40,false,true);
  el('nextPage').onclick = () => search(model.offset+40,false,true);
  el('results').onkeydown = e => {
    const peers = [...el('results').children];
    let index = peers.indexOf(e.target);
    if (index<0) return;
    if (e.key==='ArrowDown') index++;
    else if (e.key==='ArrowUp') index--;
    else if (e.key==='Home') index=0;
    else if (e.key==='End') index=peers.length-1;
    else return;
    e.preventDefault();
    peers[Math.max(0,Math.min(peers.length-1,index))].focus();
  };
  document.addEventListener('keydown',e=>{
    if (opening || !model || e.isComposing) return;
    if ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='f') {
      e.preventDefault();el('search').focus();el('search').select();return;
    }
    if(e.target===el('search') && ['ArrowDown','Enter'].includes(e.key)){
      e.preventDefault();
      if(e.key==='ArrowDown')el('results').firstElementChild?.focus();
      else el('results').firstElementChild?.click();
      return;
    }
    if(e.metaKey||e.ctrlKey||e.altKey||e.target.tagName==='INPUT')return;
    if(e.key==='[')el('prev').click();
    if(e.key===']')el('next').click();
  });
  for(const b of document.querySelectorAll('[data-filter]'))b.onclick=()=>{
    el('search').value=b.dataset.filter;
    el('search').dispatchEvent(new Event('input'));
    el('search').focus();
  };
  el('trace').disabled = el('nearby').disabled = el('prev').disabled = el('next').disabled =
    el('latest').disabled = el('revision').disabled = el('search').disabled = true;
  openArchive('sample');
})();

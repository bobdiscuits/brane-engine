// A read-only projection of notes and resolved links. All state belongs to this mount.
function mountCaseboard(root, api) {
  const board = document.createElement('div');
  board.dataset.caseboard = '';
  root.replaceChildren(board);
  const pageSize = 16;
  const groups = [
    ['Intake', ['open', 'new', 'triage', 'intake', 'backlog', 'to do', 'todo', 'reopened']],
    ['Investigating', ['investigating', 'in progress', 'investigation', 'active', 'in review', 'working']],
    ['Waiting', ['waiting', 'blocked', 'on hold', 'pending', 'paused']],
    ['Resolved', ['resolved', 'closed', 'done', 'complete', 'completed', 'fixed']],
    ['Other states', []]
  ];
  let demo = false, records, origin, detail, results, query, type, unlinked, counters;
  let kind = 'all', detached = false;
  const pages = new Map();

  function add(parent, tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = 'cb-' + cls;
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  }
  function button(parent, cls, text, fn) {
    const node = add(parent, 'button', cls, text);
    node.type = 'button';
    node.onclick = fn;
    return node;
  }
  function plural(n, what) {
    return n.toLocaleString() + ' ' + what + (n === 1 ? '' : 's');
  }

  // Only plain top-level scalars within a short, closed frontmatter block.
  function fields(text) {
    const meta = {};
    if (!/^\uFEFF?---\r?\n/.test(text)) return meta;
    const lines = text.slice(0, 8192).split(/\r?\n/);
    const end = lines.indexOf('---', 1);
    if (end < 0) return meta;
    for (const line of lines.slice(1, end)) {
      const match = /^(type|status|state|key|priority|owner):\s*(.+)$/i.exec(line);
      if (!match) continue;
      const value = match[2].trim();
      const scalar = /^(?:"([^"]*)"|'([^']*)'|([\p{L}\p{N}_ ./@-]+))$/u.exec(value);
      if (scalar) meta[match[1].toLowerCase()] = (scalar[1] || scalar[2] || scalar[3] || '').trim();
    }
    return meta;
  }
  function project(notes) {
    const index = new Map();
    for (const n of notes) {
      const meta = fields(n.text);
      const tags = n.tags.map(t => t.replace(/^#/, '').toLowerCase());
      const declared = meta.type?.toLowerCase();
      // A declared type takes priority over a tag, which takes priority over a folder.
      const marker = ['case','ticket','issue'].includes(declared) ? declared :
        tags.find(t => t === 'case' || t === 'ticket') ||
        /(?:^|\/)(cases|tickets)\//i.exec(n.path)?.[1].slice(0,-1).toLowerCase();
      if (!marker) continue;
      const category = marker === 'case' ? 'case' : 'ticket';
      const states = tags.filter(t => /^(?:state|status)\/.+/.test(t)).map(t => t.split('/').slice(1).join('/'));
      const status = meta.status || meta.state || [...new Set(states)].join(', ');
      const normalized = status.toLowerCase().replace(/[-_]+/g, ' ');
      const lane = !normalized ? 0 : groups.findIndex(([,values]) => values.includes(normalized));
      const title = n.title || n.path;
      const search = [n.path, title, status, ...Object.values(meta), ...tags.map(t=>'#'+t)].join(' ').toLowerCase();
      index.set(n.id, {n, title, category, status, meta, tags, search,
        lane:lane < 0 ? groups.length-1 : lane, peers:new Map(), evidence:0});
    }
    // 1 = outgoing, 2 = incoming, 3 = both. Duplicates and self links do not count.
    for (const r of index.values()) {
      for (const id of r.n.links) {
        const other = index.get(id);
        if (!other) { r.evidence++; continue; }
        if (r === other) continue;
        r.peers.set(id, (r.peers.get(id) || 0) | 1);
        other.peers.set(r.n.id, (other.peers.get(r.n.id) || 0) | 2);
      }
    }
    return index;
  }
  function examples() {
    return [
      ['case','CB-17','Refresh stalls after wake','investigating','Queue depth climbs during a long sleep. Compare the two affected clients and capture their retry times.',[], 'queue'],
      ['case','CB-18','Missing attachment previews','waiting','Awaiting a sample image with the original metadata intact.',[], 'media'],
      ['case','CB-19','Duplicate export names','resolved','Added the export time to the suggested name. Verified with two exports in a row.',[7], 'export'],
      ['ticket','SIM-402','Sync pauses after opening the lid','open','A second manual refresh clears the pending badge.',[0], 'queue'],
      ['ticket','SIM-411','Queue stops on resume','in-progress','The refresh timer resumes only after changing views.',[0], 'queue'],
      ['ticket','SIM-418','Blank thumbnails in a shared folder','blocked','The full image opens but the preview stays blank.',[1], 'media'],
      ['ticket','SIM-420','Timezone shifts in reports','new','A Friday event moves to Saturday after export.',[], 'export'],
      ['ticket','SIM-390','Daily reports overwrite each other','closed','Confirmed that the second file has a distinct name.',[2], 'export']
    ].map(([category,key,title,state,text,links,component], id) => ({
      id, title, path:(category === 'case' ? 'Cases/' : 'Tickets/') + key + '.md',
      tags:[category, 'state/'+state, 'component/'+component], links,
      text:'---\nkey: '+key+'\n---\n# '+title+'\n\n'+text
    }));
  }

  function page(parent, items, key, render) {
    const last = Math.max(0, Math.ceil(items.length/pageSize)-1);
    let i = Math.min(last, pages.get(key) || 0);
    const list = add(parent,'div','cards');
    const nav = add(parent,'div','pages');
    nav.hidden = last === 0;
    const prev = button(nav,'step','‹', () => show(i-1));
    prev.setAttribute('aria-label','Previous page');
    const label = add(nav,'span','range');
    label.setAttribute('aria-live','polite');
    const next = button(nav,'step','›', () => show(i+1));
    next.setAttribute('aria-label','Next page');
    function show(index) {
      i = index;
      pages.set(key,i);
      list.replaceChildren();
      for (const item of items.slice(i*pageSize,(i+1)*pageSize)) render(list,item);
      list.scrollTop = 0;
      label.textContent = (i*pageSize+1)+'–'+Math.min((i+1)*pageSize,items.length)+' / '+items.length;
      // Disabling the focused button would drop keyboard focus onto the page.
      const focused = document.activeElement;
      prev.disabled = !i;
      next.disabled = i === last;
      if (focused === next && next.disabled && !prev.disabled) prev.focus();
      if (focused === prev && prev.disabled && !next.disabled) next.focus();
    }
    show(i);
  }

  function badge(parent,r) {
    const top = add(parent,'span','meta');
    add(top,'span','kind', r.category);
    const key = r.meta.key || r.n.path.split('/').pop().replace(/\.md$/i,'');
    if (key !== r.title) add(top,'span','key',key);
    return top;
  }
  function card(parent,r) {
    const el = button(parent,'card',null, () => {
      origin = el;
      view(r);
    });
    el.dataset.cbCard = r.n.id;
    badge(el, r);
    add(el,'strong','title',r.title);
    const bar = add(el,'span','bottom');
    add(bar,'span','status',r.status || 'Unassigned');
    add(bar,'span','ties',plural(r.peers.size,'record') + (r.evidence ? ' · '+r.evidence+' evidence' : ''));
  }
  function back() {
    detail.hidden = true;
    detail.replaceChildren();
    board.querySelector('.cb-home').hidden = false;
    origin?.focus({preventScroll:true});
    origin = null;
    pages.delete('peers');
  }
  function view(r) {
    board.querySelector('.cb-home').hidden = true;
    detail.hidden = false;
    detail.replaceChildren();
    detail.scrollTop = 0;
    const bar = add(detail,'div','actions');
    const returnTo = button(bar,'return','← Board',back);
    returnTo.dataset.cbBack = '';
    if (!demo) {
      const open = button(bar,'action','Open note ↗', () => api.open(r.n.id));
      open.dataset.cbOpen = r.n.id;
    } else add(bar,'span','demo-label','Sample data');
    const split = add(detail,'div','split');
    const left = add(split,'div','note');
    badge(left,r);
    add(left,'h2','heading',r.title);
    add(left,'div','path',r.n.path);
    const terms = add(left,'div','chips');
    for (const value of [r.status || 'Unassigned',r.meta.priority,r.meta.owner,
        ...r.tags.filter(t=> !/^(case$|ticket$|state\/|status\/)/.test(t)).slice(0,12).map(t=>'#'+t)]) {
      if (value) add(terms,'span','chip',value);
    }
    add(left,'div','sub',r.n.text.length > 1800 ? 'First 1,800 characters' : 'Source text');
    add(left,'pre','text',r.n.text.slice(0,1800));
    const right = add(split,'div','neighbors');
    add(right,'div','sub',plural(r.peers.size,'linked record')+' · '+plural(r.evidence,'evidence link'));
    if (!r.peers.size) add(right,'p','muted','This record has no direct links to other cases or tickets.');
    pages.delete('peers');
    page(right,Array.from(r.peers),'peers',(list,[id,dir]) => {
      const peer = records.get(id);
      const el = button(list,'peer',null, () => view(peer));
      el.dataset.cbLinked = id;
      badge(el,peer);
      add(el,'strong','title',peer.title);
      add(el,'span','muted', ['','Links to','Linked from','Both directions'][dir] + ' · ' +
        (peer.status || 'Unassigned'));
    });
    returnTo.focus({preventScroll:true});
  }

  function draw(reset = true) {
    if (reset) pages.clear();
    const terms = query.value.trim().toLowerCase().split(/\s+/);
    const lanes = groups.map(() => []);
    const counts = {case:0, ticket:0};
    for (const r of records.values()) {
      if (detached && r.peers.size) continue;
      if (!terms.every(t => t.startsWith('#') ? r.tags.includes(t.slice(1)) : r.search.includes(t))) continue;
      counts[r.category]++;
      if (kind==='all' || kind===r.category) lanes[r.lane].push(r);
    }
    for (const el of type.children) {
      const group = el.dataset.cbKind;
      el.setAttribute('aria-pressed',group===kind);
      el.lastChild.textContent = group==='all' ? counts.case + counts.ticket : counts[group];
    }
    unlinked.setAttribute('aria-pressed',detached);
    results.replaceChildren();
    const total = lanes.reduce((n,items)=>n+items.length,0);
    counters.textContent = total.toLocaleString() + ' of ' + plural(records.size,'record');
    if (!total) {
      const empty = add(results,'div','none');
      add(empty,'strong',null,'No matches in this view');
      button(empty,'outline','Clear filters',()=>{query.value='';kind='all';detached=false;draw();query.focus();});
      return;
    }
    const grid = add(results,'div','grid');
    for (const [i,items] of lanes.entries()) {
      if (i === groups.length-1 && !items.length) continue;
      const lane = add(grid,'div','lane');
      lane.dataset.cbLane = groups[i][0];
      const head = add(lane,'div','head');
      add(head,'span','dot');
      add(head,'strong',null,groups[i][0]);
      add(head,'span','number',items.length);
      if (items.length) page(lane,items,i,card);
      else add(lane,'div','vacant','No records');
    }
  }

  function start() {
    board.replaceChildren();
    board.dataset.cbMode = demo ? 'demo' : 'vault';
    kind='all'; detached=false; pages.clear(); origin=null;
    records = project(demo ? examples() : api.notes());
    if (!records.size) {
      const welcome = add(board,'div','welcome');
      const sketch = add(welcome,'div','sketch');
      sketch.setAttribute('aria-hidden','true');
      for (const n of [2,3,1]) {
        const column = add(sketch,'span');
        for (let i=0; i<n; i++) add(column,'span');
      }
      add(welcome,'h2','heading','Bring related tickets together');
      add(welcome,'p','muted','Use #case and #ticket in Markdown or file notes in Cases/ and Tickets/. Add #state/open or #state/closed to set a column. Link records with [[wiki links]].');
      const launch = button(welcome,'action','Explore sample board  →',()=>{demo=true;start();query.focus();});
      launch.dataset.cbDemo = '';
      add(welcome,'span','hint','The sample stays separate from your vault.');
      return;
    }

    const home = add(board,'div','home');
    const bar = add(home,'div','controls');
    type = add(bar,'div','types');
    for (const [id,label] of [['all','All'],['case','Cases'],['ticket','Tickets']]) {
      const select = button(type,'type',label,()=>{kind=id;draw();});
      select.dataset.cbKind = id;
      add(select,'span','number');
    }
    query = add(bar,'input','search');
    query.type = 'search';
    query.placeholder = 'Title, path, state or exact #tag';
    query.dataset.cbSearch = '';
    query.setAttribute('aria-label',query.placeholder);
    query.oninput = ()=>draw();
    unlinked = button(bar,'outline','No links',()=>{detached=!detached;draw();});
    unlinked.dataset.cbUnlinked = '';
    unlinked.title = 'Only records without links to another case or ticket';
    const note = add(home,'div','summary');
    counters = add(note,'span');
    counters.dataset.cbCount = '';
    counters.setAttribute('aria-live','polite');
    if (demo) {
      add(note,'span','demo-label','Sample data');
      const leave = button(note,'leave','Back to vault',()=>{demo=false;start();board.querySelector('button')?.focus();});
      leave.dataset.cbExit = '';
    } else add(note,'span','hint','Read only · Direct links and backlinks');
    results = add(home,'div','results');
    detail = add(board,'div','detail');
    detail.hidden = true;
    draw();
  }
  board.onkeydown = event => {
    if (event.key === 'Escape' && detail && !detail.hidden) {
      event.preventDefault();
      event.stopPropagation();
      back();
    }
  };
  api.onDispose(() => {
    board.onkeydown = null;
    board.remove();
    records?.clear();
  });
  start();
}

// Read-only view of a bounded graph resolved by the native store. The full
// index decided which names were ambiguous. Never infer links from this subset.
const indexMap = (() => {
  const exampleMap = '__MAP_EXAMPLE__';
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const record = (o, fields) => o && typeof o === 'object' && !Array.isArray(o) &&
    Object.keys(o).every(k => fields.includes(k));
  const validText = v => typeof v === 'string' && !/[\0\uD800-\uDFFF]/u.test(v);
  function read(m) {
    const invalid = () => { throw Error('Invalid index map'); };
    if (!record(m,['format','nodes','edges','revision','root','truncated']) ||
        m.format !== 'brane.map.v1' || !positive(m.root) || !positive(m.revision) ||
        typeof m.truncated !== 'boolean' || !Array.isArray(m.nodes) || !m.nodes.length ||
        m.nodes.length > 96 || !Array.isArray(m.edges) || m.edges.length > 384) invalid();
    const items = new Map(), used = new Set();
    for (const n of m.nodes) {
      if (!record(n,['id','path']) || !positive(n.id) || !validText(n.path) ||
          items.has(n.id) || used.has(n.path) || !/\.md$/i.test(n.path) ||
          n.path.split('/').some(part => !part || part.startsWith('.')) ||
          /[\x00-\x1f\x7f-\x9f:\\]/.test(n.path) || enc.encode(n.path).length > 4096) invalid();
      items.set(n.id, {id:n.id, path:n.path, references:[], depth:Infinity});
      used.add(n.path);
    }
    if (!items.has(m.root)) invalid();
    for (const edge of m.edges) {
      if (!record(edge,['from','to','line','quote']) || !items.has(edge.from) ||
          !items.has(edge.to) || !positive(edge.line) || (edge.quote !== undefined &&
          (!validText(edge.quote) || [...edge.quote].length > 512))) invalid();
      items.get(edge.from).references.push(edge);
      if (edge.from !== edge.to) items.get(edge.to).references.push(edge);
    }
    // Require a connected slice within the exporter's two-hop contract.
    const queue = [items.get(m.root)];
    queue[0].depth = 0;
    for (const node of queue) {
      for (const e of node.references) {
        const other = items.get(e.from === node.id ? e.to : e.from);
        if (other.depth !== Infinity) continue;
        if (node.depth === 2) invalid();
        other.depth = node.depth + 1;
        queue.push(other);
      }
    }
    if (queue.length !== items.size) invalid();
    return {items, queue};
  }

  function place(nodes) {
    // Keep positions fixed while inspecting different sources. Small maps
    // use depth columns. Larger neighborhoods use an equal-area spiral.
    const compact = nodes.length > 9 || [1,2].some(d => nodes.filter(n=>n.depth===d).length > 3);
    if (!compact) {
      const columns = Array.from({length:nodes.at(-1).depth+1}, (_,i)=>nodes.filter(n=>n.depth===i));
      columns.forEach((col,i)=>col.forEach((n,j)=>{
        n.x = columns.length === 1 ? 50 : 15 + i*70/(columns.length-1);
        n.y = 45 + ((j+.5)/col.length-.5)*80;
      }));
    } else {
      nodes.forEach((n,i)=>{
        const radius = 43*Math.sqrt(i/(nodes.length-1));
        n.x = 50 + radius*Math.cos(i*2.39996323);
        n.y = 50 + radius*Math.sin(i*2.39996323);
      });
    }
    return compact;
  }

  function open() {
    modal('Index map', '<div id="indexMap"></div>');
    const panel = $('#indexMap');
    const active = () => panel.isConnected && dialog.open;
    panel.innerHTML =
      '<div class="im-bar"><div class="im-summary"></div>' +
      '<button class="im-demo">Try example</button>' +
      '<button class="im-open">'+icon('open')+'Open map</button></div>' +
      '<input type="file" hidden accept=".json,application/json">' +
      '<div class="im-error" role="alert" hidden></div>' +
      '<div class="im-content"></div>'+
      '<details class="im-guide"><summary>Make a map from your archive</summary>'+
      '<p>Run this in Terminal with a local Brane database. Choose a fresh output filename, then open it above.</p>'+
      '<code>brane-store neighborhood archive.db Opening.md 48 --quotes &gt; opening.brane-map.json</code>'+
      '<p>Maps show up to two links from one note. Names and line numbers are included. Omit <code>--quotes</code> to leave out text. Keep exports private.</p></details>';
    const get = q => panel.querySelector(q);
    const picker = get('input'), problem = get('.im-error'), target = get('.im-content');
    let serial = 0;
    function display(map, sample) {
      const {items, queue} = read(map), compact = place(queue);
      problem.hidden = true;
      get('.im-demo').hidden = sample;
      get('.im-summary').textContent = (sample ? 'Saltglass Bridge · Example' : 'Read-only map') +
        ' · Revision ' + map.revision;
      target.innerHTML =
        '<div class="im-meta"><span>'+items.size+' notes · '+map.edges.length+' references</span>'+
        (map.truncated ? '<strong>Partial map · Some links were omitted</strong>' :
          '<span>Two-hop neighborhood</span>')+'</div>'+
        '<div class="im-area"><div class="im-left">'+
        '<div class="im-field'+(compact?' compact':'')+'" role="group" aria-label="Connected notes">'+
        '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg></div>'+
        '<label class="im-select">Inspect<select aria-label="Inspect note"></select></label></div>'+
        '<div class="im-side"><div class="im-selected" aria-live="polite"></div>'+
        '<div class="im-refs scroll" aria-label="References"></div></div></div>';
      const field = get('.im-field'), select = get('select'), refs = get('.im-refs');
      const lines = [], dots = [];
      for (const e of map.edges) {
        if (e.from === e.to) continue;
        const a=items.get(e.from), b=items.get(e.to);
        const line=document.createElementNS('http://www.w3.org/2000/svg','line');
        for (const [attr,value] of Object.entries({x1:a.x,y1:a.y,x2:b.x,y2:b.y})) line.setAttribute(attr,value);
        field.querySelector('svg').append(line);
        lines.push([line,e]);
      }
      for (const node of queue) {
        const opt = new Option(node.path, String(node.id));
        select.add(opt);
        const dot = document.createElement('button');
        dot.className='im-dot';
        dot.style.left=node.x+'%';
        dot.style.top=node.y+'%';
        dot.setAttribute('aria-label',node.path);
        dot.title=node.path;
        dot.tabIndex=compact?-1:0;
        if (!compact) {
          const label=document.createElement('span');
          label.textContent=node.path.split('/').at(-1).slice(0,-3);
          dot.append(label);
        }
        dot.onclick=()=>focus(node.id);
        field.append(dot);
        dots.push([dot,node]);
      }
      function focus(id, restore=false) {
        if (!items.has(id)) return;
        select.value=String(id);
        const current=items.get(id);
        for (const [dot,n] of dots) dot.setAttribute('aria-pressed',String(n.id===id));
        for (const [line,e] of lines) line.classList.toggle('active',e.from===id || e.to===id);
        const selected=get('.im-selected');
        selected.innerHTML='<small>'+(id===map.root?'Map origin':current.depth===1?'One link from origin':'Two links from origin')+
          '</small><strong dir="auto">'+esc(current.path)+'</strong>';
        refs.replaceChildren();
        if (!current.references.length) refs.textContent='No references in this map.';
        for (const e of current.references) {
          const self=e.from===e.to, incoming=e.to===id;
          const peer=items.get(incoming?e.from:e.to);
          const ref=document.createElement('button');
          ref.className='im-ref';
          ref.innerHTML='<small>'+(self?'Self-reference':incoming?'Linked from':'Links to')+
            ' · Line '+e.line+'</small><bdi>'+esc(peer.path)+'</bdi>'+
            (e.quote===undefined?'<span>Excerpt omitted</span>':'<q dir="auto">'+esc(e.quote)+'</q>');
          if (self) ref.disabled=true;
          else ref.onclick=()=>focus(peer.id,true);
          refs.append(ref);
        }
        refs.scrollTop=0;
        if (restore) select.focus({preventScroll:true});
      }
      select.onchange=()=>focus(Number(select.value));
      focus(map.root);
    }
    get('.im-demo').onclick=()=>{
      serial++;
      display(exampleMap,true);
      get('.im-open').focus();
    };
    get('.im-open').onclick=()=>picker.click();
    picker.onchange=async()=>{
      const file=picker.files[0];
      picker.value='';
      if (!file) return;
      const request=++serial;
      try {
        if (file.size>4*1024*1024) throw Error('Oversize');
        const data=await file.arrayBuffer();
        if (active() && serial===request) display(JSON.parse(dec.decode(data)),false);
      } catch {
        if (active() && serial===request) {
          problem.textContent='Couldn’t open this map. Choose a Brane map JSON file up to 4 MiB. The current view is unchanged.';
          problem.hidden=false;
        }
      }
    };
    // Discard private text as soon as the view closes. A delayed close event
    // from the command menu must not clear a newly opened dialog.
    const cleanup=()=>{
      if (dialog.open && panel.isConnected) return;
      dialog.removeEventListener('close',cleanup);
      panel.remove();
    };
    dialog.addEventListener('close',cleanup);
    display(exampleMap,true);
    get('select').focus({preventScroll:true});
  }
  return {open};
})();

// Session-only navigation state. Paths, never numeric IDs, survive a media reindex.
let recent = [];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function resetWorkspace() {
  recent = [];
  checkedSources.clear();
  extraSources = [];
  recovery.start();
  document.body.classList.remove('focused');
  $('[data-do=focus]').setAttribute('aria-pressed','false');
}
function rememberPosition() {
  const f = files[current];
  if (mode === 'read') f.readY = $('#reading').scrollTop;
  if (mode === 'edit') {
    f.caret = [editor.selectionStart, editor.selectionEnd, editor.selectionDirection];
    f.editY = editor.scrollTop;
  }
}
function paintWorkspace() {
  const path = files[current].path;
  recent = [path, ...recent.filter(p => p !== path)].slice(0, 12);
  document.body.dataset.view = mode;
  if (!reduceMotion.matches) {
    const pane = $('#view > :not([hidden])');
    pane.getAnimations().forEach(a => a.cancel());
    pane.animate([{opacity: 0.74, transform: 'translateY(3px)'}, {opacity:1,transform:'none'}],
      {duration:145, easing:'cubic-bezier(.2,.7,.2,1)'});
  }
  updateReadProgress();
}
function updateReadProgress() {
  const r = $('#reading');
  const span = r.scrollHeight - r.clientHeight;
  $('#toolbar').style.setProperty('--read-through', span > 0 ? r.scrollTop / span : 0);
}
$('#reading').addEventListener('scroll',updateReadProgress,{passive:true});
function toggleFocus() {
  dismiss();
  const on = document.body.classList.toggle('focused');
  const button = $('[data-do=focus]');
  button.setAttribute('aria-pressed', String(on));
  button.title = on ? 'Exit focus (Esc)' : 'Focus view';
  if (mode === 'edit') editor.focus({preventScroll:true});
}
function commands() {
  flush();
  const entries = [
    ['focus', document.body.classList.contains('focused') ? 'Exit focus' : 'Focus view', toggleFocus],
    ['graph','Explore graph',()=>go(current,'graph')],
    ['trace','Trace a connection',()=>go(current,'trace')],
    ['book','Read',()=>go(current)],
    ...(isNote(files[current]) ? [['edit','Edit Markdown',()=>go(current,'edit')]] : []),
    ['plus','New note',()=>newNote()],
    ['music','Add media',mediaChoice],
    ['link','Connect two items',linkNote],
    ...(isNote(files[current]) || files[current].kind === 'track' ? [['search','Discover',discoverItems]] : []),
    ['history','Draft recovery',()=>recovery.open()],
    ...(extensions?.commands() || []),
    ['moon','Appearance',chooseTheme],
    ['archive','Export vault ZIP',()=>actions.backup()],
    ['box','Open vault',showVault],
    ['graph','Explore an index map',()=>indexMap.open()],
    ['help','Keyboard shortcuts and help',help],
  ];
  modal('Quick switch', '<div id="quick"><input class="field" role="combobox" aria-expanded="true" aria-label="Find an item or command" aria-controls="options" placeholder="Search items or type > for commands" autocomplete="off"><div role="listbox" id="options"></div><small>↑ ↓ Navigate　 ↵ Open　 Esc Close</small></div>');
  const input = $('#quick input'), list = $('#options');
  let choices, index;
  function highlight(n) {
    index = n;
    Array.from(list.children).forEach((el,i)=>el.setAttribute('aria-selected',i===index));
    const node = list.children[index];
    if (!node) return input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-activedescendant',node.id);
    node.scrollIntoView({block:'nearest'});
  }
  function search() {
    const value = input.value.trim().toLowerCase();
    const term = value.replace(/^>\s*/,'');
    const commands = entries.filter(([,s])=>s.toLowerCase().includes(term))
      .map(([i,s,fn])=>[icon(i),s,'Command',fn]);
    const ids = value.startsWith('>') ? [] : value ?
      rust('search',{query:value}).slice(0,60) :
      recent.slice(1,6).map(path=>files.findIndex(f=>f.path===path)).filter(i=>i>=0);
    const items = ids.map(i=>[nodeIcon(i),name(i),files[i].path,()=>go(i)]);
    choices = value ? commands.concat(items) : items.concat(commands);
    list.innerHTML = choices.map(([image,label,detail],i)=>
      '<button type="button" role="option" tabindex="-1" id="opt'+i+'">'+ image +
      '<span class="crop">'+esc(label)+'</span><small class="crop">'+esc(detail)+'</small></button>'
    ).join('') || '<p class="empty">No matches</p>';
    list.scrollTop = 0;
    highlight(0);
  }
  function run(i) {
    if (!choices[i]) return;
    dialog.close();
    choices[i][3]();
  }
  list.onclick = e => {
    const b = e.target.closest('button');
    if (b) run(Array.from(list.children).indexOf(b));
  };
  input.oninput = search;
  input.onkeydown = e => {
    if (e.isComposing || !choices.length) return;
    if (e.key === 'Enter') run(index);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
      highlight((index + choices.length + (e.key==='ArrowDown'?1:-1))%choices.length);
    else return;
    e.preventDefault();
  };
  search();
  input.focus();
}

// The shortest path may use an embed while a second line cites a specific instant.
// Supplemental excerpts remain separate from the canonical Rust route.
let extraSources = [];
const checkedSources = new Set();
function citationKey(source) {
  return JSON.stringify([files[current].path,files[end].path,files[source.source].path,source.line,source.quote]);
}
function additionalEvidence(hop, step) {
  if (!hop.line) return '';
  const target = hop.source === hop.from ? hop.to : hop.from;
  const source = hop.source === current ? details : rust('inspect', {id:hop.source});
  const lines = new Set([hop.line]);
  const out = [];
  for (const link of source.links) {
    if (link.matches.length!==1 || link.matches[0]!==target || lines.has(link.line)) continue;
    lines.add(link.line);
    const index = extraSources.push({step,source:hop.source,line:link.line,quote:link.quote}) - 1;
    out.push('<label class="also"><input type="checkbox" data-cite="'+index+'"><span>'+
      '<b>Include line '+link.line+' in exports</b>'+esc(clip(link.quote))+'</span></label>');
  }
  return out.join('');
}
function supplementalText() {
  const picks = $$('#trace [data-cite]:checked').map(b=>extraSources[Number(b.dataset.cite)]);
  if (!picks.length) return '';
  return '\n## Additional sources\n\n' + picks.map(p=>
    '### Step '+p.step+' · '+ literalTag(files[p.source].path) + ' · line '+p.line+'\n\n> '+p.quote+'\n'
  ).join('\n');
}

// Preview only local text. Never insert a second rendered document or start playback.
const peekLink = (() => {
  const tip = document.createElement('div');
  tip.id = 'linkPeek';
  tip.setAttribute('role','tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let timer, anchor;
  function hide() {
    clearTimeout(timer);
    tip.hidden = true;
    anchor?.removeAttribute('aria-describedby');
    anchor = null;
  }
  function show(e) {
    const el = e.target.closest?.('#md [data-link], .mini [data-id]');
    if (!el || anchor===el || e.pointerType==='touch') return;
    hide();
    const matches = el.dataset.link != null ? details.links[Number(el.dataset.link)]?.matches : [Number(el.dataset.id)];
    if (matches?.length !== 1) return;
    const id = matches[0];
    anchor = el;
    timer = setTimeout(()=>{
      if (anchor!==el || !el.isConnected || dialog.open || mode!=='read') return;
      const f = files[id];
      const excerpt = isNote(f) ? clip(f.text.slice(0,1200).replace(/^\uFEFF?---[\s\S]*?\n---\s*/,'')
        .replace(/^# .+$/m,'')).trim().slice(0,240) : [f.meta?.artist, f.meta?.album].filter(Boolean).join(' · ');
      tip.innerHTML = '<small>'+nodeIcon(id)+esc(f.path)+'</small><strong>'+esc(name(id))+'</strong>'+
        '<p>'+esc(excerpt)+'</p>';
      tip.hidden = false;
      el.setAttribute('aria-describedby',tip.id);
      const r = el.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(innerWidth-tip.offsetWidth-8,r.left))+'px';
      tip.style.top = (r.bottom+tip.offsetHeight+16<innerHeight ? r.bottom+9 : Math.max(8,r.top-tip.offsetHeight-9))+'px';
    },290);
  }
  for(const event of ['pointerover','focusin']) document.addEventListener(event,show);
  for(const event of ['pointerout','focusout']) document.addEventListener(event,e=>{
    if (anchor && (!(e.relatedTarget instanceof Node) || !anchor.contains(e.relatedTarget))) hide();
  });
  document.addEventListener('scroll',hide,true);
  document.addEventListener('keydown',hide);
  document.addEventListener('pointerdown',hide);
  return {hide};
})();

// A quiet, palette-aware contour behind the top of the reading column.
const contours = (() => {
  const group = document.createElement('div');
  group.className = 'contours';
  group.setAttribute('aria-hidden','true');
  let lines = '';
  for(let i=0;i<23;i++) {
    const y=20+i*4;
    lines+='<path d="M0 '+y+' C115 '+(y-60)+' 155 '+(y+45)+' 265 '+(y-5)+
      ' S415 '+(y-86+i*1.8)+' 518 '+(y-24-i*.9)+' S655 '+(y+35)+' 755 '+(y-12)+'"/>';
  }
  group.innerHTML='<svg viewBox="0 0 740 170" fill="none" stroke="currentColor" stroke-width=".9">'+lines+'</svg>';
  $('#reading').prepend(group);
  return group;
})();

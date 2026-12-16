// A read-only catalog. Opening a track hands off to the existing transport.
function mountListening(root, api) {
  const tracks = api.tracks();
  const panel = document.createElement('div');
  panel.className = 'mx-records';
  panel.innerHTML = '<label>Search recordings<input type="search" placeholder="Artist, track or album"></label>'+
    '<div class="mx-stats" role="status"></div><div class="mx-albums"></div>';
  root.append(panel);
  const field = panel.querySelector('input'), grid = panel.querySelector('.mx-albums');
  const stats = panel.querySelector('.mx-stats');
  function draw(offset=0) {
    const q = field.value.toLowerCase().trim();
    const matches = tracks.filter(t => [t.title,t.artist,t.album,t.path].some(v=>v.toLowerCase().includes(q)));
    stats.textContent = matches.length+' recording'+(matches.length===1?'':'s')+' · Open a track to listen or mark a loop.';
    grid.replaceChildren();
    if (!matches.length) {
      stats.textContent = q ? 'No recordings match this search.' : 'No tracks in this vault. Use Media to add audio from your device.';
      return;
    }
    for (const t of matches.slice(0,offset+48)) {
      const button = document.createElement('button');
      button.dataset.record = t.id;
      const hash = Array.from(t.album || t.title).reduce((n,c)=>(n*31+c.codePointAt(0))>>>0, 7);
      const visual = document.createElement('div');
      visual.className = 'mx-record';
      visual.style.setProperty('--tone', (hash%360)+'deg');
      const title = document.createElement('strong');
      title.textContent = t.title;
      const meta = document.createElement('small');
      meta.textContent = [t.artist,t.album,t.year].filter(Boolean).join(' · ') || t.path;
      button.title = t.path;
      button.append(visual,title,meta);
      button.onclick = () => api.open(t.id);
      grid.append(button);
    }
    if (offset+48<matches.length) {
      const more=document.createElement('button');
      more.textContent='Show more';
      more.onclick=()=>{draw(offset+48); grid.children[offset+48]?.focus();};
      grid.append(more);
    }
  }
  field.oninput=()=>draw();
  draw();
}

function mountSavedView(root, api, definition) {
  const matches = api.notes().filter(row=>definition.tags.every(tag=>row.tags.includes(tag)));
  const panel = document.createElement('div');
  panel.className='mx-saved';
  const summary=document.createElement('p');
  summary.textContent='Match all · '+definition.tags.map(t=>'#'+t).join('  +  ');
  const count=document.createElement('strong');
  count.textContent=matches.length+' matching note'+(matches.length===1?'':'s');
  const list=document.createElement('div'), more=document.createElement('button');
  more.textContent='Show more notes';
  let start=0;
  function append() {
    const first=start;
    for (const note of matches.slice(start,start+50)) {
      const node=document.createElement('button');
      const title=document.createElement('b'), path=document.createElement('small');
      title.textContent=note.title;
      path.textContent=note.path;
      node.append(title,path);
      node.dataset.savedNote=note.id;
      node.onclick=()=>api.open(note.id);
      list.append(node);
      start++;
    }
    more.hidden=start>=matches.length;
    if (first) list.children[first].focus();
  }
  more.onclick=append;
  if (!matches.length) list.textContent='No note in this vault contains every selected tag.';
  panel.append(summary,count,list,more);
  root.append(panel);
  append();
}

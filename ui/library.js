// A full index stays in Rust. Keep only a screenful of large collections in the DOM.
function list() { library.update(); }
const library = (() => {
  const tree = $('#files');
  let source, size, query, ids = [], rows = [], rowHeight, large;
  let first = -1, last = -1, cursor = -1, active = -1, activeDirty, frame;
  const groups = new Map();
  // In the full graph, folders provide a compact overview of the collection.
  // Keep its disclosure state independent of the flat reading sidebar.
  let nesting = false, graphSource;
  const expanded = new Set();
  function level(dir) { return dir ? dir.split('/').length : 0; }
  function nestedRows() {
    const root = {children:new Map(), items:[]};
    if (graphSource !== files) {
      graphSource=files;
      expanded.clear();
      if (edition?.active) for (const path of edition.initialFolders)
        expanded.add(path);
      let path='';
      for (const part of folder(current).split('/')) {
        path=path ? path+'/'+part : part;
        expanded.add(path);
      }
    }
    for (const i of ids) {
      let node=root, path='';
      if (folder(i)) for (const part of folder(i).split('/')) {
        path=path ? path+'/'+part : part;
        if (!node.children.has(path)) node.children.set(path,{children:new Map(),items:[]});
        node=node.children.get(path);
      }
      node.items.push(i);
    }
    function visit(node) {
      const paths=[...node.children.keys()].sort((a,b)=>a.localeCompare(b));
      for (const path of paths) {
        rows.push(path);
        if (expanded.has(path)) visit(node.children.get(path));
      }
      rows.push(...node.items);
    }
    visit(root);
  }
  const item = (i, row) =>
    '<button data-id="' + i + '" data-row="' + row + '" class="note' +
    (current === i ? ' active' : '') + (isNote(files[i]) ? '' : ' media') +
    (cursor === row ? ' picked' : '') + (!query && folder(i) ? ' nested' : '') +
    '" ' + (nesting ? 'style="padding-left:'+ (24+Math.min(6,level(folder(i)))*15)+'px" ' : '') +
    'data-type="' + (files[i].kind || 'note') + '" title="' + esc(files[i].path) +
    '">' + nodeIcon(i) + '<span class="crop">' + esc(name(i)) +
    (query && folder(i) ? '<small class="crop">' + esc(folder(i)) + '</small>' : '') +
    '</span>' + (dirty(files[i]) ? ' •' : '') + '</button>';
  function heading(dir, row) {
    return '<button class="branch" data-row="' + row + '" data-group="' + esc(dir) +
      '" ' + (nesting ? 'style="padding-left:'+(6+15*Math.min(6,level(dir)-1))+'px" ' : '') +
      'aria-expanded="' + (nesting ? expanded.has(dir) : !collapsed.has(dir)) + '">' + icon('right') +
      (nesting ? '' : icon('folder')) + '<span class="crop">' +
      esc(nesting ? dir.split('/').at(-1) : dir) + '</span></button>';
  }
  function draw(force = false) {
    if (!large && !force) return;
    const visible = Math.ceil((tree.clientHeight || 700) / rowHeight);
    // A folder collapse can leave the previous scroll position past the last row.
    const start = large ? Math.max(0, Math.min(rows.length-visible-8, Math.floor(tree.scrollTop / rowHeight)-8)) : 0;
    const stop = large ? Math.min(rows.length, start + visible + 17) : rows.length;
    if (!force && start === first && stop === last) return;
    first = start;
    last = stop;
    const focused = tree.contains(document.activeElement) ? document.activeElement.dataset.row : null;
    const spacer = n => n ? '<div aria-hidden="true" style="height:' + n * rowHeight + 'px"></div>' : '';
    let out = spacer(start);
    for (let k = start; k < stop; k++) {
      const value = rows[k];
      out += typeof value === 'number' ? item(value, k) : heading(value, k);
    }
    tree.innerHTML = rows.length ? out + spacer(rows.length - stop) :
      '<div class="empty">No matches. Try a word, #tag or path:folder.</div>';
    if (focused != null) tree.querySelector('[data-row="' + focused + '"]')?.focus({preventScroll:true});
  }
  function update() {
    const changed = source !== files || size !== files.length;
    const search = q.value.trim();
    const moved = current !== active;
    const nested = !search && document.body.classList.contains('vault-wide');
    const rebuild = changed || query !== search || nesting!==nested;
    if (nesting!==nested) tree.scrollTop=0;
    nesting=nested;
    tree.classList.toggle('hierarchy',nesting);
    if (rebuild) {
      if (source !== files || query !== search) tree.scrollTop = 0;
      cursor = -1;
      source = files;
      size = files.length;
      query = search;
      ids = rust('search', { query });
      rows = [];
      groups.clear();
      if (query) rows = ids;
      else if (nesting) nestedRows();
      else {
        for (const i of ids) {
          const dir = folder(i);
          if (!groups.has(dir)) groups.set(dir, []);
          groups.get(dir).push(i);
        }
        for (const [dir, group] of groups) {
          if (dir) rows.push(dir);
          if (!dir || !collapsed.has(dir)) rows.push(...group);
        }
      }
      $('#listName').textContent = query ? 'Results' : 'Collection';
      $('#count').textContent = ids.length;
      large = rows.length > 150;
      rowHeight = query ? 48 : 34;
      tree.classList.toggle('windowed', large);
      tree.style.setProperty('--tree-row', rowHeight + 'px');
    }
    const edited = dirty(files[current]);
    if (!rebuild && moved) {
      tree.querySelector('.note.active')?.classList.remove('active');
      tree.querySelector('[data-id="'+current+'"]')?.classList.add('active');
      if (!query && large) reveal(rows.indexOf(current));
    }
    if (rebuild || (!moved && edited !== activeDirty)) {
      draw(true);
      if (large && moved && !query && !nesting) reveal(rows.indexOf(current));
    }
    active = current;
    activeDirty = edited;
  }
  function reveal(row) {
    if (row < 0) return;
    if (!large) {
      tree.children[row]?.scrollIntoView({block:'nearest'});
      return;
    }
    if (row * rowHeight < tree.scrollTop) tree.scrollTop = row * rowHeight;
    else if ((row+1) * rowHeight > tree.scrollTop + tree.clientHeight)
      tree.scrollTop = (row+1) * rowHeight - tree.clientHeight;
    draw();
  }
  function move(e) {
    if (!query || !ids.length || !['ArrowUp','ArrowDown'].includes(e.key)) return false;
    e.preventDefault();
    cursor = Math.max(0, Math.min(ids.length-1, cursor + (e.key === 'ArrowDown' ? 1 : -1)));
    draw(true);
    reveal(cursor);
    return true;
  }
  tree.addEventListener('scroll', () => {
    if (!large || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }, {passive:true});
  new ResizeObserver(() => draw()).observe(tree);
  tree.onkeydown = e => {
    if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    e.preventDefault();
    const k = Number(e.target.closest('button')?.dataset.row || 0);
    const row = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 :
      Math.max(0, Math.min(rows.length-1,k + (e.key === 'ArrowDown' ? 1 : -1)));
    reveal(row);
    tree.querySelector('[data-row="' + row + '"]')?.focus({preventScroll:true});
  };
  return { update, move,
    openFirst() { if (ids.length) go(ids[Math.max(0,cursor)]); },
    invalidate() { size = -1; },
    invalidateEdit() {
      if (query) size = -1;
      else {
        const el = tree.querySelector('[data-id="'+current+'"]');
        if (el && activeDirty !== dirty(files[current])) {
          const row = Number(el.dataset.row);
          el.outerHTML = item(current,row);
          activeDirty = dirty(files[current]);
        }
      }
    },
    toggle(dir) {
      if (nesting) {
        if (expanded.has(dir)) expanded.delete(dir);
        else expanded.add(dir);
      } else if (collapsed.has(dir)) collapsed.delete(dir);
      else collapsed.add(dir);
      size = -1;
      update();
    }
  };
})();

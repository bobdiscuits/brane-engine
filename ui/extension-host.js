// This is the only adapter from catalog panes to the notebook. Bundled JS is trusted
// application code. User definitions are data and never become functions or scripts.
function createPaneHost(handlers) {
  let active = null;
  const freeze = Object.freeze;
  function stop() {
    const last = active;
    active = null;
    if (!last) return;
    for (const callback of last.cleanup.splice(0).reverse()) {
      try { callback(); } catch { /* one cleanup must not trap the next */ }
    }
    last.root.replaceChildren();
  }
  async function start(view, root) {
    stop();
    const source = files;
    const token = active = {root, cleanup:[]};
    const valid = () => token === active && source === files && dialog.open && root.isConnected;
    const guarded = fn => (...args) => { if (valid()) return fn(...args); };
    const api = {
      close: guarded(handlers.close),
      onDispose: guarded(fn => { if (typeof fn === 'function') token.cleanup.push(fn); }),
      open: guarded(id => {
        if (Number.isSafeInteger(id) && id>=0 && id<source.length &&
            (view.id==='listening' ? source[id].kind==='track' : isNote(source[id]))) {
          handlers.open(id);
        }
      })
    };
    try {
      flush();
      if (view.id==='listening') {
        const tracks = [];
        source.forEach((f,id) => {
          if (f.kind!=='track') return;
          const meta = f.meta || {};
          tracks.push(freeze({id, path:f.path, title:name(id), artist:meta.artist || '',
            album:meta.album || '', genre:meta.genre || '', year:meta.year || ''}));
        });
        api.tracks = () => freeze(tracks);
      } else {
        const full = view.id==='inspector' || view.id==='caseboard';
        const notes = [];
        let page, pageStart;
        let checkpoint = performance.now();
        const loading = document.createElement('p');
        loading.className = 'mx-loading';
        loading.setAttribute('role','status');
        root.replaceChildren(loading);
        for (let id=0; id<source.length; id++) {
          if (!isNote(source[id])) continue;
          const f = source[id], board = view.id==='caseboard';
          if (board && (!page || id >= pageStart + page.length)) {
            pageStart = id;
            page = dispatch('caseSlice',{id}).items;
          }
          const info = board ? page[id-pageStart] : dispatch('inspect',{id});
          const row = {id, path:f.path, title:info.heading || name(id), tags:freeze(info.tags)};
          if (full) {
            row.text = f.text;
            row.links = freeze([...new Set(board ? info.links : info.links.filter(l=>l.matches.length===1).map(l=>l.matches[0]))]);
            if (view.id==='inspector') row.issues = freeze(info.links.filter(l=>l.matches.length!==1)
              .map(l=>freeze({line:l.line,target:l.target,matches:freeze(l.matches)})));
          }
          notes.push(freeze(row));
          if (id%16===0 && performance.now()-checkpoint>=7) {
            loading.textContent = 'Reading local index · ' + Math.round(100*(id+1)/source.length) + '%';
            await new Promise(resolve=>setTimeout(resolve,0));
            if (!valid()) return;
            checkpoint = performance.now();
          }
        }
        api.notes = () => freeze(notes);
        if (view.id==='tags') api.saveView = guarded(handlers.saveView);
      }
      if (!valid()) return;
      root.replaceChildren();
      const dispose = await view.mount(root, freeze(api));
      if (typeof dispose==='function') {
        if (valid()) api.onDispose(dispose);
        else dispose();
      }
    } catch {
      if (valid()) {
        stop();
        const error = document.createElement('p');
        error.className='mx-loading';
        error.setAttribute('role','alert');
        error.textContent = 'This view could not open. Return to Marketplace to disable it. Your notebook is still available.';
        root.replaceChildren(error);
      }
    }
  }
  return freeze({ start, stop });
}

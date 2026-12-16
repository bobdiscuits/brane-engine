// Recovery is a browser-local shelf, separate from Save. Never reopen a disk handle
// or apply a checkpoint by matching a folder name. Each tab and vault load owns a
// different revision stream. The user can export or create a separate copy.
const recovery = (() => {
  const shelf = location.pathname;
  const key = 'brane.checkpoints.enabled:' + shelf;
  const button = $('#recovery');
  const pending = new Map();
  // Draining moves work from the debounce timer into the serialized queue.
  // An older commit may finish while the next revision is already queued.
  const writing = new WeakMap();
  let session, database, queue = Promise.resolve(), enabled = true, fault = '';
  const day = 86400000;
  try { enabled = localStorage.getItem(key) !== 'no'; } catch {}
  function badge(label) {
    const text = fault ? 'Unavailable' : !enabled ? 'Off' : label;
    if (button.querySelector('span').textContent !== text) button.querySelector('span').textContent = text;
    button.title = fault || 'Draft recovery · checkpoints are separate from saving';
    button.classList.toggle('warning', !!fault);
  }
  function failure(error) {
    fault = 'Recovery unavailable (' + (error.name || 'storage error') + '). Save or export your work.';
    badge('');
  }
  function openDB() {
    if (!database) database = new Promise((resolve, reject) => {
      const req = indexedDB.open('brane.drafts.v1', 1);
      req.onupgradeneeded = () => {
        const table = req.result.createObjectStore('drafts',{keyPath:'id'});
        table.createIndex('shelf','shelf');
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
      req.onsuccess = () => resolve(req.result);
    });
    return database;
  }
  async function transaction(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('drafts',mode);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
      const req = fn(tx.objectStore('drafts'));
      tx.oncomplete = () => resolve(req?.result);
    });
  }
  function enqueue(fn) {
    queue = queue.then(fn).catch(failure);
    return queue;
  }
  async function fingerprint(text) {
    if (text === null) return null;
    const bytes = await crypto.subtle.digest('SHA-256', enc.encode(text));
    return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,'0')).join('');
  }
  function stream(f) {
    return JSON.stringify([shelf,session,f.path]);
  }
  function write(f) {
    const task = pending.get(f);
    if (!task) return;
    clearTimeout(task.timer);
    pending.delete(f);
    writing.set(f,task);
    const id = stream(f), scope = session;
    const record = {id, shelf, path:f.path, vault:title, kind, time:Date.now()};
    const {text,base} = f;
    enqueue(async () => {
      if (text === base) await transaction('readwrite',s=>s.delete(id));
      else {
        const hash = await fingerprint(base);
        const old = await transaction('readonly',s=>s.get(id));
        const versions = old?.versions || [];
        if (versions[0]?.text !== text || versions[0]?.hash !== hash) {
          // A save can complete after a newer edit was already checkpointed.
          // Attach its new base without consuming another history slot.
          if (versions[0]?.text === text) versions.shift();
          versions.unshift({time:record.time,text,hash});
          await transaction('readwrite',s=>s.put({...record,versions:versions.slice(0,3)}));
        }
      }
      fault = '';
      if (scope === session && f === files[current] && writing.get(f) === task && !pending.has(f))
        badge(text === base ? '' : 'Checkpoint');
    }).then(() => {
      if (writing.get(f) === task) writing.delete(f);
    });
  }
  function drain() {
    for (const f of pending.keys()) write(f);
  }
  function schedule(f) {
    if (!enabled) return;
    const task = pending.get(f) || {since:Date.now()};
    clearTimeout(task.timer);
    task.timer = setTimeout(()=>write(f),Math.min(400,Math.max(0,task.since+2000-Date.now())));
    pending.set(f,task);
    if (f === files[current]) badge('Pending');
  }
  function saved(f, text) {
    if (f.text !== text) return schedule(f);
    clearTimeout(pending.get(f)?.timer);
    pending.delete(f);
    writing.delete(f);
    const id = stream(f);
    if (enabled) enqueue(()=>transaction('readwrite',s=>s.delete(id)));
    if (f === files[current]) badge('');
  }
  async function records() {
    const rows = await transaction('readonly',s=>s.index('shelf').getAll(shelf));
    const cutoff = Date.now()-7*day;
    const old = rows.filter(r=>r.time<cutoff);
    if (old.length) await transaction('readwrite',s=>{for(const r of old) s.delete(r.id);});
    return rows.filter(r=>r.time>=cutoff).sort((a,b)=>b.time-a.time);
  }
  function start() {
    session = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    badge('');
    if (!enabled) return;
    const scope = session;
    enqueue(async()=>{
      const rows = await records();
      if (scope===session && !pending.size && !writing.has(files[current]) && rows.length) badge(rows.length+' drafts');
    });
  }
  function refresh() {
    if (!enabled || fault) return badge('');
    if (pending.has(files[current]) || writing.has(files[current])) badge('Pending');
    else if (dirty(files[current])) badge('Draft');
    else if (button.textContent.trim() !== '' && !button.textContent.includes('drafts')) badge('');
  }
  // Use only the current folder's live read handle. No path from IndexedDB
  // can open a file or request access. The original and loaded buffer stay intact.
  async function compareWith(f) {
    if (!f) return {source:'missing'};
    if (kind === 'folder' && f.handle) {
      try {
        const file = await f.handle.getFile();
        if (file.size > intake.noteBytes) throw Error('Oversized source');
        const text = await readFile(file);
        return {source:'disk', text, hash:await fingerprint(text)};
      } catch { return {source:'unavailable', text:f.text}; }
    }
    return {source:'loaded', text:f.text, hash:await fingerprint(f.text)};
  }
  async function open() {
    const scope = session;
    let request = 0;
    drain();
    modal('Draft recovery','<div id="recoverPanel">Looking for local copies…</div>');
    const panel = $('#recoverPanel');
    await queue;
    let rows = [];
    try { rows = await records(); } catch (err) { failure(err); }
    if (!panel.isConnected) return;
    panel.innerHTML =
      '<p class="sub">This browser keeps up to three versions per note and session for seven days after the last change. Copies include text only, across vaults opened with this build. Clearing browser data can remove them.</p>' +
      '<label><input type="checkbox" id="checkpoints" '+(enabled?'checked':'')+'> Keep local checkpoints while editing</label>' +
      (fault?'<p>'+esc(fault)+'</p>':'') +
      (rows.length?'':'<p class="empty">No checkpoints here yet.</p>') +
      rows.map((r,i)=>'<button class="choice" data-review="'+i+'">'+icon('history')+
        '<span>'+esc(r.path)+'<small>'+esc(r.vault)+' · '+esc(r.kind)+' · '+
        new Date(r.time).toLocaleString()+' · '+r.versions.length+' version(s)</small></span></button>').join('');
    $('#checkpoints').onchange = e=>{
      enabled = e.target.checked;
      try { localStorage.setItem(key,enabled?'yes':'no'); }
      catch { toast('Preference applies to this tab only.'); }
      badge('');
      if (enabled) for (const f of files) if (isNote(f) && dirty(f)) schedule(f);
    };
    panel.onclick = async e=>{
      const review = e.target.closest('[data-review]');
      if (!review) return;
      const record = rows[Number(review.dataset.review)];
      const f = files.find(x=>x.path===record.path && isNote(x));
      const ticket = ++request;
      const valid = () => panel.isConnected && dialog.open && scope === session && ticket === request;
      let comparison = await compareWith(f);
      if (!valid()) return;
      panel.innerHTML = '<h3>'+esc(record.path)+'</h3><p class="sub">'+esc(record.vault)+
        ' · Check the contents. Different vaults can have identical names.</p>' +
        '<select class="field" aria-label="Checkpoint version">'+record.versions.map((v,i)=>
          '<option value="'+i+'">'+new Date(v.time).toLocaleString()+'</option>').join('')+'</select>' +
        '<p id="compare" role="status"></p><div class="versions"><div>Local checkpoint<pre></pre></div>'+
        '<div><span id="compareSource"></span><pre></pre></div></div>' +
        '<div class="row"><button id="shelfBack">Back</button><button id="discardDraft">Forget versions</button>'+
        '<button id="exportDraft">Export</button><button class="primary" id="copyDraft">Restore copy</button></div>';
      const select = panel.querySelector('select');
      const version = ()=>record.versions[Number(select.value)];
      const [left,right] = panel.querySelectorAll('pre');
      select.onchange = ()=>{
        const v = version(), {source, text, hash} = comparison;
        const disk = source === 'disk';
        left.textContent = v.text;
        right.textContent = text ?? 'No such note in this collection.';
        $('#compareSource').textContent = disk ? 'On disk in the open folder' : 'Loaded note at this path';
        const label = disk ? 'Disk text' : 'Loaded text';
        const summary = source === 'missing' ? 'Only the checkpoint is available.' :
          source === 'unavailable' ? 'Could not verify the disk copy. Showing the loaded text.' :
          v.hash === null ? 'This checkpoint came from a new draft.' :
          label + (v.hash === hash ? ' matches the original base.' : ' differs from the original base.');
        $('#compare').textContent = summary + ' Restore copy creates a separate unsaved note.';
      };
      select.onchange();
      $('#shelfBack').onclick = open;
      $('#exportDraft').onclick = ()=>download('Recovered.md',version().text);
      const copy = $('#copyDraft');
      copy.onclick = async ()=>{
        if (busy) return toast('Finish the current operation first.');
        if (comparison.source === 'disk' || comparison.source === 'unavailable') {
          copy.disabled = select.disabled = true;
          const latest = await compareWith(f);
          if (!valid()) return;
          copy.disabled = select.disabled = false;
          if (latest.source !== comparison.source || latest.hash !== comparison.hash) {
            comparison = latest;
            select.onchange();
            $('#compare').textContent = 'Disk state changed during review. ' + $('#compare').textContent;
            return;
          }
        }
        const stem = 'Recovered/' + safeTopic(record.path.split('/').pop().replace(/\.md$/i,''),120);
        let path = stem+'.md', i=1;
        while (files.some(x=>x.path.toLowerCase()===path.toLowerCase())) path = stem+' '+(++i)+'.md';
        createDraft(path,version().text);
      };
      $('#discardDraft').onclick = async()=>{
        if (!confirm('Forget this group of checkpoints? The loaded notes and files will stay unchanged.')) return;
        try {
          await transaction('readwrite',s=>s.delete(record.id));
          badge('');
          open();
        } catch (err) { failure(err); }
      };
    };
  }
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) drain(); });
  window.addEventListener('pagehide',drain);
  return {start,schedule,saved,open,drain,refresh};
})();

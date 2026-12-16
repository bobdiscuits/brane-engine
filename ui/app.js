'use strict';
// The engine owns all note parsing, link resolution, search, graph layout and routing.
// The host handles browser permissions, unsaved drafts and DOM interaction.
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const paths = {
  command: 'M9 9V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3Z',
  history: 'M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2',
  focus: 'M8 3H4a1 1 0 0 0-1 1v4M16 3h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4M21 16v4a1 1 0 0 1-1 1h-4M9 12h6',
  music:
    'M9 17.5V5l12-2v12.5 M9 17.5a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0 M21 15.5a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0 M9 9l12-2',
  disc: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M6 12a6 6 0 0 1 6-6',
  artist: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-1a8 6 0 0 1 16 0v1',
  attach: 'M8 12l7-7a4 4 0 0 1 6 6l-9 9a6 6 0 0 1-8-9l8-8 M17 9l-8 8a2 2 0 1 1-3-3l7-7',
  archive: 'M3 4h18v4H3z M5 8v12h14V8 M12 8v8 M9 13l3 3 3-3',
  moon: 'M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11Z',
  panel: 'M3 4h18v16H3z M9 4v16',
  panelR: 'M3 4h18v16H3z M15 4v16',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10',
  down: 'M6 9l6 6 6-6',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M16 15l5 6',
  plus: 'M12 4v16 M4 12h16',
  open: 'M3 18V5h7l2 3h8v3 M3 19l3-8h16l-3 8z',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9 9a3 3 0 1 1 4 3q-1 .5-1 2 M12 17h.01',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  edit: 'M4 16L17 3l4 4-13 13-5 1z M14 6l4 4',
  graph:
    'M12 7a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5 M5 21a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5 M19 21a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5 M11 7l-5 9 M13 7l5 9 M8 19h8',
  trace:
    'M5 8a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5 M19 21a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5 M8 5.5h9a3.25 3.25 0 0 1 0 6.5H7a3.25 3.25 0 0 0 0 6.5h9',
  link: 'M10 14l4-4 M9 9l4-4a4.25 4.25 0 0 1 6 6l-4 4 M15 15l-4 4a4.25 4.25 0 0 1-6-6l4-4',
  save: 'M4 3h12l4 4v14H4z M8 3v7h7V3 M8 21v-7h8v7',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v4h16v-4',
  x: 'M6 6l12 12 M6 18L18 6',
  folder: 'M3 5h7l2 3h9v11H3z',
  file: 'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h5',
  expand: 'M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7',
  incoming: 'M4 11h11a5 5 0 1 0 0-10 M4 11l5-5 M4 11l5 5',
};
const icon = (k) =>
  '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  paths[k] +
  '"/></svg>';
$$('[data-i]').forEach((e) => {
  e.insertAdjacentHTML('afterbegin', icon(e.dataset.i));
  if (e.title) e.setAttribute('aria-label', e.title);
});
if (!/Mac|iPhone|iPad/.test(navigator.platform)) $('kbd').textContent = 'Ctrl K';
const enc = new TextEncoder(),
  dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
let engine, compiled, edition, extensions;
function rust(op, params = {}) {
  if (edition?.active && op === 'search' && params.query) return edition.search(params.query);
  const result = dispatch(op, params);
  return edition?.active ? edition.evidence(op, params, result) : result;
}
function dispatch(op, params) {
  if (op === 'load' || op === 'put') {
    layouts.clear();
    vaultMap.invalidate(op === 'load');
    routeTest.clear();
    datedView.reset();
  }
  const input = enc.encode(JSON.stringify({ op, id: current, ...params }));
  const ptr = engine.prepare(input.length);
  new Uint8Array(engine.memory.buffer, ptr, input.length).set(input);
  const out = engine.dispatch(),
    len = engine.length();
  const result = JSON.parse(dec.decode(new Uint8Array(engine.memory.buffer, out, len)));
  if (result?.error) throw Error(result.error);
  return result;
}
const example = '__DEMO_DATA__';
const editor = $('#editor'),
  dialog = $('#dialog'),
  q = $('#q');
let files = [],
  current = 0,
  mode = 'read',
  kind = 'sample',
  root = null,
  title = '',
  details,
  past = [],
  future = [],
  end = -1;
let editingFile, editingTimer = 0, editingFrame = 0,
  toastTimer,
  busy = false,
  route = null,
  insertRange = null;
const full = (i) => files[i].path.replace(/\.md$/i, ''),
  name = (i) => files[i].meta?.title || full(i).split('/').pop();
const folder = (i) =>
  files[i].kind === 'album'
    ? 'Albums'
    : files[i].kind === 'artist'
      ? 'Artists'
      : full(i).split('/').slice(0, -1).join('/');
const dirty = (f) => f.text !== f.base,
  changed = () => files.some(dirty) || temporaryMedia();
let sampleRevision = null;
const sampleKey = 'brane.example.v2';
const narrow = () => matchMedia('(max-width:730px)').matches,
  compact = () => matchMedia('(max-width:980px)').matches;
function toast(msg, ms = 3500) {
  clearTimeout(toastTimer);
  $('#toast').textContent = msg;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => ($('#toast').hidden = true), ms);
}
function modal(title, html) {
  $('#dialogTitle').textContent = title;
  $('#dialogBody').innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
function dismiss() {
  document.body.classList.remove('browse', 'peek');
}
function choice(action, label, hint, i) {
  return (
    '<button class="choice" data-do="' +
    action +
    '">' +
    icon(i) +
    '<span>' +
    esc(label) +
    '<small>' +
    esc(hint) +
    '</small></span></button>'
  );
}
function showVault() {
  modal(
    'Open a vault',
    (edition ? choice('edition', edition.title, 'Reopen the original embedded snapshot.', 'book') : '') +
    choice('recover', 'Draft recovery', 'Review local checkpoints and restore a copy.', 'history') +
    choice(
      'blank',
      'New vault',
      'Start an empty collection in memory and export it as a ZIP.',
      'plus',
    ) +
      choice(
        'open',
        'Open folder',
        'Read Markdown, audio and supported files. Saving requires permission.',
        'open',
      ) +
      choice('import', 'Import snapshot', 'Work on temporary copies and export edits.', 'download') +
      choice('openZip', 'Open ZIP', 'Read a Vault ZIP exported by Brane.', 'archive') +
      choice('indexMap', 'Explore an index map', 'Read a neighborhood from the local archive or try Saltglass Bridge.', 'graph') +
      choice('sample', 'Signal Archive', 'Explore the sample mystery.', 'box') +
      choice('reset', 'Reset sample', 'Replace saved sample notes with the original story.', 'left'),
  );
}
function help() {
  modal(
    'Brane · 0.5.0-alpha.1',
    '<p><b>Brane 0.5.0-alpha.1</b> — Press ⌘ / Ctrl + P for commands and recent items. Try Focus, then Escape to return. Graph → Show route lights up the path to your Trace destination. On a player, mark the start and end of a passage to loop it.</p><p>Open a folder of Markdown, audio, images, videos and PDFs. Hidden folders are skipped. Work on a backup copy. All processing runs on this device.</p><p><b>Media</b> adds files for this session. Select Note on a player to write about a moment. Use Connect to link any two items with a Markdown note. Export a <b>Vault ZIP</b> to keep loaded notes and media together. Choose the vault name and Open ZIP to reopen it. Keep the original folder because hidden files, unsupported formats and skipped notes are omitted.</p><p><b>Discover</b> suggests unlinked notes or similar sounds. Suggestions stay separate from Trace until you write a connection.</p><p><b>Search</b> by text, #tag or path:folder. Use "ninth signal" to find a phrase or path:"Case files" for a folder with spaces. Combine terms to narrow the results.</p><p><b>Trace</b> follows links in either direction and cites the note line or embedded credit behind each step. Try The ninth signal → Side B.</p><p><b>Ctrl / ⌘</b> + K searches, E toggles the editor, S saves the current note, and Shift + L inserts a link. Type [[ to pick a note.</p><p>Edits stay in memory until you save. Folder saves check the original text first. Reopen the folder to see external edits. Snapshot exports create a separate file. Sample saves use browser storage when available.</p>',
  );
}
function load(data, kindName, vaultName, handle = null) {
  if (!data.length) {
    toast('No readable files found.');
    return;
  }
  cancelEditRefresh();
  recovery.drain();
  register(data.map((f) => ({ ...f, base: f.text })));
  kind = kindName;
  root = handle;
  title = vaultName;
  current =
    kind === 'sample'
      ? Math.max(
          0,
          files.findIndex((f) => f.path === 'Research/The ninth signal.md'),
        )
      : 0;
  end = kind === 'sample' ? files.findIndex((f) => f.path === 'Recordings/Side B.md') : -1;
  if (edition?.active) end = edition.destination();
  past = [];
  future = [];
  q.value = '';
  collapsed.clear();
  editingFile = null;
  editor.value = '';
  $('#editPreview').replaceChildren();
  $('#trace').replaceChildren();
  resetWorkspace();
  mode = 'read';
  dismiss();
  render();
}
function sample(reset = false) {
  let data = example;
  try {
    if (reset) localStorage.removeItem(sampleKey);
    sampleRevision = localStorage.getItem(sampleKey);
    if (!reset) {
      const stored = JSON.parse(sampleRevision);
      if (
        Array.isArray(stored) &&
        stored.length &&
        stored.every(
          (x) => typeof x?.path === 'string' && typeof x?.text === 'string' && /\.md$/i.test(x.path),
        )
      )
        data = stored.map(({ path, text }) => ({ path, text }));
    }
  } catch {}
  load([...data, ...loadSampleSongs()], 'sample', 'Signal Archive');
}
const collapsed = new Set();
function status() {
  $('#storage').textContent = {
    sample: 'Sample vault',
    folder: 'Local folder',
    snapshot: 'Snapshot · export only',
  }[kind];
  const sessions = files.filter((f) => f.temporary).length;
  if (sessions)
    $('#storage').textContent =
      sessions + ' session file' + (sessions === 1 ? '' : 's') + ' · export ZIP';
  const n = files.filter(dirty).length;
  $('#dirty').textContent = dirty(files[current])
    ? kind === 'snapshot'
      ? 'Export edits'
      : 'Save changes'
    : n
      ? n + ' unsaved'
      : '';
  $('#dirty').hidden = !n;
  $('#stats').hidden = !!sessions;
  $('#stats').textContent =
    (isNote(files[current]) ? details.words + ' words' : kindLabel(files[current])) +
    '  ·  ' +
    details.links.length +
    ' links';
  $('.modes [data-mode=edit]').disabled = !isNote(files[current]);
  $('footer [data-do=export]').hidden = !isNote(files[current]);
  $('#vaultBackup').disabled = busy;
  $('#vaultName').textContent = title;
  const pageTitle = edition?.active && files[current].path === 'index.md' ? edition.title : name(current);
  document.title = (n ? '• ' : '') + pageTitle + ' — Brane';
  $('[data-do="save"].primary').lastChild.textContent = kind === 'snapshot' ? 'Export edits' : 'Save';
  $('[data-do="save"].primary').disabled = busy;
  $('[data-do="back"]').disabled = !past.length;
  $('[data-do="forward"]').disabled = !future.length;
}
function localGraph() {
  const { ids, edges, xy } = rust('local');
  const [w, h] = [250, 198];
  const points = xy.map(([x, y]) => [w / 2 + x * 120, h / 2 + y * 92]);
  let content =
    '<ellipse cx="125" cy="99" rx="88" ry="67" stroke="var(--line)" stroke-dasharray="3 5" fill="none"/>';
  for (const [a, b] of edges) {
    const [x, y] = points[a],
      [u, v] = points[b];
    content +=
      '<line x1="' +
      x +
      '" y1="' +
      y +
      '" x2="' +
      u +
      '" y2="' +
      v +
      '" stroke="' +
      (a === 0 ? 'var(--accent)' : 'var(--muted)') +
      '" opacity="' +
      (a === 0 ? 0.48 : 0.24) +
      '" stroke-width="1.3"/>';
  }
  for (const [j, i] of ids.entries()) {
    const [x, y] = points[j],
      label = name(i),
      max = j ? 11 : 21;
    const short = label.length > max ? label.slice(0, max - 1) + '…' : label;
    const at = Math.max(40, Math.min(w - 40, x));
    content +=
      '<g class="node" data-id="' +
      i +
      '" role="button" tabindex="0"><title>' +
      esc(full(i)) +
      '</title>' +
      (j === 0 ? '<circle cx="' + x + '" cy="' + y + '" r="15" fill="var(--tint)"/>' : '') +
      '<circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="' +
      (j ? 5 : 8) +
      '" fill="' +
      (j ? files[i].kind === 'track' ? '#aa91f5' : files[i].kind === 'album' ? '#efa627' : 'var(--sage)' : 'var(--accent)') +
      '"/>';
    if (ids.length < 7 || !j)
      content +=
        '<text text-anchor="middle" x="' +
        at +
        '" y="' +
        (y + (j ? 18 : 28)) +
        '">' +
        esc(short) +
        '</text>';
    content += '</g>';
  }
  return (
    '<svg class="mini" viewBox="0 0 ' + w + ' ' + h + '" aria-label="Note graph">' + content + '</svg>'
  );
}
const clip = (s) =>
  s
    .replace(/^!\[\[([^\]]+)\]\]$/, 'Embedded file · $1')
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2')
    .replace(/[*_`]/g, '');
function context() {
  const heading = (text, count) =>
    '<div class="label">' + text + ' <small>' + count + '</small></div>';
  const ref = (attrs, label, quote = '') =>
    '<button class="ref" ' +
    attrs +
    ' title="' + esc(label) + '"><strong>' +
    icon('link') +
    '<span class="crop">' +
    esc(label) +
    '</span></strong>' +
    (quote ? '<p>' + esc(clip(quote)) + '</p>' : '') +
    '</button>';
  $('#context').innerHTML =
    '<div class="label">Local graph<span class="grow"></span><button data-mode="graph" title="Expand graph">' +
    icon('expand') +
    '</button></div>' +
    localGraph() +
    '<div class="discovery-actions"><button class="connection" data-do="connect">' +
    icon('link') +
    'Connect</button>' +
    (isNote(files[current]) || files[current].kind === 'track'
      ? '<button class="connection" data-do="discover">' + icon('search') + 'Discover</button>'
      : '') +
    '</div>' +
    '<section>' +
    heading('Backlinks', details.back.length) +
    '<div id="incomingRefs"></div></section><section>' +
    heading('Outgoing', details.links.length) +
    '<div id="outgoingRefs"></div></section>';
  function refs(host, items, draw) {
    let first = 0;
    function next() {
      const chunk = items.slice(first,first+24);
      host.insertAdjacentHTML('beforeend',chunk.map((item,i) => draw(item, first+i)).join(''));
      first += chunk.length;
      if (first >= items.length) return;
      const more = document.createElement('button');
      more.className = 'connection';
      more.textContent = 'Show more · ' + (items.length-first) + ' left';
      more.onclick = () => { more.remove(); next(); };
      host.append(more);
    }
    next();
  }
  if (!details.back.length) $('#incomingRefs').innerHTML = '<p class="empty">No links here yet.</p>';
  refs($('#incomingRefs'),details.back,b => ref('data-id="' + b.id + '"',name(b.id),b.quote));
  refs($('#outgoingRefs'),details.links,(l,j) => ref(
    'data-link="' + j + '"',
    l.matches.length === 1 && (edition?.active || !isNote(files[l.matches[0]])) ? name(l.matches[0]) : l.target,
    l.matches.length === 1 ? '' : l.matches.length ? 'Choose a match' : 'Unresolved',
  ));
}
function trace() {
  if (end === current || end < 0 || end >= files.length)
    end = edition?.active ? edition.destination() : files.length - 1 === current ? 0 : files.length - 1;
  const dated = datedView.active();
  route = dated ? null : rust('trace', routeTest.params());
  extraSources = [];
  const step = (id, n) =>
    '<button class="step" data-id="' +
    id +
    '"><i>' +
    String(n + 1).padStart(2, '0') +
    '</i><span class="crop">' +
    esc(mediaLabel(id)) +
    '</span></button>';
  const paged = files.length > 400 && !edition?.active;
  const options = paged ? '' : files
    .map(
      (_, i) =>
        '<option value="' +
        i +
        '" ' +
        (i === end ? 'selected ' : '') +
        (i === current ? 'disabled' : '') +
        '>' +
        esc(edition?.active ? full(i) : mediaLabel(i)) +
        '</option>',
    )
    .join('');
  let chain = '';
  if (dated) chain = datedView.panel();
  else if (route?.length) {
    chain =
      '<div class="row"><span class="grow sub">' +
      route.length +
      ' hop' +
      (route.length === 1 ? '' : 's') +
      (routeTest.params().avoid === null ? ' · shortest path' : ' · filtered path') + '</span><button data-do="mapTrail">' + icon('graph') +
      'Map route</button><button data-do="brief">' +
      icon('download') +
      'Export trail</button><button class="primary" data-do="outline">' +
      icon('edit') +
      'Video outline</button></div>' +
      step(current, 0);
    route.forEach((h, j) => {
      chain +=
        '<div class="evidence"><p>' +
        esc(clip(h.quote)) +
        '</p><button data-source="' +
        h.source +
        '" data-line="' +
        h.line +
        '">' +
        (h.source === h.from ? 'Linked from ' : 'Backlink from ') +
        esc(files[h.source].path) +
        (h.line ? ' · line ' + h.line : ' · embedded metadata') +
        '</button>' + additionalEvidence(h,j+1) + '</div>' +
        step(h.to, j + 1);
    });
  } else
    chain =
      '<p class="empty">' +
      (files.length < 2
        ? 'Add another item to trace a connection.'
        : 'No link path found between these items.') +
      '</p>';
  $('#trace').innerHTML =
    '<div class="traceinner"><span class="label">Trace</span><h1>' +
    esc(name(current)) +
    '</h1>' + (dated ? '' : '<p>Follow links, backlinks and music credits between items.</p>') +
    '<label class="label" for="to">Destination</label><select id="to">' +
    options +
    '</select>' +
    datedView.controls() +
    (dated ? '' : routeTest.panel()) +
    chain +
    '</div>';
  for (const box of $$('#trace [data-cite]')) {
    const key = citationKey(extraSources[Number(box.dataset.cite)]);
    box.checked = checkedSources.has(key);
    box.onchange = () => box.checked ? checkedSources.add(key) : checkedSources.delete(key);
  }
  routeTest.bind();
  datedView.bind();
  if (paged) routeDestinations();
  if (edition?.active) edition.tracePicker();
  $('#to').onchange = (e) => {
    end = Number(e.target.value);
    datedView.reset();
    routeTest.clear();
    trace();
    $('#to').focus({preventScroll:true});
  };
}
function render(anchor = '') {
  peekLink.hide();
  clearPlayers();
  $('#md video')?.pause();
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
  disposeMap();
  $('#graph').replaceChildren();
  details = rust('inspect');
  for (const [m, id] of Object.entries({
    read: 'reading',
    edit: 'editing',
    graph: 'graph',
    trace: 'trace',
  }))
    $('#' + id).hidden = m !== mode;
  $$('.modes button').forEach((b) => {
    b.classList.toggle('on', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', b.dataset.mode === mode);
  });
  $('#crumb').innerHTML =
    (folder(current) ? esc(folder(current)) + '<span>/</span>' : '') +
    '<b>' +
    esc(name(current)) +
    '</b>';
  if (edition?.active) edition.breadcrumb();
  if (mode === 'read') {
    $('#tags').innerHTML = details.tags
      .map((t) => '<button data-tag="' + esc(t) + '">#' + esc(t) + '</button>')
      .join('');
    $('#md').innerHTML =
      details.html || '<p class="empty">This note is empty. Choose Edit to start writing.</p>';
    $$('#md [data-link]').forEach((el) => {
      let l = details.links[el.dataset.link];
      el.title = l.target;
      el.classList.toggle('missing', l.matches.length !== 1);
    });
    if (edition?.active && isNote(files[current])) edition.decorate();
    bindMedia(anchor);
    routeTest.invite();
    $('#reading').scrollTop = files[current].readY || 0;
    if (anchor && isNote(files[current])) {
      const target = $$('#md h1,#md h2,#md h3,#md h4,#md h5,#md h6').find(
        (h) => h.textContent.toLowerCase() === anchor.toLowerCase(),
      );
      if (target) target.scrollIntoView();
      else toast('Heading not found. Opened the note.');
    }
  } else if (mode === 'edit') {
    const f = files[current];
    const value = f.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (editingFile !== f || editor.value !== value) editor.value = value;
    editingFile = f;
    editor.focus({preventScroll: true});
    editor.setSelectionRange(...(f.caret || [0, 0]));
    editor.scrollTop = f.editY || 0;
  } else if (mode === 'graph') {
    vaultMap.open();
  } else {
    trace();
    $('#trace').scrollTop = 0;
  }
  list();
  status();
  context();
  refreshPreview();
  paintWorkspace();
  recovery.refresh();
}
function flush() {
  const f = files[current];
  if (f.pending) {
    library.invalidateEdit();
    rust('put', { file: engineNote(f) });
    f.pending = false;
  }
}
function go(id, m = 'read', anchor = '', remember = true) {
  rememberPosition();
  recovery.drain();
  cancelEditRefresh();
  flush();
  dismiss();
  dialog.close();
  if (remember && id !== current) {
    past.push(current);
    future = [];
  }
  if (current !== id || m !== 'trace') datedView.reset();
  if (current !== id || (m !== 'trace' && m !== 'graph')) routeTest.clear();
  current = id;
  mode = m === 'edit' && !isNote(files[id]) ? 'read' : m;
  if (collapsed.delete(folder(current))) library.invalidate();
  render(anchor);
}
function follow(j) {
  const l = details.links[j],
    parts = l.target.split('#');
  if (l.matches.length === 1) go(l.matches[0], 'read', parts.length > 1 ? parts.at(-1) : '');
  else if (l.matches.length)
    modal(
      'Choose a note',
      l.matches
        .map(
          (i) =>
            '<button class="choice" data-id="' + i + '">' + icon('file') + esc(full(i)) + '</button>',
        )
        .join(''),
    );
  else newNote(parts[0].replace(/\.md$/i, ''));
}
function newNote(defaultName = '', seed = '') {
  modal(
    'New note',
    '<form id="create"><input class="field" aria-label="Note name" required placeholder="Name or Folder/Name"><p class="sub">Creates a Markdown draft. Save to keep it.</p><p id="warning"></p><button class="primary">Create note</button></form>',
  );
  const field = $('#create input');
  field.value = defaultName;
  field.focus();
  $('#create').onsubmit = (e) => {
    e.preventDefault();
    flush();
    const path = field.value.trim().replace(/\.md$/i, '') + '.md';
    if (
      path
        .split('/')
        .some(
          (x) =>
            !x.trim() ||
            new TextEncoder().encode(x).length > 255 ||
            x.startsWith('.') ||
            x !== x.trim() ||
            /[<>:"\\|?*#\[\]\x00-\x1f]/.test(x),
        )
    ) {
      $('#warning').textContent = 'Use a plain name and / between folders.';
      return;
    }
    if (files.some((f) => f.path.toLowerCase() === path.toLowerCase())) {
      $('#warning').textContent = 'That note already exists.';
      return;
    }
    createDraft(path, '# ' + path.split('/').pop().slice(0, -3) + '\n\n' + seed);
  };
}
function createDraft(path, text) {
  flush();
  // Recovered drafts have no saved base. Keep the source format across edits,
  // including a first edit that temporarily removes every line break.
  const f = {path, text, base:null, draftBOM:text.startsWith('\uFEFF'), draftCRLF:text.includes('\r\n')};
  rust('put', { id:files.length, file:f });
  files.push(f);
  q.value = '';
  go(files.length-1, 'edit');
  editor.setSelectionRange(editor.value.length,editor.value.length);
  recovery.schedule(f);
}
function insertLink(typed = false) {
  insertRange = [editor.selectionStart - (typed ? 2 : 0), editor.selectionEnd];
  modal(
    'Insert a link',
    '<input class="field" aria-label="Find an item" placeholder="Search notes and media…" id="find"><div id="matches"></div>',
  );
  const find = $('#find');
  find.focus();
  find.oninput = () => {
    $('#matches').innerHTML = rust('search', { query: find.value })
      .slice(0, 80)
      .map(
        (i) =>
          '<button class="choice" data-insert="' +
          i +
          '">' +
          nodeIcon(i) +
          esc(mediaLabel(i)) +
          '</button>',
      )
      .join('');
  };
  find.oninput();
  find.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#matches button')?.click();
    }
  };
}
// Keep typing independent of a full render. Small edits share one animation
// frame, with a fallback for background tabs. Larger previews and high-degree
// hubs retain a trailing delay to keep a burst from blocking every keystroke.
function cancelEditRefresh() {
  clearTimeout(editingTimer);
  if (editingFrame) cancelAnimationFrame(editingFrame);
  editingTimer = editingFrame = 0;
}
function refreshEdit() {
  cancelEditRefresh();
  if (mode !== 'edit' || !isNote(files[current])) return;
  flush();
  details = rust('inspect');
  refreshPreview();
  list();
  status();
  context();
}
function scheduleEditRefresh() {
  if (files[current].text.length > 65536 || details.links.length + details.back.length > 128) {
    cancelEditRefresh();
    editingTimer = setTimeout(refreshEdit, 110);
  } else if (!editingFrame) {
    clearTimeout(editingTimer);
    editingFrame = requestAnimationFrame(refreshEdit);
    editingTimer = setTimeout(refreshEdit, 100);
  }
}
editor.addEventListener('compositionstart', cancelEditRefresh);
editor.addEventListener('compositionend', () => {
  if (mode === 'edit' && files[current].pending) scheduleEditRefresh();
});
editor.oninput = (e) => {
  const f = files[current],
    bom = f.base?.startsWith('\uFEFF') ?? f.draftBOM,
    crlf = f.base?.includes('\r\n') ?? f.draftCRLF;
  f.text = (bom ? '\uFEFF' : '') + (crlf ? editor.value.replace(/\n/g, '\r\n') : editor.value);
  f.pending = true;
  recovery.schedule(f);
  if (!dirty(f) || $('#dirty').hidden || $('#dirty').textContent.includes('unsaved')) status();
  if (e.isComposing) {
    cancelEditRefresh();
    return;
  }
  scheduleEditRefresh();
  if (
    e.data === '[' &&
    editor.value.slice(editor.selectionStart - 2, editor.selectionStart) === '[['
  ) {
    flush();
    insertLink(true);
  }
};
function download(filename, content) {
  const a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}
function exportFile(i) {
  download(files[i].path.split('/').pop(), files[i].text);
  toast('Markdown download requested. Check the file before closing.');
}
function exportRoute() {
  const lines = [
    '# ' + literalTag(name(current)) + ' → ' + literalTag(name(end)),
    '',
    routeTest.exclusion() || 'Shortest path through links and backlinks.',
    '',
  ];
  for (const h of route) {
    lines.push(
      '## [[' + linkTarget(h.from) + ']] → [[' + linkTarget(h.to) + ']]',
      '',
      '> ' + (h.line ? h.quote : literalTag(h.quote)),
      '',
      'Source — ' +
        literalTag(files[h.source].path) +
        (h.line ? ', line ' + h.line : ', embedded metadata'),
      '',
    );
  }
  download('Brane trace.md', lines.join('\n') + supplementalText());
}
async function readFile(f) {
  return dec.decode(await f.arrayBuffer());
}
const intake = { files: 12000, noteBytes: 4 * 1024 * 1024, markdownBytes: 40 * 1024 * 1024 };
async function scan(entries, support = null, progress = null) {
  const data = [], batch = [];
  let skipped = 0, total = 0, queuedBytes = 0;
  const limit = () => {
    if (data.length >= intake.files)
      throw RangeError('This vault contains more than 12,000 files. Open a subfolder.');
  };
  // Read independent small notes concurrently. Commit results in input order
  // so a slow file cannot alter the skip count, byte cap, or tie ordering.
  // Handle sizes are unknown until opened. Budget the full per-file cap.
  async function drain() {
    const results = await Promise.all(batch.map(async ({path,handle,file,verifiedBytes}) => {
      try {
        if (verifiedBytes) return {item:{path,handle,text:dec.decode(verifiedBytes)}, size:verifiedBytes.length};
        const f = file || await handle.getFile();
        if (f.size > intake.noteBytes) return null;
        return {item:{path,handle,text:await readFile(f)}, size:f.size};
      } catch (err) {
        if (err instanceof RangeError) return {err};
        return null;
      }
    }));
    batch.length = queuedBytes = 0;
    for (const result of results) {
      limit();
      if (result?.err) throw result.err;
      if (!result) { skipped++; continue; }
      total += result.size;
      if (total > intake.markdownBytes)
        throw RangeError('Markdown exceeds 40 MiB. Open a subfolder.');
      data.push(result.item);
      if (!progress && data.length % 100 === 0) toast('Reading ' + data.length + ' notes…');
    }
  }
  for await (const entry of entries) {
    if (progress && (data.length+skipped)%128===0)
      await progress('Reading notes',data.length+skipped,entries.length);
    const {path,handle,file} = entry;
    if (path.split('/').some((x) => x.startsWith('.'))) continue;
    if (/\.md$/i.test(path)) {
      const size = Math.min(entry.verifiedBytes?.length ?? file?.size ?? intake.noteBytes, intake.noteBytes);
      if (batch.length && queuedBytes + size > 2 * intake.noteBytes) await drain();
      limit();
      queuedBytes += size;
      batch.push(entry);
      if (batch.length === 8 || data.length + batch.length >= intake.files) await drain();
      continue;
    }
    if (!musicExt.test(path) && !otherExt.test(path) && !support?.has(path)) continue;
    if (batch.length) await drain();
    limit();
    try {
      // Keep binary media reads serial, independent of the Markdown batch.
      data.push(await readMedia(path, file || await handle.getFile()));
      if (!progress && data.length % 25 === 0) toast('Reading ' + data.length + ' items…');
    } catch (err) {
      if (err instanceof RangeError) throw err;
      skipped++;
    }
  }
  if (batch.length) await drain();
  data.sort((a, b) => a.path.localeCompare(b.path));
  if (!data.length) throw Error('No supported files. Choose a different folder.');
  return { data, skipped };
}
async function* walk(dir, prefix = '') {
  for await (const entry of dir.values()) {
    if (entry.name.startsWith('.')) continue;
    if (entry.kind === 'directory') yield* walk(entry, prefix + entry.name + '/');
    else yield { path: prefix + entry.name, handle: entry };
  }
}
function maySwitch() {
  return !busy && (!changed() || confirm('Discard unsaved edits and session files to switch vaults?'));
}
async function openFolder(snapshot) {
  if (busy) return;
  if (snapshot || !window.showDirectoryPicker) {
    $('#picker').value = '';
    $('#picker').click();
    return;
  }
  busy = true;
  try {
    const handle = await window.showDirectoryPicker({ mode: 'read' });
    toast('Reading Markdown…', 60000);
    const { data, skipped } = await scan(walk(handle));
    if (changed() && !confirm('Discard unsaved edits and session files to open this folder?')) {
      toast('Cancelled');
      return;
    }
    load(data, 'folder', handle.name, handle);
    toast(data.length + ' items opened' + (skipped ? ' · ' + skipped + ' skipped' : ''));
  } catch (e) {
    if (e.name !== 'AbortError')
      modal(
        'Could not open folder',
        '<p>' +
          esc(e.message) +
          '</p>' +
          choice('import', 'Import snapshot', 'Export edited notes individually.', 'download'),
      );
    $('#toast').hidden = true;
  } finally {
    busy = false;
    status();
  }
}
$('#picker').onchange = async (e) => {
  const selected = Array.from(e.target.files);
  if (!selected.length || busy) return;
  busy = true;
  try {
    const entries = selected.map((file) => ({
      file,
      path: file.webkitRelativePath.split('/').slice(1).join('/') || file.name,
    }));
    const { data, skipped } = await scan(entries);
    if (changed() && !confirm('Discard unsaved edits and session files to import these notes?'))
      return;
    load(data, 'snapshot', selected[0].webkitRelativePath.split('/')[0] || 'Snapshot');
    toast(
      'Snapshot opened · export changes with Vault ZIP' +
        (skipped ? ' · ' + skipped + ' skipped' : ''),
    );
  } catch (e) {
    toast(e.message, 6500);
  } finally {
    busy = false;
    status();
  }
};
async function saveDisk(f, text) {
  const parts = f.path.split('/'),
    filename = parts.pop();
  let dir = root;
  if ((await root.requestPermission({ mode: 'readwrite' })) !== 'granted')
    throw Error('Write access was not granted.');
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: f.base === null });
  let target;
  if (f.base === null) {
    try {
      await dir.getFileHandle(filename);
      throw Error('A file with this name already exists.');
    } catch (err) {
      if (err.name !== 'NotFoundError') throw err;
    }
    target = await dir.getFileHandle(filename, { create: true });
  } else {
    target = await dir.getFileHandle(filename);
    if (f.handle && !(await target.isSameEntry(f.handle)))
      throw Error('The original file moved or was replaced.');
  }
  const expected = f.base ?? '', expectedBytes = enc.encode(expected).byteLength;
  const check = async () => {
    const before = await target.getFile();
    if (before.size !== expectedBytes || await readFile(before) !== expected)
      throw Error('The disk copy changed since you opened this vault. Your draft is still in Brane.');
  };
  await check();
  const stream = await target.createWritable({ mode: 'exclusive' });
  try {
    await stream.write(enc.encode(text));
    await check();
    await stream.close();
  } catch (err) {
    try {
      await stream.abort();
    } catch {}
    throw err;
  }
  f.handle = target;
  f.base = text;
}
async function save() {
  if (busy) return;
  flush();
  const i = current,
    f = files[i],
    text = f.text;
  if (!isNote(f) && !files.some(dirty) && !temporaryMedia()) {
    toast('Media is read-only. Use Vault ZIP to export all files.');
    return;
  }
  if (kind === 'snapshot' && isNote(f) && (dirty(f) || !changed())) {
    exportFile(i);
    return;
  }
  if (!dirty(f)) {
    if (temporaryMedia() && !files.some(dirty)) {
      mediaChoice();
      return;
    }
    if (files.some(dirty))
      modal(
        'Unsaved notes',
        files
          .map((x, id) =>
            dirty(x) ? '<button class="choice" data-id="' + id + '">' + esc(x.path) + '</button>' : '',
          )
          .join(''),
      );
    else toast('No unsaved edits.');
    return;
  }
  busy = true;
  status();
  try {
    if (kind === 'sample') {
      const stored = files
        .filter((x) => isNote(x) && (x === f || x.base !== null))
        .map((x) => ({ path: x.path, text: x === f ? text : x.base }));
      if (localStorage.getItem(sampleKey) !== sampleRevision)
        throw Error(
          'This sample changed in another tab. Export your draft before reopening the sample.',
        );
      const next = JSON.stringify(stored);
      localStorage.setItem(sampleKey, next);
      sampleRevision = next;
      f.base = text;
    } else await saveDisk(f, text);
    recovery.saved(f, text);
    toast(
      'Saved ' +
        f.path +
        (kind === 'sample' ? ' in this browser' : '') +
        (f.text !== text ? ' · Newer edits are still unsaved.' : '') +
        (temporaryMedia() ? ' · Export ZIP to keep added files.' : ''),
    );
  } catch (err) {
    modal(
      'Could not save ' + files[i].path.split('/').pop(),
      '<p>' +
        esc(err.message) +
        '</p><p>Keep a separate copy before reopening the vault.</p><button class="primary" data-export="' +
        i +
        '">Export draft</button>',
    );
  } finally {
    busy = false;
    list();
    status();
  }
}

function searchFocus() {
  if (document.body.classList.contains('focused')) toggleFocus();
  dismiss();
  document.body.classList.remove('noLeft');
  if (narrow()) document.body.classList.add('browse');
  q.focus();
  q.select();
}
const actions = {
  commands,
  indexMap: () => indexMap.open(),
  recover: () => recovery.open(),
  focus: toggleFocus,
  theme: () => chooseTheme(),
  media: mediaChoice,
  openZip: () => {
    if (!busy) {
      dialog.close();
      $('#zipPicker').click();
    }
  },
  keepMedia: () => {
    dialog.close();
    copyMediaToFolder();
  },
  connect: linkNote,
  discover: discoverItems,
  browseMedia: () => {
    dialog.close();
    $('#mediaPicker').click();
  },
  backup: () => {
    dialog.close();
    exportVaultZip();
  },
  blank: () => {
    if (maySwitch()) {
      dialog.close();
      load([{ path: 'Home.md', text: '# Home\n\n' }], 'snapshot', 'New vault');
      files[0].base = null;
      go(0, 'edit');
      editor.setSelectionRange(editor.value.length, editor.value.length);
    }
  },
  sidebar: () => document.body.classList.toggle(narrow() ? 'browse' : 'noLeft'),
  context: () => {
    if (document.body.classList.contains('vault-wide') && !compact()) {
      document.body.classList.remove('noRight');
      document.body.classList.toggle('vault-side');
    } else document.body.classList.toggle(compact() ? 'peek' : 'noRight');
  },
  dismiss,
  help,
  vault: showVault,
  close: () => dialog.close(),
  open: () => {
    dialog.close();
    openFolder(false);
  },
  import: () => {
    dialog.close();
    openFolder(true);
  },
  edition: () => { if (maySwitch()) edition.open(); },
  sample: () => {
    if (maySwitch()) {
      dialog.close();
      sample();
    }
  },
  reset: () => {
    if (maySwitch() && confirm('Remove saved sample changes from this browser?')) {
      dialog.close();
      sample(true);
    }
  },
  back: () => {
    if (past.length) {
      future.push(current);
      go(past.pop(), 'read', '', false);
    }
  },
  forward: () => {
    if (future.length) {
      past.push(current);
      go(future.pop(), 'read', '', false);
    }
  },
  new: () => newNote(),
  save,
  export: () => exportFile(current),
  link: () => insertLink(),
  brief: exportRoute,
  mapTrail: () => {
    vaultMap.localOnce();
    files[current].camera = {show:true};
    go(current,'graph');
    if (!$('.bm-segment')) toast('Route extends beyond this map. Trace has the full path.');
  },
  outline: () => download('Video outline.md', rust('outline', routeTest.params()) + supplementalText()),
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('button, [data-do], [data-link], [data-id], summary');
  if (!el) return;
  const d = el.dataset;
  if (d.do) actions[d.do]();
  else if (d.stamp != null) citeMoment(Number(d.stamp));
  else if (d.annotate != null) citeMoment(Number(d.annotate), false);
  else if (d.peer != null) createConnection(Number(d.peer));
  else if (d.trail != null) {
    routeTest.clear();
    datedView.reset();
    end = Number(d.trail);
    go(current, 'trace');
  } else if (d.group != null) {
    library.toggle(d.group);
  } else if (d.mode) go(current, d.mode);
  else if (d.id != null) go(Number(d.id));
  else if (d.tag) {
    q.value = '#' + d.tag;
    list();
    searchFocus();
  } else if (d.link != null) {
    flush();
    details = rust('inspect');
    if (details.links[d.link]) follow(Number(d.link));
  } else if (d.export != null) {
    exportFile(Number(d.export));
    dialog.close();
  } else if (d.source != null) {
    if (!isNote(files[Number(d.source)])) {
      go(Number(d.source));
      return;
    }
    go(Number(d.source), 'edit');
    const lines = editor.value.split('\n'),
      line = Number(d.line) - 1,
      start = lines.slice(0, line).reduce((n, t) => n + t.length + 1, 0);
    editor.setSelectionRange(start, start + lines[line].length);
    editor.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(editor).lineHeight));
  } else if (d.insert != null) {
    const id = Number(d.insert),
      label = editor.value.slice(...insertRange).replace(/^\[\[$/, '');
    dialog.close();
    editor.focus();
    const display = label || (['artist', 'album'].includes(files[id].kind) ? name(id) : '');
    editor.setRangeText(
      '[[' + linkTarget(id) + (display ? '|' + display.replace(/[|\[\]\n]/g, ' ') : '') + ']]',
      ...insertRange,
      'end',
    );
    editor.dispatchEvent(new Event('input'));
  }
});
q.oninput = () => {
  // Searching right after typing must see the edit, even in the same frame.
  if (files[current]?.pending) flush();
  list();
};
document.addEventListener('keydown', (e) => {
  if (dialog.open || $('#zipProgress').open || e.isComposing) return;
  if (e.target === q && library.move(e)) return;
  if (e.key === 'Escape') {
    if (document.body.classList.contains('focused')) toggleFocus();
    if (q === document.activeElement) {
      q.value = '';
      list();
      q.blur();
    }
    dismiss();
    return;
  }
  if (e.key === 'Enter' && q === document.activeElement) {
    library.openFirst();
    return;
  }
  if (e.key === 'Enter' && e.target.matches('[role=link],g[role=button]')) {
    e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return;
  }
  if (!e.metaKey && !e.ctrlKey) return;
  const key = e.key.toLowerCase();
  if (key === 'p' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    commands();
  }
  if (key === 's') {
    e.preventDefault();
    save();
  }
  if (key === 'e') {
    e.preventDefault();
    go(current, mode === 'edit' ? 'read' : 'edit');
  }
  if (key === 'k') {
    e.preventDefault();
    searchFocus();
  }
  if (key === 'l' && e.shiftKey && mode === 'edit') {
    e.preventDefault();
    insertLink();
  }
});
window.addEventListener('beforeunload', (e) => {
  if (busy || changed()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
function decodeBytes(source) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(source);
  const data = atob(source);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes;
}
async function boot() {
  const bytes = decodeBytes('/*WASM*/');
  compiled = await WebAssembly.compile(bytes);
  engine = new WebAssembly.Instance(compiled, {}).exports;
  if (edition) await edition.open();
  else sample();
  if (location.hash === '#graph' || (edition?.active && location.hash !== '#read')) go(current,'graph');
}
const startup = boot().catch((e) =>
  modal(
    'Brane could not start',
    '<p>' +
      esc(e.message) +
      '</p><p>Open this file in a recent desktop browser with WebAssembly enabled.</p>',
  ),
);

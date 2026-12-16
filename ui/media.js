// Keep the bytes in local File handles. Only bounded tag data reaches the graph.
// A fresh WASM instance parses each binary without touching the active vault.
const musicExt = /\.(mp3|flac|wav|ogg|oga|m4a|mp4a|aif|aiff|opus|aac|webm)$/i;
const otherExt = /\.(pdf|jpg|jpeg|png|webp|gif|mp4|mov|mkv|avif)$/i;
const sampleSongs = '__SONG_DATA__';
const isNote = (f) => !f.kind || f.kind === 'note';
const physical = (f) => f.kind === 'track' || f.kind === 'attachment';
const kindLabel = (f) =>
  ({ note: 'Note', track: 'Track', artist: 'Artist', album: 'Album', attachment: 'Attachment' })[
    f.kind
  ] || 'Note';
const nodeIcon = (i) =>
  icon(
    { track: 'music', artist: 'artist', album: 'disc', attachment: 'attach' }[files[i].kind] || 'file',
  );
const temporaryMedia = () => files.some((f) => f.temporary);
let previewUrl = null;
function mediaTags(bytes) {
  if (!bytes.length || bytes.byteLength > 64 * 1024 * 1024) return {};
  try {
    const parser = new WebAssembly.Instance(compiled, {}).exports;
    const ptr = parser.prepare(bytes.byteLength);
    new Uint8Array(parser.memory.buffer, ptr, bytes.byteLength).set(bytes);
    const start = parser.read_audio();
    return JSON.parse(dec.decode(new Uint8Array(parser.memory.buffer, start, parser.length())));
  } catch {
    return {};
  }
}
function loadSampleSongs() {
  return sampleSongs.map(({ path, bytes }) => {
    const data = decodeBytes(bytes);
    return {
      path,
      kind: 'track',
      meta: mediaTags(data),
      blob: new Blob([data], { type: 'audio/mpeg' }),
    };
  });
}
async function readMedia(path, blob) {
  const track = musicExt.test(path);
  const meta =
    track && blob.size <= 64 * 1024 * 1024 ? mediaTags(new Uint8Array(await blob.arrayBuffer())) : {};
  return { path, blob, kind: track ? 'track' : 'attachment', meta };
}
function engineNote(f) {
  return { path: f.path, text: edition?.active ? edition.project(f) : f.text };
}
function register(data) {
  extensions?.invalidate();
  edition?.prepare(data);
  clearPlayers(true);
  const notes = data.filter(isNote),
    raw = data.filter(physical);
  const catalog = rust('load', {
    files: notes.map(engineNote),
    assets: raw.map(({ path, kind, meta }) => ({ path, kind, meta })),
  });
  files = notes.concat(catalog.map((a, i) => ({ ...raw[i], ...a, text: '', base: '' })));
}
function linkTarget(i) {
  const f = files[i],
    bare = full(i);
  let target =
    isNote(f) && files.some((x, j) => j !== i && x.path.toLowerCase() === bare.toLowerCase())
      ? f.path
      : bare;
  if (
    !target.includes('/') &&
    files.some((x, j) => j !== i && full(j).split('/').pop().toLowerCase() === bare.toLowerCase())
  )
    target = '/' + target;
  return target.replace(/[%#\[\]|:\\?<>\x00-\x1f]/g, (c) => encodeURIComponent(c));
}
function mediaLabel(i) {
  const f = files[i];
  return isNote(f)
    ? full(i)
    : kindLabel(f) + ' · ' + name(i) + (f.meta?.artist ? ' — ' + f.meta.artist : '');
}
function clockTime(seconds) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}
function safeTopic(value, limit) {
  const stem = value
    .replace(/[<>:\x22\\/|?*#\[\]\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  let result = '';
  for (const ch of stem) {
    if (enc.encode(result + ch).length > limit) break;
    result += ch;
  }
  return result.replace(/[. ]+$/, '') || 'Item';
}
function precisionTime(seconds) {
  const ticks = Math.round(seconds * 100);
  return clockTime(ticks / 100) + '.' + String(ticks % 100).padStart(2, '0');
}
function citeMoment(i, withTime = true) {
  const range = withTime && braneAudio.range(i);
  const seconds = range ? range[0] : withTime ? Math.max(0, Number(playerTime(i)) || 0) : 0;
  const label = literalTag(
    name(i)
      .replace(/[\[\]|\r\n]/g, ' ')
      .trim(),
  );
  const anchor = range ? '#t=' + range.map(t=>t.toFixed(2)).join(',') : withTime ? '#t=' + seconds.toFixed(2) : '';
  const time = withTime ? ' · ' + (range || [seconds]).map(precisionTime).join('–') : '';
  const link = '[[' + linkTarget(i) + anchor + '|' + label + time + ']]';
  const short = safeTopic(name(i), 110);
  const prefix =
    'Annotations/' + short + (withTime ? ' at ' + clockTime(seconds).replace(':', '-') : '');
  let path = prefix,
    n = 1;
  while (files.some((f) => f.path.toLowerCase() === path.toLowerCase() + '.md'))
    path = prefix + ' ' + ++n;
  newNote(path, link + '\n\n');
}
function linkNote() {
  const source = current;
  modal(
    'Connect two items',
    '<p class="sub">Create a note that explains the connection to <b>' +
      esc(name(source)) +
      '</b>.</p><input class="field" type="search" id="peer" placeholder="Find a note, song, album or file" aria-label="Choose another item"><div id="peers"></div>',
  );
  const box = $('#peer');
  box.oninput = () => {
    $('#peers').innerHTML =
      rust('search', { query: box.value })
        .filter((id) => id !== source)
        .slice(0, 80)
        .map(
          (i) =>
            '<button class="choice" data-peer="' +
            i +
            '">' +
            nodeIcon(i) +
            esc(mediaLabel(i)) +
            '</button>',
        )
        .join('') || '<p class="sub">No other matching items.</p>';
  };
  box.focus();
  box.oninput();
  box.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#peers button')?.click();
    }
  };
}
function createConnection(i) {
  const label = (id) =>
    literalTag(
      name(id)
        .replace(/[\[\]|\r\n]/g, ' ')
        .trim(),
    );
  const ref = (id) => '[[' + linkTarget(id) + '|' + label(id) + ']]';
  const topic = [current, i].map((j) => safeTopic(name(j), 100)).join(' and ');
  newNote('Connections/' + topic, ref(current) + ' ↔ ' + ref(i) + '\n\n');
}
function literalTag(text) {
  return text.replace(/[\r\n]/g, ' ').replace(/([\\\[\]<>*`_|])/g, '\\$1');
}
async function addMedia(blobs) {
  if (busy || !blobs.length) return;
  busy = true;
  const incoming = [],
    names = new Set(files.map((f) => f.path.toLowerCase()));
  let skipped = 0;
  try {
    for (const file of blobs) {
      const music = musicExt.test(file.name);
      const path = (music ? 'Music/' : 'Attachments/') + file.name;
      if (
        (!music && !otherExt.test(file.name)) ||
        /^[.]|[<>:"\\|?*\x00-\x1f]/.test(file.name) ||
        names.has(path.toLowerCase()) ||
        !file.size ||
        incoming.length >= 500
      ) {
        skipped++;
        continue;
      }
      if (incoming.length % 25 === 0) toast('Reading files locally…', 30000);
      try {
        incoming.push({ ...(await readMedia(path, file)), temporary: true });
        names.add(path.toLowerCase());
      } catch {
        skipped++;
      }
    }
    if (!incoming.length) {
      toast('No new supported files. Check for duplicate names or empty files.');
      return;
    }
    flush();
    const old = files[current],
      target = files[end];
    register([...files, ...incoming]);
    end = target ? files.findIndex((f) => f.path === target.path) : -1;
    current = files.findIndex((f) => f.path === old.path);
    past = [];
    future = [];
    q.value = '';
    const first = files.findIndex((f) => f.path === incoming[0].path);
    go(first);
    toast(
      incoming.length +
        ' added to this session' +
        (skipped ? ' · ' + skipped + ' skipped' : '') +
        '. Export a ZIP to keep your collection.',
      6000,
    );
  } catch (e) {
    toast(e.message, 6500);
  } finally {
    busy = false;
    status();
  }
}
function mediaChoice() {
  const saveChoice =
    kind === 'folder' && temporaryMedia()
      ? choice(
          'keepMedia',
          'Copy additions to folder',
          'Save all session files to Music or Attachments in this vault.',
          'save',
        )
      : '';
  modal(
    'Add local files',
    '<p>Bring in music, recordings, images, videos and PDFs. Brane reads audio tags on this device and connects artists and albums.</p><p class="sub">Added files start in this session. Export the vault ZIP to keep them together with your notes. Opening a whole folder also reads the media inside it.</p>' +
      saveChoice +
      choice(
        'browseMedia',
        'Choose files',
        'Select several at once or drop them into Brane.',
        'music',
      ) +
      choice(
        'backup',
        'Export vault ZIP',
        'Loaded notes and media only. Keep your original folder.',
        'download',
      ),
  );
}
function assetPage() {
  const f = files[current],
    meta = f.meta || {};
  const nodes = details.links.filter((l) => l.matches.length === 1).map((l) => l.matches[0]);
  const badges = nodes
    .map((id) => '<button data-id="' + id + '">' + nodeIcon(id) + esc(name(id)) + '</button>')
    .join('');
  const tracks = Array.from(new Set(details.back.map((b) => b.id)))
    .filter((i) => files[i].kind === 'track')
    .sort(
      (a, b) =>
        parseInt(files[a].meta?.track || '0') - parseInt(files[b].meta?.track || '0') ||
        name(a).localeCompare(name(b)),
    );
  const trackList = tracks
    .map(
      (id, j) =>
        '<button class="songRow" data-id="' +
        id +
        '"><small>' +
        String(j + 1).padStart(2, '0') +
        '</small><span class="grow crop">' +
        esc(name(id)) +
        '<small class="crop">' +
        esc(files[id].meta?.artist || files[id].path) +
        '</small></span>' +
        icon('right') +
        '</button>',
    )
    .join('');
  const head =
    '<div class="mediaHead">' +
    (tracks.length ? '<div class="cover">' + sleeve(tracks[0]) + '</div>' : '') +
    '<div class="grow"><span class="label">' +
    kindLabel(f) +
    '</span><h1>' +
    esc(name(current)) +
    '</h1><span class="mediaCredit">' +
    esc([meta.artist, meta.year, meta.genre].filter(Boolean).join(' · ')) +
    '</span></div></div>';
  let view = f.kind === 'track' ? playerMarkup(current) : '';
  if (
    f.kind === 'attachment' &&
    /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(f.path) &&
    f.blob.size < 32 * 1024 * 1024
  ) {
    previewUrl = URL.createObjectURL(f.blob);
    view = '<img class="picture" alt="' + esc(name(current)) + '" src="' + previewUrl + '">';
  }
  if (f.kind === 'attachment' && /\.(mp4|mov|mkv)$/i.test(f.path)) {
    previewUrl = URL.createObjectURL(f.blob);
    view =
      '<video class="picture" preload="metadata" controls playsinline src="' +
      previewUrl +
      '"></video>';
  }
  if (f.kind === 'attachment' && /\.pdf$/i.test(f.path))
    view =
      '<p class="sub">This PDF is linked by its filename. Open your original file to read it.</p>';
  if (edition?.support.has(f.path) && f.kind === 'attachment')
    view = '<p class="sub">Supporting file. Its original bytes are included in Vault ZIP. Brane does not run or preview this format.</p>';
  const info = physical(f)
    ? '<p class="assetPath">' + esc(f.path) + ' · ' + (f.blob.size / 1048576).toFixed(2) + ' MiB</p>'
    : '';
  return (
    head +
    view +
    (badges ? '<div class="credits">' + badges + '</div>' : '') +
    (trackList
      ? '<div class="label trackTitle">Tracks · ' + tracks.length + '</div>' + trackList
      : '') +
    info +
    (f.kind === 'track'
      ? '<button class="findsounds" data-do="discover">' +
        icon('music') +
        'Find similar sounds</button>'
      : '') +
    '<div class="assetActions"><button data-annotate="' +
    current +
    '">' +
    icon('edit') +
    'Write about this</button><button data-do="connect">' +
    icon('link') +
    'Connect</button></div>' +
    (f.temporary
      ? '<div class="sessionNote">Session file ' +
        (kind === 'folder' ? '<button data-do="keepMedia">Copy additions to folder</button>' : '') +
        '<button data-do="backup">' +
        icon('download') +
        'Export ZIP</button></div>'
      : '')
  );
}
function bindMedia(anchor) {
  const f = files[current];
  if (!isNote(f)) {
    $('#tags').innerHTML = '';
    $('#md').innerHTML = assetPage();
  } else {
    const embedded = new Set();
    for (const el of $$('#md [data-link]')) {
      const l = details.links[el.dataset.link];
      if (l.matches.length !== 1) continue;
      const id = l.matches[0];
      if (files[id].kind !== 'track') continue;
      el.classList.add('musicLink');
      // An audio embed on its own line becomes a player. Inline links keep their sentence.
      const paragraph = el.closest('p');
      if (
        !paragraph ||
        paragraph.textContent.trim() !== el.textContent.trim() ||
        embedded.has(id) ||
        embedded.size >= 3 ||
        l.target.includes('#')
      )
        continue;
      const host = document.createElement('div');
      host.innerHTML = playerMarkup(id);
      paragraph.replaceWith(host);
      embedded.add(id);
    }
  }
  bindPlayers(anchor);
}
$('#mediaPicker').onchange = (e) => {
  const blobs = [...e.target.files];
  e.target.value = '';
  addMedia(blobs);
};
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer.types.includes('Files')) {
    e.preventDefault();
    document.body.classList.add('dropping');
  }
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', (e) => {
  document.body.classList.remove('dropping');
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  if (!dialog.open) addMedia([...e.dataTransfer.files]);
});

// The explicit Copy command operates only on new files added through the picker.
// Existing paths are left alone. Failures keep their in-memory copy for ZIP export.
async function copyMediaToFolder() {
  if (kind !== 'folder' || !root || busy) return;
  const additions = files.filter((f) => f.temporary);
  if (!additions.length) return;
  if (
    !confirm(
      'Copy ' +
        additions.length +
        ' added file(s) into Music or Attachments in “' +
        title +
        '”? Existing filenames will be skipped.',
    )
  )
    return;
  busy = true;
  status();
  let kept = 0,
    problem = '';
  try {
    if ((await root.requestPermission({ mode: 'readwrite' })) !== 'granted')
      throw Error('Folder write permission was declined.');
    for (const f of additions) {
      try {
        const parts = f.path.split('/');
        if (
          parts.length !== 2 ||
          !['Music', 'Attachments'].includes(parts[0]) ||
          !parts[1] ||
          parts[1].startsWith('.')
        )
          throw Error('Unexpected target path');
        const dir = await root.getDirectoryHandle(parts[0], { create: true });
        try {
          await dir.getFileHandle(parts[1]);
          throw Error('File already exists');
        } catch (e) {
          if (e.name !== 'NotFoundError') throw e;
        }
        const handle = await dir.getFileHandle(parts[1], { create: true });
        const stream = await handle.createWritable({ mode: 'exclusive' });
        try {
          if ((await handle.getFile()).size !== 0) throw Error('File changed');
          await stream.write(f.blob);
          if ((await handle.getFile()).size !== 0) throw Error('File changed');
          await stream.close();
        } catch (e) {
          try {
            await stream.abort();
          } catch {}
          throw e;
        }
        const copy = await handle.getFile();
        if (copy.size !== f.blob.size) throw Error('Unexpected file size');
        f.temporary = false;
        f.blob = copy;
        kept++;
      } catch (e) {
        if (!problem) problem = f.path + ' · ' + e.message;
      }
    }
  } catch (e) {
    problem = e.message;
  } finally {
    busy = false;
    status();
    if (mode === 'read' && physical(files[current])) render();
    toast(
      kept +
        ' of ' +
        additions.length +
        ' saved.' +
        (problem ? ' ' + problem + ' · Export ZIP to keep remaining files.' : ''),
      8000,
    );
  }
}
$('#zipPicker').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || busy) return;
  busy = true;
  const panel = $('#zipProgress'), meter = $('#zipMeter'), cancel = $('#zipCancel');
  const controller = new AbortController();
  const stop = () => { controller.abort(); cancel.disabled = true; $('#zipPhase').textContent='Cancelling…'; };
  cancel.onclick = stop;
  panel.oncancel = event => { event.preventDefault(); stop(); };
  cancel.disabled = false;
  let last = 0, phase = '';
  const progress = async (label, done, total) => {
    controller.signal.throwIfAborted();
    const next = label !== phase;
    if (!next && performance.now()-last < 14) return;
    if (next) $('#zipPhase').textContent = phase = label;
    if (total) { meter.max = total; meter.value = done; }
    else meter.removeAttribute('value');
    $('#zipCount').textContent = total ? done.toLocaleString()+' of '+total.toLocaleString()+' files' : file.name;
    // Give the browser a chance to paint and deliver Cancel before committing.
    await new Promise(resolve=>setTimeout(resolve,next ? 18 : 0));
    controller.signal.throwIfAborted();
    last = performance.now();
  };
  try {
    panel.showModal();
    await progress('Opening archive');
    const entries = await readBraneZip(file, progress);
    const warning = zipReopenWarning(entries);
    if (warning) throw Error(warning);
    const { data, skipped } = await scan(entries, edition?.support, progress);
    if (skipped || entries.length !== data.length)
      throw Error('Some files could not be read. Unzip the archive to inspect all entries.');
    await progress('Building index',data.length,data.length);
    controller.signal.throwIfAborted();
    cancel.disabled = true;
    if (changed() && !confirm('Discard unsaved edits and session files to open this ZIP?')) {
      toast('Cancelled');
      return;
    }
    load(data, 'snapshot', file.name.replace(/\.zip$/i, ''));
    toast('Archive opened · export a new ZIP to keep edits.');
  } catch (e) {
    toast(controller.signal.aborted ? 'Import cancelled · existing vault kept' :
      'Archive could not be opened. ' + e.message, 9000);
  } finally {
    panel.oncancel = cancel.onclick = null;
    panel.close();
    busy = false;
    status();
  }
};

// Suggested connections have no effect on Trace unless the user writes a link.
const soundCache = new WeakMap();
function renderSuggestions(items, explain) {
  const rows = items
    .map(
      ({ id, reason }) =>
        '<div class="related"><button class="suggested" data-id="' +
        id +
        '">' +
        nodeIcon(id) +
        '<span><b>' +
        esc(name(id)) +
        '</b><small>' +
        esc(reason) +
        '</small></span></button><button title="Write a connecting note" data-peer="' +
        id +
        '">' +
        icon('link') +
        'Connect</button><button title="Trace existing connections" aria-label="Trace existing connections" data-trail="' +
        id +
        '">' +
        icon('trace') +
        '</button></div>',
    )
    .join('');
  $('#dialogBody').innerHTML =
    '<p class="sub">' +
    esc(explain) +
    '</p>' +
    (rows || '<div class="empty">No suggestions for this item yet.</div>');
}
function discoverItems() {
  const track = files[current].kind === 'track';
  modal(
    track ? 'Similar sounds' : 'Related notes',
    '<div id="scanStatus" role="status">Reading the collection…</div>',
  );
  const progress = $('#scanStatus'),
    source = current;
  const active = () => progress.isConnected && dialog.open && current === source;
  requestAnimationFrame(async () => {
    if (!active()) return;
    try {
      if (!track) {
        const related = rust('related');
        renderSuggestions(
          related,
          'These notes have no direct link to “' +
            name(source) +
            '”. Open one to inspect it, or use Connect to write the link yourself.',
        );
        return;
      }
      const candidates = files
        .map((f, i) => i)
        .filter((i) => i !== source && files[i].kind === 'track');
      if (!candidates.length) {
        progress.textContent = 'Add a second recording to compare the sound.';
        return;
      }
      const start = await analyzeClip(files[source].blob);
      if (!active()) return;
      if (!start?.features?.length) {
        progress.textContent =
          'For sound comparison, use a playable recording up to 16 MiB and ten minutes with audible signal near the start.';
        return;
      }
      const items = [];
      let scanned = 0;
      for (const id of candidates.slice(0, 30)) {
        if (!active()) return;
        progress.textContent =
          'Comparing locally · ' + ++scanned + ' of ' + Math.min(30, candidates.length);
        const other = await analyzeClip(files[id].blob);
        if (!active()) return;
        if (!other?.features?.length) continue;
        const result = rust('compare', { a: start.features, b: other.features });
        items.push({ id, ...result });
      }
      items.sort((x, y) => y.score - x.score);
      if (!active()) return;
      renderSuggestions(
        items.filter((x) => x.score >= 0.8).slice(0, 5),
        start.summary +
          ' · ' +
          items.length +
          ' of ' +
          scanned +
          ' other recordings analyzed. Ranked by acoustic resemblance in the first 30 seconds. These are listening suggestions only.' +
          (candidates.length > 30 ? ' The first 30 candidates are checked.' : ''),
      );
    } catch (e) {
      if (active()) progress.textContent = 'Could not compare items. ' + e.message;
    }
  });
}
async function analyzeClip(blob) {
  if (!blob || blob.size > 16 * 1024 * 1024) return null;
  if (soundCache.has(blob)) return soundCache.get(blob);
  // Read duration first to avoid decoding arbitrarily long compressed files.
  const url = URL.createObjectURL(blob),
    audio = new Audio();
  try {
    const duration = await new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(Infinity), 3500);
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => finish(audio.duration);
      audio.onerror = () => finish(Infinity);
      audio.src = url;
    });
    if (!Number.isFinite(duration) || duration <= 0 || duration > 600) return null;
    const decoder = new OfflineAudioContext(1, 1, 22050);
    const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.min(buffer.sampleRate * 30, buffer.length),
      mono = new Float32Array(frames);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const channel = buffer.getChannelData(c);
      for (let n = 0; n < frames; n++) mono[n] += channel[n] / buffer.numberOfChannels;
    }
    const reader = new WebAssembly.Instance(compiled, {}).exports;
    const at = reader.prepare(mono.byteLength);
    new Uint8Array(reader.memory.buffer, at, mono.byteLength).set(new Uint8Array(mono.buffer));
    const out = reader.analyze_audio(buffer.sampleRate);
    const result = JSON.parse(dec.decode(new Uint8Array(reader.memory.buffer, out, reader.length())));
    soundCache.set(blob, result);
    return result;
  } catch {
    return null;
  } finally {
    audio.onloadedmetadata = audio.onerror = null;
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
}

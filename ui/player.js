// Each visible track shares one local transport across duplicate embeds. The
// most recently played track stays alive across views until stopped or replaced.
// A vault change uses clearPlayers(true) to release absolutely every transport.
function playerMarkup(i) {
  return braneAudio.markup(i);
}
function bindPlayers(anchor = '') {
  braneAudio.bind(anchor);
}
function clearPlayers(stopAll = false) {
  braneAudio.clear(stopAll);
}
function playerTime(i) {
  return braneAudio.time(Number(i));
}
function sleeve(i) {
  return braneAudio.cover(i);
}

const braneAudio = (() => {
  const transports = new Map();
  const peaks = new WeakMap();
  const covers = new WeakMap();
  let tick = 0;
  let activeTrack = null;
  let dock = null;
  let viewEvents = new AbortController();
  const visibility = window.IntersectionObserver
    ? new IntersectionObserver(() => syncDock(), { threshold: [0, 0.5, 1] })
    : null;
  const accents = [
    ['#082640', '#124b69', '#85eed6', '#ffbc89'],
    ['#241842', '#47328a', '#cfafff', '#ffbb99'],
    ['#2b1331', '#9f4054', '#ffd49c', '#fff0b0'],
    ['#0a3029', '#177265', '#a1f6be', '#ffe893'],
    ['#111e43', '#35328a', '#8abaff', '#f395ba'],
    ['#261e22', '#99492e', '#ffd0a3', '#f8efbc'],
  ];
  const playIcon =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5 20 12 7 19.5Z"/></svg>';
  const pauseIcon =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
  const addIcon =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4zM9 10h6m-3-3v6"/></svg>';

  // Deterministic etched tidal charts. Tracks on an album share the same cover.
  function cover(i) {
    const f = files[i],
      m = f.meta || {};
    if (covers.has(f)) return covers.get(f);
    const key = (m.album || m.title || name(i)).trim().toLowerCase();
    let hash = 2166136261;
    for (const ch of key) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0;
    const [sky, mist, waves, sun] = accents[hash % accents.length];
    const pos = 30 + (hash % 48),
      rise = 27 + ((hash >>> 8) % 15);
    const phase = (hash / 4294967296) * Math.PI * 2;
    let art = '<rect width="100" height="100" fill="' + sky + '"/>';
    for (let k = 4; k > 0; k--)
      art +=
        '<circle cx="' +
        pos +
        '" cy="' +
        rise +
        '" r="' +
        (14 + k * 9) +
        '" fill="' +
        mist +
        '" opacity=".23"/>';
    for (let k = 0; k < 19; k++) {
      const x = (k * 47 + hash) % 100,
        y = ((hash >> 9) + k * 19) % 35;
      art +=
        '<circle cx="' +
        x +
        '" cy="' +
        Math.abs(y) +
        '" r="' +
        (k % 4 === 0 ? 0.72 : 0.44) +
        '" fill="' +
        waves +
        '" opacity=".68"/>';
    }
    art += '<circle cx="' + pos + '" cy="' + rise + '" r="15" fill="' + sun + '"/>';
    for (let j = 0; j < 19; j++) {
      let d = '';
      for (let u = 0; u <= 20; u++) {
        const x = 5 * u;
        const y =
          45 +
          j * 3.2 +
          Math.sin(x * 0.053 + phase + j * 0.19) * 7 +
          Math.sin(x * 0.105 - j * 0.2) * 3.8;
        d += (u ? 'L' : 'M') + x + ' ' + y.toFixed(1);
      }
      if (!j) art += '<path d="' + d + ' L100 100H0Z" fill="' + sky + '"/>';
      art +=
        '<path d="' +
        d +
        '" fill="none" stroke="' +
        waves +
        '" stroke-width=".92" opacity="' +
        (0.94 - j * 0.032).toFixed(2) +
        '"/>';
    }
    const svg = (
      '<svg class="bp-sleeve" viewBox="0 0 100 100" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">' +
      art +
      '</svg>'
    );
    covers.set(f,svg);
    return svg;
  }

  function markup(i) {
    const f = files[i],
      m = f.meta || {};
    const title = esc(m.title || name(i));
    const sub = esc([m.artist || m.album_artist, m.album].filter(Boolean).join(' · ') || f.path);
    const heading =
      current === i
        ? '<strong class="bp-title">' + title + '</strong>'
        : '<button type="button" class="bp-title" data-id="' +
          i +
          '" title="Open ' +
          title +
          '">' +
          title +
          '</button>';
    return (
      '<div class="bp-card" role="group" aria-label="Audio player for ' +
      title +
      '" data-player="' +
      i +
      '">' +
      '<div class="bp-body">' +
      cover(i) +
      '<div class="bp-info">' +
      heading +
      '<span class="bp-credit" title="' +
      sub +
      '">' +
      sub +
      '</span></div>' +
      '<div class="bp-tools"><button class="bp-mark" title="Mark loop start" disabled><svg class="i" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none"><path d="M7 6h13l-3-3m3 3-3 3M4 13v-3a4 4 0 0 1 4-4M17 18H4l3 3m-3-3 3-3m13-4v3a4 4 0 0 1-4 4"/></svg><span>Loop</span></button>' +
      '<button type="button" class="bp-stamp" data-stamp="' +
      i +
      '" title="Create a note at this moment" aria-label="Create a note at this moment">' +
      addIcon +
      '<span>Note</span></button></div>' +
      '<div class="bp-controls"><button type="button" class="bp-play" aria-label="Play" title="Play">' +
      playIcon +
      '</button>' +
      '<div class="bp-scrub"><div class="bp-wave" aria-hidden="true"></div><div class="bp-wave bp-progress" aria-hidden="true"></div>' +
      '<div class="bp-region" hidden></div><span class="bp-tip" hidden></span>' +
      '<input class="bp-seek" type="range" min="0" max="1" step="0.01" value="0" disabled aria-label="Seek in ' +
      title +
      '"></div>' +
      '<span class="bp-clock">0:00 / –:––</span></div>' +
      '<div class="bp-loop" hidden><span></span><button title="Clear loop" aria-label="Clear loop">' + icon('x') + '</button></div>' +
      '<span class="bp-error" role="status" hidden></span></div></div>'
    );
  }

  function clock(seconds) {
    if (!Number.isFinite(seconds)) return '–:––';
    const s = Math.max(0, Math.floor(seconds));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  const valid = (t) => transports.get(t.i) === t;
  const time = (i) => transports.get(i)?.audio.currentTime || 0;

  // The dock is independent of the view DOM. It shares the audio element and
  // timestamps with its inline player, including after a jump through a link.
  function removeDock() {
    if (!dock) return;
    dock.events.abort();
    dock.el.remove();
    dock = null;
  }

  function inlineVisible(t) {
    if (!t.cards.length) return false;
    const viewport = document.getElementById('reading')?.getBoundingClientRect();
    const top = viewport?.top ?? 0;
    const bottom = viewport?.bottom ?? window.innerHeight;
    return t.cards.some((card) => {
      const rect = card.querySelector('.bp-play').getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      return rect.height > 0 && y >= top && y <= bottom;
    });
  }

  function updateDock(t) {
    if (dock?.track !== t) return;
    const { el } = dock;
    const { paused, currentTime, duration } = t.audio;
    if (el.dataset.playing !== String(!paused)) {
      el.dataset.playing = String(!paused);
      const button = el.querySelector('.bp-now-toggle');
      button.innerHTML = paused ? playIcon : pauseIcon;
      button.title = paused ? 'Resume' : 'Pause';
      button.setAttribute('aria-label', button.title);
      el.querySelector('.bp-now-state').textContent = paused ? 'Paused' : 'Now playing';
    }
    el.querySelector('.bp-now-clock').textContent = clock(currentTime);
    const progress = Number.isFinite(duration) && duration > 0 ? currentTime / duration : 0;
    el.style.setProperty('--bp-position', Math.min(100, progress * 100) + '%');
  }

  function syncDock() {
    const t = activeTrack;
    if (!t || inlineVisible(t)) {
      removeDock();
      return;
    }
    if (dock?.track !== t) {
      removeDock();
      const footer = document.querySelector('main > footer');
      if (!footer) return;
      const i = t.i,
        m = files[i].meta || {};
      const title = esc(m.title || name(i)),
        artist = esc(m.artist || m.album_artist || '');
      const el = document.createElement('div');
      el.id = 'bp-now';
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', 'Now playing');
      el.dataset.track = String(i);
      el.innerHTML =
        '<div class="bp-now-inner">' +
        cover(i) +
        '<button type="button" class="bp-now-open" data-id="' +
        i +
        '" title="Open ' +
        title +
        '">' +
        '<small><span class="bp-now-state"></span>' +
        (artist ? ' · ' + artist : '') +
        '</small>' +
        '<strong>' +
        title +
        '</strong></button>' +
        '<span class="bp-now-clock"></span>' +
        '<button type="button" class="bp-now-toggle"></button>' +
        '<button type="button" class="bp-now-stamp" data-stamp="' +
        i +
        '" title="Create a note at this moment" aria-label="Create a note at this moment">' +
        addIcon +
        '</button>' +
        '<button type="button" class="bp-now-close" title="Stop and dismiss" aria-label="Stop and dismiss">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M6 18L18 6"/></svg></button></div>';
      const events = new AbortController();
      const opts = { signal: events.signal };
      el.querySelector('.bp-now-toggle').addEventListener('click', () => toggle(t), opts);
      el.querySelector('.bp-now-close').addEventListener('click', () => retire(t, true), opts);
      dock = { el, track: t, events };
      footer.before(el);
    }
    updateDock(t);
  }

  function release(t) {
    transports.delete(t.i);
    t.abort.abort();
    t.audio.pause();
    t.audio.removeAttribute('src');
    t.audio.load();
    if (t.url) URL.revokeObjectURL(t.url);
  }

  function retire(t, rewind = false) {
    if (activeTrack !== t) return;
    activeTrack = null;
    cancelAnimationFrame(tick);
    tick = 0;
    removeDock();
    if (!t.cards.length) {
      release(t);
      return;
    }
    t.audio.pause();
    if (rewind && t.audio.readyState) t.audio.currentTime = 0;
    refresh(t);
  }

  async function toggle(t) {
    if (!valid(t)) return;
    if (!t.audio.paused) {
      t.audio.pause();
      return;
    }
    if (activeTrack && activeTrack !== t) retire(activeTrack);
    activeTrack = t;
    syncDock();
    try {
      if (t.loop && (t.audio.currentTime < t.loop[0] || t.audio.currentTime >= t.loop[1]))
        t.audio.currentTime = t.loop[0];
      await t.audio.play();
      startClock();
    } catch (e) {
      if (e.name !== 'AbortError') fail(t);
    }
  }

  function drawWave(card, svg) {
    card.dataset.wave = 'ready';
    for (const wave of card.querySelectorAll('.bp-wave')) wave.innerHTML = svg;
  }

  // Render whole-track RMS envelopes from all channels. A single decode runs at
  // once. Longer or unsupported recordings retain a plain, usable seek bar.
  let decoderQueue = Promise.resolve();
  function requestWave(t) {
    if (t.queued) return;
    t.queued = true;
    const { blob } = t;
    const duration = t.audio.duration;
    if (
      !window.OfflineAudioContext ||
      blob.size > 16 * 1024 * 1024 ||
      !(duration > 0 && duration <= 600)
    )
      return;
    decoderQueue = decoderQueue
      .then(async () => {
        if (!valid(t)) return;
        let svg = peaks.get(blob);
        if (!svg) {
          const data = await blob.arrayBuffer();
          if (!valid(t)) return;
          const context = new OfflineAudioContext(1, 1, 12000);
          const buffer = await context.decodeAudioData(data);
          if (!valid(t) || !buffer.length) return;
          const bars = 110,
            levels = new Float32Array(bars);
          for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
            const samples = buffer.getChannelData(ch);
            for (let j = 0; j < bars; j++) {
              const from = Math.floor((j * buffer.length) / bars),
                to = Math.floor(((j + 1) * buffer.length) / bars);
              let energy = 0;
              for (let k = from; k < to; k++) energy += samples[k] * samples[k];
              levels[j] += energy / Math.max(1, to - from);
            }
          }
          const max = Math.max(1e-12, ...levels);
          let d = '';
          for (let j = 0; j < bars; j++) {
            const amplitude = Math.round(1 + 18 * Math.sqrt(levels[j] / max));
            d += 'M' + (j * 4 + 2) + ' ' + (20 - amplitude) + 'v' + amplitude * 2;
          }
          svg =
            '<svg viewBox="0 0 440 40" preserveAspectRatio="none"><path d="' +
            d +
            '" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" fill="none"/></svg>';
          peaks.set(blob, svg);
        }
        for (const card of t.cards) drawWave(card, svg);
      })
      .catch(() => {
        /* A codec may play in HTML audio without Web Audio support. */
      });
  }

  // Animate only the painted playhead. Timeupdate still drives accessible controls.
  function startClock() {
    if (tick || !activeTrack || activeTrack.audio.paused) return;
    tick = requestAnimationFrame(() => {
      tick = 0;
      const t = activeTrack;
      if (!t || t.audio.paused) return;
      loopBack(t);
      const {currentTime, duration} = t.audio;
      if (duration > 0 && Number.isFinite(duration)) {
        const progress = Math.min(100, 100 * currentTime / duration) + '%';
        for (const card of t.cards) card.style.setProperty('--bp-progress',progress);
        if (dock?.track === t) dock.el.style.setProperty('--bp-position',progress);
      }
      startClock();
    });
  }
  function loopBack(t) {
    if (t.loop && !t.audio.paused && t.audio.currentTime >= t.loop[1] && !t.audio.seeking)
      t.audio.currentTime = t.loop[0];
  }
  function paintLoop(t, card, seekable) {
    const mark = card.querySelector('.bp-mark'), info = card.querySelector('.bp-loop');
    const region = card.querySelector('.bp-region');
    const key = [t.start,t.loop,seekable,t.audio.duration].join('|');
    if (mark.dataset.key === key) return;
    mark.dataset.key = key;
    mark.disabled = !seekable;
    mark.title = t.loop ? 'Clear loop' : t.start != null ? 'Mark loop end' : 'Mark loop start';
    mark.setAttribute('aria-label',mark.title);
    mark.setAttribute('aria-pressed', String(t.start != null));
    mark.querySelector('span').textContent = t.loop ? 'Looping' : t.start != null ? 'Set end' : 'Loop';
    info.hidden = region.hidden = !seekable || t.start == null;
    if (!info.hidden) {
      region.style.left = 100*t.start/t.audio.duration + '%';
      region.style.width = t.loop ? 100*(t.loop[1]-t.start)/t.audio.duration+'%' : '2px';
      info.firstChild.textContent = t.loop ? 'Loop  ' + t.loop.map(precisionTime).join(' – ') :
        'Start  ' + precisionTime(t.start) + '  ·  Seek ahead and set the end';
    }
    const note = card.querySelector('.bp-stamp');
    note.title = t.loop ? 'Create a note for this loop' : 'Create a note at this moment';
    note.setAttribute('aria-label',note.title);
  }
  function refresh(t) {
    loopBack(t);
    updateDock(t);
    const { audio } = t;
    const duration = audio.duration,
      now = audio.currentTime;
    const seekable = duration > 0 && Number.isFinite(duration);
    const active = !audio.paused && !audio.ended;
    for (const card of t.cards) {
      paintLoop(t,card,seekable);
      const seek = card.querySelector('.bp-seek');
      const play = card.querySelector('.bp-play');
      if (card.dataset.playing !== String(active)) {
        card.dataset.playing = String(active);
        play.innerHTML = active ? pauseIcon : playIcon;
        play.title = active ? 'Pause' : 'Play';
        play.setAttribute('aria-label', play.title);
      }
      seek.disabled = !seekable;
      if (seekable) {
        seek.max = String(duration);
        seek.value = String(now);
        seek.setAttribute('aria-valuetext', clock(now) + ' of ' + clock(duration));
        card.style.setProperty('--bp-progress', Math.min(100, (100 * now) / duration) + '%');
      }
      card.querySelector('.bp-clock').textContent = (active ? clock(now) : precisionTime(now)) + ' / ' + clock(duration);
    }
  }

  function fail(t) {
    if (!valid(t)) return;
    retire(t);
    for (const card of t.cards) {
      const warning = card.querySelector('.bp-error');
      warning.textContent = 'Audio unavailable in this browser.';
      warning.hidden = false;
      card.querySelector('.bp-play').disabled = true;
    }
  }

  function applySeek(t) {
    if (t.seek != null && Number.isFinite(t.audio.duration)) {
      t.audio.currentTime = Math.min(t.seek, t.audio.duration);
      const stop = Math.min(t.stop, t.audio.duration);
      t.loop = stop - t.seek >= 0.19999 ? [t.seek,stop] : null;
      t.start = t.loop?.[0];
      t.seek = null;
    }
  }

  function prepare(i) {
    const blob = files[i].blob;
    const audio = new Audio();
    const t = { i, blob, audio, cards: [], abort: new AbortController() };
    transports.set(i, t);
    const opts = { signal: t.abort.signal };
    audio.preload = 'metadata';
    audio.addEventListener(
      'loadedmetadata',
      () => {
        applySeek(t);
        refresh(t);
        requestWave(t);
      },
      opts,
    );
    for (const event of ['timeupdate', 'seeked', 'play', 'pause', 'durationchange', 'ended'])
      audio.addEventListener(event, () => refresh(t), opts);
    audio.addEventListener('ended', () => {
      if (!t.loop || activeTrack !== t) return retire(t);
      audio.currentTime = t.loop[0];
      toggle(t);
    }, opts);
    audio.addEventListener('error', () => fail(t), opts);
    if (blob instanceof Blob) {
      t.url = URL.createObjectURL(blob);
      audio.src = t.url;
    }
    return t;
  }

  function bind(anchor = '') {
    const stamp = /^#?t=(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?$/.exec(anchor);
    for (const card of document.querySelectorAll('.bp-card[data-player]')) {
      const i = Number(card.dataset.player);
      const t = transports.get(i) || prepare(i);
      if (i === current && stamp && Number.isFinite(Number(stamp[1]))) {
        t.seek = Number(stamp[1]);
        t.stop = Number(stamp[2]);
        applySeek(t);
      }
      if (t.cards.includes(card)) continue;
      t.cards.push(card);
      if (!t.url || t.audio.error) {
        fail(t);
        continue;
      }
      const opts = { signal: viewEvents.signal };
      const play = card.querySelector('.bp-play');
      visibility?.observe(play);
      play.addEventListener('click', () => toggle(t), opts);
      if (peaks.has(t.blob)) drawWave(card, peaks.get(t.blob));
      const seek = card.querySelector('.bp-seek');
      const clearRange = () => {
        t.start = t.loop = null;
        refresh(t);
      };
      card.querySelector('.bp-loop button').addEventListener('click',clearRange,opts);
      card.querySelector('.bp-mark').addEventListener('click',()=>{
        const point = Math.round(t.audio.currentTime*100)/100;
        if (t.loop) return clearRange();
        if (t.start == null) {
          if (point > t.audio.duration - 0.2) return toast('Move earlier in the recording to start a loop.');
          t.start = point;
        } else {
          if (point - t.start < 0.19999) return toast('Set the end at least 0.20 seconds after the start.');
          t.loop = [t.start, point];
          t.audio.currentTime = t.start;
        }
        refresh(t);
      },opts);
      const tip = card.querySelector('.bp-tip');
      seek.addEventListener('pointermove', e=>{
        if (seek.disabled) return;
        const bounds = seek.getBoundingClientRect();
        const ratio = Math.max(0,Math.min(1,(e.clientX-bounds.left)/bounds.width));
        tip.style.left = 'clamp(26px,' + ratio*100 + '%,calc(100% - 26px))';
        tip.textContent = precisionTime(t.audio.duration * ratio);
        tip.hidden = false;
      },opts);
      seek.addEventListener('pointerleave',()=>{ tip.hidden = true; },opts);
      seek.title = 'Arrow keys seek by 5 seconds. Hold Shift for quarter seconds.';
      seek.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const step = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 0.25 : 5);
          const next = t.audio.currentTime + step;
          t.audio.currentTime = Math.max(0, Math.min(t.audio.duration, next));
          refresh(t);
        },
        opts,
      );
      seek.addEventListener(
        'input',
        (e) => {
          t.audio.currentTime = Number(e.target.value);
          refresh(t);
        },
        opts,
      );
      refresh(t);
    }
    syncDock();
  }

  function clear(stopAll) {
    visibility?.disconnect();
    viewEvents.abort();
    viewEvents = new AbortController();
    if (stopAll) {
      activeTrack = null;
      cancelAnimationFrame(tick);
      tick = 0;
    }
    for (const t of transports.values()) {
      t.cards.length = 0;
      if (t !== activeTrack) release(t);
    }
    syncDock();
  }
  return { markup, bind, clear, cover, time, range: i => transports.get(i)?.loop };
})();

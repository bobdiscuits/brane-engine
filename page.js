// SPDX-License-Identifier: MPL-2.0
'use strict';

const el = selector => document.querySelector(selector);
const modal = el('#trace');
function selectDay(day) {
  for (const button of modal.querySelectorAll('[data-day]')) {
    button.setAttribute('aria-pressed', String(button.dataset.day === day));
  }
  const corrected = day === '31';
  el('#family').textContent = corrected ? 'Orbit' : 'Terra';
  el('#verdict').textContent = corrected
    ? 'A correction received on day 31 places Orbit in K6 on day 28. The machines shared a component family. The cause of either failure is still unknown.'
    : 'The records list different families. The inventory for K6 says Terra on the day it failed.';
  const quotes = el('#quotes');
  quotes.replaceChildren();
  for (const [path, line, quote] of evidence[day]) {
    const source = document.createElement('small');
    source.textContent = path + ' · line ' + line;
    const text = document.createElement('code');
    text.textContent = quote;
    quotes.append(source, text);
  }
}
for (const button of modal.querySelectorAll('[data-day]')) {
  button.onclick = () => selectDay(button.dataset.day);
}
el('#open').onclick = () => {
  selectDay('28');
  el('details').open = false;
  modal.showModal();
  modal.scrollTop = 0;
};
el('.close').onclick = () => modal.close();
modal.onclick = e => { if (e.target === modal) modal.close(); };

function atlas() {
  const canvas = el('#map'), ctx = canvas.getContext('2d');
  const W = 770, H = 720, cx = 382, cy = 343, tau = 2 * Math.PI;
  const near = graph.links.map(() => new Set()), edges = [];
  graph.links.forEach((links, i) => links.forEach(j => {
    near[i].add(j);
    near[j].add(i);
    edges.push([i, j]);
  }));
  let seed = 817;
  const rand = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  const nodes = [];
  function add(x, y) {
    nodes.push({x, y, x0: x, y0: y, dx: 0, dy: 0});
  }
  // Trestle has 24 hubs, 8 journals, 1,200 logs and 48 routes.
  for (let i = 0; i < 24; i++) {
    const a = i * 2.4 + .45, d = i ? Math.sqrt(i) * 48 + (rand() - .5) * 34 : 0;
    add(cx + d * 1.07 * Math.cos(a), cy + d * .99 * Math.sin(a));
  }
  for (let i = 0; i < 8; i++) {
    const a = i * tau / 8 + .17;
    add(cx + Math.cos(a) * 322, cy + Math.sin(a) * 304);
  }
  for (let i = 32; i < 1232; i++) {
    const hub = nodes[graph.links[i].find(x => x < 24) ?? i % 24];
    const a = rand() * tau, d = Math.sqrt(rand()) * (hub === nodes[0] ? 125 : 63) + 6;
    add(hub.x + d * Math.cos(a), hub.y + d * Math.sin(a));
  }
  for (let i = 0; i < 48; i++) {
    const a = i * tau / 48 - .2, d = 277 + rand() * 43;
    add(cx + Math.cos(a) * d, cy + .96 * Math.sin(a) * d);
  }

  let hot = -1, pinned = -1, held = -1, pointer = null, frame = 0, energy = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const dial = new Path2D();
  for (const d of [160, 280, 335]) {
    dial.moveTo(cx + d, cy);
    dial.arc(cx, cy, d, 0, tau);
  }
  for (let i = 0; i < 120; i++) {
    const a = tau * i / 120, d = i % 5 ? 339 : 344;
    dial.moveTo(cx + 335 * Math.cos(a), cy + 335 * Math.sin(a));
    dial.lineTo(cx + d * Math.cos(a), cy + d * Math.sin(a));
  }
  function dot(p, radius, color) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, tau);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function link(i, j) {
    ctx.moveTo(nodes[i].x, nodes[i].y);
    ctx.lineTo(nodes[j].x, nodes[j].y);
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = .9;
    ctx.strokeStyle = '#9ad8b62b';
    ctx.stroke(dial);
    ctx.lineWidth = .68;
    ctx.strokeStyle = hot < 0 ? '#82d2b12a' : '#82d2b112';
    edges.forEach(([a, b], i) => {
      if (i % 50 === 0) ctx.beginPath();
      link(a, b);
      if (i % 50 === 49 || i === edges.length - 1) ctx.stroke();
    });
    if (hot >= 0) {
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = '#ffd3a1bb';
      ctx.beginPath();
      near[hot].forEach(n => link(hot, n));
      ctx.stroke();
    }
    for (let i = nodes.length - 1; i >= 0; i--) {
      const p = nodes[i], lit = hot === i || near[hot]?.has(i);
      const r = i === 0 ? 9 : i < 24 ? 5.3 : i < 32 ? 4.4 : i >= 1232 ? 3.7 : 1.55;
      if (i < 32 || (lit && r > 3)) dot(p, r * 2.5, i < 24 ? '#9af3c924' : '#ffae8126');
      const color = lit || i === 0 || (i >= 24 && i < 32) ? '#ffac72'
        : hot >= 0 ? '#5e948666' : i < 24 ? '#ebffe3' : i >= 1232 ? '#70eac7' : '#a4ead4';
      dot(p, lit ? Math.max(r, 3.1) : r, color);
    }
    if (hot >= 0) {
      const p = nodes[hot];
      ctx.strokeStyle = '#ffbb84';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 15, 0, tau);
      ctx.stroke();
    }
  }
  function tick() {
    frame = 0;
    const h = nodes[held];
    if (energy > 0) {
      for (let i = 0; i < nodes.length; i++) {
        if (i === held) continue;
        const p = nodes[i], linked = h && near[held].has(i);
        const tx = p.x0 + (linked ? (h.x - h.x0) * .37 : 0);
        const ty = p.y0 + (linked ? (h.y - h.y0) * .37 : 0);
        p.dx = p.dx * .77 + .13 * (tx - p.x);
        p.dy = p.dy * .77 + .13 * (ty - p.y);
        if (energy === 1 || reduced.matches) {
          p.x = tx; p.y = ty; p.dx = p.dy = 0;
        } else {
          p.x += p.dx; p.y += p.dy;
        }
      }
      energy--;
    }
    draw();
    if (energy) frame = requestAnimationFrame(tick);
  }
  function schedule(motion = false) {
    if (motion) energy = reduced.matches ? 1 : 48;
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function focusNode(i, pin = false) {
    if (pin) pinned = i;
    if (i !== hot || pin) {
      hot = i;
      const label = i < 0 ? 'Trestle · 1,280 notes' : graph.names[i] + ' · ' + near[i].size + (near[i].size === 1 ? ' neighbor' : ' neighbors');
      el('#current').textContent = label;
      if (pin) el('#spoken').textContent = label;
      el('#hint').hidden = pinned >= 0;
      el('#reset').hidden = pinned < 0;
      schedule();
    }
  }
  function pick(x, y, touch) {
    let next = -1, distance = touch ? 32 : 17;
    nodes.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.y - y) - (i < 24 ? (touch ? 19 : 8) : 0);
      if (d < distance) { next = i; distance = d; }
    });
    return next;
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height];
  }
  canvas.onpointerdown = e => {
    if (pointer !== null || e.button !== 0) return;
    const i = pick(...point(e), e.pointerType !== 'mouse');
    focusNode(i, true);
    if (i < 0) return;
    pointer = e.pointerId;
    held = i;
    canvas.setPointerCapture(pointer);
  };
  canvas.onpointermove = e => {
    const [x, y] = point(e);
    if (held < 0) {
      if (e.pointerType === 'mouse' && pinned < 0) focusNode(pick(x, y, false));
      return;
    }
    if (pointer !== e.pointerId) return;
    const p = nodes[held], scale = Math.min(1, 338 / Math.hypot(x - cx, y - cy));
    p.x = cx + (x - cx) * scale;
    p.y = cy + (y - cy) * scale;
    schedule(true);
  };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (pointer !== e.pointerId) return;
    held = -1; pointer = null;
    schedule(true);
  };
  canvas.onpointerleave = () => { if (held < 0 && pinned < 0) focusNode(-1); };
  function reset() {
    held = -1; pointer = null;
    focusNode(-1, true);
    schedule(true);
  }
  el('#reset').onclick = () => { reset(); canvas.focus({preventScroll:true}); };
  canvas.onkeydown = e => {
    if (e.key === 'Escape') reset();
    if (!['ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    const direction = e.key === 'ArrowLeft' ? -1 : 1;
    const i = pinned < 0 || pinned >= 24 ? 0 : (pinned + direction + 24) % 24;
    focusNode(i, true);
  };
  function resize() {
    const size = Math.min(W * 2, Math.ceil(canvas.clientWidth * Math.max(1.5, devicePixelRatio)));
    canvas.width = size;
    canvas.height = Math.round(size * H / W);
    ctx.setTransform(size / W, 0, 0, canvas.height / H, 0, 0);
    draw();
  }
  resize();
  window.addEventListener('resize', resize);
}
atlas();

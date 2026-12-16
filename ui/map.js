let disposeMap = () => {};
// Rust layouts depend on the vault and center, never on the viewport
// or chosen route. Pinning mutates only the copies for this view.
const layouts = new Map();
function neighborhood(id) {
  const layout = layouts.get(id) || rust('graph', {id});
  layouts.delete(id);
  layouts.set(id, layout);
  if (layouts.size > 8) layouts.delete(layouts.keys().next().value);
  return {ids:layout.ids.slice(),edges:layout.edges.slice(),xy:layout.xy};
}

// Keep the data model in Rust. The SVG uses screen coordinates, so labels and
// hit targets keep their natural size while the user moves around the graph.
function braneMap() {
  return `<section class="brane-map" aria-label="Explore connections">
    <div class="bm-filters" role="group" aria-label="Filter graph by type"></div>
    <div class="bm-trail" hidden></div>
    <svg class="network" tabindex="0" role="group" aria-label="Connections. Drag nodes or pan the background, use plus or minus to zoom, or press Home to reset."></svg>
    <div class="bm-bottom">
      <div class="bm-detail"></div>
      <div class="bm-zoom">
        <button data-zoom="out" aria-label="Zoom out" title="Zoom out (−)">−</button>
        <button data-zoom="reset" aria-label="Center selection" title="Center selection (Home)">100%</button>
        <button data-zoom="in" aria-label="Zoom in" title="Zoom in (+)">+</button>
      </div>
    </div>
  </section>`;
}

function bindMap() {
  const host = document.querySelector('#graph .brane-map');
  if (!host) return;
  const svg = host.querySelector('svg.network');
  const caption = host.querySelector('.bm-detail');
  const filters = host.querySelector('.bm-filters');
  const reset = host.querySelector('[data-zoom=reset]');
  const file = files[current];
  const state = file.camera || {};
  const { ids, edges, xy } = neighborhood(current);
  const trail = host.querySelector('.bm-trail');
  const traceTo = end >= 0 && end !== current ? rust('trace', routeTest.params()) : null;
  const path = traceTo?.length ? [current, ...traceTo.map(h=>h.to)] : [];
  pinRoute(ids, edges, path);
  const complete = path.length > 0 && path.length <= ids.length && path.every(id=>ids.includes(id));
  const order = new Map(complete ? path.map((id,i)=>[id,i]) : []);
  let show = complete && (state.show ?? (kind === 'sample' && !state.hide));
  let frame = 0;
  function scheduleDraw() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }
  const kinds = {
    note: 'Notes',
    track: 'Tracks',
    album: 'Albums',
    artist: 'Artists',
    attachment: 'Files',
  };
  const nodes = ids.map((id, index) => {
    const type = Object.hasOwn(kinds, files[id].kind) ? files[id].kind : 'note';
    return { id, index, type, label: name(id), neighbors: new Set(), visible: true };
  });
  edges.forEach(([a, b]) => {
    nodes[a].neighbors.add(b);
    nodes[b].neighbors.add(a);
  });
  const total = (type) => nodes.filter((n) => n.type === type).length;
  filters.innerHTML =
    Object.entries(kinds)
      .filter(([type]) => total(type))
      .map(
        ([type, label]) =>
          `<button class="bm-${type}" data-kind="${type}" aria-pressed="true"><i></i>${label}<span>${total(type)}</span></button>`,
      )
      .join('') +
    '<button class="bm-direct" title="Only show this item and its immediate neighbors" aria-pressed="false">' +
    icon('graph') +
    'Direct</button>';
  const routeButton = document.createElement('button');
  routeButton.className = 'bm-route';
  routeButton.innerHTML = icon('trace') + (complete ? 'Show route' : 'Choose route');
  routeButton.title = complete ? 'Highlight the Trace path to ' + name(end) :
    'Choose a destination in Trace. Longer paths may extend beyond the visible graph.';
  filters.append(routeButton);
  if (complete) {
    trail.innerHTML = routeTest.badge()+path.map((id,i)=>'<button data-id="'+id+'" title="'+esc(files[id].path)+'">'+
      nodeIcon(id)+'<span class="crop">'+esc(name(id))+'</span></button>').join(icon('right')) +
      '<button class="bm-sources" data-mode="trace">Sources'+icon('right')+'</button>';
  }
  let zoom = state.zoom ?? 1,
    panX = state.panX ?? 0,
    panY = state.panY ?? 0,
    width = 0,
    height = 0,
    focus = -1,
    dragged = false;
  const body = nodes
    .map((n, i) => {
      const size = i === 0 ? 12 : Math.min(9, 5 + Math.sqrt(n.neighbors.size));
      n.size = size;
      const label = Array.from(n.label);
      const short = label.length > 26 ? label.slice(0, 25).join('') + '…' : n.label;
      const shape =
        n.type === 'album'
          ? `<rect class="bm-core" x="-${size}" y="-${size}" width="${size * 2}" height="${size * 2}" rx="3"/>`
          : `<circle class="bm-core" r="${size}"/>`;
      const mark = {
        track: '<path d="M-2-3 3 0-2 3Z"/>',
        album: '<circle r="3.5"/><circle r="1.5" fill="currentColor"/>',
        artist: '<circle cy="-1.7" r="1.8"/><path d="M-3.5 3Q0-2 3.5 3Z"/>',
        attachment: '<path d="M0-3 3 0 0 3-3 0Z"/>',
        note: i === 0 ? '<circle r="3"/>' : '',
      }[n.type];
      return `<g class="node bm-${n.type}${i === 0 ? ' bm-root' : ''}" data-id="${n.id}" data-point="${i}" role="button" tabindex="0" aria-label="${esc(n.label)}, ${n.type}">
     <title>${esc(files[n.id].path)}</title>
     <circle class="bm-halo" r="${size + 5}"/>
     ${shape}<g fill="var(--bg)">${mark}</g>
     <circle r="${size + 8}" fill="transparent"/>
     <text text-anchor="middle" dominant-baseline="central">${esc(short)}</text>
    </g>`;
    })
    .join('');
  svg.innerHTML = '<g class="bm-edges">' + edges.map(() => '<path/>').join('') + '</g>' + body;
  const links = Array.from(svg.querySelectorAll('.bm-edges path'));
  const groups = svg.querySelectorAll('.node');
  nodes.forEach((n, i) => {
    n.el = groups[i];
    n.text = n.el.querySelector('text');
    n.labelWidth = Math.ceil(n.text.getComputedTextLength()) + 10;
  });
  const enabled = new Set(Object.keys(kinds).filter(t=>!state.hide?.includes(t)));
  const direct = filters.querySelector('.bm-direct');
  let directOnly = state.directOnly || false;
  const segments = edges.map(([a,b])=>{
    const x = order.get(ids[a]), y = order.get(ids[b]);
    return Math.abs(x-y) === 1 ? (x<y ? 1 : -1) : 0;
  });
  function paintTrail() {
    trail.hidden = !show;
    host.classList.toggle('has-trail',show);
    if (complete) routeButton.setAttribute('aria-pressed',String(show));
    links.forEach((el,i)=>{
      el.classList.toggle('bm-segment',!!segments[i] && show);
      if (segments[i]) el.style.animationDirection = segments[i]>0 ? 'normal' : 'reverse';
    });
    for (const n of nodes) n.el.classList.toggle('bm-waypoint',show && order.has(n.id));
  }
  function updateFilters() {
    nodes.forEach((n) => {
      n.visible =
        n.index === 0 || (enabled.has(n.type) && (!directOnly || nodes[0].neighbors.has(n.index)));
      n.el.style.display = n.visible ? '' : 'none';
    });
    for (const button of filters.querySelectorAll('[data-kind]')) {
      const type = button.dataset.kind;
      button.setAttribute('aria-pressed', enabled.has(type));
    }
    direct.setAttribute('aria-pressed', directOnly);
    paintTrail();
    highlight(-1);
    draw();
  }
  filters.onclick = (e) => {
    const key = e.target.closest('button')?.dataset.kind;
    if (e.target.closest('.bm-route')) {
      if (!complete) return go(current,'trace');
      show = !show;
      if (show) {
        directOnly = false;
        for (const n of nodes) if (order.has(n.id)) enabled.add(n.type);
        home();
      }
    } else {
      if (key) enabled.has(key) ? enabled.delete(key) : enabled.add(key);
      else if (e.target.closest('.bm-direct')) directOnly = !directOnly;
      else return;
      if (directOnly || nodes.some(n=>order.has(n.id) && n.index && !enabled.has(n.type))) show=false;
    }
    updateFilters();
  };
  function highlight(i) {
    focus = i;
    const target = nodes[Math.max(0, i)];
    let count = 0;
    edges.forEach(([a, b], j) => {
      const visible = nodes[a].visible && nodes[b].visible;
      const hit = target.index === a || target.index === b;
      const link = links[j];
      link.classList.toggle('bm-hit', hit);
      link.classList.toggle('bm-quiet', i >= 0 && !hit);
      link.style.display = visible ? '' : 'none';
      if (hit && visible) count++;
    });
    for (const n of nodes) {
      n.el.classList.toggle('bm-quiet', i >= 0 && n.index !== i && !target.neighbors.has(n.index));
      n.el.classList.toggle('bm-hot', n.index === i);
    }
    caption.className = 'bm-detail bm-' + target.type;
    caption.title = files[target.id].path;
    caption.innerHTML =
      '<strong class="crop">' +
      esc(target.label) +
      '</strong><small>' +
      target.type +
      ' · ' +
      count +
      (count === 1 ? ' connection' : ' connections') +
      '</small>';
  }

  // Stretch the layout to the panel, keeping the current node at the origin.
  // Relax points that share a clamped boundary in dense Rust layouts.
  function measure() {
    width = svg.clientWidth;
    height = svg.clientHeight;
    if (!width || !height) return;
    const span = (k) => Math.max(0.1, ...xy.map((v) => Math.abs(v[k])));
    const sx = Math.max(30, width / 2 - Math.min(76, width * 0.15)) / span(0);
    const sy = Math.max(24, height / 2 - Math.min(46, height * 0.16)) / span(1);
    for (const n of nodes) {
      const [x, y] = xy[n.index];
      n.ox = x * sx;
      n.oy = y * sy;
    }
    const minDist = Math.max(20, Math.min(56, Math.sqrt((width * height) / nodes.length) * 0.5));
    for (let step = 0; step < 12; step++) {
      for (let i = 1; i < nodes.length; i++)
        for (let j = 0; j < i; j++) {
          const a = nodes[i],
            b = nodes[j];
          const dx = a.ox - b.ox || 0.01,
            dy = a.oy - b.oy || 0.01;
          const dist = Math.hypot(dx, dy);
          if (dist >= minDist) continue;
          const w = (minDist - dist) / dist / (j ? 2 : 1);
          a.ox += dx * w;
          a.oy += dy * w;
          if (j) {
            b.ox -= dx * w;
            b.oy -= dy * w;
          }
        }
    }
    draw();
  }
  function draw() {
    if (!width || !height) return;
    const visible = nodes.filter((n) => n.visible);
    const obstacles = [];
    for (const n of visible) {
      n.x = width / 2 + panX + (n.ox + offset[n.index].x) * zoom;
      n.y = height / 2 + panY + (n.oy + offset[n.index].y) * zoom;
      n.el.setAttribute('transform', `translate(${n.x} ${n.y})`);
      obstacles.push([n.x, n.y, n.size + 4, n.size + 4, n.id]);
    }
    edges.forEach(([a, b], j) => {
      const start = nodes[a],
        stop = nodes[b];
      if (!start.visible || !stop.visible) return;
      links[j].setAttribute('d', `M${start.x} ${start.y} L${stop.x} ${stop.y}`);
    });
    // More connected items get the first choice of label position. Skip
    // crowded labels at overview scale; zooming in reveals them.
    visible.sort((a,b) => (b.index === 0) - (a.index === 0) ||
      (show && (order.has(b.id) - order.has(a.id))) || b.neighbors.size - a.neighbors.size);
    for (const n of visible) {
      const half = n.labelWidth / 2;
      const offset = n.size + 15;
      const positions = [
        [0, offset],
        [0, -offset],
        [half + n.size + 5, 0],
        [-half - n.size - 5, 0],
      ];
      if (!n.index || (show && order.has(n.id))) {
        for (const d of [18,35,50]) positions.push([0,offset+d],[0,-offset-d]);
      }
      n.text.style.visibility = 'hidden';
      if (n.x < 0 || n.x > width || n.y < 0 || n.y > height) continue;
      for (const [dx, dy] of positions) {
        const x = Math.max(half + 2, Math.min(width - half - 2, n.x + dx)),
          y = n.y + dy;
        if (y < 11 || y > height - 11) continue;
        if (
          obstacles.some(
            ([ox, oy, hw, hh, id]) =>
              !(show && order.has(n.id) && id !== undefined && !order.has(id)) &&
              Math.abs(x - ox) < half + hw && Math.abs(y - oy) < 10 + hh,
          )
        )
          continue;
        n.text.setAttribute('x', x - n.x);
        n.text.setAttribute('y', dy);
        n.text.style.visibility = 'visible';
        obstacles.push([x, y, half, 10]);
        break;
      }
    }
    const percent = Math.round(zoom * 100) + '%';
    if (reset.textContent !== percent) reset.textContent = percent;
  }
  function zoomTo(next, x = 0, y = 0) {
    const scale = Math.max(0.4, Math.min(6, next));
    panX = x - ((x - panX) * scale) / zoom;
    panY = y - ((y - panY) * scale) / zoom;
    zoom = scale;
    scheduleDraw();
  }
  function home() {
    panX = panY = 0;
    zoomTo(1);
  }
  for (const b of host.querySelectorAll('[data-zoom]')) {
    b.onclick = () => {
      if (b === reset) home();
      else zoomTo(zoom * (b.dataset.zoom === 'in' ? 1.25 : 0.8));
      cancelAnimationFrame(frame);
      frame = 0;
      draw();
    };
  }
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const box = svg.getBoundingClientRect();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
      zoomTo(
        zoom * Math.exp(-delta * 0.002),
        e.clientX - box.left - width / 2,
        e.clientY - box.top - height / 2,
      );
    },
    { passive: false },
  );
  svg.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const actions = {
      '+': () => zoomTo(zoom * 1.25),
      '=': () => zoomTo(zoom * 1.25),
      '-': () => zoomTo(zoom * 0.8),
      Home: home,
      ArrowLeft: () => {
        panX += 32;
        draw();
      },
      ArrowRight: () => {
        panX -= 32;
        draw();
      },
      ArrowUp: () => {
        panY += 32;
        draw();
      },
      ArrowDown: () => {
        panY -= 32;
        draw();
      },
    };
    if (Object.hasOwn(actions, e.key)) {
      e.preventDefault();
      actions[e.key]();
    }
    if (e.key === ' ' && e.target.closest('.node')) {
      e.preventDefault();
      e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
  };
  // Displacements are measured from the deterministic Rust layout.
  // Springs spread a pull along the real edges and damp back to rest.
  let grabbed, springFrame, lastStep;
  const offset=nodes.map(()=>({x:0,y:0,vx:0,vy:0}));
  function integrate() {
    let moving=false;
    for (const n of nodes) {
      if (n===grabbed) continue;
      const p=offset[n.index];
      let dx=0,dy=0;
      for (const j of n.neighbors) {
        dx+=offset[j].x-p.x;
        dy+=offset[j].y-p.y;
      }
      const k=.135/Math.max(1,n.neighbors.size);
      p.vx=(p.vx+k*dx-.028*p.x)*.77;
      p.vy=(p.vy+k*dy-.028*p.y)*.77;
    }
    for (const n of nodes) {
      if (n===grabbed) continue;
      const p=offset[n.index];
      p.x+=p.vx; p.y+=p.vy;
      if (Math.abs(p.vx)+Math.abs(p.vy)>.025 || (!grabbed && Math.abs(p.x)+Math.abs(p.y)>.04))
        moving=true;
    }
    if (!moving && !grabbed) for (const p of offset) p.x=p.y=p.vx=p.vy=0;
    return moving;
  }
  function springs(now) {
    springFrame=0;
    // Fixed integration steps keep the spring duration consistent across
    // refresh rates. Cap catch-up work after backgrounding the tab.
    const steps=Math.min(6,Math.max(0,Math.floor((now-lastStep)/12)));
    let moving=true;
    for (let s=0;s<steps && moving;s++) moving=integrate();
    lastStep=steps===6 ? now : lastStep+12*steps;
    draw();
    if (moving) springFrame=requestAnimationFrame(springs);
  }
  function wake() {
    if (!springFrame) {
      lastStep=performance.now()-12;
      springFrame=requestAnimationFrame(springs);
    }
  }
  function releaseNode() {
    if (!grabbed) return;
    grabbed=null;
    if (reduceMotion.matches) for (const p of offset) p.x=p.y=p.vx=p.vy=0;
    wake();
  }
  const pointer = new Map();
  let anchor;
  function gesture() {
    const [a, b] = pointer.values();
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
      : a;
  }
  svg.onpointerdown = (e) => {
    if (e.button !== 0) return;
    if (!pointer.size) dragged = false;
    pointer.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointer.size > 1) {
      dragged=true;
      releaseNode();
    } else {
      const el=e.target.closest('.node');
      grabbed=el ? nodes[Number(el.dataset.point)] : null;
      if (grabbed) {
        const p=offset[grabbed.index];
        p.vx=p.vy=0;
      }
    }
    anchor = gesture();
    // Keep clicks on the original SVG child so document navigation still fires.
    e.target.setPointerCapture(e.pointerId);
  };
  svg.onpointermove = (e) => {
    if (!pointer.has(e.pointerId)) return;
    pointer.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = gesture();
    const dx = now.x - anchor.x,
      dy = now.y - anchor.y;
    if (!dragged && Math.hypot(dx, dy) < 4) return;
    dragged = true;
    svg.classList.add('bm-grabbing');
    if (grabbed) {
      const p=offset[grabbed.index];
      p.x+=dx/zoom; p.y+=dy/zoom;
      anchor=now;
      wake();
      return;
    }
    panX += dx;
    panY += dy;
    if (anchor.d && now.d) {
      const box = svg.getBoundingClientRect();
      zoomTo((zoom * now.d) / anchor.d, now.x - box.left - width / 2, now.y - box.top - height / 2);
    } else scheduleDraw();
    anchor = now;
  };
  svg.onpointerup =
    svg.onpointercancel =
    svg.onlostpointercapture =
      (e) => {
        if (!pointer.delete(e.pointerId)) return;
        releaseNode();
        if (pointer.size) anchor = gesture();
        else {
          if (frame) {
            cancelAnimationFrame(frame);
            frame = 0;
            draw();
          }
          svg.classList.remove('bm-grabbing');
          highlight(-1);
        }
      };
  svg.addEventListener(
    'click',
    (e) => {
      if (dragged && e.detail) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
  const enterNode = (e) => {
    if (pointer.size) return;
    const el = e.target.closest('.node');
    if (!el) return;
    const n = nodes[Number(el.dataset.point)];
    if (
      e.type === 'focusin' &&
      e.target.matches(':focus-visible') &&
      (n.x < 20 || n.x > width - 20 || n.y < 20 || n.y > height - 20)
    ) {
      panX += width / 2 - n.x;
      panY += height / 2 - n.y;
      draw();
    }
    if (focus !== n.index) highlight(n.index);
  };
  const leaveNode = (e) => {
    if (!pointer.size && !e.relatedTarget?.closest?.('.node')) highlight(-1);
  };
  svg.addEventListener('pointerover', enterNode);
  svg.addEventListener('focusin', enterNode);
  svg.addEventListener('pointerout', leaveNode);
  svg.addEventListener('focusout', leaveNode);
  updateFilters();
  measure();
  const observer = new ResizeObserver(() => {
    if (!svg.isConnected) observer.disconnect();
    else measure();
  });
  observer.observe(svg);
  disposeMap = () => {
    observer.disconnect();
    cancelAnimationFrame(springFrame);
    cancelAnimationFrame(frame);
    file.camera = {zoom,panX,panY,directOnly,show,hide:Object.keys(kinds).filter(t=>!enabled.has(t))};
    disposeMap = () => {};
  };
}

// A busy hub can consume the entire neighborhood before the route's last
// hop. Reuse the outermost non-route slots and rebuild only affected edges.
function pinRoute(ids, edges, path) {
  if (path.length > ids.length || !path.length) return;
  const missing = path.filter(id => !ids.includes(id));
  if (!missing.length) return;
  const replaced = new Set();
  let pos = ids.length;
  for (const id of missing) {
    while (path.includes(ids[--pos])) continue;
    replaced.add(pos);
    ids[pos] = id;
  }
  const keep = edges.filter(([a,b]) => !replaced.has(a) && !replaced.has(b));
  edges.length = 0;
  for (const pair of keep) edges.push(pair);
  const index = new Map(ids.map((id,n) => [id,n]));
  for (const a of replaced) {
    const info = rust('inspect',{id:ids[a]});
    const peers = new Set(info.back.map(b => b.id));
    for (const l of info.links) if (l.matches.length === 1) peers.add(l.matches[0]);
    for (const peer of peers) {
      const b = index.get(peer);
      if (b === undefined || a === b || (b < a && replaced.has(b))) continue;
      edges.push([Math.min(a,b),Math.max(a,b)]);
    }
  }
}

// This function also runs in a dedicated, offline worker. Its only inputs are
// numeric indices and coordinates. Note content never crosses the boundary.
function vaultForces() {
  let nodes, links, alpha, held = -1, timer, tick, settings, reduced;
  // Pool the high-water mark of one worker's quadtree. Child slots always
  // visit NW, NE, SW, SE in that order, preserving force summation order.
  const pool=[], order=[], cells=[];
  let used=0, leaves=0, visited=0;
  function cell(x,y,w) {
    const q=pool[used++] ??= {
      x:0,y:0,w:0,mass:0,sx:0,sy:0,id:-1,w2:0,next:0,nw:null,ne:null,sw:null,se:null
    };
    q.x=x;q.y=y;q.w=w;
    q.mass=q.sx=q.sy=0;
    q.nw=q.ne=q.sw=q.se=null;
    return q;
  }
  function place(q, i) {
    const p = nodes[i];
    q.mass++;
    q.sx += p.x;
    q.sy += p.y;
    if (q.mass === 1) { q.id = i; return; }
    if (q.w < 0.001) return;
    if (q.mass === 2) descend(q, q.id);
    descend(q, i);
  }
  function descend(q, i) {
    const p = nodes[i], w=q.w/2;
    const right=p.x>=q.x+w;
    if (p.y>=q.y+w) {
      if (right) place(q.se ??= cell(q.x+w,q.y+w,w),i);
      else place(q.sw ??= cell(q.x,q.y+w,w),i);
    } else {
      if (right) place(q.ne ??= cell(q.x+w,q.y,w),i);
      else place(q.nw ??= cell(q.x,q.y,w),i);
    }
  }

  // Flatten in pre-order once per step and cache the center of mass.
  // The next cell is the first child. q.next skips the entire subtree.
  function visit(q) {
    cells[visited++]=q;
    q.sx/=q.mass;
    q.sy/=q.mass;
    q.w2=q.mass>1 && q.w>=.001 ? q.w*q.w : 0;
    if (q.mass===1) order[leaves++]=nodes[q.id];
    if (q.nw) visit(q.nw);
    if (q.ne) visit(q.ne);
    if (q.sw) visit(q.sw);
    if (q.se) visit(q.se);
    q.next=visited;
  }
  function repel(p,k) {
    let i=0;
    while (i<visited) {
      const q=cells[i];
      const dx=p.x-q.sx,dy=p.y-q.sy,d=dx*dx+dy*dy;
      if (q.w2 > 0.8*d) { i++; continue; }
      const f=k*q.mass/Math.max(16,d);
      i=q.next;
      p.vx+=dx*f;
      p.vy+=dy*f;
    }
  }
  function step() {
    let r=1;
    for (const p of nodes) r=Math.max(r,Math.abs(p.x),Math.abs(p.y));
    used=0;
    const root=cell(-r,-r,r*2);
    for (let i=0;i<nodes.length;i++) place(root,i);
    visited=leaves=0;
    visit(root);
    // Nearby points tend to visit the same cells. Repulsion reads positions
    // and affects only the current point's velocity. Coincident points can
    // share a leaf, in which case the original sequence covers every node.
    const points=leaves===nodes.length ? order : nodes;
    const k=settings.repel*alpha, g=settings.center*alpha;
    for (let i=0;i<nodes.length;i++) {
      const p=points[i];
      repel(p,k);
      p.vx-=p.x*g;
      p.vy-=p.y*g;
    }
    // Solve along each link using predicted positions. Low-degree ends
    // travel further, so moving a hub pulls its leaves along with it.
    for (const l of links) {
      const {a,b,bias,strength}=l;
      const dx=b.x+b.vx-a.x-a.vx, dy=b.y+b.vy-a.y-a.vy;
      const f=(1-settings.length/Math.max(0.01,Math.hypot(dx,dy)))*strength*alpha;
      a.vx+=dx*f*bias;
      a.vy+=dy*f*bias;
      b.vx-=dx*f*(1-bias);
      b.vy-=dy*f*(1-bias);
    }
    for (let i=0;i<nodes.length;i++) {
      const p=nodes[i];
      if (i===held) { p.vx=p.vy=0; continue; }
      p.x+=(p.vx*=.71);
      p.y+=(p.vy*=.71);
    }
    alpha=held>=0 ? Math.max(.19,alpha*.97) : alpha*.976;
    tick++;
  }
  // Warm-up runs in batches. Once visible, pace the solver with the
  // display. A fixed sleep *after* the work costs a full frame at 120 Hz.
  let previous, hidden=false;
  const interval = 1000/120;
  function queue() {
    if (hidden || timer!=null) return;
    if (tick<100 && held<0) {
      timer=setTimeout(run,0);
    } else if (self.requestAnimationFrame) {
      timer=self.requestAnimationFrame(run);
    } else {
      const elapsed=previous===undefined ? 0 : performance.now()-previous;
      timer=setTimeout(()=>run(performance.now()),Math.max(0,interval-elapsed));
    }
  }
  function run(now) {
    timer=null;
    if (hidden) return;
    const start=performance.now();
    if (now===undefined) {
      do { step(); } while (tick<100 && performance.now()-start<14);
    } else {
      // On slower displays take a second substep. Never replay a queue of
      // missed steps after sleep or when returning from a background tab.
      const steps=previous && now-previous>interval*1.65 ? 2 : 1;
      previous=now;
      for (let i=0;i<steps && alpha>.008;i++) step();
    }
    const done=alpha<=.008 && held<0;
    // On large graphs the early physics batches take long enough to leave
    // a blank canvas. Share positions sooner without skipping solver steps.
    const firstVisible = nodes.length >= 2048 ? 20 : 55;
    if (done || held>=0 || (!reduced && tick>=firstVisible)) {
      const xy=new Float32Array(nodes.length*2);
      for (let i=0;i<nodes.length;i++) {
        xy[2*i]=nodes[i].x;
        xy[2*i+1]=nodes[i].y;
      }
      self.postMessage({xy,done,tick},[xy.buffer]);
    }
    if (done) previous=undefined;
    else queue();
  }
  self.onmessage=({data:m})=>{
    if (m.type==='visibility') {
      hidden=m.hidden;
      previous=undefined;
      if (!hidden && alpha>.008) queue();
      return;
    }
    if (m.type==='init') {
      hidden=!!m.hidden;
      const {count,edges,xy}=m;
      settings=m.settings;
      reduced=m.reduced;
      nodes=Array.from({length:count},(_,i)=>{
        const a=i*2.39996323, r=13*Math.sqrt(i+.5);
        return {x:xy?.[2*i]??(-r*Math.cos(a)), y:xy?.[2*i+1]??(-r*Math.sin(a)), vx:0,vy:0,degree:0};
      });
      for (const [i,j] of edges) { nodes[i].degree++;nodes[j].degree++; }
      links=edges.map(([i,j])=>{
        const a=nodes[i],b=nodes[j];
        return {a,b,bias:b.degree/(a.degree+b.degree),strength:.20/Math.min(a.degree,b.degree)};
      });
      tick=xy ? 200 : 0;
      // A restored, already settled layout must still be able to wake on drag.
      alpha=xy ? (m.settled ? 0 : .24) : 1;
      if (!alpha) return;
    } else if (m.type==='hold') {
      held=m.id;
      const p=nodes[held];
      p.x=m.x; p.y=m.y; p.vx=p.vy=0;
      alpha=Math.max(alpha,.23);
    } else if (m.type==='release') {
      held=-1;
      alpha=Math.max(alpha,.24);
    } else if (m.type==='tune') {
      settings=m.settings;
      alpha=.52;
    }
    queue();
  };
}

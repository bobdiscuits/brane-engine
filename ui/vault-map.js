// Full collection graph. Rust resolves the links, Canvas draws the frame,
// and the worker owns the live force simulation.
const vaultMap = (() => {
  let preferred, forceLocal = false, data, cache, version=0;
  const defaults = () => ({tags:true, files:true, orphans:true, repel:20, length:42, center:.054});
  let settings = defaults();
  const fmt = n => n.toLocaleString('en-US');
  function invalidate(load) {
    version++;
    data = cache = null;
    if (load) {
      preferred = undefined;
      settings = defaults();
      document.body.classList.remove('vault-side');
    }
  }
  async function collect(host) {
    if (data) return data;
    const items = files.map((f,id)=>({id, label:name(id), path:f.path, kind:isNote(f)?'note':'file'}));
    const tags = new Map(), edges = [], seen = new Set();
    const generation=version;
    let start=performance.now(), i=0;
    while (i<files.length) {
      // Read only unambiguous destinations and tags, in source order.
      // Rendering Markdown and transferring reverse links is unnecessary.
      const batch=dispatch('mapSlice',{id:i}).items;
      if (!batch.length) throw Error('Incomplete graph index');
      for (const info of batch) {
        for (const j of info.links) {
          if (j===i) continue;
          const key=Math.min(i,j)*files.length+Math.max(i,j);
          if (!seen.has(key)) { seen.add(key); edges.push([i,j]); }
        }
        for (const tag of isNote(files[i]) ? info.tags : []) {
          if (!tags.has(tag)) {
            tags.set(tag,items.length);
            items.push({kind:'tag',label:'#'+tag,path:'#'+tag,tag});
          }
          edges.push([i,tags.get(tag)]);
        }
        i++;
      }
      if (i<files.length && performance.now()-start>7) {
        host.parentElement.querySelector('.vg-status').textContent='Indexing '+fmt(i)+' / '+fmt(files.length);
        await new Promise(requestAnimationFrame);
        if (!host.isConnected) return null;
        if (version!==generation) return collect(host);
        start=performance.now();
      }
    }
    return data={items,edges};
  }
  function model(index) {
    const keep = index.items.map(p => p.kind==='note' || (p.kind==='tag'?settings.tags:settings.files));
    const links = index.edges.filter(([a,b])=>keep[a] && keep[b]);
    if (!settings.orphans) {
      keep.fill(false);
      for (const [a,b] of links) keep[a]=keep[b]=true;
    }
    const ids = new Map(), nodes=[];
    index.items.forEach((p,id)=>{
      if (!keep[id]) return;
      ids.set(id,nodes.length);
      // Keep a single object shape for files and tags in the canvas loops.
      // NaN coordinates cannot be picked before the first paint.
      nodes.push({id:p.id,kind:p.kind,label:p.label,path:p.path,tag:p.tag,
        i:nodes.length,peers:new Set(),size:0,shade:0,x:NaN,y:NaN,r:0,clip:0});
    });
    const edges=links.map(([a,b])=>{
      const i=ids.get(a),j=ids.get(b);
      nodes[i].peers.add(j);
      nodes[j].peers.add(i);
      return [i,j];
    });
    for (const n of nodes) {
      n.size=Math.min(4.5,.8+.235*Math.sqrt(n.peers.size));
      n.shade=n.kind==='tag'?1:n.kind==='file'?2:!n.peers.size?3:0;
    }
    return {nodes,edges};
  }
  function open() {
    const wide = !forceLocal && (preferred ?? files.length>96);
    forceLocal=false;
    const graph=$('#graph');
    graph.innerHTML='<div class="map-bar"><div class="map-scopes" role="group" aria-label="Graph scope">'+
      '<button aria-pressed="'+wide+'" data-scope="vault">Vault</button>'+
      '<button aria-pressed="'+!wide+'" data-scope="local">Local</button></div>'+
      '<small class="vg-status grow">'+(wide ? 'Building graph…' : Math.min(96,files.length)+' of '+fmt(files.length)+' items')+'</small>'+
      (wide ? '<div class="vg-finder"><input type="search" autocomplete="off" placeholder="Find a node" aria-label="Find a node"><div hidden></div></div>'+
      '<button class="vg-settings" title="Graph settings" aria-label="Graph settings" aria-expanded="false"><svg viewBox="0 0 24 24" class="i" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7h6m4 0h8M3 17h10m4 0h4"/><circle cx="11" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/></svg></button>' :
      '<button data-mode="read">Open item</button>')+'</div>'+
      (wide ? vaultMarkup() : braneMap());
    for (const button of $$('#graph [data-scope]')) button.onclick=()=>{
      preferred=button.dataset.scope==='vault';
      if (preferred!==wide) { disposeMap(); open(); list(); }
    };
    if (!wide) return bindMap();
    document.body.classList.add('vault-wide');
    const host=$('#graph .vault-stage');
    let stop = () => {};
    disposeMap=()=>{
      stop();
      document.body.classList.remove('vault-wide');
      disposeMap=()=>{};
    };
    // The stage is unique to this visit, including when scope changes mid-index.
    collect(host).then(index=>{
      if (!index || !host.isConnected) return;
      stop=mount(host,index);
    }).catch(e=>{ if (host.isConnected) toast('Graph error · '+e.message); });
  }
  function vaultMarkup() {
    return '<section class="vault-stage"><canvas tabindex="0" aria-label="Vault network. Drag nodes to move them. Drag background to pan. Use plus or minus to zoom, Home to fit and the node finder to open items."></canvas>'+
      '<div class="vg-tip" hidden></div><div class="vg-foot">'+
      '<span class="vg-help">Drag a node to pull · Drag space to pan · Scroll to zoom</span>'+
      '<div class="vg-zoom"><button title="Zoom out" data-vzoom="out">−</button><button data-vzoom="fit" title="Fit all nodes (Home)">Fit</button><button data-vzoom="in" title="Zoom in">+</button></div></div>'+
      '<div class="vg-panel" hidden><strong>Graph settings</strong>'+
      [['tags','Tags'],['files','Files and media'],['orphans','Unlinked items']].map(([key,label])=>
        '<label>'+label+'<input type="checkbox" name="'+key+'" '+(settings[key]?'checked':'')+'></label>').join('')+
      '<hr>'+[['repel','Repulsion',4,65,1],['length','Link length',8,140,1],['center','Center pull',.01,.12,.002]].map(([key,label,min,max,step])=>
        '<label>'+label+'<input type="range" name="'+key+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+settings[key]+'"></label>').join('')+
      '<button class="vg-reset">Reset graph</button></div></section>';
  }
  function mount(host,index) {
    const canvas=host.querySelector('canvas'),ctx=canvas.getContext('2d');
    const badge=$('#graph .vg-status'), tip=host.querySelector('.vg-tip'), help=host.querySelector('.vg-help');
    const finder=$('#graph .vg-finder input'), results=finder.nextElementSibling;
    const toggler=$('#graph .vg-settings'), panel=host.querySelector('.vg-panel');
    const defaultsHelp=help.textContent;
    const source=URL.createObjectURL(new Blob(['('+vaultForces.toString()+')()'],{type:'text/javascript'}));
    let worker, state, nodes, edges, width, height, pixel, frame, hover, picked, drag, zoom=1;
    let backdrop, lastTip, tipWidth, tipWidths, hitGrid, labelOrder, labelFocus, allLabels;
    let holdSent=false, pendingHold=null;
    const labelsByNode=new WeakMap();
    let base=1, cx=0, cy=0, fit=true, anchor, moved=false;
    const pointers=new Map();
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isDark=()=>document.body.classList.contains('dark');
    function start() {
      backdrop=lastTip=hitGrid=labelOrder=labelFocus=allLabels=null;
      worker?.terminate();
      worker=null;
      holdSent=false;
      pendingHold=null;
      hover=picked=drag=null;
      tip.hidden=results.hidden=true;
      finder.value='';
      pointers.clear();
      state=cache ??= {...model(index),zoom:1,cx:0,cy:0,fit:true};
      ({nodes,edges,cx,cy,zoom,fit}=state);
      const tags=nodes.filter(n=>n.kind==='tag').length;
      badge.textContent=fmt(nodes.length-tags)+' items'+(tags?' + '+tags+' tags':'')+' · '+fmt(edges.length)+' links';
      canvas.dataset.nodes=nodes.length;
      canvas.dataset.edges=edges.length;
      canvas.dataset.settled=String(!!state.settled);
      help.textContent=state.xy ? defaultsHelp : 'Arranging nodes…';
      if (!nodes.length) {
        ctx.clearRect(0,0,width,height);
        help.textContent='No visible items. Change graph settings.';
        return;
      }
      worker=new Worker(source);
      worker.onerror=()=>{help.textContent='Could not start graph physics.';};
      worker.onmessage=({data,currentTarget})=>{
        if (currentTarget!==worker) return;
        state.xy=data.xy;
        state.settled=data.done;
        if (canvas.dataset.settled!==String(data.done)) canvas.dataset.settled=String(data.done);
        if (help.textContent!==defaultsHelp) help.textContent=defaultsHelp;
        if (fit) fitAll();
        schedule();
      };
      worker.postMessage({type:'init',count:nodes.length,edges,settings,xy:state.xy,settled:state.settled,reduced,hidden:document.hidden});
      if (state.xy) { fitAll(); draw(); }
    }
    function fitAll() {
      if (!state?.xy || !width || !height) return;
      let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
      for (let i=0;i<state.xy.length;i+=2) {
        const x=state.xy[i],y=state.xy[i+1];
        left=Math.min(left,x);right=Math.max(right,x);
        top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      base=Math.min(4,Math.max(80,width-72)/Math.max(1,right-left),Math.max(80,height-85)/Math.max(1,bottom-top));
      if (fit) { cx=(left+right)/2;cy=(top+bottom)/2;zoom=1; }
    }
    function resize() {
      width=host.clientWidth; height=host.clientHeight;
      backdrop=lastTip=null;
      tipWidths=new WeakMap();
      pixel=Math.min(2,devicePixelRatio||1);
      canvas.width=Math.round(width*pixel);
      canvas.height=Math.round(height*pixel);
      ctx.setTransform(pixel,0,0,pixel,0,0);
      fitAll();schedule();
    }
    function schedule() {
      if (!frame) frame=requestAnimationFrame(()=>{
        frame=0;
        holdSent=!!pendingHold;
        flushHold();
        draw();
      });
    }
    function drawBase(surface,dark,palette,scale,dim=false) {
      hitGrid=null;
      surface.clearRect(0,0,width,height);
      const sizeScale=Math.min(2.8,Math.pow(zoom,.34));
      const xy=state.xy, midX=width/2, midY=height/2;
      const held=drag?.node;
      let clipped=false;
      for (const n of nodes) {
        n.x=(xy[n.i*2]-cx)*scale+midX;
        n.y=(xy[n.i*2+1]-cy)*scale+midY-8;
        if (held===n) { n.x=drag.x;n.y=drag.y; }
        n.r=n.size*sizeScale;
        // If both endpoints are outside the same side the entire segment
        // is offscreen. Keep crossing segments even if neither dot is visible.
        n.clip=(n.x<-2 ? 1:n.x>width+2 ? 2:0) | (n.y<-2 ? 4:n.y>height+2 ? 8:0);
        if (n.clip) clipped=true;
      }
      surface.beginPath();
      for (let k=0;k<edges.length;k++) {
        const pair=edges[k],a=nodes[pair[0]],b=nodes[pair[1]];
        if (clipped && (a.clip & b.clip)) continue;
        surface.moveTo(a.x,a.y);surface.lineTo(b.x,b.y);
      }
      surface.lineWidth=.65;
      surface.strokeStyle=dark?'#82978d':'#506f62';
      surface.globalAlpha=dim ? .055 : .31;
      surface.stroke();
      surface.globalAlpha=dim ? .26 : 1;
      // Preserve one fill per dot: combining overlapping translucent circles
      // in a single path changes the brightness of dense regions.
      let shade=-1;
      for (const n of nodes) {
        if (n.x<-12||n.x>width+12||n.y<-12||n.y>height+12) continue;
        if (shade!==n.shade) {shade=n.shade;surface.fillStyle=palette[shade];}
        surface.beginPath();surface.arc(n.x,n.y,n.r,0,Math.PI*2);surface.fill();
      }
    }
    function draw() {
      if (!state.xy || !width || !height) return;
      const dark=isDark(), focus=drag?.node||hover||picked, scale=base*zoom;
      const palette=dark ? ['#9ce8bd','#3dd37d','#f4db78','#91bfaa'] : ['#116953','#00883d','#906a00','#506d76'];
      // Keep one Retina backing store. Once settled, hover repaints only
      // the illuminated links, neighbors and labels. A camera move or
      // worker update invalidates the geometry; resize drops the surface.
      if (!state.settled) {
        // A moving graph cannot reuse the last bitmap. Draw directly
        // to avoid a second full-resolution copy every frame.
        drawBase(ctx,dark,palette,scale,!!focus);
      } else {
        if (!backdrop) {
          const buffer=document.createElement('canvas');
          buffer.width=canvas.width;buffer.height=canvas.height;
          const surface=buffer.getContext('2d');
          surface.setTransform(pixel,0,0,pixel,0,0);
          backdrop={buffer,surface};
        }
        if (backdrop.xy!==state.xy || backdrop.scale!==scale ||
            backdrop.cx!==cx || backdrop.cy!==cy || backdrop.dark!==dark) {
          drawBase(backdrop.surface,dark,palette,scale);
          Object.assign(backdrop,{xy:state.xy,scale,cx,cy,dark});
        }
        ctx.clearRect(0,0,width,height);
        ctx.globalAlpha=focus ? .22 : 1;
        ctx.drawImage(backdrop.buffer,0,0,width,height);
      }
      ctx.globalAlpha=1;
      // The priority of a node depends on connectivity, not the camera.
      // Sort all nodes only on the first zoom that reveals their labels.
      if (focus!==labelFocus) {
        labelFocus=focus;
        labelOrder=focus ? Array.from(focus.peers,i=>nodes[i]).sort((a,b)=>b.size-a.size) : null;
      }
      if (!focus && zoom>2.3) allLabels ??= nodes.slice().sort((a,b)=>b.size-a.size);
      const labels=focus ? labelOrder : zoom>2.3 ? allLabels : null;
      if (focus) {
        ctx.beginPath();
        for (const j of focus.peers) {
          if (focus.clip & nodes[j].clip) continue;
          ctx.moveTo(focus.x,focus.y);
          ctx.lineTo(nodes[j].x,nodes[j].y);
        }
        ctx.globalAlpha=.76;
        ctx.strokeStyle=dark?'#8efbc1':'#18805b';ctx.lineWidth=1.1;ctx.stroke();
        ctx.globalAlpha=1;
        let shade=-1;
        const dot=n=>{
          if (shade!==n.shade) {shade=n.shade;ctx.fillStyle=palette[shade];}
          ctx.beginPath();ctx.arc(n.x,n.y,n.r+1,0,Math.PI*2);ctx.fill();
        };
        for (const j of focus.peers) {
          const n=nodes[j];
          if (n.x<-12||n.x>width+12||n.y<-12||n.y>height+12) continue;
          dot(n);
        }
        dot(focus);
      }
      ctx.font='12px system-ui';ctx.textAlign='center';ctx.lineJoin='round';
      ctx.strokeStyle=dark?'#091611':'#f7fbf8';ctx.lineWidth=4;
      ctx.fillStyle=dark?'#d3f9e5':'#18362a';
      const placed=[];
      if (focus) {
        if (lastTip!==focus) {
          lastTip=focus;
          tip.textContent=focus.label+' · '+fmt(focus.peers.size)+' links';
          tip.hidden=false;
          tipWidth=tipWidths.get(focus);
          if (tipWidth===undefined) {
            tipWidth=tip.offsetWidth;
            tipWidths.set(focus,tipWidth);
          }
        }
        const w=tipWidth;
        const left=Math.max(5,Math.min(width-w-5,focus.x-w/2));
        const top=focus.y>50?focus.y-43-focus.r:focus.y+14+focus.r;
        tip.style.transform='translate('+left+'px,'+top+'px)';
        placed.push({x:left+w/2,y:top+17,hw:w/2});
      }
      labelsLoop: for (const n of labels || []) {
        if (placed.length>85) break;
        if (n.x<0 || n.x>width || n.y<(focus?-12:0) || n.y>height) continue;
        if (!labelsByNode.has(n)) {
          const text=n.label.length>30?n.label.slice(0,29)+'…':n.label;
          labelsByNode.set(n,{text,hw:ctx.measureText(text).width/2});
        }
        const {text,hw}=labelsByNode.get(n);
        const x=n.x,y=n.y+n.r+15;
        if (x<hw||x+hw>width||y>height-35) continue;
        for (let i=0;i<placed.length;i++) {
          const p=placed[i];
          if (Math.abs(p.y-y)<17 && Math.abs(p.x-x)<hw+p.hw+7) continue labelsLoop;
        }
        ctx.strokeText(text,x,y);ctx.fillText(text,x,y);
        placed.push({x,y,hw});
      }
      if (!focus && !tip.hidden) {tip.hidden=true;lastTip=null;}
      if (focus) {
        ctx.strokeStyle=dark?'#caffdc':'#067444';ctx.lineWidth=1.6;
        ctx.beginPath();ctx.arc(focus.x,focus.y,focus.r+4,0,Math.PI*2);ctx.stroke();
      }
    }
    function point(e) {
      const box=canvas.getBoundingClientRect();
      return {x:e.clientX-box.left,y:e.clientY-box.top};
    }
    function hit({x,y},touch=false) {
      if (state.settled && nodes.length>=256 && width && height) {
        hitGrid ??= vaultHits(nodes,width,height);
        return hitGrid(x,y,touch);
      }
      let nearest=null,best=Infinity;
      for (const n of nodes) {
        const d=(x-n.x)**2+(y-n.y)**2;
        if (d<best && d<Math.max(touch?11:4,n.r+2)**2) { best=d;nearest=n; }
      }
      return nearest;
    }
    function navigate(n) {
      if (n.kind==='tag') {
        q.value='#'+n.tag;list();searchFocus();
      } else go(n.id);
    }
    function zoomBy(factor,x=width/2,y=height/2-8) {
      const prev=zoom;
      zoom=Math.max(.2,Math.min(32,zoom*factor));
      const delta=(1/prev-1/zoom)/base;
      cx+=(x-width/2)*delta;cy+=(y-height/2+8)*delta;
      hover=null;fit=false;schedule();
    }
    function home() {
      fit=true;
      picked=hover=null;
      fitAll();schedule();
    }
    function gesture() {
      const [a,b]=pointers.values();
      return b ? {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))} : a;
    }
    function flushHold() {
      if (!pendingHold) return;
      worker.postMessage(pendingHold);
      pendingHold=null;
    }
    function release() {
      if (drag && moved) {
        flushHold();
        worker.postMessage({type:'release'});
      }
      holdSent=false;
      drag=null;
    }
    canvas.onpointerdown=e=>{
      if (e.button!==0||!state.xy) return;
      const p=point(e);
      pointers.set(e.pointerId,p);
      canvas.setPointerCapture(e.pointerId);
      anchor=gesture();
      if (pointers.size>1) { release();moved=true;return; }
      picked=null;
      moved=false;
      hover=hit(p,e.pointerType==='touch');
      if (hover) drag={node:hover,x:hover.x,y:hover.y};
      schedule();
    };
    canvas.onpointermove=e=>{
      const p=point(e);
      if (!pointers.has(e.pointerId)) {
        const n=hit(p);
        if (hover!==n) {hover=n;canvas.style.cursor=n?'pointer':'grab';schedule();}
        return;
      }
      pointers.set(e.pointerId,p);
      const g=gesture(),dx=g.x-anchor.x,dy=g.y-anchor.y;
      if (!moved && Math.hypot(dx,dy)<3) return;
      moved=true;fit=false;hover=null;
      canvas.style.cursor='grabbing';
      if (drag) {
        drag.x+=dx; drag.y+=dy;
        const x=cx+(drag.x-width/2)/(base*zoom),y=cy+(drag.y-height/2+8)/(base*zoom);
        state.xy[2*drag.node.i]=x;
        state.xy[2*drag.node.i+1]=y;
        state.settled=false;
        if (canvas.dataset.settled!=='false') canvas.dataset.settled='false';
        // Wake the solver on the first movement. Extra samples in a single
        // frame only replace the pending position. Release flushes it first.
        pendingHold={type:'hold',id:drag.node.i,x,y};
        if (!holdSent) { flushHold();holdSent=true; }
      } else {
        cx-=dx/(base*zoom);cy-=dy/(base*zoom);
        if (g.d && anchor.d) zoomBy(g.d/anchor.d,g.x,g.y);
      }
      anchor=g;schedule();
    };
    canvas.onpointerleave=()=>{if(!pointers.size && hover){hover=null;schedule();}};
    canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size) {anchor=gesture();return;}
      const target=drag?.node;
      release();
      canvas.style.cursor='grab';
      hover=null;schedule();
      if (target && !moved && e.type==='pointerup') navigate(target);
    };
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();
      if (pointers.size) return;
      const p=point(e);
      zoomBy(Math.exp(-e.deltaY*(e.deltaMode?16:1)*(e.ctrlKey ? .009 : .002)),p.x,p.y);
    },{passive:false});
    canvas.onkeydown=e=>{
      const keys={Home:home,'+':()=>zoomBy(1.4),'=':()=>zoomBy(1.4),'-':()=>zoomBy(1/1.4),
        Enter:()=>{if(picked)navigate(picked);},'/':()=>finder.focus()};
      if (Object.hasOwn(keys,e.key)) {e.preventDefault();keys[e.key]();}
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step=40/(base*zoom);
        cx+=step*((e.key==='ArrowRight')-(e.key==='ArrowLeft'));
        cy+=step*((e.key==='ArrowDown')-(e.key==='ArrowUp'));
        fit=false;schedule();
      }
    };
    for (const b of host.querySelectorAll('[data-vzoom]')) b.onclick=()=>{
      if (b.dataset.vzoom==='fit') home();
      else zoomBy(b.dataset.vzoom==='in'?1.5:1/1.5);
    };
    finder.oninput=finder.onfocus=()=>{
      const key=finder.value.trim().toLowerCase();
      results.replaceChildren();
      if (!key) {results.hidden=true;return;}
      // Preserve source order within exact and partial matches. A common
      // substring should not require sorting every matching node.
      const exact=[],partial=[];
      for (const n of nodes) {
        if (!n.path.toLowerCase().includes(key)) continue;
        if (n.label.toLowerCase()===key) {
          exact.push(n);
          if (exact.length===8) break;
        } else if (partial.length<8) partial.push(n);
      }
      const found=exact.concat(partial).slice(0,8);
      for (const n of found) {
        const b=document.createElement('button');
        b.textContent=n.path;
        b.title=n.path;
        b.onclick=()=>{
          if (!state.xy) return;
          results.hidden=true;
          picked=n;fit=false;zoom=Math.max(3,zoom);
          cx=state.xy[n.i*2];cy=state.xy[n.i*2+1];
          canvas.focus();schedule();
        };
        results.append(b);
      }
      if (!found.length) results.textContent='No matching nodes';
      results.hidden=false;
    };
    finder.onkeydown=e=>{
      if (e.key==='Enter') {e.preventDefault();results.querySelector('button')?.click();}
      if (e.key==='Escape') {results.hidden=true;canvas.focus();}
    };
    finder.parentElement.addEventListener('focusout',e=>{
      if (!finder.parentElement.contains(e.relatedTarget)) results.hidden=true;
    });
    toggler.onclick=()=>{
      panel.hidden=!panel.hidden;
      toggler.setAttribute('aria-expanded',String(!panel.hidden));
    };
    panel.oninput=e=>{
      const input=e.target;
      if (input.type==='checkbox') {
        settings[input.name]=input.checked;
        cache=null;start();
      } else {
        settings[input.name]=Number(input.value);
        state.settled=false;
        canvas.dataset.settled='false';
        worker?.postMessage({type:'tune',settings});
      }
    };
    panel.querySelector('.vg-reset').onclick=()=>{
      settings=defaults();
      for (const el of panel.querySelectorAll('input')) {
        if (el.type==='checkbox') el.checked=settings[el.name];
        else el.value=settings[el.name];
      }
      cache=null;start();
    };
    const observer=new ResizeObserver(resize);
    observer.observe(host);
    const themes=new MutationObserver(()=>{lastTip=null;tipWidths=new WeakMap();schedule();});
    themes.observe(document.body,{attributes:true,attributeFilter:['data-theme']});
    function visibility() {
      if (document.hidden) {
        release();
        pointers.clear();
        hover=null;
        canvas.style.cursor='grab';
      } else schedule();
      worker?.postMessage({type:'visibility',hidden:document.hidden});
    }
    document.addEventListener('visibilitychange',visibility);
    resize();start();
    return ()=>{
      Object.assign(state,{cx,cy,fit,zoom});
      document.removeEventListener('visibilitychange',visibility);
      observer.disconnect();themes.disconnect();
      cancelAnimationFrame(frame);worker?.terminate();
      URL.revokeObjectURL(source);
    };
  }
  return {open,invalidate,localOnce:()=>{forceLocal=true;}};
})();

// Only built on the first pointer query against a settled screen layout.
// One 32px bucket exceeds both the largest hit radius (4.5*2.8+2)
// and touch slop. Keep one bucket of padding around the viewport.
function vaultHits(nodes,width,height) {
  const columns=Math.ceil(width/32)+2, rows=Math.ceil(height/32)+2;
  const heads=new Int32Array(columns*rows), next=new Int32Array(nodes.length);
  for (let i=0;i<nodes.length;i++) {
    const n=nodes[i];
    const col=Math.floor(n.x/32)+1, row=Math.floor(n.y/32)+1;
    if (!(col>=0 && col<columns && row>=0 && row<rows)) continue;
    const key=row*columns+col;
    next[i]=heads[key];
    heads[key]=i+1;
  }
  return (x,y,touch)=>{
    const col=Math.floor(x/32)+1,row=Math.floor(y/32)+1;
    let nearest=null,best=Infinity;
    for (let j=Math.max(0,row-1);j<=Math.min(rows-1,row+1);j++) {
      for (let i=Math.max(0,col-1);i<=Math.min(columns-1,col+1);i++) {
        for (let k=heads[j*columns+i];k;k=next[k-1]) {
          const n=nodes[k-1], d=(x-n.x)**2+(y-n.y)**2;
          if (d<Math.max(touch?11:4,n.r+2)**2 && (d<best || (d===best && n.i<nearest.i))) {
            nearest=n;
            best=d;
          }
        }
      }
    }
    return nearest;
  };
}

// Bundled first-party views are ordinary trusted application code. The only
// user-installable format is a validated, non-executable exact tag query.
function activateMarketplace() {
  const pane = createPaneHost({close, open(id) { close(); go(id); },
    saveView(title,tags) { viewForm(title,tags); }});
  let storage;
  try { storage=window.localStorage; } catch {}
  const store=createExtensionStore(storage,'brane.extensions.v1:'+location.pathname);
  const defs = [
    {id:'tags', name:'Tag explorer', category:'Organize', glyph:'tag',
      intro:'Combine exact tags and save the notes they have in common as a reusable view.',
      reads:'Note titles, paths and tags', mount:mountTags},
    {id:'caseboard', name:'Caseboard', category:'Investigate', glyph:'board',
      intro:'Group cases by status and follow links to tickets. Try an isolated sample board.',
      reads:'Note text, paths, tags and resolved links', mount:mountCaseboard},
    {id:'inspector', name:'Link inspector', category:'Maintain', glyph:'network',
      intro:'Find missing targets, ambiguous links and isolated notes. Jump to the source.',
      reads:'Note text, paths, tags and link targets', mount:mountInspector},
    {id:'listening', name:'Listening room', category:'Music', glyph:'sound',
      intro:'Browse recordings by artist, album or track and open them in the player.',
      reads:'Track names, paths and embedded credits', mount:mountListening}
  ];
  const icons={
    market:'M3 3h7v7H3zM14 4h7v6h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    board:'M3 4h18v16H3zM9 4v16M15 4v16M6 8v3M12 8v6M18 8v2',
    tag:'M3 4v8l9 9 9-9-9-9H4zM8 7a1 1 0 1 1-1 1',
    network:'M5 13a3 3 0 1 0 0 6 3 3 0 1 0 0-6M12 2a3 3 0 1 0 0 6 3 3 0 1 0 0-6M19 13a3 3 0 1 0 0 6 3 3 0 1 0 0-6M7 13l3-5M14 8l3 5M8 16h8',
    sound:'M3 10v4M7 6v12M11 3v18M15 9v6M19 6v12M23 11v2',
    check:'M4 13l5 5L20 6', sliders:'M4 7h5m5 0h6M4 17h9m5 0h2M9 5h5v4H9zM13 15h5v4h-5z',
    saved:'M6 3h12v18l-6-5-6 5z', dots:'M5 11v2m7-2v2m7-2v2', local:'M4 3h16v13H4zM8 21h8M12 16v5'
  };
  const glyph=k=>icons[k]?`<svg class="i" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[k]}"/></svg>`:icon(k);
  const state=store.state, profile=()=>state().profiles.find(p=>p.id===state().active);
  const catalog=()=>defs.concat(state().views.map(v=>({...v,category:'Saved view',glyph:'saved',
    intro:'Match all · '+v.tags.map(t=>'#'+t).join(' + '), reads:'Note titles, paths and tags',
    mount:(root,api)=>mountSavedView(root,api,v)})));
  const byId=id=>catalog().find(v=>v.id===id);
  const enabled=id=>profile().enabled.includes(id);
  const present=id=>state().installed.includes(id);
  const result=(id,text)=>`<button type="button" data-mx="${id}">${text}</button>`;
  const small=(id,label,image)=>`<button type="button" data-mx="${id}" aria-label="${esc(label)}" title="${esc(label)}">${glyph(image)}</button>`;
  const dock=document.createElement('div');
  dock.id='appDock';
  let market, tab='browse', query='', session=0, pendingReturn;
  function refreshDock() {
    // Changing a profile or enabling an app replaces the original trigger.
    const restore = pendingReturn && dock.contains(pendingReturn);
    const p=profile(), apps=p.enabled.slice(0,3).map(byId);
    dock.innerHTML=`<button id="openMarket" title="Marketplace · ${esc(p.name)}">${glyph('market')}Marketplace</button>`+
      apps.map(d=>`<button data-quick="${d.id}" aria-label="${esc(d.name)}" title="${esc(d.name)}">${glyph(d.glyph)}</button>`).join('');
    if (restore) {
      const quick = pendingReturn.dataset.quick;
      pendingReturn = Array.from(dock.children).find(button => button.dataset.quick === quick)
        || dock.firstElementChild;
    }
  }
  function dispose() {
    session++;
    pane.stop();
    market?.remove();
    market=null;
  }
  function close() {
    if (!market) return;
    const target=pendingReturn;
    dialog.close();
    dispose();
    if (target?.isConnected && target!==document.body) {
      target.focus({preventScroll:true});
      // A resize can hide the dock while an app is open.
      if (dock.contains(target) && document.activeElement!==target)
        $('#showLeft').focus({preventScroll:true});
    }
  }
  function enter() {
    if (busy) return toast('Wait for the current operation to finish.');
    if (market) close();
    pendingReturn=document.activeElement;
    query=''; tab='browse';
    modal('Marketplace','<div id="market"></div>');
    market=$('#market');
    market.addEventListener('click',click);
    market.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault(); close();
      }
      if ((e.ctrlKey||e.metaKey) && ['s','p'].includes(e.key.toLowerCase())) e.preventDefault();
    });
    return true;
  }
  function frame(title,body,back=true,kind='') {
    session++;
    pane.stop();
    $('#dialogTitle').textContent=title;
    dialog.setAttribute('aria-labelledby','dialogTitle');
    market.className=kind;
    market.innerHTML=`<div class="mx-head">${back?small('back','Back to Marketplace','left'):glyph('market')}
      <strong class="crop">${esc(title)}</strong><span class="grow"></span>
      <small class="mx-offline">${glyph('local')} On this device</small>
      <button id="marketClose" data-mx="close" aria-label="Close marketplace" title="Close (Esc)">${glyph('x')}</button></div>
      <div class="mx-message" role="alert" hidden></div>${body}`;
    market.querySelector('button').focus({preventScroll:true});
  }
  const info=text=>{
    if (!market) return;
    const region=market.querySelector('.mx-message');
    region.hidden=false;
    region.textContent=text;
  };
  function launch(id) {
    if (!enabled(id)) return browse();
    const app=byId(id);
    frame(app.name,'<div id="appPane"></div>',true,'mx-app');
    pane.start(app,$('#appPane'));
  }
  function statusAction(d) {
    const id=d.id;
    if (enabled(id)) return `<button data-launch="${id}" class="primary" aria-label="Open ${esc(d.name)}">Open ${glyph('right')}</button>`;
    return `<button data-mx="activate" data-app="${id}" aria-label="${present(id)?'Enable':'Install'} ${esc(d.name)}">${glyph(present(id)?'plus':'download')}${present(id)?'Enable':'Install'}</button>`;
  }
  function art(d) {
    // Local vector covers, decorative only, no remote assets or note data.
    let shapes='';
    if (d.id==='caseboard') {
      for(let x=0;x<3;x++) for(let y=0;y<[2,3,1][x];y++)
        shapes+=`<g transform="translate(${116+x*42} ${8+y*21})"><rect width="36" height="17" rx="4" opacity="${.45+.14*(x+y)}"/><rect x="5" y="5" width="16" height="2" rx="1" fill="var(--mx-base)"/></g>`;
    } else if (d.id==='inspector') {
      const points=[[115,56],[150,15],[193,44],[238,23],[225,70],[176,65],[125,26]];
      shapes='<path fill="none" stroke="currentColor" d="M115 56L150 15L193 44L238 23L225 70L176 65L115 56L125 26L193 44L225 70M125 26L150 15L176 65L193 44"/>'+
        points.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="${i===2?8:4}" stroke="var(--mx-base)" stroke-width="1.5"/>`).join('')+
        '<circle cx="193" cy="44" r="16" fill="none" stroke="currentColor"/>';
    } else if (d.id==='listening') {
      for(let i=0;i<47;i++) {
        const h=6+Math.abs(Math.sin(i*.28)*Math.cos(i*.77))*58;
        shapes+=`<rect x="${65+i*5}" y="${40-h/2}" width="2.9" height="${h}" rx="1.5" opacity="${.4+h/105}"/>`;
      }
    } else {
      shapes=Array.from({length:8},(_,i)=>`<ellipse cx="${143+i*10}" cy="40" rx="39" ry="22" transform="rotate(-28 ${143+i*10} 40)" fill="none" stroke="currentColor" opacity="${.3+.09*i}" stroke-width="1.6"/>`).join('')+
        '<circle cx="196" cy="23" r="5"/>';
    }
    return `<div aria-hidden="true" class="mx-cover mx-${d.glyph}"><svg viewBox="0 0 360 80" fill="currentColor">${shapes}</svg></div>`;
  }
  function card(d) {
    return `<section class="mx-card" data-card="${d.id}">
      <button class="mx-summary" data-mx="details" data-app="${d.id}" aria-label="Details for ${esc(d.name)}">${art(d)}
      <span class="mx-name">${esc(d.name)}</span>
      <span class="mx-desc">${esc(d.intro)}</span></button>
      <div class="mx-controls"><button data-mx="details" data-app="${d.id}">Details</button>
      <span class="grow"></span>${enabled(d.id)?`<button data-mx="disable" data-app="${d.id}" aria-label="Disable ${esc(d.name)}" title="Disable in this profile">${glyph('check')} On</button>`:''}
      ${statusAction(d)}</div></section>`;
  }
  function results() {
    const list=catalog().filter(d=>tab==='browse'||(tab==='installed'?present(d.id):tab==='enabled'?enabled(d.id):d.tags))
      .filter(d=>[d.name,d.intro,d.category].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
    $('#marketCards').innerHTML=list.map(card).join('') ||
      `<div class="mx-none"><strong>${query?'No results':'Nothing here yet'}</strong>
      <p>${query?'Try another name or category.':tab==='saved'?'Choose tags in Tag explorer, or import a view from a JSON file.':'Enable an app in this profile to see it here.'}</p>
      ${result('clear',query?'Clear search':'Browse apps')}</div>`;
    $('#marketCount').textContent=list.length+' result'+(list.length===1?'':'s');
  }
  function browse(spot) {
    const data=state(), p=profile();
    const parts=[['browse','Browse','market'],['enabled','Enabled','check'],['installed','Installed','box'],['saved','Saved views','saved']];
    frame('Marketplace',`<div class="mx-layout">
      <div class="mx-side">
        <div class="mx-profile"><label for="marketProfile">Profile</label>
        <div><select id="marketProfile">${data.profiles.map(x=>`<option value="${x.id}" ${p.id===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select>
        ${small('profiles','Manage profiles','sliders')}</div></div>
        <div class="mx-tabs">${parts.map(([value,label,image])=>`<button data-tab="${value}" aria-pressed="${value===tab}">${glyph(image)}${label}</button>`).join('')}</div>
        <div class="mx-extras">${result('new',glyph('plus')+' New view')}${result('import',glyph('download')+' Import view')}</div>
        <div class="grow"></div><div class="mx-private">${glyph('local')}<b>Local catalog</b>
        <p>Profiles and filters stay in this browser. Switching apps leaves your files alone.</p></div>
      </div>
      <div class="mx-main">
        <div class="mx-filter"><label>${glyph('search')}<input id="marketSearch" type="search" autocomplete="off" placeholder="Find an app or view" aria-label="Search marketplace" value="${esc(query)}"></label>
        <small id="marketCount" aria-live="polite"></small></div>
        <div class="mx-now"><b>${esc(p.name)}</b> · ${p.enabled.length} enabled <span>Enable apps separately for each profile.</span></div>
        <div id="marketCards"></div>
      </div></div>`,false);
    if (!data.persistent) info('Session only. Browser storage is unavailable or settings changed elsewhere. Reload before making lasting changes.');
    $('#marketSearch').oninput=e=>{ query=e.target.value; results(); };
    $('#marketProfile').onchange=e=>{store.select(e.target.value); refreshDock(); browse('#marketProfile');};
    results();
    (spot && market.querySelector(spot) || $('#marketProfile')).focus();
  }
  function details(id) {
    const d=byId(id);
    frame(d.name,`<div class="mx-sheet"><div class="mx-box">${art(d)}
      <h2>${esc(d.name)}</h2><p>${esc(d.intro)}</p>
      <dl><dt>Provided by</dt><dd>${d.tags?'Local JSON · exact tag filter':'Brane · built-in'}</dd>
      <dt>Reads</dt><dd>${esc(d.reads)}</dd><dt>Actions</dt><dd>Open a matching item${id==='tags'?' and save a tag filter':''}</dd>
      <dt>Enabled in</dt><dd>${esc(state().profiles.filter(p=>p.enabled.includes(id)).map(p=>p.name).join(', ')||'No profiles')}</dd></dl>
      <p>${d.tags?'Filters run on the current vault. They contain no scripts.':'This is trusted code bundled with Brane. Access describes what the view uses. It is not a sandbox.'}</p>
      <div class="mx-actions">${statusAction(d)}
      ${enabled(id)?result('turnoff','Disable here'):''}
      ${d.tags?result('export','Export JSON'):''}
      ${present(id)?result('remove','Uninstall'):''}</div></div></div>`);
    market.dataset.selected=id;
  }
  function sheet(title,body) {
    frame(title,`<div class="mx-sheet"><div class="mx-box"><h2>${esc(title)}</h2>${body}</div></div>`);
  }
  function profiles() {
    const p=profile(), all=state().profiles;
    sheet('Manage profiles',`<p>Profiles change your app shortcuts and enabled views. They share the same vault and saved filters.</p>
      <form id="mxProfileForm"><label>Active profile<input name="label" maxlength="64" required value="${esc(p.name)}"></label>
      <div class="mx-actions"><button type="submit">Rename</button>
      ${all.length>1?result('drop','Delete profile'):''}</div></form>
      <form id="mxCloneForm"><label>New profile<input name="label" maxlength="64" required placeholder="Profile name"></label>
      <p>Starts with the same apps as ${esc(p.name)}.</p><button type="submit" class="primary">Create profile</button></form>`);
    for (const [selector,fn] of [['#mxProfileForm',name=>store.rename(p.id,name)],['#mxCloneForm',store.create]]) {
      $(selector).onsubmit=e=>{
        e.preventDefault();
        change(()=>fn(new FormData(e.target).get('label')));
      };
    }
  }
  function viewForm(name='',tags=[]) {
    sheet('Save a view',`<p>Find notes that have every selected tag. The filter is available across profiles and runs on the vault you open.</p>
      <form id="mxViewForm"><label>View name<input id="viewName" required maxlength="64" value="${esc(name.slice(0,64))}"></label>
      <label>Exact tags<input id="viewTags" required placeholder="case, state/open" value="${esc(tags.join(', '))}"></label>
      <p>Separate tags with commas or spaces. Up to 32 tags.</p>
      <button class="primary" type="submit">Save and enable</button></form>`);
    $('#mxViewForm').onsubmit=e=>{
      e.preventDefault();
      const tags=$('#viewTags').value.trim().split(/[,\s]+/u).filter(Boolean).map(t=>t.replace(/^#/,''));
      addView(JSON.stringify({format:'brane.view.v1',name:$('#viewName').value,tags}));
    };
    $('#viewName').focus();
  }
  function addView(raw) {
    try {
      const id=store.importView(raw);
      tab='saved'; query=''; refreshDock(); browse(`[data-launch="${id}"]`);
    } catch (err) { info(err.message); }
  }
  function importer() {
    sheet('Import a view',`<p>Choose a local Brane tag filter (.json, up to 16 KiB). No JavaScript or external links run. Review it before installing.</p>
      <input type="file" accept=".json,application/json" id="mxImport" aria-label="Choose a JSON filter">
      <div id="mxPreview"></div>`);
    $('#mxImport').onchange=async e=>{
      const file=e.target.files[0];
      const preview=$('#mxPreview');
      preview.replaceChildren();
      market.querySelector('.mx-message').hidden=true;
      const serial=++session;
      if (!file) return;
      try {
        if (file.size>16384) throw Error('Choose a JSON view up to 16 KiB.');
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
        if (serial!==session || !preview.isConnected) return;
        const sandbox=createExtensionStore(null);
        sandbox.importView(raw);
        const v=sandbox.state().views[0];
        preview.innerHTML=`<h3>${esc(v.name)}</h3><p>Match all · ${esc(v.tags.map(t=>'#'+t).join(' + '))}</p>
          <button class="primary" id="mxConfirmImport">Install and enable</button>`;
        $('#mxConfirmImport').onclick=()=>addView(raw);
      } catch (err) { if (serial===session && preview.isConnected) info(err.message); }
    };
  }
  function change(fn,spot) {
    try { fn(); refreshDock(); browse(spot); } catch (err) { info(err.message); }
  }
  function click(e) {
    e.stopPropagation();
    const b=e.target.closest('button');
    if (!b || !market?.contains(b)) return;
    const {mx,app,launch:run,tab:section}=b.dataset;
    const id=market.dataset.selected;
    if (run) { launch(run); return; }
    if (section) { tab=section;query='';browse(`[data-tab="${section}"]`);return; }
    switch (mx) {
      case 'close': return close();
      case 'back': return browse();
      case 'clear': if(!query) tab='browse'; query=''; return browse('#marketSearch');
      case 'details': return details(app);
      case 'profiles': return profiles();
      case 'activate': return change(()=>store.install(app), `[data-launch="${app}"]`);
      case 'turnoff': case 'disable': return change(()=>store.enable(app||id,false),`[data-app="${app||id}"][data-mx="activate"]`);
      case 'new': return viewForm();
      case 'import': return importer();
      case 'export': {
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([store.exportView(id)],{type:'application/json'}));
        a.download='Brane-'+id+'.json'; a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        return;
      }
      case 'remove': {
        const d=byId(id);
        sheet('Uninstall '+d.name+'?',`<p>Remove from every profile. ${d.tags?'The saved filter will be deleted. Export it first if you want a copy.':'You can reinstall it from Browse.'} Notebook files stay unchanged.</p><div class="mx-actions">${result('cancel','Cancel')}${result('confirm','Uninstall everywhere')}</div>`);
        return;
      }
      case 'confirm': return change(()=>store.remove(id));
      case 'cancel': return details(id);
      case 'drop': {
        const p=profile();
        sheet('Delete '+p.name+'?',`<p>Only this arrangement of apps will be deleted. Notes and installed views stay available.</p><div class="mx-actions">${result('profiles','Cancel')}${result('confirmDrop','Delete profile')}</div>`);
        return;
      }
      case 'confirmDrop': return change(()=>store.drop(profile().id));
    }
  }
  function show(id) {
    if (enter()) id && enabled(id) ? launch(id) : browse();
  }
  dock.onclick=e=>{
    const b=e.target.closest('button');
    if (b) show(b.dataset.quick);
  };
  dialog.addEventListener('close',()=>{ if (!dialog.open && market) dispose(); });
  refreshDock();
  $('#left .addrow').after(dock);
  extensions=Object.freeze({
    invalidate:close,
    commands:()=>[['box','Marketplace',()=>show()],...profile().enabled.map(id=>['expand','Open '+byId(id).name,()=>show(id)])]
  });
  if (location.hash==='#marketplace' || (!location.hash && document.body.dataset.start==='marketplace')) show();
}
startup.then(()=>{
  if (files.length && location.hash!=='#core') activateMarketplace();
}).catch(()=>console.warn('Marketplace unavailable. The core workspace remains usable.'));

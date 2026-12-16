// Test whether a connection survives the removal of one intermediate item.
// Only a traversal parameter changes. No link is written or hidden in the vault.
const routeTest = (() => {
  let without = null;
  function clear() { without = null; }
  function params() { return {end, avoid: without}; }
  function exclusion() {
    return without === null ? '' : 'Route excludes ' + literalTag(files[without].path) + '. No vault links changed.';
  }
  function badge() {
    return without === null ? '' : '<span class="rt-badge crop" title="'+esc(files[without].path)+'">Without '+
      esc(name(without))+'</span>';
  }
  function invite() {
    if (kind !== 'sample' || !isNote(files[current]) || !details.links.some(l =>
      l.matches.length === 1 && files[l.matches[0]].kind === 'track')) return;
    // Show this shortcut only if an actual cross-media path exists in the
    // current (possibly edited) sample. Prefer the default Trace endpoint.
    const targets = new Set([end, ...files.slice(0,32).map((_,i)=>i)]);
    for (const id of targets) {
      if (!files[id] || current === id || !isNote(files[id])) continue;
      const path = rust('trace', {end:id});
      if (!path?.some(h=>!h.line) || path.length > 7) continue;
      const el = document.createElement('button');
      el.className = 'rt-invite';
      el.dataset.trail = id;
      el.title = 'See the sources connecting these notes';
      el.innerHTML = icon('trace')+'<span class="crop">Trace to '+esc(name(id))+'</span>'+icon('right');
      $('#tags').append(el);
      break;
    }
  }
  function choose(id) {
    without = id;
    trace();
    $('#trace').scrollTop = 0;
    const button = without === null ? $('#rt-try') : $('#rt-reset');
    button?.focus({preventScroll:true});
  }
  function summary(path) {
    if (!path?.length) return 'No remaining route';
    const middle = path.slice(0,-1).map(h => h.to);
    const credit = middle.find(id=>['album','artist'].includes(files[id].kind) &&
      path.some(h=>h.to===id && !h.line) && path.some(h=>h.from===id && !h.line));
    const n = path.filter(h=>!h.line).length;
    if (credit != null)
      return 'Shared '+kindLabel(files[credit]).toLowerCase()+' · '+name(credit);
    return n ? n+' metadata '+(n===1?'link':'links')+' · '+(path.length-n)+' note links' :
      path.length===1?'Direct connection':'Connected through '+(middle.length===1?name(middle[0]):middle.length+' items');
  }
  function panel() {
    if (without !== null) {
      return '<div class="rt-box rt-alt"><div class="rt-caption" role="status">'+icon('trace')+
        '<div><strong>'+esc(summary(route))+'</strong><small>Excluding '+esc(mediaLabel(without))+
        ' from this route only.</small></div></div><button id="rt-reset">Restore original</button></div>';
    }
    if (!route || route.length<2) return '';
    const middle = route.slice(0,-1).map(h=>h.to);
    const center = middle[Math.floor(middle.length/2)];
    const options = middle.map(i=>'<option value="'+i+'"'+(i===center?' selected':'')+'>'+
      esc(mediaLabel(i))+'</option>').join('');
    return '<section class="rt-box" aria-label="Test the connection">'+
      '<div class="rt-caption">'+icon('trace')+'<div><strong>'+esc(summary(route))+
      '</strong><small>Does the connection survive without one item?</small></div></div>'+
      '<div class="rt-choice"><select id="rt-item" aria-label="Exclude from this route">'+options+
      '</select><button id="rt-try">Try without</button></div></section>';
  }
  function bind() {
    const test = $('#rt-try'), reset = $('#rt-reset');
    if (test) test.onclick=()=>choose(Number($('#rt-item').value));
    if (reset) reset.onclick=()=>choose(null);
  }
  return {clear,params,exclusion,badge,invite,panel,bind};
})();

// Keep the native selector keyboard-accessible even for a large collection.
// Always include the current destination. A path search reaches every item.
function routeDestinations() {
  const select = $('#to');
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'field rt-search';
  input.setAttribute('aria-label','Filter destinations by name or path');
  input.placeholder = 'Filter destinations by name or path…';
  const status = document.createElement('small');
  status.className = 'rt-range';
  status.role = 'status';
  select.before(input);
  select.after(status);
  function filter() {
    const q = input.value.toLowerCase().trim();
    const option = i => new Option(mediaLabel(i), String(i));
    const rows = [option(end)];
    let count = 0;
    for (let i=0; i<files.length; i++) {
      if (i===current || i===end || (q && !files[i].path.toLowerCase().includes(q) &&
          !mediaLabel(i).toLowerCase().includes(q))) continue;
      if (rows.length<=100) rows.push(option(i));
      count++;
    }
    select.replaceChildren(...rows);
    select.value = String(end);
    status.textContent = count > 100 ? 'First 100 of '+count+' alternatives. Filter to narrow the list.' :
      count ? count+' other destination'+(count===1?'':'s') : 'No other matching destination.';
  }
  input.oninput = filter;
  input.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (select.options.length===1) return;
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change'));
  };
  filter();
}

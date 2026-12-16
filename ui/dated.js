// SPDX-License-Identifier: MPL-2.0
// A separate question inside Trace. Never export an ordinary trail as dated evidence.
const datedView = (() => {
  let active = false, known = null;
  const reset = () => { active = false; known = null; };
  const available = () => current !== end && isNote(files[current]) && isNote(files[end]) &&
    [current,end].some(i=>/^@incident\s/m.test(files[i].text));
  const verdicts = {
    connected:'Shared evidence at the incident dates',
    different:'Different evidence at the incident dates',
    unknown:'Insufficient dated evidence',
    conflict:'Conflicting observations',
    excluded:'A required item was excluded',
    incomplete:'Search incomplete · evidence limit reached',
    invalid:'Choose two different reports'
  };
  function controls() {
    if (!available()) return '';
    return '<div class="dt-switch" role="group" aria-label="Trace scope">'+
      '<button id="dt-all" aria-pressed="'+!active+'">All links</button>'+
      '<button id="dt-dated" aria-pressed="'+active+'">Dated evidence</button></div>';
  }
  function cite(row,label) {
    const late = row.known > row.through;
    return '<div class="dt-citation"><div class="dt-date">'+label+' · day '+row.from+
      (row.through===row.from?'':'–'+row.through)+'</div><strong>'+esc(name(row.source))+
      ' → '+esc(row.target.replace(/\.md$/i,''))+'</strong><div class="'+(late?'dt-late':'')+'">'+
      (row.corrects?'Correction received':'Known')+' on day '+row.known+
      (row.corrects?' · replaces day '+row.corrects:'')+'</div><code>'+esc(row.quote)+'</code>'+
      '<button data-source="'+row.source+'" data-line="'+row.line+'">'+esc(row.path)+' · line '+row.line+' ↗</button></div>';
  }
  function side(s) {
    const reasons = [];
    if (s.later) reasons.push(s.later+' after cutoff');
    if (s.outside) reasons.push(s.outside+' outside the incident date');
    if (s.superseded) reasons.push(s.superseded+' superseded');
    if (s.ordinary) reasons.push(s.ordinary+(s.ordinary===1?' ordinary link':' ordinary links')+' outside this test');
    return '<article><div class="dt-report">'+esc(s.report)+'</div>'+
      (s.incident?cite(s.incident,'Incident'):'')+
      (s.observation?cite(s.observation,'Valid'):'')+
      (s.status!=='observed'?'<p>'+esc(s.reason||verdicts[s.status]||'Unknown')+'</p>':'')+
      (s.conflicts?'<p>Showing '+s.conflicts.length+' of '+s.count+' incompatible statements.</p>'+
        s.conflicts.map(c=>cite(c,'Disputed')).join(''):'')+
      (reasons.length?'<small>'+reasons.join(' · ')+'</small>':'')+'</article>';
  }
  function panel() {
    const result = rust('dated',{...routeTest.params(),known});
    const sides = result.sides||[];
    const summary = result.status==='connected' ? 'Both reports point to '+sides[0].observation.target.replace(/\.md$/i,'')+
      '. A shared reference alone cannot establish a cause.' :
      result.status==='incomplete'?'No conclusion. The query stopped before checking all the evidence.':
      'Only the reported asset and observations covering its incident day qualify. A later replacement cannot stand in for it.';
    const excluded=routeTest.params().avoid;
    return '<section class="dt-review" data-verdict="'+result.status+'">'+
      '<form id="dt-form"><label>Known by day <input id="dt-day" required type="number" min="1" max="4294967295" step="1" placeholder="All" value="'+(known??'')+'"></label>'+
      '<button type="submit">Apply</button><button type="button" id="dt-latest" aria-pressed="'+(known===null)+'">All arrivals</button></form>'+
      '<div class="dt-result" role="status"><span class="dt-date">'+(known===null?'Retrospective · all arrivals':'As known on day '+known)+'</span>'+
      '<h2>'+verdicts[result.status]+'</h2><p>'+esc(summary)+'</p>'+
      (excluded!==null?'<small>Still excluding '+esc(name(excluded))+' · <button id="dt-restore">Restore</button></small>':'')+'</div>'+
      '<div class="dt-sides">'+sides.map(side).join('')+'</div>'+
      '<details><summary>How are dates checked?</summary><p>This view uses explicit statements in the open snapshot. Each report identifies one asset. Its observations describe an inclusive day range and the day the information arrived. An arrival cutoff filters these statements, without reconstructing deleted notes or old revisions.</p>'+
      '<code>@incident day=28 known=28 [[Inventory/Unit K6]]</code><code>@fact from=23 through=28 known=31 [[Families/Orbit]]</code>'+
      '<p>Use one shared day numbering system and full note paths. Ordinary links, including replacements mentioned in prose, stay available in All links.</p></details></section>';
  }
  function bind() {
    if (!$('#dt-dated')) return;
    function switchTo(on,focus) {
      active=on;
      const top=focus==='#dt-dated'?0:$('#trace').scrollTop;
      trace();
      $('#trace').scrollTop=top;
      $(focus)?.focus({preventScroll:true});
    }
    $('#dt-dated').onclick=()=>switchTo(true,'#dt-dated');
    $('#dt-all').onclick=()=>switchTo(false,'#dt-all');
    if (!active) return;
    $('#dt-form').onsubmit=e=>{
      e.preventDefault();
      known=$('#dt-day').valueAsNumber;
      switchTo(true,'#dt-day');
    };
    $('#dt-latest').onclick=()=>{known=null;switchTo(true,'#dt-latest');};
    if ($('#dt-restore')) $('#dt-restore').onclick=()=>{routeTest.clear();switchTo(true,'#dt-dated');};
  }
  return {reset,controls,panel,bind,active:()=>active&&available()};
})();

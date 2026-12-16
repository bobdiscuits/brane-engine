'use strict';
// Synthetic transport dispatches. The corpus seed is independent of trial order.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const number = (i,n=2) => String(i).padStart(n,'0');
const work = i => 'Logs/Sector-'+number(i%12)+'/Work-'+number(i,4)+'.md';
const hub = i => 'Hubs/Axis-'+number(i)+'.md';
const route = i => 'Routes/Route-'+number(i)+'.md';
const journal = i => 'Journals/Dispatch-'+number(i)+'.md';
const name = path => path.split('/').pop().replace(/\.md$/,'');
const link = path => '[['+path.slice(0,-3)+']]';
const targets = [
  {type:'short',path:work(0),marker:'resultcable'},
  {type:'hub',path:hub(0),marker:'resultwheel'},
  {type:'long',path:journal(0),marker:'resultvalve'}
];
let random = 0x16214803;
function pick(n) {
  random=(Math.imul(random,1664525)+1013904223)>>>0;
  return (random>>>4)%n;
}
const choose = items => items[pick(items.length)];
const places = ['Sable', 'Merrow', 'Briar Hill', 'Rio Claro', 'Kestrel', 'Yarrow', 'Bell Sound', 'Oxbow', 'Sundial', 'Fen'];
const vehicles = ['shuttle','tram','overnight express','motor coach','inspection trolley','local train'];
const verbs = ['was held at','departed','called at','bypassed','reached','turned back from'];
const values = ['normal','delayed','assisted','diverted','early','on hold'];
const words = ['West', 'South', 'Upper', 'Outer', 'North', 'Lower', 'Inner', 'East'];
const clock = () => number(pick(24))+':'+number(pick(60));
function line() {
  return clock()+' · '+choose(words)+' '+choose(vehicles)+' '+number(pick(980),3)+' '+
    choose(verbs)+' '+choose(places)+', gate '+(1+pick(14))+'. '+choose(values)+' / '+pick(200)+' aboard.';
}
const docs=[];
function add(path,parts) {
  const t=targets.find(x=>x.path===path);
  if(t) parts.push('Checkpoint '+t.marker+'0');
  docs.push({path,text:parts.filter(Boolean).join('\n\n')+'\n'});
}
const phrases=['violet trestle','trestle violet','violet and cedar trestle'];
for(let i=0;i<1200;i++){
  const count=i===0?2:1+pick(i%17===0?85:i%5===0?20:6);
  const links=[link(route(i%48)),link(hub(!(i%4)?0:1+i%23))];
  if(i>0 && i%3===0)links.push(link(work(pick(i))));
  add(work(i),[
    '# Shift '+number(i,4)+' · '+choose(places),
    '#traffic/'+choose(['local','regional','express'])+' '+links.join(' · '),
    phrases[i], i%7===0?'queuecoil':null,
    i%41===0?'Attach the résumé.':null, i%97===0?'東京':null,
    ...Array.from({length:count},line)
  ]);
}
for(let i=0;i<48;i++){
  const rows=Array.from({length:3+pick(19)},(_,j)=>'| '+clock()+' | '+choose(places)+' | '+link(work(i+48*j))+' |');
  add(route(i),['# Route '+number(i),link(hub(i%24)),'| Time | Station | Log |\n|---|---|---|\n'+rows.join('\n')]);
}
for(let i=0;i<24;i++) {
  add(hub(i),['# Line control '+number(i),i===0?'hubseal':null,
    link(route(i))+' · '+link(route(i+24)),line(),line()]);
}
for(let i=0;i<8;i++){
  const pages=Array.from({length:64+pick(6)},(_,j)=>
    '## Block '+number(j)+' · '+link(route(pick(48)))+'\n\n'+
    Array.from({length:20+pick(8)},line).join('\n'));
  add(journal(i),['# Dispatch register '+number(i),...pages,'End of register · foliowake']);
}
assert.equal(docs.length,1280);
assert.equal(new Set(docs.map(x=>name(x.path))).size,docs.length);
const sizes=docs.map(x=>Buffer.byteLength(x.text)).sort((a,b)=>a-b);
const total=sizes.reduce((a,b)=>a+b,0);
assert(total<40*1024*1024 && sizes.at(-1)<4*1024*1024);
const inlinks=new Map(), outlinks=new Map();
for(const {path,text} of docs){
  assert(/^[a-zA-Z0-9/-]+\.md$/.test(path));
  const refs=[...text.matchAll(/\[\[([^\]]+)\]\]/g)].map(m=>m[1]+'.md');
  for(const ref of refs)inlinks.set(ref,(inlinks.get(ref)||0)+1);
  outlinks.set(path,refs.length);
}
const lookup=new Map(docs.map(d=>[d.path,d.text]));
assert([...inlinks.keys()].every(p=>lookup.has(p)));
for(const t of targets){
  t.bytes=Buffer.byteLength(lookup.get(t.path));
  t.incoming=inlinks.get(t.path)||0;
  t.outgoing=outlinks.get(t.path);
  assert(lookup.get(t.path).endsWith(t.marker+'0\n'));
  assert.equal(docs.filter(d=>d.text.includes(t.marker)).length,1);
}
assert(targets[0].bytes<1024 && targets[0].outgoing+targets[0].incoming<=128);
assert(targets[1].incoming>128 && targets[1].bytes<1024);
assert(targets[2].bytes>65536 && targets[2].outgoing+targets[2].incoming<=128);
function topic(q,n){
  const path=q.startsWith('path:');
  const term=path?q.slice(5):q;
  const names=[];
  for(const doc of docs){
    const count=(path?doc.path:doc.text).split(term).length-1;
    assert(count===0||count===1,'Repeated term '+q);
    if(count)names.push(name(doc.path));
  }
  assert.equal(names.length,n,q);
  return {q,names,count:n};
}
const warmup=topic('path:Logs/',1200);
const topics=[
  topic('queuecoil',172),topic('résumé',30),topic('東京',13),
  topic('path:Routes/',48),topic('foliowake',8),topic('hubseal',1),topic('missingharborqzx',0)
];
const details={files:docs.length,bytes:total,medianBytes:(sizes[639]+sizes[640])/2,
  p95Bytes:sizes[Math.ceil(sizes.length*0.95)-1],maxBytes:sizes.at(-1),targets,
  corpus:sha(JSON.stringify(docs))};
const alphabet='0123456789abcdefghijklmnopqrstuvwxyz';
const revision=(t,r)=>lookup.get(t.path).slice(0,-2)+alphabet[r]+'\n';
module.exports={docs,lookup,details,topics,targets,revision,alphabet,warmup,name,sha};
if(require.main===module)process.stdout.write(JSON.stringify(process.argv[2]==='--json'?docs:details)+'\n');

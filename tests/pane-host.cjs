// node tests/pane-host.cjs — deterministic host contract checks, no browser or vault.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'ui', 'extension-host.js'), 'utf8');

function element() {
  return {
    isConnected:true, children:[], attributes:{},
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(key,value) { this.attributes[key] = value; },
  };
}
function fixture() {
  const root = element(), calls = [], timers = [], reads = [];
  const env = {
    files:[
      {path:'A.md', text:'A private line', handle:'must stay private'},
      {path:'Image.jpg', kind:'attachment', blob:'image bytes'},
      {path:'Tune.mp3', kind:'track', blob:'audio bytes',
        meta:{artist:'Composer',album:'Night',genre:'Piano',year:'2026',comment:'private'}},
      {path:'Band.md', kind:'note', text:'A credit'},
      {path:'@Albums/Night', kind:'album'},
    ],
    flush() {}, name:id => env.files[id].path.split('.')[0],
    isNote:f => !f.kind || f.kind==='note',
    dialog:{open:true}, document:{createElement:element},
    performance:{now:()=>0}, setTimeout:fn=>timers.push(fn),
    dispatch(op,{id}) {
      reads.push([op,id]);
      if (op==='caseSlice') return {items:env.files.slice(id,id+256).map((_,i)=>({
        heading:i===0?'A report':null,tags:['queue'],links:[3,1,3]
      }))};
      return {tags:['queue'], links:[
        {line:1, target:'Band', matches:[3]}, {line:2, target:'Band', matches:[3]},
        {line:3, target:'Image.jpg', matches:[1]}, {line:4, target:'Missing', matches:[]},
        {line:5, target:'Same', matches:[0,3], quote:'ignored'},
      ]};
    },
  };
  const create = vm.runInNewContext(source+'\ncreatePaneHost',env,{codeGeneration:{strings:false,wasm:false}});
  const host = create({
    open:id=>calls.push(['open',id]), close:()=>calls.push(['close']),
    saveView:(name,tags)=>calls.push(['save',name,tags]),
  });
  async function mount(id) {
    let api;
    await host.start({id,mount:(_,cap)=>{api=cap;}},root);
    assert(api && Object.isFrozen(api), id+' did not receive a frozen API');
    function frozenTree(value) {
      if (value === null || typeof value !== 'object') return;
      assert(Object.isFrozen(value), id+' supplied mutable data');
      for (const child of Object.values(value)) frozenTree(child);
    }
    frozenTree(api.notes ? api.notes() : api.tracks());
    return api;
  }
  return {env, host, root, calls, timers, reads, mount};
}
const keys = value=>Object.keys(value).sort();
const plain = value=>JSON.parse(JSON.stringify(value));
const common = ['close','onDispose','open'];

async function capabilities() {
  const {mount,calls,reads} = fixture();
  const music = await mount('listening');
  assert.deepEqual(keys(music), [...common, 'tracks'].sort());
  assert.deepEqual(plain(music.tracks()), [
    {id:2,path:'Tune.mp3',title:'Tune',artist:'Composer',album:'Night',genre:'Piano',year:'2026'},
  ]);
  assert(Object.isFrozen(music.tracks()) && Object.isFrozen(music.tracks()[0]));
  assert.deepEqual(reads,[]);
  for (const id of [0,1,3,4,'2',NaN,-1,2.1,500,2]) music.open(id);
  assert.deepEqual(calls,[['open',2]]);
  const tags = await mount('tags');
  assert.deepEqual(keys(tags), [...common, 'notes','saveView'].sort());
  assert.deepEqual(reads,[['inspect',0],['inspect',3]]);
  assert.deepEqual(plain(tags.notes()), [
    {id:0,path:'A.md',title:'A',tags:['queue']},
    {id:3,path:'Band.md',title:'Band',tags:['queue']},
  ]);
  assert.throws(()=>{tags.notes()[0].tags[0]='replacement';});
  for (const id of [1,2,4,-2,0.1,'0',undefined,999,3]) tags.open(id);
  tags.saveView('Cases',['queue']);
  assert.deepEqual(calls,[['open',2],['open',3],['save','Cases',['queue']]]);
  const saved = await mount('view-123');
  assert.deepEqual(keys(saved), [...common, 'notes'].sort());
  assert.deepEqual(keys(saved.notes()[0]), ['id','path','tags','title']);
  const board = await mount('caseboard');
  assert.deepEqual(keys(board), [...common,'notes'].sort());
  assert.deepEqual(keys(board.notes()[0]),['id','links','path','tags','text','title']);
  assert.deepEqual(plain(board.notes()[0].links),[3,1]);
  assert.equal(board.notes()[0].title,'A report');
  assert.deepEqual(reads.filter(([op])=>op==='caseSlice'),[['caseSlice',0]]);
  const inspector = await mount('inspector'), rows = inspector.notes();
  assert.deepEqual(keys(inspector), [...common,'notes'].sort());
  assert.deepEqual(plain(rows[0]), {
    id:0,path:'A.md',title:'A',tags:['queue'],text:'A private line',links:[3,1],
    issues:[{line:4,target:'Missing',matches:[]},{line:5,target:'Same',matches:[0,3]}],
  });
  for (const item of [rows,rows[0],rows[0].links,rows[0].tags,rows[0].issues,
    rows[0].issues[1],rows[0].issues[1].matches]) assert(Object.isFrozen(item));
  console.log('PASS minimal frozen APIs, note and audio boundaries, unique resolved links, ambiguous and missing references');
}

async function lifecycle() {
  const {host,mount,root,calls,env}=fixture(), cleaned=[];
  let failed;
  await host.start({id:'tags', mount(container,api) {
    failed=api;
    container.replaceChildren('partial view');
    api.onDispose(()=>cleaned.push('first'));
    api.onDispose(()=>{cleaned.push('second'); throw Error('cleanup failed');});
    api.onDispose(()=>{cleaned.push('third'); api.open(0);});
    throw Error('unpublished error with private details');
  }},root);
  assert.deepEqual(cleaned,['third','second','first']);
  assert.equal(root.children.length,1);
  assert.equal(root.children[0].attributes.role,'alert');
  assert.doesNotMatch(root.children[0].textContent,/private details/);
  const tags=await mount('tags');
  failed.close();
  failed.open(0);
  failed.saveView('Lost',['tag']);
  tags.onDispose(()=>cleaned.push('stopped'));
  host.stop();
  host.stop();
  tags.onDispose(()=>cleaned.push('late'));
  tags.saveView('Stopped',['tag']);
  tags.open(0);
  tags.close();
  assert.deepEqual(cleaned,['third','second','first','stopped']);
  assert.deepEqual(root.children,[]);
  const stale=await mount('tags');
  env.files=[{path:'Another vault.md',text:'Same numeric ID'}];
  stale.open(0);
  stale.close();
  stale.saveView('Stale',['tag']);
  const fresh=await mount('tags');
  stale.open(0);
  env.dialog.open=false;
  fresh.open(0);
  fresh.close();
  env.dialog.open=true;
  root.isConnected=false;
  fresh.open(0);
  assert.deepEqual(calls,[]);
  root.isConnected=true;
  fresh.open(0);
  assert.deepEqual(calls,[['open',0]]);
  console.log('PASS partial mount failure, throwing cleanup, stale handlers, reused ID, detached and closed views');
}

async function cancellation() {
  const {host,root,timers,reads,env,mount}=fixture();
  env.files=Array.from({length:6100},(_,i)=>({path:'N'+i+'.md',text:'Example'}));
  let now=0, mounted=false;
  env.performance.now=()=>now+=10;
  const pending=host.start({id:'inspector',mount(){mounted=true;}},root);
  assert.equal(timers.length,1,'large scan should yield');
  const scanned=reads.length;
  assert(scanned>0 && scanned<env.files.length);
  assert.equal(root.children[0].attributes.role,'status');
  await mount('listening');
  root.replaceChildren('new pane');
  timers.shift()();
  await pending;
  assert.equal(mounted,false);
  assert.equal(reads.length,scanned);
  assert.deepEqual(root.children,['new pane']);

  // An async mount can complete after its pane has already been replaced.
  let finish, disposed=0;
  const late=host.start({id:'listening',mount:()=>new Promise(resolve=>{finish=resolve;})},root);
  await mount('listening');
  root.replaceChildren('next pane');
  finish(()=>{disposed++; throw Error('late disposer failed');});
  await late;
  assert.deepEqual(root.children,['next pane']);
  host.stop();
  assert.equal(disposed,1);
  assert.deepEqual(root.children,[]);
  console.log('PASS canceled large-vault scan, asynchronous teardown and late disposer');
}

(async()=>{await capabilities(); await lifecycle(); await cancellation();})()
  .catch(e=>{console.error(e);process.exitCode=1;});

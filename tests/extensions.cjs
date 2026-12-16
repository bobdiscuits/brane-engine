// node tests/extensions.cjs runs without a browser, disk vault, packages or network.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'ui', 'extensions.js'), 'utf8');
const create = vm.runInNewContext(source + '\ncreateExtensionStore', {}, {
  codeGeneration: {strings:false, wasm:false},
});
const storage = (values = new Map()) => ({
  getItem: key => values.get(key) ?? null,
  setItem: (key, raw) => values.set(key, raw),
});
const copy = s => JSON.parse(JSON.stringify(s));
const read = s => copy(s.state());
const active = s => s.state().profiles.find(p => p.id === s.state().active);
const format = 'brane.view.v1';
const rawView = (name, tags = ['state/open', 'component/Queue']) => JSON.stringify({format, name, tags});
const builtins = ['caseboard','inspector','tags','listening'];
const config = storage(), store = create(config,'workspace');
const first = store.state();
assert.deepEqual(read(store), {
  active:'personal', persistent:true, installed:builtins, views:[],
  profiles:[
    {id:'personal',name:'Personal',enabled:['tags']},
    {id:'research',name:'Research',enabled:['tags','inspector']},
    {id:'studio',name:'Studio',enabled:['listening']},
    {id:'cases',name:'Cases',enabled:['tags','caseboard']},
  ],
});
assert.throws(() => { first.active = 'cases'; });
assert.throws(() => first.profiles[0].enabled.push('caseboard'));
assert.throws(() => { first.installed[1] = 'unregistered'; });
assert.equal(config.getItem('workspace'), null);

const newId = store.create('  Style  study  ');
assert.equal(active(store).name, 'Style study');
assert.equal(active(store).id, newId);
store.enable('tags', false);
store.enable('listening', true);
store.rename(newId, 'Composer');
store.select('personal');
assert.deepEqual(copy(active(store).enabled), ['tags']);
store.select(newId);
assert.deepEqual(copy(active(store)), {id:newId,name:'Composer',enabled:['listening']});
store.drop(newId);
assert.equal(store.state().active, 'personal');
assert.equal(first.profiles.length, 4);
assert.throws(() => store.select(newId));
assert.throws(() => store.rename('personal','Research'));
assert.throws(() => store.create('PERSONAL'));
assert.throws(() => store.enable('tags','false'));
assert.throws(() => store.install('https://invalid'));
assert.throws(() => store.remove('constructor'));
assert.throws(() => store.exportView('caseboard'));
assert.deepEqual(read(create(config,'workspace')), read(store));
store.drop('studio');
store.drop('research');
store.drop('cases');
assert.throws(() => store.drop('personal'), /at least one/);
assert.equal(store.state().profiles.length, 1);
assert.equal(read(create(config,'other')).profiles.length, 4);
console.log('PASS default profiles, frozen state, cloning, renaming, deletion, storage-key isolation');

// Three possibilities per bundled extension (removed, disabled, enabled).
let combinations = 0;
for (const {id} of first.profiles) {
  for (let mask = 0; mask < 3 ** builtins.length; mask++) {
    const db = storage(), s = create(db);
    s.select(id);
    const expected = new Set(), enabled = new Set();
    for (const [i, addon] of builtins.entries()) {
      const state = Math.floor(mask / 3 ** i) % 3;
      s.remove(addon);
      if (!state) {
        assert.throws(() => s.enable(addon,true));
        continue;
      }
      expected.add(addon);
      s.install(addon);
      s.install(addon);
      if (state === 1) s.enable(addon,false);
      else enabled.add(addon);
    }
    const saved = read(create(db));
    assert.deepEqual(saved,read(s));
    assert.deepEqual(saved.installed,[...expected]);
    for (const p of saved.profiles) assert.deepEqual(p.enabled, p.id === id ? [...enabled] : []);
    combinations++;
  }
}
console.log('PASS', combinations, 'profile and install-state combinations after reload');

const db = storage(), views = create(db,'profiles');
const id = views.importView(rawView('  Café 北  '));
const last = views.state();
assert(active(views).enabled.includes(id));
assert.throws(() => { last.views[0].tags[0] = '*'; });
const exported = views.exportView(id);
assert.deepEqual(JSON.parse(exported), {format, name:'Café 北', tags:['state/open', 'component/queue']});
assert.deepEqual(read(create(db,'profiles')), read(views));
assert(!JSON.parse(db.getItem('profiles')).persistent);
const bad = [
  '', null, 4, {}, 'null', 'false', '{}', '[]', 'bad', '{', '[]'.padEnd(16385),
  JSON.stringify({format:'brane.view.v2',name:'Incomplete',tags:['one']}),
  JSON.stringify({format,name:'Incomplete'}), JSON.stringify({format,tags:['one']}),
  '{"format":"brane.view.v1","name":"Duplicate","na\\u006de":"Final","tags":["a"]}',
  '{"format":"brane.view.v1","name":"View","tags":["a"],"__proto__":{}}',
  JSON.stringify({format,name:'Script',tags:['one'],script:'doSomething()'}),
  ...['',' ', 'x'.repeat(65), 'Caseboard','Link inspector','tag explorer','TaGs','Listening room',
    'CAFE\u0301 北', 'ＣＡＳＥＢＯＡＲＤ','../Private','bad\\file','<img>', 'x\ny','hidden\u200b',
    'rtl\u202e','\ud800','aux','__proto__','constructor', 'javascript:test', 1, null, {}]
      .map(name => rawView(name)),
  ...[[], {}, 'open', null, [false], [null], [{}], [1], ['x','X'], ['#open'], ['bad//empty'],
    ['../folder'], ['*'], ['one?'], ['a.b'], ['test '], ['a|b'], ['x'.repeat(97)], ['foo/'],
    Array.from({length:33}, (_,i)=>'t'+i)].map(tags => rawView('Filter',tags)),
  rawView('Large').padStart(16385), rawView('Large','é'.repeat(9000)),
];
for (const raw of bad) {
  const before = db.getItem('profiles');
  assert.throws(() => views.importView(raw));
  assert.strictEqual(views.state(),last);
  assert.equal(db.getItem('profiles'),before);
}
views.create('Filtered');
views.remove(id);
assert(!views.state().profiles.some(p => p.enabled.includes(id)));
assert.throws(() => views.exportView(id));
assert.throws(() => views.install(id));
const nextId = views.importView(exported);
assert.notEqual(id,nextId);
assert.equal(views.exportView(nextId),exported);
assert.deepEqual(read(create(db,'profiles')), read(views));
console.log('PASS inert JSON round trip, uninstall, fresh IDs and',bad.length,'rejected inputs without writes');

const denied = () => {throw Error('Storage denied');};
for (const blocked of [null, {getItem:denied,setItem:denied}, {getItem:()=>null,setItem:denied}]) {
  const s = create(blocked);
  s.select('cases');
  s.importView(rawView('Local only'));
  assert.equal(s.state().persistent,false);
  assert.equal(active(s).name,'Cases');
  assert.equal(s.state().views.length,1);
}
const stale = create(db,'profiles');
views.rename('cases','Work');
stale.select('studio');
assert.equal(stale.state().persistent,false);
assert.equal(stale.state().active,'studio');
assert.deepEqual(read(create(db,'profiles')),read(views));
const valid = db.getItem('profiles');
const broken = ['wrong', 'null', '[]', '{}', 'x'.repeat(1024*1024+1)];
for (const corrupt of [
  d=>d.version++, d=>d.next=1, d=>d.active='missing', d=>d.custom = true,
  d=>d.profiles=[], d=>d.profiles[1].id=d.profiles[0].id,
  d=>d.profiles[0].enabled.push('missing'), d=>d.profiles[0].name='\u202e',
  d=>d.installed=['listening'], d=>d.installed.push('tags'),
  d=>d.views[0].script='test', d=>d.views[0].tags=['*'], d=>d.views[0].id='tags',
]) {
  const settings = JSON.parse(valid);
  corrupt(settings);
  broken.push(JSON.stringify(settings));
}
for (const raw of broken) {
  const fixture = storage(new Map([['x',raw]]));
  const s = create(fixture,'x');
  assert.deepEqual(read(s),{...copy(first),persistent:false});
  s.create('Memory');
  assert.equal(fixture.getItem('x'),raw);
}
console.log('PASS session fallback, stale tab,',broken.length,'unsupported or damaged settings preserved');

const fullDB = storage(), full = create(fullDB);
for (let i=4; i<32; i++) full.create('Group '+i);
assert.throws(() => full.create('Overflow'));
const tags = Array.from({length:32},(_, i)=>String(i).padStart(96,'漢'));
for (let i=0; i<128; i++) full.importView(rawView('Report '+i,tags));
assert.throws(() => full.importView(rawView('Overflow')));
assert.deepEqual(read(create(fullDB)),read(full));
console.log('PASS profile, view and Unicode tag limits');

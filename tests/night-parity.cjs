// node tests/night-parity.cjs candidate.html [reference.html]
// Also accepts compiled .wasm files. Only run with trusted local builds.
// The reference is a fresh instance that rebuilds from the intended files
// after each edit. Pass an older build to catch shared parser regressions.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');

function engine(path) {
  const file = fs.readFileSync(path);
  const wasm = file.readUInt32LE(0) === 0x6d736100 ? file :
    Buffer.from(file.toString().match(/(?:atob|decodeBytes)\('(AGFzbQ[A-Za-z0-9+/=]+)'/)[1], 'base64');
  const api = new WebAssembly.Instance(new WebAssembly.Module(wasm), {}).exports;
  const call = (op, args) => {
    const input = Buffer.from(JSON.stringify({op, ...args}));
    const ptr = api.prepare(input.length);
    new Uint8Array(api.memory.buffer, ptr, input.length).set(input);
    const out = api.dispatch();
    const result = JSON.parse(Buffer.from(api.memory.buffer, out, api.length()).toString());
    if (result?.error) throw new Error(op + ': ' + result.error);
    return result;
  };
  call.hash = crypto.createHash('sha256').update(wasm).digest('hex');
  return call;
}
const candidate = process.argv[2] || 'Brane.html';
const current = engine(candidate);
const fresh = engine(process.argv[3] || candidate);
const stats = {candidate: current.hash, reference: fresh.hash, edits: 0, slices: 0, rows: 0};

function checkSlice(id, total) {
  const expected = [];
  for (let index = id; index < Math.min(id + 256, total); ++index) {
    const {tags, links} = fresh('inspect', {id: index});
    expected.push({tags, links: links.filter(l => l.matches.length === 1).map(l => l.matches[0])});
  }
  // Strict object equality also catches accidentally exposing a note body
  // or metadata via the lightweight graph path.
  assert.deepEqual(current('mapSlice', {id}), {items: expected}, 'mapSlice ' + id);
  stats.slices++;
  stats.rows += expected.length;
}

function compare(op, params) {
  const value = fresh(op, params);
  assert.deepEqual(current(op, params), value, op + ' ' + JSON.stringify(params));
  return value;
}

function run(files, assets, edits) {
  const count = files.length + compare('load', {files, assets}).length;
  for (const id of new Set([0, 1, 255, 256, 257, 511, 512, count, count + 1, 0xffffffff])) {
    checkSlice(id, count);
  }
  for (let id = 0; id < count; id += 256) checkSlice(id, count);
  for (const [id, text] of edits) {
    const file = {path: files[id].path, text};
    assert.equal(current('put', {id, file}), true);
    files[id] = file;
    fresh('load', {files, assets});
    stats.edits++;
    for (let start = 0; start < count; start += 256) checkSlice(start, count);
    for (const other of new Set([0, id, count - 1, 255, 256, 512])) {
      if (other < count) compare('inspect', {id: other});
    }
    for (const query of ['#phase', 'path:hub', 'Ω', 'revised', '#track', 'cue']) {
      compare('search', {query});
    }
    compare('trace', {id: count - 1, end: id});
    compare('outline', {id: 0, end: id});
    compare('local', {id});
    if (count < 32) {
      compare('graph', {id});
      compare('related', {id});
    }
  }
}

const note = (path, text = '') => ({path, text});
run([], [], []);
run([
  note('Lore/N.md', '[local](Music/S.wav) [[Music/S.wav]] [[Echo]] [[Ω]]'),
  note('Other/Echo.md'), note('Next/Echo.md'), note('cue.wav.md'),
  note('Last.md', '[[Ω]] [[cue.wav]] [[cue.wav.md]] [[Music/S.wav]]'),
], [
  {path: 'Music/S.wav', kind: 'track', meta: {album: 'Tape', artist: 'A'}},
  {path: 'Lore/Music/S.wav', kind: 'track', meta: {album: 'Tape', artist: 'A'}},
  {path: 'cue.wav', kind: 'track', meta: {album: 'Tape', artist: 'B'}},
], [
  [0, '[[Music/S.wav]] [local](Music/S.wav) [[Echo]] [[Ω]]'],
  [2, '---\naliases: [Ω]\ntags: [blue, Green, 蓝]\n---\n[[N]]'],
  [0, '\uFEFF\nrevised [[Ω]] ![[cue.wav#t=8]] #phase/one'],
  [1, '---\naliases: [Ω]\n---\nnow ambiguous'],
  [2, '---\naliases: [ν]\n---\nno longer ambiguous'],
  [3, '[[#self]] [[N]] [[N]]'],
]);
for (const size of [255, 256, 257, 511, 512, 513, 1025]) {
  const docs = Array.from({length: size}, (_, i) =>
    note('Leaf/' + i + '.md', '#phase/open [[Hub]] [[Hub]] [[missing]]'));
  const fan = docs.slice(1).map(f => '[[' + f.path + ']]').join('\n');
  docs[0] = note('Hub.md', fan + '\n[[Hub]] [[Leaf/1]] [[Leaf/1]]');
  run(docs, [], [
    [size - 1, '\nrevised [[Hub]] #phase/closed'],
    [Math.floor(size / 2), '#phase/retired'],
    [0, 'revised #phase/open\n' + fan],
  ]);
}
console.log(JSON.stringify(stats));

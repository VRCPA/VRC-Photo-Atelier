const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const port = new EventEmitter(), active = [], output = [];
port.postMessage = message => output.push(message);
const context = { require: () => ({ readEntry: (_root, entry) => new Promise(resolve => active.push({ rel: entry.rel, resolve })) }),
  process: { parentPort: port }, performance, setTimeout, clearTimeout, Map, Set };
vm.runInNewContext(fs.readFileSync('electron/indexer/indexer-process.cjs', 'utf8'), context);
const send = data => port.emit('message', { data });
const flush = () => new Promise(resolve => setImmediate(resolve));
async function run() {
  const entries = ['a','b','c','d','old','prefetch','import','visible-b','visible-a','new'].map(rel => ({ rel }));
  send({ type: 'start', scanId: 'test', root: '/fixture', entries });
  assert.deepEqual(active.map(task => task.rel), ['a','b','c','d']);
  send({ type: 'visible', scanId: 'test', generation: 2, visible: ['visible-a','visible-b'], prefetch: ['prefetch'] });
  send({ type: 'visible', scanId: 'test', generation: 1, visible: ['old'], prefetch: [] });
  send({ type: 'enqueue', scanId: 'test', rels: ['import'], priority: 'visible' });
  for (const task of active.splice(0)) task.resolve({ rel: task.rel, status: 'ready' });
  await flush();
  assert.deepEqual(active.map(task => task.rel), ['visible-a','visible-b','import','prefetch']);
  for (const task of active.splice(0)) task.resolve({ rel: task.rel, status: 'ready' });
  await flush(); assert.deepEqual(active.map(task => task.rel), ['old','new']);
  send({ type: 'cancel', scanId: 'test' });
  const before = output.length;
  for (const task of active.splice(0)) task.resolve({ rel: task.rel, status: 'ready' });
  await flush(); assert.equal(output.length, before);
  console.log(JSON.stringify({ ok: true, checks: ['Visible order', 'Imported visible before prefetch', 'Background discovery order', 'Old generation ignored', 'Cancelled in-flight results dropped'] }));
}
run().catch(error => { console.error(error); process.exitCode = 1; });

/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The routing source against a mocked fetch: no request leaves this process.
import assert from 'node:assert/strict';
import { routingSource } from '../web/sources/routing.ts';

const matrix = {
  inputs: [{ n: 1, flow: 'wbs-flow-a', label: 'A' }],
  outputs: [{ n: 1, name: 'MTX 1' }],
  xp: [[{ on: false, db: 0, ms: 0 }]]
};
const router = { outputs: [{ out: 1, label: 'ROUTER OUT 1', kind: 'out', n: 1, inputs: [] }, { out: 13, label: 'INS CH 1', kind: 'ins_ch', n: 1, inputs: [] }] };

const posts = [];
let flying = 0;
let most = 0;
let broken = false;
globalThis.fetch = async (address, options = {}) => {
  most = Math.max(most, ++flying);
  await new Promise((resolve) => setTimeout(resolve, 2));
  flying--;
  if (broken) throw new Error('no Tap');
  const isMatrix = address === 'http://mock/api/matrix';
  if (options.method === 'POST') {
    const body = JSON.parse(options.body);
    posts.push(body);
    if (body.xp) {
      const { 'xp': place, ...fields } = body;
      Object.assign(matrix['xp'][place[0] - 1][place[1] - 1], fields);
    }
    if (body.out) router.outputs[0].inputs = body.inputs;
  }
  return { ok: true, json: async () => structuredClone(isMatrix ? matrix : router) };
};
const later = () => new Promise((resolve) => setTimeout(resolve, 40));

const changes = [];
const source = routingSource('http://mock', 5);
source.start((change) => changes.push(change));
await later();
assert.equal(source.online, true);
assert.equal(changes.length, 0, 'the first look is silent');
assert.equal(source.present().length, 6);

// A change made elsewhere is reported once, with what it was.
router.outputs[0].inputs = ['wbs-flow-a', 'wbs-flow-b'];
matrix['xp'][0][0].db = -6;
await later();
assert.deepEqual(changes.map((change) => [change.address.id, change.address.control, change.was, change.value]).sort(),
  [['MTX01', 'input01.level', 0, -6], ['RTR01', 'source', '', 'wbs-flow-a + wbs-flow-b']]);

// Our own presses are posted as a press would post them, and not reported.
changes.length = 0;
const to = (id, control) => ({ device: 'routing', id, control });
assert.deepEqual(await Promise.all([
  source.apply(to('MTX01', 'input01.on'), true),
  source.apply(to('MTX01', 'input01.delay'), 10),
  source.apply(to('RTR01', 'source'), ''),
  source.apply(to('INS001', 'source'), 'wbs-flow-a')
]), [true, true, true, true]);
await later();
assert.deepEqual(posts, [{ xp: [1, 1], on: true }, { xp: [1, 1], ms: 10 }, { out: 1, inputs: [] }, { ins_ch: 1, inputs: ['wbs-flow-a'] }]);
assert.equal(changes.filter((change) => change.address.id !== 'INS001').length, 0);
assert.equal(await source.apply(to('MTR1', 'source'), 'wbs-flow-a'), false);
assert.equal(await source.apply(to('MTX01', 'input01.on'), 'yes'), false);
assert.equal(most, 1, 'one request in flight');

// After the Tap was away, the first answer is silent again.
changes.length = 0;
broken = true;
await later();
assert.equal(source.online, false);
matrix['xp'][0][0].db = -20;
broken = false;
await later();
assert.equal(changes.length, 0);
source.stop();
console.log('routing source: all checks passed');

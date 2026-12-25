/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The statebase source against a mocked Audio Tap: no request leaves this process.
import assert from 'node:assert/strict';
import { statebaseSource } from '../web/sources/statebase.ts';

const listeners = {};
const stored = new Map([['xtm.quad', '{"wide":false}'], ['xtm.member.build', 'x']]);
const storage = { get length() { return stored.size; }, key: (at) => [...stored.keys()][at], getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) };
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
globalThis.window = { addEventListener: (name, listener) => { listeners[name] = listener; }, removeEventListener: () => {} };

const posts = [];
let state = { rev: 1, values: { 'xtm.faders.tapes': { 1: 'HOST', 2: 'GUEST' }, 'xtm.tap.token': 'abc' } };
const level = { path: 'premix/2/gain', label: 'PREMIX 2 GAIN', module: 'premix', kind: 'number', min: -80, max: 0, unit: 'dB', get: { path: '/api/premix' }, set: {}, value: -10, rev: 1 };
const covered = { ...level, path: 'faders/1/level', get: { path: '/api/faders' } };
const secret = { ...level, path: 'codec/password', kind: 'text', value: 'hunter2' };
let parameters = { rev: 5, params: [level, covered, secret] };
let history = { rev: 3, changes: [{ rev: 3, path: 'premix/2/gain', old: -20, new: -10, who: 'old' }] };
globalThis.fetch = async (address, options) => {
  const route = address.replace('http://mock', '');
  if (options?.method === 'POST') posts.push([route, JSON.parse(options.body)]);
  const answer = route.startsWith('/api/params/history') ? history : route.startsWith('/api/params') ? parameters : state;
  return { ok: true, json: async () => structuredClone(answer) };
};
const wait = () => new Promise((done) => setTimeout(done, 700));

const source = statebaseSource('http://mock');
const changes = [];
source.start((change) => changes.push(change));
await wait();
assert.equal(changes.length, 0, 'the first look is silent');
assert.ok(source.online);
const present = source.present().map((change) => `${change.address.device}/${change.address.id}/${change.address.control}`).sort();
assert.deepEqual(present, ['processing/PREMIX02/gain', 'system/xtm.faders.tapes/1', 'system/xtm.faders.tapes/2', 'system/xtm.quad/wide']);

state = { rev: 2, values: { 'xtm.faders.tapes': { 1: 'HOST', 2: 'FAR' }, 'xtm.tap.token': 'def' } };
parameters = { rev: 7, params: [{ ...level, value: -6 }] };
history = { rev: 7, changes: [{ rev: 7, path: 'premix/2/gain', old: -10, new: -6, who: 'studio' }] };
await wait();
assert.deepEqual(changes.map((change) => [change.address.control, change.value, change.was, change.from]), [['gain', -6, -10, 'studio'], ['2', 'FAR', 'GUEST', 'tap']]);

listeners.storage({ key: 'xtm.quad', oldValue: '{"wide":false}', newValue: '{"wide":true}' });
listeners.storage({ key: 'xtm.member.build', oldValue: 'x', newValue: 'y' });
assert.equal(changes.length, 3);
assert.equal(changes[2].value, true);

changes.length = 0;
assert.ok(await source.apply({ device: 'processing', id: 'PREMIX02', control: 'gain' }, -3));
assert.ok(await source.apply({ device: 'system', id: 'xtm.faders.tapes', control: '1' }, 'ANNOUNCE'));
assert.ok(await source.apply({ device: 'system', id: 'xtm.quad', control: 'wide' }, false));
assert.equal(await source.apply({ device: 'system', id: 'xtm.tap.token', control: 'value' }, 'z'), false);
assert.deepEqual(posts, [['/api/params', { path: 'premix/2/gain', value: -3 }], ['/api/statebase', { 'xtm.faders.tapes': { 1: 'ANNOUNCE', 2: 'FAR' } }]]);
assert.equal(stored.get('xtm.quad'), '{"wide":false}');
source.stop();
console.log('statebase source: ok');

/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The console source against a Tap that is only a mocked fetch. */
import assert from 'node:assert/strict';
import { consoleSource } from '../web/sources/console.ts';

const send = () => ({ level_db: -60, pre: false, on: true });
const desk = {
  channels: [{ ch: 7, label: 'KICK', level_db: 0, on: true, pan: 0, subs: [false, false], gca: 0, flow: '', filt_module: 'M462B.17', comp_module: 'M466.7', aux: [send()] }],
  groups: [{ group: 1, label: 'SUB 1', level_db: 0, on: true, aux: [send()] }],
  aux_masters: [{ level_db: 0, on: true }],
  gcas: [{ gca: 1, level_db: 0, on: true }]
};
const modules = { racks: { 'M462B.17': { on: true, keyed: false, settings: { lf_gain_db: 0 } } } };
const posts = [];
let away = false;
let looks = 0;
globalThis.fetch = async (url, options) => {
  if (away) { looks++; throw new Error('away'); }
  const path = url.replace('http://tap', '');
  if (options?.method === 'POST') {
    posts.push([path, JSON.parse(options.body)]);
    return { ok: true };
  }
  const reply = structuredClone(path === '/api/racks' ? modules : desk);
  return { ok: true, json: async () => reply };
};
const pause = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
const at = (id, control) => ({ device: 'console', id, control });

const changes = [];
const source = consoleSource('http://tap');
source.start((change) => changes.push(change));
await pause(250);
assert.equal(changes.length, 0, 'the first look is silent');
assert.ok(source.online);
assert.ok(source.present().some((change) => change.address.id === 'CH007' && change.address.control === 'equaliser.lf_gain_db'));

desk.channels[0].level_db = -6.5;
desk.channels[0].on = false;
await pause(250);
assert.deepEqual(changes.map((change) => [change.address.control, change.value, change.was, change.label]),
  [['fader', -6.5, 0, 'KICK'], ['mute', true, false, 'KICK']]);
assert.deepEqual([changes[0].unit, changes[0].minimum, changes[0].maximum], ['dB', -80, 15]);
changes.length = 0;

const bodies = [
  [at('CH007', 'fader'), -10, { ch: 7, level_db: -10 }],
  [at('CH007', 'mute'), false, { ch: 7, on: true }],
  [at('CH007', 'sub-2'), true, { ch: 7, subs: { 2: true } }],
  [at('CH007', 'aux1.level'), -3, { ch: 7, aux: 1, level_db: -3 }],
  [at('GRP1', 'aux1.mute'), true, { group: 1, aux: 1, on: false }],
  [at('AUX1', 'fader'), 99, { aux_master: 1, level_db: 10 }],
  [at('GCA1', 'mute'), true, { gca: 1, on: false }],
  [at('CH007', 'equaliser.lf_gain_db'), 3, { id: 'M462B.17', settings: { lf_gain_db: 3 } }]
];
for (const [address, value, body] of bodies) {
  assert.equal(await source.apply(address, value), true);
  assert.deepEqual(posts.at(-1)[1], body);
}
assert.equal(posts.at(-1)[0], '/api/racks');
assert.equal(await source.apply(at('CH099', 'fader'), 0), false);

// The Tap now shows what was sent: none of it is news.
Object.assign(desk.channels[0], { level_db: -10, on: true, subs: [false, true] });
desk.channels[0].aux[0].level_db = -3;
desk.groups[0].aux[0].on = false;
desk.aux_masters[0].level_db = 10;
desk.gcas[0].on = false;
modules.racks['M462B.17'].settings.lf_gain_db = 3;
await pause(800);
assert.deepEqual(changes, []);

away = true;
await pause(1600);
assert.equal(source.online, false);
assert.ok(looks <= 5, `backs off (${looks} looks)`);
source.stop();
console.log('console source: passed');

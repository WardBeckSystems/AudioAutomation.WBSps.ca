/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The intercom source against a mocked fetch: no request leaves this process.
import assert from 'node:assert/strict';
import { intercomSource } from '../web/sources/intercom.ts';

const coms = {
  op_talk: false, level_db: 0, xp: {},
  stn: [{ n: 1, mic: false, talkback: false, spk_db: 0 }],
  ifb: [{ n: 1, depth_db: -24, order: ['TB1', '', '', '', ''] }],
  rx: { line1: { flow: '' } }
};
const posts = [];
let queued = [];
let active = [];
const routes = () => ({ t: 'routes', active: [...active], xt: [], talent: {} });
globalThis.fetch = async (url, options) => {
  const path = String(url).replace('http://mock/api/', '');
  const body = options?.body ? JSON.parse(options.body) : undefined;
  if (body) posts.push([path, body]);
  let reply;
  if (path === 'coms') {
    if (body?.xp) coms.xp[`${body.xp.src}>${body.xp.dst}`] = { on: false, db: 0, ...coms.xp[`${body.xp.src}>${body.xp.dst}`], ...('on' in body.xp ? { on: body.xp.on } : {}) };
    if (body?.stn) Object.assign(coms.stn[0], body.stn, { n: 1 });
    reply = structuredClone(coms);
  } else if (path === 'microcom/open') {
    reply = { id: 7, msgs: [{ t: 'snapshot', state: { profile: { slice: 64 }, ports: [[67, 'panel', 'PROD02 PNL03']], active: [], xt: [], talent: {} } }] };
  } else if (path === 'microcom/send') {
    const message = body.data;
    active = message.action === 'press' ? [[message.gid, message.slot, 'press']] : [];
    reply = { msgs: [routes()] };
  } else {
    reply = { msgs: queued };
    queued = [];
  }
  return { ok: true, json: async () => reply };
};

const wait = () => new Promise((resolve) => setTimeout(resolve, 350));
const changes = [];
const source = intercomSource('http://mock');
source.start((change) => changes.push(change));
await wait();
assert.equal(changes.length, 0, 'the first look is silent');
assert.ok(source.online);
const find = (key) => changes.filter((change) => `${change.address.device}/${change.address.id}/${change.address.control}` === key);

// COMS: a key, a level and a turret key.
coms.xp['PNL3>PNL7'] = { on: true, db: 0 };
coms.stn[0].talkback = true;
coms.ifb[0].depth_db = -12;
await wait();
assert.deepEqual(find('keys/PNL03.KEY07/talk.PNL07').map((change) => [change.value, change.was, change.momentary, change.from]), [[true, false, true, 'tap']]);
assert.equal(find('turret/STN01/talkback')[0].momentary, true);
assert.equal(find('intercom/IFB01/depth')[0].was, -24);

// Microcom: a press and a release between two polls are both reported.
queued = [{ t: 'routes', active: [[67, 6, 'press']], xt: [], talent: {} }, { t: 'routes', active: [], xt: [], talent: {} }];
await wait();
assert.deepEqual(find('keys/PROD002.PNL03.KEY07/key').map((change) => change.value), [true, false]);

// Driving: the bodies that go to the Tap, and the echo marked as playback.
changes.length = 0;
assert.equal(await source.apply({ device: 'keys', id: 'PNL03.KEY07', control: 'talk.PNL07' }, false), true);
assert.deepEqual(posts.at(-1), ['coms', { xp: { src: 'PNL3', dst: 'PNL7', on: false } }]);
assert.equal(changes[0].from, 'playback');
await source.apply({ device: 'intercom', id: 'IFB01', control: 'order.2' }, 'PARTY');
assert.deepEqual(posts.at(-1), ['coms', { ifb: { n: 1, slot: 2, input: 'PARTY' } }]);
await source.apply({ device: 'keys', id: 'PROD002.PNL03.KEY07', control: 'key' }, true);
assert.deepEqual(posts.at(-1), ['microcom/send', { id: 7, data: { t: 'key', gid: 67, slot: 6, action: 'press' } }]);
assert.equal(await source.apply({ device: 'intercom', id: 'CH001', control: 'nothing' }, 1), false);
assert.ok(source.present().some((change) => change.address.id === 'M451'));

// A stop lets go the key that this page holds.
source.stop();
await wait();
assert.ok(posts.some(([path, body]) => path === 'microcom/send' && body.data.action === 'release'));
assert.ok(posts.some(([path]) => path === 'microcom/close'));
console.log('intercom: all checks passed');

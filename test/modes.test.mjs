/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The mode table, SET ALL over the selection, safes and return steps, then one mount on a small mocked page. */
import assert from 'node:assert/strict';
import { channelSets } from '../web/channel-sets.ts';
import { allSelectedSafe, applyMode, keepNamedSet, modeGroups, modeKeys, modesPanel, stepReturn, toggleSafes } from '../web/panels/modes.ts';

const column = (group) => modeKeys.filter((modeKey) => modeKey.groups.includes(group)).map((modeKey) => modeKey.lettering).join(' ');
assert.deepEqual(modeGroups.map(column), [
  'OFF WRITE READ LATCH TOUCH T.WR T.RD T.LT T.TC',
  'OFF WRITE READ LATCH TOUCH',
  'OFF WRITE READ LATCH T.WR T.RD T.LT',
  'OFF WRITE READ LATCH TOUCH',
  'OFF WRITE READ LATCH'
]);

const track = (control, kind) => ({ key: `console/CH001/${control}`, kind, label: 'HOST', address: { device: 'console', id: 'CH001', control } });
const tracks = [track('fader', 'level'), track('mute', 'switch'), track('aux1', 'level')];
const calls = [];
const modes = new Map();
const context = {
  store: { tracks: () => tracks, subscribe: () => () => {}, take: () => ({ sets: {} }), passOpen: false },
  clock: { subscribe: () => () => {} },
  player: {
    returnSeconds: 1, talkArmed: false, safes: new Set(),
    mode: (key) => modes.get(key) ?? 'read',
    writing: (key) => modes.get(key) === 'write',
    setMode: (keys, group, mode) => { calls.push([keys, group, mode]); (keys === 'all' ? tracks.map((track) => track.key) : keys).forEach((key) => modes.set(key, mode)); },
    subscribe: () => () => {}
  },
  selection: { keys: new Set(), from: 0, to: 0 },
  onSelect: () => () => {}
};

applyMode(context, 'trim-touch');
assert.deepEqual(calls.splice(0), [['all', 'fader', 'trim-touch']]);
context.selection.keys = new Set([tracks[0].key, tracks[1].key]);
applyMode(context, 'write', 'fader');
assert.deepEqual(calls.splice(0), [[[tracks[0].key], 'fader', 'write']]);
applyMode(context, 'write');
assert.ok(calls.splice(0).every(([keys]) => keys === 'all'), 'SET ALL sets every track, picked or not');

toggleSafes(context);
assert.equal(allSelectedSafe(context), true);
toggleSafes(context);
assert.equal(context.player.safes.size, 0);
assert.deepEqual([stepReturn(1, 1), stepReturn(1, -1), stepReturn(0, -1), stepReturn(10, 1)], [1.5, 0.5, 0, 10]);

// Only the few page calls the panel makes.
const make = () => ({
  children: [], attributes: {}, className: '', textContent: '', title: '',
  append(...added) { this.children.push(...added); },
  replaceChildren(...added) { this.children = added; },
  setAttribute(name, value) { this.attributes[name] = value; },
  addEventListener(name, listener) { this[name] = listener; },
  classList: { toggle() {} }
});
globalThis.document = { createElement: make };
globalThis.requestAnimationFrame = (callback) => { callback(); return 0; };
const all = (node) => [node, ...node.children.flatMap(all)];
const host = make();
const stop = modesPanel.mount(host, context);
const found = (name) => all(host).filter((node) => node.className.split(' ').includes(name));
assert.equal(found('au-lamp').length, 3);
const talk = found('au-talk')[0];
talk.click();
assert.equal(context.player.talkArmed, true);
assert.equal(talk.attributes['aria-pressed'], 'true');
stop();
assert.equal(host.children.length, 0);

// Sets of channels: a sub-group and a GCA (Group Control Amplifier) group of the console, and named sets (one inside another).
const present = (id, control, kind, value) => ({ address: { device: 'console', id, control }, kind, value, from: 'tap' });
const desk = [
  present('CH001', 'fader', 'level', -10), present('CH001', 'sub-2', 'switch', true), present('CH001', 'gca', 'choice', 0),
  present('CH002', 'fader', 'level', -10), present('CH002', 'mute', 'switch', false), present('CH002', 'sub-2', 'switch', true), present('CH002', 'gca', 'choice', 3),
  present('CH003', 'fader', 'level', -10), present('GRP2', 'fader', 'level', 0)
];
const sets = channelSets({ DRUMS: ['CH003'], BAND: ['DRUMS', 'CH001', 'BAND'] }, desk);
assert.deepEqual(sets.map((set) => [set.lettering, set.ids]), [
  ['GROUP 2', ['GRP2', 'CH001', 'CH002']], ['GCA 3', ['GCA3', 'CH002']], ['BAND', ['CH003', 'CH001']], ['DRUMS', ['CH003']]
]);
context.sources = [{ present: () => desk }];
context.selection.keys.clear();
calls.splice(0);
applyMode(context, 'read', 'fader', sets[0]);
// CH002 has no track yet: its fader takes the mode all the same.
assert.deepEqual(calls.splice(0), [[['console/CH001/fader', 'console/CH002/fader', 'console/GRP2/fader'], 'every', 'read']]);
applyMode(context, 'trim-write', 'cut', sets[0]);
assert.deepEqual(calls.splice(0), [], 'a cut has no trim');
applyMode(context, 'off', undefined, sets[0]);
assert.ok(calls.splice(0).every(([keys]) => keys === 'all'), 'SET ALL stays every track');

let kept = null;
context.store.edit = (label, mutate) => { kept = { sets: { OLD: ['CH009'] } }; mutate([], kept); };
context.store.take = () => ({ sets: { OLD: ['CH009'] } });
assert.equal(keepNamedSet(context, ' rhythm '), false, 'nothing picked and no set of that name');
assert.equal(keepNamedSet(context, 'old'), true);
assert.deepEqual(kept.sets, {});
context.selection.keys = new Set([tracks[0].key, tracks[1].key]);
assert.equal(keepNamedSet(context, 'rhythm'), true);
assert.deepEqual(kept.sets, { OLD: ['CH009'], RHYTHM: ['CH001'] });
assert.equal(keepNamedSet(context, 'ch001'), false, 'not named as a channel is named');

// The chosen set goes away: the column keys act on nothing, not on every track.
{
  const timers = [];
  const realInterval = globalThis.setInterval;
  globalThis.setInterval = (callback) => { timers.push(callback); return 0; };
  context.sources = [{ present: () => desk }];
  context.selection.keys = new Set();
  context.store.take = () => ({ sets: {} });
  const page = make();
  const end = modesPanel.mount(page, context);
  globalThis.setInterval = realInterval;
  const list = all(page).find((node) => node.className.includes('au-set-list'));
  list.value = 'group:2';
  list.change();
  context.sources = [{ present: () => [] }];
  timers.forEach((look) => look());
  calls.splice(0);
  all(page).find((node) => node.className.includes('au-mode-write')).click();
  assert.equal(list.value, 'group:2');
  assert.deepEqual(calls.splice(0), []);
  end();
}

context.store.passOpen = true;
assert.equal(keepNamedSet(context, 'later'), false, 'not while a pass is open');
console.log('modes: passed');

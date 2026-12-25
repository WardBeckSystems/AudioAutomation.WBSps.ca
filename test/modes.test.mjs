/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The mode table, SET ALL over the selection, safes and return steps, then one mount on a small mocked page. */
import assert from 'node:assert/strict';
import { allSelectedSafe, applyMode, modeGroups, modeKeys, modesPanel, stepReturn, toggleSafes } from '../web/panels/modes.ts';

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
  store: { tracks: () => tracks, subscribe: () => () => {} },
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
assert.deepEqual(calls.splice(0), [['all', 'large-fader', 'trim-touch']]);
context.selection.keys = new Set([tracks[0].key, tracks[1].key]);
applyMode(context, 'write', 'large-fader');
assert.deepEqual(calls.splice(0), [[[tracks[0].key], 'large-fader', 'write']]);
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
assert.equal(found('au-lamp').length, 2);
const talk = found('au-talk')[0];
talk.click();
assert.equal(context.player.talkArmed, true);
assert.equal(talk.attributes['aria-pressed'], 'true');
stop();
assert.equal(host.children.length, 0);
console.log('modes: passed');

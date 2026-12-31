/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** ACT ON and SET of the AUTOMATION panel, on a small stand-in page with the real store and player. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChaseClock, createPlayer, createStore } from '../sdk/index.ts';
import { channelSets, controlsOfChannels } from '../web/channel-sets.ts';
import { modesPanel } from '../web/panels/modes.ts';

/** An element of the page with only what the panel calls. */
const make = (tag) => ({
  tag, children: [], attributes: {}, className: '', textContent: '', title: '', value: '', disabled: false,
  append(...added) { this.children.push(...added); },
  replaceChildren(...added) { this.children = added; },
  setAttribute(name, value) { this.attributes[name] = value; },
  addEventListener(name, listener) { this[name] = listener; },
  classList: { toggle() {} }
});
const all = (node) => [node, ...node.children.flatMap(all)];

const present = (id, control, kind, value) => ({ address: { device: 'console', id, control }, kind, value, from: 'tap' });
/** Channels 1 and 2 are in sub-group 2, channel 2 in GCA (Group Control Amplifier) group 3; channel 3 is in neither. */
const wholeDesk = () => [
  ...['CH001', 'CH002', 'CH003'].flatMap((id) => [present(id, 'fader', 'level', -10), present(id, 'mute', 'switch', false)]),
  present('GRP2', 'fader', 'level', 0), present('GCA3', 'fader', 'level', 0),
  present('CH001', 'sub-2', 'switch', true), present('CH002', 'sub-2', 'switch', true), present('CH003', 'sub-2', 'switch', false),
  present('CH001', 'gca', 'choice', 0), present('CH002', 'gca', 'choice', 3)
];

/** The panel with a take of the faders and cuts of channels 1 to 3. `look` is the panel's look at the console, once a second. */
function openPanel(context) {
  const looks = [];
  const realInterval = globalThis.setInterval;
  globalThis.document = { createElement: make };
  globalThis.requestAnimationFrame = (paint) => { queueMicrotask(paint); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  const store = createStore();
  const clock = createChaseClock();
  const desk = { now: wholeDesk() };
  const player = createPlayer(store, clock, [{ name: 'desk', device: 'console', online: true, start() {}, stop() {}, present: () => desk.now, apply: async () => true }]);
  const selection = { keys: new Set(), from: 0, to: 0 };
  store.beginPass();
  for (const id of ['CH001', 'CH002', 'CH003']) {
    store.record({ ...present(id, 'fader', 'level', -5), was: -10 }, 0.5);
    store.record({ ...present(id, 'mute', 'switch', true), was: false }, 0.5);
  }
  store.commitPass();
  const host = make('div');
  globalThis.setInterval = (look) => { looks.push(look); return 0; };
  let leave;
  try {
    leave = modesPanel.mount(host, { store, clock, player, selection, sources: [{ present: () => desk.now }], onSelect: () => () => {} });
  } finally { globalThis.setInterval = realInterval; }
  context.after(() => { leave(); clock.dispose(); });
  const withClass = (name) => all(host).filter((node) => node.className.split(' ').includes(name));
  const columns = withClass('au-mode-column');
  const list = withClass('au-set-list')[0];
  const name = withClass('au-set-name')[0];
  const keyIn = (node, lettering) => all(node).find((child) => child.tag === 'button' && child.textContent === lettering);
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    store, player, selection, desk, list, name, settled,
    options: () => list.children.map((option) => option.textContent),
    target: () => withClass('au-target')[0].textContent,
    column: (lettering, mode) => keyIn(columns.find((column) => column.children[0].textContent === lettering), mode),
    setAll: (mode) => keyIn(withClass('au-set-all')[0], mode).click(),
    actOn(value) { list.value = value; list.change(); },
    set(text) { name.value = text; keyIn(withClass('au-mode-sets')[0], 'SET').click(); },
    look: () => looks.forEach((each) => each()),
    pick(...ids) { selection.keys = new Set(ids.map((id) => `console/${id}/fader`)); },
    faders: () => ['CH001', 'CH002', 'CH003', 'GRP2', 'GCA3'].map((id) => player.mode(`console/${id}/fader`)).join(' ')
  };
}

test('ACT ON lists the groups of the console, and a column key acts on every channel of the chosen one', async (context) => {
  const panel = openPanel(context);
  assert.deepEqual(panel.options(), ['PICKED OR ALL', 'GROUP 2', 'GCA 3']);
  panel.pick('CH003');
  panel.actOn('group:2');
  panel.column('FADERS', 'READ').click();
  assert.equal(panel.faders(), 'read read touch read touch', 'the group master and its channels, not the picked track');
  assert.equal(panel.player.mode('console/CH001/mute'), 'touch', 'the other columns stay');
  await panel.settled();
  assert.equal(panel.target(), 'GROUP 2');
  assert.equal(panel.column('FADERS', 'READ').attributes['aria-pressed'], 'true');
  panel.actOn('gca:3');
  await panel.settled();
  panel.column('FADERS', 'OFF').click();
  assert.equal(panel.faders(), 'read off touch read off');
  panel.actOn('group:2');
  await panel.settled();
  assert.equal(panel.column('FADERS', 'READ').attributes['aria-pressed'], 'mixed', 'the group is in two modes');
  assert.equal(panel.column('SENDS', 'READ').disabled, true, 'the group has no send');
  panel.actOn('');
  panel.column('FADERS', 'LATCH').click();
  assert.equal(panel.faders(), 'read off latch read off', 'the picked track alone again');
});

test('SET keeps the channels of the picked tracks under a name, acts on them, and takes the set away', async (context) => {
  const panel = openPanel(context);
  panel.set('drums');
  assert.deepEqual(panel.store.take().sets, {}, 'nothing picked: no set is made');
  panel.pick('CH001', 'CH003');
  panel.set(' drums ');
  assert.deepEqual(panel.store.take().sets, { DRUMS: ['CH001', 'CH003'] });
  assert.equal(panel.name.value, '');
  assert.deepEqual(panel.options(), ['PICKED OR ALL', 'GROUP 2', 'GCA 3', 'DRUMS']);
  assert.equal(panel.list.value, 'named:DRUMS', 'the new set is the chosen one');
  panel.pick();
  panel.column('CUTS', 'OFF').click();
  assert.deepEqual(['CH001', 'CH002', 'CH003'].map((id) => panel.player.mode(`console/${id}/mute`)), ['off', 'touch', 'off']);
  panel.setAll('READ');
  assert.equal(panel.faders(), 'read read read read read', 'SET ALL is for every track, whatever is chosen');
  panel.set('drums');
  assert.deepEqual(panel.store.take().sets, {});
  assert.deepEqual([panel.options(), panel.list.value], [['PICKED OR ALL', 'GROUP 2', 'GCA 3'], '']);
  panel.store.undo();
  assert.deepEqual(panel.store.take().sets, { DRUMS: ['CH001', 'CH003'] }, 'a set is an edit that can be undone');
});

test('a channel that joins or leaves the chosen group is followed; a group that is gone acts on nothing', async (context) => {
  const panel = openPanel(context);
  panel.actOn('group:2');
  panel.desk.now = wholeDesk().map((change) => (change.address.control !== 'sub-2' ? change : { ...change, value: change.address.id === 'CH003' }));
  panel.look();
  panel.column('FADERS', 'READ').click();
  assert.equal(panel.faders(), 'touch touch read read touch');
  panel.desk.now = wholeDesk().filter((change) => change.address.control !== 'sub-2');
  panel.look();
  await panel.settled();
  assert.equal(panel.list.value, 'group:2');
  assert.equal(panel.column('FADERS', 'WRITE').disabled, true);
  panel.column('FADERS', 'WRITE').click();
  assert.equal(panel.faders(), 'touch touch read read touch');
});

test('the sets of channels: order, sets inside sets, members that are not there', () => {
  const sets = channelSets({ 'ZEBRA': ['CH009'], 'ALL': ['ZEBRA', 'BACK', 'CH001'], 'BACK': ['ALL', 'CH002'] }, [
    present('CH010', 'sub-10', 'switch', true), present('CH001', 'sub-2', 'switch', true),
    { ...present('CH004', 'sub-2', 'switch', true), address: { device: 'routing', id: 'CH004', control: 'sub-2' } },
    present('CH005', 'gca', 'choice', null)
  ]);
  assert.deepEqual(sets.map((set) => [set.value, set.ids]), [
    ['group:2', ['GRP2', 'CH001']], ['group:10', ['GRP10', 'CH010']],
    ['named:ALL', ['CH009', 'CH002', 'CH001']], ['named:BACK', ['CH009', 'CH001', 'CH002']], ['named:ZEBRA', ['CH009']]
  ]);
  assert.deepEqual([...controlsOfChannels(['CH009'], [], wholeDesk())], []);
  assert.deepEqual([...controlsOfChannels(['CH003'], [], wholeDesk())].slice(0, 2), [['console/CH003/fader', 'fader'], ['console/CH003/mute', 'cut']]);
});

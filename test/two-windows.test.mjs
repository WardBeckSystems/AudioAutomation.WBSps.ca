/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Two editor windows and the strips of the console, on one browser storage: a press on a strip sets the whole channel in
 * both windows; a mode set in one editor lights the strip and moves only that control in the other, also in one that is
 * loaded again. The stores, players and links are the real ones; the desk and the wire between the windows are in memory.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChaseClock, createPlayer, createStore } from '../sdk/index.ts';
import { linkWindows } from '../web/link.ts';
import { linkStrips } from '../web/strips.ts';

const CHANNELS = 'xtm.automation.channels.v1';
const WRITING = 'xtm.automation.writing.v1';
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const keyOf = (control) => `console/CH001/${control}`;

/** One browser: its storage, the channel between its windows, and the keys of the strip of channel 1. */
function browser() {
  const held = new Map();
  const ends = [];
  const storage = { getItem: (name) => held.get(name) ?? null, setItem: (name, value) => held.set(name, value) };
  const chosen = () => JSON.parse(held.get(CHANNELS) ?? '{}');
  return {
    storage, chosen,
    wire() {
      const end = {
        onmessage: null,
        postMessage(message) {
          const data = structuredClone(message);
          for (const other of ends) if (other !== end) queueMicrotask(() => other.onmessage?.({ data }));
        }
      };
      ends.push(end);
      return end;
    },
    /** A press on the strip, as SUB MODULE - Faders.WBSps.ca/web/automation-keys.ts writes it. */
    press(mode, kind = '') {
      const modes = chosen();
      if (!kind) for (const slot of Object.keys(modes)) if (slot.startsWith('CH001:')) delete modes[slot];
      modes[kind ? `CH001:${kind}` : 'CH001'] = mode;
      held.set(CHANNELS, JSON.stringify(modes));
    },
    writing: () => JSON.parse(held.get(WRITING) ?? '{}').channels ?? []
  };
}

/** An editor window. `present` is what the desk holds: a fader, a cut, a solo and two sends. */
function editorWindow(shared) {
  const store = createStore();
  const inner = createChaseClock();
  const link = linkWindows(inner, store, shared.wire());
  const present = [['fader', 'level', -10], ['mute', 'switch', false], ['solo', 'switch', false], ['aux1.level', 'level', -20], ['aux2.level', 'level', -20]]
    .map(([control, kind, value]) => ({ address: { device: 'console', id: 'CH001', control }, kind, value, from: 'tap' }));
  const player = createPlayer(store, link.clock, [{ name: 'desk', device: 'console', online: true, start() {}, stop() {}, present: () => present, apply: async () => true }]);
  link.join(player);
  const look = linkStrips(store, player, shared.storage);
  return {
    store, player, look,
    sends: () => ['aux1.level', 'aux2.level'].map((control) => player.mode(keyOf(control))),
    modes: () => ['fader', 'mute', 'solo'].map((control) => player.mode(keyOf(control))),
    move: (control, value) => player.incoming({ ...present.find((change) => change.address.control === control), value }),
    close() { link.leave(); inner.dispose(); }
  };
}

/** Two windows with one take, which holds each control of channel 1. */
async function twoWindows() {
  const shared = browser();
  const first = editorWindow(shared);
  const second = editorWindow(shared);
  first.player.recording = true;
  first.move('fader', -3);
  first.move('mute', true);
  first.move('solo', true);
  first.move('aux1.level', -6);
  first.move('aux2.level', -6);
  await sleep(20);
  first.player.recording = false;
  first.player.halt();
  await sleep(400);
  assert.equal(second.store.tracks().length, 5, 'the take reached the second window');
  const looks = () => { for (let round = 0; round < 3; round++) for (const each of [first, second]) each.look(); };
  looks();
  return { shared, first, second, looks, close() { first.close(); second.close(); } };
}

const START = ['touch', 'touch', 'latch'];

test('a press on a strip sets the whole channel in both windows', async () => {
  const { shared, first, second, looks, close } = await twoWindows();
  try {
    assert.deepEqual([first.modes(), second.modes()], [START, START]);
    for (const mode of ['read', 'write', 'off', 'latch']) {
      shared.press(mode);
      looks();
      assert.deepEqual([first.modes(), second.modes()], [[mode, mode, mode], [mode, mode, mode]]);
      assert.equal(shared.chosen()['CH001'], mode);
    }
    shared.press('safe');
    looks();
    for (const { player } of [first, second]) assert.ok(player.safes.has(keyOf('mute')));
  } finally { close(); }
});

for (const mode of ['read', 'write']) {
  test(`FADERS ${mode.toUpperCase()} in one editor stays on the fader in the other, and in one loaded again`, async () => {
    const { shared, first, second, looks, close } = await twoWindows();
    try {
      first.player.setMode([keyOf('fader')], 'fader', mode);
      looks();
      assert.equal(shared.chosen()['CH001'], mode, 'the strip is lit');
      assert.deepEqual(first.modes(), [mode, 'touch', 'latch']);
      assert.deepEqual(second.modes(), [mode, 'touch', 'latch'], 'the cut and the solo of the other window are left alone');

      const again = editorWindow(shared);
      again.store.load(first.store.take());
      again.look();
      again.look();
      // A WRITE from before is not armed again.
      assert.deepEqual(again.modes(), [mode === 'write' ? 'touch' : mode, 'touch', 'latch']);
      again.close();

      // The same key pressed on the strip is a press: it is for the whole channel.
      shared.press(mode);
      looks();
      assert.deepEqual([first.modes(), second.modes()], [[mode, mode, mode], [mode, mode, mode]]);
    } finally { close(); }
  });
}

test('CUTS READ in one editor stays on the cut in the other', async () => {
  const { shared, first, second, looks, close } = await twoWindows();
  try {
    first.player.setMode([keyOf('mute')], 'cut', 'read');
    looks();
    assert.equal(shared.chosen()['CH001:cut'], 'read');
    assert.deepEqual([first.modes(), second.modes()], [['touch', 'read', 'latch'], ['touch', 'read', 'latch']]);
    shared.press('off', 'cut');
    looks();
    assert.deepEqual([first.modes(), second.modes()], [['touch', 'off', 'latch'], ['touch', 'off', 'latch']]);
  } finally { close(); }
});

test('SENDS READ in one editor sets the sends in the other; one send alone stays alone', async () => {
  const { shared, first, second, looks, close } = await twoWindows();
  try {
    first.player.setMode([keyOf('aux1.level')], 'small-fader', 'read');
    looks();
    assert.deepEqual([first.sends(), second.sends()], [['read', 'latch'], ['read', 'latch']]);
    first.player.setMode([keyOf('aux1.level'), keyOf('aux2.level')], 'small-fader', 'off');
    looks();
    first.player.setMode([keyOf('aux1.level'), keyOf('aux2.level')], 'small-fader', 'read');
    looks();
    assert.equal(shared.chosen()['CH001:small-fader'], 'read');
    assert.deepEqual([first.sends(), second.sends()], [['read', 'read'], ['read', 'read']]);
    assert.deepEqual(second.modes(), START);
  } finally { close(); }
});

test('FADERS WRITE falls back at the end of the run, and the other controls stay as they were in both windows', async () => {
  const { shared, first, second, looks, close } = await twoWindows();
  try {
    for (const { player } of [first, second]) player.setMode([keyOf('mute')], 'cut', 'read');
    looks();
    first.player.setMode([keyOf('fader')], 'fader', 'write');
    looks();
    assert.deepEqual(second.modes(), ['write', 'read', 'latch']);
    first.player.recording = true;
    await sleep(60);
    first.look();
    assert.deepEqual(shared.writing(), ['CH001']);
    second.look();
    assert.deepEqual(shared.writing(), ['CH001'], 'the window that follows does not clear the mark');
    first.player.recording = false;
    first.player.halt();
    await sleep(20);
    looks();
    assert.deepEqual(shared.writing(), []);
    assert.equal(shared.chosen()['CH001'], 'touch');
    assert.deepEqual([first.modes(), second.modes()], [['touch', 'read', 'latch'], ['touch', 'read', 'latch']]);
  } finally { close(); }
});

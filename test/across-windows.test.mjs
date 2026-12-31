/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The strip link between two windows that share no storage (no ALLOW MEMORY): the console with its strips in one window,
 * the editor in a window of its own. The link and the storage across the windows are the real ones; each window has its
 * own storage in memory, and the channel between them is in memory.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { acrossWindows } from '../web/across-windows.ts';
import { linkStrips, STRIP_ENTRIES } from '../web/strips.ts';

const CHANNELS = 'xtm.automation.channels.v1';
const WRITING = 'xtm.automation.writing.v1';

/** The channel between the windows: each end hears what the other ends say. `sent` counts the messages. */
function channelBetweenWindows() {
  const ends = [];
  const wire = { sent: 0 };
  wire.end = () => {
    const listeners = [];
    const end = {
      addEventListener: (type, listener) => listeners.push(listener),
      postMessage(message) { wire.sent++; for (const other of ends) if (other !== end) other.hear(structuredClone(message)); },
      hear: (data) => listeners.forEach((listener) => listener({ data }))
    };
    ends.push(end);
    return end;
  };
  return wire;
}
/** The storage of one window, in memory. */
function windowStorage() {
  const held = new Map();
  return { held, getItem: (name) => held.get(name) ?? null, setItem: (name, value) => held.set(name, value) };
}
/** The console window as SUB MODULE - Faders.WBSps.ca/web/automation-keys.ts does it: a press writes its storage and tells the other windows. */
function consoleWindow(wire, apart) {
  const storage = windowStorage();
  const across = acrossWindows(storage, STRIP_ENTRIES, wire.end(), apart);
  return {
    storage,
    press(mode) { across.setItem(CHANNELS, JSON.stringify({ ...JSON.parse(storage.getItem(CHANNELS) ?? '{}'), CH001: mode })); },
    chosen: () => JSON.parse(storage.getItem(CHANNELS) ?? '{}'),
    writing: () => JSON.parse(storage.getItem(WRITING) ?? '{}').channels ?? []
  };
}
/** The editor window: one fader of channel 1, a player in memory and the real link on the storage across the windows. */
function editorWindow(wire, apart) {
  const storage = windowStorage();
  const modes = new Map(), writing = new Set();
  const track = { key: 'CH001/fader', kind: 'level', address: { device: 'console', id: 'CH001', control: 'fader' } };
  const player = { safes: new Set(), mode: (key) => modes.get(key) ?? 'touch', setMode: (keys, group, mode) => keys.forEach((key) => modes.set(key, mode)), writing: (key) => writing.has(key) };
  const look = linkStrips({ tracks: () => [track] }, player, acrossWindows(storage, STRIP_ENTRIES, wire.end(), apart));
  return { storage, modes, writing, look };
}

test('without ALLOW MEMORY, a press on a strip sets the editor in its own window, and the editor lights the strip', () => {
  const wire = channelBetweenWindows();
  const desk = consoleWindow(wire, () => true), editor = editorWindow(wire, () => true);
  editor.look();
  desk.press('read');
  assert.equal(editor.storage.getItem(CHANNELS), desk.storage.getItem(CHANNELS), 'the press is in the storage of the editor window');
  editor.look();
  assert.equal(editor.modes.get('CH001/fader'), 'read', 'the editor follows the strip');

  editor.modes.set('CH001/fader', 'latch');
  editor.look();
  assert.equal(desk.chosen().CH001, 'latch', 'the strip follows the editor');

  editor.writing.add('CH001/fader');
  editor.look();
  assert.deepEqual(desk.writing(), ['CH001'], 'the strip is told what the editor writes');
});

test('a value that is already there is not sent back and forth', () => {
  const wire = channelBetweenWindows();
  const desk = consoleWindow(wire, () => true), editor = editorWindow(wire, () => true);
  editor.look();
  desk.press('read');
  const sent = wire.sent;
  editor.look(); editor.look(); editor.look();
  assert.equal(wire.sent, sent, 'the editor has nothing new to say');
});

test('with ALLOW MEMORY the windows share one storage and the channel carries nothing', () => {
  const wire = channelBetweenWindows();
  const desk = consoleWindow(wire, () => false), editor = editorWindow(wire, () => false);
  editor.look();
  desk.press('read');
  editor.modes.set('CH001/fader', 'latch');
  editor.look();
  assert.equal(wire.sent, 0);
  assert.equal(editor.storage.getItem(CHANNELS) === desk.storage.getItem(CHANNELS), false, 'nothing went from one storage to the other');
});

test('a message of another kind, or for another entry, changes nothing', () => {
  const wire = channelBetweenWindows();
  const storage = windowStorage();
  acrossWindows(storage, STRIP_ENTRIES, wire.end(), () => true);
  const other = wire.end();
  for (const message of [null, 'text', { name: 'xtm.tap', value: 'http://elsewhere' }, { name: CHANNELS, value: 7 }, { value: '{}' }]) other.postMessage(message);
  assert.equal(storage.held.size, 0);
});

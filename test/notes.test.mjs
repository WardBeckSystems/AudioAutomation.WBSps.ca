/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The note finder source with a mocked socket and worker: nothing is sent to any Audio Tap.
import assert from 'node:assert/strict';
import { MASTER_FLOW, noteFeed, notesSource, setNoteFeed, setNoteListening, noteListening } from '../web/sources/notes.ts';

let socket, worker, found = true;
globalThis.WebSocket = class {
  constructor(address) {
    this.address = address;
    socket = this;
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ found, label: 'MASTER', rate: 48000 }) }));
  }
  close() { this.closed = true; }
};
globalThis.Worker = class {
  posted = [];
  constructor() { worker = this; }
  postMessage(message) { this.posted.push(message); }
  terminate() { this.ended = true; }
};
const window = (time, voices, chord, bpm = 0, beatInBar = -1) =>
  worker.onmessage({ data: { analysisWindow: { time, voices: Float32Array.from(voices), chord }, bpm, beatInBar } });
const quiet = [NaN, NaN, NaN, NaN, NaN];

const changes = [];
const source = notesSource('http://tap.invalid:1');
source.start((change) => changes.push(change));
assert.equal(socket, undefined, 'hears nothing before the user starts it');
assert.deepEqual(source.present(), []);

assert.equal(await setNoteListening(true), 'MASTER');
assert.equal(socket.address, 'ws://tap.invalid:1/api/egress/wbs-flow-master-stereo');
assert.ok(noteListening() && source.online);
socket.onmessage({ data: new Float32Array(3840).fill(0.5).buffer });
assert.deepEqual(worker.posted.map((message) => message.samples.length), [1024, 896]);
assert.equal(worker.posted[0].samples[0], 0.5);

window(1, quiet, null);
assert.equal(changes.length, 0, 'silence starts no track');
window(1.1, [64, NaN, NaN, NaN, NaN], 'Em', 120.2, 0);
window(1.2, [64, NaN, NaN, NaN, NaN], 'Em', 120.8, 0);
assert.deepEqual(changes.map((change) => [change.address.id, change.address.control, change.value]),
  [['NOTE.V1', 'note', 64], ['CHORD', 'chord', 'Em'], ['TEMPO', 'tempo', 120], ['TEMPO', 'beat', 1]]);
assert.equal(source.present().length, 4);
changes.length = 0;
window(1.9, quiet, 'Em', 120, 0);
assert.deepEqual([changes[0].value, changes[0].was, changes[0].over], [null, 64, undefined]);
assert.equal(await source.apply(changes[0].address, 64), false);

changes.length = 0;
assert.equal(await setNoteListening(false), '');
assert.deepEqual(changes.map((change) => change.value), [null, null, null]);
assert.ok(socket.closed && worker.ended && !noteListening() && !source.online);

// The feed: the master output unless this browser keeps another flow; a new choice is gone over to while listening.
const kept = new Map();
globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key) };
assert.equal(noteFeed(), MASTER_FLOW);
assert.equal(await setNoteFeed('wbs-faders-pfl'), '', 'a choice made while the finder does not listen opens no socket');
assert.equal(noteFeed(), 'wbs-faders-pfl');
assert.equal(await setNoteListening(true), 'MASTER');
assert.equal(socket.address, 'ws://tap.invalid:1/api/egress/wbs-faders-pfl');
const first = socket;
assert.equal(await setNoteFeed('wbs-faders-afl'), 'MASTER');
assert.ok(first.closed && noteListening(), 'the socket of the old feed is closed, the finder still listens');
assert.equal(socket.address, 'ws://tap.invalid:1/api/egress/wbs-faders-afl');
assert.equal(await setNoteFeed(MASTER_FLOW), 'MASTER');
assert.deepEqual([socket.address, kept.size], ['ws://tap.invalid:1/api/egress/wbs-flow-master-stereo', 0], 'the master output is the choice that is not kept');
assert.equal(await setNoteListening(false), '');

found = false;
assert.equal(await setNoteListening(true), 'NO SUCH AUDIO ON THE TAP');
assert.equal(noteListening(), false);
source.stop();
console.log('notes: passed');

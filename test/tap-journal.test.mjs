/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The command journal of the Audio Tap as a take: each command on its control, at its time of day, from the keyframe. */
import assert from 'node:assert/strict';
import { readJournal, takeOfJournal } from '../web/tap-journal.ts';
import { toDecisionList, fromDecisionList } from '../web/export/files.ts';

const noon = Date.UTC(2026, 11, 28, 12) / 1000;
const tai = (seconds) => (noon + 37 + seconds).toFixed(6);
const line = (seconds, path, body, from = 'page') => ({ 'n': 0, tai: tai(seconds), path, body, from });
const answer = {
  file: '/audio/2026-12-28/2026-12-28 12-00-00.edl.jsonl',
  opened: { tai: tai(0) },
  state: {
    '/api/faders': { channels: [{ ch: 1, label: 'HOST', level_db: -10, on: true, aux: [{ level_db: -20, pre: false, on: false }], subs: [false, false] }], aux_masters: [{ level_db: 0, on: true }] },
    '/api/matrix': { inputs: [{ 'n': 1, flow: 'a', label: 'A' }], outputs: [{ 'n': 1, name: 'PROGRAM' }], xp: [[{ on: false, db: 0, ms: 0 }]] },
    '/api/router': { outputs: [{ out: 1, label: 'MONITOR', kind: 'out', 'n': 1, inputs: ['a'] }] },
    '/api/params': { params: [{ path: 'premix/1/gain', label: 'PREMIX 1 GAIN', module: 'premix', kind: 'number', value: 0, set: {} }] }
  },
  events: [
    line(-0.2, '/api/faders', { ch: 1, level_db: -4 }),
    line(1, '/api/faders', { ch: 1, on: false }),
    line(2, '/api/faders', { ch: 1, aux: 1, level_db: -6 }),
    line(3, '/api/faders', { ch: 1, subs: { 2: true } }),
    line(4, '/api/matrix', { xp: [1, 1], on: true }),
    line(5, '/api/router', { out: 1, inputs: ['a', 'b'] }),
    line(6, '/api/params', { path: 'premix/1/gain', value: -6 }),
    line(7, '/api/coms/talk', { station: 1, talk: true }, 'turret'),
    line(7.04, '/api/coms/talk', { station: 1, talk: false }, 'turret'),
    line(8, '/api/faders', { aux_master: 1, level_db: -3 })
  ]
};

const take = takeOfJournal(answer, 30);
assert.equal(take.started, noon);
assert.equal(take.title, '2026-12-28 12-00-00');
const moved = Object.fromEntries(take.tracks.map((track) => [track.key, track.events.map((event) => [event.time, event.value])]));
assert.deepEqual(moved, {
  'console/CH001/fader': [[0, -10], [0, -4]],
  'console/CH001/mute': [[0, false], [1, true]],
  'console/CH001/aux1.level': [[0, -20], [2, -6]],
  'console/CH001/sub-2': [[0, false], [3, true]],
  'routing/MTX01/input01.on': [[0, false], [4, true]],
  'routing/RTR01/source': [[0, 'a'], [5, 'a + b']],
  'processing/PREMIX01/gain': [[0, 0], [6, -6]],
  'system/JOURNAL.COMS.TALK/command': [[0, null], [7, '{"station":1,"talk":true}'], [7.04, '{"station":1,"talk":false}']],
  'console/AUX1/fader': [[0, 0], [8, -3]]
});
// It is a take like any other: the EDL (edit decision list) takes it and gives it back.
assert.equal(fromDecisionList(toDecisionList(take)).tracks.length, take.tracks.length);

// A long journal is read 500 events at a time.
const many = Array.from({ length: 700 }, (_, place) => ({ ...line(place, '/api/faders', { ch: 1, level_db: -1 }), 'n': place + 1 }));
const asked = [];
const whole = await readJournal('http://tap', async (address) => {
  asked.push(address);
  const after = Number(new URL(address).searchParams.get('after'));
  return { ok: true, json: async () => ({ events: many.slice(after, after + 500) }) };
});
assert.equal(whole.events.length, 700);
assert.deepEqual(asked, ['http://tap/api/journal?after=0', 'http://tap/api/journal?after=500']);
console.log('tap journal: passed');

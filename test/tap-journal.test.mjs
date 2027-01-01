/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The command journal of the Audio Tap as a take: each command on its control, at its time of day, from the keyframe. */
import assert from 'node:assert/strict';
import { readJournal, takeOfJournal } from '../web/tap-journal.ts';
import { valueAt } from '../web/edit.ts';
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

// An older Tap lists no keyframes, and none is asked for: that is the take above.
assert.deepEqual(whole.keyframes, []);

// The later keyframes.
const desk = (hostLevel, on = true) => ({
  '/api/faders': { ...answer.state['/api/faders'], channels: [{ ...answer.state['/api/faders'].channels[0], level_db: hostLevel, on }] }
});
const router = (inputs) => ({ '/api/router': { outputs: [{ out: 1, label: 'MONITOR', kind: 'out', 'n': 1, inputs }] } });
const keyframe = (number, seconds, state, lasting = 0.2) => ({ number, tai: tai(seconds), 'read_until': tai(seconds + lasting), state });
const movesWith = (events, keyframes) => Object.fromEntries(takeOfJournal({ ...answer, events, keyframes }, 30).tracks
  .map((track) => [track.key, track.events.map((event) => [event.time, event.value, event.was, event.from])]));

// What no command told is put right at the nearest keyframe, on a track of its own when it has none, and stays right
// for the commands after it. A keyframe that agrees adds nothing.
assert.deepEqual(movesWith(
  [line(10, '/api/faders', { ch: 1, level_db: -4 }), line(900, '/api/faders', { ch: 1, level_db: 0 })],
  [keyframe(3, 1200, { ...desk(0), ...router(['b']) }), keyframe(2, 600, { ...desk(-7.5), ...router(['b']) })]
), {
  'console/CH001/fader': [[0, -10, -10, 'keyframe'], [10, -4, -10, 'page'], [600, -7.5, -4, 'keyframe'], [900, 0, -7.5, 'page']],
  'routing/RTR01/source': [[0, 'a', 'a', 'keyframe'], [600, 'b', 'a', 'keyframe']]
});
// A command around the reading of a keyframe explains the difference: just before it (still carried out), or during it.
for (const seconds of [599.5, 602]) {
  const moves = movesWith([line(seconds, '/api/faders', { ch: 1, level_db: -4 })], [keyframe(2, 600, desk(seconds < 600 ? -10 : -4), 3)]);
  assert.deepEqual(moves['console/CH001/fader'].map(([time, value]) => [time, value]), [[0, -10], [seconds, -4]]);
}
// A parameter is put right only when a command named it: the others can show a control that has its own track.
const parameters = (gain) => ({ '/api/params': { params: [{ ...answer.state['/api/params'].params[0], value: gain }] } });
assert.deepEqual(movesWith([], [keyframe(2, 600, parameters(-3))]), {});
assert.deepEqual(movesWith([line(5, '/api/params', { path: 'premix/1/gain', value: -6.004 })], [keyframe(2, 600, parameters(-6)), keyframe(3, 1200, parameters(-3))])['processing/PREMIX01/gain']
  .map(([time, value]) => [time, value]), [[0, 0], [5, -6.004], [1200, -3]]);

// A fader that a surface sets as a parameter moves on its one track, and the event tells who and why.
const withFader = structuredClone(answer);
withFader.state['/api/params'].params.push({ path: 'faders/1/level', label: 'FADERS 1 LEVEL', module: 'faders', kind: 'number', value: -10, set: { path: '/api/faders', body: '{"ch": 1, "level_db": $v}' } });
withFader.events = [
  { ...line(3, '/api/faders', { ch: 1, level_db: -2 }), cause: '/api/snapshot' },
  line(2, '/api/params', { path: 'faders/1/level', value: -8 }, 'console1')
];
const surface = takeOfJournal(withFader, 30);
assert.deepEqual(surface.tracks.map((track) => [track.key, track.events.map((event) => [event.time, event.value, event.from])]),
  [['console/CH001/fader', [[0, -10, 'keyframe'], [2, -8, 'console1'], [3, -2, 'page (/api/snapshot)']]]]);

// The keyframes are listed without their state and read one by one; two parts of one keyframe are one request.
const requests = [];
const read = await readJournal('http://tap', async (address) => {
  const query = new URL(address).search;
  requests.push(query);
  const heads = [2, 2, 3].map((number) => ({ number, tai: tai(600 * number) }));
  return { ok: true, json: async () => (query === '?after=0' ? { events: [], keyframes: heads } : { keyframe: [keyframe(Number(query.at(-1)), 600, desk(-1))] }) };
});
assert.deepEqual(requests, ['?after=0', '?keyframe=2', '?keyframe=3']);
assert.deepEqual(read.keyframes.map((one) => [one.number, !!one.state]), [[2, true], [3, true]]);

// A fade of a snapshot recall is one ramp: where it began, where it ends and how long it takes. What the Tap sets on
// the way is not in the journal.
const ramped = structuredClone(withFader);
const fade = (seconds, body) => ({ ...line(seconds, '/api/params', body, 'tap/snapshot-fade'), cause: '/api/snapshot' });
ramped.events = [fade(10, { path: 'faders/1/level', value: -40, was: -10, 'over_seconds': 6 })];
const rampOf = (journal) => takeOfJournal(journal, 30).tracks[0];
assert.deepEqual(rampOf(ramped).events.slice(1).map(({ time, value, was, over, from }) => [time, value, was, over, from]),
  [[10, -40, -10, 6, 'tap/snapshot-fade (/api/snapshot)']]);
assert.deepEqual([9, 10, 13, 16, 20].map((time) => valueAt(rampOf(ramped), time)), [-10, -10, -25, -40, -40], 'the level on the way');
// A hand, or a newer recall, that takes the fader while it fades ends the ramp where the fader was then.
ramped.events.push(line(13, '/api/faders', { ch: 1, level_db: -12 }));
assert.deepEqual(rampOf(ramped).events.slice(1).map(({ time, value, was, over }) => [time, value, was, over]), [[10, -25, -10, 3], [13, -12, -25, undefined]]);
// A keyframe read while a fader is on its way puts nothing right.
ramped.events.pop();
ramped.keyframes = [keyframe(2, 12, desk(-20.1))];
assert.equal(rampOf(ramped).events.length, 2);

// A journal of an older Tap holds the steps of a fade, twenty a second: they are joined into the same one ramp.
const stepped = structuredClone(withFader);
const step = (seconds, level) => ({ ...line(seconds, '/api/faders', { ch: 1, level_db: level }, 'tap/snapshot-fade'), cause: '/api/snapshot' });
stepped.events = [line(5, '/api/faders', { ch: 1, level_db: -20 }), ...Array.from({ length: 40 }, (_, place) => step(10.05 + place * 0.05, -20 + (place + 1) * 0.5)),
  line(30, '/api/faders', { ch: 1, level_db: -5 })];
assert.deepEqual(rampOf(stepped).events.slice(1).map(({ time, value, was, over }) => [time, value, was, over]),
  [[5, -20, -10, undefined], [10, 0, -20, 2], [30, -5, 0, undefined]]);
// Two commands of a recall are no fade.
stepped.events = [step(10, -3), step(10.05, -4)];
assert.deepEqual(rampOf(stepped).events.slice(1).map(({ time, value, over }) => [time, value, over]), [[10, -3, undefined], [10.05, -4, undefined]]);

// What a module did by itself is listed with the commands that are only read.
const own = takeOfJournal({ ...answer, events: [line(4, '/api/pods', { id: 'POD16', 'by_itself': { keyed: true } }, 'tap/p160')] }, 30);
assert.deepEqual(own.tracks.map((track) => [track.key, track.events.at(-1).value, track.events.at(-1).from]),
  [['system/JOURNAL.PODS/command', '{"id":"POD16","by_itself":{"keyed":true}}', 'tap/p160']]);
console.log('tap journal: passed');

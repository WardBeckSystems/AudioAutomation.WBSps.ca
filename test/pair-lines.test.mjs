/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The A / B key of an equaliser in the command journal: a `use` line becomes the settings that changed (XTM (Ward-Beck XTM console) issue 445). */
import assert from 'node:assert/strict';
import { PAIR_CAUSE, withPairSettings } from '../web/pair-lines.ts';
import { takeOfJournal } from '../web/tap-journal.ts';

const noon = Date.UTC(2026, 11, 31, 12) / 1000;
const tai = (seconds) => (noon + 37 + seconds).toFixed(6);
const line = (seconds, body, path = '/api/racks') => ({ 'n': 0, tai: tai(seconds), path, body, from: 'page' });
const state = () => ({
  '/api/faders': { channels: [{ ch: 7, label: 'KICK', level_db: 0, on: true, aux: [], subs: [], filt_module: 'M462B.17' }] },
  '/api/racks': { racks: { 'M462B.17': { on: true, keyed: false, settings: { lf_gain_db: 3, hf_gain_db: 0 }, pair: { in_use: 'A', made: false, same: false } } } }
});
/** The lines that the follower added, as [seconds, body]. */
const added = (events, from = state()) => withPairSettings(events, from).filter((found) => found.cause === PAIR_CAUSE).map((found) => [Math.round((Number(found.tai) - noon - 37) * 100) / 100, found.body]);

// The first B is a copy of A: nothing changes. Then B is set, and A comes back with what it had.
const events = [
  line(1, { id: 'M462B.17', use: 'B' }),
  line(2, { id: 'M462B.17', settings: { lf_gain_db: -2 } }),
  line(3, { id: 'M462B.17', on: false }),
  line(4, { id: 'M462B.17', use: 'A' }),
  line(5, { id: 'M462B.17', use: 'B' }),
  line(6, { id: 'M462B.17', use: 'B' })
];
assert.deepEqual(added(events), [
  [4, { id: 'M462B.17', settings: { lf_gain_db: 3 } }], [4, { id: 'M462B.17', on: true }],
  [5, { id: 'M462B.17', settings: { lf_gain_db: -2 } }], [5, { id: 'M462B.17', on: false }]
]);
assert.equal(withPairSettings(events, state()).length, events.length + 4, 'each line of the journal stays');
assert.deepEqual(events.map((found) => found.cause), [undefined, undefined, undefined, undefined, undefined, undefined], 'and is not changed');

// COPY: the other letter becomes the setting in use, so the next press changes nothing.
assert.deepEqual(added([
  line(1, { id: 'M462B.17', use: 'B' }), line(2, { id: 'M462B.17', settings: { lf_gain_db: -2 } }),
  line(3, { id: 'M462B.17', copy_to: 'A' }), line(4, { id: 'M462B.17', use: 'A' })
]), []);

// A recall sets both at once, with the letter.
assert.deepEqual(added([line(1, { id: 'M462B.17', pair: { in_use: 'B', A: { lf_gain_db: 6 }, B: { lf_gain_db: -6, module_in: false } } })]), [
  [1, { id: 'M462B.17', settings: { lf_gain_db: 6 } }],
  [1, { id: 'M462B.17', settings: { lf_gain_db: -6 } }], [1, { id: 'M462B.17', on: false }]
]);

// A B from before the journal is not known: no line is made up. Lines out of order are read in the order of their time.
const second = state();
second['/api/racks'].racks['M462B.17'].pair = { in_use: 'B', made: true, same: false };
assert.deepEqual(added([line(1, { id: 'M462B.17', use: 'A' })], second), []);
assert.deepEqual(added([line(3, { id: 'M462B.17', use: 'B' }), line(1, { id: 'M462B.17', settings: { hf_gain_db: 4 } }), line(2, { id: 'M462B.17', use: 'A' })], second),
  [], 'A is not known, and it is as B when B comes back: no line');
assert.deepEqual(added([line(4, { id: 'M462B.17', use: 'B' }), line(1, { id: 'M462B.17', use: 'A' }), line(2, { id: 'M462B.17', settings: { hf_gain_db: 4 } })], second),
  [[4, { id: 'M462B.17', settings: { hf_gain_db: 0 } }]], 'the settings that A got are taken back when B, as it was, comes back');
// A module that the start does not know, another route, and a body that is no object are passed by.
assert.deepEqual(added([line(1, { id: 'M462.3', use: 'B' }), line(2, { ch: 1, use: 'B' }, '/api/faders'), line(3, 'text')]), []);

// In a take: the press is on the track of the journal, and the controls of the strip's equaliser follow it.
const take = takeOfJournal({ file: null, opened: { tai: tai(0) }, state: state(), events }, 30);
const moved = Object.fromEntries(take.tracks.map((track) => [track.key, track.events.map((event) => [event.time, event.value, event.from])]));
assert.deepEqual(moved['console/CH007/equaliser.lf_gain_db'], [[0, 3, 'keyframe'], [2, -2, 'page'], [4, 3, `page (${PAIR_CAUSE})`], [5, -2, `page (${PAIR_CAUSE})`]]);
assert.deepEqual(moved['console/CH007/equaliser.in'].map(([time, value]) => [time, value]), [[0, true], [3, false], [4, true], [5, false]]);
assert.equal(moved['system/JOURNAL.RACKS/command'].filter(([, value]) => /"use"/.test(value)).length, 4, 'each press is there to be read');
assert.equal(moved['console/CH007/equaliser.hf_gain_db'], undefined, 'a control that did not change has no event');
console.log('pair lines: passed');

/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// node test/files.test.mjs
import assert from 'node:assert/strict';
import { formatTimeCode } from '../web/clock.ts';
import { snapshotEvents } from '../web/panels/snapshots.ts';
import { exportFile, fileBase, fromDecisionList, timeCode, toCsv, toDecisionList, toMidi, toOtio, toText } from '../web/export/files.ts';

const event = (number, time, value, was, more = {}) => ({ number, pass: number > 1 ? 1 : 0, time, value, was, from: 'page', ...more });
const track = (device, id, control, kind, events, more = {}) =>
  ({ key: `${device}/${id}/${control}`, address: { device, id, control }, kind, label: '', events, ...more });
const take = {
  format: 'wbs-automation', version: 1, project: 'Show', title: 'Act 1/2', comment: 'first', started: null, frameRate: 30, passes: 1,
  tracks: [
    track('console', 'CH007', 'fader', 'level', [event(1, 0, -10, -10), event(2, 1.5, -6.5, -10, { gesture: 3, over: 0.5 })], { label: '=KICK', unit: 'dB', minimum: -90, maximum: 10 }),
    track('notes', 'NOTE.V1', 'note', 'note', [event(3, 2, 64, null, { over: 0.8 })])
  ],
  markers: [{ time: 1, label: 'VERSE, "A"' }], sets: { DRUMS: ['CH007'] }
};

assert.deepEqual(fromDecisionList(toDecisionList(take)), take, 'the edit decision list comes back as it went');
assert.equal(timeCode(3661.5, 30), '01:01:01:15');
assert.equal(fileBase(take, 2), 'Show - Act 1 2 v2');
assert.equal(exportFile('edl', take).name, 'Show - Act 1 2.edl.jsonl');
assert.match(toCsv(take), /,'=KICK,/);
assert.match(toCsv(take), /00:00:01:15/);
assert.equal(JSON.parse(toOtio(take)).tracks.markers[0].marked_range.start_time.value, 30);
assert.match(toText(take), /000002 {2}00:00:01:15 {2}CH007 +FADER +-10 > -6\.5 dB OVER 0\.5 s {2}"=KICK"/);

const midi = toMidi(take);
assert.equal(new TextDecoder().decode(midi.slice(0, 4)), 'MThd');
let offset = 14, chunks = 0;
while (offset < midi.length) {
  assert.equal(new TextDecoder().decode(midi.slice(offset, offset + 4)), 'MTrk');
  offset += 8 + new DataView(midi.buffer).getUint32(offset + 4);
  chunks += 1;
}
assert.equal(offset, midi.length);
assert.equal(chunks, midi[11]);
assert.equal(chunks, 3);
assert.ok(midi.join(',').includes('144,64,90'), 'the note is on');
assert.ok(!midi.join(',').includes('255,84,5'), 'no time of day: no SMPTE offset');
// 14:03:22.5 UTC (Coordinated Universal Time) at 25 frames: the offset names it, and the time codes of the EDL do too.
const dated = { ...take, started: 20000 * 86400 + 50602.5, frameRate: 25 };
assert.ok(toMidi(dated).join(',').includes(`255,84,5,${1 << 5 | 14},3,22,12,50`));
assert.match(toDecisionList(dated), /"tc":"14:03:24:00"/);
// The offset and the time codes name one frame at each rate, also 29.97, where drop frame skips frames 0 and 1.
const offsetAndTimeCode = (started, frameRate) => {
  const bytes = toMidi({ ...take, started, frameRate });
  const at = bytes.findIndex((byte, place) => byte === 255 && bytes[place + 1] === 84 && bytes[place + 2] === 5);
  const [hours, minutes, seconds, frames] = bytes.slice(at + 3, at + 8);
  const two = (value) => String(value).padStart(2, '0');
  return [hours >> 5, [hours & 31, minutes, seconds, frames].map(two).join(':'), timeCode(0, frameRate, started)];
};
const day = 20000 * 86400;
// Drop frame counts frames from midnight (SMPTE (Society of Motion Picture and Television Engineers) ST 12-1): at 14:03:22.9 the linear timecode of the Tap reads frame 28.
assert.deepEqual(offsetAndTimeCode(day + 50602.9, 29.97), [2, '14:03:22:28', '14:03:22:28']);
assert.deepEqual(offsetAndTimeCode(day + 50602.9, 30000 / 1001), [3, '14:03:22:26', '14:03:22:26']);
assert.deepEqual(offsetAndTimeCode(day + 50460.01, 29.97), [2, '14:01:00:02', '14:01:00:02']);
assert.deepEqual(offsetAndTimeCode(day + 50602.5, 24), [0, '14:03:22:12', '14:03:22:12']);
assert.deepEqual(offsetAndTimeCode(day + 10.999999, 25), [1, '00:00:10:24', '00:00:10:24']);
assert.deepEqual(offsetAndTimeCode(day + 10.999999, 30), [3, '00:00:10:29', '00:00:10:29']);
assert.deepEqual(offsetAndTimeCode(day + 10.9, 60), [3, '00:00:10:27', '00:00:10:54']);
assert.deepEqual(offsetAndTimeCode(-5.5, 25), [1, '00:00:00:00', '00:00:00:00']);
// Take time (no time of day): the files name the frame that the editor shows, with and without drop frame.
for (const frameRate of [29.97, 30000 / 1001]) {
  for (const seconds of [0, 59.9, 60.06, 100, 599.5, 3600, 86_000]) {
    assert.equal(timeCode(seconds, frameRate), formatTimeCode(seconds, frameRate).replace(';', ':'), `${frameRate} at ${seconds}`);
  }
}

const lines = toDecisionList(take).trim().split('\n');
const changedLine = (place, change) => lines.map((line, at) => at === place ? JSON.stringify({ ...JSON.parse(line), ...change }) : line).join('\n');
assert.throws(() => fromDecisionList(''), /empty/);
assert.throws(() => fromDecisionList('not json'), /line 1/);
assert.throws(() => fromDecisionList(changedLine(0, { version: 2 })), /version/);
assert.throws(() => fromDecisionList(changedLine(2, { value: { deep: 1 } })), /line 3/);
assert.throws(() => fromDecisionList(changedLine(2, { device: 'toaster' })), /device/);
assert.throws(() => fromDecisionList(changedLine(2, { id: 'CH999' })), /does not name/);
const talk = track('intercom', 'STN01', 'talk', 'switch', [event(1, 0, false, false)], { momentary: false });
assert.equal(fromDecisionList(toDecisionList({ ...take, tracks: [talk] })).tracks[0].momentary, true, 'a talk key stays momentary');
const snapshots = [{ number: 1, name: 'INTRO', saved_at: 10 }, { number: 2, name: 'SONG', saved_at: 11 }];
const tapBefore = { snapshots, cues: [], cue: 0, recall: null };
const happened = (after) => snapshotEvents(tapBefore, { ...tapBefore, ...after }).map((change) => `${change.address.control} ${change.value}`);
assert.deepEqual(happened({}), []);
assert.deepEqual(happened({ recall: { sequence: 5, number: 2, fade_seconds: 1 } }), ['recall 2 SONG']);
assert.deepEqual(happened({ snapshots: [{ number: 1, name: 'OPEN', saved_at: 10 }, { number: 3, name: 'END', saved_at: 12 }] }),
  ['rename 1 OPEN', 'store 3 END', 'delete 2 SONG']);
console.log('files.test: all pass');

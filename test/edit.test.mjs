/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The hand edits of the tracks: node test/edit.test.mjs
import assert from 'node:assert/strict';
import * as edit from '../web/edit.ts';

let number = 0;
const point = (time, value, extra = {}) => ({ number: ++number, pass: time ? 1 : 0, time, value, was: value, from: 'page', ...extra });
const track = (key, kind, points) => ({
  key, address: { device: 'console', id: key, control: 'fader' }, kind, label: key,
  minimum: kind === 'level' ? -60 : undefined, maximum: kind === 'level' ? 10 : undefined,
  events: points.map(([time, value, extra]) => point(time, value, extra))
});
const shape = (one) => one.events.map((event) => [event.time, event.value]);
const at = (one, ...times) => times.map((time) => edit.valueAt(one, time));
const level = () => track('CH001', 'level', [[0, -10], [2, -5], [4, 8], [8, 0]]);

// Trim: values inside move and clip, both edges keep what was outside.
let tracks = [level()];
let result = edit.trim(tracks, ['CH001'], 3, 6, 5);
assert.equal(result.clipped, 1);
assert.deepEqual(at(tracks[0], 2.5, 3, 4, 6, 8), [-5, 0, 10, 8, 0]);
// Whole take, the start preset too.
tracks = [level()];
edit.trim(tracks, ['CH001'], 0, Infinity, -1);
assert.deepEqual(shape(tracks[0]), [[0, -11], [2, -6], [4, 7], [8, -1]]);
// Preview touches nothing.
tracks = [level()];
const before = structuredClone(tracks);
assert.deepEqual(at(edit.previewTrim(tracks, ['CH001'], 0, Infinity, 1).preview[0], 0), [-9]);
assert.deepEqual(tracks, before);

// A ramp cut by an edge keeps its slope outside the range.
tracks = [track('CH001', 'level', [[0, 0], [2, -8, { over: 4, was: 0 }]])];
edit.trim(tracks, ['CH001'], 3, 5, 1);
assert.deepEqual(at(tracks[0], 2.5, 3, 4, 5, 5.5, 7), [-1, -1, -3, -6, -7, -8]);

tracks = [level()];
edit.clearRange(tracks, ['CH001'], 1, 5);
assert.deepEqual(shape(tracks[0]), [[0, -10], [5, 8], [8, 0]]);

tracks = [level()];
edit.extract(tracks, ['CH001'], 3, 6);
assert.deepEqual(shape(tracks[0]), [[0, -5], [4, 8]]);

const pair = () => [level(), track('CH002', 'level', [[0, -20], [5, -30]])];
tracks = pair();
edit.copy(tracks, 'CH001', ['CH002'], 3, 6);
assert.deepEqual(at(tracks[1], 0, 3, 4, 6, 9), [-20, -5, 8, -30, -30]);
tracks = pair();
edit.swap(tracks, ['CH001', 'CH002'], 0, Infinity);
assert.deepEqual(shape(tracks[0]), [[0, -20], [5, -30]]);
assert.deepEqual(shape(tracks[1]), shape(level()));

tracks = [level()];
const take = { tracks: [track('CH001', 'level', [[0, -40], [3, -30]]), track('CH009', 'level', [[0, 1], [3, 2]])] };
edit.merge(tracks, take, ['CH001', 'CH009'], 2, 5);
assert.deepEqual(at(tracks[0], 1, 2, 3, 5), [-10, -40, -30, 8]);
assert.deepEqual(at(tracks[1], 0, 2, 3, 5), [1, 1, 2, 1]);

tracks = [level()];
edit.splice(tracks, ['CH001'], 2, 4, 10);
assert.deepEqual(at(tracks[0], 9, 10, 11.9, 12), [0, -5, -5, 0]);

tracks = [level()];
edit.shift(tracks, ['CH001'], 2, 5, 3);
assert.deepEqual(at(tracks[0], 2, 3, 4, 5, 8), [-10, -5, -5, 8, 0]);

tracks = [level()];
edit.cutTime(tracks, ['CH001'], 1, 5);
assert.deepEqual(shape(tracks[0]), [[0, -10], [1, 8], [4, 0]]);
tracks = [level()];
edit.insertTime(tracks, ['CH001'], 3, 10);
assert.deepEqual(shape(tracks[0]), [[0, -10], [2, -5], [14, 8], [18, 0]]);

tracks = [track('CH001', 'level', [[0, 0], ...[1, 1.02, 1.04, 1.2, 1.21].map((time, position) => [time, position + 1, { gesture: 1 }])])];
result = edit.thin(tracks, ['CH001'], 0, Infinity);
assert.equal(result.removed, 2);
assert.deepEqual(shape(tracks[0]), [[0, 0], [1, 1], [1.2, 4], [1.21, 5]]);

// Notes are separate things: no held values are added at the edges.
tracks = [track('NOTE.V1', 'note', [[0, null], [1, 60], [3, 60]])];
edit.clearRange(tracks, ['NOTE.V1'], 0.5, 2);
assert.deepEqual(shape(tracks[0]), [[0, null], [3, 60]]);

assert.throws(() => edit.clearRange([level()], ['CH001'], 4, 4), /TO NOT AFTER FROM/);
assert.throws(() => edit.swap([level()], ['CH001'], 0, 1), /SELECT TWO/);
assert.throws(() => edit.splice([level()], ['CH001'], 0, Infinity, 1), /NEEDS FROM AND TO/);

console.log('edit: all pass');

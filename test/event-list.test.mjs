/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The logic of the EDL (edit decision list): node test/event-list.test.mjs
import assert from 'node:assert/strict';
import { addEvent, buildLines, changeLines, countUntil, deleteLines, parseTime, parseValue } from '../web/panels/event-list.ts';

const event = (number, pass, time, value, was) => ({ number, pass, time, value, was, from: 'tap' });
const fader = () => ({
  key: 'console/CH001/fader', address: { device: 'console', id: 'CH001', control: 'fader' }, kind: 'level', label: 'KICK',
  minimum: -90, maximum: 10, events: [event(1, 0, 0, -10, -10), event(2, 1, 5, -6, -10), event(4, 1, 8, -3, -6)]
});
const mute = () => ({
  key: 'intercom/STN01/talk', address: { device: 'intercom', id: 'STN01', control: 'talk' }, kind: 'switch', label: '',
  events: [event(3, 0, 6, false, false)]
});

const tracks = [fader(), mute()];
const lines = buildLines(tracks);
assert.deepEqual(lines.map((line) => line.event.number), [1, 2, 3, 4]);
assert.equal(buildLines(tracks, new Set(['intercom'])).length, 1);
assert.equal(countUntil(lines, 5), 2);
assert.equal(countUntil(lines, -1), 0);

assert.equal(parseTime('00:01:02:15', 30), 62.5);
assert.equal(parseTime('1:30', 30), 90);
assert.equal(parseTime('12.5', 30), 12.5);
assert.equal(parseTime('14:00:01', 30, '14:00:00:00'), 1);
assert.equal(parseTime('CH001', 30), null);
assert.equal(parseTime('012', 30), null);
assert.equal(parseValue('99', tracks[0]), 10);
assert.equal(parseValue('on', tracks[1]), true);
assert.equal(parseValue('loud', tracks[0]), undefined);

// A move past a later one: time order and `was` follow.
changeLines(tracks, new Set(['console/CH001/fader#2']), { time: 9, value: '-1' });
assert.deepEqual(tracks[0].events.map((one) => [one.number, one.time, one.was, one.value]), [[1, 0, -10, -10], [4, 8, -10, -3], [2, 9, -3, -1]]);

assert.equal(addEvent(tracks, { passes: 2 }, 'console/CH001/fader', 1, '-20'), 'console/CH001/fader#5');
assert.deepEqual(tracks[0].events.map((one) => one.number), [1, 5, 4, 2]);
assert.equal(tracks[0].events[2].was, -20);
assert.equal(addEvent(tracks, { passes: 2 }, 'console/CH001/fader', 1, 'loud'), null);

// The start preset stays while its track has moves; a whole track chosen goes.
deleteLines(tracks, new Set(['console/CH001/fader#1', 'console/CH001/fader#5']));
assert.deepEqual(tracks[0].events.map((one) => one.number), [1, 4, 2]);
deleteLines(tracks, new Set(['intercom/STN01/talk#3']));
assert.equal(tracks.length, 1);

// 100,000 events in order.
const long = fader();
long.events = Array.from({ length: 100000 }, (unused, place) => event(place + 1, 1, place / 100, 0, 0));
const before = performance.now();
assert.equal(buildLines([long, mute()]).length, 100001);
console.log(`event-list: pass (100,000 lines built in ${Math.round(performance.now() - before)} milliseconds)`);

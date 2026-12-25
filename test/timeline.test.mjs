/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
import assert from 'node:assert/strict';
import { acrossToTime, applyStroke, filterTracks, moveEvent, rowsInSight, zoomAbout } from '../web/panels/timeline.ts';

const event = (number, time, value) => ({ number, pass: 0, time, value, was: value, from: 'tap' });
const events = [event(1, 0, -10), event(2, 2, -6), event(3, 8, -3)];

/* The time under the pointer stays put while zooming. */
const view = { start: 10, scale: 40 };
assert.equal(acrossToTime(zoomAbout(view, 200, 2), 200), acrossToTime(view, 200));

assert.deepEqual(rowsInSight(100, 200, 44, 500), [2, 7]);

/* A stroke replaces what lies under it and gives the control back what it held. */
const drawn = applyStroke(events, [{ time: 1, value: -20 }, { time: 3, value: -30 }], { number: 10, pass: 1, gesture: 4 }, 3);
assert.deepEqual(drawn.map((one) => [one.time, one.value]), [[0, -10], [1, -20], [3, -30], [3, -6], [8, -3]]);
assert.equal(drawn[4].was, -6);
assert.equal(events.length, 3);

/* Nothing is dragged before the start preset, and the order is kept. */
assert.deepEqual(moveEvent(events, 3, -5, -1).map((one) => one.number), [1, 3, 2]);
assert.equal(moveEvent(events, 1, 5, -2)[0].time, 0);

const track = (device, id, label) => ({ address: { device, id, control: 'fader' }, label });
const tracks = [track('console', 'CH001', 'KICK'), track('routing', 'RTR01', 'PROGRAM')];
assert.equal(filterTracks(tracks, 'all', 'kick fad').length, 1);
assert.equal(filterTracks(tracks, 'routing', 'kick').length, 0);

console.log('timeline: passed');

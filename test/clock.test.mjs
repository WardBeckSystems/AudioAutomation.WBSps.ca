/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** Test of the clock: time code text, registers, local zero, and the clock against a made-up SPROCKETS (no network). */
import assert from 'node:assert/strict';
import {
  DROP_FRAME_RATE, FRAME_RATES, NON_DROP_FRAME_RATE, createClock, emptyRegisters, formatTimeCode, fromLocalTime,
  parseTimeCode, recallRegister, storeRegister, toLocalTime
} from '../web/clock.ts';

// Drop frame: the labels around a dropped minute and a tenth minute.
const dropped = (frame) => formatTimeCode(frame / NON_DROP_FRAME_RATE, DROP_FRAME_RATE);
assert.equal(dropped(1799), '00:00:59;29');
assert.equal(dropped(1800), '00:01:00;02');
assert.equal(dropped(17982), '00:10:00;00');
assert.equal(parseTimeCode('00:01:00;00', DROP_FRAME_RATE), null);
assert.equal(formatTimeCode(3600, DROP_FRAME_RATE), '01:00:00;00');
assert.equal(formatTimeCode(3600, NON_DROP_FRAME_RATE), '00:59:56:12');
assert.equal(formatTimeCode(-1.5, 30), '-00:00:01:15');
assert.equal(parseTimeCode('00:00:01:24', 24), null);
assert.equal(parseTimeCode('words', 25), null);
// Each frame label of an hour reads back as itself, at each rate.
for (const { rate } of FRAME_RATES) {
  for (let frame = 0; frame < 110000; frame += 1) {
    const label = formatTimeCode(frame / (rate === DROP_FRAME_RATE ? NON_DROP_FRAME_RATE : rate), rate);
    assert.equal(formatTimeCode(parseTimeCode(label, rate), rate), label);
  }
}

const registers = storeRegister(emptyRegisters(), 8, 12.5);
assert.equal(registers.length, 8);
assert.equal(recallRegister(registers, 8), 12.5);
assert.equal(recallRegister(registers, 1), null);
assert.deepEqual(storeRegister(registers, 9, 1), registers);
assert.equal(fromLocalTime(toLocalTime(20, 5), 5), 20);
assert.equal(toLocalTime(20, null), 20);

// The clock.
let now = 100;
let reply = null;
const tasks = [];
const warnings = [];
console.warn = (text) => warnings.push(text);
const clock = createClock('http://tap.invalid', {
  fetch: async () => {
    if (!reply) throw new Error('missed');
    return { ok: true, json: async () => reply };
  },
  now: () => now,
  every: (milliseconds, task) => { tasks.push(task); return () => {}; }
});
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Passes `seconds`, then one poll that finds SPROCKETS at `timeOfDay` seconds (null: no answer). */
const step = async (seconds, timeOfDay, state = 'roll') => {
  now += seconds;
  reply = timeOfDay === null ? null : { sod: timeOfDay * 48000, lock: true, state };
  tasks[0]();
  await settle();
};
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-6, `${value} is not ${expected}`);
await settle();

assert.equal(clock.source, 'page');
clock.locate(10);
clock.play();
await step(1, null);
near(clock.time, 11);
await step(0, 86399);          // joins without a jump
assert.equal(clock.source, 'sprockets');
near(clock.time, 11);
await step(2, 1);              // over midnight: no step
near(clock.time, 13);
assert.equal(clock.discontinuity, null);
await step(1, null);           // flywheel
assert.equal(clock.source, 'sprockets');
near(clock.time, 14);
await step(2, null);
assert.equal(clock.source, 'page');
near(clock.time, 16);
await step(0, 4);              // back again, in step
near(clock.time, 16);
await step(1, 4.9);            // a little late: held, never back
assert.ok(clock.time >= 16);
await step(1, 6);
near(clock.time, 18);
await step(1, 100);            // forward step: followed and told
near(clock.time, 112);
assert.ok(clock.discontinuity.seconds > 0);
await step(1, 50);             // back step: not followed, told
near(clock.time, 113);
assert.ok(clock.discontinuity.seconds < 0);
assert.equal(warnings.length, 2);
await step(1, 51);
near(clock.time, 114);
await step(1, 999, 'off');     // not rolling: the page's own clock
assert.equal(clock.source, 'page');
near(clock.time, 115);
clock.stop();
await step(5, 60);
near(clock.time, 115);
clock.locate(3);
near(clock.time, 3);
assert.equal(clock.running, false);
clock.frameRate = 25;
clock.frameRate = 17;
assert.equal(clock.frameRate, 25);
assert.equal(clock.timeCode(clock.time), '00:00:03:00');
clock.dispose();
console.log('clock: pass');

// The time of day of take second 0: by SPROCKETS when it rolls (the date from the machine), else by the machine.
{
  const midnight = 1_800_000 * 86400;
  let wallNow = midnight + 36000;
  const dated = createClock('http://tap.invalid', {
    fetch: async () => {
      if (!reply) throw new Error('missed');
      return { ok: true, json: async () => reply };
    },
    now: () => now,
    wall: () => wallNow,
    every: (milliseconds, task) => { tasks.push(task); return () => {}; }
  });
  const poll = tasks.at(-2);
  reply = null;
  await settle();
  dated.locate(10);
  dated.play();
  near(dated.zeroTimeOfDay, midnight + 35990);
  reply = { sod: 36002 * 48000, lock: true, state: 'roll' };
  poll();
  await settle();
  near(dated.zeroTimeOfDay, midnight + 35992);   // SPROCKETS is 2 seconds ahead of this machine
  dated.stop();
  dated.play();
  assert.equal(dated.zeroTimeOfDay, null, 'SPROCKETS rolls, but has not answered since play');
  // Over midnight: second 0 was on the day before.
  wallNow = midnight + 4;
  poll();
  reply = { sod: 4 * 48000, lock: true, state: 'roll' };
  await settle();
  poll();
  await settle();
  assert.ok(dated.zeroTimeOfDay < midnight && dated.zeroTimeOfDay > midnight - 100, String(dated.zeroTimeOfDay));
  dated.dispose();
  console.log('clock, time of day: pass');
}

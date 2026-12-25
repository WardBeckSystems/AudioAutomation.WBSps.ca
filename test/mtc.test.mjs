import assert from 'node:assert/strict';
import test from 'node:test';
import { fullFrame, quarterFrame, generateTimeCode } from '../web/mtc.ts';
import { formatTimeCode } from '../web/clock.ts';

test('a full frame and the eight quarter frames carry the time code', () => {
  assert.deepEqual(fullFrame('01:02:03:04', 25), [0xf0, 0x7f, 0x7f, 1, 1, (1 << 5) | 1, 2, 3, 4, 0xf7]);
  const data = [0, 1, 2, 3, 4, 5, 6, 7].map((piece) => quarterFrame(piece, '17:45:30:21', 30)[1]);
  assert.deepEqual(data, [0x05, 0x11, 0x2e, 0x31, 0x4d, 0x52, 0x61, 0x77]);
});

test('running time sends quarter frames ahead, four to a frame, and no message twice', () => {
  const listeners = [];
  const clock = { time: 0, running: true, frameRate: 25, timeCode: (seconds) => formatTimeCode(seconds, 25), subscribe: (listener) => { listeners.push(listener); return () => {}; } };
  const sent = [];
  generateTimeCode(clock, { send: (data) => sent.push(data) }, () => 0);
  for (let step = 1; step <= 25; step++) { clock.time = step * 0.04; listeners.forEach((listener) => listener()); }
  const quarters = sent.filter((data) => data[0] === 0xf1);
  assert.equal(sent.length - quarters.length, 1);
  assert.equal(quarters.length, 111);
  assert.deepEqual(quarters.slice(0, 16).map((data) => data[1] >> 4), [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7]);
  clock.running = false;
  listeners.forEach((listener) => listener());
  assert.equal(sent.at(-1)[0], 0xf0);
});

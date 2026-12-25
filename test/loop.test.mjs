import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoop } from '../web/loop.ts';

const clock = () => {
  const listeners = [];
  const made = {
    time: 0, running: true,
    subscribe: (listener) => { listeners.push(listener); return () => {}; },
    locate: (time) => { made.time = time; listeners.forEach((listener) => listener()); },
    run: (time) => made.locate(time)
  };
  return made;
};

test('reaching OUT goes back to IN, and a jump past the loop does not', () => {
  const time = clock();
  const loop = createLoop(time);
  loop.setIn(2);
  loop.setOut(4);
  loop.on = true;
  time.run(3.96);
  time.run(3.99);
  time.run(4.03);
  assert.equal(time.time, 2);
  time.run(20);
  assert.equal(time.time, 20);
});

test('the points never cross', () => {
  const loop = createLoop(clock());
  loop.setOut(5);
  assert.deepEqual([loop.from, loop.to, loop.ready], [0, 5, true]);
  loop.setIn(8);
  assert.deepEqual([loop.from, loop.to, loop.ready], [8, null, false]);
});

/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The ticker: a stand-in worker beats for the page; without one, or when it fails, the page's own timer does. */
import assert from 'node:assert/strict';
import test from 'node:test';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
/** A new copy of the module, as a page that is loaded has it. */
const load = (name) => import(`../web/ticker.ts?${name}`);

test('the worker beats, one beat at a time, and a stopped task is not run again', async (context) => {
  const orders = [];
  let worker;
  globalThis.Worker = class { constructor() { worker = this; } postMessage(order) { orders.push(order); } terminate() { orders.push('terminated'); } };
  context.after(() => { delete globalThis.Worker; });
  const { every } = await load('worker');
  let first = 0, second = 0;
  const stop = every(250, () => { first++; });
  const stopSecond = every(40, () => { second++; if (second === 1) throw new Error('a task that fails'); });
  assert.deepEqual(orders.splice(0), [{ start: 1, milliseconds: 250 }, { start: 2, milliseconds: 40 }]);
  worker.onmessage({ data: 1 });
  assert.throws(() => worker.onmessage({ data: 2 }));
  assert.deepEqual([first, second], [1, 1]);
  assert.deepEqual(orders.splice(0), [{ done: 1 }, { done: 2 }], 'a task that fails is asked for again');
  stop();
  worker.onmessage({ data: 1 });
  assert.equal(first, 1);
  assert.deepEqual(orders.splice(0), [{ stop: 1 }, { done: 1 }]);
  // The worker cannot be loaded: the page goes on by itself.
  worker.onerror();
  await sleep(120);
  assert.ok(second > 1);
  stopSecond();
  const before = second;
  await sleep(100);
  assert.equal(second, before);
});

test('with no worker the page uses its own timer', async () => {
  const { every } = await load('alone');
  let count = 0;
  const stop = every(10, () => { count++; });
  await sleep(100);
  stop();
  assert.ok(count > 2);
});

test('the worker gives no second beat before the page has done the first', async (context) => {
  const beats = [];
  globalThis.self = { postMessage: (number) => beats.push(number) };
  context.after(() => { delete globalThis.self; });
  await import('../web/ticker-worker.ts');
  const say = (data) => globalThis.self.onmessage({ data });
  say({ start: 7, milliseconds: 5 });
  await sleep(60);
  assert.deepEqual(beats, [7]);
  say({ done: 7 });
  await sleep(60);
  assert.deepEqual(beats, [7, 7]);
  say({ stop: 7 });
  await sleep(40);
  assert.deepEqual(beats, [7, 7]);
});

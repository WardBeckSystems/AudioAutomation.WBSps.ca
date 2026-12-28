/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** Two windows: one time code, one that plays. The windows are two sessions joined by a wire in memory. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChaseClock, createPlayer, createStore } from '../sdk/index.ts';
import { linkWindows } from '../web/link.ts';
import { memorySource } from '../sdk/examples/memory-source.mjs';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function wires() {
  const ends = [];
  return () => {
    const end = {
      onmessage: null,
      postMessage(message) {
        const data = structuredClone(message);
        for (const other of ends) if (other !== end) queueMicrotask(() => other.onmessage?.({ data }));
      }
    };
    ends.push(end);
    return end;
  };
}

function editorWindow(wire) {
  const desk = memorySource();
  const store = createStore();
  const inner = createChaseClock();
  const link = linkWindows(inner, store, wire());
  const player = createPlayer(store, link.clock, [desk]);
  link.join(player);
  desk.start((change) => player.incoming(change));
  return { desk, store, player, clock: link.clock, link, close() { link.leave(); inner.dispose(); } };
}

test('the linked clock passes on the time of day', () => {
  const inner = createChaseClock();
  Object.defineProperty(inner, 'zeroTimeOfDay', { get: () => 5000, configurable: true });
  const link = linkWindows(inner, createStore(), wires()());
  try {
    assert.equal(link.clock.zeroTimeOfDay, 5000);
  } finally {
    link.leave();
    inner.dispose();
  }
});

test('two windows share the time code and only the leading one plays', async () => {
  const wire = wires();
  const first = editorWindow(wire);
  const second = editorWindow(wire);
  try {
    first.player.recording = true;
    await sleep(100);
    first.desk.move('CH001', -3);
    await sleep(700);
    first.player.halt();
    await sleep(500);
    assert.equal(second.player.following, true);
    assert.equal(second.store.tracks().length, 1, 'the take reaches the other window');
    assert.ok(Math.abs(second.clock.time - first.clock.time) < 0.02);

    first.clock.locate(0);
    first.player.run();
    await sleep(600);
    assert.equal(second.clock.running, true);
    assert.ok(Math.abs(second.clock.time - first.clock.time) < 0.1);
    assert.equal(first.desk.level('CH001'), -3);
    assert.equal(second.desk.level('CH001'), -10, 'a follower drives nothing');
    first.player.halt();
    await sleep(50);
    assert.equal(second.clock.running, false);

    second.clock.locate(5);
    await sleep(50);
    assert.equal(second.link.leading, true);
    assert.equal(first.player.following, true);
    assert.ok(Math.abs(first.clock.time - 5) < 0.01);

    /* A third window opens: it takes the time of the leader. */
    const third = editorWindow(wire);
    await sleep(500);
    assert.ok(Math.abs(third.clock.time - 5) < 0.01);
    third.close();
  } finally {
    first.close();
    second.close();
  }
});

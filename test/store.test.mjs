/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
import assert from 'node:assert/strict';
import { createStore } from '../web/store.ts';

const fader = (value, was, id = 'CH001') =>
  ({ address: { device: 'console', id, control: 'fader' }, kind: 'level', value, was, from: 'tap' });
const KEY = 'console/CH001/fader';
const times = (store) => store.track(KEY).events.map((event) => [event.time, event.value]);
const settle = (milliseconds = 0) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// The start of a take is noted once, in the first pass of an empty take, and goes with that pass.
{
  const store = createStore();
  store.setStart(1000, 25);
  assert.equal(store.take().started, null, 'not without a pass');
  store.beginPass();
  store.setStart(1000, 25);
  store.commitPass();
  assert.equal(store.take().started, null, 'a pass that kept nothing notes nothing');
  store.beginPass();
  store.setStart(1000, 25);
  store.record(fader(-6, -10), 1);
  store.abortPass();
  assert.deepEqual([store.take().started, store.take().frameRate], [null, 30]);
  store.beginPass();
  store.setStart(1000, 25);
  store.setStart(2000, 24);
  store.record(fader(-6, -10), 1);
  store.commitPass();
  assert.deepEqual([store.take().started, store.take().frameRate], [1000, 25]);
  store.beginPass();
  store.setStart(3000, 24);
  store.record(fader(-3), 2);
  store.commitPass();
  assert.equal(store.take().started, 1000);
  store.undo();
  store.undo();
  assert.deepEqual([store.take().started, store.take().frameRate], [null, 30]);
  store.redo();
  assert.deepEqual([store.take().started, store.take().frameRate], [1000, 25]);
}

// A take that already holds moves takes no start: their times were counted from another second 0.
{
  const store = createStore();
  store.beginPass();
  store.record(fader(-6, -10), 1);
  store.commitPass();
  store.beginPass();
  store.setStart(1000, 25);
  store.commitPass();
  assert.equal(store.take().started, null);
}

// A marker stays when its pass keeps nothing else, is thrown away or is undone, and so does the start it counts from.
{
  const store = createStore();
  store.beginPass();
  store.setStart(1000, 25);
  store.addMarker({ time: 1, label: 'CUE 1' });
  store.commitPass();
  assert.deepEqual([store.take().started, store.take().markers.length, store.take().passes], [1000, 1, 0]);
  for (const end of ['abortPass', 'commitPass']) {
    const other = createStore();
    other.beginPass();
    other.setStart(1000, 25);
    other.record(fader(-6, -10), 1);
    other.addMarker({ time: 1, label: 'CUE 1' });
    other[end]();
    other.undo();
    assert.deepEqual([other.take().started, other.take().markers.length], [1000, 1], end);
  }
}

{
  const store = createStore();
  let notices = 0;
  store.subscribe(() => notices++);
  assert.equal(store.record(fader(-10, -10), 1), null);
  assert.equal(store.tracks().length, 0);
  store.record(fader(-6, -10), 1);
  store.record(fader(-3), 2);
  store.record(fader(-1), 4);
  assert.equal(store.record(fader(-1), 5), null);
  assert.deepEqual(times(store), [[0, -10], [1, -6], [2, -3], [4, -1]]);
  assert.deepEqual([0, 1.5, 2, 99].map((time) => store.valueAt(KEY, time)), [-10, -6, -3, -1]);
  await settle();
  assert.equal(notices, 1);

  // A pass replaces the stretch it writes over; playback keeps reading the old list.
  const original = times(store);
  store.beginPass();
  store.record(fader(-20), 0.5);
  store.record(fader(-21), 3);
  assert.deepEqual(times(store), [[0, -10], [0.5, -20], [3, -21], [4, -1]]);
  assert.equal(store.track(KEY).events[3].was, -21);
  assert.equal(store.valueAt(KEY, 2.5), -3);
  store.record(fader(0, 5, 'CH002'), 3);
  store.abortPass();
  assert.deepEqual(times(store), original);
  assert.equal(store.tracks().length, 1);
  assert.equal(store.take().passes, 0);

  // An unchanged first write still claims its stretch.
  store.beginPass();
  assert.equal(store.record(fader(-6), 1.5), null);
  assert.equal(store.record(fader(-6), 4.5), null);
  store.commitPass();
  assert.deepEqual(times(store), [[0, -10], [1, -6]]);
  assert.equal(store.undo(), 'PASS 1');
  assert.deepEqual(times(store), original);
  assert.equal(store.take().passes, 0);
  assert.equal(store.redo(), 'PASS 1');
  assert.deepEqual(times(store), [[0, -10], [1, -6]]);
  store.undo();

  // A released control keeps what lies between its touches.
  store.beginPass();
  store.record(fader(-30), 0.5);
  store.endStretch(KEY);
  store.record(fader(-31), 3);
  store.commitPass();
  assert.deepEqual(times(store), [[0, -10], [0.5, -30], [1, -6], [2, -3], [3, -31], [4, -1]]);
  store.undo();

  store.edit('TRIM', (tracks, take) => {
    for (const event of tracks[0].events) event.value += 1;
    take.markers.push({ time: 2, label: 'VERSE' });
    take.sets.DRUMS = [KEY];
  });
  assert.deepEqual(times(store), [[0, -9], [1, -5], [2, -2], [4, 0]]);
  assert.equal(store.undo(), 'TRIM');
  assert.deepEqual(times(store), original);
  assert.deepEqual([store.take().markers, store.take().sets], [[], {}]);

  store.clear();
  assert.equal(store.tracks().length, 0);
  store.undo();
  assert.deepEqual(times(store), original);

  // A pass that writes nothing is not counted; writing after an undo leaves the redo and undo lists whole.
  store.beginPass();
  store.commitPass();
  assert.equal(store.take().passes, 0);
  store.record(fader(-40), 6);
  store.edit('TRIM', (tracks) => { tracks[0].events[0].value = -12; });
  store.undo();
  store.record(fader(-41), 7);
  assert.equal(store.undo(), null);
  assert.deepEqual(times(store).slice(-2), [[6, -40], [7, -41]]);

  const copy = createStore();
  copy.load(JSON.parse(JSON.stringify(store.take())));
  assert.deepEqual(copy.take(), store.take());
  assert.throws(() => copy.load({}));
}

{
  const store = createStore();
  const started = performance.now();
  store.beginPass();
  for (let number = 0; number < 100_000; number++) store.record(fader(number % 50, -1, `CH${number % 4}`), number / 100);
  store.commitPass();
  for (let number = 0; number < 100_000; number++) store.valueAt('console/CH1/fader', number / 100);
  const recorded = performance.now();
  store.edit('TRIM', (tracks) => { tracks[0].events[5].value = 7; });
  store.undo();
  console.log(`100,000 events: record and look up ${Math.round(recorded - started)} milliseconds, `
    + `edit and undo ${Math.round(performance.now() - recorded)} milliseconds`);
}

// The journal, against a small stand-in for IndexedDB.
{
  const stores = new Map();
  const request = (result) => {
    const made = { result };
    queueMicrotask(() => made.onsuccess?.());
    return made;
  };
  const objectStore = (name) => {
    const records = stores.get(name);
    return {
      put: (value, key) => records.set(JSON.stringify(key), structuredClone(value)),
      get: (key) => request(records.get(JSON.stringify(key))),
      getAll: () => request([...records.values()].map((value) => structuredClone(value))),
      delete(key) {
        if (!key.lower) return records.delete(JSON.stringify(key));
        for (const held of [...records.keys()]) {
          const [track, number] = JSON.parse(held);
          if (track === key.lower[0] && number >= key.lower[1]) records.delete(held);
        }
      }
    };
  };
  const database = {
    createObjectStore: (name) => stores.set(name, new Map()),
    transaction: () => {
      const transaction = { objectStore };
      setTimeout(() => transaction.oncomplete?.());
      return transaction;
    }
  };
  globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
  globalThis.indexedDB = {
    open() {
      const made = { result: database };
      queueMicrotask(() => {
        if (!stores.size) made.onupgradeneeded();
        made.onsuccess();
      });
      return made;
    }
  };

  const first = createStore();
  await settle();
  for (let number = 0; number < 2500; number++) first.record(fader(number, -1), number);
  first.record(fader(1, 0, 'CH002'), 1);
  first.edit('TITLE', (tracks, take) => { take.title = 'SHOW'; });
  await settle(1000);
  const second = createStore();
  await settle(10);
  assert.deepEqual(second.take(), first.take());

  second.clear();
  await settle(1000);
  const third = createStore();
  await settle(10);
  assert.equal(third.tracks().length, 0);
  assert.equal(stores.get('chunks').size, 0);
}
console.log('store: passed');

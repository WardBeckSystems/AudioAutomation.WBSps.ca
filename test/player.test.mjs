/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The player against the store and a small clock and source: passes, echo, holds, return, safes, talk and trim. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createPlayer } from '../web/player.ts';
import { createStore } from '../web/store.ts';

mock.timers.enable({ apis: ['setTimeout', 'Date'] });

const makeClock = () => {
  let listener = () => {};
  const clock = {
    time: 0,
    running: false,
    play() { clock.running = true; listener(); },
    stop() { clock.running = false; listener(); },
    locate(seconds) { clock.time = seconds; listener(); },
    subscribe(added) { listener = added; return () => {}; },
    /** Runs to a time in ticks of this length. */
    to(seconds, tick = 0.1) {
      while (clock.time < seconds - 1e-9) {
        const next = Math.min(seconds, clock.time + tick);
        const passed = Math.round((next - clock.time) * 1000);
        clock.time = next;
        mock.timers.tick(passed);
        if (clock.running) listener();
      }
    }
  };
  return clock;
};

const address = (control) => ({ device: 'console', id: 'CH001', control });
const fader = 'console/CH001/fader';
const move = (value, was, control = 'fader', extra = {}) =>
  ({ address: address(control), kind: 'level', value, was, from: 'tap', minimum: -80, maximum: 10, ...extra });

const points = (store, key = fader) =>
  store.track(key).events.map((event) => [Math.round(event.time * 100) / 100, event.value]);

const make = () => {
  const store = createStore();
  const clock = makeClock();
  const applied = [];
  const source = {
    name: 'console', device: 'console', online: true,
    start() {}, stop() {}, present: () => [],
    apply(target, value) { applied.push([target.control, value]); return Promise.resolve(true); }
  };
  return { store, clock, applied, player: createPlayer(store, clock, [source]) };
};

/** A take: -10 at second 0, -6 at second 2, -20 at second 6. */
const recordedTake = (world) => {
  const { player, clock } = world;
  player.recording = true;
  clock.to(2);
  player.incoming(move(-6, -10));
  clock.to(6);
  player.incoming(move(-20, -6));
  player.setMode([fader], 'every', 'latch');
  clock.to(8);
  player.halt();
  player.recording = false;
  player.setMode('all', 'every', 'touch');
};

// A mode set for controls with no track and no run yet: it shows as set, and a later column press or SET ALL ends it.
{
  const world = make();
  const present = ['mute', 'solo'].map((control) => ({ address: address(control), kind: 'switch', value: false, from: 'tap' }));
  const player = createPlayer(world.store, world.clock, [{ device: 'console', present: () => present }]);
  const [cut, solo] = ['console/CH001/mute', 'console/CH001/solo'];
  assert.equal(player.mode(solo), 'latch', 'a soft switch, not a fader');
  player.setMode([cut, solo], 'every', 'write');
  player.setMode('all', 'cut', 'off');
  assert.equal(player.mode(cut), 'off');
  assert.equal(player.mode(solo), 'write');
  player.setMode('all', 'soft-switch', 'read');
  assert.equal(player.mode(solo), 'read');
}

// Recording on starts the clock; a move starts a track, which stays where it was left; halt keeps, abort does not.
{
  const world = make();
  const { player, clock, store, applied } = world;
  player.recording = true;
  assert.ok(clock.running && store.passOpen);
  clock.to(1);
  player.incoming(move(-6, -10));
  assert.ok(player.writing(fader));
  clock.to(3);
  assert.ok(!player.writing(fader), 'quiet ends the touch');
  assert.equal(applied.length, 0, 'a new track is not sent back');
  player.halt();
  assert.ok(!clock.running && !store.passOpen);
  assert.deepEqual(points(store), [[0, -10], [1, -6]]);
  player.incoming(move(-3, -6));
  assert.ok(clock.running, 'a move while armed starts the clock');
  player.abort();
  assert.deepEqual(points(store), [[0, -10], [1, -6]]);
}

// Two touches in one TOUCH pass keep what lies between them; a late report is stamped earlier.
{
  const world = make();
  recordedTake(world);
  const { player, clock, store } = world;
  clock.locate(0);
  player.recording = true;
  clock.to(1);
  player.incoming(move(0, -10));
  clock.to(4);
  player.incoming(move(3, -6, 'fader', { delay: 0.25 }));
  clock.to(5);
  player.halt();
  assert.deepEqual(points(store), [[0, -10], [1, 0], [1.5, -10], [2, -6], [3.75, 3], [4.5, -6], [6, -20]]);
}

// LATCH holds its value up to the stop and takes out what was there.
{
  const world = make();
  recordedTake(world);
  const { player, clock, store } = world;
  clock.locate(1);
  player.setMode('all', 'fader', 'latch');
  player.recording = true;
  player.incoming(move(-1, -10));
  clock.to(7);
  player.halt();
  assert.deepEqual(points(store), [[0, -10], [1, -1]]);
}

// Playback is not recorded again, and its echo is not a change.
{
  const world = make();
  recordedTake(world);
  const { player, clock, store, applied } = world;
  const kept = points(store);
  clock.locate(0);
  applied.length = 0;
  player.recording = true;
  clock.to(2.2);
  assert.deepEqual(applied.at(-1), ['fader', -6]);
  player.incoming(move(-6, -10));
  assert.ok(!player.writing(fader));
  player.halt();
  assert.deepEqual(points(store), kept);
}

// A held control is not fought; released in TOUCH it goes back over the return time. WRITE falls back to TOUCH.
{
  const world = make();
  recordedTake(world);
  const { player, clock, applied } = world;
  clock.locate(2);
  player.returnSeconds = 1;
  player.run();
  player.touch(fader, true);
  player.incoming(move(0, -6));
  applied.length = 0;
  clock.to(4);
  assert.equal(applied.length, 0);
  player.touch(fader, false);
  clock.to(4.5);
  assert.ok(Math.abs(applied.at(-1)[1] - -3) < 0.01, `half way back: ${applied.at(-1)[1]}`);
  clock.to(5.2);
  assert.equal(applied.at(-1)[1], -6);
  player.setMode('all', 'fader', 'write');
  player.halt();
  assert.equal(player.mode(fader), 'touch');
  player.setMode('all', 'every', 'write');
  player.run();
  player.halt();
  let told = 0;
  player.subscribe(() => told++);
  player.safes.add('console/CH009/aux1');
  player.talkArmed = true;
  player.returnSeconds = 2;
  assert.equal(told, 3);
  player.incoming(move(-5, -9, 'aux1'));
  assert.equal(player.mode('console/CH001/aux1'), 'read', 'a soft switch has no TOUCH to fall back to');
}

// Safes are never moved; talk keys only when armed.
{
  const world = make();
  const { player, clock, applied } = world;
  player.recording = true;
  clock.to(1);
  player.incoming(move(true, false, 'talk', { kind: 'switch', momentary: true }));
  player.incoming(move(-6, -10));
  clock.to(3);
  player.halt();
  player.recording = false;
  player.safes.add(fader);
  applied.length = 0;
  clock.locate(0);
  clock.locate(1.1);
  assert.equal(applied.length, 0);
  player.talkArmed = true;
  clock.locate(0);
  clock.locate(1.1);
  assert.deepEqual(applied, [['talk', false], ['talk', true]]);
}

// Trim: the offset goes on once, whatever the tick rate.
const trimPass = (tick, offsetType) => {
  const world = make();
  recordedTake(world);
  const { player, clock, store, applied } = world;
  player.offsetType = offsetType;
  clock.locate(1);
  player.setMode('all', 'fader', 'trim-latch');
  player.recording = true;
  clock.to(3, tick);
  player.incoming(move(-3, -6));
  clock.to(7, tick);
  player.halt();
  player.recording = false;
  const written = points(store);
  const layer = store.track(fader).trim.map((point) => [point.time, point.offset]);
  applied.length = 0;
  clock.locate(0);
  clock.locate(6.5);
  return { written, layer, played: applied.at(-1)?.[1] ?? -3 };
};
const fine = trimPass(0.04, 'absolute');
assert.deepEqual(fine.written, [[0, -10], [2, -6], [6, -20]], 'trim leaves the moves as they were');
assert.deepEqual(fine.layer, [[3, 3], [7, 0]], 'the offset stands on the trim layer until the stop');
assert.deepEqual(trimPass(0.7, 'absolute'), fine);
assert.equal(fine.played, -17, 'the offset is applied once');
assert.deepEqual(trimPass(0.1, 'relative').layer, [[3, 3]], 'relative: the offset holds to the end of the take');

// Relative: the offset is carried to the events after the stop.
{
  const world = make();
  recordedTake(world);
  const { player, clock, store } = world;
  player.offsetType = 'relative';
  clock.locate(1);
  player.setMode('all', 'fader', 'trim-touch');
  player.recording = true;
  clock.to(3);
  player.incoming(move(-3, -6));
  clock.to(4.5);
  assert.ok(player.writing(fader), 'relative trim stays after the touch');
  player.halt();
  assert.deepEqual(points(store), [[0, -10], [2, -6], [6, -20]]);
  assert.equal(store.playedAt(fader, 6), -17);
  assert.equal(store.playedAt(fader, 100), -17);
}

// TRIM READ plays the recording plus the offset and writes nothing.
{
  const world = make();
  recordedTake(world);
  const { player, clock, store, applied } = world;
  const kept = points(store);
  clock.locate(3);
  player.setMode('all', 'fader', 'trim-read');
  player.run();
  player.incoming(move(-4, -6));
  clock.to(7, 0.05);
  assert.equal(applied.at(-1)[1], -18);
  player.halt();
  assert.deepEqual(points(store), kept);
}

// A ramp (a fade of a recall) plays as a ramp: the fader is sent along its way, not only to its end.
{
  const world = make();
  const { store, clock, applied, player } = world;
  store.load({
    format: 'wbs-automation', version: 1, project: '', title: '', comment: '', started: null, frameRate: 30, passes: 1, markers: [], sets: {},
    tracks: [{ key: fader, address: address('fader'), kind: 'level', label: 'HOST', minimum: -80, maximum: 10, events: [
      { number: 1, pass: 0, time: 0, value: -10, was: -10, from: 'keyframe' },
      { number: 2, pass: 1, time: 2, value: -40, was: -10, over: 6, from: 'tap/snapshot-fade (/api/snapshot)' }
    ] }]
  });
  assert.deepEqual([1, 2, 5, 8, 9].map((time) => store.valueAt(fader, time)), [-10, -10, -25, -40, -40]);
  player.setMode('all', 'every', 'read');
  player.run();
  clock.to(5);
  await Promise.resolve();
  const onTheWay = applied.filter(([control]) => control === 'fader').map(([, value]) => value);
  assert.ok(onTheWay.length > 10 && onTheWay.every((value, place) => place === 0 || value < onTheWay[place - 1]), `the fader goes down step by step: ${onTheWay}`);
  assert.equal(onTheWay.at(-1), -25);
  clock.to(9);
  await Promise.resolve();
  assert.equal(applied.filter(([control]) => control === 'fader').at(-1)[1], -40);
  player.halt();
  console.log('player, ramp: pass');
}

console.log('player: passed');

// A clock that knows the time of day gives the take its start, as soon as it knows it.
{
  const store = createStore();
  const clock = makeClock();
  clock.frameRate = 25;
  let zero = null;
  Object.defineProperty(clock, 'zeroTimeOfDay', { get: () => zero });
  const player = createPlayer(store, clock, []);
  player.recording = true;
  clock.to(1);
  assert.equal(store.take().started, null, 'the clock does not know the time of day yet');
  zero = 5000;
  clock.to(2);
  player.incoming(move(-6, -10));
  player.recording = false;
  assert.deepEqual([store.take().started, store.take().frameRate], [5000, 25]);
  console.log('player, start of the take: pass');
}

// RUN notes the start at once, without waiting for a tick; not when record is off.
{
  for (const recording of [true, false]) {
    const store = createStore();
    const clock = makeClock();
    clock.frameRate = 25;
    Object.defineProperty(clock, 'zeroTimeOfDay', { get: () => 5000 });
    const noted = [];
    const player = createPlayer({ ...store, setStart: (started) => noted.push(started) }, clock, []);
    player.recording = recording;
    noted.length = 0;
    player.halt();
    clock.play = () => { clock.running = true; };   // a clock that says nothing on play
    player.run();
    assert.deepEqual(noted, recording ? [5000] : []);
  }
  console.log('player, start on run: pass');
}

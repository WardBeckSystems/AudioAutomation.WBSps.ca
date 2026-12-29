/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * What XTM (Ward-Beck XTM console) issues 348 and 350 ask for: every pass lines up with the time of day, the five kinds of
 * control, the trim layer and its folding, a hand on a fader as one gesture, the recall safes of the Audio Tap, note
 * finding with RECORD, and a choice of one kind on a console strip.
 */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { modeGroupOf } from '../web/model.ts';
import { createPlayer } from '../web/player.ts';
import { createStore } from '../web/store.ts';
import { exportFile, fromDecisionList, toCsv, toDecisionList, toMidi } from '../web/export/files.ts';
import { foldTrim, timeFromStart } from '../web/take.ts';
import { recallSafeHolds } from '../web/recall-safes.ts';
import { followRecording } from '../web/notes-follow.ts';
import { linkStrips } from '../web/strips.ts';
import { timeOfDay } from '../web/panels/event-list.ts';

mock.timers.enable({ apis: ['setTimeout', 'Date'] });

const makeClock = () => {
  const listeners = new Set();
  const tell = () => listeners.forEach((listener) => listener());
  const clock = {
    time: 0, running: false, frameRate: 25, zeroTimeOfDay: null,
    play() { clock.running = true; tell(); },
    stop() { clock.running = false; tell(); },
    locate(seconds) { clock.time = seconds; tell(); },
    subscribe(added) { listeners.add(added); return () => listeners.delete(added); },
    to(seconds) {
      while (clock.time < seconds - 1e-9) {
        const next = Math.min(seconds, clock.time + 0.1);
        mock.timers.tick(Math.round((next - clock.time) * 1000));
        clock.time = next;
        if (clock.running) tell();
      }
    }
  };
  return clock;
};

const address = (control, id = 'CH001') => ({ device: 'console', id, control });
const fader = 'console/CH001/fader';
const move = (value, was, control = 'fader', extra = {}) =>
  ({ address: address(control), kind: 'level', value, was, from: 'tap', minimum: -80, maximum: 10, ...extra });
const make = () => {
  const store = createStore();
  const clock = makeClock();
  const applied = [];
  const source = {
    name: 'console', device: 'console', online: true, start() {}, stop() {}, present: () => [],
    apply(target, value) { applied.push([target.control, value]); return Promise.resolve(true); }
  };
  return { store, clock, applied, player: createPlayer(store, clock, [source]) };
};
const rounded = (events) => events.map((event) => [Math.round(event.time * 10) / 10, event.value]);

// The five kinds of control.
{
  const kinds = [['fader', 'level'], ['mute', 'switch'], ['aux1.level', 'level'], ['aux1.mute', 'switch'], ['pan', 'level'], ['sub-1', 'switch']]
    .map(([control, kind]) => modeGroupOf({ kind, address: address(control) }));
  assert.deepEqual(kinds, ['fader', 'cut', 'small-fader', 'small-cut', 'soft-switch', 'soft-switch']);
}

// A kind takes only the modes it has, and TRIM WRITE, like WRITE, is not left armed.
{
  const { player, store, clock } = make();
  player.recording = true;
  clock.to(1);
  for (const [control, value, was] of [['fader', -6, -10], ['aux1.level', -6, -10]]) player.incoming(move(value, was, control));
  player.incoming({ address: address('mute'), kind: 'switch', value: true, was: false, from: 'tap' });
  const small = 'console/CH001/aux1.level';
  assert.deepEqual([player.mode(fader), player.mode(small), player.mode('console/CH001/mute')], ['touch', 'latch', 'touch']);
  player.setMode([small, 'console/CH001/mute'], 'every', 'trim-touch');
  assert.deepEqual([player.mode(small), player.mode('console/CH001/mute')], ['latch', 'touch']);
  player.setMode([fader, small], 'every', 'trim-write');
  player.halt();
  assert.deepEqual([player.mode(fader), player.mode(small)], ['trim-touch', 'trim-read']);
  assert.equal(store.take().passes, 1);
}

// Every pass lines up with the time of day, not only the first.
{
  const { player, store, clock } = make();
  const noon = Date.UTC(2026, 11, 28, 12) / 1000;
  clock.zeroTimeOfDay = noon;
  player.recording = true;
  clock.to(1);
  player.incoming(move(-6, -10));
  clock.to(2);
  player.halt();
  // Ten minutes later, from take second 1 again: second 0 of the take is now 600 seconds later in the day.
  clock.locate(1);
  clock.zeroTimeOfDay = noon + 600;
  player.setMode([fader], 'every', 'latch');
  player.run();
  clock.to(5);
  player.incoming(move(-20, -6));
  clock.to(6);
  player.halt();
  const take = store.take();
  assert.equal(take.started, noon);
  assert.deepEqual(take.passStarts, { 1: noon, 2: noon + 600 });
  const late = store.track(fader).events.find((event) => event.value === -20);
  assert.equal(Math.round(timeFromStart(take, late.pass, late.time)), 605);
  assert.equal(timeOfDay(take, late), '12:10:05');
  assert.equal(timeOfDay(take, store.track(fader).events[1]), '12:00:01');
  const lines = toDecisionList(take).split('\n').filter((line) => line.includes('"event"')).map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.tc.slice(0, 8)), ['12:00:00', '12:00:01', '12:10:05']);
  assert.match(toCsv(take), /12:10:05/);
  assert.deepEqual(fromDecisionList(toDecisionList(take)).passStarts, take.passStarts);
  // In the .mid file (120 beats a minute, 480 ticks a beat: 960 ticks a second) the late move stands 605 seconds in.
  const bytes = [...toMidi(take)];
  const ticks = [];
  for (let place = 14; place < bytes.length;) {
    const length = bytes.slice(place + 4, place + 8).reduce((sum, byte) => sum * 256 + byte, 0);
    let at = place + 8, tick = 0;
    while (at < place + 8 + length) {
      let delta = 0;
      do delta = delta * 128 + (bytes[at] & 0x7f); while (bytes[at++] & 0x80);
      tick += delta;
      const status = bytes[at++];
      if (status === 0xff) { at++; const size = bytes[at++]; at += size; }
      else { at += 2; if ((status & 0xf0) === 0xe0) ticks.push(tick); }
    }
    place += 8 + length;
  }
  assert.deepEqual(ticks.map((tick) => Math.round(tick / 960)), [0, 1, 605]);

  // A pass thrown away, or that wrote nothing, leaves no time of day behind.
  clock.zeroTimeOfDay = noon + 900;
  player.run();
  player.incoming(move(-1, -20));
  player.abort();
  player.run();
  clock.to(clock.time + 1);
  player.halt();
  assert.deepEqual(store.take().passStarts, { 1: noon, 2: noon + 600 });
}

// The trim layer: kept beside the moves, played with them, and folded in on request.
{
  const { player, store, clock, applied } = make();
  player.recording = true;
  clock.to(2);
  player.incoming(move(-6, -10));
  clock.to(6);
  player.incoming(move(-20, -6));
  clock.to(8);
  player.halt();
  clock.locate(1);
  player.setMode('all', 'fader', 'trim-latch');
  player.run();
  clock.to(3);
  player.incoming(move(-7, -10));
  clock.to(4);
  player.halt();
  player.recording = false;
  const track = store.track(fader);
  assert.deepEqual(rounded(track.events), [[0, -10], [2, -6], [6, -20]], 'the moves are as they were');
  assert.deepEqual(track.trim.map((point) => point.offset), [-1, 0]);
  assert.equal(store.playedAt(fader, 3.5), -7);
  assert.equal(store.playedAt(fader, 7), -20);
  applied.length = 0;
  clock.locate(0);
  clock.locate(3.5);
  assert.deepEqual(applied.at(-1), ['fader', -7]);
  const file = fromDecisionList(toDecisionList(store.take()));
  assert.deepEqual(file.tracks[0].trim, track.trim);
  let number = 100;
  const folded = foldTrim(track, () => ++number);
  assert.equal(folded.trim, undefined);
  assert.deepEqual(rounded(folded.events), [[0, -10], [2, -6], [3, -7], [4, -6], [6, -20]]);
  assert.match(toCsv(store.take()), /,-7,/, 'the other exports hold what plays');
  assert.equal(exportFile('text', store.take()).data.includes('-6 > -7'), true);
  // Undo takes the layer with its pass, redo brings it back.
  store.undo();
  assert.equal(store.track(fader).trim, undefined);
  store.redo();
  assert.equal(store.track(fader).trim.length, 2);
  // A move written over a trimmed stretch is what plays there: the layer gives way.
  clock.locate(3.2);
  player.setMode('all', 'fader', 'latch');
  player.recording = true;
  player.run();
  player.incoming(move(-30, -7));
  clock.to(5);
  player.halt();
  player.recording = false;
  assert.equal(store.playedAt(fader, 4.5), -30);
}

// A pointer held down on a fader is one gesture until it comes up, however long the fader rests.
{
  const { player, store, clock } = make();
  player.recording = true;
  clock.to(1);
  player.hand(true);
  player.incoming(move(-6, -10));
  clock.to(4);
  assert.ok(player.writing(fader), 'still held after three seconds of rest');
  player.incoming(move(-4, -6));
  clock.to(5);
  player.hand(false);
  assert.ok(!player.writing(fader));
  const [first, second] = store.track(fader).events.slice(1);
  assert.equal(first.gesture, second.gesture);
  // Without a pointer the hand is let go after half a second of rest.
  clock.to(8);
  player.incoming(move(-2, -4));
  clock.to(9);
  assert.ok(!player.writing(fader));
}

// Recall safes of the Audio Tap hold against playback.
{
  const safe = { parts: ['mutes'], paths: ['faders/2', 'router/out/3'] };
  const holds = (device, id, control) => recallSafeHolds(safe, { device, id, control });
  assert.equal(holds('console', 'CH001', 'mute'), true);
  assert.equal(holds('console', 'CH001', 'fader'), false);
  assert.equal(holds('console', 'CH002', 'fader'), true);
  assert.equal(holds('console', 'CH002', 'aux1.level'), true);
  assert.equal(holds('console', 'CH020', 'fader'), false, 'faders/2 is not faders/20');
  assert.equal(holds('console', 'GRP1', 'mute'), false, 'a master cut is in the buses part');
  assert.equal(holds('routing', 'RTR03', 'source'), true);
  assert.equal(holds('console', 'CH002', 'solo'), false, 'no snapshot holds solo');
  assert.equal(recallSafeHolds(undefined, address('fader')), false);

  const { player, clock, applied } = make();
  player.recording = true;
  clock.to(2);
  player.incoming(move(-6, -10));
  player.recording = false;
  player.halt();
  mock.timers.tick(1000);
  player.recallSafe = (target) => recallSafeHolds({ parts: ['faders'], paths: [] }, target);
  applied.length = 0;
  clock.locate(0);
  clock.locate(2.5);
  assert.deepEqual(applied, []);
  player.recallSafe = () => false;
  clock.locate(0);
  assert.deepEqual(applied.at(-1), ['fader', -10]);
}

// What sounds when a pass ends is ended in the take.
{
  const { player, store, clock } = make();
  player.recording = true;
  clock.to(1);
  player.incoming({ address: { device: 'notes', id: 'NOTE.V1', control: 'note' }, kind: 'note', value: 60, was: null, from: 'note-finder' });
  clock.to(3);
  player.halt();
  assert.deepEqual(rounded(store.track('notes/NOTE.V1/note').events), [[0, null], [1, 60], [3, null]]);
}

// Note finding runs with RECORD, and leaves alone what the NOTES key started.
{
  let recording = false, listening = false, tell = () => {};
  const asked = [];
  followRecording({ get recording() { return recording; }, subscribe: (listener) => { tell = listener; return () => {}; } },
    () => listening, (on) => { asked.push(on); listening = on; return Promise.resolve(''); });
  const record = (on) => { recording = on; tell(); tell(); };
  record(true);
  record(false);
  assert.deepEqual(asked, [true, false]);
  listening = true;
  record(true);
  record(false);
  assert.deepEqual(asked, [true, false]);
}

// A strip's choice for one kind of control sets that kind alone.
{
  const track = (control, kind) => ({ key: `console/CH001/${control}`, kind, address: address(control) });
  const tracks = [track('fader', 'level'), track('mute', 'switch'), track('aux1.level', 'level'), track('pan', 'level')];
  const modes = new Map();
  const player = {
    safes: new Set(), mode: (key) => modes.get(key) ?? 'touch', writing: () => false,
    setMode: (keys, _group, mode) => keys.forEach((key) => modes.set(key, mode))
  };
  const held = new Map([['xtm.automation.channels.v1', JSON.stringify({ CH001: 'read', 'CH001:small-fader': 'trim-read' })]]);
  const look = linkStrips({ tracks: () => tracks }, player, { getItem: (name) => held.get(name) ?? null, setItem: (name, value) => held.set(name, value) });
  look();
  look();
  assert.deepEqual(tracks.map((each) => modes.get(each.key)), ['read', 'read', 'trim-read', 'read']);
  modes.set('console/CH001/mute', 'off');
  look();
  assert.equal(JSON.parse(held.get('xtm.automation.channels.v1'))['CH001:cut'], 'off', 'the strip is told of the kind the editor changed');
}

console.log('capture: passed');

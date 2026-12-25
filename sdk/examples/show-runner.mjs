/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A show runner: time code comes in, things happen. Run: node sdk/examples/show-runner.mjs
 *
 * A "master" clock here plays the part of the other machine: it sends MIDI (Musical Instrument Digital Interface) Time
 * Code messages. In a program of your own, give the bytes of your MIDI input to clock.midi().
 */
import { createChaseClock, createClock, createSession, generateTimeCode, runCues } from '../index.ts';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** The thing that is driven: lamps of a lighting desk. Yours talks to real hardware in apply(). */
const lamps = { RED: 0, BLUE: 0 };
const lampSource = {
  name: 'LAMPS', device: 'system', online: true,
  start() {}, stop() {},
  present: () => [],
  async apply(address, value) {
    lamps[address.id] = value;
    console.log(`LAMP ${address.id} ${value}`);
    return true;
  }
};

/** A take written by hand: what each lamp is, and when it changes. */
const track = (id, moves) => ({
  key: `system/${id}/level`, address: { device: 'system', id, control: 'level' }, kind: 'level', label: id,
  minimum: 0, maximum: 100,
  events: moves.map(([time, value], place) =>
    ({ number: place + 1, pass: place && 1, time, value, was: place ? moves[place - 1][1] : value, from: 'editor' }))
});
const take = {
  format: 'wbs-automation', version: 1, project: 'SHOW', title: 'OPENING', comment: '', started: null, frameRate: 25,
  passes: 1, markers: [], sets: {},
  tracks: [track('RED', [[0, 0], [0.5, 100], [1.5, 20]]), track('BLUE', [[0, 0], [1, 80]])]
};

const clock = createChaseClock({ frameRate: 25 });
const session = createSession({ sources: [lampSource], clock });
session.store.load(take);
session.start();

const stopCues = runCues(clock, [
  { at: '00:00:00:20', label: 'DOORS', action: (cue) => console.log(`CUE ${cue.label} at ${cue.at}`) },
  { at: '00:00:01:10', label: 'CURTAIN', action: (cue) => console.log(`CUE ${cue.label} at ${cue.at}`) }
]);

/* The other machine: its clock runs and its time code reaches us as MIDI messages, each at its time. */
const master = createClock('', {
  fetch: () => Promise.reject(new Error('no Audio Tap')),
  now: () => performance.now() / 1000,
  every: (milliseconds, task) => { const timer = setInterval(task, milliseconds); return () => clearInterval(timer); }
});
master.frameRate = 25;
const stopSending = generateTimeCode(master, {
  send(data, at = performance.now()) { setTimeout(() => clock.midi(data), Math.max(0, at - performance.now())); }
});
master.play();
await sleep(2000);
master.stop();
await sleep(300);

console.log(`STOPPED at ${clock.timeCode(clock.time)}: RED ${lamps.RED}, BLUE ${lamps.BLUE}`);
stopSending();
stopCues();
master.dispose();
session.close();

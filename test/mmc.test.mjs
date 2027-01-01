/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// MIDI (Musical Instrument Digital Interface) Machine Control with a clock and an output of the test: no MIDI port is opened.
import assert from 'node:assert/strict';
import test from 'node:test';
import { machineControl, machineMessage, readMachineMessage } from '../web/mmc.ts';
import { formatTimeCode } from '../web/clock.ts';

/** A transport of the test: a clock that is moved by hand, RECORD, and what was sent. */
function transport() {
  const listeners = [];
  const tell = () => listeners.forEach((listener) => listener());
  const clock = {
    time: 0, running: false, frameRate: 25, source: 'page',
    play() { this.running = true; tell(); },
    stop() { this.running = false; tell(); },
    locate(seconds) { this.time = seconds; tell(); },
    timeCode: (seconds) => formatTimeCode(seconds, 25),
    subscribe: (listener) => { listeners.push(listener); return () => listeners.splice(listeners.indexOf(listener), 1); }
  };
  const state = { recording: false, now: 0, sent: [], on: true };
  const machine = machineControl({
    clock, recording: () => state.recording, setRecording: (on) => { state.recording = on; },
    run: () => clock.play(), stop: () => clock.stop()
  }, () => (state.on ? { send: (data) => state.sent.push(data) } : undefined), () => state.now);
  /** Lets the time run, as the ticks of the clock do. */
  const pass = (seconds) => { state.now += seconds * 1000; if (clock.running) clock.time += seconds; tell(); };
  const sent = () => state.sent.splice(0).map((data) => readMachineMessage(data));
  return { clock, state, machine, pass, sent };
}

test('the five messages, written and read', () => {
  assert.deepEqual(machineMessage({ kind: 'stop' }, 25), [0xf0, 0x7f, 0x7f, 0x06, 0x01, 0xf7]);
  assert.deepEqual(machineMessage({ kind: 'play' }, 25), [0xf0, 0x7f, 0x7f, 0x06, 0x02, 0xf7]);
  assert.deepEqual(machineMessage({ kind: 'record' }, 25), [0xf0, 0x7f, 0x7f, 0x06, 0x06, 0xf7]);
  assert.deepEqual(machineMessage({ kind: 'record-exit' }, 25), [0xf0, 0x7f, 0x7f, 0x06, 0x07, 0xf7]);
  const locate = machineMessage({ kind: 'locate', timeCode: '01:02:03:04' }, 25);
  assert.deepEqual(locate, [0xf0, 0x7f, 0x7f, 0x06, 0x44, 0x06, 0x01, (1 << 5) | 1, 2, 3, 4, 0, 0xf7]);
  assert.deepEqual(readMachineMessage(locate), { kind: 'locate', timeCode: '01:02:03:04' });
  assert.deepEqual(readMachineMessage([0xf0, 0x7f, 0x05, 0x06, 0x03, 0xf7]), { kind: 'play' }, 'deferred play, to device 5');
  assert.equal(readMachineMessage([0xf0, 0x7f, 0x7f, 0x01, 0x01, 0x21, 2, 3, 4, 0xf7]), null, 'a full frame of time code is no command');
  assert.equal(readMachineMessage([0x90, 60, 100]), null);
  assert.equal(readMachineMessage([0xf0, 0x7f, 0x7f, 0x06, 0x44, 0x06, 0x01, 1, 2, 0xf7]), null, 'a locate that is cut short');
});

test('the transport is sent: play, record, record exit, stop, locate; running time is no locate', () => {
  const { clock, state, machine, pass, sent } = transport();
  clock.play();
  assert.deepEqual(sent(), [{ kind: 'play' }]);
  pass(0.04);
  pass(5);
  assert.deepEqual(sent(), [], 'time that runs, also after the page was held up for five seconds');
  state.recording = true;
  machine.look();
  assert.deepEqual(sent(), [{ kind: 'record' }]);
  state.recording = false;
  machine.look();
  assert.deepEqual(sent(), [{ kind: 'record-exit' }]);
  clock.locate(60);
  assert.deepEqual(sent(), [{ kind: 'locate', timeCode: '00:01:00:00' }], 'a locate while running');
  clock.stop();
  assert.deepEqual(sent(), [{ kind: 'stop' }]);
  clock.locate(3723.48);
  assert.deepEqual(sent(), [{ kind: 'locate', timeCode: '01:02:03:12' }]);
  state.recording = true;
  machine.look();
  assert.deepEqual(sent(), [], 'RECORD while stopped is told with the start');
  clock.play();
  assert.deepEqual(sent(), [{ kind: 'record' }], 'a start with RECORD on is a record strobe');
});

test('commands from outside are obeyed and not sent back; no output, nothing sent', () => {
  const { clock, state, machine, sent } = transport();
  assert.ok(machine.obey(machineMessage({ kind: 'locate', timeCode: '00:00:10:00' }, 25)));
  assert.equal(clock.time, 10);
  assert.ok(machine.obey(machineMessage({ kind: 'play' }, 25)));
  assert.ok(clock.running && !state.recording);
  assert.ok(machine.obey(machineMessage({ kind: 'record' }, 25)));
  assert.ok(clock.running && state.recording);
  assert.ok(machine.obey(machineMessage({ kind: 'record-exit' }, 25)));
  assert.ok(clock.running && !state.recording);
  assert.ok(machine.obey(machineMessage({ kind: 'stop' }, 25)));
  assert.ok(!clock.running);
  assert.ok(!machine.obey([0xf0, 0x7f, 0x7f, 0x06, 0x44, 0x06, 0x01, 0x21, 2, 3, 30, 0, 0xf7]), 'frame 30 at 25 frames is no time code');
  assert.ok(!machine.obey([0xb0, 7, 100]));
  assert.deepEqual(sent(), [], 'nothing of it went back out');
  state.on = false;
  clock.play();
  clock.stop();
  state.on = true;
  assert.deepEqual(sent(), [], 'no output picked: nothing sent, and nothing owed afterwards');
  machine.stop();
  clock.play();
  assert.deepEqual(sent(), [], 'stopped: the clock is no longer followed');
});

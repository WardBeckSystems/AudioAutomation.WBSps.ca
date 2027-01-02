/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
// The lab source with a stand-in console window on the channel, and the recorder with what it tells. No request leaves this process.
import assert from 'node:assert/strict';
import { LAB_CHANNEL } from '../../src/core/lab-channel.ts';
import { createPlayer } from '../web/player.ts';
import { labSource } from '../web/sources/lab.ts';
import { formatValue } from '../web/panels/event-list.ts';
import { createStore } from '../web/store.ts';

const posts = [];
let isRefused = false;
globalThis.fetch = async (address, options) => { posts.push([address, options.headers['X-Lab-Manager'], JSON.parse(options.body)]); return { ok: !isRefused }; };
const later = () => new Promise((resolve) => setTimeout(resolve, 30));

const bench = new BroadcastChannel(LAB_CHANNEL), asked = [];
bench.onmessage = ({ data }) => asked.push(data);
const tell = async (...values) => { bench.postMessage({ kind: 'values', instrument: 'usb-1', name: 'METER', values }); await later(); };

const changes = [], source = labSource();
source.start((change) => changes.push(change));
await later();
assert.deepEqual(asked, [{ kind: 'listening', all: true }], 'the editor says that it listens, and wants every value');
assert.equal(source.online, false, 'no console window has told anything');

const reading = { control: 'READING', label: 'READING', unit: 'V', value: 1.5, isReading: true };
const range = { control: 'VOLTage:RANGe', label: 'RANGE', value: 10, isReading: false };
await tell(reading, range);
assert.equal(source.online, true);
assert.equal(changes.length, 0, 'the first answers are only what is now');
assert.equal(source.present().length, 2);
await tell({ ...reading, value: 1.6 }, range);
assert.equal(changes.length, 1);
assert.deepEqual(changes[0].address, { device: 'lab', id: 'METER', control: 'READING' });
assert.deepEqual([changes[0].was, changes[0].value, changes[0].isReading, changes[0].unit], [1.5, 1.6, true, 'V']);

// a press is recorded also when it is the first value, and playback sets it again
await tell({ control: 'RANGE/RANGE', label: 'RANGE/RANGE', value: 'AUTO', isReading: false, isPress: true, setter: { control: 'RANGE/RANGE' } },
  { control: 'FREQUENCY/SET/CENTER', label: 'CENTER', value: 5e8, isReading: false, isPress: true, setter: { control: 'FREQUENCY/SET', key: 'CENTER' } },
  { control: 'OUTPUT/OUTPUT', label: 'OUTPUT', value: 'ON', isReading: false, isPress: true });
assert.deepEqual(changes.slice(1).map(({ address, value }) => [address.control, value]), [['RANGE.RANGE', 'AUTO'], ['FREQUENCY.SET.CENTER', 5e8], ['OUTPUT.OUTPUT', 'ON']]);
const place = (control) => ({ device: 'lab', id: 'METER', control });
assert.equal(await source.apply(place('RANGE.RANGE'), 'MANUAL'), true);
assert.equal(await source.apply(place('FREQUENCY.SET.CENTER'), 6e8), true);
assert.deepEqual(posts, [['http://127.0.0.1:8791/api/lab/instruments/usb-1/set', '1', { control: 'RANGE/RANGE', key: 'MANUAL' }],
  ['http://127.0.0.1:8791/api/lab/instruments/usb-1/set', '1', { control: 'FREQUENCY/SET', key: 'CENTER', value: 6e8 }]]);
assert.equal(await source.apply(place('OUTPUT.OUTPUT'), 'ON'), false, 'a setting that a person confirms is never played back');
assert.equal(await source.apply(place('READING'), 1), false, 'a reading is never played back');
isRefused = true;
assert.equal(await source.apply(place('RANGE.RANGE'), 'AUTO'), false);
assert.equal(posts.length, 3);
source.stop();
assert.equal(source.online, false);
bench.close();

// the recorder: a reading starts no take, and is recorded while one runs; a setting starts it like any other control
const listeners = new Set();
const clock = { time: 0, running: false, frameRate: 25, play() { clock.running = true; listeners.forEach((listener) => listener()); }, stop() { clock.running = false; listeners.forEach((listener) => listener()); },
  locate() {}, subscribe(added) { listeners.add(added); return () => listeners.delete(added); } };
const store = createStore(), player = createPlayer(store, clock, []);
player.recording = true;
clock.stop();
const told = (control, value, was, isReading) => player.incoming({ address: place(control), kind: 'level', value, was, from: 'lab', isReading });
told('READING', 2, 1, true);
assert.equal(clock.running, false, 'a meter that measures starts no take');
told('RANGE', 10, 1, false);
assert.equal(clock.running, true, 'a setting starts it');
clock.time = 1;
told('READING', 3, 2, true);
clock.time = 2;
told('READING', 4, 3, true);
// two presses of the keys of one row, seconds apart
const pressed = (value, was) => player.incoming({ address: place('SCALE'), kind: 'choice', value, was, from: 'lab' });
pressed('5 dB');
await new Promise((resolve) => setTimeout(resolve, 1500));
clock.time = 6;
pressed('10 dB', '5 dB');
clock.time = 7;
player.halt();
assert.equal(store.valueAt('lab/METER/READING', 2), 4);
assert.deepEqual(store.track('lab/METER/SCALE').events.filter(({ pass }) => pass).map(({ time, value }) => [time, value]), [[2, '5 dB'], [6, '10 dB']]);
assert.equal(store.valueAt('lab/METER/READING', 1), 3);
assert.equal(store.valueAt('lab/METER/RANGE', 1), 10);
assert.equal(formatValue(-0.000151771, 'level', 'lab'), '-0.000151771');
assert.equal(formatValue(-3.14159, 'level', 'console'), '-3.14');
console.log('lab source: all checks pass');
process.exit(0);

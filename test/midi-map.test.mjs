import assert from 'node:assert/strict';
import test from 'node:test';
import { midiEventOf, faderPosition } from '../web/export/midi-map.ts';
import { toMidi } from '../web/export/files.ts';

const address = (id, control) => ({ address: { device: 'console', id, control } });

test('every fader is a pitch wheel and every key has one fixed number', () => {
  assert.deepEqual(midiEventOf(address('CH001', 'fader')), { port: 0, channel: 0, control: 'pitch' });
  assert.deepEqual(midiEventOf(address('CH018', 'solo')), { port: 1, channel: 1, control: 21 });
  assert.deepEqual(midiEventOf(address('CH002', 'mute')), { port: 0, channel: 1, control: 20, inverted: true });
  assert.equal(midiEventOf(address('GRP1', 'fader')).port, 8);
  assert.equal(midiEventOf(address('CH001', 'aux5.level')).control, 84);
  assert.equal(midiEventOf(address('CH001', 'sub-8')).control, 47);
  assert.equal(midiEventOf(address('CH001', 'source')), null);
  assert.equal(faderPosition(0), 0.6315);
});

test('the file carries the pitch wheel and the channel ON key', () => {
  const track = (control, kind, values) => ({ key: control, address: { device: 'console', id: 'CH001', control }, kind, label: '',
    events: values.map((value, place) => ({ number: place + 1, pass: 1, time: place, value, was: values[Math.max(0, place - 1)], from: 'tap' })) });
  const bytes = toMidi({ title: 't', project: 'p', comment: '', frameRate: 30, started: null, markers: [], tracks: [
    track('fader', 'level', [-10, 0]), track('mute', 'switch', [false, true])
  ] }).join(',');
  const at = Math.round(0.6315 * 16383);
  assert.ok(bytes.includes([0xe0, at & 0x7f, at >> 7].join()), 'unity on the pitch wheel');
  assert.ok(bytes.includes([0xb0, 20, 127].join()) && bytes.includes([0xb0, 20, 0].join()), 'ON, then off when muted');
});

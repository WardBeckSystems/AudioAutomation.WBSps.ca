import assert from 'node:assert/strict';
import test from 'node:test';
import { copyClip, pasteClip, clearRange, valueAt } from '../web/edit.ts';
import { familyOf, inChannelOrder } from '../web/order.ts';
import { trackKey } from '../web/model.ts';

const track = (id, control, kind, moves, start) => {
  const address = { device: 'console', id, control };
  const events = [[0, start], ...moves].map(([time, value], number) => ({ number: number + 1, pass: 1, time, value, was: start, from: 'tap' }));
  return { key: trackKey(address), address, kind, label: id, events };
};
const desk = () => [
  track('CH010', 'fader', 'level', [], 0),
  track('CH002', 'mute', 'switch', [[2, true], [3, false]], false),
  track('CH002', 'fader', 'level', [[2, -20], [4, -5]], -10),
  track('CH001', 'pan', 'level', [], 0),
  track('CH001', 'fader', 'level', [[2, -30]], -10)
];

test('channels stand in their own order, with the buttons beside the fader', () => {
  assert.deepEqual(inChannelOrder(desk()).map((each) => `${each.address.id} ${each.address.control}`),
    ['CH001 fader', 'CH001 pan', 'CH002 fader', 'CH002 mute', 'CH010 fader']);
  assert.deepEqual(desk().map(familyOf), ['fader', 'key', 'fader', 'pan', 'fader']);
});

test('a block goes from one track to another', () => {
  const tracks = desk();
  const [ten, , two] = tracks;
  pasteClip(tracks, copyClip(tracks, [two.key], 1, 5), [ten.key], 11);
  assert.equal(valueAt(ten, 10), 0);
  assert.equal(valueAt(ten, 12), -20);
  assert.equal(valueAt(ten, 14), -5);
  assert.equal(valueAt(ten, 16), 0);
});

test('a channel goes onto another channel, control for control, and a missing control gets a track', () => {
  const tracks = desk();
  const clip = copyClip(tracks, [tracks[2].key, tracks[1].key], 0, 0);
  pasteClip(tracks, clip, [tracks[4].key], 0);
  const made = tracks.find((each) => each.address.id === 'CH001' && each.address.control === 'mute');
  assert.equal(valueAt(made, 2.5), true);
  assert.equal(valueAt(tracks[4], 4.5), -5);
});

test('a cut block leaves the value held before it, and a paste puts it elsewhere', () => {
  const tracks = desk();
  const two = tracks[2];
  const clip = copyClip(tracks, [two.key], 1, 5);
  clearRange(tracks, [two.key], 1, 5);
  assert.equal(valueAt(two, 3), -10);
  pasteClip(tracks, clip, [two.key], 21);
  assert.equal(valueAt(two, 22), -20);
});

test('a block does not go onto a track of another kind on another device', () => {
  const tracks = desk();
  const other = track('M451', 'talk', 'switch', [], false);
  other.address.device = 'intercom';
  other.key = trackKey(other.address);
  tracks.push(other);
  assert.throws(() => pasteClip(tracks, copyClip(tracks, [tracks[3].key], 0, 5), [other.key], 0), /NOTHING FITS/);
});

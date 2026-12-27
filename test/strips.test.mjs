/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The strip keys: what a strip chose reaches the player, what WRITE falls back to reaches the strip, writing is told. */
import assert from 'node:assert/strict';
import { linkStrips } from '../web/strips.ts';

const track = (id, control, kind) => ({ key: `console/${id}/${control}`, kind, address: { device: 'console', id, control } });
const tracks = [track('CH001', 'fader', 'level'), track('CH001', 'solo', 'switch'), track('CH002', 'mute', 'switch')];
const modes = new Map();
const writing = new Set();
const player = {
  safes: new Set(),
  mode: (key) => modes.get(key) ?? 'touch',
  setMode: (keys, group, mode) => keys.forEach((key) => modes.set(key, mode)),
  writing: (key) => writing.has(key)
};
const held = new Map([['xtm.automation.channels.v1', JSON.stringify({ CH001: 'write' })]]);
const storage = { getItem: (name) => held.get(name) ?? null, setItem: (name, value) => held.set(name, value) };
const channels = () => JSON.parse(held.get('xtm.automation.channels.v1'));
const press = (id, mode) => storage.setItem('xtm.automation.channels.v1', JSON.stringify({ ...channels(), [id]: mode }));
const marked = () => held.has('xtm.automation.writing.v1') ? JSON.parse(held.get('xtm.automation.writing.v1')).channels : null;

const look = linkStrips({ tracks: () => tracks }, player, storage);
assert.equal(channels().CH001, 'touch', 'a WRITE of an earlier editor is not armed again');
look();
assert.equal(modes.get('console/CH001/fader'), 'touch');
assert.equal(modes.get('console/CH001/solo'), 'latch', 'a soft switch has no TOUCH');
assert.equal(marked(), null, 'nothing is written, nothing is said');

press('CH001', 'write');
press('CH002', 'write');
look();
assert.deepEqual(tracks.map((each) => player.mode(each.key)), ['write', 'write', 'write']);
writing.add('console/CH001/fader').add('console/CH001/solo').add('console/CH002/mute');
look();
assert.deepEqual(marked(), ['CH001', 'CH002']);

// The run ends: the player puts WRITE back, TOUCH for faders and cuts, READ for soft switches.
writing.clear();
modes.set('console/CH001/fader', 'touch').set('console/CH001/solo', 'read').set('console/CH002/mute', 'touch');
look();
assert.deepEqual(marked(), []);
assert.deepEqual([channels().CH001, channels().CH002], ['touch', 'touch'], 'also for a channel with no fader track');
look();
assert.equal(modes.get('console/CH001/solo'), 'read', 'the soft switch stays as the player put it');

// A cut taken out of WRITE in the editor: the strip stays in WRITE, and a control that comes later gets it too.
press('CH001', 'write');
look();
modes.set('console/CH001/solo', 'read');
tracks.push(track('CH001', 'mute', 'switch'));
look();
assert.equal(channels().CH001, 'write');
assert.equal(modes.get('console/CH001/mute'), 'write');
assert.equal(modes.get('console/CH001/solo'), 'read', 'the editor has the last word on the control it changed');

press('CH002', 'read');
look();
assert.equal(modes.get('console/CH002/mute'), 'read');
press('CH001', 'safe');
look();
assert.ok(player.safes.has('console/CH001/fader'));
// FADERS set in the editor lights the strip and leaves the other controls alone, also those that come later.
for (const mode of ['write', 'read']) {
  const channel = [track('CH003', 'fader', 'level'), track('CH003', 'mute', 'switch')];
  held.delete('xtm.automation.channels.v1');
  held.set('xtm.automation.channels.v1', '{}');
  modes.clear();
  const linked = linkStrips({ tracks: () => channel }, player, storage);
  linked();
  modes.set('console/CH003/fader', mode);
  linked();
  channel.push(track('CH003', 'solo', 'switch'));
  linked();
  linked();
  assert.equal(channels().CH003, mode);
  assert.equal(modes.get('console/CH003/mute'), undefined, `${mode} of the fader is not put on the cut`);
  assert.equal(modes.get('console/CH003/solo'), undefined);
  press('CH003', 'off');
  linked();
  assert.equal(modes.get('console/CH003/mute'), 'off', 'a press still sets the whole channel');
}

// The fader taken out of WRITE while the cut is still in it: the strip goes on saying WRITE.
{
  const channel = [track('CH004', 'fader', 'level'), track('CH004', 'mute', 'switch')];
  held.set('xtm.automation.channels.v1', '{}');
  const linked = linkStrips({ tracks: () => channel }, player, storage);
  press('CH004', 'write');
  linked();
  modes.set('console/CH004/fader', 'read');
  linked();
  linked();
  assert.equal(channels().CH004, 'write');
  assert.equal(modes.get('console/CH004/mute'), 'write');
  modes.set('console/CH004/mute', 'touch');
  linked();
  assert.equal(channels().CH004, 'read', 'nothing is armed: the strip says what the fader is in');
}
console.log('strips: passed');

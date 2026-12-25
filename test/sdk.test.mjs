/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The SDK (Software Development Kit): the examples run, the chase clock and the cues keep their rules. No Audio Tap is asked. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createChaseClock, quarterFrame, fullFrame, runCues } from '../sdk/index.ts';

const example = (name) => fileURLToPath(new URL(`../sdk/examples/${name}`, import.meta.url));
const run = (name, ...more) => execFileSync(process.execPath, [example(name), ...more], { encoding: 'utf8', timeout: 20000 });

test('record, export, play back and convert', () => {
  const output = run('record-and-play.mjs');
  assert.match(output, /"format":"wbs-automation"/);
  assert.match(output, /CH001 after playback: 0\n/);
  const folder = mkdtempSync(join(tmpdir(), 'automation-sdk-'));
  try {
    const list = output.split('\n').filter((line) => line.startsWith('{')).join('\n');
    writeFileSync(join(folder, 'take.edl.jsonl'), list);
    assert.equal(run('convert-take.mjs', join(folder, 'take.edl.jsonl'), folder).trim().split('\n').length, 4);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('time code in does things', () => {
  const output = run('show-runner.mjs');
  assert.match(output, /LAMP RED 100\n/);
  assert.match(output, /CUE DOORS/);
  assert.match(output, /CUE CURTAIN/);
  assert.match(output, /STOPPED at 00:00:0[12]:\d\d: RED 20, BLUE 80/);
});

test('chase clock: MIDI Time Code, dropout, hold and locate', () => {
  let time = 0;
  let tick;
  const clock = createChaseClock({ now: () => time, every: (milliseconds, task) => { tick = task; return () => {}; } });
  for (let piece = 0; piece < 8; piece++) clock.midi(quarterFrame(piece, '00:00:10:00', 25));
  assert.equal(clock.frameRate, 25);
  assert.equal(clock.source, 'external');
  assert.equal(clock.time, 10 + 1.75 / 25);
  clock.feed(10);
  assert.equal(clock.time, 10 + 1.75 / 25, 'a small step back holds');
  clock.feed(5);
  assert.equal(clock.time, 5, 'a large step back is a locate');
  time = 1;
  tick();
  assert.equal(clock.running, false);
  clock.midi(fullFrame('00:01:00:00', 25));
  assert.equal(clock.time, 60);
  assert.equal(clock.running, false);
  assert.equal(clock.feed('no time'), false);
});

test('cues run on the way forward and not on a locate', () => {
  let time = 0;
  let tick;
  const clock = createChaseClock({ now: () => time, every: (milliseconds, task) => { tick = task; return () => {}; } });
  const ran = [];
  runCues(clock, [0, 1, 30].map((at) => ({ at, action: () => ran.push(at) })));
  clock.play();
  time = 1.5;
  tick();
  assert.deepEqual(ran, [0, 1]);
  clock.locate(40);
  assert.deepEqual(ran, [0, 1]);
  assert.throws(() => runCues(clock, [{ at: 'soon', action() {} }]), /BAD CUE TIME/);
});

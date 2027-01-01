/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * TAP LOG against a real Audio Tap: record, load, play (XTM (Ward-Beck XTM console) issue 347).
 *
 *   node test/tap-log.mjs <built XTM folder> <Audio Tap checkout>
 *
 * What it does:
 * 1. Starts a test Tap (test/real-tap.mjs) with the console and SPROCKETS. SPROCKETS records, so the Tap journals.
 * 2. Record: commands put the fader of channel 1 at -10 and at -20 decibels and switch the channel off and on. A
 *    snapshot is stored with the fader at -20, the fader is put at -40, and the snapshot is recalled with a fade of
 *    two seconds. SPROCKETS stops.
 * 3. The journal of the Tap (GET /api/journal) must hold the fade as one ramp for the fader (`was`, `value`,
 *    `over_seconds`, the recall as its cause) and none of its steps.
 * 4. Load: the editor (headless Chrome, the page of the test Tap) loads it with the TAP LOG key of TAKES.
 * 5. Play: the fader is put at +10, every control goes to READ, LOCATE to the start, RUN. The fader of the Tap is read
 *    twenty times a second: it must stand at -10, at -20 and at -40, then go up along the ramp through five levels or
 *    more between -40 and -20, and end at -20. The channel must be seen off.
 *
 * Exit 0: all of it held.
 */
import assert from 'node:assert/strict';
import { sleep, startChrome, startTap, until } from './real-tap.mjs';

const SNAPSHOT_NUMBER = 901;
const FADE_SECONDS = 2;

const [build, checkout] = process.argv.slice(2);
assert.ok(build && checkout, 'usage: node test/tap-log.mjs <built XTM folder> <Audio Tap checkout>');

const tap = await startTap({ checkout, site: build, modules: ['faders', 'filters', 'sprockets', 'ntp'] });
let chrome;
try {
  const desk = await until(async () => { const answer = await tap.get('/api/faders'); return answer?.channels ? answer : null; }, 120, 'the console answers');
  const master = (desk.outs ?? []).find((output) => output.bus === 'master')?.flow ?? 'wbs-faders-master';
  const channel = async () => (await tap.get('/api/faders')).channels[0];
  await until(async () => Array.isArray((await tap.get('/api/sprockets'))?.tracks), 120, 'SPROCKETS answers');
  await until(async () => Array.isArray((await tap.get('/api/snapshot'))?.snapshots), 120, 'the snapshots answer');
  await tap.post('/api/faders', { ch: 1, level_db: 0 });
  await tap.post('/api/faders', { ch: 1, on: true });
  await tap.post('/api/sprockets', { folder: tap.audio });
  await tap.post('/api/sprockets', { track: { 'n': 1, flow: master, arm: true } });
  const capture = async (on) => {
    await tap.post('/api/sprockets', { capture: on });
    await until(async () => {
      const status = await tap.get('/api/sprockets');
      const open = (status.files ?? []).some((file) => file.open);
      return on ? status.state === 'roll' && open : status.state !== 'roll' && !open;
    }, 60, `SPROCKETS ${on ? 'rolls with a file open' : 'has stopped and closed its file'}`);
  };

  // Record.
  await capture(true);
  await until(async () => (await tap.get('/api/journal'))?.recording === true, 30, 'the Tap has opened its journal');
  await sleep(1500);
  await tap.post('/api/faders', { ch: 1, level_db: -10 });
  await sleep(700);
  await tap.post('/api/faders', { ch: 1, level_db: -20 });
  await sleep(700);
  await tap.post('/api/faders', { ch: 1, on: false });
  await sleep(700);
  await tap.post('/api/faders', { ch: 1, on: true });
  await sleep(500);
  await tap.post('/api/snapshot', { action: 'store', number: SNAPSHOT_NUMBER, name: 'TAP LOG TEST' });
  await tap.post('/api/faders', { ch: 1, level_db: -40 });
  await sleep(1000);
  await tap.post('/api/snapshot', { action: 'recall', number: SNAPSHOT_NUMBER, fade_seconds: FADE_SECONDS });
  await sleep(FADE_SECONDS * 1000 + 800);
  assert.ok(Math.abs((await channel()).level_db + 20) <= 0.11, `the fade of the recall ended at ${(await channel()).level_db} decibels: -20 is wanted`);
  await capture(false);

  // The journal of the Tap.
  const journal = await tap.get('/api/journal');
  const events = journal.events ?? [];
  const ofFade = events.filter((line) => line.path === '/api/params' && line.cause === '/api/snapshot');
  console.log(`the journal of the Tap: ${events.length} events; of the fade: ${JSON.stringify(ofFade.map((line) => line.body))}`);
  assert.equal(ofFade.length, 1, 'the fade of one fader is one line, not one for each step');
  const ramp = ofFade[0].body;
  assert.deepEqual([ramp.was, ramp.value, ramp.over_seconds], [-40, -20, FADE_SECONDS], 'the ramp says where the fader starts, where it ends and how long it takes');
  assert.ok(/level/.test(ramp.path), `the ramp names the parameter of the fader: ${ramp.path}`);

  // Load.
  chrome = await startChrome(tap.address);
  await chrome.open('/automation.html');
  await until(() => chrome.evaluate(`document.querySelectorAll('.au-panel').length >= 7`), 60, 'the editor draws its modules');
  await sleep(3000);
  await chrome.press('.au-takes', 'TAP LOG');
  await sleep(2500);
  const shown = await chrome.evaluate(`document.querySelector('.au-takes')?.textContent.replace(/\\s+/g, ' ').slice(0, 400)`);
  console.log(`TAKES after TAP LOG: ${shown}`);
  assert.ok(!/NO TAP LOG|BAD FILE/.test(shown), 'the editor took the journal of the Tap');

  // Play.
  await tap.post('/api/faders', { ch: 1, level_db: 10 });
  await until(async () => (await channel()).level_db === 10, 20, 'the fader is at +10 decibels');
  await chrome.press('.au-set-all', 'READ');
  await chrome.evaluate(`(() => { const field = document.querySelector('.au-locate-field'); field.focus(); field.value = '00:00:00:00'; })()`);
  await chrome.press('.au-transport', 'LOCATE');
  await chrome.press('.au-transport', 'RUN');
  const levels = [];
  let seenOff = false;
  // Until the ramp has ended, or for twenty seconds.
  const near = (level, wanted) => Math.abs(level - wanted) <= 0.11;
  for (let look = 0; look < 400; look++) {
    const now = await channel();
    if (levels.at(-1) !== now.level_db) levels.push(now.level_db);
    seenOff ||= now.on === false;
    if (near(now.level_db, -20) && levels.some((level) => near(level, -40))) break;
    await sleep(50);
  }
  await chrome.press('.au-transport', 'STOP');
  console.log(`the fader of the Tap while the editor played: ${levels.join(' ')}`);
  const place = (level) => levels.findIndex((each) => Math.abs(each - level) <= 0.11);
  assert.ok(place(-10) > 0 && place(-20) > place(-10) && place(-40) > place(-20), 'the fader stood at -10, then at -20, then at -40 decibels, as recorded');
  const along = levels.slice(place(-40) + 1);
  const between = along.filter((level) => level > -39.9 && level < -20.1);
  assert.ok(between.length >= 5, `the ramp was played through ${between.length} levels between -40 and -20: five or more are wanted`);
  assert.ok(between.every((level, position) => position === 0 || level >= between[position - 1]), 'the ramp only goes up');
  assert.ok(Math.abs(levels.at(-1) + 20) <= 0.11, `the ramp ended at ${levels.at(-1)} decibels: -20 is wanted`);
  assert.ok(seenOff, 'the channel was switched off, as recorded');
  assert.deepEqual(chrome.errors, [], 'the page had no script error and never asked the installed Tap');
  console.log('ok  TAP LOG: recorded by the Tap, loaded by the editor, played back to the Tap, the fade as one ramp');
} catch (failure) {
  console.error(tap.log().split('\n').slice(-15).join('\n'));
  throw failure;
} finally {
  chrome?.stop();
  await tap.stop();
}

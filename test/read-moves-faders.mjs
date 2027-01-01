/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * In READ the faders move on the screen (XTM (Ward-Beck XTM console) issue 348, "Done when": the faders move on screen
 * during READ), proved against a real Audio Tap with two browsers: the editor in one, the console's FADERS in the other.
 *
 *   node test/read-moves-faders.mjs <built XTM folder> <Audio Tap checkout>
 *
 * What it does:
 * 1. Starts a test Tap (test/real-tap.mjs) with the console. Channel 1 stands at 0 decibels.
 * 2. The editor records in LATCH while the fader of channel 1 is sent down to -40 decibels in twenty steps over two
 *    seconds, then STOP.
 * 3. The fader is put at +10 decibels by hand (a command). Every control goes to READ, LOCATE to the start, RUN.
 * 4. While the pass plays, the place of the cap of channel 1 on the console's page is read ten times a second.
 *
 * Exit 0: the cap stood at six places or more, it only went down, by a third of its travel or more, and the Tap has
 * the fader within 1 decibel of -40. The heights of the strip and of its bar meter are printed too.
 */
import assert from 'node:assert/strict';
import { sleep, startChrome, startTap, until } from './real-tap.mjs';

const CAP = '.mf-mod:not(.mf-route)[data-mf-mod="1"] .pgf-cap';
const STEPS = 20;
const LOWEST_DECIBELS = -40;

const [build, checkout] = process.argv.slice(2);
assert.ok(build && checkout, 'usage: node test/read-moves-faders.mjs <built XTM folder> <Audio Tap checkout>');

const tap = await startTap({ checkout, site: build, modules: ['faders', 'filters'] });
let editor, desk;
try {
  await until(async () => (await tap.get('/api/faders'))?.channels, 120, 'the console answers');
  const level = async () => (await tap.get('/api/faders')).channels[0].level_db;
  await tap.post('/api/faders', { ch: 1, level_db: 0 });

  desk = await startChrome(tap.address);
  await desk.open('/#faders');
  await until(() => desk.evaluate(`!!document.querySelector(${JSON.stringify(CAP)})`), 120, 'the console page draws the fader of channel 1');
  const capTop = () => desk.evaluate(`Math.round(document.querySelector(${JSON.stringify(CAP)}).getBoundingClientRect().top * 10) / 10`);
  const heights = await desk.evaluate(`(() => {
    const strip = document.querySelector('.mf-mod:not(.mf-route)[data-mf-mod="1"] .mf-fm');
    const bars = [...strip.querySelectorAll('.mf-bars')].find((each) => each.getBoundingClientRect().height > 0) ?? null;
    const keys = strip.querySelector('.mf-automation');
    const cap = strip.querySelector('.pgf-cap');
    const box = (element) => element ? element.getBoundingClientRect() : null;
    return { strip: box(strip).height, bars: box(bars)?.height ?? null, barsTop: bars ? box(bars).top - box(strip).top : null,
      keysBottom: keys ? box(keys).bottom - box(strip).top : null, cap: box(cap).height, keys: keys ? keys.querySelectorAll('button').length : 0, key: keys ? box(keys.querySelector('button')).height : null,
      stacked: document.documentElement.classList.contains('xtm-console-stacked'), meters: [...strip.children].map((each) => each.className + ' ' + Math.round(box(each).height)).join(' | ') };
  })()`);
  console.log(`the strip of channel 1: ${JSON.stringify(heights)}`);

  editor = await startChrome(tap.address);
  await editor.open('/automation.html');
  await until(() => editor.evaluate(`document.querySelectorAll('.au-panel').length >= 7`), 60, 'the editor draws its modules');
  await sleep(3000);

  // The recording.
  await editor.press('.au-set-all', 'LATCH');
  await editor.press('.au-transport', 'RECORD');
  await sleep(1000);
  for (let step = 1; step <= STEPS; step++) {
    await tap.post('/api/faders', { ch: 1, level_db: LOWEST_DECIBELS * step / STEPS });
    await sleep(100);
  }
  await sleep(700);
  await editor.press('.au-transport', 'STOP');
  await editor.press('.au-transport', 'RECORD');
  const recorded = await editor.evaluate(`document.querySelectorAll('.au-lane, .au-track').length`);

  // The playback.
  await tap.post('/api/faders', { ch: 1, level_db: 10 });
  await until(async () => (await level()) === 10, 20, 'the fader is at +10 decibels');
  await sleep(700);
  const before = await capTop();
  await editor.press('.au-set-all', 'READ');
  await editor.evaluate(`(() => { const field = document.querySelector('.au-locate-field'); field.focus(); field.value = '00:00:00:00'; })()`);
  await editor.press('.au-transport', 'LOCATE');
  await editor.press('.au-transport', 'RUN');
  const places = [];
  const levels = [];
  // Until the fader of the Tap is at the end of the recording, or for twenty seconds.
  for (let look = 0; look < 200; look++) {
    places.push(await capTop());
    levels.push(await level());
    if (Math.abs(levels.at(-1) - LOWEST_DECIBELS) <= 0.5) break;
    await sleep(100);
  }
  await sleep(500);
  await editor.press('.au-transport', 'STOP');
  const after = await capTop();
  const travel = heights.strip - heights.cap;
  const distinct = [...new Set(places)];
  console.log(`the cap of channel 1 on the console's page: ${before} before; then ${distinct.join(' ')}; ${after} after (pixels from the top; ${recorded} lanes in the editor)`);
  console.log(`the fader in the Tap: ${[...new Set(levels)].join(' ')} decibels`);
  assert.ok(distinct.length >= 6, `the cap stood at ${distinct.length} places: a fader that moves on the screen stands at six or more`);
  const moved = after - Math.min(...places);
  assert.ok(moved >= travel / 3, `the cap went down ${Math.round(moved)} pixels: a third of its travel (${Math.round(travel / 3)}) or more is wanted`);
  assert.ok(places.every((place, position) => position === 0 || place >= places[position - 1] - 1), 'the cap only goes down, as the recorded move does');
  assert.ok(Math.abs(await level() - LOWEST_DECIBELS) <= 1, `the Tap has the fader at ${await level()} decibels: ${LOWEST_DECIBELS} is wanted`);
  assert.deepEqual([...editor.errors, ...desk.errors], [], 'no page had a script error or asked the installed Tap');
  console.log('ok  in READ the fader of channel 1 moves on the screen of the console');
} catch (failure) {
  console.error(tap.log().split('\n').slice(-15).join('\n'));
  throw failure;
} finally {
  editor?.stop();
  desk?.stop();
  await tap.stop();
}

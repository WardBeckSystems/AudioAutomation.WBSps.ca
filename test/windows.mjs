/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Two automation editors and the console with its strips, as three windows of one headless Chrome, against a FAKE Audio
 * Tap that this file serves on a port of its own.
 *
 *   node test/windows.mjs <build folder holding index.html and automation.html>
 *
 * The real Tap (port 8467) may be running live audio and a page of the console asks it by itself: Chrome blocks that port
 * under every host name from its start, and the first check proves it.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const [build] = process.argv.slice(2);
assert.ok(build, 'give the build folder');
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const proved = (what) => console.log(`ok  ${what}`);

/* ── the fake Tap: a console of two channels ── */
const auxiliary = () => ({ level_db: -60, pre: false, on: true });
const channel = (number, label) => ({
  ch: number, stereo: false, flow: `wbs-flow-${number}`, label, level_db: -10, pan: 0, push: 0, pull: 0, on: true, solo: false, m1: true, m2: true,
  subs: Array(8).fill(false), gca: 0, aux: Array.from({ length: 4 }, auxiliary), dbfs: [-120]
});
const desk = {
  channels: [channel(1, 'HOST'), channel(2, 'GUEST')], groups: [], aux_masters: [], gcas: [],
  buses: { master: { flow: 'master', dbfs: [-120, -120] }, sub: { flow: 'sub', dbfs: Array(8).fill(-120) }, aux: { flow: 'aux', dbfs: Array(4).fill(-120) } },
  outs: [], error: ''
};
const answers = {
  // Newer than any console, or the console asks to replace the Tap.
  '/api/version': () => ({ version: '99.12.31' }),
  '/api/faders': () => desk,
  '/api/racks': () => ({ racks: {} }),
  '/api/racks/flows': () => ({ flows: [] }),
  '/api/statebase': () => ({ rev: 1, values: {} }),
  '/api/sprockets': () => ({ lock: false, state: 'stop' })
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://fake').pathname);
  request.resume();
  if (path.startsWith('/api/')) {
    const body = answers[path]?.();
    response.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(body ?? {}));
    return;
  }
  try {
    const file = readFileSync(join(build, normalize(path)));
    response.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(file);
  } catch { response.writeHead(404).end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

/* ── Chrome. A hidden page gets its slowest timers (one beat a minute) after five minutes: here after five seconds. ── */
const profile = mkdtempSync(join(tmpdir(), 'automation-windows-'));
const chrome = spawn('google-chrome', ['--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run',
  '--host-resolver-rules=MAP *:8467 ~NOTFOUND', '--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/5',
  `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
let wire;
let lastNumber = 0;
const waiting = new Map();
const errors = [];
const send = (method, parameters = {}, sessionId = undefined) => new Promise((resolve, reject) => {
  waiting.set(++lastNumber, { resolve, reject });
  wire.send(JSON.stringify({ id: lastNumber, method, params: parameters, sessionId }));
});

async function connect() {
  let place;
  for (let attempt = 0; attempt < 200 && !place; attempt++) {
    await sleep(100);
    try { place = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n'); } catch { /* not yet */ }
  }
  assert.ok(place, 'Chrome did not start');
  wire = new WebSocket(`ws://127.0.0.1:${place[0]}${place[1]}`);
  wire.onmessage = ({ data }) => {
    const { id, result, error, method, params: event } = JSON.parse(data);
    if (method === 'Runtime.exceptionThrown') errors.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text);
    if (!id) return;
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (error) reject(new Error(error.message)); else resolve(result);
  };
  await new Promise((resolve) => { wire.onopen = resolve; });
}

/** Opens a window of the console or the editor, in front. */
async function openWindow(path, ready) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const say = (method, parameters) => send(method, parameters, sessionId);
  const read = async (expression) => {
    const { result, exceptionDetails } = await say('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (expression, what, milliseconds = 30000) => {
    for (const end = Date.now() + milliseconds; Date.now() < end; await sleep(50)) if (await read(expression)) return;
    assert.fail(`did not come: ${what}`);
  };
  const front = () => say('Page.bringToFront');
  /** Presses a key that is in sight. Not with the mouse of the browser: Chrome without a screen loses the release of its
   *  button in a window that was behind another one. */
  const push = async (expression) => {
    await front();
    assert.ok(await read(`(() => { const found = ${expression}; if (!found) return false; found.scrollIntoView({ block: 'nearest', inline: 'center' });
      const box = found.getBoundingClientRect();
      if (!found.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) return false;
      found.click(); return true; })()`), `not there or covered: ${expression}`);
  };
  await say('Page.enable');
  await say('Runtime.enable');
  await say('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await say('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.protocol === 'http:') { localStorage.setItem('wbs_storage_consent', 'allowed'); localStorage.setItem('xtm.tap', location.origin); }` });
  await say('Page.navigate', { url: `${origin}${path}` });
  await until(ready, path, 60000);
  return { targetId, read, until, push, front };
}

/** An editor window, with what this test does in it. */
async function openEditor() {
  const page = await openWindow('/automation.html', `document.querySelectorAll('.au-panel').length > 6`);
  const row = (control) => `[...document.querySelectorAll('.au-timeline-head')].find((head) => !head.hidden && head.title.startsWith('console CH001 ${control}'))`;
  /** The mode of each control of channel 1, as the lamps of its rows give it: a page paints them only in front. */
  const modes = async (wanted) => {
    await page.front();
    const shown = `['fader', 'mute', 'solo'].map((control) => { const heads = [...document.querySelectorAll('.au-timeline-head')]; return heads.find((head) => !head.hidden && head.title.startsWith('console CH001 ' + control))?.querySelector('.au-lamp').dataset.mode; }).join(' ')`;
    try { await page.until(`${shown} === '${wanted}'`, wanted, 5000); } catch { assert.fail(`the editor shows ${await page.read(shown)}, not ${wanted}`); }
  };
  return {
    ...page, modes,
    press: (scope, lettering) => page.push(`[...document.querySelectorAll('${scope} button')].find((button) => button.textContent.trim() === '${lettering}' && button.offsetParent)`),
    pick: (control) => page.push(row(control)),
    tracks: (count) => page.until(`[...document.querySelectorAll('.au-timeline-head')].filter((head) => !head.hidden).length === ${count}`, `${count} tracks`)
  };
}

const stripKey = (value) => `document.querySelector('#fadersStage .mf-automation[data-automation="CH001"] [data-mf-automation="${value}"]')`;
const LIT = `[...document.querySelectorAll('#fadersStage .mf-automation[data-automation="CH001"] [aria-pressed="true"]')].map((key) => key.dataset.mfAutomation).join()`;
const MARKED = `document.querySelector('#fadersStage .mf-automation[data-automation="CH001"]').dataset.writing === 'true'`;

try {
  await connect();
  const strips = await openWindow('/index.html#faders', `document.querySelector('.fv-group [data-view="faders"]') !== null`);
  for (const host of ['localhost', '127.0.0.1', '[::1]', hostname()]) {
    assert.equal(await strips.read(`fetch('http://${host}:8467/api/version', { mode: 'no-cors' }).then(() => true, () => false)`), false, `${host} is not blocked`);
  }
  proved('no window can ask port 8467');
  if (!await strips.read(`!!${stripKey('read')}?.getClientRects().length`)) await strips.read(`document.querySelector('.fv-group [data-view="faders"]:not([data-page])').click()`);
  await strips.until(`!!${stripKey('read')}?.getClientRects().length`, 'the strip of channel 1');

  const second = await openEditor();
  const first = await openEditor();
  await sleep(1500);
  await first.press('.au-transport', 'RECORD');
  await sleep(600);
  desk.channels[0].level_db = -4;
  desk.channels[0].on = false;
  desk.channels[0].solo = true;
  await first.tracks(3);
  await first.press('.au-transport', 'STOP');
  await first.press('.au-transport', 'RECORD');
  await second.front();
  await second.tracks(3);
  proved('a take recorded in one editor reaches the other');

  await strips.push(stripKey('read'));
  for (const editor of [first, second]) await editor.modes('read read read');
  proved('READ pressed on the strip sets the whole channel in both editors');
  await strips.push(stripKey('touch'));
  for (const editor of [first, second]) await editor.modes('touch touch latch');

  await first.front();
  await first.pick('fader');
  await first.press('.au-mode-columns', 'WRITE');
  await first.modes('write touch latch');
  await strips.front();
  await strips.until(`${LIT} === 'write'`, 'WRITE on the strip');
  await second.modes('write touch latch');
  proved('FADERS WRITE in one editor lights the strip and arms nothing else in the other editor');

  await first.press('.au-transport', 'RECORD');
  await strips.front();
  await strips.until(MARKED, 'WRITING on the strip');
  assert.equal(await first.read('document.visibilityState'), 'hidden');
  // The page's own timer, for comparison: the slowest timers begin at the next full minute of the page.
  await first.read(`{ window.longestGap = 0; let last = performance.now(); setInterval(() => { const now = performance.now(); window.longestGap = Math.max(window.longestGap, now - last); last = now; }, 250); }`);
  const hiddenAt = Date.now();
  let gap = 0;
  while (gap < 20000) {
    const seconds = Math.round((Date.now() - hiddenAt) / 1000);
    assert.ok(await strips.read(MARKED), `WRITING went away ${seconds} seconds after the editor was hidden`);
    assert.ok(seconds < 200, `Chrome did not slow the timers of the hidden page: ${gap} milliseconds`);
    gap = await first.read('window.longestGap');
    await sleep(100);
  }
  proved(`WRITING stays on the strip while the editor is hidden, also when the page's own timer stood still for ${Math.round(gap / 1000)} seconds`);
  await send('Target.closeTarget', { targetId: first.targetId });
  await strips.until(`!(${MARKED})`, 'the end of the mark', 5000);
  proved('WRITING goes away with the editor that wrote');
  assert.deepEqual(errors, [], 'script errors');
  proved('no script failed');
} finally {
  const ended = chrome.exitCode !== null || chrome.signalCode !== null ? undefined : once(chrome, 'exit');
  chrome.kill();
  server.close();
  server.closeAllConnections();
  await ended;
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

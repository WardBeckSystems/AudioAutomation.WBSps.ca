/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * AudioAutomation end to end, in headless Chrome, against a FAKE Audio Tap that this file serves on a port of its own.
 *
 *   node test/end-to-end.mjs <build folder holding automation.html> [folder for screenshots]
 *
 * The real Tap (port 8467) may be running live audio, so the page can never reach it: the fake's address is put in the
 * page's storage before any script, fetch and WebSocket refuse that port, Chrome blocks it on every host name (proved
 * before the page is opened), and any try fails the test.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { hostname, networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { standInTap } from './stand-in-notes.mjs';

const [build, shots] = process.argv.slice(2);
assert.ok(build, 'give the build folder');
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
/** Waits until the condition holds. The limit only ends a run that would never get there; `state` then says how far it came. */
const until = async (condition, state) => {
  const limit = Date.now() + 30000;
  while (!await condition()) {
    if (Date.now() > limit) assert.fail(`waited 30 seconds: ${await state()}`);
    await sleep(50);
  }
};

/* ── the fake Tap ── */
const auxiliary = () => ({ level_db: -20, pre: false, on: false });
const desk = {
  channels: ['KICK', 'SNARE', 'HOST', 'GUEST'].map((label, position) =>
    ({ ch: position + 1, label, level_db: -10, on: true, pan: 0, filt: false, aux: [auxiliary()] })),
  groups: [], aux_masters: [{ level_db: 0, on: true }], gcas: []
};
const matrix = {
  inputs: [{ n: 1, flow: 'wbs-flow-a', label: 'A' }, { n: 2, flow: 'wbs-flow-b', label: 'B' }],
  outputs: [{ n: 1, name: 'PROGRAM' }],
  xp: [[{ on: false, db: 0, ms: 0 }], [{ on: false, db: 0, ms: 0 }]]
};
const router = { outputs: [{ out: 1, label: 'MONITOR', kind: 'out', n: 1, inputs: ['wbs-flow-a'] }] };
const coms = { op_talk: false, xp: { 'TALK>LINE2': { on: false, db: 0 } }, stn: [], ifb: [], rx: {} };
let revision = 1;
const parameter = { path: 'premix/1/gain', label: 'PREMIX 1 GAIN', module: 'premix', kind: 'number', set: {}, get: { path: '/api/premix' }, value: 0, min: -60, max: 10, unit: 'dB' };
const history = [];
const setParameter = (value, who) => { history.push({ rev: ++revision, path: parameter.path, old: parameter.value, new: value, who }); parameter.value = value; };
/** The Tap's own snapshots and cues, as GET /api/snapshot answers. */
const scenes = { snapshots: [], cues: [], cue: 0, recall: null };
let sequence = 1000;
const recallScene = (number, fade = 0) => { scenes.recall = { 'sequence': ++sequence, number, 'fade_seconds': fade }; };
/** The review notes of the fake. */
const notesTap = standInTap();
/** Every POST the page made, in order. */
let posts = [];
/** How often the page asked for each path since it was loaded. */
let asked = new Map();

function answer(method, path, body, since, query) {
  if (method === 'POST' && !path.startsWith('/api/microcom')) posts.push({ path, body });
  if (method === 'GET') asked.set(path, (asked.get(path) ?? 0) + 1);
  if (path === '/api/snapshot') {
    const sceneName = (number) => scenes.snapshots.find((scene) => scene.number === number)?.name;
    if (body?.action === 'store') scenes.snapshots.push({ number: body.number, name: body.name ?? `SNAPSHOT ${body.number}`, 'saved_at': Date.now() });
    if (body?.action === 'recall') recallScene(body.number, body['fade_seconds']);
    if (body?.action === 'cues') scenes.cues = body.list.map((cue) => ({ ...cue, name: sceneName(cue.snapshot) }));
    if (body?.action === 'go' || body?.action === 'back') {
      scenes.cue += body.action === 'go' ? 1 : -1;
      recallScene(scenes.cues[scenes.cue - 1].snapshot);
    }
    return scenes;
  }
  if (path === '/api/faders') {
    if (body) {
      const strip = body.ch ? desk.channels[body.ch - 1] : desk.aux_masters[body.aux_master - 1];
      const target = body.ch && body.aux ? strip.aux[body.aux - 1] : strip;
      for (const [name, value] of Object.entries(body)) if (!['ch', 'aux', 'aux_master'].includes(name)) target[name] = value;
    }
    return desk;
  }
  if (path === '/api/racks') return { racks: {} };
  if (path === '/api/matrix') {
    if (body?.['xp']) {
      const { 'xp': place, ...fields } = body;
      Object.assign(matrix['xp'][place[0] - 1][place[1] - 1], fields);
    }
    return matrix;
  }
  if (path === '/api/router') {
    if (body) router.outputs[0].inputs = body.inputs;
    return router;
  }
  if (path === '/api/coms') {
    if (body?.['xp']) {
      const { 'src': from, 'dst': to, ...fields } = body['xp'];
      Object.assign(coms['xp'][`${from}>${to}`], fields);
    }
    return coms;
  }
  if (path === '/api/microcom/open') return { id: 1, msgs: [] };
  if (path.startsWith('/api/microcom/')) return { msgs: [] };
  if (path === '/api/statebase') return { rev: 1, values: {} };
  if (path === '/api/params') {
    if (body) setParameter(body.value, 'automation');
    // As the Tap does: only what changed after the revision that the page names. An unchanged value sent again would be
    // older than a write that lands before the page asks for the history, and the page would record it as a move.
    return { rev: revision, params: since < revision ? [parameter] : [] };
  }
  if (path === '/api/params/history') return { rev: revision, changes: history.filter((change) => change.rev > since) };
  if (path === '/api/sprockets') return { lock: false, state: 'stop' };
  if (path === '/api/journal') {
    const tai = (seconds) => String(Date.UTC(2026, 11, 28, 12) / 1000 + 37 + seconds);
    // A second keyframe finds the fader where no command put it.
    const second = { number: 2, tai: tai(2.5), 'read_until': tai(2.6) };
    if (query.has('keyframe')) return { keyframe: [{ ...second, state: { '/api/faders': { channels: [{ ch: 1, label: 'KICK', level_db: -5, on: true }] } } }] };
    return {
      keyframes: [second],
      recording: false, file: '/audio/2026-12-28 12-00-00.edl.jsonl', count: 2, opened: { tai: tai(0) },
      state: { '/api/faders': { channels: [{ ch: 1, label: 'KICK', level_db: -10, on: true }] } },
      events: [{ 'n': 1, tai: tai(1), path: '/api/faders', body: { ch: 1, level_db: -30 }, from: 'page' },
        { 'n': 2, tai: tai(2), path: '/api/coms/talk', body: { station: 1, talk: true }, from: 'turret' }]
    };
  }
  return undefined;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = createServer((request, response) => {
  const { pathname: path, 'searchParams': query } = new URL(request.url, 'http://fake');
  let text = '';
  request.on('data', (part) => { text += part; });
  request.on('end', () => {
    if (path.startsWith('/api/catalogue')) {
      if (!notesTap.there) { request.socket.destroy(); return; }
      const [status, reply] = notesTap.answer(request.method, path, query, text ? JSON.parse(text) : undefined);
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(reply));
      return;
    }
    if (path.startsWith('/api/')) {
      const reply = answer(request.method, path, text ? JSON.parse(text) : undefined, Number(query.get('since') ?? 0), query);
      response.writeHead(reply === undefined ? 404 : 200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(reply ?? {}));
      return;
    }
    try {
      const file = readFileSync(join(build, normalize(path)));
      response.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' });
      response.end(file);
    } catch {
      response.writeHead(path === '/favicon.ico' ? 204 : 404);
      response.end();
    }
  });
});
/* The listening socket of a flow (/api/egress/<flow>): a hello, then stereo float32 sound, silent until `sounding`. */
let sounding = false;
const listeners = new Set();
const frame = (opcode, payload) => {
  const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.alloc(4);
  if (payload.length >= 126) { head.writeUInt8(0x80 | opcode, 0); head.writeUInt8(126, 1); head.writeUInt16BE(payload.length, 2); }
  return Buffer.concat([head, payload]);
};
server.on('upgrade', (request, socket) => {
  if (!request.url.startsWith('/api/egress/')) { socket.destroy(); return; }
  const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.write(frame(1, Buffer.from(JSON.stringify({ found: true, label: 'PROGRAM', rate: 48000 }))));
  let sample = 0;
  const timer = setInterval(() => {
    const sound = new Float32Array(2 * 4800);
    for (let place = 0; place < 4800; place++, sample++) sound[2 * place] = sound[2 * place + 1] = sounding ? 0.5 * Math.sin(2 * Math.PI * 440 * sample / 48000) : 0;
    socket.write(frame(2, Buffer.from(sound.buffer)));
  }, 100);
  listeners.add(socket);
  const end = () => { clearInterval(timer); listeners.delete(socket); socket.destroy(); };
  socket.on('error', end);
  socket.on('close', end);
  socket.on('data', (data) => { if ((data[0] & 0x0f) === 8) end(); });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

/* ── Chrome, on a debug port that it picks itself ── */
const profile = mkdtempSync(join(tmpdir(), 'automation-end-to-end-'));
const chrome = spawn('google-chrome', ['--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run', '--deny-permission-prompts',
  '--host-resolver-rules=MAP *:8467 ~NOTFOUND', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
const errors = [];
const forbidden = [];
/** Why each request that failed did so. */
const failures = [];
/** The name of each download that Chrome has written to its end. */
const downloaded = [];
try {
  let debugPort;
  for (let attempt = 0; attempt < 100 && !debugPort; attempt++) {
    await sleep(100);
    try { debugPort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ }
  }
  const page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((target) => target.type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let number = 0;
  const waiting = new Map();
  const downloadNames = new Map();
  const send = (method, parameters = {}) => new Promise((resolve, reject) => {
    waiting.set(++number, { resolve, reject });
    socket.send(JSON.stringify({ id: number, method, params: parameters }));
  });
  socket.onmessage = (message) => {
    const { id, result, error, method, params: event } = JSON.parse(message.data);
    if (id) {
      const { resolve, reject } = waiting.get(id);
      if (error) reject(new Error(error.message)); else resolve(result);
      return;
    }
    if (method === 'Runtime.exceptionThrown') errors.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(event.type)) errors.push(event.args.map((part) => part.value ?? part.description).join(' '));
    if (method === 'Log.entryAdded' && event.entry.level === 'error') errors.push(`${event.entry.text} ${event.entry.url ?? ''}`);
    if ((method === 'Network.requestWillBeSent' && /:8467\b/.test(event.request.url)) || (method === 'Network.webSocketCreated' && /:8467\b/.test(event.url))) forbidden.push(event.request?.url ?? event.url);
    if (method === 'Network.loadingFailed') failures.push(event.errorText);
    if (method === 'Browser.downloadWillBegin') downloadNames.set(event.guid, event.suggestedFilename);
    if (method === 'Browser.downloadProgress' && event.state === 'completed') downloaded.push(downloadNames.get(event.guid));
    if (method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true });
  };
  await new Promise((resolve) => { socket.onopen = resolve; });
  for (const domain of ['Runtime', 'Network', 'Page', 'Log']) await send(`${domain}.enable`);
  /* The proof that Chrome cannot reach the real Tap, by any name of this computer, before anything of the page runs. */
  const hosts = ['127.0.0.1', 'localhost', '[::1]', hostname(), ...Object.values(networkInterfaces()).flat().filter((each) => each.family === 'IPv4').map((each) => each.address)];
  const attempts = await send('Runtime.evaluate', {
    awaitPromise: true, returnByValue: true,
    expression: `Promise.all(${JSON.stringify(hosts)}.map((host) => fetch('http://' + host + ':8467/api/sprockets', { mode: 'no-cors' }).then(() => 'reached', () => 'refused')))`
  });
  assert.deepEqual(attempts.result.value, hosts.map(() => 'refused'), 'port 8467 can be reached');
  await until(() => failures.length >= hosts.length, () => failures.join());
  assert.ok(failures.every((reason) => reason === 'net::ERR_NAME_NOT_RESOLVED'), failures.join());
  console.log(`ok  port 8467 cannot be reached by ${hosts.length} names (${failures[0]})`);
  await sleep(200);
  errors.length = 0;
  forbidden.length = 0;
  await send('Network.setBlockedURLs', { urls: ['*:8467*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('xtm.tap', ${JSON.stringify(origin)});
    { const real = window.fetch, Socket = window.WebSocket, bad = (address) => /:8467\\b/.test(String(address?.url ?? address));
      window.fetch = (address, options) => bad(address) ? (console.error('REAL TAP ASKED ' + address), Promise.reject(new Error('refused'))) : real(address, options);
      window.WebSocket = class extends Socket { constructor(address, protocols) { if (bad(address)) { console.error('REAL TAP ASKED ' + address); throw new Error('refused'); } super(address, protocols); } }; }` });
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception.description);
    return result.value;
  };
  /** Loads the page and waits until each source has asked twice: by then it holds its first answer, and a move shows. */
  const load = async (method, parameters) => {
    asked = new Map();
    await send(method, parameters);
    const sources = ['/api/faders', '/api/matrix', '/api/router', '/api/coms', '/api/params/history', '/api/snapshot'];
    await until(() => sources.every((path) => asked.get(path) >= 2), () => `the page asked for ${JSON.stringify([...asked])}`);
    await sleep(500);
  };
  const open = (query = '') => load('Page.navigate', { url: `${origin}/automation.html${query}` });
  const mouse = (type, across, down, buttons = 0) => send('Input.dispatchMouseEvent', { type, 'x': across, 'y': down, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
  const centre = async (expression) => {
    const place = await evaluate(`(() => { const found = ${expression}; if (!found) return null; found.scrollIntoView({ block: 'nearest' });
      const box = found.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2, document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === found || found.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))]; })()`);
    assert.ok(place, `not found: ${expression}`);
    assert.ok(place[2], `covered or clipped: ${expression}`);
    return place;
  };
  const click = async (expression) => {
    const [across, down] = await centre(expression);
    await mouse('mouseMoved', across, down);
    await mouse('mousePressed', across, down, 1);
    await mouse('mouseReleased', across, down);
    await sleep(150);
  };
  const keyIn = (scope, lettering) => `[...document.querySelectorAll('${scope} button')].find((button) => button.textContent.trim() === '${lettering}' && button.offsetParent)`;
  const press = (scope, lettering) => click(keyIn(scope, lettering));
  const pressed = (scope, lettering) => evaluate(`${keyIn(scope, lettering)}.getAttribute('aria-pressed')`);
  const text = (selector) => evaluate(`document.querySelector('${selector}').textContent.trim()`);
  const lines = async () => Number((await text('.au-edl-count')).split(' ')[0]);
  const typeInto = async (selector, value) => {
    await click(`document.querySelector('${selector}')`);
    await evaluate(`document.querySelector('${selector}').value = ''`);
    await send('Input.insertText', { text: value });
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await evaluate('document.activeElement.blur()');
    await sleep(200);
  };
  const locateStart = () => typeInto('.au-locate-field', '00:00:00:00');
  const posted = (path, test) => posts.filter((post) => post.path === path && test(post.body));
  const proved = (what) => console.log(`ok  ${what}`);

  await size(1920, 1080);
  await open();
  assert.equal(await lines(), 0);
  desk.channels[3].level_db = -12;
  await sleep(700);
  assert.equal(await lines(), 0);
  assert.equal(posts.length, 0);
  proved('loads; with RECORD off a move starts no track and nothing is posted');

  await press('.au-transport', 'RECORD');
  const before = await text('.au-time-code');
  await sleep(1200);
  assert.notEqual(await text('.au-time-code'), before);
  proved('RECORD on: time runs');

  desk.channels[0].level_db = -4;
  await sleep(700);
  desk.channels[1].on = false;
  await sleep(700);
  matrix['xp'][0][0].on = true;
  await sleep(700);
  coms['xp']['TALK>LINE2'].on = true;
  setParameter(-6, 'panel');
  await sleep(900);
  coms['xp']['TALK>LINE2'].on = false;
  desk.channels[0].level_db = 2;
  await sleep(1200);
  await press('.au-transport', 'CUE');
  assert.equal(await evaluate(`${keyIn('.au-transport', 'ABORT')}.disabled`), false, 'a cue must not end the pass');
  await press('.au-timeline', 'DRAW');
  const [laneLeft, laneTop] = await evaluate(`(() => { const box = document.querySelector('.au-timeline-lanes').getBoundingClientRect(); return [box.x, box.y]; })()`);
  await mouse('mousePressed', laneLeft + 40, laneTop + 10, 1);
  await mouse('mouseMoved', laneLeft + 140, laneTop + 30, 1);
  await mouse('mouseReleased', laneLeft + 140, laneTop + 30);
  await sleep(300);
  assert.equal(await evaluate(`${keyIn('.au-transport', 'ABORT')}.disabled`), false, 'drawing must not end the pass');
  await press('.au-timeline', 'SELECT');
  proved('CUE and a DRAW stroke leave the open pass open');
  await press('.au-transport', 'STOP');
  await press('.au-transport', 'RECORD');
  await sleep(600);
  const identifiers = await evaluate(`[...document.querySelectorAll('.au-timeline-head')].filter((row) => !row.hidden).map((row) => row.title)`);
  for (const wanted of ['console CH001 fader', 'console CH002 mute', 'routing MTX01 input01.on', 'keys LINE02', 'processing PREMIX01 gain']) {
    assert.ok(identifiers.some((title) => title.startsWith(wanted)), `no track ${wanted} among ${identifiers.join(' | ')}`);
  }
  proved(`tracks start on fader, mute, route, talk key and parameter moves (${identifiers.length} tracks, ${await lines()} lines)`);

  const playAll = async () => {
    await locateStart();
    await sleep(700);
    posts = [];
    await press('.au-transport', 'RUN');
    await sleep(8000);
    await press('.au-transport', 'STOP');
    await sleep(400);
  };
  const assertPlayed = (label) => {
    assert.ok(posted('/api/faders', (body) => body.ch === 1 && body.level_db === -4).length, `${label}: fader -4`);
    assert.ok(posted('/api/faders', (body) => body.ch === 1 && body.level_db === 2).length, `${label}: fader 2`);
    assert.ok(posted('/api/faders', (body) => body.ch === 2 && body.on === false).length, `${label}: mute`);
    assert.ok(posted('/api/matrix', (body) => body.on === true).length, `${label}: route`);
    assert.ok(posted('/api/params', (body) => body.value === -6).length, `${label}: parameter`);
  };
  await playAll();
  assertPlayed('TOUCH');
  assert.equal(posted('/api/coms', () => true).length, 0, 'talk key sent without TALK ARM');
  proved('TOUCH plays the take back to the Tap; the talk key is not sent unarmed');
  await press('.au-set-all', 'READ');
  await playAll();
  assertPlayed('READ');
  assert.equal(posted('/api/coms', () => true).length, 0);
  proved('READ plays back too');
  await press('.au-mode-options', 'TALK ARM');
  await playAll();
  assert.ok(posted('/api/coms', (body) => body['xp']?.on === true).length, 'armed talk key not sent');
  assert.ok(posted('/api/coms', (body) => body['xp']?.on === false).length, 'armed talk key not let go');
  await press('.au-mode-options', 'TALK ARM');
  proved('TALK ARM sends the talk key and its release');

  await press('.au-mode-options', 'REL');
  assert.equal(await pressed('.au-mode-options', 'REL'), 'true');
  await press('.au-mode-options', 'ABS');
  assert.equal(await pressed('.au-mode-options', 'ABS'), 'true');
  await click(`document.querySelector('.au-timeline-head .wbs-key')`);
  await sleep(200);
  assert.equal(await text('.au-safe-count'), '1 SAFE');
  await click(`document.querySelector('.au-timeline-head .wbs-key')`);
  await sleep(200);
  assert.equal(await text('.au-safe-count'), '0 SAFE');
  proved('ABS and REL keys; SAFE in the timeline repaints AUTOMATION');

  await press('.au-set-all', 'TOUCH');
  await locateStart();
  await sleep(700);
  const kept = await lines();
  await press('.au-transport', 'RECORD');
  await sleep(400);
  desk.channels[2].level_db = -33;
  await sleep(900);
  assert.ok(await lines() > kept, 'the pass wrote nothing');
  await press('.au-transport', 'ABORT');
  await press('.au-transport', 'ABORT?');
  await sleep(600);
  await press('.au-transport', 'RECORD');
  await sleep(300);
  assert.equal(await lines(), kept);
  proved('ABORT (pressed twice) discards the pass');

  await press('.au-transport', 'UNDO');
  await sleep(500);
  const undone = await lines();
  assert.ok(undone < kept, `undo left ${undone} of ${kept}`);
  await press('.au-transport', 'REDO');
  await sleep(500);
  assert.equal(await lines(), kept);
  proved(`UNDO (${kept} to ${undone} lines) and REDO`);

  // READ left the soft switches reading: a recall is written on them in LATCH.
  await press('.au-set-all', 'LATCH');
  await press('.au-transport', 'RECORD');
  await sleep(600);
  const unrecorded = await lines();
  await typeInto('.au-snapshots input[data-field="snapshot"]', 'INTRO');
  // Each event is awaited before the next one is made: two between two looks of the page would be one.
  const recorded = (count) => until(async () => await lines() >= unrecorded + count, async () => `${await lines()} lines, ${unrecorded + count} expected`);
  await press('.au-snapshots', 'STORE');
  await recorded(2);
  await press('.au-snapshots', 'RECALL');
  await recorded(4);
  await press('.au-snapshots', 'CUE');
  await until(() => evaluate(`!${keyIn('.au-snapshots', 'GO')}.disabled`), () => 'GO is still disabled');
  await press('.au-snapshots', 'GO');
  await recorded(5);
  recallScene(1);
  await recorded(6);
  await press('.au-transport', 'STOP');
  await sleep(600);
  assert.deepEqual(posted('/api/snapshot', () => true).map((post) => post.body.action), ['store', 'recall', 'cues', 'go']);
  const made = await evaluate(`[...document.querySelectorAll('.au-timeline-head')].map((row) => row.title).filter((title) => title.startsWith('system SNAPSHOT')).join(' | ')`);
  assert.ok(made.includes('system SNAPSHOT store') && made.includes('system SNAPSHOT recall'), `snapshot tracks: ${made}`);
  // One store, and three recalls of the same snapshot (RECALL, GO, and one made elsewhere), after two start presets.
  assert.equal(await lines(), unrecorded + 6);
  proved('the Tap snapshot store and each recall, the same one again too, are events');
  await press('.au-transport', 'RECORD');
  posts = [];
  await playAll();
  assert.equal(posted('/api/snapshot', () => true).length, 0, 'playback replayed a recall');
  assert.equal(posted('/api/statebase', (body) => 'SNAPSHOT' in body).length, 0);
  proved('playback does not replay a recall');
  const total = await lines();

  await typeInto('.au-takes input[data-field="title"]', 'END TO END');
  const takeNames = () => evaluate(`[...document.querySelectorAll('.au-takes .au-take-list .au-item')].map((item) => item.textContent)`);
  // Each pass that was kept is already a version.
  assert.ok((await takeNames()).length >= 2, `versions saved by the passes: ${await takeNames()}`);
  proved(`each kept pass is saved as a version (${(await takeNames()).length})`);
  await press('.au-takes', 'SAVE');
  await sleep(600);
  assert.equal(await text('.au-state'), 'VERSION 1');
  await load('Page.reload');
  await press('.au-takes', 'NEW');
  await sleep(700);
  // The take read back from the journal is not known to be saved, so NEW asks.
  if (await lines()) await press('body', 'LEAVE IT');
  await sleep(700);
  assert.equal(await lines(), 0);
  await click(`[...document.querySelectorAll('.au-takes .au-take-list .au-item')].find((item) => item.textContent.startsWith('END') && item.textContent.endsWith(' V1'))`);
  await sleep(900);
  assert.equal(await lines(), total);
  proved('SAVE, reload, NEW, load the take again: the same lines');

  // RECORD starts note finding; a note and a fader move then stand on one time code.
  await press('.au-takes', 'NEW');
  await sleep(700);
  const downloads = mkdtempSync(join(tmpdir(), 'automation-downloads-'));
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
  await press('.au-transport', 'RECORD');
  await sleep(1500);
  assert.equal(listeners.size, 1, 'RECORD did not start note finding');
  sounding = true;
  await sleep(1500);
  desk.channels[0].level_db = -7;
  await sleep(1500);
  sounding = false;
  await sleep(1000);
  await press('.au-transport', 'STOP');
  await press('.au-transport', 'RECORD');
  await sleep(900);
  assert.equal(listeners.size, 0, 'note finding went on after RECORD was off');
  const rowsNow = () => evaluate(`[...document.querySelectorAll('.au-edl-line')].filter((row) => !row.hidden).map((row) => [...row.children].map((cell) => cell.textContent))`);
  const rows = await rowsNow();
  const noteRow = rows.find((row) => row[3].startsWith('NOTE.V') && !row.includes('PRESET'));
  const faderRow = rows.find((row) => row[3] === 'CH001' && row.join(' ').includes('-7'));
  assert.ok(noteRow && faderRow, `no note or no fader move: ${rows.map((row) => row.join(' ')).join(' | ')}`);
  assert.ok(rows.every((row) => /^\d\d:\d\d:\d\d$/.test(row[2])), 'a line with no time of day');
  console.log(`    note  ${noteRow.join(' ')}\n    fader ${faderRow.join(' ')}`);
  proved('RECORD starts note finding; notes and console events stand on one time code with the time of day');
  await typeInto('.au-locate-field', faderRow[1]);
  await sleep(700);
  await press('.au-takes', 'MIDI');
  await press('.au-takes', 'EDL');
  // Chrome writes a file under another name first, for as long as a busy computer needs.
  await until(() => downloaded.length >= 2, () => `downloads completed: ${downloaded.join(', ') || 'none'}`);
  assert.deepEqual(readdirSync(downloads).map((name) => name.slice(name.indexOf('.'))).sort(), ['.edl.jsonl', '.mid']);
  proved('.mid and .edl.jsonl download');
  if (shots) {
    mkdirSync(shots, { recursive: true });
    writeFileSync(join(shots, 'notes-and-moves.png'), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  }
  rmSync(downloads, { recursive: true, force: true });
  await press('.au-takes', 'TAP LOG');
  await sleep(700);
  if ((await rowsNow()).some((row) => row[3].startsWith('NOTE'))) await press('body', 'LEAVE IT');
  await sleep(900);
  const logged = await rowsNow();
  assert.deepEqual(logged.map((row) => [row[2], row[3]]), [['12:00:00', 'CH001'], ['12:00:00', 'JOURNAL.COMS.TALK'], ['12:00:01', 'CH001'], ['12:00:02', 'JOURNAL.COMS.TALK'], ['12:00:02', 'CH001']]);
  await locateStart();
  await sleep(500);
  posts = [];
  await press('.au-transport', 'RUN');
  await sleep(3500);
  await press('.au-transport', 'STOP');
  assert.ok(posted('/api/faders', (body) => body.ch === 1 && body.level_db === -30).length, 'the journalled move was not played');
  assert.ok(posted('/api/faders', (body) => body.ch === 1 && body.level_db === -5).length, 'the second keyframe was not played');
  assert.equal(posted('/api/coms', () => true).length, 0, 'a command of the journal was sent');
  proved('TAP LOG loads the journal of the Tap, plays its moves and sends no other command of it');
  /* ── the review notes ── */
  const recording = '019b7212-0000-7000-8000-0000000000f1';
  const hostile = '<img src="x" onerror="window.broken = 1"> too loud';
  notesTap.others = [{ asset: '019b7212-0000-7000-8000-0000000000f2', steps: 1, revision: 1, note: { identifier: 'source', text: hostile, state: 'open' },
    places: [{ sample: 96000, 'sample_rate': 48000, certainty: 'nearest' }], reason: null }];
  const keyboard = async (name, code = 0) => {
    const parameters = { key: name, windowsVirtualKeyCode: code, ...(name.length === 1 ? { text: name } : {}) };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...parameters });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, windowsVirtualKeyCode: code });
    await sleep(150);
  };
  /** Types on the dot keyboard of the console, which a press or a key has opened, and keeps the text with Enter. */
  const typeOnKeyboard = async (title, text) => {
    await until(() => evaluate(`document.querySelector('.dm-kbd-title')?.textContent === 'NAME · ${title}'`), () => evaluate(`document.querySelector('.dm-kbd-title')?.textContent ?? 'no dot keyboard'`));
    await click(`document.querySelector('.dm-kbd [data-k="CLEAR"]')`);
    for (const character of text) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: character, text: character });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: character });
    }
    await keyboard('Enter', 13);
    await until(() => evaluate(`!document.querySelector('.dm-kbd')`), () => 'the dot keyboard stayed open');
  };
  const typeOnScreen = async (name, title, text) => {
    await click(`document.querySelector('.au-review-${name}')`);
    await typeOnKeyboard(title, text);
    await sleep(200);
  };
  const noteLines = () => evaluate(`[...document.querySelectorAll('.au-review-note')].map((line) => line.textContent)`);
  const noteState = () => evaluate(`document.querySelector('.au-review-state').title`);
  const sent = (action) => notesTap.posts.filter((post) => post.action === action);
  await press('.au-timeline', 'REVIEW');
  assert.equal(await evaluate(`document.querySelectorAll('.au-review input, .au-review textarea').length`), 0, 'the strip has a native text field');
  await typeOnScreen('recording', 'RECORDING UUID', 'not a uuid');
  assert.deepEqual(await evaluate(`[document.querySelector('.au-review-recording').getAttribute('aria-invalid'), document.querySelector('.au-review-recording').dataset.shown]`), ['true', 'NOT A UUID']);
  await typeOnScreen('recording', 'RECORDING UUID', recording);
  assert.equal(await evaluate(`document.querySelector('.au-review-recording').getAttribute('aria-invalid')`), 'false');
  await until(async () => (await noteLines()).length === 1, noteState);
  await typeOnScreen('start', 'START OF THE RECORDING', '00:00:10:00');
  const [foreign] = await noteLines();
  assert.ok(foreign.startsWith('00:00:12:00') && foreign.includes(hostile) && foreign.includes('NEAREST SAMPLE, FROM THE SOURCE'), foreign);
  assert.deepEqual(await evaluate(`[document.querySelectorAll('.au-timeline img').length, window.broken ?? null]`), [0, null]);
  proved('REVIEW: a note of the source stands at its time, says that the place is the nearest, and its text is text');

  await typeInto('.au-locate-field', '00:00:13:00');
  await keyboard('n', 78);
  await typeOnKeyboard('NOTE', 'Door slam');
  await until(() => notesTap.notes.size === 1, noteState);
  assert.deepEqual(sent('add')[0].note.position, { sample: 144000, 'sample_rate': 48000 });
  await until(async () => !(await noteLines()).some((line) => line.includes('WAITS')), noteState);
  assert.ok(await evaluate(`document.activeElement.classList.contains('au-review-list')`), 'the list has not the focus after the keyboard');
  await keyboard('a', 65);
  await typeOnKeyboard('ANSWER', 'Cut it');
  await until(() => sent('answer').length === 1, noteState);
  await keyboard('d', 68);
  await until(() => [...notesTap.notes.values()][0].note.state === 'done', noteState);
  assert.ok(await evaluate(`!!${keyIn('.au-timeline', 'REOPEN')}`));
  proved('N writes a note on its sample, A answers it and D closes it, by the keyboard alone');

  // The range is in the first seconds of the take: the recording starts there for this step.
  await typeOnScreen('start', 'START OF THE RECORDING', '00:00:00:00');
  await press('.au-timeline', 'HOME');
  const [rulerLeft, rulerTop] = await evaluate(`(() => { const box = document.querySelector('.au-timeline-ruler').getBoundingClientRect(); return [box.x, box.y]; })()`);
  for (const [type, across, buttons] of [['mousePressed', 40, 1], ['mouseMoved', 120, 1], ['mouseReleased', 120, 0]]) {
    await send('Input.dispatchMouseEvent', { type, 'x': rulerLeft + across, 'y': rulerTop + 10, button: 'left', buttons, clickCount: 1, modifiers: 8 });
  }
  await press('.au-timeline', 'ADD RANGE');
  await typeOnKeyboard('NOTE', 'Whole phrase');
  await until(() => sent('add').length === 2, noteState);
  const ranged = sent('add')[1].note;
  assert.ok(ranged.text === 'Whole phrase' && ranged.position.duration_samples > 0, JSON.stringify(ranged));
  await typeOnScreen('start', 'START OF THE RECORDING', '00:00:10:00');
  await typeInto('.au-locate-field', '00:00:13:00');
  proved(`ADD RANGE puts a note on the selected time (${ranged.position.duration_samples} samples)`);

  const notesBefore = notesTap.notes.size;
  notesTap.there = false;
  await typeOnScreen('text', 'NOTE', 'Written while the Tap was away');
  await until(async () => (await noteState()).startsWith('NO TAP, 1 WAITING'), noteState);
  await load('Page.reload');
  await press('.au-timeline', 'REVIEW');
  await until(async () => (await noteLines()).some((line) => line.includes('while the Tap was away') && line.includes('WAITS FOR THE TAP')), noteState);
  notesTap.there = true;
  await until(() => notesTap.notes.size === notesBefore + 1, noteState);
  await until(async () => !(await noteState()).includes('WAITING'), noteState);
  await sleep(300);
  assert.equal([...notesTap.notes.values()].filter((kept) => kept.note.text === 'Written while the Tap was away').length, 1);
  proved('NO TAP is said; the note stays over a reload and is sent once when the Tap is back');

  const contested = [...notesTap.notes.values()].at(-1);
  contested.note.answers = [{ identifier: 'other', text: 'I am on it' }];
  contested.revision = ++notesTap.revision;
  await click(`[...document.querySelectorAll('.au-review-note')].find((line) => line.textContent.includes('while the Tap was away'))`);
  await press('.au-timeline', 'DONE');
  await until(async () => (await noteState()).includes('SOMEBODY ELSE CHANGED IT'), noteState);
  assert.equal(contested.note.state, 'open');
  await until(async () => (await noteLines()).some((line) => line.includes('I am on it')), noteState);
  proved('a note that somebody else answered meanwhile is not closed over the answer');

  const noteFiles = mkdtempSync(join(tmpdir(), 'automation-downloads-'));
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: noteFiles, eventsEnabled: true });
  const files = downloaded.length;
  await press('.au-takes', 'EDL');
  await until(() => downloaded.length > files, () => 'no file');
  const exported = readFileSync(join(noteFiles, readdirSync(noteFiles)[0]), 'utf8').split('\n').filter((line) => line.includes('"marker"')).map((line) => JSON.parse(line));
  rmSync(noteFiles, { recursive: true, force: true });
  assert.ok(exported.some((marker) => marker.label === `NOTE OPEN: ${hostile}` && Math.abs(marker.time - 12) < 0.05), JSON.stringify(exported));
  assert.ok(!exported.some((marker) => marker.label.includes('Door slam')), 'a note that is done is in the file');
  proved('the EDL file has the notes as markers');
  if (shots) {
    mkdirSync(shots, { recursive: true });
    writeFileSync(join(shots, 'review-notes.png'), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  }
  // The requests that the fake left without an answer.
  for (let place = errors.length - 1; place >= 0; place -= 1) if (/\/api\/catalogue\/notes/.test(errors[place])) errors.splice(place, 1);

  await press('.au-transport', 'FULL SCREEN');
  await sleep(500);
  assert.equal(await evaluate('!!document.fullscreenElement'), true);
  await press('.au-transport', 'FULL SCREEN');
  await sleep(500);
  assert.equal(await evaluate('!!document.fullscreenElement'), false);
  proved('FULL SCREEN fills the screen and leaves it');

  // MIDI (Musical Instrument Digital Interface) Time Code and Machine Control, with an output and an input of the test: no MIDI port is opened.
  await evaluate(`(() => {
    window.midiSent = [];
    const output = { id: 'test-output', name: 'TEST OUTPUT', send: (data) => window.midiSent.push([...data]) };
    window.midiInput = { id: 'test-input', name: 'TEST INPUT', onmidimessage: null };
    navigator.requestMIDIAccess = () => Promise.resolve({ outputs: new Map([[output.id, output]]), inputs: new Map([[window.midiInput.id, window.midiInput]]), onstatechange: null });
  })()`);
  const midiSent = () => evaluate('window.midiSent.splice(0)');
  const machineCommands = async () => (await midiSent()).filter((data) => data[0] === 0xf0 && data[3] === 6).map((data) => data[4]);
  const midiIn = (bytes) => evaluate(`window.midiInput.onmidimessage({ data: new Uint8Array(${JSON.stringify(bytes)}) })`);
  const outputList = () => evaluate(`(() => { const list = document.querySelector('.au-midi-output'); return { hidden: list.hidden, names: [...list.options].map((option) => option.textContent) }; })()`);
  const timeShown = () => evaluate(`(() => { const screen = document.querySelector('[data-part="time"]'); return !screen.hidden && screen.offsetWidth > 0 && /^\\d\\d[:;]/.test(screen.textContent.trim()); })()`);
  assert.equal((await outputList()).hidden, true);
  await press('.au-transport', 'MMC');
  await sleep(300);
  assert.deepEqual(await outputList(), { hidden: false, names: ['PICK A MIDI OUTPUT', 'TEST OUTPUT'] });
  assert.equal(await timeShown(), true, 'the time screen stays: the list of outputs is another element');
  await press('.au-transport', 'RUN');
  await sleep(300);
  await press('.au-transport', 'STOP');
  assert.deepEqual(await midiSent(), [], 'nothing is sent before an output is picked');
  await evaluate(`(() => { const list = document.querySelector('.au-midi-output'); list.value = 'test-output'; list.dispatchEvent(new Event('change')); })()`);
  await typeInto('.au-locate-field', '00:01:10:00');
  await press('.au-transport', 'RUN');
  await sleep(300);
  await press('.au-transport', 'STOP');
  assert.deepEqual(await machineCommands(), [0x44, 0x02, 0x01], 'LOCATE, RUN and STOP go out as locate, play and stop');
  await midiIn([0xf0, 0x7f, 0x7f, 0x06, 0x44, 0x06, 0x01, 0x60, 0, 30, 0, 0, 0xf7]);
  assert.match(await text('[data-part="time"]'), /^00:00:30/, 'a locate that comes in is gone to');
  await midiIn([0xf0, 0x7f, 0x7f, 0x06, 0x02, 0xf7]);
  await sleep(600);
  assert.equal(await pressed('.au-transport', 'RECORD'), 'false');
  assert.doesNotMatch(await text('[data-part="time"]'), /^00:00:30[:;]00/, 'a play that comes in runs the time');
  await midiIn([0xf0, 0x7f, 0x7f, 0x06, 0x01, 0xf7]);
  const stoodAt = await text('[data-part="time"]');
  await sleep(400);
  assert.equal(await text('[data-part="time"]'), stoodAt, 'a stop that comes in stops the time');
  assert.deepEqual(await machineCommands(), [], 'what came in is not sent back');
  proved('MMC: the transport goes to the picked MIDI output, and commands from a MIDI input are obeyed');
  await press('.au-transport', 'MTC OUT');
  await sleep(200);
  await press('.au-transport', 'RUN');
  await sleep(500);
  await press('.au-transport', 'STOP');
  const afterTimeCode = await midiSent();
  assert.ok(afterTimeCode.filter((data) => data[0] === 0xf1).length >= 20, 'quarter frames of time code while time runs');
  assert.ok(afterTimeCode.some((data) => data[0] === 0xf0 && data[3] === 1), 'a full frame at the start or the stop');
  assert.equal(await pressed('.au-transport', 'MTC OUT'), 'true');
  await press('.au-transport', 'MTC OUT');
  await press('.au-transport', 'MMC');
  await sleep(200);
  assert.equal((await outputList()).hidden, true, 'both keys out: the list goes');
  await press('.au-transport', 'RUN');
  await sleep(300);
  await press('.au-transport', 'STOP');
  assert.deepEqual(await midiSent(), [], 'both keys out: nothing is sent');
  proved('MTC OUT sends time code to the picked output; with both keys out nothing is sent');

  if (shots) {
    mkdirSync(shots, { recursive: true });
    const take = async (name) => {
      const { data } = await send('Page.captureScreenshot');
      writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    };
    const overflow = () => evaluate(`(() => ({ page: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      panels: [...document.querySelectorAll('.au-panel > .au-body')].map((body) => [body.parentElement.getAttribute('aria-label'), body.scrollWidth - body.clientWidth, body.scrollHeight - body.clientHeight]).filter((panel) => panel[1] > 1 || panel[2] > 1) }))()`);
    for (const [width, height] of [[1906, 1072], [1920, 1080], [2560, 1400], [3840, 2100], [1000, 900]]) {
      await size(width, height);
      await open('?theme=wbs-ca');
      await press('.au-timeline', 'FIT');
      await sleep(400);
      await take(`size-${width}x${height}`);
      console.log(`size ${width}x${height} overflow ${JSON.stringify(await overflow())}`);
    }
    await size(1906, 1072);
    for (const look of ['wbs-ca', 'wbs-dark', 'mxl', 'leitch', 'mccurdy-light', 'mccurdy-dark']) {
      await open(`?theme=${look}`);
      await press('.au-timeline', 'FIT');
      await click(`document.querySelector('.au-timeline-head')`);
      await sleep(400);
      await take(`theme-${look}`);
      console.log(`theme ${look} overflow ${JSON.stringify(await overflow())}`);
    }
  }

  assert.deepEqual(forbidden, [], 'the page asked the real Tap');
  assert.deepEqual(errors, [], 'console errors');
  proved('no console error or warning, and nothing asked port 8467');
  socket.close();
} catch (error) {
  if (errors.length) console.log('page errors:', errors.slice(0, 8));
  throw error;
} finally {
  // Chrome writes to its profile until it has ended, and its helper processes a moment longer.
  const ended = chrome.exitCode !== null || chrome.signalCode !== null ? undefined : once(chrome, 'exit');
  chrome.kill();
  server.close();
  server.closeAllConnections();
  await ended;
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

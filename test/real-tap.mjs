/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A real Ward-Beck Audio Tap for a test, and a headless Chrome that opens the editor on it.
 *
 * The test Tap never touches the installed one: a port of its own (never 8467), every control port free
 * (host/tests/test-tap-ports.mjs of the Tap), a scratch folder for its shared memory, settings, state, log and audio,
 * a dry run (WBS_DRY_RUN=1: no system audio is touched), loopback only, nothing sent to the network (WBS_AES67_TTL=0,
 * no announcements), and only the modules that the test names. It runs in the split mode. The page comes from the
 * test Tap itself, so its own origin is its Tap; Chrome cannot resolve port 8467 at all.
 *
 * Used by test/midi-alignment.mjs and test/tap-log.mjs. Needs: Node 24, Chrome, a built Tap and a built XTM
 * (Ward-Beck XTM console).
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Waits until `probe` gives something, at most `seconds`; `what` names the wait in the failure. */
export async function until(probe, seconds, what) {
  const limit = Date.now() + seconds * 1000;
  for (;;) {
    const found = await probe();
    if (found) return found;
    assert.ok(Date.now() < limit, `waited ${seconds} seconds: ${what}`);
    await sleep(100);
  }
}

/**
 * Starts a test Tap. `checkout` is the folder of the Audio Tap repository (its binary is target/debug or
 * target/release, or `binary`), `site` the built XTM that it serves, `modules` the processes it runs beside the core.
 * Gives its address, its scratch folder, `get` and `post` for its routes, and `stop`.
 */
export async function startTap({ checkout, binary, site, modules, environment = {} }) {
  const { freePort, tapPortEnvironment } = await import(pathToFileURL(join(checkout, 'host/tests/test-tap-ports.mjs')).href);
  const program = binary ?? ['debug', 'release'].map((profile) => join(process.env.CARGO_TARGET_DIR ?? join(checkout, 'target'), profile, 'ward-beck-audio-tap'))
    .find((path) => { try { readFileSync(path, { flag: 'r' }).subarray(0, 0); return true; } catch { return false; } });
  assert.ok(program, 'no built Audio Tap: cargo build -p ward-beck-audio-tap');
  const folder = mkdtempSync(join(tmpdir(), 'automation-real-tap-'));
  for (const part of ['shm', 'log', 'carts', 'config', 'data', 'state', 'audio', 'home', 'cache', 'runtime']) mkdirSync(join(folder, part));
  const port = await freePort();
  assert.notEqual(port, 8467);
  const child = spawn(program, ['--no-browser'], {
    detached: true,
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH, LANG: 'C.UTF-8', ...(await tapPortEnvironment()),
      HOME: join(folder, 'home'), XDG_CONFIG_HOME: join(folder, 'config'), XDG_DATA_HOME: join(folder, 'data'), XDG_STATE_HOME: join(folder, 'state'),
      XDG_CACHE_HOME: join(folder, 'cache'), XDG_RUNTIME_DIR: join(folder, 'runtime'), TMPDIR: join(folder, 'cache'),
      WBS_PORT: String(port), WBS_BIND: '127.0.0.1', WBS_SHM_BASE: join(folder, 'shm'), WBS_LOG_FILE: join(folder, 'log/tap.log'),
      WBS_CARTS_DIR: join(folder, 'carts'), WBS_CONFIG: join(folder, 'config/tap.json'),
      WBS_DRY_RUN: '1', WBS_PROFILE: 'full', WBS_TEST_MODE: '1', WBS_PROCESSES: 'racks', WBS_MODULES: modules.join(','),
      WBS_AES67_TTL: '0', WBS_AES67_SAP: '0', WBS_NO_BROWSER: '1', WBS_PANEL_PORTS: '0', WBS_SITE: site,
      ...environment
    }
  });
  const address = `http://127.0.0.1:${port}`;
  const ask = async (path, options) => {
    const response = await fetch(`${address}${path}`, { signal: AbortSignal.timeout(20000), ...options });
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: response.status, body };
  };
  const tap = {
    address, port, folder, audio: join(folder, 'audio'),
    log: () => { try { return readFileSync(join(folder, 'log/tap.log'), 'utf8'); } catch { return ''; } },
    get: async (path) => (await ask(path)).body,
    /** Posts a command as the client `from`; a refusal fails the test. */
    post: async (path, body, from = 'test') => {
      const answer = await ask(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WBS-Client': from }, body: JSON.stringify(body) });
      assert.ok(answer.status < 400, `POST ${path} ${JSON.stringify(body)}: ${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`);
      return answer.body;
    },
    /** Ends the Tap and its rack processes, and removes the scratch folder (kept with `keep`, to look at it). */
    stop: async (keep = false) => {
      try { process.kill(-child.pid, 'SIGINT'); } catch { /* gone already */ }
      await sleep(1500);
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone already */ }
      if (!keep) rmSync(folder, { recursive: true, force: true });
    }
  };
  try {
    await until(async () => { try { return (await ask('/api/status')).status === 200; } catch { return false; } }, 180, `the test Tap answers on ${address}`);
  } catch (failure) {
    console.error(tap.log().split('\n').slice(-30).join('\n'));
    await tap.stop();
    throw failure;
  }
  return tap;
}

/**
 * Starts a headless Chrome on a debugging port that it picks itself. Gives `send` (one DevTools command), `evaluate`
 * (an expression in the page), `open` (a page of `origin`), the script `errors` of the page, and `stop`.
 */
export async function startChrome(origin) {
  const profile = mkdtempSync(join(tmpdir(), 'automation-real-tap-chrome-'));
  const chrome = spawn('google-chrome', ['--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run', '--deny-permission-prompts',
    '--disable-component-update', '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP *:8467 ~NOTFOUND', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  // The other processes of Chrome still write in the profile for a moment after the first one is killed: the folder is
  // removed when they are gone, or it would be left half full.
  const stop = () => {
    chrome.kill('SIGKILL');
    spawnSync('sleep', ['0.5']);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const debugPort = await until(() => { try { return readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { return ''; } }, 60, 'Chrome starts');
    const page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((target) => target.type === 'page');
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const waiting = new Map();
    const errors = [];
    let number = 0;
    const send = (method, parameters = {}) => new Promise((resolve, reject) => {
      waiting.set(++number, { resolve, reject });
      socket.send(JSON.stringify({ id: number, method, params: parameters }));
    });
    socket.onmessage = (message) => {
      const { id, result, error, method, params: event } = JSON.parse(message.data);
      if (id) {
        const { resolve, reject } = waiting.get(id);
        waiting.delete(id);
        if (error) reject(new Error(error.message)); else resolve(result);
      } else if (method === 'Runtime.exceptionThrown') errors.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text);
      else if ((method === 'Network.requestWillBeSent' && /:8467\b/.test(event.request.url)) || (method === 'Network.webSocketCreated' && /:8467\b/.test(event.url))) errors.push(`THE INSTALLED TAP WAS ASKED: ${event.request?.url ?? event.url}`);
    };
    await new Promise((resolve) => { socket.onopen = resolve; });
    for (const domain of ['Runtime', 'Network', 'Page']) await send(`${domain}.enable`);
    await send('Network.setBlockedURLs', { urls: ['*:8467*'] });
    await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    const open = async (path) => {
      await send('Page.navigate', { url: `${origin}${path}` });
      await until(() => evaluate('document.readyState === "complete"'), 60, `${path} loads`);
    };
    /** Clicks the visible key with this lettering inside `scope`, by a real mouse press and release. */
    const press = async (scope, lettering) => {
      const place = await until(() => evaluate(`(() => { const found = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((button) => button.textContent.trim() === ${JSON.stringify(lettering)} && button.offsetParent);
        if (!found) return null; found.scrollIntoView({ block: 'nearest' }); const box = found.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })()`), 20, `the key ${lettering} in ${scope}`);
      const mouse = (type, buttons) => send('Input.dispatchMouseEvent', { type, 'x': place[0], 'y': place[1], button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: 1 });
      await mouse('mouseMoved', 0);
      await mouse('mousePressed', 1);
      await mouse('mouseReleased', 0);
      await sleep(150);
    };
    return { send, evaluate, open, press, errors, stop };
  } catch (failure) {
    stop();
    throw failure;
  }
}

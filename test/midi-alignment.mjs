/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The `.mid` export lines up with the SPROCKETS audio files (XTM (Ward-Beck XTM console) issue 350, the last open point
 * of its "Done when"), proved against a real Audio Tap and not by computation alone.
 *
 *   node test/midi-alignment.mjs <built XTM folder> <Audio Tap checkout> [--keep]
 *   node test/midi-alignment.mjs --compare <folder of a kept run>
 *
 * What it does:
 * 1. Starts a test Tap (test/real-tap.mjs: its own port and folders, a dry run, nothing on the network) with the
 *    console, SPROCKETS and the listening socket. The 1 kHz reference tone feeds channel 1; the channel is off.
 * 2. SPROCKETS records the console's master output. The editor (headless Chrome, the page of the test Tap) records with
 *    RECORD, every control in LATCH, and listens for notes on the same master output.
 * 3. Pass 1: channel 1 is switched on for a second and off again, three times. Each one is a mark: a burst of tone in
 *    the audio, a move of the channel's ON key on the console, and a found note.
 * 4. STOP. SPROCKETS stops and starts again, so the second pass has an audio file of its own. LOCATE to one minute.
 * 5. Pass 2: three more marks. STOP, and the MIDI key of TAKES exports the `.mid` file.
 * 6. The comparison. Audio: the time of day of the start and end of each burst is the time reference of its Broadcast
 *    WAVE file (`bext`, samples since UTC (Coordinated Universal Time) midnight) plus the place of the sample. `.mid`:
 *    the SMPTE (Society of Motion Picture and Television Engineers) offset of the file plus the ticks of each event
 *    through the tempo map. Every console move and every note must stand within the tolerance of its burst.
 *
 * The tolerances say what the editor can do today. It learns of a console move by asking the Tap ten times a second
 * and takes the time when it sees the move, so a move stands up to a tenth of a second late, plus the time the page
 * and the Tap take to answer. A note is found from windows of a tenth of a second. Neither is sample accurate.
 *
 * Exit 0: every mark of both passes lines up. The differences are printed.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep, startChrome, startTap, until } from './real-tap.mjs';

/** An event of the `.mid` file may stand this far from its command in the journal of the Tap, in seconds. */
export const COMMAND_TOLERANCE_SECONDS = 0.3;
/** An event of the `.mid` file may stand this far from its sound in the audio file, in seconds. */
export const SOUND_TOLERANCE_SECONDS = 0.3;
const SAMPLE_RATE = 48000;
const DAY_SECONDS = 86400;
const TONE_FLOW = 'wbs-flow-ref-tone';
const MARKS = 3;
const MARK_MILLISECONDS = 1000;

/** The difference of two times of day over the shortest way round midnight. */
const apart = (first, second) => {
  const difference = ((first - second) % DAY_SECONDS + DAY_SECONDS) % DAY_SECONDS;
  return difference > DAY_SECONDS / 2 ? difference - DAY_SECONDS : difference;
};

/** Reads a Broadcast WAVE file: its time reference, and the peak of each ten samples of its first channel. */
export function readWave(path) {
  const bytes = readFileSync(path);
  assert.equal(bytes.toString('latin1', 0, 4), 'RIFF', `${path} is not a RIFF file`);
  let timeReference = null, channels = 0, width = 0, data = null;
  for (let place = 12; place + 8 <= bytes.length;) {
    const name = bytes.toString('latin1', place, place + 4);
    const size = bytes.readUInt32LE(place + 4);
    const start = place + 8;
    if (name === 'bext') timeReference = bytes.readUInt32LE(start + 338) + bytes.readUInt32LE(start + 342) * 2 ** 32;
    if (name === 'fmt ') { channels = bytes.readUInt16LE(start + 2); width = bytes.readUInt16LE(start + 14) / 8; }
    if (name === 'data') data = bytes.subarray(start, Math.min(bytes.length, start + size));
    place = start + size + (size % 2);
  }
  assert.ok(timeReference !== null && data && channels && width === 3, `${path}: a 24-bit Broadcast WAVE with a bext chunk is wanted`);
  const frames = Math.floor(data.length / (channels * width));
  const levels = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) levels[frame] = Math.abs(data.readIntLE(frame * channels * width, 3)) / 2 ** 23;
  return { timeReference, levels };
}

/** The bursts of sound in a file, each as the time of day of its start and its end, in seconds. */
export function burstsOf({ timeReference, levels }) {
  let peak = 0;
  for (const level of levels) peak = Math.max(peak, level);
  if (peak < 0.001) return [];
  const threshold = peak / 10;
  /** A tone crosses zero, so sound ends only after this many quiet samples (five milliseconds). */
  const quiet = SAMPLE_RATE / 200;
  const bursts = [];
  let start = -1, last = -1;
  for (let frame = 0; frame < levels.length; frame++) {
    if (levels[frame] >= threshold) {
      if (start < 0) start = frame;
      last = frame;
    } else if (start >= 0 && frame - last > quiet) {
      bursts.push([start, last]);
      start = -1;
    }
  }
  if (start >= 0) bursts.push([start, last]);
  return bursts.map(([first, final]) => ({ start: ((timeReference + first) / SAMPLE_RATE) % DAY_SECONDS, end: ((timeReference + final) / SAMPLE_RATE) % DAY_SECONDS }));
}

/** Reads a variable length quantity at `place`; gives [value, the place after it]. */
function quantity(bytes, place) {
  let value = 0;
  for (;;) {
    const byte = bytes[place++];
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return [value, place];
  }
}

/** The seconds since midnight that an SMPTE offset names: frames counted as the editor's time codes count them. */
export function secondsOfOffset([hoursAndRate, minutes, seconds, frames, hundredths]) {
  const rate = (hoursAndRate >> 5) & 3;
  const hours = hoursAndRate & 0x1f;
  const part = frames + hundredths / 100;
  if (rate !== 2) return hours * 3600 + minutes * 60 + seconds + part / [24, 25, 30, 30][rate];
  // 29.97 with drop frame: two labels are left out each minute but each tenth one, and a frame lasts 1001 / 30000 seconds.
  const totalMinutes = hours * 60 + minutes;
  const count = (totalMinutes * 60 + seconds) * 30 + part - 2 * (totalMinutes - Math.floor(totalMinutes / 10));
  return count * 1001 / 30000;
}

/**
 * Reads a Standard MIDI (Musical Instrument Digital Interface) File of the editor: the time of day of its first tick,
 * and each note and each control change with its seconds from that tick (through the tempo map).
 */
export function readMidi(bytes) {
  assert.equal(bytes.toString('latin1', 0, 4), 'MThd');
  const division = bytes.readUInt16BE(12);
  const raw = [];
  let offset = null;
  const tempos = [{ tick: 0, microseconds: 500000 }];
  for (let place = 14; place < bytes.length;) {
    assert.equal(bytes.toString('latin1', place, place + 4), 'MTrk');
    const end = place + 8 + bytes.readUInt32BE(place + 4);
    let tick = 0, name = '';
    for (let at = place + 8; at < end;) {
      let delta;
      [delta, at] = quantity(bytes, at);
      tick += delta;
      const status = bytes[at++];
      if (status === 0xff) {
        const type = bytes[at++];
        let size;
        [size, at] = quantity(bytes, at);
        const body = bytes.subarray(at, at + size);
        if (type === 0x54) offset = [...body];
        if (type === 0x51) tempos.push({ tick, microseconds: body.readUIntBE(0, 3) });
        if (type === 0x03) name = body.toString('utf8');
        at += size;
      } else {
        const [first, second] = [bytes[at], bytes[at + 1]];
        at += 2;
        raw.push({ tick, track: name, kind: status & 0xf0, channel: status & 0x0f, first, second });
      }
    }
    place = end;
  }
  tempos.sort((one, other) => one.tick - other.tick);
  const secondsAt = (tick) => {
    let seconds = 0;
    for (const [position, tempo] of tempos.entries()) {
      const until = Math.min(tick, tempos[position + 1]?.tick ?? Infinity);
      if (until > tempo.tick) seconds += (until - tempo.tick) * tempo.microseconds / 1e6 / division;
    }
    return seconds;
  };
  return { offset, started: offset ? secondsOfOffset(offset) : null, events: raw.map((event) => ({ ...event, seconds: secondsAt(event.tick) })) };
}

/** Each wanted time with the nearest of the found ones: [wanted, found, found less wanted]. */
function matched(wanted, found) {
  return wanted.map((time) => {
    const nearest = found.reduce((best, each) => (Math.abs(apart(each, time)) < Math.abs(apart(best, time)) ? each : best), found[0] ?? NaN);
    return [time, nearest, apart(nearest, time)];
  });
}

/**
 * The comparison, on the folder of a run (kept with --keep): the audio files and journals in `audio`, the `.mid` file in
 * `downloads`. Throws when a mark does not line up.
 */
export function compare(folder) {
  const audio = join(folder, 'audio'), downloads = join(folder, 'downloads');
  const midi = readMidi(readFileSync(join(downloads, readdirSync(downloads).find((name) => name.endsWith('.mid')))));
  // The audio.
  const day = readdirSync(audio).map((name) => join(audio, name)).filter((path) => statSync(path).isDirectory());
  const files = day.flatMap((folder) => readdirSync(folder).filter((name) => name.endsWith('.wav')).map((name) => join(folder, name))).sort();
  assert.equal(files.length, 2, `two audio files, one for each pass: ${files}`);
  const bursts = files.map((path) => burstsOf(readWave(path)));
  assert.deepEqual(bursts.map((found) => found.length), [MARKS, MARKS], 'each audio file holds its three bursts of tone');

  // The commands, as the Tap wrote them in the journal of each audio file with its own sample clock.
  const commands = files.map((path) => readFileSync(path.replace(/\.wav$/, '.edl.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter((line) => line.type === 'event' && line.path === '/api/faders' && line.body?.ch === 1 && typeof line.body.on === 'boolean'));
  const commandTimes = (pass, on) => commands[pass].filter((line) => line.body.on === on).map((line) => (line.time_reference / SAMPLE_RATE) % DAY_SECONDS);
  assert.deepEqual(commands.map((found) => found.length), [2 * MARKS, 2 * MARKS], 'each journal of the Tap holds the six commands of its pass');

  // The .mid file.
  assert.ok(midi.started !== null, 'the .mid file has its SMPTE offset: the time of day of its first tick');
  const ofDay = (event) => (midi.started + event.seconds) % DAY_SECONDS;
  const keys = midi.events.filter((event) => event.kind === 0xb0 && event.channel === 0 && event.first === 20 && /CH001/.test(event.track));
  const notes = midi.events.filter((event) => event.kind === 0x90 || event.kind === 0x80);
  const report = { tolerance: { command: COMMAND_TOLERANCE_SECONDS, sound: SOUND_TOLERANCE_SECONDS }, files: [] };
  const worst = { command: 0, sound: 0, path: 0 };
  for (const [pass, found] of bursts.entries()) {
    const starts = found.map((burst) => burst.start), ends = found.map((burst) => burst.end);
    const moves = { on: keys.filter((event) => event.second >= 64).map(ofDay), off: keys.filter((event) => event.second < 64).map(ofDay) };
    const heard = { on: notes.filter((event) => event.kind === 0x90).map(ofDay), off: notes.filter((event) => event.kind === 0x80).map(ofDay) };
    const rows = {
      file: files[pass],
      // The editor against the Tap: the event of the .mid file less the command of the journal.
      moveLessCommand: [...matched(commandTimes(pass, true), moves.on), ...matched(commandTimes(pass, false), moves.off)],
      noteLessCommand: [...matched(commandTimes(pass, true), heard.on), ...matched(commandTimes(pass, false), heard.off)],
      // The Tap by itself: the sound in the file less the command of the journal.
      soundLessCommand: [...matched(commandTimes(pass, true), starts), ...matched(commandTimes(pass, false), ends)],
      // The claim of the issue: the event of the .mid file less the sound in the file.
      moveLessSound: [...matched(starts, moves.on), ...matched(ends, moves.off)],
      noteLessSound: [...matched(starts, heard.on), ...matched(ends, heard.off)]
    };
    report.files.push(rows);
    for (const [name, list] of Object.entries(rows)) {
      if (name === 'file') continue;
      console.log(`pass ${pass + 1}  ${name.padEnd(16)} ${list.map(([, , difference]) => String(Math.round(difference * 1000)).padStart(5)).join(' ')}  milliseconds`);
      const most = Math.max(...list.map(([, , difference]) => Math.abs(difference)));
      const part = name === 'soundLessCommand' ? 'path' : name.endsWith('Command') ? 'command' : 'sound';
      worst[part] = Math.max(worst[part], most);
    }
  }
  writeFileSync(join(folder, 'alignment.json'), JSON.stringify(report, null, 1));
  const thousandths = (seconds) => Math.round(seconds * 1000);
  console.log(`the audio path of this Tap (command to sound in the file): up to ${thousandths(worst.path)} milliseconds`);
  assert.ok(worst.command <= COMMAND_TOLERANCE_SECONDS, `an event of the .mid file stands ${thousandths(worst.command)} milliseconds from its command in the journal of the Tap: more than ${thousandths(COMMAND_TOLERANCE_SECONDS)}`);
  assert.ok(worst.sound <= SOUND_TOLERANCE_SECONDS, `an event of the .mid file stands ${thousandths(worst.sound)} milliseconds from its sound in the audio file: more than ${thousandths(SOUND_TOLERANCE_SECONDS)}`);
  console.log(`ok  the .mid file lines up with both audio files: within ${thousandths(worst.sound)} milliseconds of the sound (allowed ${thousandths(SOUND_TOLERANCE_SECONDS)}), within ${thousandths(worst.command)} of the commands in the journals of the Tap (allowed ${thousandths(COMMAND_TOLERANCE_SECONDS)})`);
}

async function run(build, checkout, keep) {
  const tap = await startTap({ checkout, site: build, modules: ['faders', 'filters', 'sprockets', 'ntp', 'browser'] });
  let chrome;
  try {
    // The console: the tone on channel 1, at unity, on the master, switched off.
    const desk = await until(async () => { const answer = await tap.get('/api/faders'); return answer?.channels ? answer : null; }, 120, 'the console answers');
    const master = (desk.outs ?? []).find((output) => output.bus === 'master')?.flow ?? 'wbs-faders-master';
    await tap.post('/api/faders', { ch: 1, on: false });
    await tap.post('/api/faders', { ch: 1, flow: TONE_FLOW });
    await tap.post('/api/faders', { ch: 1, level_db: 0 });
    // SPROCKETS: track 1 is the master output.
    await until(async () => Array.isArray((await tap.get('/api/sprockets'))?.tracks), 120, 'SPROCKETS answers');
    // The Tap has just started: SPROCKETS takes its input when the machine is at rest again.
    await sleep(5000);
    await tap.post('/api/sprockets', { folder: tap.audio });
    await tap.post('/api/sprockets', { track: { 'n': 1, flow: master, arm: true } });
    const capture = async (on) => {
      await tap.post('/api/sprockets', { capture: on });
      await until(async () => {
        const status = await tap.get('/api/sprockets');
        const open = (status.files ?? []).some((file) => file.open);
        return on ? status.state === 'roll' && status.lock === true && open : status.state !== 'roll' && !open;
      }, 60, `SPROCKETS ${on ? 'rolls with a file open' : 'has stopped and closed its file'}`);
    };
    await capture(true);

    chrome = await startChrome(tap.address);
    const downloads = join(tap.folder, 'downloads');
    mkdirSync(downloads);
    await chrome.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    // The note finder hears the output that SPROCKETS records.
    await chrome.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('au.notes.flow', ${JSON.stringify(master)});` });
    await chrome.open('/automation.html');
    await until(() => chrome.evaluate(`document.querySelectorAll('.au-panel').length >= 7`), 60, 'the editor draws its modules');
    // Each source has looked at the Tap by now; a move from here on is a change.
    await sleep(3000);
    await chrome.press('.au-set-all', 'LATCH');

    const marks = async () => {
      for (let mark = 0; mark < MARKS; mark++) {
        await tap.post('/api/faders', { ch: 1, on: true });
        await sleep(MARK_MILLISECONDS);
        await tap.post('/api/faders', { ch: 1, on: false });
        await sleep(MARK_MILLISECONDS);
      }
    };
    const lock = () => chrome.evaluate(`document.querySelector('[data-part="clock-source"]').textContent.trim()`);

    // Pass 1.
    await chrome.press('.au-transport', 'RECORD');
    await until(async () => /SPROCKETS/i.test(await lock()), 30, `the editor follows the SPROCKETS time code (it shows ${await lock()})`);
    await sleep(2500);
    await marks();
    await chrome.press('.au-transport', 'STOP');
    // A second audio file, and another place in the take.
    await capture(false);
    await capture(true);
    await chrome.evaluate(`(() => { const field = document.querySelector('.au-locate-field'); field.focus(); field.value = '00:01:00:00'; })()`);
    await chrome.press('.au-transport', 'LOCATE');
    // Pass 2.
    await chrome.press('.au-transport', 'RUN');
    await until(async () => /SPROCKETS/i.test(await lock()), 30, 'the editor follows the SPROCKETS time code again');
    await sleep(2500);
    await marks();
    await chrome.press('.au-transport', 'STOP');
    await chrome.press('.au-transport', 'RECORD');
    await capture(false);

    await chrome.press('.au-takes', 'MIDI');
    await until(() => readdirSync(downloads).find((name) => name.endsWith('.mid')), 30, 'the .mid file is written');
    await sleep(500);
    assert.deepEqual(chrome.errors, [], 'the page had no script error and never asked the installed Tap');

    compare(tap.folder);
  } catch (failure) {
    console.error(tap.log().split('\n').slice(-25).join('\n'));
    throw failure;
  } finally {
    chrome?.stop();
    await tap.stop(keep);
    if (keep) console.log(`kept ${tap.folder}`);
  }
}

if (process.argv[1]?.endsWith('midi-alignment.mjs')) {
  const [build, checkout, option] = process.argv.slice(2);
  assert.ok(build && checkout, 'usage: node test/midi-alignment.mjs <built XTM folder> <Audio Tap checkout> [--keep], or --compare <folder of a kept run>');
  if (build === '--compare') compare(checkout);
  else await run(build, checkout, option === '--keep');
}

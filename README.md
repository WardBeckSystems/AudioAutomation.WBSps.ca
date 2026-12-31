# AudioAutomation.WBSps.ca

An automation system: **time code comes in, things are recorded, and things happen.**

- As an **editor** it records and plays back every track and device of the XTM (Ward-Beck XTM console), in one full
  window, through the Ward-Beck Audio Tap.
- As an **SDK** (Software Development Kit) it automates anything you can describe as a control with a value: lamps,
  motors, a mixer, a video switcher, your own program.

![The editor](docs/images/editor.png)

| Read | For |
|---|---|
| This page | what it is, the tutorial, the SDK |
| [docs/MANUAL.md](docs/MANUAL.md) | operating the editor: every panel, key and mode |
| [docs/API.md](docs/API.md) | every type and function, the Audio Tap routes, the file formats, the MIDI (Musical Instrument Digital Interface) map |

## The idea

```
 time code ──▶ CLOCK ──▶ PLAYER ◀──▶ STORE ──▶ files (EDL, CSV, OTIO, MIDI, text)
                 │          ▲  │
                 ▼          │  ▼
               CUES      SOURCES  ◀──▶  your devices
```

| Word | Meaning |
|---|---|
| Control | one thing with a value: a fader, a key, a lamp. Named by `device / id / control` |
| Source | the code that watches and drives a family of controls |
| Change | what a source says when a control moved |
| Track | the history of one control; it starts the first time the control moves |
| Event | one move: time, value, value before |
| Take | the tracks and cue markers of one job; saved as a whole |
| EDL | edit decision list: the take as one time-stamped line for each event |
| Pass | one record run; ABORT throws it away, STOP keeps it |
| Mode | what playback and recording may do with a control: OFF, READ, TOUCH, LATCH, WRITE and four trim modes |
| Clock | where time comes from: its own, the SPROCKETS time code of the Tap, or time code you feed in |
| Cue | a time and something to do then |

## Run the editor

`automation.html` of the XTM, or XTM menu **RECORDING ▸ AUTOMATION** (**POP OUT** gives it a window of its own).

## Tutorial

Ten minutes, no hardware, no Audio Tap. You automate a fan.

Needs [Node.js](https://nodejs.org) 24. Clone this repository, put the steps below into one file `tutorial.mjs` in its
top folder, and run `node tutorial.mjs`. The test suite runs these exact blocks.

### 1. Describe your device

A source says what the controls are now (`present`), reports when a person moves one (the listener of `start`), and
moves one when asked (`apply`).

```js
import {
  createChaseClock, createSession, exportFile, fromDecisionList, runCues, toDecisionList, trim
} from './sdk/index.ts';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

let speed = 0;
let report = () => {};
const speedChange = (value, was) => ({
  address: { device: 'system', id: 'FAN', control: 'level' },
  kind: 'level', value, was, minimum: 0, maximum: 100, unit: '%', from: 'page'
});
const fan = {
  name: 'FAN', device: 'system', online: true,
  start(listener) { report = listener; },
  stop() {},
  present: () => [speedChange(speed)],
  async apply(address, value) {
    speed = value;
    console.log(`the fan goes to ${value}`);
    return true;
  }
};
/** A hand on the fan's own knob. */
const turnKnob = (value) => {
  const was = speed;
  speed = value;
  report(speedChange(value, was));
};
```

### 2. Make a session

A session is a store, a clock and a player, wired to your sources. The clock here can chase time code.

```js
const clock = createChaseClock({ frameRate: 25 });
const session = createSession({ sources: [fan], clock });
session.start();
```

### 3. Record

Recording starts the clock. Move the knob; each move is stamped with the time.

```js
session.player.recording = true;
await sleep(200);
turnKnob(40);
await sleep(700);
turnKnob(90);
await sleep(300);
session.player.recording = false;
session.player.halt();
console.log(toDecisionList(session.store.take()));
```

### 4. Chase time code

Feed the clock the time code of another machine, as seconds or as `hours:minutes:seconds:frames`. The fan follows.
When the feed stops, the clock stops.

```js
for (let frame = 0; frame <= 35; frame++) {
  clock.feed(frame / 25);
  await sleep(40);
}
await sleep(700);
console.log(`stopped at ${clock.timeCode(clock.time)} with the fan at ${speed}`);
```

With MIDI Time Code, give each message to the clock instead: `input.onmidimessage = (event) => clock.midi(event.data);`.

### 5. Do things at a time code

```js
const stopCues = runCues(clock, [
  { at: '00:00:00:12', label: 'LIGHTS', action: (cue) => console.log(`CUE ${cue.label}`) }
]);
clock.locate(0);
for (let frame = 0; frame <= 20; frame++) {
  clock.feed(frame / 25);
  await sleep(40);
}
stopCues();
await sleep(700);
```

### 6. Edit what was recorded

Every edit is one step of undo. Here: the whole take, 10 lower.

```js
const key = session.store.tracks()[0].key;
session.store.edit('quieter', (tracks) => { trim(tracks, [key], 0, Infinity, -10); });
console.log('highest speed now', Math.max(...session.store.tracks()[0].events.map((event) => event.value)));
session.store.undo();
```

### 7. Keep it and get it back

The `.edl.jsonl` file is the master; CSV (comma-separated values), OpenTimelineIO, MIDI and text are made from it.

```js
const master = exportFile('edl', session.store.take());
session.store.load(fromDecisionList(master.data));
console.log(`${master.name}: ${session.store.tracks().length} track loaded`);
session.close();
```

## The SDK

Import from `sdk/index.ts`. It draws nothing. In a browser, build it with a bundler such as Vite.

| You want to | Use |
|---|---|
| Wire it all up | `createSession({ sources, clock?, tap? })` |
| Chase time code | `createChaseClock({ frameRate, dropoutSeconds })`: `feed()`, `midi()` |
| Follow the Audio Tap (SPROCKETS) | `createSession({ sources, tap: 'http://…' })` |
| Send MIDI Time Code to others | `generateTimeCode(clock, midiOutput)` |
| Do things at a time | `runCues(clock, cues)` |
| Loop | `createLoop(clock)`: `setIn`, `setOut`, `on` |
| Record and play back | `session.player`: `recording`, `run`, `halt`, `abort`, `setMode`, `safes` |
| Read and edit the take | `session.store`: `tracks`, `valueAt`, `edit`, `undo`, `addMarker` |
| Block edits | `trim`, `copy`, `swap`, `splice`, `shift`, `cutTime`, `insertTime`, `thin`, `copyClip`, `pasteClip`, `merge` |
| Files | `exportFile`, `fromDecisionList` |
| The XTM's own devices | `consoleSource`, `routingSource` (any machine); `intercomSource`, `statebaseSource` (in a browser) |

### Rules for a source

| Rule | Why |
|---|---|
| `device` is one of `console`, `routing`, `intercom`, `turret`, `keys`, `processing`, `notes`, `system`; use `system` or `processing` for your own | an imported file with another name is refused |
| `id` and `control` have no `/` | the three together are the key of the track |
| `present()` gives every control as it is now | playback sends only what differs, and a new track knows where it began |
| Report only moves; give `was` | the start value of the track comes from it |
| `apply()` answers `false` when it cannot drive the control | the player then keeps the old value |
| A value that comes back within 2 seconds of being sent is taken as your own echo | no need to filter it |
| Mark a talk or microphone switch `momentary: true` | playback opens it only when `talkArmed` |
| `kind` is `level`, `switch`, `choice` or `note` | it sets how the value is drawn, edited and written to MIDI |

**Playback moves real hardware.** Put a control in `player.safes` to keep playback off it, and try new work on a source
in memory first (`sdk/examples/memory-source.mjs`).

In a browser the store keeps a journal in the database `wbs-automation` of the page's origin. A second program on the
same origin as the editor would share it.

### Examples

| Run | Shows |
|---|---|
| `node sdk/examples/record-and-play.mjs` | two faders in memory: record, EDL, play back |
| `node sdk/examples/show-runner.mjs` | MIDI Time Code in; lamps and cues happen |
| `node sdk/examples/convert-take.mjs take.edl.jsonl folder` | CSV, OpenTimelineIO, MIDI and text from an EDL |

## Parts

| Folder | Holds |
|---|---|
| `web/model.ts` | the contract every part shares |
| `web/review-notes.ts` | the review notes: kept in the browser until the Audio Tap has them (`/api/catalogue/notes`), and as markers in the files |
| `web/sources/` | console strips, matrix and router, intercom, turrets and keys, statebase and module parameters, found notes |
| `web/store.ts`, `web/player.ts`, `web/clock.ts` | tracks and undo; modes and playback; time |
| `web/panels/` | transport, mode keys, timeline, EDL, editing, takes |
| `web/export/` | the file formats and the MIDI map |
| `sdk/` | the one import, the session, the chase clock, the cues, examples |

## Test

```sh
node --test test/*.test.mjs
node test/end-to-end.mjs <build folder with automation.html>    # the editor in a headless browser, against a fake Tap
node test/windows.mjs <build folder with index.html and automation.html>    # two editors and the console strips
```

The unit tests need only this repository. The other two need a build of the XTM.

## Limits

- The record is kept by the page or program: it must be running while the moves are made.
- The intercom of the Audio Tap pushes no events: a talk key pressed for less than about 0.1 seconds can be missed.
- Time code goes out as MIDI Time Code only; the editor makes no audio (linear) time code.
- In a hidden browser tab the editor asks the Audio Tap about once a second, so moves are recorded in larger steps. Its
  clock, playback and WRITING marks keep their pace (`web/ticker.ts`); the chase clock of the SDK is slowed.
- Not yet tried on a running Audio Tap with real audio.

Design: issues 347 to 350 of WardBeckSystems/XTM.WBSps.ca. Licence: Apache 2.0.

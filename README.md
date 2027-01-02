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

## Manual

<!-- made:manual -->
The same manual is in the console: put the pointer on the module and press **?**.

- M5220 Automation Transport
- M5221 Automation Modes
- M5222 Automation Edit
- M5223 Automation Timeline
- M5224 Automation EDL
- M5225 Automation Takes
- M5226 Automation Snapshots

### M5220 Automation Transport

#### What it is for

The M5220 runs the time of the automation editor. It records the moves of the console and plays them back. Use it to make a mix that repeats itself.

#### How it works

While RECORD is in and time runs, the editor writes each move of a fader, key or knob into the take. RUN plays the take, and the console makes the moves again. The time follows the timecode of SPROCKETS while the recorder is locked and rolls; at all other times it follows the clock of the page. STOP keeps the pass, and ABORT throws it away.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **Time screen** | Shows the timecode of the take. |
| 2 | **LOCK** | Lights when the time follows the timecode of SPROCKETS. |
| 3 | **SPROCKETS or PAGE CLOCK** | Tells where the time comes from. |
| 4 | **RECORD** | Starts time and writes the changes. The key stays in until you push it again. |
| 5 | **RUN** | Plays the take. The space bar does the same. |
| 6 | **STOP** | Stops time and keeps the pass. The space bar does the same. |
| 7 | **ABORT** | Throws the open pass away. Push it two times within 4 s. |
| 8 | **Time field and LOCATE** | Go to the time that you type, such as 00:01:30. |
| 9 | **Cue screen** | Shows the last cue marker before this time. |
| 10 | **PREVIOUS, CUE and NEXT** | Go to the marker before, set a marker here, and go to the next marker. |
| 11 | **1 to 8** | Keep eight times. A push on an empty key keeps the time now; a push on a full key goes to its time. |
| 12 | **STORE** | Lets the next push on 1 to 8 write over the time in that key. |
| 13 | **GRAB ZERO** | Makes this time the local zero. |
| 14 | **LOCAL ZERO** | Shows each time counted from the local zero. |
| 15 | **24, 25, 29.97 DROP, 29.97 and 30** | Set the frames each second. |
| 16 | **UNDO and REDO** | Take the last edit or pass back, and do it again. They do not work while a pass is open. |
| 17 | **NOTES and its list** | Listens for notes, chords, tempo and beats in the sound and writes them in the take. RECORD puts it in by itself. The list comes at the first push and picks the sound: MASTER OUTPUT or another flow of the Audio Tap. |
| 18 | **MTC OUT, MMC and their list** | MTC OUT opens the list of MIDI outputs and sends MIDI Time Code to the one that you pick. MMC (MIDI Machine Control) sends stop, play, record and locate to that output, and obeys them from each MIDI input. |
| 19 | **FULL SCREEN** | Fills the screen with the editor. Push it again, or push Escape, to leave. |
| 20 | **Source lamps** | Show which parts are on line: CONSOLE, ROUTING, INTERCOM, STATEBASE and NOTE FINDER. |

#### How to record a first pass and play it

1. Push RECORD.
2. Move a fader on the console.
3. Push STOP.
4. Push HOME on the TIMELINE.
5. Push RUN and watch the fader.

**Result:** The fader of the console makes your move again.

#### How to correct one move

1. Go to a point before the move with LOCATE.
2. Push RECORD.
3. Hold the fader where it should be, then let go.
4. Push STOP.
5. Push UNDO if the old move was better.

**Result:** The new move is in the take, and the rest did not change.

#### How to send the time to another machine

1. Connect the machine to a MIDI output of this computer.
2. Push MTC OUT and permit MIDI when the browser asks.
3. Pick the output in the list.
4. Push RUN.

**Result:** The other machine follows the time of the editor.

#### How to start and stop another machine with the editor, or the editor with another machine

1. Connect the machine to a MIDI output and a MIDI input of this computer.
2. Push MMC and permit MIDI when the browser asks.
3. Pick the output in the list.
4. Push RUN, STOP or LOCATE, or push the keys of the other machine.

**Result:** Each of the two starts, stops and locates the other. A start with RECORD in is sent as record.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| You move a fader, but no track comes. | RECORD is out, or the mode of the faders is OFF or READ. | Push RECORD, and push TOUCH under FADERS on the M5221. |
| The console moves by itself. | RUN plays the take on the real console. | Push STOP, or make the tracks SAFE. |
| UNDO does not work. | A pass is open. | Push STOP first. |
| The source lamps are dark. | The Audio Tap does not run on this computer. | Start the Ward-Beck Audio Tap. |

#### Good to know

- Keep the editor open while you work, because the editor does the recording.
- A key of the keyboard does nothing to the transport while you type in a field.

### M5221 Automation Modes

#### What it is for

The M5221 decides what playback and recording may do with each kind of control. Use it to write a first mix, to touch it up, or to protect a control.

#### How it works

There are five columns: FADERS, CUTS, SENDS, SEND CUTS and SOFT SW. Each column has its own mode. READ only plays. TOUCH writes while you hold a control, and LATCH writes from the first touch until you stop. WRITE replaces everything from the start of the run. The T. modes write an offset in dB beside the moves and leave the moves as they are.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **Target screen** | Shows what the keys act on: ALL TRACKS, the number of selected tracks, or a set. |
| 2 | **ACT ON** | Selects the picked tracks or all, a group, or a named set of channels. |
| 3 | **SET NAME and SET** | Keep the channels of the picked tracks as a set with that name. With no track picked, SET takes that set away. |
| 4 | **Mode columns** | Set the mode of one kind of control. FADERS have all nine modes, and the other columns have those that fit. FADERS, CUTS and SEND CUTS start at TOUCH; SENDS and SOFT SW start at LATCH. |
| 5 | **SET ALL** | Sets each track, in all columns that have the mode. |
| 6 | **SAFE** | Protects the selected tracks: playback never moves them. The screen beside it counts the safe tracks. |
| 7 | **TALK ARM** | Lets playback open talk keys and microphone keys. It is out at the start. |
| 8 | **ABS and REL** | Select what an offset does after the pass. ABS goes back to what was there; REL keeps the offset to the end of the take. |
| 9 | **RETURN − and +** | Set how long a control takes to go back after you let go in TOUCH, from 0 to 10 s. It starts at 1 s. |
| 10 | **WRITING** | Names each track that is written now. |

#### How to write a first mix

1. Push WRITE under FADERS.
2. Go to the top of the take.
3. Push RECORD on the transport and make the mix.
4. Push STOP.

**Result:** All faders are in the take. The mode falls back to TOUCH by itself.

#### How to make one voice louder in the whole song

1. Pick the track of the voice in the TIMELINE.
2. Push T.TC under FADERS.
3. Push RECORD and hold the fader a little higher.
4. Let go where the correction must end.
5. Push STOP.

**Result:** The moves are the same as before, with your offset on top.

#### How to keep a microphone out of the automation

1. Pick all tracks of the microphone.
2. Push SAFE.
3. Play the take.

**Result:** The controls of this microphone stay where your hand puts them.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| A control does not play back. | It is SAFE, or its mode is OFF or WRITE. | Pick the track, put SAFE out and push READ or TOUCH. |
| A mode key is lit with its upper left corner cut away. | The key is partly on: the selected tracks have different modes. | Push the mode that all of them must have. |
| The talk keys do not play back. | TALK ARM is out. | Push TALK ARM, and make sure that nobody can go on air by accident. |
| SAFE does nothing. | No track is selected. | Pick the tracks in the TIMELINE first. |

### M5222 Automation Edit

#### What it is for

The M5222 changes a range of the take without a new pass. Use it to make levels louder, to remove moves, or to move a part to another time.

#### How it works

The keys act on the selected tracks between FROM and TO. The range is the same as in the TIMELINE. Each edit is one step, so UNDO takes it back. The editor tries an edit on a copy first; when it is not possible, the message screen gives the reason and the take stays as it was.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **FROM, TO and TARGET** | Hold the start of the range, its end, and the place where it goes. NOW takes the time of the playhead. |
| 2 | **WHOLE** | Takes the whole take in place of the range. |
| 3 | **RESET** | Sets the three times back to the start. |
| 4 | **Track screen** | Names the selected tracks, or shows NO TRACK. |
| 5 | **TRIM amount** | Holds the amount in dB. It starts at 0.00. |
| 6 | **−.25, −.10, +.10 and +.25** | Change the amount by that many dB. |
| 7 | **PREVIEW** | Tells what the trim would do and changes nothing. |
| 8 | **A/B** | Changes between this amount and the one before. |
| 9 | **TRIM and CANCEL** | Do the trim, or drop it. |
| 10 | **MODIFY, TRIM, RESET and CANCEL** | Only when you change the selection during a preview. Ask what must happen to the preview now that the selection is different. |
| 11 | **CLEAR, EXTRACT and THIN** | Remove the moves in the range, keep only the range, or make fewer fader points. |
| 12 | **COPY and SWAP** | Copy the range of the first selected track to the others, or let two tracks change places. |
| 13 | **FOLD and NO TRIM** | Write the offsets of the T. modes into the moves, or take the offsets away. |
| 14 | **SPLICE and SHIFT** | Lay the range again at TARGET, or move it to TARGET. |
| 15 | **CUT TIME and ADD TIME** | Remove the time of the range, or put in empty time of the same length at FROM. |
| 16 | **TAKE FILE and MERGE** | Pick another saved take, and bring the range of the selected tracks in from it. The screen below shows its title. |
| 17 | **UNDO and REDO** | Take the last edit back, and do it again. |
| 18 | **Message screen** | Shows what the edit did or why it did nothing. |

#### How to make one part louder

1. Pick the tracks in the TIMELINE.
2. Go to the start of the part and push NOW at FROM.
3. Go to the end of the part and push NOW at TO.
4. Push +.25 until the amount is right.
5. Push PREVIEW and read the message.
6. Push TRIM.

**Result:** The part is louder, and the message counts the tracks.

#### How to use a chorus again

1. Select the chorus with FROM and TO.
2. Go to the place of the second chorus.
3. Push NOW at TARGET.
4. Push SPLICE.

**Result:** The moves of the first chorus also stand at the second one.

#### How to follow a cut in the programme

1. Pick all tracks.
2. Set FROM and TO to the part that was cut out.
3. Push CUT TIME.

**Result:** All later moves come earlier and fit the programme again.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| The message PASS OPEN shows. | The editor records at this moment. | Push STOP on the transport. |
| The message NOTHING TO CHANGE shows. | No track is selected, or the range has no moves. | Look at the track screen, then check FROM and TO. |
| The message shows CLIPPED and a number. | The trim pushed some points to the end of the scale. | Push UNDO and use a smaller amount. |
| The message NEEDS FROM AND TO shows. | WHOLE is in, and this edit needs a range. | Put WHOLE out and set the two times. |

#### Good to know

- Pick the master track first for COPY, because the first selected track goes onto the others.

### M5223 Automation Timeline

#### What it is for

The M5223 shows all tracks of the take over time. Use it to find a move, to correct it with the mouse, and to select what the other modules act on.

#### How it works

Each control that moved has one row, in the order of the channels. A level is a line, and a key is a bar. The playhead shows the time now. What you select here is also selected in the EDIT and AUTOMATION modules.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **Device keys** | Show the tracks of ALL devices or of one device only. LAB has the instruments of the LAB TEST BENCH: what they measure, their settings, and the keys pushed on their panels. |
| 2 | **FIND** | Shows only the tracks with your words in the name. |
| 3 | **SELECT** | Lets you drag over the rows to select, and drag a point to move it. |
| 4 | **DRAW** | Lets you draw a level or paint a key with the mouse. |
| 5 | **FOLLOW** | Keeps the playhead on the screen while time runs. |
| 6 | **HOME** | Goes to the top of the take. |
| 7 | **IN, OUT and LOOP** | Set the start and the end of a loop at the playhead, and play it again and again. |
| 8 | **CUT, COPY and PASTE** | Take the selected block out, keep a copy, or lay it on the selected tracks. |
| 9 | **Ruler** | Shows the time. Press it to go there. Hold Shift and drag to select time. |
| 10 | **Track names** | Select a track. Control adds one more, and Shift takes all between. The lamp shows the mode and lights while the track is written. |
| 11 | **SAFE** | Protects this control from playback. |
| 12 | **Rows** | Show the moves. Drag a selected block to move it; hold Alt to copy it. |
| 13 | **−, + and FIT** | Zoom out, zoom in, and show the whole take. |

#### How to find and correct a move

1. Push FIT to see the whole take.
2. Type the name of the channel in FIND.
3. Press the ruler near the move, then push +.
4. Push SELECT and drag the point to the right level.

**Result:** The point stands at its new place, and playback uses it.

#### How to draw a fade

1. Pick the track of the fader.
2. Push + until the time of the fade fills the screen.
3. Push DRAW.
4. Drag along the row from the high level to the low level.

**Result:** The row shows your line, and the fader follows it.

#### How to work on one part again and again

1. Go to the start of the part and push IN.
2. Go to its end and push OUT.
3. Push LOOP.
4. Push RUN on the transport.

**Result:** The part plays again and again until you push LOOP or STOP.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| The text NOTHING HAS MOVED YET shows. | The take has no moves. | Push RECORD on the transport and move a control. |
| The text NO TRACK MATCHES shows. | A device key or FIND hides all tracks. | Push ALL and clear FIND. |
| The text STOP FIRST shows. | A pass is open, and you cannot edit now. | Push STOP on the transport. |
| The text NOTHING FITS THERE shows. | The block does not fit on the selected tracks, such as a level on a key. | Pick tracks of the same kind and paste again. |

### M5224 Automation EDL

#### What it is for

The M5224 lists each move of the take as one line, like an EDL (edit decision list). Use it when you need an exact time or an exact value.

#### How it works

The lines are in the order of time. Each line has its number, the timecode, the time of day, the control and the value before and after. A click on a line also moves the playhead to it. The word PRESET marks the value of a control before its first move.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **Search field** | Takes a channel, a control or a time. Enter goes to the next line that fits; Shift and Enter goes back. |
| 2 | **FIND** | Goes to the next line that fits. |
| 3 | **◀ and ▶** | Go to the line before and to the next line. |
| 4 | **FOLLOW** | Keeps the line at the playhead on the screen. |
| 5 | **Counter** | Shows how many lines are listed. |
| 6 | **Device keys** | Show ALL events or those of the devices that you push. LAB has the instruments of the LAB TEST BENCH. A reading is recorded while the time runs, but it starts no recording and is not played back. |
| 7 | **List** | Shows the events. Control adds a line to the selection, and Shift takes all lines between. |
| 8 | **TIME** | Takes the new time of the selected lines. With more lines, the others keep their distance. |
| 9 | **VALUE** | Takes the new value. |
| 10 | **CHANGE** | Writes TIME and VALUE to the selected lines. |
| 11 | **ADD** | Makes a new event on the same track, at TIME or at the playhead. |
| 12 | **DELETE** | Removes the selected lines. |

#### How to set one cut to the exact frame

1. Type the channel in the search field and push FIND.
2. Click the line of the cut.
3. Type the right timecode in TIME.
4. Push CHANGE.

**Result:** The line moves to its new place in the list.

#### How to add an event by hand

1. Click a line of the same control.
2. Type the time in TIME and the value in VALUE.
3. Push ADD.

**Result:** A new line stands in the list, and playback makes the move.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| TIME or VALUE turns red after CHANGE. | The text is not a time or not a value of this control. | Type it like the text in the list. |
| A PRESET line does not go away with DELETE. | It goes only together with its whole track. | Select all lines of the track, then push DELETE. |
| A line that you know is not in the list. | A device key hides it. | Push ALL. |

### M5225 Automation Takes

#### What it is for

The M5225 saves the take in versions and gives it to other programs. Use it at the end of each work step, and to bring an old version back.

#### How it works

SAVE always makes a new version, so nothing is written over. The editor also saves a version by itself after each pass that you keep. The versions stay in this browser. The EDL file is the master file: only this file can come back with IMPORT.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **PROJECT** | Holds the name of the show. |
| 2 | **TITLE** | Holds the name of the take. |
| 3 | **COMMENT** | Holds a note that is saved with the take. |
| 4 | **SAVE** | Saves the take as a new version. |
| 5 | **NEW** | Starts an empty take in the same project. It asks first when the take is not saved. |
| 6 | **State screen** | Shows NEW, NOT SAVED, WRITING or VERSION with its number. |
| 7 | **Version list** | Lists all saved versions. A push loads one. |
| 8 | **EDL** | Saves the master file, which ends in .edl.jsonl. |
| 9 | **CSV, OTIO, MIDI and TEXT** | Save the events as a table, the markers for a video editor, a MIDI file, or a list to read. |
| 10 | **IMPORT** | Loads an .edl.jsonl file. |
| 11 | **TAP LOG** | Makes a take from the commands that the Audio Tap logged while SPROCKETS recorded. |

#### How to save your work

1. Type PROJECT and TITLE.
2. Push SAVE.
3. Push EDL and keep the file on another disk.

**Result:** The state screen shows VERSION with a number, and you have a copy outside the browser.

#### How to go back to an older version

1. Push SAVE to keep the take that you have now.
2. Look for the version in the list.
3. Push its name.

**Result:** The older take is loaded, and the new one is still in the list.

#### How to get a mix that nobody recorded in the editor

1. Make sure that SPROCKETS recorded at that time.
2. Push TAP LOG.
3. Look at the tracks in the TIMELINE.
4. Push SAVE.

**Result:** The moves of that time are a take that you can play and edit.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| The screen shows HALT FIRST. | A pass is open. | Push STOP on the transport, then try again. |
| IMPORT shows BAD FILE. | The file is not a master file of this editor. | Use a file that the EDL key made. |
| The version list is empty on another computer. | The versions stay in the browser that saved them. | Take the file of the EDL key to that computer and push IMPORT. |
| The screen shows NO TAP LOG. | The Audio Tap logged no command since it started. | Record with SPROCKETS during the next show, then push TAP LOG. |

### M5226 Automation Snapshots

#### What it is for

The M5226 stores the whole console as a snapshot and recalls it with one push. Use it for scenes: the look of the console at the start of each part of a show.

#### How it works

The Audio Tap keeps the snapshots and the cue list, so each window sees the same. A snapshot has the state of the console at one moment. The cue list puts snapshots in order, each with its own fade time. The editor writes each recall in the take as a note, but playback never recalls a snapshot.

#### On the face

| No. | Control | What it does |
|---|---|---|
| 1 | **SNAPSHOT** | Holds the name of the next snapshot. |
| 2 | **FADE** | Sets the fade time for RECALL and for a new cue, from 0 to 60 s in steps of 0.5 s. It starts at 0 s. |
| 3 | **State screen** | Shows how many snapshots are stored, TAP SAID NO, or NO TAP. |
| 4 | **STORE** | Stores the console under the lowest free number. |
| 5 | **RECALL** | Sets the console to the chosen snapshot. |
| 6 | **CUE** | Puts the chosen snapshot at the end of the cue list, with the time of FADE. |
| 7 | **Snapshot list** | Lists the snapshots. A push chooses one. |
| 8 | **BACK and GO** | Fire the cue before and the next cue. |
| 9 | **REMOVE CUE** | Takes the chosen cue out of the list. The snapshot stays. |
| 10 | **Cue list** | Lists the cues in order. The cue that was fired last is lit. |

#### How to prepare the scenes of a show

1. Set the console for the first scene.
2. Type its name in SNAPSHOT and push STORE.
3. Do the same for each scene.
4. Choose the first snapshot, set FADE and push CUE.
5. Add the other snapshots in the order of the show.

**Result:** The cue list has all scenes in order.

#### How to run the show

1. Look at the cue list before the first scene.
2. Push GO at each change of scene.
3. Push BACK when you went one scene too far.

**Result:** The console fades to each scene, and the lit cue shows where you are.

#### If something is wrong

| What you see or hear | Why | What to do |
|---|---|---|
| The screen shows NO TAP. | The Audio Tap keeps the snapshots, and it does not run. | Start the Ward-Beck Audio Tap. |
| The screen shows TAP SAID NO. | The Tap refused the command. | Rest the pointer on the screen and read the reason. |
| RECALL and CUE do not react. | No snapshot is chosen. | Push a snapshot in the list first. |
| A recall does not move one control. | The recall safes of the Tap protect this control. | Take the control out of the recall safes, then recall again. |
<!-- /made:manual -->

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

The automation keys of the console's strips and the editor follow each other in each window, also in a window of its
own before you choose **ALLOW MEMORY**: the choice then goes between the windows and is kept nowhere on the disk.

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
# against a real Audio Tap that the test starts itself (its own port and folders, a dry run; never the installed Tap):
node test/midi-alignment.mjs <built XTM folder> <Audio Tap checkout>     # the .mid file against the SPROCKETS audio files
node test/tap-log.mjs <built XTM folder> <Audio Tap checkout>            # TAP LOG: record, load, play; a fade is one ramp
node test/read-moves-faders.mjs <built XTM folder> <Audio Tap checkout>  # in READ the fader moves on the console's page
node test/windows.mjs <build folder with index.html and automation.html>    # two editors and the console strips
```

The unit tests need only this repository. The others need a build of the XTM; the three against a real Audio Tap also
need a built Tap (`target/debug/ward-beck-audio-tap` in its checkout). With the Tap, a `.mid` event stands within 0.3 s
of its sound in the audio file: the editor asks the Tap for the console ten times a second.

## Limits

- The record is kept by the page or program: it must be running while the moves are made.
- The intercom of the Audio Tap pushes no events: a talk key pressed for less than about 0.1 seconds can be missed.
- Time code goes out as MIDI Time Code only; the editor makes no audio (linear) time code.
- In a hidden browser tab the editor asks the Audio Tap about once a second, so moves are recorded in larger steps. Its
  clock, playback and WRITING marks keep their pace (`web/ticker.ts`); the chase clock of the SDK is slowed.
- Not yet tried on a running Audio Tap with real audio.

Design: issues 347 to 350 of WardBeckSystems/XTM.WBSps.ca. Licence: Apache 2.0.

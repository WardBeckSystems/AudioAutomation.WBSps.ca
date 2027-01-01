# AudioAutomation: operator's manual

[Overview and SDK](../README.md) · [API](API.md)

![The editor](images/editor.png)

## Contents

1. [Start](#1-start) · 2. [Five minutes to a first pass](#2-five-minutes-to-a-first-pass) · 3. [Transport](#3-transport) ·
4. [Automation modes](#4-automation-modes) · 5. [Timeline](#5-timeline) · 6. [EDL](#6-edl) · 7. [Edit](#7-edit) ·
8. [Takes, files, snapshots](#8-takes-files-snapshots) · 9. [Keys on the console strips](#9-keys-on-the-console-strips) ·
10. [Time code](#10-time-code) · 11. [What is recorded](#11-what-is-recorded) · 12. [Keyboard](#12-keyboard) ·
13. [When something is wrong](#13-when-something-is-wrong)

## 1. Start

| Way | Do |
|---|---|
| In the XTM | menu **RECORDING ▸ AUTOMATION** |
| Own window | **POP OUT** in that bucket |
| Direct | open `automation.html` |

Each panel is a module of the console: M5220 TRANSPORT, M5221 AUTOMATION, M5222 EDIT, M5223 TIMELINE, M5224 EDL,
M5225 TAKES and M5226 SNAPSHOTS.

The lamps at the top show which sources are on line: CONSOLE, ROUTING, INTERCOM, STATEBASE, NOTE FINDER. The first
four need the Ward-Beck Audio Tap. The editor wears the same look as the console.

Keep the editor open while you work: it does the recording. The take in hand is kept in the browser and comes back after
a reload. Every recording pass that is kept is also saved as a new version, and **SAVE** makes one at any time.

## 2. Five minutes to a first pass

1. Press **RECORD**. Time starts.
2. Move a fader on the console. A track appears in the timeline.
3. Press **STOP**. The pass is kept.
4. Press **HOME**, then **RUN**. The console makes the moves again.
5. To correct a move: press **RECORD**, hold the fader where it should be, let go. It glides back to the old moves (TOUCH).
6. Press **UNDO** if you liked it better before.

> **Playback moves the real console.** Make a track **SAFE** to keep playback off it.

## 3. Transport

![Transport](images/transport.png)

| Control | Does |
|---|---|
| Time screen | the time code of the take |
| LOCK lamp | lit when locked to the SPROCKETS time code |
| SPROCKETS / PAGE CLOCK | where the time comes from |
| RECORD | on: changes are written; switching it on starts time and opens a pass |
| RUN | play |
| STOP | stop and keep the pass |
| ABORT | throw this pass away; press twice within 4 seconds |
| LOCATE field and key | type `hours:minutes:seconds` or `…:frames`, then Enter |
| CUE | put a cue marker here; PREVIOUS and NEXT go from marker to marker |
| 1 … 8 | time registers: an empty one keeps the time, a full one goes to it |
| STORE, then 1 … 8 | write over a register (also Shift and the number) |
| GRAB ZERO | make this time the local zero |
| LOCAL ZERO | show times counted from the local zero |
| 24 · 25 · 29.97 DROP · 29.97 · 30 | frames each second |
| UNDO · REDO | the last edit or pass; not while a pass is open |
| NOTES | listen for notes, chord, tempo and beat in the audio; RECORD starts it by itself and ends it. The list that comes beside it at the first press picks the audio: MASTER OUTPUT, or any other flow of the Tap (kept in this browser) |
| FULL SCREEN | the editor over the whole screen; again, or Escape, to leave. In the console bucket, use POP OUT first if the browser refuses |
| MTC OUT and its list | send MIDI Time Code to the output you pick; nothing is sent before you pick |
| MMC | MIDI Machine Control, both ways: stop, play, record and locate go to the output picked in the same list, and are obeyed from every MIDI input; nothing is sent before you pick, nothing is obeyed while the key is out |

## 4. Automation modes

![Automation](images/automation.png)

Five columns, one for each kind of control, each set on its own. A column has the modes its kind can take:

| Column | Controls | Modes |
|---|---|---|
| FADERS | channel faders and master levels | all nine |
| CUTS | channel mutes | OFF, WRITE, READ, LATCH, TOUCH |
| SENDS | send and monitor levels | OFF, WRITE, READ, LATCH, T.WR, T.RD, T.LT |
| SEND CUTS | send and monitor mutes | OFF, WRITE, READ, LATCH, TOUCH |
| SOFT SW | everything else: equaliser and dynamics keys, routes, solo, pan, settings | OFF, WRITE, READ, LATCH |

| Mode | Playback | Recording |
|---|---|---|
| OFF | ignores the take | nothing |
| READ | follows the take | nothing |
| TOUCH | follows the take | while you hold the control; then it goes back |
| LATCH | follows the take until touched | from the first touch until stop |
| WRITE | replaced | from where time starts, touched or not |
| T.WR | the take plus the trim | the trim, all the time |
| T.RD | the take plus the trim | nothing new |
| T.LT | the take plus the trim | the trim, from the first touch until stop |
| T.TC | the take plus the trim | the trim while you hold |

**The trim layer.** A trim is an offset in decibels kept beside the recorded moves, which it leaves as they are.
Playback gives the move plus the offset, in every mode. **FOLD** (in EDIT) writes the layer of the picked tracks into
their moves; **NO TRIM** takes it away. Other edits of a track fold its layer first. A move written over a trimmed
stretch is what plays there. The CSV, TEXT, OTIO and MIDI files hold what plays; the EDL keeps moves and layer apart.

- Start: FADERS, CUTS and SEND CUTS are in TOUCH, SENDS and SOFT SW in LATCH (they have no TOUCH).
- WRITE falls back to TOUCH (or READ) at the end of the run, so the next run does not write over everything; T.WR falls
  back to T.TC (or T.RD).
- The trim modes are for levels only.
- A column key acts on the **selected** tracks, or on all when none is selected. **SET ALL** acts on every track.
- A half-lit key: the selected tracks are in different modes.

| Control | Does |
|---|---|
| ACT ON | what the column keys act on: the picked tracks (or all), a sub-group, a GCA group, or a named set. A chosen set that goes away stays chosen and empty |
| SET NAME and SET | keep the channels of the picked tracks as a named set of the take; with none picked, take that set away |
| SAFE | playback never moves the selected tracks. The recall safes of the Audio Tap hold against playback too |
| TALK ARM | playback may open talk and microphone keys; off by default |
| ABS | the trim layer is as before again where the pass ended |
| REL | the offset is carried into the later points of the trim layer, to the end of the take |
| RETURN − / + | how long a released TOUCH control takes to go back: 0 to 10 seconds, at first 1 |
| WRITING | lamps for the tracks being written now |

A control is let go half a second after its last move. A finger or the mouse held on a fader or knob of a console
window (same browser) holds it until it comes up, and its moves are one touch.

## 5. Timeline

![Timeline](images/timeline.png)

One row for each track, in channel order: the fader, then its keys. A heavier line starts the next channel. The colour
at the left of a row gives the family: fader, key, pan, equaliser, dynamics, send, note, other. The lamp shows the mode
and lights when the track is being written.

| To | Do |
|---|---|
| Pick tracks | press a name; Control adds one; Shift takes the run |
| Show one device | the device keys (ALL, CONSOLE, …) |
| Find | type in FIND |
| Go to a time | press the ruler |
| Select a range of time | SELECT, drag across the lanes; or Shift and drag on the ruler |
| Move one move | SELECT, drag its point |
| Move a block | drag inside the selection; up and down changes track; Alt copies |
| Draw | DRAW, drag along a lane: a level is drawn, a switch is painted |
| Cut, copy, paste | CUT, COPY, PASTE; paste lands on the selected tracks at the selected time |
| Loop | IN, OUT at the playhead, LOOP; with no points, LOOP takes the selection |
| Keep the playhead in sight | FOLLOW |
| Top of the take | HOME |
| Zoom | − · + · FIT at the foot, or Control and the wheel |
| Move along | the scroll bar, or Shift and the wheel |

Editing is refused (**STOP FIRST**) while a pass is open. **NOTHING FITS THERE**: the block cannot go on those tracks.

### Review notes

**REVIEW** opens a strip with the notes on the recording of the take. The notes are in the catalogue of the Audio Tap, so everybody
whose editor names the same recording sees them. They look for news every ten seconds.

| To | Do |
|---|---|
| Name the recording | press the RECORDING screen and type its UUID (Universally Unique Identifier); press START and type the time code at which it starts in the take. **FIND IT** shows when the Tap has the file but not in its catalogue |
| Write a note | N, type, Enter: it stands at the playhead. **ADD RANGE** puts it on the selected range of time. A note has 64 characters at most |
| Pick a note | press it, or Up and Down in the list; Enter goes there |
| Answer | A, type, Enter |
| Close, or open again | D, or DONE |
| Sign | press the NAME screen and type. Others see your name, and files have it, only while **SHOW NAME** is lit when you write |
| Give up what the Tap refused | pick the note, Delete |

A note on a source of the recording is shown too, at its place in this recording. **NEAREST SAMPLE**: the sample rates differ
and the place falls between two samples. **PLACE NOT KNOWN** says why. **CUT AWAY** counts the notes about a part that is not in
this recording.

Each screen of the strip opens the keyboard of the console; the keys of your computer type on it too. Enter keeps the text and
Escape gives it up. A text that was not taken stays on the screen beside ADD; the next ADD, ADD RANGE or ANSWER starts with it.

**NO TAP … WAITING**: what you write is kept in this browser and sent when the Tap is back. **SOMEBODY ELSE CHANGED IT**: your
change was not made; look at the note and do it again. UNDO does not undo notes.

The EDL, OTIO, MIDI and TEXT files have the notes as markers, without those that are done.

## 6. EDL

![EDL](images/edl.png)

Every event, in time order: number, time code, time of day (UTC), id, control, value before > value, name, pass. PRESET: the value before
the first move.

| To | Do |
|---|---|
| Show some devices | the device keys |
| Find | type a channel, name, control or time, then FIND or Enter; Shift and Enter goes back |
| Step | ◀ ▶ or the arrow keys |
| Pick | press a line (time goes there); Control adds; Shift takes the run |
| Change | type TIME and/or VALUE, then CHANGE |
| Add | pick a line or track, type TIME and VALUE, then ADD |
| Delete | DELETE |

## 7. Edit

![Edit](images/edit.png)

Acts on the selected tracks between **FROM** and **TO** (**NOW** takes the playhead; **WHOLE** takes the whole take).

| Key | Does |
|---|---|
| TRIM amount, −.25 … +.25 | how many decibels |
| PREVIEW | says what the trim would do; changes nothing |
| A/B | the amount before this one, and back |
| TRIM · CANCEL | do it · drop it |
| CLEAR | take the moves in the range away |
| FOLD · NO TRIM | write the trim layer into the moves · take the layer away |
| EXTRACT | keep only the range |
| THIN | fewer fader points: at most ten each second inside a touch |
| COPY | the range of the first selected track onto the others |
| SWAP | two tracks change places in the range |
| SPLICE | lay the range again at TARGET |
| SHIFT | move the range to TARGET |
| CUT TIME | remove the time; everything later comes earlier |
| ADD TIME | put empty time in at FROM, as long as the range |
| TAKE FILE, MERGE | bring the range of the selected tracks in from an `.edl.jsonl` file |
| UNDO · REDO | 200 steps |

## 8. Takes, files, snapshots

Two modules side by side: **TAKES** (M5225) and **SNAPSHOTS** (M5226).

![Takes](images/takes.png)

| Control | Does |
|---|---|
| PROJECT, TITLE, COMMENT | names of the take |
| SAVE | a new version in this browser; nothing is written over. A kept recording pass saves one by itself |
| NEW | an empty take in the same project |
| The list | press a version to load it |
| EDL | the master file, `.edl.jsonl` |
| CSV · OTIO · MIDI · TEXT | spreadsheet · OpenTimelineIO markers · Standard MIDI File · a list to read |
| IMPORT | load an `.edl.jsonl` file |
| TAP LOG | load the commands that the Audio Tap journalled while SPROCKETS recorded (the running take, or the last one since the Tap started) |

**The Tap's journal** holds commands whether or not the editor was open. Moves of the console, rack modules, router,
matrix and parameters play back like recorded ones. Intercom, recorder and other commands are listed as `JOURNAL.…`
events with their text; they are never sent. Moves made at a control surface, by LOGIC or over a control protocol are in it
too; the event tells who made them, and which recall or undo caused them.

A snapshot recall with a fade time is one event for each fader: a ramp from where the fader stood to where it goes, with
its length. Playback moves the fader along it. A journal of an older Tap has the steps of the fade; the editor joins
them into the same ramp when it loads the journal.

What a module did by itself is listed too, as `JOURNAL.PODS` or `JOURNAL.A566` events with `by_itself` in their text:
the DUCKER of a P160 took the programme down or let it back, an input of the A566 automatic mixer was turned down by
the talk or came back. The Tap looks four times a second, so such an event can stand a quarter of a second late. They
are a record: playback never sends them, the module does it again by itself from the audio.

At each new audio file, and each ten minutes, the Tap also notes where every control stands. Where that differs from the
last command, the take gets an event from `keyframe`, so a locate is right even when something moved with no command.

Saved versions live in the browser. Export the **EDL** to keep a take elsewhere.

**Snapshots and cues** (the SNAPSHOTS module) are the Audio Tap's own.

| Control | Does |
|---|---|
| SNAPSHOT, STORE | the Tap stores the console under the lowest free number |
| Press a snapshot, RECALL | the Tap recalls it, with the FADE time |
| CUE | add the chosen snapshot to the cue list |
| GO · BACK | fire the next or the last cue |
| REMOVE CUE | take the chosen cue out |

Recalls are written in the take as a record. Playback moves recorded control values; it never recalls a snapshot.

## 9. Keys on the console strips

Each channel strip has **OFF, READ, TOUCH, LATCH, WRITE, SAFE** under SOLO, a **TRIM** key and a kind key. They set
that channel in the editor, and the editor lights them. Both must run in the same browser, and the editor must be open.
A strip that is being written says **WRITING**. WRITE falls back at the end of the run, and a WRITE left over from an
editor that was closed is not armed again.

The kind key steps through ALL, FADER, CUT, SEND, SEND CUT and SOFT (a sub-group strip: ALL, FADER, CUT, SOFT): the
mode keys then set that kind of control alone. A press on ALL takes the choices by kind away. TRIM turns READ, TOUCH,
LATCH and WRITE into T.RD, T.TC, T.LT and T.WR. A mode that the kind does not have is dark.

A strip says WRITE while any control that its key set is still in WRITE. FADERS set to READ or WRITE in the editor lights
the strip and changes no other control of the channel, in no editor window, also after the editor is loaded again.

The keys set the controls of the channel that have a track in the take, each as soon as it has one. A channel with
no such control yet keeps its WRITE past the end of a run, and its first control that gets a track is then written.

![Strip](images/strip.png)

## 10. Time code

| Source | When |
|---|---|
| SPROCKETS of the Audio Tap | while it is locked and rolling |
| The page clock | at all other times |

**Two or more windows** (same browser) share one time code. The window in which you last used RUN, STOP, RECORD,
LOCATE or an edit **leads**: it alone plays to the controls and records. The others follow its time and receive its take
when a pass is closed or an edit is made. Using one of them gives it the lead.

**Time of day.** The first pass of an empty take notes the time of day of its second 0: by the SPROCKETS time code
when it is followed, else by this computer's clock. The `tc` of the EDL, CSV and TEXT files is then time of day (UTC,
Coordinated Universal Time), as the time reference of the SPROCKETS audio files is, and the `.mid` file carries the same
time code as its SMPTE offset. The editor itself still shows take time, which counts from zero.

**Every pass lines up with the audio.** STOP holds take time and LOCATE moves it, while the time of day runs on, so
each pass notes its own time of day. The `tc` of an event is that of its pass, the `.mid` file places each event at its
distance in the day from the take's start, and the EDL list shows the time of day beside the time code. A pass that
ends before SPROCKETS has answered (under half a second, on a working network) has no time of day of its own and takes
the take's.

RUN, STOP and LOCATE belong to the editor; they are never sent to the Tap. Time does not run backwards by itself: a
small step back of SPROCKETS holds the time, a large one is not followed. A locate closes the open pass and keeps it.

**MTC OUT** sends the editor's time to other machines. 29.97 non-drop goes out with the code for 30.

**MMC** sends what the transport does to the picked MIDI output: STOP, PLAY, RECORD STROBE (a start with RECORD in, or
RECORD pushed in while time runs), RECORD EXIT (RECORD out while time runs) and LOCATE with the time code. The same five
commands from any MIDI input are carried out: PLAY is RUN, RECORD STROBE puts RECORD in and runs, LOCATE goes to the
time code. A command that came in is not sent back out. Incoming MIDI Time Code is not followed.

## 11. What is recorded

| Device | What |
|---|---|
| console | fader, mute, pan, push, pick, sensitivity, equaliser and compressor keys and settings, insert, solo, masters, sub-groups, group master, source, sends |
| routing | router outputs, insert returns, matrix inputs and crosspoints (on, level, delay) |
| intercom, turret, keys | talk, listen and level keys, turret and key panels, interruptible foldback, input patch |
| processing, system | module parameters of the Tap, statebase values, settings written by other XTM windows; snapshot recalls |
| notes | found notes, chord, tempo, beat |

Passwords, tokens, accounts and mail addresses are never read into a take.

## 12. Keyboard

| Key | Does |
|---|---|
| Space | run or stop |
| N | write a review note |
| Control+Z | undo |
| Control+Shift+Z, Control+Y | redo |
| Home | top of the take |
| I · O · L | loop in · out · on |
| Control+X · C · V | cut · copy · paste |
| Arrow up and down, Delete | in the EDL list |
| Enter | take the typed value |

Keys do nothing to the transport while you type in a field.

## 13. When something is wrong

| You see | Cause | Do |
|---|---|---|
| NOTHING HAS MOVED YET | no control moved while recording | press RECORD, then move |
| A move is not recorded | OFF or READ, or RECORD is off | set TOUCH or LATCH; press RECORD |
| A control does not play back | SAFE, OFF or WRITE; a hand on it; TALK ARM off | check the mode column and SAFE |
| A source lamp is dark | no Audio Tap | start the Tap |
| STOP FIRST · HALT FIRST | a pass is open | STOP |
| NO TAP (snapshots) | the Tap is away | start the Tap |
| Strip keys do nothing | editor closed, or another browser | open the editor beside the console |
| BAD FILE | not an `.edl.jsonl` of this format | export with the EDL key |

# AudioAutomation.WBSps.ca

A full-window editor for the automation of every track and device of the XTM (Ward-Beck XTM console). A control gets a
track the first time it moves; each move is a time-stamped event in an EDL (edit decision list).

Open `automation.html` of the XTM. The work is read from, and played back to, the Ward-Beck Audio Tap.

## What it does

| Part | Does |
|---|---|
| Sources (`web/sources/`) | console strips, matrix and router, intercom, turrets and key panels, statebase and module parameters, found MIDI (Musical Instrument Digital Interface) notes |
| Store (`web/store.ts`) | tracks and events, passes with keep and abort, undo, a journal in the browser |
| Player (`web/player.ts`) | OFF, WRITE, READ, LATCH, TOUCH and trim; safes; talk keys only when armed |
| Panels (`web/panels/`) | transport, mode keys, timeline, EDL, editing, takes |
| Export (`web/export/`) | EDL as JSON (JavaScript Object Notation) lines, CSV (comma separated values), OpenTimelineIO markers, MIDI file, text |

`web/model.ts` is the contract that the parts share.

## Test

```sh
for test in test/*.test.mjs; do node "$test"; done
node test/end-to-end.mjs    # the whole editor in a headless browser, against a fake Tap
```

## Limits

- The intercom of the Audio Tap pushes no events: a talk key pressed for less than about 0.1 seconds can be missed.
- The record is kept by the page: the editor must be open while the moves are made.
- Not yet tried on a running Audio Tap with real audio.

Design: issues 347 to 350 of WardBeckSystems/XTM.WBSps.ca.

## MIDI file: the event of each console control

Channel `n` = MIDI channel `(n-1) mod 16 + 1` on port `(n-1) div 16 + 1`. Sub-groups: port 9. AUX masters: port 10. GCA
masters: port 11. Found notes: port 12. Everything else: port 13.

| Control | Event |
|---|---|
| Fader (channel, sub-group, master) | Pitch wheel, 14-bit, on the fader's taper |
| PAN · SENS · PUSH · PICK · GCA | CC 10 · 12 · 13 · 14 · 15 |
| AUX send 1-4 · 5-8 | CC 16-19 · 84-87 |
| CH ON (MUTE inverted) · SOLO · EQ · COMP · INSERT | CC 20 · 21 · 22 · 23 · 24 |
| MASTER 1 · MASTER 2 | CC 25 · 26 |
| Sub-group keys 1-8 | CC 40-47 |
| AUX 1-8 off · before fader | CC 52-59 · 60-67 |

The live `WBS CC` map of the Audio Tap (MIDI.WBSps.ca) uses the same CC numbers, with the fader on CC 7.

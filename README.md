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

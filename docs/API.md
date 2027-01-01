# AudioAutomation: API (Application Programming Interface) reference

[Overview and SDK](../README.md) · [Manual](MANUAL.md)

Everything here is exported by `sdk/index.ts`, except where a `web/` file is named. Times are seconds from the start of
the take.

## Types (`web/model.ts`)

```ts
type Device = 'console' | 'routing' | 'intercom' | 'turret' | 'keys' | 'processing' | 'notes' | 'system';
type Value = number | boolean | string | null;
type ControlKind = 'level' | 'switch' | 'choice' | 'note';
type Mode = 'off' | 'read' | 'write' | 'latch' | 'touch' | 'trim-read' | 'trim-write' | 'trim-latch' | 'trim-touch';
type ModeGroup = 'fader' | 'cut' | 'small-fader' | 'small-cut' | 'soft-switch';
interface Address { device: Device; id: string; control: string }
```

| Type | Fields |
|---|---|
| `Change` | `address`, `kind`, `value`, `from`; optional `was`, `label`, `unit`, `minimum`, `maximum`, `momentary`, `over` (how long it lasts), `delay` (seconds the report is late) |
| `AutomationEvent` | `number`, `pass` (0: the start preset), `time`, `value`, `was`, `from`; optional `over`, `gesture` |
| `Track` | `key`, `address`, `kind`, `label`, `events` (in time order, the first is the preset); optional `unit`, `minimum`, `maximum`, `momentary`, `trim` (points `time`, `offset`, `pass`: the offset holds from its time) |
| `Marker` | `time`, `label`; optional `started` (time of day of second 0 when it was put down), `over` (how long it lasts), `note` (the identifier of the review note that a file made it from) |
| `TakeFile` | `format: 'wbs-automation'`, `version: 1`, `project`, `title`, `comment`, `started` (seconds since 1970, or null), `frameRate`, `passes`, `tracks`, `markers`, `sets`; optional `passStarts` (by pass: the time of day of second 0 during it), `recording` (`uuid`, `start`: the recording that the take goes with, and the second at which it starts) |
| `Source` | `name`, `device`, `devices?`, `online`, `start(emit)`, `stop()`, `present(): Change[]`, `apply(address, value): Promise<boolean>` |
| `Panel` | `id`, `title`, `mount(host, context): () => void` |
| `Context` | `store`, `clock`, `player`, `sources`, `selection {keys, from, to}`, `select()`, `onSelect(listener)`, `tap`, `review?` (the review notes, `web/review-notes.ts`) |

`trackKey(address)` gives `device/id/control`. `modeGroupOf(track)` gives its mode column.

## Session and time

| Function | Gives |
|---|---|
| `createSession({ sources, tap?, environment?, clock? })` | `{ store, clock, player, start(), close() }` |
| `createClock(tap, environment?)` | the editor's clock; follows `GET <tap>/api/sprockets` |
| `createChaseClock({ frameRate = 30, dropoutSeconds = 0.5, now?, every? })` | a `Clock` with `feed(time)`, `midi(bytes)`, `dispose()` |
| `runCues(clock, cues)` | a function that stops them; `Cue = { at, label?, action(cue) }` |
| `createLoop(clock)` | `{ from, to, on, ready, setIn(time), setOut(time), stop() }` |
| `formatTimeCode(seconds, frameRate)` | `hours:minutes:seconds:frames` (`;` before the frames in drop frame) |
| `parseTimeCode(text, frameRate)` | seconds, or null |
| `generateTimeCode(clock, output, now?)` | sends MIDI Time Code to `output.send(data, timestamp)`; gives the stop |
| `fullFrame(timeCode, frameRate)`, `quarterFrame(piece, timeCode, frameRate)` | the message bytes |

`Clock`: `time`, `running`, `source` (`'sprockets'`, `'external'`, `'page'`), `frameRate`, `play()`, `stop()`,
`locate(seconds)`, `timeCode(seconds)`, `subscribe(listener)`.

Chase clock rules: a feed starts it; no feed for `dropoutSeconds` stops it; a step back under 0.25 seconds holds the
time, a larger one is a locate. A full frame message places it without starting it. `play()` runs it by hand.

Cues run when time runs forward over them. A step of more than 2 seconds, or backwards, is a locate and runs nothing.

## Store (`createStore()`)

| Member | Does |
|---|---|
| `tracks()`, `track(key)`, `take()` | read |
| `load(file)` | replace the take |
| `record(change, time, gesture?)` | write one change; null when nothing changed |
| `valueAt(key, time)` | the held value of the moves |
| `playedAt(key, time)`, `recordTrim(key, offset, time)` | the move plus the trim layer · write the layer in the open pass |
| `beginPass()`, `commitPass()`, `abortPass()`, `endStretch(key)`, `passOpen` | record passes |
| `addMarker(marker)` | a cue marker |
| `edit(label, (tracks, take) => …)` | a hand edit, one step of undo |
| `undo()`, `redo()` | the label, or null; 200 steps |
| `clear()`, `flush()`, `subscribe(listener)` | |

In a browser it keeps a journal in the database `wbs-automation`.

## Player (`createPlayer(store, clock, sources)`)

| Member | Does |
|---|---|
| `recording` | write incoming changes |
| `run()`, `halt()`, `abort()` | play; stop and keep; stop and discard |
| `incoming(change)` | what a source reports |
| `mode(key)`, `setMode(keys \| 'all', group \| 'every', mode)` | modes |
| `touch(key, down)`, `writing(key)` | a hand on a control |
| `hand(down)` | a pointer is down: changes meanwhile are one gesture, released when it comes up |
| `recallSafe` | `(address) => boolean`: playback does not move such a control |
| `safes` | a `Set` of keys playback never moves |
| `talkArmed`, `returnSeconds`, `offsetType` | see the manual |
| `subscribe(listener)` | |

Constants: touched until 0.5 s of quiet; own echoes ignored for 2 s; a clock step over 2 s is a locate; points of one
touch up to 0.5 s apart are joined by a line in playback.

## Edits (`web/edit.ts`)

Each takes the track list given by `store.edit` and gives `{ tracks, clipped, removed, missing }`. A refused edit throws
an `Error` whose message is in capitals. `to` may be `Infinity`.

| Function | Arguments after `tracks` |
|---|---|
| `valueAt` | `(track, time)` |
| `copyClip` | `(keys, from, to)` gives a `Clip` |
| `pasteClip` | `(clip, keys, at, pass?)` |
| `trim`, `previewTrim` | `(keys, from, to, amount, pass?)` |
| `clearRange` | `(keys, from, to, pass?)` |
| `extract` | `(keys, from, to)` |
| `copy` | `(sourceKey, targetKeys, from, to, pass?)` |
| `swap` | `(keys, from, to, pass?)` |
| `merge` | `(otherTake, keys, from, to, pass?)` |
| `splice`, `shift` | `(keys, from, to, target, pass?)` |
| `cutTime` | `(keys, from, to, pass?)` |
| `insertTime` | `(keys, at, length)` |
| `moveMarkers` | `(take, at, length)` |
| `thin` | `(keys, from, to, spacing = 0.1)` |

`web/tap-journal.ts`: `readJournal(tap)`, `takeOfJournal(answer, frameRate)`: the journal of the Audio Tap as a take, with
its later keyframes. The journal of an older Tap, with the start only, loads as before.
`web/take.ts`: `startOfPass`, `timeFromStart`, `trimAt`, `offsetValue`, `foldTrim`, `foldedTake`. `web/recall-safes.ts`:
`placeOf`, `recallSafeHolds`. `web/notes-follow.ts`: `followRecording(player)`.

## Files (`web/export/`)

`exportFile(kind, take, version?)` gives `{ name, type, data }`; `kind` is `edl`, `csv`, `otio`, `midi` or `text`.
Also `toDecisionList`, `toCsv`, `toOtio`, `toMidi`, `toText`. `fromDecisionList(text)` checks every field and throws with
the line number; the largest file is 64 MiB.

### `.edl.jsonl` (the master)

One JSON (JavaScript Object Notation) object on each line.

| `type` | Fields |
|---|---|
| `header` (first) | `format`, `version`, `project`, `title`, `comment`, `started`, `passStarts`, `frameRate`, `passes`, `sets`, `recording`, `tracks[]`: `device`, `id`, `control`, `kind`, `label`, `unit`, `minimum`, `maximum`, `momentary` |
| `keyframe` | `time: 0`, `state[]`: `device`, `id`, `control`, `value` |
| `event` | `n`, `pass`, `time`, `tc`, `tai` (International Atomic Time, when the start is known), `device`, `id`, `control`, `value`, `was`, `unit`, `over`, `gesture`, `from` |
| `marker` | `time`, `label`, `started`, `over`, `note` |
| `trim` | `device`, `id`, `control`, `time`, `offset`, `pass` |

`over` on an event of a level (a fader, a send, a parameter in decibels) is a ramp: the control goes from `was` to
`value` in `over` seconds, starting at `time`, along a straight line. Playback sends it step by step. The fade of a
snapshot recall is one such event for each fader.

### Text EDL (`.edl.txt`)

For a person to read, in the manner of a CMX 3600 list: a head (`TITLE:`, `PROJECT:`, `COMMENT:`, `FRAME RATE:`), an
empty line, then one line for each event in time order: the event number (six digits), the time code, the id of the
control, its name, `was > value` with the unit (and `OVER 2 s` for a ramp), and the label in quotes. A marker is
`MARKER`, its time code and its text. It is not an AES31-3 ADL (Audio Decision List): that format is not built, because
its syntax is in a standard that has to be bought.

### CSV (comma-separated values)

`number, pass, seconds, timecode, device, id, control, label, was, value, unit, over, gesture, from`

### OpenTimelineIO

One empty track as long as the take, with the markers.

### Standard MIDI File

Format 1, 480 ticks each quarter note. The first track holds the tempo (from the found tempo, else 120) and markers; then
one track for each control. `midiEventOf(track)` and `faderPosition(decibels)` give the map.

Channel `n` = MIDI channel `(n-1) mod 16 + 1` on port `(n-1) div 16 + 1`. Sub-groups: port 9. AUX masters: port 10. GCA
(Group Control Amplifier) masters: port 11. Found notes: port 12. Everything else: port 13, one CC (Control Change)
number after another.

| Control | Event |
|---|---|
| Fader (channel, sub-group, master) | pitch wheel, 14-bit, on the fader's taper |
| pan · sensitivity · push · pull · gca | CC 10 · 12 · 13 · 14 · 15 |
| aux send 1-4 · 5-8 | CC 16-19 · 84-87 |
| mute (sent inverted, as ON) · solo · equaliser · compressor · insert | CC 20 · 21 · 22 · 23 · 24 |
| master-1 · master-2 | CC 25 · 26 |
| sub-1 … sub-8 | CC 40-47 |
| aux mute 1-8 · before fader | CC 52-59 · 60-67 |

The live `WBS CC` map of the Audio Tap (MIDI.WBSps.ca) uses the same CC numbers, with the fader on CC 7.

## Control names

| Device | `id` | `control` |
|---|---|---|
| console | `CH001`, `GRP1`, `AUX1`, `GCA1` | `fader`, `mute`, `pan`, `push`, `pull`, `sensitivity`, `equaliser`, `compressor`, `insert`, `solo`, `master-1`, `master-2`, `sub-1`, `gca`, `source`, `aux1.level`, `aux1.mute`, `aux1.before-fader`, `equaliser.<setting>`, `compressor.<setting>` |
| routing | `RTR01`, `INS001`, `INSSG1`, `MTXIN01` | `source` |
| routing | `MTX01` | `input01.on`, `input01.level`, `input01.delay` |
| intercom | `LINE01`, `PNL01`, `IFB01`, `M451`, `PROD001` | `talk.<far end>`, `listen.<far end>`, `….level`, `depth`, `order.1`, `receive`, `cue`, `return`, `trigger.01` |
| turret | `STN01` | `microphone`, `talkback`, `flick`, `speaker`, `headset.left`, `headset.right`, `dim` |
| keys | `PNL03.KEY07`, `PROD001.PNL03.KEY07` | `talk.…`, `listen.…`, `key` |
| processing, system | from the parameter path or statebase key | the rest of the path |
| system | `SNAPSHOT` | `store`, `rename`, `delete`, `recall` |
| notes | `NOTE.V1` … `NOTE.V5`, `CHORD`, `TEMPO` | `note`, `chord`, `tempo`, `beat` |

## Audio Tap routes used

The address is `http://localhost:8467`, or the page's own origin when a Tap served it, or the browser storage key
`xtm.tap`.

| Route | Source | Read | Write (POST body) |
|---|---|---|---|
| `GET/POST /api/faders` | console | every 0.1 s | `{ch \| group \| aux_master \| gca, level_db, on, pan, …, aux}` |
| `GET/POST /api/racks` | console | every fifth look | `{id, on}`, `{id, key_db}`, `{id, settings}` |
| `GET/POST /api/matrix` | routing | every 0.4 s | `{xp:[input, output], on \| db \| ms}`, `{in, flow}` |
| `GET/POST /api/router` | routing | every 0.4 s | `{out \| ins_ch \| ins_sg, inputs}` |
| `GET/POST /api/coms` | intercom | every 0.1 s | `{xp:{src,dst,on \| db}}`, `{rx}`, `{stn}`, `{ifb}` |
| `POST /api/microcom/open`, `GET …/poll?id=`, `POST …/send`, `…/close` | intercom | every 0.1 s | `{id, data}` |
| `GET/POST /api/params`, `?since=` | statebase | every 0.5 s | `{path, value}` |
| `GET /api/params/history?since=` | statebase | with the parameters | |
| `GET/POST /api/statebase`, `?since=1` | statebase | every 0.5 s | `{<key>: value}` |
| `GET/POST /api/snapshot` | takes panel | every 0.5 s | `{action: store \| recall \| cues \| go \| back, …}` |
| `GET /api/sprockets` | clock | every 0.2 s | never written |
| WebSocket `/api/egress/<flow>` | notes | while listening | |

The POST headers of the statebase source carry `X-WBS-Client: automation` once the Tap has given its history.

## Browser storage

| Name | Holds |
|---|---|
| IndexedDB `wbs-automation` | the journal of the take in hand |
| IndexedDB `wbs-automation-takes` | saved versions |
| `au-registers:<project>/<title>` | the eight time registers |
| `au.notes.flow` | the flow the note finder hears |
| `xtm.automation.channels.v1` | the strip keys, by channel (`CH001`) or channel and kind (`CH001:cut`): a mode or `safe`. The same name with `:reported` holds the same mode when an editor set it for one control: it sets no other |
| `xtm.automation.writing.v1` | `at`, `channels`: what the editor is writing |
| `xtm.automation.hand.v1` | `down <time>` or `up <time>`: a pointer on a fader or knob of a console window |
| `xtm.look.worn` | the look the console wears |

Windows talk on the `BroadcastChannel` `xtm.automation.windows` (`web/link.ts`): `hello`, `lead`, `clock`, `take`.

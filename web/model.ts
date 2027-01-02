/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The words every part of AudioAutomation shares. Each file builds against these, not against another file's inside.
 * A change of any device is a Change; recorded, it is an AutomationEvent on the Track of its control. A track starts
 * the first time its control moves. Times are seconds from the start of the take.
 */
import type { ReviewNotes } from './review-notes';

export type Device = 'console' | 'routing' | 'intercom' | 'turret' | 'keys' | 'processing' | 'notes' | 'lab' | 'system';
export type Value = number | boolean | string | null;
export type ControlKind = 'level' | 'switch' | 'choice' | 'note';

/** One control of one device. `id` is easy to recall: CH001, GRP1, AUX1, AUXM, MTR1, RTR01, LINE01, PNL01, STN01, KEY01, NOTE.V1. */
export interface Address { device: Device; id: string; control: string }
export const trackKey = (address: Address): string => `${address.device}/${address.id}/${address.control}`;

/** What a source says when something changed. */
export interface Change {
  address: Address;
  kind: ControlKind;
  value: Value;
  was?: Value;
  /** The tape or channel name, beside the id. */
  label?: string;
  unit?: string;
  minimum?: number;
  maximum?: number;
  /** Who did it: 'tap', 'page', 'playback', 'note-finder', 'editor', 'lab'. */
  from: string;
  /** A talk or microphone key: playback shows it and sends it only when armed. */
  momentary?: boolean;
  /** How long it lasts, in seconds (a found note, a fade). */
  over?: number;
  /** Seconds between the thing itself and this report of it; the recorder stamps it that much earlier. */
  delay?: number;
  /** An instrument measured it: it is recorded while the take runs, starts no take, and is never played back. */
  isReading?: boolean;
}

export interface AutomationEvent {
  number: number;
  /** The pass (one record run) that wrote it; 0 for the start preset. */
  pass: number;
  time: number;
  value: Value;
  was: Value;
  over?: number;
  /** One touch of a control, from press to release. */
  gesture?: number;
  from: string;
}

/** One point of a trim layer: from `time` on, `offset` decibels are added to the recorded moves. */
export interface TrimPoint { time: number; offset: number; pass: number }

export interface Track {
  key: string;
  address: Address;
  kind: ControlKind;
  label: string;
  unit?: string;
  minimum?: number;
  maximum?: number;
  momentary?: boolean;
  /** In time order. The first is the start preset: the value before the first move. */
  events: AutomationEvent[];
  /** The trim layer, in time order, kept beside the moves until it is folded in. */
  trim?: TrimPoint[];
}

/** `started`: the time of day of second 0 while the marker was put down (see take.ts). `over`: how long it lasts, in
 *  seconds. `note`: the identifier of the review note that an exported file made it from. */
export interface Marker { time: number; label: string; started?: number; over?: number; note?: string }

/** The recording that the take goes with: its UUID (Universally Unique Identifier) in the catalogue of the Tap, and the
 *  second of the take at which its first sample stands. The review notes are notes on it. */
export interface Recording { uuid: string; start: number }

/** A whole take, as saved. */
export interface TakeFile {
  format: 'wbs-automation';
  version: 1;
  project: string;
  title: string;
  comment: string;
  /** Time of day of second 0, in seconds since 1970 (null: not known). */
  started: number | null;
  frameRate: number;
  passes: number;
  /** For each pass, the time of day of second 0 while it ran (see take.ts). */
  passStarts?: Record<number, number>;
  tracks: Track[];
  markers: Marker[];
  /** Named sets of track id; a set may name another set. */
  sets: Record<string, string[]>;
  recording?: Recording;
}

export interface Store {
  /** In the order the tracks started. */
  tracks(): readonly Track[];
  track(key: string): Track | undefined;
  take(): TakeFile;
  load(file: TakeFile): void;
  /** Writes a change at a time, in the open pass if there is one. Starts the track (with its start preset) when new.
   *  Gives null when the value did not change. */
  record(change: Change, time: number, gesture?: number): AutomationEvent | null;
  valueAt(key: string, time: number): Value | undefined;
  /** What plays at a time: the recorded value with the trim layer on it. */
  playedAt(key: string, time: number): Value | undefined;
  /** Writes a point of the trim layer in the open pass, over what the layer held since the last one written. */
  recordTrim(key: string, offset: number, time: number): void;
  /** A pass builds a new list beside the old; commit keeps it, abort throws it away. */
  beginPass(): number;
  /** Notes the time of day of second 0 for the open pass; the first pass of an empty take also gives the take its
   *  start and frame rate. Without it the time codes of the take count from zero and match no audio file. */
  setStart(started: number, frameRate: number): void;
  commitPass(): void;
  abortPass(): void;
  /** Ends the stretch being written on a track (a TOUCH release), so that a later touch does not erase what lies between. */
  endStretch(key: string): void;
  /** A cue marker put down while a pass is open: it ends nothing, and ABORT keeps it. */
  addMarker(marker: Marker): void;
  /** Writes the journal now (the page is going away). */
  flush(): void;
  readonly passOpen: boolean;
  /** An edit of the tracks by hand, one step of undo. `mutate` changes the tracks it is given. */
  edit(label: string, mutate: (tracks: Track[], take: TakeFile) => void): void;
  undo(): string | null;
  redo(): string | null;
  clear(): void;
  /** Called after any change; gives the way to stop. */
  subscribe(listener: () => void): () => void;
}

export interface Clock {
  /** Seconds from the start of the take. */
  readonly time: number;
  readonly running: boolean;
  /** 'sprockets': the SPROCKETS time code of the Audio Tap; 'external': time code fed in by a program (sdk/timecode.ts);
   *  'page': this page's own clock. */
  readonly source: 'sprockets' | 'external' | 'page';
  frameRate: number;
  /** Time of day of take second 0, in seconds since 1970 UTC (Coordinated Universal Time): by the SPROCKETS time code
   *  when it is followed, else by this machine's clock. null: not known (yet). Only meant to be asked while running. */
  readonly zeroTimeOfDay?: number | null;
  play(): void;
  stop(): void;
  locate(seconds: number): void;
  /** hours:minutes:seconds:frames of a take time. */
  timeCode(seconds: number): string;
  /** Called on each tick while running, and after play, stop and locate. */
  subscribe(listener: () => void): () => void;
}

export type Mode = 'off' | 'read' | 'write' | 'latch' | 'touch' | 'trim-read' | 'trim-write' | 'trim-latch' | 'trim-touch';
/** The kinds a mode is set for, each on its own: the large fader and its cut, the small fader and its cut, the rest. */
export type ModeGroup = 'fader' | 'cut' | 'small-fader' | 'small-cut' | 'soft-switch';
export const MODE_GROUPS: readonly ModeGroup[] = ['fader', 'cut', 'small-fader', 'small-cut', 'soft-switch'];
export const modeGroupOf = (track: Pick<Track, 'kind' | 'address'>): ModeGroup => {
  const { control } = track.address;
  // A level named under something else (aux1.level, input01.level) is a send or monitor level: the small fader. Other
  // knobs (pan, gain of an equaliser band) go with the soft switches.
  if (track.kind === 'level' && /(^|\.)(fader|level|level_db)$/.test(control)) return control.includes('.') ? 'small-fader' : 'fader';
  if (/(^|\.)(mute|cut)$/.test(control)) return control.includes('.') ? 'small-cut' : 'cut';
  return 'soft-switch';
};

/** Which kinds have which mode (the table of XTM (Ward-Beck XTM console) issue 348). */
export const GROUPS_OF_MODE: Readonly<Record<Mode, readonly ModeGroup[]>> = {
  'off': MODE_GROUPS, 'write': MODE_GROUPS, 'read': MODE_GROUPS, 'latch': MODE_GROUPS,
  'touch': ['fader', 'cut', 'small-cut'],
  'trim-write': ['fader', 'small-fader'], 'trim-read': ['fader', 'small-fader'], 'trim-latch': ['fader', 'small-fader'],
  'trim-touch': ['fader']
};

export interface Player {
  /** Record the changes that come in (on: tracks start and grow as controls move). */
  recording: boolean;
  mode(key: string): Mode;
  setMode(keys: readonly string[] | 'all', group: ModeGroup | 'every', mode: Mode): void;
  /** A pointer went down on, or came up from, a fader or knob of a console window, the control not named: what
   *  changes while it is down is one gesture, held until it comes up. */
  hand(down: boolean): void;
  /** Whether playback must leave a control alone for another reason than SAFE (the recall safes of the Tap). */
  recallSafe: (address: Address) => boolean;
  /** A change from a source. The player decides whether it is written, held or only shown. */
  incoming(change: Change): void;
  /** A hand is on a control (pointer down or up in the editor, or a source that knows). */
  touch(key: string, down: boolean): void;
  writing(key: string): boolean;
  /** Seconds a released TOUCH control takes to go back. */
  returnSeconds: number;
  /** True while another window leads: nothing is played to the controls and nothing is recorded. */
  following: boolean;
  /** Momentary talk keys are replayed only when true. */
  talkArmed: boolean;
  /** 'absolute': a trimmed control goes back to the recording. 'relative': the offset is kept and carried on. */
  offsetType: 'absolute' | 'relative';
  /** Tracks that playback never moves. */
  safes: Set<string>;
  run(): void;
  halt(): void;
  abort(): void;
  subscribe(listener: () => void): () => void;
}

/** A device family that reports changes and can be driven. */
export interface Source {
  readonly name: string;
  readonly device: Device;
  /** Every device whose controls this source drives, when it is more than `device`. */
  readonly devices?: readonly Device[];
  /** Reports every change from now on. The first look is silent: it is only what things are now. */
  start(emit: (change: Change) => void): void;
  stop(): void;
  /** What everything is now, as changes (for start presets and keyframes). */
  present(): Change[];
  /** Drives the control; false when it cannot. */
  apply(address: Address, value: Value): Promise<boolean>;
  readonly online: boolean;
}

/** What the panels act on together. */
export interface Selection { keys: Set<string>; from: number; to: number }

export interface Context {
  store: Store;
  clock: Clock;
  player: Player;
  sources: readonly Source[];
  selection: Selection;
  /** Call after changing the selection. */
  select(): void;
  onSelect(listener: () => void): () => void;
  /** The Audio Tap's address. */
  tap: string;
  /** The review notes on the recording of the take (review-notes.ts). */
  review?: ReviewNotes;
}

export interface Panel {
  id: string;
  /** Lettering in capitals, at the foot of the module face. */
  title: string;
  /** The model number, at the top right of the module face (its card is in module.json). */
  model: string;
  /** Draws into the host and gives the way to stop. */
  mount(host: HTMLElement, context: Context): () => void;
}

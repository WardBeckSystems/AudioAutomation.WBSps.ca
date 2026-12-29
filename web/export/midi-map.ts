/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The fixed MIDI (Musical Instrument Digital Interface) event of each console control, so that a file means the same
 * every time. Every fader is a pitch wheel. Every strip key and knob has one CC (Control Change) number: the numbers of
 * the WBS (Ward-Beck Systems) CC map (SUB MODULE - MIDI.WBSps.ca/rust/src/map.rs), carried on to the controls that map does not have.
 *
 * The console goes in sixteens: channels 1 to 16 are MIDI channels 1 to 16 on port 1, the next sixteen are on port 2,
 * and so on. Sub-groups are port 9,
 * auxiliary masters port 10, group masters port 11.
 */
import type { Track } from '../model';

export interface MidiEvent {
  /** 0-based, as the file's port meta event carries it. */
  port: number;
  channel: number;
  /** A CC number, or the pitch wheel. */
  control: number | 'pitch';
  /** True where the console's value is the opposite of the event's (MUTE goes out as channel ON). */
  inverted?: boolean;
}

/** The ports after the console's, for found notes and for every other control. */
export const NOTE_PORT = 11;
export const OTHER_PORT = 12;

/** The controls of a strip with one number each. */
const NUMBERS: Record<string, number> = {
  pan: 10, sensitivity: 12, push: 13, pull: 14, gca: 15, mute: 20, solo: 21, equaliser: 22, compressor: 23, insert: 24,
  'master-1': 25, 'master-2': 26
};

/** The numbers of the controls that come in eights: sends and sub-group keys. */
function numbered(control: string): number | undefined {
  const send = /^aux([1-8])\.(level|mute|before-fader)$/.exec(control);
  if (send) {
    const place = Number(send[1]) - 1;
    if (send[2] === 'level') return place < 4 ? 16 + place : 84 + place - 4;
    return (send[2] === 'mute' ? 52 : 60) + place;
  }
  const sub = /^sub-([1-8])$/.exec(control);
  return sub ? 39 + Number(sub[1]) : undefined;
}

const MASTERS: Record<string, number> = { GRP: 8, AUX: 9, GCA: 10 };

/** The event of a track, or null when the console map has none for it. */
export function midiEventOf({ address }: Pick<Track, 'address'>): MidiEvent | null {
  const parts = /^(CH|GRP|AUX|GCA)0*([0-9]+)$/.exec(address.id);
  if (address.device !== 'console' || !parts) return null;
  const number = Number(parts[2]);
  const port = parts[1] === 'CH' ? Math.floor((number - 1) / 16) : MASTERS[parts[1]!]!;
  const channel = (number - 1) % 16;
  if (address.control === 'fader') return { port, channel, control: 'pitch' };
  const control = NUMBERS[address.control] ?? numbered(address.control);
  return control === undefined ? null : { port, channel, control, ...(address.control === 'mute' || /\.mute$/.test(address.control) ? { inverted: true } : {}) };
}

/** The fader's taper, level in decibels to cap position (map.rs TAPER, Faders.WBSps.ca faders.ts FADER_TAPER). */
const TAPER: readonly (readonly [number, number])[] = [
  [15, 1], [10, 0.8784], [5, 0.7621], [0, 0.6315], [-5, 0.517], [-15, 0.3918], [-25, 0.2683], [-35, 0.1556], [-45, 0.1002], [-55, 0.0465], [-80, 0]
];

/** Where the cap sits for a level: 0 bottom, 1 top. */
export function faderPosition(decibels: number): number {
  const level = Math.min(15, Math.max(-80, decibels));
  for (let place = 1; place < TAPER.length; place++) {
    const [upperDecibels, upperPosition] = TAPER[place - 1]!;
    const [lowerDecibels, lowerPosition] = TAPER[place]!;
    if (level >= lowerDecibels) return lowerPosition + (level - lowerDecibels) / (upperDecibels - lowerDecibels) * (upperPosition - lowerPosition);
  }
  return 0;
}

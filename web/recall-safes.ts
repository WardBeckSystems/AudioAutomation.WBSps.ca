/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The recall safes of the Audio Tap, held against playback too: a control that a snapshot recall may not move is not
 * moved by the take either.
 *
 * The Tap names a safe as a part of the console (apps/snapshot/src/scope.rs) or as the start of a parameter path
 * (store.rs, Safe::holds). Here a control of the editor is given the part and the path that the Tap gives it. Controls
 * that no snapshot holds (solo, talk, intercom, notes) have neither.
 */
import type { Address } from './model';

export interface TapSafe { parts: readonly string[]; paths: readonly string[] }

interface Place { part: string; path: string }

/** The Tap's word for the last part of a path, where the editor's control name is another. */
const TAP_WORDS: Readonly<Record<string, string>> = {
  'fader': 'level', 'mute': 'on', 'sensitivity': 'sens', 'equaliser': 'filt', 'compressor': 'comp', 'insert': 'ins'
};

/** The part of the console of a strip's setting, by the Tap's word for it; `master`: a group or auxiliary master. */
function partOf(word: string, master: boolean): string {
  if (/^(sub\/\d+|m\d+|source|aux\/\d+\/pre)$/.test(word)) return 'routes';
  if (/^(filt|comp|ins|pull|gca)$/.test(word) || word.includes('.')) return 'eq';
  if (master) return 'buses';
  return /(^|\/)on$/.test(word) ? 'mutes' : 'faders';
}

/** The part of the console and the registry path of a control; null when no snapshot holds it. */
export function placeOf({ device, id, control }: Address): Place | null {
  if (device === 'console') {
    const found = id === 'AUXM' ? ['', 'AUX', '1'] : /^(CH|GRP|AUX|GCA)0*(\d+)$/.exec(id);
    if (!found || control === 'solo' || control === 'push') return null;
    const [, family, number] = found;
    const strip = family === 'CH' ? `faders/${number}` : `faders/${family === 'GRP' ? 'group' : family!.toLowerCase()}/${number}`;
    const send = /^aux(\d+)\.(level|mute|before-fader)$/.exec(control);
    const word = send ? `aux/${send[1]}/${send[2] === 'level' ? 'level' : send[2] === 'mute' ? 'on' : 'pre'}`
      : TAP_WORDS[control] ?? control.replace(/^sub-(\d+)$/, 'sub/$1').replace(/^master-(\d+)$/, 'm$1');
    return { part: partOf(word, family === 'GRP' || family === 'AUX'), path: `${strip}/${word}` };
  }
  if (device === 'routing') {
    const output = /^(RTR|INSSG|INS)0*(\d+)$/.exec(id);
    if (output) return { part: 'routes', path: `router/${output[1] === 'RTR' ? 'out' : output[1] === 'INS' ? 'ins_ch' : 'ins_sg'}/${output[2]}` };
    const matrix = /^MTX0*(\d+)$/.exec(id);
    const point = /^input0*(\d+)\.(on|level|delay)$/.exec(control);
    if (matrix && point) return { part: point[2] === 'on' ? 'routes' : point[2] === 'level' ? 'faders' : 'eq', path: `matrix/${matrix[1]}/${point[1]}/${point[2]}` };
  }
  return null;
}

/** Whether the safes hold a control: its part is safe, or a safe path is the control's or one above it. */
export function recallSafeHolds(safe: TapSafe | undefined, address: Address): boolean {
  if (!safe) return false;
  const place = placeOf(address);
  return !!place && (safe.parts.includes(place.part)
    || safe.paths.some((path) => place.path === path || place.path.startsWith(`${path}/`)));
}

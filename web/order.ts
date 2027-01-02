/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The order of the tracks on the face and the family of each control. Channels stand in their own order, and every
 * control of a channel (its buttons beside its fader) stands together. A family has one colour.
 */
import type { Track } from './model';

export type Family = 'fader' | 'key' | 'pan' | 'eq' | 'dynamics' | 'send' | 'note' | 'other';

/** Inside one channel: the fader first, then its buttons, then the rest. */
const FAMILIES: readonly Family[] = ['fader', 'key', 'pan', 'eq', 'dynamics', 'send', 'other', 'note'];
const DEVICES = ['console', 'turret', 'keys', 'intercom', 'routing', 'notes', 'lab', 'system'];
/** Channels, then sub-groups, then auxiliary masters, then group masters. */
const IDENTIFIERS = ['CH', 'GRP', 'AUX', 'GCA'];

export function familyOf({ address, kind }: Pick<Track, 'address' | 'kind'>): Family {
  const name = address.control.toLowerCase();
  if (kind === 'note') return 'note';
  if (/^(equaliser|equalizer|filter)/.test(name)) return 'eq';
  if (/^(compressor|gate|limiter|dynamics)/.test(name)) return 'dynamics';
  if (kind === 'switch') return 'key';
  if (/^(pan|push|pull|depth)$/.test(name)) return 'pan';
  if (/^(aux|send|sub-|from\.|receive|return|cue)/.test(name)) return 'send';
  return kind === 'level' ? 'fader' : 'other';
}

const rankIn = (list: readonly string[], found: (item: string) => boolean): number => {
  const place = list.findIndex(found);
  return place < 0 ? list.length : place;
};

/** A copy of the list: by device, by channel number, then by family and control. */
export function inChannelOrder(tracks: readonly Track[]): Track[] {
  const words = (first: string, second: string) => first.localeCompare(second, 'en', { numeric: true });
  const device = (track: Track) => rankIn(DEVICES, (name) => name === track.address.device);
  const identifier = (track: Track) => rankIn(IDENTIFIERS, (prefix) => track.address.id.startsWith(prefix));
  const family = (track: Track) => FAMILIES.indexOf(familyOf(track));
  return [...tracks].sort((first, second) => device(first) - device(second) || identifier(first) - identifier(second)
    || words(first.address.id, second.address.id) || family(first) - family(second) || words(first.address.control, second.address.control));
}

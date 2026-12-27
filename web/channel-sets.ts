/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The sets of channels that a mode can be set for in one press: the sub-groups and the GCA (Group Control Amplifier)
 * groups as the console has them now, and the named sets of the take.
 *
 * A set names channels (CH001, GRP1 …), not tracks: a control that has not moved yet has no track, and the mode must
 * hold for it too. So the controls of a set are taken from what the sources hold now as well as from the take.
 */
import { modeGroupOf, trackKey } from './model.ts';
import type { Change, ModeGroup, Track } from './model';

export interface ChannelSet {
  /** 'group:1', 'gca:2' or 'named:DRUMS'. */
  value: string;
  lettering: string;
  ids: string[];
}

/** The channels of a named set; a member that is the name of another set stands for that set's channels. */
function expand(sets: Record<string, string[]>, name: string, seen: Set<string>): string[] {
  if (seen.has(name)) return [];
  seen.add(name);
  return (sets[name] ?? []).flatMap((member) => Object.hasOwn(sets, member) ? expand(sets, member, seen) : [member]);
}

/** Every set that has a channel in it: GROUP 1 … 8, then GCA 1 … 8, then the named sets. `present` is what the sources hold. */
export function channelSets(sets: Record<string, string[]>, present: readonly Change[]): ChannelSet[] {
  const groups = new Map<number, string[]>();
  const amplifiers = new Map<number, string[]>();
  const add = (found: Map<number, string[]>, number: number, id: string): void => {
    found.set(number, [...(found.get(number) ?? []), id]);
  };
  for (const { address: { device, id, control }, value } of present) {
    if (device !== 'console') continue;
    const sub = /^sub-(\d+)$/.exec(control);
    if (sub && value === true) add(groups, Number(sub[1]), id);
    if (control === 'gca' && typeof value === 'number' && value > 0) add(amplifiers, value, id);
  }
  const numbered = (found: Map<number, string[]>, kind: string, master: string, lettering: string): ChannelSet[] =>
    [...found].sort(([first], [second]) => first - second)
      .map(([number, ids]) => ({ value: `${kind}:${number}`, lettering: `${lettering} ${number}`, ids: [`${master}${number}`, ...ids] }));
  return [
    ...numbered(groups, 'group', 'GRP', 'GROUP'),
    ...numbered(amplifiers, 'gca', 'GCA', 'GCA'),
    ...Object.keys(sets).sort().map((name) => ({ value: `named:${name}`, lettering: name, ids: expand(sets, name, new Set()) }))
  ];
}

/** Each control of these channels, with the column of the mode keys that it belongs to. */
export function controlsOfChannels(ids: readonly string[], tracks: readonly Track[], present: readonly Change[]): Map<string, ModeGroup> {
  const wanted = new Set(ids);
  const controls = new Map<string, ModeGroup>();
  for (const change of present) {
    if (wanted.has(change.address.id)) controls.set(trackKey(change.address), modeGroupOf(change));
  }
  for (const track of tracks) {
    if (wanted.has(track.address.id)) controls.set(track.key, modeGroupOf(track));
  }
  return controls;
}

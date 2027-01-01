/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The A and B settings of an equaliser in the command journal of the Audio Tap (XTM (Ward-Beck XTM console) issue 445).
 *
 * A press of the A / B key is one command, `{id, use: "B"}`: it names no setting, but each control of the module can
 * change with it. So that the tracks of those controls stay true, `withPairSettings` follows both settings of each
 * module through the journal and puts, after each such command, one command with the settings that changed.
 *
 * | Command | What follows it |
 * |---|---|
 * | `use` of the other letter, whose setting the journal knows | `{id, settings: {…}}` with the controls that differ, and `{id, on}` when the IN key differs |
 * | `use` of a letter that was never seen | Nothing: the first B is a copy of A. A B from before the journal is not known; the next keyframe puts the controls right |
 * | `copy_to` | Nothing: the setting in use stays |
 * | `pair` with both settings | As `use`, with the settings that the command gives |
 *
 * What is known: the setting in use at the start (the first keyframe, `/api/racks`), each command after it, and the
 * letter at the start (`pair.in_use`, else A). Nothing is made up: a setting that the journal never showed gives no line.
 *
 * Why a separate file: tap-journal.ts reads commands; this is one job before it, on the lines alone.
 */
type Fields = Record<string, unknown>;
type Letter = 'A' | 'B';
/** A line of the journal, as far as this file reads it. */
interface Line { tai: string; path?: string; body?: unknown; from?: string; cause?: string }
/** One setting of a module: its controls and its IN key. */
interface Setting { settings: Fields; on: unknown }
/** What is known of one module. */
interface Known { inUse: Letter; current: Setting; kept: Partial<Record<Letter, Setting>> }

/** The cause that a line made here carries: the reader sees that no person sent it. */
export const PAIR_CAUSE = 'A / B';
/** The key of the IN key in a setting of the Tap's `pair` command. */
const IN_KEY = 'module_in';

const isObject = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
const isLetter = (value: unknown): value is Letter => value === 'A' || value === 'B';
const other = (letter: Letter): Letter => (letter === 'A' ? 'B' : 'A');
const copyOf = (setting: Setting): Setting => ({ settings: structuredClone(setting.settings), on: setting.on });
const differs = (first: unknown, second: unknown): boolean => JSON.stringify(first) !== JSON.stringify(second);

/** Puts the values of a `pair` setting of the Tap (controls, and `module_in`) on `setting`. */
function put(setting: Setting, values: Fields): Setting {
  const { [IN_KEY]: moduleIn, ...controls } = values;
  Object.assign(setting.settings, controls);
  if (moduleIn !== undefined) setting.on = moduleIn;
  return setting;
}

/** Gives what the start knows of each rack module. */
function atStart(state: Record<string, unknown>): Map<string, Known> {
  const known = new Map<string, Known>();
  const racks = (state['/api/racks'] as { racks?: Record<string, Fields> } | undefined)?.racks ?? {};
  for (const [id, module] of Object.entries(racks)) {
    const pair = module['pair'];
    const letter = isObject(pair) && isLetter(pair['in_use']) ? pair['in_use'] : 'A';
    known.set(id, { inUse: letter, current: { settings: structuredClone(isObject(module['settings']) ? module['settings'] : {}), on: module['on'] }, kept: {} });
  }
  return known;
}

/** Gives the commands that make `from` into `to`: the controls that differ, then the IN key. */
function commands(id: string, from: Setting, to: Setting): Fields[] {
  const changed = Object.fromEntries(Object.entries(to.settings).filter(([key, value]) => differs(from.settings[key], value)));
  return [
    ...(Object.keys(changed).length ? [{ id, settings: changed }] : []),
    ...(to.on !== undefined && differs(from.on, to.on) ? [{ id, on: to.on }] : [])
  ];
}

/** Puts the other letter in use, and gives the commands that say what changed. None when its setting is not known. */
function change(id: string, module: Known, letter: Letter): Fields[] {
  if (module.inUse === letter) return [];
  const leaving = copyOf(module.current), next = module.kept[letter];
  module.kept[module.inUse] = leaving;
  module.inUse = letter;
  if (!next) return [];
  module.current = copyOf(next);
  return commands(id, leaving, next);
}

/** Takes the `pair` command: both settings at once, and the letter. */
function setBoth(id: string, module: Known, pair: Fields): Fields[] {
  const before = copyOf(module.current);
  for (const letter of ['A', 'B'] as const) {
    const values = pair[letter];
    if (values === null) delete module.kept[letter];
    else if (isObject(values) && letter === module.inUse) put(module.current, values);
    else if (isObject(values)) module.kept[letter] = put(copyOf(module.kept[letter] ?? module.current), values);
  }
  const here = commands(id, before, module.current);
  return isLetter(pair['in_use']) ? [...here, ...change(id, module, pair['in_use'])] : here;
}

/** Follows one command of a rack module. Gives the commands to put after it. */
function follow(module: Known, id: string, body: Fields): Fields[] {
  if (isObject(body['settings'])) Object.assign(module.current.settings, body['settings']);
  if ('on' in body) module.current.on = body['on'];
  if (isObject(body['pair'])) return setBoth(id, module, body['pair']);
  if (isLetter(body['copy_to']) && body['copy_to'] !== module.inUse) module.kept[other(module.inUse)] = copyOf(module.current);
  return isLetter(body['use']) ? change(id, module, body['use']) : [];
}

/**
 * Gives the lines of the journal in the order of their time, with a line after each change of letter that says which
 * settings changed. `state` is the first keyframe. The lines themselves are not changed.
 */
export function withPairSettings<JournalLine extends Line>(events: JournalLine[], state: Record<string, unknown>): JournalLine[] {
  const known = atStart(state);
  const lines: JournalLine[] = [];
  for (const line of [...events].sort((one, next) => Number(one.tai) - Number(next.tai))) {
    lines.push(line);
    const body = line.body;
    if (line.path !== '/api/racks' || !isObject(body) || typeof body['id'] !== 'string') continue;
    const id = body['id'];
    let module = known.get(id);
    if (!module) known.set(id, module = { inUse: 'A', current: { settings: {}, on: undefined }, kept: {} });
    for (const command of follow(module, id, body)) lines.push({ ...line, body: command, cause: PAIR_CAUSE });
  }
  return lines;
}

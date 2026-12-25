/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The AUTOMATION panel: mode keys per control kind, SET ALL, safes, talk arm, return time and writing lamps. */
import { modeGroupOf } from '../model.ts';
import type { Context, Mode, ModeGroup, Panel } from '../model';

export const modeGroups: readonly ModeGroup[] = ['large-fader', 'large-cut', 'small-fader', 'small-cut', 'soft-switch'];

const groupLettering: Record<ModeGroup, [string, string]> = {
  'large-fader': ['LG FDR', 'Large faders: the channel faders'],
  'large-cut': ['LF CUT', 'Large fader cuts: the channel mutes'],
  'small-fader': ['SM FDR', 'Small faders: send and monitor levels'],
  'small-cut': ['SF CUT', 'Small fader cuts: send and monitor mutes'],
  'soft-switch': ['SOFT SW', 'Soft switches: equalizer in, dynamics in, routes and the other keys']
};

interface ModeKey { mode: Mode; lettering: string; explanation: string; groups: readonly ModeGroup[] }
const faders: readonly ModeGroup[] = ['large-fader', 'small-fader'];

/** The table of issue 348: which columns have which mode. */
export const modeKeys: readonly ModeKey[] = [
  { mode: 'off', lettering: 'OFF', explanation: 'Recorded moves are ignored; nothing is recorded', groups: modeGroups },
  { mode: 'write', lettering: 'WRITE', explanation: 'Replaces the recording from where playback starts, touched or not', groups: modeGroups },
  { mode: 'read', lettering: 'READ', explanation: 'The control follows the recording; nothing is recorded', groups: modeGroups },
  { mode: 'latch', lettering: 'LATCH', explanation: 'Records from the first touch until stop', groups: modeGroups },
  { mode: 'touch', lettering: 'TOUCH', explanation: 'Records while held, then returns to the recording', groups: ['large-fader', 'large-cut', 'small-cut'] },
  { mode: 'trim-write', lettering: 'T.WR', explanation: 'Trim write: writes the fader as an offset all the time', groups: faders },
  { mode: 'trim-read', lettering: 'T.RD', explanation: 'Trim read: plays the recording plus the trim offset', groups: faders },
  { mode: 'trim-latch', lettering: 'T.LT', explanation: 'Trim latch: writes the offset from the first touch until stop', groups: faders },
  { mode: 'trim-touch', lettering: 'T.TC', explanation: 'Trim touch: writes the offset while held', groups: ['large-fader'] }
];

/** The tracks the keys of a column act on: the selected ones, or all when none is selected. */
const keysOfGroup = (context: Context, group: ModeGroup): string[] => {
  const selected = context.selection.keys;
  return context.store.tracks()
    .filter((track) => (selected.size === 0 || selected.has(track.key)) && modeGroupOf(track) === group)
    .map((track) => track.key);
};

/** Sets a mode in one column, for the picked tracks or all; SET ALL (no column) sets every track, picked or not. */
export const applyMode = (context: Context, mode: Mode, only?: ModeGroup): void => {
  const modeKey = modeKeys.find((candidate) => candidate.mode === mode)!;
  for (const group of only ? [only] : modeGroups) {
    if (!modeKey.groups.includes(group)) continue;
    if (!only || context.selection.keys.size === 0) context.player.setMode('all', group, mode);
    else {
      const keys = keysOfGroup(context, group);
      if (keys.length) context.player.setMode(keys, group, mode);
    }
  }
};

/** The modes now found among the tracks of a column (empty when the column has no track). */
export const modesOfGroup = (context: Context, group: ModeGroup): Set<Mode> =>
  new Set(keysOfGroup(context, group).map((key) => context.player.mode(key)));

export const allSelectedSafe = (context: Context): boolean =>
  context.selection.keys.size > 0 && [...context.selection.keys].every((key) => context.player.safes.has(key));

/** Makes every selected track safe, or frees them all when all were safe. */
export const toggleSafes = (context: Context): void => {
  const free = allSelectedSafe(context);
  for (const key of context.selection.keys) {
    if (free) context.player.safes.delete(key);
    else context.player.safes.add(key);
  }
};

const returnSteps = [0, 0.1, 0.2, 0.5, 1, 1.5, 2, 3, 5, 10];
/** The next shorter (-1) or longer (+1) return time. */
export const stepReturn = (seconds: number, direction: 1 | -1): number =>
  (direction > 0
    ? returnSteps.find((step) => step > seconds)
    : [...returnSteps].reverse().find((step) => step < seconds)) ?? seconds;

const element = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text = ''): HTMLElementTagNameMap[Tag] => {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.textContent = text;
  return made;
};

const keyButton = (lettering: string, explanation: string, onClick: () => void, className = ''): HTMLButtonElement => {
  const button = element('button', `wbs-key ${className}`.trim(), lettering);
  button.type = 'button';
  button.title = explanation;
  button.addEventListener('click', onClick);
  return button;
};

const modeClass = (mode: Mode): string => `au-mode-${mode}${mode.startsWith('trim-') ? ' au-trim' : ''}`;

export const modesPanel: Panel = {
  id: 'modes',
  title: 'AUTOMATION',
  mount(host, context) {
    // Choices made before a column has any track, so its key still shows latched.
    const chosen = new Map<ModeGroup, Mode>();
    let frame = 0;
    const later = (): void => { if (!frame) frame = requestAnimationFrame(render); };
    const choose = (mode: Mode, only?: ModeGroup): void => {
      if (context.selection.keys.size === 0) {
        const modeKey = modeKeys.find((candidate) => candidate.mode === mode)!;
        for (const group of only ? [only] : modeGroups) if (modeKey.groups.includes(group)) chosen.set(group, mode);
      }
      applyMode(context, mode, only);
      later();
    };

    const target = element('div', 'au-screen au-target');
    target.title = 'What the keys act on: the selected tracks, or all';

    const columns = element('div', 'au-mode-columns');
    const columnKeys: { group: ModeGroup; mode: Mode; button: HTMLButtonElement }[] = [];
    for (const group of modeGroups) {
      const [lettering, explanation] = groupLettering[group];
      const column = element('div', 'au-mode-column');
      const head = element('span', 'au-legend', lettering);
      head.title = explanation;
      column.append(head);
      for (const modeKey of modeKeys) {
        if (!modeKey.groups.includes(group)) {
          column.append(element('span', 'au-mode-gap'));
          continue;
        }
        const button = keyButton(modeKey.lettering, `${explanation}. ${modeKey.explanation}`, () => choose(modeKey.mode, group), modeClass(modeKey.mode));
        columnKeys.push({ group, mode: modeKey.mode, button });
        column.append(button);
      }
      columns.append(column);
    }

    const setAll = element('div', 'au-row au-set-all');
    const setAllLegend = element('span', 'au-legend', 'SET ALL');
    setAllLegend.title = 'Sets every track, in every column that has the mode';
    setAll.append(setAllLegend);
    const setAllKeys = modeKeys.map((modeKey) => ({
      modeKey,
      button: keyButton(modeKey.lettering, `Set all: ${modeKey.explanation}`, () => choose(modeKey.mode), modeClass(modeKey.mode))
    }));
    setAll.append(...setAllKeys.map(({ button }) => button));

    const options = element('div', 'au-row au-mode-options');
    const safe = keyButton('SAFE', 'Playback never moves a safe track. Select tracks first', () => { toggleSafes(context); later(); }, 'au-safe');
    const safeCount = element('span', 'au-screen au-safe-count');
    const talk = keyButton('TALK ARM', 'Playback sends the momentary talk and microphone keys only when armed', () => {
      context.player.talkArmed = !context.player.talkArmed;
      later();
    }, 'au-talk');
    const returnLegend = element('span', 'au-legend', 'RETURN');
    returnLegend.title = 'How long a released TOUCH control takes to go back';
    const returnTime = element('span', 'au-screen au-return');
    returnTime.title = returnLegend.title;
    const shorter = keyButton('−', 'Shorter return time', () => { context.player.returnSeconds = stepReturn(context.player.returnSeconds, -1); later(); });
    const longer = keyButton('+', 'Longer return time', () => { context.player.returnSeconds = stepReturn(context.player.returnSeconds, 1); later(); });
    const offsetKeys = (['absolute', 'relative'] as const).map((offsetType) => ({
      offsetType,
      button: keyButton(offsetType === 'absolute' ? 'ABS' : 'REL', offsetType === 'absolute'
        ? 'Absolute offset: a trimmed control goes back to the recording'
        : 'Relative offset: the trim offset is kept and carried on to the end of the take', () => {
        context.player.offsetType = offsetType;
        later();
      })
    }));
    options.append(safe, safeCount, talk, ...offsetKeys.map(({ button }) => button), returnLegend, shorter, returnTime, longer);

    const writingLegend = element('span', 'au-legend', 'WRITING');
    writingLegend.title = 'Tracks being written now';
    const lamps = element('div', 'au-lamps');
    host.append(target, columns, setAll, options, writingLegend, lamps);

    const pressed = (button: HTMLButtonElement, state: 'true' | 'false' | 'mixed'): void => {
      button.setAttribute('aria-pressed', state);
      button.classList.toggle('au-mode-mixed', state === 'mixed');
    };

    let lampsShown = '';
    const renderLamps = (): void => {
      const writing = context.store.tracks()
        .filter((track) => context.player.writing(track.key))
        .map((track) => ({
          mode: context.player.mode(track.key),
          name: [track.address.id, track.address.control, track.label].filter(Boolean).join(' ').toUpperCase()
        }));
      const signature = JSON.stringify(writing);
      if (signature === lampsShown) return;
      lampsShown = signature;
      lamps.replaceChildren(...writing.map(({ mode, name }) => {
        const lamp = element('span', `au-lamp ${modeClass(mode)}`);
        lamp.title = `${name}: writing in ${modeKeys.find((modeKey) => modeKey.mode === mode)?.lettering ?? mode}`;
        lamp.append(element('span', 'au-screen', name));
        return lamp;
      }));
    };

    function render(): void {
      frame = 0;
      const selected = context.selection.keys.size;
      target.textContent = selected ? `${selected} SELECTED` : 'ALL TRACKS';
      const found = new Map(modeGroups.map((group) => {
        const modes = modesOfGroup(context, group);
        const remembered = chosen.get(group);
        if (!modes.size && !selected && remembered) modes.add(remembered);
        return [group, modes] as const;
      }));
      for (const { group, mode, button } of columnKeys) {
        const modes = found.get(group)!;
        pressed(button, !modes.has(mode) ? 'false' : modes.size === 1 ? 'true' : 'mixed');
        button.disabled = selected > 0 && modes.size === 0;
      }
      for (const { modeKey, button } of setAllKeys) {
        const sets = modeKey.groups.map((group) => found.get(group)!).filter((modes) => modes.size);
        pressed(button, sets.length > 0 && sets.every((modes) => modes.size === 1 && modes.has(modeKey.mode)) ? 'true' : 'false');
      }
      safe.disabled = selected === 0;
      pressed(safe, allSelectedSafe(context) ? 'true' : 'false');
      safeCount.textContent = `${context.player.safes.size} SAFE`;
      pressed(talk, context.player.talkArmed ? 'true' : 'false');
      for (const { offsetType, button } of offsetKeys) pressed(button, context.player.offsetType === offsetType ? 'true' : 'false');
      returnTime.textContent = `${context.player.returnSeconds.toFixed(1)} S`;
      renderLamps();
    }

    const stops = [
      context.player.subscribe(later),
      context.store.subscribe(later),
      context.onSelect(later),
      context.clock.subscribe(later)
    ];
    render();

    return () => {
      for (const stop of stops) stop();
      if (frame) cancelAnimationFrame(frame);
      host.replaceChildren();
    };
  }
};

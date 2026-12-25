/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The look of the page: the one the XTM (Ward-Beck XTM console) wears, chosen as its index.html chooses it
 * (?theme=, ?mode=, ?console= or #look, then the look the console wears now, then the domain, then the last look kept in this browser).
 */
import '../../css/themes/wbs-ca.css';
import '../../css/themes/wbs-com.css';
import '../../css/themes/mxl.css';
import '../../css/themes/apk.css';
import '../../css/themes/mccurdy-ca.css';
import '../../css/themes/mccurdy-com.css';
import '../../css/themes/wbs-uk.css';
import '../../css/themes/leitch.css';
import '../../css/themes/norcy.css';
import '../../css/themes/wireframe.css';
import '../../css/themes/blueprint.css';
import '../../css/themes/autocad.css';
import '../../css/themes/winamp.css';
import { lookOf } from '../../src/core/looks';

/** The classes on <body> for each look, as index.html applyMode puts them (an overlay look wears its base too). */
const CLASSES: Record<string, string[]> = {
  'wbs-ca': ['theme-wbs-ca'], 'wbs-dark': ['theme-wbs-dark'], mxl: ['theme-mxl'], apk: ['theme-apk'],
  'mccurdy-dark': ['theme-mccurdy-dark'], 'mccurdy-light': ['theme-mccurdy'], 'wbs-uk': ['theme-wbs-uk'],
  leitch: ['theme-leitch'], norcy: ['theme-norcy'], wireframe: ['theme-wireframe', 'theme-wbs-ca'],
  blueprint: ['theme-blueprint', 'theme-wbs-dark'], autocad: ['theme-autocad', 'theme-wbs-dark'],
  winamp: ['theme-winamp', 'theme-wbs-dark']
};
const DOMAINS: [RegExp, string][] = [
  [/(^|\.)mediaexchangelayer\.com$/i, 'mxl'],
  [/(^|\.)(leitchclocks\.com|leitchtechnology\.(com|ca))$/i, 'leitch'],
  [/(^|\.)(ward-beck|wardbeck)\.ca$/i, 'wbs-ca'],
  [/(^|\.)(ward-beck\.[a-z]+|wardbeck\.[a-z]+|wbsps\.ca)$/i, 'wbs-dark'],
  [/(^|\.)(mccurdyradio|mccurdy)\.com$/i, 'mccurdy-light'],
  [/(^|\.)(mccurdyradio|mccurdy)\.ca$/i, 'mccurdy-dark']
];

const kept = (name: string): string | null => {
  try { return localStorage.getItem(name); } catch { return null; }
};

export function chosenLook(): string {
  const query = new URLSearchParams(location.search);
  const linked = lookOf(query.get('mode') || query.get('console') || query.get('theme') || location.hash.slice(1));
  if (linked) return linked;
  /* The look the console wears now (user, 2026-12-25: "the automation should use the same theme as the rest of the console"). */
  const worn = lookOf(kept('xtm.look.worn'));
  if (worn) return worn;
  const saved = lookOf(kept('xtm.mode'));
  if (saved && /(^|\.)wbsps\.ca$/i.test(location.hostname)) return saved;
  const domain = DOMAINS.find(([pattern]) => pattern.test(location.hostname));
  if (domain) return domain[1];
  return saved ?? (kept('xtm.mccurdy') === '1' ? 'mccurdy-light' : 'wbs-ca');
}

function wear(): void {
  const look = chosenLook();
  const wanted = CLASSES[look] ?? CLASSES['wbs-dark']!;
  for (const name of Object.values(CLASSES).flat()) document.body.classList.toggle(name, wanted.includes(name));
  const plate = kept('xtm.leitch.plate');
  if (plate && plate !== 'blue') document.documentElement.setAttribute('data-leitch-plate', plate);
  else document.documentElement.removeAttribute('data-leitch-plate');
}

/** Wears the look, and follows when the address or another window of the XTM changes it. */
export function followLook(): void {
  wear();
  window.addEventListener('hashchange', wear);
  window.addEventListener('storage', (event) => { if (event.key === 'xtm.look.worn' || event.key === 'xtm.mode' || event.key === 'xtm.leitch.plate') wear(); });
}

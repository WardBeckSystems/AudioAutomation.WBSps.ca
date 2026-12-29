/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Note finding runs while CAPTURE records (XTM (Ward-Beck XTM console) issue 350), whether or not a CM-2 rack is on screen: RECORD on starts
 * listening, RECORD off ends it. Listening that the NOTES key started stays on, and NOTES can still end it in between.
 */
import type { Player } from './model';
import { noteListening, setNoteListening } from './sources/notes.ts';

export function followRecording(
  player: Pick<Player, 'recording' | 'subscribe'>,
  listening: () => boolean = noteListening,
  listen: (on: boolean) => Promise<string> = setNoteListening
): () => void {
  let recording = player.recording;
  /** This function started the listening, so it ends it. */
  let ours = false;
  return player.subscribe(() => {
    if (player.recording === recording) return;
    recording = player.recording;
    if (recording && !listening()) {
      ours = true;
      void listen(true);
    } else if (!recording && ours) {
      ours = false;
      void listen(false);
    }
  });
}

/**
 * How long the narrator's line waits for its file, in ms (see
 * `PlayAction.fileWait` in events.ts): the sound engine drops a file that
 * takes this long or longer. The glasses beat gives the narrator's hint
 * exactly this long (`GlassesTiming.narratorGiveUp`). A module of its own,
 * free of imports, so the story can use it without the sound tables.
 */
export const NARRATOR_FILE_WAIT = 8_000;

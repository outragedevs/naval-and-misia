/**
 * How long the narrator's line waits for its file, in ms (see
 * `PlayAction.fileWait` in events.ts): the sound engine drops a file that
 * takes this long or longer. The glasses beat gives the narrator's hint
 * exactly this long (`GlassesTiming.narratorGiveUp`). A module of its own,
 * free of imports, so the story can use it without the sound tables.
 */
export const NARRATOR_FILE_WAIT = 8_000;

/**
 * How late her good night hum may still start, in ms: scene 7 waits this
 * long for it (`NightWaitMax.voice` in src/game/night.ts) before it drops it,
 * so the sound engine lets it start as late (its `fileWait`).
 */
export const GOODNIGHT_HUM_WAIT = 5_000;

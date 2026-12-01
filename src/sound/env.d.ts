interface ImportMetaEnv {
  /**
   * Whether exported audio (`public/audio/index.json`) existed when Vite
   * started; set in vite.config.ts.
   */
  readonly SOUND_EXPORTED: boolean;
}

/** Made by vite.config.ts. */
declare module 'virtual:sound-index' {
  /**
   * File name of the sound index in `audio/`: `index.json` in the dev server,
   * a name with a hash of its content in a build.
   */
  export const SOUND_INDEX: string;
}

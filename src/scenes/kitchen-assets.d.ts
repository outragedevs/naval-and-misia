interface ImportMetaEnv {
  /** Whether the requested Vite base enables the kitchen and mutes audio. */
  readonly KITCHEN_PREVIEW: boolean;
}

/** The four SVG URLs exposed by Vite in the kitchen prototype. */
declare module 'virtual:kitchen-art' {
  export const background: string;
  export const entry: string;
  export const exit: string;
  export const chestnut: string;
}

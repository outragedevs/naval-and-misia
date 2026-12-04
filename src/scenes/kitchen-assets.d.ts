interface ImportMetaEnv {
  /** Whether the build includes the kitchen. */
  readonly KITCHEN_ENABLED: boolean;
  /** Whether the keepsake stays in memory in the kitchen preview. */
  readonly KITCHEN_PREVIEW: boolean;
}

/** The four SVG URLs exposed by Vite in builds with the kitchen enabled. */
declare module 'virtual:kitchen-art' {
  export const background: string;
  export const entry: string;
  export const exit: string;
  export const chestnut: string;
}

/** The living room shelf URL for the active build. */
declare module 'virtual:room-shelf' {
  const url: string;
  export default url;
}

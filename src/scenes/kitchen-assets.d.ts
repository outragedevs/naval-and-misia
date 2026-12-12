interface ImportMetaEnv {
  /** Whether the build includes the kitchen. */
  readonly KITCHEN_ENABLED: boolean;
  /** Whether the keepsake stays in memory in the kitchen preview. */
  readonly KITCHEN_PREVIEW: boolean;
}

/** Kitchen SVG URLs exposed by Vite in builds with the kitchen enabled. */
declare module 'virtual:kitchen-art' {
  export const background: string;
  export const top: string;
  export const bottom: string;
  export const entry: string;
  export const exit: string;
  export const gardenEntry: string;
  export const chestnut: string;
  export const faucet: string;
  export const faucetStream: string;
  export const bubble: string;
  export const bubbleRose: string;
  export const bubblePop: string;
  export const mousePeeking: string;
  export const mouseRolling: string;
}

/** The living room shelf URL for the active build. */
declare module 'virtual:room-shelf' {
  const url: string;
  export default url;
}

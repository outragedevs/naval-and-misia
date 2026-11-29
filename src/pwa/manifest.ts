/**
 * The web app manifest. The build (vite.config.ts) writes it next to
 * index.html, so every relative URL in it resolves against the deploy root and
 * the same file works at `/` and under a sub-path (`BASE_PATH`).
 */

/** Page background and theme colour; the same as in index.html. */
export const APP_BACKGROUND = '#1b1c1e';

export const APP_NAME = 'Naval i Misia: Łapka w łapkę';
export const APP_SHORT_NAME = 'Naval i Misia';

/** Built URLs (relative to the deploy root) of the icons in art/icon/export/. */
export interface ManifestIcons {
  readonly icon192: string;
  readonly icon512: string;
  readonly maskable512: string;
}

/**
 * The manifest has no `id`. A relative `id` resolves against the origin of
 * `start_url`, not against the manifest, so `./` would give every deploy on an
 * origin the same app id (the origin root). Without `id` the app id is the
 * resolved `start_url`, which is the deploy root (e.g. `https://host/other/`).
 */
export function buildManifest(icons: ManifestIcons): Record<string, unknown> {
  return {
    name: APP_NAME,
    short_name: APP_SHORT_NAME,
    lang: 'pl',
    dir: 'ltr',
    start_url: './',
    scope: './',
    display: 'fullscreen',
    display_override: ['fullscreen', 'standalone'],
    orientation: 'any',
    background_color: APP_BACKGROUND,
    theme_color: APP_BACKGROUND,
    icons: [
      { src: icons.icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icons.icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icons.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

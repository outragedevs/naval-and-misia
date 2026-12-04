import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { DEV_FS_DENY } from '../../src/build/vite-fs-deny.ts';

const soundIndexId = '\0virtual:sound-index';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/porownanie-skoku/',
  envDir: false,
  publicDir: false,
  server: { fs: { deny: DEV_FS_DENY } },
  resolve: {
    alias: {
      'virtual:room-shelf': `${fileURLToPath(new URL('../../art/room/props/shelf.svg', import.meta.url))}?no-inline`,
    },
  },
  plugins: [
    {
      name: 'jump-preview-without-audio',
      // CatActor uses the shared sound facade. The preview never initializes it.
      resolveId: (id) => (id === 'virtual:sound-index' ? soundIndexId : undefined),
      load: (id) => (id === soundIndexId ? 'export const SOUND_INDEX = "";' : undefined),
    },
  ],
});

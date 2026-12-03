# Naval's box jump comparison

This standalone page compares the game's current rig animation (A) with the
Blender-rendered animation (B). Both use the same sunny room, Naval's walk and
jump path, and the same cardboard rim and landing point. Tap a variant to
start from the same position again, or tap **Powtórz skok** to replay the
selected variant.

```sh
npm run build:jump-preview
npm run preview:jump-preview -- --host 127.0.0.1 --port 4794
```

Open the `/porownanie-skoku/` path on the local Vite server. The static output is
in `preview/jump/dist/`. Serve that directory at `/porownanie-skoku/` with its
`index.html` as the directory index. The build has no audio or service worker.

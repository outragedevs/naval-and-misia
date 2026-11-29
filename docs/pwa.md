# Installable app and offline play

The production build is a progressive web app (PWA): it can be installed on a
phone or tablet home screen and starts offline after the first visit. Nothing
is shown on screen about it (design principle 5), and it talks to no other
host (design principle 10).

## Pieces

| Piece                                                 | Where                                     |
| ----------------------------------------------------- | ----------------------------------------- |
| Web app manifest (name, colours, icons)               | `src/pwa/manifest.ts`                     |
| Service worker                                        | `src/pwa/sw.ts`                           |
| Precache list, cache names, hash check, Range answers | `src/pwa/precache.ts`, `src/pwa/range.ts` |
| Request routing (which strategy per request)          | `src/pwa/route.ts`                        |
| Answering requests (cache, network, refill)           | `src/pwa/serve.ts`                        |
| Registration (production builds only)                 | `src/pwa/register.ts`                     |
| Build glue                                            | `pwaPlugin` in `vite.config.ts`           |
| Icons, favicon, iOS meta tags                         | `index.html`, `art/icon/export/`          |

The icons come from the `artist` role (`art/icon/`). The build copies them
unchanged into `assets/` with hashed names; nothing is resized or redrawn.

## What the build adds

`vite build` (only the build; `npm run dev` gets none of this):

1. emits `src/pwa/sw.ts` as `sw.js` next to `index.html`, so its scope is the
   deploy root;
2. emits the three manifest icons and writes `manifest.webmanifest` next to
   `index.html`, and links it from the page;
3. after every file is written (a `writeBundle` hook, so it also runs after
   each rebuild of `vite build --watch`), lists the files this build wrote (the bundle:
   chunks, `index.html`, the icons, the manifest; and the copied public
   folder, listed by Vite's own copy rules, so a symlink in `public/` counts
   as the file it points to), without `sw.js`, source maps and dotfiles, hashes each file
   (SHA-256) and injects the list of paths with their hashes and a version (a
   hash over all paths, their contents and the worker code itself as
   emitted, before the injection) into `sw.js`. The version names the cache,
   so no two different worker scripts ever share a cache; the same inputs
   always give the same version. The output directory is
   never scanned: files that already lie there, for example another deploy in
   `other/`, never enter the list.

All URLs in the manifest are relative (`start_url` and `scope` are `./`), so
the same build works at `/` and under a sub-path (`BASE_PATH`, or `vite build --base`, e.g. GitHub
Pages). The manifest has no `id` on purpose: a relative `id` resolves against
the origin of `start_url`, not against the manifest, so `./` would make every
deploy on an origin the same app (the origin root). Without `id`, the app id
is the resolved `start_url`, i.e. the deploy root (`https://host/other/` for a
`BASE_PATH=/other/` build).

`vite.config.ts` imports the shared helpers with explicit `.ts` extensions
(`allowImportingTsExtensions` in `tsconfig.node.json`), so the config also
loads with Vite's native config loader (`vite build --configLoader native`).

`sw.js` must be a classic script with no imports: the build fails if it is
not. Code shared by the page and the worker would be split into a common
chunk, so `register.ts` does not import from `src/pwa/`.

## How the worker answers

- **Install**: fetches every listed file, bypassing the HTTP cache and
  refusing redirects (a redirect, even to another origin, fails the install
  without being followed). The page is fetched from the scope URL itself
  (`/` or `/other/`), not from `index.html`, so hosts that redirect
  `index.html` to its folder work; its contents are still checked against the
  hash of `index.html` and it is stored under the `index.html` URL. Each
  path segment is encoded on its own, so names with `#`, `?` or `%` resolve
  to the right file. The install checks
  its SHA-256 against the build's list and stores it in the cache
  `naval-i-misia-<version> <scope>`. If any file fails or has other contents
  (for example a host that answers a missing file with `index.html` and
  status `200`), the install fails and the previous version stays in charge.
  A file is checked before it is stored, so wrong contents never reach the
  cache. Scripts (`.js`, `.mjs`) must also arrive with a JavaScript
  content type and the page with `text/html`, else the install fails and a
  refill does not store them: the browser refuses a module with the wrong
  type even when the bytes are right. Every file is fetched and checked
  first, held in memory; nothing is written unless all of them passed. Then
  only the files missing from the cache are added: an entry already there was
  checked when it was stored and is never overwritten. Since the version
  includes the worker code, a cache that already has this name belongs to
  this very script (say, a reinstall after the registration was removed). A
  failed install deletes the cache and its install record (see Activate)
  only if it created them, so failed versions do not pile up and no other
  worker's cache is ever touched; a failed install over an existing cache
  puts that cache's previous record back. A change in `sw.js` alone also gives a new
  version, so its install downloads every file again into a new cache.
- **Activate**: deletes the caches of the same scope whose install started
  before its own, and takes control of the open page. At its start, each
  install writes when it started (time plus a random tie-breaker) into one
  registry cache, `naval-i-misia:installs`, also over an existing record:
  the record is the last install start of that script, so a rollback that
  installs an earlier script again counts as newer than a version installed
  in between. A cache of
  a worker that started installing later (still downloading, or installed
  and waiting) is therefore kept, so a newer version waiting behind the one
  that activates still has its files. A cache without a record (made before
  the registry existed, or whose record was cleared with part of the
  storage) is never deleted automatically, because its age is unknown. When
  a refill stores a file and the cache has no record (Cache Storage was
  cleared and the active worker rebuilds its cache), the worker writes one:
  its own install start if it still knows it, else the oldest possible
  record (time 0): only the active worker refills, and it is older than any
  version installing behind it, so every later version deletes the rebuilt
  cache. If that write fails, the request is answered anyway.
- **Page** (app shell): a navigation to one of the deploy's entry URLs, the
  scope root or its `index.html` (any query string), is answered with the
  precached `index.html`, without asking the network. The cached page always
  belongs to the same verified build as the cached files, so a host that
  already serves a newer `index.html` whose bundles are not uploaded yet, or
  a host that stalls, cannot break the start. Only if the page has gone
  missing from the cache (evicted) is it fetched from the network, and stored
  again if it matches the hash (see below).
- **Other navigations** are not handled at all: they go to the network
  exactly as without a worker. A root deploy's scope covers the whole origin,
  but its worker never answers another deploy's path (`/other/`), a redirect
  (`/other` to `/other/`) or a missing page with the game, online or offline.
- **Every other file** (`assets/`, manifest, `audio/`): from this version's
  precache, else (not listed, or evicted) the network.
- **Refill**: when a listed file is missing from the cache (evicted, or Cache
  Storage was cleared while the registration stayed), the network answer is
  stored again if its contents match this build's hash, so one online visit
  restores offline play. An answer with other contents, such as the same file
  of a newer deploy, is served, because it is what the host has and the
  browser would get it without a worker too, but never stored, so this
  version's cache never mixes in files of another version. Range requests are
  not refilled, since a part cannot be checked against the hash.
- **Storage errors** never break a request the network can answer: a cache
  that cannot be opened or read counts as a miss, an unreadable cached body
  falls back to the network, and a refill write that fails (for example over
  quota) is ignored; the network answer is served either way
  (`src/pwa/serve.ts`). A file outside the build's list
  has no hash to check it against: during a rollout it may be the host's HTML
  fallback for a bundle not uploaded yet, so it is never cached.
- **Range requests** for cached files (Safari asks for MP3s in ranges) are
  answered from the cache with `206 Partial Content`. The answer carries the
  decoded bytes, so `Content-Encoding`, `Content-Digest` and the original
  `Content-Length` are dropped, and so is the `ETag` of a response that had a
  `Content-Encoding` (it names the encoded bytes). A Range request that
  carries `If-Range` always gets the full file (`200`): that is always a
  correct answer, a resumed download never joins bytes of two versions, and
  audio elements do not send `If-Range` on their first requests.

Cache Storage is shared by the whole origin. The registration scope in the
cache name keeps deploys on one origin (say `/` and `/other/`) apart: each
worker only ever deletes caches of its own scope that started installing
before it.

Because every file is hashed, a host must serve the built files byte for byte
(compression in transit is fine). A host that rewrites files, for example by
injecting a script into `index.html`, makes every install fail; the game then
still runs, only not offline.

The cache only ever holds this version's precached files, each a complete
(`200`), same-origin, unredirected response whose contents match the build's
hash, so an error page, a fallback page or a partial response never ends up in
it. Requests to other hosts, other methods and `sw.js` itself are not handled.

## Where to deploy

Deploy the game on an origin of its own (`https://game.example/`) or under a
path of its own (`https://example.org/naval/`) that nothing else uses. Every
page under the worker's scope is a client of the worker, even a page the
worker does not answer. On a shared origin root, another open page of that
origin (say `/privacy.html`) therefore keeps a new version waiting until that
page is closed too, exactly like an open game tab would.

## Updates

1. On every start the page registers the worker and asks the browser to check
   for a new `sw.js` (`registration.update()`; the browser also checks on
   navigations). `sw.js` is fetched past the HTTP cache
   (`updateViaCache: 'none'`), and the build changes its bytes whenever any
   file changes, because the precache list with its hashes is inside it.
2. A new `sw.js` installs in the background: it fetches and hash-checks the
   complete new build into a new cache. If any file is missing or different
   (a rollout still in progress), the install fails, nothing changes, and
   the next start tries again.
3. The new worker then waits. It does not skip waiting, so a running game
   never loses the files it was built with and nothing is shown on screen.
4. Once no page under the scope is open (no game page and, on a shared
   origin root, no other page of that origin), the waiting worker activates,
   deletes the caches of versions that started installing before it, and
   serves the new page. Chromium activates it
   when the last tab closes, and also when a navigation finds a waiting
   worker and no open page, which covers an installed app started cold
   after the browser was closed.

So a new build becomes active **on the first start after the start that
downloaded it**: when the build is deployed while the game is closed, start 1
afterwards still runs the old build and installs the new one, and start 2 runs
the new build. If the old version is still open in another tab or window,
or, on a shared origin root, any other page of that origin, the switch waits
until all of them are closed. Chromium activates the waiting
worker a moment after the last tab is gone; a tab reopened within that moment
still becomes a page of the old version, and the switch moves to the start
after it. Offline, nothing changes until a start that is online.

## Audio

If the build contains an `audio/` folder (MP3s and `audio/index.json`), it is
precached like everything else. It must come from the public folder
(`public/audio/`) or be emitted into the bundle by a plugin
(`this.emitFile`); files copied into the output directory some other way are
not in the list, because the list is built from what the build wrote, not
from a scan of the output directory.

## Checks

- Unit tests: `src/pwa/*.test.ts`. `e2e/precache-build.test.ts` (Vitest)
  runs a real build into an output directory that already holds another
  deploy (`other/`) and a public folder with a minimal sound export in
  `audio/` (the shape the build's sound check accepts, see
  docs/sound/sound-guide.md), and checks that the precache list has the page,
  bundles, icons, manifest, the audio and other public files (also
  `sounds/meow#2.mp3`) but nothing of `other/`. Two smaller builds check that
  a symlinked public file is listed (skipped where the system refuses to
  create symlinks, e.g. Windows without that right) and that the list lands
  in the `sw.js` that was written when `build.rolldownOptions.output.dir`
  differs from `build.outDir`.
- End-to-end (`e2e/pwa.spec.ts`, against the production build, Chromium): the
  manifest is linked and parses, its icons load at their stated sizes,
  Chromium reports no installability errors and parses the app id as the
  deploy root, and after the first visit a reload with the network offline
  still shows the room with both cats. The e2e web server also builds the
  game with `--base /other/` into `.e2e-dist/other/` (the e2e builds are
  staged in `.e2e-dist/`, never in `dist/`), so one origin serves two
  deploys: the sub-path deploy's parsed app id is `…/other/`, and after
  visiting `/` and then `/other/` both caches exist and both deploys start
  offline. Further tests:
  - a worker fetch of the game script answered with an HTML page fails the
    install, nothing wrong is cached and no cache of the failed install is
    left;
  - a precached file that redirects to another origin fails the install, and
    the worker never fetches from that origin;
  - on a host that redirects `index.html` to `/`, the worker installs and
    the game starts offline;
  - after Cache Storage is cleared, one online visit refills it and the next
    start works offline; a newer deploy's page found during a refill is
    shown but not stored;
  - an install whose cache already exists (the test keeps the cache name
    on purpose, which a real build never does) fails without touching that
    cache, and the game still starts offline;
  - with the root worker in control and the network offline, `/other/`,
    `/other/index.html`, a missing page and `/assets/` fail to load instead
    of showing the game; online, a `503` on a non-entry path and a redirect
    from `/other` to `/other/` reach the browser unchanged;
  - a host whose page never answers does not delay the start, and the
    worker does not even ask it;
  - pages and game script removed from the cache are fetched from the
    network;
  - a file under `assets/` that is not in the precache and is answered with
    HTML is fetched from the network each time and never stored.

  The tests that change what the host serves run against their own small
  static host of `.e2e-dist/` on a free localhost port (`e2e/host.ts`), because
  Playwright's request routing does not see the browser's fetch of `sw.js`.
  The next build is derived from the current one (a marker in `index.html`
  and the matching precache list in `sw.js`), without a second build:
  - partial rollout: the host serves the next `index.html` and `sw.js` but
    not the next game script; reloading and reopening still show the cached
    game, the host never sees a page request, and the next worker's install
    fails;
  - update after closing the page: with the next build on the host, start 1
    shows the old build and installs the new one (waiting); the tab is
    closed, the test waits until the waiting worker has activated, and
    start 2 in a new tab shows the new build;
  - update after a cold start: the same with a persistent browser profile that
    is closed and launched again for each start.

- Not automated: the install prompt on a real Android device and "Add to Home
  Screen" on iOS.

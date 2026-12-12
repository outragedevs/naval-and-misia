# Installable app and offline play

The production build is a progressive web app (PWA): it can be installed on a
phone or tablet home screen and starts offline after the first visit. Nothing
is shown on screen about it (design principle 5), and it talks to no other
host (design principle 10).

## Pieces

| Piece                                                   | Where                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| Web app manifest (name, colours, icons)                 | `src/pwa/manifest.ts`                                              |
| Service worker                                          | `src/pwa/sw.ts`                                                    |
| Precache list, cache names, hash check, Range answers   | `src/pwa/precache.ts`, `src/pwa/range.ts`                          |
| Request routing (which strategy per request)            | `src/pwa/route.ts`                                                 |
| Answering requests (cache, network, refill)             | `src/pwa/serve.ts`                                                 |
| Version check, registration and hand-over (builds only) | `src/pwa/register.ts`, `src/pwa/handover.ts`, `src/pwa/release.ts` |
| Build glue                                              | `pwaPlugin` in `vite.config.ts`                                    |
| Icons, favicon, iOS meta tags                           | `index.html`, `art/icon/export/`                                   |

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
   as the file it points to), without worker scripts, `version.json`, source maps and dotfiles, hashes each file
   (SHA-256) and injects the list of paths with their hashes and a version (a
   hash over all paths, their contents and the worker code itself as
   emitted, before the injection) into `sw.js`. The version names the cache,
   so no two different worker scripts ever share a cache; the same inputs
   always give the same version. The output directory is
   never scanned: files that already lie there, for example another deploy in
   `other/`, never enter the list;
4. writes that same verified worker script under `sw-<version>.js`, then
   writes `version.json` with that version. Each output goes next to
   `index.html`. The two worker URLs support the same registration scope.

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

`sw.js` must be a classic script with no imports. The build checks this before
writing the two worker files. The page and worker have separate modules so
Vite keeps the entire worker in that script.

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
  cache. The version in a versioned worker's URL must match its precache
  manifest. Scripts (`.js`, `.mjs`) must also arrive with a JavaScript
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
  version, so its install downloads every file again into a new cache. A
  successful install always ends in `skipWaiting()`, so the new worker
  normally takes over at once; when the browser loses that call, the worker
  calls it again by itself and the page asks it too (step 3 of Updates).
  Bookkeeping (the records below) never fails an install: if a record
  cannot be read or written, the install goes on without it.
- **Install order**: at its start, each install writes when it started
  (time plus a random tie-breaker) into one registry cache,
  `naval-i-misia:installs`, also over an existing record: the record is the
  last install start of that script, so a rollback that installs an earlier
  script again counts as newer than a version installed in between. A cache
  of a worker that started installing later (still downloading) is never
  deleted by an earlier one, so a newer version installing behind the one in
  charge keeps its files. A cache without a record (made before the registry
  existed, or whose record was cleared with part of the storage) is never
  deleted automatically, because its age is unknown. When a refill stores a
  file and the cache has no record (Cache Storage was cleared and the active
  worker rebuilds its cache), the worker writes one: its own install start
  if it still knows it, else the oldest possible record (time 0). If that
  write fails, the request is answered anyway.
- **Page records**: when the worker answers a navigation to the game (from
  its cache, or from the network if the page is gone from the cache), it
  first records, in a second registry cache (`naval-i-misia:clients`, keyed
  by scope and the id of the page being created), that this page belongs to
  its build, and only then answers. A page from the network is recorded only
  if its contents match this build's hash: the host may already serve the
  next build's page, which then gets no record. So every later request of a
  recorded page finds the record, whenever a newer worker takes over. If the
  record cannot be written, the page is answered anyway. A record of another
  scope counts as none (the root deploy's worker passes `/other/` pages to
  the network).
- **Pages without a record** (loaded without a worker, as on a first visit;
  opened in Safari 15, which has no `FetchEvent.resultingClientId`; or whose
  record could not be written) say themselves which build they run: at start
  and whenever its worker changes, the page sends its worker the URL of the
  game script it runs (`import.meta.url`) with the build question (see
  Updates). That script's name carries a hash of its content, which names
  every file the game loads. If the page is the game and has no record, the
  worker records it as a page of the version cache of its scope that has that
  script: its own if it has it (builds that differ only elsewhere share the
  script and so every file the page needs), else the only one; of several
  older ones, or none, it records nothing. An existing record is never
  changed. Then it cleans up, as the page may have held that up.
- **Which build answers a request**: a request of a page whose record names
  this build is answered from this version's cache (refilled from the
  network as below). For every other page the worker looks in several caches
  in turn (with `caches.match`, which never recreates a deleted cache): the
  cache its record names, then every other cache of the scope in the order
  they were created, this version's last, then the network. Every file a page
  asks for by itself has a name that stands for one content (a content hash:
  the game's bundles, images, sounds and the sound index), so it does not
  matter which cache has it. Only `index.html` and the manifest have names
  without a hash; a running game asks for neither, and the manifest names
  hashed icons only. A cache or record that cannot be read is tried once
  more. A record that was found is kept in memory; a missing record or a
  failed read is not, the next request reads again.
- **Activate**: takes control of uncontrolled pages (`clients.claim()`; they
  then say which build they run, see above), then deletes old caches (below).
  No failure here fails the activation.
- **Cleanup**: at activation, at each navigation to the game and after each
  build question, the worker
  deletes the caches (with their install records) of versions that started
  installing before its own, except the latest of them (one older generation
  is always kept), every cache an open page's record names, the caches of
  later installs and unrecorded caches. It deletes nothing while an open game
  page of the scope has no readable record, or when any of this bookkeeping
  cannot be read. The records of closed pages are removed once they are older
  than a day (a page is recorded a moment before it counts as open, and some
  browsers hide a page in their back/forward cache).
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
  not refilled, since a part cannot be checked against the hash. A refill asks
  as the page does, so the browser's HTTP cache may answer, offline too. Only
  if that answer is not 2xx, or complete but not this build's file (a copy the
  browser kept of an error page or of a 404, say), does it ask once more past
  the HTTP cache, within a few seconds (`REFILL_RETRY_TIMEOUT` in
  src/pwa/serve.ts: the request, reading its body and checking it). That
  second answer is served only if it is this build's file, and stored without
  holding up the answer, the fetch event kept alive until the write is done
  (`waitUntil`); otherwise (an HTTP error, other contents, a network error, no
  answer in time) the first one is, and neither is stored. A request that
  skips the HTTP cache is never the first: one that fails can drop the
  browser's good copy. No second request follows a network error, a
  navigation, a file outside the build's list, or a request whose sender chose
  a cache mode other than `default` (`reload`, `no-store`, `no-cache`,
  `force-cache`, `only-if-cached`); a good answer to such a request is still
  stored.
  The game loads the evening light only once the sun dims (scene 5), so as
  soon as the room starts it asks for that picture once in the background (and
  once more past the HTTP cache if the answer is not 2xx, never after a
  network error), without decoding it: an online visit that ends at once still
  refills it, and a later offline session reaches dusk with it. A good answer
  is also kept in page memory, and the picture's load decodes from it first,
  so a session that loses the network before dusk has it even where neither a
  worker nor the HTTP cache keeps it (an answer marked `no-store`). Without
  that text, the load follows the same order as a refill (as the page asks,
  then past the HTTP cache only if the answer is no SVG picture, with an `svg`
  root in the SVG namespace, or not 2xx), so a copy the browser kept still
  serves a session that has lost the network, or whose host no longer has the
  picture.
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
it. Requests to other hosts, other methods, `sw.js` and the release marker
are passed through to the network.

## Where to deploy

Deploy the game on an origin of its own (`https://game.example/`) or under a
path of its own (`https://example.org/naval/`) that nothing else uses. Every
page under the worker's scope is a client of the worker, even a page the
worker does not answer. On a shared origin root, another open page of that
origin (say `/privacy.html`) is controlled by the worker too: it never holds
up the cleanup (only game pages need a record), and its requests inside the
scope go through the worker (its own files are not in the precache, so they
come from the network).

Publish `version.json` with the rest of each build. When deploying files
individually, publish it after the assets, entry page and worker scripts.
Serve it with `Cache-Control: no-store` where the host permits this. The page
also adds a fresh query value to every check so a CDN which keys its cache
by query serves the current marker. Keep `sw.js` fresh during migration for
visitors with a pre-versioning install. Those visitors need the legacy
worker URL to receive the first version-aware build.

To roll back, republish a complete earlier versioned release and publish its
`version.json` last. To restore game content from before versioning, build
that content with the current version-aware page and worker. If the marker
disappears during a deployment, installed games keep their verified release.
The files at `index.html` and `sw.js` can still agree with each other while a
CDN serves old content, so they cannot signal a rollback by themselves.

## Updates

Every deployed version takes over by itself, without closing a tab or the app:
once a new build is completely downloaded and checked, its worker takes over
at once, whatever is open and whatever records exist. A running game is kept
safe by keeping and finding its files, never by making the new build wait.

1. On every online start or reload, the page fetches its own scope's
   `version.json` with `cache: 'no-store'` and a fresh query value. It also
   checks in the background when the page becomes visible again. An
   unchanged version uses the existing registration and cache. When the
   marker names a new release, the page registers `sw-<version>.js` for the
   same scope with `updateViaCache: 'none'`. A distinct worker path reaches
   the new release even if the CDN still serves an older copy of `sw.js`.
   The page requests worker updates only when it reads a valid marker.
   A first visit can play online while it waits for a future check to find
   a marker. Browsers can still check existing fixed-URL installations
   independently, so the migration requires a current `sw.js`.
2. The new worker fetches and hash-checks the complete build into a new
   cache. Before taking over it asks for a fresh marker, including when
   the browser fetched it from the legacy URL. If a file is missing or
   different, or the host no longer advertises this build, the previous
   worker stays active and the next start checks again.
   During a returning visit the game waits for a successful hand-over before
   enabling taps or starting the story. It starts from the verified cache
   if the marker is unavailable (3-second request limit), the install
   fails, or the startup check exceeds 20 seconds. An offline start and an
   initial visit without this deploy's worker can begin immediately. When
   the game has to wait longer than 300 ms, it shows the app icon until
   gameplay starts.
3. Once the new build is completely stored, the new worker calls
   `skipWaiting()` and normally activates at once. Chromium sometimes loses
   that call under load: the worker then stays installed and waiting until
   every page of the older build has closed, so an untouched page would not
   get the new build in this visit. So the install calls `skipWaiting()` a
   second time after a short pause, still within the install event
   (`SKIP_WAITING_INSTALL_PAUSE`, 300 ms), which does not depend on the
   worker staying alive afterwards. As an extra, a worker that still waits
   calls `skipWaiting()` again by itself, 1, 3 and 10 seconds after its install
   (`SKIP_WAITING_RETRIES`, plain timers that do not hold the install open),
   and stops once it has activated; this also covers a page of an older build
   that does not send the message below. And the page posts
   `{ type: 'SKIP_WAITING' }` to a waiting worker of its registration, at
   its start and when a new worker's install finishes, and once more after
   3 seconds (`SKIP_WAITING_RETRY`) if it still waits. The worker accepts
   that message only from a page of its own origin and then calls
   `skipWaiting()`; it ignores every other sender. From then on every
   navigation opens the new build. Open pages keep getting the files of
   their own build (see "Which build answers a request"), so nothing running
   breaks.
4. A page in which play has not begun (no `pointerdown`, `touchstart` or
   `mousedown` since it loaded, and the cats still sleep: the story can also
   start by itself, after its hints) reloads once on its own when
   its controller changes from this deploy's own worker to a newer one, and
   opens in the new build. When another deploy's worker covers the page
   (the root deploy's worker for a page under `/other/`), this deploy's
   worker can claim it without reloading it.
   An update can also finish between the fetch of the page's HTML and the
   start of its script (another tab or the browser ran it); then no
   `controllerchange` reaches the page. So at its start, and when its
   worker changes, the page asks its worker a question
   (`naval-i-misia:build?`, answered on a `MessageChannel`); the answer says whether the page's record
   names an older build, and if so it reloads the same way (once, only if
   untouched). Without an answer within 2 seconds the page proceeds without
   one. Taps during the startup check or hand-over cannot start play in the
   cached build. A page already in play keeps its current build when a
   background check activates an update. The new worker serves the new build
   on the next reload or start.
5. No loop: the page marks its automatic reload in `sessionStorage` (one key,
   `naval-i-misia:auto-reload`, removed by the next load), and a page loaded
   by an automatic reload never reloads on its own again. So there is at
   most one automatic reload per load the user started, even on a host that
   reports a different version on every check. Where `sessionStorage`
   cannot be used, the page never reloads on its own; it takes the new build
   at its next start.

The entry page still comes from the cache. An unchanged release needs only
the small marker request and a local reply from the worker before play.
A new release takes one verified download and one automatic navigation.

Why this is safe although earlier versions avoided `skipWaiting()` on
purpose: a new worker that activates under a running game used to mean
that the game's later requests (say, sounds loaded on demand) were answered
from the new build's cache, or failed because the old cache was deleted.
Now a page gets the files of the build its record names (written when the
page was served, so nothing depends on the worker's memory or on the moment
of the take-over), a page without a record finds its hashed files in the
other caches, and the previous build's cache, every cache an open page uses
and, while any open page is unknown, every cache stays. What it costs: the
previous build's cache stays on the device until the next build takes over.

The first release with version checking still supplies the legacy `sw.js`.
Its build answer identifies that release when installed at the legacy URL.
A matching marker moves the registration to the versioned URL in the
background. The game keeps the same verified cache and does not reload.

Known limits of this design:

- The manifest, which the browser may read again while the game runs, can
  come from another build's cache for a page whose build the worker does not
  know. Nothing else is read under a name without a hash.
- A page of a version from before the build question, loaded without this
  worker, stays without a record until it is reloaded.
- A page without a record stays so while two older builds that share its
  script are kept; it still finds its files, see the next point.
- While an open game page has no readable record, nothing is deleted; with
  many deploys in that time the caches add up. Caches without an install
  record are never deleted.
- A page in the back/forward cache may be hidden from the worker. Its record
  is kept for a day, but its cache only as the previous generation.
- A page in play keeps its build until its next reload or start, also when an
  installed app is resumed from the background mid-play.
- If an update exceeds the startup budget, play can start with the cached
  build while the install finishes. A later reload uses the new build once
  it activates. Where `sessionStorage` cannot be used, automatic reloads are
  disabled.
- If the browser evicts an old cache, its open page falls back to the network,
  where the old files may be gone.
- Two overlapping updates: a cleanup can delete the cache that a rollback is
  installing into at the same moment.

## Audio

If the build has exported sound, its `audio/` folder (the MP3s and the sound
index) is precached like everything else. The build ships the index under a
name with a hash of its content, `audio/index-<hash>.json`, and compiles that
name into the game, so a page can never be given the index of another build.
Name and file come from one read per build (also per rebuild of
`vite build --watch`), made after the sound guard's check for links.
`audio/index.json` is not shipped (the export writes it to `public/audio/`, and
the dev server serves it there): a page of a version that still used that name
read it at its start and finds it in its own build's cache. Such a page
misses it only if it has no cached copy (a first visit that is loading at the
very moment of that deploy, or an evicted cache); it then stays silent until
it is reloaded.

Other audio must come from the public folder (`public/`) or be emitted into
the bundle by a plugin (`this.emitFile`); files copied into the output
directory some other way are not in the list, because the list is built from
what the build wrote, not from a scan of the output directory.

## Checks

- Unit tests: `src/pwa/*.test.ts`. `e2e/precache-build.test.ts` (Vitest)
  runs a real build into an output directory that already holds another
  deploy (`other/`) and a public folder with a minimal sound export in
  `audio/` (the shape the build's sound check accepts, see
  docs/sound/sound-guide.md), and checks that the precache list has the page,
  bundles, icons, manifest, the audio and other public files (also
  `sounds/meow#2.mp3`) but nothing of `other/`. It verifies both worker
  URLs have the same script and the marker names their build. Two smaller builds check that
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
  visiting `/` and then `/other/` both caches exist, the `/other/` page did not
  reload when its own worker took over from the root one, and both deploys start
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
    game, the host never sees a page request, the next worker's install
    fails, the old worker stays in charge and no page reloads;
  - a returning visitor online: with the next build on the host, the next
    visit shows the new build after exactly one automatic reload, with no
    tap, reload or closed tab; afterwards the new and the previous build's
    caches are left, and after a further deploy the oldest one goes;
  - the same in one cold start of a persistent browser profile (an installed
    app started from the home screen);
  - a reload of an open game in play lands in the new build;
  - a touch-screen reload reaches the new build even when the host still
    serves old bytes at `sw.js`, including for a deploy in `/other/`. A
    touch during the install cannot start stale play, checking the same
    marker again does not download the build again, and the newly cached
    build starts offline;
  - a missing marker leaves the installed version in charge even when the
    unversioned page and worker serve older matching bytes. Publishing the
    earlier release's marker lets the next reload roll back to that release;
  - a rollback published while an install finishes leaves the restored
    version in charge, even if the displaced install verified all its files;
  - a game in play (tapped once) is not reloaded when the next build
    activates, and its fetch of `index.html` still gets its own build's page
    (the only file in which the two builds differ), while a page opened in
    another tab gets the new build at once; asked the build question, the
    worker tells the old page that it is served from the older build's cache
    and the new page that it is not (what a page checks at its start); after
    the worker is stopped and starts again (nothing kept in its memory) the
    old page still gets its own build; its reload lands in the new build
    directly, and the previous build's cache stays;
  - offline (page and host unreachable), the cached build starts although a
    new one is deployed, and nothing reloads;
  - if the host never answers the installing worker's fetch of the page,
    the cached build starts after the startup budget;
  - a host that reports a new release on successive checks causes exactly
    one automatic reload. The reloaded page sees another worker activate
    and stays;
  - a game whose story started by itself, without any input, is not reloaded
    when the next build activates;
  - a game in play keeps its build, also offline, when an install that never
    activated (its cache and a newer install record, made by the test) lies
    between its build and the next one;
  - a page under `/other/` that the root deploy's updated worker took over
    (while `/other/` could not install yet) and that `/other/`'s own worker
    took over afterwards keeps its `/other/` build when `/other/` updates. The
    test host serves the `/other/` deploy too, so its builds can be swapped;
  - over a worker from before page records, and over the current worker with
    all records cleared, with a game in play open: a new build takes over at
    once, the game is not reloaded and still gets a sound and an asset of its
    own build that it has not loaded yet and the host no longer has, and its
    own version of a file both builds have, online and offline, also after a second
    update; a page opened in between gets the new build, and a reload of the
    same tab shows the newest one with its own files.

  Unit tests (`src/pwa/handover.test.ts`, `src/pwa/register.test.ts`,
  `src/pwa/precache.test.ts`,
  `src/pwa/serve.test.ts`) cover the reload decision and its guard, that a
  page is recorded before it is answered, which build a record names, that a
  failed read is tried once more and never kept, how caches are searched in
  turn and which caches stay. `src/pwa/sw.test.ts` runs the real
  worker against a fake Cache Storage that can fail: take-over without any
  records, with failing record writes and reads (nothing is deleted), a page
  opened between the next build's install and its activation, a restarted
  worker, a short read failure, and pages that say themselves which build they
  run, with and without `resultingClientId`. Not reproduced in the e2e tests: a failing
  storage read or write, and an update that finishes between a page's HTML
  and its script (holding back a page's script at the test host did not work
  reliably). The worker's answer that the page relies on at its start is
  checked end to end.

- Not automated: the install prompt on a real Android device, "Add to Home
  Screen" on iOS, and the hand-over in Safari (iOS, iPadOS, macOS) and on a
  real Android device; the e2e tests run in Chromium only.

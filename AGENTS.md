# Rules for coding agents

These rules apply to every coding agent working in this repository. `CLAUDE.md`
is a symlink to this file.

## GitHub account

All work is published as **`outragedevs`**. Before every commit and every push,
verify all three:

```sh
gh api user --jq .login        # must print: outragedevs
ssh -T git@github.com          # must greet: Hi outragedevs!
git config user.name           # must print: outragedevs
git config user.email          # must print: 243349561+outragedevs@users.noreply.github.com
```

The git identity is set repo-locally (`git config --local`), never globally. If
any check fails, stop and fix it before committing.

## Branches and pull requests

- Never commit to `main` directly.
- Branch with a prefix: `feat/`, `fix/`, `docs/` or `chore/`, followed by a
  short English name.
- Review comes before commit and push: review the uncommitted change on the
  branch, fix the findings and repeat until a review round is clean. Only then
  commit, push and open the pull request.
- Merge only after the pull request's CI run is green.

## Commits

- English, imperative subject of at most 60 characters.
- Optional body of one sentence.
- End every commit message with exactly these two trailers:

  ```
  Co-Authored-By: Claude <noreply@anthropic.com>
  Co-Authored-By: Codex <noreply@openai.com>
  ```

## Secrets and personal data

- Never commit secrets. `.env` and `voice-samples/` stay untracked; do not
  read, print or move them.
- No personal data in the repository: no real names, e-mail addresses or other
  identifying details beyond the account identity above.

## Code and dependencies

- Code comments and documentation are in English.
- No PHP anywhere.
- Use the latest stable dependency versions, pinned exactly (no `^` or `~`).
  If a peer dependency forces an older version, note why in the pull request.
- Toolchain: TypeScript 7 (`tsc --noEmit`) for type checking, oxlint
  (`.oxlintrc.json`, type-aware) for linting, Prettier for formatting. Do not
  add ESLint.
- Before pushing, run `npm run lint`, `npm run format:check`,
  `npm run typecheck`, `npm test`, `npm run build` and `npm run test:e2e`.
- Phaser 4 differs from Phaser 3. Check the installed type definitions and the
  bundled guides in `node_modules/phaser` rather than relying on memory.

## Game design

Every change must follow the [design principles](docs/design-principles.md):
no failure, no timers or scores, no on-screen text, tap-only input and no data
collection.

# Install OpenSpec into oel-base-api and oel-ui via the store

**Date:** 2026-08-11
**Status:** Applied
**Artifact:** `@fission-ai/openspec@1.8.0`
**Consumers:** `oel-base-api`, `oel-ui`

## Summary

Created the OEL artifact store and used it to install OpenSpec — an AI-native
spec-driven development system — into both `oel-base-api` and `oel-ui`.

Before this change `oel-openspec-store/` was an empty directory and neither
consumer project had any OpenSpec, `.claude/`, or `.agents/` configuration.

## What was built

The store (`oel-openspec-store/`) is a small distribution layer, not a copy of
OpenSpec. It vendors the upstream CLI at a pinned version and installs it into
consumer projects.

| File | Role |
| --- | --- |
| `package.json` | Vendors `@fission-ai/openspec` at exact version `1.8.0` |
| `registry/artifacts.json` | Declares the artifact, its install command, and its consumers |
| `bin/oel-store.js` | `list` / `install` / `status` CLI |
| `README.md` | Store usage and upgrade procedure |

### Guarantees the store adds

- **Single version pin.** The version lives in the registry, not in each repo.
- **Drift detection.** If the vendored version stops matching the registry pin,
  every install fails loudly rather than shipping an unexpected version.
- **Engine check.** Refuses to install if Node is older than the artifact requires.
- **Receipts.** Each consumer gets a `.oel-store.json` recording artifact, version,
  timestamp, and the exact command used.
- **Dry run.** `--dry-run` prints the resolved command without touching the target.

## What was installed into each consumer

Both projects received an identical 20-file layout (plus the receipt):

```
openspec/config.yaml                    # 1 file  — schema: spec-driven
.claude/commands/opsx/*.md              # 6 files — /opsx:propose, apply, archive,
                                        #           explore, sync, update
.claude/skills/openspec-*/SKILL.md      # 6 files
.agents/skills/openspec-*/SKILL.md      # 7 files (incl. .openspec-target)
.oel-store.json                         # install receipt
```

Install command used (via the store, per consumer):

```
openspec init <target> --tools claude,agents --force --no-animation
```

`--tools claude,agents` was chosen so the commands work both in Claude Code
(`/opsx:propose`) and via the tool-agnostic `.agents/` skills. The CLI reported
`Commands skipped for: agents (no adapter)` — expected; the shared `.agents` skills
were still written, only the slash-command adapter is Claude-specific.

`CI=true` is set during install to suppress the CLI's animation and shell-completion
hint. It does not change what is written.

## Verification

- `openspec init` exercised in a throwaway directory first; file list matched what
  later landed in both consumers.
- `node bin/oel-store.js status` reports `openspec@1.8.0` for both consumers.
- Both installs exited 0.
- Error paths checked: nonexistent target and unvendored package both fail cleanly.

## Open item: `.gitignore` inconsistency

The two repos will not behave the same way, and this needs a decision.

- **`oel-base-api/.gitignore`** ignores `.agents/` and `.claude/` (lines 5–6).
  The 19 generated command/skill files are **not committable**. Every developer
  must run the store install locally to get the slash commands.
- **`oel-ui`** does not ignore them. The same files **will be committed** and shared.

So today the API is opt-in-per-developer and the UI is shared-by-default. Pick one:

1. **Commit them in both** — remove `.agents/` and `.claude/` from the API's
   `.gitignore`. Developers get the commands on clone; upgrades arrive as reviewable
   diffs. Note this also un-ignores any unrelated local `.claude` settings.
2. **Ignore them in both** — add the same two lines to the UI's `.gitignore`.
   Keeps generated files out of history; every developer runs the store install.

This change did **not** modify either `.gitignore`.

Note that `openspec/` and `.oel-store.json` are untracked-but-not-ignored in both
repos, so those two will be committed either way.

## Reproducing

```bash
cd oel-openspec-store
npm install
node bin/oel-store.js install openspec --consumer oel-base-api
node bin/oel-store.js install openspec --consumer oel-ui
```

## Notes

- npm 11 blocked the upstream package's `postinstall` script. It was reviewed: it
  only prints a shell-completions hint and is not needed. No action required.
- The install is idempotent and overwrites generated files, so re-running it is the
  supported upgrade path. Do not hand-edit files under `.claude/`, `.agents/`, or
  `openspec/config.yaml` — an upgrade will overwrite them.

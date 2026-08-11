# @oel/openspec-store

Artifact store for OEL developer tooling.

The store owns the **version pin** for shared tooling and installs it into consumer
projects. Consumer projects do not install this tooling from npm themselves — they
receive it from here, and each install leaves a receipt recording exactly what was
applied.

## Why a store

Running `npx openspec init` in each repo independently means every repo silently
drifts to whatever version npm resolved that day, with nothing recording what was
installed. The store fixes the version in one place ([registry/artifacts.json](registry/artifacts.json)),
refuses to run if the vendored version has drifted from the pin, and writes a
`.oel-store.json` receipt into every consumer.

## Usage

List what the store distributes and who consumes it:

```bash
node bin/oel-store.js list
```

Install an artifact into a registered consumer:

```bash
node bin/oel-store.js install openspec --consumer oel-ui
```

Install into an arbitrary path, or preview without touching the target:

```bash
node bin/oel-store.js install openspec --target ../some-project --dry-run
```

Show what each consumer currently has, and flag any that lag the store's pin:

```bash
node bin/oel-store.js status
```

## Layout

| Path | Purpose |
| --- | --- |
| `registry/artifacts.json` | Version pins, install commands, consumer list |
| `bin/oel-store.js` | The store CLI |
| `node_modules/` | Vendored artifacts (not committed) |
| `docs/changes/` | Change records |

## Adding an artifact

1. Add the dependency to `package.json` with an **exact** version (no `^` or `~`).
2. Add a matching entry to `registry/artifacts.json`.
3. Run `npm install`.
4. Verify with `--dry-run` before installing into a real consumer.

The pin in `package.json` and the pin in the registry must agree. If they diverge,
every install fails with a `version drift` error until reconciled — that guard is
the point of the store.

## Upgrading an artifact

Bump both pins, `npm install`, then re-run `install` for each consumer. The install
is idempotent (it runs with `--force`, overwriting generated files), so re-running
it is the supported upgrade path. Because it overwrites, **local edits to generated
files are lost on upgrade** — treat everything under the `produces` list in the
registry as store-managed, not hand-editable.

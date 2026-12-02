# Changelog

All notable changes to this project are documented here. The format follows
Keep a Changelog.

## [2.0.1] - 2026-12-02

### Performance

- **server:** cache the materialized state per project and revision ([d0d0071](https://github.com/codefensory/climier/commit/d0d0071))

Every read materialized all nodes, edges, and log rows for the project, and a UI
poll or a batch of agent reads repeated that full read even when nothing changed.
The server now keeps one state per project, revalidated against the SQLite
revision (a single-row read) before every use: a mutation bumps the revision and
the stale entry is replaced, so no read is served stale. Routes that never project
the audit log (`status`, `context`, `show`, `search`, `initiatives`, the project
catalog) load the state without it, which is roughly 45% of the materialized
state on the reference project.

The UI snapshot cache was a single shared variable, so two projects evicted each
other and every revision re-serialized and re-brotli'd the whole snapshot. It is
now one entry per project, capped.

Measured on a copy of the reference project (826 nodes, 6.5k log entries):
`/read/status` 19.2 ms → 1.5 ms, `/ui/snapshot` 44.2 ms → 20.7 ms, 24 concurrent
agent readers 54 rps → 863 rps, RSS with three projects 256 MB → 178 MB. On a
server with three projects and a 150 s soak: 1,880 requests with no errors, RSS
282–308 MB and a 570 MB peak (previously 2.86 GB resident with a 3.02 GB peak).

### Documentation

- **skill:** the climier skill describes the SQLite state store instead of `tasks.json` ([268327a](https://github.com/codefensory/climier/commit/268327a))

## [2.0.0] - 2026-10-27

### Features

- **core:** SQLite-only state and per-node point access (#17) ([a68e45d](https://github.com/codefensory/climier/commit/a68e45dccb1d36ca75cdd340e932b4fae65bedce)) **BREAKING**

SQLite is now the only runtime state store for
`~/.climier/projects/<id>/state.sqlite`. The project lock, the revision ledger,
and `fence_generation` are gone: every mutation runs in a `BEGIN IMMEDIATE`
transaction with `busy_timeout`, and the state change, the project revision, and
the audit-log entry commit together. A writer queued behind another waits up to
30 seconds for the lock instead of failing after five. Reads (`status`,
`context`, `log`, the UI catalog) use per-node point access instead of
materializing the whole snapshot.

The canonical state schema is still **1**: no state-schema change. What changed is
where it lives. A project coming from 1.3.x still has its canonical JSON at
`~/.climier/projects/<id>/tasks.json` and, until it is imported, commands fail
with `CLIMIER_SQLITE_MIGRATION_REQUIRED`:

```bash
climier state migrate --as <agent> --yes
```

The importer validates the JSON against the database before and after writing,
keeps a verified copy at `tasks.json.sqlite-backup`, and does **not** delete the
original JSON, so a 1.3.x binary can still read the project if you need to roll
back. `climier state export` emits the complete schema-1 state and
`climier state compact` remains a logged transactional mutation. The
`status --kind` filter accepts `resolvable|knowledge` (tasks and gates are both
`resolvable`); `--kind task` and `--kind gate` no longer match anything.

## [1.3.1] - 2026-10-17

### Bug Fixes

- **cli:** document every command flag and close non-choice gates ([f589677](https://github.com/codefensory/climier/commit/f589677a382a241cd1bcf4c8564b463ed80f41a0))

`climier --help` listed a subset of the flags each command accepts; it now
documents the full set. `climier resolve` also accepts the gates it used to
reject: a gate whose `resolution_mode` is not `choice` (`labor`, `approval`,
`external`) closes without `--choice`/`--rationale` and stores
`resolution: null`, while `choice` gates (the default, including gates written
without the field) still require both. The dead `resolve --note` flag is gone:
it was accepted and silently discarded, and now fails with `CLI_USAGE_ERROR`.

## [1.3.0] - 2026-10-16

### Features

- **ui:** keep the board view in the browser and hide completed initiatives (#13) ([b9093e9](https://github.com/codefensory/climier/commit/b9093e9f5b16e976a1b301c7875b5ecf682e05d7))

### Bug Fixes

- **architecture:** close the src-root gap in the boundary ratchet (#12) ([83a3b33](https://github.com/codefensory/climier/commit/83a3b335507d3ff21a41c6cc0db1bafc1b6de321))

## [1.2.1] - 2026-10-10

### Bug Fixes

- **server:** skip unsupported directory fsync on Windows ([59b5590](https://github.com/codefensory/climier/commit/59b55903afa2fc813e743bac210aade185afcd29))

`climier server run` aborted on Windows with `STORAGE_ERROR: EPERM: operation
not permitted, fsync`. The server auth store fsynced its state directory
through a helper that lacked the Windows guard the storage ledger already
applies; directory fsync is now skipped on Windows, so the server and the
standalone binary start there.

## [1.2.0] - 2026-10-10

### Features

- **ui:** embed UI assets in binary ([dfeaca7](https://github.com/codefensory/climier/commit/dfeaca7fe42b0930a3a8ebd67e845fa0f80ab9ae))
- **ui:** order ready before in progress in task status groups ([ef61b3f](https://github.com/codefensory/climier/commit/ef61b3f1e847b0a49f371f2511c14c8d42a5bf3f))

### Refactoring

- **storage:** retire v1 migration path ([4bb1f9e](https://github.com/codefensory/climier/commit/4bb1f9ee71dd7aa217927b721fefe0aa8ad3df9b))

The standalone binary now embeds the web UI bundle: `climier ui` and a
self-hosted server serve it without the source checkout or a separate UI build,
and `uiRoot` is optional for adopting a custom build. npm and source-link
installs keep serving the packaged or locally built `ui/dist`.

The one-time `migrate` command is retired. The on-disk state stays schema **1**,
so projects already on a canonical schema-1 state need no migration and keep
working unchanged. A project still on a pre-release or legacy state form can no
longer be imported by the CLI: preserve its files and restore a verified backup
or contact the maintainer, and remember `init --force` is a destructive reset
that never converts state.

## [1.1.0] - 2026-10-10

### Features

- **cli:** name projects with a display name and rename command ([a81c494](https://github.com/codefensory/climier/commit/a81c4945c39e22a6fd670df563fd48ff6b4b483a))

The project display name is now first-class. `climier rename "<name>"` and
`link --name "<name>"` label a project in the CLI, the server catalog, and the
web UI without changing its opaque `project_id`; the name lives in the
checkout's `.climier.json` and in `~/.climier/projects/<id>/project.json`, and a
project provisioned before names existed adopts one on first contact through
`POST /v1/projects/:id/rename` and the `x-climier-project-name` header. No
state migration is required: the canonical schema stays 1 and older binaries
ignore the extra field.

## [1.0.1] - 2026-10-09

### Bug Fixes

- **server:** stop emitting systemd hardening from server init ([279d8b7](https://github.com/codefensory/climier/commit/279d8b722faf98f22cade5f86d23527df2b4ab8d))
- **server:** install shutdown handlers before reporting health ([eb27f52](https://github.com/codefensory/climier/commit/eb27f52f549cd5661a96dbc2764d80a89800d1a3))
- **server:** adopt the operator password in an existing server env ([69aaab5](https://github.com/codefensory/climier/commit/69aaab5a1ab86f250dc17107e129d0d56e1df80c))

The generated systemd unit now only supervises the process: `NoNewPrivileges`,
`PrivateTmp`, `ProtectSystem`, `ProtectHome`, and `ReadWritePaths` are gone, so a
root under `/home` works and hardening belongs in an operator drop-in. Units
already installed are not modified; regenerate and reinstall the artifact only
to adopt the new contract. `server init` also adopts an existing operator-chosen
`CLIMIER_SERVER_PASSWORD` verbatim, and the server installs its shutdown
handlers before reporting health.

## [1.0.0] - 2026-09-28

This is the first clean Climier release. It is the first version intended for
production use; no earlier npm release established a compatibility contract.
The on-disk project state is schema **1**. The one-time cutover imported and
verified the existing project park before writers resumed, with a complete
backup retained for each project. The import tool was temporary and is not
part of the current CLI. Do not point an older binary at an imported project:
it may classify the state as prehistorical and suggest `init --force`, which
can erase the project. The ordered cutover and rollback record is in
[`docs/remote-server.md`](docs/remote-server.md).

### Completed v1 cutover

The v1 release window installed the schema-1 binary, stopped every writer
sharing the state home (control plane, UI, runner executions, and remote
servers), inspected and imported all projects, then verified each project with
a read and mutation before writers resumed. The retired one-time import command
is deliberately omitted from the current command reference; it is not a
recovery mechanism for newly discovered older data.

### Removed compatibility surface

The release removes historical aliases and silently ignored inputs. Replace
these call sites as follows:

- `take --initiative`, `take --domain`, and `take --tag` are removed. Pass the
  task id to `take`; use `status` or `context` to discover and filter work.
- `install --as` and `uninstall --as` are removed. Plugin installation has no
  agent identity; invoke those commands without the flag (where the plugin
  host provides them).
- `resolve` no longer resets a resolved gate or injects a default resolution
  mode. Resolve an open gate once; use `reopen` when an accepted decision must
  be corrected, then resolve it again with explicit `--choice` and
  `--rationale`.
- The untyped `update` legacy patch is removed. Use only fields allowed for the
  node kind; `update` reports invalid fields instead of writing them silently.
- `add-note` no longer has an unchecked compatibility path. Supply the current
  revision with `--if-revision` when concurrent edits are possible.
- `history` and `log` no longer match the historical `task`, `decision`, or
  `gotcha` fields. Query by the canonical node id with `history <id>` or
  `log --node <id>`.
- The historical `--force init` ordering is removed. Write `climier init
  --force` with the command first; `init --force` is a destructive reset, not
  a conversion or recovery mechanism. Preserve old or incomplete state files
  and restore a verified canonical backup or contact the maintainer.
- Unknown commands and flags now return the structured JSON usage envelope with
  `error.code` and `error.details`; callers must branch on the code, not parse
  message text. Module aliases (`parseArgs`, `dispatch`, and `main`) are gone;
  use the single CLI entry point.

### Added

- A schema-1 state with a revision ledger, atomic state-plus-log commits, and
  explicit migration and recovery tooling.
- A local HTTP server (`climier-server`) with authenticated project-scoped
  reads and mutations, plus the remote client backend.
- GitHub Actions checks for the test suite, package contents, and retired CLI
  surfaces, with a Node 20/24 matrix.
- The MIT `LICENSE` file and an npm package containing the runtime and the
  published reference manual.

### Changed

- The package is limited to runtime files and release documentation; the UI
  source remains an experimental local subproject and is not shipped in the
  tarball.
- Stale locks are never cleared automatically. Operators must verify that the
  owner is stopped before removing a lock, as documented in the runbook.
- README, reference, agent notes, and the cheatsheet now describe the schema-1
  state, remote server, ledger, and current command surface.
- **Breaking:** removed `CLIMIER_ALLOW_INSECURE_REMOTE_HTTP` and
  `CLIMIER_SERVER_ALLOW_TAILSCALE_HTTP`. Remote HTTP is no longer gated by an
  environment variable, and listener binding is the operator's responsibility;
  `login`, `link`, and remote `init` emit a structured transport warning that
  can be suppressed with `--no-warnings`.
- Remote checkout metadata now stores only backend type and URL; manual
  `push`/`pull` transfers remain explicit and fail closed without fallback.
- Cut the first supported remote wire as Remote v1 (`/v1` with protocol header
  `1`), with two-client E2E coverage and a packed-artifact smoke.

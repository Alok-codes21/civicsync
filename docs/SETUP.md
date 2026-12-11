# Local setup guide

Start with [README: Run and test](../README.md#run-and-test). All commands below
run from the repository root. This is an API-only JavaScript project: `npm test`
is the verification target, not `npm run build`. No frontend, Docker, database
service, paid account or environment file is required. SQLite is embedded.

## Prerequisites

- [Git](https://git-scm.com/downloads), curl for the Bash/POSIX health check,
  and [64-bit Node **22.x or 24.x**](https://nodejs.org/en/download) with npm. Check `node --version`,
  `npm --version`, and `node -p "process.platform + ' ' + process.arch"` before
  installing. Do not assume an arbitrary latest Node major is supported.
- A writable local checkout and port 3001 available for the standalone API.
  Tests and `npm run demo` use temporary databases and ephemeral HTTP ports.
- Network access for `git clone` and `npm ci`: npm registry packages, GitHub
  release assets for SQLite prebuilds, and native runtime downloads used by
  ONNX Runtime (including its NuGet feed when required by the platform).
  Optional model setup also needs Hugging Face and its redirected asset hosts.
- `better-sqlite3` and Sharp are native dependencies. Supported prebuilt binaries
  avoid a compiler. If SQLite falls back to `node-gyp`, retain the **first
  download error**, check Node/architecture and network access, and retry
  `npm ci`. An intentional source build needs Python and a C++ toolchain
  (`make`/GCC on Linux, Xcode command-line tools on macOS, Visual Studio C++
  tools on Windows). Windows/macOS/source-build paths were not exercised in
  the [current audit](SETUP_AUDIT.md); do not install a toolchain just to work
  around a blocked prebuilt download without diagnosing that error.

Use `npm ci`, not an unpinned dependency upgrade. The `prebuild-install`
deprecation warning is upstream tooling, not an install failure. Audit advisories
can change independently of the lockfile; the current audit records the warnings
observed during installation. Do not treat a successful install as production
security approval or blindly run `npm audit fix --force`.

## Verify the running API

The README starts a loopback-only demo API. In another terminal:

```sh
curl --fail http://127.0.0.1:3001/api/health
```

Expected: HTTP 200 with `{"ok":true,"ts":...}`. PowerShell equivalent:

```powershell
(Invoke-RestMethod http://127.0.0.1:3001/api/health).ok
```

Expected: `True`. `/` has no frontend and can return 404. Ctrl+C stops the server.
If startup reports `EADDRINUSE`, stop your previous API or choose a free port:
`PORT=3002 DEMO_MODE=true npm start` (PowerShell: set `$env:PORT="3002"` before
`npm start`) and change the health URL accordingly.

`npm run demo` exercises synthetic complaint/repair/review scenarios, prints a
valid local audit-chain result, and exits. It never seeds the on-disk database.
`DEMO_MODE=true npm start` creates public example accounts in that database;
turning demo mode off later does **not** remove them. Use a separate database for
non-demo work, never real citizen evidence in a public demo.

## Local accounts without demo mode

Citizen signup is available through `POST /api/signup` as described in the
README. Staff provisioning is a separate local operator command, not an API:

```text
node scripts/provision-user.cjs username "Display Name" role < password-file
```

Roles: `citizen`, `official`, `reviewer`, `supervisor`, `intake`. Username must be
3–60 lowercase letters/digits/underscores/hyphens; the password is at least 12
characters, supplied on stdin, not as a command argument. Existing accounts are
not overwritten. For example, in **Bash**, avoid a password file or shell-history
secret by reading a hidden password:

```bash
read -r -s -p 'New staff password (12+ characters): ' password; printf '\n'
printf '%s' "$password" | DEMO_MODE=false node scripts/provision-user.cjs local-reviewer "Local Reviewer" reviewer
unset password
```

This initializes the default database if needed. If using a custom database, set
`DB_PATH` to the **same file for provisioning, server and backup**, and create its
parent directory first. For example, in Bash/POSIX shell:

```sh
mkdir -p ../civicsync-local
export DB_PATH="$PWD/../civicsync-local/civicsync.db"
DEMO_MODE=false npm start
```

PowerShell equivalents for the directory and environment variable:

```powershell
New-Item -ItemType Directory -Force ../civicsync-local
$env:DB_PATH = Join-Path (Get-Location) '../civicsync-local/civicsync.db'
$env:DEMO_MODE = 'false'
npm start
```

Environment variables are per terminal unless explicitly persisted; a second
terminal running backup must set the same `DB_PATH` too. Omitting it uses
`server/civicsync.db`. Do not use `:memory:` for data you need to keep.

## Back up an initialized database

Start the API once (or provision a local account) before backing up a fresh
checkout. From a second terminal, with the same `DB_PATH` if customized:

```sh
node scripts/backup-db.cjs ../civicsync-backup.db
```

Expected: `Backup written:` and a complaint count. Choose a new destination with
an existing writable parent directory, outside the checkout. With no argument,
the script writes a timestamped file in the current directory. It can run while
the API is writing and captures committed WAL data; copying just the live `.db`
file is not a safe backup. A missing source now reports how to initialize/select
it instead of an uncaught SQLite stack trace. A separate process cannot back up
another process's `:memory:` database.

For restore, stop the API, preserve the old database and its sidecars, and copy
the snapshot to a **new filename** with no existing `-wal`/`-shm` sidecars. Point
`DB_PATH` at the restored file and restart. Never overwrite a running database.
Backups contain private data; restrict access and keep them out of Git. The
retention sweep does not purge old backups.

## Optional local detector

No model download is needed for the standard test/demo path. To enable it:

```sh
npm run setup:detector
node --test test/detector.cjs
```

Setup downloads about 83 MB of checksum-pinned weights into ignored `models/`.
A repeat run should say `Model already present and checksum OK`. Restart the API
to use the weights. No GPU, Python environment, Transformers.js installation or
external inference API is required. `AI_DETECTOR=off` disables inference (in
PowerShell, set `$env:AI_DETECTOR='off'`).

If the download fails, check access to Hugging Face and redirected assets, then
retry; the ordinary tests/demo remain usable without the model. Without weights,
one model smoke test is skipped intentionally. The
[upstream model card](AI_MODEL_CARD.md) includes examples for other runtimes;
those are reference material, not additional CivicSync setup commands. This is
an unvalidated review signal, never authenticity verification. Private labelled
photo evaluation is a separate, user-data-dependent exercise described in the
[completion handoff](COMPLETION_HANDOFF.md#real-image-evaluation).

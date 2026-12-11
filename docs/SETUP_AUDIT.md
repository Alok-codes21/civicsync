# Newcomer setup audit — 11 December 2026

## Method and limits

Rehearsed the README on a fresh remote clone of default-branch revision
`65bd2c7`, with no copied `node_modules`, database or model weights and a new npm
cache. Host: Linux x64, Node v22.23.4, npm 10.9.9. The host already had Git, Node,
npm, curl, Python, make and g++; this is a clean-checkout rehearsal, **not** proof
of OS package installation on a bare machine. The workspace's automatic install
was not used as the install evidence: `npm ci` ran independently in the new clone.

No Windows, macOS, Node 24 or native source-build execution is claimed by this
audit. Optional labelled-photo evaluation was not run: no consenting labelled
real/generated civic-photo dataset is provided. The model smoke is not accuracy
evaluation. No deployment or real municipal integration was attempted.

## Encountered gaps, warnings and fixes

1. **Missing clone/cd and prerequisites.** The README began with `npm ci` without
   getting a newcomer into the repository; Node requirements appeared after the
   commands. Added Git/Node/npm prerequisites, the repository clone and directory
   change, shell labels, install-network requirements and a link to troubleshooting.
2. **Out-of-date Windows source.** The Windows section pointed at
   `feature/verified-civic-workflows`, while the repository default is `main`.
   The branch still exists but is not the default-branch onboarding source.
   Both shell paths now clone the default branch, with a ZIP alternative and
   PowerShell environment/health-check syntax. Windows execution remains untested.
3. **Missing success criterion.** The main path did not show a health request,
   explain that `/` has no UI, or distinguish the exiting in-memory demo from the
   persistent server. Added a second-terminal health check, expected result,
   Ctrl+C, demo semantics and explicit guidance that there is no build step.
4. **Install warnings differ from historical verification.** `npm ci` exited 0,
   but warned that `prebuild-install@7.1.3` is deprecated and reported two
   advisories, not the historical zero. `npm audit --json` identified
   [body-parser: high](https://github.com/advisories/GHSA-27r3-jxmh-p828) and
   [qs: moderate](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw), both transitive
   with fixes available according to npm at audit time. These are unresolved
   dependency warnings, not failed installation steps. No dependency versions
   were changed in this documentation/small-script PR; dependency remediation
   needs its own reviewed lockfile change. The old README record is explicitly
   historical and linked to this audit rather than silently rewritten.
5. **Stale test count.** The hackathon brief claimed 84 tests. The original fresh
   suite actually reported 151 total, 150 passed, one optional model skip. Removed
   the hardcoded count and linked the brief to the complete setup instructions.
6. **Optional model instructions could be mistaken for prerequisites.** Added
   explicit skip/download/restart/test guidance and marked the Python and
   Transformers.js examples in the preserved upstream card as non-CivicSync
   reference material. The actual backend uses local CPU ONNX inference.
7. **Staff provisioning was named but not explained.** Running
   `node scripts/provision-user.cjs` alone exited 1 with usage. Added arguments,
   roles, password-via-stdin, a hidden Bash password example and matching `DB_PATH`
   instructions. Provisioning is optional for the demo path.
8. **Backup before initialization failed without guidance.** The README placed
   backup before setup. With `DB_PATH` pointing to a not-yet-created file,
   `node scripts/backup-db.cjs <destination>` exited 1 with
   `SqliteError: unable to open database file` and a stack trace. The script now
   fails cleanly with initialization/`DB_PATH` guidance, without creating files;
   a regression test covers this case. Added source/destination, initialization,
   WAL, privacy and safe restore guidance. Live backup already worked and remains
   covered by the existing WAL snapshot test.

## Reproduction results

On the original fresh clone:

- `npm ci` with an empty npm cache: exit 0; warnings recorded above.
- `npm test`: exit 0; 151 tests, 150 passed, one optional model smoke skipped.
- `npm run demo`: exit 0; scenario flow completed, local audit chain valid.
- `DEMO_MODE=true npm start`: API started at `127.0.0.1:3001`.
  `GET /api/health` returned 200 and `ok:true`; public sample login succeeded
  without retaining or publishing its token. Ctrl+C stopped the server.
- `node scripts/backup-db.cjs <outside-checkout-destination>` against that live
  API database: exit 0 and a snapshot written.
- `npm run setup:detector`: exit 0, downloaded and verified pinned weights;
  repeating it exited 0 with the checksum-OK message.
  `node --test test/detector.cjs`: four passed, none skipped.

Final patched snapshot, copied into another empty source directory without
`node_modules`, databases or models:

- `npm ci` with another empty npm cache: exit 0, same warnings.
- `npm test`: exit 0; 152 tests, 151 passed, one optional model smoke skipped
  (the additional test covers missing-source backup guidance).
- `npm run demo`: exit 0; local audit chain valid.
- Documented hidden Bash password provisioning: exit 0, local reviewer created.
- `DEMO_MODE=true npm start` plus the documented `curl --fail` health request:
  succeeded. Live backup to a new outside-checkout destination succeeded.
- Restored the snapshot to a new filename, set `DB_PATH`, started with demo mode
  off, checked health, and logged in as the provisioned reviewer: succeeded.
  No authentication token was logged or committed.

Run `npm test` for current counts, not historical documentation totals.

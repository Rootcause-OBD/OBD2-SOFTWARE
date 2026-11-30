# Pending remediation verification — 1 December 2026

Base revision: `7c5e0b16f800b5579cea2ffa536bcdd521742741`.

This records the changes actually made and the checks actually run. It does not
close hardware, staging, production setup, or unrelated historical audit items.

## Changes

- **RC-003a:** normalize supplied diagnostic codes, ignore empty strings and the
  `P0000` no-code marker, and preserve real manufacturer codes. A request without
  fault codes returns an insufficient-evidence explanation, with no ranked causes,
  model invocation, embedding request, case search, quota charge, or job overwrite.
  The original audited source hashes still matched the earlier proposed patch.
- **RC-003 UI follow-through:** Overview, Copilot and the printable report label
  a saved diagnosis as a previous result when its fault codes or vehicle profile
  differ from the job. Copilot treats no-code markers as an empty scan. Legacy
  stored causes without a matching supplied code, including fabricated `P0000`
  causes, are excluded from displayed diagnostic evidence. Saved records remain
  intact. The absence of codes never claims that the vehicle is fault-free.
- **Adapter discovery crash:** the full Rust test run exposed a panic in the
  serialport dependency when `/sys/class/tty` is unavailable. Discovery now skips
  unavailable serial enumeration and keeps virtual and SocketCAN discovery.
  The existing virtual-vehicle discovery test and a missing-sysfs regression pass.
- **Service-function completion:** a refused or unanswered return-to-default
  request previously produced a successful completion and a successful audit
  entry. Completion now requires a positive module response. ECU refusals retain
  their NRC; timeouts/disconnects are recorded as unconfirmed, with a warning to
  verify module state. The original safety confirmations remain in place.

## Local verification

| Check | Observed result |
| --- | --- |
| RC-003 API regression tests | 10 passed |
| Cloud API full suite | 200 passed; 154 database tests skipped because PostgreSQL is unavailable |
| Cloud API lint and format | Passed, 100 files checked |
| Rust workspace tests | 176 passed; 2 environment/hardware tests ignored |
| Rust clippy, all targets, warnings denied | Passed |
| Rust and TypeScript generated-code drift | Passed |
| Web typecheck, eslint, production build | Passed |
| Web unit/component tests | 170 passed, including 5 diagnosis-evidence tests, 4 session-exit tests and 3 service-page tests |
| Shared core typecheck/tests | Passed, 23 tests |
| Mobile typecheck/tests | Passed, 190 tests |
| AI worker tests, lint and format | Passed, 11 tests |
| Jarvis runner integration tests | Passed, 44 tests |
| Git whitespace check | Passed |
| Browser regression | Added for Overview → Copilot → report; local execution blocked by unavailable Chromium binary/download |

The pinned Playwright browser download was denied with HTTP 403. The installed
system Chromium launcher points to a missing binary. No browser test was skipped
or weakened to turn that failure green. Database and browser gates must run in
GitHub Actions before this remediation is accepted.

## Remaining release gates

- Run the full `quickstart` and installer `package` workflows on this revision.
  The previously green workflows on `main` do not validate these edits.
- Complete the A-ENG-10 physical-adapter and real-vehicle checklist. Neither
  virtual vehicles nor fixture tests establish real-car coverage.
- Configure production signing keys/certificates and the protected release
  environment, then verify signed installers and production lease validation.
- Perform the staging observability drill and confirm production service setup.
- Reconcile historical open items in `docs/status.md` against their current
  implementations and runtime evidence before closing them. Examples include
  CAN-trace retention/draining and installation/device-trust follow-up work.

These are outstanding gates, not completed work. No production deployment or
database mutation was performed by this remediation.

## Completed CI verification of the first remediation

Commit `08b8d553bc3fff115bd53c33da8dea429626b470` passed
[quickstart](https://github.com/fadedyouth987/OBD2-SOFTWARE/actions/runs/46494849526)
and [package](https://github.com/fadedyouth987/OBD2-SOFTWARE/actions/runs/46494849481).
The database suite ran all 354 tests successfully; all 29 Chromium browser tests
passed, including the new three-view diagnosis regression. Linux and Windows
installer gates and the 32-bit bridge gate passed. Signing jobs were skipped
because this was not a release tag.

The service-function changes were made only after those gates passed. Their
final source revision must pass the same CI gates before the PR is accepted.

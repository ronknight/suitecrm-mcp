# Changelog

## [Unreleased]

#### 2026-12-10 - Added openspec dataflow/workflow diagrams and NDA-safe copies

- Added `openspec/diagram/dataflow.md`, `openspec/diagram/workflow.md`, and NDA-safe copies in `openspec/diagram/nda-safe/` (`dataflow.md`, `workflow.md`, `request-flow.md`).

#### 2026-10-13 - Extension icon

- Added an extension icon (`images/icon.png`, source `images/icon.svg`): two glowing contacts in the publisher's node-graph style, plus a dark gallery banner. Original artwork, no SuiteCRM branding.

## [0.1.0] - 2026-10-13

#### 2026-10-13 - First release

- Stdio MCP server for SuiteCRM 7 v4_1 REST (`src/server.ts`, `src/tools.ts`, `src/client.ts`): modules, fields, structured record search and count, record lookup, email lookup, unified search, related records, relationship counts, record comparison and a read-only raw method call. Parameters are sent in the API's positional order with the session first; expired sessions are renewed once.
- Read-only duplicate-account finder (`src/duplicates.ts`): groups need the same account number and the same normalised name (strict, loose or core).
- Single-record create/update behind `SUITECRM_ALLOW_WRITES`: known fields only, dry run by default, changed fields only, read-back verification. No delete, merge or relationship changes.
- VS Code extension (`src/extension.ts`, `src/vscode/provider.ts`): one server per profile, credentials in Secret Storage bound to profile settings, user/machine-scoped settings only, runs on VS Code's bundled Node.js.
- Offline test suite with a fake fetch; `scripts/nda-check.mjs` pre-publish guard.
- Replaces the earlier private SuiteCRM MCP prototype, rewritten from scratch with no shared history.

# Repository Working Agreement

Instructions for every AI coding assistant working in this repository. `CLAUDE.md` imports this file; edit only this one.

## Hard rules

- **Never call a real SuiteCRM from tests or while developing** — not production, not staging or demo. Tests use the fake fetch in `test/helpers.ts`, which refuses any host that does not end in `.test`. Do not add live, staging or "smoke" tests.
- **Writes stay narrow.** The only write tool creates or updates one record. It must default to `dry_run: true`, accept only fields that exist on the module, verify by reading back, and be registered only when `SUITECRM_ALLOW_WRITES` is true. Do not add delete, soft-delete (`deleted=1`), merge, mass-update or relationship-change tools.
- **v4_1 parameters are positional.** Send them in the documented order with the session first (see `SuiteCrmClient.call`). Tests check the order.
- **Public repository.** Never commit real CRM data: no hostnames, usernames, passwords or hashes, record ids, customer names, emails, phone numbers, or custom field/module names that reveal a business — including in tests, examples and docs. Use invented values (`crm.test`, `acct_no_c`). `npm run nda-check` must pass before any publish.
- **Secrets** (password, its MD5, session ids) never appear in logs, errors or tool results; route messages through `Redactor`.
- **Logs go to stderr.** stdout carries the MCP protocol.

## Layout

- `src/core/` shared, API-agnostic pieces (HTTP, redaction, results, tool registration). Kept identical across the sibling MCP server repos; change it in all of them together.
- `src/config.ts`, `src/client.ts`, `src/duplicates.ts`, `src/tools.ts`, `src/server.ts` the SuiteCRM server.
- `src/extension.ts`, `src/vscode/provider.ts` the VS Code extension.
- `test/` offline tests (`npm test`).

## Definition of Done

1. `npm test` and `npm run typecheck` pass.
2. Add a dated entry under `## [Unreleased]` in `CHANGELOG.md` (`#### YYYY-MM-DD - <summary>`).
3. Update `README.md` (tool tables, settings) and `docs/` when behavior changes.
4. Update `openspec/diagram/*.md` when the flow changes.
5. Add an ADR in `docs/adr/YYYYMMDD-<kebab-title>.md` for architectural decisions.

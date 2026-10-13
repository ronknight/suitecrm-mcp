# v4_1 REST, read-first, no delete or merge

- Status: accepted
- Date: 2026-10-13

## Context

SuiteCRM 7 offers the legacy v4_1 REST API (username + MD5 password, session) and, on newer 7.x, a V8 JSON:API with OAuth2. The v4_1 API is available on every 7.x install and is what existing integrations use; V8 availability and filter behavior vary by release. A merge or delete through the API cannot be undone from the API.

## Decision

1. Use v4_1 only, sending parameters in the documented positional order with the session first, renewing an expired session once.
2. Read tools by default, including read-only duplicate analysis (number AND normalised name must match). Merging stays in SuiteCRM's merge screen.
3. One write tool (create/update a single record), registered only when enabled, previewed by default, limited to existing fields, verified by reading back. No delete, soft-delete, merge or relationship changes.
4. Filters are structured and escaped; the optional raw condition is screened for unsafe tokens.
5. TypeScript bundled with esbuild, run on VS Code's own Node.js; credentials in Secret Storage bound to profile settings; profile settings user-scoped only.

## Consequences

- V8-only installs are not supported yet; a V8 client could be added behind the same tool interface.
- The MD5 password hash is as sensitive as the password and is handled as a secret.

# Security

## Reporting a vulnerability

Please report security problems privately through the repository's GitHub Security Advisories ("Report a vulnerability"), not in public issues. Include steps to reproduce. Never include real credentials, CRM addresses or customer data.

## Design

- **Least privilege.** Read tools only by default. The single write tool (create/update one record) is not registered unless enabled, accepts only fields that exist on the module, refuses `id`, `deleted` and audit fields, and defaults to a dry run. There is no delete, merge or relationship-change code.
- **Query safety.** Structured filters are validated against the module's field list and values are escaped. The optional raw `where` condition rejects `;`, comments, `UNION` and data-changing keywords. The API itself only runs read queries for these calls.
- **Secrets.** The v4_1 API authenticates with the MD5 hash of the password, so the hash is treated as a secret too. In VS Code, credentials live in Secret Storage, bound to the profile's settings. Passwords, hashes and session ids are masked in logs, errors and results. Plain `http://` is refused except for localhost.
- **Workspace isolation.** Profile and runtime settings are read from user/machine settings only, so a workspace cannot redirect credentials or replace the executable.
- **Bounded output.** Results are capped in size; requests have timeouts, bounded retries and a concurrency cap; sessions are renewed at most once per call.
- **Supply chain.** Two runtime dependencies (`@modelcontextprotocol/sdk`, `zod`), bundled at build time; licenses ship in `THIRD_PARTY_NOTICES.txt`.

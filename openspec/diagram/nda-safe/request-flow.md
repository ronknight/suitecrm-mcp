# Request flow (NDA-safe)

> Sanitized for external sharing: generic names only. Internal source: ../request-flow.md. Regenerate when the source changes.

```mermaid
sequenceDiagram
    participant C as MCP client
    participant S as MCP server
    participant R as CRM REST endpoint

    C->>S: search_records tool(type, filters)
    S->>R: login (user, hashed password) [first call only]
    R-->>S: session id
    S->>R: field lookup (session, type) [cached]
    S->>S: validate fields, escape values, build query
    S->>R: list call (session, type, query, active records only)
    alt session expired (error 10-12)
        R-->>S: {name, number, description}
        S->>R: login again (once), then retry
    end
    R-->>S: entry list
    S-->>C: flattened records, capped and redacted

    C->>S: save_record tool(type, id, fields) [dry_run=true]
    S->>R: read call (current values)
    S-->>C: preview of changed fields
    C->>S: same call, dry_run=false (after user approval)
    S->>R: write call (session, type, changed fields)
    S->>R: read call (read back)
    S-->>C: verification per field
```

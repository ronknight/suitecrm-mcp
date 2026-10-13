# Request flow

```mermaid
sequenceDiagram
    participant C as MCP client
    participant S as suitecrm-mcp
    participant R as SuiteCRM /service/v4_1/rest.php

    C->>S: suitecrm_search_records(module, filters)
    S->>R: login (user, md5 password) [first call only]
    R-->>S: session id
    S->>R: get_module_fields(session, module) [cached]
    S->>S: validate fields, escape values, build WHERE
    S->>R: get_entry_list(session, module, query, ..., deleted=0)
    alt session expired (error 10-12)
        R-->>S: {name, number, description}
        S->>R: login again (once), then retry
    end
    R-->>S: entry_list
    S-->>C: flattened records, capped and redacted

    C->>S: suitecrm_save_record(module, id, fields) [dry_run=true]
    S->>R: get_entry (current values)
    S-->>C: preview of changed fields
    C->>S: same call, dry_run=false (after user approval)
    S->>R: set_entry(session, module, [id, changed fields])
    S->>R: get_entry (read back)
    S-->>C: verification per field
```

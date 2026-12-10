# MCP Extension - User Workflow (NDA-safe)

> Sanitized for external sharing: generic names only. Internal source: ../workflow.md. Regenerate when the source changes.

How a person installs and configures the extension in VS Code, and how an MCP client uses its tools, including the preview and approval path for record writes. Deletes and merges are never available here.

## Install and configure

```mermaid
flowchart TD
    A["Install the extension (VSIX)"] --> B["Command: MCP Extension - Add or Edit Profile"]
    B --> C["Enter profile name and CRM site URL<br/>optional environment label and field name"]
    C --> D["Settings saved: profiles setting<br/>user level only, no credentials"]
    B --> E["Password-style input boxes:<br/>API username, then API password"]
    E --> F[("VS Code Secret Storage<br/>plus fingerprint of the profile settings")]
    D --> G{"Profile has a name and a site URL?"}
    G -->|No| H["Server not offered to the MCP client"]
    G -->|Yes| I["Server listed as MCP server (profile name)"]
    I --> J{"Stored credentials present and fingerprint matches?"}
    J -->|No| K["Prompt for username and password again"]
    K --> F
    F --> J
    J -->|Yes| L["Start the server process with its env vars"]
    L --> M{"Config valid?<br/>secure URL, field name, numbers"}
    M -->|No| N["Fatal error on stderr, process exits 1"]
    M -->|Yes| O["Tools offered to the MCP client"]
    O --> P{"Writes flag set to true?"}
    P -->|No| Q["Read-only tool set"]
    P -->|Yes| R["Read tools plus save_record tool"]
    B -.->|"Clear Stored Credentials command"| F
```

## Using the tools

```mermaid
sequenceDiagram
    actor U as User
    participant C as MCP client (chat agent)
    participant S as MCP server
    participant R as CRM REST endpoint
    participant V as CRM web UI

    U->>C: Find a contact, account or related records (read)
    C->>S: tools/call get_module_fields tool (once per unfamiliar record type)
    S->>R: field lookup (cached per session)
    C->>S: tools/call search_records tool with structured filters
    S->>S: validate field names, escape values
    S->>R: list call (login first if no session)
    alt Session expired
        R-->>S: error
        S->>R: login again, then retry once
    end
    R-->>S: entry list
    S-->>C: flattened, capped, redacted records
    C-->>U: Answer

    U->>C: Update a record (write request)
    C->>S: save_record tool(type, id, fields) with dry_run default true
    S->>R: read call (current values)
    S-->>C: preview of changed fields only, nothing written
    C-->>U: Show the preview and ask for approval
    alt User approves
        U->>C: Approve
        C->>S: save_record tool with dry_run=false
        S->>R: write call (changed fields only)
        S->>R: read call (read back)
        S-->>C: verification per field, not_applied list
        C-->>U: Report result
    else User declines
        C-->>U: Nothing written
    end

    Note over C,V: Delete, merge and relationship changes are not offered; the user does them in the CRM web UI
    Note over S,R: Unknown or system-managed fields are refused before any write
```

Update this diagram when the install or configure steps, the write gate, the approval steps, or the session retry behavior changes.

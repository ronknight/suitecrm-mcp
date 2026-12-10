# SuiteCRM MCP - User Workflow

How a person installs and configures the extension in VS Code, and how an MCP client uses its tools, including the preview and approval path for record writes. Deletes and merges are never available here.

## Install and configure

```mermaid
flowchart TD
    A["Install the extension (VSIX)"] --> B["Command: SuiteCRM MCP - Add or Edit Profile"]
    B --> C["Enter profile name and CRM site URL<br/>optional environment label and account number field"]
    C --> D["Settings saved: suitecrmMcp.profiles<br/>user level only, no credentials"]
    B --> E["Password-style input boxes:<br/>API username, then API password"]
    E --> F[("VS Code Secret Storage<br/>plus fingerprint of the profile settings")]
    D --> G{"Profile has a name and a site URL?"}
    G -->|No| H["Server not offered to the MCP client"]
    G -->|Yes| I["Server listed as SuiteCRM (profile name)"]
    I --> J{"Stored credentials present and fingerprint matches?"}
    J -->|No| K["Prompt for username and password again"]
    K --> F
    F --> J
    J -->|Yes| L["Start dist/server.js with SUITECRM_* env"]
    L --> M{"loadConfig() valid?<br/>https URL, field name, numbers"}
    M -->|No| N["Fatal error on stderr, process exits 1"]
    M -->|Yes| O["Tools offered to the MCP client"]
    O --> P{"SUITECRM_ALLOW_WRITES set to true?"}
    P -->|No| Q["Read-only tool set"]
    P -->|Yes| R["Read tools plus suitecrm_save_record"]
    B -.->|"Clear Stored Credentials command"| F
```

## Using the tools

```mermaid
sequenceDiagram
    actor U as User
    participant C as MCP client (chat agent)
    participant S as suitecrm-mcp server
    participant R as SuiteCRM REST endpoint
    participant V as SuiteCRM UI (web)

    U->>C: Find a contact, account or related records (read)
    C->>S: tools/call suitecrm_get_module_fields (once per unfamiliar module)
    S->>R: get_module_fields (cached per session)
    C->>S: tools/call suitecrm_search_records with structured filters
    S->>S: validate field names, escape values
    S->>R: get_entry_list (login first if no session)
    alt Session expired (error 10 to 12)
        R-->>S: error
        S->>R: login again, then retry once
    end
    R-->>S: entry list
    S-->>C: flattened, capped, redacted records
    C-->>U: Answer

    U->>C: Update a record (write request)
    C->>S: suitecrm_save_record(module, id, fields) with dry_run default true
    S->>R: get_entry (current values)
    S-->>C: preview of changed fields only, nothing written
    C-->>U: Show the preview and ask for approval
    alt User approves
        U->>C: Approve
        C->>S: suitecrm_save_record with dry_run=false
        S->>R: set_entry (changed fields only)
        S->>R: get_entry (read back)
        S-->>C: verification per field, not_applied list
        C-->>U: Report result
    else User declines
        C-->>U: Nothing written
    end

    Note over C,V: Delete, merge and relationship changes are not offered; the user does them in the CRM UI
    Note over S,R: Unknown or system-managed fields are refused before any write
```

Update this diagram when the install or configure steps, the write gate, the approval steps, or the session retry behavior changes.

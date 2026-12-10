# MCP Extension - Data Flow (NDA-safe)

> Sanitized for external sharing: generic names only. Internal source: ../dataflow.md. Regenerate when the source changes.

Runtime data flow for an IDE extension and the stdio MCP server it starts. Step-by-step use: see the workflow copy. The request sequence and the save verification: see the request flow copy.

```mermaid
graph TD
    subgraph VSC["VS Code extension host"]
        Settings[("Settings: profiles<br/>site URL, label, field name, flags")]
        SecretStore[("Secret Storage<br/>API username and password per profile")]
        Ext["Extension activate()<br/>provider registration"]
        Prov["Provider<br/>provide and resolve server definitions"]
    end

    Host["MCP client<br/>VS Code or other MCP host"]

    subgraph SRV["MCP server process (stdio)"]
        Cfg["Config loader<br/>server env vars<br/>secure URL required (local hosts excepted)"]
        Tools["Tool registry<br/>read tools always<br/>save_record tool only if writes enabled"]
        Dups["Duplicate analysis<br/>group matching records"]
        Crm["CRM API client<br/>session login, cached field lists<br/>positional parameters"]
        Requester["Request helper<br/>timeout, max concurrency"]
        Redact["Redactor<br/>masks password, hashed password and session ids"]
        Res["Result builder<br/>ok, preview and fail results"]
    end

    CrmApi["CRM REST API<br/>legacy v4_1 endpoint"]

    Settings -->|"profile site URL, label, field name, flags"| Prov
    SecretStore -->|"credentials, once confirmed for this profile"| Prov
    Ext --> Prov
    Prov -->|"start server with its env vars and secrets"| Cfg
    Host -->|"stdio: tools/list, tools/call"| Tools
    Cfg --> Tools
    Tools -->|"search, get, related, unified search, api read"| Crm
    Tools -->|"duplicate search"| Dups
    Dups -->|"paged record reads"| Crm
    Tools -->|"save_record: field check, read current, write, read back"| Crm
    Crm --> Requester
    Requester -->|"form POST: login, field lookup, list, get, set"| CrmApi
    CrmApi -->|"JSON"| Requester
    Requester --> Crm
    Crm --> Res
    Res -->|"capped, redacted result"| Host
    Redact -.->|"scrubs messages"| Res
```

## Legend

- **Cylinders**: persistent stores (VS Code settings, Secret Storage, remote API)
- **Subgraphs**: process boundaries (VS Code extension host, MCP server process)
- **Dotted line**: redaction applied to every outgoing message

## Description

1. **Configuration**: profiles live in application-scoped settings. The username and password live only in VS Code Secret Storage. The server refuses unencrypted URLs except for local hosts.
2. **Session**: the first call logs in with the user and a hashed password. The session id is cached. If the server reports an expired session, the client logs in once more and retries.
3. **Read path**: read tools call the client, which sends form POSTs to the REST endpoint. Results are flattened, capped and redacted.
4. **Write path**: only the save_record tool writes. It accepts only fields that exist on the record type, reads the current values, sends only changed fields, and reads the record back to verify. Deletes and merges are not implemented.

Update this diagram when the transport, credential storage, the write gate, the REST calls the client makes, or the session retry or redaction path changes.

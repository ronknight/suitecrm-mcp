# SuiteCRM MCP - Data Flow

Runtime data flow for the VS Code extension and the stdio MCP server it starts. Who does what step by step: see `workflow.md`. The request sequence and the save verification: see `request-flow.md`.

```mermaid
graph TD
    subgraph VSC["VS Code extension host"]
        Settings[("Settings: suitecrmMcp.profiles<br/>url, environmentLabel, accountNumberField, allowWrites")]
        SecretStore[("Secret Storage<br/>API username and password per profile")]
        Ext["extension.ts activate()<br/>activateProvider()"]
        Prov["vscode/provider.ts<br/>provideMcpServerDefinitions()<br/>resolveMcpServerDefinition()"]
    end

    Host["MCP client<br/>VS Code or other MCP host"]

    subgraph SRV["MCP server process (dist/server.js, stdio)"]
        Cfg["config.ts loadConfig()<br/>SUITECRM_* env vars<br/>https required (local and .test hosts excepted)"]
        Tools["tools.ts registerTools()<br/>read tools always<br/>suitecrm_save_record only if SUITECRM_ALLOW_WRITES"]
        Dups["duplicates.ts<br/>duplicate-account analysis"]
        Crm["client.ts SuiteCrmClient<br/>session login, cached module fields<br/>positional v4_1 parameters"]
        Http["core/http.ts HttpClient<br/>timeout, max concurrency"]
        Redact["core/redact.ts Redactor<br/>masks password, MD5 hash and session ids"]
        Res["core/result.ts<br/>ok, preview and fail results"]
    end

    Crm_API["SuiteCRM 7 REST API<br/>service v4_1 rest.php"]

    Settings -->|"profile url, label, account number field, flags"| Prov
    SecretStore -->|"credentials, once confirmed for this profile"| Prov
    Ext --> Prov
    Prov -->|"spawn with SUITECRM_* env and secrets"| Cfg
    Host -->|"stdio: tools/list, tools/call"| Tools
    Cfg --> Tools
    Tools -->|"search, get, related, unified search, api read"| Crm
    Tools -->|"find_duplicate_accounts"| Dups
    Dups -->|"paged account reads"| Crm
    Tools -->|"save_record: field check, read current, write, read back"| Crm
    Crm --> Http
    Http -->|"form POST: login, get_module_fields, get_entry_list, get_entry, set_entry"| Crm_API
    Crm_API -->|"JSON"| Http
    Http --> Crm
    Crm --> Res
    Res -->|"capped, redacted result"| Host
    Redact -.->|"scrubs messages"| Res
```

## Legend

- **Cylinders**: persistent stores (VS Code settings, Secret Storage, remote REST API)
- **Subgraphs**: process boundaries (VS Code extension host, MCP server process)
- **Dotted line**: redaction applied to every outgoing message

## Description

1. **Configuration**: profiles live in application-scoped settings. The username and password live only in VS Code Secret Storage. The site URL is normalized to the site root, and the server refuses plain http except for localhost and `.test` hosts.
2. **Session**: the first call logs in with the user and a hashed password. The session id is cached. If the server reports an expired session (error numbers 10 to 12), the client logs in once more and retries.
3. **Read path**: read tools call the client, which sends form POSTs to the REST endpoint. Results are flattened, capped and redacted.
4. **Write path**: only `suitecrm_save_record` writes. It accepts only fields that exist on the module, reads the current values, sends only changed fields, and reads the record back to verify. Deletes and merges are not implemented.

Update this diagram when the transport, credential storage, the write gate, the REST calls the client makes, or the session retry or redaction path changes.

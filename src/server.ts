// Entry point: stdio MCP server. Used by the VS Code extension and by any other MCP client.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { SuiteCrmClient, USER_AGENT } from "./client";
import { loadConfig } from "./config";
import { configureLog, log } from "./core/log";
import { Redactor } from "./core/redact";
import { registerTools } from "./tools";

const VERSION = USER_AGENT.split("/")[1];

function instructions(target: string, writes: boolean): string {
  return `Tools for one SuiteCRM 7 instance: ${target}.
- Field names differ between installations. Call suitecrm_get_module_fields before filtering on a field you have not seen.
- Prefer structured filters in suitecrm_search_records; values are escaped for you. Dropdown fields store keys, not labels.
- Use suitecrm_find_by_email for email lookups (email is not a plain column).
- Results contain personal data; quote only what the user needs.
${
  writes
    ? "- Record writes are enabled. suitecrm_save_record defaults to dry_run=true: show the preview to the user and get approval before calling again with dry_run=false."
    : "- This server is read-only."
}
- Deleting and merging records are not available here; point the user to SuiteCRM's own screens.`;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  if (argv.includes("--version")) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (argv.includes("--help")) {
    process.stdout.write(
      "suitecrm-mcp: stdio MCP server for SuiteCRM 7 (v4_1 REST API).\n" +
        "Environment: SUITECRM_URL, SUITECRM_USERNAME, SUITECRM_PASSWORD (required), SUITECRM_ENVIRONMENT_LABEL,\n" +
        "SUITECRM_ACCOUNT_NUMBER_FIELD, SUITECRM_ALLOW_WRITES, SUITECRM_MAX_RESULTS, SUITECRM_APPLICATION_NAME,\n" +
        "SUITECRM_TIMEOUT_SECONDS, SUITECRM_MAX_CONCURRENCY, SUITECRM_LOG_LEVEL.\n",
    );
    return;
  }

  const redactor = new Redactor();
  const config = loadConfig();
  configureLog("suitecrm-mcp", config.logLevel);
  const client = new SuiteCrmClient(config, redactor);
  const target = `${config.environmentLabel} (${client.host})`;

  const server = new McpServer({ name: "suitecrm-mcp", version: VERSION }, { instructions: instructions(target, config.allowWrites) });
  registerTools({ server, redactor, allowWrites: config.allowWrites }, client);

  await server.connect(new StdioServerTransport());
  log.info(`ready (CRM ${target}; record writes ${config.allowWrites ? "ON" : "off"})`);
}

if (require.main === module) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    process.stderr.write(`[suitecrm-mcp] fatal: ${new Redactor().text(message)}\n`);
    process.exit(1);
  });
}

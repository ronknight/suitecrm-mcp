// VS Code entry point: registers one SuiteCRM MCP server per configured profile
// (for example one for staging and one for production).

import * as vscode from "vscode";

import { activateProvider } from "./vscode/provider";

export function activate(context: vscode.ExtensionContext): void {
  activateProvider(context, {
    providerId: "suitecrmMcp.servers",
    section: "suitecrmMcp",
    displayName: "SuiteCRM",
    serverScript: "dist/server.js",
    fields: [
      {
        id: "url",
        env: "SUITECRM_URL",
        label: "SuiteCRM URL",
        placeholder: "https://crm.example.com",
        required: true,
        validate: (v) => (/^https:\/\/\S+$/.test(v) ? undefined : "Use the https:// address of your SuiteCRM site."),
      },
      {
        id: "environmentLabel",
        env: "SUITECRM_ENVIRONMENT_LABEL",
        label: "Environment label (optional)",
        placeholder: "e.g. staging or production - shown in every write preview",
      },
      {
        id: "accountNumberField",
        env: "SUITECRM_ACCOUNT_NUMBER_FIELD",
        label: "Account number field (optional)",
        placeholder: "Accounts field holding your customer number, used by the duplicate finder",
        validate: (v) => (/^[A-Za-z0-9_]+$/.test(v) ? undefined : "A field name: letters, digits and _."),
      },
    ],
    flags: [
      {
        id: "allowWrites",
        env: "SUITECRM_ALLOW_WRITES",
        label: "Record create/update tool",
        detail: "Create or update single records. Each call previews first and verifies the result. Deletes and merges are never available.",
      },
    ],
    secrets: [
      { id: "username", env: "SUITECRM_USERNAME", label: "API username" },
      { id: "password", env: "SUITECRM_PASSWORD", label: "API password" },
    ],
  });
}

export function deactivate(): void {
  // Nothing to clean up; VS Code stops the MCP server processes.
}

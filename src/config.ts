// Server configuration, read from environment variables only.

import { envBool, envInt, envRequired, envString, envUrl, Env } from "./core/env";
import { ConfigError } from "./core/errors";

export interface SuiteCrmConfig {
  siteUrl: string;
  endpoint: string;
  username: string;
  password: string;
  applicationName: string;
  environmentLabel: string;
  accountNumberField?: string;
  allowWrites: boolean;
  maxResults: number;
  timeoutMs: number;
  maxConcurrency: number;
  logLevel?: string;
}

export function loadConfig(env: Env = process.env): SuiteCrmConfig {
  // Accept the site root or the full endpoint; normalise to the root.
  const siteUrl = envUrl(env, "SUITECRM_URL", "Set it to your SuiteCRM site, e.g. https://crm.example.com.").replace(
    /\/(service\/v4_1\/)?rest\.php$/i,
    "",
  );
  const accountNumberField = envString(env, "SUITECRM_ACCOUNT_NUMBER_FIELD");
  if (accountNumberField && !/^[A-Za-z0-9_]+$/.test(accountNumberField)) {
    throw new ConfigError("SUITECRM_ACCOUNT_NUMBER_FIELD must be a field name (letters, digits, _).");
  }
  if (siteUrl.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1|[^/]+\.test)(:\d+)?/.test(siteUrl)) {
    throw new ConfigError("SUITECRM_URL must use https:// (the login password would otherwise travel unencrypted).");
  }
  return {
    siteUrl,
    endpoint: `${siteUrl}/service/v4_1/rest.php`,
    username: envRequired(env, "SUITECRM_USERNAME", "Use a SuiteCRM user dedicated to API access."),
    password: envRequired(env, "SUITECRM_PASSWORD", "The user's password (or its MD5 hash)."),
    applicationName: envString(env, "SUITECRM_APPLICATION_NAME") ?? "suitecrm-mcp",
    environmentLabel: envString(env, "SUITECRM_ENVIRONMENT_LABEL") ?? new URL(siteUrl).hostname,
    accountNumberField,
    allowWrites: envBool(env, "SUITECRM_ALLOW_WRITES", false),
    maxResults: envInt(env, "SUITECRM_MAX_RESULTS", 200, 10, 1000),
    timeoutMs: envInt(env, "SUITECRM_TIMEOUT_SECONDS", 30, 5, 300) * 1000,
    maxConcurrency: envInt(env, "SUITECRM_MAX_CONCURRENCY", 4, 1, 8),
    logLevel: envString(env, "SUITECRM_LOG_LEVEL"),
  };
}

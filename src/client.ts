// SuiteCRM 7 legacy REST (v4_1) client.
//
// Every call is a form POST to /service/v4_1/rest.php with method, input_type, response_type
// and rest_data. rest_data is positional on the server: parameters must be sent in the
// documented order, with the session first. Errors arrive as HTTP 200 with
// {name, number, description}; numbers 10-12 mean the session expired.

import { createHash } from "node:crypto";

import { ApiError, InputError } from "./core/errors";
import { HttpClient } from "./core/http";
import { log } from "./core/log";
import { Redactor } from "./core/redact";
import { SuiteCrmConfig } from "./config";

export const USER_AGENT = "suitecrm-mcp/0.1.0";

export type Json = Record<string, unknown>;
export type Row = Record<string, unknown>;

const SESSION_ERRORS = new Set(["10", "11", "12"]);
const NAME = /^[A-Za-z0-9_]{1,80}$/;

export function assertName(value: string, what: string): string {
  if (!NAME.test(value)) throw new InputError(`${what} must contain only letters, digits and _ (got "${value}").`);
  return value;
}

/** Escapes a value for a single-quoted SQL literal in a SuiteCRM where clause. */
export function sqlString(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
}

export class SuiteCrmClient {
  readonly http: HttpClient;
  private session?: string;
  private login?: Promise<string>;
  private readonly fieldCache = new Map<string, Json>();

  constructor(
    readonly config: SuiteCrmConfig,
    private readonly redactor: Redactor,
    fetchImpl?: typeof fetch,
  ) {
    redactor.add(config.password, md5IfPlain(config.password));
    this.http = new HttpClient({
      baseUrl: config.endpoint.replace(/\/rest\.php$/, ""),
      userAgent: USER_AGENT,
      redactor,
      timeoutMs: config.timeoutMs,
      maxConcurrency: config.maxConcurrency,
      fetchImpl,
    });
  }

  get host(): string {
    return new URL(this.config.siteUrl).hostname;
  }

  /** Calls a v4_1 method. params must be in the method's documented order, without session. */
  async call<T = Json>(method: string, params: Array<[string, unknown]>, retried = false): Promise<T> {
    const session = await this.ensureSession();
    const restData: Record<string, unknown> = { session };
    for (const [key, value] of params) restData[key] = value;
    const data = await this.post(method, restData);
    const error = asError(data);
    if (error) {
      if (SESSION_ERRORS.has(error.number) && !retried) {
        log.info(`session expired (${error.number}); logging in again`);
        this.session = undefined;
        return this.call<T>(method, params, true);
      }
      throw new ApiError(`${method} failed: ${error.name} (${error.number}) ${error.description}`.trim(), 200, data);
    }
    return data as T;
  }

  private async ensureSession(): Promise<string> {
    if (this.session) return this.session;
    this.login ??= this.doLogin().finally(() => {
      this.login = undefined;
    });
    this.session = await this.login;
    return this.session;
  }

  private async doLogin(): Promise<string> {
    const data = await this.post("login", {
      user_auth: { user_name: this.config.username, password: md5IfPlain(this.config.password), version: "1" },
      application_name: this.config.applicationName,
      name_value_list: [],
    });
    const error = asError(data);
    if (error) throw new ApiError(`login failed: ${error.name} (${error.number}) ${error.description}`.trim(), 401);
    const id = (data as Json)?.id;
    if (typeof id !== "string" || !id) throw new ApiError("login failed: no session id in the response.", 401);
    this.redactor.add(id);
    return id;
  }

  private async post(method: string, restData: Record<string, unknown>): Promise<unknown> {
    const data = await this.http.request<unknown>({
      method: "POST",
      path: "rest.php",
      form: { method, input_type: "JSON", response_type: "JSON", rest_data: JSON.stringify(restData) },
    });
    if (typeof data === "string") {
      throw new ApiError(`${method} returned a non-JSON response: ${data.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 200)}`, 200);
    }
    return data;
  }

  // ---- Typed helpers -------------------------------------------------------------------

  async moduleFields(module: string): Promise<Json> {
    const key = assertName(module, "module");
    const cached = this.fieldCache.get(key);
    if (cached) return cached;
    const data = await this.call<Json>("get_module_fields", [
      ["module_name", key],
      ["fields", []],
    ]);
    this.fieldCache.set(key, data);
    return data;
  }

  async tableName(module: string): Promise<string> {
    const fields = await this.moduleFields(module);
    const table = typeof fields.table_name === "string" && fields.table_name ? fields.table_name : module.toLowerCase();
    return assertName(table, "table name");
  }

  async entryList(args: {
    module: string;
    query?: string;
    orderBy?: string;
    offset?: number;
    selectFields?: string[];
    maxResults?: number;
    deleted?: boolean;
  }): Promise<{ total: number | null; next_offset: number | null; records: Row[] }> {
    const data = await this.call<Json>("get_entry_list", [
      ["module_name", assertName(args.module, "module")],
      ["query", args.query ?? ""],
      ["order_by", args.orderBy ?? ""],
      ["offset", args.offset ?? 0],
      ["select_fields", args.selectFields ?? []],
      ["link_name_to_fields_array", []],
      ["max_results", Math.min(args.maxResults ?? 20, this.config.maxResults)],
      ["deleted", args.deleted ? 1 : 0],
      ["favorites", false],
    ]);
    return {
      total: toNumber(data.total_count),
      next_offset: toNumber(data.next_offset),
      records: entries(data.entry_list),
    };
  }

  async entry(module: string, id: string, selectFields: string[] = []): Promise<Row | null> {
    const data = await this.call<Json>("get_entry", [
      ["module_name", assertName(module, "module")],
      ["id", id],
      ["select_fields", selectFields],
      ["link_name_to_fields_array", []],
      ["track_view", false],
    ]);
    const rows = entries(data.entry_list);
    const row = rows[0];
    if (!row || row.id === undefined || row.id === "" || (row.deleted !== undefined && String(row.deleted) === "1")) return null;
    // A missing record comes back as a row with only an error field.
    if (Object.keys(row).length <= 2 && "warning" in row) return null;
    return row;
  }
}

function md5IfPlain(password: string): string {
  return /^[0-9a-f]{32}$/i.test(password) ? password.toLowerCase() : createHash("md5").update(password).digest("hex");
}

function asError(data: unknown): { name: string; number: string; description: string } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Json;
  if ("number" in d && "name" in d && "description" in d && !("id" in d) && !("entry_list" in d)) {
    return { name: String(d.name), number: String(d.number), description: String(d.description ?? "") };
  }
  return null;
}

function toNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Flattens name_value_list, which arrives either as {field:{name,value}} or [{name,value}]. */
export function flatten(nameValueList: unknown): Row {
  const out: Row = {};
  if (Array.isArray(nameValueList)) {
    for (const item of nameValueList) {
      if (item && typeof item === "object" && "name" in item) out[String((item as Json).name)] = (item as Json).value;
    }
  } else if (nameValueList && typeof nameValueList === "object") {
    for (const [key, item] of Object.entries(nameValueList as Json)) {
      out[key] = item && typeof item === "object" && "value" in (item as Json) ? (item as Json).value : item;
    }
  }
  return out;
}

export function entries(entryList: unknown): Row[] {
  const list = Array.isArray(entryList) ? entryList : entryList && typeof entryList === "object" ? Object.values(entryList as Json) : [];
  return list
    .filter((e): e is Json => Boolean(e) && typeof e === "object")
    .map((e) => ({ id: e.id, ...flatten(e.name_value_list) }));
}

// MCP tools for SuiteCRM 7 (v4_1 REST).
//
// Policy: reads are always available, including duplicate analysis. The only write is
// create/update of a single record, registered only with SUITECRM_ALLOW_WRITES=true; it
// previews first and verifies by reading back. Deleting, merging and relationship changes
// are not implemented.

import { z } from "zod";

import { InputError } from "./core/errors";
import { ok, preview } from "./core/result";
import { defineTool, dryRun, ToolContext } from "./core/tool";
import { assertName, entries, Json, Row, sqlString, SuiteCrmClient } from "./client";
import { AccountRow, compareRecords, findDuplicateGroups, IDENTITY_FIELDS, MatchLevel } from "./duplicates";

const moduleName = z.string().trim().regex(/^[A-Za-z0-9_]{1,80}$/, "Module key, e.g. Accounts, Contacts, Leads, Opportunities.");
const recordId = z.string().trim().regex(/^[A-Za-z0-9-]{1,40}$/, "SuiteCRM record id (a GUID).");
const fieldName = z.string().trim().regex(/^[A-Za-z0-9_]{1,80}$/);
const selectFields = z.array(fieldName).max(100).optional().describe("Fields to return. Empty or omitted returns every field, which can be large.");
const maxResults = z.number().int().min(1).max(500).default(20);
const offset = z.number().int().min(0).default(0);

const filter = z.object({
  field: fieldName,
  op: z.enum(["equals", "not_equals", "contains", "starts_with", "greater_than", "less_than", "is_empty", "is_not_empty"]),
  value: z.union([z.string().max(500), z.number()]).optional(),
});

const UNSAFE_WHERE = /;|--|\/\*|\b(drop|delete|update|insert|alter|truncate|grant|revoke|create|replace|sleep|benchmark|load_file|outfile|union)\b/i;
const READ_METHODS = new Set([
  "get_available_modules",
  "get_module_fields",
  "get_entry_list",
  "get_entry",
  "get_entries",
  "get_entries_count",
  "get_relationships",
  "search_by_module",
  "get_server_info",
  "get_language_definition",
  "get_module_layout",
  "get_upcoming_activities",
  "get_last_viewed",
]);
const WRITE_BLOCKED = new Set(["id", "deleted", "date_entered", "date_modified", "created_by", "modified_user_id", "modified_by_name", "created_by_name"]);

export function registerTools(ctx: ToolContext, crm: SuiteCrmClient): void {
  const cfg = crm.config;
  const target = `${cfg.environmentLabel} (${crm.host})`;

  const column = async (module: string, field: string): Promise<string> => {
    const fields = (await crm.moduleFields(module)).module_fields as Json | undefined;
    if (fields && !(field in fields)) throw new InputError(`${module} has no field "${field}". Use suitecrm_get_module_fields to list them.`);
    const table = await crm.tableName(module);
    return `${field.endsWith("_c") ? `${table}_cstm` : table}.${assertName(field, "field")}`;
  };

  const buildWhere = async (module: string, filters: Array<z.infer<typeof filter>> = [], raw?: string): Promise<string> => {
    const parts: string[] = [];
    for (const f of filters) {
      const col = await column(module, f.field);
      const v = f.value === undefined ? undefined : String(f.value);
      const need = () => {
        if (v === undefined) throw new InputError(`Filter on ${f.field} with op ${f.op} needs a value.`);
        return v;
      };
      switch (f.op) {
        case "equals":
          parts.push(`${col} = ${sqlString(need())}`);
          break;
        case "not_equals":
          parts.push(`${col} <> ${sqlString(need())}`);
          break;
        case "contains":
          parts.push(`${col} LIKE ${sqlString(`%${need()}%`)}`);
          break;
        case "starts_with":
          parts.push(`${col} LIKE ${sqlString(`${need()}%`)}`);
          break;
        case "greater_than":
          parts.push(`${col} > ${sqlString(need())}`);
          break;
        case "less_than":
          parts.push(`${col} < ${sqlString(need())}`);
          break;
        case "is_empty":
          parts.push(`(${col} IS NULL OR ${col} = '')`);
          break;
        case "is_not_empty":
          parts.push(`(${col} IS NOT NULL AND ${col} <> '')`);
          break;
      }
    }
    if (raw) {
      if (UNSAFE_WHERE.test(raw)) throw new InputError("where may only contain a read-only condition (no ;, comments, UNION or data-changing keywords).");
      parts.push(`(${raw})`);
    }
    return parts.join(" AND ");
  };

  defineTool(ctx, {
    name: "suitecrm_list_modules",
    title: "List modules",
    description: "Lists the modules the API user can see, with list/view/edit access flags. Flags can be optimistic; a real call is the final test.",
    kind: "read",
    input: { filter: z.enum(["default", "all"]).default("default") },
    handler: async (a) => {
      const data = await crm.call<Json>("get_available_modules", [["filter", a.filter]]);
      const modules = (Array.isArray(data.modules) ? (data.modules as Json[]) : []).map((m) => {
        const acls = Array.isArray(m.acls) ? (m.acls as Json[]) : [];
        const can = (action: string) => acls.some((x) => x.action === action && x.access === true);
        return { module: m.module_key, label: m.module_label, can_list: can("list"), can_view: can("view"), can_edit: can("edit") };
      });
      return ok({ target, modules });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_get_module_fields",
    title: "Get module fields",
    description:
      "Lists a module's fields (name, type, label, required, dropdown options) and optionally its relationship links. Dropdown values are stored as keys; options map keys to labels.",
    kind: "read",
    input: { module: moduleName, name_contains: z.string().max(80).optional(), include_links: z.boolean().default(false) },
    handler: async (a) => {
      const data = await crm.moduleFields(a.module);
      const needle = a.name_contains?.toLowerCase();
      const fields = Object.values((data.module_fields as Json) ?? {})
        .filter((f): f is Json => Boolean(f) && typeof f === "object")
        .filter((f) => !needle || String(f.name).toLowerCase().includes(needle) || String(f.label ?? "").toLowerCase().includes(needle))
        .map((f) => {
          const options = f.options && typeof f.options === "object" ? Object.values(f.options as Json) : [];
          return {
            name: f.name,
            type: f.type,
            label: f.label,
            required: f.required === 1 || f.required === "1" || f.required === true || undefined,
            len: f.len || undefined,
            related_module: f.related_module || undefined,
            id_name: f.id_name || undefined,
            options: options.length
              ? Object.fromEntries(
                  options.slice(0, 60).map((o) => [String((o as Json).name), (o as Json).value]),
                )
              : undefined,
            options_truncated: options.length > 60 ? options.length : undefined,
          };
        });
      const links = a.include_links
        ? Object.values((data.link_fields as Json) ?? {}).map((l) => pickJson(l as Json, ["name", "relationship", "module", "bean_name"]))
        : undefined;
      return ok({ module: a.module, table: data.table_name, field_count: fields.length, fields, links });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_search_records",
    title: "Search records",
    description:
      "Lists records of a module matching structured filters (combined with AND). Values are escaped for you. where accepts an extra raw SQL condition for advanced cases, e.g. accounts.billing_address_state = 'CA'.",
    kind: "read",
    input: {
      module: moduleName,
      filters: z.array(filter).max(10).optional(),
      where: z.string().max(1000).optional(),
      select_fields: selectFields,
      order_by: fieldName.optional(),
      order_direction: z.enum(["ASC", "DESC"]).default("DESC"),
      offset,
      max_results: maxResults,
      include_deleted: z.boolean().default(false),
    },
    handler: async (a) => {
      const query = await buildWhere(a.module, a.filters, a.where);
      const orderBy = a.order_by ? `${await column(a.module, a.order_by)} ${a.order_direction}` : "";
      const result = await crm.entryList({
        module: a.module,
        query,
        orderBy,
        offset: a.offset,
        selectFields: a.select_fields,
        maxResults: a.max_results,
        deleted: a.include_deleted,
      });
      return ok({ module: a.module, query: query || "(none)", ...result, returned: result.records.length });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_count_records",
    title: "Count records",
    description: "Counts records of a module matching the same filters as suitecrm_search_records.",
    kind: "read",
    input: { module: moduleName, filters: z.array(filter).max(10).optional(), where: z.string().max(1000).optional(), include_deleted: z.boolean().default(false) },
    handler: async (a) => {
      const query = await buildWhere(a.module, a.filters, a.where);
      const data = await crm.call<Json>("get_entries_count", [
        ["module_name", a.module],
        ["query", query],
        ["deleted", a.include_deleted ? 1 : 0],
      ]);
      return ok({ module: a.module, query: query || "(none)", count: Number(data.result_count ?? NaN) });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_get_record",
    title: "Get record",
    description: "Returns one record by id.",
    kind: "read",
    input: { module: moduleName, id: recordId, select_fields: selectFields },
    handler: async (a) => {
      const row = await crm.entry(a.module, a.id, a.select_fields);
      return ok(row ? { found: true, record: row } : { found: false });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_find_by_email",
    title: "Find records by email",
    description: "Finds Accounts, Contacts, Leads (or other modules) linked to an email address, through SuiteCRM's email address tables. Case-insensitive, exact address.",
    kind: "read",
    input: {
      email: z.string().trim().email(),
      modules: z.array(moduleName).min(1).max(6).default(["Accounts", "Contacts", "Leads"]),
      select_fields: selectFields,
    },
    handler: async (a) => {
      const results: Record<string, Row[] | string> = {};
      for (const module of a.modules) {
        try {
          const table = await crm.tableName(module);
          const query =
            `${table}.id IN (SELECT ear.bean_id FROM email_addr_bean_rel ear ` +
            `JOIN email_addresses ea ON ea.id = ear.email_address_id AND ea.deleted = 0 ` +
            `WHERE ear.deleted = 0 AND ear.bean_module = ${sqlString(module)} AND ea.email_address_caps = ${sqlString(a.email.toUpperCase())})`;
          results[module] = (await crm.entryList({ module, query, selectFields: a.select_fields, maxResults: 50 })).records;
        } catch (err) {
          results[module] = `error: ${(err as Error).message}`;
        }
      }
      return ok({ email: a.email, results });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_unified_search",
    title: "Unified search",
    description: "SuiteCRM's global search across modules. It only covers indexed fields (usually names, emails, phones); use suitecrm_search_records for anything else.",
    kind: "read",
    input: {
      search_string: z.string().trim().min(2).max(200),
      modules: z.array(moduleName).min(1).max(10).default(["Accounts", "Contacts", "Leads", "Opportunities"]),
      max_results: maxResults,
    },
    handler: async (a) => {
      const data = await crm.call<Json>("search_by_module", [
        ["search_string", a.search_string],
        ["modules", a.modules],
        ["offset", 0],
        ["max_results", a.max_results],
        ["assigned_user_id", ""],
        ["select_fields", []],
        ["unified_search_only", false],
        ["favorites", false],
      ]);
      const list = Array.isArray(data.entry_list) ? (data.entry_list as Json[]) : data.entry_list ? Object.values(data.entry_list as Json) : [];
      const byModule: Record<string, Row[]> = {};
      for (const item of list as Json[]) {
        const records = Array.isArray(item.records) ? (item.records as unknown[]) : [];
        byModule[String(item.name)] = records.map((r) => {
          const row: Row = {};
          for (const [k, v] of Object.entries((r as Json) ?? {})) row[k] = v && typeof v === "object" && "value" in (v as Json) ? (v as Json).value : v;
          return row;
        });
      }
      return ok({ search_string: a.search_string, results: byModule });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_get_related",
    title: "Get related records",
    description: "Returns records related through a link field, e.g. an Account's contacts or opportunities. Link names come from suitecrm_get_module_fields with include_links.",
    kind: "read",
    input: {
      module: moduleName,
      id: recordId,
      link_field: fieldName,
      related_fields: z.array(fieldName).max(50).default(["id", "name"]),
      related_where: z.string().max(500).optional(),
      offset,
      max_results: maxResults,
    },
    handler: async (a) => {
      if (a.related_where && UNSAFE_WHERE.test(a.related_where)) throw new InputError("related_where may only contain a read-only condition.");
      const data = await crm.call<Json>("get_relationships", [
        ["module_name", a.module],
        ["module_id", a.id],
        ["link_field_name", a.link_field],
        ["related_module_query", a.related_where ?? ""],
        ["related_fields", a.related_fields],
        ["related_module_link_name_to_fields_array", []],
        ["deleted", 0],
        ["order_by", ""],
        ["offset", a.offset],
        ["limit", Math.min(a.max_results, cfg.maxResults)],
      ]);
      const records = entries(data.entry_list);
      return ok({ module: a.module, id: a.id, link_field: a.link_field, returned: records.length, records });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_relationship_counts",
    title: "Count related records per link",
    description: "Counts related records on each link of one record (or the links you name). Useful to judge how much hangs off a record before cleaning it up.",
    kind: "read",
    input: { module: moduleName, id: recordId, links: z.array(fieldName).max(30).optional() },
    handler: async (a) => {
      const all = Object.keys(((await crm.moduleFields(a.module)).link_fields as Json) ?? {});
      const links = (a.links ?? all).slice(0, 30);
      const counts: Record<string, number | string> = {};
      for (const link of links) {
        try {
          const data = await crm.call<Json>("get_relationships", [
            ["module_name", a.module],
            ["module_id", a.id],
            ["link_field_name", link],
            ["related_module_query", ""],
            ["related_fields", ["id"]],
            ["related_module_link_name_to_fields_array", []],
            ["deleted", 0],
            ["order_by", ""],
            ["offset", 0],
            ["limit", cfg.maxResults],
          ]);
          const n = entries(data.entry_list).length;
          if (n) counts[link] = n >= cfg.maxResults ? `${n}+` : n;
        } catch (err) {
          counts[link] = `error: ${(err as Error).message.slice(0, 120)}`;
        }
      }
      return ok({ module: a.module, id: a.id, links_checked: links.length, non_empty: counts, links_not_checked: all.length > links.length ? all.length - links.length : undefined });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_compare_records",
    title: "Compare records",
    description: "Compares 2-10 records of one module field by field and lists the fields whose values differ. Read-only; use it to review suspected duplicates.",
    kind: "read",
    input: { module: moduleName, ids: z.array(recordId).min(2).max(10), select_fields: selectFields },
    handler: async (a) => {
      const rows = await Promise.all(a.ids.map((id) => crm.entry(a.module, id, a.select_fields)));
      const missing = a.ids.filter((_, i) => !rows[i]);
      if (missing.length) throw new InputError(`Not found or deleted: ${missing.join(", ")}`);
      const { differing, identical } = compareRecords(rows as Row[], IDENTITY_FIELDS);
      return ok({ module: a.module, ids: a.ids, differing, identical_non_empty: identical });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_find_duplicate_accounts",
    title: "Find duplicate accounts",
    description:
      "Groups Accounts that share BOTH the same account number field AND the same normalised name. Levels: strict (case and spaces), loose (also punctuation, HTML entities, & vs and, 'closed' markers), core (loose plus legal suffixes like Inc or LLC). Read-only.",
    kind: "read",
    input: {
      account_number_field: fieldName.optional().describe("Accounts field holding your customer number. Defaults to the configured one."),
      match_level: z.enum(["strict", "loose", "core"]).default("loose"),
      max_scan: z.number().int().min(100).max(50_000).default(5000).describe("Stop after scanning this many accounts."),
      include_placeholders: z.boolean().default(false).describe("Include records named like 'Accounts' or 'Untitled'."),
      max_groups: z.number().int().min(1).max(500).default(100),
    },
    handler: async (a) => {
      const field = a.account_number_field ?? cfg.accountNumberField;
      if (!field) throw new InputError("Give account_number_field, or configure SUITECRM_ACCOUNT_NUMBER_FIELD.");
      const col = await column("Accounts", field);
      const table = await crm.tableName("Accounts");
      const rows: AccountRow[] = [];
      let next = 0;
      let truncated = false;
      const pageSize = Math.min(500, cfg.maxResults);
      for (;;) {
        const page = await crm.entryList({
          module: "Accounts",
          query: `${col} IS NOT NULL AND ${col} <> ''`,
          orderBy: `${table}.id`,
          offset: next,
          selectFields: ["id", "name", field, "date_modified"],
          maxResults: pageSize,
        });
        for (const r of page.records) rows.push({ id: String(r.id), name: String(r.name ?? ""), number: String(r[field] ?? ""), date_modified: r.date_modified as string });
        if (!page.records.length || page.next_offset === null || page.next_offset <= next) break;
        if (rows.length >= a.max_scan) {
          truncated = true;
          break;
        }
        next = page.next_offset;
      }
      const groups = findDuplicateGroups(rows, a.match_level as MatchLevel, a.include_placeholders);
      return ok({
        scanned: rows.length,
        scan_truncated: truncated || undefined,
        match_level: a.match_level,
        groups_found: groups.length,
        records_in_groups: groups.reduce((n, g) => n + g.records.length, 0),
        groups: groups.slice(0, a.max_groups),
        next_steps: "Review a group with suitecrm_compare_records and suitecrm_relationship_counts. Merging is done in SuiteCRM's own merge screen.",
      });
    },
  });

  defineTool(ctx, {
    name: "suitecrm_api_read",
    title: "Raw read-only API call",
    description:
      "Escape hatch for read-only v4_1 methods (get_entries, get_server_info, get_module_layout, ...). params must be [name, value] pairs in the method's documented order, without the session.",
    kind: "read",
    input: {
      method: z.string().refine((m) => READ_METHODS.has(m), `One of: ${[...READ_METHODS].join(", ")}`),
      params: z.array(z.tuple([z.string().regex(/^[a-z_]{1,60}$/), z.unknown()])).max(15).default([]),
    },
    handler: async (a) => ok(await crm.call(a.method, a.params as Array<[string, unknown]>)),
  });

  // ---- Write: create or update one record ----------------------------------------------

  defineTool(ctx, {
    name: "suitecrm_save_record",
    title: "Create or update a record",
    description: `Creates a record, or updates one when id is given. Only fields that exist on the module are accepted; on update only changed fields are sent, and the record is read back to verify. It cannot delete, merge or change relationships. Target CRM: ${target}.`,
    kind: "write",
    input: {
      module: moduleName,
      id: recordId.optional().describe("Record to update. Omit to create."),
      fields: z
        .record(z.union([z.string().max(65_000), z.number(), z.boolean()]))
        .refine((f) => Object.keys(f).length >= 1 && Object.keys(f).length <= 60, "Give 1-60 fields."),
      dry_run: dryRun,
    },
    handler: async (a) => {
      const known = ((await crm.moduleFields(a.module)).module_fields as Json) ?? {};
      const bad = Object.keys(a.fields).filter((f) => WRITE_BLOCKED.has(f) || !(f in known));
      if (bad.length) throw new InputError(`Refused field(s): ${bad.join(", ")} (unknown on ${a.module}, or managed by SuiteCRM).`);
      let toSend: Record<string, string> = Object.fromEntries(Object.entries(a.fields).map(([k, v]) => [k, typeof v === "boolean" ? (v ? "1" : "0") : String(v)]));
      let before: Row | null = null;
      if (a.id) {
        before = await crm.entry(a.module, a.id, Object.keys(toSend));
        if (!before) throw new InputError(`No ${a.module} record ${a.id} on ${target}.`);
        toSend = Object.fromEntries(Object.entries(toSend).filter(([k, v]) => String(before?.[k] ?? "") !== v));
        if (!Object.keys(toSend).length) return ok({ module: a.module, id: a.id, message: "Every field already has the requested value. Nothing to do." });
      }
      if (a.dry_run) {
        return preview(
          `${a.id ? "update" : "create"} ${a.module} record on ${target}`,
          { method: "set_entry", module: a.module, id: a.id ?? "(new)", changes: Object.entries(toSend).map(([field, to]) => ({ field, from: before?.[field] ?? null, to })) },
          a.id ? ["Only the fields listed are sent."] : ["A new record will be created."],
        );
      }
      const nameValues = Object.entries(toSend).map(([name, value]) => ({ name, value }));
      if (a.id) nameValues.unshift({ name: "id", value: a.id });
      const saved = await crm.call<Json>("set_entry", [
        ["module_name", a.module],
        ["name_value_list", nameValues],
      ]);
      const id = String(saved.id ?? a.id ?? "");
      const after = id ? await crm.entry(a.module, id, Object.keys(toSend)) : null;
      const verification = Object.entries(toSend).map(([field, expected]) => ({
        field,
        expected,
        actual: after?.[field],
        applied: String(after?.[field] ?? "") === expected,
      }));
      const notApplied = verification.filter((v) => !v.applied).map((v) => v.field);
      return ok(
        { module: a.module, id, created: !a.id, target, verification, not_applied: notApplied },
        { summary: notApplied.length ? `WARNING: saved, but ${notApplied.join(", ")} read back differently (formatting or a logic hook may have changed them).` : "Saved and verified." },
      );
    },
  });
}

function pickJson(source: Json, keys: string[]): Json {
  const out: Json = {};
  for (const k of keys) if (source && k in source) out[k] = source[k];
  return out;
}

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { SuiteCrmClient } from "../src/client";
import { loadConfig } from "../src/config";
import { ConfigError } from "../src/core/errors";
import { Redactor } from "../src/core/redact";
import { findDuplicateGroups, normalizeName } from "../src/duplicates";
import { registerTools } from "../src/tools";
import { Call, connect, fakeFetch, json, text } from "./helpers";

// Invented CRM and credentials; the fake fetch only allows *.test hosts.
const ENV = { SUITECRM_URL: "https://crm.test", SUITECRM_USERNAME: "api", SUITECRM_PASSWORD: "fake-pass-1" };

interface Rest {
  method: string;
  data: Record<string, unknown>;
  keys: string[];
}

function rest(call: Call): Rest {
  const form = new URLSearchParams(String(call.body));
  const data = JSON.parse(form.get("rest_data") ?? "{}") as Record<string, unknown>;
  return { method: form.get("method") ?? "", data, keys: Object.keys(data) };
}

const FIELDS = {
  module_name: "Accounts",
  table_name: "accounts",
  module_fields: {
    id: { name: "id" },
    name: { name: "name", type: "name", label: "Name" },
    phone_office: { name: "phone_office", type: "phone" },
    acct_no_c: { name: "acct_no_c", type: "varchar" },
  },
  link_fields: { contacts: { name: "contacts", module: "Contacts", relationship: "accounts_contacts" } },
};

type Handler = (r: Rest) => unknown;

async function setup(env: Record<string, string>, handlers: Record<string, Handler>) {
  const config = loadConfig({ ...ENV, ...env });
  const redactor = new Redactor();
  const seen: Rest[] = [];
  const fake = fakeFetch([
    (c) => {
      const r = rest(c);
      seen.push(r);
      if (r.method === "login") return json({ id: "sess-1" });
      if (r.method === "get_module_fields") return json(FIELDS);
      const handler = handlers[r.method];
      return handler ? json(handler(r)) : json({ name: "Not handled", number: 999, description: r.method });
    },
  ]);
  const client = new SuiteCrmClient(config, redactor, fake.fetch);
  const server = new McpServer({ name: "t", version: "0" });
  registerTools({ server, redactor, allowWrites: config.allowWrites }, client);
  return { mcp: await connect(server), seen };
}

const list = (rows: Array<Record<string, string>>) => ({
  result_count: rows.length,
  total_count: rows.length,
  next_offset: rows.length,
  entry_list: rows.map((r) => ({
    id: r.id,
    module_name: "Accounts",
    name_value_list: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { name: k, value: v }])),
  })),
});

test("config normalises the endpoint and refuses plain http to remote hosts", () => {
  assert.equal(loadConfig({ ...ENV, SUITECRM_URL: "https://crm.test/service/v4_1/rest.php" }).endpoint, "https://crm.test/service/v4_1/rest.php");
  assert.throws(() => loadConfig({ ...ENV, SUITECRM_URL: "http://crm.example.com" }), ConfigError);
  assert.equal(loadConfig(ENV).allowWrites, false);
});

test("login sends the MD5 of a plain password and every call puts the session first", async () => {
  const { mcp, seen } = await setup({}, { get_entry_list: () => list([]) });
  await mcp.callTool({ name: "suitecrm_search_records", arguments: { module: "Accounts" } });
  const login = seen.find((r) => r.method === "login");
  assert.equal((login?.data.user_auth as { password: string }).password, createHash("md5").update("fake-pass-1").digest("hex"));
  for (const r of seen.filter((x) => x.method !== "login")) assert.equal(r.keys[0], "session", r.method);
  const entryList = seen.find((r) => r.method === "get_entry_list");
  assert.deepEqual(entryList?.keys, [
    "session",
    "module_name",
    "query",
    "order_by",
    "offset",
    "select_fields",
    "link_name_to_fields_array",
    "max_results",
    "deleted",
    "favorites",
  ]);
});

test("an expired session triggers exactly one new login", async () => {
  let first = true;
  const { mcp, seen } = await setup({}, {
    get_entry: () => {
      if (first) {
        first = false;
        return { name: "Invalid Session ID", number: 11, description: "The session ID is invalid" };
      }
      return list([{ id: "a1", name: "Acme" }]);
    },
  });
  const res = await mcp.callTool({ name: "suitecrm_get_record", arguments: { module: "Accounts", id: "a1" } });
  assert.match(text(res), /"found": true/);
  assert.equal(seen.filter((r) => r.method === "login").length, 2);
});

test("structured filters are escaped and use the custom table for _c fields", async () => {
  const { mcp, seen } = await setup({}, { get_entry_list: () => list([]) });
  await mcp.callTool({
    name: "suitecrm_search_records",
    arguments: {
      module: "Accounts",
      filters: [
        { field: "name", op: "contains", value: "O'Brien" },
        { field: "acct_no_c", op: "equals", value: "77" },
      ],
    },
  });
  const query = String(seen.find((r) => r.method === "get_entry_list")?.data.query);
  assert.equal(query, "accounts.name LIKE '%O''Brien%' AND accounts_cstm.acct_no_c = '77'");
});

test("unknown fields and unsafe raw conditions are refused before any search", async () => {
  const { mcp, seen } = await setup({}, { get_entry_list: () => list([]) });
  const unknown = await mcp.callTool({
    name: "suitecrm_search_records",
    arguments: { module: "Accounts", filters: [{ field: "nope", op: "equals", value: "x" }] },
  });
  const unsafe = await mcp.callTool({ name: "suitecrm_search_records", arguments: { module: "Accounts", where: "1=1; DROP TABLE accounts" } });
  assert.equal(unknown.isError, true);
  assert.equal(unsafe.isError, true);
  assert.equal(seen.filter((r) => r.method === "get_entry_list").length, 0);
});

test("email lookup goes through the email tables with the upper-cased address", async () => {
  const { mcp, seen } = await setup({}, { get_entry_list: () => list([]) });
  await mcp.callTool({ name: "suitecrm_find_by_email", arguments: { email: "Person@Example.com", modules: ["Accounts"] } });
  const query = String(seen.find((r) => r.method === "get_entry_list")?.data.query);
  assert.match(query, /email_addr_bean_rel/);
  assert.match(query, /email_address_caps = 'PERSON@EXAMPLE.COM'/);
});

test("read-only server has no save tool; save dry run never calls set_entry", async () => {
  const ro = await setup({}, {});
  assert.ok(!(await ro.mcp.listTools()).tools.some((t) => t.name === "suitecrm_save_record"));

  const { mcp, seen } = await setup({ SUITECRM_ALLOW_WRITES: "true" }, { get_entry: () => list([{ id: "a1", name: "Old" }]) });
  const res = await mcp.callTool({ name: "suitecrm_save_record", arguments: { module: "Accounts", id: "a1", fields: { name: "New" } } });
  assert.match(text(res), /"dry_run": true/);
  assert.equal(seen.filter((r) => r.method === "set_entry").length, 0);
});

test("save sends only changed fields, id first, and verifies by reading back", async () => {
  const record: Record<string, string> = { id: "a1", name: "Old", phone_office: "555" };
  const { mcp, seen } = await setup({ SUITECRM_ALLOW_WRITES: "true" }, {
    get_entry: () => list([record]),
    set_entry: (r) => {
      for (const { name, value } of r.data.name_value_list as Array<{ name: string; value: string }>) record[name] = value;
      return { id: "a1" };
    },
  });
  const res = await mcp.callTool({
    name: "suitecrm_save_record",
    arguments: { module: "Accounts", id: "a1", fields: { name: "New", phone_office: "555" }, dry_run: false },
  });
  const set = seen.find((r) => r.method === "set_entry");
  assert.deepEqual(set?.data.name_value_list, [
    { name: "id", value: "a1" },
    { name: "name", value: "New" },
  ]);
  assert.match(text(res), /Saved and verified/);
});

test("save refuses deleted and unknown fields", async () => {
  const { mcp } = await setup({ SUITECRM_ALLOW_WRITES: "true" }, {});
  for (const fields of [{ deleted: "1" }, { not_a_field: "x" }]) {
    const res = await mcp.callTool({ name: "suitecrm_save_record", arguments: { module: "Accounts", fields, dry_run: false } });
    assert.equal(res.isError, true);
  }
});

test("errors never contain the password", async () => {
  const { mcp } = await setup({}, { get_entry: () => ({ name: "Boom", number: 40, description: "bad fake-pass-1" }) });
  const out = text(await mcp.callTool({ name: "suitecrm_get_record", arguments: { module: "Accounts", id: "a1" } }));
  assert.ok(!out.includes("fake-pass-1"));
});

test("name normalisation and duplicate grouping", () => {
  assert.equal(normalizeName("ACME  Inc.", "strict"), "acme inc.");
  assert.equal(normalizeName("Smith &amp;amp; Sons *CLOSED*", "loose"), "smith and sons");
  assert.equal(normalizeName("Smith and Sons, LLC", "core"), "smith and sons");
  const groups = findDuplicateGroups(
    [
      { id: "1", name: "Smith & Sons", number: "100" },
      { id: "2", name: "smith and sons", number: "100" },
      { id: "3", name: "Other Shop", number: "100" },
      { id: "4", name: "Smith & Sons", number: "200" },
      { id: "5", name: "Accounts", number: "100" },
    ],
    "loose",
  );
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].records.map((r) => r.id).sort(), ["1", "2"]);
});

// Read-only duplicate-account analysis. A group needs the same account number AND the same
// normalised name, so a shared number alone never groups two different businesses.

export type MatchLevel = "strict" | "loose" | "core";

const PLACEHOLDER_NAMES = new Set(["", "leads", "lead", "contacts", "contact", "accounts", "account", "prospects", "untitled", "none", "n/a", "na"]);
const LEGAL_SUFFIX = /\b(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|sa|plc|gmbh|group|the)\.?$/i;

function decodeEntities(value: string): string {
  let out = value;
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(/&amp;/gi, "&")
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&quot;/gi, '"')
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&nbsp;/gi, " ");
    if (next === out) break;
    out = next;
  }
  return out;
}

export function normalizeName(name: string, level: MatchLevel): string {
  let out = name.toLowerCase().replace(/\s+/g, " ").trim();
  if (level === "strict") return out;
  out = decodeEntities(out)
    .replace(/[*@#$]+/g, " ")
    .replace(/\(?\s*(acct\.?|account)\s+closed\s*\)?/g, " ")
    .replace(/\bclosed\b/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (level === "core") {
    let prev: string;
    do {
      prev = out;
      out = out.replace(LEGAL_SUFFIX, "").trim();
    } while (out !== prev && out);
  }
  return out;
}

export function isPlaceholderName(name: string): boolean {
  return PLACEHOLDER_NAMES.has(name.toLowerCase().trim());
}

export interface AccountRow {
  id: string;
  name: string;
  number: string;
  date_modified?: string;
}

export interface DuplicateGroup {
  account_number: string;
  normalized_name: string;
  records: AccountRow[];
}

export function findDuplicateGroups(rows: AccountRow[], level: MatchLevel, includePlaceholders = false): DuplicateGroup[] {
  const groups = new Map<string, DuplicateGroup>();
  for (const row of rows) {
    const number = row.number.trim();
    if (!number) continue;
    if (!includePlaceholders && isPlaceholderName(row.name)) continue;
    const normalized = normalizeName(row.name, level);
    const key = `${number.toLowerCase()}\u0000${normalized}`;
    const group = groups.get(key) ?? { account_number: number, normalized_name: normalized, records: [] };
    group.records.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].filter((g) => g.records.length > 1).sort((a, b) => b.records.length - a.records.length);
}

/** Field-by-field comparison of two or more records of the same module. */
export function compareRecords(records: Array<Record<string, unknown>>, ignore: Set<string>): { differing: Record<string, unknown[]>; identical: string[] } {
  const fields = new Set<string>();
  for (const r of records) for (const k of Object.keys(r)) if (!ignore.has(k)) fields.add(k);
  const differing: Record<string, unknown[]> = {};
  const identical: string[] = [];
  for (const field of [...fields].sort()) {
    const values = records.map((r) => r[field] ?? "");
    if (values.every((v) => String(v) === String(values[0]))) {
      if (String(values[0]) !== "") identical.push(field);
    } else {
      differing[field] = values;
    }
  }
  return { differing, identical };
}

export const IDENTITY_FIELDS = new Set([
  "id",
  "date_entered",
  "date_modified",
  "modified_user_id",
  "modified_by_name",
  "created_by",
  "created_by_name",
  "deleted",
]);

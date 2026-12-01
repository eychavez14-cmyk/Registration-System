import { test } from "node:test";
import assert from "node:assert/strict";
import { findDuplicates } from "./duplicates.ts";
import { defaultConfig } from "./defaults.ts";
import type { Registration } from "./types.ts";

const cfg = defaultConfig();
const [senior] = cfg.fees.items;

const reg = (id: string, o: { mobile?: string; email?: string; people?: string[]; hash?: string; status?: Registration["status"] }): Registration => ({
  id, event_id: "e", ref_code: `REG-${id}`, status: o.status ?? "pending", total: 600, receipt_path: o.hash ? `e/${id}.jpg` : null, receipt_hash: o.hash ?? null,
  admin_note: null, created_at: "", checkin: {}, pending_change: null, fees: { [senior.id]: 1 },
  answers: { first_name: "Reg", last_name: id, mobile: o.mobile ?? `0917000000${id.charCodeAt(0) % 10}`, email: o.email ?? `${id}@x.test` },
  attendees: (o.people ?? [`Person ${id}`]).map((full_name) => ({ item: senior.id, answers: { full_name } })),
});

const kinds = (m: Map<string, { kind: string; others: Registration[] }[]>, id: string) => (m.get(id) ?? []).map((x) => `${x.kind}:${x.others.map((o) => o.id).join(",")}`);

test("same receipt file is flagged first, on both registrations", () => {
  const m = findDuplicates(cfg, [reg("A", { hash: "abc", people: ["Ana Cruz"] }), reg("B", { hash: "abc", people: ["Ana  CRUZ"] }), reg("C", { hash: "zzz" })]);
  assert.deepEqual(kinds(m, "A"), ["receipt:B", "name:B"]);
  assert.deepEqual(kinds(m, "B"), ["receipt:A", "name:A"]);
  assert.equal(m.has("C"), false);
});

test("same mobile in different formats and same email (any case) match", () => {
  const m = findDuplicates(cfg, [reg("A", { mobile: "0917 123 4567" }), reg("B", { mobile: "+63 917-123-4567" }), reg("C", { email: "Pat@X.test" }), reg("D", { email: " pat@x.test" })]);
  assert.deepEqual(kinds(m, "A"), ["contact:B"]);
  assert.deepEqual(kinds(m, "C"), ["contact:D"]);
});

test("rejected registrations and one person listed twice in the same registration are not flagged", () => {
  const m = findDuplicates(cfg, [reg("A", { hash: "abc" }), reg("B", { hash: "abc", status: "rejected" }), reg("C", { people: ["Lito", "Lito"] })]);
  assert.equal(m.size, 0);
});

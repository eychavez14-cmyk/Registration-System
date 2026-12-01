import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLines, choiceFields, choiceKey, filterLines, fixCase, groupLines, isCheckedIn, overTime, sortLines, statusTotals, sumAmount } from "./report.ts";
import { defaultConfig } from "./defaults.ts";
import type { Registration } from "./types.ts";

const cfg = defaultConfig();
const [senior, regular] = cfg.fees.items; // 600, 800
cfg.sections[0].fields.push({ id: "section", label: "Section", type: "select", required: false, options: ["Section 1", "Section 2"] });
cfg.attendees.fields.push({ id: "gender", label: "Gender", type: "radio", required: false, options: ["Male", "Female"] });

const reg = (id: string, status: Registration["status"], section: string, people: [string, string, string][], total: number): Registration => ({
  id, event_id: "e", ref_code: `REG-${id}`, status, total, receipt_path: null, admin_note: null, created_at: "", checkin: {}, pending_change: null,
  answers: { first_name: "Reg", last_name: id, section },
  fees: people.reduce((f, [item]) => ({ ...f, [item]: (f[item] ?? 0) + 1 }), {} as Record<string, number>),
  attendees: people.map(([item, full_name, gender]) => ({ item, answers: { full_name, gender } })),
});

const regs = [
  reg("A", "confirmed", "Section 1", [[senior.id, "Lola", "Female"], [regular.id, "Ben", "Male"]], 1400),
  reg("B", "pending", "Section 2", [[regular.id, "Carla", "Female"]], 800),
  reg("C", "rejected", "Section 1", [[regular.id, "Dan", "Male"]], 800),
];

test("one line per delegate, amounts add up to what each registration paid", () => {
  const lines = buildLines(cfg, regs);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines.filter((l) => l.reg.id === "A").map((l) => [l.person, l.category, l.amount]), [["Lola", "Senior/PWD", 600], ["Ben", "Regular Delegate", 800]]);
  assert.equal(sumAmount(lines), 3000);
  assert.equal(sumAmount(lines, "confirmed"), 1400);
});

test("amounts follow the real total even if prices changed after registering", () => {
  const discounted = reg("D", "confirmed", "Section 1", [[senior.id, "X", "Male"], [regular.id, "Y", "Male"]], 700); // paid half
  assert.deepEqual(buildLines(cfg, [discounted]).map((l) => l.amount), [300, 400]);
});

test("filters on registration and delegate dropdowns", () => {
  const lines = buildLines(cfg, regs);
  const keys = choiceFields(cfg).map(choiceKey);
  assert.deepEqual(keys, ["reg:section", "att:gender"]);
  assert.equal(filterLines(lines, cfg, { "reg:section": "Section 1" }).length, 3);
  assert.deepEqual(filterLines(lines, cfg, { "reg:section": "Section 1", "att:gender": "Female" }).map((l) => l.person), ["Lola"]);
});

test("status totals count people, registrations and money separately", () => {
  const t = statusTotals(buildLines(cfg, regs));
  assert.deepEqual(t.confirmed, { people: 2, registrations: 1, amount: 1400 });
  assert.deepEqual(t.pending, { people: 1, registrations: 1, amount: 800 });
  assert.deepEqual(t.rejected, { people: 1, registrations: 1, amount: 800 });
});

test("check-in is per person", () => {
  const a = { ...regs[0], checkin: { "1": "2026-12-03T08:00:00Z" } };
  assert.deepEqual(buildLines(cfg, [a]).map(isCheckedIn), [false, true]);
});

test("over time: per day with empty days filled, weekly past 60 days", () => {
  const at = (r: Registration, created_at: string) => ({ ...r, created_at });
  const daily = overTime(buildLines(cfg, [at(regs[0], "2026-11-01T10:00:00"), at(regs[1], "2026-11-03T10:00:00"), at(regs[2], "2026-11-03T15:00:00")]));
  assert.equal(daily.unit, "day");
  assert.deepEqual(daily.buckets, [
    { day: "2026-11-01", people: 2, registrations: 1 },
    { day: "2026-11-02", people: 0, registrations: 0 },
    { day: "2026-11-03", people: 2, registrations: 2 },
  ]);
  const weekly = overTime(buildLines(cfg, [at(regs[0], "2026-09-02T10:00:00"), at(regs[1], "2026-11-20T10:00:00")]));
  assert.equal(weekly.unit, "week");
  assert.equal(weekly.buckets[0].day, "2026-08-31"); // Monday of that week
  assert.equal(weekly.buckets.reduce((s, b) => s + b.people, 0), 3);
});

test("groups by category or dropdown, in the event's order, with totals", () => {
  const ok = buildLines(cfg, regs).filter((l) => l.reg.status !== "rejected");
  assert.deepEqual(groupLines(ok, cfg, "category").map((g) => [g.name, g.people, g.amount]), [["Senior/PWD", 1, 600], ["Regular Delegate", 2, 1600]]);
  assert.deepEqual(groupLines(ok, cfg, "att:gender").map((g) => [g.name, g.people, g.registrations]), [["Male", 1, 1], ["Female", 2, 2]]);
});

test("report sort: name A–Z (any case), registration number, date both ways", () => {
  const at = (r: Registration, created_at: string) => ({ ...r, created_at });
  const lines = buildLines(cfg, [at(regs[1], "2026-11-02T10:00:00Z"), at(regs[0], "2026-11-03T10:00:00Z"), at(regs[2], "2026-11-01T10:00:00Z")]);
  assert.deepEqual(sortLines(lines, "name").map((l) => l.person), ["Ben", "Carla", "Dan", "Lola"]);
  assert.deepEqual(sortLines(lines, "ref").map((l) => l.reg.ref_code), ["REG-A", "REG-A", "REG-B", "REG-C"]);
  assert.deepEqual(sortLines(lines, "date").map((l) => l.person), ["Dan", "Carla", "Lola", "Ben"]);
  assert.deepEqual(sortLines(lines, "date-desc").map((l) => l.person), ["Lola", "Ben", "Carla", "Dan"]);
});

test("report text case: names and church names look the same however they were typed", () => {
  assert.equal(fixCase("SERAFIN EVANGELISTA", "title"), "Serafin Evangelista");
  assert.equal(fixCase("angela racel ferrera", "title"), "Angela Racel Ferrera");
  assert.equal(fixCase("juan dela cruz-santos III", "title"), "Juan Dela Cruz-Santos III");
  assert.equal(fixCase("ANA REYES", "title"), "Ana Reyes"); // names: short caps words are not kept
  assert.equal(fixCase("UPC TAYTAY", "title", true), "UPC Taytay");
  assert.equal(fixCase("Upc 13", "title", true), "UPC 13");
  assert.equal(fixCase("Upcwmi Lemery AND Agoncillo", "title", true), "UPCWMI Lemery And Agoncillo");
  assert.equal(fixCase("CFC Salinas 1", "title", true), "CFC Salinas 1");
  assert.equal(fixCase("Ñino o'brien", "title"), "Ñino O'brien");
  assert.equal(fixCase("Juan", "upper"), "JUAN");
  assert.equal(fixCase("jUaN", "asis"), "jUaN");
});

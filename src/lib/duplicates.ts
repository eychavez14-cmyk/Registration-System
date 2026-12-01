import type { EventConfig, Registration } from "./types";

// Possible duplicates, for staff to review (nothing is blocked): the same receipt file, the same email or
// mobile number, or the same person's name on two registrations. Rejected registrations are left out.
export type MatchKind = "receipt" | "contact" | "name";
export type Match = { kind: MatchKind; label: string; others: Registration[] };

const clean = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase().replace(/\s+/g, " ") : "");

function keys(config: EventConfig, r: Registration): [MatchKind, string, string][] {
  const out: [MatchKind, string, string][] = [];
  if (r.receipt_hash) out.push(["receipt", `r:${r.receipt_hash}`, "Same receipt file"]);
  for (const f of config.sections.flatMap((s) => s.fields)) {
    const v = r.answers[f.id];
    if (typeof v !== "string" || !v.trim()) continue;
    if (f.type === "email") out.push(["contact", `e:${clean(v)}`, `Same email (${v.trim()})`]);
    const digits = v.replace(/\D/g, "").slice(-10); // 0917…, +63917… and 917… are the same number
    if (f.type === "tel" && digits.length >= 7) out.push(["contact", `p:${digits}`, `Same mobile number (${v.trim()})`]);
  }
  // People: each delegate's name, or the registrant's name when there's no delegate list.
  const textIds = config.attendees.fields.filter((f) => f.type === "text").map((f) => f.id);
  const names = r.attendees?.length
    ? r.attendees.map((a) => textIds.map((id) => a.answers[id]).filter((x) => typeof x === "string" && x.trim()).join(" "))
    : [[r.answers.first_name, r.answers.last_name].filter((x) => typeof x === "string" && x.trim()).join(" ")];
  for (const n of new Set(names.map(clean).filter((n) => n.length >= 3))) out.push(["name", `n:${n}`, `Same name (${n.replace(/\b\w/g, (c) => c.toUpperCase())})`]);
  return out;
}

// Registration id → its possible duplicates, strongest reason (same receipt) first.
export function findDuplicates(config: EventConfig, regs: Registration[]): Map<string, Match[]> {
  const active = regs.filter((r) => r.status !== "rejected");
  const groups = new Map<string, { kind: MatchKind; label: string; regs: Registration[] }>();
  for (const r of active)
    for (const [kind, key, label] of keys(config, r)) {
      const g = groups.get(key) ?? { kind, label, regs: [] };
      if (!g.regs.includes(r)) g.regs.push(r);
      groups.set(key, g);
    }
  const out = new Map<string, Match[]>();
  const order: MatchKind[] = ["receipt", "contact", "name"];
  for (const g of groups.values()) {
    if (g.regs.length < 2) continue;
    for (const r of g.regs) out.set(r.id, [...(out.get(r.id) ?? []), { kind: g.kind, label: g.label, others: g.regs.filter((x) => x !== r) }]);
  }
  for (const ms of out.values()) ms.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return out;
}

import type { EventConfig, Registration } from "./types";

// Possible duplicates, for staff to review (nothing is blocked). Strongest sign first: the same delegate name,
// then the same receipt file, then the same email or mobile number. Rejected registrations are left out, and so are
// pairs staff marked "not a duplicate" (stored on both registrations in dup_cleared).
export type MatchKind = "name" | "receipt" | "contact";
export type Match = { kind: MatchKind; label: string; others: Registration[] };
export const ORDER: MatchKind[] = ["name", "receipt", "contact"];

const clean = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase().replace(/\s+/g, " ") : "");
export const cleared = (a: Registration, b: Registration) => !!(a.dup_cleared?.includes(b.id) || b.dup_cleared?.includes(a.id));

function keys(config: EventConfig, r: Registration): [MatchKind, string, string][] {
  const out: [MatchKind, string, string][] = [];
  // People: each delegate's name, or the registrant's name when there's no delegate list.
  const textIds = config.attendees.fields.filter((f) => f.type === "text").map((f) => f.id);
  const names = r.attendees?.length
    ? r.attendees.map((a) => textIds.map((id) => a.answers[id]).filter((x) => typeof x === "string" && x.trim()).join(" "))
    : [[r.answers.first_name, r.answers.last_name].filter((x) => typeof x === "string" && x.trim()).join(" ")];
  for (const n of new Set(names.map(clean).filter((n) => n.length >= 3))) out.push(["name", `n:${n}`, `Same delegate name (${n.replace(/\b\w/g, (c) => c.toUpperCase())})`]);
  if (r.receipt_hash) out.push(["receipt", `r:${r.receipt_hash}`, "Same receipt file"]);
  for (const f of config.sections.flatMap((s) => s.fields)) {
    const v = r.answers[f.id];
    if (typeof v !== "string" || !v.trim()) continue;
    if (f.type === "email") out.push(["contact", `e:${clean(v)}`, `Same email (${v.trim()})`]);
    const digits = v.replace(/\D/g, "").slice(-10); // 0917…, +63917… and 917… are the same number
    if (f.type === "tel" && digits.length >= 7) out.push(["contact", `p:${digits}`, `Same mobile number (${v.trim()})`]);
  }
  return out;
}

// Registration id → its possible duplicates, strongest reason first.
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
  for (const g of groups.values())
    for (const r of g.regs) {
      const others = g.regs.filter((x) => x !== r && !cleared(r, x));
      if (others.length) out.set(r.id, [...(out.get(r.id) ?? []), { kind: g.kind, label: g.label, others }]);
    }
  for (const ms of out.values()) ms.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return out;
}

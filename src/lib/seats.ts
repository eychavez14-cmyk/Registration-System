import type { SupabaseClient } from "@supabase/supabase-js";
import type { FeeItem } from "./types";

// Available slots per fee category. Pending and confirmed registrations hold their slots (a payment being checked
// keeps its place); rejected ones give them back.
export function seatsTaken(regs: { fees: Record<string, number> | null; status: string }[]): Record<string, number> {
  const taken: Record<string, number> = {};
  for (const r of regs) if (r.status !== "rejected") for (const [id, q] of Object.entries(r.fees ?? {})) taken[id] = (taken[id] ?? 0) + (Number(q) || 0);
  return taken;
}

// Slots left per category; null = no limit set.
export const seatsLeft = (items: FeeItem[], taken: Record<string, number>): Record<string, number | null> =>
  Object.fromEntries(items.map((i) => [i.id, i.capacity == null ? null : Math.max(0, i.capacity - (taken[i.id] ?? 0))]));

// Why a request doesn't fit (first category that's over), or null when it does.
export function overCapacity(items: FeeItem[], fees: Record<string, number>, left: Record<string, number | null>): string | null {
  for (const i of items) {
    const want = fees[i.id] ?? 0, l = left[i.id];
    if (want > 0 && l != null && want > l) return l === 0 ? `${i.label} is sold out.` : `Only ${l} ${i.label} slot${l === 1 ? "" : "s"} left.`;
  }
  return null;
}

// Slots left for an event, counted from the database (paged: Supabase returns at most 1000 rows per request).
// exceptRef leaves one registration out (to re-check a just-saved one against everyone else).
export async function fetchSeatsLeft(db: SupabaseClient, eventId: string, items: FeeItem[], exceptRef?: string): Promise<Record<string, number | null>> {
  if (!items.some((i) => i.capacity != null)) return seatsLeft(items, {});
  const rows: { fees: Record<string, number> | null; status: string }[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from("registrations").select("fees, status").eq("event_id", eventId);
    if (exceptRef) q = q.neq("ref_code", exceptRef);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return seatsLeft(items, seatsTaken(rows));
  }
}

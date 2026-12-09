import "server-only";
import { serviceDb } from "./supabase/server";
import type { Role } from "./staff";

export type Staff = { id: string; role: Role; eventIds: string[] };

// Who is calling (from the Bearer token), their role and (for moderators) the events they may open; null if not staff.
export async function getStaff(req: Request): Promise<Staff | null> {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  const db = serviceDb();
  const { data } = await db.auth.getUser(token);
  if (!data.user) return null;
  const { data: row } = await db.from("admins").select("*").eq("user_id", data.user.id).maybeSingle();
  return row ? { id: data.user.id, role: row.role ?? "admin", eventIds: row.event_ids ?? [] } : null; // rows from before roles existed are admins
}

// Admins open every event; moderators only the ones an admin gave them (same rule as the database's can_see_event).
export const canSeeEvent = (staff: Staff, eventId: string) => staff.role === "admin" || staff.eventIds.includes(eventId);

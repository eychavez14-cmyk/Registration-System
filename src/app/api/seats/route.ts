import { serviceDb } from "@/lib/supabase/server";
import { withDefaults } from "@/lib/defaults";
import { fetchSeatsLeft } from "@/lib/seats";

// Live "slots left" per fee category for the public form (counts only; null = no limit).
export async function GET(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug") ?? "";
  const db = serviceDb();
  const { data: event } = await db.from("events").select("id, config").eq("slug", slug).eq("is_published", true).maybeSingle();
  if (!event) return Response.json({ error: "Event not found" }, { status: 404 });
  const left = await fetchSeatsLeft(db, event.id, withDefaults(event.config).fees.items);
  return Response.json({ left }, { headers: { "cache-control": "no-store" } });
}

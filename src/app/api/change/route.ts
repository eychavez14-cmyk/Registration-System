import { serviceDb } from "@/lib/supabase/server";
import { canSeeEvent, getStaff } from "@/lib/staffServer";
import { withDefaults } from "@/lib/defaults";
import { adminConfig, makeRefCode, validateSubmission } from "@/lib/validate";
import type { EventRow, Registration } from "@/lib/types";
import { notifyRegistrant } from "@/lib/mailer";
import { receiptHash } from "@/lib/receipts";

// Staff (admins and moderators) approve or reject a registrant's pending edit; admins can also edit a registration directly ("set").
// Runs server-side because the browser may not write answers directly (only status/note/check-in).
export async function POST(req: Request) {
  const staff = await getStaff(req);
  if (!staff) return Response.json({ error: "Not allowed" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const { registrationId, action } = body;
  const db = serviceDb();
  // Total: what the prices add up to, unless the admin typed a different amount (discount, partial payment...).
  const amountOf = (computed: number) => (body.total == null ? computed : Number(body.total));

  // Admins add a registration from the dashboard (walk-ins, cash payments...). Works even when the public form is closed;
  // no receipt is needed. Same checks as the public form.
  if (action === "create") {
    if (staff.role !== "admin") return Response.json({ error: "Only admins can add registrations" }, { status: 403 });
    const { data: event } = await db.from("events").select("*").eq("id", body.eventId ?? "").maybeSingle<EventRow>();
    if (!event) return Response.json({ error: "Event not found" }, { status: 404 });
    const config = withDefaults(event.config);
    const v = validateSubmission(adminConfig(config), body.answers, body.fees, body.attendees);
    if (Object.keys(v.errors).length) return Response.json({ error: "Please fix the highlighted fields", errors: v.errors }, { status: 400 });
    const total = amountOf(v.total);
    if (!Number.isFinite(total) || total < 0) return Response.json({ error: "Amount must be 0 or more" }, { status: 400 });
    const status = body.status === "pending" ? "pending" : "confirmed";
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await db.from("registrations")
        .insert({ event_id: event.id, ref_code: makeRefCode(), status, answers: v.answers, fees: v.fees, attendees: v.attendees, total: Math.round(total * 100) / 100 })
        .select("*").single<Registration>();
      if (error?.code === "23505") continue; // ref_code collision: try another
      if (error) return Response.json({ error: error.message }, { status: 500 });
      const email = body.notify ? await notifyRegistrant(status === "confirmed" ? "confirmed" : "received", { ...event, config }, data, new URL(req.url).origin) : null;
      return Response.json({ registration: data, emailedTo: email?.sent ? email.to : null, emailError: email && !email.sent ? email.reason : null });
    }
    return Response.json({ error: "Could not save the registration, please try again" }, { status: 500 });
  }

  const { data: reg } = await db.from("registrations").select("*").eq("id", registrationId ?? "").maybeSingle<Registration>();
  if (!reg || !canSeeEvent(staff, reg.event_id)) return Response.json({ error: "Registration not found" }, { status: 404 });

  // Staff mark a pair as "not a duplicate" (or undo it). Stored on both registrations so either side clears the warning.
  if (action === "not-duplicate" || action === "duplicate-undo") {
    const { data: other } = await db.from("registrations").select("id, event_id, dup_cleared").eq("id", body.otherId ?? "").maybeSingle<Registration>();
    if (!other || other.event_id !== reg.event_id || other.id === reg.id) return Response.json({ error: "Registration not found" }, { status: 404 });
    const mark = (list: string[] | null | undefined, id: string) => (action === "not-duplicate" ? [...new Set([...(list ?? []), id])] : (list ?? []).filter((x) => x !== id));
    const [a, b] = await Promise.all([
      db.from("registrations").update({ dup_cleared: mark(reg.dup_cleared, other.id) }).eq("id", reg.id).select("*").single(),
      db.from("registrations").update({ dup_cleared: mark(other.dup_cleared, reg.id) }).eq("id", other.id).select("*").single(),
    ]);
    if (a.error || b.error) return Response.json({ error: (a.error ?? b.error)!.message }, { status: 500 });
    return Response.json({ registrations: [a.data, b.data] });
  }

  if (action === "set") {
    if (staff.role !== "admin") return Response.json({ error: "Only admins can edit registrations" }, { status: 403 });
    const { data: event } = await db.from("events").select("config").eq("id", reg.event_id).single();
    const v = validateSubmission(adminConfig(withDefaults(event?.config ?? {})), body.answers, body.fees, body.attendees);
    if (Object.keys(v.errors).length) return Response.json({ error: "Please fix the highlighted fields", errors: v.errors }, { status: 400 });
    const total = amountOf(v.total);
    if (!Number.isFinite(total) || total < 0) return Response.json({ error: "Amount must be 0 or more" }, { status: 400 });
    const { data, error } = await db.from("registrations")
      .update({ answers: v.answers, fees: v.fees, attendees: v.attendees, total: Math.round(total * 100) / 100 })
      .eq("id", reg.id).select("*").single();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ registration: data });
  }

  if (!reg.pending_change) return Response.json({ error: "There's no pending edit on this registration" }, { status: 400 });
  if (action !== "approve" && action !== "reject") return Response.json({ error: "Unknown action" }, { status: 400 });

  const newReceipt = reg.pending_change.receipt_path;
  // A replacement receipt gets its own fingerprint (null if the download fails), for the duplicate-receipt check.
  const newFile = action === "approve" && newReceipt ? (await db.storage.from("receipts").download(newReceipt)).data : null;
  const patch = action === "approve"
    ? { answers: reg.pending_change.answers, attendees: reg.pending_change.attendees, pending_change: null, ...(newReceipt && { receipt_path: newReceipt, receipt_hash: newFile ? await receiptHash(newFile) : null }) }
    : { pending_change: null };
  const { data, error } = await db.from("registrations").update(patch).eq("id", reg.id).select("*").single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  // Tidy storage only after the database change succeeded: approve drops the old file, reject drops the unused new one.
  const unused = action === "approve" ? newReceipt && reg.receipt_path : newReceipt;
  if (unused) await db.storage.from("receipts").remove([unused]);
  return Response.json({ registration: data });
}

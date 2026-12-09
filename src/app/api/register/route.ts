import { serviceDb } from "@/lib/supabase/server";
import { makeRefCode, validateSubmission } from "@/lib/validate";
import type { EventRow } from "@/lib/types";
import { withDefaults } from "@/lib/defaults";
import { notifyRegistrant } from "@/lib/mailer";
import { checkReceipt, receiptHash } from "@/lib/receipts";
import { fetchSeatsLeft, overCapacity } from "@/lib/seats";

// shortcut: no rate limiting or captcha; add Vercel Firewall rules or Turnstile if spam shows up.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: "Invalid request" }, { status: 400 });

  const db = serviceDb();
  const { data: event } = await db.from("events").select("*").eq("slug", body.slug).eq("is_published", true).maybeSingle<EventRow>();
  if (!event) return Response.json({ error: "Event not found" }, { status: 404 });
  if (!event.is_open) return Response.json({ error: "Registration is closed" }, { status: 403 });

  const config = withDefaults(event.config);
  const v = validateSubmission(config, body.answers, body.fees, body.attendees);
  if (Object.keys(v.errors).length) return Response.json({ error: "Please fix the highlighted fields", errors: v.errors }, { status: 400 });

  // Limited slots: refuse what no longer fits (the form shows "slots left", but someone may have taken them meanwhile).
  const items = config.fees.items;
  const limited = items.some((i) => i.capacity != null);
  if (limited) {
    const left = await fetchSeatsLeft(db, event.id, items);
    const full = overCapacity(items, v.fees, left);
    if (full) return Response.json({ error: full, left }, { status: 409 });
  }

  let receipt: string | null = null;
  const needsProof = config.payment.enabled && config.payment.requireProof && v.total > 0;
  if (typeof body.receiptPath === "string" && body.receiptPath) {
    const problem = await checkReceipt(db, event.id, body.receiptPath);
    if (problem) return Response.json({ error: problem }, { status: 400 });
    receipt = body.receiptPath;
  }
  if (needsProof && !receipt) return Response.json({ error: "Please upload your proof of payment" }, { status: 400 });

  // One download serves both the duplicate-receipt fingerprint and the email attachment (best effort: null if it fails).
  const file = receipt ? (await db.storage.from("receipts").download(receipt)).data : null;
  const receipt_hash = file ? await receiptHash(file) : null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const ref_code = makeRefCode();
    const { data: saved, error } = await db.from("registrations").insert({
      event_id: event.id, ref_code, answers: v.answers, fees: v.fees, attendees: v.attendees, total: v.total, receipt_path: receipt, receipt_hash,
    }).select("id").single();
    if (!error) {
      // Re-check after saving: if two people took the last slots at the same moment, undo this one so nothing is overbooked
      // (in a tie both are undone and can simply try again).
      if (limited) {
        const left = await fetchSeatsLeft(db, event.id, items, ref_code);
        const full = overCapacity(items, v.fees, left);
        if (full) {
          await db.from("registrations").delete().eq("id", saved.id);
          return Response.json({ error: full, left }, { status: 409 });
        }
      }
      // Attach the uploaded receipt so the registrant has a copy.
      const attachments = [];
      if (receipt && file) attachments.push({ filename: `receipt-${ref_code}.${receipt.split(".").pop()}`, content: Buffer.from(await file.arrayBuffer()), contentType: file.type });
      // Awaited so serverless hosts don't cut it off; notifyRegistrant never throws.
      const email = await notifyRegistrant("received", { ...event, config }, { ref_code, answers: v.answers, fees: v.fees, attendees: v.attendees, total: v.total, admin_note: null }, new URL(req.url).origin, attachments);
      return Response.json({ ref_code, total: v.total, emailedTo: email.sent ? email.to : null });
    }
    if (error.code !== "23505") break; // only retry on ref_code collision
  }
  return Response.json({ error: "Could not save your registration, please try again" }, { status: 500 });
}

// One-time: fingerprint receipts uploaded before the duplicate-receipt check existed.
// Run after supabase/migrations/20261201000000_receipt_hash.sql:  node --env-file=.env.local scripts/backfill-receipt-hashes.mjs
// Safe to re-run: it only touches registrations that have a receipt but no fingerprint yet.
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: rows, error } = await db.from("registrations").select("id, ref_code, receipt_path").not("receipt_path", "is", null).is("receipt_hash", null);
if (error) throw error;

let done = 0;
for (const r of rows) {
  const { data: file } = await db.storage.from("receipts").download(r.receipt_path);
  if (!file) { console.log(`${r.ref_code}: receipt file missing, skipped`); continue; }
  const receipt_hash = createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
  const { error: e } = await db.from("registrations").update({ receipt_hash }).eq("id", r.id);
  if (e) console.log(`${r.ref_code}: ${e.message}`);
  else done++;
}
console.log(`Fingerprinted ${done} of ${rows.length} receipts.`);

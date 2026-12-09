import { serviceDb } from "@/lib/supabase/server";
import { getStaff } from "@/lib/staffServer";

type Usage = { files: number; bytes: number };
const db = () => serviceDb();

// Total size of every file under a folder (folders are listed recursively; at most 1000 entries per request).
async function folderUsage(bucket: string, prefix = ""): Promise<Usage> {
  const out: Usage = { files: 0, bytes: 0 };
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db().storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (error) throw error;
    for (const f of data) {
      if (f.id) { out.files++; out.bytes += f.metadata?.size ?? 0; continue; } // a file
      const sub = await folderUsage(bucket, prefix ? `${prefix}/${f.name}` : f.name); // a folder
      out.files += sub.files;
      out.bytes += sub.bytes;
    }
    if (data.length < 1000) return out;
  }
}

// Admin-only: file storage per event (receipts live in "receipts/<event id>/") and the shared banners/logos.
export async function GET(req: Request) {
  if ((await getStaff(req))?.role !== "admin") return Response.json({ error: "Only admins can see storage" }, { status: 403 });
  const [{ data: events }, { data: folders, error }] = await Promise.all([
    db().from("events").select("id, title").order("created_at", { ascending: false }),
    db().storage.from("receipts").list("", { limit: 1000 }),
  ]);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const ids = new Set((events ?? []).map((e) => e.id));
  const perEvent = await Promise.all((events ?? []).map(async (e) => ({ id: e.id, title: e.title, ...(await folderUsage("receipts", e.id)) })));
  // Receipt folders of events that no longer exist (or stray files) still take space.
  const other: Usage = { files: 0, bytes: 0 };
  for (const f of folders ?? []) {
    if (ids.has(f.name)) continue;
    const u = f.id ? { files: 1, bytes: f.metadata?.size ?? 0 } : await folderUsage("receipts", f.name);
    other.files += u.files;
    other.bytes += u.bytes;
  }
  return Response.json({ events: perEvent, other, assets: await folderUsage("assets") }, { headers: { "cache-control": "no-store" } });
}

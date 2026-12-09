"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/supabase/browser";
import { input } from "./ui";

type Usage = { files: number; bytes: number };
type Data = { events: (Usage & { id: string; title: string })[]; other: Usage; assets: Usage };

const KEY = "storage-limit-mb"; // the plan limit the admin typed, remembered on this device
const mb = (bytes: number) => bytes / 1048576;
const size = (bytes: number) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(2)} GB` : `${mb(bytes).toFixed(1)} MB`);

// Admin-only: file storage (receipts per event, shared banners/logos) against the Supabase plan's file storage limit.
export function StorageCard() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  // Supabase free plan: 1 GB of file storage. (Only drawn in the browser, after the admin sign-in check.)
  const [limitMb, setLimitMb] = useState(() => { try { return Number(localStorage.getItem(KEY)) || 1024; } catch { return 1024; } });
  useEffect(() => {
    authFetch("/api/storage").then((r) => r.json()).then((d) => (d.error ? setError(d.error) : setData(d)), () => setError("Couldn't load storage"));
  }, []);
  const saveLimit = (v: number) => { setLimitMb(v); try { localStorage.setItem(KEY, String(v)); } catch { /* fine */ } };

  if (error) return <p className="mt-6 text-sm text-red-600">{error}</p>;
  if (!data) return <p className="mt-6 text-sm text-slate-500">Loading storage…</p>;
  const receipts = [...data.events, data.other];
  const used = [...receipts, data.assets].reduce((s, u) => s + u.bytes, 0);
  const receiptCount = receipts.reduce((s, u) => s + u.files, 0);
  const limit = limitMb * 1048576;
  const left = Math.max(0, limit - used);
  const pct = Math.min(100, (used / limit) * 100);
  const avg = receiptCount ? receipts.reduce((s, u) => s + u.bytes, 0) / receiptCount : 0;
  const rows: [string, Usage][] = [
    ...data.events.map((e): [string, Usage] => [`${e.title}: receipts`, e]),
    ...(data.other.files ? [["Deleted events / other receipts", data.other] as [string, Usage]] : []),
    ["Banners and logos (all events)", data.assets],
  ];

  return (
    <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">Storage</h2>
        <p className="text-sm"><b>{size(used)}</b> of {size(limit)} used · <b>{size(left)}</b> left</p>
      </div>
      <div className="mt-2 h-3 rounded-full bg-slate-100" role="progressbar" aria-label="Storage used" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${pct >= 90 ? "bg-red-600" : pct >= 75 ? "bg-amber-500" : "bg-blue-600"}`} style={{ width: `${Math.max(pct, 0.5)}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {pct.toFixed(1)}% used{avg > 0 && ` · receipts average ${(avg / 1024).toFixed(0)} KB, so about ${Math.floor(left / avg).toLocaleString()} more fit`}
      </p>
      <ul className="mt-4 divide-y divide-slate-100 text-sm">
        {rows.map(([name, u]) => (
          <li key={name} className="flex flex-wrap items-baseline gap-x-3 py-2">
            <span className="min-w-0 flex-1 break-words">{name}</span>
            <span className="text-xs text-slate-500">{u.files.toLocaleString()} file{u.files === 1 ? "" : "s"}</span>
            <span className="w-24 text-right font-semibold">{size(u.bytes)}</span>
          </li>
        ))}
      </ul>
      <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        Plan limit (MB):
        <span className="w-28"><input type="number" min={1} value={limitMb} onChange={(e) => Number(e.target.value) > 0 && saveLimit(Number(e.target.value))} className={`${input} py-1`} /></span>
        1024 = Supabase free plan (1 GB). Check Supabase → Usage for your plan.
      </label>
    </section>
  );
}

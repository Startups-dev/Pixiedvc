"use client";

import { useEffect, useState } from "react";

type AffiliateOption = { id: string; display_name: string; status: string };
type StayOption = { id: string; title: string; check_in: string; check_out: string; resort: string };
type Arrangement = {
  id: string; affiliate_id: string; ready_stay_id: string; currency: string;
  fixed_commission_cents: number; payout_milestone: string; enabled: boolean;
  affiliate?: { display_name?: string; tier?: string } | null;
  ready_stay?: { title?: string; check_in?: string; check_out?: string; resorts?: { name?: string } | null } | null;
};

export default function AdminReadyStayArrangementsClient({ affiliates }: { affiliates: AffiliateOption[] }) {
  const [stays, setStays] = useState<StayOption[]>([]);
  const [rows, setRows] = useState<Arrangement[]>([]);
  const [affiliateId, setAffiliateId] = useState("");
  const [stayId, setStayId] = useState("");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const response = await fetch("/api/admin/affiliates/ready-stay-arrangements", { cache: "no-store" });
    if (!response.ok) { setMessage("Unable to load Ready Stay arrangements."); return; }
    const data = await response.json();
    setRows(data.arrangements ?? []);
    setStays(data.eligible_stays ?? []);
  }
  useEffect(() => { void load(); }, []);

  async function createArrangement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage(null);
    const response = await fetch("/api/admin/affiliates/ready-stay-arrangements", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ affiliate_id: affiliateId, ready_stay_id: stayId, fixed_commission_usd: amount, admin_notes: notes }),
    });
    const data = await response.json().catch(() => ({})); setBusy(false);
    if (!response.ok) { setMessage(data.error ?? "Unable to save arrangement."); return; }
    setAmount(""); setNotes(""); setMessage("Ready Stay arrangement saved. Existing booking snapshots are unchanged."); await load();
  }

  async function toggle(row: Arrangement) {
    setBusy(true); setMessage(null);
    const response = await fetch("/api/admin/affiliates/ready-stay-arrangements", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id, enabled: !row.enabled }),
    });
    setBusy(false);
    if (!response.ok) { setMessage("Unable to update arrangement."); return; }
    setMessage("Arrangement updated. Existing booking snapshots are unchanged."); await load();
  }

  return <section className="space-y-4 border-t border-[#3a3a3a] pt-6">
    <div>
      <h2 className="text-lg font-semibold text-[#ececec]">Ready Stay commission arrangements</h2>
      <p className="mt-1 text-xs leading-5 text-[#8e8ea0]">A fixed amount replaces the tier percentage for this affiliate and exact listing. It is not payable until an admin verifies actual check-in, the booking is paid, and all holds are resolved. No payout is initiated automatically.</p>
    </div>
    <form onSubmit={createArrangement} className="grid gap-3 rounded-2xl border border-[#3a3a3a] bg-[#212121] p-4 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-xs text-[#b4b4b4]">Affiliate
        <select required value={affiliateId} onChange={(event) => setAffiliateId(event.target.value)} className="rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]">
          <option value="">Choose affiliate</option>{affiliates.map((affiliate) => <option key={affiliate.id} value={affiliate.id}>{affiliate.display_name} · {affiliate.status}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-[#b4b4b4]">Currently public Ready Stay
        <select required value={stayId} onChange={(event) => setStayId(event.target.value)} className="rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]">
          <option value="">Choose exact listing</option>{stays.map((stay) => <option key={stay.id} value={stay.id}>{stay.resort} · {stay.check_in}–{stay.check_out} · {stay.title}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-[#b4b4b4]">Fixed commission (USD)
        <input required inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,2})?" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="60.00" className="rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]" />
      </label>
      <label className="flex flex-col gap-1 text-xs text-[#b4b4b4]">Admin audit note (optional)
        <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} className="rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]" />
      </label>
      <button disabled={busy} className="rounded-xl bg-[#10a37f] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2">{busy ? "Saving…" : "Create fixed arrangement · after actual check-in"}</button>
    </form>
    {rows.length ? <div className="space-y-2">{rows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3a3a3a] bg-[#212121] p-3 text-sm">
      <div className="min-w-0"><p className="font-semibold text-[#ececec]">{row.affiliate?.display_name ?? "Affiliate"} · {row.ready_stay?.resorts?.name ?? "Ready Stay"}</p><p className="text-xs text-[#8e8ea0]">{row.ready_stay?.check_in ?? "—"}–{row.ready_stay?.check_out ?? "—"} · {row.currency} ${(row.fixed_commission_cents / 100).toFixed(2)} after verified check-in · {row.enabled ? "Enabled for new booking snapshots" : "Disabled"}</p></div>
      <button type="button" disabled={busy} onClick={() => void toggle(row)} className="rounded-full border border-[#3a3a3a] px-3 py-2 text-xs font-semibold text-[#ececec] disabled:opacity-50">{row.enabled ? "Disable" : "Enable"}</button>
    </div>)}</div> : <p className="text-xs text-[#8e8ea0]">No arrangements configured.</p>}
    {message ? <p role="status" className="text-xs text-amber-200">{message}</p> : null}
  </section>;
}

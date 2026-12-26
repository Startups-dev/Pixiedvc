"use client";

import { useState } from "react";

export type AffiliateConversionRow = {
  id: string;
  status: string;
  booking_amount_usd: number | null;
  owner_payout_usd?: number | null;
  owner_payout_source?: string | null;
  service_revenue_usd?: number | null;
  review_required?: boolean;
  review_reason?: string | null;
  commission_method?: string | null;
  fixed_commission_cents?: number | null;
  commission_terms_snapshot?: Record<string, unknown> | null;
  commission_check_in_verified_at?: string | null;
  payout_hold_reason?: string | null;
  payout_hold_set_at?: string | null;
  payout_hold_resolution?: string | null;
  payout_run_id?: string | null;
  commission_rate: number | null;
  commission_amount_usd: number | null;
  confirmed_at: string | null;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  voided_by: string | null;
  voided_at: string | null;
  void_reason: string | null;
  affiliate: { display_name: string } | null;
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

export default function AdminAffiliateConversionsClient({
  conversions,
}: {
  conversions: AffiliateConversionRow[];
}) {
  const [savingId, setSavingId] = useState<string | null>(null);

  async function handleSave(
    id: string,
    status: string,
    bookingAmount: string,
    reviewNotes: string,
    voidReason: string,
  ) {
    if (status === "void" && !voidReason.trim()) {
      alert("Void reason is required.");
      return;
    }
    setSavingId(id);
    const response = await fetch("/api/admin/affiliates/conversions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        status,
        booking_amount_usd: bookingAmount ? Number(bookingAmount) : null,
        review_notes: reviewNotes.trim() || null,
        void_reason: voidReason.trim() || null,
      }),
    });
    setSavingId(null);
    if (!response.ok) {
      alert("Unable to update conversion.");
      return;
    }
    window.location.reload();
  }

  async function handlePayoutHold(id: string, action: "set" | "clear", reason: string) {
    setSavingId(id);
    const response = await fetch("/api/admin/affiliates/conversions", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action === "set"
        ? { id, payout_hold_action: action, payout_hold_reason: reason }
        : { id, payout_hold_action: action, payout_hold_resolution: reason }),
    });
    setSavingId(null);
    if (!response.ok) { alert("Unable to update payout hold."); return; }
    window.location.reload();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.3em] text-[#8e8ea0]">Conversions</p>
          <h2 className="text-lg font-semibold" style={{ color: "#64748b" }}>Recent affiliate bookings</h2>
        </div>
        <span className="text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">No guest PII</span>
      </div>

      <div className="space-y-3 text-sm text-[#b4b4b4]">
        {conversions.length === 0 ? (
          <p>No conversions yet.</p>
        ) : (
          conversions.map((conversion) => (
            <ConversionRow key={conversion.id} conversion={conversion} onSave={handleSave} onPayoutHold={handlePayoutHold} savingId={savingId} />
          ))
        )}
      </div>
    </div>
  );
}

function ConversionRow({
  conversion,
  onSave,
  onPayoutHold,
  savingId,
}: {
  conversion: AffiliateConversionRow;
  onSave: (
    id: string,
    status: string,
    bookingAmount: string,
    reviewNotes: string,
    voidReason: string,
  ) => void;
  onPayoutHold: (id: string, action: "set" | "clear", reason: string) => void;
  savingId: string | null;
}) {
  const [status, setStatus] = useState(conversion.status);
  const [bookingAmount, setBookingAmount] = useState(
    conversion.booking_amount_usd ? String(conversion.booking_amount_usd) : "",
  );
  const [reviewNotes, setReviewNotes] = useState(conversion.review_notes ?? "");
  const [voidReason, setVoidReason] = useState(conversion.void_reason ?? "");

  return (
    <div className="rounded-2xl border border-[#3a3a3a] bg-[#212121] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold text-[#ececec]">{conversion.affiliate?.display_name ?? "Affiliate"}</p>
          <p className="text-xs text-[#8e8ea0]">
            {conversion.confirmed_at
              ? new Date(conversion.confirmed_at).toLocaleDateString()
              : new Date(conversion.created_at).toLocaleDateString()}
          </p>
          <p className="text-xs text-[#8e8ea0]">
            {conversion.review_required
              ? "Financial review required"
              : conversion.service_revenue_usd == null
                ? `Recorded commission rate ${conversion.commission_rate == null ? "unavailable" : `${(conversion.commission_rate * 100).toFixed(Number.isInteger(conversion.commission_rate * 100) ? 0 : 1)}%`} · basis unavailable`
                : conversion.commission_rate == null
                  ? "Commission rate unavailable"
                  : `Commission ${(conversion.commission_rate * 100).toFixed(Number.isInteger(conversion.commission_rate * 100) ? 0 : 1)}% of service revenue`}
          </p>
          {conversion.review_required ? (
            <p className="mt-1 max-w-xl text-xs text-amber-300">
              {conversion.review_reason ?? "Financial inputs need review"}. This conversion cannot be approved or paid until re-evaluated.
            </p>
          ) : null}
          {conversion.reviewed_at ? (
            <p className="text-xs text-[#8e8ea0]">
              Reviewed {new Date(conversion.reviewed_at).toLocaleString()} by {conversion.reviewed_by ?? "admin"}
            </p>
          ) : null}
          {conversion.voided_at ? (
            <p className="text-xs text-[#8e8ea0]">
              Voided {new Date(conversion.voided_at).toLocaleString()} by {conversion.voided_by ?? "admin"}
            </p>
          ) : null}
        </div>
        <span className="rounded-full border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-1 text-xs uppercase tracking-[0.2em] text-[#b4b4b4]">
          {conversion.status}
        </span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">
          Booking amount (USD)
          <input
            value={bookingAmount}
            onChange={(event) => setBookingAmount(event.target.value)}
            className="rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec] placeholder:text-[#8e8ea0]"
            placeholder="2500"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]"
          >
            <option value="pending">Pending</option>
            <option value="approved" disabled={Boolean(conversion.review_required || conversion.payout_hold_reason || (conversion.commission_method === "fixed_ready_stay" && !conversion.commission_check_in_verified_at))}>Approved</option>
            <option value="void">Void</option>
          </select>
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => onSave(conversion.id, status, bookingAmount, reviewNotes, voidReason)}
            className="rounded-full bg-[#10a37f] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0d8c6d]"
            disabled={savingId === conversion.id}
          >
            {savingId === conversion.id ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">
          Review notes
          <textarea
            value={reviewNotes}
            onChange={(event) => setReviewNotes(event.target.value)}
            className="min-h-20 rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm normal-case tracking-normal text-[#ececec] placeholder:text-[#8e8ea0]"
            placeholder="Optional notes for approval review"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">
          Void reason
          <textarea
            value={voidReason}
            onChange={(event) => setVoidReason(event.target.value)}
            className="min-h-20 rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm normal-case tracking-normal text-[#ececec] placeholder:text-[#8e8ea0]"
            placeholder="Required when status is Void"
          />
        </label>
      </div>

      {conversion.commission_amount_usd ? (
        <p className="mt-2 text-xs text-[#8e8ea0]">
          Current commission: {formatCurrency(Number(conversion.commission_amount_usd))}
        </p>
      ) : null}
      {conversion.commission_method === "fixed_ready_stay" ? (
        <p className="mt-2 text-xs text-sky-200">
          Fixed Ready Stay offer: {formatCurrency(Number(conversion.fixed_commission_cents ?? 0) / 100)}; replaces the tier percentage. Actual check-in: {conversion.commission_check_in_verified_at ? new Date(conversion.commission_check_in_verified_at).toLocaleString() : "not admin-verified"}.
        </p>
      ) : null}
      {conversion.payout_hold_reason ? (
        <p role="status" className="mt-2 text-xs text-amber-200">Payout hold: {conversion.payout_hold_reason}{conversion.payout_hold_set_at ? ` · set ${new Date(conversion.payout_hold_set_at).toLocaleString()}` : ""}</p>
      ) : null}
      <PayoutHoldControls conversion={conversion} saving={savingId === conversion.id} onSet={(reason) => onPayoutHold(conversion.id, "set", reason)} onClear={(resolution) => onPayoutHold(conversion.id, "clear", resolution)} />
      {conversion.service_revenue_usd != null ? (
        <p className="mt-1 text-xs text-[#8e8ea0]">
          Service revenue: {formatCurrency(conversion.service_revenue_usd)}
          {conversion.owner_payout_usd != null ? ` · Locked owner payout: ${formatCurrency(conversion.owner_payout_usd)}` : ""}
        </p>
      ) : conversion.review_required ? (
        <p className="mt-1 text-xs text-amber-300">Service revenue unavailable; no commission is calculated.</p>
      ) : null}
    </div>
  );
}

function PayoutHoldControls({ conversion, saving, onSet, onClear }: {
  conversion: AffiliateConversionRow; saving: boolean; onSet: (reason: string) => void; onClear: (resolution: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [resolution, setResolution] = useState("");
  if (conversion.status === "paid" || conversion.status === "void" || conversion.payout_run_id) return null;
  return <div className="mt-3 grid gap-2 border-t border-[#3a3a3a] pt-3 sm:grid-cols-2">
    {conversion.payout_hold_reason ? (
      <label className="flex flex-col gap-1 text-xs text-[#8e8ea0]">Resolution note
        <textarea value={resolution} onChange={(event) => setResolution(event.target.value)} className="min-h-16 rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]" placeholder="Document why this hold is resolved" />
        <button type="button" disabled={saving || !resolution.trim()} onClick={() => onClear(resolution.trim())} className="rounded-xl border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50">Clear hold with audit note</button>
      </label>
    ) : (
      <label className="flex flex-col gap-1 text-xs text-[#8e8ea0]">Cancellation, refund, dispute, or other payout hold
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-16 rounded-xl border border-[#3a3a3a] bg-[#2a2a2a] px-3 py-2 text-sm text-[#ececec]" placeholder="Describe the unresolved issue" />
        <button type="button" disabled={saving || !reason.trim()} onClick={() => onSet(reason.trim())} className="rounded-xl border border-amber-500/30 px-3 py-2 text-xs font-semibold text-amber-200 disabled:opacity-50">Place payout on hold</button>
      </label>
    )}
    {conversion.payout_hold_resolution ? <p className="self-end text-xs text-[#8e8ea0]">Prior hold resolution recorded.</p> : null}
  </div>;
}

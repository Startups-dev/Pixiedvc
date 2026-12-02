import Link from "next/link";

import { Card } from "@pixiedvc/design-system";
import OwnerRecordStatusBadge from "@/components/owner/shared/OwnerRecordStatusBadge";
import type { FoundersBonusHistoryReport } from "@/lib/owner/founders-bonus-history";

function formatCurrency(cents: number | null) {
  if (cents === null) return "Unavailable";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function formatDate(value: string | null) {
  if (!value) return "Date unavailable";
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function paymentTone(status: string) {
  if (status === "Paid") return "success";
  if (/issue|unavailable|adjustment|incomplete/i.test(status)) return "issue";
  return "attention";
}

export default function FoundersBonusHistory({ report }: { report: FoundersBonusHistoryReport }) {
  return (
    <section aria-labelledby="founders-bonus-history-title" className="space-y-4">
      <div>
        <h2 id="founders-bonus-history-title" className="text-xl font-semibold text-[#10224A]">Founders bonus history</h2>
        <p className="mt-1 max-w-prose break-words text-sm leading-6 text-[#667085]">
          Extra earnings are based on each reservation’s saved payout terms. Paid and awaiting amounts use the owner payout records.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Founders bonuses paid", value: report.paidCents, helper: "Released bonus portions only" },
          { label: "Confirmed bonuses awaiting payment", value: report.awaitingCents, helper: "Confirmed reservations, unpaid portions" },
          { label: "Estimated bonuses", value: report.estimatedCents, helper: "Unconfirmed reservations and unsold submitted stays" },
        ].map((summary) => (
          <Card key={summary.label} className="min-w-0 rounded-[18px] border border-[#E7E7E4] bg-white p-4 shadow-[0_1px_2px_rgba(16,34,74,0.04)] sm:p-5">
            <p className="break-words text-xs font-semibold uppercase tracking-[0.12em] text-[#7A8495]">{summary.label}</p>
            <p className="mt-3 break-words text-2xl font-semibold tracking-tight text-[#10224A]">{formatCurrency(summary.value)}</p>
            <p className="mt-2 text-sm leading-5 text-[#667085]">{summary.helper}</p>
          </Card>
        ))}
      </div>

      {!report.refundHistoryAvailable ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-900">
          Some paid and awaiting totals are unavailable because refund or reversal records could not be checked.
        </p>
      ) : null}
      {report.rows.some((row) => row.hasRefundOrReversal) ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-900">
          A refund, reversal, adjustment, or separate payout entry is recorded for some reservations. Their net Founders bonus is unavailable until those records are reconciled.
        </p>
      ) : null}

      {report.rows.length === 0 ? (
        <Card className="rounded-[18px] border border-[#E7E7E4] bg-white p-5 text-sm text-[#667085]">
          Founders bonus history will appear here when you have a reservation or submitted Ready Stay.
        </Card>
      ) : (
        <Card className="overflow-hidden rounded-[18px] border border-[#E7E7E4] bg-white p-0 shadow-[0_1px_2px_rgba(16,34,74,0.04)]">
          <div className="divide-y divide-[#F0F0EC]">
            {report.rows.map((row) => (
              <article key={row.id} className="min-w-0 space-y-4 p-4 sm:p-5">
                <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold text-[#10224A]">{row.resortLabel}</h3>
                    <p className="mt-1 text-sm text-[#667085]">
                      {formatDate(row.checkIn)} – {formatDate(row.checkOut)}
                      {row.points === null ? " · Points unavailable" : ` · ${row.points.toLocaleString("en-US")} points`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <OwnerRecordStatusBadge label={row.reservationStatus} tone={row.kind === "estimated" ? "attention" : "neutral"} />
                    <OwnerRecordStatusBadge label={row.paymentStatus} tone={paymentTone(row.paymentStatus)} />
                  </div>
                </div>

                <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                  <div className="min-w-0">
                    <dt className="text-xs text-[#7A8495]">Base owner payout</dt>
                    <dd className="mt-1 break-words font-medium text-[#344054]">{formatCurrency(row.basePayoutCents)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-[#7A8495]">Founders bonus</dt>
                    <dd className="mt-1 break-words font-semibold text-[#9A6A1E]">{formatCurrency(row.bonusCents)}</dd>
                  </div>
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <dt className="text-xs text-[#7A8495]">Total owner payout</dt>
                    <dd className="mt-1 break-words font-semibold text-[#10224A]">{formatCurrency(row.totalPayoutCents)}</dd>
                  </div>
                  {row.kind === "confirmed" ? (
                    <div className="min-w-0">
                      <dt className="text-xs text-[#7A8495]">Bonus paid</dt>
                      <dd className="mt-1 break-words font-medium text-[#344054]">{formatCurrency(row.paidBonusCents)}</dd>
                    </div>
                  ) : null}
                </dl>

                <Link href={row.detailHref} className="inline-flex min-h-10 items-center text-sm font-semibold text-[#10224A] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                  View reservation details
                </Link>
              </article>
            ))}
          </div>
        </Card>
      )}
    </section>
  );
}

import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";

import { Button } from "@pixiedvc/design-system";
import type { OwnerReadyStayListItem } from "@/lib/owner/secondary-subpages";
import { resolveResortImage } from "@/lib/resort-image";
import OwnerReadyStayShare from "./OwnerReadyStayShare";

type OwnerReadyStayInventoryProps = {
  items: OwnerReadyStayListItem[];
  activeCount: number;
  pendingReviewCount: number;
  potentialPayoutLabel: string;
  pastItems?: OwnerReadyStayListItem[];
};

function statusClassName(tone: OwnerReadyStayListItem["displayStatusTone"]) {
  if (tone === "live") return "border-transparent text-white shadow-[0_8px_18px_rgba(4,120,87,0.25)]";
  if (tone === "booked") return "border-[#D9C27A] bg-[#FFF8E1] text-[#6B5315]";
  if (tone === "removed") return "border-slate-200 bg-slate-100 text-slate-600";
  return "border-amber-200 bg-amber-50 text-amber-800";
}

function statusStyle(tone: OwnerReadyStayListItem["displayStatusTone"]) {
  if (tone !== "live") return undefined;
  return {
    backgroundColor: "#047857",
    borderColor: "#047857",
    color: "#ffffff",
  };
}

function StatusMarker({ tone }: { tone: OwnerReadyStayListItem["displayStatusTone"] }) {
  if (tone !== "live") return null;
  return <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: "#A7F3D0" }} />;
}

const hannaIconPaths = {
  readyStayActive: "/images/hanna-icons/ready-stay-active.png",
  pendingReview: "/images/hanna-icons/pending-review.png",
  ownerEarnings: "/images/hanna-icons/owner-earnings.png",
} as const;

function HannaMetricIcon({ src }: { src: string }) {
  return (
    <span className="relative mt-0.5 block h-9 w-9 shrink-0">
      <img src={src} alt="" className="h-full w-full object-contain" aria-hidden="true" />
    </span>
  );
}

function pastEstimateLabel(stay: OwnerReadyStayListItem) {
  return stay.bookingStatusNeedsReview ? "Ready Stay listing estimate · review needed" : "Historical estimate · not earned";
}

function pastEstimateValue(stay: OwnerReadyStayListItem) {
  return `${stay.estimatedOwnerPayoutLabel} · ${stay.bookingStatusNeedsReview ? "estimate only" : "not earned"}`;
}

function OwnerReadyStayCard({ stay }: { stay: OwnerReadyStayListItem }) {
  return (
    <article className="overflow-hidden rounded-md border border-[#D9CDB8] bg-white">
      <div className="grid lg:grid-cols-[42%_1fr]">
        <div className="relative min-h-[260px] bg-[#EEE8DA] lg:min-h-[410px]">
          <img
            src={stay.imageUrl}
            alt={stay.imageAlt}
            className="h-full min-h-[260px] w-full object-cover lg:min-h-[410px]"
            loading="lazy"
          />
        </div>
        <div className="flex flex-col justify-between gap-8 p-6 sm:p-8 lg:p-10">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="font-serif text-3xl font-semibold leading-tight text-[#10224A] sm:text-4xl">
                {stay.resortLabel}
              </h3>
              <p className="mt-2 text-base text-[#51607A]">{stay.roomLabel}</p>
            </div>
            <div className="text-right">
              <div
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold tracking-[0.14em] ${statusClassName(stay.displayStatusTone)}`}
                style={statusStyle(stay.displayStatusTone)}
              >
                <StatusMarker tone={stay.displayStatusTone} />
                {stay.displayStatusLabel}
              </div>
              <p className="mt-2 text-xs text-[#51607A]">{stay.displayStatusDescription}</p>
            </div>
          </div>

          <div className="grid gap-6 sm:grid-cols-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6F7B93]">Dates</p>
              <p className="mt-2 text-base font-semibold text-[#10224A]">{stay.dateLabel}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6F7B93]">Points</p>
              <p className="mt-2 text-base font-semibold text-[#10224A]">{stay.pointsLabel}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6F7B93]">Payout / point</p>
              <p className="mt-2 text-base font-semibold text-[#10224A]">{stay.ownerRateLabel}</p>
            </div>
          </div>

          <div className="border-t border-[#C89A3D]/45 pt-8">
            <p className="text-[12px] font-semibold uppercase tracking-[0.22em] text-[#9A6A1E]">Estimated owner payout</p>
            <p className="mt-2 font-serif text-4xl font-semibold text-[#10224A]">{stay.estimatedOwnerPayoutLabel}</p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-4">
            <div className="flex flex-wrap items-center gap-4">
              {stay.publicHref ? (
                <Link href={stay.publicHref} className="inline-flex items-center gap-2 text-sm font-semibold text-[#10224A] underline-offset-4 hover:underline">
                  View listing
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <span className="text-sm font-semibold text-[#667085]">
                  Not public yet
                </span>
              )}
            </div>
            <div className="flex flex-nowrap items-center gap-3">
              <Button asChild className="!rounded-md !bg-[#10224A] !px-6 !py-3 !shadow-none">
                <Link href={stay.detailHref} className="!text-white hover:!text-white">
                  Manage listing
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              {stay.publicHref &&
              stay.displayStatusTone === "live" &&
              !stay.isTestListing &&
              stay.shareGuestPricePerPointCents != null &&
              stay.shareGuestTotalCents != null ? (
                <OwnerReadyStayShare
                  id={stay.id}
                  resortName={stay.resortLabel}
                  dateLabel={stay.dateLabel}
                  pointsLabel={stay.pointsLabel}
                  guestPricePerPointCents={stay.shareGuestPricePerPointCents}
                  guestTotalCents={stay.shareGuestTotalCents}
                  href={stay.publicHref}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function OwnerReadyStayInventory({
  items,
  activeCount,
  pendingReviewCount,
  potentialPayoutLabel,
  pastItems = [],
}: OwnerReadyStayInventoryProps) {
  const emptyStateImage = resolveResortImage({ resortCode: "SSR", imageIndex: 1 });

  return (
    <section id="active" className="w-full min-w-0 max-w-full space-y-9">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-5xl font-semibold tracking-tight text-[#10224A] sm:text-6xl">
            Your Ready Stays
          </h1>
        </div>
        <Link
          href="/owner/dashboard?tab=listings&mode=add"
          className="inline-flex items-center gap-2 rounded-md border border-[#C89A3D] bg-white px-5 py-3 text-sm font-semibold text-[#8A570F] transition hover:bg-[#FBFAF7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89A3D]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>List a Ready Stay</span>
        </Link>
      </div>

      <div className="grid gap-6 border-y border-[#E1D7C7] py-7 sm:grid-cols-3 sm:gap-0">
        {[
          ["Active listings", String(activeCount), hannaIconPaths.readyStayActive],
          ["Pending review", String(pendingReviewCount), hannaIconPaths.pendingReview],
          ["Estimated payout", potentialPayoutLabel, hannaIconPaths.ownerEarnings],
        ].map(([label, value, iconSrc], index) => {
          return (
            <div key={label} className="flex gap-4 sm:border-l sm:border-[#E1D7C7] sm:px-8 first:sm:border-l-0 first:sm:pl-0">
              <HannaMetricIcon src={iconSrc} />
              <div>
                <p className="text-[12px] font-semibold uppercase tracking-[0.22em] text-[#53617A]">{label}</p>
                <p className={index === 2 ? "mt-2 font-serif text-3xl font-semibold text-[#10224A]" : "mt-2 text-3xl font-semibold text-[#10224A]"}>
                  {value}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {items.length === 0 ? (
        <div className="overflow-hidden rounded-md border border-[#D9CDB8] bg-white">
          <div className="grid md:grid-cols-[42%_1fr]">
            <img
              src={emptyStateImage.url}
              alt="Disney Vacation Club resort"
              className="h-56 w-full object-cover md:h-full"
              loading="lazy"
            />
            <div className="p-8 sm:p-10">
              <div className="max-w-xl">
                <p className="font-serif text-3xl font-semibold text-[#10224A]">No Ready Stays yet</p>
                <p className="mt-3 text-sm leading-6 text-[#51607A]">
                  Have a confirmed DVC reservation you no longer need? List it for Hanna review.
                </p>
              </div>
              <div className="mt-6">
                <Button asChild className="!rounded-md !bg-[#10224A] !shadow-none">
                  <Link href="/owner/dashboard?tab=listings&mode=add" className="!text-white hover:!text-white">
                    List a Ready Stay
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5" data-testid="ready-stay-card-list">
          {items.map((stay) => (
            <OwnerReadyStayCard key={stay.id} stay={stay} />
          ))}
        </div>
      )}
      {pastItems.length ? (
        <section id="past-expired" aria-labelledby="past-expired-heading" className="space-y-4 border-t border-[#E1D7C7] pt-7">
          <h2 id="past-expired-heading" className="font-serif text-2xl font-semibold text-[#10224A]">Past / Expired</h2>
          <p className="max-w-prose text-sm text-[#51607A]">Expired listing estimates are separate from rental payout records. A linked rental marked booked is flagged for review instead of being treated as unearned.</p>
          <div className="space-y-3 sm:hidden">
            {pastItems.map((stay) => <article key={stay.id} className="rounded-md border border-[#D9CDB8] bg-white p-4">
              <div className="flex min-w-0 flex-col items-start gap-2 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><h3 className="font-semibold text-[#10224A]">{stay.resortLabel}</h3><p className="mt-1 text-sm text-[#51607A]">{stay.dateLabel}</p></div><span className="inline-flex w-fit max-w-full whitespace-normal break-words rounded-full bg-slate-100 px-2 py-1 text-left text-xs font-semibold leading-tight text-slate-700">{stay.displayStatusLabel}</span></div>
              <dl className="mt-4 grid grid-cols-1 gap-3 text-sm">
                <div><dt className="text-xs uppercase tracking-wide text-[#6F7B93]">Points</dt><dd className="mt-1 font-semibold text-[#10224A]">{stay.pointsLabel}</dd></div>
                <div><dt className="text-xs uppercase tracking-wide text-[#6F7B93]">{pastEstimateLabel(stay)}</dt><dd className="mt-1 font-semibold text-[#51607A]">{pastEstimateValue(stay)}</dd></div>
              </dl>
              <Link className="mt-4 inline-flex min-h-11 items-center font-semibold text-[#10224A] underline underline-offset-4" href={stay.detailHref}>View details</Link>
            </article>)}
          </div>
          <div className="hidden overflow-x-auto rounded-md border border-[#D9CDB8] sm:block">
            <table className="w-full min-w-[680px] divide-y divide-[#E1D7C7] text-sm">
              <thead className="bg-[#FBF8F1] text-left text-[11px] uppercase tracking-[0.16em] text-[#6F7B93]">
                <tr><th className="px-4 py-3">Resort / stay</th><th className="px-4 py-3">Points</th><th className="px-4 py-3">Ready Stay listing estimate</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Details</th></tr>
              </thead>
              <tbody className="divide-y divide-[#EFE8DC] bg-white">
                {pastItems.map((stay) => <tr key={stay.id}>
                  <td className="px-4 py-3"><span className="font-semibold text-[#10224A]">{stay.resortLabel}</span><span className="block text-[#51607A]">{stay.dateLabel}</span></td>
                  <td className="px-4 py-3 text-[#51607A]">{stay.pointsLabel}</td>
                  <td className="px-4 py-3 font-semibold text-[#51607A]">{pastEstimateValue(stay)}</td>
                  <td className="px-4 py-3 text-[#51607A]">{stay.displayStatusLabel}</td>
                  <td className="px-4 py-3"><Link className="font-semibold text-[#10224A] underline underline-offset-4" href={stay.detailHref}>View details</Link></td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </section>
  );
}

import Link from "next/link";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getCurrentUserAdminState } from "@/lib/admin";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { isAdminOrPublicReadyStayRow, isPublicReadyStayRow } from "@/lib/ready-stays/visibility";
import type { ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";
import ReadyStaysMarketplaceClient from "@/components/ready-stays/ReadyStaysMarketplaceClient";
import ReadyStaysSection from "@/components/ready-stays-showcase/ReadyStaysSection";
import {
  READY_STAYS_SHOWCASE_FLAGS,
} from "@/lib/ready-stays/showcase-mock";
import { getSearchReadyStaysShowcase } from "@/lib/ready-stays/showcase-live";
import { getReadyStayGuestTotalCents } from "@/lib/ready-stays/test-pricing";
import {
  matchesReadyStayDates,
  matchesReadyStayMonth,
  readyStayMonthRange,
  resolveReadyStayResortId,
  resolveReadyStaySearchDateFilters,
} from "@/lib/ready-stays/search";

const READY_STAY_GUIDE_LINKS = [
  { href: "/guides/ready-stays-transfer-linking#what-is-ready-stay", label: "1. What Is a Ready Stay?" },
  { href: "/guides/ready-stays-transfer-linking#how-ready-stay-works", label: "2. How the Ready Stay Process Works" },
  { href: "/guides/ready-stays-transfer-linking#when-can-i-link", label: "3. When Can I Link My Reservation?" },
  { href: "/guides/ready-stays-transfer-linking#how-to-link", label: "4. How to Link Your Reservation" },
  { href: "/guides/ready-stays-transfer-linking#transfer-in-progress", label: "5. Transfer in Progress, What That Means" },
];

function parseOptionalNumberParam(value?: string) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export default async function ReadyStaysPublicPage({
  searchParams,
}: {
  searchParams?:
    | Promise<{
        resort?: string;
        dateMode?: string;
        checkIn?: string;
        checkOut?: string;
        month?: string;
        holiday?: string;
        price_min?: string;
        price_max?: string;
        points_min?: string;
        points_max?: string;
        sort?: string;
        adults?: string;
        children?: string;
        nights?: string;
        room?: string;
        view?: string;
      }>
    | {
        resort?: string;
        dateMode?: string;
        checkIn?: string;
        checkOut?: string;
        month?: string;
        holiday?: string;
        price_min?: string;
        price_max?: string;
        points_min?: string;
        points_max?: string;
        sort?: string;
        adults?: string;
        children?: string;
        nights?: string;
        room?: string;
        view?: string;
      };
}) {
  const resolvedSearchParams = searchParams instanceof Promise ? await searchParams : searchParams;
  const searchReadyStays = await getSearchReadyStaysShowcase(3);
  const supabase = await createSupabaseServerClient();
  const { isAdmin } = await getCurrentUserAdminState(supabase);
  const readyStaysClient = getSupabaseAdminClient() ?? supabase;
  const today = new Date().toISOString().slice(0, 10);
  const nowMs = Date.now();

  const { data: resorts } = await supabase
    .from("resorts")
    .select("id, name, slug, calculator_code")
    .order("name", { ascending: true });
  const resortFilter = resolveReadyStayResortId(resolvedSearchParams?.resort, resorts ?? []);
  const dateFilters = resolveReadyStaySearchDateFilters(resolvedSearchParams ?? {});
  const { dateMode, checkIn: requestedCheckIn, checkOut: requestedCheckOut, month: requestedMonth } = dateFilters;

  let query = readyStaysClient
    .from("ready_stays")
    .select(
      "id, resort_id, check_in, check_out, points, room_type, season_type, guest_price_per_point_cents, original_guest_price_per_point_cents, price_reduced_at, expires_at, locked_until, verification_status, status, is_test_listing, is_visible_publicly, test_guest_total_cents, slug, title, image_url, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status)), resorts(name, slug, calculator_code)",
    )
    .in("status", ["active", "test"])
    .gte("check_out", today)
    .order("price_reduced_at", { ascending: false, nullsFirst: false })
    .order("check_in", { ascending: true });

  if (resortFilter.requested) {
    if (resortFilter.id) query = query.eq("resort_id", resortFilter.id);
    else query = query.eq("resort_id", "00000000-0000-0000-0000-000000000000");
  }

  if (requestedCheckIn) {
    query = query.eq("check_in", requestedCheckIn);
  }
  if (requestedCheckOut) {
    query = query.eq("check_out", requestedCheckOut);
  }

  if (requestedMonth) {
    const monthRange = readyStayMonthRange(requestedMonth);
    // Include stays that overlap any part of the preferred month; checkout is exclusive.
    if (monthRange) query = query.lt("check_in", monthRange.endExclusive).gt("check_out", monthRange.start);
  }

  const priceMin = parseOptionalNumberParam(resolvedSearchParams?.price_min);
  const priceMax = parseOptionalNumberParam(resolvedSearchParams?.price_max);
  if (priceMin != null) {
    query = query.gte("guest_price_per_point_cents", priceMin);
  }
  if (priceMax != null) {
    query = query.lte("guest_price_per_point_cents", priceMax);
  }

  const pointsMin = parseOptionalNumberParam(resolvedSearchParams?.points_min);
  const pointsMax = parseOptionalNumberParam(resolvedSearchParams?.points_max);
  if (pointsMin != null) {
    query = query.gte("points", pointsMin);
  }
  if (pointsMax != null) {
    query = query.lte("points", pointsMax);
  }

  const { data: readyStays, error: readyStaysError } = await query;
  if (readyStaysError) {
    console.error("[ready-stays/page] query failed", {
      message: readyStaysError.message,
      code: readyStaysError.code,
      details: readyStaysError.details,
      hint: readyStaysError.hint,
      isAdmin,
    });
  }
  const visibleReadyStays = (readyStays ?? []).filter((stay) => {
    return isAdminOrPublicReadyStayRow(stay as ReadyStayVisibilityRow, isAdmin, nowMs, today);
  }).filter((stay) => {
    if (resortFilter.requested && stay.resort_id !== resortFilter.id) return false;
    if (!matchesReadyStayDates(stay, requestedCheckIn, requestedCheckOut)) return false;
    if (!matchesReadyStayMonth(stay, requestedMonth)) return false;

    const effectiveGuestTotalCents = getReadyStayGuestTotalCents(stay);
    const effectivePricePerPointCents =
      stay.points > 0 ? Math.round(effectiveGuestTotalCents / stay.points) : stay.guest_price_per_point_cents;
    if (priceMin != null && effectivePricePerPointCents < priceMin) return false;
    if (priceMax != null && effectivePricePerPointCents > priceMax) return false;
    if (pointsMin != null && stay.points < pointsMin) return false;
    if (pointsMax != null && stay.points > pointsMax) return false;

    return true;
  }).map((stay) => ({
    ...stay,
    resorts: Array.isArray(stay.resorts) ? stay.resorts[0] ?? null : stay.resorts,
    shareEligible: stay.status === "active" && !stay.is_test_listing && isPublicReadyStayRow(stay as ReadyStayVisibilityRow, nowMs, today),
  }));

  return (
    <main className="mx-auto max-w-6xl space-y-10 px-6 py-12">
      <section className="max-w-4xl space-y-3">
        <div className="space-y-2.5">
          <p className="text-xs uppercase tracking-[0.3em] text-muted">READY STAYS</p>
          <h1 className="text-[2rem] font-semibold leading-tight text-ink sm:text-[2.45rem]">
            Instant-Book Disney Villa Stays
          </h1>
          <p className="max-w-[560px] text-sm leading-7 text-muted sm:text-[15px]">
            Browse confirmed Disney Vacation Club reservations with fixed dates, ready to book.
          </p>
        </div>
      </section>

      <ReadyStaysMarketplaceClient
        readyStays={visibleReadyStays}
        resorts={(resorts ?? []) as { id: string; name: string; slug: string | null; calculator_code: string | null }[]}
        searchParams={{
          ...(resolvedSearchParams ?? {}),
          dateMode,
          resort: resortFilter.id ?? undefined,
          checkIn: requestedCheckIn,
          checkOut: requestedCheckOut,
          month: requestedMonth,
          holiday: undefined,
        }}
      />
      {READY_STAYS_SHOWCASE_FLAGS.enableSearchReadyStays ? (
        <ReadyStaysSection
          title="Skip the wait - Book instantly"
          subtitle="Featured opportunities selected for guests who want confirmed inventory now."
          items={searchReadyStays}
          layout="row"
          className="pt-2"
        />
      ) : null}

      <section id="ready-stays-guide" className="space-y-5">
        <div className="space-y-2">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">Guide</p>
          <h2 className="text-2xl font-semibold text-ink">Ready Stays Guide</h2>
          <p className="text-sm text-muted">
            Read the full Ready Stays guide in the Guides section, including payment, transfer timing, and linking steps.
          </p>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {READY_STAY_GUIDE_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-ink"
            >
              {item.label}
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}

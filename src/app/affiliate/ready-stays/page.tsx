import Link from "next/link";

import { requireAffiliateUser } from "@/lib/role-guards";
import { getAffiliateForUser } from "@/lib/affiliates";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { isPublicReadyStayRow, type ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";
import { resolveReadyStayEffectiveStatus } from "@/lib/ready-stays/effective-status";
import { getReadyStayGuestTotalCents } from "@/lib/ready-stays/test-pricing";
import { buildAffiliateReferralUrl, getReferralBaseUrl } from "@/lib/affiliate-referrals";
import ReadyStayShare from "@/components/ready-stays/ReadyStayShare";
import CopyReferralLinkButton from "@/components/affiliate/CopyReferralLinkButton";

type Listing = ReadyStayVisibilityRow & {
  id: string;
  check_in: string;
  check_out: string;
  sold_booking_request_id?: string | null;
  points: number;
  sleeps: number | null;
  room_type: string | null;
  guest_price_per_point_cents: number;
  resorts?: { name?: string | null } | Array<{ name?: string | null }> | null;
};

function stayNights(checkIn: string, checkOut: string) {
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 86_400_000) : null;
}

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(cents / 100);
}

export default async function AffiliateReadyStaysPage() {
  const { user } = await requireAffiliateUser("/affiliate/ready-stays");
  const affiliate = await getAffiliateForUser(user.id, user.email);
  if (!affiliate?.slug) return null;
  const sessionClient = await createSupabaseServerClient();
  const db = getSupabaseAdminClient() ?? sessionClient;
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await db.from("ready_stays")
    .select("id, status, verification_status, is_test_listing, is_visible_publicly, slug, title, image_url, check_out, check_in, room_type, expires_at, locked_until, sold_booking_request_id, booking_request_id, guest_price_per_point_cents, points, sleeps, resorts(name), owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status))")
    .eq("status", "active")
    .gte("check_out", today)
    .order("check_in", { ascending: true });

  const stays = ((data ?? []) as unknown as Listing[]).filter((stay) => {
    const status = resolveReadyStayEffectiveStatus({
      status: stay.status ?? null,
      check_out: stay.check_out,
      expires_at: stay.expires_at,
      is_test_listing: stay.is_test_listing,
      sold_booking_request_id: stay.sold_booking_request_id,
    });
    return !error && !stay.is_test_listing && !stay.sold_booking_request_id && !status.isBooked && !status.isExpired && isPublicReadyStayRow(stay);
  });
  const baseUrl = getReferralBaseUrl();

  return (
    <main className="min-h-screen bg-[#FAFAF8] px-5 py-10 text-[#10224A] sm:px-8">
      <div className="mx-auto max-w-6xl">
        <Link href="/affiliate/dashboard" className="text-sm font-semibold text-[#58657A] hover:text-[#10224A]">← Affiliate dashboard</Link>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#B9A25D]">Affiliate inventory</p>
            <h1 className="mt-2 font-display text-4xl tracking-tight">Ready Stays</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#58657A]">Current publicly bookable stays. Your share link is checked again against availability and price when the share menu opens.</p>
          </div>
          <Link href="/ready-stays" className="rounded-xl border border-[#E7E7E4] bg-white px-4 py-3 text-sm font-semibold">Public marketplace</Link>
        </div>

        {error ? (
          <p role="alert" className="mt-8 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">Ready Stays are temporarily unavailable. Please try again.</p>
        ) : stays.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-[#ECECE8] bg-white p-8 text-center text-sm text-[#58657A]">There are no eligible Ready Stays to share right now.</div>
        ) : (
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            {stays.map((stay) => {
              const resort = Array.isArray(stay.resorts) ? stay.resorts[0] : stay.resorts;
              const guestTotal = getReadyStayGuestTotalCents(stay);
              const nights = stayNights(stay.check_in, stay.check_out);
              const trackedLink = buildAffiliateReferralUrl(baseUrl, affiliate.slug, `/ready-stays/${stay.id}`);
              return (
                <article key={stay.id} className="rounded-2xl border border-[#ECECE8] bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-display text-2xl leading-tight">{resort?.name ?? stay.title}</h2>
                      <p className="mt-1 text-sm text-[#58657A]">{stay.room_type || "Room type unavailable"}</p>
                    </div>
                    <p className="font-display text-2xl font-semibold">{money(guestTotal)} <span className="font-sans text-xs font-medium text-[#7A8494]">total</span></p>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#58657A]">
                    <span>{stay.check_in} – {stay.check_out}{nights == null ? "" : ` · ${nights} ${nights === 1 ? "night" : "nights"}`}</span>
                    <span>{stay.sleeps ? `Sleeps ${stay.sleeps}` : "Occupancy unavailable"}</span>
                    <span>{stay.points} points</span>
                  </div>
                  <p className="mt-3 text-xs text-[#7A8494]">{money(stay.guest_price_per_point_cents)}/point · guest listing price</p>
                  <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[#EFEFEB] pt-4">
                    <Link href={`/ready-stays/${stay.id}`} className="inline-flex min-h-10 items-center rounded-lg bg-[#10224A] px-4 text-sm font-semibold text-white">View stay</Link>
                    <CopyReferralLinkButton referralLink={trackedLink} label="Copy my referral link" className="inline-flex min-h-10 items-center rounded-lg border border-[#E7E7E4] px-4 text-sm font-semibold text-[#10224A]" />
                    <ReadyStayShare id={stay.id} resortName={resort?.name ?? stay.title ?? "Ready Stay"} dateLabel={`${stay.check_in} – ${stay.check_out}`} pointsLabel={`${stay.points} points`} guestPricePerPointCents={stay.guest_price_per_point_cents} guestTotalCents={guestTotal} href={`/ready-stays/${stay.id}`} dataEndpoint={`/api/affiliate/ready-stays/${encodeURIComponent(stay.id)}/share`} />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";

import { Check, ChevronDown } from "lucide-react";
import { Button, Card } from "@pixiedvc/design-system";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getCurrentUserAdminState } from "@/lib/admin";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getReadyStayGuestTotalCents } from "@/lib/ready-stays/test-pricing";
import { isAdminOrPublicReadyStayRow } from "@/lib/ready-stays/visibility";
import { isPublicReadyStayRow, type ReadyStayVisibilityRow } from "@/lib/ready-stays/visibility";
import { resolveResortImage } from "@/lib/resort-image";
import ReadyStayShare from "@/components/ready-stays/ReadyStayShare";

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function formatCurrencyFromCents(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value / 100);
}

function imageIndexFromId(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) % 5;
  }
  return (hash % 5) + 1;
}

function holidayLabel(seasonType: string | null) {
  switch (seasonType) {
    case "christmas":
      return "Christmas";
    case "halloween":
      return "Halloween";
    case "marathon":
      return "Marathon";
    case "spring_break":
      return "Spring Break";
    default:
      return null;
  }
}

export default async function ReadyStayDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createSupabaseServerClient();
  const { isAdmin } = await getCurrentUserAdminState(supabase);
  const readyStayClient = getSupabaseAdminClient() ?? supabase;
  const { data: stay } = await readyStayClient
    .from("ready_stays")
    .select(
      "id, resort_id, check_in, check_out, points, room_type, season_type, guest_price_per_point_cents, original_guest_price_per_point_cents, price_reduced_at, owner_price_per_point_cents, status, is_test_listing, is_visible_publicly, test_guest_total_cents, slug, title, image_url, expires_at, locked_until, verification_status, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status)), resorts(name, slug, calculator_code)",
    )
    .eq("id", params.id)
    .in("status", ["active", "test"])
    .maybeSingle();

  if (!stay || !isAdminOrPublicReadyStayRow(stay as ReadyStayVisibilityRow, isAdmin)) {
    redirect("/ready-stays");
  }

  const stayResort = Array.isArray(stay.resorts) ? stay.resorts[0] : stay.resorts;
  const resortName = stayResort?.name ?? "Resort";
  const resortSlug = stayResort?.slug ?? null;
  const resortCode = stayResort?.calculator_code ?? null;
  const imageIndex = imageIndexFromId(stay.id);
  const image = resolveResortImage({ resortSlug, resortCode, imageIndex });
  const badge = holidayLabel(stay.season_type);
  const totalPriceCents = getReadyStayGuestTotalCents(stay);
  const originalTotalPriceCents =
    stay.original_guest_price_per_point_cents &&
    stay.original_guest_price_per_point_cents > stay.guest_price_per_point_cents
      ? stay.original_guest_price_per_point_cents * stay.points
      : null;
  const ctaHref = `/ready-stays/${stay.id}/book`;
  const canShare = stay.status === "active" && !stay.is_test_listing && isPublicReadyStayRow(stay as ReadyStayVisibilityRow);

  return (
    <main className="mx-auto max-w-6xl space-y-10 px-6 py-12">
      <div className="grid gap-8 lg:grid-cols-[1.4fr_0.8fr]">
        <div className="space-y-6">
          <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="relative h-[360px] w-full overflow-hidden">
              <img src={image.url} alt={resortName} className="h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-900/35 to-transparent" />
              {badge ? (
                <span className="absolute left-6 top-6 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-slate-700">
                  {badge}
                </span>
              ) : null}
            </div>
          </div>

          <Card className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-3">
                <p className="text-xs uppercase tracking-[0.3em] text-muted">Stay details</p>
                <div>
                  <p className="text-sm font-semibold text-ink">Resort</p>
                  <p className="text-sm text-muted">{resortName}</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-ink">Room type</p>
                  <p className="text-sm text-muted">{stay.room_type}</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-ink">Points</p>
                  <p className="text-sm text-muted">{stay.points}</p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-ink">Season</p>
                  <p className="text-sm text-muted">{badge ?? "Standard"}</p>
                </div>
              </div>
              <div className="space-y-3">
                <p className="text-xs uppercase tracking-[0.3em] text-muted">Policies</p>
                <div className="space-y-2 text-sm text-muted">
                  <p>
                    Ready Stays follow HannaDVC&apos;s rental policies. Because these reservations are already confirmed through Disney Vacation Club, cancellation and change terms are defined in your rental agreement prior to payment.
                  </p>
                  <p>
                    Ready Stays are best suited for guests with firm travel plans. We encourage you to review your agreement carefully before securing your reservation.
                  </p>
                </div>
              </div>
            </div>
          </Card>

          <Card className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <details className="group">
              <summary className="flex cursor-pointer items-center justify-between text-sm font-semibold text-ink">
                How transfer works
                <ChevronDown
                  className="h-4 w-4 text-muted transition-transform duration-200 group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <ul className="mt-4 space-y-2 text-sm text-muted">
                <li>Guest books and signs the transfer agreement.</li>
                <li>Owner transfers the reservation in Disney.</li>
                <li>Confirmation is delivered and you link it to Disney Experience App.</li>
              </ul>
            </details>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="sticky top-24 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-xs uppercase tracking-[0.3em] text-muted">Ready Stay</p>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
              <h1 className="text-2xl font-semibold text-ink">{resortName}</h1>
              {canShare ? (
                <ReadyStayShare
                  id={stay.id}
                  resortName={resortName}
                  dateLabel={`${stay.check_in} – ${stay.check_out}`}
                  pointsLabel={`${stay.points} points`}
                  guestPricePerPointCents={Number(stay.guest_price_per_point_cents)}
                  guestTotalCents={totalPriceCents}
                  href={`/ready-stays/${stay.id}`}
                  dataEndpoint={`/api/ready-stays/${encodeURIComponent(stay.id)}/share`}
                />
              ) : null}
            </div>
            <p className="mt-2 text-sm text-muted">
              {formatDate(stay.check_in)} – {formatDate(stay.check_out)}
            </p>
            <p className="text-sm text-muted">{stay.room_type}</p>
            {badge ? (
              <span className="mt-3 inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">
                {badge}
              </span>
            ) : null}

            <div className="mt-6 space-y-2">
              <p className="text-xs uppercase tracking-[0.2em] text-muted">Total price</p>
              {originalTotalPriceCents ? (
                <p className="text-sm text-slate-400 line-through">{formatCurrencyFromCents(originalTotalPriceCents)}</p>
              ) : null}
              <p className="text-3xl font-semibold text-ink">{formatCurrencyFromCents(totalPriceCents)}</p>
              <p className="text-sm text-muted">
                {stay.points} points • {formatCurrencyFromCents(stay.guest_price_per_point_cents)}/pt
              </p>
              {originalTotalPriceCents ? (
                <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-700">
                  Price reduced
                </span>
              ) : null}
            </div>

            <div className="my-5 h-px w-full bg-slate-200" />

            <Button asChild className="mt-6 w-full !text-white hover:!text-white visited:!text-white">
              <Link href={ctaHref} prefetch={false} className="!text-white hover:!text-white visited:!text-white">
                Book this stay
              </Link>
            </Button>
            <div className="mt-4 space-y-2 text-xs text-slate-500">
              <div className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Confirmed Disney reservation</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Secure contract transfer</span>
              </div>
              <div className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Payout released after proof</span>
              </div>
            </div>
            <Link href="/ready-stays" className="mt-3 block text-xs font-semibold text-muted hover:text-ink">
              Back to Ready Stays
            </Link>
          </Card>
        </aside>
      </div>
    </main>
  );
}

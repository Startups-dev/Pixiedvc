import { NextResponse } from "next/server";

import { isUserAdmin } from "@/lib/admin";
import { isOwnerLifecycleActive } from "@/lib/owner/lifecycle";
import { READY_STAYS_SHOWCASE_FLAGS } from "@/lib/ready-stays/showcase-config";
import { hasReadyStayExpiredBookingWindow } from "@/lib/ready-stays/effective-status";
import { FEE_PER_POINT_CENTS } from "@/lib/ready-stays/ownerPricing";
import { computeCapsForStay } from "@/lib/ready-stays/pricingEngine";
import { validateReadyStayRates } from "@/lib/ready-stays/price-policy";
import { resolveReadyStayCommittedBonusPerPointCents } from "@/lib/ready-stays/owner-payout";
import type { FoundingOwnerBonusFields } from "@/lib/founding-owner-bonus";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_STATUSES = new Set(["draft", "active", "test", "sold", "expired", "paused", "removed"]);
const TERMINAL_ADMIN_STATUSES = new Set(["sold", "expired", "removed"]);
const MUTABLE_ADMIN_FIELDS = [
  "slug",
  "title",
  "short_description",
  "image_url",
  "badge",
  "cta_label",
  "href",
  "featured",
  "priority",
  "sort_override",
  "placement_home",
  "placement_resort",
  "placement_search",
  "expires_at",
  "status",
  "sleeps",
  "owner_price_per_point_cents",
  "guest_price_per_point_cents",
  "original_guest_price_per_point_cents",
  "price_reduced_at",
] as const;

type ReadyStayMutationPayload = {
  id?: string;
  slug?: string | null;
  title?: string | null;
  short_description?: string | null;
  image_url?: string | null;
  badge?: string | null;
  cta_label?: string | null;
  href?: string | null;
  featured?: boolean;
  priority?: number;
  sort_override?: number | null;
  placement_home?: boolean;
  placement_resort?: boolean;
  placement_search?: boolean;
  expires_at?: string | null;
  status?: string;
  sleeps?: number;
  owner_id?: string;
  rental_id?: string;
  resort_id?: string;
  check_in?: string;
  check_out?: string;
  points?: number;
  room_type?: string;
  season_type?: string;
  owner_price_per_point_cents?: number;
  guest_price_per_point_cents?: number;
  original_guest_price_per_point_cents?: number;
  price_reduced_at?: string | null;
};

function normalizeText(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function isValidDate(value: unknown) {
  if (typeof value !== "string") return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime());
}

function validateActiveFields(payload: ReadyStayMutationPayload) {
  if (payload.status !== "active") return null;
  if (!normalizeText(payload.slug)) return "Slug is required for active Ready Stays.";
  if (!normalizeText(payload.title)) return "Title is required for active Ready Stays.";
  if (!normalizeText(payload.image_url)) return "Image URL is required for active Ready Stays.";
  if (!Number.isFinite(Number(payload.sleeps)) || Number(payload.sleeps) < 1)
    return "Sleeps must be at least 1 for active Ready Stays.";
  return null;
}

function validateDates(payload: ReadyStayMutationPayload) {
  if (payload.check_in && !isValidDate(payload.check_in)) return "Invalid check-in date.";
  if (payload.check_out && !isValidDate(payload.check_out)) return "Invalid check-out date.";
  if (payload.expires_at && !isValidDate(payload.expires_at)) return "Invalid expires_at timestamp.";

  if (payload.check_in && payload.check_out) {
    const checkIn = new Date(payload.check_in);
    const checkOut = new Date(payload.check_out);
    if (checkOut <= checkIn) return "Check-out must be after check-in.";
  }

  return null;
}

function hasAdminMutationFields(payload: ReadyStayMutationPayload) {
  return MUTABLE_ADMIN_FIELDS.some((field) => payload[field] !== undefined);
}

function normalizePayload(payload: ReadyStayMutationPayload, createMode = false) {
  const normalizedOwnerPrice =
    Number.isFinite(Number(payload.owner_price_per_point_cents))
      ? Number(payload.owner_price_per_point_cents)
      : undefined;
  const normalizedGuestPrice =
    Number.isFinite(Number(payload.guest_price_per_point_cents))
      ? Number(payload.guest_price_per_point_cents)
      : undefined;

  let ownerPriceForSave = normalizedOwnerPrice;
  let guestPriceForSave = normalizedGuestPrice;

  if (createMode && normalizedOwnerPrice != null) {
    guestPriceForSave = normalizedOwnerPrice + FEE_PER_POINT_CENTS;
  } else if (createMode && normalizedGuestPrice != null) {
    ownerPriceForSave = normalizedGuestPrice - FEE_PER_POINT_CENTS;
  }

  const normalized: Record<string, unknown> = {
    slug: normalizeText(payload.slug),
    title: normalizeText(payload.title),
    short_description: normalizeText(payload.short_description),
    image_url: normalizeText(payload.image_url),
    badge: normalizeText(payload.badge),
    cta_label: normalizeText(payload.cta_label),
    href: normalizeText(payload.href),
    expires_at: normalizeText(payload.expires_at),
    featured: payload.featured,
    placement_home: payload.placement_home,
    placement_resort: payload.placement_resort,
    placement_search: payload.placement_search,
    sort_override: payload.sort_override,
    priority: payload.priority,
    status: payload.status,
    sleeps: payload.sleeps,
    owner_price_per_point_cents: ownerPriceForSave,
    guest_price_per_point_cents: guestPriceForSave,
  };

  if (createMode) {
    Object.assign(normalized, {
      owner_id: payload.owner_id,
      rental_id: payload.rental_id,
      resort_id: payload.resort_id,
      check_in: payload.check_in,
      check_out: payload.check_out,
      points: payload.points,
      room_type: normalizeText(payload.room_type),
      season_type: normalizeText(payload.season_type),
    });
  }

  return Object.fromEntries(Object.entries(normalized).filter(([, value]) => value !== undefined));
}

async function assertAdmin() {
  const sessionClient = await createSupabaseServerClient();
  const {
    data: { user },
  } = await sessionClient.auth.getUser();

  let profileRole: string | null = null;
  if (user?.id) {
    const { data: profile } = await sessionClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
    profileRole = profile?.role ?? null;
  }

  const appRole = (user?.app_metadata?.role as string | undefined) ?? null;
  const allowed =
    !!user &&
    isUserAdmin({
      profileRole,
      appRole,
      email: user.email ?? null,
    });

  if (!allowed) {
    return { ok: false as const, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  if (!READY_STAYS_SHOWCASE_FLAGS.enableReadyStaysAdmin) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Ready Stays admin is disabled by feature flag." }, { status: 403 }),
    };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return { ok: false as const, response: NextResponse.json({ error: "Service role not configured." }, { status: 500 }) };
  }

  return { ok: true as const, adminClient };
}

export async function GET() {
  const guard = await assertAdmin();
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.adminClient
    .from("ready_stays")
    .select(
      "id, slug, title, short_description, status, featured, priority, sort_override, placement_home, placement_resort, placement_search, check_in, check_out, points, sleeps, image_url, badge, cta_label, href, expires_at, owner_id, rental_id, resort_id, room_type, season_type, owner_price_per_point_cents, guest_price_per_point_cents, original_guest_price_per_point_cents, price_reduced_at, created_at, updated_at, resorts(name, slug)",
    )
    .order("created_at", { ascending: false })
    .limit(300);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(request: Request) {
  const guard = await assertAdmin();
  if (!guard.ok) return guard.response;

  const payload = (await request.json().catch(() => ({}))) as ReadyStayMutationPayload;
  if ((payload.status === "active" || payload.status === "test") && hasReadyStayExpiredBookingWindow({ check_out: payload.check_out, expires_at: payload.expires_at })) {
    return NextResponse.json({ error: "Expired Ready Stays cannot be published." }, { status: 409 });
  }
  if (!payload.owner_id || !payload.rental_id || !payload.resort_id) {
    return NextResponse.json({ error: "owner_id, rental_id, and resort_id are required." }, { status: 400 });
  }
  if (!payload.check_in || !payload.check_out || !payload.room_type || !payload.season_type) {
    return NextResponse.json({ error: "check_in, check_out, room_type, and season_type are required." }, { status: 400 });
  }

  if (!Number.isFinite(Number(payload.points)) || Number(payload.points) < 1) {
    return NextResponse.json({ error: "points must be a positive number." }, { status: 400 });
  }

  if (!Number.isFinite(Number(payload.owner_price_per_point_cents)) || !Number.isFinite(Number(payload.guest_price_per_point_cents))) {
    return NextResponse.json({ error: "Owner and guest point prices are required." }, { status: 400 });
  }

  if (Number(payload.guest_price_per_point_cents) < FEE_PER_POINT_CENTS) {
    return NextResponse.json({ error: "Guest price must be at least Pixie fee amount." }, { status: 400 });
  }

  const status = payload.status ?? "draft";
  if (!ALLOWED_STATUSES.has(status)) {
    return NextResponse.json({ error: "Invalid status." }, { status: 400 });
  }
  payload.status = status;

  const dateError = validateDates(payload);
  if (dateError) return NextResponse.json({ error: dateError }, { status: 400 });

  const activeError = validateActiveFields(payload);
  if (activeError) return NextResponse.json({ error: activeError }, { status: 400 });

  if (status === "active" || status === "test") {
    const { data: ownerRecord, error: ownerError } = await guard.adminClient
      .from("owners")
      .select("id, user_id, lifecycle_status")
      .or(`id.eq.${payload.owner_id},user_id.eq.${payload.owner_id}`)
      .maybeSingle();

    if (ownerError) {
      return NextResponse.json({ error: ownerError.message }, { status: 500 });
    }

    if (!isOwnerLifecycleActive(ownerRecord)) {
      return NextResponse.json({ error: "Owner account is not active for new Ready Stay listings." }, { status: 409 });
    }
  }

  const insertPayload = normalizePayload(payload, true);

  const { data, error } = await guard.adminClient
    .from("ready_stays")
    .insert(insertPayload)
    .select("id")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, id: data.id });
}

export async function PATCH(request: Request) {
  const guard = await assertAdmin();
  if (!guard.ok) return guard.response;

  const payload = (await request.json().catch(() => ({}))) as ReadyStayMutationPayload;
  if (!payload.id) {
    return NextResponse.json({ error: "id is required." }, { status: 400 });
  }

  if (payload.status && !ALLOWED_STATUSES.has(payload.status)) {
    return NextResponse.json({ error: "Invalid status." }, { status: 400 });
  }

  if (
    Number.isFinite(Number(payload.guest_price_per_point_cents)) &&
    Number(payload.guest_price_per_point_cents) < FEE_PER_POINT_CENTS
  ) {
    return NextResponse.json({ error: "Guest price must be at least Pixie fee amount." }, { status: 400 });
  }

  const { data: currentReadyStay, error: currentReadyStayError } = await guard.adminClient
    .from("ready_stays")
    .select("id, status, verification_status, owner_id, points, check_in, check_out, expires_at, owner_price_per_point_cents, guest_price_per_point_cents, founding_bonus_per_point_cents, verification_submitted_at, created_at, resorts(calculator_code)")
    .eq("id", payload.id)
    .maybeSingle();

  if (currentReadyStayError) {
    return NextResponse.json({ error: currentReadyStayError.message }, { status: 500 });
  }

  if (!currentReadyStay) {
    return NextResponse.json({ error: "Ready Stay not found." }, { status: 404 });
  }

  if ((payload.status === "active" || payload.status === "test") && hasReadyStayExpiredBookingWindow({ check_out: payload.check_out ?? currentReadyStay.check_out, expires_at: payload.expires_at ?? currentReadyStay.expires_at })) {
    return NextResponse.json({ error: "Expired Ready Stays cannot be published or republished." }, { status: 409 });
  }

  if (
    hasAdminMutationFields(payload) &&
    (TERMINAL_ADMIN_STATUSES.has(currentReadyStay.status) || currentReadyStay.verification_status === "rejected")
  ) {
    return NextResponse.json(
      { error: "This Ready Stay is historical and cannot be edited. View it in history/audit instead." },
      { status: 409 },
    );
  }

  if (payload.status === "active" && currentReadyStay.verification_status !== "approved") {
    return NextResponse.json(
      { error: "Use the Ready Stay approval action before publishing this listing." },
      { status: 409 },
    );
  }

  const editingRates = payload.owner_price_per_point_cents !== undefined || payload.guest_price_per_point_cents !== undefined;
  if (editingRates) {
    const ownerBaseRatePerPointCents = payload.owner_price_per_point_cents ?? currentReadyStay.owner_price_per_point_cents;
    const guestPricePerPointCents = payload.guest_price_per_point_cents ?? currentReadyStay.guest_price_per_point_cents;
    if (!Number.isSafeInteger(Number(ownerBaseRatePerPointCents)) || !Number.isSafeInteger(Number(guestPricePerPointCents))) {
      return NextResponse.json({ error: "A saved guest price and integer owner base rate are required to edit Ready Stay pricing." }, { status: 400 });
    }

    let ownerBonus: FoundingOwnerBonusFields | null = null;
    if (currentReadyStay.founding_bonus_per_point_cents == null && currentReadyStay.owner_id) {
      let ownerResult = await guard.adminClient.from("owners")
        .select("id, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at")
        .eq("user_id", currentReadyStay.owner_id).maybeSingle();
      if (ownerResult.error) return NextResponse.json({ error: "Unable to verify the Ready Stay Founders snapshot." }, { status: 500 });
      if (!ownerResult.data) {
        ownerResult = await guard.adminClient.from("owners")
          .select("id, founding_owner_bonus_cents_per_point, founding_owner_bonus_started_at, founding_owner_bonus_expires_at")
          .eq("id", currentReadyStay.owner_id).maybeSingle();
        if (ownerResult.error) return NextResponse.json({ error: "Unable to verify the Ready Stay Founders snapshot." }, { status: 500 });
      }
      ownerBonus = ownerResult.data;
    }
    const foundingBonusPerPointCents = resolveReadyStayCommittedBonusPerPointCents({
      committedBonusCents: currentReadyStay.founding_bonus_per_point_cents ?? null,
      owner: ownerBonus,
      verificationSubmittedAt: currentReadyStay.verification_submitted_at,
      createdAt: currentReadyStay.created_at,
      fallbackAt: new Date(),
    });
    const ratesValid = validateReadyStayRates({
      guestPricePerPointCents: Number(guestPricePerPointCents),
      ownerBaseRatePerPointCents: Number(ownerBaseRatePerPointCents),
      foundingBonusPerPointCents,
    });
    if (!ratesValid.valid) {
      return NextResponse.json({ error: "Owner base and committed Founders bonus must fit within the listing's guest price." }, { status: 400 });
    }

    if (payload.guest_price_per_point_cents !== undefined) {
      const nestedResort = currentReadyStay.resorts;
      const resort = Array.isArray(nestedResort) ? nestedResort[0] : nestedResort;
      const cap = computeCapsForStay({
        checkIn: payload.check_in ?? currentReadyStay.check_in,
        checkOut: payload.check_out ?? currentReadyStay.check_out,
        resortCalculatorCode: resort?.calculator_code ?? null,
      });
      if (Number(guestPricePerPointCents) > cap.strictestCapCents) {
        return NextResponse.json({ error: "Guest price exceeds the authoritative season and resort cap." }, { status: 400 });
      }
    }
  }

  const dateError = validateDates(payload);
  if (dateError) return NextResponse.json({ error: dateError }, { status: 400 });

  const activeError = validateActiveFields(payload);
  if (activeError) return NextResponse.json({ error: activeError }, { status: 400 });

  if (payload.status === "active") {
    const { data: readyStay, error: readyStayError } = await guard.adminClient
      .from("ready_stays")
      .select("id, owner:profiles!ready_stays_owner_id_fkey(owners!owners_user_id_fkey(lifecycle_status))")
      .eq("id", payload.id)
      .maybeSingle();

    if (readyStayError) {
      return NextResponse.json({ error: readyStayError.message }, { status: 500 });
    }

    const nestedProfiles = readyStay?.owner;
    const profile = Array.isArray(nestedProfiles) ? nestedProfiles[0] : nestedProfiles;
    const nestedOwners = profile?.owners;
    const owner = Array.isArray(nestedOwners) ? nestedOwners[0] : nestedOwners;
    const ownerLifecycleStatus = owner?.lifecycle_status ?? "active";

    if (ownerLifecycleStatus !== "active") {
      return NextResponse.json({ error: "Owner account is not active for new Ready Stay listings." }, { status: 409 });
    }
  }

  const updatePayload = normalizePayload(payload, false);

  const { error } = await guard.adminClient.from("ready_stays").update(updatePayload).eq("id", payload.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const guard = await assertAdmin();
  if (!guard.ok) return guard.response;

  const payload = (await request.json().catch(() => ({}))) as { id?: string; purge?: boolean };
  if (!payload.id) {
    return NextResponse.json({ error: "id is required." }, { status: 400 });
  }

  if (payload.purge && !READY_STAYS_SHOWCASE_FLAGS.enableReadyStaysAdminPurge) {
    return NextResponse.json({ error: "Ready Stays physical purge is disabled by feature flag." }, { status: 403 });
  }

  const { data: currentReadyStay, error: currentReadyStayError } = await guard.adminClient
    .from("ready_stays")
    .select("id, status, verification_status")
    .eq("id", payload.id)
    .maybeSingle();

  if (currentReadyStayError) {
    return NextResponse.json({ error: currentReadyStayError.message }, { status: 500 });
  }

  if (!currentReadyStay) {
    return NextResponse.json({ error: "Ready Stay not found." }, { status: 404 });
  }

  if (!payload.purge && TERMINAL_ADMIN_STATUSES.has(currentReadyStay.status)) {
    return NextResponse.json(
      { error: "This Ready Stay is already historical and cannot be removed again." },
      { status: 409 },
    );
  }

  if (!payload.purge && currentReadyStay.verification_status === "rejected") {
    return NextResponse.json(
      { error: "Rejected Ready Stays are audit records and cannot be removed again." },
      { status: 409 },
    );
  }

  const operation = payload.purge
    ? guard.adminClient.from("ready_stays").delete().eq("id", payload.id)
    : guard.adminClient
        .from("ready_stays")
        .update({ status: "removed", placement_home: false, placement_resort: false, placement_search: false })
        .eq("id", payload.id);

  const { error } = await operation;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

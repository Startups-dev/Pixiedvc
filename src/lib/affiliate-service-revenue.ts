export type ServiceRevenueInput = {
  guestAccommodationCents: number | null | undefined;
  ownerPayoutCents: number | null | undefined;
  currency: string | null | undefined;
  commissionRate: number | null | undefined;
};

export type ServiceRevenueResult =
  | {
      eligible: true;
      currency: "USD";
      guestAccommodationCents: number;
      ownerPayoutCents: number;
      serviceRevenueCents: number;
      commissionRate: number;
      commissionCents: number;
      basis: "guest_accommodation_cents_minus_locked_owner_payout_cents";
    }
  | { eligible: false; reason: "guest_amount_missing" | "owner_payout_missing" | "currency_unavailable" | "unsupported_currency" | "invalid_amount" | "negative_service_revenue" | "commission_rate_unavailable" };

/** Calculates only from stored guest accommodation and locked owner payout amounts. */
export function calculateAffiliateServiceRevenue(input: ServiceRevenueInput): ServiceRevenueResult {
  const guest = input.guestAccommodationCents;
  const owner = input.ownerPayoutCents;
  if (guest == null) return { eligible: false, reason: "guest_amount_missing" };
  if (owner == null) return { eligible: false, reason: "owner_payout_missing" };
  if (!input.currency) return { eligible: false, reason: "currency_unavailable" };
  if (input.currency.toUpperCase() !== "USD") return { eligible: false, reason: "unsupported_currency" };
  if (!Number.isSafeInteger(guest) || !Number.isSafeInteger(owner) || guest < 0 || owner < 0) return { eligible: false, reason: "invalid_amount" };
  const rate = input.commissionRate;
  if (rate == null || !Number.isFinite(rate) || rate < 0 || rate > 1) return { eligible: false, reason: "commission_rate_unavailable" };
  const serviceRevenueCents = guest - owner;
  if (serviceRevenueCents < 0) return { eligible: false, reason: "negative_service_revenue" };
  return {
    eligible: true,
    currency: "USD",
    guestAccommodationCents: guest,
    ownerPayoutCents: owner,
    serviceRevenueCents,
    commissionRate: rate,
    commissionCents: Math.round(serviceRevenueCents * rate),
    basis: "guest_accommodation_cents_minus_locked_owner_payout_cents",
  };
}

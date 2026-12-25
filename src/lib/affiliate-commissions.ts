export function calculateCommission(serviceRevenue: number | null | undefined, commissionRate: number | null | undefined) {
  const base = Number(serviceRevenue ?? 0);
  const rate = Number(commissionRate ?? 0);
  if (!Number.isFinite(base) || !Number.isFinite(rate)) return 0;
  return Math.round(base * rate * 100) / 100;
}

export function serviceRevenueCents(guestCents: number, ownerPayoutCents: number): number | null {
  if (!Number.isSafeInteger(guestCents) || !Number.isSafeInteger(ownerPayoutCents) || guestCents < 0 || ownerPayoutCents < 0 || ownerPayoutCents > guestCents) return null;
  return guestCents - ownerPayoutCents;
}

export function commissionRateForTier(tier: string | null | undefined): number | null {
  switch ((tier ?? "").trim().toLowerCase()) {
    case "partner": case "basic": case "standard": return 0.10;
    case "verified partner": case "verified": return 0.125;
    case "ambassador": case "elite": return 0.15;
    default: return null;
  }
}

export function commissionRateForAffiliate(tier: string | null | undefined, storedRate: number | null | undefined): number | null {
  const tierRate = commissionRateForTier(tier);
  if (tierRate == null) return null;
  if (storedRate == null || !Number.isFinite(storedRate)) return tierRate;
  const legacyRate = tierRate === 0.10 ? 0.06 : tierRate === 0.125 ? 0.07 : 0.08;
  const matches = (value: number) => Math.abs(storedRate - value) < 0.0005;
  return matches(tierRate) || matches(legacyRate) ? tierRate : null;
}

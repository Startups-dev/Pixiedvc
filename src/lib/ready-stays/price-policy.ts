import { READY_STAY_PLATFORM_FEE_PER_POINT_CENTS } from "@/lib/ready-stays/pricing";
import { FOUNDING_OWNER_BONUS_CENTS_PER_POINT } from "@/lib/founding-owner-bonus";

export const READY_STAY_MIN_PLATFORM_MARGIN_PER_POINT_CENTS =
  READY_STAY_PLATFORM_FEE_PER_POINT_CENTS - FOUNDING_OWNER_BONUS_CENTS_PER_POINT;

export type ReadyStayRateValidation = {
  valid: boolean;
  reason: "invalid_rate" | "base_above_cap" | "total_above_cap" | null;
  maxBaseRatePerPointCents: number;
  maxTotalRatePerPointCents: number;
  marginPerPointCents: number | null;
};

export function validateReadyStayRates({
  guestPricePerPointCents,
  ownerBaseRatePerPointCents,
  foundingBonusPerPointCents,
}: {
  guestPricePerPointCents: number;
  ownerBaseRatePerPointCents: number;
  foundingBonusPerPointCents: number;
}): ReadyStayRateValidation {
  const maxBaseRatePerPointCents = guestPricePerPointCents - READY_STAY_PLATFORM_FEE_PER_POINT_CENTS;
  const maxTotalRatePerPointCents = guestPricePerPointCents - READY_STAY_MIN_PLATFORM_MARGIN_PER_POINT_CENTS;
  const marginPerPointCents = guestPricePerPointCents - ownerBaseRatePerPointCents - foundingBonusPerPointCents;

  let reason: ReadyStayRateValidation["reason"] = null;
  if (
    !Number.isSafeInteger(guestPricePerPointCents) || guestPricePerPointCents <= 0 ||
    !Number.isSafeInteger(ownerBaseRatePerPointCents) || ownerBaseRatePerPointCents <= 0 ||
    !Number.isSafeInteger(foundingBonusPerPointCents) || foundingBonusPerPointCents < 0
  ) {
    reason = "invalid_rate";
  } else if (ownerBaseRatePerPointCents > maxBaseRatePerPointCents) {
    reason = "base_above_cap";
  } else if (ownerBaseRatePerPointCents + foundingBonusPerPointCents > maxTotalRatePerPointCents) {
    reason = "total_above_cap";
  }

  return {
    valid: reason === null,
    reason,
    maxBaseRatePerPointCents,
    maxTotalRatePerPointCents,
    marginPerPointCents: Number.isSafeInteger(marginPerPointCents) ? marginPerPointCents : null,
  };
}

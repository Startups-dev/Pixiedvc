import { type ReadyStaySeason } from "@/lib/ready-stays/pricing";
import { computeCapsForStay } from "@/lib/ready-stays/pricingEngine";
import { PLATFORM_FEE_PER_POINT_CENTS, PLATFORM_FEE_PER_POINT_DOLLARS } from "@/lib/platform-pricing";

const DOLLARS_TO_CENTS = 100;

export const FEE_PER_POINT = PLATFORM_FEE_PER_POINT_DOLLARS;
export const FEE_PER_POINT_CENTS = PLATFORM_FEE_PER_POINT_CENTS;
export const GLOBAL_MIN_OWNER_PAYOUT = 14;

export function getStayGuestPriceCap({
  checkIn,
  checkOut,
  resortCalculatorCode,
}: {
  checkIn: string;
  checkOut?: string | null;
  resortCalculatorCode?: string | null;
}): { capDollars: number; seasonType: ReadyStaySeason } {
  const caps = computeCapsForStay({ checkIn, checkOut, resortCalculatorCode });

  return {
    capDollars: caps.strictestCapCents / DOLLARS_TO_CENTS,
    seasonType: caps.strictestSeasonType as ReadyStaySeason,
  };
}

export function getMaxOwnerPayout({
  checkIn,
  checkOut,
  resortCalculatorCode,
}: {
  checkIn: string;
  checkOut?: string | null;
  resortCalculatorCode?: string | null;
}) {
  const { capDollars } = getStayGuestPriceCap({ checkIn, checkOut, resortCalculatorCode });
  return Math.max(0, capDollars - FEE_PER_POINT);
}

export function getSuggestedOwnerPayouts({
  checkIn,
  checkOut,
  resortCalculatorCode,
}: {
  checkIn: string;
  checkOut?: string | null;
  resortCalculatorCode?: string | null;
}) {
  const maxOwnerPayout = getMaxOwnerPayout({ checkIn, checkOut, resortCalculatorCode });
  const max = Math.floor(maxOwnerPayout);
  const options = [max - 2, max - 1, max].map((value) =>
    Math.max(GLOBAL_MIN_OWNER_PAYOUT, value),
  );

  const unique: number[] = [];
  for (const value of options) {
    if (value > 0 && !unique.includes(value) && value <= max) unique.push(value);
  }

  if (unique.length === 0 && max > 0) return [max];
  return unique;
}

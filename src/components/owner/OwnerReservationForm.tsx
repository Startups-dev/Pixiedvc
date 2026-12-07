"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  dvcAccommodationIdentityKey,
  getDvcAccommodationOptions,
} from "../../../packages/pixiedvc-calculator/src/engine/accommodations";
import { getMaxOwnerPayout, getStayGuestPriceCap, getSuggestedOwnerPayouts } from "@/lib/ready-stays/ownerPricing";
import { calculateReadyStayPayoutBreakdown } from "@/lib/ready-stays/payout-calculation";
import { getDefaultReadyStayCheckout } from "@/lib/ready-stays/date-input";
import { validateReadyStayRates } from "@/lib/ready-stays/price-policy";

type ResortOption = {
  id: string;
  name: string;
  calculator_code: string | null;
};

type OwnerReservationFormProps = {
  resorts: ResortOption[];
  foundingOwnerBonusCentsPerPoint?: number;
};

function formatDollars(value: number) {
  return `$${value.toFixed(2)}`;
}

function seasonLabel(season: string) {
  switch (season) {
    case "christmas":
      return "Christmas";
    case "halloween":
      return "Halloween";
    case "marathon":
      return "Marathon";
    case "spring_break":
      return "Spring Break";
    case "high":
      return "High Season";
    default:
      return "Normal Season";
  }
}

function getReservationProofMimeType(file: File) {
  const normalizedType = file.type.toLowerCase();
  if (normalizedType === "application/pdf" || normalizedType === "image/jpeg" || normalizedType === "image/png") {
    return normalizedType;
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".pdf")) return "application/pdf";
  if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) return "image/jpeg";
  if (lowerName.endsWith(".png")) return "image/png";
  return null;
}

export default function OwnerReservationForm({
  resorts,
  foundingOwnerBonusCentsPerPoint = 0,
}: OwnerReservationFormProps) {
  const router = useRouter();
  const [resortId, setResortId] = useState("");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [accommodationKey, setAccommodationKey] = useState("");
  const [points, setPoints] = useState("");
  const [calculatedPoints, setCalculatedPoints] = useState<number | null>(null);
  const [pointsQuoteLoading, setPointsQuoteLoading] = useState(false);
  const [pointsQuoteError, setPointsQuoteError] = useState<string | null>(null);
  const [pointsManuallyEdited, setPointsManuallyEdited] = useState(false);
  const pointsValueRef = useRef(points);
  const pointsManuallyEditedRef = useRef(pointsManuallyEdited);
  const [confirmationNumber, setConfirmationNumber] = useState("");
  const [reservationProofFile, setReservationProofFile] = useState<File | null>(null);
  const [ownerPayoutPerPoint, setOwnerPayoutPerPoint] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sortedResorts = useMemo(
    () => [...resorts].sort((a, b) => a.name.localeCompare(b.name)),
    [resorts],
  );
  const selectedResort = useMemo(
    () => sortedResorts.find((resort) => resort.id === resortId) ?? null,
    [sortedResorts, resortId],
  );
  const accommodationOptions = useMemo(() => {
    const calculatorCode = selectedResort?.calculator_code?.toUpperCase() ?? null;
    if (!calculatorCode) return [];
    return getDvcAccommodationOptions(calculatorCode);
  }, [selectedResort]);
  const selectedAccommodation = useMemo(
    () =>
      accommodationOptions.find((option) => dvcAccommodationIdentityKey(option) === accommodationKey) ?? null,
    [accommodationOptions, accommodationKey],
  );

  const pricing = useMemo(() => {
    if (!checkIn) return null;

    const resortCalculatorCode = selectedResort?.calculator_code ?? null;
    const cap = getStayGuestPriceCap({ checkIn, checkOut: checkOut || null, resortCalculatorCode });
    const maxOwnerPayout = getMaxOwnerPayout({ checkIn, checkOut: checkOut || null, resortCalculatorCode });
    const suggestions = getSuggestedOwnerPayouts({ checkIn, checkOut: checkOut || null, resortCalculatorCode });

    return {
      seasonType: cap.seasonType,
      capDollars: cap.capDollars,
      guestPricePerPointCents: Math.round(cap.capDollars * 100),
      maxOwnerPayout,
      suggestions,
    };
  }, [checkIn, checkOut, selectedResort?.calculator_code]);

  const ownerPayout = Number(ownerPayoutPerPoint);
  const ownerPayoutValid = Number.isFinite(ownerPayout) && ownerPayout > 0;
  const rateValidation = pricing && ownerPayoutValid
    ? validateReadyStayRates({
        guestPricePerPointCents: pricing.guestPricePerPointCents,
        ownerBaseRatePerPointCents: Math.round(ownerPayout * 100),
        foundingBonusPerPointCents: foundingOwnerBonusCentsPerPoint,
      })
    : null;
  const payoutTooHigh = Boolean(rateValidation && !rateValidation.valid);
  const hasConfirmationNumber = confirmationNumber.trim().length > 0;
  const pointsCount = Number(points);
  const payoutBreakdown = ownerPayoutValid && Number.isFinite(pointsCount) && pointsCount > 0
    ? calculateReadyStayPayoutBreakdown({
        points: pointsCount,
        ownerBaseRatePerPointCents: Math.round(ownerPayout * 100),
        foundingBonusPerPointCents: foundingOwnerBonusCentsPerPoint,
        guestPricePerPointCents: pricing?.guestPricePerPointCents ?? 0,
      })
    : null;
  const totalOwnerPayout = payoutBreakdown?.ownerTotalCents == null ? null : payoutBreakdown.ownerTotalCents / 100;
  const foundingBonusForStay = payoutBreakdown?.foundingBonusTotalCents == null
    ? null
    : payoutBreakdown.foundingBonusTotalCents / 100;

  useEffect(() => {
    pointsValueRef.current = points;
    pointsManuallyEditedRef.current = pointsManuallyEdited;
  }, [points, pointsManuallyEdited]);

  useEffect(() => {
    if (!selectedResort?.calculator_code || !selectedAccommodation || !checkIn || !checkOut) {
      setPointsQuoteLoading(false);
      setPointsQuoteError(null);
      setCalculatedPoints(null);
      return;
    }

    const accommodation = selectedAccommodation;
    let cancelled = false;

    async function quotePoints() {
      setPointsQuoteLoading(true);
      setPointsQuoteError(null);

      try {
        const response = await fetch("/api/owner/points-quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            resort_code: accommodation.resortCode,
            room_code: accommodation.roomCode,
            view_code: accommodation.viewCode,
            check_in: checkIn,
            check_out: checkOut,
          }),
        });

        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
          total_points?: number;
        };

        if (!response.ok || !Number.isFinite(payload.total_points)) {
          throw new Error(payload.error || "Unable to calculate points.");
        }

        if (cancelled) return;

        const nextPoints = Number(payload.total_points);
        setCalculatedPoints(nextPoints);

        if (!pointsManuallyEditedRef.current || pointsValueRef.current.trim() === "") {
          setPoints(String(nextPoints));
        }
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Unable to calculate points for this accommodation.";
        setCalculatedPoints(null);
        setPointsQuoteError(message);
      } finally {
        if (!cancelled) {
          setPointsQuoteLoading(false);
        }
      }
    }

    quotePoints();

    return () => {
      cancelled = true;
    };
  }, [resortId, selectedResort?.calculator_code, selectedAccommodation, checkIn, checkOut]);

  useEffect(() => {
    if (!pointsManuallyEdited && points.trim() === "" && calculatedPoints !== null) {
      setPoints(String(calculatedPoints));
    }
  }, [points, pointsManuallyEdited, calculatedPoints]);

  useEffect(() => {
    setOwnerPayoutPerPoint("");
  }, [resortId, accommodationKey, checkIn, checkOut]);

  useEffect(() => {
    if (!accommodationOptions.length) {
      if (accommodationKey) {
        setAccommodationKey("");
      }
      return;
    }

    const currentStillValid = accommodationOptions.some(
      (option) => dvcAccommodationIdentityKey(option) === accommodationKey,
    );
    if (!currentStillValid) {
      setAccommodationKey("");
    }
  }, [accommodationOptions, accommodationKey]);

  async function uploadReservationProof(rentalId: string) {
    if (!reservationProofFile) {
      throw new Error("Upload reservation proof before submitting this Ready Stay.");
    }

    const mimeType = getReservationProofMimeType(reservationProofFile);
    if (!mimeType) {
      throw new Error("Reservation proof must be a JPG, JPEG, PNG, or PDF file.");
    }

    const startResponse = await fetch("/api/rental-docs/start-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        rental_id: rentalId,
        doc_type: "disney_confirmation_email",
        mime_type: mimeType,
        size_bytes: reservationProofFile.size,
      }),
    });

    if (!startResponse.ok) {
      const payload = (await startResponse.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error || "Unable to start the reservation proof upload.");
    }

    const startPayload = (await startResponse.json()) as { signed_url: string; object_path: string };
    const uploadResponse = await fetch(startPayload.signed_url, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "x-upsert": "false",
        "Cache-Control": "max-age=0",
      },
      body: reservationProofFile,
    });

    if (!uploadResponse.ok) {
      throw new Error("Unable to upload the reservation proof.");
    }

    const finalizeResponse = await fetch("/api/rental-docs/finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: rentalId,
        object_path: startPayload.object_path,
        original_name: reservationProofFile.name,
        doc_type: "disney_confirmation_email",
        size_bytes: reservationProofFile.size,
      }),
    });

    if (!finalizeResponse.ok) {
      throw new Error("We uploaded the reservation proof, but could not save it.");
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!ownerPayoutValid) {
      setError("Enter a valid payout per point.");
      return;
    }

    if (rateValidation && !rateValidation.valid) {
      setError(`Too high - the maximum allowed is ${formatDollars((rateValidation.maxBaseRatePerPointCents ?? 0) / 100)}/pt for these dates.`);
      return;
    }

    if (hasConfirmationNumber && !reservationProofFile) {
      setError("Upload reservation proof before submitting this Ready Stay.");
      return;
    }

    if (!selectedAccommodation) {
      setError("Select the exact accommodation for this reservation.");
      return;
    }

    setSubmitting(true);
    let createdRentalId: string | null = null;

    try {
      const response = await fetch("/api/owner/rentals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resort_id: resortId || null,
          check_in: checkIn || null,
          check_out: checkOut || null,
          room_type: selectedAccommodation.displayLabel || null,
          calculator_room_code: selectedAccommodation.roomCode,
          calculator_view_code: selectedAccommodation.viewCode,
          points: points ? Number(points) : null,
          confirmation_number: confirmationNumber || null,
          confirmation_uploaded: hasConfirmationNumber,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Unable to save reservation.");
      }

      createdRentalId = payload.rentalId as string;

      if (hasConfirmationNumber) {
        await uploadReservationProof(createdRentalId);

        const listingResponse = await fetch("/api/owner/ready-stays", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rental_id: createdRentalId,
            owner_price_per_point_cents: Math.round(ownerPayout * 100),
          }),
        });

        const listingPayload = (await listingResponse.json().catch(() => ({}))) as {
          error?: string;
          id?: string | null;
          alreadyListed?: boolean;
          status?: string | null;
        };

        if (!listingResponse.ok) {
          throw new Error(listingPayload.error || "Reservation saved, but listing failed to publish.");
        }

        if (listingPayload.alreadyListed) {
          if (listingPayload.id) {
            router.push(`/owner/ready-stays/${listingPayload.id}`);
          } else {
            router.push("/owner/ready-stays?notice=already-listed");
          }
          router.refresh();
          return;
        }

        if (listingPayload.id) {
          router.push(`/owner/ready-stays/${listingPayload.id}?notice=submitted`);
          router.refresh();
          return;
        }

        router.push("/owner/ready-stays?notice=submitted");
        router.refresh();
        return;
      }

      router.push(`/owner/rentals/${createdRentalId}`);
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to save reservation.";
      setError(message);
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="w-full min-w-0 space-y-4" autoComplete="off">
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <label className="min-w-0 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
          Resort
          <select
            className="mt-2 w-full max-w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
            value={resortId}
            onChange={(event) => {
              setResortId(event.target.value);
              setAccommodationKey("");
            }}
            required
          >
            <option value="">Select resort</option>
            {sortedResorts.map((resort) => (
              <option key={resort.id} value={resort.id}>
                {resort.name}
                {resort.calculator_code ? ` (${resort.calculator_code})` : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="min-w-0 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
          Accommodation
          <select
            className="mt-2 w-full max-w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
            value={accommodationKey}
            onChange={(event) => setAccommodationKey(event.target.value)}
            required
            disabled={!accommodationOptions.length}
          >
            <option value="">{selectedResort ? "Select accommodation" : "Choose a resort first"}</option>
            {accommodationOptions.map((option) => {
              const key = dvcAccommodationIdentityKey(option);
              return (
                <option key={key} value={key}>
                  {option.displayLabel}
                </option>
              );
            })}
          </select>
        </label>
      </div>

      <div className="grid min-w-0 gap-4 md:grid-cols-3">
        <label className="min-w-0 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
          Check-in
          <input
            type="date"
            className="mt-2 w-full max-w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
            value={checkIn}
            onChange={(event) => {
              const nextCheckIn = event.target.value;
              setCheckIn(nextCheckIn);
              const nextCheckOut = getDefaultReadyStayCheckout(nextCheckIn, checkOut);
              if (nextCheckOut && nextCheckOut !== checkOut) setCheckOut(nextCheckOut);
            }}
            required
          />
        </label>

        <label className="min-w-0 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
          Check-out
          <input
            type="date"
            className="mt-2 w-full max-w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
            value={checkOut}
            onChange={(event) => setCheckOut(event.target.value)}
            min={checkIn || undefined}
            required
          />
        </label>

        <label className="min-w-0 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
          Points
          <input
            type="number"
            min="1"
            inputMode="numeric"
            className="mt-2 w-full max-w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
            value={points}
            onChange={(event) => {
              const nextValue = event.target.value;
              setPoints(nextValue);
              setPointsManuallyEdited(nextValue.trim() !== "");
            }}
            required
          />
          {pointsQuoteLoading ? (
            <p className="mt-2 text-xs text-slate-500">Calculating points...</p>
          ) : null}
          {pointsQuoteError ? (
            <p className="mt-2 text-xs text-rose-600">{pointsQuoteError}</p>
          ) : null}
          {calculatedPoints !== null && pointsManuallyEdited ? (
            <button
              type="button"
              className="mt-2 text-xs font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-900"
              onClick={() => {
                setPoints(String(calculatedPoints));
                setPointsManuallyEdited(false);
              }}
            >
              Use calculated points ({calculatedPoints})
            </button>
          ) : null}
        </label>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Pricing Tool</p>
          {pricing ? (
            <p className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">
              Strictest season: {seasonLabel(pricing.seasonType)} · Max owner payout{" "}
              {formatDollars(pricing.maxOwnerPayout)}/pt
            </p>
          ) : (
            <p className="text-xs text-slate-500">Choose dates to load season and cap.</p>
          )}
        </div>

        <label className="mt-3 block min-w-0 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
          Set your payout (owner base)
          <input
            type="number"
            min="1"
            step="0.01"
            inputMode="decimal"
            autoComplete="off"
            className="mt-2 w-full max-w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
            value={ownerPayoutPerPoint}
            onChange={(event) => {
              const nextValue = event.target.value;
              setOwnerPayoutPerPoint(nextValue);
            }}
            required
          />
        </label>
        {pricing && checkIn && checkOut ? (
          <p className="mt-2 text-xs text-slate-500">
            Maximum permitted owner base for these dates:{" "}
            <span className="font-semibold">{formatDollars(pricing.maxOwnerPayout)}/pt</span>. You can set any
            lower amount — higher isn’t allowed. Guest listing price stays at the seasonal cap.
          </p>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            Pick check-in and check-out to calculate your max payout and suggestions.
          </p>
        )}
        <p className="mt-1 text-xs">
          <Link href="/owner/ready-stays/faq" className="font-semibold text-brand hover:underline">
            Why is there a max payout? (Ready Stays FAQ)
          </Link>
        </p>
        {payoutTooHigh && pricing ? (
          <p className="mt-2 text-xs text-rose-600">
            Too high - the maximum allowed is {formatDollars(pricing.maxOwnerPayout)}/pt for these dates.
          </p>
        ) : null}

        {pricing && pricing.suggestions.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {pricing.suggestions.map((value, idx) => {
              const label = idx === 0 ? "Fast" : idx === 1 ? "Balanced" : "Max";
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setOwnerPayoutPerPoint(String(value));
                  }}
                  className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-300"
                >
                  {label} · {formatDollars(value)}/pt
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
          <p>Guest listing price: {pricing ? `${formatDollars(pricing.guestPricePerPointCents / 100)}/pt` : "—"}</p>
          <p>Maximum permitted owner base: {pricing ? `${formatDollars(pricing.maxOwnerPayout)}/pt` : "—"}</p>
          <p>Selected owner base: {ownerPayoutValid ? `${formatDollars(ownerPayout)}/pt` : "—"}</p>
          <p>Founders bonus: {formatDollars(foundingOwnerBonusCentsPerPoint / 100)}/pt{foundingBonusForStay !== null ? ` · ${formatDollars(foundingBonusForStay)} for this stay` : ""}</p>
          <p>Total owner payout: {totalOwnerPayout !== null ? formatDollars(totalOwnerPayout) : "—"}</p>
          <p>Hanna margin before processing fees and other costs: {payoutBreakdown?.hannaMarginAfterBonusCents != null && pointsCount > 0 ? `${formatDollars(payoutBreakdown.hannaMarginAfterBonusCents / pointsCount / 100)}/pt · ${formatDollars(payoutBreakdown.hannaMarginAfterBonusCents / 100)} total` : "—"}</p>
          <p className="mt-2 text-xs text-slate-500">
            Ready Stay season pricing differs from Custom Match Access tiers. The guest price is set by the season and resort cap; choosing a lower base payout increases HannaDVC’s margin before costs. An eligible Founders bonus is paid on top and does not raise the guest price.
          </p>
        </div>
      </div>

      <label className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
        Confirmation number
        <input
          className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
          value={confirmationNumber}
          onChange={(event) => setConfirmationNumber(event.target.value)}
        />
      </label>

      <label className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
        Reservation proof
        <input
          type="file"
          accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
          className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900"
          onChange={(event) => setReservationProofFile(event.target.files?.[0] ?? null)}
        />
        <p className="mt-2 text-xs normal-case tracking-normal text-slate-500">
          Upload a screenshot, PDF, or photo of your Disney confirmation email showing this reservation is already secured.
        </p>
      </label>

      {error ? (
        <div className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3">
          <p className="text-sm text-rose-700">{error}</p>
        </div>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="mt-3 inline-flex items-center rounded-full bg-[#0B1B3A] px-6 py-3 text-xs font-semibold uppercase tracking-[0.25em] text-white disabled:opacity-60"
      >
        {submitting ? "Saving…" : hasConfirmationNumber ? "Submit Ready Stay" : "Save Reservation"}
      </button>
    </form>
  );
}

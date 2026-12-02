import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildFoundersBonusHistory,
  loadOwnerFoundersBonusHistory,
} from "./founders-bonus-history";

const owner = {
  founding_owner_bonus_cents_per_point: 200,
  founding_owner_bonus_started_at: "2026-10-15T00:00:00.000Z",
  founding_owner_bonus_expires_at: "2028-10-15T00:00:00.000Z",
};

function baseInput(overrides: Partial<Parameters<typeof buildFoundersBonusHistory>[0]> = {}) {
  return {
    userId: "owner-user",
    ownerBonus: owner,
    rentals: [{
      id: "rental-1",
      owner_user_id: "owner-user",
      match_id: "match-1",
      booking_request_id: "booking-1",
      resort_code: "BCV",
      check_in: "2027-02-01",
      check_out: "2027-02-05",
      points_required: 26,
      rental_amount_cents: 65000,
      owner_base_rate_per_point_cents: 2300,
      owner_rate_per_point_cents: 2500,
      owner_total_cents: 65000,
      status: "completed",
      rental_milestones: [{ code: "disney_confirmation_uploaded", status: "completed" }],
    }],
    readyStays: [],
    payouts: [],
    matches: [{
      id: "match-1",
      booking_id: "booking-1",
      created_at: "2027-01-01T00:00:00.000Z",
      booking: {
        check_in: "2027-02-01",
        check_out: "2027-02-05",
        total_points: 26,
        primary_resort: { name: "Beach Club Villas" },
      },
    }],
    refundHistoryAvailable: true,
    ...overrides,
  } as Parameters<typeof buildFoundersBonusHistory>[0];
}

function readyStay(overrides: Record<string, unknown> = {}) {
  return {
    id: "stay-1",
    rental_id: "rental-ready-1",
    status: "active",
    verification_status: "approved",
    verification_submitted_at: "2026-11-20T00:00:00.000Z",
    founding_bonus_per_point_cents: 200,
    check_in: "2027-03-01",
    check_out: "2027-03-05",
    points: 26,
    owner_price_per_point_cents: 2300,
    resorts: { name: "Beach Club Villas" },
    ...overrides,
  };
}

describe("Founders bonus owner history", () => {
  it("uses saved payout snapshots and the existing 70/30 release schedule once", () => {
    const report = buildFoundersBonusHistory(baseInput({
      payouts: [
        { id: "payout-70", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "released", released_at: "2027-02-01" },
        { id: "payout-30", rental_id: "rental-1", stage: 30, amount_cents: 19500, status: "pending", released_at: null },
      ],
    }));

    expect(report.rows[0]).toMatchObject({
      resortLabel: "Beach Club Villas",
      points: 26,
      basePayoutCents: 59800,
      bonusCents: 5200,
      totalPayoutCents: 65000,
      paidBonusCents: 3640,
      awaitingBonusCents: 1560,
      paymentStatus: "Partially paid",
    });
    expect(report.paidCents).toBe(3640);
    expect(report.awaitingCents).toBe(1560);
  });

  it("counts the complete $52 bonus as paid when both payout stages are released", () => {
    const report = buildFoundersBonusHistory(baseInput({
      payouts: [
        { id: "payout-70", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "released", released_at: "2027-02-01" },
        { id: "payout-30", rental_id: "rental-1", stage: 30, amount_cents: 19500, status: "released", released_at: "2027-03-01" },
      ],
    }));
    expect(report.paidCents).toBe(5200);
    expect(report.awaitingCents).toBe(0);
  });

  it("shows zero for a non-Founder and does not infer a bonus from the current owner grant", () => {
    const report = buildFoundersBonusHistory(baseInput({
      ownerBonus: {
        founding_owner_bonus_cents_per_point: 200,
        founding_owner_bonus_started_at: "2027-02-01T00:00:00.000Z",
        founding_owner_bonus_expires_at: "2029-02-01T00:00:00.000Z",
      },
      matches: [{
        id: "match-1", booking_id: "booking-1", created_at: "2027-01-01T00:00:00.000Z",
        booking: { check_in: null, check_out: null, total_points: 26, primary_resort: null },
      }],
    }));
    expect(report.rows[0].bonusCents).toBe(0);
    expect(report.paidCents).toBe(0);
    expect(report.awaitingCents).toBe(0);
  });

  it("marks the full bonus awaiting when confirmed but no payout stage has been released", () => {
    const report = buildFoundersBonusHistory(baseInput({
      payouts: [{ id: "pending", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "eligible", released_at: null }],
    }));
    expect(report.rows[0].paymentStatus).toBe("Awaiting payment");
    expect(report.paidCents).toBe(0);
    expect(report.awaitingCents).toBe(5200);
  });

  it("keeps an unconfirmed regular rental in estimates until confirmation or an eligible payout record", () => {
    const unconfirmed = buildFoundersBonusHistory(baseInput({
      rentals: [{ ...baseInput().rentals[0], status: "needs_dvc_booking", rental_milestones: [] }],
    }));
    expect(unconfirmed.rows[0].kind).toBe("estimated");
    expect(unconfirmed.rows[0].paymentStatus).toBe("Estimated · not confirmed");
    expect(unconfirmed.paidCents).toBe(0);
    expect(unconfirmed.awaitingCents).toBe(0);
    expect(unconfirmed.estimatedCents).toBe(5200);

    const confirmed = buildFoundersBonusHistory(baseInput({
      rentals: [{ ...baseInput().rentals[0], status: "needs_dvc_booking", rental_milestones: [] }],
      payouts: [{ id: "eligible", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "eligible", released_at: null }],
    }));
    expect(confirmed.rows[0].kind).toBe("confirmed");
    expect(confirmed.awaitingCents).toBe(5200);
    expect(confirmed.estimatedCents).toBe(0);
  });

  it("keeps estimates separate from paid and awaiting totals", () => {
    const report = buildFoundersBonusHistory(baseInput({ rentals: [], matches: [], readyStays: [readyStay()] }));
    expect(report.rows[0]).toMatchObject({
      kind: "estimated",
      basePayoutCents: 59800,
      bonusCents: 5200,
      totalPayoutCents: 65000,
      paymentStatus: "Estimated · not paid",
    });
    expect(report.paidCents).toBe(0);
    expect(report.awaitingCents).toBe(0);
    expect(report.estimatedCents).toBe(5200);
  });

  it("shows zero estimated bonus for a submitted non-Founder Ready Stay", () => {
    const report = buildFoundersBonusHistory(baseInput({
      rentals: [], matches: [], readyStays: [readyStay({ founding_bonus_per_point_cents: 0 })],
    }));
    expect(report.estimatedCents).toBe(0);
    expect(report.rows[0].bonusCents).toBe(0);
  });

  it("does not invent a locked payout for a sold Ready Stay with missing rental history", () => {
    const report = buildFoundersBonusHistory(baseInput({
      rentals: [], matches: [], readyStays: [readyStay({ status: "sold" })],
    }));
    expect(report.rows[0].kind).toBe("confirmed");
    expect(report.rows[0].bonusCents).toBe(5200);
    expect(report.rows[0].totalPayoutCents).toBeNull();
    expect(report.paidCents).toBeNull();
    expect(report.awaitingCents).toBeNull();
  });

  it("does not count unpaid cancelled bonuses as awaiting payment", () => {
    const report = buildFoundersBonusHistory(baseInput({
      rentals: [{ ...baseInput().rentals[0], status: "cancelled" }],
      payouts: [{ id: "pending", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "eligible", released_at: null }],
    }));
    expect(report.rows[0].paymentStatus).toBe("Cancelled");
    expect(report.paidCents).toBe(0);
    expect(report.awaitingCents).toBe(0);
  });

  it("keeps released portions visible after cancellation, using recorded stages", () => {
    const report = buildFoundersBonusHistory(baseInput({
      rentals: [{ ...baseInput().rentals[0], status: "cancelled" }],
      payouts: [{ id: "released", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "released", released_at: "2027-02-01" }],
    }));
    expect(report.rows[0].paymentStatus).toBe("Cancelled · payout released");
    expect(report.paidCents).toBe(3640);
    expect(report.awaitingCents).toBe(0);
  });

  it("labels legacy snapshots and mismatched payout records unavailable", () => {
    const legacy = buildFoundersBonusHistory(baseInput({ rentals: [], matches: [], readyStays: [readyStay({ founding_bonus_per_point_cents: null })] }));
    expect(legacy.rows[0].bonusCents).toBeNull();
    expect(legacy.estimatedCents).toBeNull();

    const inconsistent = buildFoundersBonusHistory(baseInput({
      payouts: [{ id: "wrong", rental_id: "rental-1", stage: 70, amount_cents: 1, status: "released", released_at: "2027-02-01" }],
    }));
    expect(inconsistent.paidCents).toBeNull();
    expect(inconsistent.awaitingCents).toBeNull();
  });

  it("deduplicates a Ready Stay linked to its rental", () => {
    const report = buildFoundersBonusHistory(baseInput({
      readyStays: [readyStay({ rental_id: "rental-1", status: "sold" })],
    }));
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].id).toBe("ready-stay:stay-1");
  });

  it("does not report paid or awaiting values when a linked reversal is recorded", () => {
    const report = buildFoundersBonusHistory(baseInput({
      refundOrReversalRentalIds: new Set(["rental-1"]),
      payouts: [{ id: "released", rental_id: "rental-1", stage: 70, amount_cents: 45500, status: "released", released_at: "2027-02-01" }],
    }));
    expect(report.rows[0].paidBonusCents).toBeNull();
    expect(report.paidCents).toBeNull();
    expect(report.awaitingCents).toBeNull();
  });

  it("queries each source with the authenticated owner's id", async () => {
    const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
    const responses: Record<string, unknown> = {
      rentals: [],
      payout_ledger: [],
      ready_stays: [],
      owners: { id: "owner-user", founding_owner_bonus_cents_per_point: null },
    };
    const client = {
      from(table: string) {
        const query: Record<string, (...args: unknown[]) => unknown> = {};
        for (const method of ["select", "eq", "in", "order"]) {
          query[method] = (...args: unknown[]) => {
            calls.push({ table, method, args });
            return query;
          };
        }
        query.maybeSingle = async () => ({ data: responses[table], error: null });
        query.then = ((resolve: (value: unknown) => unknown) => Promise.resolve({ data: responses[table], error: null }).then(resolve)) as unknown as (...args: unknown[]) => unknown;
        return query;
      },
    } as unknown as SupabaseClient;
    await loadOwnerFoundersBonusHistory({ client, userId: "owner-user" });
    expect(calls).toContainEqual({ table: "rentals", method: "eq", args: ["owner_user_id", "owner-user"] });
    expect(calls).toContainEqual({ table: "payout_ledger", method: "eq", args: ["owner_user_id", "owner-user"] });
    expect(calls).toContainEqual({ table: "ready_stays", method: "eq", args: ["owner_id", "owner-user"] });
  });
});

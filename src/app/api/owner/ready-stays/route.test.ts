import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

import { PATCH, POST } from "./route";

const readyStaysInsertMock = vi.fn();
const notificationMock = vi.hoisted(() => ({ run: vi.fn(async () => undefined) }));

let supabaseMock: {
  auth: { getUser: ReturnType<typeof vi.fn> };
  from: ReturnType<typeof vi.fn>;
};
let rentalCheckOutDate = "2027-07-14";
let defaultRentalRow: Record<string, unknown>;

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), set: vi.fn() })),
}));

vi.mock("@/lib/supabase-server", () => ({
  createSupabaseServerClient: vi.fn(async () => supabaseMock),
}));

vi.mock("@/lib/ready-stays/pricing", () => ({
  READY_STAY_PLATFORM_FEE_PER_POINT_CENTS: 700,
  READY_STAY_PLATFORM_FEE_PER_POINT_DOLLARS: 7,
  getReadyStayPricingBand: vi.fn(() => ({
    seasonType: "normal",
    minOwnerCents: 1900,
    suggestedOwnerCents: 2100,
    maxOwnerCents: 2300,
    guestCapCents: 3000,
    pixieFeeCents: 700,
  })),
}));

vi.mock("@/lib/ready-stays/submission-notifications", () => ({
  runReadyStaySubmissionEmails: notificationMock.run,
}));

describe("POST /api/owner/ready-stays", () => {
  beforeEach(() => {
    rentalCheckOutDate = "2027-07-14";
    defaultRentalRow = {
      id: "rental-1",
      owner_user_id: "owner-1",
      resort_id: "resort-1",
      resort_code: "VGF",
      check_in: "2027-07-10",
      check_out: rentalCheckOutDate,
      points_required: 80,
      room_type: "Studio",
      calculator_room_code: null,
      calculator_view_code: null,
      match_id: null,
    };
    readyStaysInsertMock.mockReset();
    notificationMock.run.mockReset();
    readyStaysInsertMock.mockReturnValue({
      select: vi.fn(() => ({
        single: vi.fn().mockResolvedValue({
          data: { id: "ready-1", status: "draft", verification_status: "proof_uploaded" },
          error: null,
        }),
      })),
    });

    const rentalsMaybeSingle = vi.fn().mockImplementation(async () => ({ data: defaultRentalRow, error: null }));

    const rentalsEq = vi.fn(() => ({ maybeSingle: rentalsMaybeSingle }));
    const rentalsSelect = vi.fn(() => ({ eq: rentalsEq }));

    const milestonesEq = vi.fn().mockResolvedValue({
      data: [{ code: "disney_confirmation_uploaded", status: "completed" }],
      error: null,
    });
    const milestonesSelect = vi.fn(() => ({ eq: milestonesEq }));

    const proofMaybeSingle = vi.fn().mockResolvedValue({
      data: { id: "doc-1", storage_path: "owners/owner-1/rental-docs/rental-1/disney_confirmation_email/doc-1.png", meta: { original_name: "proof.png" } },
      error: null,
    });
    const proofLimit = vi.fn(() => ({ maybeSingle: proofMaybeSingle }));
    const proofOrder = vi.fn(() => ({ limit: proofLimit }));
    const proofTypeEq = vi.fn(() => ({ order: proofOrder }));
    const proofRentalEq = vi.fn(() => ({ eq: proofTypeEq }));
    const proofSelect = vi.fn(() => ({ eq: proofRentalEq }));

    const resortsMaybeSingle = vi.fn().mockResolvedValue({
      data: { name: "Disney's Grand Floridian Villas", slug: "grand-floridian-villas", calculator_code: "VGF" },
      error: null,
    });
    const resortsEq = vi.fn(() => ({ maybeSingle: resortsMaybeSingle }));
    const resortsSelect = vi.fn(() => ({ eq: resortsEq }));

    const ownersMaybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: "owner-record-1",
        lifecycle_status: "active",
        founding_owner_bonus_cents_per_point: 200,
        founding_owner_bonus_started_at: "2020-01-01T00:00:00.000Z",
        founding_owner_bonus_expires_at: "2030-01-01T00:00:00.000Z",
      },
      error: null,
    });
    const ownersEq = vi.fn(() => ({ maybeSingle: ownersMaybeSingle }));
    const ownersSelect = vi.fn(() => ({ eq: ownersEq }));

    supabaseMock = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "owner-1", email: "owner@example.test" } },
          error: null,
        }),
      },
      from: vi.fn((table: string) => {
        if (table === "rentals") {
          return { select: rentalsSelect };
        }
        if (table === "rental_milestones") {
          return { select: milestonesSelect };
        }
        if (table === "rental_documents") {
          return { select: proofSelect };
        }
        if (table === "resorts") {
          return { select: resortsSelect };
        }
        if (table === "owners") {
          return { select: ownersSelect };
        }
        if (table === "ready_stays") {
          return {
            insert: readyStaysInsertMock,
            update: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn().mockResolvedValue({ error: null }),
              })),
            })),
          };
        }
        return { select: vi.fn() };
      }),
    };
  });

  test("rejects direct listing requests for reservations past the booking cutoff", async () => {
    defaultRentalRow.check_out = "2020-07-14";
    const response = await POST(new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rental_id: "rental-1", owner_price_per_point_cents: 2100 }),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "This reservation has passed the Ready Stay booking cutoff and cannot be listed." });
    expect(readyStaysInsertMock).not.toHaveBeenCalled();
  });

  test("rejects owner price below global minimum", async () => {
    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 1200,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({ error: "Owner price below minimum. Minimum is $14.00/pt." });
  });

  test("requires reservation proof before listing", async () => {
    const proofMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const proofLimit = vi.fn(() => ({ maybeSingle: proofMaybeSingle }));
    const proofOrder = vi.fn(() => ({ limit: proofLimit }));
    const proofTypeEq = vi.fn(() => ({ order: proofOrder }));
    const proofRentalEq = vi.fn(() => ({ eq: proofTypeEq }));
    const proofSelect = vi.fn(() => ({ eq: proofRentalEq }));

    supabaseMock.from = vi.fn((table: string) => {
      if (table === "rentals") {
        const rentalsMaybeSingle = vi.fn().mockResolvedValue({
          data: {
            id: "rental-1",
            owner_user_id: "owner-1",
            resort_id: "resort-1",
            resort_code: "VGF",
            check_in: "2027-07-10",
            check_out: "2027-07-14",
            points_required: 80,
            room_type: "Studio",
            calculator_room_code: null,
            calculator_view_code: null,
            match_id: null,
          },
          error: null,
        });
        const rentalsEq = vi.fn(() => ({ maybeSingle: rentalsMaybeSingle }));
        return { select: vi.fn(() => ({ eq: rentalsEq })) };
      }
      if (table === "rental_milestones") {
        const milestonesEq = vi.fn().mockResolvedValue({
          data: [{ code: "disney_confirmation_uploaded", status: "completed" }],
          error: null,
        });
        return { select: vi.fn(() => ({ eq: milestonesEq })) };
      }
      if (table === "rental_documents") {
        return { select: proofSelect };
      }
      if (table === "resorts") {
        const resortsMaybeSingle = vi.fn().mockResolvedValue({
          data: { name: "Disney's Grand Floridian Villas", slug: "grand-floridian-villas", calculator_code: "VGF" },
          error: null,
        });
        const resortsEq = vi.fn(() => ({ maybeSingle: resortsMaybeSingle }));
        return { select: vi.fn(() => ({ eq: resortsEq })) };
      }
      if (table === "owners") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "owner-record-1",
                  lifecycle_status: "active",
                  founding_owner_bonus_cents_per_point: 200,
                  founding_owner_bonus_started_at: "2020-01-01T00:00:00.000Z",
                  founding_owner_bonus_expires_at: "2030-01-01T00:00:00.000Z",
                },
                error: null,
              }),
            })),
          })),
        };
      }
      if (table === "ready_stays") {
        return {
          insert: readyStaysInsertMock,
          update: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ error: null }),
            })),
          })),
        };
      }
      return { select: vi.fn() };
    });

    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 2100,
        guest_price_per_point_cents: 1,
        founding_bonus_per_point_cents: 9999,
        total_owner_payout_per_point_cents: 999999,
        eligibility_timestamp: "2000-01-01T00:00:00.000Z",
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({ error: "Upload reservation proof before listing this Ready Stay." });
  });

  test("returns success after the DB save without dispatching email in the request", async () => {
    notificationMock.run.mockRejectedValueOnce(new Error("mail transport unavailable"));
    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rental_id: "rental-1", owner_price_per_point_cents: 2100 }),
    });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, id: "ready-1" });
    expect(notificationMock.run).not.toHaveBeenCalled();
  });

  test("returns a retryable error when the transactional notification trigger fails", async () => {
    readyStaysInsertMock.mockReturnValue({ select: () => ({ single: async () => ({
      data: null, error: { code: "P0001", message: "injected alert trigger error" },
    }) }) });
    const response = await POST(new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rental_id: "rental-1", owner_price_per_point_cents: 2100 }),
    }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Unable to save your Ready Stay submission. Please try again or contact concierge." });
    expect(notificationMock.run).not.toHaveBeenCalled();
  });

  test.each([null, "existing-ready-stay"])("reports a duplicate as success only if the existing submission can be loaded (%s)", async existingId => {
    readyStaysInsertMock.mockReturnValue({ select: () => ({ single: async () => ({
      data: null, error: { code: "23505", message: "duplicate key" },
    }) }) });
    const from = supabaseMock.from.getMockImplementation()!;
    supabaseMock.from.mockImplementation((table: string) => table !== "ready_stays" ? from(table) : {
      insert: readyStaysInsertMock,
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({
        data: existingId ? { id: existingId } : null, error: null,
      }) }) }) }),
    });
    const response = await POST(new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rental_id: "rental-1", owner_price_per_point_cents: 2100 }),
    }));
    expect(response.status).toBe(existingId ? 200 : 500);
    if (existingId) expect(await response.json()).toMatchObject({ ok: true, id: existingId, alreadyListed: true });
  });

  test("copies calculator identity and applies the production RVA resort modifier", async () => {
    const rentalsMaybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: "rental-1",
        owner_user_id: "owner-1",
        resort_id: "resort-1",
        resort_code: "RVA",
        check_in: "2026-09-01",
        check_out: "2027-09-03",
        points_required: 32,
        room_type: "Deluxe Studio - Preferred View",
        calculator_room_code: "DELUXESTUDIO",
        calculator_view_code: "P",
        match_id: null,
      },
      error: null,
    });
    const rentalsEq = vi.fn(() => ({ maybeSingle: rentalsMaybeSingle }));
    const rentalsSelect = vi.fn(() => ({ eq: rentalsEq }));

    supabaseMock.from = vi.fn((table: string) => {
      if (table === "rentals") {
        return { select: rentalsSelect };
      }
      if (table === "rental_milestones") {
        const milestonesEq = vi.fn().mockResolvedValue({
          data: [{ code: "disney_confirmation_uploaded", status: "completed" }],
          error: null,
        });
        return { select: vi.fn(() => ({ eq: milestonesEq })) };
      }
      if (table === "rental_documents") {
        const proofMaybeSingle = vi.fn().mockResolvedValue({
          data: {
            id: "doc-1",
            storage_path: "owners/owner-1/rental-docs/rental-1/disney_confirmation_email/doc-1.png",
            meta: { original_name: "proof.png" },
          },
          error: null,
        });
        const proofLimit = vi.fn(() => ({ maybeSingle: proofMaybeSingle }));
        const proofOrder = vi.fn(() => ({ limit: proofLimit }));
        const proofTypeEq = vi.fn(() => ({ order: proofOrder }));
        const proofRentalEq = vi.fn(() => ({ eq: proofTypeEq }));
        return { select: vi.fn(() => ({ eq: proofRentalEq })) };
      }
      if (table === "resorts") {
        const resortsMaybeSingle = vi.fn().mockResolvedValue({
          data: { name: "Disney's Riviera Resort", slug: "riviera-resort", calculator_code: "RVA" },
          error: null,
        });
        return { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: resortsMaybeSingle })) })) };
      }
      if (table === "owners") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "owner-record-1",
                  lifecycle_status: "active",
                  founding_owner_bonus_cents_per_point: 200,
                  founding_owner_bonus_started_at: "2020-01-01T00:00:00.000Z",
                  founding_owner_bonus_expires_at: "2030-01-01T00:00:00.000Z",
                },
                error: null,
              }),
            })),
          })),
        };
      }
      if (table === "ready_stays") {
        return {
          insert: readyStaysInsertMock,
          update: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ error: null }),
            })),
          })),
        };
      }
      return { select: vi.fn() };
    });

    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 2100,
        founding_bonus_per_point_cents: 9999,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ ok: true, id: "ready-1" });
    expect(readyStaysInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        points: 32,
        room_type: "Deluxe Studio - Preferred View",
        calculator_room_code: "DELUXESTUDIO",
        calculator_view_code: "P",
        owner_price_per_point_cents: 2100,
        guest_price_per_point_cents: 3200,
        founding_bonus_per_point_cents: 200,
      }),
    );
    expect(notificationMock.run).not.toHaveBeenCalled();
  });

  test("does not assign calculator identity to legacy rentals during publishing", async () => {
    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 2100,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ ok: true, id: "ready-1" });
    expect(readyStaysInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        calculator_room_code: null,
        calculator_view_code: null,
      }),
    );
  });

  test("ignores client guest price, bonus and total and rejects an above-cap base", async () => {
    const response = await POST(new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 2801,
        guest_price_per_point_cents: 100000,
        founding_bonus_per_point_cents: 0,
        total_owner_payout_per_point_cents: 1,
        eligibility_timestamp: "2000-01-01T00:00:00.000Z",
      }),
    }));

    expect(response.status).toBe(400);
    expect(readyStaysInsertMock).not.toHaveBeenCalled();
  });

  test("rejects malformed calculator identity when publishing a structured rental", async () => {
    const rentalsMaybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: "rental-1",
        owner_user_id: "owner-1",
        resort_id: "resort-1",
        resort_code: "BLT",
        check_in: "2026-09-01",
        check_out: "2027-09-03",
        points_required: 32,
        room_type: "Deluxe Studio - Lake View",
        calculator_room_code: "STUDIO",
        calculator_view_code: null,
        match_id: null,
      },
      error: null,
    });

    supabaseMock.from = vi.fn((table: string) => {
      if (table === "rentals") {
        return { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: rentalsMaybeSingle })) })) };
      }
      if (table === "owners") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: "owner-record-1", lifecycle_status: "active" },
                error: null,
              }),
            })),
          })),
        };
      }
      if (table === "resorts") {
        const resortsMaybeSingle = vi.fn().mockResolvedValue({
          data: { name: "Bay Lake Tower", slug: "bay-lake-tower", calculator_code: "BLT" },
          error: null,
        });
        return { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: resortsMaybeSingle })) })) };
      }
      return { select: vi.fn() };
    });

    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 2100,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({ error: "invalid_accommodation" });
    expect(readyStaysInsertMock).not.toHaveBeenCalled();
  });

  test("rejects new Ready Stay creation for deactivated owners", async () => {
    supabaseMock.from = vi.fn((table: string) => {
      if (table === "owners") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: "owner-record-1", lifecycle_status: "deactivated" },
                error: null,
              }),
            })),
          })),
        };
      }
      return { select: vi.fn() };
    });

    const request = new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rental_id: "rental-1",
        owner_price_per_point_cents: 2100,
      }),
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body).toEqual({ error: "Owner account is not active for new Ready Stay listings." });
    expect(readyStaysInsertMock).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/owner/ready-stays pricing", () => {
  test("saves a lower base without changing the saved guest price or bonus snapshot", async () => {
    const update = vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })) }));
    supabaseMock = {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null }) },
      from: vi.fn((table: string) => {
        if (table !== "ready_stays") throw new Error(`unexpected table ${table}`);
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: "ready-1", owner_id: "owner-1", check_in: "2027-01-18", check_out: "2027-01-20", status: "draft",
                points: 26, guest_price_per_point_cents: 3000, founding_bonus_per_point_cents: 200,
                verification_submitted_at: "2026-11-01T00:00:00.000Z", created_at: "2026-10-01T00:00:00.000Z",
              },
              error: null,
            }) })),
          })),
          update,
        };
      }),
    };

    const response = await PATCH(new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "ready-1", owner_price_per_point_cents: 2200, guest_price_per_point_cents: 100000, founding_bonus_per_point_cents: 0 }),
    }));

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ owner_price_per_point_cents: 2200 });
    expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ founding_bonus_per_point_cents: expect.anything() }));
  });

  test("rejects an above-cap owner edit against the saved guest rate and committed bonus", async () => {
    const update = vi.fn();
    supabaseMock = {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null }) },
      from: vi.fn(() => ({
        select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: "ready-1", owner_id: "owner-1", check_in: "2027-01-18", check_out: "2027-01-20", status: "draft",
            points: 26, guest_price_per_point_cents: 3000, founding_bonus_per_point_cents: 200,
            verification_submitted_at: "2026-11-01T00:00:00.000Z", created_at: "2026-10-01T00:00:00.000Z",
          }, error: null,
        }) })) })),
        update,
      })),
    };
    const response = await PATCH(new NextRequest("http://localhost/api/owner/ready-stays", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "ready-1", owner_price_per_point_cents: 2301, founding_bonus_per_point_cents: 0 }),
    }));
    expect(response.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });
});

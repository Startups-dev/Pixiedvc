import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import { ensureAffiliateConversionForBooking } from '../../src/lib/affiliate-conversions';

const HILLAI = '00000000-0000-0000-0000-00000000a001';
const OTHER_AFFILIATE = '00000000-0000-0000-0000-00000000a008';
const SYNTHETIC_USER = '00000000-0000-0000-0000-00000000a002';
const FIXED_STAYS = [
  { id: '6e7f9d13-7c6d-47c6-8914-a5941ea7685d', cents: 6000 },
  { id: '1b37f10f-1688-4cea-99ff-6e9825323d42', cents: 10000 },
  { id: '7c29d203-aa48-4d79-940b-89faec7993ef', cents: 10000 },
] as const;
const STANDARD_SAME_RESORT_STAY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa111';
const UNPAID_SARATOGA_BOOKING = randomUUID();

const url = process.env.HILLAI_LOCAL_POSTGREST_URL ?? '';
const optedIn = process.env.HILLAI_LOCAL_POSTGREST_TEST === '1';
const localOnly = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
const describeLocal = optedIn && localOnly ? describe : describe.skip;
const localServiceToken = (() => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${unsigned}.${createHmac('sha256', 'synthetic-affiliate-test-secret-20261224-only-not-production').update(unsigned).digest('base64url')}`;
})();

let client: SupabaseClient;
let restProxy: Server;
const madeBookingIds: string[] = [];
const touchedStayValues = new Map<string, { booking_request_id: string | null; sold_booking_request_id: string | null }>();
const touchedRentalValues = new Map<string, { owner_total_cents: number | null; rental_amount_cents: number | null }>();

async function must<T>(promise: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<Exclude<T, null | undefined>> {
  const result = await promise;
  if (result.error) throw new Error(result.error.message);
  // Supabase mutations without `.select()` legitimately return null data.
  return result.data as Exclude<T, null | undefined>;
}

async function rememberStay(id: string) {
  if (touchedStayValues.has(id)) return;
  const row = await must(client.from('ready_stays').select('booking_request_id, sold_booking_request_id').eq('id', id).single());
  touchedStayValues.set(id, row);
}

async function rememberRental(id: string) {
  if (touchedRentalValues.has(id)) return;
  const row = await must(client.from('rentals').select('owner_total_cents, rental_amount_cents').eq('id', id).single());
  touchedRentalValues.set(id, row);
}

async function createUnpaidBooking(stayId: string, affiliateId: string, guestCents: number) {
  await must(client.from('booking_requests').insert({
    id: UNPAID_SARATOGA_BOOKING, renter_id: SYNTHETIC_USER, status: 'submitted', payment_status: 'pending',
    guest_total_cents: guestCents, guest_total_cents_final: guestCents, affiliate_id: affiliateId, referral_code: 'hillai',
    referral_landing: `/ready-stays/${stayId}`,
  }));
  madeBookingIds.push(UNPAID_SARATOGA_BOOKING);
  await rememberStay(stayId);
  await must(client.from('ready_stays').update({ booking_request_id: UNPAID_SARATOGA_BOOKING, sold_booking_request_id: null }).eq('id', stayId));
  const snapshot = await must(client.rpc('snapshot_ready_stay_affiliate_commission_terms', { p_booking_request_id: UNPAID_SARATOGA_BOOKING, p_ready_stay_id: stayId }));
  return { id: UNPAID_SARATOGA_BOOKING, snapshot };
}

async function createPaidBooking(stayId: string, affiliateId: string, guestCents: number) {
  const id = randomUUID();
  const now = new Date().toISOString();
  await must(client.from('booking_requests').insert({
    id,
    renter_id: SYNTHETIC_USER,
    status: 'transferred',
    payment_status: 'paid',
    owner_transfer_confirmed_at: now,
    guest_total_cents: guestCents,
    guest_total_cents_final: guestCents,
    affiliate_id: affiliateId,
    referral_code: affiliateId === HILLAI ? 'hillai' : 'other-affiliate',
    referral_landing: `/ready-stays/${stayId}`,
  }));
  madeBookingIds.push(id);
  await rememberStay(stayId);
  await must(client.from('ready_stays').update({ booking_request_id: id, sold_booking_request_id: id }).eq('id', stayId));
  const snapshot = await must(client.rpc('snapshot_ready_stay_affiliate_commission_terms', {
    p_booking_request_id: id,
    p_ready_stay_id: stayId,
  }));
  return { id, snapshot };
}

async function conversionFor(bookingId: string) {
  return must(client.from('affiliate_conversions')
    .select('id,affiliate_id,status,booking_amount_usd,owner_payout_usd,service_revenue_usd,commission_rate,commission_amount_usd,commission_method,fixed_commission_cents,commission_terms_snapshot,commission_check_in_verified_at,payout_hold_reason,review_required,payout_run_id')
    .eq('booking_request_id', bookingId).single());
}

describeLocal('local-only exact migrated-schema Ready Stay commission integration', () => {
  beforeAll(async () => {
    if (!localOnly) throw new Error('Refusing database integration test without a loopback Supabase URL.');
    restProxy = createServer(async (request, response) => {
      const path = (request.url ?? '/').replace(/^\/rest\/v1/, '') || '/';
      try {
        const upstream = await fetch(`${url}${path}`, {
          method: request.method,
          headers: request.headers as HeadersInit,
          body: ['GET', 'HEAD'].includes(request.method ?? 'GET') ? undefined : request as unknown as BodyInit,
          ...(request.method && !['GET', 'HEAD'].includes(request.method) ? { duplex: 'half' } : {}),
        } as RequestInit);
        response.statusCode = upstream.status;
        upstream.headers.forEach((value, name) => response.setHeader(name, value));
        response.end(Buffer.from(await upstream.arrayBuffer()));
      } catch (error) {
        response.statusCode = 502;
        response.end(String(error));
      }
    });
    await new Promise<void>((resolve) => restProxy.listen(0, '127.0.0.1', resolve));
    const address = restProxy.address();
    if (!address || typeof address === 'string') throw new Error('Unable to bind local PostgREST proxy.');
    client = createClient(`http://127.0.0.1:${address.port}`, localServiceToken, { auth: { autoRefreshToken: false, persistSession: false } });
    const [hillai, other, stays] = await Promise.all([
      must(client.from('affiliates').select('id,tier,status').eq('id', HILLAI).single()),
      must(client.from('affiliates').select('id,tier,status').eq('id', OTHER_AFFILIATE).single()),
      must(client.from('ready_stays').select('id').in('id', [...FIXED_STAYS.map((stay) => stay.id), STANDARD_SAME_RESORT_STAY])),
    ]);
    expect(hillai).toMatchObject({ tier: 'elite', status: 'active' });
    expect(other).toMatchObject({ tier: 'verified', status: 'active' });
    expect(stays).toHaveLength(4);
    for (const stay of FIXED_STAYS) {
      const arrangement = await must(client.from('affiliate_ready_stay_commission_arrangements')
        .select('affiliate_id,ready_stay_id,currency,fixed_commission_cents,payout_milestone,enabled')
        .eq('affiliate_id', HILLAI).eq('ready_stay_id', stay.id).single());
      expect(arrangement).toMatchObject({ affiliate_id: HILLAI, ready_stay_id: stay.id, currency: 'USD', fixed_commission_cents: stay.cents, payout_milestone: 'actual_check_in', enabled: true });
    }
  });

  afterAll(async () => {
    if (!client) return;
    if (madeBookingIds.length) await client.from('affiliate_conversions').delete().in('booking_request_id', madeBookingIds);
    for (const [id, values] of touchedStayValues) await client.from('ready_stays').update(values).eq('id', id);
    for (const [id, values] of touchedRentalValues) await client.from('rentals').update(values).eq('id', id);
    if (madeBookingIds.length) await client.from('booking_requests').delete().in('id', madeBookingIds);
    if (restProxy) await new Promise<void>((resolve) => restProxy.close(() => resolve()));
  });

  it('snapshots an unpaid Saratoga booking and keeps it nonpayable', async () => {
    const { snapshot } = await createUnpaidBooking(FIXED_STAYS[0].id, HILLAI, 144000);
    expect(snapshot).toMatchObject({ kind: 'fixed_ready_stay', fixed_commission_cents: 6000 });
    const booking = await must(client.from('booking_requests').select('affiliate_id,referral_code,payment_status,affiliate_commission_terms_snapshot').eq('id', UNPAID_SARATOGA_BOOKING).single());
    expect(booking.affiliate_id).toBe(HILLAI);
    expect(booking.referral_code).toBe('hillai');
    expect(booking.payment_status).not.toBe('paid');
    expect(booking.affiliate_commission_terms_snapshot).toMatchObject({ kind: 'fixed_ready_stay', fixed_commission_cents: 6000 });
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: UNPAID_SARATOGA_BOOKING, source: 'ready_stay_transfer', client });
    expect(result).toMatchObject({ created: false, eligible: false, reason: 'ready_stay_not_paid' });
    const unpaidCount = await client.from('affiliate_conversions').select('id', { count: 'exact', head: true }).eq('booking_request_id', UNPAID_SARATOGA_BOOKING);
    expect(unpaidCount.error).toBeNull();
    expect(unpaidCount.count).toBe(0);
  });

  it.each(FIXED_STAYS)('snapshots and writes Hillai’s $cents-cent fixed offer without premature approval', async (stay) => {
    const rentalId = await must(client.from('ready_stays').select('rental_id').eq('id', stay.id).single()).then((row) => row.rental_id);
    await rememberRental(rentalId);
    await must(client.from('rentals').update({ owner_total_cents: 120000, rental_amount_cents: 120000 }).eq('id', rentalId));
    const { id, snapshot } = await createPaidBooking(stay.id, HILLAI, 144000);
    expect(snapshot).toMatchObject({ kind: 'fixed_ready_stay', affiliate_id: HILLAI, ready_stay_id: stay.id, currency: 'USD', fixed_commission_cents: stay.cents, payout_milestone: 'actual_check_in' });
    const first = await ensureAffiliateConversionForBooking({ bookingRequestId: id, source: 'ready_stay_transfer', client });
    const retry = await ensureAffiliateConversionForBooking({ bookingRequestId: id, source: 'ready_stay_transfer', client });
    expect(first).toMatchObject({ created: true, eligible: true, reason: 'created' });
    expect(retry).toMatchObject({ created: false, eligible: true, reason: 'existing' });
    const conversion = await conversionFor(id);
    expect(conversion).toMatchObject({ status: 'pending', commission_method: 'fixed_ready_stay', fixed_commission_cents: stay.cents, commission_amount_usd: stay.cents / 100, review_required: false, commission_check_in_verified_at: null, payout_hold_reason: expect.stringMatching(/manual_financial_status_review_required|refund_history_unavailable/) });
    const candidates = await must(client.from('affiliate_conversions').select('id').eq('id', conversion.id).eq('status', 'approved').eq('review_required', false).is('payout_run_id', null));
    expect(candidates).toHaveLength(0);
    const approval = await client.from('affiliate_conversions').update({ status: 'approved' }).eq('id', conversion.id).select('id');
    expect(approval.error).not.toBeNull();
    expect(await conversionFor(id)).toMatchObject({ status: 'pending', payout_hold_reason: expect.stringMatching(/manual_financial_status_review_required|refund_history_unavailable/) });
    const conversionCount = await client.from('affiliate_conversions').select('id', { count: 'exact', head: true }).eq('booking_request_id', id);
    expect(conversionCount.error).toBeNull();
    expect(conversionCount.count).toBe(1);
  });

  it('preserves the existing historical conversion during evaluation', async () => {
    const before = await must(client.from('affiliate_conversions').select('id,status,commission_rate,commission_amount_usd,service_revenue_usd,payout_run_id').eq('booking_request_id', '00000000-0000-0000-0000-00000000a105').single());
    const result = await ensureAffiliateConversionForBooking({ bookingRequestId: '00000000-0000-0000-0000-00000000a105', source: 'owner_match_confirmation', rentalId: '00000000-0000-0000-0000-00000000b205', client });
    expect(result).toMatchObject({ created: false, eligible: true, reason: 'existing' });
    const after = await must(client.from('affiliate_conversions').select('id,status,commission_rate,commission_amount_usd,service_revenue_usd,payout_run_id').eq('booking_request_id', '00000000-0000-0000-0000-00000000a105').single());
    expect(after).toEqual(before);
    expect(after).toMatchObject({ status: 'approved', commission_rate: 0.08, commission_amount_usd: 115.2, service_revenue_usd: null });
  });

  it('uses Hillai’s 15% service-revenue rate on another Saratoga listing, and not the fixed offer for another affiliate', async () => {
    const standardRentalId = await must(client.from('ready_stays').select('rental_id').eq('id', STANDARD_SAME_RESORT_STAY).single()).then((row) => row.rental_id);
    await rememberRental(standardRentalId);
    await must(client.from('rentals').update({ owner_total_cents: 272500, rental_amount_cents: 272500 }).eq('id', standardRentalId));
    const hillaiBooking = await createPaidBooking(STANDARD_SAME_RESORT_STAY, HILLAI, 360000);
    expect(hillaiBooking.snapshot).toMatchObject({ kind: 'service_revenue_percentage', commission_rate: 0.15, commission_basis: 'service_revenue' });
    await expect(ensureAffiliateConversionForBooking({ bookingRequestId: hillaiBooking.id, source: 'ready_stay_transfer', client })).resolves.toMatchObject({ created: true, eligible: true });
    expect(await conversionFor(hillaiBooking.id)).toMatchObject({ booking_amount_usd: 3600, owner_payout_usd: 2725, service_revenue_usd: 875, commission_rate: 0.15, commission_amount_usd: 131.25, commission_method: 'service_revenue_percentage' });

    const sameExactListing = FIXED_STAYS[0].id;
    const fixedRentalId = await must(client.from('ready_stays').select('rental_id').eq('id', sameExactListing).single()).then((row) => row.rental_id);
    const otherAffiliateBooking = await createPaidBooking(sameExactListing, OTHER_AFFILIATE, 144000);
    expect(otherAffiliateBooking.snapshot).toMatchObject({ kind: 'service_revenue_percentage', commission_rate: 0.125, commission_basis: 'service_revenue' });
    await expect(ensureAffiliateConversionForBooking({ bookingRequestId: otherAffiliateBooking.id, source: 'ready_stay_transfer', client })).resolves.toMatchObject({ created: true, eligible: true });
    expect(await conversionFor(otherAffiliateBooking.id)).toMatchObject({ affiliate_id: OTHER_AFFILIATE, service_revenue_usd: 240, commission_rate: 0.125, commission_amount_usd: 30, commission_method: 'service_revenue_percentage' });
    expect(fixedRentalId).toBeTruthy();
  });
});

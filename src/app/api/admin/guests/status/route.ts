import { NextResponse } from 'next/server';

import { createSupabaseServerClient } from '@/lib/supabase-server';
import { emailIsAllowedForAdmin } from '@/lib/admin-emails';
import { getSupabaseAdminClient } from '@/lib/supabase-admin';
import { ensureAffiliateConversionForBooking } from '@/lib/affiliate-conversions';

const ALLOWED_STATUSES = [
  'draft',
  'submitted',
  'pending_match',
  'pending_owner',
  'matched',
  'confirmed',
  'cancelled',
];

export async function POST(request: Request) {
  const { requestId, status, note } = await request.json();

  if (!requestId || !status || !ALLOWED_STATUSES.includes(status)) {
    return NextResponse.json({ error: 'Missing or invalid status' }, { status: 400 });
  }

  const sessionClient = await createSupabaseServerClient();
  const {
    data: { user },
  } = await sessionClient.auth.getUser();

  if (!user || !emailIsAllowedForAdmin(user.email)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Authenticate the caller before obtaining the service client. Admin pages
  // read this table with the service role because RLS may not recognize an
  // email-allowlisted admin through the session client's is_admin() policy.
  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: 'Service role key not configured' }, { status: 500 });
  }

  const { data: existing, error: existingError } = await adminClient
    .from('booking_requests')
    .select('id, status, is_test_booking')
    .eq('id', requestId)
    .maybeSingle();

  if (existingError) {
    console.error('Failed to load booking request for status change', {
      code: existingError.code,
      message: existingError.message,
    });
    return NextResponse.json({ error: 'Unable to load request' }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }
  if (existing.is_test_booking) {
    return NextResponse.json({ error: 'TEST booking status is restricted' }, { status: 409 });
  }

  // A retry after a successful cancellation is an idempotent no-op: do not
  // rewrite the row or append duplicate status-change activity.
  if (existing.status === status) {
    return NextResponse.json({ ok: true, unchanged: true });
  }

  let updateQuery = adminClient
    .from('booking_requests')
    .update({ status })
    .eq('id', requestId);
  updateQuery = existing.status == null
    ? updateQuery.is('status', null)
    : updateQuery.eq('status', existing.status);

  const { data: updatedRequest, error: updateError } = await updateQuery
    .select('id, status')
    .maybeSingle();

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 400 });
  }
  if (!updatedRequest) {
    // Another admin may have completed the same transition concurrently.
    const { data: current, error: currentError } = await adminClient
      .from('booking_requests')
      .select('status')
      .eq('id', requestId)
      .maybeSingle();
    if (currentError) {
      return NextResponse.json({ error: 'Unable to verify request status' }, { status: 500 });
    }
    if (current?.status === status) {
      return NextResponse.json({ ok: true, unchanged: true });
    }
    return NextResponse.json({ error: 'Request status changed; refresh and retry' }, { status: 409 });
  }

  await adminClient.from('guest_request_activity').insert({
    request_id: requestId,
    author_id: user.id,
    kind: 'status_change',
    body: note ?? null,
    from_status: existing.status ?? null,
    to_status: status,
  });

  if (status === 'confirmed') {
    await ensureAffiliateConversionForBooking({
      bookingRequestId: requestId,
      source: 'admin_manual_status',
      client: adminClient,
    });
  }

  return NextResponse.json({ ok: true });
}

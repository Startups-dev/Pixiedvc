begin;

create table if not exists public.affiliate_ready_stay_commission_arrangements (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  ready_stay_id uuid not null references public.ready_stays(id) on delete restrict,
  currency text not null default 'USD' check (currency = 'USD'),
  fixed_commission_cents integer not null check (fixed_commission_cents > 0),
  payout_milestone text not null default 'actual_check_in' check (payout_milestone = 'actual_check_in'),
  enabled boolean not null default true,
  admin_notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create unique index if not exists affiliate_ready_stay_commission_one_enabled
  on public.affiliate_ready_stay_commission_arrangements(affiliate_id, ready_stay_id)
  where enabled;
create index if not exists affiliate_ready_stay_commission_affiliate_idx
  on public.affiliate_ready_stay_commission_arrangements(affiliate_id, enabled, created_at desc);

alter table public.affiliate_ready_stay_commission_arrangements enable row level security;
revoke all on public.affiliate_ready_stay_commission_arrangements from anon, authenticated;
grant select, insert, update on public.affiliate_ready_stay_commission_arrangements to service_role;

alter table public.booking_requests
  add column if not exists affiliate_ready_stay_commission_arrangement_id uuid
    references public.affiliate_ready_stay_commission_arrangements(id) on delete restrict,
  add column if not exists affiliate_commission_terms_snapshot jsonb,
  add column if not exists affiliate_commission_terms_snapshotted_at timestamptz;

alter table public.affiliate_conversions
  add column if not exists commission_method text not null default 'service_revenue_percentage'
    check (commission_method in ('service_revenue_percentage','fixed_ready_stay')),
  add column if not exists fixed_commission_cents integer,
  add column if not exists commission_terms_snapshot jsonb,
  add column if not exists commission_check_in_verified_at timestamptz,
  add column if not exists commission_check_in_verified_by uuid references auth.users(id) on delete set null,
  add column if not exists payout_hold_reason text,
  add column if not exists payout_hold_set_by uuid references auth.users(id) on delete set null,
  add column if not exists payout_hold_set_at timestamptz,
  add column if not exists payout_hold_cleared_by uuid references auth.users(id) on delete set null,
  add column if not exists payout_hold_cleared_at timestamptz,
  add column if not exists payout_hold_resolution text;

do $$ begin
  alter table public.affiliate_conversions
    add constraint affiliate_conversions_fixed_commission_cents_check
    check (fixed_commission_cents is null or fixed_commission_cents > 0);
exception when duplicate_object then null;
end $$;

comment on table public.affiliate_ready_stay_commission_arrangements is
  'Admin-managed fixed commission offers for one affiliate and one exact Ready Stay listing. Booking snapshots are immutable.';
comment on column public.booking_requests.affiliate_commission_terms_snapshot is
  'Server-snapshotted commission terms at Ready Stay booking preparation; later arrangement edits do not affect this booking.';
comment on column public.affiliate_conversions.commission_check_in_verified_at is
  'Set only by the authenticated admin check-in attestation workflow; scheduled dates do not qualify.';

create or replace function public.affiliate_booking_has_financial_hold(p_booking_request_id uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.booking_requests br
    where br.id = p_booking_request_id
      and (lower(coalesce(br.status::text, '')) = 'cancelled' or lower(coalesce(br.payment_status, '')) <> 'paid')
  ) or exists (
    select 1 from public.transactions t
    where t.booking_request_id = p_booking_request_id and t.status in ('refunded','cancelled')
  );
$$;

create or replace function public.affiliate_conversion_has_verified_check_in(p_booking_request_id uuid, p_rental_id uuid, p_verified_at timestamptz, p_verified_by uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select p_rental_id is not null and p_verified_at is not null and p_verified_by is not null and exists (
    select 1 from public.rental_milestones rm
    where rm.rental_id = p_rental_id and rm.code = 'check_in' and rm.status = 'completed'
      and rm.occurred_at = p_verified_at
      and rm.meta->'affiliate_checkin_verification'->>'verified_by' = p_verified_by::text
      and coalesce(length(trim(rm.meta->'affiliate_checkin_verification'->>'evidence_note')), 0) >= 8
      and exists (
        select 1 from public.rentals r
        where r.id = p_rental_id and (
          r.match_id in (select bm.id from public.booking_matches bm where bm.booking_id = p_booking_request_id)
          or exists (select 1 from public.ready_stays rs where rs.rental_id = r.id and (rs.booking_request_id = p_booking_request_id or rs.sold_booking_request_id = p_booking_request_id))
        )
      )
  );
$$;

revoke all on function public.affiliate_booking_has_financial_hold(uuid) from public, anon, authenticated;
revoke all on function public.affiliate_conversion_has_verified_check_in(uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.affiliate_booking_has_financial_hold(uuid) to service_role;
grant execute on function public.affiliate_conversion_has_verified_check_in(uuid, uuid, timestamptz, uuid) to service_role;

create or replace function public.snapshot_ready_stay_affiliate_commission_terms(
  p_booking_request_id uuid,
  p_ready_stay_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_booking public.booking_requests%rowtype;
  v_affiliate_id uuid;
  v_affiliate public.affiliates%rowtype;
  v_arrangement public.affiliate_ready_stay_commission_arrangements%rowtype;
  v_rate numeric;
  v_tier text;
  v_snapshot jsonb;
begin
  select * into v_booking
  from public.booking_requests
  where id = p_booking_request_id
  for update;

  if not found then raise exception 'Booking not found'; end if;

  if v_booking.affiliate_commission_terms_snapshot is not null then
    if v_booking.affiliate_commission_terms_snapshot->>'ready_stay_id' <> p_ready_stay_id::text then
      raise exception 'Ready Stay commission terms were already snapshotted for another listing';
    end if;
    return v_booking.affiliate_commission_terms_snapshot;
  end if;

  if not exists (
    select 1 from public.ready_stays rs
    where rs.id = p_ready_stay_id
      and (rs.booking_request_id = p_booking_request_id or rs.sold_booking_request_id = p_booking_request_id)
  ) then
    raise exception 'Ready Stay and booking relationship is invalid';
  end if;

  v_affiliate_id := v_booking.affiliate_id;
  if v_affiliate_id is null then
    select al.affiliate_id into v_affiliate_id
    from public.affiliate_leads al
    where al.booking_request_id = p_booking_request_id
    order by al.created_at asc
    limit 1;
  end if;

  if v_affiliate_id is null then return null; end if;

  select * into v_affiliate from public.affiliates where id = v_affiliate_id;
  if not found then raise exception 'Attributed affiliate is missing'; end if;

  select * into v_arrangement
  from public.affiliate_ready_stay_commission_arrangements a
  where a.affiliate_id = v_affiliate_id
    and a.ready_stay_id = p_ready_stay_id
    and a.enabled
  for share;

  if found then
    v_snapshot := jsonb_build_object(
      'kind', 'fixed_ready_stay',
      'arrangement_id', v_arrangement.id,
      'affiliate_id', v_affiliate_id,
      'ready_stay_id', p_ready_stay_id,
      'currency', v_arrangement.currency,
      'fixed_commission_cents', v_arrangement.fixed_commission_cents,
      'payout_milestone', v_arrangement.payout_milestone,
      'snapshotted_at', now()
    );
  else
    v_tier := lower(trim(coalesce(v_affiliate.tier, '')));
    v_rate := case
      when v_tier in ('partner','basic','standard') then 0.10
      when v_tier in ('verified','verified partner') then 0.125
      when v_tier in ('elite','ambassador') then 0.15
      else null
    end;
    v_snapshot := jsonb_build_object(
      'kind', case when v_rate is null then 'review_required' else 'service_revenue_percentage' end,
      'affiliate_id', v_affiliate_id,
      'ready_stay_id', p_ready_stay_id,
      'tier', v_affiliate.tier,
      'commission_rate', v_rate,
      'commission_basis', 'service_revenue',
      'snapshotted_at', now()
    );
  end if;

  update public.booking_requests
  set affiliate_ready_stay_commission_arrangement_id = case
        when v_snapshot->>'kind' = 'fixed_ready_stay' then (v_snapshot->>'arrangement_id')::uuid else null end,
      affiliate_commission_terms_snapshot = v_snapshot,
      affiliate_commission_terms_snapshotted_at = now()
  where id = p_booking_request_id
    and affiliate_commission_terms_snapshot is null;

  return v_snapshot;
end;
$$;

revoke all on function public.snapshot_ready_stay_affiliate_commission_terms(uuid, uuid) from public, anon, authenticated;
grant execute on function public.snapshot_ready_stay_affiliate_commission_terms(uuid, uuid) to service_role;

create or replace function public.prevent_ready_stay_commission_snapshot_rewrite()
returns trigger language plpgsql as $$
begin
  if old.affiliate_commission_terms_snapshot is not null
    and (new.affiliate_commission_terms_snapshot is distinct from old.affiliate_commission_terms_snapshot
      or new.affiliate_ready_stay_commission_arrangement_id is distinct from old.affiliate_ready_stay_commission_arrangement_id
      or new.affiliate_commission_terms_snapshotted_at is distinct from old.affiliate_commission_terms_snapshotted_at) then
    raise exception 'Snapshotted affiliate commission terms are immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists booking_requests_commission_snapshot_immutable on public.booking_requests;
create trigger booking_requests_commission_snapshot_immutable
before update on public.booking_requests
for each row execute function public.prevent_ready_stay_commission_snapshot_rewrite();

create or replace function public.set_affiliate_commission()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_fixed boolean := new.commission_method = 'fixed_ready_stay';
  v_booking_terms jsonb;
begin
  if tg_op = 'UPDATE' and old.commission_terms_snapshot is not null and
    (new.commission_terms_snapshot is distinct from old.commission_terms_snapshot or
     new.fixed_commission_cents is distinct from old.fixed_commission_cents or
     new.commission_method is distinct from old.commission_method) then
    raise exception 'Snapshotted affiliate commission terms are immutable';
  end if;

  if new.booking_request_id is not null then
    select br.affiliate_commission_terms_snapshot into v_booking_terms
    from public.booking_requests br where br.id = new.booking_request_id;
    if v_booking_terms->>'kind' = 'fixed_ready_stay' and
       (new.commission_method <> 'fixed_ready_stay' or new.commission_terms_snapshot is distinct from v_booking_terms) then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'fixed_commission_snapshot_requires_compatible_application');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Fixed Ready Stay terms require review by a compatible application'; end if;
      return new;
    elsif v_booking_terms->>'kind' = 'review_required' then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'ready_stay_commission_snapshot_requires_review');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Ready Stay commission terms require review'; end if;
      return new;
    elsif v_booking_terms->>'kind' = 'service_revenue_percentage' and
       (new.commission_method <> 'service_revenue_percentage' or new.commission_terms_snapshot is distinct from v_booking_terms or
        new.commission_rate is distinct from (v_booking_terms->>'commission_rate')::numeric) then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'ready_stay_commission_snapshot_mismatch');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Ready Stay commission snapshot mismatch'; end if;
      return new;
    end if;
  end if;

  -- Status and audit-only edits must never recalculate a historical commission.
  -- An unresolved review row can still be re-evaluated by the writer below.
  if tg_op = 'UPDATE' and not old.review_required and old.commission_amount_usd is not null then
    if new.status = 'approved' and (old.payout_hold_reason is not null or old.review_required or
       (old.commission_method = 'fixed_ready_stay' and
        (not public.affiliate_conversion_has_verified_check_in(old.booking_request_id, old.rental_id, old.commission_check_in_verified_at, old.commission_check_in_verified_by)
         or old.payout_hold_cleared_by is null or old.payout_hold_cleared_at is null or length(trim(coalesce(old.payout_hold_resolution, ''))) < 8
         or public.affiliate_booking_has_financial_hold(old.booking_request_id)))) then
      raise exception 'Affiliate commission is not eligible for approval';
    end if;
    new.booking_amount_usd := old.booking_amount_usd;
    new.owner_payout_usd := old.owner_payout_usd;
    new.owner_payout_source := old.owner_payout_source;
    new.service_revenue_usd := old.service_revenue_usd;
    new.commission_rate := old.commission_rate;
    new.commission_amount_usd := old.commission_amount_usd;
    new.commission_method := old.commission_method;
    new.fixed_commission_cents := old.fixed_commission_cents;
    new.commission_terms_snapshot := old.commission_terms_snapshot;
    new.review_required := old.review_required;
    new.review_reason := old.review_reason;
    return new;
  end if;

  if tg_op = 'UPDATE' and old.review_required and new.review_required then
    if new.status = 'approved' then raise exception 'Affiliate conversion requires review before approval'; end if;
    new.commission_rate := old.commission_rate;
    new.commission_amount_usd := old.commission_amount_usd;
    return new;
  end if;

  if tg_op = 'UPDATE' and old.service_revenue_usd is null and old.commission_method = 'service_revenue_percentage' then
    new.service_revenue_usd := null;
    new.owner_payout_usd := old.owner_payout_usd;
    new.owner_payout_source := old.owner_payout_source;
    new.commission_rate := old.commission_rate;
    new.commission_amount_usd := old.commission_amount_usd;
    if new.status = 'approved' and new.review_required then
      raise exception 'Affiliate conversion requires review before approval';
    end if;
    return new;
  end if;

  if new.service_revenue_usd is null or new.owner_payout_usd is null then
    new.review_required := true;
    new.review_reason := coalesce(new.review_reason, 'service_revenue_basis_missing');
    new.commission_amount_usd := null;
    if new.status = 'approved' then raise exception 'Affiliate conversion requires financial review before approval'; end if;
    return new;
  end if;

  if v_fixed then
    if new.fixed_commission_cents is null or new.fixed_commission_cents <= 0 or
       new.commission_terms_snapshot->>'kind' <> 'fixed_ready_stay' or
       new.commission_terms_snapshot->>'currency' <> 'USD' or
       (new.commission_terms_snapshot->>'affiliate_id')::uuid is distinct from new.affiliate_id or
       (new.commission_terms_snapshot->>'fixed_commission_cents')::integer is distinct from new.fixed_commission_cents then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'fixed_commission_terms_invalid');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Fixed commission terms require review before approval'; end if;
      return new;
    end if;
    if v_booking_terms is distinct from new.commission_terms_snapshot or not exists (
      select 1 from public.ready_stays rs
      where rs.id = (new.commission_terms_snapshot->>'ready_stay_id')::uuid
        and (rs.booking_request_id = new.booking_request_id or rs.sold_booking_request_id = new.booking_request_id)
    ) then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'fixed_commission_booking_link_mismatch');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Fixed Ready Stay commission booking link requires review'; end if;
      return new;
    end if;
    if not exists (
      select 1 from public.booking_requests br
      where br.id = new.booking_request_id
        and br.payment_status = 'paid'
        and br.status::text = 'transferred'
        and br.owner_transfer_confirmed_at is not null
    ) or public.affiliate_booking_has_financial_hold(new.booking_request_id) then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'fixed_commission_booking_payment_or_cancellation_review');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Fixed Ready Stay commission requires paid, uncancelled booking review'; end if;
      return new;
    end if;
    if new.payout_hold_reason is null and
       (new.payout_hold_cleared_by is null or new.payout_hold_cleared_at is null or length(trim(coalesce(new.payout_hold_resolution, ''))) < 8) then
      new.payout_hold_reason := 'manual_financial_status_review_required';
      new.payout_hold_set_at := coalesce(new.payout_hold_set_at, now());
    end if;
    new.commission_rate := null;
    new.commission_amount_usd := round(new.fixed_commission_cents::numeric / 100, 2);
  else
    if new.commission_rate is null then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'commission_tier_requires_review');
      new.commission_amount_usd := null;
      if new.status = 'approved' then raise exception 'Affiliate commission tier requires review'; end if;
      return new;
    end if;
    new.commission_amount_usd := round(new.service_revenue_usd * new.commission_rate, 2);
  end if;

  if new.status = 'approved' and (new.review_required or new.payout_hold_reason is not null or
    (v_fixed and (not public.affiliate_conversion_has_verified_check_in(new.booking_request_id, new.rental_id, new.commission_check_in_verified_at, new.commission_check_in_verified_by)
      or new.payout_hold_cleared_by is null or new.payout_hold_cleared_at is null or length(trim(coalesce(new.payout_hold_resolution, ''))) < 8)) or
    (v_fixed and public.affiliate_booking_has_financial_hold(new.booking_request_id))) then
    raise exception 'Affiliate commission is not eligible for approval';
  end if;
  return new;
end;
$$;

drop trigger if exists affiliate_conversions_commission on public.affiliate_conversions;
create trigger affiliate_conversions_commission
before insert or update on public.affiliate_conversions
for each row execute function public.set_affiliate_commission();

create or replace function public.guard_affiliate_fixed_commission_payout()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_conversion public.affiliate_conversions%rowtype;
begin
  select * into v_conversion from public.affiliate_conversions where id = new.conversion_id for share;
  if not found then raise exception 'Affiliate conversion not found'; end if;
  if v_conversion.review_required or v_conversion.payout_hold_reason is not null then
    raise exception 'Affiliate conversion is on a review or payout hold';
  end if;
  if v_conversion.commission_method = 'fixed_ready_stay' and
     (not public.affiliate_conversion_has_verified_check_in(v_conversion.booking_request_id, v_conversion.rental_id, v_conversion.commission_check_in_verified_at, v_conversion.commission_check_in_verified_by)
      or v_conversion.status <> 'approved' or v_conversion.payout_hold_cleared_by is null or v_conversion.payout_hold_cleared_at is null
      or length(trim(coalesce(v_conversion.payout_hold_resolution, ''))) < 8 or public.affiliate_booking_has_financial_hold(v_conversion.booking_request_id)) then
    raise exception 'Fixed Ready Stay commission requires verified check-in and admin approval';
  end if;
  return new;
end;
$$;

drop trigger if exists affiliate_payout_items_fixed_commission_guard on public.affiliate_payout_items;
create trigger affiliate_payout_items_fixed_commission_guard
before insert or update on public.affiliate_payout_items
for each row execute function public.guard_affiliate_fixed_commission_payout();

commit;

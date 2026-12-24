begin;

-- New conversions retain the exact inputs and calculation basis used at
-- evaluation. Existing conversions are deliberately left untouched.
alter table public.affiliate_conversions
  add column if not exists service_revenue_cents integer,
  add column if not exists guest_accommodation_cents integer,
  add column if not exists owner_payout_cents integer,
  add column if not exists calculation_basis text,
  add column if not exists guest_amount_source text,
  add column if not exists owner_payout_source text,
  add column if not exists review_required boolean not null default false,
  add column if not exists review_reason text,
  add column if not exists review_resolution text;

-- Preserve frozen historical amounts when only review/audit metadata changes.
-- New rows and explicit changes to the commission basis still calculate from
-- booking_amount_usd (which the new application stores as service revenue).
create or replace function public.set_affiliate_commission()
returns trigger as $$
begin
  if tg_op = 'INSERT' then
    if new.booking_amount_usd is not null then
      new.commission_amount_usd = round(new.booking_amount_usd * new.commission_rate, 2);
    end if;
  elsif new.booking_amount_usd is distinct from old.booking_amount_usd
     or new.commission_rate is distinct from old.commission_rate then
    if new.booking_amount_usd is not null then
      new.commission_amount_usd = round(new.booking_amount_usd * new.commission_rate, 2);
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

comment on column public.affiliate_conversions.service_revenue_cents is
  'For new conversions: stored guest accommodation total minus locked owner payout, in USD cents.';
comment on column public.affiliate_conversions.guest_accommodation_cents is
  'Stored guest accommodation amount used by the new affiliate service-revenue calculation.';
comment on column public.affiliate_conversions.owner_payout_cents is
  'Locked owner payout snapshot used by the new affiliate service-revenue calculation.';
comment on column public.affiliate_conversions.calculation_basis is
  'Calculation rule captured at conversion evaluation; historical rows are not backfilled.';
comment on column public.affiliate_conversions.review_required is
  'True when source financial data is missing/conflicting and no commission amount was calculated.';

-- Preserve historical amounts; flag legacy conversions for review because
-- their previous calculation basis cannot be inferred safely.
update public.affiliate_conversions
set review_required = true,
    review_reason = 'historical_calculation_basis_not_recorded'
where calculation_basis is null
  and booking_amount_usd is not null
  and review_required = false;

create index if not exists affiliate_conversions_review_required_idx
  on public.affiliate_conversions (created_at desc)
  where review_required = true;

-- Fail safe if an older application revision is restored: inserts/financial
-- edits without the recorded service-revenue basis become uncalculated review
-- records, while reservation operations remain available.
create or replace function public.guard_affiliate_conversion_financial_basis()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  is_self_referral boolean := false;
  basis_is_valid boolean;
begin
  if tg_op = 'UPDATE'
     and new.booking_amount_usd is not distinct from old.booking_amount_usd
     and new.commission_rate is not distinct from old.commission_rate
     and new.service_revenue_cents is not distinct from old.service_revenue_cents
     and new.guest_accommodation_cents is not distinct from old.guest_accommodation_cents
     and new.owner_payout_cents is not distinct from old.owner_payout_cents
     and new.calculation_basis is not distinct from old.calculation_basis then
    return new;
  end if;

  select (b.renter_id is not null and a.auth_user_id = b.renter_id)
    into is_self_referral
    from public.booking_requests b
    join public.affiliates a on a.id = new.affiliate_id
   where b.id = new.booking_request_id;

  basis_is_valid := (
      new.calculation_basis = 'guest_accommodation_cents_minus_locked_owner_payout_cents'
      and new.guest_amount_source = 'accepted_contract_snapshot.totalPayableByGuestCents'
      and new.owner_payout_source is not null
      and new.guest_accommodation_cents is not null
      and new.owner_payout_cents is not null
      and new.service_revenue_cents = new.guest_accommodation_cents - new.owner_payout_cents
      and new.booking_amount_usd = new.service_revenue_cents::numeric / 100
    ) or (
      new.calculation_basis = 'admin_reviewed_service_revenue'
      and new.reviewed_by is not null
      and new.review_notes is not null
      and new.service_revenue_cents is not null
      and new.booking_amount_usd = new.service_revenue_cents::numeric / 100
    );

  if coalesce(is_self_referral, false) then
    new.review_required := true;
    new.review_reason := 'self_referral_policy_requires_business_decision';
    new.booking_amount_usd := null;
    new.commission_amount_usd := null;
  elsif not coalesce(basis_is_valid, false) then
    new.review_required := true;
    new.review_reason := 'service_revenue_basis_missing_or_invalid';
    new.booking_amount_usd := null;
    new.commission_amount_usd := null;
    new.service_revenue_cents := null;
    new.calculation_basis := null;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_affiliate_conversion_financial_basis() from public, anon, authenticated;
drop trigger if exists affiliate_conversion_financial_basis_guard on public.affiliate_conversions;
create trigger affiliate_conversion_financial_basis_guard
before insert or update of booking_amount_usd, commission_rate, service_revenue_cents,
  guest_accommodation_cents, owner_payout_cents, calculation_basis, review_required
on public.affiliate_conversions
for each row execute function public.guard_affiliate_conversion_financial_basis();

-- Refund/dispute notices are recorded once. They require manual review because
-- this application has no published automatic reversal/allocation rule.
create table if not exists public.affiliate_conversion_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null unique,
  provider_object_id text,
  booking_request_id uuid references public.booking_requests(id) on delete set null,
  affiliate_conversion_id uuid references public.affiliate_conversions(id) on delete set null,
  event_type text not null,
  review_reason text not null,
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text,
  resolution_notes text,
  received_at timestamptz not null default now()
);

alter table public.affiliate_conversion_events
  add column if not exists resolved_at timestamptz,
  add column if not exists resolved_by uuid,
  add column if not exists resolution text,
  add column if not exists resolution_notes text;

alter table public.affiliate_conversion_events enable row level security;
revoke all on public.affiliate_conversion_events from public, anon, authenticated;
grant all on public.affiliate_conversion_events to service_role;

create index if not exists affiliate_conversion_events_booking_idx
  on public.affiliate_conversion_events (booking_request_id, received_at desc)
  where booking_request_id is not null;

-- Link payment events whether they arrive before or after the conversion row.
create or replace function public.link_affiliate_conversion_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.affiliate_conversion_id is null and new.booking_request_id is not null then
    select id into new.affiliate_conversion_id
      from public.affiliate_conversions
     where booking_request_id = new.booking_request_id;
  end if;
  return new;
end;
$$;
revoke all on function public.link_affiliate_conversion_event() from public, anon, authenticated;
drop trigger if exists affiliate_conversion_events_link_conversion on public.affiliate_conversion_events;
create trigger affiliate_conversion_events_link_conversion
before insert or update of booking_request_id, affiliate_conversion_id on public.affiliate_conversion_events
for each row execute function public.link_affiliate_conversion_event();

create or replace function public.attach_pending_affiliate_events_to_conversion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.affiliate_conversion_events
     set affiliate_conversion_id = new.id
   where booking_request_id = new.booking_request_id
     and affiliate_conversion_id is null;
  if found and new.status::text <> 'paid' and new.status::text <> 'void' then
    update public.affiliate_conversions
       set review_required = true,
           review_reason = case when review_required then review_reason
             else 'stripe_refund_or_dispute_requires_manual_review' end
     where id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.attach_pending_affiliate_events_to_conversion() from public, anon, authenticated;
drop trigger if exists affiliate_conversion_attach_pending_events on public.affiliate_conversions;
create trigger affiliate_conversion_attach_pending_events
after insert on public.affiliate_conversions
for each row execute function public.attach_pending_affiliate_events_to_conversion();

create or replace function public.flag_affiliate_conversion_for_open_payment_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.affiliate_conversion_id is not null then
    update public.affiliate_conversions
       set review_required = true,
           review_reason = case
             when review_required then review_reason
             else new.review_reason
           end
     where id = new.affiliate_conversion_id
       and status::text not in ('paid', 'void');
  end if;
  return new;
end;
$$;
revoke all on function public.flag_affiliate_conversion_for_open_payment_event() from public, anon, authenticated;
drop trigger if exists affiliate_conversion_events_flag_review on public.affiliate_conversion_events;
create trigger affiliate_conversion_events_flag_review
after insert or update of affiliate_conversion_id, resolved_at on public.affiliate_conversion_events
for each row
when (new.resolved_at is null)
execute function public.flag_affiliate_conversion_for_open_payment_event();

-- Database backstop: payout items cannot be created or marked paid while the
-- linked conversion is unapproved, held for review, or has unresolved payment
-- or cancellation events. The row lock serializes this decision with webhook
-- updates to the conversion.
create or replace function public.affiliate_booking_has_completed_stay(p_booking_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select b.payment_status = 'paid'
       and exists (
         select 1
           from public.rentals r
          where (r.status = 'checked_out'
             or exists (select 1 from public.rental_milestones rm
                         where rm.rental_id = r.id
                           and rm.code = 'check_out' and rm.status = 'completed'))
            and (
              exists (select 1 from public.ready_stays rs
                       where (rs.booking_request_id = b.id or rs.sold_booking_request_id = b.id)
                         and rs.rental_id = r.id)
              or exists (select 1 from public.booking_matches bm
                          where bm.booking_id = b.id and bm.id = r.match_id)
            )
       )
      from public.booking_requests b
     where b.id = p_booking_request_id
  ), false);
$$;
revoke all on function public.affiliate_booking_has_completed_stay(uuid) from public, anon, authenticated;

create or replace function public.guard_affiliate_conversion_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status::text = 'approved'
     and old.status::text is distinct from 'approved'
     and (new.review_required
       or not (
         (new.calculation_basis = 'guest_accommodation_cents_minus_locked_owner_payout_cents'
           and new.guest_amount_source = 'accepted_contract_snapshot.totalPayableByGuestCents'
           and new.owner_payout_source is not null
           and new.service_revenue_cents is not distinct from new.guest_accommodation_cents - new.owner_payout_cents
           and new.booking_amount_usd is not distinct from new.service_revenue_cents::numeric / 100)
         or (new.calculation_basis = 'admin_reviewed_service_revenue'
           and new.reviewed_by is not null and new.review_notes is not null
           and new.service_revenue_cents is not null
           and new.booking_amount_usd is not distinct from new.service_revenue_cents::numeric / 100)
       )
       or not public.affiliate_booking_has_completed_stay(new.booking_request_id)) then
    raise exception 'Affiliate conversion requires a fully paid, completed stay before approval';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_affiliate_conversion_approval() from public, anon, authenticated;
drop trigger if exists affiliate_conversion_completed_stay_guard on public.affiliate_conversions;
create trigger affiliate_conversion_completed_stay_guard
before update of status on public.affiliate_conversions
for each row execute function public.guard_affiliate_conversion_approval();

create or replace function public.guard_affiliate_payout_item_conversion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conversion_status text;
  conversion_review_required boolean;
  conversion_booking_request_id uuid;
begin
  if new.conversion_id is null then
    return new;
  end if;

  select status::text, review_required, booking_request_id
    into conversion_status, conversion_review_required, conversion_booking_request_id
    from public.affiliate_conversions
   where id = new.conversion_id
   for update;

  if not found or conversion_status <> 'approved' or coalesce(conversion_review_required, true) then
    raise exception 'Affiliate conversion is not cleared for payout';
  end if;

  if new.booking_request_id is not null and new.booking_request_id <> conversion_booking_request_id then
    raise exception 'Affiliate payout item booking does not match its conversion';
  end if;
  new.booking_request_id := conversion_booking_request_id;

  if not public.affiliate_booking_has_completed_stay(conversion_booking_request_id) then
    raise exception 'Affiliate booking is not fully paid and completed';
  end if;

  if exists (
    select 1 from public.affiliate_conversion_events e
     where (e.affiliate_conversion_id = new.conversion_id
        or e.booking_request_id = (select c.booking_request_id from public.affiliate_conversions c where c.id = new.conversion_id))
       and e.resolved_at is null
  ) then
    raise exception 'Affiliate conversion has unresolved financial review events';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_affiliate_payout_item_conversion() from public, anon, authenticated;

drop trigger if exists affiliate_payout_items_guard_conversion on public.affiliate_payout_items;
create trigger affiliate_payout_items_guard_conversion
before insert or update of conversion_id, status on public.affiliate_payout_items
for each row
when (new.status <> 'void')
execute function public.guard_affiliate_payout_item_conversion();

create or replace function public.flag_affiliate_conversion_for_cancelled_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conversion_id uuid;
begin
  if new.status = 'cancelled' and old.status is distinct from new.status then
    update public.affiliate_conversions
       set review_required = true,
           review_reason = 'booking_cancelled_requires_manual_review'
     where booking_request_id = new.id
       and status <> 'void'
    returning id into conversion_id;

    insert into public.affiliate_conversion_events (
      provider, provider_event_id, booking_request_id,
      affiliate_conversion_id, event_type, review_reason
    ) values (
      'booking', 'booking:' || new.id::text || ':cancelled', new.id,
      conversion_id, 'booking.cancelled', 'commission_cancellation_requires_manual_review'
    ) on conflict (provider_event_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.flag_affiliate_conversion_for_cancelled_booking() from public, anon, authenticated;

drop trigger if exists booking_requests_flag_affiliate_conversion_cancelled on public.booking_requests;
create trigger booking_requests_flag_affiliate_conversion_cancelled
after update of status on public.booking_requests
for each row execute function public.flag_affiliate_conversion_for_cancelled_booking();

commit;

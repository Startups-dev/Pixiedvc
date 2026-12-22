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
  add column if not exists review_reason text;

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
  received_at timestamptz not null default now()
);

alter table public.affiliate_conversion_events enable row level security;
revoke all on public.affiliate_conversion_events from public, anon, authenticated;
grant all on public.affiliate_conversion_events to service_role;

create index if not exists affiliate_conversion_events_booking_idx
  on public.affiliate_conversion_events (booking_request_id, received_at desc)
  where booking_request_id is not null;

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

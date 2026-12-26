\set ON_ERROR_STOP on
create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $$;
create schema if not exists auth;
create table auth.users (id uuid primary key);
insert into auth.users(id) values ('90000000-0000-4000-8000-000000000001');
create table public.affiliates (
  id uuid primary key, status text, tier text, commission_rate numeric(6,5)
);
create table public.ready_stays (
  id uuid primary key, rental_id uuid, booking_request_id uuid, sold_booking_request_id uuid,
  title text, slug text, check_in date, check_out date, status text, verification_status text,
  is_test_listing boolean default false, is_visible_publicly boolean default false,
  expires_at timestamptz, locked_until timestamptz, image_url text
);
create table public.booking_requests (
  id uuid primary key, affiliate_id uuid references public.affiliates(id), status text,
  payment_status text, owner_transfer_confirmed_at timestamptz,
  guest_total_cents integer, guest_total_cents_final integer
);
create table public.affiliate_leads (
  id uuid primary key default gen_random_uuid(), booking_request_id uuid, affiliate_id uuid,
  created_at timestamptz default now()
);
create table public.rentals (
  id uuid primary key, match_id uuid, owner_total_cents integer, rental_amount_cents integer,
  status text
);
create table public.booking_matches (
  id uuid primary key, booking_id uuid, owner_total_cents integer
);
create table public.rental_milestones (
  id uuid primary key default gen_random_uuid(), rental_id uuid, code text,
  status text, occurred_at timestamptz, meta jsonb
);
create table public.payments (id uuid primary key default gen_random_uuid(), booking_request_id uuid, status text);
create table public.transactions (id uuid primary key default gen_random_uuid(), booking_request_id uuid, status text);
create table public.affiliate_conversions (
  id uuid primary key default gen_random_uuid(), affiliate_id uuid, booking_request_id uuid unique,
  status text, booking_amount_usd numeric(10,2), commission_rate numeric(6,5) default 0.10,
  commission_amount_usd numeric(10,2), confirmed_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(),
  rental_id uuid, review_required boolean default false, review_reason text, payout_run_id uuid
);
create table public.affiliate_payout_items (
  id uuid primary key default gen_random_uuid(), conversion_id uuid, affiliate_id uuid
);

-- Representative historical values exist before the released service-revenue migration.
insert into public.affiliates values
('10000000-0000-4000-8000-000000000001','active','elite',0.08),
('10000000-0000-4000-8000-000000000002','active','elite',0.08);
insert into public.booking_requests(id,affiliate_id,status,payment_status,owner_transfer_confirmed_at,guest_total_cents,guest_total_cents_final) values
('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','transferred','paid',now(),144000,144000),
('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','transferred','paid',now(),144000,144000),
('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','transferred','paid',now(),144000,144000),
('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','transferred','paid',now(),144000,144000),
('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','transferred','paid',now(),360000,360000),
('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','submitted','pending',null,144000,144000);
insert into public.affiliate_conversions(id,affiliate_id,booking_request_id,status,booking_amount_usd,commission_rate,commission_amount_usd) values
('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','pending',1440,0.08,115.20),
('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','approved',1440,0.07,100.80),
('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','paid',1440,0.06,86.40);

-- This is the already-deployed commission migration, then the new override migration.
\ir ../../supabase/migrations/20261224000001_affiliate_service_revenue_basis.sql
\ir ../../supabase/migrations/20261225000001_affiliate_ready_stay_fixed_commissions.sql

insert into public.rentals(id,owner_total_cents,rental_amount_cents,status)
values ('40000000-0000-4000-8000-000000000001',120000,120000,'booked'),
       ('40000000-0000-4000-8000-000000000002',272500,272500,'booked'),
       ('40000000-0000-4000-8000-000000000003',120000,120000,'booked');
insert into public.ready_stays(id,rental_id,title,slug,check_in,check_out,status,verification_status,image_url)
values ('60000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','Saratoga synthetic','saratoga-synthetic','2027-01-18','2027-01-20','active','approved','/synthetic.jpg'),
       ('60000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','Saratoga other dates','saratoga-other','2027-02-18','2027-02-20','active','approved','/synthetic.jpg');
insert into public.ready_stays(id,rental_id,title,slug,check_in,check_out,status,verification_status,image_url)
values ('60000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000003','Saratoga no-payment fixture','saratoga-no-payment','2027-03-18','2027-03-20','active','approved','/synthetic.jpg');
insert into public.affiliate_ready_stay_commission_arrangements(affiliate_id,ready_stay_id,currency,fixed_commission_cents,payout_milestone,enabled)
values ('10000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','USD',6000,'actual_check_in',true),
       ('10000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000003','USD',6000,'actual_check_in',true);

do $$ declare v_snapshot jsonb; v_commission numeric; v_rate numeric; v_review boolean; begin
  update public.booking_requests set status='transferred', payment_status='paid', owner_transfer_confirmed_at=now(), guest_total_cents=144000, guest_total_cents_final=144000 where id='20000000-0000-4000-8000-000000000004';
  update public.ready_stays set booking_request_id='20000000-0000-4000-8000-000000000004', sold_booking_request_id='20000000-0000-4000-8000-000000000004' where id='60000000-0000-4000-8000-000000000001';
  v_snapshot := public.snapshot_ready_stay_affiliate_commission_terms('20000000-0000-4000-8000-000000000004','60000000-0000-4000-8000-000000000001');
  if v_snapshot->>'kind' <> 'fixed_ready_stay' or v_snapshot->>'fixed_commission_cents' <> '6000' then raise exception 'fixed snapshot failed: %', v_snapshot; end if;
  insert into public.affiliate_conversions(affiliate_id,booking_request_id,status,booking_amount_usd,owner_payout_usd,owner_payout_source,service_revenue_usd,commission_rate,commission_method,fixed_commission_cents,commission_terms_snapshot,rental_id,payout_hold_reason)
  values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000004','pending',1440,1200,'rentals.owner_total_cents',240,null,'fixed_ready_stay',6000,v_snapshot,'40000000-0000-4000-8000-000000000001','manual_financial_status_review_required') returning commission_amount_usd into v_commission;
  if v_commission <> 60 then raise exception 'fixed commission not applied: %',v_commission; end if;
  begin
    update public.affiliate_conversions set status='approved' where booking_request_id='20000000-0000-4000-8000-000000000004';
    raise exception 'premature approval unexpectedly passed';
  exception when raise_exception then
    if sqlerrm = 'premature approval unexpectedly passed' then raise; end if;
  end;
  insert into public.rental_milestones(rental_id,code,status,occurred_at,meta)
  values ('40000000-0000-4000-8000-000000000001','check_in','completed','2027-01-18T15:00:00Z',jsonb_build_object('affiliate_checkin_verification',jsonb_build_object('verified_by','90000000-0000-4000-8000-000000000001','verified_at','2027-01-18T15:00:00Z','evidence_note','Synthetic admin checked guest arrival')));
  update public.affiliate_conversions set commission_check_in_verified_at='2027-01-18T15:00:00Z', commission_check_in_verified_by='90000000-0000-4000-8000-000000000001' where booking_request_id='20000000-0000-4000-8000-000000000004';
  begin
    update public.affiliate_conversions set status='approved' where booking_request_id='20000000-0000-4000-8000-000000000004';
    raise exception 'approval with payout hold unexpectedly passed';
  exception when raise_exception then
    if sqlerrm = 'approval with payout hold unexpectedly passed' then raise; end if;
  end;
  update public.affiliate_conversions set payout_hold_reason=null, payout_hold_cleared_by='90000000-0000-4000-8000-000000000001', payout_hold_cleared_at=now(), payout_hold_resolution='Synthetic payment/refund/dispute review complete' where booking_request_id='20000000-0000-4000-8000-000000000004';
  update public.affiliate_conversions set status='approved' where booking_request_id='20000000-0000-4000-8000-000000000004';
  insert into public.affiliate_payout_items(conversion_id,affiliate_id) select id,affiliate_id from public.affiliate_conversions where booking_request_id='20000000-0000-4000-8000-000000000004';

  -- Another listing at the same resort receives the normal Elite percentage.
  update public.booking_requests set status='transferred',payment_status='paid',owner_transfer_confirmed_at=now(),guest_total_cents=360000,guest_total_cents_final=360000 where id='20000000-0000-4000-8000-000000000005';
  update public.ready_stays set booking_request_id='20000000-0000-4000-8000-000000000005', sold_booking_request_id='20000000-0000-4000-8000-000000000005' where id='60000000-0000-4000-8000-000000000002';
  v_snapshot := public.snapshot_ready_stay_affiliate_commission_terms('20000000-0000-4000-8000-000000000005','60000000-0000-4000-8000-000000000002');
  insert into public.affiliate_conversions(affiliate_id,booking_request_id,status,booking_amount_usd,owner_payout_usd,owner_payout_source,service_revenue_usd,commission_rate)
  values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000005','pending',3600,2725,'rentals.owner_total_cents',875,(v_snapshot->>'commission_rate')::numeric) returning commission_amount_usd,commission_rate into v_commission,v_rate;
  if v_commission <> 131.25 or v_rate <> 0.15 then raise exception 'standard commission wrong: %, %',v_commission,v_rate; end if;

  -- No-payment linked bookings cannot generate an approved fixed commission.
  update public.booking_requests set status='submitted',payment_status='pending',owner_transfer_confirmed_at=null,guest_total_cents=144000,guest_total_cents_final=144000 where id='20000000-0000-4000-8000-000000000006';
  update public.ready_stays set booking_request_id='20000000-0000-4000-8000-000000000006', sold_booking_request_id='20000000-0000-4000-8000-000000000006' where id='60000000-0000-4000-8000-000000000003';
  v_snapshot := public.snapshot_ready_stay_affiliate_commission_terms('20000000-0000-4000-8000-000000000006','60000000-0000-4000-8000-000000000003');
  insert into public.affiliate_conversions(affiliate_id,booking_request_id,status,booking_amount_usd,owner_payout_usd,owner_payout_source,service_revenue_usd,commission_rate,commission_method,fixed_commission_cents,commission_terms_snapshot,rental_id)
  values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000006','pending',1440,1200,'rentals.owner_total_cents',240,null,'fixed_ready_stay',6000,v_snapshot,'40000000-0000-4000-8000-000000000003') returning review_required into v_review;
  if not v_review then raise exception 'unpaid fixed conversion was not held'; end if;
  begin
    insert into public.affiliate_payout_items(conversion_id,affiliate_id) select id,affiliate_id from public.affiliate_conversions where booking_request_id='20000000-0000-4000-8000-000000000006';
    raise exception 'unpaid review conversion unexpectedly entered payout';
  exception when raise_exception then
    if sqlerrm = 'unpaid review conversion unexpectedly entered payout' then raise; end if;
  end;
end $$;

-- The currently deployed application has no fixed-offer columns. Its insert
-- against a booking that already holds fixed terms must become review-only,
-- never a percentage commission on the same service revenue.
insert into public.booking_requests(id,affiliate_id,status,payment_status,guest_total_cents,guest_total_cents_final,affiliate_ready_stay_commission_arrangement_id,affiliate_commission_terms_snapshot,affiliate_commission_terms_snapshotted_at)
select '20000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001', 'transferred', 'paid', 144000, 144000, a.id,
  jsonb_build_object('kind','fixed_ready_stay','arrangement_id',a.id,'affiliate_id',a.affiliate_id,'ready_stay_id',a.ready_stay_id,'currency','USD','fixed_commission_cents',6000,'payout_milestone','actual_check_in'), now()
from public.affiliate_ready_stay_commission_arrangements a
where a.ready_stay_id='60000000-0000-4000-8000-000000000001'
order by a.created_at limit 1;
do $$ declare v_review boolean; v_amount numeric; begin
  insert into public.affiliate_conversions(affiliate_id,booking_request_id,status,booking_amount_usd,commission_rate,service_revenue_usd,owner_payout_usd)
  values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000007','pending',1440,0.15,240,1200)
  returning review_required, commission_amount_usd into v_review, v_amount;
  if not v_review or v_amount is not null then raise exception 'old application created a percentage commission despite fixed booking terms'; end if;
  begin
    update public.affiliate_conversions set status='approved' where booking_request_id='20000000-0000-4000-8000-000000000007';
    raise exception 'old application review conversion unexpectedly approved';
  exception when raise_exception then
    if sqlerrm = 'old application review conversion unexpectedly approved' then raise; end if;
  end;
end $$;

-- Editing an arrangement does not change its already-snapshotted booking or conversion.
update public.affiliate_ready_stay_commission_arrangements set fixed_commission_cents=10000 where ready_stay_id='60000000-0000-4000-8000-000000000001';
do $$ declare v_amount numeric; v_snapshot jsonb; begin
  select commission_amount_usd into v_amount from public.affiliate_conversions where booking_request_id='20000000-0000-4000-8000-000000000004';
  select affiliate_commission_terms_snapshot into v_snapshot from public.booking_requests where id='20000000-0000-4000-8000-000000000004';
  if v_amount <> 60 or v_snapshot->>'fixed_commission_cents' <> '6000' then raise exception 'existing snapshot changed after agreement edit'; end if;
end $$;

-- Historical pending/approved/paid values and rates survive ordinary updates.
update public.affiliate_conversions set updated_at=now() where id in (
 '30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000003'
);
do $$ begin
  if (select commission_rate<>0.08 or commission_amount_usd<>115.20 from public.affiliate_conversions where id='30000000-0000-4000-8000-000000000001') then raise exception 'legacy pending changed'; end if;
  if (select commission_rate<>0.07 or commission_amount_usd<>100.80 from public.affiliate_conversions where id='30000000-0000-4000-8000-000000000002') then raise exception 'legacy approved changed'; end if;
  if (select commission_rate<>0.06 or commission_amount_usd<>86.40 from public.affiliate_conversions where id='30000000-0000-4000-8000-000000000003') then raise exception 'legacy paid changed'; end if;
end $$;

select 'PASS: migration snapshot, fixed amount, standard fallback, hold, check-in, and historical preservation rehearsal' as result;

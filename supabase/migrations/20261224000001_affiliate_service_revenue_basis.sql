begin;

-- New affiliate commissions use final accommodation revenue less the locked
-- owner payout. Legacy rows are never recalculated by this migration.
alter table public.affiliate_conversions
  add column if not exists service_revenue_usd numeric(10,2),
  add column if not exists owner_payout_usd numeric(10,2),
  add column if not exists owner_payout_source text,
  add column if not exists review_required boolean not null default false,
  add column if not exists review_reason text;

-- Defaults apply to newly created records only. Existing rates are preserved;
-- new conversions resolve their applied rate from the affiliate tier in code.
alter table public.affiliates alter column commission_rate set default 0.10;
alter table public.affiliate_conversions alter column commission_rate set default 0.10;
alter table public.affiliate_conversions alter column commission_rate drop not null;
comment on column public.affiliate_conversions.service_revenue_usd is
  'Final guest accommodation amount less the locked owner payout; new commission basis.';
comment on column public.affiliate_conversions.owner_payout_usd is
  'Locked owner payout used to calculate service revenue; recorded for commission audit.';

create or replace function public.set_affiliate_commission()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    -- Old application versions cannot provide a trusted spread. Persist them
    -- as review items and never calculate commission on guest total.
    if new.service_revenue_usd is null or new.commission_rate is null then
      new.review_required := true;
      new.review_reason := coalesce(new.review_reason, 'service_revenue_basis_missing');
      new.commission_rate := null;
      new.commission_amount_usd := null;
      if new.status = 'approved' then
        raise exception 'Affiliate conversion requires financial review before approval';
      end if;
      return new;
    end if;
    if new.review_required then
      new.commission_amount_usd := null;
      if new.status = 'approved' then
        raise exception 'Affiliate conversion requires financial review before approval';
      end if;
      return new;
    end if;
    new.commission_amount_usd := round(new.service_revenue_usd * new.commission_rate, 2);
    return new;
  end if;

  -- Review holds cannot be approved until the writer resolves the financial
  -- inputs and explicitly clears review_required in the same update.
  if old.review_required then
    if new.review_required then
      if new.status = 'approved' then
        raise exception 'Affiliate conversion requires financial review before approval';
      end if;
      new.commission_rate := old.commission_rate;
      new.commission_amount_usd := old.commission_amount_usd;
      return new;
    end if;
    if new.service_revenue_usd is null or new.commission_rate is null then
      raise exception 'Resolved affiliate conversion requires service revenue and tier rate';
    end if;
    new.commission_amount_usd := round(new.service_revenue_usd * new.commission_rate, 2);
    return new;
  end if;

  -- Historical rows without the new basis retain recorded rates and amounts
  -- during all ordinary status/admin edits.
  if old.service_revenue_usd is null then
    new.service_revenue_usd := null;
    new.owner_payout_usd := old.owner_payout_usd;
    new.owner_payout_source := old.owner_payout_source;
    new.commission_rate := old.commission_rate;
    new.commission_amount_usd := old.commission_amount_usd;
    return new;
  end if;

  if new.service_revenue_usd is null or new.commission_rate is null then
    new.review_required := true;
    new.review_reason := coalesce(new.review_reason, 'service_revenue_basis_missing');
    new.commission_amount_usd := null;
    if new.status = 'approved' then
      raise exception 'Affiliate conversion requires financial review before approval';
    end if;
    return new;
  end if;

  new.commission_amount_usd := round(new.service_revenue_usd * new.commission_rate, 2);
  return new;
end;
$$;

-- Pending legacy rows have no trustworthy spread to approve against. Flag them
-- for review without changing their recorded amounts or rates.
update public.affiliate_conversions
set review_required = true,
    review_reason = coalesce(review_reason, 'legacy_service_revenue_basis_missing')
where service_revenue_usd is null
  and status = 'pending'
  and review_required = false;

-- The existing affiliate_conversions_commission trigger calls the function
-- above. The only old-row update is the review flag on pending rows; their
-- recorded rates and commission amounts are explicitly preserved by the trigger.
commit;

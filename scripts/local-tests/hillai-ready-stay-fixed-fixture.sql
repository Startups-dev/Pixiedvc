-- Synthetic local fixture only. Never run against production.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO public.affiliates(id, slug, referral_code, display_name, email, status, tier, commission_rate)
VALUES ('00000000-0000-0000-0000-00000000a008', 'synthetic-verified', 'synthetic-verified',
        'Synthetic Verified Affiliate', 'verified-test@example.invalid', 'active', 'verified', 0.08)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.rentals(id, owner_user_id, owner_id, resort_code, resort_id, room_type,
                           check_in, check_out, points_required, status, owner_total_cents, rental_amount_cents)
VALUES
 ('00000000-0000-0000-0000-00000000b301', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000a003', 'SSR', '00000000-0000-0000-0000-00000000a004', 'Deluxe Studio Preferred', '2027-01-18', '2027-01-20', 24, 'matched', 120000, 120000),
 ('00000000-0000-0000-0000-00000000b302', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000a003', 'RVA', '00000000-0000-0000-0000-00000000a004', 'Deluxe Studio Preferred', '2027-01-29', '2027-01-31', 30, 'matched', 272500, 272500),
 ('00000000-0000-0000-0000-00000000b303', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000a003', 'AKV', '00000000-0000-0000-0000-00000000a004', 'Deluxe Studio Savanna View', '2027-03-24', '2027-03-26', 30, 'matched', 272500, 272500),
 ('00000000-0000-0000-0000-00000000b304', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000a003', 'SSR', '00000000-0000-0000-0000-00000000a004', 'Deluxe Studio Preferred', '2027-01-22', '2027-01-24', 30, 'matched', 272500, 272500)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.rental_milestones(rental_id, code, status, occurred_at, meta)
VALUES
 ('00000000-0000-0000-0000-00000000b301', 'disney_confirmation_uploaded', 'completed', now(), '{"synthetic_fixture":true}'::jsonb),
 ('00000000-0000-0000-0000-00000000b302', 'disney_confirmation_uploaded', 'completed', now(), '{"synthetic_fixture":true}'::jsonb),
 ('00000000-0000-0000-0000-00000000b303', 'disney_confirmation_uploaded', 'completed', now(), '{"synthetic_fixture":true}'::jsonb),
 ('00000000-0000-0000-0000-00000000b304', 'disney_confirmation_uploaded', 'completed', now(), '{"synthetic_fixture":true}'::jsonb)
ON CONFLICT (rental_id, code) DO UPDATE SET status = EXCLUDED.status, occurred_at = EXCLUDED.occurred_at, meta = EXCLUDED.meta;

INSERT INTO public.ready_stays(id, owner_id, rental_id, resort_id, check_in, check_out, points,
  room_type, season_type, owner_price_per_point_cents, guest_price_per_point_cents,
  status, slug, title, sleeps, image_url, verification_status, verification_approved_at,
  is_test_listing, is_visible_publicly, calculator_room_code, calculator_view_code)
VALUES
 ('6e7f9d13-7c6d-47c6-8914-a5941ea7685d', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000b301', '00000000-0000-0000-0000-00000000a004', '2027-01-18', '2027-01-20', 24, 'Deluxe Studio Preferred', 'standard', 2300, 3000, 'active', 'synthetic-hillai-saratoga', 'Synthetic Saratoga Springs Stay', 4, '/images/Saratoga springs.png', 'approved', now(), false, true, 'studio', 'preferred'),
 ('1b37f10f-1688-4cea-99ff-6e9825323d42', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000b302', '00000000-0000-0000-0000-00000000a004', '2027-01-29', '2027-01-31', 30, 'Deluxe Studio Preferred', 'standard', 2500, 3200, 'active', 'synthetic-hillai-riviera', 'Synthetic Riviera Resort Stay', 4, '/images/Riviera.png', 'approved', now(), false, true, 'studio', 'preferred'),
 ('7c29d203-aa48-4d79-940b-89faec7993ef', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000b303', '00000000-0000-0000-0000-00000000a004', '2027-03-24', '2027-03-26', 30, 'Deluxe Studio Savanna View', 'standard', 2800, 3500, 'active', 'synthetic-hillai-akv', 'Synthetic Animal Kingdom Villas Stay', 4, '/images/Disney animal kingdom.png', 'approved', now(), false, true, 'studio', 'savanna'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa111', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000b304', '00000000-0000-0000-0000-00000000a004', '2027-01-22', '2027-01-24', 30, 'Deluxe Studio Preferred', 'standard', 2300, 3000, 'active', 'synthetic-hillai-saratoga-other', 'Synthetic Saratoga Other Dates', 4, '/images/Saratoga springs.png', 'approved', now(), false, true, 'studio', 'preferred')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.affiliate_ready_stay_commission_arrangements(affiliate_id, ready_stay_id, currency,
  fixed_commission_cents, payout_milestone, enabled, admin_notes)
VALUES
 ('00000000-0000-0000-0000-00000000a001', '6e7f9d13-7c6d-47c6-8914-a5941ea7685d', 'USD', 6000, 'actual_check_in', true, 'Synthetic local fixture'),
 ('00000000-0000-0000-0000-00000000a001', '1b37f10f-1688-4cea-99ff-6e9825323d42', 'USD', 10000, 'actual_check_in', true, 'Synthetic local fixture'),
 ('00000000-0000-0000-0000-00000000a001', '7c29d203-aa48-4d79-940b-89faec7993ef', 'USD', 10000, 'actual_check_in', true, 'Synthetic local fixture')
ON CONFLICT DO NOTHING;

COMMIT;

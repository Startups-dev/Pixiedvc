# Hillai Ready Stay combined candidate: local reproduction and release order

Candidate base: `57ca7245486eb00101488cce8b244d16912e1ca2` (`origin/main` at preparation).
The release patch is an uncommitted source artifact outside the repository. Its SHA-256 is reported with the handoff.

## Local-only checks

These fixtures are synthetic and must never be run against production.

### Migration rehearsal

Create a disposable empty PostgreSQL database, then run:

```sh
psql -v ON_ERROR_STOP=1 -d hillai_fixed_migration_rehearsal -f scripts/local-tests/affiliate-arrangement-migration-rehearsal.sql
```

The script creates representative pre-migration pending, approved, and paid conversion rows, applies the service-revenue and fixed-Ready-Stay migrations in order, exercises insert/update trigger behavior and immutable term snapshots, tests holds, and checks that prior recorded amounts/rates remain unchanged.

### Application writer over local PostgREST

After applying `20261225000001_affiliate_ready_stay_fixed_commissions.sql` to a disposable database built from the existing local schema, apply `scripts/local-tests/hillai-ready-stay-fixed-fixture.sql`. The integration test is guarded so it runs only with explicit opt-in and a loopback URL:

```sh
HILLAI_LOCAL_POSTGREST_TEST=1 \
HILLAI_LOCAL_POSTGREST_URL=http://127.0.0.1:64334 \
pnpm exec vitest run scripts/local-tests/hillai-fixed-commission-postgrest.integration.test.ts
```

The local test-only PostgREST JWT secret is intentionally embedded in the test as synthetic data; it is not a production credential. It tests the actual `ensureAffiliateConversionForBooking` writer and database triggers. It verifies the three exact fixed amounts, the $875/$131.25 standard Elite calculation on another Saratoga listing, 12.5% for a different synthetic affiliate on a custom-offer listing, unpaid nonconversion, unverified check-in approval/payout holds, idempotent evaluation, and an existing $115.20 historical conversion remaining unchanged. Test-generated bookings/conversions are removed in `afterAll`; the fixture listings/arrangements stay in the disposable database.

### Browser attribution and lock behavior

Use a local Next app configured only to local Auth/PostgREST/PostgreSQL and synthetic accounts. Open the Hillai-format tracked Saratoga link, sign in as the synthetic guest, choose Book, and confirm the saved booking row contains the authenticated guest, Saratoga listing link, affiliate attribution/referral context, and fixed-commission snapshot while payment remains pending and no conversion exists. Then open the same active lock as a second synthetic account; expect no booking and no replacement of the first guest's lock. The browser/PostgreSQL flow passed on this candidate before packaging; it is distinct from the local PostgREST writer integration above.

## Production sequence (requires separate authorization)

1. Read-only confirm production remains on the recorded baseline and both prerequisite migration ledger rows remain present: `20261223000002_affiliate_application_auth_link` and `20261224000001_affiliate_service_revenue_basis`.
2. Apply only `20261225000001_affiliate_ready_stay_fixed_commissions.sql` (transactional). Do not use blanket `supabase db push`.
3. Verify the arrangement table, snapshot columns, enabled trigger functions, grants/RLS, and `snapshot_ready_stay_affiliate_commission_terms(uuid,uuid)` are present and PostgREST recognizes the RPC before deploying application code.
4. Deploy the exact application patch. The candidate booking flow calls the snapshot RPC; deploying app first is incompatible because that RPC is absent on the current production schema.
5. In the admin arrangement UI, after verifying the affiliate/listing relationships again, add exactly three USD records for affiliate `78760fdc-1ae1-4bad-a442-9d8d72a537f0` (Hillai): Saratoga listing `6e7f9d13-7c6d-47c6-8914-a5941ea7685d` = 6000 cents; Riviera listing `1b37f10f-1688-4cea-99ff-6e9825323d42` = 10000 cents; AKV listing `7c29d203-aa48-4d79-940b-89faec7993ef` = 10000 cents. Use `actual_check_in`; keep each enabled and include the approved admin audit note. No production booking or payout is part of this step.
6. Read-only verify the three rows, snapshots/terms in a safe synthetic or existing booking only if one already exists, endpoint health, UI, and that unrelated affiliate/listing arrangements were not created.

Recovery is app rollback to the last compatible build only after checking whether new snapshots exist. Keep the additive migration and safeguards. If the app has a defect after DB migration, disable the affected arrangement records through the admin UI only with authorization; do not delete snapshots, relax RLS, or restore the guest-total commission trigger. Do not reverse the migration while bookings or conversions reference its columns/table.

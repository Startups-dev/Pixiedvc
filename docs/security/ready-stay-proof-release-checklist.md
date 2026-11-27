# Ready Stay proof security release checklist

Status: prepared locally; production release is not authorized or executed.

## Candidate and baseline

- Base production revision: `pixiedvc-production-00153-4pz`, 100% traffic (read-only check).
- Release branch contains only reservation-document access, profile admin-role protection, booking RPC ACLs, their focused tests, migration, and this checklist. Unrelated workspace changes stay excluded.
- Migration: `supabase/migrations/20261122000001_private_rental_documents.sql`.
- Production RPC signatures were verified from the supplied production audit; migration revokes all overloads and grants service_role only.

## Backup and stop conditions

- Latest local database archives: 2026-10-30; custom-format archive listings and SHA-256 checks passed. They include public application data/schema, migration history, auth users and identities.
- The backup manifest explicitly excludes Storage object bytes. This release changes access settings only; it does not move or delete files. Confirm object counts remain unchanged. Stop if any migration step would alter Storage objects.
- Fresh pre-release database backup still required. The existing secure backup script prompts for the production DB password; it was not supplied through this agent session. Validate both archive lists and checksums before release.
- Preserve a private pre-change snapshot of effective Ready Stay grants, affected policies/functions, and rental-docs bucket restrictions. Do not include raw audit results, customer data, or credentials in Git.

## Sequence and compatibility

1. After backup and snapshot evidence are ready, push the scoped release commit and verify the application revision reaches 100% traffic. Do not run the migration automatically during build/deploy.
2. Application-first compatibility: new authenticated record-ID routes work with either bucket setting. Until migration installs the protected profile-role verifier, proof access ignores profile-only admin roles and continues to allow trusted Auth/configured admins and the owning user.
3. Apply the SQL migration as one transaction through the migration runner. It fails closed on unexpected RLS, object namespace, listing use, inherited proof permissions, or altered non-proof grants. Confirm history records exactly this migration once.
4. Immediately call Storage API `updateBucket('rental-docs', { public: false })`. SQL does not change bucket public state.
5. Purge the rental-docs CDN cache with the supported Storage CDN API. Wait for propagation, then test warmed and fresh synthetic public URLs. Browser caches/downloaded copies are separate.

## Minimal post-release criteria

- Synthetic owner upload and record-ID retrieval succeed; a different owner and anonymous users receive denial. An authorized admin retrieves the synthetic proof.
- The previously warmed and a fresh public URL are denied after cache propagation; unrelated public assets remain available.
- Direct proof-column reads and anon/authenticated booking-RPC execution are denied. The service-role matcher path and existing admin availability routes remain authorized.
- Owner/public Ready Stay listing queries and core pages succeed. Object/reference counts and unrelated bucket configuration are unchanged.

## Recovery

- Application: if the new build fails before migration, retain the previous serving revision. After migration/private cutover, never roll back to code requiring public proof URLs; use a compatible private-document revision or forward-fix.
- Database: migration is transactional. On failure, it rolls back. After commit, recover by forward-fix; do not restore anonymous proof access or booking RPC execution. A full database restore requires separate approval.
- Storage: keep rental-docs private. Restore only captured file-size/MIME restrictions through Storage API; never set public=true. Retry cache purge and verify synthetic URLs. No document bytes are moved or deleted by this release.

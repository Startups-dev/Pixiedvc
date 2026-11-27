# Ready Stay proof query audit — 2026-11-23

Scope: all non-test TypeScript/TSX source under `src`, plus repository SQL/routine and script searches. The AST inventory resolves literal, constant and conditional projection strings; unresolved expressions fail the audit. This is an inventory, not a proof of arbitrary dynamic code safety.

69 query chains; 52 include explicit SELECT/RETURNING projections; 17 mutations request no returned rows. No wildcard or unresolved projection. One conditional showcase projection has two alternatives. Only three server/service queries select proof path/name: admin page, approval validation, authenticated document resolver. The approval response returns only `{ok,id}`. Admin rendering remains authorized; owner rental API responses are constrained by current user and rental ownership.

170 real local REST checks passed: all 53 projection alternatives on a retained synthetic visible test listing (service for every projection; anonymous and authenticated owner for the 50 non-private alternatives), plus 17 negative/metadata checks (including alias, wildcard, embedding, filter and ordering paths). These exercise projections and relationships, not approval, reservation, email, payment or delete actions. The synthetic listing is restored to nonpublic draft afterward.

| Source | Chains | With SELECT | Private proof projection |
| --- | ---: | ---: | ---: |
| `src/app/admin/ready-stays/history/page.tsx` | 1 | 1 | 0 |
| `src/app/admin/ready-stays/page.tsx` | 1 | 1 | 1 |
| `src/app/admin/testing/page.tsx` | 1 | 1 | 0 |
| `src/app/api/admin/ready-stays/[id]/approve/route.ts` | 2 | 1 | 1 |
| `src/app/api/admin/ready-stays/[id]/reject/route.ts` | 2 | 1 | 0 |
| `src/app/api/admin/ready-stays/route.ts` | 8 | 5 | 0 |
| `src/app/api/admin/reservations/alerts/route.ts` | 1 | 1 | 0 |
| `src/app/api/admin/testing/ready-stays/route.ts` | 5 | 4 | 0 |
| `src/app/api/owner/ready-stays/route.ts` | 4 | 3 | 0 |
| `src/app/api/ready-stays/guest-info/route.ts` | 2 | 1 | 0 |
| `src/app/api/stripe/webhook/route.ts` | 7 | 4 | 0 |
| `src/app/contracts/[token]/actions.ts` | 3 | 3 | 0 |
| `src/app/last-minute-deals/page.tsx` | 1 | 1 | 0 |
| `src/app/my-trip/[tripId]/page.tsx` | 1 | 1 | 0 |
| `src/app/owner/dashboard/page.tsx` | 1 | 1 | 0 |
| `src/app/owner/ready-stays/[id]/booking-package/page.tsx` | 1 | 1 | 0 |
| `src/app/owner/ready-stays/[id]/page.tsx` | 1 | 1 | 0 |
| `src/app/owner/ready-stays/actions.ts` | 2 | 1 | 0 |
| `src/app/owner/ready-stays/new/page.tsx` | 1 | 1 | 0 |
| `src/app/owner/ready-stays/page.tsx` | 1 | 1 | 0 |
| `src/app/ready-stays/[id]/agreement/page.tsx` | 1 | 1 | 0 |
| `src/app/ready-stays/[id]/book/package/actions.ts` | 3 | 2 | 0 |
| `src/app/ready-stays/[id]/book/package/details/page.tsx` | 1 | 1 | 0 |
| `src/app/ready-stays/[id]/book/package/page.tsx` | 1 | 1 | 0 |
| `src/app/ready-stays/[id]/book/page.tsx` | 7 | 3 | 0 |
| `src/app/ready-stays/[id]/page.tsx` | 1 | 1 | 0 |
| `src/app/ready-stays/page.tsx` | 1 | 1 | 0 |
| `src/lib/admin/retry-outbound-email.ts` | 2 | 2 | 0 |
| `src/lib/owner/lifecycle-admin.ts` | 1 | 1 | 0 |
| `src/lib/pixie/ready-stays/visibility-adapter.ts` | 1 | 1 | 0 |
| `src/lib/ready-stays/flow.ts` | 1 | 1 | 0 |
| `src/lib/ready-stays/owner-payout.ts` | 1 | 1 | 0 |
| `src/lib/ready-stays/showcase-live.ts` | 1 | 1 | 0 |
| `src/lib/rental-document-access.ts` | 1 | 1 | 1 |

Additional paths reviewed:

- Public Ready Stay pages/showcase/Pixie adapters, owner list/detail/inventory APIs, guest booking/package screens and actions: explicit projections contain no proof paths/names. Per-role real REST projection checks succeeded after aligning the older local test schema with existing application dependencies. No production schema change is proposed for that alignment.
- Admin GET API does not select proof fields. Admin page uses authenticated app links; it does not construct a public Storage link or use a proof as an image. Admin approval uses the path only as a prerequisite and never includes the row in its response.
- Owner rental detail API explicitly filters `owner_user_id = current user`; nested rental-document paths are own-record data, protected by rental/document RLS. Owner server loader has a rental wildcard, not a Ready Stay wildcard. Its nested document metadata is restricted to the authorized rental.
- Guest trip relation loader selects document ID/type/date/meta for its authorized trip. Its explicit view model exposes the original filename/status, with no storage path or download URL. This associated-guest filename display is existing behavior; anonymous and cross-owner proof metadata access remains denied.
- Submission worker RPCs read durable event snapshots with owner/resort/dates/points; retry-outbound-email projections contain no proof path/name. They use server credentials. No worker or email delivery was invoked.
- Repository SQL contains no view returning Ready Stay proof fields or composite Ready Stay rows. Local catalog review found no dependent public views and no client-callable routine returning proof paths/names or Ready Stay/document composites. Trigger routines cannot be called as row-returning RPCs; activity routines return booleans and the existing reset routine returns counts, not document metadata. None were invoked by this audit.
- Production live views, security-definer/dynamic RPCs, computed relationships, extra API schemas, policy helpers, GraphQL configuration and grants remain unverified pending `ready-stay-proof-production-readonly.sql`. Review their definitions recursively; do not infer safety from column grants alone. Any client-readable definer view/composite/JSON routine can bypass underlying column ACLs and must be fixed or restricted before release.
- External clients and future newly added columns require review: column-level SELECT intentionally makes direct anon/authenticated `SELECT *` fail. No blanket grant for future columns is introduced.

Reproduce the inventory: `node scripts/audit-ready-stay-queries.mjs <private-output.json>`. Reproduce the local REST checks with fresh local sessions: `node scripts/test-ready-stay-proof-projections.mjs <private-synthetic-state.json> <private-output.json>`.

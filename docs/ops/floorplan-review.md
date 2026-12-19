# ResponseOS Floorplan review register

Reviewed 2026-12-19 against `b374725` with Floorplan 0.11.0. These 20 findings concern the scanner's claim that anonymous callers can change data. The classification assumes an auth-required deployment. It does not certify any hosted environment. Keep the generated map local.

## Reviewed routes

Each entry below is relative to `/api/`. The first five groups share [operator checks](../../lib/prospectBootstrap/service.ts) that read the session and require `aj_admin` or `operator`. The [proxy](../../proxy.ts) also checks access to nonpublic paths.

| Route or grouped suffixes | Count | Decision and evidence |
| --- | ---: | --- |
| `admin/bootstrap-promotions/import`, `admin/bootstrap-promotions/[correlationId]/acknowledge` | 2 | False positive. Both promotion handlers call services guarded by `requireOperator`. |
| `admin/prospect-bootstrap-facts/[id]` | 1 | False positive. Fact review requires an operator. |
| `admin/prospect-bootstraps` | 1 | False positive. Creation requires an operator. |
| `admin/prospect-bootstraps/[id]/{activate,approve,assign-number,complete,facts,ingest,promotion}` | 7 | False positive. Each service checks the operator before processing. |
| `admin/telephony-number-assignments/[id]/approve-reuse`, `admin/telephony-numbers` | 2 | False positive. Number reuse and registration require an operator. |
| `admin/crm-sync-operations/[id]/retry` | 1 | False positive. [Retry preparation](../../lib/crm/syncFinalizedCall.ts) checks role, server-selected account, operation ID and retryable status. |
| `admin/prospect-intakes/[id]` | 1 | False positive. [Intake transitions](../../lib/data/prospectIntakes.ts) require an admin or operator. |
| `appointments/sync/calcom`, `appointments/sync/google` | 2 | False positive. Both return mock responses without changing a calendar. |
| `leads/[id]/qualify`, `notifications/send` | 2 | False positive. The first calculates a score. The second simulates a queued response. Neither persists or sends anything. |
| `audit-requests` | 1 | Intentional conditional public intake. Hosted release remains on hold pending ADR-0047 evidence. |

Reopen the applicable row whenever auth, account selection, side effects, or route visibility changes. Reconcile new findings by method and path after refreshing Floorplan. Record the reviewed revision, decision and evidence. Do not suppress future warnings by count or folder.

## Release checks

Set `RESPONSEOS_REQUIRE_AUTH=true` for hosted deployments. Vercel production and preview builds reject missing or unrecognized values. Runtime checks also require authentication on recognized hosted Vercel environments. Local mock boot remains available. When building outside Vercel, verify the auth setting explicitly and check that the deployed protected surfaces reject anonymous access.

Keep `RESPONSEOS_PUBLIC_AUDIT_INTAKE_ENABLED` off. Keep deployment-specific firewall evidence in the private release record. Before lifting the temporary build and runtime hold, record the target environment, active rule ID and revision, method, exact `/api/audit-requests` path, threshold, window and grouping. Attach dated, redacted evidence of an HTTP 429 attributable to that rule, normal behavior below the limit and unaffected unrelated paths. Use existing logs or an approved isolated staging check. Do not include form contents, credentials or caller identifiers. Review the evidence before changing the hold and its tests. Enabling intake remains a separate release decision.

## Regression discovery

Start with Gortex `change.tests` for changed symbols. Supplement it with Vitest for the corresponding source files, especially where imports are dynamic.

```sh
npm run test:related -- app/api/webhooks/telnyx/calls/route.ts lib/crm/syncFinalizedCall.ts lib/professional/receptionist.ts
```

Check that `telnyx-prospect-call-routing.test.ts` and `crm-retry.test.ts` run. The baseline graph missed the dynamic Telnyx imports. If either tool returns no matches, inspect direct tests and run the full suite. Related tests use the unit configuration. Run `npm run test:integration` separately against a disposable local PostgreSQL 16 database ending in `_test`. The integration setup truncates tables.

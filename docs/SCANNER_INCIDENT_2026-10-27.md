# Scanner failures investigated on 2026-10-27

## Evidence

- Discovery failed on October 20 in runs [39473363862](https://github.com/DanielSan-hub/cineradar/actions/runs/39473363862) and [39502068501](https://github.com/DanielSan-hub/cineradar/actions/runs/39502068501): PostgREST rejected `4.5` with `22P02` (invalid integer input). `max_runtime_minutes` is an integer column, while normalization accepts grounded fractional runtimes. One value rejected the complete bulk upsert.
- Monitor failed on October 12 ([38204917213](https://github.com/DanielSan-hub/cineradar/actions/runs/38204917213)) and October 14 ([38600434510](https://github.com/DanielSan-hub/cineradar/actions/runs/38600434510)) with `fetch failed`. The logs do not identify the exact request. Code inspection found unprotected database writes in the robots-blocked branch, response-body reads outside the database retry loop, and a schema probe bypassing those retries.
- The latest 45 workflow runs inspected were successful. The October 27 real monitor run checked 440 sources and 662 child pages. External HTTP failures and provider quota refusals still appear in logs; these are distinct from a fatal scanner failure.
- The malformed source URL and missing `fflate` failures from early October already have fixes in commits `8649a14` and `47fbe18`; they were not reintroduced.

## Changes

- The shared ingestion adapter emits only SQL-compatible integer runtimes. A fractional or otherwise incompatible value becomes unknown in the typed column, with the exact original retained in `raw_payload.storage_compatibility.max_runtime_minutes`. It is never rounded into a different eligibility rule. Existing raw evidence is retained. Supporting fractional values directly in the typed column would require a separate numeric-column migration; this fix does not change the database schema.
- Supabase retries cover headers, response-body failures and truncated JSON, with at most four attempts and 1/2/4-second backoff. Transient HTTP 500 joins the existing 429/502/503/504 retry set. Permanent validation errors are not retried.
- The database timeout stays active until the response body has been read. Schema detection uses the same retry path.
- All per-source monitor work, including robots-related bookkeeping, is inside the source error boundary. A failed source does not abort the other workers; run-level database failures still fail the run.
- Twelve regression tests simulate these failures without live services. A small GitHub workflow runs them on relevant changes using native Node APIs, without dependencies, secrets or paid operations.

## Validation

Run `pnpm verify` for lint, typecheck, the complete test suite and production build. The focused suite is `node --test tests/scanner-resilience.test.mjs`.

Local verification passed: lint, typecheck, all 190 tests and production build. No database migration or provider quota increase is required.

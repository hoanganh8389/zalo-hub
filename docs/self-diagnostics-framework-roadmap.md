# Zalo Hub Self-Diagnostics Framework — Proposal & Roadmap

> **Status:** PROPOSED · documentation-first · implementation not authorized by this document alone  
> **Owner:** Zalo Hub maintainers  
> **Scope:** `bizcity-twin-ai/zalo-hub/` (own git repo, top-level; the old `core/channel-gateway/_library/zalo-hub/` path no longer exists) <!-- [2026-10-11 04:27 PM Johnny Chu - Chu Hoàng Anh] stale path fixed -->  
> **Design mockup:** [Self-Diagnostics Console mockup](mockups/self-diagnostics-console.html) — example-only data, desktop/mobile, loading/empty/error/no-permission states. Product-owner approval is a prerequisite before implementing any browser UI.

## 1. Purpose

Evolve Zalo Hub's existing health endpoints, DB audit, tests, contract fixtures, and VPS runbook into a **contract-governed diagnostics and repair framework**. The framework should let operators answer, with evidence:

1. What was checked, against which version/profile and runtime?
2. Which checks passed, failed, or were skipped, and why?
3. What test reports were produced by CI/dev versus production smoke checks?
4. Is there a safe, explicitly authorized remediation, and did post-checks prove its result?

This is a design and phased delivery plan, not permission to run production writes, migrations, deployments, Zalo sends, Docker cleanup, or provider calls. Diagnostics are evidence collectors, **not an autonomous production administrator**.

### Intended development direction

`contracts → deterministic checks → structured report → operator review → allowlisted remediation → post-check → retained evidence`

The long-term framework may grow self-fix capability, but only for reversible, narrowly scoped actions. Destructive, security-sensitive, externally visible, or tenant-affecting repair remains a human-controlled operation.

## 2. Existing capabilities and gaps

### Existing pieces to build on

- `GET /wp/health`: runtime version, cell id, database driver/ping, account counts, outbox counts.
- `GET /wp/diagnostics?accountId=...`: tenant-scoped process/service/account status, outbox summary, recent audit rows.
- `GET /wp/metrics`: Prometheus metrics.
- `scripts/audit-cell-db.ts` + `src/db/cell-audit.ts`: read-only migration/table/tenant-integrity/SQLite-vs-MySQL audit with machine-readable JSON output.
- `contracts/fixtures/`, `src/contracts/`, `contracts:check`: existing fixture-backed contracts/checksum workflows.
- `pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm build:web`: local/CI test and build gates.
- VPS incident evidence: verified MySQL migration 008/009 behavior, Docker image artifact validation, overlay2 recovery, and `node --env-file=/config/.env` needed for one-off commands under the current VPS Compose setup.
- `scripts/deploy-sync-manifest.ts` (`pnpm deploy:manifest:write`/`:check`, 2026-10-02): byte+sha256 manifest over the full `src/**`/`web/src/**`/`contracts/**`/`scripts/**` tree, replacing hand-picked `wc -c` spot checks before a VPS build; `docs/tools/platform-media-selfcheck.js` is the browser-side read-only check for the C85-8 `PlatformMediaView` contract on the dashboard's own cookie session.

### Gaps this proposal addresses

- No common diagnostics result schema covering checks, categories, prerequisites, evidence references, remediation candidates, and test provenance.
- Existing endpoint output and audit output are separate formats; a single diagnostics run is not portable or consistently machine-ingestible.
- No explicit distinction between static/CI tests, local MySQL integration tests, production read-only probes, and user-visible live smoke tests.
- No registry/versioning process for checks, rule contracts, severity, and compatibility.
- No bounded repair catalog, dry-run protocol, approval policy, idempotency/replay protection, or mandatory post-repair checks.
- No durable, privacy-reviewed report retention/rotation contract; evidence could be mixed with raw operational logs.
- Existing `/wp/diagnostics` is tenant-scoped and must not be silently repurposed into a cross-tenant or admin repair endpoint.

## 3. Design principles / proposed rules

These are **proposed** rules for review. They are not yet enforced in code.

### R-ZHD-1 — Diagnostic is read-only by default

A check MUST NOT write SQL, run a schema migration, change configuration, create/delete records, restart a service, send a Zalo message, call an LLM/provider, or alter Docker state. Read-only means read-only at every layer, including helper functions and cleanup paths.

- Default `mode=read_only` is mandatory.
- Smoke tests which call external systems require an explicit profile and must declare side effects; production-safe profile defaults to no external calls.
- A failed read-only check must not automatically escalate into a repair.

### R-ZHD-2 — Findings are structured and discriminating

Every check returns one of `PASS`, `FAIL`, `SKIP`; exceptions become `FAIL` with a sanitized reason bucket unless the exception proves a prerequisite is unavailable, in which case `SKIP` is allowed with an explicit prerequisite reason. Silence, timeout without result, or missing report is never `PASS`.

A check must distinguish fixed from unfixed behavior. Prefer runtime contract/data checks over source-marker greps. Source inspection can be one evidence layer, not the only acceptance proof.

### R-ZHD-3 — One versioned contract for a run

Each report has a schema version and includes run id, start/end time, app/build version, diagnostics catalog version/checksum, profile, overall result, counts, and per-check results. Schema changes use an explicit migration/compatibility policy and fixtures.

### R-ZHD-4 — Checks declare scope, cost, permissions and prerequisites

Every check declares:

- stable `check_id` and `contract_version`;
- category (`runtime`, `database`, `migration`, `contract`, `security`, `queue`, `provider`, `deployment`, `test-report`);
- severity (`info`, `warning`, `critical`);
- execution scope (`process`, `cell`, `tenant`, `account`, `build-artifact`);
- required permission and required secrets by reference only (never values);
- timeout, network policy, expected resource cost, and whether it is production-safe;
- prerequisite checks and evidence type.

A tenant/account check must prove scope before querying tenant data. Cross-tenant inspection requires a separate privileged contract and must not be reachable through the tenant endpoint.

### R-ZHD-5 — Self-fix is a separate, allowlisted capability

Diagnostics may suggest a `remediation_id`; they do not call repair inline. Repairs must be separately registered with:

- exact precondition and target scope;
- risk tier and permission;
- dry-run output;
- idempotency key / deduplication window;
- explicit operator approval for any mutation;
- bounded retries/timeouts;
- rollback or compensating action where possible;
- before/after evidence and mandatory post-checks.

**Never automatic in the initial framework:** DDL/migrations, data deletion/export, credential/key/certificate changes, Docker/container/volume operations, host reboot, permission/grant changes, external messages, LLM/provider calls, or tenant/account state transitions. Those remain runbook/operator actions.

### R-ZHD-6 — Test output is provenance-tagged, not conflated

A report must identify whether evidence came from:

- `unit` / `contract-fixture` / `typecheck` / `build` in CI or dev;
- `integration` against disposable SQLite/MySQL;
- `production-read-only` probe;
- `production-smoke` with explicit operator action;
- `manual` observation.

A passing unit test does not imply MySQL production migration passed. Image build success does not imply that the new container is running. Health `200` does not imply that every migration or external integration works.

### R-ZHD-7 — Privacy and secret minimization

Reports may include counts, status, timings, version identifiers, table/check names, reason buckets, and bounded/redacted errors. They must not contain credentials, tokens, nonce values, connection URLs with credentials, SQL bodies, prompt/chat content, phone numbers, provider user ids, raw response bodies, filesystem secrets, or stack traces.

Account/tenant identifiers are omitted or irreversibly redacted in broadly visible reports. Restricted local evidence may contain scoped identifiers only when justified and access-controlled. Report export must not silently collect user content.

### R-ZHD-8 — Reports are durable, bounded and exportable

Define an append-only run ledger or file-backed evidence artifact only after a data-storage decision review. Reports have retention, size caps, rotation, integrity/checksum, and explicit export/delete behavior. Do not create a database table just to store transient metrics; do not store report artifacts in a web-served directory. Prefer a repository-owned CLI JSON artifact outside docroot for operator captures until the storage contract is approved.

### R-ZHD-9 — CLI and runtime isolation

Unit/contract suites must run outside the production message-serving process. Diagnostics CLI must not bootstrap Zalo listeners, schedulers, outbox workers, or production async jobs. The production API runs only explicitly registered, bounded read-only probes. Tests use disposable database fixtures and injected network clients.

### R-ZHD-10 — Human-readable action follows the framework error contract

Every remediation proposal or failed check shown to an operator includes stable `code`, concise `message`, action-oriented `hint`, and a valid `help_code` (or an explicitly approved diagnostics-specific equivalent), plus evidence provenance. No silent catch. Technical detail stays in a redacted, access-controlled diagnostic detail, not the public message.

## 4. Proposed contracts

### 4.1 Diagnostics Catalog Contract v1 (proposal)

A registry entry is declarative and immutable per catalog version:

| Field | Meaning |
|---|---|
| `check_id` | Stable lowercase id, e.g. `db.connection`, `db.migrations`, `contract.wp.health` |
| `version` | Check implementation/semantics version |
| `category` / `severity` | Classification and operator priority |
| `scope` | `process`, `cell`, `tenant`, `account`, or `artifact` |
| `mode` | `read_only` initially; future `smoke_external` requires explicit approval |
| `timeout_ms` | Hard ceiling; no unbounded check |
| `prerequisites` | Other check ids/capabilities needed |
| `permission` | Role/capability required |
| `evidence_schema` | Allowed, redacted evidence keys and value types |
| `remediation_ids` | Optional hints only; never execute from check result |
| `since` / `deprecated_since` | Catalog lifecycle |

### 4.2 Diagnostic Run Report Contract v1 (proposal)

```json
{
  "contract": "zalo-hub-diagnostics/1.0",
  "run_id": "diag_<random-id>",
  "catalog_version": "1.0",
  "catalog_checksum": "sha256:<digest>",
  "started_at": "<ISO-8601>",
  "finished_at": "<ISO-8601>",
  "source": { "kind": "production-read-only", "app_version": "<version>", "build_id": "<non-secret-id>" },
  "profile": "core-read-only",
  "scope": { "cell": "redacted", "tenant": null, "account": null },
  "summary": { "status": "PASS", "pass": 0, "fail": 0, "skip": 0 },
  "checks": [
    {
      "check_id": "db.connection",
      "check_version": "1",
      "status": "PASS",
      "duration_ms": 8,
      "reason_code": null,
      "message": "Database ping succeeded.",
      "evidence": { "driver": "mysql", "ping": true },
      "remediation_ids": []
    }
  ]
}
```

Constraints: IDs generated with cryptographically secure randomness; report capped by max check count/bytes; evidence validated against schema; no raw exceptions serialized; report write/export is separate from checks. Overall status: `FAIL` if any critical/hard-gate failure; otherwise `FAIL` if any required check fails; `SKIP` for required unavailable prerequisites is never promoted to PASS; optional skips do not hide hard failures.

### 4.3 Test Result Envelope v1 (proposal)

CI/local runners produce a distinct envelope, linked optionally by `run_id`/commit/build id:

- runner (`pnpm test`, `pnpm typecheck`, MySQL integration, contract fixture);
- command profile, exit status, start/end, commit/build id;
- totals pass/fail/skip and redacted failure summaries;
- artifact references/checksums (JUnit/JSON/report paths), never credential-bearing environment dumps.

Runtime may ingest a report but must not claim to have run the test suite itself.

### 4.4 Remediation Proposal/Execution Contracts v1 (proposal only)

A `remediation_proposal` contains the finding, action id, exact scope, read-only dry-run plan, risk class, required operator role, expiry, and unique approval nonce stored hashed. `remediation_execution` requires explicit approval, request idempotency, audit event, one bounded operation, result, and post-check IDs. Initially, implement **proposal display only**; no repair endpoint or executor.

## 5. Reference architecture

```text
src/diagnostics/
  catalog.ts                 # stable checks metadata + catalog version
  types.ts                   # report/check/result schema (Zod)
  runner.ts                  # bounded sequential runner, timeout, isolation
  profiles.ts                # core-read-only, cell-read-only, integration
  checks/                    # pure/read-only check implementations
  report/                    # redaction, serialization, size/retention policy
  remediation/                # proposals only in first release; no executor
scripts/
  diagnostics.ts             # CLI JSON/text runner; does not boot production app
contracts/diagnostics/
  catalog-v1.schema.json
  report-v1.schema.json
  fixtures/*.json
```

Paths are proposed only. Before implementation, reconcile with current folders, module boundaries, dependency direction, existing test harness, and data-storage contract; avoid creating parallel `health`/`audit` APIs unnecessarily.

Execution separation:

- **Build/CI:** unit, contract, static, typecheck/build and disposable integration tests.
- **Operator CLI:** connect to explicitly selected runtime using existing config loading; read-only profile by default; emits redacted text + JSON to caller-selected path outside web root.
- **Runtime `/wp/*`:** small bounded checks needed by Hub for one already-authorized cell/tenant; no test suite execution.
- **Dashboard:** operator view of stored/ingested reports and suggested actions only. UI implementation starts only after the linked HTML mockup is approved.

## 6. Initial check catalogue (proposal)

| ID | Initial assertion | Scope | Safe profile | Expected evidence |
|---|---|---|---|---|
| `runtime.version` | App/build and diagnostics contract are compatible | cell | yes | version, build id, contract version |
| `db.connection` | Configured DB ping works; actual selected driver | cell | yes | driver, boolean ping, latency bucket |
| `db.migrations` | Required migrations are present once; no unknown mandatory gap | cell | yes | names/status only |
| `db.required_tables` | `DATA_TABLES` and critical views/columns required by version exist | cell | yes | missing names, no SQL |
| `db.tenant_integrity` | Existing `auditTenantIntegrity` reports no mismatches/orphans | cell | yes | table id + counts |
| `db.sqlite_guard` | SQLite residual/mark state obeys chosen MySQL migration policy | cell | yes | counts, guard status |
| `contract.health` | Health envelope validates against committed fixture/schema | cell | yes | field/path failures, bounded |
| `contract.wp_surface` | Required routes are registered and auth boundaries reject missing credentials | cell | yes, local harness only | route ids/status, never credentials |
| `outbox.backlog` | Pending/dead queue values remain within configured threshold | cell/tenant | yes | counts + thresholds |
| `artifact.migration_008` | Build artifact has two independently split statements, verified by contract test and optional artifact check | build artifact | CI; image inspection operator-side | artifact digest + check status |
| `hub.reachability` | Optional Hub endpoint connectivity | cell | no in default profile | SKIP unless explicit network profile and approved allowlist |
| `zalo.session` | Listener/account session state | account | status-only | no QR, cookie, phone, or outbound send |

Thresholds, migration compatibility rules, route inventory, and required-vs-optional classification must be frozen by owners before converting this proposal to executable contracts.

## 7. Self-fix safety ladder

| Tier | Capability | Initial policy |
|---|---|---|
| F0 | Explain finding and link help | Allowed |
| F1 | Produce dry-run proposal with exact scope and expected diff | Allowed, no writes |
| F2 | Reversible low-risk repair with operator approval, idempotency, audit, post-check | Future proposal; requires security review and contract tests |
| F3 | Destructive/security-sensitive/external action (DDL, credentials, outbound message, Docker, reboot, deletion) | Never autonomous; operator runbook only |

Promote a repair only after: threat model; impact scope; failure/rollback case; replay/concurrency test; authorization test; audit artifact; postcondition test; incident runbook; owner approval. If a repair cannot prove its target and postcondition, it must stop without writing.

## 8. Delivery roadmap

### Phase D0 — Contract & threat-model freeze (documentation only)
- [ ] Product/ops/security owners approve mockup or explicitly defer UI.
- [ ] Approve rules R-ZHD-1..10 or edit/reject them.
- [ ] Decide production/local test profiles; classify every proposed initial check required vs optional.
- [ ] Decide report storage, retention, export permissions, redaction tests, and catalog version policy.
- [ ] Confirm no autonomous repairs in v1; define F0/F1-only scope.
- **Gate:** approved contract ADR/design record, owner list, open risks.

### Phase D1 — Schema, fixtures and pure runner (no runtime endpoint/UI)
- [ ] Add Zod runtime schemas/types for catalog, check result, report and test envelope.
- [ ] Add JSON schema/fixtures; validate stable ids, statuses, counts, size ceilings, redaction.
- [ ] Build a bounded sequential runner with injected clock/dependencies, timeout and cancellation.
- [ ] Add fixture tests for pass/fail/skip, timeout, thrown exception sanitization, prerequisite propagation and zero-side-effect guarantee.
- **Gate:** `pnpm test`, `pnpm typecheck`, `pnpm contracts:check`; no DB or network in pure runner tests.

### Phase D2 — Read-only CLI and reusable checks
- [ ] Add checks around current health payload, `auditCell`, migration/data table inventory and outbox counts; reuse canonical owners instead of duplicate SQL.
- [ ] Add explicit target/config selection; do not infer DB target from production fallback.
- [ ] Load `ENV_FILE`/Node env-file consistently; never echo env values.
- [ ] CLI defaults to core read-only; external-provider profile is separate opt-in and skipped without prerequisites.
- [ ] Output concise text + JSON; save artifact outside web root, permissions restrictive; add golden output tests.
- **Gate:** disposable SQLite + MySQL integration where available; missing MySQL prerequisite is `SKIP`, not `PASS`.

### Phase D3 — Small runtime surface (after security review)
- [ ] Define whether existing `/wp/health` or `/wp/diagnostics` can carry report references; do not add unbounded report data to health response.
- [ ] Add only explicitly approved bounded checks and permission routes, with same error contract and cross-tenant isolation tests.
- [ ] Rate limit, response-size cap, timeout, audit caller type; no test suites, provider calls or repair execution in request process.
- [ ] Add endpoint contract fixtures and mock-Hub tests.
- **Gate:** route/auth/tenant-boundary tests + read-only DB/network test proving zero writes.

### Phase D4 — Report retention and operator handoff
- [ ] Storage decision (file vs SQL) with volume, sensitivity, retention, backup, shard and deletion analysis.
- [ ] Add report export/import and compatibility tests, redaction scanner, size/retention/rotation enforcement.
- [ ] Produce a stable evidence handoff line and acceptance matrix mapping task → report/check → latest status → evidence date → next action.
- **Gate:** restore/export drill, secret/PII fixtures, bounded disk/DB usage.

### Phase D5 — Dashboard (only after mockup approval)
- [ ] Diagnostic overview with PASS/FAIL/SKIP and report provenance.
- [ ] Run read-only / safe test profile with loading, empty, error, and no-permission states from mockup.
- [ ] Detail view shows evidence allowlist and `code/message/hint/help_code`; never raw body/SQL/stack.
- [ ] UI reads URL for stable navigation/filter state; keyboard/accessibility/mobile QA.
- [ ] Add committed repo-owned browser self-check that tests real endpoint/runtime behavior and prints structured `console.table()`.
- **Gate:** approved mockup checklist, browser runtime evidence with observed persona, role, exact URL, PASS/FAIL/SKIP and handoff line.

### Phase D6 — Remediation proposals (F0/F1 only)
- [ ] Map selected findings to docs/runbook steps, not executable mutations.
- [ ] Dry-run proposal shows scope, risk, precondition, expected effect, expiry, and operator action.
- [ ] Test that proposal creation does not write target business data or trigger side effects.
- **Gate:** security approval and audit review; no automated repair executor.

### Phase D7 — Future controlled repair (separate proposal)
- [ ] Only after evidence from D0–D6: choose one reversible, low-risk action.
- [ ] Design approval, idempotency, replay/concurrency, rollback/compensation, authorization, audit, post-check and kill switch.
- [ ] Keep DDL, credentials, messages, tenant deletion, Docker/host actions out of autonomous execution.
- **Gate:** separate ADR/security signoff and canary/test environment evidence.

## 9. UI-first implementation checklists

The HTML mockup is the design source. Do not implement a browser surface before product-owner approval. All UI work is read-only operations tooling, classified as **Layer 3 — cell/IT operations**; it does not create another configuration owner or write path.

### Checklist A — implement the HTML UI

- [ ] Diagnostics overview screen — Layer 3; responsive desktop/mobile layout, cell identity, latest run summary, timestamp, run id, provenance.
- [ ] Check-results table — Layer 3; every row displays `PASS`/`FAIL`/`SKIP` text and icon, stable check id, short pass condition, and bounded redacted evidence.
- [ ] Run controls — Layer 3; read-only diagnostics and safe-smoke controls show busy/disabled state, require declared profile, and never trigger a mutation.
- [ ] Report provenance — Layer 3; distinguish CI/unit, integration, production read-only, production smoke, and manual evidence.
- [ ] Remediation panel — Layer 3; initial state is proposal/help only, with no repair execution control; future approval flow requires a separate approved design.
- [ ] Loading state — Layer 3; do not present cached results as the new run result.
- [ ] Empty state — Layer 3; explain how to create the first read-only report.
- [ ] Error state — Layer 3; show structured error fields and help action without stack, SQL, secrets, or raw response.
- [ ] No-permission state — Layer 3; make current read-only permission explicit and provide an operator next step.
- [ ] Keyboard/mobile/accessibility — Layer 3; keyboard focus, semantic status labels, no horizontal viewport overflow, accessible status not conveyed by color alone.

### Checklist B — implement the code solution

- [ ] Freeze versioned catalog/report/test-result schemas, ids, statuses, severity, scope and compatibility policy.
- [ ] Implement pure bounded runner and checks with dependency injection; prohibit DB/network writes in read-only mode.
- [ ] Reuse canonical `/wp/health`, `/wp/diagnostics`, `auditCell`, `DATA_TABLES`, and integrity checks; avoid duplicate SQL/parallel owners.
- [ ] Isolate CLI and test process from production listener, scheduler, outbox, migrations and Zalo actions.
- [ ] Add contract fixtures and tests for prerequisites, timeout, thrown-error sanitization, report size, status aggregation, scope/auth and zero-side-effect guarantees.
- [ ] Add MySQL integration profile with explicit test database; no production fallback; absent prerequisite is `SKIP`.
- [ ] Decide report persistence/retention/export/access before adding tables or durable files.
- [ ] Add redaction and privacy gates for credentials, SQL, prompts/messages, PII, raw response and stack traces.
- [ ] Add operator-only F0/F1 remediation proposals; no autonomous repair executor in v1.
- [ ] Add browser self-check only after UI approval; test exact URL, permission, runtime payload, controls, responsive layout and loading/empty/error/no-permission states.

## 10. Validation and acceptance matrix

| Slice | Artifact | Automated evidence | Runtime evidence | Latest | Next action |
|---|---|---|---|---|---|
| D0 design | This proposal + [mockup](mockups/self-diagnostics-console.html) | Link/scope review | Product-owner review pending | PENDING | Approve or revise design |
| D1 contract runner | Not implemented | Not run | N/A | PENDING | Freeze v1 schema first |
| D2 CLI checks | Existing audit only | Existing tests; no unified report | VPS audit demonstrated manually for 008/009 | PARTIAL | Spec report format and MySQL behavior |
| D3 runtime API | Existing health/diagnostics | Existing route tests | `/wp/health` and audit validated in incident | PARTIAL | Security review and map bounded checks |
| D4 report store | Not implemented | Not run | N/A | PENDING | Storage/privacy decision |
| D5 dashboard | Mockup only | Not run | Not run | PENDING | Product approval first |
| D6/D7 repair | Not implemented | Not run | Not run | BLOCKED by design | F0/F1 only until separate approval |

**Acceptance:** no slice becomes `[x]` until its matching artifact, automated checks, and required runtime evidence exist. An unavailable optional prerequisite remains `SKIP`; `FAIL` remains open until the discriminating check passes. Record exact dates/results only after execution.

## 11. Security and failure cases to test before release

- Diagnostic service account lacks tenant scope; spoofed/foreign account id; cross-tenant query attempt.
- Missing DB config, DB unreachable, TLS handshake failure, permission-limited user, partial migration, duplicate migration row.
- Large/slow checks hit per-check and whole-run deadlines; cancellation releases resources.
- Check throws SQL/URL/token/PII in exception; serialized result is still redacted.
- Report is oversized, malformed, stale schema, replayed run id, checksum mismatch, or incompatible catalog version.
- Read-only profile attempts write/DDL/HTTP POST/Zalo send; injected adapters prove these calls are absent.
- Remediation proposal expired, wrong role, wrong scope, duplicate idempotency key, changed precondition, failed post-check.
- App is restarting: command reports prerequisite/unavailable, never treats `docker exec` failure as database schema failure.
- One-off MySQL scripts receive configuration through `--env-file=/config/.env` on the current deployment until the script itself supports `ENV_FILE`; never print env secrets.

## 12. Decisions required before D0 approval

1. Who owns contract approval (cell runtime, ops, security, product)?
2. Is report persistence required on cell, Hub, or only operator artifact? What retention and access scope?
3. Which profile can run in production and may it contact Hub, MariaDB, or providers?
4. Are DB schema/migration findings hard gates or warnings for legacy cells?
5. Should diagnostics catalog/report be versioned under `contracts/diagnostics/` and included in contract checksum, or initially remain CLI-only?
6. Which two checks are the smallest valuable D1/D2 pilot after approval?

## 13. References

- Existing cell routes: `src/wp-surface/routes/health.ts` and tests.
- Existing read-only DB audit: `scripts/audit-cell-db.ts`, `src/db/cell-audit.ts`.
- Existing contract harness: `contracts/fixtures/`, `src/contracts/`, `pnpm contracts:check`.
- Existing tenant-isolation and auth tests: `src/wp-surface/middleware.test.ts`, `src/wp-surface/tenant-fuzz.test.ts`.
- Framework DDV reference: `docs/diagnostics/PHASE-0-RULE-DIAGNOSTIC-DRIVEN-VALIDATION.md` (BizCity parent plugin; use as a reference, not an automatic import into the standalone cell).
- Framework error UX reference: `docs/rules/PHASE-0-RULE-ERROR-UX.md`.
- VPS-specific operational commands and incident history remain in the operator's private deployment runbook; this public proposal does not depend on private deployment identity.

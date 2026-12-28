# OrigenLab — build and deployment status

**Purpose.** The single answer to "what is actually built, applied and
deployed right now." One page, facts only.

**Status: non-canonical.** This is the build-state index defined in
[`README.md`](README.md) → *Non-canonical build-state index*. It is not one of
the seven canonical V2 documents and cannot override them.

**This document reports:** the verified real state of every era, slice, app and
environment. **It owns no rule, decision, target, workflow, architecture or
migration policy.** What the system *should* be is owned by
[`README.md`](README.md) and the six canonical V2 documents it indexes (V2),
and by [`architecture/CURRENT_SYSTEM_TRUTH.md`](architecture/CURRENT_SYSTEM_TRUTH.md)
(V1). Where this file and a canonical document disagree about *what is built*,
the canonical document is carrying a build-state claim it should not carry and
is corrected under its own owner — not overridden here.

**Why it exists separately.** Architecture documents describe intent and drift
out of date the moment something ships — `ARCHITECTURE.md` §1 claimed "No
Supabase project, schema, role, bucket or table exists yet" for two days after
32 tables shipped and went green in CI. Status belongs in one place that is
cheap to correct, and no architecture document should restate it.

**Maintenance rule** (owned by [`README.md`](README.md), *Documentation source
of truth*). Any PR that changes what is built, applied or deployed updates this
file — including the `Last verified` line — **in the same PR**. A PR that only
changes design, rules or targets does not touch it.

Last verified: **2026-11-07** against main `ba228655`.

## 0. Production now

What runs today. §1–§4 below keep the measured history behind it; where an older row there
says "frozen", "not deployed" or "not created", this section is the current state.

| Item | State (2026-11-08) |
|---|---|
| Durable database | Supabase `origenlab-v2` (PostgreSQL 17), **in production**. Applied head `20261101100000` (76 files, §2.7.173), applied by the release automation. The repository head is `20261111100000` (81 files in `supabase/migrations/`, 68 tables): the last five migrations (`crm.consent`, `crm.opportunity.origin` and its event, `crm.note.note_kind`, `platform.operator_profile.home_filter`) are built on branches — **not merged, not applied** (row «Built, not applied») |
| Release | `OL_RELEASE_AUTOMATION_ENABLED=true` since 2026-10-13: a merge to `main`, once CI passes, runs `production-db-migrations` end to end — encrypted backup → migrations → worker → API → dashboard at the merge SHA → postflight. Render auto-deploy stays off |
| API | Render web service `origenlab` (`render.yaml` calls it `origenlab-api`), Python runtime, root `apps/api`, Starter, Oregon |
| Worker | Render Background Worker `origenlab-mail-triage`, starter, root `apps/worker`: a supervisor with triage, capture (every minute: gmail-sync → drive-file → quote-read) and tender children. 279–362 MB since 2026-10-21 (#813) |
| Legacy cron | `origenlab-gmail-sync` **suspended, not deleted**, kept for rollback ([`runbooks/MAIL_WORKER_CUTOVER.md`](runbooks/MAIL_WORKER_CUTOVER.md)) |
| Switches on Render | `ORIGENLAB_V2_COMMANDS_ENABLED`, `ORIGENLAB_V2_CRM_AUTHORING_ENABLED` and `ORIGENLAB_V2_QUOTING_ENABLED` on |
| Switch off until the token is set | `ORIGENLAB_V2_WEB_PUBLISH_ENABLED` (default `false`, built on the branch of the row «Built, not applied», not merged): needs `ORIGENLAB_GITHUB_PUBLISH_TOKEN` on Render ([`OPERATIONS.md`](OPERATIONS.md) §1.2). Without both, `POST /v2/web/publish-model-sheet`, `GET /v2/web/model-sheet/{id}` and `GET /v2/web/publish-status/{id}` exist in the code but are unmounted (404); the dashboard section «Catálogo web» (admin only) has nothing to talk to |
| Dashboard | `dashboard.origenlab.cl` behind the `dashboard-proxy` Worker; `hosted-smoke` checks every proxied GET every 30 minutes |
| Website | `origenlab.cl` on cPanel, deployed by `web-deploy` on merge |
| Data API | **Disabled** on `origenlab-v2` by the owner on 2026-10-22 (Supabase dashboard → Integrations → Data API) — closes `t01`/`d01`. Supabase keeps PostgREST polling with no exposed schema, so the Postgres log may still show `schema "pg_pgrst_no_exposed_schemas" does not exist` every ~32 s: platform noise, no schema reachable |
| Open gate | Legacy JWT keys on `origenlab-v2` not yet disabled; the exposed JWT secret not yet rotated ([`OPERATIONS.md`](OPERATIONS.md) §1.2, §2.5 below) |
| Marketing | Campaigns still go out through the V1 lane (the PC runner). Measured analytics on the Marketing page (§2.7.172); the Cyber and OHAUS sends reach the CRM only after the owner runs `v1_sent_campaign_import.py --apply` once |
| Built, not applied | Branch `feat/dashboard-finanzas` (not merged, nothing applied): migration `20261112100000` adds four tables to the existing `crm` schema — `crm.expense` (#73, manual operating expenses with `source`/`external_ref` hook for future SII purchase-document import), `crm.supplier_order` (#74, capital atado tracking), `crm.monthly_target` (#75, net-sales meta per month; default $6 M), `crm.partner_rule` (#76, partner distribution, append-only, seeded with `actual_50_50`); V2 stays at 7 schemas; RLS, grants, pgTAP in `114_finance_schema.sql` (42 assertions); 82 migrations, head `20261112100000`. API: 4 GET reads (`GET /v2/workspace/finance/{mes,expenses,supplier-orders,settings}`, mes extended with aging `by_age` breakdown and 6-month `monthly_history`) and 4 POST commands (`upsert-expense`, `upsert-supplier-order`, `set-monthly-target`, `set-partner-rule` admin-only). Proxy: 4 GET + 4 POST paths in allowlist. Dashboard: `crmRoute.ts` + `nav.ts` wired for 6 Finanzas tabs (Mes, Por cobrar, Por pagar y pedidos, Gastos, Financiamiento, Socios); 7 files under `apps/dashboard/src/crm/finanzas/`: (1) `FinanzasMesPage` — canvas layout with IVA toggle, 6-month SVG bar chart, aging bar, pipeline tiles, Cobrar antes section, pace display, CSV export; (2) `FinanzasGastosPage` — full CRUD drawer, month selector, category totals, CSV export; (3) `FinanzasPorPagarPage` — full CRUD drawer, Marcar recibido button, capital atado header; (4) `FinanzasFinanciamientoPage` — Factorizable hoy bucket sum, aging breakdown bars, factoring cost simulator, Ley 21.131 + FOGAPE notes; (5) `FinanzasSociosPage` — a repartir equation, current rule applied to this month, 5 alternatives A–D side by side; `financeCalc.ts` pure helpers (IVA, aging, pace, factoring, socios split, bar series); `financeCalc.test.ts` 34 vitest tests. `GoalStrip` reads monthly target from API with $6 M fallback. DatosPage: «Metas y socios» tab (admin) with Meta mensual and Regla de socios forms (`set-monthly-target`, `set-partner-rule`). `DatosTab` extended with `"meta"`. API test suite: 6327 passed |
| Built, not applied | Branch `feat/web-backend-form-consent` (not merged, not deployed, nothing applied to `origenlab-v2`): migration `20261108100000` creates `crm.consent` (#72, Ley 21.719 consent records, append-only; 68 tables, 238 policies, 201 foreign keys); the API, the worker and the proxy changes of §2.7.185 ride on it. Same branch, second slice: migrations `20261109100000` (`crm.opportunity.origin`, the channel a case came from: nullable, nine closed values, partial index; no new table) and `20261109110000` (event `opportunity.origin_set` added to the `crm.domain_event` type check), the mail rules that set it on creation, `POST /v2/commands/set-case-origin` and the dashboard «Origen» label, filter and select of §2.7.186. Third slice: migration `20261110100000` (`crm.note.note_kind` / `call_outcome` / `call_next_step`, typed «Llamada» notes; no new table), the dashboard «Registrar llamada» and the `dashboard-proxy` first-party stats route `origenlab.cl/api/stats/*` of §2.7.187 (the route is not live until the Worker deploys; it writes to Workers Analytics Engine, dataset `origenlab_web_stats`, which needs no owner setup). **Deploy prerequisites:** the page `https://origenlab.cl/contacto/enviado/` must exist on the website before the `dashboard-proxy` Worker deploys (the no-JS form redirects there), and the Astro form's `product` / `consent_version` fields and consent checkbox (`consent-v1-2026-11`) are a separate site plan — until it ships, no consent row is written. **Migration timestamps:** the branch's migrations are dated `20261108100000`–`20261110100000`; if any later-dated migration lands on `main` before this branch merges, restamp them (rename the files after `main`'s head) at merge so the chain stays ordered. Fourth slice, «Publicar web» (§2.7.188): the three `/v2/web/*` routes, the `dashboard-proxy` allowlist entries (publish POST capped at 32 KiB) and the dashboard section «Catálogo web»; unmounted until `ORIGENLAB_V2_WEB_PUBLISH_ENABLED` and the GitHub token are set, and a deploy it triggers still waits for the GitHub `production` approval. Branch `feat/dashboard-redesign-p1` (not merged, nothing applied): migration `20261111100000` adds `platform.operator_profile.home_filter` (`todo`/`llamadas`/`cotizar` or null, the «Hoy» view a profile opens on; check constraint, `select` granted to `origenlab_api`, outside the version trigger; pgTAP `113_profile_home_filter.sql`), set only by `scripts/profile_roster.py` (roster field `home_filter`) and returned as `profile.home_filter` by `/auth/session`; the same branch carries the dashboard's phase-1 redesign and one new `dashboard-proxy` GET, `/v2/cockpit/opportunities/<uuid>/timeline` (§2.7.189; not live until the Worker deploys) |
| Built, flag off | Migrations `20261029100000` + `20261029110000` (`crm.person_name`, «people first»: who wrote each email): built and merged — the release applies the migrations to `origenlab-v2`. Automatic people actions stay **off** until `ORIGENLAB_V2_AUTO_PEOPLE_ENABLED=true`; the 90-day `people-backfill` and the `people_dry_run` read are **pending the owner** (§2.7.164) |

## 1. Eras

| Era | State |
|---|---|
| **V1** | **Running and authoritative** for every fact it owns today, including all outbound safety |
| **V2** | Architecture **accepted 2026-09-05**. **Schema foundation only.** One hosted project exists, `origenlab-v2`; as of 2026-09-21 it is **audited, role-converged and reconciled to all 19 migrations**, and proven to hold no business data (§2.5). The remaining Slice 0 gate items are plan-and-configuration attestations, not unknowns. No application code, nothing deployed |

## 2. V2 — slice status

Slices and their gates are defined in [`MIGRATION.md`](MIGRATION.md) §5.

| Slice | State | Note |
|---|---|---|
| 0 — local foundation | **DONE** | `supabase/roles.sql` + 19 migrations → 4 roles, 7 schemas, 33 tables, grants, RLS. Head has since moved past slice 0: 31 migrations, 37 tables, 143 policies (§2.1, §2.7.35). Proven by `supabase/tests/` and `supabase/scripts/`, enforced by `.github/workflows/supabase.yml` on every push touching `supabase/**` |
| 0 — hosted gates | **BLOCKED — on attestation items only; the audit itself has now succeeded** | **The hosted Slice 0 audit completed against `origenlab-v2` on 2026-09-21** over the Supavisor session-mode route, and every SQL proof passed. `supabase/hosted_roles.sql` was applied under its atomic contract the same day and the four absent migrations were reconciled, so the project now carries all 19 (§2.5). Checks 1–9 of [`MIGRATION.md`](MIGRATION.md) §5.2 are therefore proven **against the hosted project**, not merely locally. **Checks 10–11 remain unproven**, and with them the eight attestation items `t01`–`t07` and `d01`: the project is on the Free plan with no backup entitlement, so no restore drill can be evidenced, and its Data API is running rather than off. Those are plan-and-configuration decisions for the owner. The project is **reconciled but still not adopted** — no committed file names it and no application code reads it. See §2.5 |
| 1 — Auth / `platform.*` | **PARTIAL — built locally, schema applied to `origenlab_clean`** | Shared Workspace sign-in with PIN-verified operator profiles and revocable sessions: four `platform` tables, API, proxy and dashboard (§2.7.38). The eight sign-in migrations were **applied to `origenlab_clean` on 2026-09-30** from canonical `main` (§2.7.39); the four tables are **empty** — no principal, profile, PIN or Google identity has been provisioned. Not applied to any hosted database, not deployed. Supabase Auth itself not started |
| 2 — CRM identity + V1 row migration | NOT STARTED | |
| 3 — Quotes, lines, FX, snapshot, PDF | **SCHEMA ONLY** | The three commercial-case tables — `crm.opportunity_organization`, `crm.opportunity_interest`, `crm.opportunity_evidence` — were built locally on 2026-09-22 and are **empty** (§2.7.16). No command, no quote work, nothing wired |
| 4 — Evidence, comms, shadow Gmail, catalog, notices | **PARTIAL — 4a Gmail capture running on Render (observed 2026-10-06); mail triage built, not applied, not deployed** | §2.7.49, §2.7.69. Catalog loaded (§2.7.61); notices not started |
| 5 — Wave 1A load, send functions, reconciler | NOT STARTED | |
| 6 — Sender handoff | NOT STARTED | |
| 7 — Rollback window | NOT STARTED | |
| 8 — Decommission V1 | NOT STARTED | |

### 2.1 V2 local foundation — measured

| Item | Value |
|---|---|
| Migrations | **23**, under `supabase/migrations/` — the 18 Slice 0 files, the 2026-09-20 corrective that added the Wave 1B `contact_control.source` labels and made `campaign.recontact_interval_days` optional for an archived campaign ([`DATA.md`](DATA.md) §7.6.4), the three 2026-09-21/22 slice 2 additives (the `gmail_message` / `drive_file` provenance kinds and the `document_reference` assertion kind (§2.7.6), the `source_record.review_noted` event, and the `contact_point.usage` value `individual_owner_unknown` (§2.7.14)), and the 2026-09-22 slice 3 migration that created the three commercial-case tables (§2.7.16) |
| Schemas | 7 — `crm`, `comms`, `outbound`, `evidence`, `catalog`, `procurement`, `platform` |
| Tables | **36** — `crm` 19, `comms` 4, `outbound` 6, `evidence` 2, `catalog` 2, `procurement` 1, `platform` 2 |
| Roles | 4 — `origenlab_owner` (NOLOGIN), `origenlab_migrator`, `origenlab_api`, `origenlab_worker`; all `NOBYPASSRLS` |
| RLS policies | 139 |
| pgTAP assertions | **475 across 12 files** — 412 as before, plus the 63 of `062_constraints_crm_commercial_case.sql` (§2.7.16) |
| Foreign keys | 118, **all** index-covered — 86 unconditional, 32 implied-partial |
| `SECURITY DEFINER` functions | **zero** — the closed list of eight arrives in slices 3 and 5 |
| Data API (PostgREST) | **off**; the seven schemas are not exposed |
| Send flags | `outbound.send_control` single row, **both `false`** |
| Rows of business data | **zero in every hosted database.** They are **not** zero locally: the persistent local development database `origenlab_dev` now holds the imported historical CRM/outbound baseline **plus 20 pending Gmail source records and their 26 unresolved assertions** — see the table below for the measured counts. Nothing was loaded into the hosted project, which remains proven empty of business data (§2.5) |

#### Local development database — measured 2026-09-21

Built under the hosted freeze (§2.8) so V2 work has somewhere durable to run.

| Item | Value |
|---|---|
| Container | `origenlab_dev_db`, pinned image `public.ecr.aws/supabase/postgres:17.6.1.165` |
| Port | **54332, published on 127.0.0.1 only** — stricter than the CLI's stack, which binds on all interfaces |
| Database | `origenlab_dev`; **quarantined 2026-09-22** (§2.7.9). Ledger records **20** migrations, head `20260921120000`, while the schema already carries migration `20260922090000`'s DDL — the constraint `domain_event_type_check` includes `source_record.review_noted`. The earlier claim here of "21 of 21, head `20260922090000`" was measured against the schema, not the ledger, and is withdrawn: this database does not describe itself |
| Structure | 7 schemas, 33 tables, 127 policies, 102 index-covered foreign keys, zero `SECURITY DEFINER`. **No longer identical to the CLI cluster's**: this database is quarantined, so the three migrations since 2026-09-22 — including the commercial case (§2.7.16) — were never applied to it. The clean room, not this, is what the chain is measured against |
| Rows of business data | **not zero — local only, and 2026-09-21's numbers no longer describe it**: a test run added fixture residue on 2026-09-22 (§2.7.9), so `crm.organization` is 1,815 not 1,812, `crm.contact_point` 9,462 not 9,460, `crm.domain_event` 22,560 not 22,544, `evidence.source_record` 31 not 24, `evidence.assertion` 11,488 not 11,474, `platform.operator` 8 not 1 and `platform.command_receipt` 9 not 0. The reproducible figures below are what the clean-room database carries. Measured 2026-09-21: `crm.*` **33,816** (`contact_point` 9,460 · `organization` 1,812 · `domain_event` 22,544; `person`, `opportunity`, `quote`, `task`, `affiliation` all **zero**), `outbound.*` **17,214** (`contact_control` 10,588 · `campaign_recipient` 3,481 · `send_attempt` 3,141 · `campaign` 3 · `send_control` 1), `evidence.*` **11,498** (`assertion` 11,474 · `source_record` 24), `comms.mailbox` 1, `platform.operator` 1, `catalog.*` and `procurement.*` zero |
| Of which staged from Gmail | **20 `evidence.source_record`** of kind `gmail_message`, all `review_status = 'pending'`, and their **26 `evidence.assertion`**, all `resolution = 'unresolved'` (20 `contact_address`, 6 `organization_name`). Staged 2026-09-21 from a local manifest by `stage_gmail_drive_evidence.py`; `crm.*` was counted before and after inside the staging transaction and did not change (§2.7.7) |
| Where these rows came from | the §2.7 historical importer and the §2.7.7 staging pass, both run against **this loopback database only**. No hosted project holds any of it |
| Send flags | one `outbound.send_control` row, **both `false`** — unchanged by every load above |
| Checkpoints | `~/data/origenlab-v2-local/checkpoints/`, outside Git, `0700`/`0600`, each with `.sha256` and `.meta.json` |
| Build template | `origenlab_template` in the **CLI** cluster; disposable `origenlab_test_<8 hex>` databases are cloned from it |

#### Clean-room database — measured 2026-09-22, post-R1

Built because `origenlab_dev` is quarantined (§2.7.9). It lives in the **same container**, as a
second database: the container is already proven loopback-only and labelled to this working
tree, and a second cluster would be a second thing to keep alive for no added isolation that
matters here.

| Item | Value |
|---|---|
| Database | `origenlab_clean`, in container `origenlab_dev_db` on 127.0.0.1:54332 |
| Entry point | `supabase/scripts/cleanroom_db.sh` — `build`, `verify`, `status`, `api-login`, `drop`. **No `restore` and no checkpoint reading**: rebuilding *is* the recovery procedure |
| Built from | `supabase/migrations/` (21 of 21, head `20260922090000`, one ledger row per file) → one seeded operator → `import_waves_into_v2.py --apply` → `promote_evidence_into_crm.py --apply` → `stage_gmail_drive_evidence.py --apply` once **per manifest** in `~/data/origenlab-v2-local/evidence/`, in sorted order. Nothing else has ever written to it |
| Name safety | the database name is the constant `OL_CLEAN_DBNAME` in `supabase/scripts/lib/local_target.sh` and is never taken from an argument or the environment. The guard refuses to resolve to anything but `origenlab_clean`, refuses `origenlab_dev` by name first, and **discards the development DSN**, so `ol_psql_dev` cannot connect inside a clean-room script. `build --force` prints the literal name immediately before the `DROP` |
| Rows of business data | `crm.*` **33,816** (`contact_point` 9,460 · `organization` 1,812 · `domain_event` 22,544; `person`, `opportunity`, `quote`, `task`, `affiliation`, `organization_domain` all **zero**), `outbound.*` **17,214** (`contact_control` 10,588 · `campaign_recipient` 3,481 · `send_attempt` 3,141 · `campaign` 3 · `send_control` 1), `evidence.*` **11,520** (`assertion` 11,485 · `source_record` 35), `comms.mailbox` 1, `platform.operator` **1**, `platform.command_receipt` **0**, `catalog.*` and `procurement.*` zero. **R1 (§2.7.11) added evidence only**: `crm.*` is the same 33,816 it was before the batch |
| Rows, 2026-09-30 | the counts above are the 2026-09-22 fresh baseline. Measured read-only on 2026-09-30, after the slice-1 apply (§2.7.39): ledger **40** rows, head **`20260929100000`**; **41** tables; `crm.organization` **1,821** · `crm.contact_point` **9,460** · `crm.opportunity` **44** · `crm.quote` **65** · `crm.domain_event` **23,093** · `outbound.contact_control` **10,588** · campaigns / recipients / attempts **4 / 4,488 / 3,141** — every pre-apply count preserved; `outbound.campaign_block` **1** active row (`legacy_campaign`, `septiembre18-2026-wave2`, `incident_hold_september_2026`, placed by the migrator); `platform.auth_principal`, `platform.operator_profile`, `platform.auth_session`, `platform.auth_event` all **0**; `platform.operator` 2, both `google_account`; send flags both `false` |
| Source records | **35 = 31 `gmail_message` + 4 `migration_manifest`.** All three numbers are asserted; the total alone would not distinguish 35 real records from 28 real ones and 7 fixtures |
| Staged from Gmail | **31 records and 37 assertions** — the 20 records / 26 assertions of the September manifest plus the 11 records / 11 assertions of R1 (§2.7.11) — each reapplied **exactly once** from local manifests in `~/data/origenlab-v2-local/evidence/`. All `pending` / `unresolved`; nothing has been reviewed. **No Gmail connection was made**; the manifests are files, and the staging tool imports no Google client |
| Fixture residue | **zero.** Four probes assert it by name: `dedupe_key like 'pytest-%'` 0, `email_norm like 'pytest-%'` 0, `platform.command_receipt` 0, `crm.domain_event` with a non-null `command_receipt_id` 0 |
| Send flags | one `outbound.send_control` row, **both `false`** |
| Verification | **Two contracts since 2026-09-30** (§2.7.39; [`OPERATIONS.md`](OPERATIONS.md) §4.1 “Verify it”). `verify` = the **data-bearing** contract, `data_bearing.sql` against `expected_data_bearing.json`: ledger ≡ `supabase/migrations/`, inventory, grant and sign-in privilege boundaries, send flags, no residue; counts no business row — **41 probes, passing on `origenlab_clean` as of 2026-09-30**. `verify --fresh-rebuild` = the **fresh-rebuild** contract, `verify.sql` against `expected_counts.json`: exact counts, true only right after `build` — **46 probes**; on `origenlab_clean` today it fails exactly the 19 decision-driven counts, by design. Both exact in both directions, both read-only |
| Seeded operator | one `platform.operator` row so the command boundary can resolve an identity. Its address is **fictitious and undeliverable** (`operador.local@example.invalid`) as of 2026-09-22; it used to be the developer's own mailbox, hard-coded in a public repository. Override it per build with `OL_CLEAN_OPERATOR_EMAIL=…`, which is environment, not tracked. `verify` counts the row and never reads its address, so the change moves no probe |
| Checkpoints | **none, deliberately.** It is rebuilt, not restored |
| Rebuildable right now | **Yes, and proven.** Rebuilt twice in immediate succession on 2026-09-22 from the same inputs; both runs ended at **38 probes, all exact**, with identical counts; rebuilt twice again on the same day after the commercial-case migration, both runs at **41 probes** (§2.7.16) |
| Preflight | every input is validated **before** the `DROP`, by the same tool that will replay it, in that tool's dry-run mode (no connection is opened): both Wave bundles' manifests and file hashes, and every staging manifest under the full version 2 rules. A refusal leaves the existing database untouched — `cleanroom_failure_tests.sh` M1–M4 prove the DROP announcement is never printed |

**`build --force` was blocked on 2026-09-22, and is not any more.** Three things were found
while re-declaring the baseline, and all three are now closed:

1. **The build never replayed R1.** It staged one hard-coded manifest path, so a rebuild would
   have produced the September twenty and silently lost the eleven. Fixed: the build stages
   every `*.json` in `~/data/origenlab-v2-local/evidence/` in sorted order, and the R1 manifest
   was placed there. Membership of that directory is what puts a batch in the baseline.
2. **The September manifest was `manifest_version` 1, and R1 made version 1 a refusal**
   (§2.7.11). Fixed by re-acquisition, not by editing the file: the labels were re-read from the
   mailbox **read-only** — one `messages.get` per id at `METADATA_ONLY`, no body requested, and
   no send, draft, label, archive, trash or modify call made — into a private acquisition file,
   and `reacquire_gmail_manifest_v2.py` rewrote the manifest against it. All twenty ids, source
   URIs, `acquired_at` values and 26 observations are unchanged; the senders and dates the old
   manifest claimed were re-checked against the mailbox and **all twenty matched exactly**. All
   twenty carry `INBOX`, so all twenty classify `primary_evidence`. The version 2 file is
   `~/data/origenlab-v2-local/evidence/gmail-2026-09-21-commercial.v2.json`; the version 1 file
   moved to `~/data/origenlab-v2-local/superseded/`, out of the directory that *is* the baseline.
3. **Preflight checked existence, not validity** — which is why (2) was a live hazard rather
   than an inconvenience: the drop happened first, and the refusal came three steps later
   against a half-loaded database. Fixed: preflight now dry-runs the real tools over every
   input before anything is dropped, and four failure tests (M1–M4) prove the DROP announcement
   is never reached.

**Rebuilt twice, 2026-09-22.** Two consecutive `build --force` runs from the same inputs each
ended at 38 probes, all exact: 31 `gmail_message` all `pending`, 37 Gmail assertions all
`unresolved`, `crm.person` / `opportunity` / `quote` / `task` / `affiliation` /
`organization_domain` all zero, `platform.command_receipt` 0, and both `send_control` flags
false. The 1,812 organizations, 3 campaigns and 3,141 send attempts are the **historical** load
replayed, not new work: no campaign was created, no quote written and nothing sent. The first
ten R1 records remain `pending` — no review decision has been executed against this database.

**Selecting it.** `supabase/scripts/cleanroom_db.sh api-login` writes
`~/data/origenlab-v2-local/api.cleanroom.env`. Sourcing it points `apps/api` at
`origenlab_clean`; `apps/dashboard` reaches the database only through the API, so that one
variable is the whole switch. **The default is unchanged** — `dev_db.sh api-login` still writes
`api.env` for `origenlab_dev`, and nothing sources either file by itself.

`ORIGENLAB_V2_DATABASE_URL` is now validated rather than trusted: `apps/api` refuses to start
on a value that is not a literal-loopback DSN, carries a query string or fragment, or names a
hosted provider — the same rule `migration/v2_import/target.py` applies.

**Why a second container rather than a second database.** `supabase db reset` drops every
non-system database in the CLI's cluster, not only the project database. That was measured, not
assumed: a reset on 2026-09-21 removed a persistent database placed there and its build template
outright. The CLI's cluster stays disposable; the development database lives beside it.
Procedure and rules: [`OPERATIONS.md`](OPERATIONS.md) §4.1.

#### Local evidence suite — measured 2026-09-21

Every gate below was run on this date, at `origin/main` @ `3c8dbf78` plus this branch.

| Check | Result |
|---|---|
| `supabase db reset --local` | PASS |
| `supabase test db --local` | **408 assertions, 11 files, all pass** |
| `verify_direct_logins.sh` | **51 proofs, 0 failed** |
| `replay_evidence.sh` | PASS — two resets reproduce identical schema, catalogue and migration list |
| `evidence_tool_failure_tests.sh` | **30 passed, 0 failed** |
| `audit_failure_tests.sh` | **80 passed, 0 failed** |
| `hosted_bootstrap_failure_tests.sh` | **91 passed, 0 failed** |
| `local_db_failure_tests.sh` | **22 passed, 0 failed** |
| audit unit tests | **308 passed** |
| `supabase db lint --local` | no schema errors |
| `supabase db advisors --local` | **zero SECURITY findings**; 118 INFO, all `unused_index` on an empty database |
| `verify_chain.sh` | 20 checks pass on `origenlab_dev` **and** on the CLI's `postgres` |

### 2.2 What does not exist yet in V2

- **`apps/worker`** — created for the Gmail capture (§2.7.49); PDF rendering, ChileCompra fetching and the send path are still not built.
- ~~**Any application code touching the seven schemas.**~~ **No longer true as of
  2026-09-21** — `apps/api` now carries a read-only `/v2/*` boundary over them (§2.7.2).
  There is still **no write path**: every durable V2 write is a migration tool, never an
  application.
- **The eight privileged send/quote functions** of [`ARCHITECTURE.md`](ARCHITECTURE.md) §6.2.
- **Historical CRM data — measured 2026-09-24, read-only.** V2 holds **no historical
  quote and no V1 CRM row**. In `origenlab_clean`: `crm.quote` 0, `crm.person` 0,
  `crm.affiliation` 0, `crm.external_identifier` 0, `comms.message` 0, `crm.opportunity`
  1 (the single case opened on 2026-09-22); the 9,460 `crm.contact_point` rows carry **0**
  `organization_id` and **0** `person_id`, because they come from one migration manifest
  with no per-row contact→organization pairing. `evidence.source_record` holds 31
  `gmail_message` rows (keyed by Gmail API id, no RFC 822 Message-ID) and 4 migration
  manifests. **The V1 `commercial.*` dump the migration needs does not exist locally**:
  no `pg_dump` of `commercial.*` was found under `~/data`, the home directory or the
  Windows Downloads/Documents folders, `~/data/origenlab-prod-backups/` is empty, and
  the Wave 1A/1B bundles carry no `commercial` table. The only exact contact→organization
  key (`commercial.contact.organization_id`) and every V1 quote/opportunity identifier
  therefore remain unreachable. Historical quote material exists only outside V2 and
  unreconciled: 1,663 `document_master` quote documents in `emails.sqlite` (each with an
  attachment SHA-256, none with extracted text or a saved file), 4,598 files in the local
  `cotizaciones` folder (a 5-file sample matched no attachment hash) and the Drive
  workspaces. Nothing is imported or inferred from names, domains, filenames or subjects;
  a reconciliation design awaits the owner, and no importer exists.
- **A consumer for the imported rows.** §2.7's importer now maps the *full* Wave
  1A/Wave 1B safety baseline and all three historical campaigns; both schema
  blockers its first dry run measured were decided and closed on 2026-09-20
  ([`DATA.md`](DATA.md) §7.6.4), so no input class is blocked any more. What does
  not exist is anything that **reads** what it writes: promotion from
  `evidence.assertion` into `crm.*` is slice 2, the send predicate over
  `outbound.contact_control` is slice 5, and no dashboard surface shows either.
- **Any load into a real V2 database.** No hosted project has been adopted
  (§2.5), no staging database exists, and no row from either wave has reached
  either. The only writes performed are into a disposable local database that
  is destroyed after the run.
- **The `ol migrate` / `ol audit` CLI** documented in [`OPERATIONS.md`](OPERATIONS.md) §4
  — marked there as `EXAMPLE — NOT YET IMPLEMENTED`, and it is not implemented. The
  catalogue half of what its four `ol audit` subcommands would check is built, under a
  different name and as a single read-only tool: see §2.3. `ol migrate` is not.
- **An adopted hosted Supabase project.** The tooling to audit one (§2.3) and to bootstrap
  its roles (§2.4) now exists; neither has been run against a project. One project exists,
  is restored and `ACTIVE_HEALTHY`, carries 15 applied migrations whose provenance is now
  established (the 2026-09-08 `supabase db push`, §2.5), and is *not* adopted and *not*
  audited — §2.5.
  `supabase/scripts/lib/local_target.sh` still refuses a non-loopback host by design and
  every §4.1 script still resolves its target through it; the hosted path is a separate
  boundary in `supabase/audit/olaudit/target_hosted.py` that shares no code with it and
  refuses to start without an explicit authorisation flag, a reviewed target file at an
  approved path, a clean tracked working tree and an unlinked project.

### 2.3 Slice 0 audit — measured

| Item | Value |
|---|---|
| Entry point | `supabase/scripts/slice0_audit.sh` → `supabase/audit/run_audit.py` (Python standard library only) |
| Modes | `--mode local`; `--mode hosted --simulate`; `--mode hosted --authorize-hosted-connection`; the same plus `--authorize-supavisor-session-route`; `--verify-report` |
| Hosted routes | **2, explicitly selected, never fallen back to** — `direct` (`db.<ref>.supabase.co`:5432, login `origenlab_migrator`) and `supavisor-session` (`aws-<cluster>-<region>.pooler.supabase.com`:5432, login `origenlab_migrator.<ref>`). The pooler route needs both a declaration in the reviewed target file and its own authorisation flag. Supavisor transaction mode (6543) is refused by name: it cannot carry the audit's transaction-local role and timeouts. [`OPERATIONS.md`](OPERATIONS.md) §4.2 |
| SQL check files | 15, under `supabase/audit/sql/`, each statically proven to be a single read before any connection is opened |
| Engine checks | 9 — one API-key-type record, seven operator attestations, one derived Data API conclusion |
| Committed baseline | `supabase/audit/baselines/slice0.json`, captured from a clean local `supabase db reset` and reviewed in the change that added it |
| Unit tests | **308** — `python3 -m unittest discover -s supabase/audit/tests -t supabase/audit` (234 audit + 74 hosted bootstrap, §2.4); 56 of them were added with the Supavisor route and 19 with the psql-invocation boundary (`tests/test_psql_invocation.py`) |
| Failure-injection checks | **80** — `supabase/scripts/audit_failure_tests.sh`, including scenario M (the Supavisor route's trust model, end to end, with no database) and scenario N (a planted `~/.psqlrc` and a hostile libpq environment against the local database) |
| Local verdict | `LOCAL_PASS` — 13 required proofs satisfied, `a13` corroborated, `a14` recorded |
| Hosted runs performed | **one, completed 2026-09-21**, on the `supavisor-session` route against `origenlab-v2`. Every SQL proof passed — `s01`, `a01`–`a12`, `a13` corroborated, `a14` recorded. The verdict is `INCOMPLETE`, not `PASS`, because the eight attestation-backed items (`t01`–`t07`, `d01`) have no `supabase/.audit/attestation.json` and are therefore `NOT_RUN`. §2.5 |
| Write capability | **none.** No write mode, no baseline-writing mode, no redaction-disabling flag, and no mutation statement in either mode |

The one place the tooling itself attempts a write is `audit_failure_tests.sh`
scenario L, the negative test proving the audit's read-only transaction refuses a
mutation with SQLSTATE `25006`. Scenario N plants a write in a malicious `~/.psqlrc`
and proves the audit never executes it — its positive control first shows the same
file does create the marker when `-X` is absent. Both run only against the disposable
local database; L is rollback-only, and N drops its marker on both paths.

### 2.4 Hosted role bootstrap — measured

| Item | Value |
|---|---|
| Entry point | `supabase/scripts/hosted_role_bootstrap.sh` → `supabase/audit/run_bootstrap.py` (Python standard library only) |
| Modes | `--environment <classification> --dry-run`. **There is no apply mode and no connection in any mode** |
| Bootstrap file | `supabase/hosted_roles.sql`, 4 roles, 1 membership, 2 platform-role option revocations, **17** analysed statements |
| Static analyser | `supabase/audit/olaudit/bootstrap.py` — closed role set, no password, no platform-role grant, no unrecognised statement shape; one closed, privilege-removing exception (`PERMITTED_OPTION_REVOCATIONS`, matched exactly) |
| Approved environments | `staging` (Pro daily backups, seven-day retention, PITR declined). **`production`: decision recorded 2026-10-02** in [`OPERATIONS.md`](OPERATIONS.md) §4.3 (RPO 24 h, Pro daily backups required, PITR declined initially, independent `pg_dump` around every data-bearing cutover) — **the tool still refuses `--environment production`**: `DURABILITY["production"]` carries `decided=False` and failure check L proves the refusal; mirroring the record into the tool is a separate reviewed change, not yet made |
| Unit tests | **308** total — `python3 -m unittest discover -s supabase/audit/tests -t supabase/audit`; **74** of them cover the bootstrap |
| Failure-injection checks | **91** — `supabase/scripts/hosted_bootstrap_failure_tests.sh`, no database required |
| Execution rehearsal | **37 checks** — `supabase/scripts/hosted_bootstrap_rehearsal.sh`, local disposable database only, always-rolled-back transactions |
| Application contract | **atomic, documented and rehearsed** — `psql -X --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction` over `verify-full` TLS in a clean child environment ([`OPERATIONS.md`](OPERATIONS.md) §4.3). **25 of the 37 rehearsal checks** extract that exact invocation from the document and run it against the local disposable database with failures injected, proving a failure after a successful role statement rolls that statement back and that the file's own assertions abort inside the same transaction. Still **no apply mode** in any tool |
| pgTAP | **22** assertions in `supabase/tests/100_hosted_role_bootstrap.sql` |
| Applications performed | **one, 2026-09-21** — `supabase/hosted_roles.sql` applied to `origenlab-v2` under the documented atomic contract, as the project's `postgres` login over the Supavisor session route. It converged `postgres -> origenlab_owner` from `set_option` true to false and left the `supabase_admin`-granted creator-ADMIN row intact, verified from the catalogue afterwards (§2.5). Before that it had never been applied anywhere outside the rolled-back local rehearsal; the *local* `supabase/roles.sql` had reached the project on 2026-09-08 and its shape is what this application converged |
| Passwords assigned | **by this file, zero — it still cannot express one.** The separate operator action was taken on 2026-09-21: `origenlab_migrator` now carries a SCRAM-SHA-256 verifier, computed on the operator's machine and sent as a pre-computed verifier so no plaintext crossed the wire or could reach a server log. The secret itself lives outside this repository. `origenlab_owner`, `origenlab_api` and `origenlab_worker` still have no verifier |
| Staging provisioning posture | **decided, not provisioned** — Pro plan, Micro compute, dedicated IPv4, `sa-east-1`, spend cap on, daily backups at seven-day retention, PITR declined, credential in the operator's password manager ([`OPERATIONS.md`](OPERATIONS.md) §4.3). No project has been created, adopted or billed from this repository — §2.5 |

**The convergence this file now carries.** `supabase/hosted_roles.sql` revokes the `SET` and
`INHERIT` options on `origenlab_owner` from `postgres`, and nothing else about a platform
identity ([`OPERATIONS.md`](OPERATIONS.md) §4.3). It exists because the hosted catalogue carries
`postgres -> origenlab_owner` with `SET` — the *local* file's shape, left by the 2026-09-08 push
(§2.5) — which the hosted file's own platform-boundary assertion would otherwise refuse. Measured
locally on 2026-09-20, against a clean `supabase db reset`:

| Proof | Result |
|---|---|
| `SET ROLE origenlab_owner` as `postgres`, before | succeeds |
| `SET ROLE origenlab_owner` as `postgres`, after | **`ERROR: permission denied to set role`** |
| `postgres` inherits `origenlab_owner`, after | no — `inherit_option` false, `pg_has_role(… 'USAGE')` false |
| `postgres` creator-`ADMIN` rows on all four roles | **retained**, all four, granted by `supabase_admin` |
| `origenlab_migrator` on `origenlab_owner` | unchanged — `SET` true, `INHERIT` false, `ADMIN` false |
| `origenlab_api` / `origenlab_worker` owner membership | none, before and after |
| any other non-OrigenLab role with effective `SET`/`INHERIT` on an OrigenLab role | none |
| non-OrigenLab role-attribute digest | **identical** before and after |
| second application | same catalogue and same effective state |
| rollback | restores the local `postgres` `SET` membership exactly |

**PostgreSQL 17 leaves a vestigial row, and audits must expect it.** After the revocations the
`postgres`-granted membership row survives with every option false —
`origenlab_owner | postgres | postgres | admin=f inherit=f set=f`. It confers no capability. A
check asserting that *no* `pg_auth_members` row exists would fail against a correctly converged
database. Tests and future audits judge the `SET`/`INHERIT`/`ADMIN` option values and the
behaviour, never the presence of a row. `pg_has_role(…, 'MEMBER')` is specifically **not**
evidence here: it reads `true` for `postgres` both before and after, because the retained
creator-ADMIN row satisfies it.

### 2.5 The `origenlab-v2` hosted project — audited and reconciled

One hosted Supabase project, **`origenlab-v2`**, exists. Its state, stated precisely because
every distinction below has been got wrong at least once — and **corrected on 2026-09-20**:
earlier revisions of this section asserted that no database connection, SQL, DDL or migration
operation had ever been performed against it. **Those assertions are contradicted by the hosted
catalogue and by the operator's own local records, and they are withdrawn.**

#### What happened, reconstructed

Reconstructed from the operator's shell history, the Supabase CLI trace log and a retained
Claude Code transcript — all local, all outside this repository:

| When (UTC) | What | Evidence |
|---|---|---|
| 2026-09-02 13:10 | `supabase login --no-browser` | shell history; `~/.supabase/access-token` |
| 2026-09-07 13:10:38 | `supabase link --project-ref <ref>` in the then-existing worktree `~/dev/origenlab-v2-hosted-slice0`, branch `feat/origenlab-v2-hosted-slice0` | Claude Code transcript, with the resulting `supabase/.temp/project-ref` read back and matched |
| 2026-09-08 12:55:11 | `supabase db push --linked --include-roles --skip-vault --dry-run`, guarded to require the string `Would create custom roles supabase/roles.sql` in its output | shell history |
| 2026-09-08 12:59:46 | **`supabase db push --linked --include-roles --skip-vault`** — the same command without `--dry-run`, run under `set -e` after the dry-run guard passed, against `origin/main` `80b446aa` (15 migrations) | shell history |
| 2026-09-08 13:31–13:34 | the worktree, its branch and therefore `supabase/.temp/project-ref` were removed | shell history |
| 2026-09-10 | this document was written asserting no hosted connection had ever been made | git history |

**`--include-roles` is what carried `supabase/roles.sql`** — the *local* bootstrap — to the
hosted project. That single fact accounts for every measured deviation: the four roles present,
no password verifier on any of them (the file assigns none), and `postgres` holding a SET-only
membership in `origenlab_owner` (the local file's one platform grant, the one the hosted file
omits and now converges away, §2.4). The same push carried the 15 migrations of that commit,
which is consistent with the 15 since observed on the project and with the three 2026-09-08
`outbound` migrations being absent from it.

**Nothing above claims `supabase/hosted_roles.sql` was applied on 2026-09-08.** It was not —
the catalogue shape that day was the *local* file's. It was first applied on **2026-09-21**,
and what it did to that shape is recorded in the measured state below.

#### What is fact, and what is inference

An authorised hosted push command — `supabase db push --linked --include-roles --skip-vault` —
was **invoked** on 2026-09-08. **That invocation is fact**, recorded in shell history, run under
`set -e` after a dry-run guard that would have aborted on a missing `Would create custom roles`
line.

The current hosted catalogue and migration state are **consistent with that push having
completed successfully**: the four roles are present in exactly the shape `supabase/roles.sql`
creates, none carries a password verifier, and the 15 migrations of `80b446aa` are the 15
observed on the project. **Successful completion nevertheless remains a strong inference, not a
record, because the push's own stdout was not retained.** No remediation or rollback follows it
in any log. This document does not upgrade that inference to proof, and **no later statement
here may rely on it as if it were one.**

The 2026-09-10 "nothing has ever been connected" claim was not a fabrication: by then the linked
worktree, the branch and the project-ref file had all been deleted, so the surviving tree
genuinely contained no trace of the push. **The deletion of that evidence is what made the wrong
claim writable, and that is the process failure to fix** — not the push, which was explicitly
authorised and guarded at the time.

#### The project's measured state

**Read on 2026-09-21 by the Slice 0 audit itself**, over the reviewed Supavisor
session-mode route as `origenlab_migrator`, TLS `verify-full` against the validated
Supabase CA, inside one `begin read only` transaction the server confirmed. The bullets
below are measurements, not inferences.

- it is **`ACTIVE_HEALTHY`**, PostgreSQL **17.6**, `sa-east-1`, and it is the only project
  in the organisation carrying the name `origenlab-v2`. Name, organisation, region and
  status were re-resolved from the control plane immediately before each connection;
- **the migration ledger is reconciled: 19 of 19.** It held 15 — this repository's first
  fifteen, in order, with **no unknown version and no drift**. The four absent ones
  (`20260908120000`, `20260908120100`, `20260908120200`, `20260920190000`) were applied on
  2026-09-21 in canonical order and recorded. Each ran as `origenlab_migrator` under
  `--single-transaction` with command-line `ON_ERROR_STOP=1`; the ledger row was written
  separately as `postgres`, because `supabase_migrations` is owned by `postgres` and the
  migrator holds no privilege on it;
- **the role graph matches the intended matrix**, verified from the catalogue after the
  bootstrap: four roles, none `SUPERUSER`, `BYPASSRLS`, `CREATEROLE`, `CREATEDB` or
  `REPLICATION`; `origenlab_owner` `NOLOGIN`; `origenlab_migrator` `NOINHERIT` holding
  `origenlab_owner` `SET`-only; the two runtime roles holding no membership;
- **`postgres` can no longer `SET ROLE` to `origenlab_owner`.** Its `postgres`-granted row
  survives with every option false — the vestigial shape `REVOKE ... OPTION FOR` leaves on
  PostgreSQL 17 — and its `supabase_admin`-granted creator-ADMIN row is untouched, which
  §6.4 of [`ARCHITECTURE.md`](ARCHITECTURE.md) tolerates by design;
- **it holds no business data, and that is now proven rather than assumed.** Every table in
  the seven schemas was counted: **one row in total**, the `outbound.send_control`
  kill-switch singleton seeded by `20260905230814`. No contact, organisation, opportunity,
  campaign, quote or message exists there. Both send flags are `false`;
- **the schema matched this repository's head on the day of the audit**: 33 tables, 127 RLS
  policies, **no table without RLS**, **zero `SECURITY DEFINER` functions**, and every foreign
  key index-covered. Head has since moved to 36 tables and 139 policies (§2.1); the hosted
  project is frozen (§2.8) and carries none of it, which is a deliberate gap, not drift;
- **no OrigenLab private schema is exposed through the Data API.** PostgREST serves
  `public` and `graphql_public` only; `crm`, `comms`, `outbound`, `evidence`, `catalog`,
  `procurement` and `platform` are all absent from its exposed set;
- it is on the **Free plan**, with **no backup-retention entitlement** and no backup taken by
  the platform. The Pro-plan staging posture in §2.4 remains a *decision about a project that
  would be provisioned*, not a description of this one. A private logical `pg_dump` of the
  seven schemas plus the ledger was taken before the migration writes and is held outside Git
  under the operator's `~/data/origenlab-v2-migration/backups/`, mode `600`.

**What the audit does not yet prove.** The verdict is `INCOMPLETE`, not `PASS`. Every SQL
check passed, but eight items — `t01`–`t07` and `d01` — are operator attestations with no
`supabase/.audit/attestation.json` behind them, so they are `NOT_RUN` rather than satisfied.
Three of them are known today to be *unsatisfiable on this project as it stands*: there is no
backup entitlement (`t04`), so no restore drill can be evidenced (`t05`, `t06`), and the Data
API is running rather than off (`t01`, `d01`). **The Slice 0 hosted gate is therefore still
closed**, but what closes it is now a short list of plan-and-configuration decisions rather
than an inability to reach or read the project.

**The exposed JWT secret remains an open production blocker** and has deliberately **not**
been rotated. Rotation waits on evidence about Auth consumers that this audit does not
collect.

Its **project reference, host name, organisation identifier and credentials are deliberately
not recorded here or anywhere else in tracked content.**
`scripts/security/check-public-repo-hygiene.sh` fails if a project reference enters tracked
content in either of the two shapes it takes — a `db.<ref>.supabase.co` host name or a
Supavisor `<role>.<ref>` login — and the Slice 0 audit takes a hosted target only from a
git-ignored file at one approved path. The human-facing project name above is the only
hosted identifier this repository records.

### 2.6 V1 migration evidence — measured

The four V1 → V2 migration-evidence artifacts exist, are private and are
**outside Git**: they live under the operator's `~/data/origenlab-v2-migration/`
root, which no repository path references and no `.gitignore` exemption covers.

| Artifact | State |
|---|---|
| Wave 1A safety bundle + `.sha256` | present since 2026-09-05; **content unchanged**, permissions hardened 2026-09-20 (below); hashes still those [`DATA.md`](DATA.md) §7 records |
| Wave 1A RFC 2047 addendum + `.sha256` | derived from the Wave 1A bundle; 3 addresses ([`DATA.md`](DATA.md) §7.4) |
| Wave 1B September bundle + `.sha256` | extracted once, 2026-09-20 ([`DATA.md`](DATA.md) §7.5) |
| Cross-wave reconciliation report `v2` + `.sha256` | measured 2026-09-20, SHA-256 `ed23ff6f…` ([`DATA.md`](DATA.md) §7.5.2–§7.5.4) |
| Cross-wave reconciliation report `v1` + `.sha256` | superseded, **retained unchanged**, SHA-256 `45c96103…` |

- **The Wave 1B extractor has now run once, successfully.**
  `apps/email-pipeline/scripts/migration/extract_wave1b_v1_safety_bundle.py`
  completed a single deferred read transaction against the live V1 SQLite
  database with no warnings, and every field that was `pending` in
  [`DATA.md`](DATA.md) §7.5 is now measured.
- **Nothing was loaded into V2 by the extraction itself.** That remained true when
  this section was written. It is no longer true of the *local* database: the
  §2.7 importer and the §2.7.7 staging pass have since loaded the historical
  baseline and 20 pending Gmail records into `origenlab_dev` (§2.1). No hosted
  project holds any of it.
- **No hosted project was contacted.** The extraction and the reconciliation
  opened no Supabase, PostgreSQL, Render or Cloudflare endpoint, and made
  **zero** Gmail network calls — the Sent evidence is already-ingested SQLite
  rows read through the live outbound gate's own functions.
- **No sender or campaign state changed.** Both September campaigns, their
  recipients and their send attempts were read, never written; the 279
  remaining candidates stay paused; the V1 ingest cron was observed, never
  paused, stopped or modified.
- **Both V2 send flags remain `false`** — the `outbound.send_control` single row
  is unchanged (§2.1).
- **The measured cross-wave safety baseline is available but not imported.**
  9,460 deduplicated prior-contact addresses and 1,032 deduplicated address
  suppressions, measured rather than summed ([`DATA.md`](DATA.md) §7.5.2,
  §7.5.4). Of the 2,000 September accepted campaign recipients, **1,158** were
  already in the pre-September Wave 1A baseline (§7.5.3). It is migration
  safety evidence, not CRM identity truth, and nothing reads it yet.
- **No outbound policy changed.** No eligibility rule, gate, suppression row or
  campaign state was written by any of this; the reconciliation is read-only
  and the hardening changes only filesystem modes.
- **Wave 1A permissions are hardened.** On 2026-09-20 the Wave 1A bundle, its
  `.tar.gz` and that archive's `.sha256` were tightened from `0755`/`0644` to
  `0700`/`0600` by
  `apps/email-pipeline/scripts/migration/harden_wave1a_artifact_permissions.py`
  — 5 directories and 29 files. Every checksum was verified before and after and
  **no digest moved**; `mtime` is unchanged on every path; the enclosing
  migration root and the Wave 1B bundle were not touched. Zero paths inside the
  boundary remain readable or writable by group or other. **Wave 1A's content,
  hashes and §7 counts are unchanged — only the mode moved.**

### 2.7 Feature and fix history

Compact index of the 154 build increments. Each entry was a measured or merged change; full
prose is in git history (see commit referenced by the PR). Entries are in build order; §2.7.5
(local V2 reconciled picture) was committed out of order between §2.7.25 and §2.7.26.

| # | Date | PR(s) | Summary |
|---|------|-------|---------|
| §2.7.1 | 2026-09-21 |  | Evidence → CRM promotion — measured 2026-09-21 |
| §2.7.2 | 2026-09-21 |  | V2 durable read boundary — measured 2026-09-21 |
| §2.7.3 | 2026-09-21 |  | Four CRM cards on the V2 durable core — measured 2026-09-21 |
| §2.7.4 | 2026-09-21 |  | Marketing linkage — measured 2026-09-21 |
| §2.7.6 | 2026-09-21 |  | Contacts + Organizations slice — measured 2026-09-21 |
| §2.7.7 | 2026-09-21 |  | First real Gmail staging + the review workspace — measured 2026-09-21 |
| §2.7.8 | 2026-09-22 |  | The V2 human-review command boundary — built 2026-09-22, unwired |
| §2.7.9 | 2026-09-22 |  | Fixture residue in `origenlab_dev`, and the clean room — 2026-09-22 |
| §2.7.10 | 2026-09-22 |  | Mailbox source inventory and intake classification — 2026-09-22 |
| §2.7.11 | 2026-09-22 |  | R1 — the archived replay batch, applied to the clean room 2026-09-22 |
| §2.7.12 | 2026-09-22 |  | Operator identity is configuration — closed 2026-09-22 |
| §2.7.13 | 2026-09-22 |  | Attributing a sender, atomically — built 2026-09-22, unwired |
| §2.7.14 | 2026-09-22 |  | What an address is to an institution — built 2026-09-22, unwired |
| §2.7.15 | 2026-09-22 |  | Identity, commercial role and person — separated in the surface |
| §2.7.16 | 2026-09-22 |  | The commercial case — schema built 2026-09-22, no command, empty |
| §2.7.17 | 2026-09-22 |  | The commercial case, as six commands — built 2026-09-22, unwired |
| §2.7.18 | 2026-09-22 |  | The commercial case, as a screen — built 2026-09-22, read-only |
| §2.7.19 | 2026-09-23 |  | Contacto 360 e Institución 360 — the operator surface |
| §2.7.20 | 2026-09-23 |  | An institution's own cases, and the V1 chrome above a V2 screen — 2026-09-23 |
| §2.7.21 | 2026-09-24 |  | Durable connections on the organization list and the two cards — 2026-09-24 |
| §2.7.22 | 2026-09-24 |  | List filters, and the dashboard reads the connections — 2026-09-24 |
| §2.7.23 | 2026-09-25 |  | Historical quotations — schema, commands, import planner and cockpit reads |
| §2.7.24 | 2026-09-26 |  | Case-first Drive archive for quotations — built 2026-09-26; step A executed, step B not run |
| §2.7.25 | 2026-09-26 |  | CRM workspace — read-only dashboard over the imported CRM, built 2026-09-26 |
| §2.7.26 | 2026-09-26 |  | V1 read routes closed in the dashboard proxy |
| §2.7.5 | 2026-09-21 |  | Local V2 — the reconciled picture |
| §2.7.27 | 2026-09-26 |  | One dashboard: the CRM is the shell |
| §2.7.28 | 2026-09-27 |  | Remote V2 database connection |
| §2.7.29 | 2026-09-27 |  | Campaign drafts and equipment-interest audiences |
| §2.7.30 | 2026-09-27 |  | Audience freeze |
| §2.7.31 | 2026-09-27 |  | W12 recontact review |
| §2.7.32 | 2026-09-27 |  | Supplier directory and equipment interests on CRM cards |
| §2.7.33 | 2026-09-27 |  | Campaign history and planning calendar |
| §2.7.34 | 2026-09-27 | #598 | W10 «BAJA» unsubscribe |
| §2.7.35 | 2026-09-27 | #603 | Campaign safety blocks (pause) and the September hold |
| §2.7.36 | 2026-09-28 | #601 | Marketing Studio: campaign history from PostgreSQL |
| §2.7.37 | 2026-09-28 |  | Dashboard proxy lists the rest of the CRM workspace reads |
| §2.7.38 | 2026-09-28 | #614 | Shared Workspace login with operator profiles |
| §2.7.39 | 2026-09-30 | #614 | Sign-in migrations applied to `origenlab_clean`; the clean-room verification contract repaired |
| §2.7.40 | 2026-09-30 | #619 | Recovered campaign HTML and CRM authoring |
| §2.7.41 | 2026-10-03 |  | Session-only browser boundary |
| §2.7.42 | 2026-10-04 |  | V2 connection pool and batched reads |
| §2.7.43 | 2026-10-04 |  | Resumen as a follow-up list, exchange rates, page memory |
| §2.7.44 | 2026-10-04 |  | Cyber as a prepared campaign in the Marketing page, via the V1 lane |
| §2.7.45 | 2026-10-04 |  | The per-request timing line reaches the server log |
| §2.7.46 | 2026-10-04 |  | CRM authoring gates closed, and the switch made visible to the dashboard |
| §2.7.47 | 2026-10-04 | #631 #632 | «Enviar prueba»: an admin-only test send of a campaign's email |
| §2.7.48 | 2026-10-04 | #633 | CRM part A — confirm an institution, web suggestions, suggested people |
| §2.7.49 | 2026-10-04 |  | Gmail capture into hosted V2 (Phase 4a) |
| §2.7.50 | 2026-10-05 |  | Quote-number box counts the numbers Gmail already shows |
| §2.7.51 | 2026-10-05 |  | Catalog 1a backend: products, supplier costs, exchange rates, cost parameters, quote-document lines |
| §2.7.52 | 2026-10-05 |  | Email → cases rules (4b-auto): preview, apply, undo |
| §2.7.53 | 2026-10-05 | #642 #643 | §2.7.51 and §2.7.52 merged, applied to hosted and deployed; event-type union fix |
| §2.7.54 | 2026-10-05 |  | Case writes part A — the case drawer's actions work |
| §2.7.55 | 2026-10-06 | #646 | Case writes part B — «Elegir revisión vigente», «Registrar cotización», «Nueva revisión» |
| §2.7.56 | 2026-10-06 | #645 #647 #646 | §2.7.54 and §2.7.55 merged, applied to hosted, proxy deployed |
| §2.7.57 | 2026-10-06 |  | Oportunidades «Tablero» readable with one crowded column |
| §2.7.58 | 2026-10-06 |  | «Último contacto»: Resumen ages a case from the last email OrigenLab sent |
| §2.7.59 | 2026-10-06 |  | Email → cases R1/R2 run automatically, with a stop switch |
| §2.7.60 | 2026-10-06 |  | Recorded quote PDFs filed in the case's Drive folder |
| §2.7.61 | 2026-10-06 | #623 | Catalog loaded into the hosted database |
| §2.7.62 | 2026-10-06 |  | CRM redesign phase 1: buttons, dialogs and confirmations |
| §2.7.63 | 2026-10-06 |  | CRM redesign phase 2: six states, «Perdida» with a reason, «En pausa hasta…», draggable Tablero |
| §2.7.64 | 2026-10-06 |  | Tablero cards redesigned and «Decidir casos» for the historical stage |
| §2.7.65 | 2026-10-06 |  | CRM redesign phase 3: «Hoy» replaces Resumen |
| §2.7.66 | 2026-10-06 |  | Design review fixes on Hoy and the Tablero |
| §2.7.67 | 2026-10-06 |  | «Hoy» as one traffic-light follow-up list, the product on every card, a foldable menu |
| §2.7.68 | 2026-10-06 |  | «Seguimientos» simpler, and a written follow-up clears itself |
| §2.7.69 | 2026-10-06 |  | Mail triage on a Procrastinate queue |
| §2.7.70 | 2026-10-06 |  | «Te toca responder» stops at a decided reply, and «No requiere respuesta» |
| §2.7.71 | 2026-10-07 | #668 | Mail triage and Drive filing switched on in hosted |
| §2.7.72 | 2026-10-07 |  | «Catálogo»: the catalog made visible, read-only |
| §2.7.73 | 2026-10-07 |  | «En pausa» replaces a follow-up already due |
| §2.7.74 |  | #619 #620 | Catalog: every supplier in the filter, products by kind, Soviquim — built, not deployed; three… |
| §2.7.75 | 2026-10-08 | #679 | Production release engineering audit |
| §2.7.76 | 2026-10-08 | #679 | Built: consolidated periodic mail capture, not activated (2026-10-08) |
| §2.7.77 | 2026-10-08 | #679 #683 | CRM request context and false-positive correction |
| §2.7.78 | 2026-10-09 |  | Dashboard navigation: Historial and admin-only Datos |
| §2.7.79 | 2026-10-09 | #699 | Hoy, board and case panel cleanup |
| §2.7.80 | 2026-10-09 |  | Fresh quotes are not «sin decidir»; won-case replies in «Te toca responder» |
| §2.7.81 | 2026-10-10 |  | «Atendido» on a won-case reply |
| §2.7.82 | 2026-10-10 |  | «Archivo Drive» counts what the Drive cron filed |
| §2.7.83 | 2026-10-10 |  | R2 reads the quote number from the subject when no PDF names one |
| §2.7.84 | 2026-10-10 |  | Triage: «REMOVER» with a signature and an absence notice under «RE:» are noise, not quote… |
| §2.7.85 | 2026-10-10 |  | «¿Marcar ganada?» and «Abrir caso» from what the triage read |
| §2.7.86 | 2026-10-10 |  | «Posibles BAJAS según la lectura del correo»: a triage `unsubscribe` reading confirmed into the W10… |
| §2.7.87 | 2026-10-10 |  | One clock per case on the Tablero |
| §2.7.88 | 2026-10-10 |  | «¿Reabrir?» on Hoy: a reply on a closed case reopens it as a new case… |
| §2.7.89 | 2026-10-10 |  | «Vencidas» on Hoy: overdue tasks escalate |
| §2.7.90 | 2026-10-10 |  | Simplification: a closed case reopens as the same case; Hoy is three lists |
| §2.7.91 | 2026-10-11 | #704 #707 #711 #709 | Triage v2: the reply's own words, wider lost signals, newest reading wins |
| §2.7.93 | 2026-10-11 |  | Case panel: money, equipment lines, Gmail and Drive first; «Solicitada» absorbs «En estudio» |
| §2.7.94 | 2026-10-11 |  | Quote reader: registered quote PDFs read into lines |
| §2.7.95 | 2026-10-12 |  | Case amount = the last quotation sent, not a sum; send times shown |
| §2.7.96 | 2026-10-12 |  | Triage v3: the model reads what v2 read with it off |
| §2.7.97 | 2026-10-12 |  | A case's purchase order: attached, stored privately, shown with its quotation |
| §2.7.98 | 2026-10-12 |  | A closed case shows no notes |
| §2.7.99 | 2026-10-12 |  | The history cases never loaded: a loader |
| §2.7.100 | 2026-10-12 |  | An email domain given to the organization it belongs to |
| §2.7.101 | 2026-10-12 |  | One way to run the tests, locally and in CI |
| §2.7.102 | 2026-10-12 | #731 | Production is checked every 30 minutes |
| §2.7.103 | 2026-10-13 |  | Production backup restored from a real encrypted artifact; daily backups on |
| §2.7.104 | 2026-10-13 | #733 #734 #735 #736 | Automatic releases on; the mail worker captures, the legacy cron is suspended |
| §2.7.105 | 2026-10-13 |  | Mail is checked every minute; Drive and quotes follow new mail |
| §2.7.106 | 2026-10-13 |  | R9: a quote sent to a free-mail customer reaches the case its PDF names |
| §2.7.107 | 2026-10-13 |  | «Operaciones» replaces «Datos», visible to everyone |
| §2.7.108 | 2026-10-13 |  | «Cotizaciones enviadas sin caso» with «Abrir caso» |
| §2.7.109 | 2026-10-13 |  | «Completar con la cotización del correo»: one click from a sent quote to «Enviada» |
| §2.7.110 | 2026-10-13 |  | Catálogo v2: instant search, one section per supplier, Drive data sheets and price lists |
| §2.7.111 | 2026-10-14 |  | One maker per brand: duplicate Hielscher and Ortoalresa merged |
| §2.7.112 | 2026-10-14 |  | One email, one row; quotes sent on a case's thread but never recorded |
| §2.7.113 | 2026-10-14 |  | «Ventas y cotizaciones» on the product panel |
| §2.7.114 | 2026-10-14 |  | Forwarded requests become Solicitudes |
| §2.7.115 | 2026-10-14 |  | Gross margin per quote, and a faster product panel |
| §2.7.116 | 2026-10-14 |  | Exchange rates from the Banco Central |
| §2.7.117 | 2026-10-14 |  | Hoy acts by itself: forwards, body quote numbers, AI-read requests, «Quitar» |
| §2.7.118 | 2026-10-15 |  | The context matcher places emails on their case, and learns from «Quitar» |
| §2.7.119 | 2026-10-15 |  | Case memory: running machine summary per case, institution and person |
| §2.7.120 | 2026-10-15 |  | A sent quote lands on the client's open request (R13); R3/R4 automatic |
| §2.7.121 | 2026-10-15 |  | The Cotizador's quote authoring (PR A: engine, commands, reads) |
| §2.7.122 | 2026-10-16 | #761 | The Cotizador screen (PR B: the dashboard editor) |
| §2.7.123 | 2026-10-16 |  | The Cotizador module: many quotes open as tabs, quotes started from a client, company preferences |
| §2.7.124 | 2026-10-16 |  | Two quotes sent together on a case's thread are both recorded (R1) |
| §2.7.125 | 2026-10-16 |  | Catálogo: filter «Con ficha» |
| §2.7.126 | 2026-10-16 |  | Model aliases: a model as printed reaches its catalog product |
| §2.7.127 | 2026-10-16 |  | Products created from sent quotes (importer) |
| §2.7.128 | 2026-10-16 |  | Quote reader v2: the old template footer no longer blocks reading; a neto with its… |
| §2.7.129 | 2026-10-16 | #770 | A client connected to an institution while quoting; «Asignar institución» creates one |
| §2.7.130 | 2026-10-17 |  | Cotizador «Vista previa PDF»: the client's quote, printed by the browser |
| §2.7.131 | 2026-10-17 |  | Selective production release: skip what a change does not need |
| §2.7.132 | 2026-10-17 |  | Cotizador «Rentabilidad» and «Economía de la cotización» |
| §2.7.133 | 2026-10-18 |  | Web quote form |
| §2.7.136 | 2026-10-19 |  | A web-form case reads the visitor as its client |
| §2.7.134 | 2026-10-19 |  | Cotizador «Datos del cliente» on the draft |
| §2.7.135 | 2026-10-19 |  | The system makes the obvious decisions itself (R14, R15, answered mail) |
| §2.7.137 | 2026-10-19 |  | Cotizador: what each line costs against what it sells for; expense types chosen, not guessed;… |
| §2.7.138 | 2026-10-19 |  | Cotizador «Gastos ingresados» on an approved or sent quote |
| §2.7.139 | 2026-10-19 | #802 | Licitaciones fase 1: tender cases, bidder data, anexos, bid preparation, model spend |
| §2.7.140 | 2026-10-20 | #803 | Licitaciones «En Mercado Público»: open tenders that fit the catalog |
| §2.7.141 | 2026-10-20 |  | Licitaciones: the whole catalog in the match, a notice's own page, the dashboard's look |
| §2.7.142 | 2026-10-20 |  | Licitaciones: every new tender read, its match stored, «Nos interesa» / «No es nuestro» |
| §2.7.143 | 2026-10-21 |  | A Cotizador quote emailed by contacto@ is «sent» and its case «Enviada» (R16) |
| §2.7.144 | 2026-10-21 |  | A Cotizador quote's sent PDF is filed in its case's Drive folder |
| §2.7.145 | 2026-10-21 |  | A bounce someone deleted still blocks its address |
| §2.7.146 | 2026-10-21 |  | The mail worker imports only what each process runs |
| §2.7.147 | 2026-10-21 |  | Several equipment lines share a quote's import expenses; no IVA per line; the PDF's later… |
| §2.7.148 | 2026-10-21 |  | «Sin IVA» on a Cotizador quote |
| §2.7.149 | 2026-10-22 | #816 #818 | A particular's quote reads «Persona natural» on the Cotizador |
| §2.7.150 | 2026-10-22 | #816 | A persona natural is their own client record |
| §2.7.151 | 2026-10-22 |  | Request cases opened by R7/R11 add the sender as a participant; «+ Nueva» no longer… |
| §2.7.152 | 2026-10-22 | #826 | `20261022100000`: indexes on `comms.message(provider_thread_id)`, Gmail thread id, catalog `model_key` (pg_trgm); worker case cards capped at 300 |
| §2.7.153 | 2026-10-23 | — | `20261023100000`: «Prospectos» fase 1 — `prospect_finding` evidence kind, `crm.prospect_review` (#65, append-only), worker `prospects-load`, `/v2/prospect-findings` reads with read-time dedupe, `review-prospect` / `contact-prospect`, dashboard module; nothing loaded yet |
| §2.7.154 | 2026-10-24 | — | Dashboard dark mode: «Sistema / Claro / Oscuro» toggle in the top bar, remembered per browser (`crm.theme`); dark values for the colour tokens, screen only (printed quotes stay white) |
| §2.7.155 | 2026-10-25 | — | Case «pendientes» only for what a person must do: each `attention` note carries `owner` (`person` / `system` / `info`) and only `person` makes a case «Pendiente»; the board card chip is gone, the drawer folds the rest under «Notas del sistema». Cotizador revisions: Drive/Gmail notes only once sent, and the email it was sent in (R16) counts as its Gmail link |
| §2.7.156 | 2026-10-25 | — | Caveats audit: a Cotizador draft or revision in review is no longer a second vigente revision (it blocked the case until approval) nor a sent quote (no «Responder», «sin Drive/Gmail», «sin leer»; next step «Terminar y enviar…», «Para ti» → Cotizar at any stage); sent Cotizador revisions show their own totals; «se resuelve solo» for Drive mirrors the archiver (capture record required); texts that asked for impossible actions reworded (BAJA batch, freeze checkbox, mail-sync banner, RUT link, Prospectos) |
| §2.7.157 | 2026-10-25 | — | Email reader: `GET /v2/workspace/opportunities/{id}/messages/{message_id}` (sales/admin, proxy-allowlisted) reads one case email from its stored `.eml` as plain text (people by name or domain, quoted conversation split off, attachments listed). «Correos del caso» opens an email in place; Hoy «Responder» opens it in a side panel with «Responder en Gmail» (Gmail tabs cannot be reused: its COOP header drops the tab name) |
| §2.7.158 | 2026-10-25 | — | `20261025100000`: Prospectos «Editar» — `crm.prospect_edit` (#66, append-only corrections read over the finding; a new email needs where it was found), `edit-prospect`; «¿Ya lo tenemos?» `GET /v2/workspace/lookup?q=` (a correo, name or domain across CRM people/institutions/addresses, mail, Bajas and prospects) as a search on Prospectos and live under the edited email |
| §2.7.159 | 2026-10-26 | — | `20261026100000`: Prospectos fase 2 — `evidence.prospect_search_run` (#67, daily/manual ANID search runs, queued→running→done/failed, append-only), `platform.model_usage` widened (feature 'prospectos', step 'prospect', FK `prospect_search_run_id`), daily cron 09:00 UTC (≈06:00 Santiago), «Buscar ahora» manual trigger, Claude spend cap US$ 10/month; 63 tables, 223 policies |
| §2.7.160 | 2026-10-25 | — | Prospectos «Preparar correo» — no migration; `prepare-prospect-email` command (runs «Contactar» if pending, then a Gmail draft with the catalogue, labelled «Claude»+«Prospecto», never sends; `source_record.prospect_email_drafted` event); `GET /v2/prospect-findings/{id}/email-preview`; `email_draft` field on list+detail; `EmailDraftDrawer`; «Preparar correo» button on `ProspectCard` (visible when the finding has an email); `gmail.modify` added to the `web-form` authorize scope set |
| §2.7.161 | 2026-10-26 | — | Mail rule R17 — no migration: a client's reply on a case in «Enviada», after its quote went out (last 14 days; not ours, a supplier's or an automatic reply), moves the case to «Conversación» automatically; «Quitar» on Hoy moves it back |
| §2.7.162 | 2026-10-26 | — | R17 skips a case «En pausa» — no migration: a reply on a case with an open «Retomar: …» task due later leaves its stage alone (a «Recordarme…» reminder does not hold it) |
| §2.7.163 | 2026-10-27 | #848 | `20261028100000`: «Pendientes» de Hoy — **live 2026-10-27**; `crm.todo` (#68, shared to-do list: text, urgent, optional Santiago day and case, fractional order, `done`/`deleted` statuses, never physically deleted; 64 tables), `GET /v2/workspace/todos` and six `POST /v2/commands/*-todo` behind `ORIGENLAB_V2_COMMANDS_ENABLED`, proxy allowlist entries, «Pendientes de la semana» panel at the top of the Hoy right column |
| §2.7.164 | 2026-10-28 | — | `20261029100000` + `20261029110000`: «people first» — **built and merged; migrations applied at release; automatic people actions off until `ORIGENLAB_V2_AUTO_PEOPLE_ENABLED=true`; backfill and dry run pending the owner (listed in §0)**; `crm.person_name` (#69, a person's other names, `machine_proposed`/`confirmed`, soft-removed; 65 tables); worker `people:v1` reading (header name, signature via the triage model, co-addresses) and `people-backfill` (90 days, `--sample`, dry run by default); API people rules P1–P5 strong / W1 weak (DOMAIN §3.6.6) on the automatic timer behind `ORIGENLAB_V2_AUTO_PEOPLE_ENABLED` (default false), «Hecho automáticamente» + «Quitar» exact undo, «¿Es …?» Sí/No, «Confirmar» on the contact page; case matcher person signal; read-only `python -m origenlab_api.v2.people_dry_run` |
| §2.7.165 | 2026-10-28 | #853 | `20261030100000`: «Pagos» — **live 2026-10-28; October 2026 imported**; `crm.invoice` (#70, one SII sales document: type 33/34/56/61 + folio unique, CLP amounts, referenced document of a nota, client organization by RUT, case with `case_link` machine/operator, `paid_on`; never physically deleted; 66 tables); `POST /v2/commands/import-invoices` (multipart, the SII «Registro de Ventas» detail CSV; adds new folios only; attaches the case when exactly one case of the client has a live CLP quote of that total), `set-invoice-case`, `mark-invoice-paid`, `mark-invoice-unpaid`, `GET /v2/workspace/invoices` (saldo net of notas, por-cobrar totals by age) behind `ORIGENLAB_V2_COMMANDS_ENABLED`; proxy allowlist entries; «Pagos» section in the sidebar |
| §2.7.166 | 2026-10-28 | — | «Pagos» guesses the case: the client by RUT, else an earlier factura of that RUT, else the name (legal form and domain ending dropped: «LABORATORIO FICTICIO S.A.» = `laboratorioficticio.cl`); the case by the quote's neto (authored, or read off the PDF), else the client's only won case — `case_link` machine; a factura still without a case that no person touched is guessed again on every import; «Asignar caso» also sets the factura's client. No migration |
| §2.7.167 | 2026-10-28 | — | «Pagos»: «Ver factura» opens one factura answer-first in large type under the large red folio box (status, client + RUT, «Te debe» amount, «Marcar pagada» there), then its papers as large cards — the client's purchase order («Ver OC»), the quotation («Ver PDF»), the case (its title links to it) — then neto/IVA/total and «Lo que se vendió» from the quotation's read lines; list rows in larger type with the OC number. `fmtDate` reads a bare day as that calendar day (it showed every factura a day early in Chile). Dashboard only, no migration |
| §2.7.168 | 2026-10-28 | — | `20261031100000`: «Pagos» abonos — `crm.invoice_payment` (#71, one payment against a factura: day + amount; api select/insert + removal columns, never deleted; 67 tables, 236 policies, 200 foreign keys); `mark-invoice-paid` takes an optional `amount` (an abono; none = all that is left) and sets `paid_on` only when nothing is left; `mark-invoice-unpaid` removes the latest payment or the one named; the read gives `billed`, `paid_amount`, `payments` and `balance` = still owed. «Registrar pago…» (amount prefilled with what is left, «Todo» / «50 %») and, beside it, «Pagada entera» (2026-11-04: all that is left, paid today, one click), the row shows «abonado $X de $Y», «Ver factura» lists the payments with «Quitar». «Por facturar» at the top of «Pagos»: won cases holding a client OC (attached since the first month on record) and no factura, each with «Ver OC» and «Emitir en el SII» |
| §2.7.169 | 2026-10-29 | — | Closing replies leave «Responder»: mail rule **R18** — a client email on one open or won case, last 14 days, that the triage's AI reading marks `needs_reply: false` («gracias, te aviso») → a receipt only; the card's `last_contact.inbound.no_reply`, Hoy drops the row and the 3 · 14 · 30 follow-up counts from that email; «Quitar» brings it back. **R19** — the newest client email on one open, unpaused case that the reading marks `stage: lost` → «Perdida» (R6 sender gate, else a proposal; «Quitar» reopens). Both on the automatic timer (owner 2026-10-29). A bounce or an automatic reply (triage class, else a delivery system's address) is no longer the client's last touch. No migration |
| §2.7.170 | 2026-10-29 | — | R18 finds the case through the email's thread when the email is not linked (a won case's thread, where R1 links nothing new, or a campaign thread R8 skips) — the same thread the case card reads; exactly one case on the thread, else nothing. R19 still needs a linked email. No migration |
| §2.7.171 | 2026-10-29 | — | **Triage noise reduction** — no migration: (1) DHL (all subdomain depths) and icliente.com are `notification` before business signals; (2) `_LOOSE_NO_REPLY` (worker) / `LOOSE_NO_REPLY_LOCAL` (dashboard) narrowed — only non-start-of-local forms (`drive-shares-dm-noreply@`) and `no_responder@`/`no-responder@` are caught early; plain `noreply@`/`no-reply@` fall through to business signals so a portal PO from `noreply@` is classified `purchase_order`; (3) OC PDF attachments extracted (`po_refs:v1` assertion): `_is_oc_pdf()` accepts OC/PO prefixes + «orden de compra» / «purchase order» in the filename; `_po_refs_from_text()` folds text before regex; empty rows on ordinary mail suppressed; (4) `_LIST_SQL` lateral join corrected: `a.value as po_refs` so `po_quote_numbers`/`purchase_order_numbers` are non-null in the review queue; (5) `rfq_free` applies same thread-start guard as `rfqs` — a `supplier_rfq` reply on the client's own inbound thread does not tag their gmail address as a supplier; (6) `_from_the_client` + `newest_inbound` exclude free-mail suppliers + automatic mail; `scripts/mail_rules_explain.py` diagnostic |
| §2.7.172 | 2026-10-29 | — | **Marketing analytics** — no migration: (1) `apps/api/scripts/v1_sent_campaign_import.py` loads a sent V1-lane campaign (V1 SQLite, read-only) into `outbound.campaign`/`campaign_recipient`/`send_attempt` as an archived import, as `origenlab_owner`; a re-run appends only new waves; the plan card disappears once imported. Cyber/OHAUS **pending the owner**: one-time `--apply`, then the wave runner calls it after each wave; (2) `GET /v2/workspace/marketing/analytics` (+ `/people`): reach, still-writable, bounces/bajas from the block list, open cases, per campaign sent · new people · bounces · bajas · responded (14 days, latest campaign wins) · quote requests (triage) · cases after, unblocked bounce notices in campaign threads, CRM coverage by case situation; `null` = not measurable; (3) Marketing page: KPI cards, contact base bar, one row per sent campaign, coverage table, «Bajas y rebotes» tab holds the old V1 holds and contact controls; one reply figure everywhere (no «no sincronizadas») |
| §2.7.173 | 2026-10-29 | — | **Bounces block by themselves** — migration `20261101100000`: the worker's bounce analysis is `delivery:v2` and blocks one exact address for four hard kinds the owner approved by hand on 19/21 Oct — no such user, Microsoft 365 «550 5.4.1 … Access denied» (not in directory), domain not found (NXDOMAIN / null MX / no mail route), disabled or inactive account; delays, temporary 4.x.x, full mailbox, mail loop, spam/policy and multi-recipient reports stay evidence only. `outbound.add_contact_control` re-proves each v2 proposal against the stored observation. `message/global-delivery-status` reports are now read. The version bump re-reads the last 14 days of bounces (catches OHAUS waves 3–5). On the owner's 19 Oct review set: 225 of 230 approved blocks, 2 extra (one already blocked, one alias). No «Quitar» yet (blocks are add-only) |
| §2.7.174 | 2026-10-30 | — | **Marketing charts and counting fixes** — no migration: a person «has» a case when on it or in its email threads (coverage, «Con caso abierto»); «Casos después» also through the person's institution (affiliation); the bounce alert counts only permanent notices left unblocked, temporary ones are a note; analytics adds a block breakdown (kind × week). Dashboard: KPI count-up, contact-base donut, results-per-campaign bars, coverage grouped (Clientes · Con caso abierto · Caso perdido · Sin caso, «ver detalle»), «Bajas y rebotes» with totals, an origin donut, automatic kinds, blocks per week, «Por confirmar» first, searchable list, rules and safety controls collapsed. Chart colours validated per theme; motion off under prefers-reduced-motion |
| §2.7.175 | 2026-10-30 | — | **Render bandwidth quick wins** — no migration: the API gzips replies (`GZipMiddleware`, ≥ 1 KB) and the dashboard Worker asks for gzip and drops the upstream Content-Length; Mercado Público discovery hourly (was every 15 min) and a refreshed notice no longer resends its list row; procrastinate workers poll every 30 s and beat every 60 s (stalled after 180 s; LISTEN/NOTIFY unchanged); a message whose .eml is gone (404) or will not parse is closed once as `unreadable` (or an empty delivery observation for a bounce) instead of being re-downloaded every minute for 14 days. Owner: set `Cache-Control: public, max-age=31536000, immutable` on `/assets/*` of the static dashboard in Render (render.yaml documents it) |
| §2.7.176 | 2026-10-30 | — | **Worker connection reuse** — no migration: `VerifiedConnectionCache` and `AsyncVerifiedConnectionCache` in `database.py`; each verifies once per process and reconnects+re-verifies only on a broken connection. `sweep_untriaged` reuses one long-lived sync connection (set up by `run_triage_worker`); `triage_message` uses a per-thread cache (concurrency=2); `bid_preparation_sweep` (`bid_sweep_for`) reuses one long-lived cache per tender-child process; `cycle_lock` in the capture worker uses a persistent async connection + `asyncio.Lock` when called with the new optional `_cache`/`_process_lock` parameters (legacy path without them remains for tests). `gmail-sync` subprocess and `prospect_search_in_subprocess` keep per-call connections (subprocesses, can't share). Estimated connections/minute: ~6 before → ~2 after (capture lock + per-job triage, which are data-driven). |
| §2.7.177 | 2026-10-30 | — | **«Costos e infraestructura»** — no migration: `GET /v2/workspace/operations/infrastructure` (any signed-in operator, no secret returned; in the proxy allowlist). Supabase: `pg_database_size`, top-8 tables by `pg_total_relation_size` (app schemas only), `comms.message` mail-file bytes + this-month bytes. Render: optional `ORIGENLAB_RENDER_API_KEY` env var on the API service — when set, lists services and their monthly outbound bandwidth via the Render public API, cached 10 min in-process; absent, returns `{"available": false}` and makes no HTTP call. Plans table (checked-in 2026-10-30): Render Hobby US$0/5 GB bandwidth/US$15 per 100 GB overage, starter web+worker US$7/mo each, static US$0, cron «por uso»; Supabase Pro US$25/mo/8 GB DB/100 GB storage. Monthly cost = Supabase + non-suspended Render services. Dashboard: new «Costos e infraestructura» tab in «Operaciones» — headline cards (cost, bandwidth %, DB %, mail files), Render per-service rows with `ShareBar` + warn/bad tones, Supabase `Donut` of largest tables + DB bar, «¿Usamos lo que pagamos?» summary; «Actualizar» button only, no auto-refresh. No migration. Owner must add `ORIGENLAB_RENDER_API_KEY` (Render → API keys) to the `origenlab` web service to enable Render figures |
| §2.7.178 | 2026-10-30 | — | **Quote alternatives on one case** — no migration: several quotations on one case are alternatives for the same request. A won case's amount is the quotation it was won with (`won_quote_id`/`won_revision_no`), not the last sent; each quote carries `outcome` (`won` / `not_chosen`, `case_won.quote_outcome`) on the case panel («Ganadora» first, «No elegida») and in the Cotizador list; «Rentabilidad» counts one quotation per case — the winner, else the newest (one among drafts, one among the rest). |
| §2.7.179 | 2026-10-31 | — | **«Revisar casos abiertos»** — no migration: Oportunidades opens «Decidir casos» over every open case with a sent quote (not only the historical ones); same rule (reply → Conversación, 45 days silent → Perdida · Sin respuesta, else Seguimiento) and same commands; a running pause or a reply on a case already in Conversación comes unticked |
| §2.7.180 | 2026-10-31 | — | **«Revisar casos abiertos» rule fix** — no migration: an open case is proposed «Perdida · Sin respuesta» when its quote is 45+ days old and the client never wrote back, whatever follow-ups we sent; ordinary follow-ups come unticked (Hoy schedules them on 3 · 14 · 30) instead of creating a task for today; a running pause keeps its own date |
| §2.7.181 | 2026-11-02 | — | **Speed pack** — no migration: the dashboard loads only Hoy up front (other sections are chunks fetched on first visit; main script 1.33 MB → 376 kB, a stale chunk after a release reloads once); Hoy rows leave on the click and come back on a refusal; the Tablero draws long columns and «Tarjetas» 40 cards at a time; the API logs DB query count and time on every request line (WARNING `SLOW` ≥ 500 ms, `MANY_QUERIES` ≥ 25; `ORIGENLAB_REQUEST_SLOW_THRESHOLD_MS` / `ORIGENLAB_REQUEST_HIGH_QUERY_COUNT`) and adds a `db` entry to `Server-Timing` |
| §2.7.182 | 2026-11-03 | — | **Web form joins the open case** — no migration: a website quote form from someone who already has one open case (by their address — now also any current participant of the case, e.g. a quote's recipient — or else by their institution's domain, never free mail) is linked to it by R12 instead of opening another request (R7); several or none still opens one. R11 forwards share the same lookup |
| §2.7.183 | 2026-11-06 | — | **Forwarded request suggests its institution** — no migration: a case opened from Solicitudes (a Labdelivery or own-mailbox forward) with no requesting institution now suggests one in «Asignar institución» from the forward itself — the company the worker read and the customer's email domain (never free mail) — when no client email on the case gives one |
| §2.7.184 | 2026-11-06 | — | **Web form suggests the institution typed** — no migration: a website quote-form case with no requesting institution now suggests, in «Asignar institución», the «Institución o empresa» the visitor typed (the form writes it into the subject) when the model read none — so a free-mail visitor still gets a one-click suggestion |
| §2.7.185 | 2026-11-07 | — | **Web form product and consent** — migration `20261108100000` (built, not applied; repository head has since moved to `20261110100000`, §2.7.187): `crm.consent` (#72, one row per consent: address, purpose `quote_request`/`newsletter`, text version, accepted-at, source, source message; append-only by trigger; api select/insert, no worker access; 68 tables, 238 policies, 201 foreign keys; pgTAP `110_web_consent.sql`). API: `WebQuoteFormRequest` takes optional `product` (≤ 120) and `consent_version` (≤ 80); the self-mail subject carries the product and the body has `Producto:` and `Consentimiento: <version> <submitted_at>` lines. Worker: `web_form_reading.py` reads those lines into the `web_form:v1` triage assertion (consent accepted only in the builder's position, after `Enviado:`). Mail rules: `record_web_form_consents()` runs at the start of every automatic pass and after a manual «Aplicar» (idempotent, own-domain sender only); R7 and R12 add the product as case interest (`record_web_form_interest`) on automatic actions. Proxy: the no-JS form success redirects to `https://origenlab.cl/contacto/enviado/` (page must exist first, §0) |
| §2.7.186 | 2026-11-07 | — | **Case origin** — migrations `20261109100000` + `20261109110000` (built on `feat/web-backend-form-consent`, not merged, not applied, nothing deployed; repository head has since moved to `20261110100000`, §2.7.187): `crm.opportunity.origin` (nullable; `correo`, `web`, `whatsapp`, `campana`, `mercado_publico`, `fabricante`, `recomendacion`, `llamada`, `ex_labdelivery`; partial index; DOMAIN.md §7.16; pgTAP `111_opportunity_origin.sql`) and event `opportunity.origin_set`. API: single vocabulary in `v2/case_origin.py`; mail rules set origin when they create a case (R7 `correo`/`web`, R11 `ex_labdelivery`/`correo`, tender cases `mercado_publico`); `OpenCommercialCaseBody.origin`; command `POST /v2/commands/set-case-origin` (version-guarded, note required, event `opportunity.origin_set`); the pipeline card payload gains `origin`. Proxy: allowlist entry (26 case command paths) + README. Dashboard: origin label on cards and drawer, «Origen» pipeline filter, `OriginSelect` with note, `noWritePolicy.test.ts` entry. Existing cases keep `origin` empty until an owner-run backfill script (not written yet) |
| §2.7.187 | 2026-11-07 | — | **Call notes and first-party stats** — migration `20261110100000` (built on `feat/web-backend-form-consent`, not merged, not applied, nothing deployed; repository head `20261110100000`, 80 files, 68 tables): `crm.note.note_kind` (`llamada` or null), `call_outcome` (`contesto`, `no_contesto`, `buzon`, `numero_malo`, `reunion`) and `call_next_step` (≤ 500), frozen after insert by `crm.note_guard()`, no new table or grant (DOMAIN.md §7.17; pgTAP `112_note_kind.sql`). API: add-note accepts the call fields. Dashboard: «Registrar llamada» (`LogCallForm`) in the case panel; Operaciones copy for R7 (web form model → «Qué busca») and R12. Proxy: `origenlab.cl/api/stats/*` first-party stats route (six events: five clicks plus `visita` with closed `origen` and `pagina` props, counted per source and per allowlisted page; counter mode writes one Workers Analytics Engine data point per event to binding `STATS_AE`, dataset `origenlab_web_stats` — `blobs [name, modelo, origen, pagina]`, `doubles [1]`, `indexes [name]`, no read-before-write (owner decision 2026-11-07, replacing the KV counter, which undercounted); without the binding the Worker answers 204 and writes nothing; seven `origen` values incl. `interno` (same-site navigation); totals via the Analytics Engine SQL API (README query; token with Account Analytics: Read), free-plan allowance to be confirmed by the owner in the Cloudflare dashboard; rate limit 60/min; proxy mode via `STATS_ORIGIN` needs a payload adapter — Plausible `domain`/`url`, Umami `type`/`payload.website` — that does not exist yet, so counter mode only for now; vars `STATS_MODELOS` and `STATS_PAGINAS`, e.g. `hielscher-up400st,hielscher-up200st,hielscher-up100h`, matched case-sensitively, `STATS_EVENT_PATH` / `STATS_SCRIPT_PATH`). Second-review fixes on the same branch: a form sent without JavaScript is kept (the proxy drops an empty `render_at`; the API's `render_at` is optional, no timing signal = not refused); «Publicar web» sends the loaded file's `base_sha` (no lost update: a changed file is `commit_conflict`) and the receipt carries the new sha; `publish-status` is single-flight; the consent sweep skips rows that can never yield a consent, takes the newest first and uses a savepoint per row |
| §2.7.188 | 2026-11-07 | — | **Publicar web** — no migration (built on `feat/web-backend-form-consent`, not merged, not applied, nothing deployed; repository head unchanged `20261110100000`). API: `POST /v2/web/publish-model-sheet` (sales or admin; whole sheet validated against `apps/web/src/content/modelos.schema.json`, 256 KB body cap, ≤ 50 rows per list, one publish per model per 60 s per process) commits `apps/web/src/content/modelos/<model_id>.json` through the GitHub Contents API and dispatches `web-deploy.yml` (`apply=true`); `GET /v2/web/model-sheet/{id}` reads the published sheet with its schema verdict; `GET /v2/web/publish-status/{id}` maps the latest deploy run (10 s cache, not model-specific). Behind `ORIGENLAB_V2_WEB_PUBLISH_ENABLED` (default `false`) and `ORIGENLAB_GITHUB_PUBLISH_TOKEN` (SecretStr; repo, ref and committer settings `ORIGENLAB_GITHUB_REPO` / `_REF` / `_PUBLISH_COMMITTER_*`); no database write, audit is a log line. New dependency `jsonschema`; the API Dockerfile now copies the schema file. Proxy: exact allowlist entries for the POST (JSON only, Origin guard, 32 KiB cap, no Idempotency-Key) and the two GETs. Dashboard: «Catálogo web» (`#/crm/catalogo-web[/<slug>]`, admin only) with prefill, validation messages and publish status. **Owner steps:** fine-grained token on the site repo (Contents and Actions, read and write), set it on Render, switch on, first publish, approve in the GitHub `production` environment ([`OPERATIONS.md`](OPERATIONS.md) §1.2). The commit goes directly to `main`, which the branch ruleset refuses (502 `branch_protected`; a stale sheet is `commit_conflict`), and the release gate fails if the ruleset has bypass actors, so publishing needs an owner design decision (branch + PR, or a staging ref and whether `production` may deploy from it); the switch stays off until then. Committed sheets appear on the site only once `feat/web-3d-showroom` (the `modelos/` collection) is merged. The model-sheet schema is now also an API CI path (`api.yml`) and an API release trigger |
| §2.7.189 | 2026-11-08 | — | **Dashboard rediseño fase 1** — migration `20261111100000` (`20261111100000_slice8_profile_home_filter.sql`, `platform.operator_profile.home_filter`; built on `feat/dashboard-redesign-p1`, not merged, not applied, nothing deployed; repository head `20261111100000`, 81 files, 68 tables; pgTAP `113_profile_home_filter.sql`). Dashboard: five sections Hoy · Ventas · Finanzas · Catálogo · Ajustes with their tabs (`crm/nav.ts`), routes `#/<area>/<page>[/<id>]` and redirects from every `#/crm/<section>` and earlier-panel hash (`legacyCrmTarget`, `LEGACY_REDIRECTS`); one case drawer (Resumen · Cotización · Contacto · Notas y llamadas · Correos) wherever a case opens; Hoy per profile (`profile.home_filter`, «Mi cola» / «Todo el equipo») with the «Franja de metas»; Pipeline «Silenciosas» (an Enviada case 21 days without an answer, «Seguimiento N de 3», «¿Marcar perdida?»), Ganadas always on the board, a lost case leaves it 7 days after closing for «Cerradas» (one table per Santiago month, lost neto and reasons). API: `GET /v2/cockpit/opportunities/{id}/timeline` (the newest 500 events, oldest first; reduced to `TIMELINE_PAYLOAD_KEYS`, the operator's name, masked for a `viewer`). Proxy: +1 GET, `/v2/cockpit/opportunities/<uuid>/timeline` (UUID segment and literal tail; no new POST, `noWritePolicy` unchanged) |
| §2.7.190 | 2026-11-09 | #885 (carries #881 + #882) | **Public website — light redesign «Blanco con color»** — merged to main; no migration, web only, deployed by `web-deploy` (`workflow_dispatch`, apply) to cPanel. Includes release 1 (model pages with 3D stories, home, cómo comprar, form with product + consent, first-party measurement), release 1b (button system, header 72 to 56 px, 3D first screen, `Organization` JSON-LD, claims scanner, `visita` event via the Worker from #880) and the light skin: white page with one teal accent, white-studio 3D, header mega-menu to every ficha, shared ranking (`lib/ranking.ts`), `LitCard`, origin map, «Así se ve su cotización». WhatsApp still the current number (+56 9 6256 7816) until the OrigenLab eSIM number exists |
| §2.7.191 | 2026-11-09 | — | **Web fine print to aviso legal + stats names** — no migration: the brand/catalogue/service notices («lista cerrada», «no declara representación…», manufacturer attribution) removed from public pages, their substance (commercial scope, installation, photo provenance) now in `/aviso-legal/`; humedad campaign email images versioned in `apps/web/public/email-assets/humedad-2026-11/` so `--delete` deploys keep them; Worker `STATS_MODELOS` (28 model slugs) and `STATS_PAGINAS` (56 paths) set so web stats count per model and page |
| §2.7.192 | 2026-11-09 | — | **Web: Sello Empresa Mujer** — no migration: approved claim `sello-empresa-mujer` («Sello Empresa Mujer · ChileCompra», text badge, no official logo) rendered above the «Proveedor inscrito en» strip on the home page and /como-comprar/; verify it shows on the ChileProveedores record |
| §2.7.193 | 2026-11-10 | — | **Finanzas v3: Resumen · Cobrar · Pagar** — built on `feat/finanzas-v3`, not merged, not applied, nothing deployed; no migration. API: `GET /v2/workspace/finance/resumen` (caja 30/60/90, meta 3-layer stacked, indicadores, cobrar_hoy top-3, pedidos_estimados) added to `v2/finance/reads.py` + `routes.py`; all amounts `int`. Proxy: `/v2/workspace/finance/resumen` added to allowlist (`allowlist.ts`). `release_read_check.py`: `resumen` added to `CHECKED_PATTERNS` + `_READS`. Dashboard: Finanzas nav collapses from 6 to 3 tabs (Resumen · Cobrar · Pagar); `FINANZAS_LEGACY_REDIRECT` map in `crmRoute.ts` redirects old hashes (Mes, Por cobrar, Por pagar, Gastos, Financiamiento, Socios); 3 new pages — `FinanzasResumenPage` (caja grid, stacked bar meta, indicadores KPI row, cobrar hoy panel, socios `<details>` admin-only), `FinanzasCobrarPage` (wraps existing `PagosPage`), `FinanzasPagarPage` (Pedidos/Gastos toggle over existing pages + pedidos_estimados strip); 3 new API tests in `test_v2_finance_reads.py` (Decimal → int, JSON number safety); `allowlist.test.ts`: new «Finanzas v3» describe block |
| §2.7.194 | 2026-11-13 | — | **«En pausa hasta…» as a state of the case** — migrations `20261113100000_slice8_opportunity_pause.sql` (`crm.opportunity.paused_until` + `pause_reason`, both-or-neither check, partial index, backfill from the earliest open «Retomar: …» task of each open case) and `20261113110000_slice8_opportunity_pause_event.sql` (`opportunity.pause_set`); pgTAP `113_opportunity_pause.sql`. API command `POST /v2/commands/set-case-pause` (a day + a reason, or both null to resume; refuses an unchanged pause; cancels the case's legacy «Retomar» task with its `task.cancelled` event); proxy allowlist; the mail rules read the pause from the case (only a pause still ahead holds R17/R19). Dashboard: `pausedUntil`/`pauseReturned` from the state (a reminder task is no longer a pause), CaseMove / DecideCases / the case panel pause and resume through the command, Hoy shows a returned pause as «Vuelve de pausa · motivo» with Escribir · Abrir caso · Retomar ahora · Seguir en pausa 14 días. DOMAIN.md §7.18. (§2.7.193 is Finanzas v3, #903.) |
| §2.7.195 | 2026-11-11 | — | **People of a case — mail rule R21** (owner 2026-11-11): who writes on an open sales case (the senders of its linked emails, a forward's customer) and whom we write to from one of its emails (5 outside recipients or fewer, never a campaign copy) becomes a `quote_recipient` participant through the existing `add_case_sender_participant` step; own, Labdelivery and supplier/manufacturer domains and robot mailboxes never count. One action per (case, address), its own planning pass (`plan_case_people`), on the automatic timer; «Quitar» ends the participant (`participant.ended`) and the address is never added to that case again. Why: campaigns and the pause retake read a case's people, and cases known only by their institution got the 11-nov campaign. No migration |
| §2.7.196 | 2026-11-11 | — | **Hoy as a work queue** (owner 2026-11-11): one screen tall, no long scroll. Tabs Ahora · Mañana · Semana with the kind chips; on the left the list (an icon per channel: reply, quote, call / WhatsApp / mail by follow-up step, returned pause), on the right the chosen case inline — stage stepper with net amount and next step, an icon strip (Responder, Llamada, Recordar, Pausar, Ganada, Perdida, Más) whose form opens under it with one line saying what happens, and the drawer's tabs. «Siguiente →» walks the list; the old row shortcuts (no requiere respuesta, retomar, completar) sit behind «Atajos de Hoy». Dashboard only, no API change |
| §2.7.197 | 2026-11-11 | — | **Pipeline by urgency + one case panel** (owner 2026-11-11): an urgency strip (atrasados · esperan respuesta · para hoy · sin próximo paso · neto en riesgo; each filters), the board ordered «Más urgentes» by default from the same próximo paso Hoy uses (`urgency.ts` over `planNextSteps`), each card with a coloured edge and its next step, each column's overdue count; Ganada/Perdida folded until «Ver cerradas»; «Tablero · Lista» (Tarjetas, Cerradas, «Revisar casos abiertos», the count lines and the Bloqueadas/Pendientes/Al día filter removed). The case drawer is now Hoy's inline layout (stepper, icon tiles, tabs; «Reabrir» on a closed case; «Más → Cambiar estado»), and a tile opens only its own form under a header saying what it does. Dashboard only, no API change |
| §2.7.198 | 2026-11-11 | — | **Pipeline «Lista» as a sheet** (owner 2026-11-11): one row per case, twelve columns (Urgencia · Institución frozen, then Próximo paso, Vence, Neto, Estado, Cotización, Enviada, Último contacto, Producto, Contacto, Origen), a fixed header, every column sortable (most urgent first by default), a totals row under «Neto». Dashboard only, no API change |
| §2.7.199 | 2026-11-11 | — | **Every open case has a next step** (owner 2026-11-11): a quote sent or a follow-up written in the last two days now gets its next rhythm step (day 3, 7, 10, 15) projected instead of «Sin próximo paso»; a quotation whose newest revision is approved and unsent is today's «Enviar la cotización N» in Hoy and the Pipeline (an approved revision later replaced by a sent one does not count). Dashboard only, no API change |
| §2.7.200 | 2026-11-13 | — | **Follow-ups stay in Hoy until done** (owner 2026-11-13): a sent quote's follow-up shows in Hoy from day 3 after OrigenLab's last touch and stays until an email or a call that reached the client restarts the clock (was: only on the exact day 3, 7, 10 or 15, so a case nobody acted on that day — or whose day fell on a weekend — vanished until the next step, and after day 15 for good; 20 silent quotes were hidden on 12 Nov). The traffic-light step and the day-45 «cerrar con motivo» hint are unchanged; «Todo al día» previews only follow-ups under day 3. Dashboard only, no API change |
| §2.7.201 | 2026-11-13 | — | **3D scenes draw only when something moves** (owner 2026-11-13, visitors said their computers slowed down): a model page's 3D scene used to redraw 60 times a second for as long as it was on screen (idle sway, ~300–400 WebGL draw calls/s on the UP200St page, untouched). Now it sways 6 s and stops on its last frame; scrolling, dragging, a camera move or switching the equipment on wakes it; an equipment left running redraws at ~20 fps. Resolution capped at 1.5× (was 2×; 1.25× on phones and the medium tier), shadow map 1024 (was 2048). Measured on the built site, untouched: 0 draw calls/s after 8 s (was ~360). Website only |
| §2.7.202 | 2026-11-16 | — | **A closed case holds no pause and no stale task; the worker cleans its own queue** (owner 2026-11-16, after a health check found a lost case still paused, four closed cases with open follow-ups, 14 pauses stored twice, 23 queue jobs stuck in «doing» since October and 8,053 old failed jobs). API: closing a case (`advance-case-stage` to lost/abandoned, `record-case-won`) now clears its pause (`opportunity.pause_set` to null) and cancels its open tasks (`task.cancelled` each) in the same transaction; a win cancels only «Seguimiento …»/«Retomar: …» tasks and keeps any delivery task. Worker: a daily `queue_housekeeping` job (08:15 UTC, triage queue) marks jobs of workers with no heartbeat for an hour as failed and deletes finished jobs older than 14 days. No migration. The existing leftovers were cleaned by owner scripts the same day |
| §2.7.203 | 2026-11-16 | — | **Our closing email pauses the case — rule R22** (owner 2026-11-16): the worker's triage reads OrigenLab's own sent emails for a closing note («lo dejo en pausa», «quedo atenta para cuando…», «lo retomamos en marzo», «no le volveré a escribir»; plain phrases on the new part of the email, quoted client text cut, ordinary sign-offs never match) and the day it names, stored as `message_triage` / `outbound_intent:v1` (no migration). Rule R22 (automatic) then sets the case «En pausa» until that day, else 30 days after the email — only our email of the last 14 days, on exactly one open case not already paused, when the client has not written since; reason «Cliente lo evaluará». «Quitar» ends the pause unless a person changed it since. Listed in Operaciones → Reglas and «Hecho automáticamente». Worker + API + dashboard, no migration |
| §2.7.204 | 2026-11-16 | — | **«Borrador listo» in Hoy** (owner 2026-11-16): a follow-up row in Hoy says «Borrador listo» (or «N borradores listos»), linking to the Gmail thread, when a reply draft already waits in contacto@ on one of that open case's threads — the follow-up is written, it only needs sending. New `GET /v2/workspace/pipeline/drafts` (proxy-allowlisted, GET-only) reads draft and thread ids only — never a subject or body — with the existing «Enviar prueba» token (gmail.compose), cached 60 s; Gmail failing keeps the last list, no token means no badge. API + proxy + dashboard, no migration, no new secret |
| §2.7.205 | 2026-11-18 | — | **«Ventas › Seguimiento» + encargado / próximo contacto** — Migration `20261118100000_slice8_opportunity_follow_up.sql` (`crm.opportunity.follow_up_operator_id` + `follow_up_channel`; event `opportunity.follow_up_set`). API `POST /v2/commands/set-case-follow-up` (proxy allowlisted); pipeline cards carry `follow_up`, the contact's phone, call counts and the last call; `/auth/profiles` carries `key`. Dashboard: tab «Ventas › Seguimiento» (`#/ventas/seguimiento`), the Encargado / Próximo contacto pickers and «Ver en Seguimiento» in Hoy. Carries a migration (apply before the API release) |
| §2.7.206 | 2026-11-19 | — | **Seguimiento QA fixes** — no migration. One próximo-contacto rule on every screen (dashboard `nextContact`: earliest pending «Seguimiento …» reminder, else earliest task, else the pause day); API `next_action` prefers the «Seguimiento …» reminder. Pipeline cards carry `recent_notes` (three newest notes and calls per case, one windowed read; pipeline bound 20 statements); a participant created from an email address alone resolves to the person who later owns that address (name and phone on the card). Dashboard: the sheet fits ≥1280 px (cards below), phone cards with encargado, canal, tel/WhatsApp and guion, bulk assign, «Modo llamadas», undo for «Ya no sigue» and «Pausar», latest notes on the row, `?caso=` opens the case. Retest fixes (dashboard only): Hoy shows the channel Seguimiento shows (`nextContactChannel`: chosen, else a call with a phone, else email) and counts «sin toque» from any logged call; a pause whose day is past yields to the follow-up due today and reads «Volvió de pausa»; a close no longer re-cancels tasks the API already cancelled, so «Deshacer» shows after every close and after «Pausar» from the case panel (`caseUndo`); the «⋯» menu is a portal that opens upward when needed; WhatsApp only for Chilean mobiles; the search clears on leaving the tab; 44 px tap targets on phones (`.tap-44`) |
| §2.7.207 | 2026-11-22 | — | **Proxy + web form audit fixes** — no migration. `dashboard-proxy`: a POST or `/v2/*` request without `__Host-origenlab_session` gets 401 `session_required` before the body is buffered (exempt: `/auth/*`, `/health`, the public `origenlab.cl/api/web/*` and `/api/stats/*`); the CORS layer and OPTIONS are gone (405), upstream `Access-Control-*` headers are stripped; stats proxy mode deleted (only `POST /api/stats/event`); the stats read uses the shared cookie filter. Web form: `render_at` is required in the Worker (400) and the API (422), so the no-JS form of §2.7.187 no longer submits (noscript points to contacto@); the API drops the unused `hp` honeypot and prunes `per_address`. Optional Cloudflare Turnstile: off until the owner sets the site key (`apps/web/src/data/turnstile.mjs`) and then `wrangler secret put TURNSTILE_SECRET_KEY` (steps in `apps/dashboard-proxy/README.md`). The anonymous `make smoke` now sees 401 on `/v2` routes; use `OL_SMOKE_SESSION` to tell deployed from not deployed |
| §2.7.208 | 2026-11-22 | — | **API + database audit fixes** — **carries migration `20261122100000_slice9_audit_fixes.sql`** (87 files; no table, policy, function or foreign key added; pgTAP `117_audit_fixes.sql`). Finanzas writes work: aggregate kinds `expense`, `supplier_order`, `monthly_target`, `partner_rule` and their six events were missing from the `crm.domain_event` checks, so all four commands failed; `crm.monthly_target` / `crm.partner_rule` gain a uuid `aggregate_id`. `crm.expense` / `crm.supplier_order` gain `version`: `upsert-expense` / `upsert-supplier-order` updates need `expected_version` (409 `stale_version`); a CLP order states `amount_clp`. Partner columns and `paid_by` values are generic (`partner_a`/`partner_b`), the rent default is gone; the API JSON keeps the dashboard's names (`finance/partners.py`). Voiding an approved revision clears the supersession it recorded (event `quote_revision.supersession_cleared`). `crm.note_guard` repoints a note only along a person merge. `platform.model_usage` accepts `triage`, `case_pick`, `subject_memory`, `quote_read`. API: sales chart month fix, «Margen del mes» from the engine's economics (unknown on missing costs), cash forecast skips prepaid orders, one invoice-balance formula (`invoices/balance.py`) so a nota de débito after «Pagada» is owed again, viewer redaction masks Chilean phones in free text, `JwksVerifier` and `ORIGENLAB_V2_JWKS_URL` removed. Built on `fix/audit-api-db`, not merged, not applied |
| §2.7.209 | 2026-11-22 | — | **A Cotizador quote no longer leaves the client's open case behind** (owner 2026-11-22, after three pairs of cases for one client: a request waiting in «Cotizar» while its quote went out from a case «+ Cliente nuevo» opened beside it). API, no migration, no new route: `create-quote` with a new client typed with an address that is already one of an open case's people quotes on that case (one is used, several are asked, `new_case` still opens one; the case's institution is kept, the typed name registered only when the case has none). Mail rule **R23** (automatic): once R16 records the quote of a case the Cotizador opened as sent, the recipient's one other open request (lead → qualified, not paused) with no approved or sent quote, of the same institution, none, or the case's institution being the name typed there, is closed as «Duplicado: …»; the email is not linked there; «Quitar» in «Hecho automáticamente» reopens it. A quote is never moved between cases (that needs a new event type, i.e. a migration), so two cases that both sent quotes stay as they are |
| §2.7.210 | 2026-11-22 | — | **Worker + email audit fixes** — no migration of its own; **needs migration `20261122100000` (§2.7.208) applied first** (model_usage features). Campaign send: only a Gmail 4xx resolves a send `failed`; a timeout, network error or 5xx stays `in_flight` and stops the batch (no double send); the token is refreshed before a `--live` batch; campaign mail carries `List-Unsubscribe: <mailto:contacto@origenlab.cl?subject=baja>`. Release check: `hosted_smoke` requires a recent mailbox sync (`require_capture=True`), so a revoked Gmail consent alarms. Worker: triage takes a per-message advisory lock (no double run); triage, case pick, subject memory and quote reading are capped and recorded in `platform.model_usage` (`ORIGENLAB_WORKER_{TRIAGE,CASE_PICK,SUBJECT_MEMORY,QUOTE_READ}_CAP_USD`, defaults 60/20/10/20 US$ a month, docs/OPERATIONS.md §8.11–8.12); Anthropic clients use `max_retries=0`; quote reading reads at most 3 PDFs a run; prospect scoring uses the worker key and stores nothing on a failed call; a triage or capture config error idles that child instead of stopping capture; a bare «baja» subject in Spam is captured. Deleted: `email-pipeline/outbound_v2` (1,297 lines, no caller) |
| §2.7.211 | 2026-11-22 | — | **Dashboard audit fixes** (branch `fix/audit-dashboard`, not merged, nothing deployed) — dashboard only, no migration, no API change. Hoy reads its clock again on each pipeline answer, at local midnight and when the tab returns on another day (`useTodayClock`); the header, the week strip, «Para hoy» and the goal strip share one plan and one «Mi cola» / «Todo el equipo» scope (the strip now counts that plan, so it follows the scope); week days are calendar days named from their own date. A paused case's tasks from before the pause are not «Vencida» (`livePauseFilter` in `today.ts`, applied to every Hoy list); the drawer's follow-up chip shows only when the próximo contacto is a reminder or the rhythm. Every day count is local calendar days (`localDaysBetween`). Rule change: Seguimiento «Atrasado» is the próximo contacto's day gone by (`SegRow.next`), three days without a touch only for a case with none — a case due today by the rhythm is «Toca hoy», not «Atrasado». A retry after a dropped connection or a 5xx keeps its idempotency key (`keyAfterFailure`). A superseded read no longer writes the page memory. Tests run on America/Santiago unless `TZ` is set. ~1,700 lines of unused code removed |
| §2.7.212 | 2026-11-23 | — | **Seguimiento step = follow-ups sent** (branch `fix/seguimiento-step-by-touches`, not merged) — no migration. The rhythm step was the days since our last email, so every follow-up reset it to «Seguimiento 1 de 3» and an unanswered case was chased every 3 days forever. The API's `last_contact.outbound.sent_times` lists every email of ours on the case's threads; the step is the follow-ups sent since the quote or the client's last email, plus a call that reached the client (`followUpsSent`, `today.ts`): 1 correo, 2 llamada, 3 WhatsApp, 4 «Último correo». After the 4th no more chasing; `CLOSE_AFTER_DAYS` = 14 days later with no answer Hoy shows «Cerrar · sin respuesta» (the operator closes; no automatic close). One label everywhere (Hoy, drawer, agenda, board: «Seguimiento N de 3» / «Último correo»); the «N d sin toque» badge counts calendar days like the rule. An older API without `sent_times` keeps the day rhythm |
| §2.7.213 | 2026-11-23 | — | **Seguimiento gaps** (branch `fix/seguimiento-gaps`, not merged) — **carries migration `20261123100000_slice9_note_call_whatsapp.sql`** (the `note_call_outcome_check` list gains `whatsapp`; pgTAP `118_note_call_whatsapp.sql`). A «WhatsApp enviado» is logged like a call and counts as a touch (rhythm step 3 moves on); it is left out of the calls-per-day counts. Our email sent only to OrigenLab or registered suppliers/manufacturers, and a supplier's answer, are not contact with the client (`last_contacts`). Channel default (owner 2026-11-23, «primero correo, después teléfono»): steps 1 and 4 by email, 2 and 3 by phone when there is one (`stepChannel`); a channel chosen in Seguimiento still wins. Hoy: two cases due for the same person are one row («+1 caso de la misma persona», «También: …»); a follow-up with a Gmail draft says «Borrador listo — falta enviar» in the list, and a draft written on a quote revision's own thread is now found (`case_drafts.CASE_THREADS_SQL`). Closing after the last email stays manual (owner 2026-11-23) |
| §2.7.214 | 2026-11-24 | — | **Seguimiento «Sin respuesta» reads the conversation** (branch `fix/seguimiento-days-read-replies`, not merged) — dashboard only, no migration, no API change. The pill, its tone and the «Días sin respuesta» order counted from the quote's own date, so a client who had written read «56 d sin respuesta» (27 of 66 open quoted cases on 2026-11-23). `SegRow.answer` (`answerOf`) reads the Pipeline's `lastTouch` and Hoy's `callTouch`: «Respondió 17 nov» when the client wrote and awaits ours (sorted last), «Escribió 16 nov» when they wrote and needed no reply (R18 `no_reply`; still counted and toned), else the days since our last email, a call that reached the client, or the quote; a newer revision still in the Cotizador no longer reads «0 d». The last-touch line no longer calls every email «automático». An unreadable date reads «0 d» / «—» instead of «NaN d» or a blank sheet. |
| §2.7.215 | 2026-11-25 | — | **R16 sends a Cotizador quote on the same client's thread, and a case with no institution** (branch `fix/r16-same-client-thread`, not merged) — API only, no migration. R16 left the email to a person when the thread held another open case none of the PDFs named; that case, or the case the email is already linked to, being the same client (the institution of one of the PDFs' cases, or a person the email went to) no longer blocks (production 2026-11-13 and 11-24: a new request on the older quote's thread, quoted from a second case). A case with no confirmed requesting institution (a Cotizador case for a free-mail client) had its whole action refused with `stage_requires_a_confirmed_requesting_institution`; its revision is now sent; for one free-mail recipient R16 names a «persona natural» («<name> (particular)») and the case reaches «Enviada», otherwise it walks only to «Calificando». R23 also closes a waiting request the quote's email answered on the request's own thread. |
| §2.7.216 | 2026-11-25 | — | **A case's contact known only by its address no longer reads «Sin contacto»** (branch `fix/pipeline-contact-address-only`, not merged) — API only, no migration. R7 and R21 add whoever writes on a case, or whom we write to from it, as a participant by address alone when no person owns it yet; the pipeline read joined `crm.person` and dropped them, so on the 2026-11-23 replica 43 of 67 open quoted cases had only such participants and 29 cards read «Sin contacto». When the case has no CRM person, no quote recipient and no web-form visitor, the card's contact is now that address (`gmail_recipient`, still «Sin persona de contacto guardada en el CRM», still listed in «Personas › Destinatarios»). Phones stay with persons: an address-only contact has none until someone saves one. Second commit (owner 2026-11-25): the contact is whoever wrote last on the case (a saved person when the address is theirs, else that address), shown by the name the case's mail carries, not the bare address; a robot's notice (`…noreply@`, Gemini's notes) is no longer the client writing (`is_automatic_mail`), which also stops it reading as «Respondió». On the replica: 32 of 67 open quoted cases' contacts changed. |
| §2.7.217 | 2026-11-25 | — | **Seguimiento: one row per client conversation** (branch `fix/seguimiento-one-row-per-thread`, not merged) — dashboard only, no migration. Two open cases of one client on the same email thread (our newest email is the same message) showed as two rows reading the same mail, and «En seguimiento» added both amounts (5 pairs on the 2026-11-23 replica). They are one row now, the case whose quote went out last, «también <quote>» naming the others; the amount is the row's own. A paused case never leads the row, so its sibling stays in sight. Hoy already showed one row per person. |
| §2.7.218 | 2026-11-25 | — | **R17 reads a reply that came in during a pause** (branch `fix/r17-reply-after-pause`, not merged) — API only, no migration. R17 never moves a paused case, and reads replies of the last 14 days, so a client who answered while the case was paused left it in «Enviada» for good once the pause ended after the window (production: a 2026-10-14 reply, pause to 11-05). The rules' case read now carries the day a past pause ended (`pause_ended`), and a reply sent before that day is read however old (owner 2026-11-25). Second commit: a reply linked to no case on a thread whose open cases are all one client's moves every one of them in «Enviada» to «Conversación», one step each, no window; «Quitar» walks each back; a pass moves a case once. On the 2026-11-23 replica the first pass moves four cases of three clients. |
| §2.7.219 | 2026-11-25 | — | **Phone from the client's own signature, «por confirmar»** (branch `feat/phone-from-signature`, on top of `fix/pipeline-contact-address-only`, not merged) — API only, no migration, nothing written. When the CRM has no phone for a case's contact, the pipeline offers the newest phone their own signature states (the triage's `people:v1` reading, 8–15 digits), `phone_confirmed: false`, which Seguimiento already shows «por confirmar»; one statement with the saved phones (the pipeline's statement budget). On the 2026-11-23 replica, cases with a sent quote and a phone go from 10 to 17 of 66. Readings exist only for mail since the people reading shipped (2026-10-29): the 90-day `people-backfill` (pending the owner, §2.7.164) fills older contacts. Saving phones automatically is not built: it would ride on the people rules, off until `ORIGENLAB_V2_AUTO_PEOPLE_ENABLED`. |
| §2.7.220 | 2026-11-25 | — | **«Atascados» in Hoy: a step a rule should have taken and did not** (branch `feat/stuck-cases-on-server`, not merged) — API + dashboard, no migration, nothing written. The pipeline read adds four `stuck_*` attention codes (owner `person`, «Pendiente»), computed on every load: a Cotizador PDF already emailed but the revision not `sent` (one extra column on the revisions read, no new statement); approved over 2 days ago and never sent; a sent quote with the case still «Solicitada»; the client wrote over 2 days ago after the newest quote (not R18 `no_reply`, not paused) with the case still «Enviada». Hoy lists them first in a red «N casos atascados» block, each opening its case. Owner 2026-11-25: three emailed quotes sat in «Solicitada» for days and nothing said so. On the 2026-11-23 replica: one case (a quote sent through Mercado Público). |
| §2.7.221 | 2026-11-25 | — | **Per-line «Dcto. %» in the Cotizador** (branch `feat/quote-line-discount`, not merged) — migration `20261125100000_slice9_quote_line_discount.sql` (two nullable `crm.quote_line` columns, `discount_pct` and `list_unit_price_qc`, with checks; no grant or policy change), API + dashboard. An item line takes a discount; `unit_price_qc`/`line_total_qc` stay the charged amounts, the revision's `subtotal` is now the list total and `discount_total` the amount off (`tax_base` = neto charged). The editor shows «Dcto. %» and the final price, the totals add «Subtotal» / «Descuento», and the PDF prints list price, «Dcto. N %» and final price only on discounted lines. A quote with no discount computes and prints as before. |
| §2.7.222 | 2026-11-26 | — | **USD quotes in the Cotizador** (branch `feat/quote-usd`, not merged) — migration `20261126100000_slice9_quote_currency_rate.sql` (three nullable `crm.quote_revision` columns, `quote_fx_rate`, `quote_fx_as_of`, `quote_fx_source`, with checks; no grant or policy change), API + dashboard. «Moneda» CLP/USD next to «Sin IVA»; a USD quote is priced in pesos, converted at the frozen USD rate and printed in US$ to the cent, «Sin IVA» by default. CLP quotes compute and print as before. |
| §2.7.223 | 2026-11-29 | — | **Two «atascados» fixes in the mail rules** (branch `fix/rules-stuck-oc-webform`) — API only, no migration. (1) A case closed as abandoned (a duplicate, a request closed for the case that quoted it) no longer competes with an open case on the same thread, so R5 marks the open case won from a purchase order instead of proposing «2 casos»; an open + won pair still asks a human. (2) R17 reads a web-form submission (contacto@ to itself, visitor in Reply-To) as the visitor's reply, as the stuck detector already did, so a form sent again after the quote moves the case to «Conversación». |
| §2.7.224 | 2026-11-30 | — | **R5 reads a purchase order sent in a new email** (branch `fix/r5-po-on-new-thread`) — API only, no migration. A purchase order that arrives in its own Gmail thread and names the quote of exactly one open case (in its PDF or its text) now becomes the R5 «ganada» action on that case, waiting for «Aplicar» like every win; before, R2 only linked it and the case sat unwon (production 2026-11-24). From free mail, or when the case's live quote is not the one the order names, it is a proposal instead. A named won case is still only linked; a lost one stays unlinked for review. |
| §2.7.225 | 2026-12-03 | — | **«Subir CSV de compras del SII» in Finanzas › Gastos** (branch `feat/gastos-compras-csv`, **live 2026-12-03, #960**, e2a2db44; nothing deployed) — **no migration**. `POST /v2/commands/import-sii-purchases` (multipart, `Deciding` + `Idempotency-Key`, 2 MiB, also in the proxy allowlist) reads an SII «Registro de Compras» detail CSV and writes one `crm.expense` per new document (`source='sii_purchase'`, `external_ref='<tipo>:<rut>:<folio>'`, `month` = first day of `Fecha Docto`, `amount_clp` = `Monto Total`); a ref already on record adds nothing, so re-uploading adds nothing. Notas de crédito (61), totals ≤ 0 and repeats in the file are skipped and reported. Category by a keyword table in `v2/finance/sii_compras.py` (arriendo, software, servidores, teléfono, contador; else `otros` — the CHECK has no freight category); suppliers that look like goods for resale stay `otros` and are listed in `resale_candidates` and marked «posible reventa» in the notes. The Gastos totals do not yet exclude them. |
| §2.7.226 | 2026-12-03 | — | **«Deshacer ganada»** (live 2026-12-03, #961, `3689252b`, migration applied) — an admin takes a person's win back to the stage it came from, with a reason, unless a factura exists. **Carried migration `20261203100000_slice9_undo_case_win.sql`** (the stage guard gains one declared exception, `origenlab.case_win_undo`; no table; 91 migrations). `POST /v2/commands/undo-case-win` (admin only, 409 `case_has_invoice`), a proxy allowlist entry, the drawer's «Más → Deshacer ganada»; pgTAP `119_undo_case_win.sql`. |
| §2.7.227 | 2026-12-03 | — | **«Eliminar» an expense in Finanzas › Gastos** (**live 2026-12-04, #962**, `38131bc1`, migration applied) — a gasto can be removed (never deleted) with a required reason: for supplier invoices imported from the SII CSV that are goods for resale. **Carries migration `20261203200000_slice9_expense_removal.sql`** (`crm.expense.removed_at` / `removed_by_operator_id` / `remove_reason`, all-or-none CHECK; event type `expense.removed`; 92 migrations). `POST /v2/commands/remove-expense` (409 `expense_removed`, `stale_version`), a proxy allowlist entry; Gastos list, month totals and caja leave removed rows out; re-uploading the CSV does not bring one back; pgTAP `120_expense_removal.sql`. |
| §2.7.228 | 2026-12-04 | — | **«Calendario» de cobros in Finanzas** (branch `feat/calendario-cobros`, built, not merged, not applied) — when each cobro and pago is expected, week by week: open facturas due 30 days after issue (50 % at issue when the case's terms carry an advance and nothing is paid), won cases without a factura dated from the case's estimated delivery, unpaid supplier orders on their order day, overdue apart. **Carries migration `20261204100000_slice9_case_payment_terms.sql`** (`crm.opportunity.payment_terms` + `expected_delivery_on`, event `opportunity.payment_terms_set`; no table; 92 migrations if it merges alone). `POST /v2/commands/set-case-payment-terms`, `GET /v2/workspace/finance/calendario`, two proxy allowlist entries, the «Calendario» tab and the drawer's «Condición de pago»; pgTAP `121_case_payment_terms.sql`. |
| §2.7.229 | 2026-12-04 | — | **«Meta del mes» counts sales won, and «Confirmar pago» saves the payment date** (**live 2026-12-04, #964**, `5615decc`, no migration) — `GET /v2/workspace/finance/resumen` adds `meta.ganado_mes_neto` / `ganado_mes_count` and a `ganado_mes` list: the won revision's `tax_base` (CLP quotes) of cases with `stage = 'won'` and `closed_at` in the Santiago month; `facturado_net` stays as its own figure. «Finanzas › Resumen» and the Hoy goal tile show «Ganado en <mes>: $X de $Y» with «facturado $Z» beside it; the tile reads the API (the browser formula `soldThisMonth` is gone). The «Pedidos estimados» form sends `paid_on` (default today, clearable). |
| §2.7.230 | 2026-12-05 | — | **«IVA del mes» — Finanzas › Contabilidad** (**live 2026-12-04, #965**, `ba0347ee`, migration applied) — the F29 each month: IVA ventas − IVA compras − remanente, due on the 20th of the next month. **Carries migration `20261205100000_slice9_purchase_register_tax_period.sql`** (`crm.purchase_document` #77, every document of the SII purchase register incl. goods, freight, 914 and notas de crédito with its IVA recuperable and a classification; `crm.tax_period` #78, one row per month: PPM, F29 total, the payment; events `purchase_document.imported`, `tax_period.recorded`; 2 tables, 5 policies, 4 foreign keys; 94 migrations if it merges alone). The Gastos CSV import still creates `crm.expense` only for operating rows (Gastos unchanged) and now also stores every document, idempotently. `GET /v2/workspace/finance/iva`, `POST /v2/commands/record-tax-period` (Deciding, `Idempotency-Key`, `expected_version` on an update), the two proxy allowlist entries, the «Contabilidad» tab (IVA del mes table, headline, «Registrar F29» drawer); pgTAP `122_purchase_register_tax_period.sql`. No IPC reajuste of the remanente. Purchase documents already imported before this migration are stored when their CSV is uploaded again. |
| §2.7.231 | 2026-12-04 | — | **«Ficha de la venta» — Finanzas › Contabilidad › Ventas** (**live 2026-12-04, #966**, `c751bd2e`, no migration) — what one won sale really leaves and who gets what: ganancia real = venta neta − costo neto − reserva de renta (PPM rate of the latest `crm.tax_period` that has one × venta neta; none → 0 and «sin tasa PPM registrada»); IVA is never profit. Cost = the case's `crm.supplier_order`s (CLP taken with IVA and netted /1.19, foreign currency net) else its linked `crm.purchase_document`s («costo real»), else the quote's own estimate when every line has a cost («costo estimado»). Sebastián gets the capital (everything paid to suppliers) plus `crm.partner_rule.split_pct` (default 50 %) of the ganancia, Tatiana the rest. `GET /v2/workspace/finance/venta/<uuid>` (404 unknown case, 409 not won) and `GET /v2/workspace/finance/ventas` (last 90 days) in `finance/venta.py`, two proxy allowlist entries; dashboard «Ficha de la venta» (`#/finanzas/venta/<id>`, linked from a won case's drawer) and the «Ventas» list under «IVA del mes». Also: the flaky `topbarLinks` Seguimiento test waits 5 s, and the stale «Desde ahora: las fechas de pago anteriores al 5 nov…» caption is gone from Resumen |
| §2.7.232 | 2026-12-04 | — | **«Pronóstico por mes» in Finanzas › Calendario** (**live 2026-12-04, #967**, **no migration**) — the Calendario now also lists the IVA to the SII (the month's estimate, on the 20th of the next month; a month with `paid_on` in `crm.tax_period` is not repeated; future months project the débito of won cases not yet invoiced less the IVA of the estimated import costs) and `costo_estimado` for won cases (last 60 days) with no supplier order and no purchase document: product cost as is + import costs × 1.19 (IVA only on imports), out on the win day, only when every quote line has a cost (others are counted as a warning). The header sums the window with overdue included (`totals`). `GET /v2/workspace/finance/pronostico` (this month + 3: entra, sale to suppliers, IVA, saldo, saldo acumulado; capital Sebastián = deepest point below 0 of the running balance from 0, the day it first goes negative, and the day it recovers), one proxy allowlist entry, `release_read_check.py`; dashboard section «Pronóstico por mes» with the «Sebastián necesita poner ~$X antes del …» headline. |
| §2.7.233 | 2026-12-04 | — | **«Reparto del mes» — Finanzas › Contabilidad** (**live 2026-12-04, #968**, `fb3a3c1e`, no migration) — `GET /v2/workspace/finance/reparto?month=YYYY-MM` (`finance/reparto.py`, proxy allowlist + `release_read_check.py`): on a cash basis, each payment received in the month counts its share of its sale's ficha (§2.7.231) — capital to Sebastián, IVA, reserva, ganancia; `crm.expense` of the month are subtracted (company-paid and partner-paid; the rent × `arriendo_pct_empresa`, 0 read as unset = 100 %; partner-paid ones are reimbursed to that partner); a repartir = ganancia − gastos, split by `split_pct`. Payments with no case or no ficha are listed «sin ficha», not split. Dashboard: «Reparto del mes» in Contabilidad with a month selector, and the Resumen «Lo que queda para socios» card now shows this month's headline; dead `computeApartir` removed. |
| §2.7.234 | 2026-12-06 | — | **«Importaciones» — Finanzas › Contabilidad** (branch `feat/importaciones`, built, **not merged, not applied**) — which sale each import cost belongs to. **Carries migration `20261206100000_slice9_purchase_allocation.sql`** (`crm.purchase_allocation` #79: share of a purchase document assigned to a case, soft removal, sum ≤ 1 checked by the command; events `purchase_allocation.added` / `.removed`; 75 tables, 257 policies, 217 foreign keys, 95 migrations; pgTAP `123_purchase_allocation.sql`). `POST /v2/commands/allocate-purchase` (replaces a document's live allocations) and `remove-purchase-allocation` (`Deciding` + `Idempotency-Key`), `GET /v2/workspace/finance/importaciones` (envíos = a DIN plus freight dated −10 to +20 days from it, landing cost vs the quotes' estimated import costs), proxy allowlist (2 POST + 1 GET) and `release_read_check.py`. The ficha (`finance/venta.py`) counts each case's allocated share of the documents (a DIN's neto only when the case has no supplier order; its IVA always) and values a USD/EUR supplier order without typed pesos at the dólar observado of its paid day (`catalog.fx_rate`, «dólar del día», or the latest one marked estimated with a warning). Dashboard: Contabilidad › «Importaciones» cards with «Asignar a ventas». |
| §2.7.235 | 2026-12-06 | — | **«OCs» — Finanzas › OCs** (branch `feat/ocs-finanzas`, built, **not merged, not applied**) — one row per won case with the client's OC and our order to the supplier, each with «Ver» / «Descargar», and «Adjuntar pedido a proveedor» (upload). **Carries migration `20261207100000_slice9_supplier_order_documents.sql`** (widens `opportunity_document_kind_check` to `purchase_order`, `tender_annex`, `supplier_order`; no new table; 96 migrations; pgTAP `092_case_documents.sql`). `attach-case-document` / `-from-email` take an optional `kind` (default `purchase_order`); `GET /v2/workspace/finance/ocs` (`finance/ocs.py`, proxy allowlist); the case card's `documents` leave out supplier orders. No OCR, no link to `crm.supplier_order`. |
| §2.7.236 | 2026-12-06 | — | **«Quién hace qué» + Calendario por mes — Finanzas** (branch `feat/quien-hace-que`, built, **not merged**, **no migration**) — a block on top of every Finanzas tab: Sebastián's unpaid supplier orders (total and earliest day as the headline, «Te vuelve» from the forecast's capital and the cobros of those cases) and Tatiana's facturas to emit, IVA giros (overdue plus the next) and overdue cobros; overdue first, each line links to the page where it is acted on, «Nada pendiente» when empty. One read, `GET /v2/workspace/finance/quien-hace-que` (`finance/quien.py`, reuses `calendario.all_movements` / `pronostico`, no new money formula; proxy allowlist + `release_read_check.py`). The Calendario is now a month grid (prev/next, today marked, chips by type with who acts, estimated ones dashed, day totals, month strip entra / sale / IVA / saldo, day detail) with the week list kept for phones (< 640 px) and as a «Lista» toggle. No notifications, no Hoy change, no editing from the calendar |
| §2.7.237 | 2026-12-08 | — | **«Giros del SII» — Finanzas › Contabilidad / Quién hace qué** (branch `feat/giros-sii`, built, **not merged**; **carries migration `20261208100000_slice9_tax_giro.sql`**: `crm.tax_giro` #80, one row per SII giro folio, api select/insert/update, never deleted; events `tax_giro.recorded` / `.closed`; 1 table, 3 policies, 0 foreign keys; 97 migrations if it merges alone) — the SII's real giros (folio, due date, balance) replace the IVA estimate: `POST /v2/commands/import-sii-giros` (Deciding, `Idempotency-Key`; `{note, read_on, giros: [{folio, period «YYYY-MM», form, issued_on, due_on, balance}]}` = the full list of vigentes; upserts, closes the unlisted, refuses an older `read_on`, empty list valid; proxy allowlist entry). `calendario.iva_movements` lists each vigente giro and produces no estimate for any period up to the newest giro period read; Quién hace qué, Calendario and Pronóstico share it; with no giro ever imported the reads are unchanged. IVA page: «Giros vigentes» list. The robot itself lives outside the repo; no paying, no F29 reading; pgTAP `124_tax_giro.sql` |
| §2.7.238 | 2026-12-07 | — | **Finanzas rediseño PR 1: shell + «Hoy»** (branch `feat/finanzas-hoy`, built, **not merged**, **no migration**; based on `feat/giros-sii`) — Finanzas has four tabs (Hoy · Ventas · Impuestos · Movimientos); old routes redirect (resumen→hoy, ocs→ventas, contabilidad→impuestos, calendario/cobrar/pagar and the old por-cobrar/gastos/por-pagar→movimientos[/cobrar\|/pagar]). «Hoy» = «Datos al día» (SII last read from the import-sii-purchases / import-invoices / import-sii-giros command receipts; banco and DHL «sin conectar»), «Resumen de plata» (90-day cash step line with the confirmed-only balance dotted, 30/60/90 cells, the month goal as facturado + ganado sin facturar with per-sale rows, negociación apart, «Cambiar meta»), «Qué hacer hoy» (Sebastián: unpaid supplier orders grouped by supplier and day, «Transferir»; Tatiana: SII giros, «Y además le deben», «Cobrar») and «Revisión del contador» (nine fixed controls, `finance/contador.py`). One read, `GET /v2/workspace/finance/hoy` (`finance/hoy.py`; proxy allowlist + `release_read_check.py`), which **replaces** `quien-hace-que` (`quien.py`, `QuienHaceQue.tsx` and its allowlist entry removed); writes reuse `upsert-supplier-order` and `mark-invoice-paid`. **Bug fixed:** a factura that is the 50 % advance showed half its amount; `calendario.expected_movements` now owes every open factura in full (terms split only what is not invoiced yet). Ventas and Impuestos still show the OCs and Contabilidad pages; Movimientos holds Calendario with Cobrar and Pagar as sub-views. Old Resumen's «¿A quién cobrar hoy?» and «Lo que queda para socios» are gone (Hoy lists who owes; the reparto stays in Impuestos). No banco, no DHL, no TGR yet |
| §2.7.239 | 2026-12-09 | — | **Hoy: «Cuánto tiene que poner Sebastián» + «Ganancia del mes»** (branch `feat/hoy-inversion`, built, **not merged**, **no migration**) — the cash panel is reframed with the same line and numbers: the company has no cash of its own, so below zero is Sebastián's money invested, not a loss (title «¿Cuánto tiene que poner Sebastián y cuándo le vuelve?», headline from the lowest point and `low.recovers_on`, the hatched zone in the warn tone, cells say «Sebastián tiene puestos» / «Quedan libres»; red stays for real problems). New `money.ganancia` in `GET /v2/workspace/finance/hoy` (`finance/hoy.py` `ganancia_mes`, no second profit formula: the sum of the `venta.ficha` `ganancia_real` of the cases won this month, real cost vs the quote's estimate split, a sale with no cost listed in `sin_costo` and left out of the sum) shown under the goal panel with a per-sale disclosure |
| §2.7.240 | 2026-12-07 | — | **Finanzas rediseño PR 2: «Ventas»** (branch `feat/ventas-pipeline`, built, **not merged**, **no migration**, **no new route**) — the Ventas tab is one card per won sale (once) with the 7-step pipeline OC recibida → Pedido al proveedor → Pagado por Sebastián → Llegó → Facturado → Cobrado → Repartido (each hecho / parcial / siguiente / pendiente, with glyph and word), the single «Falta:» line, the amount with IVA, an «En curso / Terminadas» filter (default En curso; terminada = fully collected) and a link to the detail. `GET /v2/workspace/finance/ocs` now carries `steps`, `falta`, `terminada`, `total_con_iva`, `ganancia_real`, `cost_kind` per sale, from ONE pure function (`finance/ocs.py: pipeline`); money still comes from `venta.ficha` (cost lines gain a `kind` so the detail can split goods from freight and customs). «Repartido» is always «pendiente · sin dato»: nothing records a reparto per sale. A sale whose cost is SII purchase documents (no supplier-order row) counts as «Pedido» hecho («compra en el SII»), reads «Pagado» as «sin dato» (never the next step), and «Llegó» as hecho when fully invoiced (inferred). The ficha page became the sale detail: «Qué falta para avanzar», «La plata de esta venta» (a source chip on every figure), «Reparto de la ganancia» (estimated or final), «Camino de la venta», «Documentos» (Ver, Descargar, Adjuntar OC / pedido a proveedor, «Falta»); the old OCs-page actions all live there |
| §2.7.241 | 2026-12-07 | — | **«Monto según la OC» + reclasificar una compra** (branch `feat/monto-oc`, built, **not merged**, **carries a migration** `20261209100000_slice9_won_amount_reclassify.sql`, not applied) — `crm.opportunity.won_net_override` and `POST /v2/commands/set-won-amount`: a won case's amount comes from one definition (`v2/finance/won_amount.py`) used by goal, calendario, ficha, Hoy, reparto, resumen and the month margin; the quote's cost estimate scales with the OC; ficha and Ventas show «Cotizado · OC»; contador rules `facturas_sobre_lo_ganado` and `ventas_sin_monto` (a historical-import sale has no amount until it has an override; with one it is a CLP sale with real costs only). `POST /v2/commands/reclassify-purchase` (gasto / mercadería / flete) with a column-level UPDATE grant and policy on `crm.purchase_document`; Importaciones lists the gasto documents. Proxy allowlist +2; pgTAP `125`; pins: 98 migrations, 261 policies. |
| §2.7.242 | 2026-12-09 | — | **Reglas de Finanzas: «Marcar repartida», anticipo y IVA a apartar** (branch `feat/reglas-finanzas`, built, **not merged**, **carries a migration** `20261210100000_slice9_sale_distributed.sql`, not applied) — `crm.opportunity.distributed_on` and `POST /v2/commands/set-case-distributed`: step 7 «Repartido» of the Ventas pipeline is a recorded day (only a sale collected in full with a cost on record; undoable) that keeps what each partner took (`distributed_sebastian` / `distributed_tatiana`, from the ficha of that day), and a collected sale's next step is «Marcar la venta repartida»; the contador gains a twelfth control `ventas_sin_anticipo` (a sale at or above `crm.partner_rule.anticipo_min_net`, default $1.000.000 net, editable in Ajustes › regla de socios, won from 2026-12-07 without advance terms; warning only, the forecast is untouched); Hoy › «le deben» says how much of each cobro to set aside for the IVA (the cobro's share of the sale's IVA a pagar, as `reparto.py`; every open cobro, also of a sale won over 90 days ago). The 15 % fund is not built (owner: later). pgTAP `126_sale_distributed.sql`. |
| §2.7.243 | 2026-12-09 | — | **R5 runs by itself** (branch `fix/r5-automatic`) — API only, no migration. A purchase order that names one case's live quote (the plan's own `auto` verdict) now links the email and wins the case in the automatic pass, like R19; before, it waited for an admin's «Aplicar» and one order sat unapplied for five days, so the sale was missing from Finanzas. R5 proposals (no «OC…» attachment, two cases on the thread, free-mail sender, another live quote) still wait for a person. «Quitar» in «Hecho automáticamente» reopens the case. `AUTOMATIC_RULES` + its test. |
| §2.7.244 | 2026-12-09 | — | **The 50 % advance is the default payment term** (branch `feat/anticipo-y-convenios`) — API + dashboard, no migration. A case with no stored «Condición de pago» now reads as `anticipo_50_factura_30` instead of `factura_30` (`DEFAULT_PAYMENT_TERMS`, owner: the 50 % comes with the orden de compra). Finanzas › Hoy lists the advance under «Y además le deben» from the day the case was won, the cash calendar expects half at the OC, and `ventas_sin_anticipo` only reports sales a person set to 100 % a 30 días. `factura_30` is the exception recorded on the case. |
| §2.7.245 | 2026-12-09 | — | **A giro inside a TGR «convenio de pago»** (branch `feat/giros-convenio`, built, **not merged**, **carries a migration** `20261211100000_slice9_tax_giro_convenio.sql`, not applied) — `crm.tax_giro.convenio` (the TGR resolution number(s); null = not in a plan), set by `import-sii-giros` (field `convenio` per giro: omitted keeps, empty clears, text sets). Finanzas › Hoy lists such a giro quietly under «Pagar hoy al SII», leaves it out of `giros_total` (new `giros_convenio_total`), and the contador's `giros_vencidos` ignores it; the cash calendar and the IVA page still show it in full. |
| §2.7.246 | 2026-12-10 | — | **Finanzas answers in fewer database round trips** (branch `perf/finanzas-floor`) — API only, no migration, nothing to apply. The session check every request runs (`binding`, `operator_session`) and the single-statement Finanzas reads (settings, supplier orders) are one pipelined round trip each (`read_only_batch`: `begin read only`, timeout, query, `rollback`); the other reads open their transaction in one round trip instead of three (`read_only_transaction`); Resumen, Ventas/ficha, Calendario, IVA, OCs and Reparto batch their independent statements (`run_batch`); Reparto loads all the month's fichas at once instead of one connection per case; Hoy asks the database's day once. Hoy's own block of seven statements in `hoy.py` is left as it was. |
| §2.7.247 | 2026-12-10 | — | **«Anticipo recibido»** (branch `feat/anticipo-recibido`, built, **not merged**, **carries a migration** `20261212100000_slice9_advance_received.sql`, not applied) — `crm.opportunity.advance_received_on` / `advance_received_clp` (both null or both set, won case only), `POST /v2/commands/set-case-advance-received` (one `opportunity.advance_received_set` event), one `dashboard-proxy` allowlist entry; a received advance leaves «Y además le deben» (shown apart as «Anticipo recibido, falta emitir la factura», `tatiana.anticipos_recibidos`) and the calendar/forecast, and counts in the sale's `cobrado` as `max(paid facturas, advance)`; dashboard control on the sale page; pgTAP `128_advance_received.sql` |
| §2.7.248 | 2026-12-11 | — | **A purchase invoice for an order already counted adds no cost** (branch `fix/order-invoice-no-double-cost`). `venta._cost`: a local purchase invoice (`mercaderia` or unclassified) allocated to a sale that has a CLP supplier order from the same supplier (name match, case and spaces ignored) counts neto 0 and IVA 0 and says «factura del pedido: ya cuenta en el pedido» (a DIN with an order keeps its IVA; this invoice adds neither, the CLP order already holds both). Lets the SII invoices of a paid order be allocated without counting the cost twice. No migration. |
| §2.7.249 | 2026-12-11 | — | **Recorded advances count as money in the account** (branch `fix/sebastian-counts-received-advances`). `calendario.all_movements` adds one `en_cuenta` inflow today («Ya en la cuenta», «anticipo recibido el dd/mm») per won sale with `advance_received_clp` and no `distributed_on`, so recording a payment no longer raises Sebastián's capital in Hoy, Calendario and Pronóstico. Not a debt (no `invoice_id`: not in «le deben» nor «facturas vencidas»). Paid facturas still do not count (no bank balance yet; `shortcut:` comment). No migration. |
| §2.7.252 | 2026-12-15 | — | **«Finanzas desde cero» screens, steps 1-5** (branch `feat/finanzas-pantallas`, stacked on `feat/finanzas-desde-cero`, **not merged, not deployed**). `#/finanzas/mi-plata` is the new first tab of Finanzas: six-tab header (old pages only behind «Vista anterior»), «Descargar Excel», and **Mi plata** against `GET /v2/workspace/finance/mi-plata` (equation tiles, estimate, Entregas / Pagos / Tatiana tables, register, confirm, separar, edit, quitar and restore, documents), every button optimistic with rollback. Code in `apps/dashboard/src/crm/finanzas/nueva/`. **Gastos** (`#/finanzas/gastos`, step 2) reads `GET /v2/workspace/finance/gastos`: six columns, 40 px rows, sticky header and totals, filter chips, «pagó con» edited in the cell (`set-paid-by`), the paid-by equation, add/edit/remove a manual expense (`upsert-expense`, API categories), files per row, and «misma compra» (`link-order-document`). Step 3: one document viewer (PDF or image, prev/next, download, attach, remove with reason) and the Registro panel (global from the header, per row from «Historial»), on Gastos and Mi plata. Step 4: **Ventas** (`ocs` + `ventas`, OC chips open the case document), **Facturas** (de compra from `compras`; de venta not served by the API yet), **Impuestos** (`iva`: months and SII giros, read-only), **Calendario** (the existing calendar inside the new header). Step 5: one table renders cards below 640 px; «Pagó con» is only Sebastián or Tatiana (`empresa` from the API reads as «falta dato», one map in `gastosApi.ts`). Round 3-4 (backend merged): workarounds deleted (confirmed-only `figures`, `gastos.totals`, `case.org_name`, `por_caso.compra_clp`); Gastos headline is «Gastado» with Por pagar / Estimado / Aduana as filters, a «Pagado el» cell (`set-paid-on`), views Tabla / Por tipo / Por caso and a «Sin caso» chip; «Deshacer» toasts and «Restaurar» in Registro (`restore-expense`, `restore-finance-document`, `restore-purchase-allocation`); Separar reads `separar-candidatos`; Facturas › De venta reads `facturas-venta`; Impuestos attaches a comprobante to a giro (`tax_giro`). Round 5-6: Gastos headline «Plata que salió» with `estado` buckets, «Por caso» by `group`, Facturas de venta states from the API, one day-first date control (`DayInput`) for every date, «Mostrar quitadas» built from the Registro, «Deshacer» for a decision, 44 px targets on phones. Round 7: Pagó con / Pagado el on SII documents, partial payments (`add-row-payment`, one transfer over several rows), Quitar/Restaurar pedido, bank notice as text (comprobante), invoice payments with «Corregir», mixto cost. Round 8: factoring on invoices (ceder, liquidación, liberación), sale drawer and cost/ganancia columns in Ventas, Mi plata debt headline (guarded until the backend's capital parts land), rows addressable by URL, purchase invoices open their Gastos row. Round 9: «falta dato» is resolved row by row (picked rows, sticky bar, one command per row, undo, S/T keys, case for purchases); «Vista anterior» is retired: F29 from the Impuestos month row, pedido a proveedor and importación from Gastos «+ Agregar», SII CSV upload and «Por facturar» in Facturas, the sale ficha as a Ventas drawer with «Papeles», resumen/meta/caja/contador/reparto under Mi plata; the old routes redirect and the old pages and tests are removed; the OC pill opens the file; the invoice drawer has its own address. Round 10: Mi plata keeps one story (debt with proof, bar, entregas, pagos, en qué se fue) plus a one-line «Pendientes» and a collapsed «Reparto del mes» that names its basis; the cash forecast and «qué hacer hoy» sit in Calendario, meta del mes and indicadores de cobro in Ventas, «Revisión del contador» in Impuestos; unpaid supplier orders offer «Registrar pago» (payer chosen in Gastos) instead of «Transferir». Round 11: partly paid rows say paid of total and what is left and read «Pagó con» from their payments; USD/EUR orders take cents and show the rate used; ceded-to-factoring invoices have their own line in Facturas and Ventas and a one-click «Es la liquidación del factoring»; Mi plata shows the proven calculation by default with the ceiling as an alternative; Registro pages through every event; the picked rows follow the filter. |
| §2.7.251 | 2026-12-15 | — | **«Finanzas desde cero» backend** (branch `feat/finanzas-desde-cero`, built, **not merged, not applied to `origenlab-v2`**; **carries migrations `20261215100000_slice9_partner_transfer.sql` and `20261215110000_slice9_supplier_order_document.sql` (and, later the same day, `20261215120000`, `20261215130000` and `20261215140000_slice9_row_payments_order_removal.sql` and `20261216100000_slice9_purchase_document_sii_period.sql` (`crm.purchase_document.sii_period`, the register month the SII filed a document in; no table) and `20261215150000_slice9_invoice_cession.sql` (factoring: `crm.invoice_cession` #86, `crm.invoice_cession_payout` #87): `crm.row_payment` #85, supplier-order removal, `paid_on` / `paid_by` on `crm.purchase_document`, text comprobantes)**: `crm.partner_transfer` #81, `crm.partner_transfer_allocation` #82, `crm.finance_document` #83, `crm.supplier_order_document` #84 (the person's order-to-document link that now decides the sale's cost before the guesses), `crm.supplier_order.paid_by`; events for the three new aggregates; 4 tables, 12 policies, 16 foreign keys, 1 guard function; 103 migrations, 80 tables, 273 policies). API: commands `upsert/confirm/remove/restore/allocate-partner-transfer`, `set-paid-by`, `attach/remove-finance-document`, `link/unlink-order-document`; reads `mi-plata`, `gastos`, `compras`, `registro`, `export.xlsx`, `finance-documents/{id}/url`; one `dashboard-proxy` allowlist entry per route. No dashboard screen yet. |
| §2.7.251 | 2026-12-15 | — | **«Finanzas desde cero» backend** (branch `feat/finanzas-desde-cero`, built, **not merged, not applied to `origenlab-v2`**; **carries three migrations — `20261215100000_slice9_finance_transfers.sql` (transfers, allocations, documents, order-to-document links, guards), `20261215140000_slice9_finance_payments.sql` (row payments, order removal, restores, `crm.purchase_document.sii_period`) and `20261215150000_slice9_invoice_cession.sql` (factoring) — folded from eight files, none ever applied outside a local copy**): `crm.partner_transfer` #81, `crm.partner_transfer_allocation` #82, `crm.finance_document` #83, `crm.supplier_order_document` #84 (the person's order-to-document link that now decides the sale's cost before the guesses), `crm.supplier_order.paid_by`; events for the three new aggregates; tables #81–#87, 104 migrations, 83 tables, 282 policies). API: commands `upsert/confirm/remove/restore/allocate-partner-transfer`, `set-paid-by`, `attach/remove-finance-document`, `link/unlink-order-document`; reads `mi-plata`, `gastos`, `compras`, `registro`, `export.xlsx`, `finance-documents/{id}/url`; one `dashboard-proxy` allowlist entry per route. No dashboard screen yet. |
| §2.7.253 | 2026-12-15 | — | **Finanzas: fast reads, tabs that paint at once, a plainer «Mi plata»** (branch `perf/finanzas-rapida`) — no migration, nothing to apply. API: every Finanzas read costs at most 2 database round trips (was up to 7; the Excel export 17 → 2), begin and rollback riding with the batches in one snapshot; JSON unchanged against the golden file. Dashboard: identical GETs in flight share one request, a failed refresh keeps the old data and says so, any successful write drops the page memory, the other tabs warm when idle. «Mi plata» opens with three blocks (to pay now · coming in · owed to the funding partner, a figure only once every purchase says who paid it); the calculation and per-case table are folded closed. |
| §2.7.254 | 2026-12-15 | — | **Finanzas: «Caja», the cash ledger at the top of «Mi plata»** (branch `feat/finanzas-caja`) — no migration, nothing to apply. API: `GET /v2/workspace/finance/caja?desde=&saldo_inicial=` (one round trip) lists what is already registered as money in (invoice payments, case advances net of their own factura's payments, factoring payouts, partner entregas) and out (paid supplier orders, freight and expense documents, expenses, payments to partners, F29) with a running balance, plus what the unpaid supplier orders still need. SII «mercaderia» documents are left out (the goods leave through their supplier order). Dashboard: `CajaBlock` with «Desde» and «Saldo al empezar» kept per browser. Proxy: one new GET path. |
| §2.7.255 | 2026-12-15 | — | **Finanzas: the accounts start from a chosen day** (branch `feat/finanzas-cuentas-desde`) — no migration, nothing to apply, no new setting. The start day is the `valid_from` of the earliest `crm.partner_rule` (none: all time, as before). «Mi plata» (the «todo» reparto) counts payments, advances, expenses (from that month) and partner transfers (Te volvió, Entregado, Tatiana's retiros) only from it; earlier transfers stay listed with `cuenta: false`. `mi-plata` returns `desde` (null on a month or year read, which do not change). Dashboard: «Cuentas desde el …» line and Caja's «Desde» default. Same round trips. |
| §2.7.256 | 2026-12-15 | — | **Finanzas: four cash-ledger fixes** (branch `fix/finanzas-caja-cuadre`) — no migration. «Caja» drops client payments of ceded invoices (the factor's payouts count) and lists part payments (`crm.row_payment`) of expenses and flete/gasto purchase documents each on its own day. «Ventas» keeps a won case past 90 days while an invoice of it has a balance, or when it was won on/after the accounts' start day. «Ya facturado» in «Mi plata» sums only the facturas. Same round trips. |
| §2.7.257 | 2026-12-15 | — | **Finanzas: a transfer can settle accounts from before the start** (branch `fix/finanzas-caja-cuadre`) — **carries a migration, apply it before deploying**: `20261215160000_slice9_transfer_before_start.sql` adds `crm.partner_transfer.before_start boolean not null default false` (+ `grant update (before_start)` to `origenlab_api`). `upsert-partner-transfer` accepts `before_start` (omitted on an edit keeps it; an edit of only the flag bumps the version). «Mi plata» treats such a transfer like one dated before the start day (`cuenta: false`, new `antes_del_inicio`, in no figure or export total); «Caja» still counts it. Dashboard: «De cuentas de antes del … · no cuenta» on the row and in the detail; confirmed totals skip it. No new control (set by script). Same round trips. |
| §2.7.258 | 2026-12-15 | — | **Finanzas: «Gastos» no longer lists the partner's withdrawals** (branch `fix/finanzas-gastos-sin-retiros`, stacked on `fix/finanzas-caja-cuadre`) — no migration. A `partner_a` out transfer is money taken, not a company expense: it stays in «Caja» and «Mi plata» (which read transfers directly) and `gastos.py` no longer builds the `retiro` kind, the `retiros` group or its SQL read (one statement fewer in the shared load); the dashboard drops the «Retiros de Tati» chip and group. No golden-file change. |
| §2.7.259 | 2026-12-15 | — | **Finanzas: a credit note can be marked «personal»** (branch `fix/finanzas-gastos-sin-retiros`) — **carries a migration** `20261215170000_slice9_purchase_personal` (nothing applied to production yet): `purchase_document.classification` also allows `personal`. `reclassify_purchase` turns a `nota_credito` into `personal` and back (refused while the document is assigned to a sale or linked to an order; the other 409s stay). A `personal` document is no «Gastos» row; «Facturas de compra», IVA and the contador export still count it (the SII does). Dashboard labels it «Personal (no es de la empresa)». Set by script, no control. |
| §2.7.260 | 2026-12-16 | — | **Finanzas: «Hay que pagar ahora» opens each order** (branch `feat/finanzas-hay-que-pagar`) — **carries a migration** `20261216100000_slice9_supplier_payee` (nothing applied to production yet): table `crm.supplier_payee` (#88, one row per supplier key: the bank data to pay it, edited at its version, never deleted; event `supplier_payee.saved`). Commands `upsert-supplier-payee` and `pay-orders-by-partner` (Sebastián's entrega, split over a group of orders, and — paid straight to the supplier — the orders marked paid by him; one transaction, the entrega stays por confirmar); both in the proxy allowlist. `/finance/hoy` items carry `supplier_key`, `payee` and each order's documents, `sebastian.nosotros` the company's account. Dashboard: each line of the Mi plata card opens a sheet (papers, per case what we pay and what the client pays/has paid/owes, bank data, the two ways Sebastián pays); the WhatsApp text adds both options. |
| §2.7.261 | 2026-12-14 | — | **«Perdida» shows every lost case** (branch `fix/perdidos-show-all`). The Pipeline Tablero no longer drops a `lost`/`abandoned` case 7 days after it closed (`isOnBoard` and `LOST_ON_BOARD_DAYS` removed; owner 2026-12-14 replaces the 2026-11-08 ruling): with «Ver cerradas» the Perdida column lists all of them, and its count matches. Dashboard only, no migration. |
| §2.7.262 | 2026-12-17 | #1012 | **Mi plata shows the funding partner's balance; the Calendario merges supplier-order rows** — dashboard only, no migration, no API change. The top block of «Mi plata» is what the partner put in less what came back (both confirmed figures); the profit and its split move to the fold «La ganancia y el reparto»; the debt estimate (`deudaCalc`, `MiPlataDeuda`) is deleted. The Calendario shows one row per supplier order and day (`mergeOrders`), «Atrasado» has no «Neto» sum, «Pronóstico por mes» starts folded. |
| §2.7.263 | 2026-12-17 | #1013 | **«Pagos» guesses the case of a later factura and of a client it does not know** (branch `feat/facturas-se-asignan-solas`) — no migration. `import_invoices` (extends §2.7.166): the client is also found by its `legal_name`; among several won cases the one that still has the document's neto left to invoice is taken (won amount of `won_amount.py` less its facturas; the client's only won case stays the last fallback); a client nothing identifies gets the one won case of any client that has no document yet and was won for exactly that neto. All `case_link = 'machine'`. The ficha of a sale invoiced in part says «Facturado X de Y con IVA: falta facturar Z» (`venta.py` returns `facturado`). |
| §2.7.264 | 2026-12-17 | #1014 | **Finanzas: a factura can be «personal», its supplier stays personal, and a month with no IVA still shows its F29** (branch `feat/finanzas-personales-f29`) — no migration. `reclassify_purchase` (extends §2.7.259): a factura (gasto, mercadería, flete) may become `personal` and come back; becoming personal removes its gasto, coming back as `gasto` restores it. `import_sii_purchases`: a supplier whose every factura on record is `personal` gets its new documents as `personal`, with no gasto. The IVA figures do not change (the SII counts a document until it is marked «No incluir»); each month of `read_iva` carries `personales`, and the Calendario's IVA row of that month says «antes: «No incluir» en N compras personales». A month with sales and no IVA to pay, with no F29 on record, shows «F29 · período … · sin IVA a pagar, lleva el PPM» at $0 on its due day. |
| §2.7.265 | 2026-12-18 | #1015 | **A sale a factor has settled counts as fully collected; an order linked to its invoice asks nothing more** (branch `fix/finanzas-factoring-cobrado`) — no migration, API only. The discount a factoring company keeps never arrives and is already a cost line of the sale: `ficha` (`estado_cobro`, `ganancia_final`) and step 6 «Cobrado» of `ocs.pipeline` (new argument `factoring`) now compare what was collected with the sale total less that discount, the rule `reparto._collectable` already used; such a sale becomes `terminada` and its next thing is «Marcar la venta repartida» instead of «Cobrar la venta». The reparto's numbers do not change. `pair_invoices` takes only the orders no person has linked: once a person linked an order to its invoice, the supplier's other invoices on the case are other purchases, counted as before, with no «¿esta factura es el mismo pedido?» warning (it had no review to answer it). |
| §2.7.266 | 2026-12-19 | — | **Caja no longer counts a supplier order a partner paid directly as company cash out** (branch `fix/caja-pago-directo-socio`) — no migration, API only. `caja._MOVEMENTS_SQL` skips a supplier order (and its part payments) allocated from a `partner_transfer` with `paid_to = 'proveedor'`: the money went from the partner to the supplier, never through the company's accounts, and that entrega was already left out of the ledger. «Mi plata» is unchanged: the entrega still counts for the partner once confirmed. |
| §2.7.267 | 2026-12-20 | — | **Prospección por teléfono** (branch `feat/prospeccion-telefono`, built on the branch, not live until release — a merge is a full release with a migration) — `20261221100000_slice9_prospeccion_telefono.sql`: call outcome, next date, reason and qualification on call notes, home filter `prospectar`. Worker: `prospects-load` loads organization findings (`registro_publico`) in batches with contact refresh. API: `GET /v2/prospect-calls/{queue,no-phone,funnel}`, `POST /v2/prospect-findings/log-call`; `edit-prospect` phone needs `phone_source_url`. Dashboard: Ventas «Llamadas» tab («Llamadas», «Buscar teléfono», «Embudo») and «Cuenta» sections on the org page |
| §2.7.268 | 2026-12-23 | — | **Mail-rules read indexes** (branch `perf/mail-rules-indexes`, built on the branch, not live until release — a merge is a full release with a migration) — `20261223100000_perf_mail_rules_indexes.sql`: `comms.message (provider_message_id)` and `platform.command_receipt (command_name, completed_at desc) where status = 'completed'`. The automatic mail rules snapshot was 53 % of all database time (7.3 s per five-minute pass); on a local copy of production the same statement goes from 1,608 ms to about 100 ms. No code change |
| §2.7.269 | 2026-12-28 | — | **«Finanzas (nuevo)» phase 0, API half** (branch `feat/finanzas-nueva`, built, **not merged**; its migration is in §2.7.270) — `GET /v2/workspace/finance/panel` (`finance/panel.py`, proxy allowlist, `release_read_check.py`): one read that serves the whole snapshot of the new section (partners, sales, financing, movements, invoices, taxes, calendar, pending) by reusing the `venta`, `mi_plata`, `ventas_facturas`, `caja`, `calendario` and `iva` loaders in one connection. New split rule: profit = venta neto − costo neto − PPM; each partner = share collected × profit ÷ 2; company expenses off once, half each; Tatiana's withdrawals are an advance on her half; one freight / customs estimate per shipment split by dollar value. Facts with no home yet (bank balance, Tesorería agreements and instalments, a cession's due date and «the client already paid the financing company», assumed dates of import payments) are `null` with a `falta` reason. The dashboard still reads its static file |
| §2.7.270 | 2026-12-28 | — | **«Finanzas (nuevo)» phase 0, facts and commands** (branch `feat/finanzas-nueva`, built, **not merged**, **carries a migration** `20261228100000_slice9_finance_facts` — nothing applied to production yet): tables `crm.bank_balance` (#89), `crm.tgr_agreement` (#90), `crm.tgr_agreement_instalment` (#91); columns `crm.invoice_cession.client_due_on` / `client_paid_on` (+ who and when) and `crm.supplier_order.assumed_pay_on` / `import_estimate_clp` (+ who and when). Ten commands, each with its inverse and its event (`finance/facts.py`, all in the proxy allowlist): `record-` / `remove-bank-balance`, `record-` / `remove-tgr-agreement`, `record-` / `remove-tgr-instalment-payment`, `set-cession-client-due`, `record-` / `remove-cession-client-payment`, `set-assumed-pay-on`, `set-import-estimate`. `GET /finance/panel` now reads them: `saldo_banco_real` and the company cash line starting from it, `convenios` (paid / late / left) and `giro_sin_convenio`, a cession's due day and «el cliente ya pagó a la financiera», an order's assumed day on the calendar (`fecha_supuesta`); `documents` on every row that can have files and `facturas.ocs`; the partner block's `falta` names the sales left out for lack of a cost. A shipment's freight / customs estimate can now be typed (`crm.supplier_order.import_estimate_clp`, one per shipment, the latest typed counts once, split by dollars); real DIN / freight documents still replace it |
| §2.7.271 | 2026-12-28 | — | **«Finanzas (nuevo)» phase 0/1, join** (branch `feat/finanzas-nueva`, built, **not merged**, no new migration) — the panel snapshot now carries every id and version the screens need (invoices, sales' case version, partner transfers with who registered / last edited, F29 periods, giros, cessions, supplier-order shipments with `costo.envio`), so the dashboard has no lookups of its own; `pedidos` (supplier orders with their papers) feeds the «Otros papeles» view; `GET /finance/finance-documents/{id}/url` takes an optional `subject_kind` + `subject_id` and answers 404 when the document hangs on another row. Dashboard: every row with `documents` opens in the shared viewer and takes attach / remove-with-reason; the new commands (bank reading, Tesorería agreement and instalments, cession due day / client paid, assumed pay date, shipment estimate) are wired, each with «Deshacer»; Registrar shows the signed-in person, refuses to silently replace a sale's single advance, and confirm buttons follow the API rule (never the registrant or last editor). |

**Key milestones (highlighted in the table above):**

| When | What |
|------|------|
| 2026-09-21 | §2.7.1–§2.7.7: Evidence promotion, V2 read boundary, CRM cards, marketing, contacts/orgs, Gmail staging |
| 2026-09-22 | §2.7.8–§2.7.18: Command boundary, clean room, mailbox inventory, commercial case schema and commands |
| 2026-09-23–26 | §2.7.19–§2.7.27: CRM surface (360 cards, connections, workspace), Drive archive, dashboard shell |
| 2026-09-27–28 | §2.7.28–§2.7.34: Campaigns, audience freeze, recontact review, supplier directory, marketing studio |
| 2026-09-29 — 2026-10-03 | §2.7.35–§2.7.42: Profile selector, hosted load, connection pool, speed improvements |
| 2026-10-04–06 | §2.7.43–§2.7.74: Worker (Phase 4a), catalog 1a, mail-rule cases, case writes, catalog load |
| 2026-10-07–08 | §2.7.71–§2.7.77: Mail triage live, catalog visible, release engineering audit |
| 2026-10-09–12 | §2.7.78–§2.7.100: Hoy redesign, «Atendido», triage v2/v3, quote reader, OC attachment, test infra |
| 2026-10-13 | §2.7.101–§2.7.108: Smoke cron, daily backups, automatic releases, worker captures mail every minute |
| 2026-10-14–18 | §2.7.109–§2.7.133: «Operaciones», Cotizador (full module), catalog v2, Forwarded requests, margins |
| 2026-10-19–22 | §2.7.134–§2.7.151: Web quote form, Licitaciones, Cotizador expenses/sin IVA/persona natural |

### 2.8 Hosted phase — frozen 2026-09-21 (history)

**Superseded.** The hosted phase reopened in October 2026 and `origenlab-v2` is production —
see §0. The table below is the state as measured at the freeze.

**State then: frozen.** The operator closed the hosted phase on 2026-09-21 and moved all V2 work
to local PostgreSQL 17. The decision, its scope and the conditions for reopening are owned by
[`OPERATIONS.md`](OPERATIONS.md) §1.1 — this section only reports what is measured.

| Item | Measured state |
|---|---|
| `origenlab-v2` | exists, `ACTIVE_HEALTHY`, **frozen**; neither adopted nor decommissioned |
| Hosted connections since the freeze | **zero** |
| Hosted migrations applied since the freeze | **zero**; the ledger stands at 19 of 19 (§2.5) |
| Hosted rows of business data | **one** — the `outbound.send_control` singleton, unchanged (§2.5) |
| Data API disablement | **NOT TAKEN — open gate item** (`t01`, `d01`) |
| Legacy JWT key disablement | **NOT TAKEN — open gate item**; the exposed JWT secret is still unrotated |
| Slice 0 hosted gate | **still closed**, verdict `INCOMPLETE`, unchanged by the freeze |
| Backup entitlement | still absent — Free plan, no platform backup (§2.5) |
| Adoption for production data | **not taken, 2026-10-02.** No committed file names the project, no application configuration points at it, no Pro upgrade has been purchased. The production durability posture it would need is now recorded ([`OPERATIONS.md`](OPERATIONS.md) §4.3); the bootstrap tool still refuses `production` (§2.4) |

**The two manual security controls were offered to the operator and declined for now.** They
are recorded here as open, and they are not attested, not satisfied and not deferred out of
the gate count. Both are Supabase Dashboard actions that this repository cannot take and,
under the freeze, cannot verify.

**The freeze weakens no gate.** Every item that was open against the hosted project before
2026-09-21 is open after it, on the same terms.

**Where V2 work happens now.** Local PostgreSQL 17 via the supported Supabase CLI stack,
[`OPERATIONS.md`](OPERATIONS.md) §4.1 and §1.1. The local foundation measured in §2.1 is the
working target; the migration chain, roles, grants, RLS and pgTAP suite are applied and
proven there.

## 3. V1 — running state

| Item | Value |
|---|---|
| Apps | `apps/api` (FastAPI :8001), `apps/dashboard`, `apps/dashboard-proxy`, `apps/email-pipeline`, `apps/web` |
| Alembic migrations | 46, head **`20260902_0046`** |
| Durable CRM | PostgreSQL `commercial.*` |
| Archive | `~/data/origenlab-email/sqlite/emails.sqlite`, **~66 GB**, ~221,752 messages |
| Outbound authority | **V1 SQLite only** — campaign, recipients, send attempts, suppression. There is no Postgres mirror of the campaign ledger |
| Sender | Gmail API only, no SMTP. `origenlab outbound-campaign send` is **dry-run by default**; `--live` additionally requires an OAuth client and token file |

### 3.1 Deployment

| Where | What |
|---|---|
| Render | Web service **`origenlab`** (the real name; `render.yaml` calls it `origenlab-api`), **Python runtime with root dir `apps/api`, not the Docker runtime `render.yaml` declares**, Starter plan, Oregon, 1 GB disk at `/var/data`, health-check path empty, **auto-deploys every `main` push** (live on `cb60c20d` since 2026-10-02 20:58Z). `origenlab-dashboard` (static, auto-deploys `main`). Managed Postgres `origenlab-dashboard-prod` (**PostgreSQL 18**, basic-256mb, Oregon). `api.origenlab.cl` is a **verified custom domain** of the web service. `hosted-smoke` cron every 30 min. Auto-deploy **off** since 2026-10-13; releases are automated (§2.7.102/104). Read 2026-10-02 over the Render API; release engineering updated 2026-10-13 |
| FastAPI Cloud | **a second, stale deployment of `apps/api` exists, and nothing reaches it.** App `origenlab` (us-east-1, directory `apps/api`) at `https://origenlab.fastapicloud.dev`, deployed by the `fastapi-cloud[bot]` GitHub App into the GitHub environment `Production – origenlab`. Read 2026-10-02 over its CLI: **240 deployments**, the last successful one `c4cc0488` (2026-09-30); **#619 (`cb60c20d`, 15 files under `apps/api`) and #620 produced no deployment, so its auto-deploy has stopped and it runs code from 2026-09-30.** **Zero custom domains** — `api.origenlab.cl` is not on it (§3.3). Seven environment variables: `ORIGENLAB_API_ALLOWED_HOSTS` (= its own hostname), `ORIGENLAB_API_AUTH_TOKEN`, `ORIGENLAB_API_BACKEND`, `ORIGENLAB_API_CORS_ORIGINS`, `ORIGENLAB_API_DISABLE_DOCS`, `ORIGENLAB_ENV`, `ORIGENLAB_POSTGRES_URL` — the last is marked secret and its target could not be read; **no write variables, no V2 variables**. Its `/health` answers 200 with `postgres_configured: true`, so it holds a live database credential. No connected integration resources; plan not exposed by the CLI (log retention is capped at one day). One day of logs: a cold start, this audit's probes and one scanner, **no real traffic**. It has no Cloudflare Access in front of it. The desired architecture is **one production API origin, Render**; disconnecting FastAPI Cloud (delete the app, uninstall the GitHub App) is the owner's call and **had not been taken** when this was written — nothing was deleted or disconnected |
| Cloudflare | `apps/dashboard-proxy` Worker at `dashboard.origenlab.cl/api*`. DNS for `origenlab.cl` is on Cloudflare (Full setup, 22 records, no Tunnels on the account). **`api.origenlab.cl` is a proxied CNAME to `origenlab.onrender.com`** and **`dashboard.origenlab.cl` a proxied CNAME to `origenlab-dashboard.onrender.com`** (read from the DNS table by the owner, 2026-10-02); both sit behind Cloudflare Access (an unauthenticated `GET /health` on `api.origenlab.cl` answers `302` to the Access login). The apex and `www` are proxied A/CNAME records to the cPanel host; the cPanel service records (`cpanel`, `mail`, `webmail`, `whm`, `webdisk`, …) are **DNS-only and expose that host's IP** — Cloudflare flags it as a partially exposed origin. Not changed. **Decision 2026-10-03:** Access leaves the dashboard hostname at Phase B ([`MIGRATION.md`](MIGRATION.md) decision 5); not yet executed when this PR merged. `api.origenlab.cl` keeps its Access application |
| Operator machine | `auto-refresh-mail` every 3 min; `auto-mirror-dashboard` every 1 min; systemd user units for the local API |
| HostGator (cPanel) | the public site `origenlab.cl`, served from the cPanel document root behind a Cloudflare proxy. Files still arrive by **manual upload** |
| GitHub Actions | 8 workflows; **none is scheduled** — all are push/PR path-filtered or `workflow_dispatch` |
| GitHub Actions → cPanel | `web-deploy`, two jobs. `build` runs `npm ci` and `npm run validate` and publishes the validated `dist/` as an artifact; it holds no secret and no environment. `deploy` mirrors that artifact into the cPanel public folder over SSH + rsync, and is **`workflow_dispatch` only, in the `production` environment** — a push to `main` never creates it, so no push can open an SSH connection. `apply=false` stops after the rsync dry run. **The GitHub `production` environment exists (created 2026-09-22, no protection rules) and holds the five secrets** `CPANEL_HOST`, `CPANEL_PORT`, `CPANEL_USER`, `CPANEL_SSH_KEY`, `CPANEL_WEB_ROOT` (set 2026-09-22; values unread). **The apply step has never run:** the `deploy` job was dispatched twice on 2026-09-22 and both runs failed at *Prepare SSH key* / *Dry run*, before the `--apply` step; every `main` push since runs `build` only. The site is therefore **still the manually uploaded tree on HostGator/cPanel behind Cloudflare**, and the real document root remains unconfirmed |

### 3.2 Known operational facts that surprise people

- **The production runtime checkout is 125 commits behind `origin/main`.**
  `/home/rafael/dev/freelance/origenlab` is at `66623060`. That is the tree the
  cron jobs execute.
- **The SQLite→Postgres dashboard mirror is not running, and that is safe.** It
  fail-closes on an Alembic head mismatch: the production tree expects
  `20260901_0042`, the database is at `20260902_0046`. `apps/api` reads the
  durable tables directly, so nothing an operator depends on flows through it.
  [`MIGRATION.md`](MIGRATION.md) §2 decides it **stays paused** and is never
  repaired merely to serve the migration.
- **The Postgres `outbound.*` sidecar mirror is stale.** `/mirror/outbound`
  reads it live and correctly, but its only writer is a parked break-glass
  script. Do not treat its contents as current.
- **V1 has no consent model and no unsubscribe mechanism.** No
  `List-Unsubscribe` header is generated and no unsubscribe endpoint exists.
  `manual_contact_status.active` is explicitly *not* consent — the code says so
  in two places. V2 designs an unsubscribe path
  ([`WORKFLOWS.md`](WORKFLOWS.md) §W10, still `[OPEN]`); it is not built.
- **`apps/email-pipeline/scripts/validate.sh` runs a narrow subset**, not the
  full pytest suite. `make test-email-pipeline` runs the full suite in parallel.

### 3.3 Open — needs an operator check, not a code change

- **Answered 2026-10-02 — Render write variables.** Both are set on the Render
  web service `origenlab`: `ORIGENLAB_COMMERCIAL_OPERATIONS_WRITES_ENABLED` is
  `true`, and `ORIGENLAB_POSTGRES_WRITE_URL` points at the Render managed
  Postgres `origenlab-dashboard-prod` — the same host and database as the read
  URL, under a different database user. Neither appears in `render.yaml`; they
  were set by hand. `POST /operations/*` is therefore configured to write, and
  the earlier 503 worry was unfounded. The service also carries the Drive
  quotation variables and the quotation-numbering seed by hand (names read,
  values not).
- **Answered 2026-10-02 — `api.origenlab.cl` reaches Render.** The Cloudflare
  record is a proxied CNAME to `origenlab.onrender.com`, Render lists the
  hostname as a verified custom domain, and FastAPI Cloud lists no custom
  domain. The target state — one production API origin, Render — is already the
  real state; FastAPI Cloud is unreachable by name.
- **Answered 2026-10-02 — FastAPI Cloud (§3.1).** Seven variables, one secret
  `ORIGENLAB_POSTGRES_URL` whose target the CLI hides, no write and no V2
  variables, zero custom domains, auto-deploy stopped at `c4cc0488`, no real
  traffic. Its plan is readable only on its billing page. **Open owner action:**
  delete the app and uninstall the `fastapi-cloud` GitHub App, so that no second
  copy of the API holds a production database credential. Not done as of this
  entry.
- **Open — `render.yaml` drifts from the real service.** The blueprint declares
  a Docker runtime named `origenlab-api` with a health-check path; the running
  service is a Python-runtime service named `origenlab`, root dir `apps/api`,
  with no health-check path, on PostgreSQL 18. Nothing applies the blueprint
  today; reconcile it (or delete it) in a reviewed change before anyone runs
  `render blueprint launch`.

## 4. Cross-era hazards

- **Schema names collide.** `evidence.*`, `outbound.*` and `catalog.*` exist in
  **both** the V1 Alembic Postgres and the V2 Supabase Postgres, with entirely
  **disjoint** table sets. A `grep` for `outbound.` returns both systems. See
  [`MIGRATION.md`](MIGRATION.md) §2.
- **Two independent migration systems.** V1 is Alembic under
  `apps/email-pipeline/alembic/versions/`; V2 is the Supabase CLI under
  `supabase/migrations/`. They do not communicate.


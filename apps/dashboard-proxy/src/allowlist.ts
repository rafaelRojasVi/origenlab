/** Dashboard read-only API paths the Worker may forward upstream. */

export const API_PREFIX = "/api";

export const ALLOWED_UPSTREAM_PATHS: readonly RegExp[] = [
  /^\/health$/,
  // V1 surfaces (`/operator/*`, `/cases/warm`, `/opportunities/*`, `/operations/*`,
  // `/contacts/*`, `/mirror/*`) are deliberately absent. Upstream they are gated only by the
  // shared API key -- no operator identity, no role, no redaction. Once Cloudflare Access is
  // retired from the dashboard hostname (OPERATIONS.md §1.2 step 10), the API session is the only identity this
  // Worker carries, so only routes that resolve an operator from that session are listed:
  // `/auth/*` and the named `/v2/*` reads below. `src/allowlist.test.ts` pins every V1 path as refused.
  // V2 durable read boundary. Exact paths only -- deliberately NOT /^\/v2\/.+/, so a
  // route added upstream is never reachable through this Worker until it is listed here
  // by name. Every one of these is GET-only and read-only upstream. The V2 command boundary
  // is reached only through the named POST lists further down, never by widening this one.
  /^\/v2\/contacts$/,
  /^\/v2\/organizations$/,
  /^\/v2\/prospects$/,
  /^\/v2\/opportunities\/active$/,
  /^\/v2\/tasks\/due$/,
  /^\/v2\/review\/summary$/,
  /^\/v2\/quotes\/followup$/,
  /^\/v2\/evidence$/,
  // The review queue in record form. A distinct literal path, not `/v2/evidence/.+`:
  // widening it here would reach every future sub-resource of a source record, including
  // whatever the V2 command boundary eventually puts there.
  /^\/v2\/evidence\/records$/,
  // The two card routes. A UUID-shaped segment, not `.+`: the Worker still refuses any
  // path it cannot name, and no sub-resource under a card is reachable.
  /^\/v2\/contacts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^\/v2\/organizations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  // The one sub-resource under a card, named rather than matched: every case an
  // institution is part of. `/v2/organizations/<uuid>/.+` would have reached whatever
  // else is ever hung under an organization, so the literal `/cases` tail is spelled out.
  /^\/v2\/organizations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/cases$/,
  // Commercial cases: the list and one case. Read-only, like everything above it.
  //
  // Nine case commands exist upstream under `POST /v2/commands/*`; this read list names
  // none of them. Six -- advance-case-stage, add-case-organization, set-case-organization-role, record-case-won, resolve-current-revision and
  // record-case-quotation -- are reachable as POSTs through `CASE_COMMAND_POST_PATHS` below
  // (with the three W11 task commands); the other three case commands stay refused. Widening either
  // list is a separate, deliberate decision with its own review.
  // «Publicar web» editor reads (`apps/api` v2/web_publish.py): one model's sheet, and the state of
  // its last publish. GET-only; the id is the model file's name (`^[a-z0-9-]{1,60}$`), no query.
  // The publish itself is the one POST in `WEB_PUBLISH_POST_PATHS`.
  /^\/v2\/web\/model-sheet\/[a-z0-9-]{1,60}$/,
  /^\/v2\/web\/publish-status\/[a-z0-9-]{1,60}$/,
  /^\/v2\/cases$/,
  /^\/v2\/cases\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  // CRM Marketing reads (`apps/api` v2/crm_workspace_routes.py). Exact paths only: the
  // campaign list, the equipment taxonomy, the interest audience, one campaign's content, the
  // audience-freeze preview, a frozen campaign's recipient snapshot and its sent-HTML archive.
  // Addresses in them are
  // masked for a `viewer` upstream (contact_redaction.py). Nothing else under
  // `/v2/workspace/*` is listed.
  /^\/v2\/workspace\/marketing$/,
  /^\/v2\/workspace\/marketing\/taxonomy$/,
  /^\/v2\/workspace\/marketing\/audience$/,
  // Marketing analytics (v2/marketing_analytics.py): the figures, and the people behind one
  // figure (`?metric=&campaign_id=` or `?segment=&column=`, paged). GET-only reads.
  /^\/v2\/workspace\/marketing\/analytics$/,
  /^\/v2\/workspace\/marketing\/analytics\/people$/,
  /^\/v2\/workspace\/marketing\/campaigns\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^\/v2\/workspace\/marketing\/campaigns\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/freeze-preview$/,
  /^\/v2\/workspace\/marketing\/campaigns\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/recipients$/,
  // The sent-HTML archive: a campaign's frozen content (only when its fingerprint recomputes)
  // and its real send batches. A read; the dashboard renders the HTML sandboxed.
  /^\/v2\/workspace\/marketing\/campaigns\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/archive$/,
  // One campaign's recorded history, for its detail tabs: a page of recipients filtered by the
  // same predicate as the total clicked (a `viewer` searches names only and reads masked
  // addresses), the replies and «BAJA» stored with lineage, and its audit trail. Reads only;
  // Gmail is never called.
  /^\/v2\/workspace\/marketing\/campaigns\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/history\/(recipients|replies|audit)$/,
  // W10 suppression status: which addresses asked for «BAJA», since when, and how many frozen
  // recipients it refuses today. A read, masked for a `viewer` upstream, never a message body.
  // The unsubscribe preview (`POST /v2/unsubscribe/preview`) and apply
  // (`POST /v2/commands/apply-unsubscribe-replies`) are deliberately NOT listed anywhere: they
  // carry message bodies and stay operator tooling on the API. The two review decisions are
  // POST-only marketing commands (MARKETING_COMMAND_POST_PATHS), never GET-readable.
  /^\/v2\/workspace\/marketing\/suppressions$/,
  // Campaign safety blocks (WORKFLOWS.md §W13): every active block and each target's version.
  // Reasons and operators are withheld from a viewer upstream.
  /^\/v2\/workspace\/marketing\/campaign-blocks$/,
  // Test send history: a read-only record of test emails sent for a campaign. GET only.
  /^\/v2\/workspace\/marketing\/test-send-history$/,
  // CRM card reads (`apps/api` v2/crm_workspace_routes.py): the supplier directory with its
  // machine candidates, and the observed equipment interests per line, institution and
  // destination. Two literal paths, GET-only upstream; addresses are masked for a `viewer`
  // upstream and masked destinations join only by an opaque keyed `address_ref`.
  /^\/v2\/workspace\/providers$/,
  /^\/v2\/workspace\/equipment-interests$/,
  // «Pendientes», the shared to-do list on Hoy (`apps/api` v2/todos/routes.py): one literal path,
  // GET-only, `?done_days=` the only query. Its six commands are in `CASE_COMMAND_POST_PATHS`.
  /^\/v2\/workspace\/todos$/,
  // «Pagos», the SII sales register (`apps/api` v2/invoices/routes.py): one literal path, GET-only,
  // `?opportunity_id=` the only query. Its three JSON commands are in `CASE_COMMAND_POST_PATHS`, the
  // CSV upload in `CATALOG_UPLOAD_POST_PATHS`.
  /^\/v2\/workspace\/invoices$/,
  // «Finanzas» reads (`apps/api` v2/finance/routes.py): four exact paths, GET-only.
  // mes = 5 KPI cards; expenses and supplier-orders accept query params but no wildcard segment;
  // settings = active target + partner rule. The four finance commands are in
  // `FINANCE_COMMAND_POST_PATHS` below; `set-partner-rule` is additionally gated to admin-only
  // upstream. Nothing else under `/v2/workspace/finance/` is reachable until listed here.
  /^\/v2\/workspace\/finance\/resumen$/,
  /^\/v2\/workspace\/finance\/mes$/,
  /^\/v2\/workspace\/finance\/expenses$/,
  /^\/v2\/workspace\/finance\/supplier-orders$/,
  /^\/v2\/workspace\/finance\/settings$/,
  // «Calendario»: dated expected cobros and pagos (2026-12-04), read-only.
  /^\/v2\/workspace\/finance\/calendario$/,
  // «Pronóstico por mes» (2026-12-04): four months of entra / sale / IVA and the capital Sebastián needs, read-only.
  /^\/v2\/workspace\/finance\/pronostico$/,
  // «Contabilidad › IVA del mes» (2026-12-05): each month's IVA débito, crédito and what is due, read-only.
  /^\/v2\/workspace\/finance\/iva$/,
  // «Ficha de la venta» (2026-12-04): the list of the last 90 days' won sales and one sale's ficha (uuid), read-only.
  // «Importaciones» (2026-12-06): the envíos of the last 12 months, their allocations and estimate gap.
  /^\/v2\/workspace\/finance\/importaciones$/,
  // «OCs» (2026-12-06): each won case with its client OC and supplier-order documents, read-only.
  /^\/v2\/workspace\/finance\/ocs$/,
  // Finanzas «Hoy» (2026-12-07): the front page in one read (what each partner does today, the cash line, the goal,
  // the contador's review), read-only, no query.
  /^\/v2\/workspace\/finance\/hoy$/,
  /^\/v2\/workspace\/finance\/ventas$/,
  // «Reparto del mes»: the month's cash split, read-only, `?month=YYYY-MM` the only query.
  /^\/v2\/workspace\/finance\/reparto$/,
  // «Finanzas desde cero» (2026-12-15): five literal reads and the signed link of a finance document, GET-only.
  /^\/v2\/workspace\/finance\/mi-plata$/,
  /^\/v2\/workspace\/finance\/gastos$/,
  /^\/v2\/workspace\/finance\/compras$/,
  /^\/v2\/workspace\/finance\/registro$/,
  /^\/v2\/workspace\/finance\/quitadas$/,
  // «Caja»: the cash ledger since a day (`?desde=&saldo_inicial=`), GET-only.
  /^\/v2\/workspace\/finance\/caja$/,
  // Sales invoices by folio and where an entrega may be split to (2026-12-15), GET-only.
  /^\/v2\/workspace\/finance\/facturas-venta$/,
  /^\/v2\/workspace\/finance\/separar-candidatos$/,
  /^\/v2\/workspace\/finance\/export\.xlsx$/,
  // «Finanzas (nuevo)» (2026-12-28): the one live snapshot of the whole section, read-only, no query.
  /^\/v2\/workspace\/finance\/panel$/,
  /^\/v2\/workspace\/finance\/finance-documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/url$/,
  /^\/v2\/workspace\/finance\/venta\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  // the exact split of a client payment of `?monto=` pesos for one sale, read-only (2026-12-28)
  /^\/v2\/workspace\/finance\/venta\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/reparto$/,
  // CRM authoring reads (ContactRedactingRoute; viewer sees addresses masked as ***@domain).
  // Three exact paths: person detail, organization authoring detail, and merge preview (with
  // query string). Named individually — not `/v2/workspace/.+` — so nothing else becomes
  // reachable until it is reviewed and listed here by name.
  /^\/v2\/workspace\/people\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^\/v2\/workspace\/people\/merge-preview$/,
  /^\/v2\/workspace\/organizations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/authoring$/,
  // People the quote emails name and the CRM does not hold yet. A read: nothing is created until
  // an operator sends `create-person`. Addresses masked for a `viewer` upstream.
  /^\/v2\/workspace\/person-suggestions$/,
  // The notes on one case, for the case drawer's «Registrar seguimiento» (`apps/api`
  // v2/crm_workspace_routes.py). GET-only, operator session required; a UUID-shaped segment and
  // the literal `/notes` tail, so nothing else under `/v2/workspace/opportunities` is reachable.
  // Writing a note is `add-note` (CRM authoring), never this path.
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/notes$/,
  // The Gmail messages linked to one case and the documents they carry, for «Registrar
  // cotización» / «Nueva revisión». GET-only, operator session required, the same UUID-shaped
  // segment and a literal `/mail-documents` tail. Recording a quote is `record-case-quotation`.
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/mail-documents$/,
  // One case's emails as Gmail cadenas, for the drawer's «Correos del caso»: GET-only, operator
  // session required, the same UUID-shaped segment and a literal `/threads` tail. Senders come
  // by name or domain only (v2/crm_workspace.py `case_threads`).
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/threads$/,
  // One email of a case, as plain text, for the dashboard's reader: GET-only, operator session
  // required, the case's UUID-shaped segment, a literal `/messages/` and a Gmail message id
  // (lowercase hex; the file-key class the smoke test expands). The API checks the id against the
  // case and refuses any role that does not read addresses.
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/messages\/[a-z0-9_-]{1,64}$/,
  // The machine memory for one case (summary, facts, next step) written by the triage worker.
  // GET-only, operator session required; a UUID-shaped segment and the literal `/memory` tail.
  // Returns 200 with case_memory: null when no memory exists yet; 404 when the case itself is gone.
  /^\/v2\/workspace\/cases\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/memory$/,
  // The quote PDFs the quote reader refused (Datos → «Acciones automáticas»): GET-only, exact path.
  /^\/v2\/workspace\/quote-readings$/,
  // Strict read-only candidates for a PDF quoted in a different Gmail thread.
  // Never links evidence or writes a quote; exact UUID and literal tail only.
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/quote-candidates$/,
  // Operator-reviewed standalone purchase order suggestions: read-only and UUID-scoped.
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/purchase-order-candidates$/,
  // A short-lived signed link to one of a case's documents (its purchase order).
  /^\/v2\/workspace\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/url$/,
  // The rest of the CRM workspace (dashboard `#/crm/*`): four literal read paths and the one
  // cockpit read the CRM's review screen uses. Upstream each is GET-only, resolves the operator
  // from the dashboard session cookie (401 without one), and masks every email and phone for a
  // `viewer` (`ContactRedactingRoute`). Named one by one -- not `/v2/workspace/.+` or
  // `/v2/cockpit/.+` -- so the other cockpit reads, the quotation PDF route and the
  // case-archive/import-review consoles stay refused until they are reviewed on their own.
  /^\/v2\/workspace\/overview$/,
  // «Licitaciones» (spec 2026-10-19 §6.10): the list (`?status=` filters it) and one tender's page.
  // GET-only, operator session required. The list carries no bidder data (any signed-in operator);
  // the page answers 403 `role_may_not_view_bidder` to a `viewer` upstream. A UUID-shaped segment,
  // no tail: nothing else under `/v2/tenders` is reachable.
  /^\/v2\/tenders$/,
  // «En Mercado Público»: open tenders that fit the catalog (public notice data only, any signed-in
  // operator). GET-only, exact path.
  /^\/v2\/tenders\/discovered$/,
  // One notice of it: every date, every item, the head's facts (a UUID-shaped segment, no tail).
  /^\/v2\/tenders\/discovered\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  // «Prospectos» (spec 2026-10-23): machine-found prospects classified at read time, one finding's
  // full profile and its logo (bytes the worker stored; never the organization's own site). GET-only,
  // any signed-in operator; a UUID-shaped segment, no other tail.
  /^\/v2\/prospect-findings$/,
  /^\/v2\/prospect-findings\/search-status$/,
  /^\/v2\/prospect-findings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^\/v2\/prospect-findings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/logo$/,
  // «Preparar correo» email preview: read-only, any signed-in operator.
  /^\/v2\/prospect-findings\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/email-preview$/,
  // «Llamadas» (spec 2026-12-20): the call queue, «Buscar teléfono» and «Embudo». GET-only, exact
  // paths, any signed-in operator (phones masked upstream for a `viewer`).
  /^\/v2\/prospect-calls\/queue$/,
  /^\/v2\/prospect-calls\/no-phone$/,
  /^\/v2\/prospect-calls\/funnel$/,
  // The bidder's data (spec §6.2-§6.3): the profile with its history and live documents, and one
  // document's signed link. GET-only; a `viewer` is 403 `role_may_not_view_bidder` upstream.
  /^\/v2\/bidder$/,
  /^\/v2\/bidder\/documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/url$/,
  /^\/v2\/tenders\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  // One output file of a preparation: a signed link (GET-only; a `viewer` is 403 upstream).
  /^\/v2\/tenders\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/preparations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/files\/[a-z0-9_-]{1,64}\/url$/,
  /^\/v2\/workspace\/pipeline$/,
  // «Borrador en Gmail»: per open case, how many reply drafts wait in contacto@ (ids only, GET-only).
  /^\/v2\/workspace\/pipeline\/drafts$/,
  /^\/v2\/workspace\/drive$/,
  /^\/v2\/workspace\/review$/,
  // Exchange rates for the Resumen (dólar observado, euro, UF): Banco Central figures the API
  // reads from mindicador.cl and caches for an hour. Same GET-only, operator-session rule as the
  // reads above; it carries no contact data. Nothing else under /fx is reachable.
  /^\/v2\/workspace\/fx$/,
  // Gmail capture status for the dashboard banner (Phase 4a): state and last sync time of the one
  // captured mailbox. Same GET-only, operator-session rule as the reads above; it carries no
  // address and no message. Nothing under it is reachable.
  /^\/v2\/workspace\/mail-sync$/,
  // «¿Ya lo tenemos?»: where a correo, name or domain already is (`?q=`). GET-only, operator
  // session required; addresses masked by the API for a role that does not read them.
  /^\/v2\/workspace\/lookup$/,
  // «Operaciones» (spec 2026-10-13): the state of each part of the system — mail sync, triage,
  // quote reading, Drive filing, the rules timer, the deployed version — and the last week of
  // rule actions. Same GET-only, operator-session rule; no address, subject or message body.
  // Nothing under it is reachable.
  /^\/v2\/workspace\/operations$/,
  // «Costos e infraestructura»: Supabase DB size, largest tables, mail-file bytes, and Render
  // services + bandwidth. GET-only, any signed-in operator. No secret is returned.
  // Only this one literal sub-path is listed; nothing else under /operations/ is reachable.
  /^\/v2\/workspace\/operations\/infrastructure$/,
  // Quote numbers already seen in the captured Gmail (number, first sighting, message count), so
  // the Resumen's quote-number box never suggests a number already sent. Same GET-only,
  // operator-session rule; no address, subject or institution. Nothing under it is reachable.
  /^\/v2\/workspace\/mail-quote-numbers$/,
  // «Historial»: the recorded decisions in plain Spanish (no notes, no addresses).
  /^\/v2\/workspace\/history$/,
  // Email → cases dry run (spec 2026-10-05): what the rules would do, with their reasons, and the
  // actions already applied. Admin only upstream (403 for sales and viewer); writes nothing.
  /^\/v2\/workspace\/mail-rules\/preview$/,
  // Mail triage review (`apps/api` v2/triage_review.py): the worker's suggestions for the mail a
  // person wrote, with their email, products and case stage (`?status=&limit=`). Any operator
  // reads; GET-only upstream through the contact-redacting route. Nothing under it is reachable.
  /^\/v2\/workspace\/triage-readings$/,
  // Requests Tatiana forwarded to contacto@, for Hoy (contact fields redacted upstream for a viewer).
  /^\/v2\/workspace\/forwarded-requests$/,
  // «Hecho automáticamente» on Hoy (2026-10-14): what the automatic email rules did, any operator reads.
  /^\/v2\/workspace\/automatic-actions$/,
  /^\/v2\/cockpit\/work-queue$/,
  // One case's timeline for the case drawer: its events (stage, origin and close moves only --
  // every other payload key is dropped upstream, `TIMELINE_PAYLOAD_KEYS`) with the acting
  // operator's name. GET-only, operator session required, masked for a `viewer`; a UUID-shaped
  // segment and the literal `/timeline` tail, so `/v2/cockpit/opportunities/<uuid>` stays refused.
  /^\/v2\/cockpit\/opportunities\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/timeline$/,
  // Catalog 1a reads (`apps/api` v2/catalog/routes.py): products, one product, the supplier list
  // (names and product counts by kind, no costs), a supplier's terms, cost parameters, FX, price history (`?model_key=&limit=`) and a short-lived signed
  // image URL (JSON, never image bytes). Exact paths, GET-only upstream; named one by one so
  // nothing else under `/v2/catalog` is reachable until it is reviewed and listed.
  /^\/v2\/catalog\/products$/,
  /^\/v2\/catalog\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^\/v2\/catalog\/suppliers$/,
  /^\/v2\/catalog\/suppliers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/terms$/,
  /^\/v2\/catalog\/parameters$/,
  /^\/v2\/catalog\/fx$/,
  /^\/v2\/catalog\/price-history$/,
  /^\/v2\/catalog\/images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/url$/,
  // Catálogo v2 (spec 2026-10-13): the cost-free search index (`?version=`) the dashboard
  // searches in the browser, and up to sixty signed image URLs at once (`?ids=`). GET-only, JSON.
  /^\/v2\/catalog\/index$/,
  /^\/v2\/catalog\/images\/urls$/,
  // Cotizador (`apps/api` v2/quotes/routes.py; sales and admin only upstream, a viewer gets 403):
  // the next quote number to offer, and one quote with its revisions. Exact paths, GET-only. The
  // preview is a POST that reads; it is listed with the POSTs (QUOTE_PREVIEW_POST_PATHS), never here.
  // The Cotizador module adds the quote list (`?status=&q=&limit=&cursor=`) and the new-quote
  // dialog's client suggestions (`?q=`): two more exact paths, GET-only.
  /^\/v2\/quotes$/,
  /^\/v2\/quotes\/clients$/,
  /^\/v2\/quotes\/numbering$/,
  // «Rentabilidad» (`?from=YYYY-MM&to=YYYY-MM`): each authored quote's sale, costs and gross margin,
  // with the totals by month. Exact path, GET-only; costs, so sales and admin only upstream.
  /^\/v2\/quotes\/economics$/,
  // «Usar gastos de la última cotización de <modelo>» (`?product_id=<uuid>`): the most recent
  // sent/approved revision for a product with manual expense lines. Exact path, GET-only.
  /^\/v2\/quotes\/product-expenses$/,
  /^\/v2\/quotes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  // Dashboard sign-in (Google Workspace, `apps/api` v2/auth_routes.py). Three exact GET
  // paths. The cookie and redirect exceptions they need live in `auth.ts`, and apply to
  // these paths only.
  /^\/auth\/google\/login$/,
  /^\/auth\/google\/callback$/,
  /^\/auth\/session$/,
  // The profile screen behind a shared Workspace sign-in (`apps/api` v2/profile_routes.py): the
  // signed-in principal's usable profiles. GET-only; the session cookie resolves the principal
  // upstream and nothing in the request can name another one.
  /^\/auth\/profiles$/,
];

/**
 * CRM Marketing commands: create and save a campaign draft, freeze a draft's audience into an
 * immutable recipient snapshot, set an unsent campaign's internal planned day, and place or lift
 * a campaign safety block (admin only upstream). Eight exact paths; none approves, schedules or
 * sends anything — a block only refuses — and no send, approve or activate command exists
 * upstream to list.
 *
 * Upstream each requires an active `sales` or `admin` operator (resolved from the verified
 * session, never the body), an `Idempotency-Key`, and a
 * compare-and-set `expected_version` (save, freeze); the freeze also requires `confirmed: true`
 * and the preview fingerprint the operator was shown. Each mounts only behind its own API
 * switch. Every request here must also pass `marketingCommandRefusal` in index.ts: an allowed
 * `Origin`, no cross-site `Sec-Fetch-Site`, a JSON body within `marketingCommandMaxBytes(path)`,
 * and a well-formed `Idempotency-Key` — the CSRF and replay guard for cookie sessions.
 */
export const MARKETING_COMMAND_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/create-campaign-draft$/,
  /^\/v2\/commands\/save-campaign-draft$/,
  /^\/v2\/commands\/freeze-campaign-audience$/,
  /^\/v2\/commands\/set-campaign-planning$/,
  // W10 review of a «BAJA» held for review. Upstream: confirm needs an active sales/admin
  // operator, dismiss an active admin plus the review's review_sha256; both a note or
  // explanation, and the database re-checks every one of those. Neither lifts a confirmed
  // unsubscribe; nothing here applies replies or reads a mailbox.
  /^\/v2\/commands\/resolve-unsubscribe-review$/,
  /^\/v2\/commands\/dismiss-unsubscribe-review$/,
  // W10: confirm one mail-triage «baja» reading (a «REMOVER» subject, a «BAJA» first line) as the
  // same permanent suppression. Upstream: an active sales/admin operator, the reading's id, its
  // sender and a note; the database proves the reading is of an inbound email from that address.
  /^\/v2\/commands\/confirm-triage-unsubscribe$/,
  /^\/v2\/commands\/block-campaign$/,
  /^\/v2\/commands\/unblock-campaign$/,
  // The only sending path: one test, one address, admin-only upstream.
  /^\/v2\/commands\/send-campaign-test$/,
];

/** Larger than the API's 512 kB HTML limit plus the freeze's 5,000 decisions of 500 characters. */
export const MARKETING_COMMAND_MAX_BYTES = 3_500_000;

/** A planning body is a UUID, a version, a date and a time: a few hundred bytes. */
export const CAMPAIGN_PLANNING_MAX_BYTES = 4_096;

const CAMPAIGN_PLANNING_PATH_RE = /^\/v2\/commands\/set-campaign-planning$/;

/** A review decision is a UUID, an address, a hash and at most 1,000 characters of text. */
export const UNSUBSCRIBE_REVIEW_MAX_BYTES = 8_192;

const UNSUBSCRIBE_REVIEW_PATH_RE = /^\/v2\/commands\/((resolve|dismiss)-unsubscribe-review|confirm-triage-unsubscribe)$/;

/** A block body is a scope, a UUID, a version and a reason of at most 2,000 characters. */
export const CAMPAIGN_BLOCK_MAX_BYTES = 16_384;

const CAMPAIGN_BLOCK_PATH_RE = /^\/v2\/commands\/(?:block|unblock)-campaign$/;

const TEST_SEND_PATH_RE = /^\/v2\/commands\/send-campaign-test$/;

/**
 * Email → cases commands (spec 2026-10-05): apply the rules' `auto` actions, undo one applied
 * action, or switch the automatic R1/R2 run on or off (`set-auto-mail-rules`), plus the mail-triage verdict
 * (`review-triage`, sales or admin). Four exact paths. Upstream all three are admin-only, need an `Idempotency-Key`, and the apply
 * re-plans on the server — the browser never sends an action, at most the evidence ids to limit
 * the run to. The case commands the rules call stay unreachable from the browser except the two
 * the case drawer uses (`CASE_COMMAND_POST_PATHS`). Same
 * Origin / JSON / key guard as the marketing commands.
 */
export const MAIL_RULES_COMMAND_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/apply-mail-rules$/,
  /^\/v2\/commands\/undo-mail-rule-action$/,
  /^\/v2\/commands\/set-auto-mail-rules$/,
  // A person's verdict on one mail-triage suggestion (approve, correct, reject; optional note).
  // `sales` or `admin` upstream, `Idempotency-Key`, append-only; it moves no case.
  /^\/v2\/commands\/review-triage$/,
  // «Quitar» on Hoy (2026-10-14): undo one action the automatic run took — `sales` or `admin`
  // upstream, never a person's «Aplicar»; a receipt id only.
  /^\/v2\/commands\/remove-automatic-action$/,
];

/** At most 2,000 evidence ids, or a receipt id and a note. */
export const MAIL_RULES_MAX_BYTES = 131_072;

export function isAllowedMailRulesCommandPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return MAIL_RULES_COMMAND_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/**
 * Commercial-case commands the case drawer uses: «Cambiar etapa» (`advance-case-stage`),
 * «Marcar ganada» (`record-case-won`), «Elegir revisión vigente» (`resolve-current-revision`)
 * and «Registrar cotización» / «Nueva revisión» (`record-case-quotation`), plus the three W11
 * task commands behind «En pausa hasta…» (`create-task`), «Retomar ahora» (`cancel-task`) and
 * «Hecho» (`complete-task`), and «Abrir caso» on a «Correos sin caso» row (`open-commercial-case`:
 * a case at `lead` whose origin is that email, owner decision 2026-10-10). «Reabrir» on a reply to a
 * lost case is `advance-case-stage` on that same case. «Adjuntar OC» copies a purchase order from a
 * case email (`attach-case-document-from-email`) and removes one (`remove-case-document`). The six
 * «Pendientes» commands of Hoy (`create-todo`, `update-todo`, `move-todo`, `complete-todo`,
 * `reopen-todo`, `delete-todo`) ride the same list: a todo never changes a case, and so do the three
 * «Pagos» commands (`set-invoice-case`, `mark-invoice-paid`, `mark-invoice-unpaid`) and the case panel's
 * «Origen» select (`set-case-origin`: the channel a case came from, or null to clear it). Twenty-six
 * exact paths, and only twenty-six. Upstream each needs an active `sales` or `admin` operator (from the verified session, never
 * the body), an `Idempotency-Key`, the case (or task) version the operator was shown (the opening
 * command names its origin record instead) and a note, and mounts only behind
 * `ORIGENLAB_V2_COMMANDS_ENABLED`. `record-case-interest` stays refused. The reviewed cross-thread quotation flow
 * explicitly links an existing Gmail evidence record via link-case-evidence; the
 * operator must submit a case version, a written note and an idempotency key. Same Origin / JSON / key guard as the
 * marketing commands (`marketingCommandRefusal` in index.ts).
 */
export const CASE_COMMAND_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/advance-case-stage$/,
  /^\/v2\/commands\/add-case-organization$/,
  /^\/v2\/commands\/set-case-organization-role$/,
  /^\/v2\/commands\/record-case-won$/,
  /^\/v2\/commands\/resolve-current-revision$/,
  /^\/v2\/commands\/record-case-quotation$/,
  /^\/v2\/commands\/link-case-evidence$/,
  /^\/v2\/commands\/create-task$/,
  /^\/v2\/commands\/complete-task$/,
  /^\/v2\/commands\/cancel-task$/,
  /^\/v2\/commands\/open-commercial-case$/,
  // «Completar con la cotización del correo» (2026-10-13): a sent quote PDF → case in «Enviada» with its
  // institution and quote, one transaction upstream (`case_sent_quote.py`); sales/admin only there.
  /^\/v2\/commands\/complete-case-from-sent-quote$/,
  // Forwarded requests (spec 2026-10-14): «Crear solicitud» and «Descartar» in Hoy.
  /^\/v2\/commands\/create-request-from-forward$/,
  /^\/v2\/commands\/dismiss-forwarded-request$/,
  // A case's purchase order (2026-10-12): copy it from a captured email, or remove one. The
  // upload itself is multipart and listed with the other upload (CATALOG_UPLOAD_POST_PATHS).
  /^\/v2\/commands\/attach-case-document-from-email$/,
  /^\/v2\/commands\/remove-case-document$/,
  // «Pendientes» on Hoy: the shared to-do list (`apps/api` v2/todos). The version shown is the line's.
  /^\/v2\/commands\/create-todo$/,
  /^\/v2\/commands\/update-todo$/,
  /^\/v2\/commands\/move-todo$/,
  /^\/v2\/commands\/complete-todo$/,
  /^\/v2\/commands\/reopen-todo$/,
  /^\/v2\/commands\/delete-todo$/,
  // «Pagos»: a document's case, «Pagada» and its undo (`apps/api` v2/invoices). The version shown is the document's.
  /^\/v2\/commands\/set-invoice-case$/,
  /^\/v2\/commands\/mark-invoice-paid$/,
  /^\/v2\/commands\/mark-invoice-unpaid$/,
  // The case panel's «Origen» select (2026-11-09): set or correct the channel a case came from. The case
  // version shown is the case's; upstream refuses a stale one (409) and a value outside the nine (422).
  /^\/v2\/commands\/set-case-origin$/,
  // «En pausa hasta…» as a state of the case, or its end (2026-11-13).
  /^\/v2\/commands\/set-case-pause$/,
  // The encargado and next channel of a case's follow-up, as a pair («Ventas › Seguimiento», 2026-11-18).
  /^\/v2\/commands\/set-case-follow-up$/,
  // «Deshacer ganada» (2026-12-03): an admin takes a person's win back; the role is checked upstream.
  /^\/v2\/commands\/undo-case-win$/,
  // «Condición de pago» of a case and its estimated delivery day (2026-12-04): the finance calendar's inputs.
  /^\/v2\/commands\/set-case-payment-terms$/,
  // «Registrar F29» (2026-12-05): a month's PPM, F29 total and payment (`record-tax-period`).
  /^\/v2\/commands\/record-tax-period$/,
  // «Quitar este F29» (2026-12-28): a month's F29 noted by mistake goes back to «falta anotar» (`remove-tax-period`); the undo is `record-tax-period`.
  /^\/v2\/commands\/remove-tax-period$/,
  // «Importaciones» (2026-12-06): assign a purchase document to cases, or take one allocation away.
  /^\/v2\/commands\/allocate-purchase$/,
  /^\/v2\/commands\/remove-purchase-allocation$/,
  // «Giros del SII» (2026-12-07): the local robot posts the SII giros vigentes of the day.
  /^\/v2\/commands\/import-sii-giros$/,
  // «Monto según la OC» (2026-12-07): the net a won case sold for, from the client's OC; and a purchase
  // document's class corrected (gasto / mercadería / flete). Roles and refusals are upstream's.
  /^\/v2\/commands\/set-won-amount$/,
  // «Marcar repartida» (2026-12-09): the day a won sale's profit was shared out, or null to take it back.
  /^\/v2\/commands\/set-case-distributed$/,
  // «Anticipo recibido» (2026-12-10): the day and amount of the advance a client paid with the OC, or both null.
  /^\/v2\/commands\/set-case-advance-received$/,
  /^\/v2\/commands\/reclassify-purchase$/,
  // «Finanzas» commands (`apps/api` v2/finance/routes.py): expenses, supplier orders, monthly target,
  // and partner rule. `upsert-expense` and `upsert-supplier-order` insert or update; `set-monthly-target`
  // upserts one row per calendar month; `set-partner-rule` appends a new rule (admin-only upstream).
  // All four require Deciding (viewer → 403) and Idempotency-Key.
  /^\/v2\/commands\/upsert-expense$/,
  // An expense taken out of the books, with a reason; the row stays (2026-12-03).
  /^\/v2\/commands\/remove-expense$/,
  /^\/v2\/commands\/upsert-supplier-order$/,
  /^\/v2\/commands\/set-monthly-target$/,
  /^\/v2\/commands\/set-partner-rule$/,
  // «Finanzas desde cero» (2026-12-15): partner transfers and their split, who paid, and removing a document.
  // The document upload is multipart and listed in CATALOG_UPLOAD_POST_PATHS.
  /^\/v2\/commands\/upsert-partner-transfer$/,
  /^\/v2\/commands\/confirm-partner-transfer$/,
  /^\/v2\/commands\/remove-partner-transfer$/,
  /^\/v2\/commands\/restore-partner-transfer$/,
  /^\/v2\/commands\/allocate-partner-transfer$/,
  /^\/v2\/commands\/set-paid-by$/,
  /^\/v2\/commands\/remove-finance-document$/,
  // The undo of every removal, and the day something was paid (2026-12-15).
  /^\/v2\/commands\/restore-expense$/,
  /^\/v2\/commands\/restore-finance-document$/,
  /^\/v2\/commands\/restore-purchase-allocation$/,
  /^\/v2\/commands\/set-paid-on$/,
  // A supplier order can be removed and restored; a payment is recorded against one or several rows and removed (2026-12-15, round 6).
  /^\/v2\/commands\/remove-supplier-order$/,
  /^\/v2\/commands\/restore-supplier-order$/,
  /^\/v2\/commands\/add-row-payment$/,
  /^\/v2\/commands\/remove-row-payment$/,
  // Factoring (2026-12-15, round 7): a sales invoice ceded to a factoring company, what the factor paid, a retention released.
  /^\/v2\/commands\/cede-invoice$/,
  /^\/v2\/commands\/undo-invoice-cession$/,
  /^\/v2\/commands\/record-cession-payout$/,
  /^\/v2\/commands\/record-cession-release$/,
  /^\/v2\/commands\/remove-cession-payout$/,
  /^\/v2\/commands\/convert-payment-to-payout$/,
  /^\/v2\/commands\/restore-row-payment$/,
  // «Es la misma compra» / «son compras distintas» (2026-12-15): the person's link between a supplier order and its document.
  /^\/v2\/commands\/link-order-document$/,
  /^\/v2\/commands\/unlink-order-document$/,
  // «Hay que pagar ahora» (2026-12-16): where to pay a supplier, and Sebastián paying a group of orders (to us or to the supplier).
  /^\/v2\/commands\/upsert-supplier-payee$/,
  /^\/v2\/commands\/pay-orders-by-partner$/,
  // «Finanzas (nuevo)» facts (2026-12-28): the bank balance a person read, Tesorería agreements and their instalments, a cession's client due day and
  // client payment, an order's assumed pay day; each with its inverse.
  /^\/v2\/commands\/record-bank-balance$/,
  /^\/v2\/commands\/remove-bank-balance$/,
  /^\/v2\/commands\/record-tgr-agreement$/,
  /^\/v2\/commands\/remove-tgr-agreement$/,
  /^\/v2\/commands\/record-tgr-instalment-payment$/,
  /^\/v2\/commands\/remove-tgr-instalment-payment$/,
  // what Tesorería charges for each giro with its surcharges, and the day it was read (2026-12-28)
  /^\/v2\/commands\/record-tgr-giro-totals$/,
  /^\/v2\/commands\/set-cession-client-due$/,
  /^\/v2\/commands\/record-cession-client-payment$/,
  /^\/v2\/commands\/remove-cession-client-payment$/,
  /^\/v2\/commands\/set-assumed-pay-on$/,
  /^\/v2\/commands\/set-import-estimate$/,
  // a sale's advance becomes the first payment of its factura (one transaction) and the exact inverse (2026-12-28)
  /^\/v2\/commands\/link-advance-to-invoice$/,
  /^\/v2\/commands\/unlink-advance-from-invoice$/,
];

/** A case command is UUIDs, a version, a stage, a revision or a quote number, and short texts. */
export const CASE_COMMAND_MAX_BYTES = 16_384;

export function isAllowedCaseCommandPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return CASE_COMMAND_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/**
 * «Licitaciones» commands (spec 2026-10-19 §6.10), one list for the whole family: `open-tender-case`
 * (a tender case from a Mercado Público code or link), `set-tender-status` and the bidder's profile and
 * document retirement now; the bid preparation joins it as it is built. Upstream each needs an active `sales` or `admin`
 * operator from the verified session (a `viewer` is 403), an `Idempotency-Key`, and mounts only
 * behind `ORIGENLAB_V2_COMMANDS_ENABLED`. Same Origin / JSON / key guard as the case commands
 * (`marketingCommandRefusal` in index.ts).
 */
export const TENDER_COMMAND_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/open-tender-case$/,
  // The estado of a tender (preparando, postulada, perdida; «adjudicada» is refused upstream until phase 3).
  /^\/v2\/commands\/set-tender-status$/,
  // The bidder's profile (a new row) and the retirement of a standard document. The upload of one
  // (`add-bidder-document`) is multipart and listed with the other uploads.
  /^\/v2\/commands\/save-bidder-profile$/,
  /^\/v2\/commands\/retire-bidder-document$/,
  // «Quitar anexo»: one wrong anexo of a tender removed, with its reason (the upload is multipart,
  // listed with the other uploads).
  /^\/v2\/commands\/remove-tender-annex$/,
  // Ask for a bid preparation (`read` or `fill`); the worker runs it.
  /^\/v2\/commands\/prepare-tender-bid$/,
  // The economic offer as a Cotizador draft on the case, from a ready read.
  /^\/v2\/commands\/create-tender-offer-quote$/,
  // «Nos interesa» / «No es nuestro» on a notice of «En Mercado Público».
  /^\/v2\/commands\/review-notice$/,
  // «Prospectos» (spec 2026-10-23): «Más tarde» / «Descartar» / «Deshacer» on a prospect, and
  // «Contactar» — its promotion into the CRM. Same session, role, key and size guard as the tenders.
  /^\/v2\/commands\/review-prospect$/,
  /^\/v2\/commands\/contact-prospect$/,
  // «Editar» on a prospect (owner 2026-10-25): a person's correction to the card, same guard.
  /^\/v2\/commands\/edit-prospect$/,
  // «Buscar ahora» (phase 2 2026-10-26): enqueue a manual daily prospect search run.
  /^\/v2\/commands\/request-prospect-search$/,
  // «Preparar correo» (phase 2 2026-10-26): create a Gmail draft for a prospect, never send it.
  /^\/v2\/commands\/prepare-prospect-email$/,
  // «Llamadas» (phone prospecting 2026-12-21): log a call on an organisation finding — the first call
  // promotes it, «Interesado» hands it to a case. Same guard.
  /^\/v2\/prospect-findings\/log-call$/,
];

/** A tender command is a code or a link, a typed buyer, UUIDs and short texts. */
export const TENDER_COMMAND_MAX_BYTES = 16_384;

export function isAllowedTenderCommandPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return TENDER_COMMAND_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/** The body limit for one marketing (or email-rules, case or tender) command path. */
export function marketingCommandMaxBytes(pathname: string): number {
  const pathOnly = pathname.split("?")[0];
  if (isAllowedMailRulesCommandPostPath(pathOnly)) return MAIL_RULES_MAX_BYTES;
  if (isAllowedCaseCommandPostPath(pathOnly)) return CASE_COMMAND_MAX_BYTES;
  if (isAllowedTenderCommandPostPath(pathOnly)) return TENDER_COMMAND_MAX_BYTES;
  if (CAMPAIGN_PLANNING_PATH_RE.test(pathOnly)) return CAMPAIGN_PLANNING_MAX_BYTES;
  if (UNSUBSCRIBE_REVIEW_PATH_RE.test(pathOnly)) return UNSUBSCRIBE_REVIEW_MAX_BYTES;
  if (CAMPAIGN_BLOCK_PATH_RE.test(pathOnly)) return CAMPAIGN_BLOCK_MAX_BYTES;
  if (TEST_SEND_PATH_RE.test(pathOnly)) return 4_096;
  return MARKETING_COMMAND_MAX_BYTES;
}

export function isAllowedMarketingCommandPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return MARKETING_COMMAND_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/**
 * CRM authoring commands: freeform create/update/archive/restore/merge of person/organization/
 * contact_point, classification and product-line links, supplier-candidate resolution, and
 * notes (add, revise, archive), and the explicit restore of a soft-removed organization domain.
 * Thirty-one exact paths under `/v2/commands/`, `confirm-organization-record` (the card's
 * «Confirmar institución», a record-level confirm that needs no assertion) among them, and the two
 * of «people first» (2026-10-28): `answer-person-guess` (one Sí/No on a «¿Es …?» guess) and
 * `confirm-person-fact` (the contact page's «Confirmar» on a learned name, address or
 * institution). None is
 * evidence-bound, and none of the evidence-bound commands (create-organization, confirm-
 * organization, attach-contact-address, attribute-sender-organization, confirm-person-from-
 * evidence, the case commands, apply-unsubscribe-replies, preview) is listed here — the six case
 * commands the drawer uses have their own list (`CASE_COMMAND_POST_PATHS`); the rest stay
 * refused on the browser boundary until reviewed separately.
 *
 * Every request here must pass `marketingCommandRefusal` in index.ts: an allowed `Origin`, no
 * cross-site `Sec-Fetch-Site`, a JSON body within `CRM_AUTHORING_MAX_BYTES`, and a
 * well-formed `Idempotency-Key`. Roles are enforced upstream.
 */
export const CRM_AUTHORING_COMMAND_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/create-person$/,
  /^\/v2\/commands\/update-person$/,
  /^\/v2\/commands\/archive-person$/,
  /^\/v2\/commands\/restore-person$/,
  /^\/v2\/commands\/merge-people$/,
  /^\/v2\/commands\/add-contact-point$/,
  /^\/v2\/commands\/update-contact-point$/,
  /^\/v2\/commands\/deactivate-contact-point$/,
  /^\/v2\/commands\/link-person-organization$/,
  /^\/v2\/commands\/unlink-person-organization$/,
  /^\/v2\/commands\/register-organization$/,
  /^\/v2\/commands\/update-organization$/,
  /^\/v2\/commands\/archive-organization$/,
  /^\/v2\/commands\/restore-organization$/,
  /^\/v2\/commands\/confirm-organization-record$/,
  /^\/v2\/commands\/add-organization-identifier$/,
  /^\/v2\/commands\/remove-organization-identifier$/,
  /^\/v2\/commands\/add-organization-domain$/,
  /^\/v2\/commands\/remove-organization-domain$/,
  /^\/v2\/commands\/restore-organization-domain$/,
  /^\/v2\/commands\/add-organization-classification$/,
  /^\/v2\/commands\/remove-organization-classification$/,
  /^\/v2\/commands\/link-organization-product-line$/,
  /^\/v2\/commands\/unlink-organization-product-line$/,
  /^\/v2\/commands\/confirm-supplier-candidate$/,
  /^\/v2\/commands\/reject-supplier-candidate$/,
  /^\/v2\/commands\/add-note$/,
  /^\/v2\/commands\/revise-note$/,
  /^\/v2\/commands\/archive-note$/,
  /^\/v2\/commands\/answer-person-guess$/,
  /^\/v2\/commands\/confirm-person-fact$/,
];

/** 64 KiB: enough for a CRM authoring body (names, notes, identifiers). */
export const CRM_AUTHORING_MAX_BYTES = 65_536;

export function isAllowedCrmAuthoringCommandPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return CRM_AUTHORING_COMMAND_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/**
 * Catalog commands (JSON): create and update a product, confirm its content, record a supplier
 * cost, set supplier terms and cost parameters, record an FX rate, review a document line and
 * update a product image's metadata. Nine exact paths under `/v2/commands/`. Every request here
 * must pass `catalogCommandRefusal` in index.ts: an allowed `Origin`, no cross-site
 * `Sec-Fetch-Site`, a JSON body within `CATALOG_COMMAND_MAX_BYTES` and a well-formed
 * `Idempotency-Key`. Roles are enforced upstream.
 */
export const CATALOG_COMMAND_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/create-product$/,
  /^\/v2\/commands\/update-product$/,
  /^\/v2\/commands\/confirm-product-content$/,
  /^\/v2\/commands\/record-supplier-cost$/,
  /^\/v2\/commands\/set-supplier-terms$/,
  /^\/v2\/commands\/set-cost-parameter$/,
  /^\/v2\/commands\/record-fx-rate$/,
  /^\/v2\/commands\/update-product-image$/,
  /^\/v2\/commands\/review-document-line$/,
  // Cotizador (`apps/api` v2/quotes/routes.py): create a quote, save its draft, approve or void a
  // revision, open a new revision. The same JSON command guard; only `save-quote-draft` carries a
  // larger body limit (QUOTE_COMMAND_MAX_BYTES, see `catalogCommandMaxBytes`).
  /^\/v2\/commands\/create-quote$/,
  /^\/v2\/commands\/save-quote-draft$/,
  /^\/v2\/commands\/approve-quote-revision$/,
  /^\/v2\/commands\/void-quote-revision$/,
  /^\/v2\/commands\/create-quote-revision$/,
];

/**
 * The Cotizador's live preview: a POST that only reads (it computes a quote from a draft body and
 * writes nothing), so it carries no `Idempotency-Key`. It still must pass `quotePreviewRefusal` in
 * index.ts: an allowed `Origin`, no cross-site `Sec-Fetch-Site`, a JSON body within
 * `QUOTE_COMMAND_MAX_BYTES`. One exact path.
 */
export const QUOTE_PREVIEW_POST_PATHS: readonly RegExp[] = [/^\/v2\/quotes\/preview$/];

/**
 * The two Cotizador bodies that carry a whole draft: `save-quote-draft` and the preview. The API
 * accepts a draft of up to ~139 KB (measured; 60 items, 500-char descriptions, 1000-char notes, every
 * field), so these two get 256 KiB; every other JSON command keeps CATALOG_COMMAND_MAX_BYTES.
 */
export const QUOTE_COMMAND_MAX_BYTES = 262_144;

const QUOTE_DRAFT_BODY_PATHS: readonly RegExp[] = [/^\/v2\/commands\/save-quote-draft$/, ...QUOTE_PREVIEW_POST_PATHS];

export function isAllowedQuotePreviewPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return QUOTE_PREVIEW_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/** 64 KiB: enough for any catalog JSON body. */
export const CATALOG_COMMAND_MAX_BYTES = 65_536;

/**
 * The two multipart POSTs: a product image, and a case's purchase order (`attach-case-document`,
 * 2026-10-12). The API caps the image at 8 MiB and the document at 20 MiB and refuses oversize
 * bodies itself; the Worker's limit is the file plus 64 KiB of form overhead (defence in depth).
 */
export const CASE_DOCUMENT_UPLOAD_PATH_RE = /^\/v2\/commands\/attach-case-document$/;

/** A standard document of the bidder (`add-bidder-document`), the same 20 MiB cap. */
export const BIDDER_DOCUMENT_UPLOAD_PATH_RE = /^\/v2\/commands\/add-bidder-document$/;

/** A tender's anexos (`attach-tender-annexes`): up to 20 files or a zip, 60 MiB in all. */
export const TENDER_ANNEXES_UPLOAD_PATH_RE = /^\/v2\/commands\/attach-tender-annexes$/;

/** «Pagos»: one month's SII «Registro de Ventas» CSV (`import-invoices`), at most 2 MiB. */
export const SII_SALES_UPLOAD_PATH_RE = /^\/v2\/commands\/import-invoices$/;

/** «Gastos»: one month's SII «Registro de Compras» CSV (`import-sii-purchases`), at most 2 MiB. */
export const SII_PURCHASES_UPLOAD_PATH_RE = /^\/v2\/commands\/import-sii-purchases$/;

/** A PDF, JPEG or PNG on any finance row (`attach-finance-document`), the same 20 MiB cap as a case document. */
export const FINANCE_DOCUMENT_UPLOAD_PATH_RE = /^\/v2\/commands\/attach-finance-document$/;

export const CATALOG_UPLOAD_POST_PATHS: readonly RegExp[] = [
  /^\/v2\/commands\/add-product-image$/,
  CASE_DOCUMENT_UPLOAD_PATH_RE,
  BIDDER_DOCUMENT_UPLOAD_PATH_RE,
  TENDER_ANNEXES_UPLOAD_PATH_RE,
  SII_SALES_UPLOAD_PATH_RE,
  SII_PURCHASES_UPLOAD_PATH_RE,
  FINANCE_DOCUMENT_UPLOAD_PATH_RE,
];

export const CATALOG_UPLOAD_MAX_BYTES = 8_388_608 + 65_536;
export const CASE_DOCUMENT_UPLOAD_MAX_BYTES = 20_971_520 + 65_536;
export const TENDER_ANNEXES_UPLOAD_MAX_BYTES = 62_914_560 + 65_536;
export const SII_SALES_UPLOAD_MAX_BYTES = 2_097_152 + 65_536;

/** The body limit for one catalog command path: the upload's, a quote draft's, or the JSON commands'. */
export function catalogCommandMaxBytes(pathname: string): number {
  const pathOnly = pathname.split("?")[0];
  if (TENDER_ANNEXES_UPLOAD_PATH_RE.test(pathOnly)) return TENDER_ANNEXES_UPLOAD_MAX_BYTES;
  if (SII_SALES_UPLOAD_PATH_RE.test(pathOnly) || SII_PURCHASES_UPLOAD_PATH_RE.test(pathOnly)) return SII_SALES_UPLOAD_MAX_BYTES;
  if (CASE_DOCUMENT_UPLOAD_PATH_RE.test(pathOnly) || BIDDER_DOCUMENT_UPLOAD_PATH_RE.test(pathOnly) || FINANCE_DOCUMENT_UPLOAD_PATH_RE.test(pathOnly)) {
    return CASE_DOCUMENT_UPLOAD_MAX_BYTES;
  }
  if (QUOTE_DRAFT_BODY_PATHS.some((pattern) => pattern.test(pathOnly))) return QUOTE_COMMAND_MAX_BYTES;
  return CATALOG_UPLOAD_POST_PATHS.some((pattern) => pattern.test(pathOnly))
    ? CATALOG_UPLOAD_MAX_BYTES
    : CATALOG_COMMAND_MAX_BYTES;
}

export function isAllowedCatalogCommandPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return CATALOG_COMMAND_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

export function isAllowedCatalogUploadPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return CATALOG_UPLOAD_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/**
 * «Publicar web» (`apps/api` v2/web_publish.py): the operator's model sheet, validated upstream and
 * committed to the site. One exact POST path, never GET. Every request here must pass
 * `webPublishRefusal` in index.ts: an allowed `Origin`, no cross-site `Sec-Fetch-Site`, a JSON body
 * within `WEB_PUBLISH_MAX_BYTES`. No `Idempotency-Key`: the API does not read one (its guard is one
 * publish per model per 60 s, upstream). Roles are enforced upstream.
 */
export const WEB_PUBLISH_POST_PATHS: readonly RegExp[] = [/^\/v2\/web\/publish-model-sheet$/];

/**
 * 32 KiB. The body is `{model_id, sheet}`, a whole model file: the largest sheet in the site's
 * history is about 3.8 kB, so four times that is about 15 kB, rounded up to 32 KiB.
 */
export const WEB_PUBLISH_MAX_BYTES = 32_768;

export function isAllowedWebPublishPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return WEB_PUBLISH_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

/** Whether a body of `bytes` bytes fits the publish limit. Used for the declared length and the buffered body. */
export function webPublishBodyWithinLimit(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes <= WEB_PUBLISH_MAX_BYTES;
}

/**
 * Sign-out. Clears the session cookie upstream (and records the logout); listed apart from
 * the commercial commands so it can never inherit their headers or be mistaken for one.
 */
export const AUTH_LOGOUT_POST_PATH_RE = /^\/auth\/logout$/;

/**
 * Profile selection behind a shared Workspace sign-in: choose a profile with its PIN, or
 * return to the profile screen. Upstream the API verifies the PIN and binds the operator into
 * the session; the browser names only a profile id and a PIN. Two exact paths -- never
 * `/auth/profile/.+`, and never the local-only `/auth/dev/*` shortcut.
 */
export const AUTH_PROFILE_POST_PATHS: readonly RegExp[] = [
  /^\/auth\/profile\/select$/,
  /^\/auth\/profile\/clear$/,
];

/** A profile body is a UUID and a PIN: well under a kilobyte. */
export const AUTH_PROFILE_MAX_BYTES = 1_024;

export function isAllowedAuthProfilePostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return AUTH_PROFILE_POST_PATHS.some((pattern) => pattern.test(pathOnly));
}

export function isAllowedAuthPostPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return AUTH_LOGOUT_POST_PATH_RE.test(pathOnly) || isAllowedAuthProfilePostPath(pathOnly);
}

export function isAllowedPostPath(pathname: string): boolean {
  return (
    isAllowedMarketingCommandPostPath(pathname) ||
    isAllowedCrmAuthoringCommandPostPath(pathname) ||
    isAllowedMailRulesCommandPostPath(pathname) ||
    isAllowedCaseCommandPostPath(pathname) ||
    isAllowedTenderCommandPostPath(pathname) ||
    isAllowedCatalogCommandPostPath(pathname) ||
    isAllowedCatalogUploadPostPath(pathname) ||
    isAllowedQuotePreviewPostPath(pathname) ||
    isAllowedWebPublishPostPath(pathname) ||
    isAllowedAuthPostPath(pathname)
  );
}

/** Strip `/api` prefix from incoming Worker pathname; null if not under /api. */
export function stripApiPrefix(pathname: string): string | null {
  if (pathname === API_PREFIX) {
    return "/";
  }
  if (!pathname.startsWith(`${API_PREFIX}/`)) {
    return null;
  }
  const upstreamPath = pathname.slice(API_PREFIX.length);
  return upstreamPath.startsWith("/") ? upstreamPath : `/${upstreamPath}`;
}

export function isAllowedUpstreamPath(pathname: string): boolean {
  const pathOnly = pathname.split("?")[0];
  return ALLOWED_UPSTREAM_PATHS.some((pattern) => pattern.test(pathOnly));
}

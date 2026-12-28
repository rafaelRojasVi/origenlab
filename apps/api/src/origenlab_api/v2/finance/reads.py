"""Read-only queries for the «Finanzas» module.

| Route | Does |
|---|---|
| `GET /v2/workspace/finance/mes` | 5 KPI cards for the Mes view (vendido, meta, por cobrar, pipeline, capital atado, gastos) |
| `GET /v2/workspace/finance/expenses` | expenses for a month (default: current Santiago month) |
| `GET /v2/workspace/finance/supplier-orders` | supplier orders, optionally filtered by opportunity |
| `GET /v2/workspace/finance/settings` | active monthly target + active partner rule |
| `GET /v2/workspace/finance/resumen` | Resumen v3: caja 30/60/90, meta 3-layer, indicadores, cobrar_hoy, pedidos_estimados |

«Vendido» = net_amount of crm.invoice doc_type 33/34 issued in the Santiago month, plus notas de
débito (56) minus notas de crédito (61). «Por cobrar» is the total balance still owed on facturas
(not month-scoped), by the one formula of `invoices/balance.py`: a nota de débito after «Pagada»
is owed again. «Pipeline ponderado» is the sum of open-case amounts weighted by stage probability.
«Capital atado» is the sum of supplier orders in-flight (ordered but not yet received). «Gastos mes»
is the sum of crm.expense for the current month. «Margen del mes» is the engine's own economics
(`quotes/economics.py`) of the month's won revisions, given only when every one of them has a cost
on every line — a partial margin is never shown as if it were complete.

"Today" is the Santiago day by the API's clock unless the repository was given a `clock` (tests): it costs no
database round trip, and every statement takes it as `%(today)s`.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from psycopg.pq import TransactionStatus

from origenlab_api.v2.connection_pool import pipelined_read, read_only_batch, read_only_transaction
from origenlab_api.v2.finance._util import _iso, order_paid_clp, order_paid_on
from origenlab_api.v2.finance.sii_compras import classify
from origenlab_api.v2.finance.partners import LEGACY_PARTNER_A_SALARY, LEGACY_PARTNER_B_RATE, paid_by_to_json
from origenlab_api.v2.finance.won_amount import estimate_factor, estimate_factor_sql, won_net_sql
from origenlab_api.v2.invoices.balance import INVOICE_BALANCE_SQL
from origenlab_api.v2.quotes.economics import frozen_economics
from origenlab_api.v2.quotes.inputs import PARAMETERS_SQL, parameters_from

# Stage-to-probability weights for the pipeline ponderado.
# Probabilities reflect historical OrigenLab close rates.
_STAGE_WEIGHTS: dict[str, float] = {
    "lead": 0.10,
    "qualifying": 0.20,
    "qualified": 0.35,
    "quoting": 0.50,
    "negotiating": 0.75,
}

_DEFAULT_TARGET_NET = 6_000_000  # pesos CLP

_POR_COBRAR_AGING_SQL = f"""
with month_bounds as (
  select %(today)s::date as today
),
invoice_balance as ({INVOICE_BALANCE_SQL}),
owed as (
  select i.id, i.issued_on, b.balance as balance_iva
    from crm.invoice i
    join invoice_balance b on b.invoice_id = i.id
)
select
  case
    when (mb.today - ib.issued_on) <= 30 then '0-30'
    when (mb.today - ib.issued_on) <= 60 then '31-60'
    when (mb.today - ib.issued_on) <= 90 then '61-90'
    else '90+'
  end as bucket,
  coalesce(sum(ib.balance_iva), 0) as total_iva
from owed ib, month_bounds mb
where ib.balance_iva > 0
group by 1
"""

_MONTHLY_HISTORY_SQL = """
select
  -- issued_on is a date (the SII's day): truncating it directly keeps the 1st in its own month
  date_trunc('month', i.issued_on)::date::text as month,
  coalesce(sum(
    case i.doc_type
      when 33 then i.net_amount
      when 34 then i.net_amount
      when 56 then i.net_amount
      when 61 then -i.net_amount
      else 0
    end
  ), 0) as neto
from crm.invoice i
where i.issued_on >= (date_trunc('month', %(today)s::date) - interval '5 months')::date
  and i.issued_on < (date_trunc('month', %(today)s::date) + interval '1 month')::date
  and i.doc_type in (33, 34, 56, 61)
group by 1
order by 1
"""

_MES_SQL = f"""
with
  -- current Santiago month boundaries
  month_bounds as (
    select
      date_trunc('month', %(today)s::date)::date as month_start,
      (date_trunc('month', %(today)s::date) + interval '1 month')::date as month_end,
      %(today)s::date as today
  ),
  -- vendido: net_amount of invoices issued in this Santiago month (facturas + notas de débito + notas de crédito)
  vendido as (
    select coalesce(sum(
      case i.doc_type
        when 33 then i.net_amount
        when 34 then i.net_amount
        when 56 then i.net_amount   -- nota de débito: adds to vendido
        when 61 then -i.net_amount  -- nota de crédito: subtracts from vendido
        else 0
      end
    ), 0) as neto
    from crm.invoice i, month_bounds mb
    where i.issued_on >= mb.month_start and i.issued_on < mb.month_end
      and i.doc_type in (33, 34, 56, 61)
  ),
  -- por cobrar: what is still owed on facturas (not month-scoped), `invoices/balance.py`
  invoice_balance as ({INVOICE_BALANCE_SQL}),
  por_cobrar as (
    select coalesce(sum(b.balance), 0) as total, count(*) as count
      from invoice_balance b
     where b.balance > 0
  ),
  -- capital atado: supplier orders placed but not fully received
  capital as (
    select coalesce(sum(so.amount_clp), 0) as total,
           count(*) as count
      from crm.supplier_order so
     where so.received_on is null and so.removed_at is null
  ),
  -- gastos mes: manual operating expenses for the current month
  gastos as (
    select coalesce(sum(e.amount_clp), 0) as total,
           count(*) as count
      from crm.expense e, month_bounds mb
     where e.month = mb.month_start and e.removed_at is null
  ),
  -- monthly target
  target as (
    select sales_target_net
      from crm.monthly_target, month_bounds mb
     where month = mb.month_start
     limit 1
  )
select
  mb.month_start::text as mes,
  mb.today::text as today,
  v.neto as vendido_net,
  coalesce(t.sales_target_net, %(default_target)s) as meta_net,
  pc.total as por_cobrar_total,
  pc.count as por_cobrar_count,
  cap.total as capital_atado_total,
  cap.count as capital_atado_count,
  g.total as gastos_total,
  g.count as gastos_count
from month_bounds mb, vendido v, por_cobrar pc, capital cap, gastos g
left join target t on true
"""

_PIPELINE_BY_STAGE_SQL = """
-- Each open case's neto in CLP, from its current quote revision (not void, not superseded): the
-- Cotizador's own `tax_base`, else what the quote reader read from the PDF (`quote_document`) —
-- the same two sources the case panel and the board use (`quote_documents.quote_contents`).
select o.stage,
       coalesce(
         (select coalesce(
                   case when qr.quote_currency = 'CLP' then qr.tax_base end,
                   case when qd.payload ->> 'currency' = 'CLP'
                         and qd.payload ->> 'net_total' ~ '^[0-9]+([.][0-9]+)?$'
                        then (qd.payload ->> 'net_total')::numeric end)
            from crm.quote q
            join crm.quote_revision qr on qr.quote_id = q.id
            left join evidence.source_record qd
                   on qd.dedupe_key = 'quote_document:' || lower(qr.pdf_sha256) and qd.kind = 'quote_document'
           where q.opportunity_id = o.id and qr.status <> 'void' and qr.superseded_at is null
           order by qr.created_at desc limit 1),
         0
       ) as amount_clp,
       o.id::text as opportunity_id,
       o.title
  from crm.opportunity o
 where o.stage not in ('won', 'lost', 'abandoned')
 order by o.stage, o.created_at desc
"""

_EXPENSES_SQL = """
select e.id::text as expense_id, e.version, e.month::text, e.category, e.amount_clp,
       e.paid_by, e.notes, e.source, e.external_ref,
       e.created_at::text, e.updated_at::text,
       op.display_name as created_by
  from crm.expense e
  left join platform.operator op on op.id = e.created_by_operator_id
 where e.month = %(month)s::date and e.removed_at is null
 order by e.created_at desc
"""

# Notas de crédito of a gasto supplier that no expense event names (`_apply_credit_notes`): the SII says money came back
# and the app could not tell which gasto it cancels. The neto, as the importer reads a gasto.
_CREDIT_NOTES_SIN_GASTO_SQL = """
select d.id::text as document_id, d.folio, d.supplier_name, d.supplier_rut, d.issued_on::text,
       (d.total_amount - d.vat_recoverable) as amount_clp
  from crm.purchase_document d
 where d.doc_type = 61 and d.total_amount - d.vat_recoverable > 0
   and date_trunc('month', d.issued_on)::date = %(month)s::date
   and not exists (select 1 from crm.domain_event e where e.aggregate_kind = 'expense'
                    and e.payload->>'credit_note' = '61:' || d.supplier_rut || ':' || d.folio)
 order by d.issued_on desc, d.folio
"""

_SUPPLIER_ORDERS_SQL = f"""
select so.id::text as order_id, so.version, so.supplier_name, so.ordered_on::text,
       {order_paid_on()}::text as paid_on, so.amount_original, so.currency, so.amount_clp,
       so.amount_clp - {order_paid_clp()} as owed_clp,
       so.expected_arrival_on::text, so.received_on::text, so.notes,
       so.created_at::text, so.updated_at::text,
       so.opportunity_id::text, so.quote_id::text,
       o.title as opportunity_title
  from crm.supplier_order so
  left join crm.opportunity o on o.id = so.opportunity_id
 where so.removed_at is null and (%(opportunity_id)s::uuid is null or so.opportunity_id = %(opportunity_id)s::uuid)
 order by so.ordered_on desc, so.created_at desc
 limit 500
"""

_SETTINGS_SQL = """
with active_rule as (
  select rule_name, arriendo_clp, partner_b_rate, partner_a_salary,
         arriendo_pct_empresa, split_pct, anticipo_min_net, valid_from::text, notes
    from crm.partner_rule
   where valid_from <= (now() at time zone 'America/Santiago')::date
   order by valid_from desc
   limit 1
),
current_target as (
  select sales_target_net, notes as target_notes, month::text
    from crm.monthly_target
   order by month desc
   limit 1
)
select
  coalesce(ct.sales_target_net, %(default_target)s) as latest_target_net,
  ct.target_notes,
  ct.month as target_month,
  ar.rule_name,
  ar.arriendo_clp,
  ar.partner_b_rate,
  ar.partner_a_salary,
  ar.arriendo_pct_empresa,
  ar.split_pct,
  ar.anticipo_min_net,
  ar.valid_from,
  ar.notes as rule_notes
from (select 1 as _) x
left join active_rule ar on true
left join current_target ct on true
"""


_RESUMEN_MES_SQL = f"""
with
  month_bounds as (
    select
      date_trunc('month', %(today)s::date)::date as month_start,
      (date_trunc('month', %(today)s::date) + interval '1 month')::date as month_end,
      %(today)s::date as today
  ),
  vendido as (
    select coalesce(sum(
      case i.doc_type
        when 33 then i.net_amount
        when 34 then i.net_amount
        when 56 then i.net_amount
        when 61 then -i.net_amount
        else 0
      end
    ), 0) as neto
    from crm.invoice i, month_bounds mb
    where i.issued_on >= mb.month_start and i.issued_on < mb.month_end
      and i.doc_type in (33, 34, 56, 61)
  ),
  target as (
    select sales_target_net
      from crm.monthly_target, month_bounds mb
     where month = mb.month_start
     limit 1
  ),
  -- all won cases (no month filter — intentional: shows the full uninvoiced backlog): what is still to invoice,
  -- net = the won net (`won_amount.py`: the OC's override, else the won revision's net) minus what the case's documents already invoice (notas de crédito subtract), so a
  -- case with only its advance invoiced still counts its remainder; a case invoiced in full counts nothing.
  ganado_sin_facturar as (
    select coalesce(sum(r.rest), 0) as net_total, count(*) as count
    from (
      select greatest(
        coalesce({won_net_sql()}, 0)
        - coalesce((select sum(case inv.doc_type when 61 then -inv.net_amount else inv.net_amount end)
                      from crm.invoice inv
                     where inv.opportunity_id = o.id and inv.doc_type in (33, 34, 56, 61)), 0), 0) as rest
      from crm.opportunity o
      join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
      where o.stage = 'won'
    ) r
    where r.rest > 10
  ),
  -- negotiating cases (quoting+negotiating stage): latest CLP revision
  en_negociacion as (
    select coalesce(sum(
      coalesce(
        (select case when qr.quote_currency = 'CLP' then coalesce(qr.tax_base, 0) else 0 end
           from crm.quote q
           join crm.quote_revision qr on qr.quote_id = q.id
          where q.opportunity_id = o.id and qr.status <> 'void' and qr.superseded_at is null
          order by qr.created_at desc limit 1),
        0
      )
    ), 0) as net_total,
    count(*) as count
    from crm.opportunity o
    where o.stage in ('negotiating')
  )
select
  mb.month_start::text as mes,
  mb.today::text as today,
  mb.month_end::text as month_end,
  v.neto as vendido_net,
  coalesce(t.sales_target_net, %(default_target)s) as meta_net,
  gsf.net_total as ganado_sf_net,
  gsf.count as ganado_sf_count,
  en.net_total as neg_net,
  en.count as neg_count
from month_bounds mb, vendido v, ganado_sin_facturar gsf, en_negociacion en
left join target t on true
"""

# «Ganado del mes» (owner rule 2026-12): the won net (`won_amount.py`: the OC's override, else the won revision's `tax_base`, CLP quotes) of the cases won
# this month, Santiago time. The progress toward the month's target; «facturado» stays a separate figure.
_GANADO_MES_SQL = f"""
select o.id::text as opportunity_id, o.title, org.name as org_name, {won_net_sql()} as net,
       (o.closed_at at time zone 'America/Santiago')::date::text as closed_on
  from crm.opportunity o
  join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
  left join crm.organization org on org.id = o.organization_id
 where o.stage = 'won' and {won_net_sql()} is not null
   and (o.closed_at at time zone 'America/Santiago')::date >= date_trunc('month', %(today)s::date)::date
   and (o.closed_at at time zone 'America/Santiago')::date < (date_trunc('month', %(today)s::date) + interval '1 month')::date
 order by o.closed_at desc
"""

_INDICADORES_SQL = """
with
  month_bounds as (
    select
      date_trunc('month', %(today)s::date)::date as month_start,
      (date_trunc('month', %(today)s::date) + interval '1 month')::date as month_end
  ),
  -- avg payment days per client RUT (from paid facturas)
  avg_per_client as (
    select i.client_rut,
           avg(i.paid_on - i.issued_on)::numeric as avg_days,
           count(*) as n
      from crm.invoice i
     where i.doc_type in (33, 34) and i.paid_on is not null
     group by i.client_rut
  ),
  -- overall avg payment days (all paid facturas)
  overall_avg as (
    select coalesce(avg(i.paid_on - i.issued_on), 0)::numeric as avg_days,
           count(*) as n
      from crm.invoice i
     where i.doc_type in (33, 34) and i.paid_on is not null
  ),
  -- top 3 slow payers (by avg days on paid invoices)
  slow_payers as (
    select i.client_name,
           avg(i.paid_on - i.issued_on)::numeric as avg_days,
           count(*) as n
      from crm.invoice i
     where i.doc_type in (33, 34) and i.paid_on is not null
     group by i.client_name
     having count(*) >= 1
     order by avg(i.paid_on - i.issued_on) desc nulls last
     limit 3
  )
select
  oa.avg_days as dpc_avg,
  oa.n as dpc_count,
  (select json_agg(json_build_object('org', sp.client_name, 'days', round(sp.avg_days)::int, 'n', sp.n)
                   order by sp.avg_days desc)
     from slow_payers sp) as clientes_lentos
from overall_avg oa
"""

# «Margen del mes»: the month's won cases, each at its winning revision, priced as approval froze it
# (`quotes/economics.py`, the «Rentabilidad» report's own figures: item cost, import costs from the
# logistics lines, sale). The first statement is the revisions, the second their stored lines.
_WON_REVISIONS_BASE_SQL = """
with month_bounds as (
  select date_trunc('month', %(today)s::date)::date as month_start,
         (date_trunc('month', %(today)s::date) + interval '1 month')::date as month_end
), won as (
  select qr.id as revision_id, qr.quote_currency, qr.tax_rate, qr.expense_allocation_mode, qr.tax_base, o.won_net_override
    from crm.opportunity o
    join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
    cross join month_bounds mb
   where o.stage = 'won'
     and (o.closed_at at time zone 'America/Santiago')::date >= mb.month_start
     and (o.closed_at at time zone 'America/Santiago')::date < mb.month_end
)
"""
_WON_REVISIONS_SQL = _WON_REVISIONS_BASE_SQL + """
select w.revision_id::text as revision_id, w.quote_currency, w.tax_rate, w.expense_allocation_mode, w.tax_base, w.won_net_override
  from won w
"""
_WON_LINES_SQL = _WON_REVISIONS_BASE_SQL + """
select l.*
  from crm.quote_line l
  join won w on w.revision_id = l.quote_revision_id
 order by l.quote_revision_id, l.line_no
"""

_OPEN_INVOICES_SQL = f"""
with invoice_balance as ({INVOICE_BALANCE_SQL}),
avg_days as (
  select i.client_rut,
         avg(i.paid_on - i.issued_on)::numeric as avg_d
    from crm.invoice i
   where i.doc_type in (33, 34) and i.paid_on is not null
   group by i.client_rut
),
today_cte as (
  select %(today)s::date as today
)
select
  i.id::text as invoice_id, i.folio, i.issued_on::text, i.client_rut, i.client_name,
  i.total_amount,
  -- what is still owed (`invoices/balance.py`)
  b.balance as balance_iva,
  round(coalesce(a.avg_d, 30))::int as avg_days_client,
  (i.issued_on + (coalesce(a.avg_d, 30))::int)::text as expected_pay_date,
  o.id::text as opportunity_id,
  o.title as opportunity_title,
  t.today::text as today
from crm.invoice i
cross join today_cte t
left join avg_days a on a.client_rut = i.client_rut
left join crm.opportunity o on o.id = i.opportunity_id
join invoice_balance b on b.invoice_id = i.id
where b.balance > 0
order by i.issued_on asc
"""

# A won case `o` whose cost is already real: a supplier order, a goods or customs document linked to it, or allocated to it
# (a document shared between cases is linked through `crm.purchase_allocation`, not `opportunity_id`). A freight, a nota
# de crédito or a gasto document is not the goods: it does not hide the estimated supplier order.
HAS_COST_SQL = """(exists (select 1 from crm.supplier_order so where so.opportunity_id = o.id and so.removed_at is null)
        or exists (select 1 from crm.purchase_allocation a join crm.purchase_document pd on pd.id = a.purchase_document_id
                    where a.opportunity_id = o.id and a.removed_at is null and pd.classification in ('mercaderia', 'importacion'))
        or exists (select 1 from crm.purchase_document pd where pd.opportunity_id = o.id
                    and pd.classification in ('mercaderia', 'importacion')))"""

_PEDIDOS_ESTIMADOS_SQL = f"""
-- Won cases with no supplier order at all; estimated cost from principal item line
select
  o.id::text as opportunity_id,
  o.title,
  coalesce(sup.name, 'Proveedor desconocido') as supplier_name,
  coalesce(sup.id::text, null) as supplier_org_id,
  coalesce(
    (select sum(l.quantity * l.unit_cost * coalesce(l.fx_rate, 1))
       from crm.quote_line l
      where l.quote_revision_id = qr.id and l.line_kind = 'item'),
    0
  ) * {estimate_factor_sql()} as estimated_cost_clp
from crm.opportunity o
join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
-- supplier from the first item line's supplier org
left join lateral (
  select l2.supplier_organization_id
    from crm.quote_line l2
   where l2.quote_revision_id = qr.id and l2.line_kind = 'item' and l2.supplier_organization_id is not null
   order by l2.line_no limit 1
) first_line on true
left join crm.organization sup on sup.id = first_line.supplier_organization_id
where o.stage = 'won'
  and not {HAS_COST_SQL}
  -- exclude cases that already have a factura (doc_type 33/34): those have been invoiced
  -- and the supplier should have been paid already; they don't need an estimate here
  and not exists (select 1 from crm.invoice inv where inv.opportunity_id = o.id and inv.doc_type in (33, 34))
order by o.closed_at desc
limit 50
"""


def _business_days_left(today: date, month_end: date) -> int:
    """Count business days from today (inclusive of today if it's a weekday) to month_end (exclusive)."""
    count = 0
    d = today + timedelta(days=1)
    while d < month_end:
        if d.weekday() < 5:  # Monday–Friday
            count += 1
        d += timedelta(days=1)
    return count


def _margen_mes(revisions: list[dict[str, Any]], lines: list[dict[str, Any]],
                params: dict[str, Decimal | str]) -> dict[str, Any]:
    """«Margen del mes» from the month's won revisions, priced as approval froze them.

    Sale, product cost and import costs (the logistics lines) are `quotes/economics.py`'s, as the
    «Rentabilidad» report reads them. The figure is given only when every won revision is a CLP
    one the engine prices with a cost on every item line (`cost_coverage` full); otherwise the
    month's margin is unknown — `known` false, the amounts 0 — and never a partial one shown as if
    it were complete. `revisions`/`incomplete` say how many there were and how many lacked costs.
    """
    by_revision: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for line in lines:
        by_revision[str(line["quote_revision_id"])].append(line)
    sale = cost = Decimal(0)
    incomplete = 0
    for r in revisions:
        e = None
        if r["quote_currency"] == "CLP" and r["tax_rate"] is not None and r["expense_allocation_mode"] is not None:
            e = frozen_economics(r, by_revision.get(str(r["revision_id"]), []), params)
        if e is None or e["cost_coverage"]["state"] != "full":
            incomplete += 1
            continue
        # What the OC sold, not the quoted unit: the cost estimate scales with it (`won_amount.py`).
        k = estimate_factor(r["won_net_override"], r["tax_base"])
        sale += Decimal(r["won_net_override"]) if r["won_net_override"] else e["sale_net_clp"]
        cost += (e["product_cost_clp"] + e["import_costs_clp"]) * k
    known = bool(revisions) and incomplete == 0 and sale > 0
    return {
        "known": known,
        "pct": round(float((1 - cost / sale) * 100), 1) if known else 0.0,
        "costo": int(cost) if known else 0,
        "subtotal": int(sale) if known else 0,
        "revisions": len(revisions),
        "incomplete": incomplete,
    }


def run_batch(cur: Any, queries: list[tuple[str, Any]]) -> list[list[dict[str, Any]]]:
    """Run independent read statements in ONE round trip (a psycopg pipeline); one list of dict rows per query.

    Same transaction and settings as `cur`. For statements that need none of each other's results."""
    conn = cur.connection
    with conn.pipeline():
        cursors = []
        for sql, params in queries:
            c = conn.cursor()
            c.execute(sql, params)
            cursors.append(c)
        out = []
        for c in cursors:
            rows = c.fetchall()  # fetching syncs the pipeline; `description` exists only after it
            names = [d.name for d in c.description]
            out.append([dict(zip(names, r, strict=True)) for r in rows])
    return out


def resumen_queries(today: date) -> list[tuple[str, Any]]:
    """The statements of `resumen_from` (all known up front, so a caller may batch them with others), in its order."""
    t = {"today": today}
    return [(_RESUMEN_MES_SQL, {"default_target": _DEFAULT_TARGET_NET, **t}),  # vendido, meta, negociación
            (_GANADO_MES_SQL, t),
            (_INDICADORES_SQL, t),  # avg payment days, slow payers
            (_WON_REVISIONS_SQL, t),  # «Margen del mes»: the month's won revisions, their lines, the parameters
            (_WON_LINES_SQL, t),
            (_OPEN_INVOICES_SQL, t),  # for the caja and cobrar_hoy
            (_SUPPLIER_ORDERS_SQL, {"opportunity_id": None}),  # in-flight, for the caja sale side
            (_PEDIDOS_ESTIMADOS_SQL, None),  # won cases without a supplier order
            (_EXPENSES_SQL, {"month": today.replace(day=1).isoformat()})]  # the month's, for the caja sale side


def resumen_from(today: date, results: list[list[dict[str, Any]]], param_rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Resumen v3 over the results of `resumen_queries` and of `PARAMETERS_SQL`."""
    mes_rows, ganado_mes, ind_rows, won_revisions, won_lines, open_invs, so_rows, ped_rows, exp_rows = results
    mes_row, ind_row = mes_rows[0], ind_rows[0]
    params = parameters_from([tuple(r.values()) for r in param_rows])
    today_str = mes_row["today"]
    today_d = date.fromisoformat(today_str)
    month_end_d = date.fromisoformat(mes_row["month_end"])

    # ── caja: 30 / 60 / 90 day horizons ─────────────────────────────────
    IVA_RATE = Decimal("1.19")
    # sale_confirmado: confirmed supplier orders still in transit and not yet paid (no arrival date →
    # all horizons). A prepaid order's money has already left: it is capital atado, not outflow.
    sale_confirmado = sum(int(so["owed_clp"] or 0) for so in so_rows
                          if so["received_on"] is None and so["paid_on"] is None)
    # sale_estimado: won cases whose supplier purchase hasn't been registered yet
    #   + current-month operational expenses already committed
    pedidos_est_total = sum(int(r["estimated_cost_clp"]) for r in ped_rows)
    gastos_mes_total = sum(int(r["amount_clp"]) for r in exp_rows)
    sale_estimado = pedidos_est_total + gastos_mes_total
    # ganado_sin_facturar as a future invoice (IVA-inclusive at ~60d)
    gsf_iva = int(Decimal(str(mes_row["ganado_sf_net"])) * IVA_RATE)

    caja = []
    for horizon in (30, 60, 90):
        cutoff = today_d + timedelta(days=horizon)
        until = cutoff.isoformat()
        # entra: open invoices with expected pay date within horizon
        entra_inv = sum(
            int(inv["balance_iva"])
            for inv in open_invs
            if date.fromisoformat(inv["expected_pay_date"]) <= cutoff
        )
        # At 60+ d, add won-not-invoiced expected revenue (IVA-inclusive)
        entra_gsf = gsf_iva if horizon >= 60 else 0
        entra = entra_inv + entra_gsf
        # sale = all known outflows: confirmed orders + estimated cost + monthly expenses
        sale = sale_confirmado + sale_estimado
        neto = entra - sale
        caja.append({
            "horizon": horizon,
            "until": until,
            "entra": entra,
            "sale": sale,
            "sale_confirmado": sale_confirmado,
            "sale_estimado": sale_estimado,
            "neto": neto,
        })

    # ── meta section ─────────────────────────────────────────────────────
    vendido_net = int(mes_row["vendido_net"])
    meta_net = int(mes_row["meta_net"])
    gsf_net = int(mes_row["ganado_sf_net"])
    neg_net = int(mes_row["neg_net"])
    dias_habiles = _business_days_left(today_d, month_end_d)
    faltan = meta_net - sum(int(g["net"]) for g in ganado_mes)
    ritmo = int(faltan / dias_habiles) if dias_habiles > 0 else 0
    meta = {
        "facturado_net": vendido_net,
        "ganado_mes_neto": sum(int(g["net"]) for g in ganado_mes),
        "ganado_mes_count": len(ganado_mes),
        "ganado_sin_facturar_net": gsf_net,
        "ganado_sin_facturar_count": int(mes_row["ganado_sf_count"]),
        "en_negociacion_net": neg_net,
        "en_negociacion_count": int(mes_row["neg_count"]),
        "meta_net": meta_net,
        "dias_habiles_restantes": dias_habiles,
        "ritmo_necesario": ritmo,
        "mes": mes_row["mes"],
    }

    # ── indicadores ───────────────────────────────────────────────────────
    dpc_avg = float(ind_row["dpc_avg"]) if ind_row["dpc_avg"] else 0.0
    margen = _margen_mes(won_revisions, won_lines, params)
    clientes_lentos_raw = ind_row["clientes_lentos"] or []
    clientes_lentos = [
        {
            "org": r["org"],
            "days": int(r["days"]),
            "hint": "pedir 50 % de anticipo" if int(r["days"]) > 30 else None,
        }
        for r in clientes_lentos_raw
    ]
    indicadores = {
        "dias_promedio_cobro": round(dpc_avg, 1),
        "dias_promedio_cobro_count": int(ind_row["dpc_count"]),
        # The dashboard shows «—» while the subtotal is 0: an unknown margin leaves it 0.
        "margen_mes_pct": margen["pct"],
        "margen_mes_costo": margen["costo"],
        "margen_mes_subtotal": margen["subtotal"],
        "margen_mes_known": margen["known"],
        "margen_mes_revisions": margen["revisions"],
        "margen_mes_incomplete": margen["incomplete"],
        "clientes_lentos": clientes_lentos,
    }

    # ── ¿A quién cobrar hoy? ─────────────────────────────────────────────
    # Prioritise oldest invoices (issued_on asc already, so oldest first)
    cobrar_hoy = [
        {
            "invoice_id": inv["invoice_id"],
            "folio": inv["folio"],
            "issued_on": inv["issued_on"],
            "client_name": inv["client_name"],
            "balance_iva": int(inv["balance_iva"]),
            "avg_days_client": int(inv["avg_days_client"]),
            "expected_pay_date": inv["expected_pay_date"],
            "age_days": (today_d - date.fromisoformat(inv["issued_on"])).days,
            "opportunity_id": inv["opportunity_id"],
            "opportunity_title": inv["opportunity_title"],
        }
        for inv in open_invs[:3]  # top 3 oldest
    ]

    # ── pedidos_estimados ─────────────────────────────────────────────────
    pedidos_estimados = [
        {
            "opportunity_id": r["opportunity_id"],
            "title": r["title"],
            "supplier_name": r["supplier_name"],
            "supplier_org_id": r["supplier_org_id"],
            "estimated_cost_clp": int(r["estimated_cost_clp"]),
        }
        for r in ped_rows
    ]

    return {
        "caja": caja,
        "meta": meta,
        "ganado_mes": [{**g, "net": int(g["net"])} for g in ganado_mes],
        "indicadores": indicadores,
        "cobrar_hoy": cobrar_hoy,
        "pedidos_estimados": pedidos_estimados,
    }


class _Session:
    """The one transaction of a request: `begun` once its first batch carried the `begin`, `ended` once the last carried the `rollback`."""
    def __init__(self, conn: Any) -> None:
        self.conn, self.begun, self.ended = conn, False, False


_session: ContextVar[_Session | None] = ContextVar("finance_session", default=None)
_SANTIAGO = ZoneInfo("America/Santiago")


class FinanceReadRepository:
    def __init__(self, connect: Any, dsn: str, statement_timeout_ms: int = 30_000,
                 clock: Callable[[], date] | None = None) -> None:
        self._connect = connect
        self._dsn = dsn
        self._statement_timeout_ms = statement_timeout_ms
        self._clock = clock

    def finance_document(self, document_id: str, subject: tuple[str, str] | None = None) -> dict[str, Any] | None:
        """One live finance document (its storage path and name), or None for an unknown or removed one. With `subject` = (kind, id) it must
        also belong to that row: a document id taken from another row opens nothing."""
        rows = self._batch([("select storage_path, original_filename, content_type from crm.finance_document where id::text = %(id)s and removed_at is null"
                             + (" and subject_kind = %(sk)s and subject_id::text = %(si)s" if subject else ""),
                             {"id": document_id, **({"sk": subject[0], "si": subject[1]} if subject else {})})])[0]
        return rows[0] if rows else None

    def check_finance_subject(self, kind: str, subject_id: str) -> None:
        """Raises `CommandRefused` (404 / 409) unless the row a document would attach to exists and is not removed."""
        from origenlab_api.v2.finance.transfers import TransferCommands

        with self._read() as cur:
            TransferCommands.check_subject(cur, kind, subject_id)

    def _today(self, cur: Any = None) -> date:
        """The Santiago day: the injected clock's, else the API's own (no round trip to ask the database)."""
        return self._clock() if self._clock is not None else datetime.now(_SANTIAGO).date()

    @contextmanager
    def one_connection(self) -> Iterator[None]:
        """Inside it every `_batch` of this request (this thread) runs on one connection and ONE snapshot: the first sends
        the `begin`, the one called `last=True` the `rollback`, so the transaction costs no round trip of its own."""
        if _session.get() is not None:
            yield
            return
        with self._connect(self._dsn, autocommit=False) as conn:
            conn.autocommit = True  # the `begin` is sent by hand, inside the first batch
            token = _session.set(_Session(conn))
            try:
                yield
            finally:
                _session.reset(token)
                try:
                    if not conn.closed and conn.info.transaction_status != TransactionStatus.IDLE:
                        conn.rollback()  # the read never said `last=True`, or failed half way
                finally:
                    if not conn.closed:
                        conn.autocommit = False

    @contextmanager
    def _read(self) -> Iterator[Any]:
        """A cursor in its own read-only transaction, for a read that decides its next statement from the last result."""
        with self._connect(self._dsn, autocommit=False) as conn:
            with read_only_transaction(conn, self._statement_timeout_ms) as cur:
                yield cur

    def _batch(self, queries: list[tuple[str, Any]], last: bool = True) -> list[list[dict[str, Any]]]:
        """Statements known up front, as dict rows, in ONE round trip. Alone it is the whole transaction; inside `one_connection`
        the first batch carries the `begin` and the one with `last=True` the `rollback` (none may follow it)."""
        if (s := _session.get()) is None:
            with self._connect(self._dsn, autocommit=False) as conn:
                results = read_only_batch(conn, self._statement_timeout_ms, queries)
        else:
            if s.ended:
                raise RuntimeError("a finance read sent a batch after its last one")
            results = pipelined_read(s.conn, self._statement_timeout_ms, queries, begin=not s.begun, end=last)
            s.begun, s.ended = True, last
        return [[dict(zip(names, r, strict=True)) for r in rows] for names, rows in results]

    def mes(self) -> dict[str, Any]:
        """The 5 KPI cards for the Mes view plus pipeline ponderado by stage."""
        today = {"today": self._today()}
        mes_rows, pipe_rows, aging_rows, history_rows = self._batch([
            (_MES_SQL, {"default_target": _DEFAULT_TARGET_NET, **today}),
            (_PIPELINE_BY_STAGE_SQL, None),  # pipeline ponderado: open cases, the stage weights apply below
            (_POR_COBRAR_AGING_SQL, today),  # por_cobrar aging breakdown (IVA-inclusive)
            (_MONTHLY_HISTORY_SQL, today)])  # last 6 months
        row = mes_rows[0]

        pipeline_net = 0
        pipeline_by_stage: dict[str, dict[str, Any]] = {}
        for stage, amount_clp, _opp_id, _title in (tuple(r.values()) for r in pipe_rows):
            w = _STAGE_WEIGHTS.get(stage, 0.0)
            # amount_clp is a numeric (Decimal) column and the weights are floats: Decimal * float raises.
            weighted = int(Decimal(amount_clp) * Decimal(str(w)))
            pipeline_net += weighted
            if stage not in pipeline_by_stage:
                pipeline_by_stage[stage] = {"weight": w, "count": 0, "total_clp": 0, "weighted_clp": 0}
            pipeline_by_stage[stage]["count"] += 1
            pipeline_by_stage[stage]["total_clp"] += int(amount_clp)
            pipeline_by_stage[stage]["weighted_clp"] += weighted

        by_age: dict[str, int] = {"0-30": 0, "31-60": 0, "61-90": 0, "90+": 0}
        for bucket, total_iva in (tuple(r.values()) for r in aging_rows):
            if bucket in by_age:
                by_age[bucket] = int(total_iva)

        monthly_history = [{"month": m, "neto": int(n)} for m, n in (tuple(r.values()) for r in history_rows)]

        # Sums over numeric/bigint come back as Decimal, which the JSON encoder writes as a string;
        # the dashboard does arithmetic on these (`pct.toFixed`), so every amount leaves as a number.
        vendido_net, meta_net = int(row["vendido_net"]), int(row["meta_net"])
        pct = (vendido_net / meta_net * 100) if meta_net > 0 else 0.0
        return {
            "mes": row["mes"],
            "today": row["today"],
            "vendido": {"net": vendido_net, "meta_net": meta_net, "pct_meta": round(pct, 1)},
            "por_cobrar": {
                "total": int(row["por_cobrar_total"]),
                "count": int(row["por_cobrar_count"]),
                "by_age": by_age,
            },
            "pipeline": {"ponderado_net": pipeline_net, "by_stage": pipeline_by_stage},
            "capital_atado": {"total": int(row["capital_atado_total"]), "count": int(row["capital_atado_count"])},
            "gastos": {"total": int(row["gastos_total"]), "count": int(row["gastos_count"])},
            "monthly_history": monthly_history,
        }

    def expenses(self, month: str | None = None) -> dict[str, Any]:
        """Expenses for a month (default: current Santiago month)."""
        month = date.fromisoformat(month or self._today().isoformat()).replace(day=1).isoformat()  # any day of a month is that month
        expense_rows, credit_rows = self._batch([(_EXPENSES_SQL, {"month": month}), (_CREDIT_NOTES_SIN_GASTO_SQL, {"month": month})])
        rows = [{**r, "paid_by": paid_by_to_json(r["paid_by"])} for r in expense_rows]
        notes = [r for r in credit_rows if classify(r["supplier_name"]) is not None]  # a note of a goods supplier is not about a gasto
        return {
            "month": month,
            "items": rows,
            "credit_notes_sin_gasto": notes,
            "total_clp": sum(r["amount_clp"] for r in rows),
        }

    def supplier_orders(self, opportunity_id: str | None = None) -> dict[str, Any]:
        """Supplier orders, optionally filtered to one case."""
        [rows] = self._batch([(_SUPPLIER_ORDERS_SQL, {"opportunity_id": opportunity_id})])
        in_flight = [r for r in rows if r["received_on"] is None]
        return {
            "items": rows,
            "in_flight_total": sum(r["amount_clp"] or 0 for r in in_flight),
            "in_flight_count": len(in_flight),
        }

    def settings(self) -> dict[str, Any]:
        """Active monthly target and partner rule."""
        [[row]] = self._batch([(_SETTINGS_SQL, {"default_target": _DEFAULT_TARGET_NET})])
        partner_b_rate = float(row["partner_b_rate"]) if row["partner_b_rate"] is not None else None
        return {
            "monthly_target": {
                "net": row["latest_target_net"],
                "notes": row["target_notes"],
                "month": row["target_month"],
                "is_default": row["target_month"] is None,
            },
            "partner_rule": {
                "rule_name": row["rule_name"],
                "arriendo_clp": row["arriendo_clp"],
                "partner_b_rate": partner_b_rate,
                "partner_a_salary": row["partner_a_salary"],
                # The dashboard's names for the same two values (`partners.py`), kept stable.
                LEGACY_PARTNER_B_RATE: partner_b_rate,
                LEGACY_PARTNER_A_SALARY: row["partner_a_salary"],
                "arriendo_pct_empresa": float(row["arriendo_pct_empresa"]) if row["arriendo_pct_empresa"] is not None else None,
                "split_pct": float(row["split_pct"]) if row["split_pct"] is not None else None,
                "anticipo_min_net": row["anticipo_min_net"],
                "valid_from": row["valid_from"],
                "notes": row["rule_notes"],
            } if row["rule_name"] is not None else None,
        }

    def resumen(self) -> dict[str, Any]:
        """Resumen v3: caja 30/60/90, meta 3-layer, indicadores, cobrar_hoy, pedidos_estimados."""
        today = self._today()
        *results, param_rows = self._batch([*resumen_queries(today), (PARAMETERS_SQL, None)])
        return resumen_from(today, results, param_rows)

    def calendario(self) -> dict[str, Any]:
        """The finance calendar: dated expected cobros and pagos (`finance/calendario.py`)."""
        from origenlab_api.v2.finance.calendario import read_calendario

        return read_calendario(self)

    def pronostico(self) -> dict[str, Any]:
        """Four months of entra / sale / IVA and Sebastián's capital (`finance/calendario.py`)."""
        from origenlab_api.v2.finance.calendario import read_pronostico

        return read_pronostico(self)

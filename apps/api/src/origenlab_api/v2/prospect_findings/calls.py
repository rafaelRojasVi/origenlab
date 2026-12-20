"""«Llamadas», «Buscar teléfono» and «Embudo» — reads over organisation findings and call notes.

An organisation finding is a `prospect_finding` source record with payload `kind: organizacion` (the
worker's batch load). Its CRM organisation is the one its `organization_name` assertion was resolved
to (the Contactar promotion); its calls are the active `crm.note` llamada rows on that organisation.
Paging, filtering and ordering run in SQL; only the page shown is checked against Bajas.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from origenlab_api.v2.commands import normalize_email
from origenlab_api.v2.prospect_findings.classify import _MANY_BLOCKS, domain_of

SEGMENTS = ("clinico", "agua_ambiente", "alimentos_agro", "pesca_acuicultura", "mineria",
            "investigacion_universidad", "industria_quimica_farma", "apr_cooperativa", "otro")
#: Outcomes where somebody answered (the funnel's «reached»).
REACHED = ("contesto", "volver_llamar", "no_interesa", "interesado")
_SIGNALS = (("iso17025", "ISO 17025"), ("reg_sag", "Registro SAG"), ("reg_etfa", "ETFA"),
            ("reg_supersalud", "SuperSalud"), ("compras_publicas", "Compras públicas"),
            ("anid_projects", "Proyectos ANID"), ("fondequip", "Fondequip"))


def _on(signal: str) -> str:
    return f"(coalesce(f.p->'signals'->>'{signal}', '') not in ('', 'false', '0', 'null'))"


#: Every organisation finding still worth a call, with its current phone, its organisation and last call.
#: A phone is the latest phone assertion over the payload (a refresh adds one); a finding loaded without
#: a phone has none here even when a search proposed one — «Buscar teléfono» shows that proposal.
_BASE = f"""
with f as (
  select s.id, s.payload as p,
         (select a.resolved_id from evidence.assertion a
           where a.source_record_id = s.id and a.kind = 'organization_name'
             and a.resolved_kind = 'organization' limit 1) as org_id,
         ph.value->>'value' as a_phone, ph.value->>'source_url' as a_source, ph.created_at as a_at
    from evidence.source_record s
    left join lateral (
          select a.value, a.created_at from evidence.assertion a
           where a.source_record_id = s.id and a.kind = 'contact_address' and a.value->>'kind' = 'phone'
           order by a.created_at desc, a.id desc limit 1) ph on true
   where s.kind = 'prospect_finding' and s.payload->>'kind' = 'organizacion'
     and not s.is_quarantined and s.superseded_by_source_record_id is null
     and s.payload->>'hidden_reason' is null
     and coalesce(s.payload->>'prior_status', '') not like 'excluido%%'
), c as (
  select distinct on (n.subject_id) n.subject_id, n.call_outcome, coalesce(n.occurred_at, n.created_at) as at,
         n.call_next_at, (n.call_next_at at time zone 'America/Santiago')::date as next_day
    from crm.note n
   where n.note_kind = 'llamada' and n.status = 'active' and n.subject_kind = 'organization'
   order by n.subject_id, coalesce(n.occurred_at, n.created_at) desc, n.revision_no desc, n.created_at desc
), q as (
  select f.id, f.p, f.org_id, c.call_outcome, c.at as call_at, c.call_next_at,
         case when f.p->>'phone' is not null then coalesce(f.a_phone, f.p->>'phone') end as phone,
         case when f.a_phone is not null and f.a_source is not null then f.a_source
              else f.p->>'phone_source' end as phone_source,
         case when c.call_outcome = 'volver_llamar' and c.next_day < %(today)s then 0
              when c.call_outcome = 'volver_llamar' and c.next_day = %(today)s then 1
              when c.call_outcome is null then 2 else 3 end as bucket,
         f.p->>'phone' is not null
           and c.call_outcome is distinct from 'no_interesa'
           and (c.call_outcome = 'volver_llamar' and c.next_day > %(today)s) is not true
           -- a bad number leaves the queue until a newer phone arrives
           and (c.call_outcome = 'numero_malo' and f.a_at <= c.at) is not true as callable,
         coalesce((f.p->>'is_lab')::boolean, false) as is_lab,
         case f.p->>'fit' when 'alta' then 0 when 'media' then 1 else 2 end as fit_rank,
         4 * ({_on('iso17025')} or {_on('reg_sag')} or {_on('reg_etfa')} or {_on('reg_supersalud')})::int
           + 2 * {_on('compras_publicas')}::int + {_on('anid_projects')}::int as signal_score
    from f left join c on c.subject_id = f.org_id
   -- an organisation with an open case is worked from Hoy
   where f.org_id is null or not exists (
          select 1 from crm.opportunity o
           where o.stage not in ('won', 'lost', 'abandoned')
             and (o.organization_id = f.org_id or exists (
                  select 1 from crm.opportunity_organization oo
                   where oo.opportunity_id = o.id and oo.organization_id = f.org_id and oo.valid_to is null
                     and oo.role in ('requesting_institution', 'end_user_institution'))))
)
"""
_FILTER = """ (%(segment)s::text is null or q.p->>'segment' = %(segment)s)
  and (%(fit)s::text is null or q.p->>'fit' = %(fit)s)"""
_EMAIL = """coalesce((select a.value->>'value' from evidence.assertion a
                       where a.source_record_id = q.id and a.kind = 'contact_address' and a.value->>'kind' = 'email'
                       order by a.created_at desc, a.id desc limit 1), q.p->>'email') as email"""
_QUEUE_PAGE = _BASE + f"""
select q.id::text as finding_id, q.org_id::text as organization_id, q.p, q.phone, q.phone_source,
       q.call_outcome, q.call_at, q.call_next_at, q.bucket, q.is_lab, {_EMAIL},
       q.phone_source is distinct from 'sin_fuente' or exists (
         select 1 from crm.contact_point cp where cp.kind = 'phone' and cp.value_norm = q.phone
            and cp.confirmation = 'confirmed' and cp.status = 'active') as phone_verified
  from q
 where q.callable and {_FILTER}
 order by q.bucket, case when q.bucket < 2 then q.call_next_at end, q.is_lab desc, q.fit_rank,
          q.signal_score desc, q.phone_source = 'sin_fuente', case when q.bucket = 3 then q.call_at end,
          q.p->>'organization_name', q.id
 limit %(limit)s offset %(offset)s
"""
_QUEUE_COUNTS = _BASE + """
select count(*) filter (where callable and bucket = 0) as vencidas,
       count(*) filter (where callable and bucket = 1) as hoy,
       count(*) filter (where callable) as llamables,
       count(*) filter (where callable and p->>'fit' = 'alta') as llamables_alta,
       count(*) filter (where phone is null) as sin_telefono,
       count(*) filter (where phone is null and p->>'fit' = 'alta') as sin_telefono_alta
  from q
"""
_NO_PHONE_PAGE = _BASE + f"""
select q.id::text as finding_id, q.p, {_EMAIL}, pr.value->>'value' as proposed_phone,
       pr.value->>'source_url' as proposed_source, count(*) over () as total
  from q
  left join lateral (
        select a.value from evidence.assertion a
         where a.source_record_id = q.id and a.kind = 'contact_address' and a.value->>'kind' = 'phone'
         order by a.created_at desc, a.id desc limit 1) pr on true
 where q.phone is null
 order by q.is_lab desc, q.fit_rank, q.signal_score desc, q.p->>'organization_name', q.id
 limit %(limit)s offset %(offset)s
"""
_FUNNEL = """
with c as (
  select n.author_operator_id, n.call_outcome, n.call_reason, n.qualification,
         (coalesce(n.occurred_at, n.created_at) at time zone 'America/Santiago')::date as day
    from crm.note n
   where n.note_kind = 'llamada' and n.status = 'active'
     and coalesce(n.occurred_at, n.created_at) >= (%(since)s::date::timestamp at time zone 'America/Santiago')
     and not exists (select 1 from crm.note r where r.revision_of_note_id = n.id)
), o as (select id, stage, closed_at from crm.opportunity where origin = 'llamada')
select (select count(*) from c),
       (select count(*) from c where call_outcome = any(%(reached)s)),
       (select count(*) from c where qualification is not null),
       (select count(*) from c where call_outcome = 'interesado'),
       (select count(*) from o where exists (
          select 1 from crm.quote x join crm.quote_revision r on r.quote_id = x.id
           where x.opportunity_id = o.id and r.status = 'sent'
             and r.sent_at >= (%(since)s::date::timestamp at time zone 'America/Santiago'))),
       (select count(*) from o where stage = 'won'
           and closed_at >= (%(since)s::date::timestamp at time zone 'America/Santiago')),
       (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'calls', k) order by day), '[]'::jsonb)
          from (select day, count(*) as k from c group by day) d),
       (select coalesce(jsonb_agg(jsonb_build_object('operator', name, 'calls', k) order by k desc, name), '[]'::jsonb)
          from (select coalesce(op.display_name, 'Sin nombre') as name, count(*) as k
                  from c left join platform.operator op on op.id = c.author_operator_id group by 1) x),
       (select coalesce(jsonb_object_agg(call_reason, k), '{}'::jsonb)
          from (select call_reason, count(*) as k from c where call_outcome = 'no_interesa' group by 1) y)
"""


def _rows(cur: Any) -> list[dict[str, Any]]:
    names = [d.name for d in cur.description]
    return [dict(zip(names, r, strict=True)) for r in cur.fetchall()]


def _place(p: dict[str, Any]) -> str | None:
    return ", ".join(x for x in (p.get("comuna"), p.get("region")) if x) or None


def _why(p: dict[str, Any]) -> str:
    signals = p.get("signals") or {}
    parts = (["Laboratorio"] if p.get("is_lab") else []) + [
        label for key, label in _SIGNALS if signals.get(key) not in (None, False, 0, "", "0", "false")]
    return " · ".join(parts) or p.get("fit_why") or ""


def _not_blocked(cur: Any, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Bajas after the load: a block on the row's email, its domain or its website's hides it (one
    statement, the page only). `classify_many` reads only the email's domain, so not reused here."""
    keys = []
    for r in rows:
        email = normalize_email(r["email"]) if r["email"] else None
        keys.append((email, {d for d in (domain_of(email, None), domain_of(None, r["p"].get("website"))) if d}))
    if not rows:
        return rows
    cur.execute(_MANY_BLOCKS, {"emails": sorted({e for e, _ in keys if e}),
                               "domains": sorted({d for _, ds in keys for d in ds})})
    blocked = {(scope, value) for scope, value, _ in cur.fetchall()}
    return [r for r, (e, ds) in zip(rows, keys, strict=True)
            if ("address", e) not in blocked and not any(("domain", d) in blocked for d in ds)]


def list_call_queue(cur: Any, *, today: date, segment: str | None, fit: str | None, limit: int,
                    offset: int) -> dict[str, Any]:
    """One page of the call queue and its counters: overdue «volver a llamar» → due today → never called
    (labs first, fit, signals, sourced phones before «verificar») → called before, oldest call first."""
    params = {"today": today, "segment": segment, "fit": fit, "limit": limit, "offset": offset}
    conn = cur.connection
    with conn.cursor() as counts_cur:
        with conn.pipeline():  # both statements in one round trip
            cur.execute(_QUEUE_PAGE, params)
            counts_cur.execute(_QUEUE_COUNTS, {"today": today})
        rows = _rows(cur)
        counts = dict(zip([d.name for d in counts_cur.description], counts_cur.fetchone(), strict=True))
    items = []
    for r in _not_blocked(cur, rows):
        p = r["p"]
        reason = _why(p)
        if r["bucket"] == 0:
            reason = f"Volver a llamar (desde el {r['call_next_at'].date().strftime('%d-%m')})"
        elif r["bucket"] == 1:
            reason = "Volver a llamar hoy"
        items.append({
            "finding_id": r["finding_id"], "organization_id": r["organization_id"],
            "name": p.get("organization_name"), "segment": p.get("segment"), "place": _place(p),
            "fit": p.get("fit"), "reason": reason, "phone": r["phone"], "phone_source": r["phone_source"],
            "phone_verified": bool(r["phone_verified"]), "is_lab": r["is_lab"],
            "last_call": None if r["call_outcome"] is None else {
                "outcome": r["call_outcome"], "at": r["call_at"].isoformat()},
            "next_at": r["call_next_at"].isoformat() if r["call_outcome"] == "volver_llamar" else None,
        })
    return {"items": items, "counts": {k: int(v) for k, v in counts.items()}}


def list_no_phone(cur: Any, *, limit: int, offset: int) -> dict[str, Any]:
    """«Buscar teléfono»: organisations without a phone, labs and best fit first, with the latest
    machine-proposed phone (a search result) when there is one."""
    # `today` only sorts call buckets, which this list does not read.
    cur.execute(_NO_PHONE_PAGE, {"today": date.today(), "limit": limit, "offset": offset})
    rows = _rows(cur)
    total = int(rows[0]["total"]) if rows else 0
    return {"total": total, "items": [{
        "finding_id": r["finding_id"], "name": r["p"].get("organization_name"), "segment": r["p"].get("segment"),
        "place": _place(r["p"]), "why": _why(r["p"]), "website": r["p"].get("website"),
        "proposed_phone": r["proposed_phone"], "proposed_source": r["proposed_source"],
    } for r in _not_blocked(cur, rows)]}


def funnel(cur: Any, *, since: date) -> dict[str, Any]:
    """«Embudo» since a day (Santiago): calls, reached, conversations (a qualification), interested, and
    the cases opened from a call with a quote sent or won; per day, per person, and why not interested."""
    cur.execute(_FUNNEL, {"since": since, "reached": list(REACHED)})
    calls, reached, conversations, interested, quotes, won, per_day, per_operator, reasons = cur.fetchone()
    return {"calls": calls, "reached": reached, "conversations": conversations, "interested": interested,
            "quotes": quotes, "won": won, "per_day": per_day, "per_operator": per_operator,
            "no_interesa_reasons": reasons}

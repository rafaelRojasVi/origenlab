"""«Llamadas», «Buscar teléfono» and «Embudo» — reads over organisation findings and call notes.

An organisation finding is a `prospect_finding` source record with payload `kind: organizacion` (the
worker's batch load). Its CRM organisation is the one its `organization_name` assertion was resolved
to (the Contactar promotion); its calls are the active `crm.note` llamada rows on that organisation.
Paging, filtering and ordering run in SQL; only the page shown is checked against Bajas.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from origenlab_api.v2.commands import normalize_email
from origenlab_api.v2.prospect_findings.classify import _MANY_BLOCKS, domain_of

SANTIAGO = ZoneInfo("America/Santiago")
SEGMENTS = ("clinico", "agua_ambiente", "alimentos_agro", "pesca_acuicultura", "mineria",
            "investigacion_universidad", "industria_quimica_farma", "apr_cooperativa", "otro")
#: Outcomes where somebody answered (the funnel's «reached»).
REACHED = ("contesto", "volver_llamar", "no_interesa", "interesado", "reunion")
_SIGNALS = (("iso17025", "ISO 17025"), ("reg_sag", "Registro SAG"), ("reg_etfa", "ETFA"),
            ("reg_supersalud", "SuperSalud"), ("compras_publicas", "Compras públicas"),
            ("anid_projects", "Proyectos ANID"), ("fondequip", "Fondequip"))


def _on(signal: str) -> str:
    return f"(coalesce(f.p->'signals'->>'{signal}', '') not in ('', 'false', '0', 'null'))"


#: Every organisation finding still worth a call, with its phone, its organisation and last call.
#: The queue phone is the one loaded with the finding (payload `phone` / `phone_source`). A phone that
#: arrives later (a refresh or a search: a phone assertion with another value) is only a proposal,
#: shown in «Buscar teléfono» until a person confirms it (ruling R9).
_BASE = f"""
with f as (
  select s.id, s.payload as p,
         (select a.resolved_id from evidence.assertion a
           where a.source_record_id = s.id and a.kind = 'organization_name'
             and a.resolved_kind = 'organization' limit 1) as org_id,
         cp.phone as cp_phone, ed.phone as ed_phone, ed.url as ed_url, ed.at as ed_at,
         case when pr.value->>'value' is distinct from s.payload->>'phone' and pr.value->>'value' is distinct from ed.phone
                and pr.value->>'value' is distinct from cp.phone then pr.value->>'value' end as proposed_phone,
         pr.value->>'source_url' as proposed_source, e.edits
    from evidence.source_record s
    -- (1) the institution's confirmed phone, once promoted: the latest
    left join lateral (
          select cp.value_norm as phone from crm.contact_point cp
           where cp.kind = 'phone' and cp.status = 'active' and cp.confirmation = 'confirmed'
             and cp.organization_id = (select a.resolved_id from evidence.assertion a
                   where a.source_record_id = s.id and a.kind = 'organization_name'
                     and a.resolved_kind = 'organization' limit 1)
           order by cp.updated_at desc, cp.id desc limit 1) cp on true
    -- (2) the phone a person found, with the page it came from
    left join lateral (
          select e.changes->>'phone' as phone, e.changes->>'phone_source_url' as url, e.edited_at as at
            from crm.prospect_edit e
           where e.source_record_id = s.id and nullif(e.changes->>'phone', '') is not null
           order by e.edited_at desc, e.id desc limit 1) ed on true
    left join lateral (
          -- the latest phone asserted; a proposal only when it is none of the above (a refresh may
          -- bring the loaded phone back, A→B→A, and then B is no longer proposed)
          select a.value from evidence.assertion a
           where a.source_record_id = s.id and a.kind = 'contact_address' and a.value->>'kind' = 'phone'
           order by a.created_at desc, a.id desc limit 1) pr on true
    -- a person's corrections, oldest first (`apply_edits` reads them over the payload)
    left join lateral (
          select jsonb_agg(x.changes order by x.edited_at, x.id) as edits
            from crm.prospect_edit x where x.source_record_id = s.id) e on true
    -- the latest «Prospectos» verdict (`reads.view_of`): descartar is never listed, mas_tarde not before its day
    left join lateral (
          select x.verdict, x.remind_on from crm.prospect_review x
           where x.source_record_id = s.id order by x.reviewed_at desc, x.id desc limit 1) rv on true
   where s.kind = 'prospect_finding' and s.payload->>'kind' = 'organizacion'
     and not s.is_quarantined and s.superseded_by_source_record_id is null
     and s.payload->>'hidden_reason' is null
     and coalesce(s.payload->>'prior_status', '') not like 'excluido%%'
     and rv.verdict is distinct from 'descartar'
     and (rv.verdict = 'mas_tarde' and (rv.remind_on is null or rv.remind_on > %(today)s)) is not true
), c as (
  select distinct on (n.subject_id) n.subject_id, n.call_outcome, coalesce(n.occurred_at, n.created_at) as at,
         n.call_next_at, (n.call_next_at at time zone 'America/Santiago')::date as next_day
    from crm.note n
   where n.note_kind = 'llamada' and n.status = 'active' and n.subject_kind = 'organization'
   order by n.subject_id, coalesce(n.occurred_at, n.created_at) desc, n.revision_no desc, n.created_at desc
), q as (
  select f.id, f.p, f.edits, f.org_id, c.call_outcome, c.at as call_at, c.call_next_at,
         ph.phone, f.proposed_phone, f.proposed_source,
         case when ph.phone = f.ed_phone then coalesce(f.ed_url, 'sin_fuente')
              when ph.phone = f.p->>'phone' then coalesce(f.p->>'phone_source', 'sin_fuente')
              else 'sin_fuente' end as phone_source,
         ph.phone = f.cp_phone or ph.phone = f.ed_phone
           or (ph.phone = f.p->>'phone' and coalesce(f.p->>'phone_source', 'sin_fuente') <> 'sin_fuente') as phone_verified,
         ph.phone is null as needs_phone,
         case when c.call_outcome = 'volver_llamar' and c.next_day < %(today)s then 0
              when c.call_outcome = 'volver_llamar' and c.next_day = %(today)s then 1
              when c.call_outcome is null then 2 else 3 end as bucket,
         ph.phone is not null
           and c.call_outcome is distinct from 'no_interesa'
           and (c.call_outcome = 'volver_llamar' and c.next_day > %(today)s) is not true as callable,
         coalesce((f.p->>'is_lab')::boolean, false) as is_lab,
         case f.p->>'fit' when 'alta' then 0 when 'media' then 1 else 2 end as fit_rank,
         4 * ({_on('iso17025')} or {_on('reg_sag')} or {_on('reg_etfa')} or {_on('reg_supersalud')})::int
           + 2 * {_on('compras_publicas')}::int + {_on('anid_projects')}::int as signal_score
    from f left join c on c.subject_id = f.org_id
    -- the callable phone: (1) confirmed on the institution, (2) found by a person, (3) the loaded one.
    -- After «Número malo» the loaded one is out; only a phone confirmed or found since brings it back.
    cross join lateral (select case when c.call_outcome = 'numero_malo'
              then coalesce(f.cp_phone, case when f.ed_at > c.at then f.ed_phone end)
              else coalesce(f.cp_phone, f.ed_phone, f.p->>'phone') end as phone) ph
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
select q.id::text as finding_id, q.org_id::text as organization_id, q.p, q.edits, q.phone, q.phone_source,
       q.call_outcome, q.call_at, q.call_next_at, q.bucket, q.is_lab, {_EMAIL},
       q.phone_verified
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
       count(*) filter (where needs_phone) as sin_telefono,
       count(*) filter (where needs_phone and p->>'fit' = 'alta') as sin_telefono_alta
  from q
"""
_NO_PHONE_PAGE = _BASE + f"""
select q.id::text as finding_id, q.p, q.edits, {_EMAIL}, q.proposed_phone, q.proposed_source
  from q
 where q.needs_phone
 order by q.is_lab desc, q.fit_rank, q.signal_score desc, q.p->>'organization_name', q.id
 limit %(limit)s offset %(offset)s
"""
_NO_PHONE_COUNT = _BASE + "select count(*) from q where q.needs_phone"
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
       (select coalesce(jsonb_agg(jsonb_build_object('operator', name, 'operator_id', id, 'calls', k)
                                  order by k desc, name), '[]'::jsonb)
          from (select c.author_operator_id::text as id, coalesce(op.display_name, 'Sin nombre') as name, count(*) as k
                  from c left join platform.operator op on op.id = c.author_operator_id group by 1, 2) x),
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


def _effective(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Each row as a person last left it (`apply_edits`): an edited email is the one checked against
    Bajas — the address `log_call` checks — and corrected names and websites are the ones shown."""
    from origenlab_api.v2.prospect_findings.commands import apply_edits  # commands imports this module

    for r in rows:
        r["p"] = apply_edits({**r["p"], "email": r["email"]}, r.pop("edits"))
        r["email"] = r["p"].get("email")
    return rows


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
    for r in _not_blocked(cur, _effective(rows)):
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
    # a full page before Bajas may have more after it, even when every row on it was blocked
    return {"items": items, "counts": {k: int(v) for k, v in counts.items()}, "has_more": len(rows) == limit}


def list_no_phone(cur: Any, *, limit: int, offset: int) -> dict[str, Any]:
    """«Buscar teléfono»: organisations loaded without a phone or whose last call was «Número malo»;
    labs and best fit first, with the latest proposed phone (refresh or search) if any."""
    params = {"today": datetime.now(SANTIAGO).date(), "limit": limit, "offset": offset}
    cur.execute(_NO_PHONE_COUNT, params)  # apart from the page: a page past the end keeps the total
    total = int(cur.fetchone()[0])
    cur.execute(_NO_PHONE_PAGE, params)
    rows = _effective(_rows(cur))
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

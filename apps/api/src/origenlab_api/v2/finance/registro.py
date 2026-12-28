"""«Registro»: who changed what, when and why, read from the append-only `crm.domain_event` rows of the finance aggregates.

`registro` is the pure formatter; `read_registro` loads the events. Only finance aggregates are read, and only the
payload fields named in `FIELD_LABELS` are shown as changes, so a note or an id can never be mistaken for a figure.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.finance.partners import paid_by_to_json

AGGREGATES = ("partner_transfer", "finance_document", "expense", "supplier_order", "purchase_document", "purchase_allocation",
              "tax_giro", "tax_period", "monthly_target", "partner_rule", "supplier_order_document", "row_payment", "invoice_cession",
              "bank_balance", "tgr_agreement")

WHAT = {
    "partner_transfer.registered": "Registró una transferencia", "partner_transfer.updated": "Editó una transferencia",
    "partner_transfer.confirmed": "Confirmó una transferencia", "partner_transfer.removed": "Quitó una transferencia",
    "partner_transfer.restored": "Devolvió una transferencia", "partner_transfer.allocated": "Repartió una entrega",
    "finance_document.attached": "Adjuntó un documento", "finance_document.removed": "Quitó un documento", "finance_document.restored": "Devolvió un documento",
    "expense.created": "Registró un gasto", "expense.updated": "Editó un gasto", "expense.removed": "Quitó un gasto", "expense.restored": "Devolvió un gasto",
    "supplier_order.created": "Registró un pedido", "supplier_order.updated": "Editó un pedido",
    "supplier_order.removed": "Quitó un pedido", "supplier_order.restored": "Devolvió un pedido", "purchase_document.updated": "Editó una factura de compra",
    "invoice_cession.ceded": "Cedió una factura a factoring", "invoice_cession.undone": "Deshizo una cesión de factura",
    "invoice_cession.payout_recorded": "Registró la liquidación de una cesión", "invoice_cession.release_recorded": "Registró la liberación de una retención",
    "invoice_cession.payout_removed": "Quitó un pago de una cesión",
    "row_payment.added": "Registró un pago", "row_payment.removed": "Quitó un pago",
    "purchase_document.imported": "Importó una factura de compra", "purchase_document.reclassified": "Reclasificó una factura de compra",
    "purchase_allocation.added": "Asignó una compra a un caso", "purchase_allocation.removed": "Quitó la asignación de una compra", "purchase_allocation.restored": "Devolvió la asignación de una compra",
    "supplier_order_document.linked": "Enlazó un pedido con una factura",
    "supplier_order_document.unlinked": "Quitó el enlace pedido-factura",
    "tax_giro.recorded": "Registró un giro del SII", "tax_giro.closed": "Cerró un giro del SII",
    "tax_giro.tgr_total_read": "Anotó lo que cobra la Tesorería por un giro, con recargos",
    "bank_balance.recorded": "Anotó el saldo del banco", "bank_balance.removed": "Quitó una lectura del saldo del banco",
    "tgr_agreement.recorded": "Registró un convenio de la Tesorería", "tgr_agreement.removed": "Quitó un convenio de la Tesorería",
    "tgr_agreement.instalment_paid": "Marcó una cuota de convenio como pagada", "tgr_agreement.instalment_unpaid": "Desmarcó una cuota de convenio",
    "invoice_cession.client_due_set": "Anotó cuándo debe pagar el cliente a la financiera", "invoice_cession.client_paid": "Anotó que el cliente pagó a la financiera",
    "invoice_cession.client_paid_undone": "Deshizo «el cliente pagó a la financiera»",
    "tax_period.recorded": "Registró un periodo de IVA", "monthly_target.set": "Fijó la meta del mes", "partner_rule.set": "Cambió la regla de reparto",
}
FIELD_LABELS = {
    "amount_clp": "Monto", "transferred_on": "Fecha", "partner": "Socio", "direction": "Sentido", "paid_to": "Pagado a", "notes": "Notas",
    "paid_by": "Pagó", "month": "Mes", "category": "Categoría", "supplier_name": "Proveedor", "ordered_on": "Fecha del pedido",
    "currency": "Moneda", "classification": "Clasificación", "kind": "Tipo", "original_filename": "Archivo", "share": "Parte",
    "balance": "Saldo", "due_on": "Vence", "folio": "Folio", "confirmed": "Confirmada", "period": "Periodo", "ppm_amount": "PPM",
    "f29_total": "Total F29", "paid_amount": "Monto pagado", "paid_on": "Pagado el",
    "total_clp": "Total", "resolution": "Resolución", "read_on": "Leído el", "account": "Cuenta", "client_due_on": "Vence para el cliente",
    "assumed_pay_on": "Fecha supuesta de pago",
}
_TARGET = {"supplier_order": "pedido", "purchase_document": "factura de compra", "expense": "gasto", "case": "caso", "retiro": "retiro"}
_PARTNER_FIELDS = {"paid_by", "partner"}

_SQL = """
select e.recorded_at, e.aggregate_kind, e.aggregate_id::text as aggregate_id, e.event_type, e.payload, op.display_name as operator
  from crm.domain_event e left join platform.operator op on op.id = e.actor_operator_id
 where e.aggregate_kind = any(%(kinds)s)
   and (%(event_kind)s::text is null or e.aggregate_kind = %(event_kind)s)
   and (%(operator)s::text is null or op.display_name ilike '%%' || %(operator)s || '%%')
   and (%(date_from)s::date is null or (e.recorded_at at time zone 'America/Santiago')::date >= %(date_from)s::date)
   and (%(date_to)s::date is null or (e.recorded_at at time zone 'America/Santiago')::date <= %(date_to)s::date)
   and (%(kind)s::text is null
        or (e.aggregate_kind = %(kind)s and e.aggregate_id::text = %(id)s)
        or (e.aggregate_kind = 'finance_document' and e.payload ->> 'subject_kind' = %(kind)s and e.payload ->> 'subject_id' = %(id)s)
        or (e.aggregate_kind = 'invoice_cession' and %(kind)s = 'invoice' and e.payload ->> 'invoice_id' = %(id)s)
        or (e.aggregate_kind = 'row_payment' and e.payload -> 'lines' @> jsonb_build_array(jsonb_build_object('subject_kind', %(kind)s::text, 'subject_id', %(id)s::text)))
        or (e.aggregate_kind = 'supplier_order_document'
            and ((%(kind)s = 'supplier_order' and e.payload ->> 'supplier_order_id' = %(id)s)
                 or (%(kind)s = 'purchase_document' and e.payload ->> 'purchase_document_id' = %(id)s))))
 order by e.stream_position desc limit %(limit)s offset %(offset)s
"""


# The human name and the screen link of the rows an entry is about (L8): one lookup for the page of events.
# `want` is read from the page itself (its aggregate, the row a payload names, an invoice, the lines of a payment), so the lookup needs no round trip after the page.
_NAMES_SQL = f"""
with page as ({_SQL}),
want as (
  select aggregate_kind as kind, aggregate_id::uuid as id from page
  union select payload ->> 'subject_kind', (payload ->> 'subject_id')::uuid from page
   where coalesce(payload ->> 'subject_kind', '') <> '' and coalesce(payload ->> 'subject_id', '') <> ''
  union select 'invoice', (payload ->> 'invoice_id')::uuid from page where coalesce(payload ->> 'invoice_id', '') <> ''
  union select l ->> 'subject_kind', (l ->> 'subject_id')::uuid
    from page, jsonb_array_elements(case when jsonb_typeof(payload -> 'lines') = 'array' then payload -> 'lines' else '[]'::jsonb end) l
   where coalesce(l ->> 'subject_kind', '') <> '' and coalesce(l ->> 'subject_id', '') <> ''
)
select w.kind, w.id::text as id,
       coalesce(so.supplier_name, pd.supplier_name, ex.category, g.folio::text, inv.client_name, ic.factor_name, tp.period::text, fd.original_filename,
                sods.supplier_name, pad.supplier_name, t.partner) as label,
       coalesce(so.amount_clp, pd.total_amount, ex.amount_clp, g.balance, inv.total_amount, ic.amount_ceded, t.amount_clp)::bigint as amount,
       coalesce(pd.folio, inv.folio, ici.folio, pad.folio, g.folio) as folio, ex.notes as detail, t.direction, t.transferred_on,
       fd.subject_kind as doc_kind, fd.subject_id::text as doc_id, ic.invoice_id::text as cession_invoice,
       sod.supplier_order_id::text as link_order, pa.purchase_document_id::text as alloc_doc
  from want w
  left join crm.supplier_order so on w.kind = 'supplier_order' and so.id = w.id
  left join crm.purchase_document pd on w.kind = 'purchase_document' and pd.id = w.id
  left join crm.expense ex on w.kind = 'expense' and ex.id = w.id
  left join crm.partner_transfer t on w.kind = 'partner_transfer' and t.id = w.id
  left join crm.tax_giro g on w.kind = 'tax_giro' and g.id = w.id
  left join crm.tax_period tp on w.kind = 'tax_period' and tp.id = w.id
  left join crm.invoice inv on w.kind = 'invoice' and inv.id = w.id
  left join crm.finance_document fd on w.kind = 'finance_document' and fd.id = w.id
  left join crm.invoice_cession ic on w.kind = 'invoice_cession' and ic.id = w.id
  left join crm.invoice ici on ici.id = ic.invoice_id
  left join crm.supplier_order_document sod on w.kind = 'supplier_order_document' and sod.id = w.id
  left join crm.supplier_order sods on sods.id = sod.supplier_order_id
  left join crm.purchase_allocation pa on w.kind = 'purchase_allocation' and pa.id = w.id
  left join crm.purchase_document pad on pad.id = pa.purchase_document_id
"""
_COUNT_SQL = _SQL.split("order by e.stream_position")[0].replace(
    "select e.recorded_at, e.aggregate_kind, e.aggregate_id::text as aggregate_id, e.event_type, e.payload, op.display_name as operator",
    "select count(*)")

#: The restore command that undoes a removal of each aggregate.
RESTORE = {"partner_transfer": "restore-partner-transfer", "finance_document": "restore-finance-document", "expense": "restore-expense",
           "supplier_order": "restore-supplier-order", "purchase_allocation": "restore-purchase-allocation",
           "row_payment": "restore-row-payment"}


def _money(n: Any) -> str:
    return "$" + f"{int(n):,}".replace(",", ".")


def _name(kind: str, n: dict[str, Any]) -> str:
    """The row in words: who it is with, the folio or the amount."""
    if kind == "partner_transfer":
        who = {"partner_b": "Sebastián", "partner_a": "Tatiana"}.get(n["label"], n["label"])
        return f"{who} · {'entrega' if n['direction'] == 'in' else 'pago'} {_money(n['amount'])}" + (f" del {n['transferred_on']:%d-%m-%Y}" if n.get("transferred_on") else "")
    parts = [n["label"] if kind != "tax_giro" else f"Giro folio {n['label']}"]
    if kind in ("purchase_document", "invoice", "invoice_cession", "supplier_order_document", "purchase_allocation") and n.get("folio"):
        parts.append(f"folio {n['folio']}")
    if kind == "expense" and n.get("detail"):
        parts.append(n["detail"])
    if n.get("amount") is not None and kind not in ("finance_document", "tax_period", "supplier_order_document", "purchase_allocation"):
        parts.append(_money(n["amount"]))
    return " · ".join(p for p in parts if p)


def _resolve(kind: str, id_: str, n: dict[str, Any]) -> dict[str, Any]:
    """`name` and the `link` {kind, id} (the row a screen opens) of an aggregate; a document opens the row it is attached to."""
    link = {"kind": kind, "id": id_}
    if kind == "finance_document" and n.get("doc_kind"):
        link = {"kind": n["doc_kind"], "id": n["doc_id"]}
    elif kind == "invoice_cession" and n.get("cession_invoice"):
        link = {"kind": "invoice", "id": n["cession_invoice"]}
    elif kind == "supplier_order_document" and n.get("link_order"):
        link = {"kind": "supplier_order", "id": n["link_order"]}
    elif kind == "purchase_allocation" and n.get("alloc_doc"):
        link = {"kind": "purchase_document", "id": n["alloc_doc"]}
    return {"name": _name(kind, n), "link": link}


_WORDS = {"sebastian": "Sebastián", "tatiana": "Tatiana", "in": "Entrega a la empresa", "out": "Pago al socio", "empresa": "La empresa",
          "proveedor": "El proveedor"}


def _show(field: str, value: Any) -> Any:
    if field in _PARTNER_FIELDS and isinstance(value, str):
        value = paid_by_to_json(value)
    return _WORDS.get(value, value) if field in _PARTNER_FIELDS | {"direction", "paid_to"} and isinstance(value, str) else value


def _change(field: str, before: Any, after: Any) -> dict[str, Any]:
    return {"field": field, "label": FIELD_LABELS[field], "before": _show(field, before), "after": _show(field, after)}


def _split_text(parts: list[dict[str, Any]]) -> str:
    if not parts:
        return "sin reparto"
    return "; ".join(f"${int(a['amount_clp']):,}".replace(",", ".") + f" a {_TARGET.get(a['target_kind'], a['target_kind'])}"
                     + (f" {str(a['target_id'])[:8]}" if a.get("target_id") else "") for a in parts)


def _changes(p: dict[str, Any]) -> list[dict[str, Any]]:
    before, after = p.get("before"), p.get("after")
    if isinstance(before, list) or isinstance(after, list):  # a split: what it was and what it became
        return [{"field": "allocations", "label": "Reparto", "before": _split_text(before or []), "after": _split_text(after or [])}]
    if after is None and isinstance(before, dict):  # a removal: everything it held goes to null
        return [_change(f, before[f], None) for f in FIELD_LABELS if before.get(f) is not None]
    if isinstance(after, dict):
        before = before if isinstance(before, dict) else {}
        return [_change(f, before.get(f), after.get(f)) for f in FIELD_LABELS if f in after and before.get(f) != after.get(f)]
    if p.get("field") in FIELD_LABELS:
        return [_change(p["field"], before, after)]
    return [_change(f, None, p[f]) for f in FIELD_LABELS if p.get(f) is not None]


def registro(events: list[dict[str, Any]], names: dict[tuple[str, str], dict[str, Any]] | None = None) -> dict[str, Any]:
    names = names or {}
    items = []
    for e in sorted(events, key=lambda e: e["recorded_at"], reverse=True):  # stable: same-instant events keep the loader's order
        p = e["payload"] or {}
        on_row = e["aggregate_kind"] == "finance_document" and p.get("subject_kind") and p.get("subject_id")
        # the row the entry is about, in words, and where to open it: a payment names its first row, a cession its invoice
        about = (e["aggregate_kind"], e["aggregate_id"])
        if e["aggregate_kind"] == "row_payment" and p.get("lines"):
            about = (p["lines"][0]["subject_kind"], p["lines"][0]["subject_id"])
        elif e["aggregate_kind"] == "invoice_cession" and p.get("invoice_id"):
            about = ("invoice", p["invoice_id"])
        row = _resolve(about[0], about[1], names[about]) if about in names and names[about].get("label") is not None else {
            "name": None, "link": {"kind": about[0], "id": about[1]}}
        if about[0] == "finance_document" and on_row and (p["subject_kind"], p["subject_id"]) in names:  # a file: named by the row it is attached to
            host = _resolve(p["subject_kind"], p["subject_id"], names[(p["subject_kind"], p["subject_id"])])
            row = {**host, "name": " · ".join(x for x in (row["name"], host["name"]) if x)}
        removed_kind = e["event_type"].endswith(".removed") and e["aggregate_kind"] in RESTORE
        field_edit = e["event_type"].endswith(".updated") and any(c["before"] is not None for c in _changes(p))
        items.append({"name": row["name"], "link": row["link"],
                      # a removal is undone by its restore command; a field edit by writing the old value back
                      "restore": {"command": RESTORE[e["aggregate_kind"]], "id": e["aggregate_id"]} if removed_kind else None,
                      "undo_fields": [{"field": c["field"], "value": c["before"]} for c in _changes(p) if c["before"] is not None] if field_edit else None,"at": e["recorded_at"].isoformat(), "who": e["operator"], "what": "Devolvió un pago quitado" if p.get("restored") else WHAT.get(e["event_type"], e["event_type"]),
                      "event_type": e["event_type"],
                      "subject": {"kind": p["subject_kind"], "id": p["subject_id"]} if on_row else {"kind": e["aggregate_kind"], "id": e["aggregate_id"]},
                      "changes": _changes(p), "reason": p.get("reason") or p.get("note")})
    return {"items": items}


def read_registro(repo: Any, subject_kind: str | None, subject_id: str | None, limit: int = 200, *, event_kind: str | None = None,
                  operator: str | None = None, date_from: Any = None, date_to: Any = None, offset: int = 0) -> dict[str, Any]:
    """`GET /v2/workspace/finance/registro[?subject_kind=&subject_id=]`: newest first, `limit` events from `offset`, optionally only
    one kind of row (`event_kind`), one operator (name contains) or a Santiago-day range; `has_more` says another page exists."""
    return registro_report(repo._batch(registro_queries(subject_kind, subject_id, limit, event_kind=event_kind, operator=operator,
                                                        date_from=date_from, date_to=date_to, offset=offset)), limit, offset)


def registro_queries(subject_kind: str | None, subject_id: str | None, limit: int = 200, *, event_kind: str | None = None,
                     operator: str | None = None, date_from: Any = None, date_to: Any = None, offset: int = 0) -> list[tuple[str, Any]]:
    """The three statements of `read_registro` (the count, the page and the names of its rows), known up front."""
    args = {"kinds": list(AGGREGATES), "kind": subject_kind, "id": subject_id, "event_kind": event_kind, "operator": operator,
            "date_from": date_from, "date_to": date_to, "limit": limit + 1, "offset": offset}
    return [(_COUNT_SQL, args), (_SQL, args), (_NAMES_SQL, args)]


def registro_report(results: list[list[dict[str, Any]]], limit: int, offset: int) -> dict[str, Any]:
    """`read_registro` over the results of `registro_queries`."""
    count, page, name_rows = results
    total = int(count[0]["count"])
    events = page[:limit]
    names = {(r["kind"], r["id"]): r for r in name_rows}
    out = registro(events, names=names)
    # `total` = every event that matches the filters (the panel says «N de total»); `has_more` = another page starts at offset + limit
    out["total"], out["offset"], out["has_more"] = total, offset, offset + len(events) < total
    return out


_QUITADAS_SQL = """
select 'supplier_order' as kind, so.id::text as id, so.version, so.supplier_name as label, so.amount_clp::bigint as amount_clp, so.removed_at, so.remove_reason as reason,
       op.display_name as removed_by, 'restore-supplier-order' as command, null::text as payment_group
  from crm.supplier_order so left join platform.operator op on op.id = so.removed_by_operator_id where so.removed_at is not null
union all
select 'expense', e.id::text, e.version, coalesce(e.notes, e.category), e.amount_clp::bigint, e.removed_at, e.remove_reason, op.display_name, 'restore-expense', null
  from crm.expense e left join platform.operator op on op.id = e.removed_by_operator_id where e.removed_at is not null
union all
select 'row_payment', p.payment_group::text, 1, 'Pago del ' || to_char(min(p.paid_on), 'DD-MM-YYYY'), sum(p.amount)::bigint, max(p.removed_at), max(p.remove_reason), max(op.display_name),
       'restore-row-payment', p.payment_group::text
  from crm.row_payment p left join platform.operator op on op.id = p.removed_by_operator_id
 where p.removed_at is not null group by p.payment_group
 order by removed_at desc
"""


def read_quitadas(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/quitadas`: every removed supplier order, expense and payment, newest first, each with the version and the
    command that brings it back. Independent of the Registro's event window: a row removed long ago is still here."""
    [rows] = repo._batch([(_QUITADAS_SQL, None)])
    return {"items": [{"kind": r["kind"], "id": r["id"], "label": r["label"], "amount_clp": int(r["amount_clp"] or 0), "removed_at": r["removed_at"].isoformat(),
                       "removed_by": r["removed_by"], "reason": r["reason"],
                       "restore": {"command": r["command"], "id": r["id"], **({"expected_version": int(r["version"])} if r["kind"] != "row_payment" else {})}}
                      for r in rows]}

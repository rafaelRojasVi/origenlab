"""«Registro»: who changed what, when and why, read from the append-only `crm.domain_event` rows of the finance aggregates.

`registro` is the pure formatter; `read_registro` loads the events. Only finance aggregates are read, and only the
payload fields named in `FIELD_LABELS` are shown as changes, so a note or an id can never be mistaken for a figure.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.finance.partners import paid_by_to_json

AGGREGATES = ("partner_transfer", "finance_document", "expense", "supplier_order", "purchase_document", "purchase_allocation",
              "tax_giro", "tax_period", "monthly_target", "partner_rule", "supplier_order_document", "row_payment", "invoice_cession")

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
    "tax_period.recorded": "Registró un periodo de IVA", "monthly_target.set": "Fijó la meta del mes", "partner_rule.set": "Cambió la regla de reparto",
}
FIELD_LABELS = {
    "amount_clp": "Monto", "transferred_on": "Fecha", "partner": "Socio", "direction": "Sentido", "paid_to": "Pagado a", "notes": "Notas",
    "paid_by": "Pagó", "month": "Mes", "category": "Categoría", "supplier_name": "Proveedor", "ordered_on": "Fecha del pedido",
    "currency": "Moneda", "classification": "Clasificación", "kind": "Tipo", "original_filename": "Archivo", "share": "Parte",
    "balance": "Saldo", "due_on": "Vence", "folio": "Folio", "confirmed": "Confirmada", "period": "Periodo", "ppm_amount": "PPM",
    "f29_total": "Total F29", "paid_amount": "Monto pagado", "paid_on": "Pagado el",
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


def registro(events: list[dict[str, Any]], subject: tuple[str, str] | None = None) -> dict[str, Any]:
    items = []
    for e in sorted(events, key=lambda e: e["recorded_at"], reverse=True):  # stable: same-instant events keep the loader's order
        p = e["payload"] or {}
        if subject is not None and (e["aggregate_kind"], e["aggregate_id"]) != subject and not (
                e["aggregate_kind"] == "finance_document" and (p.get("subject_kind"), p.get("subject_id")) == subject) and not (
                e["aggregate_kind"] == "invoice_cession" and subject == ("invoice", p.get("invoice_id"))) and not (
                e["aggregate_kind"] == "row_payment"
                and any((x["subject_kind"], x["subject_id"]) == subject for x in p.get("lines", []))) and not (
                e["aggregate_kind"] == "supplier_order_document"
                and subject in (("supplier_order", p.get("supplier_order_id")), ("purchase_document", p.get("purchase_document_id")))):
            continue
        on_row = e["aggregate_kind"] == "finance_document" and p.get("subject_kind") and p.get("subject_id")
        items.append({"at": e["recorded_at"].isoformat(), "who": e["operator"], "what": WHAT.get(e["event_type"], e["event_type"]),
                      "event_type": e["event_type"],
                      "subject": {"kind": p["subject_kind"], "id": p["subject_id"]} if on_row else {"kind": e["aggregate_kind"], "id": e["aggregate_id"]},
                      "changes": _changes(p), "reason": p.get("reason") or p.get("note")})
    return {"items": items}


def read_registro(repo: Any, subject_kind: str | None, subject_id: str | None, limit: int = 200, *, event_kind: str | None = None,
                  operator: str | None = None, date_from: Any = None, date_to: Any = None, offset: int = 0) -> dict[str, Any]:
    """`GET /v2/workspace/finance/registro[?subject_kind=&subject_id=]`: newest first, `limit` events from `offset`, optionally only
    one kind of row (`event_kind`), one operator (name contains) or a Santiago-day range; `has_more` says another page exists."""
    with repo._read() as cur:
        cur.execute(_SQL, {"kinds": list(AGGREGATES), "kind": subject_kind, "id": subject_id, "limit": limit + 1, "offset": offset,
                           "event_kind": event_kind, "operator": operator, "date_from": date_from, "date_to": date_to})
        cols = [c.name for c in cur.description]
        events = [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]
    out = registro(events[:limit])
    out["has_more"] = len(events) > limit
    return out

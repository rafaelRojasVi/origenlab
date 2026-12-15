"""`set_case_distributed` — «Marcar repartida» on a won sale (database). Fictitious values only.

Reuses the fixtures and helpers of `test_v2_case_won_command.py`.
"""

from __future__ import annotations

from datetime import date, timedelta

import psycopg
import pytest
from pydantic import ValidationError

from origenlab_api.v2.case_commands import SET_CASE_DISTRIBUTED, SetCaseDistributedBody, validated_case
from origenlab_api.v2.commands import CommandRefused, request_digest
from v2_command_harness import needs_db

from test_v2_case_win_undo import _won_case  # noqa: F401 - helper
from test_v2_case_won_command import (  # noqa: F401 - fixtures and helpers
    _one,
    _operator,
    _repos,
    db,
    world,
)

pytestmark = needs_db
DAY = date(2026, 12, 1)


def _set(db, world, case_id, version, day, key=None):
    cases, _ = _repos(db)
    body = SetCaseDistributedBody(opportunity_id=case_id, opportunity_version=version, distributed_on=day)
    return cases.execute(command_name=SET_CASE_DISTRIBUTED, operator=_operator(world),
                         fields=validated_case(SET_CASE_DISTRIBUTED, body),
                         idempotency_key=key or f"pytest-distributed-{case_id[:8]}-{version}-{day}",
                         digest=request_digest(SET_CASE_DISTRIBUTED, body))


def _owner(db, sql, *params):
    with psycopg.connect(db) as conn:
        conn.execute("set role origenlab_owner")
        conn.execute(sql, params)


def _collect(db, case_id, share=1):
    """A factura on the case for 1/`share` of the sale total (1.190 with IVA), marked paid."""
    _owner(db, "update crm.opportunity set won_net_override = 1000 where id = %s", case_id)
    total = _one(db, "select round(1000 * (1 + coalesce(qr.tax_rate, 0.19))) from crm.opportunity o "
                     "left join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no "
                     "where o.id = %s", case_id)[0]
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, paid_on, client_rut, client_name, total_amount, "
               "opportunity_id, case_link) values (33, %s, '2026-11-20', '2026-11-30', '76000000-1', 'CLIENTE FICTICIO SPA', "
               "%s, %s, 'operator')", int(case_id[:6], 16) + 1, int(total) // share, case_id)
    # Collected means payment rows (a paid_on alone is not): one payment for the whole invoice.
    _owner(db, "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) "
               "select i.id, '2026-11-30', i.total_amount, (select id from platform.operator limit 1) from crm.invoice i where i.opportunity_id = %s", case_id)


def _cost(db, case_id):
    _owner(db, "insert into crm.purchase_document (id, doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, "
               "vat_recoverable, total_amount, classification, source_file_sha256, opportunity_id) values (gen_random_uuid(), 33, "
               "'76543210-K', 'Proveedor Ficticio SpA', %s, '2026-11-10', 500, 95, 595, 'mercaderia', repeat('0', 64), %s)",
           int(case_id[:6], 16) + 1, case_id)


def test_a_collected_sale_with_its_cost_is_marked_changed_and_taken_back_with_one_event_each(db, world) -> None:
    case_id, version = _won_case(db, world)
    _collect(db, case_id)
    _cost(db, case_id)
    done = _set(db, world, case_id, version, DAY)
    assert (done["distributed_on"], done["opportunity_version"]) == ("2026-12-01", version + 1)
    # What each partner took comes from the ficha (never from the client) and is stored with the day.
    stored = _one(db, "select distributed_on, distributed_sebastian, distributed_tatiana from crm.opportunity where id = %s", case_id)
    assert stored == (DAY, done["sebastian"], done["tatiana"])
    assert done["sebastian"] >= 595 and done["tatiana"] is not None  # at least his capital: the purchase with IVA
    seb, tat = done["sebastian"], done["tatiana"]
    with pytest.raises(CommandRefused) as same:
        _set(db, world, case_id, version + 1, DAY, key="pytest-distributed-same")
    assert (same.value.status_code, same.value.code) == (409, "distributed_unchanged")
    done = _set(db, world, case_id, version + 1, None)
    assert _one(db, "select distributed_on, distributed_sebastian, distributed_tatiana, version from crm.opportunity "
                    "where id = %s", case_id) == (None, None, None, version + 2)
    events = _one(db, "select array_agg(payload order by seq) from crm.domain_event "
                      "where aggregate_id = %s and event_type = 'opportunity.distributed_set'", case_id)[0]
    assert events == [
        {"distributed_on": "2026-12-01", "previous_distributed_on": None, "sebastian": seb, "tatiana": tat, "note": "Reparto de la venta"},
        {"distributed_on": None, "previous_distributed_on": "2026-12-01", "sebastian": None, "tatiana": None, "note": "Reparto de la venta"}]


def test_a_sale_not_fully_collected_is_refused(db, world) -> None:
    case_id, version = _won_case(db, world)
    _cost(db, case_id)
    with pytest.raises(CommandRefused) as unpaid:  # no factura at all
        _set(db, world, case_id, version, DAY)
    assert (unpaid.value.status_code, unpaid.value.code) == (409, "sale_not_collected")
    _collect(db, case_id, share=2)  # an advance only: half
    with pytest.raises(CommandRefused) as half:
        _set(db, world, case_id, version, DAY, key="pytest-distributed-half")
    assert half.value.code == "sale_not_collected"
    assert _one(db, "select distributed_on, version from crm.opportunity where id = %s", case_id) == (None, version)


def test_a_collected_sale_without_cost_or_on_a_future_day_is_refused(db, world) -> None:
    other, v2 = _won_case(db, world)
    _collect(db, other)
    with pytest.raises(CommandRefused) as no_cost:
        _set(db, world, other, v2, DAY)
    assert (no_cost.value.status_code, no_cost.value.code) == (409, "sale_without_cost")
    _cost(db, other)
    with pytest.raises(CommandRefused) as future:
        _set(db, world, other, v2, date.today() + timedelta(days=3), key="pytest-distributed-future")
    assert (future.value.status_code, future.value.code) == (422, "distributed_on_in_future")
    assert _one(db, "select distributed_on, version from crm.opportunity where id = %s", other) == (None, v2)


def test_a_stale_version_is_refused_and_the_body_has_no_default_day(db, world) -> None:
    case_id, version = _won_case(db, world)
    with pytest.raises(CommandRefused) as stale:
        _set(db, world, case_id, version - 1, DAY)
    assert (stale.value.status_code, stale.value.code) == (409, "case_version_conflict")
    with pytest.raises(ValidationError):
        SetCaseDistributedBody(opportunity_id="x", opportunity_version=1)  # distributed_on left out


def test_a_sale_with_a_nota_de_credito_is_collected_when_nothing_is_owed_any_more(db, world) -> None:
    case_id, version = _won_case(db, world)
    _collect(db, case_id)  # factura 1.190 marked paid
    _cost(db, case_id)
    folio = int(case_id[:6], 16) + 1
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, total_amount, opportunity_id, "
               "case_link, reference_doc_type, reference_folio) values (61, %s, '2026-11-25', '76000000-1', 'CLIENTE FICTICIO SPA', "
               "100, %s, 'operator', 33, %s)", folio + 100, case_id, folio)
    done = _set(db, world, case_id, version, DAY)  # the client paid 1.090: the factura less its nota
    assert done["distributed_on"] == "2026-12-01"


def test_a_sale_cancelled_in_full_by_a_nota_de_credito_with_nothing_collected_is_not_collected(db, world) -> None:
    case_id, version = _won_case(db, world)
    _owner(db, "update crm.opportunity set won_net_override = 1000 where id = %s", case_id)
    _cost(db, case_id)
    folio = int(case_id[:6], 16) + 1
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, total_amount, opportunity_id, case_link) "
               "values (33, %s, '2026-11-20', '76000000-1', 'CLIENTE FICTICIO SPA', 1190, %s, 'operator')", folio, case_id)
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, total_amount, opportunity_id, "
               "case_link, reference_doc_type, reference_folio) values (61, %s, '2026-11-25', '76000000-1', 'CLIENTE FICTICIO SPA', "
               "1190, %s, 'operator', 33, %s)", folio + 100, case_id, folio)
    with pytest.raises(CommandRefused) as refused:
        _set(db, world, case_id, version, DAY)
    assert refused.value.code == "sale_not_collected"


def _credit_note(db, case_id, amount, folio_offset=100):
    folio = int(case_id[:6], 16) + 1
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, total_amount, opportunity_id, "
               "case_link, reference_doc_type, reference_folio) values (61, %s, '2026-11-25', '76000000-1', 'CLIENTE FICTICIO SPA', "
               "%s, %s, 'operator', 33, %s)", folio + folio_offset, amount, case_id, folio)
    # The client paid only what the credit note left: shrink (or, when it covers everything, drop) the payment the fixture recorded.
    _owner(db, "delete from crm.invoice_payment p using crm.invoice i where i.id = p.invoice_id and i.opportunity_id = %s and i.doc_type = 33 and p.amount <= %s", case_id, amount)
    _owner(db, "update crm.invoice_payment p set amount = p.amount - %s from crm.invoice i where i.id = p.invoice_id and i.opportunity_id = %s and i.doc_type = 33", amount, case_id)


def test_a_sale_credited_to_99_percent_is_collected_by_its_1_percent_when_nothing_else_is_owed(db, world) -> None:
    case_id, version = _won_case(db, world)
    _collect(db, case_id)  # factura 1.190 marked paid
    _cost(db, case_id)
    _credit_note(db, case_id, 1_178)  # the client pays 12: the factura less its nota
    assert _set(db, world, case_id, version, DAY)["distributed_on"] == "2026-12-01"


def test_a_sale_credited_to_99_percent_is_not_collected_while_something_else_is_owed(db, world) -> None:
    case_id, version = _won_case(db, world)
    _collect(db, case_id)
    _cost(db, case_id)
    _credit_note(db, case_id, 1_178)
    folio = int(case_id[:6], 16) + 1
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, total_amount, opportunity_id, case_link) "
               "values (33, %s, '2026-11-26', '76000000-1', 'CLIENTE FICTICIO SPA', 500, %s, 'operator')", folio + 7, case_id)
    with pytest.raises(CommandRefused) as refused:
        _set(db, world, case_id, version, DAY)
    assert refused.value.code == "sale_not_collected"

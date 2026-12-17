"""`GET /v2/workspace/finance/expenses`: a month that is not a date is refused as a validation error, not a 500."""

from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from origenlab_api.v2.cockpit_routes import _current_operator
from origenlab_api.v2.finance.routes import finance_read_router, get_finance_read_repository


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(finance_read_router)
    app.dependency_overrides[_current_operator] = lambda: SimpleNamespace(role="admin")
    app.dependency_overrides[get_finance_read_repository] = lambda: SimpleNamespace(
        expenses=lambda month=None: {"month": month, "items": [], "total_clp": 0})
    return TestClient(app)


def test_a_month_that_is_not_a_date_is_a_422_and_a_date_still_reads() -> None:
    client = _client()
    for bad in ("abc", "2026-13-01", "2026-02-31"):
        assert client.get("/v2/workspace/finance/expenses", params={"month": bad}).status_code == 422
    ok = client.get("/v2/workspace/finance/expenses", params={"month": "2026-11-01"})
    assert (ok.status_code, ok.json()["month"]) == (200, "2026-11-01")

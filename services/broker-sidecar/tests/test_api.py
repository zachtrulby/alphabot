import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import app

H = {"x-sidecar-token": "test-token"}


@pytest.fixture()
def client():
    return TestClient(app)


@pytest.fixture()
def cid(client):
    cid = f"c{uuid.uuid4().hex[:10]}"
    r = client.put(f"/v1/connections/{cid}", json={"broker": "mock", "environment": "sandbox", "mockSettledCashUsd": 100}, headers=H)
    assert r.status_code == 200
    assert r.json()["state"] == "ready"
    return cid


def order(price: str, qty: str = "1", side: str = "buy", coid: str = None):
    return {
        "clientOrderId": coid or uuid.uuid4().hex[:24],
        "symbol": "F",
        "side": side,
        "sizing": {"kind": "quantity", "quantity": qty},
        "orderType": "limit",
        "limitPrice": price,
        "timeInForce": "day",
        "session": "core",
    }


def test_requires_token(client):
    assert client.get("/v1/connections/x/accounts").status_code == 401
    assert client.get("/v1/connections/x/accounts", headers={"x-sidecar-token": "nope"}).status_code == 401


def test_unregistered_connection(client):
    r = client.get("/v1/connections/missing/accounts", headers=H)
    assert r.status_code == 404
    assert r.json()["code"] == "CONNECTION_NOT_REGISTERED"


def test_accounts_and_cash(client, cid):
    accts = client.get(f"/v1/connections/{cid}/accounts", headers=H).json()
    assert accts[0]["accountType"] == "cash"
    cash = client.get(f"/v1/connections/{cid}/balances/cash", headers=H).json()
    assert cash == {"settledCashUsd": 100.0, "unsettledCashUsd": 0.0, "frozenCashUsd": 0.0}


def test_place_duplicate_cancel(client, cid):
    o = order("1.00")
    r = client.post(f"/v1/connections/{cid}/orders", json=o, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "submitted"
    dup = client.post(f"/v1/connections/{cid}/orders", json=o, headers=H)
    assert dup.status_code == 409
    assert dup.json()["code"] == "DUPLICATE_ORDER"
    opened = client.get(f"/v1/connections/{cid}/orders", headers=H).json()
    assert [x["clientOrderId"] for x in opened] == [o["clientOrderId"]]
    c = client.post(f"/v1/connections/{cid}/orders/{o['clientOrderId']}/cancel", headers=H).json()
    assert c["status"] == "cancelled"


def test_get_unknown_order_404(client, cid):
    r = client.get(f"/v1/connections/{cid}/orders/nope", headers=H)
    assert r.status_code == 404
    assert r.json()["code"] == "ORDER_NOT_FOUND"


def test_rejects_long_client_order_id(client, cid):
    r = client.post(f"/v1/connections/{cid}/orders", json=order("1.00", coid="x" * 33), headers=H)
    assert r.status_code == 422


def test_quote_and_bars(client, cid):
    q = client.get(f"/v1/connections/{cid}/quotes/F", headers=H).json()
    assert q["ask"] >= q["bid"] > 0
    assert q["receivedTs"] >= q["exchangeTs"]
    bars = client.get(f"/v1/connections/{cid}/bars/F?timeframe=1h&limit=5", headers=H).json()
    assert len(bars) == 5

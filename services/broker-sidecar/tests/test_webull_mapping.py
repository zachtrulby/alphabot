"""Pins the Webull response shapes the adapter relies on. Add sandbox captures here as fixtures."""

import pytest

from app.brokers.webull import mapping
from app.contract import BrokerOrderRequest
from app.errors import BrokerError


def req(**kw):
    base = {
        "clientOrderId": "abc123",
        "symbol": "f",
        "side": "buy",
        "sizing": {"kind": "quantity", "quantity": "3"},
        "orderType": "limit",
        "limitPrice": "11.25",
    }
    base.update(kw)
    return BrokerOrderRequest.model_validate(base)


def test_limit_order_request():
    o = mapping.to_webull_order(req())
    assert o == {
        "combo_type": "NORMAL",
        "client_order_id": "abc123",
        "symbol": "F",
        "instrument_type": "EQUITY",
        "market": "US",
        "order_type": "LIMIT",
        "side": "BUY",
        "time_in_force": "DAY",
        "support_trading_session": "CORE",
        "entrust_type": "QTY",
        "quantity": "3",
        "limit_price": "11.25",
    }


def test_amount_order_requires_market():
    with pytest.raises(BrokerError):
        mapping.to_webull_order(req(sizing={"kind": "amount", "amountUsd": "6"}))
    o = mapping.to_webull_order(req(sizing={"kind": "amount", "amountUsd": "6"}, orderType="market", limitPrice=None))
    assert o["entrust_type"] == "AMOUNT" and o["total_cash_amount"] == "6" and "limit_price" not in o


@pytest.mark.parametrize(
    "raw,expected",
    [("SUBMITTED", "submitted"), ("PARTIAL_FILLED", "partially_filled"), ("FILLED", "filled"),
     ("CANCELLED", "cancelled"), ("FAILED", "rejected"), ("SOMETHING_NEW", "unknown"), (None, "unknown")],
)
def test_status_map(raw, expected):
    assert mapping.map_status(raw) == expected


def test_order_detail_wrapped_in_orders():
    raw = {
        "client_combo_order_id": None,
        "orders": [
            {"client_order_id": "other", "status": "FILLED"},
            {
                "client_order_id": "abc123",
                "order_id": "9001",
                "symbol": "F",
                "side": "BUY",
                "status": "PARTIAL_FILLED",
                "total_quantity": "3.00000",
                "filled_quantity": "1.00000",
                "filled_price": "11.20",
                "limit_price": "11.25",
            },
        ],
    }
    item = mapping.find_order_item(raw, "abc123")
    o = mapping.order_from_webull(item)
    assert (o.status, o.quantity, o.filled_quantity, o.avg_fill_price, o.broker_order_id) == (
        "partially_filled", "3", "1", "11.20", "9001")


def test_order_event_field_spelling():
    o = mapping.order_from_webull(
        {"client_order_id": "x", "order_status": "FILLED", "qty": "10.00", "filled_qty": "10.00",
         "filled_price": "180.00", "side": "SELL", "symbol": "AAPL", "filled_time": "2025-11-21T06:27:43.312+0000"}
    )
    assert (o.status, o.side, o.filled_quantity, o.avg_fill_price) == ("filled", "sell", "10", "180.00")
    assert o.updated_at.startswith("2025-11-21T06:27:43")


def test_place_response_defaults_to_submitted():
    o = mapping.order_after_place({"client_order_id": "abc123", "order_id": "77"}, req())
    assert o.status == "submitted" and o.quantity == "3" and o.limit_price == "11.25" and o.broker_order_id == "77"


def test_cash_from_currency_assets():
    raw = {
        "total_asset": "150.00",
        "account_currency_assets": [
            {"currency": "HKD", "settled_cash": "999"},
            {"currency": "USD", "settled_cash": "80.50", "unsettled_cash": "19.50", "frozen_cash": "10"},
        ],
    }
    c = mapping.cash_from_balance(raw)
    assert (c.settled_cash_usd, c.unsettled_cash_usd, c.frozen_cash_usd) == (80.5, 19.5, 10.0)


def test_cash_top_level_and_missing():
    assert mapping.cash_from_balance({"settled_cash": "5"}).settled_cash_usd == 5.0
    with pytest.raises(BrokerError):
        mapping.cash_from_balance({"total_asset": "1"})


def test_positions_and_accounts():
    pos = mapping.positions_from_webull(
        {"holdings": [{"symbol": "F", "quantity": "2", "cost_price": "11.1", "last_price": "11.4"},
                      {"symbol": "X", "quantity": "0"}]}
    )
    assert [(p.symbol, p.quantity, p.avg_cost, p.last_price) for p in pos] == [("F", 2.0, 11.1, 11.4)]
    accts = mapping.accounts_from_webull([{"account_id": "A1", "account_type": "CASH"}, {"account_id": "A2", "account_class": "INDIVIDUAL_MARGIN"}])
    assert [(a.account_id, a.account_type) for a in accts] == [("A1", "cash"), ("A2", "margin")]


def test_quote_snapshot():
    q = mapping.quote_from_snapshot([{"symbol": "F", "price": "11.3", "bid": "11.29", "ask": "11.31", "quote_time": 1761400000}], "f", 1761400000500)
    assert (q.symbol, q.bid, q.ask, q.exchange_ts, q.source) == ("F", 11.29, 11.31, 1761400000000, "webull")


@pytest.mark.parametrize(
    "code,msg,status,expected,ambiguous",
    [("ORDER_DUPLICATE", "", 400, "DUPLICATE_ORDER", False),
     ("X", "client_order_id already exists", 400, "DUPLICATE_ORDER", False),
     ("INVALID_SIGNATURE", "", 401, "AUTH_FAILED", False),
     ("TOO_MANY_REQUESTS", "", 429, "RATE_LIMITED", False),
     ("INTERNAL", "", 503, "UNAVAILABLE", True),
     ("INSUFFICIENT_BUYING_POWER", "not enough cash", 400, "ORDER_REJECTED", False)],
)
def test_error_classification(code, msg, status, expected, ambiguous):
    e = mapping.classify_server_error(code, msg, status)
    assert (e.code, e.ambiguous) == (expected, ambiguous)

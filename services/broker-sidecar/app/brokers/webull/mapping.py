"""Webull <-> contract translation. The only place Webull field names appear.

Response shapes are parsed defensively (several known key spellings) because Webull's US v2/v3
reference pages do not publish full examples; tests/test_webull_mapping.py pins the shapes we rely on.
Verify against sandbox responses and add fixtures when they differ.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Iterable, List, Optional

from app.contract import (
    Bar,
    BrokerAccount,
    BrokerOrder,
    BrokerOrderRequest,
    BrokerPosition,
    CashBalances,
    Quote,
)
from app.errors import BrokerError

STATUS_MAP = {
    "SUBMITTED": "submitted",
    "PENDING": "submitted",
    "PENDING_SUBMIT": "submitted",
    "WORKING": "submitted",
    "PENDING_CANCEL": "submitted",
    "PARTIAL_FILLED": "partially_filled",
    "PARTIAL FILLED": "partially_filled",
    "PARTIALLY_FILLED": "partially_filled",
    "FILLED": "filled",
    "CANCELLED": "cancelled",
    "CANCELED": "cancelled",
    "EXPIRED": "cancelled",
    "FAILED": "rejected",
    "REJECTED": "rejected",
}

TIMESPAN = {"1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "M60", "24h": "D"}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def first(d: Any, *keys: str) -> Any:
    if not isinstance(d, dict):
        return None
    for k in keys:
        v = d.get(k)
        if v not in (None, ""):
            return v
    return None


def num(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def as_list(raw: Any, *keys: str) -> List[dict]:
    if isinstance(raw, list):
        return [x for x in raw if isinstance(x, dict)]
    if isinstance(raw, dict):
        for k in keys:
            v = raw.get(k)
            if isinstance(v, list):
                return [x for x in v if isinstance(x, dict)]
    return []


def fmt_qty(v: Any) -> str:
    n = num(v)
    s = f"{n:.5f}".rstrip("0").rstrip(".")
    return s or "0"


# ---------- requests ----------


def to_webull_order(req: BrokerOrderRequest) -> dict:
    order = {
        "combo_type": "NORMAL",
        "client_order_id": req.client_order_id,
        "symbol": req.symbol.upper(),
        "instrument_type": "EQUITY",
        "market": "US",
        "order_type": "LIMIT" if req.order_type == "limit" else "MARKET",
        "side": "BUY" if req.side == "buy" else "SELL",
        "time_in_force": "DAY",
        "support_trading_session": "CORE",
    }
    if req.sizing.kind == "quantity":
        order["entrust_type"] = "QTY"
        order["quantity"] = req.sizing.quantity
    else:
        if req.order_type != "market":
            raise BrokerError("INVALID_REQUEST", "Amount sizing requires a market order")
        order["entrust_type"] = "AMOUNT"
        order["total_cash_amount"] = req.sizing.amount_usd
    if req.order_type == "limit":
        if not req.limit_price:
            raise BrokerError("INVALID_REQUEST", "limit orders need limitPrice")
        order["limit_price"] = req.limit_price
    return order


# ---------- responses ----------


def map_status(raw: Any) -> str:
    if raw is None:
        return "unknown"
    return STATUS_MAP.get(str(raw).upper(), "unknown")


def find_order_item(raw: Any, client_order_id: str) -> Optional[dict]:
    """Order detail may be the order itself or wrap it (combo responses list legs under `orders`)."""
    if isinstance(raw, dict):
        own_id = first(raw, "client_order_id")
        has_status = first(raw, "status", "order_status") is not None
        if own_id == client_order_id and has_status:
            return raw
    for item in as_list(raw, "orders", "items", "data"):
        if first(item, "client_order_id") == client_order_id:
            return item
        if as_list(item, "orders"):
            nested = find_order_item(item, client_order_id)
            if nested:
                return nested
    # A bare order object without its own id echoes the one we asked for.
    if isinstance(raw, dict) and first(raw, "client_order_id") is None and first(raw, "status", "order_status"):
        return raw
    return None


def order_from_webull(item: dict, fallback: Optional[BrokerOrderRequest] = None) -> BrokerOrder:
    side_raw = str(first(item, "side") or (fallback.side if fallback else "buy")).lower()
    side = "sell" if side_raw.startswith("sell") else "buy"
    qty = first(item, "total_quantity", "quantity", "qty")
    if qty is None and fallback and fallback.sizing.kind == "quantity":
        qty = fallback.sizing.quantity
    filled = first(item, "filled_quantity", "filled_qty") or "0"
    avg = first(item, "filled_price", "avg_filled_price", "average_price")
    status = map_status(first(item, "status", "order_status"))
    if status == "submitted" and num(filled) > 0:
        status = "partially_filled"
    return BrokerOrder(
        client_order_id=str(first(item, "client_order_id") or (fallback.client_order_id if fallback else "")),
        broker_order_id=_str_or_none(first(item, "order_id")),
        symbol=str(first(item, "symbol") or (fallback.symbol if fallback else "")),
        side=side,
        status=status,
        quantity=fmt_qty(qty),
        limit_price=_str_or_none(first(item, "limit_price") or (fallback.limit_price if fallback else None)),
        filled_quantity=fmt_qty(filled),
        avg_fill_price=_str_or_none(avg) if num(filled) > 0 else None,
        fees_usd=_str_or_none(first(item, "commission", "fees", "fee")),
        reject_reason=_str_or_none(first(item, "reject_reason", "failed_reason", "message")) if status == "rejected" else None,
        updated_at=_iso(first(item, "update_time", "filled_time", "place_time")) or now_iso(),
    )


def order_after_place(raw: Any, req: BrokerOrderRequest) -> BrokerOrder:
    item = find_order_item(raw, req.client_order_id) or (raw if isinstance(raw, dict) else {})
    o = order_from_webull({**item, "client_order_id": req.client_order_id}, fallback=req)
    if o.status == "unknown":
        o = o.model_copy(update={"status": "submitted"})
    return o


def cash_from_balance(raw: Any) -> CashBalances:
    sources: List[dict] = []
    for asset in as_list(raw, "account_currency_assets", "currency_assets", "assets"):
        if str(first(asset, "currency") or "USD").upper() == "USD":
            sources.append(asset)
    if isinstance(raw, dict):
        sources.append(raw)

    def pick(*keys: str) -> Optional[float]:
        for s in sources:
            v = first(s, *keys)
            if v is not None:
                return num(v)
        return None

    settled = pick("settled_cash", "settled_cash_balance")
    if settled is None:
        raise BrokerError("UNAVAILABLE", "Balance response has no settled cash field")
    return CashBalances(
        settled_cash_usd=max(0.0, settled),
        unsettled_cash_usd=max(0.0, pick("unsettled_cash", "unsettled_cash_balance") or 0.0),
        frozen_cash_usd=max(0.0, pick("frozen_cash", "frozen_cash_balance", "frozen_buying_power") or 0.0),
    )


def positions_from_webull(raw: Any) -> List[BrokerPosition]:
    out: List[BrokerPosition] = []
    for p in as_list(raw, "holdings", "positions", "items", "data"):
        qty = num(first(p, "quantity", "qty", "position"))
        if qty <= 0:
            continue
        last = first(p, "last_price", "market_price", "price")
        out.append(
            BrokerPosition(
                symbol=str(first(p, "symbol", "ticker")),
                quantity=qty,
                avg_cost=num(first(p, "cost_price", "avg_cost", "average_cost", "unit_cost")),
                last_price=num(last) if last is not None else None,
            )
        )
    return out


def accounts_from_webull(raw: Any) -> List[BrokerAccount]:
    out: List[BrokerAccount] = []
    for a in as_list(raw, "accounts", "data", "items"):
        account_id = first(a, "account_id")
        if not account_id:
            continue
        account_type = str(first(a, "account_type", "account_class") or "unknown").lower()
        if "cash" in account_type:
            account_type = "cash"
        elif "margin" in account_type:
            account_type = "margin"
        out.append(
            BrokerAccount(
                account_id=str(account_id),
                account_type=account_type,
                currency=str(first(a, "currency") or "USD"),
                label=_str_or_none(first(a, "account_label", "account_number", "user_id")),
            )
        )
    return out


def quote_from_snapshot(raw: Any, symbol: str, received_ms: int) -> Quote:
    items = as_list(raw, "snapshots", "data", "items") or ([raw] if isinstance(raw, dict) else [])
    item = next((i for i in items if str(first(i, "symbol") or "").upper() == symbol.upper()), items[0] if items else None)
    if not item:
        raise BrokerError("UNAVAILABLE", f"No snapshot for {symbol}")
    last = num(first(item, "price", "last_price", "close"))
    bid = num(first(item, "bid", "bid_price"), last)
    ask = num(first(item, "ask", "ask_price"), last)
    ts = _epoch_ms(first(item, "quote_time", "trade_time", "timestamp", "last_trade_time")) or received_ms
    return Quote(
        symbol=symbol.upper(),
        bid=bid,
        ask=ask,
        last=last,
        bid_size=_num_or_none(first(item, "bid_size")),
        ask_size=_num_or_none(first(item, "ask_size")),
        exchange_ts=ts,
        received_ts=received_ms,
        source="webull",
    )


def bars_from_webull(raw: Any) -> List[Bar]:
    bars: List[Bar] = []
    for b in as_list(raw, "bars", "result", "data", "items"):
        ts = _epoch_ms(first(b, "time", "timestamp", "ts"))
        if ts is None:
            continue
        bars.append(
            Bar(
                ts=ts,
                open=num(first(b, "open")),
                high=num(first(b, "high")),
                low=num(first(b, "low")),
                close=num(first(b, "close")),
                volume=num(first(b, "volume")),
            )
        )
    bars.sort(key=lambda b: b.ts)
    return bars


def classify_server_error(code: Any, msg: Any, http_status: Optional[int]) -> BrokerError:
    text = f"{code or ''} {msg or ''}".upper()
    message = str(msg or code or "Webull error")
    if "DUPLICATE" in text or "ALREADY EXIST" in text or "REPEAT" in text:
        return BrokerError("DUPLICATE_ORDER", message)
    if http_status == 401 or "SIGNATURE" in text or "APP_KEY" in text or "UNAUTHORIZED" in text:
        return BrokerError("AUTH_FAILED", message)
    if "TOKEN" in text:
        return BrokerError("TOKEN_PENDING", message)
    if http_status == 429 or "TOO_MANY" in text or "RATE" in text or "FREQUEN" in text:
        return BrokerError("RATE_LIMITED", message)
    if "NOT_FOUND" in text or "NOT EXIST" in text or http_status == 404:
        return BrokerError("ORDER_NOT_FOUND", message)
    if http_status is not None and http_status >= 500:
        return BrokerError("UNAVAILABLE", message, ambiguous=True)
    return BrokerError("ORDER_REJECTED", message)


# ---------- helpers ----------


def _str_or_none(v: Any) -> Optional[str]:
    return None if v in (None, "") else str(v)


def _num_or_none(v: Any) -> Optional[float]:
    return None if v in (None, "") else num(v)


def _epoch_ms(v: Any) -> Optional[int]:
    if v in (None, ""):
        return None
    if isinstance(v, (int, float)) or (isinstance(v, str) and v.isdigit()):
        n = int(float(v))
        return n if n > 10**12 else n * 1000
    try:
        s = str(v).replace("Z", "+00:00")
        if len(s) >= 5 and s[-5] in "+-" and s[-3] != ":":
            s = s[:-2] + ":" + s[-2:]
        return int(datetime.fromisoformat(s).timestamp() * 1000)
    except ValueError:
        return None


def _iso(v: Any) -> Optional[str]:
    ms = _epoch_ms(v)
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat() if ms else None


def unique(items: Iterable[BrokerOrder]) -> List[BrokerOrder]:
    seen = {}
    for o in items:
        seen[o.client_order_id] = o
    return list(seen.values())

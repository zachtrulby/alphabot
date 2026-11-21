"""In-memory cash-account broker with the same semantics as packages/venues/src/mock-broker.ts.

Used for local development without Webull keys and to run the shared contract tests over HTTP.
"""

from __future__ import annotations

import math
import threading
import time
import zlib
from datetime import datetime, timezone
from typing import Dict, List, Optional

from app.brokers.base import Broker
from app.contract import (
    TERMINAL_STATUSES,
    Bar,
    BrokerAccount,
    BrokerOrder,
    BrokerOrderRequest,
    BrokerPosition,
    CashBalances,
    Quote,
    SessionStatus,
)
from app.errors import BrokerError

HALF_SPREAD = 0.0005
TF_SECONDS = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "24h": 86400}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def mock_price(symbol: str, ts: float) -> float:
    h = zlib.crc32(symbol.encode())
    base = 10 + h % 60
    t = ts / 3600
    phase = (h % 1000) / 100
    return base * (1 + 0.02 * math.sin(t / 3 + phase) + 0.005 * math.sin(t * 2.7 + phase * 2))


class MockBroker(Broker):
    def __init__(self, settled_cash_usd: float = 100.0, price_of=None):
        self._lock = threading.RLock()
        self._settled = settled_cash_usd
        self._unsettled = 0.0
        self._orders: Dict[str, dict] = {}
        self._positions: Dict[str, dict] = {}
        self._seq = 0
        self._price_of = price_of or (lambda s: mock_price(s, time.time()))

    def session_status(self) -> SessionStatus:
        return SessionStatus(state="ready")

    def list_accounts(self) -> List[BrokerAccount]:
        return [BrokerAccount(account_id="MOCK-CASH-1", account_type="cash", currency="USD", label="Mock cash account")]

    def get_cash_balances(self) -> CashBalances:
        with self._lock:
            return CashBalances(
                settled_cash_usd=round(self._settled, 6),
                unsettled_cash_usd=round(self._unsettled, 6),
                frozen_cash_usd=round(self._frozen(), 6),
            )

    def get_positions(self) -> List[BrokerPosition]:
        with self._lock:
            return [
                BrokerPosition(symbol=s, quantity=p["qty"], avg_cost=p["avg"], last_price=self._price_of(s))
                for s, p in self._positions.items()
                if p["qty"] > 0
            ]

    def place_order(self, req: BrokerOrderRequest) -> BrokerOrder:
        with self._lock:
            if req.client_order_id in self._orders:
                raise BrokerError("DUPLICATE_ORDER", f"clientOrderId {req.client_order_id} already used")
            if req.order_type == "limit" and not req.limit_price:
                raise BrokerError("INVALID_REQUEST", "limit orders need limitPrice")
            mid = self._price_of(req.symbol)
            qty = float(req.sizing.quantity) if req.sizing.kind == "quantity" else float(req.sizing.amount_usd) / mid
            self._seq += 1
            o = {
                "client_order_id": req.client_order_id,
                "broker_order_id": f"MB{self._seq}",
                "symbol": req.symbol,
                "side": req.side,
                "status": "submitted",
                "quantity": qty,
                "limit_price": float(req.limit_price) if req.limit_price else None,
                "filled": 0.0,
                "avg": None,
                "reject_reason": None,
                "updated_at": _now_iso(),
            }
            ref = o["limit_price"] if o["limit_price"] is not None else mid * (1 + HALF_SPREAD)
            if qty <= 0:
                o["status"], o["reject_reason"] = "rejected", "Quantity must be positive"
            elif req.side == "buy" and qty * ref > self._settled - self._frozen() + 1e-9:
                o["status"], o["reject_reason"] = "rejected", "Insufficient settled cash"
            elif req.side == "sell" and qty > self._sellable(req.symbol) + 1e-9:
                o["status"], o["reject_reason"] = "rejected", "Insufficient position"
            self._orders[req.client_order_id] = o
            if o["status"] == "submitted":
                self._try_fill(o)
            return self._to_model(o)

    def get_order(self, client_order_id: str) -> Optional[BrokerOrder]:
        with self._lock:
            o = self._orders.get(client_order_id)
            if o and o["status"] not in TERMINAL_STATUSES:
                self._try_fill(o)
            return self._to_model(o) if o else None

    def cancel_order(self, client_order_id: str) -> BrokerOrder:
        with self._lock:
            o = self._orders.get(client_order_id)
            if not o:
                raise BrokerError("ORDER_NOT_FOUND", f"No order {client_order_id}")
            if o["status"] not in TERMINAL_STATUSES:
                o["status"] = "cancelled"
                o["updated_at"] = _now_iso()
            return self._to_model(o)

    def list_open_orders(self) -> List[BrokerOrder]:
        with self._lock:
            return [self._to_model(o) for o in self._orders.values() if o["status"] not in TERMINAL_STATUSES]

    def get_quote(self, symbol: str) -> Quote:
        now = time.time()
        mid = self._price_of(symbol)
        return Quote(
            symbol=symbol,
            bid=round(mid * (1 - HALF_SPREAD), 2),
            ask=round(mid * (1 + HALF_SPREAD), 2),
            last=round(mid, 2),
            exchange_ts=int(now * 1000) - 50,
            received_ts=int(now * 1000),
            source="sidecar-mock",
        )

    def get_bars(self, symbol: str, timeframe: str, limit: int) -> List[Bar]:
        step = TF_SECONDS.get(timeframe)
        if not step:
            raise BrokerError("INVALID_REQUEST", f"Unsupported timeframe {timeframe}")
        end = int(time.time() // step) * step
        bars = []
        for i in range(limit - 1, -1, -1):
            ts = end - i * step
            o, c, m = mock_price(symbol, ts), mock_price(symbol, ts + step), mock_price(symbol, ts + step / 2)
            bars.append(Bar(ts=ts * 1000, open=o, high=max(o, c, m), low=min(o, c, m), close=c, volume=1000))
        return bars

    # --- helpers ---

    def _frozen(self) -> float:
        f = 0.0
        for o in self._orders.values():
            if o["side"] == "buy" and o["status"] not in TERMINAL_STATUSES:
                px = o["limit_price"] if o["limit_price"] is not None else self._price_of(o["symbol"])
                f += (o["quantity"] - o["filled"]) * px
        return f

    def _sellable(self, symbol: str) -> float:
        pending = sum(
            o["quantity"] - o["filled"]
            for o in self._orders.values()
            if o["symbol"] == symbol and o["side"] == "sell" and o["status"] not in TERMINAL_STATUSES
        )
        return self._positions.get(symbol, {"qty": 0.0})["qty"] - pending

    def _try_fill(self, o: dict) -> None:
        mid = self._price_of(o["symbol"])
        ask, bid = mid * (1 + HALF_SPREAD), mid * (1 - HALF_SPREAD)
        limit = o["limit_price"]
        px = None
        if o["side"] == "buy" and (limit is None or limit >= ask):
            px = ask
        if o["side"] == "sell" and (limit is None or limit <= bid):
            px = bid
        if px is None:
            return
        qty = o["quantity"] - o["filled"]
        lot = self._positions.setdefault(o["symbol"], {"qty": 0.0, "avg": 0.0})
        if o["side"] == "buy":
            self._settled -= qty * px
            nq = lot["qty"] + qty
            lot["avg"] = (lot["avg"] * lot["qty"] + px * qty) / nq
            lot["qty"] = nq
        else:
            self._unsettled += qty * px
            lot["qty"] -= qty
        o["avg"] = px
        o["filled"] = o["quantity"]
        o["status"] = "filled"
        o["updated_at"] = _now_iso()

    @staticmethod
    def _to_model(o: dict) -> BrokerOrder:
        return BrokerOrder(
            client_order_id=o["client_order_id"],
            broker_order_id=o["broker_order_id"],
            symbol=o["symbol"],
            side=o["side"],
            status=o["status"],
            quantity=_fmt(o["quantity"]),
            limit_price=_fmt(o["limit_price"]) if o["limit_price"] is not None else None,
            filled_quantity=_fmt(o["filled"]),
            avg_fill_price=_fmt(o["avg"]) if o["avg"] is not None else None,
            fees_usd="0" if o["status"] == "filled" else None,
            reject_reason=o["reject_reason"],
            updated_at=o["updated_at"],
        )


def _fmt(n: float) -> str:
    s = f"{n:.6f}".rstrip("0").rstrip(".")
    return s or "0"

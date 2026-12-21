"""Webull adapter built on webull-openapi-python-sdk.

Session lifecycle: creating TradeClient runs the SDK's 2FA token check, which can block up to
300 s while the user approves the request in the Webull app. We do that on a background thread
and report `token_pending` meanwhile. The SDK keeps its token in <token_dir>/token.txt; we seed
that file from the encrypted copy in Postgres and hand the refreshed token back via SessionStatus.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from pathlib import Path
from typing import Any, Callable, List, Optional

from app.brokers.base import Broker
from app.brokers.webull import mapping
from app.brokers.webull.sdk_logging import configure_webull_sdk_logging
from app.contract import (
    Bar,
    BrokerAccount,
    BrokerOrder,
    BrokerOrderRequest,
    BrokerPosition,
    CashBalances,
    ConnectionRegistration,
    Quote,
    SessionStatus,
    SessionToken,
)
from app.errors import BrokerError
from app.rate_limit import rate_limiter

log = logging.getLogger("sidecar.webull")

ENDPOINTS = {"sandbox": "api.sandbox.webull.com", "live": "api.webull.com"}
REGION = "us"
PENDING_AFTER_S = 3.0


class WebullBroker(Broker):
    def __init__(self, connection_id: str, reg: ConnectionRegistration):
        if not reg.credentials:
            raise BrokerError("INVALID_REQUEST", "Webull connections need appKey and appSecret")
        self._connection_id = connection_id
        self._reg = reg
        self._app_key = reg.credentials.app_key
        self._account_id = reg.account_id
        self._token_dir = Path(os.getenv("SIDECAR_TOKEN_DIR", "/tmp/alphabot-tokens")) / connection_id
        self._lock = threading.Lock()
        self._state = "initializing"
        self._detail: Optional[str] = None
        self._started = time.monotonic()
        self._trade = None
        self._data = None
        self._api_client = None
        self._seed_token(reg.session_token)
        threading.Thread(target=self._init_clients, name=f"webull-init-{connection_id}", daemon=True).start()

    # ---------- session ----------

    def _seed_token(self, tok: Optional[SessionToken]) -> None:
        self._token_dir.mkdir(parents=True, exist_ok=True)
        if tok:
            (self._token_dir / "token.txt").write_text(f"{tok.token}\n{tok.expires}\n{tok.status}\n", encoding="utf-8")

    def _read_token(self) -> Optional[SessionToken]:
        path = self._token_dir / "token.txt"
        if not path.exists():
            return None
        lines = path.read_text(encoding="utf-8").splitlines()
        if len(lines) < 3 or not lines[0]:
            return None
        return SessionToken(token=lines[0], expires=int(lines[1]) if lines[1].isdigit() else 0, status=lines[2])

    def _init_clients(self) -> None:
        try:
            from webull.core.client import ApiClient
            from webull.data.data_client import DataClient
            from webull.trade.trade_client import TradeClient

            api_client = ApiClient(self._reg.credentials.app_key, self._reg.credentials.app_secret, REGION)
            api_client.add_endpoint(REGION, ENDPOINTS[self._reg.environment])
            api_client.set_token_dir(str(self._token_dir))
            # SDK defaults write webull_*.log into CWD (/app), which is root-owned in the image.
            configure_webull_sdk_logging(api_client)
            trade = TradeClient(api_client)
            data = DataClient(api_client)
            with self._lock:
                self._api_client, self._trade, self._data = api_client, trade, data
                self._state, self._detail = "ready", None
        except Exception as e:  # SDK raises ClientException/ServerException or IO errors
            code = getattr(e, "error_code", None) or type(e).__name__
            msg = getattr(e, "error_msg", None) or str(e)
            with self._lock:
                self._state = "error"
                self._detail = (
                    "The 2FA request was not approved in the Webull app in time. Retry and approve it."
                    if "TOKEN" in str(code).upper()
                    else f"{code}: {msg}"
                )
            log.warning("webull init failed for %s: %s", self._connection_id, self._detail)

    def session_status(self) -> SessionStatus:
        with self._lock:
            state, detail = self._state, self._detail
        if state == "initializing" and time.monotonic() - self._started > PENDING_AFTER_S:
            state = "token_pending"
            detail = "Approve the API access request in your Webull app (up to 5 minutes)."
        return SessionStatus(state=state, detail=detail, session_token=self._read_token() if state == "ready" else None)

    def _clients(self):
        with self._lock:
            if self._state == "ready":
                return self._trade, self._data
            state, detail = self._state, self._detail
        if state == "error":
            raise BrokerError("AUTH_FAILED", detail or "Webull session failed")
        raise BrokerError("TOKEN_PENDING", "Webull session is still initializing")

    def _require_account(self) -> str:
        if not self._account_id:
            raise BrokerError("INVALID_REQUEST", "No accountId selected for this connection")
        return self._account_id

    def _call(self, fn: Callable[[], Any], *, ambiguous_on_io: bool = False) -> Any:
        rate_limiter.acquire(self._app_key)
        try:
            res = fn()
        except BrokerError:
            raise
        except Exception as e:
            name = type(e).__name__
            code = getattr(e, "error_code", None)
            msg = getattr(e, "error_msg", None) or str(e)
            if name == "ServerException":
                raise mapping.classify_server_error(code, msg, getattr(e, "http_status", None))
            raise BrokerError("UNAVAILABLE", f"{code or name}: {msg}", ambiguous=ambiguous_on_io)
        status = getattr(res, "status_code", 200)
        if status >= 300:
            body = _safe_json(res)
            raise mapping.classify_server_error(
                mapping.first(body, "error_code", "code"), mapping.first(body, "message", "msg") or getattr(res, "text", ""), status
            )
        return _safe_json(res)

    # ---------- BrokerPort ----------

    def list_accounts(self) -> List[BrokerAccount]:
        trade, _ = self._clients()
        return mapping.accounts_from_webull(self._call(lambda: trade.account_v2.get_account_list()))

    def get_cash_balances(self) -> CashBalances:
        trade, _ = self._clients()
        acct = self._require_account()
        return mapping.cash_from_balance(self._call(lambda: trade.account_v2.get_account_balance(acct)))

    def get_positions(self) -> List[BrokerPosition]:
        trade, _ = self._clients()
        acct = self._require_account()
        return mapping.positions_from_webull(self._call(lambda: trade.account_v2.get_account_position(acct)))

    def place_order(self, req: BrokerOrderRequest) -> BrokerOrder:
        trade, _ = self._clients()
        acct = self._require_account()
        order = mapping.to_webull_order(req)
        raw = self._call(lambda: trade.order_v3.place_order(acct, [order]), ambiguous_on_io=True)
        return mapping.order_after_place(raw, req)

    def get_order(self, client_order_id: str) -> Optional[BrokerOrder]:
        trade, _ = self._clients()
        acct = self._require_account()
        try:
            raw = self._call(lambda: trade.order_v3.get_order_detail(acct, client_order_id))
        except BrokerError as e:
            if e.code in ("ORDER_NOT_FOUND", "ORDER_REJECTED"):
                return None
            raise
        item = mapping.find_order_item(raw, client_order_id)
        return mapping.order_from_webull(item) if item else None

    def cancel_order(self, client_order_id: str) -> BrokerOrder:
        trade, _ = self._clients()
        acct = self._require_account()
        try:
            self._call(lambda: trade.order_v3.cancel_order(acct, client_order_id))
        except BrokerError as e:
            # Cancelling an order that already reached a terminal state is not an error for callers.
            if e.code != "ORDER_REJECTED":
                raise
        current = self.get_order(client_order_id)
        if not current:
            raise BrokerError("ORDER_NOT_FOUND", f"No order {client_order_id}")
        return current

    def list_open_orders(self) -> List[BrokerOrder]:
        trade, _ = self._clients()
        acct = self._require_account()
        orders: List[BrokerOrder] = []
        key: Optional[str] = None
        for _ in range(20):
            raw = self._call(lambda: trade.order_v3.list_order_open(acct, pagination_key=key))
            for item in mapping.as_list(raw, "orders", "items", "data"):
                legs = mapping.as_list(item, "orders") or [item]
                orders.extend(mapping.order_from_webull(leg) for leg in legs if mapping.first(leg, "client_order_id"))
            key = mapping.first(raw, "pagination_key", "next_pagination_key")
            if not key:
                break
        return [o for o in mapping.unique(orders) if o.status in ("submitted", "partially_filled", "unknown")]

    def get_quote(self, symbol: str) -> Quote:
        _, data = self._clients()
        raw = self._call(lambda: data.market_data.get_snapshot([symbol.upper()], "US_STOCK"))
        return mapping.quote_from_snapshot(raw, symbol, int(time.time() * 1000))

    def get_bars(self, symbol: str, timeframe: str, limit: int) -> List[Bar]:
        _, data = self._clients()
        span = mapping.TIMESPAN.get(timeframe)
        if not span:
            raise BrokerError("INVALID_REQUEST", f"Unsupported timeframe {timeframe}")
        raw = self._call(lambda: data.market_data.get_history_bar(symbol.upper(), "US_STOCK", span, count=str(limit)))
        return mapping.bars_from_webull(raw)


def _safe_json(res: Any) -> Any:
    try:
        return res.json()
    except Exception:
        return {}

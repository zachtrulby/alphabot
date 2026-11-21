"""Broker-neutral HTTP API. Routes mirror BrokerPort/MarketDataPort; no broker field names cross it."""

from __future__ import annotations

import hmac
import logging
import os
from typing import List, Optional

from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse

from app.contract import (
    Bar,
    BrokerAccount,
    BrokerOrder,
    BrokerOrderRequest,
    BrokerPosition,
    CashBalances,
    ConnectionRegistration,
    ErrorBody,
    Quote,
    SessionStatus,
)
from app.errors import BrokerError
from app.registry import registry

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))

app = FastAPI(title="Alphabot broker sidecar", version="1.0.0")


def require_token(x_sidecar_token: Optional[str] = Header(default=None)) -> None:
    expected = os.getenv("SIDECAR_TOKEN", "")
    if not expected:
        raise BrokerError("AUTH_FAILED", "SIDECAR_TOKEN is not configured on the sidecar")
    if not x_sidecar_token or not hmac.compare_digest(x_sidecar_token, expected):
        raise BrokerError("AUTH_FAILED", "Invalid sidecar token")


@app.exception_handler(BrokerError)
async def broker_error_handler(_: Request, e: BrokerError):
    body = ErrorBody(code=e.code, message=e.message, ambiguous=e.ambiguous)
    return JSONResponse(status_code=e.http_status, content=body.model_dump(by_alias=True))


def dump(model):
    if isinstance(model, list):
        return [m.model_dump(by_alias=True, exclude_none=True) for m in model]
    return model.model_dump(by_alias=True, exclude_none=True)


@app.get("/health")
def health():
    return {"ok": True}


auth = [Depends(require_token)]


@app.put("/v1/connections/{cid}", dependencies=auth)
def register(cid: str, reg: ConnectionRegistration):
    return dump(registry.register(cid, reg).session_status())


@app.get("/v1/connections/{cid}/session", dependencies=auth, response_model=SessionStatus)
def session(cid: str):
    return dump(registry.get(cid).session_status())


@app.delete("/v1/connections/{cid}", dependencies=auth)
def unregister(cid: str):
    registry.remove(cid)
    return {"ok": True}


@app.get("/v1/connections/{cid}/accounts", dependencies=auth, response_model=List[BrokerAccount])
def accounts(cid: str):
    return dump(registry.get(cid).list_accounts())


@app.get("/v1/connections/{cid}/balances/cash", dependencies=auth, response_model=CashBalances)
def cash(cid: str):
    return dump(registry.get(cid).get_cash_balances())


@app.get("/v1/connections/{cid}/positions", dependencies=auth, response_model=List[BrokerPosition])
def positions(cid: str):
    return dump(registry.get(cid).get_positions())


@app.post("/v1/connections/{cid}/orders", dependencies=auth, response_model=BrokerOrder)
def place(cid: str, req: BrokerOrderRequest):
    return dump(registry.get(cid).place_order(req))


@app.get("/v1/connections/{cid}/orders", dependencies=auth, response_model=List[BrokerOrder])
def open_orders(cid: str):
    return dump(registry.get(cid).list_open_orders())


@app.get("/v1/connections/{cid}/orders/{client_order_id}", dependencies=auth, response_model=BrokerOrder)
def get_order(cid: str, client_order_id: str):
    o = registry.get(cid).get_order(client_order_id)
    if not o:
        raise BrokerError("ORDER_NOT_FOUND", f"No order {client_order_id}")
    return dump(o)


@app.post("/v1/connections/{cid}/orders/{client_order_id}/cancel", dependencies=auth, response_model=BrokerOrder)
def cancel(cid: str, client_order_id: str):
    return dump(registry.get(cid).cancel_order(client_order_id))


@app.get("/v1/connections/{cid}/quotes/{symbol}", dependencies=auth, response_model=Quote)
def quote(cid: str, symbol: str):
    return dump(registry.get(cid).get_quote(symbol))


@app.get("/v1/connections/{cid}/bars/{symbol}", dependencies=auth, response_model=List[Bar])
def bars(cid: str, symbol: str, timeframe: str = "1h", limit: int = 200):
    return dump(registry.get(cid).get_bars(symbol, timeframe, max(1, min(limit, 1000))))

"""Broker-neutral contract. Mirrors packages/venues/src/broker-port.ts (camelCase on the wire).

contract.schema.json is generated from these models (python -m app.export_schema) and checked by
tests on both sides, so the Python and TypeScript shapes cannot drift silently.
"""

from __future__ import annotations

from typing import List, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class QuantitySizing(Model):
    kind: Literal["quantity"]
    quantity: str


class AmountSizing(Model):
    kind: Literal["amount"]
    amount_usd: str


class BrokerOrderRequest(Model):
    client_order_id: str = Field(min_length=1, max_length=32)
    symbol: str
    side: Literal["buy", "sell"]
    sizing: Union[QuantitySizing, AmountSizing] = Field(discriminator="kind")
    order_type: Literal["market", "limit"]
    limit_price: Optional[str] = None
    time_in_force: Literal["day"] = "day"
    session: Literal["core"] = "core"


BrokerOrderStatus = Literal["submitted", "partially_filled", "filled", "cancelled", "rejected", "unknown"]
TERMINAL_STATUSES = ("filled", "cancelled", "rejected")


class BrokerOrder(Model):
    client_order_id: str
    broker_order_id: Optional[str] = None
    symbol: str
    side: Literal["buy", "sell"]
    status: BrokerOrderStatus
    quantity: str
    limit_price: Optional[str] = None
    filled_quantity: str
    avg_fill_price: Optional[str] = None
    fees_usd: Optional[str] = None
    reject_reason: Optional[str] = None
    updated_at: str


class CashBalances(Model):
    settled_cash_usd: float
    unsettled_cash_usd: float
    frozen_cash_usd: float


class BrokerPosition(Model):
    symbol: str
    quantity: float
    avg_cost: float
    last_price: Optional[float] = None


class BrokerAccount(Model):
    account_id: str
    account_type: str
    currency: str
    label: Optional[str] = None


class Quote(Model):
    symbol: str
    bid: float
    ask: float
    last: float
    bid_size: Optional[float] = None
    ask_size: Optional[float] = None
    exchange_ts: int
    received_ts: int
    source: str


class Bar(Model):
    ts: int
    open: float
    high: float
    low: float
    close: float
    volume: float


# ---- Sidecar-only session management (not part of BrokerPort) ----


class SessionToken(Model):
    token: str
    expires: int
    status: str


class Credentials(Model):
    app_key: str
    app_secret: str


class ConnectionRegistration(Model):
    broker: Literal["webull", "mock"]
    environment: Literal["sandbox", "live"]
    credentials: Optional[Credentials] = None
    account_id: Optional[str] = None
    session_token: Optional[SessionToken] = None
    mock_settled_cash_usd: Optional[float] = None


SessionState = Literal["initializing", "token_pending", "ready", "error"]


class SessionStatus(Model):
    state: SessionState
    detail: Optional[str] = None
    session_token: Optional[SessionToken] = None


ErrorCode = Literal[
    "DUPLICATE_ORDER",
    "ORDER_NOT_FOUND",
    "ORDER_REJECTED",
    "AUTH_FAILED",
    "TOKEN_PENDING",
    "RATE_LIMITED",
    "UNAVAILABLE",
    "INVALID_REQUEST",
    "CONNECTION_NOT_REGISTERED",
]


class ErrorBody(Model):
    code: ErrorCode
    message: str
    ambiguous: bool = False


CONTRACT_MODELS = {
    "BrokerOrderRequest": BrokerOrderRequest,
    "BrokerOrder": BrokerOrder,
    "CashBalances": CashBalances,
    "BrokerPosition": BrokerPosition,
    "BrokerAccount": BrokerAccount,
    "Quote": Quote,
    "Bar": Bar,
}

from __future__ import annotations

import abc
from typing import List, Optional

from app.contract import (
    Bar,
    BrokerAccount,
    BrokerOrder,
    BrokerOrderRequest,
    BrokerPosition,
    CashBalances,
    Quote,
    SessionStatus,
)


class Broker(abc.ABC):
    """One registered connection. Implementations must be thread-safe (routes run in a threadpool)."""

    @abc.abstractmethod
    def session_status(self) -> SessionStatus: ...

    @abc.abstractmethod
    def list_accounts(self) -> List[BrokerAccount]: ...

    @abc.abstractmethod
    def get_cash_balances(self) -> CashBalances: ...

    @abc.abstractmethod
    def get_positions(self) -> List[BrokerPosition]: ...

    @abc.abstractmethod
    def place_order(self, req: BrokerOrderRequest) -> BrokerOrder: ...

    @abc.abstractmethod
    def get_order(self, client_order_id: str) -> Optional[BrokerOrder]: ...

    @abc.abstractmethod
    def cancel_order(self, client_order_id: str) -> BrokerOrder: ...

    @abc.abstractmethod
    def list_open_orders(self) -> List[BrokerOrder]: ...

    @abc.abstractmethod
    def get_quote(self, symbol: str) -> Quote: ...

    @abc.abstractmethod
    def get_bars(self, symbol: str, timeframe: str, limit: int) -> List[Bar]: ...

    def close(self) -> None:
        """Release clients/threads when the connection is unregistered."""

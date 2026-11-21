"""Connection registry: one Broker per Alphabot VenueConnection id, held in memory only.

The sidecar is stateless across restarts; callers re-register on CONNECTION_NOT_REGISTERED.
"""

from __future__ import annotations

import threading
from typing import Dict

from app.brokers.base import Broker
from app.brokers.mock import MockBroker
from app.contract import ConnectionRegistration
from app.errors import BrokerError


class Registry:
    def __init__(self):
        self._lock = threading.Lock()
        self._brokers: Dict[str, Broker] = {}
        self._regs: Dict[str, ConnectionRegistration] = {}

    def register(self, connection_id: str, reg: ConnectionRegistration) -> Broker:
        with self._lock:
            existing = self._brokers.get(connection_id)
            if existing and self._regs.get(connection_id) == _without_token(reg):
                return existing
            if existing:
                existing.close()
            broker = self._build(connection_id, reg)
            self._brokers[connection_id] = broker
            self._regs[connection_id] = _without_token(reg)
            return broker

    def get(self, connection_id: str) -> Broker:
        with self._lock:
            broker = self._brokers.get(connection_id)
        if not broker:
            raise BrokerError("CONNECTION_NOT_REGISTERED", f"Connection {connection_id} is not registered")
        return broker

    def remove(self, connection_id: str) -> None:
        with self._lock:
            broker = self._brokers.pop(connection_id, None)
            self._regs.pop(connection_id, None)
        if broker:
            broker.close()

    @staticmethod
    def _build(connection_id: str, reg: ConnectionRegistration) -> Broker:
        if reg.broker == "mock":
            return MockBroker(settled_cash_usd=reg.mock_settled_cash_usd or 100.0)
        if reg.broker == "webull":
            from app.brokers.webull.broker import WebullBroker

            return WebullBroker(connection_id, reg)
        raise BrokerError("INVALID_REQUEST", f"Unknown broker {reg.broker}")


def _without_token(reg: ConnectionRegistration) -> ConnectionRegistration:
    return reg.model_copy(update={"session_token": None})


registry = Registry()

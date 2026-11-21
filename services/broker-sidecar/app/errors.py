from __future__ import annotations

HTTP_STATUS = {
    "DUPLICATE_ORDER": 409,
    "ORDER_NOT_FOUND": 404,
    "CONNECTION_NOT_REGISTERED": 404,
    "ORDER_REJECTED": 422,
    "INVALID_REQUEST": 400,
    "AUTH_FAILED": 401,
    "TOKEN_PENDING": 503,
    "RATE_LIMITED": 429,
    "UNAVAILABLE": 502,
}


class BrokerError(Exception):
    def __init__(self, code: str, message: str, ambiguous: bool = False):
        super().__init__(message)
        self.code = code
        self.message = message
        self.ambiguous = ambiguous

    @property
    def http_status(self) -> int:
        return HTTP_STATUS.get(self.code, 500)

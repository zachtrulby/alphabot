"""Point Webull SDK file loggers at a writable directory.

TradeClient/DataClient default to relative paths like ``webull_trade_sdk.log`` in
CWD. In the container CWD is root-owned ``/app`` while the process runs as
``sidecar``, so those defaults raise PermissionError before any Webull call.

Call :func:`configure_webull_sdk_logging` on the ApiClient before constructing
TradeClient/DataClient. That sets the SDK's logger flags so the clients skip
their CWD defaults, and opens handlers under ``SIDECAR_LOG_DIR``.
"""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path
from typing import Any, Optional, Union

DEFAULT_LOG_DIR = "/tmp/alphabot-logs"
LOG_FORMAT = "%(thread)d %(asctime)s %(name)s %(levelname)s %(message)s"
# Names the official SDK would create under CWD if left unconfigured.
SDK_LOG_FILES = (
    "webull_trade_sdk.log",
    "webull_data_sdk.log",
    "webull_data_streaming_sdk.log",
)


def resolve_log_dir(log_dir: Optional[Union[str, Path]] = None) -> Path:
    raw = log_dir if log_dir is not None else os.getenv("SIDECAR_LOG_DIR", DEFAULT_LOG_DIR)
    path = Path(raw)
    path.mkdir(parents=True, exist_ok=True)
    return path


def configure_webull_sdk_logging(api_client: Any, log_dir: Optional[Union[str, Path]] = None) -> Path:
    """Configure stream + file logging on ``api_client`` under a writable directory.

    Returns the resolved log directory. Idempotent if the client already has both
    stream and file loggers configured.
    """
    path = resolve_log_dir(log_dir)
    already_stream = bool(getattr(api_client, "_stream_logger_set", False))
    already_file = bool(getattr(api_client, "_file_logger_set", False))
    if already_stream and already_file:
        return path

    if not already_stream:
        api_client.set_stream_logger(stream=sys.stdout, log_level=logging.INFO, format_string=LOG_FORMAT)
    if not already_file:
        # One shared webull.core file handler; DataClient skips its own default once flags are set.
        api_client.set_file_logger(
            path=str(path / SDK_LOG_FILES[0]),
            log_level=logging.INFO,
            format_string=LOG_FORMAT,
        )
    return path

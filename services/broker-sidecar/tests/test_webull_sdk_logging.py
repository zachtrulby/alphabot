"""Webull SDK must not write logs into a non-writable CWD (production /app is root-owned)."""

from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest

from app.brokers.webull.sdk_logging import (
    DEFAULT_LOG_DIR,
    SDK_LOG_FILES,
    configure_webull_sdk_logging,
    resolve_log_dir,
)

DOCKERFILE = Path(__file__).resolve().parent.parent / "Dockerfile"


@pytest.fixture()
def writable_log_dir(tmp_path: Path) -> Path:
    d = tmp_path / "alphabot-logs"
    d.mkdir()
    return d


@pytest.fixture()
def readonly_cwd(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Simulate the container: CWD exists but is not writable by the process."""
    cwd = tmp_path / "app"
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    # Drop write bit for owner/group/other after chdir (still readable/executable).
    cwd.chmod(stat.S_IRUSR | stat.S_IXUSR | stat.S_IRGRP | stat.S_IXGRP | stat.S_IROTH | stat.S_IXOTH)
    yield cwd
    cwd.chmod(stat.S_IRWXU)


def test_resolve_log_dir_creates_directory(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    target = tmp_path / "nested" / "logs"
    monkeypatch.setenv("SIDECAR_LOG_DIR", str(target))
    assert resolve_log_dir() == target
    assert target.is_dir()


def test_configure_sets_flags_and_writes_under_log_dir(writable_log_dir: Path, readonly_cwd: Path):
    from webull.core.client import ApiClient

    client = ApiClient("test-key", "test-secret", "us")
    configured = configure_webull_sdk_logging(client, writable_log_dir)

    assert configured == writable_log_dir
    assert client._stream_logger_set is True
    assert client._file_logger_set is True
    assert (writable_log_dir / SDK_LOG_FILES[0]).exists()
    # Must not fall back to CWD (the production failure mode).
    assert not (readonly_cwd / "webull_trade_sdk.log").exists()
    assert not (readonly_cwd / "webull_data_sdk.log").exists()


def test_trade_and_data_clients_skip_cwd_defaults(
    writable_log_dir: Path, readonly_cwd: Path, monkeypatch: pytest.MonkeyPatch
):
    """Reproduce the PermissionError path and prove pre-configuration avoids it."""
    from webull.core.client import ApiClient
    from webull.core.http.initializer.client_initializer import ClientInitializer
    from webull.data.data_client import DataClient
    from webull.trade.trade_client import TradeClient

    # Logger setup runs before token init; fail fast on the production bug without hitting Webull.
    bare = ApiClient("test-key", "test-secret", "us")
    with pytest.raises(PermissionError, match="webull_trade_sdk\\.log"):
        TradeClient(bare)

    monkeypatch.setattr(ClientInitializer, "initializer", staticmethod(lambda _client: None))

    client = ApiClient("test-key", "test-secret", "us")
    configure_webull_sdk_logging(client, writable_log_dir)
    TradeClient(client)
    DataClient(client)

    cwd_logs = {p.name for p in readonly_cwd.iterdir()}
    assert "webull_trade_sdk.log" not in cwd_logs
    assert "webull_data_sdk.log" not in cwd_logs
    assert (writable_log_dir / SDK_LOG_FILES[0]).exists()


def test_configure_is_idempotent(writable_log_dir: Path):
    from webull.core.client import ApiClient

    client = ApiClient("test-key", "test-secret", "us")
    first = configure_webull_sdk_logging(client, writable_log_dir)
    second = configure_webull_sdk_logging(client, writable_log_dir)
    assert first == second == writable_log_dir


def test_dockerfile_keeps_app_root_owned_and_exposes_writable_log_dir():
    text = DOCKERFILE.read_text(encoding="utf-8")
    assert "SIDECAR_LOG_DIR=/tmp/alphabot-logs" in text
    assert "useradd --uid 1000" in text
    assert "USER sidecar" in text
    assert "/tmp/alphabot-logs" in text
    assert "chown sidecar:sidecar" in text
    # Least privilege: do not chown the application tree to the runtime user.
    assert "chown" in text
    assert "chown -R sidecar" not in text and "chown sidecar /app" not in text
    assert DEFAULT_LOG_DIR == "/tmp/alphabot-logs"


def test_sdk_log_file_names_cover_official_defaults():
    assert "webull_trade_sdk.log" in SDK_LOG_FILES
    assert "webull_data_sdk.log" in SDK_LOG_FILES
    assert "webull_data_streaming_sdk.log" in SDK_LOG_FILES

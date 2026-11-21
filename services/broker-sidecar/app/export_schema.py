"""Write contract.schema.json: `python -m app.export_schema` (from services/broker-sidecar)."""

from __future__ import annotations

import json
from pathlib import Path

from app.contract import CONTRACT_MODELS

SCHEMA_PATH = Path(__file__).resolve().parent.parent / "contract.schema.json"


def build_schema() -> dict:
    return {
        name: sorted(model.model_json_schema(by_alias=True)["properties"].keys())
        for name, model in sorted(CONTRACT_MODELS.items())
    }


if __name__ == "__main__":
    SCHEMA_PATH.write_text(json.dumps(build_schema(), indent=2) + "\n", encoding="utf-8")
    print(f"wrote {SCHEMA_PATH}")

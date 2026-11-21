import json

from app.export_schema import SCHEMA_PATH, build_schema


def test_committed_schema_matches_models():
    committed = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    assert committed == build_schema(), "Run `python -m app.export_schema` and update broker-port.ts to match"

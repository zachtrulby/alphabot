import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("SIDECAR_TOKEN", "test-token")
os.environ.setdefault("SIDECAR_RATE_CAPACITY", "1000")
os.environ.setdefault("SIDECAR_RATE_PER_SEC", "1000")

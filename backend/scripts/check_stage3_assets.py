from __future__ import annotations

import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.features.ad_test.stage3_bank import validate_stage3_assets


def main() -> int:
    report = validate_stage3_assets()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    has_error = any(
        report[key]
        for key in (
            "missingTargets",
            "missingDistractors",
            "unusedTargets",
            "unusedDistractors",
        )
    )
    return 1 if has_error else 0


if __name__ == "__main__":
    raise SystemExit(main())

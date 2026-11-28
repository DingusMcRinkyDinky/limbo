from pathlib import Path

import pytest

SAMPLES = Path(__file__).resolve().parent.parent / "samples"


@pytest.fixture
def samples() -> Path:
    return SAMPLES

from sampleutil import sample  # noqa: E402,F401  (kept for older imports)

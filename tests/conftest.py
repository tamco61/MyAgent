"""Shared pytest fixtures for self-contained backend tests."""

from pathlib import Path

import pytest


@pytest.fixture()
def skills_dir(tmp_path: Path) -> Path:
    """Create a temporary skills directory so tests never depend on local gitignored skills/."""
    sdir = tmp_path / "skills"
    sdir.mkdir(parents=True, exist_ok=True)

    (sdir / "robotics-it.md").write_text(
        """---
id: robotics-it
name: Robotics & IT
icon: cpu
description: Robotics, hardware actuators, embedded systems, and AI architecture.
folders: [robotics, it]
keywords: [actuator, robotics, bom, torque, себестоимость]
---
Focus on BOM, hardware constraints, sensors, and software architecture.
""",
        encoding="utf-8",
    )
    (sdir / "economics.md").write_text(
        """---
id: economics
name: Economics
icon: trending-up
description: Unit economics, CapEx/OpEx, ROI, and macro incentives.
folders: [economics]
keywords: [economics, economy, roi, capex, экономика, экономический, рынок, себестоимость]
---
Analyze unit economics, capital allocation, and market incentives.
""",
        encoding="utf-8",
    )
    (sdir / "geopolitics.md").write_text(
        """---
id: geopolitics
name: Geopolitics & Policy
icon: globe
description: Export controls, sanctions, industrial policy, and sovereignty.
folders: [politics, geopolitics]
keywords: [politics, sanctions, export, sovereignty, политика, политический, санкции, суверенитет, экспортный]
---
Examine regulation, export controls, sanctions, and geopolitical incentives.
""",
        encoding="utf-8",
    )
    (sdir / "general-research.md").write_text(
        """---
id: general-research
name: General Research
icon: sparkles
description: General analytical assistant across notes.
keywords: [research, analysis]
fallback: true
---
Provide structured, citation-backed synthesis.
""",
        encoding="utf-8",
    )
    return sdir

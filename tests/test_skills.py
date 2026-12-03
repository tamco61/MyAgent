"""Tests for notebook-driven dynamic skill specialization."""

from pathlib import Path

from backend.rag import LocalEmbedder
from backend.skills import SkillRegistry
from backend.vault import VaultManager


def test_dynamic_skill_selection_from_notebook_context(tmp_path: Path, skills_dir: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note(
        "Robotics/_context.md",
        "---\nskills: [robotics-it]\n---\nAlways examine actuator BOM.\n",
    )
    vault.write_note(
        "Robotics/Actuators.md",
        "# Actuators\n\nHarmonic drive cost, CapEx, and robot payback ROI.",
    )
    vault.write_note(
        "Politics/Tariffs.md",
        "# Tariffs\n\nExport controls, sanctions, industrial policy, and sovereignty.",
    )

    registry = SkillRegistry(skills_dir)
    embedder = LocalEmbedder(provider="hash")

    spec_robot = registry.resolve_specialization(
        vault=vault,
        embedder=embedder,
        query="Какие узкие места по себестоимости?",
        active_note="Robotics/Actuators.md",
    )
    ids_robot = [s["id"] for s in spec_robot["active_skills"]]
    assert "robotics-it" in ids_robot
    assert "Always examine actuator BOM." in spec_robot["notebook_rules"]

    spec_pol = registry.resolve_specialization(
        vault=vault,
        embedder=embedder,
        query="Как санкции и экспортный контроль меняют баланс сил?",
        active_note="Politics/Tariffs.md",
    )
    ids_pol = [s["id"] for s in spec_pol["active_skills"]]
    assert "geopolitics" in ids_pol

    # Russian inflected query with no open note should still activate economics + geopolitics
    spec_inflected = registry.resolve_specialization(
        vault=vault,
        embedder=embedder,
        query="Разбери экономические и политические причины распада СССР и парад суверенитетов",
    )
    ids_inf = {s["id"] for s in spec_inflected["active_skills"]}
    assert {"economics", "geopolitics"} <= ids_inf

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

    # Notebook binding alone (with no open note) should load _context.md rules and pinned skills
    spec_notebook_only = registry.resolve_specialization(
        vault=vault,
        embedder=embedder,
        query="Какие есть ограничения?",
        active_note=None,
        notebook="Robotics",
    )
    assert "robotics-it" in [s["id"] for s in spec_notebook_only["active_skills"]]
    assert "Always examine actuator BOM." in spec_notebook_only["notebook_rules"]
    assert "Robotics/_context.md" in spec_notebook_only["context_files"]

    # When bound to a notebook, an open note from another notebook must not hijack context
    vault.write_note(
        "Politics/_context.md",
        "---\nskills: [geopolitics]\n---\nAnalyze sovereign power.\n",
    )
    spec_bound = registry.resolve_specialization(
        vault=vault,
        embedder=embedder,
        query="Какие есть ограничения?",
        active_note="Politics/Tariffs.md",
        notebook="Robotics",
    )
    assert "Robotics/_context.md" in spec_bound["context_files"]
    assert "Politics/_context.md" not in spec_bound["context_files"]
    assert "Analyze sovereign power." not in spec_bound["notebook_rules"]


def test_custom_skill_crud_and_fallback_protection(tmp_path: Path, skills_dir: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note("Research/Paper.md", "# Исследование\n\nГипотеза и эксперимент.")
    registry = SkillRegistry(skills_dir)
    embedder = LocalEmbedder(provider="hash")

    created = registry.save_skill(
        name="Научный рецензент",
        icon="microscope",
        description="Проверяет доказательность и методологию.",
        folders=["research"],
        keywords=["гипотеза", "эксперимент"],
        instructions="# Роль рецензента\n\nВсегда требуй контрольную группу.",
    )
    assert created.id
    assert created.name == "Научный рецензент"
    assert created.icon == "microscope"
    assert created.is_fallback is False
    assert "контрольную группу" in created.instructions

    spec = registry.resolve_specialization(
        vault=vault,
        embedder=embedder,
        query="Оцени план работы",
        active_note="Research/Paper.md",
    )
    assert created.id in [s["id"] for s in spec["active_skills"]]

    updated = registry.save_skill(
        skill_id=created.id,
        must_exist=True,
        name="Строгий рецензент",
        icon="scale",
        description="Обновлённое описание",
        folders=["research"],
        keywords=["гипотеза"],
        instructions="# Новые инструкции\n\nПроверяй воспроизводимость.",
    )
    assert updated.id == created.id
    assert updated.name == "Строгий рецензент"
    assert "воспроизводимость" in updated.instructions

    import pytest

    with pytest.raises(ValueError):
        registry.delete_skill("general-research")

    assert registry.delete_skill(created.id) is True
    assert registry.get_skill(created.id) is None
    assert registry.delete_skill(created.id) is False

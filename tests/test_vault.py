"""Tests for VaultManager: tree, wikilinks, backlinks, _context.md inheritance, and chat import."""

from pathlib import Path

import pytest

from backend.vault import VaultManager, format_model_badge


def test_vault_crud_wikilinks_and_backlinks(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")

    vault.write_note(
        "Robotics/Actuators.md",
        "---\ntags: [robotics, hardware]\n---\n\n# Actuators\n\nDepends on [[Rare_Earths|rare earth magnets]].\n",
    )
    vault.write_note(
        "Economics/Rare_Earths.md",
        "# Rare Earths\n\nCritical for [[Actuators]].\n",
    )

    act = vault.read_note("Robotics/Actuators.md")
    assert act["title"] == "Actuators"
    assert "robotics" in act["tags"]
    assert act["outgoing_links"] == [{"raw": "Rare_Earths", "resolved_path": "Economics/Rare_Earths.md", "title": "Rare Earths"}]
    assert act["backlinks"] == [{"path": "Economics/Rare_Earths.md", "title": "Rare Earths"}]

    nodes, edges = vault.build_wikilink_graph()
    assert len(nodes) == 2
    assert len(edges) == 2


def test_vault_path_traversal_blocked(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    with pytest.raises(ValueError):
        vault.resolve_path("../secrets.md")


def test_notebook_context_inheritance_and_rule_update(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note("Politics/Sanctions.md", "# Sanctions\n\nAnalysis.\n")
    vault.update_notebook_context_rule("Politics/Sanctions.md", "Always identify key stakeholders.")

    ctx = vault.get_notebook_context(["Politics/Sanctions.md"])
    assert "Politics/_context.md" in ctx["context_files"]
    assert "Always identify key stakeholders." in ctx["rules_text"]


def test_import_gemini_transcript_and_json(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")

    transcript = """You said:
How do tariffs affect robotics?

Gemini said:
Tariffs raise actuator and magnet BOM costs.
"""
    note = vault.import_chat(title="Tariffs Chat", raw_text=transcript, folder="Inbox", tags=["economics"])
    assert note["path"].startswith("Inbox/Tariffs_Chat")
    assert "## User" in note["content"]
    assert "## Assistant" in note["content"]

    json_chat = '[{"role":"user","content":"Hi"},{"role":"model","parts":[{"text":"Hello from Gemini"}]}]'
    note2 = vault.import_chat(title="JSON Chat", raw_text=json_chat)
    assert "## User" in note2["content"]
    assert "Hello from Gemini" in note2["content"]


def test_append_to_new_note_avoids_duplicate_h1(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    note = vault.append_to_note("Politics/USSR.md", "# Распад СССР 1991\n\nТекст конспекта.")
    assert note["title"] == "Распад СССР 1991"
    assert note["content"].count("\n# ") == 1


def test_trash_list_restore_and_context_protection(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note("Economics/Draft.md", "# Draft\n\nTemporary content.")
    vault.write_note("Economics/_context.md", "# Rules\n\nKeep me safe.")

    # _context.md cannot be trashed
    with pytest.raises(ValueError):
        vault.trash_note("Economics/_context.md")

    trashed = vault.trash_note("Economics/Draft.md")
    assert trashed["original_path"] == "Economics/Draft.md"
    assert trashed["trash_path"].startswith(".trash/")
    assert not (tmp_path / "vault" / "Economics" / "Draft.md").exists()
    assert (tmp_path / "vault" / trashed["trash_path"]).is_file()

    # Trash folder must remain invisible to list_notes
    assert all("Draft" not in n["path"] for n in vault.list_notes())

    trash_items = vault.list_trash()
    assert len(trash_items) == 1
    assert trash_items[0]["original_path"] == "Economics/Draft.md"

    restored = vault.restore_note(trashed["trash_path"])
    assert restored["path"] == "Economics/Draft.md"
    assert "Temporary content." in restored["content"]
    assert vault.list_trash() == []


def test_notebook_create_trash_restore_and_validation(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")

    created = vault.create_notebook("Macro/History", instructions="Focus on monetary cycles.")
    assert created["path"] == "Macro/History"
    assert created["created"] is True
    assert created["has_context"] is True
    assert (tmp_path / "vault" / "Macro" / "History" / "_context.md").is_file()

    vault.write_note("Macro/History/Money.md", "# Money\n\nGold vs fiat credit.")

    for bad in ("", "..", ".trash", "Macro/../.git", "Macro/*"):
        with pytest.raises(ValueError):
            vault.resolve_folder(bad)

    trashed = vault.trash_notebook("Macro/History")
    assert trashed["original_path"] == "Macro/History"
    assert trashed["trash_path"].startswith(".trash/")
    assert trashed["notes_count"] == 1
    assert not (tmp_path / "vault" / "Macro" / "History").exists()
    assert (tmp_path / "vault" / trashed["trash_path"]).is_dir()

    restored = vault.restore_notebook(trashed["trash_path"])
    assert restored["restored_path"] == "Macro/History"
    assert restored["notes_count"] == 1
    assert (tmp_path / "vault" / "Macro" / "History" / "Money.md").is_file()
    assert (tmp_path / "vault" / "Macro" / "History" / "_context.md").is_file()


def test_update_note_tags_modes_and_body_preservation(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note(
        "AI/Model.md",
        "---\ntitle: 'Model Scaling'\ntags:\n- ии\n- инференс\n---\n\n# Model Scaling\n\nBody text remains intact.\n",
    )
    vault.write_note("AI/_context.md", "# AI rules\n")

    replaced = vault.update_note_tags("AI/Model.md", ["#LLM", "ИИ", "масштабирование", "llm"], mode="replace")
    assert replaced["tags"] == ["llm", "ии", "масштабирование"]
    assert replaced["title"] == "Model Scaling"
    assert "Body text remains intact." in replaced["body"]

    added = vault.update_note_tags("AI/Model.md", ["LLM", "квантизация"], mode="add")
    assert added["tags"] == ["llm", "ии", "масштабирование", "квантизация"]

    removed = vault.update_note_tags("AI/Model.md", ["LLM"], mode="remove")
    assert removed["tags"] == ["ии", "масштабирование", "квантизация"]

    with pytest.raises(ValueError):
        vault.update_note_tags("AI/_context.md", ["blocked"])

    with pytest.raises(FileNotFoundError):
        vault.update_note_tags("AI/Missing.md", ["x"])


def test_author_model_badge_and_non_backfill_behavior(tmp_path: Path) -> None:
    assert format_model_badge("gpt://b1g12345/yandexgpt-5.1") == "yandexgpt-5.1"
    assert format_model_badge("  GigaChat/GigaChat-4-708B-A41 ") == "GigaChat/GigaChat-4-708B-A41"
    assert format_model_badge("") == ""

    vault = VaultManager(tmp_path / "vault")

    # Existing unmarked note stays unmarked even when appended to
    vault.write_note("Legacy/Old.md", "# Old Note\n\nHand-written.\n")
    old_read = vault.read_note("Legacy/Old.md")
    assert old_read["author_model"] is None

    appended_old = vault.append_to_note(
        "Legacy/Old.md",
        "Extra thought.",
        author_model="gemini-2.5-flash",
    )
    assert appended_old["author_model"] is None

    # Brand new note created via append_to_note receives normalized author_model
    created_new = vault.append_to_note(
        "AI/Insight.md",
        "# Insight\n\nGenerated summary.",
        tags=["ai"],
        author_model="gpt://folder999/yandexgpt-5.1",
    )
    assert created_new["author_model"] == "yandexgpt-5.1"

    notes_meta = {n["path"]: n for n in vault.list_notes(include_context=False)}
    assert notes_meta["Legacy/Old.md"]["author_model"] is None
    assert notes_meta["AI/Insight.md"]["author_model"] == "yandexgpt-5.1"

    graph_nodes, _ = vault.build_wikilink_graph()
    by_id = {n["id"]: n for n in graph_nodes}
    assert by_id["Legacy/Old.md"]["author_model"] is None
    assert by_id["AI/Insight.md"]["author_model"] == "yandexgpt-5.1"

"""Tests for hybrid RAG engine: Markdown chunking, SQLite FTS5 + vector search, scoping, and chat sessions."""

from pathlib import Path

from backend.rag import LocalEmbedder, RagEngine, chunk_markdown
from backend.vault import VaultManager


def test_chunk_markdown_preserves_headings() -> None:
    md = """---
title: Test Chat
---

# Root Topic

## User
Why are harmonic drives expensive?

## Assistant
Precision machining of flexsplines requires specialized tooling.
"""
    chunks = chunk_markdown(md, title="Test Chat", max_chars=250)
    assert len(chunks) >= 2
    assert any("User" in c.heading for c in chunks)
    assert any("Assistant" in c.heading for c in chunks)


def test_rag_sync_and_hybrid_search(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note(
        "Robotics/Motors.md",
        "# Motors\n\nNeodymium dysprosium magnets determine actuator thermal stability.",
    )
    vault.write_note(
        "Politics/Trade.md",
        "# Trade\n\nSemiconductor export controls shape EUV lithography access.",
    )

    embedder = LocalEmbedder(provider="hash")
    rag = RagEngine(tmp_path / "data" / "brain.db", embedder)
    stats = rag.sync_vault(vault)
    assert stats["indexed"] == 2
    assert stats["notes_count"] == 2

    # Second sync skips unchanged files
    stats2 = rag.sync_vault(vault)
    assert stats2["indexed"] == 0
    assert stats2["skipped"] == 2

    hits = rag.search("neodymium actuator thermal stability", top_k=2)
    assert hits
    assert hits[0]["note_path"] == "Robotics/Motors.md"

    # Strict scope filtering (exact file & folder prefix)
    scoped = rag.search("neodymium", top_k=3, scope_paths=["Politics/Trade.md"], scope_only=True)
    assert all(h["note_path"] == "Politics/Trade.md" for h in scoped)

    folder_scoped = rag.search("neodymium", top_k=3, scope_paths=["Robotics"], scope_only=True)
    assert folder_scoped and all(h["note_path"].startswith("Robotics/") for h in folder_scoped)


def test_chat_session_persistence(tmp_path: Path) -> None:
    rag = RagEngine(tmp_path / "data" / "brain.db", LocalEmbedder(provider="hash"))
    sess = rag.create_session(title="Initial", active_notes=["Robotics/Motors.md"])
    rag.append_message(sess["id"], "user", "Explain cycloidal reducers vs harmonic drives")
    rag.append_message(sess["id"], "assistant", "Cycloidal drives handle shock loads better.")

    sessions = rag.list_sessions()
    assert sessions[0]["id"] == sess["id"]
    assert "Explain cycloidal" in sessions[0]["title"]
    msgs = rag.get_session_messages(sess["id"])
    assert len(msgs) == 2


def test_chunk_markdown_overlap_preserves_word_boundaries() -> None:
    para1 = "Финансовая репрессия и инфляция в экономике послевоенного периода описаны подробно."
    para2 = "Золотой стандарт и монетарная политика центральных банков ограничивали эмиссию."
    para3 = "Долговая нагрузка требовала долгосрочного контроля процентных ставок и резервов."
    md = f"# Экономика\n\n{para1}\n\n{para2}\n\n{para3}"
    chunks = chunk_markdown(md, title="Экономика", max_chars=150, overlap_chars=40)
    assert len(chunks) >= 2
    expected_words = set((para1 + " " + para2 + " " + para3).split())
    for c in chunks[1:]:
        first_word = c.text.split()[0]
        assert first_word in expected_words, f"Chunk started mid-word: {first_word!r} in {c.text!r}"

    # Oversized single paragraph should also split cleanly on word boundaries
    long_single = " ".join(["индустриализация", "инфляция", "золото", "резервы", "экономика"] * 30)
    single_chunks = chunk_markdown(long_single, title="Длинный абзац", max_chars=180, overlap_chars=35)
    assert len(single_chunks) >= 3
    for c in single_chunks:
        words = c.text.split()
        assert words[0] in {"индустриализация", "инфляция", "золото", "резервы", "экономика"}
        assert words[-1] in {"индустриализация", "инфляция", "золото", "резервы", "экономика"}


def test_rag_russian_inflection_and_unrelated_cutoff(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note(
        "History/Industrialization.md",
        "# Индустриализация\n\nЭпоха Сталина и экономическая перестройка 1930-х годов.",
    )
    vault.write_note(
        "Finance/Gold.md",
        "# Золотой стандарт\n\nИнфляция в США и резервы центральных банков.",
    )

    rag = RagEngine(tmp_path / "data" / "brain.db", LocalEmbedder(provider="hash"))
    rag.sync_vault(vault)

    # Russian inflection: "Сталин" matches "Сталина" and vice versa
    hits = rag.search("Сталин", top_k=5)
    assert hits and hits[0]["note_path"] == "History/Industrialization.md"
    assert hits[0]["fts_match"] is True

    hits_gen = rag.search("Сталина", top_k=5)
    assert hits_gen and hits_gen[0]["note_path"] == "History/Industrialization.md"

    # Unrelated query should return empty instead of weak noise
    unrelated = rag.search("квантовая гравитация", top_k=5)
    assert unrelated == []

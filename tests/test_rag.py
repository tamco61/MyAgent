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
    sess = rag.create_session(title="Initial", active_notes=["Robotics/Motors.md"], notebook="Robotics")
    rag.append_message(sess["id"], "user", "Explain cycloidal reducers vs harmonic drives")
    rag.append_message(sess["id"], "assistant", "Cycloidal drives handle shock loads better.")
    other = rag.create_session(title="General chat", notebook="")

    sessions = rag.list_sessions()
    assert len(sessions) == 2
    robo_only = rag.list_sessions(notebook="Robotics")
    assert len(robo_only) == 1
    assert robo_only[0]["id"] == sess["id"]
    assert robo_only[0]["notebook"] == "Robotics"
    assert "Explain cycloidal" in robo_only[0]["title"]
    msgs = rag.get_session_messages(sess["id"])
    assert len(msgs) == 2

    updated = rag.update_session(other["id"], title="Macro Thread", notebook="Economics")
    assert updated is not None
    assert updated["title"] == "Macro Thread"
    assert updated["notebook"] == "Economics"


def test_legacy_chat_sessions_migrates_notebook_column(tmp_path: Path) -> None:
    import sqlite3

    db_path = tmp_path / "legacy.db"
    with sqlite3.connect(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE chat_sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL,
                active_notes_json TEXT NOT NULL DEFAULT '[]'
            );
            INSERT INTO chat_sessions(id, title, created_at, updated_at, active_notes_json)
            VALUES ('old1', 'Legacy Chat', 1.0, 1.0, '[]');
            """
        )

    rag = RagEngine(db_path, LocalEmbedder(provider="hash"))
    sessions = rag.list_sessions()
    assert len(sessions) == 1
    assert sessions[0]["id"] == "old1"
    assert sessions[0]["notebook"] == ""
    sess_detail = rag.get_session("old1")
    assert sess_detail is not None
    assert sess_detail["summary"] == ""
    assert sess_detail["summary_until_msg_id"] == 0
    rag.update_session_summary("old1", "Краткая сводка старого чата.", 12)
    sess_after = rag.get_session("old1")
    assert sess_after is not None
    assert sess_after["summary"] == "Краткая сводка старого чата."
    assert sess_after["summary_until_msg_id"] == 12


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


def test_rag_hashtag_search_and_combined_filtering(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note(
        "Finance/Gold.md",
        "---\ntags: [финансы, золото]\n---\n\n# Золото\n\nБреттон-Вудс и резервы.",
    )
    vault.write_note(
        "Finance/Fiat.md",
        "---\ntags: [финансы, финансовая репрессия]\n---\n\n# Фиат\n\nИнфляция и долговая нагрузка.",
    )
    vault.write_note(
        "Tech/Sensors.md",
        "# Сенсоры\n\nЛидары и инерциальные датчики #робототехника.",
    )

    rag = RagEngine(tmp_path / "data" / "brain.db", LocalEmbedder(provider="hash"))
    rag.sync_vault(vault)

    # Exact & prefix tag search
    by_tag = rag.search("#финансы", top_k=5)
    assert {h["note_path"] for h in by_tag} == {"Finance/Gold.md", "Finance/Fiat.md"}
    assert all(h["tag_match"] is True for h in by_tag)

    by_prefix = rag.search("#финанс", top_k=5)
    assert {h["note_path"] for h in by_prefix} == {"Finance/Gold.md", "Finance/Fiat.md"}

    # Multi-word tag search with quotes
    by_spaced_tag = rag.search('#"финансовая репрессия"', top_k=5)
    assert [h["note_path"] for h in by_spaced_tag] == ["Finance/Fiat.md"]
    assert by_spaced_tag[0]["tag_match"] is True

    # Inline body hashtag
    by_inline = rag.search("#робототехника", top_k=5)
    assert [h["note_path"] for h in by_inline] == ["Tech/Sensors.md"]

    # Multi-tag AND filter
    multi = rag.search("#финансы #золото", top_k=5)
    assert [h["note_path"] for h in multi] == ["Finance/Gold.md"]

    # Combined #tag + text query
    combined = rag.search("#финансы инфляция", top_k=5)
    assert combined
    assert combined[0]["note_path"] == "Finance/Fiat.md"
    assert all("финансы" in h["tags"] for h in combined)


def test_standalone_session_store_and_split_modules(tmp_path: Path):
    from backend.chunker import CHUNKER_VERSION, chunk_markdown as chunk_md
    from backend.embeddings import LocalEmbedder as SplitEmbedder
    from backend.sessions import SessionStore

    chunks = chunk_md("# Заголовок\n\nТекст заметки для проверки.", title="Test")
    assert chunks and CHUNKER_VERSION == "v2"
    vec = SplitEmbedder(provider="hash").embed_query("проверка")
    assert vec.shape[0] > 0

    store = SessionStore(tmp_path / "data" / "sessions.db")
    sess = store.create_session(title="Standalone", notebook="Tech")
    msg = store.append_message(sess["id"], "user", "Удалить заметку?")
    assert store.get_latest_user_message()["id"] == msg["id"]
    store.set_pending_delete("Tech/Note.md", msg["id"], session_id=sess["id"])
    info = store.get_pending_delete_info("Tech/Note.md")
    assert info is not None and info["msg_id"] == msg["id"] and info["session_id"] == sess["id"]
    assert store.count_user_messages_after(sess["id"], msg["id"]) == 0
    store.clear_pending_delete("Tech/Note.md")
    assert store.get_pending_delete_info("Tech/Note.md") is None


def test_rag_stopwords_false_positive_and_sql_scope_only(tmp_path: Path) -> None:
    vault = VaultManager(tmp_path / "vault")
    vault.write_note(
        "Materials/Rare_Earths.md",
        "# Редкие металлы\n\nПереработка лития и кобальта со значительной маржой на глобальном рынке.",
    )
    vault.write_note(
        "Robotics/Actuators.md",
        "# Актуаторы\n\nПланетарные редукторы для роботов на заводе и на складе.",
    )
    vault.write_note(
        "Robotics/Sub/Sensors.md",
        "# Датчики\n\nЛидары для навигации автономных платформ.",
    )

    rag = RagEngine(tmp_path / "data" / "brain.db", LocalEmbedder(provider="hash"))
    rag.sync_vault(vault)

    # Stopwords ("со", "и", "на") in an out-of-domain query must not trigger FTS5 false positives
    ood = rag.search("рецепт украинского борща со сметаной и чесноком", top_k=6)
    assert ood == []

    # SQL-level scope_only filtering must include folder and subfolder notes while excluding others
    scoped = rag.search("редукторы и лидары", top_k=6, scope_paths=["Robotics"], scope_only=True)
    assert scoped
    assert all(h["note_path"].startswith("Robotics/") for h in scoped)
    assert all(h["in_scope"] is True for h in scoped)


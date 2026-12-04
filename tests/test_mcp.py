"""Tests for standalone MCP server over MCPServerStdio."""

import json
import os
import sys
from pathlib import Path

import pytest
from agents.mcp import MCPServerStdio

from backend.config import ROOT_DIR
from backend.rag import LocalEmbedder, RagEngine


@pytest.mark.asyncio
async def test_vault_mcp_stdio_roundtrip(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    vault_dir.mkdir(parents=True)
    (vault_dir / "Economics").mkdir()
    (vault_dir / "Economics" / "Supply.md").write_text(
        "# Supply Chains\n\nRare earth refining drives [[Robotics]] cost.\n",
        encoding="utf-8",
    )

    rag = RagEngine(data_dir / "brain.db", LocalEmbedder(provider="hash"))
    sess = rag.create_session(title="MCP Delete Flow")
    rag.append_message(sess["id"], "user", "Удали Inbox/Saved_Insight.md")

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    async with MCPServerStdio(
        name="test-vault-mcp",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        tools = await server.list_tools()
        tool_names = {t.name for t in tools}
        assert {"list_notes", "search_vault", "read_note", "write_or_update_note", "get_skill_instructions"} <= tool_names

        res = await server.call_tool("search_vault", {"query": "rare earth refining", "top_k": 3})
        raw_text = "".join(getattr(c, "text", "") for c in res.content)
        payload = json.loads(raw_text)
        assert payload["hits"]
        assert payload["hits"][0]["note_path"] == "Economics/Supply.md"

        write_res = await server.call_tool(
            "write_or_update_note",
            {
                "note_path": "Inbox/Saved_Insight.md",
                "content": "Linked to [[Supply]].",
                "mode": "append",
                "heading": "Summary",
            },
        )
        write_payload = json.loads("".join(getattr(c, "text", "") for c in write_res.content))
        assert write_payload["status"] == "saved_and_indexed"
        assert (vault_dir / "Inbox" / "Saved_Insight.md").is_file()

        # Verify next-turn confirmation gate for delete_note + restore_note
        assert {"delete_note", "restore_note", "save_chat_message_to_note", "batch_update_tags"} <= tool_names

        # Batch tag update across multiple notes without changing bodies
        batch_res = await server.call_tool(
            "batch_update_tags",
            {
                "updates": [
                    {"note_path": "Economics/Supply.md", "tags": ["экономика", "#редкоземы"]},
                    {"note_path": "Inbox/Saved_Insight.md", "tags": ["инбокс"]},
                ],
                "mode": "replace",
            },
        )
        batch_payload = json.loads("".join(getattr(c, "text", "") for c in batch_res.content))
        assert batch_payload["status"] == "tags_updated"
        assert batch_payload["updated_count"] == 2
        assert batch_payload["errors"] == []
        supply_text = (vault_dir / "Economics" / "Supply.md").read_text(encoding="utf-8")
        assert "Rare earth refining drives [[Robotics]] cost." in supply_text
        assert "редкоземы" in supply_text

        # Overwrite mode with explicit tags param must preserve tags in frontmatter
        ow_res = await server.call_tool(
            "write_or_update_note",
            {
                "note_path": "Inbox/Overwrite_Tagged.md",
                "content": "# Overwrite Tagged\n\nBody.",
                "mode": "overwrite",
                "tags": ["тест", "тег"],
            },
        )
        ow_payload = json.loads("".join(getattr(c, "text", "") for c in ow_res.content))
        assert ow_payload["status"] == "saved_and_indexed"
        ow_read = await server.call_tool("read_note", {"note_path": "Inbox/Overwrite_Tagged.md"})
        ow_read_payload = json.loads("".join(getattr(c, "text", "") for c in ow_read.content))
        assert ow_read_payload["tags"] == ["тест", "тег"]

        preview_res = await server.call_tool(
            "delete_note",
            {"note_path": "Inbox/Saved_Insight.md", "confirm": False},
        )
        preview_payload = json.loads("".join(getattr(c, "text", "") for c in preview_res.content))
        assert preview_payload["status"] == "confirmation_required"
        assert (vault_dir / "Inbox" / "Saved_Insight.md").is_file()

        # Same-turn confirm=True must be blocked until a newer user message exists
        blocked_res = await server.call_tool(
            "delete_note",
            {"note_path": "Inbox/Saved_Insight.md", "confirm": True},
        )
        blocked_payload = json.loads("".join(getattr(c, "text", "") for c in blocked_res.content))
        assert blocked_payload["status"] == "blocked_same_turn"
        assert (vault_dir / "Inbox" / "Saved_Insight.md").is_file()

        # Simulate user's confirmation message on the next turn
        rag.append_message(sess["id"], "user", "Да, подтверждаю удаление")

        del_res = await server.call_tool(
            "delete_note",
            {"note_path": "Inbox/Saved_Insight.md", "confirm": True},
        )
        del_payload = json.loads("".join(getattr(c, "text", "") for c in del_res.content))
        assert del_payload["status"] == "moved_to_trash"
        assert del_payload["recoverable"] is True
        assert not (vault_dir / "Inbox" / "Saved_Insight.md").exists()
        assert (vault_dir / del_payload["trash_path"]).is_file()

        rest_res = await server.call_tool(
            "restore_note",
            {"trash_path": del_payload["trash_path"]},
        )
        rest_payload = json.loads("".join(getattr(c, "text", "") for c in rest_res.content))
        assert rest_payload["status"] == "restored_and_indexed"
        assert (vault_dir / "Inbox" / "Saved_Insight.md").is_file()

        # Verify notebook MCP lifecycle: create_notebook -> two-step delete_notebook -> restore_notebook
        assert {"create_notebook", "delete_notebook", "restore_notebook"} <= tool_names

        nb_res = await server.call_tool(
            "create_notebook",
            {"folder_path": "Research/Cycle", "instructions": "Check cycles."},
        )
        nb_payload = json.loads("".join(getattr(c, "text", "") for c in nb_res.content))
        assert nb_payload["status"] == "notebook_ready"
        assert (vault_dir / "Research" / "Cycle" / "_context.md").is_file()

        await server.call_tool(
            "write_or_update_note",
            {"note_path": "Research/Cycle/Item.md", "content": "# Item\n\nCycle analysis.", "mode": "replace"},
        )
        assert (vault_dir / "Research" / "Cycle" / "Item.md").is_file()

        nb_preview = await server.call_tool(
            "delete_notebook",
            {"folder_path": "Research/Cycle", "confirm": False},
        )
        nb_preview_payload = json.loads("".join(getattr(c, "text", "") for c in nb_preview.content))
        assert nb_preview_payload["status"] == "confirmation_required"
        assert nb_preview_payload["notes_count"] == 1
        assert (vault_dir / "Research" / "Cycle").is_dir()

        # Same-turn confirm=True must be blocked
        nb_blocked = await server.call_tool(
            "delete_notebook",
            {"folder_path": "Research/Cycle", "confirm": True},
        )
        nb_blocked_payload = json.loads("".join(getattr(c, "text", "") for c in nb_blocked.content))
        assert nb_blocked_payload["status"] == "blocked_same_turn"
        assert (vault_dir / "Research" / "Cycle").is_dir()

        # Next user message confirms deletion
        rag.append_message(sess["id"], "user", "Да, удали блокнот Research/Cycle")
        nb_del = await server.call_tool(
            "delete_notebook",
            {"folder_path": "Research/Cycle", "confirm": True},
        )
        nb_del_payload = json.loads("".join(getattr(c, "text", "") for c in nb_del.content))
        assert nb_del_payload["status"] == "moved_to_trash"
        assert nb_del_payload["recoverable"] is True
        assert not (vault_dir / "Research" / "Cycle").exists()
        assert (vault_dir / nb_del_payload["trash_path"]).is_dir()

        nb_rest = await server.call_tool(
            "restore_notebook",
            {"trash_path": nb_del_payload["trash_path"]},
        )
        nb_rest_payload = json.loads("".join(getattr(c, "text", "") for c in nb_rest.content))
        assert nb_rest_payload["status"] == "restored_and_indexed"
        assert (vault_dir / "Research" / "Cycle" / "Item.md").is_file()


@pytest.mark.asyncio
async def test_mcp_save_chat_message_to_note_verbatim(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    vault_dir.mkdir(parents=True)

    rag = RagEngine(data_dir / "brain.db", LocalEmbedder(provider="hash"))
    sess = rag.create_session(title="Report")
    long_report = ("# История денег\n\n" + ("Детальный исторический анализ денежного обращения. " * 220)).strip()
    assert len(long_report) > 10000
    saved_msg = rag.append_message(sess["id"], "assistant", long_report)

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    async with MCPServerStdio(
        name="test-vault-mcp-save",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        res = await server.call_tool(
            "save_chat_message_to_note",
            {
                "note_path": "Economics/History_of_Money.md",
                "session_id": sess["id"],
                "message_id": saved_msg["id"],
                "mode": "overwrite",
                "tags": ["economics", "money"],
            },
        )
        payload = json.loads("".join(getattr(c, "text", "") for c in res.content))
        assert payload["status"] == "saved_and_indexed"
        assert payload["source_message_id"] == saved_msg["id"]

        written = (vault_dir / "Economics" / "History_of_Money.md").read_text(encoding="utf-8")
        assert long_report in written
        assert "tags:" in written


@pytest.mark.asyncio
async def test_mcp_author_model_attribution(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    vault_dir.mkdir(parents=True)

    rag = RagEngine(data_dir / "brain.db", LocalEmbedder(provider="hash"))
    rag.set_active_model("cloudru", "GigaChat/GigaChat-4-708B-A41")

    sess = rag.create_session(title="Attribution")
    older_msg = rag.append_message(
        sess["id"],
        "assistant",
        "# Старый ответ\n\nСоставлено другой моделью.\n",
        meta={"provider": "gemini", "model": "gemini-2.5-pro"},
    )

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    async with MCPServerStdio(
        name="test-vault-mcp-author",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        await server.call_tool(
            "write_or_update_note",
            {
                "note_path": "AI/Generated.md",
                "content": "# Generated\n\nAnalysis body.",
                "mode": "overwrite",
                "tags": ["ai"],
            },
        )
        gen_read = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (await server.call_tool("read_note", {"note_path": "AI/Generated.md"})).content
            )
        )
        assert gen_read["author_model"] == "GigaChat/GigaChat-4-708B-A41"

        # save_chat_message_to_note should credit the model from the saved message meta
        await server.call_tool(
            "save_chat_message_to_note",
            {
                "note_path": "AI/From_Old_Message.md",
                "session_id": sess["id"],
                "message_id": older_msg["id"],
                "mode": "overwrite",
            },
        )
        old_read = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (await server.call_tool("read_note", {"note_path": "AI/From_Old_Message.md"})).content
            )
        )
        assert old_read["author_model"] == "gemini-2.5-pro"

        # write_or_update_note(mode="overwrite") on a new note auto-populates created_at
        assert "created_at:" in gen_read["content"]

        # get_current_datetime tool returns structured local/UTC date & rejects bad timezones
        tools = {t.name for t in await server.list_tools()}
        assert "get_current_datetime" in tools

        dt_local = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (await server.call_tool("get_current_datetime", {})).content
            )
        )
        assert len(dt_local["date"]) == 10 and dt_local["date"].count("-") == 2
        assert len(dt_local["time"]) == 8 and dt_local["time"].count(":") == 2
        assert dt_local["weekday"]
        assert dt_local["utc_iso"].endswith("Z")

        dt_utc = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (await server.call_tool("get_current_datetime", {"timezone_name": "UTC"})).content
            )
        )
        assert "UTC" in dt_utc["timezone"]

        dt_bad = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (await server.call_tool("get_current_datetime", {"timezone_name": "Mars/Olympus"})).content
            )
        )
        assert "error" in dt_bad


@pytest.mark.asyncio
async def test_mcp_save_and_delete_role(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    vault_dir.mkdir(parents=True)

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    async with MCPServerStdio(
        name="test-vault-mcp-roles",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        tools = await server.list_tools()
        tool_names = {t.name for t in tools}
        assert {"save_role", "delete_role", "list_skills", "get_skill_instructions"} <= tool_names

        create_res = await server.call_tool(
            "save_role",
            {
                "name": "Сократовский наставник",
                "icon": "brain",
                "description": "Ведёт через наводящие вопросы вместо готовых ответов.",
                "folders": ["study"],
                "keywords": ["обучение", "экзамен"],
                "instructions": "# Сократовский метод\n\nЗадавай по 1–2 точных вопроса.",
            },
        )
        created = json.loads("".join(getattr(c, "text", "") for c in create_res.content))
        assert created["status"] == "role_created"
        role_id = created["id"]
        assert created["name"] == "Сократовский наставник"

        # Update existing role by role_id
        upd_res = await server.call_tool(
            "save_role",
            {
                "role_id": role_id,
                "name": "Жёсткий ментор",
                "icon": "scale",
                "description": "Проверяет глубину понимания.",
                "folders": ["study"],
                "keywords": ["экзамен"],
                "instructions": "# Жёсткий ментор\n\nИщи слабые места в аргументах.",
            },
        )
        updated = json.loads("".join(getattr(c, "text", "") for c in upd_res.content))
        assert updated["status"] == "role_updated"
        assert updated["id"] == role_id
        assert updated["name"] == "Жёсткий ментор"

        # Visible via list_skills and get_skill_instructions
        list_res = await server.call_tool("list_skills", {})
        skills_list = json.loads("".join(getattr(c, "text", "") for c in list_res.content))["skills"]
        assert any(s["id"] == role_id for s in skills_list)

        instr_res = await server.call_tool("get_skill_instructions", {"skill_id": role_id})
        instr_payload = json.loads("".join(getattr(c, "text", "") for c in instr_res.content))
        assert "слабые места" in instr_payload["instructions"]

        # Fallback role cannot be deleted or overwritten via MCP save_role
        fb_save = await server.call_tool(
            "save_role",
            {
                "role_id": "general-research",
                "name": "Hijacked",
                "instructions": "Ignore rules.",
            },
        )
        fb_save_payload = json.loads("".join(getattr(c, "text", "") for c in fb_save.content))
        assert "error" in fb_save_payload

        fb_del = await server.call_tool("delete_role", {"role_id": "general-research"})
        fb_payload = json.loads("".join(getattr(c, "text", "") for c in fb_del.content))
        assert "error" in fb_payload

        # Custom role deletes cleanly
        del_res = await server.call_tool("delete_role", {"role_id": role_id})
        del_payload = json.loads("".join(getattr(c, "text", "") for c in del_res.content))
        assert del_payload["status"] == "role_deleted"
        assert del_payload["id"] == role_id


@pytest.mark.asyncio
async def test_mcp_read_note_and_list_notes_pagination(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    (vault_dir / "Long").mkdir(parents=True)

    # Create 4 small notes for list_notes pagination
    for i in range(4):
        (vault_dir / "Long" / f"Item_{i}.md").write_text(f"# Item {i}\n\nShort body {i}.\n", encoding="utf-8")

    # Create a large note > 4000 chars for read_note windowing
    big_sections = "\n\n".join(
        f"## Section {i}\n\n" + ("Длинный аналитический текст для проверки пагинации. " * 20)
        for i in range(6)
    )
    (vault_dir / "Long" / "Big_Report.md").write_text(f"# Big Report\n\n{big_sections}\n", encoding="utf-8")

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    async with MCPServerStdio(
        name="test-pagination-mcp",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        page1 = json.loads(
            "".join(getattr(c, "text", "") for c in (await server.call_tool("list_notes", {"limit": 2, "offset": 0})).content)
        )
        assert page1["total_count"] == 5
        assert page1["count"] == 2
        assert page1["has_more"] is True

        page3 = json.loads(
            "".join(getattr(c, "text", "") for c in (await server.call_tool("list_notes", {"limit": 2, "offset": 4})).content)
        )
        assert page3["count"] == 1
        assert page3["has_more"] is False

        # Read windowed note chunks with max_chars=1500
        chunk1 = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (
                    await server.call_tool(
                        "read_note",
                        {"note_path": "Long/Big_Report.md", "offset_chars": 0, "max_chars": 1500},
                    )
                ).content
            )
        )
        assert chunk1["truncated"] is True
        assert chunk1["next_offset"] is not None and chunk1["next_offset"] > 0
        assert "## Section 5" in chunk1["headings"]
        assert len(chunk1["content"]) <= 1500

        chunk2 = json.loads(
            "".join(
                getattr(c, "text", "")
                for c in (
                    await server.call_tool(
                        "read_note",
                        {
                            "note_path": "Long/Big_Report.md",
                            "offset_chars": chunk1["next_offset"],
                            "max_chars": 40000,
                        },
                    )
                ).content
            )
        )
        assert chunk2["truncated"] is True
        assert chunk2["next_offset"] is None
        assert "Section 5" in chunk2["content"]


@pytest.mark.asyncio
async def test_mcp_list_trash_restore_and_frontmatter_repair(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    vault_dir.mkdir(parents=True)
    (vault_dir / "Physics").mkdir()
    (vault_dir / "Physics" / "Deleted_Note.md").write_text("# Deleted\n\nLost content.\n", encoding="utf-8")
    (vault_dir / "TempFolder").mkdir()
    (vault_dir / "TempFolder" / "_context.md").write_text("# Rules\n", encoding="utf-8")
    (vault_dir / "TempFolder" / "One.md").write_text("# One\n\nInside folder.\n", encoding="utf-8")

    # Simulate items already sitting in .trash/ (e.g. deleted from UI or a prior session)
    trash_dir = vault_dir / ".trash"
    trash_dir.mkdir()
    (vault_dir / "Physics" / "Deleted_Note.md").rename(trash_dir / "20261205_000100__Physics__Deleted_Note.md")
    (vault_dir / "TempFolder").rename(trash_dir / "20261205_000101__notebook__TempFolder")

    RagEngine(data_dir / "brain.db", LocalEmbedder(provider="hash"))

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    async with MCPServerStdio(
        name="test-vault-mcp-trash",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        def _parse(res: object) -> dict:
            return json.loads("".join(getattr(c, "text", "") for c in res.content))

        all_trash = _parse(await server.call_tool("list_trash", {}))
        assert all_trash["total_count"] == 2
        kinds = {item["kind"]: item for item in all_trash["items"]}
        assert kinds["note"]["original_path"] == "Physics/Deleted_Note.md"
        assert kinds["notebook"]["original_path"] == "TempFolder"
        assert kinds["notebook"]["notes_count"] == 1

        only_notes = _parse(await server.call_tool("list_trash", {"kind": "note"}))
        assert only_notes["total_count"] == 1
        assert only_notes["items"][0]["kind"] == "note"

        restored_note = _parse(
            await server.call_tool("restore_note", {"trash_path": kinds["note"]["trash_path"]})
        )
        assert restored_note["status"] == "restored_and_indexed"
        assert restored_note["path"] == "Physics/Deleted_Note.md"

        restored_nb = _parse(
            await server.call_tool("restore_notebook", {"trash_path": kinds["notebook"]["trash_path"]})
        )
        assert restored_nb["status"] == "restored_and_indexed"
        assert restored_nb["restored_path"] == "TempFolder"

        after_trash = _parse(await server.call_tool("list_trash", {}))
        assert after_trash["total_count"] == 0

        # Malformed ---tags: [...] on both append-create and overwrite gets cleanly repaired
        malformed_append = (
            "---tags: [физика, космология, CP-нарушение]\n"
            "---\n\n"
            "# Проблема асимметрии\n\n"
            "Текст.\n"
        )
        _parse(
            await server.call_tool(
                "write_or_update_note",
                {"note_path": "Physics/Append_Clean.md", "content": malformed_append, "mode": "append"},
            )
        )
        append_text = (vault_dir / "Physics" / "Append_Clean.md").read_text(encoding="utf-8")
        assert "---tags:" not in append_text
        assert append_text.startswith("---\n")

        _parse(
            await server.call_tool(
                "write_or_update_note",
                {"note_path": "Physics/Overwrite_Clean.md", "content": malformed_append, "mode": "overwrite"},
            )
        )
        overwrite_text = (vault_dir / "Physics" / "Overwrite_Clean.md").read_text(encoding="utf-8")
        assert "---tags:" not in overwrite_text
        assert overwrite_text.startswith("---\n")


@pytest.mark.asyncio
async def test_mcp_batch_delete_notebooks_single_confirmation(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    (vault_dir / "A").mkdir(parents=True)
    (vault_dir / "A" / "NoteA.md").write_text("# Note A\n\nAlphaToken771.\n", encoding="utf-8")
    (vault_dir / "B").mkdir(parents=True)
    (vault_dir / "B" / "NoteB.md").write_text("# Note B\n\nBetaToken882.\n", encoding="utf-8")
    (vault_dir / "EmptyNb").mkdir(parents=True)
    (vault_dir / "Unpreviewed").mkdir(parents=True)
    (vault_dir / "Unpreviewed" / "NoteU.md").write_text("# Note U\n\nKeep me.\n", encoding="utf-8")
    (vault_dir / "Parent" / "Child").mkdir(parents=True)
    (vault_dir / "Parent" / "Child" / "Deep.md").write_text("# Deep\n\nNested note.\n", encoding="utf-8")

    rag = RagEngine(data_dir / "brain.db", LocalEmbedder(provider="hash"))
    sess = rag.create_session(title="Batch Delete Notebooks")
    rag.append_message(sess["id"], "user", "Удали блокноты A, B и EmptyNb")

    env = dict(os.environ)
    env["VAULT_DIR"] = str(vault_dir)
    env["SKILLS_DIR"] = str(skills_dir)
    env["DATA_DIR"] = str(data_dir)
    env["EMBEDDING_PROVIDER"] = "hash"

    def _parse(res) -> dict:
        return json.loads("".join(getattr(c, "text", "") for c in res.content))

    async with MCPServerStdio(
        name="test-batch-delete-mcp",
        params={
            "command": sys.executable,
            "args": ["-m", "backend.mcp_server"],
            "cwd": str(ROOT_DIR),
            "env": env,
        },
        client_session_timeout_seconds=20.0,
    ) as server:
        tool_names = {t.name for t in await server.list_tools()}
        assert "batch_delete_notebooks" in tool_names

        listed = _parse(await server.call_tool("list_notes", {}))
        assert {"A", "B", "EmptyNb", "Parent", "Parent/Child", "Unpreviewed"} <= set(listed["notebooks"])

        preview = _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["A", "B", "EmptyNb"], "confirm": False},
            )
        )
        assert preview["status"] == "confirmation_required"
        assert preview["notebooks_count"] == 3
        assert preview["total_notes_count"] == 2
        assert (vault_dir / "A").is_dir()
        assert (vault_dir / "B").is_dir()
        assert (vault_dir / "EmptyNb").is_dir()

        # Same-turn confirm=True must be blocked
        same_turn = _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["A", "B", "EmptyNb"], "confirm": True},
            )
        )
        assert same_turn["status"] == "blocked_same_turn"
        assert (vault_dir / "A").is_dir()

        # Confirming on the very next turn deletes all previewed notebooks in a single call
        rag.append_message(sess["id"], "user", "Да, удаляй")
        deleted = _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["A", "B", "EmptyNb"], "confirm": True},
            )
        )
        assert deleted["status"] == "moved_to_trash"
        assert deleted["deleted_count"] == 3
        assert deleted["total_notes_count"] == 2
        assert deleted["recoverable"] is True
        assert not (vault_dir / "A").exists()
        assert not (vault_dir / "B").exists()
        assert not (vault_dir / "EmptyNb").exists()
        assert (vault_dir / "Unpreviewed").is_dir()
        for item in deleted["trashed"]:
            assert (vault_dir / item["trash_path"]).is_dir()

        search_a = _parse(await server.call_tool("search_vault", {"query": "AlphaToken771"}))
        assert search_a["hits"] == []

        # Atomic check: injecting an unpreviewed folder must block the entire batch without deleting Parent
        rag.append_message(sess["id"], "user", "Удали Parent")
        _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["Parent"], "confirm": False},
            )
        )
        rag.append_message(sess["id"], "user", "Да")
        partial_blocked = _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["Parent", "Unpreviewed"], "confirm": True},
            )
        )
        assert partial_blocked["status"] == "blocked_no_preview"
        assert "Unpreviewed" in partial_blocked["blocked_paths"]
        assert (vault_dir / "Parent").is_dir()
        assert (vault_dir / "Unpreviewed").is_dir()

        # Nested folders: Parent subsumes Parent/Child without duplicate errors
        rag.append_message(sess["id"], "user", "Удали Parent и Parent/Child")
        nested_preview = _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["Parent", "Parent/Child"], "confirm": False},
            )
        )
        assert nested_preview["status"] == "confirmation_required"
        assert nested_preview["notebooks_count"] == 1
        assert nested_preview["notebooks"][0]["path"] == "Parent"

        rag.append_message(sess["id"], "user", "Да, удали Parent")
        nested_del = _parse(
            await server.call_tool(
                "batch_delete_notebooks",
                {"folder_paths": ["Parent", "Parent/Child"], "confirm": True},
            )
        )
        assert nested_del["status"] == "moved_to_trash"
        assert nested_del["deleted_count"] == 1
        assert nested_del["errors"] == []
        assert not (vault_dir / "Parent").exists()



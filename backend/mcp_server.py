"""Standalone FastMCP / MCPServer (`vault-mcp`) exposing Vault, RAG, Graph, and Skills tools."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any

from mcp.server.mcpserver import MCPServer

from backend.config import Settings
from backend.rag import LocalEmbedder, RagEngine
from backend.skills import SkillRegistry
from backend.vault import (
    VaultManager,
    dump_frontmatter,
    format_model_badge,
    normalize_tags,
    parse_frontmatter,
)

_SETTINGS = Settings()
_VAULT = VaultManager(_SETTINGS.vault_dir)
_EMBEDDER = LocalEmbedder(
    provider=_SETTINGS.embedding_provider,
    model_name=_SETTINGS.embedding_model,
)
_RAG = RagEngine(_SETTINGS.db_path, _EMBEDDER)
_SKILLS = SkillRegistry(_SETTINGS.skills_dir)

mcp = MCPServer(
    name="synapse-vault-mcp",
    instructions=(
        "Local Obsidian 2.0 Knowledge Vault MCP server. "
        "Search notes with hybrid RAG, read full Markdown notes and backlinks, "
        "save new insights back to the vault, and load specialized skills."
    ),
)


def _current_author_model() -> str | None:
    """Return normalized active LLM model name for the current turn, or None."""
    info = _RAG.get_active_model()
    clean = format_model_badge(info.get("model"))
    return clean or None


@mcp.tool()
def list_notes(
    folder: Annotated[str, "Optional subfolder prefix to filter notes, e.g. 'Robotics'"] = "",
) -> str:
    """List notes in the local Markdown vault with titles, tags, and word counts."""
    notes = _VAULT.list_notes(include_context=False)
    prefix = folder.strip().strip("/").lower()
    if prefix:
        notes = [n for n in notes if n["folder"].lower().startswith(prefix)]
    summary = [
        {
            "path": n["path"],
            "title": n["title"],
            "folder": n["folder"],
            "tags": n["tags"],
            "word_count": n["word_count"],
        }
        for n in notes
    ]
    return json.dumps({"count": len(summary), "notes": summary}, ensure_ascii=False, indent=2)


@mcp.tool()
def search_vault(
    query: Annotated[str, "Search query in Russian/English; supports #tag and '#tag query' filtering"],
    scope_paths: Annotated[list[str], "Optional list of note paths to prioritize or restrict"] = [],
    scope_only: Annotated[bool, "If true, restrict results strictly to scope_paths"] = False,
    top_k: Annotated[int, "Maximum number of chunks to return (1-12)"] = 6,
) -> str:
    """Search across notes and imported long chats using hybrid semantic + FTS5 RAG."""
    k = max(1, min(int(top_k), 12))
    # Ensure index reflects any manual disk edits
    _RAG.sync_vault(_VAULT)
    hits = _RAG.search(query=query, top_k=k, scope_paths=scope_paths or None, scope_only=scope_only)
    return json.dumps({"query": query, "hits": hits}, ensure_ascii=False, indent=2)


@mcp.tool()
def read_note(
    note_path: Annotated[str, "Relative path of the note inside vault, e.g. 'Robotics/Humanoid_Actuators_Chat.md'"],
) -> str:
    """Read the full Markdown content, tags, outgoing links, and backlinks of a note."""
    try:
        note = _VAULT.read_note(note_path)
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)
    payload = {
        "path": note["path"],
        "title": note["title"],
        "tags": note["tags"],
        "author_model": note.get("author_model"),
        "outgoing_links": note["outgoing_links"],
        "backlinks": note["backlinks"],
        "content": note["content"],
    }
    return json.dumps(payload, ensure_ascii=False, indent=2)


@mcp.tool()
def get_note_connections(
    note_path: Annotated[str, "Relative path of the note to inspect connections for"],
) -> str:
    """Get outgoing [[wikilinks]], incoming backlinks, and semantically bridged notes."""
    try:
        note = _VAULT.read_note(note_path)
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)

    _RAG.sync_vault(_VAULT)
    _, edges = _VAULT.build_wikilink_graph()
    existing = {(e["source"], e["target"]) for e in edges}
    bridges = [
        b
        for b in _RAG.get_semantic_bridges(existing_pairs=existing, threshold=0.35, max_per_note=4)
        if b["source"] == note["path"] or b["target"] == note["path"]
    ]
    return json.dumps(
        {
            "path": note["path"],
            "title": note["title"],
            "outgoing_links": note["outgoing_links"],
            "backlinks": note["backlinks"],
            "semantic_bridges": bridges,
        },
        ensure_ascii=False,
        indent=2,
    )


@mcp.tool()
def write_or_update_note(
    note_path: Annotated[str, "Relative path inside vault, e.g. 'Inbox/Chip_Takeaways.md'"],
    content: Annotated[str, "Markdown content to write or append; may include [[wikilinks]]"],
    mode: Annotated[str, "'append' to add a thought/section, or 'overwrite' to replace the whole file"] = "append",
    heading: Annotated[str, "Optional section heading when appending"] = "",
    tags: Annotated[list[str], "Optional tags if creating a new note"] = [],
) -> str:
    """Create or update a Markdown note in the vault and immediately re-index it in RAG."""
    try:
        note_name = Path(note_path.strip().replace("\\", "/")).name.lower()
        if note_name.startswith("_context"):
            return json.dumps(
                {"error": "Для изменения правил блокнота используй инструмент update_notebook_context_rule."},
                ensure_ascii=False,
            )
        mode_norm = mode.strip().lower()
        if mode_norm not in ("append", "overwrite", "replace"):
            return json.dumps(
                {"error": f"Unsupported mode: {mode!r}. Use 'append' or 'overwrite'."},
                ensure_ascii=False,
            )
        author_model = _current_author_model()
        if mode_norm in ("overwrite", "replace"):
            fm, body = parse_frontmatter(content)
            changed = False
            if tags and not normalize_tags(fm.get("tags")):
                clean_tags = normalize_tags(tags)
                if clean_tags:
                    fm["tags"] = clean_tags
                    changed = True
            if author_model:
                fm["author_model"] = author_model
                changed = True
            if changed:
                content = dump_frontmatter(fm, body)
            note = _VAULT.write_note(note_path, content)
        else:
            note = _VAULT.append_to_note(
                note_path,
                content,
                heading=heading or None,
                tags=tags or None,
                author_model=author_model,
            )
        _RAG.sync_single_note(_VAULT, note["path"])
        return json.dumps(
            {
                "status": "saved_and_indexed",
                "path": note["path"],
                "title": note["title"],
                "word_count": note["word_count"],
            },
            ensure_ascii=False,
            indent=2,
        )
    except ValueError as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def batch_update_tags(
    updates: Annotated[
        list[dict[str, Any]],
        "List of {'note_path': 'Folder/Note.md', 'tags': ['tag1', 'tag2']} objects to update in a single call",
    ],
    mode: Annotated[str, "'replace' (default), 'add', or 'remove'"] = "replace",
) -> str:
    """Batch-update YAML frontmatter tags across one or many notes without rewriting note bodies."""
    raw_updates: Any = updates
    if isinstance(raw_updates, str):
        try:
            raw_updates = json.loads(raw_updates)
        except Exception as exc:
            return json.dumps({"status": "error", "error": f"Invalid updates JSON: {exc}"}, ensure_ascii=False)

    if not isinstance(raw_updates, list):
        return json.dumps({"status": "error", "error": "'updates' must be a list of objects."}, ensure_ascii=False)

    updated: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    for idx, item in enumerate(raw_updates):
        if not isinstance(item, dict):
            errors.append({"note_path": f"[{idx}]", "error": "Entry must be an object with note_path and tags."})
            continue
        rel_path = str(item.get("note_path") or item.get("path") or "").strip()
        raw_tags = item.get("tags")
        if not rel_path:
            errors.append({"note_path": f"[{idx}]", "error": "Missing 'note_path'."})
            continue
        if raw_tags is None:
            item_tags: list[str] = []
        elif isinstance(raw_tags, list):
            item_tags = [str(t) for t in raw_tags]
        elif isinstance(raw_tags, str):
            item_tags = [raw_tags]
        else:
            errors.append({"note_path": rel_path, "error": "'tags' must be a list of strings."})
            continue

        try:
            note = _VAULT.update_note_tags(rel_path, item_tags, mode=mode)
            updated.append({"path": note["path"], "tags": note["tags"]})
        except (FileNotFoundError, ValueError) as exc:
            errors.append({"note_path": rel_path, "error": str(exc)})

    if updated:
        _RAG.sync_vault(_VAULT)

    payload: dict[str, Any] = {
        "status": "tags_updated" if updated else "error",
        "updated_count": len(updated),
        "updated": updated,
        "errors": errors,
    }
    if not updated:
        payload["error"] = errors[0]["error"] if errors else "No notes were updated."
    return json.dumps(payload, ensure_ascii=False, indent=2)


@mcp.tool()
def save_chat_message_to_note(
    note_path: Annotated[str, "Relative path inside vault, e.g. 'Economics/History_of_Money.md'"],
    session_id: Annotated[str, "Current chat session ID"] = "",
    message_id: Annotated[int, "Specific assistant msg_id from history (0 = latest long assistant message in session)"] = 0,
    mode: Annotated[str, "'overwrite' to save full message cleanly, or 'append' to add to existing note"] = "overwrite",
    heading: Annotated[str, "Optional section heading when mode is 'append'"] = "",
    tags: Annotated[list[str], "Optional tags for frontmatter"] = [],
) -> str:
    """Save an already-generated assistant message/report verbatim from chat history into a Markdown note without re-typing it."""
    msg = (
        _RAG.get_message_by_id(message_id)
        if int(message_id) > 0
        else _RAG.get_latest_assistant_message(session_id, min_chars=400)
    )
    if not msg:
        return json.dumps(
            {"error": "No matching assistant message found in chat history."},
            ensure_ascii=False,
        )
    if (msg.get("meta") or {}).get("error"):
        return json.dumps(
            {"error": "Cannot save an error message to the vault."},
            ensure_ascii=False,
        )

    msg_meta = msg.get("meta") or {}
    author_model = format_model_badge(msg_meta.get("model")) or _current_author_model()
    raw_content = str(msg["content"]).strip()
    try:
        if mode == "append":
            note = _VAULT.append_to_note(
                note_path,
                raw_content,
                heading=heading or None,
                tags=tags or None,
                author_model=author_model,
            )
        else:
            fm, body = parse_frontmatter(raw_content)
            if fm:
                if author_model:
                    fm["author_model"] = author_model
                body_nl = body if body.endswith("\n") else f"{body}\n"
                final_md = dump_frontmatter(fm, body_nl)
            else:
                stem_title = Path(note_path).stem.replace("_", " ")
                first_h1 = next(
                    (line[2:].strip() for line in body.splitlines() if line.startswith("# ")),
                    "",
                )
                meta_fm: dict[str, object] = {
                    "title": first_h1 or stem_title,
                    "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                }
                if tags:
                    meta_fm["tags"] = tags
                if author_model:
                    meta_fm["author_model"] = author_model
                final_md = dump_frontmatter(meta_fm, f"{body}\n")
            note = _VAULT.write_note(note_path, final_md)

        _RAG.sync_single_note(_VAULT, note["path"])
        return json.dumps(
            {
                "status": "saved_and_indexed",
                "path": note["path"],
                "title": note["title"],
                "word_count": note["word_count"],
                "source_message_id": msg["id"],
            },
            ensure_ascii=False,
            indent=2,
        )
    except ValueError as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def delete_note(
    note_path: Annotated[str, "Exact relative path of a single note inside vault, e.g. 'Inbox/Draft.md'"],
    confirm: Annotated[bool, "Must be True ONLY after the user explicitly confirmed deleting this specific note"] = False,
) -> str:
    """Safely move a single note to vault/.trash/ (two-step: preview with confirm=False first, delete only with confirm=True)."""
    if "*" in note_path or "?" in note_path:
        return json.dumps(
            {"error": "Wildcards are not allowed. Specify an exact single note_path."},
            ensure_ascii=False,
        )
    if Path(note_path.strip()).name.startswith("_context"):
        return json.dumps(
            {"error": "Deleting _context.md notebook rules is blocked for safety."},
            ensure_ascii=False,
        )
    try:
        note = _VAULT.read_note(note_path)
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)

    latest_user = _RAG.get_latest_user_message()
    current_user_msg_id = int(latest_user["id"])
    current_session_id = str(latest_user["session_id"] or "")

    if not confirm:
        _RAG.set_pending_delete(note["path"], current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "confirmation_required",
                "path": note["path"],
                "title": note["title"],
                "word_count": note["word_count"],
                "backlinks_count": len(note["backlinks"]),
                "hint": (
                    "STOP HERE. Do NOT call delete_note again in this turn. "
                    "Show this note to the user and wait for their NEXT message confirming deletion."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    pending_info = _RAG.get_pending_delete_info(note["path"])
    if pending_info is None:
        _RAG.set_pending_delete(note["path"], current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "blocked_no_preview",
                "path": note["path"],
                "title": note["title"],
                "word_count": note["word_count"],
                "backlinks_count": len(note["backlinks"]),
                "error": (
                    "Deletion blocked: you must preview the note and ask the user to "
                    "confirm in their NEXT message before deleting."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    pending_id = int(pending_info["msg_id"])
    pending_session = str(pending_info.get("session_id") or "")
    if pending_session and current_session_id and pending_session != current_session_id:
        _RAG.set_pending_delete(note["path"], current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "blocked_no_preview",
                "path": note["path"],
                "title": note["title"],
                "word_count": note["word_count"],
                "backlinks_count": len(note["backlinks"]),
                "error": (
                    "Deletion blocked: pending confirmation belonged to a different chat session. "
                    "Preview again and wait for confirmation in this chat."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    if current_user_msg_id <= pending_id:
        return json.dumps(
            {
                "status": "blocked_same_turn",
                "path": note["path"],
                "error": (
                    "Deletion blocked: cannot confirm in the same turn. Stop calling tools, "
                    "ask the user to confirm, and wait for their NEXT message."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    if current_session_id and _RAG.count_user_messages_after(current_session_id, pending_id) > 1:
        _RAG.set_pending_delete(note["path"], current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "blocked_no_preview",
                "path": note["path"],
                "title": note["title"],
                "word_count": note["word_count"],
                "backlinks_count": len(note["backlinks"]),
                "error": (
                    "Deletion blocked: confirmation expired after subsequent turns. "
                    "Ask the user to confirm again before deleting."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    try:
        trashed = _VAULT.trash_note(note["path"])
        _RAG.clear_pending_delete(note["path"])
        _RAG.sync_single_note(_VAULT, note["path"])
        return json.dumps(
            {
                "status": "moved_to_trash",
                "original_path": trashed["original_path"],
                "trash_path": trashed["trash_path"],
                "recoverable": True,
            },
            ensure_ascii=False,
            indent=2,
        )
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def restore_note(
    trash_path: Annotated[str, "Path inside .trash/ returned by delete_note"],
    target_path: Annotated[str, "Optional custom restore path inside vault"] = "",
) -> str:
    """Restore a soft-deleted note from vault/.trash/ and re-index it in RAG."""
    try:
        restored = _VAULT.restore_note(trash_path, target_path=target_path or None)
        _RAG.sync_single_note(_VAULT, restored["path"])
        return json.dumps(
            {
                "status": "restored_and_indexed",
                "path": restored["path"],
                "title": restored["title"],
            },
            ensure_ascii=False,
            indent=2,
        )
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def create_notebook(
    folder_path: Annotated[str, "Relative notebook folder path inside vault, e.g. 'Macroeconomics' or 'Projects/AI'"],
    instructions: Annotated[str, "Optional initial rules/instructions saved into the notebook's _context.md"] = "",
) -> str:
    """Create a new notebook (folder) inside the vault and optionally initialize _context.md rules."""
    try:
        created = _VAULT.create_notebook(folder_path, instructions=instructions)
        return json.dumps(
            {
                "status": "notebook_ready",
                **created,
            },
            ensure_ascii=False,
            indent=2,
        )
    except ValueError as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def delete_notebook(
    folder_path: Annotated[str, "Exact relative notebook folder path inside vault, e.g. 'Drafts'"],
    confirm: Annotated[bool, "Must be True ONLY after the user explicitly confirmed deleting this notebook"] = False,
) -> str:
    """Safely move a notebook folder to vault/.trash/ (two-step: preview with confirm=False first, delete only with confirm=True)."""
    if "*" in folder_path or "?" in folder_path:
        return json.dumps(
            {"error": "Wildcards are not allowed. Specify an exact notebook folder_path."},
            ensure_ascii=False,
        )
    try:
        info = _VAULT.inspect_notebook(folder_path)
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)

    pending_key = f"notebook:{info['path']}"
    latest_user = _RAG.get_latest_user_message()
    current_user_msg_id = int(latest_user["id"])
    current_session_id = str(latest_user["session_id"] or "")

    if not confirm:
        _RAG.set_pending_delete(pending_key, current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "confirmation_required",
                "path": info["path"],
                "notes_count": info["notes_count"],
                "notes_preview": info["notes"][:15],
                "has_context": info["has_context"],
                "hint": (
                    "STOP HERE. Do NOT call delete_notebook again in this turn. "
                    "Show the user this notebook and the count/list of notes inside, and wait for their NEXT message confirming deletion."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    pending_info = _RAG.get_pending_delete_info(pending_key)
    if pending_info is None:
        _RAG.set_pending_delete(pending_key, current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "blocked_no_preview",
                "path": info["path"],
                "notes_count": info["notes_count"],
                "notes_preview": info["notes"][:15],
                "has_context": info["has_context"],
                "error": (
                    "Deletion blocked: you must preview the notebook and ask the user to "
                    "confirm in their NEXT message before deleting."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    pending_id = int(pending_info["msg_id"])
    pending_session = str(pending_info.get("session_id") or "")
    if pending_session and current_session_id and pending_session != current_session_id:
        _RAG.set_pending_delete(pending_key, current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "blocked_no_preview",
                "path": info["path"],
                "notes_count": info["notes_count"],
                "notes_preview": info["notes"][:15],
                "has_context": info["has_context"],
                "error": (
                    "Deletion blocked: pending confirmation belonged to a different chat session. "
                    "Preview again and wait for confirmation in this chat."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    if current_user_msg_id <= pending_id:
        return json.dumps(
            {
                "status": "blocked_same_turn",
                "path": info["path"],
                "error": (
                    "Deletion blocked: cannot confirm in the same turn. Stop calling tools, "
                    "ask the user to confirm, and wait for their NEXT message."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    if current_session_id and _RAG.count_user_messages_after(current_session_id, pending_id) > 1:
        _RAG.set_pending_delete(pending_key, current_user_msg_id, current_session_id)
        return json.dumps(
            {
                "status": "blocked_no_preview",
                "path": info["path"],
                "notes_count": info["notes_count"],
                "notes_preview": info["notes"][:15],
                "has_context": info["has_context"],
                "error": (
                    "Deletion blocked: confirmation expired after subsequent turns. "
                    "Ask the user to confirm again before deleting."
                ),
            },
            ensure_ascii=False,
            indent=2,
        )

    try:
        trashed = _VAULT.trash_notebook(info["path"])
        _RAG.clear_pending_delete(pending_key)
        _RAG.sync_vault(_VAULT)
        return json.dumps(
            {
                "status": "moved_to_trash",
                "original_path": trashed["original_path"],
                "trash_path": trashed["trash_path"],
                "notes_count": trashed["notes_count"],
                "recoverable": True,
            },
            ensure_ascii=False,
            indent=2,
        )
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def restore_notebook(
    trash_path: Annotated[str, "Path inside .trash/ returned by delete_notebook"],
    target_path: Annotated[str, "Optional custom restore folder path inside vault"] = "",
) -> str:
    """Restore a soft-deleted notebook folder from vault/.trash/ and re-index its notes in RAG."""
    try:
        restored = _VAULT.restore_notebook(trash_path, target_path=target_path or None)
        _RAG.sync_vault(_VAULT)
        return json.dumps(
            {
                "status": "restored_and_indexed",
                **restored,
            },
            ensure_ascii=False,
            indent=2,
        )
    except (FileNotFoundError, ValueError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def update_notebook_context_rule(
    target_path: Annotated[str, "Folder or note path whose notebook _context.md should remember this rule"],
    rule: Annotated[str, "Persistent instruction/specialization rule for future conversations in this notebook"],
) -> str:
    """Persist a user preference or analytical rule into the notebook's _context.md."""
    try:
        ctx_note = _VAULT.update_notebook_context_rule(target_path, rule)
        return json.dumps(
            {
                "status": "context_rule_saved",
                "context_file": ctx_note["path"],
                "content": ctx_note["content"],
            },
            ensure_ascii=False,
            indent=2,
        )
    except ValueError as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def list_skills() -> str:
    """List available domain and analytical skills in skills/*.md."""
    items = [
        {
            "id": sk.id,
            "name": sk.name,
            "description": sk.description,
            "folders": sk.folders,
        }
        for sk in _SKILLS.list_skills()
    ]
    return json.dumps({"skills": items}, ensure_ascii=False, indent=2)


@mcp.tool()
def get_skill_instructions(
    skill_id: Annotated[str, "Skill ID to load, e.g. 'geopolitics', 'economics', 'robotics-it', 'synthesis-critic'"],
) -> str:
    """Load full instructions of a specialized skill mid-conversation when the user shifts perspectives."""
    sk = _SKILLS.get_skill(skill_id)
    if not sk:
        return json.dumps({"error": f"Unknown skill: {skill_id}"}, ensure_ascii=False)
    return json.dumps(
        {
            "id": sk.id,
            "name": sk.name,
            "description": sk.description,
            "instructions": sk.instructions,
        },
        ensure_ascii=False,
        indent=2,
    )


@mcp.tool()
def save_role(
    name: Annotated[str, "Название роли на языке пользователя, например 'Строгий научный рецензент'"],
    instructions: Annotated[str, "Подробные markdown-инструкции (системный промпт роли): методика анализа, критерии, стиль ответа"],
    description: Annotated[str, "Краткое описание (1–2 предложения) для списка ролей в интерфейсе"] = "",
    icon: Annotated[str, "Иконка: sparkles, brain, book-open, code, cpu, trending-up, globe, git-branch, compass, scale, pen-tool или microscope"] = "sparkles",
    folders: Annotated[list[str] | None, "Необязательный список папок/блокнотов (в нижнем регистре), где роль включается автоматически"] = None,
    keywords: Annotated[list[str] | None, "Необязательный список ключевых слов для автоподбора"] = None,
    role_id: Annotated[str, "ID существующей роли для обновления (или оставь пустым при создании новой)"] = "",
) -> str:
    """Create a new custom agent role (skills/*.md) or update an existing role by role_id."""
    clean_id = role_id.strip()
    existing_sk = _SKILLS.get_skill(clean_id) if clean_id else None
    if existing_sk and existing_sk.is_fallback:
        return json.dumps(
            {
                "error": (
                    "Базовую роль нельзя изменять через инструмент агента. "
                    "Отредактируйте её вручную в настройках ролей."
                )
            },
            ensure_ascii=False,
        )
    exists = existing_sk is not None
    try:
        sk = _SKILLS.save_skill(
            name=name,
            instructions=instructions,
            description=description,
            icon=icon,
            folders=folders or [],
            keywords=keywords or [],
            skill_id=clean_id or None,
            must_exist=exists,
        )
        return json.dumps(
            {
                "status": "role_updated" if exists else "role_created",
                "id": sk.id,
                "name": sk.name,
                "icon": sk.icon,
                "description": sk.description,
                "folders": sk.folders,
                "keywords": sk.keywords,
                "path": sk.path,
            },
            ensure_ascii=False,
            indent=2,
        )
    except (ValueError, FileNotFoundError) as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)


@mcp.tool()
def delete_role(
    role_id: Annotated[str, "ID кастомной роли для удаления"],
) -> str:
    """Delete a custom agent role file from skills/ (fallback roles cannot be deleted)."""
    try:
        deleted = _SKILLS.delete_skill(role_id)
    except ValueError as exc:
        return json.dumps({"error": str(exc)}, ensure_ascii=False)
    if not deleted:
        return json.dumps({"error": f"Роль не найдена: {role_id}"}, ensure_ascii=False)
    return json.dumps({"status": "role_deleted", "id": role_id}, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    transport = os.getenv("MCP_TRANSPORT", "stdio").strip().lower()
    if transport in ("sse", "streamable-http"):
        mcp.run(transport=transport)  # type: ignore[arg-type]
    else:
        mcp.run(transport="stdio")

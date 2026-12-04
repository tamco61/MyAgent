"""SQLite-backed chat session, message, metadata, and pending-delete confirmation store."""

from __future__ import annotations

import json
import sqlite3
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any


class SessionStore:
    """Persistent SQLite storage for chat sessions, messages, metadata, and delete confirmations."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=15000")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    active_notes_json TEXT NOT NULL DEFAULT '[]',
                    notebook TEXT NOT NULL DEFAULT '',
                    summary TEXT NOT NULL DEFAULT '',
                    summary_until_msg_id INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    meta_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, id);
                """
            )
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(chat_sessions)").fetchall()}
            if "notebook" not in cols:
                conn.execute("ALTER TABLE chat_sessions ADD COLUMN notebook TEXT NOT NULL DEFAULT ''")
            if "summary" not in cols:
                conn.execute("ALTER TABLE chat_sessions ADD COLUMN summary TEXT NOT NULL DEFAULT ''")
            if "summary_until_msg_id" not in cols:
                conn.execute(
                    "ALTER TABLE chat_sessions ADD COLUMN summary_until_msg_id INTEGER NOT NULL DEFAULT 0"
                )

    def _get_meta(self, conn: sqlite3.Connection, key: str) -> str | None:
        row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None

    def _set_meta(self, conn: sqlite3.Connection, key: str, value: str) -> None:
        conn.execute(
            "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, value),
        )

    def create_session(
        self,
        title: str = "Новый диалог",
        active_notes: list[str] | None = None,
        notebook: str = "",
    ) -> dict[str, Any]:
        sid = str(uuid.uuid4())[:12]
        now = time.time()
        notes_json = json.dumps(active_notes or [], ensure_ascii=False)
        nb = notebook.strip().strip("/").replace("\\", "/")
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO chat_sessions(id, title, created_at, updated_at, active_notes_json, notebook)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (sid, title, now, now, notes_json, nb),
            )
        return {
            "id": sid,
            "title": title,
            "created_at": now,
            "updated_at": now,
            "active_notes": active_notes or [],
            "notebook": nb,
            "message_count": 0,
        }

    def list_sessions(self, limit: int = 50, notebook: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if notebook is not None:
                nb = notebook.strip().strip("/").replace("\\", "/")
                rows = conn.execute(
                    """
                    SELECT s.id, s.title, s.created_at, s.updated_at, s.active_notes_json, s.notebook,
                           (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
                    FROM chat_sessions s
                    WHERE s.notebook = ?
                    ORDER BY s.updated_at DESC
                    LIMIT ?
                    """,
                    (nb, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT s.id, s.title, s.created_at, s.updated_at, s.active_notes_json, s.notebook,
                           (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
                    FROM chat_sessions s
                    ORDER BY s.updated_at DESC
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
                "active_notes": json.loads(r["active_notes_json"] or "[]"),
                "notebook": r["notebook"] or "",
                "message_count": int(r["message_count"]),
            }
            for r in rows
        ]

    def update_session(
        self,
        session_id: str,
        title: str | None = None,
        notebook: str | None = None,
    ) -> dict[str, Any] | None:
        now = time.time()
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT s.id, s.title, s.created_at, s.updated_at, s.active_notes_json, s.notebook,
                       (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
                FROM chat_sessions s
                WHERE s.id = ?
                """,
                (session_id,),
            ).fetchone()
            if not row:
                return None

            new_title = title.strip() if (title is not None and title.strip()) else row["title"]
            new_nb = (
                notebook.strip().strip("/").replace("\\", "/")
                if notebook is not None
                else (row["notebook"] or "")
            )
            conn.execute(
                "UPDATE chat_sessions SET title = ?, notebook = ?, updated_at = ? WHERE id = ?",
                (new_title, new_nb, now, session_id),
            )
        return {
            "id": row["id"],
            "title": new_title,
            "created_at": row["created_at"],
            "updated_at": now,
            "active_notes": json.loads(row["active_notes_json"] or "[]"),
            "notebook": new_nb,
            "message_count": int(row["message_count"]),
        }

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, title, created_at, updated_at, active_notes_json, notebook,
                       summary, summary_until_msg_id
                FROM chat_sessions
                WHERE id = ?
                """,
                (session_id,),
            ).fetchone()
        if not row:
            return None
        return {
            "id": row["id"],
            "title": row["title"],
            "notebook": row["notebook"] or "",
            "active_notes": json.loads(row["active_notes_json"] or "[]"),
            "summary": row["summary"] or "",
            "summary_until_msg_id": int(row["summary_until_msg_id"] or 0),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def update_session_summary(self, session_id: str, summary: str, until_msg_id: int) -> None:
        """Persist incremental rolling summary and covered message boundary for a chat session."""
        with self._connect() as conn:
            conn.execute(
                "UPDATE chat_sessions SET summary = ?, summary_until_msg_id = ? WHERE id = ?",
                (summary.strip(), int(until_msg_id), session_id),
            )

    def get_session_messages(self, session_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, session_id, role, content, meta_json, created_at
                FROM chat_messages
                WHERE session_id = ?
                ORDER BY id ASC
                """,
                (session_id,),
            ).fetchall()
        return [
            {
                "id": int(r["id"]),
                "session_id": r["session_id"],
                "role": r["role"],
                "content": r["content"],
                "meta": json.loads(r["meta_json"] or "{}"),
                "created_at": r["created_at"],
            }
            for r in rows
        ]

    def append_message(
        self,
        session_id: str,
        role: str,
        content: str,
        meta: dict[str, Any] | None = None,
        auto_title_from_first_user: bool = True,
    ) -> dict[str, Any]:
        now = time.time()
        meta_json = json.dumps(meta or {}, ensure_ascii=False)
        with self._connect() as conn:
            exists = conn.execute("SELECT id, title FROM chat_sessions WHERE id = ?", (session_id,)).fetchone()
            if not exists:
                conn.execute(
                    "INSERT INTO chat_sessions(id, title, created_at, updated_at, active_notes_json) VALUES (?, ?, ?, ?, '[]')",
                    (session_id, "Новый диалог", now, now),
                )
            cur = conn.execute(
                """
                INSERT INTO chat_messages(session_id, role, content, meta_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (session_id, role, content, meta_json, now),
            )
            msg_id = int(cur.lastrowid)

            new_title = None
            if auto_title_from_first_user and role == "user":
                cnt = conn.execute(
                    "SELECT COUNT(*) AS c FROM chat_messages WHERE session_id = ? AND role = 'user'",
                    (session_id,),
                ).fetchone()["c"]
                if cnt == 1:
                    clean = " ".join(content.strip().split())
                    new_title = (clean[:52] + "…") if len(clean) > 52 else clean
            if new_title:
                conn.execute(
                    "UPDATE chat_sessions SET updated_at = ?, title = ? WHERE id = ?",
                    (now, new_title, session_id),
                )
            else:
                conn.execute("UPDATE chat_sessions SET updated_at = ? WHERE id = ?", (now, session_id))

        return {
            "id": msg_id,
            "session_id": session_id,
            "role": role,
            "content": content,
            "meta": meta or {},
            "created_at": now,
        }

    def delete_session(self, session_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
            return cur.rowcount > 0

    def get_message_by_id(self, message_id: int) -> dict[str, Any] | None:
        """Fetch a single stored chat message by primary key ID."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, session_id, role, content, meta_json, created_at
                FROM chat_messages
                WHERE id = ?
                """,
                (int(message_id),),
            ).fetchone()
        if not row:
            return None
        return {
            "id": int(row["id"]),
            "session_id": row["session_id"],
            "role": row["role"],
            "content": row["content"],
            "meta": json.loads(row["meta_json"] or "{}"),
            "created_at": row["created_at"],
        }

    def get_latest_assistant_message(self, session_id: str, min_chars: int = 0) -> dict[str, Any] | None:
        """Return latest non-error assistant message in session, preferring length >= min_chars."""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, session_id, role, content, meta_json, created_at
                FROM chat_messages
                WHERE session_id = ? AND role = 'assistant'
                ORDER BY id DESC
                """,
                (session_id,),
            ).fetchall()

        fallback: dict[str, Any] | None = None
        for r in rows:
            meta = json.loads(r["meta_json"] or "{}")
            if meta.get("error"):
                continue
            item = {
                "id": int(r["id"]),
                "session_id": r["session_id"],
                "role": r["role"],
                "content": r["content"],
                "meta": meta,
                "created_at": r["created_at"],
            }
            if fallback is None:
                fallback = item
            if len(item["content"]) >= min_chars:
                return item
        return fallback

    def get_latest_user_message(self) -> dict[str, Any]:
        """Return {'id', 'session_id'} of the latest stored user message (0 / '' if none)."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, session_id FROM chat_messages WHERE role = 'user' ORDER BY id DESC LIMIT 1"
            ).fetchone()
        if not row:
            return {"id": 0, "session_id": ""}
        return {"id": int(row["id"]), "session_id": str(row["session_id"] or "")}

    def get_latest_user_message_id(self) -> int:
        """Return the highest stored user message ID across chat_messages (0 if none)."""
        return int(self.get_latest_user_message()["id"])

    def count_user_messages_after(self, session_id: str, after_msg_id: int) -> int:
        """Count user messages in the given session posted strictly after after_msg_id."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM chat_messages WHERE session_id = ? AND role = 'user' AND id > ?",
                (session_id, int(after_msg_id)),
            ).fetchone()
        return int(row["cnt"]) if row else 0

    def set_pending_delete(self, note_path: str, user_msg_id: int, session_id: str = "") -> None:
        """Record the user message ID, session_id, and timestamp at which deletion preview was requested."""
        payload = json.dumps({"msg_id": int(user_msg_id), "session_id": session_id, "ts": time.time()})
        with self._connect() as conn:
            self._set_meta(conn, f"pending_delete:{note_path}", payload)

    def get_pending_delete_info(
        self, note_path: str, ttl_seconds: float = 600.0
    ) -> dict[str, Any] | None:
        """Return pending delete info dict {'msg_id', 'session_id', 'ts'} or None if missing/expired."""
        with self._connect() as conn:
            val = self._get_meta(conn, f"pending_delete:{note_path}")
        if val is None:
            return None
        try:
            parsed = json.loads(val)
            if isinstance(parsed, dict) and "msg_id" in parsed:
                ts = float(parsed.get("ts") or 0.0)
                if ts > 0 and (time.time() - ts) > ttl_seconds:
                    self.clear_pending_delete(note_path)
                    return None
                return {
                    "msg_id": int(parsed["msg_id"]),
                    "session_id": str(parsed.get("session_id") or ""),
                    "ts": ts,
                }
        except (ValueError, TypeError):
            pass
        try:
            return {"msg_id": int(val), "session_id": "", "ts": 0.0}
        except ValueError:
            return None

    def get_pending_delete(self, note_path: str) -> int | None:
        """Return stored user message ID for a pending delete preview, or None."""
        info = self.get_pending_delete_info(note_path)
        return int(info["msg_id"]) if info else None

    def clear_pending_delete(self, note_path: str) -> None:
        """Remove pending delete confirmation marker for a note."""
        with self._connect() as conn:
            conn.execute("DELETE FROM meta WHERE key = ?", (f"pending_delete:{note_path}",))

    def set_active_model(self, provider: str, model: str) -> None:
        """Persist active provider/model for the current turn so MCP subprocesses can attribute notes."""
        payload = json.dumps(
            {"provider": str(provider or "").strip(), "model": str(model or "").strip()},
            ensure_ascii=False,
        )
        with self._connect() as conn:
            self._set_meta(conn, "active_turn_model", payload)

    def get_active_model(self) -> dict[str, str]:
        """Read active provider/model recorded for the current agent turn."""
        with self._connect() as conn:
            val = self._get_meta(conn, "active_turn_model")
        if not val:
            return {"provider": "", "model": ""}
        try:
            parsed = json.loads(val)
            if isinstance(parsed, dict):
                return {
                    "provider": str(parsed.get("provider") or "").strip(),
                    "model": str(parsed.get("model") or "").strip(),
                }
        except (ValueError, TypeError):
            pass
        return {"provider": "", "model": ""}

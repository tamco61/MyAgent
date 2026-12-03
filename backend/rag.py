"""Hybrid RAG engine (SQLite FTS5 + local vector embeddings + RRF) and chat session storage."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import numpy as np

from backend.vault import VaultManager, extract_tags, extract_title, parse_frontmatter

HEADING_RE = re.compile(r"^(#{1,4})\s+(.+)$")
TOKEN_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9_]{2,}", re.UNICODE)
TAG_QUERY_RE = re.compile(r'(?:^|\s)#(?:"([^"]+)"|([A-Za-zА-Яа-яЁё0-9_/-]+))', re.UNICODE)
CYRILLIC_TOKEN_RE = re.compile(r"^[а-яё]+$")
RU_INFLECTION_ENDINGS = frozenset("аеёийоуыьэюя")

HASH_DIM = 384
CHUNKER_VERSION = "v2"


def _normalize_vec(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-12:
        return vec.astype(np.float32)
    return (vec / norm).astype(np.float32)


def _hash_embed(text: str, dim: int = HASH_DIM) -> np.ndarray:
    """Deterministic multilingual word + char-ngram hashed embedding (offline fallback)."""
    vec = np.zeros(dim, dtype=np.float32)
    tokens = TOKEN_RE.findall(text.lower())
    if not tokens:
        return vec
    for tok in tokens:
        # Word feature + character 3/4-grams for Russian/English morphology resilience
        features = [f"w:{tok}"]
        if len(tok) >= 4:
            for i in range(len(tok) - 2):
                features.append(f"c3:{tok[i : i + 3]}")
        for feat in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            h = int.from_bytes(digest[:4], "little")
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[h % dim] += sign * (1.2 if feat.startswith("w:") else 0.45)
    return _normalize_vec(vec)


class LocalEmbedder:
    """Embedding abstraction supporting FastEmbed (ONNX), Ollama, and deterministic offline hash."""

    def __init__(self, provider: str = "auto", model_name: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2") -> None:
        self.requested_provider = provider
        self.model_name = model_name
        self.active_backend: str = "hash"
        self.signature: str = f"hash:v1:{HASH_DIM}"
        self._fastembed_model: Any = None
        self._initialized = False

    def _ensure_init(self) -> None:
        if self._initialized:
            return
        self._initialized = True
        if self.requested_provider == "hash":
            self.active_backend = "hash"
            self.signature = f"hash:v1:{HASH_DIM}"
            return

        if self.requested_provider == "ollama":
            self.active_backend = "ollama"
            self.signature = f"ollama:{self.model_name}"
            return

        if self.requested_provider in ("auto", "fastembed"):
            cache_dir = str(Path.home() / ".cache" / "fastembed")
            try:
                from fastembed import TextEmbedding

                try:
                    self._fastembed_model = TextEmbedding(
                        model_name=self.model_name,
                        cache_dir=cache_dir,
                        local_files_only=True,
                    )
                except Exception:
                    # Only attempt network download when huggingface.co responds quickly
                    with httpx.Client(timeout=1.5) as probe_client:
                        probe_client.head("https://huggingface.co")
                    self._fastembed_model = TextEmbedding(
                        model_name=self.model_name,
                        cache_dir=cache_dir,
                    )

                probe = list(self._fastembed_model.embed(["probe"]))
                dim = len(probe[0])
                self.active_backend = "fastembed"
                self.signature = f"fastembed:{self.model_name}:{dim}"
                return
            except Exception:
                # Fall back gracefully so offline/sandbox runs stay instantaneous
                self._fastembed_model = None

        self.active_backend = "hash"
        self.signature = f"hash:v1:{HASH_DIM}"

    def embed_texts(self, texts: list[str]) -> list[np.ndarray]:
        self._ensure_init()
        if not texts:
            return []
        if self.active_backend == "fastembed" and self._fastembed_model is not None:
            raw = list(self._fastembed_model.embed(texts))
            return [_normalize_vec(np.asarray(v, dtype=np.float32)) for v in raw]

        if self.active_backend == "ollama":
            vectors: list[np.ndarray] = []
            try:
                with httpx.Client(timeout=20.0) as client:
                    for text in texts:
                        resp = client.post(
                            "http://localhost:11434/api/embeddings",
                            json={"model": self.model_name, "prompt": text},
                        )
                        resp.raise_for_status()
                        emb = resp.json()["embedding"]
                        vectors.append(_normalize_vec(np.asarray(emb, dtype=np.float32)))
                return vectors
            except Exception:
                # Fall back to hash embeddings if Ollama isn't serving
                return [_hash_embed(t) for t in texts]

        return [_hash_embed(t) for t in texts]

    def embed_query(self, query: str) -> np.ndarray:
        res = self.embed_texts([query])
        return res[0] if res else _hash_embed(query)


@dataclass
class TextChunk:
    chunk_index: int
    heading: str
    text: str


def _clean_overlap_tail(text: str, overlap_chars: int) -> str:
    """Slice trailing overlap characters without starting in the middle of a word."""
    if overlap_chars <= 0 or not text:
        return ""
    if len(text) <= overlap_chars:
        return text.strip()
    cut = len(text) - overlap_chars
    if cut > 0 and not text[cut - 1].isspace():
        while cut < len(text) and not text[cut].isspace():
            cut += 1
        while cut < len(text) and text[cut].isspace():
            cut += 1
    return text[cut:].strip()


def chunk_markdown(raw_content: str, title: str, max_chars: int = 950, overlap_chars: int = 140) -> list[TextChunk]:
    """Split Markdown notes and long chat transcripts by headings while preserving context."""
    _, body = parse_frontmatter(raw_content)
    lines = body.splitlines()

    sections: list[tuple[str, str]] = []
    heading_stack: list[tuple[int, str]] = []
    buf: list[str] = []

    def _current_heading() -> str:
        if not heading_stack:
            return title
        return " > ".join(h[1] for h in heading_stack)

    def _flush() -> None:
        text = "\n".join(buf).strip()
        if text:
            sections.append((_current_heading(), text))
        buf.clear()

    in_code_fence = False
    for line in lines:
        if line.strip().startswith("```"):
            in_code_fence = not in_code_fence
            buf.append(line)
            continue

        if not in_code_fence:
            m = HEADING_RE.match(line.strip())
            if m:
                _flush()
                level = len(m.group(1))
                hdr_text = m.group(2).strip()
                while heading_stack and heading_stack[-1][0] >= level:
                    heading_stack.pop()
                heading_stack.append((level, hdr_text))
                continue

        buf.append(line)

    _flush()

    if not sections:
        clean_body = body.strip() or title
        sections = [(title, clean_body)]

    chunks: list[TextChunk] = []
    chunk_idx = 0
    for heading, sec_text in sections:
        if len(sec_text) <= max_chars:
            chunks.append(TextChunk(chunk_index=chunk_idx, heading=heading, text=sec_text))
            chunk_idx += 1
            continue

        # Split oversized sections along paragraph boundaries with light overlap
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", sec_text) if p.strip()]
        current = ""
        for para in paragraphs:
            if len(para) > max_chars:
                if current:
                    chunks.append(TextChunk(chunk_index=chunk_idx, heading=heading, text=current.strip()))
                    chunk_idx += 1
                    current = ""
                start = 0
                while start < len(para):
                    raw_end = min(len(para), start + max_chars)
                    end = raw_end
                    if raw_end < len(para):
                        ws = para.rfind(" ", start + max_chars // 2, raw_end + 1)
                        if ws == -1:
                            ws = para.rfind("\n", start + max_chars // 2, raw_end + 1)
                        if ws != -1:
                            end = ws
                    piece = para[start:end].strip()
                    if piece:
                        chunks.append(TextChunk(chunk_index=chunk_idx, heading=heading, text=piece))
                        chunk_idx += 1
                    if end >= len(para):
                        break
                    next_start = max(start + 1, end - overlap_chars)
                    if next_start > 0 and not para[next_start - 1].isspace():
                        while next_start < end and not para[next_start].isspace():
                            next_start += 1
                        while next_start < end and para[next_start].isspace():
                            next_start += 1
                    start = next_start if next_start < end else end
                    while start < len(para) and para[start].isspace():
                        start += 1
                continue

            candidate = f"{current}\n\n{para}" if current else para
            if len(candidate) <= max_chars:
                current = candidate
            else:
                if current:
                    chunks.append(TextChunk(chunk_index=chunk_idx, heading=heading, text=current.strip()))
                    chunk_idx += 1
                tail = _clean_overlap_tail(current, overlap_chars)
                current = f"{tail}\n\n{para}".strip() if tail and len(tail) + len(para) + 2 <= max_chars else para

        if current.strip():
            chunks.append(TextChunk(chunk_index=chunk_idx, heading=heading, text=current.strip()))
            chunk_idx += 1

    return chunks


class RagEngine:
    """SQLite-backed hybrid RAG index + chat history store."""

    def __init__(self, db_path: Path, embedder: LocalEmbedder) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.embedder = embedder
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

                CREATE TABLE IF NOT EXISTS notes (
                    path TEXT PRIMARY KEY,
                    content_hash TEXT NOT NULL,
                    title TEXT NOT NULL,
                    folder TEXT NOT NULL,
                    tags_json TEXT NOT NULL,
                    updated_at REAL NOT NULL,
                    centroid BLOB
                );

                CREATE TABLE IF NOT EXISTS chunks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    note_path TEXT NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    heading TEXT NOT NULL,
                    text TEXT NOT NULL,
                    char_count INTEGER NOT NULL,
                    embedding BLOB NOT NULL,
                    FOREIGN KEY (note_path) REFERENCES notes(path) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_chunks_note_path ON chunks(note_path);

                CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
                    note_path UNINDEXED,
                    heading,
                    text,
                    tokenize='unicode61'
                );

                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    active_notes_json TEXT NOT NULL DEFAULT '[]',
                    notebook TEXT NOT NULL DEFAULT ''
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

    def _get_meta(self, conn: sqlite3.Connection, key: str) -> str | None:
        row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None

    def _set_meta(self, conn: sqlite3.Connection, key: str, value: str) -> None:
        conn.execute(
            "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, value),
        )

    def sync_vault(self, vault: VaultManager, force: bool = False) -> dict[str, Any]:
        """Incrementally index modified/new notes and prune deleted notes without holding SQLite write locks during embedding."""
        self.embedder._ensure_init()
        current_sig = self.embedder.signature
        notes_list = vault.list_notes(include_context=False)
        vault_paths = {n["path"] for n in notes_list}

        with self._connect() as conn:
            stored_sig = self._get_meta(conn, "embedding_signature")
            stored_chunker = self._get_meta(conn, "chunker_version")
            if stored_sig != current_sig or stored_chunker != CHUNKER_VERSION:
                force = True

            existing_rows = {
                row["path"]: row["content_hash"]
                for row in conn.execute("SELECT path, content_hash FROM notes").fetchall()
            }

        stale_paths = sorted(set(existing_rows.keys()) - vault_paths)
        skipped_count = 0
        prepared: list[dict[str, Any]] = []

        # Read, chunk, and compute embeddings outside SQLite transactions
        for n in notes_list:
            rel_path = n["path"]
            abs_path = vault.resolve_path(rel_path)
            raw = abs_path.read_text(encoding="utf-8", errors="replace")
            content_hash = hashlib.sha256(raw.encode("utf-8")).hexdigest()

            if not force and existing_rows.get(rel_path) == content_hash:
                skipped_count += 1
                continue

            prepared.append(
                self._prepare_note_payload(
                    rel_path=rel_path,
                    raw=raw,
                    folder=n["folder"],
                    updated_at=n["updated_at"],
                    content_hash=content_hash,
                )
            )

        deleted_count = 0
        indexed_count = 0
        with self._connect() as conn:
            for old_path in stale_paths:
                chunk_ids = [
                    r["id"]
                    for r in conn.execute("SELECT id FROM chunks WHERE note_path = ?", (old_path,)).fetchall()
                ]
                for cid in chunk_ids:
                    conn.execute("DELETE FROM chunks_fts WHERE rowid = ?", (cid,))
                conn.execute("DELETE FROM notes WHERE path = ?", (old_path,))
                deleted_count += 1

            for item in prepared:
                self._write_prepared_note_in_conn(conn, item)
                indexed_count += 1

            self._set_meta(conn, "embedding_signature", current_sig)
            self._set_meta(conn, "chunker_version", CHUNKER_VERSION)

        stats = self.get_stats()
        return {
            "indexed": indexed_count,
            "skipped": skipped_count,
            "deleted": deleted_count,
            **stats,
        }

    def sync_single_note(self, vault: VaultManager, rel_path: str) -> None:
        """Re-index a single note immediately after edit or save-from-chat."""
        self.embedder._ensure_init()
        abs_path = vault.resolve_path(rel_path)
        canonical_rel = vault.rel_str(abs_path)
        if abs_path.name.startswith("_context"):
            return

        if not abs_path.is_file():
            with self._connect() as conn:
                chunk_ids = [
                    r["id"]
                    for r in conn.execute("SELECT id FROM chunks WHERE note_path = ?", (canonical_rel,)).fetchall()
                ]
                for cid in chunk_ids:
                    conn.execute("DELETE FROM chunks_fts WHERE rowid = ?", (cid,))
                conn.execute("DELETE FROM notes WHERE path = ?", (canonical_rel,))
            return

        raw = abs_path.read_text(encoding="utf-8", errors="replace")
        content_hash = hashlib.sha256(raw.encode("utf-8")).hexdigest()
        folder = Path(canonical_rel).parent.as_posix()
        folder = "" if folder == "." else folder
        prepared = self._prepare_note_payload(
            rel_path=canonical_rel,
            raw=raw,
            folder=folder,
            updated_at=abs_path.stat().st_mtime,
            content_hash=content_hash,
        )
        with self._connect() as conn:
            self._write_prepared_note_in_conn(conn, prepared)
            self._set_meta(conn, "embedding_signature", self.embedder.signature)
            self._set_meta(conn, "chunker_version", CHUNKER_VERSION)

    def _prepare_note_payload(
        self,
        rel_path: str,
        raw: str,
        folder: str,
        updated_at: float,
        content_hash: str,
    ) -> dict[str, Any]:
        fm, body = parse_frontmatter(raw)
        title = extract_title(rel_path, fm, body)
        tags = extract_tags(fm, body)
        chunks = chunk_markdown(raw, title=title)

        texts_to_embed = [f"{title} | {c.heading}\n{c.text}" for c in chunks]
        vectors = self.embedder.embed_texts(texts_to_embed)
        if vectors:
            centroid = _normalize_vec(np.mean(np.stack(vectors, axis=0), axis=0))
            centroid_blob = centroid.tobytes()
        else:
            centroid_blob = None

        return {
            "rel_path": rel_path,
            "content_hash": content_hash,
            "title": title,
            "folder": folder,
            "tags": tags,
            "updated_at": updated_at,
            "centroid_blob": centroid_blob,
            "chunks": chunks,
            "vectors": vectors,
        }

    def _write_prepared_note_in_conn(self, conn: sqlite3.Connection, item: dict[str, Any]) -> None:
        rel_path = item["rel_path"]
        old_ids = [
            r["id"]
            for r in conn.execute("SELECT id FROM chunks WHERE note_path = ?", (rel_path,)).fetchall()
        ]
        for cid in old_ids:
            conn.execute("DELETE FROM chunks_fts WHERE rowid = ?", (cid,))
        conn.execute("DELETE FROM chunks WHERE note_path = ?", (rel_path,))

        conn.execute(
            """
            INSERT INTO notes(path, content_hash, title, folder, tags_json, updated_at, centroid)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET
                content_hash=excluded.content_hash,
                title=excluded.title,
                folder=excluded.folder,
                tags_json=excluded.tags_json,
                updated_at=excluded.updated_at,
                centroid=excluded.centroid
            """,
            (
                rel_path,
                item["content_hash"],
                item["title"],
                item["folder"],
                json.dumps(item["tags"], ensure_ascii=False),
                item["updated_at"],
                item["centroid_blob"],
            ),
        )

        for chunk, vec in zip(item["chunks"], item["vectors"]):
            cur = conn.execute(
                """
                INSERT INTO chunks(note_path, chunk_index, heading, text, char_count, embedding)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (rel_path, chunk.chunk_index, chunk.heading, chunk.text, len(chunk.text), vec.tobytes()),
            )
            rowid = cur.lastrowid
            conn.execute(
                "INSERT INTO chunks_fts(rowid, note_path, heading, text) VALUES (?, ?, ?, ?)",
                (rowid, rel_path, chunk.heading, chunk.text),
            )

    def get_stats(self) -> dict[str, Any]:
        self.embedder._ensure_init()
        with self._connect() as conn:
            notes_cnt = conn.execute("SELECT COUNT(*) AS c FROM notes").fetchone()["c"]
            chunks_cnt = conn.execute("SELECT COUNT(*) AS c FROM chunks").fetchone()["c"]
            sig = self._get_meta(conn, "embedding_signature") or self.embedder.signature
        return {
            "notes_count": int(notes_cnt),
            "chunks_count": int(chunks_cnt),
            "embedding_backend": self.embedder.active_backend,
            "embedding_signature": sig,
        }

    def search(
        self,
        query: str,
        top_k: int = 6,
        scope_paths: list[str] | None = None,
        scope_only: bool = False,
    ) -> list[dict[str, Any]]:
        """Hybrid vector cosine + SQLite FTS5 BM25 + #hashtag search merged with RRF."""
        clean_query = query.strip()
        if not clean_query:
            return []

        scope_list = [p.strip().strip("/") for p in (scope_paths or []) if p.strip()]

        def _matches_scope(note_path: str) -> bool:
            for sp in scope_list:
                if note_path == sp or note_path.startswith(f"{sp}/"):
                    return True
            return False

        required_tags = list(
            dict.fromkeys(
                (m.group(1) or m.group(2) or "").strip().lower()
                for m in TAG_QUERY_RE.finditer(clean_query)
                if (m.group(1) or m.group(2) or "").strip()
            )
        )
        text_query = TAG_QUERY_RE.sub(" ", clean_query).strip()

        def _parse_tags(raw_json: str | None) -> list[str]:
            try:
                parsed = json.loads(raw_json or "[]")
                return [str(t).strip() for t in parsed if str(t).strip()] if isinstance(parsed, list) else []
            except Exception:
                return []

        def _matches_required_tags(note_tags: list[str]) -> bool:
            low = [t.lower() for t in note_tags]
            return all(any(nt == rt or nt.startswith(rt) for nt in low) for rt in required_tags)

        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT c.id, c.note_path, c.chunk_index, c.heading, c.text, c.embedding,
                       n.title, n.tags_json, n.updated_at
                FROM chunks c
                JOIN notes n ON n.path = c.note_path
                """
            ).fetchall()
            if scope_only and scope_list:
                rows = [r for r in rows if _matches_scope(r["note_path"])]

            row_tags_by_cid: dict[int, list[str]] = {}
            if required_tags:
                filtered_rows = []
                for r in rows:
                    ntags = _parse_tags(r["tags_json"])
                    if _matches_required_tags(ntags):
                        filtered_rows.append(r)
                        row_tags_by_cid[int(r["id"])] = ntags
                rows = filtered_rows
            else:
                for r in rows:
                    row_tags_by_cid[int(r["id"])] = _parse_tags(r["tags_json"])

            if not rows:
                return []

            # Pure #hashtag search (no extra text query): return one representative chunk per matching note
            if required_tags and not text_query:
                best_by_note: dict[str, Any] = {}
                for r in rows:
                    path = r["note_path"]
                    prev = best_by_note.get(path)
                    if prev is None or int(r["chunk_index"]) < int(prev["chunk_index"]):
                        best_by_note[path] = r

                ordered_rows = sorted(
                    best_by_note.values(),
                    key=lambda r: (1 if _matches_scope(r["note_path"]) else 0, float(r["updated_at"] or 0.0)),
                    reverse=True,
                )[:top_k]
                return [
                    {
                        "id": int(r["id"]),
                        "note_path": r["note_path"],
                        "title": r["title"],
                        "chunk_index": int(r["chunk_index"]),
                        "heading": r["heading"],
                        "text": r["text"],
                        "tags": row_tags_by_cid.get(int(r["id"]), []),
                        "score": 1.0,
                        "semantic_sim": 1.0,
                        "in_scope": _matches_scope(r["note_path"]),
                        "fts_match": True,
                        "tag_match": True,
                    }
                    for r in ordered_rows
                ]

            effective_query = text_query or clean_query
            query_vec = self.embedder.embed_query(effective_query)

            chunk_by_id: dict[int, dict[str, Any]] = {}
            vecs: list[np.ndarray] = []
            ids: list[int] = []
            for r in rows:
                cid = int(r["id"])
                v = np.frombuffer(r["embedding"], dtype=np.float32)
                if v.shape[0] != query_vec.shape[0]:
                    continue
                ids.append(cid)
                vecs.append(v)
                chunk_by_id[cid] = {
                    "id": cid,
                    "note_path": r["note_path"],
                    "title": r["title"],
                    "chunk_index": int(r["chunk_index"]),
                    "heading": r["heading"],
                    "text": r["text"],
                    "tags": row_tags_by_cid.get(cid, []),
                }

            if not vecs:
                return []

            mat = np.stack(vecs, axis=0)
            sims = mat @ query_vec
            vec_order = np.argsort(-sims)[: max(top_k * 3, 20)]

            # FTS5 keyword search (OR query over tokens + Russian prefix/stem expansion)
            tokens = TOKEN_RE.findall(effective_query.lower())
            fts_ranked_ids: list[int] = []
            if tokens:
                fts_terms: list[str] = []
                for t in tokens[:10]:
                    fts_terms.append(f'"{t}"*' if len(t) >= 4 else f'"{t}"')
                    if len(t) >= 5 and CYRILLIC_TOKEN_RE.match(t) and t[-1] in RU_INFLECTION_ENDINGS:
                        fts_terms.append(f'"{t[:-1]}"*')
                fts_expr = " OR ".join(dict.fromkeys(fts_terms))
                try:
                    fts_rows = conn.execute(
                        """
                        SELECT rowid, bm25(chunks_fts) AS rank
                        FROM chunks_fts
                        WHERE chunks_fts MATCH ?
                        ORDER BY rank
                        LIMIT ?
                        """,
                        (fts_expr, max(top_k * 3, 20)),
                    ).fetchall()
                    fts_ranked_ids = [int(r["rowid"]) for r in fts_rows if int(r["rowid"]) in chunk_by_id]
                except sqlite3.OperationalError:
                    fts_ranked_ids = []

            fts_set = set(fts_ranked_ids)
            tag_matched_cids: set[int] = set()
            if required_tags:
                tag_matched_cids.update(chunk_by_id.keys())
            elif tokens:
                for cid, item in chunk_by_id.items():
                    low_tags = [t.lower() for t in item["tags"]]
                    if any(
                        nt == tok or (len(tok) >= 4 and nt.startswith(tok))
                        for nt in low_tags
                        for tok in tokens[:10]
                    ):
                        tag_matched_cids.add(cid)

            min_vec_sim = 0.38 if self.embedder.active_backend == "fastembed" else 0.15

            scores: dict[int, float] = {}
            vec_sims_map: dict[int, float] = {cid: float(sims[i]) for i, cid in enumerate(ids)}
            for rank_idx, arr_idx in enumerate(vec_order):
                cid = ids[int(arr_idx)]
                sim_val = float(sims[int(arr_idx)])
                if sim_val >= min_vec_sim or cid in fts_set or cid in tag_matched_cids:
                    scores[cid] = scores.get(cid, 0.0) + 1.0 / (60.0 + rank_idx + 1)

            for rank_idx, cid in enumerate(fts_ranked_ids):
                scores[cid] = scores.get(cid, 0.0) + 1.15 / (60.0 + rank_idx + 1)

            if not required_tags:
                for cid in tag_matched_cids:
                    scores[cid] = scores.get(cid, 0.0) + 1.15 / 61.0

            # Soft focus boost if specific notes/folders are checked in sidebar (when not strict scope_only)
            if scope_list and not scope_only:
                for cid in list(scores.keys()):
                    if _matches_scope(chunk_by_id[cid]["note_path"]):
                        scores[cid] += 0.012

            ranked = sorted(scores.items(), key=lambda x: x[1], reverse=True)[:top_k]
            results: list[dict[str, Any]] = []
            for cid, rrf_score in ranked:
                item = dict(chunk_by_id[cid])
                item["score"] = round(float(rrf_score), 5)
                item["semantic_sim"] = round(vec_sims_map.get(cid, 0.0), 4)
                item["in_scope"] = _matches_scope(item["note_path"])
                item["fts_match"] = cid in fts_set
                item["tag_match"] = cid in tag_matched_cids
                results.append(item)
            return results

    def get_semantic_bridges(
        self,
        existing_pairs: set[tuple[str, str]] | None = None,
        threshold: float = 0.45,
        max_per_note: int = 2,
    ) -> list[dict[str, Any]]:
        """Compute top semantic note-to-note links for Obsidian 2.0 Graph View."""
        existing = existing_pairs or set()
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT path, centroid FROM notes WHERE centroid IS NOT NULL"
            ).fetchall()

        if len(rows) < 2:
            return []

        paths: list[str] = []
        vecs: list[np.ndarray] = []
        expected_dim: int | None = None
        for r in rows:
            v = np.frombuffer(r["centroid"], dtype=np.float32)
            if expected_dim is None:
                expected_dim = v.shape[0]
            if v.shape[0] != expected_dim:
                continue
            paths.append(r["path"])
            vecs.append(v)

        if len(vecs) < 2:
            return []

        mat = np.stack(vecs, axis=0)
        sim_mat = mat @ mat.T
        bridges: list[dict[str, Any]] = []
        seen_undirected: set[tuple[str, str]] = set()

        for i, src in enumerate(paths):
            candidates: list[tuple[int, float]] = []
            for j, dst in enumerate(paths):
                if i == j:
                    continue
                if (src, dst) in existing or (dst, src) in existing:
                    continue
                score = float(sim_mat[i, j])
                if score >= threshold:
                    candidates.append((j, score))
            candidates.sort(key=lambda x: x[1], reverse=True)
            for j, score in candidates[:max_per_note]:
                dst = paths[j]
                key = tuple(sorted((src, dst)))
                if key in seen_undirected:
                    continue
                seen_undirected.add(key)  # type: ignore[arg-type]
                bridges.append(
                    {
                        "source": src,
                        "target": dst,
                        "type": "semantic",
                        "weight": round(score, 3),
                    }
                )
        return bridges

    # --- Persistent Chat Sessions ---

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
                SELECT id, title, created_at, updated_at, active_notes_json, notebook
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
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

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

"""Hybrid RAG engine (SQLite FTS5 + local vector embeddings + RRF)."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from pathlib import Path
from typing import Any

import numpy as np

from backend.chunker import CHUNKER_VERSION, HEADING_RE, TextChunk, chunk_markdown
from backend.embeddings import HASH_DIM, TOKEN_RE, LocalEmbedder, _hash_embed, _normalize_vec
from backend.sessions import SessionStore
from backend.vault import VaultManager, extract_tags, extract_title, parse_frontmatter

TAG_QUERY_RE = re.compile(r'(?:^|\s)#(?:"([^"]+)"|([A-Za-zА-Яа-яЁё0-9_/-]+))', re.UNICODE)
CYRILLIC_TOKEN_RE = re.compile(r"^[а-яё]+$")
RU_INFLECTION_ENDINGS = frozenset("аеёийоуыьэюя")
SHORT_DOMAIN_TOKENS = frozenset({"ai", "ии", "ес", "рф", "цб", "ml", "vr", "ar", "3d", "2d", "iq"})
STOPWORDS_RU_EN = frozenset(
    {
        # Russian stopwords (prepositions, conjunctions, particles, pronouns, question words)
        "а", "без", "более", "бы", "был", "была", "были", "было", "быть", "в", "вам", "вас",
        "ведь", "весь", "во", "вот", "всё", "все", "всего", "всех", "вы", "где", "да", "даже",
        "для", "до", "его", "ее", "её", "если", "есть", "еще", "ещё", "же", "за", "здесь", "и",
        "из", "или", "им", "их", "к", "как", "какая", "какие", "какой", "когда", "кого", "ком",
        "кто", "ли", "либо", "между", "меня", "мне", "может", "можно", "мой", "моя", "мы", "на",
        "над", "надо", "наш", "не", "него", "нее", "неё", "нет", "ни", "них", "но", "ну", "о",
        "об", "однако", "он", "она", "они", "оно", "от", "очень", "по", "под", "при", "про",
        "раз", "с", "сам", "свой", "себя", "сейчас", "со", "так", "также", "такой", "там", "те",
        "тебя", "тем", "теперь", "то", "того", "тоже", "той", "только", "том", "тот", "тут",
        "ты", "у", "уж", "уже", "хотя", "чего", "чей", "чем", "через", "что", "чтоб", "чтобы",
        "чуть", "эта", "эти", "это", "этого", "этой", "этом", "этот", "эту", "я",
        # English stopwords
        "about", "above", "after", "all", "also", "am", "an", "and", "any", "are", "as", "at",
        "be", "been", "being", "between", "both", "but", "by", "can", "could", "did", "do",
        "does", "doing", "down", "during", "each", "few", "for", "from", "further", "had",
        "has", "have", "having", "he", "her", "here", "hers", "herself", "him", "himself",
        "his", "how", "i", "if", "in", "into", "is", "it", "its", "itself", "just", "me",
        "more", "most", "my", "myself", "no", "nor", "not", "now", "of", "off", "on", "once",
        "only", "or", "other", "our", "ours", "out", "over", "own", "same", "she", "should",
        "so", "some", "such", "than", "that", "the", "their", "theirs", "them", "then",
        "there", "these", "they", "this", "those", "through", "to", "too", "under", "until",
        "up", "very", "was", "we", "were", "what", "when", "where", "which", "while", "who",
        "whom", "why", "will", "with", "would", "you", "your", "yours",
    }
)

__all__ = [
    "CHUNKER_VERSION",
    "HASH_DIM",
    "HEADING_RE",
    "LocalEmbedder",
    "RagEngine",
    "SessionStore",
    "TOKEN_RE",
    "TextChunk",
    "_hash_embed",
    "_normalize_vec",
    "chunk_markdown",
]


class RagEngine(SessionStore):
    """SQLite-backed hybrid RAG index inheriting persistent chat session storage."""

    def __init__(self, db_path: Path, embedder: LocalEmbedder) -> None:
        self.embedder = embedder
        super().__init__(db_path)

    def _init_schema(self) -> None:
        super()._init_schema()
        with self._connect() as conn:
            conn.executescript(
                """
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
                """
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
            sql = """
                SELECT c.id, c.note_path, c.chunk_index, c.heading, c.text, c.embedding,
                       n.title, n.tags_json, n.updated_at
                FROM chunks c
                JOIN notes n ON n.path = c.note_path
            """
            sql_params: list[Any] = []
            if scope_only and scope_list:
                scope_clauses = ["(c.note_path = ? OR substr(c.note_path, 1, ?) = ?)"] * len(scope_list)
                sql += " WHERE " + " OR ".join(scope_clauses)
                for sp in scope_list:
                    sql_params.extend([sp, len(sp) + 1, f"{sp}/"])

            rows = conn.execute(sql, sql_params).fetchall()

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

            # FTS5 keyword search (content tokens without stopwords + Russian prefix/stem expansion)
            tokens = TOKEN_RE.findall(effective_query.lower())
            content_tokens = [
                t
                for t in tokens
                if t not in STOPWORDS_RU_EN and (len(t) >= 3 or t in SHORT_DOMAIN_TOKENS)
            ]
            fts_tokens = content_tokens if content_tokens else tokens
            fts_ranked_ids: list[int] = []
            if fts_tokens:
                fts_terms: list[str] = []
                for t in fts_tokens[:10]:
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

            vec_sims_map: dict[int, float] = {cid: float(sims[i]) for i, cid in enumerate(ids)}

            # Suppress noisy single-word FTS5 matches on multi-term queries when vector similarity is weak
            if len(content_tokens) >= 2 and not required_tags and fts_ranked_ids:
                min_fts_vec_sim = 0.24 if self.embedder.active_backend == "fastembed" else 0.08
                unique_content_tokens = list(dict.fromkeys(content_tokens[:10]))
                filtered_fts: list[int] = []
                for cid in fts_ranked_ids:
                    if vec_sims_map.get(cid, 0.0) >= min_fts_vec_sim:
                        filtered_fts.append(cid)
                        continue
                    item = chunk_by_id[cid]
                    haystack = f"{item['heading']} {item['text']}".lower()
                    matched_terms = 0
                    for tok in unique_content_tokens:
                        if tok in haystack:
                            matched_terms += 1
                        elif (
                            len(tok) >= 5
                            and CYRILLIC_TOKEN_RE.match(tok)
                            and tok[-1] in RU_INFLECTION_ENDINGS
                            and tok[:-1] in haystack
                        ):
                            matched_terms += 1
                    if matched_terms >= 2:
                        filtered_fts.append(cid)
                fts_ranked_ids = filtered_fts

            fts_set = set(fts_ranked_ids)
            tag_matched_cids: set[int] = set()
            if required_tags:
                tag_matched_cids.update(chunk_by_id.keys())
            elif fts_tokens:
                for cid, item in chunk_by_id.items():
                    low_tags = [t.lower() for t in item["tags"]]
                    if any(
                        nt == tok or (len(tok) >= 4 and nt.startswith(tok))
                        for nt in low_tags
                        for tok in fts_tokens[:10]
                    ):
                        tag_matched_cids.add(cid)

            is_fastembed = self.embedder.active_backend == "fastembed"
            min_vec_sim = 0.38 if is_fastembed else 0.15
            vec_weight = 1.25 if is_fastembed else 1.0
            fts_weight = 0.95 if is_fastembed else 1.15

            scores: dict[int, float] = {}
            for rank_idx, arr_idx in enumerate(vec_order):
                cid = ids[int(arr_idx)]
                sim_val = float(sims[int(arr_idx)])
                if sim_val >= min_vec_sim or cid in fts_set or cid in tag_matched_cids:
                    scores[cid] = scores.get(cid, 0.0) + vec_weight / (60.0 + rank_idx + 1)

            for rank_idx, cid in enumerate(fts_ranked_ids):
                scores[cid] = scores.get(cid, 0.0) + fts_weight / (60.0 + rank_idx + 1)

            if not required_tags:
                for cid in tag_matched_cids:
                    scores[cid] = scores.get(cid, 0.0) + fts_weight / 61.0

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

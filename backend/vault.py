"""Obsidian-compatible local Markdown Vault manager, wikilink resolver, graph builder, and chat importer."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yaml

WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]")
INLINE_TAG_RE = re.compile(r"(?:^|\s)#([A-Za-zА-Яа-яЁё0-9_/-]{2,40})")
FENCED_CODE_RE = re.compile(r"```[\s\S]*?```", re.MULTILINE)
INLINE_CODE_RE = re.compile(r"`[^`\n]+`")
FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?", re.DOTALL)
INLINE_OPEN_FRONTMATTER_RE = re.compile(
    r"^---(?=[A-Za-z_][A-Za-z0-9_-]*\s*:)(.*?)\n---\s*\n?",
    re.DOTALL,
)
H1_RE = re.compile(r"^#\s+(.+)$", re.MULTILINE)

ALLOWED_EXTENSIONS = {".md", ".txt"}


def parse_frontmatter(raw_text: str) -> tuple[dict[str, Any], str]:
    """Extract YAML frontmatter dict and remaining Markdown body."""
    match = FRONTMATTER_RE.match(raw_text)
    used_inline_fallback = False
    if not match:
        match = INLINE_OPEN_FRONTMATTER_RE.match(raw_text)
        used_inline_fallback = match is not None
    if not match:
        return {}, raw_text
    yaml_block = match.group(1)
    body = raw_text[match.end() :]
    try:
        parsed = yaml.safe_load(yaml_block)
        if isinstance(parsed, dict) and (parsed or not used_inline_fallback):
            return parsed, body
    except yaml.YAMLError:
        pass
    return {}, raw_text


def dump_frontmatter(meta: dict[str, Any], body: str) -> str:
    """Serialize frontmatter dict and body back into clean Markdown."""
    if not meta:
        return body
    yaml_str = yaml.safe_dump(meta, allow_unicode=True, sort_keys=False).strip()
    body_clean = body.lstrip("\n")
    return f"---\n{yaml_str}\n---\n\n{body_clean}"


def normalize_tags(raw_tags: list[str] | str | None) -> list[str]:
    """Normalize tags: strip whitespace and leading '#', deduplicate case-insensitively."""
    if not raw_tags:
        return []
    items = [t.strip() for t in raw_tags.split(",")] if isinstance(raw_tags, str) else list(raw_tags)
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        clean = str(item).strip().lstrip("#").strip()
        if not clean:
            continue
        low = clean.lower()
        if low not in seen:
            seen.add(low)
            out.append(clean)
    return out


YANDEX_MODEL_URI_RE = re.compile(r"^gpt://[^/]+/")


def format_model_badge(model: str | None) -> str:
    """Normalize LLM model identifier for frontmatter and UI display (stripping Yandex folder URI)."""
    clean = str(model or "").strip()
    if not clean:
        return ""
    return YANDEX_MODEL_URI_RE.sub("", clean).strip()


def extract_author_model(frontmatter: dict[str, Any]) -> str | None:
    """Return normalized author_model from frontmatter if recorded, else None."""
    raw = frontmatter.get("author_model") or frontmatter.get("generated_by")
    if not isinstance(raw, str):
        return None
    clean = format_model_badge(raw)
    return clean or None


def strip_code_blocks(text: str) -> str:
    """Remove fenced and inline code so tags/links inside code aren't counted."""
    no_fenced = FENCED_CODE_RE.sub("", text)
    return INLINE_CODE_RE.sub("", no_fenced)


def extract_tags(frontmatter: dict[str, Any], body: str) -> list[str]:
    """Collect normalized unique tags from YAML frontmatter and inline #tags."""
    tags: list[str] = []
    seen: set[str] = set()

    def _add(tag: str) -> None:
        clean = tag.strip().lstrip("#").lower()
        if clean and clean not in seen:
            seen.add(clean)
            tags.append(clean)

    fm_tags = frontmatter.get("tags")
    if isinstance(fm_tags, str):
        for part in fm_tags.split(","):
            _add(part)
    elif isinstance(fm_tags, list):
        for item in fm_tags:
            if isinstance(item, str):
                _add(item)

    cleaned_body = strip_code_blocks(body)
    for m in INLINE_TAG_RE.finditer(cleaned_body):
        _add(m.group(1))

    return tags


def extract_wikilinks(body: str) -> list[str]:
    """Extract raw [[wikilink]] targets from Markdown body."""
    cleaned = strip_code_blocks(body)
    seen: set[str] = set()
    links: list[str] = []
    for m in WIKILINK_RE.finditer(cleaned):
        target = m.group(1).strip()
        if target and target not in seen:
            seen.add(target)
            links.append(target)
    return links


def extract_title(rel_path: str, frontmatter: dict[str, Any], body: str) -> str:
    """Determine note title from frontmatter, first H1 heading, or filename."""
    fm_title = frontmatter.get("title")
    if isinstance(fm_title, str) and fm_title.strip():
        return fm_title.strip()
    h1_match = H1_RE.search(body)
    if h1_match:
        return h1_match.group(1).strip()
    stem = Path(rel_path).stem
    if stem == "_context":
        parent = Path(rel_path).parent.name
        return f"Context: {parent}" if parent else "Vault Context"
    return stem.replace("_", " ")


def _sanitize_slug(name: str) -> str:
    cleaned = re.sub(r"[^\w\s-]", "", name, flags=re.UNICODE).strip()
    cleaned = re.sub(r"[\s]+", "_", cleaned)
    return cleaned[:80] or "Imported_Chat"


class VaultManager:
    """Manages local Markdown files, links, context files, graph, and chat imports."""

    def __init__(self, vault_dir: Path) -> None:
        self.vault_dir = vault_dir.resolve()
        self.vault_dir.mkdir(parents=True, exist_ok=True)
        self._link_cache_sig: tuple[tuple[str, int, int], ...] | None = None
        self._link_index_cache: dict[str, str] = {}
        self._titles_cache: dict[str, str] = {}
        self._backlinks_cache: dict[str, list[dict[str, str]]] = {}

    def vault_stat_signature(self) -> tuple[tuple[str, int, int], ...]:
        """Return lightweight (rel_path, mtime_ns, size) signature over note files without reading file bodies."""
        sig: list[tuple[str, int, int]] = []
        for p in self._iter_note_files():
            st = p.stat()
            sig.append((self.rel_str(p), st.st_mtime_ns, st.st_size))
        return tuple(sig)

    def _invalidate_link_cache(self) -> None:
        self._link_cache_sig = None

    def resolve_path(self, rel_path: str, require_extension: bool = True) -> Path:
        """Safely resolve a relative path inside vault_dir, blocking traversal."""
        norm = rel_path.strip().lstrip("/").replace("\\", "/")
        if not norm:
            raise ValueError("Note path cannot be empty.")
        if require_extension and Path(norm).suffix.lower() not in ALLOWED_EXTENSIONS:
            norm = f"{norm}.md"
        candidate = (self.vault_dir / norm).resolve()
        try:
            candidate.relative_to(self.vault_dir)
        except ValueError as exc:
            raise ValueError(f"Path escapes vault directory: {rel_path}") from exc
        return candidate

    def resolve_folder(self, folder_path: str) -> Path:
        """Safely resolve a relative notebook folder inside vault_dir, blocking traversal and hidden dirs."""
        norm = folder_path.strip().strip("/").replace("\\", "/")
        if not norm:
            raise ValueError("Notebook path cannot be empty.")
        if "*" in norm or "?" in norm:
            raise ValueError("Wildcards are not allowed in notebook path.")
        parts = norm.split("/")
        if any(part in ("", ".", "..") or part.startswith(".") for part in parts):
            raise ValueError(f"Invalid notebook path: {folder_path}")
        candidate = (self.vault_dir / "/".join(parts)).resolve()
        try:
            rel = candidate.relative_to(self.vault_dir)
        except ValueError as exc:
            raise ValueError(f"Path escapes vault directory: {folder_path}") from exc
        if rel == Path("."):
            raise ValueError("Notebook path cannot be vault root.")
        return candidate

    def rel_str(self, abs_path: Path) -> str:
        return abs_path.resolve().relative_to(self.vault_dir).as_posix()

    def _iter_note_files(self) -> list[Path]:
        files: list[Path] = []
        for p in sorted(self.vault_dir.rglob("*")):
            if p.is_file() and p.suffix.lower() in ALLOWED_EXTENSIONS:
                if any(part.startswith(".") for part in p.relative_to(self.vault_dir).parts):
                    continue
                files.append(p)
        return files

    def _build_link_index(self) -> dict[str, str]:
        """Map lowercased stems, relative paths, and titles to canonical relative paths."""
        mapping: dict[str, str] = {}
        for p in self._iter_note_files():
            rel = self.rel_str(p)
            rel_no_ext = rel[:-len(p.suffix)] if p.suffix else rel
            mapping[rel.lower()] = rel
            mapping[rel_no_ext.lower()] = rel
            stem = p.stem.lower()
            if stem not in mapping:
                mapping[stem] = rel
            if stem.replace("_", " ") not in mapping:
                mapping[stem.replace("_", " ")] = rel
        return mapping

    def _ensure_link_cache(
        self,
    ) -> tuple[dict[str, str], dict[str, str], dict[str, list[dict[str, str]]]]:
        """Rebuild in-memory link index, note titles, and reverse backlinks only when vault files change."""
        sig = self.vault_stat_signature()
        if sig == self._link_cache_sig:
            return self._link_index_cache, self._titles_cache, self._backlinks_cache

        files = self._iter_note_files()
        link_index: dict[str, str] = {}
        for p in files:
            rel = self.rel_str(p)
            rel_no_ext = rel[:-len(p.suffix)] if p.suffix else rel
            link_index[rel.lower()] = rel
            link_index[rel_no_ext.lower()] = rel
            stem = p.stem.lower()
            if stem not in link_index:
                link_index[stem] = rel
            if stem.replace("_", " ") not in link_index:
                link_index[stem.replace("_", " ")] = rel

        titles_by_path: dict[str, str] = {}
        outgoing_by_path: list[tuple[str, str, list[str]]] = []
        for p in files:
            other_rel = self.rel_str(p)
            other_raw = p.read_text(encoding="utf-8", errors="replace")
            other_fm, other_body = parse_frontmatter(other_raw)
            other_title = extract_title(other_rel, other_fm, other_body)
            titles_by_path[other_rel] = other_title
            outgoing_by_path.append((other_rel, other_title, extract_wikilinks(other_body)))

        backlinks_by_target: dict[str, list[dict[str, str]]] = {}
        for src_rel, src_title, raw_links in outgoing_by_path:
            seen_targets: set[str] = set()
            for lnk in raw_links:
                resolved = self.resolve_wikilink(lnk, link_index)
                if resolved and resolved != src_rel and resolved not in seen_targets:
                    seen_targets.add(resolved)
                    backlinks_by_target.setdefault(resolved, []).append(
                        {"path": src_rel, "title": src_title}
                    )

        self._link_cache_sig = sig
        self._link_index_cache = link_index
        self._titles_cache = titles_by_path
        self._backlinks_cache = backlinks_by_target
        return link_index, titles_by_path, backlinks_by_target

    def resolve_wikilink(self, target: str, link_index: dict[str, str] | None = None) -> str | None:
        """Resolve a [[wikilink]] string to an existing note path if one matches."""
        idx = link_index if link_index is not None else self._ensure_link_cache()[0]
        key = target.strip().lower().replace("\\", "/")
        if key in idx:
            return idx[key]
        if key.endswith(".md") and key[:-3] in idx:
            return idx[key[:-3]]
        normalized = key.replace(" ", "_")
        return idx.get(normalized)

    def list_notes(self, include_context: bool = True) -> list[dict[str, Any]]:
        """List all notes with parsed metadata."""
        notes: list[dict[str, Any]] = []
        for p in self._iter_note_files():
            rel = self.rel_str(p)
            is_ctx = p.name.startswith("_context")
            if not include_context and is_ctx:
                continue
            raw = p.read_text(encoding="utf-8", errors="replace")
            fm, body = parse_frontmatter(raw)
            title = extract_title(rel, fm, body)
            tags = extract_tags(fm, body)
            links = extract_wikilinks(body)
            stat = p.stat()
            folder = Path(rel).parent.as_posix()
            notes.append(
                {
                    "path": rel,
                    "title": title,
                    "folder": "" if folder == "." else folder,
                    "tags": tags,
                    "outgoing_raw": links,
                    "is_context": is_ctx,
                    "author_model": extract_author_model(fm),
                    "word_count": len(body.split()),
                    "updated_at": stat.st_mtime,
                }
            )
        return notes

    def list_tree(self) -> list[dict[str, Any]]:
        """Return nested folder/note tree for sidebar navigation."""
        notes_by_rel = {n["path"]: n for n in self.list_notes(include_context=True)}

        def build_dir(current: Path) -> list[dict[str, Any]]:
            entries: list[dict[str, Any]] = []
            children = sorted(
                current.iterdir(),
                key=lambda x: (not x.is_dir(), x.name.startswith("_"), x.name.lower()),
            )
            for child in children:
                if child.name.startswith("."):
                    continue
                if child.is_dir():
                    sub_items = build_dir(child)
                    entries.append(
                        {
                            "type": "folder",
                            "name": child.name,
                            "path": self.rel_str(child),
                            "children": sub_items,
                        }
                    )
                elif child.is_file() and child.suffix.lower() in ALLOWED_EXTENSIONS:
                    rel = self.rel_str(child)
                    meta = notes_by_rel.get(rel, {})
                    entries.append(
                        {
                            "type": "file",
                            "name": child.name,
                            "path": rel,
                            "title": meta.get("title", child.stem),
                            "tags": meta.get("tags", []),
                            "is_context": meta.get("is_context", False),
                            "author_model": meta.get("author_model"),
                            "word_count": meta.get("word_count", 0),
                            "updated_at": meta.get("updated_at", 0),
                        }
                    )
            return entries

        return build_dir(self.vault_dir)

    def list_notebooks(self) -> list[str]:
        """Return sorted relative paths of all non-hidden notebook folders in the vault."""
        notebooks: list[str] = []

        def _walk(current: Path) -> None:
            for child in current.iterdir():
                if child.name.startswith(".") or not child.is_dir():
                    continue
                notebooks.append(self.rel_str(child))
                _walk(child)

        if self.vault_dir.is_dir():
            _walk(self.vault_dir)
        return sorted(notebooks, key=str.lower)

    def get_notebook_context(self, rel_paths: list[str] | None = None) -> dict[str, Any]:
        """Gather _context.md rules and frontmatter hints for given note paths."""
        rules: list[str] = []
        pinned_skills: list[str] = []
        context_files: list[str] = []
        seen_ctx: set[Path] = set()

        candidate_dirs: list[Path] = [self.vault_dir]
        for rel in rel_paths or []:
            try:
                raw_path = self.resolve_path(rel, require_extension=False)
                if raw_path.is_dir():
                    note_path = raw_path
                    target_dir = raw_path
                else:
                    note_path = self.resolve_path(rel)
                    target_dir = note_path.parent
            except ValueError:
                continue
            # Walk directories from vault root down to directory (or note's parent)
            rel_parent = target_dir.relative_to(self.vault_dir)
            acc = self.vault_dir
            for part in rel_parent.parts:
                acc = acc / part
                if acc not in candidate_dirs:
                    candidate_dirs.append(acc)

            if note_path.is_file():
                fm, _ = parse_frontmatter(note_path.read_text(encoding="utf-8", errors="replace"))
                fm_skills = fm.get("skills")
                if isinstance(fm_skills, list):
                    for s in fm_skills:
                        if isinstance(s, str) and s.strip() and s.strip() not in pinned_skills:
                            pinned_skills.append(s.strip())
                elif isinstance(fm_skills, str) and fm_skills.strip():
                    for s in fm_skills.split(","):
                        if s.strip() and s.strip() not in pinned_skills:
                            pinned_skills.append(s.strip())
                fm_instr = fm.get("instructions") or fm.get("agent_rule")
                if isinstance(fm_instr, str) and fm_instr.strip():
                    rules.append(f"[{rel}] {fm_instr.strip()}")

        for d in candidate_dirs:
            ctx_file = d / "_context.md"
            if ctx_file.is_file() and ctx_file not in seen_ctx:
                seen_ctx.add(ctx_file)
                ctx_rel = self.rel_str(ctx_file)
                context_files.append(ctx_rel)
                raw = ctx_file.read_text(encoding="utf-8", errors="replace")
                fm, body = parse_frontmatter(raw)
                fm_skills = fm.get("skills")
                if isinstance(fm_skills, list):
                    for s in fm_skills:
                        if isinstance(s, str) and s.strip() and s.strip() not in pinned_skills:
                            pinned_skills.append(s.strip())
                clean_body = body.strip()
                if clean_body:
                    rules.append(f"[{ctx_rel}]\n{clean_body}")

        return {
            "context_files": context_files,
            "pinned_skills": pinned_skills,
            "rules_text": "\n\n".join(rules).strip(),
        }

    def read_note(self, rel_path: str) -> dict[str, Any]:
        """Read full note content, outgoing links, backlinks, and notebook context."""
        target = self.resolve_path(rel_path)
        if not target.is_file():
            raise FileNotFoundError(f"Note not found: {rel_path}")
        canonical_rel = self.rel_str(target)
        raw = target.read_text(encoding="utf-8", errors="replace")
        fm, body = parse_frontmatter(raw)
        title = extract_title(canonical_rel, fm, body)
        tags = extract_tags(fm, body)

        link_index, title_by_path, backlinks_by_target = self._ensure_link_cache()
        raw_links = extract_wikilinks(body)
        backlinks = [dict(item) for item in backlinks_by_target.get(canonical_rel, [])]

        outgoing_links: list[dict[str, Any]] = []
        seen_resolved: set[str] = set()
        seen_unresolved: set[str] = set()
        for lnk in raw_links:
            resolved = self.resolve_wikilink(lnk, link_index)
            if resolved:
                if resolved in seen_resolved:
                    continue
                seen_resolved.add(resolved)
                outgoing_links.append(
                    {
                        "raw": lnk,
                        "resolved_path": resolved,
                        "title": title_by_path.get(resolved),
                    }
                )
            else:
                low = lnk.strip().lower()
                if low in seen_unresolved:
                    continue
                seen_unresolved.add(low)
                outgoing_links.append(
                    {
                        "raw": lnk,
                        "resolved_path": None,
                        "title": None,
                    }
                )

        nb_ctx = self.get_notebook_context([canonical_rel])
        return {
            "path": canonical_rel,
            "title": title,
            "content": raw,
            "body": body,
            "frontmatter": fm,
            "tags": tags,
            "author_model": extract_author_model(fm),
            "outgoing_links": outgoing_links,
            "backlinks": backlinks,
            "notebook_context": nb_ctx,
            "word_count": len(body.split()),
            "updated_at": target.stat().st_mtime,
        }

    def write_note(self, rel_path: str, content: str) -> dict[str, Any]:
        """Create or overwrite a note inside the vault."""
        target = self.resolve_path(rel_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        self._invalidate_link_cache()
        return self.read_note(self.rel_str(target))

    def append_to_note(
        self,
        rel_path: str,
        content: str,
        heading: str | None = None,
        tags: list[str] | None = None,
        author_model: str | None = None,
    ) -> dict[str, Any]:
        """Append insight or structured content to an existing or new note."""
        target = self.resolve_path(rel_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        in_fm, in_body = parse_frontmatter(content.strip())
        clean_body = in_body.strip()
        chunk = f"## {heading.strip()}\n\n{clean_body}" if heading else clean_body

        if target.is_file():
            raw_existing = target.read_text(encoding="utf-8", errors="replace")
            existing_fm, existing_body = parse_frontmatter(raw_existing)
            incoming_tags = normalize_tags(
                [*normalize_tags(in_fm.get("tags")), *normalize_tags(tags)]
            )
            if incoming_tags:
                existing_fm["tags"] = normalize_tags(
                    [*normalize_tags(existing_fm.get("tags")), *incoming_tags]
                )
            existing_clean = existing_body.rstrip()
            if existing_clean and chunk:
                combined_body = f"{existing_clean}\n\n---\n\n{chunk}\n"
            elif chunk:
                combined_body = f"{chunk}\n"
            else:
                combined_body = f"{existing_clean}\n" if existing_clean else ""
            updated = (
                dump_frontmatter(existing_fm, combined_body)
                if existing_fm
                else combined_body
            )
        else:
            h1_first = H1_RE.match(clean_body.lstrip())
            fm: dict[str, Any] = dict(in_fm)
            if not fm.get("title"):
                fm["title"] = (
                    h1_first.group(1).strip()
                    if h1_first
                    else Path(rel_path).stem.replace("_", " ")
                )
            if not fm.get("created_at"):
                fm["created_at"] = datetime.now().astimezone().strftime("%Y-%m-%d")
            merged_tags = normalize_tags(
                [*normalize_tags(in_fm.get("tags")), *normalize_tags(tags)]
            )
            if merged_tags:
                fm["tags"] = merged_tags
            clean_model = format_model_badge(author_model)
            if clean_model:
                fm["author_model"] = clean_model
            if h1_first or heading:
                body_out = f"{chunk}\n" if chunk else ""
            else:
                body_out = (
                    f"# {fm['title']}\n\n{chunk}\n"
                    if chunk
                    else f"# {fm['title']}\n"
                )
            updated = dump_frontmatter(fm, body_out)

        target.write_text(updated, encoding="utf-8")
        self._invalidate_link_cache()
        return self.read_note(self.rel_str(target))

    def update_note_tags(
        self,
        rel_path: str,
        tags: list[str],
        mode: str = "replace",
    ) -> dict[str, Any]:
        """Update YAML frontmatter tags for an existing note without touching its Markdown body."""
        target = self.resolve_path(rel_path)
        if target.name.startswith("_context"):
            raise ValueError("Updating tags on _context.md files is blocked.")
        if not target.is_file():
            raise FileNotFoundError(f"Note not found: {rel_path}")

        mode_norm = mode.strip().lower()
        if mode_norm not in ("replace", "add", "remove"):
            raise ValueError(f"Unsupported tag mode: {mode!r}. Use 'replace', 'add', or 'remove'.")

        raw = target.read_text(encoding="utf-8", errors="replace")
        fm, body = parse_frontmatter(raw)
        clean_incoming = normalize_tags(tags)
        existing_tags = normalize_tags(fm.get("tags"))

        if mode_norm == "replace":
            next_tags = clean_incoming
        elif mode_norm == "add":
            next_tags = normalize_tags([*existing_tags, *clean_incoming])
        else:
            remove_set = {t.lower() for t in clean_incoming}
            next_tags = [t for t in existing_tags if t.lower() not in remove_set]

        if next_tags:
            fm["tags"] = next_tags
        else:
            fm.pop("tags", None)

        updated = dump_frontmatter(fm, body)
        target.write_text(updated, encoding="utf-8")
        self._invalidate_link_cache()
        return self.read_note(self.rel_str(target))

    def trash_note(self, rel_path: str) -> dict[str, Any]:
        """Move a note safely into vault/.trash instead of permanently unlinking it."""
        target = self.resolve_path(rel_path)
        if target.name.startswith("_context"):
            raise ValueError("Deleting _context.md files is blocked for safety.")
        if not target.is_file():
            raise FileNotFoundError(f"Note not found: {rel_path}")
        canonical_rel = self.rel_str(target)
        trash_dir = self.vault_dir / ".trash"
        trash_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        encoded_name = canonical_rel.replace("/", "__")
        candidate = trash_dir / f"{timestamp}__{encoded_name}"
        suffix = 2
        while candidate.exists():
            stem = Path(encoded_name).stem
            ext = Path(encoded_name).suffix
            candidate = trash_dir / f"{timestamp}__{stem}_{suffix}{ext}"
            suffix += 1
        target.rename(candidate)
        self._invalidate_link_cache()
        return {
            "original_path": canonical_rel,
            "trash_path": self.rel_str(candidate),
            "trashed_at": timestamp,
        }

    def list_trash(self) -> list[dict[str, Any]]:
        """List soft-deleted notes and notebook folders inside vault/.trash (newest first)."""
        trash_dir = self.vault_dir / ".trash"
        if not trash_dir.is_dir():
            return []
        items: list[dict[str, Any]] = []
        notebook_re = re.compile(r"^(\d{8}_\d{6})__notebook__(.+)$")
        for p in sorted(trash_dir.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if p.is_file():
                original_guess = p.name
                trashed_at = ""
                if "__" in p.name:
                    parts = p.name.split("__")
                    # Timestamp format YYYYMMDD_HHMMSS has one underscore, followed by __ and encoded path
                    if len(parts) >= 2 and re.fullmatch(r"\d{8}_\d{6}", parts[0]):
                        trashed_at = parts[0]
                        original_guess = "/".join(parts[1:])
                items.append(
                    {
                        "kind": "note",
                        "trash_path": self.rel_str(p),
                        "name": p.name,
                        "original_path": original_guess,
                        "trashed_at": trashed_at,
                    }
                )
            elif p.is_dir():
                m = notebook_re.match(p.name)
                if m:
                    trashed_at = m.group(1)
                    original_guess = m.group(2).replace("__", "/")
                else:
                    trashed_at = ""
                    original_guess = p.name
                notes_count = sum(
                    1
                    for sub in p.rglob("*")
                    if sub.is_file()
                    and sub.suffix.lower() in ALLOWED_EXTENSIONS
                    and not sub.name.startswith("_context")
                )
                items.append(
                    {
                        "kind": "notebook",
                        "trash_path": self.rel_str(p),
                        "name": p.name,
                        "original_path": original_guess,
                        "trashed_at": trashed_at,
                        "notes_count": notes_count,
                    }
                )
        return items

    def restore_note(self, trash_path: str, target_path: str | None = None) -> dict[str, Any]:
        """Restore a note from vault/.trash back into the vault."""
        norm = trash_path.strip().lstrip("/").replace("\\", "/")
        if not norm.startswith(".trash/"):
            norm = f".trash/{norm}"
        trash_root = (self.vault_dir / ".trash").resolve()
        candidate = (self.vault_dir / norm).resolve()
        try:
            candidate.relative_to(trash_root)
        except ValueError as exc:
            raise ValueError(f"Path escapes .trash directory: {trash_path}") from exc
        if not candidate.is_file():
            raise FileNotFoundError(f"Trashed note not found: {trash_path}")

        if target_path and target_path.strip():
            dest_rel = target_path.strip()
        else:
            name = candidate.name
            if "__" in name:
                rest = name.split("__", 1)[1]
                dest_rel = rest.replace("__", "/")
            else:
                dest_rel = name
        dest = self.resolve_path(dest_rel)
        if dest.exists():
            raise ValueError(f"Destination note already exists: {self.rel_str(dest)}")
        dest.parent.mkdir(parents=True, exist_ok=True)
        candidate.rename(dest)
        self._invalidate_link_cache()
        return self.read_note(self.rel_str(dest))

    def delete_note(self, rel_path: str) -> bool:
        """Soft-delete a note file into .trash if it exists."""
        target = self.resolve_path(rel_path)
        if not target.is_file():
            return False
        self.trash_note(rel_path)
        return True

    def create_notebook(self, folder_path: str, instructions: str = "") -> dict[str, Any]:
        """Create a notebook directory inside vault and optionally seed _context.md rules."""
        target = self.resolve_folder(folder_path)
        if target.exists() and not target.is_dir():
            raise ValueError(f"A file already exists at notebook path: {folder_path}")
        existed = target.is_dir()
        target.mkdir(parents=True, exist_ok=True)
        canonical_rel = self.rel_str(target)
        if instructions.strip():
            self.update_notebook_context_rule(canonical_rel, instructions.strip())
        return {
            "path": canonical_rel,
            "name": target.name,
            "created": not existed,
            "has_context": (target / "_context.md").is_file(),
        }

    def inspect_notebook(self, folder_path: str) -> dict[str, Any]:
        """Inspect notebook contents (notes count and paths) prior to deletion."""
        target = self.resolve_folder(folder_path)
        if not target.is_dir():
            raise FileNotFoundError(f"Notebook not found: {folder_path}")
        canonical_rel = self.rel_str(target)
        note_rels = [
            self.rel_str(p)
            for p in sorted(target.rglob("*"))
            if p.is_file()
            and p.suffix.lower() in ALLOWED_EXTENSIONS
            and not p.name.startswith("_context")
            and not any(part.startswith(".") for part in p.relative_to(target).parts)
        ]
        return {
            "path": canonical_rel,
            "name": target.name,
            "notes_count": len(note_rels),
            "notes": note_rels,
            "has_context": (target / "_context.md").is_file(),
        }

    def trash_notebook(self, folder_path: str) -> dict[str, Any]:
        """Move a notebook folder safely into vault/.trash instead of permanently deleting it."""
        info = self.inspect_notebook(folder_path)
        target = self.resolve_folder(info["path"])
        canonical_rel = info["path"]
        trash_dir = self.vault_dir / ".trash"
        trash_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        encoded_name = canonical_rel.replace("/", "__")
        candidate = trash_dir / f"{timestamp}__notebook__{encoded_name}"
        suffix = 2
        while candidate.exists():
            candidate = trash_dir / f"{timestamp}__notebook__{encoded_name}_{suffix}"
            suffix += 1
        target.rename(candidate)
        self._invalidate_link_cache()
        return {
            "original_path": canonical_rel,
            "trash_path": self.rel_str(candidate),
            "trashed_at": timestamp,
            "notes_count": info["notes_count"],
            "notes": info["notes"],
            "has_context": info["has_context"],
        }

    def restore_notebook(self, trash_path: str, target_path: str | None = None) -> dict[str, Any]:
        """Restore a soft-deleted notebook folder from vault/.trash back into the vault."""
        norm = trash_path.strip().lstrip("/").replace("\\", "/")
        if not norm.startswith(".trash/"):
            norm = f".trash/{norm}"
        trash_root = (self.vault_dir / ".trash").resolve()
        candidate = (self.vault_dir / norm).resolve()
        try:
            candidate.relative_to(trash_root)
        except ValueError as exc:
            raise ValueError(f"Path escapes .trash directory: {trash_path}") from exc
        if not candidate.is_dir():
            raise FileNotFoundError(f"Trashed notebook not found: {trash_path}")

        if target_path and target_path.strip():
            dest_rel = target_path.strip()
        else:
            name = candidate.name
            if "__notebook__" in name:
                rest = name.split("__notebook__", 1)[1]
                dest_rel = rest.replace("__", "/")
            elif "__" in name:
                dest_rel = name.split("__", 1)[1].replace("__", "/")
            else:
                dest_rel = name
        dest = self.resolve_folder(dest_rel)
        if dest.exists():
            raise ValueError(f"Destination notebook already exists: {self.rel_str(dest)}")
        dest.parent.mkdir(parents=True, exist_ok=True)
        candidate.rename(dest)
        self._invalidate_link_cache()
        restored_notes = [
            p
            for p in dest.rglob("*")
            if p.is_file()
            and p.suffix.lower() in ALLOWED_EXTENSIONS
            and not p.name.startswith("_context")
            and not any(part.startswith(".") for part in p.relative_to(dest).parts)
        ]
        return {
            "restored_path": self.rel_str(dest),
            "notes_count": len(restored_notes),
        }

    def update_notebook_context_rule(self, target_path: str, rule: str) -> dict[str, Any]:
        """Persist a specialization/instruction rule in the folder's _context.md."""
        norm = target_path.strip().lstrip("/").replace("\\", "/")
        candidate = (self.vault_dir / norm).resolve()
        try:
            candidate.relative_to(self.vault_dir)
        except ValueError as exc:
            raise ValueError(f"Path escapes vault directory: {target_path}") from exc

        if candidate.suffix.lower() in ALLOWED_EXTENSIONS:
            folder = candidate.parent
        else:
            folder = candidate
        folder.mkdir(parents=True, exist_ok=True)
        ctx_file = folder / "_context.md"
        rel_ctx = self.rel_str(ctx_file)
        timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        line = f"- ({timestamp}) {rule.strip()}"
        if ctx_file.is_file():
            existing = ctx_file.read_text(encoding="utf-8", errors="replace").rstrip()
            ctx_file.write_text(f"{existing}\n{line}\n", encoding="utf-8")
        else:
            folder_label = folder.relative_to(self.vault_dir).as_posix()
            header = f"# Notebook Context: {folder_label or 'Vault Root'}\n\n## Agent Rules\n{line}\n"
            ctx_file.write_text(header, encoding="utf-8")
        self._invalidate_link_cache()
        return self.read_note(rel_ctx)

    def import_chat(
        self,
        title: str,
        raw_text: str,
        folder: str = "",
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        """Convert pasted Gemini/ChatGPT transcripts, JSON exports, or plain text into a Markdown note."""
        clean_title = title.strip() or f"Imported Chat {datetime.now().strftime('%Y-%m-%d %H:%M')}"
        body_md = _format_imported_chat_body(clean_title, raw_text)

        slug = _sanitize_slug(clean_title)
        safe_folder = folder.strip().strip("/").replace("\\", "/")
        prefix = f"{safe_folder}/" if safe_folder else ""
        candidate_rel = f"{prefix}{slug}.md"
        idx = 2
        while (self.vault_dir / candidate_rel).exists():
            candidate_rel = f"{prefix}{slug}_{idx}.md"
            idx += 1

        fm: dict[str, Any] = {
            "title": clean_title,
            "source": "imported_chat",
            "imported_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tags": tags or ["imported-chat"],
        }
        full_md = dump_frontmatter(fm, body_md)
        return self.write_note(candidate_rel, full_md)

    def build_wikilink_graph(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """Build base nodes and wikilink edges for all non-context vault notes."""
        notes = self.list_notes(include_context=False)
        link_index = self._build_link_index()
        nodes_map: dict[str, dict[str, Any]] = {}
        for n in notes:
            nodes_map[n["path"]] = {
                "id": n["path"],
                "label": n["title"],
                "folder": n["folder"] or "Root",
                "tags": n["tags"],
                "author_model": n.get("author_model"),
                "word_count": n["word_count"],
                "degree": 0,
            }

        edges: list[dict[str, Any]] = []
        seen_pairs: set[tuple[str, str]] = set()
        for n in notes:
            src = n["path"]
            for raw_target in n["outgoing_raw"]:
                dst = self.resolve_wikilink(raw_target, link_index)
                if dst and dst in nodes_map and dst != src:
                    pair = (src, dst)
                    if pair not in seen_pairs:
                        seen_pairs.add(pair)
                        edges.append(
                            {
                                "source": src,
                                "target": dst,
                                "type": "wikilink",
                                "weight": 1.0,
                            }
                        )
                        nodes_map[src]["degree"] += 1
                        nodes_map[dst]["degree"] += 1

        return list(nodes_map.values()), edges


def _format_imported_chat_body(title: str, raw_text: str) -> str:
    """Normalize pasted Gemini/ChatGPT text or JSON into clean Markdown sections."""
    stripped = raw_text.strip()
    if not stripped:
        return f"# {title}\n\n*(Пустая заметка)*\n"

    # Try JSON chat export formats first
    if stripped.startswith("{") or stripped.startswith("["):
        turns = _try_parse_json_chat(stripped)
        if turns:
            lines = [f"# {title}\n"]
            for role, text in turns:
                label = "User" if role.lower() in ("user", "human", "you", "вы") else "Assistant"
                lines.append(f"## {label}\n\n{text.strip()}\n")
            return "\n".join(lines)

    # Detect pasted transcript turns (Gemini / ChatGPT / generic)
    turn_header_re = re.compile(
        r"^(?:You said:|Вы сказали:|You:|Вы:|User:|Пользователь:|Gemini said:|Gemini:|Model:|Assistant:|ChatGPT said:|ChatGPT:|Claude:)\s*$",
        re.IGNORECASE | re.MULTILINE,
    )
    inline_turn_re = re.compile(
        r"^(You said|Вы сказали|You|Вы|User|Пользователь|Gemini said|Gemini|Model|Assistant|ChatGPT said|ChatGPT|Claude):\s+(.+)$",
        re.IGNORECASE | re.MULTILINE,
    )

    if turn_header_re.search(stripped):
        parts = turn_header_re.split(stripped)
        headers = turn_header_re.findall(stripped)
        if headers:
            lines = [f"# {title}\n"]
            preamble = parts[0].strip()
            if preamble:
                lines.append(f"{preamble}\n")
            for hdr, body in zip(headers, parts[1:]):
                clean_hdr = hdr.strip().rstrip(":").lower()
                label = (
                    "User"
                    if any(k in clean_hdr for k in ("you", "вы", "user", "польз"))
                    else "Assistant"
                )
                if body.strip():
                    lines.append(f"## {label}\n\n{body.strip()}\n")
            return "\n".join(lines)

    if len(inline_turn_re.findall(stripped)) >= 2:
        formatted = inline_turn_re.sub(
            lambda m: (
                f"\n## {'User' if any(k in m.group(1).lower() for k in ('you', 'вы', 'user', 'польз')) else 'Assistant'}\n\n{m.group(2)}"
            ),
            stripped,
        )
        return f"# {title}\n\n{formatted.strip()}\n"

    # Already Markdown or plain notes
    if H1_RE.search(stripped):
        return stripped if stripped.endswith("\n") else f"{stripped}\n"
    return f"# {title}\n\n{stripped}\n"


def _try_parse_json_chat(raw_json: str) -> list[tuple[str, str]]:
    """Best-effort extraction of (role, text) turns from common LLM chat JSON exports."""
    try:
        data = json.loads(raw_json)
    except json.JSONDecodeError:
        return []

    turns: list[tuple[str, str]] = []

    def _extract_text(val: Any) -> str:
        if isinstance(val, str):
            return val
        if isinstance(val, list):
            parts = []
            for item in val:
                if isinstance(item, str):
                    parts.append(item)
                elif isinstance(item, dict) and "text" in item:
                    parts.append(str(item["text"]))
            return "\n".join(p for p in parts if p)
        if isinstance(val, dict):
            if "parts" in val:
                return _extract_text(val["parts"])
            if "text" in val:
                return str(val["text"])
            if "content" in val:
                return _extract_text(val["content"])
        return ""

    if isinstance(data, list):
        for item in data:
            if not isinstance(item, dict):
                continue
            role = str(item.get("role") or item.get("author") or item.get("sender") or "assistant")
            text = _extract_text(item.get("content") or item.get("parts") or item.get("text") or "")
            if text.strip():
                turns.append((role, text))
    elif isinstance(data, dict):
        # ChatGPT export mapping or generic messages list
        for key in ("messages", "history", "turns", "contents"):
            if isinstance(data.get(key), list):
                return _try_parse_json_chat(json.dumps(data[key]))
        if isinstance(data.get("mapping"), dict):
            for node in data["mapping"].values():
                msg = (node or {}).get("message")
                if not isinstance(msg, dict):
                    continue
                role = (msg.get("author") or {}).get("role", "assistant")
                if role == "system":
                    continue
                text = _extract_text(msg.get("content") or "")
                if text.strip():
                    turns.append((role, text))

    return turns

"""Dynamic context-driven Agent Skills loader and notebook-aware specialization router."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import yaml

from backend.rag import LocalEmbedder
from backend.vault import VaultManager, extract_tags, extract_title, parse_frontmatter

TOKEN_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9_-]{2,}", re.UNICODE)
SKILL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,60}$")

_CYRILLIC_MAP = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def _slugify_skill_id(name: str) -> str:
    translit = "".join(_CYRILLIC_MAP.get(ch, ch) for ch in name.strip().lower())
    slug = re.sub(r"[^a-z0-9_-]+", "-", translit).strip("-_")
    if not slug:
        return f"role-{uuid.uuid4().hex[:8]}"
    return slug[:56]


@dataclass
class SkillDefinition:
    """Loaded modular skill parsed from skills/*.md."""

    id: str
    name: str
    icon: str
    description: str
    keywords: list[str]
    folders: list[str]
    instructions: str
    path: str
    is_fallback: bool = False


class SkillRegistry:
    """Loads skills from disk and resolves specialization from notebook context + query."""

    def __init__(self, skills_dir: Path) -> None:
        self.skills_dir = skills_dir.resolve()
        self.skills_dir.mkdir(parents=True, exist_ok=True)
        self._skill_vec_cache: tuple[str, tuple[str, ...], list[np.ndarray]] | None = None

    def list_skills(self) -> list[SkillDefinition]:
        skills: list[SkillDefinition] = []
        for p in sorted(self.skills_dir.glob("*.md")):
            raw = p.read_text(encoding="utf-8", errors="replace")
            fm, body = parse_frontmatter(raw)
            sid = str(fm.get("id") or p.stem).strip()
            name = str(fm.get("name") or sid).strip()
            icon = str(fm.get("icon") or "sparkles").strip()
            description = str(fm.get("description") or "").strip()
            raw_keywords = fm.get("keywords") or []
            if isinstance(raw_keywords, str):
                raw_keywords = [k.strip() for k in raw_keywords.split(",")]
            keywords = [str(k).strip().lower() for k in raw_keywords if str(k).strip()]
            raw_folders = fm.get("folders") or []
            if isinstance(raw_folders, str):
                raw_folders = [f.strip() for f in raw_folders.split(",")]
            folders = [str(f).strip().lower() for f in raw_folders if str(f).strip()]
            is_fallback = bool(fm.get("fallback", False))
            skills.append(
                SkillDefinition(
                    id=sid,
                    name=name,
                    icon=icon,
                    description=description,
                    keywords=keywords,
                    folders=folders,
                    instructions=body.strip(),
                    path=p.name,
                    is_fallback=is_fallback,
                )
            )
        return skills

    def get_skill(self, skill_id: str) -> SkillDefinition | None:
        key = skill_id.strip().lower()
        for sk in self.list_skills():
            if sk.id.lower() == key:
                return sk
        return None

    def save_skill(
        self,
        *,
        name: str,
        instructions: str,
        description: str = "",
        icon: str = "sparkles",
        folders: list[str] | None = None,
        keywords: list[str] | None = None,
        skill_id: str | None = None,
        must_exist: bool = False,
    ) -> SkillDefinition:
        """Create or update a role markdown file under skills_dir."""
        clean_name = name.strip()
        clean_instructions = instructions.strip()
        if not clean_name:
            raise ValueError("Укажите название роли.")
        if not clean_instructions:
            raise ValueError("Укажите инструкции (системный промпт) для роли.")

        clean_icon = icon.strip() or "sparkles"
        clean_desc = description.strip()
        clean_folders = [f.strip().lower() for f in (folders or []) if f.strip()]
        clean_keywords = [k.strip().lower() for k in (keywords or []) if k.strip()]

        is_fallback = False
        if must_exist:
            if not skill_id:
                raise ValueError("Укажите ID роли.")
            existing = self.get_skill(skill_id)
            if not existing:
                raise FileNotFoundError(f"Роль не найдена: {skill_id}")
            sid = existing.id
            is_fallback = existing.is_fallback
            target = (self.skills_dir / existing.path).resolve()
        else:
            existing_ids = {s.id.lower() for s in self.list_skills()}
            if skill_id and skill_id.strip():
                sid = skill_id.strip().lower()
                if not SKILL_ID_RE.match(sid):
                    raise ValueError(
                        "ID роли может содержать только латинские буквы в нижнем регистре, цифры, '-' и '_'."
                    )
                if sid in existing_ids or (self.skills_dir / f"{sid}.md").exists():
                    raise ValueError(f"Роль с ID «{sid}» уже существует.")
            else:
                base = _slugify_skill_id(clean_name)
                sid = base
                idx = 2
                while sid.lower() in existing_ids or (self.skills_dir / f"{sid}.md").exists():
                    sid = f"{base}-{idx}"
                    idx += 1
            target = (self.skills_dir / f"{sid}.md").resolve()

        if not target.is_relative_to(self.skills_dir):
            raise ValueError("Недопустимый путь файла роли.")

        meta: dict[str, Any] = {
            "id": sid,
            "name": clean_name,
            "icon": clean_icon,
            "description": clean_desc,
            "folders": clean_folders,
            "keywords": clean_keywords,
        }
        if is_fallback:
            meta["fallback"] = True

        yaml_block = yaml.safe_dump(meta, allow_unicode=True, sort_keys=False).strip()
        content = f"---\n{yaml_block}\n---\n\n{clean_instructions}\n"
        target.write_text(content, encoding="utf-8")

        saved = self.get_skill(sid)
        if not saved:
            raise RuntimeError(f"Не удалось перечитать сохранённую роль: {sid}")
        return saved

    def delete_skill(self, skill_id: str) -> bool:
        """Delete a custom role markdown file (fallback roles are protected)."""
        existing = self.get_skill(skill_id)
        if not existing:
            return False
        if existing.is_fallback:
            raise ValueError("Базовую роль нельзя удалить.")
        target = (self.skills_dir / existing.path).resolve()
        if not target.is_relative_to(self.skills_dir):
            raise ValueError("Недопустимый путь файла роли.")
        if not target.is_file():
            return False
        target.unlink()
        return True

    def resolve_specialization(
        self,
        vault: VaultManager,
        embedder: LocalEmbedder,
        query: str,
        active_note: str | None = None,
        scope_paths: list[str] | None = None,
        pinned_skills: list[str] | None = None,
        notebook: str | None = None,
    ) -> dict[str, Any]:
        """Inspect notebook context + query and automatically select active skills."""
        all_skills = self.list_skills()
        if not all_skills:
            return {
                "active_skills": [],
                "notebook_rules": "",
                "context_files": [],
                "context_summary_paths": [],
                "compiled_instructions": "",
            }

        # Collect paths that represent the user's current notebook focus
        clean_nb = (notebook or "").strip().strip("/").replace("\\", "/")

        def _in_nb(path: str) -> bool:
            return path == clean_nb or path.startswith(f"{clean_nb}/")

        context_paths: list[str] = []
        if active_note and (not clean_nb or _in_nb(active_note)):
            context_paths.append(active_note)
        for p in list(scope_paths or []):
            if p and (not clean_nb or _in_nb(p)) and p not in context_paths:
                context_paths.append(p)
        if clean_nb and clean_nb not in context_paths:
            context_paths.append(clean_nb)

        nb_ctx = vault.get_notebook_context(context_paths)

        # Build rich context sample from active/checked notes (titles, folders, tags, snippet)
        context_snippets: list[str] = []
        folder_hints: set[str] = set()
        if clean_nb:
            for part in clean_nb.lower().split("/"):
                if part:
                    folder_hints.add(part)
        tag_hints: set[str] = set()
        for rel in context_paths[:6]:
            if not rel.lower().endswith(".md"):
                continue
            try:
                note_file = vault.resolve_path(rel)
                if not note_file.is_file():
                    continue
                canonical_rel = vault.rel_str(note_file)
                raw_note = note_file.read_text(encoding="utf-8", errors="replace")
            except ValueError:
                continue
            fm, body = parse_frontmatter(raw_note)
            note_title = extract_title(canonical_rel, fm, body)
            note_tags = extract_tags(fm, body)
            folder = Path(canonical_rel).parent.as_posix().lower()
            if folder and folder != ".":
                for part in folder.split("/"):
                    folder_hints.add(part)
            for t in note_tags:
                tag_hints.add(t.lower())
            snippet = body[:1400].strip()
            context_snippets.append(f"Note: {note_title} ({canonical_rel})\nTags: {', '.join(note_tags)}\n{snippet}")

        combined_text = f"{query}\n\n" + "\n\n".join(context_snippets)
        combined_lower = combined_text.lower()
        combined_tokens = set(TOKEN_RE.findall(combined_lower))

        # Semantic similarity between (notebook context + query) and skill descriptions
        skill_texts = [f"{sk.name}. {sk.description}. {' '.join(sk.keywords)}" for sk in all_skills]
        sem_scores: list[float] = [0.0] * len(all_skills)
        try:
            q_vec = embedder.embed_query(combined_text[:2000])
            skill_texts_key = tuple(skill_texts)
            if (
                self._skill_vec_cache is not None
                and self._skill_vec_cache[0] == embedder.signature
                and self._skill_vec_cache[1] == skill_texts_key
            ):
                s_vecs = self._skill_vec_cache[2]
            else:
                s_vecs = embedder.embed_texts(skill_texts)
                self._skill_vec_cache = (embedder.signature, skill_texts_key, s_vecs)
            for idx, sv in enumerate(s_vecs):
                sem_scores[idx] = float(np.dot(q_vec, sv))
        except Exception:
            pass

        pinned_ui = {s.strip().lower() for s in (pinned_skills or []) if s.strip()}
        pinned_nb = {s.strip().lower() for s in nb_ctx.get("pinned_skills", []) if s.strip()}

        scored: list[tuple[SkillDefinition, float, str]] = []
        for idx, sk in enumerate(all_skills):
            sid_low = sk.id.lower()
            score = max(0.0, sem_scores[idx]) * 2.0
            reasons: list[str] = []

            if sid_low in pinned_ui:
                score += 100.0
                reasons.append("закреплён в чате")
            if sid_low in pinned_nb:
                score += 50.0
                reasons.append("из настроек блокнота")

            folder_hits = [f for f in sk.folders if f in folder_hints]
            if folder_hits:
                score += 2.4
                reasons.append(f"папка «{folder_hits[0]}»")

            kw_hits: list[str] = []
            for kw in sk.keywords:
                matched = False
                if kw in tag_hints or kw in combined_tokens or (" " in kw and kw in combined_lower):
                    matched = True
                elif " " not in kw and len(kw) >= 6:
                    stem = kw[: max(5, len(kw) - 2)]
                    if any(tok.startswith(stem) for tok in combined_tokens):
                        matched = True
                if matched:
                    kw_hits.append(kw)
            if kw_hits:
                score += min(4.8, 1.1 + (len(kw_hits) - 1) * 0.85)
                reasons.append(f"контекст: {', '.join(kw_hits[:3])}")

            if sem_scores[idx] > 0.25 and not reasons and not sk.is_fallback:
                reasons.append("семантика блокнота")

            if sk.is_fallback and not reasons:
                score = 0.2
                reasons.append("базовый режим")

            scored.append((sk, score, " · ".join(reasons) if reasons else "авто"))

        scored.sort(key=lambda x: x[1], reverse=True)

        selected: list[tuple[SkillDefinition, float, str]] = []
        for sk, score, reason in scored:
            sid_low = sk.id.lower()
            if sid_low in pinned_ui or sid_low in pinned_nb:
                selected.append((sk, score, reason))
                continue
            if sk.is_fallback:
                continue
            if score >= 1.25 and len(selected) < 2:
                selected.append((sk, score, reason))

        # Allow a 3rd skill if synthesis-critic explicitly matched alongside 2 domain skills
        if len(selected) == 2 and all(s[0].id != "synthesis-critic" for s in selected):
            for sk, score, reason in scored:
                if sk.id == "synthesis-critic" and score >= 1.5:
                    selected.append((sk, score, reason))
                    break

        if not selected:
            fallbacks = [item for item in scored if item[0].is_fallback]
            selected = fallbacks[:1] if fallbacks else scored[:1]

        active_skills_payload = [
            {
                "id": sk.id,
                "name": sk.name,
                "icon": sk.icon,
                "description": sk.description,
                "reason": reason,
                "score": round(score, 2),
                "pinned": sk.id.lower() in pinned_ui or sk.id.lower() in pinned_nb,
            }
            for sk, score, reason in selected
        ]

        sections: list[str] = []
        if nb_ctx["rules_text"]:
            sections.append(
                "### Правила текущего блокнота (_context.md / frontmatter)\n"
                + nb_ctx["rules_text"]
            )
        for sk, _, reason in selected:
            sections.append(
                f"### Активный навык: {sk.name} (`{sk.id}` — {reason})\n{sk.instructions}"
            )

        return {
            "active_skills": active_skills_payload,
            "notebook_rules": nb_ctx["rules_text"],
            "context_files": nb_ctx["context_files"],
            "context_summary_paths": context_paths,
            "compiled_instructions": "\n\n".join(sections),
        }

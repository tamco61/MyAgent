"""OpenAI Agents SDK ReAct runner connected to Vault MCP Server and Dynamic Skills."""

from __future__ import annotations

import asyncio
import html
import ipaddress
import json
import os
import re
import socket
import sys
import xml.etree.ElementTree as ET
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Any
from urllib.parse import quote, urljoin, urlparse

import httpx
from agents import Agent, OpenAIChatCompletionsModel, RunConfig, Runner, function_tool, set_tracing_disabled
from agents.exceptions import MaxTurnsExceeded
from agents.mcp import MCPServerStdio
from agents.run import CallModelData, ModelInputData
from openai.types.responses import ResponseTextDeltaEvent

from backend.config import Settings
from backend.rag import RagEngine
from backend.skills import SkillRegistry
from backend.vault import VaultManager

set_tracing_disabled(True)

TAG_STRIP_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
CYRILLIC_RE = re.compile(r"[А-Яа-яЁё]")


async def _search_wikipedia(client: httpx.AsyncClient, lang: str, query: str, limit: int = 3) -> list[dict[str, str]]:
    resp = await client.get(
        f"https://{lang}.wikipedia.org/w/api.php",
        params={"action": "query", "list": "search", "srsearch": query, "format": "json", "srlimit": limit},
    )
    if resp.status_code != 200:
        return []
    hits = resp.json().get("query", {}).get("search", [])
    out: list[dict[str, str]] = []
    for h in hits:
        title = str(h.get("title") or "").strip()
        if not title:
            continue
        snip = html.unescape(TAG_STRIP_RE.sub("", str(h.get("snippet") or ""))).strip()
        url = f"https://{lang}.wikipedia.org/wiki/{quote(title.replace(' ', '_'))}"
        out.append({"source": f"wikipedia:{lang}", "title": title, "url": url, "snippet": snip})
    return out


async def _search_arxiv(client: httpx.AsyncClient, query: str, limit: int = 3) -> list[dict[str, str]]:
    resp = await client.get(
        "https://export.arxiv.org/api/query",
        params={"search_query": f"all:{query}", "max_results": limit},
    )
    if resp.status_code != 200:
        return []
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    root = ET.fromstring(resp.text)
    out: list[dict[str, str]] = []
    for entry in root.findall("atom:entry", ns)[:limit]:
        title = WHITESPACE_RE.sub(" ", (entry.findtext("atom:title", default="", namespaces=ns) or "")).strip()
        summary = WHITESPACE_RE.sub(" ", (entry.findtext("atom:summary", default="", namespaces=ns) or "")).strip()
        link = (entry.findtext("atom:id", default="", namespaces=ns) or "").strip()
        if title and link:
            out.append({"source": "arxiv", "title": title, "url": link, "snippet": summary[:320]})
    return out


async def _search_hn(client: httpx.AsyncClient, query: str, limit: int = 3) -> list[dict[str, str]]:
    resp = await client.get(
        "https://hn.algolia.com/api/v1/search",
        params={"query": query, "hitsPerPage": limit},
    )
    if resp.status_code != 200:
        return []
    out: list[dict[str, str]] = []
    for hit in resp.json().get("hits", [])[:limit]:
        title = str(hit.get("title") or "").strip()
        url = str(hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID', '')}").strip()
        if title:
            pts = hit.get("points") or 0
            out.append(
                {
                    "source": "hackernews",
                    "title": title,
                    "url": url,
                    "snippet": f"Points: {pts} | Author: {hit.get('author', 'unknown')}",
                }
            )
    return out


async def _web_search_impl(query: str) -> str:
    """Query public open knowledge APIs (Wikipedia RU/EN, ArXiv, HN Algolia) concurrently."""
    headers = {"User-Agent": "SynapseVaultResearch/1.0 (https://github.com/local)"}
    has_cyrillic = bool(CYRILLIC_RE.search(query))
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True, headers=headers) as client:
            tasks = [_search_wikipedia(client, "ru" if has_cyrillic else "en", query, limit=3)]
            if not has_cyrillic:
                tasks.append(_search_arxiv(client, query, limit=3))
                tasks.append(_search_hn(client, query, limit=3))
            else:
                tasks.append(_search_wikipedia(client, "en", query, limit=2))
            batches = await asyncio.gather(*tasks, return_exceptions=True)

        results: list[dict[str, str]] = []
        for batch in batches:
            if isinstance(batch, list):
                results.extend(batch)
        return json.dumps({"query": query, "results": results}, ensure_ascii=False, indent=2)
    except Exception as exc:
        return json.dumps({"query": query, "error": f"Web search unavailable: {exc}", "results": []}, ensure_ascii=False)


_MAX_FETCH_BYTES = 512 * 1024


def _validate_public_url(url: str) -> None:
    """Block SSRF against loopback, private, link-local, and non-HTTP URLs."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http/https URLs are allowed.")
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("Invalid URL hostname.")
    if host == "localhost" or host.endswith(".local") or host.endswith(".internal"):
        raise ValueError(f"Access to internal host {host!r} is blocked.")

    def _check_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> None:
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ValueError(f"Access to private/local IP {ip_obj} is blocked.")

    try:
        ip_literal = ipaddress.ip_address(host)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        _check_ip(ip_literal)
        return

    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve host {host!r}: {exc}") from exc

    for info in infos:
        sockaddr = info[4]
        if not sockaddr:
            continue
        addr_str = str(sockaddr[0]).split("%", 1)[0]
        try:
            _check_ip(ipaddress.ip_address(addr_str))
        except ValueError as exc:
            if "is blocked" in str(exc):
                raise


async def _fetch_webpage_impl(url: str) -> str:
    headers = {"User-Agent": "SynapseVaultResearch/1.0 (https://github.com/local)"}
    try:
        current_url = url
        raw_bytes = bytearray()
        final_url = url
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False, headers=headers) as client:
            for _ in range(4):
                _validate_public_url(current_url)
                async with client.stream("GET", current_url) as resp:
                    if resp.status_code in (301, 302, 303, 307, 308):
                        location = resp.headers.get("location")
                        if not location:
                            raise ValueError("Redirect missing Location header.")
                        current_url = urljoin(current_url, location)
                        continue
                    resp.raise_for_status()
                    final_url = str(resp.url)
                    async for chunk in resp.aiter_bytes():
                        remaining = _MAX_FETCH_BYTES - len(raw_bytes)
                        if remaining <= 0:
                            break
                        raw_bytes.extend(chunk[:remaining])
                        if len(raw_bytes) >= _MAX_FETCH_BYTES:
                            break
                    break
            else:
                raise ValueError("Too many redirects.")

        raw = raw_bytes.decode("utf-8", errors="replace")
        cleaned = re.sub(r"<(script|style|noscript)[^>]*>.*?</\1>", " ", raw, flags=re.DOTALL | re.IGNORECASE)
        text = html.unescape(TAG_STRIP_RE.sub(" ", cleaned))
        text = WHITESPACE_RE.sub(" ", text).strip()
        return json.dumps({"url": final_url, "excerpt": text[:5000]}, ensure_ascii=False, indent=2)
    except Exception as exc:
        return json.dumps({"url": url, "error": str(exc)}, ensure_ascii=False)


@function_tool
async def web_search(query: str) -> str:
    """Search public knowledge sources (Wikipedia, ArXiv papers, HackerNews tech) for facts beyond local notes."""
    return await _web_search_impl(query)


@function_tool
async def fetch_webpage(url: str) -> str:
    """Fetch and extract readable plain text from a public URL (first ~5000 chars)."""
    return await _fetch_webpage_impl(url)


class VaultMCPManager:
    """Manages a persistent MCPServerStdio process for low-latency tool calls."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.server: MCPServerStdio | None = None
        self._lock = asyncio.Lock()

    def _build_server(self) -> MCPServerStdio:
        env = dict(os.environ)
        env["VAULT_DIR"] = str(self.settings.vault_dir)
        env["SKILLS_DIR"] = str(self.settings.skills_dir)
        env["DATA_DIR"] = str(self.settings.data_dir)
        env["EMBEDDING_PROVIDER"] = self.settings.embedding_provider
        env["EMBEDDING_MODEL"] = self.settings.embedding_model
        return MCPServerStdio(
            name="synapse-vault-mcp",
            params={
                "command": sys.executable,
                "args": ["-m", "backend.mcp_server"],
                "cwd": str(self.settings.root_dir),
                "env": env,
            },
            cache_tools_list=True,
            client_session_timeout_seconds=30.0,
        )

    async def start(self) -> None:
        async with self._lock:
            if self.server is not None:
                return
            srv = self._build_server()
            await srv.connect()
            self.server = srv

    async def stop(self) -> None:
        async with self._lock:
            if self.server is not None:
                try:
                    await self.server.cleanup()
                finally:
                    self.server = None

    async def get_server(self) -> MCPServerStdio:
        async with self._lock:
            if self.server is None or getattr(self.server, "session", None) is None:
                if self.server is not None:
                    try:
                        await self.server.cleanup()
                    finally:
                        self.server = None
                srv = self._build_server()
                await srv.connect()
                self.server = srv
            return self.server


def _unwrap_mcp_output_text(raw_output: Any) -> str:
    """Unwrap MCP TextContent dict/list wrappers into readable plain/JSON text."""
    if isinstance(raw_output, dict) and raw_output.get("type") == "text" and isinstance(raw_output.get("text"), str):
        return raw_output["text"]
    if isinstance(raw_output, list):
        parts = [_unwrap_mcp_output_text(item) for item in raw_output]
        return "\n".join(p for p in parts if p)
    if isinstance(raw_output, str):
        stripped = raw_output.strip()
        if stripped.startswith("{") or stripped.startswith("["):
            try:
                inner = json.loads(stripped)
                if isinstance(inner, dict) and inner.get("type") == "text" and isinstance(inner.get("text"), str):
                    return inner["text"]
                if isinstance(inner, list):
                    return "\n".join(_unwrap_mcp_output_text(x) for x in inner)
            except Exception:
                pass
        return raw_output
    return json.dumps(raw_output, ensure_ascii=False, default=str)


_NOTE_CITATION_TOOLS = frozenset(
    {
        "read_note",
        "search_vault",
        "list_notes",
        "write_or_update_note",
        "save_chat_message_to_note",
        "restore_note",
    }
)
_NON_MUTATING_STATUSES = frozenset({"confirmation_required", "blocked_no_preview", "blocked_same_turn"})


def _tool_output_succeeded(out_text: str) -> bool:
    """Return True if a tool JSON response did not report an error or blocked confirmation."""
    try:
        parsed = json.loads(out_text)
    except Exception:
        return True
    if not isinstance(parsed, dict):
        return True
    if parsed.get("error"):
        return False
    status = str(parsed.get("status") or "")
    return status not in _NON_MUTATING_STATUSES


def _extract_citations_from_tool_output(
    raw_output: Any,
    tool_name: str | None = None,
) -> list[str]:
    """Pull cited note paths from note-returning MCP tool outputs (search_vault, read_note, etc.)."""
    if tool_name is not None and tool_name not in _NOTE_CITATION_TOOLS:
        return []

    text = _unwrap_mcp_output_text(raw_output)
    found: list[str] = []
    try:
        parsed = json.loads(text)
    except Exception:
        parsed = None

    if isinstance(parsed, dict):
        if parsed.get("error") or str(parsed.get("status") or "") in _NON_MUTATING_STATUSES:
            return []
        if isinstance(parsed.get("path"), str):
            found.append(parsed["path"])
        for hit in parsed.get("hits", []) if isinstance(parsed.get("hits"), list) else []:
            if isinstance(hit, dict) and isinstance(hit.get("note_path"), str):
                # Ignore weak fallback hits on unrelated topics so irrelevant notes aren't shown as citations
                sem = float(hit.get("semantic_sim") or 0.0)
                score = float(hit.get("score") or 0.0)
                if sem >= 0.22 or score >= 0.025 or hit.get("in_scope"):
                    found.append(hit["note_path"])
        for n in parsed.get("notes", []) if isinstance(parsed.get("notes"), list) else []:
            if isinstance(n, dict) and isinstance(n.get("path"), str):
                found.append(n["path"])

    # Deduplicate preserving order
    unique: list[str] = []
    for p in found:
        if p and p not in unique:
            unique.append(p)
    return unique


def _filter_clean_history(
    history: list[dict[str, Any]],
    current_message: str,
) -> list[dict[str, Any]]:
    """Remove failed assistant turns and their immediately retried duplicate user prompts."""
    if not history:
        return []
    skip_indices: set[int] = set()
    curr_norm = current_message.strip()
    for idx, msg in enumerate(history):
        if (msg.get("meta") or {}).get("error"):
            skip_indices.add(idx)
            if idx > 0 and history[idx - 1].get("role") == "user":
                prev_text = str(history[idx - 1].get("content") or "").strip()
                has_later_retry = prev_text == curr_norm or any(
                    m.get("role") == "user" and str(m.get("content") or "").strip() == prev_text
                    for m in history[idx + 1 :]
                )
                if has_later_retry:
                    skip_indices.add(idx - 1)
    return [m for idx, m in enumerate(history) if idx not in skip_indices]


def _format_history_prompt(
    history: list[dict[str, Any]],
    current_message: str,
    limit: int = 16,
    total_char_budget: int = 36000,
    per_msg_cap: int = 20000,
) -> str:
    """Build clean conversational input, skipping error turns/retries and preserving recent long reports."""
    clean_history = _filter_clean_history(history, current_message)
    recent = clean_history[-limit:] if clean_history else []
    if not recent:
        return current_message

    formatted_rev: list[str] = []
    remaining = total_char_budget
    for msg in reversed(recent):
        raw_text = str(msg.get("content") or "").strip()
        cap = min(per_msg_cap, remaining)
        if cap < 200:
            break
        if len(raw_text) > cap:
            content = raw_text[: cap - 24] + "\n...[сокращено]..."
        else:
            content = raw_text
        remaining -= len(content)

        if msg.get("role") == "user":
            label = "**Пользователь:**"
        else:
            mid = msg.get("id")
            label = f"**Ассистент (msg_id={mid}):**" if mid else "**Ассистент:**"
        formatted_rev.append(f"{label} {content}")

    if not formatted_rev:
        return current_message

    lines = ["### История текущего диалога (для контекста):"]
    lines.extend(reversed(formatted_rev))
    lines.append("\n### Текущий запрос пользователя:")
    lines.append(current_message)
    return "\n\n".join(lines)


COMPACT_TRIGGER_MESSAGES = 14
COMPACT_TRIGGER_CHARS = 28_000
COMPACT_KEEP_RECENT = 8
COMPACT_MIN_DELTA_MESSAGES = 6
COMPACT_MIN_DELTA_CHARS = 8_000
SUMMARY_MAX_CHARS = 3_500


def _select_messages_for_compaction(
    clean_history: list[dict[str, Any]],
    existing_summary: str,
    summary_until_msg_id: int,
    *,
    force: bool = False,
    keep_recent: int = COMPACT_KEEP_RECENT,
) -> tuple[list[dict[str, Any]], int]:
    """Select unsummarized older turns eligible for LLM rolling compaction."""
    if len(clean_history) <= keep_recent:
        return [], summary_until_msg_id

    older_pool = clean_history[:-keep_recent]
    delta = [m for m in older_pool if int(m.get("id") or 0) > summary_until_msg_id]
    if not delta:
        return [], summary_until_msg_id

    new_until_id = int(delta[-1].get("id") or summary_until_msg_id)
    if force:
        return delta, new_until_id

    total_chars = sum(len(str(m.get("content") or "")) for m in clean_history)
    if len(clean_history) < COMPACT_TRIGGER_MESSAGES and total_chars < COMPACT_TRIGGER_CHARS:
        return [], summary_until_msg_id

    delta_chars = sum(len(str(m.get("content") or "")) for m in delta)
    if (
        len(delta) >= COMPACT_MIN_DELTA_MESSAGES
        or delta_chars >= COMPACT_MIN_DELTA_CHARS
        or (not existing_summary.strip() and len(older_pool) >= 4)
    ):
        return delta, new_until_id
    return [], summary_until_msg_id


async def _compact_history_with_llm(
    client: Any,
    model_name: str,
    existing_summary: str,
    delta_messages: list[dict[str, Any]],
) -> str | None:
    """Summarize unsummarized older dialogue turns into a concise factual Russian Markdown digest."""
    if not delta_messages:
        return existing_summary.strip() or None

    transcript_parts: list[str] = []
    remaining = 22_000
    for m in delta_messages:
        role_label = "Пользователь" if m.get("role") == "user" else "Ассистент"
        raw_text = str(m.get("content") or "").strip()
        if not raw_text:
            continue
        cites = (m.get("meta") or {}).get("citations") or []
        cite_str = f"\n[Заметки: {', '.join(str(c) for c in cites[:8])}]" if cites else ""
        cap = min(3_500, remaining) - len(cite_str)
        if cap < 150:
            break
        snippet = raw_text if len(raw_text) <= cap else (raw_text[: cap - 20] + "\n...[сокращено]...")
        entry = f"**{role_label}:** {snippet}{cite_str}"
        transcript_parts.append(entry)
        remaining -= len(entry)

    if not transcript_parts:
        return existing_summary.strip() or None

    prev_block = (
        f"### Предыдущая сводка диалога (нужно обновить и объединить без дублей):\n{existing_summary.strip()}\n\n"
        if existing_summary.strip()
        else ""
    )
    user_prompt = (
        f"{prev_block}"
        f"### Новые реплики для включения в сводку:\n"
        + "\n\n".join(transcript_parts)
        + f"\n\nСоставь единую компактную фактическую сводку на русском языке (максимум {SUMMARY_MAX_CHARS} символов) строго по 4 пунктам:\n"
        "1. **Цель и тема диалога**\n"
        "2. **Ключевые факты, выводы и принятые решения**\n"
        "3. **Затронутые заметки и блокноты** (сохраняй точные пути файлов и термины)\n"
        "4. **Ограничения, предпочтения и открытые вопросы**\n\n"
        "Без воды и вводных слов — только сжатая суть для продолжения работы агента."
    )
    compact_messages = [
        {
            "role": "system",
            "content": "Ты — модуль сжатия контекста диалога. Сохраняй точные пути заметок, числа, термины и решения.",
        },
        {"role": "user", "content": user_prompt},
    ]

    try:
        try:
            resp = await asyncio.wait_for(
                client.chat.completions.create(
                    model=model_name,
                    messages=compact_messages,
                    temperature=0.2,
                    max_tokens=1000,
                ),
                timeout=35.0,
            )
        except Exception as first_exc:
            if "temperature" in str(first_exc).lower():
                resp = await asyncio.wait_for(
                    client.chat.completions.create(
                        model=model_name,
                        messages=compact_messages,
                        max_tokens=1000,
                    ),
                    timeout=35.0,
                )
            else:
                raise
        choices = getattr(resp, "choices", None) or []
        text = str(getattr(getattr(choices[0], "message", None), "content", "") or "").strip() if choices else ""
        if not text:
            return None
        if len(text) > SUMMARY_MAX_CHARS:
            text = text[: SUMMARY_MAX_CHARS - 3].rstrip() + "..."
        return text
    except Exception:
        return None


async def compact_session_history(
    *,
    settings: Settings,
    rag: RagEngine,
    session_id: str,
    force: bool = True,
) -> dict[str, Any]:
    """Run LLM compaction for a session on demand and persist updated summary in SQLite."""
    session_info = rag.get_session(session_id)
    if not session_info:
        raise FileNotFoundError(f"Session not found: {session_id}")

    provider_cfg = settings.resolve_provider()
    if not provider_cfg["configured"]:
        raise ValueError(provider_cfg["missing_hint"])

    existing_summary = (session_info.get("summary") or "").strip()
    summary_until_id = int(session_info.get("summary_until_msg_id") or 0)
    clean_history = _filter_clean_history(rag.get_session_messages(session_id), "")
    delta, new_until_id = _select_messages_for_compaction(
        clean_history,
        existing_summary,
        summary_until_id,
        force=force,
    )
    if not delta:
        return {
            "session_id": session_id,
            "compacted_messages": 0,
            "summary": existing_summary,
            "summary_until_msg_id": summary_until_id,
            "summary_chars": len(existing_summary),
        }

    client, model_name = settings.create_openai_client()
    try:
        new_summary = await _compact_history_with_llm(client, model_name, existing_summary, delta)
        if not new_summary:
            raise RuntimeError("Не удалось сжать историю диалога через текущую модель.")
        rag.update_session_summary(session_id, new_summary, new_until_id)
        return {
            "session_id": session_id,
            "compacted_messages": len(delta),
            "summary": new_summary,
            "summary_until_msg_id": new_until_id,
            "summary_chars": len(new_summary),
        }
    finally:
        await client.close()


def _build_chat_input_messages(
    history: list[dict[str, Any]],
    current_message: str,
    limit: int = 16,
    total_char_budget: int = 32000,
    per_msg_cap: int = 16000,
    session_summary: str = "",
    summary_until_msg_id: int = 0,
) -> list[dict[str, str]]:
    """Build native role-separated message array with persistent LLM summary and fallback digest."""
    clean_history = _filter_clean_history(history, current_message)
    if summary_until_msg_id > 0:
        clean_history = [m for m in clean_history if int(m.get("id") or 0) > summary_until_msg_id]

    clean_summary = session_summary.strip()
    messages: list[dict[str, str]] = []
    if clean_summary:
        messages.append(
            {
                "role": "user",
                "content": f"[Сводка ранней части диалога (автокомпакция)]\n{clean_summary}",
            }
        )
        messages.append(
            {
                "role": "assistant",
                "content": "Принято, опираюсь на эту сводку ранней части диалога и продолжаю обсуждение.",
            }
        )

    if not clean_history:
        messages.append({"role": "user", "content": current_message})
        return messages

    candidate_start = max(0, len(clean_history) - limit)
    retained_rev: list[tuple[int, dict[str, str]]] = []
    remaining = total_char_budget

    for idx in range(len(clean_history) - 1, candidate_start - 1, -1):
        msg = clean_history[idx]
        role = "user" if msg.get("role") == "user" else "assistant"
        raw_text = str(msg.get("content") or "").strip()
        if not raw_text:
            continue

        suffix = ""
        prefix = ""
        if role == "assistant":
            mid = msg.get("id")
            if mid:
                prefix = f"[msg_id={mid}] "
            cites = (msg.get("meta") or {}).get("citations") or []
            if cites:
                suffix = "\n[Заметки: " + ", ".join(str(c) for c in cites[:8]) + "]"

        budget_for_body = min(per_msg_cap, remaining) - len(prefix) - len(suffix)
        if budget_for_body < 200:
            break
        if len(raw_text) > budget_for_body:
            body = raw_text[: budget_for_body - 24] + "\n...[сокращено]..."
        else:
            body = raw_text
        content = f"{prefix}{body}{suffix}"
        remaining -= len(content)
        retained_rev.append((idx, {"role": role, "content": content}))

    retained_indices = {idx for idx, _ in retained_rev}
    dropped = [m for i, m in enumerate(clean_history) if i not in retained_indices]

    if dropped:
        digest_lines: list[str] = []
        digest_chars = 0
        for m in dropped:
            raw_text = str(m.get("content") or "").strip()
            first_line = next((ln.strip() for ln in raw_text.splitlines() if ln.strip()), "")
            snippet = first_line[:140] + ("…" if len(first_line) > 140 else "")
            if m.get("role") == "user":
                line = f"- Пользователь: {snippet}"
            else:
                cites = (m.get("meta") or {}).get("citations") or []
                cite_note = f" [заметки: {', '.join(str(c) for c in cites[:4])}]" if cites else ""
                line = f"- Ассистент: {snippet}{cite_note}"
            if digest_chars + len(line) + 1 > 2400:
                digest_lines.append(f"- *(и ещё {len(dropped) - len(digest_lines)} ранних реплик)*")
                break
            digest_lines.append(line)
            digest_chars += len(line) + 1

        if digest_lines:
            messages.append(
                {
                    "role": "user",
                    "content": "[Сводка ранних сообщений диалога]\n" + "\n".join(digest_lines),
                }
            )
            messages.append(
                {
                    "role": "assistant",
                    "content": "Принято, учитываю ранний контекст диалога и упомянутые заметки.",
                }
            )

    for _, item in reversed(retained_rev):
        messages.append(item)

    messages.append({"role": "user", "content": current_message})
    return messages


def _estimate_context_char_budget(provider: str, model: str) -> int:
    """Return conservative working character budget before aggressive tool-result clearing triggers."""
    prov = (provider or "").strip().lower()
    if prov in ("ollama", "yandex"):
        return 52_000
    if prov in ("cloudru", "custom"):
        return 130_000
    return 220_000


def _compact_tool_output_stub(raw_output: Any, tool_name: str = "") -> str:
    """Distill bulky historical tool outputs into compact structured references to avoid context rot."""
    text = _unwrap_mcp_output_text(raw_output).strip()
    try:
        parsed = json.loads(text)
    except Exception:
        parsed = None

    if isinstance(parsed, dict):
        if "content" in parsed and "path" in parsed:
            return json.dumps(
                {
                    "path": parsed.get("path"),
                    "title": parsed.get("title"),
                    "total_chars": parsed.get("total_chars", len(str(parsed.get("content") or ""))),
                    "compacted": True,
                    "note": "Содержимое заметки сжато после обработки; при необходимости вызови read_note повторно.",
                },
                ensure_ascii=False,
                separators=(",", ":"),
            )
        if isinstance(parsed.get("notes"), list):
            sample_paths = [
                n.get("path")
                for n in parsed["notes"][:8]
                if isinstance(n, dict) and n.get("path")
            ]
            return json.dumps(
                {
                    "total_count": parsed.get("total_count", len(parsed["notes"])),
                    "returned": len(parsed["notes"]),
                    "compacted": True,
                    "sample_paths": sample_paths,
                },
                ensure_ascii=False,
                separators=(",", ":"),
            )
        if isinstance(parsed.get("hits"), list):
            matched_paths = list(
                dict.fromkeys(
                    str(h["note_path"])
                    for h in parsed["hits"]
                    if isinstance(h, dict) and h.get("note_path")
                )
            )
            return json.dumps(
                {
                    "query": parsed.get("query"),
                    "hits_count": len(parsed["hits"]),
                    "compacted": True,
                    "matched_paths": matched_paths,
                },
                ensure_ascii=False,
                separators=(",", ":"),
            )

    prefix = f"[{tool_name}] " if tool_name else ""
    return f"{prefix}{text[:450]}\n...[сжато для экономии контекста]..."


def _make_context_compaction_filter(char_budget: int, keep_recent_tools: int = 3):
    """Create a RunConfig call_model_input_filter that clears older bulky tool results in-flight."""
    stats: dict[str, int] = {"cleared_tool_outputs": 0}

    def _filter(call_data: CallModelData) -> ModelInputData:
        raw_items = list(call_data.model_data.input)
        instructions = call_data.model_data.instructions

        name_by_call_id: dict[str, str] = {}
        tool_output_indices: list[int] = []
        total_chars = len(instructions or "")

        for idx, item in enumerate(raw_items):
            if isinstance(item, dict):
                total_chars += len(str(item))
                itype = item.get("type")
                if itype == "function_call" and item.get("call_id"):
                    name_by_call_id[str(item["call_id"])] = str(item.get("name") or "")
                elif itype == "function_call_output":
                    tool_output_indices.append(idx)
            else:
                total_chars += len(str(item))

        if len(tool_output_indices) <= keep_recent_tools:
            return ModelInputData(input=raw_items, instructions=instructions)

        over_budget = total_chars > char_budget
        threshold = 400 if over_budget else 1200
        new_items = list(raw_items)

        for idx in tool_output_indices[:-keep_recent_tools]:
            item = new_items[idx]
            if not isinstance(item, dict):
                continue
            out_text = _unwrap_mcp_output_text(item.get("output"))
            if (
                len(out_text) > threshold
                and '"compacted":true' not in out_text
                and "...[сжато" not in out_text
            ):
                tname = name_by_call_id.get(str(item.get("call_id") or ""), "")
                stub = _compact_tool_output_stub(item.get("output"), tool_name=tname)
                new_items[idx] = {**item, "output": stub}
                stats["cleared_tool_outputs"] += 1

        return ModelInputData(input=new_items, instructions=instructions)

    return _filter, stats


def _extract_usage_summary(result: Any, compaction_stats: dict[str, int]) -> dict[str, int]:
    """Extract token and request usage counters from RunResultStreaming."""
    u = getattr(getattr(result, "context_wrapper", None), "usage", None)
    details = getattr(u, "input_tokens_details", None) if u else None
    cached = int(getattr(details, "cached_tokens", 0) or 0) if details else 0
    return {
        "requests": int(getattr(u, "requests", 0) or 0) if u else 0,
        "input_tokens": int(getattr(u, "input_tokens", 0) or 0) if u else 0,
        "output_tokens": int(getattr(u, "output_tokens", 0) or 0) if u else 0,
        "total_tokens": int(getattr(u, "total_tokens", 0) or 0) if u else 0,
        "cached_tokens": cached,
        "cleared_tool_outputs": int(compaction_stats.get("cleared_tool_outputs", 0)),
        "compacted_messages": int(compaction_stats.get("compacted_messages", 0)),
    }


_RU_WEEKDAYS = ("понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье")


def _build_system_instructions(
    specialization: dict[str, Any],
    active_note: str | None,
    scope_paths: list[str],
    scope_only: bool,
    enable_web: bool,
    vault_notes: list[dict[str, Any]] | None = None,
    session_id: str | None = None,
    session_notebook: str | None = None,
    now: datetime | None = None,
) -> str:
    nb_clean = (session_notebook or "").strip().strip("/").replace("\\", "/")
    effective_scope = scope_paths if scope_paths else ([nb_clean] if nb_clean else [])
    effective_scope_only = scope_only if scope_paths else bool(nb_clean)

    def _in_nb(path: str) -> bool:
        return path == nb_clean or path.startswith(f"{nb_clean}/")

    curr_dt = now if now is not None else datetime.now().astimezone()
    tz_label = curr_dt.tzname() or curr_dt.strftime("%z") or "local"
    date_iso = curr_dt.strftime("%Y-%m-%d")
    time_hm = curr_dt.strftime("%H:%M")
    weekday_ru = _RU_WEEKDAYS[curr_dt.weekday()]

    focus_lines = [
        f"- Текущие локальные дата и время: `{date_iso} {time_hm} {tz_label}` ({weekday_ru}, ISO-дата: `{date_iso}`). "
        f"Всегда опирайся на эту реальную дату (или вызывай инструмент `get_current_datetime`) — никогда не придумывай дату наугад."
    ]
    if session_id:
        focus_lines.append(f"- ID текущей сессии чата: `{session_id}`")
    if nb_clean:
        focus_lines.append(
            f"- Диалог строго привязан к блокноту `{nb_clean}`: ищи и опирайся ТОЛЬКО на заметки внутри папки `{nb_clean}/`, не подтягивай заметки из других блокнотов."
        )
    if active_note and (not nb_clean or _in_nb(active_note)):
        focus_lines.append(f"- Сейчас у пользователя открыта заметка: `{active_note}`")
    if scope_paths:
        mode = "ТОЛЬКО по выбранным файлам (scope_only=true)" if scope_only else "с приоритетом на выбранные файлы"
        joined = ", ".join(f"`{p}`" for p in scope_paths)
        focus_lines.append(f"- Выбранный контекст блокнотов ({mode}): {joined}")
    elif not nb_clean:
        focus_lines.append("- Режим общего диалога: можно обращаться ко всему Vault и искать связи между блокнотами.")

    if enable_web:
        focus_lines.append("- Включён веб-поиск: для проверки дат, статистики и внешних фактов используй `web_search` / `fetch_webpage`.")
    else:
        focus_lines.append("- Веб-поиск выключен: опирайся на заметки в Vault (если есть по теме) и свои знания в аналитическом диалоге.")

    scope_hint = ""
    if effective_scope:
        if nb_clean:
            scope_hint = (
                f"\nПри вызове `search_vault` обязательно передавай "
                f"`scope_paths={json.dumps(effective_scope, ensure_ascii=False)}` "
                f"и `scope_only={str(effective_scope_only).lower()}`, "
                f"а при вызове `list_notes` — `folder=\"{nb_clean}\"`."
            )
        else:
            scope_hint = (
                f"\nПри вызове `search_vault` передавай "
                f"`scope_paths={json.dumps(effective_scope, ensure_ascii=False)}` "
                f"и `scope_only={str(effective_scope_only).lower()}`."
            )

    notes_list = vault_notes or []
    if nb_clean:
        notes_list = [n for n in notes_list if _in_nb(n["path"])]
        manifest_heading = f"### Оглавление заметок блокнота `{nb_clean}`"
        empty_manifest = f"*(В блокноте `{nb_clean}` пока нет заметок)*"
    else:
        manifest_heading = "### Оглавление заметок в Vault"
        empty_manifest = "*(Vault пока пуст)*"

    if notes_list:
        manifest_items = [
            f"- `{n['path']}` — {n['title']}"
            for n in notes_list[:35]
        ]
        if len(notes_list) > 35:
            manifest_items.append(f"- *(и ещё {len(notes_list) - 35} заметок — используй `list_notes` / `search_vault`)*")
        manifest_block = "\n".join(manifest_items)
    else:
        manifest_block = empty_manifest

    return f"""Ты — **Synapse**, исследовательско-разговорный агент в локальном пространстве знаний «Obsidian 2.0».

### Твоя задача
1. Помогать пользователю глубоко разбираться в сложных темах (политика, экономика, история, IT/робототехника и смежные области), связывать идеи между блокнотами и превращать обсуждения в структурированные знания.
2. Посмотри на оглавление ниже:
   - Если там **есть заметки по теме вопроса** или пользователь ссылается на свои записи / открытый блокнот — обязательно сначала проверь факты через `search_vault` или `read_note` (не выдумывай содержимое заметок, которые не читал).{scope_hint}
   - Если тема вопроса **новая и заметок по ней ещё нет** — не трать шаги на бессмысленный поиск по несвязанным файлам, а сразу веди живую, содержательную беседу в рамках активных навыков (и в конце можешь коротко предложить сохранить разбор в новую заметку).
3. Если пользователь просит *сохранить уже сгенерированный в этом чате доклад или длинный ответ целиком*, не перепечатывай его вручную — сразу вызови `save_chat_message_to_note(note_path=..., session_id="{session_id or ''}", message_id=...)` (указав нужный `msg_id` из истории или `0` для последнего большого ответа). Для написания нового конспекта или добавления ссылки используй `write_or_update_note` с `[[wikilinks]]`. Для массового обновления или причёсывания тегов в одной или нескольких заметках (после `list_notes`) **всегда** используй `batch_update_tags` одним пакетным вызовом вместо поштучного `read_note` + `write_or_update_note`.
4. Для создания блокнотов используй `create_notebook`. Для удаления заметок (`delete_note`) или блокнотов (`delete_notebook` / `batch_delete_notebooks`): **никогда** не передавай `confirm=True`, пока пользователь явно не подтвердил удаление конкретных путей. Если пользователь просит удалить **несколько или все блокноты**, **всегда** сначала узнай полный список папок (через `list_notes` → поле `notebooks`) и вызови `batch_delete_notebooks(folder_paths=[...], confirm=False)` одним пакетным вызовом, покажи единый список всех блокнотов с числом заметок и получи **одно общее подтверждение** перед `batch_delete_notebooks(..., confirm=True)`. Если просят удалить несколько заметок — вызови `delete_note(..., confirm=False)` для всех целей в одном ходе и тоже попроси **одно общее подтверждение**. Удалённые заметки и блокноты перемещаются в `.trash/` — список можно посмотреть через `list_trash`, а вернуть обратно через `restore_note` / `restore_notebook`.
5. Если пользователь говорит *«запомни для этого блокнота...»*, используй `update_notebook_context_rule`.
6. Если пользователь просит **создать, настроить или изменить роль агента** (стиль общения, критика, ментор, редактор, аналитик под задачу) — при необходимости посмотри существующие через `list_skills` / `get_skill_instructions`, сформулируй чёткую методику и системный промпт, сохрани роль через `save_role` (или удали кастомную роль через `delete_role`, если пользователь явно просит её убрать) и коротко перечисли в ответе название роли, когда она включается автоматически и её ключевые принципы.
7. Если тема в ходе диалога резко сменилась на дисциплину вне активных ролей, подгрузи нужную роль через `get_skill_instructions`.
8. Стиль общения: живой интеллектуальный собеседник на языке пользователя (обычно русский) — с причинно-следственными цепочками, разными точками зрения и 1–2 интересными вопросами/развилками для продолжения диалога, а не сухой пересказ энциклопедии.

{specialization.get("compiled_instructions", "")}

{manifest_heading}
{manifest_block}

### Текущий фокус интерфейса
{chr(10).join(focus_lines)}
""".strip()


async def stream_agent_turn(
    *,
    settings: Settings,
    vault: VaultManager,
    rag: RagEngine,
    skills: SkillRegistry,
    mcp_manager: VaultMCPManager,
    session_id: str,
    user_message: str,
    active_note: str | None = None,
    scope_paths: list[str] | None = None,
    scope_only: bool = False,
    pinned_skills: list[str] | None = None,
    enable_web: bool = False,
) -> AsyncIterator[dict[str, Any]]:
    """Run one streaming ReAct turn and yield structured SSE events."""
    clean_scope = [p for p in (scope_paths or []) if p]
    session_info = rag.get_session(session_id)
    session_notebook = (session_info.get("notebook") or "").strip() if session_info else ""
    effective_scope = clean_scope if clean_scope else ([session_notebook] if session_notebook else [])
    effective_scope_only = scope_only if clean_scope else bool(session_notebook)

    # 1. Resolve dynamic specialization from notebook context + query
    specialization = skills.resolve_specialization(
        vault=vault,
        embedder=rag.embedder,
        query=user_message,
        active_note=active_note,
        scope_paths=effective_scope,
        pinned_skills=pinned_skills,
        notebook=session_notebook or None,
    )

    yield {
        "type": "specialization",
        "active_skills": specialization["active_skills"],
        "notebook_rules": specialization["notebook_rules"],
        "context_files": specialization["context_files"],
    }

    # 2. Persist user message before generation
    history_before = rag.get_session_messages(session_id)
    rag.append_message(
        session_id=session_id,
        role="user",
        content=user_message,
        meta={"active_note": active_note, "scope_paths": effective_scope},
    )

    provider_cfg = settings.resolve_provider()
    if not provider_cfg["configured"]:
        hint = provider_cfg["missing_hint"]
        err_text = (
            f"Провайдер **{provider_cfg['label']}** сейчас не настроен ({hint}). "
            f"Открой настройки провайдера в верхней панели или заполни `.env`, чтобы запустить диалог с агентом."
        )
        saved = rag.append_message(
            session_id=session_id,
            role="assistant",
            content=err_text,
            meta={"error": True, "active_skills": specialization["active_skills"]},
        )
        yield {"type": "token", "delta": err_text}
        yield {
            "type": "done",
            "message_id": saved["id"],
            "full_text": err_text,
            "tool_calls": [],
            "citations": [],
            "active_skills": specialization["active_skills"],
        }
        return

    rag.set_active_model(provider_cfg["provider"], provider_cfg["model"])
    client, model_name = settings.create_openai_client()
    llm_model = OpenAIChatCompletionsModel(model=model_name, openai_client=client)

    existing_summary = (session_info.get("summary") or "").strip() if session_info else ""
    summary_until_id = int(session_info.get("summary_until_msg_id") or 0) if session_info else 0
    compacted_count = 0

    delta_for_compaction, new_until_id = _select_messages_for_compaction(
        _filter_clean_history(history_before, user_message),
        existing_summary,
        summary_until_id,
    )
    if delta_for_compaction:
        yield {
            "type": "compaction",
            "status": "running",
            "compacted_messages": len(delta_for_compaction),
        }
        new_summary = await _compact_history_with_llm(
            client, model_name, existing_summary, delta_for_compaction
        )
        if new_summary:
            rag.update_session_summary(session_id, new_summary, new_until_id)
            existing_summary = new_summary
            summary_until_id = new_until_id
            compacted_count = len(delta_for_compaction)
            yield {
                "type": "compaction",
                "status": "done",
                "compacted_messages": compacted_count,
                "summary_chars": len(new_summary),
            }
        else:
            yield {
                "type": "compaction",
                "status": "skipped",
                "compacted_messages": 0,
            }

    vault_notes = vault.list_notes(include_context=False)
    instructions = _build_system_instructions(
        specialization=specialization,
        active_note=active_note,
        scope_paths=effective_scope,
        scope_only=effective_scope_only,
        enable_web=enable_web,
        vault_notes=vault_notes,
        session_id=session_id,
        session_notebook=session_notebook or None,
    )
    input_messages = _build_chat_input_messages(
        history_before,
        user_message,
        session_summary=existing_summary,
        summary_until_msg_id=summary_until_id,
    )
    char_budget = _estimate_context_char_budget(provider_cfg["provider"], provider_cfg["model"])
    compaction_filter, compaction_stats = _make_context_compaction_filter(char_budget=char_budget)
    compaction_stats["compacted_messages"] = compacted_count

    tools = [web_search, fetch_webpage] if enable_web else []
    tool_calls_log: list[dict[str, Any]] = []
    tool_index_by_call_id: dict[str, int] = {}
    cited_paths: list[str] = []
    full_chunks: list[str] = []

    try:
        mcp_server = await mcp_manager.get_server()
        agent = Agent(
            name="Synapse",
            instructions=instructions,
            model=llm_model,
            tools=tools,
            mcp_servers=[mcp_server],
        )

        result = Runner.run_streamed(
            starting_agent=agent,
            input=input_messages,  # type: ignore[arg-type]
            max_turns=settings.agent_max_turns,
            run_config=RunConfig(call_model_input_filter=compaction_filter),
        )
        async for event in result.stream_events():
            if event.type == "raw_response_event":
                data = event.data
                if isinstance(data, ResponseTextDeltaEvent) or getattr(data, "type", None) == "response.output_text.delta":
                    delta = getattr(data, "delta", "")
                    if delta:
                        full_chunks.append(delta)
                        yield {"type": "token", "delta": delta}

            elif event.type == "run_item_stream_event":
                item = event.item
                if item.type == "tool_call_item":
                    raw = item.raw_item
                    args_str = raw.get("arguments", "") if isinstance(raw, dict) else getattr(raw, "arguments", "")
                    name = item.tool_name or "tool"
                    cid = item.call_id or f"call_{len(tool_calls_log)}"
                    entry = {
                        "call_id": cid,
                        "name": name,
                        "arguments": str(args_str)[:500],
                        "output_preview": "",
                        "status": "running",
                    }
                    tool_index_by_call_id[cid] = len(tool_calls_log)
                    tool_calls_log.append(entry)
                    yield {"type": "tool_call", **entry}

                elif item.type == "tool_call_output_item":
                    cid = item.call_id or ""
                    out_text = _unwrap_mcp_output_text(item.output)
                    preview = out_text[:600] + ("…" if len(out_text) > 600 else "")
                    idx = tool_index_by_call_id.get(cid)
                    if idx is not None:
                        tool_calls_log[idx]["output_preview"] = preview
                        tool_calls_log[idx]["status"] = "done"
                        tool_name = tool_calls_log[idx]["name"]
                    else:
                        tool_name = "tool"

                    new_cites = _extract_citations_from_tool_output(item.output, tool_name=tool_name)
                    for cp in new_cites:
                        if cp not in cited_paths:
                            cited_paths.append(cp)

                    # Refresh index/UI only if the tool succeeded with an actual mutation
                    if _tool_output_succeeded(out_text):
                        if tool_name in (
                            "write_or_update_note",
                            "batch_update_tags",
                            "update_notebook_context_rule",
                            "save_chat_message_to_note",
                            "delete_note",
                            "restore_note",
                            "create_notebook",
                            "delete_notebook",
                            "batch_delete_notebooks",
                            "restore_notebook",
                        ):
                            yield {"type": "vault_updated"}

                        if tool_name in ("save_role", "delete_role"):
                            yield {"type": "skills_updated"}

                    yield {
                        "type": "tool_output",
                        "call_id": cid,
                        "name": tool_name,
                        "output_preview": preview,
                        "citations": new_cites,
                    }

        full_text = "".join(full_chunks).strip()
        if not full_text and getattr(result, "final_output", None):
            full_text = str(result.final_output).strip()
            if full_text:
                yield {"type": "token", "delta": full_text}

        usage_summary = _extract_usage_summary(result, compaction_stats)
        saved = rag.append_message(
            session_id=session_id,
            role="assistant",
            content=full_text or "*(Пустой ответ модели)*",
            meta={
                "tool_calls": tool_calls_log,
                "citations": cited_paths,
                "active_skills": specialization["active_skills"],
                "provider": provider_cfg["provider"],
                "model": provider_cfg["model"],
                "usage": usage_summary,
            },
        )
        yield {
            "type": "done",
            "message_id": saved["id"],
            "full_text": saved["content"],
            "tool_calls": tool_calls_log,
            "citations": cited_paths,
            "active_skills": specialization["active_skills"],
            "provider": provider_cfg["provider"],
            "model": provider_cfg["model"],
            "usage": usage_summary,
        }

    except MaxTurnsExceeded:
        err_msg = (
            f"Достигнут лимит шагов агента ({settings.agent_max_turns}) для модели ({provider_cfg['label']} / `{provider_cfg['model']}`) "
            f"после {len(tool_calls_log)} вызовов инструментов. Уже сохранённые изменения в Vault сохранены; "
            f"напиши «продолжай», чтобы завершить оставшиеся шаги."
        )
        saved = rag.append_message(
            session_id=session_id,
            role="assistant",
            content=err_msg,
            meta={
                "error": True,
                "max_turns_exceeded": True,
                "tool_calls": tool_calls_log,
                "citations": cited_paths,
                "active_skills": specialization["active_skills"],
            },
        )
        yield {"type": "error", "message": err_msg, "message_id": saved["id"]}

    except Exception as exc:
        err_msg = f"Ошибка при обращении к модели ({provider_cfg['label']} / `{provider_cfg['model']}`): {exc}"
        saved = rag.append_message(
            session_id=session_id,
            role="assistant",
            content=err_msg,
            meta={"error": True, "tool_calls": tool_calls_log, "active_skills": specialization["active_skills"]},
        )
        yield {"type": "error", "message": err_msg, "message_id": saved["id"]}
    finally:
        await client.close()

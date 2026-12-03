"""Heading-aware Markdown chunking utilities for RAG indexing."""

from __future__ import annotations

import re
from dataclasses import dataclass

from backend.vault import parse_frontmatter

HEADING_RE = re.compile(r"^(#{1,4})\s+(.+)$")
CHUNKER_VERSION = "v2"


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

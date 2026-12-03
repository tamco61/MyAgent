# IDEA.md — Synapse Vault (Obsidian 2.0)

> Idea File & Specification for Lab "My Agent". Serves both as the engineering blueprint with acceptance criteria and as the documented AI-assisted development workflow for the report's **AI Use Statement**.

## 1. Core Idea & Problem Statement

Many researchers and learners accumulate long analytical chats (in Gemini, ChatGPT, etc.) and scattered Markdown notes across interconnected topics — especially **politics, economics, and IT/robotics**. Standard AI chat interfaces suffer from two flaws:
1. Conversations stay trapped in linear chat threads instead of compounding into a structured personal knowledge base.
2. Agents either act as generic assistants or require manually switching rigid personas, instead of adapting to the actual notebook you are studying.

**Synapse Vault ("Obsidian 2.0")** solves this as a **100% local-first workspace**:
- Your notes and imported long chats live as plain `.md` files in a local `vault/` directory (with `[[wikilinks]]`, `#tags`, and backlinks).
- A **hybrid RAG index** (SQLite `FTS5` + local multilingual `fastembed` vectors via RRF) indexes everything locally without relying on external vector DBs or provider-specific embeddings.
- **Notebook-driven Dynamic Specialization (Skills):** Instead of hardcoding static bots, the agent inspects your open note, checked notebook context, `_context.md` rules, and query, and automatically activates matching `.md` skills (`robotics-it`, `economics`, `geopolitics`, `synthesis-critic`, `general-research`).
- **Bidirectional Chat <-> Vault loop via MCP:** All note operations (`search_vault`, `read_note`, `write_or_update_note`, `get_note_connections`, `update_notebook_context_rule`) are exposed through a real **Model Context Protocol (`MCPServer`)** server (`backend/mcp_server.py`) connected to **OpenAI Agents SDK** (`MCPServerStdio`). Insights from chat can be saved back to notes in one click and immediately re-indexed.

## 2. Anti-Bloat Guardrails (Not a B2B SaaS Startup)

- **Zero cloud ops:** No auth, no tenants, no Postgres/Redis/Qdrant/Docker.
- **Single-file state:** One SQLite database (`data/brain.db`) for chunks, FTS5, embeddings, and chat history.
- **Provider-agnostic:** Works via OpenAI-compatible `AsyncOpenAI` + `OpenAIChatCompletionsModel` across **Gemini API**, **Yandex AI Studio** (submission target), **Ollama**, and custom endpoints — while keeping RAG embeddings 100% local so switching LLMs never breaks the vector index.
- **Three-pane single-screen UI:** Left (Vault tree + context checkboxes), Center (Markdown viewer/editor + `[[wikilinks]]` + backlinks + custom Canvas Force Graph), Right (streaming ReAct agent chat + tool traces + dynamic specialization bar + Save-to-Note).

## 3. Acceptance Criteria (Quality Checklist)

- [ ] **Vault & Obsidian Compatibility:** Create/read/edit/delete `.md` notes, resolve `[[wikilinks]]`, compute `backlinks`, and build graph data (wikilinks + semantic bridges).
- [ ] **Long-Chat Import:** Import pasted Gemini/ChatGPT text or JSON export into structured Markdown notebooks and automatically index them.
- [ ] **Hybrid RAG:** Structure-aware Markdown/chat chunking preserving headings; hybrid SQLite FTS5 + cosine vector search with RRF; incremental SHA-256 re-indexing; optional `scope_paths` filtering.
- [ ] **Dynamic Context Specialization:** Automatically selects top relevant skills from `skills/*.md` based on open/checked notebook context + `_context.md` rules + user query, with transparent UI badges and mid-chat skill inspection.
- [ ] **MCP Server (`vault-mcp`):** Standalone `mcp` 2.x server runnable via stdio and verified with `MCPServerStdio` (`list_tools` + `call_tool`).
- [ ] **Streaming ReAct Agent:** Real-time SSE streaming of specialization resolution, MCP tool calls/outputs, citations, and assistant tokens across Gemini / Yandex AI Studio / Ollama.
- [ ] **Polished 3-Pane UI:** Clean dark workspace with live Force Graph view, clickable wikilinks/citations, tool trace accordion, provider switcher, and one-click Save Thought to Note.
- [ ] **Automated Verification:** Pytest suite covering vault, RAG, skills, MCP stdio integration, and FastAPI endpoints + production frontend build check.

## 4. AI-Assisted Development Workflow Log (for AI Use Statement)

- **Phase 1 — Ideation & Scope Refinement:** Iteratively narrowed down from a broad multi-agent research concept to a focused local-first "Obsidian 2.0" workspace using explicit anti-bloat constraints.
- **Phase 2 — Environment & API Verification:** Inspected installed SDK signatures (`openai-agents 0.26.1`, `mcp 2.3.0`, `fastembed 0.9.1`) and verified Yandex AI Studio / Gemini OpenAI-compatible endpoints before writing integration code (catching `mcp 2.x` `FastMCP` -> `MCPServer` rename and Python 3.13/3.14 wheel constraints upfront).
- **Phase 3 — Spec-First Implementation & Verification:** Built backend core, MCP server, dynamic skills, React UI, starter interdisciplinary vault, and end-to-end tests with continuous automated verification.

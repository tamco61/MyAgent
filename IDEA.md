# IDEA.md — Synapse Vault (Obsidian 2.0)

> Idea File & Specification for Lab "My Agent". Serves both as the engineering blueprint with acceptance criteria and as the documented AI-assisted development workflow (with key prompt patterns) for the report's **AI Use Statement**.

## 1. Core Idea & Problem Statement

Many researchers and learners accumulate long analytical chats (in Gemini, ChatGPT, etc.) and scattered Markdown notes across interconnected topics — especially **politics, economics, and IT/robotics**. Standard AI chat interfaces suffer from two flaws:
1. Conversations stay trapped in linear chat threads instead of compounding into a structured personal knowledge base.
2. Agents either act as generic assistants or require manually switching rigid personas, instead of adapting to the actual notebook you are studying.

**Synapse Vault ("Obsidian 2.0")** solves this as a **100% local-first workspace**:
- Your notes and imported long chats live as plain `.md` files in a local `vault/` directory (with `[[wikilinks]]`, `#tags`, YAML frontmatter including `author_model` provenance, and backlinks).
- A **hybrid RAG index** (SQLite `FTS5` + local multilingual `fastembed` vectors via RRF, with deterministic offline hash fallback) indexes everything locally without relying on external vector DBs or provider-specific embeddings.
- **Notebook-driven Dynamic Specialization & Custom Roles:** Instead of hardcoding static bots, the agent inspects your open note, checked notebook context, `_context.md` rules, and query, and automatically activates matching `.md` skills (`robotics-it`, `economics`, `geopolitics`, `synthesis-critic`, `general-research`, plus user- or agent-created custom roles via UI or `save_role` / `delete_role`).
- **Bidirectional Chat ↔ Vault loop via MCP (20 tools):** Vault search, windowed reading, graph connections, datetime grounding, batch tagging, notebook management, one-click `save_chat_message_to_note`, and two-step soft-delete/restore (`vault/.trash/`) are exposed through a real **Model Context Protocol (`MCPServer`)** server (`backend/mcp_server.py`) connected to **OpenAI Agents SDK** (`MCPServerStdio`).

## 2. Anti-Bloat Guardrails (Not a B2B SaaS Startup)

- **Zero cloud ops:** No auth, no tenants, no Postgres/Redis/Qdrant/Docker.
- **Single-file state:** One SQLite database (`data/brain.db`, WAL) for chunks, FTS5, embeddings, notebook-bound chat sessions, rolling summaries, and pending-delete confirmation state.
- **Provider-agnostic:** Works via OpenAI-compatible `AsyncOpenAI` + `OpenAIChatCompletionsModel` (with `normalize_compat_messages` compatibility layer) across **Gemini API**, **Yandex AI Studio** (submission target), **Cloud.ru (GigaChat)**, **Ollama**, and custom endpoints — while keeping RAG embeddings 100% local so switching LLMs never breaks the vector index.
- **Obsidian-style Workspace UI:** Left `ActivityRail` + `Sidebar` (Vault tree, context checkboxes, `#tag` search) + `WorkspaceCenter` (Markdown viewer/editor with `author_model` badges, `[[wikilinks]]`, backlinks, and **2D/3D Canvas Force Graph** with quaternion trackball & folder clustering) + `ChatPanel` (streaming ReAct agent, tool trace accordion, dynamic role badges, one-click Save-to-Note, notebook-bound session history) + `SettingsModal` (Appearance / Agents / Models).

## 3. Acceptance Criteria (Quality Checklist)

- [x] **Vault & Obsidian Compatibility:** Create/read/edit/soft-delete `.md` notes and notebooks (`vault/.trash/`), resolve `[[wikilinks]]`, compute `backlinks`, support `#tag` search and `batch_update_tags`, and record `author_model` frontmatter provenance.
- [x] **Long-Chat Import:** Import pasted Gemini/ChatGPT text or JSON export into structured Markdown notebooks and automatically index them.
- [x] **Hybrid RAG:** Structure-aware Markdown/chat chunking (`backend/chunker.py`) preserving headings; hybrid SQLite FTS5 + cosine vector search with RRF (`backend/rag.py`); incremental SHA-256 re-indexing; optional `scope_paths` and `#tag` filtering; offline hash embedder fallback (`backend/embeddings.py`).
- [x] **Dynamic Context Specialization & Custom Roles:** Automatically selects top relevant skills from `skills/*.md` based on open/checked notebook context + `_context.md` rules + user query (`backend/skills.py`), with transparent UI badges, mid-chat skill inspection, and UI/MCP role CRUD (`save_role`, `delete_role`).
- [x] **MCP Server (`vault-mcp`):** Standalone `mcp` 2.x server (20 tools) runnable via stdio and verified with `MCPServerStdio` (`list_tools` + `call_tool`).
- [x] **Safe Destructive MCP Operations:** Two-step confirmation enforced across user turns (same-turn `confirm=True` blocked) for `delete_note`, `delete_notebook`, and `batch_delete_notebooks` + `vault/.trash/` recovery (`list_trash`, `restore_note`, `restore_notebook`).
- [x] **Streaming ReAct Agent & Context Resilience:** Real-time SSE streaming of specialization resolution, MCP tool calls/outputs, citations, and assistant tokens across Gemini / Yandex AI Studio / Cloud.ru / Ollama; rolling LLM session summarization (`compact_session_history`) + in-flight compaction of bulky older tool outputs (`call_model_input_filter`); datetime grounding (`get_current_datetime`) and SSRF-safe web tools (`web_search`, `fetch_webpage`).
- [x] **2D/3D Interactive Knowledge Graph & Polished UI:** Custom Canvas 3D quaternion trackball + 2D mode, folder clustering and layout modes (`GraphView.tsx`, `graphEngine.ts`, `graphEngine3D.ts`, `graphClustering.ts`), `ActivityRail`, `SettingsModal` (Appearance / Agents / Models), clickable wikilinks/citations, tool trace accordion, and one-click Save-to-Note.
- [x] **Automated Verification:** `51` passing pytest tests across `tests/` (covering vault, RAG, skills, embedder fallback, MCP stdio integration, agent runner/compaction, and FastAPI endpoints) + production Vite frontend build.

## 4. AI-Assisted Development Workflow Log & Key Prompt Patterns (for AI Use Statement)

- **Phase 1 — Ideation & Anti-Bloat Specification:** Iteratively narrowed down from a broad multi-agent research concept to a focused local-first "Obsidian 2.0" workspace using explicit anti-bloat constraints and measurable acceptance criteria.
- **Phase 2 — Environment & SDK/API Verification:** Inspected installed SDK signatures (`openai-agents`, `mcp 2.x`, `fastembed`) and verified Yandex AI Studio / Gemini / Cloud.ru OpenAI-compatible endpoints before writing integration code (catching `mcp 2.x` `FastMCP` -> `MCPServer` rename, Python 3.13/3.14 wheel constraints, and `tool`-message normalization requirements upfront).
- **Phase 3 — Contract-First MVP, Subagents & Browser QA:** Fixed FastAPI + SSE contracts in `backend/main.py`, delegated React/TypeScript UI construction to a frontend subagent, and ran live browser verification (wikilink navigation, dynamic role switching, graph rendering, responsive layout).
- **Phase 4 — Modular Refactoring & Workspace UX:** Split monolithic RAG and UI components into focused modules (`backend/rag.py`, `backend/sessions.py`, `backend/embeddings.py`, `backend/chunker.py`; `frontend/src/hooks/`, `components/chat/`, `components/settings/`, `components/sidebar/`), added `ActivityRail`, notebook-bound sessions, `#tag` search, custom roles, and `author_model` badges.
- **Phase 5 — Advanced Capabilities, Guardrails & Regression Testing:** Added 2D/3D quaternion trackball graph with clustering, rolling LLM summarization + in-flight tool output clearing, datetime grounding, two-step `.trash/` deletion & `batch_delete_notebooks`, expanding automated verification to `51` tests.

### Key Prompt Patterns Used

1. **Spec & Anti-Bloat Framing:** *"Design a local-first single-user workspace with Markdown files + one SQLite DB; explicitly forbid Postgres/Docker/SaaS auth/heavy WYSIWYG editors; define acceptance criteria before coding."*
2. **Verify Real Signatures Before Integration:** *"Inspect the installed package source/signatures in `.venv` (`mcp`, `openai-agents`, `fastembed`) and test provider message compatibility before writing wrapper code."*
3. **Contract-First Subagent Delegation:** *"Backend API and SSE event schema are frozen in `backend/main.py` — implement the React/TypeScript components against these exact types, then verify interactively in a headless browser."*
4. **Guardrail & Regression-First Iteration:** *"Enforce safety invariants in tool/backend code rather than prompts alone (e.g., cross-turn pending-delete state in SQLite, SSRF IP validation), and pair every bugfix or new capability with targeted pytest regressions."*

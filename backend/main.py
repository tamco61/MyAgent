"""FastAPI server for Synapse Vault (Obsidian 2.0)."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.agent_runner import VaultMCPManager, compact_session_history, stream_agent_turn
from backend.config import ProviderName, RuntimeProviderOverride, Settings, get_settings
from backend.rag import LocalEmbedder, RagEngine
from backend.skills import SkillRegistry
from backend.vault import VaultManager


class ProviderUpdateRequest(BaseModel):
    provider: ProviderName
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None
    folder_id: str | None = None


class NoteWriteRequest(BaseModel):
    path: str
    content: str


class NotebookCreateRequest(BaseModel):
    path: str
    instructions: str = ""


class NoteAppendRequest(BaseModel):
    path: str
    content: str
    heading: str | None = None
    tags: list[str] | None = None
    author_model: str | None = None


class ImportChatRequest(BaseModel):
    title: str = ""
    raw_text: str
    folder: str = ""
    tags: list[str] | None = None


class SpecializationPreviewRequest(BaseModel):
    query: str = ""
    active_note: str | None = None
    scope_paths: list[str] = Field(default_factory=list)
    pinned_skills: list[str] = Field(default_factory=list)
    notebook: str | None = None


class SkillUpsertRequest(BaseModel):
    id: str | None = None
    name: str
    icon: str = "sparkles"
    description: str = ""
    folders: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    instructions: str


class CreateSessionRequest(BaseModel):
    title: str = "Новый диалог"
    active_notes: list[str] = Field(default_factory=list)
    notebook: str = ""


class UpdateSessionRequest(BaseModel):
    title: str | None = None
    notebook: str | None = None


class ChatStreamRequest(BaseModel):
    session_id: str
    message: str
    active_note: str | None = None
    scope_paths: list[str] = Field(default_factory=list)
    scope_only: bool = False
    pinned_skills: list[str] = Field(default_factory=list)
    enable_web: bool = False


class AppServices:
    """Container holding active Vault, RAG, Skills, and MCP manager."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.vault = VaultManager(settings.vault_dir)
        self.embedder = LocalEmbedder(
            provider=settings.embedding_provider,
            model_name=settings.embedding_model,
        )
        self.rag = RagEngine(settings.db_path, self.embedder)
        self.skills = SkillRegistry(settings.skills_dir)
        self.mcp = VaultMCPManager(settings)


def create_app(custom_settings: Settings | None = None, start_mcp: bool = True) -> FastAPI:
    settings = custom_settings or get_settings()
    svc = AppServices(settings)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        svc.rag.sync_vault(svc.vault)
        if start_mcp:
            try:
                await svc.mcp.start()
            except Exception:
                # MCP will lazily retry on first chat turn if needed
                pass
        try:
            yield
        finally:
            if start_mcp:
                await svc.mcp.stop()

    app = FastAPI(title="Synapse Vault — Obsidian 2.0", version="0.1.0", lifespan=lifespan)
    app.state.svc = svc

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # --- Health & Provider Routes ---

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "provider": svc.settings.public_provider_status(),
            "rag": svc.rag.get_stats(),
        }

    @app.get("/api/provider")
    def get_provider() -> dict[str, Any]:
        return svc.settings.public_provider_status()

    @app.post("/api/provider")
    def update_provider(req: ProviderUpdateRequest) -> dict[str, Any]:
        return svc.settings.apply_provider_update(
            provider=req.provider,
            model=req.model,
            api_key=req.api_key,
            base_url=req.base_url,
            folder_id=req.folder_id,
        )

    @app.post("/api/provider/models")
    async def list_provider_models(req: ProviderUpdateRequest) -> dict[str, Any]:
        """Query OpenAI-compatible /models endpoint for the requested preset without mutating active settings."""
        clean_base_url = req.base_url.strip() if req.base_url and req.base_url.strip() else None
        has_explicit_key = bool(req.api_key and req.api_key.strip())
        saved_ov = svc.settings._effective_override(req.provider)
        target_resolved = svc.settings.resolve_provider(req.provider)
        if clean_base_url and req.provider != "ollama" and not has_explicit_key:
            same_target_url = (
                clean_base_url.rstrip("/") == (target_resolved.get("base_url") or "").rstrip("/")
            )
            is_cloudru_default = (
                req.provider == "cloudru"
                and clean_base_url.rstrip("/") == "https://foundation-models.api.cloud.ru/v1"
            )
            if not same_target_url and not is_cloudru_default:
                raise HTTPException(
                    status_code=400,
                    detail="Для нестандартного base_url укажите свой API key.",
                )

        probe_override = RuntimeProviderOverride(
            provider=req.provider,
            model=(
                req.model.strip()
                if req.model and req.model.strip()
                else (saved_ov.model if saved_ov else None)
            ),
            api_key=(
                req.api_key.strip()
                if has_explicit_key and req.api_key
                else (saved_ov.api_key if saved_ov else None)
            ),
            base_url=clean_base_url or (saved_ov.base_url if saved_ov else None),
            folder_id=(
                req.folder_id.strip()
                if req.folder_id and req.folder_id.strip()
                else (saved_ov.folder_id if saved_ov else None)
            ),
        )
        probe_settings = Settings(
            root_dir=svc.settings.root_dir,
            vault_dir=svc.settings.vault_dir,
            skills_dir=svc.settings.skills_dir,
            data_dir=svc.settings.data_dir,
            override=probe_override,
        )
        resolved = probe_settings.resolve_provider()
        if not resolved["configured"]:
            raise HTTPException(status_code=400, detail=resolved["missing_hint"])
        client, _ = probe_settings.create_openai_client()
        try:
            page = await client.models.list()
            model_ids = sorted({str(m.id) for m in getattr(page, "data", []) if getattr(m, "id", None)})
            return {"provider": req.provider, "models": model_ids}
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Не удалось получить список моделей: {exc}") from exc
        finally:
            await client.close()

    # --- Vault Routes ---

    @app.get("/api/vault/tree")
    def vault_tree() -> dict[str, Any]:
        return {"tree": svc.vault.list_tree(), "notes": svc.vault.list_notes(include_context=False)}

    @app.get("/api/vault/note")
    def read_note(path: str = Query(..., description="Relative note path inside vault")) -> dict[str, Any]:
        try:
            return svc.vault.read_note(path)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/vault/note")
    def write_note(req: NoteWriteRequest) -> dict[str, Any]:
        try:
            note = svc.vault.write_note(req.path, req.content)
            svc.rag.sync_single_note(svc.vault, note["path"])
            return note
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/vault/note/append")
    def append_note(req: NoteAppendRequest) -> dict[str, Any]:
        try:
            note = svc.vault.append_to_note(
                req.path,
                req.content,
                heading=req.heading,
                tags=req.tags,
                author_model=req.author_model,
            )
            svc.rag.sync_single_note(svc.vault, note["path"])
            return note
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/vault/note")
    def delete_note(path: str = Query(...)) -> dict[str, Any]:
        try:
            canonical = svc.vault.rel_str(svc.vault.resolve_path(path))
            deleted = svc.vault.delete_note(canonical)
            if not deleted:
                raise HTTPException(status_code=404, detail=f"Note not found: {canonical}")
            svc.rag.sync_single_note(svc.vault, canonical)
            return {"deleted": True, "path": canonical}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/vault/notebook")
    def create_notebook(req: NotebookCreateRequest) -> dict[str, Any]:
        try:
            return svc.vault.create_notebook(req.path, instructions=req.instructions)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/vault/notebook")
    def delete_notebook(path: str = Query(...)) -> dict[str, Any]:
        try:
            trashed = svc.vault.trash_notebook(path)
            svc.rag.sync_vault(svc.vault)
            return {"deleted": True, **trashed}
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/vault/import")
    def import_chat(req: ImportChatRequest) -> dict[str, Any]:
        try:
            note = svc.vault.import_chat(
                title=req.title,
                raw_text=req.raw_text,
                folder=req.folder,
                tags=req.tags,
            )
            svc.rag.sync_single_note(svc.vault, note["path"])
            return note
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # --- Knowledge Graph Routes ---

    @app.get("/api/graph")
    def get_graph(include_semantic: bool = True) -> dict[str, Any]:
        svc.rag.sync_vault(svc.vault)
        nodes, wikilink_edges = svc.vault.build_wikilink_graph()
        edges = list(wikilink_edges)
        if include_semantic:
            existing_pairs = {(e["source"], e["target"]) for e in wikilink_edges}
            semantic_edges = svc.rag.get_semantic_bridges(
                existing_pairs=existing_pairs,
                threshold=0.38,
                max_per_note=2,
            )
            edges.extend(semantic_edges)
            deg_map: dict[str, int] = {n["id"]: n["degree"] for n in nodes}
            for e in semantic_edges:
                deg_map[e["source"]] = deg_map.get(e["source"], 0) + 1
                deg_map[e["target"]] = deg_map.get(e["target"], 0) + 1
            for n in nodes:
                n["degree"] = deg_map.get(n["id"], n["degree"])
        return {"nodes": nodes, "edges": edges}

    # --- RAG Routes ---

    @app.get("/api/rag/stats")
    def rag_stats() -> dict[str, Any]:
        return svc.rag.get_stats()

    @app.post("/api/rag/reindex")
    def rag_reindex(force: bool = False) -> dict[str, Any]:
        return svc.rag.sync_vault(svc.vault, force=force)

    @app.get("/api/rag/search")
    def rag_search(
        q: str = Query(..., min_length=1),
        top_k: int = Query(8, ge=1, le=20),
        scope: list[str] = Query(default=[]),
        scope_only: bool = False,
    ) -> dict[str, Any]:
        svc.rag.sync_vault(svc.vault)
        hits = svc.rag.search(query=q, top_k=top_k, scope_paths=scope or None, scope_only=scope_only)
        return {"query": q, "hits": hits}

    # --- Skills & Dynamic Specialization Routes ---

    def _serialize_skill(sk: Any) -> dict[str, Any]:
        return {
            "id": sk.id,
            "name": sk.name,
            "icon": sk.icon,
            "description": sk.description,
            "folders": sk.folders,
            "keywords": sk.keywords,
            "instructions": sk.instructions,
            "is_fallback": sk.is_fallback,
        }

    @app.get("/api/skills")
    def list_skills() -> dict[str, Any]:
        return {"skills": [_serialize_skill(sk) for sk in svc.skills.list_skills()]}

    @app.post("/api/skills")
    def create_skill(req: SkillUpsertRequest) -> dict[str, Any]:
        try:
            sk = svc.skills.save_skill(
                name=req.name,
                instructions=req.instructions,
                description=req.description,
                icon=req.icon,
                folders=req.folders,
                keywords=req.keywords,
                skill_id=req.id,
                must_exist=False,
            )
            return _serialize_skill(sk)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.put("/api/skills/{skill_id}")
    def update_skill(skill_id: str, req: SkillUpsertRequest) -> dict[str, Any]:
        try:
            sk = svc.skills.save_skill(
                name=req.name,
                instructions=req.instructions,
                description=req.description,
                icon=req.icon,
                folders=req.folders,
                keywords=req.keywords,
                skill_id=skill_id,
                must_exist=True,
            )
            return _serialize_skill(sk)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/skills/{skill_id}")
    def delete_skill(skill_id: str) -> dict[str, Any]:
        try:
            deleted = svc.skills.delete_skill(skill_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Skill not found: {skill_id}")
        return {"deleted": True, "id": skill_id}

    @app.post("/api/skills/preview")
    def preview_specialization(req: SpecializationPreviewRequest) -> dict[str, Any]:
        spec = svc.skills.resolve_specialization(
            vault=svc.vault,
            embedder=svc.embedder,
            query=req.query,
            active_note=req.active_note,
            scope_paths=req.scope_paths,
            pinned_skills=req.pinned_skills,
            notebook=req.notebook,
        )
        return {
            "active_skills": spec["active_skills"],
            "notebook_rules": spec["notebook_rules"],
            "context_files": spec["context_files"],
        }

    # --- Chat Sessions & Streaming ReAct Agent ---

    @app.get("/api/sessions")
    def list_sessions(notebook: str | None = None) -> dict[str, Any]:
        return {"sessions": svc.rag.list_sessions(notebook=notebook)}

    @app.post("/api/sessions")
    def create_session(req: CreateSessionRequest) -> dict[str, Any]:
        return svc.rag.create_session(
            title=req.title,
            active_notes=req.active_notes,
            notebook=req.notebook,
        )

    @app.patch("/api/sessions/{session_id}")
    def update_session(session_id: str, req: UpdateSessionRequest) -> dict[str, Any]:
        updated = svc.rag.update_session(
            session_id=session_id,
            title=req.title,
            notebook=req.notebook,
        )
        if not updated:
            raise HTTPException(status_code=404, detail=f"Session not found: {session_id}")
        return updated

    @app.get("/api/sessions/{session_id}")
    def get_session(session_id: str) -> dict[str, Any]:
        sess = svc.rag.get_session(session_id)
        return {
            "session_id": session_id,
            "summary": (sess.get("summary") or "") if sess else "",
            "summary_until_msg_id": int(sess.get("summary_until_msg_id") or 0) if sess else 0,
            "messages": svc.rag.get_session_messages(session_id),
        }

    @app.post("/api/sessions/{session_id}/compact")
    async def compact_session(session_id: str) -> dict[str, Any]:
        try:
            return await compact_session_history(
                settings=svc.settings,
                rag=svc.rag,
                session_id=session_id,
                force=True,
            )
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    @app.delete("/api/sessions/{session_id}")
    def delete_session(session_id: str) -> dict[str, Any]:
        deleted = svc.rag.delete_session(session_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Session not found")
        return {"deleted": True, "session_id": session_id}

    @app.post("/api/chat/stream")
    async def chat_stream(req: ChatStreamRequest) -> StreamingResponse:
        async def event_gen():
            async for payload in stream_agent_turn(
                settings=svc.settings,
                vault=svc.vault,
                rag=svc.rag,
                skills=svc.skills,
                mcp_manager=svc.mcp,
                session_id=req.session_id,
                user_message=req.message,
                active_note=req.active_note,
                scope_paths=req.scope_paths,
                scope_only=req.scope_only,
                pinned_skills=req.pinned_skills,
                enable_web=req.enable_web,
            ):
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

        return StreamingResponse(
            event_gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # --- Built SPA Serving (when running as single local server) ---
    dist_dir = Path(settings.root_dir) / "frontend" / "dist"
    if dist_dir.is_dir():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str):
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")
            dist_root = dist_dir.resolve()
            candidate = (dist_root / full_path).resolve()
            if full_path and candidate.is_relative_to(dist_root) and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(dist_root / "index.html", headers={"Cache-Control": "no-cache"})

    return app


app = create_app()

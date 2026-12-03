"""Integration tests for FastAPI HTTP endpoints."""

from pathlib import Path

from fastapi.testclient import TestClient

from backend.config import ROOT_DIR, Settings
from backend.main import create_app


def test_api_end_to_end_without_llm_key(tmp_path: Path, skills_dir: Path) -> None:
    vault_dir = tmp_path / "vault"
    data_dir = tmp_path / "data"
    vault_dir.mkdir(parents=True)
    (vault_dir / "Robotics").mkdir()
    (vault_dir / "Robotics" / "NoteA.md").write_text(
        "# Note A\n\nActuator torque limits link to [[NoteB]].\n",
        encoding="utf-8",
    )
    (vault_dir / "Economics").mkdir()
    (vault_dir / "Economics" / "NoteB.md").write_text(
        "# Note B\n\nUnit economics of automation.\n",
        encoding="utf-8",
    )

    cfg = Settings(
        root_dir=ROOT_DIR,
        vault_dir=vault_dir,
        skills_dir=skills_dir,
        data_dir=data_dir,
        embedding_provider="hash",
    )
    app = create_app(custom_settings=cfg, start_mcp=False)

    with TestClient(app) as client:
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["rag"]["notes_count"] == 2

        tree = client.get("/api/vault/tree")
        assert tree.status_code == 200
        assert len(tree.json()["notes"]) == 2

        graph = client.get("/api/graph")
        assert graph.status_code == 200
        g = graph.json()
        assert len(g["nodes"]) == 2
        assert any(e["type"] == "wikilink" for e in g["edges"])

        imp = client.post(
            "/api/vault/import",
            json={
                "title": "Gemini Policy Chat",
                "raw_text": "You said:\nWhat about export controls?\n\nGemini said:\nControls target lithography.",
                "folder": "Politics",
                "tags": ["politics"],
            },
        )
        assert imp.status_code == 200
        assert imp.json()["path"].startswith("Politics/Gemini_Policy_Chat")

        srch = client.get("/api/rag/search", params={"q": "lithography"})
        assert srch.status_code == 200
        assert srch.json()["hits"][0]["note_path"].startswith("Politics/Gemini_Policy_Chat")

        tag_srch = client.get("/api/rag/search", params={"q": "#politics"})
        assert tag_srch.status_code == 200
        assert tag_srch.json()["hits"]
        assert all("politics" in (h.get("tags") or []) for h in tag_srch.json()["hits"])

        spec = client.post(
            "/api/skills/preview",
            json={"query": "Analyze unit economics", "active_note": "Economics/NoteB.md"},
        )
        assert spec.status_code == 200
        assert any(s["id"] == "economics" for s in spec.json()["active_skills"])

        # Custom role CRUD + fallback delete guard
        role_create = client.post(
            "/api/skills",
            json={
                "name": "Редактор текстов",
                "icon": "pen-tool",
                "description": "Сокращает воду и правит стиль.",
                "folders": ["inbox"],
                "keywords": ["текст", "редактура"],
                "instructions": "Пиши коротко и ясно.",
            },
        )
        assert role_create.status_code == 200
        role_id = role_create.json()["id"]
        assert role_create.json()["instructions"] == "Пиши коротко и ясно."

        role_update = client.put(
            f"/api/skills/{role_id}",
            json={
                "name": "Главный редактор",
                "icon": "book-open",
                "description": "Жёсткая редактура",
                "folders": ["inbox"],
                "keywords": ["текст"],
                "instructions": "Убирай канцеляризмы.",
            },
        )
        assert role_update.status_code == 200
        assert role_update.json()["name"] == "Главный редактор"
        assert "канцеляризмы" in role_update.json()["instructions"]

        assert client.delete("/api/skills/general-research").status_code == 400
        role_del = client.delete(f"/api/skills/{role_id}")
        assert role_del.status_code == 200
        assert role_del.json()["deleted"] is True

        # CORS should not reflect arbitrary external origins
        cors_bad = client.get("/api/health", headers={"Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in cors_bad.headers

        # /api/provider/models must block arbitrary base_url on preset providers without explicit api_key
        probe_block = client.post(
            "/api/provider/models",
            json={"provider": "gemini", "base_url": "https://attacker.tld"},
        )
        assert probe_block.status_code == 400

        # Non-canonical DELETE /api/vault/note path (without .md) must remove note from RAG too
        assert client.post(
            "/api/vault/note",
            json={"path": "Inbox/Transient_Unnormalized.md", "content": "# Transient Unnormalized\n\nUniqueRagToken9988."},
        ).status_code == 200
        assert client.get("/api/rag/search", params={"q": "UniqueRagToken9988"}).json()["hits"]
        del_unnorm = client.delete("/api/vault/note", params={"path": "/Inbox/Transient_Unnormalized"})
        assert del_unnorm.status_code == 200
        assert del_unnorm.json()["path"] == "Inbox/Transient_Unnormalized.md"
        assert client.get("/api/rag/search", params={"q": "UniqueRagToken9988"}).json()["hits"] == []

        appended = client.post(
            "/api/vault/note/append",
            json={"path": "Inbox/Thought.md", "content": "Key insight linked to [[NoteA]].", "heading": "Takeaway"},
        )
        assert appended.status_code == 200
        assert "NoteA" in appended.json()["content"]

        sess = client.post("/api/sessions", json={"title": "Test Chat", "active_notes": ["Robotics/NoteA.md"]})
        assert sess.status_code == 200
        sid = sess.json()["id"]

        # Switch to cloudru preset with temporary session key
        cloudru_resp = client.post(
            "/api/provider",
            json={"provider": "cloudru", "model": "GigaChat/GigaChat-4-708B-A41", "api_key": "test-cloudru-key"},
        )
        assert cloudru_resp.status_code == 200
        assert cloudru_resp.json()["provider"] == "cloudru"
        assert cloudru_resp.json()["base_url"] == "https://foundation-models.api.cloud.ru/v1"
        assert cloudru_resp.json()["configured"] is True

        # Switch to unconfigured custom provider to verify graceful SSE error handling
        prov = client.post("/api/provider", json={"provider": "custom", "base_url": "", "api_key": "", "model": "test"})
        assert prov.status_code == 200
        assert prov.json()["configured"] is False

        stream = client.post(
            "/api/chat/stream",
            json={"session_id": sid, "message": "Hello", "active_note": "Robotics/NoteA.md"},
        )
        assert stream.status_code == 200
        assert "specialization" in stream.text
        assert "done" in stream.text

        # Create notebook, add note inside it, verify RAG indexes it, then soft-delete notebook and verify RAG pruning
        nb_create = client.post(
            "/api/vault/notebook",
            json={"path": "TempNotebook", "instructions": "Verify API rules."},
        )
        assert nb_create.status_code == 200
        assert nb_create.json()["path"] == "TempNotebook"
        assert nb_create.json()["has_context"] is True

        assert client.post(
            "/api/vault/note",
            json={"path": "TempNotebook/TestNote.md", "content": "# Test Note\n\nTemporary notebook body."},
        ).status_code == 200
        stats_before = client.get("/api/rag/stats").json()

        nb_del = client.delete("/api/vault/notebook", params={"path": "TempNotebook"})
        assert nb_del.status_code == 200
        assert nb_del.json()["deleted"] is True
        assert nb_del.json()["notes_count"] == 1
        assert nb_del.json()["trash_path"].startswith(".trash/")
        assert not (vault_dir / "TempNotebook").exists()
        stats_after = client.get("/api/rag/stats").json()
        assert stats_after["notes_count"] == stats_before["notes_count"] - 1

        # Create notebook-bound session and update its title & notebook via PATCH
        nb_sess = client.post(
            "/api/sessions",
            json={"title": "Robotics Thread", "active_notes": ["Robotics/NoteA.md"], "notebook": "Robotics"},
        )
        assert nb_sess.status_code == 200
        nb_sid = nb_sess.json()["id"]
        assert nb_sess.json()["notebook"] == "Robotics"

        filtered = client.get("/api/sessions", params={"notebook": "Robotics"}).json()["sessions"]
        assert any(s["id"] == nb_sid for s in filtered)

        patched = client.patch(
            f"/api/sessions/{nb_sid}",
            json={"title": "Renamed Thread", "notebook": "Economics"},
        )
        assert patched.status_code == 200
        assert patched.json()["title"] == "Renamed Thread"
        assert patched.json()["notebook"] == "Economics"


def test_skills_integrity_and_graph_on_vault(tmp_path: Path, skills_dir: Path) -> None:
    cfg = Settings(
        root_dir=ROOT_DIR,
        vault_dir=tmp_path / "vault",
        skills_dir=skills_dir,
        data_dir=tmp_path / "data",
        embedding_provider="hash",
    )
    app = create_app(custom_settings=cfg, start_mcp=False)
    with TestClient(app) as client:
        assert client.post(
            "/api/vault/note",
            json={"path": "Robotics/NoteA.md", "content": "# Note A\nLinks to [[NoteB]]"},
        ).status_code == 200
        assert client.post(
            "/api/vault/note",
            json={"path": "Economics/NoteB.md", "content": "# Note B\nMarket analysis"},
        ).status_code == 200

        health = client.get("/api/health").json()
        assert health["rag"]["notes_count"] == 2

        skills = client.get("/api/skills").json()["skills"]
        skill_ids = {s["id"] for s in skills}
        assert {"robotics-it", "economics", "geopolitics", "general-research"} <= skill_ids

        graph = client.get("/api/graph").json()
        assert len(graph["nodes"]) == 2
        assert any(e["type"] == "wikilink" for e in graph["edges"])


def test_empty_vault_stays_empty_on_startup(tmp_path: Path, skills_dir: Path) -> None:
    empty_vault = tmp_path / "fresh_vault"
    cfg = Settings(
        root_dir=ROOT_DIR,
        vault_dir=empty_vault,
        skills_dir=skills_dir,
        data_dir=tmp_path / "data",
        embedding_provider="hash",
    )
    app = create_app(custom_settings=cfg, start_mcp=False)
    with TestClient(app) as client:
        health = client.get("/api/health").json()
        assert health["rag"]["notes_count"] == 0
        assert list(empty_vault.rglob("*")) == []
        assert client.get("/api/vault/tree").json()["notes"] == []
        assert client.get("/api/graph").json()["nodes"] == []


def test_lifespan_starts_and_stops_mcp_cleanly(tmp_path: Path, skills_dir: Path) -> None:
    cfg = Settings(
        root_dir=ROOT_DIR,
        vault_dir=tmp_path / "vault",
        skills_dir=skills_dir,
        data_dir=tmp_path / "data",
        embedding_provider="hash",
    )
    app = create_app(custom_settings=cfg, start_mcp=True)
    with TestClient(app) as client:
        resp = client.get("/api/health")
        assert resp.status_code == 200
        assert app.state.svc.mcp.server is not None
        assert app.state.svc.mcp.server.session is not None
    assert app.state.svc.mcp.server is None


def test_built_frontend_spa_is_served(tmp_path: Path, skills_dir: Path) -> None:
    dist_index = ROOT_DIR / "frontend" / "dist" / "index.html"
    assert dist_index.is_file(), "frontend/dist/index.html must be built"
    cfg = Settings(
        root_dir=ROOT_DIR,
        vault_dir=tmp_path / "vault",
        skills_dir=skills_dir,
        data_dir=tmp_path / "data",
        embedding_provider="hash",
    )
    app = create_app(custom_settings=cfg, start_mcp=False)
    with TestClient(app) as client:
        res = client.get("/")
        assert res.status_code == 200
        assert "Synapse Vault" in res.text
        # Verify traversal attempt falls back to index.html rather than leaking files
        trav = client.get("/../../pyproject.toml")
        assert trav.status_code == 200
        assert "Synapse Vault" in trav.text





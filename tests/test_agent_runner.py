"""Unit tests for agent_runner helpers (citation extraction, history formatting, dynamic prompt)."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from backend.agent_runner import (
    _build_chat_input_messages,
    _build_system_instructions,
    _compact_history_with_llm,
    _extract_citations_from_tool_output,
    _fetch_webpage_impl,
    _format_history_prompt,
    _make_context_compaction_filter,
    _select_messages_for_compaction,
)
from agents.run import CallModelData, ModelInputData
from backend.config import RuntimeProviderOverride, Settings, normalize_compat_messages


def test_normalize_compat_messages_flattens_tool_list_content() -> None:
    msgs = [
        {"role": "user", "content": "hi"},
        {
            "role": "tool",
            "tool_call_id": "call_1",
            "content": [{"type": "text", "text": '{"hits": []}'}],
        },
        {"role": "tool", "tool_call_id": "call_2", "content": ""},
    ]
    out = normalize_compat_messages(msgs)
    assert out[0]["content"] == "hi"
    assert out[1]["content"] == '{"hits": []}'
    assert out[2]["content"] == "ok"


def test_extract_citations_from_tool_output() -> None:
    search_out = json.dumps(
        {
            "query": "actuators",
            "hits": [
                {"note_path": "Robotics/Humanoid_Actuators_Chat.md", "score": 0.03, "semantic_sim": 0.61},
                {"note_path": "Economics/Supply_Chain_Rare_Earths.md", "score": 0.02, "semantic_sim": 0.45},
                {"note_path": "Robotics/Humanoid_Actuators_Chat.md", "score": 0.01, "semantic_sim": 0.50},
                {"note_path": "Inbox/Irrelevant.md", "score": 0.01, "semantic_sim": 0.08},
            ],
        }
    )
    assert _extract_citations_from_tool_output(search_out) == [
        "Robotics/Humanoid_Actuators_Chat.md",
        "Economics/Supply_Chain_Rare_Earths.md",
    ]

    read_out = json.dumps({"path": "Politics/Chip_Export_Controls_Brief.md", "title": "Chips"})
    assert _extract_citations_from_tool_output(read_out) == ["Politics/Chip_Export_Controls_Brief.md"]

    # Wrapped MCP TextContent dict
    mcp_wrapped = {"type": "text", "text": search_out}
    assert _extract_citations_from_tool_output(mcp_wrapped) == [
        "Robotics/Humanoid_Actuators_Chat.md",
        "Economics/Supply_Chain_Rare_Earths.md",
    ]


def test_format_history_prompt_and_system_instructions() -> None:
    history = [
        {"role": "user", "content": "First question"},
        {"role": "assistant", "content": "First answer"},
    ]
    prompt = _format_history_prompt(history, "Follow-up")
    assert "First question" in prompt
    assert "Follow-up" in prompt

    spec = {"compiled_instructions": "### Активный навык: Экономист-аналитик"}
    sys_msg = _build_system_instructions(
        specialization=spec,
        active_note="Robotics/Humanoid_Actuators_Chat.md",
        scope_paths=["Robotics/Humanoid_Actuators_Chat.md"],
        scope_only=True,
        enable_web=False,
    )
    assert "Robotics/Humanoid_Actuators_Chat.md" in sys_msg
    assert "scope_only=true" in sys_msg
    assert "Экономист-аналитик" in sys_msg


def test_format_history_prompt_skips_errors_and_preserves_long_report() -> None:
    long_report = ("# Большой доклад\n\n" + ("Подробный экономический анализ истории денег. " * 290)).strip()
    assert len(long_report) > 13000

    history = [
        {"id": 1, "role": "user", "content": "Сделай доклад", "meta": {}},
        {"id": 2, "role": "assistant", "content": "Ошибка при обращении к модели: Request timed out.", "meta": {"error": True}},
        {"id": 3, "role": "user", "content": "Сделай доклад", "meta": {}},
        {"id": 4, "role": "assistant", "content": long_report, "meta": {}},
        {"id": 5, "role": "user", "content": "сохрани доклад", "meta": {}},
        {"id": 6, "role": "assistant", "content": "Ошибка при обращении к модели: Request timed out.", "meta": {"error": True}},
    ]
    prompt = _format_history_prompt(history, "сохрани доклад")
    assert "Request timed out" not in prompt
    assert prompt.count("Сделай доклад") == 1
    assert "msg_id=4" in prompt
    assert long_report in prompt


def test_create_openai_client_uses_extended_read_timeout() -> None:
    s = Settings(override=RuntimeProviderOverride(provider="cloudru", api_key="test-key"))
    client, _ = s.create_openai_client()
    assert client.timeout == 240.0
    assert client.max_retries == 2


def test_extract_citations_ignores_non_note_and_error_tools() -> None:
    role_out = json.dumps({"status": "role_created", "id": "critic", "path": "critic.md"})
    assert _extract_citations_from_tool_output(role_out, tool_name="save_role") == []

    nb_out = json.dumps({"status": "notebook_ready", "path": "Research"})
    assert _extract_citations_from_tool_output(nb_out, tool_name="create_notebook") == []

    blocked_out = json.dumps({"status": "confirmation_required", "path": "Inbox/Secret.md"})
    assert _extract_citations_from_tool_output(blocked_out, tool_name="write_or_update_note") == []


@pytest.mark.asyncio
async def test_fetch_webpage_blocks_ssrf_loopback_and_private_ips() -> None:
    res_loopback = json.loads(await _fetch_webpage_impl("http://127.0.0.1:8000/api/health"))
    assert "error" in res_loopback

    res_localhost = json.loads(await _fetch_webpage_impl("http://localhost:8000/api/health"))
    assert "error" in res_localhost

    res_meta = json.loads(await _fetch_webpage_impl("http://169.254.169.254/latest/meta-data/"))
    assert "error" in res_meta


def test_build_system_instructions_strictly_scopes_to_session_notebook() -> None:
    sys_msg = _build_system_instructions(
        specialization={"compiled_instructions": ""},
        active_note="Economics/B.md",
        scope_paths=[],
        scope_only=False,
        enable_web=False,
        vault_notes=[
            {"path": "Robotics/A.md", "title": "Note A"},
            {"path": "Economics/B.md", "title": "Note B"},
        ],
        session_notebook="Robotics",
    )
    assert "Robotics/A.md" in sys_msg
    assert "Economics/B.md" not in sys_msg
    assert 'scope_paths=["Robotics"]' in sys_msg
    assert "scope_only=true" in sys_msg
    assert 'folder="Robotics"' in sys_msg
    assert "batch_update_tags" in sys_msg
    assert "batch_delete_notebooks" in sys_msg


def test_build_system_instructions_injects_exact_datetime_grounding() -> None:
    fixed_now = datetime(2026, 12, 4, 19, 30, tzinfo=timezone(timedelta(hours=3), name="MSK"))
    sys_msg = _build_system_instructions(
        specialization={"compiled_instructions": ""},
        active_note=None,
        scope_paths=[],
        scope_only=False,
        enable_web=False,
        now=fixed_now,
    )
    assert "2026-12-04 19:30 MSK" in sys_msg
    assert "пятница" in sys_msg
    assert "get_current_datetime" in sys_msg


def test_build_chat_input_messages_native_roles_and_archive_digest() -> None:
    history = []
    for i in range(1, 21):
        role = "user" if i % 2 == 1 else "assistant"
        meta = {"citations": [f"Economics/Note_{i}.md"]} if role == "assistant" else {}
        history.append({"id": i, "role": role, "content": f"Сообщение номер {i} с важной деталью.", "meta": meta})

    msgs = _build_chat_input_messages(history, "Новый итоговый вопрос", limit=10)
    assert msgs[-1] == {"role": "user", "content": "Новый итоговый вопрос"}
    # Early dropped turns must be distilled into an archive digest pair instead of being silently lost
    assert msgs[0]["role"] == "user"
    assert "[Сводка ранних сообщений диалога]" in msgs[0]["content"]
    assert "Сообщение номер 1" in msgs[0]["content"]
    assert msgs[1]["role"] == "assistant"
    # Recent turns retain native roles, msg_id, and citations
    recent_assistant = [m for m in msgs if m["role"] == "assistant" and "[msg_id=20]" in m["content"]]
    assert recent_assistant
    assert "[Заметки: Economics/Note_20.md]" in recent_assistant[0]["content"]


def test_context_compaction_filter_clears_old_bulky_tool_outputs() -> None:
    filter_fn, stats = _make_context_compaction_filter(char_budget=50000, keep_recent_tools=3)

    long_note_1 = json.dumps({"path": "Economics/History.md", "title": "History", "content": "Текст " * 400})
    long_list_2 = json.dumps({"total_count": 43, "notes": [{"path": f"AI/N{i}.md"} for i in range(43)]})
    long_search_3 = json.dumps(
        {
            "query": "инфляция",
            "hits": [{"note_path": "Economics/Fiat.md", "text": "Контент " * 150} for _ in range(4)],
        }
    )
    recent_1 = json.dumps({"path": "AI/Recent1.md", "title": "R1", "content": "Свежий " * 300})
    recent_2 = json.dumps({"path": "AI/Recent2.md", "title": "R2", "content": "Свежий2 " * 300})
    recent_3 = json.dumps({"path": "AI/Recent3.md", "title": "R3", "content": "Свежий3 " * 300})

    items = [
        {"role": "user", "content": "Разбери заметки"},
        {"type": "function_call", "call_id": "c1", "name": "read_note", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "c1", "output": long_note_1},
        {"type": "function_call", "call_id": "c2", "name": "list_notes", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "c2", "output": long_list_2},
        {"type": "function_call", "call_id": "c3", "name": "search_vault", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "c3", "output": long_search_3},
        {"type": "function_call", "call_id": "c4", "name": "read_note", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "c4", "output": recent_1},
        {"type": "function_call", "call_id": "c5", "name": "read_note", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "c5", "output": recent_2},
        {"type": "function_call", "call_id": "c6", "name": "read_note", "arguments": "{}"},
        {"type": "function_call_output", "call_id": "c6", "output": recent_3},
    ]
    call_data = CallModelData(
        model_data=ModelInputData(input=items, instructions="sys"),
        agent=None,  # type: ignore[arg-type]
        context=None,
    )
    filtered = filter_fn(call_data)
    assert stats["cleared_tool_outputs"] == 3

    out_by_cid = {
        it["call_id"]: it["output"]
        for it in filtered.input
        if isinstance(it, dict) and it.get("type") == "function_call_output"
    }
    # Older 3 cleared with structured stubs, preserving call_id
    assert '"compacted":true' in out_by_cid["c1"] and "Economics/History.md" in out_by_cid["c1"]
    assert '"compacted":true' in out_by_cid["c2"] and "43" in out_by_cid["c2"]
    assert '"compacted":true' in out_by_cid["c3"] and "Economics/Fiat.md" in out_by_cid["c3"]
    # Recent 3 kept verbatim
    assert out_by_cid["c4"] == recent_1
    assert out_by_cid["c5"] == recent_2
    assert out_by_cid["c6"] == recent_3
    # Original input items list not mutated in place
    assert items[2]["output"] == long_note_1


def test_select_messages_for_compaction_thresholds_and_force() -> None:
    short = [{"id": i, "role": "user" if i % 2 else "assistant", "content": "Короткий текст"} for i in range(1, 11)]
    assert _select_messages_for_compaction(short, "", 0) == ([], 0)

    # 16 messages triggers automatic initial compaction leaving 8 recent turns
    long_hist = [{"id": i, "role": "user" if i % 2 else "assistant", "content": f"Реплика {i}"} for i in range(1, 17)]
    delta, until_id = _select_messages_for_compaction(long_hist, "", 0)
    assert [m["id"] for m in delta] == list(range(1, 9))
    assert until_id == 8

    # Adding only 2 more turns (total 18, delta=2 < 6) does not re-trigger yet
    longer_hist = long_hist + [
        {"id": 17, "role": "user", "content": "ещё 17"},
        {"id": 18, "role": "assistant", "content": "ещё 18"},
    ]
    assert _select_messages_for_compaction(longer_hist, "Уже есть сводка", 8) == ([], 8)

    # force=True compacts remaining unsummarized older messages (9, 10)
    forced_delta, forced_until = _select_messages_for_compaction(longer_hist, "Уже есть сводка", 8, force=True)
    assert [m["id"] for m in forced_delta] == [9, 10]
    assert forced_until == 10

    # Reaching >= 6 new unsummarized older turns (total 22 -> older up to 14 -> delta 9..14) triggers automatically
    batch_hist = longer_hist + [
        {"id": i, "role": "user" if i % 2 else "assistant", "content": f"Реплика {i}"} for i in range(19, 23)
    ]
    auto_delta, auto_until = _select_messages_for_compaction(batch_hist, "Уже есть сводка", 8)
    assert [m["id"] for m in auto_delta] == list(range(9, 15))
    assert auto_until == 14


def test_build_chat_input_messages_with_persisted_summary_avoids_duplication() -> None:
    hist = [
        {"id": i, "role": "user" if i % 2 else "assistant", "content": f"Turn {i}", "meta": {}}
        for i in range(1, 15)
    ]
    msgs = _build_chat_input_messages(
        hist,
        "Итог?",
        limit=10,
        session_summary="1. Цель: анализ денег\n3. Заметки: Economics/History_of_Money.md",
        summary_until_msg_id=8,
    )
    assert msgs[0]["role"] == "user"
    assert "автокомпакция" in msgs[0]["content"]
    assert "Economics/History_of_Money.md" in msgs[0]["content"]
    assert msgs[1]["role"] == "assistant"
    # Turns 1..8 covered by summary must not be repeated verbatim; turns 9..14 must be kept
    joined = "\n".join(m["content"] for m in msgs)
    assert "Turn 1\n" not in joined and "Turn 8" not in joined
    assert "Turn 9" in joined and "Turn 14" in joined


@pytest.mark.asyncio
async def test_compact_history_with_llm_merges_and_handles_errors() -> None:
    class _FakeMsg:
        def __init__(self, content: str) -> None:
            self.content = content

    class _FakeChoice:
        def __init__(self, content: str) -> None:
            self.message = _FakeMsg(content)

    class _FakeResp:
        def __init__(self, content: str) -> None:
            self.choices = [_FakeChoice(content)]

    class _FakeCompletions:
        def __init__(self, should_fail: bool = False) -> None:
            self.should_fail = should_fail
            self.calls: list[dict] = []

        async def create(self, **kwargs):
            self.calls.append(kwargs)
            if self.should_fail:
                raise RuntimeError("API error")
            return _FakeResp("1. **Цель:** Сравнить энергию и ИИ\n3. **Заметки:** AI/AI_Data_Centers_Power_Wall.md")

    class _FakeChat:
        def __init__(self, should_fail: bool = False) -> None:
            self.completions = _FakeCompletions(should_fail=should_fail)

    class _FakeClient:
        def __init__(self, should_fail: bool = False) -> None:
            self.chat = _FakeChat(should_fail=should_fail)

    delta = [
        {"id": 1, "role": "user", "content": "Сравни энергопотребление ЦОД", "meta": {}},
        {
            "id": 2,
            "role": "assistant",
            "content": "Разобрал ограничения электросетей.",
            "meta": {"citations": ["AI/AI_Data_Centers_Power_Wall.md"]},
        },
    ]
    client = _FakeClient()
    summary = await _compact_history_with_llm(client, "test-model", "Предыдущая тема: атом", delta)
    assert summary is not None
    assert "AI/AI_Data_Centers_Power_Wall.md" in summary
    assert "Предыдущая тема: атом" in client.chat.completions.calls[0]["messages"][1]["content"]

    failing_client = _FakeClient(should_fail=True)
    assert await _compact_history_with_llm(failing_client, "test-model", "old", delta) is None


def test_settings_agent_max_turns_defaults_unlimited_and_parses_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AGENT_MAX_TURNS", raising=False)
    assert Settings().agent_max_turns is None

    monkeypatch.setenv("AGENT_MAX_TURNS", "50")
    assert Settings().agent_max_turns == 50

    for val in ("0", "unlimited", "off", "invalid"):
        monkeypatch.setenv("AGENT_MAX_TURNS", val)
        assert Settings().agent_max_turns is None


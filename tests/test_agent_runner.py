"""Unit tests for agent_runner helpers (citation extraction, history formatting, dynamic prompt)."""

import json

from backend.agent_runner import (
    _build_system_instructions,
    _extract_citations_from_tool_output,
    _format_history_prompt,
)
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

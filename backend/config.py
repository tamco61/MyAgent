"""Multi-provider LLM and local embedding configuration for Synapse Vault."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv
from openai import AsyncOpenAI

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

ProviderName = Literal["gemini", "yandex", "cloudru", "ollama", "custom"]

DEFAULT_MODELS: dict[str, str] = {
    "gemini": "gemini-2.5-flash",
    "yandex": "yandexgpt-5.1",
    "cloudru": "GigaChat/GigaChat-4-708B-A41",
    "ollama": "qwen2.5:14b",
    "custom": "gpt-4o-mini",
}

PROVIDER_LABELS: dict[str, str] = {
    "gemini": "Google Gemini",
    "yandex": "Yandex AI Studio",
    "cloudru": "Cloud.ru (GigaChat)",
    "ollama": "Ollama (Local)",
    "custom": "Custom OpenAI-Compatible",
}


def normalize_compat_messages(messages: Any) -> Any:
    """Flatten structured list tool-message content into plain strings for Yandex/GigaChat/OpenAI-compat APIs."""
    if not isinstance(messages, list):
        return messages
    normalized: list[Any] = []
    for msg in messages:
        if not isinstance(msg, dict):
            normalized.append(msg)
            continue
        role = msg.get("role")
        content = msg.get("content")
        if role == "tool" and isinstance(content, list):
            parts: list[str] = []
            for item in content:
                if isinstance(item, dict) and item.get("type") == "text":
                    parts.append(str(item.get("text") or ""))
                elif isinstance(item, str):
                    parts.append(item)
                else:
                    parts.append(str(item))
            text = "\n".join(p for p in parts if p).strip() or "ok"
            normalized.append({**msg, "content": text})
        elif role == "tool" and (content is None or content == ""):
            normalized.append({**msg, "content": "ok"})
        else:
            normalized.append(msg)
    return normalized


def _attach_compat_normalizer(client: AsyncOpenAI) -> AsyncOpenAI:
    orig_create = client.chat.completions.create

    async def _wrapped_create(*args: Any, **kwargs: Any) -> Any:
        if "messages" in kwargs:
            kwargs["messages"] = normalize_compat_messages(kwargs["messages"])
        return await orig_create(*args, **kwargs)

    client.chat.completions.create = _wrapped_create  # type: ignore[method-assign]
    return client


def _resolve_dir(env_name: str, default_sub: str) -> Path:
    raw = os.getenv(env_name, "").strip()
    if raw:
        p = Path(raw)
        return p if p.is_absolute() else (ROOT_DIR / p).resolve()
    return (ROOT_DIR / default_sub).resolve()


def _parse_optional_positive_int(env_name: str) -> int | None:
    raw = os.getenv(env_name, "").strip().lower()
    if not raw or raw in ("0", "none", "null", "false", "unlimited", "off"):
        return None
    try:
        val = int(raw)
        return val if val > 0 else None
    except ValueError:
        return None


@dataclass
class RuntimeProviderOverride:
    """In-memory runtime overrides from UI (never persisted to git)."""

    provider: ProviderName | None = None
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None
    folder_id: str | None = None


@dataclass
class Settings:
    """Application paths, embedding config, and provider resolution."""

    root_dir: Path = ROOT_DIR
    vault_dir: Path = field(default_factory=lambda: _resolve_dir("VAULT_DIR", "vault"))
    skills_dir: Path = field(default_factory=lambda: _resolve_dir("SKILLS_DIR", "skills"))
    data_dir: Path = field(default_factory=lambda: _resolve_dir("DATA_DIR", "data"))
    embedding_provider: str = field(
        default_factory=lambda: os.getenv("EMBEDDING_PROVIDER", "auto").strip().lower() or "auto"
    )
    embedding_model: str = field(
        default_factory=lambda: os.getenv(
            "EMBEDDING_MODEL",
            "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
        ).strip()
    )
    agent_max_turns: int | None = field(
        default_factory=lambda: _parse_optional_positive_int("AGENT_MAX_TURNS")
    )
    override: RuntimeProviderOverride = field(default_factory=RuntimeProviderOverride)
    provider_overrides: dict[str, RuntimeProviderOverride] = field(default_factory=dict)

    @property
    def db_path(self) -> Path:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return self.data_dir / "brain.db"

    @property
    def active_provider(self) -> ProviderName:
        raw = (self.override.provider or os.getenv("LLM_PROVIDER", "gemini")).strip().lower()
        if raw in ("gemini", "yandex", "cloudru", "ollama", "custom"):
            return raw  # type: ignore[return-value]
        return "gemini"

    def _effective_override(self, provider: ProviderName) -> RuntimeProviderOverride | None:
        if self.override.provider == provider or (
            self.override.provider is None and provider == self.active_provider
        ):
            return self.override
        return self.provider_overrides.get(provider)

    def apply_provider_update(
        self,
        provider: ProviderName,
        model: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
        folder_id: str | None = None,
    ) -> dict[str, Any]:
        """Update and activate provider configuration while preserving per-provider session overrides."""
        current_prov = self.override.provider
        if current_prov is not None and current_prov not in self.provider_overrides:
            self.provider_overrides[current_prov] = self.override

        target = self.provider_overrides.get(provider)
        if target is None:
            target = RuntimeProviderOverride(provider=provider)
        target.provider = provider
        if model is not None:
            target.model = model.strip() or None
        if api_key is not None:
            target.api_key = api_key.strip() or None
        if base_url is not None:
            target.base_url = base_url.strip() or None
        if folder_id is not None:
            target.folder_id = folder_id.strip() or None

        self.provider_overrides[provider] = target
        self.override = target
        return self.public_provider_status()

    def resolve_provider(self, provider_name: ProviderName | None = None) -> dict[str, Any]:
        """Return resolved endpoint, model, credentials, and readiness status."""
        provider = provider_name or self.active_provider
        ov = self._effective_override(provider)

        if provider == "gemini":
            api_key = (ov.api_key if ov else None) or os.getenv("GEMINI_API_KEY", "").strip()
            base_url = (ov.base_url if ov else None) or "https://generativelanguage.googleapis.com/v1beta/openai/"
            model = (ov.model if ov else None) or os.getenv("GEMINI_MODEL", DEFAULT_MODELS["gemini"]).strip()
            return {
                "provider": "gemini",
                "label": PROVIDER_LABELS["gemini"],
                "base_url": base_url,
                "api_key": api_key,
                "model": model or DEFAULT_MODELS["gemini"],
                "project": None,
                "configured": bool(api_key),
                "missing_hint": "Set GEMINI_API_KEY in .env or pass a session key in the Provider menu.",
            }

        if provider == "yandex":
            api_key = (ov.api_key if ov else None) or os.getenv("YANDEX_API_KEY", "").strip()
            folder_id = (ov.folder_id if ov else None) or os.getenv("YANDEX_FOLDER_ID", "").strip()
            base_url = (ov.base_url if ov else None) or "https://ai.api.cloud.yandex.net/v1"
            raw_model = (ov.model if ov else None) or os.getenv("YANDEX_MODEL", DEFAULT_MODELS["yandex"]).strip()
            raw_model = raw_model or DEFAULT_MODELS["yandex"]
            if folder_id and not raw_model.startswith(("gpt://", "ds://")):
                model = f"gpt://{folder_id}/{raw_model}"
            else:
                model = raw_model
            configured = bool(api_key and (folder_id or raw_model.startswith(("gpt://", "ds://"))))
            return {
                "provider": "yandex",
                "label": PROVIDER_LABELS["yandex"],
                "base_url": base_url,
                "api_key": api_key,
                "model": model,
                "raw_model": raw_model,
                "project": folder_id or None,
                "configured": configured,
                "missing_hint": "Set YANDEX_API_KEY and YANDEX_FOLDER_ID in .env or Provider menu.",
            }

        if provider == "cloudru":
            api_key = (
                (ov.api_key if ov else None)
                or os.getenv("CLOUDRU_API_KEY", "").strip()
                or os.getenv("CLOUD_RU_API_KEY", "").strip()
            )
            base_url = (
                (ov.base_url if ov else None)
                or os.getenv("CLOUDRU_BASE_URL", "").strip()
                or os.getenv("CLOUD_RU_BASE_URL", "").strip()
                or "https://foundation-models.api.cloud.ru/v1"
            )
            model = (
                (ov.model if ov else None)
                or os.getenv("CLOUDRU_MODEL", "").strip()
                or os.getenv("CLOUD_RU_MODEL", "").strip()
                or DEFAULT_MODELS["cloudru"]
            )
            return {
                "provider": "cloudru",
                "label": PROVIDER_LABELS["cloudru"],
                "base_url": base_url,
                "api_key": api_key,
                "model": model,
                "project": None,
                "configured": bool(api_key),
                "missing_hint": "Set CLOUDRU_API_KEY in .env or pass a session key in the Provider menu.",
            }

        if provider == "ollama":
            base_url = (ov.base_url if ov else None) or os.getenv("OLLAMA_BASE_URL", "http://localhost:11434/v1").strip()
            model = (ov.model if ov else None) or os.getenv("OLLAMA_MODEL", DEFAULT_MODELS["ollama"]).strip()
            return {
                "provider": "ollama",
                "label": PROVIDER_LABELS["ollama"],
                "base_url": base_url,
                "api_key": (ov.api_key if ov else None) or "ollama",
                "model": model or DEFAULT_MODELS["ollama"],
                "project": None,
                "configured": True,
                "missing_hint": "Ensure Ollama is running locally (`ollama serve`).",
            }

        # custom OpenAI-compatible
        api_key = (ov.api_key if ov else None) or os.getenv("LLM_API_KEY", "").strip()
        base_url = (ov.base_url if ov else None) or os.getenv("LLM_BASE_URL", "").strip()
        model = (ov.model if ov else None) or os.getenv("LLM_MODEL", DEFAULT_MODELS["custom"]).strip()
        return {
            "provider": "custom",
            "label": PROVIDER_LABELS["custom"],
            "base_url": base_url,
            "api_key": api_key,
            "model": model or DEFAULT_MODELS["custom"],
            "project": None,
            "configured": bool(base_url and api_key and model),
            "missing_hint": "Set LLM_BASE_URL, LLM_API_KEY, and LLM_MODEL in .env or Provider menu.",
        }

    def public_provider_status(self) -> dict[str, Any]:
        """Return safe provider metadata without leaking raw API keys."""
        def _mask_key(key: str, provider_id: str) -> str:
            if not key or provider_id == "ollama":
                return ""
            return f"{key[:4]}...{key[-3:]}" if len(key) > 8 else "****"

        resolved = self.resolve_provider()
        presets: list[dict[str, Any]] = []
        for k in ("gemini", "yandex", "cloudru", "ollama", "custom"):
            p_res = self.resolve_provider(k)  # type: ignore[arg-type]
            presets.append(
                {
                    "id": k,
                    "label": PROVIDER_LABELS[k],
                    "default_model": DEFAULT_MODELS[k],
                    "configured": p_res["configured"],
                    "masked_key": _mask_key(p_res.get("api_key") or "", k),
                    "base_url": p_res["base_url"],
                    "project": p_res.get("project"),
                    "missing_hint": p_res["missing_hint"],
                }
            )

        return {
            "provider": resolved["provider"],
            "label": resolved["label"],
            "model": resolved["model"],
            "base_url": resolved["base_url"],
            "project": resolved.get("project"),
            "configured": resolved["configured"],
            "masked_key": _mask_key(resolved.get("api_key") or "", resolved["provider"]),
            "missing_hint": resolved["missing_hint"],
            "presets": presets,
        }

    def create_openai_client(self) -> tuple[AsyncOpenAI, str]:
        """Build AsyncOpenAI client and resolved model name for Agents SDK."""
        cfg = self.resolve_provider()
        kwargs: dict[str, Any] = {
            "api_key": cfg["api_key"] or "missing-key",
            "base_url": cfg["base_url"],
            "timeout": 240.0,
            "max_retries": 2,
        }
        if cfg.get("project"):
            kwargs["project"] = cfg["project"]
        client = _attach_compat_normalizer(AsyncOpenAI(**kwargs))
        return client, cfg["model"]


_settings: Settings | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings


def reset_settings_for_tests(
    vault_dir: Path | None = None,
    skills_dir: Path | None = None,
    data_dir: Path | None = None,
    embedding_provider: str = "hash",
) -> Settings:
    """Create isolated Settings instance for test suites."""
    global _settings
    _settings = Settings(
        vault_dir=vault_dir or ROOT_DIR / "vault",
        skills_dir=skills_dir or ROOT_DIR / "skills",
        data_dir=data_dir or ROOT_DIR / "data",
        embedding_provider=embedding_provider,
    )
    return _settings

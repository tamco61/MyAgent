# Synapse Vault — Obsidian 2.0

Локальное AI-native пространство знаний для глубокого изучения тем на стыке **политики, экономики и IT/робототехники** (и любых других предметных областей). Объединяет локальный Markdown Vault в стиле Obsidian, гибридный RAG по длинным чатам и заметкам, автономный MCP-сервер из 20 инструментов, динамическую специализацию агента и собственный 2D/3D-граф знаний.

> **Участник проекта:** `[Указать ФИО]` — архитектура, бэкенд (ReAct-агент, MCP-сервер, гибридный RAG, Dynamic Skills, управление контекстом), фронтенд-интерфейс (включая 2D/3D Canvas-граф) и тестирование.

---

## Project Statement (Мотивирующий абзац)

Большинство персональных AI-помощников либо застревают в линейных чатах (где длинные обсуждения теряются и не переиспользуются), либо требуют вручную переключаться между жёстко заданными ботами. **Synapse Vault** решает обе задачи в одном локальном приложении без облачной или SaaS-инфраструктуры:

1. **Динамическая специализация от контекста блокнота и кастомные роли:** вместо статических пресетов агент анализирует открытую заметку, отмеченные чекбоксами блокноты, правила из `_context.md` и текущий запрос, автоматически подбирая релевантные аналитические линзы из `skills/*.md` через комбинированный скоринг (папки, теги, ключевые слова и локальные эмбеддинги). Прямо из интерфейса или через MCP (`save_role` / `delete_role`) можно создавать и редактировать собственные роли.
2. **Замкнутый цикл «Длинные чаты ↔ Гибридный RAG ↔ Vault» с защитой данных:** вы можете импортировать длинные диалоги из Gemini / ChatGPT / JSON в структурированный Markdown, обсуждать их в привязанных к блокнотам сессиях и в один клик сохранять выводы обратно в Vault (`save_chat_message_to_note`) с `[[wikilinks]]`, метаданными модели-автора (`author_model`) и мгновенной доиндексацией. Деструктивные операции (удаление заметок и пакетное удаление блокнотов) защищены **двухшаговым подтверждением** (с блокировкой самоподтверждения в том же ходе) и мягким удалением в `vault/.trash/` с возможностью восстановления.
3. **Устойчивость к длинным сессиям и мультипровайдерность:** локальные мультиязычные эмбеддинги (`FastEmbed` + SQLite `FTS5` RRF) полностью отделены от LLM-провайдера, поэтому можно переключаться между **Google Gemini**, **Yandex AI Studio**, **Cloud.ru (GigaChat)**, **Ollama** или любым OpenAI-совместимым эндпоинтом без перестройки индекса. Для длинных обсуждений реализована двухуровневая защита от переполнения контекста: rolling LLM-саммаризация ранних реплик и сжатие громоздких прошлых tool-выводов «на лету» (`call_model_input_filter`).
4. **Оригинальный Obsidian-style UI с 2D/3D-графом знаний:** левый `ActivityRail`, трёхпанельное рабочее пространство с поиском по `#тегам`, панель настроек (*Внешний вид / Агенты / Модели*) и собственный **2D/3D Canvas Force-Directed Graph** с кватернионным трекболом, кластеризацией папок и семантическими RAG-мостами между заметками.

---

## Демонстрация и скриншоты

- **Видео-демонстрация (~3 мин):** `[Добавить ссылку на видео]`
- **Скриншоты интерфейса** (поместите снятые файлы в папку `images/`):
  - `images/workspace-preview.png` — рабочее пространство в стиле Obsidian (`ActivityRail`, дерево блокнотов с контекстными чекбоксами, заметка с `[[wikilinks]]`, backlinks и бейджем `author_model`, чат с динамической специализацией и аккордеоном MCP-вызовов)
  - `images/knowledge-graph.png` — интерактивный 2D/3D-граф связей с кластеризацией и семантическими RAG-мостами
  - `images/settings-and-providers.png` — настройка кастомных ролей, внешнего вида и живое переключение провайдеров (Gemini / Yandex AI Studio / Cloud.ru / Ollama)

---

## Архитектура и ключевые компоненты

| Слой | Реализация | Где находится |
|---|---|---|
| **ReAct-агент и компакция контекста** | `OpenAI Agents SDK` (`Runner.run_streamed`, `OpenAIChatCompletionsModel`), SSE-стриминг шагов и токенов, rolling LLM-саммаризация истории, очистка старых tool-ответов «на лету» (`call_model_input_filter`), опциональные веб-инструменты `web_search` (Wikipedia RU/EN, ArXiv, HN) и `fetch_webpage` с SSRF-защитой | [backend/agent_runner.py](backend/agent_runner.py) |
| **MCP-сервер (`vault-mcp`)** | `mcp` 2.x (`MCPServer`), транспорт `stdio` (`MCPServerStdio`) — **20 инструментов**: поиск и чтение (`list_notes`, `search_vault`, оконный `read_note`, `get_note_connections`, `get_current_datetime`), запись и организация (`write_or_update_note`, `save_chat_message_to_note`, `batch_update_tags`, `create_notebook`, `update_notebook_context_rule`), безопасное удаление и корзина (`delete_note`, `delete_notebook`, `batch_delete_notebooks`, `list_trash`, `restore_note`, `restore_notebook`), навыки и роли (`list_skills`, `get_skill_instructions`, `save_role`, `delete_role`) | [backend/mcp_server.py](backend/mcp_server.py) |
| **Гибридный RAG, эмбеддинги и сессии** | SQLite (`data/brain.db`, WAL): структура-ориентированный чанкинг Markdown/чатов ([backend/chunker.py](backend/chunker.py)), локальные эмбеддинги `FastEmbed` `paraphrase-multilingual-MiniLM-L12-v2` с детерминированным хеш-фолбэком ([backend/embeddings.py](backend/embeddings.py)), гибридный поиск `FTS5` BM25 + косинусный поиск через RRF и семантические мосты ([backend/rag.py](backend/rag.py)), история сессий с привязкой к блокнотам и rolling-сводками ([backend/sessions.py](backend/sessions.py)) | [backend/rag.py](backend/rag.py), [backend/sessions.py](backend/sessions.py), [backend/embeddings.py](backend/embeddings.py), [backend/chunker.py](backend/chunker.py) |
| **Vault и импортер** | Локальные `.md` файлы (`vault/`, в `.gitignore` для приватности), YAML frontmatter (включая `author_model`), `[[wikilinks]]`, backlinks, `#теги`, `_context.md` правила блокнота, корзина `vault/.trash/`, парсер длинных чатов Gemini/ChatGPT/JSON | [backend/vault.py](backend/vault.py) |
| **Dynamic Skills и кастомные роли** | Модульные навыки (`skills/*.md`, локально в `.gitignore`), авто-маршрутизация по контексту блокнота и запросу (папки, теги, ключевые слова, эмбеддинги), CRUD кастомных ролей через UI и MCP | [backend/skills.py](backend/skills.py) |
| **Мультипровайдерный конфиг** | Переключение `gemini` / `yandex` (Yandex AI Studio + `Folder ID`) / `cloudru` (Cloud.ru Foundation Models / GigaChat) / `ollama` / `custom` через `.env` или UI; нормализация tool-сообщений (`normalize_compat_messages`) для совместимости OpenAI-compat API | [backend/config.py](backend/config.py) |
| **HTTP API и SPA** | FastAPI + SSE `/api/chat/stream` + эндпоинты Vault, RAG, Graph, Sessions, Skills, Compaction, Provider + раздача собранного React/Vite фронтенда | [backend/main.py](backend/main.py) |
| **Оригинальный UI** | React + TypeScript + Tailwind v4: `ActivityRail`, `Sidebar` с `#тег`-поиском, `WorkspaceCenter`, **2D/3D Canvas Force Graph** (`GraphView.tsx`, `graphEngine.ts`, `graphEngine3D.ts`, `graphClustering.ts`), `ChatPanel` с аккордеоном MCP-вызовов и сохранением ответа в заметку, `SettingsModal` (Внешний вид / Агенты / Модели) | [frontend/src/](frontend/src/) |

---

## Быстрый запуск (100% локально)

### 1. Требования
- Python `3.12` или `3.13` (и [`uv`](https://docs.astral.sh/uv/) или `pip`)
- Node.js `>= 20` и `npm` (для пересборки фронтенда; готовый бандл собирается в `frontend/dist`)

### 2. Настройка окружения
Скопируйте `.env.example` в `.env` и заполните ключи для нужного провайдера:

```bash
cp .env.example .env
```

**Вариант A — Google Gemini API:**
```env
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_gemini_key
GEMINI_MODEL=gemini-2.5-flash
```

**Вариант B — Yandex AI Studio (для защиты):**
```env
LLM_PROVIDER=yandex
YANDEX_API_KEY=your_yandex_api_key
YANDEX_FOLDER_ID=your_folder_id
YANDEX_MODEL=yandexgpt-5.1
```

**Вариант C — Cloud.ru Foundation Models (GigaChat 4 и др.):**
```env
LLM_PROVIDER=cloudru
CLOUDRU_API_KEY=your_cloudru_api_key
CLOUDRU_BASE_URL=https://foundation-models.api.cloud.ru/v1
CLOUDRU_MODEL=GigaChat/GigaChat-4-708B-A41
```

**Вариант D — Локальная Ollama:**
```env
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434/v1
OLLAMA_MODEL=qwen2.5:14b
```

*(Также провайдер, модель и временный ключ сессии можно переключать прямо в настройках UI без перезапуска сервера.)*

### 3. Установка и запуск одной командой

```bash
./run.sh
```
Приложение откроется на **`http://127.0.0.1:8000`** (FastAPI + встроенный MCP-сервер + собранный React UI).

По умолчанию включён авто-перезапуск при изменении кода (`AUTO_RELOAD=true` в `.env`): сервер отслеживает `backend/*.py` и пересобирает `frontend/dist` при правках в `frontend/src/*`, но **игнорирует** изменения заметок в `vault/` и базы `data/` (а файлы `skills/*.md` подхватываются с диска автоматически на каждом запросе).
Управление режимом:
- `./run.sh --no-reload` (или `AUTO_RELOAD=false` в `.env`) — запуск без авто-перезапуска
- `./run.sh --reload` — принудительно включить авто-перезапуск
- `./run.sh --dev` — режим разработки с Vite HMR (`:5173`) и бэкендом (`:8000`)

### 4. Автономный запуск MCP-сервера (опционально)
Сервер `vault-mcp` можно запускать и отдельно по `stdio` для подключения к внешним MCP-клиентам:
```bash
.venv/bin/python -m backend.mcp_server
```

### 5. Запуск тестов
В проекте 51 модульный и интеграционный тест:
```bash
.venv/bin/pytest -v
```

---

## AI Use Statement

При выполнении лабораторной работы генеративный ИИ и агентная разработка использовались как структурированный инженерный процесс. Подробная спецификация, эволюция и применённые паттерны промптов зафиксированы в Idea File — [IDEA.md](IDEA.md):

1. **Idea File и анти-блоат ограничения до написания кода ([IDEA.md](IDEA.md)):**
   Перед генерацией кода были сформулированы проблема, архитектура, сознательно исключённые усложнения (отказ от SaaS-авторизации, Postgres/Qdrant и тяжёлых WYSIWYG-редакторов в пользу локальных `.md` файлов и одного `SQLite`) и чек-лист критериев приёмки.
2. **Верификация SDK и API до интеграции:**
   На этапе подготовки проверялись реальные сигнатуры установленных версий пакетов (`openai-agents`, `mcp 2.x`, `fastembed`) и особенности OpenAI-совместимых эндпоинтов Gemini, Yandex AI Studio, Cloud.ru и Ollama. Это позволило заранее учесть переименование `FastMCP` → `MCPServer` в `mcp 2.x`, ограничения Python 3.14 для `onnxruntime` (использован Python 3.13), передачу `project=YANDEX_FOLDER_ID` и нормализацию `tool`-сообщений для совместимости провайдеров.
3. **Итеративная разработка с субагентами и живой браузерной проверкой:**
   После фиксации HTTP/SSE-контракта в [backend/main.py](backend/main.py) задачи распределялись между специализированными ролями: субагент-разработчик собрал React/TypeScript UI в `frontend/`, субагент-верификатор с браузерным инструментом проверял живое приложение (навигацию по `[[wikilinks]]`, динамическое переключение навыков, 2D/3D Canvas-граф и адаптивность), после чего проводились модульный рефакторинг (выделение `rag.py`, `sessions.py`, `embeddings.py`, `chunker.py`, `hooks/` и `utils/`) и код-ревью.
4. **Непрерывная регрессионная проверка качества:**
   Покрыты тестами все критичные слои (`tests/test_vault.py`, `tests/test_rag.py`, `tests/test_skills.py`, `tests/test_mcp.py`, `tests/test_api.py`, `tests/test_agent_runner.py`, `tests/test_embedder_fallback.py` — 51 тест), включая реальный запуск `MCPServerStdio`, двухшаговую блокировку удаления в том же ходе, rolling-компакцию и очистку tool-выводов. По результатам визуальной проверки в браузере доработаны раскладка 2D/3D-графа, тулбары на узких экранах и жизненный цикл сессий чата.

---

## Выводы

- **Специализация из контекста блокнота работает естественнее ручных пресетов:** связка `_context.md` + модульных `skills/*.md` и UI/MCP-редактора ролей позволяет использовать один компактный ReAct-движок вместо громоздкой иерархии захардкоженных агентов.
- **Локальные эмбеддинги критичны для мультипровайдерности:** отделение модели эмбеддингов (`FastEmbed` + SQLite `FTS5`) от чат-модели избавляет от пересборки базы при переходе между Gemini API, Yandex AI Studio, Cloud.ru и Ollama.
- **Guardrails на уровне инструментов надёжнее запретов в промпте:** двухшаговое удаление (`confirm=False` → пауза до следующего сообщения пользователя → `confirm=True` → мягкое удаление в `.trash/`) гарантирует сохранность базы даже если LLM ошибётся или попытается «ускорить» подтверждение.
- **Длинные агентные сессии требуют двухуровневого управления контекстом:** сжатия тяжёлых старых tool-ответов на лету (`call_model_input_filter`) для текущей задачи и rolling LLM-саммаризации истории диалога, а кросс-провайдерность — нормализации `tool`-сообщений под особенности Yandex AI Studio / GigaChat.
- **Проверка контрактов и живой UI-тест экономят время:** тестирование реального `MCPServerStdio` и визуальная отладка в браузере сразу выявили тонкости (порядок `from __future__ import annotations` в FastAPI-маршрутах, таймауты офлайн-инициализации `FastEmbed`, жизненный цикл сессий при переключении блокнотов и поведение 3D-графа).

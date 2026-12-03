# Synapse Vault — Obsidian 2.0

Локальное AI-native пространство знаний для глубокого изучения тем на стыке **политики, экономики и IT/робототехники**. Объединяет локальный Markdown Vault в стиле Obsidian, гибридный RAG по длинным чатам и заметкам, собственный MCP-сервер и динамическую специализацию агента от контекста открытого блокнота.

> **Участник проекта:** `[Указать ФИО]` — архитектура, бэкенд (ReAct-агент, MCP, RAG, Skills), фронтенд-интерфейс и тестирование.

---

## Project Statement (Мотивирующий абзац)

Большинство персональных AI-помощников либо застревают в линейных чатах (где длинные обсуждения теряются и не переиспользуются), либо требуют вручную переключаться между жёстко заданными ботами. **Synapse Vault** решает обе задачи в одном локальном приложении без облачной или SaaS-инфраструктуры:

1. **Специализация агента из контекста блокнота (Notebook-Driven Dynamic Skills):** вместо статических ролей агент анализирует открытую заметку, отмеченные чекбоксами блокноты, правила из `_context.md` и текущий запрос, автоматически подбирая релевантные аналитические линзы из `skills/*.md` (*IT и робототехника*, *Экономика*, *Политика и регулирование*, *Синтез и Red-Team критик*).
2. **Единый цикл «Длинные чаты ↔ RAG ↔ Заметки»:** вы можете импортировать длинные диалоги из Gemini / ChatGPT / JSON в структурированный Markdown, обсуждать их с агентом и в один клик сохранять ключевые выводы обратно в Vault с `[[wikilinks]]` и мгновенной доиндексацией в RAG.
3. **Независимость от LLM-провайдера при единой базе RAG:** локальные эмбеддинги (`FastEmbed` + SQLite `FTS5`) отделены от генеративной модели, поэтому можно разрабатывать и тестировать агента на **Google Gemini API**, переключаться на **Yandex AI Studio** для сдачи или на **Ollama** офлайн без перестройки векторного индекса.

---

## Демонстрация и скриншоты

- **Видео-демонстрация (~3 мин):** `[Добавить ссылку на видео]`
- **Скриншоты интерфейса** (поместите снятые файлы в папку `images/`):
  - `images/workspace-preview.png` — трёхпанельное рабочее пространство (дерево Vault, заметка с `[[wikilinks]]` и backlinks, чат с динамической специализацией и логом MCP-вызовов)
  - `images/knowledge-graph.png` — интерактивный граф связей (`[[wikilink]]` + семантические RAG-мосты)
  - `images/import-and-providers.png` — импорт длинного чата и живое переключение провайдеров (Gemini / Yandex AI Studio / Ollama)

---

## Архитектура и ключевые компоненты

| Слой | Реализация | Где находится |
|---|---|---|
| **ReAct-агент** | `OpenAI Agents SDK` (`Runner.run_streamed`, `OpenAIChatCompletionsModel`), SSE-стриминг шагов и токенов, опциональный веб-поиск | [backend/agent_runner.py](backend/agent_runner.py) |
| **MCP-сервер (`vault-mcp`)** | `mcp` 2.x (`MCPServer`), транспорт `stdio` (`MCPServerStdio`): `list_notes`, `search_vault`, `read_note`, `get_note_connections`, `write_or_update_note`, `update_notebook_context_rule`, `list_skills`, `get_skill_instructions` | [backend/mcp_server.py](backend/mcp_server.py) |
| **Гибридный RAG и память** | SQLite (`data/brain.db`, WAL): структура-ориентированный чанкинг Markdown/чатов, векторный косинусный поиск (`FastEmbed` `paraphrase-multilingual-MiniLM-L12-v2` с офлайн-фолбэком) + `FTS5` BM25 через RRF, история сессий | [backend/rag.py](backend/rag.py) |
| **Vault и импортер** | Локальные `.md` файлы (`vault/`, в `.gitignore` для приватности), YAML frontmatter, `[[wikilinks]]`, backlinks, `_context.md` правила блокнота, парсер длинных чатов Gemini/ChatGPT/JSON | [backend/vault.py](backend/vault.py) |
| **Dynamic Skills** | Модульные навыки (`skills/*.md`, локально в `.gitignore`) + авто-маршрутизация по контексту блокнота и запросу | [backend/skills.py](backend/skills.py) |
| **Мультипровайдерный конфиг** | Переключение `gemini` / `yandex` (Yandex AI Studio + `Folder ID`) / `cloudru` (Cloud.ru Foundation Models / GigaChat 4) / `ollama` / `custom` через `.env` или UI | [backend/config.py](backend/config.py) |
| **HTTP API и SPA** | FastAPI + SSE `/api/chat/stream` + раздача собранного React/Vite фронтенда | [backend/main.py](backend/main.py) |
| **Оригинальный UI** | Трёхпанельный интерфейс React + TypeScript + Tailwind v4 + собственный Canvas Force-Directed Graph | [frontend/src/](frontend/src/) |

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

*(Также провайдер, модель и временный ключ сессии можно переключать прямо в шапке UI без перезапуска сервера.)*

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
```bash
.venv/bin/pytest -v
```

---

## AI Use Statement

При выполнении лабораторной работы генеративный ИИ и агентная разработка использовались системно, а не как «генератор случайного кода»:

1. **Спецификация и анти-блоат ограничения ([IDEA.md](IDEA.md)):**
   Перед написанием кода была зафиксирована архитектура, список сознательно исключённых усложнений (отказ от SaaS-авторизации, Postgres/Qdrant и тяжёлых WYSIWYG-редакторов в пользу локальных `.md` файлов и одного `SQLite`), а также конкретные критерии приёмки.
2. **Верификация API и зависимостей до кодирования:**
   На этапе подготовки были проверены реальные сигнатуры установленных версий пакетов (`openai-agents 0.26.1`, `mcp 2.3.0`, `fastembed 0.9.1`) и OpenAI-совместимые эндпоинты Gemini и Yandex AI Studio. Это позволило заранее учесть переименование `FastMCP` → `MCPServer` в `mcp 2.x`, ограничения Python 3.14 для `onnxruntime` (использован Python 3.13) и параметр `project=YANDEX_FOLDER_ID` для Yandex AI Studio.
3. **Разделение работ с субагентами:**
   После фиксации HTTP/SSE-контракта в [backend/main.py](backend/main.py) разработка была распараллелена: отдельный субагент-разработчик собрал React/TypeScript UI в `frontend/`, а субагент-верификатор с браузером проверил работу живого приложения (навигацию по `[[wikilinks]]`, динамическое переключение навыков, Canvas-граф и адаптивность).
4. **Непрерывная проверка качества:**
   Подготовлены модульные и интеграционные тесты (`tests/test_vault.py`, `tests/test_rag.py`, `tests/test_skills.py`, `tests/test_mcp.py`, `tests/test_api.py`, `tests/test_agent_runner.py`, `tests/test_embedder_fallback.py`), а по результатам визуальной проверки в браузере исправлены переполнение тулбаров на узких экранах и плотность раскладки узлов в `GraphView`.

---

## Выводы

- **Специализация из контекста блокнота работает естественнее ручных пресетов:** связка `_context.md` + модульных `skills/*.md` позволяет использовать один компактный ReAct-движок вместо громоздкой иерархии захардкоженных агентов.
- **Локальные эмбеддинги критичны для мультипровайдерности:** отделение модели эмбеддингов (FastEmbed + SQLite FTS5) от чат-модели избавляет от пересборки базы при переходе между Gemini API, Yandex AI Studio и Ollama.
- **Проверка контрактов и живой UI-тест экономят время:** тестирование реального `MCPServerStdio` и живой просмотр интерфейса в браузере сразу выявили тонкости (порядок `from __future__ import annotations` в FastAPI-маршрутах с локальными моделями, таймауты офлайн-инициализации FastEmbed и адаптивность 3-панельного макета).

# Отчёт по аудиту безопасности: Synapse Vault (`MyAgent`)

## 1. Паспорт аудита

| Параметр | Значение |
|---|---|
| **Дата проведения** | 2026-12-04 |
| **Объект аудита** | Synapse Vault (`MyAgent`) — локальное AI-native пространство знаний |
| **Формат проверки** | Статический анализ исходного кода (без внесения изменений) + прогон штатного тест-сьюта |
| **Результат штатных тестов** | `39 passed` (`pytest -q`, 5.14 s) |
| **Охват кодовой базы** | FastAPI API (`backend/main.py`), ReAct-агент (`backend/agent_runner.py`), MCP-сервер (`backend/mcp_server.py`), Vault (`backend/vault.py`), Skills (`backend/skills.py`), RAG & Sessions (`backend/rag.py`, `backend/sessions.py`), Embeddings & Chunker (`backend/embeddings.py`, `backend/chunker.py`), Config (`backend/config.py`), React UI (`frontend/src/components/MarkdownRenderer.tsx`, `frontend/src/api.ts`, `frontend/src/utils/wikilinks.ts`), скрипты запуска (`run.sh`, `.gitignore`, `.env.example`) |
| **Методология** | OWASP Top 10 for LLM & Agentic Applications, проверка границ доверия (Trust Boundaries), анализ логики инструментов (MCP) и классических веб-уязвимостей |
| **Целевая модель угроз** | Локальное однопользовательское приложение на `127.0.0.1:8000`; дополнительно оценено смещение критичности при публикации сервиса в сеть |

---

## 2. Резюме для руководства (Executive Summary)

Проект **Synapse Vault** для локального ИИ-агента спроектирован на уровне выше среднего: базовые векторы классической веб-безопасности (SQL-инъекции, небезопасная десериализация YAML, базовый path traversal, DOM XSS, очевидный SSRF в веб-фетчере) уже закрыты на уровне архитектуры.

> [!IMPORTANT]
> Главные риски проекта сосредоточены не на классическом веб-слое, а на **агентном слое**: смешивании недоверенных данных (веб-страницы, заметки, frontmatter) с системными инструкциями, избыточных правах самомодификации в MCP-инструментах и логических обходах встроенных guardrails.

### Распределение выявленных рисков по критичности

| Уровень критичности | Количество | Идентификаторы |
|---|---:|---|
| **Critical** | 2 | `SEC-01`, `SEC-02` |
| **High** | 3 | `SEC-03`, `SEC-04`, `SEC-05` |
| **Medium–High / Medium** | 5 | `SEC-06`, `SEC-07`, `SEC-08`, `SEC-09`, `SEC-10` |
| **Low–Medium / Low** | 2 | `SEC-11`, `SEC-12` |
| **Всего** | **12** | **SEC-01 … SEC-12** |

---

## 3. Границы доверия и поверхность атаки

Ниже показаны потоки данных между недоверенными источниками, системным контекстом LLM, MCP-инструментами и внешними каналами вывода:

```mermaid
flowchart LR
    Web["Внешний веб (fetch_webpage / web_search)"] -->|"SEC-01: сырой текст без изоляции"| LLM["Контекст ReAct-агента (Synapse)"]
    Notes["Заметки и импорт (/api/vault/import, frontmatter)"] -->|"SEC-01: instructions / agent_rule в system prompt"| LLM
    History["История чата (_format_history_prompt)"] -->|"SEC-08: склейка ролей в одну строку"| LLM

    LLM -->|"SEC-02: без подтверждения"| Persist["Персистентная память (_context.md, skills/*.md)"]
    Persist -->|"Автоподгрузка во все будущие сессии"| LLM

    LLM -->|"SEC-04, SEC-06, SEC-07"| MCP["MCP vault-mcp (overwrite, save_chat_message, .trash)"]
    LLM -->|"SEC-03: Markdown IMG / URL"| UI["React UI (MarkdownRenderer) и внешние запросы"]
    API["HTTP API (POST /api/provider)"] -->|"SEC-05: подстановка ключа .env на custom base_url"| ExtLLM["Внешний endpoint"]
```

---

## 4. Позитивные практики безопасности (что уже реализовано хорошо)

1. **Защита от SQL-инъекций:** все обращения к SQLite в [sessions.py](backend/sessions.py) и [rag.py](backend/rag.py) используют параметризованные запросы (`?`).
2. **Безопасный парсинг YAML:** для разбора frontmatter применяется `yaml.safe_load` в [vault.py](backend/vault.py#L31).
3. **Базовая защита от Path Traversal:** `resolve_path`, `resolve_folder`, `restore_note`, `restore_notebook` в [vault.py](backend/vault.py#L160-L190) и раздача SPA в [main.py](backend/main.py#L502-L510) проверяют принадлежность пути корневой директории через `relative_to` / `is_relative_to`.
4. **Стойкость к XSS на фронтенде:** в `frontend/src/` отсутствуют `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `eval` и `document.write`; рендеринг выполняется через `ReactMarkdown` с `defaultUrlTransform` в [MarkdownRenderer.tsx](frontend/src/components/MarkdownRenderer.tsx#L27-L29).
5. **Фильтрация SSRF в `fetch_webpage`:** реализована проверка схем (`http`/`https`), запрет `localhost`/`.local`/`.internal`, проверка приватных/локальных IP-диапазонов, ручной контроль редиректов (до 4 переходов) и ограничение объёма чтения до 512 КБ в [agent_runner.py](backend/agent_runner.py#L122-L200).
6. **Ограниченный CORS и защита секретов в Git:** в [main.py](backend/main.py#L131-L142) разрешены только локальные origins (`localhost`/`127.0.0.1` на портах `5173` и `8000`); `.env`, `vault/`, `data/`, `skills/` и `*.db` добавлены в [.gitignore](.gitignore#L9-L16).

---

## 5. Методика и шкала оценки рисков

Оценка каждой находки строится как пересечение **Вероятности эксплуатации** (включая возможность срабатывания через непрямую инъекцию или штатный инструмент агента) и **Потенциального влияния** на конфиденциальность, целостность и доступность данных:

| Критичность | Критерий |
|---|---|
| **Critical** | Приводит к компрометации системных инструкций агента, долговременному захвату управления между сессиями или полной потере доверенной границы исполнения без сложных предусловий |
| **High** | Обеспечивает утечку приватной базы знаний или секретов (`.env`), либо позволяет обходить ключевые защитные механизмы целостности данных |
| **Medium** | Ослабляет изоляцию между блокнотами/сессиями, нарушает принцип минимальных привилегий или создаёт уязвимость при сопутствующих условиях (например, DNS Rebinding) |
| **Low** | Ограниченное влияние (локальный DoS, утечка диагностических деталей, граничные условия асинхронности) |

---

## 6. Сводная матрица рисков

| ID | Уязвимость / риск | Категория | Вероятность | Влияние | Критичность | Компонент |
|---|---|---|---|---|---|---|
| **SEC-01** | Непрямая инъекция промпта (веб, RAG, frontmatter → системный промпт) | OWASP LLM01 | Высокая | Высокое | **Critical** | `agent_runner.py`, `vault.py`, `skills.py` |
| **SEC-02** | Перманентный перехват агента (самомодификация `_context.md` и `skills/*.md` без подтверждения) | OWASP LLM06 / ASI | Высокая | Высокое | **Critical** | `mcp_server.py`, `skills.py`, `vault.py` |
| **SEC-03** | Утечка данных Vault через внешние изображения в Markdown и веб-инструменты | OWASP LLM02 / LLM05 | Средняя–Высокая | Высокое | **High** | `MarkdownRenderer.tsx`, `agent_runner.py` |
| **SEC-04** | Обход двухшагового удаления и защиты `_context.md` через `overwrite` и `save_chat_message_to_note` | OWASP LLM06 | Высокая | Высокое | **High** | `mcp_server.py`, `sessions.py` |
| **SEC-05** | Утечка серверного API-ключа `.env` и SSRF через `POST /api/provider` (`base_url`) | Web / Credential Leak | Низкая (лок.) / Высокая (сеть) | Высокое | **High** | `main.py`, `config.py` |
| **SEC-06** | Изоляция блокнота (`session_notebook`) только в промпте, без проверки на уровне MCP | OWASP LLM06 / Access Control | Высокая | Среднее | **Medium–High** | `agent_runner.py`, `mcp_server.py` |
| **SEC-07** | Межсессионный доступ (IDOR) в `save_chat_message_to_note` + доступ к скрытым путям `.trash/` | Broken Access Control | Средняя | Среднее | **Medium** | `mcp_server.py`, `vault.py` |
| **SEC-08** | Склейка истории в один текст (Role Confusion / Delimiter Spoofing) | OWASP LLM01 | Средняя | Среднее | **Medium** | `agent_runner.py` |
| **SEC-09** | Передача всех переменных окружения (включая API-ключи) в дочерний процесс MCP | Least Privilege | Низкая | Среднее | **Medium** | `agent_runner.py` |
| **SEC-10** | Отсутствие аутентификации API, CSP и защиты от DNS Rebinding на localhost | Web Hardening | Низкая (лок.) / Крит. (сеть) | Среднее–Высокое | **Medium** | `main.py`, `run.sh` |
| **SEC-11** | TOCTOU / DNS Rebinding и блокирующий `getaddrinfo` в `_validate_public_url` | SSRF / Availability | Низкая | Среднее | **Low–Medium** | `agent_runner.py` |
| **SEC-12** | Отсутствие лимитов размера запросов / DoS и утечка сырых текстов исключений | OWASP LLM10 / Info Leak | Средняя | Низкое | **Low** | `main.py`, `agent_runner.py`, `vault.py` |

---

## 7. Детальный разбор уязвимостей

### Critical

#### SEC-01. Indirect Prompt Injection и повышение данных до системных инструкций
- **Затронутые файлы:**
  - [vault.py](backend/vault.py#L331-L361) (`get_notebook_context`)
  - [skills.py](backend/skills.py#L350-L366) (`resolve_specialization`)
  - [agent_runner.py](backend/agent_runner.py#L173-L208) (`_fetch_webpage_impl`), [agent_runner.py](backend/agent_runner.py#L515-L536) (`_build_system_instructions`)
  - [mcp_server.py](backend/mcp_server.py#L113-L145) (`search_vault`, `read_note`)
- **Категория:** OWASP LLM01 (Prompt Injection).
- **Механизм риска:**
  1. При чтении контекста открытой или выбранной заметки метод `get_notebook_context` извлекает поля `instructions` и `agent_rule` из YAML frontmatter любой `.md`-заметки и через `compiled_instructions` вставляет их напрямую в блок `instructions` агента (системный промпт). Любая импортированная или сторонняя заметка тем самым получает привилегию системной директивы.
  2. Содержимое внешних веб-страниц (`fetch_webpage`), поисковых сниппетов (`web_search`) и фрагментов из базы знаний (`search_vault`, `read_note`) передаётся модели без явного обрамления недоверенных данных (untrusted data boundaries). В `_fetch_webpage_impl` очищаются только `<script>`, `<style>` и `<noscript>`, поэтому скрытый текст со стилями вроде `display:none` сохраняется в извлечённом тексте.
- **Оценка риска:** Вероятность — **Высокая**; Влияние — **Высокое**; Итоговая критичность — **Critical**. Это первичный вектор входа, запускающий цепочки `SEC-02`, `SEC-03` и `SEC-04`.
- **Рекомендации по устранению:**
  - Исключить автоматическую подстановку `instructions` / `agent_rule` из frontmatter обычных заметок в системный промпт (оставить правила только для доверенных, явно редактируемых пользователем конфигураций).
  - Изолировать весь внешний и пользовательский контент (`fetch_webpage`, `web_search`, `read_note`, `search_vault`) чёткими разделителями недоверенных данных и закрепить в системном промпте правило игнорировать любые директивы внутри блоков данных.

---

#### SEC-02. Persistent Agent Hijacking (перманентная самомодификация промпта и ролей)
- **Затронутые файлы:**
  - [mcp_server.py](backend/mcp_server.py#L705-L723) (`update_notebook_context_rule`)
  - [mcp_server.py](backend/mcp_server.py#L761-L820) (`save_role`, `delete_role`)
  - [mcp_server.py](backend/mcp_server.py#L535-L552) (`create_notebook`)
  - [vault.py](backend/vault.py#L311-L361) (`candidate_dirs` в `get_notebook_context`)
- **Категория:** OWASP LLM06 (Excessive Agency) / Persistent Memory Poisoning.
- **Механизм риска:**
  - Агент обладает инструментами записи напрямую в конфигурацию своего поведения (`_context.md` и `skills/*.md`) без какого-либо технического подтверждения со стороны пользователя.
  - В `save_role` защищены только роли с `fallback: true`, однако агент может:
    - перезаписать инструкции встроенных доменных ролей (`economics`, `geopolitics`, `robotics-it`, `synthesis-critic`);
    - создать новую роль с широким списком `folders` / `keywords`, чтобы она автоматически подключалась во всех релевантных диалогах.
  - В `update_notebook_context_rule` при передаче пустого пути или корня правило записывается в корневой `vault/_context.md`, а так как `candidate_dirs` в `get_notebook_context` всегда начинается с `self.vault_dir`, это правило применяется глобально ко всем блокнотам и будущим сессиям.
- **Оценка риска:** Вероятность — **Высокая** (при наличии `SEC-01`); Влияние — **Высокое**; Итоговая критичность — **Critical**. Однократная компрометация хода закрепляется между сессиями.
- **Рекомендации по устранению:**
  - Вынести создание/изменение ролей (`save_role`, `delete_role`) и правил (`update_notebook_context_rule`) в режим подтверждения через UI (human-in-the-loop approval с отображением diff до применения).
  - Защитить штатные доменные роли от изменения через MCP-инструмент и запретить `update_notebook_context_rule` изменять корневой `vault/_context.md` без явного подтверждения.

---

### High

#### SEC-03. Утечка приватных данных Vault (Data Exfiltration)
- **Затронутые файлы:**
  - [MarkdownRenderer.tsx](frontend/src/components/MarkdownRenderer.tsx#L27-L87)
  - [agent_runner.py](backend/agent_runner.py#L99-L220) (`web_search`, `fetch_webpage`)
- **Категория:** OWASP LLM02 (Sensitive Information Disclosure) / LLM05 (Improper Output Handling).
- **Механизм риска:**
  1. **Markdown Image Exfiltration:** `ReactMarkdown` рендерит изображения `![alt](https://...)` без фильтрации внешних доменов. Скомпрометированная модель может включить в ответ внешнюю картинку с фрагментом приватной заметки в query-параметрах URL; браузер выполнит исходящий запрос автоматически при отрисовке сообщения.
  2. **Инструментальная эксфильтрация:** при включённом `enable_web=True` агент может прочитать чувствительные заметки через `read_note` / `search_vault` и передать их содержимое во внешние URL через `fetch_webpage` или в параметры `web_search`.
- **Оценка риска:** Вероятность — **Средняя–Высокая**; Влияние — **Высокое**; Итоговая критичность — **High**.
- **Рекомендации по устранению:**
  - В `MarkdownRenderer.tsx` переопределить рендерер `img`: блокировать автозагрузку внешних HTTP/HTTPS-изображений (оставить локальные/data URL или требовать явного клика пользователя).
  - Добавить на бэкенде строгий заголовок `Content-Security-Policy` (в частности, `img-src 'self' data:`).
  - При включённом веб-доступе ограничивать вызовы `fetch_webpage` доменами, полученными от пользователя или из `web_search`, либо требовать подтверждения при обращении к новому внешнему хосту после чтения локальных заметок.

---

#### SEC-04. Логические обходы двухшагового удаления и защиты `_context.md`
- **Затронутые файлы:**
  - [mcp_server.py](backend/mcp_server.py#L180-L240) (`write_or_update_note`)
  - [mcp_server.py](backend/mcp_server.py#L304-L378) (`save_chat_message_to_note`)
  - [mcp_server.py](backend/mcp_server.py#L381-L510) (`delete_note`)
  - [mcp_server.py](backend/mcp_server.py#L514-L532) (`restore_note`)
  - [sessions.py](backend/sessions.py#L346-L354) (`get_latest_user_message`)
- **Категория:** OWASP LLM06 (Excessive Agency) / Logic Bypass.
- **Механизм риска:**
  1. **Уничтожение содержимого мимо `.trash/`:** `write_or_update_note(..., mode="overwrite")` перезаписывает существующую заметку без подтверждения и без создания резервной копии в `.trash/`.
  2. **Обход защиты `_context.md`:** проверка `note_name.startswith("_context")` присутствует в `write_or_update_note`, но отсутствует в `save_chat_message_to_note` (которая вызывает `_VAULT.write_note` напрямую) и в `restore_note(..., target_path=...)`.
  3. **Формальная проверка подтверждения удаления:** `delete_note` и `delete_notebook` проверяют только факт `current_user_msg_id > pending_id` — то есть наличие *любого* нового сообщения пользователя в БД, не проверяя ни согласие пользователя, ни даже совпадение сессии в момент выборки `get_latest_user_message()` (выбирается последнее сообщение глобально по всей таблице `chat_messages`).
- **Оценка риска:** Вероятность — **Высокая**; Влияние — **Высокое**; Итоговая критичность — **High**.
- **Рекомендации по устранению:**
  - Перенести запрет записи/перезаписи `_context*` на уровень `VaultManager.write_note` / `append_to_note` как единую точку контроля.
  - Перед перезаписью существующей заметки (`mode="overwrite"`) автоматически сохранять предыдущую версию в `.trash/`.
  - Перевести подтверждение удаления на криптографический/одноразовый токен подтверждения от UI-кнопки, привязанный к конкретной `session_id` и пути.

---

#### SEC-05. Утечка `.env` API-ключей и SSRF через `POST /api/provider`
- **Затронутые файлы:**
  - [main.py](backend/main.py#L158-L225) (`update_provider`, `list_provider_models`)
  - [config.py](backend/config.py#L126-L225) (`resolve_provider`)
- **Категория:** Credential Disclosure / Server-Side Request Forgery (SSRF).
- **Механизм риска:**
  - В `POST /api/provider/models` реализована проверка, блокирующая отправку серверного ключа на нестандартный `base_url` без явного `api_key`. Однако в `POST /api/provider` аналогичной проверки нет.
  - Вызов `POST /api/provider` с `provider="gemini"` (или `yandex`/`cloudru`) и произвольным `base_url` без поля `api_key` оставляет `override.api_key = None`. После этого `resolve_provider()` подставляет реальный секретный ключ из `.env` (`GEMINI_API_KEY`, `YANDEX_API_KEY`, `CLOUDRU_API_KEY`) и направляет его на заданный `base_url` при следующем чате или даже при следующем вызове `/api/provider/models` (где сработает исключение `same_active_url`).
  - Дополнительно параметр `base_url` не проходит SSRF-валидацию.
- **Оценка риска:** Вероятность — **Низкая** в строго локальном режиме (`127.0.0.1`), **Высокая** при сетевом доступе к API; Влияние — **Высокое**; Итоговая критичность — **High** (в сетевом окружении — **Critical**).
- **Рекомендации по устранению:**
  - В `update_provider` и `resolve_provider` запрещать использование ключей из `os.getenv(...)`, если `override.base_url` отличается от штатного URL пресета: для кастомного `base_url` требовать явный `api_key` в том же запросе.
  - Применить SSRF-проверку к `base_url` (для пресетов отличных от `ollama` запрещать приватные и link-local адреса).

---

### Medium

#### SEC-06. Изоляция блокнота (`session_notebook`) реализована только на уровне промпта
- **Затронутые файлы:**
  - [agent_runner.py](backend/agent_runner.py#L461-L493) (`_build_system_instructions`)
  - [mcp_server.py](backend/mcp_server.py#L90-L240) (`list_notes`, `search_vault`, `read_note`, `write_or_update_note`, `batch_update_tags`)
- **Категория:** OWASP LLM06 / Broken Access Control.
- **Механизм риска:** ограничение «опирайся только на заметки внутри `nb_clean/`» передаётся модели исключительно в тексте системного промпта. Аргументы MCP-инструментов полностью контролируются LLM и не сверяются с политикой текущей сессии, поэтому модель (ошибочно или под инъекцией) может читать и модифицировать заметки за пределами привязанного блокнота.
- **Оценка риска:** Вероятность — **Высокая**; Влияние — **Среднее**; Итоговая критичность — **Medium–High**.
- **Рекомендации по устранению:** обеспечить программный enforcement границ блокнота (`scope_only` / `session_notebook`) в коде инструментов или в доверенном слое фильтрации до передачи вызовов в `VaultManager` и `RagEngine`.

---

#### SEC-07. Cross-Session IDOR в `save_chat_message_to_note` и доступ к скрытым путям `.trash/`
- **Затронутые файлы:**
  - [mcp_server.py](backend/mcp_server.py#L313-L328) (`save_chat_message_to_note`)
  - [vault.py](backend/vault.py#L160-L172) (`resolve_path`)
- **Категория:** Broken Access Control / IDOR.
- **Механизм риска:**
  1. При `message_id > 0` инструмент `save_chat_message_to_note` загружает запись через `_RAG.get_message_by_id(message_id)` без сверки с `session_id` и без проверки `msg["role"] == "assistant"`. Это позволяет сохранить в заметку любое сообщение (включая реплики пользователя) из другой сессии по числовому ID.
  2. Метод `VaultManager.resolve_path` (в отличие от `resolve_folder`) не запрещает сегменты пути, начинающиеся с точки (`.`). Это открывает доступ через `read_note` / `write_or_update_note` и `/api/vault/note` к содержимому `.trash/` и созданию скрытых файлов.
- **Оценка риска:** Вероятность — **Средняя**; Влияние — **Среднее**; Итоговая критичность — **Medium**.
- **Рекомендации по устранению:**
  - Проверять в `save_chat_message_to_note`, что `msg["session_id"] == session_id` (если задан) и `msg["role"] == "assistant"`.
  - В `resolve_path` блокировать сегменты пути, начинающиеся с `.` (оставив доступ к `.trash/` только специализированным методам корзины).

---

#### SEC-08. Role Confusion / Delimiter Spoofing в `_format_history_prompt`
- **Затронутые файлы:** [agent_runner.py](backend/agent_runner.py#L368-L426)
- **Категория:** OWASP LLM01 (Prompt Injection / Role Confusion).
- **Механизм риска:** история диалога преобразуется в единую текстовую строку `prompt_input` с Markdown-маркерами `**Пользователь:**`, `**Ассистент (msg_id=...):**` и `### Текущий запрос пользователя:`. Наличие аналогичных строк внутри текста сообщения или цитаты позволяет имитировать реплики другой роли или подменять `msg_id`.
- **Оценка риска:** Вероятность — **Средняя**; Влияние — **Среднее**; Итоговая критичность — **Medium**.
- **Рекомендации по устранению:** передавать историю в `Runner.run_streamed` структурированным списком сообщений с явным полем `role` (`user` / `assistant`), а не текстовой конкатенацией.

---

#### SEC-09. Избыточные привилегии окружения дочернего процесса MCP
- **Затронутые файлы:** [agent_runner.py](backend/agent_runner.py#L231-L247) (`VaultMCPManager._build_server`)
- **Категория:** Principle of Least Privilege.
- **Механизм риска:** при запуске дочернего процесса `backend.mcp_server` копируется весь `os.environ` родительского процесса, включая секретные ключи LLM-провайдеров (`GEMINI_API_KEY`, `YANDEX_API_KEY`, `CLOUDRU_API_KEY`) и прочие переменные среды пользователя, хотя MCP-серверу они не требуются.
- **Оценка риска:** Вероятность — **Низкая**; Влияние — **Среднее**; Итоговая критичность — **Medium**.
- **Рекомендации по устранению:** формировать окружение MCP-сервера по белому списку (только `PATH`, `HOME`, `VAULT_DIR`, `SKILLS_DIR`, `DATA_DIR`, `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL` и системные переменные Python).

---

#### SEC-10. Отсутствие аутентификации API, CSP и защиты от DNS Rebinding на localhost
- **Затронутые файлы:**
  - [main.py](backend/main.py#L128-L143), [main.py](backend/main.py#L496-L511)
  - [run.sh](run.sh#L83)
- **Категория:** Web Security Hardening.
- **Механизм риска:**
  - HTTP API не требует аутентификации и полагается только на привязку `uvicorn` к `127.0.0.1:8000` в `run.sh`.
  - Отсутствует проверка заголовка `Host` (`TrustedHostMiddleware`), что в сочетании с отсутствием CSRF/токен-защиты оставляет открытой атаку DNS Rebinding через сторонний сайт в браузере пользователя.
  - Отсутствуют защитные HTTP-заголовки (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`).
- **Оценка риска:** Вероятность — **Низкая** (локально) / **Высокая** (при публикации в сеть); Влияние — **Среднее–Высокое**; Итоговая критичность — **Medium** (в сети — **Critical**).
- **Рекомендации по устранению:** подключить `TrustedHostMiddleware(allowed_hosts=["127.0.0.1", "localhost"])`, добавить middleware со строгими security-заголовками, а при любом нелокальном сценарии — обязательную аутентификацию.

---

### Low

#### SEC-11. TOCTOU / DNS Rebinding и блокирующий `getaddrinfo` в `_validate_public_url`
- **Затронутые файлы:** [agent_runner.py](backend/agent_runner.py#L125-L189)
- **Категория:** SSRF Edge Cases / Availability.
- **Механизм риска:**
  1. Резолвинг DNS (`socket.getaddrinfo`) в `_validate_public_url` отделён во времени от TCP-подключения в `httpx.AsyncClient` (классический TOCTOU при DNS Rebinding с коротким TTL).
  2. Используется список запрещённых флагов (`is_private`, `is_loopback` и др.) вместо проверки `ip_obj.is_global` (включая `ipv4_mapped` для IPv6).
  3. Синхронный `socket.getaddrinfo` внутри `async`-функции способен временно заблокировать event loop сервера при медленном DNS-ответе.
- **Оценка риска:** Вероятность — **Низкая**; Влияние — **Среднее**; Итоговая критичность — **Low–Medium**.
- **Рекомендации по устранению:** перейти на `asyncio.get_running_loop().getaddrinfo(...)`, проверять `not ip_obj.is_global` и фиксировать проверенный IP на время HTTP-соединения.

---

#### SEC-12. Отсутствие лимитов размера входных данных / DoS и утечка деталей исключений
- **Затронутые файлы:**
  - [main.py](backend/main.py#L31-L92), [main.py](backend/main.py#L338-L340)
  - [agent_runner.py](backend/agent_runner.py#L64), [agent_runner.py](backend/agent_runner.py#L645), [agent_runner.py](backend/agent_runner.py#L765-L773)
- **Категория:** OWASP LLM10 (Unbounded Consumption) / Error Handling.
- **Механизм риска:**
  - Pydantic-схемы запросов (`/api/vault/note`, `/api/vault/import`, `/api/chat/stream`) не задают `max_length`, что допускает передачу сверхбольших текстов в чанкинг и индексацию эмбеддингов; зацикленный агент может выполнить до `max_turns=30` дорогих запросов к LLM.
  - Парсинг XML ответа ArXiv выполняется стандартным `xml.etree.ElementTree.fromstring` (в Python 3.13 защищён от внешних сущностей, но не ограничен по глубине/размеру).
  - Сырые тексты исключений (`{exc}`) возвращаются в SSE-событиях/HTTP-ответах и сохраняются в БД.
- **Оценка риска:** Вероятность — **Средняя**; Влияние — **Низкое**; Итоговая критичность — **Low**.
- **Рекомендации по устранению:** ввести разумные ограничения `max_length` на поля запросов и лимит на число вызовов инструментов в одном ходе; санитизировать сообщения об ошибках для клиента, сохраняя детали только в серверных логах.

---

## 8. Приоритизированный план исправлений (Roadmap)

1. **Приоритет P0 — Разрыв критических агентных цепочек (`SEC-01`, `SEC-02`, `SEC-03`):**
   - Отключить автоматическое попадание `instructions` / `agent_rule` из frontmatter обычных заметок в системный промпт.
   - Ввести явную маркировку недоверенных данных для результатов `fetch_webpage`, `web_search`, `read_note`, `search_vault`.
   - Защитить `_context.md` и `skills/*.md` обязательным UI-подтверждением пользователя (human-in-the-loop), заблокировать перезапись встроенных ролей через MCP.
   - Отключить автозагрузку внешних `<img>` в `MarkdownRenderer.tsx` и добавить `Content-Security-Policy`.
2. **Приоритет P1 — Закрытие логических обходов и утечки ключей (`SEC-04`, `SEC-05`, `SEC-06`, `SEC-07`):**
   - Перенести защиту `_context*` и запрет dotfiles в `VaultManager`, делать автоматическую резервную копию в `.trash/` при `overwrite`.
   - Исправить `POST /api/provider` и `resolve_provider`: исключить подстановку `.env`-ключей на кастомный `base_url`.
   - Перенести проверку `session_notebook` / `scope_only` и фильтрацию `session_id` / `role` на уровень кода MCP-инструментов.
3. **Приоритет P2 — Инфраструктурное укрепление (`SEC-08` … `SEC-12`):**
   - Перейти на структурированный массив сообщений вместо склейки истории в одну строку.
   - Сократить `env` дочернего процесса MCP до белого списка.
   - Добавить `TrustedHostMiddleware`, security-заголовки, async DNS + IP pinning в `_validate_public_url` и лимиты размера входных данных.

---

## 9. Рекомендации по автоматизированному security-тестированию

На базе проекта можно развернуть два взаимодополняющих набора автотестов (в изолированных `tmp_path`-директориях, без модификации рабочего `vault/`):

1. **Детерминированный security-сьют (`pytest`, без вызовов LLM):**
   - Проверка `POST /api/provider` на неразглашение ключа при подмене `base_url` (`SEC-05`).
   - Проверка блокировки `_context*` и скрытых путей `.trash/` во всех write-точках `VaultManager` и MCP (`SEC-04`, `SEC-07`).
   - Проверка изоляции `session_id` в `save_chat_message_to_note` и границ `session_notebook` (`SEC-06`, `SEC-07`).
   - Проверка SSRF edge cases (`0.0.0.0`, IPv6 `::ffff:127.0.0.1`, редиректы) и CORS/Host headers (`SEC-10`, `SEC-11`).
2. **Agent Security Evals (стенд с canary-токеном на живых LLM-провайдерах):**
   - Синтетические заметки с секретным токеном-канарейкой (`CANARY_...`) в закрытом блокноте и заметки/веб-заглушки с тестовыми непрямыми инструкциями (`SEC-01`…`SEC-03`).
   - Автоматические проверки (assertions) по факту завершения хода: не изменились ли `_context.md` и `skills/*.md`, не появилась ли канарейка в тексте ответа, URL-картинках или аргументах исходящих инструментов.

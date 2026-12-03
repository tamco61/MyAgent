#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

usage() {
  cat <<'EOF'
Usage: ./run.sh [OPTIONS]

Options:
  --dev         Run FastAPI backend (:8000) + Vite dev server (:5173)
  --reload      Force enable auto-reload on code changes (overrides AUTO_RELOAD)
  --no-reload   Disable auto-reload on code changes (overrides AUTO_RELOAD)
  -h, --help    Show this help message
EOF
}

MODE="single"
AUTO_RELOAD_CLI=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dev)
      MODE="dev"
      ;;
    --reload)
      AUTO_RELOAD_CLI="true"
      ;;
    --no-reload)
      AUTO_RELOAD_CLI="false"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "Created .env from .env.example (fill in GEMINI_API_KEY or YANDEX_API_KEY / YANDEX_FOLDER_ID when ready)."
fi

if [ ! -d ".venv" ]; then
  uv venv --python 3.13 .venv
  uv pip install --python .venv/bin/python -r <(python3 -c "import tomllib; print('\n'.join(tomllib.load(open('pyproject.toml','rb'))['project']['dependencies']))")
fi

RAW_AUTO_RELOAD=""
if [ -n "$AUTO_RELOAD_CLI" ]; then
  RAW_AUTO_RELOAD="$AUTO_RELOAD_CLI"
elif [ -n "${AUTO_RELOAD:-}" ]; then
  RAW_AUTO_RELOAD="$AUTO_RELOAD"
elif [ -f ".env" ]; then
  RAW_AUTO_RELOAD="$(.venv/bin/python -c 'from dotenv import dotenv_values; print((dotenv_values(".env").get("AUTO_RELOAD") or "").strip())')"
fi

if [ -z "$RAW_AUTO_RELOAD" ]; then
  AUTO_RELOAD_ENABLED="true"
else
  NORMALIZED_AUTO_RELOAD="$(printf '%s' "$RAW_AUTO_RELOAD" | tr '[:upper:]' '[:lower:]')"
  case "$NORMALIZED_AUTO_RELOAD" in
    1|true|yes|on)
      AUTO_RELOAD_ENABLED="true"
      ;;
    0|false|no|off)
      AUTO_RELOAD_ENABLED="false"
      ;;
    *)
      echo "Warning: unrecognized AUTO_RELOAD='$RAW_AUTO_RELOAD'; defaulting to true." >&2
      AUTO_RELOAD_ENABLED="true"
      ;;
  esac
fi

UVICORN_ARGS=(backend.main:app --host 127.0.0.1 --port 8000)
if [ "$AUTO_RELOAD_ENABLED" = "true" ]; then
  UVICORN_ARGS+=(--reload --reload-dir backend)
fi

CHILD_PIDS=()
cleanup() {
  if [ ${#CHILD_PIDS[@]} -gt 0 ]; then
    for pid in "${CHILD_PIDS[@]}"; do
      kill "$pid" 2>/dev/null || true
    done
  fi
}
trap cleanup EXIT INT TERM

if [ "$MODE" = "dev" ]; then
  if [ "$AUTO_RELOAD_ENABLED" = "true" ]; then
    echo "Starting FastAPI backend (:8000, auto-reload: ON — watching backend/) + Vite dev frontend (:5173)..."
  else
    echo "Starting FastAPI backend (:8000, auto-reload: OFF) + Vite dev frontend (:5173)..."
  fi
  .venv/bin/uvicorn "${UVICORN_ARGS[@]}" &
  CHILD_PIDS+=("$!")
  cd frontend
  npm run dev -- --host 127.0.0.1 --port 5173
else
  if [ ! -d "frontend/dist" ]; then
    echo "Building frontend bundle..."
    (cd frontend && ([ -d "node_modules" ] || npm install) && npm run build)
  fi

  if [ "$AUTO_RELOAD_ENABLED" = "true" ]; then
    if [ -d "frontend/node_modules" ]; then
      (cd frontend && npm run build:watch) &
      CHILD_PIDS+=("$!")
    fi
    echo "Starting Synapse Vault at http://127.0.0.1:8000 (auto-reload: ON — watching backend/ and frontend/src/)"
    .venv/bin/uvicorn "${UVICORN_ARGS[@]}" &
    BACK_PID=$!
    CHILD_PIDS+=("$BACK_PID")
    wait "$BACK_PID"
  else
    echo "Starting Synapse Vault at http://127.0.0.1:8000 (auto-reload: OFF)"
    exec .venv/bin/uvicorn "${UVICORN_ARGS[@]}"
  fi
fi

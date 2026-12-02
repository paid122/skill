#!/usr/bin/env bash
# One-command launcher: install deps, build the UI, serve everything on http://127.0.0.1:8000
set -euo pipefail
cd "$(dirname "$0")"
python3 -m pip install -q -r backend/requirements.txt
(cd frontend && npm install --no-audit --no-fund && npm run build)
cd backend
exec python3 -m uvicorn quantlab.api.main:app --host 127.0.0.1 --port "${PORT:-8000}"

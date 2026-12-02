"""Minimal in-process background job manager for long computations (optimisation, walk-forward, large MC)."""
from __future__ import annotations

import threading
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

_pool = ThreadPoolExecutor(max_workers=2)
_jobs: dict[str, dict] = {}
_lock = threading.Lock()


def submit(kind: str, fn, *args, **kwargs) -> str:
    jid = f"job_{uuid.uuid4().hex[:10]}"
    with _lock:
        _jobs[jid] = {"id": jid, "kind": kind, "status": "queued", "progress": 0.0, "result_id": None, "error": None,
                      "created_at": datetime.now(timezone.utc).isoformat()}

    def progress(p: float):
        _jobs[jid]["progress"] = float(min(max(p, 0.0), 1.0))

    def run():
        _jobs[jid]["status"] = "running"
        try:
            rid = fn(*args, progress=progress, **kwargs)
            _jobs[jid].update(status="done", progress=1.0, result_id=rid)
        except Exception as e:  # surfaced to the UI
            _jobs[jid].update(status="error", error=f"{type(e).__name__}: {e}", trace=traceback.format_exc()[-3000:])

    _pool.submit(run)
    return jid


def get(jid: str) -> dict | None:
    return _jobs.get(jid)

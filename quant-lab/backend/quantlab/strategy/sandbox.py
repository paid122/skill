"""Controlled execution of custom Python strategy modules.

Defence in depth (user code never runs inside the API server process):
  1. Static AST screen: no dunder/private attributes, no dangerous builtins,
     no file/pickle/network I/O helpers, imports limited to math/numpy/pandas.
  2. Separate child process started with ``python -I`` and an empty environment.
  3. Linux network namespace (``unshare -n``) when available: no network at all.
  4. Privileges dropped to ``nobody`` when started as root.
  5. rlimits: CPU seconds, address space, zero file-size (cannot write files), wall-clock timeout.
  6. Results returned as a numeric .npz parsed with ``allow_pickle=False``.

For multi-user / internet-facing deployments run the API itself in a container
and set ``QUANTLAB_SANDBOX_PREFIX`` (e.g. ``docker run --rm -i --network none img``).
"""
from __future__ import annotations

import ast
import io
import json
import os
import shlex
import shutil
import struct
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

PKG_ROOT = str(Path(__file__).resolve().parents[2])
RUNNER = str(Path(__file__).with_name("sandbox_runner.py"))

DENY_NAMES = {"eval", "exec", "compile", "open", "getattr", "setattr", "delattr", "globals", "locals", "vars", "__import__",
              "input", "breakpoint", "memoryview", "help", "exit", "quit", "dir", "type", "object", "super", "classmethod",
              "staticmethod", "property", "id", "hash", "callable", "issubclass", "bytearray", "bytes"}
DENY_ATTR_PARTS = ("read_", "to_pickle", "to_csv", "to_excel", "to_parquet", "to_hdf", "to_sql", "to_json", "to_feather",
                   "to_stata", "to_html", "to_clipboard", "tofile", "fromfile", "load", "save", "system", "popen", "spawn",
                   "ctypes", "ctypeslib", "f_globals", "f_locals", "gi_frame", "cr_frame", "tb_frame", "frame", "func_globals",
                   "__", "testing", "distutils", "f2py", "memmap", "DataSource", "genfromtxt", "loadtxt", "savetxt", "eval", "query", "pipe")
ALLOWED_IMPORTS = {"math", "numpy", "pandas"}


class SandboxError(RuntimeError):
    pass


def screen_code(code: str) -> list[str]:
    errs = []
    if len(code) > 100_000:
        return ["Code too long (100 kB max)"]
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        return [f"Syntax error line {e.lineno}: {e.msg}"]
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute):
            a = node.attr
            if a.startswith("_") or any(p in a for p in DENY_ATTR_PARTS):
                errs.append(f"line {node.lineno}: attribute '{a}' is not allowed")
        elif isinstance(node, ast.Name):
            if node.id in DENY_NAMES or node.id.startswith("__"):
                errs.append(f"line {node.lineno}: name '{node.id}' is not allowed")
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            mods = [a.name for a in node.names] if isinstance(node, ast.Import) else [node.module or ""]
            for m in mods:
                if m.split(".")[0] not in ALLOWED_IMPORTS or "." in m:
                    errs.append(f"line {node.lineno}: import '{m}' is not allowed (allowed: math, numpy, pandas)")
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            errs.append(f"line {node.lineno}: global/nonlocal not allowed")
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and ("__" in node.value or "{" in node.value and "." in node.value):
            errs.append(f"line {node.lineno}: string constants containing '__' or format-attribute access are not allowed")
    if not any(isinstance(n, ast.FunctionDef) and n.name == "generate" for n in tree.body):
        errs.append("Code must define a top-level function generate(df)")
    return errs


@lru_cache(maxsize=1)
def isolation_status() -> dict:
    prefix = os.environ.get("QUANTLAB_SANDBOX_PREFIX")
    if prefix:
        return {"network_isolated": True, "method": f"custom prefix: {prefix}", "prefix": shlex.split(prefix)}
    if sys.platform.startswith("linux") and shutil.which("unshare"):
        try:
            r = subprocess.run(["unshare", "-n", "true"], capture_output=True, timeout=5)
            if r.returncode == 0:
                return {"network_isolated": True, "method": "linux network namespace (unshare -n)", "prefix": ["unshare", "-n"]}
        except Exception:
            pass
    return {"network_isolated": False, "method": "subprocess + rlimits + AST screen (no network namespace available)", "prefix": []}


def _invoke(df: pd.DataFrame, code: str, prefixes: list[int] | None = None, timeout: float = 60.0) -> dict[str, np.ndarray]:
    errs = screen_code(code)
    if errs:
        raise SandboxError("Code rejected by sandbox screen:\n" + "\n".join(errs[:20]))
    header = json.dumps({"code": code, "pkg_root": PKG_ROOT, "cpu_seconds": int(timeout), "memory_mb": 2048,
                         "prefixes": prefixes}).encode()
    buf = io.BytesIO()
    np.savez(buf, time=df.index.as_unit("ns").asi8, **{k: df[k].to_numpy(float) for k in ["open", "high", "low", "close", "volume", "buy_volume"] if k in df})
    payload = struct.pack("<I", len(header)) + header + buf.getvalue()
    cmd = isolation_status()["prefix"] + [sys.executable, "-I", RUNNER]
    env = {"PATH": "/usr/bin:/bin", "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}
    try:
        r = subprocess.run(cmd, input=payload, capture_output=True, timeout=timeout + 15, env=env, cwd="/tmp")
    except subprocess.TimeoutExpired as e:
        raise SandboxError(f"Strategy code exceeded the {timeout:.0f}s time limit") from e
    if r.returncode != 0:
        msg = r.stderr.decode(errors="replace")[-2000:]
        raise SandboxError(f"Strategy code failed: {msg or f'exit code {r.returncode}'}")
    try:
        with np.load(io.BytesIO(r.stdout), allow_pickle=False) as z:
            return {k: np.asarray(z[k], dtype=float) for k in z.files}
    except Exception as e:
        raise SandboxError("Sandbox returned malformed output") from e


def run_code_strategy(df: pd.DataFrame, base_tf: str, spec: dict):
    from .compiler import Signals

    code = spec.get("code") or ""
    out = _invoke(df, code)
    n = len(df)

    def b(k):
        return np.nan_to_num(out[k], nan=0.0) != 0 if k in out else np.zeros(n, bool)

    direction = spec.get("direction", "both")
    le = b("long_entry") if direction in ("long", "both") else np.zeros(n, bool)
    se = b("short_entry") if direction in ("short", "both") else np.zeros(n, bool)
    ns = {"open": df.open.to_numpy(float), "high": df.high.to_numpy(float), "low": df.low.to_numpy(float),
          "close": df.close.to_numpy(float), "volume": df.volume.to_numpy(float)}
    plots = {}
    for k, v in out.items():
        if k.startswith("plot__"):
            nm = k[6:]
            ns[nm] = v
            plots[nm] = {"value": v}
    stop = {"long": out["stop"], "short": out["stop"]} if "stop" in out else None
    tgt = {"long": out["target"], "short": out["target"]} if "target" in out else None
    meta = {k: {"type": "CODE", "overlay": True, "timeframe": base_tf, "boolean_outputs": []} for k in plots}
    return Signals(df.index, le, se, b("long_exit"), b("short_exit"), ns, stop, tgt, plots, meta)


def audit_code_strategy(df: pd.DataFrame, code: str, prefixes: list[int]) -> dict[str, np.ndarray]:
    return _invoke(df, code, prefixes=prefixes, timeout=120.0)

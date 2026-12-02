"""Child-process entry point for custom Python strategies. NEVER imported by the server.

Protocol: stdin = 4-byte header length + JSON header + .npz (OHLCV arrays).
stdout = .npz of float arrays (loaded by the parent with allow_pickle=False).
"""
import io
import json
import os
import struct
import sys


def _limits(cpu_s: int, mem_mb: int):
    import resource
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s))
    resource.setrlimit(resource.RLIMIT_AS, (mem_mb * 2**20, mem_mb * 2**20))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))  # cannot write files
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def main():
    raw = sys.stdin.buffer.read()
    hlen = struct.unpack("<I", raw[:4])[0]
    header = json.loads(raw[4:4 + hlen])
    sys.path.insert(0, header["pkg_root"])

    import numpy as np  # noqa: E402
    import pandas as pd  # noqa: E402
    import math  # noqa: E402
    from quantlab.strategy import indicators as _ind  # noqa: E402
    from quantlab.strategy.expr import FUNCS as _F  # noqa: E402

    data = np.load(io.BytesIO(raw[4 + hlen:]), allow_pickle=False)
    full = pd.DataFrame({k: data[k] for k in ["open", "high", "low", "close", "volume", "buy_volume"] if k in data.files},
                        index=pd.to_datetime(data["time"]).rename("time"))
    _limits(header.get("cpu_seconds", 30), header.get("memory_mb", 2048))
    # drop root privileges before touching user code
    if hasattr(os, "getuid") and os.getuid() == 0:
        try:
            os.setgroups([])
            os.setgid(65534)
            os.setuid(65534)
        except OSError:
            pass

    class TA:
        """Helper namespace exposed to user code as `ta`."""
        @staticmethod
        def indicator(type_, df, **params):
            return {k: pd.Series(v, index=df.index) for k, v in _ind.compute(type_, df, params).items()}

        def __getattr__(self, name):
            if name.upper() in _ind.REGISTRY:
                def f(df, **params):
                    out = TA.indicator(name.upper(), df, **params)
                    return out["value"] if list(out) == ["value"] else out
                return f
            if name in _F:
                return lambda *a: pd.Series(_F[name](*[np.asarray(x, dtype=float) if hasattr(x, "__len__") else x for x in a]))
            raise AttributeError(name)

    allowed_modules = {"math": math, "numpy": np, "pandas": pd}

    def _imp(name, globals=None, locals=None, fromlist=(), level=0):
        if name in allowed_modules:
            return allowed_modules[name]
        raise ImportError(f"import of '{name}' is not allowed in the strategy sandbox")

    safe_builtins = {k: __builtins__[k] if isinstance(__builtins__, dict) else getattr(__builtins__, k) for k in [
        "abs", "all", "any", "bool", "dict", "enumerate", "float", "int", "len", "list", "max", "min", "range",
        "round", "set", "sorted", "str", "sum", "tuple", "zip", "isinstance", "print", "reversed", "map", "filter",
        "ValueError", "Exception", "KeyError", "IndexError", "True", "False", "None", "pow", "divmod", "slice"] if
        (k in __builtins__ if isinstance(__builtins__, dict) else hasattr(__builtins__, k))}
    safe_builtins["__import__"] = _imp
    g = {"__builtins__": safe_builtins, "np": np, "pd": pd, "math": math, "ta": TA(), "__name__": "user_strategy"}
    exec(compile(header["code"], "<strategy>", "exec"), g)  # code already AST-screened by the parent
    if "generate" not in g:
        raise RuntimeError("Strategy code must define generate(df)")

    def run(df):
        res = g["generate"](df.copy())
        if not isinstance(res, dict):
            raise RuntimeError("generate(df) must return a dict")
        out = {}
        for k in ["long_entry", "short_entry", "long_exit", "short_exit", "stop", "target"]:
            if k in res and res[k] is not None:
                a = np.asarray(res[k], dtype=float).reshape(-1)
                if len(a) != len(df):
                    raise RuntimeError(f"'{k}' has length {len(a)}, expected {len(df)}")
                out[k] = a
        for k, v in (res.get("plots") or {}).items():
            a = np.asarray(v, dtype=float).reshape(-1)
            if len(a) == len(df):
                out[f"plot__{str(k)[:40]}"] = a
        return out

    result = {}
    if header.get("prefixes"):
        # look-ahead audit: evaluate on truncated histories, keep only the last bar
        for k in header["prefixes"]:
            r = run(full.iloc[:k])
            for name, arr in r.items():
                if not name.startswith("plot__"):
                    result.setdefault(f"audit__{name}", []).append(arr[-1])
        result = {k: np.asarray(v, dtype=float) for k, v in result.items()}
    else:
        result = run(full)
    buf = io.BytesIO()
    np.savez(buf, **result)
    sys.stdout.buffer.write(buf.getvalue())


if __name__ == "__main__":
    try:
        main()
    except BaseException as e:  # report cleanly to the parent
        sys.stderr.write(f"{type(e).__name__}: {e}")
        sys.exit(3)

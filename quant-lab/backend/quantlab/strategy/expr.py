"""Safe, causal, vectorised expression language for strategy conditions.

Examples::

    close > ema20 and rsi14 > 50
    crossover(ema_fast, ema_slow) and volume > sma(volume, 20)
    (close - lowest(low, 10)) / atr14 > 2
    macd.hist > macd.hist[1]          # [n] = value n bars ago (n >= 0 only)

No Python ``eval``: the expression is parsed into an AST and only whitelisted
nodes are interpreted. Negative offsets (future values) are rejected.
"""
from __future__ import annotations

import ast

import numpy as np
import pandas as pd


class ExprError(ValueError):
    pass


def _shift(x, n):
    n = int(n)
    if n < 0:
        raise ExprError("Negative shift would look into the future")
    x = np.asarray(x, dtype=float)
    if n == 0:
        return x
    out = np.full_like(x, np.nan)
    out[n:] = x[:-n] if n < len(x) else out[n:]
    return out


def _truth(x) -> np.ndarray:
    x = np.asarray(x, dtype=float)
    return np.nan_to_num(x, nan=0.0) != 0


def _roll(fn):
    def f(x, n):
        n = int(n)
        if n < 1:
            raise ExprError("window must be >= 1")
        return getattr(pd.Series(np.asarray(x, dtype=float)).rolling(n, min_periods=n), fn)().to_numpy()
    return f


def _ema(x, n):
    n = int(n)
    return pd.Series(np.asarray(x, dtype=float)).ewm(span=n, adjust=False, min_periods=n).mean().to_numpy()


def _crossover(a, b):
    a, b = np.broadcast_arrays(np.asarray(a, dtype=float), np.asarray(b, dtype=float))
    pa, pb = _shift(a, 1), _shift(b, 1)
    with np.errstate(invalid="ignore"):
        return ((a > b) & (pa <= pb)).astype(float)


def _crossunder(a, b):
    a, b = np.broadcast_arrays(np.asarray(a, dtype=float), np.asarray(b, dtype=float))
    pa, pb = _shift(a, 1), _shift(b, 1)
    with np.errstate(invalid="ignore"):
        return ((a < b) & (pa >= pb)).astype(float)


def _barssince(cond):
    c = _truth(cond)
    out = np.full(len(c), np.nan)
    last = -1
    for i, v in enumerate(c):
        if v:
            last = i
        if last >= 0:
            out[i] = i - last
    return out


def _rising(x, n=1):
    x = np.asarray(x, dtype=float)
    with np.errstate(invalid="ignore"):
        r = np.ones(len(x), dtype=bool)
        for k in range(1, int(n) + 1):
            r &= _shift(x, k - 1) > _shift(x, k)
    return r.astype(float)


def _falling(x, n=1):
    x = np.asarray(x, dtype=float)
    with np.errstate(invalid="ignore"):
        r = np.ones(len(x), dtype=bool)
        for k in range(1, int(n) + 1):
            r &= _shift(x, k - 1) < _shift(x, k)
    return r.astype(float)


FUNCS = {
    "shift": _shift,
    "crossover": _crossover,
    "crossunder": _crossunder,
    "sma": _roll("mean"),
    "ema": _ema,
    "highest": _roll("max"),
    "lowest": _roll("min"),
    "stdev": _roll("std"),
    "sum": _roll("sum"),
    "change": lambda x, n=1: np.asarray(x, dtype=float) - _shift(x, n),
    "abs": lambda x: np.abs(np.asarray(x, dtype=float)),
    "sqrt": lambda x: np.sqrt(np.asarray(x, dtype=float)),
    "log": lambda x: np.log(np.asarray(x, dtype=float)),
    "exp": lambda x: np.exp(np.asarray(x, dtype=float)),
    "min": lambda a, b: np.fmin(np.asarray(a, dtype=float), np.asarray(b, dtype=float)),
    "max": lambda a, b: np.fmax(np.asarray(a, dtype=float), np.asarray(b, dtype=float)),
    "where": lambda c, a, b: np.where(_truth(c), a, b).astype(float),
    "nz": lambda x, v=0.0: np.nan_to_num(np.asarray(x, dtype=float), nan=float(v)),
    "barssince": _barssince,
    "rising": _rising,
    "falling": _falling,
}

_CMP = {
    ast.Gt: np.greater, ast.Lt: np.less, ast.GtE: np.greater_equal, ast.LtE: np.less_equal,
    ast.Eq: np.equal, ast.NotEq: np.not_equal,
}
_BIN = {
    ast.Add: np.add, ast.Sub: np.subtract, ast.Mult: np.multiply, ast.Div: np.divide,
    ast.Mod: np.mod, ast.Pow: np.power,
}


def _name_of(node) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = _name_of(node.value)
        return f"{base}.{node.attr}" if base else None
    return None


def names_in(expr: str) -> set[str]:
    tree = ast.parse(expr, mode="eval")
    out = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Name, ast.Attribute)):
            nm = _name_of(node)
            if nm and nm not in FUNCS:
                out.add(nm)
    return out


class Evaluator:
    def __init__(self, namespace: dict[str, np.ndarray], length: int):
        self.ns = namespace
        self.n = length

    def eval(self, expr: str) -> np.ndarray:
        if len(expr) > 2000:
            raise ExprError("Expression too long")
        try:
            tree = ast.parse(expr.strip(), mode="eval")
        except SyntaxError as e:
            raise ExprError(f"Syntax error: {e.msg}") from e
        with np.errstate(all="ignore"):
            v = self._ev(tree.body)
        v = np.asarray(v, dtype=float)
        if v.ndim == 0:
            v = np.full(self.n, float(v))
        return v

    def _ev(self, node):
        if isinstance(node, ast.Constant):
            if isinstance(node.value, (int, float, bool)):
                return float(node.value)
            raise ExprError(f"Unsupported constant {node.value!r}")
        if isinstance(node, (ast.Name, ast.Attribute)):
            nm = _name_of(node)
            if nm in ("true", "True"):
                return 1.0
            if nm in ("false", "False"):
                return 0.0
            if nm not in self.ns:
                raise ExprError(f"Unknown series '{nm}'. Available: {', '.join(sorted(self.ns))[:500]}")
            return self.ns[nm]
        if isinstance(node, ast.Subscript):
            base = self._ev(node.value)
            sl = node.slice
            if isinstance(sl, ast.Constant) and isinstance(sl.value, int):
                return _shift(base, sl.value)
            if isinstance(sl, ast.UnaryOp) and isinstance(sl.op, ast.USub):
                raise ExprError("Negative index would look into the future")
            raise ExprError("Index must be a non-negative integer literal, e.g. close[1]")
        if isinstance(node, ast.BinOp):
            op = _BIN.get(type(node.op))
            if op is None:
                raise ExprError(f"Operator {type(node.op).__name__} not allowed")
            return op(np.asarray(self._ev(node.left), dtype=float), np.asarray(self._ev(node.right), dtype=float))
        if isinstance(node, ast.UnaryOp):
            v = self._ev(node.operand)
            if isinstance(node.op, ast.Not):
                return (~_truth(v)).astype(float)
            if isinstance(node.op, ast.USub):
                return -np.asarray(v, dtype=float)
            if isinstance(node.op, ast.UAdd):
                return v
        if isinstance(node, ast.BoolOp):
            vals = [_truth(np.broadcast_to(self._ev(v), (self.n,))) for v in node.values]
            res = vals[0]
            for v in vals[1:]:
                res = (res & v) if isinstance(node.op, ast.And) else (res | v)
            return res.astype(float)
        if isinstance(node, ast.Compare):
            left = np.asarray(self._ev(node.left), dtype=float)
            res = None
            for op, comp in zip(node.ops, node.comparators):
                right = np.asarray(self._ev(comp), dtype=float)
                fn = _CMP.get(type(op))
                if fn is None:
                    raise ExprError(f"Comparison {type(op).__name__} not allowed")
                r = fn(left, right) & ~np.isnan(left) & ~np.isnan(right)
                res = r if res is None else (res & r)
                left = right
            return np.asarray(res, dtype=float)
        if isinstance(node, ast.IfExp):
            return np.where(_truth(self._ev(node.test)), self._ev(node.body), self._ev(node.orelse)).astype(float)
        if isinstance(node, ast.Call):
            fname = _name_of(node.func)
            if fname not in FUNCS:
                raise ExprError(f"Unknown function '{fname}'. Allowed: {', '.join(FUNCS)}")
            if node.keywords:
                raise ExprError("Keyword arguments are not supported")
            args = [self._ev(a) for a in node.args]
            # window / shift arguments must be scalar constants
            if fname in ("shift", "sma", "ema", "highest", "lowest", "stdev", "sum", "change", "rising", "falling") and len(args) > 1:
                if np.ndim(args[1]) != 0:
                    raise ExprError(f"{fname}: window must be a number")
            return FUNCS[fname](*args)
        raise ExprError(f"Unsupported syntax: {type(node).__name__}")

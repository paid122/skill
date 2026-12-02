"""PDF research report (ReportLab + Matplotlib) and CSV exports."""
from __future__ import annotations

import io

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet  # noqa: E402
from reportlab.lib.units import mm  # noqa: E402
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # noqa: E402

PINK = "#d6336c"
DARK = "#3f3f46"
GREY = "#a1a1aa"


def _fig(fn, w=7.2, h=2.6):
    fig, ax = plt.subplots(figsize=(w, h), dpi=150)
    fn(ax)
    for s in ["top", "right"]:
        ax.spines[s].set_visible(False)
    ax.tick_params(labelsize=7)
    fig.tight_layout()
    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    buf.seek(0)
    return Image(buf, width=w * 25.4 * mm * 0.95, height=h * 25.4 * mm * 0.95)


def _fmt(v, d=2):
    if v is None:
        return "—"
    if isinstance(v, str):
        return v
    if isinstance(v, (int, np.integer)):
        return f"{v:,}"
    return f"{v:,.{d}f}"


def build_pdf(bt: dict, bundle: dict, mc: dict | None = None) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title=f"Quant Lab report {bt['id']}")
    ss = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontName="Helvetica-Bold", fontSize=16, spaceAfter=4)
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontName="Helvetica-Bold", fontSize=11, spaceBefore=8, spaceAfter=4)
    body = ParagraphStyle("b", parent=ss["BodyText"], fontName="Helvetica", fontSize=8.5, leading=11)
    small = ParagraphStyle("s", parent=body, fontSize=7, textColor=colors.HexColor("#71717a"))
    m = bundle["metrics"]
    ev = bundle["evaluation"]
    el = []
    el.append(Paragraph("QUANT LAB — Strategy Research Report", h1))
    el.append(Paragraph(f"<b>{bt['strategy_name']}</b> · dataset {bt['dataset_name']} ({bt['timeframe']}) · {bundle['range']['start'][:16]} → {bundle['range']['end'][:16]}", body))
    el.append(Paragraph(f"Backtest ID {bt['id']} · created {bt['created_at'][:19]} UTC · data version {bt['data_hash']} · engine {bt.get('engine_version')} · seed {bt.get('seed')}", small))
    el.append(Spacer(1, 6))
    cls_color = {"strong": "#15803d", "promising": "#b45309", "inconclusive": "#52525b", "negative": "#b91c1c"}[ev["classification"]]
    el.append(Paragraph(f"<font color='{cls_color}'><b>Evidence classification: {ev['label']}</b></font>", ParagraphStyle("c", parent=body, fontSize=11)))
    el.append(Paragraph("Historical results only. Nothing in this report is a forecast or a guarantee of future profitability.", small))
    rows = [["Trades", _fmt(m.get("total_trades")), "Win rate", f"{_fmt(m.get('win_rate'), 1)}%", "Expectancy", f"{_fmt(m.get('expectancy_r'), 3)} R"],
            ["Net R", _fmt(m.get("net_r")), "Profit factor", _fmt(m.get("profit_factor")), "Net profit", _fmt(m.get("net_profit"), 0)],
            ["Max DD (R)", _fmt(m.get("max_drawdown_r")), "Max DD (%)", _fmt(m.get("max_drawdown_pct")), "Recovery factor", _fmt(m.get("recovery_factor"))],
            ["Sharpe (ann.)", _fmt(m.get("sharpe_annual")), "Sortino (ann.)", _fmt(m.get("sortino_annual")), "Sharpe / trade", _fmt(m.get("sharpe_trade"), 3)],
            ["Avg win R", _fmt(m.get("avg_win_r")), "Avg loss R", _fmt(m.get("avg_loss_r")), "Max consec. losses", _fmt(m.get("max_consec_losses"))]]
    t = Table(rows, colWidths=[28 * mm, 22 * mm] * 3)
    t.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Helvetica", 8), ("FONT", (1, 0), (1, -1), "Helvetica-Bold", 8),
                           ("FONT", (3, 0), (3, -1), "Helvetica-Bold", 8), ("FONT", (5, 0), (5, -1), "Helvetica-Bold", 8),
                           ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#e4e4e7")), ("TEXTCOLOR", (0, 0), (0, -1), colors.HexColor("#71717a")),
                           ("TEXTCOLOR", (2, 0), (2, -1), colors.HexColor("#71717a")), ("TEXTCOLOR", (4, 0), (4, -1), colors.HexColor("#71717a"))]))
    el += [Spacer(1, 6), t]
    ch = bundle.get("charts", {})
    if ch.get("trade_equity"):
        te = ch["trade_equity"]
        x = np.arange(1, len(te["cum_r"]) + 1)

        def eq(ax):
            ax.plot(x, te["cum_r"], color="black", lw=1)
            ax.plot(x, te["peak_r"], color=GREY, lw=0.6, ls="--")
            ax.fill_between(x, te["dd_r"], 0, color=PINK, alpha=0.25)
            ax.set_title("Cumulative R (black), peak (dashed), drawdown (pink)", fontsize=8)
            ax.set_xlabel("trade #", fontsize=7)
        el += [Paragraph("Equity and drawdown", h2), _fig(eq)]
        r = np.array([tr["r_multiple"] for tr in bundle["trades"]])

        def hist(ax):
            bins = np.linspace(min(r.min(), -1.5), max(r.max(), 1.5), 40)
            ax.hist(r[r > 0.05], bins=bins, color=PINK, alpha=0.9, label="wins")
            ax.hist(r[r < -0.05], bins=bins, color=DARK, alpha=0.9, label="losses")
            ax.hist(r[np.abs(r) <= 0.05], bins=bins, color=GREY, alpha=0.9, label="break-even")
            ax.axvline(r.mean(), color="black", lw=0.8, ls=":")
            ax.legend(fontsize=6, frameon=False)
            ax.set_title("Distribution of trade R-multiples", fontsize=8)
        el.append(_fig(hist, h=2.2))
    el.append(Paragraph("Automatic evaluation", h2))
    for q in ev["questions"]:
        el.append(Paragraph(f"<b>{q['id']}. {q['q']}</b>", body))
        el.append(Paragraph(q["a"], body))
        el.append(Spacer(1, 3))
    if bundle.get("cost_sensitivity"):
        el.append(Paragraph("Transaction-cost sensitivity", h2))
        cs = [["Cost ×", "Trades", "Expectancy R", "Net R", "PF", "Win %"]] + [
            [_fmt(c["multiplier"], 1), _fmt(c["trades"]), _fmt(c["expectancy_r"], 3), _fmt(c["net_r"]), _fmt(c["profit_factor"]), _fmt(c["win_rate"], 1)]
            for c in bundle["cost_sensitivity"]]
        tt = Table(cs)
        tt.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Helvetica", 8), ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8),
                                ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#e4e4e7"))]))
        el.append(tt)
    if mc:
        el.append(PageBreak())
        el.append(Paragraph("Monte Carlo simulation (SIMULATED — resampled historical trades)", h2))
        c = mc["config"]
        el.append(Paragraph(f"{c['sims']} simulations · {c['method']} · {c['n_trades']} trades each · seed {c['seed']} · risk {c['risk_pct']}% per trade", body))
        mrows = [["", "P5", "P25", "Median", "P75", "P95"]]
        for k, lab in [("final_r", "Final R"), ("max_dd_r", "Max DD (R)"), ("max_dd_pct", "Max DD (%)"), ("max_losing_streak", "Losing streak")]:
            q = mc[k]
            mrows.append([lab] + [_fmt(q[p]) for p in ["p5", "p25", "p50", "p75", "p95"]])
        tt = Table(mrows)
        tt.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Helvetica", 8), ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8),
                                ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#e4e4e7"))]))
        el.append(tt)
        el.append(Paragraph(f"P(negative result) = {_fmt(100 * mc['prob_negative'], 1)}% · P(DD ≥ {c['dd_threshold_r']}R) = {_fmt(100 * mc['prob_dd_r_exceeds'], 1)}% · "
                            f"P(DD ≥ {c['dd_threshold_pct']}%) = {_fmt(100 * mc['prob_dd_pct_exceeds'], 1)}%", body))
    el.append(PageBreak())
    el.append(Paragraph("Configuration", h2))
    import json
    el.append(Paragraph("<font face='Courier' size='6.5'>" + json.dumps({"strategy": bt["spec"], "execution": bt["execution"]}, indent=1)
                        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br/>").replace(" ", "&nbsp;") + "</font>", body))
    doc.build(el)
    return buf.getvalue()


def trades_csv(trades: list[dict]) -> str:
    return pd.DataFrame(trades).to_csv(index=False)

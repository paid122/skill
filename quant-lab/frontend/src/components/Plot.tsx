import { useEffect, useRef } from "react";
import Plotly from "plotly.js-dist-min";

export const C = {
  bull: "#DB2777", bullSoft: "rgba(219,39,119,0.16)", bear: "#3F3F46", bearSoft: "rgba(63,63,70,0.14)",
  ink: "#000000", sub: "#52525B", mute: "#A1A1AA", line: "#E4E4E7", grid: "#F0F0F2",
  series: ["#000000", "#DB2777", "#71717A", "#F472B6", "#27272A", "#BE185D", "#A1A1AA", "#9D174D"],
};

export const pinkScale: [number, string][] = [[0, "#3F3F46"], [0.5, "#FFFFFF"], [1, "#DB2777"]];

export default function Plot({ data, layout = {}, height = 260, config = {}, onClick, className = "" }: {
  data: any[]; layout?: any; height?: number; config?: any; onClick?: (e: any) => void; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const outside = data.some((d) => d.type === "bar" && d.textposition === "outside");
    const D = data.map((d) => (d.type === "bar" && d.textposition === "outside" ? { cliponaxis: false, ...d } : d));
    const L: any = {
      height, margin: { l: 52, r: 16, t: 10, b: 36 }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
      font: { family: '"IBM Plex Sans", sans-serif', size: 11, color: C.sub },
      xaxis: { gridcolor: C.grid, linecolor: C.line, zerolinecolor: C.line, ...(layout.xaxis || {}) },
      yaxis: { gridcolor: C.grid, linecolor: C.line, zerolinecolor: "#D4D4D8", ...(layout.yaxis || {}) },
      legend: { orientation: "h", y: 1.12, x: 0, font: { size: 11 } },
      hoverlabel: { bgcolor: "#fff", bordercolor: C.ink, font: { family: '"IBM Plex Mono", monospace', size: 11, color: C.ink } },
      bargap: 0.08,
      ...layout,
    };
    if (layout.xaxis) L.xaxis = { gridcolor: C.grid, linecolor: C.line, zerolinecolor: C.line, ...layout.xaxis };
    if (layout.yaxis) L.yaxis = { gridcolor: C.grid, linecolor: C.line, zerolinecolor: "#D4D4D8", ...layout.yaxis };
    if (outside) L.margin = { ...L.margin, t: Math.max(L.margin?.t ?? 10, 26), b: Math.max(L.margin?.b ?? 36, 40) };
    Plotly.react(ref.current, D, L, { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"], ...config });
    const el: any = ref.current;
    if (onClick) { el.removeAllListeners?.("plotly_click"); el.on?.("plotly_click", onClick); }
  }, [data, layout, height, config, onClick]);
  useEffect(() => {
    const el = ref.current;
    const ro = new ResizeObserver(() => el && Plotly.Plots.resize(el));
    if (el) ro.observe(el);
    return () => { ro.disconnect(); if (el) Plotly.purge(el); };
  }, []);
  return <div ref={ref} className={`w-full ${className}`} style={{ minHeight: height }} />;
}

import localFont from "next/font/local";

/** Heavy display face (Passion One Black, SIL Open Font License) for the cinematic sections' lettering only. Bundled, so builds need no network. */
export const display = localFont({
  src: [{ path: "../../fonts/passion-one-latin-900-normal.woff2", weight: "900", style: "normal" }],
  display: "swap",
});

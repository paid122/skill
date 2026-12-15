import localFont from "next/font/local";

/** Editorial serif (Instrument Serif, SIL Open Font License) for the cinematic sections' lettering only. Bundled, so builds need no network. */
export const display = localFont({
  src: [
    { path: "../../fonts/instrument-serif-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../fonts/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
  ],
  display: "swap",
});

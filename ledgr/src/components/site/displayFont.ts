import localFont from "next/font/local";

/** Wide display face (Lexend Giga, SIL Open Font License) for the cinematic sections' lettering only. Bundled, so builds need no network. */
export const display = localFont({
  src: [
    { path: "../../fonts/lexend-giga-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../fonts/lexend-giga-latin-500-normal.woff2", weight: "500", style: "normal" },
  ],
  display: "swap",
});

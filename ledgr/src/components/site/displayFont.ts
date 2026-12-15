import localFont from "next/font/local";

/** Display face for headlines: Bodoni Moda Medium (SIL Open Font License), a high-contrast serif. Bundled, so builds need no network. Registered as the heaviest weight so headings that ask for it get this file. */
export const display = localFont({
  src: [{ path: "../../fonts/bodoni-moda-latin-500-normal.woff2", weight: "900", style: "normal" }],
  display: "swap",
});

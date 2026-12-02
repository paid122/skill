/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#F6F6F7",
        panel: "#FFFFFF",
        ink: "#000000",
        sub: "#52525B",
        mute: "#8A8A93",
        line: "#E4E4E7",
        hair: "#EFEFF1",
        bull: { DEFAULT: "#DB2777", soft: "#FCE7F3", deep: "#9D174D" },
        bear: { DEFAULT: "#3F3F46", soft: "#E4E4E7" },
        warn: "#B45309",
        good: "#15803D",
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', "system-ui", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "monospace"],
      },
      fontSize: { "2xs": ["10.5px", "14px"] },
    },
  },
  plugins: [],
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Manrope", "system-ui", "sans-serif"],
        mono: ['"Geist Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        void: "#000000",
        surface: {
          1: "#181818",
          2: "#1F1F1F",
          3: "#272727",
          4: "#313131",
          warm: "#131209",
        },
        ice: "#AFDDFF",
        long: "#45B558",
        short: "#F03B2A",
      },
      transitionTimingFunction: {
        parallax: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  plugins: [],
};

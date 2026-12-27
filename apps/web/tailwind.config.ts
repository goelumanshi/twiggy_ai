/** @type {import('tailwindcss').Config} */
const config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ivory: "#FFFFFF",
        sand: "#F7F4FC",
        ink: "#1E1928",
        muted: "#61596E",
        saffron: {
          50: "#F3EEFF",
          100: "#E6DCFF",
          400: "#9E82FF",
          500: "#7C5CE6",
          600: "#6642D1",
          700: "#5031B0",
        },
        cardamom: {
          50: "#EEF8F1",
          100: "#D7EEDB",
          600: "#267E3E",
          700: "#1D6230",
        },
        turmeric: {
          100: "#FEF0C7",
          700: "#9A6700",
        },
        zblue: "#5B45C7",
      },
      fontFamily: {
        sans: ["Okra", "Helvetica Neue", "Helvetica", "Arial", "system-ui", "sans-serif"],
      },
      boxShadow: {
        soft: "0 2px 8px rgba(30, 25, 40, 0.06)",
        card: "0 4px 18px rgba(30, 25, 40, 0.10)",
        lift: "0 10px 30px rgba(124, 92, 230, 0.34)",
      },
    },
  },
  plugins: [],
};

export default config;

import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {
      keyframes: {
        waveBar: {
          "0%, 100%": { transform: "scaleY(0.3)" },
          "50%": { transform: "scaleY(1.0)" },
        },
        meterPulse: {
          "0%, 100%": { height: "14px", opacity: "0.2" },
          "50%": { height: "48px", opacity: "0.8" },
        },
        meterGlow: {
          "0%, 100%": { boxShadow: "0 0 4px rgba(110,231,183,0.3)" },
          "50%": { boxShadow: "0 0 12px rgba(110,231,183,0.9)" },
        },
      },
      animation: {
        "wave-bar": "waveBar 0.9s ease-in-out infinite",
        "meter-pulse": "meterPulse 0.6s ease-in-out infinite",
        "meter-glow": "meterGlow 1.2s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;

import { defineConfig } from "vite";
import { fontAcceptanceMode, fontAcceptanceOrigin, fontAcceptancePanel } from "./scripts/font-acceptance-dev.mjs";

export default defineConfig(({command, mode}) => {
  const acceptance = command === "serve" && mode === fontAcceptanceMode;
  const origin = new URL(fontAcceptanceOrigin);
  return {
    clearScreen: false,
    plugins: acceptance ? [fontAcceptancePanel()] : [],
    server: acceptance
      ? { host: origin.hostname, port: Number(origin.port), strictPort: true, hmr: false }
      : { port: 1420, strictPort: true },
    build: { target: "safari16", chunkSizeWarningLimit: 4000 },
  };
});

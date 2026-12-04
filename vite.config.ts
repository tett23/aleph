import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vite";

const trial = process.env.VITE_ALEPH_CANVAS_TRIAL === "1" ? process.env.ALEPH_CANVAS_PROFILE : undefined;

export default defineConfig({
  clearScreen: false,
  plugins: trial ? [{
    name: "canvas-trial-probes",
    configureServer(server) {
      const benchmark = join(trial, "benchmark.json");
      server.middlewares.use((req, res, next) => {
        if (req.method === "GET" && req.url === "/__canvas_trial_perf") {
          res.setHeader("Cache-Control", "no-store");
          if (!existsSync(benchmark)) {
            res.end("null");
          } else {
            const ran = join(trial, "benchmark-ran.json");
            renameSync(benchmark, ran);
            res.end(readFileSync(ran, "utf8"));
          }
          return;
        }
        if (req.method !== "POST" || !req.url?.startsWith("/__canvas_trial_")) return next();
        if (req.url === "/__canvas_trial_perf_result") {
          let result = "";
          req.setEncoding("utf8");
          req.on("data", (chunk: string) => {
            result += chunk;
            if (result.length > 16_384) req.destroy();
          });
          req.on("end", () => {
            server.config.logger.info("Canvas perf: " + result);
            res.statusCode = 204;
            res.end();
          });
        } else {
          server.config.logger.info("Canvas trial: " + req.url);
          res.statusCode = 204;
          res.end();
        }
      });
    },
  }] : [],
  server: { port: 1420, strictPort: true },
  build: { target: "safari16", chunkSizeWarningLimit: 4000 },
});

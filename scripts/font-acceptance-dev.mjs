// The test page uses a single ES module in an opaque srcdoc iframe.
import { resolve } from "node:path";
import { build } from "vite";

export const fontAcceptanceMode = "font-acceptance";
export const fontAcceptanceOrigin = "http://127.0.0.1:14724";
export const fontAcceptancePage = "/app/fixtures/font-acceptance.html";
const panelPath = "/__aleph_font_acceptance_panel.js";

export function fontAcceptancePanel() {
  return {
    name: "aleph-font-acceptance-panel",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url !== panelPath) return next();
        try {
          const result = await build({
            configFile: false,
            root: server.config.root,
            publicDir: false,
            build: {
              write: false,
              target: "safari16",
              lib: {
                entry: resolve(server.config.root, "app/fixtures/font-acceptance-panel.ts"),
                formats: ["es"],
              },
            },
          });
          const outputs = Array.isArray(result) ? result : [result];
          const [output] = outputs;
          if (outputs.length !== 1 || !("output" in output) || output.output.length !== 1 || output.output[0].type !== "chunk") {
            throw new Error("The font acceptance panel must be one self-contained module.");
          }
          response.setHeader("Content-Type", "text/javascript; charset=utf-8");
          response.end(output.output[0].code);
        } catch (error) {
          response.statusCode = 500;
          response.end(String(error));
        }
      });
    },
  };
}

import { equal } from "node:assert/strict";
import test from "node:test";
import { fontAcceptancePanel } from "./font-acceptance-dev.mjs";

test("ADR 0270 I3: the development route serves one self-contained ES module", async () => {
  const result = await new Promise<{status: number, body: string}>((resolve, reject) => {
    fontAcceptancePanel().configureServer({
      config: {root: process.cwd()},
      middlewares: {
        use(handle: (request: unknown, response: unknown, next: () => void) => Promise<void>) {
          const request = {url: "/__aleph_font_acceptance_panel.js"};
          const response = {
            statusCode: 200,
            setHeader(name: string, value: string) {
              equal(name, "Content-Type");
              equal(value, "text/javascript; charset=utf-8");
            },
            end(body: string) { resolve({status: this.statusCode, body}); },
          };
          void handle(request, response, () => reject(new Error("No panel middleware responded."))).catch(reject);
        },
      },
    });
  });
  equal(result.status, 200, result.body);
  const {panel} = await import("data:text/javascript;base64," + Buffer.from(result.body).toString("base64"));
  equal(typeof panel, "function");
});

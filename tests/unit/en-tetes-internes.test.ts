import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

/** CY-13 / K-701 (audit sécurité du 21/12/2026) : « x-middleware-rewrite » ne sort jamais du serveur. */
const require = createRequire(import.meta.url);
const { stripInternalHeaders } = require("../../scripts/cluster-server.cjs") as {
  stripInternalHeaders: (h: typeof import("node:http")) => void;
};

function get(port: number): Promise<Record<string, string | string[] | undefined>> {
  return new Promise((resolve, reject) => {
    request({ port, path: "/" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.headers));
    })
      .on("error", reject)
      .end();
  });
}

describe("en-têtes internes de Next.js retirés", () => {
  it("setHeader puis writeHead (objet et liste) : l'en-tête interne disparaît, les autres restent", async () => {
    stripInternalHeaders(require("node:http"));
    let mode = 0;
    const server = createServer((_req, res) => {
      res.setHeader("X-Middleware-Rewrite", "/interne/chemin");
      res.setHeader("x-garde", "1");
      if (mode === 0) res.writeHead(200, { "x-middleware-rewrite": "/x", "x-autre": "2" });
      else res.writeHead(200, ["x-middleware-rewrite", "/x", "x-autre", "2"]);
      res.end("ok");
    });
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;
    try {
      for (mode of [0, 1]) {
        const h = await get(port);
        expect(h["x-middleware-rewrite"]).toBeUndefined();
        expect(h["x-garde"]).toBe("1");
        expect(h["x-autre"]).toBe("2");
      }
    } finally {
      server.close();
    }
  });
});

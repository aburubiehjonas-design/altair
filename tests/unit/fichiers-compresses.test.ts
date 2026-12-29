import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const { fichiersCompresses } = createRequire(import.meta.url)("../../scripts/cluster-server.cjs") as {
  fichiersCompresses: (http: unknown, dossier: string) => void;
};
const CODE = "function salle(){return 'é'}\n".repeat(200);
const compresser = (dossier: string) =>
  execFileSync("node", ["scripts/compresser-statique.mjs", dossier], { encoding: "utf8" });

function construction() {
  const dossier = mkdtempSync(path.join(tmpdir(), "statique-"));
  mkdirSync(path.join(dossier, "chunks"));
  writeFileSync(path.join(dossier, "chunks/a.js"), CODE);
  writeFileSync(path.join(dossier, "chunks/a.css"), "a{color:red}".repeat(200));
  writeFileSync(path.join(dossier, "chunks/petit.js"), "f()");
  writeFileSync(path.join(dossier, "chunks/image.webp"), Buffer.alloc(5000));
  return dossier;
}

/** C10-152 : en réseau faible, chaque Ko de code et de style retarde l'ouverture de la page. */
describe("fichiers compressés à la construction", () => {
  it("jumeau exact pour le code et les styles, pas pour les images ni les très petits fichiers", () => {
    const dossier = construction();
    expect(compresser(dossier)).toContain("2 (");
    expect(brotliDecompressSync(readFileSync(path.join(dossier, "chunks/a.js.br"))).toString()).toBe(CODE);
    expect(existsSync(path.join(dossier, "chunks/petit.js.br"))).toBe(false);
    expect(existsSync(path.join(dossier, "chunks/image.webp.br"))).toBe(false);
  });

  it("reconstruire remplace les anciens jumeaux", () => {
    const dossier = construction();
    compresser(dossier);
    writeFileSync(path.join(dossier, "chunks/a.js"), "g()");
    compresser(dossier);
    expect(existsSync(path.join(dossier, "chunks/a.js.br"))).toBe(false);
  });

  it("la construction compresse en dernier, une fois le code définitif", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: { build: string } };
    expect(scripts.build).toMatch(/&& node scripts\/compresser-statique\.mjs$/);
  });

  it("chaque copie du serveur l'applique avant de démarrer", () => {
    const code = readFileSync("scripts/cluster-server.cjs", "utf8");
    const demarrage = code.slice(code.indexOf("!cluster.isPrimary) {"));
    expect(demarrage.indexOf("fichiersCompresses(require")).toBeGreaterThan(0);
    expect(demarrage.indexOf("fichiersCompresses(require")).toBeLessThan(demarrage.indexOf('"server.js"'));
  });
});

describe("fichiers compressés servis", () => {
  let serveur: http.Server;
  beforeAll(async () => {
    const dossier = construction();
    compresser(dossier);
    class Serveur extends http.Server {}
    fichiersCompresses({ Server: Serveur }, dossier);
    serveur = new Serveur((req, res) => res.end(req.url));
    await new Promise<void>((r) => serveur.listen(0, "127.0.0.1", r));
  });
  afterAll(() => new Promise((r) => serveur.close(r)));

  const demander = (url: string, headers: Record<string, string>) =>
    new Promise<{ servi: string; h: http.IncomingHttpHeaders }>((ok) =>
      http.get({ port: (serveur.address() as AddressInfo).port, host: "127.0.0.1", path: url, headers }, (r) => {
        let servi = "";
        r.on("data", (d) => (servi += d));
        r.on("end", () => ok({ servi, h: r.headers }));
      }),
    );
  const A = "/_next/static/chunks/a.js";

  it("un navigateur qui lit le Brotli reçoit le jumeau, avec son vrai type", async () => {
    const { servi, h } = await demander(`${A}?v=1`, { "accept-encoding": "gzip, deflate, br, zstd" });
    expect(servi).toBe(`${A}.br?v=1`);
    expect(h).toMatchObject({
      "content-encoding": "br",
      "content-type": "application/javascript; charset=UTF-8",
      vary: "Accept-Encoding",
    });
    const css = await demander("/_next/static/chunks/a.css", { "accept-encoding": "br" });
    expect(css.h["content-type"]).toBe("text/css; charset=UTF-8");
  });

  it.each([
    ["sans Brotli", A, { "accept-encoding": "gzip" }],
    ["sans rien annoncer", A, {}],
    ["Brotli refusé", A, { "accept-encoding": "br;q=0, gzip" }],
    ["morceau de fichier", A, { "accept-encoding": "br", range: "bytes=0-10" }],
    ["fichier sans jumeau", "/_next/static/chunks/petit.js", { "accept-encoding": "br" }],
    ["fichier inconnu", "/_next/static/chunks/absent.js", { "accept-encoding": "br" }],
    ["page", "/planning", { "accept-encoding": "br" }],
  ] as [string, string, Record<string, string>][])("%s : le fichier d'origine", async (_cas, url, headers) => {
    const { servi, h } = await demander(url, headers);
    expect(servi).toBe(url);
    expect(h["content-encoding"]).toBeUndefined();
  });
});

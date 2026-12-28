import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

const { arretSansAttente } = createRequire(import.meta.url)("../../scripts/cluster-server.cjs") as {
  arretSansAttente: (http: unknown) => void;
};

/**
 * C10-122 : pendant une mise en ligne, tout le monde attend la fin de l'ancienne version. Elle finit les pages en cours et ne
 * reste pas ouverte pour une connexion que le relais garde sous la main.
 */
describe("arrêt du serveur", () => {
  it("finit la page en cours, puis s'arrête sans attendre la connexion gardée ouverte", async () => {
    class Serveur extends http.Server {}
    arretSansAttente({ Server: Serveur });
    let finir!: () => void;
    const s = new Serveur((_req, res) => {
      res.write("début ");
      finir = () => res.end("fin");
    });
    s.keepAliveTimeout = 60_000;
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const relais = new http.Agent({ keepAlive: true });
    const page = await new Promise<http.IncomingMessage>((r) =>
      http.get({ port: (s.address() as AddressInfo).port, host: "127.0.0.1", agent: relais }, r),
    );
    let recu = "";
    page.on("data", (d) => (recu += d));
    const lue = new Promise((r) => page.on("end", r));

    let arrete = false;
    const arret = new Promise<void>((r) => s.close(() => ((arrete = true), r())));
    await new Promise((r) => setTimeout(r, 200));
    expect(arrete, "une page en cours n'est pas coupée").toBe(false);
    finir();
    await lue;
    expect(recu).toBe("début fin");
    // Sans la coupure, la connexion resterait ouverte 60 s et l'essai dépasserait son temps.
    await arret;
    relais.destroy();
  });

  it("chaque copie du serveur l'applique avant de démarrer", async () => {
    const { readFileSync } = await import("node:fs");
    const code = readFileSync("scripts/cluster-server.cjs", "utf8");
    const demarrage = code.slice(code.indexOf("!cluster.isPrimary) {"));
    expect(demarrage.indexOf('arretSansAttente(require("node:http"))')).toBeGreaterThan(0);
    expect(demarrage.indexOf('arretSansAttente(require("node:http"))')).toBeLessThan(demarrage.indexOf('"server.js"'));
  });
});

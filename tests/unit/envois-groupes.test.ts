import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { createGzip, gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

const { envoisGroupes } = createRequire(import.meta.url)("../../scripts/cluster-server.cjs") as {
  envoisGroupes: (http: unknown, pause?: number) => void;
};
type Reponse = http.ServerResponse & { flush?: () => void };

/** C10-170 : la compression vidée après chaque petit bout de page faisait recevoir jusqu'à six fois trop d'octets. */
describe("pages envoyées en peu de morceaux", () => {
  let serveur: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (serveur ? serveur.close(() => r()) : r())));

  /** Serveur dont les réponses passent par `envoisGroupes`, sans toucher à celles des autres essais. */
  async function ouvrir(page: (res: Reponse, gzip: ReturnType<typeof createGzip>) => void, pause?: number) {
    class Rep extends http.ServerResponse {}
    if (pause !== undefined) envoisGroupes({ ServerResponse: Rep }, pause);
    serveur = http.createServer({ ServerResponse: Rep as typeof http.ServerResponse }, (_q, res: Reponse) => {
      const gzip = createGzip();
      gzip.pipe(res);
      // Comme la compression de Next : `flush` posé sur chaque réponse.
      res.flush = () => gzip.flush();
      page(res, gzip);
    });
    await new Promise<void>((r) => serveur!.listen(0, "127.0.0.1", r));
    const morceaux: { a: number; d: Buffer }[] = [];
    const t0 = performance.now();
    await new Promise<void>((r) =>
      http.get({ port: (serveur!.address() as AddressInfo).port, host: "127.0.0.1", agent: false }, (m) => {
        m.on("data", (d: Buffer) => morceaux.push({ a: performance.now() - t0, d }));
        m.on("end", r);
      }),
    );
    return { morceaux, recu: Buffer.concat(morceaux.map((m) => m.d)) };
  }
  const lignes = Array.from({ length: 400 }, (_, i) => `{"salarie":"Personne ${i}","poste":"Service en salle"}\n`);
  const enchainer = (res: Reponse, gzip: ReturnType<typeof createGzip>) => {
    for (const l of lignes) {
      gzip.write(l);
      res.flush!();
    }
    gzip.end();
  };

  it("même page, presque aussi légère que compressée d'un bloc", async () => {
    const avant = await ouvrir(enchainer);
    await new Promise<void>((r) => serveur!.close(() => r()));
    const apres = await ouvrir(enchainer, 50);
    expect(gunzipSync(apres.recu).toString()).toBe(lignes.join(""));
    expect(gunzipSync(avant.recu).toString()).toBe(lignes.join(""));
    expect(apres.recu.length).toBeLessThan(avant.recu.length / 2);
    expect(apres.recu.length).toBeLessThan(gzipSync(lignes.join("")).length * 1.2);
  });

  it("le début part tout de suite et la suite n'attend pas la fin d'une page longue", async () => {
    const { morceaux, recu } = await ouvrir((res, gzip) => {
      gzip.write("début ");
      res.flush!();
      setTimeout(() => {
        gzip.write("milieu ");
        res.flush!();
        gzip.write("encore ");
        res.flush!();
      }, 10);
      setTimeout(() => gzip.end("fin"), 1500);
    }, 50);
    expect(gunzipSync(recu).toString()).toBe("début milieu encore fin");
    // Le début (et l'en-tête du gzip), le milieu, puis la fin : le milieu est arrivé bien avant la fin.
    expect(morceaux[0]!.a).toBeLessThan(700);
    const avantLaFin = morceaux.filter((m) => m.a < 1300);
    expect(avantLaFin.length).toBeGreaterThanOrEqual(2);
    expect(avantLaFin.length).toBeLessThan(morceaux.length);
  });

  it("une réponse sans compression n'a pas de `flush`, une page fermée ne laisse rien en attente", async () => {
    class Rep extends http.ServerResponse {}
    envoisGroupes({ ServerResponse: Rep }, 20);
    const res = new Rep(new http.IncomingMessage(null as never)) as Reponse;
    expect(typeof res.flush).toBe("undefined");
    let vides = 0;
    res.flush = () => void vides++;
    res.flush();
    res.flush();
    expect(vides).toBe(1);
    res.emit("close");
    await new Promise((r) => setTimeout(r, 60));
    expect(vides).toBe(1);
  });

  it("chaque copie du serveur l'applique avant de démarrer", async () => {
    const { readFileSync } = await import("node:fs");
    const code = readFileSync("scripts/cluster-server.cjs", "utf8");
    const demarrage = code.slice(code.indexOf("!cluster.isPrimary) {"));
    const pose = demarrage.indexOf('envoisGroupes(require("node:http"))');
    expect(pose).toBeGreaterThan(0);
    expect(pose).toBeLessThan(demarrage.indexOf('"server.js"'));
  });
});

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReponseTropLourdeError, appelExterne, reponseBornee } from "@/lib/http/appel-externe";

/** Fichiers qui appellent `fetch` directement, avec la raison. */
const PERMIS: Record<string, string> = {
  "src/lib/http/appel-externe.ts": "la limite elle-même",
  "src/lib/monitoring/sentry.ts": "réponse abandonnée sans être lue",
  "src/lib/services/platform/supervision.ts": "réponse jamais lue",
  "src/lib/services/marketing/review-photos.ts": "photo lue par morceaux, avec sa propre limite",
  "src/lib/services/purchasing/price-list-inbox-traitement.ts": "lecture de la boîte aux lettres, pas une adresse web",
  "src/lib/services/core/mail-retours.ts": "lecture de la boîte aux lettres, pas une adresse web",
  "src/lib/storage/file-store.ts": "fichiers d'ALTAIR, déjà limités à l'envoi",
};
/** Code du navigateur : il n'appelle qu'ALTAIR. */
const NAVIGATEUR = /^src\/lib\/(?:web|pwa|react|haccp\/heure-serveur)/;

describe("réponse d'un service extérieur (C13-157)", () => {
  let serveur: Server, base: string;
  const Mo = Buffer.alloc(1024 * 1024, 0x20);
  beforeAll(async () => {
    serveur = createServer((req, res) => {
      if (req.url === "/ok") return void res.setHeader("x-essai", "1").end('{"a":1}');
      if (req.url === "/vide") return void res.writeHead(204).end();
      if (req.url === "/gz") return void res.setHeader("content-encoding", "gzip").end(gzipSync(Buffer.alloc(60e6)));
      // Sans fin : seule la limite arrête la lecture.
      const envoyer = () => {
        while (!res.destroyed && res.write(Mo));
      };
      res.on("drain", envoyer);
      envoyer();
    });
    await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    serveur.closeAllConnections();
    serveur.close();
  });

  it("rend une réponse ordinaire telle quelle", async () => {
    const r = await appelExterne(`${base}/ok`);
    expect([r.status, r.ok, r.headers.get("x-essai"), await r.json()]).toEqual([200, true, "1", { a: 1 }]);
    expect((await appelExterne(`${base}/vide`)).status).toBe(204);
  });
  it("arrête une réponse sans fin, et une petite réponse compressée qui devient énorme", async () => {
    await expect((await appelExterne(`${base}/sans-fin`)).text()).rejects.toThrow(ReponseTropLourdeError);
    await expect((await appelExterne(`${base}/gz`)).arrayBuffer()).rejects.toThrow(ReponseTropLourdeError);
  });
  it("retire le caractère nul d'un JSON reçu, et rien d'autre (C13-229)", async () => {
    const json = { headers: { "content-type": "application/json" } };
    const recu = String.raw`{"a":"Lé\u0000a\u0000\u0000","b":"\ud83d\ude00","c":"\\u0000","d":"\\\u0000x"}`;
    const attendu = { a: "Léa", b: "😀", c: String.raw`\u0000`, d: String.raw`\x` };
    expect(await reponseBornee(new Response(recu, json)).json()).toEqual(attendu);
    expect(JSON.parse(await reponseBornee(new Response(recu, json)).text())).toEqual(attendu);
    // Une photo garde ses octets nuls.
    expect((await reponseBornee(new Response(new Uint8Array([1, 0, 2]))).arrayBuffer()).byteLength).toBe(3);
  });
  it("compte juste à la limite", async () => {
    expect((await reponseBornee(new Response("12345"), 5).text()).length).toBe(5);
    await expect(reponseBornee(new Response("123456"), 5).text()).rejects.toThrow(/trop lourde/);
  });

  it("les services n'appellent jamais fetch sans limite", () => {
    const seuls = readdirSync("src/lib", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => path.posix.join("src/lib", f.replaceAll("\\", "/")))
      .filter((f) => !PERMIS[f] && !NAVIGATEUR.test(f))
      .filter((f) => {
        const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        return /(?<![\w.])fetch\(|(?<!typeof )(?:=|\?\?|:) fetch\b/.test(code);
      });
    expect(seuls, "utilisez appelExterne (src/lib/http/appel-externe.ts)").toEqual([]);
  });
});

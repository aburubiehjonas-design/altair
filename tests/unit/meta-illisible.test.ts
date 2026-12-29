/** Audit 360°, chantier 04, tours 154-156 (C04-413, C04-414) : une réponse incomplète de Meta ne vaut jamais « rien ». Aucun réseau. */
import { describe, expect, it } from "vitest";
import {
  facebookStats,
  instagramStats,
  listComments,
  listMetaAdAccounts,
  listMetaPages,
  MetaError,
  readMetaAdDays,
  readPageRatings,
  updatePageInfo,
  verifyPage,
  type MetaFetcher,
} from "@/lib/social/meta";

const conn = { token: "EAAfictif", pageId: "123456", igUserId: "987654" };
const rend =
  (texte: string): MetaFetcher =>
  async () => ({ status: 200, text: async () => texte });
const lectures: [string, (f: MetaFetcher) => Promise<unknown>][] = [
  ["dépenses", (f) => readMetaAdDays("t", "act_123456", "2026-12-01", "2026-12-29", f)],
  ["commentaires", (f) => listComments(conn, "instagram", "111222333", "test", f)],
  ["avis de la page", (f) => readPageRatings(conn, f)],
  ["statistiques Instagram", (f) => instagramStats(conn, "111222333", f)],
  ["comptes publicitaires", (f) => listMetaAdAccounts("t", f)],
  ["pages", (f) => listMetaPages("t", f)],
];

describe("réponse illisible de Meta", () => {
  // Vide, coupée, page d'un relais, liste absente.
  for (const texte of ["", '{"data":[{"id"', "<html>Bad gateway</html>", "null", "{}"])
    it.each(lectures)(`${JSON.stringify(texte)} : %s, nouvel essai et non « aucun »`, async (_nom, lire) => {
      const e = await lire(rend(texte)).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(MetaError);
      expect(e).toMatchObject({ retryable: true, revoked: false });
    });

  it("page ou publication illisible : ni nom inventé, ni zéro partage", async () => {
    await expect(verifyPage("t", "123456", rend("<html>"))).rejects.toThrow("illisible");
    await expect(facebookStats(conn, "123456_789", rend(""))).rejects.toThrow("illisible");
  });

  it("une liste vide reste une vraie réponse", async () => {
    for (const [, lire] of lectures) await expect(lire(rend('{"data":[]}'))).resolves.toBeDefined();
  });

  it("un geste accepté n'est pas dit en échec parce que sa réponse est vide", async () => {
    await expect(updatePageInfo(conn, { about: "Bistrot" }, rend('{"success":true}'))).resolves.toBeUndefined();
  });

  it("une dépense illisible n'est jamais comptée zéro", async () => {
    const jour = (spend: unknown) => rend(JSON.stringify({ data: [{ date_start: "2026-12-28", spend }] }));
    const lire = (f: MetaFetcher) => readMetaAdDays("t", "act_123456", "2026-12-01", "2026-12-29", f);
    await expect(lire(jour(undefined))).rejects.toThrow("dépense illisible");
    await expect(lire(jour("12,50"))).rejects.toThrow("dépense illisible");
    expect((await lire(jour("12.345")))[0]!.spend).toBe("12.345");
    expect((await lire(jour("0")))[0]!.spend).toBe("0");
  });
});

describe("listes de plus de 50 (C04-414)", () => {
  const pages =
    (total: number, element: (i: number) => object): MetaFetcher =>
    async (url) => {
      const debut = Number(new URL(url).searchParams.get("after") ?? "0");
      const fin = Math.min(debut + 50, total);
      return {
        status: 200,
        text: async () =>
          JSON.stringify({
            data: Array.from({ length: fin - debut }, (_, k) => element(debut + k)),
            paging: {
              cursors: { after: String(fin) },
              ...(fin < total ? { next: "https://graph.facebook.com/suite" } : {}),
            },
          }),
      };
    };

  it("tous les comptes publicitaires et toutes les pages sont proposés, 200 au plus", async () => {
    const compte = (i: number) => ({ id: `act_${1000 + i}`, name: `Compte ${i}`, currency: "EUR", account_status: 1 });
    expect(await listMetaAdAccounts("t", pages(63, compte))).toHaveLength(63);
    expect(await listMetaAdAccounts("t", pages(999, compte))).toHaveLength(200);
    const page = (i: number) => ({ id: String(100_000 + i), name: `Page ${i}`, access_token: `jeton-${i}` });
    expect((await listMetaPages("t", pages(63, page))).at(-1)!.name).toBe("Page 62");
  });
});

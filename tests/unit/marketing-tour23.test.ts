import { describe, expect, it } from "vitest";
import { reportLines, type MonthlyReport } from "@/lib/marketing/monthly-report";
import { accountStats, compareAccounts } from "@/lib/social/engagement";
import { ideaCaption } from "@/lib/social/insights";
import { COMMENT_PAGES, MetaError, listComments, readComments } from "@/lib/social/meta";

const conn = { token: "t", pageId: "100", igUserId: "200" };
const json = (body: unknown, status = 200) => ({ status, text: async () => JSON.stringify(body) });

describe("commentaires (tour 23)", () => {
  const page = (url: string, pages: number) => {
    const n = Number(new URL(url).searchParams.get("after") ?? 0);
    return json({
      data: [{ id: `178${n}1`, text: `Avis ${n}`, username: "lea", timestamp: "2026-12-20T10:00:00+0000" }],
      paging: { cursors: { after: String(n + 1) }, ...(n + 1 < pages ? { next: "https://suite" } : {}) },
    });
  };
  it("toutes les pages sont lues, jusqu'à la limite annoncée", async () => {
    const two = await readComments(conn, "instagram", "17800", null, async (u) => page(u, 2));
    expect(two.comments.map((c) => c.text)).toEqual(["Avis 0", "Avis 1"]);
    expect(two.more).toBe(false);
    const many = await readComments(conn, "instagram", "17800", null, async (u) => page(u, 99));
    expect(many.comments).toHaveLength(COMMENT_PAGES);
    expect(many.more).toBe(true);
  });
  it("une publication supprimée se distingue d'une panne", async () => {
    const fail = (code: number, sub?: number) =>
      listComments(conn, "instagram", "17800", null, async () =>
        json({ error: { message: "x", code, ...(sub ? { error_subcode: sub } : {}) } }, 400),
      ).catch((e: unknown) => e as MetaError);
    expect(await fail(100, 33)).toMatchObject({ gone: true });
    expect(await fail(100)).toMatchObject({ gone: false });
  });
});

describe("comparaison Instagram", () => {
  const acc = (username: string, likes: number | null, days: number) =>
    accountStats({
      username,
      followers: 1000,
      posts: 2,
      media: [
        { at: "2026-12-20T10:00:00Z", likes, comments: 2 },
        { at: new Date(Date.parse("2026-12-20T10:00:00Z") - days * 86_400_000).toISOString(), likes, comments: 2 },
      ],
    });
  it("« j'aime » cachés : pas de taux inventé ; le plus rapide donne le chiffre", () => {
    expect(acc("cache", null, 7).engagementPerThousand).toBeNull();
    expect(acc("ouvert", 10, 7).engagementPerThousand).toBe(12);
    const f = compareAccounts(acc("moi", 10, 14), [acc("a", 10, 7), acc("b", 10, 2)]);
    expect(f.join(" ")).toContain("@a, @b publient plus souvent que vous (jusqu'à 3,5 par semaine contre 0,5)");
  });
});

it("légendes proposées : « au Bistrot », jamais « chez Le Bistrot »", () => {
  expect(ideaCaption({ kind: "plat", dish: "Tartare" }, "Le Bistrot")).toContain("demandés au Bistrot.");
  expect(ideaCaption({ kind: "avis", text: "Très bon" }, "Les Halles")).toContain("à très vite aux Halles.");
  expect(ideaCaption({ kind: "moment", hint: "Fête." }, "Brasserie Martin")).toContain("à Brasserie Martin.");
});

it("rapport du mois en cours : pas de baisse annoncée face à un mois entier", () => {
  const r = (ongoing: boolean): MonthlyReport => ({
    establishment: "Exemple",
    month: "2026-12",
    ongoing,
    reviews: { count: 4, previous: 20, average: "4.5", replied: 1, low: 0, complete: true },
    fiche: null,
    ficheMissing: false,
    social: null,
    customers: null,
  });
  expect(reportLines(r(true))[0]!.lines[0]).toBe("4 avis reçus (mois d'avant, en entier : 20)");
  expect(reportLines(r(false))[0]!.lines[0]).toBe("4 avis reçus (-80 % par rapport au mois d'avant, 20)");
});

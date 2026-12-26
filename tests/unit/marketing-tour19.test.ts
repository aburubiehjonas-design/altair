import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { readFileSync } from "node:fs";
import { MetaError, listComments, publishFacebook, type MetaFetcher } from "@/lib/social/meta";
import { reportLines, type MonthlyReport } from "@/lib/marketing/monthly-report";

// Audit 360° Marketing, tour 19 : lectures ratées annoncées, commentaires du restaurant, publication jamais doublée.
const conn = { token: "T", pageId: "111", igUserId: "17841" };
const reply =
  (status: number, body: unknown): MetaFetcher =>
  async () => ({ status, text: async () => JSON.stringify(body) });

describe("Meta", () => {
  it("« erreur inconnue » à la mise en ligne : jamais rejouée toute seule", async () => {
    const e = await publishFacebook(
      conn,
      ["u"],
      "c",
      "post",
      reply(500, { error: { message: "An unknown error occurred", code: 1 } }),
    ).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MetaError);
    expect((e as MetaError).retryable).toBe(false);
    expect((e as MetaError).message).toMatch(/peut-être déjà en ligne/);
  });

  it("les commentaires du restaurant sous sa propre publication n'attendent pas de réponse", async () => {
    const at = "2026-12-20T10:00:00+0000";
    const ig = await listComments(
      conn,
      "instagram",
      "17900000000001",
      "Mon_Bistrot",
      reply(200, {
        data: [
          { id: "1781", text: "#bistrot #paris", username: "mon_bistrot", timestamp: at },
          { id: "1782", text: "Miam", username: "lea", timestamp: at },
        ],
      }),
    );
    expect(ig.map((c) => c.author)).toEqual(["lea"]);
    let url = "";
    const fb = await listComments(conn, "facebook", "111_42", null, async (u) => {
      url = u;
      return {
        status: 200,
        text: async () =>
          JSON.stringify({
            data: [
              { id: "42_1", message: "Réservez ici", from: { id: "111", name: "Mon Bistrot" }, created_time: at },
              { id: "42_2", message: "Super", from: { id: "9", name: "Léa" }, created_time: at },
            ],
          }),
      };
    });
    expect(fb.map((c) => c.author)).toEqual(["Léa"]);
    expect(new URL(url).searchParams.get("order")).toBe("reverse_chronological");
  });
});

it("rapport du mois : un mois trop ancien n'est pas annoncé « pas encore relevé »", () => {
  const base: MonthlyReport = {
    establishment: "X",
    month: "2025-01",
    reviews: null,
    fiche: null,
    ficheMissing: true,
    social: null,
    customers: null,
  };
  expect(reportLines(base)[0]!.lines[0]).toMatch(/pas encore relevé/);
  expect(reportLines({ ...base, ficheTooOld: true })[0]!.lines[0]).toMatch(/6 derniers mois/);
});

it("téléphone : comptes comparés en cartes, fiche client repliée", () => {
  expect(readFileSync("src/components/social/engagement-views.tsx", "utf8")).toMatch(/sm:hidden" data-compare-cards/);
  const page = lirePage("src/app/(app)/clients/[id]/page.tsx");
  expect(page).toMatch(/data-history-more/);
  expect(page.match(/<PhoneFold /g)).toHaveLength(3);
});

it("commentaires : pas de « Tout est répondu » après une lecture ratée ; rapport : le restaurant se change sans perdre le mois", () => {
  expect(readFileSync("src/components/social/engagement-views.tsx", "utf8")).toMatch(
    /\(r\.toAnswer > 0 \|\| !r\.error\) && \(\s*<Badge/,
  );
  expect(readFileSync("src/app/(app)/marketing-aujourdhui/rapport/page.tsx", "utf8")).toMatch(
    /keep=\{\{ mois: month \}\}/,
  );
});

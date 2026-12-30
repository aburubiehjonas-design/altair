import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Historique } from "@/app/(app)/clients/[id]/historique";
import { localScore } from "@/lib/seo/keyword-plan";

/** Audit 360°, chantier 04, tours 193 à 195 : pages pas encore reprises, regardées à l'œil. */
describe("ponctuation gardée avec son mot dans les phrases d'explication (C04-459)", () => {
  const texte = "Le lien « laisser un avis » : prêt ?";
  const attendu = "Le lien «\u00a0laisser un avis\u00a0»\u00a0: prêt\u00a0?";
  it("titre de carte, en-tête de page et page vide", () => {
    expect(renderToStaticMarkup(h(CardTitle, { hint: texte, children: "Titre" }))).toContain(attendu);
    expect(renderToStaticMarkup(h(PageHeader, { title: "Titre", description: texte, meta: texte }))).toMatch(
      new RegExp(`${attendu.replace("?", "\\?")}.*${attendu.replace("?", "\\?")}`),
    );
    expect(renderToStaticMarkup(h(EmptyState, { title: "Titre", children: texte }))).toContain(attendu);
  });
  it("un contenu composé reste tel quel", () => {
    const hint = h(Fragment, null, h("b", null, "Lien"), " : ici");
    expect(renderToStaticMarkup(h(CardTitle, { hint, children: "Titre" }))).toContain("<b>Lien</b> : ici");
  });
});

describe("historique d'un client (C04-460)", () => {
  it("l'heure s'écrit « 20 h 00 », comme dans les réservations", () => {
    const history = [
      { id: "r1", day: "2026-12-22", time: "20:00", covers: 2, tables: [], status: "terminee", source: "telephone" },
    ] as unknown as Parameters<typeof Historique>[0]["history"];
    const html = renderToStaticMarkup(h(Historique, { history, bookings: 1, resOpen: false }));
    expect(html).toContain("20 h 00");
    expect(html).not.toContain("20:00");
  });
});

describe("conseil du score SEO local (C04-458)", () => {
  it("ne cite pas un état que vos mots-clés n'ont plus", () => {
    const s = localScore({
      fiche: { earned: 1, total: 2 },
      keywords: { covered: 2, total: 4 },
      posts28: 0,
      reviews: { recent: 0, replied: 0 },
    });
    expect(s.parts.map((p) => p.advice).join(" ")).not.toContain("À travailler");
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { lirePage } from "../lire-page";

/** Audit 360°, chantier 06, tour 55 : un rappel mène à un repère qui existe vraiment dans la page (C06-169 à C06-171). */
const read = (f: string) => readFileSync(`src/${f}`, "utf8");
const PAGES = [
  "app/(app)/administratif/securite/page.tsx",
  "app/(app)/rh/duerp/page.tsx",
  "app/(app)/maintenance/pannes/[id]/page.tsx",
  "app/(app)/administratif/pannes/[id]/page.tsx",
  "app/(app)/administratif/documents/deposit-form.tsx",
  "app/(app)/administratif/affichage/page.tsx",
].map((f) => lirePage(`src/${f}`));

describe("repères des rappels de sécurité et d'entretien", () => {
  it("chaque repère cité par un rappel est posé dans une page", () => {
    const cited = ["administratif-securite", "administratif-entretien"].flatMap((f) =>
      [...read(`lib/services/administratif/${f}.ts`).matchAll(/#([a-z][a-z-]+)[`"]/g)].map((m) => m[1]!),
    );
    expect(new Set(cited)).toEqual(
      new Set([
        "a-declarer",
        "a-faire",
        "noter",
        "actions",
        "publier",
        "devis",
        "equipements",
        "facture",
        "interventions",
        "deposer",
        "formations",
        "moyens",
        "affiche-incendie",
      ]),
    );
    expect(
      [...new Set(cited)].filter(
        (id) =>
          !PAGES.some((p) => p.includes(`id="${id}"`) || (id.startsWith("affiche-") && p.includes("id={`affiche-${"))),
      ),
    ).toEqual([]);
  });

  it("un bouton répété à chaque ligne nomme la ligne pour le lecteur d'écran (C06-172)", () => {
    for (const f of ["administratif/securite/row-forms.tsx", "rh/duerp/risk-forms.tsx"]) {
      const openers = read(`app/(app)/${f}`).split("<LazyDetails").slice(1);
      const muets = openers.filter(
        (o) => /^[^>]*summary="/.test(o) && !/summaryLabel=/.test(o.slice(0, o.indexOf("{() =>"))),
      );
      expect(muets, f).toEqual([]);
    }
  });
});

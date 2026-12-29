import { describe, expect, it } from "vitest";
import { SALARIE_ANSWERS, SALARIE_GUIDES, guidesFor, quotedLabels, searchHelp } from "@/lib/help";
import { buttonHere } from "@/lib/help/boutons";

const GERANT = guidesFor({ can: () => true, open: () => true });
const ask = (q: string) => searchHelp(q, GERANT);

describe("tour 210 : « à quoi sert ce bouton ? »", () => {
  it.each(["à quoi sert le bouton X", "je ne trouve pas le bouton X", "on me dit d'appuyer sur X mais je ne vois pas"])(
    "%s : chaque mot cité par un guide mène à un guide qui s'en sert",
    (phrase) => {
      const lost: string[] = [];
      for (const [guides, answers] of [
        [GERANT, undefined],
        [SALARIE_GUIDES, SALARIE_ANSWERS],
      ] as const)
        for (const label of new Set(guides.flatMap((g) => g.steps.flatMap(quotedLabels)))) {
          const hits = searchHelp(phrase.replace("X", label), guides, 3, answers);
          const first = hits.button?.uses[0];
          if (
            !first ||
            ![...first.guide.steps, first.guide.tip ?? ""].some((s) =>
              s.toLowerCase().includes(hits.button!.label.toLowerCase()),
            )
          )
            lost.push(label);
        }
      // « ± » et « … » ne se tapent pas ; « Annuler » et les couleurs ont leur propre réponse.
      expect(lost.filter((l) => /[a-z]{2}/i.test(l) && !/^(?:annuler|gris|vert|rouge|bleu)$/i.test(l))).toEqual([]);
    },
    60_000,
  );

  it.each([
    ["sur le planning il y a un bouton Publier ça sert à quoi", "publier-le-planning"],
    ["on me demande de cliquer sur Distribuer", "distribuer-les-bulletins"],
    ["c'est quoi le bouton « Dupliquer la semaine précédente »", "faire-le-planning"],
  ])("« %s » → %s", (q, slug) => {
    expect(ask(q).button?.uses[0]!.guide.slug).toBe(slug);
  });

  it("donne l'étape où toucher le bouton, et sait qu'il est gris", () => {
    const { button } = ask("le bouton Distribuer est gris");
    expect(button?.grey).toBe(true);
    const { guide, step } = button!.uses[0]!;
    expect(guide.steps[step - 1]).toContain("« Distribuer »");
    expect(ask("où est le bouton Distribuer").button?.grey).toBe(false);
  });

  it.each([
    "où sont mes factures",
    "je trouve pas mes factures",
    "c'est quoi le ticket moyen",
    "j'ai appuyé sur le bouton supprimer par erreur",
    "j'ai perdu un bouton de chemise",
    "le bouton du four est cassé",
    "j'ai pas reçu la commande",
    "il manque des articles",
    "où est le bouton réserver de google",
    "le bouton est gris",
  ])("« %s » n'est pas pris pour un nom de bouton", (q) => {
    expect(ask(q).button).toBeUndefined();
  });

  it("un bouton présent partout : la page nommée, ou celle d'où l'on vient, passe devant", () => {
    const all = ask("à quoi sert le bouton Valider");
    expect(all.button!.uses.length).toBeGreaterThan(5);
    expect(all.button!.vague).toBe(true);
    const named = ask("le bouton valider marche pas dans l'inventaire").button!;
    expect(named.here).toBe(true);
    expect(named.uses[0]!.guide.title).toMatch(/inventaire/i);
    const target = all.button!.uses.at(-1)!.guide;
    const from = buttonHere(all, `${target.href.split("?")[0]}?x=1`);
    expect(from.button!.here).toBe(true);
    expect(from.guides[0]!.href.split("?")[0]).toBe(target.href.split("?")[0]);
    expect(buttonHere(all, "/page-inconnue")).toBe(all);
  });
});

import { describe, expect, it } from "vitest";
import { HELP_AREAS, HELP_GUIDES, SALARIE_ANSWERS, SALARIE_GUIDES, guidesFor, searchHelp } from "@/lib/help";
import { themesOf } from "@/lib/help/themes";

const guidesOfArea = (code: string) => HELP_GUIDES.filter((g) => g.area === code);
const themeOf = (area: Parameters<typeof themesOf>[0], slug: string) =>
  themesOf(area, guidesOfArea(area)).find((t) => t.guides.some((g) => g.slug === slug))?.title;

describe("guides rangés par thème (tour 94)", () => {
  it("chaque guide reste, une seule fois, dans chaque module et pour le salarié", () => {
    for (const code of [...HELP_AREAS.map((a) => a.code), "salarie" as const]) {
      const slugs = themesOf(code, guidesOfArea(code)).flatMap((t) => t.guides.map((g) => g.slug));
      expect([...slugs].sort(), code).toEqual(
        guidesOfArea(code)
          .map((g) => g.slug)
          .sort(),
      );
    }
  });

  it("aucune liste de plus de trente titres sans titre de section, aucun thème d'un seul guide", () => {
    for (const { code } of HELP_AREAS)
      for (const t of themesOf(code, guidesOfArea(code))) {
        expect(t.guides.length, `${code} : ${t.title}`).toBeLessThanOrEqual(30);
        if (t.title) expect(t.guides.length, `${code} : ${t.title}`).toBeGreaterThan(1);
      }
  });

  it("met chaque geste là où on le cherche", () => {
    expect(themeOf("salarie", "trouver-ma-fiche-de-paie")).toBe("Ma paie et mes papiers");
    expect(themeOf("salarie", "enregistrer-ma-signature")).toBe("Ma paie et mes papiers");
    expect(themeOf("salarie", "pointer-avec-mon-telephone")).toBe("Mes horaires et mon travail");
    expect(themeOf("salarie", "changer-mon-mot-de-passe")).toBe("Mon compte et mon téléphone");
    expect(themeOf("rh", "corriger-un-pointage")).toBe("Les pointages et les heures");
    expect(themeOf("achats", "passer-une-commande")).toBe("Commander et recevoir");
  });

  it("la fermeture du compte vient en dernier", () => {
    expect(themesOf("salarie", SALARIE_GUIDES).at(-1)?.guides.at(-1)?.slug).toBe("supprimer-mon-compte");
  });

  it("une courte liste reste sans titres, une liste vide n'affiche rien", () => {
    expect(themesOf("salarie", SALARIE_GUIDES.slice(0, 4))).toEqual([
      { title: null, guides: SALARIE_GUIDES.slice(0, 4) },
    ]);
    expect(themesOf("salarie", [])).toEqual([]);
  });
});

describe("aide : questions du tour 95", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  it.each([
    ["le contrat de Léa se termine bientôt", "faire-un-avenant"],
    ["qui était en retard cette semaine", "voir-la-feuille-de-presence"],
    ["le livreur a laissé la moitié de la commande", "recevoir-une-livraison"],
    ["un cuisinier a glissé dans la chambre froide", "declarer-un-accident-du-travail"],
  ])("« %s »", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));

  it.each([
    ["j'ai glissé et j'ai mal au dos", "Prévenez votre responsable"],
    ["j'ai trébuché sur une caisse", "Prévenez votre responsable"],
    ["mon patron n'a pas répondu à ma demande", "Une demande reste « En attente »"],
    ["ma demande de congé est toujours en attente", "Une demande reste « En attente »"],
  ])("le salarié lit une réponse : « %s »", (q, text) =>
    expect(searchHelp(q, SALARIE_GUIDES, 4, SALARIE_ANSWERS).missing).toContain(text),
  );

  it("« j'ai glissé une erreur dans la commande » n'est pas un accident", () =>
    expect(searchHelp("j'ai glissé une erreur dans la commande", manager).guides[0]?.slug).not.toBe(
      "declarer-un-accident-du-travail",
    ));
});

describe("aide : questions du tour 98", () => {
  const manager = guidesFor({ can: () => true, open: () => true });

  it.each([
    ["renvoyer un salarié", "enregistrer-un-depart"],
    ["comment on remplit le cahier d'hygiène", "relever-les-temperatures"],
    ["je veux le total des ventes de l'année dernière", "demander-un-chiffre"],
    ["renvoyer la marchandise", "demander-un-avoir"],
  ])("« %s »", (q, slug) => expect(searchHelp(q, manager).guides[0]?.slug).toBe(slug));

  it.each([
    ["je peux pas venir ce soir", "prevenir-dun-retard"],
    ["il manque des heures sur ma paye", "voir-mes-heures"],
    ["où est mon contrat", "voir-mon-contrat"],
    ["j'ai eu un bébé", "demander-une-absence"],
    ["me déconnecter", "me-deconnecter"],
  ])("salarié : « %s »", (q, slug) =>
    expect(searchHelp(q, SALARIE_GUIDES, 4, SALARIE_ANSWERS).guides[0]?.slug).toBe(slug),
  );

  it("un salarié déconnecté chaque jour apprend que l'application le garde connecté", () =>
    expect(
      searchHelp("l'appli me demande de me reconnecter tout le temps", SALARIE_GUIDES, 4, SALARIE_ANSWERS).missing,
    ).toContain("Dans l'application Planning"));
});

import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { type Before, BEFORE_ACTING, beforeActing, MY_BEFORE_ACTING } from "@/lib/help/avant";
import { phrasesOf } from "@/lib/help/guide-phrases";

const GERANT = guidesFor({ can: () => true, open: () => true });
const gerant = (q: string) => searchHelp(q, GERANT);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);

describe("tour 219 : l'aide répond avant que la personne touche un bouton", () => {
  it.each([
    ["si je supprime un salarié est-ce que je perds ses fiches de paie", /pas perdus/, "enregistrer-un-depart"],
    ["est ce que mon équipe est prévenue quand je publie", /prévenu et voit/, "publier-le-planning"],
    ["est-ce que les serveurs voient mes prix d'achat", /son accès permet/, "changer-les-acces-dun-collegue"],
    ["si je valide la commande est-ce qu'elle part tout de suite", /^Oui, si le bouton/, "passer-une-commande"],
    ["est-ce que je peux annuler une commande déjà envoyée", /appelez-le/, "annuler-une-commande"],
    [
      "est-ce que le client est prévenu si j'annule sa réservation",
      /^Oui, par e-mail/,
      "changer-ou-annuler-une-reservation",
    ],
    ["si je change le prix dans altair est-ce que ça change la caisse", /^Non/, "changer-le-prix-dun-plat"],
    ["est-ce que altair peut payer mes factures tout seul", /jamais de virement/, "voir-les-factures-a-payer"],
    ["si je verrouille le mois de paie je peux revenir", /^Oui/, "verrouiller-le-mois-de-paie"],
    ["si je valide l'inventaire je peux encore le changer", /^Non/, "corriger-un-inventaire-valide"],
    ["si je coupe internet est-ce que je perds mon travail", /retour du réseau/, "travailler-sans-wifi"],
    ["est-ce que je peux m'entraîner sans rien envoyer", /pas de mode d'essai/, undefined],
    ["j'ai peur de tout casser", /nom du bouton/, "savoir-qui-a-fait-un-changement"],
  ])("responsable : « %s »", (q, answer, guide) => {
    const hits = gerant(q);
    expect(hits.missing).toMatch(answer);
    expect(hits.guides[0]?.slug).toBe(guide);
  });

  it.each([
    ["est-ce que mon patron voit où je suis", /jamais l'endroit/],
    ["est-ce que mes collègues voient mon arrêt maladie", /^Non/],
    ["est-ce que mes collègues voient mon numéro", /^Non/],
    ["est-ce que mon patron est prévenu si je suis en retard", /^Oui/],
    ["si je signe est-ce que je peux revenir en arrière", /ne s'enlève pas/],
    ["si je supprime l'application est-ce que je perds mes fiches de paie", /^Non/],
    ["si je pointe par erreur qu'est-ce qui se passe", /pas grave/],
  ])("salarié : « %s »", (q, answer) => {
    expect(salarie(q).missing).toMatch(answer);
  });

  it.each([
    "comment annuler une commande",
    "est-ce que je peux supprimer un salarié",
    "est-ce que je peux refuser un congé",
    "si un salarié est malade je fais quoi",
    "si je veux changer mon mot de passe",
    "si le frigo tombe en panne qu'est-ce qui se passe",
  ])("« %s » demande le geste, pas la suite", (q) => {
    expect(beforeActing(q)).toBeNull();
  });

  it("une question connue de l'aide garde son guide", () => {
    const lost = (guides: typeof SALARIE_GUIDES, list: readonly Before[]) =>
      guides.flatMap((g) =>
        phrasesOf(g.slug).filter((p) => {
          const b = beforeActing(p, list);
          return b && b.guide !== g.slug;
        }),
      );
    expect(lost(GERANT, BEFORE_ACTING)).toEqual([]);
    expect(lost(SALARIE_GUIDES, MY_BEFORE_ACTING)).toEqual([]);
  });

  it("chaque réponse est courte et propose un guide qui existe", () => {
    const bad = (guides: readonly { slug: string }[], list: readonly Before[]) =>
      list.filter(
        (b) => b.text.length > 260 || /—/.test(b.text) || (b.guide && !guides.some((g) => g.slug === b.guide)),
      );
    expect(bad(GERANT, BEFORE_ACTING).map((b) => b.text)).toEqual([]);
    expect(bad(SALARIE_GUIDES, MY_BEFORE_ACTING).map((b) => b.text)).toEqual([]);
  });
});

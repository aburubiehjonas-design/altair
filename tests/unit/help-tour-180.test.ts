import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const gerant = guidesFor({ can: () => true, open: () => true });
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

describe("aide : une piqûre de seringue (CA17-11)", () => {
  it.each([
    "un client m'a piqué avec une seringue",
    "je me suis piqué avec une aiguille dans les toilettes",
    "le plongeur a marché sur une seringue",
  ])("« %s » : les gestes et le 15", (q) => {
    expect(helpEmergency(q)?.title).toBe("Une piqûre de seringue ou d'aiguille");
    expect(helpEmergency(q)?.numbers).toContain("15");
  });
  it.each([
    "l'aiguille de la balance ne bouge plus",
    "piquer la viande avec une aiguille",
    "une guêpe m'a piqué au doigt",
  ])("« %s » : autre chose", (q) => expect(helpEmergency(q)?.title ?? "").not.toContain("seringue"));
});

describe("aide : questions courtes d'un débutant (tour 180)", () => {
  it.each([
    ["je n'en peux plus", "3114"],
    ["je suis nul en informatique", "avec vos mots"],
    ["c'est trop compliqué pour moi", "avec vos mots"],
    ["je dois faire quoi", "avec vos mots"],
    ["la page est vide", "première saisie"],
    ["je dois faire quoi aujourd'hui", "« À faire »"],
    ["qu'est-ce qui est urgent", "« À faire »"],
    ["est-ce que c'est enregistré", "rechargez la page"],
    ["c'est obligatoire le haccp", "pour tout restaurant"],
    ["traduire la facture en anglais", "ne traduit pas"],
  ])("gérant : « %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));
  it.each([
    ["je n'en peux plus", "3114"],
    ["ça marche pas", "rouvrez-la"],
    ["la page est vide", "rien publié"],
    ["est-ce que mon chef a vu ma demande", "en attente"],
    ["je sais pas lire", "voix haute"],
    ["je peux supprimer l'appli", "vos papiers restent"],
  ])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));
  it.each([
    ["comment on fait pour les congés", "poser-une-absence"],
    ["où je vois le bénéfice", "savoir-si-je-gagne-de-largent"],
    ["je n'utilise pas le stock", "afficher-ou-masquer-un-module"],
    ["erreur", "comprendre-un-message-derreur"],
  ])("gérant : « %s » → %s", (q, slug) =>
    expect(
      searchHelp(q, gerant)
        .guides.slice(0, 3)
        .map((g) => g.slug),
    ).toContain(slug),
  );
  it.each(["la commande est vide", "je n'en peux plus de ce fournisseur", "supprimer mon compte"])(
    "« %s » a un sujet : ses guides",
    (q) => expect(searchHelp(q, gerant).missing).toBeNull(),
  );
});

describe("aide : imprévus de la salle (tour 181)", () => {
  it.each([
    ["j'ai trouvé une seringue dans les toilettes", "Jamais à main nue"],
    ["un client fume dans les toilettes", "aller dehors"],
    ["j'ai peur d'un client", "17"],
    ["on reçoit des coups de fil malveillants", "raccrochez"],
    ["quelqu'un filme mon restaurant", "refuser qu'on filme"],
    ["la police est là", "la raison de leur venue"],
    ["un journaliste veut une interview", "Rien ne vous oblige"],
    ["il neige personne ne peut venir", "qui peut venir"],
    ["manifestation devant le restaurant", "terrasse"],
  ])("gérant : « %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));
  it.each([
    ["j'ai trouvé une seringue", "Jamais à main nue"],
    ["mon collègue sent l'alcool", "responsable tout de suite"],
    ["on me demande de mentir", "Vous pouvez refuser"],
  ])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));
  it("la friteuse qui fume reste une urgence", () => expect(helpEmergency("la friteuse fume")).not.toBeNull());
});

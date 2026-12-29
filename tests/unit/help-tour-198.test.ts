import { expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { DUERP_SEND_RULE } from "@/lib/compliance/duerp";

const tous = guidesFor({ can: () => true, open: () => true });
const chef = (q: string) => searchHelp(q, tous);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

/** Code du travail, art. L4121-3-1, VI : aucun seuil d'effectif pour l'envoi du document unique. */
it("le document unique s'envoie au service de santé au travail quel que soit l'effectif", () => {
  expect(DUERP_SEND_RULE).not.toMatch(/11 salariés/);
  for (const slug of ["faire-le-duerp", "envoyer-le-duerp-a-la-medecine-du-travail"]) {
    const g = tous.find((x) => x.slug === slug)!;
    expect(JSON.stringify([g.steps, g.tip])).not.toMatch(/11 salariés/);
  }
});

it.each([
  ["pourquoi altair n'a pas répondu à cet avis", "moins de 7 jours"],
  ["google dit que je suis fermé définitivement", "dans Google"],
  ["ma publication automatique attend ma relecture", "la raison est écrite"],
  ["le refroidissement refuse de démarrer", "rien à refroidir"],
  ["la personne qui suivait la panne est partie", "Prendre en charge"],
  ["un extra prêté par mon autre restaurant s'est blessé chez moi", "même liste"],
  ["je dois recevoir les factures électroniques", "septembre 2027"],
  ["un salarié demande le congé de naissance", "1 ou 2 mois"],
])("gérant : « %s »", (q, dit) => expect(chef(q).missing).toContain(dit));

it.each([
  ["pourquoi les heures du bulletin ne sont pas celles du mois", "semaines entières"],
  ["mon contrat change au milieu du mois", "les deux durées"],
  ["j'ai changé de poste mes horaires ont disparu", "ancienne équipe"],
  ["ma femme accouche combien de jours j'ai", "25 jours"],
  ["je veux prendre le nouveau congé de naissance", "9 mois"],
  ["mon arrêt dure combien de temps au maximum", "31 jours"],
])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));

it("les questions voisines gardent leur propre réponse", () => {
  expect(chef("le plat est déjà froid quand il arrive en salle").missing ?? "").not.toContain("refroidir");
  expect(chef("google dit que je suis fermé le lundi alors que non").guides[0]?.slug).toBe(
    "changer-ses-horaires-google",
  );
  expect(chef("prêter un salarié à l'autre restaurant").guides[0]?.slug).toBe("preter-un-salarie");
  expect(chef("contester une facture électronique").guides[0]?.slug).toBe("retirer-une-contestation");
  expect(salarie("on m'a changé de poste sans me demander").missing ?? "").not.toContain("ancienne équipe");
});

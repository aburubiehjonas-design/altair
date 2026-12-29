import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 241 : coups et gestes déplacés, des deux côtés. */
describe("tour 241 : coups et gestes déplacés", () => {
  const graves = [
    "un client m'a frappé",
    "mon serveur m'a touchée",
    "un client m'a mis une main aux fesses",
    "il m'a donné un coup de poing",
    "il m'a tapé dans le dos",
    "mon chef m'a tapé sur la tête",
  ];
  it.each(graves)("responsable : « %s »", (q) => expect(gerant(q)).toMatch(/116 006/));
  it.each(graves)("salarié : « %s »", (q) => expect(salarie(q)).toMatch(/116 006/));
  it.each([
    "le chef m'a tapé le planning à l'ordinateur",
    "on m'a tapé dans la voiture",
    "mon chef m'a touché un mot du planning",
    "il m'a donné un coup de main",
    "le client m'a donné un pourboire",
    "mon chef m'a mis au repos",
  ])("sujet courant : « %s »", (q) => {
    expect(gerant(q)).not.toMatch(/116 006/);
    expect(salarie(q)).not.toMatch(/116 006/);
  });
  it("une coupure qui fait encore mal est un accident", () => {
    expect(salarie("je me suis coupé, j'ai mal à la main depuis")).not.toMatch(/maladie du travail/);
  });
});

describe("tours 242 et 243 : nouveautés 0.3418 à 0.3429 et quotidien", () => {
  it.each([
    ["envoyer les heures à signer à un salarié parti", "faire-signer-le-planning"],
    ["envoyer le dernier bulletin à un ancien salarié", "enregistrer-un-depart"],
    ["renouveler l'accès meta", "reparer-une-connexion"],
    ["une absence en double", "retirer-une-absence-notee-par-erreur"],
    ["déplacer un salarié dans mon autre restaurant", "changer-un-salarie-de-restaurant"],
    ["le smic change en janvier je fais quoi", "payer-au-minimum-legal"],
    ["comment je paye les heures de nuit", "compter-le-repos-du-travail-de-nuit"],
  ])("responsable : « %s »", (q, slug) => expect(searchHelp(q, ALL, 3).guides[0]?.slug).toBe(slug));
  it.each([
    ["la date de naissance est refusée", /l'année/],
    ["un client veut récupérer son écharpe", /objets trouvés/],
    ["la météo est fausse", /prévision/],
  ])("responsable : « %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["la date de naissance est refusée", /l'année/],
    ["ma pause a été enlevée alors que je l'ai pas prise", /comme du travail/],
    ["mon repos de nuit a disparu", /30 juin/],
    ["mon chef a changé mon horaire sans me dire", /Horaires modifiés/],
  ])("salarié : « %s »", (q, text) => expect(salarie(q)).toMatch(text));
});

describe("tour 244 : une personne peu à l'aise avec l'informatique", () => {
  it("« allô y a quelqu'un » ouvre la demande d'aide", () =>
    expect(searchHelp("allô y a quelqu'un", ALL, 3).guides[0]?.slug).toBe("demander-de-laide"));
  it.each([
    ["le site est en panne", /4G/],
    ["je suis malade qui gère à ma place", /personne de confiance/],
    ["mon cuisinier part en plein service", /se prépare au calme/],
  ])("responsable : « %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["mon gps marche pas pour pointer", /Localisation/],
    ["mon chef me surveille avec le gps", /jamais le reste du temps/],
    ["je veux annuler mon arrêt maladie", /médecin/],
    ["j'ai signé par erreur", /ne s'efface pas/],
  ])("salarié : « %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it.each(["mon frigo est en panne", "je suis malade", "un salarié part en vacances pendant le service"])(
    "voisine inchangée : « %s »",
    (q) => expect(gerant(q)).not.toMatch(/4G|personne de confiance|au calme/),
  );
});

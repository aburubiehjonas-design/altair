import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const gerant = guidesFor({ can: () => true, open: () => true });

describe("aide : questions du gérant (tours 170 et 171)", () => {
  it.each([
    ["importer mes fournisseurs avec un tableau excel", "importer-ses-fournisseurs"],
    ["un salarié travaille dans mes deux restaurants", "preter-un-salarie"],
    ["deux services se chevauchent", "corriger-des-heures-comptees-deux-fois"],
    ["accident noté avec la mauvaise date", "remettre-une-ligne-annulee"],
    ["j'ai changé de page facebook", "relier-google-et-les-reseaux"],
  ])("« %s » → %s", (q, slug) => expect(searchHelp(q, gerant).guides[0]?.slug).toBe(slug));
  it.each([
    ["fusionner deux fiches salarié", "ne réunit pas deux fiches"],
    ["liste des anniversaires", "ne rappelle pas les anniversaires"],
    ["chèque cadeau salarié", "votre cabinet"],
    ["j'ai deux comptes", "un seul compte"],
    ["mon salaire de gérant", "votre rémunération"],
    ["renvoyer un salarié", "lettre de convocation"],
    ["le salarié a fini à 23h et commence à 7h", "11 heures"],
  ])("« %s » : réponse franche", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));
  it.each(["renvoyer une invitation", "date d'anniversaire d'un client", "j'ai deux comptes bancaires"])(
    "« %s » garde ses guides",
    (q) => {
      const hits = searchHelp(q, gerant);
      expect(hits.missing).toBeNull();
      expect(hits.guides.length).toBeGreaterThan(0);
    },
  );
});

describe("aide : questions d'un salarié (tour 171)", () => {
  it.each([
    ["je finis à minuit et je reprends à 8h", "11 heures"],
    ["je peux refuser une heure sup", "moins de 3 jours"],
    ["la pointeuse marche pas", "votre heure d'arrivée"],
    ["mon chef a pas validé mes heures", "rien n'est perdu"],
    ["je veux un cdi", "avant la fin de votre contrat"],
    ["j'ai vu un rat", "tout de suite à votre responsable"],
  ])("« %s »", (q, dit) => expect(searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing).toContain(dit));
  it("« je commence à quelle heure et je finis quand » reste une question de planning", () => {
    const hits = searchHelp("je commence à quelle heure et je finis quand", SALARIE_GUIDES, 3, SALARIE_ANSWERS);
    expect(hits.missing).toBeNull();
    expect(hits.guides[0]?.slug).toBe("voir-mon-planning");
  });
});

describe("aide : retours du contre-audit (CA17-09)", () => {
  const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);
  it.each([
    "le chef n'a pas validé la commande",
    "le chef n'a pas validé mon repos",
    "le chef n'a pas validé ma demande",
    "mon arrêt maladie n'est pas encore validé",
    "mon document n'est pas encore validé",
    "ma semaine de vacances n'est pas encore validée",
  ])("« %s » ne parle pas d'heures", (q) => expect(salarie(q).missing ?? "").not.toContain("Vos heures restent"));
  it.each([
    "mes heures ne sont pas validées",
    "mes heures sont pas encore validées",
    "le chef n'a pas validé mes heures",
    "ma semaine n'est toujours pas validée",
  ])("« %s » : les heures restent comptées", (q) => expect(salarie(q).missing).toContain("Vos heures restent"));

  it.each([
    "je finis à 15h et je reprends à 18h",
    "je finis à 15h et je recommence à 18h30 le même jour",
    "je termine à 14h30 et je commence à 19h",
  ])("« %s » est une coupure", (q) => {
    expect(salarie(q).missing ?? "").not.toContain("11 heures");
    expect(searchHelp(q, gerant).missing ?? "").not.toContain("11 heures");
  });
  it.each([
    "je finis à 1h et je reprends à 10h",
    "je finis à 23h30 et je recommence à 8h",
    "je finis à minuit et je reprends à 9h",
    "il finit à minuit et reprend à 8h",
  ])("« %s » : la nuit est courte", (q) => {
    expect(salarie(q).missing).toContain("11 heures");
    expect(searchHelp(q, gerant).missing).toContain("11 heures");
  });

  it.each(["renvoyer un salarié", "je veux renvoyer mon serveur", "renvoyer une cuisinière"])(
    "« %s » : la procédure et le guide du départ",
    (q) => {
      const hits = searchHelp(q, gerant);
      expect(hits.missing).toContain("lettre de convocation");
      expect(hits.guides.map((g) => g.slug)).toContain("enregistrer-un-depart");
    },
  );
  it.each([
    "renvoyer un salarié chez lui parce qu'il est malade",
    "renvoyer un serveur à la maison il a de la fièvre",
    "renvoyer le contrat au salarié",
  ])("« %s » n'est pas un licenciement", (q) =>
    expect(searchHelp(q, gerant).missing ?? "").not.toContain("convocation"),
  );

  it.each([
    ["deux réservations se chevauchent", "changer-ou-annuler-une-reservation"],
    ["importer mes produits", "importer-une-mercuriale"],
  ])("« %s » → %s en premier", (q, slug) => expect(searchHelp(q, gerant).guides[0]?.slug).toBe(slug));
});

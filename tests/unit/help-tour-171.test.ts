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
    ["mon chef a pas validé", "rien n'est perdu"],
    ["je veux un cdi", "avant la fin de votre contrat"],
    ["j'ai vu un rat", "tout de suite à votre responsable"],
  ])("« %s »", (q, dit) => expect(searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing).toContain(dit));
  it("« je commence à quelle heure et je finis quand » reste une question de planning", () => {
    const hits = searchHelp("je commence à quelle heure et je finis quand", SALARIE_GUIDES, 3, SALARIE_ANSWERS);
    expect(hits.missing).toBeNull();
    expect(hits.guides[0]?.slug).toBe("voir-mon-planning");
  });
});

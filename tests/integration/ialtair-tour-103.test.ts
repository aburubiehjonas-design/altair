/** IA.LTAIR : questions neuves du tour 103 (C15-1430 à 1470). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour103-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour103");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 103", () => {
  it.each([
    ["Un serveur est arrivé avec 45 minutes de retard", "Un salarié arrive en retard"],
    ["Je peux payer la TVA en plusieurs fois ?", "Payer un impôt ou l'URSSAF en plusieurs fois"],
    ["On peut filtrer l'huile de friture ?", "Filtrer l'huile de friture"],
    ["Il reste du poulet rôti d'hier", "Les restes de la cuisine"],
    ["J'ai deux tables qui n'ont pas payé", "Un client part sans payer"],
    ["Je pars en vacances une semaine", "Préparer votre absence"],
    ["Le steak est revenu trois fois ce soir", "Un client n'aime pas son plat"],
    ["Je voudrais faire un menu à 25 euros", "Coût matière à ne pas dépasser"],
    ["Je me sers un salaire de combien ?", "Votre rémunération"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["La livraison de ce matin était incomplète", "Il manquait le beurre", "Il manque des produits dans une livraison"],
    ["Est-ce que je peux embaucher un apprenti ?", "Ça me coûterait combien ?", "Embaucher un apprenti"],
    ["Est-ce que je peux embaucher un apprenti ?", "Il a droit à combien de vacances ?", "Les congés d'un apprenti"],
    ["Un client est tombé dans l'escalier", "Je dois déclarer quelque chose ?", "Un client blessé"],
    [
      "Un serveur est arrivé avec 45 minutes de retard",
      "C'est la troisième fois",
      "Des retards ou absences qui se répètent",
    ],
    [
      "Un serveur est arrivé avec 45 minutes de retard",
      "Je peux lui retirer de l'argent ?",
      "Retirer de l'argent sur un salaire",
    ],
    ["Mon cuisinier a fait 48 heures cette semaine", "Je lui dois combien en plus ?", "Heures supplémentaires"],
    ["Une cliente dit qu'elle a trouvé un cheveu", "Je lui offre le dessert ?", "Offrir un café à un client"],
    ["Un salarié veut poser trois semaines en août", "Je peux dire non ?", "Une demande de congé"],
    ["Je peux vendre de l'alcool à emporter ?", "À un jeune de 17 ans ?", "Alcool et client mineur"],
    ["Il reste du poulet rôti d'hier", "Je peux le servir froid ?", "Les restes de la cuisine"],
    ["Un employé s'est brûlé à la friteuse", "Il doit aller à l'hôpital ?", "Accident au travail"],
    ["La carte bleue ne passe plus", "Les clients veulent payer", "Le terminal de paiement est en panne"],
    ["Il me faut un remplaçant pour ce soir", "Qui est libre ?", "Qui ne travaille pas"],
    ["La TVA c'est pour quand ?", "Je peux payer en plusieurs fois ?", "Payer un impôt ou l'URSSAF en plusieurs fois"],
    [
      "Le lave-vaisselle est en panne depuis hier",
      "On fait comment pour la vaisselle ?",
      "Laver la vaisselle à la main",
    ],
    ["Un salarié demande une avance", "C'est obligatoire ?", "Acompte ou avance sur salaire"],
    ["La police est venue pour le bruit", "Je risque une amende ?", "Ce que vous risquez pour le bruit"],
    ["Quelle est la durée de la pause ?", "Elle est payée ?", "Pauses et paie"],
    ["Quelle est la durée de la pause ?", "Pour 8 heures de travail ?", "Pause"],
    ["Je peux filmer ma salle ?", "Et la cuisine ?", "Caméras et équipe"],
    ["Mes serveurs partagent les pourboires, c'est déclaré ?", "Même par carte ?", "Impôt sur les pourboires"],
    ["Il fait 35 degrés en cuisine", "L'équipe veut partir", "Chaleur en cuisine"],
    [
      "Je voudrais faire un menu à 25 euros",
      "Combien doit me coûter la nourriture ?",
      "Coût matière à ne pas dépasser",
    ],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it("cherche les ventes à faire pour payer la hausse du loyer", async () => {
    const b = await dire("Mon loyer augmente de 200 euros", "Il faut vendre combien en plus ?");
    expect(b.titre).toMatch(/^Ventes pour financer 200,00/);
  });

  it("compte la nuit passée quand le froid est en panne", async () => {
    const b = await dire("La chambre froide sonne", "Elle est à 9 degrés", "Depuis cette nuit");
    expect(b.texte).toMatch(/jetez les produits fragiles/i);
    expect(b.sujet).toBe("definition");
  });

  it("ne donne jamais le solde de la banque à une suite sans rapport", async () => {
    for (const suite of ["Je peux le garder ?", "Il doit partir ?", "Je dois le dire ?", "On peut les mélanger ?"]) {
      const b = await dire("La salle est vide ce soir", suite);
      expect(["tresorerie", "a_payer"], suite).not.toContain(b.sujet);
    }
    // Une vraie question d'argent garde sa réponse.
    expect((await dire("La salle est vide ce soir", "Je peux payer les salaires ?")).sujet).toBe("tresorerie");
  });
});

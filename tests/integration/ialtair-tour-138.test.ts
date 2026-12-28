/** IA.LTAIR : questions neuves des tours 138 et 139. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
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
      rowHash: `tour115-${nom}-${n}`,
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
  T = await makeTenant("tour134");
  const establishmentId = await adresse(T, "Bistrot Essai", ventes);
  const personne = async (firstName: string, jours: readonly string[], timeMeasure?: "jours") => {
    const { id } = await createEmployee(T.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        ...(timeMeasure ? { timeMeasure } : {}),
      },
    });
    for (const date of jours)
      await createShift(T.ctx, { establishmentId, employeeId: id, date, startTime: "10:00", endTime: "18:00" });
  };
  await personne("Nadia", ["2026-12-21", "2026-12-22"]);
  await personne("Oscar", ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26"]);
});
afterAll(async () => {
  await pool.end();
});

describe("tours 138 et 139", () => {
  it.each([
    [
      [
        "Quel fournisseur me coûte le plus cher en ce moment ?",
        "il a augmenté ses prix ?",
        "je peux négocier comment ?",
      ],
      /Négocier/,
    ],
    [["Mon lave-vaisselle fuit", "je peux faire la plonge à la main ?"], /Laver la vaisselle/],
    [["Mon lave-vaisselle fuit", "le réparateur vient demain, je fais quoi ce soir ?"], /Laver la vaisselle/],
    [["Quelles boissons se vendent le mieux ?", "et le moins ?"], /moins vendus/],
    [["Je veux faire un menu spécial réveillon", "à quel prix je le vends ?"], /Calculer le prix/],
    [["Je veux faire un menu spécial réveillon", "je demande un acompte ?"], /acompte à un groupe/],
    [["Il me reste combien pour payer les salaires ?"], /Trésorerie/],
    [["Les poubelles n'ont pas été ramassées", "ça sent mauvais dehors"], /poubelles/],
    [["Je peux payer un extra en liquide ?", "jusqu'à combien ?"], /en espèces/],
    [["Le wifi ne marche plus et la caisse non plus", "comment j'encaisse ?"], /caisse ou son imprimante/],
    [["On va être complet samedi, je prépare quoi ?"], /service complet/],
    [["Une serveuse me demande une rupture conventionnelle", "je suis obligé d'accepter ?"], /Rupture conventionnelle/],
    [["Mes plats sont trop salés d'après les clients", "je fais comment pour régler ça ?"], /trop salés/],
    [["Un salarié veut travailler ailleurs en même temps", "il a le droit ?"], /deux emplois/],
    [["Quel est mon plat le plus rentable ?", "et celui qui me fait perdre de l'argent ?"], /Rentabilité des plats/],
    [["Un inspecteur du travail est dans la salle"], /Contrôle du travail/],
    [["Le commis arrive toujours en retard", "je retire du salaire ?"], /sur un salaire/],
    [["Je veux passer aux 35 heures"], /durée du contrat/],
    [["On a une coupure d'électricité depuis une heure", "et les frigos ?"], /produits froids/],
    [["Il me faut une licence pour vendre de la bière ?", "et pour la terrasse ?"], /terrasse/],
    [["Combien d'eau on consomme par mois ?"], /^(?!Consommation)/],
    [["Qui commence en premier demain matin ?", "ils sont combien l'après-midi ?"], /Qui travaille/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("dit qu'un jour proche sert de comparaison quand le jour demandé est fermé", async () => {
    expect((await dire("J'ai envie d'ouvrir le lundi", "ça me rapporterait combien ?")).titre).toMatch(
      /jour de la semaine/,
    );
  });
  it("lit un cumul de ventes comme des ventes", async () =>
    expect((await dire("CA cumulé depuis le début du mois")).titre).toMatch(/Chiffre d'affaires/));
  it("garde une main blessée dans les urgences", async () => {
    expect((await dire("Mon commis a mal à la main")).titre).toMatch(/blessée/);
    expect((await dire("Il s'est coupé à la main")).titre).toMatch(/coupure/);
  });
});

describe("retours de la relecture (CA15-247, CA15-248)", () => {
  it.each([
    ["Je peux servir un tartare de thon à une femme enceinte ?", /cliente enceinte/],
    ["Une femme enceinte peut manger du fromage au lait cru ?", /cliente enceinte/],
    ["Une cliente enceinte veut un steak saignant", /cliente enceinte/],
    ["Ma serveuse enceinte peut porter des plateaux ?", /salariée enceinte/],
    ["Une femme enceinte peut porter des charges ?", /salariée enceinte/],
    ["Le saumon est encore bon ?", /encore bon/],
    ["Le thon est toujours bon ?", /encore bon/],
    ["Le runner s'est coincé les doigts dans la porte", /^(?!Un rideau)/],
    ["Un feu de poubelle devant la porte", /feu/],
    ["Comment réduire le coût de la nourriture ?", /coût des marchandises/],
    ["Je veux m'abonner à ALTAIR", /abonnement ALTAIR/],
    ["Est-ce qu'ALTAIR est payant ?", /abonnement ALTAIR/],
    ["Fermer mon compte", /Fermer votre compte/],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toMatch(titre));
});

/** IA.LTAIR : questions de tous les jours posées à neuf (audit 360°, tour 35, C15-281 à 288). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordVisit, saveContract } from "@/lib/services/haccp/pest-control";
import { addReview } from "@/lib/services/marketing/reputation";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
/** La réponse à la dernière question d'une conversation. */
const dire = async (...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  return { ...r!.blocs[0]!, texte: plat(r!.blocs[0]!.texte) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Courantes");
  const organizationId = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Courantes SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Table Test" })).id;
  for (const [firstName, startDate] of [
    ["Lou", "2026-01-05"],
    ["Maël", "2026-12-01"],
  ] as const)
    await createEmployee(A.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: { kind: "cdi", startDate, position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
  const [mael] = await db.select().from(schema.employees).where(eq(schema.employees.firstName, "Maël"));
  await db
    .update(schema.employeeContracts)
    .set({ trialEndDate: "2027-01-31" })
    .where(
      and(
        eq(schema.employeeContracts.organizationId, organizationId),
        eq(schema.employeeContracts.employeeId, mael!.id),
      ),
    );
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "courantes",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-12-21",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Le 22 : 110 € en espèces, à emporter. Le 23 : 330 € par carte, en livraison.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2026-12-22", "100.00", "10.00", "110.00", "Espèces", "emporter"],
        ["2026-12-23", "300.00", "30.00", "330.00", "CB", "livraison"],
      ] as const
    ).map(([businessDate, amountHt, vatAmount, amountTtc, paymentMethod, channel]) => ({
      organizationId,
      establishmentId,
      batchId: batch!.id,
      businessDate,
      ticketRef: `Q${businessDate}`,
      formatVersion: 2,
      soldTime: "12:30:00",
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "1",
      amountHt,
      vatRate: "0.1000",
      vatAmount,
      amountTtc,
      paymentMethod,
      channel,
      covers: 4,
      rowHash: `courantes-${businessDate}`,
    })),
  );
  await db.insert(schema.reservations).values(
    [6, 9, 12].map((covers, i) => ({
      organizationId,
      establishmentId,
      day: "2026-12-26",
      time: `20:0${i}`,
      startsAt: new Date(`2026-12-26T20:0${i}:00+01:00`),
      endsAt: new Date("2026-12-26T23:00:00+01:00"),
      covers,
      status: "confirmee",
      name: `Client ${i}`,
      createdBy: A.ctx.userId,
    })) as never,
  );
  for (const [rating, reviewedOn] of [
    ["5", "2026-12-10"],
    ["4", "2026-12-12"],
    ["1", "2026-11-12"],
  ] as const)
    await addReview(A.ctx, { establishmentId, source: "google", rating, reviewedOn } as never, "2026-12-24");
  await saveContract(A.ctx, null, {
    establishmentId,
    providerName: "Prestataire fictif",
    visitsPerYear: "4",
    startsOn: "2026-01-01",
  });
  await recordVisit(A.ctx, { establishmentId, visitOn: "2026-11-30", kind: "contrat" }, { now: NOW });
}, 120_000);
afterAll(() => pool.end());

describe("un moyen de paiement n'est pas tout le chiffre", () => {
  it("« encaissé en liquide » et « en carte »", async () => {
    expect((await dire("combien on a encaissé en liquide cette semaine")).texte).toMatch(
      /^110,00 € TTC en espèces, soit 25,00 % des encaissements/,
    );
    expect((await dire("combien on a encaissé en carte cette semaine")).texte).toMatch(
      /^330,00 € TTC en carte bancaire/,
    );
  });
});

describe("une personne nommée", () => {
  it("ses congés, puis ceux d'une autre : le même compteur (CA15-47)", async () => {
    const b = await dire("combien de jours de congé il reste à Lou", "et pour Maël");
    expect(b.titre).toBe("Congés payés restants");
    expect(b.texte).toMatch(/^Maël Fictif : /);
  });
  it.each(["il me reste combien de congés pour Karim", "congés restants de Karim", "quand finit l'essai de Karim"])(
    "« %s » : absente de l'équipe, elle est dite introuvable",
    async (q) => {
      const b = await dire(q);
      expect(b.texte).toBe("Je ne trouve personne du nom de « Karim » dans votre équipe.");
      expect(b.certitude).toBe("absente");
    },
  );
  it("la fin de sa période d'essai, ou qu'aucune n'est notée", async () => {
    expect((await dire("quand finit l'essai de Maël")).texte).toBe(
      "La période d'essai de Maël Fictif se termine le 31/01/2027.",
    );
    const b = await dire("quand finit l'essai de Lou");
    expect(b.texte).toBe("Aucune période d'essai n'est notée dans le contrat de Lou Fictif.");
    expect(b.certitude).toBe("absente");
  });
  it("ses papiers se lisent dans sa fiche, son âge ne s'écrit pas", async () => {
    expect((await dire("quels papiers manquent pour Lou")).titre).toBe("Papiers : Lou Fictif");
    expect((await dire("quel âge a Lou")).titre).toBe("Âge d'une personne");
  });
  it("tout le monde : « il reste à chacun » n'est pas un prénom", async () => {
    expect((await dire("combien de congés il reste à chacun")).texte).toMatch(/^Solde de /);
  });
});

describe("ventes, avis et réservations", () => {
  it("« et en livraison » après les ventes à emporter reste sur les ventes (CA15-48)", async () => {
    const b = await dire("les ventes à emporter représentent combien", "et en livraison");
    expect(b.sujet).toBe("ventes_detail");
    expect(b.texte).toContain("300,00 € HT");
  });
  it("la note du mois, à côté de celle depuis le début (CA15-49)", async () => {
    // Décembre : 5 et 4, soit 4,5. Depuis le début : 10 ÷ 3 = 3,3.
    expect((await dire("ma note google ce mois-ci")).texte).toMatch(
      /^2 avis reçus \(ce mois-ci\)\. Leur moyenne : 4,5 sur 5\. Depuis le début : 3,3 sur 5/,
    );
  });
  it("les gros groupes, avec la taille demandée (CA15-49)", async () => {
    expect((await dire("il y a des gros groupes ce week-end ?")).texte).toMatch(/^2 réservations pour 21 couverts/);
    expect((await dire("des groupes de plus de 10 samedi")).texte).toMatch(/^1 réservation pour 12 couverts/);
  });
  it("un fournisseur en retard est une livraison, pas l'équipe (CA15-49)", async () => {
    const b = await dire("qui est en retard dans mes fournisseurs");
    expect(b.sujet).toBe("livraisons");
  });
});

describe("hygiène et règles", () => {
  it("le passage contre les nuisibles, dernier et prochain", async () => {
    // Quatre passages par an : trois mois après le 30/11/2026.
    expect((await dire("quand passe le dératiseur")).texte).toMatch(
      /^prochain passage attendu vers le \d\d\/\d\d\/2027, dernier passage le 30\/11\/2026\.$/,
    );
  });
  it.each([
    [
      "quelle température pour la chambre froide",
      "Chambre froide positive : 0 à 3 °C. Chambre froide négative : −18 °C au plus.",
    ],
    [
      "à quelle température garder la viande hachée",
      "Viande hachée, préparations de viande : 2 °C au plus. Source : arrêté du 21 décembre 2009.",
    ],
    ["la tva sur l'alcool c'est combien", "Boissons alcoolisées : 20 %"],
    [
      "délai pour déclarer un accident du travail",
      "L'employeur déclare l'accident à la caisse d'assurance maladie dans les 48 heures",
    ],
    [
      "un apprenti peut travailler le soir ?",
      "Un apprenti majeur suit les mêmes règles que les autres salariés. S'il est mineur : entre 16 et 18 ans",
    ],
    ["je dois afficher quoi dans mon resto", "La liste de vos affichages obligatoires est dans la page Affichage."],
    ["c'est faux ton chiffre", "Chaque réponse dit d'où vient le chiffre"],
  ])("« %s »", async (q, debut) => {
    expect((await dire(q)).texte.startsWith(debut)).toBe(true);
  });
  it("la TVA à payer inconnue est dite, et la réponse n'est pas sûre", async () => {
    const b = await dire("combien de tva je dois");
    expect(b.texte).toBe("La TVA à payer n'est pas connue ici. 40,00 € de TVA encaissée sur vos ventes.");
    expect(b.certitude).toBe("partielle");
  });
});

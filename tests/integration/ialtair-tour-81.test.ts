/** IA.LTAIR : questions neuves du tour 81 (CA15-150 à 152, C15-897 à 912). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createExpense } from "@/lib/services/finance/expenses";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createEmployee } from "@/lib/services/team/team";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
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
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");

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
      rowHash: `tour81-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n)).flatMap((d) => {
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
  T = await makeTenant("Tour81");
  const est = await adresse(T, "Bistrot Essai", ventes);
  for (const [category, amountHt] of [
    ["energy", "300"],
    ["rent", "1000"],
    ["insurance", "150"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId: est,
      category,
      label: "Charge fictive",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt,
      vatRate: "0",
      dataStatus: "real_unvalidated",
    } as never);
  for (const [name, prix, jour] of [
    ["Crèmerie Essai", "10.00", "2026-12-02"],
    ["Boucherie Essai", "30.00", "2026-12-03"],
    ["Cave Essai", "20.00", "2026-12-04"],
  ] as const)
    await createInvoice(T.ctx, {
      establishmentId: est,
      supplierId: (await createSupplier(T.ctx, { name })).id,
      invoiceNumber: `F-${jour}`,
      invoiceDate: jour,
      lines: [
        {
          label: `Produit ${name}`,
          category: "food" as const,
          quantity: "10",
          unit: "kg",
          unitPriceHt: prix,
          vatRate: "5.5",
          trackPrice: true,
        },
      ],
    });
  await db.insert(schema.bankAccounts).values({
    organizationId: T.org.id,
    establishmentId: est,
    name: "Compte fictif",
    openingBalance: "1000",
    openingDate: "2026-11-01",
    createdBy: T.userId,
  });
  const equipe: string[] = [];
  for (const firstName of ["Lou", "Yanis"])
    equipe.push(
      (
        await createEmployee(T.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Fictif",
          contract: {
            kind: "cdi",
            startDate: "2025-11-03",
            position: "Serveur",
            weeklyHours: "35",
            hourlyRateGross: "13",
          },
        })
      ).id,
    );
  await db.insert(schema.shifts).values(
    [
      [equipe[0]!, "2026-12-24", "18:00", "22:00"],
      [equipe[0]!, "2026-12-26", "10:00", "15:00"],
      [equipe[1]!, "2026-12-26", "18:00", "23:00"],
    ].map(([employeeId, date, startTime, endTime]) => ({
      organizationId: T.org.id,
      establishmentId: est,
      employeeId: employeeId!,
      date: date!,
      team: "Salle",
      startTime: startTime!,
      endTime: endTime!,
      createdBy: T.userId,
    })),
  );
  await db.insert(schema.payrollParameters).values({
    organizationId: T.org.id,
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "42",
    createdBy: T.userId,
  });
  await setWeekPublished(T.ctx, est, "2026-12-21", true);
});
afterAll(async () => {
  await pool.end();
});

describe("hygiène", () => {
  it("des frites restées dehors trois heures ne sont pas la masse salariale", async () =>
    expect((await dire("Les frites sont restées dehors 3 heures")).texte).toMatch(/^Jetez-le\./));
  it.each(["J'ai un poisson qui sent", "Les huîtres sentent", "La viande pue"])("%s", async (q) =>
    expect((await dire(q)).titre).toBe("Un produit douteux"),
  );
  it("un poisson qui ne sent pas mauvais n'est pas à jeter", async () =>
    expect((await dire("Mon poisson ne sent pas mauvais")).titre).not.toBe("Un produit douteux"));
});

describe("« mes 3 plus gros… » : les noms sont dans la phrase", () => {
  it.each([
    ["Mes 3 plus gros fournisseurs", "Boucherie Essai (300,00 €), Cave Essai (200,00 €) et Crèmerie Essai (100,00 €)."],
    [
      "Mes deux plus grosses factures",
      "Boucherie Essai le 03/12/2026 (300,00 €) et Cave Essai le 04/12/2026 (200,00 €).",
    ],
    ["Mes deux meilleurs jours du mois", "samedi 12/12/2026 (1 220,00 €) et samedi 05/12/2026 (420,00 €)."],
    ["Mes deux meilleurs mois", "juin 2026 (11 500,00 €) et janvier 2026 (10 420,00 €)."],
  ])("%s", async (q, dit) => {
    const t = plat((await dire(q)).texte);
    expect(t).toContain(`Dans l'ordre : ${dit}`);
    expect(t).not.toMatch(/Premier fournisseur|La plus grosse|Votre meilleure journée/);
  });
  it("la liste plus courte que demandé le dit", async () =>
    expect(plat((await dire("Mes 5 plus gros fournisseurs")).texte)).toMatch(/^La liste n'en compte que 3\./));
  it("sans nombre, la phrase ne change pas", async () =>
    expect((await dire("Mon plus gros fournisseur")).texte).not.toContain("Dans l'ordre"));
  it("mon plus gros jour de décembre parle des ventes", async () =>
    expect(plat((await dire("Mon plus gros jour de décembre")).texte)).toContain("samedi 12/12/2026, 1 220,00 € HT"));
  it("les 3 premiers jours de décembre", async () =>
    expect((await dire("Les 3 premiers jours de décembre")).portee).toContain("1er au 3 décembre 2026"));
});

describe("la suite garde le jour, la semaine et le mois d'avant", () => {
  it.each(["qui ferme ?", "qui finit en dernier ?"])("le planning de samedi, puis « %s »", async (q) => {
    const b = await dire("Le planning de samedi", q);
    expect(b.portee).toContain("26 décembre");
    expect(b.texte).toContain("Yanis finit en dernier, à 23:00");
  });
  it("« qui ouvre demain ? » change de jour", async () =>
    expect((await dire("Le planning de samedi", "qui ouvre demain ?")).portee).toContain("25 décembre"));
  it("la semaine, puis celle d'avant", async () =>
    expect((await dire("La semaine a été bonne ?", "et celle d'avant ?")).portee).toContain("14 au 20 décembre"));
  it("le mois, puis celui d'avant", async () =>
    expect((await dire("Le mois a été bon ?", "et celui d'avant ?")).portee).toContain("novembre 2026"));
  it("les couverts, puis en euros", async () => {
    const b = await dire("Combien de couverts hier ?", "et en euros ?");
    expect(b.sujet).toBe("ca");
    expect(b.portee).toContain("23 décembre");
  });
  it("le meilleur mois, puis le pire", async () =>
    expect(plat((await dire("Quel est mon meilleur mois ?", "et le pire ?")).texte)).toMatch(
      /^Votre mois le plus faible est février 2026/,
    ));
});

describe("la bonne question", () => {
  it.each(["2026 est meilleure que 2025 ?", "Cette année est meilleure que l'année dernière ?"])("%s", async (q) => {
    const b = await dire(q);
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("par rapport à l'année 2025");
  });
  it.each(["Combien de personnes travaillent pour moi ?", "Combien de personnes en contrat ?"])("%s", async (q) =>
    expect((await dire(q)).texte).toMatch(/^2 personnes/),
  );
  it.each(["Yanis a fait combien de retards ?", "Combien de retards a eu Yanis ce mois-ci ?"])("%s", async (q) => {
    const b = await dire(q);
    expect(b.sujet).toBe("retards");
  });
  it("le plat que les gens prennent le plus le soir", async () => {
    const b = await dire("Le plat que les gens prennent le plus le soir");
    expect(b.titre).toContain("le soir");
    expect(b.texte).toContain("Plat du soir");
  });
  it("où sont mes contrats", async () => {
    const b = await dire("Où je vois mes contrats");
    expect(b.titre).toBe("Les contrats de travail");
    expect(b.liens![0]!.href).toBe("/equipe");
  });
  it("une remise à un groupe", async () =>
    expect((await dire("Je peux faire une remise à un groupe ?")).titre).toBe("Une remise pour un groupe"));
  it("les remises déjà faites restent un chiffre", async () =>
    expect((await dire("Combien de remises j'ai faites aux groupes ce mois-ci ?")).titre).not.toContain(
      "pour un groupe",
    ));
  it("le point de ce matin : hier", async () => {
    const b = await dire("Fais le point de ce matin");
    expect(b.sujet).toBe("compte_rendu");
    expect(b.portee).toContain("23 décembre");
  });
});

describe("un solde à une date passée (C15-906)", () => {
  it.each([["Combien j'avais en banque le 1er décembre ?"], ["Mon solde en banque", "et le mois dernier ?"]])(
    "%s",
    async (...questions) => {
      const b = await dire(...questions);
      expect(b.texte).toMatch(/^Je ne garde pas les soldes passés : voici celui d'aujourd'hui\./);
      expect(b.certitude).toBe("partielle");
    },
  );
  it.each(["Mon solde en banque", "Est-ce que j'ai assez en banque pour payer les salaires de novembre ?"])(
    "%s",
    async (q) => expect((await dire(q)).texte).not.toContain("soldes passés"),
  );
  it("le compte rendu d'hier donne le solde sans cette phrase", async () =>
    expect((await poser("Compte rendu d'hier")).find((b) => b.sujet === "tresorerie")!.texte).not.toContain(
      "soldes passés",
    ));
});

describe("ce qui vient (CA15-150 à 152)", () => {
  it("un bénéfice qui était prévu ne se lit pas en 2027", async () => {
    const b = await dire("Quel était mon bénéfice prévu en novembre ?");
    expect(b.portee).toContain("novembre 2026");
    expect(b.texte).toMatch(/^Je ne garde pas les anciennes prévisions/);
    expect(b.certitude).not.toBe("sure");
  });
  it.each([
    ["Le trimestre qui arrive, je fais combien ?", "1er janvier au 31 mars 2027"],
    ["CA des 6 prochains mois", "24 décembre 2026 au 25 mars 2027"],
    ["CA de la prochaine quinzaine", "24 décembre 2026 au 7 janvier 2027"],
    ["CA des prochaines vacances scolaires", "6 février au 7 mars 2027"],
    ["Mon CA des prochains jours", "24 au 30 décembre 2026"],
  ])("%s", async (q, dit) => {
    const b = await dire(q);
    expect(b.sujet).toBe("prevision_ca");
    expect(b.portee).toContain(dit);
  });
  it("le résultat des trois prochains mois est à venir", async () =>
    expect((await dire("Mon résultat des trois prochains mois")).titre).toBe("Résultat d'une période à venir"));
  it("une masse salariale à venir ne compte que les horaires posés", async () =>
    expect((await dire("Ma masse salariale des 3 prochains mois")).texte).toContain(
      "d'après les seuls horaires déjà posés",
    ));
  it("les prochains jours fériés restent ceux de l'année", async () =>
    expect((await dire("Quand sont les prochains jours fériés")).texte).toContain("11 jours fériés"));
  it("« la livraison qui arrive » reste une livraison", async () =>
    expect((await dire("La livraison qui arrive")).sujet).toBe("livraisons"));
});

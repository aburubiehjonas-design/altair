/** IA.LTAIR : jours les plus chargés en couverts et rythme visé par jour. Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const suite = async (...questions: string[]): Promise<Bloc[]> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  return r!.blocs.map((b) => ({ ...b, texte: plat(b.texte) }));
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Couverts");
  const organizationId = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Couverts SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Table Test" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "couverts",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-11-02",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Novembre : trois jours, dont un sans couverts. Décembre : 100 € par jour, 20 couverts, 30 le vendredi, 10 le
  // dimanche, et 50 le mardi 8.
  const jours: [string, number | null][] = [
    ["2026-11-02", 20],
    ["2026-11-03", null],
    ["2026-11-04", 12],
  ];
  for (let j = "2026-12-01"; j <= "2026-12-23"; j = addDaysIso(j, 1)) {
    const rang = new Date(`${j}T12:00:00Z`).getUTCDay();
    jours.push([j, j === "2026-12-08" ? 50 : rang === 5 ? 30 : rang === 0 ? 10 : 20]);
  }
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, covers]) => ({
      organizationId,
      establishmentId,
      batchId: batch!.id,
      businessDate,
      ticketRef: `C${businessDate}`,
      formatVersion: 2,
      soldTime: "12:30:00",
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "1",
      amountHt: "100.00",
      vatRate: "0.1000",
      vatAmount: "10.00",
      amountTtc: "110.00",
      covers,
      rowHash: `couverts-${businessDate}`,
    })),
  );
  await createExpense(A.ctx, {
    establishmentId,
    category: "insurance",
    label: "Assurance fictive",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    amountHt: "930",
    vatRate: "0",
    dataStatus: "real_unvalidated",
  } as never);
  await createExpense(A.ctx, {
    establishmentId,
    category: "insurance",
    label: "Assurance fictive",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "310",
    vatRate: "0",
    dataStatus: "real_unvalidated",
  } as never);
}, 120_000);
afterAll(() => pool.end());

describe("couverts par jour (C15-262)", () => {
  it("la date record, puis la moyenne de chaque jour, en une seule réponse", async () => {
    for (const q of ["quel jour j'ai eu le plus de couverts ce mois-ci", "record de clients ce mois-ci"]) {
      const blocs = await suite(q);
      expect(
        blocs.map((b) => b.sujet),
        q,
      ).toEqual(["couverts"]);
      expect(blocs[0]!.texte, q).toBe(
        "Votre journée avec le plus de couverts : mardi 08/12/2026, 50 couverts. En moyenne, le vendredi est le jour le plus chargé (30 couverts), le dimanche le plus calme (10).",
      );
      // 20 + 50 + 20 + 20, sur 4 mardis : 27,5 arrondi à 28.
      expect(blocs[0]!.tableau!.lignes[1]).toEqual(["Mardi", "28", "4"]);
    }
  });
  it("le moins de monde, et une suite qui garde le sujet et le mois", async () => {
    const attendu = /^Votre journée avec le moins de couverts : dimanche 06\/12\/2026, 10 couverts\./;
    expect((await suite("quel jour j'ai eu le moins de monde ce mois-ci"))[0]!.texte).toMatch(attendu);
    expect((await suite("mes couverts de décembre", "et le pire jour"))[0]!.texte).toMatch(attendu);
  });
  it("un jour sans couverts est dit, et trois jours ne font pas une moyenne", async () => {
    const [b] = await suite("quel jour j'ai eu le plus de couverts en novembre");
    expect(b!.texte).toBe("Votre journée avec le plus de couverts : lundi 02/11/2026, 20 couverts.");
    expect(b!.certitude).toBe("partielle");
    expect(b!.aSavoir).toContain("1 jour sans nombre de couverts complet : il n'est pas compté.");
  });
  it("« par jour » après les couverts : une moyenne de couverts, puis le mois suivant garde le sujet", async () => {
    const blocs = await suite("mes couverts de décembre", "par jour");
    expect(blocs.map((b) => b.sujet)).toEqual(["couverts"]);
    // 16 jours à 20, 3 à 30, 3 à 10 et un à 50 : 490 couverts sur 23 jours, soit 21,3.
    expect(blocs[0]!.texte).toMatch(/^21 couverts par jour de vente en moyenne \(23 jours\)\. En tout : 490 couverts/);
    expect((await suite("mes couverts de décembre", "par jour", "et en novembre"))[0]!.sujet).toBe("couverts");
  });
});

describe("rythme visé (C15-263)", () => {
  it("« si je fais 500 € par jour » : 2 300 € déjà faits et 8 jours à 500 €", async () => {
    const [b] = await suite("si je fais 500 € par jour");
    expect(b!.texte).toMatch(/^Vous finiriez à environ 6 300,00 € HT : 8 jours à 500,00 €/);
    expect(b!.certitude).toBe("partielle");
  });
});

describe("une charge à un autre montant (C15-277)", () => {
  it("l'écart avec le mois dernier, par mois et sur un an, puis un autre montant", async () => {
    const q = "si mon assurance passe à 500 euros";
    // Novembre : 310 € d'assurance.
    expect((await suite(q))[0]!.texte).toBe(
      "190,00 € HT de plus par mois, soit 2 280,00 € HT sur un an. Aujourd'hui, cette charge coûte 310,00 € HT par mois.",
    );
    expect((await suite(q, "et à 200"))[0]!.texte).toMatch(
      /^110,00 € HT de moins par mois, soit 1 320,00 € HT sur un an/,
    );
  });
  it("une charge inconnue ne s'invente pas", async () => {
    const [b] = await suite("si mon loyer passe à 5000 euros");
    expect(b!.certitude).toBe("absente");
    expect(b!.texte).toMatch(/^Aucune charge « loyer » n'est connue le mois dernier/);
  });
});

describe("seuil en couverts et prix de vente (C15-269, C15-271)", () => {
  const par = (b: Bloc) => Number(/nviron (\d+) couverts sur la période/.exec(b.texte)?.[1]);
  it("un ticket deux fois plus haut demande deux fois moins de couverts", async () => {
    const q = "combien de couverts pour être rentable ce mois-ci";
    const [actuel] = await suite(q);
    // 2 530 € TTC pour 490 couverts : 5,16 € de ticket moyen.
    const [double] = await suite(q, "et avec un ticket à 10,32 euros");
    expect(double!.sujet).toBe("seuil");
    expect(double!.texte).toMatch(
      /^Chiffre trop beau, aucun achat n'est connu\. Avec un ticket moyen de 10,32 € TTC \(5,16 € aujourd'hui\) : environ /,
    );
    expect(par(actuel!)).toBeGreaterThan(10);
    expect(Math.abs(par(double!) * 2 - par(actuel!))).toBeLessThanOrEqual(2);
  });
  it("« par jour » donne un nombre de couverts par jour", async () => {
    expect((await suite("combien de couverts par jour pour être rentable"))[0]!.texte).toMatch(
      /^Chiffre trop beau, aucun achat n'est connu\. Environ \d+ couverts par jour, soit \d+ couverts sur la période/,
    );
  });
  it("un prix de vente se refait, sans perdre le sujet d'avant", async () => {
    const debut = ["ca de décembre", "à combien je vends un plat qui coûte 9 euros"];
    expect((await suite(...debut, "et avec 75 % de marge"))[0]!.texte).toMatch(/^Prix de vente : 36,00 € HT/);
    expect((await suite(...debut, "et avec 75 % de marge", "et en novembre"))[0]!.sujet).toBe("ca");
  });
});

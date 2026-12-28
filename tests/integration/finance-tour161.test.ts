/** Audit 360°, chantier 19, tour 161 : comparer deux périodes, et suivre une charge mois par mois (C19-425 à C19-427). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : 100 € HT par jour du 1er janvier au 30 juin 2026, puis 200 € jusqu'au 10 novembre (133 jours).
// Un loyer de 300 € par mois jusqu'en septembre, puis 600 € en octobre ; rien en novembre.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (q: string) => {
  const b = (await repondre(T.ctx, q, vue, null, new Date("2026-11-11T11:00:00Z"))).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour161");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour161 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const jours: string[] = [];
  for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000)
    jours.push(new Date(t).toISOString().slice(0, 10));
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-11-11",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      ...jours.map((d) => `${d};T-${d};Cuisine;${d < "2026-07-01" ? "110,00" : "220,00"};10;;4;CB`),
    ].join("\n"),
  });
  expect(r.ok).toBe(true);
  for (let m = 1; m <= 10; m++) {
    const mois = `2026-${String(m).padStart(2, "0")}`;
    await createExpense(T.ctx, {
      establishmentId,
      periodStart: `${mois}-01`,
      periodEnd: `${mois}-${new Date(Date.UTC(2026, m, 0)).getUTCDate()}`,
      dataStatus: "real_unvalidated",
      category: "rent",
      label: "Loyer",
      amountHt: m === 10 ? "600.00" : "300.00",
      vatRate: "0",
    });
  }
});
afterAll(async () => {
  await pool.end();
});

describe("Comparer une période finie à celle qui est en cours (C19-425)", () => {
  it.each([
    ["CA du premier semestre contre le deuxième", "26 600,00 € HT", "+100,0 % par rapport au 1er semestre 2026"],
    // 41 jours à 200 € contre 41 jours à 100 €, et non contre l'été.
    ["CA du premier trimestre contre le quatrième", "8 200,00 € HT", "+100,0 % par rapport au 1er trimestre 2026"],
    ["CA du T1 contre T4", "8 200,00 € HT", "+100,0 % par rapport au 1er trimestre 2026"],
  ])("%s", async (q, montant, ecart) => {
    const { texte } = await poser(q);
    expect(texte).toContain(montant);
    expect(texte).toContain(ecart);
    expect(texte).not.toContain("N° ");
  });
  it("« contre le deuxième » n'est pas un rang", async () => {
    expect((await poser("Charges du premier trimestre contre le deuxième")).texte).not.toContain("N° ");
  });
});

describe("Suivre une charge mois par mois (C19-426)", () => {
  it.each([
    "Comment évoluent mes charges sur 6 mois",
    "Mon loyer évolue comment depuis janvier ?",
    "Évolution du loyer sur 6 mois",
  ])("%s", async (q) => {
    const b = await poser(q);
    expect(b.titre).toMatch(/, mois par mois$/);
    expect(b.texte).toContain("Le mois le plus haut : octobre 2026, 600,00 €");
  });
  it("la TVA aussi", async () => {
    const b = await poser("Évolution de la TVA sur 3 mois");
    expect(b.titre).toBe("TVA des ventes, mois par mois");
    // Août et octobre ont 31 jours à 20 €, septembre 30.
    expect(b.texte).toContain("Le plus bas : septembre 2026, 600,00 €");
  });
});

it("des charges inconnues d'un côté : la comparaison refusée est dite (C19-427)", async () => {
  const { texte } = await poser("Charges d'octobre contre décembre 2025");
  expect(texte).toMatch(/^Je ne compare pas à décembre 2025 : .+, l'écart serait faux\. 600,00 € de charges/);
});

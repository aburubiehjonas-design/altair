import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Finance, tour 194 (C19-501 à C19-504) : la question suivante part de ce que la réponse a montré. */
let A: Awaited<ReturnType<typeof makeTenant>>;
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const suite = async (day: string, ...questions: string[]) => {
  let avant: Awaited<ReturnType<typeof repondre>>["contexte"] = null;
  let blocs: Awaited<ReturnType<typeof repondre>>["blocs"] = [];
  for (const q of questions) {
    const r = await repondre(A.ctx, q, vue, avant, new Date(`${day}T10:00:00Z`));
    avant = r.contexte;
    blocs = r.blocs;
  }
  return { ...blocs[0]!, texte: blocs[0]!.texte.replace(/\s/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour194");
  const co = await createCompany(A.ctx, { legalName: "Tour 194 SAS" });
  const { id: establishmentId } = await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" });
  // HT par jour : 100 € en octobre, 200 € en novembre, 300 € en décembre ; 50 € par jour en 2025.
  const ttc = (d: string) => (d < "2026" ? "55,00" : d < "2026-11" ? "110,00" : d < "2026-12" ? "220,00" : "330,00");
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (const [from, to] of [
    ["2025-10-01", "2025-10-31"],
    ["2026-10-01", "2026-12-31"],
  ] as const)
    for (let d = from as string; d <= to; d = addDays(d, 1)) lines.push(`${d};${d};Cuisine;${ttc(d)};10;4`);
  await importSalesFile(A.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    content: lines.join("\n"),
    today: "2027-01-02",
  });
  await createExpense(A.ctx, {
    establishmentId,
    label: "Assurance fictive",
    category: "insurance",
    amountHt: "120.00",
    vatRate: "0",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    dataStatus: "real_unvalidated",
  } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("reculer d'une période à l'autre (C19-501)", () => {
  it.each([
    ["2027-01-02", ["Compte rendu du mois", "et le mois d'avant ?"], "6 000,00 €"],
    ["2027-01-02", ["Compte rendu du mois", "et celui d'avant ?", "et celui d'avant ?"], "3 100,00 €"],
    ["2026-12-20", ["Compte rendu du mois", "et le mois d'avant ?"], "6 000,00 €"],
    ["2026-12-20", ["Compte rendu du mois dernier", "et le mois d'avant ?"], "3 100,00 €"],
    ["2027-01-02", ["Bilan de l'année", "et l'année d'avant ?"], "1 550,00 €"],
  ] as const)("le %s : %j", async (day, questions, ca) => {
    const b = await suite(day, ...questions);
    expect(b.sujet).toBe("compte_rendu");
    expect(b.texte).toMatch(new RegExp(`^${ca} HT de ventes`));
  });

  it("« et les ventes ? » garde le mois montré", async () => {
    const b = await suite("2027-01-02", "Compte rendu du mois", "et les ventes ?");
    expect(b.texte).toContain("9 300,00 € HT");
  });
});

describe("la question suivante parle du même sujet", () => {
  it.each([
    [["TVA de décembre", "quand je la paie ?"], "Prochaines dates : TVA"],
    [["Les impôts", "quand je les paie ?"], "Prochaines dates : impôt sur les sociétés"],
    [["Loyer", "je le paie quand ?"], "Sorties d'argent prévues"],
    [["Salaires de décembre", "quand je les paie ?"], "Date des salaires"],
    [["Masse salariale de décembre", "combien par heure ?"], "Coût d'une heure de travail"],
  ] as const)("%j (C19-502, C19-503)", async (questions, titre) => {
    expect((await suite("2026-12-20", ...questions)).titre).toBe(titre);
  });

  it("« d'assurances », et non « de assurances » (C19-504)", async () => {
    const b = await suite("2027-01-02", "Combien j'ai payé en assurances cette année ?");
    expect(b.texte).toMatch(/120,00 € HT d'assurances?/);
  });
});

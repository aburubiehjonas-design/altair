/** IA.LTAIR : une charge fixe dont la facture n'est pas encore arrivée n'est pas une charge qui baisse (C19-194). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : deux restaurants, un seul loyer reçu pour novembre.
const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
let nino: string, lila: string;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string) => (await repondre(A.ctx, q, vue, null, NOW)).blocs[0]!;
const loyer = (
  establishmentId: string,
  mois: string,
  fin: string,
  category: "rent" | "insurance" = "rent",
  amountHt = "2000",
) =>
  createExpense(A.ctx, {
    establishmentId,
    category,
    label: "Charge fictive",
    amountHt,
    periodStart: `${mois}-01`,
    periodEnd: fin,
    vatRate: "0",
    dataStatus: "real_unvalidated",
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("LoyerAttendu");
  const companyId = (await createCompany(A.ctx, { legalName: "Loyer attendu SAS" })).id;
  nino = (await createEstablishment(A.ctx, { companyId, name: "Chez Nino" })).id;
  lila = (await createEstablishment(A.ctx, { companyId, name: "Chez Lila" })).id;
  for (const e of [nino, lila]) await loyer(e, "2026-10", "2026-10-31");
  await loyer(nino, "2026-11", "2026-11-30");
  await loyer(nino, "2026-10", "2026-10-31", "insurance", "300");
  await loyer(nino, "2026-11", "2026-11-30", "insurance", "100");
});
afterAll(async () => {
  await pool.end();
});

describe("charge fixe pas encore reçue", () => {
  it("le loyer d'un seul restaurant sur deux : la réponse dit lequel manque", async () => {
    const b = await un("combien je paie de loyer ?");
    expect(plat(b.texte)).toContain("2 000,00 € HT, contre 4 000,00 €");
    expect(b.certitude).toBe("partielle");
    expect(b.aSavoir?.join(" ")).toMatch(/Pas encore connue sur cette période.*\(Chez Lila\)/);
  });

  it("« quelle charge a baissé ? » ne donne pas ce loyer, mais garde l'assurance vraiment moins chère", async () => {
    const b = await un("quelle charge a baissé le mois dernier ?");
    expect(b.titre).toBe("Charges qui baissent");
    expect(b.tableau?.lignes.map((l) => plat(l[3]!))).toEqual(["200,00 €"]);
    expect(b.aSavoir?.join(" ")).toContain("Chez Lila");
  });

  it("« mes charges ont-elles baissé ? » ne conclut pas sur le total", async () => {
    const b = await un("mes charges ont-elles baissé le mois dernier ?");
    expect(b.texte).toContain("Je ne peux pas dire si le total a bougé");
    expect(b.texte).toMatch(/pas encore connues|des achats manquent/);
  });
});

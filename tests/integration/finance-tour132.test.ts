/**
 * Audit 360°, chantier 19, tour 132 : questions d'argent posées à IA.LTAIR, abonnements, ventes pour un bénéfice visé, heures
 * en perte, retard sur l'objectif (C19-362 à C19-365).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (q: string, avant: Contexte | null = null, ctx = T.ctx) => {
  const r = await repondre(ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
  const b = r.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " "), contexte: r.contexte };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour132");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour132 SAS" })).id;
  const cafe = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Bistrot Neuf" });
  for (const [category, label, amountHt] of [
    ["telecom_software", "Logiciel de caisse", "80"],
    ["telecom_software", "Box internet", "35"],
    ["rent", "Loyer", "2500"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId: cafe,
      category,
      label,
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      amountHt,
      vatRate: "20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    });
});
afterAll(async () => {
  await pool.end();
});

describe("Abonnements dits par IA.LTAIR (C19-362)", () => {
  it("le total de la page, sans le loyer, puis par an, puis dans un autre restaurant", async () => {
    const mois = await poser("combien je paie d'abonnements par mois");
    expect(mois.texte).toBe(
      "Environ 115,00 € HT par mois pour 2 abonnements, soit 1 380,00 € par an. Le plus cher : Logiciel de caisse, 80,00 € par mois.",
    );
    expect(mois.chiffres?.[0]?.figure).toMatchObject({ value: "115.00", status: "estimated" });
    const an = await poser("par an", mois.contexte);
    expect(an.texte).toContain("Environ 1 380,00 € HT par an pour 2 abonnements, soit 115,00 € par mois.");
    const neuf = await poser("et à Bistrot Neuf", an.contexte);
    expect(neuf.titre).toBe("Abonnements");
    expect(neuf.texte).toBe("Je ne vois aucun abonnement en cours dans vos factures et vos charges.");
  });
  it("sans le droit de voir la finance : aucun montant", async () => {
    const r = await poser("mes abonnements", null, { ...T.ctx, role: "chef" } as typeof T.ctx);
    expect(r.texte).not.toMatch(/€/);
  });
});

describe("Autres questions d'argent (C19-363 à C19-365)", () => {
  it.each([
    "quel ca pour gagner 5000 € par mois",
    "combien de ca il faut pour avoir 5000 € de bénéfice",
    "combien il me faut de ca pour faire 5000 € de bénéfice par mois",
  ])("« %s » : les ventes à faire, jamais le chiffre d'affaires du mois", async (q) => {
    const r = await poser(q);
    expect(r.titre.replace(/[\u202f\u00a0]/g, " ")).toBe("Ventes pour gagner 5 000,00 € en un mois");
  });
  it.each([
    "à quelle heure je perds de l'argent",
    "quelles heures ne sont pas rentables",
    "bénéfice heure par heure hier",
  ])("« %s » : renvoyée à la page Bénéfice, qui le calcule", async (q) => {
    const r = await poser(q);
    expect(r.titre).toBe("Le bénéfice heure par heure");
    expect(r.liens?.[0]?.href).toBe("/finance/benefice");
  });
  it("« je suis en retard ? » après l'objectif : l'objectif, et non les retards de l'équipe", async () => {
    const o = await poser("quel est mon objectif du mois");
    expect((await poser("je suis en retard ?", o.contexte)).sujet).toBe("objectif");
  });
});

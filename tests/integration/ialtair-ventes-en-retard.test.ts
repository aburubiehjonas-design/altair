/** IA.LTAIR : des ventes pas encore reçues ne passent pas pour une baisse (C19-177), même avec le seul droit de voir les ventes. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
let A: Awaited<ReturnType<typeof makeTenant>>;

/** Dernière vente reçue : le mardi 15/12/2026. 100 € et 10 couverts chaque jour depuis deux mois. */
const DERNIER = "2026-12-15";
const poser = async (q: string, jour: string, ctx: AccessContext = A.ctx) => {
  const b = (await repondre(ctx, q, vue, null, new Date(`${jour}T11:00:00Z`))).blocs[0]!;
  return {
    ...b,
    texte: plat(b.texte),
    points: (b.points ?? []).map(plat).join(" "),
    savoir: (b.aSavoir ?? []).join(" "),
  };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retard");
  const companyId = (await createCompany(A.ctx, { legalName: "Retard SAS" })).id;
  const est = (await createEstablishment(A.ctx, { companyId, name: "Table Fictive" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "retard",
      rowCount: 60,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: addDaysIso(DERNIER, -59),
      periodTo: DERNIER,
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    Array.from({ length: 60 }, (_, i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate: addDaysIso(DERNIER, -i),
      ticketRef: `T${i}`,
      formatVersion: 2,
      product: "Plat fictif",
      quantity: "10",
      amountHt: "100.00",
      vatRate: "0.1000",
      vatAmount: "10.00",
      amountTtc: "110.00",
      covers: 10,
      rowHash: `retard-${i}`,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("ventes récentes pas encore reçues", () => {
  it("compare les jours reçus seulement, et le dit", async () => {
    // Le 18, il manque le 16 et le 17 : 500 € sur 7 jours, face aux 5 mêmes jours d'avant.
    for (const ctx of [A.ctx, { ...A.ctx, role: "manager", permissions: new Set(["sales.view"]) } as AccessContext]) {
      const b = await poser("mon CA des 7 derniers jours", "2026-12-18", ctx);
      expect(b.texte).toContain("500,00 € HT");
      expect(b.points).toContain("CA HT stable par rapport à la période d'avant (du 4 au 8 décembre 2026)");
      expect(b.savoir).toContain("Ventes reçues jusqu'au 15/12/2026");
      expect(b.tableau?.colonnes ?? []).not.toContain("Avant");
    }
    const c = await poser("combien de couverts sur les 7 derniers jours", "2026-12-18");
    expect(c.points).toContain("Couverts stable par rapport à la période d'avant");
    expect(c.savoir).toContain("Ventes reçues jusqu'au 15/12/2026");
  });
  it("« par rapport à la semaine dernière » : la période demandée perd les mêmes jours", async () => {
    // Le vendredi 18 : lundi 14 et mardi 15 reçus, mercredi et jeudi non.
    const b = await poser("compare cette semaine à la semaine dernière", "2026-12-18");
    expect(b.texte).toContain("200,00 € HT");
    expect(b.texte).toContain("stable par rapport à la semaine dernière (du 7 au 8 décembre 2026)");
  });
  it("le compte rendu et les alertes s'arrêtent à la dernière vente reçue", async () => {
    const b = await poser("fais-moi le point de la semaine", "2026-12-18");
    expect(b.points).toContain("Ventes stable par rapport à la semaine d'avant");
    expect(b.savoir).toContain("Ventes reçues jusqu'au 15/12/2026 : calcul arrêté à ce jour");
    const r = await poser("bénéfice de cette semaine", "2026-12-18");
    expect(r.portee).toContain("du 14 au 15 décembre 2026");
  });
  it("à jour : la comparaison entière, sans remarque", async () => {
    const b = await poser("mon CA des 7 derniers jours", "2026-12-16");
    expect(b.texte).toContain("700,00 € HT");
    expect(b.points).toContain("(du 2 au 8 décembre 2026)");
    expect(b.savoir).not.toContain("Ventes reçues jusqu'au");
  });
});

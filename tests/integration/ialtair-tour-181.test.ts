/** IA.LTAIR : tour 181, plusieurs restaurants. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-181");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  const est = (await createEstablishment(T.ctx, { companyId, name: "Café Rive" })).id;
  const autre = (await createEstablishment(T.ctx, { companyId, name: "Brasserie Quai" })).id;
  for (const [n, [site, jours]] of (
    [
      [est, { "2026-12-23": "200.00", "2026-11-20": "500.00" }],
      [autre, { "2026-12-20": "900.00", "2026-12-23": "700.00", "2026-11-20": "1500.00" }],
    ] as [string, Record<string, string>][]
  ).entries()) {
    const [lot] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: T.ctx.organizationId,
        establishmentId: site,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: `tour181-${n}`,
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-01",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: T.ctx.userId,
      })
      .returning();
    await db.insert(schema.salesEntries).values(
      Object.entries(jours).map(([businessDate, amount]) => ({
        organizationId: T.ctx.organizationId,
        establishmentId: site,
        batchId: lot!.id,
        businessDate,
        ticketRef: `T${businessDate}`,
        formatVersion: 2,
        product: "Plat du jour",
        category: "Cuisine",
        quantity: "10",
        amountHt: amount,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: amount,
        covers: 50,
        rowHash: `abreges-${businessDate}`,
      })),
    );
  }
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 181", () => {
  it("compare les deux adresses après avoir parlé de chacune", async () => {
    const [b] = await poser("CA de la brasserie hier", "et le café ?", "l'écart ?");
    expect(plat(b!.texte)).toContain("Brasserie Quai vend le plus : 700,00 € HT");
    expect(plat(b!.texte)).toContain("500,00 € de plus");
  });
  it("dit quand une seule adresse a des ventes ce jour-là", async () => {
    const [b] = await poser("Le café fait mieux que la brasserie le dimanche ?");
    expect(b!.texte).toContain("Seul Brasserie Quai a des ventes reçues");
  });
  it("redonne chaque adresse sur « chacun »", async () => {
    const [b] = await poser("Mes deux restaurants ont fait combien en novembre ?", "chacun ?");
    expect(plat(b!.texte)).toContain("contre 500,00 € HT pour Café Rive");
  });
  it.each([
    ["Le café a progressé cette année ?", "Chiffre d'affaires"],
    ["Combien le café doit faire par jour pour être rentable ?", "Seuil de rentabilité"],
    ["Les factures du café ce mois-ci", "Factures d'achat"],
    ["Quel est le meilleur jour du café ?", "Ventes par jour de la semaine"],
    ["Le café a combien en banque ?", "Trésorerie"],
  ])("lit l'adresse, et non le produit : %s", async (q, titre) => {
    const [b] = await poser(q);
    expect([b!.titre, b!.portee?.endsWith("Café Rive")]).toEqual([titre, true]);
  });
  it("garde le café du catalogue quand on parle de son prix", async () => {
    for (const q of ["combien coûte le café", "le prix du café a augmenté"])
      expect((await poser(q))[0]!.sujet).toBe("prix_produit");
  });
  it.each([
    ["Je peux prêter Lou à la brasserie samedi ?", ["Un salarié dans votre autre restaurant"]],
    ["Quel restaurant a le plus de retards ?", ["Retards de l'équipe", "Retards de l'équipe"]],
    ["Quel restaurant coûte le plus en personnel ?", ["Masse salariale", "Masse salariale"]],
  ])("%s", async (q, titres) => {
    expect((await poser(q)).map((b) => b.titre)).toEqual(titres);
  });
  it("garde l'appareil et le degré annoncés quand on demande quoi faire", async () => {
    const [b] = await poser("mon frigo est à 9 degrés", "c'est grave ?");
    expect(plat(b!.texte)).toContain("À 9 °C, c'est hors limite");
    const [c] = await poser("le congélateur est trop chaud", "je fais quoi ?");
    expect(plat(c!.texte)).toContain("Congélateur : −18 °C au plus");
  });
  it.each([
    "Envoyer commande à Metro",
    "Envoyer devis à client",
    "Envoyer contrat à Paul",
    "Envoyer mail à équipe",
    "Déplacer réservation au samedi",
    "Déplacer Julie à midi",
    "Je peux envoyer Paul au marché",
    "Je peux envoyer Paul à la pharmacie",
    "Prêter argent au restaurant",
  ])("ne parle pas d'un autre restaurant : %s", async (q) => {
    expect((await poser(q)).map((b) => b.titre)).not.toContain("Un salarié dans votre autre restaurant");
  });
  it.each(["Je peux envoyer Lou dans mon autre restaurant ?", "Faire travailler Lou au café demain"])(
    "%s",
    async (q) => {
      expect((await poser(q))[0]!.titre).toBe("Un salarié dans votre autre restaurant");
    },
  );
});

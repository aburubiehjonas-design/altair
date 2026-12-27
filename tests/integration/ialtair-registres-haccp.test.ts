/** IA.LTAIR répond d'après les registres de l'appli HACCP (tour 132). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { startCooling } from "@/lib/services/haccp/haccp-cooling";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
const NOW = new Date("2026-12-24T11:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const dire = async (q: string, t = A) => (await repondre(t.ctx, q, vue, null, NOW)).blocs[0]!;
const org = () => ({ organizationId: A.ctx.organizationId, establishmentId: est });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres");
  const co = await createCompany(A.ctx, { legalName: "Registres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("registres vides", () => {
  it.each([
    ["Quels lots sont rappelés ?", "Aucun rappel officiel"],
    ["Quels produits périment aujourd'hui ?", "Aucun produit entamé"],
    ["Combien d'écarts sont ouverts ?", "Aucun écart n'est ouvert"],
    ["Quels refroidissements sont en cours ?", "Aucun refroidissement n'est en cours"],
    ["Quelles livraisons ont été refusées ?", "Aucune réception n'est notée"],
    ["Le nettoyage est-il fait ?", "Aucun plan de nettoyage"],
    ["montre-moi les relevés d'hier", "Aucune température n'a été relevée"],
  ])("%s", async (q, attendu) => {
    const b = await dire(q);
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain(attendu);
  });
});

describe("registres remplis", () => {
  beforeAll(async () => {
    const CA = schema.haccpCorrectiveActions;
    const ecart = (source: "rappel_fournisseur" | "tiac" | "huile", title: string) => ({
      ...org(),
      source,
      title,
      dedupKey: `${source}:essai`,
      detectedAt: new Date("2026-12-23T09:00:00Z"),
    });
    await db
      .insert(CA)
      .values([
        ecart("rappel_fournisseur", "Rappel fournisseur : Crème, lot L-T33"),
        ecart("tiac", "Suspicion : 3 malades"),
        ecart("huile", "Huile à changer"),
      ]);
    const etiquette = (productLabel: string, dlc: string, cancelledAt: Date | null = null) => ({
      ...org(),
      productLabel,
      usage: "ouverture",
      dlc,
      takenAt: new Date("2026-12-22T09:00:00Z"),
      recordedBy: A.userId,
      cancelledAt,
      cancelledBy: cancelledAt ? A.userId : null,
      cancelReason: cancelledAt ? "Erreur" : null,
    });
    await db
      .insert(schema.traceLabels)
      .values([
        etiquette("Sauce tomate", "2026-12-23"),
        etiquette("Crème liquide", "2026-12-24"),
        etiquette("Lait annulé", "2026-12-24", NOW),
        etiquette("Fond de veau", "2027-01-10"),
      ]);
    const reception = (supplierName: string, decision: string, conform: boolean, receivedAt: string) => ({
      ...org(),
      supplierName,
      decision,
      conform,
      receivedAt: new Date(receivedAt),
      problem: conform ? null : "Camion trop chaud",
      correctiveAction: conform ? null : "Marchandise renvoyée",
      recordedBy: A.userId,
    });
    await db
      .insert(schema.receptionControls)
      .values([
        reception("Halles", "accepte", true, "2026-12-23T07:00:00Z"),
        reception("Marée", "refuse", false, "2026-12-24T07:00:00Z"),
        reception("Primeur", "accepte_reserve", false, "2026-12-20T07:00:00Z"),
      ]);
    await startCooling(A.ctx, {
      establishmentId: est,
      productLabel: "Blanquette",
      method: "cellule",
      temperature: "75",
    });
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plan de travail", frequency: "jour", method: null });
  });

  it("un lot rappelé par le fournisseur est dit en premier, sans la suspicion de malades", async () => {
    const b = await dire("Quels lots sont rappelés ?");
    expect(b.texte).toMatch(/^1 rappel signalé par votre équipe est encore ouvert : ne servez pas ces produits\./);
    expect(b.points).toEqual(["Crème, lot L-T33, signalé le 23/12/2026."]);
    expect(b.liens![0]!.href).toContain("/haccp/actions-correctives");
  });
  it("les produits entamés dépassés et du jour, sans l'étiquette annulée", async () => {
    const b = await dire("Quels produits périment aujourd'hui ?");
    expect(b.tableau!.lignes).toEqual([
      ["Sauce tomate", "23/12/2026", "À jeter"],
      ["Crème liquide", "24/12/2026", "Dernier jour"],
    ]);
  });
  it("les écarts ouverts, avec leur origine", async () => {
    const b = await dire("Combien d'écarts sont ouverts ?");
    expect(b.texte).toBe("3 écarts sont encore ouverts. Le plus ancien date du 23/12/2026.");
    expect(b.tableau!.lignes).toHaveLength(3);
  });
  it("les livraisons refusées, celle de ce matin comprise", async () => {
    const b = await dire("Quelles livraisons ont été refusées ?");
    expect(b.texte).toContain("1 livraison refusée, 1 autre acceptée malgré un problème");
    expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Marée", "Primeur"]);
    expect(b.liens![0]!.href).toContain("/haccp/receptions");
  });
  it("le refroidissement en cours et le nettoyage qui reste", async () => {
    expect((await dire("Quels refroidissements sont en cours ?")).tableau!.lignes[0]![0]).toBe("Blanquette");
    expect((await dire("Le nettoyage est-il fait ?")).texte).toContain("Pas encore : 1 nettoyage reste à faire sur 1");
  });
  it("rien d'un autre restaurant", async () => {
    const B = await makeTenant("Voisin");
    const co = await createCompany(B.ctx, { legalName: "Voisin SAS" });
    await createEstablishment(B.ctx, { companyId: co.id, name: "Voisin" });
    expect((await dire("Combien d'écarts sont ouverts ?", B)).texte).toContain("Aucun écart");
    expect((await dire("Quels lots sont rappelés ?", B)).texte).not.toContain("signalé");
  });
});

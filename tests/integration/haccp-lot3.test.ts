/**
 * Lot 3 HACCP (audit v0.610) : méthode HACCP (HX-06), rappel de lot (HX-07), alertes sanitaires (HX-09).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { inflateSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import {
  haccpPms,
  haccpPmsPdf,
  pmsReview,
  savePmsCcpAnswers,
  savePmsFamilies,
  validatePms,
} from "@/lib/services/haccp/haccp-pms";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { matchesSearch } from "@/lib/services/haccp/haccp-history";
import { listTraces } from "@/lib/services/haccp/haccp-trace-lecture";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import {
  openSanitaryAlerts,
  recalledLotNotice,
  recalledLots,
  startSupplierRecall,
  startTiacSuspicion,
} from "@/lib/services/haccp/haccp-alerts";
import { answerKey } from "@/lib/haccp/ccp";
import { makeTenant, resetTestDatabase } from "./helpers";

// HX-05 (v0.612) : un plan incomplet ne se valide plus. Ici, le plan est rendu complet (sections manquantes « à valider »)
// pour tester la revue annuelle après validation.
vi.mock("@/lib/haccp/pms", async (orig) => {
  const m = await orig<typeof import("@/lib/haccp/pms")>();
  return {
    ...m,
    buildPms: (input: Parameters<typeof m.buildPms>[0]) => {
      const r = m.buildPms(input);
      return {
        ...r,
        sections: r.sections.map((s) => ({
          ...s,
          status: s.status === "manquant" ? ("a_valider" as const) : s.status,
          blocks: s.blocks.filter((b) => b.kind !== "missing"),
        })),
        todo: [],
        counts: { ...r.counts, a_valider: r.counts.a_valider + r.counts.manquant, manquant: 0 },
      };
    },
  };
});

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, cook: AccessContext;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const day = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** Texte d'un PDF ALTAIR (pdf-lib, polices standard) : flux décompressés, chaînes hexadécimales décodées. */
async function pdfText(bytes: Uint8Array) {
  await PDFDocument.load(bytes);
  const raw = Buffer.from(bytes).toString("latin1");
  const out: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const h of body.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) out.push(Buffer.from(h[1]!, "hex").toString("latin1"));
  }
  return out.join(" ");
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MethodeHaccp");
  B = await makeTenant("MethodeVoisin");
  const co = await createCompany(A.ctx, { legalName: "Méthode SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Liaison" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Gare" })).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("HX-06 : diagrammes de fabrication et CCP", () => {
  it("liaison froide : diagramme déduit de la cellule, au moins un CCP justifié, réponses confirmées en un envoi", async () => {
    await saveEquipment(A.ctx, null, { establishmentId: est, name: "Cellule", kind: "cellule", tempMax: "3" });
    let p = await haccpPms(A.ctx, est);
    expect(p.method.deduced).toBe(true);
    expect(p.method.families).toContain("liaison_froide");
    const lf = p.method.diagrams.find((d) => d.family === "liaison_froide")!;
    expect(lf.steps.map((s) => s.step)).toEqual([
      "reception",
      "stockage_froid",
      "preparation",
      "cuisson",
      "refroidissement",
      "conservation_froid",
      "remise_temperature",
      "service",
    ]);
    expect(lf.confirmed).toBe(false);
    const ccp = lf.steps.filter((s) => s.cls === "CCP");
    expect(ccp.length).toBeGreaterThanOrEqual(1);
    expect(ccp.every((s) => s.why.length > 10)).toBe(true);
    const plan = JSON.stringify(p.sections.find((s) => s.id === "plan-haccp"));
    expect(plan).toContain("Diagramme « Cuit à l'avance, refroidi (liaison froide) »");
    expect(plan).toContain("CCP : ");

    // Le responsable confirme : refroidissement reste CCP ; il dit « non » à Q1 pour le service.
    const answers = Object.fromEntries(lf.steps.map((s) => [answerKey("liaison_froide", s.step), s.answers]));
    answers[answerKey("liaison_froide", "service")] = [false, false, false, false];
    await savePmsCcpAnswers(A.ctx, { establishmentId: est, family: "liaison_froide", answers });
    p = await haccpPms(A.ctx, est);
    const after = p.method.diagrams.find((d) => d.family === "liaison_froide")!;
    expect(after.confirmed).toBe(true);
    expect(after.steps.find((s) => s.step === "refroidissement")!.cls).toBe("CCP");
    expect(after.steps.find((s) => s.step === "service")!.cls).toBe("BPH");
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "haccp.pms_ccp")),
      );
    expect(audit).toBeTruthy();
  });

  it("familles choisies par le responsable ; refus pour un salarié, une famille inconnue ou une réponse incomplète", async () => {
    await savePmsFamilies(A.ctx, { establishmentId: est, families: ["liaison_froide", "froid"] });
    let p = await haccpPms(A.ctx, est);
    expect(p.method.deduced).toBe(false);
    expect(p.method.families).toEqual(["froid", "liaison_froide"]);
    await expect(savePmsFamilies(cook, { establishmentId: est, families: ["froid"] })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(savePmsFamilies(A.ctx, { establishmentId: est, families: ["inconnue"] })).rejects.toThrow();
    await expect(savePmsCcpAnswers(A.ctx, { establishmentId: est, family: "froid", answers: {} })).rejects.toThrow(
      /4 questions/,
    );
    await expect(savePmsFamilies(B.ctx, { establishmentId: est, families: ["froid"] })).rejects.toThrow();
    // Aucune case : retour à la déduction.
    expect(await savePmsFamilies(A.ctx, { establishmentId: est, families: [] })).toEqual({ deduites: true });
    p = await haccpPms(A.ctx, est);
    expect(p.method.deduced).toBe(true);
  });

  it("revue annuelle : absente avant validation, datée dans le PDF après validation", async () => {
    let p = await haccpPms(A.ctx, est);
    expect(p.review).toEqual({ lastOn: null, dueOn: null, overdue: true });
    let text = await pdfText((await haccpPmsPdf(A.ctx, est)).bytes);
    expect(text).toContain("Revue annuelle du plan : aucune revue");
    await validatePms(A.ctx, est, "Chef");
    p = await haccpPms(A.ctx, est);
    const today = day(new Date());
    expect(p.review.lastOn).toBe(today);
    expect(p.review.dueOn).toBe(`${Number(today.slice(0, 4)) + 1}${today.slice(4)}`);
    expect(p.review.overdue).toBe(false);
    expect(p.validation?.upToDate).toBe(true);
    text = await pdfText((await haccpPmsPdf(A.ctx, est)).bytes);
    expect(text).toContain("Revue annuelle du plan");
    expect(text).toContain("prochaine au plus tard");
    expect(text).toContain("Diagramme");
    expect(pmsReview(new Date("2025-01-10T10:00:00Z"), new Date("2026-02-01T10:00:00Z")).overdue).toBe(true);
  });
});

describe("HX-07 : le rappel d'un lot retrouve les préparations", () => {
  it("étiquette « Steak haché » lot LOT-ABC123 → préparation « Burger du jour » et sites concernés", async () => {
    const taken = ago(2);
    await db.insert(schema.traceLabels).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      takenAt: taken,
      productLabel: "Steak haché",
      lotNumber: "LOT-ABC123",
      dlc: day(ago(-3)),
      usage: "production",
      productionName: "Burger du jour",
      recordedBy: A.ctx.userId,
    });
    const base = {
      organizationId: A.ctx.organizationId,
      dlc: day(ago(-1)),
      shelfLifeDays: 3,
      format: "62x100",
      printedBy: A.ctx.userId,
    };
    await db.insert(schema.kitchenLabels).values([
      {
        ...base,
        establishmentId: est,
        kind: "production",
        productLabel: "Burger du jour",
        lotNumber: "L-TEST-01",
        producedAt: ago(1),
        ingredients: [
          { name: "Pain", allergens: ["gluten"] },
          { name: "Steak haché", allergens: [] },
        ],
      },
      // Entame au second site : le lot fournisseur est noté sur l'étiquette DLC secondaire.
      {
        ...base,
        establishmentId: est2,
        kind: "ouverture",
        productLabel: "Steak haché",
        lotNumber: "L-TEST-02",
        supplierLot: "LOT-ABC123",
        producedAt: ago(1),
      },
      {
        ...base,
        establishmentId: est2,
        kind: "production",
        productLabel: "Tartare maison",
        lotNumber: "L-TEST-03",
        producedAt: ago(1),
        ingredients: [{ name: "Sauce", allergens: [], parts: [{ name: "Steak haché frais", allergens: [] }] }],
      },
      // Hors de la vie du lot : non rattachée.
      {
        ...base,
        establishmentId: est,
        kind: "production",
        productLabel: "Burger ancien",
        lotNumber: "L-TEST-04",
        producedAt: ago(30),
        ingredients: [{ name: "Steak haché", allergens: [] }],
      },
    ]);
    const t0 = Date.now();
    const r = await searchLot(A.ctx, [est, est2], "LOT-ABC123");
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.labels.map((l) => l.productLabel)).toContain("Steak haché");
    const byLot = Object.fromEntries(r.preparations.map((p) => [p.lotNumber, p]));
    expect(byLot["L-TEST-01"]).toMatchObject({
      productLabel: "Burger du jour",
      link: "ingredient",
      via: "Steak haché",
    });
    expect(byLot["L-TEST-02"]).toMatchObject({ link: "lot" });
    expect(byLot["L-TEST-03"]).toMatchObject({ productLabel: "Tartare maison", link: "ingredient" });
    expect(byLot["L-TEST-04"]).toBeUndefined();
    expect(r.sites).toEqual(["Bistrot Gare", "Bistrot Liaison"]);
    // Autre organisation : rien.
    await expect(searchLot(B.ctx, [est], "LOT-ABC123")).rejects.toThrow();
  });

  it("C12-312 : le n° de lot d'une sauce maison retrouve les plats faits avec elle", async () => {
    const base = {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "production",
      dlc: day(ago(-1)),
      shelfLifeDays: 3,
      format: "62x100",
      printedBy: A.ctx.userId,
    };
    const avecSauce = [
      { name: "Sauce gribiche", allergens: ["oeufs"], parts: [{ name: "Œufs", allergens: ["oeufs"] }] },
    ];
    await db.insert(schema.kitchenLabels).values([
      { ...base, productLabel: "Sauce gribiche", lotNumber: "L-GRI-1", producedAt: ago(2) },
      { ...base, productLabel: "Tête de veau", lotNumber: "L-GRI-2", producedAt: ago(1), ingredients: avecSauce },
      { ...base, productLabel: "Salade verte", lotNumber: "L-GRI-3", producedAt: ago(1) },
      { ...base, productLabel: "Ancienne tête", lotNumber: "L-GRI-4", producedAt: ago(30), ingredients: avecSauce },
      {
        ...base,
        establishmentId: est2,
        productLabel: "Tête du voisin",
        lotNumber: "L-GRI-5",
        producedAt: ago(1),
        ingredients: avecSauce,
      },
    ]);
    const r = await searchLot(A.ctx, [est, est2], "L-GRI-1");
    expect(r.preparations.map((p) => [p.lotNumber, p.link, p.via])).toEqual([
      ["L-GRI-1", "lot", null],
      ["L-GRI-2", "ingredient", "Sauce gribiche"],
    ]);
  });
});

describe("HX-09 : alertes sanitaires", () => {
  it("C01-126 : accents différents et production notée, le produit cité est le bon", async () => {
    const base = {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      dlc: day(ago(-1)),
      shelfLifeDays: 3,
      format: "62x100",
      printedBy: A.ctx.userId,
      kind: "production",
      producedAt: ago(1),
    };
    const photo = { organizationId: A.ctx.organizationId, establishmentId: est, takenAt: ago(2), dlc: day(ago(-3)) };
    await db.insert(schema.traceLabels).values([
      { ...photo, productLabel: "Beurre doux", lotNumber: "ZK-88", usage: "production", recordedBy: A.ctx.userId },
      {
        ...photo,
        productLabel: "Crème épaisse",
        lotNumber: "ZK-88",
        usage: "production",
        productionName: "Sauce du chef",
        recordedBy: A.ctx.userId,
      },
    ]);
    await db.insert(schema.kitchenLabels).values([
      { ...base, productLabel: "Quiche", lotNumber: "L-ZK-1", ingredients: [{ name: "CREME EPAISSE", allergens: [] }] },
      { ...base, productLabel: "Sauce du chef", lotNumber: "L-ZK-2", ingredients: [] },
    ]);
    const r = await searchLot(A.ctx, [est], "ZK-88");
    const by = Object.fromEntries(r.preparations.map((p) => [p.lotNumber, p]));
    expect(by["L-ZK-1"]).toMatchObject({ link: "ingredient", via: "Crème épaisse" });
    expect(by["L-ZK-2"]).toMatchObject({ link: "production", via: "Crème épaisse" });
  });

  it("C01-218 : un lot se retrouve quelle que soit sa ponctuation, sans confondre deux numéros", async () => {
    const photo = {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      takenAt: ago(1),
      usage: "reception",
      recordedBy: A.ctx.userId,
    };
    await db.insert(schema.traceLabels).values([
      { ...photo, productLabel: "Lait A", lotNumber: "L-70 812" },
      { ...photo, productLabel: "Lait B", lotNumber: "Lot 70812" },
      { ...photo, productLabel: "Lait C", lotNumber: "970812" },
      { ...photo, productLabel: "Lait D", lotNumber: "N° de lot : B-70955" },
    ]);
    for (const q of ["L70812", "lot n° 70812", "L 70812"])
      expect((await searchLot(A.ctx, [est], q)).labels.map((l) => l.productLabel).sort()).toEqual(["Lait A", "Lait B"]);
    // CA01-09 : lot qui commence par une lettre.
    for (const q of ["Lot B70955", "B 70955"])
      expect((await searchLot(A.ctx, [est], q)).labels.map((l) => l.productLabel)).toEqual(["Lait D"]);
    // C01-219 : même règle dans la liste de traçabilité et dans l'historique.
    const period = { from: day(ago(5)), to: day(ago(0)) };
    const names = (l: { productLabel: string }[]) => l.map((x) => x.productLabel).sort();
    expect(names(await listTraces(A.ctx, [est], period, { search: "L70812" }))).toEqual(["Lait A", "Lait B"]);
    expect(matchesSearch({ item: "Halles", detail: "BL 12 · Lait (lot L-70 812)" }, "Lot 70812")).toBe(true);
    expect(matchesSearch({ item: "Halles", detail: "Lait (lot 970812)" }, "L70812")).toBe(false);
  });

  it("rappel fournisseur : un écart par site concerné, idempotent, préparations listées", async () => {
    const r = await startSupplierRecall(cook, {
      establishmentIds: [est, est2],
      fallbackEstablishmentId: est,
      product: "Steak haché",
      lot: "LOT-ABC123",
      supplier: "Boucherie Test",
    });
    expect(r.opened.map((o) => o.establishmentName).sort()).toEqual(["Bistrot Gare", "Bistrot Liaison"]);
    expect(r.found.preparations.length).toBeGreaterThanOrEqual(3);
    const rows = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.source, "rappel_fournisseur"));
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.createdBy === cook.userId && !x.closedAt)).toBe(true);
    expect(rows.find((x) => x.establishmentId === est)!.detail).toContain("Burger du jour");
    expect(rows[0]!.detail).toContain("DDPP");
    // Deuxième envoi (double clic) : pas de doublon.
    const again = await startSupplierRecall(cook, {
      establishmentIds: [est, est2],
      product: "Steak haché",
      lot: " lot-abc123 ",
    });
    expect(again.opened.map((o) => o.actionId).sort()).toEqual(r.opened.map((o) => o.actionId).sort());
    // C01-022 : même n° de lot, autre produit : un écart de plus, l'ancien reste.
    const other = await startSupplierRecall(cook, {
      establishmentIds: [est],
      product: "Bavette",
      lot: "LOT-ABC123",
    });
    expect(r.opened.map((o) => o.actionId)).not.toContain(other.opened[0]!.actionId);
    // Lot inconnu : écart sur le site choisi seulement.
    const none = await startSupplierRecall(cook, {
      establishmentIds: [est, est2],
      fallbackEstablishmentId: est2,
      product: "Fromage",
      lot: "INCONNU-9",
    });
    expect(none.opened.map((o) => o.establishmentId)).toEqual([est2]);
    // Appli HACCP, tour 33 : chaque site voit ses lots rappelés en rouge tant que l'écart est ouvert.
    const sujets = async (e: string) => (await openSanitaryAlerts(cook, e)).map((a) => a.subject).sort();
    expect(await sujets(est)).toEqual(["Bavette (lot LOT-ABC123)", "Steak haché (lot LOT-ABC123)"]);
    expect(await sujets(est2)).toEqual(["Fromage (lot INCONNU-9)", "Steak haché (lot LOT-ABC123)"]);
    // Tour 34 : le même lot étiqueté ou livré ensuite, quels que soient les espaces et la casse ; un morceau ne suffit pas.
    expect(await recalledLots(cook, [" inconnu-9", "INCONNU", null, "lot-abc123"])).toEqual([
      "inconnu-9",
      "lot-abc123",
    ]);
    expect(await recalledLotNotice(cook, "INCONNU-9")).toContain("ne pas l'utiliser");
    // C01-218 : le même lot écrit sans tiret, avec « Lot » devant.
    expect(await recalledLots(cook, ["Lot inconnu9", "INCONNU9", "INCONNU-8"])).toEqual(["Lot inconnu9", "INCONNU9"]);
    expect(await recalledLots(B.ctx, ["INCONNU-9"])).toEqual([]);
    await closeCorrectiveAction(A.ctx, none.opened[0]!.actionId, "Lot rendu au fournisseur, rien servi");
    expect(await sujets(est2)).toEqual(["Steak haché (lot LOT-ABC123)"]);
    expect(await recalledLotNotice(cook, "INCONNU-9")).toBeNull();
    await expect(openSanitaryAlerts(B.ctx, est)).rejects.toThrow();
    await expect(
      startSupplierRecall(B.ctx, { establishmentIds: [est], product: "X produit", lot: "LOT-1" }),
    ).rejects.toThrow();
    await expect(
      startSupplierRecall({ ...A.ctx, role: "viewer" }, { establishmentIds: [est], product: "Xx", lot: "LOT-1" }),
    ).rejects.toThrow();
  });

  it("suspicion de TIAC : un écart, plats témoins listés, démarches rappelées, jamais dans le futur", async () => {
    const meal = day(ago(1));
    await db.insert(schema.kitchenLabels).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "temoin",
      productLabel: "Blanquette",
      lotNumber: "L-TEMOIN-1",
      producedAt: ago(1),
      dlc: day(ago(-4)),
      shelfLifeDays: 5,
      format: "62x29",
      printedBy: A.ctx.userId,
    });
    const r = await startTiacSuspicion(cook, {
      establishmentId: est,
      mealDate: meal,
      dishes: "Blanquette, riz",
      sickCount: "4",
      symptoms: "vomissements",
    });
    expect(r.witnesses.map((w) => w.lotNumber)).toEqual(["L-TEMOIN-1"]);
    expect(r.steps.join(" ")).toContain("ARS");
    const [row] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.id, r.actionId));
    expect(row).toMatchObject({ source: "tiac", establishmentId: est });
    expect(row!.detail).toContain("L-TEMOIN-1");
    expect(row!.detail).toContain("4 malades signalés");
    const again = await startTiacSuspicion(cook, { establishmentId: est, mealDate: meal, dishes: "Blanquette" });
    expect(again.actionId).toBe(r.actionId);
    // C01-022 : d'autres malades signalés ensuite ne sont plus perdus, un écart numéroté s'ouvre (registre en ajout seul).
    const more = await startTiacSuspicion(cook, {
      establishmentId: est,
      mealDate: meal,
      dishes: "Blanquette",
      sickCount: "14",
    });
    expect(more.actionId).not.toBe(r.actionId);
    const sameMore = await startTiacSuspicion(cook, {
      establishmentId: est,
      mealDate: meal,
      dishes: "blanquette",
      sickCount: "14",
    });
    expect(sameMore.actionId).toBe(more.actionId);
    // Deux écarts pour le même repas : une seule ligne au bandeau.
    expect((await openSanitaryAlerts(cook, est)).filter((a) => a.kind === "tiac")).toHaveLength(1);
    await expect(
      startTiacSuspicion(cook, { establishmentId: est, mealDate: day(ago(-2)), dishes: "Plat du jour" }),
    ).rejects.toThrow(/futur/);
    await expect(startTiacSuspicion(B.ctx, { establishmentId: est, mealDate: meal, dishes: "Plat" })).rejects.toThrow();
    // Le registre garde l'écart : jamais supprimé.
    await expect(
      db.delete(schema.haccpCorrectiveActions).where(eq(schema.haccpCorrectiveActions.id, r.actionId)),
    ).rejects.toThrow();
  });
});

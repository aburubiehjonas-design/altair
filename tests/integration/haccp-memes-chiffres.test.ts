/**
 * Historique, synthèse du lien contrôleur, dossier PDF et IA.LTAIR comptent les mêmes enregistrements (audit 360°, chantier 01,
 * tour 111, C01-419 à C01-421) : valables, non conformes, sans les annulés, sur la journée HACCP de 4 h à 4 h.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { readDossier } from "@/lib/services/haccp/haccp-dossier-lecture";
import { dossierCounts } from "@/lib/services/haccp/haccp-dossier-synthese";
import {
  filtreNonConformes,
  haccpHistoryExport,
  haccpHistoryPage,
  type HistoryModule,
} from "@/lib/services/haccp/haccp-history";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { repondre } from "@/lib/services/steering/ialtair";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const DEC = { from: "2026-12-01", to: "2026-12-24" };
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

/** Un bon, un mauvais, un annulé, et un noté à 2 h du matin le 1er : il appartient à la journée du 30 novembre. */
const JOURS = [
  { at: new Date("2026-12-24T08:00:00Z"), conform: false, cancelled: false },
  { at: new Date("2026-12-10T08:00:00Z"), conform: true, cancelled: false },
  { at: new Date("2026-12-11T08:00:00Z"), conform: false, cancelled: true },
  { at: new Date("2026-12-01T01:00:00Z"), conform: false, cancelled: false },
];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Chiffres");
  const co = await createCompany(A.ctx, { legalName: "Chiffres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot des chiffres" })).id;
  const base = { organizationId: A.ctx.organizationId, establishmentId: est };
  const frigo = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Frigo",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
  } as never);
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  const tache = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plans", frequency: "jour" } as never);
  const liste = await saveChecklistTemplate(A.ctx, null, {
    establishmentId: est,
    name: "Ouverture",
    items: ["Propre"],
  });
  const annule = (x: (typeof JOURS)[number]) =>
    x.cancelled ? { cancelledAt: NOW, cancelledBy: A.userId, cancelReason: "Erreur de saisie" } : {};
  const par = { recordedBy: A.userId };
  const poser = async (table: unknown, ligne: (x: (typeof JOURS)[number]) => object) => {
    await db.insert(table as never).values(JOURS.map((x) => ({ ...base, ...ligne(x), ...annule(x) })) as never);
  };
  const action = (x: { conform: boolean }) => (x.conform ? null : "Corrigé aussitôt");
  await poser(schema.temperatureReadings, (x) => ({
    ...par,
    equipmentId: frigo.id,
    temperature: x.conform ? "3" : "9",
    minAllowed: "0",
    maxAllowed: "4",
    conform: x.conform,
    correctiveAction: action(x),
    readAt: x.at,
  }));
  await poser(schema.receptionControls, (x) => ({
    ...par,
    supplierName: "Halles",
    decision: x.conform ? "accepte" : "refuse",
    conform: x.conform,
    problem: x.conform ? null : "Trop chaud",
    correctiveAction: action(x),
    receivedAt: x.at,
  }));
  for (const kind of ["refroidissement", "remise_en_temperature"])
    await poser(schema.productTemperatures, (x) => ({
      ...par,
      kind,
      productLabel: "Blanquette",
      startAt: x.at,
      startTemp: "70",
      endAt: new Date(x.at.getTime() + 3_600_000),
      endTemp: "8",
      status: "termine",
      conform: x.conform,
      correctiveAction: action(x),
      maxMinutes: 120,
      dangerMinutes: 60,
    }));
  await poser(schema.oilChecks, (x) => ({
    ...par,
    equipmentId: frigo.id,
    kind: "controle",
    polarPct: x.conform ? "12" : "27",
    conform: x.conform,
    correctiveAction: action(x),
    checkedAt: x.at,
  }));
  await poser(schema.cleaningRecords, (x) => ({ ...par, taskId: tache.id, doneAt: x.at }));
  await poser(schema.checklistRuns, (x) => ({
    ...par,
    templateId: liste.id,
    templateName: "Ouverture",
    answers: [{ label: "Propre", answer: x.conform ? "oui" : "non", comment: action(x) }],
    yesCount: x.conform ? 1 : 0,
    noCount: x.conform ? 0 : 1,
    naCount: 0,
    doneAt: x.at,
  }));
  await poser(schema.traceLabels, (x) => ({ ...par, productLabel: "Crème", usage: "ouverture", takenAt: x.at }));
  let n = 0;
  for (const kind of ["decongelation", "temoin"])
    await poser(schema.kitchenLabels, (x) => ({
      kind,
      productLabel: "Crevettes",
      lotNumber: `L-${++n}`,
      producedAt: x.at,
      dlc: "2026-12-26",
      shelfLifeDays: 2,
      format: "62x29",
      copies: 1,
      printedBy: A.userId,
    }));
  const [thermo] = await db
    .insert(schema.haccpThermometers)
    .values({ ...base, name: "Sonde de cuisine", kind: "sonde", createdBy: A.userId } as never)
    .returning();
  await poser(schema.thermometerChecks, (x) => ({
    ...par,
    thermometerId: thermo!.id,
    measured: x.conform ? "0" : "3",
    deviation: x.conform ? "0" : "3",
    conform: x.conform,
    action: x.conform ? null : "retire",
    checkedAt: x.at,
  }));
  // Notés au jour : le passage du 30 novembre est hors période, comme la saisie de 2 h du matin.
  const visite = (x: (typeof JOURS)[number]) =>
    x.at.getTime() === JOURS[3]!.at.getTime() ? "2026-11-30" : x.at.toISOString().slice(0, 10);
  await poser(schema.pestControlVisits, (x) => ({
    ...par,
    visitOn: visite(x),
    kind: "curatif",
    activity: x.conform ? "aucune" : "faible",
    pests: [],
  }));
  await poser(schema.labVisits, (x) => ({
    ...par,
    visitOn: visite(x),
    result: x.conform ? "conforme" : "non_conforme",
  }));
});
afterAll(async () => {
  await pool.end();
});

/** Registre de l'historique, et son nom dans la synthèse et dans le dossier. */
const REGISTRES: [HistoryModule, string, string, number | null][] = [
  ["temperatures", "Relevés de température", "Relevés de température", 1],
  ["receptions", "Contrôles à réception", "Contrôles à réception", 1],
  ["refroidissement", "Refroidissements rapides", "Refroidissements rapides", 1],
  ["produit", "Températures produit", "Températures produit", 1],
  ["huiles", "Huiles de friture", "Huiles de friture", 1],
  ["nettoyage", "Plan de nettoyage", "Nettoyage", null],
  ["checklists", "Listes de contrôle", "Listes de contrôle", 1],
  ["tracabilite", "Traçabilité (étiquettes)", "Traçabilité (étiquettes)", null],
  ["thermometres", "Vérifications des thermomètres", "Vérifications des thermomètres", 1],
  ["laboratoire", "Analyses du laboratoire", "Analyses du laboratoire", 1],
];

describe("les mêmes chiffres partout", () => {
  it.each(REGISTRES)("%s", async (module, synthese, dossier, mauvais) => {
    const page = await haccpHistoryPage(A.ctx, [est], module, DEC, { size: 50 });
    expect([page.active, page.nonConform, page.cancelled]).toEqual([2, mauvais ?? 0, 1]);
    const { rows } = await haccpHistoryExport(A.ctx, [est], module, DEC, null);
    expect(rows.filter((r) => !r.cancelledAt)).toHaveLength(page.active);
    expect(rows.filter((r) => !r.cancelledAt && r.conform === false)).toHaveLength(page.nonConform);
    const s = await haccpPeriodSummary(A.ctx.organizationId, est, DEC);
    expect([...s.counts, ...s.suivis].find((c) => c.label === synthese)).toEqual({
      label: synthese,
      total: page.active,
      nonConform: mauvais,
    });
    const d = dossierCounts(await readDossier(A.ctx, est, DEC, NOW, db, 1000)).find((c) => c.label === dossier)!;
    expect([d.n, d.nc, d.cancelled]).toEqual([page.active, page.nonConform, page.cancelled]);
  });

  // Tour 215 de l'appli HACCP : la tuile « 5 non conformes » ouvrait 1 475 relevés où il fallait chercher les mauvais.
  it.each(REGISTRES.filter((r) => r[3] !== null))("%s : les non conformes seulement", async (module) => {
    expect(filtreNonConformes(module)).toBe(true);
    const page = await haccpHistoryPage(A.ctx, [est], module, DEC, { size: 50, nc: true });
    expect([page.active, page.nonConform, page.cancelled, page.shown.length]).toEqual([1, 1, 1, 2]);
    const { rows } = await haccpHistoryExport(A.ctx, [est], module, DEC, null, undefined, undefined, true);
    expect(rows.map((r) => r.id)).toEqual(page.shown.map((r) => r.id));
    expect(rows.every((r) => r.conform === false)).toBe(true);
  });

  it("décongélations, plats témoins et nuisibles, séparés ou réunis selon la page", async () => {
    const s = await haccpPeriodSummary(A.ctx.organizationId, est, DEC);
    const d = dossierCounts(await readDossier(A.ctx, est, DEC, NOW, db, 1000));
    for (const [label, mauvais] of [
      ["Décongélations", null],
      ["Plats témoins", null],
      ["Passages nuisibles", 1],
    ] as const) {
      expect(s.suivis.find((c) => c.label === label)).toEqual({ label, total: 2, nonConform: mauvais });
      expect(d.find((c) => c.label === label)).toMatchObject({ n: 2, nc: mauvais ?? 0, cancelled: 1 });
    }
    expect((await haccpHistoryPage(A.ctx, [est], "decongelation", DEC, { size: 50 })).active).toBe(4);
    expect((await haccpHistoryPage(A.ctx, [est], "nuisibles", DEC, { size: 50 })).active).toBe(2);
  });

  it("IA.LTAIR : le bilan du mois compte aussi ce matin et les registres tenus à part (C01-419, C01-420)", async () => {
    const vue = {
      view: viewOf({ modulePacks: PACKS.map((x) => x.code) }),
      isDemo: false,
      guides: async () => HELP_GUIDES,
    };
    const r = await repondre(A.ctx, "Le bilan HACCP du mois", vue, null, NOW);
    const b = r.blocs.find((x) => x.titre === "Bilan HACCP")!;
    expect(b.texte).toBe("26 contrôles enregistrés, dont 9 non conformes.");
    expect(b.portee).toContain("24 décembre 2026");
  });

  it("un registre jamais utilisé n'apparaît pas dans les suivis", async () => {
    const s = await haccpPeriodSummary(A.ctx.organizationId, est, { from: "2026-01-01", to: "2026-01-31" });
    expect(s.suivis).toEqual([]);
  });

  it("IA.LTAIR : une suite garde l'établissement et le registre, jamais ceux du voisin (C01-446 à C01-448)", async () => {
    const [co] = await db.select({ id: schema.establishments.companyId }).from(schema.establishments);
    await createEstablishment(A.ctx, { companyId: co!.id, name: "Cantine du port" });
    const vue = {
      view: viewOf({ modulePacks: PACKS.map((x) => x.code) }),
      isDemo: false,
      guides: async () => HELP_GUIDES,
    };
    const fil = async (...questions: string[]) => {
      let avant: Parameters<typeof repondre>[3] = null;
      const textes: string[] = [];
      for (const q of questions) {
        const r = await repondre(A.ctx, q, vue, avant, NOW);
        avant = r.contexte;
        textes.push(`${r.blocs[0]!.titre} : ${r.blocs[0]!.texte}`);
      }
      return textes;
    };
    const [port, mois, bistrot] = await fil(
      "Le bilan HACCP du mois à Cantine du port",
      "et ce mois-ci ?",
      "et Bistrot des chiffres ?",
    );
    expect(port).toMatch(/^Bilan HACCP : (?!26)/);
    expect(mois).toBe(port);
    expect(bistrot).toBe("Bilan HACCP : 26 contrôles enregistrés, dont 9 non conformes.");
    // Le même nombre avec l'établissement écrit dans la question.
    expect((await fil("Le bilan HACCP du mois à Bistrot des chiffres"))[0]).toBe(
      "Bilan HACCP : 26 contrôles enregistrés, dont 9 non conformes.",
    );
  });

  it("IA.LTAIR : combien de fois l'huile a été changée (C01-445)", async () => {
    const vue = {
      view: viewOf({ modulePacks: PACKS.map((x) => x.code) }),
      isDemo: false,
      guides: async () => HELP_GUIDES,
    };
    const friteuse = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Friteuse",
      kind: "friteuse",
      tempMax: "180",
    } as never);
    const base = { organizationId: A.ctx.organizationId, establishmentId: est, equipmentId: friteuse.id };
    await db.insert(schema.oilChecks).values(
      ["2026-12-20T10:00:00Z", "2026-12-12T10:00:00Z", "2026-11-12T10:00:00Z"].map((at) => ({
        ...base,
        kind: "changement",
        conform: true,
        checkedAt: new Date(at),
        recordedBy: A.userId,
      })) as never,
    );
    const r = await repondre(A.ctx, "Combien de fois on a changé l'huile ce mois-ci ?", vue, null, NOW);
    expect(r.blocs[0]!.texte).toMatch(/^2 changements d'huile notés : décembre 2026\. /);
    // Le taux du mois : 26 contrôles du mois et 2 changements d'huile, sans jamais dire 100 % avec des écarts (C01-453).
    const taux = (await repondre(A.ctx, "Quel est notre taux de conformité ?", vue, null, NOW)).blocs[0]!;
    expect(taux.texte).toMatch(
      /^\d{2}(?:,\d)? % des contrôles jugés sont conformes : 28 contrôles enregistrés, dont 9 non conformes\.$/,
    );
    const deux = (await repondre(A.ctx, "On est mieux que le mois dernier en hygiène ?", vue, null, NOW)).blocs;
    expect(deux.map((b) => b.titre)).toEqual(["Bilan HACCP", "Bilan HACCP"]);
    const mois = (await repondre(A.ctx, "Combien d'écarts par mois ?", vue, null, NOW)).blocs[0]!;
    expect(mois.titre).toBe("Écarts par mois");
    // Les points critiques et le responsable sont dans le plan, jamais dans les avis ou les contrôles du jour (C01-444).
    for (const q of ["Quels sont mes points critiques ?", "Qui est responsable HACCP ?"])
      expect((await repondre(A.ctx, q, vue, null, NOW)).blocs[0]!.liens?.[0]?.href, q).toContain("/haccp/pms");
  });
});

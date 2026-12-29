import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import {
  archiveDuerpRisk,
  archiveDuerpUnit,
  completeDuerpAction,
  saveDuerpRisk,
  saveDuerpUnit,
  withDoneAction,
} from "@/lib/services/compliance/compliance-duerp-saisie";
import {
  duerpPdf,
  getDuerpVersion,
  myDuerpVersion,
  publishDuerp,
} from "@/lib/services/compliance/compliance-duerp-versions";
import { duerpReminders, duerpReview, getDuerp, markDuerpSent } from "@/lib/services/compliance/compliance-duerp";
import { loadDuerpTemplate, duerpSources, copyDuerp } from "@/lib/services/compliance/compliance-duerp-modele";
import { type DuerpSnapshot } from "@/lib/services/compliance/compliance-duerp-commun";
import { addAccident } from "@/lib/services/administratif/administratif-registre-accidents";
import { sosDossier } from "@/lib/services/compliance/compliance-sos";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import { DUERP_TEMPLATE } from "@/lib/compliance/duerp";
import { createUser } from "@/lib/services/core/auth";
import { saveRiskAction, saveUnitAction } from "@/app/(app)/rh/duerp/actions";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase, markArchivesTaken } from "./helpers";

let current: Awaited<ReturnType<typeof makeTenant>>["ctx"];
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx: current, user: { displayName: "Direction Fictive", email: "x@test.local" } }),
}));

// REG-013 : archive marquée comme prise avant chaque test (organisations créées dans les tests comprises).
beforeEach(markArchivesTaken);

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, estB: string;
const audits = (action: string) => db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Duerp");
  B = await makeTenant("DuerpVoisin");
  const co = await createCompany(A.ctx, { legalName: "DUERP SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Lyon" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("DUERP : modèle et brouillon", () => {
  it("modèle restaurant : unités et dangers proposés, aucune cotation ni mesure présumée ; un seul chargement", async () => {
    // Double appui : le modèle se charge une seule fois, le second essai reçoit un message clair.
    const both = await Promise.allSettled([loadDuerpTemplate(A.ctx, paris), loadDuerpTemplate(A.ctx, paris)]);
    const ok = both.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
    const ko = both.flatMap((x) => (x.status === "rejected" ? [x.reason] : []));
    expect([ok.length, ko.length]).toEqual([1, 1]);
    expect(ko[0]).toBeInstanceOf(ComplianceError);
    const r = ok[0]!;
    expect(r.units).toBe(DUERP_TEMPLATE.length);
    const d = await getDuerp(A.ctx, paris);
    expect(d.units.map((u) => u.name)).toEqual(DUERP_TEMPLATE.map((t) => t.unit));
    const risks = d.units.flatMap((u) => u.risks);
    expect(
      risks.every(
        (x) =>
          x.fromTemplate &&
          x.gravity === null &&
          x.probability === null &&
          x.existingMeasures === null &&
          x.priority === "a_evaluer",
      ),
    ).toBe(true);
    expect(d.counts.toEvaluate).toBe(risks.length);
    await expect(loadDuerpTemplate(A.ctx, paris)).rejects.toThrow(/déjà des unités/);
    expect(await audits("duerp.template_load")).toHaveLength(1);
  });

  it("cotation saisie : priorité = gravité × probabilité ; contrôles de saisie", async () => {
    const d = await getDuerp(A.ctx, paris);
    const cuisine = d.units.find((u) => u.name === "Cuisine")!;
    const r = cuisine.risks[0]!;
    await saveDuerpRisk(A.ctx, {
      id: r.id,
      unitId: cuisine.id,
      hazard: r.hazard,
      situation: r.situation,
      existingMeasures: "Gants anti-coupure",
      gravity: "3",
      probability: "3",
      plannedAction: "Formation aux couteaux",
      actionOwner: "Chef",
    });
    const after = (await getDuerp(A.ctx, paris)).units
      .find((u) => u.id === cuisine.id)!
      .risks.find((x) => x.id === r.id)!;
    expect(after).toMatchObject({ score: 9, priority: "elevee", actionStatus: "a_faire" });
    await expect(saveDuerpRisk(A.ctx, { unitId: cuisine.id, hazard: "inconnu", situation: "x" })).rejects.toThrow();
    await expect(
      saveDuerpRisk(A.ctx, { unitId: cuisine.id, hazard: "chute", situation: "x", gravity: "5" }),
    ).rejects.toThrow();
    await expect(
      saveDuerpRisk(A.ctx, { unitId: cuisine.id, hazard: "chute", situation: "x", actionStatus: "faite" }),
    ).rejects.toThrow(/action prévue/);
    await expect(
      db.update(schema.duerpRisks).set({ gravity: 7 }).where(eq(schema.duerpRisks.id, r.id)),
    ).rejects.toThrow();
    const added = await saveDuerpRisk(A.ctx, {
      unitId: cuisine.id,
      hazard: "bruit",
      situation: "Hotte bruyante",
      gravity: 1,
      probability: 2,
    });
    expect(added.fromTemplate).toBe(false);
    await archiveDuerpRisk(A.ctx, added.id);
    await expect(archiveDuerpRisk(A.ctx, added.id)).rejects.toThrow(ComplianceError);
  });

  it("unités : nom unique, archivage avec les risques", async () => {
    await expect(saveDuerpUnit(A.ctx, { establishmentId: paris, name: "cuisine" })).rejects.toThrow(/déjà ce nom/);
    const u = await saveDuerpUnit(A.ctx, { establishmentId: paris, name: "Livraison à vélo", headcount: "2" });
    await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "circulation", situation: "Trajets en ville" });
    await archiveDuerpUnit(A.ctx, u.id);
    const d = await getDuerp(A.ctx, paris);
    expect(d.units.some((x) => x.id === u.id)).toBe(false);
    expect(d.units.flatMap((x) => x.risks).some((x) => x.situation === "Trajets en ville")).toBe(false);
  });

  it("C06-121 : un risque ajouté pendant que l'unité est retirée est refusé, jamais perdu dans une unité invisible", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: paris, name: "Terrasse d'hiver" });
    let late: Promise<string> | undefined;
    await db.transaction(async (tx) => {
      await archiveDuerpUnit(A.ctx, u.id, tx as unknown as typeof db);
      late = saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "chute", situation: "Sol verglacé" }).then(
        () => "ajouté",
        (e: Error) => e.message,
      );
      // Laisse à l'ajout le temps de lire l'unité avant que le retrait soit enregistré.
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(await late).toBe("Unité de travail supprimée.");
    const left = await db.select().from(schema.duerpRisks).where(eq(schema.duerpRisks.unitId, u.id));
    expect(left.filter((r) => !r.archivedAt)).toEqual([]);
  });

  it("droits et isolation : lecture seule, autre organisation, gérant hors périmètre", async () => {
    await expect(getDuerp({ ...A.ctx, role: "chef" }, paris)).rejects.toThrow(PermissionDeniedError);
    await expect(saveDuerpUnit({ ...A.ctx, role: "viewer" }, { establishmentId: paris, name: "X" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(getDuerp(B.ctx, paris)).rejects.toThrow(PermissionDeniedError);
    await expect(loadDuerpTemplate(A.ctx, estB)).rejects.toThrow(PermissionDeniedError);
    await expect(getDuerp({ ...A.ctx, role: "manager", establishmentIds: [lyon] }, paris)).rejects.toThrow(
      PermissionDeniedError,
    );
    const risk = (await getDuerp(A.ctx, paris)).units[0]!.risks[0]!;
    await expect(
      saveDuerpRisk(B.ctx, { id: risk.id, unitId: risk.unitId, hazard: "chute", situation: "x" }),
    ).rejects.toThrow();
  });
});

describe("DUERP : versions publiées", () => {
  it("publier exige un motif et au moins un risque ; numérotation par établissement ; instantané figé", async () => {
    await expect(publishDuerp(A.ctx, paris, { note: " ", authorName: "Test" })).rejects.toThrow(/motif/);
    await expect(publishDuerp(A.ctx, lyon, { note: "Création", authorName: "Test" })).rejects.toThrow(/aucun risque/);
    const v1 = await publishDuerp(A.ctx, paris, { note: "Création", authorName: "Test" });
    expect(v1.versionNo).toBe(1);
    // Le brouillon évolue : la version 1 ne change pas.
    const d = await getDuerp(A.ctx, paris);
    const r = d.units[0]!.risks[0]!;
    await saveDuerpRisk(A.ctx, {
      id: r.id,
      unitId: r.unitId,
      hazard: r.hazard,
      situation: "Situation modifiée après publication",
    });
    const v2 = await publishDuerp(A.ctx, paris, { note: "Mise à jour", authorName: "Test" });
    expect(v2.versionNo).toBe(2);
    const old = await getDuerpVersion(A.ctx, paris, 1);
    expect(JSON.stringify(old!.snapshot)).not.toContain("Situation modifiée après publication");
    expect((await getDuerpVersion(A.ctx, paris, "latest"))!.versionNo).toBe(2);
    expect((await getDuerp(A.ctx, paris)).versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(await audits("duerp.publish")).toHaveLength(2);
  });

  it("état : à jour après publication, « à publier » après un changement, « à relire » après un an ; actions en retard", async () => {
    expect((await getDuerp(A.ctx, paris)).state).toBe("a_jour");
    expect((await getDuerp(A.ctx, lyon)).state).toBe("jamais");
    const nextYear = `${Number(T.slice(0, 4)) + 2}-01-15`;
    expect((await getDuerp(A.ctx, paris, db, nextYear)).state).toBe("a_relire");
    const r = (await getDuerp(A.ctx, paris)).units[0]!.risks[0]!;
    const save = (actionDue: string) =>
      saveDuerpRisk(A.ctx, {
        id: r.id,
        unitId: r.unitId,
        hazard: r.hazard,
        situation: r.situation,
        plannedAction: "Changer le tapis",
        actionDue,
      });
    await expect(save("2026-02-30")).rejects.toThrow();
    await save("2026-01-10");
    const d = await getDuerp(A.ctx, paris);
    expect(d.state).toBe("a_publier");
    expect(d.counts.lateActions).toBe(1);
    expect(d.units[0]!.risks.find((x) => x.id === r.id)!.late).toBe(true);
    const mem = await duerpReminders(A.ctx.organizationId, paris, T, db);
    expect(mem.late.map((x) => x.action)).toEqual(["Changer le tapis"]);
    expect(mem.old).toBe(false);
    expect((await duerpReminders(A.ctx.organizationId, paris, nextYear, db)).old).toBe(true);
    // Une autre organisation ne lit rien.
    expect(await duerpReminders(B.ctx.organizationId, paris, T, db)).toMatchObject({ publishedOn: null, late: [] });
  });

  it("brouillon oublié : rappelé après une semaine, jamais avant ; action terminée en un geste (C06-060, C06-061)", async () => {
    const R = schema.duerpRisks;
    const inDays = (n: number) => new Date(Date.parse(T) + n * 86_400_000).toISOString().slice(0, 10);
    const draft = async (est: string, on: string) => (await duerpReminders(A.ctx.organizationId, est, on, db)).draft;
    // Paris : modifié depuis la version 2.
    expect(await draft(paris, inDays(3))).toBeNull();
    expect(await draft(paris, inDays(7))).toBe("modifie");
    // Lyon : commencé, jamais publié.
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Bar oublié" });
    expect(await draft(lyon, inDays(30))).toBeNull();
    const risk = await saveDuerpRisk(A.ctx, {
      unitId: u.id,
      hazard: "coupure",
      situation: "Verre cassé",
      plannedAction: "Acheter des gants",
      actionDue: "2026-01-05",
    });
    expect(await draft(lyon, inDays(6))).toBeNull();
    expect(await draft(lyon, inDays(8))).toBe("jamais");
    expect((await duerpReminders(A.ctx.organizationId, lyon, T, db)).late).toHaveLength(1);
    await expect(completeDuerpAction(B.ctx, risk.id)).rejects.toThrow();
    await Promise.all([completeDuerpAction(A.ctx, risk.id), completeDuerpAction(A.ctx, risk.id)]);
    expect((await duerpReminders(A.ctx.organizationId, lyon, T, db)).late).toEqual([]);
    const [row] = await db.select().from(R).where(eq(R.id, risk.id));
    expect(row).toMatchObject({ actionStatus: "faite", plannedAction: "Acheter des gants", actionDue: "2026-01-05" });
    expect((await audits("duerp.risk_update")).filter((x) => x.entityId === risk.id)).toHaveLength(1);
    await archiveDuerpUnit(A.ctx, u.id);
    expect(await draft(lyon, inDays(30))).toBeNull();
  });

  it("ajout seul en base ; PDF avec la mention « à valider »", async () => {
    const V = schema.duerpVersions;
    await expect(db.update(V).set({ note: "falsifié" }).where(eq(V.establishmentId, paris))).rejects.toThrow();
    await expect(db.delete(V).where(eq(V.establishmentId, paris))).rejects.toThrow();
    const pdf = await duerpPdf((await getDuerpVersion(A.ctx, paris, 1))!);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    expect(await getDuerpVersion(B.ctx, estB, "latest")).toBeNull();
  });

  it("le dossier S.O.S. de l'inspection du travail emporte la dernière version publiée", async () => {
    const out = await sosDossier(A.ctx, paris, "inspection_travail", { today: T, author: "Test" });
    expect(out.files).toContain("Prévention/duerp-version-2.pdf");
    const other = await sosDossier(A.ctx, paris, "urssaf", { today: T, author: "Test" });
    expect(other.files.some((f) => f.includes("duerp"))).toBe(false);
  });

  it("suppression de l'établissement : DUERP et versions effacés avec lui", async () => {
    const co = await createCompany(A.ctx, { legalName: "Éphémère SAS" });
    const tmp = (await createEstablishment(A.ctx, { companyId: co.id, name: "Éphémère" })).id;
    await loadDuerpTemplate(A.ctx, tmp);
    await publishDuerp(A.ctx, tmp, { note: "Création", authorName: "Test" });
    await deleteEstablishment(A.ctx, { establishmentId: tmp, confirmName: "Éphémère" });
    expect(
      await db.select().from(schema.duerpVersions).where(eq(schema.duerpVersions.establishmentId, tmp)),
    ).toHaveLength(0);
  });
});

describe("DUERP, audit 360° tour 6", () => {
  it("un responsable ou une échéance sans action est refusé avec un message, jamais gardé sans être montré", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Unité tour 6" });
    const base = { unitId: u.id, hazard: "bruit", situation: "Hotte bruyante" };
    await expect(saveDuerpRisk(A.ctx, { ...base, actionDue: T })).rejects.toThrow(/Décrivez l'action prévue/);
    await expect(saveDuerpRisk(A.ctx, { ...base, actionOwner: "Chef" })).rejects.toThrow(/Décrivez l'action prévue/);
    await saveDuerpRisk(A.ctx, { ...base, plannedAction: "Régler la hotte", actionDue: T });
  });
  it("deux personnes sur le même risque ou la même unité : la seconde est prévenue", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Unité partagée" });
    const r = await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "bruit", situation: "Sono" });
    const marie = await createUser({
      email: "marie.duerp@test.local",
      displayName: "Marie Fictive",
      password: "MotDePasseTest-123",
    });
    const other = { ...A.ctx, userId: marie };
    await saveDuerpRisk(other, { unitId: u.id, id: r.id, hazard: "bruit", situation: "Sono trop forte" });
    await saveDuerpUnit(other, { establishmentId: lyon, id: u.id, name: "Unité de Marie" });
    current = A.ctx;
    const form = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ ouvertDepuis: "60000", ...o })) f.set(k, v);
      return f;
    };
    const idle = { status: "idle", message: null } as const;
    const risk = () => form({ id: r.id, unitId: u.id, hazard: "bruit", situation: "Ma version" });
    expect(await saveRiskAction(idle, risk())).toMatchObject({
      status: "error",
      message: expect.stringMatching(/^Marie Fictive a modifié/),
    });
    expect(await saveUnitAction(idle, form({ id: u.id, establishmentId: lyon, name: "Ma version" }))).toMatchObject({
      status: "error",
    });
    const again = risk();
    again.set("ouvertDepuis", "0");
    expect(await saveRiskAction(idle, again)).toMatchObject({ status: "success" });
  });
});

describe("DUERP, audit 360° tour 19", () => {
  const read = async (id: string) =>
    (await getDuerp(A.ctx, lyon)).units.flatMap((u) => u.risks).find((r) => r.id === id)!;
  it("enregistrer sans rien changer laisse la version publiée à jour, sans ligne au journal (C06-099)", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Unité tour 19", headcount: "3" });
    const saisie = { unitId: u.id, hazard: "bruit", situation: "Moulin à café", gravity: "1", probability: "2" };
    const r = await saveDuerpRisk(A.ctx, saisie);
    await publishDuerp(A.ctx, lyon, { note: "Tour 19", authorName: "Test" });
    const before = (await audits("duerp.risk_update")).length + (await audits("duerp.unit_update")).length;
    await saveDuerpRisk(A.ctx, { ...saisie, id: r.id, existingMeasures: "", actionStatus: "" });
    await saveDuerpUnit(A.ctx, { establishmentId: lyon, id: u.id, name: "Unité tour 19", headcount: 3 });
    expect((await getDuerp(A.ctx, lyon)).state).toBe("a_jour");
    expect((await audits("duerp.risk_update")).length + (await audits("duerp.unit_update")).length).toBe(before);
    await saveDuerpRisk(A.ctx, { ...saisie, id: r.id, existingMeasures: "Bouchons d'oreille" });
    expect((await getDuerp(A.ctx, lyon)).state).toBe("a_publier");
  });
  it("nouvelle action écrite à la place d'une action faite : suivie de nouveau (C06-101)", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Unité actions" });
    const saisie = { unitId: u.id, hazard: "chute", situation: "Sol gras" };
    const r = await saveDuerpRisk(A.ctx, { ...saisie, plannedAction: "Poser un tapi", actionDue: "2026-01-05" });
    await completeDuerpAction(A.ctx, r.id);
    // Une faute corrigée dans l'action faite ne la rouvre pas.
    const fixed = { ...saisie, id: r.id, plannedAction: "Poser un tapis", actionStatus: "faite" };
    expect(await saveDuerpRisk(A.ctx, { ...fixed, actionDue: "2026-01-05" })).toMatchObject({ reopened: false });
    expect((await read(r.id)).actionStatus).toBe("faite");
    current = A.ctx;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ...fixed, plannedAction: "Refaire le sol", actionDue: "2026-02-01" }))
      f.set(k, v);
    f.set("ouvertDepuis", "0");
    expect(await saveRiskAction({ status: "idle", message: null }, f)).toMatchObject({
      status: "success",
      message: expect.stringMatching(/notée « À faire »/),
    });
    expect(await read(r.id)).toMatchObject({ actionStatus: "a_faire", late: true });
  });
  it("un risque évalué n'est plus publié comme « proposé par le modèle » (C06-102)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Modèle SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Modèle" })).id;
    await loadDuerpTemplate(A.ctx, est);
    const r = (await getDuerp(A.ctx, est)).units[0]!.risks[0]!;
    const { id, unitId, hazard, situation } = r;
    await saveDuerpRisk(A.ctx, { id, unitId, hazard, situation, gravity: 2, probability: 2 });
    const v = await publishDuerp(A.ctx, est, { note: "Création", authorName: "Test" });
    const risks = (v.snapshot as DuerpSnapshot).units.flatMap((u) => u.risks);
    expect(risks.filter((x) => !x.fromTemplate).map((x) => x.situation)).toEqual([situation]);
    expect(risks.length).toBeGreaterThan(5);
  });
});

describe("DUERP : tours 66 et 67", () => {
  const read = async (id: string) =>
    (await getDuerp(A.ctx, lyon)).units.flatMap((u) => u.risks).find((r) => r.id === id)!;
  it("C06-192 : une action terminée devient une mesure existante, une seule fois", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Unité mesures" });
    const base = { unitId: u.id, hazard: "chute", situation: "Marche haute", plannedAction: "Poser une bande" };
    const one = await saveDuerpRisk(A.ctx, { ...base, existingMeasures: "Éclairage renforcé." });
    await completeDuerpAction(A.ctx, one.id);
    await completeDuerpAction(A.ctx, one.id);
    expect((await read(one.id)).existingMeasures).toBe("Éclairage renforcé. Poser une bande");
    // Depuis le formulaire du risque : même résultat, sauf si la personne écrit elle-même les mesures.
    const two = await saveDuerpRisk(A.ctx, { ...base, situation: "Marche basse" });
    await saveDuerpRisk(A.ctx, { ...base, situation: "Marche basse", id: two.id, actionStatus: "faite" });
    expect((await read(two.id)).existingMeasures).toBe("Poser une bande");
    const three = await saveDuerpRisk(A.ctx, { ...base, situation: "Seuil" });
    const mine = { ...base, situation: "Seuil", id: three.id, actionStatus: "faite", existingMeasures: "Bande jaune" };
    await saveDuerpRisk(A.ctx, mine);
    expect((await read(three.id)).existingMeasures).toBe("Bande jaune");
    expect(withDoneAction("a".repeat(995), "Poser une bande")).toBe("a".repeat(995));
  });

  it("C06-263 : une action marquée faite par erreur retire sa phrase des mesures existantes", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: lyon, name: "Unité erreur" });
    const base = { unitId: u.id, hazard: "chute", situation: "Marche usée", plannedAction: "Poser une rampe" };
    const undo = async (existingMeasures: string | null, over = {}) => {
      const { id } = await saveDuerpRisk(A.ctx, { ...base, existingMeasures });
      await completeDuerpAction(A.ctx, id);
      const done = (await read(id)).existingMeasures;
      await saveDuerpRisk(A.ctx, { ...base, id, existingMeasures: done, actionStatus: "a_faire", ...over });
      return (await read(id)).existingMeasures;
    };
    expect(await undo(null)).toBeNull();
    expect(await undo("Éclairage renforcé.")).toBe("Éclairage renforcé.");
    // Une autre action prend la place de celle qui a bien été faite : la mesure reste.
    expect(await undo("Bande jaune", { plannedAction: "Changer la marche" })).toBe("Bande jaune. Poser une rampe");
  });

  it("C06-193 : le modèle ne charge que les unités cochées", async () => {
    const co = await createCompany(A.ctx, { legalName: "Sans Bar SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot sans bar" })).id;
    await expect(loadDuerpTemplate(A.ctx, est, db, [])).rejects.toThrow(/au moins une unité/);
    const r = await loadDuerpTemplate(A.ctx, est, db, ["Cuisine", "Plonge", "Inconnue"]);
    expect(r.units).toBe(2);
    expect((await getDuerp(A.ctx, est)).units.map((u) => u.name)).toEqual(["Cuisine", "Plonge"]);
  });

  it("C06-196 : un restaurant reprend les risques d'un autre, sans notes, mesures ni actions", async () => {
    const co = await createCompany(A.ctx, { legalName: "Deux Salles SAS" });
    const make = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
    const first = await make("Première salle");
    const second = await make("Deuxième salle");
    await expect(copyDuerp(A.ctx, first, second)).rejects.toThrow(/aucun risque/);
    const u = await saveDuerpUnit(A.ctx, { establishmentId: first, name: "Cave à vin", headcount: "2" });
    const kept = { unitId: u.id, hazard: "chute", situation: "Escalier raide" };
    await saveDuerpRisk(A.ctx, {
      ...kept,
      gravity: 3,
      probability: 2,
      existingMeasures: "Rampe",
      plannedAction: "Bande",
    });
    const gone = await saveDuerpRisk(A.ctx, { ...kept, situation: "Retiré" });
    await archiveDuerpRisk(A.ctx, gone.id);
    const others = [
      { id: first, name: "Première salle" },
      { id: second, name: "Deuxième salle" },
    ];
    expect(await duerpSources(A.ctx, others)).toEqual([{ id: first, name: "Première salle", risks: 1 }]);
    await expect(duerpSources(B.ctx, others)).rejects.toThrow();
    await expect(copyDuerp(B.ctx, first, estB)).rejects.toThrow();
    await expect(copyDuerp({ ...A.ctx, role: "viewer" }, first, second)).rejects.toThrow(PermissionDeniedError);
    await expect(copyDuerp(A.ctx, first, first)).rejects.toThrow(/autre restaurant/);
    // Double appui : une seule copie.
    const both = await Promise.allSettled([copyDuerp(A.ctx, first, second), copyDuerp(A.ctx, first, second)]);
    expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const d = await getDuerp(A.ctx, second);
    expect(d.units.map((x) => [x.name, x.headcount])).toEqual([["Cave à vin", null]]);
    expect(d.units[0]!.risks).toHaveLength(1);
    expect(d.units[0]!.risks[0]).toMatchObject({
      situation: "Escalier raide",
      gravity: null,
      existingMeasures: null,
      plannedAction: null,
      fromTemplate: false,
      priority: "a_evaluer",
    });
    expect((await getDuerp(A.ctx, first)).units[0]!.risks[0]).toMatchObject({ gravity: 3, plannedAction: "Bande" });
  });
});

describe("DUERP dans Mon espace", () => {
  it("C06-149 : un salarié ouvre la dernière version publiée de son restaurant, jamais le brouillon", async () => {
    const co = await createCompany(A.ctx, { legalName: "Espace SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Équipe" })).id;
    const person = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "cuisine",
      firstName: "Camille",
      birthName: "Fictif",
    });
    const account = await createUser({
      email: "camille.duerp@test.local",
      password: "essai-fictif-2026",
      displayName: "Camille Fictif",
    });
    const E = schema.employees;
    await db.update(E).set({ userId: account }).where(eq(E.id, person.id));
    const staff = { ...A.ctx, userId: account, role: "staff" as const, establishmentIds: [est] };
    const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
    await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "coupure", situation: "Couteaux" });
    expect(await myDuerpVersion(staff)).toBeNull();
    await publishDuerp(A.ctx, est, { note: "Création", authorName: "Direction Fictive" });
    await saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "brulure", situation: "Brouillon non publié" });
    const v = (await myDuerpVersion(staff))!;
    expect(v.versionNo).toBe(1);
    expect(JSON.stringify(v.snapshot)).not.toContain("Brouillon non publié");
    // Le reste du document unique lui reste fermé, et un départ ferme aussi cette lecture.
    await expect(getDuerp(staff, est)).rejects.toThrow(PermissionDeniedError);
    await db.update(E).set({ archivedAt: new Date() }).where(eq(E.id, person.id));
    expect(await myDuerpVersion(staff)).toBeNull();
    // Compte relié à aucune fiche salarié.
    expect(await myDuerpVersion(B.ctx)).toBeNull();
  });

  it("C06-166 : version envoyée au service de santé au travail, notée puis annulée ; la suivante repart à zéro", async () => {
    const top = async () => (await getDuerp(A.ctx, paris)).versions[0]!;
    const v = await top();
    expect(v.sentAt).toBeNull();
    await expect(markDuerpSent(B.ctx, v.id, true)).rejects.toThrow(/introuvable/);
    await expect(markDuerpSent({ ...A.ctx, role: "viewer" }, v.id, true)).rejects.toThrow(PermissionDeniedError);
    await expect(markDuerpSent(A.ctx, v.id, false)).rejects.toThrow(/n'est pas notée/);
    await markDuerpSent(A.ctx, v.id, true);
    expect((await top()).sentAt).toBeInstanceOf(Date);
    await expect(markDuerpSent(A.ctx, v.id, true)).rejects.toThrow(/déjà notée/);
    await markDuerpSent(A.ctx, v.id, false);
    expect((await top()).sentAt).toBeNull();
    await markDuerpSent(A.ctx, v.id, true);
    await publishDuerp(A.ctx, paris, { note: "Nouvelle version", authorName: "Test" });
    const [now, before] = (await getDuerp(A.ctx, paris)).versions;
    expect([now!.sentAt, before!.sentAt instanceof Date]).toEqual([null, true]);
  });
});

describe("DUERP : tours 74 et 75", () => {
  it("C06-208, C06-209 : accident depuis la version, et ce qui change avant de publier", async () => {
    const co = await createCompany(A.ctx, { legalName: "Relecture SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Relecture" })).id;
    const review = async (ctx = A.ctx, day = T) => duerpReview(ctx, await getDuerp(ctx, est, db, day), db, day);
    const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
    const saisie = { unitId: u.id, hazard: "chute", situation: "Sol mouillé" };
    const r = await saveDuerpRisk(A.ctx, saisie);
    expect(await review()).toEqual({ accident: null, moved: null, work: [], changes: null });
    await publishDuerp(A.ctx, est, { note: "Création", authorName: "Test" });
    expect(await review()).toEqual({ accident: null, moved: null, work: [], changes: null });

    // Noté le jour même, après la publication : le document reste « à jour », mais il est à relire.
    await addAccident(
      A.ctx,
      {
        establishmentId: est,
        personName: "Extra Fictif",
        occurredOn: T,
        occurredTime: "00:00",
        place: "Cuisine",
        circumstances: "Glissade",
        injury: "Genou",
      },
      T,
    );
    expect((await getDuerp(A.ctx, est)).state).toBe("a_jour");
    expect(await review()).toEqual({ accident: T, moved: null, work: [], changes: null });
    // Sans la gestion de la conformité, le registre est fermé : l'accident ne se devine pas ici non plus.
    const reader = { ...A.ctx, role: "accountant" as const };
    expect((await review(reader)).accident).toBeNull();
    await expect(duerpReview(B.ctx, await getDuerp(A.ctx, est))).rejects.toThrow();

    await saveDuerpRisk(A.ctx, { ...saisie, id: r.id, gravity: "2", probability: "3" });
    expect(await review()).toEqual({
      accident: T,
      moved: null,
      work: [],
      changes: [{ kind: "modification", what: "Cuisine : Sol mouillé", points: ["évaluation"] }],
    });
    // Remis comme avant : le contenu est celui de la version, seul l'accident reste à relire (C06-373).
    await saveDuerpRisk(A.ctx, { ...saisie, id: r.id });
    expect((await getDuerp(A.ctx, est)).state).toBe("a_jour");
    expect(await review()).toEqual({ accident: T, moved: null, work: [], changes: null });
    await publishDuerp(A.ctx, est, { note: "Accident", authorName: "Test" });
    expect(await review()).toEqual({ accident: null, moved: null, work: [], changes: null });
  });
});

/** Audit 360°, chantier 06, tour 14 : périodicité, équipement renommé ou retiré, retours dans le DUERP. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import {
  equipmentRegister,
  equipmentSheet,
  retiredEquipment,
  saveEquipmentDetails,
} from "@/lib/services/compliance/maintenance";
import { interventionRef, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import {
  archiveDuerpRisk,
  archiveDuerpUnit,
  removedFromDuerp,
  restoreDuerpRisk,
  restoreDuerpUnit,
  saveDuerpRisk,
  saveDuerpUnit,
} from "@/lib/services/compliance/compliance-duerp-saisie";
import { getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { createUser } from "@/lib/services/core/auth";
import { addMonths } from "@/lib/ops/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const add = async (name: string) =>
  (await saveEquipment(A.ctx, null, { establishmentId: est, name, kind: "hotte", location: "", tempTracked: false }))
    .id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retour");
  B = await makeTenant("RetourVoisin");
  const co = await createCompany(A.ctx, { legalName: "Retour SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Retour" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("équipement", () => {
  it("C06-107 : équipement retiré, l'alerte de sa panne s'éteint dans la cloche", async () => {
    const id = await add("Four à remplacer"),
      kept = await add("Four gardé");
    const userId = await createUser({
      email: "equipe.retour@test.local",
      displayName: "Équipe Fictive",
      password: "MotDePasseTest-123",
    });
    const staff = { ...A.ctx, userId, role: "staff" as const };
    const severity = "bloquant" as const;
    const gone = await reportIssue(staff, { equipmentId: id, title: "Ne chauffe plus", severity }, null);
    const still = await reportIssue(staff, { equipmentId: kept, title: "Porte cassée", severity }, null);
    const unread = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, A.ctx.userId)))
        .filter((n) => n.kind === "panne_signalee" && !n.readAt)
        .map((n) => n.href);
    expect((await unread()).sort()).toEqual([gone, still].map((x) => `/maintenance/pannes/${x.id}`).sort());
    await setEquipmentArchived(A.ctx, id, true);
    // Page restée ouverte chez un collègue : rien ne s'enregistre sur un équipement retiré (C05-119).
    await expect(saveEquipmentDetails(A.ctx, id, { serviceEveryMonths: "6" })).rejects.toThrow(/retiré du suivi/);
    expect(await unread()).toEqual([`/maintenance/pannes/${still.id}`]);
    await setEquipmentArchived(A.ctx, id, false);
  });

  it("C06-077 : la nouvelle périodicité compte tout de suite, une date choisie à la main est gardée", async () => {
    const id = await add("Hotte");
    const next = async () => (await equipmentSheet(A.ctx, id)).nextDue;
    await saveEquipmentDetails(A.ctx, id, { serviceEveryMonths: "12" });
    const visit = await recordIntervention(A.ctx, {
      equipmentId: id,
      performedOn: T,
      kind: "preventive",
      description: "Dégraissage",
      registerTopic: "hotte",
    });
    expect(await next()).toBe(addMonths(T, 12));
    await saveEquipmentDetails(A.ctx, id, { serviceEveryMonths: "3" });
    expect(await next()).toBe(addMonths(T, 3));
    const [line] = await db
      .select({ due: schema.registerEntries.nextDueOn })
      .from(schema.registerEntries)
      .where(eq(schema.registerEntries.sourceRef, interventionRef(visit.id)));
    expect(line!.due).toBe(addMonths(T, 3));
    await saveEquipmentDetails(A.ctx, id, {});
    expect(await next()).toBeNull();

    const other = await add("Hotte du bar");
    await saveEquipmentDetails(A.ctx, other, { serviceEveryMonths: "12" });
    const chosen = addMonths(T, 5);
    await recordIntervention(A.ctx, {
      equipmentId: other,
      performedOn: T,
      kind: "preventive",
      description: "Dégraissage",
      nextDueOn: chosen,
    });
    await saveEquipmentDetails(A.ctx, other, { serviceEveryMonths: "3" });
    expect((await equipmentSheet(A.ctx, other)).nextDue).toBe(chosen);
  });

  it("C06-078 : nom et emplacement se corrigent sur la fiche ; une fiche envoyée sans eux les garde", async () => {
    const id = await add("Four");
    await saveEquipmentDetails(A.ctx, id, { name: "Four à pizza", location: "Cuisine" });
    await saveEquipmentDetails(A.ctx, id, { brand: "Marque" });
    expect((await equipmentSheet(A.ctx, id)).equipment).toMatchObject({ name: "Four à pizza", location: "Cuisine" });
    await expect(saveEquipmentDetails(A.ctx, id, { name: " " })).rejects.toThrow(/obligatoire/);
  });

  it("C06-079 : un équipement retiré garde sa fiche, sort du suivi et peut revenir", async () => {
    const id = await add("Lave-verres");
    await recordIntervention(A.ctx, { equipmentId: id, performedOn: T, kind: "curative", description: "Joint changé" });
    await setEquipmentArchived(A.ctx, id, true);
    const names = async () => (await equipmentRegister(A.ctx, est)).map((r) => r.equipment.name);
    expect(await names()).not.toContain("Lave-verres");
    expect((await retiredEquipment(A.ctx, est)).map((x) => x.id)).toEqual([id]);
    expect((await equipmentSheet(A.ctx, id)).interventions).toHaveLength(1);
    await expect(equipmentSheet(B.ctx, id)).rejects.toThrow(/introuvable/);
    await expect(retiredEquipment(B.ctx, est)).rejects.toThrow();
    await setEquipmentArchived(A.ctx, id, false);
    expect(await names()).toContain("Lave-verres");
  });
});

describe("DUERP : retirés du brouillon (C06-080)", () => {
  it("un risque puis une unité reviennent avec leur évaluation ; droits, isolation et nom déjà pris", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
    const risk = (situation: string) =>
      saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "chute", situation, gravity: 3, probability: 2 });
    const [wet, step, old] = [await risk("Sol mouillé"), await risk("Marche"), await risk("Ancien")];
    const seen = async () => (await getDuerp(A.ctx, est)).units.flatMap((x) => x.risks.map((r) => r.situation)).sort();

    await archiveDuerpRisk(A.ctx, old.id);
    await archiveDuerpRisk(A.ctx, wet.id);
    expect((await removedFromDuerp(A.ctx, est)).risks.map((r) => r.id)).toEqual([wet.id, old.id]);
    await expect(restoreDuerpRisk(B.ctx, wet.id)).rejects.toThrow(/introuvable/);
    await expect(restoreDuerpRisk({ ...A.ctx, role: "viewer" }, wet.id)).rejects.toThrow(PermissionDeniedError);
    await restoreDuerpRisk(A.ctx, wet.id);
    const back = (await getDuerp(A.ctx, est)).units[0]!.risks.find((r) => r.id === wet.id);
    expect(back).toMatchObject({ gravity: 3, probability: 2 });

    await archiveDuerpUnit(A.ctx, u.id);
    const gone = await removedFromDuerp(A.ctx, est);
    expect(gone).toMatchObject({ units: [{ id: u.id, risks: 2 }], risks: [] });
    await expect(restoreDuerpRisk(A.ctx, step.id)).rejects.toThrow(/d'abord l'unité/);
    await expect(restoreDuerpUnit(B.ctx, u.id)).rejects.toThrow(/introuvable/);
    const twin = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "cuisine" });
    await expect(restoreDuerpUnit(A.ctx, u.id)).rejects.toThrow(/porte déjà ce nom/);
    await archiveDuerpUnit(A.ctx, twin.id);
    await restoreDuerpUnit(A.ctx, u.id);
    // Le risque retiré avant l'unité ne revient pas avec elle.
    expect(await seen()).toEqual(["Marche", "Sol mouillé"]);
  });
});

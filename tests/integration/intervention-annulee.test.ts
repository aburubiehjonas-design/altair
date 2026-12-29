/** Audit 360°, chantier 06, tour 99 : ce que laisse derrière elle une intervention annulée (C06-261, C06-262). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { listRegister } from "@/lib/services/compliance/registers-lecture";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, hood: string;
const visit = (o = {}) =>
  recordIntervention(
    A.ctx,
    { equipmentId: hood, performedOn: "2026-12-20", kind: "curative", description: "Pièce commandée", ...o },
    now,
  );
const breakdown = async (title: string) =>
  (await reportIssue(A.ctx, { equipmentId: hood, title, severity: "genant" }, null)).id;
const status = async (id: string) => (await getIssue(A.ctx, id)).status;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Annulation");
  const co = await createCompany(A.ctx, { legalName: "Annulation SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  hood = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Hotte",
      kind: "autre",
      location: "",
      tempTracked: false,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("visite annulée : la panne reprend son étape (C06-261)", () => {
  it("la seule visite est annulée : la panne est de nouveau à prendre en charge", async () => {
    const issueId = await breakdown("Moteur bruyant");
    const v = await visit({ issueId });
    expect(await status(issueId)).toBe("en_cours");
    expect((await cancelIntervention(A.ctx, v.id, "Mauvaise panne")).reopened).toBe(false);
    expect(await status(issueId)).toBe("ouvert");
  });

  it("une autre visite la garde prise en charge", async () => {
    const issueId = await breakdown("Lampe grillée");
    const v = await visit({ issueId });
    await visit({ issueId, performedOn: "2026-12-21", description: "Second passage" });
    await cancelIntervention(A.ctx, v.id, "Saisie en double");
    expect(await status(issueId)).toBe("en_cours");
  });

  it("une nouvelle écrite depuis la garde prise en charge", async () => {
    const issueId = await breakdown("Filtre percé");
    const v = await visit({ issueId });
    await db.insert(schema.auditLog).values({
      organizationId: A.ctx.organizationId,
      userId: A.ctx.userId,
      action: "maintenance_issue.note",
      entityType: "maintenance_issue",
      entityId: issueId,
      after: { note: "Pièce attendue lundi" },
    });
    await cancelIntervention(A.ctx, v.id, "Saisie en double");
    expect(await status(issueId)).toBe("en_cours");
  });

  it("réparation annulée sur une panne que personne n'avait prise en charge", async () => {
    const issueId = await breakdown("Courroie cassée");
    const v = await visit({ issueId, resolveIssue: true });
    expect(await status(issueId)).toBe("resolu");
    expect((await cancelIntervention(A.ctx, v.id, "Mauvaise panne")).reopened).toBe(true);
    expect(await status(issueId)).toBe("ouvert");
  });
});

describe("visite annulée qui complétait un rapport (C06-262)", () => {
  const line = async () =>
    (await listRegister(A.ctx, est, "controle", "2026-12-23")).entries.filter(
      (e) => e.topic === "hotte" && !e.cancelledAt,
    );

  it("le rapport reste au registre, sans ce que la visite y avait écrit", async () => {
    await db.insert(schema.registerEntries).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "controle",
      topic: "hotte",
      title: "Hotte",
      performedOn: "2026-12-20",
      nextDueOn: "2027-12-20",
      observations: "Rapport n° 12",
      source: "document",
      sourceRef: "rapport-fictif",
      createdBy: A.ctx.userId,
    });
    const v = await visit({
      kind: "preventive",
      provider: "Dégraissage Fictif",
      description: "Nettoyage du conduit",
      registerTopic: "hotte",
      nextDueOn: "2027-06-20",
    });
    const [completed, ...others] = await line();
    expect(others).toEqual([]);
    expect(completed).toMatchObject({ nextDueOn: "2027-06-20", organism: "Dégraissage Fictif" });
    expect(completed!.observations).toContain("Nettoyage du conduit");
    await cancelIntervention(A.ctx, v.id, "Visite reportée");
    expect((await line())[0]).toMatchObject({
      nextDueOn: "2027-12-20",
      organism: null,
      observations: "Rapport n° 12",
    });
    const J = schema.auditLog;
    expect(
      await db
        .select({ id: J.id })
        .from(J)
        .where(and(eq(J.organizationId, A.ctx.organizationId), eq(J.action, "register.uncomplete"))),
    ).toHaveLength(1);
  });
});

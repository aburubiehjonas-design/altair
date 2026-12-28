/** Audit 360°, chantier 06, tours 102 à 104 : devis retiré (C06-269), mot de l'équipe sur une panne (C06-270). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getIssue, issuesTakenBy, listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addQuote, decideQuote, withdrawQuote } from "@/lib/services/compliance/maintenance-devis";
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { addPrecision, canSayStillBroken, issueNotes } from "@/lib/services/compliance/maintenance-suivi";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, oven: string, cook: AccessContext, reader: AccessContext;

async function member(name: string, role: "staff" | "viewer"): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role });
  return { userId, organizationId: A.org.id, role, establishmentIds: null };
}
const machine = async (name: string) =>
  (await saveEquipment(A.ctx, null, { establishmentId: est, name, kind: "autre", location: "", tempTracked: false }))
    .id;
const breakdown = async (title: string, by = A.ctx, equipmentId = oven) =>
  (await reportIssue(by, { equipmentId, title, severity: "genant" }, null)).id;
const status = async (id: string) => (await getIssue(A.ctx, id)).status;
const bell = (userId: string, issueId: string) =>
  db
    .select({ kind: schema.notifications.kind, title: schema.notifications.title, body: schema.notifications.body })
    .from(schema.notifications)
    .where(
      and(eq(schema.notifications.userId, userId), eq(schema.notifications.href, `/maintenance/pannes/${issueId}`)),
    );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Toujours");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Toujours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  oven = await machine("Four");
  cook = await member("Commis Fictif", "staff");
  reader = await member("Lecture Fictive", "viewer");
});
afterAll(async () => {
  await pool.end();
});

describe("devis retiré : la panne n'est plus « prise en charge » par personne (C06-269)", () => {
  const quote = async (issueId: string, repairer: string) =>
    (await addQuote(A.ctx, { issueId, repairer, amountHt: "100" }, null)).id;

  it("seul devis retiré : de nouveau à prendre en charge", async () => {
    const id = await breakdown("Porte dégondée");
    const q = await quote(id, "Réparateur Fictif");
    expect(await status(id)).toBe("en_cours");
    await withdrawQuote(A.ctx, { id: q, reason: "Devis d'une autre panne" });
    expect(await status(id)).toBe("ouvert");
  });

  it("un autre devis, ou une prise en charge avant lui, la garde en cours", async () => {
    const two = await breakdown("Thermostat bloqué");
    const first = await quote(two, "Premier Fictif");
    await quote(two, "Second Fictif");
    await withdrawQuote(A.ctx, { id: first, reason: "Montant faux" });
    expect(await status(two)).toBe("en_cours");

    const mine = await breakdown("Voyant éteint");
    await setIssueStatus(A.ctx, { id: mine, status: "en_cours" });
    await withdrawQuote(A.ctx, { id: await quote(mine, "Premier Fictif"), reason: "Montant faux" });
    expect(await status(mine)).toBe("en_cours");
  });

  it("un devis refusé par la direction la garde en cours : quelqu'un en cherche un autre", async () => {
    const id = await breakdown("Joint usé");
    await decideQuote(A.ctx, { id: await quote(id, "Cher Fictif"), decision: "refuse", note: "Trop cher" });
    expect(await status(id)).toBe("en_cours");
  });
});

describe("mot de l'équipe sur une panne (C06-270)", () => {
  it("panne en cours : la précision se lit sur la fiche et prévient les responsables, une seule fois", async () => {
    const id = await breakdown("Four tiède");
    expect(await addPrecision(cook, id, "Ne démarre plus du tout")).toEqual({ reopened: false, told: true });
    expect(await addPrecision(cook, id, "Ne démarre plus du tout")).toEqual({ reopened: false });
    expect((await issueNotes(cook, [id])).get(id)).toMatchObject([
      { text: "Ne démarre plus du tout", by: "Commis Fictif" },
    ]);
    const rung = await bell(A.userId, id);
    expect(rung).toHaveLength(1);
    expect(rung[0]!.body).toContain("Four tiède : Ne démarre plus du tout · complétée par Commis Fictif");
    // Une précision n'est pas une prise en charge.
    expect(await status(id)).toBe("ouvert");
    expect((await issuesTakenBy(A.ctx, [{ id, status: "ouvert" }])).size).toBe(0);
  });

  it("trois mots sur la même panne : une seule alerte non lue, la dernière (C16-298)", async () => {
    const id = await breakdown("Hotte bruyante", cook);
    await addPrecision(cook, id, "Elle vibre");
    await addPrecision(cook, id, "Elle fume");
    const rows = await db
      .select({ body: schema.notifications.body, readAt: schema.notifications.readAt })
      .from(schema.notifications)
      .where(
        and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.href, `/maintenance/pannes/${id}`)),
      );
    expect(rows).toHaveLength(3);
    const unread = rows.filter((r) => !r.readAt);
    expect(unread).toHaveLength(1);
    expect(unread[0]!.body).toContain("Hotte bruyante : Elle fume");
  });

  it("notée réparée à tort : elle se rouvre, avec ce que la personne a vu", async () => {
    const id = await breakdown("Brûleur éteint", cook);
    await recordIntervention(A.ctx, {
      equipmentId: oven,
      issueId: id,
      performedOn: todayParis(),
      kind: "curative",
      description: "Brûleur nettoyé",
      resolveIssue: true,
    });
    expect(await status(id)).toBe("resolu");
    expect(await addPrecision(cook, id, "S'éteint encore")).toEqual({ reopened: true, told: true });
    const issue = await getIssue(A.ctx, id);
    expect(issue).toMatchObject({ status: "ouvert", resolution: null, resolvedAt: null });
    expect((await bell(A.userId, id)).some((n) => n.body?.includes("S'éteint encore · rouverte par"))).toBe(true);
  });

  it("page « Signaler » : les pannes en cours et celles réparées depuis peu, pas les anciennes (C06-273)", async () => {
    const fresh = await breakdown("Réparée hier"),
      old = await breakdown("Réparée au printemps"),
      open = await breakdown("Encore en cours");
    for (const id of [fresh, old]) await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Réglée" });
    await db
      .update(schema.maintenanceIssues)
      .set({ resolvedAt: new Date("2026-03-20T10:00:00Z") })
      .where(eq(schema.maintenanceIssues.id, old));
    const repairedSince = new Date(Date.now() - 30 * 86_400_000);
    const ids = (await listIssues(cook, est, { openOnly: true, repairedSince })).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([fresh, open]));
    expect(ids).not.toContain(old);
    expect((await listIssues(cook, est, { openOnly: true })).map((i) => i.id)).not.toContain(fresh);
  });

  it("réparation ancienne, équipement retiré, texte vide : refusés avec la raison", async () => {
    const id = await breakdown("Minuterie");
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Réglée" });
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect(canSayStillBroken(await getIssue(A.ctx, id))).toBe(true);
    expect(canSayStillBroken(await getIssue(A.ctx, id), later)).toBe(false);
    await expect(addPrecision(cook, id, "Encore", later)).rejects.toThrow("signalez une nouvelle panne");
    await expect(addPrecision(cook, id, "  ")).rejects.toThrow("Écrivez en quelques mots");
    expect(await status(id)).toBe("resolu");

    const old = await machine("Vieux grill");
    const lost = await breakdown("Résistance", A.ctx, old);
    await setEquipmentArchived(A.ctx, old, true);
    await expect(addPrecision(cook, lost, "Toujours mort")).rejects.toThrow("a été retiré");
  });

  it("sans le droit de signaler, ou d'une autre société : refusé", async () => {
    const id = await breakdown("Charnière");
    await expect(addPrecision(reader, id, "Je regarde")).rejects.toThrow();
    await expect(addPrecision(B.ctx, id, "Je regarde")).rejects.toThrow("Panne introuvable");
    expect((await issueNotes(A.ctx, [id])).size).toBe(0);
  });
});

describe("facture proposée : la société venue réparer passe avant un devis écarté (C06-272)", () => {
  it("devis refusé, puis visite d'un autre réparateur", async () => {
    const record = (externalId: string, thirdParty: string) => ({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice" as const,
      externalId,
      label: "Dépannage",
      thirdParty,
      date: todayParis(),
      amount: "120.00",
      raw: {},
    });
    await db.insert(schema.pennylaneRecords).values([record("1", "Gaz Fictif"), record("2", "Froid Fictif")]);
    const id = await breakdown("Chaudière arrêtée");
    const q = await addQuote(A.ctx, { issueId: id, repairer: "Gaz Fictif", amountHt: "900" }, null);
    await decideQuote(A.ctx, { id: q.id, decision: "refuse", note: "Trop cher" });
    expect((await issueRepairs(A.ctx, id)).suggestions.map((s) => s.thirdParty)).toEqual(["Gaz Fictif"]);
    await recordIntervention(A.ctx, {
      equipmentId: oven,
      issueId: id,
      performedOn: todayParis(),
      kind: "curative",
      provider: "Froid Fictif",
      description: "Pièce changée",
    });
    expect((await issueRepairs(A.ctx, id)).suggestions.map((s) => s.thirdParty)).toEqual(["Froid Fictif"]);
  });
});

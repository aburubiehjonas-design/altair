/** Audit 360°, chantier 06, tour 5 : rappels de pannes et d'entretien (accueil et cloche). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { servicesToPlan, saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { issuesTakenBy } from "@/lib/services/compliance/maintenance-lecture";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice } from "@/lib/services/compliance/maintenance-factures";
import { maintenanceTodos, runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { todayParis } from "@/lib/web/scope";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

const now = new Date();
const later = new Date(now.getTime() + 3 * 86_400_000);
const T = todayParis(now);
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: { id: string; name: string }, chef: AccessContext, cook: AccessContext;
let hood: string, oven: string, issue: string;
const o = { multi: false, today: T };

async function member(name: string, role: "staff" | "chef"): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role });
  return { userId, organizationId: A.ctx.organizationId, role, establishmentIds: null };
}
const bell = (userId: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "entretien_a_suivre")));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Entretien");
  B = await makeTenant("EntretienVoisin");
  const co = await createCompany(A.ctx, { legalName: "Entretien SAS" });
  est = {
    id: (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id,
    name: "Bistrot Fictif",
  };
  chef = await member("chef-entretien", "chef");
  cook = await member("commis-entretien", "staff");
  const add = async (name: string, kind: "hotte" | "four") =>
    (await saveEquipment(A.ctx, null, { establishmentId: est.id, name, kind, location: "", tempTracked: false })).id;
  hood = await add("Hotte", "hotte");
  oven = await add("Four", "four");
});
afterAll(async () => {
  await pool.end();
});

describe("rappels de pannes et d'entretien", () => {
  it("rien à suivre : aucune tâche, aucune notification", async () => {
    expect(await maintenanceTodos(A.ctx, est, o)).toEqual([]);
    expect(await runMaintenanceReminders(later, 11)).toBe(0);
  });

  it("entretien dont la date est passée : une tâche qui ouvre la fiche, levée par l'entretien suivant", async () => {
    await saveEquipmentDetails(A.ctx, hood, { serviceEveryMonths: "6", installedOn: day(-400) });
    expect((await servicesToPlan(A.ctx.organizationId, est.id, T, 0, db)).map((x) => x.id)).toEqual([hood]);
    const [t] = await maintenanceTodos(A.ctx, est, o);
    expect(t).toMatchObject({
      title: "Entretien en retard : Hotte",
      level: "semaine",
      href: `/administratif/pannes/${hood}?noter=1#interventions`,
    });
    await recordIntervention(A.ctx, {
      equipmentId: hood,
      performedOn: T,
      kind: "preventive",
      description: "Dégraissage complet",
    });
    expect(await maintenanceTodos(A.ctx, est, o)).toEqual([]);
  });

  it("panne bloquante en urgent, petite panne rappelée tant que personne ne la prend", async () => {
    issue = (await reportIssue(cook, { equipmentId: oven, title: "Ne chauffe plus", severity: "bloquant" }, null)).id;
    const small = (await reportIssue(cook, { equipmentId: hood, title: "Ampoule grillée", severity: "mineur" }, null))
      .id;
    const list = await maintenanceTodos(chef, est, o);
    expect(list.map((t) => [t.title, t.level])).toEqual([
      ["Panne bloquante : Four", "urgent"],
      ["Panne à prendre en charge : Hotte", "semaine"],
    ]);
    await setIssueStatus(chef, { id: small, status: "en_cours" });
    // C06-182 : on sait qui s'en occupe ; une panne seulement signalée ne nomme personne.
    const seen = await issuesTakenBy(chef, [
      { id: small, status: "en_cours" },
      { id: issue, status: "ouvert" },
    ]);
    const [me] = await db
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, chef.userId));
    expect([...seen]).toEqual([[small, { by: me!.name, gone: false, at: expect.any(Date) }]]);
    await setIssueStatus(chef, { id: issue, status: "en_cours" });
    // Prise en charge ou non, un équipement à l'arrêt reste en tête.
    expect((await maintenanceTodos(chef, est, o)).map((t) => t.title)).toEqual(["Panne bloquante : Four"]);
  });

  it("devis : une panne avec deux devis compte une fois, et seulement pour qui les valide", async () => {
    await addQuote(chef, { issueId: issue, repairer: "Froid Fictif", amountHt: "180" }, null, now);
    await addQuote(chef, { issueId: issue, repairer: "Chaud Fictif", amountHt: "210" }, null, now);
    const q = (await maintenanceTodos(A.ctx, est, o)).find((t) => t.key.startsWith("entretien-devis"))!;
    expect(q).toMatchObject({ title: "Devis à valider : Four", href: `/maintenance/pannes/${issue}#devis` });
    expect(q.detail).not.toMatch(/180|210/);
    expect((await maintenanceTodos(chef, est, o)).some((t) => t.key.startsWith("entretien-devis"))).toBe(false);
  });

  it("accueil : le chef les voit sans le menu Administratif, l'équipe et un autre compte non", async () => {
    const titles = async (c: AccessContext) => (await homeTodo(c, [], now)).tasks.map((t) => t.title);
    expect(await titles(chef)).toContain("Panne bloquante : Four");
    expect(await titles(cook)).not.toContain("Panne bloquante : Four");
    expect(await maintenanceTodos(cook, est, o)).toEqual([]);
    await expect(maintenanceTodos(B.ctx, est, o)).rejects.toThrow(PermissionDeniedError);
  });

  it("cloche : après deux jours, une fois par semaine, le devis seulement pour la direction, jamais de montant", async () => {
    expect(await runMaintenanceReminders(now, 11)).toBe(0);
    expect(await runMaintenanceReminders(later, 3)).toBe(0);
    // C16-217 : sujet coupé par tous, elle n'est pas notée comme envoyée et repart ensuite.
    const cut = async (enabled: boolean) => {
      for (const who of [A.ctx, chef])
        for (const channel of ["in_app", "email", "push"] as const)
          await setPreference(who, { category: "maintenance", channel, enabled });
    };
    await cut(false);
    expect(await runMaintenanceReminders(later, 11)).toBe(0);
    await cut(true);
    expect(await runMaintenanceReminders(later, 11)).toBe(1);
    const [boss] = await bell(A.ctx.userId),
      [c] = await bell(chef.userId);
    expect(boss!.body).toContain("Devis à valider : Four");
    expect(boss!.body).not.toMatch(/€|180/);
    expect(boss!.href).toBe(`/administratif/pannes?e=${est.id}`);
    expect(c!.body).toContain("Panne bloquante : Four");
    expect(c!.body).not.toContain("Devis");
    expect(await bell(cook.userId)).toHaveLength(0);
    expect(await runMaintenanceReminders(later, 12)).toBe(0);
    // Semaine suivante, toujours pas lue : la nouvelle liste remplace l'ancienne (C16-141).
    await db
      .update(schema.notificationDeliveries)
      .set({ createdAt: new Date(later.getTime() - 8 * 86_400_000) })
      .where(eq(schema.notificationDeliveries.category, "maintenance"));
    // Accès arrêté : le rappel non lu reste, puisque rien ne le remplace (C16-190).
    await accesArrete(A.ctx.organizationId, true);
    expect(await runMaintenanceReminders(later, 12)).toBe(0);
    expect((await bell(chef.userId)).filter((n) => !n.readAt)).toHaveLength(1);
    await accesArrete(A.ctx.organizationId, false);
    expect(await runMaintenanceReminders(later, 12)).toBe(1);
    const mine = await bell(chef.userId);
    expect(mine).toHaveLength(2);
    expect(mine.filter((n) => !n.readAt)).toHaveLength(1);
  });

  it("panne prise en charge puis oubliée : rappelée après un mois, jusqu'à la réparation (C06-093)", async () => {
    const P = schema.maintenanceIssues;
    const id = (await reportIssue(cook, { equipmentId: hood, title: "Vibre fort", severity: "genant" }, null)).id;
    await setIssueStatus(chef, { id, status: "en_cours" });
    const long = async () =>
      (await maintenanceTodos(chef, est, o)).filter((t) => t.key.startsWith("entretien-qui-dure"));
    const since = (n: number) =>
      db
        .update(P)
        .set({ reportedAt: new Date(now.getTime() - n * 86_400_000) })
        .where(eq(P.id, id));
    await since(28);
    expect(await long()).toEqual([]);
    await since(31);
    expect(await long()).toMatchObject([
      { title: "Panne qui dure : Hotte", level: "semaine", href: `/maintenance/pannes/${id}` },
    ]);
    await setIssueStatus(chef, { id, status: "resolu", resolution: "Pales équilibrées" });
    expect(await long()).toEqual([]);
  });

  it("un équipement archivé ne fait plus de rappel", async () => {
    await db.update(schema.equipment).set({ archivedAt: new Date() }).where(eq(schema.equipment.id, oven));
    expect(await maintenanceTodos(A.ctx, est, o)).toEqual([]);
  });

  it("facture d'une réparation : attendue deux semaines, puis rappelée à qui suit l'entretien, jusqu'à son dépôt", async () => {
    const spare = { establishmentId: est.id, name: "Four de secours", kind: "four" as const, tempTracked: false };
    const { id: equipmentId } = await saveEquipment(A.ctx, null, { ...spare, location: "" });
    const id = (await reportIssue(cook, { equipmentId, title: "Porte cassée", severity: "genant" }, null)).id;
    const quote = await addQuote(chef, { issueId: id, repairer: "Four Service", amountHt: "150" }, null, now);
    await decideQuote(A.ctx, { id: quote.id, decision: "valide" }, now);
    await setIssueStatus(A.ctx, { id, status: "resolu", resolution: "Porte changée" });
    const lines = async (ctx: AccessContext) =>
      (await maintenanceTodos(ctx, est, o)).filter((t) => t.key.startsWith("entretien-factures"));
    expect(await lines(chef)).toEqual([]);
    const done = new Date(now.getTime() - 20 * 86_400_000);
    await db.update(schema.maintenanceIssues).set({ resolvedAt: done }).where(eq(schema.maintenanceIssues.id, id));
    expect(await lines(chef)).toMatchObject([
      {
        title: "Facture de réparation attendue : Four de secours",
        detail: `Four Service, réparée le ${todayParis(done).split("-").reverse().join("/")}`,
        level: "semaine",
        href: `/maintenance/pannes/${id}#facture`,
      },
    ]);
    await attachInvoice(chef, { issueId: id, amountHt: "150" }, null, now);
    expect(await lines(chef)).toEqual([]);
  });
});

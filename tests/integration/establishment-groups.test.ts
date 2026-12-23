import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { loadAccessContext } from "@/lib/services/core/access";
import { createSession, getSession } from "@/lib/services/core/auth";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  addGroupManager,
  createEstablishmentGroup,
  deleteEstablishmentGroup,
  listEstablishmentGroups,
  removeGroupManager,
  setGroupEstablishments,
} from "@/lib/services/account/establishment-groups";
import { transferEmployee, transferTargets } from "@/lib/services/team/employee-transfer";
import { inviteLinkStatus } from "@/lib/services/team/employee-space";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: "203.0.113.20", demande: "Propriétaire, e-mail du 18/12" };
let A: Awaited<ReturnType<typeof makeTenant>>; // ALTAIR (super-administrateur)
let X: Awaited<ReturnType<typeof makeTenant>>; // client 1 : deux établissements
let Y: Awaited<ReturnType<typeof makeTenant>>; // client 2 : un établissement
let x1: string, x2: string, y1: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  X = await makeTenant("Soleil");
  Y = await makeTenant("Lune");
  const cx = await createCompany(X.ctx, { legalName: "Soleil SAS" });
  x1 = (await createEstablishment(X.ctx, { companyId: cx.id, name: "Soleil Paris" })).id;
  x2 = (await createEstablishment(X.ctx, { companyId: cx.id, name: "Soleil Lyon" })).id;
  const cy = await createCompany(Y.ctx, { legalName: "Lune SARL" });
  y1 = (await createEstablishment(Y.ctx, { companyId: cy.id, name: "Lune Nice" })).id;
});
afterAll(async () => {
  await pool.end();
});

const membership = (userId: string, org: string) =>
  db
    .select()
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, org)))
    .then((r) => r[0]);
const linked = (membershipId: string) =>
  db
    .select({ id: schema.membershipEstablishments.establishmentId })
    .from(schema.membershipEstablishments)
    .where(eq(schema.membershipEstablishments.membershipId, membershipId))
    .then((r) => r.map((x) => x.id).sort());

describe("groupes d'établissements (Admin ALTAIR)", () => {
  let groupId: string, gerant: string;

  it("seul le super-administrateur crée un groupe", async () => {
    await expect(createEstablishmentGroup(X.userId, "Groupe pirate")).rejects.toBeInstanceOf(PlatformAccessError);
    groupId = (await createEstablishmentGroup(A.userId, "Groupe Astre", META)).id;
    await expect(createEstablishmentGroup(A.userId, "groupe astre")).rejects.toThrow(/déjà ce nom/);
    await expect(addGroupManager(A.userId, groupId, { name: "Gérant", email: "gerant@exemple.test" })).rejects.toThrow(
      /au moins un établissement/,
    );
  });

  it("établissements de deux comptes clients, puis un gérant : un compte, un accès Directeur limité dans chaque client", async () => {
    await setGroupEstablishments(A.userId, groupId, [x1, y1], META);
    // AA-02 (v0.602) : sans « Demandé par », aucun accès n'est donné (rien n'est enregistré).
    await expect(
      addGroupManager(A.userId, groupId, { name: "Gérant Astre", email: "gerant@exemple.test" }, { ip: META.ip }),
    ).rejects.toThrow(/qui a demandé cet accès/);
    expect(await db.select().from(schema.users).where(eq(schema.users.email, "gerant@exemple.test"))).toHaveLength(0);
    const r = await addGroupManager(A.userId, groupId, { name: "Gérant Astre", email: "Gerant@Exemple.test" }, META);
    expect(r.created).toBe(true);
    expect(r.token).toBeTruthy();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, "gerant@exemple.test"));
    gerant = u!.id;
    const mx = await membership(gerant, X.org.id),
      my = await membership(gerant, Y.org.id);
    expect(mx).toMatchObject({ role: "admin", allEstablishments: false, viaGroup: true });
    expect(my).toMatchObject({ role: "admin", allEstablishments: false, viaGroup: true });
    expect(await linked(mx!.id)).toEqual([x1]);
    const [granted] = await db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, X.org.id), eq(schema.auditLog.action, "platform.group_access_add")),
      );
    expect(granted?.after).toMatchObject({ demande: "Propriétaire, e-mail du 18/12" });
    expect((await loadAccessContext(gerant, X.org.id))?.establishmentIds).toEqual([x1]);
    const [g] = await listEstablishmentGroups(A.userId);
    expect(g!.establishments.map((e) => e.name)).toEqual(["Lune Nice", "Soleil Paris"]);
    expect(g!.managers.map((m) => m.email)).toEqual(["gerant@exemple.test"]);
    // Le lien du gérant marche malgré ses accès dans plusieurs comptes clients (bug du 17/12, v0.530).
    expect(await inviteLinkStatus(r.token!)).toMatchObject({ status: "ok", info: { email: "gerant@exemple.test" } });
  });

  it("changer les établissements recalcule les accès ; un client retiré perd l'accès du gérant", async () => {
    await setGroupEstablishments(A.userId, groupId, [x1, x2], META);
    const mx = await membership(gerant, X.org.id);
    expect(await linked(mx!.id)).toEqual([x1, x2].sort());
    expect(await membership(gerant, Y.org.id)).toBeUndefined();
    await setGroupEstablishments(A.userId, groupId, [x1, x2, y1], META);
  });

  it("un gérant ajouté en Directeur (avant la v0.534) repasse Administrateur au prochain recalcul", async () => {
    const mx = await membership(gerant, X.org.id);
    await db.update(schema.memberships).set({ role: "director" }).where(eq(schema.memberships.id, mx!.id));
    await setGroupEstablishments(A.userId, groupId, [x1, x2, y1], META);
    expect(await membership(gerant, X.org.id)).toMatchObject({ role: "admin", viaGroup: true });
    const ids = (await loadAccessContext(gerant, X.org.id))?.establishmentIds ?? [];
    expect([...ids].sort()).toEqual([x1, x2].sort());
  });

  it("un accès donné par le restaurant lui-même n'est jamais touché par le groupe", async () => {
    const r = await addGroupManager(
      A.userId,
      groupId,
      {
        name: "Propriétaire Lune",
        email: (await db.select({ e: schema.users.email }).from(schema.users).where(eq(schema.users.id, Y.userId)))[0]!
          .e,
      },
      META,
    );
    expect(r.created).toBe(false);
    expect(await membership(Y.userId, Y.org.id)).toMatchObject({ role: "owner", viaGroup: false });
    expect(await membership(Y.userId, X.org.id)).toMatchObject({ role: "admin", viaGroup: true });
    await removeGroupManager(A.userId, groupId, Y.userId, META);
    expect(await membership(Y.userId, X.org.id)).toBeUndefined();
    expect(await membership(Y.userId, Y.org.id)).toMatchObject({ role: "owner" });
  });

  it("transfert d'un salarié : même compte (établissement changé), autre compte (fiche + contrat recopiés, fin la veille)", async () => {
    const contract = {
      kind: "cdi",
      startDate: "2026-01-05",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "12.5",
      category: "employe",
    } as const;
    const emp = await createEmployee(X.ctx, {
      establishmentId: x1,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      contract,
    });
    const gctx = (await loadAccessContext(gerant, X.org.id))!;
    const targets = await transferTargets(gctx, emp.id);
    expect(targets.map((t) => [t.name, t.sameAccount])).toEqual([
      ["Soleil Lyon", true],
      ["Lune Nice", false],
    ]);
    // Le propriétaire de Soleil n'a pas accès à Lune : seul Lyon lui est proposé.
    expect((await transferTargets(X.ctx, emp.id)).map((t) => t.name)).toEqual(["Soleil Lyon"]);
    await expect(transferEmployee(X.ctx, emp.id, { targetEstablishmentId: y1, date: "2026-12-01" })).rejects.toThrow(
      /groupe/,
    );

    // Audit ChatGPT PEO-22 : même compte, pas de date à venir (le rattachement change tout de suite).
    await expect(transferEmployee(gctx, emp.id, { targetEstablishmentId: x2, date: "2199-01-01" })).rejects.toThrow(
      /tout de suite/,
    );
    const same = await transferEmployee(gctx, emp.id, { targetEstablishmentId: x2, date: "2026-11-01" });
    expect(same.mode).toBe("meme_compte");
    expect(
      (
        await db
          .select({ e: schema.employees.establishmentId })
          .from(schema.employees)
          .where(eq(schema.employees.id, emp.id))
      )[0]!.e,
    ).toBe(x2);

    const other = await transferEmployee(gctx, emp.id, { targetEstablishmentId: y1, date: "2026-12-01" });
    expect(other.mode).toBe("autre_compte");
    const [copy] = await db.select().from(schema.employees).where(eq(schema.employees.id, other.employeeId));
    expect(copy).toMatchObject({ organizationId: Y.org.id, establishmentId: y1, firstName: "Lina", registryNumber: 1 });
    const [nc] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, copy!.id));
    expect(nc).toMatchObject({
      organizationId: Y.org.id,
      startDate: "2026-12-01",
      position: "Serveur",
      kind: "cdi",
      dpaeStatus: null,
    });
    const [old] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, emp.id));
    expect(old).toMatchObject({ endDate: "2026-11-30", endReason: "mutation_groupe" });
    const log = await db
      .select({ action: schema.auditLog.action, org: schema.auditLog.organizationId })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityType, "employee"));
    expect(log.filter((l) => l.action === "employee.transfer_in").map((l) => l.org)).toEqual([Y.org.id]);
    expect(log.filter((l) => l.action === "employee.transfer_out").map((l) => l.org)).toEqual([X.org.id]);
  });

  it("supprimer le groupe retire les accès qui en venaient, sans toucher aux comptes clients", async () => {
    const session = await createSession(gerant, { ip: null, userAgent: "vitest" });
    expect(await getSession(session.token)).not.toBeNull();
    await deleteEstablishmentGroup(A.userId, groupId, META);
    expect(await membership(gerant, X.org.id)).toBeUndefined();
    expect(await membership(gerant, Y.org.id)).toBeUndefined();
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, gerant))).toHaveLength(0);
    expect(await listEstablishmentGroups(A.userId)).toEqual([]);
    expect((await db.select().from(schema.establishments)).length).toBe(3);
  });
});

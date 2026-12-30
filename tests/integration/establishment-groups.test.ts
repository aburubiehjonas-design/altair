import { addContract, endContract } from "@/lib/services/team/team-contrats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { personnelRegister } from "@/lib/services/team/team-lecture";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { loadAccessContext } from "@/lib/services/core/access";
import { createSession, getSession, insertUser } from "@/lib/services/core/auth";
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
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { inviteLinkStatus } from "@/lib/services/team/employee-invitations";
import { createDeduction, monthDeductions } from "@/lib/services/team/payroll-deductions";
import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { monthVariables } from "@/lib/services/finance/month-close";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import { deleteCompany } from "@/lib/services/account/company-deletion";
import { eraseOrganization } from "@/lib/services/platform/platform-admin";
import { withTenant } from "@/lib/db/tenant";
import { connectPlatformMailbox, makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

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
    // C16-319 : l'ancien et le nouvel employeur l'apprennent, l'auteur du transfert non.
    const muted = await db
      .select({
        userId: schema.notifications.userId,
        title: schema.notifications.title,
        body: schema.notifications.body,
      })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "salarie_mute"));
    expect(muted).toHaveLength(2);
    expect(muted.find((n) => n.userId === X.userId)).toMatchObject({
      title: expect.stringContaining("quitte votre équipe"),
      body: expect.stringContaining("Passe à Lune Nice le 01/12/2026"),
    });
    expect(muted.find((n) => n.userId === Y.userId)).toMatchObject({
      title: expect.stringContaining("rejoint votre équipe"),
      body: expect.stringContaining("DPAE à faire"),
    });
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

  it("transfert pendant un avenant temporaire : le contrat recopié garde son retour, sans finir avec le provisoire (C02-346)", async () => {
    const gctx = (await loadAccessContext(gerant, X.org.id))!;
    const terms = { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" } as const;
    const C = schema.employeeContracts;
    const versions = async (who: string) =>
      (await db.select().from(C).where(eq(C.employeeId, who)).orderBy(C.startDate)).map((c) => [
        ...[c.startDate, c.endDate, c.weeklyHours, c.endReason],
      ]);
    const move = async (firstName: string, date: string) => {
      const { id } = await createEmployee(X.ctx, {
        ...{ establishmentId: x1, team: "Salle", firstName, birthName: "Exemple" },
        contract: { ...terms, startDate: "2026-01-05" },
      });
      const [c] = await db.select().from(C).where(eq(C.employeeId, id));
      await addContract(X.ctx, id, {
        ...{ ...terms, weeklyHours: "39", startDate: "2026-12-01", amendsId: c!.id, temporaryUntil: "2027-03-31" },
        retroReason: "avenant fictif",
      });
      const t = await transferEmployee(gctx, id, { targetEstablishmentId: y1, date });
      return { before: await versions(id), after: await versions(t.employeeId) };
    };
    const during = await move("Provisoire", "2026-12-15");
    expect(during.after).toEqual([
      ["2026-12-15", "2027-03-31", "39.00", "avenant"],
      ["2027-04-01", null, "35.00", null],
    ]);
    expect(during.before).toEqual([
      ["2026-01-05", "2026-11-30", "35.00", "avenant"],
      ["2026-12-01", "2026-12-14", "39.00", "mutation_groupe"],
    ]);
    // Départ déjà prévu : sa date et son motif suivent (C02-350).
    const leaving = await createEmployee(X.ctx, {
      ...{ establishmentId: x1, team: "Salle", firstName: "Partant", birthName: "Exemple" },
      contract: { ...terms, startDate: "2026-01-05" },
    });
    const [own] = await db.select().from(C).where(eq(C.employeeId, leaving.id));
    await endContract(X.ctx, own!.id, { endDate: "2027-02-28", endReason: "demission" });
    const gone = await transferEmployee(gctx, leaving.id, { targetEstablishmentId: y1, date: "2026-12-15" });
    expect(await versions(gone.employeeId)).toEqual([["2026-12-15", "2027-02-28", "35.00", "demission"]]);
    // Transfert le jour même du retour : seul le contrat d'après continue ailleurs.
    const onReturn = await move("Retour", "2027-04-01");
    expect(onReturn.after).toEqual([["2027-04-01", null, "35.00", null]]);
    expect(onReturn.before.at(-1)).toEqual(["2026-12-01", "2027-03-31", "39.00", "mutation_groupe"]);
  });

  it("transfert envoyé deux fois au même instant : une seule fiche dans l'autre compte, un seul établissement (C12-066)", async () => {
    const gctx = (await loadAccessContext(gerant, X.org.id))!;
    const hire = async (firstName: string) =>
      (
        await createEmployee(X.ctx, {
          establishmentId: x1,
          team: "Salle",
          firstName,
          birthName: "Double",
          contract: {
            kind: "cdi",
            startDate: "2026-01-05",
            position: "Serveur",
            weeklyHours: "35",
            hourlyRateGross: "13",
          },
        })
      ).id;
    const partante = await hire("Inès");
    const vers = (id: string, targetEstablishmentId: string) =>
      transferEmployee(gctx, id, { targetEstablishmentId, date: "2026-12-01" });
    const deux = await Promise.allSettled([vers(partante, y1), vers(partante, y1)]);
    expect(deux.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const copies = await db
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, Y.org.id), eq(schema.employees.firstName, "Inès")));
    expect(copies).toHaveLength(1);

    // Même compte : la seconde demande partait d'un établissement qu'il venait de quitter.
    const mobile = await hire("Sami");
    const memes = await Promise.allSettled([vers(mobile, x2), vers(mobile, x2)]);
    expect(memes.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);

    // Transfert à venir déjà enregistré, redemandé à une date plus tôt : une deuxième fiche était créée chez le nouvel
    // employeur (C12-073).
    const future = await hire("Capucine");
    const [prevu, avance] = [addDays(todayParis(), 40), addDays(todayParis(), 20)];
    await transferEmployee(gctx, future, { targetEstablishmentId: y1, date: prevu });
    await expect(transferEmployee(gctx, future, { targetEstablishmentId: y1, date: avance })).rejects.toThrow(
      `déjà fait, au ${prevu.split("-").reverse().join("/")}`,
    );
    const chezY = await db
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, Y.org.id), eq(schema.employees.firstName, "Capucine")));
    expect(chezY).toHaveLength(1);
  });

  it("mutation dans le même compte : l'accès, la saisie, les acomptes et les primes suivent le salarié (C02-033, C02-034)", async () => {
    const gctx = (await loadAccessContext(gerant, X.org.id))!;
    const hire = (firstName: string) =>
      createEmployee(X.ctx, {
        establishmentId: x1,
        team: "Salle",
        firstName,
        birthName: "Suivi",
        email: `${firstName.toLowerCase()}@exemple.test`,
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
    const emp = await hire("Nora");
    await grantEmployeeAccess(X.ctx, emp.id);
    const saisie = {
      establishmentId: x1,
      employeeId: emp.id,
      kind: "saisie",
      amount: "80",
      creditor: "Greffe",
    } as const;
    await createDeduction(X.ctx, { ...saisie, monthFrom: "2026-09" });
    await createDeduction(X.ctx, { ...saisie, kind: "acompte", creditor: null, amount: "100", monthFrom: "2026-10" });
    await createDeduction(X.ctx, { ...saisie, kind: "acompte", creditor: null, amount: "50", monthFrom: "2026-11" });
    for (const date of ["2026-10-20", "2026-11-20"])
      await createPayrollBonus(X.ctx, {
        establishmentId: x1,
        employeeId: emp.id,
        date,
        label: "Prime test",
        amountGross: "30",
      });
    const pending = {
      organizationId: X.org.id,
      establishmentId: x1,
      employeeId: emp.id,
      kind: "avertissement",
      title: "Courrier",
      fileName: "a.pdf",
      documentPdf: Buffer.from("%PDF"),
      documentSha256: "x".repeat(64),
      signerEmail: "nora@exemple.test",
      employerName: "Soleil SAS",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdBy: X.userId,
    };
    const S = schema.signatureRequests;
    await db.insert(S).values([
      { ...pending, tokenHash: "mutation-1" },
      { ...pending, tokenHash: "mutation-2", status: "refuse" },
    ]);
    const r = await transferEmployee(gctx, emp.id, { targetEstablishmentId: x2, date: "2026-11-01" });
    expect(r).toMatchObject({ mode: "meme_compte", access: "suivi" });

    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, emp.id));
    const me = (await loadAccessContext(e!.userId!, X.org.id))!;
    expect(me.establishmentIds).toEqual([x2]);
    // « Mon espace » s'ouvre (il était refusé après la mutation).
    expect(await myMonthHours(me, "2026-11")).toMatchObject({ month: "2026-11" });

    const D = schema.payrollDeductions;
    const rows = await db.select().from(D).where(eq(D.employeeId, emp.id));
    expect(
      rows.map((d) => [d.kind, d.establishmentId === x2 ? "Lyon" : "Paris", d.monthFrom, d.monthTo]).sort(),
    ).toEqual([
      ["acompte", "Lyon", "2026-11", "2026-11"],
      ["acompte", "Paris", "2026-10", "2026-10"],
      ["saisie", "Lyon", "2026-11", null],
      ["saisie", "Paris", "2026-09", "2026-10"],
    ]);
    expect((await monthDeductions(X.ctx, [x1], "2026-10")).get(emp.id)).toEqual({ acompte: 10000n, saisie: 8000n });
    expect((await monthDeductions(X.ctx, [x1], "2026-11")).get(emp.id)).toBeUndefined();
    expect((await monthDeductions(X.ctx, [x2], "2026-11")).get(emp.id)).toEqual({ acompte: 5000n, saisie: 8000n });
    const B = schema.payrollBonuses;
    const primes = await db.select().from(B).where(eq(B.employeeId, emp.id));
    expect(primes.map((b) => [b.date, b.establishmentId]).sort()).toEqual([
      ["2026-10-20", x1],
      ["2026-11-20", x2],
    ]);

    // Document en attente de signature : relançable depuis le nouveau restaurant (C02-038) ; un document traité ne bouge pas.
    const docs = await db.select().from(S).where(eq(S.employeeId, emp.id));
    expect(docs.map((x) => [x.status, x.establishmentId]).sort()).toEqual([
      ["en_attente", x2],
      ["refuse", x1],
    ]);

    // L'accès d'un responsable n'est jamais déplacé tout seul : il est signalé.
    const chef = await hire("Hugo");
    await grantEmployeeAccess(X.ctx, chef.id);
    const [c] = await db.select().from(schema.employees).where(eq(schema.employees.id, chef.id));
    await db.update(schema.memberships).set({ role: "chef" }).where(eq(schema.memberships.userId, c!.userId!));
    expect(await transferEmployee(gctx, chef.id, { targetEstablishmentId: x2, date: "2026-11-01" })).toMatchObject({
      access: "a_verifier",
    });
    expect((await loadAccessContext(c!.userId!, X.org.id))?.establishmentIds).toEqual([x1]);

    // Contrat terminé : la saisie « jusqu'à nouvel ordre » ne revient plus tous les mois dans les variables de paie.
    await db
      .update(schema.employeeContracts)
      .set({ endDate: "2026-11-15" })
      .where(eq(schema.employeeContracts.employeeId, emp.id));
    const names = async (month: string) =>
      (await monthVariables(X.ctx, x2, month)).filter((v) => v.employeeId === emp.id).map((v) => v.values.saisie);
    expect((await names("2026-11")).filter(Boolean)).toHaveLength(1);
    expect((await names("2026-12")).filter(Boolean)).toHaveLength(0);
  });

  it("changer l'établissement sur la fiche vaut mutation : accès, registre du personnel ; annulé le jour même, une seule ligne", async () => {
    const values = { team: "Salle", firstName: "Omar", birthName: "Fiche", email: "omar@exemple.test" };
    const emp = await createEmployee(X.ctx, {
      ...values,
      establishmentId: x1,
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
    await grantEmployeeAccess(X.ctx, emp.id);
    const register = async (est: string) =>
      (await personnelRegister(X.ctx, [est]))
        .filter((r) => r.e.id === emp.id)
        .map((r) => [r.entryDate, r.lastEndDate, r.transfer]);
    expect((await updateEmployee(X.ctx, emp.id, { ...values, establishmentId: x1 })).movedAccess).toBeNull();
    const today = todayParis();
    expect((await updateEmployee(X.ctx, emp.id, { ...values, establishmentId: x2 })).movedAccess).toBe("suivi");
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, emp.id));
    expect((await loadAccessContext(e!.userId!, X.org.id))?.establishmentIds).toEqual([x2]);
    expect(await register(x1)).toEqual([["2026-01-05", addDays(today, -1), "depart"]]);
    expect(await register(x2)).toEqual([[today, null, "arrivee"]]);
    await updateEmployee(X.ctx, emp.id, { ...values, establishmentId: x1 });
    expect(await register(x1)).toEqual([["2026-01-05", null, null]]);
    expect(await register(x2)).toEqual([]);
  });

  it("retirer n'exige jamais « Demandé par » et ne rend pas un accès que le restaurant a retiré (C14-105)", async () => {
    const [g1, g2, g3] = await Promise.all(
      ["Retrait un", "Retrait deux", "Retrait trois"].map((n) => createEstablishmentGroup(A.userId, n, META)),
    );
    const person = await insertUser(db, { email: "double@exemple.test", displayName: "Double accès" });
    await db.insert(schema.memberships).values({
      userId: person!.id,
      organizationId: X.org.id,
      role: "admin",
      allEstablishments: false,
    });
    await setGroupEstablishments(A.userId, g1!.id, [y1], META);
    await setGroupEstablishments(A.userId, g2!.id, [x1, x2], META);
    await setGroupEstablishments(A.userId, g3!.id, [x1, y1], META);
    const who = { name: "Double accès", email: "double@exemple.test" };
    await addGroupManager(A.userId, g1!.id, who, META);
    // C14-107 : son accès propre, limité par le restaurant, n'ouvre pas ces établissements ; l'écran le dit.
    expect((await addGroupManager(A.userId, g2!.id, who, META)).notOpened).toEqual(["Soleil Lyon", "Soleil Paris"]);
    await addGroupManager(A.userId, g3!.id, who, META);
    // Le restaurant X lui retire son accès propre.
    await db
      .delete(schema.memberships)
      .where(and(eq(schema.memberships.userId, person!.id), eq(schema.memberships.organizationId, X.org.id)));
    const only = { ip: META.ip };
    await setGroupEstablishments(A.userId, g2!.id, [x1], only);
    await removeGroupManager(A.userId, g1!.id, person!.id, only);
    expect(await membership(person!.id, X.org.id)).toBeUndefined();
    // Y vient encore du troisième groupe.
    expect(await linked((await membership(person!.id, Y.org.id))!.id)).toEqual([y1]);
    await deleteEstablishmentGroup(A.userId, g3!.id, only);
    expect(await membership(person!.id, Y.org.id)).toBeUndefined();
    await deleteEstablishmentGroup(A.userId, g2!.id, only);
    await deleteEstablishmentGroup(A.userId, g1!.id, only);
    expect(await membership(person!.id, X.org.id)).toBeUndefined();
  });

  it("gérant retiré par un restaurant : ajouter un autre établissement au groupe ne lui rend pas cet accès (C14-273)", async () => {
    const g = (await createEstablishmentGroup(A.userId, "Groupe vendu", META)).id;
    await setGroupEstablishments(A.userId, g, [x1], META);
    // Le vendeur gérait son restaurant lui-même, puis le nouveau patron l'a retiré.
    const u = await insertUser(db, { email: "vendeur@test.local", displayName: "Vendeur Fictif" });
    await db.insert(schema.memberships).values({ userId: u.id, organizationId: X.org.id, role: "admin" });
    await addGroupManager(A.userId, g, { name: "Vendeur Fictif", email: "vendeur@test.local" }, META);
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, u.id));
    await setGroupEstablishments(A.userId, g, [x1, y1], META);
    expect(await membership(u.id, X.org.id)).toBeUndefined();
    expect(await membership(u.id, Y.org.id)).toMatchObject({ role: "admin", viaGroup: true });
    const seen = (await listEstablishmentGroups(A.userId)).find((x) => x.id === g)!.managers[0]!;
    expect(seen).toMatchObject({ ownAccess: [], noAccess: [X.org.id] });
    // Même sélection enregistrée exprès : les accès du groupe sont remis.
    await setGroupEstablishments(A.userId, g, [x1, y1], META);
    expect(await membership(u.id, X.org.id)).toMatchObject({ viaGroup: true });
    await deleteEstablishmentGroup(A.userId, g, META);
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

describe("un client efface ce que le groupe ouvrait (C14-050, C14-051)", () => {
  let Z: Awaited<ReturnType<typeof makeTenant>>, W: Awaited<ReturnType<typeof makeTenant>>;
  let z1: string, z2: string, w1: string, company: string, groupId: string, gerant: string;

  beforeAll(async () => {
    Z = await makeTenant("Zephyr");
    W = await makeTenant("Vent");
    company = (await createCompany(Z.ctx, { legalName: "Zephyr SAS" })).id;
    z1 = (await createEstablishment(Z.ctx, { companyId: company, name: "Zephyr Nord" })).id;
    z2 = (await createEstablishment(Z.ctx, { companyId: company, name: "Zephyr Sud" })).id;
    const cw = await createCompany(W.ctx, { legalName: "Vent SAS" });
    w1 = (await createEstablishment(W.ctx, { companyId: cw.id, name: "Vent" })).id;
    groupId = (await createEstablishmentGroup(A.userId, "Groupe des vents", META)).id;
    await setGroupEstablishments(A.userId, groupId, [z1, z2, w1], META);
    await addGroupManager(A.userId, groupId, { name: "Gérant fictif", email: "vents@exemple.test" }, META);
    gerant = (await db.select().from(schema.users).where(eq(schema.users.email, "vents@exemple.test")))[0]!.id;
    await markArchivesTaken();
  });

  it("dernier établissement effacé par le propriétaire : l'accès du gérant se ferme, pas avant", async () => {
    const { token } = await createSession(gerant, { ip: null, userAgent: null });
    await db.update(schema.sessions).set({ organizationId: Z.org.id }).where(eq(schema.sessions.userId, gerant));
    expect(await getSession(token)).not.toBeNull();
    // Comme sur le site : la requête du propriétaire est isolée à son compte (RLS).
    await withTenant(Z.org.id, () => deleteEstablishment(Z.ctx, { establishmentId: z1, confirmName: "Zephyr Nord" }));
    expect(await linked((await membership(gerant, Z.org.id))!.id)).toEqual([z2]);
    await withTenant(Z.org.id, () => deleteCompany(Z.ctx, { companyId: company, confirmName: "Zephyr SAS" }));
    expect(await membership(gerant, Z.org.id)).toBeUndefined();
    expect(await membership(gerant, W.org.id)).toBeDefined();
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, gerant))).toEqual([]);
    const log = await db
      .select({ userId: schema.auditLog.userId })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, Z.org.id), eq(schema.auditLog.action, "member.remove")));
    expect(log).toEqual([{ userId: Z.userId }]);
  });

  it("client effacé : son gérant sans autre accès quitte le groupe, au lieu d'y rester « Compte supprimé »", async () => {
    const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, W.org.id));
    await db.transaction((tx) =>
      eraseOrganization(tx, org!, { userId: null, action: "organization.closed", ip: null }),
    );
    const g = (await listEstablishmentGroups(A.userId)).find((x) => x.id === groupId)!;
    expect(g).toMatchObject({ establishments: [], managers: [] });
  });
});

describe("invitation d'un gérant (C14-057, C14-058)", () => {
  let S: Awaited<ReturnType<typeof makeTenant>>, V: Awaited<ReturnType<typeof makeTenant>>;
  let s1: string, v1: string, groupId: string;
  const mails = () => db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "invitation"));

  beforeAll(async () => {
    await connectPlatformMailbox(A.org.id);
    S = await makeTenant("Abri");
    V = await makeTenant("Zinc");
    const cs = await createCompany(S.ctx, { legalName: "Abri SAS" });
    s1 = (await createEstablishment(S.ctx, { companyId: cs.id, name: "Abri" })).id;
    const cv = await createCompany(V.ctx, { legalName: "Zinc SAS" });
    v1 = (await createEstablishment(V.ctx, { companyId: cv.id, name: "Zinc" })).id;
    // « Abri » vient en premier dans l'ordre alphabétique, mais ses e-mails ne partent plus.
    await db.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, S.org.id));
    groupId = (await createEstablishmentGroup(A.userId, "Groupe des bars", META)).id;
  });

  it("part par un client ouvert ; aucun e-mail annoncé quand tous sont suspendus", async () => {
    await setGroupEstablishments(A.userId, groupId, [s1], META);
    const seul = await addGroupManager(A.userId, groupId, { name: "Gérant seul", email: "seul@exemple.test" }, META);
    expect(seul).toMatchObject({ emailed: false, token: expect.any(String) });
    expect(await mails()).toEqual([]);
    await setGroupEstablishments(A.userId, groupId, [s1, v1], META);
    const r = await addGroupManager(A.userId, groupId, { name: "Gérante", email: "gerante@exemple.test" }, META);
    expect(r).toMatchObject({ emailed: true, organizationId: V.org.id });
    expect((await mails()).map((m) => m.organizationId)).toEqual([V.org.id]);
  });

  it("gérant ajouté par erreur puis retiré : son lien ne permet plus d'ouvrir le compte", async () => {
    const add = (email: string) => addGroupManager(A.userId, groupId, { name: "Erreur", email }, META);
    const idOf = async (email: string) =>
      (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0]!.id;
    const r = await add("erreur@exemple.test");
    expect(await inviteLinkStatus(r.token!)).toMatchObject({ status: "ok" });
    await removeGroupManager(A.userId, groupId, await idOf("erreur@exemple.test"), META);
    expect((await inviteLinkStatus(r.token!)).status).not.toBe("ok");
    // Même règle quand le groupe entier est supprimé.
    const other = await add("autre@exemple.test");
    await deleteEstablishmentGroup(A.userId, groupId, META);
    expect((await inviteLinkStatus(other.token!)).status).not.toBe("ok");
  });
});

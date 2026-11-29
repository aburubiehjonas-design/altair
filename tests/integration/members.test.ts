import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { acceptInvite } from "@/lib/services/employee-space";
import { loadAccessContext } from "@/lib/services/access";
import { inviteMember, listMembers, removeMember, resendInvite, updateMember } from "@/lib/services/members";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;
const META = { ip: "203.0.113.9", userAgent: "vitest" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Membres");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Membres SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Cave" })).id;
});
afterAll(async () => { await pool.end(); });

describe("membres de l'organisation", () => {
  it("invitation d'un gérant limité à un établissement, lien à usage unique, périmètre appliqué", async () => {
    await expect(inviteMember(A.ctx, { name: "Gérant", email: "x", role: "manager", allEstablishments: true })).rejects.toThrow(/E-mail invalide/);
    await expect(inviteMember(A.ctx, { name: "Gérant", email: "g@test.local", role: "manager", allEstablishments: false, establishmentIds: [] })).rejects.toThrow(/au moins un établissement/);
    await expect(inviteMember(A.ctx, { name: "Patron", email: "p@test.local", role: "owner" as "manager", allEstablishments: true })).rejects.toThrow(/Rôle invalide/);
    const r = await inviteMember(A.ctx, { name: "Paul Gérant", email: "Gerant@Test.local", role: "manager", allEstablishments: false, establishmentIds: [est1] });
    expect(r.token).toBeTruthy();
    await expect(inviteMember(A.ctx, { name: "Paul", email: "gerant@test.local", role: "chef", allEstablishments: true })).rejects.toThrow(/déjà membre/);
    const s = await acceptInvite(r.token!, "UnTresBonMotDePasse-42", META);
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    expect(ctx.role).toBe("manager");
    expect(ctx.establishmentIds).toEqual([est1]);
    await expect(acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow();
    const list = await listMembers(A.ctx);
    const paul = list.find((m) => m.email === "gerant@test.local")!;
    expect(paul).toMatchObject({ role: "manager", all: false, editable: true, establishments: [{ id: est1, name: "Le Bistrot" }] });
    expect(list.find((m) => m.self)!.editable).toBe(false);
    await expect(resendInvite(A.ctx, paul.id)).rejects.toThrow(/déjà connectée/);
  });

  it("changement de rôle et de périmètre, sessions fermées, garde-fous", async () => {
    const paul = (await listMembers(A.ctx)).find((m) => m.email === "gerant@test.local")!;
    await updateMember(A.ctx, paul.id, { role: "director", allEstablishments: false, establishmentIds: [est1, est2] });
    const ctx = (await loadAccessContext(paul.userId, A.org.id))!;
    expect(ctx.role).toBe("director");
    expect([...ctx.establishmentIds!].sort()).toEqual([est1, est2].sort());
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, paul.userId))).toHaveLength(0);
    const self = (await listMembers(A.ctx)).find((m) => m.self)!;
    await expect(updateMember(A.ctx, self.id, { role: "viewer", allEstablishments: true })).rejects.toThrow(/propre accès/);
    await expect(updateMember(A.ctx, paul.id, { role: "manager", allEstablishments: false, establishmentIds: [crypto.randomUUID()] })).rejects.toThrow();
    // Un administrateur ne nomme pas d'administrateur et ne touche pas au propriétaire.
    const adm = await inviteMember(A.ctx, { name: "Admin", email: "admin@test.local", role: "admin", allEstablishments: true });
    const admCtx = (await loadAccessContext((await acceptInvite(adm.token!, "UnTresBonMotDePasse-42", META)).userId, A.org.id))!;
    await expect(inviteMember(admCtx, { name: "Autre admin", email: "a2@test.local", role: "admin", allEstablishments: true })).rejects.toThrow(/propriétaire/);
    await expect(updateMember(admCtx, self.id, { role: "viewer", allEstablishments: true })).rejects.toThrow(/propriétaire/);
    await expect(inviteMember({ ...A.ctx, role: "manager" }, { name: "X", email: "x@test.local", role: "viewer", allEstablishments: true })).rejects.toThrow(PermissionDeniedError);
    await expect(updateMember(B.ctx, paul.id, { role: "viewer", allEstablishments: true })).rejects.toThrow(/introuvable/);
  });

  it("nouveau lien pour un membre jamais connecté, puis retrait de l'accès", async () => {
    const r = await inviteMember(A.ctx, { name: "Compta", email: "compta@test.local", role: "accountant", allEstablishments: true });
    const compta = (await listMembers(A.ctx)).find((m) => m.email === "compta@test.local")!;
    expect(compta.pendingInviteUntil).toBeTruthy();
    const r2 = await resendInvite(A.ctx, compta.id);
    await expect(acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/plus valable/);
    await removeMember(A.ctx, compta.id);
    await expect(acceptInvite(r2.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/plus valable/);
    expect(await loadAccessContext(compta.userId, A.org.id)).toBeNull();
    const audit = await db.select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.organizationId, A.org.id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["member.invite", "member.update", "member.reinvite", "member.remove"]));
  });
});

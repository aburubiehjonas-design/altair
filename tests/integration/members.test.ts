import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { permissionsForModuleRoles } from "@/lib/auth/module-roles";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { acceptInvite, inviteInfo } from "@/lib/services/team/employee-invitations";
import { loadAccessContext } from "@/lib/services/core/access";
import { accessAdmins, listMembers, removeMember, updateMember } from "@/lib/services/account/members";
import { accessFingerprint } from "@/lib/services/account/members-commun";
import {
  applyJobProfile,
  getMemberAccess,
  resetMemberPermissions,
  setMemberPermissions,
} from "@/lib/services/account/members-droits";
import { inviteMember, memberResetLink, resendInvite } from "@/lib/services/account/members-invitations";
import { completePasswordReset, createResetToken, resetInfo } from "@/lib/services/account/password-reset";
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
afterAll(async () => {
  await pool.end();
});

describe("membres de l'organisation", () => {
  it("invitation d'un gérant limité à un établissement, lien à usage unique, périmètre appliqué", async () => {
    await expect(
      inviteMember(A.ctx, { name: "Gérant", email: "x", role: "manager", allEstablishments: true }),
    ).rejects.toThrow(/Adresse e-mail incomplète/);
    await expect(
      inviteMember(A.ctx, {
        name: "Gérant",
        email: "g@test.local",
        role: "manager",
        allEstablishments: false,
        establishmentIds: [],
      }),
    ).rejects.toThrow(/au moins un établissement/);
    await expect(
      inviteMember(A.ctx, {
        name: "Patron",
        email: "p@test.local",
        role: "owner" as "manager",
        allEstablishments: true,
      }),
    ).rejects.toThrow(/Rôle invalide/);
    const r = await inviteMember(A.ctx, {
      name: "Paul Gérant",
      email: "Gerant@Test.local",
      role: "manager",
      allEstablishments: false,
      establishmentIds: [est1],
    });
    expect(r.token).toBeTruthy();
    await expect(
      inviteMember(A.ctx, { name: "Paul", email: "gerant@test.local", role: "chef", allEstablishments: true }),
    ).rejects.toThrow(/déjà membre/);
    const s = await acceptInvite(r.token!, "UnTresBonMotDePasse-42", META);
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    expect(ctx.role).toBe("manager");
    expect(ctx.establishmentIds).toEqual([est1]);
    await expect(acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow();
    const list = await listMembers(A.ctx);
    const paul = list.find((m) => m.email === "gerant@test.local")!;
    expect(paul).toMatchObject({
      role: "manager",
      all: false,
      editable: true,
      establishments: [{ id: est1, name: "Le Bistrot" }],
    });
    expect(list.find((m) => m.self)!.editable).toBe(false);
    await expect(resendInvite(A.ctx, paul.id)).rejects.toThrow(/déjà connectée/);
    // « Accès refusé » (UX-001) : le gérant voit le nom des personnes qui gèrent les accès, jamais une autre organisation.
    // Une invitation jamais ouverte n'est pas citée ; le propriétaire vient en premier.
    expect(await accessAdmins(ctx)).toEqual([]);
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, A.ctx.userId));
    const admins = await accessAdmins(ctx);
    const [owner] = await db
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, A.ctx.userId));
    expect(admins[0]).toBe(owner!.name);
    expect(admins).not.toContain("Paul Gérant");
    expect(await accessAdmins(B.ctx)).not.toEqual(expect.arrayContaining(admins));
    // Profil métier (MET-011) : réservé au rôle du profil, applique les accès exacts, journalisé.
    await expect(applyJobProfile(A.ctx, paul.id, "commis")).rejects.toThrow(/rôle « Salarié »/);
    const z = await inviteMember(A.ctx, {
      name: "Zoé Commis",
      email: "zoe@test.local",
      role: "staff",
      allEstablishments: true,
    });
    const zoe = (await listMembers(A.ctx)).find((m) => m.email === "zoe@test.local")!;
    expect(z).toBeTruthy();
    const applied = await applyJobProfile(A.ctx, zoe.id, "commis");
    expect(applied).toEqual({ added: [], removed: ["cash.count"] });
    const zctx = (await loadAccessContext(zoe.userId, A.org.id))!;
    expect(zctx.permissions?.has("cash.count")).toBe(false);
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "member.permissions"), eq(schema.auditLog.entityId, zoe.id)));
    expect(log!.after).toMatchObject({ profile: { code: "commis", label: "Commis, plongeur" } });
    await expect(applyJobProfile(ctx, zoe.id, "commis")).rejects.toThrow();
  });

  it("changement de rôle et de périmètre, sessions fermées, garde-fous", async () => {
    const paul = (await listMembers(A.ctx)).find((m) => m.email === "gerant@test.local")!;
    await updateMember(A.ctx, paul.id, { role: "director", allEstablishments: false, establishmentIds: [est1, est2] });
    const ctx = (await loadAccessContext(paul.userId, A.org.id))!;
    expect(ctx.role).toBe("director");
    expect([...ctx.establishmentIds!].sort()).toEqual([est1, est2].sort());
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, paul.userId))).toHaveLength(0);
    const self = (await listMembers(A.ctx)).find((m) => m.self)!;
    await expect(updateMember(A.ctx, self.id, { role: "viewer", allEstablishments: true })).rejects.toThrow(
      /propre accès/,
    );
    await expect(
      updateMember(A.ctx, paul.id, {
        role: "manager",
        allEstablishments: false,
        establishmentIds: [crypto.randomUUID()],
      }),
    ).rejects.toThrow();
    // Un administrateur ne nomme pas d'administrateur et ne touche pas au propriétaire.
    const adm = await inviteMember(A.ctx, {
      name: "Admin",
      email: "admin@test.local",
      role: "admin",
      allEstablishments: true,
    });
    const admCtx = (await loadAccessContext(
      (await acceptInvite(adm.token!, "UnTresBonMotDePasse-42", META)).userId,
      A.org.id,
    ))!;
    await expect(
      inviteMember(admCtx, { name: "Autre admin", email: "a2@test.local", role: "admin", allEstablishments: true }),
    ).rejects.toThrow(/propriétaire/);
    await expect(updateMember(admCtx, self.id, { role: "viewer", allEstablishments: true })).rejects.toThrow(
      /propriétaire/,
    );
    await expect(
      inviteMember(
        { ...A.ctx, role: "manager" },
        { name: "X", email: "x@test.local", role: "viewer", allEstablishments: true },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(updateMember(B.ctx, paul.id, { role: "viewer", allEstablishments: true })).rejects.toThrow(
      /introuvable/,
    );
  });

  it("nouveau lien pour un membre jamais connecté, puis retrait de l'accès", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Compta",
      email: "compta@test.local",
      role: "accountant",
      allEstablishments: true,
    });
    const compta = (await listMembers(A.ctx)).find((m) => m.email === "compta@test.local")!;
    expect(compta.inviteUntil!.getTime()).toBeGreaterThan(Date.now());
    // C07-064 : une invitation dépassée se voit dans la liste, avec sa date.
    const past = new Date(Date.now() - 3_600_000);
    await db
      .update(schema.accountInvites)
      .set({ expiresAt: past })
      .where(eq(schema.accountInvites.userId, compta.userId));
    expect((await listMembers(A.ctx)).find((m) => m.id === compta.id)!.inviteUntil).toEqual(past);
    await db
      .update(schema.accountInvites)
      .set({ expiresAt: new Date(Date.now() + 3_600_000) })
      .where(eq(schema.accountInvites.userId, compta.userId));
    const r2 = await resendInvite(A.ctx, compta.id);
    // Le premier e-mail reste bon tant que le compte n'est pas créé (même adresse, v0.530) ; le retrait ferme tous les liens.
    expect(await inviteInfo(r.token!)).toMatchObject({ email: "compta@test.local" });
    await removeMember(A.ctx, compta.id);
    await expect(acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/plus valable/);
    await expect(acceptInvite(r2.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/plus valable/);
    expect(await loadAccessContext(compta.userId, A.org.id)).toBeNull();
    // C07-066 : réinviter la même personne ne rouvre pas les liens annulés par le retrait.
    const r3 = await inviteMember(A.ctx, {
      name: "Compta",
      email: "compta@test.local",
      role: "accountant",
      allEstablishments: true,
    });
    for (const old of [r, r2]) {
      expect(await inviteInfo(old.token!)).toBeNull();
      await expect(acceptInvite(old.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/plus valable/);
    }
    expect(await inviteInfo(r3.token!)).toMatchObject({ email: "compta@test.local" });
    const again = (await listMembers(A.ctx)).find((m) => m.email === "compta@test.local")!;
    expect(again.inviteUntil!.getTime()).toBeGreaterThan(Date.now());
    await removeMember(A.ctx, again.id);
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.org.id));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["member.invite", "member.update", "member.reinvite", "member.remove"]),
    );
  });

  it("administrateur limité à un établissement : ni « tous les établissements », ni membre hors de son périmètre", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Carole",
      email: "carole@test.local",
      role: "admin",
      allEstablishments: false,
      establishmentIds: [est1],
    });
    const carole = (await loadAccessContext(
      (await acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).userId,
      A.org.id,
    ))!;
    expect(carole.establishmentIds).toEqual([est1]);
    await expect(
      inviteMember(carole, {
        name: "Complice",
        email: "complice@test.local",
        role: "director",
        allEstablishments: true,
      }),
    ).rejects.toThrow(/périmètre/);
    await expect(
      inviteMember(carole, {
        name: "Complice",
        email: "complice@test.local",
        role: "director",
        allEstablishments: false,
        establishmentIds: [est2],
      }),
    ).rejects.toThrow(PermissionDeniedError);
    const ok = await inviteMember(carole, {
      name: "Chef",
      email: "chef-e1@test.local",
      role: "chef",
      allEstablishments: false,
      establishmentIds: [est1],
    });
    expect(ok.token).toBeTruthy();
    const list = await listMembers(A.ctx);
    const paul = list.find((m) => m.email === "gerant@test.local")!; // directeur sur les deux établissements
    await expect(
      updateMember(carole, paul.id, { role: "manager", allEstablishments: false, establishmentIds: [est1] }),
    ).rejects.toThrow(/hors de votre périmètre/);
    await expect(removeMember(carole, paul.id)).rejects.toThrow(/hors de votre périmètre/);
    const chef = list.find((m) => m.email === "chef-e1@test.local")!;
    // La liste vue par Carole ne propose pas de modifier un membre hors de son périmètre (même règle que le service).
    const seen = await listMembers(carole);
    expect(seen.find((m) => m.email === "gerant@test.local")!.editable).toBe(false);
    expect(seen.find((m) => m.email === "chef-e1@test.local")!.editable).toBe(true);
    expect((await listMembers(A.ctx)).find((m) => m.email === "gerant@test.local")!.editable).toBe(true);
    await expect(updateMember(carole, chef.id, { role: "chef", allEstablishments: true })).rejects.toThrow(/périmètre/);
    await updateMember(carole, chef.id, { role: "manager", allEstablishments: false, establishmentIds: [est1] });
  });

  it("comptes partagés entre organisations : aucun lien de mot de passe remis par l'autre organisation", async () => {
    // Bob, invité par A, n'a pas encore cliqué ; B ne peut pas l'ajouter (compte d'une autre organisation).
    const ra = await inviteMember(A.ctx, {
      name: "Bob",
      email: "bob@test.local",
      role: "director",
      allEstablishments: true,
    });
    await expect(
      inviteMember(B.ctx, { name: "Bob", email: "bob@test.local", role: "viewer", allEstablishments: true }),
    ).rejects.toThrow(/autre organisation/);
    // Compte partagé d'avant cette règle (données existantes) : les garde-fous restent.
    const [bobU] = await db.select().from(schema.users).where(eq(schema.users.email, "bob@test.local"));
    await db.insert(schema.memberships).values({ userId: bobU!.id, organizationId: B.org.id, role: "viewer" });
    const bobB = (await listMembers(B.ctx)).find((m) => m.email === "bob@test.local")!;
    expect(bobB.shared).toBe(true);
    expect((await listMembers(A.ctx)).find((m) => m.email === "bob@test.local")!.shared).toBe(true);
    await expect(resendInvite(B.ctx, bobB.id)).rejects.toThrow(/autre organisation/);
    // Jamais connecté mais partagé : le message renvoie vers « mot de passe oublié », pas vers un lien d'invitation (refusé lui aussi).
    await expect(memberResetLink(B.ctx, bobB.id)).rejects.toThrow(/autre organisation/);
    // Le compte est désormais partagé : le lien de A ne fixe plus le mot de passe non plus (sinon A prendrait la main sur l'accès à B).
    await expect(acceptInvite(ra.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/mot de passe oublié/);
    // Bob s'est connecté (via « mot de passe oublié ») : B ne peut pas obtenir de lien de nouveau mot de passe pour lui.
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, bobB.userId));
    await expect(memberResetLink(B.ctx, bobB.id)).rejects.toThrow(/autre organisation/);
    // Lien remis par l'administrateur de A avant que Bob ne rejoigne B : il ne vaut plus une fois le compte partagé.
    const dan = await inviteMember(A.ctx, {
      name: "Dan",
      email: "dan@test.local",
      role: "viewer",
      allEstablishments: true,
    });
    const danId = (await acceptInvite(dan.token!, "UnTresBonMotDePasse-42", META)).userId;
    const danA = (await listMembers(A.ctx)).find((m) => m.email === "dan@test.local")!;
    expect(danA.shared).toBe(false);
    const link = await memberResetLink(A.ctx, danA.id);
    // Dan s'est déjà connecté : B ne peut pas l'ajouter ; ajouté quand même (donnée existante), le lien de A ne vaut plus.
    await expect(
      inviteMember(B.ctx, { name: "Dan", email: "dan@test.local", role: "viewer", allEstablishments: true }),
    ).rejects.toThrow(/autre organisation/);
    await db.insert(schema.memberships).values({ userId: danId, organizationId: B.org.id, role: "viewer" });
    expect(await resetInfo(link.token)).toBeNull();
    await expect(completePasswordReset(link.token, "PrisDeContrôle-2026", META)).rejects.toThrow(/plus valable/);
    // Un lien demandé par la personne elle-même (mot de passe oublié) reste utilisable.
    const own = await db.transaction((tx) => createResetToken(tx, A.org.id, danId, danId, 3_600_000));
    expect(await resetInfo(own.token)).not.toBeNull();
  });

  it("invitation créée par une organisation, compte ajouté ensuite à une autre : le lien ne fixe plus le mot de passe", async () => {
    const rb = await inviteMember(B.ctx, {
      name: "Eve",
      email: "eve@test.local",
      role: "viewer",
      allEstablishments: true,
    });
    await expect(
      inviteMember(A.ctx, { name: "Eve", email: "eve@test.local", role: "director", allEstablishments: true }),
    ).rejects.toThrow(/autre organisation/);
    // Compte partagé d'avant cette règle : le lien de B ne fixe plus le mot de passe.
    const [eve] = await db.select().from(schema.users).where(eq(schema.users.email, "eve@test.local"));
    await db.insert(schema.memberships).values({ userId: eve!.id, organizationId: A.org.id, role: "director" });
    await expect(acceptInvite(rb.token!, "UnTresBonMotDePasse-42", META)).rejects.toThrow(/mot de passe oublié/);
  });
});

describe("rôles par module (v0.251)", () => {
  it("invitation avec un ou plusieurs rôles : la personne n'a que les droits de ses modules", async () => {
    await expect(
      inviteMember(A.ctx, {
        name: "Sans Module",
        email: "sans@test.local",
        role: "module",
        moduleRoles: { haccp: "aucun" },
        allEstablishments: true,
      }),
    ).rejects.toThrow(/au moins un module/);
    const r = await inviteMember(A.ctx, {
      name: "Karim Modules",
      email: "karim@test.local",
      role: "module",
      moduleRoles: { haccp: "modification", achats: "lecture", rh: "aucun" },
      allEstablishments: true,
    });
    const s = await acceptInvite(r.token!, "MotDePasse-Module-7", META);
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    expect(ctx.role).toBe("module");
    const { hasPermission } = await import("@/lib/auth/permissions");
    expect(hasPermission(ctx, "haccp.record")).toBe(true);
    expect(hasPermission(ctx, "haccp.manage")).toBe(true);
    expect(hasPermission(ctx, "purchases.view")).toBe(true);
    expect(hasPermission(ctx, "purchases.manage")).toBe(false);
    expect(hasPermission(ctx, "team.view")).toBe(false);
    expect(hasPermission(ctx, "dashboard.view")).toBe(false);
    expect(hasPermission(ctx, "members.manage")).toBe(false);
    const karim = (await listMembers(A.ctx)).find((m) => m.email === "karim@test.local")!;
    expect(karim.moduleRoles).toEqual({ haccp: "modification", achats: "lecture" });

    // Modification : RH en lecture seule ajoutée, HACCP retiré ; puis rôle complet, les droits de module ne suivent pas.
    await updateMember(A.ctx, karim.id, {
      role: "module",
      moduleRoles: { haccp: "aucun", rh: "lecture", achats: "lecture" },
      allEstablishments: true,
    });
    let row = (await listMembers(A.ctx)).find((m) => m.email === "karim@test.local")!;
    expect(row.moduleRoles).toEqual({ rh: "lecture", achats: "lecture" });
    await updateMember(A.ctx, karim.id, { role: "chef", allEstablishments: true });
    row = (await listMembers(A.ctx)).find((m) => m.email === "karim@test.local")!;
    expect(row).toMatchObject({ role: "chef", moduleRoles: null, permissionsAdded: [], permissionsRemoved: [] });
  });

  describe("réglage fin d'un accès par module", () => {
    const HACCP = { role: "module", moduleRoles: { haccp: "lecture" }, allEstablishments: true } as const;
    const base = permissionsForModuleRoles({ haccp: "lecture" });
    const of = async (id: string) => (await listMembers(A.ctx)).find((m) => m.id === id)!;
    async function invite(email: string) {
      await inviteMember(A.ctx, { name: email, email, ...HACCP });
      return (await listMembers(A.ctx)).find((m) => m.email === email)!.id;
    }

    // C12-269 : les droits des modules passaient tous pour des ajouts, et ce bouton les retirait tous.
    it("« Revenir aux accès du rôle » garde les modules et n'enlève que les ajouts", async () => {
      const id = await invite("module1@test.local");
      expect(await getMemberAccess(A.ctx, id)).toMatchObject({ roleDefaults: base, added: [], removed: [] });
      await setMemberPermissions(A.ctx, id, [...base, "bank.view"]);
      expect(await getMemberAccess(A.ctx, id)).toMatchObject({ added: ["bank.view"], removed: [] });
      await resetMemberPermissions(A.ctx, id);
      expect((await of(id)).permissionsAdded).toEqual(base);
      expect((await of(id)).moduleRoles).toEqual({ haccp: "lecture" });
    });

    it("sans module complet, revenir au rôle est refusé au lieu de tout retirer", async () => {
      const id = await invite("module2@test.local");
      await setMemberPermissions(A.ctx, id, ["bank.view"]);
      await expect(resetMemberPermissions(A.ctx, id)).rejects.toThrow(/choisissez ses modules/);
      expect((await of(id)).permissionsAdded).toEqual(["bank.view"]);
    });

    it("un module retiré entre-temps ne revient pas par une page restée ouverte", async () => {
      const id = await invite("module3@test.local");
      const m = await of(id);
      const shown = accessFingerprint({
        role: m.role,
        all: m.all,
        establishmentIds: [],
        added: m.permissionsAdded,
        removed: m.permissionsRemoved,
      });
      await updateMember(A.ctx, id, { role: "module", moduleRoles: { achats: "lecture" }, allEstablishments: true });
      await expect(resetMemberPermissions(A.ctx, id, undefined, shown)).rejects.toThrow(/vient de changer/);
    });

    // C12-270 : ouvrir un restaurant de plus effaçait le réglage fin sans le dire.
    it("changer les restaurants garde le réglage fin, changer les modules le remet à zéro", async () => {
      const id = await invite("module4@test.local");
      await setMemberPermissions(A.ctx, id, [...base, "bank.view"]);
      expect(await updateMember(A.ctx, id, HACCP)).toBe(false);
      await updateMember(A.ctx, id, { ...HACCP, allEstablishments: false, establishmentIds: [est1] });
      expect(await of(id)).toMatchObject({ all: false, permissionsAdded: [...base, "bank.view"].sort() });
      await updateMember(A.ctx, id, { role: "module", moduleRoles: { rh: "lecture" }, allEstablishments: true });
      expect((await of(id)).permissionsAdded).toEqual(permissionsForModuleRoles({ rh: "lecture" }));
    });
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import {
  employeeAccess,
  grantEmployeeAccess,
  setEmployeeAccessKind,
  revokeEmployeeAccess,
} from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import { getMemberAccess, resetMemberPermissions, setMemberPermissions } from "@/lib/services/account/members-droits";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { listMembers, updateMember } from "@/lib/services/account/members";
import { hasPermission, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const META = { ip: "203.0.113.9", userAgent: "vitest" };
const PW = "UnTresBonMotDePasse-42";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Roles");
  const co = await createCompany(A.ctx, { legalName: "Roles SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
});
afterAll(async () => {
  await pool.end();
});

async function member(email: string, role: "manager" | "admin" | "controller" | "purchasing" | "rh") {
  const r = await inviteMember(A.ctx, { name: email, email, role, allEstablishments: true });
  const s = await acceptInvite(r.token!, PW, META);
  const ctx = (await loadAccessContext(s.userId, A.org.id))!;
  return { ctx, id: (await listMembers(A.ctx)).find((m) => m.email === email)!.id };
}

describe("rôles et accès personnalisés", () => {
  it("nouveaux rôles : contrôleur de gestion et achats invitables", async () => {
    const c = await member("controle@test.local", "controller");
    expect(c.ctx.role).toBe("controller");
    expect(hasPermission(c.ctx, "finance.view")).toBe(true);
    const p = await member("achats@test.local", "purchasing");
    expect(hasPermission(p.ctx, "purchases.manage")).toBe(true);
    expect(hasPermission(p.ctx, "finance.view")).toBe(false);
  });

  it("le propriétaire ajoute et retire des accès ; la personne les a dès sa prochaine page", async () => {
    const m = await member("resp@test.local", "manager");
    const access = await getMemberAccess(A.ctx, m.id);
    const granted = [...access.roleDefaults.filter((p) => p !== "marketing.manage"), "bank.view"];
    const r = await setMemberPermissions(A.ctx, m.id, granted);
    expect(r).toEqual({ added: ["bank.view"], removed: ["marketing.manage"] });
    const ctx = (await loadAccessContext(m.ctx.userId, A.org.id))!;
    expect(hasPermission(ctx, "bank.view")).toBe(true);
    expect(hasPermission(ctx, "marketing.manage")).toBe(false);
    expect(hasPermission(ctx, "team.manage")).toBe(true);
    const listed = (await listMembers(A.ctx)).find((x) => x.id === m.id)!;
    expect(listed).toMatchObject({
      customizable: true,
      permissionsAdded: ["bank.view"],
      permissionsRemoved: ["marketing.manage"],
    });
    // Changement de rôle : on garde les écarts encore utiles.
    await updateMember(A.ctx, m.id, { role: "director", allEstablishments: true });
    const after = await getMemberAccess(A.ctx, m.id);
    expect(after.removed).toEqual(["marketing.manage"]);
    expect(after.added).toEqual([]); // la direction voit déjà la banque
    await resetMemberPermissions(A.ctx, m.id);
    expect(await getMemberAccess(A.ctx, m.id)).toMatchObject({ added: [], removed: [] });
  });

  it("seul le propriétaire personnalise, jamais pour lui-même", async () => {
    const adm = await member("admin@test.local", "admin");
    const target = (await listMembers(A.ctx)).find((x) => x.email === "achats@test.local")!;
    await expect(setMemberPermissions(adm.ctx, target.id, [])).rejects.toThrow(/propriétaire/);
    expect((await listMembers(adm.ctx)).every((x) => !x.customizable)).toBe(true);
    const self = (await listMembers(A.ctx)).find((x) => x.self)!;
    await expect(setMemberPermissions(A.ctx, self.id, [])).rejects.toThrow(/propre accès/);
  });

  // C11-075 : « Voir les stocks » décoché avec « Gérer les stocks » laissé coché fermait l'accueil d'Achats.
  it("un geste sans son « Voir » n'est pas gardé, le reste de l'accès ne bouge pas", async () => {
    const m = await member("resp3@test.local", "manager");
    const r = await setMemberPermissions(
      A.ctx,
      m.id,
      ROLE_PERMISSIONS.manager.filter((p) => p !== "stock.view"),
    );
    expect(r).toEqual({ added: [], removed: ["stock.manage", "stock.view"] });
  });

  it("un droit retiré est refusé côté serveur", async () => {
    const m = await member("resp2@test.local", "manager");
    const defaults = ROLE_PERMISSIONS.manager.filter((p) => p !== "team.view" && p !== "team.manage");
    await setMemberPermissions(A.ctx, m.id, defaults);
    const ctx = (await loadAccessContext(m.ctx.userId, A.org.id))!;
    await expect(listEmployees(ctx, [est])).rejects.toMatchObject({ permission: "team.view" });
  });
});

describe("accès salarié : HACCP seulement, RH et planning", () => {
  it("accès RH donné par la direction, refusé à un responsable sans données sensibles", async () => {
    const emp = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Rita",
      birthName: "Exemple",
      email: "rita@test.local",
    });
    const resp = (await loadAccessContext(
      (await listMembers(A.ctx)).find((x) => x.email === "resp2@test.local")!.userId,
      A.org.id,
    ))!;
    const respFull = { ...resp, permissions: null };
    await expect(grantEmployeeAccess(respFull, emp.id, undefined, "rh")).rejects.toThrow(/droits que vous n'avez pas/);
    const g = await grantEmployeeAccess(A.ctx, emp.id, undefined, "rh");
    const s = await acceptInvite(g.token!, PW, META);
    const ctx = (await loadAccessContext(s.userId, A.org.id))!;
    expect(ctx.role).toBe("rh");
    expect(ctx.establishmentIds).toEqual([est]);
    expect(hasPermission(ctx, "team.manage")).toBe(true);
    expect(hasPermission(ctx, "finance.view")).toBe(false);
    // Un responsable ne rétrograde ni ne retire un accès RH.
    // Et sa page ne lui propose aucun bouton pour cet accès ; la personne elle-même ne peut pas le retirer (C11-177).
    expect(await employeeAccess(respFull, emp.id)).toMatchObject({ outOfReach: true, mine: false });
    expect(await employeeAccess(A.ctx, emp.id)).toMatchObject({ outOfReach: false, mine: false });
    expect(await employeeAccess(ctx, emp.id)).toMatchObject({ outOfReach: false, mine: true });
    await expect(setEmployeeAccessKind(respFull, emp.id, "staff")).rejects.toThrow(/droits que vous n'avez pas/);
    await expect(revokeEmployeeAccess(respFull, emp.id)).rejects.toThrow(/droits que vous n'avez pas/);
    await setEmployeeAccessKind(A.ctx, emp.id, "cuisine");
    const c2 = (await loadAccessContext(s.userId, A.org.id))!;
    expect(c2.role).toBe("cuisine");
    expect(hasPermission(c2, "team.view")).toBe(false);
    expect(hasPermission(c2, "haccp.record")).toBe(true);
  });
});

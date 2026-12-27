/** Accès salarié quand l'e-mail de la fiche a changé depuis l'ouverture du compte (tour 95). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  employeeAccess,
  grantEmployeeAccess,
  grantEmployeeAccessBulk,
  revokeEmployeeAccess,
} from "@/lib/services/team/employee-acces";
import { partsFingerprint } from "@/lib/team/access-parts";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Courriel");
  const co = await createCompany(A.ctx, { legalName: "Courriel SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Courriel Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

const embaucher = async (firstName: string, email: string) =>
  (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName, birthName: "Exemple", email })).id;
const changer = (id: string, email: string) =>
  db.update(schema.employees).set({ email }).where(eq(schema.employees.id, id));
const compte = async (id: string) =>
  (await db.select({ u: schema.employees.userId }).from(schema.employees).where(eq(schema.employees.id, id)))[0]!.u!;
const membre = async (userId: string) =>
  (await db.select().from(schema.memberships).where(eq(schema.memberships.userId, userId))).length;
const visiteur = { ip: "203.0.113.9", userAgent: "vitest" };

describe("e-mail de la fiche changé après l'ouverture de l'accès", () => {
  it("invitation partie à une mauvaise adresse : le nouveau lien remplace l'ancien, qui ne marche plus", async () => {
    const id = await embaucher("Inès", "ines-faute@exemple.test");
    const premier = await grantEmployeeAccess(A.ctx, id);
    const ancien = await compte(id);
    await changer(id, "ines@exemple.test");
    expect(await employeeAccess(A.ctx, id)).toMatchObject({ newAccountFor: "ines@exemple.test" });
    // Comme l'écran : les cases affichées à l'ouverture de la page sont renvoyées avec l'enregistrement.
    const vu = partsFingerprint((await employeeAccess(A.ctx, id)).parts!);
    const second = await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], null, vu);
    expect(second.token).toBeTruthy();
    expect(await compte(id)).not.toBe(ancien);
    expect(await membre(ancien)).toBe(0);
    await expect(acceptInvite(premier.token!, "MotDePasse-Essai-1", visiteur)).rejects.toThrow();
    await acceptInvite(second.token!, "MotDePasse-Essai-1", visiteur);
    expect(await employeeAccess(A.ctx, id)).toMatchObject({ active: true, newAccountFor: null });
  });

  // Aucun test ne le vérifiait : retirer la ligne qui ferme l'invitation ne faisait rien échouer (tour 145).
  it("mot de passe choisi par le responsable : le lien envoyé avant ne permet plus d'en choisir un autre", async () => {
    const id = await embaucher("Noa", "noa@exemple.test");
    const premier = await grantEmployeeAccess(A.ctx, id);
    const choisi = await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "Fictif-Responsable-2");
    expect(choisi).toMatchObject({ token: null, reason: "password" });
    await expect(acceptInvite(premier.token!, "MotDePasse-Essai-1", visiteur)).rejects.toThrow();
  });

  it("compte déjà utilisé : ouvrir l'accès à plusieurs salariés garde le même compte", async () => {
    const id = await embaucher("Malo", "malo@exemple.test");
    const g = await grantEmployeeAccess(A.ctx, id);
    await acceptInvite(g.token!, "MotDePasse-Essai-1", visiteur);
    const avant = await compte(id);
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, avant));
    await changer(id, "malo-neuf@exemple.test");
    const r = await grantEmployeeAccessBulk(A.ctx, [id], ["planning"]);
    expect(r.results[0]).toMatchObject({ ok: true, token: null, reason: "existing" });
    expect(await compte(id)).toBe(avant);
    expect(await membre(avant)).toBe(1);
  });

  it("ancien salarié de retour avec une autre adresse : un nouveau compte, et l'écran l'annonce", async () => {
    const id = await embaucher("Lila", "lila@exemple.test");
    const g = await grantEmployeeAccess(A.ctx, id);
    await acceptInvite(g.token!, "MotDePasse-Essai-1", visiteur);
    await revokeEmployeeAccess(A.ctx, id);
    expect(await employeeAccess(A.ctx, id)).toMatchObject({ active: false, newAccountFor: null });
    await changer(id, "lila-neuve@exemple.test");
    expect(await employeeAccess(A.ctx, id)).toMatchObject({ newAccountFor: "lila-neuve@exemple.test" });
    expect((await grantEmployeeAccess(A.ctx, id)).token).toBeTruthy();
  });
});

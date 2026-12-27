/** Liste des clients d'Admin ALTAIR : recherche par numéro, clients sans action, fichier téléchargé (C14-244 à C14-246). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { clientList, exportClients } from "@/lib/services/platform/client-list";
import { getPlatformClient } from "@/lib/services/platform/platform-admin";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
let S: Awaited<ReturnType<typeof makeTenant>>;
const later = new Date(Date.now() + 40 * 86_400_000);
const names = async (q: string, filter: "tous" | "inactifs" | "a-confirmer" = "tous", now?: Date) =>
  (await clientList(A.userId, { q, filter, sort: "nom" }, db, now)).found.map((x) => x.name);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Altair");
  R = await makeTenant("Bistrot");
  S = await makeTenant("Silencieux");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  const co = await createCompany(R.ctx, { legalName: "=Alpha SARL", siren: "732829320" });
  const e = await createEstablishment(R.ctx, { companyId: co.id, name: "Salle" });
  await db
    .update(schema.establishments)
    .set({ contactPhone: "+33612345678", contactEmail: "salle@test.local" })
    .where(eq(schema.establishments.id, e.id));
});
afterAll(() => pool.end());

describe("liste des clients", () => {
  it("refusée à un compte ordinaire, l'écran comme le fichier", async () => {
    const input = { filter: "tous", sort: "nom" } as const;
    await expect(clientList(R.userId, input)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(exportClients(R.userId, input)).rejects.toBeInstanceOf(PlatformAccessError);
  });
  it.each(["06 12 34 56 78", "732 829 320", "alpha sarl", "salle@test"])("« %s » trouve le bon client", async (q) => {
    expect(await names(q)).toEqual(["Bistrot"]);
  });
  it("un client qui agit n'est pas « sans action », un client silencieux depuis 30 jours l'est", async () => {
    await db.execute(
      sql`INSERT INTO audit_log (organization_id, user_id, action, entity_type, created_at) VALUES (${R.org.id}, ${R.userId}, 'haccp.temperature_create', 'x', ${new Date(later.getTime() - 86_400_000).toISOString()})`,
    );
    const r = await names("", "inactifs", later);
    expect(r).toContain("Silencieux");
    expect(r).not.toContain("Bistrot");
    // Inscrit à l'instant : trop tôt pour le dire.
    expect(await names("", "inactifs")).toEqual([]);
  });
  it("une inscription non confirmée se voit dans la liste, le fichier et la fiche (C14-265)", async () => {
    const N = await makeTenant("Bloqué");
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, N.org.id));
    await db.update(schema.users).set({ emailVerificationPending: true }).where(eq(schema.users.id, N.userId));
    expect(await names("", "a-confirmer")).toEqual(["Bloqué"]);
    // Client sans aucun propriétaire : ce n'est pas une adresse à confirmer.
    await db.update(schema.memberships).set({ role: "manager" }).where(eq(schema.memberships.userId, S.userId));
    await db
      .update(schema.organizations)
      .set({ createdVia: "inscription" })
      .where(eq(schema.organizations.id, S.org.id));
    expect(await names("", "a-confirmer")).toEqual(["Bloqué"]);
    const { body } = await exportClients(A.userId, { filter: "a-confirmer", sort: "nom" });
    expect(body.split("\r\n")[1]).toContain("Bloqué;Adresse non confirmée;");
    expect((await getPlatformClient(A.userId, N.org.id)).members).toMatchObject([{ unconfirmed: true }]);
    expect((await getPlatformClient(A.userId, R.org.id)).members).toMatchObject([{ unconfirmed: false }]);
  });
  it("le fichier suit la recherche, neutralise les formules, dit ce qui manque et laisse une trace", async () => {
    const { body, fileName } = await exportClients(A.userId, { q: "0612345678", filter: "tous", sort: "nom" });
    const lines = body.split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(";'=Alpha SARL;");
    expect(lines[1]).toContain("Bistrot;Ouvert;");
    const all = await exportClients(A.userId, { filter: "tous", sort: "nom" });
    expect(all.body.split("\r\n").find((l) => l.startsWith("Silencieux"))).toContain("Donnée manquante");
    const log = await db
      .select({ after: schema.auditLog.after, org: schema.auditLog.organizationId })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "platform.client_list_export"));
    expect(log).toContainEqual({ after: { fileName, rows: 1 }, org: null });
    expect(S.org.name).toBe("Silencieux");
  });
});

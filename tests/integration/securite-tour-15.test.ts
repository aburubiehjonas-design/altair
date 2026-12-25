import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { CATEGORIES } from "@/lib/notify/catalog";
import { connectPlatformMailbox, makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

// Audit cyber, tour 15. Données fictives uniquement.
const session = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => session.value }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const IBAN = "FR7630006000011234567890189",
  AUTRE = "FR1420041010050500013M02606";
const PW = "MotDePasseTest-123";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, company: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour15");
  company = (await createCompany(A.ctx, { legalName: "Tour15 SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: company, name: "Tour15 Paris" })).id;
  await connectPlatformMailbox(A.org.id);
});
afterAll(async () => {
  await pool.end();
});

/** Tout l'enregistrement, sans ses identifiants tirés au hasard : l'un d'eux contenait « 2606 », la fin de l'IBAN. */
const sansIdentifiants = (x: unknown) =>
  JSON.stringify(x).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "");

describe("IBAN d'un salarié changé (C13-059)", () => {
  const base = () => ({ establishmentId: est, team: "Cuisine", firstName: "Lucie", birthName: "Martin" });
  const mails = async (to: string) =>
    db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.toEmail, to), eq(schema.emailOutbox.kind, "alerte_securite")));

  it("avec un accès : le salarié est prévenu, sans le numéro ; rien si l'IBAN n'a pas bougé", async () => {
    const e = await createEmployee(A.ctx, { ...base(), iban: IBAN });
    const userId = await createUser({ email: "lucie@test.local", displayName: "Lucie", password: PW });
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId: A.org.id, role: "staff", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est });
    await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, e.id));
    const recues = () =>
      db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "iban_modifie")))
        .orderBy(desc(schema.notifications.createdAt));

    await updateEmployee(A.ctx, e.id, { ...base(), iban: "FR76 3000 6000 0112 3456 7890 189", phone: "0600000000" });
    await updateEmployee(A.ctx, e.id, base());
    expect(await recues()).toHaveLength(0);

    await updateEmployee(A.ctx, e.id, { ...base(), iban: AUTRE });
    const [n, ...rest] = await recues();
    expect(rest).toHaveLength(0);
    expect(n).toMatchObject({ title: "L'IBAN de votre fiche salarié a été changé", href: "/mon-planning/moi" });
    expect(sansIdentifiants(n)).not.toMatch(/2606|0189/);

    await updateEmployee(A.ctx, e.id, { ...base(), iban: "" });
    expect((await recues())[0]!.title).toBe("L'IBAN de votre fiche salarié a été retiré");
  });

  it("alertes « Mon espace » coupées : l'e-mail d'IBAN changé part quand même (C18-049)", async () => {
    const e = await createEmployee(A.ctx, { ...base(), firstName: "Nora", iban: IBAN });
    const userId = await createUser({ email: "nora@test.local", displayName: "Nora", password: PW });
    await db
      .insert(schema.memberships)
      .values({ userId, organizationId: A.org.id, role: "staff", allEstablishments: true });
    await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, e.id));
    for (const { code: category } of CATEGORIES)
      for (const channel of ["email", "in_app"])
        await db
          .insert(schema.notificationPreferences)
          .values({ organizationId: A.org.id, userId, category, channel, enabled: false });
    await updateEmployee(A.ctx, e.id, { ...base(), firstName: "Nora", iban: AUTRE });
    const recus = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, "nora@test.local"));
    expect(recus.map((m) => m.subject).join()).toMatch(/IBAN/);
  });

  it("sans accès : e-mail à l'adresse d'avant, même si elle change dans le même enregistrement", async () => {
    const e = await createEmployee(A.ctx, { ...base(), birthName: "Durand", email: "vraie@test.local", iban: IBAN });
    await updateEmployee(A.ctx, e.id, { ...base(), birthName: "Durand", email: "fausse@test.local", iban: AUTRE });
    const [mail, ...rest] = await mails("vraie@test.local");
    expect(rest).toHaveLength(0);
    expect(mail!.subject).toContain("IBAN de votre fiche salarié a été changé");
    expect(sansIdentifiants(mail)).not.toMatch(/2606|0189/);
    expect(await mails("fausse@test.local")).toHaveLength(0);
  });
});

describe("Effacer un restaurant ou une société redemande le mot de passe (C13-060)", () => {
  const form = (x: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(x)) f.set(k, v);
    return f;
  };
  const idle = { status: "idle", message: null } as const;
  const restants = () => db.select().from(schema.establishments).where(eq(schema.establishments.id, est));

  it("sans mot de passe ou avec un mauvais, rien n'est effacé ; avec le bon, l'effacement a lieu", async () => {
    const { deleteEstablishmentAction } =
      await import("@/app/(app)/administration/etablissements/[id]/supprimer/actions");
    const { deleteCompanyAction } = await import("@/app/(app)/administration/societes/[id]/supprimer/actions");
    session.value = { ctx: A.ctx, user: { id: A.userId } };
    await markArchivesTaken();
    const e = { establishmentId: est, confirmName: "Tour15 Paris" };
    const c = { companyId: company, confirmName: "Tour15 SAS" };
    expect((await deleteEstablishmentAction(idle, form(e))).message).toMatch(/mot de passe/);
    expect((await deleteEstablishmentAction(idle, form({ ...e, password: "faux" }))).message).toMatch(/incorrect/);
    expect((await deleteCompanyAction(idle, form(c))).message).toMatch(/mot de passe/);
    expect((await deleteCompanyAction(idle, form({ ...c, password: "faux" }))).message).toMatch(/incorrect/);
    expect(await restants()).toHaveLength(1);
    await expect(deleteEstablishmentAction(idle, form({ ...e, password: PW }))).rejects.toThrow(
      /redirect:.*supprime=1/,
    );
    expect(await restants()).toHaveLength(0);
    await expect(deleteCompanyAction(idle, form({ ...c, password: PW }))).rejects.toThrow(/redirect:.*societe/);
  });
});

describe("Fermer le compte ou transférer la direction redemande le mot de passe (C18-048)", () => {
  const form = (x: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(x)) f.set(k, v);
    return f;
  };
  const idle = { status: "idle", message: null } as const;

  it("fermeture : refusée sans le bon mot de passe, puis programmée ; l'annulation n'en demande pas", async () => {
    const { requestClosureAction, cancelClosureAction } = await import("@/app/(app)/administration/fermer/actions");
    const B = await makeTenant("Fermeture");
    session.value = { ctx: B.ctx, user: { id: B.userId } };
    await markArchivesTaken();
    const prevue = async () =>
      (await db.select().from(schema.organizations).where(eq(schema.organizations.id, B.org.id)))[0]!
        .closureRequestedAt;
    const f = { confirmName: B.org.name };
    expect((await requestClosureAction(idle, form(f))).message).toMatch(/mot de passe/);
    expect((await requestClosureAction(idle, form({ ...f, password: "faux" }))).message).toMatch(/incorrect/);
    expect(await prevue()).toBeNull();
    expect(await requestClosureAction(idle, form({ ...f, password: PW }))).toMatchObject({ status: "success" });
    expect(await prevue()).not.toBeNull();
    expect(await cancelClosureAction(idle, form({}))).toMatchObject({ status: "success" });
    expect(await prevue()).toBeNull();
  });

  it("direction : reste au propriétaire sans le bon mot de passe, puis passe à la personne choisie", async () => {
    const { transferOwnershipAction } = await import("@/app/(app)/administration/member-actions");
    const B = await makeTenant("Passation");
    session.value = { ctx: B.ctx, user: { id: B.userId } };
    const userId = await createUser({ email: "suite@test.local", displayName: "Suite", password: PW });
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, userId));
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId: B.org.id, role: "manager", allEstablishments: true })
      .returning();
    const role = async () =>
      (await db.select().from(schema.memberships).where(eq(schema.memberships.id, m!.id)))[0]!.role;
    expect((await transferOwnershipAction(idle, form({ id: m!.id }))).message).toMatch(/mot de passe/);
    expect((await transferOwnershipAction(idle, form({ id: m!.id, password: "faux" }))).message).toMatch(/incorrect/);
    expect(await role()).toBe("manager");
    await expect(transferOwnershipAction(idle, form({ id: m!.id, password: PW }))).rejects.toThrow(/redirect:/);
    expect(await role()).toBe("owner");
  });
});

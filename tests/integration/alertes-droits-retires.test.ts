import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { Client } from "pg";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { removeMember, updateMember } from "@/lib/services/account/members";
import { listNotifications, nothingToRead, unreadNotificationCount } from "@/lib/services/core/feedback";
import { membersWith } from "@/lib/services/core/notification-commun";
import { loadAccessContext } from "@/lib/services/core/access";
import { controleDesAlertes } from "@/lib/services/core/alerte-permise";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 360°, chantier 16, C16-265 à C16-267 : la cloche suit les droits d'aujourd'hui. Données fictives. */
const N = schema.notifications,
  M = schema.memberships;
let A: Awaited<ReturnType<typeof makeTenant>>, max: string, admin: AccessContext, quai: string, port: string;

const member = async (email: string, role: "director" | "admin") => {
  const userId = await createUser({ email, displayName: email.split("@")[0]!, password: "MotDePasseTest-123" });
  await db.insert(M).values({ userId, organizationId: A.org.id, role, allEstablishments: true });
  return userId;
};
const memberId = async (userId: string) =>
  (
    await db
      .select({ id: M.id })
      .from(M)
      .where(and(eq(M.userId, userId), eq(M.organizationId, A.org.id)))
  )[0]!.id;
const cloche = async (userId: string) => {
  const ctx = (await loadAccessContext(userId, A.org.id))!;
  const l = await listNotifications(ctx);
  expect(await unreadNotificationCount(ctx)).toBe(l.unread);
  expect(l.total).toBe(l.items.length);
  return l.items.map((n) => n.title).sort();
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Droits", "owner", ["haccp", "rh", "achats", "finance"]);
  const co = await createCompany(A.ctx, { legalName: "Droits SAS" });
  quai = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Quai" })).id;
  port = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  const userId = await member("admin@test.local", "admin");
  admin = { userId, organizationId: A.org.id, role: "admin", establishmentIds: null };
});
beforeEach(async () => {
  await db.delete(N);
  await db.delete(schema.users).where(eq(schema.users.email, "max@test.local"));
  max = await member("max@test.local", "director");
  await db.insert(N).values(
    [
      ["acompte_demande", "Acompte de Zoé", "/rh/acomptes"],
      ["absence_demande", "Absence de Zoé", "/equipe/demandes"],
      ["tresorerie_seuil", "Trésorerie basse", null],
      ["acompte_reponse", "Votre acompte", "/mon-planning/acompte"],
      ["planning", "Votre planning", null],
      ["temperature_hors_plage", "Frigo du Quai", `/haccp/temperatures?e=${quai}`],
      ["temperature_hors_plage", "Frigo du Port", `/haccp/temperatures?e=${port}`],
    ].map(([kind, title, href]) => ({ organizationId: A.org.id, userId: max, kind: kind!, title: title!, href })),
  );
});
afterAll(async () => {
  await pool.end();
});

it("responsable redevenu serveur : ses alertes d'équipe et de trésorerie ne se lisent plus, les siennes restent", async () => {
  await db.update(N).set({ kind: "tresorerie" }).where(eq(N.kind, "tresorerie_seuil"));
  expect(await cloche(max)).toHaveLength(7);
  await updateMember(A.ctx, await memberId(max), { role: "staff", allEstablishments: false, establishmentIds: [quai] });
  await db.delete(N).where(eq(N.kind, "acces_change"));
  expect(await cloche(max)).toEqual(["Frigo du Quai", "Votre acompte", "Votre planning"]);
  // Rien n'est effacé : le droit rendu, tout revient.
  await updateMember(A.ctx, await memberId(max), { role: "director", allEstablishments: true });
  await db.delete(N).where(eq(N.kind, "acces_change"));
  expect(await cloche(max)).toHaveLength(7);
});

it("une alerte cachée ne garde pas les autres sur l'écran verrouillé", async () => {
  await db.delete(N).where(and(eq(N.userId, max), eq(N.kind, "planning")));
  await db.delete(N).where(and(eq(N.userId, max), eq(N.kind, "acompte_reponse")));
  await db.delete(N).where(and(eq(N.userId, max), eq(N.kind, "temperature_hors_plage")));
  await db.delete(N).where(and(eq(N.userId, max), eq(N.kind, "tresorerie_seuil")));
  expect(await nothingToRead(max)).toBe(false);
  await db.update(M).set({ role: "staff" }).where(eq(M.userId, max));
  expect(await nothingToRead(max)).toBe(true);
});

it("demande d'un collègue gardée pour le matin : elle ne sonne plus chez un ancien responsable", async () => {
  const garde = (href: string) =>
    controleDesAlertes(db)({ organizationId: A.org.id, userId: max, category: "absences", payload: { href } });
  expect(await garde("/rh/acomptes")).toBe(true);
  await db.update(M).set({ role: "staff" }).where(eq(M.userId, max));
  expect(await garde("/rh/acomptes")).toBe(false);
  expect(await garde("/mon-planning/acompte")).toBe(true);
});

it("accès de direction retiré par un collègue : le propriétaire l'apprend, pas quand il le fait lui-même", async () => {
  const dits = async () =>
    (await db.select().from(N).where(eq(N.kind, "acces_direction_retire"))).map((n) => [n.userId, n.title]);
  await updateMember(admin, await memberId(max), { role: "staff", allEstablishments: true });
  expect(await dits()).toEqual([[A.userId, "Accès de direction retiré à max"]]);
  await db.delete(N);
  await removeMember(admin, await memberId(max));
  expect(await dits()).toEqual([]);
  const lea = await member(`lea-${Date.now()}@test.local`, "director");
  await removeMember(admin, await memberId(lea));
  expect(await dits()).toHaveLength(1);
  await db.delete(N);
  await inviteMember(A.ctx, { name: "Sam", email: "sam-d@test.local", role: "director", allEstablishments: true });
  const [sam] = await db.select().from(schema.users).where(eq(schema.users.email, "sam-d@test.local"));
  await removeMember(A.ctx, await memberId(sam!.id));
  expect(await dits()).toEqual([]);
});

it("chercher qui prévenir : trois lectures au plus, quel que soit le nombre de responsables", async () => {
  for (let i = 0; i < 5; i++) await member(`dir${i}@test.local`, "director");
  await db.update(M).set({ allEstablishments: false }).where(eq(M.userId, max));
  const q = vi.spyOn(Client.prototype, "query");
  const who = await membersWith(db, A.org.id, "team.view", quai);
  const reads = q.mock.calls.filter(([x]) => /^select/i.test((x as { text?: string }).text ?? String(x))).length;
  q.mockRestore();
  expect(reads).toBe(3);
  expect(who).toHaveLength(7);
  expect(who).not.toContain(max);
});

it("module masqué par le restaurant : ses alertes quittent la cloche, et reviennent avec lui (C16-334)", async () => {
  const packs = (modulePacks: string[]) =>
    db.update(schema.organizations).set({ modulePacks }).where(eq(schema.organizations.id, A.org.id));
  const waiting = { organizationId: A.org.id, userId: max, payload: { href: null } };
  await db
    .insert(N)
    .values({ organizationId: A.org.id, userId: max, kind: "reservation_annulee_client", title: "Table" });
  await packs(["rh", "achats", "finance"]);
  expect(await cloche(max)).toEqual([
    "Absence de Zoé",
    "Acompte de Zoé",
    "Table",
    "Trésorerie basse",
    "Votre acompte",
    "Votre planning",
  ]);
  // Gardée pour la fin de la nuit : elle ne part plus non plus.
  expect(await controleDesAlertes(db)({ ...waiting, category: "hygiene" })).toBe(false);
  expect(await controleDesAlertes(db)({ ...waiting, category: "planning" })).toBe(true);
  await packs(["haccp", "rh", "achats", "finance"]);
  expect(await cloche(max)).toHaveLength(8);
});

it("C07-275 : la demande de groupe se lit chez qui fait les devis sans gérer les réservations", async () => {
  await db.delete(N);
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["marketing"] })
    .where(eq(schema.organizations.id, A.org.id));
  const fiche = eq(M.id, await memberId(max));
  await db
    .update(M)
    .set({ role: "chef", permissionsAdded: ["quotes.manage"] })
    .where(fiche);
  // Le chef lit les réservations : avec les devis, il est bien destinataire des demandes de groupe.
  const ids = await membersWith(db, A.org.id, ["quotes.manage", "reservations.view"], quai);
  expect(ids).toContain(max);
  await db.insert(N).values({ organizationId: A.org.id, userId: max, kind: "groupe_en_ligne", title: "Groupe de 20" });
  expect(await cloche(max)).toEqual(["Groupe de 20"]);
  // Droit retiré : elle n'est plus montrée.
  await db.update(M).set({ permissionsAdded: [] }).where(fiche);
  expect(await cloche(max)).toEqual([]);
});

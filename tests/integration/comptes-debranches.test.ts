import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { disconnectConnector } from "@/lib/services/account/connect";
import { disconnectMeta } from "@/lib/services/marketing/social-connexion";
import { disconnectClub } from "@/lib/services/marketing/group-bookings";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 360°, chantier 16, C16-263 : un compte relié débranché par un collègue s'annonce au propriétaire. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>, admin: AccessContext, est: string;
const N = schema.notifications,
  IC = schema.integrationConnections;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Debranche", "owner", ["marketing", "finance"]);
  const co = await createCompany(A.ctx, { legalName: "Débranché SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Port" })).id;
  const userId = await createUser({
    email: "admin-d@test.local",
    displayName: "Admin",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "admin" });
  admin = { userId, organizationId: A.org.id, role: "admin", establishmentIds: null };
});
beforeEach(async () => {
  await db.delete(N);
  await db.delete(IC);
});
afterAll(async () => {
  await pool.end();
});

const link = (provider: string, establishmentId: string | null = est) =>
  db
    .insert(IC)
    .values({ organizationId: A.org.id, establishmentId, provider, status: "connected", secretEnc: "jeton-fictif" });
const told = async () =>
  (await db.select().from(N).where(eq(N.kind, "connexion_retiree"))).map((n) => ({
    userId: n.userId,
    title: n.title,
    href: n.href,
  }));

it.each([
  ["cashpad", "Caisse Cashpad débranchée d'ALTAIR", "cashpad"],
  ["pennylane", "Pennylane débranché d'ALTAIR", "pennylane"],
  ["meta", "Facebook et Instagram débranchés d'ALTAIR", "meta"],
  ["club_groupes", "Club des restaurants débranché d'ALTAIR", "club"],
] as const)("%s : le propriétaire est prévenu une fois, pas celui qui l'a fait", async (provider, title, anchor) => {
  const cut = () =>
    provider === "meta"
      ? disconnectMeta(admin, est)
      : provider === "club_groupes"
        ? disconnectClub(admin, est)
        : disconnectConnector(admin, provider, est);
  await link(provider);
  await cut();
  expect(await told()).toEqual([{ userId: A.userId, title, href: `/administration/connexions#cx-${anchor}` }]);
  // Rien à débrancher : rien à dire.
  await db.delete(N);
  await cut();
  expect(await told()).toEqual([]);
});

it("boîte d'envoi : annoncée elle aussi", async () => {
  await link("gmail", null);
  await disconnectConnector(admin, "gmail", null);
  expect(await told()).toEqual([
    { userId: A.userId, title: "Boîte d'envoi débranchée d'ALTAIR", href: "/administration/connexions#cx-gmail" },
  ]);
});

it("le seul propriétaire qui débranche lui-même ne reçoit rien", async () => {
  await link("cashpad");
  await disconnectConnector(A.ctx, "cashpad", est);
  expect(await told()).toEqual([]);
});

it("relié de nouveau : l'alerte s'éteint, pas avant", async () => {
  await link("cashpad");
  await disconnectConnector(admin, "cashpad", est);
  const unread = () => db.$count(N, and(eq(N.kind, "connexion_retiree"), isNull(N.readAt)));
  await settleSolvedAlerts();
  expect(await unread()).toBe(1);
  await db.update(IC).set({ secretEnc: "nouveau", status: "connected" }).where(eq(IC.provider, "cashpad"));
  await settleSolvedAlerts();
  expect(await unread()).toBe(0);
});

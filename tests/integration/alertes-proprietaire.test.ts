import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { seal } from "@/lib/auth/secret-box";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { setMemberPermissions } from "@/lib/services/account/members-droits";
import { updateMember } from "@/lib/services/account/members";
import { exportOrganizationData } from "@/lib/services/account/organization-export";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { makeTenant, resetTestDatabase } from "./helpers";

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
const N = schema.notifications;
const bell = async (t: Tenant, kind: string) =>
  db
    .select({ title: N.title })
    .from(N)
    .where(and(eq(N.organizationId, t.org.id), eq(N.userId, t.userId), eq(N.kind, kind)))
    .orderBy(N.createdAt);
const memberId = async (email: string) =>
  (
    await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.users.email, email))
  )[0]!.id;

let A: Tenant;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alertee");
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Alertee", appUrl: "https://altair.example" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Décisions graves : le propriétaire est toujours prévenu (C13-075, C13-076)", () => {
  it("export complet : cloche et e-mail, même quand l'e-mail de ce sujet est coupé", async () => {
    await setPreference(A.ctx, { category: "securite", channel: "email", enabled: false });
    await exportOrganizationData(A.ctx);
    expect(await bell(A, "archive_telechargee")).toHaveLength(1);
    const [owner] = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, A.userId));
    const mails = await db
      .select({ subject: schema.emailOutbox.subject })
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.toEmail, owner!.email)));
    expect(mails.map((m) => m.subject)).toEqual(["Archive complète du compte téléchargée (ALTAIR)"]);
  });

  it("accès de direction donné : à l'invitation, au changement de rôle, à l'accès ajouté ; pas pour un accès ordinaire", async () => {
    const titles = async () => (await bell(A, "acces_direction")).map((n) => n.title);
    const base = { allEstablishments: true } as const;
    await inviteMember(A.ctx, { ...base, name: "Sam Serveur", email: "sam.alerte@test.local", role: "staff" });
    await inviteMember(A.ctx, { ...base, name: "Max Manager", email: "max.alerte@test.local", role: "manager" });
    expect(await titles()).toEqual([]);

    await inviteMember(A.ctx, { ...base, name: "Ada Admin", email: "ada.alerte@test.local", role: "admin" });
    expect(await titles()).toEqual(["Accès de direction donné à Ada Admin"]);

    const sam = await memberId("sam.alerte@test.local");
    await updateMember(A.ctx, sam, { ...base, role: "director" });
    // Déjà de la direction : le passage à administrateur n'annonce rien de neuf.
    await updateMember(A.ctx, sam, { ...base, role: "admin" });
    expect((await titles()).slice(1)).toEqual(["Accès de direction donné à Sam Serveur"]);

    const max = await memberId("max.alerte@test.local");
    await setMemberPermissions(A.ctx, max, [...ROLE_PERMISSIONS.manager, "members.manage"]);
    await setMemberPermissions(A.ctx, max, [...ROLE_PERMISSIONS.manager]);
    expect((await titles()).slice(2)).toEqual(["Accès de direction donné à Max Manager"]);
  });
});

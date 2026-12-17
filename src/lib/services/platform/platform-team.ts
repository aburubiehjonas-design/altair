/**
 * Équipe Admin ALTAIR (v0.234, demande du porteur du 06/12/2026) : une personne par module — pôle HACCP, pôle RH & Planning,
 * pôle Achats (centrale d'achat, drapeau `platform_purchasing` de la v0.226). Le super-administrateur garde tout.
 *
 * - Un membre de pôle voit les clients qui ont son module, leur fiche, et s'y connecte pour les aider (assistance tracée) ;
 *   le pôle Achats gère aussi la Base Achats commune. Ni suspension, ni suppression, ni réglages du site, ni équipe.
 * - Inviter : une adresse inconnue reçoit un compte dans la société ALTAIR (rôle « Lecture seule ») et le lien d'invitation
 *   habituel par e-mail (members.ts) ; une adresse déjà connue garde son compte et reçoit seulement ses pôles.
 * - Chaque changement est inscrit au journal d'audit de la plateforme ; les sessions du membre sont fermées pour appliquer ses droits.
 */
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { inviteMember, type InviteResult } from "@/lib/services/account/members";
import {
  PLATFORM_POLES,
  PlatformActionError,
  assertPlatformAdmin,
  type PlatformPole,
} from "@/lib/services/platform/platform";

type Meta = { ip: string | null };

/** `clients` : organisations confiées (null = tous les clients de ses pôles). */
export type TeamMember = {
  userId: string;
  displayName: string;
  email: string;
  admin: boolean;
  poles: PlatformPole[];
  clients: string[] | null;
  lastLoginAt: Date | null;
};

const poleColumns = (poles: readonly PlatformPole[]) => ({
  platformHaccp: poles.includes("haccp"),
  platformRh: poles.includes("rh"),
  platformPurchasing: poles.includes("achats"),
  platformMarketing: poles.includes("marketing"),
});
type PoleFlags = {
  platformHaccp: boolean;
  platformRh: boolean;
  platformPurchasing: boolean;
  platformMarketing: boolean;
};
const POLE_FLAG: Record<PlatformPole, keyof PoleFlags> = {
  haccp: "platformHaccp",
  rh: "platformRh",
  achats: "platformPurchasing",
  marketing: "platformMarketing",
};
const polesOf = (r: PoleFlags): PlatformPole[] => PLATFORM_POLES.filter((p) => r[POLE_FLAG[p]]);

export const teamInviteSchema = z.object({
  name: z.string().trim().min(2, "Nom obligatoire").max(120),
  email: z.string().trim().toLowerCase().email("E-mail invalide").max(200),
  poles: z.array(z.enum(PLATFORM_POLES)).min(1, "Choisissez au moins un pôle"),
});

async function listTeamUnscoped(adminUserId: string, dbx: DB = defaultDb): Promise<TeamMember[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const u = schema.users;
  const rows = await dbx
    .select({
      userId: u.id,
      displayName: u.displayName,
      email: u.email,
      admin: u.platformAdmin,
      platformHaccp: u.platformHaccp,
      platformRh: u.platformRh,
      platformPurchasing: u.platformPurchasing,
      platformMarketing: u.platformMarketing,
      clients: u.platformClients,
      lastLoginAt: u.lastLoginAt,
    })
    .from(u)
    .where(
      and(
        sql`${u.disabledAt} IS NULL`,
        or(
          eq(u.platformAdmin, true),
          eq(u.platformHaccp, true),
          eq(u.platformRh, true),
          eq(u.platformPurchasing, true),
          eq(u.platformMarketing, true),
        ),
      ),
    )
    .orderBy(sql`${u.platformAdmin} DESC`, asc(u.displayName));
  return rows.map((r) => ({
    userId: r.userId,
    displayName: r.displayName,
    email: r.email,
    admin: r.admin,
    poles: r.admin ? [...PLATFORM_POLES] : polesOf(r),
    clients: r.admin ? null : (r.clients ?? null),
    lastLoginAt: r.lastLoginAt,
  }));
}

/** Société ALTAIR de l'administrateur (organisation de test dont il est propriétaire) : c'est là que les nouveaux membres reçoivent leur compte. */
async function altairOrganization(adminUserId: string, dbx: DB) {
  const [o] = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(
      and(
        eq(schema.memberships.userId, adminUserId),
        eq(schema.memberships.role, "owner"),
        eq(schema.organizations.isTest, true),
        sql`${schema.organizations.deletedAt} IS NULL`,
      ),
    )
    .orderBy(asc(schema.memberships.createdAt))
    .limit(1);
  if (!o) throw new PlatformActionError("Votre société ALTAIR est introuvable.");
  return o.id;
}

async function setPoles(tx: DB, adminUserId: string, userId: string, poles: readonly PlatformPole[], meta: Meta) {
  const [before] = await tx
    .select({
      admin: schema.users.platformAdmin,
      platformHaccp: schema.users.platformHaccp,
      platformRh: schema.users.platformRh,
      platformPurchasing: schema.users.platformPurchasing,
      platformMarketing: schema.users.platformMarketing,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .for("update");
  if (!before) throw new PlatformActionError("Compte introuvable.");
  if (before.admin) throw new PlatformActionError("Le super-administrateur a déjà tous les pôles.");
  await tx.update(schema.users).set(poleColumns(poles)).where(eq(schema.users.id, userId));
  // Sessions ouvertes : fermées, pour que le menu et les droits suivent tout de suite.
  await tx
    .delete(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), sql`${schema.sessions.impersonatorUserId} IS NULL`));
  await writeAudit(tx, {
    organizationId: null,
    userId: adminUserId,
    action: "platform.team_poles",
    entityType: "user",
    entityId: userId,
    before: { poles: polesOf(before) },
    after: { poles: [...poles] },
    ip: meta.ip,
  });
}

/** Ajoute une personne à l'équipe avec ses pôles (compte créé et invité par e-mail si l'adresse est inconnue). */
async function inviteTeamMemberUnscoped(
  adminUserId: string,
  input: z.input<typeof teamInviteSchema>,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ created: boolean; invite: InviteResult | null }> {
  await assertPlatformAdmin(adminUserId, dbx);
  const d = teamInviteSchema.parse(input);
  let [u] = await dbx
    .select({ id: schema.users.id, disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${d.email}`)
    .limit(1);
  let invite: InviteResult | null = null;
  if (u?.disabledAt) throw new PlatformActionError("Ce compte est désactivé.");
  if (!u) {
    const orgId = await altairOrganization(adminUserId, dbx);
    const ctx = await loadAccessContext(adminUserId, orgId, dbx);
    if (!ctx) throw new PlatformActionError("Votre société ALTAIR est introuvable.");
    invite = await inviteMember(
      ctx,
      { name: d.name, email: d.email, role: "viewer", allEstablishments: true, establishmentIds: [] },
      dbx,
    );
    [u] = await dbx
      .select({ id: schema.users.id, disabledAt: schema.users.disabledAt })
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${d.email}`)
      .limit(1);
  }
  await dbx.transaction(async (tx) => setPoles(tx as unknown as DB, adminUserId, u!.id, d.poles, meta));
  return { created: !!invite, invite };
}

/** Change les pôles d'un membre ; aucun pôle = retiré de l'équipe (son compte reste). */
async function setTeamPolesUnscoped(
  adminUserId: string,
  userId: string,
  poles: readonly string[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(userId).success) throw new PlatformActionError("Compte introuvable.");
  const clean = PLATFORM_POLES.filter((p) => poles.includes(p));
  await dbx.transaction(async (tx) => setPoles(tx as unknown as DB, adminUserId, userId, clean, meta));
  return clean;
}

/**
 * Clients confiés à un membre de l'équipe (v0.307) : `null` = tous les clients de ses pôles ; sinon la liste choisie (au
 * moins un). Seules des organisations existantes et non supprimées sont gardées. Sessions du membre fermées, journalisé.
 */
async function setTeamClientsUnscoped(
  adminUserId: string,
  userId: string,
  clients: readonly string[] | null,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!z.string().uuid().safeParse(userId).success) throw new PlatformActionError("Compte introuvable.");
  const ids = clients === null ? null : [...new Set(clients.filter((c) => z.string().uuid().safeParse(c).success))];
  const kept =
    ids === null
      ? null
      : ids.length
        ? (
            await dbx
              .select({ id: schema.organizations.id })
              .from(schema.organizations)
              .where(and(inArray(schema.organizations.id, ids), isNull(schema.organizations.deletedAt)))
          ).map((r) => r.id)
        : [];
  if (kept && !kept.length) throw new PlatformActionError("Choisissez au moins un restaurant, ou « Tous ».");
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({ admin: schema.users.platformAdmin, clients: schema.users.platformClients })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .for("update");
    if (!before) throw new PlatformActionError("Compte introuvable.");
    if (before.admin) throw new PlatformActionError("Le super-administrateur voit déjà tous les restaurants.");
    await tx.update(schema.users).set({ platformClients: kept }).where(eq(schema.users.id, userId));
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, userId), sql`${schema.sessions.impersonatorUserId} IS NULL`));
    // Assistances en cours chez un client qui ne lui est plus confié : fermées aussi.
    await tx.delete(schema.sessions).where(eq(schema.sessions.impersonatorUserId, userId));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.team_clients",
      entityType: "user",
      entityId: userId,
      before: { clients: before.clients ?? "tous" },
      after: { clients: kept ?? "tous" },
      ip: meta.ip,
    });
  });
  return kept;
}

/** Sans isolation (ADR-180) : clients confiés à un membre de l'équipe. */
export const setTeamClients = (...a: Parameters<typeof setTeamClientsUnscoped>) =>
  withoutTenant(() => setTeamClientsUnscoped(...a));
/** Sans isolation (ADR-180) : l'équipe de la plateforme traverse les organisations. */
export const listTeam = (...a: Parameters<typeof listTeamUnscoped>) => withoutTenant(() => listTeamUnscoped(...a));
/** Sans isolation (ADR-180) : invitation dans la société ALTAIR et pôles de la plateforme. */
export const inviteTeamMember = (...a: Parameters<typeof inviteTeamMemberUnscoped>) =>
  withoutTenant(() => inviteTeamMemberUnscoped(...a));
/** Sans isolation (ADR-180). */
export const setTeamPoles = (...a: Parameters<typeof setTeamPolesUnscoped>) =>
  withoutTenant(() => setTeamPolesUnscoped(...a));

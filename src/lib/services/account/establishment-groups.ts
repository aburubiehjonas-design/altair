/**
 * Groupes d'établissements (v0.343, demande du porteur du 11/12/2026 : « la possibilité à l'admin de lier des établissements
 * sous un même groupe d'établissements, et surtout de donner des accès au gérant de ce groupe »).
 *
 * - Le super-administrateur ALTAIR crée un groupe, y coche des établissements (même de comptes clients différents) et lui
 *   donne un ou plusieurs gérants (nom + e-mail).
 * - Un gérant reçoit un seul compte : dans chaque compte client touché, un accès « Administrateur » limité aux établissements de
 *   ses groupes (memberships.via_group). Il passe de l'un à l'autre par le sélecteur sous le logo et le bouton « Restaurant ».
 * - Un accès donné par le restaurant lui-même (via_group faux) n'est jamais modifié ni retiré par un groupe.
 * - Chaque changement recalcule les accès des gérants concernés (`syncManager`), ferme leurs sessions dans les comptes
 *   modifiés et s'inscrit au journal de la plateforme et à celui de chaque client touché.
 */
import { ordreNom } from "@/lib/db/contient";
import { rangerParNom } from "@/lib/format/ordre";
import { ADRESSE_RESERVEE, estAdresseReservee } from "@/lib/format/adresse-mail";
import { uneLigne } from "@/lib/platform/texte";
import { randomBytes } from "node:crypto";
import { closeInvites } from "@/lib/services/account/close-invites";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { userColumns } from "@/lib/db/user-columns";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { withoutTenant } from "@/lib/db/tenant";
import { groupAccessMail, memberInvitationMail } from "@/lib/mail/messages";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { hashToken, insertUser } from "@/lib/services/core/auth";
import { INVITE_DAYS } from "@/lib/services/team/employee-commun";
import { enqueueMail, teamMailConfig } from "@/lib/services/core/mail";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";

/** `demande` : qui a demandé l'accès (AA-02, v0.602), obligatoire dès qu'un gérant reçoit ou élargit un accès dans un compte client. */
type Meta = {
  ip: string | null;
  demande?: string | null;
  onMailQueued?: (organizationId: string) => void;
  /** Geste qui ne fait que retirer : aucun accès n'est donné ni élargi, donc aucun « Demandé par » à fournir (C14-105). */
  removeOnly?: boolean;
  /** Établissements que ce geste ouvre. Un accès retiré ailleurs par le restaurant ne revient pas (C14-273). */
  opening?: readonly string[];
};

/** Saisie « Demandé par » nettoyée (5 à 200 caractères), ou null. */
export function cleanDemande(v: string | null | undefined): string | null {
  const t = uneLigne(v ?? "").slice(0, 200);
  return t.length >= 5 ? t : null;
}
const DEMANDE_REQUIRED =
  "Indiquez qui a demandé cet accès (« Demandé par ») : un gérant reçoit un accès Administrateur dans un compte client.";

/** Rôle donné au gérant dans chaque compte client du groupe. */
export const GROUP_MANAGER_ROLE: Role = "admin";

export type GroupEstablishment = { id: string; name: string; organizationId: string; organizationName: string };
export type GroupManager = {
  userId: string;
  displayName: string;
  email: string;
  lastLoginAt: Date | null;
  ownAccess: string[];
  /** Clients du groupe où il n'a plus aucun accès : le restaurant le lui a retiré (C14-273). */
  noAccess: string[];
};
export type EstablishmentGroup = {
  id: string;
  name: string;
  createdAt: Date;
  establishments: GroupEstablishment[];
  managers: GroupManager[];
};
/** Établissements que l'administrateur peut ranger dans un groupe, par compte client. */
export type GroupableClient = { id: string; name: string; establishments: { id: string; name: string }[] };

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const nameSchema = z
  .string()
  .transform(uneLigne)
  .pipe(z.string().min(2, "Nom du groupe obligatoire (2 caractères au moins)").max(120));
export const groupManagerSchema = z.object({
  name: z.string().transform(uneLigne).pipe(z.string().min(2, "Nom obligatoire").max(120)),
  email: z
    .string()
    .transform((v) => uneLigne(v).toLowerCase())
    .pipe(
      z
        .string()
        .email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).")
        .max(200)
        .refine((v) => !estAdresseReservee(v), ADRESSE_RESERVEE),
    ),
});

function parse<T>(s: z.ZodType<T>, v: unknown): T {
  const r = s.safeParse(v);
  if (!r.success) throw new PlatformActionError(r.error.issues[0]?.message ?? "Saisie invalide.");
  return r.data;
}

async function loadGroup(dbx: DB, groupId: string) {
  if (!isUuid(groupId)) throw new PlatformActionError("Groupe introuvable.", { code: "introuvable" });
  const [g] = await dbx.select().from(schema.establishmentGroups).where(eq(schema.establishmentGroups.id, groupId));
  if (!g) throw new PlatformActionError("Groupe introuvable.", { code: "introuvable" });
  return g;
}

/**
 * Recalcule les accès d'un gérant : pour chaque compte client, les établissements de tous ses groupes. Accès créé (Administrateur,
 * limité) s'il manque, établissements remplacés s'il vient d'un groupe, retiré s'il n'en reste aucun. Les accès propres au
 * restaurant ne bougent pas. Renvoie les comptes clients dont l'accès a changé.
 */
export async function syncManager(tx: DB, adminUserId: string, userId: string, meta: Meta): Promise<string[]> {
  const demande = cleanDemande(meta.demande);
  /** Comptes clients où l'accès a été donné ou élargi, et ses établissements (e-mail au propriétaire). */
  const granted = new Map<string, string[]>();
  const wanted = await tx
    .select({ est: schema.establishments.id, org: schema.establishments.organizationId })
    .from(schema.establishmentGroupManagers)
    .innerJoin(
      schema.establishmentGroupEstablishments,
      eq(schema.establishmentGroupEstablishments.groupId, schema.establishmentGroupManagers.groupId),
    )
    .innerJoin(
      schema.establishments,
      eq(schema.establishments.id, schema.establishmentGroupEstablishments.establishmentId),
    )
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .where(and(eq(schema.establishmentGroupManagers.userId, userId), isNull(schema.organizations.deletedAt)));
  const byOrg = new Map<string, Set<string>>();
  for (const w of wanted) {
    if (!byOrg.has(w.org)) byOrg.set(w.org, new Set());
    byOrg.get(w.org)!.add(w.est);
  }
  const current = await tx
    .select({
      id: schema.memberships.id,
      org: schema.memberships.organizationId,
      viaGroup: schema.memberships.viaGroup,
      role: schema.memberships.role,
    })
    .from(schema.memberships)
    .where(eq(schema.memberships.userId, userId))
    .for("update")
    // Propriétaire : un groupe ne lui retire jamais son restaurant, même si son accès venait d'un groupe (C14-269).
    .then((rows) => rows.map((m) => ({ ...m, viaGroup: m.viaGroup && m.role !== "owner" })));
  if (meta.removeOnly)
    // L'accès propre d'un gérant a pu être retiré par le restaurant : le recréer ici irait contre lui, et l'exiger bloquait
    // le retrait du gérant ou la suppression du groupe avec « Indiquez qui a demandé cet accès ».
    for (const [org, set] of byOrg) {
      const m = current.find((x) => x.org === org);
      if (m && !m.viaGroup) continue;
      const has = m
        ? await tx
            .select({ id: schema.membershipEstablishments.establishmentId })
            .from(schema.membershipEstablishments)
            .where(eq(schema.membershipEstablishments.membershipId, m.id))
        : [];
      const left = has.map((h) => h.id).filter((id) => set.has(id));
      if (left.length) byOrg.set(org, new Set(left));
      else byOrg.delete(org);
    }
  const changed: string[] = [];
  const closeSessions = (org: string) =>
    tx.delete(schema.sessions).where(and(eq(schema.sessions.userId, userId), eq(schema.sessions.organizationId, org)));
  for (const m of current) {
    if (!m.viaGroup || byOrg.has(m.org)) continue;
    await tx.delete(schema.memberships).where(eq(schema.memberships.id, m.id));
    await closeSessions(m.org);
    await writeAudit(tx, {
      organizationId: m.org,
      userId: adminUserId,
      action: "platform.group_access_remove",
      entityType: "membership",
      entityId: m.id,
      before: { userId },
      ip: meta.ip,
    });
    changed.push(m.org);
  }
  for (const [org, set] of byOrg) {
    const ests = [...set].sort();
    const m = current.find((x) => x.org === org);
    if (m && !m.viaGroup) continue;
    if (!m) {
      // Restaurant vendu puis gérant retiré par le nouveau patron : ajouter un autre établissement au groupe lui rendait tout.
      if (meta.opening && !ests.some((e) => meta.opening!.includes(e))) continue;
      if (!demande) throw new PlatformActionError(DEMANDE_REQUIRED);
      const [nm] = await tx
        .insert(schema.memberships)
        .values({ userId, organizationId: org, role: GROUP_MANAGER_ROLE, allEstablishments: false, viaGroup: true })
        .returning({ id: schema.memberships.id });
      await tx
        .insert(schema.membershipEstablishments)
        .values(ests.map((establishmentId) => ({ membershipId: nm!.id, establishmentId })));
      await writeAudit(tx, {
        organizationId: org,
        userId: adminUserId,
        action: "platform.group_access_add",
        entityType: "membership",
        entityId: nm!.id,
        after: { userId, role: GROUP_MANAGER_ROLE, establishments: ests, demande },
        ip: meta.ip,
      });
      changed.push(org);
      granted.set(org, ests);
      continue;
    }
    // Gérants ajoutés en Directeur avant la v0.534 : passés Administrateur (choix de Jonas du 17/12).
    if (m.role !== GROUP_MANAGER_ROLE && !meta.removeOnly) {
      if (!demande) throw new PlatformActionError(DEMANDE_REQUIRED);
      await tx.update(schema.memberships).set({ role: GROUP_MANAGER_ROLE }).where(eq(schema.memberships.id, m.id));
      await closeSessions(org);
      await writeAudit(tx, {
        organizationId: org,
        userId: adminUserId,
        action: "platform.group_access_update",
        entityType: "membership",
        entityId: m.id,
        before: { role: m.role },
        after: { role: GROUP_MANAGER_ROLE, demande },
        ip: meta.ip,
      });
      changed.push(org);
      granted.set(org, ests);
    }
    const prev = (
      await tx
        .select({ id: schema.membershipEstablishments.establishmentId })
        .from(schema.membershipEstablishments)
        .where(eq(schema.membershipEstablishments.membershipId, m.id))
    )
      .map((r) => r.id)
      .sort();
    if (prev.join() === ests.join()) continue;
    const widened = ests.some((e) => !prev.includes(e));
    if (widened && !demande) throw new PlatformActionError(DEMANDE_REQUIRED);
    await tx.delete(schema.membershipEstablishments).where(eq(schema.membershipEstablishments.membershipId, m.id));
    await tx
      .insert(schema.membershipEstablishments)
      .values(ests.map((establishmentId) => ({ membershipId: m.id, establishmentId })));
    await tx.update(schema.memberships).set({ allEstablishments: false }).where(eq(schema.memberships.id, m.id));
    await closeSessions(org);
    await writeAudit(tx, {
      organizationId: org,
      userId: adminUserId,
      action: "platform.group_access_update",
      entityType: "membership",
      entityId: m.id,
      before: { establishments: prev },
      after: widened ? { establishments: ests, demande } : { establishments: ests },
      ip: meta.ip,
    });
    changed.push(org);
    if (widened) granted.set(org, ests);
  }
  if (granted.size) await notifyOwners(tx, userId, granted, demande!, meta.onMailQueued);
  return changed;
}

/**
 * Prévient le propriétaire de chaque compte client où un gérant de groupe vient de recevoir ou d'élargir un accès
 * (AA-02, v0.602) : qui, quels établissements, à la demande de qui. Par la boîte d'envoi du compte (ou celle d'ALTAIR en secours).
 */
async function notifyOwners(
  tx: DB,
  userId: string,
  granted: Map<string, string[]>,
  demande: string,
  onMailQueued?: (organizationId: string) => void,
) {
  const [manager] = await tx
    .select({ name: schema.users.displayName, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!manager) return;
  for (const [org, ests] of granted) {
    const cfg = await teamMailConfig(org, tx);
    if (!cfg) continue;
    const [o] = await tx
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, org));
    const names = (
      await tx
        .select({ name: schema.establishments.name })
        .from(schema.establishments)
        .where(inArray(schema.establishments.id, ests))
        .orderBy(asc(schema.establishments.name))
        .then((l) => rangerParNom(l, (x) => x.name))
    ).map((r) => r.name);
    const owners = await tx
      .select({ name: schema.users.displayName, email: schema.users.email })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(
          eq(schema.memberships.organizationId, org),
          eq(schema.memberships.role, "owner"),
          eq(schema.memberships.viaGroup, false),
          isNull(schema.users.disabledAt),
        ),
      );
    let queued = false;
    for (const ow of owners)
      if (
        await enqueueMail(
          tx,
          org,
          {
            kind: "acces_groupe",
            to: ow.email,
            ...groupAccessMail({
              name: ow.name,
              organization: o?.name ?? "votre compte",
              manager: manager.name,
              managerEmail: manager.email,
              establishments: names,
              demande,
              sender: cfg.senderName,
            }),
          },
          cfg,
        )
      )
        queued = true;
    if (queued) onMailQueued?.(org);
  }
}

async function managersOf(tx: DB, groupId: string) {
  return (
    await tx
      .select({ id: schema.establishmentGroupManagers.userId })
      .from(schema.establishmentGroupManagers)
      .where(eq(schema.establishmentGroupManagers.groupId, groupId))
  ).map((r) => r.id);
}

/* ───────────── Lecture ───────────── */

async function listGroupsUnscoped(adminUserId: string, dbx: DB = defaultDb): Promise<EstablishmentGroup[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const groups = await dbx
    .select()
    .from(schema.establishmentGroups)
    .orderBy(asc(schema.establishmentGroups.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  if (!groups.length) return [];
  const ids = groups.map((g) => g.id);
  const ests = await dbx
    .select({
      groupId: schema.establishmentGroupEstablishments.groupId,
      id: schema.establishments.id,
      name: schema.establishments.name,
      organizationId: schema.organizations.id,
      organizationName: schema.organizations.name,
    })
    .from(schema.establishmentGroupEstablishments)
    .innerJoin(
      schema.establishments,
      eq(schema.establishments.id, schema.establishmentGroupEstablishments.establishmentId),
    )
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .where(and(inArray(schema.establishmentGroupEstablishments.groupId, ids), isNull(schema.organizations.deletedAt)))
    .orderBy(ordreNom(schema.organizations.name), ordreNom(schema.establishments.name));
  const mgrs = await dbx
    .select({
      groupId: schema.establishmentGroupManagers.groupId,
      userId: schema.users.id,
      displayName: schema.users.displayName,
      email: schema.users.email,
      lastLoginAt: schema.users.lastLoginAt,
    })
    .from(schema.establishmentGroupManagers)
    .innerJoin(schema.users, eq(schema.users.id, schema.establishmentGroupManagers.userId))
    .where(inArray(schema.establishmentGroupManagers.groupId, ids))
    .orderBy(asc(schema.users.displayName))
    .then((l) => rangerParNom(l, (x) => x.displayName));
  // Accès propres au restaurant (non gérés par un groupe) : signalés, car le groupe ne les modifie pas.
  const access = mgrs.length
    ? await dbx
        .select({
          userId: schema.memberships.userId,
          org: schema.memberships.organizationId,
          viaGroup: schema.memberships.viaGroup,
        })
        .from(schema.memberships)
        .where(inArray(schema.memberships.userId, [...new Set(mgrs.map((m) => m.userId))]))
    : [];
  return groups.map((g) => {
    const establishments = ests.filter((e) => e.groupId === g.id).map(({ groupId: _g, ...e }) => e);
    const orgs = new Set(establishments.map((e) => e.organizationId));
    return {
      id: g.id,
      name: g.name,
      createdAt: g.createdAt,
      establishments,
      managers: mgrs
        .filter((m) => m.groupId === g.id)
        .map(({ groupId: _g, ...m }) => ({
          ...m,
          ownAccess: access.filter((o) => !o.viaGroup && o.userId === m.userId && orgs.has(o.org)).map((o) => o.org),
          noAccess: [...orgs].filter((org) => !access.some((o) => o.userId === m.userId && o.org === org)),
        })),
    };
  });
}

/** Comptes clients (ni démonstration, ni supprimés) et leurs établissements, pour composer un groupe. */
async function listGroupableUnscoped(adminUserId: string, dbx: DB = defaultDb): Promise<GroupableClient[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const rows = await dbx
    .select({
      orgId: schema.organizations.id,
      orgName: schema.organizations.name,
      id: schema.establishments.id,
      name: schema.establishments.name,
    })
    .from(schema.establishments)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .where(
      and(
        isNull(schema.organizations.deletedAt),
        eq(schema.organizations.isDemo, false),
        ne(schema.organizations.name, PURGED_SIGNUP_NAME),
      ),
    )
    .orderBy(ordreNom(schema.organizations.name), ordreNom(schema.establishments.name));
  const byOrg = new Map<string, GroupableClient>();
  for (const r of rows) {
    const c = byOrg.get(r.orgId) ?? { id: r.orgId, name: r.orgName, establishments: [] };
    c.establishments.push({ id: r.id, name: r.name });
    byOrg.set(r.orgId, c);
  }
  return [...byOrg.values()];
}

/** Noms des groupes dont une personne est gérante (sélecteur sous le logo). */
async function managedGroupNamesUnscoped(userId: string, dbx: DB = defaultDb): Promise<string[]> {
  const rows = await dbx
    .select({ name: schema.establishmentGroups.name })
    .from(schema.establishmentGroupManagers)
    .innerJoin(schema.establishmentGroups, eq(schema.establishmentGroups.id, schema.establishmentGroupManagers.groupId))
    .where(eq(schema.establishmentGroupManagers.userId, userId))
    .orderBy(asc(schema.establishmentGroups.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  return rows.map((r) => r.name);
}

/* ───────────── Écriture (super-administrateur) ───────────── */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/**
 * Une seule écriture de groupe à la fois. Les accès d'un gérant se calculent sur tous ses groupes : deux gestes simultanés
 * (deux onglets, double appui) se perdaient l'un l'autre et pouvaient laisser un accès en trop ou en moins.
 */
const inGroups = <T>(dbx: DB, run: (tx: Tx) => Promise<T>): Promise<T> =>
  dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('establishment-groups'))`);
    return run(tx);
  });

async function createGroupUnscoped(adminUserId: string, name: string, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const n = parse(nameSchema, name);
  return inGroups(dbx, async (tx) => {
    const [dup] = await tx
      .select({ id: schema.establishmentGroups.id })
      .from(schema.establishmentGroups)
      .where(sql`lower(${schema.establishmentGroups.name}) = lower(${n})`)
      .limit(1);
    if (dup) throw new PlatformActionError("Un groupe porte déjà ce nom.");
    const [g] = await tx.insert(schema.establishmentGroups).values({ name: n, createdBy: adminUserId }).returning();
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.group_create",
      entityType: "establishment_group",
      entityId: g!.id,
      after: { name: n },
      ip: meta.ip,
    });
    return g!;
  });
}

async function renameGroupUnscoped(
  adminUserId: string,
  groupId: string,
  name: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  const n = parse(nameSchema, name);
  await inGroups(dbx, async (tx) => {
    const g = await loadGroup(tx, groupId);
    const [dup] = await tx
      .select({ id: schema.establishmentGroups.id })
      .from(schema.establishmentGroups)
      .where(
        and(
          sql`lower(${schema.establishmentGroups.name}) = lower(${n})`,
          sql`${schema.establishmentGroups.id} <> ${g.id}`,
        ),
      )
      .limit(1);
    if (dup) throw new PlatformActionError("Un groupe porte déjà ce nom.");
    if (g.name === n) return;
    await tx.update(schema.establishmentGroups).set({ name: n }).where(eq(schema.establishmentGroups.id, g.id));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.group_rename",
      entityType: "establishment_group",
      entityId: g.id,
      before: { name: g.name },
      after: { name: n },
      ip: meta.ip,
    });
  });
}

/**
 * Établissements du groupe ; les accès des gérants suivent aussitôt. `seen` : ceux du groupe à l'ouverture de la page. Seuls les
 * changements faits sur cette page s'appliquent : un établissement ajouté entre-temps depuis la fiche d'un client était retiré
 * sans un mot, et le gérant perdait son accès (C14-072). Sans `seen`, la sélection remplace tout.
 */
async function setGroupEstablishmentsUnscoped(
  adminUserId: string,
  groupId: string,
  establishmentIds: readonly string[],
  meta: Meta & { seen?: readonly string[] } = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  return inGroups(dbx, async (tx) => {
    const g = await loadGroup(tx, groupId);
    const before = await establishmentsOf(tx, g.id);
    const { seen } = meta;
    const wanted = seen
      ? [
          // Coché et déjà là à l'ouverture, mais retiré entre-temps ailleurs : reste retiré.
          ...establishmentIds.filter((id) => !seen.includes(id) || before.includes(id)),
          ...before.filter((id) => !seen.includes(id)),
        ]
      : establishmentIds;
    const kept = await assertGroupable(tx, wanted);
    return replaceEstablishments(tx, adminUserId, g.id, before, kept, meta);
  });
}

const establishmentsOf = async (tx: Tx, groupId: string) =>
  (
    await tx
      .select({ id: schema.establishmentGroupEstablishments.establishmentId })
      .from(schema.establishmentGroupEstablishments)
      .where(eq(schema.establishmentGroupEstablishments.groupId, groupId))
  ).map((r) => r.id);

/** Établissements choisis, tous ouverts et réels ; sinon refus. */
async function assertGroupable(tx: Tx, establishmentIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(establishmentIds)];
  const valid = ids.filter(isUuid);
  const kept = valid.length
    ? (
        await tx
          .select({ id: schema.establishments.id })
          .from(schema.establishments)
          .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
          .where(
            and(
              inArray(schema.establishments.id, valid),
              isNull(schema.organizations.deletedAt),
              eq(schema.organizations.isDemo, false),
            ),
          )
      ).map((r) => r.id)
    : [];
  if (kept.length !== ids.length) throw new PlatformActionError("Établissement introuvable.", { code: "introuvable" });
  return kept;
}

async function replaceEstablishments(
  tx: Tx,
  adminUserId: string,
  groupId: string,
  before: string[],
  kept: string[],
  meta: Meta,
): Promise<string[]> {
  // Sélection inchangée : aucune ligne de journal, mais les accès des gérants sont quand même remis d'accord.
  const same = before.length === kept.length && kept.every((id) => before.includes(id));
  if (!same) {
    await tx
      .delete(schema.establishmentGroupEstablishments)
      .where(eq(schema.establishmentGroupEstablishments.groupId, groupId));
    if (kept.length)
      await tx
        .insert(schema.establishmentGroupEstablishments)
        .values(kept.map((establishmentId) => ({ groupId, establishmentId })));
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.group_establishments",
      entityType: "establishment_group",
      entityId: groupId,
      before: { establishments: before },
      after: { establishments: kept },
      ip: meta.ip,
    });
  }
  // Même sélection enregistrée de nouveau : geste voulu pour remettre les accès du groupe d'accord.
  const opening = same ? kept : kept.filter((id) => !before.includes(id));
  const removeOnly = !same && kept.every((id) => before.includes(id));
  for (const u of await managersOf(tx, groupId))
    await syncManager(tx, adminUserId, u, { ...meta, removeOnly, opening });
  return kept;
}

export type GroupInvite = {
  created: boolean;
  token: string | null;
  emailed: boolean;
  organizationId: string;
  /** Établissements du groupe que son accès propre chez un client ne lui ouvre pas (le groupe n'y touche jamais). */
  notOpened: string[];
};

/** Accès propre limité à d'autres établissements : l'écran annonçait à tort « voit tous les établissements » (C14-107). */
async function notOpenedFor(tx: Tx, groupId: string, userId: string): Promise<string[]> {
  const E = schema.establishments,
    M = schema.memberships,
    GE = schema.establishmentGroupEstablishments;
  const rows = await tx
    .select({ name: E.name })
    .from(GE)
    .innerJoin(E, eq(E.id, GE.establishmentId))
    .innerJoin(M, and(eq(M.organizationId, E.organizationId), eq(M.userId, userId)))
    .where(
      and(
        eq(GE.groupId, groupId),
        eq(M.viaGroup, false),
        eq(M.allEstablishments, false),
        sql`not exists (select 1 from ${schema.membershipEstablishments} me where me.membership_id = ${M.id} and me.establishment_id = ${E.id})`,
      ),
    )
    .orderBy(asc(E.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  return rows.map((r) => r.name);
}

/**
 * Ajoute un gérant au groupe. Adresse inconnue : compte créé et lien pour choisir son mot de passe (envoyé par e-mail si une
 * boîte d'envoi est prête, et toujours rendu pour être affiché à l'administrateur). Compte existant : il garde son mot de passe et reçoit
 * les nouveaux accès ; s'il ne s'est jamais connecté, un nouveau lien lui est donné.
 */
async function addGroupManagerUnscoped(
  adminUserId: string,
  groupId: string,
  input: z.input<typeof groupManagerSchema>,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<GroupInvite> {
  await assertPlatformAdmin(adminUserId, dbx);
  const d = parse(groupManagerSchema, input);
  return inGroups(dbx, async (tx) => {
    const t = tx;
    const g = await loadGroup(tx, groupId);
    const [first] = await tx
      .select({ org: schema.establishments.organizationId, suspendedAt: schema.organizations.suspendedAt })
      .from(schema.establishmentGroupEstablishments)
      .innerJoin(
        schema.establishments,
        eq(schema.establishments.id, schema.establishmentGroupEstablishments.establishmentId),
      )
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
      .where(and(eq(schema.establishmentGroupEstablishments.groupId, g.id), isNull(schema.organizations.deletedAt)))
      // Invitation rattachée à un client ouvert : les e-mails d'un client suspendu ne partent pas (C14-057).
      .orderBy(sql`${schema.organizations.suspendedAt} IS NOT NULL`, ordreNom(schema.establishments.name))
      .limit(1);
    if (!first) throw new PlatformActionError("Ajoutez d'abord au moins un établissement au groupe.");
    let [u] = await tx
      .select(userColumns)
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${d.email}`)
      .limit(1)
      .for("no key update");
    if (u?.disabledAt) throw new PlatformActionError("Ce compte est désactivé.");
    if (u?.platformAdmin) throw new PlatformActionError("Le super-administrateur voit déjà tous les restaurants.");
    const created = !u;
    if (!u) u = await insertUser(tx, { email: d.email, displayName: d.name, createdByOrganizationId: first.org });
    const user = u!;
    const [already] = await tx
      .select({ id: schema.establishmentGroupManagers.userId })
      .from(schema.establishmentGroupManagers)
      .where(
        and(eq(schema.establishmentGroupManagers.groupId, g.id), eq(schema.establishmentGroupManagers.userId, user.id)),
      );
    if (already) throw new PlatformActionError("Cette personne gère déjà ce groupe.");
    await tx.insert(schema.establishmentGroupManagers).values({ groupId: g.id, userId: user.id });
    await syncManager(t, adminUserId, user.id, { ...meta, opening: await establishmentsOf(tx, g.id) });
    let token: string | null = null,
      emailed = false;
    if (!user.lastLoginAt) {
      // Lien d'invitation (mot de passe choisi par la personne), rattaché au premier compte client du groupe.
      await tx
        .update(schema.accountInvites)
        .set({ usedAt: new Date() })
        .where(and(eq(schema.accountInvites.userId, user.id), isNull(schema.accountInvites.usedAt)));
      token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
      await tx.insert(schema.accountInvites).values({
        organizationId: first.org,
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
        createdBy: adminUserId,
      });
      const cfg = await teamMailConfig(first.org, t);
      if (cfg && !first.suspendedAt)
        emailed = await enqueueMail(
          tx,
          first.org,
          {
            kind: "invitation",
            to: user.email,
            ...memberInvitationMail({
              name: user.displayName,
              organization: g.name,
              role: `${ROLE_LABEL[GROUP_MANAGER_ROLE]} du groupe`,
              link: `${cfg.appUrl}/bienvenue#jeton=${token}`,
              expiresAt,
              sender: cfg.senderName,
            }),
          },
          cfg,
        );
    }
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.group_manager_add",
      entityType: "establishment_group",
      entityId: g.id,
      after: { userId: user.id, created, invite: !!token, emailed },
      ip: meta.ip,
    });
    return { created, token, emailed, organizationId: first.org, notOpened: await notOpenedFor(tx, g.id, user.id) };
  });
}

/**
 * Gérant invité par erreur puis retiré : sans aucun accès restant, son lien d'invitation ne doit plus ouvrir de compte (C14-058).
 */
async function closeInviteWithoutAccess(tx: Tx, userId: string) {
  const [left] = await tx
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(eq(schema.memberships.userId, userId))
    .limit(1);
  if (left) return;
  await closeInvites(tx, userId);
}

/** Retire un gérant du groupe : ses accès venus de ce groupe disparaissent (ceux d'autres groupes et du restaurant restent). */
async function removeGroupManagerUnscoped(
  adminUserId: string,
  groupId: string,
  userId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(userId)) throw new PlatformActionError("Gérant introuvable.", { code: "introuvable" });
  await inGroups(dbx, async (tx) => {
    const g = await loadGroup(tx, groupId);
    const del = await tx
      .delete(schema.establishmentGroupManagers)
      .where(
        and(eq(schema.establishmentGroupManagers.groupId, g.id), eq(schema.establishmentGroupManagers.userId, userId)),
      )
      .returning();
    if (!del.length) throw new PlatformActionError("Gérant introuvable.", { code: "introuvable" });
    await syncManager(tx, adminUserId, userId, { ...meta, removeOnly: true });
    await closeInviteWithoutAccess(tx, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.group_manager_remove",
      entityType: "establishment_group",
      entityId: g.id,
      before: { userId },
      ip: meta.ip,
    });
  });
}

/** Supprime le groupe : les accès de ses gérants qui en venaient sont retirés. Les établissements et comptes restent. */
async function deleteGroupUnscoped(
  adminUserId: string,
  groupId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  await inGroups(dbx, async (tx) => {
    const t = tx;
    const g = await loadGroup(tx, groupId);
    const users = await managersOf(t, g.id);
    await tx.delete(schema.establishmentGroups).where(eq(schema.establishmentGroups.id, g.id));
    for (const u of users) {
      await syncManager(t, adminUserId, u, { ...meta, removeOnly: true });
      await closeInviteWithoutAccess(tx, u);
    }
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: "platform.group_delete",
      entityType: "establishment_group",
      entityId: g.id,
      before: { name: g.name, managers: users },
      ip: meta.ip,
    });
  });
}

/** Sans isolation (ADR-180) : un groupe traverse volontairement plusieurs comptes clients. */
export const listEstablishmentGroups = (...a: Parameters<typeof listGroupsUnscoped>) =>
  withoutTenant(() => listGroupsUnscoped(...a));
export const listGroupableClients = (...a: Parameters<typeof listGroupableUnscoped>) =>
  withoutTenant(() => listGroupableUnscoped(...a));
export const managedGroupNames = (...a: Parameters<typeof managedGroupNamesUnscoped>) =>
  withoutTenant(() => managedGroupNamesUnscoped(...a));
export const createEstablishmentGroup = (...a: Parameters<typeof createGroupUnscoped>) =>
  withoutTenant(() => createGroupUnscoped(...a));
export const renameEstablishmentGroup = (...a: Parameters<typeof renameGroupUnscoped>) =>
  withoutTenant(() => renameGroupUnscoped(...a));
/**
 * Ajoute un établissement à un groupe ou l'en retire, depuis la fiche d'un client (audit admin lot 3, AD-18). Même
 * contrôle, même journal (« platform.group_establishments ») et même mise à jour des gérants que la page du groupe.
 */
async function setEstablishmentInGroupUnscoped(
  adminUserId: string,
  groupId: string,
  establishmentId: string,
  inGroup: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(establishmentId)) throw new PlatformActionError("Établissement introuvable.", { code: "introuvable" });
  return inGroups(dbx, async (tx) => {
    const g = await loadGroup(tx, groupId);
    const current = await establishmentsOf(tx, g.id);
    if (current.includes(establishmentId) === inGroup) return current;
    const next = inGroup
      ? [...current, ...(await assertGroupable(tx, [establishmentId]))]
      : current.filter((id) => id !== establishmentId);
    return replaceEstablishments(tx, adminUserId, g.id, current, next, meta);
  });
}

export const setGroupEstablishments = (...a: Parameters<typeof setGroupEstablishmentsUnscoped>) =>
  withoutTenant(() => setGroupEstablishmentsUnscoped(...a));
export const setEstablishmentInGroup = (...a: Parameters<typeof setEstablishmentInGroupUnscoped>) =>
  withoutTenant(() => setEstablishmentInGroupUnscoped(...a));
export const addGroupManager = (...a: Parameters<typeof addGroupManagerUnscoped>) =>
  withoutTenant(() => addGroupManagerUnscoped(...a));
export const removeGroupManager = (...a: Parameters<typeof removeGroupManagerUnscoped>) =>
  withoutTenant(() => removeGroupManagerUnscoped(...a));
export const deleteEstablishmentGroup = (...a: Parameters<typeof deleteGroupUnscoped>) =>
  withoutTenant(() => deleteGroupUnscoped(...a));

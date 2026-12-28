/**
 * Console de la plateforme (/plateforme), réservée aux super-administrateurs (users.platform_admin).
 *
 * - Le droit est relu en base à chaque appel : jamais déduit de l'interface ni d'une session ancienne.
 * - La console ne lit que des informations de compte (nom, type, dates, nombre d'établissements et de membres actifs,
 *   dernière connexion, adresse confirmée) : jamais de ventes, de salariés, de clients ni d'autre donnée métier.
 * - Chaque action (inscriptions ouvertes ou fermées, boîte d'envoi de la plateforme, suspension, réactivation) est inscrite
 *   au journal d'audit, avec l'organisation visée.
 * - Boîte d'envoi de la plateforme : seule une organisation de test (`is_test`, la société qui exploite ALTAIR) peut être choisie,
 *   et seulement si sa boîte Gmail est connectée et testée.
 */
import { reprendreAvisPaiement } from "@/lib/services/purchasing/avis-paiement-reprise";
import { uneLigne } from "@/lib/platform/texte";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { SUSPENSION_KIND, enqueueMail, mailboxSummary, platformMail, teamMailConfig } from "@/lib/services/core/mail";
import { suspensionMail } from "@/lib/mail/messages";
import { getPlatformSettings, platformMailOrganizationId } from "@/lib/services/platform/platform-settings";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { withoutTenant } from "@/lib/db/tenant";
import { DomainError, type DomainErrorOptions } from "@/lib/errors";

type Meta = { ip: string | null };

/** Refus d'accès à la console : la page répond « introuvable » (404), sans dire que la console existe. */
export class PlatformAccessError extends DomainError {
  constructor() {
    super("Accès réservé aux administrateurs de la plateforme.");
    this.name = "PlatformAccessError";
  }
}

export class PlatformActionError extends DomainError {
  constructor(message: string, options?: DomainErrorOptions) {
    super(message, options);
    this.name = "PlatformActionError";
  }
}

export async function isPlatformAdmin(userId: string | null | undefined, dbx: DB = defaultDb): Promise<boolean> {
  if (!userId || !z.string().uuid().safeParse(userId).success) return false;
  // Sans isolation : pendant une assistance, la requête est liée au client, dont l'administrateur n'est pas membre (RLS, 0291).
  const [u] = await withoutTenant(() =>
    dbx
      .select({ admin: schema.users.platformAdmin, disabledAt: schema.users.disabledAt })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1),
  );
  return !!u && u.admin && !u.disabledAt;
}

/**
 * Super-administrateur de la plateforme ET organisation de test (`is_test`, hors démonstration) : seul cas où le
 * super-administrateur reçoit, dans l'organisation où il est connecté, les droits de suppression d'un propriétaire
 * (établissements, sociétés, participations, idées ; ADR-133). Dans une organisation cliente (production) ou de
 * démonstration, il n'a que les droits de son rôle : un client qui l'invite pour l'assistance ne lui donne pas ces droits.
 * Relu en base à chaque appel.
 */
export async function isPlatformAdminInTestOrg(
  ctx: { userId: string | null | undefined; organizationId: string },
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (!(await isPlatformAdmin(ctx.userId, dbx))) return false;
  if (!z.string().uuid().safeParse(ctx.organizationId).success) return false;
  const [o] = await dbx
    .select({ isTest: schema.organizations.isTest, isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId))
    .limit(1);
  return !!o && o.isTest && !o.isDemo;
}

/**
 * Accès à l'administration ALTAIR (v0.525, audit admin AD-07) : le super-administrateur seul, relu en base. Les pôles par
 * module (HACCP, RH, Achats, Marketing, v0.234-v0.307) sont retirés : le fondateur aide un restaurant par « Se connecter »,
 * il ne suit pas leur quotidien. null : aucun accès (compte désactivé compris).
 */
export type PlatformAccess = { admin: true };

export async function platformAccess(
  userId: string | null | undefined,
  dbx: DB = defaultDb,
): Promise<PlatformAccess | null> {
  return (await isPlatformAdmin(userId, dbx)) ? { admin: true } : null;
}

/** Auteur d'une session d'assistance : rendu seulement s'il est toujours administrateur ALTAIR actif. */
export async function assistanceAdmin(
  userId: string,
  dbx: DB = defaultDb,
): Promise<{ adminId: string; adminName: string; access: PlatformAccess } | null> {
  const access = await platformAccess(userId, dbx);
  if (!access) return null;
  const [u] = await withoutTenant(() =>
    dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, userId)).limit(1),
  );
  return u ? { adminId: userId, adminName: u.name, access } : null;
}

export async function assertPlatformAdmin(userId: string | null | undefined, dbx: DB = defaultDb): Promise<void> {
  if (!(await isPlatformAdmin(userId, dbx))) throw new PlatformAccessError();
}

export type OrganizationKind = "demo" | "test" | "production";

export function organizationKind(o: { isDemo: boolean; isTest: boolean }): OrganizationKind {
  return o.isDemo ? "demo" : o.isTest ? "test" : "production";
}

export type PlatformOrganization = {
  id: string;
  name: string;
  kind: OrganizationKind;
  createdAt: Date;
  createdVia: string | null;
  suspendedAt: Date | null;
  /** Suppression demandée (effacement 30 jours plus tard, AA-03) : sert au filtre « Suppression prévue » de la liste. */
  closureRequestedAt: Date | null;
  establishments: number;
  activeMembers: number;
  lastLoginAt: Date | null;
  /** Inscription publique : true = adresse confirmée, false = en attente. null : compte créé autrement (installation, script). */
  emailVerified: boolean | null;
  /** Un propriétaire n'a pas ouvert son lien de confirmation. Sans aucun propriétaire, `emailVerified` est faux aussi. */
  ownerUnconfirmed: boolean;
  /** Un super-administrateur en est membre : la suspendre fermerait la console, c'est refusé. */
  hasPlatformAdmin: boolean;
  /** Un propriétaire actif existe : sans lui, « Se connecter » n'a aucun compte à ouvrir. */
  hasActiveOwner: boolean;
  /** Adresse du premier propriétaire (contact du client). */
  ownerEmail: string | null;
  /** Modules du client (packs). */
  modulePacks: string[];
  /** Villes des établissements, sans doublon (AD-10). */
  cities: string[];
  /** Groupes d'établissements dont fait partie au moins un établissement (AD-10). */
  groups: string[];
};

/** Liste des organisations : informations de compte uniquement. */
async function listPlatformOrganizationsUnscoped(
  adminUserId: string,
  dbx: DB = defaultDb,
): Promise<PlatformOrganization[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const o = schema.organizations;
  const orgs = await dbx
    .select({
      id: o.id,
      name: o.name,
      isDemo: o.isDemo,
      isTest: o.isTest,
      createdAt: o.createdAt,
      createdVia: o.createdVia,
      suspendedAt: o.suspendedAt,
      closureRequestedAt: o.closureRequestedAt,
      modulePacks: o.modulePacks,
    })
    .from(o)
    // Inscription jamais confirmée puis effacée : plus personne derrière, ce n'est pas un client (C14-004).
    .where(and(isNull(o.deletedAt), ne(o.name, PURGED_SIGNUP_NAME)))
    .orderBy(o.createdAt);
  if (!orgs.length) return [];
  const ids = orgs.map((x) => x.id);
  const e = schema.establishments,
    ge = schema.establishmentGroupEstablishments,
    g = schema.establishmentGroups;
  const est = await dbx
    .select({
      org: e.organizationId,
      n: sql<number>`count(DISTINCT ${e.id})::int`,
      cities: sql<
        string[]
      >`coalesce(array_agg(DISTINCT ${e.city}) FILTER (WHERE ${e.city} IS NOT NULL AND ${e.city} <> ''), '{}')`,
      groups: sql<string[]>`coalesce(array_agg(DISTINCT ${g.name}) FILTER (WHERE ${g.name} IS NOT NULL), '{}')`,
    })
    .from(e)
    .leftJoin(ge, eq(ge.establishmentId, e.id))
    .leftJoin(g, eq(g.id, ge.groupId))
    .where(inArray(e.organizationId, ids))
    .groupBy(e.organizationId);
  const m = schema.memberships,
    u = schema.users;
  const members = await dbx
    .select({
      org: m.organizationId,
      active: sql<number>`count(*) filter (where ${u.disabledAt} is null)::int`,
      lastLogin: sql<string | null>`max(${u.lastLoginAt})`,
      owners: sql<number>`count(*) filter (where ${m.role} = 'owner')::int`,
      activeOwners: sql<number>`count(*) filter (where ${m.role} = 'owner' and ${u.disabledAt} is null and not ${u.platformAdmin})::int`,
      ownersPending: sql<number>`count(*) filter (where ${m.role} = 'owner' and ${u.emailVerificationPending})::int`,
      ownersBlocked: sql<number>`count(*) filter (where ${m.role} = 'owner' and ${u.emailVerificationPending} and ${u.disabledAt} is null)::int`,
      admins: sql<number>`count(*) filter (where ${u.platformAdmin})::int`,
      ownerEmail: sql<
        string | null
      >`(array_agg(${u.email} order by (${u.disabledAt} is not null), ${m.createdAt}) filter (where ${m.role} = 'owner'))[1]`,
    })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(inArray(m.organizationId, ids))
    .groupBy(m.organizationId);
  const estBy = new Map(est.map((x) => [x.org, x]));
  const memBy = new Map(members.map((x) => [x.org, x]));
  return orgs.map((x) => {
    const mm = memBy.get(x.id);
    return {
      id: x.id,
      name: x.name,
      kind: organizationKind(x),
      modulePacks: x.modulePacks,
      createdAt: x.createdAt,
      createdVia: x.createdVia,
      suspendedAt: x.suspendedAt,
      closureRequestedAt: x.closureRequestedAt,
      establishments: estBy.get(x.id)?.n ?? 0,
      cities: estBy.get(x.id)?.cities ?? [],
      groups: estBy.get(x.id)?.groups ?? [],
      activeMembers: mm?.active ?? 0,
      lastLoginAt: mm?.lastLogin ? new Date(mm.lastLogin) : null,
      emailVerified: x.createdVia === "inscription" ? (mm ? mm.owners > 0 && mm.ownersPending === 0 : false) : null,
      ownerUnconfirmed: (mm?.ownersBlocked ?? 0) > 0,
      hasPlatformAdmin: (mm?.admins ?? 0) > 0,
      hasActiveOwner: (mm?.activeOwners ?? 0) > 0,
      ownerEmail: mm?.ownerEmail ?? null,
    };
  });
}

/**
 * Dernière ouverture ou fermeture des inscriptions, relue au journal. La date du réglage commun change aussi avec la boîte
 * d'envoi : elle s'affichait comme celle des inscriptions (C14-074).
 */
export async function signupChangedOn(adminUserId: string, dbx: DB = defaultDb): Promise<Date | null> {
  await assertPlatformAdmin(adminUserId, dbx);
  const l = schema.auditLog;
  const [r] = await withoutTenant(() =>
    dbx
      .select({ at: l.createdAt })
      .from(l)
      .where(inArray(l.action, ["platform.signup_open", "platform.signup_close"]))
      .orderBy(desc(l.createdAt))
      .limit(1),
  );
  return r?.at ?? null;
}

/** Ouvre ou ferme l'inscription publique de nouveaux restaurants (/inscription). */
async function setSignupOpenUnscoped(
  adminUserId: string,
  open: boolean,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    const before = await getPlatformSettings(tx);
    // Page restée ouverte ailleurs : déjà fait. Une ligne de journal de plus changeait la date affichée (C14-090).
    if (before.signupOpen === open) return { signupOpen: open, changed: false };
    await tx
      .insert(schema.platformSettings)
      .values({ id: 1, signupOpen: open, updatedBy: adminUserId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: schema.platformSettings.id,
        set: { signupOpen: open, updatedBy: adminUserId, updatedAt: new Date() },
      });
    // Réglage commun à toute la plateforme : aucune organisation visée.
    await writeAudit(tx, {
      organizationId: null,
      userId: adminUserId,
      action: open ? "platform.signup_open" : "platform.signup_close",
      entityType: "platform_settings",
      entityId: "1",
      before: { signupOpen: before.signupOpen },
      after: { signupOpen: open },
      ip: meta.ip,
    });
    return { signupOpen: open, changed: true };
  });
}

export type PlatformMailbox = {
  organizationId: string;
  name: string;
  address: string;
  senderName: string;
  status: string;
  active: boolean;
};

/** Organisations pouvant envoyer les e-mails de la plateforme : les organisations de test, avec l'état de leur boîte. */
async function listPlatformMailboxesUnscoped(adminUserId: string, dbx: DB = defaultDb): Promise<PlatformMailbox[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const orgs = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.organizations)
    .where(and(eq(schema.organizations.isTest, true), eq(schema.organizations.isDemo, false)))
    .orderBy(schema.organizations.createdAt);
  const out: PlatformMailbox[] = [];
  for (const o of orgs) out.push({ organizationId: o.id, name: o.name, ...(await mailboxSummary(o.id, dbx)) });
  return out;
}

export type PlatformMailState = {
  /** Organisation choisie (réglage en base ou variable ALTAIR_PLATFORM_MAIL_ORG), même si sa boîte ne marche pas. */
  organizationId: string | null;
  name: string | null;
  source: "reglage" | "variable" | null;
  address: string | null;
  isTest: boolean;
  /** Boîte connectée et testée : l'inscription peut envoyer ses e-mails de confirmation. */
  usable: boolean;
};

/** État de la boîte d'envoi de la plateforme, pour la console. */
async function platformMailStateUnscoped(adminUserId: string, dbx: DB = defaultDb): Promise<PlatformMailState> {
  await assertPlatformAdmin(adminUserId, dbx);
  const settings = await getPlatformSettings(dbx);
  const organizationId = await platformMailOrganizationId(dbx);
  if (!organizationId)
    return { organizationId: null, name: null, source: null, address: null, isTest: false, usable: false };
  const [org] = await dbx
    .select({ name: schema.organizations.name, isTest: schema.organizations.isTest })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  const box = await mailboxSummary(organizationId, dbx);
  return {
    organizationId,
    name: org?.name ?? null,
    source: settings.mailOrganizationId ? "reglage" : "variable",
    address: box.address || null,
    isTest: !!org?.isTest,
    usable: !!(await platformMail(dbx)),
  };
}

/**
 * Choisit l'organisation dont la boîte Gmail envoie les e-mails de la plateforme (confirmation d'inscription, nouveau mot de
 * passe des restaurants inscrits en ligne sans Gmail). `null` retire le choix : l'inscription devient indisponible.
 */
async function setPlatformMailOrganizationUnscoped(
  adminUserId: string,
  organizationId: string | null,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    const before = await getPlatformSettings(tx);
    // Choix déjà en place, boîte coupée comprise : rien à refaire (C14-073).
    if (organizationId && organizationId === before.mailOrganizationId)
      return { mailOrganizationId: organizationId, changed: false };
    let target: string | null = null;
    if (organizationId) {
      const id = idSchema.safeParse(organizationId);
      if (!id.success) throw new PlatformActionError("Organisation introuvable.", { code: "introuvable" });
      const [org] = await tx
        .select({
          id: schema.organizations.id,
          isTest: schema.organizations.isTest,
          isDemo: schema.organizations.isDemo,
          suspendedAt: schema.organizations.suspendedAt,
        })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, id.data))
        .for("no key update");
      if (!org) throw new PlatformActionError("Organisation introuvable.", { code: "introuvable" });
      if (!org.isTest || org.isDemo)
        throw new PlatformActionError(
          "Seule une organisation de test (la société qui exploite ALTAIR) peut envoyer les e-mails de la plateforme.",
        );
      if (org.suspendedAt) throw new PlatformActionError("Cette organisation est suspendue : réactivez-la d'abord.");
      if (!(await mailboxSummary(org.id, tx)).active)
        throw new PlatformActionError(
          "La boîte Gmail de cette organisation n'est pas connectée et testée : connectez-la d'abord dans Réglages › Connexions.",
        );
      target = org.id;
    }
    if (before.mailOrganizationId === target) return { mailOrganizationId: target, changed: false };
    await tx
      .insert(schema.platformSettings)
      .values({ id: 1, mailOrganizationId: target, updatedBy: adminUserId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: schema.platformSettings.id,
        set: { mailOrganizationId: target, updatedBy: adminUserId, updatedAt: new Date() },
      });
    // Inscrit au journal de l'organisation dont la boîte est choisie (ou retirée) : ses administrateurs le voient.
    await writeAudit(tx, {
      organizationId: target ?? before.mailOrganizationId,
      userId: adminUserId,
      action: "platform.mail_organization",
      entityType: "platform_settings",
      entityId: "1",
      before: { mailOrganizationId: before.mailOrganizationId },
      after: { mailOrganizationId: target },
      ip: meta.ip,
    });
    return { mailOrganizationId: target, changed: true };
  });
}

const idSchema = z.string().uuid("Organisation introuvable.");

async function loadTarget(tx: DB | Parameters<Parameters<DB["transaction"]>[0]>[0], organizationId: string) {
  const id = idSchema.safeParse(organizationId);
  if (!id.success) throw new PlatformActionError("Organisation introuvable.", { code: "introuvable" });
  const [org] = await tx
    .select({
      id: schema.organizations.id,
      name: schema.organizations.name,
      suspendedAt: schema.organizations.suspendedAt,
      closureRequestedAt: schema.organizations.closureRequestedAt,
      closureRequestedBy: schema.organizations.closureRequestedBy,
    })
    .from(schema.organizations)
    .where(and(eq(schema.organizations.id, id.data), isNull(schema.organizations.deletedAt)))
    .for("no key update");
  if (!org) throw new PlatformActionError("Organisation introuvable.", { code: "introuvable" });
  return org;
}

/**
 * Suspend une organisation : ses membres ne peuvent plus se connecter (message explicatif à la connexion) et leurs sessions
 * ouvertes sur elle sont fermées. Refusé pour une organisation dont un super-administrateur est membre (la console resterait sans gardien).
 * Les données de l'organisation ne sont ni modifiées ni supprimées.
 */
async function suspendOrganizationUnscoped(
  adminUserId: string,
  organizationId: string,
  meta: Meta & { reason?: string | null; notify?: boolean; onMailQueued?: (organizationId: string) => void } = {
    ip: null,
  },
  dbx: DB = defaultDb,
) {
  // Motif (audit admin AA-12, v0.603) : facultatif, écrit au journal du client et repris dans l'e-mail au propriétaire.
  const reason = uneLigne(meta.reason ?? "").slice(0, 300) || null;
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    const org = await loadTarget(tx, organizationId);
    if (org.suspendedAt) return { suspended: true, changed: false, emailed: 0 };
    const [admin] = await tx
      .select({ id: schema.users.id })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(and(eq(schema.memberships.organizationId, org.id), eq(schema.users.platformAdmin, true)))
      .limit(1);
    if (admin)
      throw new PlatformActionError(
        "Impossible de suspendre une organisation dont un administrateur de la plateforme est membre.",
      );
    const now = new Date();
    // E-mail au propriétaire préparé AVANT la suspension (après, la boîte du compte n'envoie plus rien).
    let emailed = 0;
    if (meta.notify) {
      const cfg = await teamMailConfig(org.id, tx, "securite");
      const owners = cfg
        ? await tx
            .select({ name: schema.users.displayName, email: schema.users.email })
            .from(schema.memberships)
            .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
            .where(
              and(
                eq(schema.memberships.organizationId, org.id),
                eq(schema.memberships.role, "owner"),
                eq(schema.memberships.viaGroup, false),
                isNull(schema.users.disabledAt),
              ),
            )
        : [];
      for (const o of owners)
        if (
          await enqueueMail(
            tx,
            org.id,
            {
              kind: SUSPENSION_KIND,
              to: o.email,
              security: true,
              ...suspensionMail({ name: o.name, organization: org.name, reason, sender: cfg!.senderName }),
            },
            cfg,
          )
        )
          emailed++;
      if (emailed) meta.onMailQueued?.(org.id);
    }
    await tx.update(schema.organizations).set({ suspendedAt: now }).where(eq(schema.organizations.id, org.id));
    // Sessions ouvertes sur cette organisation : fermées tout de suite (les autres organisations du compte restent accessibles).
    const memberIds = tx
      .select({ id: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, org.id));
    const closed = await tx
      .delete(schema.sessions)
      .where(
        and(
          inArray(schema.sessions.userId, memberIds),
          sql`(${schema.sessions.organizationId} = ${org.id} OR ${schema.sessions.organizationId} IS NULL OR NOT EXISTS (
        SELECT 1 FROM ${schema.memberships} mm JOIN ${schema.organizations} oo ON oo.id = mm.organization_id
        WHERE mm.user_id = ${schema.sessions.userId} AND oo.suspended_at IS NULL))`,
        ),
      )
      .returning({ id: schema.sessions.id });
    await writeAudit(tx, {
      organizationId: org.id,
      userId: adminUserId,
      action: "platform.organization_suspend",
      entityType: "organization",
      entityId: org.id,
      before: { suspendedAt: null },
      after: { suspendedAt: now.toISOString(), closedSessions: closed.length, emailed },
      reason,
      ip: meta.ip,
    });
    return { suspended: true, changed: true, emailed };
  });
}

/** Réactive une organisation suspendue : ses membres peuvent de nouveau se connecter. */
async function reactivateOrganizationUnscoped(
  adminUserId: string,
  organizationId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    const org = await loadTarget(tx, organizationId);
    if (!org.suspendedAt) return { suspended: false, changed: false };
    // Suppression programmée par l'administration (AA-03) : l'annuler d'abord, sinon le client rouvrirait sur un compte à effacer.
    if (org.closureRequestedAt && org.closureRequestedBy) {
      const [by] = await tx
        .select({ platformAdmin: schema.users.platformAdmin })
        .from(schema.users)
        .where(eq(schema.users.id, org.closureRequestedBy));
      if (by?.platformAdmin)
        throw new PlatformActionError("Suppression prévue : annulez-la d'abord, puis réactivez le client.");
    }
    await tx.update(schema.organizations).set({ suspendedAt: null }).where(eq(schema.organizations.id, org.id));
    await reprendreAvisPaiement(tx, org.id);
    // Annonce de suspension pas encore partie (boîte coupée) : elle serait fausse après la réactivation.
    await tx
      .update(schema.emailOutbox)
      .set({
        status: "echec",
        nextAttemptAt: null,
        lastError: "Compte réactivé avant l'envoi : e-mail devenu inutile.",
      })
      .where(
        and(
          eq(schema.emailOutbox.organizationId, org.id),
          eq(schema.emailOutbox.kind, SUSPENSION_KIND),
          eq(schema.emailOutbox.status, "en_attente"),
        ),
      );
    await writeAudit(tx, {
      organizationId: org.id,
      userId: adminUserId,
      action: "platform.organization_reactivate",
      entityType: "organization",
      entityId: org.id,
      before: { suspendedAt: org.suspendedAt.toISOString() },
      after: { suspendedAt: null },
      ip: meta.ip,
    });
    return { suspended: false, changed: true };
  });
}

/**
 * Compte bloqué par une suspension : il appartient à au moins une organisation et toutes sont suspendues.
 * Un super-administrateur n'est jamais bloqué (il doit pouvoir réactiver).
 */
export async function blockedBySuspension(userId: string, dbx: DB = defaultDb): Promise<boolean> {
  const [row] = await dbx
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${schema.organizations.suspendedAt} is null)::int`,
    })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(eq(schema.memberships.userId, userId));
  if (!row || row.total === 0 || row.active > 0) return false;
  return !(await isPlatformAdmin(userId, dbx));
}

export const SUSPENDED_MESSAGE =
  "L'accès de votre société à ALTAIR est suspendu pour le moment. Vos données sont conservées. Pour en savoir plus ou demander la réactivation, contactez l'équipe ALTAIR.";

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const listPlatformOrganizations = (...a: Parameters<typeof listPlatformOrganizationsUnscoped>) =>
  withoutTenant(() => listPlatformOrganizationsUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const listPlatformMailboxes = (...a: Parameters<typeof listPlatformMailboxesUnscoped>) =>
  withoutTenant(() => listPlatformMailboxesUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const platformMailState = (...a: Parameters<typeof platformMailStateUnscoped>) =>
  withoutTenant(() => platformMailStateUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const setPlatformMailOrganization = (...a: Parameters<typeof setPlatformMailOrganizationUnscoped>) =>
  withoutTenant(() => setPlatformMailOrganizationUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const suspendOrganization = (...a: Parameters<typeof suspendOrganizationUnscoped>) =>
  withoutTenant(() => suspendOrganizationUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const reactivateOrganization = (...a: Parameters<typeof reactivateOrganizationUnscoped>) =>
  withoutTenant(() => reactivateOrganizationUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const setSignupOpen = (...a: Parameters<typeof setSignupOpenUnscoped>) =>
  withoutTenant(() => setSignupOpenUnscoped(...a));

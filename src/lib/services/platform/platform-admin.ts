/**
 * Espace administrateur ALTAIR (/plateforme) : fiche d'un client, assistance (connexion sur le compte du client) et
 * suppression définitive d'un client. Réservé aux super-administrateurs (users.platform_admin), droit relu en base à chaque appel.
 *
 * Assistance (ADR-222) :
 * - L'administrateur ouvre une session SUR LE COMPTE du propriétaire du client (sessions.impersonator_user_id = l'administrateur),
 *   2 heures au plus. Il voit exactement ce que voit le client, avec ses droits (jamais ceux de la plateforme).
 * - Début et fin inscrits au journal d'audit du client (« platform.assistance_start / _end », auteur = l'administrateur) ;
 *   pendant la session, chaque écriture est marquée « assistance » (source du journal).
 * - Refusée sur un client suspendu ou supprimé, et sur un compte d'administrateur de la plateforme.
 * - Ni connexion enregistrée (dernière connexion, appareil connu), ni e-mail d'alerte au client.
 *
 * Suppression d'un client (ADR-222) :
 * - Efface TOUTES les données de l'organisation (sociétés, établissements, équipe, HACCP, achats…) dans UNE transaction.
 *   Les dépendances sont lues dans le catalogue PostgreSQL : une table ajoutée plus tard est prise en compte.
 * - Les gardes « ajout seul » sont levées pour les seules lignes de cette organisation (réglage altair.purge_organization, migration 0146).
 * - Le journal d'audit (ajout seul, chaîné) n'est jamais touché : la ligne de l'organisation reste, marquée supprimée
 *   (deleted_at), et disparaît de la console.
 * - Les comptes des membres qui n'appartiennent à aucune autre société sont anonymisés et désactivés (adresse libérée).
 * - Programmée à J+30 (`deleteClient`, annulable) ou immédiate et sans retour (`deleteClientNow`).
 * - Refusée pour une organisation de test ou dont un administrateur de la plateforme est membre ; nom retapé exigé.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { cleanAssistanceReason, memeNom, uneLigne } from "@/lib/platform/texte";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, notInArray, notLike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { ordreNom, contient } from "@/lib/db/contient";
import { withoutTenant } from "@/lib/db/tenant";
import { hashToken } from "@/lib/services/core/auth";
import { accesGoogleDe, retirerAccesGoogle } from "@/lib/services/account/google-account";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";
import { anonymizeAccounts } from "@/lib/services/account/account-erasure";
import { forgetTabletPeople } from "@/lib/services/account/tablet-people";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { writeAudit } from "@/lib/services/core/audit";
import { adressesRefusees } from "@/lib/services/platform/adresses-refusees";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { hasPgCode } from "@/lib/errors";
import { validRestaurantStyle } from "@/lib/etablissement/style";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { pairAssistanceVisits, type AssistanceVisit } from "@/lib/platform/assistance";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/**
 * `reason` : motif de l'assistance (AD-14), écrit au journal du client (page Journal), jamais envoyé par e-mail.
 * Obligatoire pour ouvrir une assistance depuis l'audit cyber v0.610 (CY-09).
 */
type Meta = {
  ip: string | null;
  userAgent?: string | null;
  reason?: string | null;
  /** Session d'où part l'assistance : la nouvelle garde le même appareil (page « Appareils connectés »). */
  fromToken?: string | null;
};

/** Durée d'une session d'assistance. */
export const ASSISTANCE_HOURS = 2;

const idSchema = z.string().uuid();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PlatformClient = {
  id: string;
  name: string;
  isTest: boolean;
  isDemo: boolean;
  createdAt: Date;
  suspendedAt: Date | null;
  /** Suppression programmée depuis l'administration ou fermeture demandée par le propriétaire : date d'effacement (AA-03). */
  eraseOn: Date | null;
  /** Fermeture demandée par le restaurant lui-même : l'annuler va contre sa demande (C14-060). */
  closureByClient: boolean;
  modulePacks: string[];
  companies: { id: string; legalName: string; siren: string | null }[];
  establishments: {
    id: string;
    name: string;
    city: string | null;
    companyId: string;
    restaurantStyle: string | null;
    siret: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    /** Groupes d'établissements dont il fait partie (AD-11). */
    groups: { id: string; name: string }[];
  }[];
  members: {
    userId: string;
    displayName: string;
    email: string;
    role: string;
    lastLoginAt: Date | null;
    disabled: boolean;
    platformAdmin: boolean;
    /** Lien de confirmation de l'inscription jamais ouvert : connexion refusée. */
    unconfirmed: boolean;
    /** Son adresse a été refusée pour de bon et rien n'est arrivé depuis. */
    mailRefused: boolean;
  }[];
};

export async function loadOrg(dbx: DB | Tx, organizationId: string, lock = false) {
  const id = idSchema.safeParse(organizationId);
  if (!id.success) throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  const q = dbx
    .select()
    .from(schema.organizations)
    .where(and(eq(schema.organizations.id, id.data), isNull(schema.organizations.deletedAt)));
  const [org] = lock ? await q.for("no key update") : await q;
  if (!org) throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  return org;
}

/** L'effacement prévu a-t-il été demandé par le restaurant, et non par l'administration ? */
async function requestedByClient(
  dbx: DB | Tx,
  org: { closureRequestedAt: Date | null; closureRequestedBy: string | null },
): Promise<boolean> {
  if (!org.closureRequestedAt || !org.closureRequestedBy) return false;
  const [by] = await dbx
    .select({ platformAdmin: schema.users.platformAdmin })
    .from(schema.users)
    .where(eq(schema.users.id, org.closureRequestedBy));
  return !!by && !by.platformAdmin;
}

/** Fiche d'un client : sociétés, établissements et comptes (informations de compte seulement). */
async function getPlatformClientUnscoped(
  adminUserId: string,
  organizationId: string,
  dbx: DB = defaultDb,
): Promise<PlatformClient> {
  await assertPlatformAdmin(adminUserId, dbx);
  const org = await loadOrg(dbx, organizationId);
  const [companies, establishments, members, closureByClient] = await Promise.all([
    dbx
      .select({ id: schema.companies.id, legalName: schema.companies.legalName, siren: schema.companies.siren })
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, org.id))
      .orderBy(asc(schema.companies.legalName)),
    dbx
      .select({
        id: schema.establishments.id,
        name: schema.establishments.name,
        city: schema.establishments.city,
        companyId: schema.establishments.companyId,
        restaurantStyle: schema.establishments.restaurantStyle,
        siret: schema.establishments.siret,
        contactPhone: schema.establishments.contactPhone,
        contactEmail: schema.establishments.contactEmail,
      })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, org.id))
      .orderBy(asc(schema.establishments.name))
      .then((l) => rangerParNom(l, (x) => x.name)),
    dbx
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        email: schema.users.email,
        role: schema.memberships.role,
        lastLoginAt: schema.users.lastLoginAt,
        disabledAt: schema.users.disabledAt,
        platformAdmin: schema.users.platformAdmin,
        unconfirmed: schema.users.emailVerificationPending,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.organizationId, org.id))
      .orderBy(asc(schema.memberships.createdAt)),
    requestedByClient(dbx, org),
  ]);
  const ge = schema.establishmentGroupEstablishments,
    g = schema.establishmentGroups;
  const groupRows = establishments.length
    ? await dbx
        .select({ establishmentId: ge.establishmentId, id: g.id, name: g.name })
        .from(ge)
        .innerJoin(g, eq(g.id, ge.groupId))
        .where(
          inArray(
            ge.establishmentId,
            establishments.map((e) => e.id),
          ),
        )
        .orderBy(asc(g.name))
        .then((l) => rangerParNom(l, (x) => x.name))
    : [];
  const refused = await adressesRefusees(dbx);
  return {
    id: org.id,
    name: org.name,
    isTest: org.isTest,
    isDemo: org.isDemo,
    createdAt: org.createdAt,
    suspendedAt: org.suspendedAt,
    eraseOn: org.closureRequestedAt
      ? new Date(org.closureRequestedAt.getTime() + CLIENT_DELETE_DAYS * 86_400_000)
      : null,
    closureByClient,
    modulePacks: org.modulePacks,
    companies,
    establishments: establishments.map((e) => ({
      ...e,
      groups: groupRows.filter((r) => r.establishmentId === e.id).map((r) => ({ id: r.id, name: r.name })),
    })),
    members: members.map((m) => ({
      userId: m.userId,
      displayName: m.displayName,
      email: m.email,
      role: m.role,
      lastLoginAt: m.lastLoginAt,
      disabled: !!m.disabledAt,
      platformAdmin: m.platformAdmin,
      unconfirmed: m.unconfirmed && !m.disabledAt,
      mailRefused: !m.disabledAt && refused.has(m.email.toLowerCase()),
    })),
  };
}

/**
 * Historique des assistances sur un client (AD-12) : relu dans son journal (« platform.assistance_start / _end »),
 * 20 dernières, avec la durée, le compte ouvert, l'administrateur et le motif éventuel.
 */
async function assistanceHistoryUnscoped(
  adminUserId: string,
  organizationId: string,
  dbx: DB = defaultDb,
): Promise<(AssistanceVisit & { accountName: string | null })[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const org = await loadOrg(dbx, organizationId);
  const l = schema.auditLog,
    u = schema.users;
  const rows = await dbx
    .select({ action: l.action, at: l.createdAt, adminName: u.displayName, accountId: l.entityId, after: l.after })
    .from(l)
    .leftJoin(u, eq(u.id, l.userId))
    .where(
      and(eq(l.organizationId, org.id), inArray(l.action, ["platform.assistance_start", "platform.assistance_end"])),
    )
    .orderBy(desc(l.createdAt))
    .limit(80);
  const visits = pairAssistanceVisits(
    rows.map((r) => ({
      action: r.action,
      at: r.at,
      adminName: r.adminName ?? "Administrateur ALTAIR",
      accountId: r.accountId,
      reason: cleanAssistanceReason((r.after as { motif?: unknown } | null)?.motif),
    })),
  ).slice(0, 20);
  const ids = [...new Set(visits.map((v) => v.accountId).filter((x): x is string => !!x && UUID.test(x)))];
  const names = ids.length ? await dbx.select({ id: u.id, name: u.displayName }).from(u).where(inArray(u.id, ids)) : [];
  const nameBy = new Map(names.map((n) => [n.id, n.name]));
  return visits.map((v) => ({ ...v, accountName: v.accountId ? (nameBy.get(v.accountId) ?? null) : null }));
}

/** Compte utilisé pour l'assistance : le propriétaire actif le plus ancien du client (jamais un administrateur de la plateforme). */
async function assistanceTarget(dbx: DB | Tx, organizationId: string, userId?: string) {
  const m = schema.memberships,
    u = schema.users;
  const rows = await dbx
    .select({
      id: u.id,
      displayName: u.displayName,
      role: m.role,
      disabledAt: u.disabledAt,
      platformAdmin: u.platformAdmin,
    })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(and(eq(m.organizationId, organizationId), userId ? eq(u.id, userId) : eq(m.role, "owner")))
    .orderBy(asc(m.createdAt));
  return rows.find((r) => !r.disabledAt && !r.platformAdmin) ?? null;
}

/**
 * Ouvre une session d'assistance sur le compte du client. Rend le jeton de la nouvelle session (le jeton de l'administrateur
 * est gardé à part par l'appelant, pour le retour). `userId` : un membre précis ; sinon le propriétaire.
 */
async function startAssistanceUnscoped(
  adminUserId: string,
  organizationId: string,
  meta: Meta,
  userId?: string,
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (userId && !idSchema.safeParse(userId).success)
    throw new PlatformActionError("Compte introuvable.", { code: "introuvable" });
  const motif = cleanAssistanceReason(meta.reason);
  if (!motif || motif.length < 5)
    throw new PlatformActionError(
      "Indiquez le motif de l'assistance (5 caractères au moins) : il est écrit au journal du client.",
    );
  return dbx.transaction(async (tx) => {
    const org = await loadOrg(tx, organizationId);
    if (org.suspendedAt) throw new PlatformActionError("Client suspendu : réactivez-le d'abord.");
    const target = await assistanceTarget(tx, org.id, userId);
    if (!target)
      throw new PlatformActionError(
        userId ? "Ce compte ne peut pas être ouvert." : "Aucun propriétaire actif sur ce compte.",
      );
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + ASSISTANCE_HOURS * 3_600_000);
    const from = meta.fromToken
      ? await tx
          .select({ deviceId: schema.sessions.deviceId })
          .from(schema.sessions)
          .where(
            and(
              eq(schema.sessions.id, hashToken(meta.fromToken)),
              or(eq(schema.sessions.userId, adminUserId), eq(schema.sessions.impersonatorUserId, adminUserId)),
            ),
          )
          .limit(1)
      : [];
    await tx.insert(schema.sessions).values({
      id: hashToken(token),
      userId: target.id,
      organizationId: org.id,
      expiresAt,
      impersonatorUserId: adminUserId,
      deviceId: from[0]?.deviceId ?? null,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    });
    await writeAudit(tx, {
      organizationId: org.id,
      userId: adminUserId,
      action: "platform.assistance_start",
      entityType: "user",
      entityId: target.id,
      after: {
        role: target.role,
        expiresAt: expiresAt.toISOString(),
        motif,
      },
      ip: meta.ip,
      source: "assistance",
    });
    return { token, expiresAt, userId: target.id, organizationId: org.id };
  });
}

/** Ferme une session d'assistance (jeton de la session d'assistance). Rend l'administrateur, ou null si ce n'en était pas une. */
async function endAssistanceUnscoped(
  token: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<string | null> {
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.id, hashToken(token)), sql`${schema.sessions.impersonatorUserId} IS NOT NULL`))
      .returning({
        admin: schema.sessions.impersonatorUserId,
        userId: schema.sessions.userId,
        org: schema.sessions.organizationId,
      });
    if (!row?.admin) return null;
    await writeAudit(tx, {
      organizationId: row.org,
      userId: row.admin,
      action: "platform.assistance_end",
      entityType: "user",
      entityId: row.userId,
      ip: meta.ip,
      source: "assistance",
    });
    return row.admin;
  });
}

export type SwitchTarget = { id: string; name: string; establishments: string[]; available: boolean };

/**
 * Sélecteur sous le logo (v0.307) : tous les clients de la plateforme (super-administrateur seul depuis v0.525), avec leurs
 * établissements, pour passer de l'un à l'autre sans repasser par la console. Les sociétés dont l'administrateur est membre n'y sont pas (elles
 * sont déjà dans sa liste). `available` : l'assistance peut s'ouvrir (client actif, propriétaire actif). `q` cherche dans le nom du
 * client et de ses établissements ; `limit` borne la liste (C14-041 : elle part avec chaque page).
 */
async function listSwitchTargetsUnscoped(
  adminUserId: string,
  input: { q?: string; limit?: number } = {},
  dbx: DB = defaultDb,
): Promise<SwitchTarget[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  const o = schema.organizations,
    m = schema.memberships,
    u = schema.users,
    e = schema.establishments;
  const mine = dbx.select({ id: m.organizationId }).from(m).where(eq(m.userId, adminUserId));
  const q = uneLigne(input.q ?? "").slice(0, 100);
  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const query = dbx
    .select({ id: o.id, name: o.name, suspendedAt: o.suspendedAt })
    .from(o)
    .where(
      and(
        isNull(o.deletedAt),
        ne(o.name, PURGED_SIGNUP_NAME),
        notInArray(o.id, mine),
        q
          ? or(
              contient(o.name, like),
              inArray(o.id, dbx.select({ id: e.organizationId }).from(e).where(contient(e.name, like))),
            )
          : undefined,
      ),
    )
    .orderBy(ordreNom(o.name), asc(o.id))
    .$dynamic();
  const orgs = await (input.limit ? query.limit(input.limit) : query);
  if (!orgs.length) return [];
  const ids = orgs.map((x) => x.id);
  const [ests, owners] = await Promise.all([
    dbx
      .select({ org: e.organizationId, name: e.name })
      .from(e)
      .where(inArray(e.organizationId, ids))
      .orderBy(asc(e.name))
      .then((l) => rangerParNom(l, (x) => x.name)),
    dbx
      .selectDistinct({ org: m.organizationId })
      .from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(
        and(inArray(m.organizationId, ids), eq(m.role, "owner"), isNull(u.disabledAt), eq(u.platformAdmin, false)),
      ),
  ]);
  const withOwner = new Set(owners.map((x) => x.org));
  const names = new Map<string, string[]>();
  for (const r of ests) names.set(r.org, [...(names.get(r.org) ?? []), r.name]);
  return orgs.map((x) => ({
    id: x.id,
    name: x.name,
    establishments: names.get(x.id) ?? [],
    available: !x.suspendedAt && withOwner.has(x.id),
  }));
}

/** Ce qui sera effacé avec le client (écran de confirmation). */
async function clientDeletionPreviewUnscoped(adminUserId: string, organizationId: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const c = await getPlatformClientUnscoped(adminUserId, organizationId, dbx);
  const blocker = c.isTest
    ? "Organisation de test : elle ne se supprime pas d'ici."
    : c.members.some((m) => m.platformAdmin)
      ? "Un administrateur ALTAIR en est membre."
      : null;
  // Déjà prévue (`c.eraseOn`) : il ne reste que l'effacement immédiat. Date d'effacement si la suppression est demandée maintenant (AA-03 : J+30).
  return { client: c, blocker, eraseOn: new Date(Date.now() + CLIENT_DELETE_DAYS * 86_400_000) };
}

interface Fk {
  child: string;
  col: string;
  parent: string;
  pcol: string;
  action: string;
}
const qi = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

/**
 * Efface toutes les lignes qui dépendent de l'organisation (enfants d'abord), sans toucher à la ligne de l'organisation
 * ni au journal d'audit (clé « SET NULL », jamais parcourue). À appeler DANS une transaction.
 */
async function purgeOrganizationData(tx: Tx, orgId: string) {
  if (!UUID.test(orgId)) throw new PlatformActionError("Client introuvable.", { code: "introuvable" });
  await tx.execute(sql`SELECT set_config('altair.purge_organization', ${orgId}, true)`);
  // Attend les écritures en cours, puis retient les suivantes : sans ces verrous, un restaurant qui enregistre sans arrêt
  // annulait l'effacement à chaque essai (CA14-03). Jamais sur `organizations`, lue par le journal d'audit (K-806).
  await tx.execute(sql`SELECT id FROM companies WHERE organization_id = ${orgId} ORDER BY id FOR UPDATE`);
  await tx.execute(sql`SELECT id FROM establishments WHERE organization_id = ${orgId} ORDER BY id FOR UPDATE`);
  const fks = (
    await tx.execute(sql`
    SELECT cc.relname AS child, a.attname AS col, pc.relname AS parent, pa.attname AS pcol, c.confdeltype::text AS action
    FROM pg_constraint c
    JOIN pg_class cc ON cc.oid = c.conrelid JOIN pg_class pc ON pc.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace AND array_length(c.conkey, 1) = 1
    ORDER BY 1, 2`)
  ).rows as unknown as Fk[];
  const withOrg = new Set(
    (
      (
        await tx.execute(
          sql`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organization_id'`,
        )
      ).rows as { table_name: string }[]
    ).map((r) => r.table_name),
  );
  const orgWhere = `organization_id = '${orgId}'::uuid`;
  const done = new Set<string>();
  const counts = new Map<string, number>();

  // Table portant organization_id : toutes ses lignes de l'organisation, effacées une seule fois (après leurs dépendances).
  // Table sans organization_id : les lignes rattachées au parent, à chaque chemin.
  async function visit(table: string, where: string, path: string[]) {
    if (withOrg.has(table) && table !== "organizations") {
      if (done.has(table)) return;
      done.add(table);
      where = orgWhere;
    }
    for (const fk of fks) {
      if (
        fk.parent !== table ||
        fk.child === table ||
        path.includes(fk.child) ||
        fk.action === "n" ||
        fk.action === "d"
      )
        continue;
      await visit(fk.child, `${qi(fk.col)} IN (SELECT ${qi(fk.pcol)} FROM ${qi(table)} WHERE ${where})`, [
        ...path,
        fk.child,
      ]);
    }
    if (table === "organizations") return;
    const r = await tx.execute(sql.raw(`DELETE FROM ${qi(table)} WHERE ${where}`));
    counts.set(table, (counts.get(table) ?? 0) + (r.rowCount ?? 0));
  }
  await visit("organizations", `id = '${orgId}'::uuid`, ["organizations"]);
  // Factures et mandats d'abonnement gardés (obligation légale) : détachés, le compte n'existe plus. Le planificateur ferme
  // alors le mandat, et l'Admin dit « Ancien compte » (C14-158).
  for (const t of [schema.billingInvoices, schema.billingMandates])
    await tx.update(t).set({ organizationId: null }).where(eq(t.organizationId, orgId));
  // En dernier : la base note aussi les effacements ci-dessus, et ces témoins n'ont pas de lien vers l'organisation.
  await tx.delete(schema.changeMarks).where(eq(schema.changeMarks.organizationId, orgId));
  await tx.execute(sql`SELECT set_config('altair.purge_organization', '', true)`);
  return counts;
}

const ERASE_TRIES = 4;
/** Clé étrangère refusée ou verrous croisés : quelqu'un écrivait dans les données qu'on efface. */
const WRITTEN_MEANWHILE = ["23503", "40P01"];

/**
 * Deuxième passage après un effacement (C14-149) : une écriture partie juste avant et validée juste après laissait une ligne
 * (un client de réservation, par exemple) pour toujours. Le planificateur repasse pendant les trois heures qui suivent.
 */
export async function purgeLeftovers(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const O = schema.organizations;
  return withoutTenant(async () => {
    const recent = await dbx
      .select({ id: O.id })
      .from(O)
      .where(and(gt(O.deletedAt, new Date(now.getTime() - 3 * 3_600_000)), eq(O.isTest, false)));
    let rows = 0;
    for (const { id } of recent) {
      const counts = await dbx.transaction((tx) => purgeOrganizationData(tx, id));
      rows += [...counts.values()].reduce((s, n) => s + n, 0);
    }
    return rows;
  });
}

/**
 * Supprime un client (audit admin AA-03, v0.602) : comme une fermeture demandée par le propriétaire, l'effacement est
 * PROGRAMMÉ à J+30 (runAccountClosures) et annulable jusque-là ; le client est suspendu tout de suite (plus personne ne s'y
 * connecte). Confirmation : nom exact du client retapé (et code à 6 chiffres, vérifié par l'action).
 */
async function deleteClientUnscoped(
  adminUserId: string,
  input: { organizationId: string; confirmName: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
  now = new Date(),
) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    const org = await loadOrg(tx, input.organizationId, true);
    if (!memeNom(input.confirmName, org.name))
      throw new PlatformActionError("Le nom retapé ne correspond pas : rien n'a été supprimé.");
    if (org.isTest) throw new PlatformActionError("Organisation de test : elle ne se supprime pas d'ici.");
    const [admin] = await tx
      .select({ id: schema.users.id })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(and(eq(schema.memberships.organizationId, org.id), eq(schema.users.platformAdmin, true)))
      .limit(1);
    if (admin) throw new PlatformActionError("Un administrateur ALTAIR en est membre : suppression refusée.");
    // Fermeture demandée par le restaurant pendant que cette page était ouverte : son compte resterait ouvert, et il pourrait
    // annuler, alors que l'écran promet le contraire. La suppression la remplace, à la date affichée (C14-089).
    const byClient = await requestedByClient(tx, org);
    if (org.closureRequestedAt && !byClient)
      return {
        eraseOn: new Date(org.closureRequestedAt.getTime() + CLIENT_DELETE_DAYS * 86_400_000),
        alreadyPlanned: true,
      };
    const eraseOn = new Date(now.getTime() + CLIENT_DELETE_DAYS * 86_400_000);
    await tx
      .update(schema.organizations)
      .set({ closureRequestedAt: now, closureRequestedBy: adminUserId, suspendedAt: org.suspendedAt ?? now })
      .where(eq(schema.organizations.id, org.id));
    // Plus personne n'y travaille pendant les 30 jours : sessions ouvertes sur ce client fermées.
    await tx.delete(schema.sessions).where(eq(schema.sessions.organizationId, org.id));
    await writeAudit(tx, {
      organizationId: org.id,
      userId: adminUserId,
      action: "platform.client_delete_planned",
      entityType: "organization",
      entityId: org.id,
      before: { name: org.name, suspendedAt: org.suspendedAt?.toISOString() ?? null, byClient },
      after: { eraseOn: eraseOn.toISOString(), suspendedAt: (org.suspendedAt ?? now).toISOString() },
      ip: meta.ip,
    });
    return { eraseOn, alreadyPlanned: false };
  });
}

/**
 * Efface un client tout de suite et sans retour (demande de Jonas, 25/12/2026) : mêmes gardes et même effacement que le 31e
 * jour, sans l'attendre. Vaut aussi pour une suppression déjà prévue, par l'administration ou par le restaurant. Confirmation :
 * nom exact retapé et code à 6 chiffres (vérifié par l'action) ; la trace reste au journal avec l'auteur.
 */
async function deleteClientNowUnscoped(
  adminUserId: string,
  input: { organizationId: string; confirmName: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  const erase = () =>
    dbx.transaction(async (tx) => {
      const org = await loadOrg(tx, input.organizationId, true);
      if (!memeNom(input.confirmName, org.name))
        throw new PlatformActionError("Le nom retapé ne correspond pas : rien n'a été supprimé.");
      const erased = await eraseOrganization(tx, org, {
        userId: adminUserId,
        action: "platform.client_delete",
        ip: meta.ip,
      });
      return { ...erased, organizationId: org.id };
    });
  // Restaurant en plein service : une vente ou un relevé enregistré pendant l'effacement l'annule en entier. On recommence.
  let done: Awaited<ReturnType<typeof erase>> | undefined;
  for (let left = ERASE_TRIES; !done; left--)
    try {
      done = await erase();
    } catch (e) {
      if (left <= 1 || !hasPgCode(e, WRITTEN_MEANWHILE)) throw e;
    }
  await retirerAccesGoogle(done.googleAccess, dbx);
  await closeGoogleCards({ organizationId: done.organizationId, userId: adminUserId }, done.googleCards, dbx);
  return { rows: done.rows, accountsAnonymized: done.accountsAnonymized };
}

/**
 * Annule un effacement programmé (rien n'a été effacé). Un client suspendu le reste : « Réactiver » le rouvre. `byClient` : la
 * demande venait du restaurant, l'administration l'annule à sa place.
 */
async function cancelClientDeletionUnscoped(
  adminUserId: string,
  organizationId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  return dbx.transaction(async (tx) => {
    const org = await loadOrg(tx, organizationId, true);
    if (!org.closureRequestedAt) return { cancelled: false, suspended: !!org.suspendedAt };
    const byClient = await requestedByClient(tx, org);
    await tx
      .update(schema.organizations)
      .set({ closureRequestedAt: null, closureRequestedBy: null })
      .where(eq(schema.organizations.id, org.id));
    await writeAudit(tx, {
      organizationId: org.id,
      userId: adminUserId,
      action: "platform.client_delete_cancel",
      entityType: "organization",
      entityId: org.id,
      before: { requestedAt: org.closureRequestedAt.toISOString(), byClient },
      ip: meta.ip,
    });
    // Les propriétaires avaient reçu « vos données seront effacées le… » (C16-310). Compte suspendu : rien ne part.
    if (byClient && !org.suspendedAt)
      await noticeOwners(tx, org.id, {
        kind: "fermeture_annulee",
        title: "Fermeture du compte annulée",
        body: `L'équipe ALTAIR l'a annulée : « ${org.name} » reste ouvert, rien n'est effacé. Si ce n'était pas voulu, demandez à nouveau la fermeture dans Mon compte › Fermer le compte du restaurant.`,
        href: "/administration/fermer",
      });
    return { cancelled: true, suspended: !!org.suspendedAt };
  });
}

/** Délai avant l'effacement d'un client supprimé depuis l'administration (le même que la fermeture par le propriétaire). */
export const CLIENT_DELETE_DAYS = 30;

/**
 * Efface une organisation (À APPELER DANS UNE TRANSACTION, ligne verrouillée) : toutes ses données, puis les comptes sans
 * autre société anonymisés, les sessions fermées et l'organisation marquée supprimée. Partagé par la suppression depuis la
 * plateforme et par la fermeture demandée par le propriétaire (account-closure.ts, AUTONOMIE-004).
 */
export async function eraseOrganization(
  tx: Tx,
  org: typeof schema.organizations.$inferSelect,
  actor: { userId: string | null; action: string; ip: string | null },
) {
  if (org.isTest) throw new PlatformActionError("Organisation de test : elle ne se supprime pas d'ici.");
  const members = await tx
    .select({ userId: schema.memberships.userId, platformAdmin: schema.users.platformAdmin })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.organizationId, org.id));
  if (members.some((m) => m.platformAdmin))
    throw new PlatformActionError("Un administrateur ALTAIR en est membre : suppression refusée.");
  const memberIds = members.map((m) => m.userId);
  // Comptes sans autre société : anonymisés et désactivés après la purge (adresse libérée pour une future inscription).
  const others = memberIds.length
    ? await tx
        .selectDistinct({ userId: schema.memberships.userId })
        .from(schema.memberships)
        .where(and(inArray(schema.memberships.userId, memberIds), ne(schema.memberships.organizationId, org.id)))
    : [];
  const keep = new Set(others.map((o) => o.userId));
  const orphans = memberIds.filter((id) => !keep.has(id));

  const LC = schema.loyaltyCards;
  const googleCards = (
    await tx
      .select({ id: LC.id })
      .from(LC)
      .where(and(eq(LC.organizationId, org.id), isNotNull(LC.googleWalletAt)))
  ).map((c) => c.id);
  const googleAccess = await accesGoogleDe(tx, org.id);
  const counts = await purgeOrganizationData(tx, org.id);
  const now = new Date();
  // Gérant de groupe sans autre client : retiré aussi de ses groupes. Il y restait sous le nom « Compte supprimé » et
  // recevait encore un accès quand on ajoutait un établissement au groupe (C14-051).
  if (orphans.length)
    await tx
      .delete(schema.establishmentGroupManagers)
      .where(inArray(schema.establishmentGroupManagers.userId, orphans));
  // Membres retirés avant la fermeture : leur nom et leur adresse restaient pour toujours, sans aucun compte pour les effacer
  // (C07-056). Jamais une personne encore membre ou salariée ailleurs, ni un administrateur ALTAIR.
  const L = schema.auditLog,
    U = schema.users;
  const former = (
    await tx
      .select({ id: U.id })
      .from(U)
      .where(
        and(
          eq(U.platformAdmin, false),
          notLike(U.email, "%@altair.invalid"),
          sql`${U.id}::text in (select ${L.before}->>'userId' from ${L} where ${L.organizationId} = ${org.id} and ${L.action} = 'member.remove')`,
          sql`not exists (select 1 from ${schema.memberships} m where m.user_id = ${U.id})`,
          sql`not exists (select 1 from ${schema.employees} e where e.user_id = ${U.id})`,
        ),
      )
  ).map((u) => u.id);
  orphans.push(...former.filter((id) => !orphans.includes(id)));
  await anonymizeAccounts(tx, orphans, now);
  // Prénoms des salariés sur les comptes de tablette : sans rattachement, ils restaient pour toujours (C14-129).
  await forgetTabletPeople(tx, org.id);
  await tx.delete(schema.sessions).where(eq(schema.sessions.organizationId, org.id));
  await tx
    .update(schema.organizations)
    .set({ deletedAt: now, suspendedAt: org.suspendedAt ?? now })
    .where(eq(schema.organizations.id, org.id));
  const rows = [...counts.values()].reduce((s, n) => s + n, 0);
  // Après la purge, l'auteur n'existe peut-être plus (compte anonymisé) : son identifiant reste valable, la ligne users est gardée.
  await writeAudit(tx, {
    organizationId: org.id,
    userId: actor.userId,
    action: actor.action,
    entityType: "organization",
    entityId: org.id,
    before: { name: org.name },
    after: { deletedAt: now.toISOString(), rows, accountsAnonymized: orphans.length },
    ip: actor.ip,
  });
  // À faire chez Google une fois la transaction terminée : cartes à désactiver (`closeGoogleCards`, C21-127), accès à retirer
  // (`retirerAccesGoogle`, C13-192).
  return { rows, accountsAnonymized: orphans.length, googleCards, googleAccess };
}

/** Renomme un client (nom affiché partout : menu, profil, documents). L'adresse interne (slug) ne change pas. */
async function renameClientUnscoped(
  adminUserId: string,
  input: { organizationId: string; name: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  const name = uneLigne(input.name);
  if (name.length < 2 || name.length > 80) throw new PlatformActionError("Le nom doit faire entre 2 et 80 caractères.");
  if (name === PURGED_SIGNUP_NAME) throw new PlatformActionError("Ce nom est réservé : choisissez-en un autre.");
  return dbx.transaction(async (tx) => {
    const org = await loadOrg(tx, input.organizationId, true);
    if (org.name === name) return { changed: false };
    await tx.update(schema.organizations).set({ name }).where(eq(schema.organizations.id, org.id));
    await writeAudit(tx, {
      organizationId: org.id,
      userId: adminUserId,
      action: "platform.client_rename",
      entityType: "organization",
      entityId: org.id,
      before: { name: org.name },
      after: { name },
      ip: meta.ip,
    });
    return { changed: true };
  });
}

/** Sans isolation (ADR-180) : liste de tous les clients pour le sélecteur de l'administrateur. */
export const listSwitchTargets = (...a: Parameters<typeof listSwitchTargetsUnscoped>) =>
  withoutTenant(() => listSwitchTargetsUnscoped(...a));
/** Sans isolation (ADR-180) : renommage d'une organisation par la plateforme. */
export const renameClient = (...a: Parameters<typeof renameClientUnscoped>) =>
  withoutTenant(() => renameClientUnscoped(...a));
/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const assistanceHistory = (...a: Parameters<typeof assistanceHistoryUnscoped>) =>
  withoutTenant(() => assistanceHistoryUnscoped(...a));
export const getPlatformClient = (...a: Parameters<typeof getPlatformClientUnscoped>) =>
  withoutTenant(() => getPlatformClientUnscoped(...a));
/** Sans isolation (ADR-180) : la session d'assistance est créée pour une autre organisation que celle de l'administrateur. */
export const startAssistance = (...a: Parameters<typeof startAssistanceUnscoped>) =>
  withoutTenant(() => startAssistanceUnscoped(...a));
/** Sans isolation (ADR-180) : la fin d'assistance est journalisée dans l'organisation du client. */
export const endAssistance = (...a: Parameters<typeof endAssistanceUnscoped>) =>
  withoutTenant(() => endAssistanceUnscoped(...a));
/** Sans isolation (ADR-180) : lecture d'une autre organisation par la plateforme. */
export const clientDeletionPreview = (...a: Parameters<typeof clientDeletionPreviewUnscoped>) =>
  withoutTenant(() => clientDeletionPreviewUnscoped(...a));
/** Sans isolation (ADR-180) : effacement de toutes les lignes d'une autre organisation. */
export const cancelClientDeletion = (...a: Parameters<typeof cancelClientDeletionUnscoped>) =>
  withoutTenant(() => cancelClientDeletionUnscoped(...a));
export const deleteClient = (...a: Parameters<typeof deleteClientUnscoped>) =>
  withoutTenant(() => deleteClientUnscoped(...a));
/** Sans isolation (ADR-180) : effacement immédiat de toutes les lignes d'une autre organisation. */
export const deleteClientNow = (...a: Parameters<typeof deleteClientNowUnscoped>) =>
  withoutTenant(() => deleteClientNowUnscoped(...a));

/* ──────────────── Type de restaurant (déplacé des fonds d'affiche en v0.523) ──────────────── */

async function setEstablishmentStyleUnscoped(
  adminUserId: string,
  input: { establishmentId: string; style: string },
  meta: { ip: string | null } = { ip: null },
  dbx: DB = defaultDb,
) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!UUID.test(input.establishmentId))
    throw new PlatformActionError("Établissement introuvable.", { code: "introuvable" });
  const style = validRestaurantStyle(input.style);
  if (style === false) throw new PlatformActionError("Type de restaurant inconnu.");
  const E = schema.establishments;
  const [e] = await dbx
    .select({ id: E.id, org: E.organizationId, style: E.restaurantStyle })
    .from(E)
    .where(eq(E.id, input.establishmentId));
  if (!e) throw new PlatformActionError("Établissement introuvable.", { code: "introuvable" });
  if (e.style === style) return;
  await dbx.transaction(async (tx) => {
    await tx.update(E).set({ restaurantStyle: style }).where(eq(E.id, e.id));
    await writeAudit(tx, {
      organizationId: e.org,
      userId: adminUserId,
      action: "platform.establishment_style",
      entityType: "establishment",
      entityId: e.id,
      before: { style: e.style },
      after: { style },
      ip: meta.ip,
    });
  });
}
/** Sans isolation (ADR-180) : établissement d'une autre organisation, choisi par l'administration ALTAIR. */
export const setEstablishmentStyle = (...a: Parameters<typeof setEstablishmentStyleUnscoped>) =>
  withoutTenant(() => setEstablishmentStyleUnscoped(...a));

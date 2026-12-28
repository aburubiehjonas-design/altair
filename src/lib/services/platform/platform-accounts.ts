/**
 * Admin ALTAIR › Clients › Comptes (audit 360° chantier 14, v0.901) : retrouver la personne qui appelle, quel que soit son
 * restaurant, et l'aider à se connecter sans ouvrir son compte.
 * - Recherche par nom, e-mail, nom d'utilisateur ou restaurant. Informations de compte seulement (nom, e-mail, rôle, dernière
 *   connexion, blocage) : jamais une donnée du restaurant, jamais un mot de passe.
 * - Débloquer : remet à zéro les essais ratés du compte. Le mot de passe et la double authentification ne changent pas.
 * - Lien de nouveau mot de passe : la même demande que « Mot de passe oublié », envoyée à la personne elle-même. Le lien
 *   n'est jamais montré à l'administrateur.
 * - Refusé sur un compte d'administrateur ALTAIR. Chaque geste est écrit au journal du restaurant.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { modulesDeRetour } from "@/lib/services/account/module-packs";
import { tablesAVenir } from "@/lib/services/reservations/a-venir";
import { uneLigne } from "@/lib/platform/texte";
import { and, desc, eq, exists, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { contient } from "@/lib/db/contient";
import { withoutTenant } from "@/lib/db/tenant";
import {
  accountLocks,
  clearAccountFailures,
  debloquerReseaux,
  refusParReseau,
  type AccountLock,
} from "@/lib/services/core/auth";
import { writeAudit } from "@/lib/services/core/audit";
import { replaceEmailByAltair } from "@/lib/services/account/account";
import { resendVerificationByAltair } from "@/lib/services/account/signup";
import { RESET_MAX_PER_HOUR, requestPasswordReset } from "@/lib/services/account/password-reset";
import { PACK_CODES, isPackCode, normalizePacks, type PackCode } from "@/lib/modules/packs";
import { personOf, tabletPeopleJoin } from "@/lib/services/account/tablet-people";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { adressesRefusees } from "@/lib/services/platform/adresses-refusees";
import { listRequests } from "@/lib/services/platform/platform-feedback";
import { loadOrg } from "@/lib/services/platform/platform-admin";
import { moduleOfAction, usageReel, type DataRoomModule } from "@/lib/services/platform/data-room";

type Meta = { ip: string | null; userAgent?: string | null };

export const ACCOUNTS_PER_PAGE = 25;
export const ACCOUNT_FILTERS = [
  { key: "tous", label: "Tous" },
  { key: "bloques", label: "Connexion bloquée" },
  { key: "non-confirmes", label: "Adresse non confirmée" },
  { key: "refuses", label: "E-mails refusés" },
  { key: "jamais", label: "Jamais connectés" },
  { key: "desactives", label: "Désactivés" },
] as const;
export type AccountFilter = (typeof ACCOUNT_FILTERS)[number]["key"];
export const parseAccountFilter = (v: string | undefined): AccountFilter =>
  ACCOUNT_FILTERS.some((f) => f.key === v) ? (v as AccountFilter) : "tous";

export type PlatformAccount = {
  id: string;
  displayName: string;
  email: string;
  /** Nom d'utilisateur, s'il y en a un : la recherche le trouve, l'écran le montre. */
  username: string | null;
  lastLoginAt: Date | null;
  disabled: boolean;
  platformAdmin: boolean;
  /** Inscription dont le lien de confirmation n'a pas été ouvert : connexion refusée, compte effacé après 7 jours. */
  unconfirmed: boolean;
  /** Connexion bloquée en ce moment : trop d'essais ratés (« verrou »), compte visé depuis plusieurs endroits, ou Internet du lieu bloqué. */
  lock: AccountLock | null;
  /** Connexions ouvertes en ce moment (téléphones, ordinateurs), sans les assistances d'ALTAIR. */
  sessions: number;
  /** Dernier refus définitif de son adresse, si rien n'est arrivé depuis : ses liens et ses alertes se perdent. */
  mailRefusedAt: Date | null;
  restaurants: { id: string; name: string; role: string; suspended: boolean }[];
};

export async function searchAccounts(
  adminUserId: string,
  input: { q?: string; filter?: AccountFilter; page?: number },
  dbx: DB = defaultDb,
): Promise<{
  items: PlatformAccount[];
  /** Comptes de chaque filtre, pour la même recherche. */
  counts: Record<AccountFilter, number>;
  total: number;
  page: number;
  pages: number;
}> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const u = schema.users,
      m = schema.memberships,
      o = schema.organizations;
    const link = (extra?: SQL) =>
      dbx
        .select({ x: sql`1` })
        .from(m)
        .innerJoin(o, eq(o.id, m.organizationId))
        .where(and(eq(m.userId, u.id), isNull(o.deletedAt), eq(o.isDemo, false), extra));
    // Un compte effacé (anonymisé, plus aucun restaurant) n'est plus une personne à aider.
    const conds: SQL[] = [exists(link())];
    const q = uneLigne(input.q ?? "").slice(0, 100);
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
      conds.push(
        sql`(${contient(u.displayName, like)} OR ${contient(u.email, like)} OR ${contient(sql`coalesce(${u.username}, '')`, like)} OR ${exists(link(contient(o.name, like)))})`,
      );
    }
    const filter = input.filter ?? "tous";
    // Mêmes compteurs que la connexion. Le nombre d'essais du compte ne suffit pas : une connexion réussie sur un appareil
    // connu le remet à zéro alors que les autres appareils restent bloqués (C14-104).
    const active = await dbx
      .select({ id: u.id, email: u.email, username: u.username })
      .from(u)
      .where(isNull(u.disabledAt));
    const locked = [...(await accountLocks(active, dbx)).keys()];
    const refused = await adressesRefusees(dbx);
    const only: Record<AccountFilter, SQL> = {
      tous: sql`true`,
      bloques: locked.length ? inArray(u.id, locked) : sql`false`,
      "non-confirmes": sql`(${u.emailVerificationPending} AND ${u.disabledAt} IS NULL)`,
      refuses: refused.size
        ? sql`(${inArray(sql`lower(${u.email})`, [...refused.keys()])} AND ${u.disabledAt} IS NULL)`
        : sql`false`,
      jamais: sql`(${u.lastLoginAt} IS NULL AND ${u.disabledAt} IS NULL)`,
      desactives: sql`${u.disabledAt} IS NOT NULL`,
    };
    const base = and(...conds);
    const [c] = await dbx
      .select({
        tous: sql<number>`count(*)::int`,
        bloques: sql<number>`count(*) filter (where ${only.bloques})::int`,
        "non-confirmes": sql<number>`count(*) filter (where ${only["non-confirmes"]})::int`,
        refuses: sql<number>`count(*) filter (where ${only.refuses})::int`,
        jamais: sql<number>`count(*) filter (where ${only.jamais})::int`,
        desactives: sql<number>`count(*) filter (where ${only.desactives})::int`,
      })
      .from(u)
      .where(base);
    const counts = c as Record<AccountFilter, number>;
    const where = and(base, only[filter]);
    const total = counts[filter];
    const pages = Math.max(1, Math.ceil(total / ACCOUNTS_PER_PAGE));
    const page = Math.min(pages, Math.max(1, Math.trunc(input.page ?? 1) || 1));
    const users = await dbx
      .select({
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        username: u.username,
        lastLoginAt: u.lastLoginAt,
        disabledAt: u.disabledAt,
        platformAdmin: u.platformAdmin,
        unconfirmed: u.emailVerificationPending,
      })
      .from(u)
      .where(where)
      .orderBy(sql`${u.lastLoginAt} DESC NULLS LAST`, u.id)
      .limit(ACCOUNTS_PER_PAGE)
      .offset((page - 1) * ACCOUNTS_PER_PAGE);
    if (!users.length) return { items: [], counts, total, page, pages };
    const [links, locks, open] = await Promise.all([
      dbx
        .select({ userId: m.userId, id: o.id, name: o.name, role: m.role, suspendedAt: o.suspendedAt })
        .from(m)
        .innerJoin(o, eq(o.id, m.organizationId))
        .where(
          and(
            inArray(
              m.userId,
              users.map((x) => x.id),
            ),
            isNull(o.deletedAt),
          ),
        )
        .orderBy(o.name)
        .then((l) => rangerParNom(l, (x) => x.name)),
      accountLocks(users, dbx),
      dbx
        .select({ userId: S.userId, n: sql<number>`count(*)::int` })
        .from(S)
        .where(
          and(
            inArray(
              S.userId,
              users.map((x) => x.id),
            ),
            isNull(S.impersonatorUserId),
            gt(S.expiresAt, new Date()),
          ),
        )
        .groupBy(S.userId),
    ]);
    return {
      items: users.map((x) => ({
        id: x.id,
        displayName: x.displayName,
        email: x.email,
        username: x.username,
        lastLoginAt: x.lastLoginAt,
        disabled: !!x.disabledAt,
        platformAdmin: x.platformAdmin,
        unconfirmed: x.unconfirmed && !x.disabledAt,
        lock: locks.get(x.id) ?? null,
        mailRefusedAt: x.disabledAt ? null : (refused.get(x.email.toLowerCase()) ?? null),
        sessions: open.find((s) => s.userId === x.id)?.n ?? 0,
        restaurants: links
          .filter((l) => l.userId === x.id)
          .map((l) => ({ id: l.id, name: l.name, role: l.role, suspended: !!l.suspendedAt })),
      })),
      counts,
      total,
      page,
      pages,
    };
  });
}

/** Connexions de la personne : une assistance ouverte par ALTAIR sur son compte n'en est pas une. */
const S = schema.sessions;

/** Compte à aider, et le restaurant au journal duquel le geste est écrit (le premier rejoint). */
async function helpTarget(dbx: DB, userId: string) {
  if (!z.string().uuid().safeParse(userId).success)
    throw new PlatformActionError("Compte introuvable.", { code: "introuvable" });
  const u = schema.users,
    m = schema.memberships,
    o = schema.organizations;
  const [row] = await dbx
    .select({
      id: u.id,
      email: u.email,
      username: u.username,
      disabledAt: u.disabledAt,
      lastLoginAt: u.lastLoginAt,
      platformAdmin: u.platformAdmin,
      unconfirmed: u.emailVerificationPending,
      organizationId: m.organizationId,
    })
    .from(u)
    .innerJoin(m, eq(m.userId, u.id))
    .innerJoin(o, eq(o.id, m.organizationId))
    // Un client supprimé garde ses rattachements : le geste s'écrivait à son journal, pas à celui du restaurant ouvert (C14-055).
    .where(and(eq(u.id, userId), isNull(o.deletedAt), eq(o.isDemo, false)))
    .orderBy(m.createdAt)
    .limit(1);
  if (!row) throw new PlatformActionError("Compte introuvable.", { code: "introuvable" });
  if (row.platformAdmin) throw new PlatformActionError("Un compte d'administrateur ALTAIR ne se dépanne pas d'ici.");
  if (row.disabledAt) throw new PlatformActionError("Ce compte est désactivé par son restaurant : rien n'a été fait.");
  return row;
}

/** Remet à zéro les essais ratés : la personne peut réessayer tout de suite avec son mot de passe habituel. */
export async function unlockAccount(
  adminUserId: string,
  userId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ wasLocked: boolean }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const t = await helpTarget(dbx, userId);
    const lock = (await accountLocks([t], dbx)).get(t.id) ?? null;
    if (!lock) return { wasLocked: false };
    const reseaux = (await refusParReseau([t.id], dbx)).get(t.id) ?? [];
    await dbx.transaction(async (tx) => {
      await clearAccountFailures(t.id, tx, [t.email, t.username]);
      await debloquerReseaux(reseaux, tx);
      await tx.update(schema.users).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(schema.users.id, t.id));
      await writeAudit(tx, {
        organizationId: t.organizationId,
        userId: adminUserId,
        action: "platform.account_unlock",
        entityType: "user",
        entityId: t.id,
        before: { blocage: lock },
        after: { blocage: null },
        ip: meta.ip,
      });
    });
    return { wasLocked: true };
  });
}

/**
 * Téléphone perdu ou volé (C14-257) : ferme toutes les connexions de la personne et arrête les notifications sur ses
 * appareils. Son mot de passe ne change pas : elle se reconnecte là où elle veut. Une assistance ouverte par ALTAIR sur ce
 * compte reste ouverte. Renvoie le nombre de connexions fermées.
 */
export async function closeAccountSessions(
  adminUserId: string,
  userId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ closed: number }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const t = await helpTarget(dbx, userId);
    return dbx.transaction(async (tx) => {
      const gone = await tx
        .delete(S)
        .where(and(eq(S.userId, t.id), isNull(S.impersonatorUserId)))
        .returning({ expiresAt: S.expiresAt });
      const push = await tx
        .delete(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.userId, t.id))
        .returning({ id: schema.pushSubscriptions.id });
      const closed = gone.filter((x) => x.expiresAt > new Date()).length;
      if (closed || push.length)
        await writeAudit(tx, {
          organizationId: t.organizationId,
          userId: adminUserId,
          action: "platform.account_sessions_closed",
          entityType: "user",
          entityId: t.id,
          after: { closed, notifications: push.length },
          ip: meta.ip,
        });
      return { closed };
    });
  });
}

/**
 * Corrige l'e-mail de connexion d'une personne (C14-261) : mal tapé à l'inscription, ou boîte qu'elle n'a plus. Motif
 * obligatoire, ancienne adresse prévenue. Inscription jamais confirmée : le lien de confirmation part à la nouvelle adresse
 * (`confirmation` dit s'il est parti). Renvoie la nouvelle adresse et la boîte à relever.
 */
export async function correctAccountEmail(
  adminUserId: string,
  userId: string,
  input: { email: string; reason: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ email: string; mailOrganizationId: string | null; confirmation: boolean | null }> {
  await assertPlatformAdmin(adminUserId, dbx);
  const reason = uneLigne(input.reason).slice(0, 200);
  if (reason.length < 5) throw new PlatformActionError("Dites qui l'a demandé et comment (5 caractères au moins).");
  return withoutTenant(async () => {
    const t = await helpTarget(dbx, userId);
    const r = await replaceEmailByAltair(t, { email: input.email, reason, adminUserId, ip: meta.ip }, dbx);
    if (!t.unconfirmed) return { ...r, confirmation: null };
    const c = await resendVerificationByAltair(adminUserId, t.id, meta, dbx);
    return { email: r.email, mailOrganizationId: c.mailOrganizationId, confirmation: c.sent };
  });
}

/** Pourquoi aucun lien n'est parti : l'écran dit quoi faire au lieu de lister des causes possibles (C14-283). */
export type LienNonParti = "suspendu" | "jamais" | "limite" | "boite";

async function pourquoiAucunLien(t: { id: string; lastLoginAt: Date | null }, dbx: DB): Promise<LienNonParti> {
  const [ouvert] = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(
      and(
        eq(schema.memberships.userId, t.id),
        isNull(schema.organizations.deletedAt),
        isNull(schema.organizations.suspendedAt),
      ),
    )
    .limit(1);
  if (!ouvert) return "suspendu";
  const [recent] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.accountInvites)
    .where(
      and(
        eq(schema.accountInvites.userId, t.id),
        eq(schema.accountInvites.purpose, "reset"),
        gt(schema.accountInvites.createdAt, new Date(Date.now() - 3_600_000)),
      ),
    );
  if ((recent?.n ?? 0) >= RESET_MAX_PER_HOUR) return "limite";
  return t.lastLoginAt ? "boite" : "jamais";
}

/** Envoie à la personne le lien « nouveau mot de passe » (valable 1 heure). Renvoie la boîte à relever, ou pourquoi rien n'est parti. */
export async function sendAccountResetLink(
  adminUserId: string,
  userId: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ sent: true; mailOrganizationId?: string } | { sent: false; pourquoi: LienNonParti }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const t = await helpTarget(dbx, userId);
    // Sans l'adresse IP de l'administrateur : bloquée par d'autres (il appelle depuis un restaurant), elle arrêtait l'envoi.
    const r = await requestPasswordReset(t.email, { ip: null, userAgent: meta.userAgent ?? null }, dbx);
    await writeAudit(dbx, {
      organizationId: t.organizationId,
      userId: adminUserId,
      action: "platform.account_reset_link",
      entityType: "user",
      entityId: t.id,
      after: { emailed: r.sent },
      ip: meta.ip,
    });
    return r.sent
      ? { sent: true, mailOrganizationId: r.organizationId }
      : { sent: false, pourquoi: await pourquoiAucunLien(t, dbx) };
  });
}

/**
 * Modules d'un client, choisis par l'administration (au téléphone, le restaurant demande d'ajouter un module). Rien n'est
 * effacé : un module retiré est masqué, ses données reviennent si on le remet. Au moins un module. `seen` : ses modules à
 * l'ouverture de la page. Seuls les changements faits sur cette page s'appliquent : un module ajouté entre-temps par le
 * restaurant était retiré sans un mot (C14-088).
 */
export async function setClientModules(
  adminUserId: string,
  organizationId: string,
  packs: readonly string[],
  meta: Meta & { seen?: readonly string[] } = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ packs: PackCode[]; changed: boolean }> {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!packs.length || packs.some((p) => !isPackCode(p)))
    throw new PlatformActionError("Gardez au moins un module : pour fermer l'accès, utilisez « Suspendre ».");
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const org = await loadOrg(tx, organizationId, true);
      const before = normalizePacks(org.modulePacks);
      const { seen } = meta;
      const next = PACK_CODES.filter((c) =>
        seen && seen.includes(c) === packs.includes(c) ? before.includes(c) : packs.includes(c),
      );
      if (!next.length)
        throw new PlatformActionError(
          "Ce client a changé ses modules entre-temps : rechargez la page, puis recommencez.",
        );
      if (before.join() === next.join()) return { packs: next, changed: false };
      await tx
        .update(schema.organizations)
        .set({ modulePacks: [...next], modulesChosenAt: org.modulesChosenAt ?? new Date() })
        .where(eq(schema.organizations.id, org.id));
      await modulesDeRetour(tx, org.id, before, next);
      await writeAudit(tx, {
        organizationId: org.id,
        userId: adminUserId,
        action: "platform.module_packs",
        entityType: "organization",
        entityId: org.id,
        before: { packs: before },
        after: { packs: next },
        ip: meta.ip,
      });
      return { packs: next, changed: true };
    }),
  );
}

export type ClientUsage = {
  /** Dernière action enregistrée par le restaurant (hors connexion, automatismes et assistance), toutes dates. */
  lastActionAt: Date | null;
  people30: number;
  actions30: number;
  modules: { module: DataRoomModule; actions: number }[];
  /** Demandes envoyées à ALTAIR. */
  requests: { total: number; waiting: number };
  /** Tables déjà réservées, d'aujourd'hui à plus tard : à dire avant de masquer Marketing, suspendre ou effacer (C14-276). */
  upcomingTables: number;
};

/** Tables à venir d'un client, pour la page qui le supprime. */
export async function clientUpcomingTables(adminUserId: string, organizationId: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(() => tablesAVenir(organizationId, null, new Date(), dbx));
}

/** Usage d'un client sur 30 jours : combien de personnes et d'actions par module, jamais leur contenu. */
export async function clientUsage(
  adminUserId: string,
  organizationId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ClientUsage> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const org = await loadOrg(dbx, organizationId);
    const l = schema.auditLog;
    const real = and(eq(l.organizationId, org.id), usageReel("audit_log"));
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const [[last], families, [people], req, upcomingTables] = await Promise.all([
      dbx.select({ at: l.createdAt }).from(l).where(real).orderBy(desc(l.createdAt)).limit(1),
      dbx
        .select({ action: l.action, n: sql<number>`count(*)::int` })
        .from(l)
        .where(and(real, sql`${l.createdAt} > ${since}`))
        .groupBy(l.action),
      dbx
        .execute(
          sql`SELECT count(DISTINCT ${personOf("audit_log")})::int AS n FROM audit_log ${tabletPeopleJoin("audit_log")}
            WHERE ${real} AND ${l.createdAt} > ${since}`,
        )
        .then((r) => r.rows as { n: number }[]),
      listRequests(adminUserId, { filter: "toutes", organizationId: org.id }, dbx),
      tablesAVenir(org.id, null, now, dbx),
    ]);
    const by = new Map<DataRoomModule, number>();
    for (const r of families) {
      const mod = moduleOfAction(r.action);
      by.set(mod, (by.get(mod) ?? 0) + r.n);
    }
    return {
      lastActionAt: last?.at ?? null,
      people30: people?.n ?? 0,
      actions30: families.reduce((n, r) => n + r.n, 0),
      modules: [...by].map(([module, actions]) => ({ module, actions })).sort((a, b) => b.actions - a.actions),
      requests: { total: req.counts.toutes, waiting: req.counts["a-traiter"] },
      upcomingTables,
    };
  });
}

/**
 * Mon compte (audit 360° du 23/12/2026) : ce que chacun fait sur son propre compte, quel que soit son rôle.
 * Nom affiché, copie de ses données (RGPD art. 15 et 20) et suppression du compte (art. 17).
 * Le mot de passe et l'identifiant sont dans account.ts, les appareils dans connected-devices.ts. Rien ici ne se fait pendant une assistance ALTAIR.
 */
import { pairedBy } from "@/lib/services/account/tablets";
import { and, asc, desc, eq, gt, isNotNull, isNull, ne, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { userColumns } from "@/lib/db/user-columns";
import { withoutTenant } from "@/lib/db/tenant";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { CATEGORIES, CHANNELS } from "@/lib/notify/catalog";
import { LEAVE_PREF, NIGHT_PREF, SHIFT_PREF } from "@/lib/notify/priority";
import { MODULES } from "@/lib/modules/registry";
import { describeAction } from "@/lib/compliance/journal-labels";
import { connu } from "@/lib/format/dictionnaire";
import { SENSITIVE_AREAS } from "@/lib/services/compliance/sensitive-views";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { AccountError, exigerInchange, loadUser, requireCurrentPassword } from "@/lib/services/account/account";
import { anonymizeAccounts } from "@/lib/services/account/account-erasure";
import { deviceLabel } from "@/lib/services/account/login-devices";

type Meta = { ip: string | null };
const S = schema.sessions;
const notAssisting = () => assertNotAssistance((m) => new AccountError(m));

export type AccountOverview = {
  /** Le compte est celui d'un salarié : son nom vient de sa fiche. */
  employee: boolean;
  /** Pourquoi le compte ne se supprime pas ici, ou null. */
  deletion: "possible" | "proprietaire" | "plateforme";
};

export async function accountOverview(userId: string, dbx: DB = defaultDb): Promise<AccountOverview> {
  return withoutTenant(async () => {
    const [fiche, roles, [u]] = await Promise.all([
      dbx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.userId, userId))
        .limit(1),
      dbx
        .select({ role: schema.memberships.role })
        .from(schema.memberships)
        .where(eq(schema.memberships.userId, userId)),
      dbx
        .select({ admin: schema.users.platformAdmin, purchasing: schema.users.platformPurchasing })
        .from(schema.users)
        .where(eq(schema.users.id, userId)),
    ]);
    return {
      employee: fiche.length > 0,
      deletion:
        u?.admin || u?.purchasing ? "plateforme" : roles.some((r) => r.role === "owner") ? "proprietaire" : "possible",
    };
  });
}

/** Nom affiché dans ALTAIR (menu, journal, documents). Celui d'un salarié vient de sa fiche : il y demande la correction. */
export async function renameAccount(
  userId: string,
  input: { name: string },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<void> {
  notAssisting();
  const name = input.name
    .normalize("NFC")
    // Les liants des émojis et du persan (U+200C, U+200D) restent, comme dans tous les autres champs (C11-136).
    .replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (name.length < 2 || name.length > 80) throw new AccountError("Votre nom doit faire entre 2 et 80 caractères.");
  if (!/\p{L}/u.test(name)) throw new AccountError("Votre nom doit contenir au moins une lettre.");
  await withoutTenant(async () => {
    const u = await loadUser(userId, dbx);
    if (u.displayName === name) throw new AccountError("Rien à changer : c'est déjà votre nom.");
    const [fiche] = await dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(eq(schema.employees.userId, userId))
      .limit(1);
    if (fiche)
      throw new AccountError("Votre nom vient de votre fiche salarié : demandez la correction à votre responsable.");
    await dbx.transaction(async (tx) => {
      await tx.update(schema.users).set({ displayName: name }).where(eq(schema.users.id, userId));
      // Une ligne par société : le responsable de chacune voit qui a changé de nom.
      const orgs = await tx
        .select({ id: schema.memberships.organizationId })
        .from(schema.memberships)
        .where(eq(schema.memberships.userId, userId));
      for (const o of orgs.length ? orgs : [{ id: null }])
        await writeAudit(tx, {
          organizationId: o.id,
          userId,
          action: "account.renamed",
          entityType: "user",
          entityId: userId,
          before: { name: u.displayName },
          after: { name },
          ip: meta.ip,
        });
    });
  });
}

/** Au plus, pour le journal comme pour les messages : les plus récents sont gardés et la copie le dit. */
const EXPORT_MAX = 20_000;
/** Avec l'année : la copie couvre plusieurs années (C18-041). */
const JOUR_HEURE = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  dateStyle: "short",
  timeStyle: "short",
});
/** Une cellule Excel s'arrête à 32 767 caractères : au-delà, le fichier s'ouvrirait avec une erreur. */
const CELLULE_MAX = 32_000;

/** Les mots des pages, pas ceux du code : « Planning, e-mail » et non « planning · email » (C18-069). */
function choixLisible(categorie: string, canal: string): string {
  if (categorie === NIGHT_PREF) return "La nuit, seulement les urgences";
  if (categorie === LEAVE_PREF) return "Pendant mes congés, seulement les urgences";
  if (categorie === SHIFT_PREF) return "Me rappeler mes services";
  const sujet = CATEGORIES.find((c) => c.code === categorie)?.label ?? "Sujet retiré";
  return `${sujet}, ${(CHANNELS.find((c) => c.code === canal)?.label ?? "autre").toLocaleLowerCase("fr").replace("altair", "ALTAIR")}`;
}

/** Copie lisible de ce qu'ALTAIR garde sur le compte et, pour un salarié, sur son travail (les données du restaurant ne sont pas les siennes). */
export async function exportMyAccount(
  userId: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<{ head: string[]; rows: (string | null)[][] }> {
  notAssisting();
  return withoutTenant(async () => {
    const [u] = await dbx.select(userColumns).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    if (!u) throw new AccountError("Compte introuvable ou désactivé.", { code: "introuvable" });
    const M = schema.memberships,
      K = schema.knownDevices,
      P = schema.pushSubscriptions,
      N = schema.notificationPreferences,
      L = schema.auditLog,
      F = schema.feedbackItems,
      C = schema.feedbackComments,
      A = schema.feedbackPulses,
      V = schema.sensitiveViews,
      T = schema.fileDownloads;
    // Chargé à la demande : l'assistant entier, pour une copie demandée rarement.
    const { copieConversations } = await import("@/lib/services/steering/ialtair-conversations");
    const { copieSalarie } = await import("@/lib/services/team/my-data-copy");
    const [members, sessions, devices, pushes, prefs, talks, logs, asks, replies, opinions, vues, fichiers, travail] =
      await Promise.all([
        dbx
          .select({ role: M.role, since: M.createdAt, org: schema.organizations.name })
          .from(M)
          .innerJoin(schema.organizations, eq(schema.organizations.id, M.organizationId))
          .where(eq(M.userId, userId))
          .orderBy(asc(M.createdAt)),
        dbx
          .select({ ua: S.userAgent, ip: S.ip, at: S.createdAt })
          .from(S)
          .where(and(eq(S.userId, userId), isNull(S.impersonatorUserId), gt(S.expiresAt, new Date())))
          .orderBy(desc(S.createdAt)),
        dbx.select().from(K).where(eq(K.userId, userId)).orderBy(desc(K.lastSeenAt)),
        dbx.select({ label: P.label, at: P.createdAt }).from(P).where(eq(P.userId, userId)).orderBy(desc(P.createdAt)),
        dbx
          .select({ category: N.category, channel: N.channel, enabled: N.enabled, org: schema.organizations.name })
          .from(N)
          .innerJoin(schema.organizations, eq(schema.organizations.id, N.organizationId))
          .where(eq(N.userId, userId))
          .orderBy(asc(schema.organizations.name), asc(N.category), asc(N.channel)),
        copieConversations(userId, EXPORT_MAX + 1, dbx),
        dbx
          .select({ action: L.action, at: L.createdAt, ip: L.ip, source: L.source })
          .from(L)
          .where(eq(L.userId, userId))
          .orderBy(desc(L.createdAt))
          .limit(EXPORT_MAX + 1),
        // Ce que la personne a écrit à l'équipe ALTAIR (C18-061) ; les réponses reçues ne sont pas ses données.
        dbx
          .select({ title: F.title, body: F.body, at: F.createdAt })
          .from(F)
          .where(eq(F.authorId, userId))
          .orderBy(desc(F.createdAt)),
        dbx
          .select({ title: F.title, body: C.body, at: C.createdAt })
          .from(C)
          .innerJoin(F, eq(F.id, C.feedbackId))
          .where(and(eq(C.userId, userId), eq(C.kind, "commentaire"), isNotNull(C.body)))
          .orderBy(desc(C.createdAt)),
        dbx
          .select({ module: A.module, answer: A.answer, comment: A.comment, at: A.createdAt })
          .from(A)
          .where(eq(A.userId, userId))
          .orderBy(desc(A.createdAt)),
        // Ce qu'ALTAIR note de ses consultations (C18-079), sans le nom des fichiers ni des fiches : ils peuvent nommer un collègue.
        dbx
          .select({ area: V.area, at: V.viewedAt, org: schema.organizations.name })
          .from(V)
          .innerJoin(schema.organizations, eq(schema.organizations.id, V.organizationId))
          .where(eq(V.userId, userId))
          .orderBy(desc(V.viewedAt))
          .limit(EXPORT_MAX + 1),
        dbx
          .select({ ip: T.ip, at: T.createdAt, org: schema.organizations.name })
          .from(T)
          .innerJoin(schema.organizations, eq(schema.organizations.id, T.organizationId))
          .where(eq(T.userId, userId))
          .orderBy(desc(T.createdAt))
          .limit(EXPORT_MAX + 1),
        copieSalarie(userId, EXPORT_MAX, (x) => JOUR_HEURE.format(x), dbx),
      ]);
    await writeAudit(dbx, {
      organizationId: null,
      userId,
      action: "account.data_exported",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    const d = (x: Date | null) => (x ? JOUR_HEURE.format(x) : null);
    // Une copie incomplète le dit (C18-040).
    const coupe = (rubrique: string, n: number, quoi: string) =>
      n > EXPORT_MAX
        ? [
            [
              rubrique,
              `Seuls les ${EXPORT_MAX.toLocaleString("fr-FR")} ${quoi} les plus récents sont repris`,
              null,
              null,
            ],
          ]
        : [];
    const rows: (string | null)[][] = [
      ["Compte", "Nom affiché", u.displayName, null],
      ["Compte", "E-mail", u.email, null],
      ["Compte", "Nom d'utilisateur", u.username ?? "Aucun", null],
      ["Compte", "Téléphone des notifications", u.notificationPhone ?? "Aucun", null],
      ["Compte", "Photo de profil", u.photoAt ? null : "Aucune", d(u.photoAt)],
      ["Compte", "Créé", null, d(u.createdAt)],
      ["Compte", "Mot de passe changé", u.passwordChangedAt ? null : "Jamais", d(u.passwordChangedAt)],
      ["Compte", "Dernière connexion", null, d(u.lastLoginAt)],
      ...travail,
      ...members.map((m) => ["Accès", m.org, ROLE_LABEL[m.role], d(m.since)]),
      ...sessions.map((x) => ["Connexion ouverte", deviceLabel(x.ua), x.ip, d(x.at)]),
      ...devices.map((x) => ["Appareil connu", x.label, x.lastIp, d(x.lastSeenAt)]),
      ...pushes.map((x) => ["Notifications sur appareil", x.label, null, d(x.at)]),
      ...prefs.map((x) => [
        "Choix de notification",
        choixLisible(x.category, x.channel),
        `${x.enabled ? "Oui" : "Non"} (${x.org})`,
        null,
      ]),
      ...talks
        .slice(0, EXPORT_MAX)
        .map((x) => ["Conversation avec IA.LTAIR", x.titre, x.texte && x.texte.slice(0, CELLULE_MAX), d(x.le)]),
      ...coupe("Conversation avec IA.LTAIR", talks.length, "messages"),
      ...asks.map((x) => ["Demande à ALTAIR", x.title, x.body && x.body.slice(0, CELLULE_MAX), d(x.at)]),
      ...replies.map((x) => ["Message sur une demande", x.title, x.body && x.body.slice(0, CELLULE_MAX), d(x.at)]),
      ...opinions.map((x) => [
        "Avis sur ALTAIR",
        MODULES.find((m) => m.slug === x.module)?.label ?? "Module retiré",
        [x.answer === "oui" ? "Oui" : "Non", x.comment].filter(Boolean).join(" : "),
        d(x.at),
      ]),
      // Fait par l'équipe ALTAIR pendant une assistance : ce n'est ni le geste ni l'adresse de la personne (C18-042).
      ...logs.slice(0, EXPORT_MAX).map((x) => {
        const aide = x.source === "assistance";
        const geste = describeAction(x.action).label;
        return ["Journal", aide ? `${geste} (fait par l'équipe ALTAIR)` : geste, aide ? null : x.ip, d(x.at)];
      }),
      ...coupe("Journal", logs.length, "gestes"),
      ...vues
        .slice(0, EXPORT_MAX)
        .map((x) => [
          "Page sensible ouverte",
          connu(SENSITIVE_AREAS, x.area) ? SENSITIVE_AREAS[x.area]! : "Page confidentielle",
          x.org,
          d(x.at),
        ]),
      ...coupe("Page sensible ouverte", vues.length, "consultations"),
      ...fichiers.slice(0, EXPORT_MAX).map((x) => ["Fichier téléchargé", x.org, x.ip, d(x.at)]),
      ...coupe("Fichier téléchargé", fichiers.length, "téléchargements"),
    ];
    return { head: ["Rubrique", "Élément", "Détail", "Date"], rows };
  });
}

/** Mot à taper pour supprimer son compte. */
export const DELETE_WORD = "SUPPRIMER";

/**
 * Supprime le compte de la personne connectée : accès retirés partout, e-mail, identifiant, mot de passe, téléphone et appareils
 * effacés, connexions fermées. Son nom reste sur ce qu'elle a déjà signé ou relevé (obligation de traçabilité du restaurant), et sa
 * fiche salarié reste chez l'employeur (durées légales). Refusé au propriétaire (il ferme le compte du restaurant ou transfère la
 * direction) et à l'équipe ALTAIR. Le propriétaire de chaque société est prévenu.
 */
export async function deleteMyAccount(
  userId: string,
  input: { password: string; confirm: string },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<{ mailOrganizationIds: string[] }> {
  notAssisting();
  if (input.confirm.trim().toUpperCase() !== DELETE_WORD)
    throw new AccountError(`Pour confirmer, tapez ${DELETE_WORD}. Rien n'a été supprimé.`);
  return withoutTenant(async () => {
    const u = await loadUser(userId, dbx);
    if (u.platformAdmin || u.platformPurchasing)
      throw new AccountError("Compte de l'équipe ALTAIR : il ne se supprime pas d'ici.");
    await requireCurrentPassword(u, input.password, dbx);
    return dbx.transaction(async (tx) => {
      await exigerInchange(tx, u);
      const M = schema.memberships;
      const mine = await tx
        .select({ id: M.id, org: M.organizationId, role: M.role })
        .from(M)
        .where(eq(M.userId, userId))
        .for("no key update");
      if (mine.some((m) => m.role === "owner"))
        throw new AccountError(
          "Vous êtes propriétaire : transférez d'abord la direction (Équipe et accès) ou fermez le compte du restaurant.",
        );
      const mailOrganizationIds: string[] = [];
      for (const m of mine) {
        const owners = await tx
          .select({ id: M.userId })
          .from(M)
          .where(and(eq(M.organizationId, m.org), or(eq(M.role, "owner"), eq(M.role, "admin")), ne(M.userId, userId)));
        // Ses tablettes s'arrêtent avec son compte (C07-036) : le responsable l'apprend ici, pas en plein service.
        const devices = (await pairedBy({ organizationId: m.org }, userId, tx as unknown as DB)).map((d) => d.name);
        const r = await dispatchNotification(
          tx,
          m.org,
          owners.map((o) => o.id),
          {
            category: "securite",
            kind: "compte_supprime",
            title: `${u.displayName} a supprimé son compte ALTAIR`,
            body:
              "Cette personne n'a plus accès à ALTAIR. Ses relevés, signatures et sa fiche salarié sont gardés." +
              (devices.length
                ? ` ${devices.length > 1 ? "Ces appareils qu'elle avait ajoutés se sont arrêtés" : "Cet appareil qu'elle avait ajouté s'est arrêté"} : ${devices.join(", ")}. Touchez « Remettre en service » dans Tablettes et téléphones du module, s'ils sont toujours au restaurant.`
                : ""),
            href: "/administration/membres",
          },
        );
        if (r.email) mailOrganizationIds.push(m.org);
        await writeAudit(tx, {
          organizationId: m.org,
          userId,
          action: "account.deleted",
          entityType: "user",
          entityId: userId,
          before: { role: m.role },
          ip: meta.ip,
        });
      }
      // Plus aucun restaurant : la suppression garde quand même sa trace (C18-047).
      if (!mine.length)
        await writeAudit(tx, {
          organizationId: null,
          userId,
          action: "account.deleted",
          entityType: "user",
          entityId: userId,
          ip: meta.ip,
        });
      await tx.delete(M).where(eq(M.userId, userId));
      await tx.delete(schema.establishmentGroupManagers).where(eq(schema.establishmentGroupManagers.userId, userId));
      await tx.delete(schema.notificationPreferences).where(eq(schema.notificationPreferences.userId, userId));
      await tx.delete(schema.notifications).where(eq(schema.notifications.userId, userId));
      await tx
        .update(schema.accountInvites)
        .set({ usedAt: new Date() })
        .where(and(eq(schema.accountInvites.userId, userId), isNull(schema.accountInvites.usedAt)));
      // La fiche salarié garde son lien : à la fin de sa conservation, le nom du compte est effacé avec elle (retention.ts).
      await anonymizeAccounts(tx, [userId], new Date(), { keepName: true });
      return { mailOrganizationIds };
    });
  });
}

/**
 * Mot de passe oublié.
 * - Demande publique par e-mail : réponse identique que le compte existe ou non (pas d'énumération), limitation par adresse IP
 *   et 3 demandes par heure et par compte ; lien valable 1 heure.
 * - Boîte qui envoie (C13-079) : celle de la plateforme d'abord, UNIQUEMENT si elle appartient à une organisation de test
 *   (`is_test`, la société qui exploite ALTAIR). Un lien personnel ne laisse pas de copie dans une
 *   boîte partagée. Texte fixe, sans nom, au plus PLATFORM_RESET_MAX_PER_ORG_HOUR envois
 *   par heure et par restaurant et PLATFORM_RESET_MAX_PER_HOUR en tout ; le texte est effacé de la file dès l'envoi ou l'échec
 *   définitif (au plus tard 2 heures après) ; Gmail en garde une copie dans « Envoyés » de cette boîte (K-090, ADR-071).
 * - À défaut (pas de boîte de la plateforme, compte jamais utilisé), la boîte de son organisation : la seule dont la personne est
 *   membre, ou celle dont elle est propriétaire. Jamais celle d'une autre organisation de restaurant.
 * - Lien donné par l'administrateur depuis Réglages › Équipe et accès (valable 24 heures), quand l'e-mail n'est pas configuré.
 * Le nouveau mot de passe ferme toutes les sessions ; on se reconnecte ensuite (double authentification comprise). Aucune connexion automatique.
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import { estAdresseReservee } from "@/lib/format/adresse-mail";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { userColumns } from "@/lib/db/user-columns";
import { passwordResetMail } from "@/lib/mail/messages";
import { eraseSignupDetails } from "@/lib/services/account/account-erasure";
import { writeAudit } from "@/lib/services/core/audit";
import { forgetPushAfterPassword } from "@/lib/services/core/notification-appareils";
import {
  clearAccountFailures,
  countRecent,
  hashPassword,
  hashToken,
  isThrottled,
  recordFailure,
  reserverPlace,
  resetCheckKey,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/services/core/auth";
import { PLATFORM_RESET_KIND, activeMailConfig, enqueueMail, type MailConfig } from "@/lib/services/core/mail";
import { platformMail } from "@/lib/services/core/mail";
import { DomainError } from "@/lib/errors";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { noticeAccountChange } from "@/lib/services/account/security-alerts";

export class ResetError extends DomainError {}
/** Le mot de passe tapé est déjà le bon : la personne a prouvé qui elle est, son appareil peut être reconnu. */
export class MotDePasseDejaBon extends ResetError {
  constructor(readonly userId: string) {
    super(SAME_PASSWORD);
  }
}
export const RESET_EMAIL_MINUTES = 60;
export const RESET_ADMIN_HOURS = 24;
export const RESET_MAX_PER_HOUR = 3;
/** Demandes de lien par heure depuis une connexion Internet bloquée par des essais ratés (Wi-Fi d'un restaurant). */
export const RESET_MAX_PER_BLOCKED_IP_HOUR = 10;
/** Limite globale des liens envoyés par la boîte de la plateforme (protège cette boîte contre l'envoi en masse). */
export const PLATFORM_RESET_MAX_PER_HOUR = 30;
type Meta = { ip: string | null; userAgent: string | null };
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Une demande à la fois quand la boîte d'ALTAIR compte ce qu'elle a déjà envoyé. */
export const BOITE_PLATEFORME = "boite-plateforme";

/**
 * Les comptes sont communs à toutes les organisations : un lien qui fixe le mot de passe (invitation, lien donné par un
 * administrateur) n'est jamais remis par une organisation pour un compte qui a accès à une autre organisation.
 */
export async function hasMembershipOutside(dbx: DB, userId: string, organizationId: string) {
  const [r] = await dbx
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, userId), ne(schema.memberships.organizationId, organizationId)))
    .limit(1);
  return !!r;
}

export const FOREIGN_EMAIL =
  "Cette adresse e-mail est déjà utilisée par un compte ALTAIR d'une autre organisation. Un compte n'est jamais partagé entre deux organisations : utilisez une autre adresse e-mail pour cette personne.";

/**
 * Inscription en ligne jamais confirmée (adresse jamais prouvée, aucune connexion) : elle ne bloque pas une organisation qui
 * invite cette adresse. L'inscription est effacée comme après 7 jours (organisation vide renommée, liens annulés, mot de passe
 * remplacé), puis l'organisation reprend le compte ; la personne choisit son mot de passe avec le lien d'invitation.
 * Ne touche à rien si le compte a d'autres accès que cette inscription (organisation avec un seul membre, créée par inscription).
 * Renvoie true si l'inscription a été libérée.
 */
async function releasePendingSignup(
  dbx: DB,
  user: { id: string; lastLoginAt: Date | null; emailVerificationPending?: boolean },
  organizationId: string,
) {
  if (!user.emailVerificationPending || user.lastLoginAt) return false;
  const outside = await dbx
    .select({
      membershipId: schema.memberships.id,
      orgId: schema.organizations.id,
      role: schema.memberships.role,
      createdVia: schema.organizations.createdVia,
      members: sql<number>`(select count(*)::int from ${schema.memberships} m2 where m2.organization_id = ${schema.organizations.id})`,
    })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(and(eq(schema.memberships.userId, user.id), ne(schema.memberships.organizationId, organizationId)));
  if (!outside.length || !outside.every((o) => o.role === "owner" && o.createdVia === "inscription" && o.members === 1))
    return false;
  const now = new Date();
  for (const o of outside) {
    await dbx.transaction(async (tx) => {
      await tx.delete(schema.memberships).where(eq(schema.memberships.id, o.membershipId));
      await eraseSignupDetails(tx, o.orgId);
      await writeAudit(tx, {
        organizationId: o.orgId,
        userId: null,
        action: "auth.signup_released",
        entityType: "user",
        entityId: user.id,
        after: { reason: "adresse invitée par une autre organisation avant toute confirmation", by: organizationId },
      });
    });
  }
  await dbx
    .update(schema.accountInvites)
    .set({ usedAt: now })
    .where(and(eq(schema.accountInvites.userId, user.id), isNull(schema.accountInvites.usedAt)));
  await dbx.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
  // Le mot de passe choisi dans le formulaire n'est jamais repris : la personne en choisira un avec le lien d'invitation, qui prouve l'adresse.
  await dbx
    .update(schema.users)
    .set({
      passwordHash: `effacé:${randomBytes(16).toString("hex")}`,
      emailVerificationPending: false,
      createdByOrganizationId: null,
      failedLoginCount: 0,
      lockedUntil: null,
    })
    .where(eq(schema.users.id, user.id));
  return true;
}

/**
 * Un compte existant ne rejoint une organisation que s'il lui appartient : créé par elle, ou jamais utilisé (aucun mot de passe
 * choisi, aucune connexion). Jamais s'il a accès à une autre organisation : celle qui l'a créé a pu choisir son mot de passe,
 * et la personne n'a rien accepté. Exception : une inscription en ligne jamais confirmée est libérée (releasePendingSignup).
 * Renvoie true quand l'organisation « reprend » un compte jamais utilisé. À appeler dans une transaction (le compte est verrouillé).
 */
export async function assertAttachable(
  dbx: DB,
  user: {
    id: string;
    lastLoginAt: Date | null;
    passwordChangedAt: Date | null;
    createdByOrganizationId: string | null;
    emailVerificationPending?: boolean;
  },
  organizationId: string,
  makeError: (m: string) => Error,
) {
  if (await releasePendingSignup(dbx, user, organizationId)) return true;
  if (await hasMembershipOutside(dbx, user.id, organizationId)) throw makeError(FOREIGN_EMAIL);
  if (user.createdByOrganizationId === organizationId) return false;
  if (user.lastLoginAt || user.passwordChangedAt) throw makeError(FOREIGN_EMAIL);
  return true;
}

/**
 * Crée un jeton « reset ». Les autres liens « reset » du compte cessent de fonctionner, ainsi que les invitations de cette
 * organisation ; les invitations d'une autre organisation ne sont pas touchées.
 */
export async function createResetToken(
  tx: Tx,
  organizationId: string,
  userId: string,
  createdBy: string,
  ttlMs: number,
) {
  // Deux liens demandés au même instant : le second attend et annule le premier (C13-128).
  await unSeulGeste(tx, `lien-compte:${userId}`);
  await tx
    .update(schema.accountInvites)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.accountInvites.userId, userId),
        isNull(schema.accountInvites.usedAt),
        or(eq(schema.accountInvites.purpose, "reset"), eq(schema.accountInvites.organizationId, organizationId)),
      ),
    );
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ttlMs);
  await tx
    .insert(schema.accountInvites)
    .values({ organizationId, userId, tokenHash: hashToken(token), expiresAt, createdBy, purpose: "reset" });
  return { token, expiresAt };
}

/**
 * Demande publique. Renvoie toujours « ok » : l'appelant affiche le même message dans tous les cas.
 * `sent` sert seulement aux tests et au journal (jamais montré à l'utilisateur).
 * `identifiant` : l'e-mail ou le nom d'utilisateur, comme à la connexion (C18-075). Le lien part toujours à l'e-mail du compte ;
 * un compte de tablette n'en a pas de vrai, rien ne lui est envoyé.
 */
export async function requestPasswordReset(
  identifiant: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<{ ok: true; sent: boolean; organizationId?: string }> {
  // Connexion Internet bloquée par des essais ratés : la page de connexion renvoie ici, le lien part donc encore, avec une
  // limite propre. Avant, l'écran annonçait un e-mail qui ne partait jamais (C14-280).
  if (
    (await isThrottled(meta.ip, dbx)) &&
    !(await reserverPlace(meta.ip, "reset_bloque", 60, RESET_MAX_PER_BLOCKED_IP_HOUR, dbx))
  )
    return { ok: true, sent: false };
  const normalized = identifiant.trim().toLowerCase().slice(0, 200);
  const [user] = normalized
    ? await dbx
        .select(userColumns)
        .from(schema.users)
        .where(
          normalized.includes("@")
            ? sql`lower(${schema.users.email}) = ${normalized}`
            : sql`lower(${schema.users.username}) = ${normalized}`,
        )
        .limit(1)
    : [];
  // Compte inconnu : compté comme un échec pour la limitation par IP (empêche de tester des adresses en masse).
  if (!user || user.disabledAt || estAdresseReservee(user.email)) {
    await recordFailure(meta.ip, "login", dbx);
    return { ok: true, sent: false };
  }
  // Limites par compte, par restaurant et de la boîte d'ALTAIR : tenues même si les demandes arrivent ensemble (C13-128).
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `lien-compte:${user.id}`);
    const [recent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.accountInvites)
      .where(
        and(
          eq(schema.accountInvites.userId, user.id),
          eq(schema.accountInvites.purpose, "reset"),
          gt(schema.accountInvites.createdAt, new Date(Date.now() - 3_600_000)),
        ),
      );
    if ((recent?.n ?? 0) >= RESET_MAX_PER_HOUR) return { ok: true, sent: false };
    const orgs = await tx
      .select({ organizationId: schema.memberships.organizationId, role: schema.memberships.role })
      .from(schema.memberships)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
      .where(eq(schema.memberships.userId, user.id))
      // Un restaurant suspendu en dernier : il n'envoie rien, alors que la personne travaille aussi dans un autre (C14-282).
      .orderBy(
        sql`${schema.organizations.suspendedAt} is not null`,
        asc(schema.memberships.createdAt),
        asc(schema.memberships.id),
      );
    // Une seule boîte possible : celle de sa seule organisation, sinon celle d'une organisation dont la personne est propriétaire.
    const propre = orgs.length === 1 ? orgs[0] : orgs.find((o) => o.role === "owner");
    // Gérant de plusieurs sociétés sans en posséder une : la boîte d'ALTAIR seulement. Celle d'un restaurant ne convient pas, on y
    // lirait le lien d'un compte qui ouvre aussi les autres. Avant, rien ne partait et personne ne pouvait l'aider (C14-281).
    const home = propre ?? orgs[0];
    if (home) {
      const { organizationId } = home;
      // Propriétaire ou administrateur : la boîte d'ALTAIR seulement, tant qu'elle existe (limite de l'heure comprise).
      const direction = !propre || home.role === "owner" || home.role === "admin";
      const platform = await platformResetMailbox(tx, organizationId, user, direction);
      if (platform === "limite" && direction) return { ok: true, sent: false };
      const own = !propre || (platform && platform !== "limite") ? null : await activeMailConfig(organizationId, tx);
      const box: { organizationId: string; cfg: MailConfig; kind: string; via: "organisation" | "plateforme" } | null =
        platform && platform !== "limite"
          ? platform
          : own
            ? { organizationId, cfg: own, kind: "invitation", via: "organisation" }
            : null;
      if (!box) return { ok: true, sent: false };
      const { token, expiresAt } = await createResetToken(
        tx,
        organizationId,
        user.id,
        user.id,
        RESET_EMAIL_MINUTES * 60_000,
      );
      const sender = box.via === "plateforme" ? "L'équipe ALTAIR" : box.cfg.senderName;
      const ok = await enqueueMail(
        tx,
        box.organizationId,
        {
          kind: box.kind,
          to: user.email,
          ...passwordResetMail({
            name: box.via === "plateforme" ? undefined : user.displayName,
            link: `${box.cfg.appUrl}/reinitialiser#jeton=${token}`,
            expiresAt,
            sender,
          }),
        },
        box.cfg,
      );
      await writeAudit(tx, {
        organizationId,
        userId: user.id,
        action: "auth.reset_request",
        entityType: "user",
        entityId: user.id,
        ip: meta.ip,
        after: {
          emailed: ok,
          ...(box.via === "plateforme" ? { via: "plateforme", mailOrganizationId: box.organizationId } : {}),
        },
      });
      return { ok: true, sent: ok, organizationId: box.organizationId };
    }
    return { ok: true, sent: false };
  });
}

/** Liens de nouveau mot de passe envoyés par la boîte de la plateforme pour un même restaurant, par heure (v0.376). */
export const PLATFORM_RESET_MAX_PER_ORG_HOUR = 10;

/**
 * Boîte de la plateforme pour le lien de nouveau mot de passe, null si elle ne convient pas, « limite » si elle a trop envoyé.
 * v0.376 (demande du porteur, 12/12/2026 : « les salariés modifient leur mot de passe avec un lien reçu par e-mail ») : ouvert
 * aux comptes créés par le restaurant (Membres, accès salarié) et plus seulement au compte qui a fait l'inscription.
 * Conditions : compte appartenant à ce restaurant (créé par lui, aucune autre organisation : vérifié par l'appelant) et déjà
 * utilisé (une connexion au moins, ou adresse confirmée par le lien d'inscription) ; restaurant ni démonstration ni suspendu ;
 * boîte de la plateforme connectée ET appartenant à une organisation de test (l'exploitant) ; au plus
 * PLATFORM_RESET_MAX_PER_ORG_HOUR liens par heure pour un même restaurant et PLATFORM_RESET_MAX_PER_HOUR en tout.
 * L'e-mail a un texte fixe sans aucun texte choisi par le restaurant (ni nom, « Bonjour, ») : un restaurant qui saisirait
 * l'adresse d'un tiers ne peut lui faire envoyer qu'un lien ALTAIR, au plus 3 fois par heure (limite par compte).
 * Direction : un compte déjà connecté suffit, même créé par une autre organisation (propriétaire de plusieurs sociétés).
 */
async function platformResetMailbox(
  dbx: Tx,
  organizationId: string,
  user: {
    id: string;
    emailVerificationPending: boolean;
    createdByOrganizationId: string | null;
    lastLoginAt: Date | null;
  },
  direction: boolean,
) {
  if (user.emailVerificationPending) return null;
  if (user.createdByOrganizationId !== organizationId && !(direction && user.lastLoginAt)) return null;
  if (!user.lastLoginAt) {
    const [proof] = await dbx
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "auth.email_verified"),
          eq(schema.auditLog.entityId, user.id),
          eq(schema.auditLog.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!proof) return null;
  }
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo, suspendedAt: schema.organizations.suspendedAt })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  if (!org || org.isDemo || org.suspendedAt) return null;
  const mail = await platformMail(dbx);
  if (!mail || !mail.isTest || mail.organizationId === organizationId) return null;
  await unSeulGeste(dbx, BOITE_PLATEFORME);
  const hourAgo = new Date(Date.now() - 3_600_000);
  const [perOrg] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.organizationId, organizationId),
        eq(schema.auditLog.action, "auth.reset_request"),
        gt(schema.auditLog.createdAt, hourAgo),
        sql`${schema.auditLog.after}->>'via' = 'plateforme'`,
      ),
    );
  if ((perOrg?.n ?? 0) >= PLATFORM_RESET_MAX_PER_ORG_HOUR) return "limite" as const;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.emailOutbox)
    .where(
      and(
        eq(schema.emailOutbox.organizationId, mail.organizationId),
        eq(schema.emailOutbox.kind, PLATFORM_RESET_KIND),
        gt(schema.emailOutbox.createdAt, hourAgo),
      ),
    );
  if ((r?.n ?? 0) >= PLATFORM_RESET_MAX_PER_HOUR) return "limite" as const;
  return { organizationId: mail.organizationId, cfg: mail.cfg, kind: PLATFORM_RESET_KIND, via: "plateforme" as const };
}

async function loadReset(token: string, dbx: DB) {
  if (!token || token.length > 256) return null;
  const [r] = await dbx
    .select({ inv: schema.accountInvites, user: userColumns })
    .from(schema.accountInvites)
    .innerJoin(schema.users, eq(schema.users.id, schema.accountInvites.userId))
    .where(eq(schema.accountInvites.tokenHash, hashToken(token)))
    .limit(1);
  if (!r || r.inv.purpose !== "reset" || r.inv.usedAt || r.inv.expiresAt < new Date() || r.user.disabledAt) return null;
  // Lien remis par un administrateur : refusé si le compte a rejoint une autre organisation depuis (il passe par « mot de passe oublié »).
  if (r.inv.createdBy !== r.user.id && (await hasMembershipOutside(dbx, r.user.id, r.inv.organizationId))) return null;
  return r;
}

export async function resetInfo(token: string, dbx: DB = defaultDb) {
  const r = await loadReset(token, dbx);
  return r ? { name: r.user.displayName, email: r.user.email } : null;
}

/** Essais par le lien, par compte : comme le mot de passe actuel dans Mon compte. */
export const RESET_CHECK_MAX = 5;
export const RESET_CHECK_MINUTES = 15;
export const SAME_PASSWORD =
  "C'est déjà votre mot de passe actuel : connectez-vous avec, ou choisissez-en un autre ici.";

export async function completePasswordReset(
  token: string,
  password: string,
  meta: Meta,
  dbx: DB = defaultDb,
  /** Notifications de l'appareil d'où part la demande : gardées s'il était déjà celui de la personne. */
  keepPushId: string | null = null,
) {
  const r = await loadReset(token, dbx);
  if (!r) throw new ResetError("Ce lien n'est plus valable. Refaites une demande de nouveau mot de passe.");
  const policy = validatePasswordPolicy(password, r.user);
  if (policy) throw new ResetError(policy);
  // Même règle que Mon compte (C18-065) : après une alerte, reprendre le mot de passe volé ne protégerait de rien.
  // Compté avant la vérification : des envois simultanés ne servent pas à deviner le mot de passe en cours. Le lien reste bon.
  const key = resetCheckKey(r.user.id);
  await recordFailure(key, "account_password", dbx);
  if ((await countRecent(key, "account_password", RESET_CHECK_MINUTES, dbx)) > RESET_CHECK_MAX)
    throw new ResetError(`Trop d'essais. Réessayez dans ${RESET_CHECK_MINUTES} minutes : ce lien sert encore.`);
  const [now] = await dbx
    .select({ hash: schema.users.passwordHash })
    .from(schema.users)
    .where(eq(schema.users.id, r.user.id));
  if (now && (await verifyPassword(now.hash, password))) {
    // « Connectez-vous avec » : la connexion doit s'ouvrir, sinon elle refuse encore à cause des essais d'avant (C14-280).
    await clearAccountFailures(r.user.id, dbx, [r.user.email, r.user.username], true);
    throw new MotDePasseDejaBon(r.user.id);
  }
  const passwordHash = await hashPassword(password);
  return dbx.transaction(async (tx) => {
    // Le compte d'abord, puis ses liens : même ordre que Mon compte, sinon deux gestes simultanés se bloquent.
    await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, r.user.id))
      .for("no key update");
    const [used] = await tx
      .update(schema.accountInvites)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.accountInvites.id, r.inv.id), isNull(schema.accountInvites.usedAt)))
      .returning({ id: schema.accountInvites.id });
    if (!used) throw new ResetError("Ce lien a déjà été utilisé.");
    await tx
      .update(schema.accountInvites)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.accountInvites.userId, r.user.id), isNull(schema.accountInvites.usedAt)));
    await tx
      .update(schema.users)
      .set({
        passwordHash,
        passwordChangedAt: new Date(),
        passwordMustChange: false,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, r.user.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, r.user.id));
    await tx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, r.user.id));
    await forgetPushAfterPassword(r.user.id, keepPushId, tx as unknown as DB);
    // Audit sécurité S-02 : le compte protégé après des essais depuis plusieurs IP se rouvre avec le nouveau mot de passe.
    await clearAccountFailures(r.user.id, tx, [r.user.email, r.user.username]);
    await writeAudit(tx, {
      organizationId: r.inv.organizationId,
      userId: r.user.id,
      action: "auth.password_reset",
      entityType: "user",
      entityId: r.user.id,
      ip: meta.ip,
    });
    return {
      userId: r.user.id,
      mailOrganizationId: await noticeAccountChange(tx, r.user.id, { kind: "mot_de_passe" }, meta),
    };
  });
}

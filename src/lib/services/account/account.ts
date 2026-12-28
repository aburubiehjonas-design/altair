import { assertNotAssistance, inAssistance } from "@/lib/services/core/assistance-guard";
import { ADRESSE_RESERVEE, estAdresseMail, estAdresseReservee } from "@/lib/format/adresse-mail";
import { mfaAvailableFor } from "@/lib/auth/permissions";
/**
 * Sécurité du compte de l'utilisateur connecté : mot de passe, double authentification (TOTP),
 * codes de secours. Ces actions portent sur le propre compte de l'utilisateur : aucune permission
 * d'organisation n'est requise, mais chaque action sensible redemande le mot de passe actuel
 * et est inscrite au journal d'audit.
 */
import { randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { open, seal } from "@/lib/auth/secret-box";
import { codeDejaServi, generateTotpSecret, otpauthUri, verifyTotp } from "@/lib/auth/totp";
import { effacerMailsDeCompte } from "@/lib/services/account/account-erasure";
import { writeAudit } from "@/lib/services/core/audit";
import { forgetPushAfterPassword } from "@/lib/services/core/notification-appareils";
import {
  MFA_MAX_ATTEMPTS,
  countRecent,
  compteInchange,
  createVerifiedSession,
  effacerEssais,
  hashPassword,
  identiteDansMotDePasse,
  hashToken,
  isThrottled,
  passwordCheckKey,
  recordFailure,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/services/core/auth";
import { logged } from "@/lib/fallback";
import { fusionner } from "@/lib/web/saisie-fusion";
import { DomainError } from "@/lib/errors";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { noticeAccountChange } from "@/lib/services/account/security-alerts";

type Meta = { ip: string | null; userAgent: string | null };
export const RECOVERY_CODE_COUNT = 10;

export class AccountError extends DomainError {}

export async function loadUser(userId: string, dbx: DB) {
  // Propre compte de la personne connectée, secrets compris (vérification du mot de passe et du code) : sous le rôle
  // propriétaire, car altair_tenant ne lit plus password_hash ni totp_secret_enc (K-644).
  const [u] = await withoutTenant(() => dbx.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1));
  if (!u || u.disabledAt) throw new AccountError("Compte introuvable ou désactivé.", { code: "introuvable" });
  return u;
}

/** Essais du mot de passe actuel dans Mon compte (audit 360° C18-002) : 5 en 15 minutes, comme à la connexion. */
export const PASSWORD_CHECK_MAX = 5;
export const PASSWORD_CHECK_MINUTES = 15;

/**
 * Redemande le mot de passe actuel. Une session laissée ouverte ne permet pas de le deviner : l'essai est compté avant la
 * vérification (des envois simultanés ne dépassent pas la limite), puis le compteur est effacé par le bon mot de passe.
 */
export async function requireCurrentPassword(
  user: { id: string; passwordHash: string },
  password: string,
  dbx: DB = defaultDb,
) {
  // C18-039 : pendant une assistance, refus avant tout essai (sinon la personne se retrouve bloquée par les essais d'ALTAIR).
  assertNotAssistance((m) => new AccountError(m));
  const key = passwordCheckKey(user.id);
  await withoutTenant(async () => {
    await recordFailure(key, "account_password", dbx);
    if ((await countRecent(key, "account_password", PASSWORD_CHECK_MINUTES, dbx)) > PASSWORD_CHECK_MAX)
      throw new AccountError(
        `Trop d'essais. Réessayez dans ${PASSWORD_CHECK_MINUTES} minutes, ou déconnectez-vous et choisissez « Mot de passe oublié ».`,
      );
    if (!(await verifyPassword(user.passwordHash, password))) throw new AccountError("Mot de passe actuel incorrect.");
    await effacerEssais(dbx, and(eq(schema.authThrottle.ip, key), eq(schema.authThrottle.kind, "account_password")));
  });
}

/**
 * Mot de passe redemandé avant d'effacer un restaurant ou une société (C13-060) : le nom à retaper et l'archive protègent
 * d'une erreur, pas d'une personne qui trouve l'ordinateur du bureau ouvert.
 */
export async function confirmOwnPassword(userId: string, password: string, dbx: DB = defaultDb): Promise<void> {
  if (!password) throw new AccountError("Tapez votre mot de passe pour confirmer.");
  await requireCurrentPassword(await loadUser(userId, dbx), password, dbx);
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Première ligne d'un geste protégé par le mot de passe : refusé si le mot de passe a changé depuis sa vérification. */
export async function exigerInchange(tx: Tx, user: { id: string; passwordHash: string }): Promise<void> {
  if (!(await compteInchange(tx, user.id, user.passwordHash)))
    throw new AccountError(
      "Votre mot de passe vient d'être changé ailleurs : rien n'a été modifié ici. Reconnectez-vous avec le nouveau.",
    );
}

/** Écrit dans une transaction qui commence par `exigerInchange`. */
const apresMotDePasse = <T>(user: { id: string; passwordHash: string }, dbx: DB, ecrire: (tx: Tx) => Promise<T>) =>
  // Empreinte lisible seulement sous le rôle propriétaire (K-644) ; le geste porte sur le seul compte de la personne.
  withoutTenant(() =>
    dbx.transaction(async (tx) => {
      await exigerInchange(tx, user);
      return ecrire(tx);
    }),
  );

/** Liens « mot de passe oublié » et invitations encore ouverts : annulés dès que le mot de passe ou l'e-mail change (C18-003). */
async function cancelPendingLinks(tx: Tx, userId: string) {
  await tx
    .update(schema.accountInvites)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.accountInvites.userId, userId), isNull(schema.accountInvites.usedAt)));
}

export async function getSecurityStatus(userId: string, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  const remaining = await dbx
    .select({ id: schema.recoveryCodes.id })
    .from(schema.recoveryCodes)
    .where(and(eq(schema.recoveryCodes.userId, userId), isNull(schema.recoveryCodes.usedAt)));
  const sessions = await dbx
    .select({
      id: schema.sessions.id,
      createdAt: schema.sessions.createdAt,
      ip: schema.sessions.ip,
      userAgent: schema.sessions.userAgent,
    })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), gt(schema.sessions.expiresAt, new Date())));
  return {
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    totpEnabledAt: u.totpEnabledAt,
    totpPending: !!u.totpSecretEnc && !u.totpEnabledAt,
    recoveryCodesRemaining: u.totpEnabledAt ? remaining.length : 0,
    passwordChangedAt: u.passwordChangedAt,
    lastLoginAt: u.lastLoginAt,
    sessions,
  };
}

/** Change le mot de passe, ferme toutes les autres sessions, coupe leurs notifications et prévient le titulaire. Rend l'organisation dont la boîte envoie l'e-mail. */
export const changePassword = (...a: Parameters<typeof changePasswordUnscoped>) =>
  withoutTenant(() => changePasswordUnscoped(...a));
async function changePasswordUnscoped(
  userId: string,
  input: { current: string; next: string; keepSessionId: string; keepPushId?: string | null },
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<{ mailOrganizationId: string | null }> {
  const u = await loadUser(userId, dbx);
  await requireCurrentPassword(u, input.current, dbx);
  const policy = validatePasswordPolicy(input.next, u);
  if (policy) throw new AccountError(policy);
  if (input.next === input.current) throw new AccountError("Le nouveau mot de passe doit être différent de l'actuel.");
  const passwordHash = await hashPassword(input.next);
  return apresMotDePasse(u, dbx, async (tx) => {
    await tx
      .update(schema.users)
      .set({
        passwordHash,
        passwordChangedAt: new Date(),
        passwordMustChange: false,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, userId));
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, input.keepSessionId)));
    await tx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, userId));
    await forgetPushAfterPassword(userId, input.keepPushId ?? null, tx as unknown as DB);
    await cancelPendingLinks(tx, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.password_changed",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    return { mailOrganizationId: await noticeAccountChange(tx, userId, { kind: "mot_de_passe" }, meta) };
  });
}

/** Nom d'utilisateur (v0.303) : 3 à 30 caractères, minuscules, chiffres, point, tiret, souligné ; jamais « @ » (l'e-mail se reconnaît à lui). */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;

/**
 * Alertes déjà écrites mais pas encore parties (nuit, nouvel essai, boîte d'envoi coupée) : elles suivent la nouvelle adresse
 * (C18-060). Celles sur la sécurité du compte restent à l'ancienne, celle du vrai titulaire.
 */
async function redirectWaitingAlerts(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  userId: string,
  email: string,
) {
  const D = schema.notificationDeliveries,
    O = schema.emailOutbox;
  await tx
    .update(O)
    .set({ toEmail: email })
    .where(
      and(
        eq(O.status, "en_attente"),
        inArray(
          O.id,
          tx
            .select({ id: D.emailOutboxId })
            .from(D)
            .where(
              and(eq(D.userId, userId), eq(D.channel, "email"), isNotNull(D.emailOutboxId), ne(D.category, "securite")),
            ),
        ),
      ),
    );
}

/**
 * Factures ALTAIR : parties à l'ancienne adresse du compte, elles y restaient après la correction, donc perdues (C14-270).
 * Une autre adresse choisie exprès (comptable) ne bouge pas, ni les factures déjà émises.
 */
async function suivreFactures(tx: Tx, u: { id: string; email: string }, email: string, auteur: string) {
  const M = schema.billingMandates,
    P = schema.memberships;
  const moved = await tx
    .update(M)
    .set({ email })
    .where(
      and(
        isNull(M.endedAt),
        sql`lower(${M.email}) = ${u.email.toLowerCase()}`,
        inArray(M.organizationId, tx.select({ id: P.organizationId }).from(P).where(eq(P.userId, u.id))),
      ),
    )
    .returning({ id: M.id, organizationId: M.organizationId });
  for (const m of moved)
    await writeAudit(tx, {
      organizationId: m.organizationId,
      userId: auteur,
      action: "billing.contact_changed",
      entityType: "billing_mandate",
      entityId: m.id,
      before: { email: u.email },
      after: { email },
    });
}

/** Tout ce qui suit un nouvel e-mail de connexion : liens ouverts annulés, alertes en attente redirigées, anciens e-mails effacés. */
async function suivreNouvelEmail(tx: Tx, u: { id: string; email: string }, email: string, auteur = u.id) {
  await cancelPendingLinks(tx, u.id);
  await redirectWaitingAlerts(tx, u.id, email);
  await suivreFactures(tx, u, email, auteur);
  // Leurs liens viennent d'être annulés, et plus rien ne relierait cette adresse au compte le jour où il est supprimé (C18-077).
  await effacerMailsDeCompte(tx, [u.email.toLowerCase()]);
}

/** Refuse une adresse mal écrite, réservée ou déjà prise par un autre compte de TOUT ALTAIR. */
async function exigerEmailLibre(u: { id: string; email: string }, email: string, dbx: DB) {
  if (!estAdresseMail(email)) throw new AccountError("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).");
  if (email === u.email.toLowerCase()) return;
  if (estAdresseReservee(email)) throw new AccountError(ADRESSE_RESERVEE);
  const [taken] = await dbx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(sql`lower(${schema.users.email}) = ${email}`, ne(schema.users.id, u.id)))
    .limit(1);
  if (taken) throw new AccountError("Cette adresse e-mail est déjà utilisée par un autre compte ALTAIR.");
}

/**
 * E-mail de connexion corrigé par l'administration ALTAIR (C14-261) : adresse mal tapée à l'inscription ou boîte perdue, la
 * personne ne reçoit plus aucun lien et ne peut pas la changer elle-même. L'ancienne adresse est prévenue. L'appelant a
 * vérifié le compte ; le geste s'écrit au journal du restaurant.
 */
export async function replaceEmailByAltair(
  t: { id: string; email: string; organizationId: string; unconfirmed: boolean },
  input: { email: string; reason: string; adminUserId: string; ip: string | null },
  dbx: DB = defaultDb,
): Promise<{ email: string; mailOrganizationId: string | null }> {
  await assertPlatformAdmin(input.adminUserId, dbx);
  const email = input.email.trim().toLowerCase();
  return withoutTenant(async () => {
    await exigerEmailLibre(t, email, dbx);
    if (email === t.email.toLowerCase()) throw new AccountError("C'est déjà l'adresse de ce compte.");
    return dbx.transaction(async (tx) => {
      // Adresse jamais confirmée : mal tapée à l'inscription, elle est peut-être celle d'un inconnu. Rien ne lui est écrit (C14-262).
      const mailOrganizationId = t.unconfirmed
        ? null
        : await noticeAccountChange(tx, t.id, { kind: "email", newEmail: email }, { parAltair: true });
      // Adresse changée entre-temps par la personne elle-même : la sienne est gardée.
      const done = await tx
        .update(schema.users)
        .set({ email })
        .where(and(eq(schema.users.id, t.id), eq(schema.users.email, t.email)))
        .returning({ id: schema.users.id });
      if (!done.length) throw new AccountError("L'adresse vient d'être changée ailleurs. Rechargez la page.");
      await suivreNouvelEmail(tx, t, email, input.adminUserId);
      await writeAudit(tx, {
        organizationId: t.organizationId,
        userId: input.adminUserId,
        action: "platform.account_email",
        entityType: "user",
        entityId: t.id,
        reason: input.reason,
        before: { email: t.email },
        after: { email },
        ip: input.ip,
      });
      return { email, mailOrganizationId };
    });
  }).catch((e: unknown) => {
    const x = e as { code?: string; cause?: { code?: string } };
    if ((x.code ?? x.cause?.code) === "23505")
      throw new AccountError("Cette adresse e-mail est déjà utilisée par un autre compte ALTAIR.");
    throw e;
  });
}

/**
 * Change l'e-mail et le nom d'utilisateur de connexion du compte (décision du porteur : aucun lien de validation).
 * Le mot de passe actuel est redemandé. Nom d'utilisateur vide = connexion par e-mail seulement.
 */
export const changeLogin = (...a: Parameters<typeof changeLoginUnscoped>) =>
  // Sans isolation : l'e-mail doit être libre dans TOUT ALTAIR, pas seulement ici.
  withoutTenant(() =>
    changeLoginUnscoped(...a).catch((e: unknown) => {
      // Pris par quelqu'un d'autre entre la vérification et l'enregistrement (index unique).
      const x = e as { code?: string; cause?: { code?: string } };
      if ((x.code ?? x.cause?.code) === "23505")
        throw new AccountError("Cet e-mail ou ce nom d'utilisateur est déjà pris. Choisissez-en un autre.");
      throw e;
    }),
  );
async function changeLoginUnscoped(
  userId: string,
  input: { current: string; email: string; username: string },
  meta: Meta,
  dbx: DB = defaultDb,
  /** Champs non touchés : ils gardent la valeur enregistrée entre-temps depuis un autre onglet ou appareil (C07-080). */
  inchanges: ReadonlySet<string> = new Set(),
): Promise<{
  emailChanged: boolean;
  usernameChanged: boolean;
  mailOrganizationId: string | null;
  /** La fiche salarié garde une autre adresse : les documents à signer y partent encore (C18-051). */
  ficheAutreAdresse: boolean;
}> {
  const u = await loadUser(userId, dbx);
  await requireCurrentPassword(u, input.current, dbx);
  const saisie = fusionner({ email: input.email, username: input.username }, u, inchanges);
  const email = saisie.email.trim().toLowerCase();
  if (!estAdresseMail(email)) throw new AccountError("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).");
  if (email !== u.email && estAdresseReservee(email)) throw new AccountError(ADRESSE_RESERVEE);
  const username = saisie.username.trim().toLowerCase();
  if (username && !USERNAME_RE.test(username))
    throw new AccountError(
      "Nom d'utilisateur : 3 à 30 caractères, lettres minuscules sans accent, chiffres, point, tiret ou souligné (pas d'espace ni d'arobase).",
    );
  const emailChanged = email !== u.email.toLowerCase();
  const usernameChanged = (username || null) !== (u.username?.toLowerCase() ?? null);
  if (!emailChanged && !usernameChanged)
    throw new AccountError("Rien à changer : l'e-mail et le nom d'utilisateur sont déjà ceux-là.");
  // Le mot de passe en cours ne doit pas reprendre le nouvel identifiant : la règle se contournait en changeant l'un après l'autre.
  const repris = identiteDansMotDePasse(input.current, {
    email: emailChanged ? email : undefined,
    username: usernameChanged ? username : null,
  });
  if (repris)
    throw new AccountError(
      `Votre mot de passe contient ${repris} : changez d'abord votre mot de passe, puis réessayez.`,
    );
  if (emailChanged) await exigerEmailLibre(u, email, dbx);
  if (usernameChanged && username) {
    const [taken] = await dbx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(sql`lower(${schema.users.username}) = ${username}`, ne(schema.users.id, userId)))
      .limit(1);
    if (taken) throw new AccountError("Ce nom d'utilisateur est déjà pris : choisissez-en un autre.");
  }
  const mailOrganizationId = await apresMotDePasse(u, dbx, async (tx) => {
    // Prévenu AVANT le changement : l'e-mail d'alerte part à l'ancienne adresse, celle du vrai titulaire (C18-003).
    const box = await noticeAccountChange(
      tx,
      userId,
      emailChanged ? { kind: "email", newEmail: email } : { kind: "identifiant" },
      meta,
    );
    await tx
      .update(schema.users)
      .set({ email, username: username || null })
      .where(eq(schema.users.id, userId));
    if (emailChanged) await suivreNouvelEmail(tx, u, email);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.login_changed",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
      before: { email: u.email, username: u.username },
      after: { email, username: username || null },
    });
    return box;
  });
  const fiches = emailChanged
    ? await dbx
        .select({ email: schema.employees.email })
        .from(schema.employees)
        .where(and(eq(schema.employees.userId, userId), isNotNull(schema.employees.email)))
    : [];
  return {
    emailChanged,
    usernameChanged,
    mailOrganizationId,
    ficheAutreAdresse: fiches.some((x) => x.email!.trim().toLowerCase() !== email),
  };
}

/** Étape 1 : génère un secret (non actif tant qu'un code n'a pas été confirmé). */
export async function beginTotpEnrollment(userId: string, password: string, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  if (!mfaAvailableFor(u.platformAdmin))
    throw new AccountError("La double authentification n'est pas proposée dans ALTAIR.");
  if (u.totpEnabledAt) throw new AccountError("La double authentification est déjà active.");
  await requireCurrentPassword(u, password, dbx);
  const secret = generateTotpSecret();
  await apresMotDePasse(u, dbx, (tx) =>
    tx
      .update(schema.users)
      .set({ totpSecretEnc: seal(secret), totpLastStep: null })
      .where(eq(schema.users.id, userId)),
  );
  return { secret, uri: otpauthUri(secret, u.email) };
}

/** Secret en attente (pour réafficher le QR code tant que l'activation n'est pas confirmée). Jamais montré en assistance. */
export async function pendingTotp(userId: string, dbx: DB = defaultDb) {
  if (inAssistance()) return null;
  const u = await loadUser(userId, dbx);
  if (!u.totpSecretEnc || u.totpEnabledAt) return null;
  const secret = open(u.totpSecretEnc);
  return { secret, uri: otpauthUri(secret, u.email) };
}

function newRecoveryCodes(): string[] {
  // 10 caractères base32 sans ambiguïté, présentés en deux groupes : ABCDE-FGHJK
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const b = randomBytes(10);
    const raw = Array.from(b, (x) => alphabet[x % alphabet.length]).join("");
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}
const normalizeRecovery = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

async function replaceRecoveryCodes(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], userId: string) {
  const codes = newRecoveryCodes();
  await tx.delete(schema.recoveryCodes).where(eq(schema.recoveryCodes.userId, userId));
  await tx
    .insert(schema.recoveryCodes)
    .values(codes.map((c) => ({ userId, codeHash: hashToken(normalizeRecovery(c)) })));
  return codes;
}

/** Codes affichés une seule fois ; l'organisation dont la boîte envoie l'alerte au titulaire. */
export type CodesDeSecours = { codes: string[]; mailOrganizationId: string | null };

/** Chiffres d'un code recopié ou collé « 123-456 », avec des espaces insécables… */
const chiffresDuCode = (code: string) => code.replace(/[\s\p{Pd}\p{Cf}]/gu, "");

/** Étape 2 : confirme avec un premier code, active la 2FA et renvoie les codes de secours (affichés une seule fois). */
export async function confirmTotpEnrollment(
  userId: string,
  code: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<CodesDeSecours> {
  assertNotAssistance((m) => new AccountError(m));
  const u = await loadUser(userId, dbx);
  if (u.totpEnabledAt) throw new AccountError("La double authentification est déjà active.");
  if (!u.totpSecretEnc) throw new AccountError("Commencez par générer un QR code.");
  const step = verifyTotp(open(u.totpSecretEnc), code);
  if (step === null)
    throw new AccountError("Code incorrect. Vérifiez l'heure de votre téléphone et saisissez le code affiché.");
  const secret = u.totpSecretEnc;
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      // Deux envois, ou un autre QR code demandé entre-temps : un seul active, sinon les codes de secours affichés ne marchent plus.
      const [fait] = await tx
        .update(schema.users)
        .set({ totpEnabledAt: new Date(), totpLastStep: step })
        .where(
          and(eq(schema.users.id, userId), isNull(schema.users.totpEnabledAt), eq(schema.users.totpSecretEnc, secret)),
        )
        .returning({ id: schema.users.id });
      if (!fait)
        throw new AccountError("Cette activation a déjà été confirmée ou recommencée ailleurs : rechargez la page.");
      const codes = await replaceRecoveryCodes(tx, userId);
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "account.mfa_enabled",
        entityType: "user",
        entityId: userId,
        ip: meta.ip,
      });
      return { codes, mailOrganizationId: await noticeAccountChange(tx, userId, { kind: "code_active" }, meta) };
    }),
  );
}

export async function cancelTotpEnrollment(userId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new AccountError(m));
  await dbx
    .update(schema.users)
    .set({ totpSecretEnc: null, totpLastStep: null })
    .where(and(eq(schema.users.id, userId), isNull(schema.users.totpEnabledAt)));
}

export async function disableTotp(userId: string, password: string, meta: Meta, dbx: DB = defaultDb) {
  const u = await loadUser(userId, dbx);
  if (!u.totpEnabledAt) throw new AccountError("La double authentification n'est pas active.");
  await requireCurrentPassword(u, password, dbx);
  return apresMotDePasse(u, dbx, async (tx) => {
    await tx
      .update(schema.users)
      .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null })
      .where(eq(schema.users.id, userId));
    await tx.delete(schema.recoveryCodes).where(eq(schema.recoveryCodes.userId, userId));
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.mfa_disabled",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    return { mailOrganizationId: await noticeAccountChange(tx, userId, { kind: "code_retire" }, meta) };
  });
}

export async function regenerateRecoveryCodes(
  userId: string,
  password: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<CodesDeSecours> {
  const u = await loadUser(userId, dbx);
  if (!u.totpEnabledAt) throw new AccountError("La double authentification n'est pas active.");
  await requireCurrentPassword(u, password, dbx);
  return apresMotDePasse(u, dbx, async (tx) => {
    const codes = await replaceRecoveryCodes(tx, userId);
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.recovery_codes_regenerated",
      entityType: "user",
      entityId: userId,
      ip: meta.ip,
    });
    return { codes, mailOrganizationId: await noticeAccountChange(tx, userId, { kind: "codes_secours" }, meta) };
  });
}

export type MfaResult =
  | {
      ok: true;
      token: string;
      expiresAt: Date;
      userId: string;
      usedRecoveryCode: boolean;
      mailOrganizationId: string | null;
    }
  | { ok: false; reason: "expired" | "invalid" | "throttled"; attemptsLeft?: number; dejaServi?: boolean };

/** Deuxième étape de connexion : code TOTP à 6 chiffres ou code de secours. */
export async function completeMfaLogin(
  challengeToken: string,
  code: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<MfaResult> {
  if (await isThrottled(meta.ip, dbx)) return { ok: false, reason: "throttled" };
  const id = hashToken(challengeToken);
  // Un essai est réservé avant toute vérification, de façon atomique : des requêtes simultanées ne dépassent jamais le plafond.
  const [ch] = await dbx
    .update(schema.mfaChallenges)
    .set({ attempts: sql`${schema.mfaChallenges.attempts} + 1` })
    .where(
      and(
        eq(schema.mfaChallenges.id, id),
        gt(schema.mfaChallenges.expiresAt, new Date()),
        lt(schema.mfaChallenges.attempts, MFA_MAX_ATTEMPTS),
      ),
    )
    .returning();
  if (!ch) return { ok: false, reason: "expired" };
  const u = await loadUser(ch.userId, dbx).catch(logged("account", null));
  if (!u?.totpEnabledAt || !u.totpSecretEnc || !mfaAvailableFor(u.platformAdmin))
    return { ok: false, reason: "expired" };

  const digits = chiffresDuCode(code);
  const trimmed = /^\d{6}$/.test(digits) ? digits : code.trim();
  let usedRecoveryCode = false;
  let accepted = false;
  if (/^\d{3}\s?\d{3}$/.test(trimmed)) {
    const step = verifyTotp(open(u.totpSecretEnc), trimmed, { lastStep: u.totpLastStep });
    if (step !== null) {
      // Mise à jour conditionnelle : deux requêtes simultanées ne peuvent pas consommer le même pas.
      const upd = await dbx
        .update(schema.users)
        .set({ totpLastStep: step })
        .where(
          and(
            eq(schema.users.id, u.id),
            u.totpLastStep === null ? isNull(schema.users.totpLastStep) : eq(schema.users.totpLastStep, u.totpLastStep),
          ),
        )
        .returning({ id: schema.users.id });
      accepted = upd.length === 1;
    }
  } else {
    const upd = await dbx
      .update(schema.recoveryCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.recoveryCodes.userId, u.id),
          eq(schema.recoveryCodes.codeHash, hashToken(normalizeRecovery(trimmed))),
          isNull(schema.recoveryCodes.usedAt),
        ),
      )
      .returning({ id: schema.recoveryCodes.id });
    accepted = upd.length === 1;
    usedRecoveryCode = accepted;
  }

  if (!accepted) {
    const dejaServi = codeDejaServi(open(u.totpSecretEnc), trimmed, u.totpLastStep);
    const attempts = ch.attempts; // déjà compté par la réservation
    await recordFailure(meta.ip, "mfa", dbx);
    await writeAudit(dbx, {
      organizationId: null,
      userId: u.id,
      action: "auth.mfa_failed",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
    });
    return attempts >= MFA_MAX_ATTEMPTS
      ? { ok: false, reason: "expired" }
      : { ok: false, reason: "invalid", attemptsLeft: MFA_MAX_ATTEMPTS - attempts, dejaServi };
  }
  // La demande a disparu : mot de passe changé pendant la saisie du code, ou même demande déjà utilisée.
  const mine = await dbx
    .delete(schema.mfaChallenges)
    .where(eq(schema.mfaChallenges.id, id))
    .returning({ id: schema.mfaChallenges.id });
  if (!mine.length) return { ok: false, reason: "expired" };
  if (usedRecoveryCode)
    await writeAudit(dbx, {
      organizationId: null,
      userId: u.id,
      action: "auth.recovery_code_used",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
    });
  const s = await createVerifiedSession(u, meta, dbx);
  if (!s) return { ok: false, reason: "expired" };
  // Celui qui a trouvé la feuille des codes de secours ouvre le compte sans le téléphone : le titulaire l'apprend. Jamais bloquant.
  const mailOrganizationId = usedRecoveryCode
    ? await withoutTenant(() =>
        dbx.transaction((tx) => noticeAccountChange(tx, u.id, { kind: "secours_utilise" }, meta)),
      ).catch(logged("account", null))
    : null;
  return { ...s, usedRecoveryCode, mailOrganizationId };
}

/** Ferme toutes les sessions du compte sauf la session courante. */
export async function revokeOtherSessions(userId: string, keepSessionId: string, meta: Meta, dbx: DB = defaultDb) {
  const del = await dbx.transaction(async (tx) => {
    const del = await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, userId), ne(schema.sessions.id, keepSessionId)))
      .returning({ id: schema.sessions.id });
    await writeAudit(tx, {
      organizationId: null,
      userId,
      action: "account.sessions_revoked",
      entityType: "user",
      entityId: userId,
      after: { count: del.length },
      ip: meta.ip,
    });
    return del;
  });
  return del.length;
}

/** Dernière version des nouveautés consultée par la personne (null : jamais). */
export async function seenRelease(userId: string, dbx: DB = defaultDb): Promise<string | null> {
  const [u] = await dbx.select({ v: schema.users.seenRelease }).from(schema.users).where(eq(schema.users.id, userId));
  return u?.v ?? null;
}

/** Note que la personne a vu les nouveautés de `version` (une seule écriture, et un seul journal, par version). */
export async function markReleaseSeen(
  ctx: { userId: string; organizationId: string },
  version: string,
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  return await dbx.transaction(async (tx) => {
    const rows = await tx
      .update(schema.users)
      .set({ seenRelease: version })
      .where(
        and(
          eq(schema.users.id, ctx.userId),
          or(isNull(schema.users.seenRelease), ne(schema.users.seenRelease, version)),
        ),
      )
      .returning({ id: schema.users.id });
    if (!rows.length) return false;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "user.release_seen",
      entityType: "user",
      entityId: ctx.userId,
      after: { version },
    });
    return true;
  });
}

/**
 * Code à 6 chiffres redemandé au super-administrateur avant un geste grave de l'administration ALTAIR (audit admin AA-07,
 * v0.602) : supprimer ou suspendre un client, groupes d'établissements, inscriptions, boîte d'envoi. Code de l'application
 * d'authentification seulement (pas de code de secours), jamais deux fois le même pas (rejeu refusé), échecs comptés comme
 * à la connexion et inscrits au journal. Lève AccountError si le code est faux.
 */
export async function confirmAdminCode(
  userId: string,
  code: string,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
): Promise<void> {
  const trimmed = chiffresDuCode(code);
  if (await isThrottled(meta.ip, dbx)) throw new AccountError("Trop d'essais : réessayez dans quelques minutes.");
  const u = await loadUser(userId, dbx).catch(logged("account", null));
  if (!u?.platformAdmin || !u.totpEnabledAt || !u.totpSecretEnc)
    throw new AccountError("Code de l'application d'authentification indisponible pour ce compte.");
  const step = /^\d{6}$/.test(trimmed)
    ? verifyTotp(open(u.totpSecretEnc), trimmed, { lastStep: u.totpLastStep })
    : null;
  const ok =
    step !== null &&
    (
      await dbx
        .update(schema.users)
        .set({ totpLastStep: step })
        .where(
          and(
            eq(schema.users.id, u.id),
            u.totpLastStep === null ? isNull(schema.users.totpLastStep) : eq(schema.users.totpLastStep, u.totpLastStep),
          ),
        )
        .returning({ id: schema.users.id })
    ).length === 1;
  if (ok) return;
  // Deux gestes de suite, ou un nom mal tapé puis corrigé : le téléphone affiche encore le même code. Ce n'est pas un essai faux.
  if (codeDejaServi(open(u.totpSecretEnc), trimmed, step ?? u.totpLastStep))
    throw new AccountError(
      "Ce code vient de servir : rien n'a été fait. Attendez le prochain code de votre application (30 secondes au plus), puis recommencez.",
    );
  await recordFailure(meta.ip, "mfa", dbx);
  await writeAudit(dbx, {
    organizationId: null,
    userId: u.id,
    action: "auth.mfa_failed",
    entityType: "user",
    entityId: u.id,
    ip: meta.ip,
    after: { geste: "administration" },
  });
  throw new AccountError(
    "Code incorrect : rien n'a été fait. Tapez le code à 6 chiffres affiché maintenant dans votre application.",
  );
}

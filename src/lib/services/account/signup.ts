/**
 * Inscription publique d'un nouveau restaurant (/inscription), ouverte par le porteur le 29/11/2026.
 *
 * - Une seule transaction crée l'organisation (jamais de démonstration), la société, le premier établissement, le compte et
 *   son rôle « Propriétaire », avec le journal d'audit.
 * - Le compte ne peut pas se connecter avant d'avoir confirmé son adresse e-mail : lien à usage unique valable 24 heures
 *   (même mécanisme que « mot de passe oublié » : jeton aléatoire, seule son empreinte SHA-256 est gardée, table account_invites).
 *   La confirmation demande le lien ET le mot de passe choisi à l'inscription : celui qui a rempli le formulaire sans recevoir
 *   l'e-mail ne peut pas confirmer, et celui qui lit l'e-mail (boîte de la plateforme, « Envoyés ») non plus.
 * - Adresse déjà en attente de confirmation (jamais connectée) : la nouvelle inscription remplace l'ancienne (mot de passe, nom,
 *   société, restaurant). Ainsi, une inscription faite au nom de quelqu'un d'autre ne lui confisque pas son adresse.
 * - L'e-mail part de la boîte d'envoi de la plateforme (platform-settings.ts). Sans elle, l'inscription est fermée :
 *   on ne crée jamais un compte qui ne pourrait pas être confirmé.
 * - Contre les abus, sans service payant : limites par adresse IP et par adresse e-mail, limite globale d'e-mails envoyés par la
 *   boîte de la plateforme (par heure et par jour), champ piège invisible, temps de saisie minimum (marque liée à l'adresse IP),
 *   longueur maximale de chaque champ, aucun texte saisi par le visiteur dans l'e-mail, réponse identique que l'adresse soit déjà inscrite ou non (l'adresse déjà inscrite
 *   reçoit seulement un avertissement), inscription fermable par la plateforme.
 * - Comptes jamais confirmés : supprimés avec leur organisation après 7 jours (planificateur).
 */
import { ADRESSE_RESERVEE, estAdresseReservee } from "@/lib/format/adresse-mail";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { userColumns } from "@/lib/db/user-columns";
import { withoutTenant } from "@/lib/db/tenant";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { signupVerifyMail } from "@/lib/mail/messages";
import { PACK_CODES } from "@/lib/modules/packs";
import { CONTROLES_INSCRIPTION } from "@/lib/structure/controles-inscription";
import { apeField, siretField } from "@/lib/structure/identifiers-champs";
import { lookupCompanyFacts, type CompanyFacts } from "@/lib/structure/company-facts";
import { DirectoryError, type DirectoryFetcher } from "@/lib/structure/company-directory";
import { eraseSignupDetails } from "@/lib/services/account/account-erasure";
import { tellTeam } from "@/lib/services/platform/team-notice";
import { writeAudit } from "@/lib/services/core/audit";
import { LEGAL_VERSION } from "@/lib/site/legal";
import {
  countRecent,
  hashPassword,
  insertUser,
  hashToken,
  isThrottled,
  recordFailure,
  reserverPlace,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/services/core/auth";
import { enqueueMail, type MailConfig } from "@/lib/services/core/mail";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { platformMail } from "@/lib/services/core/mail";
import { grantOffer } from "@/lib/services/billing/offer";
import { BOITE_PLATEFORME } from "@/lib/services/account/password-reset";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { slugify } from "@/lib/services/account/setup";

type Meta = { ip: string | null; userAgent: string | null };
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export const SIGNUP_LIMITS = {
  /** Inscriptions envoyées depuis une même adresse IP, par heure. */
  perIpHour: 5,
  /** Renvois du lien de confirmation demandés depuis une même adresse IP, par heure. */
  resendPerIpHour: 10,
  /** Liens de confirmation envoyés à un même compte, par heure. */
  verifyPerUserHour: 3,
  /** Avertissements « adresse déjà inscrite » envoyés à une même adresse, par 24 heures. */
  noticePerEmailDay: 2,
  /** Temps de saisie minimum du formulaire (un robot le remplit en moins d'une seconde). */
  minFillMs: 3_000,
  /** Au-delà, la page est trop ancienne : une nouvelle marque est donnée, la saisie reste. */
  maxFormAgeMs: 24 * 3_600_000,
  verifyTtlHours: 24,
  /** Compte jamais confirmé : supprimé, avec son organisation, après ce délai. */
  purgeDays: 7,
  /** E-mails d'inscription (confirmation, avertissement) envoyés par la boîte de la plateforme, toutes adresses confondues. */
  platformMailsPerHour: 30,
  platformMailsPerDay: 150,
  /** Mauvais mots de passe saisis avec un même lien de confirmation : au-delà, le lien cesse de fonctionner. */
  confirmAttempts: 5,
  /** Recherches de SIRET depuis la page d'inscription (annuaire public), par adresse IP et par heure. */
  siretLookupsPerIpHour: 30,
} as const;

export const SIGNUP_MAIL_KIND = "inscription";
export const SIGNUP_NOTICE_KIND = "inscription_existant";

const opt = (max: number) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ?? "").trim().slice(0, max) || null);
const text = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} obligatoire` })
    .trim()
    .min(min, `${label} obligatoire`)
    .max(max, `${label} : ${max} caractères au maximum`);
/** Case facultative contrôlée par la même règle que l'écran (`controles-inscription.ts`). */
const controle = (nom: keyof typeof CONTROLES_INSCRIPTION, ranger: (v: string) => string = (v) => v) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => ranger((v ?? "").trim()) || null)
    .superRefine((v, c) => {
      const message = CONTROLES_INSCRIPTION[nom](v);
      if (message) c.addIssue({ code: "custom", message });
    });
export const signupSchema = z.object({
  companyName: text("Nom de la société", 2, 120),
  establishmentName: text("Nom du restaurant", 2, 120),
  city: text("Ville", 1, 80),
  firstName: text("Prénom", 1, 60),
  lastName: text("Nom", 1, 60),
  email: z
    .string({ error: "Adresse e-mail obligatoire" })
    .trim()
    .toLowerCase()
    .max(200, "Adresse e-mail trop longue")
    .email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).")
    .refine((v) => !estAdresseReservee(v), ADRESSE_RESERVEE),
  password: z.string({ error: "Mot de passe obligatoire" }).max(256, "Mot de passe trop long."),
  acceptTerms: z.literal(true, {
    error:
      "Acceptez les conditions d'utilisation, la politique de confidentialité et le contrat de sous-traitance pour continuer.",
  }),
  /*
   * Fiche remplie depuis le SIRET (v0.348) : tout est facultatif (l'annuaire public peut être injoignable, ou la personne
   * remplit à la main) et modifiable. Les modules ne se choisissent plus ici mais à la première connexion.
   */
  siret: siretField,
  legalForm: opt(40),
  vatNumber: controle("vatNumber", (v) => v.replace(/\s/g, "").toUpperCase()),
  registeredAddress: opt(200),
  representativeName: opt(120),
  representativeTitle: opt(80),
  urssaf: opt(80),
  addressLine: opt(200),
  postalCode: controle("postalCode", (v) => v.replace(/\s/g, "")),
  apeCode: apeField,
  idcc: controle("idcc"),
  contactEmail: controle("contactEmail", (v) => v.toLowerCase()),
  contactPhone: controle("contactPhone"),
});

export type SignupAvailability = { open: true } | { open: false; reason: "closed" | "mail" | "config" };

/**
 * Inscription possible ? Fermée par la plateforme, ou sans boîte d'envoi de la plateforme : depuis v0.685 (décision du porteur du
 * 20/12/2026, qui annule celle du 05/12), l'adresse e-mail est confirmée par un lien avant la première connexion. On ne crée
 * jamais un compte qui ne pourrait pas être confirmé.
 */
export async function signupAvailability(dbx: DB = defaultDb): Promise<SignupAvailability> {
  // Sans clé de chiffrement valide, le jeton anti-robot ne peut pas être scellé : on le dit clairement (v0.412, BUG-004).
  if (!encryptionAvailable()) return { open: false, reason: "config" };
  const settings = await getPlatformSettings(dbx);
  if (!settings.signupOpen) return { open: false, reason: "closed" };
  return (await platformMail(dbx)) ? { open: true } : { open: false, reason: "mail" };
}

export const UNAVAILABLE_MESSAGE = {
  closed: "Les inscriptions de nouveaux restaurants sont fermées pour le moment. Revenez un peu plus tard.",
  mail: "L'inscription est temporairement indisponible : l'envoi des e-mails de confirmation n'est pas encore en place. Revenez un peu plus tard.",
  busy: "Trop d'inscriptions en ce moment : l'envoi des e-mails de confirmation est suspendu pour quelques heures. Revenez un peu plus tard.",
  config:
    "L'inscription est indisponible : le serveur n'a pas de clé de chiffrement valide (ALTAIR_ENCRYPTION_KEY, 64 caractères hexadécimaux).",
} as const;

const PLATFORM_KINDS = [SIGNUP_MAIL_KIND, SIGNUP_NOTICE_KIND];

/**
 * Limite globale : nombre d'e-mails d'inscription déjà mis en file dans la boîte de la plateforme sur la dernière heure et
 * les dernières 24 heures. Protège cette boîte (quota Gmail, risque de blocage pour envoi en masse) contre un robot qui
 * change d'adresse IP. Au premier dépassement de l'heure, une ligne est écrite au journal d'audit (alerte pour la plateforme).
 */
async function platformQuotaReached(dbx: DB | Tx, mailOrganizationId: string, ip: string | null): Promise<boolean> {
  const now = Date.now();
  const [r] = await dbx
    .select({
      hour: sql<number>`count(*) filter (where ${schema.emailOutbox.createdAt} > ${new Date(now - 3_600_000)})::int`,
      day: sql<number>`count(*)::int`,
    })
    .from(schema.emailOutbox)
    .where(
      and(
        eq(schema.emailOutbox.organizationId, mailOrganizationId),
        inArray(schema.emailOutbox.kind, PLATFORM_KINDS),
        gt(schema.emailOutbox.createdAt, new Date(now - 86_400_000)),
      ),
    );
  const reached =
    (r?.hour ?? 0) >= SIGNUP_LIMITS.platformMailsPerHour || (r?.day ?? 0) >= SIGNUP_LIMITS.platformMailsPerDay;
  if (reached) {
    const [already] = await dbx
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "platform.signup_mail_limit"),
          gt(schema.auditLog.createdAt, new Date(now - 3_600_000)),
        ),
      )
      .limit(1);
    if (!already)
      await writeAudit(dbx, {
        organizationId: null,
        userId: null,
        action: "platform.signup_mail_limit",
        entityType: "platform",
        ip,
        after: {
          lastHour: r?.hour ?? 0,
          last24h: r?.day ?? 0,
          limits: { hour: SIGNUP_LIMITS.platformMailsPerHour, day: SIGNUP_LIMITS.platformMailsPerDay },
        },
      });
  }
  return reached;
}

/** Empreinte courte de l'adresse IP (l'adresse elle-même n'est pas mise dans la page). */
const ipTag = (ip: string | null) =>
  createHash("sha256")
    .update(`inscription-ip:${ip ?? "-"}`)
    .digest("hex")
    .slice(0, 16);

/**
 * Marque horaire chiffrée mise dans le formulaire : sert à mesurer le temps de saisie (impossible à fabriquer sans la clé du serveur).
 * Elle est liée à l'adresse IP qui a ouvert la page : une marque récupérée une fois ne sert pas depuis d'autres adresses.
 */
export function formStamp(now = Date.now(), ip: string | null = null): string {
  return encryptionAvailable() ? seal(`inscription:${now}:${ipTag(ip)}`) : "";
}

export function checkStamp(stamp: string, now = Date.now(), ip: string | null = null): "ok" | "fast" | "expired" {
  if (!stamp || stamp.length > 300) return "expired";
  let at: number;
  try {
    const m = /^inscription:(\d{13}):([0-9a-f]{16})$/.exec(open(stamp));
    if (!m || m[2] !== ipTag(ip)) return "expired";
    at = Number(m[1]);
  } catch {
    return "expired";
  }
  if (now - at < SIGNUP_LIMITS.minFillMs) return "fast";
  if (now - at > SIGNUP_LIMITS.maxFormAgeMs || at > now + 60_000) return "expired";
  return "ok";
}

export type SignupResult =
  | {
      ok: true;
      outcome: "created" | "ignored";
      sent: boolean;
      organizationId?: string;
      email?: string;
      /** Boîte de la plateforme qui envoie le lien : la page déclenche l'envoi juste après la réponse. */
      mailOrganizationId?: string;
    }
  /** `field` : la case fautive, montrée à l'écran. */
  | { ok: false; error: string; field?: string; outcome?: "existing" | "expired" };

async function userByEmail(dbx: DB | Tx, email: string) {
  const [u] = await dbx
    .select(userColumns)
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${email}`)
    .limit(1);
  return u ?? null;
}

/**
 * Nouveau lien de confirmation (les précédents cessent de fonctionner) mis en file dans la boîte de la plateforme.
 * Renvoie false si la limite par compte est atteinte ou si la boîte ne prend pas l'e-mail.
 */
async function issueVerification(
  tx: Tx,
  user: { id: string; email: string },
  organizationId: string,
  mail: { organizationId: string; cfg: MailConfig },
  ip: string | null,
) {
  // Limites par compte et de la boîte d'ALTAIR : tenues même si les demandes arrivent ensemble (C13-128).
  await unSeulGeste(tx, `lien-compte:${user.id}`);
  await unSeulGeste(tx, BOITE_PLATEFORME);
  const [recent] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.accountInvites)
    .where(
      and(
        eq(schema.accountInvites.userId, user.id),
        eq(schema.accountInvites.purpose, "verify"),
        gt(schema.accountInvites.createdAt, new Date(Date.now() - 3_600_000)),
      ),
    );
  if ((recent?.n ?? 0) >= SIGNUP_LIMITS.verifyPerUserHour) return false;
  if (await platformQuotaReached(tx, mail.organizationId, ip)) return false;
  await tx
    .update(schema.accountInvites)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.accountInvites.userId, user.id),
        eq(schema.accountInvites.purpose, "verify"),
        isNull(schema.accountInvites.usedAt),
      ),
    );
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SIGNUP_LIMITS.verifyTtlHours * 3_600_000);
  await tx.insert(schema.accountInvites).values({
    organizationId,
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: user.id,
    purpose: "verify",
  });
  return enqueueMail(
    tx,
    mail.organizationId,
    {
      kind: SIGNUP_MAIL_KIND,
      to: user.email,
      // Aucun texte saisi par le visiteur (nom, société) : l'e-mail ne peut pas servir à faire passer un message à un inconnu.
      ...signupVerifyMail({
        link: `${mail.cfg.appUrl}/inscription/confirmer#jeton=${token}`,
        expiresAt,
        sender: "L'équipe ALTAIR",
      }),
    },
    mail.cfg,
  );
}

async function homeOrganization(dbx: DB | Tx, userId: string) {
  const [m] = await dbx
    .select({ id: schema.organizations.id, name: schema.organizations.name })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.role, "owner"),
        eq(schema.organizations.createdVia, "inscription"),
      ),
    )
    .limit(1);
  return m ?? null;
}

type Submission = { v: z.output<typeof signupSchema>; passwordHash: string };

/** Société remplie depuis le SIRET : SIREN tiré du SIRET, représentant, siège et URSSAF dans les mentions employeur. */
function companyFrom(v: Submission["v"]) {
  const hr: Record<string, string> = {};
  if (v.representativeName) hr.representativeName = v.representativeName;
  if (v.representativeTitle) hr.representativeTitle = v.representativeTitle;
  if (v.registeredAddress) hr.registeredAddress = v.registeredAddress;
  if (v.urssaf) hr.urssaf = v.urssaf;
  return {
    legalName: v.companyName,
    legalForm: v.legalForm,
    siren: v.siret ? v.siret.slice(0, 9) : null,
    vatNumber: v.vatNumber,
    hrSettings: Object.keys(hr).length ? hr : null,
  };
}
/** Premier établissement : nom, adresse, identité et coordonnées. */
const establishmentFrom = (v: Submission["v"]) => ({
  name: v.establishmentName,
  addressLine: v.addressLine,
  postalCode: v.postalCode,
  city: v.city,
  siret: v.siret,
  apeCode: v.apeCode,
  idcc: v.idcc,
  contactEmail: v.contactEmail,
  contactPhone: v.contactPhone,
});

/**
 * Adresse déjà inscrite. Une inscription jamais confirmée ni utilisée (seul membre de son organisation) est remplacée par la
 * nouvelle (mot de passe, nom, société, restaurant) et un nouveau lien part : une inscription faite au nom de quelqu'un d'autre
 * ne lui confisque pas son adresse. Sinon l'inscription est refusée (la personne se connecte ou réinitialise son mot de passe).
 */
async function handleExisting(
  user: Omit<typeof schema.users.$inferSelect, "passwordHash" | "totpSecretEnc">,
  meta: Meta,
  sub: Submission,
  mail: PlatformBox,
  dbx: DB,
): Promise<SignupResult> {
  if (user.disabledAt || !user.emailVerificationPending || user.lastLoginAt)
    return { ok: false, error: EXISTING_MESSAGE, outcome: "existing" };
  const home = await homeOrganization(dbx, user.id);
  if (!home) return { ok: false, error: EXISTING_MESSAGE, outcome: "existing" };
  const { v } = sub;
  return dbx.transaction(async (tx) => {
    const [members] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, home.id));
    if ((members?.n ?? 0) !== 1) return { ok: false as const, error: EXISTING_MESSAGE, outcome: "existing" as const };
    await tx
      .update(schema.users)
      .set({
        passwordHash: sub.passwordHash,
        displayName: `${v.firstName} ${v.lastName}`,
        emailVerificationPending: true,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, user.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    await tx
      .update(schema.accountInvites)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.accountInvites.userId, user.id), isNull(schema.accountInvites.usedAt)));
    await tx
      .update(schema.organizations)
      .set({ name: v.companyName, modulePacks: [...PACK_CODES], modulesChosenAt: null, requireMfa: false })
      .where(eq(schema.organizations.id, home.id));
    // v0.336 (porteur, 11/12/2026 : « aucune base, départ vide ») : un restaurant crée lui-même fournisseurs, produits et prix.
    await tx.update(schema.companies).set(companyFrom(v)).where(eq(schema.companies.organizationId, home.id));
    await tx
      .update(schema.establishments)
      .set(establishmentFrom(v))
      .where(eq(schema.establishments.organizationId, home.id));
    await writeAudit(tx, {
      organizationId: home.id,
      userId: user.id,
      action: "auth.signup_replaced",
      entityType: "user",
      entityId: user.id,
      ip: meta.ip,
      before: { displayName: user.displayName, companyName: home.name },
      after: { displayName: `${v.firstName} ${v.lastName}`, companyName: v.companyName, activated: false },
    });
    if (!(await issueVerification(tx, user, home.id, mail, meta.ip))) throw new MailRefused();
    return {
      ok: true as const,
      outcome: "created" as const,
      sent: true,
      organizationId: home.id,
      email: user.email,
      mailOrganizationId: mail.organizationId,
    };
  });
}

type PlatformBox = { organizationId: string; cfg: MailConfig };
/** Lien non mis en file (limite atteinte, boîte refusée) : la transaction est annulée, aucun compte inconfirmable n'est créé. */
class MailRefused extends Error {}

/** Adresse déjà inscrite : la personne se connecte ou réinitialise son mot de passe. */
export const EXISTING_MESSAGE =
  "Un compte existe déjà avec cette adresse e-mail. Connectez-vous, ou utilisez « Mot de passe oublié ».";

/**
 * Inscription d'un restaurant (v0.685, décision du porteur du 20/12/2026) : société, établissement et compte propriétaire créés
 * dans une transaction, compte EN ATTENTE ; un lien de confirmation (24 heures, usage unique) part par la boîte de la plateforme.
 * La connexion est refusée tant que l'adresse n'est pas confirmée. Une adresse déjà utilisée est refusée avec un message clair,
 * sauf une inscription jamais confirmée ni utilisée, reprise par la nouvelle. `outcome` sert aux tests et au journal.
 */
export async function registerRestaurant(
  input: Record<string, unknown>,
  meta: Meta,
  guard: { stamp: string; honeypot: string; now?: number },
  dbx: DB = defaultDb,
): Promise<SignupResult> {
  const avail = await signupAvailability(dbx);
  if (!avail.open) return { ok: false, error: UNAVAILABLE_MESSAGE[avail.reason] };
  // Contrôle rapide ici ; la place est prise pour de bon plus bas (`reserverPlace`), une fois la saisie valable.
  if ((await isThrottled(meta.ip, dbx)) || (await countRecent(meta.ip, "signup", 60, dbx)) >= SIGNUP_LIMITS.perIpHour)
    return { ok: false, error: "Trop de demandes depuis cette connexion. Réessayez dans une heure." };
  // Champ piège rempli : un robot. Rien n'est créé.
  if (guard.honeypot) {
    await recordFailure(meta.ip, "signup", dbx);
    return { ok: true, outcome: "ignored", sent: false };
  }
  const stamp = checkStamp(guard.stamp, guard.now, meta.ip);
  if (stamp === "fast")
    return { ok: false, error: "Formulaire validé trop vite : vérifiez vos informations, puis validez à nouveau." };
  if (stamp === "expired")
    return {
      ok: false,
      outcome: "expired",
      error:
        "Votre connexion a changé ou la page est ouverte depuis longtemps. Votre saisie est gardée : validez à nouveau.",
    };
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) {
    const [faute] = parsed.error.issues;
    return { ok: false, error: faute?.message ?? "Saisie invalide.", field: faute?.path[0]?.toString() };
  }
  const v = parsed.data;
  const policy = validatePasswordPolicy(v.password, { email: v.email, displayName: `${v.firstName} ${v.lastName}` });
  if (policy) return { ok: false, error: policy, field: "password" };
  if (!(await reserverPlace(meta.ip, "signup", 60, SIGNUP_LIMITS.perIpHour, dbx)))
    return { ok: false, error: "Trop de demandes depuis cette connexion. Réessayez dans une heure." };
  const mail = await platformMail(dbx);
  if (!mail) return { ok: false, error: UNAVAILABLE_MESSAGE.mail };
  if (await platformQuotaReached(dbx, mail.organizationId, meta.ip))
    return { ok: false, error: UNAVAILABLE_MESSAGE.busy };
  const passwordHash = await hashPassword(v.password);
  try {
    return await createOrReplace(v, passwordHash, meta, mail, dbx);
  } catch (e) {
    if (e instanceof MailRefused) return { ok: false, error: UNAVAILABLE_MESSAGE.busy };
    throw e;
  }
}

async function createOrReplace(
  v: Submission["v"],
  passwordHash: string,
  meta: Meta,
  mail: PlatformBox,
  dbx: DB,
): Promise<SignupResult> {
  const existing = await userByEmail(dbx, v.email);
  if (existing) return handleExisting(existing, meta, { v, passwordHash }, mail, dbx);

  const displayName = `${v.firstName} ${v.lastName}`;
  try {
    return await dbx.transaction(async (tx) => {
      const slug = `${slugify(v.companyName).slice(0, 60)}-${randomBytes(3).toString("hex")}`;
      const [org] = await tx
        .insert(schema.organizations)
        .values({
          name: v.companyName,
          slug,
          isDemo: false,
          requireMfa: false,
          createdVia: "inscription",
          modulePacks: [...PACK_CODES],
          modulesChosenAt: null,
        })
        .returning({ id: schema.organizations.id });
      const organizationId = org!.id;
      const [company] = await tx
        .insert(schema.companies)
        .values({ organizationId, ...companyFrom(v) })
        .returning();
      const [est] = await tx
        .insert(schema.establishments)
        .values({ organizationId, companyId: company!.id, ...establishmentFrom(v) })
        .returning();
      const user = await insertUser(tx, {
        email: v.email,
        displayName,
        passwordHash,
        emailVerificationPending: true,
        createdByOrganizationId: organizationId,
      });
      await tx
        .insert(schema.memberships)
        .values({ userId: user!.id, organizationId, role: "owner", allEstablishments: true });
      const base = { organizationId, userId: user!.id, ip: meta.ip };
      await writeAudit(tx, {
        ...base,
        action: "organization.create",
        entityType: "organization",
        entityId: organizationId,
        after: {
          name: v.companyName,
          via: "inscription",
          modules: "à choisir à la première connexion",
          termsAccepted: LEGAL_VERSION,
        },
      });
      await writeAudit(tx, {
        ...base,
        action: "company.create",
        entityType: "company",
        entityId: company!.id,
        after: {
          ...companyFrom(v),
          source: v.siret ? "SIRET (annuaire public des entreprises), vérifié par la personne" : "saisie",
        },
      });
      await writeAudit(tx, {
        ...base,
        action: "establishment.create",
        entityType: "establishment",
        entityId: est!.id,
        after: establishmentFrom(v),
      });
      await writeAudit(tx, {
        ...base,
        action: "auth.signup",
        entityType: "user",
        entityId: user!.id,
        after: { role: "owner", activated: false, confirmation: "lien envoyé par e-mail" },
      });
      // Achats (v0.336) : départ vide, plus aucune copie de la Base Achats ALTAIR.
      if (!(await issueVerification(tx, { id: user!.id, email: user!.email }, organizationId, mail, meta.ip)))
        throw new MailRefused();
      return {
        ok: true as const,
        outcome: "created" as const,
        sent: true,
        organizationId,
        email: user!.email,
        mailOrganizationId: mail.organizationId,
      };
    });
  } catch (e) {
    // Deux inscriptions simultanées avec la même adresse : la seconde est traitée comme une adresse déjà inscrite.
    if ((e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505") {
      const u = await userByEmail(dbx, v.email);
      if (u) return handleExisting(u, meta, { v, passwordHash }, mail, dbx);
    }
    throw e;
  }
}

/** Renvoi du lien de confirmation. Toujours la même réponse ; `sent` sert seulement aux tests. */
export async function resendVerification(
  email: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<{ ok: true; sent: boolean; mailOrganizationId?: string } | { ok: false; error: string }> {
  const mail = await platformMail(dbx);
  if (!mail) return { ok: false, error: UNAVAILABLE_MESSAGE.mail };
  if (
    (await isThrottled(meta.ip, dbx)) ||
    !(await reserverPlace(meta.ip, "signup_resend", 60, SIGNUP_LIMITS.resendPerIpHour, dbx))
  )
    return { ok: false, error: "Trop de demandes depuis cette connexion. Réessayez dans une heure." };
  const normalized = email.trim().toLowerCase().slice(0, 200);
  const user = normalized ? await userByEmail(dbx, normalized) : null;
  if (!user || user.disabledAt || !user.emailVerificationPending) return { ok: true, sent: false };
  const home = await homeOrganization(dbx, user.id);
  if (!home) return { ok: true, sent: false };
  const sent = await dbx.transaction(async (tx) => {
    const ok = await issueVerification(tx, user, home.id, mail, meta.ip);
    await writeAudit(tx, {
      organizationId: home.id,
      userId: user.id,
      action: "auth.signup_resend",
      entityType: "user",
      entityId: user.id,
      ip: meta.ip,
      after: { emailed: ok },
    });
    return ok;
  });
  return { ok: true, sent, mailOrganizationId: mail.organizationId };
}

/**
 * Lien de confirmation renvoyé par l'administration ALTAIR (C14-262) : la personne appelle parce qu'elle n'a rien reçu. Mêmes
 * limites d'envoi que le bouton public. `sent` faux : trop de liens dans l'heure, ou boîte d'envoi absente.
 */
export async function resendVerificationByAltair(
  adminUserId: string,
  userId: string,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
): Promise<{ sent: boolean; mailOrganizationId: string | null }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const [user] = await dbx
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, userId),
          eq(schema.users.emailVerificationPending, true),
          isNull(schema.users.disabledAt),
        ),
      );
    const home = user ? await homeOrganization(dbx, user.id) : null;
    if (!user || !home)
      throw new PlatformActionError("Cette adresse est déjà confirmée : envoyez plutôt un lien de mot de passe.");
    const mail = await platformMail(dbx);
    const sent = await dbx.transaction(async (tx) => {
      const ok = mail ? await issueVerification(tx, user, home.id, mail, meta.ip) : false;
      await writeAudit(tx, {
        organizationId: home.id,
        userId: adminUserId,
        action: "platform.account_confirm_link",
        entityType: "user",
        entityId: user.id,
        ip: meta.ip,
        after: { emailed: ok },
      });
      return ok;
    });
    return { sent, mailOrganizationId: sent ? mail!.organizationId : null };
  });
}

async function loadVerify(token: string, dbx: DB | Tx) {
  if (!token || token.length > 256) return null;
  // Page publique (aucune organisation liée) ; l'empreinte du mot de passe se lit sous le rôle propriétaire (K-644).
  const [r] = await withoutTenant(() =>
    dbx
      .select({ inv: schema.accountInvites, user: schema.users })
      .from(schema.accountInvites)
      .innerJoin(schema.users, eq(schema.users.id, schema.accountInvites.userId))
      .where(eq(schema.accountInvites.tokenHash, hashToken(token)))
      .limit(1),
  );
  if (!r || r.inv.purpose !== "verify" || r.inv.usedAt || r.inv.expiresAt < new Date() || r.user.disabledAt)
    return null;
  return r;
}

export type ConfirmResult = { ok: true; email: string } | { ok: false; reason: "invalid" | "password" | "throttled" };

/**
 * Confirme l'adresse e-mail : lien à usage unique ET mot de passe choisi à l'inscription. Le lien seul ne suffit pas (il est lisible
 * dans les « Envoyés » de la boîte de la plateforme) ; le mot de passe seul non plus (celui qui a rempli le formulaire n'a pas l'e-mail).
 * Après 5 mauvais mots de passe, le lien cesse de fonctionner. Toutes les sessions et tous les liens en cours du compte sont fermés.
 * Aucune connexion automatique : la personne se connecte ensuite.
 */
export async function confirmSignupEmail(
  token: string,
  password: string,
  meta: Meta,
  dbx: DB = defaultDb,
): Promise<ConfirmResult> {
  if (await isThrottled(meta.ip, dbx)) return { ok: false, reason: "throttled" };
  const r = await loadVerify(token, dbx);
  if (!r) return { ok: false, reason: "invalid" };
  // Essai réservé avant la vérification (chantier 13, C13-013) : des essais simultanés ne dépassent pas le plafond du lien.
  const attempt = `confirm:${r.inv.id}`;
  await dbx.insert(schema.authThrottle).values({ ip: attempt, kind: "login_account" });
  if ((await countRecent(attempt, "login_account", 24 * 60, dbx)) > SIGNUP_LIMITS.confirmAttempts)
    return { ok: false, reason: "invalid" };
  if (
    typeof password !== "string" ||
    !password ||
    password.length > 256 ||
    !(await verifyPassword(r.user.passwordHash, password))
  ) {
    await recordFailure(meta.ip, "login", dbx);
    await writeAudit(dbx, {
      organizationId: r.inv.organizationId,
      userId: r.user.id,
      action: "auth.email_verify_failed",
      entityType: "user",
      entityId: r.user.id,
      ip: meta.ip,
    });
    const [fails] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "auth.email_verify_failed"),
          eq(schema.auditLog.entityId, r.user.id),
          gt(schema.auditLog.createdAt, r.inv.createdAt),
        ),
      );
    if ((fails?.n ?? 0) >= SIGNUP_LIMITS.confirmAttempts) {
      await dbx
        .update(schema.accountInvites)
        .set({ usedAt: new Date() })
        .where(and(eq(schema.accountInvites.id, r.inv.id), isNull(schema.accountInvites.usedAt)));
      return { ok: false, reason: "invalid" };
    }
    return { ok: false, reason: "password" };
  }
  const done = await dbx.transaction(async (tx) => {
    // Le compte d'abord, puis ses liens : même ordre que le nettoyage des inscriptions, sinon les deux se bloquent (C12-074).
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
    if (!used) return { ok: false as const, reason: "invalid" as const };
    // Tous les liens en cours du compte (confirmation, mot de passe, invitation) cessent de fonctionner, et toutes ses sessions sont fermées.
    await tx
      .update(schema.accountInvites)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.accountInvites.userId, r.user.id), isNull(schema.accountInvites.usedAt)));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, r.user.id));
    await tx
      .update(schema.users)
      .set({ emailVerificationPending: false, failedLoginCount: 0, lockedUntil: null })
      .where(eq(schema.users.id, r.user.id));
    await writeAudit(tx, {
      organizationId: r.inv.organizationId,
      userId: r.user.id,
      action: "auth.email_verified",
      entityType: "user",
      entityId: r.user.id,
      ip: meta.ip,
    });
    // Offre de lancement ou essai gratuit : décidée ici, une fois l'adresse confirmée (la place est alors réellement prise).
    await grantOffer(tx, r.inv.organizationId);
    return { ok: true as const, email: r.user.email };
  });
  if (done.ok && r.inv.organizationId)
    await tellTeam(r.inv.organizationId, { kind: "client_inscrit", what: "vient de s'inscrire" }, dbx);
  return done;
}

/**
 * Inscriptions jamais confirmées depuis plus de 7 jours : le compte est effacé (adresse e-mail, nom et mot de passe remplacés,
 * compte désactivé), l'adresse redevient libre, et l'organisation vide est renommée. Rien n'a pu y être saisi (connexion refusée).
 * Les lignes ne sont pas supprimées : le journal d'audit, en ajout seul, garde ses références.
 */
export async function purgeUnverifiedSignups(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const limit = new Date(now.getTime() - SIGNUP_LIMITS.purgeDays * 86_400_000);
  const stale = await dbx
    .select({ userId: schema.users.id, organizationId: schema.memberships.organizationId })
    .from(schema.users)
    .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(
      and(
        eq(schema.users.emailVerificationPending, true),
        isNull(schema.users.disabledAt),
        lt(schema.users.createdAt, limit),
        eq(schema.organizations.createdVia, "inscription"),
        eq(schema.organizations.isDemo, false),
        isNull(schema.users.lastLoginAt),
      ),
    );
  const suite = chacun("inscriptions non confirmées");
  let n = 0;
  for (const s of stale) {
    await suite.essayer(`compte ${s.userId}`, async () => {
      await dbx.transaction(async (tx) => {
        // Garde-fou : l'organisation ne compte que ce compte (personne d'autre n'y a été ajouté).
        const [members] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.memberships)
          .where(eq(schema.memberships.organizationId, s.organizationId));
        if ((members?.n ?? 0) !== 1) return;
        const [gone] = await tx
          .update(schema.users)
          .set({
            email: `inscription-expiree-${s.userId}@invalid.altair`,
            displayName: "Inscription non confirmée",
            passwordHash: `effacé:${randomBytes(16).toString("hex")}`,
            disabledAt: now,
          })
          .where(and(eq(schema.users.id, s.userId), eq(schema.users.emailVerificationPending, true)))
          .returning({ id: schema.users.id });
        // Adresse confirmée depuis la liste (C12-067) : son restaurant était renommé et ses sessions fermées.
        if (!gone) return;
        await tx
          .update(schema.accountInvites)
          .set({ usedAt: now })
          .where(and(eq(schema.accountInvites.userId, s.userId), isNull(schema.accountInvites.usedAt)));
        await tx.delete(schema.sessions).where(eq(schema.sessions.userId, s.userId));
        await eraseSignupDetails(tx, s.organizationId);
        await writeAudit(tx, {
          organizationId: s.organizationId,
          userId: null,
          action: "auth.signup_purged",
          entityType: "user",
          entityId: s.userId,
          after: { reason: "adresse e-mail jamais confirmée" },
        });
        n++;
      });
    });
  }
  suite.conclure();
  return n;
}

/**
 * Recherche d'un SIRET depuis la page publique d'inscription (v0.348) : lecture seule de l'annuaire public des entreprises,
 * rien n'est enregistré. Limitée par adresse IP (la page est publique) et fermée quand l'inscription l'est.
 */
export async function lookupSiretForSignup(
  raw: string,
  meta: Meta,
  dbx: DB = defaultDb,
  fetcher?: DirectoryFetcher,
): Promise<CompanyFacts> {
  const avail = await signupAvailability(dbx);
  if (!avail.open) throw new DirectoryError(UNAVAILABLE_MESSAGE[avail.reason]);
  if (!(await reserverPlace(meta.ip, "signup_siret", 60, SIGNUP_LIMITS.siretLookupsPerIpHour, dbx)))
    throw new DirectoryError(
      "Trop de recherches depuis cette connexion : remplissez la fiche à la main ou réessayez dans une heure.",
    );
  const facts = await lookupCompanyFacts(String(raw ?? "").slice(0, 30), fetcher);
  if (!facts)
    throw new DirectoryError(
      "Aucune entreprise ne porte ce numéro dans l'annuaire public des entreprises : vérifiez-le, ou remplissez la fiche à la main.",
    );
  return facts;
}

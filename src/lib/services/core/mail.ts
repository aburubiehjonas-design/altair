/**
 * E-mails envoyés par ALTAIR depuis la boîte Gmail du porteur (lot 4, étape 6).
 * Connexion SMTP smtp.gmail.com:465 avec un mot de passe d'application Google, saisi dans ALTAIR et chiffré (secret-box).
 * Chaque e-mail passe par la file `email_outbox` : il est écrit avec l'action qui le provoque, puis envoyé juste après
 * (`deliverOutbox`), avec 5 essais au plus. Rien n'est envoyé tant que la boîte n'est pas configurée et testée.
 *
 * ALTAIR_MAIL_TRANSPORT=log (tests, e2e, poste de développement) : aucun envoi réseau, le message est seulement construit.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { openFileData } from "@/lib/team/file-crypt";
import nodemailer, { type SendMailOptions, type Transporter } from "nodemailer";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { coversAllEstablishments, requireAllEstablishments } from "@/lib/services/core/scope";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { dropPastMails, PAST_REASONS } from "@/lib/services/core/mail-perimes";
import { dropRefusedAlerts, settleNightMails } from "@/lib/services/core/night-mails";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionCommuneTenue, connexionInchangee } from "@/lib/services/core/sync-journal";
import { dansLaDuree } from "@/lib/mail/duree-totale";
import { noteApresEnvoi } from "@/lib/notify/note-envoi";
import { categoryOf } from "@/lib/notify/catalog";
import { maskLinkKeys } from "@/lib/mail/liens";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { SEND_ID_HEADER } from "@/lib/mail/retours";
import { listHeaders, REPLY_HINT } from "@/lib/mail/messages";
import { withoutTenant } from "@/lib/db/tenant";
import { platformMailOrganizationId } from "@/lib/services/platform/platform-settings";
import { BRAND_NAME, brandedHtml } from "@/lib/mail/layout";
import { LEGACY_HOSTS, siteUrl } from "@/lib/site/url";
import { DomainError } from "@/lib/errors";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export class MailError extends DomainError {}

export const MAIL_PROVIDER = "gmail";
/** Repère dans `public_config` : la panne de cette connexion a déjà été dite (voir connexions-coupees.ts). */
export const PANNE_SIGNALEE = "panneSignalee";
const MAX_ATTEMPTS = 5;
/** Réservation d'un e-mail pendant son envoi : passé ce délai (serveur arrêté en plein envoi), il redevient envoyable. */
const CLAIM_MIN = 60;
/** Attente avant le nouvel essai, selon le nombre d'essais déjà faits : 5 min, 15 min, 1 h, 4 h (5 essais sur environ 5 h 20). */
export const RETRY_DELAYS_MIN = [5, 15, 60, 240] as const;
export const nextAttempt = (attempts: number, now: Date) =>
  new Date(now.getTime() + (RETRY_DELAYS_MIN[Math.min(attempts, RETRY_DELAYS_MIN.length) - 1] ?? 5) * 60_000);
/** Au-delà, un e-mail resté en file ne part plus (un planning ou un code vieux de plusieurs semaines tromperait). */
export const STALE_DAYS = 7;
/** Début du motif d'un e-mail abandonné parce que trop ancien (relu par la supervision). */
export const STALE_REASON = "Resté en attente plus de";
/**
 * Lien de nouveau mot de passe envoyé par la boîte de la plateforme pour un restaurant inscrit en ligne (password-reset.ts) :
 * le texte (qui contient le lien) est effacé de la file dès l'envoi, dès l'échec définitif et au plus tard 2 heures après la
 * demande (lien valable 1 heure), y compris en mode « log ». Jamais renvoyé depuis la page : la personne refait une demande.
 */
export const PLATFORM_RESET_KIND = "mot_de_passe_plateforme";
/** Lien d'un dossier de contrôle envoyé par e-mail (v0.797) : effacé de la file après l'envoi, jamais renvoyé. */
export const INSPECTOR_LINK_KIND = "dossier_controle_lien";
/** Le lien de carte de fidélité (v0.571) ouvre la carte : effacé du journal une fois envoyé, comme les deux autres. */
/** Objet montré et gardé à la place de « Votre code de signature : 123456 ». */
const CODE_SUBJECT = "Votre code de signature";
export const ALWAYS_SCRUBBED: readonly string[] = [PLATFORM_RESET_KIND, "carte_fidelite_lien", INSPECTOR_LINK_KIND];
export const SCRUBBED_TEXT = "(lien masqué après envoi)";
/**
 * Seul e-mail qui part d'une organisation suspendue : celui qui l'annonce au propriétaire. Il est mis en file juste avant la
 * suspension ; la règle « suspendue : rien ne part » le retenait, et il partait à la réactivation (C14-049).
 */
export const SUSPENSION_KIND = "suspension";
/**
 * Accès arrêté faute d'abonnement : les e-mails du restaurant attendent, mais la sécurité du compte part, puisque ses membres
 * s'y connectent encore (C16-158).
 */
const KINDS_ACCES_ARRETE: string[] = [SUSPENSION_KIND, ...categoryOf("securite").kinds];
/** Types d'e-mails qu'on ne renvoie pas à la main : code expiré entre-temps, essai, ou lien effacé de la file. */
const NOT_RESENDABLE: string[] = ["signature_code", "test", "campagne_test", SUSPENSION_KIND, ...ALWAYS_SCRUBBED];

export interface MailConfig {
  address: string;
  senderName: string;
  appUrl: string;
  /** « plateforme » : boîte d'envoi d'ALTAIR, en secours d'un restaurant sans Gmail relié (v0.323). */
  via?: "plateforme";
}

export const mailSettingsSchema = z.object({
  address: z
    .string()
    .trim()
    .toLowerCase()
    .email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).")
    .max(200),
  senderName: z.string().trim().min(2, "Nom d'expéditeur obligatoire").max(80),
  /** Vide : garder le mot de passe déjà enregistré. */
  appPassword: z
    .string()
    .optional()
    .transform((v) => (v ?? "").replace(/\s+/g, "")),
});

/**
 * Adresse des liens dans les e-mails (v0.346) : l'adresse enregistrée avec la boîte, sauf si c'est une ancienne adresse
 * d'ALTAIR (altair.klencio.fr) : les liens pointent alors vers l'adresse officielle (altair.paris).
 */
export function mailAppUrl(stored: string | undefined | null, official: string = siteUrl()): string {
  const v = (stored ?? "").trim();
  if (!v) return official;
  try {
    return LEGACY_HOSTS.includes(new URL(v).hostname.toLowerCase()) ? official : v.replace(/\/+$/, "");
  } catch {
    return official;
  }
}

/** Organisation dont la boîte est la boîte d'envoi d'ALTAIR : ses e-mails partent au nom « ALTAIR ». */
async function platformOrgId(): Promise<string | null> {
  try {
    return await platformMailOrganizationId();
  } catch {
    return null;
  }
}

const sharedConnection = (organizationId: string) =>
  and(
    eq(schema.integrationConnections.organizationId, organizationId),
    eq(schema.integrationConnections.provider, MAIL_PROVIDER),
    isNull(schema.integrationConnections.establishmentId),
  );

async function connection(organizationId: string, dbx: DB | Tx) {
  const [c] = await dbx.select().from(schema.integrationConnections).where(sharedConnection(organizationId));
  return c ?? null;
}

/** Réglages affichables (jamais le mot de passe). */
export async function getMailSettings(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const c = await connection(ctx.organizationId, dbx);
  const cfg = (c?.publicConfig ?? {}) as Partial<MailConfig>;
  return {
    address: cfg.address ?? "",
    senderName: cfg.senderName ?? "",
    appUrl: cfg.appUrl ? mailAppUrl(cfg.appUrl) : "",
    hasPassword: !!c?.secretEnc,
    status: c?.status ?? "not_configured",
    verifiedAt: c?.lastSyncAt ?? null,
    lastError: c?.lastError ?? null,
  };
}

/** État de la boîte d'une organisation, sans contrôle de droit : réservé aux services de la plateforme (jamais le mot de passe). */
export async function mailboxSummary(organizationId: string, dbx: DB | Tx = defaultDb) {
  const c = await connection(organizationId, dbx);
  const cfg = (c?.publicConfig ?? {}) as Partial<MailConfig>;
  return {
    address: cfg.address ?? "",
    senderName: cfg.senderName ?? "",
    status: c?.status ?? "not_configured",
    active: !!(await activeMailConfig(organizationId, dbx)),
  };
}

/** Configuration utilisable pour envoyer, ou null : boîte non configurée, non testée ou désactivée. */
/**
 * Organisation suspendue par la plateforme : aucun e-mail ne part de sa boîte, ni mis en file (campagnes, automatisations,
 * rappels, réservations…), ni envoyé depuis la file. Les e-mails déjà en file restent en attente jusqu'à la réactivation. Exception : l'annonce de la suspension (SUSPENSION_KIND, deliverOutbox).
 */
/** Organisation suspendue, ou de démonstration (aucun e-mail ne part jamais d'une démonstration). */
const isSuspended = async (organizationId: string, dbx: DB | Tx) => (await sendingBlock(organizationId, dbx)) !== null;

/** Ce qui retient les e-mails d'une organisation : démonstration, suspension, accès arrêté faute d'abonnement, ou rien. */
async function sendingBlock(organizationId: string, dbx: DB | Tx): Promise<"demo" | "suspendue" | "arretee" | null> {
  const [o] = await dbx
    .select({
      suspendedAt: schema.organizations.suspendedAt,
      serviceStoppedAt: schema.organizations.serviceStoppedAt,
      isDemo: schema.organizations.isDemo,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  // Démonstration : rien ne part (seul le transport « log » des tests et de l'e2e construit les messages sans les envoyer).
  if (o?.isDemo && !logTransport()) return "demo";
  return o?.suspendedAt ? "suspendue" : o?.serviceStoppedAt ? "arretee" : null;
}

export async function activeMailConfig(organizationId: string, dbx: DB | Tx = defaultDb): Promise<MailConfig | null> {
  const c = await connection(organizationId, dbx);
  if (!c || c.status !== "connected" || !c.secretEnc) return null;
  if (await isSuspended(organizationId, dbx)) return null;
  const cfg = c.publicConfig as Partial<MailConfig>;
  return cfg.address && cfg.senderName && cfg.appUrl
    ? { address: cfg.address, senderName: cfg.senderName, appUrl: mailAppUrl(cfg.appUrl) }
    : null;
}

/**
 * Organisation qui envoie les e-mails de la plateforme, et sa boîte si elle est connectée et testée. `isTest` est renvoyé :
 * « mot de passe oublié » n'utilise cette boîte que si elle appartient à une organisation de test.
 * (Rangé ici depuis la v0.620 : platform-settings ne dépend plus de mail, ARC-08.)
 */
async function platformMailUnscoped(
  dbx: DB | Tx = defaultDb,
  env: Record<string, string | undefined> = process.env,
): Promise<{ organizationId: string; cfg: MailConfig; isTest: boolean } | null> {
  if (!encryptionAvailable()) return null;
  const organizationId = await platformMailOrganizationId(dbx, env);
  if (!organizationId) return null;
  const [org] = await dbx
    .select({
      isTest: schema.organizations.isTest,
      isDemo: schema.organizations.isDemo,
      suspendedAt: schema.organizations.suspendedAt,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  if (!org || org.isDemo || org.suspendedAt) return null;
  const cfg = await activeMailConfig(organizationId, dbx);
  return cfg ? { organizationId, cfg, isTest: org.isTest } : null;
}

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const platformMail = (...a: Parameters<typeof platformMailUnscoped>) =>
  withoutTenant(() => platformMailUnscoped(...a));

/**
 * Boîte ALTAIR en secours (v0.323, choix de Jonas le 11/12) : un restaurant qui n'a pas relié sa boîte Gmail envoie quand même
 * les e-mails de son équipe (plannings, documents et périodes à signer, invitations, notifications, bons de commande) depuis la
 * boîte d'envoi de la plateforme, au nom du restaurant (« <Restaurant> via ALTAIR »). Garde-fous : boîte de la plateforme
 * connectée ET appartenant à l'exploitant (organisation de test), restaurant ni de démonstration ni suspendu, au plus
 * PLATFORM_FALLBACK_PER_HOUR e-mails par heure et PLATFORM_FALLBACK_PER_DAY par jour et par restaurant, et au plus
 * PLATFORM_FALLBACK_GLOBAL_PER_DAY envois par jour pour toute la plateforme (limite de Gmail, environ 500 par jour) : au-delà,
 * les e-mails attendent en file. Campagnes, réservations, devis et réponses aux clients restent réservés à la boîte du restaurant.
 */
export const PLATFORM_FALLBACK_PER_HOUR = 40;
export const PLATFORM_FALLBACK_PER_DAY = 150;
export const PLATFORM_FALLBACK_GLOBAL_PER_DAY = 450;
export const PLATFORM_FALLBACK_FOOTER = "E-mail envoyé par ALTAIR pour le compte de";

/**
 * Restaurant inscrit depuis moins de PLATFORM_FALLBACK_NEW_DAYS jours (audit sécurité S-03, v0.533) : l'inscription est ouverte sans
 * vérification de l'adresse, un compte créé pour envoyer de l'hameçonnage au nom d'ALTAIR n'a donc qu'un petit quota. Au-delà,
 * le quota normal s'applique ; un restaurant pressé relie sa propre boîte Gmail (aucune limite d'ALTAIR).
 * Audit 60 métiers A-03 (v0.552) : 20 par heure et 60 par jour (au lieu de 5 et 10) pour inviter une équipe de 20 le premier jour.
 */
export const PLATFORM_FALLBACK_NEW_DAYS = 7;
export const PLATFORM_FALLBACK_NEW_PER_HOUR = 20;
export const PLATFORM_FALLBACK_NEW_PER_DAY = 60;

/** Quota de la boîte ALTAIR en secours selon l'ancienneté du restaurant. Règle pure. */
export function fallbackLimits(orgCreatedAt: Date | null, now = new Date()): { hour: number; day: number } {
  const young = !orgCreatedAt || now.getTime() - orgCreatedAt.getTime() < PLATFORM_FALLBACK_NEW_DAYS * 86_400_000;
  return young
    ? { hour: PLATFORM_FALLBACK_NEW_PER_HOUR, day: PLATFORM_FALLBACK_NEW_PER_DAY }
    : { hour: PLATFORM_FALLBACK_PER_HOUR, day: PLATFORM_FALLBACK_PER_DAY };
}

/**
 * Nom du restaurant dans l'expéditeur « <nom> via ALTAIR » (S-03) : ni adresse e-mail, ni lien, ni caractère qui imite une
 * adresse ou un en-tête ; 40 caractères au plus. Un nom vide devient « Votre restaurant ». Règle pure.
 */
export function senderLabel(name: string): string {
  const clean = name
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\S+@\S+/g, "")
    .replace(/\b(?:https?:\/\/|www\.)\S*/gi, "")
    .replace(/[<>"@:;,\\/|[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    .trim();
  return clean || "Votre restaurant";
}

/**
 * Part du quota de secours que les alertes peuvent prendre (audit 360°, chantier 16, tour 13) : une journée chargée en alertes
 * empêchait d'envoyer une invitation ou un planning. Le reste est gardé pour eux ; l'alerte reste dans la cloche et sur le téléphone.
 */
export const PLATFORM_FALLBACK_ALERT_SHARE = 2 / 3;
/**
 * Réserve au-delà du quota de secours pour les e-mails qui protègent une personne (mot de passe, e-mail ou IBAN changé, compte
 * visé, code de signature) : 10 de plus par heure pour un restaurant installé. Une heure d'envois chargée, ou remplie exprès,
 * suffisait à changer l'IBAN d'un salarié sans qu'il l'apprenne (C16-197). Le plafond reste, la boîte n'est jamais ouverte sans limite.
 */
export const PLATFORM_FALLBACK_SECURITY_SHARE = 5 / 4;
type QuotaPart = "alerte" | "equipe" | "securite";
const QUOTA_SHARE: Record<QuotaPart, number> = {
  alerte: PLATFORM_FALLBACK_ALERT_SHARE,
  equipe: 1,
  securite: PLATFORM_FALLBACK_SECURITY_SHARE,
};

async function fallbackQuotaLeft(
  organizationId: string,
  dbx: DB | Tx,
  now = new Date(),
  part: QuotaPart = "equipe",
): Promise<boolean> {
  const [org] = await dbx
    .select({ createdAt: schema.organizations.createdAt })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  const limit = fallbackLimits(org?.createdAt ?? null, now);
  const o = schema.emailOutbox;
  const [r] = await dbx
    .select({
      hour: sql<number>`count(*) FILTER (WHERE ${o.createdAt} > ${new Date(now.getTime() - 3_600_000)})::int`,
      day: sql<number>`count(*)::int`,
    })
    .from(o)
    .where(
      and(
        eq(o.organizationId, organizationId),
        eq(o.via, "plateforme"),
        gt(o.createdAt, new Date(now.getTime() - 86_400_000)),
      ),
    );
  const share = QUOTA_SHARE[part];
  return (r?.hour ?? 0) < Math.floor(limit.hour * share) && (r?.day ?? 0) < Math.floor(limit.day * share);
}

/**
 * Il reste de la place dans la limite d'envoi de cette boîte (audit Achats AC-02, v0.587) : toujours vrai pour la boîte du
 * restaurant, compteurs heure et jour pour la boîte ALTAIR de secours. Permet de dire « limite d'envoi atteinte » au lieu
 * d'« adresse invalide » quand enqueueMail refuse.
 */
export async function mailQuotaLeft(
  organizationId: string,
  cfg: MailConfig,
  dbx: DB | Tx = defaultDb,
): Promise<boolean> {
  return cfg.via !== "plateforme" || fallbackQuotaLeft(organizationId, dbx);
}

/**
 * Pas de boîte d'envoi parce que la boîte ALTAIR de secours a atteint la limite du restaurant (AC-02, audit Achats du
 * 18/12/2026) : teamMailConfig renvoie alors null, comme pour « aucune boîte ». À distinguer pour le dire à l'écran.
 */
export async function mailLimitReached(organizationId: string, dbx: DB | Tx = defaultDb): Promise<boolean> {
  if (await activeMailConfig(organizationId, dbx)) return false;
  const p = await platformMail();
  if (!p || !p.isTest || p.organizationId === organizationId) return false;
  return !(await fallbackQuotaLeft(organizationId, dbx));
}

/**
 * Boîte qui porte les e-mails de l'équipe, pour le dire à l'écran : celle du restaurant, celle d'ALTAIR, celle d'ALTAIR arrivée à
 * sa limite (« limite » : tout repart dans l'heure ou le lendemain, il n'y a rien à activer), ou null.
 */
export async function teamMailState(
  organizationId: string,
  dbx: DB | Tx = defaultDb,
): Promise<"restaurant" | "plateforme" | "limite" | null> {
  const cfg = await teamMailConfig(organizationId, dbx);
  if (cfg) return cfg.via === "plateforme" ? "plateforme" : "restaurant";
  return (await mailLimitReached(organizationId, dbx)) ? "limite" : null;
}

/** Boîte de la plateforme utilisable en secours (avec son mot de passe chiffré), ou null. */
async function platformSender(): Promise<{ organizationId: string; cfg: MailConfig; secretEnc: string } | null> {
  const p = await platformMail();
  if (!p || !p.isTest) return null;
  // Sans isolation (ADR-180) : lecture de la boîte de l'organisation de l'exploitant, depuis l'envoi d'un autre restaurant.
  const c = await withoutTenant(() => connection(p.organizationId, defaultDb));
  return c?.secretEnc ? { organizationId: p.organizationId, cfg: p.cfg, secretEnc: c.secretEnc } : null;
}

/**
 * Boîte d'ALTAIR lue pour les mercuriales reçues par e-mail (v0.694) : la boîte d'envoi de la plateforme (même
 * mot de passe d'application Google, qui ouvre aussi l'IMAP), seulement si elle appartient à l'exploitant. null sinon.
 * Le mot de passe déchiffré ne sort jamais de cette lecture vers une page.
 */
export async function platformInboxBox(): Promise<{ user: string; pass: string } | null> {
  const p = await platformSender();
  if (!p) return null;
  try {
    return { user: p.cfg.address, pass: open(p.secretEnc) };
  } catch {
    return null;
  }
}

/**
 * Boîte d'envoi des e-mails d'équipe : celle du restaurant si elle est active, sinon la boîte ALTAIR en secours (via « plateforme »),
 * sinon null. À ne pas utiliser pour un e-mail adressé à la boîte du restaurant elle-même (cfg.address) : utiliser activeMailConfig.
 */
export async function teamMailConfig(
  organizationId: string,
  dbx: DB | Tx = defaultDb,
  part: QuotaPart = "equipe",
): Promise<MailConfig | null> {
  return (await activeMailConfig(organizationId, dbx)) ?? altairMailConfig(organizationId, dbx, part);
}

/**
 * Boîte d'envoi d'un code personnel (C13-080) : celle d'ALTAIR d'abord, celle du restaurant si elle manque ou a atteint sa
 * limite. Un code qui prouve l'identité d'une personne ne laisse pas de copie dans une boîte partagée.
 */
export async function personalMailConfig(organizationId: string, dbx: DB | Tx = defaultDb): Promise<MailConfig | null> {
  return (await altairMailConfig(organizationId, dbx, "securite")) ?? activeMailConfig(organizationId, dbx);
}

/** Boîte ALTAIR au nom du restaurant, ou null (absente, restaurant de démonstration ou suspendu, limite atteinte). */
async function altairMailConfig(
  organizationId: string,
  dbx: DB | Tx,
  part: QuotaPart = "equipe",
): Promise<MailConfig | null> {
  const [org] = await dbx
    .select({
      name: schema.organizations.name,
      isDemo: schema.organizations.isDemo,
      suspendedAt: schema.organizations.suspendedAt,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  if (!org || org.isDemo || org.suspendedAt) return null;
  const p = await platformMail();
  if (!p || !p.isTest || p.organizationId === organizationId) return null;
  if (!(await fallbackQuotaLeft(organizationId, dbx, new Date(), part))) return null;
  return {
    address: p.cfg.address,
    senderName: `${senderLabel(org.name)} via ALTAIR`,
    appUrl: mailAppUrl(p.cfg.appUrl),
    via: "plateforme",
  };
}

/** Enregistre la boîte puis la teste (connexion SMTP et e-mail de test à la boîte elle-même). */
export const saveMailSettings = recommenceSiDoublon(saveMailSettingsUneFois);
async function saveMailSettingsUneFois(
  ctx: AccessContext,
  input: z.input<typeof mailSettingsSchema>,
  appUrl: string,
  dbx: DB = defaultDb,
  /** Adresse changée, dans la transaction (avis au propriétaire : `connectMailbox`). */
  onNewAddress?: (tx: Tx, address: string) => Promise<void>,
) {
  assertPermission(ctx, "connect.manage");
  await requireAllEstablishments(ctx, dbx);
  const v = mailSettingsSchema.parse(input);
  if (!/^https?:\/\/[\w.-]+(:\d+)?$/.test(appUrl)) throw new MailError("Adresse de l'application inconnue.");
  const existing = await connection(ctx.organizationId, dbx);
  if (v.appPassword && !/^[a-z]{16}$/i.test(v.appPassword))
    throw new MailError("Le mot de passe d'application Google compte 16 lettres (les espaces sont ignorés).");
  if (!v.appPassword && !existing?.secretEnc) throw new MailError("Saisissez le mot de passe d'application Google.");
  if (v.appPassword && !encryptionAvailable())
    throw new MailError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const known = existing?.publicConfig as Partial<MailConfig> | undefined;
  const sameAddress = known?.address === v.address;
  if (!v.appPassword && !sameAddress)
    throw new MailError("Nouvelle adresse : saisissez aussi son mot de passe d'application Google.");
  // Une faute de frappe ne coupe pas une boîte qui marche (C07-041) : les nouveaux accès sont essayés avant de remplacer.
  if (existing?.status === "connected" && v.appPassword) {
    try {
      await checkLogin(v.address, v.appPassword);
    } catch (e) {
      throw new MailError(`Rien n'a changé, ${known?.address ?? "l'ancienne boîte"} reste reliée. ${explain(e)}`);
    }
  }
  const secretEnc = v.appPassword ? seal(v.appPassword) : existing!.secretEnc!;
  const publicConfig: MailConfig = { address: v.address, senderName: v.senderName, appUrl };
  // Nom de l'expéditeur seul : la boîte reste en service pendant le test.
  const working = existing?.status === "connected" && !v.appPassword;
  const values = {
    status: working ? ("connected" as const) : ("pending_verification" as const),
    publicConfig,
    secretEnc,
    lastError: null,
  };
  await dbx.transaction(async (tx) => {
    await connexionCommuneTenue(tx, ctx.organizationId, MAIL_PROVIDER);
    // Relue une fois tenue (C12-099) : renommer l'expéditeur pendant qu'un collègue relie une autre boîte remettait l'ancienne.
    const enPlace = await connection(ctx.organizationId, tx);
    const adresseEnPlace = (enPlace?.publicConfig as Partial<MailConfig> | undefined)?.address;
    if (!v.appPassword && (enPlace?.secretEnc !== existing?.secretEnc || adresseEnPlace !== known?.address))
      throw new MailError("Quelqu'un vient de changer cette boîte : rechargez la page, puis recommencez.", {
        code: "conflit",
      });
    if (enPlace) {
      const C = schema.integrationConnections;
      await tx.update(C).set(values).where(eq(C.id, enPlace.id));
      // Ligne en double laissée avant la C12-096 : elle garderait l'ancien mot de passe.
      await tx.delete(C).where(and(sharedConnection(ctx.organizationId), ne(C.id, enPlace.id)));
    } else
      await tx
        .insert(schema.integrationConnections)
        .values({ organizationId: ctx.organizationId, provider: MAIL_PROVIDER, ...values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.configure",
      entityType: "integration",
      entityId: null,
      after: { address: v.address, senderName: v.senderName, passwordChanged: !!v.appPassword },
    });
    if (adresseEnPlace !== v.address) await onNewAddress?.(tx, v.address);
  });
  return testMail(ctx, dbx);
}

/** Vérifie la connexion à Gmail et s'envoie un e-mail de test. Le statut passe à « Connecté » ou « En erreur ». */
export async function testMail(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ ok: boolean; error: string | null }> {
  assertPermission(ctx, "connect.manage");
  await requireAllEstablishments(ctx, dbx);
  const c = await connection(ctx.organizationId, dbx);
  if (!c?.secretEnc) throw new MailError("Aucune boîte configurée.");
  const cfg = c.publicConfig as MailConfig;
  try {
    const t = await checkLogin(cfg.address, open(c.secretEnc));
    const isPlatform = (await platformOrgId()) === ctx.organizationId;
    const name = isPlatform ? BRAND_NAME : cfg.senderName;
    const subject = "ALTAIR : envoi d'e-mails activé";
    const text = `Bonjour,\n\nCet e-mail confirme qu'ALTAIR peut envoyer des messages depuis ${cfg.address} : invitations, plannings, réponses aux demandes d'absence et documents à signer.\n\n${name}`;
    await envoyer(t, {
      from: { name, address: cfg.address },
      to: cfg.address,
      subject,
      text,
      html: brandedHtml(text, { subject, sender: name, platform: isPlatform }),
    });
    await dbx.transaction(async (tx) => {
      await tx
        .update(schema.integrationConnections)
        .set({ status: "connected", lastSyncAt: new Date(), lastError: null })
        .where(connexionInchangee(c));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "mail.test",
        entityType: "integration",
        after: { ok: true },
      });
    });
    return { ok: true, error: null };
  } catch (e) {
    const error = explain(e);
    // Panne passagère de Gmail ou du réseau : une boîte déjà reliée le reste, ses e-mails repartiront tout seuls.
    await dbx.transaction(async (tx) => {
      if (c.status !== "connected" || !isPassing(e))
        await tx
          .update(schema.integrationConnections)
          .set({
            status: "error",
            lastError: error,
            // La personne qui teste voit l'erreur : pas de notification en plus.
            publicConfig: sql`${schema.integrationConnections.publicConfig} || ${JSON.stringify({ [PANNE_SIGNALEE]: true })}::jsonb`,
          })
          .where(connexionInchangee(c));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "mail.test",
        entityType: "integration",
        after: { ok: false, error },
      });
    });
    return { ok: false, error };
  }
}

/** Arrête les envois et efface le mot de passe enregistré. Rend le nombre d'e-mails en attente qui ne partiront pas. */
export async function disconnectMail(ctx: AccessContext, dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "connect.manage");
  await requireAllEstablishments(ctx, dbx);
  return dbx.transaction(async (tx) => {
    await connexionCommuneTenue(tx, ctx.organizationId, MAIL_PROVIDER);
    // Toutes les lignes : deux propriétaires qui reliaient au même instant en laissaient deux (C12-096).
    const coupees = await tx
      .update(schema.integrationConnections)
      .set({ status: "disabled", secretEnc: null, lastError: null })
      .where(sharedConnection(ctx.organizationId))
      .returning({ id: schema.integrationConnections.id });
    if (!coupees.length) return 0;
    const lost = await tx
      .update(schema.emailOutbox)
      .set({ status: "echec", lastError: "Boîte déliée avant l'envoi" })
      .where(
        and(
          eq(schema.emailOutbox.organizationId, ctx.organizationId),
          eq(schema.emailOutbox.status, "en_attente"),
          // Ceux confiés à la boîte ALTAIR ne dépendent pas de cette boîte : ils partent quand même.
          isNull(schema.emailOutbox.via),
        ),
      )
      .returning({ id: schema.emailOutbox.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.disconnect",
      entityType: "integration",
      after: { mailsCancelled: lost.length },
    });
    return lost.length;
  });
}

export interface OutgoingMail {
  kind: string;
  to: string;
  subject: string;
  text: string;
  signatureRequestId?: string | null;
  /** URL https de désabonnement en un clic (campagnes). */ listUnsubscribe?: string | null;
  /** Campagnes, client d'accord pour la mesure : adresse https du pixel d'ouverture (version HTML seulement). */
  trackingPixel?: string | null;
  /** Pièce jointe PDF déjà stockée dans email_attachments (rapports programmés, v0.88). */ attachmentId?:
    string | null;
  /** Alerte du centre de notifications : ne prend pas la part du quota gardée aux invitations et aux documents. */
  alert?: boolean;
  /** Protège une personne (compte, IBAN, code de signature) : peut prendre la réserve gardée au-delà du quota de secours. */
  security?: boolean;
  /** Pas avant cette heure (alerte de la nuit gardée pour le matin). */
  notBefore?: Date | null;
}

/**
 * Met un e-mail en file, dans la transaction de l'action qui le provoque. Sans boîte active : rien (renvoie false).
 * L'envoi se fait ensuite avec `deliverOutbox`.
 */
export async function enqueueMail(
  dbx: DB | Tx,
  organizationId: string,
  mail: OutgoingMail,
  cfg?: MailConfig | null,
): Promise<boolean> {
  return !!(await enqueueMailId(dbx, organizationId, mail, cfg));
}

/** Comme `enqueueMail`, renvoie l'identifiant de l'e-mail en file (historique du centre de notifications), ou null. */
export async function enqueueMailId(
  dbx: DB | Tx,
  organizationId: string,
  mail: OutgoingMail,
  cfg?: MailConfig | null,
): Promise<string | null> {
  const active = cfg === undefined ? await activeMailConfig(organizationId, dbx) : cfg;
  if (!active) return null;
  // Boîte ALTAIR en secours : limite par heure et par jour vérifiée à chaque e-mail (un envoi groupé ne la dépasse pas).
  const part = mail.security ? "securite" : mail.alert ? "alerte" : "equipe";
  if (active.via === "plateforme" && !(await fallbackQuotaLeft(organizationId, dbx, new Date(), part))) return null;
  const to = mail.to.trim().toLowerCase();
  if (!z.string().email().safeParse(to).success) return null;
  const [row] = await dbx
    .insert(schema.emailOutbox)
    .values({
      organizationId,
      kind: mail.kind,
      toEmail: to,
      subject: mail.subject.slice(0, 200),
      text: mail.text,
      signatureRequestId: mail.signatureRequestId ?? null,
      attachmentId: mail.attachmentId ?? null,
      listUnsubscribe: mail.listUnsubscribe?.startsWith("https://") ? mail.listUnsubscribe : null,
      trackingPixel: mail.trackingPixel?.startsWith("https://") ? mail.trackingPixel : null,
      via: active.via ?? null,
      nextAttemptAt: mail.notBefore ?? null,
    })
    .returning({ id: schema.emailOutbox.id });
  return row?.id ?? null;
}

const logTransport = () => process.env.ALTAIR_MAIL_TRANSPORT === "log";

function transporter(user: string, pass: string): Transporter {
  if (logTransport()) return nodemailer.createTransport({ jsonTransport: true });
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/** Durée d'un envoi au plus, pièces jointes comprises : un serveur trop lent ne retient pas les e-mails des autres. */
const SEND_MS = 3 * 60_000;
const envoyer = (t: Transporter, mail: SendMailOptions) => dansLaDuree(SEND_MS, () => t.sendMail(mail));

/** Ouvre la boîte (identification seule, aucun e-mail). Lève l'erreur de Gmail. */
async function checkLogin(user: string, pass: string): Promise<Transporter> {
  const t = transporter(user, pass);
  if (!logTransport()) await dansLaDuree(SEND_MS, () => t.verify());
  // Mode « log » (tests, e2e) : adresses qui simulent un refus d'identification et un serveur injoignable.
  else if (user.endsWith("@refus-identification.invalid")) throw Object.assign(new Error("simulé"), { code: "EAUTH" });
  else if (user.endsWith("@injoignable.invalid")) throw Object.assign(new Error("simulé"), { code: "ETIMEDOUT" });
  return t;
}

/** Erreur qui passe toute seule : réseau, limite du jour, ralentissement demandé par Gmail. */
const isPassing = (e: unknown) =>
  isDailyQuota(e) ||
  ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes((e as SmtpError).code ?? "") ||
  [421, 454].includes((e as SmtpError).responseCode ?? 0);

type SmtpError = { code?: string; command?: string; responseCode?: number; message?: string };

/**
 * Le serveur d'envoi ne répond pas du tout (panne de Gmail ou du réseau), et non pour ce seul e-mail : la connexion est refaite
 * à vide pour le savoir. L'essai n'est alors pas compté : une panne de plus de cinq heures perdait tous les e-mails (C16-186).
 */
async function boxUnreachable(t: Transporter, e: unknown, to: string): Promise<boolean> {
  const err = e as SmtpError;
  if (err.command !== "CONN" || !["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes(err.code ?? "")) return false;
  if (logTransport()) return to.endsWith("@boite-injoignable.invalid");
  try {
    await dansLaDuree(SEND_MS, () => t.verify());
    return false;
  } catch (again) {
    return isPassing(again);
  }
}

/** Limite d'envoi du jour de la boîte Gmail atteinte : code 550 lui aussi, mais « 5.4.5 », et l'e-mail peut repartir plus tard. */
export const isDailyQuota = (e: unknown) =>
  /\b5\.4\.5\b|daily (user )?sending (limit|quota)/i.test((e as SmtpError).message ?? "");

/** Refus définitif de l'adresse ou du message : inutile de réessayer quatre fois. */
export const isPermanentRefusal = (e: unknown) =>
  [550, 551, 553].includes((e as SmtpError).responseCode ?? 0) && !isDailyQuota(e);

function explain(e: unknown): string {
  const err = e as SmtpError;
  if (isDailyQuota(e)) return "Limite d'envoi du jour de Gmail atteinte : l'e-mail repart automatiquement plus tard.";
  if (err.code === "EAUTH" || err.responseCode === 535 || err.responseCode === 534)
    return "Gmail refuse l'identification : vérifiez l'adresse et le mot de passe d'application (validation en deux étapes activée sur le compte Google).";
  if (err.code === "ECONNECTION" || err.code === "ETIMEDOUT" || err.code === "ESOCKET" || err.code === "EDNS")
    return "Impossible de joindre le serveur de Gmail depuis ALTAIR pour l'instant.";
  if (isPermanentRefusal(e)) return ADDRESS_REFUSED;
  if (err.responseCode === 421 || err.responseCode === 454)
    return "Gmail limite temporairement les envois : nouvel essai plus tard.";
  return (err.message ?? "Erreur inconnue").slice(0, 300);
}

/**
 * Un client qui se désabonne (ou dont l'accord est retiré) après la mise en file ne reçoit plus la newsletter encore en attente :
 * une campagne part par lots, et un e-mail refusé est réessayé pendant des heures, voire renvoyé à la main (C04-187).
 * Seulement un refus plus récent que l'e-mail, sans aucune fiche d'accord à la même adresse.
 */
async function dropRefusedCampaigns(organizationId: string, dbx: DB) {
  const o = schema.emailOutbox;
  await dbx.delete(o).where(
    and(
      eq(o.organizationId, organizationId),
      eq(o.kind, "campagne"),
      eq(o.status, "en_attente"),
      sql`exists (select 1 from customers c where c.organization_id = ${organizationId}
        and lower(c.email) = lower(${o.toEmail}) and not c.consent_email and c.consent_email_at >= ${o.createdAt})`,
      sql`not exists (select 1 from customers c where c.organization_id = ${organizationId}
        and lower(c.email) = lower(${o.toEmail}) and c.consent_email)`,
    ),
  );
}

/**
 * Envoie les e-mails en attente d'une organisation (5 essais au plus par e-mail, avec une attente croissante
 * entre deux essais : voir RETRY_DELAYS_MIN). Ne lève jamais d'erreur. Chaque e-mail est réservé avant l'envoi
 * (SELECT … FOR UPDATE SKIP LOCKED, puis prochain essai repoussé de CLAIM_MIN minutes) : deux passes simultanées ne l'envoient pas deux fois.
 *
 * Sans isolation (ADR-180), même demandé depuis une page (« Renvoyer », « Tester ») : la file lue est celle de cette
 * organisation seulement, mais un refus se signale dans une autre quand l'e-mail part de la boîte d'ALTAIR (C13-221).
 */
export const deliverOutbox = (...a: Parameters<typeof deliverOutboxUnscoped>) =>
  withoutTenant(() => deliverOutboxUnscoped(...a));
async function deliverOutboxUnscoped(
  organizationId: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  let sent = 0,
    failed = 0;
  let claimed: (typeof schema.emailOutbox.$inferSelect)[] = [];
  const lease = new Date(now.getTime() + CLAIM_MIN * 60_000);
  const done = new Set<string>();
  try {
    const block = await sendingBlock(organizationId, dbx);
    if (block === "demo") return { sent, failed };
    await settleNightMails(organizationId, dbx, now, async () => {
      const cfg = (await activeMailConfig(organizationId, dbx)) ?? (await platformMail())?.cfg;
      return cfg?.appUrl ?? null;
    });
    await dropRefusedAlerts(organizationId, dbx, now);
    await dropPastMails(organizationId, dbx, now);
    const c = await connection(organizationId, dbx);
    const own =
      c?.secretEnc && c.status === "connected"
        ? { c, secretEnc: c.secretEnc, cfg: c.publicConfig as MailConfig }
        : null;
    // E-mails mis en file par la boîte ALTAIR en secours : envoyés par la boîte de la plateforme, sauf si elle a atteint sa limite du jour.
    const plat = await platformSender();
    const platOk =
      !!plat &&
      (await withoutTenant(async () => {
        const [r] = await defaultDb
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.emailOutbox)
          .where(
            and(
              eq(schema.emailOutbox.via, "plateforme"),
              eq(schema.emailOutbox.status, "envoye"),
              gt(schema.emailOutbox.sentAt, new Date(now.getTime() - 86_400_000)),
            ),
          );
        return (r?.n ?? 0) < PLATFORM_FALLBACK_GLOBAL_PER_DAY;
      }));
    if (!own && !platOk) return { sent, failed };
    const route =
      own && platOk ? undefined : own ? isNull(schema.emailOutbox.via) : eq(schema.emailOutbox.via, "plateforme");
    const [org] = await dbx
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId))
      .limit(1);
    // Boîte d'envoi d'ALTAIR elle-même : ses e-mails partent au nom « ALTAIR » (v0.346), quel que soit le nom saisi dans les réglages.
    const isPlatformOrg = (await platformOrgId()) === organizationId;
    await dropRefusedCampaigns(organizationId, dbx);
    // Les e-mails sont réservés avant l'envoi (verrou de ligne sans attente, puis prochain essai repoussé) :
    // deux envois lancés en même temps (planificateur, action d'un utilisateur) n'envoient jamais le même e-mail deux fois.
    const pending = await dbx.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(schema.emailOutbox)
        .where(
          and(
            eq(schema.emailOutbox.organizationId, organizationId),
            eq(schema.emailOutbox.status, "en_attente"),
            lt(schema.emailOutbox.attempts, MAX_ATTEMPTS),
            gt(schema.emailOutbox.createdAt, new Date(now.getTime() - STALE_DAYS * 86_400_000)),
            or(isNull(schema.emailOutbox.nextAttemptAt), lte(schema.emailOutbox.nextAttemptAt, now)),
            route,
            block === "suspendue" ? eq(schema.emailOutbox.kind, SUSPENSION_KIND) : undefined,
            block === "arretee" ? inArray(schema.emailOutbox.kind, KINDS_ACCES_ARRETE) : undefined,
          ),
        )
        // La newsletter en dernier : une alerte de température attendait derrière des centaines de clients (C16-139).
        .orderBy(sql`${schema.emailOutbox.kind} = 'campagne'`, asc(schema.emailOutbox.createdAt))
        .limit(50)
        .for("update", { skipLocked: true });
      if (rows.length)
        await tx
          .update(schema.emailOutbox)
          .set({ nextAttemptAt: lease })
          .where(
            inArray(
              schema.emailOutbox.id,
              rows.map((m) => m.id),
            ),
          );
      return rows;
    });
    if (!pending.length) return { sent, failed };
    claimed = pending;
    let tOwn: Transporter | null = null,
      tPlat: Transporter | null = null;
    const signIds = pending.map((m) => m.signatureRequestId).filter((x): x is string => !!x);
    const docs = signIds.length
      ? await dbx
          .select({
            id: schema.signatureRequests.id,
            pdf: schema.signatureRequests.signedPdf,
            fileName: schema.signatureRequests.fileName,
          })
          .from(schema.signatureRequests)
          .where(
            and(
              inArray(schema.signatureRequests.id, signIds),
              eq(schema.signatureRequests.organizationId, organizationId),
            ),
          )
      : [];
    const attIds = [...new Set(pending.map((m) => m.attachmentId).filter((x): x is string => !!x))];
    const atts = attIds.length
      ? await dbx
          .select({
            id: schema.emailAttachments.id,
            fileName: schema.emailAttachments.fileName,
            content: schema.emailAttachments.content,
            mime: schema.emailAttachments.mime,
          })
          .from(schema.emailAttachments)
          .where(
            and(
              inArray(schema.emailAttachments.id, attIds),
              eq(schema.emailAttachments.organizationId, organizationId),
            ),
          )
      : [];
    const boxClosed = new Set<boolean>();
    const stopAt = Date.now() + (CLAIM_MIN / 2) * 60_000;
    for (const m of pending) {
      // Limite du jour atteinte ou serveur injoignable : les suivants seraient refusés aussi, ils restent en file.
      if (boxClosed.has(m.via === "plateforme")) continue;
      // Serveur très lent : la suite attend la passe suivante, sinon la réservation expirerait et l'e-mail partirait deux fois.
      if (Date.now() > stopAt) break;
      const doc = docs.find((d) => d.id === m.signatureRequestId);
      const att = m.attachmentId ? atts.find((a) => a.id === m.attachmentId) : undefined;
      // Pièce jointe purgée (envoi très tardif ou renvoi) : l'e-mail part sans elle et le dit.
      const attachmentGone = !!m.attachmentId && !att?.content;
      const viaPlat = m.via === "plateforme";
      const sender = viaPlat
        ? { address: plat!.cfg.address, senderName: `${org?.name ?? "Votre restaurant"} via ALTAIR`.slice(0, 80) }
        : { address: own!.cfg.address, senderName: isPlatformOrg ? BRAND_NAME : own!.cfg.senderName };
      try {
        const t = viaPlat
          ? (tPlat ??= transporter(plat!.cfg.address, open(plat!.secretEnc)))
          : (tOwn ??= transporter(own!.cfg.address, open(own!.secretEnc)));
        // Mode « log » (tests, e2e) : une adresse en « @refus-temporaire.invalid » simule un refus temporaire de Gmail.
        if (logTransport() && m.toEmail.endsWith("@boite-injoignable.invalid"))
          throw Object.assign(new Error("simulé"), { code: "ETIMEDOUT", command: "CONN" });
        if (logTransport() && m.toEmail.endsWith("@refus-temporaire.invalid"))
          throw Object.assign(new Error("simulé"), { responseCode: 421 });
        // « @refus-definitif.invalid » et « @limite-du-jour.invalid » simulent les deux refus 550 de Gmail.
        if (logTransport() && m.toEmail.endsWith("@refus-definitif.invalid"))
          throw Object.assign(new Error("550 5.1.1 simulé"), { responseCode: 550 });
        if (logTransport() && m.toEmail.endsWith("@limite-du-jour.invalid"))
          throw Object.assign(new Error("550 5.4.5 Daily user sending limit exceeded"), { responseCode: 550 });
        const body = viaPlat ? m.text.replaceAll(REPLY_HINT, "") : m.text;
        const text =
          (attachmentGone ? `${body}\n\n(Pièce jointe non disponible : PDF disponible dans ALTAIR.)` : body) +
          (viaPlat
            ? `\n\n--\n${PLATFORM_FALLBACK_FOOTER} ${senderLabel(org?.name ?? "")}. Merci de ne pas répondre à cet e-mail : pour toute question, adressez-vous directement au restaurant.`
            : "");
        await envoyer(t, {
          from: { name: sender.senderName, address: sender.address },
          replyTo: viaPlat ? undefined : sender.address,
          to: m.toEmail,
          subject: m.subject,
          text,
          html: brandedHtml(text, {
            subject: m.subject,
            sender: viaPlat ? (org?.name ?? BRAND_NAME) : sender.senderName,
            platform: viaPlat || isPlatformOrg,
            pixel: m.trackingPixel,
          }),
          headers: {
            [SEND_ID_HEADER]: m.id,
            ...(m.listUnsubscribe ? listHeaders(m.listUnsubscribe, sender.address) : {}),
          },
          attachments:
            m.kind === "signature_faite" && doc?.pdf
              ? [
                  {
                    filename: doc.fileName.replace(/\.pdf$/, "-signe.pdf"),
                    content: openFileData(doc.pdf),
                    contentType: "application/pdf",
                  },
                ]
              : att?.content
                ? [{ filename: att.fileName, content: Buffer.from(att.content), contentType: att.mime }]
                : undefined,
        });
        // Un code de signature, un lien d'invitation ou de nouveau mot de passe ne restent pas lisibles en base une fois envoyés.
        const scrub = ALWAYS_SCRUBBED.includes(m.kind)
          ? { text: SCRUBBED_TEXT }
          : logTransport()
            ? {}
            : m.kind === "signature_code"
              ? { subject: CODE_SUBJECT, text: "(code masqué après envoi)" }
              : m.kind === "invitation" || m.kind === "inscription"
                ? { text: SCRUBBED_TEXT }
                : { text: maskLinkKeys(m.text) };
        done.add(m.id);
        sent++;
        // La base peut refuser à cet instant (redémarrage, verrou) : l'erreur passait pour un refus de Gmail et l'e-mail repartait (C16-185).
        await noteApresEnvoi("mail", () =>
          dbx
            .update(schema.emailOutbox)
            .set({
              status: "envoye",
              sentAt: new Date(),
              attempts: m.attempts + 1,
              lastError: null,
              nextAttemptAt: null,
              ...scrub,
            })
            .where(eq(schema.emailOutbox.id, m.id)),
        );
      } catch (e) {
        done.add(m.id);
        if (isDailyQuota(e)) {
          // Pas un échec de l'e-mail : l'essai n'est pas compté, il repart quand Gmail rouvre les envois.
          boxClosed.add(viaPlat);
          await dbx
            .update(schema.emailOutbox)
            .set({ lastError: explain(e), nextAttemptAt: nextAttempt(RETRY_DELAYS_MIN.length, now) })
            .where(eq(schema.emailOutbox.id, m.id));
          failed++;
          continue;
        }
        const used = viaPlat ? tPlat : tOwn;
        if (used && (await boxUnreachable(used, e, m.toEmail))) {
          boxClosed.add(viaPlat);
          await dbx
            .update(schema.emailOutbox)
            .set({ lastError: explain(e), nextAttemptAt: nextAttempt(1, now) })
            .where(eq(schema.emailOutbox.id, m.id));
          failed++;
          continue;
        }
        const attempts = m.attempts + 1;
        const final = attempts >= MAX_ATTEMPTS || isPermanentRefusal(e);
        await dbx
          .update(schema.emailOutbox)
          .set({
            attempts,
            lastError: explain(e),
            status: final ? "echec" : "en_attente",
            nextAttemptAt: final ? null : nextAttempt(attempts, now),
            ...(final && ALWAYS_SCRUBBED.includes(m.kind) ? { text: SCRUBBED_TEXT } : {}),
            // Jamais renvoyé (le salarié en redemande un) : inutile de garder le code.
            ...(final && m.kind === "signature_code" ? { subject: CODE_SUBJECT, text: SCRUBBED_TEXT } : {}),
          })
          .where(eq(schema.emailOutbox.id, m.id));
        failed++;
        // Boîte refusée : une seule alerte la dit déjà (connexions-coupees.ts), pas une par e-mail.
        if (final && (e as SmtpError).code !== "EAUTH") {
          const { tellUndelivered } = await import("@/lib/services/core/mail-retours");
          const mail = { id: m.id, org: organizationId, kind: m.kind, to: m.toEmail, request: m.signatureRequestId };
          await dbx
            .transaction((tx) => tellUndelivered(tx, mail, explain(e)))
            .catch((err) => console.error("[mail] alerte", err));
        }
        if ((e as { code?: string }).code === "EAUTH") {
          // Boîte de la plateforme refusée : on n'abîme pas l'état de la boîte du restaurant ; l'exploitant voit l'échec dans sa console.
          if (!viaPlat && own)
            await dbx
              .update(schema.integrationConnections)
              .set({ status: "error", lastError: explain(e) })
              // Mot de passe changé pendant l'envoi : le nouveau n'est pas mis en erreur pour l'ancien.
              .where(connexionInchangee(own.c));
          break;
        }
      }
    }
  } catch (e) {
    console.error("[mail] envoi", e);
  }
  // E-mails réservés mais pas tentés (identification refusée, erreur imprévue) : libérés tout de suite, sans attendre la fin de la réservation.
  for (const m of claimed.filter((x) => !done.has(x.id))) {
    try {
      await dbx
        .update(schema.emailOutbox)
        .set({ nextAttemptAt: m.nextAttemptAt })
        .where(
          and(
            eq(schema.emailOutbox.id, m.id),
            eq(schema.emailOutbox.status, "en_attente"),
            eq(schema.emailOutbox.attempts, m.attempts),
            eq(schema.emailOutbox.nextAttemptAt, lease),
          ),
        );
    } catch (e) {
      console.error("[mail] libération", e);
    }
  }
  return { sent, failed };
}

/**
 * Liens de nouveau mot de passe de la plateforme restés en file plus de 2 heures (boîte coupée, Gmail injoignable) : le lien
 * a expiré, l'e-mail passe en échec et son texte est effacé. Appelé par le planificateur (deliverAllPending).
 */
export async function scrubExpiredLinks(dbx: DB = defaultDb, now = new Date()): Promise<number> {
  const o = schema.emailOutbox;
  const rows = await dbx
    .update(o)
    .set({
      status: "echec",
      text: SCRUBBED_TEXT,
      nextAttemptAt: null,
      lastError: "Lien expiré avant l'envoi : la personne doit refaire une demande.",
    })
    .where(
      and(
        // Les autres liens masqués vivent plus longtemps (C16-183) : dossier de contrôle, voir mail-perimes.ts ; carte de fidélité, toujours valable.
        eq(o.kind, PLATFORM_RESET_KIND),
        eq(o.status, "en_attente"),
        lt(o.createdAt, new Date(now.getTime() - 2 * 3_600_000)),
      ),
    )
    .returning({ id: o.id });
  return rows.length;
}

/** E-mails restés en file plus de 7 jours (boîte coupée, restaurant suspendu) : marqués en échec, jamais envoyés en retard. */
export async function expireStaleMails(dbx: DB = defaultDb, now = new Date()): Promise<number> {
  const o = schema.emailOutbox;
  const rows = await dbx
    .update(o)
    .set({
      status: "echec",
      nextAttemptAt: null,
      lastError: `${STALE_REASON} ${STALE_DAYS} jours : trop ancien pour être envoyé.`,
      text: sql`case when ${inArray(o.kind, [...ALWAYS_SCRUBBED])} then ${SCRUBBED_TEXT} else ${o.text} end`,
    })
    .where(and(eq(o.status, "en_attente"), lte(o.createdAt, new Date(now.getTime() - STALE_DAYS * 86_400_000))))
    .returning({ id: o.id });
  return rows.length;
}

/**
 * Pièces jointes (rapports programmés) : contenu vidé dès qu'aucun e-mail lié n'est en attente, et au plus tard 7 jours après
 * leur création. La ligne reste (nom, taille) ; un renvoi part sans la pièce jointe, avec la mention « PDF disponible dans ALTAIR ».
 */
export async function purgeSentAttachments(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const a = schema.emailAttachments;
  const rows = await dbx
    .update(a)
    .set({ content: null })
    .where(
      and(
        sql`${a.content} IS NOT NULL`,
        or(
          sql`NOT EXISTS (SELECT 1 FROM email_outbox o WHERE o.attachment_id = ${a.id} AND o.status = 'en_attente')`,
          lt(a.createdAt, new Date(now.getTime() - 7 * 86_400_000)),
        ),
      ),
    )
    .returning({ id: a.id });
  return rows.length;
}

/** Relance des e-mails restés en file (planificateur) : organisations avec des e-mails en attente de moins de 7 jours. */
export async function deliverAllPending(
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  const o = schema.emailOutbox;
  await scrubExpiredLinks(dbx, now);
  await expireStaleMails(dbx, now);
  try {
    await (await import("@/lib/services/core/mail-retours")).tellAbandonedMails(now, dbx);
  } catch (e) {
    console.error("[mail] alerte des e-mails abandonnés", e);
  }
  const orgs = await dbx
    .selectDistinct({ id: o.organizationId })
    .from(o)
    .where(
      and(
        eq(o.status, "en_attente"),
        lt(o.attempts, MAX_ATTEMPTS),
        or(isNull(o.nextAttemptAt), lte(o.nextAttemptAt, now)),
      ),
    );
  let sent = 0,
    failed = 0;
  for (const { id } of orgs) {
    for (let i = 0; i < 10; i++) {
      const r = await deliverOutbox(id, dbx, now);
      sent += r.sent;
      failed += r.failed;
      if (r.sent + r.failed < 50) break;
    }
  }
  try {
    await purgeSentAttachments(now, dbx);
  } catch (e) {
    console.error("[mail] purge des pièces jointes", e);
  }
  return { sent, failed };
}

/**
 * Remet en file des e-mails en échec (un seul, ou tous ceux des 7 derniers jours) puis les envoie.
 * Refusé tant que la boîte n'est pas connectée ; les codes de signature et les e-mails de test ne sont pas renvoyés.
 */
export async function retryFailedMails(
  ctx: AccessContext,
  mailId: string | null,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  assertPermission(ctx, "connect.manage");
  await requireAllEstablishments(ctx, dbx);
  // Restaurant sans boîte à lui : ses e-mails partent par la boîte ALTAIR de secours, le renvoi aussi.
  const own = !!(await activeMailConfig(ctx.organizationId, dbx));
  // Limite de la boîte de secours atteinte : un renvoi reprend l'e-mail déjà compté, il reste permis.
  if (!own && !(await teamMailConfig(ctx.organizationId, dbx)) && !(await mailLimitReached(ctx.organizationId, dbx)))
    throw new MailError("La boîte d'envoi n'est pas connectée : enregistrez-la et testez-la d'abord.");
  const o = schema.emailOutbox;
  const ids = await dbx.transaction(async (tx) => {
    const rows = await tx
      .update(o)
      .set({ status: "en_attente", attempts: 0, nextAttemptAt: null, lastError: null })
      .where(
        and(
          eq(o.organizationId, ctx.organizationId),
          eq(o.status, "echec"),
          // Refusé après son départ (C16-142) : ses liens sont déjà masqués dans la file, le renvoi serait inutilisable.
          isNull(o.sentAt),
          notInArray(o.kind, NOT_RESENDABLE),
          gt(o.createdAt, new Date(now.getTime() - 7 * 86_400_000)),
          own ? undefined : eq(o.via, "plateforme"),
          mailId ? eq(o.id, mailId) : undefined,
        ),
      )
      .returning({ id: o.id });
    if (!rows.length)
      throw new MailError(mailId ? "Cet e-mail ne peut plus être renvoyé." : "Aucun e-mail en échec à renvoyer.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "mail.retry",
      entityType: "email_outbox",
      entityId: mailId,
      after: { count: rows.length },
    });
    return rows.map((r) => r.id);
  });
  await deliverOutbox(ctx.organizationId, dbx, now);
  // Sujet passé ou lien mort : le dire, au lieu d'annoncer un nouvel essai qui n'aura jamais lieu.
  if (mailId) {
    const [m] = await dbx.select({ status: o.status, why: o.lastError }).from(o).where(eq(o.id, mailId));
    if (m?.status === "echec" && m.why && PAST_REASONS.includes(m.why)) throw new MailError(m.why);
  }
  // Le sort de ces e-mails-là : la même passe en envoie d'autres, et « E-mail envoyé » s'affichait pour eux (C16-196).
  const after = await dbx
    .select({ status: o.status, why: o.lastError })
    .from(o)
    .where(and(eq(o.organizationId, ctx.organizationId), inArray(o.id, ids)));
  return {
    requeued: ids.length,
    sent: after.filter((m) => m.status === "envoye").length,
    failed: after.filter((m) => m.status !== "envoye" && m.why).length,
  };
}

/** Un e-mail en échec peut-il être renvoyé depuis la page (moins de 7 jours, type renvoyable) ? */
export const canResend = (
  m: { status: string; kind: string; createdAt: Date; sentAt: Date | null },
  now = new Date(),
) =>
  m.status === "echec" &&
  !m.sentAt &&
  !NOT_RESENDABLE.includes(m.kind) &&
  now.getTime() - m.createdAt.getTime() < 7 * 86_400_000;

/** Derniers e-mails (page des réglages). */
export async function recentMails(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  // Destinataires et objets de tous les établissements : rien pour une personne limitée à une partie (C13-018).
  if (!(await coversAllEstablishments(ctx, dbx))) return [];
  const rows = await dbx
    .select({
      id: schema.emailOutbox.id,
      kind: schema.emailOutbox.kind,
      to: schema.emailOutbox.toEmail,
      subject: schema.emailOutbox.subject,
      status: schema.emailOutbox.status,
      lastError: schema.emailOutbox.lastError,
      createdAt: schema.emailOutbox.createdAt,
      sentAt: schema.emailOutbox.sentAt,
      attempts: schema.emailOutbox.attempts,
      nextAttemptAt: schema.emailOutbox.nextAttemptAt,
    })
    .from(schema.emailOutbox)
    .where(eq(schema.emailOutbox.organizationId, ctx.organizationId))
    .orderBy(desc(schema.emailOutbox.createdAt))
    .limit(30);
  // Le code reste dans l'objet tant que l'e-mail attend ou échoue : lu ici, il permettrait de signer à la place du salarié.
  return rows.map((m) => (m.kind === "signature_code" ? { ...m, subject: CODE_SUBJECT } : m));
}

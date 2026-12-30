/**
 * E-mails envoyés par ALTAIR depuis la boîte Gmail du porteur (lot 4, étape 6).
 * Connexion SMTP smtp.gmail.com:465 avec un mot de passe d'application Google, saisi dans ALTAIR et chiffré (secret-box).
 * Chaque e-mail passe par la file `email_outbox` : il est écrit avec l'action qui le provoque, puis envoyé juste après
 * (`deliverOutbox`, mail-envoi.ts), avec 5 essais au plus. Rien n'est envoyé tant que la boîte n'est pas configurée et testée.
 *
 * ALTAIR_MAIL_TRANSPORT=log (tests, e2e, poste de développement) : aucun envoi réseau, le message est seulement construit.
 */
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, dbACote, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionCommuneTenue, connexionInchangee } from "@/lib/services/core/sync-journal";
import { withoutTenant } from "@/lib/db/tenant";
import { platformMailOrganizationId } from "@/lib/services/platform/platform-settings";
import { BRAND_NAME, brandedHtml } from "@/lib/mail/layout";
import { LEGACY_HOSTS, siteUrl } from "@/lib/site/url";
import { checkLogin, envoyer, explain, isPassing, logTransport } from "@/lib/mail/smtp";
import { DomainError } from "@/lib/errors";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export class MailError extends DomainError {}

export const MAIL_PROVIDER = "gmail";
/** Repère dans `public_config` : la panne de cette connexion a déjà été dite (voir connexions-coupees.ts). */
export const PANNE_SIGNALEE = "panneSignalee";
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
export const CODE_SUBJECT = "Votre code de signature";
export const ALWAYS_SCRUBBED: readonly string[] = [PLATFORM_RESET_KIND, "carte_fidelite_lien", INSPECTOR_LINK_KIND];
export const SCRUBBED_TEXT = "(lien masqué après envoi)";
/**
 * Seul e-mail qui part d'une organisation suspendue : celui qui l'annonce au propriétaire. Il est mis en file juste avant la
 * suspension ; la règle « suspendue : rien ne part » le retenait, et il partait à la réactivation (C14-049).
 */
export const SUSPENSION_KIND = "suspension";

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

/** Réglages de la plateforme lus pendant un enregistrement : jamais par une deuxième connexion du même pool (C10-184). */
const horsTransaction = (dbx: DB | Tx): DB => (dbx === defaultDb ? defaultDb : dbACote);

/** Organisation dont la boîte est la boîte d'envoi d'ALTAIR : ses e-mails partent au nom « ALTAIR ». */
export async function platformOrgId(): Promise<string | null> {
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

export async function connection(organizationId: string, dbx: DB | Tx) {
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
export async function sendingBlock(
  organizationId: string,
  dbx: DB | Tx,
): Promise<"demo" | "suspendue" | "arretee" | null> {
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
  const p = await platformMail(horsTransaction(dbx));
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
export async function platformSender(): Promise<{ organizationId: string; cfg: MailConfig; secretEnc: string } | null> {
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
  const p = await platformMail(horsTransaction(dbx));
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
export async function disconnectMail(
  ctx: AccessContext,
  dbx: DB = defaultDb,
  tell?: (tx: Tx) => Promise<void>,
): Promise<number> {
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
    await tell?.(tx);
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

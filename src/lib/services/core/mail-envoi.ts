/**
 * File d'envoi des e-mails : réservation, envoi, reprises, abandon et renvoi à la main. La boîte, ses limites et la mise en file
 * (`enqueueMail`) sont dans mail.ts ; la connexion à Gmail et le sens de ses refus dans lib/mail/smtp.ts.
 */
import { CLAIM_MIN, PASSE_MIN } from "@/lib/mail/reservation";
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { openFileData } from "@/lib/team/file-crypt";
import type { SendMailOptions, Transporter } from "nodemailer";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { coversAllEstablishments, requireAllEstablishments } from "@/lib/services/core/scope";
import { open } from "@/lib/auth/secret-box";
import { dropPastMails, PAST_REASON, PAST_REASONS } from "@/lib/services/core/mail-perimes";
import { dropRefusedAlerts, settleNightMails } from "@/lib/services/core/night-mails";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { noteApresEnvoi } from "@/lib/notify/note-envoi";
import { categoryOf } from "@/lib/notify/catalog";
import { maskLinkKeys } from "@/lib/mail/liens";
import { SEND_ID_HEADER } from "@/lib/mail/retours";
import { listHeaders, REPLY_HINT } from "@/lib/mail/messages";
import { BRAND_NAME, brandedHtml } from "@/lib/mail/layout";
import {
  boxUnreachable,
  envoyer,
  explain,
  isDailyQuota,
  isLoginRefused,
  isPermanentRefusal,
  logTransport,
  refusSimule,
  transporter,
} from "@/lib/mail/smtp";
import {
  ALWAYS_SCRUBBED,
  CODE_SUBJECT,
  MailError,
  PLATFORM_FALLBACK_FOOTER,
  PLATFORM_FALLBACK_GLOBAL_PER_DAY,
  PLATFORM_RESET_KIND,
  SCRUBBED_TEXT,
  STALE_DAYS,
  STALE_REASON,
  SUSPENSION_KIND,
  activeMailConfig,
  connection,
  mailLimitReached,
  platformMail,
  platformOrgId,
  platformSender,
  senderLabel,
  sendingBlock,
  teamMailConfig,
  type MailConfig,
} from "@/lib/services/core/mail";
import { withoutTenant } from "@/lib/db/tenant";

const MAX_ATTEMPTS = 5;
/** Attente avant le nouvel essai, selon le nombre d'essais déjà faits : 5 min, 15 min, 1 h, 4 h (5 essais sur environ 5 h 20). */
export const RETRY_DELAYS_MIN = [5, 15, 60, 240] as const;
export const nextAttempt = (attempts: number, now: Date) =>
  new Date(now.getTime() + (RETRY_DELAYS_MIN[Math.min(attempts, RETRY_DELAYS_MIN.length) - 1] ?? 5) * 60_000);
/**
 * Accès arrêté faute d'abonnement : les e-mails du restaurant attendent, mais la sécurité du compte part, puisque ses membres
 * s'y connectent encore (C16-158).
 */
const KINDS_ACCES_ARRETE: string[] = [SUSPENSION_KIND, ...categoryOf("securite").kinds];
/** Types d'e-mails qu'on ne renvoie pas à la main : code expiré entre-temps, essai, ou lien effacé de la file. */
const NOT_RESENDABLE: string[] = [
  "signature_code",
  "document_dossier",
  "test",
  "campagne_test",
  SUSPENSION_KIND,
  ...ALWAYS_SCRUBBED,
];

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

type Mail = typeof schema.emailOutbox.$inferSelect;
type Bilan = { sent: number; failed: number };
type Bloc = Awaited<ReturnType<typeof sendingBlock>>;
interface Boites {
  /** Boîte Gmail du restaurant, reliée. */
  own: { c: NonNullable<Awaited<ReturnType<typeof connection>>>; secretEnc: string; cfg: MailConfig } | null;
  /** Boîte d'ALTAIR en secours. */
  plat: Awaited<ReturnType<typeof platformSender>>;
  /** Elle existe et n'a pas atteint sa limite du jour. */
  platOk: boolean;
}

/** Les boîtes par lesquelles les e-mails de cette organisation peuvent partir maintenant. */
async function boitesOuvertes(organizationId: string, dbx: DB, now: Date): Promise<Boites> {
  const c = await connection(organizationId, dbx);
  const own =
    c?.secretEnc && c.status === "connected" ? { c, secretEnc: c.secretEnc, cfg: c.publicConfig as MailConfig } : null;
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
  return { own, plat, platOk };
}

/**
 * Les e-mails sont réservés avant l'envoi (verrou de ligne sans attente, puis prochain essai repoussé) :
 * deux envois lancés en même temps (planificateur, action d'un utilisateur) n'envoient jamais le même e-mail deux fois.
 */
async function reserver(
  organizationId: string,
  dbx: DB,
  now: Date,
  { own, platOk }: Boites,
  block: Bloc,
  lease: Date,
): Promise<Mail[]> {
  const route =
    own && platOk ? undefined : own ? isNull(schema.emailOutbox.via) : eq(schema.emailOutbox.via, "plateforme");
  return dbx.transaction(async (tx) => {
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
}

/** Documents signés et pièces jointes de ces e-mails, lus en une fois. */
async function piecesDe(organizationId: string, dbx: DB, pending: Mail[]) {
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
          and(inArray(schema.emailAttachments.id, attIds), eq(schema.emailAttachments.organizationId, organizationId)),
        )
    : [];
  return { docs, atts };
}
type Pieces = Awaited<ReturnType<typeof piecesDe>>;

/** Le message tel qu'il part : expéditeur, texte, version HTML, en-têtes et pièce jointe. */
function composer(
  m: Mail,
  { docs, atts }: Pieces,
  { own, plat }: Boites,
  orgName: string | undefined,
  isPlatformOrg: boolean,
): SendMailOptions {
  const doc = docs.find((d) => d.id === m.signatureRequestId);
  const att = m.attachmentId ? atts.find((a) => a.id === m.attachmentId) : undefined;
  // Pièce jointe purgée (envoi très tardif ou renvoi) : l'e-mail part sans elle et le dit.
  const attachmentGone = !!m.attachmentId && !att?.content;
  // Salarié supprimé avant l'envoi : l'e-mail annonçait un exemplaire signé qu'il n'avait pas (C12-216).
  const signedGone = m.kind === "signature_faite" && !doc?.pdf;
  const viaPlat = m.via === "plateforme";
  const sender = viaPlat
    ? // Même règle qu'à la mise en file (S-03) : ni adresse ni lien dans le nom, et « via ALTAIR » jamais coupé (C12-215).
      { address: plat!.cfg.address, senderName: `${senderLabel(orgName ?? "")} via ALTAIR` }
    : { address: own!.cfg.address, senderName: isPlatformOrg ? BRAND_NAME : own!.cfg.senderName };
  const body = viaPlat ? m.text.replaceAll(REPLY_HINT, "") : m.text;
  const text =
    body +
    (attachmentGone ? "\n\n(Pièce jointe non disponible : PDF disponible dans ALTAIR.)" : "") +
    (signedGone ? "\n\n(Exemplaire signé non disponible : ce document a été supprimé entre-temps.)" : "") +
    (viaPlat
      ? `\n\n--\n${PLATFORM_FALLBACK_FOOTER} ${senderLabel(orgName ?? "")}. Merci de ne pas répondre à cet e-mail : pour toute question, adressez-vous directement au restaurant.`
      : "");
  return {
    from: { name: sender.senderName, address: sender.address },
    replyTo: viaPlat ? undefined : sender.address,
    to: m.toEmail,
    subject: m.subject,
    text,
    html: brandedHtml(text, {
      subject: m.subject,
      sender: viaPlat ? senderLabel(orgName ?? "") : sender.senderName,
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
          ? [{ filename: att.fileName, content: openFileData(att.content), contentType: att.mime }]
          : undefined,
  };
}

/** Un code de signature, un lien d'invitation ou de nouveau mot de passe ne restent pas lisibles en base une fois envoyés. */
function masqueApresEnvoi(m: Mail): Partial<Pick<Mail, "subject" | "text">> {
  if (ALWAYS_SCRUBBED.includes(m.kind)) return { text: SCRUBBED_TEXT };
  if (logTransport()) return {};
  if (m.kind === "signature_code") return { subject: CODE_SUBJECT, text: "(code masqué après envoi)" };
  if (m.kind === "invitation" || m.kind === "inscription") return { text: SCRUBBED_TEXT };
  return { text: maskLinkKeys(m.text) };
}

const encoreEnFile = (id: string) => and(eq(schema.emailOutbox.id, id), eq(schema.emailOutbox.status, "en_attente"));

/** Note l'e-mail refusé : nouvel essai plus tard, ou échec définitif dit à la personne concernée. */
async function noterRefus(organizationId: string, dbx: DB, now: Date, m: Mail, e: unknown) {
  const attempts = m.attempts + 1;
  const final = attempts >= MAX_ATTEMPTS || isPermanentRefusal(e);
  const notes = await dbx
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
    .where(encoreEnFile(m.id))
    .returning({ id: schema.emailOutbox.id });
  if (final && notes.length) {
    const { tellUndelivered } = await import("@/lib/services/core/mail-retours");
    const mail = { id: m.id, org: organizationId, kind: m.kind, to: m.toEmail, request: m.signatureRequestId };
    await dbx
      .transaction((tx) => tellUndelivered(tx, mail, explain(e)))
      .catch((err) => console.error("[mail] alerte", err));
  }
}

/** E-mails réservés mais pas tentés (boîte refusée, erreur imprévue) : libérés tout de suite, sans attendre la fin de la réservation. */
async function liberer(dbx: DB, mails: Mail[], lease: Date, refusee: Date | null) {
  for (const m of mails) {
    try {
      await dbx
        .update(schema.emailOutbox)
        // Boîte d'ALTAIR refusée : un seul essai par heure, pas un par e-mail à chaque passe.
        .set({ nextAttemptAt: m.via === "plateforme" && refusee ? refusee : m.nextAttemptAt })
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
async function deliverOutboxUnscoped(organizationId: string, dbx: DB = defaultDb, now = new Date()): Promise<Bilan> {
  const bilan: Bilan = { sent: 0, failed: 0 };
  let claimed: Mail[] = [];
  const lease = new Date(now.getTime() + CLAIM_MIN * 60_000);
  const done = new Set<string>();
  /** Boîte d'ALTAIR refusée par Gmail : heure à laquelle ses e-mails seront retentés. */
  let refusee: Date | null = null;
  try {
    const block = await sendingBlock(organizationId, dbx);
    if (block === "demo") return bilan;
    await settleNightMails(organizationId, dbx, now, async (tx) => {
      // Demandé pendant la réunion des e-mails de la nuit : par sa propre connexion (C10-184).
      const cfg = (await activeMailConfig(organizationId, tx)) ?? (await platformMail(tx))?.cfg;
      return cfg?.appUrl ?? null;
    });
    await dropRefusedAlerts(organizationId, dbx, now);
    await dropPastMails(organizationId, dbx, now);
    const boites = await boitesOuvertes(organizationId, dbx, now);
    if (!boites.own && !boites.platOk) return bilan;
    const [org] = await dbx
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId))
      .limit(1);
    // Boîte d'envoi d'ALTAIR elle-même : ses e-mails partent au nom « ALTAIR » (v0.346), quel que soit le nom saisi dans les réglages.
    const isPlatformOrg = (await platformOrgId()) === organizationId;
    await dropRefusedCampaigns(organizationId, dbx);
    claimed = await reserver(organizationId, dbx, now, boites, block, lease);
    if (!claimed.length) return bilan;
    const pieces = await piecesDe(organizationId, dbx, claimed);
    const ouvertes = new Map<boolean, Transporter>();
    const ouvrir = (viaPlat: boolean) => {
      const box = viaPlat ? boites.plat! : boites.own!;
      const t = ouvertes.get(viaPlat) ?? transporter(box.cfg.address, open(box.secretEnc));
      ouvertes.set(viaPlat, t);
      return t;
    };
    const boxClosed = new Set<boolean>();
    const stopAt = Date.now() + PASSE_MIN * 60_000;
    for (const m of claimed) {
      const viaPlat = m.via === "plateforme";
      // Limite du jour atteinte ou serveur injoignable : les suivants seraient refusés aussi, ils restent en file.
      if (boxClosed.has(viaPlat)) continue;
      // Serveur très lent : la suite attend la passe suivante, sinon la réservation expirerait et l'e-mail partirait deux fois.
      if (Date.now() > stopAt) break;
      try {
        // Arrêté depuis la réservation (restaurant supprimé…) : il ne part plus, et un refus ne le remet pas en file (CA07-02).
        if (!(await dbx.$count(schema.emailOutbox, encoreEnFile(m.id)))) {
          done.add(m.id);
          continue;
        }
        const t = ouvrir(viaPlat);
        refusSimule(m.toEmail);
        await envoyer(t, composer(m, pieces, boites, org?.name, isPlatformOrg));
        const scrub = masqueApresEnvoi(m);
        done.add(m.id);
        bilan.sent++;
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
        bilan.failed++;
        // La boîte entière n'envoie plus : pas un échec de l'e-mail, l'essai n'est pas compté.
        const reprise = await repriseSansEssai(ouvertes.get(viaPlat), viaPlat, e, m.toEmail, now);
        if (!reprise) {
          await noterRefus(organizationId, dbx, now, m, e);
          continue;
        }
        boxClosed.add(viaPlat);
        await dbx
          .update(schema.emailOutbox)
          .set({ lastError: explain(e), nextAttemptAt: reprise })
          .where(encoreEnFile(m.id));
        if (!isLoginRefused(e)) continue;
        // Boîte de la plateforme refusée : on n'abîme pas l'état de la boîte du restaurant ; l'exploitant voit l'attente dans sa console.
        if (viaPlat) refusee = reprise;
        else if (boites.own)
          await dbx
            .update(schema.integrationConnections)
            .set({ status: "error", lastError: explain(e) })
            // Mot de passe changé pendant l'envoi : le nouveau n'est pas mis en erreur pour l'ancien.
            .where(connexionInchangee(boites.own.c));
      }
    }
  } catch (e) {
    console.error("[mail] envoi", e);
  }
  await liberer(
    dbx,
    claimed.filter((x) => !done.has(x.id)),
    lease,
    refusee,
  );
  return bilan;
}

/**
 * Heure du nouvel essai quand c'est la boîte entière qui n'envoie plus : limite du jour, serveur injoignable, ou mot de passe
 * refusé. Celle du restaurant, notée en erreur, n'est plus essayée avant d'être reliée ; celle d'ALTAIR, une fois par heure :
 * un mot de passe révoqué perdait en cinq heures les e-mails de tous les restaurants, sans que ces restaurants l'apprennent (C12-214).
 */
async function repriseSansEssai(
  t: Transporter | undefined,
  viaPlat: boolean,
  e: unknown,
  to: string,
  now: Date,
): Promise<Date | null> {
  if (isLoginRefused(e)) return viaPlat ? nextAttempt(3, now) : now;
  if (isDailyQuota(e)) return nextAttempt(RETRY_DELAYS_MIN.length, now);
  return t && (await boxUnreachable(t, e, to)) ? nextAttempt(1, now) : null;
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
      .set({ status: "en_attente", attempts: 0, nextAttemptAt: now, lastError: null })
      .where(
        and(
          eq(o.organizationId, ctx.organizationId),
          eq(o.status, "echec"),
          // Refusé après son départ (C16-142) : ses liens sont déjà masqués dans la file, le renvoi serait inutilisable.
          isNull(o.sentAt),
          notInArray(o.kind, NOT_RESENDABLE),
          // Avis de paiement remplacé par un nouveau (C16-288) : le renvoyer annoncerait une facture qui n'est pas payée.
          sql`${o.lastError} is distinct from ${PAST_REASON.payment}`,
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
  m: { status: string; kind: string; createdAt: Date; sentAt: Date | null; lastError?: string | null },
  now = new Date(),
) =>
  m.status === "echec" &&
  !m.sentAt &&
  m.lastError !== PAST_REASON.payment &&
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

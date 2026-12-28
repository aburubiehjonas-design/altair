/**
 * Mercuriales reçues par e-mail (v0.694, demande de Jonas du 20/12/2026 : « un groupe a sa mercuriale et si à jour
 * automatiquement ça se met pour le groupe d'établissements lié, avec sa propre adresse conçue pour ça (gmail) »).
 *
 * - Adresse : alias de la boîte Gmail d'ALTAIR (`price-list-inbox.ts` de lib/purchasing), une par groupe d'établissements
 *   (créée par l'administration ALTAIR) ou par établissement (créée par le restaurant).
 * - Lecture : la boîte est lue en IMAP, en lecture seule, avec le mot de passe d'application déjà enregistré pour l'envoi
 *   (rien n'est déplacé, marqué ni supprimé dans Gmail). Un e-mail déjà traité est reconnu par son identifiant.
 * - Application : pour chaque compte client visé, le fournisseur est reconnu (adresse de l'expéditeur, sinon nom dans le fichier),
 *   la mercuriale passe par le même aperçu que l'import à la main, puis les lignes sûres sont appliquées (prix historisé, audité,
 *   alertes de hausse habituelles). Le reste (produit non reconnu, prix illisible, écart de plus de 30 %) attend une vérification.
 * - Jamais : aucun prix de vente modifié, aucune commande passée, aucune réponse au fournisseur.
 */
import { pushTo } from "@/lib/cache/memo";
import { pluriel } from "@/lib/format/pluriel";
import { mapLimit } from "@/lib/db/concurrency";
import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, not, notExists, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { PendingPriceLine } from "@/lib/db/schema/achats";
import { withTenant, withoutTenant } from "@/lib/db/tenant";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { loadAccessContext } from "@/lib/services/core/access";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { estInfecte } from "@/lib/services/core/fichiers-recus";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { platformInboxBox } from "@/lib/services/core/mail";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { applyPriceList, previewPriceList, type PreviewLine } from "@/lib/services/purchasing/price-import";
import { readPriceFile, type PriceListRow } from "@/lib/imports/price-list";
import { priceCount, priceRowsFromText, recognizeSupplier } from "@/lib/imports/price-list-text";
import { ocrBest, type OcrMime } from "@/lib/ocr/tesseract";
import { todayParis } from "@/lib/web/scope";
import { DomainError } from "@/lib/errors";
import {
  INBOX_LOOKBACK_DAYS,
  attachmentKind,
  autoDecision,
  bareEmail,
  inboxAddress,
  looksLikePriceList,
  newInboxToken,
  priceListAttachments,
  supplierFromSender,
  tokensFromRecipients,
} from "@/lib/purchasing/price-list-inbox";
import { LECTURE_PAR_MAIL_MS, lectureDisponible, noterLecture } from "@/lib/purchasing/budget-lecture";
import { sansFichiers } from "@/lib/db/sans-fichiers";

export class PriceListInboxError extends DomainError {}

/** E-mail lu dans la boîte (fourni par `imap-inbox.ts`, ou simulé dans les tests). */
export interface InboxMessage {
  messageId: string;
  from: string | null;
  /** Expéditeur prouvé par Gmail (`senderAuthenticated`) ; absent ou false : aucun prix ne s'applique seul. */
  senderVerified?: boolean;
  subject: string | null;
  date: Date;
  recipients: string[];
  attachments: { fileName: string; mime: string; size: number; content: Uint8Array }[];
  /** Pièce (ou e-mail entier, nom absent) au-dessus de la limite de poids : pas lue, signalée au restaurant. */
  tooHeavy?: { fileName: string | null };
}
/** E-mail vu par ses seuls en-têtes, avant tout téléchargement. */
export type InboxHeader = { messageId: string; tokens: string[] };
/** `aLire` répond, dans l'ordre reçu, si chaque e-mail mérite d'être téléchargé. */
export type InboxFetcher = (
  box: { user: string; pass: string },
  since: Date,
  aLire: (list: InboxHeader[]) => Promise<boolean[]>,
) => Promise<InboxMessage[]>;

type Inbox = typeof schema.priceListInboxes.$inferSelect;

/* ───────────── Adresses ───────────── */

/** Adresse de la boîte d'ALTAIR (null : boîte d'envoi d'ALTAIR non reliée, aucune adresse ne peut fonctionner). */
async function boxAddress(): Promise<string | null> {
  return (await platformInboxBox())?.user ?? null;
}

async function activeInbox(where: { groupId?: string; establishmentId?: string }, dbx: DB): Promise<Inbox | null> {
  const I = schema.priceListInboxes;
  const [row] = await dbx
    .select()
    .from(I)
    .where(
      and(
        isNull(I.disabledAt),
        where.groupId ? eq(I.groupId, where.groupId) : eq(I.establishmentId, where.establishmentId!),
      ),
    )
    .limit(1);
  return row ?? null;
}

export interface InboxView {
  id: string;
  token: string;
  address: string | null;
  createdAt: Date;
  scope: "groupe" | "etablissement";
  label: string;
}

async function viewOf(i: Inbox, label: string): Promise<InboxView> {
  return {
    id: i.id,
    token: i.token,
    address: inboxAddress(await boxAddress(), i.token),
    createdAt: i.createdAt,
    scope: i.groupId ? "groupe" : "etablissement",
    label,
  };
}

async function insertInbox(
  dbx: DB,
  values: { groupId?: string; establishmentId?: string; createdBy: string },
  audit: { organizationId: string | null; entityType: string; entityId: string },
) {
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.priceListInboxes)
      .values({ ...values, token: newInboxToken() })
      .returning();
    await writeAudit(tx, {
      organizationId: audit.organizationId,
      userId: values.createdBy,
      action: "price_list_inbox.create",
      entityType: audit.entityType,
      entityId: audit.entityId,
      after: { inboxId: row!.id },
    });
    return row!;
  });
}

async function disableInbox(
  dbx: DB,
  inbox: Inbox,
  userId: string,
  audit: { organizationId: string | null; entityType: string; entityId: string },
) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.priceListInboxes)
      .set({ disabledAt: new Date() })
      .where(eq(schema.priceListInboxes.id, inbox.id));
    await writeAudit(tx, {
      organizationId: audit.organizationId,
      userId,
      action: "price_list_inbox.disable",
      entityType: audit.entityType,
      entityId: audit.entityId,
      before: { inboxId: inbox.id },
    });
  });
}

/** Adresse d'un groupe (administration ALTAIR). Sans isolation : un groupe réunit des établissements de plusieurs comptes. */
export const groupPriceListInbox = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const i = await activeInbox({ groupId }, dbx);
    return i ? viewOf(i, "groupe") : null;
  });

export const createGroupPriceListInbox = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [g] = await dbx
      .select({ id: schema.establishmentGroups.id, name: schema.establishmentGroups.name })
      .from(schema.establishmentGroups)
      .where(eq(schema.establishmentGroups.id, groupId));
    if (!g) throw new PriceListInboxError("Groupe introuvable.");
    const existing = await activeInbox({ groupId }, dbx);
    if (existing) return viewOf(existing, g.name);
    const row = await insertInbox(
      dbx,
      { groupId, createdBy: adminUserId },
      { organizationId: null, entityType: "establishment_group", entityId: groupId },
    );
    return viewOf(row, g.name);
  });

export const disableGroupPriceListInbox = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const i = await activeInbox({ groupId }, dbx);
    if (i)
      await disableInbox(dbx, i, adminUserId, {
        organizationId: null,
        entityType: "establishment_group",
        entityId: groupId,
      });
  });

/**
 * Adresses qui alimentent un établissement : la sienne et celles des groupes dont il fait partie.
 * Les groupes sont des données de la plateforme (lecture sans isolation, limitée aux groupes de cet établissement).
 */
export async function establishmentPriceListInboxes(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return withoutTenant(async () => {
    const I = schema.priceListInboxes;
    const own = await activeInbox({ establishmentId }, dbx);
    const groups = await dbx
      .select({ inbox: I, name: schema.establishmentGroups.name })
      .from(schema.establishmentGroupEstablishments)
      .innerJoin(
        schema.establishmentGroups,
        eq(schema.establishmentGroups.id, schema.establishmentGroupEstablishments.groupId),
      )
      .innerJoin(I, and(eq(I.groupId, schema.establishmentGroups.id), isNull(I.disabledAt)))
      .where(eq(schema.establishmentGroupEstablishments.establishmentId, establishmentId));
    return {
      own: own ? await viewOf(own, "cet établissement") : null,
      groups: await Promise.all(groups.map((g) => viewOf(g.inbox, g.name))),
      boxReady: !!(await boxAddress()),
    };
  });
}

export async function createEstablishmentPriceListInbox(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return withoutTenant(async () => {
    const existing = await activeInbox({ establishmentId }, dbx);
    if (existing) return viewOf(existing, "cet établissement");
    const row = await insertInbox(
      dbx,
      { establishmentId, createdBy: ctx.userId },
      { organizationId: ctx.organizationId, entityType: "establishment", entityId: establishmentId },
    );
    return viewOf(row, "cet établissement");
  });
}

export async function disableEstablishmentPriceListInbox(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await withoutTenant(async () => {
    const i = await activeInbox({ establishmentId }, dbx);
    if (i)
      await disableInbox(dbx, i, ctx.userId, {
        organizationId: ctx.organizationId,
        entityType: "establishment",
        entityId: establishmentId,
      });
  });
}

/* ───────────── Traitement d'un e-mail ───────────── */

/** Comptes clients visés par une adresse : établissements du groupe (ou l'établissement), rangés par compte. */
async function targetsOf(inbox: Inbox, dbx: DB): Promise<Map<string, string[]>> {
  const E = schema.establishments;
  const rows = inbox.groupId
    ? await dbx
        .select({ orgId: E.organizationId, id: E.id })
        .from(schema.establishmentGroupEstablishments)
        .innerJoin(E, eq(E.id, schema.establishmentGroupEstablishments.establishmentId))
        .where(eq(schema.establishmentGroupEstablishments.groupId, inbox.groupId))
    : await dbx.select({ orgId: E.organizationId, id: E.id }).from(E).where(eq(E.id, inbox.establishmentId!));
  const out = new Map<string, string[]>();
  for (const r of rows) pushTo(out, r.orgId, r.id);
  return out;
}

/**
 * Personne au nom de laquelle les prix sont appliqués dans un compte : qui a créé l'adresse s'il est membre, sinon un gérant du
 * groupe, sinon un membre de la direction ; toujours quelqu'un qui a le droit de gérer les produits (stock.manage).
 */
async function actorIn(orgId: string, inbox: Inbox, dbx: DB): Promise<AccessContext | null> {
  const managers = inbox.groupId
    ? (
        await dbx
          .select({ userId: schema.establishmentGroupManagers.userId })
          .from(schema.establishmentGroupManagers)
          .where(eq(schema.establishmentGroupManagers.groupId, inbox.groupId))
      ).map((r) => r.userId)
    : [];
  const members = (
    await dbx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, orgId))
      .orderBy(schema.memberships.createdAt)
  ).map((m) => m.userId);
  const order = [...new Set([...(inbox.createdBy ? [inbox.createdBy] : []), ...managers, ...members])];
  for (const userId of order) {
    const ctx = await loadAccessContext(userId, orgId, dbx);
    if (ctx && hasPermission(ctx, "stock.manage")) return ctx;
  }
  return null;
}

const OCR_MIME: Record<string, OcrMime> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};
function ocrMime(a: { fileName: string; mime: string }): OcrMime | null {
  if (Object.values(OCR_MIME).includes(a.mime as OcrMime)) return a.mime as OcrMime;
  return OCR_MIME[a.fileName.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/** Lignes de la mercuriale et texte qui sert à reconnaître le fournisseur. */
async function readPriceList(a: { fileName: string; mime: string; content: Uint8Array }) {
  if (attachmentKind(a) === "scan") {
    const mime = ocrMime(a);
    if (!mime) return null;
    const text = await ocrBest(a.content, mime, priceCount, Infinity);
    return { rows: priceRowsFromText(text).rows, text };
  }
  const file = readPriceFile(a.fileName, a.content);
  return { rows: file.list().rows, text: file.text };
}

type OrgOutcome = {
  organizationId: string;
  status: "appliquee" | "a_verifier" | "fournisseur_inconnu" | "erreur";
  supplierId: string | null;
  applied: number;
  increases: number;
  pending: PendingPriceLine[];
};

/** Taux écrit dans le fichier ; sans lui, la fiche garde le sien ou reçoit celui de sa famille. */
const fileRate = (l: PreviewLine) => (l.vat?.from === "fichier" ? { vatRate: l.vat.rate } : {});
const pendingLine = (
  l: PreviewLine,
  variation: string | null,
  reason: PendingPriceLine["reason"],
): PendingPriceLine => ({
  line: l.line,
  ref: l.ref,
  name: l.name,
  rawPrice: l.rawPrice,
  itemId: l.item?.id ?? null,
  itemName: l.item?.name ?? null,
  unit: l.item?.unit ?? null,
  ...fileRate(l),
  newPrice: l.newPrice,
  oldPrice: l.oldPrice,
  variation,
  reason,
});

/** Lignes gardées au plus par mercuriale. */
export const PENDING_MAX = 300;
/**
 * Lignes gardées : celles qu'on peut appliquer d'abord, puis les produits reconnus sans prix, puis les inconnus. Un tarif de
 * 2 000 lignes dont 40 seulement concernent le restaurant remplissait la liste d'inconnus et perdait ces 40-là (C03-200).
 */
function keptPending(lines: PendingPriceLine[]) {
  const rank = (p: PendingPriceLine) => (p.itemId ? (p.newPrice ? 0 : 1) : 2);
  return [...lines].sort((a, b) => rank(a) - rank(b)).slice(0, PENDING_MAX);
}

async function applyInOrg(
  orgId: string,
  ctx: AccessContext | null,
  msg: InboxMessage,
  file: { fileName: string; rows: PriceListRow[]; text: string },
  effectiveDate: string,
  dbx: DB,
): Promise<OrgOutcome> {
  const base = { organizationId: orgId, supplierId: null, applied: 0, increases: 0, pending: [] };
  if (!ctx) return { ...base, status: "erreur" };
  const suppliers = await dbx
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      email: schema.suppliers.email,
      orderEmail: schema.suppliers.orderEmail,
    })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.organizationId, orgId),
        isNull(schema.suppliers.archivedAt),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  const bySender = supplierFromSender(suppliers, msg.from);
  const supplier =
    bySender ?? recognizeSupplier(suppliers, file.fileName, `${msg.subject ?? ""}\n${msg.from ?? ""}\n${file.text}`);
  // Application seule réservée à l'adresse (ou au domaine d'entreprise) d'un fournisseur de la fiche, prouvée par Gmail :
  // un nom dans l'objet ou un « De » tapé à la main ne suffisent pas (audit sécurité du 21/12/2026).
  const trusted = !!bySender && msg.senderVerified === true;
  if (!supplier) return { ...base, status: "fournisseur_inconnu" as const };
  const preview = await previewPriceList(ctx, supplier.id, file.rows, "unit", dbx);
  const toApply: { itemId: string; priceHt: string; ref: string | null; unit: string }[] = [];
  const pending: PendingPriceLine[] = [];
  for (const l of preview) {
    const variation = l.variation?.toString() ?? null;
    const d = autoDecision({
      status: l.status,
      itemId: l.item?.id ?? null,
      newPrice: l.newPrice,
      variation,
      trusted,
    });
    if (d === "appliquer") {
      // Prix inchangé : rien à écrire (l'historique ne garde que les changements).
      if (l.status !== "identique")
        toApply.push({ itemId: l.item!.id, priceHt: l.newPrice!, ref: l.ref, unit: l.item!.unit, ...fileRate(l) });
    } else pending.push(pendingLine(l, variation, d));
  }
  let applied = 0,
    increases = 0;
  if (toApply.length) {
    const r = await applyPriceList(
      ctx,
      supplier.id,
      { fileName: `${file.fileName} (reçue par e-mail)`.slice(0, 200), effectiveDate, basis: "unit", lines: toApply },
      dbx,
    );
    // Prix plus ancien que le prix en cours : dans l'historique seulement, pas « mis à jour » (C03-332).
    applied = r.applied - r.outdated;
    increases = r.increases;
  }
  return {
    organizationId: orgId,
    supplierId: supplier.id,
    status: pending.length ? ("a_verifier" as const) : ("appliquee" as const),
    applied,
    increases,
    pending: keptPending(pending),
  };
}

/** E-mails enregistrés au plus par adresse et par 24 heures : l'adresse est donnée à des tiers, chaque pièce reste en base. */
export const INBOX_MAILS_PER_DAY = 40;
/** Texte d'un en-tête : la base refuse le caractère nul, l'e-mail serait alors relu à chaque passage. */
const headerText = (s: string, max: number) => s.replaceAll("\0", "").slice(0, max);
const storedId = (messageId: string) => headerText(messageId, 500);

/** Adresses actives, parmi ces jetons, qui n'ont pas encore cet e-mail et n'ont pas atteint leur plafond du jour. */
/**
 * E-mail pris en charge mais pas fini (C12-086) : statut « erreur » avec le numéro de l'essai, remplacé par « traite » à la fin.
 * Un serveur redémarré au milieu (chaque mise en ligne) le laissait « traité » : les restaurants restants ne recevaient jamais
 * leurs prix, sans rien savoir. Il est repris après une demi-heure, trois essais au plus.
 */
const REPRISE_MS = 30 * 60_000,
  ESSAIS_MAX = 3;
const essai = (n: number) => `essai ${n}`;
const aReprendre = (now: Date) => {
  const M = schema.priceListMails;
  return and(
    eq(M.status, "erreur"),
    lt(M.createdAt, new Date(now.getTime() - REPRISE_MS)),
    isNotNull(M.error),
    // Un passage de plus que les essais : il ne lit plus rien, il prévient les restaurants restés sans leurs prix (C12-101).
    ne(M.error, essai(ESSAIS_MAX + 1)),
  );
};
async function inboxesFor(messageId: string, tokens: string[], now: Date, dbx: DB) {
  if (!tokens.length) return [];
  const I = schema.priceListInboxes,
    M = schema.priceListMails;
  const inboxes = await dbx
    .select()
    .from(I)
    .where(
      and(
        inArray(I.token, tokens),
        isNull(I.disabledAt),
        notExists(
          dbx
            .select({ x: sql`1` })
            .from(M)
            .where(and(eq(M.inboxId, I.id), eq(M.messageId, storedId(messageId)), not(aReprendre(now)!))),
        ),
        sql`(SELECT count(*) FROM ${M} WHERE ${M.inboxId} = ${I.id} AND ${M.createdAt} > ${new Date(now.getTime() - 86_400_000)}) < ${INBOX_MAILS_PER_DAY}`,
      ),
    );
  // Temps de lecture du jour épuisé : rien n'est enregistré, l'e-mail est repris à un passage suivant.
  return inboxes.filter((i) => lectureDisponible(i.id, now));
}

/** Tri avant téléchargement : un e-mail déjà traité, ou d'une adresse inondée, ne coûte plus que ses en-têtes. */
export const mailsToRead = (list: InboxHeader[], now = new Date(), dbx: DB = defaultDb): Promise<boolean[]> =>
  withoutTenant(() =>
    mapLimit(dbx, list, 1, async (m) => (await inboxesFor(m.messageId, m.tokens, now, dbx)).length > 0),
  );

/**
 * Traite un e-mail reçu sur une adresse de mercuriales. Idempotent : un e-mail déjà enregistré pour cette adresse est ignoré.
 * Renvoie null si aucune adresse active ne correspond, sinon le nombre de comptes mis à jour.
 */
export async function processPriceListMail(msg: InboxMessage, now = new Date(), dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    // Sans isolation (ADR-180) : l'adresse d'un groupe alimente des établissements de plusieurs comptes clients.
    const tokens = tokensFromRecipients(msg.recipients);
    if (!tokens.length) return null;
    const inboxes = await inboxesFor(msg.messageId, tokens, now, dbx);
    if (!inboxes.length) return { accounts: 0 };
    const M = schema.priceListMails;
    const debut = performance.now();
    const compte = await compterLecture(inboxes[0]!.id, msg, now, dbx);
    const files = compte.trop ? { read: [], unread: null, late: null } : await readAttachments(msg.attachments);
    for (const i of inboxes) noterLecture(i.id, performance.now() - debut, now);
    await compte.fini();
    const updated = new Set<string>();
    for (const inbox of inboxes) {
      const header = (att: InboxMessage["attachments"][number] | null, messageId: string) => ({
        inboxId: inbox.id,
        messageId,
        fromAddress: bareEmail(msg.from?.replaceAll("\0", "")),
        subject: msg.subject ? headerText(msg.subject, 300) : null,
        receivedAt: msg.date,
        fileName: att ? headerText(att.fileName, 200) : null,
        mime: att ? headerText(att.mime, 120) : null,
        content: att ? Buffer.from(att.content) : null,
      });
      /** Pièce non lue, enregistrée et, si `prevenir`, signalée au restaurant (C03-199) : le fournisseur la croit reçue. */
      const nonLue = async (
        att: InboxMessage["attachments"][number] | null,
        messageId: string,
        etat: { status: "illisible" | "sans_piece"; error?: string; fileName?: string | null },
        prevenir: boolean,
      ) => {
        const [mail] = await dbx
          .insert(M)
          .values({ ...header(att, messageId), ...etat })
          .onConflictDoNothing()
          .returning({ id: M.id });
        if (mail && prevenir)
          for (const orgId of await openAccountsOf(inbox, dbx))
            await withTenant(orgId, () => dbx.transaction((tx) => saveOutcome(mail.id, inbox, failed(orgId), msg, tx)));
      };
      const id = storedId(msg.messageId);
      if (!files.read.length) {
        const att = files.late ?? files.unread;
        if (compte.trop)
          // Lecture jamais finie : la pièce n'est pas gardée, l'antivirus ne l'a peut-être pas vue.
          await nonLue(null, id, { status: "illisible", fileName: headerText(compte.trop.fileName, 200) }, true);
        else if (files.late) await nonLue(att, id, { status: "illisible", error: TOO_LONG }, true);
        else if (att) await nonLue(att, id, { status: "illisible" }, looksLikePriceList(att));
        else if (msg.tooHeavy)
          await nonLue(
            null,
            id,
            {
              status: "illisible",
              error: TOO_HEAVY,
              fileName: msg.tooHeavy.fileName ? headerText(msg.tooHeavy.fileName, 200) : null,
            },
            true,
          );
        else await nonLue(null, id, { status: "sans_piece" }, false);
        continue;
      }
      if (files.late) await nonLue(files.late, `${id}#suite`, { status: "illisible", error: TOO_LONG }, true);
      // Une mercuriale par pièce, la première rangée en dernier sous l'identifiant de l'e-mail : tant qu'une autre n'est pas
      // finie (serveur redémarré), l'e-mail compte comme non lu et sera repris.
      let running = false;
      for (const i of [...files.read.keys()].reverse()) {
        const { att, ...file } = files.read[i]!;
        const messageId = i ? `${id}#${i + 1}` : id;
        if (!i && running) break;
        const [mail] = await dbx
          .insert(M)
          .values({ ...header(att, messageId), status: "erreur", error: essai(1), createdAt: now })
          .onConflictDoUpdate({
            target: [M.inboxId, M.messageId],
            set: {
              createdAt: now,
              error: sql`'essai ' || (split_part(${M.error}, ' ', 2)::int + 1)`,
            },
            // Relu au moment d'écrire : si l'autre copie du serveur vient de le reprendre, celle-ci ne prend rien.
            setWhere: aReprendre(now),
          })
          .returning({ id: M.id, error: M.error });
        if (!mail) {
          const [other] = await dbx
            .select({ status: M.status, error: M.error })
            .from(M)
            .where(and(eq(M.inboxId, inbox.id), eq(M.messageId, messageId)));
          running ||= other?.status === "erreur" && other.error !== essai(ESSAIS_MAX + 1);
          continue;
        }
        const dejaFaits = new Set(
          (
            await dbx
              .select({ id: schema.priceListMailResults.organizationId })
              .from(schema.priceListMailResults)
              .where(eq(schema.priceListMailResults.mailId, mail.id))
          ).map((r) => r.id),
        );
        const effectiveDate = todayParis(msg.date < now ? msg.date : now);
        for (const orgId of await openAccountsOf(inbox, dbx)) {
          if (dejaFaits.has(orgId)) continue;
          let out: OrgOutcome;
          try {
            if (mail.error === essai(ESSAIS_MAX + 1)) throw new Error(`interrompue ${ESSAIS_MAX} fois`);
            const ctx = await actorIn(orgId, inbox, dbx);
            const lue = { fileName: att.fileName, ...file };
            // Prix et compte rendu ensemble (C12-101) : arrêté entre les deux, le serveur reprenait l'e-mail, trouvait les prix déjà
            // là, et annonçait « 0 prix, 0 hausse » sans prévenir personne.
            out = await withTenant(orgId, () =>
              dbx.transaction(async (tx) => {
                const o = await applyInOrg(orgId, ctx, msg, lue, effectiveDate, tx as unknown as DB);
                await saveOutcome(mail.id, inbox, o, msg, tx);
                return o;
              }),
            );
          } catch (e) {
            console.error("[mercuriales e-mail] application", orgId, e);
            out = failed(orgId);
            const refus = out;
            await withTenant(orgId, () => dbx.transaction((tx) => saveOutcome(mail.id, inbox, refus, msg, tx)));
          }
          if (out.applied) updated.add(`${inbox.id}:${orgId}`);
        }
        await dbx.update(M).set({ status: "traite", error: null }).where(eq(M.id, mail.id));
      }
    }
    return { accounts: updated.size };
  });
}

/**
 * Lecture comptée en base AVANT d'ouvrir les pièces (C13-172) : si le serveur s'arrête pendant la lecture, l'e-mail n'est pas
 * relu sans fin et ne bloque pas les suivants. Après trois lectures jamais finies, `trop` : il est rangé « illisible » et les
 * restaurants sont prévenus. La marque s'efface quand la lecture se termine.
 */
async function compterLecture(inboxId: string, msg: InboxMessage, now: Date, dbx: DB) {
  const M = schema.priceListMails;
  const att = priceListAttachments(msg.attachments).flat()[0];
  if (!att) return { trop: null, fini: async () => {} };
  const messageId = `${storedId(msg.messageId)}#lecture`;
  const [marque] = await dbx
    .insert(M)
    .values({ inboxId, messageId, receivedAt: msg.date, status: "erreur", error: essai(1), createdAt: now })
    .onConflictDoUpdate({
      target: [M.inboxId, M.messageId],
      set: { error: sql`'essai ' || (split_part(${M.error}, ' ', 2)::int + 1)` },
    })
    .returning({ id: M.id, error: M.error });
  return {
    trop: Number(marque!.error!.split(" ")[1]) > ESSAIS_MAX ? att : null,
    fini: async () => void (await dbx.delete(M).where(eq(M.id, marque!.id))),
  };
}

/** Marque d'un e-mail ou d'une pièce au-dessus de la limite de poids (colonne `error`, statut « illisible »). */
export const TOO_HEAVY = "trop_lourd";
/** Marque des pièces laissées de côté quand les premières ont pris tout le temps de lecture de l'e-mail (C13-125). */
export const TOO_LONG = "trop_long";
const failed = (organizationId: string): OrgOutcome => ({
  organizationId,
  status: "erreur",
  supplierId: null,
  applied: 0,
  increases: 0,
  pending: [],
});

/** Comptes visés par une adresse, sans les comptes suspendus. */
async function openAccountsOf(inbox: Inbox, dbx: DB): Promise<string[]> {
  const ids = [...(await targetsOf(inbox, dbx)).keys()];
  if (!ids.length) return [];
  const open = new Set(
    (
      await dbx
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .where(and(inArray(schema.organizations.id, ids), isNull(schema.organizations.suspendedAt)))
    ).map((o) => o.id),
  );
  return ids.filter((id) => open.has(id));
}

type ReadFile = NonNullable<Awaited<ReturnType<typeof readPriceList>>> & { att: InboxMessage["attachments"][number] };
/**
 * Toutes les mercuriales d'un e-mail (C03-198) : avant, seule la première pièce était lue, et des conditions générales en PDF
 * jointes avant le tarif le faisaient perdre. `unread` : à défaut, la pièce qui aurait dû être lue. `late` : la première pièce
 * laissée de côté parce que les autres ont pris tout le temps de lecture.
 */
async function readAttachments(recues: InboxMessage["attachments"]) {
  // Une pièce jointe infectée est écartée : ni lue, ni gardée, ni transmise à l'équipe.
  const attachments: typeof recues = [];
  for (const att of recues) if (!(await estInfecte(att.content))) attachments.push(att);
  const ranks = priceListAttachments(attachments);
  const debut = performance.now();
  let late: InboxMessage["attachments"][number] | null = null;
  for (const rank of ranks) {
    const read: ReadFile[] = [];
    for (const att of rank) {
      if (performance.now() - debut > LECTURE_PAR_MAIL_MS) {
        late = att;
        break;
      }
      try {
        const file = await readPriceList(att);
        if (file?.rows.length) read.push({ att, ...file });
      } catch (e) {
        if (!(e instanceof DomainError)) console.error("[mercuriales e-mail] lecture", e);
      }
    }
    if (read.length || late) return { read, unread: null, late };
  }
  return { read: [], unread: ranks[0]?.[0] ?? null, late };
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

async function saveOutcome(mailId: string, inbox: Inbox, out: OrgOutcome, msg: InboxMessage, tx: Tx) {
  const [row] = await tx
    .insert(schema.priceListMailResults)
    .values({
      organizationId: out.organizationId,
      mailId,
      supplierId: out.supplierId,
      status: out.status,
      applied: out.applied,
      increases: out.increases,
      pending: out.pending,
    })
    .onConflictDoNothing()
    .returning({ id: schema.priceListMailResults.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: out.organizationId,
    userId: null,
    action: "price_list.mail",
    entityType: "supplier",
    entityId: out.supplierId,
    after: {
      resultId: row.id,
      inboxId: inbox.id,
      from: bareEmail(msg.from),
      status: out.status,
      applied: out.applied,
      increases: out.increases,
      pending: out.pending.length,
    },
  });
  // Les personnes qui gèrent les produits sont prévenues de ce qui reste à faire (rien si tout est appliqué sans hausse).
  if (out.status === "appliquee" && !out.increases) return;
  const recipients = (
    await tx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, out.organizationId))
  ).map((m) => m.userId);
  const ctxs = await mapLimit(tx, recipients, 1, (u) => loadAccessContext(u, out.organizationId, tx));
  const who = ctxs.filter((c) => c && hasPermission(c, "stock.manage")).map((c) => c!.userId);
  await dispatchNotification(tx, out.organizationId, who, {
    category: "commandes",
    kind: "mercuriale_recue",
    title:
      out.status === "fournisseur_inconnu"
        ? "Mercuriale reçue d'un expéditeur inconnu"
        : out.status === "erreur"
          ? "Mercuriale reçue non appliquée"
          : out.pending.length
            ? `Mercuriale reçue : ${pluriel(out.pending.length, "ligne")} à vérifier`
            : `Mercuriale reçue : ${pluriel(out.increases, "hausse")} de prix`,
    // Le titre seul ne disait pas quoi faire d'une mercuriale restée sans effet.
    body: [
      `${bareEmail(msg.from) ?? "Expéditeur inconnu"}${msg.subject ? ` · ${msg.subject.slice(0, 120)}` : ""}`,
      ...(out.status === "erreur" ? ["Aucun prix n'a changé : ouvrez-la pour voir pourquoi."] : []),
      ...(out.status === "fournisseur_inconnu"
        ? ["Aucun prix n'a changé : ajoutez cette adresse sur la fiche du bon fournisseur."]
        : []),
    ].join(" · "),
    href: `/achats/mercuriales/recues#r-${row.id}`,
  });
}

/* ───────────── Passage planifié ───────────── */

/** E-mails dont le traitement échoue : trois essais, puis ils laissent la place aux autres (oublié au redémarrage). */
const failures = new Map<string, number>();
const MAX_TRIES = 3;

/** Lit la boîte d'ALTAIR et traite les mercuriales des derniers jours. Rien si la boîte n'est pas reliée ou sans adresse active. */
export async function runPriceListInbox(now = new Date(), fetcher?: InboxFetcher, dbx: DB = defaultDb) {
  const active = await withoutTenant(() =>
    dbx
      .select({ id: schema.priceListInboxes.id })
      .from(schema.priceListInboxes)
      .where(isNull(schema.priceListInboxes.disabledAt))
      .limit(1),
  );
  if (!active.length) return { messages: 0, accounts: 0, skipped: "aucune adresse" as const };
  const box = await platformInboxBox();
  if (!box) return { messages: 0, accounts: 0, skipped: "boîte non reliée" as const };
  const fetch = fetcher ?? (await import("@/lib/mail/imap-inbox")).fetchInboxMessages;
  const since = new Date(now.getTime() - INBOX_LOOKBACK_DAYS * 86_400_000);
  const list = await fetch(box, since, async (headers) => {
    const wanted = await mailsToRead(headers, now, dbx);
    return headers.map((h, i) => wanted[i]! && (failures.get(h.messageId) ?? 0) < MAX_TRIES);
  });
  let messages = 0,
    accounts = 0;
  for (const m of list) {
    const r = await processPriceListMail(m, now, dbx).catch((e) => {
      console.error("[mercuriales e-mail]", m.messageId, e);
      if (failures.size > 1000) failures.clear();
      failures.set(m.messageId, (failures.get(m.messageId) ?? 0) + 1);
      return null;
    });
    if (r) {
      messages++;
      accounts += r.accounts;
    }
  }
  return { messages, accounts, skipped: null };
}

/* ───────────── Écran du restaurant ───────────── */

/** Mercuriales à vérifier montrées en plus des dernières reçues. */
const MAX_WAITING_SHOWN = 200;

/**
 * Les dernières mercuriales reçues, et toutes celles qui attendent encore une décision (C16-305) : au-delà de `limit`, une
 * mercuriale à vérifier disparaissait de la page, et l'alerte qui l'annonçait menait à une liste sans elle.
 */
export async function receivedPriceLists(ctx: AccessContext, limit = 30, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const R = schema.priceListMailResults,
    M = schema.priceListMails;
  const mine = eq(R.organizationId, ctx.organizationId);
  const rows = await withoutTenant(() =>
    // Sans isolation pour l'en-tête de l'e-mail (table de la plateforme) ; les résultats restent filtrés sur ce compte.
    dbx
      .select({
        r: R,
        fromAddress: M.fromAddress,
        subject: M.subject,
        receivedAt: M.receivedAt,
        fileName: M.fileName,
        hasFile: sql<boolean>`${M.content} IS NOT NULL`,
        mailStatus: M.status,
        mailError: M.error,
        supplierName: schema.suppliers.name,
      })
      .from(R)
      .innerJoin(M, eq(M.id, R.mailId))
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, R.supplierId))
      .where(
        and(
          mine,
          or(
            inArray(
              R.id,
              dbx
                .select({ id: R.id })
                .from(R)
                .innerJoin(M, eq(M.id, R.mailId))
                .where(mine)
                .orderBy(desc(M.receivedAt), desc(R.id))
                .limit(limit),
            ),
            and(eq(R.status, "a_verifier"), isNull(R.reviewedAt)),
            // Fournisseur à choisir : possible tant que la pièce est gardée.
            and(eq(R.status, "fournisseur_inconnu"), isNull(R.reviewedAt), isNotNull(M.content)),
          ),
        ),
      )
      .orderBy(desc(M.receivedAt), desc(R.id))
      .limit(limit + MAX_WAITING_SHOWN),
  );
  return rows.map(({ r, ...mail }) => ({ ...r, ...mail }));
}

/** Pièce jointe d'une mercuriale reçue par ce compte (téléchargement). */
export async function receivedPriceListFile(ctx: AccessContext, resultId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const R = schema.priceListMailResults,
    M = schema.priceListMails;
  const [row] = await withoutTenant(() =>
    dbx
      .select({ fileName: M.fileName, mime: M.mime, content: M.content })
      .from(R)
      .innerJoin(M, eq(M.id, R.mailId))
      .where(and(eq(R.id, resultId), eq(R.organizationId, ctx.organizationId)))
      .limit(1),
  );
  return row?.content
    ? {
        fileName: row.fileName ?? "mercuriale",
        mime: row.mime ?? "application/octet-stream",
        content: new Uint8Array(row.content),
      }
    : null;
}

async function loadResult(ctx: AccessContext, resultId: string, dbx: DB) {
  const [r] = await dbx
    .select()
    .from(schema.priceListMailResults)
    .where(
      and(
        eq(schema.priceListMailResults.id, resultId),
        eq(schema.priceListMailResults.organizationId, ctx.organizationId),
      ),
    );
  if (!r) throw new PriceListInboxError("Mercuriale introuvable.");
  return r;
}

/**
 * Applique des lignes restées à vérifier (produit reconnu et prix lu), cochées par la personne. Les autres lignes restent.
 * Quand plus rien n'est à vérifier, la mercuriale passe « appliquée ».
 */
export async function applyPendingPriceLines(
  ctx: AccessContext,
  resultId: string,
  lines: number[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const r = await loadResult(ctx, resultId, dbx);
  if (!r.supplierId)
    throw new PriceListInboxError("Fournisseur inconnu : importez cette mercuriale depuis la fiche du fournisseur.");
  const pick = new Set(lines);
  // Prix datés du jour de réception, pas du jour de la vérification : une mercuriale vérifiée en retard ne remplace pas une plus
  // récente (C03-028). En-tête de l'e-mail lu sans isolation (table de la plateforme), à partir du résultat de ce compte.
  const [mail] = await withoutTenant(() =>
    dbx
      .select({ receivedAt: schema.priceListMails.receivedAt })
      .from(schema.priceListMails)
      .where(eq(schema.priceListMails.id, r.mailId)),
  );
  const now = new Date();
  const supplierId = r.supplierId;
  return dbx.transaction(async (tx) => {
    // Liste relue en la tenant (C12-018) : deux personnes qui la vérifient ne remettent pas les lignes de l'autre.
    const [encore] = await tx
      .select()
      .from(schema.priceListMailResults)
      .where(eq(schema.priceListMailResults.id, r.id))
      .for("update");
    const chosen = (encore?.pending ?? []).filter((p) => pick.has(p.line) && p.itemId && p.newPrice);
    if (!encore || !chosen.length) throw new PriceListInboxError("Aucune ligne applicable cochée.");
    const res = await applyPriceList(
      ctx,
      supplierId,
      {
        fileName: "Mercuriale reçue par e-mail (vérifiée)",
        effectiveDate: todayParis(mail && mail.receivedAt < now ? mail.receivedAt : now),
        basis: "unit",
        lines: chosen.map((p) => ({
          itemId: p.itemId!,
          priceHt: p.newPrice!,
          ref: p.ref,
          unit: p.unit,
          vatRate: p.vatRate,
        })),
      },
      tx as unknown as DB,
    );
    const left = encore.pending.filter((p) => !chosen.includes(p));
    await tx
      .update(schema.priceListMailResults)
      .set({
        pending: left,
        // Plus ancien que le prix en cours : gardé dans l'historique, pas « mis à jour », comme à la réception (C03-337).
        applied: encore.applied + res.applied - res.outdated,
        increases: encore.increases + res.increases,
        status: left.length ? "a_verifier" : "appliquee",
        reviewedAt: left.length ? null : new Date(),
      })
      .where(eq(schema.priceListMailResults.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.mail_review",
      entityType: "supplier",
      entityId: r.supplierId,
      after: { resultId: r.id, applied: res.applied, left: left.length },
    });
    return { applied: res.applied - res.outdated, left: left.length, outdated: res.outdated };
  });
}

/**
 * Fournisseur choisi à la main pour une mercuriale non reconnue (C03-201) : le fichier déjà reçu est relu et ses lignes attendent
 * une vérification, comme pour un expéditeur non prouvé. Avant, il fallait le télécharger puis l'importer de nouveau.
 */
export async function assignReceivedPriceList(
  ctx: AccessContext,
  resultId: string,
  supplierId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const r = await loadResult(ctx, resultId, dbx);
  if (r.status !== "fournisseur_inconnu")
    throw new PriceListInboxError("Le fournisseur de cette mercuriale est déjà connu.");
  const stored = await receivedPriceListFile(ctx, resultId, dbx);
  const file = stored && (await readPriceList(stored));
  if (!file?.rows.length) throw new PriceListInboxError("Aucun prix lisible dans ce fichier.");
  const pending: PendingPriceLine[] = [];
  for (const l of await previewPriceList(ctx, supplierId, file.rows, "unit", dbx)) {
    const variation = l.variation?.toString() ?? null;
    const d = autoDecision({
      status: l.status,
      itemId: l.item?.id ?? null,
      newPrice: l.newPrice,
      variation,
      trusted: false,
    });
    if (d !== "appliquer") pending.push(pendingLine(l, variation, d));
  }
  const kept = keptPending(pending);
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(schema.priceListMailResults)
      .set({ supplierId, pending: kept, status: kept.length ? "a_verifier" : "appliquee" })
      .where(
        and(
          eq(schema.priceListMailResults.id, r.id),
          eq(schema.priceListMailResults.organizationId, ctx.organizationId),
          eq(schema.priceListMailResults.status, "fournisseur_inconnu"),
        ),
      )
      .returning({ id: schema.priceListMailResults.id });
    if (!done.length) throw new PriceListInboxError("Le fournisseur de cette mercuriale est déjà connu.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.mail_supplier",
      entityType: "supplier",
      entityId: supplierId,
      after: { resultId: r.id, pending: kept.length },
    });
  });
  return { pending: kept.length };
}

/** Lignes restantes laissées de côté (rien n'est appliqué) : la mercuriale ne s'affiche plus comme à vérifier. */
export async function dismissPendingPriceLines(ctx: AccessContext, resultId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const r = await loadResult(ctx, resultId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.priceListMailResults)
      .set({ reviewedAt: new Date() })
      .where(eq(schema.priceListMailResults.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.mail_dismiss",
      entityType: "supplier",
      entityId: r.supplierId,
      after: { resultId: r.id, left: r.pending.length },
    });
  });
}

/** Mercuriales reçues sur l'adresse d'un groupe (administration ALTAIR) : expéditeur, état, comptes mis à jour. */
export const groupReceivedPriceLists = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const M = schema.priceListMails,
      I = schema.priceListInboxes;
    const mails = await dbx
      .select({ m: sansFichiers(M) })
      .from(M)
      .innerJoin(I, eq(I.id, M.inboxId))
      .where(eq(I.groupId, groupId))
      .orderBy(desc(M.receivedAt))
      .limit(20);
    const ids = mails.map((x) => x.m.id);
    const results = ids.length
      ? await dbx
          .select({
            mailId: schema.priceListMailResults.mailId,
            status: schema.priceListMailResults.status,
            applied: schema.priceListMailResults.applied,
            reviewedAt: schema.priceListMailResults.reviewedAt,
            org: schema.organizations.name,
          })
          .from(schema.priceListMailResults)
          .innerJoin(schema.organizations, eq(schema.organizations.id, schema.priceListMailResults.organizationId))
          .where(inArray(schema.priceListMailResults.mailId, ids))
      : [];
    return mails.map(({ m }) => ({
      id: m.id,
      fromAddress: m.fromAddress,
      subject: m.subject,
      receivedAt: m.receivedAt,
      fileName: m.fileName,
      status: m.status,
      results: results.filter((r) => r.mailId === m.id),
    }));
  });

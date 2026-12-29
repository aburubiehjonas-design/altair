import { pluriel } from "@/lib/format/pluriel";
import { mapLimit } from "@/lib/db/concurrency";
import { and, eq, lt, isNotNull, ne, inArray, isNull, notExists, sql, not } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { withoutTenant, withTenant } from "@/lib/db/tenant";
import { hasPermission } from "@/lib/auth/permissions";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { estInfecte } from "@/lib/services/core/fichiers-recus";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { platformInboxBox } from "@/lib/services/core/mail";
import { readPriceFile } from "@/lib/imports/price-list";
import { priceCount, priceRowsFromText } from "@/lib/imports/price-list-text";
import { type OcrMime, ocrBest } from "@/lib/ocr/tesseract";
import { todayParis } from "@/lib/web/scope";
import { DomainError } from "@/lib/errors";
import {
  attachmentKind,
  tokensFromRecipients,
  bareEmail,
  looksLikePriceList,
  priceListAttachments,
  INBOX_LOOKBACK_DAYS,
} from "@/lib/purchasing/price-list-inbox";
import { lectureDisponible, noterLecture, LECTURE_PAR_MAIL_MS } from "@/lib/purchasing/budget-lecture";
import {
  type InboxHeader,
  type InboxMessage,
  type OrgOutcome,
  actorIn,
  applyInOrg,
  type Inbox,
  targetsOf,
  type Tx,
  type InboxFetcher,
} from "@/lib/services/purchasing/price-list-inbox-commun";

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
export async function readPriceList(a: { fileName: string; mime: string; content: Uint8Array }) {
  if (attachmentKind(a) === "scan") {
    const mime = ocrMime(a);
    if (!mime) return null;
    const text = await ocrBest(a.content, mime, priceCount, Infinity);
    return { rows: priceRowsFromText(text).rows, text };
  }
  const file = readPriceFile(a.fileName, a.content);
  return { rows: file.list().rows, text: file.text };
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
        // Pièce et alerte ensemble (C12-354) : arrêté entre les deux, le serveur gardait la pièce, ne la relisait plus, et personne
        // n'apprenait que l'envoi du fournisseur n'avait servi à rien.
        await dbx.transaction(async (tx) => {
          const [mail] = await tx
            .insert(M)
            .values({ ...header(att, messageId), ...etat })
            .onConflictDoNothing()
            .returning({ id: M.id });
          if (mail && prevenir)
            for (const orgId of await openAccountsOf(inbox, tx as unknown as DB))
              await saveOutcome(mail.id, inbox, failed(orgId), msg, tx);
        });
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

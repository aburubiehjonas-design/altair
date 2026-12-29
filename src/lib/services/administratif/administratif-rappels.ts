/**
 * Rappels d'échéance des documents (v0.897, audit 360° chantier 05). La page Documents promettait un rappel, mais rien ne
 * partait depuis le retrait des automatisations. À partir de 8 h (Paris), chaque personne qui gère les documents d'un
 * établissement est prévenue une fois par étape (délai du document, 30 jours, 7 jours, date passée, puis chaque mois tant
 * que le papier expiré n'est pas remplacé) pour l'échéance et pour la date de préavis, dans une seule notification par établissement.
 *
 * Mémoire des rappels : le journal d'audit (action document.reminder), sans nouvelle table. Une date corrigée change la
 * clé, donc relance les rappels. Personne ne reçoit le nom d'un document que son rôle ne peut pas lire.
 */
import { cutText } from "@/lib/format/couper";
import { chacun } from "@/lib/ops/chacun";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission } from "@/lib/auth/permissions";
import {
  reminderAdvice,
  reminderKey,
  reminderText,
  remindersOf,
  stillCurrent,
  type DatedDoc,
  type Reminder,
} from "@/lib/administratif/echeances";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications, unreadReminders } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { todayParis } from "@/lib/web/scope";

export const REMINDER_CATEGORY = "papiers";
export const REMINDER_KIND = "document_echeance";
const REMINDER_ACTION = "document.reminder";
const FROM_HOUR = 8,
  TO_HOUR = 20;
const LISTED = 5;

const B = schema.businessDocuments,
  E = schema.establishments,
  O = schema.organizations,
  L = schema.auditLog;

interface Row extends DatedDoc {
  id: string;
  organizationId: string;
  establishmentId: string;
  establishment: string;
  sensitivity: string;
}
type Due = { doc: Row; reminder: Reminder };

/**
 * Restaurants où personne ne reçoit ce sujet, avec le jour de l'essai (C16-128) : un essai par jour suffit. Refait à chaque
 * passe, il écrivait une ligne « non envoyé » par personne et par canal toutes les 15 minutes dans l'historique.
 */
const unheard = new Map<string, string>();

export async function runDocumentReminders(
  now = new Date(),
  opts: { hour?: number } = {},
  dbx: DB = defaultDb,
): Promise<{ establishments: number; reminders: number }> {
  const out = { establishments: 0, reminders: 0 };
  await settleRenewed(now, dbx);
  if (opts.hour !== undefined && (opts.hour < FROM_HOUR || opts.hour > TO_HOUR)) return out;
  const today = todayParis(now);
  const near = sql`(${B.expiresOn} <= ${today}::date + ${B.reminderDays} OR ${B.noticeOn} <= ${today}::date + ${B.reminderDays})`;
  const places = await dbx
    .selectDistinct({ org: B.organizationId, est: B.establishmentId })
    .from(B)
    .innerJoin(O, eq(O.id, B.organizationId))
    .where(and(isNull(B.archivedAt), eq(O.isDemo, false), organisationOuverte(B.organizationId), near));
  const suite = chacun("papiers à renouveler");
  for (const p of places) {
    if (unheard.get(p.est) === today) continue;
    try {
      const sent = await remindEstablishment(p.org, p.est, today, dbx);
      if (sent) out.establishments++;
      out.reminders += sent;
    } catch (e) {
      // Un établissement en échec n'empêche pas les autres d'être prévenus.
      suite.rater(`établissement ${p.est}`, e);
    }
  }
  suite.conclure();
  return out;
}

const DATED = {
  id: B.id,
  organizationId: B.organizationId,
  establishmentId: B.establishmentId,
  establishment: E.name,
  title: B.title,
  party: B.party,
  checklistCode: B.checklistCode,
  expiresOn: B.expiresOn,
  noticeOn: B.noticeOn,
  reminderDays: B.reminderDays,
  sensitivity: B.sensitivity,
};
const datedDocs = (dbx: Pick<DB, "select">, org: string, est: string): Promise<Row[]> =>
  dbx
    .select(DATED)
    .from(B)
    .innerJoin(E, eq(E.id, B.establishmentId))
    .where(and(eq(B.organizationId, org), eq(B.establishmentId, est), isNull(B.archivedAt)));

/** Papier renouvelé, archivé ou date corrigée (C16-129) : son rappel ne reste pas « non lu » pour toujours. */
async function settleRenewed(now: Date, dbx: DB) {
  const today = todayParis(now);
  const suite = chacun("papiers renouvelés");
  const docs = new Map<string, Promise<Row[]>>();
  for (const w of await unreadReminders(dbx, REMINDER_KIND, now)) {
    const est = w.est;
    if (!est || !w.href) continue;
    await suite.essayer(`établissement ${est}`, async () => {
      if (!docs.has(est)) docs.set(est, datedDocs(dbx, w.org, est));
      const doc = new URLSearchParams(w.href!.split("?")[1]).get("doc");
      const due = stillCurrent(await docs.get(est)!).some(
        (d) => (!doc || d.id === doc) && remindersOf(d, today).length > 0,
      );
      if (!due) await settleNotifications(dbx, w.org, { kinds: [REMINDER_KIND], title: w.title, href: w.href! });
    });
  }
  suite.conclure();
}

async function remindEstablishment(org: string, est: string, today: string, dbx: DB): Promise<number> {
  return dbx.transaction(async (tx) => {
    // Deux passages du planificateur en même temps : un seul envoie.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${REMINDER_ACTION}:${est}`}))`);
    const rows = await datedDocs(tx, org, est);
    const due: Due[] = stillCurrent(rows).flatMap((doc) =>
      remindersOf(doc, today).map((reminder) => ({ doc, reminder })),
    );
    if (!due.length) return 0;
    const seen = await tx
      .select({ id: L.entityId, key: sql<string>`${L.after}->>'key'` })
      .from(L)
      .where(
        and(
          eq(L.organizationId, org),
          eq(L.entityType, "document"),
          eq(L.action, REMINDER_ACTION),
          inArray(L.entityId, [...new Set(due.map((x) => x.doc.id))]),
        ),
      );
    const done = new Set(seen.map((x) => `${x.id}|${x.key}`));
    const isDone = (x: Due) => done.has(`${x.doc.id}|${reminderKey(x.reminder)}`);
    due.sort((a, b) => a.reminder.days - b.reminder.days || a.doc.title.localeCompare(b.doc.title, "fr"));
    if (due.every(isDone)) return 0;

    const told = new Set<Due>();
    // Un seul envoi pour ceux qui lisent les mêmes papiers : le centre sait alors qui, parmi eux, est en congé.
    const groups = new Map<string, { users: string[]; mine: Due[]; waiting: Due[] }>();
    for (const userId of await membersWith(tx, org, "documents.manage", est)) {
      const ctx = await loadAccessContext(userId, org, tx as unknown as DB);
      if (!ctx || !hasPermission(ctx, "compliance.view")) continue;
      const all = due.filter((x) => canReadSensitivity(ctx, x.doc.sensitivity));
      const mine = all.filter((x) => !isDone(x));
      if (!mine.length) continue;
      const key = all.map((x) => `${x.doc.id}|${reminderKey(x.reminder)}`).join();
      const g = groups.get(key);
      if (g) g.users.push(userId);
      else groups.set(key, { users: [userId], mine, waiting: all.filter(isDone) });
    }
    for (const { users, mine, waiting } of groups.values()) {
      const { title, body, href } = reminderMessage(mine, est, waiting);
      // Le nouveau rappel dit tout ce qui reste à faire : il remplace les précédents, encore non lus (CA16-03).
      for (const old of new Set([listHref(est), ...[...mine, ...waiting].map((x) => docHref(est, x.doc.id))]))
        await settleNotifications(tx, org, { kinds: [REMINDER_KIND], href: old, userIds: users });
      const r = await dispatchNotification(tx, org, users, {
        category: REMINDER_CATEGORY,
        kind: REMINDER_KIND,
        title,
        body,
        href,
      });
      // Sujet coupé par tous, ou module fermé (C16-127) : rien n'est noté, le rappel partira quand il pourra arriver.
      if (reachedSomeone(r)) for (const x of mine) told.add(x);
    }
    if (groups.size && !told.size) unheard.set(est, today);
    for (const { doc, reminder } of told)
      await writeAudit(tx, {
        organizationId: org,
        userId: null,
        action: REMINDER_ACTION,
        entityType: "document",
        entityId: doc.id,
        establishmentId: est,
        after: { key: reminderKey(reminder) },
        source: "planificateur",
      });
    return told.size;
  });
}

/** Texte d'une notification : un document nommé dans le titre, ou la liste des plus urgents. */
export function reminderMessage(
  list: readonly Due[],
  est: string,
  waiting: readonly Due[] = [],
): { title: string; body: string; href: string } {
  const first = list[0]!;
  const count = (l: readonly Due[]) => new Set(l.map((x) => x.doc.id)).size;
  const still = waiting.length ? ` Toujours à faire : ${named(waiting)}` : "";
  if (count(list) === 1)
    return {
      title: `${first.doc.title} : ${list.map((x) => reminderText(x.reminder)).join(", ")}`,
      body: `${first.doc.establishment}. ${reminderAdvice(first.reminder)}${still}`,
      href: count([...list, ...waiting]) === 1 ? docHref(est, first.doc.id) : listHref(est),
    };
  return {
    title: `${first.doc.establishment} : ${count([...list, ...waiting])} documents ${[...list, ...waiting].some((x) => x.reminder.kind === "preavis") ? "à suivre" : "à renouveler"}`,
    body: named(list) + still,
    href: listHref(est),
  };
}

const docHref = (est: string, id: string) => `/administratif/documents?e=${est}&doc=${id}`;
const listHref = (est: string) => `/administratif/documents?e=${est}&voir=traiter`;
const named = (list: readonly Due[]) => {
  const more = list.length - LISTED;
  const shown = list.slice(0, LISTED).map((x) => `${cutText(x.doc.title, 60)} (${reminderText(x.reminder)})`);
  return shown.join(", ") + (more > 0 ? `, et ${more} autre${more > 1 ? "s" : ""}.` : ".");
};

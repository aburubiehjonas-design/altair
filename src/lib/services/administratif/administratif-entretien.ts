/**
 * Rappels de pannes et d'entretien (audit 360°, chantier 06, tour 5) : panne bloquante, panne que personne n'a prise en
 * charge, panne qui dure, devis à valider, facture attendue après une réparation, entretien dont la date est passée. Une seule liste, lue par l'accueil « À faire » et par la cloche.
 * Les pannes d'un équipement archivé ne sont plus rappelées ; la facture d'une réparation déjà faite, si.
 */
import { cleDeRappel, estCeRappel, rappelEnvoye, restaurantsRappeles } from "@/lib/services/core/notification-rappel";
import { chacun } from "@/lib/ops/chacun";
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { allFor } from "@/lib/db/concurrency";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { TodoTask } from "@/lib/home/todo";
import { addDays } from "@/lib/team/planning";
import { servicesToPlan } from "@/lib/services/compliance/maintenance";
import { costAwaited } from "@/lib/services/compliance/maintenance-repairs-commun";
import { plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { dayWords, visitMoment } from "@/lib/maintenance/passage";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dispatchNotification, settleNotifications, unreadReminders } from "@/lib/services/core/notification-center";
import {
  type DispatchResult,
  ifSomeoneTold,
  membersWith,
  mustReach,
  reachedSomeone,
} from "@/lib/services/core/notification-commun";
import { reglagesJour } from "@/lib/services/haccp/reglages-jour";
import { closureOn } from "./administratif-fermetures";
import { organisationOuverte } from "@/lib/services/core/access";
import { todayParis } from "@/lib/web/scope";

const P = schema.maintenanceIssues,
  Q = schema.maintenanceQuotes,
  E = schema.equipment;
const DAY = 86_400_000;
const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Une panne ou un devis a déjà prévenu à son arrivée : la cloche n'y revient qu'après deux jours. */
const QUIET_DAYS = 2;
const REMIND_EVERY_DAYS = 7;
/** Un réparateur se réserve à l'avance : un mois avant à l'accueil, deux semaines avant dans la cloche. */
const PLAN_DAYS = 30;
const PLAN_DAYS_BELL = 14;
/** Un réparateur envoie sa facture après coup : elle n'est réclamée que deux semaines après la réparation. */
const INVOICE_DAYS = 14;
/** « Prise en charge » puis oubliée : une panne gênante ou petite est rappelée après un mois (C06-093). */
const LONG_DAYS = 30;
/** Avant une fermeture, le temps de trouver quelqu'un pour ouvrir au dépanneur (C06-397). */
const CLOSURE_DAYS = 7;

export interface MaintenanceReminder {
  key:
    | "bloquantes"
    | "a-prendre"
    | "qui-dure"
    | "devis"
    | "factures"
    | "entretiens"
    | "a-prevoir"
    | "garanties"
    | "passages"
    | "fermes"
    | "a-noter";
  title: string;
  detail: string;
  late: boolean;
  date: string | null;
  href: string;
  action: string;
}

const names = (l: readonly string[]) => l.slice(0, 3).join(", ") + (l.length > 3 ? ` et ${l.length - 3} de plus` : "");

/** L'appelant a vérifié les droits. `before` : seulement ce qui est arrivé avant cet instant. */
async function remindersOf(
  organizationId: string,
  establishmentId: string,
  today: string,
  o: { follow: boolean; quotes: boolean; before?: Date },
  dbx: DB,
): Promise<MaintenanceReminder[]> {
  const old = (d: Date) => !o.before || d <= o.before;
  const repairedBefore = new Date(Date.parse(`${today}T12:00:00Z`) - INVOICE_DAYS * DAY);
  const [issues, quotes, unbilled, services, warranties, inUse] = await Promise.all([
    o.follow
      ? dbx
          .select({
            id: P.id,
            title: P.title,
            severity: P.severity,
            status: P.status,
            at: P.reportedAt,
            equipment: E.name,
          })
          .from(P)
          .innerJoin(E, eq(E.id, P.equipmentId))
          .where(
            and(
              eq(P.organizationId, organizationId),
              eq(P.establishmentId, establishmentId),
              ne(P.status, "resolu"),
              isNull(E.archivedAt),
            ),
          )
          .orderBy(asc(P.reportedAt))
      : [],
    o.quotes
      ? dbx
          .select({ issueId: Q.issueId, repairer: Q.repairer, at: Q.createdAt, equipment: E.name })
          .from(Q)
          .innerJoin(P, eq(P.id, Q.issueId))
          .innerJoin(E, eq(E.id, P.equipmentId))
          .where(
            and(
              eq(Q.organizationId, organizationId),
              eq(Q.establishmentId, establishmentId),
              eq(Q.status, "a_valider"),
              ne(P.status, "resolu"),
              isNull(E.archivedAt),
            ),
          )
          .orderBy(asc(Q.createdAt))
      : [],
    o.follow
      ? dbx
          .select({ id: P.id, at: P.resolvedAt, repairer: Q.repairer, equipment: E.name })
          .from(Q)
          .innerJoin(P, eq(P.id, Q.issueId))
          .innerJoin(E, eq(E.id, P.equipmentId))
          .where(
            and(
              eq(Q.organizationId, organizationId),
              eq(Q.establishmentId, establishmentId),
              eq(Q.status, "valide"),
              eq(P.status, "resolu"),
              // Machine remplacée depuis : la réparation faite se paie quand même (C06-385).
              lte(P.resolvedAt, repairedBefore),
              costAwaited,
            ),
          )
          .orderBy(asc(P.resolvedAt))
      : [],
    o.follow ? servicesToPlan(organizationId, establishmentId, today, o.before ? PLAN_DAYS_BELL : PLAN_DAYS, dbx) : [],
    // Passé la date, la même réparation se paie : la fin de garantie s'annonce avant, jamais après (C06-144).
    o.follow
      ? dbx
          .select({ id: E.id, name: E.name, until: sql<string>`${E.warrantyUntil}::text` })
          .from(E)
          .where(
            and(
              eq(E.organizationId, organizationId),
              eq(E.establishmentId, establishmentId),
              isNull(E.archivedAt),
              gte(E.warrantyUntil, today),
              lte(E.warrantyUntil, addDays(today, o.before ? PLAN_DAYS_BELL : PLAN_DAYS)),
            ),
          )
          .orderBy(asc(E.warrantyUntil))
      : [],
    o.follow
      ? dbx
          .select({ id: E.id, name: E.name })
          .from(E)
          .where(
            and(eq(E.organizationId, organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt)),
          )
      : [],
  ]);
  const [issueVisits, serviceVisits] = await allFor(dbx, [
    () =>
      plannedVisits(
        organizationId,
        "maintenance_issue",
        issues.map((i) => i.id),
        dbx,
      ),
    () =>
      plannedVisits(
        organizationId,
        "equipment",
        inUse.map((e) => e.id),
        dbx,
      ),
  ]);
  const list = `/administratif/pannes?e=${establishmentId}`;
  const out: MaintenanceReminder[] = [];
  const add = (
    key: MaintenanceReminder["key"],
    rows: readonly { equipment: string; detail: string; href: string }[],
    one: string,
    many: string,
    rest: Pick<MaintenanceReminder, "late" | "date" | "action">,
  ) => {
    if (!rows.length) return;
    const first = rows[0]!;
    out.push({
      key,
      title: rows.length > 1 ? `${rows.length} ${many}` : `${one} : ${first.equipment}`,
      detail: rows.length > 1 ? names([...new Set(rows.map((r) => r.equipment))]) : first.detail,
      href: rows.length > 1 ? list : first.href,
      ...rest,
    });
  };
  // Un passage déjà passé n'est plus « attendu » : personne ne viendra (C06-317).
  const suivi = (visit: string | undefined, at: Date) =>
    !visit
      ? `signalée le ${fr(todayParis(at))}`
      : visitMoment(visit, today) === "passe"
        ? `passage prévu ${dayWords(visit)}, rien de noté depuis`
        : `dépanneur attendu ${dayWords(visit)}`;
  const waiting = issues
    .filter((i) => old(i.at))
    .map((i) => ({
      ...i,
      visit: issueVisits.get(i.id),
      detail: `${i.title}, ${suivi(issueVisits.get(i.id), i.at)}`,
      href: `/maintenance/pannes/${i.id}`,
    }));
  add(
    "bloquantes",
    waiting.filter((i) => i.severity === "bloquant"),
    "Panne bloquante",
    "pannes bloquantes",
    { late: true, date: null, action: "Suivre" },
  );
  add(
    "a-prendre",
    waiting.filter((i) => i.severity !== "bloquant" && i.status === "ouvert" && !i.visit),
    "Panne à prendre en charge",
    "pannes à prendre en charge",
    { late: false, date: null, action: "Suivre" },
  );
  const longAgo = todayParis(new Date(Date.parse(`${today}T12:00:00Z`) - LONG_DAYS * DAY));
  add(
    "qui-dure",
    waiting.filter(
      (i) => i.severity !== "bloquant" && i.status === "en_cours" && !i.visit && todayParis(i.at) <= longAgo,
    ),
    "Panne qui dure",
    "pannes durent depuis plus d'un mois",
    { late: false, date: null, action: "Suivre" },
  );
  // Un rendez-vous pris remplace « à prendre en charge » et « appeler » : la veille et le jour même, il est annoncé ; passé sans
  // rien de noté, il est demandé (C06-211, C06-212). La cloche, une fois par semaine, ne dit que ce qui reste à noter.
  const visits = [
    ...issues.flatMap((i) => {
      const on = issueVisits.get(i.id);
      return on ? [{ equipment: i.equipment, on, what: i.title, href: `/maintenance/pannes/${i.id}` }] : [];
    }),
    ...inUse.flatMap((e) => {
      const on = serviceVisits.get(e.id);
      return on
        ? [{ equipment: e.name, on, what: "entretien", href: `/administratif/pannes/${e.id}?noter=1#interventions` }]
        : [];
    }),
  ].sort((a, b) => a.on.localeCompare(b.on));
  // Pendant les congés, « dépanneur attendu demain » se lisait trop tard : il se dit une semaine avant la fermeture (C06-397).
  const st = visits.length ? await reglagesJour(dbx, establishmentId) : null;
  const shut = visits.filter((v) => {
    const c = v.on >= today ? closureOn(st, v.on) : null;
    return c && c.from <= addDays(today, CLOSURE_DAYS) && (o.before || visitMoment(v.on, today) === "prevu");
  });
  add(
    "fermes",
    shut.map((v) => ({ ...v, detail: `${dayWords(v.on)}, ${v.what} : prévoyez quelqu'un pour ouvrir` })),
    "Dépanneur attendu pendant votre fermeture",
    "passages de dépanneur pendant votre fermeture",
    { late: false, date: shut[0]?.on ?? null, action: "Voir" },
  );
  for (const moment of o.before ? (["passe"] as const) : (["proche", "passe"] as const)) {
    const mine = visits.filter((v) => visitMoment(v.on, today) === moment);
    const near = moment === "proche";
    add(
      near ? "passages" : "a-noter",
      mine.map((v) => ({
        ...v,
        detail: near
          ? `${v.on === today ? "aujourd'hui" : "demain"}, ${v.what}${closureOn(st, v.on) ? ", restaurant fermé" : ""}`
          : `${v.what}, prévu ${dayWords(v.on)} : notez ce qui a été fait, ou la nouvelle date`,
      })),
      near ? "Dépanneur attendu" : "Passage à noter",
      near ? "passages de dépanneur aujourd'hui ou demain" : "passages de dépanneur à noter",
      { late: false, date: mine[0]?.on ?? null, action: near ? "Voir" : "Noter" },
    );
  }
  // Une panne peut avoir plusieurs devis : elle ne compte qu'une fois.
  const byIssue = new Map<string, string[]>();
  const pending = quotes.filter((q) => old(q.at));
  for (const q of pending) byIssue.set(q.issueId, [...(byIssue.get(q.issueId) ?? []), q.repairer]);
  add(
    "devis",
    [...byIssue].map(([id, repairers]) => ({
      equipment: pending.find((q) => q.issueId === id)!.equipment,
      detail: names(repairers),
      href: `/maintenance/pannes/${id}#devis`,
    })),
    "Devis à valider",
    "pannes avec un devis à valider",
    { late: false, date: null, action: "Décider" },
  );
  add(
    "factures",
    unbilled.map((u) => ({
      equipment: u.equipment,
      detail: `${u.repairer}, réparée le ${fr(todayParis(u.at!))}`,
      href: `/maintenance/pannes/${u.id}#facture`,
    })),
    "Facture de réparation attendue",
    "factures de réparation attendues",
    { late: false, date: null, action: "Déposer" },
  );
  for (const late of [true, false]) {
    const mine = services.filter((s) => s.late === late && !serviceVisits.has(s.id));
    add(
      late ? "entretiens" : "a-prevoir",
      mine.map((s) => ({
        equipment: s.name,
        detail: `prévu le ${fr(s.dueOn)}`,
        href: `/administratif/pannes/${s.id}${late ? "?noter=1#interventions" : ""}`,
      })),
      late ? "Entretien en retard" : "Entretien à prévoir",
      late ? "entretiens en retard" : "entretiens à prévoir",
      { late: false, date: mine[0]?.dueOn ?? null, action: late ? "Noter" : "Appeler" },
    );
  }
  add(
    "garanties",
    warranties.map((w) => ({
      equipment: w.name,
      detail: `jusqu'au ${fr(w.until)}, faites réparer les défauts avant`,
      href: `/administratif/pannes/${w.id}`,
    })),
    "Garantie bientôt terminée",
    "garanties bientôt terminées",
    { late: false, date: warranties[0]?.until ?? null, action: "Vérifier" },
  );
  return out;
}

/** Matériel à l'arrêt et entretiens dépassés, pour le point sécurité d'IA.LTAIR. Aucun montant (C06-368). */
export async function stoppedEquipment(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<MaintenanceReminder[]> {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const list = await remindersOf(ctx.organizationId, establishmentId, today, { follow: true, quotes: false }, dbx);
  return list.filter((r) => r.key === "bloquantes" || r.key === "entretiens");
}

/** Tâches de l'accueil : pannes et entretiens pour qui les suit, devis pour qui les valide. Huit lignes au plus. */
export async function maintenanceTodos(
  ctx: AccessContext,
  establishment: { id: string; name: string },
  o: { multi: boolean; today: string },
  dbx: DB = defaultDb,
): Promise<TodoTask[]> {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishment.id, dbx);
  const list = await remindersOf(
    ctx.organizationId,
    establishment.id,
    o.today,
    { follow: hasPermission(ctx, "maintenance.manage"), quotes: hasPermission(ctx, "maintenance.approve") },
    dbx,
  );
  return list.map((r) => ({
    key: `entretien-${r.key}-${establishment.id}`,
    module: "administratif",
    level: r.late ? "urgent" : "semaine",
    title: r.title,
    detail: o.multi ? `${r.detail} · ${establishment.name}` : r.detail,
    date: r.date,
    amount: null,
    minutes: 5,
    href: r.href,
    action: r.action,
    ...(o.multi ? { place: establishment.name } : {}),
  }));
}

/** Planificateur : au plus une notification par établissement et par semaine, entre 8 h et 20 h. Aucun montant dans la cloche. */
export async function runMaintenanceReminders(now: Date, hour: number, dbx: DB = defaultDb): Promise<number> {
  if (hour < 8 || hour >= 20) return 0; // 8 h : avec les autres rappels du jour
  const today = todayParis(now);
  const waiting = await unreadReminders(dbx, "entretien_a_suivre", now);
  const T = schema.establishments;
  const ests = await dbx
    .select({ id: T.id, org: T.organizationId, name: T.name })
    .from(T)
    .where(
      and(
        // Accès arrêté : rien ne part, le rappel non lu ne doit donc pas être remplacé par rien (C16-190).
        organisationOuverte(T.organizationId),
        or(
          sql`exists (select 1 from ${E} where ${and(eq(E.establishmentId, T.id), isNull(E.archivedAt))})`,
          // Dernier équipement retiré : son rappel non lu est à éteindre (C16-323).
          inArray(T.id, restaurantsRappeles(waiting, "entretien")),
        ),
      ),
    );
  let sent = 0;
  const suite = chacun("rappels d'entretien");
  for (const e of ests) {
    try {
      const title = `${e.name} : pannes et entretien à suivre`.slice(0, 200);
      const rappel = cleDeRappel("entretien", e.id);
      const before = new Date(now.getTime() - QUIET_DAYS * DAY);
      const due = () => remindersOf(e.org, e.id, today, { follow: true, quotes: true, before }, dbx);
      // Tout est fait depuis (C16-130) : le rappel de la semaine ne reste pas « non lu ».
      if (waiting.some((w) => w.org === e.org && estCeRappel(w, { rappel, title })) && !(await due()).length) {
        await settleNotifications(dbx, e.org, { kinds: ["entretien_a_suivre"], title, rappel });
        continue;
      }
      const recent = await rappelEnvoye(dbx, e.org, {
        rappel,
        title,
        category: "maintenance",
        since: new Date(now.getTime() - REMIND_EVERY_DAYS * DAY),
      });
      if (recent) continue;
      const all = await due();
      if (!all.length) continue;
      const [follow, decide] = await Promise.all([
        membersWith(dbx, e.org, "maintenance.manage", e.id),
        membersWith(dbx, e.org, "maintenance.approve", e.id),
      ]);
      const both = follow.filter((u) => decide.includes(u));
      const messages = [
        { who: both, list: all },
        { who: follow.filter((u) => !both.includes(u)), list: all.filter((r) => r.key !== "devis") },
        { who: decide.filter((u) => !both.includes(u)), list: all.filter((r) => r.key === "devis") },
      ].filter((m) => m.who.length && m.list.length);
      // La liste de cette semaine remplace celle d'avant, encore non lue (C16-141) : d'un seul tenant, jamais l'une sans l'autre.
      const told = await ifSomeoneTold(dbx, async (tx) => {
        let last: DispatchResult | null = null,
          reached = false;
        await settleNotifications(tx, e.org, { kinds: ["entretien_a_suivre"], title, rappel });
        for (const { who, list } of messages) {
          last = await dispatchNotification(tx, e.org, who, {
            category: "maintenance",
            kind: "entretien_a_suivre",
            title,
            rappel,
            body: `${list.map((r) => `${r.title} (${r.detail})`).join(", ")}.`,
            href: list.length === 1 ? list[0]!.href : `/administratif/pannes?e=${e.id}`,
          });
          reached ||= reachedSomeone(last);
        }
        // Personne ne l'a reçue (C16-217) : elle n'attend pas une semaine de plus.
        if (last && !reached) mustReach(last);
        return messages.length > 0;
      });
      if (told) sent++;
    } catch (err) {
      // Un restaurant en erreur ne prive pas les autres de leur rappel.
      suite.rater(`établissement ${e.id}`, err);
    }
  }
  suite.conclure();
  return sent;
}

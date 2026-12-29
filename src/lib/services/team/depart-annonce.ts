/**
 * Salarié qui part (audit 360°, chantier 16, C16-337) : son accès se fermait le lendemain de son dernier jour sans un mot, et
 * avec lui ses fiches de paie. Il l'apprend une semaine avant ; sinon, quand la sortie est immédiate, par un e-mail ce jour-là.
 *
 * Seulement s'il a des documents dans son espace. Jamais pour un contrat de moins d'un mois (un extra en signe parfois un par
 * jour), ni dans les 24 heures qui suivent la saisie : c'est au responsable d'annoncer la fin du contrat, pas à ALTAIR.
 */
import { and, desc, eq, exists, gte, isNull, like, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { untilMorning } from "@/lib/notify/priority";
import { organisationOuverte } from "@/lib/services/core/access";
import { enqueueMail, teamMailConfig } from "@/lib/services/core/mail";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, mustReach } from "@/lib/services/core/notification-commun";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const E = schema.employees,
  C = schema.employeeContracts,
  F = schema.employeeFiles,
  M = schema.memberships,
  D = schema.notificationDeliveries;

const DAYS_BEFORE = 7,
  /** Durée minimale du contrat, en jours. */
  LONG_ENOUGH = 27,
  SETTLED_MS = 24 * 3_600_000;
const KIND = "fin_acces",
  START = "Votre accès à ALTAIR";
/** Date en chiffres : `settleSolvedAlerts` la relit dans le titre. */
const fr = (iso: string) => iso.split("-").reverse().join("/");
const titleFor = (lastDay: string) => `${START} se ferme après le ${fr(lastDay)}`;

const hasFiles = (dbx: DB | Tx, employeeId: typeof E.id | string) =>
  exists(
    dbx
      .select({ id: F.id })
      .from(F)
      .where(and(eq(F.employeeId, employeeId), eq(F.visibleToEmployee, true))),
  );

/** Déjà prévenu de ce départ, ou d'un autre dans les dix derniers jours. */
async function told(dbx: DB | Tx, organizationId: string, userId: string, since: Date, title?: string) {
  const [d] = await dbx
    .select({ id: D.id })
    .from(D)
    .where(
      and(
        eq(D.organizationId, organizationId),
        eq(D.userId, userId),
        title ? eq(D.title, title) : and(like(D.title, `${START} %`), gte(D.createdAt, since)),
      ),
    )
    .limit(1);
  return !!d;
}

/**
 * Accueil de Mon espace : le dernier jour, quand l'alerte ci-dessous est partie (tour 186). Une fois lue, elle sort de la cloche, et rien
 * ne rappelait plus de garder ses documents. Même règle qu'elle : tant que l'alerte n'a rien dit, l'accueil ne dit rien.
 */
export async function myLastDay(
  me: { organizationId: string; userId: string | null; archivedAt: Date | null },
  contracts: readonly { endDate: string | null }[],
  today: string,
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (!me.userId || me.archivedAt || !contracts.length || contracts.some((c) => !c.endDate)) return null;
  const last = contracts
    .map((c) => c.endDate!)
    .sort()
    .at(-1)!;
  // Le lendemain matin, l'accès est encore ouvert (`exitDay`).
  if (last < addDays(today, -1) || last > addDays(today, DAYS_BEFORE)) return null;
  return (await told(dbx, me.organizationId, me.userId, new Date(), titleFor(last))) ? last : null;
}

/** Planificateur : dernier contrat fini dans la semaine, sans suite enregistrée. */
export async function runExitNotices(
  now = new Date(),
  opts: { hour?: number } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  if (opts.hour !== undefined && (opts.hour < 8 || opts.hour > 20)) return 0;
  const today = todayParis(now);
  const due = await dbx
    .select({ id: E.id, org: E.organizationId, userId: E.userId, end: C.endDate })
    .from(C)
    .innerJoin(E, eq(E.id, C.employeeId))
    // Le propriétaire garde toujours son accès (employee-exit.ts).
    .innerJoin(M, and(eq(M.userId, E.userId), eq(M.organizationId, E.organizationId), ne(M.role, "owner")))
    .where(
      and(
        isNull(E.archivedAt),
        organisationOuverte(E.organizationId),
        gte(C.endDate, today),
        lte(C.endDate, addDays(today, DAYS_BEFORE)),
        lte(sql`coalesce(${C.updatedAt}, ${C.createdAt})`, new Date(now.getTime() - SETTLED_MS)),
        // Avenants compris : ce qui compte est depuis quand il travaille ici sans coupure visible.
        sql`(select min(x.start_date) from ${C} x where x.employee_id = ${E.id}) <= ${C.endDate} - ${LONG_ENOUGH}::int`,
        sql`${C.endDate} - ${C.startDate} >= ${LONG_ENOUGH}::int`,
        sql`not exists (select 1 from ${C} x where x.employee_id = ${E.id} and coalesce(x.end_date, '9999-12-31') > ${C.endDate})`,
        hasFiles(dbx, E.id),
      ),
    );
  const suite = chacun("départs annoncés");
  let n = 0;
  for (const d of due) {
    const title = titleFor(d.end!);
    await suite.essayer(
      `salarié ${d.id}`,
      async () => {
        const sent = await ifSomeoneTold(dbx, async (tx) => {
          if (await told(tx, d.org, d.userId!, now, title)) return false;
          mustReach(
            await dispatchNotification(tx, d.org, [d.userId!], {
              category: "documents_rh",
              kind: KIND,
              title,
              body: "Votre contrat se termine ce jour-là. Téléchargez avant vos fiches de paie et vos documents. Si un nouveau contrat suit, votre accès continue.",
              href: "/mon-planning/documents",
              // Réglage « e-mail » coupé d'origine pour ce sujet, or c'est sa dernière chance de garder ses documents.
              emailToujours: true,
              email: ({ firstName, link, cfg }) => ({
                subject: title,
                text: `Bonjour ${firstName},\n\nD'après votre contrat enregistré dans ALTAIR, votre dernier jour est le ${fr(d.end!)}. Votre accès se ferme ensuite : téléchargez avant vos fiches de paie et vos documents. Si un nouveau contrat suit, votre accès continue et vous n'avez rien à faire.\n\n${link ? `${link}\n\n` : ""}${cfg.senderName}`,
              }),
            }),
          );
          return true;
        });
        if (sent) n++;
      },
      d.org,
    );
  }
  suite.conclure();
  return n;
}

/**
 * Accès sur le point d'être retiré : à appeler avant de supprimer l'appartenance. `parLaMain` : retiré par un responsable sans fin
 * de contrat (C16-346). Le motif n'est jamais dit, seulement comment garder ses fiches de paie.
 */
export async function tellAccessClosed(
  dbx: DB | Tx,
  organizationId: string,
  employee: { id: string; userId: string },
  parLaMain = false,
  now = new Date(),
) {
  const [e] = await dbx
    .select({ firstName: E.firstName })
    .from(E)
    .where(and(eq(E.id, employee.id), hasFiles(dbx, employee.id)));
  if (!e || (await told(dbx, organizationId, employee.userId, new Date(now.getTime() - 10 * 86_400_000)))) return;
  const [last] = await dbx
    .select({ start: C.startDate, end: C.endDate })
    .from(C)
    .where(eq(C.employeeId, employee.id))
    .orderBy(desc(sql`coalesce(${C.endDate}, '9999-12-31')`))
    .limit(1);
  if (!parLaMain && (!last?.end || last.end < addDays(last.start, LONG_ENOUGH))) return;
  const [u] = await dbx
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, employee.userId));
  const cfg = await teamMailConfig(organizationId, dbx);
  if (!u || !cfg) return;
  // Boîte ALTAIR en secours : une réponse n'arriverait pas au restaurant (C16-347).
  // Hors du centre de notifications (C16-341) : l'accès part aussitôt après, et une alerte d'un ancien membre est effacée de la file.
  await enqueueMail(
    dbx,
    organizationId,
    {
      kind: KIND,
      to: u.email,
      subject: `${START} est fermé`,
      text: `Bonjour ${e.firstName},\n\n${parLaMain ? "Votre" : "Votre contrat est terminé et votre"} accès à ALTAIR est fermé. Vos fiches de paie et vos documents restent dans votre dossier : s'il vous en manque, ${cfg.via ? "demandez-les à votre responsable" : "répondez à cet e-mail pour les demander"}.\n\n${cfg.senderName}`,
      notBefore: untilMorning(KIND, now),
    },
    cfg,
  );
}

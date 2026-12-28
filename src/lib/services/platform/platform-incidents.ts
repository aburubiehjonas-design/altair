/**
 * Incidents du site ALTAIR (audit 360° chantier 14, C14-025). À chaque passe du planificateur (15 minutes), les contrôles
 * de « Santé du site » sont relus : un contrôle en défaut ouvre un incident, son retour à la normale le ferme. Les
 * administrateurs ALTAIR sont prévenus dans la cloche (et sur leur téléphone selon leurs réglages), sans e-mail.
 * Une panne de la base elle-même ne peut pas s'écrire ici : c'est le rôle du signal de vie extérieur (supervision.ts).
 */
import { and, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import {
  INCIDENT_KEEP_DAYS,
  INCIDENT_QUIET_HOURS,
  SCHEDULER_SOURCE,
  mustAlert,
  planIncidents,
  taskChecks,
  dailyChecks,
  waitsSecondPass,
  type Seen,
} from "@/lib/platform/incidents";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { reachedSomeone } from "@/lib/services/core/notification-commun";
import { dateFr } from "@/lib/format/premier-du-mois";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { altairAdmins } from "@/lib/services/platform/team-notice";
import { collectChecks } from "@/lib/services/platform/supervision";

const I = schema.platformIncidents;

/** Relevé d'une passe. `checks` : contrôles déjà lus (tests). */
export async function recordIncidents(
  failed: readonly { name: string; error: string; quotidienne?: boolean }[],
  now: Date = new Date(),
  checks?: readonly Seen[],
  dbx: DB = defaultDb,
  dailyDone: readonly string[] = [],
): Promise<{ started: number; ended: number; notified: number }> {
  const read = [
    ...(checks ?? (await collectChecks(now, process.env, dbx))),
    ...dailyChecks(
      failed.filter((f) => f.quotidienne),
      dailyDone,
    ),
  ];
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const open = await tx.select().from(I).where(isNull(I.endedAt));
      const passes = failed.filter((f) => !f.quotidienne);
      const seen = [
        ...read,
        ...taskChecks(
          passes,
          open.map((o) => o.code),
        ),
      ];
      const plan = planIncidents(seen, open);
      const alerts: { id: string; check: Seen }[] = [];
      for (const c of plan.start) {
        const [row] = await tx
          .insert(I)
          .values({ code: c.code, label: c.label, status: c.status, detail: c.detail.slice(0, 1000), startedAt: now })
          .onConflictDoNothing()
          .returning({ id: I.id });
        if (row && mustAlert(c) && !waitsSecondPass(c.code)) alerts.push({ id: row.id, check: c });
      }
      for (const u of plan.update) {
        await tx
          .update(I)
          .set({ status: u.status, detail: u.detail.slice(0, 1000) })
          .where(eq(I.id, u.id));
        if (u.escalated) alerts.push({ id: u.id, check: u });
      }
      for (const o of open) {
        const c = seen.find((x) => x.code === o.code);
        // Jamais signalé : tâche à sa deuxième passe, personne à prévenir la première fois, ou défaut revenu et qui dure (C16-212).
        if (c && !o.notifiedAt && mustAlert(c) && !alerts.some((a) => a.id === o.id))
          alerts.push({ id: o.id, check: c });
      }
      if (plan.end.length) await tx.update(I).set({ endedAt: now }).where(inArray(I.id, plan.end));
      await tx.delete(I).where(lt(I.endedAt, new Date(now.getTime() - INCIDENT_KEEP_DAYS * 86_400_000)));
      let notified = 0;
      for (const a of alerts) if (await alertAdmins(tx, a.id, a.check, now)) notified++;
      return { started: plan.start.length, ended: plan.end.length, notified };
    }),
  );
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

async function alertAdmins(tx: Tx, incidentId: string, c: Seen, now: Date): Promise<boolean> {
  const quiet = new Date(now.getTime() - INCIDENT_QUIET_HOURS * 3_600_000);
  // Déjà signalé aujourd'hui pour ce contrôle, au moins aussi grave : la cloche ne resonne pas à chaque aller-retour.
  const [recent] = await tx
    .select({ id: I.id })
    .from(I)
    .where(
      and(
        ne(I.id, incidentId),
        eq(I.code, c.code),
        gt(I.notifiedAt, quiet),
        c.status === "panne" ? eq(I.status, "panne") : undefined,
      ),
    )
    .limit(1);
  if (recent) return false;
  let told = false;
  for (const [org, users] of await altairAdmins(tx)) {
    const r = await dispatchNotification(tx, org, users, {
      category: "entraide",
      kind: "incident_site",
      title: `${c.status === "panne" ? "Panne" : "À surveiller"} : ${c.label}`,
      body: c.detail.slice(0, 300),
      href: "/plateforme/site#incidents",
      email: false,
    });
    told ||= reachedSomeone(r);
  }
  // Personne ne l'a reçue : l'incident reste à signaler (C16-212).
  if (!told) return false;
  await tx.update(I).set({ notifiedAt: now }).where(eq(I.id, incidentId));
  return true;
}

/** Une mise en ligne arrête les passes quelques minutes ; au-delà d'une heure, des rappels ont été retardés ou perdus. */
const SCHEDULER_GAP_MS = 60 * 60_000;

/**
 * Au début et à la fin d'une passe : note l'heure. Au début, si la passe d'avant remonte à plus d'une heure, l'arrêt entre dans
 * l'historique des incidents et les administrateurs ALTAIR l'apprennent (C16-307) : au redémarrage, tout repartait sans un mot.
 */
export async function noteSchedulerPass(now: Date, start: boolean, dbx: DB = defaultDb): Promise<boolean> {
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const S = schema.contextSources;
      const [before] = await tx.select({ at: S.lastAttemptAt }).from(S).where(eq(S.source, SCHEDULER_SOURCE));
      await tx
        .insert(S)
        .values({ source: SCHEDULER_SOURCE, lastAttemptAt: now, lastSuccessAt: now })
        .onConflictDoUpdate({ target: S.source, set: { lastAttemptAt: now, lastSuccessAt: now } });
      const gap = start && before?.at ? now.getTime() - before.at.getTime() : 0;
      if (gap <= SCHEDULER_GAP_MS) return false;
      const minutes = Math.round(gap / 60_000);
      const time = (d: Date) =>
        dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(
          d,
        );
      const check: Seen = {
        code: "planificateur_arret",
        label: "Rappels et envois arrêtés",
        status: "panne",
        detail: `Aucun rappel ni envoi du ${time(before!.at!)} au ${time(now)} (${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}). Ils reprennent maintenant. Les oublis de pointage survenus pendant l'arrêt peuvent ne pas être signalés.`,
      };
      const [row] = await tx
        .insert(I)
        .values({ ...check, status: "panne", startedAt: before!.at!, endedAt: now })
        .returning({ id: I.id });
      await alertAdmins(tx, row!.id, check, now);
      return true;
    }),
  );
}

export type PlatformIncident = {
  id: string;
  label: string;
  status: "attention" | "panne";
  detail: string;
  startedAt: Date;
  endedAt: Date | null;
};
export const INCIDENTS_PER_PAGE = 10;

/** Historique : en cours d'abord, puis du plus récent au plus ancien, avec le bilan des 30 derniers jours. */
export async function listIncidents(
  adminUserId: string,
  page = 1,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ items: PlatformIncident[]; page: number; pages: number; total: number; last30: number; open: number }> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const [c] = await dbx
      .select({
        total: sql<number>`count(*)::int`,
        open: sql<number>`(count(*) FILTER (WHERE ${isNull(I.endedAt)}))::int`,
        last30: sql<number>`(count(*) FILTER (WHERE ${or(isNull(I.endedAt), gt(I.endedAt, since))}))::int`,
      })
      .from(I);
    const total = c?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / INCIDENTS_PER_PAGE));
    const p = Math.min(pages, Math.max(1, Math.trunc(page) || 1));
    const rows = await dbx
      .select()
      .from(I)
      .orderBy(sql`${I.endedAt} IS NOT NULL`, desc(I.startedAt), I.id)
      .limit(INCIDENTS_PER_PAGE)
      .offset((p - 1) * INCIDENTS_PER_PAGE);
    return {
      items: rows.map((r) => ({ ...r, status: r.status === "panne" ? "panne" : "attention" })),
      page: p,
      pages,
      total,
      last30: c?.last30 ?? 0,
      open: c?.open ?? 0,
    };
  });
}

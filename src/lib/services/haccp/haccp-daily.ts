/**
 * Suivi HACCP jour par jour (v0.159) : pour chaque jour, ce qui est fait sur ce qui est attendu, module par module,
 * calculé à partir des enregistrements et du paramétrage (équipements, plan de nettoyage, listes de contrôle). Rien à saisir.
 * Le jour est la journée de service (4 h à 4 h, C01-001) : un nettoyage de fermeture à 0 h 30 compte pour la veille.
 * Livraisons : le contrôle suit la même journée ; le bon de commande garde sa date prévue.
 * Un jour passé suit la règle du dossier (`registerCompleteness`) : un équipement ou un poste compte du lendemain de sa création
 * jusqu'à la veille de son retrait, et « après chaque service » attend aussi le passage du soir (C01-111, C01-112).
 * Un jour sans personne au planning (alors que l'établissement en a un) est marqué fermé.
 */
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { SERVICE_SPLIT } from "@/lib/haccp/rules";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";
import { requireEstablishment } from "@/lib/services/core/scope";
import { cleaningDueOn } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { attenduParJour } from "@/lib/services/haccp/haccp-daily-attendu";
import { lireSuivi } from "@/lib/services/haccp/haccp-daily-lectures";

/** Au-delà de la plus longue fermeture qu'on puisse noter (92 jours), un registre muet l'est vraiment. */
const CLOSED_LOOKBACK = 93;

/**
 * Jours fermés depuis un enregistrement (C01-356), le jour même et aujourd'hui exclus : après un dimanche et un lundi
 * fermés, le relevé du samedi soir n'est pas « en retard » le mardi matin.
 */
export async function closedDaysSince(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<(establishmentId: string, last: Date | null) => number> {
  assertPermission(ctx, "haccp.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const today = serviceDay(now);
  const days = Array.from({ length: CLOSED_LOOKBACK }, (_, i) => addDays(today, -i - 1));
  const open = await openDaysOf(dbx, establishmentIds, days);
  return (id, last) => (last ? days.filter((d) => d > serviceDay(last) && !open.has(`${id}|${d}`)).length : 0);
}

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type DailyModule = "temperatures" | "receptions" | "nettoyage" | "checklists" | "huiles" | "tracabilite";
/** expected null : pas d'objectif paramétré, seul le nombre fait est affiché. */
export type DailyCell = { done: number; expected: number | null };
export type DailyGrid = {
  days: { day: string; open: boolean; today: boolean }[];
  rows: { module: DailyModule; label: string; href: string; cells: DailyCell[] }[];
};

/** Statut d'une case : complet, partiel, rien fait, sans objectif, jour fermé ou à venir. */
export function dailyStatus(c: DailyCell, open: boolean): "complet" | "partiel" | "rien" | "info" | "ferme" {
  if (!open) return "ferme";
  if (c.expected === null || c.expected === 0) return "info";
  if (c.done >= c.expected) return "complet";
  return c.done > 0 ? "partiel" : "rien";
}

export async function haccpDailyGrid(
  ctx: AccessContext,
  establishmentId: string,
  opts: { days?: number; endDay?: string; now?: Date } = {},
  dbx: DB = defaultDb,
): Promise<DailyGrid> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const n = Math.min(Math.max(opts.days ?? 7, 1), 31);
  const now = opts.now ?? new Date();
  const today = serviceDay(now);
  const end = opts.endDay && opts.endDay <= today ? opts.endDay : today;
  const days = Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));
  const from = days[0]!,
    to = days[n - 1]!;
  const byDay = <K extends string>(rows: { day: string; k?: K; n: number }[]) =>
    rows.reduce((m, r) => m.set(r.day, (m.get(r.day) ?? 0) + Number(r.n)), new Map<string, number>());

  const lu = await lireSuivi(dbx, ctx.organizationId, establishmentId, from, to);
  const { readings, tasks, cleaned, evenings, runs, oils, labels, controls, deliveries } = lu;
  const { rythme, equipItems, taskItems, listItems, cell } = attenduParJour(lu, today);
  const readDone = new Map(readings.map((r) => [`${r.eq}|${r.day}`, Number(r.n)]));
  const nowHHMM = serviceHHMM(now);
  const services = new Set(
    tasks.flatMap((t) => days.filter((d) => rythme(t, d) === "service").map((d) => `${t.id}|${d}`)),
  );
  /** Le midi est fait, le service du soir ne l'est pas encore (aujourd'hui : demandé à partir de 17 h). */
  const eveningMissing = (task: string, d: string, evening: boolean) =>
    services.has(`${task}|${d}`) && !evening && evenings.has(d) && (d !== today || nowHHMM >= SERVICE_SPLIT);
  const halfDone = new Set(
    cleaned.filter((c) => eveningMissing(c.task, c.day, c.evening)).map((c) => `${c.task}|${c.day}`),
  );
  const cleanDone = new Map(
    cleaned.filter((c) => !halfDone.has(`${c.task}|${c.day}`)).map((c) => [`${c.task}|${c.day}`, 1]),
  );
  const runDone = new Map(runs.map((r) => [`${r.t}|${r.day}`, 1]));
  let cleanToday: DailyCell | null = null;
  const oilDone = byDay(oils),
    labelDone = byDay(labels),
    controlDone = byDay(controls),
    expectedDeliveries = byDay(deliveries);
  const [open, dueToday] = await Promise.all([
    openDaysOf(dbx, [establishmentId], days),
    // Aujourd'hui (H-07, audit v0.429) : le nettoyage compte les mêmes postes que la page Nettoyage et « Maintenant »,
    // y compris les postes de la semaine ou du mois qui tombent aujourd'hui. Les jours passés restent sur les postes quotidiens (K-145).
    days.includes(today) ? cleaningDueOn(ctx, establishmentId, today, dbx) : Promise.resolve(null),
  ]);
  if (dueToday) {
    const due = dueToday.filter((t) => t.due || t.doneOn > 0);
    cleanToday = {
      done: due.filter((t) => t.doneOn > 0 && !halfDone.has(`${t.task.id}|${today}`)).length,
      expected: due.length,
    };
  }
  const q = `?e=${establishmentId}`;
  return {
    days: days.map((d) => ({ day: d, open: open.has(`${establishmentId}|${d}`), today: d === today })),
    rows: [
      {
        module: "temperatures",
        label: "Relevés de température",
        href: `/haccp/releves${q}`,
        cells: days.map((d) => cell(equipItems, readDone, d)),
      },
      // Sans livraison attendue d'après les commandes, pas d'objectif : seul le nombre de contrôles faits est affiché.
      {
        module: "receptions",
        label: "Contrôles à réception",
        href: `/haccp/receptions/nouvelle${q}`,
        cells: days.map((d) => ({ done: controlDone.get(d) ?? 0, expected: expectedDeliveries.get(d) || null })),
      },
      {
        module: "nettoyage",
        label: "Nettoyage quotidien",
        href: `/haccp/nettoyage${q}`,
        cells: days.map((d) => (d === today && cleanToday ? cleanToday : cell(taskItems, cleanDone, d))),
      },
      {
        module: "checklists",
        label: "Listes de contrôle",
        href: `/haccp/checklists${q}`,
        cells: days.map((d) => cell(listItems, runDone, d)),
      },
      {
        module: "huiles",
        label: "Contrôles d'huile",
        href: `/haccp/huiles${q}`,
        cells: days.map((d) => ({ done: oilDone.get(d) ?? 0, expected: null })),
      },
      {
        module: "tracabilite",
        label: "Étiquettes (traçabilité)",
        href: `/haccp/tracabilite${q}`,
        cells: days.map((d) => ({ done: labelDone.get(d) ?? 0, expected: null })),
      },
    ],
  };
}

/** RH › À faire : alertes du planning, heures et pointages à confirmer. */
import { type DB } from "@/lib/db/pool";
import { canReadPayroll, type AccessContext } from "@/lib/auth/permissions";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { monthAlreadySent } from "@/lib/services/finance/month-close";
import { payrollToConfirm } from "@/lib/services/team/payroll";
import { mondaysOfMonth } from "@/lib/team/payroll";
import { allFor } from "@/lib/db/concurrency";
import { addDays, mondayOf } from "@/lib/team/planning";
import { frShort, type WatchItem } from "@/lib/team/rh";

/**
 * Heures à confirmer du mois en cours, et du mois d'avant tant que sa paie se prépare : du 1er au 10 s'il n'est pas parti
 * chez la comptable, et tant que sa dernière semaine n'est pas finie. Le 1er, les journées oubliées du mois à payer
 * disparaissaient de « À faire » (C02-120).
 */
async function hoursToConfirm(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const month = today.slice(0, 7),
    before = addDays(`${month}-01`, -1).slice(0, 7);
  const withBefore =
    today < mondaysOfMonth(month)[0]! ||
    (Number(today.slice(8, 10)) <= 10 && !(await monthAlreadySent(ctx, establishmentId, before, dbx)));
  const now = await payrollToConfirm(ctx, establishmentId, month, dbx);
  return withBefore ? [...(await payrollToConfirm(ctx, establishmentId, before, dbx)), ...now] : now;
}

export async function planningAndHoursItems(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<WatchItem[]> {
  const out: WatchItem[] = [];
  const e = `?e=${establishmentId}`;
  // Semaine et mois lus ensemble (les heures du mois ne sont lues que si l'on peut voir la paie, comme avant).
  const [week, p] = await allFor(dbx, [
    () => getWeek(ctx, establishmentId, today, dbx),
    () => (canReadPayroll(ctx) ? hoursToConfirm(ctx, establishmentId, today, dbx) : Promise.resolve(null)),
  ] as const);
  const danger = week.alerts.filter((a) => a.level === "danger").length;
  if (week.alerts.length)
    out.push({
      key: "planning-alertes",
      n: week.alerts.length,
      severity: danger ? "rouge" : "orange",
      title: "Planning de la semaine",
      detail: `${week.alerts.length} alerte${week.alerts.length > 1 ? "s" : ""} (repos, amplitude, durées…) : à regarder, rien n'est bloqué`,
      href: `/planning${e}&semaine=${mondayOf(today)}`,
      action: "Planning",
    });
  if (!p) return out;
  const unconfirmed = p.filter((r) => r.plannedPast > 0);
  const days = unconfirmed.reduce((t, r) => t + r.plannedPast, 0),
    names = [...new Set(unconfirmed.map((r) => r.name))];
  // Le bouton ouvre la première journée à confirmer : il ouvrait celle du jour, où il n'y a rien à faire.
  const firstDay = unconfirmed.flatMap((r) => r.firstPlannedPast ?? []).sort()[0];
  if (days)
    out.push({
      key: "heures-a-confirmer",
      n: days,
      severity: "orange",
      title: "Heures à confirmer",
      detail: `${days} journée${days > 1 ? "s" : ""} passée${days > 1 ? "s" : ""} sans shift validé ni pointage (${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""})`,
      href: `/pointeuse/emargement${e}${firstDay ? `&d=${firstDay}` : ""}`,
      action: "Émargement",
    });
  const came = p.filter((r) => r.absentClocked?.length);
  if (came.length)
    out.push({
      key: "absent-pointe",
      n: came.length,
      severity: "orange",
      title: "Marqué absent, mais pointé",
      detail: `${came
        .slice(0, 4)
        .map((r) => `${r.name} (${r.absentClocked!.map((d) => frShort(d)).join(", ")})`)
        .join(", ")}${came.length > 4 ? "…" : ""} : aucune heure comptée pour la paie`,
      href: `/pointeuse/emargement${e}&d=${came.flatMap((r) => r.absentClocked!).sort()[0]}`,
      action: "Émargement",
    });
  const pending = p.reduce((t, r) => t + r.pendingClock, 0);
  if (pending)
    out.push({
      key: "pointages-a-valider",
      n: pending,
      severity: "orange",
      title: "Pointages à valider",
      detail: `${pending} pointage${pending > 1 ? "s" : ""} en attente de validation`,
      href: `/pointeuse${e}`,
      action: "Pointeuse",
    });
  return out;
}

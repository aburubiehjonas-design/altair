import Link from "next/link";
import { addDays, fmtHours, shiftColor, shortDate } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import { TeamPublishButton } from "./editors";
import { GridCell } from "./grille/case";
import { ailleursTexte } from "./format";
import type { PlanningView } from "./view-data";
import { EmployeeRow, WeekShift, type WeekRowData } from "./week-row";

/**
 * Ligne d'un salarié réduite à ses données : les cases sont dessinées par `EmployeeRow`. Envoyées déjà dessinées,
 * elles partaient deux fois (page et copie pour React), soit la moitié du poids du planning.
 */
function rowData(v: PlanningView, r: PlanningView["w"]["rows"][number]): WeekRowData {
  const { w, awayOf, alertsBy, workedWeek, card, balances, hourBank, sigs, leave } = v;
  const { id, firstName, lastName } = r.employee;
  const alerts = alertsBy(id).map((a) => a.message);
  const balance = balances.get(id);
  const rc = leave.get(id)?.rc;
  const signature = sigs.get(id);
  const away = awayOf(id).map((x) => ({ date: x.date, label: ailleursTexte(x) }));
  const noContract = w.days.filter((d) => !r.contractByDay[d]);
  // v0.283 : jours de fin de contrat (hors avenant).
  const contractEnds = w.days.filter((d) => {
    const contract = r.contractByDay[d];
    return contract?.endDate === d && contract.endReason !== "avenant" && !r.contractByDay[addDays(d, 1)];
  });
  return {
    id,
    firstName,
    lastName,
    minutes: r.minutes,
    ...(r.elsewhereMinutes !== 0 && { elsewhere: r.elsewhereMinutes }),
    ...(away.length && { away }),
    worked: workedWeek(id),
    diffMinutes: r.diffMinutes,
    contractMinutes: r.contractMinutes,
    dueMinutes: r.dueMinutes,
    ...(r.contract?.timeMeasure === "jours" && { inDays: true }),
    absences: r.absences.map((a) => ({ id: a.id, date: a.date, kind: a.kind, part: a.part })),
    shifts: r.shifts.map(card),
    ...(balance && { balance: { minutes: balance.minutes, since: balance.since, bank: !!hourBank } }),
    ...(rc?.shown && { rc: rc.balanceMin }),
    ...(alerts.length && { alerts }),
    ...(signature && {
      signature: {
        status: signature.status,
        ...(signature.via && { via: signature.via }),
        ...(signature.signedAt && {
          when: signature.signedAt.toLocaleString("fr-FR", {
            timeZone: "Europe/Paris",
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
          }),
        }),
      },
    }),
    ...(noContract.length && { noContract }),
    ...(contractEnds.length && { contractEnds }),
  };
}

export function TeamRows({ v, team }: { v: PlanningView; team: string }) {
  const { est, monday, w, canManage, c, teamPublished, card } = v;
  const rows = w.rows.filter((r) => r.employee.team === team);
  const open = w.unassigned.filter((x) => x.team === team);
  return (
    <>
      <tr className="border-y border-border bg-surface-2/50" data-team-row={team}>
        <td colSpan={8} className="px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-3 text-meta">
            <span className={cn("h-2.5 w-2.5 rounded-full border", shiftColor({ team }).cls)} aria-hidden />
            <span className="font-semibold">{team}</span>
            <span className="num text-xs text-muted">
              {rows.length} pers. · {fmtHours(rows.reduce((n, r) => n + r.minutes, 0))}
            </span>
            <span
              className={cn("text-xs", teamPublished(team) ? "text-success" : "text-muted")}
              data-team-status={team}
            >
              {teamPublished(team) ? "Publié" : "Non publié"}
            </span>
            {canManage && (
              <span className="ml-auto">
                <TeamPublishButton c={c} week={monday} team={team} published={teamPublished(team)} />
              </span>
            )}
          </div>
        </td>
      </tr>
      {(open.length > 0 || canManage) && (
        <tr className="border-b border-border/60 align-top" data-unassigned-row={team}>
          {/* v0.431 (audit R-06) : vide, la ligne reste une fine zone de dépôt au lieu de 64 px. */}
          <td
            className={cn(
              "sticky left-0 z-10 bg-surface px-3 text-muted",
              open.length ? "py-2 text-xs" : "py-0.5 text-xs",
            )}
          >
            Non assignés
          </td>
          {w.days.map((d) => (
            <GridCell
              key={d}
              compact={!open.length}
              cell={{
                employeeId: null,
                employeeName: null,
                team,
                date: d,
                dateLabel: shortDate(d),
                hasAbsence: false,
              }}
              disabled={!canManage}
              className={cn("pl-cell", open.length ? "py-1" : "py-0")}
            >
              {open
                .filter((x) => x.date === d)
                .map((x) => (
                  <WeekShift key={x.id} x={card(x)} employeeId={null} />
                ))}
            </GridCell>
          ))}
        </tr>
      )}
      {rows.map((r) => (
        <EmployeeRow
          key={r.employee.id}
          r={rowData(v, r)}
          days={w.days}
          team={team}
          canManage={canManage}
          establishmentId={est!.id}
        />
      ))}
      {w.hidden.some((h) => h.team === team) && (
        <tr className="border-b border-border/60" data-hidden-employees>
          <td colSpan={w.days.length + 1} className="px-3 py-1.5 text-xs text-muted">
            Masqués du planning :{" "}
            {w.hidden
              .filter((h) => h.team === team)
              .map((h, i) => (
                <span key={h.id}>
                  {i > 0 && ", "}
                  <Link href={`/equipe/${h.id}`} className="hover:text-fg">
                    {h.name}
                  </Link>
                </span>
              ))}
          </td>
        </tr>
      )}
    </>
  );
}

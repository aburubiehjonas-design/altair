import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { absenceLabel, absenceShort, addDays, fmtHours, shiftColor, shortDate } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import { TeamPublishButton } from "./editors";
import { AbsenceBar, GridCell } from "./grid";
import { signed, PART, norm } from "./format";
import type { PlanningView } from "./view-data";

export function TeamRows({ v, team }: { v: PlanningView; team: string }) {
  const { est, monday, w, canManage, c, teamPublished, alertsBy, workedWeek, card, balances, hourBank, sigs, leave } =
    v;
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
              {open.filter((x) => x.date === d).map(card)}
            </GridCell>
          ))}
        </tr>
      )}
      {rows.map((r) => {
        const al = alertsBy(r.employee.id);
        const name = `${r.employee.firstName} ${r.employee.lastName}`;
        const b = balances.get(r.employee.id);
        const rc = leave.get(r.employee.id)?.rc;
        const worked = workedWeek(r.employee.id);
        const initials = `${r.employee.firstName[0] ?? ""}${r.employee.lastName[0] ?? ""}`.toUpperCase();
        return (
          <tr key={r.employee.id} className="border-b border-border/60 align-top" data-employee-name={norm(name)}>
            <td className="sticky left-0 z-10 bg-surface px-3 py-1.5">
              <div className="flex items-start gap-2">
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 hidden h-6 w-6 xl:grid shrink-0 place-items-center rounded-full border text-xs font-semibold",
                    shiftColor({ team }).cls,
                  )}
                >
                  {initials}
                </span>
                <div className="min-w-0">
                  <Link
                    href={`/equipe/${r.employee.id}`}
                    className="block truncate py-0.5 font-medium text-accent hover:underline"
                  >
                    {r.employee.firstName} {r.employee.lastName.toUpperCase()}
                  </Link>
                  {/* v0.431 (audit R-06) : compteurs, alertes et signature sur une seule ligne (2 lignes par salarié au lieu de 4). */}
                  <p className="num mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted" data-employee-counters>
                    <span title="Heures planifiées cette semaine">
                      {/* RHP-14 (v0.596) : un mot court plutôt que des barres à deviner. */}
                      Prévu {fmtHours(r.minutes)}
                    </span>
                    <span aria-hidden>·</span>
                    <span title="Heures réalisées (validées, sinon pointées)">Fait {fmtHours(worked)}</span>
                    {r.diffMinutes !== null ? (
                      <span
                        title={
                          r.dueMinutes === r.contractMinutes
                            ? `Écart avec le contrat (${fmtHours(r.contractMinutes!)} par semaine)`
                            : `Écart avec les ${fmtHours(r.dueMinutes!)} attendues cette semaine (contrat ${fmtHours(r.contractMinutes!)}, absences et jours hors contrat déduits)`
                        }
                        className={cn(
                          "rounded-full px-1.5 font-semibold",
                          r.diffMinutes > 0
                            ? "bg-warning/12 text-warning"
                            : r.diffMinutes < 0
                              ? "bg-danger/12 text-danger"
                              : "bg-success/12 text-success",
                        )}
                      >
                        {signed(r.diffMinutes)}
                      </span>
                    ) : (
                      <span title="Durée du contrat inconnue">contrat ?</span>
                    )}
                    {b && hourBank ? (
                      <Link
                        href={`/planning/bande-heures?e=${est!.id}&salarie=${r.employee.id}`}
                        title="Bande d'heures : solde cumulé depuis le 1er janvier"
                        className="hover:text-fg hover:underline"
                        data-cumul
                      >
                        Bande {signed(b.minutes)}
                      </Link>
                    ) : b ? (
                      <span
                        title={`Compteur : écart cumulé avec le contrat depuis le ${b.since.split("-").reverse().join("/")} (heures validées, sinon pointées, sinon planifiées). Indicateur de gestion, pas la paie.`}
                        data-cumul
                      >
                        Cumul {signed(b.minutes)}
                      </span>
                    ) : null}
                    {rc?.enabled && (
                      <span title="Solde de repos compensateur" data-rc>
                        RC {signed(rc.balanceMin)}
                      </span>
                    )}
                    {al.length > 0 && (
                      <span className="font-semibold text-danger" title={al.map((a) => a.message).join("\n")}>
                        <TriangleAlert aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> {al.length}
                      </span>
                    )}
                    {(() => {
                      const sg = sigs.get(r.employee.id);
                      if (!sg) return null;
                      const when = sg.signedAt?.toLocaleString("fr-FR", {
                        timeZone: "Europe/Paris",
                        weekday: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      });
                      const badge = "rounded-full px-1.5 text-xs font-semibold";
                      if (sg.status === "signe")
                        return (
                          <span
                            className={cn(badge, "bg-ok-soft text-ok")}
                            data-signature="signe"
                            title={sg.via === "mois" ? "Horaires signés (mois)" : `Horaires signés ${when}`}
                          >
                            ✓ Signé
                          </span>
                        );
                      if (sg.status === "a_resigner")
                        return (
                          <span
                            className={cn(badge, "bg-ko-soft text-ko")}
                            data-signature="a_resigner"
                            title="Planning modifié après la signature"
                          >
                            À re-signer
                          </span>
                        );
                      if (sg.status === "envoye")
                        return (
                          <span
                            className={cn(badge, "bg-wait-tint text-wait-ink")}
                            data-signature="envoye"
                            title="Envoyé à signer, pas encore signé"
                          >
                            À signer
                          </span>
                        );
                      return (
                        <span className="sr-only" data-signature="non_envoye">
                          Pas encore envoyé à signer
                        </span>
                      );
                    })()}
                  </p>
                </div>
              </div>
            </td>
            {w.days.map((d) => {
              const abs = r.absences.filter((a) => a.date === d);
              const sh = r.shifts.filter((x) => x.date === d);
              const noContract = !r.contractByDay[d];
              return (
                <GridCell
                  key={d}
                  cell={{
                    employeeId: r.employee.id,
                    employeeName: name,
                    team,
                    date: d,
                    dateLabel: shortDate(d),
                    hasAbsence: abs.length > 0,
                  }}
                  disabled={!canManage || noContract}
                  className={cn("pl-cell py-1", noContract && "bg-surface-2/40")}
                >
                  {abs.map((a) => {
                    // Bande d'absence : les jours consécutifs du même type se lisent comme une seule bande (« Congé payé (5 jours) ») et se déplacent ensemble.
                    const same = (dd: string) =>
                      r.absences.find((x) => x.date === dd && x.kind === a.kind && x.part === a.part);
                    const first = !same(addDays(d, -1)),
                      last = !same(addDays(d, 1));
                    let start = d;
                    while (same(addDays(start, -1))) start = addDays(start, -1);
                    const ids: string[] = [];
                    for (let dd = start; same(dd); dd = addDays(dd, 1)) ids.push(same(dd)!.id);
                    const label = `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`;
                    // Audit RH du 21/12 (RH-12) : sur tablette, « Repos he… » était coupé ; le nom court tient dans la
                    // case, le nom complet reste au survol, à la lecture d'écran et sur les grands écrans.
                    const short = `${absenceShort(a.kind)}${PART[a.part] ?? ""}`;
                    const days = ids.length > 1 ? ` (${ids.length} jours)` : "";
                    return (
                      <AbsenceBar
                        key={a.id}
                        a={{
                          ids,
                          date: d,
                          label,
                          first,
                          last,
                          employeeId: r.employee.id,
                          employeeName: name,
                          kind: a.kind,
                        }}
                        className={cn(
                          "-mx-1 truncate px-1.5 py-0.5 text-xs font-semibold [@media(pointer:coarse)]:py-1",
                          a.kind === "repos_hebdo"
                            ? "bg-fg/70 text-bg"
                            : /conge|cp/i.test(a.kind)
                              ? "bg-success text-white"
                              : "bg-warning text-white",
                          first && "ml-0 rounded-l-md",
                          last && "mr-0 rounded-r-md",
                        )}
                      >
                        {first ? (
                          <>
                            <span className="2xl:hidden">{`${short}${days}`}</span>
                            <span className="hidden 2xl:inline">{`${label}${days}`}</span>
                          </>
                        ) : (
                          <span className="opacity-0">.</span>
                        )}
                      </AbsenceBar>
                    );
                  })}
                  {sh.map(card)}
                  {/* v0.283 : jour de fin du contrat (hors avenant) affiché sur la ligne du salarié. */}
                  {r.contractByDay[d]?.endDate === d &&
                    r.contractByDay[d]?.endReason !== "avenant" &&
                    !r.contractByDay[addDays(d, 1)] && (
                      <p
                        className="mt-0.5 rounded bg-danger/10 px-1 text-xs font-semibold text-danger"
                        data-contract-end
                        title="Dernier jour du contrat : plus de shift après cette date"
                      >
                        Fin de contrat
                      </p>
                    )}
                </GridCell>
              );
            })}
          </tr>
        );
      })}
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

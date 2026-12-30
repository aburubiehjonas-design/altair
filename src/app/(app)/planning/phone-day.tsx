import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { DAY_LABELS, absenceLabel, fmtHours, mondayOf, replacementCandidates, shiftColor } from "@/lib/team/planning";
import { nomsCourts } from "@/lib/team/noms-courts";
import { hasPermission } from "@/lib/auth/permissions";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import { ailleursTexte, hm } from "./format";
import type { PlanningView } from "./view-data";
import { StaffStrip } from "./staff-strip";
import { LISTE_LONGUE } from "@/lib/team/emargement-liste";
import { DayMarks } from "./day-marks";
import { DayNoteForm } from "./editors";
import { ChercheEquipe } from "./cherche-equipe";
import { sansAccent } from "@/lib/format/sans-accent";

export function PhoneDay({ v }: { v: PlanningView }) {
  const {
    monday,
    jour,
    today,
    zone,
    department,
    c,
    Groups,
    Weather,
    Events,
    w,
    canManage,
    shownTeams,
    base,
    allShifts,
    dayMinutes,
  } = v;
  const dayShifts = allShifts.filter((x) => x.date === jour);
  const aValider = jour <= today ? dayShifts.filter((x) => x.employeeId && !x.validatedAt).length : 0;
  const emargement =
    canManage && hasPermission(v.s.ctx, "clock.manage") ? `/pointeuse/emargement?e=${v.est.id}&d=${jour}` : null;
  const here = `${base}&semaine=${monday}&vue=jour&jour=${jour}`;
  const noms = nomsCourts(w.rows.map((r) => r.employee));
  const tap = "flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold";
  return (
    <div data-phone-day>
      <nav className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1" aria-label="Jours de la semaine">
        {w.days.map((d, i) => (
          <Link
            prefetch={false}
            key={d}
            href={`${base}&semaine=${monday}&vue=jour&jour=${d}`}
            aria-current={d === jour ? "page" : undefined}
            className={cn(
              "flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-xl px-2 text-xs font-medium",
              d === jour ? "bg-accent text-white" : "bg-surface text-muted",
            )}
          >
            <span>{DAY_LABELS[i]!.slice(0, 3)}</span>
            <span className="num font-semibold">{Number(d.slice(8, 10))}</span>
          </Link>
        ))}
      </nav>
      <p className="mb-3 flex items-center justify-between gap-2 text-meta text-muted">
        <span>
          {pluriel(dayShifts.length, "shift")} · {fmtHours(dayMinutes(jour))}
        </span>
        <span className="flex items-center gap-2">
          <Groups date={jour} />
          <Events date={jour} />
          <Weather date={jour} className="text-meta" />
        </span>
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
        {jour !== today && (
          <Link
            prefetch={false}
            href={`${base}&semaine=${mondayOf(today)}&vue=jour&jour=${today}`}
            className="inline-flex min-h-11 items-center rounded-xl border border-border bg-surface px-3 text-meta font-semibold text-accent"
            data-phone-today
          >
            Revenir à aujourd&apos;hui
          </Link>
        )}
        <DayMarks date={jour} first zone={zone} department={department} />
      </div>
      {(canManage || w.notes[jour]) && (
        <div className="mb-3" data-phone-note>
          {canManage ? (
            <DayNoteForm key={jour} c={c} date={jour} text={w.notes[jour] ?? ""} phone />
          ) : (
            <p className="rounded-xl bg-wait-soft px-3 py-2 text-sm">{w.notes[jour]}</p>
          )}
        </div>
      )}
      {aValider > 0 && emargement && (
        <Link
          href={emargement}
          className="mb-3 flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3 text-sm font-semibold text-accent"
          data-phone-validate
        >
          <span>Valider les heures de ce jour</span>
          <span className="shrink-0 font-normal text-muted">{pluriel(aValider, "shift")}</span>
        </Link>
      )}
      <StaffStrip v={v} compact />
      {w.rows.length > LISTE_LONGUE && <ChercheEquipe />}
      <div className="space-y-4">
        {shownTeams.map((team) => {
          const people = w.rows.filter((r) => r.employee.team === team && !r.employee.archivedAt);
          const open = dayShifts.filter((x) => x.team === team && !x.employeeId);
          if (!people.length && !open.length) return null;
          return (
            <section key={team}>
              <h2 className="mb-1.5 text-meta font-semibold text-muted">{team}</h2>
              <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
                {people.map((r) => {
                  const mine = dayShifts
                    .filter((x) => x.employeeId === r.employee.id)
                    .sort((a, b) => a.startTime.localeCompare(b.startTime));
                  const abs = r.absences
                    .filter((a) => a.date === jour)
                    .map((a) => absenceLabel(a.kind))
                    .join(", ");
                  const alert = w.alerts.some(
                    (a) => a.employeeId === r.employee.id && (a.date === jour || a.date === null),
                  );
                  return (
                    <li
                      key={r.employee.id}
                      className="flex flex-wrap items-center gap-2 px-3 py-2"
                      data-phone-row={r.employee.id}
                      data-nom={
                        w.rows.length > LISTE_LONGUE
                          ? sansAccent(`${r.employee.firstName} ${r.employee.lastName}`)
                          : undefined
                      }
                    >
                      {/* RHP-13 (v0.596) : le prénom reste lisible ; les shifts passent à la ligne s'il le faut. */}
                      <span className="min-w-16 flex-1 text-sm [overflow-wrap:anywhere]">
                        {noms.get(r.employee.id)}
                        {alert && (
                          <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-warning" aria-label="Alerte" />
                        )}
                        {v
                          .awayOf(r.employee.id)
                          .filter((x) => x.date === jour)
                          .map((x) => (
                            <span key={x.id} className="block text-meta text-muted" data-ailleurs>
                              {ailleursTexte(x)}
                            </span>
                          ))}
                      </span>
                      {/* Coupure : les deux services l'un sous l'autre, alignés à droite (audit 360°, C02-003). */}
                      {mine.length > 0 && (
                        <span className="flex shrink-0 flex-col gap-1.5" data-phone-shifts>
                          {mine.map((x) =>
                            canManage ? (
                              <Link
                                prefetch={false}
                                key={x.id}
                                href={`${here}&shift=${x.id}`}
                                scroll={false}
                                aria-label={`${noms.get(r.employee.id)}, ${hm(x.startTime)}-${hm(x.endTime)}`}
                                className={cn(tap, shiftColor(x).cls)}
                              >
                                {hm(x.startTime)}-{hm(x.endTime)}
                              </Link>
                            ) : (
                              <span key={x.id} className={cn(tap, shiftColor(x).cls)}>
                                {hm(x.startTime)}-{hm(x.endTime)}
                              </span>
                            ),
                          )}
                        </span>
                      )}
                      {!mine.length && abs && <span className="text-meta text-muted">{abs}</span>}
                      {canManage && !mine.length && abs && <Replacements v={v} team={team} noms={noms} />}
                      {!mine.length && !abs && !canManage && !v.awayOf(r.employee.id).some((x) => x.date === jour) && (
                        <span className="text-meta text-muted">Repos</span>
                      )}
                      {canManage && (
                        <Link
                          prefetch={false}
                          href={`${here}&ajout=${r.employee.id}&date=${jour}`}
                          scroll={false}
                          aria-label={`Ajouter un shift à ${noms.get(r.employee.id)}`}
                          className={cn(tap, "w-11 justify-center border-border text-lg text-accent")}
                        >
                          +
                        </Link>
                      )}
                    </li>
                  );
                })}
                {open.map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="flex-1 text-sm text-warning">À pourvoir</span>
                    {canManage && <Replacements v={v} team={team} noms={noms} />}
                    {canManage ? (
                      <Link
                        prefetch={false}
                        href={`${here}&shift=${x.id}`}
                        scroll={false}
                        aria-label={`À pourvoir, ${hm(x.startTime)}-${hm(x.endTime)}`}
                        className={cn(tap, shiftColor(x).cls)}
                      >
                        {hm(x.startTime)}-{hm(x.endTime)}
                      </Link>
                    ) : (
                      <span className={cn(tap, shiftColor(x).cls)}>
                        {hm(x.startTime)}-{hm(x.endTime)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** B2 (audit UX 19/12) : qui peut remplacer ce jour-là, d'un geste vers l'ajout de son shift. */
function Replacements({ v, team, noms }: { v: PlanningView; team: string; noms: Map<string, string> }) {
  const { w, allShifts, ailleurs, jour, base, monday } = v;
  const free = replacementCandidates(w.rows, [...allShifts, ...ailleurs.shifts], jour, team);
  if (!free.length) return null;
  return (
    <span className="flex w-full flex-wrap items-center gap-1.5 text-meta text-muted" data-replacements>
      Libres :
      {free.map((f) => (
        <Link
          prefetch={false}
          key={f.id}
          href={`${base}&semaine=${monday}&vue=jour&jour=${jour}&ajout=${f.id}&date=${jour}`}
          scroll={false}
          className="inline-flex min-h-11 items-center rounded-full border border-border bg-surface px-3 font-semibold text-accent"
        >
          {noms.get(f.id) ?? f.name}
        </Link>
      ))}
    </span>
  );
}

import Link from "next/link";
import { DAY_LABELS, absenceLabel, fmtHours, shiftColor, shiftVu, shortDate, span } from "@/lib/team/planning";
import { Card, CardTitle } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { TimelineBar } from "./dnd";
import { DayTrack } from "./grille/frise-jour";
import { pluriel } from "@/lib/format/pluriel";
import { bornesFrise } from "@/lib/team/frise";
import { ailleursTexte, hm, PART } from "./format";
import type { PlanningView, Shift } from "./view-data";
import { StaffStrip } from "./staff-strip";
import { PhoneDay } from "./phone-day";

export function DayView({ v }: { v: PlanningView }) {
  const {
    monday,
    phone,
    jour,
    Groups,
    Weather,
    Events,
    w,
    canManage,
    shownTeams,
    base,
    allShifts,
    dayMinutes,
    clockedLine,
    clocked,
  } = v;
  if (phone) return <PhoneDay v={v} />;
  // Frise de 6 h à 2 h du matin, une ligne par salarié (v0.285) : glisser sur une zone vide dessine un shift,
  // glisser une barre la décale, ses bords changent le début ou la fin. Enregistré au lâcher.
  const dayShifts = allShifts.filter((x) => x.date === jour);
  const { from, to } = bornesFrise(dayShifts.map(span));
  const heures = Array.from({ length: (to - from) / 120 + 1 }, (_, i) => from / 60 + i * 2);
  const dayLabel = `${DAY_LABELS[w.days.indexOf(jour)]?.toLowerCase()} ${shortDate(jour)}`;
  const bar = (x: Shift) => {
    const sp2 = span(x);
    return (
      <TimelineBar
        key={x.id}
        id={x.id}
        href={`${base}&semaine=${monday}&vue=jour&jour=${jour}&shift=${x.id}`}
        start={sp2.start}
        end={sp2.end}
        from={from}
        to={to}
        label={`${hm(x.startTime)} - ${hm(x.endTime)}${x.tag ? ` · ${x.tag}` : ""}`}
        className={shiftColor(x).cls}
        canEdit={canManage}
        validated={!!x.validatedAt && !x.noShow}
        vu={shiftVu({ ...x, validated: !!x.validatedAt })}
      />
    );
  };
  const axis = (
    <div className="grid grid-cols-[9rem_1fr] max-sm:grid-cols-[5.5rem_1fr] gap-2 text-xs text-muted" aria-hidden>
      <span />
      <div className="num relative h-4">
        {heures.map((h) => (
          <span
            key={h}
            // Fenêtre étroite (iPad partagé en deux) : une heure sur deux, sinon les chiffres se chevauchent.
            className={cn("absolute -translate-x-1/2", h % 4 === 0 && "max-sm:hidden")}
            style={{ left: `${((h * 60 - from) / (to - from)) * 100}%` }}
          >
            {h % 24}h
          </span>
        ))}
      </div>
    </div>
  );
  return (
    <Card>
      <div className="mb-4 flex flex-wrap gap-1">
        {w.days.map((d, i) => (
          <Link
            key={d}
            href={`${base}&semaine=${monday}&vue=jour&jour=${d}`}
            aria-current={d === jour ? "page" : undefined}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-medium",
              d === jour ? "bg-accent text-white shadow-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}
          </Link>
        ))}
      </div>
      <CardTitle
        hint={`${pluriel(dayShifts.length, "shift")} · ${fmtHours(dayMinutes(jour))}`}
        action={
          <span className="flex items-center gap-2">
            <Groups date={jour} />
            <Events date={jour} />
            <Weather date={jour} className="text-meta" />
          </span>
        }
      >
        Qui travaille le {dayLabel}
      </CardTitle>
      <StaffStrip v={v} />
      {canManage && (
        <p className="mb-3 text-xs text-muted" data-day-help>
          Glissez sur une ligne vide pour dessiner un shift, glissez une barre pour la décaler, tirez ses bords pour
          changer le début ou la fin. Tout s&apos;enregistre au lâcher.
        </p>
      )}
      <div className="space-y-5" data-day-view>
        {shownTeams.map((team) => {
          const people = w.rows.filter((r) => r.employee.team === team && !r.employee.archivedAt);
          const open = dayShifts
            .filter((x) => x.team === team && !x.employeeId)
            .sort((a, b) => a.startTime.localeCompare(b.startTime));
          if (!people.length && !open.length && !canManage) return null;
          return (
            <div key={team}>
              <h3 className="mb-1 text-meta font-semibold text-fg">{team}</h3>
              {axis}
              <div className="mt-1 space-y-1.5">
                {people.map((r) => {
                  const name = `${r.employee.firstName} ${r.employee.lastName}`;
                  const mine = dayShifts.filter((x) => x.employeeId === r.employee.id);
                  const abs = r.absences
                    .filter((a) => a.date === jour)
                    .map((a) => `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`)
                    .join(", ");
                  const away = v
                    .awayOf(r.employee.id)
                    .filter((x) => x.date === jour)
                    .map(ailleursTexte)
                    .join(", ");
                  return (
                    <div
                      key={r.employee.id}
                      className="grid grid-cols-[9rem_1fr] max-sm:grid-cols-[5.5rem_1fr] items-center gap-2 text-xs"
                      data-day-row={r.employee.id}
                    >
                      <span className="truncate" title={name}>
                        {name}
                      </span>
                      <DayTrack
                        cell={{
                          employeeId: r.employee.id,
                          employeeName: name,
                          team,
                          date: jour,
                          dateLabel: shortDate(jour),
                          hasAbsence: !!abs,
                        }}
                        from={from}
                        to={to}
                        note={abs && !mine.length ? abs : null}
                      >
                        {mine.map(bar)}
                      </DayTrack>
                      {away && (
                        <>
                          <span />
                          <p className="-mt-1 text-muted" data-ailleurs>
                            {away}
                          </p>
                        </>
                      )}
                      {clocked?.get(`${r.employee.id}|${jour}`) && (
                        <>
                          <span />
                          <div className="-mt-1">{clockedLine(r.employee.id, jour)}</div>
                        </>
                      )}
                    </div>
                  );
                })}
                {open.map((x) => (
                  <div
                    key={x.id}
                    className="grid grid-cols-[9rem_1fr] max-sm:grid-cols-[5.5rem_1fr] items-center gap-2 text-xs"
                  >
                    <span className="truncate text-warning">À pourvoir</span>
                    <DayTrack
                      cell={{
                        employeeId: null,
                        employeeName: null,
                        team,
                        date: jour,
                        dateLabel: shortDate(jour),
                        hasAbsence: false,
                      }}
                      from={from}
                      to={to}
                    >
                      {bar(x)}
                    </DayTrack>
                  </div>
                ))}
                {canManage && (
                  <div
                    className="grid grid-cols-[9rem_1fr] max-sm:grid-cols-[5.5rem_1fr] items-center gap-2 text-xs"
                    data-day-row={`equipe:${team}`}
                  >
                    <span className="truncate text-muted">+ Shift à pourvoir</span>
                    <DayTrack
                      cell={{
                        employeeId: null,
                        employeeName: null,
                        team,
                        date: jour,
                        dateLabel: shortDate(jour),
                        hasAbsence: false,
                      }}
                      from={from}
                      to={to}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

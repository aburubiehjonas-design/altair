/** Morceaux du planning de l'équipe (`team-planning-screen.tsx`) : choix de la vue, période, jour et semaine. */
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import type { publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { DAY_LABELS, absenceShort, addDays, shortDate } from "@/lib/team/planning";
import { ShowToday } from "./show-today";

const VIEWS = [
  { key: "shifts", label: "Mes shifts" },
  { key: "jour", label: "Jour" },
  { key: "semaine", label: "Semaine" },
] as const;
export type View = (typeof VIEWS)[number]["key"];
type Semaine = Awaited<ReturnType<typeof publishedWeek>>;
type Adresse = (d: string, v?: View) => string;

/** « Absent » à côté d'un service du soir : absent le matin seulement, il faut le dire. */
const absenceText = (a: { kind: string; part: string }) =>
  absenceShort(a.kind) + (a.part === "matin" ? " (matin)" : a.part === "apres_midi" ? " (après-midi)" : "");

export function ChoixVue({ view, date, href }: { view: View; date: string; href: Adresse }) {
  return (
    <nav
      aria-label="Affichage"
      className="mb-4 flex gap-1 rounded-xl border border-border bg-surface p-1 text-sm shadow-xs sm:w-fit"
    >
      {VIEWS.map((v) => (
        <Link
          key={v.key}
          href={href(date, v.key)}
          aria-current={view === v.key ? "page" : undefined}
          className={cn(
            "flex-1 rounded-lg px-3 py-1.5 text-center pointer-coarse:py-3",
            view === v.key
              ? "bg-accent-soft font-semibold text-fg"
              : "font-medium text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          {v.label}
        </Link>
      ))}
    </nav>
  );
}

export function Periode({
  view,
  date,
  monday,
  today,
  current,
  href,
}: {
  view: View;
  date: string;
  monday: string;
  today: string;
  /** La période affichée est déjà la bonne : « Aujourd'hui » ne ramènerait nulle part. */ current: boolean;
  href: Adresse;
}) {
  const step = view === "jour" ? 1 : 7;
  return (
    <div className="mb-4 flex items-center gap-2">
      <Link
        href={href(addDays(date, -step))}
        className="grid h-10 w-9 shrink-0 place-items-center pointer-coarse:h-11 pointer-coarse:w-11 rounded-btn border border-border bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        aria-label="Période précédente"
      >
        <ChevronLeft className="h-4 w-4" />
      </Link>
      <p className="min-w-0 flex-1 text-center text-sm font-semibold text-fg">
        {view === "jour"
          ? `${DAY_LABELS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]} ${shortDate(date)}`
          : `Semaine du ${shortDate(monday)} au ${shortDate(addDays(monday, 6))}`}
      </p>
      <Link
        href={href(addDays(date, step))}
        className="grid h-10 w-9 shrink-0 place-items-center pointer-coarse:h-11 pointer-coarse:w-11 rounded-btn border border-border bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        aria-label="Période suivante"
      >
        <ChevronRight className="h-4 w-4" />
      </Link>
      {!current && (
        <Link
          href={href(today)}
          className="inline-flex h-10 shrink-0 items-center rounded-btn border border-border px-3 text-xs pointer-coarse:h-11 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          Aujourd&apos;hui
        </Link>
      )}
    </div>
  );
}

export function VueJour({ w, date }: { w: Semaine; date: string }) {
  const people = w.people
    .map((p) => ({
      ...p,
      day: p.shifts.filter((x) => x.date === date),
      abs: p.absences.filter((a) => a.date === date),
    }))
    .filter((p) => p.day.length || p.abs.length);
  const open = w.unassigned.filter((x) => x.date === date);
  return (
    <Card>
      {!people.length && !open.length ? (
        <p className="text-sm text-muted">Personne n&apos;est planifié ce jour-là.</p>
      ) : (
        <ul className="divide-y divide-border">
          {people.map((p) => (
            <li
              key={p.id}
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm",
                p.isMe && "font-medium",
              )}
            >
              <span>
                {p.name}
                {p.isMe && " (moi)"} <span className="text-xs font-normal text-muted">· {p.team}</span>
              </span>
              <span className="text-right">
                {[
                  ...p.day.map((x) => `${x.startTime} – ${x.endTime}`),
                  ...new Set(p.abs.map((a) => absenceText(a))),
                ].join(" · ")}
              </span>
            </li>
          ))}
          {open.map((x) => (
            <li
              key={x.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm text-warning"
              data-open-shift
            >
              <span>
                À pourvoir <span className="text-xs">· {x.team}</span>
              </span>
              <span className="text-right">
                {x.startTime} – {x.endTime}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function VueSemaine({ w, monday, today }: { w: Semaine; monday: string; today: string }) {
  return (
    <Card className="overflow-x-auto p-0" tabIndex={0} role="region" aria-label="Planning de la semaine">
      <ShowToday week={monday} />
      <table className="w-full min-w-[720px] border-collapse text-xs">
        <thead>
          <tr className="bg-surface-2/70">
            <th className="sticky left-0 bg-surface-2 px-3 py-2.5 text-left font-semibold text-muted">Équipe</th>
            {w.days.map((d, i) => (
              <th
                key={d}
                data-today={d === today || undefined}
                className={cn("px-2 py-2.5 text-left font-semibold text-muted", d === today && "text-accent")}
              >
                {DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {w.people.map((p) => (
            <tr key={p.id} className={cn("border-t border-border", p.isMe && "bg-accent-soft/40")}>
              <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium">
                {p.name}
                <span className="block text-xs font-normal text-muted">{p.team}</span>
              </th>
              {w.days.map((d) => (
                <td key={d} className="px-2 py-2 align-top">
                  {p.shifts
                    .filter((x) => x.date === d)
                    .map((x) => (
                      <div key={x.id} className="whitespace-nowrap">
                        {x.startTime}–{x.endTime}
                      </div>
                    ))}
                  {[...new Set(p.absences.filter((a) => a.date === d).map((a) => absenceText(a)))].map((label) => (
                    <div key={label} className="text-muted">
                      {label}
                    </div>
                  ))}
                </td>
              ))}
            </tr>
          ))}
          {w.unassigned.length > 0 && (
            <tr className="border-t border-border">
              <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium text-warning">
                À pourvoir
              </th>
              {w.days.map((d) => (
                <td key={d} className="px-2 py-2 align-top text-warning">
                  {w.unassigned
                    .filter((x) => x.date === d)
                    .map((x) => (
                      <div key={x.id}>
                        {x.startTime}–{x.endTime} · {x.team}
                      </div>
                    ))}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </Card>
  );
}

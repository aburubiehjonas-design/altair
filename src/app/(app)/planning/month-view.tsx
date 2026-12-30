import { deMois } from "@/lib/home/dates";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FileSpreadsheet, Printer } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import { gridStyle } from "@/lib/team/planning-month-grille";
import { shiftColor } from "@/lib/team/planning";
import { addMonths } from "@/lib/team/transport";
import type { MonthViewCell, MonthViewRow, PlanningMonthView } from "@/lib/services/team/planning-month";
import { EstablishmentSelect } from "./grille/barre";
import { LatinNamesNotice } from "@/components/team/latin-names-notice";
import { hm } from "./format";
import { ViewSwitch } from "./view-switch";
import { dateFr } from "@/lib/format/premier-du-mois";

type Props = {
  m: PlanningMonthView;
  establishments: { id: string; name: string }[];
  estId: string;
  canManage: boolean;
  today: string;
};
const longDay = (iso: string) =>
  dateFr({
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
const hours = (t: string[]) =>
  t
    .map((x) => {
      const [a, b] = x.split("-") as [string, string];
      return `${hm(a)}-${hm(b)}`;
    })
    .join(" et ");

/** Ce que dit une case, en toutes lettres (infobulle et lecteur d'écran). */
function cellLabel(r: MonthViewRow, c: MonthViewCell) {
  const day = `${r.name}, ${longDay(c.date)}`;
  if (c.style === "work")
    return `${day} : ${c.text}${c.times.length ? ` (${hours(c.times)})` : ""}${c.half ? `, ${gridStyle(c.half).label.toLowerCase()} une demi-journée` : ""}`;
  if (c.style === "off") return `${day} : hors contrat`;
  if (c.style === "rest") return c.text ? `${day} : repos` : `${day} : rien de prévu`;
  if (c.half)
    return `${day} : ${gridStyle(c.style).label.toLowerCase()} le matin, ${gridStyle(c.half).label.toLowerCase()} l'après-midi`;
  return `${day} : ${gridStyle(c.style).label.toLowerCase()}${c.halfDay ? " (demi-journée)" : ""}`;
}

/** Vue Mois (audit 360°, C02-002) : tout le mois d'un coup d'œil, chaque case s'ouvre pour planifier. */
export function MonthView({ m, establishments, estId, canManage, today }: Props) {
  const team = m.team ? `&equipe=${encodeURIComponent(m.team)}` : "";
  const base = `/planning?e=${estId}${team}`;
  const here = `${base}&vue=mois&mois=${m.month}`;
  const monthHref = (x: string, t = team) => `/planning?e=${estId}${t}&vue=mois&mois=${x}`;
  const jour = today.startsWith(m.month) ? today : m.days[0]!.date;
  const monday = m.days.find((d) => d.date === jour)!.monday;
  const nav = buttonClass("ghost", "sm") + " h-10 px-2";
  const cellHref = (r: MonthViewRow, c: MonthViewCell) =>
    c.shiftId
      ? `${here}&shift=${c.shiftId}&date=${c.date}`
      : c.text && c.style !== "work"
        ? `${here}&absence=${r.id}&date=${c.date}`
        : `${here}&ajout=${r.id}&date=${c.date}`;
  const used = [
    ...new Set(
      m.sections
        .flatMap((s) => s.rows)
        .flatMap((r) => r.cells)
        .flatMap((c) => [c.text ? c.style : "", c.half ?? ""]),
    ),
  ].filter((s) => s && s !== "work");
  return (
    <div data-month-view>
      <div className="mb-3 flex flex-wrap items-center gap-2" data-planning-toolbar>
        {establishments.length > 1 && (
          <EstablishmentSelect
            options={establishments}
            value={estId}
            hrefFor={Object.fromEntries(
              establishments.map((e) => [e.id, `/planning?e=${e.id}&vue=mois&mois=${m.month}`]),
            )}
          />
        )}
        <div className="order-3 flex items-center gap-1 sm:order-none max-sm:w-full max-sm:justify-between">
          <Link href={monthHref(addMonths(m.month, -1))} className={nav} aria-label="Mois précédent">
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <h2 className="min-w-36 text-center max-sm:min-w-0 max-sm:flex-1 text-sm font-semibold first-letter:uppercase">
            {m.monthLabel}
          </h2>
          <Link href={monthHref(addMonths(m.month, 1))} className={nav} aria-label="Mois suivant">
            <ChevronRight className="h-4 w-4" />
          </Link>
          {!today.startsWith(m.month) && (
            <Link href={monthHref(today.slice(0, 7))} className={buttonClass("ghost", "sm") + " h-10"}>
              Ce mois-ci
            </Link>
          )}
        </div>
        <ViewSwitch base={base} monday={monday} jour={jour} vue="mois" />
        <div className="ml-auto hidden items-center gap-2 sm:flex">
          <Exports estId={estId} month={m.month} />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-meta text-muted">
        <span>
          <strong className="num font-semibold text-fg">{m.totalHours}</strong> sur le mois
        </span>
        {m.open > 0 && <span className="font-medium text-warning">{pluriel(m.open, "shift")} à pourvoir</span>}
        <span>{m.status}</span>
        {m.teams.length > 1 && (
          <nav aria-label="Équipe affichée" className="flex flex-wrap gap-1">
            {[null, ...m.teams].map((t) => (
              <Link
                key={t ?? "toutes"}
                href={monthHref(m.month, t ? `&equipe=${encodeURIComponent(t)}` : "")}
                aria-current={m.team === t ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-9 items-center rounded-full border px-3",
                  m.team === t ? "border-accent bg-accent/8 font-semibold text-accent" : "border-border bg-surface",
                )}
              >
                {t ?? "Toutes"}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {canManage && <LatinNamesNotice people={m.sections.flatMap((s) => s.rows)} />}
      <PhoneCalendar m={m} base={base} today={today} estId={estId} />

      <div
        className="relative hidden overflow-x-auto rounded-tile border border-border bg-surface sm:block"
        tabIndex={0}
        role="region"
        aria-label={`Planning ${deMois(m.monthLabel)} (défilement horizontal)`}
      >
        <table className="w-full border-collapse text-xs" data-month-grid data-dense>
          <thead>
            <tr className="border-b border-border bg-surface-2/60 align-bottom">
              <th
                scope="col"
                className="sticky left-0 z-10 min-w-32 bg-surface-2 px-3 py-2 2xl:min-w-48 text-left text-meta"
              >
                Salarié
              </th>
              {m.days.map((d) => (
                <th
                  key={d.date}
                  scope="col"
                  className={cn("min-w-[30px] border-l border-border/60 px-0 py-1", d.weekend && "bg-surface-3/60")}
                >
                  <Link
                    href={`${base}&semaine=${d.monday}&vue=jour&jour=${d.date}`}
                    aria-current={d.date === today ? "date" : undefined}
                    title={`Voir le ${longDay(d.date)}${d.holiday ? ` (${d.holiday})` : ""}`}
                    aria-label={`Voir le ${longDay(d.date)}${d.holiday ? `, ${d.holiday}` : ""}`}
                    className={cn(
                      "mx-auto flex h-10 w-7 flex-col items-center justify-center rounded-lg font-medium",
                      d.date === today
                        ? "bg-accent text-white"
                        : d.holiday
                          ? "bg-danger/10 text-danger"
                          : "text-muted hover:bg-surface-3",
                    )}
                  >
                    <span aria-hidden>{d.weekday}</span>
                    <span className="num font-semibold">{d.day}</span>
                  </Link>
                </th>
              ))}
              <th
                scope="col"
                className="sticky right-0 z-10 min-w-14 border-l border-border bg-surface-2 px-2 py-2 text-right text-meta"
              >
                Total
              </th>
            </tr>
          </thead>
          {m.sections.map((s) => (
            <tbody key={s.name}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={m.days.length + 2}
                  className="border-y border-border/60 bg-surface-2/40 px-3 py-1.5 text-left text-meta font-semibold"
                >
                  <span className="sticky left-3 inline-flex items-center gap-2">
                    <span
                      aria-hidden
                      className={cn("h-2.5 w-2.5 rounded-full border", shiftColor({ team: s.name }).cls)}
                    />
                    {s.name}
                  </span>
                </th>
              </tr>
              {s.rows.map((r) => (
                <tr key={r.id} className="border-b border-border/60" data-month-row={r.id}>
                  <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-1.5 text-left font-normal">
                    <span className="block max-w-32 truncate 2xl:max-w-44 text-sm font-medium" title={r.name}>
                      {r.name}
                    </span>
                    {r.contract && <span className="num text-muted">{r.contract}</span>}
                  </th>
                  {r.cells.map((c, i) => (
                    <td
                      key={c.date}
                      className={cn(
                        "h-11 border-l border-border/60 p-px text-center",
                        m.days[i]!.weekend && "bg-surface-3/30",
                      )}
                    >
                      <Cell r={r} c={c} team={s.name} href={canManage && c.style !== "off" ? cellHref(r, c) : null} />
                    </td>
                  ))}
                  <td className="num sticky right-0 z-10 whitespace-nowrap border-l border-border bg-surface px-2 text-right">
                    <span className="block text-sm font-semibold">{r.hours}</span>
                    <span className="text-muted">{r.workedDays} j</span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr className="bg-surface-2/60" data-month-people>
              <th scope="row" className="sticky left-0 z-10 bg-surface-2 px-3 py-2 text-left font-medium text-muted">
                Présents
              </th>
              {m.days.map((d) => (
                <td key={d.date} className="num border-l border-border/60 py-1 text-center font-semibold">
                  {d.people}
                  {d.open > 0 && (
                    <span className="block text-warning" title={`${pluriel(d.open, "shift")} à pourvoir`}>
                      +{d.open}
                      <span className="sr-only"> à pourvoir</span>
                    </span>
                  )}
                </td>
              ))}
              <td className="num sticky right-0 z-10 border-l border-border bg-surface-2 px-2 text-right text-sm font-semibold">
                {m.totalHours}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {used.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted max-sm:hidden" aria-label="Légende">
          {used.map((u) => {
            const g = gridStyle(u);
            return (
              <li key={u} className="flex items-center gap-1.5">
                <span
                  className="inline-grid h-5 min-w-7 place-items-center rounded px-1 font-semibold"
                  style={{ background: g.bg, color: u === "off" ? undefined : g.fg }}
                >
                  {g.code}
                </span>
                {g.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Cell({ r, c, team, href }: { r: MonthViewRow; c: MonthViewCell; team: string; href: string | null }) {
  const label = cellLabel(r, c);
  const work = c.style === "work";
  const g = work ? null : gridStyle(c.style);
  const cls = cn(
    "num grid h-10 w-full place-items-center rounded-md font-semibold tracking-tighter 2xl:tracking-normal",
    work && cn("border", shiftColor({ team }).cls),
    !work && !c.text && "text-transparent",
    href && "hover:ring-2 hover:ring-accent/50",
    href && !c.text && "hover:bg-surface-2 hover:text-accent focus-visible:text-accent",
  );
  const style =
    g && c.text && c.style !== "off"
      ? {
          background: c.half ? `linear-gradient(90deg, ${g.bg} 50%, ${gridStyle(c.half).bg} 50%)` : g.bg,
          color: c.half ? undefined : g.fg,
        }
      : c.half
        ? { background: `linear-gradient(90deg, ${gridStyle(c.half).bg} 50%, transparent 50%)` }
        : undefined;
  const text = c.text || (href ? "+" : "");
  return href ? (
    <Link href={href} scroll={false} title={label} aria-label={label} className={cls} style={style} prefetch={false}>
      {text}
    </Link>
  ) : (
    <span title={label} className={cls} style={style}>
      <span aria-hidden>{text}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Téléphone : un vrai calendrier, puis les heures de chacun. Un appui sur un jour ouvre ce jour. */
function PhoneCalendar({
  m,
  base,
  today,
  estId,
}: {
  m: PlanningMonthView;
  base: string;
  today: string;
  estId: string;
}) {
  const lead = (new Date(`${m.days[0]!.date}T12:00:00Z`).getUTCDay() + 6) % 7;
  return (
    <div className="space-y-4 sm:hidden" data-month-phone>
      <div className="rounded-2xl border border-border bg-surface p-2">
        <div className="grid grid-cols-7 text-center text-xs font-medium text-muted" aria-hidden>
          {["L", "M", "M", "J", "V", "S", "D"].map((d, i) => (
            <span key={i} className="py-1">
              {d}
            </span>
          ))}
        </div>
        <ul className="grid grid-cols-7 gap-1">
          {m.days.map((d, i) => (
            <li key={d.date} className="@container" style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}>
              <Link
                href={`${base}&semaine=${d.monday}&vue=jour&jour=${d.date}`}
                aria-current={d.date === today ? "date" : undefined}
                prefetch={false}
                aria-label={`${longDay(d.date)}${d.holiday ? `, ${d.holiday}` : ""} : ${pluriel(d.people, "présent")}${d.open ? `, ${d.open} à pourvoir` : ""}`}
                className={cn(
                  "flex h-14 flex-col items-center justify-center rounded-xl text-xs",
                  d.date === today
                    ? "bg-accent text-white"
                    : d.holiday
                      ? "bg-danger/10 text-danger"
                      : d.people
                        ? "bg-surface-2 text-fg"
                        : "text-muted",
                )}
              >
                <span className="num text-sm font-semibold">{d.day}</span>
                <span className="num whitespace-nowrap">
                  {d.people || "-"}
                  {d.people > 0 && <span className="hidden @[2.6rem]:inline"> pers.</span>}
                </span>
                {d.open > 0 && (
                  <span className={cn("num font-semibold", d.date !== today && "text-warning")}>+{d.open}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {m.sections.map((s) => (
        <section key={s.name}>
          <h3 className="mb-1.5 text-meta font-semibold text-muted">{s.name}</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {s.rows.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{r.name}</span>
                  <span className="text-xs text-muted">
                    {absencesOf(r) || `${pluriel(r.workedDays, "jour")} de travail`}
                  </span>
                </span>
                <span className="num shrink-0 text-right font-semibold">{r.hours}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="flex gap-2 [&>a]:flex-1">
        <Exports estId={estId} month={m.month} />
      </div>
    </div>
  );
}

function Exports({ estId, month }: { estId: string; month: string }) {
  const href = `/planning/export-mois?e=${estId}&mois=${month}`;
  const cls = buttonClass("secondary", "sm") + " h-10 gap-1.5";
  return (
    <>
      <a href={href} target="_blank" rel="noopener" className={cls}>
        <Printer className="h-4 w-4" aria-hidden /> PDF
      </a>
      <a href={`${href}&format=xlsx`} className={cls}>
        <FileSpreadsheet className="h-4 w-4" aria-hidden /> Excel
      </a>
    </>
  );
}

/** « 19 jours de travail, 2 CP » : les absences du mois en un mot par type. */
function absencesOf(r: MonthViewRow) {
  const n = new Map<string, number>();
  for (const c of r.cells) {
    if (["work", "rest", "off"].includes(c.style)) continue;
    n.set(c.style, (n.get(c.style) ?? 0) + 1);
  }
  if (!n.size) return "";
  return [
    `${pluriel(r.workedDays, "jour")} de travail`,
    ...[...n].map(([k, v]) => `${gridStyle(k).label.toLowerCase()} : ${v} j`),
  ].join(", ");
}

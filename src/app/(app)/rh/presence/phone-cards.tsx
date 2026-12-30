import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import type { PresenceRow, PresenceView } from "@/lib/services/team/presence-sheet";
import { absenceLabel, fmtHours } from "@/lib/team/planning";
import { DayContent, ProofBadge, Punch, SignatureCell, WD, WD_LONG, monthCell, wd } from "./presence-parts";

type Props = {
  view: PresenceView;
  rows: PresenceRow[];
  dates: string[];
  today: string;
  proof: boolean;
  dayHref: (d: string) => string;
};

/** Feuille de présence au téléphone : une fiche par salarié, sans défilement de côté (audit 360°, C02-016). */
export function PresencePhone({ view, rows, dates, today, proof, dayHref }: Props) {
  const shown = view === "jour" ? rows.filter((r) => r.days[0]!.proof !== "aucun") : rows;
  return (
    <Card className="!p-0" data-presence-phone={view}>
      <ul className="divide-y divide-border">
        {shown.map((r) => (
          <li key={r.employee.id} className="px-4 py-3 text-sm" data-presence-row={r.employee.name}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link
                  href={`/equipe/${r.employee.id}`}
                  className="inline-flex min-h-8 items-center font-medium [overflow-wrap:anywhere] hover:underline"
                >
                  {r.employee.name}
                </Link>
                <p className="text-xs text-muted">{r.employee.team}</p>
              </div>
              <div className="num shrink-0 text-right">
                <p className="text-body font-semibold">{fmtHours(r.workedMin)}</p>
                <p className="text-xs text-muted">prévu {fmtHours(r.plannedMin)}</p>
              </div>
            </div>
            {view === "jour" ? (
              <DayLines r={r} proof={proof} />
            ) : (
              <>
                <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                  <SignatureCell sig={r.signature} />
                  <p className="text-xs text-muted">
                    Émargé {r.daysEmarged} sur {pluriel(r.daysPresent, "jour")}
                    {r.daysMissing > 0 && (
                      <span className="block font-semibold text-ko-bright">{r.daysMissing} sans pointage</span>
                    )}
                    {r.daysIncomplete > 0 && (
                      <span className="block font-semibold text-rust">
                        {pluriel(r.daysIncomplete, "pointage incomplet")}
                      </span>
                    )}
                  </p>
                </div>
                <details className="group mt-1">
                  <summary className="flex min-h-11 items-center gap-1 text-xs font-semibold text-accent">
                    <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden />
                    Jour par jour
                  </summary>
                  {view === "mois" ? (
                    <MonthCalendar r={r} dates={dates} today={today} dayHref={dayHref} />
                  ) : (
                    <ul className="divide-y divide-border/70">
                      {r.days
                        .filter((d) => d.proof !== "aucun" || d.absences.length > 0)
                        .map((d) => (
                          <li key={d.date} className="grid grid-cols-[6.5rem_1fr] gap-3 py-2 text-xs">
                            <Link href={dayHref(d.date)} className="min-h-8 font-semibold hover:underline">
                              {WD_LONG[wd(d.date)]} {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
                            </Link>
                            <div>
                              <DayContent d={d} proof={proof} />
                            </div>
                          </li>
                        ))}
                    </ul>
                  )}
                </details>
              </>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Le mois du salarié en calendrier de sept colonnes : chaque jour ouvre la feuille du jour. */
function MonthCalendar({
  r,
  dates,
  today,
  dayHref,
}: {
  r: PresenceRow;
  dates: string[];
  today: string;
  dayHref: (d: string) => string;
}) {
  const before = (wd(dates[0]!) + 6) % 7;
  return (
    <div className="grid grid-cols-7 gap-1 pb-1 text-center text-xs">
      {[1, 2, 3, 4, 5, 6, 0].map((i) => (
        <span key={i} className="text-muted" aria-hidden>
          {WD[i]}
        </span>
      ))}
      {Array.from({ length: before }, (_, i) => (
        <span key={`v${i}`} />
      ))}
      {r.days.map((d) => {
        const c = monthCell(d);
        const text = !c ? "" : c[1];
        const title = !c ? "rien de prévu" : c[0] === "a" ? c[4] : `${c[1]}, ${c[5]}`;
        return (
          <Link
            key={d.date}
            href={dayHref(d.date)}
            aria-label={`${WD_LONG[wd(d.date)]} ${Number(d.date.slice(8, 10))} : ${title}`}
            className={cn(
              "relative flex min-h-11 flex-col items-center justify-center rounded-lg bg-surface-2/60 leading-tight",
              d.date === today && "ring-1 ring-accent",
            )}
            style={c?.[0] === "a" ? { background: c[2], color: c[3] } : undefined}
          >
            <span className={cn(c?.[0] !== "a" && "text-muted")}>{Number(d.date.slice(8, 10))}</span>
            <span
              className={cn(
                "num",
                c?.[0] === "h" && (c[2] ? "font-semibold text-fg" : "text-muted"),
                c?.[0] === "h" && c[3] && "line-through",
                c?.[0] === "a" && "font-bold",
              )}
            >
              {text}
            </span>
            {c?.[0] === "h" && c[4] && (
              <span className={cn("absolute right-1 top-1 h-1.5 w-1.5 rounded-full", c[4])} aria-hidden />
            )}
          </Link>
        );
      })}
    </div>
  );
}

function DayLines({ r, proof }: { r: PresenceRow; proof: boolean }) {
  const d = r.days[0]!;
  const lines: [string, React.ReactNode][] = [
    [
      "Prévu",
      d.planned.length
        ? d.planned.map((x) => `${x.start}–${x.end}`).join(" et ")
        : d.absences.map((a) => absenceLabel(a.kind)).join(", ") || "—",
    ],
    ["Arrivée", <Punch key="a" p={d.arrival} proof={proof} />],
    ["Départ", <Punch key="d" p={d.departure} proof={proof} />],
    ["Pause", d.breakMin != null ? `${d.breakMin} min` : "—"],
    ["Preuve", <ProofBadge key="p" d={d} />],
    ["Signature du planning", <SignatureCell key="s" sig={r.signature} />],
  ];
  return (
    <dl className="mt-2 space-y-1.5">
      {lines.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[6.5rem_1fr] items-center gap-3">
          <dt className="text-xs text-muted">{k}</dt>
          <dd className="num">{v}</dd>
        </div>
      ))}
      {d.validated && <p className="text-xs text-muted">Heures validées par le responsable.</p>}
    </dl>
  );
}

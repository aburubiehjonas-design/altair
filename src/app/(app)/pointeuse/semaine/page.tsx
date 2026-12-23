import type { Metadata } from "next";
import { frDate } from "@/lib/team/rh";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/auth/permissions";
import { weekBoard } from "@/lib/services/team/clock";
import { fmtMinutes, serviceDay } from "@/lib/team/clock";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Pointeuse : semaine" };

const mondayOf = (d: string) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};
const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const dayLabel = (d: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric" }).format(
    new Date(`${d}T12:00:00Z`),
  );

export default async function ClockWeekPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.view");
  // Heures de toute l'équipe (AP-08, audit applis v0.571) : pas pour l'accès « Pointeuse » seul (borne et présents du jour).
  if (!hasPermission(s.ctx, "team.view")) redirect("/acces-refuse");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = serviceDay(new Date());
  const ref = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const monday = mondayOf(ref);
  const w = est ? await weekBoard(s.ctx, est.id, monday) : null;
  const q = (d: string) => `/pointeuse/semaine?e=${est?.id ?? ""}&d=${d}`;
  const totalWorked =
    w && w.rows.every((r) => r.worked !== null) ? w.rows.reduce((t, r) => t + (r.worked ?? 0), 0) : null;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Heures pointées de la semaine"
        description="Heures pointées et validées, comparées au planning. « Départ manquant » : la sortie n'a pas été pointée ce jour-là."
        actions={
          <EstablishmentPicker
            action="/pointeuse/semaine"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est || !w ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Link
              href={q(addDays(monday, -7))}
              className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              ← Semaine précédente
            </Link>
            <span className="px-2 font-semibold text-fg">
              Semaine du {frDate(monday)} au {frDate(addDays(monday, 6))}
            </span>
            <Link
              href={q(addDays(monday, 7))}
              className="inline-flex h-10 items-center rounded-btn border border-border px-3 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Semaine suivante →
            </Link>
          </div>
          {!w.rows.length ? (
            <EmptyState title="Aucun shift ni pointage cette semaine" />
          ) : (
            <Card className="min-w-0 overflow-x-auto p-0">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Salarié</th>
                    {w.days.map((d) => (
                      <th key={d} className="!text-right">
                        {dayLabel(d)}
                      </th>
                    ))}
                    <th className="!text-right">Pointé</th>
                    <th className="!text-right">Prévu</th>
                    <th className="!text-right">Écart à ce jour</th>
                  </tr>
                </thead>
                <tbody>
                  {w.rows.map((r) => {
                    // Écart sur les journées passées (et celle du jour si elle est pointée) : un shift à venir n'est pas un retard.
                    const due = r.cells
                      .filter((c) => c.day < today || (c.day === today && !!c.worked))
                      .reduce((t, c) => t + c.planned, 0);
                    return (
                      <tr key={r.employee.id}>
                        <td>
                          <p className="font-medium">{r.employee.name}</p>
                          <p className="text-xs text-muted">{r.employee.team}</p>
                        </td>
                        {r.cells.map((c) => (
                          <td key={c.day} className="whitespace-nowrap text-right text-xs">
                            <Link href={`/pointeuse?e=${est.id}&d=${c.day}`} className="hover:underline">
                              {c.worked === null ? (
                                <span className="text-warning">Départ manquant</span>
                              ) : c.worked ? (
                                fmtMinutes(c.worked)
                              ) : c.planned ? (
                                <span className="text-muted">
                                  {c.day < today ? "0 h 00" : c.day === today ? "—" : "à venir"}
                                </span>
                              ) : (
                                "—"
                              )}
                            </Link>
                            {c.planned > 0 && (
                              <span className="block text-xs text-muted">prévu {fmtMinutes(c.planned)}</span>
                            )}
                          </td>
                        ))}
                        <td className="whitespace-nowrap text-right font-medium">{fmtMinutes(r.worked)}</td>
                        <td className="whitespace-nowrap text-right">{fmtMinutes(r.planned)}</td>
                        <td className="whitespace-nowrap text-right">
                          {r.worked === null ? "—" : `${r.worked - due >= 0 ? "+" : ""}${fmtMinutes(r.worked - due)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="font-semibold">Total</td>
                    {w.days.map((d) => (
                      <td key={d} />
                    ))}
                    <td className="whitespace-nowrap text-right font-semibold">{fmtMinutes(totalWorked)}</td>
                    <td className="whitespace-nowrap text-right">
                      {fmtMinutes(w.rows.reduce((t, r) => t + r.planned, 0))}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

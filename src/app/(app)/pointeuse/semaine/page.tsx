import type { Metadata } from "next";
import type { ReactNode } from "react";
import { frDate } from "@/lib/team/rh";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/auth/permissions";
import { weekBoard } from "@/lib/services/team/clock-tableaux";
import { fmtMinutes, serviceDay } from "@/lib/team/clock";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { Ensuite } from "@/components/ui/ensuite";
import { PeriodNav } from "@/components/ui/period-nav";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { isCalendarDay } from "@/lib/format/date-heure";
import { StaffSearch, nomCherche, parNom, suiteNom } from "../staff-search";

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
const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric" });
const dayLabel = (d: string) => DAY.format(new Date(`${d}T12:00:00Z`));

/** Les premiers salariés, puis les autres juste après : un écran n'en montre pas plus. */
function suite<T>(rows: T[], lignes: boolean, dessine: (r: T) => ReactNode) {
  return (
    <>
      {rows.slice(0, 10).map(dessine)}
      {rows.length > 10 && <Ensuite lignes={lignes}>{rows.slice(10).map(dessine)}</Ensuite>}
    </>
  );
}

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
  const cherche = nomCherche(sp.q);
  const rows = parNom(w?.rows ?? [], cherche);
  const q = (d: string) =>
    `/pointeuse/semaine?e=${est?.id ?? ""}&d=${d}${cherche ? `&q=${encodeURIComponent(cherche)}` : ""}`;
  const totalWorked =
    w && w.rows.every((r) => r.worked !== null) ? w.rows.reduce((t, r) => t + (r.worked ?? 0), 0) : null;
  type Row = NonNullable<typeof w>["rows"][number];
  // Écart sur les journées passées (et celle du jour, pour ses services déjà commencés) : un shift à venir n'est pas un retard.
  const gapOf = (r: Row) => {
    if (r.worked === null) return "—";
    const due = r.cells
      .filter((c) => !c.running && (c.day < today || (c.day === today && !!c.worked)))
      .reduce((t, c) => t + c.due, 0);
    if (!r.worked && !due) return "—";
    return `${r.worked - due >= 0 ? "+" : ""}${fmtMinutes(r.worked - due)}`;
  };
  /** Une journée ; `short` : carte du téléphone, où sept jours tiennent sur une ligne. */
  const cellText = (c: Row["cells"][number], short = false) => {
    // Pointé sans réseau, pas encore accepté : ni « Départ manquant », ni « 0 h 00 ».
    if (c.pending)
      return (
        <span className="text-warning" aria-label="Pointage hors ligne à valider">
          {short ? "à val." : "À valider"}
        </span>
      );
    if (c.running) return <span className="text-info">{short ? "là" : "En cours"}</span>;
    if (c.worked === null)
      return short ? (
        <span className="font-bold text-warning" aria-label="Départ manquant">
          ?
        </span>
      ) : (
        <span className="text-warning">Départ manquant</span>
      );
    const text = c.worked ? fmtMinutes(c.worked) : c.planned && c.day < today ? "0 h 00" : null;
    if (text) return <span className={c.worked ? "" : "text-muted"}>{short ? text.replaceAll(" ", "") : text}</span>;
    return <span className="text-muted">{c.planned && c.day > today && !short ? "à venir" : "—"}</span>;
  };
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Heures pointées de la semaine"
        description="Heures pointées et validées, comparées au planning. « Départ manquant » : la sortie n'a pas été pointée ce jour-là. « À valider » : un pointage fait sans réseau attend l'accord du responsable et ne compte pas encore."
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
          <PeriodNav prev={q(addDays(monday, -7))} next={q(addDays(monday, 7))} unit="semaine">
            Semaine du {frDate(monday).slice(0, 5)} au {frDate(addDays(monday, 6))}
          </PeriodNav>
          {!w.rows.length ? (
            <EmptyState title="Aucun shift ni pointage cette semaine">
              Regardez une autre semaine avec les flèches, ou préparez celle-ci dans le planning.
            </EmptyState>
          ) : (
            <div className="@container space-y-3">
              <StaffSearch
                action="/pointeuse/semaine"
                keep={{ e: est.id, d: monday }}
                q={cherche}
                total={w.rows.length}
                found={rows.length}
              />
              {/* Téléphone et tablette (v0.894) : le total d'abord, puis les sept jours, sans tableau à faire glisser. */}
              <ul className="grid items-start gap-2 @3xl:grid-cols-2 @3xl:gap-3 @5xl:hidden">
                {suite(rows, false, (r) => {
                  const gap = gapOf(r);
                  const missing = r.cells.filter((c) => c.worked === null && !c.running && !c.pending);
                  return (
                    <li key={r.employee.id}>
                      <Card className="p-3.5" data-week-card>
                        <p className="font-semibold [overflow-wrap:anywhere]">{r.employee.name}</p>
                        <p className="text-xs text-muted [overflow-wrap:anywhere]">{r.employee.team}</p>
                        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <dt className="text-muted">Pointé</dt>
                            <dd className="num font-semibold">{fmtMinutes(r.worked)}</dd>
                          </div>
                          <div>
                            <dt className="text-muted">Prévu</dt>
                            <dd className="num">{fmtMinutes(r.planned)}</dd>
                          </div>
                          <div>
                            <dt className="text-muted">Écart à ce jour</dt>
                            <dd className="num">{gap}</dd>
                          </div>
                        </dl>
                        <ul className="mt-2 grid grid-cols-7 gap-1 border-t border-border pt-2 text-center text-xs">
                          {r.cells.map((c) => (
                            <li key={c.day} className="min-w-0">
                              <Link
                                href={`/pointeuse?e=${est.id}&d=${c.day}${suiteNom(r.employee.name, w.rows.length)}`}
                                className="flex min-h-11 flex-col items-center justify-center rounded-lg hover:bg-surface-2"
                              >
                                <span className="text-muted">{dayLabel(c.day).split(" ")[0]}</span>
                                <span className="text-muted">{Number(c.day.slice(8))}</span>
                                <span className="num font-medium">{cellText(c, true)}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                        {r.cells.some((c) => c.pending) && (
                          <p className="mt-2 text-xs text-warning">
                            Pointage hors ligne à valider :{" "}
                            {r.cells
                              .filter((c) => c.pending)
                              .map((c) => dayLabel(c.day))
                              .join(", ")}
                          </p>
                        )}
                        {missing.length > 0 && (
                          <p className="mt-2 text-xs text-warning">
                            Départ manquant : {missing.map((c) => dayLabel(c.day)).join(", ")}
                          </p>
                        )}
                      </Card>
                    </li>
                  );
                })}
              </ul>
              <Card className="hidden min-w-0 overflow-x-auto p-0 @5xl:block">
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
                    {suite(rows, true, (r) => {
                      return (
                        <tr key={r.employee.id}>
                          <td>
                            <p className="font-medium">{r.employee.name}</p>
                            <p className="text-xs text-muted">{r.employee.team}</p>
                          </td>
                          {r.cells.map((c) => (
                            <td key={c.day} className="whitespace-nowrap text-right text-xs">
                              <Link
                                href={`/pointeuse?e=${est.id}&d=${c.day}${suiteNom(r.employee.name, w.rows.length)}`}
                                className="hover:underline"
                              >
                                {cellText(c)}
                              </Link>
                              {c.planned > 0 && (
                                <span className="block text-xs text-muted">prévu {fmtMinutes(c.planned)}</span>
                              )}
                            </td>
                          ))}
                          <td className="whitespace-nowrap text-right font-medium">{fmtMinutes(r.worked)}</td>
                          <td className="whitespace-nowrap text-right">{fmtMinutes(r.planned)}</td>
                          <td className="whitespace-nowrap text-right">{gapOf(r)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="font-semibold">{cherche ? "Total de l'équipe" : "Total"}</td>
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
              <p className="mt-3 text-sm text-muted @5xl:hidden">
                Total de l&apos;équipe : <span className="font-semibold text-fg">{fmtMinutes(totalWorked)}</span>{" "}
                pointées, {fmtMinutes(w.rows.reduce((t, r) => t + r.planned, 0))} prévues
              </p>
            </div>
          )}
        </div>
      )}
    </>
  );
}

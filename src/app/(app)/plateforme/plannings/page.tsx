import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { allWeekPlannings, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import {
  DAY_LABELS,
  absenceShort,
  addDays,
  fmtHours,
  isoWeekNumber,
  mondayOf,
  shortDate,
  weekDates,
} from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, iconButton } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";
import { requirePole } from "../pole";

export const metadata: Metadata = { title: "Plannings · Administration ALTAIR" };
export const dynamic = "force-dynamic";

/** Plannings de la semaine de tous les établissements (v0.330), en lecture : le restaurant les modifie chez lui. */
export default async function PlatformPlanningsPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; semaine?: string }>;
}) {
  const { s, access } = await requirePole("rh");
  const sp = await searchParams;
  const monday = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(sp.semaine ?? "") ? sp.semaine! : todayParis());
  const days = weekDates(monday);
  const [places, plannings] = await Promise.all([
    listOversightPlaces(s.user.id, "rh"),
    allWeekPlannings(s.user.id, monday, parsePlace(sp.lieu)),
  ]);
  const link = (m: string) =>
    `/plateforme/plannings?semaine=${m}${sp.lieu ? `&lieu=${encodeURIComponent(sp.lieu)}` : ""}`;
  const busy = plannings.filter((p) => p.rows.length);
  const empty = plannings.filter((p) => !p.rows.length);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="plannings" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pr-4">
          <SupervisionFilter places={places} lieu={sp.lieu} />
          <div className="flex items-center gap-1.5 pl-4 sm:pl-0" data-semaine={monday}>
            <Link href={link(addDays(monday, -7))} className={iconButton} aria-label="Semaine précédente">
              <ChevronLeft className="h-4 w-4" />
            </Link>
            <span className="px-1 text-sm font-medium">
              Semaine {isoWeekNumber(monday)} · {shortDate(days[0]!)} au {shortDate(days[6]!)}
            </span>
            <Link href={link(addDays(monday, 7))} className={iconButton} aria-label="Semaine suivante">
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
        {plannings.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun établissement" />
          </div>
        ) : (
          <div className="space-y-6 px-2 py-3">
            {busy.map((p) => (
              <section key={p.establishmentId} data-planning-etablissement={p.establishmentId}>
                <h2 className="px-2 pb-2 text-sm font-semibold">
                  {p.establishmentName}{" "}
                  <span className="font-normal text-muted">
                    · {p.organizationName} · {fmtHours(p.minutes)} planifiées
                  </span>
                </h2>
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Salarié</th>
                        {days.map((d, i) => (
                          <th key={d} className="text-center">
                            {DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}
                          </th>
                        ))}
                        <th className="text-right">Heures</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.rows.map((r, i) => (
                        <tr key={r.employeeId ?? `libre-${i}`}>
                          <td className="whitespace-nowrap">
                            <p className={r.employeeId ? "font-medium" : "font-medium text-muted"}>{r.name}</p>
                            <p className="text-xs text-muted">{r.team}</p>
                          </td>
                          {r.days.map((c, j) => (
                            <td key={j} className="whitespace-nowrap text-center text-xs">
                              {c.shifts.map((x, k) => (
                                <p key={k} className="num">
                                  {x.start}–{x.end}
                                </p>
                              ))}
                              {c.absence && <p className="font-medium text-warning">{absenceShort(c.absence)}</p>}
                              {!c.shifts.length && !c.absence && <span className="text-muted/50">·</span>}
                            </td>
                          ))}
                          <td className="num whitespace-nowrap text-right">{fmtHours(r.minutes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
            {empty.length > 0 && (
              <p className="px-2 text-sm text-muted">
                Sans planning cette semaine :{" "}
                {empty.map((p) => `${p.establishmentName} (${p.organizationName})`).join(", ")}.
              </p>
            )}
          </div>
        )}
      </Card>
    </>
  );
}

import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { closedDaysSince, dailyStatus, haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpDashboard, temperatureTotals, type ModuleStat } from "@/lib/services/haccp/haccp";
import { WEEKLY_LIMITS, freshness } from "@/lib/haccp/rules";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { traceStats } from "@/lib/services/haccp/haccp-trace-lecture";
import { Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { FreshBadge } from "../ui";
import { fmtDateTime, isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Suivi HACCP par jour" };

const shift = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const head = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return {
    wd: new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" }).format(d).replace(".", ""),
    dm: dateFr({ day: "numeric", month: "short", timeZone: "UTC" }).format(d).replace(".", ""),
  };
};
const tone = {
  complet: "bg-success/15 text-success",
  partiel: "bg-warning/15 text-warning",
  rien: "bg-danger/15 text-danger",
  info: "bg-surface-2 text-fg",
  ferme: "bg-surface-2 text-muted",
} as const;

export default async function HaccpDailyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const fin = typeof sp.fin === "string" && isCalendarDay(sp.fin) ? sp.fin : undefined;
  // État des enregistrements de chaque établissement (déplacé de l'accueil, H-01) : dernier enregistrement par registre.
  const all = scope.establishments.map((e) => e.id);
  const [grid, board, routines, traces, totals, closedSince] = est
    ? await Promise.all([
        haccpDailyGrid(s.ctx, est.id, { days: 7, endDay: fin }),
        haccpDashboard(s.ctx, all),
        Promise.all(all.map(async (id) => [id, await routineStats(s.ctx, id)] as const)).then((l) => new Map(l)),
        Promise.all(all.map(async (id) => [id, await traceStats(s.ctx, id)] as const)).then((l) => new Map(l)),
        temperatureTotals(s.ctx, all),
        closedDaysSince(s.ctx, all),
      ])
    : ([null, [], new Map(), new Map(), new Map<string, number>(), () => 0] as const);
  const now = new Date();
  const last = grid?.days.at(-1);
  const link = (d: string) => `/haccp/suivi?e=${est?.id}&fin=${d}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Suivi par jour"
        description="Fait sur prévu, jour par jour. Les jours fermés suivent Heures et jours."
        actions={
          <>
            {scope.establishments.length > 1 && (
              <Link
                href="/haccp/groupe"
                className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2"
              >
                Vue de groupe
              </Link>
            )}
            <EstablishmentPicker action="/haccp/suivi" establishments={scope.establishments} selected={est?.id ?? ""} />
          </>
        }
      />
      {!est || !grid ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <Link
              href={link(shift(grid.days[0]!.day, -1))}
              aria-label="7 jours précédents"
              className="inline-flex h-11 w-11 items-center justify-center rounded-btn border border-border hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </Link>
            <p className="text-center text-sm text-muted">
              Du {grid.days[0]!.day.split("-").reverse().join("/")} au {last!.day.split("-").reverse().join("/")}
              <span className="block text-xs sm:hidden">Glissez le tableau pour voir les 7 jours</span>
            </p>
            {last!.today ? (
              <span className="h-11 w-11" aria-hidden />
            ) : (
              <Link
                href={link(shift(last!.day, 7))}
                aria-label="7 jours suivants"
                className="inline-flex h-11 w-11 items-center justify-center rounded-btn border border-border hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg"
              >
                <ChevronRight className="h-5 w-5" aria-hidden />
              </Link>
            )}
          </div>
          <div className="overflow-x-auto [direction:rtl]">
            <table className="w-full min-w-[500px] border-separate border-spacing-1 text-sm [direction:ltr]">
              <thead>
                <tr>
                  <th className="sticky left-0 z-[1] bg-surface text-left text-xs font-semibold text-muted">Module</th>
                  {grid.days.map((d) => {
                    const h = head(d.day);
                    return (
                      <th
                        key={d.day}
                        className={`rounded-lg px-1 py-1 text-center text-xs font-semibold ${d.today ? "bg-accent-soft text-fg" : "text-muted"}`}
                      >
                        <span className="block uppercase">{h.wd}</span>
                        <span className="block">{h.dm}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r) => (
                  <tr key={r.module}>
                    <th
                      scope="row"
                      className="sticky left-0 z-[1] bg-surface pr-2 text-left font-medium max-sm:max-w-24 max-sm:text-xs"
                    >
                      {/* Tour 5 HACCP (v0.857) : 17 px de haut sur la tablette ; au doigt, la ligne entière devient touchable (44 px). */}
                      <Link
                        href={lienOuvrable(s.ctx, r.href) ?? r.href}
                        className="hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                      >
                        {r.label}
                      </Link>
                    </th>
                    {r.cells.map((c, i) => {
                      const d = grid.days[i]!,
                        st = dailyStatus(c, d.open);
                      return (
                        <td
                          key={d.day}
                          className={`h-12 rounded-lg text-center font-semibold tabular-nums ${tone[st]}`}
                          title={
                            st === "ferme"
                              ? "Fermé"
                              : c.expected === 0 && !c.done
                                ? "Rien de prévu ce jour"
                                : c.expected
                                  ? `${pluriel(c.done, "fait")} sur ${pluriel(c.expected, "prévu")}`
                                  : `${pluriel(c.done, "enregistrement")}`
                          }
                        >
                          {st === "ferme" ? (
                            <span className="text-xs font-normal">fermé</span>
                          ) : c.expected ? (
                            `${c.done}/${c.expected}`
                          ) : c.expected === 0 && !c.done ? (
                            // Tour 2 (HACCP 100/100) : objectif à 0 ce jour-là (équipement pas encore créé, tâche pas
                            // encore due) : « — » et non « 0 », qui se lisait comme « rien de fait ».
                            <span className="font-normal text-muted">—</span>
                          ) : (
                            c.done
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted">
            Vert&nbsp;: tout est fait · orange&nbsp;: en partie · rouge&nbsp;: rien de fait. Les relevés sont comptés
            jusqu&apos;au nombre prévu par équipement&nbsp;; huiles et étiquettes&nbsp;: nombre d&apos;enregistrements
            (aucun objectif paramétré). «&nbsp;—&nbsp;»&nbsp;: rien de prévu ce jour-là.
          </p>
        </Card>
      )}
      {board.length > 0 && (
        <Card className="mt-6" data-haccp-freshness>
          <CardTitle hint="Vert : moins de 2 jours · orange : moins de 4 jours · rouge : plus de 4 jours. Huiles : 7 et 14 jours. Les jours fermés ne comptent pas.">
            État des enregistrements
          </CardTitle>
          <div
            className="overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label="État des enregistrements HACCP (défilement horizontal)"
          >
            <table data-cartes="tablette" className={tableClass}>
              <thead>
                <tr>
                  <th>Établissement</th>
                  {BOARD_COLUMNS.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                  <th>Relevés du jour</th>
                </tr>
              </thead>
              <tbody>
                {board.map((b) => {
                  const r = routines.get(b.establishmentId),
                    t = traces.get(b.establishmentId);
                  const cells: ModuleStat[] = [
                    { ...b.temperatures, total: totals.get(b.establishmentId) ?? 0 },
                    b.receptions,
                    ...(r && t ? [r.cleaning, r.checklists, r.oils, t.productTemps, t.traces] : []),
                  ];
                  return (
                    <tr key={b.establishmentId}>
                      <td className="font-medium">{b.name}</td>
                      {cells.every((m) => !m.last) ? (
                        // Aucun registre commencé : dit une fois, pas sept (C01-038).
                        <td colSpan={cells.length}>
                          <FreshBadge f={cells[0]!.freshness} />
                          <span className="ml-2 text-xs text-muted">aucun enregistrement pour l&apos;instant</span>
                        </td>
                      ) : (
                        cells.map((m, i) => (
                          <td key={i} data-label={BOARD_COLUMNS[i]}>
                            {BOARD_COLUMNS[i] === "Huiles" && !m.last && !r?.oils.fryers ? (
                              <span className="text-xs text-muted">Aucune friteuse suivie</span>
                            ) : (
                              <FreshBadge
                                f={freshness(
                                  m.last,
                                  now,
                                  closedSince(b.establishmentId, m.last),
                                  BOARD_COLUMNS[i] === "Huiles" ? WEEKLY_LIMITS : undefined,
                                )}
                              />
                            )}
                            {m.last && (
                              <p className="mt-1 text-xs text-muted">
                                {fmtDateTime(m.last)} · total {m.total.toLocaleString("fr-FR")}
                              </p>
                            )}
                          </td>
                        ))
                      )}
                      <td data-label="Relevés du jour" className="num">
                        {b.today.equipment ? `${b.today.done}/${b.today.expected}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

/** Colonnes de « État des enregistrements », dans l'ordre des cellules ; servent d'étiquettes sur téléphone et tablette. */
const BOARD_COLUMNS = ["Températures", "Livraisons", "Nettoyage", "Contrôles", "Huiles", "T° plats", "Traçabilité"];

import { PhoneTable } from "@/components/ui/phone-table";
import { deMois } from "@/lib/home/dates";
import { monthLabel } from "@/lib/team/timesheet";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { cpMonthly } from "@/lib/services/team/rh-overview";
import { cpMonthChoices, frDate, monthShort } from "@/lib/team/rh";
import { fmtDays, isNegative } from "@/lib/team/leave";
import { todayParis } from "@/lib/web/scope";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { Card, EmptyState, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { StaffSearch, nomCherche, parNomSimple } from "../../pointeuse/staff-search";
import { RhShell, pickEstablishment } from "../rh-shell";

export const metadata: Metadata = { title: "RH · Congés payés" };

const days = (v: string) => <span className={cn(isNegative(v) && "font-semibold text-ko")}>{fmtDays(v)}</span>;

/** RH › Congés payés (v0.295) : acquis, pris, posés à venir et solde, mois par mois (période du 1er juin au 31 mai). */
export default async function RhLeavePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis(),
    cur = today.slice(0, 7);
  const choices = cpMonthChoices(today);
  const month = typeof sp.mois === "string" && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : cur;
  const { lines, unit } = await cpMonthly(s.ctx, est.id, month, today);
  const cherche = nomCherche(sp.q);
  const vus = parNomSimple(lines, cherche);
  const when = month < cur ? "past" : month === cur ? "current" : "future";
  const label = monthShort(month);
  const pEnd = lines[0]?.row.periodEnd;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="conges"
      title="Congés payés en temps réel"
      description="Acquis, pris, posés à venir et solde, mois par mois (période du 1er juin au 31 mai)."
    >
      <div className="mb-4 flex flex-wrap gap-1.5" data-cp-months>
        {[...new Set([...choices, month])].sort().map((m) => (
          <Link
            key={m}
            href={`/rh/conges?e=${est.id}&mois=${m}${cherche ? `&q=${encodeURIComponent(cherche)}` : ""}`}
            scroll={false}
            aria-current={m === month ? "page" : undefined}
            className={cn(
              "rounded-btn px-3 py-1.5 text-sm font-medium",
              m === month
                ? "border-2 border-accent font-semibold"
                : m > cur
                  ? "border border-dashed border-border-strong text-muted hover:text-fg"
                  : "bg-surface-2 text-muted hover:text-fg",
            )}
          >
            {monthShort(m)}
            {m === cur ? " (en cours)" : ""}
            {m.slice(0, 4) !== cur.slice(0, 4) && m.slice(5) === "01" ? ` ${m.slice(0, 4)}` : ""}
          </Link>
        ))}
      </div>
      <Card>
        {!lines.length ? (
          <p className="text-sm text-muted">Aucun salarié avec des congés payés sur ce mois.</p>
        ) : (
          <div className="space-y-3 overflow-x-auto">
            <StaffSearch
              action="/rh/conges"
              keep={{ e: est.id, mois: month }}
              q={cherche}
              total={lines.length}
              found={vus.length}
            />
            <PhoneTable className={tableClass} data-cp-table>
              <thead>
                <tr>
                  <th>Salarié</th>
                  <th className="!text-right">Solde N-1</th>
                  <th className="!text-right">Acquis N fin {label}</th>
                  <th className="!text-right">Pris en {label}</th>
                  {when !== "past" && <th className="!text-right">Posés à venir</th>}
                  <th className="!text-right">Solde total</th>
                  <th className="!text-right">Projeté {pEnd ? frDate(pEnd).slice(0, 5) : "31/05"}</th>
                </tr>
              </thead>
              <tbody>
                {vus.map((l) => (
                  <tr key={l.id} data-cp-row={l.name}>
                    <td>
                      <Link href={`/equipe/conges/${l.id}`} className="font-medium hover:underline">
                        {l.name}
                      </Link>
                      <span className="block text-xs text-muted">{l.subtitle}</span>
                    </td>
                    <td className="num text-right">
                      {days(l.row.balancePrev)}
                      {l.row.toConfirm && <span className="block text-xs text-warning">à confirmer</span>}
                    </td>
                    <td className="num text-right">{days(l.row.acquired)}</td>
                    <td className="num text-right">{days(l.row.takenInMonth)}</td>
                    {when !== "past" && (
                      <td className="num text-right">
                        {days(l.row.upcoming ?? "0")}
                        {l.row.upcomingMonths.length > 0 && (
                          <span className="text-muted"> ({l.row.upcomingMonths.join(", ")})</span>
                        )}
                      </td>
                    )}
                    <td className="num text-right font-bold" data-cp-total>
                      {days(l.row.total)}
                    </td>
                    <td className="num text-right">{days(l.row.projectedPeriodEnd)}</td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
            <MotsDuTableau
              mots={{
                "Solde N-1": "Les jours qui restent de l'année de congés précédente. Ils sont utilisés en premier.",
                "Posés à venir": "Les congés déjà inscrits au planning après aujourd'hui.",
                "Solde total": "Tout ce qu'il reste à prendre, une fois les congés déjà posés retirés.",
              }}
            />
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        {when === "past"
          ? `Mois passé : ce qui était acquis, pris et le solde à la fin ${deMois(monthLabel(month))}.`
          : when === "current"
            ? "Mois en cours : acquis projeté à la fin du mois, congés déjà posés retirés du solde."
            : `Mois à venir : projection avec les congés déjà posés au planning jusqu'à la fin ${deMois(monthLabel(month))}.`}{" "}
        En jours {unit === "ouvres" ? "ouvrés" : "ouvrables"}. « Corriger » (reprise du bulletin de paie) reste possible
        sur la fiche congés de chaque salarié, avec motif et journal. Le bulletin de paie fait foi.
      </p>
    </RhShell>
  );
}

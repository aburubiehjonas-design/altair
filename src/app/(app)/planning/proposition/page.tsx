import { isCalendarDay } from "@/lib/format/date-heure";
import type { Metadata } from "next";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { autoPlanningProposal } from "@/lib/services/team/auto-planning";
import { DAY_LABELS, addDays, fmtHours, mondayOf, shiftColor, shortDate, workedMinutes } from "@/lib/team/planning";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { PeriodNav } from "@/components/ui/period-nav";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { applyAutoPlanningAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Planning proposé" };

const isDate = (v: unknown): v is string => typeof v === "string" && isCalendarDay(v);
const SOURCE: Record<string, string> = {
  budget: "ventes budgétées",
  prevision: "prévision ALTAIR",
  aucune: "sans prévision",
};

export default async function PlanningProposalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Planning proposé" />
        <EmptyState title="Aucun établissement">
          Créez d&apos;abord un restaurant dans Réglages › Mes restaurants.
        </EmptyState>
      </>
    );
  const today = todayParis();
  // Par défaut : la semaine prochaine (celle qu'on prépare).
  const monday = mondayOf(isDate(sp.semaine) ? sp.semaine : addDays(today, 7));
  const p = await autoPlanningProposal(s.ctx, est.id, monday);
  const canManage = hasPermission(s.ctx, "team.manage");
  const byDay = (d: string) => p.shifts.filter((x) => x.date === d);
  const base = `/planning/proposition?e=${est.id}`;
  // Même origine pour toute la semaine : dite une fois au-dessus du tableau, pas à chaque ligne.
  const origins = [...new Set(p.days.filter((d) => d.forecastHt !== null).map((d) => p.source[d.date] ?? "aucune"))];
  const origin = origins.length === 1 ? SOURCE[origins[0]!] : null;

  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Planning proposé"
        description={`Proposition de shifts pour ${est.name}, calculée d'après le chiffre d'affaires prévu (jours fériés, vacances scolaires et événements compris), vos horaires habituels et les contrats. Rien n'est publié : vous relisez, ajoutez au planning en brouillon, puis publiez.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {scope.establishments.length > 1 && (
              <form method="get" action="/planning/proposition" className="flex items-center gap-2">
                <input type="hidden" name="semaine" value={monday} />
                <Select name="e" defaultValue={est.id} aria-label="Établissement" className="h-9 text-meta">
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
                <SubmitOnChange />
                <button
                  data-soc-fallback
                  type="submit"
                  className="h-10 rounded-btn px-3 text-sm text-fg border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Afficher
                </button>
              </form>
            )}
            <Link href={`/planning?e=${est.id}&semaine=${monday}`} className="text-sm text-muted hover:text-fg">
              Ouvrir le planning
            </Link>
          </div>
        }
      />

      <div className="mb-4">
        <PeriodNav
          prev={`${base}&semaine=${addDays(monday, -7)}`}
          next={`${base}&semaine=${addDays(monday, 7)}`}
          unit="semaine"
        >
          Semaine du {shortDate(monday)} au {shortDate(addDays(monday, 6))}
        </PeriodNav>
      </div>
      <Card data-auto-summary>
        <CardTitle hint="Heures nécessaires = CA HT prévu ÷ productivité visée. Les shifts déjà posés comptent et ne sont jamais modifiés.">
          Ce qu&apos;il faut, jour par jour
        </CardTitle>
        {origin && <p className="text-sm text-muted">CA HT prévu : {origin}.</p>}
        <p className="mb-3 text-sm" data-auto-productivity>
          Productivité visée :{" "}
          {p.productivity.value === null ? (
            <span className="text-warning">inconnue</span>
          ) : (
            <strong>{formatEUR(Money.of(p.productivity.value))} HT par heure planifiée</strong>
          )}
          {p.productivity.source === "parametre" && (
            <span className="text-muted">
              {" "}
              (paramètre « productivité minimale » de la{" "}
              <Link className="text-accent hover:underline" href={`/rh/masse-salariale?e=${est.id}`}>
                masse salariale
              </Link>
              )
            </span>
          )}
          {p.productivity.source === "habituelle" && (
            <span className="text-muted">
              {" "}
              (votre productivité des 8 dernières semaines ; fixez un objectif dans la{" "}
              <Link className="text-accent hover:underline" href={`/rh/masse-salariale?e=${est.id}`}>
                masse salariale
              </Link>
              )
            </span>
          )}
        </p>
        {p.warnings.map((w) => (
          <div key={w} className="mb-2">
            <Alert tone="warning" title={w} />
          </div>
        ))}
        <div
          className="overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label="Planning proposé (défilement horizontal)"
        >
          <table className={cn(tableClass, PHONE_CARDS_TROIS, "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5")}>
            <thead>
              <tr>
                <th>Jour</th>
                <th className="text-right">CA HT prévu</th>
                <th>Calendrier</th>
                <th className="text-right">Heures nécessaires</th>
                <th className="text-right">Déjà posées</th>
                <th className="text-right">Proposées</th>
                <th className="text-right">Habituelles</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {p.days.map((d, i) => (
                <tr key={d.date} data-auto-day={d.date}>
                  <td className="whitespace-nowrap case-titre">
                    {DAY_LABELS[i]} {shortDate(d.date)}
                  </td>
                  <td className="num text-right" data-label="CA HT prévu">
                    {d.forecastHt === null ? (
                      <span
                        data-manque="Pas assez de ventes passées pour prévoir ce jour."
                        className="text-xs text-muted"
                      >
                        Donnée manquante
                      </span>
                    ) : (
                      <>
                        {formatEUR(Money.of(d.forecastHt))}
                        {!origin && (
                          <span className="block text-xs text-muted">{SOURCE[p.source[d.date] ?? "aucune"]}</span>
                        )}
                      </>
                    )}
                  </td>
                  <td className={cn("text-xs", vide(!d.labels.length))} data-label="Calendrier">
                    {d.labels.length ? d.labels.join(" · ") : <span className="text-muted">—</span>}
                  </td>
                  <td className="num text-right" data-label="Nécessaires">
                    {d.neededMinutes === null ? "—" : fmtHours(d.neededMinutes)}
                  </td>
                  <td className="num text-right" data-label="Déjà posées">
                    {fmtHours(d.existingMinutes)}
                  </td>
                  <td className="num text-right font-medium" data-label="Proposées">
                    {d.proposedMinutes ? `+ ${fmtHours(d.proposedMinutes)}` : "—"}
                  </td>
                  <td className="num text-right text-muted" data-label="Habituelles">
                    {fmtHours(d.usualMinutes)}
                  </td>
                  <td className="text-xs text-muted case-pleine">{d.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-6" data-auto-shifts>
        <CardTitle
          hint={
            p.unassigned
              ? `${pluriel(p.unassigned, "shift")} à pourvoir : personne de l'équipe n'est disponible dans les limites légales.`
              : "Chaque salarié reste dans les limites HCR (durée par jour, 48 h, 11 h de repos, 2 jours de repos)."
          }
        >
          Shifts proposés ({p.shifts.length})
        </CardTitle>
        {!p.shifts.length ? (
          <p className="text-sm text-muted">
            {addDays(monday, 6) < today
              ? "Cette semaine est passée : ALTAIR ne propose que des jours à venir."
              : p.days.some((d) => !d.closed) && p.days.every((d) => d.closed || d.neededMinutes === null)
                ? "Rien à proposer : ALTAIR ne connaît pas encore vos horaires habituels. Faites vos premiers plannings, il s'en servira."
                : "Rien à ajouter : le planning de cette semaine couvre déjà le besoin prévu."}
          </p>
        ) : (
          <ActionForm
            action={applyAutoPlanningAction}
            hidden={{ establishmentId: est.id, monday }}
            submit={canManage ? "Ajouter la sélection au planning (brouillon)" : "Lecture seule"}
            buttonClass={canManage ? undefined : "hidden"}
            pending="Ajout…"
          >
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {p.days
                .filter((d) => byDay(d.date).length)
                .map((d) => (
                  <div key={d.date} className="rounded-xl border border-border bg-surface-2/60 p-4">
                    <h3 className="mb-2 text-meta font-semibold text-fg">
                      {DAY_LABELS[p.days.indexOf(d)]} {shortDate(d.date)}
                    </h3>
                    <ul className="space-y-1.5">
                      {byDay(d.date).map((x) => (
                        <li key={x.key} className="text-sm" data-auto-shift={x.employeeId ?? "a-pourvoir"}>
                          {/* Toute la ligne coche ou décoche : la case seule est trop petite au doigt. */}
                          <label className={cn("flex items-start gap-2 py-1", canManage && "min-h-11 cursor-pointer")}>
                            {canManage && (
                              <input
                                type="checkbox"
                                name="key"
                                value={x.key}
                                defaultChecked
                                aria-label={`Garder ${x.startTime}–${x.endTime}`}
                                className="mt-1"
                              />
                            )}
                            <span
                              className={cn(
                                "rounded-md border px-1.5 py-0.5 text-xs font-semibold",
                                shiftColor({ team: x.team }).cls,
                              )}
                            >
                              {x.startTime}–{x.endTime}
                            </span>
                            <span className="min-w-0">
                              <span className="block">
                                {x.employeeName ?? (
                                  <Badge tone="warning" className="!whitespace-normal">
                                    À pourvoir · {x.team}
                                  </Badge>
                                )}
                              </span>
                              <span className="block text-xs text-muted">
                                {x.team} · {fmtHours(workedMinutes(x))}
                                {x.breakMinutes ? ` (pause ${x.breakMinutes} min)` : ""} · {x.reason}
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          </ActionForm>
        )}
        <p className="mt-3 text-xs text-muted">
          Proposition de gestion : toute modification d&apos;horaires reste soumise au droit du travail et à votre
          validation. Les salariés ne reçoivent rien tant que la semaine n&apos;est pas publiée.
        </p>
      </Card>
    </>
  );
}

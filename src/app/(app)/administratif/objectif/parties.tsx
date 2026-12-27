/** Parties de la page Objectif et analyses (découpée au tour 129 de l'audit 360°, chantier 12). */
import { LienOuTexte } from "@/components/ui/lien-ou-texte";
import Link from "next/link";
import {
  NO_SLOTS,
  SLOTS,
  WEEKDAYS,
  WEEKDAYS_SHORT,
  cents,
  divide,
  euros,
  isoWeekday,
  monthName,
  openWeekLabel,
  percent,
  plus,
  rangeLabel,
  shareOf,
  shiftMonth,
  thousands,
  weekLabel,
  whole,
} from "@/lib/administratif/objectives";
import { actionPlan, heatLevel, notesText } from "@/lib/administratif/objective-pdf";
import { strongestDays, type ObjectiveMonth } from "@/lib/services/administratif/administratif-objectifs";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { goalToPlanningAction } from "./actions";
import { OneClick } from "./mail-button";
import { BarList, Gap, KpiRow } from "./parts";

const HEAT = [
  "bg-[var(--mod-administratif)]/10 text-fg",
  "bg-[var(--mod-administratif)]/20 text-fg",
  "bg-[var(--mod-administratif)]/35 text-fg",
  "bg-[var(--mod-administratif)]/85 text-white",
  "bg-[var(--mod-administratif)] text-white",
];

function Slots({ o }: { o: ObjectiveMonth }) {
  if (!o.slots) return <p className="text-sm text-muted">{NO_SLOTS}</p>;
  const top = Math.max(1, ...o.slots.flatMap((c) => (c ?? []).map(Number)));
  return (
    <div className="grid grid-cols-[4.5rem_repeat(7,minmax(0,1fr))] items-center gap-1 text-center" data-slots>
      <span />
      {o.week.map((d) => (
        <span key={d.date} className="text-xs text-muted">
          {WEEKDAYS_SHORT[isoWeekday(d.date) - 1]}
        </span>
      ))}
      {SLOTS.map((s, r) => (
        <div key={s} className="contents">
          <span className="text-left text-xs leading-tight">{s}</span>
          {o.week.map((d, i) => {
            const v = o.slots![i]?.[r];
            return (
              <span
                key={d.date}
                title={`${WEEKDAYS[isoWeekday(d.date) - 1]}, ${s.toLowerCase()} : ${v ? euros(v) : "fermé ou donnée manquante"}`}
                className={cn(
                  "num grid h-12 place-items-center rounded-md text-xs font-semibold tracking-tight sm:text-sm",
                  v ? HEAT[heatLevel(Number(v), top)] : "bg-surface-2 text-muted",
                )}
              >
                {v ? (
                  <>
                    <span className="sm:hidden">{v === "0.00" ? "0" : `${thousands(v)}k`}</span>
                    <span className="max-sm:hidden">{euros(v).replace(/.€$/, "")}</span>
                  </>
                ) : (
                  "–"
                )}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function Hours({ o, estId, plan, team }: { o: ObjectiveMonth; estId: string; plan: boolean; team: boolean }) {
  const monday = o.week[0]!.date;
  return (
    <section
      className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface sm:mt-5"
      data-hours
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h3 className="text-lead font-semibold">Heures de planning à ne pas dépasser</h3>
          <p className="mt-0.5 text-sm text-muted">
            {percent(o.maxPct)} des ventes hors taxes
            {o.hourly ? `, à ${cents(o.hourly)} de l'heure chargée` : ""}. Réglé dans{" "}
            <LienOuTexte
              href={team ? `/rh/objectifs?e=${estId}` : null}
              className="font-semibold text-accent hover:underline"
            >
              RH › Objectifs du planning
            </LienOuTexte>
            .
          </p>
        </div>
        {plan && (
          <OneClick
            action={goalToPlanningAction}
            hidden={{ establishmentId: estId, monday }}
            label="Reprendre dans le planning"
            pendingLabel="Reprise…"
          />
        )}
      </div>
      <table
        className={cn(
          tableClass,
          "border-t border-border max-sm:table! max-sm:[&_td]:min-w-0! max-[359px]:[&_td]:px-1.5! max-[359px]:[&_th]:px-1.5! max-[359px]:[&_th]:whitespace-normal!",
        )}
      >
        <caption className="sr-only">Semaine {weekLabel(monday, o.week[6]!.date)}</caption>
        <thead>
          <tr>
            <th scope="col">Jour</th>
            <th scope="col" className="text-right!">
              Ventes HT
            </th>
            {o.wages && (
              <th scope="col" className="text-right!">
                Personnel
              </th>
            )}
            <th scope="col" className="text-right!">
              Heures max
            </th>
          </tr>
        </thead>
        <tbody>
          {o.weekHours.map((d) => (
            <tr key={d.date}>
              <td className="whitespace-nowrap">
                {WEEKDAYS_SHORT[isoWeekday(d.date) - 1]} {Number(d.date.slice(8))}
              </td>
              <td className="num whitespace-nowrap text-right">
                {d.closed ? "Fermé" : d.salesHt === null ? "–" : euros(d.salesHt)}
              </td>
              {o.wages && (
                <td className="num whitespace-nowrap text-right">
                  {d.closed || d.budget === null ? "–" : euros(d.budget)}
                </td>
              )}
              <td className="num whitespace-nowrap text-right font-semibold">
                {d.closed || d.hours === null ? "–" : `${d.hours} h`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {o.goal && o.monthHours?.hours == null && (
        <p className="border-t border-border px-4 py-3 text-sm text-muted sm:px-5">
          Heures max : donnée manquante.{" "}
          {o.canConvert ? (
            <>
              Il faut un contrat avec salaire et le taux de{" "}
              <LienOuTexte
                href={team ? `/rh/masse-salariale?e=${estId}` : null}
                className="font-semibold text-accent hover:underline"
              >
                charges patronales
              </LienOuTexte>
              .
            </>
          ) : (
            "Il faut des ventes importées : sans elles, ALTAIR ne connaît pas votre part de TVA."
          )}
        </p>
      )}
    </section>
  );
}

type Objectif = NonNullable<ObjectiveMonth["goal"]>;

/** Objectif, couverts, couvert moyen et masse salariale du mois. */
export function Chiffres({
  o,
  g,
  month,
  payroll,
}: {
  o: ObjectiveMonth;
  g: Objectif;
  month: string;
  payroll: boolean;
}) {
  return (
    <KpiRow
      list={[
        {
          label: "Objectif du mois (TTC)",
          value: euros(g.ttc),
          sub: `${euros(divide(g.ttc, o.openDays))} par jour ouvert${g.source === "rh" ? ". Repris de RH › Objectifs" : g.source === "budget" ? ". Repris de Finance › Budget" : ""}`,
        },
        {
          label: "Couverts par jour",
          value: g.covers === null || !o.openDays ? "Donnée manquante" : whole(Math.ceil(g.covers / o.openDays)),
          sub: g.covers === null ? "Aucun couvert dans les ventes importées" : `${whole(g.covers)} sur le mois`,
        },
        {
          label: "Couvert moyen",
          value: cents(g.average),
          sub: o.previousAverage ? `${cents(o.previousAverage)} en ${monthName(shiftMonth(month, -1))}` : undefined,
        },
        ...(payroll
          ? [
              {
                label: "Masse salariale max",
                value: percent(o.maxPct),
                sub: o.monthHours
                  ? [
                      o.wages ? euros(o.monthHours.budget) : null,
                      o.monthHours.hours === null ? null : `${whole(o.monthHours.hours)} h de planning`,
                    ]
                      .filter(Boolean)
                      .join(", ")
                  : o.maxPct === null
                    ? "À fixer dans RH › Objectifs"
                    : "Montant et heures : ventes à importer",
              },
            ]
          : []),
      ]}
    />
  );
}

/** Objectif de chaque jour de la semaine et créneaux où il se joue. */
export function JoursEtCreneaux({ o }: { o: ObjectiveMonth }) {
  const strong = strongestDays(o.week);
  const strongGoal = strong.reduce<string | null>((a, d) => plus(a, d.goal), null);
  const weekGoal = o.week.reduce<string | null>((a, d) => plus(a, d.goal), null);
  return (
    <div className={cn("mt-5 grid items-stretch gap-5", o.slots && "xl:grid-cols-2")}>
      <Card>
        <CardTitle>Objectif par jour, semaine {weekLabel(o.week[0]!.date, o.week[6]!.date)}</CardTitle>
        <BarList
          rows={o.week.map((d) => ({
            label: WEEKDAYS[isoWeekday(d.date) - 1]!,
            value: d.goal,
            text: d.closed ? "Fermé" : euros(d.goal),
          }))}
        />
        {strong.length === 2 && o.profileKnown && (
          <p className="mt-3 text-sm text-muted">
            {WEEKDAYS[isoWeekday(strong[0]!.date) - 1]} et {WEEKDAYS[isoWeekday(strong[1]!.date) - 1]!.toLowerCase()}{" "}
            portent {percent(shareOf(strongGoal, weekGoal), 0)} de la semaine.
          </p>
        )}
      </Card>
      <Card>
        <CardTitle>Où se joue la journée (€ par créneau)</CardTitle>
        <Slots o={o} />
      </Card>
    </div>
  );
}

/** Le mois découpé en semaines, face au réalisé. */
export function Semaines({ weeks, goal, today }: { weeks: ObjectiveMonth["weeks"]; goal: string; today: string }) {
  return (
    <section className="mt-5 overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface" data-weeks>
      <h3 className="px-4 py-4 text-lead font-semibold sm:px-5">Semaine par semaine</h3>
      <div
        className="hidden grid-cols-[8rem_repeat(3,minmax(0,8rem))_minmax(0,1fr)] gap-4 border-t border-border bg-surface-2 px-5 py-2 text-sm text-muted md:grid"
        aria-hidden
      >
        <span>Semaine</span>
        <span className="text-right">Objectif</span>
        <span className="text-right">Cumul visé</span>
        <span className="text-right">Réalisé</span>
        <span>À prévoir</span>
      </div>
      <ul className="divide-y divide-border border-t border-border">
        {weeks.map((w) => (
          <li
            key={w.from}
            className="grid grid-cols-2 gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[8rem_repeat(3,minmax(0,8rem))_minmax(0,1fr)] md:items-center sm:px-5"
          >
            <span className="font-semibold">{rangeLabel(w.from, w.to)}</span>
            <span className="num text-right">
              <span className="text-sm text-muted md:sr-only">Objectif : </span>
              {euros(w.goal)}
            </span>
            <span className="num text-sm md:text-right md:text-base">
              <span className="text-muted md:sr-only">Cumul visé : </span>
              {euros(w.cumulated)}
              <span className="text-sm text-muted md:block"> {percent(shareOf(w.cumulated, goal), 0)}</span>
            </span>
            <span className="num text-right">
              {w.done.sales === null ? (
                <span className="text-sm text-muted">
                  {w.state === "a_venir" ? "À venir" : w.state === "en_cours" ? "En cours" : "Donnée manquante"}
                </span>
              ) : (
                <>
                  <span className="text-sm text-muted md:sr-only">Réalisé : </span>
                  {euros(w.done.sales)}
                  <span className="block text-sm">
                    {w.state === "en_cours" ? (
                      <span className="text-muted">{openWeekLabel(w.to, today).toLowerCase()}</span>
                    ) : (
                      w.done.gap !== null && <Gap value={w.done.gap} />
                    )}
                  </span>
                </>
              )}
            </span>
            <span className="col-span-2 text-sm text-muted md:col-span-1">{notesText(w.notes)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Plus de couverts ou un meilleur couvert moyen, et le plan d'action. */
export function Leviers({
  g,
  openDays,
  est,
  quizDays,
}: {
  g: Objectif;
  openDays: number;
  est: string;
  quizDays: Parameters<typeof actionPlan>[0];
}) {
  return (
    <div className="grid items-stretch gap-5 sm:mt-5 lg:grid-cols-2">
      <Card>
        <CardTitle>Deux leviers</CardTitle>
        <div className="space-y-2 text-sm leading-relaxed">
          <p>
            <strong>Plus de couverts :</strong>{" "}
            {g.covers === null || !openDays
              ? "donnée manquante, la caisse ne donne pas les couverts."
              : `${whole(Math.ceil(g.covers / openDays))} par jour ouvert.`}{" "}
            Carte visible dehors, accueil en 30 secondes.
          </p>
          <p>
            <strong>Un meilleur couvert moyen :</strong>{" "}
            {g.covers === null
              ? "un café gourmand ou un verre conseillé suffit."
              : `+1 € par client, c'est ${euros(String(g.covers))} de plus sur le mois. Un café gourmand ou un verre conseillé suffit.`}
          </p>
        </div>
        <Link
          href={`/administratif/ventes?e=${est}`}
          className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
        >
          Voir les phrases dans Étapes de vente
        </Link>
      </Card>
      <Card>
        <CardTitle>Plan d&apos;action</CardTitle>
        <ol className="space-y-2.5">
          {actionPlan(quizDays).map((t, i) => (
            <li key={t} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden
                className="num grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--mod-administratif-soft)] font-bold text-[var(--mod-administratif)]"
              >
                {i + 1}
              </span>
              {t}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

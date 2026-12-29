/** Parties de la page Planning proposé (découpée au tour 128 de l'audit 360°, chantier 12). */
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import { type AutoPlanningProposal } from "@/lib/services/team/auto-planning";
import { DAY_LABELS, addDays, fmtHours, shiftColor, shortDate, workedMinutes } from "@/lib/team/planning";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { cn } from "@/components/ui/cn";
import { applyAutoPlanningAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

const SOURCE: Record<string, string> = {
  budget: "ventes budgétées",
  prevision: "prévision ALTAIR",
  aucune: "sans prévision",
};

type Jour = AutoPlanningProposal["days"][number];
type Shift = AutoPlanningProposal["shifts"][number];

/** Restaurant à préparer, quand il y en a plusieurs. */
export function ChoixDuRestaurant({
  ests,
  est,
  monday,
}: {
  ests: { id: string; name: string }[];
  est: string;
  monday: string;
}) {
  return (
    <form method="get" action="/planning/proposition" className="flex items-center gap-2">
      <input type="hidden" name="semaine" value={monday} />
      <Select name="e" defaultValue={est} aria-label="Établissement" className="h-9 text-meta">
        {ests.map((e) => (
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
  );
}

function Productivite({ productivity, est }: { productivity: AutoPlanningProposal["productivity"]; est: string }) {
  return (
    <p className="mb-3 text-sm" data-auto-productivity>
      Productivité visée :{" "}
      {productivity.value === null ? (
        <span className="text-warning">inconnue</span>
      ) : (
        <strong>{formatEUR(Money.of(productivity.value))} HT par heure planifiée</strong>
      )}
      {productivity.source === "parametre" && (
        <span className="text-muted">
          {" "}
          (paramètre « productivité minimale » de la{" "}
          <Link className="text-accent hover:underline" href={`/rh/masse-salariale?e=${est}`}>
            masse salariale
          </Link>
          )
        </span>
      )}
      {productivity.source === "habituelle" && (
        <span className="text-muted">
          {" "}
          (votre productivité des 8 dernières semaines ; fixez un objectif dans la{" "}
          <Link className="text-accent hover:underline" href={`/rh/masse-salariale?e=${est}`}>
            masse salariale
          </Link>
          )
        </span>
      )}
    </p>
  );
}

/** Un jour de la semaine (fonction, pas composant : la mise en cartes lit de vrais tr et td). */
const ligneJour = (d: Jour, i: number, source: string | null) => (
  <tr key={d.date} data-auto-day={d.date}>
    <td className="whitespace-nowrap case-titre">
      {DAY_LABELS[i]} {shortDate(d.date)}
    </td>
    <td className="num text-right" data-label="CA HT prévu">
      {d.forecastHt === null ? (
        <span data-manque="Pas assez de ventes passées pour prévoir ce jour." className="text-xs text-muted">
          Donnée manquante
        </span>
      ) : (
        <>
          {formatEUR(Money.of(d.forecastHt))}
          {source && <span className="block text-xs text-muted">{source}</span>}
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
);

const Avertissements = ({ textes }: { textes: readonly string[] }) =>
  textes.map((w) => (
    <div key={w} className="mb-2">
      <Alert tone="warning" title={w} />
    </div>
  ));

/** Heures nécessaires, posées et proposées, jour par jour. */
export function Besoin({ p, est }: { p: AutoPlanningProposal; est: string }) {
  // Même origine pour toute la semaine : dite une fois au-dessus du tableau, pas à chaque ligne.
  const origins = [...new Set(p.days.filter((d) => d.forecastHt !== null).map((d) => p.source[d.date] ?? "aucune"))];
  const origin = origins.length === 1 ? SOURCE[origins[0]!] : null;
  return (
    <Card data-auto-summary>
      <CardTitle hint="Heures nécessaires = CA HT prévu ÷ productivité visée. Les shifts déjà posés comptent et ne sont jamais modifiés.">
        Ce qu&apos;il faut, jour par jour
      </CardTitle>
      {origin && <p className="text-sm text-muted">CA HT prévu : {origin}.</p>}
      <Productivite productivity={p.productivity} est={est} />
      <Avertissements textes={p.warnings.slice(0, 6)} />
      {p.warnings.length > 6 && (
        <details className="mb-3">
          <summary className="cursor-pointer py-2 text-sm font-semibold">
            Voir {pluriel(p.warnings.length - 6, "autre avertissement")}
          </summary>
          <Avertissements textes={p.warnings.slice(6)} />
        </details>
      )}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Planning proposé (défilement horizontal)">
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
          <tbody>{p.days.map((d, i) => ligneJour(d, i, origin ? null : SOURCE[p.source[d.date] ?? "aucune"]!))}</tbody>
        </table>
      </div>
    </Card>
  );
}

/** Pourquoi la liste est vide. */
function rienAProposer(days: Jour[], monday: string, today: string) {
  if (addDays(monday, 6) < today) return "Cette semaine est passée : ALTAIR ne propose que des jours à venir.";
  const ouverts = days.filter((d) => !d.closed);
  if (!ouverts.length) return "Rien à proposer : l'établissement est fermé toute la semaine.";
  if (ouverts.every((d) => d.neededMinutes === null))
    return "Rien à proposer : ALTAIR ne connaît pas encore vos horaires habituels. Faites vos premiers plannings, il s'en servira.";
  // Ni un jour vendu sans horaire connu, ni un jour encore court n'est « couvert » (C12-245).
  const jour = (d: Jour) => `${DAY_LABELS[days.indexOf(d)]} ${shortDate(d.date)}`;
  const aVenir = ouverts.filter((d) => d.date >= today);
  const inconnus = aVenir.filter(
    (d) => d.neededMinutes === null && !d.existingMinutes && d.forecastHt !== null && !Money.of(d.forecastHt).isZero(),
  );
  const courts = aVenir.filter((d) => d.neededMinutes !== null && d.neededMinutes > d.existingMinutes);
  if (inconnus.length)
    return `Rien à proposer, mais des ventes sont prévues sans aucun shift posé ni habituel : ${inconnus.map(jour).join(", ")}. Posez-les au planning.`;
  if (courts.length)
    return `Rien à ajouter : l'écart restant est trop court pour un shift de plus (${courts.map((d) => `${jour(d)} : ${fmtHours(d.neededMinutes! - d.existingMinutes)}`).join(", ")}).`;
  return "Rien à ajouter : le planning de cette semaine couvre déjà le besoin prévu.";
}

/**
 * 100 salariés : plus de mille shifts sur 38 écrans. Hors de l'écran, une ligne n'est ni mise en page ni peinte
 * (audit 360°, chantier 10, tour 204). Hauteurs mesurées au téléphone, sur tablette et sur ordinateur.
 */
const DIFFERES =
  "[&>li]:[contain-intrinsic-size:auto_78px] [&>li]:[content-visibility:auto] md:[&>li]:[contain-intrinsic-size:auto_62px] xl:[&>li]:[contain-intrinsic-size:auto_87px]";

function ShiftPropose({ x, canManage }: { x: Shift; canManage: boolean }) {
  return (
    <li className="text-sm" data-auto-shift={x.employeeId ?? "a-pourvoir"}>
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
        <span className={cn("rounded-md border px-1.5 py-0.5 text-xs font-semibold", shiftColor({ team: x.team }).cls)}>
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
  );
}

/** Shifts proposés, cochés d'avance, à ajouter en brouillon. */
export function ShiftsProposes({
  p,
  est,
  monday,
  today,
  canManage,
}: {
  p: AutoPlanningProposal;
  est: string;
  monday: string;
  today: string;
  canManage: boolean;
}) {
  const byDay = (d: string) => p.shifts.filter((x) => x.date === d);
  return (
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
        <p className="text-sm text-muted">{rienAProposer(p.days, monday, today)}</p>
      ) : (
        <ActionForm
          action={applyAutoPlanningAction}
          hidden={{ establishmentId: est, monday }}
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
                  <ul className={cn("space-y-1.5", DIFFERES)}>
                    {byDay(d.date).map((x) => (
                      <ShiftPropose key={x.key} x={x} canManage={canManage} />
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
  );
}

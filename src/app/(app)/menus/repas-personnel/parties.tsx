/** Parties de la page Repas du personnel (découpée au tour 123 de l'audit 360°, chantier 12). */
import { pluriel } from "@/lib/format/pluriel";
import { deMois } from "@/lib/home/dates";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { D, Money, formatEUR } from "@/lib/finance";
import { type listStaffMeals, mealPricingLabel, type staffMealRecap } from "@/lib/services/haccp/staff-meals";
import { cn } from "@/components/ui/cn";
import { Alert, Badge, Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { CancelForm } from "../../haccp/cancel-form";
import { cancelStaffMealAction } from "./actions";

type Recap = Awaited<ReturnType<typeof staffMealRecap>>;
type Meal = Awaited<ReturnType<typeof listStaffMeals>>[number];

const frDay = (iso: string) => iso.split("-").reverse().join("/");
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shiftMonth = (m: string, n: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const MANQUE = "Donnée manquante";
const eur = (v: string | null) => (v === null ? MANQUE : formatEUR(Money.of(v)));

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2/60 p-4">
      <p className="text-meta font-medium text-muted">{label}</p>
      <p
        className={cn(
          "num mt-2 font-bold tracking-tight text-fg",
          value === MANQUE ? "text-sm leading-tight" : "text-h3 leading-none",
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Un total dont aucun repas n'a de valeur connue n'est pas « 0,00 € » (C12-229). */
const known = (total: Money, unknown: number, meals: number) =>
  meals > 0 && unknown === meals ? MANQUE : formatEUR(total);

/** Les quatre totaux du mois. */
function Totaux({ totals }: { totals: Recap["totals"] }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Stat
        label="Repas"
        value={String(totals.meals)}
        hint={`dont ${totals.offered} offert${totals.offered > 1 ? "s" : ""}`}
      />
      <Stat
        label="Coût matière"
        value={known(totals.cost, totals.costUnknown, totals.meals)}
        hint={totals.costUnknown ? `${totals.costUnknown} sans prix` : "au dernier prix d'achat"}
      />
      <Stat label="Payé par l'équipe" value={formatEUR(totals.paid)} />
      <Stat
        label="Avantage en nature"
        value={known(totals.benefit, totals.unvalued, totals.staffMeals)}
        hint={totals.unvalued ? `${totals.unvalued} repas non valorisés` : "estimé"}
      />
    </div>
  );
}

/** Une ligne du tableau (fonction, pas composant : la mise en cartes lit de vrais tr et td). */
const ligneBeneficiaire = (x: Recap["people"][number]) => (
  <tr key={x.key}>
    <td>{x.name}</td>
    <td data-label="Repas" className="num text-right">
      <div className="min-w-0 max-md:text-right">
        {x.meals}
        {x.offered ? <span className="text-xs text-muted"> ({x.offered} off.)</span> : null}
      </div>
    </td>
    <td data-label="Coût" className="num text-right">
      <div className="min-w-0 max-md:text-right">
        {known(x.cost, x.costUnknown, x.meals)}
        {x.costUnknown ? <span className="block text-xs text-warning">{x.costUnknown} sans prix</span> : null}
      </div>
    </td>
    <td data-label="Payé" className="num text-right">
      {formatEUR(x.paid)}
    </td>
    <td data-label="Avantage en nature" className="num text-right">
      <div className="min-w-0 max-md:text-right">
        {x.employeeId && x.meals ? (
          <span className={x.unvalued === x.meals ? "text-warning" : undefined}>
            {known(x.benefit, x.unvalued, x.meals)}
          </span>
        ) : (
          "—"
        )}
        {x.unvalued > 0 && x.unvalued < x.meals && (
          <span className="block text-xs text-warning">
            {pluriel(x.unvalued, "repas non valorisé", "repas non valorisés")}
          </span>
        )}
      </div>
    </td>
    <td data-label="Sur les shifts" className="num text-right">
      <div className="min-w-0 max-md:text-right">
        {x.shiftMeals === null ? (
          "—"
        ) : x.shiftMeals !== x.meals ? (
          <Badge tone="warning" title="Écart entre les repas saisis ici et ceux cochés sur les shifts validés">
            {x.shiftMeals}
          </Badge>
        ) : (
          x.shiftMeals
        )}
      </div>
    </td>
  </tr>
);

/** Totaux du mois, puis chaque bénéficiaire face aux repas cochés sur ses shifts. */
export function Recapitulatif({
  recap,
  month,
  today,
  qs,
}: {
  recap: Recap;
  month: string;
  today: string;
  qs: (month: string) => string;
}) {
  return (
    <Card>
      <CardTitle
        hint="Estimation de gestion, non validée par la paie"
        wrap
        action={
          <span className="flex items-center gap-3 text-sm">
            <Link href={qs(shiftMonth(month, -1))} className="font-medium text-accent hover:underline">
              ← Mois précédent
            </Link>
            {month < today.slice(0, 7) && (
              <Link href={qs(shiftMonth(month, 1))} className="font-medium text-accent hover:underline">
                Mois suivant →
              </Link>
            )}
          </span>
        }
      >
        Récapitulatif {deMois(monthLabel(month))}
      </CardTitle>
      {!recap.people.length ? (
        <EmptyState title="Aucun repas saisi ce mois-ci">Rien pour l&apos;instant.</EmptyState>
      ) : (
        <>
          <Totaux totals={recap.totals} />
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`}>
              <thead>
                <tr>
                  <th>Bénéficiaire</th>
                  <th className="text-right">Repas</th>
                  <th className="text-right">Coût</th>
                  <th className="text-right">Payé</th>
                  <th className="text-right">Avantage en nature</th>
                  <th
                    className="text-right"
                    title="Repas cochés sur les shifts validés : base actuelle de l'export de paie"
                  >
                    Sur les shifts
                  </th>
                </tr>
              </thead>
              <tbody>{recap.people.map(ligneBeneficiaire)}</tbody>
            </table>
          </div>
          {recap.totals.unvalued > 0 && (
            <div className="mt-3">
              <Alert tone="warning" title="Valeur du repas non renseignée">
                Renseignez-la dans Finance, paramètres de masse salariale, pour estimer l&apos;avantage en nature.
              </Alert>
            </div>
          )}
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Avantage en nature = valeur du repas en vigueur le jour du repas moins la participation payée, jamais
            négatif. L&apos;export de paie reste fondé sur les repas cochés à la validation des shifts : la colonne «
            Sur les shifts » signale les écarts à corriger. À valider par votre gestionnaire de paie.
          </p>
          {recap.topDishes.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              Plats les plus servis : {recap.topDishes.map((d) => `${d.name} (${d.count})`).join(", ")}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/** « pour 2 portions » quand il n'y en a pas une seule : le coût en dépend. */
const portions = (v: string) => {
  const n = new D(v);
  return n.eq(1) ? "" : ` pour ${n.toString().replace(".", ",")} portion${n.gte(2) ? "s" : ""}`;
};

/** Un repas saisi, annulé ou non. */
function Repas({ r, canRecord }: { r: Meal; canRecord: boolean }) {
  return (
    <li className={`flex flex-wrap items-start gap-3 py-3 text-sm ${r.cancelledAt ? "text-muted" : ""}`}>
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-medium text-fg">
            {r.employeeId ? `${r.firstName} ${r.lastName}` : `${r.beneficiaryName} (hors équipe)`}
          </span>{" "}
          ·{" "}
          {r.recipeId ? (
            <Link href={`/menus/${r.recipeId}`} className="text-accent hover:underline">
              {r.dishLabel}
            </Link>
          ) : (
            r.dishLabel
          )}
        </p>
        <p className="text-xs text-muted">
          {frDay(r.mealDate)}
          {r.service ? ` · ${r.service}` : ""} · {mealPricingLabel(r.pricing)} · payé {eur(r.amountPaid)} · coût{" "}
          {eur(r.totalCost)}
          {portions(r.portions)} · {r.by}
          {r.comment ? ` · ${r.comment}` : ""}
        </p>
        {r.cancelledAt && <p className="text-xs text-danger">Annulé : {r.cancelReason}</p>}
      </div>
      {canRecord && !r.cancelledAt && (
        <CancelForm
          id={r.id}
          action={cancelStaffMealAction}
          label={
            <span>
              Annuler<span className="sr-only"> le repas du {frDay(r.mealDate)}</span>
            </span>
          }
        />
      )}
    </li>
  );
}

/** Lignes du mois, annulées comprises. */
export function RepasSaisis({ rows, canRecord }: { rows: Meal[]; canRecord: boolean }) {
  return (
    <Card>
      <CardTitle hint={`${rows.length} ligne${rows.length > 1 ? "s" : ""}`}>Repas saisis</CardTitle>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <Repas key={r.id} r={r} canRecord={canRecord} />
        ))}
      </ul>
    </Card>
  );
}

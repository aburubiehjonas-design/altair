import { deMois } from "@/lib/home/dates";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { listRecipes } from "@/lib/services/purchasing/recipes";
import {
  listStaffMeals,
  mealBeneficiaryChoices,
  mealPricingLabel,
  staffMealRecap,
} from "@/lib/services/haccp/staff-meals";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { mealValueFor } from "@/lib/team/meal-value";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { CancelForm } from "../../haccp/cancel-form";
import { MealForm } from "./meal-form";
import { cancelStaffMealAction } from "./actions";

export const metadata: Metadata = { title: "Repas du personnel" };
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
const parisHour = () =>
  Number(
    new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }).format(new Date()),
  );
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));

export default async function StaffMealsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("recipes.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "stock.manage"),
    canSee = hasPermission(s.ctx, "team.view");
  const today = todayParis();
  const month = typeof sp.mois === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : today.slice(0, 7);
  const fiche = typeof sp.fiche === "string" ? sp.fiche : "";
  const [recipes, people, recap, rows, params] = est
    ? await Promise.all([
        canRecord ? listRecipes(s.ctx) : Promise.resolve([]),
        canRecord ? mealBeneficiaryChoices(s.ctx, est.id, today) : Promise.resolve([]),
        canSee ? staffMealRecap(s.ctx, est.id, month) : Promise.resolve(null),
        canSee ? listStaffMeals(s.ctx, est.id, month) : Promise.resolve([]),
        hasPermission(s.ctx, "finance.view") ? getPayrollParameters(s.ctx, est.id) : Promise.resolve(null),
      ])
    : [[], [], null, [], null];
  // C01-166 : même règle que l'enregistrement (au moins 1 minimum garanti). L'écran annonçait « non renseignée » ou un
  // montant plus bas que celui retenu.
  const mealValue = mealValueFor(
    today,
    params?.find((p) => p.effectiveFrom <= today && p.mealValue !== null)?.mealValue ?? null,
  );
  const qs = (m: string) => `/menus/repas-personnel?${new URLSearchParams({ ...(est ? { e: est.id } : {}), mois: m })}`;
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Repas du personnel"
        description="Les repas pris par l'équipe, notés depuis la fiche du plat : offerts, au prix de revient ou à prix libre. ALTAIR calcule leur coût, le total du mois et l'avantage en nature estimé pour la paie."
        actions={
          est && (
            <EstablishmentPicker
              action="/menus/repas-personnel"
              establishments={scope.establishments}
              selected={est.id}
            />
          )
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          {canRecord && (
            <Card className="min-w-0 xl:self-start">
              <CardTitle>Nouveau repas</CardTitle>
              <MealForm
                establishmentId={est.id}
                today={today}
                defaultService={parisHour() < 16 ? "midi" : "soir"}
                mealValue={params === null ? "selon vos paramètres" : mealValue ? formatEUR(Money.of(mealValue)) : null}
                initialRecipeId={recipes.some((r) => r.recipe.id === fiche) ? fiche : ""}
                recipes={recipes
                  .filter((r) => r.recipe.course !== "preparation")
                  .map((r) => ({
                    id: r.recipe.id,
                    name: r.recipe.name,
                    course: r.recipe.course,
                    costPerPortion: r.cost.costPerPortion ? formatEUR(r.cost.costPerPortion) : null,
                  }))}
                people={people.map((x) => ({
                  id: x.id,
                  name: `${x.firstName} ${x.lastName}`,
                  team: x.team,
                  working: x.working,
                }))}
              />
            </Card>
          )}
          {canSee && recap ? (
            <div className="min-w-0 space-y-6">
              <Card>
                <CardTitle
                  hint="Estimation de gestion, non validée par la paie"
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
                    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <Stat
                        label="Repas"
                        value={String(recap.totals.meals)}
                        hint={`dont ${recap.totals.offered} offert${recap.totals.offered > 1 ? "s" : ""}`}
                      />
                      <Stat
                        label="Coût matière"
                        value={formatEUR(recap.totals.cost)}
                        hint={
                          recap.totals.costUnknown ? `${recap.totals.costUnknown} sans prix` : "au dernier prix d'achat"
                        }
                      />
                      <Stat label="Payé par l'équipe" value={formatEUR(recap.totals.paid)} />
                      <Stat
                        label="Avantage en nature"
                        value={formatEUR(recap.totals.benefit)}
                        hint={recap.totals.unvalued ? `${recap.totals.unvalued} repas non valorisés` : "estimé"}
                      />
                    </div>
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
                        <tbody>
                          {recap.people.map((x) => (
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
                                  {formatEUR(x.cost)}
                                  {x.costUnknown ? (
                                    <span className="block text-xs text-warning">{x.costUnknown} sans prix</span>
                                  ) : null}
                                </div>
                              </td>
                              <td data-label="Payé" className="num text-right">
                                {formatEUR(x.paid)}
                              </td>
                              <td data-label="Avantage en nature" className="num text-right">
                                <div className="min-w-0 max-md:text-right">
                                  {x.employeeId ? (
                                    x.unvalued === x.meals ? (
                                      <span className="text-warning">Donnée manquante</span>
                                    ) : (
                                      formatEUR(x.benefit)
                                    )
                                  ) : (
                                    "—"
                                  )}
                                </div>
                              </td>
                              <td data-label="Sur les shifts" className="num text-right">
                                <div className="min-w-0 max-md:text-right">
                                  {x.shiftMeals === null ? (
                                    "—"
                                  ) : x.shiftMeals !== x.meals ? (
                                    <Badge
                                      tone="warning"
                                      title="Écart entre les repas saisis ici et ceux cochés sur les shifts validés"
                                    >
                                      {x.shiftMeals}
                                    </Badge>
                                  ) : (
                                    x.shiftMeals
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {recap.totals.unvalued > 0 && (
                      <div className="mt-3">
                        <Alert tone="warning" title="Valeur du repas non renseignée">
                          Renseignez-la dans Finance, paramètres de masse salariale, pour estimer l&apos;avantage en
                          nature.
                        </Alert>
                      </div>
                    )}
                    <p className="mt-3 text-xs leading-relaxed text-muted">
                      Avantage en nature = valeur du repas en vigueur le jour du repas moins la participation payée,
                      jamais négatif. L&apos;export de paie reste fondé sur les repas cochés à la validation des shifts
                      : la colonne « Sur les shifts » signale les écarts à corriger. À valider par votre gestionnaire de
                      paie.
                    </p>
                    {recap.topDishes.length > 0 && (
                      <p className="mt-2 text-xs text-muted">
                        Plats les plus servis : {recap.topDishes.map((d) => `${d.name} (${d.count})`).join(", ")}
                      </p>
                    )}
                  </>
                )}
              </Card>
              <Card>
                <CardTitle hint={`${rows.length} ligne${rows.length > 1 ? "s" : ""}`}>Repas saisis</CardTitle>
                {!rows.length ? (
                  <EmptyState title="Aucun repas">Rien pour l&apos;instant.</EmptyState>
                ) : (
                  <ul className="divide-y divide-border">
                    {rows.map((r) => (
                      <li
                        key={r.id}
                        className={`flex flex-wrap items-start gap-3 py-3 text-sm ${r.cancelledAt ? "opacity-50" : ""}`}
                      >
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
                            {r.service ? ` · ${r.service}` : ""} · {mealPricingLabel(r.pricing)} · payé{" "}
                            {eur(r.amountPaid)} · coût {eur(r.totalCost)} · {r.by}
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
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          ) : !canRecord ? (
            <EmptyState title="Accès réservé">
              Le récapitulatif est réservé aux personnes qui ont accès à l&apos;équipe.
            </EmptyState>
          ) : null}
        </div>
      )}
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2/60 p-4">
      <p className="text-meta font-medium text-muted">{label}</p>
      <p className="num mt-2 text-h3 font-bold leading-none tracking-tight text-fg">{value}</p>
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

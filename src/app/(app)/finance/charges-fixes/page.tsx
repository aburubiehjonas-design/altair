import { PurchasesGapAlert } from "@/components/finance/purchases-gap-alert";
import { yearPurchasesGap } from "@/lib/services/finance/purchases-short";
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  FIXED_CHARGE_KINDS,
  FIXED_FREQUENCIES,
  Money,
  formatEUR,
  monthLabel,
  monthPeriod,
  parseMonth,
  recurrenceLabel,
  shiftMonth,
  allMissing,
} from "@/lib/finance";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { fixedChargesOfMonth } from "@/lib/services/finance/fixed-charges";
import { todayParis } from "@/lib/web/scope";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Select,
  buttonClass,
} from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { createFixedChargeAction, deleteFixedChargeAction } from "./actions";
import { StopExpense } from "../charges/stop-form";
import { PhoneFold } from "@/components/ui/phone-fold";

export const metadata: Metadata = { title: "Charges fixes" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const dayName = (iso: string) => DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]!;
const fr = (iso: string) => iso.split("-").reverse().join("/");
const missing = <span className="text-xs text-muted">Donnée manquante</span>;

/**
 * Charges fixes (v0.568, demande du porteur 18/12) : le mois en trois chiffres (CA de caisse, charges, résultat estimé), le
 * CA jour par jour, puis les charges fixes poste par poste. Pennylane d'abord (bail, énergie, eau lus et rangés tout seuls) ;
 * la saisie en quatre champs ne sert qu'en secours.
 */
export default async function FixedChargesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const month = parseMonth(one(sp.mois)) ?? todayParis().slice(0, 7);
  const fullMonth = monthPeriod(month);
  const today = todayParis();
  // Audit v0.700 AX-01 (v0.701) : le mois en cours s'arrête à aujourd'hui, charges proratisées au jour comme sur
  // Résultat et Bénéfice. Avant, les charges du mois entier face au CA à date donnaient un autre résultat.
  const inProgress = fullMonth.from <= today && today < fullMonth.to;
  const period = inProgress ? { from: fullMonth.from, to: today } : fullMonth;
  const [data, arrivals] = await Promise.all([
    fixedChargesOfMonth(s.ctx, scope.establishmentIds, period),
    salesArrivals(s.ctx, scope.establishmentIds, period, today),
  ]);
  const r = data.result;
  const purchasesGap = await yearPurchasesGap(s.ctx, scope.establishmentIds, period, r);
  const canCreate = hasPermission(s.ctx, "expenses.create");
  const canDelete = hasPermission(s.ctx, "expenses.delete");
  const e = scope.selection;
  const href = (m: string) => `/finance/charges-fixes?mois=${m}${e !== "all" ? `&e=${e}` : ""}`;
  const days = new Map(r.dailyRevenueHt.map((d) => [d.date, d.amountHt] as const));
  const allDays: string[] = [];
  for (let d = fullMonth.from; d <= fullMonth.to;) {
    allDays.push(d);
    const n = new Date(`${d}T12:00:00Z`);
    n.setUTCDate(n.getUTCDate() + 1);
    d = n.toISOString().slice(0, 10);
  }
  const maxDay = Math.max(1, ...r.dailyRevenueHt.map((d) => Number(d.amountHt)));
  const shown = data.rows.filter((x) => x.amountHt !== null || x.category === "rent" || x.category === "energy");
  const pennyCats = new Set<string>(data.pennylaneCategories);
  const manualCats = new Set<string>(data.manual.map((m) => m.category));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Charges fixes"
        description="Bail, électricité, gaz, eau, assurance… Lus tout seuls dans Pennylane ; ajoutez ici seulement ce qui manque. Avec le chiffre d'affaires, vous avez le résultat de chaque mois."
      />

      <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Choisir le mois">
        <Link href={href(shiftMonth(month, -1))} className={buttonClass("secondary", "sm")} aria-label="Mois précédent">
          ‹
        </Link>
        <span className="min-w-36 text-center font-semibold capitalize" data-month={month}>
          {monthLabel(month)}
        </span>
        <Link href={href(shiftMonth(month, 1))} className={buttonClass("secondary", "sm")} aria-label="Mois suivant">
          ›
        </Link>
        {scope.establishments.length > 1 && (
          <form method="get" className="ml-auto flex items-center gap-2">
            <input type="hidden" name="mois" value={month} />
            <Select name="e" defaultValue={e} aria-label="Établissement" className="h-8 text-sm">
              <option value="all">Tous les établissements</option>
              {scope.establishments.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
            <button className={buttonClass("ghost", "sm")}>Voir</button>
          </form>
        )}
      </nav>

      {data.pennylaneConnected === false && (
        <div className="mb-4">
          <Alert tone="info" title="Reliez Pennylane : le bail et les factures d'énergie arriveront tout seuls">
            <LienIci href="/banque/pennylane" className="underline">
              Relier Pennylane
            </LienIci>{" "}
            ou ajoutez vos charges fixes ci-dessous en attendant.
          </Alert>
        </div>
      )}

      <LateSalesAlert
        {...arrivals}
        fromBooks={r.revenueFromBooks === "all"}
        names={
          new Map(scope.establishments.filter((x) => scope.establishmentIds.includes(x.id)).map((x) => [x.id, x.name]))
        }
      />
      <PurchasesGapAlert gap={purchasesGap} />
      {!allMissing([r.revenueHt, r.chargesHt, r.operatingResult]) && (
        <section aria-label="Résultat du mois" className="grid gap-4 sm:grid-cols-3">
          <h2 className="sr-only">Chiffres clés</h2>

          <FigureCard figure={r.revenueHt} compact />
          <FigureCard figure={r.chargesHt} compact lowerIsBetter />
          <FigureCard figure={r.operatingResult} emphasis compact />
        </section>
      )}
      <p className="mt-2 text-xs text-muted">
        {inProgress && (
          <span className="block font-medium" data-month-to-date>
            Mois en cours : du 1er au {Number(today.slice(8, 10))} {monthLabel(month).split(" ")[0]}, charges comptées
            au jour près (mêmes chiffres que Résultat et Bénéfice).
          </span>
        )}
        Estimation de gestion (chiffre d&apos;affaires − achats, salaires et charges du mois), jamais un résultat
        comptable : Pennylane et l&apos;expert-comptable font foi.{" "}
        <Link href={`/finance/mon-argent?maille=day${e !== "all" ? `&e=${e}` : ""}`} className="underline">
          Bénéfice jour par jour
        </Link>
      </p>

      {r.revenueFromBooks === "all" ? (
        <Card className="mt-6" data-books-revenue>
          <CardTitle>Chiffre d&apos;affaires du mois</CardTitle>
          <p className="text-sm text-muted">
            Pas de caisse reliée : chiffre d&apos;affaires saisi par le comptable dans Pennylane, connu pour le mois
            entier seulement, sans détail jour par jour.
          </p>
        </Card>
      ) : r.revenueHt.value === null ? (
        <Card className="mt-6" data-no-revenue>
          <CardTitle>Chiffre d&apos;affaires par jour</CardTitle>
          <p className="text-sm text-muted">
            Donnée manquante : aucune vente de caisse importée et aucun chiffre d&apos;affaires du comptable pour ce
            mois entier.
          </p>
        </Card>
      ) : (
        <Card className="mt-6">
          <CardTitle hint="CA HT de la caisse, jour par jour.">Chiffre d&apos;affaires par jour</CardTitle>
          {r.revenueFromBooks === "some" && (
            <p className="mb-2 text-xs text-muted" data-books-some>
              Établissements sans caisse : chiffre d&apos;affaires du comptable, connu pour le mois entier seulement
              (pas dans cette grille).
            </p>
          )}
          <PhoneFold label="Voir les jours">
            <ol className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-4 lg:grid-cols-7" data-daily-revenue>
              {allDays.map((d) => {
                const raw = days.get(d);
                const v = raw !== undefined && Number(raw) !== 0 ? raw : undefined;
                return (
                  <li key={d} className="rounded-lg border border-border px-2 py-1">
                    <span className="text-muted">
                      {dayName(d)} {Number(d.slice(8, 10))}
                    </span>
                    <span className="block font-medium tabular-nums">
                      {v !== undefined ? (
                        formatEUR(Money.of(v))
                      ) : d > today ? (
                        "·"
                      ) : d === today ? (
                        <span className="text-muted">En cours</span>
                      ) : (
                        <span className="text-muted">Aucune vente</span>
                      )}
                    </span>
                    {v !== undefined && (
                      <span
                        aria-hidden
                        className="mt-1 block h-1 rounded bg-accent"
                        style={{ width: `${Math.max(4, Math.round((Number(v) / maxDay) * 100))}%` }}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          </PhoneFold>
        </Card>
      )}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle hint="Montant HT compté dans le résultat du mois.">Mes charges fixes du mois</CardTitle>
          <ul className="divide-y divide-border" data-fixed-charges>
            {shown.map((x) => (
              <li key={x.category} className="flex items-start justify-between gap-3 py-2" data-category={x.category}>
                <div>
                  <p className="font-medium [overflow-wrap:anywhere]">{x.label}</p>
                  {x.pennylane.length > 0 ? (
                    <p className="text-xs text-muted">
                      <Badge tone="success">Pennylane</Badge>{" "}
                      {x.pennylane
                        .slice(0, 3)
                        .map((l) => l.supplier ?? l.label)
                        .join(", ")}
                      {x.pennylane.length > 3 ? "…" : ""}
                    </p>
                  ) : x.amountHt !== null ? (
                    <p className="text-xs text-muted">
                      {manualCats.has(x.category) ? "Saisie à la main" : "Calculée par ALTAIR (estimation)"}
                    </p>
                  ) : (
                    <p className="text-xs text-warning">Rien ce mois-ci : ajoutez-la ci-dessous</p>
                  )}
                </div>
                <span className="font-semibold tabular-nums">
                  {x.amountHt !== null ? formatEUR(Money.of(x.amountHt)) : missing}
                </span>
              </li>
            ))}
            <li className="flex justify-between gap-3 py-2 font-semibold">
              <span>Total charges fixes</span>
              <span className="tabular-nums" data-fixed-total>
                {data.fixedTotalHt !== null ? formatEUR(Money.of(data.fixedTotalHt)) : missing}
              </span>
            </li>
          </ul>
        </Card>

        <Card>
          <CardTitle hint="Montant hors TVA, comme sur la facture.">Ajouter une charge fixe</CardTitle>
          {!canCreate ? (
            <Alert tone="info" title="Votre rôle ne permet pas d'ajouter des charges." />
          ) : !scope.establishments.length ? (
            <Alert tone="info" title="Aucun établissement accessible." />
          ) : (
            <ActionForm action={createFixedChargeAction} submit="Ajouter" reset>
              {scope.establishments.length > 1 ? (
                <div>
                  <Label htmlFor="fc-est" required>
                    Établissement
                  </Label>
                  <Select
                    id="fc-est"
                    name="establishmentId"
                    defaultValue={e === "all" ? scope.establishments[0]!.id : e}
                  >
                    {scope.establishments.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : (
                <input type="hidden" name="establishmentId" value={scope.establishments[0]!.id} />
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="fc-kind" required>
                    Quoi
                  </Label>
                  <Select id="fc-kind" name="kind" defaultValue="bail">
                    {FIXED_CHARGE_KINDS.map((k) => (
                      <option key={k.code} value={k.code}>
                        {k.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="fc-amount" required>
                    Montant HT (€)
                  </Label>
                  <Input id="fc-amount" name="amountHt" inputMode="decimal" required placeholder="Ex. 2500" />
                </div>
                <div>
                  <Label htmlFor="fc-freq" required>
                    Fréquence
                  </Label>
                  <Select id="fc-freq" name="frequency" defaultValue="monthly">
                    {FIXED_FREQUENCIES.map((f) => (
                      <option key={f.code} value={f.code}>
                        {f.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="fc-from" required>
                    À partir du
                  </Label>
                  <Input id="fc-from" name="from" type="date" required defaultValue={period.from} />
                </div>
              </div>
              <div>
                <Label htmlFor="fc-precision">Précision (facultatif)</Label>
                <Input id="fc-precision" name="precision" maxLength={100} placeholder="Ex. EDF, bail rue de Rivoli" />
              </div>
              <p className="text-xs text-muted">
                Si Pennylane a une facture du même poste sur le mois, c&apos;est elle qui compte : votre saisie sert de
                secours, jamais en double.
              </p>
            </ActionForm>
          )}
        </Card>
      </div>

      {data.manual.length > 0 && (
        <Card className="mt-6">
          <CardTitle hint="Ajoutées à la main. Celles « chaque mois, trimestre ou année » se répètent toutes seules ; une charge « une fois » ne compte que sur ses dates.">
            Saisies à la main
          </CardTitle>
          <ul className="divide-y divide-border" data-manual-fixed>
            {data.manual.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div>
                  <p className="font-medium [overflow-wrap:anywhere]">{x.label}</p>
                  <p className="text-xs text-muted">
                    {/* Audit 100/100 C-08 : la fréquence exacte et les dates réellement couvertes. */}
                    {x.recurrence === "none"
                      ? `Une fois · du ${fr(x.periodStart)} au ${fr(x.periodEnd)}`
                      : `${recurrenceLabel(x.recurrence)} · depuis le ${fr(x.periodStart)}${x.recurrenceUntil ? `, jusqu'au ${fr(x.recurrenceUntil)}` : ""}`}
                    {pennyCats.has(x.category) ? " · remplacée ce mois-ci par Pennylane" : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-3">
                  <span className="font-semibold tabular-nums">{formatEUR(Money.of(x.amountHt))}</span>
                  {canDelete && x.recurrence !== "none" && (
                    <StopExpense id={x.id} start={x.periodStart} until={x.recurrenceUntil} today={todayParis()} />
                  )}
                  {canDelete && (
                    <details className="max-sm:open:basis-full">
                      <summary className={buttonClass("ghost", "sm")}>Retirer</summary>
                      <form
                        action={deleteFixedChargeAction}
                        className="mt-1 w-56 max-w-full rounded-2xl border border-border bg-surface p-3"
                      >
                        <FormPending />
                        <input type="hidden" name="id" value={x.id} />
                        <p className="mb-2 text-xs text-muted">
                          Elle disparaît aussi des mois passés. Pour les garder, utilisez « Arrêter ».
                        </p>
                        <button className={buttonClass("danger", "sm") + " w-full"}>Confirmer</button>
                      </form>
                    </details>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

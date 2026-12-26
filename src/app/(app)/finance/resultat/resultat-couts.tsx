import { PHONE_ROWS } from "@/components/ui/phone-cards";
import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { PhoneTable } from "@/components/ui/phone-table";
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { COGS_METHOD_LABEL, EXPENSE_CATEGORIES, Money, formatEUR } from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, buttonClass, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { StatusBadge } from "@/components/finance/figure";
import { resultDoubleCountAction } from "./actions";
import type { ResultData } from "./resultat-donnees";

/** Méthode du coût des marchandises, par établissement. */
export function CogsMethodSection({
  canStock,
  estName,
  methodTone,
  r,
  scope,
}: {
  canStock: ResultData["canStock"];
  estName: ResultData["estName"];
  methodTone: ResultData["methodTone"];
  r: ResultData["r"];
  scope: ResultData["scope"];
}) {
  return (
    <section className="mt-4" aria-label="Méthode du coût des marchandises" data-cogs-method={r.cogsMethod.method}>
      <Alert
        tone={methodTone}
        title={
          r.cogsMethod.detail.length === 1
            ? "Méthode du coût des marchandises"
            : `Méthode du coût des marchandises : ${r.cogsMethod.label}`
        }
      >
        <ul className="list-disc space-y-1 pl-4">
          {r.cogsMethod.detail.map((d) => (
            <li key={d.establishmentId}>
              {scope.establishmentIds.length > 1 && <strong>{estName.get(d.establishmentId)} : </strong>}
              {d.reason}
              {d.inventories.length > 1 &&
                (canStock ? (
                  <>
                    {" "}
                    ·{" "}
                    <Link
                      className="text-accent hover:underline"
                      href={`/stocks/inventaires?debut=${d.inventories[0]!.id}&fin=${d.inventories[d.inventories.length - 1]!.id}`}
                    >
                      Voir le calcul dans Stocks
                    </Link>
                  </>
                ) : null)}
              {d.fallbackCategories.map((f) => (
                <span key={f.category} className="block text-xs">
                  {f.reason}.
                </span>
              ))}
              {[...new Set(d.warnings)].map((w) => (
                <span key={w} className="block text-xs text-warning">
                  {w}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </Alert>
    </section>
  );
}

/** Du chiffre d'affaires au résultat, poste par poste. */
export function CategoriesCard({
  cogsRows,
  otherRows,
  payrollInjected,
  pctOf,
  r,
}: {
  cogsRows: ResultData["cogsRows"];
  otherRows: ResultData["otherRows"];
  payrollInjected: ResultData["payrollInjected"];
  pctOf: ResultData["pctOf"];
  r: ResultData["r"];
}) {
  const catRow = (c: ResultData["rows"][number]) => {
    const amount = c.line ? Money.of(c.line.amountHt) : null;
    return (
      <tr key={c.code}>
        <td className="pl-6">
          {c.label}
          {c.line && <span className="ml-1 text-xs text-muted">({c.line.entries})</span>}
          {c.code === "payroll" && payrollInjected && (
            <span className="block text-xs text-muted">
              dont masse salariale chargée estimée (
              {r.payrollLoaded.value
                ? formatEUR(Money.of(r.payrollLoaded.value))
                : r.payrollMethod.detail.some((d) => d.confidential)
                  ? "montant non communiqué"
                  : "Donnée manquante"}
              ), coefficient à valider par l&apos;expert-comptable
            </span>
          )}
        </td>
        <td data-label="Montant HT" className="num text-right">
          {amount
            ? amount.isNegative()
              ? `+${formatEUR(amount.negate())}`
              : `−${formatEUR(amount)}`
            : "Donnée manquante"}
        </td>
        <td data-label="% du CA HT" className="num text-right text-muted">
          {pctOf(amount)}
        </td>
        <td data-label="Statut">{c.line ? <StatusBadge status="estimated" /> : <StatusBadge status="missing" />}</td>
      </tr>
    );
  };
  return (
    <Card className="mt-6">
      <CardTitle hint="Montants hors taxes, comptés au jour près sur la période choisie.">
        Détail par catégorie
      </CardTitle>
      <PhoneFold label="Voir le tableau des catégories">
        <div className="overflow-x-auto">
          {/* Tour 17 (v0.881) : au téléphone, une carte par poste (la colonne Statut était hors de l'écran). */}
          <table
            className={`${tableClass} ${PHONE_ROWS} max-md:[&_td:first-child]:block max-md:[&_td:first-child]:pl-0`}
          >
            <thead>
              <tr>
                <th>Poste</th>
                <th className="text-right">Montant HT</th>
                <th className="text-right">% du CA HT</th>
                <th>Statut</th>
              </tr>
            </thead>
            <tbody>
              <tr className="font-semibold">
                <td>Chiffre d&apos;affaires HT</td>
                <td data-label="Montant HT" className="num text-right">
                  {r.revenueHt.value ? formatEUR(Money.of(r.revenueHt.value)) : "Donnée manquante"}
                </td>
                <td data-label="% du CA HT" className="num text-right">
                  {r.revenueHt.value ? "100,00 %" : "—"}
                </td>
                <td data-label="Statut">
                  <StatusBadge status={r.revenueHt.status} />
                </td>
              </tr>
              <tr>
                <td className="text-xs text-muted" colSpan={4}>
                  Coût des marchandises — {COGS_METHOD_LABEL[r.cogsMethod.method]}
                </td>
              </tr>
              {cogsRows.map(catRow)}
              <tr className="font-semibold" data-row="gross-margin">
                <td>Marge brute estimée</td>
                <td data-label="Montant HT" className="num text-right">
                  {r.grossMargin.value ? formatEUR(Money.of(r.grossMargin.value)) : "Donnée manquante"}
                </td>
                <td data-label="% du CA HT" className="num text-right">
                  {r.grossMarginRate.value ? r.grossMarginRate.value.replace(".", ",") + " %" : "—"}
                </td>
                <td data-label="Statut">
                  <StatusBadge status={r.grossMargin.status} />
                </td>
              </tr>
              {otherRows.map(catRow)}
              <tr className="font-semibold">
                <td>Résultat opérationnel estimé</td>
                <td data-label="Montant HT" className="num text-right">
                  {r.operatingResult.value ? formatEUR(Money.of(r.operatingResult.value)) : "Donnée manquante"}
                </td>
                <td data-label="% du CA HT" className="num text-right">
                  {r.operatingMargin.value ? r.operatingMargin.value.replace(".", ",") + " %" : "—"}
                </td>
                <td data-label="Statut">
                  <StatusBadge status={r.operatingResult.status} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </PhoneFold>
    </Card>
  );
}

/** Charges qui ressemblent à des factures déjà comptées. */
export function DoubleCountCard({
  canDecide,
  central,
  estName,
  expenseLabel,
  flagged,
  scope,
}: {
  canDecide: ResultData["canDecide"];
  central: ResultData["central"];
  estName: ResultData["estName"];
  expenseLabel: ResultData["expenseLabel"];
  flagged: ResultData["flagged"];
  scope: ResultData["scope"];
}) {
  return (
    <Card className="mt-6" data-section="double-count">
      <CardTitle hint="Ces charges ressemblent à des factures d'achat déjà comptées. Pour ne pas compter deux fois, ALTAIR les laisse de côté tant que vous ne les avez pas gardées. Rien n'est supprimé : celles que vous gardez portent le badge « Conservée ».">
        Charges suspectes de double comptage
      </CardTitle>
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Charge</th>
              <th className="text-right">HT sur la période</th>
              <th>Factures concernées</th>
              <th>Recoupement</th>
              <th>Traitement</th>
              {canDecide && (
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {flagged.map((f) => (
              <tr key={f.expenseId} data-flag={f.excluded ? "excluded" : "kept"}>
                <td>
                  <p className="font-medium">{expenseLabel.get(f.expenseId) ?? "Charge"}</p>
                  <p className="text-xs text-muted">
                    {EXPENSE_CATEGORIES.find((c) => c.code === f.category)?.label}
                    {scope.establishmentIds.length > 1 ? ` · ${estName.get(f.establishmentId)}` : ""}
                  </p>
                </td>
                <td className="num text-right">{formatEUR(Money.of(f.amountHt))}</td>
                <td className="text-xs">
                  {f.invoiceIds.map((id, i) => (
                    <span key={id}>
                      {i > 0 && ", "}
                      <InvoiceLink id={id} central={central}>
                        facture {i + 1}
                      </InvoiceLink>
                    </span>
                  ))}
                </td>
                <td>
                  <Badge tone={f.confidence === "certain" ? "danger" : "warning"}>
                    {f.confidence === "certain" ? "Certain" : "Probable"}
                  </Badge>
                </td>
                <td className="text-xs">
                  {f.excluded ? <Badge tone="warning">Exclue du résultat</Badge> : <Badge tone="info">Conservée</Badge>}
                  <p className="mt-1 text-muted">{f.reason}</p>
                </td>
                {canDecide && (
                  <td className="whitespace-nowrap">
                    <form action={resultDoubleCountAction} className="flex gap-1">
                      <FormPending />
                      <input type="hidden" name="id" value={f.expenseId} />
                      {f.excluded && (
                        <button name="decision" value="keep" className={buttonClass("secondary", "sm")}>
                          Garder
                        </button>
                      )}
                      {(!f.excluded || f.decision !== "exclude") && (
                        <button name="decision" value="exclude" className={buttonClass("ghost", "sm")}>
                          {f.excluded ? "Confirmer l'exclusion" : "Exclure"}
                        </button>
                      )}
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}

import Link from "next/link";
import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/primitives";
import { Money } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { paidAction } from "../actions";
import { day, eur, type Releves } from "./commun";

/** Factures fournisseurs à payer et avoirs à déduire. */
export function FacturesAPayer({
  t,
  today,
  central,
  manage,
}: {
  t: Releves;
  today: string;
  central: boolean;
  manage: boolean;
}) {
  const overdue = t.invoices.filter((i) => i.overdue);
  return (
    <Card className="min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Factures fournisseurs à payer{" "}
        <span className="text-sm font-normal text-muted">
          ({t.invoices.length} · {eur(Money.of(t.totals.invoices).negate().toFixed())})
        </span>
      </h2>
      {overdue.length > 0 && (
        <p className="mb-2 text-xs text-warning">
          {pluriel(overdue.length, "facture")} dont l&apos;échéance est passée. Si le paiement a été fait par chèque ou
          en espèces, marquez la facture payée : elle sort alors de la prévision.
        </p>
      )}
      {t.invoices.length ? (
        <ul className="divide-y divide-border text-sm">
          {t.invoices.slice(0, 30).map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className={`w-24 shrink-0 text-xs ${i.overdue ? "font-semibold text-warning" : "text-muted"}`}>
                {i.overdue ? "En retard" : day(i.date)}
              </span>
              <InvoiceLink id={i.id} central={central} className="min-w-0 flex-1 basis-20 break-words py-1">
                {i.label}
              </InvoiceLink>
              <span className="num ml-auto font-medium">{eur(i.amount)}</span>
              {manage && i.overdue && (
                <ActionForm
                  action={paidAction}
                  hidden={{ invoiceId: i.id, paidAt: today }}
                  submit="Payée"
                  className="space-y-1"
                  buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs"
                />
              )}
            </li>
          ))}
          {t.invoices.length > 30 && (
            <li className="py-2 text-xs text-muted">
              Les 30 premières sont affichées ; les {t.invoices.length - 30} suivantes sont comptées dans le total.
            </li>
          )}
        </ul>
      ) : (
        <p className="text-sm text-muted">Aucune facture à payer sur la période.</p>
      )}
      {t.credits.length > 0 && (
        <div className="mt-4 border-t border-border pt-3" data-supplier-credits>
          <h3 className="text-sm font-semibold text-fg">Avoirs à déduire</h3>
          <p className="mt-0.5 text-xs text-muted">
            Chaque avoir diminue les factures à payer du même fournisseur. Déjà remboursé ou déjà déduit d&apos;un
            paiement : marquez-le utilisé.
          </p>
          <ul className="divide-y divide-border text-sm">
            {t.credits.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                <InvoiceLink id={c.id} central={central} className="min-w-0 flex-1 basis-20 break-words py-1">
                  {c.supplier} · avoir {c.number}
                </InvoiceLink>
                <span className="num ml-auto font-medium">{eur(c.amount)}</span>
                {manage && (
                  <ActionForm
                    action={paidAction}
                    hidden={{ invoiceId: c.id, paidAt: today, kind: "avoir" }}
                    submit="Utilisé"
                    className="space-y-1"
                    buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs"
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Flux saisis à la main, à venir sur la période. */
export function FluxPrevus({ t, establishmentId }: { t: Releves; establishmentId: string }) {
  return (
    <Card className="min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Flux prévus{" "}
        <span className="text-sm font-normal text-muted">
          ({eur(t.totals.planOut)} de sorties
          {Money.of(t.totals.planIn).isZero() ? "" : `, ${eur(t.totals.planIn)} d'entrées`})
        </span>
      </h2>
      {t.plans.length ? (
        <ul className="divide-y divide-border text-sm">
          {t.plans.slice(0, 30).map((p, k) => (
            <li key={`${p.ref}-${k}`} className="flex flex-wrap items-center gap-2 py-2">
              <span className="w-24 shrink-0 text-xs text-muted">{day(p.date)}</span>
              <span className="min-w-0 flex-1 basis-20 break-words">{p.label}</span>
              <span className="num ml-auto font-medium">{eur(p.amount)}</span>
            </li>
          ))}
          {t.plans.length > 30 && (
            <li className="py-2 text-xs text-muted">
              Les 30 premiers sont affichés ; les {t.plans.length - 30} suivants sont comptés dans le total.
            </li>
          )}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          Aucun flux prévu : ajoutez loyer, salaires, URSSAF, TVA, emprunt… dans{" "}
          <Link href={`/banque/previsions?e=${establishmentId}`} className="text-accent hover:underline">
            Flux prévus
          </Link>
          .
        </p>
      )}
    </Card>
  );
}

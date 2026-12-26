/** Page Pennylane : factures et transactions lues, écarts avec ALTAIR. */
import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { LienIci } from "@/components/ui/lien-ici";
import { Money } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card } from "@/components/ui/primitives";
import { paidAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { CMP, d, eur, PAY, type PennylaneOverview } from "./pennylane-commun";

/** Nombre de pièces lues, et combien sont montrées quand la liste est coupée. */
const compte = (total: number, montrees: number) =>
  total > montrees ? `${total}, ${montrees} dernières` : String(total);

export function EcartsAltair({ o }: { o: PennylaneOverview }) {
  return (
    <Card className="sm:col-span-2">
      <h2 className="mb-1 text-lead font-semibold text-fg">Écarts avec ALTAIR</h2>
      <ul className="space-y-1 text-sm">
        <li>{pluriel(o.gaps.paid, "facture payée")} dans Pennylane mais à payer dans ALTAIR</li>
        <li>{pluriel(o.gaps.amount, "facture")} au montant différent</li>
        <li>
          {pluriel(o.notInPennylane.length, "facture")} d&apos;ALTAIR introuvable
          {o.notInPennylane.length > 1 ? "s" : ""} dans Pennylane
        </li>
      </ul>
    </Card>
  );
}

export function FacturesFournisseurs({
  o,
  central,
  manage,
  today,
}: {
  o: PennylaneOverview;
  central: boolean;
  manage: boolean;
  today: string;
}) {
  return (
    <Card className="mt-6 min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Factures fournisseurs Pennylane <span className="text-sm font-normal text-muted">({o.counts.suppliers})</span>
      </h2>
      <ul className="divide-y divide-border text-sm">
        {o.supplierRows.slice(0, 100).map((r) => (
          <LigneFournisseur key={r.id} r={r} central={central} manage={manage} today={today} />
        ))}
        {o.supplierRows.length > 100 && (
          <li className="py-2 text-xs text-muted">
            Les 100 plus récentes sont affichées, sur {o.supplierRows.length}.{" "}
            <LienIci href="/finance/factures" className="font-medium text-accent hover:underline">
              Voir toutes les factures
            </LienIci>
          </li>
        )}
      </ul>
    </Card>
  );
}

function LigneFournisseur({
  r,
  central,
  manage,
  today,
}: {
  r: PennylaneOverview["supplierRows"][number];
  central: boolean;
  manage: boolean;
  today: string;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 py-2" data-pl-invoice={r.number ?? r.externalId}>
      <span className="w-20 shrink-0 text-xs text-muted">{d(r.date)}</span>
      {/* Au moins 12 rem : au téléphone, le statut et l'échéance tombaient à 36 px de large (audit 23/12, tour 10). */}
      <span className="min-w-48 flex-1">
        <span className="block truncate">{r.label ?? r.number ?? `Pièce ${r.externalId}`}</span>
        <span className="block text-xs text-muted">
          {PAY[r.paymentStatus]}
          {r.dueDate ? ` · échéance ${d(r.dueDate)}` : ""}
          {r.altair ? (
            <>
              {" "}
              · ALTAIR :{" "}
              <InvoiceLink id={r.altair.id} central={central}>
                {r.altair.supplier} n° {r.altair.number}
              </InvoiceLink>
              {r.cmp === "amount_differs" ? ` (${eur(r.altair.ttc)})` : ""}
            </>
          ) : (
            ""
          )}
        </span>
      </span>
      <span className="num font-medium">{eur(r.amount)}</span>
      <Badge tone={CMP[r.cmp].tone}>{CMP[r.cmp].label}</Badge>
      {manage && r.cmp === "paid_in_pennylane" && r.altair && (
        <ActionForm
          action={paidAction}
          hidden={{ invoiceId: r.altair.id, paidAt: today }}
          submit="Marquer payée dans ALTAIR"
          className="space-y-1"
          buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs"
        />
      )}
    </li>
  );
}

export function FacturesIntrouvables({ o, central }: { o: PennylaneOverview; central: boolean }) {
  return (
    <Card className="mt-6 min-w-0">
      <h2 className="mb-1 text-lead font-semibold text-fg">Factures d&apos;ALTAIR introuvables dans Pennylane</h2>
      <p className="mb-2 text-xs text-muted">Pensez à les déposer dans Pennylane pour votre comptable.</p>
      <ul className="divide-y divide-border text-sm">
        {o.notInPennylane.slice(0, 50).map((a) => (
          <li key={a.id} className="flex items-center gap-2 py-2">
            <span className="w-20 shrink-0 text-xs text-muted">{d(a.date)}</span>
            <InvoiceLink id={a.id} central={central} className="min-w-0 flex-1 truncate">
              {a.supplier} n° {a.number}
            </InvoiceLink>
            <span className="num font-medium">{eur(a.ttc)}</span>
          </li>
        ))}
        {o.notInPennylane.length > 50 && (
          <li className="py-2 text-xs text-muted">
            Les 50 plus récentes sont affichées ; il en reste {o.notInPennylane.length - 50}.
          </li>
        )}
      </ul>
    </Card>
  );
}

export function FacturesClients({ o }: { o: PennylaneOverview }) {
  return (
    <Card className="mt-6 min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Factures clients Pennylane{" "}
        <span className="text-sm font-normal text-muted">({compte(o.counts.customers, o.customers.length)})</span>
      </h2>
      <ul className="divide-y divide-border text-sm">
        {o.customers.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="w-20 shrink-0 text-xs text-muted">{d(r.date)}</span>
            <span className="min-w-0 flex-1 truncate">{r.label ?? r.number ?? r.externalId}</span>
            <span className="text-xs text-muted">{PAY[r.paymentStatus]}</span>
            <span className="num font-medium">{eur(r.amount)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function TransactionsLues({ o }: { o: PennylaneOverview }) {
  return (
    <Card className="mt-6 min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Transactions Pennylane{" "}
        <span className="text-sm font-normal text-muted">({compte(o.counts.transactions, o.transactions.length)})</span>
      </h2>
      <ul className="divide-y divide-border text-sm">
        {o.transactions.map((r) => (
          <li key={r.id} className="flex items-center gap-2 py-2">
            <span className="w-20 shrink-0 text-xs text-muted">{d(r.date)}</span>
            <span className="min-w-0 flex-1 truncate">{r.label ?? r.externalId}</span>
            <span className={`num font-medium ${r.amount && !Money.of(r.amount).isNegative() ? "text-success" : ""}`}>
              {eur(r.amount)}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Fiche d'une panne : facture de la réparation. */
import { AddFold } from "@/components/ui/add-fold";
import { INVOICE_SOURCES } from "@/lib/maintenance/rules";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { DetachInvoiceForm, InvoiceForm, PickPennylaneInvoice } from "../../forms";

import { amounts, fr, PdfGap, type Panne } from "./panne-commun";

type Facture = Panne["invoices"][number];

export function FacturePanne({
  data,
  active,
  canManage,
  today,
}: {
  data: Panne;
  canManage: boolean;
  today: string;
  active: Facture | null;
}) {
  const { issue, invoices, validated, suggestions } = data;
  return (
    <Card id="facture" className="min-w-0 scroll-mt-24" data-invoice>
      <CardTitle hint="La facture fait foi pour le coût de la panne">Facture</CardTitle>
      {active ? (
        <FactureRattachee active={active} canManage={canManage} />
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">
            {data.pricedVisit
              ? "Pas de facture : le coût noté avec l'intervention compte. Si elle arrive quand même, déposez-la, elle le remplacera."
              : !data.invoicesArrive
                ? "Pas de facture. Déposez-la ici quand elle arrive : son montant comptera dans les coûts."
                : validated
                  ? "Pas encore de facture. Elle se rattache automatiquement dès qu'elle arrive dans Pennylane (même réparateur, montant à 10 % près du devis validé)."
                  : "Pas de facture. Une fois le devis validé, la facture Pennylane du réparateur se rattache automatiquement."}
          </p>
          {suggestions.length > 0 && <FacturesProposees issueId={issue.id} suggestions={suggestions} />}
          {canManage && (
            <AddFold label="Déposer ou saisir la facture">
              <InvoiceForm issueId={issue.id} today={today} />
            </AddFold>
          )}
        </>
      )}
      {invoices.some((i) => i.cancelledAt) && (
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {invoices
            .filter((i) => i.cancelledAt)
            .map((i) => (
              <li key={i.id} className="line-through decoration-muted/60">
                {i.repairer ?? "?"} · {amounts(i.amountHt, i.amountTtc)} · détachée : {i.cancelReason}
              </li>
            ))}
        </ul>
      )}
    </Card>
  );
}

function FactureRattachee({ active, canManage }: { active: Facture; canManage: boolean }) {
  return (
    <div className="text-sm" data-invoice-attached={active.source}>
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{active.repairer ?? "Réparateur non renseigné"}</span>
        <span className="num">{amounts(active.amountHt, active.amountTtc)}</span>
        <Badge tone="success">
          {INVOICE_SOURCES[active.source] ?? active.source}
          {active.auto ? " · automatique" : ""}
        </Badge>
      </p>
      <p className="text-xs text-muted">
        Facture {active.invoiceNumber ? `n° ${active.invoiceNumber} ` : ""}du {fr(active.invoiceDate)}
        {active.hasDocument && (
          <>
            {" "}
            ·{" "}
            <a
              href={`/maintenance/document/facture/${active.id}`}
              target="_blank"
              rel="noopener"
              className="text-accent hover:underline"
            >
              voir la facture
            </a>
          </>
        )}
      </p>
      <PdfGap kept={active} read={active.extracted} />
      {active.matchReason && (
        <p className="text-xs text-muted">
          {active.auto ? "Rattachée automatiquement : " : ""}
          {active.matchReason}.
        </p>
      )}
      {active.amountHt === null && (
        <p className="text-xs text-warning">
          Montant HT non fourni par la facture : elle n&apos;est pas dans les coûts HT de l&apos;année.
        </p>
      )}
      {canManage && (
        <div className="mt-3">
          <DetachInvoiceForm id={active.id} />
        </div>
      )}
    </div>
  );
}

function FacturesProposees({ issueId, suggestions }: { issueId: string; suggestions: Panne["suggestions"] }) {
  return (
    <div className="mb-4" data-suggestions>
      <p className="mb-1.5 text-meta font-medium text-fg">Factures Pennylane qui pourraient correspondre</p>
      <ul className="divide-y divide-border text-sm">
        {suggestions.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <span className="font-medium">{x.thirdParty ?? "?"}</span>{" "}
              <span className="num">{amounts(x.amountHt, x.amountTtc)}</span>
              {x.number && <span className="text-xs text-muted"> · n° {x.number}</span>}
              <span className="block text-xs text-muted">{x.reason}</span>
            </span>
            <PickPennylaneInvoice issueId={issueId} recordId={x.id} label={`${x.thirdParty ?? ""} ${x.number ?? ""}`} />
          </li>
        ))}
      </ul>
    </div>
  );
}

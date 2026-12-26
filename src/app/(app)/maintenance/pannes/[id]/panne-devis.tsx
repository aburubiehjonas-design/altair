/** Fiche d'une panne : devis du réparateur et décision de la direction. */
import { AddFold } from "@/components/ui/add-fold";
import { pdfAmounts, quoteStatusLabel } from "@/lib/maintenance/rules";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { DecideQuoteForm, QuoteForm, ReleaseQuoteForm } from "../../forms";

import { amounts, fr, PdfGap, type Panne } from "./panne-commun";

type Droits = { canManage: boolean; canApprove: boolean };

export function DevisPanne({
  data,
  facturee,
  today,
  canManage,
  canApprove,
}: { data: Panne; facturee: boolean; today: string } & Droits) {
  const { issue, quotes, validated } = data;
  const pending = quotes.filter((q) => q.status === "a_valider");
  return (
    <Card id="devis" className="min-w-0 scroll-mt-24" data-quotes>
      <CardTitle
        hint={
          validated
            ? `Validé : ${validated.repairer}`
            : pending.length && issue.status !== "resolu"
              ? "En attente de validation"
              : undefined
        }
      >
        Devis du réparateur
      </CardTitle>
      {!quotes.length && <p className="mb-3 text-sm text-muted">Aucun devis reçu.</p>}
      {quotes.length > 0 && (
        <ul className="mb-4 divide-y divide-border text-sm">
          {quotes.map((q) => (
            <LigneDevis
              key={q.id}
              q={q}
              reparee={issue.status === "resolu"}
              facturee={facturee}
              canManage={canManage}
              canApprove={canApprove}
            />
          ))}
        </ul>
      )}
      {canManage && issue.status !== "resolu" && !validated && (
        <AddFold label={quotes.length ? "Ajouter un autre devis" : "Ajouter le devis du réparateur"}>
          <QuoteForm issueId={issue.id} today={today} defaultRepairer={quotes[0]?.repairer ?? null} />
        </AddFold>
      )}
    </Card>
  );
}

function LigneDevis({
  q,
  reparee,
  facturee,
  canManage,
  canApprove,
}: { q: Panne["quotes"][number]; reparee: boolean; facturee: boolean } & Droits) {
  return (
    <li className="py-3" data-quote={q.status}>
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{q.repairer}</span>
        {q.status === "a_valider" && reparee ? (
          <Badge tone="neutral">Sans suite, panne réparée</Badge>
        ) : (
          <Badge tone={q.status === "valide" ? "success" : q.status === "refuse" ? "danger" : "warning"}>
            {quoteStatusLabel(q.status)}
          </Badge>
        )}
        <span className="num">{amounts(q.amountHt, q.amountTtc)}</span>
      </p>
      <p className="text-xs text-muted">
        Reçu le {fr(q.receivedOn)}
        {q.quoteRef && ` · n° ${q.quoteRef}`}
        {q.note && ` · ${q.note}`}
        {q.hasDocument && (
          <>
            {" "}
            ·{" "}
            <a
              href={`/maintenance/document/devis/${q.id}`}
              target="_blank"
              rel="noopener"
              className="text-accent hover:underline"
            >
              voir le devis
            </a>
          </>
        )}
        {pdfAmounts(q, q.extracted) === "lus" && " · montants lus dans le PDF"}
      </p>
      <PdfGap kept={q} read={q.extracted} />
      {q.status !== "a_valider" && q.decidedAt && (
        <p className="text-xs text-muted">
          {quoteStatusLabel(q.status)} le {fmtDateTime(q.decidedAt)}
          {q.decidedBy && ` par ${q.decidedBy}`}
          {q.decisionNote && ` : ${q.decisionNote}`}
        </p>
      )}
      {q.status === "a_valider" && canApprove && !reparee && (
        <div className="mt-2">
          <DecideQuoteForm id={q.id} />
        </div>
      )}
      {q.status === "valide" && canApprove && !facturee && <ReleaseQuoteForm id={q.id} repaired={reparee} />}
      {q.status === "a_valider" && !canApprove && !reparee && (
        <>
          <p className="mt-1 text-xs text-muted">En attente de la direction.</p>
          {canManage && <ReleaseQuoteForm id={q.id} withdraw />}
        </>
      )}
    </li>
  );
}

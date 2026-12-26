/** Page Catégories Pennylane : factures qui ressemblent à un achat déjà saisi, et décisions prises. */
import { PhoneTable } from "@/components/ui/phone-table";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, CardTitle, buttonClass, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { decideMatchAction, undoMatchAction } from "./actions";
import { frDate, type Rapprochement } from "./categories-commun";

type AConfirmer = Rapprochement["toConfirm"][number];

export function FacturesAConfirmer({ review, canEdit }: { review: Rapprochement; canEdit: boolean }) {
  return (
    <Card className="mt-6" data-section="pennylane-to-confirm">
      <CardTitle hint="Ces factures Pennylane ressemblent à une facture déjà saisie dans ALTAIR, sans être identiques. Elles ne comptent pas tant que vous n'avez pas choisi, pour ne jamais compter deux fois.">
        Factures à confirmer ({review.toConfirm.length})
      </CardTitle>
      {review.toConfirm.length === 0 ? (
        <p className="text-sm text-muted">Aucune facture à trancher.</p>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable className={tableClass}>
            <thead>
              <tr>
                <th scope="col">Pennylane</th>
                <th scope="col">Achat ALTAIR qui lui ressemble</th>
                <th scope="col">Décision</th>
              </tr>
            </thead>
            <tbody>{review.toConfirm.map((t) => ligneAConfirmer(t, canEdit))}</tbody>
          </PhoneTable>
        </div>
      )}
      {review.decided.length > 0 && (
        <DecisionsPrises decided={review.decided} total={review.decidedCount} canEdit={canEdit} />
      )}
    </Card>
  );
}

/** Une ligne du tableau. Une fonction, pas un composant : `PhoneTable` lit directement ses lignes et ses cellules. */
function ligneAConfirmer(t: AConfirmer, canEdit: boolean) {
  return (
    <tr key={t.recordId} data-to-confirm={t.recordId} className="align-top">
      <td className="text-sm">
        {t.staleDecision && (
          <span className="mb-1 block text-xs font-semibold text-warning">
            Décision précédente caduque : une livraison couverte a disparu d&apos;ALTAIR.
          </span>
        )}
        {t.supplier ?? "—"} · {t.number ?? "sans numéro"}
        <span className="block text-xs text-muted">
          {frDate(t.date)} · <span className="num">{formatEUR(Money.of(t.amountHt))}</span> HT
        </span>
      </td>
      {t.statement ? celluleReleve(t.recordId, t.statement) : celluleAchat(t.altair)}
      <td>
        {canEdit ? (
          <Trancher t={t} />
        ) : (
          <span className="text-xs text-muted">À trancher par un membre qui gère le budget.</span>
        )}
      </td>
    </tr>
  );
}

function celluleReleve(recordId: string, statement: NonNullable<AConfirmer["statement"]>) {
  return (
    <td className="text-sm" data-statement={recordId}>
      Relevé : {statement.deliveries.length} livraisons saisies dans ALTAIR
      <ul className="mt-1 space-y-0.5 text-xs text-muted">
        {statement.deliveries.map((dl) => (
          <li key={dl.invoiceId}>
            {frDate(dl.date)} · {dl.number ?? "sans numéro"} ·{" "}
            <span className="num">{dl.totalHt ? formatEUR(Money.of(dl.totalHt)) : "Donnée manquante"}</span> HT
          </li>
        ))}
      </ul>
      <span className="mt-1 block text-xs">
        Total <span className="num">{formatEUR(Money.of(statement.totalHt))}</span> HT · écart avec la pièce{" "}
        <span className="num">{formatEUR(Money.of(statement.gapHt))}</span>
      </span>
    </td>
  );
}

function celluleAchat(altair: AConfirmer["altair"]) {
  return (
    <td className="text-sm">
      {altair.supplier ?? "—"} · {altair.number ?? "sans numéro"}
      <span className="block text-xs text-muted">
        {frDate(altair.date)} ·{" "}
        <span className="num">{altair.totalHt ? formatEUR(Money.of(altair.totalHt)) : "Donnée manquante"}</span> HT
      </span>
    </td>
  );
}

function Trancher({ t }: { t: AConfirmer }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionForm
        action={decideMatchAction}
        hidden={{
          recordId: t.recordId,
          purchaseInvoiceId: t.altair.invoiceId,
          decision: "same",
          coveredInvoiceIds: t.statement ? t.statement.deliveries.map((dl) => dl.invoiceId).join(",") : "",
        }}
        submit={t.statement ? "Même marchandise que ces livraisons" : "Même pièce"}
        pending="…"
        buttonClass={buttonClass("secondary", "sm")}
      />
      <ActionForm
        action={decideMatchAction}
        hidden={{
          recordId: t.recordId,
          purchaseInvoiceId: t.altair.invoiceId,
          decision: "distinct",
        }}
        submit="Pièce distincte, à compter"
        pending="…"
        buttonClass={buttonClass("secondary", "sm")}
      />
    </div>
  );
}

function DecisionsPrises({
  decided,
  total,
  canEdit,
}: {
  decided: Rapprochement["decided"];
  total: number;
  canEdit: boolean;
}) {
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-semibold text-accent">
        Décisions déjà prises ({total > decided.length ? `les ${decided.length} dernières sur ${total}` : total})
      </summary>
      <ul className="mt-2 space-y-2 text-sm">
        {decided.map((d) => (
          <li key={d.recordId} className="flex flex-wrap items-center gap-2">
            <Badge tone={d.decision === "same" ? "neutral" : "accent"}>
              {d.decision === "same" ? "Même pièce" : "Pièce distincte"}
            </Badge>
            {d.stale && <Badge tone="warning">Caduque : une livraison couverte a disparu, à trancher de nouveau</Badge>}
            <span>
              {d.supplier ?? "—"} · {d.number ?? "sans numéro"}
              {d.date ? ` · ${frDate(d.date)}` : ""} ↔ ALTAIR{" "}
              {d.coveredCount > 1 ? `${d.coveredCount} livraisons (relevé)` : (d.altairNumber ?? "sans numéro")}
            </span>
            <span className="text-xs text-muted">
              {d.decidedBy ?? "Compte supprimé"}, le{" "}
              {d.decidedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
            </span>
            {canEdit && (
              <ActionForm
                action={undoMatchAction}
                hidden={{ recordId: d.recordId }}
                submit="Annuler"
                pending="…"
                buttonClass="text-xs font-semibold text-danger hover:underline"
                className="inline"
              />
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

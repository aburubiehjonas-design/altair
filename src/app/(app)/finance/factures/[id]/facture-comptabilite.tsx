import { LuDehors } from "@/components/ui/lu-dehors";
import { ConfirmForm } from "@/components/finance/confirm-form";
import { FormPending } from "@/components/ui/form-pending";
import { KeptSelect } from "@/components/ui/kept-select";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { Money, formatEUR } from "@/lib/finance";
import type { pennylaneCategories } from "@/lib/services/finance/pennylane-lists";
import { categoryAction, matchAction, unmatchAction, validateAction } from "./actions";
import { Line, btn, day, primary, type InvoiceDetail } from "./facture-commun";

const ACCOUNTING: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  complete: { label: "Validée", tone: "success" },
  entry: { label: "À valider", tone: "warning" },
  validation_needed: { label: "À valider", tone: "warning" },
  draft: { label: "Brouillon", tone: "neutral" },
  archived: { label: "Archivée", tone: "neutral" },
};

/** Paiements de la banque : déjà rapprochés, puis proposés. Un ancien rapprochement se défait même sur une facture annulée. */
export function InvoiceBankCard({ d, write, canWrite }: { d: InvoiceDetail; write: boolean; canWrite: boolean }) {
  const r = d.record;
  const hidden = <input type="hidden" name="id" value={r.id} />;
  return (
    <Card data-section="invoice-bank">
      <CardTitle>Paiement en banque</CardTitle>
      {d.matched.map((t) => (
        <div
          key={t.externalId}
          className="flex items-center justify-between gap-3 py-1.5 text-sm"
          data-matched={t.externalId}
        >
          <div className="min-w-0">
            <p className="truncate font-medium text-fg">{t.label ?? "Paiement"}</p>
            <p className="text-xs text-success">
              Rapproché · {day(t.date)}
              {t.amount ? ` · ${formatEUR(Money.of(t.amount.replace(/^-/, "")))}` : ""}
            </p>
          </div>
          {canWrite && (
            <ConfirmForm
              action={unmatchAction}
              message="Ce paiement ne sera plus rapproché de la facture dans Pennylane."
              confirmLabel="Défaire"
              danger
            >
              {hidden}
              <input type="hidden" name="transaction" value={t.externalId} />
              <button className={btn}>Défaire</button>
            </ConfirmForm>
          )}
        </div>
      ))}
      {d.candidates.length
        ? d.candidates.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-3 border-t border-border/70 py-2 text-sm first:border-0"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-fg">{t.label ?? "Paiement"}</p>
                <p className="text-xs text-muted">
                  {day(t.date)} · {formatEUR(Money.of(t.amount))}
                  {t.exact ? "" : " (montant proche)"}
                </p>
              </div>
              {write && (
                <ConfirmForm
                  action={matchAction}
                  message={`Ce paiement de ${formatEUR(Money.of(t.amount))} sera rapproché de la facture dans Pennylane.`}
                  confirmLabel="Rapprocher"
                >
                  {hidden}
                  <input type="hidden" name="transaction" value={t.id} />
                  <button className={btn}>Rapprocher</button>
                </ConfirmForm>
              )}
            </div>
          ))
        : !d.matched.length && <p className="text-sm text-muted">Aucun paiement trouvé en banque.</p>}
    </Card>
  );
}

/** Catégorie et validation de la comptabilité. */
export function InvoiceAccountingCard({
  d,
  write,
  cats,
}: {
  d: InvoiceDetail;
  write: boolean;
  /** Lues chez Pennylane : la fiche s'affiche sans les attendre (C10-186). */
  cats: ReturnType<typeof pennylaneCategories> | null;
}) {
  const r = d.record;
  const hidden = <input type="hidden" name="id" value={r.id} />;
  const acc = d.accountingStatus ? (ACCOUNTING[d.accountingStatus] ?? null) : null;
  return (
    <Card data-section="invoice-accounting">
      <CardTitle>Comptabilité</CardTitle>
      <Line label="Catégorie">{d.categories.length ? d.categories.map((c) => c.label).join(", ") : "Aucune"}</Line>
      {acc && (
        <Line label="État">
          <Badge tone={acc.tone}>{acc.label}</Badge>
        </Line>
      )}
      {write && cats && <LuDehors chez="Pennylane" partie={() => Categories({ d, cats })} />}
      {write && d.accountingStatus !== "complete" && d.accountingStatus !== "archived" && (
        <ConfirmForm
          action={validateAction}
          className="mt-2"
          message="La comptabilité de la facture sera validée dans Pennylane : le comptable la verra comme vérifiée."
          confirmLabel="Valider"
        >
          {hidden}
          <button className={primary}>Valider la comptabilité</button>
        </ConfirmForm>
      )}
    </Card>
  );
}

async function Categories({ d, cats: lues }: { d: InvoiceDetail; cats: ReturnType<typeof pennylaneCategories> }) {
  const cats = await lues;
  if (!cats?.length) return null;
  return (
    <CategoryForm split={d.categories.length > 1}>
      <input type="hidden" name="id" value={d.record.id} />
      <KeptSelect
        name="category"
        aria-label="Catégorie"
        defaultValue={d.categories[0]?.id ?? ""}
        className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm text-fg"
        required
      >
        <option value="" disabled>
          Choisir…
        </option>
        {cats.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </KeptSelect>
      <button className={btn}>Ranger</button>
    </CategoryForm>
  );
}

/** FI-07 : une facture ventilée par le comptable ne repasse sur une seule catégorie qu'après confirmation. */
function CategoryForm({ split, children }: { split: boolean; children: React.ReactNode }) {
  return split ? (
    <ConfirmForm
      action={categoryAction}
      className="mt-3 flex gap-2"
      message="Le comptable a ventilé cette facture sur plusieurs catégories. Elle sera rangée sur une seule."
      confirmLabel="Ranger sur une seule"
      danger
    >
      {children}
    </ConfirmForm>
  ) : (
    <form action={categoryAction} className="mt-3 flex gap-2">
      <FormPending />
      {children}
    </form>
  );
}

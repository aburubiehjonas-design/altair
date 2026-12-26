import { RestaurantFiche } from "@/components/ui/lien-ici";
import { KeptSelect } from "@/components/ui/kept-select";
import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { BANK_CATEGORIES, bankCategoryLabel } from "@/lib/bank/rules";
import { BankError } from "@/lib/services/finance/bank-commun";
import { getBankTransaction, matchSuggestions } from "@/lib/services/finance/bank-mouvements";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { matchAction, noteAction, ruleAction, unmatchAction } from "../../actions";

export const metadata: Metadata = { title: "Opération bancaire" };
const day = (iso: string) => iso.split("-").reverse().join("/");
const btn = "inline-flex h-11 items-center justify-center rounded-btn border px-4 text-sm font-semibold lg:h-10";

export default async function OperationPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("bank.view");
  const central = isCentralPurchasing(s.user);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const row = await getBankTransaction(s.ctx, id);
  if (!row) notFound();
  const t = row.t;
  const manage = hasPermission(s.ctx, "bank.manage");
  const neg = Money.of(t.amount).isNegative();
  const sugg =
    manage && !t.purchaseInvoiceId
      ? await matchSuggestions(s.ctx, id).catch((e) => {
          if (e instanceof BankError) return [];
          throw e;
        })
      : [];
  const keyword = t.label
    .replace(/[0-9/.:-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 3)
    .join(" ");
  return (
    <>
      <RestaurantFiche id={t.establishmentId} />
      <PageHeader
        eyebrow="Finance"
        title={formatEUR(Money.of(t.amount))}
        meta={`${day(t.bookingDate)} · ${row.account}`}
        actions={
          <Link
            href={`/banque/operations?e=${t.establishmentId}`}
            className={`${btn} border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
          >
            Toutes les opérations
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <h2 className="mb-2 text-lead font-semibold text-fg">Libellé de la banque</h2>
          <p className="mb-3 break-words text-sm">{t.label}</p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Date de valeur</dt>
              <dd>{t.valueDate ? day(t.valueDate) : "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Solde après opération (relevé)</dt>
              <dd>{t.balanceAfter ? formatEUR(Money.of(t.balanceAfter)) : "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Catégorie</dt>
              <dd>
                {bankCategoryLabel(t.category)} {t.categorySource === "rule" && <Badge tone="neutral">règle</Badge>}
                {t.categorySource === "match" && <Badge tone="success">rapprochement</Badge>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Facture</dt>
              <dd>
                {t.purchaseInvoiceId ? (
                  <InvoiceLink id={t.purchaseInvoiceId} central={central}>
                    {row.supplier} · {row.invoiceNumber}
                  </InvoiceLink>
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
          {manage && (
            <ActionForm
              action={noteAction}
              hidden={{ id: t.id }}
              submit="Enregistrer"
              className="mt-4 space-y-3"
              buttonClass={`${btn} border-accent bg-accent text-white shadow-accent hover:bg-accent-strong`}
            >
              <div>
                <Label htmlFor="o-cat">Catégorie</Label>
                <KeptSelect
                  id="o-cat"
                  name="category"
                  defaultValue={t.category ?? ""}
                  disabled={!!t.purchaseInvoiceId}
                  className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10"
                >
                  <option value="">À classer</option>
                  {BANK_CATEGORIES.filter(
                    (c) => c.dir === "any" || c.dir === (neg ? "out" : "in") || c.code === t.category,
                  ).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </KeptSelect>
                {t.purchaseInvoiceId && (
                  <>
                    <input type="hidden" name="category" value="fournisseurs" />
                    <p className="mt-1 text-xs text-muted">
                      Fixée par la facture rapprochée. Pour la changer, retirez d&apos;abord le rapprochement.
                    </p>
                  </>
                )}
              </div>
              <div>
                <Label htmlFor="o-note">Note</Label>
                <Input id="o-note" name="note" maxLength={300} defaultValue={t.note ?? ""} />
              </div>
            </ActionForm>
          )}
        </Card>
        {manage && (
          <div className="space-y-4">
            <Card>
              <h2 className="mb-2 text-lead font-semibold text-fg">Rapprochement avec une facture fournisseur</h2>
              {t.purchaseInvoiceId ? (
                <ActionForm
                  action={unmatchAction}
                  hidden={{ id: t.id }}
                  submit="Retirer le rapprochement"
                  buttonClass={`${btn} border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                  confirm="Retirer le rapprochement ? La facture redeviendra à payer."
                />
              ) : sugg.length ? (
                <ul className="space-y-2">
                  {sugg.map((i) => (
                    <li
                      key={i.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-2/60 p-3 text-sm"
                    >
                      <span className="min-w-0 flex-1">
                        {i.supplier} · facture {i.invoiceNumber}
                        <span className="block text-xs text-muted">
                          du {day(i.invoiceDate)}
                          {i.dueDate ? `, échéance ${day(i.dueDate)}` : ""}
                        </span>
                      </span>
                      <Badge tone={i.score >= 80 ? "success" : "neutral"}>
                        {i.score >= 80 ? "très probable" : "même montant"}
                      </Badge>
                      <ActionForm
                        action={matchAction}
                        hidden={{ id: t.id, invoiceId: i.id }}
                        submit="Rapprocher"
                        className="space-y-1"
                        buttonClass={`${btn} border-accent/40 bg-accent-soft text-accent hover:border-accent`}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Aucune facture non payée de ce montant exact.</p>
              )}
            </Card>
            {!t.purchaseInvoiceId && (
              <Card>
                <h2 className="mb-2 text-lead font-semibold text-fg">Toujours classer ce libellé</h2>
                <ActionForm
                  action={ruleAction}
                  hidden={{ direction: neg ? "out" : "in", apply: "1" }}
                  submit="Créer la règle"
                  buttonClass={`${btn} border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                >
                  <div>
                    <Label htmlFor="r-kw" required>
                      Mot du libellé
                    </Label>
                    <Input id="r-kw" name="keyword" required minLength={2} maxLength={60} defaultValue={keyword} />
                  </div>
                  <div>
                    <Label htmlFor="r-cat" required>
                      Catégorie
                    </Label>
                    <KeptSelect
                      id="r-cat"
                      name="category"
                      required
                      defaultValue={t.category ?? ""}
                      className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10"
                    >
                      <option value="">—</option>
                      {BANK_CATEGORIES.filter((c) => c.dir === "any" || c.dir === (neg ? "out" : "in")).map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </KeptSelect>
                  </div>
                  <p className="text-xs text-muted">
                    Les opérations à classer qui contiennent ce mot seront classées aussi.
                  </p>
                </ActionForm>
              </Card>
            )}
          </div>
        )}
      </div>
    </>
  );
}

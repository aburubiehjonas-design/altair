import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { KeptSelect } from "@/components/ui/kept-select";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { ownKey } from "@/lib/web/params";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, Maximize2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { INVOICE_STATE_LABELS } from "@/lib/services/finance/invoice-board";
import { PAYMENT_DETAIL } from "@/lib/services/finance/payables";
import { invoiceDetail } from "@/lib/services/finance/invoice-detail";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { pennylaneCategories } from "@/lib/services/finance/pennylane-lists";
import { ConfirmForm } from "@/components/finance/confirm-form";
import {
  categoryAction,
  editAction,
  linkOrderAction,
  matchAction,
  payStatusAction,
  unmatchAction,
  validateAction,
} from "./actions";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Facture" };

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : "Donnée manquante");
const PAY: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  paid: { label: "Payée", tone: "success" },
  unpaid: { label: "À payer", tone: "warning" },
  partial: { label: "Payée en partie", tone: "warning" },
  unknown: { label: "Paiement inconnu", tone: "neutral" },
};
const ACCOUNTING: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  complete: { label: "Validée", tone: "success" },
  entry: { label: "À valider", tone: "warning" },
  validation_needed: { label: "À valider", tone: "warning" },
  draft: { label: "Brouillon", tone: "neutral" },
  archived: { label: "Archivée", tone: "neutral" },
};
/** Résultat d'un geste (codes fixes : aucun texte venu de l'adresse n'est affiché). */
const PL: Record<string, { ok: boolean; text: string }> = {
  deposee: { ok: true, text: "Facture déposée dans Pennylane." },
  deposee_non_reliee: {
    ok: false,
    text: "Facture déposée dans Pennylane, mais pas encore reliée au paiement : reliez-la depuis Banque › Opérations.",
  },
  modifiee: { ok: true, text: "Facture modifiée dans Pennylane." },
  payee: { ok: true, text: "Facture marquée payée dans Pennylane." },
  a_payer: { ok: true, text: "Facture remise à payer dans Pennylane." },
  rapprochee: { ok: true, text: "Paiement rapproché dans Pennylane." },
  defait: { ok: true, text: "Rapprochement défait dans Pennylane." },
  categorie: { ok: true, text: "Catégorie enregistrée dans Pennylane." },
  validee: { ok: true, text: "Comptabilité validée dans Pennylane." },
  commande_reliee: { ok: true, text: "Commande envoyée et reliée à la facture dans Pennylane." },
  deja_reliee: { ok: false, text: "Cette commande est déjà reliée dans Pennylane." },
  deja_envoyee: { ok: false, text: "Cette commande vient déjà d'être envoyée à Pennylane : rien n'a été renvoyé." },
  interrompu: {
    ok: false,
    text: "L'envoi précédent a été coupé : la commande est peut-être déjà chez Pennylane. Vérifiez là-bas avant de recommencer demain.",
  },
  tva: { ok: false, text: "Un produit de la commande n'a pas de TVA : choisissez-la dans le produit, puis réessayez." },
  adresse: { ok: false, text: "Adresse de l'établissement incomplète : complétez-la dans Structure, puis réessayez." },
  droit: {
    ok: false,
    text: "La clé d'accès Pennylane n'a pas ce droit : recréez-la en suivant la page Finance › Pennylane.",
  },
  refusee: { ok: false, text: "Pennylane refuse ce changement pour cette facture." },
  erreur: {
    ok: false,
    text: "Pennylane n'a pas répondu. Vérifiez dans Pennylane si le changement est passé avant de réessayer.",
  },
  non_confirme: { ok: false, text: "Geste non confirmé : rien n'a été changé dans Pennylane." },
  ventilee: {
    ok: false,
    text: "Facture ventilée par le comptable sur plusieurs catégories : confirmez pour la ranger sur une seule.",
  },
};
const btn =
  "h-10 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-fg hover:border-border-strong hover:bg-surface-2";
const primary = "h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong";

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium text-fg">{children}</span>
    </div>
  );
}

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const { id } = await params;
  const sp = await searchParams;
  const d = await invoiceDetail(s.ctx, id);
  if (!d) notFound();
  const r = d.record;
  const canWrite = hasPermission(s.ctx, "pennylane.write");
  const write = canWrite && !d.cancelled;
  const pay = PAY[r.paymentStatus] ?? PAY.unknown!;
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey]! : null;
  const file = `/finance/factures/${r.id}/fichier`;
  const hidden = <input type="hidden" name="id" value={r.id} />;
  const cats = write ? await pennylaneCategories(s.ctx, r.establishmentId).catch(logged("factures/[id]", null)) : null;
  const acc = d.accountingStatus ? (ACCOUNTING[d.accountingStatus] ?? null) : null;

  return (
    <>
      <RestaurantFiche id={r.establishmentId} />
      <PageHeader
        eyebrow="Finance › Factures"
        title={r.thirdParty ?? "Fournisseur inconnu"}
        meta={`${r.number ? `N° ${r.number} · ` : ""}${day(r.date)} · ${eur(r.amount)} TTC`}
        actions={
          <LienIci href="/finance/factures" className={`${btn} inline-flex items-center gap-1.5`}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Factures
          </LienIci>
        }
      />
      {pl && (
        <div className="mb-4" aria-live="polite">
          <Alert tone={pl.ok ? "success" : "warning"} title={pl.text} />
        </div>
      )}
      {d.cancelled && (
        <div className="mb-4">
          <Alert tone="warning" title="Facture annulée ou retirée dans Pennylane : elle ne compte plus à payer." />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Card className="min-w-0 p-2" data-section="invoice-file">
          {d.hasFile ? (
            <>
              <div className="flex justify-end gap-2 px-2 pb-2">
                <a href={file} target="_blank" rel="noopener" className={`${btn} inline-flex items-center gap-1.5`}>
                  <Maximize2 className="h-4 w-4" aria-hidden />
                  Plein écran
                </a>
                <a href={`${file}?dl=1`} className={`${btn} inline-flex items-center gap-1.5`}>
                  <Download className="h-4 w-4" aria-hidden />
                  Télécharger
                </a>
              </div>
              <iframe
                src={file}
                title={`Facture ${r.number ?? ""}`}
                className="h-[78vh] w-full rounded-lg border-0 bg-surface-2"
              />
            </>
          ) : (
            <p className="p-8 text-center text-sm text-muted">Pas de fichier pour cette facture dans Pennylane.</p>
          )}
        </Card>

        <div className="space-y-4">
          <Card>
            <CardTitle>Facture</CardTitle>
            <Line label="Montant TTC">{eur(r.amount)}</Line>
            <Line label="Échéance">{day(d.deadline)}</Line>
            <Line label="Paiement">
              <Badge tone={pay.tone}>{pay.label}</Badge>
            </Line>
            {d.rawPaymentStatus && (
              <Line label="État dans Pennylane">
                {/* Code brut gardé lisible : un état inconnu d'ALTAIR se voit tel quel (v0.634.10). */}
                {PAYMENT_DETAIL[d.rawPaymentStatus] ?? d.rawPaymentStatus}
              </Line>
            )}
            {d.row && (
              <Line label="Contrôle">
                <Badge tone={d.row.state === "conforme" ? "success" : d.row.state === "ecart" ? "warning" : "neutral"}>
                  {INVOICE_STATE_LABELS[d.row.state]}
                </Badge>
              </Line>
            )}
            {d.row?.reason && d.row.state !== "conforme" && <p className="pt-1 text-xs text-muted">{d.row.reason}</p>}
            {write && (
              <div className="mt-3 flex flex-wrap gap-2">
                {r.paymentStatus !== "paid" && (
                  <ConfirmForm
                    action={payStatusAction}
                    message="La facture sera marquée payée dans Pennylane et sortira de « À payer »."
                    confirmLabel="Marquer payée"
                  >
                    {hidden}
                    <input type="hidden" name="status" value="paid" />
                    <button className={btn}>Payée</button>
                  </ConfirmForm>
                )}
                {(r.paymentStatus === "paid" || d.rawPaymentStatus === "to_be_processed") && (
                  <ConfirmForm
                    action={payStatusAction}
                    message="La facture repassera « à payer » dans Pennylane."
                    confirmLabel="Remettre à payer"
                  >
                    {hidden}
                    <input type="hidden" name="status" value="to_be_paid" />
                    <button className={btn}>À payer</button>
                  </ConfirmForm>
                )}
              </div>
            )}
          </Card>

          <Card data-section="invoice-order">
            <CardTitle>Commande</CardTitle>
            {d.row?.order ? (
              <>
                <Line label="Bon">
                  <Link href={`/achats/commandes/${d.row.order.id}`} className="text-accent hover:underline">
                    {d.row.order.number ?? "Commande"}
                  </Link>
                </Line>
                <Line label="Livrée le">{day(d.row.order.date)}</Line>
                <Line label="Commandé HT">{formatEUR(d.row.order.orderedHt)}</Line>
                {d.purchaseRequestId ? (
                  <p className="mt-2 text-sm font-medium text-success">Reliée dans Pennylane</p>
                ) : (
                  write && (
                    <ConfirmForm
                      action={linkOrderAction}
                      className="mt-3"
                      message="Le bon de commande sera envoyé dans Pennylane et relié à cette facture."
                      confirmLabel="Relier"
                    >
                      {hidden}
                      <input type="hidden" name="order" value={d.row.order.id} />
                      <button className={primary}>Relier dans Pennylane</button>
                      <p className="mt-1.5 text-xs text-muted">
                        Le bon de commande part dans Pennylane, relié à la facture.
                      </p>
                    </ConfirmForm>
                  )
                )}
              </>
            ) : (
              <p className="text-sm text-muted">Aucune commande trouvée pour cette facture.</p>
            )}
          </Card>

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
                  <p className="text-xs text-success">Rapproché · {day(t.date)}</p>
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

          <Card data-section="invoice-accounting">
            <CardTitle>Comptabilité</CardTitle>
            <Line label="Catégorie">
              {d.categories.length ? d.categories.map((c) => c.label).join(", ") : "Aucune"}
            </Line>
            {acc && (
              <Line label="État">
                <Badge tone={acc.tone}>{acc.label}</Badge>
              </Line>
            )}
            {write && cats && cats.length > 0 && (
              <CategoryForm split={d.categories.length > 1}>
                {hidden}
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
            )}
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

          {write && (
            <Card>
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-fg">Modifier la facture</summary>
                <form action={editAction} className="mt-3 space-y-3">
                  <FormPending />
                  {hidden}
                  <div>
                    <Label htmlFor="f-number">Numéro</Label>
                    <Input id="f-number" name="number" defaultValue={r.number ?? ""} required maxLength={100} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="f-date">Date</Label>
                      <Input id="f-date" name="date" type="date" defaultValue={r.date ?? ""} required />
                    </div>
                    <div>
                      <Label htmlFor="f-deadline">Échéance</Label>
                      <Input id="f-deadline" name="deadline" type="date" defaultValue={d.deadline ?? ""} />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="f-label">Libellé</Label>
                    <Input id="f-label" name="label" defaultValue={r.label ?? ""} maxLength={2000} />
                  </div>
                  <button className={primary}>Enregistrer dans Pennylane</button>
                </form>
              </details>
            </Card>
          )}
        </div>
      </div>
    </>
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
      {children}
    </form>
  );
}

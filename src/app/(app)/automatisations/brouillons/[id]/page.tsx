import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAnyPage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { D, Money, formatEUR } from "@/lib/finance";
import { DRAFT_KIND_LABEL, DRAFT_STATUS_LABEL, type DraftKind } from "@/lib/automations/rules";
import { AutomationError } from "@/lib/automations/errors";
import { creditReasonLabel } from "@/lib/services/finance/credit-requests";
import {
  getDraft,
  purchaseOrderTotal,
  type CreditPayload,
  type MaintenancePayload,
  type PurchaseOrderPayload,
} from "@/lib/services/steering/automation-drafts";
import { listSuppliers } from "@/lib/services/purchasing/purchases";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { discardDraftAction, validateDraftAction } from "../actions";
import { CopyText } from "../copy-text";
import { formatPhone } from "@/lib/contact";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Brouillon" };
const btn =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const MISSING = "Donnée manquante";
const qty = (v: string | null | undefined) =>
  v === null || v === undefined ? MISSING : new D(v).toDecimalPlaces(4).toString().replace(".", ",");
const field = (v: string | null | undefined) =>
  v === null || v === undefined ? "" : new D(v).toDecimalPlaces(6).toString().replace(".", ",");
const STOCK_STATUS: Record<string, string> = {
  ok: "au-dessus du minimum",
  sous_minimum: "sous le minimum",
  rupture: "rupture",
  inconnu: MISSING,
};

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAnyPage(["purchases.manage", "maintenance.manage"]);
  const { id } = await params;
  let r: Awaited<ReturnType<typeof getDraft>>;
  try {
    r = await getDraft(s.ctx, id);
  } catch (e) {
    if (e instanceof AutomationError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const d = r.draft;
  const kind = d.kind as DraftKind;
  const pending = d.status === "pending";
  const header = (
    <PageHeader
      eyebrow={`Brouillon · ${DRAFT_KIND_LABEL[kind]}`}
      title={d.title}
      description={`${r.establishmentName} · préparé par la règle « ${d.ruleName} » le ${stamp(d.createdAt)}. Rien n'est commandé, envoyé ni payé avant validation.`}
      actions={
        <Link href="/automatisations/brouillons" className={btn}>
          Tous les brouillons
        </Link>
      }
    />
  );
  const decided = !pending && (
    <Alert
      tone={d.status === "validated" ? "success" : "info"}
      title={`${DRAFT_STATUS_LABEL[d.status] ?? d.status}${d.decidedAt ? ` le ${stamp(d.decidedAt)}` : ""}${r.decidedByName ? ` par ${r.decidedByName}` : ""}`}
    >
      {d.discardReason ? `Motif : ${d.discardReason}` : null}
      {d.status === "validated" && d.resultEntityType === "purchase_order" && (
        <Link className="text-accent underline" href={`/achats/commandes/${d.resultEntityId}`}>
          Ouvrir le bon de commande
        </Link>
      )}
      {d.status === "validated" && d.resultEntityType === "credit_request" && (
        <Link className="text-accent underline" href={`/achats/avoirs/${d.resultEntityId}`}>
          Ouvrir la demande d&apos;avoir
        </Link>
      )}
      {d.status === "validated" && d.resultEntityType === "maintenance_issue"
        ? "Panne prise en charge (si elle était encore « Signalée »). ALTAIR n'envoie rien : envoyez la demande au prestataire vous-même (texte ci-dessous)."
        : null}
      {d.status === "validated" && d.resultEntityType === "equipment"
        ? "Rien n'est modifié dans la maintenance et ALTAIR n'envoie rien : envoyez la demande au prestataire vous-même (texte ci-dessous)."
        : null}
      {d.status === "expired"
        ? "Resté plus de 14 jours sans décision : la situation a pu changer, rien n'a été créé."
        : null}
    </Alert>
  );
  const discard = pending && (
    <Card className="min-w-0">
      <CardTitle hint="Le brouillon reste dans l'historique ; la même situation ne sera pas reproposée.">
        Écarter
      </CardTitle>
      <ActionForm
        action={discardDraftAction}
        hidden={{ id: d.id }}
        submit="Écarter ce brouillon"
        confirm="Écarter ce brouillon ?"
        buttonClass={`${btn} text-danger`}
      >
        <div className="min-w-0">
          <Label htmlFor="discard-reason" required>
            Motif
          </Label>
          <Input
            id="discard-reason"
            name="reason"
            required
            minLength={3}
            maxLength={500}
            placeholder="Ex. déjà commandé par téléphone"
          />
        </div>
      </ActionForm>
    </Card>
  );

  if (kind === "purchase_order") {
    const p = d.payload as unknown as PurchaseOrderPayload;
    const suppliers = pending && hasPermission(s.ctx, "purchases.view") ? await listSuppliers(s.ctx) : [];
    const total = purchaseOrderTotal(p.lines);
    return (
      <>
        {header}
        <div className="space-y-4">
          {decided}
          <Card className="min-w-0">
            <CardTitle hint="Quantité en colis si le produit a un conditionnement, sinon en unité de stock ; prix HT par unité de stock. 0 retire la ligne.">
              Lignes proposées
            </CardTitle>
            <ActionForm
              action={validateDraftAction}
              hidden={{ id: d.id, lineCount: String(p.lines.length) }}
              submit="Valider : créer le bon de commande en brouillon"
              pending="Création…"
              buttonClass={pending ? primary : "hidden"}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <Label htmlFor="po-supplier" required>
                    Fournisseur
                  </Label>
                  {pending ? (
                    <Select
                      id="po-supplier"
                      name="supplierId"
                      defaultValue={p.supplierId ?? ""}
                      required
                      className="h-11 w-full lg:h-9"
                    >
                      <option value="">Fournisseur à choisir</option>
                      {suppliers.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <p className="text-sm">{p.supplierName ?? "Fournisseur à choisir"}</p>
                  )}
                </div>
                <div className="min-w-0">
                  <Label htmlFor="po-date" required>
                    Livraison souhaitée
                  </Label>
                  <Input
                    id="po-date"
                    name="expectedDate"
                    type="date"
                    defaultValue={p.expectedDate}
                    disabled={!pending}
                    required
                    className="h-11 w-full lg:h-9"
                  />
                </div>
              </div>
              <ul className="divide-y divide-border">
                {p.lines.map((l, i) => {
                  const live = r.live?.get(l.itemId);
                  return (
                    <li key={l.itemId} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[1fr_9rem_9rem]">
                      <input type="hidden" name={`line-${i}-item`} value={l.itemId} />
                      <div className="min-w-0">
                        <p className="break-words font-medium">{l.name}</p>
                        <p className="text-xs text-muted">
                          À la préparation : {qty(l.stock)} {l.unit} · minimum {qty(l.minStock)} · cible{" "}
                          {qty(l.targetStock)}
                        </p>
                        {live && (
                          <p className="text-xs text-muted">
                            Situation actuelle : {qty(live.stock)} {l.unit} ({STOCK_STATUS[live.status] ?? live.status})
                          </p>
                        )}
                        <p className="text-xs text-muted">
                          Prix :{" "}
                          {l.unitPriceHt
                            ? `${field(l.unitPriceHt)} € HT / ${l.unit}${l.priceSource ? ` (${l.priceSource})` : ""}`
                            : MISSING}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <Label htmlFor={`l${i}-a`}>
                          {l.packSize
                            ? `${l.packLabel ?? "Colis"} de ${qty(l.packSize)} ${l.unit}`
                            : `Quantité (${l.unit})`}
                        </Label>
                        <Input
                          id={`l${i}-a`}
                          name={`line-${i}-amount`}
                          inputMode="decimal"
                          defaultValue={field(l.amount)}
                          placeholder={MISSING}
                          disabled={!pending}
                          className="h-11 w-full lg:h-9"
                        />
                      </div>
                      <div className="min-w-0">
                        <Label htmlFor={`l${i}-p`}>Prix unitaire HT (€)</Label>
                        <Input
                          id={`l${i}-p`}
                          name={`line-${i}-price`}
                          inputMode="decimal"
                          defaultValue={field(l.unitPriceHt)}
                          placeholder={MISSING}
                          disabled={!pending}
                          className="h-11 w-full lg:h-9"
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="text-sm">
                Total estimé : <strong>{total ? `${formatEUR(total)} HT` : MISSING}</strong>{" "}
                <span className="text-xs text-muted">(hors frais de livraison, recalculés à la création)</span>
              </p>
              {pending && (
                <div className="min-w-0">
                  <Label htmlFor="po-comment">Commentaire</Label>
                  <Input
                    id="po-comment"
                    name="comment"
                    maxLength={1000}
                    placeholder={`Préparé par l'automatisation « ${d.ruleName} »`}
                  />
                </div>
              )}
              {pending && (
                <p className="text-xs text-muted">
                  La commande n&apos;est pas envoyée au fournisseur : vous l&apos;enverrez depuis la commande.
                </p>
              )}
            </ActionForm>
          </Card>
          {discard}
        </div>
      </>
    );
  }

  if (kind === "credit_request") {
    const p = d.payload as unknown as CreditPayload;
    const total = Money.sum(p.lines.map((l) => Money.of(new D(l.quantity).times(l.unitPriceHt)).round()));
    return (
      <>
        {header}
        <div className="space-y-4">
          {decided}
          <Card className="min-w-0">
            <CardTitle
              hint={
                <>
                  Fournisseur : {p.supplierName} ·{" "}
                  <Link className="text-accent underline" href={`/achats/commandes/${p.purchaseOrderId}`}>
                    commande {p.orderNumber ?? ""}
                  </Link>
                  {p.invoiceIds.length
                    ? ` · ${pluriel(p.invoiceIds.length, "facture liée")}`
                    : " · aucune facture liée"}
                </>
              }
            >
              Lignes proposées
            </CardTitle>
            <ActionForm
              action={validateDraftAction}
              hidden={{ id: d.id, creditCount: String(p.lines.length) }}
              submit="Valider : créer la demande d'avoir (à envoyer)"
              pending="Création…"
              buttonClass={pending ? primary : "hidden"}
            >
              <ul className="divide-y divide-border">
                {p.lines.map((l, i) => (
                  <li key={i} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[1fr_9rem_9rem]">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{l.label}</p>
                      <p className="text-xs text-muted">
                        {creditReasonLabel(l.reason)}
                        {l.note ? ` · ${l.note}` : ""}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor={`c${i}-q`}>{`Quantité (${l.unit})`}</Label>
                      <Input
                        id={`c${i}-q`}
                        name={`credit-${i}-quantity`}
                        inputMode="decimal"
                        defaultValue={field(l.quantity)}
                        disabled={!pending}
                        className="h-11 w-full lg:h-9"
                      />
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor={`c${i}-p`}>Prix unitaire HT (€)</Label>
                      <Input
                        id={`c${i}-p`}
                        name={`credit-${i}-price`}
                        inputMode="decimal"
                        defaultValue={field(l.unitPriceHt)}
                        disabled={!pending}
                        className="h-11 w-full lg:h-9"
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-sm">
                Total demandé (préparation) : <strong>{formatEUR(total)} HT</strong>
              </p>
              {pending && (
                <div className="min-w-0">
                  <Label htmlFor="cr-comment">Commentaire</Label>
                  <Input
                    id="cr-comment"
                    name="comment"
                    maxLength={1000}
                    placeholder={`Préparé par l'automatisation « ${d.ruleName} »`}
                  />
                </div>
              )}
              {pending && hasPermission(s.ctx, "stock.manage") && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" name="removeFromStock" className="h-4 w-4" />
                  Retirer du stock la marchandise rendue (non coché par défaut)
                </label>
              )}
              {pending && (
                <p className="text-xs text-muted">
                  La demande est créée « À envoyer » : rien n&apos;est envoyé au fournisseur, vous l&apos;enverrez
                  depuis la demande.
                </p>
              )}
            </ActionForm>
          </Card>
          {discard}
        </div>
      </>
    );
  }

  const p = d.payload as unknown as MaintenancePayload;
  const tel = p.servicePhone ? p.servicePhone.replace(/[^\d+]/g, "") : "";
  const mailto = `mailto:?subject=${encodeURIComponent(`Demande d'intervention : ${p.equipmentName}`)}&body=${encodeURIComponent(p.text)}`;
  return (
    <>
      {header}
      <div className="space-y-4">
        {decided}
        <Card className="min-w-0">
          <CardTitle hint="Texte préparé : ALTAIR ne l'envoie pas, copiez-le ou ouvrez votre messagerie.">
            Demande d&apos;intervention
          </CardTitle>
          <pre className="whitespace-pre-wrap break-words rounded-xl border border-border bg-surface-2/60 p-4 text-sm">
            {p.text}
          </pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyText text={p.text} />
            <a href={mailto} className={btn}>
              Ouvrir dans ma messagerie
            </a>
            {tel ? (
              <a href={`tel:${tel}`} className={btn}>
                Appeler {p.servicePartner ?? "le prestataire"} ({formatPhone(p.servicePhone)})
              </a>
            ) : (
              <span className="text-sm text-muted">Téléphone du prestataire : {MISSING}</span>
            )}
          </div>
          <p className="mt-2 text-xs text-muted">
            Prestataire : {p.servicePartner ?? MISSING} ·{" "}
            <Link className="text-accent underline" href={`/maintenance?e=${d.establishmentId}`}>
              Maintenance
            </Link>{" "}
            <Badge tone="neutral">{p.issueId ? "Panne" : "Entretien dépassé"}</Badge>
          </p>
          {pending && (
            <ActionForm
              action={validateDraftAction}
              hidden={{ id: d.id }}
              submit="Valider : prise en charge"
              pending="Validation…"
              buttonClass={`${primary} mt-3`}
            >
              <p className="text-xs text-muted">
                {p.issueId
                  ? "La panne passe « Prise en charge » si elle est encore « Signalée »."
                  : "Rien n'est modifié dans la maintenance : l'intervention se saisit une fois faite."}{" "}
                Vous envoyez la demande vous-même.
              </p>
            </ActionForm>
          )}
        </Card>
        {discard}
      </div>
    </>
  );
}

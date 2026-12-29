import { PRICE_TO_CONFIRM, isUnpriced } from "@/lib/purchasing/unpriced-note";
import { LienIci } from "@/components/ui/lien-ici";
import { AskForm } from "@/components/ui/ask-form";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { FormPending } from "@/components/ui/form-pending";
import { GAP_LABELS, formatEUR, formatQuantity, formatUnitPrice, type DocumentMatch } from "@/lib/finance";
import { Badge, Button, CardTitle, tableClass } from "@/components/ui/primitives";
import type { deliveryNoteControl } from "@/lib/services/purchasing/supplier-control";
import type { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control-factures";
import { gapSummary } from "@/lib/services/purchasing/supplier-control";
import { invoiceGapsAcknowledged, noteGapsAcknowledged } from "@/lib/services/purchasing/supplier-control-ecarts";
import { DeliveryNoteForm } from "../order-forms";
import { acknowledgeSupplierGapsAction, removeDeliveryNoteScanAction } from "../actions";

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const signed = (n: { isZero(): boolean; isNegative(): boolean }, s: string) =>
  n.isZero() ? s : `${n.isNegative() ? "" : "+"}${s}`;

/** Tableau ligne à ligne : attendu, document, écart. */
function MatchTable({ m, docLabel, expectedLabel }: { m: DocumentMatch; docLabel: string; expectedLabel: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={`${tableClass} ${PHONE_CARDS}`}>
        <thead>
          <tr>
            <th>Produit</th>
            <th className="text-right">{expectedLabel}</th>
            <th className="text-right">{docLabel}</th>
            <th className="text-right">Prix attendu</th>
            <th className="text-right">Prix {docLabel.toLowerCase()}</th>
            <th className="text-right">Incidence HT</th>
            <th>État</th>
          </tr>
        </thead>
        <tbody>
          {m.lines.map((l, i) => (
            <tr
              key={l.expected?.lineId ?? `x${i}`}
              data-gap={l.gaps.join(" ") || "ok"}
              className={l.gaps.some((g) => g !== "a_verifier") ? "bg-warning/8" : ""}
            >
              <td>
                {l.expected?.name ?? <span className="italic">{l.doc?.label}</span>}
                {l.expected && l.doc && l.doc.label !== l.expected.name && (
                  <span className="block text-xs text-muted">lu : {l.doc.label}</span>
                )}
              </td>
              <td data-label={expectedLabel} className="num text-right">
                {l.expected ? unitCount(l.expected.quantity, l.expected.unit) : "—"}
              </td>
              <td
                data-label={docLabel}
                className={`num text-right ${l.gaps.includes("quantite") || l.gaps.includes("manquant") ? "font-semibold text-warning" : ""}`}
              >
                <div className="min-w-0 max-md:text-right">
                  {!l.doc ? (
                    "absent"
                  ) : l.docQuantity === null ? (
                    <span
                      data-manque="Le document du fournisseur ne donne pas cette quantité."
                      className="text-xs text-muted"
                    >
                      Donnée manquante
                    </span>
                  ) : (
                    <>
                      {unitCount(l.docQuantity, l.expected?.unit ?? l.doc.unit)}
                      {l.doc.quantity &&
                      (l.doc.unit || !l.docQuantity.eq(l.doc.quantity)) &&
                      l.doc.unit !== l.expected?.unit ? (
                        <span className="block text-xs font-normal text-muted" data-read-as>
                          lu : {formatQuantity(l.doc.quantity)} {l.doc.unit ?? ""}
                        </span>
                      ) : null}
                    </>
                  )}
                </div>
              </td>
              <td data-label="Prix attendu" className="num text-right">
                {!l.expected
                  ? "—"
                  : isUnpriced(l.expected.unitPriceHt)
                    ? PRICE_TO_CONFIRM
                    : formatUnitPrice(l.expected.unitPriceHt)}
              </td>
              <td
                data-label={`Prix ${docLabel.toLowerCase()}`}
                className={`num text-right ${l.gaps.includes("prix") ? "font-semibold text-warning" : ""}`}
              >
                <div className="min-w-0 max-md:text-right">
                  {l.docUnitPrice === null ? (
                    l.doc && !l.docQuantity?.isZero() ? (
                      <span
                        data-manque="Le document du fournisseur ne donne pas ce prix."
                        className="text-xs text-muted"
                      >
                        Donnée manquante
                      </span>
                    ) : (
                      "—"
                    )
                  ) : (
                    <>
                      {formatUnitPrice(l.docUnitPrice)}
                      {l.priceWithinTolerance && (
                        <span className="block text-xs text-muted" data-price-within-tolerance>
                          dans la tolérance
                        </span>
                      )}
                    </>
                  )}
                </div>
              </td>
              <td data-label="Incidence HT" className="num text-right">
                {l.impactHt === null ? "—" : signed(l.impactHt, formatEUR(l.impactHt))}
              </td>
              <td data-label="État">
                <div className="min-w-0 max-md:text-right">
                  {l.gaps.length ? (
                    <span className="flex flex-wrap gap-1">
                      {l.gaps.map((g) => (
                        <Badge key={g} tone={g === "a_verifier" ? "neutral" : "warning"}>
                          {GAP_LABELS[g]}
                        </Badge>
                      ))}
                    </span>
                  ) : (
                    <Badge tone="success">OK</Badge>
                  )}
                  {l.note && <span className="block text-xs text-muted">{l.note}</span>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const statusBadge = (m: DocumentMatch) => (
  <Badge tone={m.status === "ok" ? "success" : m.status === "ecart" ? "warning" : "neutral"}>
    {m.status === "ok"
      ? "Conforme"
      : m.status === "ecart"
        ? `${m.gapCount} écart${m.gapCount > 1 ? "s" : ""}`
        : "À vérifier"}
  </Badge>
);

/** Bon de livraison : lecture, écarts et lignes à vérifier. */
function BonDeLivraison({
  bl,
  notePages,
  orderId,
  canScan,
  pages,
}: {
  bl: Awaited<ReturnType<typeof deliveryNoteControl>>;
  notePages: { id: string; pdf: boolean }[];
  orderId: string;
  canScan: boolean;
  pages: string[];
}) {
  return (
    <div className="space-y-3">
      <CardTitle
        hint="Lu automatiquement, comparé à la commande au détail près"
        action={bl.match ? statusBadge(bl.match) : undefined}
      >
        Bon de livraison
      </CardTitle>
      {bl.scan && (
        <p className="text-xs text-muted">
          Lu le{" "}
          {bl.scan.createdAt.toLocaleString("fr-FR", {
            timeZone: "Europe/Paris",
            dateStyle: "short",
            timeStyle: "short",
          })}
          {bl.scan.extracted?.number ? ` · BL n° ${bl.scan.extracted.number}` : ""}
          {bl.scan.extracted?.date ? ` du ${day(bl.scan.extracted.date)}` : ""}
          {bl.scan.extracted?.engine === "ia" ? " · lu par l'IA" : " · lu sur le serveur ALTAIR (gratuit)"}
        </p>
      )}
      {notePages.length > 0 && (
        <div data-note-photos>
          <p className="mb-2 text-meta font-medium">
            {notePages.length > 1 ? "Touchez une page pour la voir en grand" : "Touchez le bon pour le voir en grand"}
          </p>
          <div className="flex flex-wrap gap-2">
            <PhotoViewer
              docs={notePages.map((x, i) => ({
                src: `/achats/commandes/${orderId}/bon-de-livraison?scan=${x.id}`,
                label: notePages.length > 1 ? `Bon de livraison, page ${i + 1}` : "Bon de livraison",
                pdf: x.pdf,
              }))}
              thumbClass="h-32 w-24"
            />
          </div>
        </div>
      )}
      {bl.scan?.extracted?.learned?.length ? (
        <p className="text-xs text-muted" data-learned-refs>
          Appris pour les prochains bons :{" "}
          {bl.scan.extracted.learned
            .map((l) => `${l.kind === "barcode" ? "code-barres" : "référence"} ${l.code} pour ${l.name}`)
            .join(" ; ")}
          .
        </p>
      ) : null}
      {bl.scan?.status === "echec" && <p className="text-sm text-danger">Lecture impossible : {bl.scan.error}</p>}
      {bl.match && (
        <>
          <p className="text-sm">{gapSummary(bl.match)}</p>
          <MatchTable m={bl.match} expectedLabel="Commandé" docLabel="Livré" />
        </>
      )}
      {!bl.scan && <p className="text-sm text-muted">Aucun bon de livraison lu pour cette commande.</p>}
      {canScan && bl.scan?.status === "lu" && <DeliveryNoteForm orderId={orderId} hasScan nextPage />}
      {canScan && <DeliveryNoteForm orderId={orderId} hasScan={!!bl.scan} />}
      {canScan && bl.scan && (
        <AskForm
          action={removeDeliveryNoteScanAction}
          data-remove-note
          confirmLabel="Retirer"
          message={
            pages.length > 1
              ? `Retirer la page ${pages.length} de ce bon ? Sa photo et ses lignes sont effacées, les pages précédentes restent.`
              : "Retirer ce bon de livraison ? Sa photo et les quantités lues sont effacées de la commande."
          }
        >
          <input type="hidden" name="id" value={orderId} />
          <input type="hidden" name="scan" value={bl.scan.id} />
          <Button type="submit" variant="ghost" size="sm" className="text-danger">
            {pages.length > 1 ? `Retirer la page ${pages.length}` : "Retirer ce bon de livraison"}
          </Button>
        </AskForm>
      )}
    </div>
  );
}

export function SupplierControlCard({
  orderId,
  canManage,
  canScan,
  bl,
  notePages,
  pl,
  order,
  connectLink = true,
}: {
  /** Faux sur une tablette Achats : pas de lien hors du module (v0.213). */
  connectLink?: boolean;
  orderId: string;
  canManage: boolean;
  canScan: boolean;
  order: { supplierGapsAckAt: Date | null; supplierGapsAckInvoice: string | null };
  bl: Awaited<ReturnType<typeof deliveryNoteControl>>;
  /** Photos ou PDF du bon affiché, dans l'ordre des pages. */
  notePages: { id: string; pdf: boolean }[];
  pl: Awaited<ReturnType<typeof pennylaneInvoiceControl>> | null;
}) {
  const noteGap = bl.match?.status === "ecart",
    invoiceGap = pl?.match?.status === "ecart";
  const anyGap = noteGap || invoiceGap;
  // Un document arrivé après « vus et traités » rouvre l'écart.
  const ackAt =
    (!noteGap || noteGapsAcknowledged(order, bl.scan)) &&
    (!invoiceGap || invoiceGapsAcknowledged(order, pl?.invoice ?? null))
      ? order.supplierGapsAckAt
      : null;
  const pages = bl.scan ? [...(bl.scan.extracted?.pages ?? []), bl.scan.id] : [];
  return (
    <section id="bon-de-livraison" className="scroll-mt-24 space-y-6" data-supplier-control>
      <BonDeLivraison bl={bl} notePages={notePages} orderId={orderId} canScan={canScan} pages={pages} />
      {pl && (
        <div className="space-y-3 border-t border-border pt-4">
          <CardTitle
            hint="Prix commandés et quantités reçues, ligne à ligne"
            action={pl.match ? statusBadge(pl.match) : undefined}
          >
            Facture Pennylane
          </CardTitle>
          {pl.state === "non_connecte" && (
            <p className="text-sm text-muted">
              Pennylane n&apos;est pas connecté pour cet établissement : dès qu&apos;il l&apos;est, la facture du
              fournisseur est retrouvée et comparée d&apos;elle-même.
              {connectLink && (
                <>
                  {" "}
                  <LienIci href="/banque/pennylane" className="text-accent underline">
                    Connecter Pennylane
                  </LienIci>
                </>
              )}
            </p>
          )}
          {pl.state === "aucune_facture" && (
            <p className="text-sm text-muted">
              Aucune facture de ce fournisseur trouvée dans Pennylane autour de la date de livraison (dernière lecture).
            </p>
          )}
          {pl.invoice && (
            <p className="text-xs text-muted">
              Facture {pl.invoice.number ?? "sans numéro"} du {day(pl.invoice.date)}
              {pl.invoice.thirdParty ? ` · ${pl.invoice.thirdParty}` : ""} · retrouvée par {pl.how}
            </p>
          )}
          {pl.state === "lignes_absentes" && (
            <p className="text-sm text-muted">
              Les lignes de cette facture n&apos;ont pas encore été lues dans Pennylane : elles le seront à la prochaine
              lecture.
            </p>
          )}
          {pl.match && (
            <>
              <p className="text-sm">{gapSummary(pl.match)}</p>
              <MatchTable m={pl.match} expectedLabel="Reçu" docLabel="Facturé" />
            </>
          )}
        </div>
      )}
      {anyGap && canManage && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          {ackAt ? (
            <p className="text-xs text-muted">
              Écarts marqués traités le {ackAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.
            </p>
          ) : (
            <form action={acknowledgeSupplierGapsAction}>
              <FormPending />
              <input type="hidden" name="id" value={orderId} />
              <Button type="submit" variant="secondary" size="sm">
                Écarts vus et traités
              </Button>
            </form>
          )}
          <p className="text-xs text-muted">
            Une demande d&apos;avoir reprend les manquants et les erreurs de quantité.
          </p>
        </div>
      )}
    </section>
  );
}

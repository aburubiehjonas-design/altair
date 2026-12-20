import { Img } from "@/components/ui/img";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Mail } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CREDIT_STATUS_LABELS,
  creditReasonLabel,
  creditRequestEmailText,
  getCreditRequest,
  listCreditPhotos,
  MAX_CREDIT_PHOTOS,
  type CreditStatus,
} from "@/lib/services/finance/credit-requests";
import { Money, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { CloseCreditForm, CreditPhotoForm } from "../credit-forms";
import { emailCreditAction, markCreditSentAction, removeCreditPhotoAction } from "../actions";
import { creditTone } from "../ui";
import { todayParis } from "@/lib/web/scope";

export const metadata: Metadata = { title: "Demande d'avoir" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function CreditRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const central = isCentralPurchasing(s.user);
  const { id } = await params;
  const { ok } = await searchParams;
  const data = await getCreditRequest(s.ctx, id);
  if (!data) notFound();
  const { req: r, supplier, lines, order, invoice, creditNote, gap } = data;
  const status = r.status as CreditStatus;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const open = status === "open" || status === "sent";
  const photos = await listCreditPhotos(s.ctx, id);
  const mail = creditRequestEmailText(data, s.org.name);
  const priceGaps = lines.some(({ line: l }) => l.expectedUnitPriceHt && l.deliveredUnitPriceHt);
  const sendable = !!(supplier.email || supplier.orderEmail);
  const mailto = supplier.email
    ? `mailto:${supplier.email}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`
    : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title={`Demande d'avoir ${r.number}`}
        meta={`${supplier.name} · ${data.establishmentName} · du ${day(r.requestDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={creditTone[status]}>{CREDIT_STATUS_LABELS[status]}</Badge>
            <Link href={`/achats/avoirs/${id}/imprimer`} className={buttonClass("secondary", "sm")}>
              Document imprimable
            </Link>
            {mailto && open && (
              <a href={mailto} className={buttonClass("secondary", "sm")}>
                <Mail className="h-4 w-4" /> E-mail au fournisseur
              </a>
            )}
            <Link href="/achats/avoirs" className="text-sm text-muted hover:text-fg">
              ← Demandes d&apos;avoir
            </Link>
          </div>
        }
      />
      {ok === "auto" && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`Écart à la livraison : demande ${r.number} créée automatiquement (${Money.of(r.totalHt).toFixed().replace(".", ",")} € HT).`}
          >
            Vérifiez les lignes puis envoyez-la au fournisseur d&apos;un clic.
          </Alert>
        </div>
      )}
      {ok === "envoyee" && (
        <div className="mb-4">
          <Alert tone="success" title={`Demande ${r.number} envoyée au fournisseur.`}>
            L&apos;e-mail part de la boîte d&apos;envoi du restaurant
            {photos.length ? ", avec la photo du bon de livraison" : ""}.
          </Alert>
        </div>
      )}
      {ok === "sans_boite" && (
        <div className="mb-4">
          <Alert tone="danger" title="Aucune boîte d'envoi active pour le restaurant.">
            Connectez-la dans Réglages, ou utilisez l&apos;e-mail prérempli.
          </Alert>
        </div>
      )}
      {(ok === "sans_adresse" || ok === "adresse_invalide") && (
        <div className="mb-4">
          <Alert tone="danger" title="Pas d'adresse e-mail valide sur la fiche du fournisseur.">
            Ajoutez-la sur sa fiche, ou utilisez le document imprimable.
          </Alert>
        </div>
      )}
      {ok === "erreur" && (
        <div className="mb-4">
          <Alert tone="danger" title="L'envoi n'a pas pu partir : rechargez la page et réessayez." />
        </div>
      )}
      {ok === "creee" && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={`Demande ${r.number} créée : ${Money.of(r.totalHt).toFixed().replace(".", ",")} € HT.`}
          >
            Transmettez-la au fournisseur (e-mail prérempli ou document imprimable), puis indiquez qu&apos;elle est
            envoyée.
          </Alert>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardTitle
            hint={
              [
                order?.number ? `Commande ${order.number}` : null,
                order?.deliveryNoteNumber ? `BL ${order.deliveryNoteNumber}` : null,
                invoice ? `Facture ${invoice.number}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
          >
            Produits réclamés
          </CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Motif</th>
                  <th className="text-right">Quantité</th>
                  {priceGaps && (
                    <>
                      <th className="text-right">Prix mercuriale</th>
                      <th className="text-right">Prix du BL</th>
                    </>
                  )}
                  <th className="text-right">{priceGaps ? "Différence HT" : "Prix HT"}</th>
                  <th className="text-right">Montant HT</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(({ line: l }) => (
                  <tr key={l.id} data-credit-line={l.label}>
                    <td>
                      {l.label}
                      {l.note && <p className="text-xs text-muted">{l.note}</p>}
                    </td>
                    <td>{creditReasonLabel(l.reason)}</td>
                    <td className="num text-right">
                      {formatQuantity(l.quantity)} {l.unit}
                    </td>
                    {priceGaps && (
                      <>
                        <td className="num text-right" data-credit-expected>
                          {l.expectedUnitPriceHt ? formatUnitPrice(l.expectedUnitPriceHt) : "—"}
                        </td>
                        <td className="num text-right" data-credit-delivered>
                          {l.deliveredUnitPriceHt ? formatUnitPrice(l.deliveredUnitPriceHt) : "—"}
                        </td>
                      </>
                    )}
                    <td className="num text-right">{formatUnitPrice(l.unitPriceHt)}</td>
                    <td className="num text-right">{formatEUR(Money.of(l.amountHt))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt className="font-semibold">Total demandé HT</dt>
            <dd className="num text-right font-semibold">{formatEUR(Money.of(r.totalHt))}</dd>
            {r.creditedHt && (
              <>
                <dt className="font-semibold">Avoir obtenu HT</dt>
                <dd className="num text-right font-semibold">{formatEUR(Money.of(r.creditedHt))}</dd>
              </>
            )}
            {gap && (
              <>
                <dt className="text-muted">Écart</dt>
                <dd className={`num text-right ${gap.isNegative() ? "text-warning" : ""}`}>{formatEUR(gap)}</dd>
              </>
            )}
          </dl>
          {r.comment && <p className="mt-3 text-sm text-muted">Commentaire : {r.comment}</p>}
          {r.closeReason && (
            <p className={`mt-3 text-sm ${status === "refused" ? "text-danger" : "text-muted"}`}>
              {status === "refused" ? "Réponse du fournisseur" : "Annulée"} : {r.closeReason}
            </p>
          )}
          {data.removed.length > 0 && (
            <p className="mt-3 text-sm">
              {data.removed.every((x) => x.cancelledAt) ? (
                "La marchandise retirée du stock y est revenue (demande annulée)."
              ) : (
                <>
                  Marchandise retirée du stock à la création ({data.removed.length} produit
                  {data.removed.length > 1 ? "s" : ""}), visible dans les{" "}
                  {central ? (
                    <Link href="/stocks/pertes" className="text-accent hover:underline">
                      pertes
                    </Link>
                  ) : (
                    "pertes"
                  )}{" "}
                  au motif « retour fournisseur ».
                </>
              )}
            </p>
          )}
          <p className="mt-4 text-xs text-muted">
            Une demande d&apos;avoir ne modifie ni le stock ni les achats. Seul l&apos;avoir saisi dans Achats réduit
            les achats de la période.
          </p>
        </Card>
        <Card>
          <CardTitle>Suivi</CardTitle>
          <div className="space-y-3 text-sm">
            <p className="text-muted">
              Créée le {day(r.requestDate)}
              {r.sentAt ? ` · envoyée le ${day(todayParis(r.sentAt))}` : ""}
              {!supplier.email && open ? " · aucun e-mail sur la fiche fournisseur" : ""}.
            </p>
            {creditNote && (
              <p>
                Avoir{" "}
                {central ? (
                  <Link href={`/achats/factures/${creditNote.id}`} className="font-medium text-accent hover:underline">
                    {creditNote.number}
                  </Link>
                ) : (
                  creditNote.number
                )}{" "}
                du {day(creditNote.date)} enregistré.
              </p>
            )}
            {open && canManage && (
              <>
                {status === "open" && sendable && (
                  <form action={emailCreditAction}>
                    <input type="hidden" name="id" value={id} />
                    <Button type="submit" size="sm" data-credit-send>
                      <Mail className="h-4 w-4" /> Envoyer au fournisseur
                    </Button>
                  </form>
                )}
                {status === "open" && (
                  <form action={markCreditSentAction}>
                    <input type="hidden" name="id" value={id} />
                    <Button type="submit" variant={sendable ? "ghost" : "secondary"} size="sm">
                      {sendable ? "Déjà envoyée autrement" : "Marquer comme envoyée"}
                    </Button>
                  </form>
                )}
                {central && (
                  <div>
                    <p className="mb-2 text-muted">
                      Avoir reçu du fournisseur ? Saisissez-le : les lignes sont préremplies et la demande sera soldée.
                    </p>
                    <Link href={`/achats/factures/nouvelle?demande=${id}`} className={buttonClass("primary", "sm")}>
                      Saisir l&apos;avoir reçu
                    </Link>
                  </div>
                )}
                <CloseCreditForm id={id} />
              </>
            )}
            {!canManage && open && <p className="text-muted">Lecture seule.</p>}
          </div>
        </Card>
        <Card className="xl:col-start-2">
          <CardTitle hint={`${photos.length}/${MAX_CREDIT_PHOTOS}`}>Photos</CardTitle>
          {photos.length === 0 && (
            <p className="mb-3 text-sm text-muted">
              Aucune photo. Une photo du produit abîmé, du colis ou de l&apos;étiquette appuie la demande auprès du
              fournisseur.
            </p>
          )}
          {photos.length > 0 && (
            <ul className="mb-3 grid grid-cols-2 gap-2" data-credit-photos>
              {photos.map((p, i) => (
                <li key={p.id} className="space-y-1">
                  <a href={`/achats/avoirs/photo/${p.id}`} target="_blank" rel="noreferrer">
                    <Img
                      src={`/achats/avoirs/photo/${p.id}`}
                      alt={`Photo ${i + 1} de la demande ${r.number}`}
                      className="aspect-square w-full rounded-xl border border-border object-cover"
                    />
                  </a>
                  {open && canManage && (
                    <form action={removeCreditPhotoAction}>
                      <input type="hidden" name="photoId" value={p.id} />
                      <button type="submit" className="text-xs text-muted hover:text-danger">
                        Retirer
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {open && canManage && photos.length < MAX_CREDIT_PHOTOS && <CreditPhotoForm id={id} />}
          {open && photos.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              L&apos;e-mail prérempli ne peut pas joindre de fichier : ouvrez la photo puis joignez-la à votre e-mail,
              ou imprimez le document.
            </p>
          )}
        </Card>
      </div>
    </>
  );
}

import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { MailLink } from "@/components/purchasing/mail-link";
import { AskForm } from "@/components/ui/ask-form";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_ROWS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { FormPending } from "@/components/ui/form-pending";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { Mail } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CREDIT_STATUS_LABELS,
  claimsNotBilled,
  creditReasonLabel,
  creditRequestEmailText,
  getCreditRequest,
  listCreditPhotos,
  MAX_CREDIT_PHOTOS,
  type CreditStatus,
} from "@/lib/services/finance/credit-requests";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import {
  CancelReceiptForm,
  CloseCreditForm,
  CreditPhotoForm,
  CreditReceiptForm,
  WaiveRemainderForm,
} from "../credit-forms";
import { emailCreditAction, markCreditSentAction, removeCreditPhotoAction } from "../actions";
import { creditTone } from "../ui";
import { AlreadyCounted } from "@/components/purchasing/already-counted";
import { AnswerOnTop } from "@/components/ui/answer-on-top";
import { HaccpReceptionAlert } from "@/components/purchasing/haccp-reception-alert";
import { todayParis } from "@/lib/web/scope";

export const metadata: Metadata = { title: "Demande d'avoir" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function CreditRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; haccp?: string; compte?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const central = isCentralPurchasing(s.user);
  const { id } = await params;
  const { ok, haccp, compte } = await searchParams;
  const loaded = await unlessOtherEstablishment(getCreditRequest(s.ctx, id));
  // Demande d'un autre établissement : page expliquée, plus d'erreur technique (ACH100-07).
  if (loaded === OTHER)
    return <OtherEstablishment what="demande d'avoir" back="/achats/avoirs" backLabel="Demandes d'avoir" />;
  const data = loaded;
  if (!data) notFound();
  const { req: r, supplier, lines, order, invoice, receipts, remainingHt, gap, pennylaneCredits } = data;
  const status = r.status as CreditStatus;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const canApprove = hasPermission(s.ctx, "purchases.approve");
  // Avoir partiel reçu (audit Achats du 20/12/2026, AV-01) : la demande reste ouverte tant que le reste n'est pas récupéré.
  const open = status === "open" || status === "sent" || status === "partial";
  const doubles = receipts.filter((x) => x.alsoOn.length);
  const notBilled = canManage ? await claimsNotBilled(s.ctx, data) : null;
  const photos = await listCreditPhotos(s.ctx, id);
  const mail = creditRequestEmailText(data, s.org.name);
  const priceGaps = lines.some(({ line: l }) => l.expectedUnitPriceHt && l.deliveredUnitPriceHt);
  const sendable = !!(supplier.email || supplier.orderEmail);
  const mailto = supplier.email ? { to: [supplier.email], ...mail } : null;
  return (
    <>
      <RestaurantFiche id={r.establishmentId} />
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
            {mailto && open && <MailLink mail={mailto} label="E-mail au fournisseur" />}
            <LienIci href="/achats/avoirs" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Demandes d&apos;avoir
            </LienIci>
          </div>
        }
      />
      {haccp === "erreur" && <HaccpReceptionAlert />}
      <AnswerOnTop answer={ok} />
      {notBilled && (
        <div className="mb-4" data-credit-not-billed>
          <Alert
            tone="warning"
            title={`La facture ne compte pas ${formatEUR(notBilled.amountHt)} HT de cette demande.`}
          >
            {notBilled.labels.join(", ")} : rien n&apos;a été payé en trop.{" "}
            {notBilled.all
              ? "Vérifiez la facture, puis annulez la demande."
              : `Attendez un avoir de ${formatEUR(remainingHt.sub(notBilled.amountHt))} HT seulement.`}
          </Alert>
        </div>
      )}
      {ok === "auto" && <AlreadyCounted on={compte} />}
      {ok === "auto" && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`Écart à la livraison : demande ${r.number} créée automatiquement (${Money.of(r.totalHt).toFixed().replace(".", ",")} € HT).`}
          >
            {sendable
              ? "Vérifiez les lignes puis envoyez-la au fournisseur d'un clic."
              : "Vérifiez les lignes. Ce fournisseur n'a pas d'e-mail dans sa fiche : transmettez-la-lui vous-même, puis marquez-la comme envoyée."}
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
            À relier sur le site ALTAIR (Connexions, Boîte Gmail d&apos;envoi), ou utilisez l&apos;e-mail prérempli.
          </Alert>
        </div>
      )}
      {ok === "limite_envoi" && (
        <div className="mb-4">
          <Alert tone="danger" title="Limite d'envoi d'e-mails atteinte.">
            Réessayez plus tard, ou utilisez l&apos;e-mail prérempli.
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
            {/* Téléphone : une fiche par produit, chaque valeur avec son intitulé (le prix et le montant sortaient de
                l'écran, audit Achats du 23/12, tour 7). */}
            <table className={`${tableClass} ${PHONE_ROWS}`}>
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
                    <td className="max-md:block max-md:font-medium">
                      {l.label}
                      {l.note && <p className="text-xs font-normal text-muted">{l.note}</p>}
                    </td>
                    <td data-label="Motif">{creditReasonLabel(l.reason)}</td>
                    <td className="num text-right" data-label="Quantité">
                      {unitCount(l.quantity, l.unit)}
                    </td>
                    {priceGaps && (
                      <>
                        <td className="num text-right" data-credit-expected data-label="Prix mercuriale">
                          {l.expectedUnitPriceHt ? formatUnitPrice(l.expectedUnitPriceHt) : "—"}
                        </td>
                        <td className="num text-right" data-credit-delivered data-label="Prix du BL">
                          {l.deliveredUnitPriceHt ? formatUnitPrice(l.deliveredUnitPriceHt) : "—"}
                        </td>
                      </>
                    )}
                    <td className="num text-right" data-label={priceGaps ? "Différence HT" : "Prix HT"}>
                      {formatUnitPrice(l.unitPriceHt)}
                    </td>
                    <td className="num text-right" data-label="Montant HT">
                      {formatEUR(Money.of(l.amountHt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {priceGaps && (
            <MotsDuTableau
              mots={{
                "Prix mercuriale": "Le prix prévu par la liste de prix du fournisseur.",
                "Prix du BL": "Le prix écrit sur le bon de livraison.",
                "Différence HT": "Ce que le fournisseur vous a compté en trop par unité.",
              }}
            />
          )}
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt className="font-semibold">Total demandé HT</dt>
            <dd className="num text-right font-semibold">{formatEUR(Money.of(r.totalHt))}</dd>
            {r.creditedHt && (
              <>
                <dt className="font-semibold">Avoirs reçus HT</dt>
                <dd className="num text-right font-semibold">{formatEUR(Money.of(r.creditedHt))}</dd>
              </>
            )}
            {open && r.creditedHt && !remainingHt.isZero() && (
              <>
                <dt className="font-semibold text-warning">Reste à récupérer HT</dt>
                <dd className="num text-right font-semibold text-warning" data-credit-remaining>
                  {formatEUR(remainingHt)}
                </dd>
              </>
            )}
            {gap && !gap.isNegative() && (
              <>
                <dt className="text-muted">Reçu au-delà de la demande</dt>
                <dd className="num text-right text-warning">{formatEUR(gap)}</dd>
              </>
            )}
            {gap && gap.isNegative() && !open && (
              <>
                <dt className="text-muted">Non récupéré</dt>
                <dd className="num text-right text-warning">{formatEUR(gap.negate())}</dd>
              </>
            )}
          </dl>
          {r.comment && <p className="mt-3 text-sm text-muted">Commentaire : {r.comment}</p>}
          {r.closeReason && (
            <p className={`mt-3 text-sm ${status === "refused" ? "text-danger" : "text-muted"}`}>
              {status === "refused"
                ? "Réponse du fournisseur"
                : status === "accepted"
                  ? "Soldée sans le reste"
                  : "Annulée"}{" "}
              : {r.closeReason}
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
                    <LienIci href="/stocks/pertes" className="text-accent hover:underline">
                      pertes
                    </LienIci>
                  ) : (
                    "pertes"
                  )}{" "}
                  au motif « retour fournisseur ».
                </>
              )}
            </p>
          )}
          <p className="mt-4 text-xs text-muted">
            Une demande d&apos;avoir est une réclamation préparée par ALTAIR, pas un avoir : seul l&apos;avoir émis par
            le fournisseur compte comme argent récupéré. Pennylane reste la comptabilité officielle.
          </p>
        </Card>
        <Card>
          <CardTitle>Suivi</CardTitle>
          <div className="space-y-3 text-sm">
            <p className="text-muted">
              Créée le {day(r.requestDate)}
              {r.sentAt ? ` · envoyée le ${day(todayParis(r.sentAt))}` : ""}
              {!sendable && open ? " · aucun e-mail sur la fiche fournisseur" : ""}.
            </p>
            {receipts.length > 0 && (
              <ul className="space-y-1.5" data-credit-receipts>
                {receipts.map((x) => (
                  <li key={x.id} className={x.cancelledAt ? "text-muted line-through" : ""}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Avoir{" "}
                        {central && x.purchaseInvoiceId ? (
                          <Link
                            href={`/achats/factures/${x.purchaseInvoiceId}`}
                            className="font-medium text-accent hover:underline"
                          >
                            n° {x.number}
                          </Link>
                        ) : (
                          <b>n° {x.number}</b>
                        )}{" "}
                        du {day(x.date)} · <span className="num">{formatEUR(x.amountHt)}</span> HT
                      </span>
                      {!x.cancelledAt && open && canManage && !x.purchaseInvoiceId && (
                        <CancelReceiptForm receiptId={x.id} />
                      )}
                    </div>
                    {x.cancelledAt && <p className="text-xs no-underline">Retiré : {x.cancelReason}</p>}
                  </li>
                ))}
              </ul>
            )}
            {doubles.length > 0 && (
              <Alert tone="warning" title="Même numéro d'avoir sur une autre demande">
                {doubles.map((x) => (
                  <span key={x.id} className="block">
                    Avoir n° {x.number} aussi noté sur{" "}
                    {x.alsoOn.map((o, i) => (
                      <span key={o.requestId}>
                        {i ? ", " : ""}
                        <Link href={`/achats/avoirs/${o.requestId}`} className="text-accent hover:underline">
                          {o.number}
                        </Link>
                      </span>
                    ))}
                    . Total noté pour cet avoir :{" "}
                    <span className="num font-medium">
                      {formatEUR(x.amountHt.add(Money.sum(x.alsoOn.map((o) => o.amountHt))))} HT
                    </span>
                    . S&apos;il couvre plusieurs demandes, notez sur chacune sa part : le total ne doit pas dépasser le
                    montant de l&apos;avoir.
                  </span>
                ))}
              </Alert>
            )}
            {open && canManage && (
              <>
                {status === "open" && sendable && (
                  <form action={emailCreditAction}>
                    <FormPending />
                    <input type="hidden" name="id" value={id} />
                    <Button type="submit" size="sm" data-credit-send>
                      <Mail className="h-4 w-4" /> Envoyer au fournisseur
                    </Button>
                  </form>
                )}
                {status === "open" && (
                  <form action={markCreditSentAction}>
                    <FormPending />
                    <input type="hidden" name="id" value={id} />
                    <Button type="submit" variant={sendable ? "ghost" : "secondary"} size="sm">
                      {sendable ? "Déjà envoyée autrement" : "Marquer comme envoyée"}
                    </Button>
                  </form>
                )}
                <div className="border-t border-border pt-3">
                  {pennylaneCredits.length > 0 && (
                    <div className="mb-3 space-y-2" data-pennylane-credits>
                      <p className="font-medium">Trouvé dans Pennylane</p>
                      {pennylaneCredits.map((c) => (
                        <div key={c.recordId} className="rounded-md border border-border p-2">
                          <p className="mb-1 text-xs text-muted">
                            Avoir n° {c.number} du {day(c.date)} · {formatEUR(Money.of(c.amountTtc))} TTC
                            {c.amountHt === null && " · montant HT à saisir"}
                          </p>
                          <CreditReceiptForm
                            id={id}
                            remaining={remainingHt.toFixed()}
                            minDate={r.requestDate}
                            prefill={{ key: c.recordId, number: c.number, date: c.date, amountHt: c.amountHt }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mb-2 font-medium">Avoir reçu du fournisseur ?</p>
                  <CreditReceiptForm id={id} remaining={remainingHt.toFixed()} minDate={r.requestDate} />
                  {central && (
                    <Link
                      href={`/achats/factures/nouvelle?demande=${id}`}
                      className="mt-2 inline-block text-xs text-accent hover:underline"
                    >
                      Ou l&apos;enregistrer comme pièce d&apos;achat (lignes préremplies)
                    </Link>
                  )}
                </div>
                {status === "partial" && canApprove && (
                  <WaiveRemainderForm id={id} remaining={formatEUR(remainingHt)} />
                )}
                <CloseCreditForm id={id} partial={status === "partial"} />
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
                  <PhotoViewer
                    docs={[{ src: `/achats/avoirs/photo/${p.id}`, label: `Photo ${i + 1} de la demande ${r.number}` }]}
                    thumbClass="aspect-square w-full"
                  />
                  {open && canManage && (
                    <AskForm
                      action={removeCreditPhotoAction}
                      confirmLabel="Retirer"
                      message="Retirer cette photo ? Elle est effacée de la demande et ne pourra pas être retrouvée."
                    >
                      <input type="hidden" name="photoId" value={p.id} />
                      <button type="submit" className="text-xs text-muted hover:text-danger">
                        Retirer
                      </button>
                    </AskForm>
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

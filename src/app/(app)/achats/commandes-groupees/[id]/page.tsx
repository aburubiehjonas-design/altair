import { unpricedShort } from "@/lib/purchasing/unpriced-note";
import { deNom } from "@/lib/format/lieu";
import { closedDeliveryDays } from "@/lib/services/purchasing/orders-lecture";
import { MailLink } from "@/components/purchasing/mail-link";
import type { Metadata } from "next";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { Phone } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR, Money } from "@/lib/finance";
import { ORDER_STATUS_LABELS, OrderError, type OrderStatus } from "@/lib/services/purchasing/orders-commun";
import { GROUP_STATUS, getOrderGroup, groupEmailText } from "@/lib/services/purchasing/order-groups";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import {
  addEstablishmentAction,
  cancelGroupAction,
  confirmGroupAction,
  rescheduleGroupAction,
  sendGroupAction,
  setGroupDateAction,
} from "../actions";
import { telHref } from "@/components/purchasing/order-mail-notice";
import { todayParis } from "@/lib/web/scope";
import { francoAmount } from "@/lib/purchasing/franco";
import { lineQuantityText } from "@/lib/purchasing/order-note";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Commande groupée" };
const day = (d: string) => d.split("-").reverse().join("/");
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-meta font-semibold";

export default async function OrderGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  let loaded: Awaited<ReturnType<typeof getOrderGroup>> | typeof OTHER;
  try {
    loaded = await unlessOtherEstablishment(getOrderGroup(s.ctx, id));
  } catch (e) {
    if (e instanceof OrderError) notFound();
    throw e;
  }
  // Groupe qui touche un établissement hors du compte du gérant : page expliquée, plus d'erreur technique (ACH100-07).
  if (loaded === OTHER)
    return (
      <OtherEstablishment what="commande groupée" back="/achats/commandes-groupees" backLabel="Commandes groupées" />
    );
  const d = loaded;
  const { group: g, status, unpriced, supplier, orders, items, totals } = d;
  const manage = hasPermission(s.ctx, "purchases.manage");
  const draft = g.status === "draft";
  // Même destinataire que les bons simples : la boîte « commandes » du fournisseur, sinon l'e-mail de sa fiche.
  const boxes = orderMailboxes(supplier);
  // Rien à transmettre quand tous les bons sont reçus ou annulés.
  const toSend = status === "sent" && orders.some(({ order: o }) => o.status === "sent" || o.status === "confirmed");
  const waiting = orders.some(({ order: o }) => o.status === "sent");
  const mail = toSend && boxes.length ? groupEmailText(d, s.org.name) : null;
  const mailto = mail && { to: boxes, ...mail };
  // Congés ou travaux notés : personne pour recevoir dans ces restaurants (C03-311).
  const closed: string[] = [];
  if (draft)
    for (const { establishment: e } of orders)
      if ((await closedDeliveryDays(s.ctx, e.id, todayParis())).includes(g.expectedDate)) closed.push(e.name);
  const others =
    manage && draft
      ? (await listEstablishments(s.ctx))
          .map((x) => x.e)
          .filter((e) => !orders.some((o) => o.establishment.id === e.id))
      : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats · commande groupée"
        title={`${g.number ?? "Commande groupée (brouillon)"} · ${supplier.name}`}
        meta={`${pluriel(orders.length, "établissement")} · livraison le ${day(g.expectedDate)}${g.comment ? ` · ${g.comment}` : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={status === "sent" ? "warning" : status === "cancelled" ? "danger" : "neutral"}>
              {GROUP_STATUS[status]}
            </Badge>
            {mailto && <MailLink mail={mailto} label="E-mail au fournisseur" />}
            <LienIci href="/achats/commandes-groupees" className="text-sm text-muted hover:text-fg">
              ← Commandes groupées
            </LienIci>
          </div>
        }
      />
      {toSend && waiting && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={
              mailto
                ? "Commande validée, pas encore chez le fournisseur : envoyez-lui l'e-mail prérempli (bouton ci-dessus)."
                : "Pas d'adresse e-mail sur la fiche du fournisseur : transmettez les bons imprimables de chaque établissement."
            }
          >
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {supplier.phone && (
                <a href={telHref(supplier.phone)} className={buttonClass("secondary", "sm")} data-group-call>
                  <Phone className="h-4 w-4" aria-hidden /> Appeler {supplier.phone}
                </a>
              )}
              {manage && (
                <ActionForm
                  action={confirmGroupAction}
                  uneFois
                  hidden={{ id: g.id }}
                  submit="Le fournisseur a confirmé"
                  buttonClass={small}
                />
              )}
            </div>
          </Alert>
        </div>
      )}
      {closed.length > 0 && (
        <div className="mb-4" data-closed-delivery>
          <Alert
            tone="warning"
            title={`${closed.join(", ")} : ${closed.length > 1 ? "restaurants notés fermés" : "restaurant noté fermé"} le ${day(g.expectedDate)}. Changez la date, ou prévoyez quelqu'un pour recevoir la livraison.`}
          />
        </div>
      )}
      {manage && (draft || toSend) && (
        <ActionForm
          action={draft ? setGroupDateAction : rescheduleGroupAction}
          hidden={{ id: g.id }}
          submit={draft ? "Changer la date" : "Changer le jour de livraison"}
          buttonClass={small}
          className="mb-4 flex flex-wrap items-end gap-2 space-y-0"
        >
          <div>
            <Label htmlFor="g-date">
              {draft ? "Livraison pour tous les établissements" : "Le fournisseur livre un autre jour ?"}
            </Label>
            <Input
              key={g.expectedDate}
              id="g-date"
              name="expectedDate"
              type="date"
              min={todayParis()}
              defaultValue={g.expectedDate}
              required
              className="w-44!"
            />
          </div>
        </ActionForm>
      )}
      {manage && unpriced.length > 0 && (
        <div className="mb-4" data-group-unpriced>
          <Alert
            tone="warning"
            title={`${pluriel(unpriced.length, "produit")} à 0 € : ${unpriced.slice(0, 5).join(", ")}${unpriced.length > 5 ? ` et ${pluriel(unpriced.length - 5, "autre")}` : ""}. Saisissez ${unpriced.length > 1 ? "leur prix" : "son prix"} avec « Compléter » avant de valider.`}
          />
        </div>
      )}

      {d.franco && !d.franco.ok && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`Minimum ${deNom(supplier.name)} non atteint : ${francoAmount(d.franco.franco.unit, d.franco.franco.min)} pour l'ensemble des établissements, encore ${francoAmount(d.franco.franco.unit, d.franco.missing)}.`}
          />
        </div>
      )}

      <Card className="mb-6">
        <CardTitle hint="Les frais de livraison sont partagés entre les établissements, selon le montant de chacun.">
          Bons par établissement
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
            <thead>
              <tr>
                <th>Établissement</th>
                <th className="text-right">Produits</th>
                <th className="text-right">Montant HT</th>
                <th className="text-right">Part de livraison</th>
                <th className="text-right">Total HT</th>
                <th>Bon</th>
              </tr>
            </thead>
            <tbody>
              {orders.map(({ order: o, establishment: e, lines }) => (
                <tr key={o.id} data-group-order={e.name}>
                  <td className="font-medium">{e.name}</td>
                  <td data-label="Produits" className="num text-right">
                    {lines.length}
                  </td>
                  <td data-label="Montant HT" className="num text-right">
                    {formatEUR(Money.of(o.linesHt))}
                  </td>
                  <td data-label="Part de livraison" className="num text-right">
                    {formatEUR(Money.of(o.deliveryFeeHt))}
                  </td>
                  <td data-label="Total HT" className="num text-right font-medium">
                    {formatEUR(Money.of(o.totalHt))}
                  </td>
                  <td className="case-large">
                    <Link href={`/achats/commandes/${o.id}`} className="text-accent">
                      {o.number ?? (draft && manage ? "Compléter" : "Brouillon")}
                    </Link>{" "}
                    <Badge>{ORDER_STATUS_LABELS[o.status as OrderStatus]}</Badge>
                    {o.expectedDate !== g.expectedDate && ["sent", "confirmed"].includes(o.status) && (
                      <span className="block text-xs text-muted">Livraison le {day(o.expectedDate)}</span>
                    )}
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td>Total</td>
                <td />
                <td data-label="Montant HT" className="num text-right">
                  {formatEUR(totals.linesHt)}
                </td>
                <td data-label="Part de livraison" className="num text-right">
                  {formatEUR(totals.feeHt)}
                </td>
                <td data-label="Total HT" className="num text-right">
                  <span>
                    {formatEUR(totals.totalHt)}
                    {totals.unpriced > 0 && (
                      <span className="block text-xs font-normal text-warning">{unpricedShort(totals.unpriced)}</span>
                    )}
                  </span>
                </td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        {manage && draft && others.length > 0 && (
          <ActionForm
            action={addEstablishmentAction}
            hidden={{ id: g.id }}
            submit="Ajouter"
            buttonClass={small}
            className="mt-3 flex flex-wrap items-end gap-2 space-y-0"
          >
            <div>
              <Label htmlFor="g-add">Ajouter un établissement</Label>
              <Select id="g-add" name="establishmentId" className="h-8 text-xs">
                {others.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
          </ActionForm>
        )}
      </Card>

      <Card className="mb-6">
        <CardTitle hint="Ce que le fournisseur prépare au total.">Total par produit</CardTitle>
        {!items.length ? (
          <p className="text-sm text-muted">
            {draft && manage
              ? "Les bons sont vides : aucune quantité n'est à recommander chez ce fournisseur pour cette date, ou les produits ont été retirés. Touchez « Compléter » à côté d'un établissement pour ajouter ses produits : la validation apparaîtra ensuite ici."
              : "Aucun produit pour l'instant : complétez les bons des établissements."}
          </p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {items.map((i) => (
              <li key={i.name} className="flex justify-between gap-3 py-2">
                <span>
                  {i.name}
                  {i.supplierRef ? <span className="text-xs text-muted"> · réf. {i.supplierRef}</span> : null}
                </span>
                <span className="num text-right">
                  {lineQuantityText(i, i.unit)} ·{" "}
                  {i.unpriced > 0 && i.lineHt.isZero() ? (
                    <span className="text-warning">prix à confirmer</span>
                  ) : (
                    <span className="whitespace-nowrap">{formatEUR(i.lineHt.round())}</span>
                  )}
                  {i.unpriced > 0 && !i.lineHt.isZero() && (
                    <span className="block text-xs text-warning">{unpricedShort(i.unpriced)}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {manage && draft && (
        <div className="flex flex-wrap gap-3">
          {items.length > 0 && (
            <ActionForm
              action={sendGroupAction}
              uneFois
              hidden={{ id: g.id }}
              submit="Valider la commande groupée"
              pending="Validation…"
              confirm="Valider et numéroter tous les bons ? Les bons vides seront retirés."
            />
          )}
          <ActionForm
            action={cancelGroupAction}
            hidden={{ id: g.id }}
            submit="Annuler"
            buttonClass={small}
            confirm="Annuler la commande groupée ? Ses brouillons sont supprimés. Rien n'a encore été envoyé aux fournisseurs."
          />
        </div>
      )}
      <p className="mt-4 text-xs text-muted">
        ALTAIR n&apos;envoie rien au fournisseur : après validation, l&apos;e-mail prérempli réunit les listes et
        adresses de chaque établissement. Chaque établissement réceptionne et reçoit sa facture séparément.
      </p>
    </>
  );
}

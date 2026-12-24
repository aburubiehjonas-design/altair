import type { Metadata } from "next";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { Mail } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR, Money } from "@/lib/finance";
import { ORDER_STATUS_LABELS, OrderError, type OrderStatus } from "@/lib/services/purchasing/orders";
import { GROUP_STATUS, getOrderGroup, groupEmailText } from "@/lib/services/purchasing/order-groups";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  Label,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { addEstablishmentAction, cancelGroupAction, sendGroupAction } from "../actions";
import { francoAmount } from "@/lib/purchasing/franco";
import { lineQuantityText } from "@/lib/purchasing/order-note";
import { orderMailboxes } from "@/lib/services/purchasing/purchases";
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
  const { group: g, supplier, orders, items, totals } = d;
  const manage = hasPermission(s.ctx, "purchases.manage");
  const draft = g.status === "draft";
  // Même destinataire que les bons simples : la boîte « commandes » du fournisseur, sinon l'e-mail de sa fiche.
  const boxes = orderMailboxes(supplier);
  const mail = g.status === "sent" && boxes.length ? groupEmailText(d, s.org.name) : null;
  const mailto = mail
    ? `mailto:${boxes.join(",")}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`
    : null;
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
            <Badge tone={g.status === "sent" ? "warning" : g.status === "cancelled" ? "danger" : "neutral"}>
              {GROUP_STATUS[g.status]}
            </Badge>
            {mailto && (
              <a href={mailto} className={buttonClass("secondary", "sm")}>
                <Mail className="h-4 w-4" /> E-mail au fournisseur
              </a>
            )}
            <Link href="/achats/commandes-groupees" className="text-sm text-muted hover:text-fg">
              ← Commandes groupées
            </Link>
          </div>
        }
      />
      {mailto && orders.every(({ order: o }) => o.status === "sent") && (
        <div className="mb-4">
          <Alert
            tone="info"
            title="Commande validée, pas encore chez le fournisseur : envoyez-lui l'e-mail prérempli (bouton ci-dessus)."
          />
        </div>
      )}
      {g.status === "sent" && !boxes.length && (
        <div className="mb-4">
          <Alert
            tone="info"
            title="Pas d'adresse e-mail sur la fiche du fournisseur : transmettez les bons imprimables de chaque établissement."
          />
        </div>
      )}

      {d.franco && !d.franco.ok && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`Minimum de ${supplier.name} non atteint : ${francoAmount(d.franco.franco.unit, d.franco.franco.min)} pour l'ensemble des établissements, encore ${francoAmount(d.franco.franco.unit, d.franco.missing)}.`}
          />
        </div>
      )}

      <Card className="mb-6">
        <CardTitle hint="Les frais de livraison sont partagés entre les établissements, selon le montant de chacun.">
          Bons par établissement
        </CardTitle>
        <div className="overflow-x-auto">
          <table className={`${tableClass} ${PHONE_CARDS}`}>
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
                  <td>
                    <Link href={`/achats/commandes/${o.id}`} className="text-accent">
                      {o.number ?? (draft && manage ? "Compléter" : "Brouillon")}
                    </Link>{" "}
                    <Badge>{ORDER_STATUS_LABELS[o.status as OrderStatus]}</Badge>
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
                  {formatEUR(totals.totalHt)}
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
              <li key={i.name} className="flex justify-between py-2">
                <span>
                  {i.name}
                  {i.supplierRef ? <span className="text-xs text-muted"> · réf. {i.supplierRef}</span> : null}
                </span>
                <span className="num">
                  {lineQuantityText(i, i.unit)} · {formatEUR(i.lineHt.round())}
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

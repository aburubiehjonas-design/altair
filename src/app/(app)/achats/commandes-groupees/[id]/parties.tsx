import { telHref } from "@/lib/contact";
import type { ComponentProps } from "react";
import { listAmount, unpricedLines, unpricedShort } from "@/lib/purchasing/unpriced-note";
import { MailLink } from "@/components/purchasing/mail-link";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { Phone } from "lucide-react";
import { formatEUR, Money } from "@/lib/finance";
import { ORDER_STATUS_LABELS, type OrderStatus } from "@/lib/services/purchasing/orders-commun";
import type { getOrderGroup } from "@/lib/services/purchasing/order-groups";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  Input,
  Label,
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
import { todayParis } from "@/lib/web/scope";
import { lineQuantityText } from "@/lib/purchasing/order-note";

export const day = (d: string) => d.split("-").reverse().join("/");
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-meta font-semibold";

type Group = Awaited<ReturnType<typeof getOrderGroup>>;
type Mail = ComponentProps<typeof MailLink>["mail"] | null;

/** Commande validée, à transmettre au fournisseur puis à confirmer. */
export function ToTransmit({ d, mailto, manage }: { d: Group; mailto: Mail; manage: boolean }) {
  const { group: g, supplier } = d;
  return (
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
  );
}

export function DateForm({ g, draft }: { g: Group["group"]; draft: boolean }) {
  return (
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
  );
}

export function OrdersCard({
  d,
  manage,
  others,
}: {
  d: Group;
  manage: boolean;
  others: { id: string; name: string }[];
}) {
  const { group: g, totals } = d;
  const draft = g.status === "draft";
  // « 0,00 € » se lisait « gratuit » pour un restaurant dont aucun prix n'est connu (CMD-367).
  const orders = d.orders.map((o) => ({
    ...o,
    unpriced: unpricedLines(
      o.lines.map((l) => l.line),
      false,
    ),
  }));
  return (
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
            {orders.map(({ order: o, establishment: e, lines, backorders, unpriced }) => (
              <tr key={o.id} data-group-order={e.name}>
                <td className="font-medium">{e.name}</td>
                <td data-label="Produits" className="num text-right">
                  {lines.length}
                </td>
                <td data-label="Montant HT" className="num text-right">
                  {listAmount(Money.of(o.linesHt), unpriced).amount}
                </td>
                <td data-label="Part de livraison" className="num text-right">
                  {formatEUR(Money.of(o.deliveryFeeHt))}
                </td>
                <td data-label="Total HT" className="num text-right font-medium">
                  <span>
                    {listAmount(Money.of(o.totalHt), unpriced).amount}
                    <span className="block text-xs font-normal text-warning">
                      {listAmount(Money.of(o.totalHt), unpriced).unpriced}
                    </span>
                  </span>
                </td>
                <td className="case-large">
                  <Link href={`/achats/commandes/${o.id}`} className="text-accent">
                    {o.number ?? (draft && manage ? "Compléter" : "Brouillon")}
                  </Link>{" "}
                  <Badge>{ORDER_STATUS_LABELS[o.status as OrderStatus]}</Badge>
                  {o.expectedDate !== g.expectedDate && ["sent", "confirmed"].includes(o.status) && (
                    <span className="block text-xs text-muted">Livraison le {day(o.expectedDate)}</span>
                  )}
                  {backorders.map((b) => (
                    <span key={b.id} className="block text-xs text-muted" data-group-backorder>
                      Reste attendu le {day(b.expectedDate)}&nbsp;:{" "}
                      <Link href={`/achats/commandes/${b.id}`} className="whitespace-nowrap text-accent">
                        {b.number}
                      </Link>
                    </span>
                  ))}
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td>Total</td>
              <td />
              <td data-label="Montant HT" className="num text-right">
                {listAmount(totals.linesHt, totals.unpriced).amount}
              </td>
              <td data-label="Part de livraison" className="num text-right">
                {formatEUR(totals.feeHt)}
              </td>
              <td data-label="Total HT" className="num text-right">
                <span>
                  {listAmount(totals.totalHt, totals.unpriced).amount}
                  <span className="block text-xs font-normal text-warning">
                    {listAmount(totals.totalHt, totals.unpriced).unpriced}
                  </span>
                </span>
              </td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      {manage && draft && others.length > 0 && <AddEstablishment id={g.id} others={others} />}
    </Card>
  );
}

function AddEstablishment({ id, others }: { id: string; others: { id: string; name: string }[] }) {
  return (
    <ActionForm
      action={addEstablishmentAction}
      hidden={{ id }}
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
  );
}

export function ProductsCard({ d: { items, orders, group: g }, manage }: { d: Group; manage: boolean }) {
  const draft = g.status === "draft";
  return (
    <Card className="mb-6">
      <CardTitle hint="Ce que le fournisseur prépare au total.">Total par produit</CardTitle>
      {!items.length ? (
        <p className="text-sm text-muted">
          {!orders.length
            ? "Aucun bon actif dans cette commande."
            : draft && manage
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
  );
}

export function DraftButtons({ id, filled, gone }: { id: string; filled: boolean; gone: number }) {
  return (
    <div className="flex flex-wrap gap-3">
      {filled && (
        <ActionForm
          action={sendGroupAction}
          uneFois
          hidden={{ id }}
          submit={gone ? "Terminer l'envoi" : "Valider la commande groupée"}
          pending="Validation…"
          confirm="Valider et numéroter tous les bons ? Les bons vides seront retirés."
        />
      )}
      <ActionForm
        action={cancelGroupAction}
        hidden={{ id }}
        submit={gone ? "Annuler le reste" : "Annuler"}
        buttonClass={small}
        confirm={
          gone
            ? "Annuler le reste ? Les brouillons sont supprimés. Les bons déjà validés restent actifs."
            : "Annuler la commande groupée ? Ses brouillons sont supprimés. Rien n'a encore été envoyé aux fournisseurs."
        }
      />
    </div>
  );
}

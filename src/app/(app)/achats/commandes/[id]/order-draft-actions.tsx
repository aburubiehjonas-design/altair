import { pluriel } from "@/lib/format/pluriel";
import { AskForm } from "@/components/ui/ask-form";
import { amountInCurrentPack } from "@/lib/purchasing/pack-count";
import { francoAmount } from "@/lib/purchasing/franco";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { hasPermission } from "@/lib/auth/permissions";
import { feeRule } from "@/lib/services/purchasing/orders-commun";
import { todayParis } from "@/lib/web/scope";
import { orderDraftKey } from "@/lib/purchasing/form-drafts";
import { Button, Card, CardTitle } from "@/components/ui/primitives";
import { RECEPTION_CATEGORIES } from "@/lib/haccp/rules";
import { guessReceptionCategory, receptionTemperatureDoubt } from "@/lib/haccp/reception-category";
import { OrderEditor } from "../order-editor";
import { ReceptionForm } from "../reception-form";
import { deleteDraftOrderAction } from "../actions";
import { SupplierControlCard } from "./supplier-control-card";
import { KeptSendLeft } from "@/components/purchasing/kept-sends";
import type { OrderView } from "./view-data";

/** Actions du brouillon et de la commande envoyée (saisie, envoi, réception). */
export function OrderDraftActions({ v }: { v: OrderView }) {
  const {
    s,
    id,
    data,
    status,
    canManage,
    canCompose,
    catalog,
    others,
    bl,
    notePages,
    pl,
    receiving,
    o,
    supplier,
    lines,
    groupOpen,
  } = v;
  // Colis d'aujourd'hui chez ce fournisseur (catalogue, puis autres produits) : la quantité du brouillon y est ramenée.
  const packOf = new Map<string, string | null>([
    ...others.map((i): [string, string | null] => [i[0], i[6]]),
    ...catalog.map((c): [string, string | null] => [c.itemId, c.packSize]),
  ]);
  return (
    <>
      {status === "draft" && canCompose && (
        <Card>
          <CardTitle
            hint={
              [
                data.franco ? `Minimum ${francoAmount(data.franco.unit, data.franco.min)}` : null,
                supplier.orderCutoff ? `heure limite ${supplier.orderCutoff}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            action={
              <AskForm
                action={deleteDraftOrderAction}
                confirmLabel="Supprimer"
                message={
                  lines.length
                    ? `Supprimer ce brouillon ? Ses ${pluriel(lines.length, "produit")} ne pourront pas être retrouvés.`
                    : "Supprimer ce brouillon ? Il ne pourra pas être retrouvé."
                }
              >
                <input type="hidden" name="id" value={id} />
                <Button type="submit" variant="ghost" size="sm">
                  Supprimer le brouillon
                </Button>
              </AskForm>
            }
          >
            Produits à commander
          </CardTitle>
          <OrderEditor
            orderId={id}
            draftKey={orderDraftKey(id, s.ctx.userId)}
            today={todayParis()}
            catalog={catalog}
            others={others}
            supplier={{
              name: supplier.name,
              franco: o.groupId ? null : data.franco,
              cutoff: supplier.orderCutoff,
              fee: feeRule(supplier),
              email: orderMailboxes(supplier).join(", ") || null,
            }}
            group={
              o.groupId ? { href: groupOpen ? `/achats/commandes-groupees/${o.groupId}` : null, number: null } : null
            }
            initial={{
              expectedDate: o.expectedDate,
              comment: o.comment ?? "",
              lines: lines.map((l) => ({
                itemId: l.line.itemId,
                amount: amountInCurrentPack(l.line, packOf.get(l.line.itemId) ?? null).toString(),
                unitPriceHt: l.line.unitPriceHt,
              })),
            }}
          />
          <p className="mt-4 text-xs text-muted">
            « Valider la commande » lui attribue un numéro et, si la case est cochée, l&apos;envoie par e-mail au
            fournisseur depuis votre boîte d&apos;envoi. Elle apparaît ensuite dans Réceptions.
          </p>
        </Card>
      )}
      {(status === "received" || status === "cancelled") && <KeptSendLeft kind="reception" id={id} />}
      {(status === "sent" || status === "confirmed") && canManage && (
        <Card className="mb-6 scroll-mt-20" id="reception" data-reception-first>
          <CardTitle hint="Touchez un produit seulement s'il y a un écart">Réceptionner la livraison</CardTitle>
          <ReceptionForm
            key={bl?.scan?.id ?? "commande"}
            orderId={id}
            today={todayParis()}
            prefill={bl?.prefill ?? null}
            deliveryNoteNumber={bl?.number ?? null}
            haccp={hasPermission(s.ctx, "haccp.record")}
            lines={lines.map((l) => {
              const doubt = receptionTemperatureDoubt(l.name, l.family, l.category);
              const code = doubt ? "frais_global" : guessReceptionCategory(l.name, l.family, l.category);
              const cat = RECEPTION_CATEGORIES.find((c) => c.code === code);
              return {
                id: l.line.id,
                name: l.name,
                unit: l.unit,
                quantity: l.line.quantity,
                unitPriceHt: l.line.unitPriceHt,
                packs: l.line.packs,
                packLabel: l.line.packLabel,
                temp: cat?.max != null ? { category: cat.code, label: cat.label, max: cat.max, doubt } : null,
              };
            })}
          />
        </Card>
      )}
      {bl && receiving && (
        <Card className="mb-6">
          <SupplierControlCard
            orderId={id}
            canManage={canManage}
            canScan={canManage}
            bl={bl}
            notePages={notePages}
            pl={pl}
            order={o}
            connectLink={!s.tablet}
          />
        </Card>
      )}
    </>
  );
}

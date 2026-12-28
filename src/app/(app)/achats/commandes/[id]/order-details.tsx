import { Card, CardTitle } from "@/components/ui/primitives";
import { day } from "./order-format";
import type { OrderView } from "./view-data";
import { ControleReception } from "./details-controle";
import { ProduitsCommandes, TotauxCommande } from "./details-produits";
import { SuiviCommande } from "./details-suivi";

/** Détail d'une commande envoyée ou reçue, ou d'un brouillon en lecture : lignes, contrôle, avoirs, recommande. */
export function OrderDetails({ v }: { v: OrderView }) {
  const { status, canCompose, control, gapPct, o } = v;
  return (
    <>
      {/* Un brouillon que ce compte ne peut pas modifier se lit ici : la page restait vide (CMD-380). */}
      {(status !== "draft" || !canCompose) && (
        <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
          <Card>
            <CardTitle
              hint={
                status === "received"
                  ? `Reçue le ${day(o.receivedDate)}${o.receivedTime ? ` à ${o.receivedTime}` : ""}${o.deliveryNoteNumber ? ` · BL ${o.deliveryNoteNumber}` : ""}`
                  : undefined
              }
            >
              Produits
            </CardTitle>
            {v.lines.length ? (
              <ProduitsCommandes v={v} />
            ) : (
              <p className="text-sm text-muted">Aucun produit pour le moment.</p>
            )}
            <TotauxCommande v={v} />
            {o.comment && <p className="mt-3 text-sm text-muted">Commentaire : {o.comment}</p>}
            {o.receptionComment && <p className="mt-1 text-sm text-muted">Réception : {o.receptionComment}</p>}
            {o.cancelReason && <p className="mt-3 text-sm text-danger">Annulée : {o.cancelReason}</p>}
            {control && <ControleReception control={control} gapPct={gapPct} />}
          </Card>
          <SuiviCommande v={v} />
        </div>
      )}
    </>
  );
}

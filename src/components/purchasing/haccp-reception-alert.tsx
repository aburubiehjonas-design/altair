import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { recalledOrderLots } from "@/lib/services/haccp/haccp-alerts";

/** Réception enregistrée, mais pas son contrôle HACCP : dit sur la commande et sur la demande d'avoir ouverte à sa place (C01-082). */
export function HaccpReceptionAlert() {
  return (
    <div className="mb-4" data-reception-haccp-erreur>
      <Alert tone="warning" title="Contrôle non versé au registre HACCP">
        La réception est enregistrée, mais son contrôle HACCP (températures, emballages) n&apos;a pas pu l&apos;être.
        Saisissez-le dans{" "}
        <LienIci className="underline" href="/haccp/receptions/nouvelle">
          HACCP › Livraisons
        </LienIci>{" "}
        pour garder la traçabilité.
      </Alert>
    </div>
  );
}

/** Lot de cette livraison rappelé par le fournisseur (C01-387), tant que le rappel est ouvert. */
export async function RecalledReceptionAlert({ ctx, orderId }: { ctx: AccessContext; orderId: string | null }) {
  if (!orderId || !hasPermission(ctx, "haccp.view")) return null;
  const lots = await recalledOrderLots(ctx, orderId);
  if (!lots.length) return null;
  return (
    <div className="mb-4" data-reception-lot-rappele>
      <Alert
        tone="danger"
        title={
          lots.length === 1
            ? `Lot ${lots[0]} rappelé par le fournisseur`
            : `Lots rappelés par le fournisseur : ${lots.join(", ")}`
        }
      >
        Ne pas utiliser, mettre à part.{" "}
        <LienIci className="underline" href="/haccp/alerte">
          Voir le rappel
        </LienIci>
      </Alert>
    </div>
  );
}

import { Alert } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { NotTold } from "@/lib/services/account/establishment-deletion-suites";

/** Avant une suppression définitive : clients attendus et livraisons commandées, que personne d'autre ne préviendra (C16-329). */
export function NotToldAlert({ notTold: n }: { notTold: NotTold }) {
  if (!n.bookings && !n.orders) return null;
  return (
    <div className="mb-3" data-deletion-not-told>
      <Alert tone="warning" title="ALTAIR ne préviendra ni les clients ni les fournisseurs.">
        {n.bookings > 0 &&
          (n.bookings === 1
            ? "1 réservation est encore à venir : annulez-la d'abord, ou appelez le client. "
            : `${pluriel(n.bookings, "réservation")} sont encore à venir : annulez-les d'abord, ou appelez les clients. `)}
        {n.orders > 0 &&
          (n.orders === 1
            ? "1 commande n'est pas encore livrée : prévenez le fournisseur."
            : `${pluriel(n.orders, "commande")} ne sont pas encore livrées : prévenez les fournisseurs.`)}
      </Alert>
    </div>
  );
}

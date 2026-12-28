import { LienIci } from "@/components/ui/lien-ici";
import { Alert } from "@/components/ui/primitives";
import { findUninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";

/**
 * Livraison reçue sans facture (C19-218) : elle manque dans les charges, donc le bénéfice affiché est trop beau. Montré en clair en
 * haut de la page, comme les ventes en retard, et plus seulement dans le détail replié d'un chiffre.
 */
export function UninvoicedAlert({ warnings }: { warnings: readonly string[] }) {
  const text = findUninvoicedWarning(warnings);
  if (!text) return null;
  return (
    <div className="mb-4" data-uninvoiced-deliveries>
      <Alert tone="warning" title="Livraison sans facture : le résultat est trop beau">
        {text}{" "}
        <LienIci href="/finance/factures" className="font-semibold text-accent hover:underline">
          Ouvrir les factures
        </LienIci>
      </Alert>
    </div>
  );
}

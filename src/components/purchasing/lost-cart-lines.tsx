import { Alert, Button } from "@/components/ui/primitives";

/**
 * Produits du panier partagé qui ne peuvent plus être commandés (tarif retiré, produit ou fournisseur archivé depuis) :
 * ils sortaient du panier sans un mot, et manquaient à la livraison.
 */
export function LostCartLines({
  lines,
  onSeen,
}: {
  lines: { name: string | null; supplier: string | null; elsewhere: boolean }[];
  onSeen: () => void;
}) {
  if (!lines.length) return null;
  const n = lines.length;
  const gone = lines.filter((l) => !l.name).length;
  return (
    <div className="mb-4" data-cart-lost>
      <Alert tone="warning" title={n > 1 ? `${n} produits sont sortis du panier.` : "Un produit est sorti du panier."}>
        <ul className="space-y-1">
          {lines
            .filter((l) => l.name)
            .map((l, i) => (
              <li key={i}>
                {l.name} : plus de prix chez {l.supplier ?? "ce fournisseur"}
                {l.elsewhere ? ". Un autre fournisseur le vend." : "."}
              </li>
            ))}
          {gone > 0 && <li>{gone > 1 ? `${gone} produits retirés du catalogue.` : "Produit retiré du catalogue."}</li>}
        </ul>
        <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={onSeen}>
          J&apos;ai vu
        </Button>
      </Alert>
    </div>
  );
}

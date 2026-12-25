import { Alert, Button } from "@/components/ui/primitives";

/** Produits du panier dont le colis a changé depuis leur ajout : la quantité a été recalculée, à relire avant de commander. */
export function RepackedCartLines({
  lines,
  onSeen,
}: {
  lines: { name: string; was: string; now: string }[];
  onSeen: () => void;
}) {
  if (!lines.length) return null;
  return (
    <div className="mb-4" data-cart-repacked>
      <Alert tone="warning" title="Le colis a changé : vérifiez la quantité.">
        <ul className="space-y-1">
          {lines.map((l) => (
            <li key={l.name}>
              {l.name} : {l.was} au panier, maintenant {l.now}.
            </li>
          ))}
        </ul>
        <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={onSeen}>
          J&apos;ai vu
        </Button>
      </Alert>
    </div>
  );
}

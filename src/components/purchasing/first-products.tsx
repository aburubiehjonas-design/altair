import Link from "next/link";
import { buttonClass } from "@/components/ui/primitives";

/** Restaurant sans produit : les deux façons d'en avoir, sur chaque écran qui en a besoin (Commander, Inventaires, Pertes). */
export function FirstProducts({ center = false }: { center?: boolean }) {
  return (
    <div className={`flex flex-wrap gap-2 ${center ? "justify-center" : ""}`} data-first-products>
      <Link href="/achats/mercuriales" className={buttonClass("primary", "sm")}>
        Importer des prix
      </Link>
      <Link href="/stocks/produits/nouveau" className={buttonClass("secondary", "sm")}>
        Créer un produit
      </Link>
    </div>
  );
}

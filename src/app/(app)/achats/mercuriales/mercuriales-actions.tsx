import Link from "next/link";
import { Upload } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { MercurialeExport } from "@/components/purchasing/mercuriale-export";
import { familyOf } from "@/lib/purchasing/mercuriale-export";
import type { MercurialesData } from "./mercuriales-donnees";

/** Boutons de l'en-tête : exporter, créer, recevoir, importer. */
export function ActionsMercuriales({
  canImport,
  chosen,
  famille,
  offers,
  sp,
  suppliers,
  view,
}: Pick<MercurialesData, "canImport" | "chosen" | "famille" | "offers" | "sp" | "suppliers" | "view">) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* v0.351 : un seul bouton « Exporter » (fournisseur, catégorie ou tout ; Excel, CSV ou PDF). */}
      {offers.length > 0 && (
        <MercurialeExport
          key={`${chosen?.id}|${famille}|${view}`}
          view={view}
          q={sp.q?.trim() || null}
          supplierId={chosen?.id ?? null}
          family={famille}
          suppliers={suppliers
            .filter((x) => offers.some((o) => o.offer.supplierId === x.id))
            .map((x) => ({ id: x.id, name: x.name }))}
          families={[...new Set(offers.map((o) => familyOf(o.family)))].sort(
            (a, b) => (a === "Autres" ? 1 : 0) - (b === "Autres" ? 1 : 0) || a.localeCompare(b, "fr"),
          )}
        />
      )}
      {canImport && (
        <>
          {/* v0.336 : chaque restaurant crée lui-même ses produits et ses fournisseurs. */}
          <Link href="/stocks/produits/nouveau" className={buttonClass("secondary", "sm") + " h-10"} data-new-product>
            Nouveau produit
          </Link>
          {/* v0.694 : mercuriales envoyées par les fournisseurs à l'adresse ALTAIR du restaurant ou du groupe. */}
          <Link
            href="/achats/mercuriales/recues"
            className={buttonClass("secondary", "sm") + " h-10"}
            data-mercuriales-recues-link
          >
            Reçues par e-mail
          </Link>
          {/* v0.353 : un ZIP d'images, chacune posée sur le produit qui porte son nom. */}
          <Link
            href="/achats/mercuriales/photos"
            className={buttonClass("secondary", "sm") + " h-10"}
            data-photo-lot-link
          >
            Photos en lot
          </Link>
          {/* Importer (Jonas, 13/12/2026) : Excel, photo ou PDF, fournisseur choisi ou reconnu tout seul. */}
          {suppliers.length ? (
            <Link
              href={`/achats/mercuriales/importer${chosen ? `?fournisseur=${chosen.id}` : ""}`}
              className={buttonClass("primary", "sm") + " h-10"}
              data-mercuriale-import
            >
              <Upload className="h-4 w-4" /> Importer
            </Link>
          ) : (
            <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("primary", "sm") + " h-10"}>
              Créer un fournisseur
            </Link>
          )}
        </>
      )}
    </div>
  );
}

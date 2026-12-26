"use client";
import { FileArchive } from "lucide-react";
import { Card, buttonClass } from "@/components/ui/primitives";
import { ApercuLot } from "./lot-apercu";
import { useLot, type Product } from "./lot-etat";
import { MessagesLot } from "./lot-messages";

export function PhotoLotForm({ products }: { products: Product[] }) {
  const l = useLot(products);
  const { plan, replaceOwn, changerRemplacement, busy, choose, counts } = l;
  return (
    <div className="space-y-4" data-photo-lot>
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label className={buttonClass("primary", "sm") + " h-10 cursor-pointer"}>
            <FileArchive className="h-4 w-4" aria-hidden /> Choisir le ZIP des photos
            <input
              type="file"
              accept=".zip,application/zip,image/webp,image/jpeg,image/png"
              multiple
              className="sr-only"
              disabled={!!busy}
              onChange={(e) => {
                void choose(e.target.files);
                e.target.value = "";
              }}
              data-photo-lot-input
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={replaceOwn}
              disabled={!!busy}
              onChange={(e) => changerRemplacement(e.target.checked)}
            />
            Remplacer aussi les photos que j&apos;ai mises moi-même
          </label>
        </div>
        <p className="mt-3 text-xs text-muted">
          Une image par produit, nommée comme le produit (ex. « carotte-jaune.webp »), rangée ou non dans des dossiers
          par catégorie. Accents, majuscules et pluriels sont ignorés. Rien n&apos;est posé avant que vous validiez
          l&apos;aperçu.
        </p>
      </Card>
      <MessagesLot l={l} />
      {plan && counts && <ApercuLot l={l} plan={plan} counts={counts} products={products} />}
    </div>
  );
}

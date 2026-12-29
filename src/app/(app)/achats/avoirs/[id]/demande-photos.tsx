/** Demande d'avoir : photos jointes. */
import { AskForm } from "@/components/ui/ask-form";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { MAX_CREDIT_PHOTOS } from "@/lib/services/finance/credit-requests-photos";
import { Card, CardTitle } from "@/components/ui/primitives";
import { CreditPhotoForm } from "../credit-forms";
import { removeCreditPhotoAction } from "../actions";
import { type Photos } from "./demande-commun";

export function PhotosDemande({
  id,
  numero,
  photos,
  modifiable,
  open,
}: {
  id: string;
  numero: string;
  photos: Photos;
  modifiable: boolean;
  open: boolean;
}) {
  return (
    <Card className="xl:col-start-2">
      <CardTitle hint={`${photos.length}/${MAX_CREDIT_PHOTOS}`}>Photos</CardTitle>
      {photos.length === 0 && (
        <p className="mb-3 text-sm text-muted">
          Aucune photo. Une photo du produit abîmé, du colis ou de l&apos;étiquette appuie la demande auprès du
          fournisseur.
        </p>
      )}
      {photos.length > 0 && (
        <ul className="mb-3 grid grid-cols-2 gap-2" data-credit-photos>
          {photos.map((p, i) => (
            <li key={p.id} className="space-y-1">
              <PhotoViewer
                docs={[{ src: `/achats/avoirs/photo/${p.id}`, label: `Photo ${i + 1} de la demande ${numero}` }]}
                thumbClass="aspect-square w-full"
              />
              {modifiable && (
                <AskForm
                  action={removeCreditPhotoAction}
                  confirmLabel="Retirer"
                  message="Retirer cette photo ? Elle est effacée de la demande et ne pourra pas être retrouvée."
                >
                  <input type="hidden" name="photoId" value={p.id} />
                  <button type="submit" className="text-xs text-muted hover:text-danger">
                    Retirer
                  </button>
                </AskForm>
              )}
            </li>
          ))}
        </ul>
      )}
      {modifiable && photos.length < MAX_CREDIT_PHOTOS && <CreditPhotoForm id={id} />}
      {open && photos.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          L&apos;e-mail prérempli ne peut pas joindre de fichier : ouvrez la photo puis joignez-la à votre e-mail, ou
          imprimez le document.
        </p>
      )}
    </Card>
  );
}

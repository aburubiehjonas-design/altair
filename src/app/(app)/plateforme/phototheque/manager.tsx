"use client";
import { Alert, EmptyState } from "@/components/ui/primitives";
import { type ManagedFolder, type ManagedPhoto } from "./commun";
import { BarreDeSelection, Outils } from "./barres";
import { Categorie, ProduitsSansPhoto, type Manquants } from "./categorie";
import { usePhototheque } from "./etat";
import { Fenetre } from "./fenetre";

/**
 * Gestion de la photothèque (v0.440) : cocher une ou plusieurs photos pour les déplacer ou les supprimer, créer, renommer
 * ou supprimer une catégorie, ajouter un produit, modifier son nom et ses autres noms. Les produits des restaurants sans
 * photo prennent ces photos d'eux-mêmes, d'après le nom.
 */
export function LibraryManager({
  photos,
  folders,
  missing,
}: {
  photos: ManagedPhoto[];
  folders: ManagedFolder[];
  missing: Manquants;
}) {
  const e = usePhototheque(photos, folders);
  const { selected, searching, shown, open, msg, allFolders } = e;
  return (
    <div data-library-manager>
      <Outils e={e} />
      <div aria-live="polite" className="mb-4 empty:hidden">
        {msg && !open && <Alert tone={msg.ok ? "success" : "danger"} title={msg.message} />}
        {searching && (
          <p className="text-sm text-muted">
            {shown.length ? `${shown.length} photo${shown.length > 1 ? "s" : ""}` : "Aucune photo à ce nom."}
          </p>
        )}
      </div>

      {!photos.length && !folders.length ? (
        <EmptyState title="Photothèque vide">Ajoutez un ZIP de photos ou un premier produit.</EmptyState>
      ) : (
        allFolders
          .filter((f) => (f.folder !== "" && !searching) || shown.some((p) => p.folder === f.folder))
          .map((f) => <Categorie key={f.folder} e={e} f={f} />)
      )}

      {!searching && missing.top.length > 0 && <ProduitsSansPhoto e={e} missing={missing} />}

      {selected.size > 0 && <BarreDeSelection e={e} />}

      <Fenetre e={e} />
    </div>
  );
}

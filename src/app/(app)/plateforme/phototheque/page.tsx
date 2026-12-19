import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { listLibrary, listLibraryFolders, missingLibraryPhotos } from "@/lib/services/purchasing/product-photo-library";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { PlatformTabs } from "../tabs";
import { LibraryManager } from "./manager";
import { LibraryUploader } from "./uploader";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Photothèque produits");
export const dynamic = "force-dynamic";

/**
 * Photothèque produits (v0.366, gestion v0.440) : photos déposées une fois ici, montrées automatiquement sur les produits
 * de même nom (ou d'un autre nom) de tous les comptes, mercuriales déjà importées comprises. La photo mise par un
 * restaurant passe toujours avant. Aucun doublon (même image ou même nom).
 */
export default async function ProductPhotoLibraryPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [photos, folders, missing] = await Promise.all([
    listLibrary(s.user.id),
    listLibraryFolders(s.user.id),
    missingLibraryPhotos(s.user.id),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="phototheque" />
      <Card className="mb-6">
        <CardTitle hint="Chaque produit sans photo, dans chaque restaurant, prend ici la photo dont le nom correspond. Le restaurant peut la changer ; sa photo n'est jamais remplacée.">
          Photothèque produits · {photos.length} photo{photos.length > 1 ? "s" : ""}
        </CardTitle>
        <LibraryUploader />
      </Card>
      <LibraryManager
        photos={photos.map((p) => ({ id: p.id, name: p.name, folder: p.folder, aliases: p.aliases }))}
        folders={folders}
        missing={missing}
      />
    </>
  );
}

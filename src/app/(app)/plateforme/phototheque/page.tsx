import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Trash2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform";
import { listLibrary } from "@/lib/services/product-photo-library";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PlatformTabs } from "../tabs";
import { deleteLibraryPhotoAction } from "./actions";
import { LibraryUploader } from "./uploader";

export const metadata: Metadata = { title: "Administration ALTAIR · Photothèque produits" };
export const dynamic = "force-dynamic";

const folderLabel = (f: string) => (f ? f.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Sans catégorie");

/**
 * Photothèque produits (v0.366) : photos déposées une fois ici, montrées automatiquement sur les produits de même nom de
 * tous les comptes. La photo mise par un restaurant passe toujours avant. Aucun doublon (même image ou même nom).
 */
export default async function ProductPhotoLibraryPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const photos = await listLibrary(s.user.id);
  const folders = [...new Set(photos.map((p) => p.folder))];
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="phototheque" />
      <Card className="mb-6">
        <CardTitle hint="Une image par produit, nommée comme le produit (ex. « carotte-jaune.webp »), rangée par catégorie. Chaque produit de chaque compte dont le nom contient ces mots l'affiche aussitôt. La photo mise par le restaurant reste prioritaire.">
          Photothèque produits · {photos.length} photo{photos.length > 1 ? "s" : ""}
        </CardTitle>
        <LibraryUploader />
      </Card>
      {!photos.length ? <EmptyState title="Photothèque vide">Ajoutez votre premier ZIP de photos ci-dessus.</EmptyState> : folders.map((f) => (
        <Card key={f} className="mb-4" data-library-folder={f}>
          <CardTitle hint={`${photos.filter((p) => p.folder === f).length} photo(s)`}>{folderLabel(f)}</CardTitle>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-8">
            {photos.filter((p) => p.folder === f).map((p) => (
              <li key={p.id} className="group relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/produits/phototheque/${p.id}`} alt={p.name} loading="lazy" className="aspect-square w-full rounded-xl border border-border bg-white object-cover" />
                <p className="mt-1 truncate text-xs" title={p.name}>{p.name}</p>
                <div className="absolute right-1 top-1">
                  <ActionForm action={deleteLibraryPhotoAction} hidden={{ id: p.id }} confirm={`Retirer « ${p.name} » de la photothèque ?`}
                    buttonClass="grid h-7 w-7 place-items-center rounded-full bg-white/90 text-muted shadow-xs hover:text-danger" pending="…"
                    submit={<Trash2 className="h-3.5 w-3.5" aria-label={`Retirer ${p.name}`} />} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}

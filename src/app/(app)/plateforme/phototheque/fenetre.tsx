"use client";
import { Img } from "@/components/ui/img";
import { Trash2 } from "lucide-react";
import { Alert, Input, Select, buttonClass } from "@/components/ui/primitives";
import {
  createLibraryFolderAction,
  deleteLibraryFolderAction,
  deleteLibraryPhotosAction,
  renameLibraryFolderAction,
  updateLibraryPhotoAction,
} from "./actions";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { FolderOptions, Dialog, small, type ManagedFolder, type ManagedPhoto } from "./commun";
import type { Etat } from "./etat";

/** Nom, autres noms et catégorie d'une photo. */
function ModifierPhoto({ e, photo }: { e: Etat; photo: ManagedPhoto }) {
  const { pending, allFolders, run, submit } = e;
  return (
    <form key={photo.id} onSubmit={submit(updateLibraryPhotoAction)} className="space-y-4" data-library-edit>
      <input type="hidden" name="id" value={photo.id} />
      <Img
        src={`/produits/phototheque/${photo.id}`}
        alt=""
        className="mx-auto aspect-square w-40 rounded-xl border border-border bg-white object-cover"
      />
      <label className="block text-sm font-semibold">
        Nom
        <Input name="name" defaultValue={photo.name} required maxLength={120} className="mt-1" />
      </label>
      <label className="block text-sm font-semibold">
        Autres noms
        <Input
          name="aliases"
          defaultValue={photo.aliases.join(", ")}
          placeholder="patate, pdt"
          className="mt-1"
          data-library-aliases
        />
        <span className="mt-1 block text-xs font-normal text-muted">
          Séparés par des virgules. La photo va aussi sur ces produits.
        </span>
      </label>
      <label className="block text-sm font-semibold">
        Catégorie
        <Select name="folder" defaultValue={photo.folder} className="mt-1">
          <FolderOptions folders={allFolders} />
        </Select>
      </label>
      <div className="flex flex-wrap justify-between gap-2">
        <button
          type="button"
          className={small + " text-danger"}
          disabled={pending}
          onClick={() => {
            const id = photo.id;
            void askConfirm(`Supprimer « ${photo.name} » ?`).then((ok) => {
              if (!ok) return;
              const fd = new FormData();
              fd.append("ids", id);
              run(deleteLibraryPhotosAction, fd);
            });
          }}
        >
          <Trash2 className="h-4 w-4" aria-hidden /> Supprimer
        </button>
        <button className={buttonClass("primary", "sm")} disabled={pending}>
          {pending ? "…" : "Enregistrer"}
        </button>
      </div>
    </form>
  );
}

/** Nouveau produit avec sa photo. */
function AjouterProduit({ e, name, folder }: { e: Etat; name?: string; folder?: string }) {
  const { pending, allFolders, addProduct } = e;
  return (
    <form
      key={name ?? "new"}
      data-gros-fichiers
      onSubmit={(e) => void addProduct(e)}
      className="space-y-4"
      data-library-add-form
    >
      <label className="block text-sm font-semibold">
        Nom du produit
        <Input
          name="name"
          defaultValue={name ?? ""}
          required
          maxLength={120}
          placeholder="Carotte jaune"
          className="mt-1"
        />
      </label>
      <label className="block text-sm font-semibold">
        Catégorie
        <Select name="folder" defaultValue={folder ?? allFolders[0]?.folder ?? ""} className="mt-1">
          <FolderOptions folders={allFolders} />
        </Select>
      </label>
      <label className="block text-sm font-semibold">
        Photo
        <input
          type="file"
          name="photo"
          accept="image/jpeg,image/png,image/webp"
          required
          className="mt-1 block w-full text-sm"
        />
      </label>
      <div className="flex justify-end">
        <button className={buttonClass("primary", "sm")} disabled={pending}>
          {pending ? "Ajout…" : "Ajouter"}
        </button>
      </div>
    </form>
  );
}

/** Nouvelle catégorie. */
function NouvelleCategorie({ e }: { e: Etat }) {
  const { pending, submit } = e;
  return (
    <form onSubmit={submit(createLibraryFolderAction)} className="space-y-4" data-library-folder-form>
      <label className="block text-sm font-semibold">
        Nom
        <Input name="label" required maxLength={60} placeholder="Vins et champagne" className="mt-1" />
      </label>
      <div className="flex justify-end">
        <button className={buttonClass("primary", "sm")} disabled={pending}>
          Créer
        </button>
      </div>
    </form>
  );
}

/** Nouveau nom d'une catégorie. */
function RenommerCategorie({ e, folder }: { e: Etat; folder: ManagedFolder }) {
  const { pending, submit } = e;
  return (
    <form key={folder.folder} onSubmit={submit(renameLibraryFolderAction)} className="space-y-4">
      <input type="hidden" name="folder" value={folder.folder} />
      <label className="block text-sm font-semibold">
        Nom
        <Input name="label" defaultValue={folder.label} required maxLength={60} className="mt-1" />
      </label>
      <div className="flex justify-end">
        <button className={buttonClass("primary", "sm")} disabled={pending}>
          Enregistrer
        </button>
      </div>
    </form>
  );
}

/** Catégorie à supprimer : ses photos vont dans une autre. */
function SupprimerCategorie({ e, folder }: { e: Etat; folder: ManagedFolder }) {
  const { pending, allFolders, submit } = e;
  return (
    <form
      key={folder.folder}
      onSubmit={submit(deleteLibraryFolderAction)}
      className="space-y-4"
      data-library-folder-delete-form
    >
      <input type="hidden" name="folder" value={folder.folder} />
      {folder.count > 0 ? (
        <label className="block text-sm font-semibold">
          Ses {folder.count} photo{folder.count > 1 ? "s" : ""} vont dans
          <Select name="moveTo" defaultValue="" className="mt-1">
            <FolderOptions folders={allFolders} except={folder.folder} />
          </Select>
        </label>
      ) : (
        <>
          <input type="hidden" name="moveTo" value="" />
          <p className="text-sm">« {folder.label} » est vide.</p>
        </>
      )}
      <div className="flex justify-end">
        <button className={buttonClass("danger", "sm")} disabled={pending}>
          Supprimer
        </button>
      </div>
    </form>
  );
}

/** Fenêtre ouverte par un bouton de la page : fiche, ajout ou catégorie. */
export function Fenetre({ e }: { e: Etat }) {
  const { open, setOpen, msg } = e;
  return (
    <Dialog
      open={!!open}
      title={
        open?.kind === "photo"
          ? "Modifier le produit"
          : open?.kind === "add"
            ? "Nouveau produit"
            : open?.kind === "folder-new"
              ? "Nouvelle catégorie"
              : open?.kind === "folder-rename"
                ? "Renommer la catégorie"
                : "Supprimer la catégorie"
      }
      onClose={() => setOpen(null)}
    >
      {msg && !msg.ok && open && <Alert tone="danger" title={msg.message} />}
      {open?.kind === "photo" && <ModifierPhoto e={e} photo={open.photo} />}
      {open?.kind === "add" && <AjouterProduit e={e} name={open.name} folder={open.folder} />}
      {open?.kind === "folder-new" && <NouvelleCategorie e={e} />}
      {open?.kind === "folder-rename" && <RenommerCategorie e={e} folder={open.folder} />}
      {open?.kind === "folder-delete" && <SupprimerCategorie e={e} folder={open.folder} />}
    </Dialog>
  );
}

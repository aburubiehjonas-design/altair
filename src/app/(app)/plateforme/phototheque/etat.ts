"use client";
import { useDeferredValue, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { estCoupureReseau, MESSAGE_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";
import { addLibraryProductAction, type LibraryManageState } from "./actions";
import { photoMatchesSearch } from "@/lib/services/purchasing/product-photo-lot-rules";
import { FIRST, FIRST_FOUND, type ManagedFolder, type ManagedPhoto, type Open } from "./commun";

/** État de la photothèque : photos cochées, recherche, catégories dépliées, fenêtre ouverte et envois au serveur. */
export function usePhototheque(photos: ManagedPhoto[], folders: ManagedFolder[]) {
  const router = useRouter();
  const [checked, setSelected] = useState<Set<string>>(new Set());
  // Une photo supprimée depuis sa fiche ne reste pas comptée parmi les cochées.
  const selected = new Set(photos.filter((p) => checked.has(p.id)).map((p) => p.id));
  const [search, setSearch] = useState("");
  // La lettre tapée s'affiche tout de suite, les photos suivent.
  const query = useDeferredValue(search);
  const searching = query.trim() !== "";
  const shown = searching ? photos.filter((p) => photoMatchesSearch(p, query)) : photos;
  const first = searching ? FIRST_FOUND : FIRST;
  const [open, setOpen] = useState<Open>(null);
  // Catégories dépliées. Avec des centaines de photos, tout montrer d'un coup faisait près de vingt écrans au téléphone.
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const unfold = (folder: string, on: boolean) =>
    setUnfolded((s) => {
      const n = new Set(s);
      if (on) n.add(folder);
      else n.delete(folder);
      return n;
    });
  const [msg, setMsg] = useState<LibraryManageState | null>(null);
  const [pending, start] = useTransition();
  const allFolders = folders.some((f) => f.folder === "")
    ? folders
    : [...folders, { folder: "", label: "Sans catégorie", count: 0 }];
  const [chosen, setMoveTo] = useState<string | null>(null);
  // Catégorie choisie puis supprimée : la liste revient à la première, l'envoi aussi (jamais une catégorie qui n'existe plus).
  const moveTo = allFolders.some((f) => f.folder === chosen) ? chosen! : (allFolders[0]?.folder ?? "");
  const hidden = searching ? selected.size - shown.filter((p) => selected.has(p.id)).length : 0;

  const run = (action: (f: FormData) => Promise<LibraryManageState>, fd: FormData, after?: () => void) => {
    start(async () => {
      let coupure = false;
      const r = await action(fd).catch((err: unknown) => {
        coupure = estCoupureReseau(err);
        return {
          ok: false,
          message: coupure ? selonPanne(err, MESSAGE_COUPURE) : "Serveur injoignable : réessayez.",
        };
      });
      setMsg(r);
      if (r.ok) {
        setOpen(null);
        after?.();
      }
      // Après un refus aussi : ce qui a changé ailleurs (catégorie supprimée) apparaît tout de suite.
      // Sans réseau, jamais : la page entière laissait la place à l'écran d'erreur du navigateur, saisie perdue (C14-194).
      if (!coupure) router.refresh();
    });
  };
  const toggle = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids)
        if (on) n.add(id);
        else n.delete(id);
      return n;
    });
  const withIds = (extra: Record<string, string> = {}) => {
    const fd = new FormData();
    for (const id of selected) fd.append("ids", id);
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    return fd;
  };
  const submit = (action: (f: FormData) => Promise<LibraryManageState>) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    run(action, new FormData(e.currentTarget));
  };
  const addProduct = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("photo");
    if (file instanceof File && file.size) {
      let blob: Blob = file;
      try {
        blob = await shrinkPhoto(file, { maxSide: 800, quality: 0.85 });
      } catch {
        /* envoi tel quel */
      }
      fd.set("photo", new File([blob], "produit.jpg", { type: blob.type || "image/jpeg" }));
    }
    run(addLibraryProductAction, fd);
  };

  return {
    photos,
    setSelected,
    selected,
    search,
    setSearch,
    searching,
    shown,
    first,
    open,
    setOpen,
    unfolded,
    unfold,
    msg,
    setMsg,
    pending,
    allFolders,
    setMoveTo,
    moveTo,
    hidden,
    run,
    toggle,
    withIds,
    submit,
    addProduct,
  };
}
export type Etat = ReturnType<typeof usePhototheque>;

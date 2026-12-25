"use client";
import { Img } from "@/components/ui/img";
import { useDeferredValue, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { FolderInput, FolderPlus, ImagePlus, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Select, buttonClass } from "@/components/ui/primitives";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import {
  addLibraryProductAction,
  createLibraryFolderAction,
  deleteLibraryFolderAction,
  deleteLibraryPhotosAction,
  moveLibraryPhotosAction,
  renameLibraryFolderAction,
  updateLibraryPhotoAction,
  type LibraryManageState,
} from "./actions";
import { photoMatchesSearch } from "@/lib/services/purchasing/product-photo-lot-rules";
import { askConfirm } from "@/components/ui/confirm-dialog";

export type ManagedPhoto = { id: string; name: string; folder: string; aliases: string[] };
export type ManagedFolder = { folder: string; label: string; count: number };
export type MissingRow = { name: string; restaurants: number; products: number };

const small =
  "inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
const iconBtn = "grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg";

/** Fenêtre native (dialogue) : Échap, la croix ou un clic à côté ferment. */
function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[min(480px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
    >
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Fermer" className={iconBtn}>
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="max-h-[75vh] space-y-4 overflow-y-auto px-6 py-5">{children}</div>
    </dialog>
  );
}

function FolderOptions({ folders, except }: { folders: ManagedFolder[]; except?: string }) {
  return (
    <>
      {folders
        .filter((f) => f.folder !== except)
        .map((f) => (
          <option key={f.folder} value={f.folder}>
            {f.label}
          </option>
        ))}
    </>
  );
}

/** Photos montrées par catégorie avant « Voir les autres » : une rangée sur ordinateur, trois au téléphone. */
const FIRST = 8;
/** Pendant une recherche : assez pour trouver, sans redessiner des centaines d'images à chaque lettre. */
const FIRST_FOUND = 24;

type Open =
  | { kind: "photo"; photo: ManagedPhoto }
  | { kind: "add"; name?: string; folder?: string }
  | { kind: "folder-new" }
  | { kind: "folder-rename"; folder: ManagedFolder }
  | { kind: "folder-delete"; folder: ManagedFolder }
  | null;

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
  missing: { total: number; covered: number; top: MissingRow[] };
}) {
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
      const r = await action(fd).catch(() => ({ ok: false, message: "Serveur injoignable : réessayez." }));
      setMsg(r);
      if (r.ok) {
        setOpen(null);
        after?.();
      }
      // Après un refus aussi : ce qui a changé ailleurs (catégorie supprimée) apparaît tout de suite.
      router.refresh();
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

  return (
    <div data-library-manager>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={small}
          onClick={() => {
            setMsg(null);
            setOpen({ kind: "add" });
          }}
          data-library-add
        >
          <ImagePlus className="h-4 w-4" aria-hidden /> Produit
        </button>
        <button
          type="button"
          className={small}
          onClick={() => {
            setMsg(null);
            setOpen({ kind: "folder-new" });
          }}
          data-library-folder-new
        >
          <FolderPlus className="h-4 w-4" aria-hidden /> Catégorie
        </button>
        {photos.length > 0 && (
          <label className="flex min-h-10 min-w-0 basis-full items-center gap-2 rounded-btn border border-border bg-surface px-3 focus-within:border-accent sm:max-w-sm sm:flex-1 sm:basis-auto">
            <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
            <span className="sr-only">Rechercher une photo</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={100}
              placeholder="Rechercher une photo"
              className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
              data-library-recherche
            />
          </label>
        )}
      </div>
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
          .map((f) => {
            const list = shown.filter((p) => p.folder === f.folder);
            const allOn = list.length > 0 && list.every((p) => selected.has(p.id));
            const full = unfolded.has(f.folder) || list.length <= first;
            // Une photo cochée reste toujours visible, même catégorie repliée.
            const visible = full ? list : list.filter((p, i) => i < first || selected.has(p.id));
            return (
              <Card key={f.folder} className="mb-4" data-library-folder={f.folder}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {list.length > 0 && (
                    <input
                      type="checkbox"
                      checked={allOn}
                      onChange={(e) => {
                        // On voit tout ce qu'on coche.
                        if (e.target.checked) unfold(f.folder, true);
                        toggle(
                          list.map((p) => p.id),
                          e.target.checked,
                        );
                      }}
                      aria-label={`Tout cocher : ${f.label}`}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                  )}
                  <h2 className="text-lead font-semibold">{f.label}</h2>
                  <span className="text-xs text-muted">
                    {list.length} photo{list.length > 1 ? "s" : ""}
                  </span>
                  {f.folder !== "" && (
                    <span className="ml-auto flex gap-1">
                      <button
                        type="button"
                        className={iconBtn}
                        aria-label={`Renommer ${f.label}`}
                        onClick={() => {
                          setMsg(null);
                          setOpen({ kind: "folder-rename", folder: f });
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className={iconBtn}
                        aria-label={`Supprimer ${f.label}`}
                        onClick={() => {
                          setMsg(null);
                          setOpen({ kind: "folder-delete", folder: f });
                        }}
                        data-library-folder-delete={f.folder}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </span>
                  )}
                </div>
                {!list.length ? (
                  <p className="text-sm text-muted">
                    Catégorie vide : cochez des photos puis « Déplacer », ou ajoutez un produit.
                  </p>
                ) : (
                  <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-8">
                    {visible.map((p) => (
                      <li key={p.id} className="relative" data-library-photo={p.name}>
                        <button
                          type="button"
                          onClick={() => {
                            setMsg(null);
                            setOpen({ kind: "photo", photo: p });
                          }}
                          className="block w-full text-left"
                          aria-label={`Modifier ${p.name}`}
                        >
                          <Img
                            src={`/produits/phototheque/${p.id}`}
                            alt=""
                            loading="lazy"
                            className={`aspect-square w-full rounded-xl border bg-white object-cover ${selected.has(p.id) ? "border-accent ring-2 ring-accent" : "border-border"}`}
                          />
                          <span className="mt-1 block truncate text-xs" title={p.name}>
                            {p.name}
                          </span>
                          {p.aliases.length > 0 && (
                            <span className="block truncate text-xs text-muted" title={p.aliases.join(", ")}>
                              + {p.aliases.length} autre{p.aliases.length > 1 ? "s" : ""} nom
                              {p.aliases.length > 1 ? "s" : ""}
                            </span>
                          )}
                        </button>
                        <label className="absolute left-1 top-1 grid h-7 w-7 cursor-pointer place-items-center rounded-full bg-white/90 shadow-xs">
                          <input
                            type="checkbox"
                            checked={selected.has(p.id)}
                            onChange={(e) => toggle([p.id], e.target.checked)}
                            aria-label={`Cocher ${p.name}`}
                            className="h-4 w-4 accent-[var(--accent)]"
                            data-library-check
                          />
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                {list.length > first && (visible.length < list.length || full) && (
                  <button
                    type="button"
                    aria-expanded={full}
                    onClick={() => unfold(f.folder, !full)}
                    className="mt-2 flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
                    data-library-more={f.folder}
                  >
                    {full
                      ? "Réduire"
                      : list.length - visible.length === 1
                        ? "Voir la dernière"
                        : `Voir les ${list.length - visible.length} autres`}
                    <span className="sr-only"> : {f.label}</span>
                  </button>
                )}
              </Card>
            );
          })
      )}

      {!searching && missing.top.length > 0 && (
        <Card className="mb-4" data-library-missing>
          <CardTitle
            hint={`${missing.covered} produit${missing.covered > 1 ? "s" : ""} sur ${missing.total} ont déjà une photo dans les comptes. Les plus fréquents sans photo :`}
          >
            Produits sans photo
          </CardTitle>
          <ul className="divide-y divide-border/70 text-sm">
            {missing.top.map((m) => (
              <li key={m.name} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <Badge>
                  {m.restaurants} restaurant{m.restaurants > 1 ? "s" : ""}
                </Badge>
                <button
                  type="button"
                  className={small}
                  onClick={() => {
                    setMsg(null);
                    setOpen({ kind: "add", name: m.name });
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Photo
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {selected.size > 0 && (
        <div
          className="sticky bottom-[calc(var(--tabbar-h)+0.5rem)] z-20 lg:bottom-4 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 shadow-float"
          data-library-bar
        >
          <span className="text-sm font-semibold">
            {selected.size} cochée{selected.size > 1 ? "s" : ""}
            {hidden > 0 && <span className="font-normal text-muted"> dont {hidden} hors recherche</span>}
          </span>
          <Select
            value={moveTo}
            onChange={(e) => setMoveTo(e.target.value)}
            aria-label="Catégorie de destination"
            className="h-9 w-auto"
            data-library-move-to
          >
            <FolderOptions folders={allFolders} />
          </Select>
          <button
            type="button"
            className={buttonClass("primary", "sm")}
            disabled={pending}
            onClick={() => run(moveLibraryPhotosAction, withIds({ folder: moveTo }), () => setSelected(new Set()))}
            data-library-move
          >
            <FolderInput className="h-4 w-4" aria-hidden /> Déplacer
          </button>
          <button
            type="button"
            className={small + " text-danger"}
            disabled={pending}
            onClick={() => {
              void askConfirm(
                `Supprimer ${selected.size} photo${selected.size > 1 ? "s" : ""} de la photothèque ? Les restaurants gardent leurs propres photos.`,
              ).then((ok) => {
                if (ok) run(deleteLibraryPhotosAction, withIds(), () => setSelected(new Set()));
              });
            }}
            data-library-delete
          >
            <Trash2 className="h-4 w-4" aria-hidden /> Supprimer
          </button>
          <button type="button" className={iconBtn} aria-label="Tout décocher" onClick={() => setSelected(new Set())}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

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
        {open?.kind === "photo" && (
          <form key={open.photo.id} onSubmit={submit(updateLibraryPhotoAction)} className="space-y-4" data-library-edit>
            <input type="hidden" name="id" value={open.photo.id} />
            <Img
              src={`/produits/phototheque/${open.photo.id}`}
              alt=""
              className="mx-auto aspect-square w-40 rounded-xl border border-border bg-white object-cover"
            />
            <label className="block text-sm font-semibold">
              Nom
              <Input name="name" defaultValue={open.photo.name} required maxLength={120} className="mt-1" />
            </label>
            <label className="block text-sm font-semibold">
              Autres noms
              <Input
                name="aliases"
                defaultValue={open.photo.aliases.join(", ")}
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
              <Select name="folder" defaultValue={open.photo.folder} className="mt-1">
                <FolderOptions folders={allFolders} />
              </Select>
            </label>
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                className={small + " text-danger"}
                disabled={pending}
                onClick={() => {
                  const id = open.photo.id;
                  void askConfirm(`Supprimer « ${open.photo.name} » ?`).then((ok) => {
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
        )}
        {open?.kind === "add" && (
          <form
            key={open.name ?? "new"}
            data-gros-fichiers
            onSubmit={(e) => void addProduct(e)}
            className="space-y-4"
            data-library-add-form
          >
            <label className="block text-sm font-semibold">
              Nom du produit
              <Input
                name="name"
                defaultValue={open.name ?? ""}
                required
                maxLength={120}
                placeholder="Carotte jaune"
                className="mt-1"
              />
            </label>
            <label className="block text-sm font-semibold">
              Catégorie
              <Select name="folder" defaultValue={open.folder ?? allFolders[0]?.folder ?? ""} className="mt-1">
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
        )}
        {open?.kind === "folder-new" && (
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
        )}
        {open?.kind === "folder-rename" && (
          <form key={open.folder.folder} onSubmit={submit(renameLibraryFolderAction)} className="space-y-4">
            <input type="hidden" name="folder" value={open.folder.folder} />
            <label className="block text-sm font-semibold">
              Nom
              <Input name="label" defaultValue={open.folder.label} required maxLength={60} className="mt-1" />
            </label>
            <div className="flex justify-end">
              <button className={buttonClass("primary", "sm")} disabled={pending}>
                Enregistrer
              </button>
            </div>
          </form>
        )}
        {open?.kind === "folder-delete" && (
          <form
            key={open.folder.folder}
            onSubmit={submit(deleteLibraryFolderAction)}
            className="space-y-4"
            data-library-folder-delete-form
          >
            <input type="hidden" name="folder" value={open.folder.folder} />
            {open.folder.count > 0 ? (
              <label className="block text-sm font-semibold">
                Ses {open.folder.count} photo{open.folder.count > 1 ? "s" : ""} vont dans
                <Select name="moveTo" defaultValue="" className="mt-1">
                  <FolderOptions folders={allFolders} except={open.folder.folder} />
                </Select>
              </label>
            ) : (
              <>
                <input type="hidden" name="moveTo" value="" />
                <p className="text-sm">« {open.folder.label} » est vide.</p>
              </>
            )}
            <div className="flex justify-end">
              <button className={buttonClass("danger", "sm")} disabled={pending}>
                Supprimer
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}
